// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { instructionMap, instructions, typedOpcodeMap } from '../language/instructions';

export function showInstructionHelp(context: vscode.ExtensionContext): void {
  const editor = vscode.window.activeTextEditor;
  const word = editor?.document.getWordRangeAtPosition(editor.selection.active, /[A-Za-z_][A-Za-z0-9_]*/);
  const selected = word ? editor?.document.getText(word).toLowerCase() : undefined;
  const selectedInstruction = selected ? instructionMap.get(selected) : undefined;

  const panel = vscode.window.createWebviewPanel(
    'nxaInstructionHelp',
    selectedInstruction ? `NXA Help: ${selectedInstruction.name}` : 'NXA Instruction Help',
    vscode.ViewColumn.Beside,
    { enableScripts: false, retainContextWhenHidden: true }
  );

  panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'icons', 'nxa-file.svg');
  panel.webview.html = renderHtml(selectedInstruction?.name);
}

function renderHtml(selectedName?: string): string {
  const ordered = selectedName
    ? [...instructions.filter(instruction => instruction.name === selectedName), ...instructions.filter(instruction => instruction.name !== selectedName)]
    : instructions;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>NXA Instruction Help</title>
  <style>
    :root {
      color-scheme: light dark;
      --border: color-mix(in srgb, var(--vscode-foreground) 18%, transparent);
      --muted: color-mix(in srgb, var(--vscode-foreground) 68%, transparent);
      --accent: var(--vscode-textLink-foreground);
      --code-bg: var(--vscode-textCodeBlock-background);
    }
    body {
      margin: 0;
      padding: 24px 32px;
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      font-family: var(--vscode-font-family);
      font-size: 14px;
      line-height: 1.55;
      min-width: 920px;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 0 0 16px 0;
      margin-bottom: 18px;
      background: var(--vscode-editor-background);
      border-bottom: 1px solid var(--border);
    }
    h1 {
      margin: 0 0 8px 0;
      font-size: 28px;
    }
    .subtitle {
      color: var(--muted);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(520px, 1fr));
      gap: 18px;
    }
    .card {
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 16px;
      background: color-mix(in srgb, var(--vscode-editor-background) 94%, var(--vscode-foreground) 6%);
    }
    .card.selected {
      border-color: var(--accent);
      box-shadow: 0 0 0 1px var(--accent) inset;
    }
    h2 {
      margin: 0 0 10px 0;
      color: var(--accent);
      font-size: 22px;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      table-layout: fixed;
    }
    th, td {
      border: 1px solid var(--border);
      padding: 8px 10px;
      vertical-align: top;
      text-align: left;
    }
    th:nth-child(1), td:nth-child(1) { width: 18%; }
    th:nth-child(2), td:nth-child(2) { width: 12%; }
    th:nth-child(3), td:nth-child(3) { width: 14%; }
    pre { margin: 0 0 10px 0; }
    h3 { margin: 24px 0 8px 0; }
    code {
      padding: 2px 5px;
      border-radius: 4px;
      background: var(--code-bg);
      font-family: var(--vscode-editor-font-family);
      white-space: nowrap;
    }
    .muted {
      color: var(--muted);
    }
  </style>
</head>
<body>
  <header>
    <h1>NXA Instruction Help</h1>
    <div class="subtitle">The instructions of NXA by family: how each is written, and the operations of the VM the assembler chooses from the types of the slots (the NXA guide, appendix A).</div>
  </header>
  <main>
    ${groups(ordered).map(([group, members]) => `
    <h3>${escapeHtml(group)}</h3>
    <div class="grid">
    ${members.map(instruction => `
      <section class="card ${instruction.name === selectedName ? 'selected' : ''}" id="${escapeHtml(instruction.name)}">
        <h2>${escapeHtml(instruction.name)}</h2>
        <pre><code>${instruction.syntaxes.map(escapeHtml).join('\n')}</code></pre>
        ${instruction.note ? `<p class="muted">${escapeHtml(instruction.note)}.</p>` : ''}
        <table>
          <thead>
            <tr><th>Operation</th><th>Form</th><th>Operands</th><th>Does</th></tr>
          </thead>
          <tbody>
            ${instruction.typed.map(renderOperationRow).join('')}
          </tbody>
        </table>
      </section>`).join('')}
    </div>`).join('')}
  </main>
</body>
</html>`;
}

/** The instructions by family, in the order of the table (the selected one first in its family). */
function groups(ordered: typeof instructions): [string, typeof instructions][] {
  const out = new Map<string, typeof instructions>();
  for (const instruction of ordered) {
    out.set(instruction.group, [...(out.get(instruction.group) ?? []), instruction]);
  }
  return [...out.entries()];
}

function renderOperationRow(name: string): string {
  const op = typedOpcodeMap.get(name);
  if (!op) {
    return '';
  }
  return `<tr><td><code>${escapeHtml(op.name)}</code></td><td>${escapeHtml(op.form)}</td><td><code>${escapeHtml(op.operands || '—')}</code></td><td>${escapeHtml(op.effect)}</td></tr>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
