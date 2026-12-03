// On-device vector memory: the request cache, prompts that worked, and the behaviour event log.
// Storage is injected (IndexedDB in the extension, an in-memory map in tests), so this module
// has no Chrome APIs.
//
// Prompt records keep a hash vector (hvec, always available). When the user's AI provider can
// make embeddings, prompt records also keep { vec, space } for meaning-based search; vectors
// from different spaces are never compared.
//
// Records:  { id, kind: 'cache', key, line, hvec, result, createdAt, usedAt }
//           { id, kind: 'prompt', categoryId, line, text, hvec, vec?, space?, good, createdAt, usedAt }
// Events:   see behaviour.js

import { cosine, hashEmbed } from './vector.js';
import { MAX_EVENTS } from './behaviour.js';

export const RECORDS = 'records';
export const EVENTS = 'events';
export const CAPS = { cache: 200, prompt: 500 };
export const EXAMPLE_MIN_SIM = 0.35;

export function normalizeLine(line) {
  return (line ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Same site, task, goal and chip values, plus the variant: the provider, model and check setting
// that produced the answer (pipeline.js cacheVariant), so changing any of them is a miss.
// Lines must match exactly after normalizeLine. No fuzzy matching: two lines that differ in one
// word ("before Friday" / "before Monday") are different requests.
export function cacheKey(brief, variant = '') {
  const slots = Object.keys(brief.slots ?? {})
    .sort()
    .map((id) => `${id}=${brief.slots[id]}`)
    .join('&');
  return [variant, brief.site ?? '', brief.categoryId, brief.goalLabel ?? '', slots].join('|');
}

export function createMemoryAdapter() {
  const stores = { [RECORDS]: new Map(), [EVENTS]: new Map() };
  return {
    async getAll(store) {
      return [...stores[store].values()].map((value) => structuredClone(value));
    },
    async put(store, value) {
      stores[store].set(value.id, structuredClone(value));
    },
    async delete(store, id) {
      stores[store].delete(id);
    },
    async clear(store) {
      stores[store].clear();
    }
  };
}

let counter = 0;
const defaultId = () => `${Date.now().toString(36)}-${(counter += 1).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// embedder: async (text) => ({ space, vec }) | null
export function createMemory({ adapter, embedder = async () => null, now = () => Date.now(), newId = defaultId }) {
  let lastEmbedding = { text: null, value: null };

  async function embedOnce(text) {
    if (lastEmbedding.text === text) return lastEmbedding.value;
    let value = null;
    try {
      value = await embedder(text);
    } catch {
      value = null;
    }
    lastEmbedding = { text, value };
    return value;
  }

  async function recordsOf(kind) {
    return (await adapter.getAll(RECORDS)).filter((record) => record.kind === kind);
  }

  // Least recently used goes first.
  async function evict(kind) {
    const list = await recordsOf(kind);
    const extra = list.length - CAPS[kind];
    if (extra <= 0) return;
    list.sort((a, b) => a.usedAt - b.usedAt);
    for (const record of list.slice(0, extra)) await adapter.delete(RECORDS, record.id);
  }

  async function touch(record) {
    await adapter.put(RECORDS, { ...record, usedAt: now() });
  }

  return {
    async cacheGet(brief, variant = '') {
      const key = cacheKey(brief, variant);
      const line = normalizeLine(brief.line);
      const hit = (await recordsOf('cache')).find((record) => record.key === key && record.line === line);
      if (!hit || !hit.result?.text) return null;
      await touch(hit);
      return hit.result;
    },

    // An empty answer is never stored: it would come back as a blank prompt.
    async cachePut(brief, result, variant = '') {
      if (!result?.text?.trim()) return;
      const key = cacheKey(brief, variant);
      const line = normalizeLine(brief.line);
      const existing = (await recordsOf('cache')).find((record) => record.key === key && record.line === line);
      const time = now();
      await adapter.put(RECORDS, {
        id: existing?.id ?? newId(),
        kind: 'cache',
        key,
        line,
        result,
        createdAt: existing?.createdAt ?? time,
        usedAt: time
      });
      await evict('cache');
    },

    async remember({ categoryId, line, text }) {
      const time = now();
      const id = newId();
      const embedding = await embedOnce(line);
      await adapter.put(RECORDS, {
        id,
        kind: 'prompt',
        categoryId,
        line,
        text,
        hvec: hashEmbed(line),
        vec: embedding?.vec ?? null,
        space: embedding?.space ?? null,
        good: false,
        createdAt: time,
        usedAt: time
      });
      await evict('prompt');
      return id;
    },

    async markGood(id) {
      const record = (await recordsOf('prompt')).find((item) => item.id === id);
      if (record) await adapter.put(RECORDS, { ...record, good: true, usedAt: now() });
    },

    // Past prompts that worked for similar requests in the same category.
    async similar({ categoryId, line }, k = 2) {
      const pool = (await recordsOf('prompt')).filter((record) => record.good && record.categoryId === categoryId);
      if (!pool.length || !line) return [];
      const embedding = await embedOnce(line);
      const hquery = hashEmbed(line);
      return pool
        .map((record) => ({
          record,
          score:
            embedding && record.space === embedding.space && record.vec
              ? cosine(embedding.vec, record.vec)
              : cosine(hquery, record.hvec)
        }))
        .filter((hit) => hit.score >= EXAMPLE_MIN_SIM)
        .sort((a, b) => b.score - a.score)
        .slice(0, k)
        .map((hit) => hit.record);
    },

    async recordEvent(event) {
      await adapter.put(EVENTS, { ...event, id: newId(), at: now() });
      const events = await adapter.getAll(EVENTS);
      if (events.length > MAX_EVENTS) {
        events.sort((a, b) => a.at - b.at);
        for (const old of events.slice(0, events.length - MAX_EVENTS)) await adapter.delete(EVENTS, old.id);
      }
    },

    async events() {
      return (await adapter.getAll(EVENTS)).sort((a, b) => a.at - b.at);
    },

    // What the settings page shows. Vectors stay out of it.
    async list() {
      const records = await adapter.getAll(RECORDS);
      const prompts = records
        .filter((record) => record.kind === 'prompt')
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(({ id, categoryId, line, text, good, createdAt }) => ({ id, categoryId, line, text, good, createdAt }));
      return {
        prompts,
        cacheCount: records.filter((record) => record.kind === 'cache').length,
        eventCount: (await adapter.getAll(EVENTS)).length
      };
    },

    async remove(id) {
      await adapter.delete(RECORDS, id);
    },

    async clear() {
      await adapter.clear(RECORDS);
      await adapter.clear(EVENTS);
      lastEmbedding = { text: null, value: null };
    }
  };
}
