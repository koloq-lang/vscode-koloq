// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../../build/resolver';
import { bumpVersion } from '../../packages/release';

/** "Koloq: Release Package": `koloq release` after a dry run and a confirmation. */
suite('Release', () => {
  test('patch, minor, major as koloq computes them', () => {
    assert.deepStrictEqual(['patch', 'minor', 'major'].map(p => bumpVersion('1.2.3', p as any)), ['1.2.4', '1.3.0', '2.0.0']);
    assert.deepStrictEqual(['patch', 'minor', 'major'].map(p => bumpVersion('1.3.0-beta.2', p as any)), ['1.3.0', '1.3.0', '2.0.0']);
    assert.deepStrictEqual(['patch', 'minor', 'major'].map(p => bumpVersion('2.0.0-rc.1', p as any)), ['2.0.0', '2.0.0', '2.0.0']);
  });

  test('commits and tags only once confirmed', async () => {
    const identity: Record<string, string> = {
      GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t',
    };
    const saved = Object.fromEntries(Object.keys(identity).map(k => [k, process.env[k]]));
    Object.assign(process.env, identity);
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-release-')));
    const git = (...args: string[]) => cp.execFileSync('git', args, { cwd: root, stdio: 'pipe' }).toString();
    const window = vscode.window as any;
    const stubs = { pick: window.showQuickPick, warn: window.showWarningMessage };
    try {
      fs.mkdirSync(path.join(root, 'src'));
      fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "shipped"\nversion = "0.1.0"\ntargets = ["kqs"]\n');
      fs.writeFileSync(path.join(root, 'src', 'shipped.kq'), 'module shipped\n');
      assert.strictEqual((await runKoloq(['lock'], root)).code, 0);
      git('init', '--quiet', '-b', 'main');
      git('add', '.');
      git('commit', '--quiet', '-m', 'first');
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'src', 'shipped.kq')));

      const release = async (confirm: string | undefined) => {
        let offered: string[] = [];
        window.showQuickPick = async (items: readonly vscode.QuickPickItem[], options?: vscode.QuickPickOptions) => {
          const list = await items;
          if (options?.canPickMany) {
            return list.filter(i => i.label === 'Skip the tests');
          }
          offered = list.map(i => `${i.label} ${i.description}`);
          return list.find(i => i.label === 'minor');
        };
        let asked = '';
        window.showWarningMessage = async (message: string) => { asked = message; return confirm; };
        await vscode.commands.executeCommand('koloq.package.release');
        return { offered, asked };
      };

      const refused = await release(undefined);
      assert.deepStrictEqual(refused.offered.slice(0, 3), ['patch 0.1.0 → 0.1.1', 'minor 0.1.0 → 0.2.0', 'major 0.1.0 → 1.0.0']);
      assert.strictEqual(refused.asked, 'Releasing shipped 0.1.0 -> 0.2.0 (tag v0.2.0).');
      assert.strictEqual(git('tag', '--list').trim(), '');  // the dry run wrote nothing

      await release('Release');
      assert.strictEqual(git('tag', '--list').trim(), 'v0.2.0');
      assert.match(fs.readFileSync(path.join(root, 'koloq.toml'), 'utf8'), /version = "0\.2\.0"/);
    } finally {
      window.showQuickPick = stubs.pick;
      window.showWarningMessage = stubs.warn;
      for (const [k, v] of Object.entries(saved)) {
        if (v === undefined) { delete process.env[k]; } else { process.env[k] = v; }
      }
    }
  });
});
