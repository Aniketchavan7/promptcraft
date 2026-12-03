import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import pg from 'pg';
import { SEED_TEMPLATES } from '../catalog.js';
import type {
  BuildPromptResponse,
  CategoryId,
  ExpertTemplate,
  FeedbackOutcome,
  HistoryRecord,
  UserBehaviorProfile,
  UserMemory
} from '../types.js';
import { cosineSimilarity, embedText, toPgVectorLiteral } from './embeddings.js';

export interface CacheHit {
  id: string;
  similarity: number;
  response: BuildPromptResponse;
}

export interface VectorStore {
  readonly backend: 'pgvector' | 'local';
  init(): Promise<void>;
  close(): Promise<void>;

  // Consent & Opt-in Memory
  getMemoryConsent(userId: string): Promise<boolean>;
  setMemoryConsent(userId: string, optIn: boolean): Promise<void>;
  listMemories(userId: string): Promise<UserMemory[]>;
  searchMemories(userId: string, query: string, topK?: number): Promise<UserMemory[]>;
  upsertMemory(userId: string, key: string, value: string, source: 'explicit' | 'learned'): Promise<UserMemory | null>;
  deleteMemory(userId: string, memoryId?: string): Promise<number>;

  // Templates
  findBestTemplate(categoryId: CategoryId, query: string): Promise<ExpertTemplate>;

  // Semantic Cache
  lookupSemanticCache(scope: string, rawInput: string, minSimilarity?: number): Promise<CacheHit | null>;
  storeSemanticCache(scope: string, rawInput: string, response: BuildPromptResponse): Promise<void>;

  // History & Behaviour Profile
  recordHistory(entry: Omit<HistoryRecord, 'id' | 'createdAt'>): Promise<HistoryRecord>;
  updateHistoryOutcome(historyId: string, outcome: FeedbackOutcome, targetAi?: string): Promise<void>;
  listUserHistory(userId: string, limit?: number): Promise<HistoryRecord[]>;
  getBehaviorProfile(userId: string): Promise<UserBehaviorProfile | null>;
  saveBehaviorProfile(profile: UserBehaviorProfile): Promise<void>;
}

interface LocalState {
  consent: Record<string, boolean>;
  memories: Array<UserMemory & { embedding: number[] }>;
  templates: Array<ExpertTemplate & { embedding: number[] }>;
  cache: Array<{
    id: string;
    scope: string;
    rawInput: string;
    response: BuildPromptResponse;
    embedding: number[];
    hitCount: number;
    createdAt: string;
  }>;
  history: Array<HistoryRecord & { embedding: number[] }>;
  profiles: Record<string, UserBehaviorProfile>;
}

/**
 * Persisted JSON + exact cosine similarity vector store.
 * Implements the identical VectorStore contract as PgVectorStore so local dev
 * and CI tests work immediately even when Docker is not running.
 */
export class LocalVectorStore implements VectorStore {
  readonly backend = 'local' as const;
  private state: LocalState = {
    consent: {},
    memories: [],
    templates: [],
    cache: [],
    history: [],
    profiles: {}
  };
  private readonly filePath: string | null;

  constructor(filePath: string | null = null) {
    this.filePath = filePath;
  }

  async init(): Promise<void> {
    if (this.filePath && fs.existsSync(this.filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<LocalState>;
        this.state = {
          consent: raw.consent ?? {},
          memories: raw.memories ?? [],
          templates: raw.templates ?? [],
          cache: raw.cache ?? [],
          history: raw.history ?? [],
          profiles: raw.profiles ?? {}
        };
      } catch {
        // Corrupted local cache resets cleanly
      }
    }
    if (this.state.templates.length === 0) {
      this.state.templates = SEED_TEMPLATES.map((tpl) => ({
        ...tpl,
        embedding: embedText(`${tpl.categoryId} ${tpl.goal} ${tpl.title} ${tpl.formatGuide}`)
      }));
      this.persist();
    }
  }

  async close(): Promise<void> {
    this.persist();
  }

