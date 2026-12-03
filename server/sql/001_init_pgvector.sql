-- Mr Prompt Postgres + pgvector schema
-- One database handles relational state, behaviour analytics, and 384-dim HNSW vector search.

CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Opt-in user preferences & facts (viewable and deletable by the user)
CREATE TABLE IF NOT EXISTS user_consent (
  user_id TEXT PRIMARY KEY,
  memory_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_memories (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'learned', -- 'explicit' | 'learned'
  embedding vector(384) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, key)
);

CREATE INDEX IF NOT EXISTS idx_user_memories_user ON user_memories (user_id);
CREATE INDEX IF NOT EXISTS idx_user_memories_vec
  ON user_memories USING hnsw (embedding vector_cosine_ops);

-- 2. Expert prompt templates with strict word budgets
CREATE TABLE IF NOT EXISTS expert_templates (
  id TEXT PRIMARY KEY,
  category_id TEXT NOT NULL,
  goal_id TEXT NOT NULL,
  title TEXT NOT NULL,
  shape TEXT NOT NULL DEFAULT 'text', -- 'text' | 'visual'
  role TEXT NOT NULL,
  skeleton TEXT NOT NULL,
  format_guide TEXT NOT NULL,
  avoid_rules TEXT NOT NULL,
  simple_word_budget INT NOT NULL DEFAULT 80,
  complex_word_budget INT NOT NULL DEFAULT 180,
  embedding vector(384) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_expert_templates_cat ON expert_templates (category_id);
CREATE INDEX IF NOT EXISTS idx_expert_templates_vec
  ON expert_templates USING hnsw (embedding vector_cosine_ops);

-- 3. Semantic request cache (cuts Mr Prompt LLM spend to 0 on cache hits)
CREATE TABLE IF NOT EXISTS semantic_cache (
  id TEXT PRIMARY KEY,
  cache_scope TEXT NOT NULL, -- category_id + ':' + site + ':' + chip_signature
  raw_input TEXT NOT NULL,
  response_json JSONB NOT NULL,
  embedding vector(384) NOT NULL,
  hit_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_semantic_cache_scope ON semantic_cache (cache_scope);
CREATE INDEX IF NOT EXISTS idx_semantic_cache_vec
  ON semantic_cache USING hnsw (embedding vector_cosine_ops);

-- 4. Prompt history + outcome signals for the Behaviour Analyst
CREATE TABLE IF NOT EXISTS prompt_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  category_id TEXT NOT NULL,
  goal TEXT NOT NULL,
  chips_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  prompt_text TEXT NOT NULL,
  word_count INT NOT NULL,
  target_ai TEXT,
  outcome TEXT NOT NULL DEFAULT 'generated', -- 'generated' | 'inserted' | 'copied' | 'thumbs_up' | 'thumbs_down' | 'rewrite'
  embedding vector(384) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prompt_history_user ON prompt_history (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prompt_history_vec
  ON prompt_history USING hnsw (embedding vector_cosine_ops);

-- 5. Precomputed Behaviour Analyst profile ("Your usual" + per-category AI scores)
CREATE TABLE IF NOT EXISTS user_behavior_profiles (
  user_id TEXT PRIMARY KEY,
  usual_shortcuts JSONB NOT NULL DEFAULT '[]'::jsonb,
  preferred_tools JSONB NOT NULL DEFAULT '{}'::jsonb,
  stats_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
