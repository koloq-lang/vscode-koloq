// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../../build/resolver';
import { addArgsOf, ImportFixProvider } from '../../packages/importFix';

/** The quick fix of `src/` importing a test dependency (koloq spec 2.4). */
suite('Import of a test dependency', () => {
  test('the entry declared again: source, optional, features', () => {
    const text = '[package]\nname = "a"\nversion = "1.0.0"\n\n[test-dependencies]\n'
      + 'g = { git = "https://x/g", tag = "v1.0.0", optional = true, features = ["fast", "small"] }\nh = "1.2"\n';
    assert.deepStrictEqual(addArgsOf(text, 'g'), ['--git', 'https://x/g', '--tag', 'v1.0.0', '--optional', '--features', 'fast,small']);
    assert.deepStrictEqual(addArgsOf(text, 'h'), ['--version', '1.2']);
    assert.strictEqual(addArgsOf(text, 'nothing'), undefined);
  });

  test('"Move greet to [dependencies]", then src/ may import it', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-move-')));
    fs.mkdirSync(path.join(root, 'greet', 'src'), { recursive: true });
    fs.writeFileSync(path.join(root, 'greet', 'koloq.toml'), '[package]\nname = "greet"\nversion = "1.0.0"\ntargets = ["kqs"]\n');
    fs.writeFileSync(path.join(root, 'greet', 'src', 'greet.kq'), 'module greet\n');
    fs.mkdirSync(path.join(root, 'app', 'src'), { recursive: true });
    const manifest = path.join(root, 'app', 'koloq.toml');
    fs.writeFileSync(manifest, '[package]\nname = "app"\nversion = "0.1.0"\n\n[test-dependencies]\ngreet = { path = "../greet" }\n');
    fs.writeFileSync(path.join(root, 'app', 'src', 'main.kq'), 'program main\n\nimport greet\n\nfn main() {\n}\n');
    assert.strictEqual((await runKoloq(['lock'], path.join(root, 'app'))).code, 0);
    const main = await vscode.workspace.openTextDocument(path.join(root, 'app', 'src', 'main.kq'));
    const diagnostic = new vscode.Diagnostic(new vscode.Range(2, 0, 2, 1),
      "Unable to import module 'greet': no library 'greet.kqs' or 'greet.kqd' on the library path");
    diagnostic.code = 'KQC-E301';
    const actions = await new ImportFixProvider().provideCodeActions(main, diagnostic.range,
      { diagnostics: [diagnostic], only: undefined, triggerKind: vscode.CodeActionTriggerKind.Invoke });
    assert.deepStrictEqual(actions.map(a => a.title), ['Move `greet` to [dependencies] (only the tests can import a test dependency)']);
    await vscode.commands.executeCommand(actions[0].command!.command, ...actions[0].command!.arguments!);
    const text = fs.readFileSync(manifest, 'utf8');
    assert.match(text, /\[dependencies\]\ngreet = \{ ?path = "\.\.\/greet" ?\}/);
    assert.ok(!text.includes('[test-dependencies]\ngreet'), text);
    assert.strictEqual((await runKoloq(['build'], path.join(root, 'app'))).code, 0);
  });
});
