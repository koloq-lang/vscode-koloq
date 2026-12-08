// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/* eslint-disable @typescript-eslint/no-explicit-any */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { fixtureRoot, waitFor } from './fixture';

/**
 * Debugging the signals of actors from VS Code (the language specification 11.13 rule 10,
 * kqvm's DAP server 5 rules 4 and 5), through the extension's debug adapter: a breakpoint on
 * an `emit`, a step into it that stops in the method that receives the signal, the current
 * message of that method, a signal waiting in a busy subscriber's mailbox, and a step out of
 * the method a reply call runs that stops in the caller's method after `replyto`.
 */
const PROGRAM = [
  'program signals_vscode',                                   // 1
  '',
  'import io',
  'import time',
  '',
  'actor interface TickerApi {',                              // 6
  '    fn tick(n : int32)',
  '    fn idle() -> int32',
  '    signal ticked(n : int32)',
  '}',
  '',
  'actor class Ticker extends Actor implements TickerApi {',  // 12
  '    fn tick(n : int32) var {',
  '        emit ticked(n)',                                     // 14: the emit
  '    }',
  '',
  '    fn idle() -> int32 {',
  '        return 7',                                           // 18: what the reply call runs
  '    }',
  '}',
  '',
  'actor class Listener extends Actor {',                     // 22
  '    var heard : int32 = 0',
  '',
  '    fn watch(t : TickerApi) var {',
  '        subscribe t.ticked',
  '    }',
  '',
  '    fn nap(ms : int64) {',
  '        time.sleep(time.Duration.from_millis(ms))',
  '    }',
  '',
  '    fn count(n : int32) handles TickerApi.ticked var {',     // 33
  '        heard = heard + n',                                  // 34: the receiver
  '    }',
  '',
  '    fn total() -> int32 {',
  '        return heard',
  '    }',
  '}',
  '',
  'actor class Client extends Actor {',                        // 42
  '    var answer : int32 = 0',
  '',
  '    fn ask(t : TickerApi) {',
  '        async t.idle() replyto self.answered',
  '    }',
  '',
  '    fn answered(f : future<int32>) var {',                    // 49
  '        answer = await f',                                    // 50: the method after replyto
  '    }',
  '',
  '    fn result() -> int32 {',
  '        return answer',
  '    }',
  '}',
  '',
  'fn main() {',
  '    val t : TickerApi = spawn<Ticker>()',
  '    val a : Listener = spawn<Listener>()',
  '    val b : Listener = spawn<Listener>()',
  '    await a.watch(t)',
  '    await b.watch(t)',
  '    b.nap(3000)',
  '    await t.tick(3)',
  '    val c : Client = spawn<Client>()',
  '    await c.ask(t)',
  '    var r : int32 = await c.result()',
  '    while r == 0 {',
  '        time.sleep(time.Duration.from_millis(20))',
  '        r = await c.result()',
  '    }',
  '    var ha : int32 = await a.total()',
  '    var hb : int32 = await b.total()',
  '    io.println("heard {ha} {hb} answer {r}")',
  '}',
  '',
].join('\n');

