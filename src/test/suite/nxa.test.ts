// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { instructionMap, typedOpcodeMap } from '../../nxa/language/instructions';
import { positionOf, waitFor } from './fixture';

const SOURCE = [
  '; fast: the NXA of the frame-slot VM',
  '.export main',
  '.extern native io_println fn',
  '.bss',
  '    count : int64',
  '.text',
  '    .fn twice(n : int32) -> int32',
  '    .local',
  '        total : int32',
  '    .text',
  '        add total, n, n',
  '        jgt total, 10, big',
  '        bogus total',
  '        add total, n',
  '        ret total',
  '    big:',
  '        .block inner',
  '        .local',
  '            k : int64',
  '        .text',
  '            mov k, 0x2A',
  '        .end',
  '        ret total',
  '    .end',
  '',
  '    .fn other()',
  '    .local',
  '        total : int32',
  '    .text',
  '        mov total, 1',
  '    big:',
  '        ret',
  '    .end',
  'stray:',
  '',
].join('\n');

function hoverText(hovers: vscode.Hover[]): string {
  return hovers.flatMap(h => h.contents.map(c => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value))).join('\n');
}

function labels(list: vscode.CompletionList): string[] {
  return list.items.map(i => (typeof i.label === 'string' ? i.label : i.label.label));
}

/** NXA of the frame-slot VM: its instruction table, slots, labels, functions and blocks. */
suite('NXA files', () => {
  let document: vscode.TextDocument;

  suiteSetup(async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-nxa-')));
    const file = path.join(dir, 'fast.kqa');
    fs.writeFileSync(file, SOURCE);
    document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
    // The extension activates on the language: its providers are there once a hover answers.
    await waitFor(() => vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, positionOf(document, 'add total, n, n', 1)),
      h => !!h && h.length > 0, 'the NXA providers', 30000);
  });

  test('a .kqa file is NXA', () => {
    assert.strictEqual(document.languageId, 'nxa');
  });

  test('the table: the assembler mnemonics, each with the operations it is written as', () => {
    assert.deepStrictEqual(instructionMap.get('add')?.typed.slice(0, 2), ['ADDI', 'ADDIK']);
    assert.ok(instructionMap.get('mov')?.syntaxes.includes('mov d, [g]'));
    assert.ok(instructionMap.get('gt')?.note, 'gt is turned around by the assembler');
    assert.strictEqual(typedOpcodeMap.get('CALLK')?.opcode, 0xA0);
    for (const gone of ['push2', 'fn_start', 'block_start', 'jit', 'loadg']) {
      assert.ok(!instructionMap.has(gone), `${gone} is not NXA`);
    }
  });

  test('completion: the mnemonics at the start of a body line, the slots and labels after one', async () => {
    const start = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider', document.uri, positionOf(document, '        add total, n, n', 8));
    for (const name of ['mov', 'add', 'callk', 'jle']) {
      assert.ok(labels(start).includes(name), `${name} offered: ${labels(start).join(" ")}`);
    }
    const operands = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider', document.uri, positionOf(document, 'jgt total, 10, big', 15));
    for (const name of ['big', 'total', 'n', 'r0', 'count']) {
      assert.ok(labels(operands).includes(name), `${name} offered after a jump: ${labels(operands).slice(0, 20)}`);
    }
    assert.ok(!labels(operands).includes('k'), 'a local of a block is not offered outside it');
  });

  test('hover: a mnemonic gives its forms and operations, a local its type, r<k> a slot', async () => {
    const add = hoverText(await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, positionOf(document, 'add total, n, n', 1)));
    assert.match(add, /add d, a, b/);
    assert.match(add, /ADDI/);
    const local = hoverText(await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, positionOf(document, 'mov k, 0x2A', 4)));
    assert.match(local, /local `k : int64`/);
  });

  test('checks: an unknown mnemonic, a wrong number of operands, a label outside a .fn', async () => {
    const found = await waitFor(() => vscode.languages.getDiagnostics(document.uri), d => d.length >= 3, 'the diagnostics', 30000);
    const messages = found.map(d => `${d.range.start.line}:${d.message}`);
    assert.ok(messages.some(m => /^12:Unknown instruction 'bogus'/.test(m)), JSON.stringify(messages));
    assert.ok(messages.some(m => /^13:add takes 3 operand/.test(m)), JSON.stringify(messages));
    assert.ok(messages.some(m => /^33:A label must be inside/.test(m)), JSON.stringify(messages));
    assert.strictEqual(found.length, 3, JSON.stringify(messages));
  });

  test('the outline: functions with their parameters, locals, blocks and labels', async () => {
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', document.uri);
    const twice = symbols.find(s => s.name === 'twice')!;
    assert.deepStrictEqual(twice.children.map(c => c.name), ['n', 'total', 'inner', 'big']);
    assert.ok(symbols.some(s => s.name === 'count'));
  });

  test('a label and a local are names of their function', async () => {
    const definition = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', document.uri, positionOf(document, 'jgt total, 10, big', 16));
    assert.strictEqual(definition[0].range.start.line, 15);
    const refs = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, positionOf(document, 'add total, n, n', 5));
    assert.ok(refs.every(r => r.range.start.line < 24), `the other function's total is another local: ${refs.map(r => r.range.start.line)}`);
    assert.ok(refs.length >= 6);
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider', document.uri, positionOf(document, '    big:', 5), 'large');
    assert.deepStrictEqual(edit.get(document.uri).map(e => e.range.start.line), [11, 15]);
  });

  test('formatting lays the source out as kqdis does', async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-nxa-fmt-')));
    const file = path.join(dir, 'messy.kqa');
    fs.writeFileSync(file, ['.export main', '.text', '.fn main()', '.local', 'x:int32', '.text', 'MOV  x ,  4   ; four',
      'loop:', '.block b', '.local', 'y : int64', '.text', 'mov y,"a, b"', '.end', 'ret', '.end', ''].join('\n'));
    const messy = await vscode.workspace.openTextDocument(file);
    const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>('vscode.executeFormatDocumentProvider', messy.uri, { tabSize: 4, insertSpaces: true });
    const edit = new vscode.WorkspaceEdit();
    edit.set(messy.uri, edits);
    await vscode.workspace.applyEdit(edit);
    assert.strictEqual(messy.getText(), ['.export main', '.text', '    .fn main()', '    .local', '        x : int32', '    .text',
      '        mov x, 4 ; four', '    loop:', '        .block b', '        .local', '            y : int64', '        .text',
      '            mov y, "a, b"', '        .end', '        ret', '    .end', ''].join('\n'));
  });
});
