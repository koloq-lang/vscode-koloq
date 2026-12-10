// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as cp from 'child_process';
import { resolveToolchain, toolPath } from '../build/resolver';
import { CURRENT_NAMES, toolchainNames } from '../build/cliNames';

/**
 * `koloq test --message-format json` (spec koloq 6.10, *Test events*), its events read as
 * they come: the tests found, each started and its result, the summary; and the build's
 * own `diagnostic` and `finished` events.
 */
export type TestEvent =
  | { reason: 'test'; name: string; kind: 'program' | 'case' | 'doc'; file: string; line: number; symbol: string }
  | { reason: 'test-started'; name: string }
  | {
    reason: 'test-result'; name: string; outcome: 'ok' | 'failed' | 'build-failed' | 'built'; exit: number; output: string;
    /** The test engine's status (`PASS`, `MISMATCH`, `FAULT`, `COMPILE_FAIL`, `TIMEOUT`, `ERROR`), what it reports, and
     * the standard output expected for a `MISMATCH` of it (spec koloq 6.10; an older koloq omits them). */
    status?: string; detail?: string; expected?: string;
    /** Under `--prof` (spec koloq 6.13 rule 14): the test's profile, "" when it left none. */
    profile?: string;
  }
  | { reason: 'test-summary'; passed: number; failed: number }
  | { reason: 'diagnostic'; file: string; line: number; column: number; severity: string; code: string; message: string }
  | { reason: 'finished'; success: boolean; message: string };

export interface TestRunRequest {
  /** The directory koloq runs in: the project's root. */
  cwd: string;
  /** The member, in a workspace (`-p`). */
  member?: string;
  /** Only the tests whose name begins with it. */
  filter?: string;
  /** The doc tests alone (`--doc`). */
  docOnly?: boolean;
  /** The build options: the profile. */
  profile?: string;
  /** Each test under the profiler (`--prof`), with these options of `koloq-prof run`. */
  profiler?: string[];
}

/** The arguments of `koloq test` for `request`; `json`: the option of the events, as the toolchain knows it. */
export function testArgs(request: TestRunRequest, json = CURRENT_NAMES.jsonEvents): string[] {
  const args = ['test', ...json];
  if (request.member) {
    args.push('-p', request.member);
  }
  if (request.profile === 'release') {
    args.push('--release');
  } else if (request.profile && request.profile !== 'debug') {
    args.push('--profile', request.profile);
  }
  if (request.docOnly) {
    args.push('--doc');
  }
  if (request.profiler) {
    args.push('--prof', ...request.profiler);
  }
  if (request.filter) {
    args.push(request.filter);
  }
  return args;
}

/**
 * Runs the tests of `request`, `onEvent` called with each event as koloq writes it;
 * resolves with koloq's status. `cancel` kills the run.
 */
export async function runKoloqTests(request: TestRunRequest, onEvent: (e: TestEvent) => void,
  cancel?: { onCancellationRequested(listener: () => void): unknown }): Promise<number> {
  const toolchain = resolveToolchain();
  const json = (await toolchainNames()).jsonEvents;
  return new Promise(resolve => {
    const proc = cp.spawn(toolPath(toolchain, 'koloq'), testArgs(request, json), { cwd: request.cwd, env: toolchain.env });
    let pending = '';
    const lines = (chunk: string, last: boolean) => {
      pending += chunk;
      const parts = pending.split('\n');
      pending = last ? '' : parts.pop() ?? '';
      for (const line of parts) {
        if (line.startsWith('{')) {
          try {
            onEvent(JSON.parse(line) as TestEvent);
          } catch {
            // not an event
          }
        }
      }
    };
    proc.stderr?.on('data', d => lines(d.toString(), false));
    proc.stdout?.on('data', () => undefined);
    cancel?.onCancellationRequested(() => proc.kill());
    proc.on('close', code => {
      lines('', true);
      resolve(code ?? 1);
    });
    proc.on('error', err => {
      onEvent({ reason: 'finished', success: false, message: err.message });
      resolve(1);
    });
  });
}
