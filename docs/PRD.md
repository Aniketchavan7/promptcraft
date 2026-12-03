# Mr Prompt — PRD (system design summary)

As of Dec 3, 2026.

> Source: the full PRD document is not stored in this repository. This file holds the PRD system-design summary exactly as it was shared on Dec 3, 2026, plus the request it answered. The "How it was built" section at the end records how the shipped extension differs from this design.

## The request

> Make fewer steps so it is easy to use. Create an agent to understand the user's input and another agent to process it and give a proper prompt to use, and analyse the user's behaviour to suggest which AI to use for which work. The goal is to use proper prompts efficiently and use fewer tokens on regeneration. Use a high-level engineering architecture to build this flow, and use a vector DB to store the user's things.

## System design (as summarised in the PRD)

The PRD has a system design section with an architecture diagram, and the builder flow is cut to two or three actions. It sits right after "Surfaces and architecture" in the same document.

### The design

- **Intent agent:** reads the rough text, the site and the user's memory, and returns a structured brief with a confidence score. It runs on a small, fast model.
- **Prompt agent:** writes the prompt from that brief, a retrieved template and the user's memory. It uses a large model only for complex requests.
- **Critic agent:** checks the prompt, but only when confidence is low.
- **Recommender:** picks the best AI from the rankings plus the user's own history, with no AI call.
- **Behaviour analyst:** an offline job that learns what works for each user and offers "Your usual" suggestions.
- **Vector database:** holds user memory, prompt history, expert templates, examples and a request cache. Memory is opt-in and the user can view and delete it.

### Fewer steps

- The shortcut stays at one key press.
- The builder drops from up to six actions to two or three: type one line or tap a tile, the prompt appears, press Insert.
- Details are filled from memory and shown as chips the user can tap to change. At most one question is asked, and only when something essential is missing.

### Token saving

The section lists 13 techniques in two groups. One group cuts what Mr Prompt spends (cache first, small model where possible, template filling, short memory, conditional critic). The other cuts what the user burns on retries (full context up front, explicit format and length, a word budget per prompt).

### Decisions

- **Database:** start with Postgres and its pgvector extension, so one database does both jobs. A dedicated vector database would only be worth the extra system at high search volume.
- **Word budgets:** 80 words for a simple prompt and 180 for a complex one are proposals, not measured numbers.
- **Server language:** TypeScript or Python was left open.

## How it was built (Dec 3, 2026)

The owner chose **local-first**: everything runs inside the Chrome extension with the user's own AI key, and no server. A future sync server is planned as **Python (FastAPI) + Postgres/pgvector**.

| PRD design | Shipped in the extension |
| --- | --- |
| Intent agent on a small model | Keyword classifier first (no tokens); a small model (60-token reply) only when it is unsure |
| Prompt agent with retrieved templates | Category templates in `data.js`; word budget 80 or 180; up to 2 of the user's past good prompts as style examples for complex requests |
| Critic only when confidence is low | Checks without AI on every prompt; one AI rewrite only for complex prompts |
| Recommender from rankings + history | Same, no AI call; the user's habitual AI moves to the top (rankings are still sample data) |
| Behaviour analyst as an offline job | Computed on demand from the on-device event log |
| Vector database (Postgres + pgvector) | IndexedDB on the device: request cache, remembered prompts, events; hash vectors, plus OpenAI/Gemini embeddings when memory is on |
| Request cache with similarity match | Exact match only (line, details, provider, model, check setting): a fuzzy match served wrong facts |
| Memory opt-in, viewable, deletable | Same, in Settings |
