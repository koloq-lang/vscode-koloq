// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../../build/resolver';
import type { KoloqApi } from '../../extension';
import type { PackagesNode, PackagesProvider } from '../../packages/packagesView';

/**
 * The "Koloq Project" view, on a project of its own: `app` depends on
 * `lib` (a path), which depends on `util`.
 */
suite('Koloq Project view', () => {
  let provider: PackagesProvider;
  let root: string;

  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const label = (n: PackagesNode) => provider.getTreeItem(n).label as string;
  const description = (n: PackagesNode) => provider.getTreeItem(n).description as string;

  suiteSetup(async () => {
    const api = await vscode.extensions.getExtension<KoloqApi>('koloq.vscode-koloq')!.activate();
    provider = api.packages;
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-packages-')));
    write('util/koloq.toml', '[package]\nname = "util"\nversion = "0.3.0"\ntargets = ["kqs"]\n');
    write('util/src/util.kq', 'module util\n');
    write('extra/koloq.toml', '[package]\nname = "extra"\nversion = "0.1.0"\ntargets = ["kqs"]\n');
    write('extra/src/extra.kq', 'module extra\n');
    write('lib/koloq.toml', '[package]\nname = "lib"\nversion = "0.2.0"\ntargets = ["kqs"]\n\n[dependencies]\nutil = { path = "../util" }\n');
    write('lib/src/lib.kq', 'module lib\n');
    write('app/koloq.toml', '[package]\nname = "app"\nversion = "1.0.0"\n\n[dependencies]\nlib = { path = "../lib" }\n');
    write('app/src/main.kq', 'program main\n\nfn main() {\n}\n');
    assert.strictEqual((await runKoloq(['lock'], path.join(root, 'app'))).code, 0);
  });

  test('packages, their dependencies with the version locked, then theirs', async () => {
    await provider.refresh(path.join(root, 'app'));
    const [app] = provider.getChildren();
    assert.deepStrictEqual([label(app), description(app)], ['app', '1.0.0 · kqx']);
    const [lib] = provider.getChildren(app);
    assert.strictEqual(label(lib), 'lib');
    assert.match(description(lib), /^0\.2\.0 · \.\.\/lib/);
    const [util] = provider.getChildren(lib);
    assert.deepStrictEqual([label(util), description(util)], ['util', '0.3.0']);
  });

  test('a package\'s menu: Build, Run, Debug, Profile on a program, Build and Clean on any; Build runs koloq in its directory', async function () {
    this.timeout(60000);
    const [pkgNode] = provider.getChildren().filter(n => n.kind === 'package');
    assert.strictEqual(provider.getTreeItem(pkgNode).contextValue, 'koloqPackageProgram', 'app builds a program');
    const menus = (vscode.extensions.getExtension('koloq.vscode-koloq')!.packageJSON.contributes.menus['view/item/context'] as { command: string; when: string }[]);
    const on = (value: string) => menus.filter(m => m.when.startsWith('view == koloqPackages') && new RegExp(m.when.match(/viewItem (?:==|=~) \/?([^/ &]+)/)![1]).test(value)).map(m => m.command);
    assert.deepStrictEqual(on('koloqPackageProgram').filter(c => /packages\.(build|run|debug|clean)|profile\.run/.test(c)),
      ['koloq.packages.build', 'koloq.packages.run', 'koloq.packages.debug', 'koloq.profile.run', 'koloq.packages.clean']);
    assert.deepStrictEqual(on('koloqPackage').filter(c => /packages\.(build|run|debug|clean)|profile\.run/.test(c)), ['koloq.packages.build', 'koloq.packages.clean']);
    const started = new Promise<vscode.Task>(resolve => {
      const sub = vscode.tasks.onDidStartTask(e => { sub.dispose(); resolve(e.execution.task); });
    });
    await vscode.commands.executeCommand('koloq.packages.build', pkgNode);
    const task = await started;
    assert.strictEqual(task.definition.command, 'build');
    const cwd = (task.execution as vscode.ShellExecution | vscode.ProcessExecution).options?.cwd;
    assert.strictEqual(cwd, path.join(root, 'app'));
  });

  test('the view follows the project of the active editor', async function () {
    this.timeout(60000);
    const other = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-other-')));
    fs.mkdirSync(path.join(other, 'src'));
    fs.writeFileSync(path.join(other, 'koloq.toml'), '[package]\nname = "other"\nversion = "0.1.0"\n');
    fs.writeFileSync(path.join(other, 'src', 'main.kq'), 'program main\n\nfn main() {\n}\n');
    const before = provider.current()?.root;
    try {
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(other, 'src', 'main.kq')));
      const deadline = Date.now() + 30000;
      while (provider.current()?.root !== other && Date.now() < deadline) {
        await new Promise(r => setTimeout(r, 200));
      }
      assert.strictEqual(provider.current()?.root, other);
      assert.deepStrictEqual(provider.getChildren().filter(n => n.kind === 'package').map(label), ['other']);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      if (before) {
        await provider.refresh(before);
      }
      fs.rmSync(other, { recursive: true, force: true });
    }
  });

  test('a lock out of date is shown, and Lock fixes it', async () => {
    // extra is not in the lock yet (util would be: lib needs it).
    fs.appendFileSync(path.join(root, 'app', 'koloq.toml'), 'extra = { path = "../extra" }\n');
    await provider.refresh(path.join(root, 'app'));
    const [first] = provider.getChildren();
    assert.match(label(first), /koloq\.lock is out of date/);
    await vscode.commands.executeCommand('koloq.packages.lock');
    const [app] = provider.getChildren();
    assert.strictEqual(label(app), 'app');
    assert.deepStrictEqual(provider.getChildren(app).map(label), ['extra', 'lib']);
  });

  test('remove goes through koloq, after a confirmation', async () => {
    const window = vscode.window as any;
    const saved = window.showWarningMessage;
    window.showWarningMessage = async () => 'Remove';
    try {
      const [app] = provider.getChildren();
      const extra = provider.getChildren(app).find(n => label(n) === 'extra')!;
      await vscode.commands.executeCommand('koloq.packages.removeDependency', extra);
    } finally {
      window.showWarningMessage = saved;
    }
    assert.ok(!fs.readFileSync(path.join(root, 'app', 'koloq.toml'), 'utf8').includes('extra = '));
    const [app] = provider.getChildren();
    assert.deepStrictEqual(provider.getChildren(app).map(label), ['lib']);
  });

  test('from the palette, the dependency is chosen in a list', async () => {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'app/src/main.kq')));
    const window = vscode.window as any;
    const saved = { pick: window.showQuickPick, warn: window.showWarningMessage };
    let offered: string[] = [];
    window.showQuickPick = async (items: readonly vscode.QuickPickItem[]) => {
      offered = (await items).map(i => `${i.label} ${i.description}`);
      return (await items).find(i => i.label === 'lib');
    };
    window.showWarningMessage = async () => 'Remove';
    try {
      await vscode.commands.executeCommand('koloq.package.remove');  // the former command, kept
    } finally {
      window.showQuickPick = saved.pick;
      window.showWarningMessage = saved.warn;
    }
    assert.deepStrictEqual(offered, ['lib 0.2.0 · ../lib']);
    assert.ok(!fs.readFileSync(path.join(root, 'app', 'koloq.toml'), 'utf8').includes('lib = '));
  });

});
