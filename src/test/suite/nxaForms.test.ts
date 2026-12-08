// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseNxa } from '../../nxa/utils/documentParser';
import { scopeOfWord } from './tokenize';
import { positionOf, waitFor } from './fixture';

/**
 * The forms of NXA a library, an interface and a signal are written in (the NXA guide 2.5,
 * 19.6, 25.6, appendix C): `.package`, `.extern T type [kind]` and what an `.extern` line
 * depends on, names between backquotes, `interface`, `implements`, `exclusive`, the member
 * modifiers `transient` and `signal`, and the `handles` clause of a `.fn`.
 */
const SOURCE = [
  '; the forms of a library and of its users',
  '.package geo 1.2.0',
  '.export main',
  '.export `Holder<string>`@put',
  '.extern lib_value fn from geo.lib geo 1.2.0 = 0x4377f552dfc814bd',
  '.extern geo_Word type class from geo.lib = 0x356cc1756166e28f, size = 0x82840a2c01304b30',
  '.extern koloq_actor type actor class',
  '.extern UserId type int32',
  '.extern Ids type array<int32, 3>',
  '.type',
  '    Shape : interface { @area : fn(ptr) -> int64 }',
  '    Left : interface { @side : fn(ptr) -> int64 }',
  '    PlayerApi : actor interface { signal @trackChanged : fn(string) }',
  '    forward Portable : actor interface',
  '    Lock : exclusive class { public transient cache : int64 }',
  '    Square : class implements Shape, Left { public n : int64, public virtual @area : fn(ptr) -> int64, public virtual @Left.side : fn(ptr) -> int64 }',
  '    Display : actor class extends koloq_actor {',
  '        public shown : int64,',
  '        public virtual @show : fn(ptr, string)',
  '    }',
  '    `Holder<string>` : class { public v : string }',
  '.text',
  '    .fn Square@Left.side(self : Square) -> int64',
  '    .text',
  '        mov (int64) r1, 2',
  '        ret r1',
  '    .end',
  '',
  '    .fn Display@show(self : Display, track : string) handles PlayerApi.trackChanged',
  '    .text',
  '        ret',
  '    .end',
  '',
  '    .fn `Holder<string>`@put(self : `Holder<string>`, v : string)',
  '    .text',
  '        ret',
  '    .end',
  '',
  '    .fn main() -> int64',
  '    .local',
  '        n : int64',
  '    .text',
  '        callk n, lib_value, 0',
  '        ret n',
  '    .end',
  '',
].join('\n');

