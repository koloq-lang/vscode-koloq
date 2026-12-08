// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';

/** "Koloq: Generate Documentation" through `koloq doc`. */
suite('Documentation', () => {
  test('written where metadata says, in the format of the settings', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-doc-')));
    fs.mkdirSync(path.join(root, 'src'));
    // target-dir: the documentation is not under target/, which only metadata knows.
    fs.writeFileSync(path.join(root, 'koloq.toml'),
      '[package]\nname = "documented"\nversion = "0.1.0"\ntargets = ["kqs"]\n\n[build]\ntarget-dir = "out"\n');
    fs.writeFileSync(path.join(root, 'src', 'documented.kq'),
      'module documented\n\n/# Says hello. #/\nexport fn hello() -> int32 {\n    return 1\n}\n');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'src', 'documented.kq')));
    const config = vscode.workspace.getConfiguration('koloq');
    await config.update('doc.format', 'md', vscode.ConfigurationTarget.Global);
    try {
      await vscode.commands.executeCommand('koloq.doc.generate');
    } finally {
      await config.update('doc.format', undefined, vscode.ConfigurationTarget.Global);
    }
    assert.ok(fs.existsSync(path.join(root, 'out', 'doc', 'index.md')), 'out/doc/index.md');
    assert.ok(!fs.existsSync(path.join(root, 'target')));
  });
});
