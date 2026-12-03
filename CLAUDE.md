# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository layout

Two independent extensions that share no code:

- `chrome-extension/` — **Mr Prompt** (Manifest V3, plain ES modules, no build step, no dependencies). Version 0.1.0. Local-first: the whole pipeline runs in the extension with the user's own key.
- `vscode-extension/` — **PromptCraft** (TypeScript, also runs in Cursor/Antigravity). Own `package.json`, version 1.2.0.

`server/`, `docker-compose.yml` and `docs/SYSTEM_DESIGN.md` are an untracked experimental TypeScript server from another session. The extension does not call it and CI does not build it; the owner has not decided its fate (a future server is planned as Python FastAPI + pgvector). Don't wire the extension to it.

The root `package.json` exists only to run the Chrome extension's tests.

## Commands

Requires Node 20+ (CI uses 22).

```bash
npm test                                   # Chrome extension unit tests (node --test tests/*.test.mjs)
node --test --test-name-pattern="<name>" tests/agents.test.mjs   # single test

cd vscode-extension && npm ci && npm run build   # tsc -> dist/ (what CI runs)
npm run watch                                    # tsc -watch
npm run package                                  # vsce package -> .vsix
```

Run the VS Code extension by opening `vscode-extension/` in VS Code and pressing F5. Run the Chrome extension via `chrome://extensions` → Developer mode → Load unpacked → `chrome-extension/`. There is no linter configured. CI (`.github/workflows/ci.yml`) also validates that `chrome-extension/manifest.json` parses as JSON.

## Chrome extension architecture (Mr Prompt)

- `background.js` — MV3 service worker (`type: module`). Handles the `fix-prompt` command (Alt+P) and the `chrome.runtime.onMessage` handlers map (`MAKE_PROMPT`, `IMPROVE_PROMPT`, `RECORD_EVENT`, `GET_PROFILE`, `MEMORY_LIST`/`MEMORY_DELETE`/`MEMORY_CLEAR`, `TEST_CONNECTION`, `INSERT_TEXT`). It is the only place that calls the LLM. It builds deps (`settings`, behaviour `prof`, `memory`, `llm: callLLM`) and passes them to `lib/pipeline.js`.
- `content.js` — **not** declared in the manifest. The service worker injects it on demand via `chrome.scripting.executeScript` (`activeTab` + `scripting` permissions), and it guards against double injection. Alt+P writes back into the box it read; Insert from the panel (`MP_WRITE` with `focused: true`) writes into the box focused now. It shows the on-page card with Undo; the working card turns into an error after 40 s.
- `popup.*` — two or three actions: type a line or tap a tile, which sends `MAKE_PROMPT`; the result appears with chips; then Insert. A chip tap sends `MAKE_PROMPT { brief, overrides }`, which reuses the brief with no Intent call. Each request takes an id (`latestRequest`) and older responses are dropped. `options.*` — settings, the memory opt-in and the memory viewer.
- `data.js` — categories (keywords for the classifier, `essential` slot, goals, three questions each), generic questions, sites, and **sample (not live) AI rankings**.

### Agent pipeline (`lib/pipeline.js` → `makePrompt`)
Order: cache lookup → Intent → Prompt → Critic → Recommender → memory writes.
- **Intent** (`lib/intent.js`): `classifyHeuristic` (keywords, no tokens) produces a *brief* `{line, site, categoryId, goalLabel, slots, sources, confidence, source}`. Slots are answers to the category's three questions (or `GENERIC_QUESTIONS` for `anything`). An LLM JSON call (`settings.fastModel`, 60 tokens) runs only when confidence < `AI_THRESHOLD`. At most one question is asked (`essentialMissing`).
- **Prompt** (`lib/composer.js`): word budget 80 for simple, 180 for complex (build family, long lines, or a user who often hits "Didn't work"); `maxTokens` is derived from the budget. Complex briefs get up to 2 of the user's past *good* prompts as examples. `composeTemplate` is the no-AI fallback.
- **Critic**: `checkPrompt` (no AI). Only complex prompts get one LLM rewrite on failure; otherwise the result falls back to the template (`mode: 'basic'`).
- **Recommender**: `recommend(category, prof)` in `promptBuilder.js` moves the user's habitual AI to the top.
- **Behaviour** (`lib/behaviour.js`): `profile(events)` is computed on read from the event log, with no background job. Only slots with source `line`/`user` are recorded (`ownSlots`), so memory-filled values don't reinforce themselves.
- **Memory** (`lib/memory.js` + `lib/vector.js`, stored via `lib/idbStore.js` in IndexedDB): the request cache, remembered prompts and events. The cache is always on, stores AI results only, never stores empty text, and matches **exactly**: key = `cacheVariant(settings)` (provider:model:checks) | site | category | goal | slots, plus the normalized line (case and spaces only). Never reintroduce fuzzy cache matching: one different word ("Friday"/"Monday") is a different request. `improvePrompt` caches only rewrites that pass the check. Prompts and events are kept only when `settings.memoryEnabled` (opt-in); only new requests count as `made`. Prompt records keep a hash vector and, with OpenAI/Gemini, a provider embedding `{space, vec}`; vectors from different spaces are never compared.

### Module rules
- Everything in `lib/` except `idbStore.js` and `store.js` must stay free of `chrome.*`/`indexedDB` so the tests can import it in Node. Pass storage and the LLM in (`createMemory({ adapter })`, `makePrompt(input, { llm, memory, ... })`); tests use `createMemoryAdapter()` and a fake `llm`.
- `store.js` is the only `chrome.storage` layer. It uses `local`, not `sync`, so API keys never sync through the browser account.
- `callLLM(settings, system, user, { model, maxTokens })`: pass an explicit `maxTokens` for new call sites. The default of 900 is the old cap. Every network call goes through `fetchWithTimeout` (25 s, under Chrome's 30 s service-worker limit). Default models live in `PROVIDER_MODELS`; `modelFor` swaps a model left over from another provider. Anthropic needs the `anthropic-dangerous-direct-browser-access` header; Gemini takes its key in `x-goog-api-key`, never the URL.
- When adding a new LLM endpoint, also add its origin to `host_permissions` in `manifest.json`; the extension can only fetch origins listed there. Ollama also needs `OLLAMA_ORIGINS` set to the extension's origin (see README).

## VS Code extension architecture

`src/extension.ts` (activation, commands `promptcraft.openBuilder` / `enhanceSelection` / `testConnection`, the live builder webview), `src/contextReader.ts` (gathers workspace, git status, active file, diagnostics and session history), `src/llmClient.ts` (provider calls driven by `promptcraft.*` settings). Compiled output goes to `vscode-extension/dist/` (gitignored); `main` points at `./dist/extension.js`.
