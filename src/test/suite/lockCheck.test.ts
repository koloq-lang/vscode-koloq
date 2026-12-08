// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../../build/resolver';
import { waitFor } from './fixture';

/**
 * The lock checked on each save of koloq.toml: nothing is locked on its own;
 * a drift shows a code lens "Lock now", which locks.
 */
suite('Lock check on save', () => {
  test('a saved manifest the lock no longer matches gets "Lock now"', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-lockcheck-')));
    for (const [name, deps] of [['extra', ''], ['app', '']]) {
      fs.mkdirSync(path.join(root, name, 'src'), { recursive: true });
      fs.writeFileSync(path.join(root, name, 'koloq.toml'),
        `[package]\nname = "${name}"\nversion = "0.1.0"\ntargets = ["${name === 'app' ? 'kqx' : 'kqs'}"]\n${deps}`);
      fs.writeFileSync(path.join(root, name, 'src', name === 'app' ? 'main.kq' : `${name}.kq`),
        name === 'app' ? 'program main\n\nfn main() {\n}\n' : `module ${name}\n`);
    }
    const manifest = path.join(root, 'app', 'koloq.toml');
    assert.strictEqual((await runKoloq(['lock'], path.join(root, 'app'))).code, 0);
    const document = await vscode.workspace.openTextDocument(manifest);
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit(e => e.insert(new vscode.Position(document.lineCount, 0), '\n[dependencies]\nextra = { path = "../extra" }\n'));
    await document.save();
    const lenses = () => vscode.commands.executeCommand<vscode.CodeLens[]>('vscode.executeCodeLensProvider', document.uri);
    const [lens] = await waitFor(lenses, l => !!l && l.length > 0, 'the Lock now lens', 30000);
    assert.strictEqual(lens.command!.command, 'koloq.manifest.lockNow');
    assert.match(lens.command!.title, /koloq\.lock is out of date \(\+extra\) — Lock now/);
    assert.ok(!fs.readFileSync(path.join(root, 'app', 'koloq.lock'), 'utf8').includes('extra'));  // not locked on its own
    await vscode.commands.executeCommand(lens.command!.command, ...(lens.command!.arguments ?? []));
    assert.ok(fs.readFileSync(path.join(root, 'app', 'koloq.lock'), 'utf8').includes('name = "extra"'));
    await waitFor(lenses, l => !!l && l.length === 0, 'the lens gone', 30000);
  });
});
