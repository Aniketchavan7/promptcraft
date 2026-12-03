import * as vscode from 'vscode';
import { enhancePrompt, getConfig, PromptMode, SessionTurn, summarizeSessionTurns, testConnection } from './llmClient';
import { getWorkspaceContext } from './contextReader';

const SESSION_KEY = 'promptcraft.sessionTurns';
const SUMMARY_KEY = 'promptcraft.sessionSummary';
const MAX_RECENT_TURNS = 6;

export function activate(context: vscode.ExtensionContext) {
  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusBarItem.text = '$(sparkle) PromptCraft';
  statusBarItem.tooltip = 'Open PromptCraft Live Prompt Builder (Ctrl+Alt+E)';
  statusBarItem.command = 'promptcraft.openBuilder';
  statusBarItem.show();
  context.subscriptions.push(statusBarItem);

  const openBuilderCmd = vscode.commands.registerCommand('promptcraft.openBuilder', () => {
    const panel = vscode.window.createWebviewPanel(
      'promptcraftBuilder',
      'PromptCraft — Live Prompt Builder',
      vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true }
    );

    const cfg = getConfig();
    panel.webview.html = getWebviewHtml(cfg.debounceMs, cfg.promptMode);

    let activeController: AbortController | null = null;

    const sendSessionStatus = () => {
      const turns = context.workspaceState.get<SessionTurn[]>(SESSION_KEY, []);
      panel.webview.postMessage({ type: 'sessionStatus', count: turns.length });
    };
    sendSessionStatus();

    panel.webview.onDidReceiveMessage(async (msg) => {
      if (msg.type === 'enhance') {
        if (activeController) activeController.abort();
        activeController = new AbortController();

        try {
          const ideCtx = await getWorkspaceContext();
          const turns = context.workspaceState.get<SessionTurn[]>(SESSION_KEY, []);
          const summary = context.workspaceState.get<string>(SUMMARY_KEY, '');

          const recentTurns = turns.slice(-MAX_RECENT_TURNS);
          const sessionParts: string[] = [];
          if (summary) sessionParts.push(`Earlier Session Summary:\n${summary}`);
          if (recentTurns.length > 0) {
            sessionParts.push(
              recentTurns
                .map((t, i) => `[Recent Turn ${i + 1}] Draft: ${t.draft}\nEnhanced: ${t.enhanced}`)
                .join('\n')
            );
          }

          const suggestion = await enhancePrompt(
            msg.draft,
            ideCtx,
            sessionParts.join('\n\n'),
            getConfig(),
            activeController.signal,
            msg.mode as PromptMode | undefined
          );
          panel.webview.postMessage({ type: 'suggestion', suggestion, contextPreview: ideCtx });
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') return;
          const message = err instanceof Error ? err.message : String(err);
          panel.webview.postMessage({ type: 'error', error: message });
        }
      } else if (msg.type === 'copy') {
        await vscode.env.clipboard.writeText(msg.text);

        const turns = context.workspaceState.get<SessionTurn[]>(SESSION_KEY, []);
        turns.push({ draft: msg.draft || '', enhanced: msg.text });
        if (turns.length > MAX_RECENT_TURNS + 4) {
          const overflow = turns.splice(0, turns.length - MAX_RECENT_TURNS);
          try {
            const newSummary = await summarizeSessionTurns(overflow, getConfig());
            if (newSummary) {
              await context.workspaceState.update(SUMMARY_KEY, newSummary);
            }
          } catch {
            // Keep going even if background summarization fails
          }
        }
        await context.workspaceState.update(SESSION_KEY, turns);
        sendSessionStatus();

        vscode.window.showInformationMessage('Enhanced prompt copied & saved to PromptCraft session memory!');
      } else if (msg.type === 'clearSession') {
        await context.workspaceState.update(SESSION_KEY, []);
        await context.workspaceState.update(SUMMARY_KEY, '');
        sendSessionStatus();
      }
    });
  });

  const enhanceSelectionCmd = vscode.commands.registerCommand('promptcraft.enhanceSelection', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      vscode.window.showWarningMessage('Select some prompt text in the editor first.');
      return;
    }

    const draft = editor.document.getText(editor.selection);
    const ctx = await getWorkspaceContext();

    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'PromptCraft: Enhancing prompt...' },
      async () => {
        try {
          const improved = await enhancePrompt(draft, ctx);
          if (improved) {
            await editor.edit((editBuilder) => {
              editBuilder.replace(editor.selection, improved);
            });
          }
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          vscode.window.showErrorMessage(`PromptCraft error: ${message}`);
        }
      }
    );
  });

  const testConnectionCmd = vscode.commands.registerCommand('promptcraft.testConnection', async () => {
    const cfg = getConfig();
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `PromptCraft: Testing ${cfg.provider}...` },
      async () => {
        try {
          const res = await testConnection(cfg);
          vscode.window.showInformationMessage(`PromptCraft connected to ${cfg.provider} (${cfg.model}) in ${res.latencyMs}ms!`);
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          vscode.window.showErrorMessage(`PromptCraft connection failed: ${message}`);
        }
      }
    );
  });

  context.subscriptions.push(openBuilderCmd, enhanceSelectionCmd, testConnectionCmd);
}

export function deactivate() {}

