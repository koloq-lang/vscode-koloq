// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as vscode from 'vscode';
import { splitArgs } from '../../build/runArgs';
import { mainUri, waitFor } from './fixture';

/** The program arguments of Run, remembered for Run and Debug. */
suite('Program arguments', () => {
  test('split as a shell would', () => {
    assert.deepStrictEqual(splitArgs(''), []);
    assert.deepStrictEqual(splitArgs('  --port 1883  -v '), ['--port', '1883', '-v']);
    assert.deepStrictEqual(splitArgs(`one "two words" 'three  spaces' a\\ b ""`), ['one', 'two words', 'three  spaces', 'a b', '']);
  });

  test('"Run with Arguments" remembers them, and Debug uses them', async () => {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(mainUri));
    const window = vscode.window as any;
    const saved = window.showInputBox;
    window.showInputBox = async () => 'one "two words" three';
    const ended = new Promise<void>(resolve => {
      const done = vscode.tasks.onDidEndTaskProcess(() => { done.dispose(); resolve(); });
    });
    try {
      await vscode.commands.executeCommand('koloq.package.runWithArgs');
      await ended;
    } finally {
      window.showInputBox = saved;
    }
    const events: any[] = [];
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('koloq', {
      createDebugAdapterTracker: () => ({ onDidSendMessage: (m: any) => { if (m.type === 'event') { events.push(m); } } })
    });
    try {
      // No `args` in the configuration: the ones remembered.
      await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0],
        { type: 'koloq', request: 'launch', name: 'args', program: mainUri.fsPath });
      await waitFor(() => events.find(e => e.event === 'terminated'), e => !!e, 'the end of the program');
      const output = events.filter(e => e.event === 'output').map(e => e.body.output).join('');
      assert.match(output, /args 3/);
    } finally {
      tracker.dispose();
    }
  });

  test('with the focus off the editors, "Run with Arguments" acts on the last file\'s package', async () => {
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(mainUri));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    assert.strictEqual(vscode.window.activeTextEditor, undefined);
    const window = vscode.window as any;
    const saved = window.showInputBox;
    let prompt = '';
    // Asked, then cancelled: nothing runs.
    window.showInputBox = async (options: vscode.InputBoxOptions) => { prompt = options.prompt ?? ''; return undefined; };
    try {
      await vscode.commands.executeCommand('koloq.package.runWithArgs');
    } finally {
      window.showInputBox = saved;
    }
    assert.match(prompt, /^Arguments of hello/);
  });
});
