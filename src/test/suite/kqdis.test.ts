// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as path from 'path';
import * as vscode from 'vscode';
import { instructionMap } from '../../kqa/language/instructions';
import { fixtureRoot, mainUri, waitFor } from './fixture';

const binary = path.join(fixtureRoot, 'target', 'debug', 'hello.kqx');

function hoverText(hovers: vscode.Hover[]): string {
  return hovers.flatMap(h => h.contents.map(c => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value))).join('\n');
}

/** `.kqa`, the disassembly: a KQA source — outline, folding, go to, hover — and source ↔ instructions. */
suite('Disassembly listings', () => {
  let document: vscode.TextDocument;

  suiteSetup(async function () {
    this.timeout(60000);
    await vscode.commands.executeCommand('koloq.kqa.disassemble', vscode.Uri.file(binary));
    const editor = await waitFor(() => vscode.window.activeTextEditor, e => !!e && e.document.languageId === 'kqdis', 'the disassembly', 30000);
    document = editor!.document;
  });

  test('Disassemble opens the kqdis -s output as KQDIS', () => {
    assert.match(document.getText(), /; main\.kq:\d+/);
  });

  test('the outline has the functions of the listing, as KQA', async () => {
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
    const names = symbols.map(s => s.name);
    assert.ok(names.includes('main') && names.some(n => /^greet_s/.test(n)), JSON.stringify(names.slice(0, 40)));
  });

  test('functions fold', async () => {
    const ranges = await vscode.commands.executeCommand<vscode.FoldingRange[]>('vscode.executeFoldingRangeProvider', document.uri);
    const main = document.getText().split('\n').findIndex(l => /^\s*\.fn main\(/.test(l));
    assert.ok(ranges.some(r => r.start === main && r.end > main));
  });

  test('a call goes to its function', async () => {
    const lines = document.getText().split('\n');
    const at = lines.findIndex(l => /^\s*callk .*greet_s/.test(l));
    const target = lines.findIndex(l => /^\s*\.fn greet_s/.test(l));
    const column = lines[at].indexOf('greet_s') + 2;
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, new vscode.Position(at, column));
    assert.ok(locations.some(l => l.range.start.line === target), JSON.stringify(locations.map(l => l.range.start.line)));
  });

  test('every mnemonic of the listing is one of the table', () => {
    const unknown = document.getText().split('\n')
      .map(l => l.match(/^\s*([a-z_][a-z0-9_]*)\s.*;\s*\d+:\s*[A-Z]/)?.[1])
      .filter((m): m is string => !!m && !instructionMap.has(m));
    assert.deepStrictEqual([...new Set(unknown)], []);
  });

  test('a source mark goes to the source line', async () => {
    const lines = document.getText().split('\n');
    const at = lines.findIndex(l => /; main\.kq:13\s*$/.test(l));
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, new vscode.Position(at, lines[at].indexOf(';') + 3));
    assert.strictEqual(locations[0]?.uri.fsPath, mainUri.fsPath);
    assert.strictEqual(locations[0]?.range.start.line, 12);
  });

  test('hover on the operation kqdis names after an instruction tells what it does', async () => {
    const lines = document.getText().split('\n');
    const at = lines.findIndex(l => /; \d+: CALLK\s*$/.test(l));
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, new vscode.Position(at, lines[at].indexOf('CALLK') + 2));
    assert.match(hoverText(hovers), /\*\*CALLK\*\* — opcode `0xA0`/);
    const mnemonic = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, new vscode.Position(at, lines[at].indexOf('callk') + 2));
    assert.match(hoverText(mnemonic), /callk d, f, n/);
  });

  test('Show Instructions for This Line selects the instructions of a .kq line', async function () {
    this.timeout(60000);
    const source = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(mainUri));
    source.selection = new vscode.Selection(13, 4, 13, 4);
    await vscode.commands.executeCommand('koloq.kqa.showInstructions');
    const shown = vscode.window.visibleTextEditors.find(e => e.document.uri.toString() === document.uri.toString());
    assert.ok(shown, 'the disassembly is shown');
    assert.match(shown!.document.lineAt(shown!.selection.start.line).text, /; main\.kq:14/);
    assert.ok(shown!.selection.end.line > shown!.selection.start.line);
  });

  test('a compiled file opens on its page, where Disassemble is', async () => {
    await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(binary));
    const tab = await waitFor(() => vscode.window.tabGroups.activeTabGroup.activeTab, t => t?.input instanceof vscode.TabInputCustom, 'the page', 10000);
    assert.strictEqual((tab!.input as vscode.TabInputCustom).viewType, 'koloq.binaryViewer');
    await vscode.window.tabGroups.close(tab!);
  });

  test('the explorer offers Disassemble on the compiled files, .kqo, .kqx, .kqs and .kqd', () => {
    const menus = vscode.extensions.getExtension('koloq.koloq-vscode')!.packageJSON.contributes.menus['explorer/context'] as { command: string; when: string }[];
    const when = menus.find(m => m.command === 'koloq.kqa.disassemble')!.when;
    const pattern = /resourceExtname =~ \/(.*)\/$/.exec(when)![1].replace(/\\\\/g, '\\');
    for (const ext of ['.kqo', '.kqx', '.kqs', '.kqd']) {
      assert.match(ext, new RegExp(pattern), ext);
    }
    for (const ext of ['.kqe', '.kql', '.kqp', '.kq']) {
      assert.doesNotMatch(ext, new RegExp(pattern), ext);
    }
  });
});
