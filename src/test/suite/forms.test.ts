// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveToolchain, toolPath } from '../../build/resolver';
import { parseKqa } from '../../kqa/utils/documentParser';
import { kqxOption } from './fixture';
import { scopeOfWord, tokenize } from './tokenize';

/**
 * The example files of the 1.0 language (test-fixtures/forms): a program that uses each form
 * of the language, a KQA source that uses each form of KQA, and what kqdis writes for the
 * program's object. The toolchain takes the first two; the grammars show each new word of the
 * three as the language reads it.
 */
suite('The forms of the 1.0 language', () => {
  const forms = path.resolve(__dirname, '../../../test-fixtures/forms');
  const read = (name: string) => fs.readFileSync(path.join(forms, name), 'utf8');
  const snippets = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../snippets/kqa.code-snippets'), 'utf8'));
  const expanded = (name: string) => ([] as string[]).concat(snippets[name].body).join('\n')
    .replace(/\$\{\d+\|([^,|]*)[^}]*\|\}/g, '$1').replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\{\d+\}/g, '');
  let work: string;

  suiteSetup(() => {
    work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-forms-')));
  });

  suiteTeardown(() => {
    fs.rmSync(work, { recursive: true, force: true });
  });

  test('forms.kq compiles and runs; forms.kqa and the KQA snippets assemble', function () {
    this.timeout(120000);
    const toolchain = resolveToolchain();
    const run = (tool: string, args: string[]) =>
      cp.execFileSync(toolPath(toolchain, tool), args, { cwd: work, env: toolchain.env, stdio: 'pipe', timeout: 60000 }).toString();
    fs.copyFileSync(path.join(forms, 'forms.kq'), path.join(work, 'forms.kq'));
    run('kqc', [kqxOption(toolPath(toolchain, 'kqc'), toolchain.env), 'forms', '-d', work, '-c', path.join(work, 'cache'), 'forms.kq']);
    assert.strictEqual(run('kqvm', [path.join(work, 'forms.kqx')]).trim(), '9 8.5 10 1 3 1 true');
    run('kqa', [path.join(forms, 'forms.kqa'), '-d', work]);
    assert.ok(fs.existsSync(path.join(work, 'forms.kqo')));
    // the snippets of KQA's new forms, at their defaults, in one source
    const source = [expanded('Package'), '.export main', expanded('Extern From'), expanded('Extern Type'), '.type',
      '    ' + expanded('Interface Type'), '    ' + expanded('Class Implements'),
      '    PlayerApi : actor interface { signal @trackChanged : fn(string) }',
      '    Display : class { public shown : int64 }', '.text',
      ...expanded('Signal Receiver').split('\n').map(l => '    ' + l), '',
      '    .fn main()', '    .text', '        ret', '    .end', ''].join('\n');
    fs.writeFileSync(path.join(work, 'snippets.kqa'), source);
    run('kqa', [path.join(work, 'snippets.kqa'), '-d', work]);
    assert.ok(fs.existsSync(path.join(work, 'snippets.kqo')), source);
  });

  test('forms.kq: each word of the 1.0 language is a keyword where it is one, and only there', async () => {
    const words = new Set(['interface', 'implements', 'exclusive', 'transient', 'partial', 'signal', 'emit', 'subscribe',
      'unsubscribe', 'handles', 'within', 'replyto', 'isfrom']);
    const lines = await tokenize('source.koloq', read('forms.kq'));
    const wrong: string[] = [];
    let seen = 0;
    lines.forEach((tokens, i) => tokens.forEach((t, k) => {
      const scope = t.scopes[t.scopes.length - 1];
      // a word of a comment or a string, or a segment of a qualified name (`os.signal.Signal`), is no keyword
      const qualified = k > 0 && tokens[k - 1].text.endsWith('.');
      if (words.has(t.text.trim()) && !scope.startsWith('comment') && !scope.startsWith('string') && !qualified) {
        seen++;
        if (!scope.startsWith('keyword')) {
          wrong.push(`line ${i + 1}: ${t.text.trim()} is ${scope}`);
        }
      }
    }));
    assert.deepStrictEqual(wrong, []);
    assert.ok(seen >= 25, `${seen} words`);
    // `os.signal` names the module: neither word is a keyword there
    assert.strictEqual(await scopeOfWord('source.koloq', 'import os.signal', 'os.signal'), 'entity.name.namespace.kq');
  });

  test('forms.listing.kqa, written by kqdis: its new forms in the grammar, its handles clause read', async () => {
    const listing = read('forms.listing.kqa');
    const line = (needle: string) => listing.split('\n').find(l => l.includes(needle))!;
    const cases: [string, string, string][] = [
      [line('Handle : exclusive class'), 'exclusive', 'storage.modifier.kqa'],
      [line('Handle : exclusive class'), 'transient', 'storage.modifier.kqa'],
      [line('PlayerApi : actor interface'), 'interface', 'storage.type.kqa'],
      [line('PlayerApi : actor interface'), 'signal', 'storage.modifier.kqa'],
      [line('Square : class extends Base implements'), 'implements', 'storage.modifier.kqa'],
      [line('.fn Display@show'), 'handles', 'keyword.other.handles.kqa'],
      [line('.fn Display@show'), 'PlayerApi.trackChanged', 'entity.name.function.signal.kqa'],
      [line('.extern __init__io fn from io std'), 'from', 'keyword.other.from.kqa'],
      [line('.extern __init__io fn from io std'), 'std', 'entity.name.namespace.kqa'],
      [line('actor_emit'), 'actor_emit', 'keyword.mnemonic.instruction.kqa'],
      [line('actor_subscribe_from'), 'actor_subscribe_from', 'keyword.mnemonic.instruction.kqa'],
      [line('`Ordered<Weight>` : interface'), '`Ordered<Weight>`', 'variable.other.declaration.kqa'],
    ];
    const wrong: string[] = [];
    for (const [text, word, scope] of cases) {
      const got = await scopeOfWord('source.kqdis', text, word);
      if (got !== scope) {
        wrong.push(`${text.trim().slice(0, 60)} -- ${word}: ${got}, expected ${scope}`);
      }
    }
    assert.deepStrictEqual(wrong, []);
    const document = await vscode.workspace.openTextDocument(path.join(forms, 'forms.kqa'));
    assert.strictEqual(document.languageId, 'kqa');
    const show = parseKqa(document).functions.find(f => f.name.startsWith('Display@show'))!;
    assert.deepStrictEqual(show.handles, ['PlayerApi.trackChanged']);
    assert.deepStrictEqual(show.slots.map(s => s.name), ['self', 'track']);
  });

  test('forms.kqa: no diagnostic in the editor', async () => {
    const document = await vscode.workspace.openTextDocument(path.join(forms, 'forms.kqa'));
    await vscode.window.showTextDocument(document);
    await new Promise(resolve => setTimeout(resolve, 1500));
    assert.deepStrictEqual(vscode.languages.getDiagnostics(document.uri).map(d => `${d.range.start.line}:${d.message}`), []);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
