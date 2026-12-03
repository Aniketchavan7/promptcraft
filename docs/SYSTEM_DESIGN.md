# Mr Prompt — Multi-Agent & Vector DB System Design

## 1. Design Goals

1. **2–3 user actions max:**
   - **Shortcut (`Alt+P`):** 1 key press in any text box upgrades the rough draft in place.
   - **Builder (`Alt+Shift+P` / toolbar):** Type one line or tap a tile (or tap a **"Your usual"** shortcut) -> review prompt with tappable context chips -> press **Insert**. At most **1 question** is asked, and only when an essential detail is missing.
2. **Double-sided token efficiency:**
   - Minimize **upstream tokens** spent by Mr Prompt generating the prompt.
   - Minimize **downstream tokens** burned by the user regenerating weak answers in ChatGPT, Claude, Gemini, or Cursor.
3. **Personalized AI routing & memory:**
   - Learn which tasks, formats, and AI tools work best for each user via an offline **Behaviour Analyst** and an opt-in, user-controllable **Vector DB** (`Postgres + pgvector`).

---

## 2. High-Level Architecture

```mermaid
flowchart TB
  subgraph Client["Chrome Extension (MV3)"]
    Shortcut["Alt+P Shortcut (1 step)"]
    Panel["2-3 Step Builder Panel\nQuick Line · Tiles · 'Your Usual' · Smart Chips"]
    PrivacyUI["Settings & Memory Control\nOpt-in · View · Delete"]
  end

  subgraph Server["Mr Prompt Agent Server (TypeScript / Node.js)"]
    API["HTTP API (/v1/prompt/build, /v1/events, /v1/memory)"]
    CacheCheck["1. Semantic Cache Lookup\n(cosine >= 0.94 -> 0 LLM tokens)"]
    Intent["2. Intent Agent (Small/Fast Model)\nStructured Brief + Confidence + Max 1 Question"]
    PromptAg["3. Prompt Agent (Routed Model)\nSimple <=80w (Small) | Complex <=180w (Large)"]
    Critic["4. Conditional Critic Agent\nRuns ONLY if confidence < 0.78 or structure fails"]
    Rec["5. Recommender (0 LLM Calls)\nLeaderboard Rank + User Win-Rate"]
    Analyst["6. Behaviour Analyst (Async / Offline, 0 LLM Calls)\nComputes 'Your Usual' + Tool Affinity + Learned Chips"]
  end

  subgraph DB["Postgres 16 + pgvector (HNSW vector_cosine_ops)"]
    V1[("semantic_cache")]
    V2[("expert_templates")]
    V3[("user_memories (opt-in)")]
    V4[("prompt_history")]
    V5[("user_behavior_profiles")]
  end

  Shortcut --> API
  Panel --> API
  PrivacyUI --> API

  API --> CacheCheck
  CacheCheck <--> V1
  CacheCheck -- "Cache Miss" --> Intent
  Intent <--> V3
  Intent --> PromptAg
  PromptAg <--> V2
  PromptAg --> Critic
  Critic --> Rec
  Rec <--> V5
  Rec --> V4
  API -. "Events (inserted / thumbs / rewrite)" .-> Analyst
  Analyst --> V5
  Analyst --> V3
```

> **Local developer ergonomics:** When `DATABASE_URL` points to Postgres (`docker compose up -d`), the server uses `PgVectorStore` (`pgvector` HNSW). When `DATABASE_URL` is unset, the server automatically falls back to `LocalVectorStore` (persisted JSON + exact cosine similarity) with the identical TypeScript interface so contributors can run the full stack in one command without Docker.

---

## 3. Agent & Component Responsibilities

### 3.1 Intent Agent (`server/src/agents/intentAgent.ts`)
- **Model tier:** Small, low-latency model (`gpt-4o-mini` / `claude-3-5-haiku-latest` / `gemini-2.0-flash` / `llama3.2:3b`), with a deterministic rule+keyword classifier when running without an API key.
- **Inputs:** User's rough text (or tapped category tile), active site (`ChatGPT`, `Claude`, `Gemini`, etc.), and top-3 retrieved opt-in `user_memories` (`<= 120` tokens).
- **Output (`IntentBrief`):**
  - `categoryId` & `goal`
  - `complexity`: `'simple' | 'complex'` (drives model routing and the 80w vs 180w word budget)
  - `chips`: pre-filled context chips (e.g. `Language: TypeScript`, `Style: Concise`, `Output: Code + test`) merged from input + user memory
  - `missingQuestion`: `null` in ~85% of requests; **at most 1 short tap question** when the request is genuinely ambiguous (`confidence < 0.72`)
  - `confidence`: `0.0 – 1.0`

### 3.2 Prompt Agent (`server/src/agents/promptAgent.ts`)
- **Model routing:**
  - `simple` requests -> **Small model** filling a vector-retrieved `expert_template` (`<= 80 words`).
  - `complex` requests (architecture, multi-constraint debugging, system specs) -> **Large model** (`<= 180 words`).
