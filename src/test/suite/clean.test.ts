// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { fixtureRoot, mainUri } from './fixture';
import { runKoloq } from '../../build/resolver';

/**
 * "Koloq: Clean" (spec koloq 6.20): the scope is chosen, what goes is shown in a modal
 * confirmation — run-time data called out — and nothing is removed unless confirmed.
 * The dialogs are answered by stubs.
 */
suite('Koloq: Clean', () => {
  const window = vscode.window as any;
  const saved = { quickPick: window.showQuickPick, warning: window.showWarningMessage };
  let shown: { message: string; detail: string }[] = [];

  function answer(scope: string, confirm: string | undefined) {
    window.showQuickPick = async (items: any[]) => (await items).find((i: any) => i.label === scope);
    window.showWarningMessage = async (message: string, options: any) => {
      shown.push({ message, detail: options?.detail ?? '' });
      return confirm;
    };
  }

  setup(async () => {
    shown = [];
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(mainUri));
    assert.strictEqual((await runKoloq(['build'], fixtureRoot)).code, 0);
  });

  teardown(() => {
    window.showQuickPick = saved.quickPick;
    window.showWarningMessage = saved.warning;
  });

  test('nothing is removed without the confirmation', async () => {
    answer('Everything', undefined);
    await vscode.commands.executeCommand('koloq.package.clean');
    assert.strictEqual(shown.length, 1);
    assert.match(shown[0].detail, /target/);
    assert.ok(fs.existsSync(path.join(fixtureRoot, 'target')));
  });

  test('run-time data is called out, and removed once confirmed', async () => {
    const data = path.join(fixtureRoot, 'target', 'debug', 'data', 'hello');
    fs.mkdirSync(data, { recursive: true });
    fs.writeFileSync(path.join(data, 'saved.txt'), 'kept by the program');
    answer('Everything', 'Remove');
    await vscode.commands.executeCommand('koloq.package.clean');
    assert.match(shown[0].message, /run-time data/);
    assert.match(shown[0].detail, /data: .*hello/);
    assert.ok(!fs.existsSync(path.join(fixtureRoot, 'target')));
  });
});