function getWebviewHtml(debounceMs: number, defaultMode: PromptMode): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>PromptCraft</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      padding: 16px;
      margin: 0;
    }
    .top-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; gap: 8px; }
    h2 { margin: 0; font-size: 16px; }
    .controls { display: flex; align-items: center; gap: 8px; }
    .session-pill { font-size: 11px; opacity: 0.8; }
    select {
      padding: 4px 8px;
      border-radius: 4px;
      background: var(--vscode-dropdown-background);
      color: var(--vscode-dropdown-foreground);
      border: 1px solid var(--vscode-dropdown-border);
      font-size: 12px;
    }
    .hint { font-size: 12px; opacity: 0.75; margin-bottom: 12px; }
    textarea {
      width: 100%;
      box-sizing: border-box;
      min-height: 110px;
      padding: 10px;
      border-radius: 6px;
      border: 1px solid var(--vscode-input-border);
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font-family: inherit;
      font-size: 13px;
      resize: vertical;
    }
    .section-title {
      margin-top: 16px;
      margin-bottom: 6px;
      font-size: 12px;
      font-weight: 600;
      text-transform: uppercase;
      opacity: 0.8;
    }
    .output-box {
      padding: 12px;
      border-radius: 6px;
      background: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-widget-border);
      min-height: 90px;
      white-space: pre-wrap;
      font-size: 13px;
      line-height: 1.5;
    }
    .error { color: var(--vscode-errorForeground); }
    .btn-row { display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap; }
    button {
      padding: 8px 14px;
      border: none;
      border-radius: 4px;
      background: var(--vscode-button-background);
      color: var(--vscode-button-foreground);
      cursor: pointer;
      font-weight: 600;
    }
    button.secondary {
      background: var(--vscode-button-secondaryBackground);
      color: var(--vscode-button-secondaryForeground);
    }
    button:hover { background: var(--vscode-button-hoverBackground); }
    button:disabled { opacity: 0.5; cursor: not-allowed; }
    details {
      margin-top: 14px;
      font-size: 12px;
      opacity: 0.85;
    }
    details pre {
      white-space: pre-wrap;
      padding: 10px;
      border-radius: 6px;
      background: var(--vscode-editorWidget-background);
      border: 1px solid var(--vscode-widget-border);
      max-height: 180px;
      overflow-y: auto;
    }
  </style>
</head>
<body>
  <div class="top-bar">
    <h2>✨ PromptCraft</h2>
    <div class="controls">
      <select id="modeSelect" title="Prompt style preset">
        <option value="balanced">Balanced</option>
        <option value="coding">Coding</option>
        <option value="concise">Concise</option>
        <option value="detailed">Detailed</option>
      </select>
      <span id="sessionPill" class="session-pill">Session: 0 turns</span>
    </div>
  </div>
  <div class="hint">Reads your git branch, active file, diagnostics, open tabs &amp; session memory to enhance your prompt as you type.</div>

  <textarea id="draft" placeholder="e.g. fix the auth bug in this file..."></textarea>

  <div class="section-title">Enhanced Prompt Suggestion</div>
  <div id="output" class="output-box">Start typing to see live suggestions...</div>
  <div class="btn-row">
    <button id="copyBtn" disabled>Copy &amp; Save Turn</button>
    <button id="regenBtn" class="secondary" disabled>↻ Regenerate</button>
    <button id="clearBtn" class="secondary">Clear Session</button>
  </div>

  <details>
    <summary>Captured IDE Context Preview</summary>
    <pre id="ctxPreview">Context will appear after your first enhancement...</pre>
  </details>

  <script>
    const vscode = acquireVsCodeApi();
    const draftEl = document.getElementById('draft');
    const outputEl = document.getElementById('output');
    const copyBtn = document.getElementById('copyBtn');
    const regenBtn = document.getElementById('regenBtn');
    const clearBtn = document.getElementById('clearBtn');
    const modeSelect = document.getElementById('modeSelect');
    const sessionPill = document.getElementById('sessionPill');
    const ctxPreview = document.getElementById('ctxPreview');
    const DEBOUNCE_MS = ${debounceMs};

    modeSelect.value = '${defaultMode}';

    let timer = null;
    let latestSuggestion = '';

    function triggerEnhance() {
      const text = draftEl.value.trim();
      if (text.length < 6) return;
      outputEl.textContent = 'Enhancing with workspace, git & session context...';
      outputEl.classList.remove('error');
      copyBtn.disabled = true;
      regenBtn.disabled = true;
      vscode.postMessage({ type: 'enhance', draft: text, mode: modeSelect.value });
    }

    draftEl.addEventListener('input', () => {
      const text = draftEl.value.trim();
      clearTimeout(timer);
      if (text.length < 6) {
        outputEl.textContent = 'Keep typing...';
        outputEl.classList.remove('error');
        copyBtn.disabled = true;
        regenBtn.disabled = true;
        return;
      }
      timer = setTimeout(triggerEnhance, DEBOUNCE_MS);
    });

    modeSelect.addEventListener('change', () => {
      if (draftEl.value.trim().length >= 6) triggerEnhance();
    });

    regenBtn.addEventListener('click', triggerEnhance);

    copyBtn.addEventListener('click', () => {
      if (latestSuggestion) {
        vscode.postMessage({ type: 'copy', draft: draftEl.value.trim(), text: latestSuggestion });
      }
    });

    clearBtn.addEventListener('click', () => {
      vscode.postMessage({ type: 'clearSession' });
    });

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type === 'suggestion') {
        latestSuggestion = msg.suggestion;
        outputEl.textContent = msg.suggestion;
        outputEl.classList.remove('error');
        copyBtn.disabled = !msg.suggestion;
        regenBtn.disabled = draftEl.value.trim().length < 6;
        if (msg.contextPreview) {
          ctxPreview.textContent = msg.contextPreview;
        }
      } else if (msg.type === 'error') {
        latestSuggestion = '';
        outputEl.textContent = msg.error;
        outputEl.classList.add('error');
        copyBtn.disabled = true;
        regenBtn.disabled = draftEl.value.trim().length < 6;
      } else if (msg.type === 'sessionStatus') {
        sessionPill.textContent = 'Session: ' + msg.count + ' turn(s)';
      }
    });
  </script>
</body>
</html>`;
}
