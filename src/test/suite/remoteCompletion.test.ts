// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../../build/resolver';
import { clearRemoteCache } from '../../manifest/remoteCompletion';
import { ImportFixProvider, unresolvedPackage } from '../../packages/importFix';
import type { KoloqApi } from '../../extension';
import { waitFor } from './fixture';

/**
 * koloq.toml completion from outside the file, and the wizard's index source, on an
 * index of their own: `greet` 1.0.0 and 1.2.0, published from a repository
 * tagged v1.0.0 and v1.2.0.
 */
suite('Dependencies from the index and git', () => {
  let root: string;
  let repoUrl: string;
  // The index, the store and a git identity (publish commits) of the suite only.
  const ENV: Record<string, string> = {
    GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
  };
  const saved: Record<string, string | undefined> = {};
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const git = (cwd: string, ...args: string[]) =>
    cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, stdio: 'pipe' });

  suiteSetup(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-index-')));
    git(root, 'init', '--quiet', '--bare', '-b', 'main', 'index.git');
    git(root, 'clone', '--quiet', 'index.git', 'seed');
    write('seed/.gitkeep', '');
    git(path.join(root, 'seed'), 'add', '.');
    git(path.join(root, 'seed'), 'commit', '--quiet', '-m', 'init');
    git(path.join(root, 'seed'), 'push', '--quiet', 'origin', 'HEAD:main');
    ENV.KOLOQ_INDEX_URL = `file://${path.join(root, 'index.git')}`;
    ENV.KOLOQ_HOME = path.join(root, 'home');
    for (const [key, value] of Object.entries(ENV)) {
      saved[key] = process.env[key];
      process.env[key] = value;
    }
    repoUrl = `file://${path.join(root, 'greet')}`;
    write('greet/src/greet.kq', 'module greet\n');
    git(root, 'init', '--quiet', '-b', 'main', 'greet');
    for (const version of ['1.0.0', '1.2.0']) {
      write('greet/koloq.toml', `[package]\nname = "greet"\nversion = "${version}"\ntargets = ["kqs"]\n`);
      git(path.join(root, 'greet'), 'add', '.');
      git(path.join(root, 'greet'), 'commit', '--quiet', '-m', version);
      git(path.join(root, 'greet'), 'tag', `v${version}`);
      write(`checkout-${version}/koloq.toml`, `[package]\nname = "greet"\nversion = "${version}"\n`);
      const published = await runKoloq(['publish', '--repo', repoUrl, '--tag', `v${version}`, '--push'],
        path.join(root, `checkout-${version}`));
      assert.strictEqual(published.code, 0, published.stderr);
    }
    write('app/koloq.toml', '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\n');
    write('app/src/main.kq', 'program main\n\nfn main() {\n}\n');
    clearRemoteCache();
  });

  suiteTeardown(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    clearRemoteCache();
  });

  /** The labels completion offers at the end of `line`, written last in app's koloq.toml. */
  async function complete(line: string): Promise<vscode.CompletionItem[]> {
    const document = await vscode.workspace.openTextDocument(path.join(root, 'app', 'koloq.toml'));
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0),
      `[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\n${line}`);
    await vscode.workspace.applyEdit(edit);
    const position = new vscode.Position(document.lineCount - 1, line.length);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>(
      'vscode.executeCompletionItemProvider', document.uri, position);
    return list.items;
  }
  const labels = (items: vscode.CompletionItem[]) => items.map(i => typeof i.label === 'string' ? i.label : i.label.label);

  test('the packages of the index, at the start of a dependency', async () => {
    const greet = (await complete('gr')).find(i => i.label === 'greet');
    assert.ok(greet, 'greet offered');
    assert.strictEqual(greet!.detail, '1.2.0 · package index');
  });

  test('the versions of a package, highest first', async () => {
    assert.deepStrictEqual(labels(await complete('greet = "')), ['1.2.0', '1.0.0']);
    assert.deepStrictEqual(labels(await complete('greet = { version = "1')), ['1.2.0', '1.0.0']);
  });

  test('the tags and branches of a git dependency', async () => {
    assert.deepStrictEqual(labels(await complete(`greet = { git = "${repoUrl}", tag = "`)), ['v1.2.0', 'v1.0.0']);
    assert.deepStrictEqual(labels(await complete(`greet = { git = "${repoUrl}", branch = "`)), ['main']);
  });

  test('the wizard adds a package of the index at the version chosen', async () => {
    const manifest = await vscode.workspace.openTextDocument(path.join(root, 'app', 'koloq.toml'));
    const reset = new vscode.WorkspaceEdit();
    reset.replace(manifest.uri, new vscode.Range(0, 0, manifest.lineCount, 0), '[package]\nname = "app"\nversion = "0.1.0"\n');
    await vscode.workspace.applyEdit(reset);
    await manifest.save();
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'app/src/main.kq')));
    const window = vscode.window as any;
    const savedPick = window.showQuickPick;
    const answers: (string | string[])[] = ['package index', 'greet', '1.0.0', []];
    window.showQuickPick = async (items: readonly vscode.QuickPickItem[], options?: vscode.QuickPickOptions) => {
      const answer = answers.shift()!;
      const list = await items;
      return options?.canPickMany ? [] : list.find(i => i.label.includes(answer as string));
    };
    try {
      await vscode.commands.executeCommand('koloq.package.add');
    } finally {
      window.showQuickPick = savedPick;
    }
    assert.deepStrictEqual(answers, []);
    assert.match(fs.readFileSync(path.join(root, 'app', 'koloq.toml'), 'utf8'), /greet = "1\.0\.0"|greet = \{ ?version = "1\.0\.0" ?\}/);
    assert.match(fs.readFileSync(path.join(root, 'app', 'koloq.lock'), 'utf8'), /version = "1\.2\.0"/);  // the highest of major 1
  });

  test('an unresolved import offers to add the package of the index', async () => {
    const main = await vscode.workspace.openTextDocument(path.join(root, 'app/src/main.kq'));
    const diagnostic = new vscode.Diagnostic(new vscode.Range(2, 0, 2, 1),
      "Unable to import module 'greet.style': no library 'greet.kqs' or 'greet.kqd' on the library path");
    diagnostic.code = 'KQC-E301';
    assert.strictEqual(unresolvedPackage(diagnostic), 'greet');
    const actions = await new ImportFixProvider().provideCodeActions(main, diagnostic.range,
      { diagnostics: [diagnostic], only: undefined, triggerKind: vscode.CodeActionTriggerKind.Invoke });
    assert.deepStrictEqual(actions.map(a => a.title), ['Add dependency `greet` 1.2.0 (package index)']);
    assert.deepStrictEqual(actions[0].command!.arguments!.slice(1), ['app', 'greet', ['--version', '1.2.0']]);
    const other = new vscode.Diagnostic(diagnostic.range, "Unable to import module 'nowhere': no library");
    const fallback = await new ImportFixProvider().provideCodeActions(main, other.range,
      { diagnostics: [other], only: undefined, triggerKind: vscode.CodeActionTriggerKind.Invoke });
    assert.deepStrictEqual(fallback.map(a => a.command!.command), ['koloq.package.add']);
  });

  test('a locked package missing from the store is shown, and Fetch brings it back', async () => {
    // After the wizard's test: app depends on greet, locked at 1.2.0.
    const app = path.join(root, 'app');
    // The store and the local clones: from a clone, an offline resolution refills the store.
    for (const dir of ['store', 'git']) {
      fs.rmSync(path.join(root, 'home', dir), { recursive: true, force: true });
    }
    const provider = (await vscode.extensions.getExtension<KoloqApi>('koloq.koloq-vscode')!.activate()).packages;
    await provider.refresh(app);
    const label = (n: any) => provider.getTreeItem(n).label as string;
    await waitFor(async () => { await provider.checked; return provider.getChildren().map(label); },
      l => l[1] === '1 locked package is not in the store: Fetch', 'the store status', 30000);
    const [unknown, , pkg] = provider.getChildren();
    assert.strictEqual(label(unknown), 'koloq.lock cannot be checked offline: Fetch');
    const [greet] = provider.getChildren(pkg);
    assert.match(provider.getTreeItem(greet).description as string, /^1\.2\.0 · .* · not fetched$/);
    await vscode.commands.executeCommand('koloq.packages.fetch');
    await waitFor(async () => { await provider.checked; return provider.getChildren().map(label); },
      l => l.length === 1 && l[0] === 'app', 'the status gone', 30000);
  });
});
