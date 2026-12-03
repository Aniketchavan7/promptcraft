# ✨ PromptCraft — Context-Aware Prompt Enhancer

**PromptCraft** is a context-aware prompt assistant with both a **Chrome Extension** (for ChatGPT, Gemini, and Claude Web) and a **VS Code Extension** (for VS Code, Cursor, and Antigravity). It reads your active conversation or IDE workspace context and gives **live, debounced prompt suggestions as you type**.

---

## Features

- **Multi-Provider Support:**
  - **xKiro API** (`https://api.xkiro.com/v1/chat/completions`)
  - **BYOK Cloud:** OpenAI, Google Gemini, Anthropic Claude, or any Custom OpenAI-compatible endpoint
  - **Local LLMs (Free / Private):** Ollama (`http://localhost:11434`) & LM Studio (`http://localhost:1234`)
- **Chrome Extension (`chrome-extension/`):**
  - Works on `chatgpt.com`, `chat.openai.com`, `gemini.google.com`, and `claude.ai`.
  - Reads existing conversation history from the DOM (works on new chats, old chats, and tabs opened mid-conversation).
  - **Rolling Summary + Recent Window:** Automatically summarizes older messages in long conversations and caches the summary per chat URL while keeping recent messages in full.
  - **Live Suggestions + Shortcuts:** Debounced auto-suggestions as you type, `Tab` / **Apply** to accept, `Esc` to dismiss, and `Ctrl+Shift+E` to enhance immediately.
- **VS Code Extension (`vscode-extension/`):**
  - Reads your workspace name, open tabs, active file & language, diagnostics (errors/warnings), and selected/surrounding code.
  - **Live Prompt Builder (`Ctrl+Alt+E` / `Cmd+Alt+E`):** Side panel with live suggestions and **Session Memory** (rolling summary across turns).
  - **Enhance Selected Prompt:** Command to rewrite selected prompt text directly in an editor.

---

## Project Structure

```text
prompt/
├── chrome-extension/       # Manifest V3 Chrome extension
│   ├── lib/promptEngine.js # Shared prompt & rolling-summary engine
│   ├── background.js       # Service worker & LLM API caller
│   ├── content.js          # DOM context extractor & floating overlay
│   ├── content.css         # Overlay styles
│   ├── popup.html          # Settings popup UI
│   ├── popup.js            # Settings persistence
│   └── manifest.json       # Extension manifest
├── vscode-extension/       # TypeScript VS Code / Cursor / Antigravity extension
│   ├── src/
│   │   ├── extension.ts    # Commands, status bar, Live Prompt Builder webview
│   │   ├── contextReader.ts# Workspace, tabs, diagnostics & code reader
│   │   └── llmClient.ts    # Multi-provider LLM client & session summarizer
│   ├── package.json        # VS Code Marketplace manifest
│   └── tsconfig.json
└── tests/                  # Automated unit & E2E tests (Node.js)
    ├── promptEngine.test.mjs
    ├── ollama.e2e.test.mjs
    └── xkiro.e2e.test.mjs
```

---

## Setup Guide

### 1. Chrome Extension Setup

1. Open Google Chrome and navigate to `chrome://extensions`.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `chrome-extension/` folder.
4. Pin **PromptCraft** from the Chrome toolbar and click its icon to configure:
   - **xKiro API:** Select `xKiro API (BYOK)`, enter your xKiro API key, endpoint `https://api.xkiro.com/v1/chat/completions`, and model (e.g., `gpt-4o-mini`).
   - **Ollama (Local):**
     1. Allow Chrome extension CORS in Ollama (Windows PowerShell):
        ```powershell
        setx OLLAMA_ORIGINS "*"
        ```
        Then restart Ollama.
     2. Pull a model (e.g., `ollama pull llama3.2:3b`).
     3. In PromptCraft popup, select `Ollama (Local)`, URL `http://localhost:11434`, and model `llama3.2:3b`.
5. Open `chatgpt.com`, `gemini.google.com`, or `claude.ai` (refresh any already-open tab once) and start typing!
   - **`Tab`** or **Apply**: Replace your draft with the enhanced prompt.
   - **`Esc`**: Dismiss the suggestion.
   - **`Ctrl+Shift+E`**: Trigger enhancement immediately.

---

### 2. VS Code Extension Setup (VS Code / Cursor / Antigravity)

#### Build from Source
```bash
cd vscode-extension
npm install
npm run build
```

#### Run in Development Mode
1. Open the `vscode-extension/` folder in VS Code.
2. Press **`F5`** to launch an **Extension Development Host** window.

#### Package & Install `.vsix` (or Publish to Marketplace)
```bash
cd vscode-extension
npm install -g @vscode/vsce
vsce package
```
Then in VS Code / Cursor / Antigravity:
1. Open Extensions (`Ctrl+Shift+X`) → click **`...`** → **Install from VSIX...** → choose `promptcraft-enhancer-1.1.0.vsix`.
2. Open Settings (`Ctrl+,`) and search for `promptcraft` to set:
   - `promptcraft.provider`: `xkiro`, `openai`, `gemini`, `anthropic`, `ollama`, `lmstudio`, or `custom`
   - `promptcraft.apiKey`: Your API key (not needed for Ollama/LM Studio)
   - `promptcraft.customUrl`: `https://api.xkiro.com/v1/chat/completions` (for xKiro)
   - `promptcraft.model`: e.g., `gpt-4o-mini` or `llama3.2:3b`
3. Press **`Ctrl+Alt+E`** (`Cmd+Alt+E` on Mac) or click **`✨ PromptCraft`** in the status bar to open the **Live Prompt Builder**.

---

## Running Tests

Requires **Node.js 20+** (uses built-in `node --test`).

### Unit Tests
```bash
node --test tests/promptEngine.test.mjs
```

### Live Ollama E2E Tests
Make sure Ollama is running (`ollama serve`) with `llama3.2:3b` and `qwen3:1.7b` pulled:
```bash
node --test tests/ollama.e2e.test.mjs
```

### Live xKiro E2E Test
```powershell
$env:XKIRO_API_KEY="your-xkiro-key"
node --test tests/xkiro.e2e.test.mjs
```
