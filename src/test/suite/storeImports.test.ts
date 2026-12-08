// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveToolchain, toolPath } from '../../build/resolver';
import { fixtureRoot, positionOf, waitFor } from './fixture';

/**
 * koloq-lsp sees a git dependency built in the store (koloq metadata's
 * `lib_dirs`), and analyses the open documents again after a build: the editor sends
 * the changes of the libraries (`workspace/didChangeWatchedFiles`).
 */
suite('koloq-lsp and the dependencies in the store', () => {
  const git = (cwd: string, ...args: string[]) => cp.execFileSync('git', args, { cwd, stdio: 'pipe' });
  let root: string;
  let main: vscode.Uri;

  suiteSetup(async () => {
    // In the workspace: VS Code watches its folders only, and the server hears of the
    // build through those watchers.
    root = fs.realpathSync(fs.mkdtempSync(path.join(fixtureRoot, 'tmp-store-')));
    const lib = path.join(root, 'lspstore');
    fs.mkdirSync(path.join(lib, 'src'), { recursive: true });
    fs.writeFileSync(path.join(lib, 'koloq.toml'), '[package]\nname = "lspstore"\nversion = "1.0.0"\ntargets = ["kqs"]\n');
    fs.writeFileSync(path.join(lib, 'src', 'lib.kq'),
      'module lspstore\n\n/# The answer. #/\nexport fn answer() -> int32 {\n    return 42\n}\n');
    git(lib, 'init', '--quiet', '-b', 'main');
    git(lib, 'add', '.');
    git(lib, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', 'v1');
    git(lib, 'tag', 'v1.0.0');
    const app = path.join(root, 'app');
    fs.mkdirSync(path.join(app, 'src'), { recursive: true });
    fs.writeFileSync(path.join(app, 'koloq.toml'), '[package]\nname = "app"\nversion = "0.1.0"\ntargets = ["kqx"]\n\n'
      + `[dependencies]\nlspstore = { git = "file://${lib}", tag = "v1.0.0" }\n`);
    fs.writeFileSync(path.join(app, 'src', 'main.kq'),
      'program app\n\nimport lspstore\n\nfn main() -> int32 {\n    return lspstore.answer()\n}\n');
    main = vscode.Uri.file(path.join(app, 'src', 'main.kq'));
    // A project exists before it is built: VS Code watches a new directory only once it
    // has seen it, and misses what is written in it at once (it reports the directory).
    await new Promise(resolve => setTimeout(resolve, 3000));
  });

  suiteTeardown(() => fs.rmSync(root, { recursive: true, force: true }));

  const unresolved = () => vscode.languages.getDiagnostics(main).filter(d => /KQC-E301|Unable to import/.test(`${d.code} ${d.message}`));

  test('before the build the import is not found; after it, without an edit, it is', async function () {
    this.timeout(180000);
    const document = await vscode.workspace.openTextDocument(main);
    await vscode.window.showTextDocument(document);
    await waitFor(unresolved, d => d.length > 0, 'the unresolved import', 60000);
    const toolchain = resolveToolchain();
    cp.execFileSync(toolPath(toolchain, 'koloq'), ['build'], { cwd: path.dirname(path.dirname(main.fsPath)), env: toolchain.env, stdio: 'pipe' });
    await waitFor(() => vscode.languages.getDiagnostics(main), d => !d.some(x => /Unable to import/.test(x.message)), 'the import found', 60000);
  });

  test('a program importing its own package\'s library: found once built, the target directory new (after a Clean)', async function () {
    this.timeout(180000);
    // VS Code misses the libraries of a target directory a build creates at once; koloq
    // writes .koloq/context.toml last, which it does not miss (koloq 6.11 rule 9).
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(fixtureRoot, 'tmp-store-own-')));
    try {
      fs.mkdirSync(path.join(dir, 'ws', 'mon', 'src'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'ws', 'koloq.toml'), '[workspace]\nmembers = ["mon"]\n');
      fs.writeFileSync(path.join(dir, 'ws', 'mon', 'koloq.toml'), '[package]\nname = "mon"\nversion = "0.1.0"\ntargets = ["kqx", "kqs"]\n');
      fs.writeFileSync(path.join(dir, 'ws', 'mon', 'src', 'lib.kq'), 'module mon\n\nexport fn run() {\n}\n');
      fs.writeFileSync(path.join(dir, 'ws', 'mon', 'src', 'main.kq'), 'program main\n\nimport mon\n\nfn main() {\n    mon.run()\n}\n');
      const uri = vscode.Uri.file(path.join(dir, 'ws', 'mon', 'src', 'main.kq'));
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri));
      await waitFor(() => vscode.languages.getDiagnostics(uri), d => d.some(x => /Unable to import module 'mon'/.test(x.message)), 'the unresolved import', 60000);
      const toolchain = resolveToolchain();
      cp.execFileSync(toolPath(toolchain, 'koloq'), ['build'], { cwd: path.join(dir, 'ws'), env: toolchain.env, stdio: 'pipe' });
      await waitFor(() => vscode.languages.getDiagnostics(uri), d => d.length === 0, 'the import found', 60000);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('go to definition opens the dependency in the store', async function () {
    this.timeout(60000);
    const document = await vscode.workspace.openTextDocument(main);
    const locations = await waitFor(
      () => vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', main,
        positionOf(document, 'answer()', 1)),
      l => !!l && l.length > 0, 'the definition', 30000);
    const first = locations[0];
    const uri = 'targetUri' in first ? first.targetUri : first.uri;
    assert.match(uri.fsPath, /lspstore.*lib\.kq$/);
    assert.ok(!uri.fsPath.startsWith(root), `in the store, not the clone: ${uri.fsPath}`);
  });
});