suite('Debugging the signals of actors', () => {
  test('emit, the receiver, the current message, a waiting signal, a step out of a reply call', async function () {
    this.timeout(180000);
    // run alone, nothing else has activated the extension and its debug adapter yet
    await vscode.extensions.getExtension('koloq.vscode-koloq')!.activate();
    const root = fs.realpathSync(fs.mkdtempSync(path.join(fixtureRoot, 'tmp-signals-')));
    fs.mkdirSync(path.join(root, 'src'));
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "signals_vscode"\nversion = "0.1.0"\ntargets = ["kqx"]\n');
    const source = vscode.Uri.file(path.join(root, 'src', 'main.kq'));
    fs.writeFileSync(source.fsPath, PROGRAM);
    const at = (line: number) => new vscode.SourceBreakpoint(new vscode.Location(source, new vscode.Position(line - 1, 0)));
    const emitAt = at(14);
    const idleAt = at(18);
    vscode.debug.addBreakpoints([emitAt, idleAt]);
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
    const stops = () => events.filter(e => e.event === 'stopped');
    const nextStop = (n: number, what: string) => waitFor(() => stops()[n - 1], e => !!e, what, 60000);
    const top = async (threadId: number) => (await session!.customRequest('stackTrace', { threadId })).stackFrames[0];
    /** The variables of each scope of the frame, `scope: name = value`. */
    const scopes = async (frameId: number) => {
      const out: string[] = [];
      for (const scope of (await session!.customRequest('scopes', { frameId })).scopes) {
        if (scope.variablesReference > 0) {
          for (const v of (await session!.customRequest('variables', { variablesReference: scope.variablesReference })).variables) {
            out.push(`${scope.name}: ${v.name} = ${v.value}`);
          }
        }
      }
      return out;
    };
    try {
      const started = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: 'koloq', request: 'launch', name: 'signals', program: root, cwd: root, stopOnEntry: false
      });
      assert.ok(started, 'the debug session did not start');

      // 1. the breakpoint on the emit
      const onEmit = await nextStop(1, 'the stop on the emit');
      assert.strictEqual(onEmit.body.reason, 'breakpoint');
      assert.strictEqual((await top(onEmit.body.threadId)).line, 14);

      // 2. a step into the emit: the start of the method that receives the signal
      vscode.debug.removeBreakpoints([emitAt]);
      await session!.customRequest('stepIn', { threadId: onEmit.body.threadId });
      const inReceiver = await nextStop(2, 'the stop in the receiver');
      const receiver = await top(inReceiver.body.threadId);
      assert.deepStrictEqual([receiver.name.replace(/_s[0-9a-f]+$/, ''), receiver.line], ['Listener@count', 34], JSON.stringify(receiver));

      // 3. its current message: the signal, which waits for no reply
      const current = await scopes(receiver.id);
      assert.ok(current.some(v => /SIGNAL \(no reply\)/.test(v)), current.join('\n'));
      assert.ok(current.some(v => /TickerApi\.ticked/.test(v)), current.join('\n'));

      // 4. the busy subscriber's mailbox: the signal waits there
      const threads = (await session!.customRequest('threads', {})).threads as { id: number; name: string }[];
      const waiting: string[] = [];
      for (const thread of threads.filter(t => /Listener/.test(t.name) && t.id !== inReceiver.body.threadId)) {
        const frames = (await session!.customRequest('stackTrace', { threadId: thread.id })).stackFrames;
        if (frames.length > 0) {
          waiting.push(...(await scopes(frames[0].id)).filter(v => /signal TickerApi\.ticked to Listener@count/.test(v)));
        }
      }
      assert.ok(waiting.length > 0, `no waiting signal in ${threads.map(t => t.name).join(', ')}`);

      // 5. the reply call: a breakpoint in the method it runs, a step out to the caller's `answered`
      await session!.customRequest('continue', { threadId: inReceiver.body.threadId });
      const inIdle = await nextStop(3, 'the stop in idle');
      assert.strictEqual((await top(inIdle.body.threadId)).line, 18);
      vscode.debug.removeBreakpoints([idleAt]);
      await session!.customRequest('stepOut', { threadId: inIdle.body.threadId });
      const inAnswered = await nextStop(4, 'the stop in answered');
      const answered = await top(inAnswered.body.threadId);
      assert.deepStrictEqual([answered.name.replace(/_s[0-9a-f]+$/, ''), answered.line], ['Client@answered', 50], JSON.stringify(answered));

      await session!.customRequest('continue', { threadId: inAnswered.body.threadId });
      await waitFor(() => events.find(e => e.event === 'terminated'), e => !!e, 'the end of the program', 60000);
      const output = events.filter(e => e.event === 'output').map(e => e.body.output).join('');
      assert.match(output, /heard 3 3 answer 7/);
    } finally {
      tracker.dispose();
      vscode.debug.removeBreakpoints([emitAt, idleAt]);
      if (vscode.debug.activeDebugSession) {
        await vscode.debug.stopDebugging();
      }
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
