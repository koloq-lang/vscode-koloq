// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/** The OpenRPC document of a package's actor interfaces (spec koloq 6.35). */
suite('OpenRPC document', () => {
  let root = '';
  const window = vscode.window as any;
  const saved = { error: window.showErrorMessage };

  suiteSetup(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-openrpc-')));
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "media"\nversion = "0.1.0"\ntargets = ["kqs"]\n');
    fs.writeFileSync(path.join(root, 'src', 'media.kq'), [
      'module media', '',
      '/# A player. #/',
      'export actor interface Player {',
      '    /#',
      '    Starts a track.',
      '    @effect destructive may-repeat',
      '    #/',
      '    fn play(track : string, times : int64 = 1) -> bool',
      '}', '',
    ].join('\n'));
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'src', 'media.kq')));
  });

  teardown(() => {
    window.showErrorMessage = saved.error;
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('without schemas = true, the quick fix writes the key, then the document is written and opened', async function () {
    this.timeout(180000);
    let asked = '';
    window.showErrorMessage = async (message: string, ...items: string[]) => {
      asked = message;
      return items.includes('Add schemas = true') ? 'Add schemas = true' : undefined;
    };
    const file = await vscode.commands.executeCommand<string | undefined>('koloq.package.openrpc');
    assert.strictEqual(asked, 'media writes no schema files: OpenRPC needs `schemas = true` in its [package].');
    assert.match(fs.readFileSync(path.join(root, 'koloq.toml'), 'utf8'), /^\[package\]\nschemas = true\nname = "media"/);
    assert.strictEqual(file, path.join(root, 'target', 'debug', 'openrpc.json'));
    assert.strictEqual(vscode.window.activeTextEditor?.document.uri.fsPath, file);
    const doc = JSON.parse(fs.readFileSync(file!, 'utf8'));
    assert.strictEqual(doc.openrpc, '1.3.2');
    assert.deepStrictEqual(doc.methods.map((m: { name: string; 'x-koloq-may-repeat'?: boolean }) => [m.name, m['x-koloq-may-repeat']]),
      [['media.Player#play', true]]);
  });
});