- **Structure:**
  - Text tasks: `Role`, `Task`, `Context`, `Format`, `Limits`.
  - Visual tasks (`image`, `video`): `Prompt`, `Keep`, `Avoid`.

### 3.3 Conditional Critic Agent (`server/src/agents/criticAgent.ts`)
- **Step 1 (Deterministic, 0 tokens):** Verifies required sections, checks every active chip is represented, enforces the word budget (`80w` / `180w` + 15% tolerance), and rejects leaked `undefined` or meta-commentary.
- **Step 2 (Conditional LLM repair):** Invoked **only** when the deterministic check fails OR `brief.confidence < 0.78`. High-confidence valid prompts skip the Critic LLM call completely.

### 3.4 Recommender (`server/src/agents/recommender.ts`)
- **0 LLM calls.** Scores candidate tools for `brief.categoryId` using:
  $$\text{Score}(t) = \text{RankScore}(t) + 0.35 \times \text{UserAffinity}(u, c, t)$$
  where `UserAffinity` comes from the user's historical `inserted + 2*thumbs_up - 2*thumbs_down - rewrite` events in that category.
- Returns the top pick, 2 alternatives, and a plain-English one-line reason (e.g., *"Top-ranked for coding and your most-used tool for Bug prompts"*).

### 3.5 Behaviour Analyst (`server/src/agents/behaviorAnalyst.ts`)
- Runs asynchronously after feedback events (`inserted`, `copied`, `thumbs_up`, `thumbs_down`, `rewrite`, `ai_opened`) — **never blocks the user's prompt request and uses 0 LLM tokens**.
- Computes:
  1. **"Your usual" shortcuts** (top 3 recurring `category + goal + chip` combinations with positive outcomes) surfaced on the extension home screen for 2-click reuse.
  2. **Per-category tool win-rates** fed into the Recommender.
  3. **Learned preference memories** (e.g., recurring `language=TypeScript` or `tone=Direct`), written to `user_memories` **only** when `memory_opt_in = true`.

---

## 4. Vector Database Design (`Postgres + pgvector`)

Why **Postgres + `pgvector`** over a standalone vector store:
- Single transactional store for relational consent/profiles (`user_consent`, `user_behavior_profiles`) AND vector similarity (`user_memories`, `expert_templates`, `semantic_cache`, `prompt_history`).
- HNSW indexes (`USING hnsw (embedding vector_cosine_ops)`) give sub-5ms recall up to millions of rows without operating a second distributed database.
- Privacy deletion (`DELETE FROM user_memories WHERE user_id = $1`) is ACID-immediate.

---

## 5. The 13 Token-Saving Techniques

### Group A — Cutting Mr Prompt's Own Token Spend (7)
1. **Semantic cache first (`semantic_cache`):** Near-identical requests within the same `(category, site, chips)` scope (`cosine >= 0.94`) return immediately with **0 LLM tokens**.
2. **Small-model Intent Agent:** Classification and slot extraction use a compact prompt and `<120` output tokens on a small model.
3. **Complexity-gated model tiering:** Large models are reserved strictly for `complexity === 'complex'`; everyday tasks stay on the fast tier.
4. **Vector template slot-filling:** Retrieving the closest `expert_template` from `pgvector` lets the Prompt Agent fill proven slots instead of reasoning from scratch.
5. **Top-K micro-memory (`k = 3`, `<= 120` tokens):** Only the 3 closest memory facts are injected, never raw chat logs.
6. **Conditional Critic:** Deterministic validation runs in JS; the Critic LLM only fires on low confidence (`< 0.78`) or structural failure.
7. **Zero-LLM Recommender & offline Behaviour Analyst:** Tool recommendations and `"Your usual"` shortcuts are pure math over event counters.

### Group B — Cutting Downstream User Retry / Regeneration Tokens (6)
8. **Pre-filled context chips from memory:** Injects stack, audience, level, and style up front so the user doesn't burn a second turn saying *"rewrite that in TypeScript"*.
9. **Explicit `Format:` contract:** Tells the target AI the exact output layout (e.g., *"Root cause in 1 line, patched code block, 1 verification command"*), preventing verbose essays.
10. **Strict prompt word budgets (`80w` simple / `180w` complex):** Keeps input tokens tight and focused on signal.
11. **Anti-fluff `Limits:` / `Avoid:` rules:** Explicitly forbids preamble, apologies, and generic disclaimers in the downstream AI's reply.
12. **`[Bracketed placeholders]` over hallucinated details:** Marks missing literals (`[paste error stack]`) clearly before the user hits Send.
13. **Site- & modality-specific shaping:** Formats visual prompts (`Prompt / Keep / Avoid`) for Midjourney/Runway and structured engineering prompts for Claude/ChatGPT/Cursor.
