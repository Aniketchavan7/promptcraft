# Mr Prompt & PromptCraft

Turn one rough line into an expert, token-efficient AI prompt—and pick the right AI tool automatically.

- **Mr Prompt (`chrome-extension/`)**: Chrome extension. Runs the whole agent pipeline on your device with your own AI key, or in Basic mode with no key.
- **PromptCraft (`vscode-extension/`)**: VS Code / Cursor / Antigravity extension.

---

## Use Mr Prompt in 2 Steps (Chrome)

### Setup once
1. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and pick `chrome-extension/`.
2. *(Optional)* Click the Mr Prompt icon -> **⚙** -> paste an API key (or pick local Ollama). Without a key, Basic templates still work immediately.

### Everyday use (2–3 actions)
- **In any text box (`1 key`):** Type a rough line and press **`Alt+P`**. Your draft is upgraded in place with an **Undo** button.
- **From the panel (`2–3 clicks`):**
  1. Press **`Alt+Shift+P`** (or click the icon), then type one line + press **Enter**, tap **Your usual**, or tap a task tile.
  2. Tap any detail chip to tweak it (pre-filled from your opt-in memory), then click **Insert**.

---

## Memory and privacy

- Your API key and settings stay in this browser (`chrome.storage.local`, never synced).
- Memory is off by default. Turn it on in **⚙ Settings** to have Mr Prompt fill in the details you usually pick and show your usual tasks. You can view, delete or clear it there.
- Repeated requests (the same line, details, provider, model and check setting) are answered from a local cache with no AI call.
- With OpenAI or Gemini and memory on, each request line is also sent to that provider's embedding service to find similar past prompts.
- Every AI call stops after 25 seconds with a clear error.

> `server/`, `docker-compose.yml` and `docs/SYSTEM_DESIGN.md` describe an experimental TypeScript server from another session. The extension does not connect to it, and it has open security issues, so do not run it on a shared network. A future sync server is planned as Python (FastAPI) + Postgres/pgvector.

---

## PromptCraft (VS Code / Cursor)

```bash
cd vscode-extension
npm install
npm run build
```

Open `vscode-extension/` in VS Code / Cursor and press **`F5`**, then press **`Cmd+Alt+E`** (`Ctrl+Alt+E` on Windows/Linux).

---

## Run All Tests

```bash
npm test                     # Chrome extension, agent, memory, vector and AI-client tests
```

---

## Repository Layout

```text
chrome-extension/      Mr Prompt MV3 extension (2-3 step builder + on-device memory)
vscode-extension/      PromptCraft VS Code / Cursor extension
tests/                 Unit tests for Chrome extension & agent pipeline
```