suite('NXA forms', () => {
  let document: vscode.TextDocument;

  suiteSetup(async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-nxa-forms-')));
    const file = path.join(dir, 'forms.kqa');
    fs.writeFileSync(file, SOURCE);
    document = await vscode.workspace.openTextDocument(file);
    await vscode.window.showTextDocument(document);
  });

  test('the grammar: .package, .extern types and their origin, interfaces, modifiers, handles, backquotes', async () => {
    const cases: [string, string, string][] = [
      ['.package geo 1.2.0', '.package', 'keyword.control.directive.kqa'],
      ['.package geo 1.2.0', 'geo', 'entity.name.namespace.kqa'],
      ['.package geo 1.2.0', '1.2.0', 'constant.numeric.version.kqa'],
      ['.extern koloq_actor type actor class', 'koloq_actor', 'entity.name.type.kqa'],
      ['.extern koloq_actor type actor class', 'actor', 'storage.type.kqa'],
      ['.extern Api type actor interface', 'interface', 'storage.type.kqa'],
      ['.extern UserId type int32', 'int32', 'storage.type.kqa'],
      ['.extern lib_value fn from geo.lib geo 1.2.0 = 0x4377f552dfc814bd', 'from', 'keyword.other.from.kqa'],
      ['.extern lib_value fn from geo.lib geo 1.2.0 = 0x4377f552dfc814bd', 'geo.lib', 'entity.name.namespace.kqa'],
      ['.extern lib_value fn from geo.lib geo 1.2.0 = 0x4377f552dfc814bd', '0x4377f552dfc814bd', 'constant.numeric.fingerprint.kqa'],
      ['.extern W type class from geo = 0x356cc1756166e28f, size = 0x82840a2c01304b30', 'size', 'variable.other.member.kqa'],
      ['.extern opt fn from libx optional', 'optional', 'storage.modifier.kqa'],
      ['    Shape : interface { @area : fn(ptr) -> int64 }', 'interface', 'storage.type.kqa'],
      ['    Shape : interface { @area : fn(ptr) -> int64 }', 'area', 'entity.name.function.kqa'],
      ['    Square : class implements Shape, Left { public n : int64 }', 'implements', 'storage.modifier.kqa'],
      ['    Lock : exclusive class { public transient cache : int64 }', 'exclusive', 'storage.modifier.kqa'],
      ['    Lock : exclusive class { public transient cache : int64 }', 'transient', 'storage.modifier.kqa'],
      ['    Api : actor interface { signal @ping : fn() }', 'signal', 'storage.modifier.kqa'],
      ['        public transient cache : int64,', 'cache', 'variable.other.declaration.kqa'],
      ['    .fn Display@show(self : Display, track : string) handles PlayerApi.trackChanged', 'handles', 'keyword.other.handles.kqa'],
      ['    .fn Display@show(self : Display, track : string) handles PlayerApi.trackChanged', 'PlayerApi.trackChanged', 'entity.name.function.signal.kqa'],
      ['    .fn handler(handles : int64)', 'handles', 'variable.parameter.kqa'],
      ['        callm r1, `Box<string>.put_s`, 2', '`Box<string>.put_s`', 'variable.other.kqa'],
      ['    `Box<int32>` : actor interface { @put : fn(ptr, int32) }', '`Box<int32>`', 'variable.other.declaration.kqa'],
      ['.export `Holder<string>`@put', '`Holder<string>`', 'entity.name.function.kqa'],
      ['    Rule : struct { name : string, check : fnobj(int32) -> bool }', 'fnobj', 'storage.type.kqa'],
      ['    Steps : array<fnobj(int32) -> int32, 0>', 'fnobj', 'storage.type.kqa'],
    ];
    const wrong: string[] = [];
    for (const [line, word, scope] of cases) {
      const got = await scopeOfWord('source.nxa', line, word);
      if (got !== scope) {
        wrong.push(`${line} -- ${word}: ${got}, expected ${scope}`);
      }
    }
    assert.deepStrictEqual(wrong, []);
  });

  test('a type of another unit is a type, not a symbol; .package is read', () => {
    const model = parseNxa(document);
    assert.deepStrictEqual(model.externs.map(e => [e.name, e.kind]), [['lib_value', 'fn']]);
    const external = model.types.filter(t => t.external).map(t => [t.name, t.spec]);
    assert.deepStrictEqual(external, [
      ['geo_Word', 'class from geo.lib = 0x356cc1756166e28f, size = 0x82840a2c01304b30'],
      ['koloq_actor', 'actor class'], ['UserId', 'int32'], ['Ids', 'array<int32, 3>']]);
    assert.deepStrictEqual(model.package, { name: 'geo', version: '1.2.0', line: 1 });
  });

  test('.type: a type over several lines is one type, its members not types; backquoted names', () => {
    const model = parseNxa(document);
    assert.deepStrictEqual(model.types.filter(t => !t.external).map(t => t.name),
      ['Shape', 'Left', 'PlayerApi', 'Portable', 'Lock', 'Square', 'Display', '`Holder<string>`']);
    assert.deepStrictEqual(model.functions.map(f => f.name),
      ['Square@Left.side', 'Display@show', '`Holder<string>`@put', 'main']);
  });

  test('the handles clause: the signals a function receives, apart from its parameters', () => {
    const show = parseNxa(document).functions.find(f => f.name === 'Display@show')!;
    assert.deepStrictEqual(show.handles, ['PlayerApi.trackChanged']);
    assert.deepStrictEqual(show.slots.map(s => [s.name, s.type]), [['self', 'Display'], ['track', 'string']]);
    const put = parseNxa(document).functions.find(f => f.name === '`Holder<string>`@put')!;
    assert.deepStrictEqual(put.slots.map(s => [s.name, s.type]), [['self', '`Holder<string>`'], ['v', 'string']]);
  });

  test('no diagnostic on these forms; hover on an external type shows its .extern line', async () => {
    // the extension activates on the language: its providers are there once a hover answers
    const hovers = await waitFor(() => vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri,
      positionOf(document, 'extends koloq_actor', 9)), h => !!h && h.length > 0, 'the NXA hover', 30000);
    const text = hovers.flatMap(h => h.contents.map(c => (typeof c === 'string' ? c : (c as vscode.MarkdownString).value))).join('\n');
    assert.match(text, /\.extern koloq_actor type actor class/);
    // the checks run on opening: an unknown mnemonic in the file would show by now
    const unknown = await waitFor(() => vscode.languages.getDiagnostics(document.uri), () => true, 'the diagnostics', 5000);
    assert.deepStrictEqual(unknown.map(d => `${d.range.start.line}:${d.message}`), []);
  });

  test('completion after a call offers the functions of another unit, not its types', async () => {
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri,
      positionOf(document, 'callk n, lib_value', 9));
    const labels = list.items.map(i => (typeof i.label === 'string' ? i.label : i.label.label));
    assert.ok(labels.includes('lib_value'), labels.slice(0, 30).join(' '));
    assert.ok(!list.items.some(i => (typeof i.label === 'string' ? i.label : i.label.label) === 'koloq_actor' && i.kind === vscode.CompletionItemKind.Function));
  });
});