  private persist(): void {
    if (!this.filePath) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2), 'utf8');
  }

  async getMemoryConsent(userId: string): Promise<boolean> {
    return Boolean(this.state.consent[userId]);
  }

  async setMemoryConsent(userId: string, optIn: boolean): Promise<void> {
    this.state.consent[userId] = optIn;
    if (!optIn) {
      this.state.memories = this.state.memories.filter((m) => m.userId !== userId);
    }
    this.persist();
  }

  async listMemories(userId: string): Promise<UserMemory[]> {
    return this.state.memories
      .filter((m) => m.userId === userId)
      .map(({ embedding: _e, ...rest }) => rest);
  }

  async searchMemories(userId: string, query: string, topK = 3): Promise<UserMemory[]> {
    if (!this.state.consent[userId]) return [];
    const qVec = embedText(query);
    return this.state.memories
      .filter((m) => m.userId === userId)
      .map((m) => ({ item: m, score: cosineSimilarity(qVec, m.embedding) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map(({ item: { embedding: _e, ...rest } }) => rest);
  }

  async upsertMemory(
    userId: string,
    key: string,
    value: string,
    source: 'explicit' | 'learned'
  ): Promise<UserMemory | null> {
    if (!this.state.consent[userId]) return null;
    const now = new Date().toISOString();
    const embedding = embedText(`${key}: ${value}`);
    const existing = this.state.memories.find((m) => m.userId === userId && m.key === key);
    if (existing) {
      existing.value = value;
      existing.source = source;
      existing.updatedAt = now;
      existing.embedding = embedding;
      this.persist();
      const { embedding: _e, ...clean } = existing;
      return clean;
    }
    const created = {
      id: crypto.randomUUID(),
      userId,
      key,
      value,
      source,
      updatedAt: now,
      embedding
    };
    this.state.memories.push(created);
    this.persist();
    const { embedding: _e, ...clean } = created;
    return clean;
  }

  async deleteMemory(userId: string, memoryId?: string): Promise<number> {
    const before = this.state.memories.length;
    this.state.memories = this.state.memories.filter((m) => {
      if (m.userId !== userId) return true;
      return memoryId ? m.id !== memoryId : false;
    });
    const removed = before - this.state.memories.length;
    this.persist();
    return removed;
  }

  async findBestTemplate(categoryId: CategoryId, query: string): Promise<ExpertTemplate> {
    const qVec = embedText(`${categoryId} ${query}`);
    const pool = this.state.templates.filter((t) => t.categoryId === categoryId);
    const candidates = pool.length > 0 ? pool : this.state.templates;
    const ranked = candidates
      .map((t) => ({ t, score: cosineSimilarity(qVec, t.embedding) }))
      .sort((a, b) => b.score - a.score);
    const { embedding: _e, ...best } = ranked[0].t;
    return best;
  }

  async lookupSemanticCache(scope: string, rawInput: string, minSimilarity = 0.94): Promise<CacheHit | null> {
    const qVec = embedText(rawInput);
    let best: { entry: LocalState['cache'][number]; sim: number } | null = null;
    for (const entry of this.state.cache) {
      if (entry.scope !== scope) continue;
      const sim = cosineSimilarity(qVec, entry.embedding);
      if (sim >= minSimilarity && (!best || sim > best.sim)) {
        best = { entry, sim };
      }
    }
    if (!best) return null;
    best.entry.hitCount += 1;
    this.persist();
    return { id: best.entry.id, similarity: best.sim, response: best.entry.response };
  }

  async storeSemanticCache(scope: string, rawInput: string, response: BuildPromptResponse): Promise<void> {
    this.state.cache.unshift({
      id: crypto.randomUUID(),
      scope,
      rawInput,
      response,
      embedding: embedText(rawInput),
      hitCount: 0,
      createdAt: new Date().toISOString()
    });
    if (this.state.cache.length > 300) this.state.cache.length = 300;
    this.persist();
  }

  async recordHistory(entry: Omit<HistoryRecord, 'id' | 'createdAt'>): Promise<HistoryRecord> {
    const record: HistoryRecord & { embedding: number[] } = {
      ...entry,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      embedding: embedText(`${entry.categoryId} ${entry.goal} ${entry.promptText}`)
    };
    this.state.history.unshift(record);
    if (this.state.history.length > 500) this.state.history.length = 500;
    this.persist();
    const { embedding: _e, ...clean } = record;
    return clean;
  }

  async updateHistoryOutcome(historyId: string, outcome: FeedbackOutcome, targetAi?: string): Promise<void> {
    const hit = this.state.history.find((h) => h.id === historyId);
    if (!hit) return;
    hit.outcome = outcome;
    if (targetAi) hit.targetAi = targetAi;
    this.persist();
  }

  async listUserHistory(userId: string, limit = 100): Promise<HistoryRecord[]> {
    return this.state.history
      .filter((h) => h.userId === userId)
      .slice(0, limit)
      .map(({ embedding: _e, ...rest }) => rest);
  }

  async getBehaviorProfile(userId: string): Promise<UserBehaviorProfile | null> {
    return this.state.profiles[userId] ?? null;
  }

  async saveBehaviorProfile(profile: UserBehaviorProfile): Promise<void> {
    this.state.profiles[profile.userId] = profile;
    this.persist();
  }
}

/**
 * Production Postgres 16 + pgvector store using HNSW cosine distance (<=>).
 */
export class PgVectorStore implements VectorStore {
  readonly backend = 'pgvector' as const;
  private readonly pool: pg.Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 10 });
  }

  async init(): Promise<void> {
    const sqlPath = new URL('../../sql/001_init_pgvector.sql', import.meta.url);
    if (fs.existsSync(sqlPath)) {
      const ddl = fs.readFileSync(sqlPath, 'utf8');
      await this.pool.query(ddl);
    }
    const { rows } = await this.pool.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM expert_templates');
    if (Number(rows[0]?.count ?? 0) === 0) {
      for (const tpl of SEED_TEMPLATES) {
        const vec = toPgVectorLiteral(embedText(`${tpl.categoryId} ${tpl.goal} ${tpl.title} ${tpl.formatGuide}`));
        await this.pool.query(
          `INSERT INTO expert_templates
            (id, category_id, goal_id, title, shape, role, skeleton, format_guide, avoid_rules, simple_word_budget, complex_word_budget, embedding)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::vector)
           ON CONFLICT (id) DO NOTHING`,
          [
            tpl.id,
            tpl.categoryId,
            tpl.goal,
            tpl.title,
            tpl.shape,
            tpl.role,
            tpl.skeleton,
            tpl.formatGuide,
            tpl.avoidRules,
            tpl.simpleWordBudget,
            tpl.complexWordBudget,
            vec
          ]
        );
      }
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async getMemoryConsent(userId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ memory_opt_in: boolean }>(
      'SELECT memory_opt_in FROM user_consent WHERE user_id = $1',
      [userId]
    );
    return Boolean(rows[0]?.memory_opt_in);
  }

  async setMemoryConsent(userId: string, optIn: boolean): Promise<void> {
    await this.pool.query(
      `INSERT INTO user_consent (user_id, memory_opt_in, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (user_id) DO UPDATE SET memory_opt_in = EXCLUDED.memory_opt_in, updated_at = NOW()`,
      [userId, optIn]
    );
    if (!optIn) {
      await this.pool.query('DELETE FROM user_memories WHERE user_id = $1', [userId]);
    }
  }

  async listMemories(userId: string): Promise<UserMemory[]> {
    const { rows } = await this.pool.query<{
      id: string;
      user_id: string;
      key: string;
      value: string;
      source: 'explicit' | 'learned';
      updated_at: Date;
    }>('SELECT id, user_id, key, value, source, updated_at FROM user_memories WHERE user_id = $1 ORDER BY updated_at DESC', [
      userId
    ]);
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      key: r.key,
      value: r.value,
      source: r.source,
      updatedAt: r.updated_at.toISOString()
    }));
  }

  async searchMemories(userId: string, query: string, topK = 3): Promise<UserMemory[]> {
    if (!(await this.getMemoryConsent(userId))) return [];
    const vec = toPgVectorLiteral(embedText(query));
    const { rows } = await this.pool.query<{
      id: string;
      user_id: string;
      key: string;
      value: string;
      source: 'explicit' | 'learned';
      updated_at: Date;
    }>(
      `SELECT id, user_id, key, value, source, updated_at
       FROM user_memories
       WHERE user_id = $1
       ORDER BY embedding <=> $2::vector ASC
       LIMIT $3`,
      [userId, vec, topK]
    );
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      key: r.key,
      value: r.value,
      source: r.source,
      updatedAt: r.updated_at.toISOString()
    }));
  }

  async upsertMemory(
    userId: string,
    key: string,
    value: string,
    source: 'explicit' | 'learned'
  ): Promise<UserMemory | null> {
    if (!(await this.getMemoryConsent(userId))) return null;
    const id = crypto.randomUUID();
    const vec = toPgVectorLiteral(embedText(`${key}: ${value}`));
    const { rows } = await this.pool.query<{ id: string; updated_at: Date }>(
      `INSERT INTO user_memories (id, user_id, key, value, source, embedding, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6::vector, NOW())
       ON CONFLICT (user_id, key)
       DO UPDATE SET value = EXCLUDED.value, source = EXCLUDED.source, embedding = EXCLUDED.embedding, updated_at = NOW()
       RETURNING id, updated_at`,
      [id, userId, key, value, source, vec]
    );
    return {
      id: rows[0].id,
      userId,
      key,
      value,
      source,
      updatedAt: rows[0].updated_at.toISOString()
    };
  }

  async deleteMemory(userId: string, memoryId?: string): Promise<number> {
    const res = memoryId
      ? await this.pool.query('DELETE FROM user_memories WHERE user_id = $1 AND id = $2', [userId, memoryId])
      : await this.pool.query('DELETE FROM user_memories WHERE user_id = $1', [userId]);
    return res.rowCount ?? 0;
  }

  async findBestTemplate(categoryId: CategoryId, query: string): Promise<ExpertTemplate> {
    const vec = toPgVectorLiteral(embedText(`${categoryId} ${query}`));
    const { rows } = await this.pool.query<{
      id: string;
      category_id: CategoryId;
      goal_id: string;
      title: string;
      shape: 'text' | 'visual';
      role: string;
      skeleton: string;
      format_guide: string;
      avoid_rules: string;
      simple_word_budget: number;
      complex_word_budget: number;
    }>(
      `SELECT id, category_id, goal_id, title, shape, role, skeleton, format_guide, avoid_rules, simple_word_budget, complex_word_budget
       FROM expert_templates
       WHERE category_id = $1
       ORDER BY embedding <=> $2::vector ASC
       LIMIT 1`,
      [categoryId, vec]
    );
    if (!rows[0]) return SEED_TEMPLATES.find((t) => t.categoryId === categoryId) ?? SEED_TEMPLATES[0];
    const r = rows[0];
    return {
      id: r.id,
      categoryId: r.category_id,
      goal: r.goal_id,
      title: r.title,
      shape: r.shape,
      role: r.role,
      skeleton: r.skeleton,
      formatGuide: r.format_guide,
      avoidRules: r.avoid_rules,
      simpleWordBudget: r.simple_word_budget,
      complexWordBudget: r.complex_word_budget
    };
  }

  async lookupSemanticCache(scope: string, rawInput: string, minSimilarity = 0.94): Promise<CacheHit | null> {
    const vec = toPgVectorLiteral(embedText(rawInput));
    const maxDistance = 1 - minSimilarity;
    const { rows } = await this.pool.query<{
      id: string;
      distance: number;
      response_json: BuildPromptResponse;
    }>(
      `SELECT id, (embedding <=> $2::vector) AS distance, response_json
       FROM semantic_cache
       WHERE cache_scope = $1 AND (embedding <=> $2::vector) <= $3
       ORDER BY distance ASC
       LIMIT 1`,
      [scope, vec, maxDistance]
    );
    if (!rows[0]) return null;
    await this.pool.query('UPDATE semantic_cache SET hit_count = hit_count + 1 WHERE id = $1', [rows[0].id]);
    return {
      id: rows[0].id,
      similarity: 1 - Number(rows[0].distance),
      response: rows[0].response_json
    };
  }

  async storeSemanticCache(scope: string, rawInput: string, response: BuildPromptResponse): Promise<void> {
    const vec = toPgVectorLiteral(embedText(rawInput));
    await this.pool.query(
      `INSERT INTO semantic_cache (id, cache_scope, raw_input, response_json, embedding)
       VALUES ($1, $2, $3, $4::jsonb, $5::vector)`,
      [crypto.randomUUID(), scope, rawInput, JSON.stringify(response), vec]
    );
  }

  async recordHistory(entry: Omit<HistoryRecord, 'id' | 'createdAt'>): Promise<HistoryRecord> {
    const id = crypto.randomUUID();
    const vec = toPgVectorLiteral(embedText(`${entry.categoryId} ${entry.goal} ${entry.promptText}`));
    const { rows } = await this.pool.query<{ created_at: Date }>(
      `INSERT INTO prompt_history
        (id, user_id, category_id, goal, chips_json, prompt_text, word_count, target_ai, outcome, embedding)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10::vector)
       RETURNING created_at`,
      [
        id,
        entry.userId,
        entry.categoryId,
        entry.goal,
        JSON.stringify(entry.chips),
        entry.promptText,
        entry.wordCount,
        entry.targetAi,
        entry.outcome,
        vec
      ]
    );
    return { ...entry, id, createdAt: rows[0].created_at.toISOString() };
  }

  async updateHistoryOutcome(historyId: string, outcome: FeedbackOutcome, targetAi?: string): Promise<void> {
    await this.pool.query(
      `UPDATE prompt_history
       SET outcome = $2, target_ai = COALESCE($3, target_ai)
       WHERE id = $1`,
      [historyId, outcome, targetAi ?? null]
    );
  }

  async listUserHistory(userId: string, limit = 100): Promise<HistoryRecord[]> {
    const { rows } = await this.pool.query<{
      id: string;
      user_id: string;
      category_id: CategoryId;
      goal: string;
      chips_json: Record<string, string>;
      prompt_text: string;
      word_count: number;
      target_ai: string | null;
      outcome: FeedbackOutcome;
      created_at: Date;
    }>(
      `SELECT id, user_id, category_id, goal, chips_json, prompt_text, word_count, target_ai, outcome, created_at
       FROM prompt_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`,
      [userId, limit]
    );
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      categoryId: r.category_id,
      goal: r.goal,
      chips: r.chips_json ?? {},
      promptText: r.prompt_text,
      wordCount: r.word_count,
      targetAi: r.target_ai,
      outcome: r.outcome,
      createdAt: r.created_at.toISOString()
    }));
  }

  async getBehaviorProfile(userId: string): Promise<UserBehaviorProfile | null> {
    const { rows } = await this.pool.query<{
      user_id: string;
      usual_shortcuts: UserBehaviorProfile['usualShortcuts'];
      preferred_tools: UserBehaviorProfile['preferredTools'];
      stats_json: { totalPrompts?: number; positiveRate?: number };
      updated_at: Date;
    }>('SELECT user_id, usual_shortcuts, preferred_tools, stats_json, updated_at FROM user_behavior_profiles WHERE user_id = $1', [
      userId
    ]);
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      userId: r.user_id,
      usualShortcuts: r.usual_shortcuts ?? [],
      preferredTools: r.preferred_tools ?? {},
      totalPrompts: r.stats_json?.totalPrompts ?? 0,
      positiveRate: r.stats_json?.positiveRate ?? 0,
      updatedAt: r.updated_at.toISOString()
    };
  }

  async saveBehaviorProfile(profile: UserBehaviorProfile): Promise<void> {
    await this.pool.query(
      `INSERT INTO user_behavior_profiles (user_id, usual_shortcuts, preferred_tools, stats_json, updated_at)
       VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, NOW())
       ON CONFLICT (user_id) DO UPDATE SET
         usual_shortcuts = EXCLUDED.usual_shortcuts,
         preferred_tools = EXCLUDED.preferred_tools,
         stats_json = EXCLUDED.stats_json,
         updated_at = NOW()`,
      [
        profile.userId,
        JSON.stringify(profile.usualShortcuts),
        JSON.stringify(profile.preferredTools),
        JSON.stringify({ totalPrompts: profile.totalPrompts, positiveRate: profile.positiveRate })
      ]
    );
  }
}

export async function createVectorStore(databaseUrl?: string, localPath?: string | null): Promise<VectorStore> {
  if (databaseUrl) {
    const pgStore = new PgVectorStore(databaseUrl);
    await pgStore.init();
    return pgStore;
  }
  const localStore = new LocalVectorStore(localPath ?? path.resolve(process.cwd(), '.data/mr-prompt-store.json'));
  await localStore.init();
  return localStore;
}
