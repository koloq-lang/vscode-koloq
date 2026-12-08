// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { fixtureRoot, waitFor } from './fixture';

/** Format Document and the quick fixes on a .kq file: koloq-lsp's (spec §12, §14.2). */
suite('Formatting and quick fixes', () => {
  const file = path.join(fixtureRoot, 'tmp-format.kq');

  suiteTeardown(() => fs.rmSync(file, { force: true }));

  test('Format Document indents the blocks and adds the missing spaces', async function () {
    this.timeout(60000);
    fs.writeFileSync(file, 'module shapes\n\nexport fn add(a: int32,b:int32)->int32 {\n  return a\n}\n');
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    const edits = await waitFor(
      () => vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', document.uri,
        { tabSize: 4, insertSpaces: true }),
      e => !!e && e.length > 0, 'the formatting edits', 30000);
    const edit = new vscode.WorkspaceEdit();
    edit.set(document.uri, edits);
    await vscode.workspace.applyEdit(edit);
    assert.strictEqual(document.getText(), 'module shapes\n\nexport fn add(a : int32, b : int32) -> int32 {\n    return a\n}\n');
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });

  test('a trailing `;` has the quick fix that removes it', async function () {
    this.timeout(60000);
    fs.writeFileSync(file, 'module semi\n\nfn twice(n : int32) -> int32 {\n    return n + n;\n}\n');
    const document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    await waitFor(() => vscode.languages.getDiagnostics(document.uri), d => d.some(x => x.code === 'KQC-E105'), 'the diagnostic', 30000);
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', document.uri,
      new vscode.Range(3, 16, 3, 17));
    const fix = actions.find(a => a.title === "Remove the ';'");
    assert.ok(fix && fix.edit, JSON.stringify(actions.map(a => a.title)));
    await vscode.workspace.applyEdit(fix!.edit!);
    assert.strictEqual(document.lineAt(3).text, '    return n + n');
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });
});
