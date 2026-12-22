// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveToolchain, toolPath } from '../../build/resolver';
import { fixtureRoot, kqxOption, mainUri, positionOf, waitFor } from './fixture';

/**
 * The debugger: F5 on a .kq file builds its package through `koloq run --print --json`
 * and starts koloq-dap; a breakpoint stops the program on its line.
 */
suite('Debugging with koloq-dap', () => {
  test('a breakpoint stops the program on its line, then it runs to its end', async () => {
    const document = await vscode.workspace.openTextDocument(mainUri);
    const line = positionOf(document, 'io.println(message)').line;
    const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(mainUri, new vscode.Position(line, 0)));
    vscode.debug.addBreakpoints([breakpoint]);

    const events: any[] = [];
    // The session that sends the events: just after startDebugging, activeDebugSession may
    // still be the previous test's, ending, whose adapter is gone.
    let session: vscode.DebugSession | undefined;
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('koloq', {
      createDebugAdapterTracker: s => (session = s, {
        onDidSendMessage: (message: any) => {
          if (message.type === 'event') {
            events.push(message);
          }
        }
      })
    });
    try {
      const folder = vscode.workspace.workspaceFolders?.[0];
      const started = await vscode.debug.startDebugging(folder, {
        type: 'koloq',
        request: 'launch',
        name: 'test',
        program: mainUri.fsPath,
        args: ['one', 'two'],
        cwd: fixtureRoot,
        stopOnEntry: false
      });
      assert.ok(started, 'the debug session did not start');

      const stopped = await waitFor(() => events.find(e => e.event === 'stopped'), e => !!e, 'a stopped event');
      assert.strictEqual(stopped.body.reason, 'breakpoint');
      const trace = await session!.customRequest('stackTrace', { threadId: stopped.body.threadId });
      assert.strictEqual(trace.stackFrames[0].line, line + 1);
      // The editor opens the frame's source by its path: it must be the file itself.
      assert.strictEqual(trace.stackFrames[0].source.path, mainUri.fsPath);

      await session!.customRequest('continue', { threadId: stopped.body.threadId });
      await waitFor(() => events.find(e => e.event === 'terminated'), e => !!e, 'the end of the program');
      const output = events.filter(e => e.event === 'output').map(e => e.body.output).join('');
      assert.match(output, /Hello, Koloq/);
      assert.match(output, /args 2/);
    } finally {
      tracker.dispose();
      vscode.debug.removeBreakpoints([breakpoint]);
    }
  });

  test('"Debug Current File" runs to the first breakpoint, not the start of main', async () => {
    const document = await vscode.workspace.openTextDocument(mainUri);
    await vscode.window.showTextDocument(document);
    const line = positionOf(document, 'io.println(message)').line;
    const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(mainUri, new vscode.Position(line, 0)));
    vscode.debug.addBreakpoints([breakpoint]);
    const events: any[] = [];
    let session: vscode.DebugSession | undefined;
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('koloq', {
      createDebugAdapterTracker: s => (session = s, {
        onDidSendMessage: (message: any) => {
          if (message.type === 'event') {
            events.push(message);
          }
        }
      })
    });
    try {
      await vscode.commands.executeCommand('koloq.debug.currentFile');
      const stopped = await waitFor(() => events.find(e => e.event === 'stopped'), e => !!e, 'a stopped event');
      assert.strictEqual(stopped.body.reason, 'breakpoint');
      await session!.customRequest('continue', { threadId: stopped.body.threadId });
      await waitFor(() => events.find(e => e.event === 'terminated'), e => !!e, 'the end of the program');
    } finally {
      tracker.dispose();
      vscode.debug.removeBreakpoints([breakpoint]);
    }
  });

  test('a program of no package: its .kqx stops in its file, found from the directory it was built in', async function () {
    this.timeout(120000);
    const root = fs.realpathSync(fs.mkdtempSync(path.join(fixtureRoot, 'tmp-nopkg-')));
    const source = path.join(root, 'hello.kq');
    fs.writeFileSync(source, 'program hello\n\nimport io\n\nfn main() {\n    var message : string = "lone"\n    io.println(message)\n}\n');
    const toolchain = resolveToolchain();
    cp.execFileSync(toolPath(toolchain, 'kqc'), ['hello.kq', kqxOption(toolPath(toolchain, 'kqc'), toolchain.env), 'hello'],
      { cwd: root, env: toolchain.env, stdio: 'pipe', timeout: 60000 });
    const program = path.join(root, 'output', 'hello.kqx');
    const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(vscode.Uri.file(source), new vscode.Position(6, 0)));
    vscode.debug.addBreakpoints([breakpoint]);
    const events: any[] = [];
    let session: vscode.DebugSession | undefined;
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('koloq', {
      createDebugAdapterTracker: s => (session = s, {
        onDidSendMessage: (message: any) => {
          if (message.type === 'event') {
            events.push(message);
          }
        }
      })
    });
    try {
      // The directory it was built in is the configuration's cwd: the root "" of sourceRoots.
      const started = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'koloq', request: 'launch', name: 'no package', program, cwd: root, stopOnEntry: false
      });
      assert.ok(started, 'the debug session did not start');
      const stopped = await waitFor(() => events.find(e => e.event === 'stopped'), e => !!e, 'a stopped event', 60000);
      assert.strictEqual(stopped.body.reason, 'breakpoint');
      const trace = await session!.customRequest('stackTrace', { threadId: stopped.body.threadId });
      assert.strictEqual(trace.stackFrames[0].source.path, source);
      assert.strictEqual(trace.stackFrames[0].line, 7);
      await session!.customRequest('continue', { threadId: stopped.body.threadId });
      await waitFor(() => events.find(e => e.event === 'terminated'), e => !!e, 'the end of the program', 60000);
      assert.match(events.filter(e => e.event === 'output').map(e => e.body.output).join(''), /lone/);
    } finally {
      tracker.dispose();
      vscode.debug.removeBreakpoints([breakpoint]);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('two files of the same name: each breakpoint stops in its own file', async function () {
    this.timeout(120000);
    // In the workspace: the program, in two files, and a path dependency; both have a src/util.kq.
    const root = fs.realpathSync(fs.mkdtempSync(path.join(fixtureRoot, 'tmp-debug-')));
    const write = (file: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      fs.writeFileSync(path.join(root, file), text);
    };
    write('dep/koloq.toml', '[package]\nname = "dep"\nversion = "0.1.0"\ntargets = ["kqs"]\n');
    write('dep/src/util.kq', 'module dep\n\nexport fn twice(n : int32) -> int32 {\n    return n * 2\n}\n');
    write('app/koloq.toml', '[package]\nname = "app"\nversion = "0.1.0"\ntargets = ["kqx"]\n\n[dependencies]\ndep = { path = "../dep" }\n');
    write('app/src/main.kq', 'program app\n\nimport io\nimport dep\n\nfn main() {\n    var x : int32 = helper(2)\n    io.println(cast<string>(dep.twice(x)))\n}\n');
    write('app/src/util.kq', 'program app\n\nfn helper(n : int32) -> int32 {\n    return n + 1\n}\n');
    const appUtil = vscode.Uri.file(path.join(root, 'app', 'src', 'util.kq'));
    const depUtil = vscode.Uri.file(path.join(root, 'dep', 'src', 'util.kq'));
    const breakpoints = [new vscode.SourceBreakpoint(new vscode.Location(appUtil, new vscode.Position(3, 0))),
      new vscode.SourceBreakpoint(new vscode.Location(depUtil, new vscode.Position(3, 0)))];
    vscode.debug.addBreakpoints(breakpoints);
    const events: any[] = [];
    let session: vscode.DebugSession | undefined;
    const tracker = vscode.debug.registerDebugAdapterTrackerFactory('koloq', {
      createDebugAdapterTracker: s => (session = s, {
        onDidSendMessage: (message: any) => {
          if (message.type === 'event') {
            events.push(message);
          }
        }
      })
    });
    try {
      const started = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'koloq', request: 'launch', name: 'same names', program: path.join(root, 'app'), cwd: path.join(root, 'app'), stopOnEntry: false
      });
      assert.ok(started, 'the debug session did not start');
      const frames: string[] = [];
      for (let stop = 1; stop <= 2; stop++) {
        const stopped = await waitFor(() => events.filter(e => e.event === 'stopped')[stop - 1], e => !!e, `stop ${stop}`, 60000);
        const trace = await session!.customRequest('stackTrace', { threadId: stopped.body.threadId });
        frames.push(`${trace.stackFrames[0].source.path}:${trace.stackFrames[0].line}`);
        await session!.customRequest('continue', { threadId: stopped.body.threadId });
      }
      assert.deepStrictEqual(frames, [`${appUtil.fsPath}:4`, `${depUtil.fsPath}:4`]);
      await waitFor(() => events.find(e => e.event === 'terminated'), e => !!e, 'the end of the program', 60000);
      const output = events.filter(e => e.event === 'output').map(e => e.body.output).join('');
      assert.match(output, /6/);
    } finally {
      tracker.dispose();
      vscode.debug.removeBreakpoints(breakpoints);
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('stopOnEntry proposed in launch.json is the setting\'s default, false', () => {
    const contributes = vscode.extensions.getExtension('koloq.koloq-vscode')!.packageJSON.contributes;
    const launch = contributes.debuggers.find((d: { type: string }) => d.type === 'koloq').configurationAttributes.launch.properties;
    assert.strictEqual(contributes.configuration.properties['koloq.debug.stopOnEntry'].default, false);
    assert.strictEqual(launch.stopOnEntry.default, false);
  });
});
