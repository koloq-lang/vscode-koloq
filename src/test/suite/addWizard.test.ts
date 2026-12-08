// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { nameFromUrl, parseLsRemote, readPackage } from '../../packages/addWizard';

/** "Koloq: Add Dependency": the wizard, its dialogs answered by the test. */
suite('Add Dependency wizard', () => {
  test('tags highest version first, then branches', () => {
    const refs = parseLsRemote([
      'a1\trefs/heads/main', 'b2\trefs/tags/v1.9.0', 'c3\trefs/tags/v1.10.0', 'c4\trefs/tags/v1.10.0^{}',
      'd5\trefs/tags/nightly', 'e6\trefs/heads/dev', '',
    ].join('\n'));
    assert.deepStrictEqual(refs, { tags: ['v1.10.0', 'v1.9.0', 'nightly'], branches: ['dev', 'main'] });
    assert.strictEqual(nameFromUrl('https://github.com/org/greet_log.git/'), 'greet_log');
    assert.strictEqual(nameFromUrl('git@host:org/fmt.git'), 'fmt');
  });

  let root: string;
  let offeredMembers: string[] = [];
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const git = (cwd: string, ...args: string[]) => cp.execFileSync('git', args, { cwd, stdio: 'pipe' });

  /** Runs the wizard; each dialog takes the next answer (a label prefix, or the text typed). */
  async function wizard(answers: (string | string[] | undefined)[]): Promise<string[]> {
    const window = vscode.window as any;
    const saved = { pick: window.showQuickPick, input: window.showInputBox };
    const seen: string[] = [];
    window.showQuickPick = async (items: readonly vscode.QuickPickItem[], options?: vscode.QuickPickOptions) => {
      const answer = answers.shift();
      seen.push(options?.placeHolder ?? '');
      const list = await items;
      if (options?.placeHolder?.includes('which member')) {
        offeredMembers = list.map(i => `${i.label} ${i.description}`);
      }
      if (options?.canPickMany) {
        return list.filter(i => (answer as string[]).some(a => i.label.includes(a)));
      }
      return list.find(i => i.label.includes(answer as string));
    };
    window.showInputBox = async (options?: vscode.InputBoxOptions) => {
      seen.push(options?.prompt ?? '');
      const answer = answers.shift();
      return answer === '' ? options?.value : answer;
    };
    try {
      await vscode.commands.executeCommand('koloq.package.add');
    } finally {
      window.showQuickPick = saved.pick;
      window.showInputBox = saved.input;
    }
    return seen;
  }

  suiteSetup(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-add-')));
    write('ws/koloq.toml', '[workspace]\nmembers = ["app", "lib"]\n');
    write('ws/app/koloq.toml', '[package]\nname = "app"\nversion = "1.0.0"\n');
    write('ws/app/src/main.kq', 'program main\n\nfn main() {\n}\n');
    write('ws/lib/koloq.toml', '[package]\nname = "lib"\nversion = "0.2.0"\ntargets = ["kqs"]\n\n[features]\nfast = []\n');
    write('ws/lib/src/lib.kq', 'module lib\n');
    // A repository with two version tags and a branch.
    write('greet/src/greet.kq', 'module greet\n');
    git(path.join(root, 'greet'), 'init', '--quiet', '-b', 'main');
    for (const version of ['1.0.0', '1.2.0']) {
      write('greet/koloq.toml', `[package]\nname = "greet"\nversion = "${version}"\ntargets = ["kqs"]\n`);
      git(path.join(root, 'greet'), 'add', '.');
      git(path.join(root, 'greet'), '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--quiet', '-m', version);
      git(path.join(root, 'greet'), 'tag', `v${version}`);
    }
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'ws/app/src/main.kq')));
  });

  test('another member of the workspace, with one of its features', async () => {
    const seen = await wizard(['app', '$(folder) lib', ['Feature fast']]);
    assert.match(seen[0], /which member/);
    assert.deepStrictEqual(offeredMembers, ['app app · current file', 'lib lib']);
    const manifest = fs.readFileSync(path.join(root, 'ws/app/koloq.toml'), 'utf8');
    assert.match(manifest, /lib = \{ ?path = "\.\.\/lib", features = \["fast"\] ?\}/);
  });

  test('the member of the current file, the project reached through a link (macOS: /var -> /private/var)', async () => {
    const link = `${root}-link`;
    fs.symlinkSync(root, link);
    try {
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(link, 'ws/app/src/main.kq')));
      await wizard(['app']);
      assert.deepStrictEqual(offeredMembers, ['app app · current file', 'lib lib']);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      fs.rmSync(link, { force: true });
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'ws/app/src/main.kq')));
    }
  });

  test('a git repository: its tags, highest first', async () => {
    const url = `file://${path.join(root, 'greet')}`;
    const seen = await wizard(['app', 'git repository', url, '$(tag)', '', ['Test dependency']]);
    assert.ok(seen.some(p => p === `Tag (highest version first) or branch of ${url}`));
    const manifest = fs.readFileSync(path.join(root, 'ws/app/koloq.toml'), 'utf8');
    assert.match(manifest, /\[test-dependencies\]\ngreet = \{ ?git = "file:\/\/[^"]+greet", tag = "v1\.2\.0" ?\}/);
  });

  test('a repository git cannot read: its error, no wait', async () => {
    const window = vscode.window as any;
    const saved = window.showErrorMessage;
    let shown = '';
    window.showErrorMessage = async (m: string) => { shown = m; return undefined; };
    const started = Date.now();
    try {
      await wizard(['app', 'git repository', `file://${path.join(root, 'nowhere')}`, '$(tag)']);
    } finally {
      window.showErrorMessage = saved;
    }
    assert.match(shown, /^git ls-remote file:\/\/.*nowhere: .*(not appear to be a git repository|does not exist|Could not read)/s);
    assert.ok(Date.now() - started < 10000);
  });

  test('the name and features of a folder', () => {
    assert.deepStrictEqual(readPackage(path.join(root, 'ws/lib')), { name: 'lib', features: ['fast'] });
    assert.strictEqual(readPackage(root), undefined);
  });
});
