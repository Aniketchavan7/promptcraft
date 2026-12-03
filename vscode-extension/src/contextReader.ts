import * as vscode from 'vscode';

export function getWorkspaceContext(): string {
  const parts: string[] = [];

  const workspaceFolders = vscode.workspace.workspaceFolders;
  if (workspaceFolders && workspaceFolders.length > 0) {
    parts.push(`Workspace: ${workspaceFolders.map((f) => f.name).join(', ')}`);
  }

  // Open editor tabs (up to 8)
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

    // Active file diagnostics (errors / warnings)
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
