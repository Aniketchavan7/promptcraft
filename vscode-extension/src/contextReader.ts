import * as vscode from 'vscode';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

async function getGitContext(workspaceRoot: string): Promise<string> {
  try {
    const [{ stdout: branchOut }, { stdout: statusOut }] = await Promise.all([
      execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: workspaceRoot, timeout: 1500 }),
      execFileAsync('git', ['status', '--short'], { cwd: workspaceRoot, timeout: 1500 })
    ]);
    const branch = branchOut.trim();
    const changedFiles = statusOut
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .slice(0, 8);
    const lines: string[] = [];
    if (branch) lines.push(`Git Branch: ${branch}`);
    if (changedFiles.length > 0) lines.push(`Git Modified Files: ${changedFiles.join(', ')}`);
    return lines.join('\n');
  } catch {
    return '';
  }
}

export async function getWorkspaceContext(): Promise<string> {
  const parts: string[] = [];

  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (workspaceFolders && workspaceFolders.length > 0) {
    parts.push(`Workspace: ${workspaceFolders.map((f) => f.name).join(', ')}`);
    const gitInfo = await getGitContext(workspaceFolders[0].uri.fsPath);
    if (gitInfo) parts.push(gitInfo);
  }

  const openTabs = vscode.window.tabGroups.all
    .flatMap((g) => g.tabs)
    .map((t) => t.label)
    .filter(Boolean)
    .slice(0, 8);
  if (openTabs.length > 0) {
    parts.push(`Open Tabs: ${openTabs.join(', ')}`);
  }

  const editor = vscode.window.activeTextEditor;
  if (editor) {
    const doc = editor.document;
    const relPath = vscode.workspace.asRelativePath(doc.uri);
    parts.push(`Active File: ${relPath} (${doc.languageId})`);

    const diagnostics = vscode.languages
      .getDiagnostics(doc.uri)
      .filter((d) => d.severity <= vscode.DiagnosticSeverity.Warning)
      .slice(0, 5)
      .map((d) => `Line ${d.range.start.line + 1}: ${d.message}`);
    if (diagnostics.length > 0) {
      parts.push(`Active File Diagnostics:\n${diagnostics.join('\n')}`);
    }

    const selection = editor.selection;
    if (!selection.isEmpty) {
      const selectedText = doc.getText(selection).slice(0, 1400);
      parts.push(`Selected Code:\n\`\`\`${doc.languageId}\n${selectedText}\n\`\`\``);
    } else {
      const line = selection.active.line;
      const start = Math.max(0, line - 12);
      const end = Math.min(doc.lineCount - 1, line + 12);
      const snippet = doc.getText(new vscode.Range(start, 0, end, doc.lineAt(end).text.length)).slice(0, 1200);
      if (snippet.trim()) {
        parts.push(`Code Around Cursor (lines ${start + 1}-${end + 1}):\n\`\`\`${doc.languageId}\n${snippet}\n\`\`\``);
      }
    }
  } else {
    parts.push('Active File: None');
  }

  return parts.join('\n');
}
