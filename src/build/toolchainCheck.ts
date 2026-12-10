// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as cp from 'child_process';
import * as vscode from 'vscode';
import { resolveToolchain, settingProblems, settled, toolPath } from './resolver';
import { forgetToolchainNames } from './cliNames';

/**
 * The toolchain the extension needs: the range
 * `package.json` declares (`koloq.toolchain`, `>=1.0.0-alpha.1`), checked at activation
 * against `koloq --version`, so that a toolchain too old, or none, is said at once
 * instead of failing later. Versions compare as koloq compares them: SemVer precedence
 * (pre-releases included), build metadata (`+b2.dev`) ignored.
 */
export interface SemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

/** `MAJOR.MINOR.PATCH[-pre][+build]`, the build metadata dropped; undefined if it is not one. */
export function parseSemVer(text: string): SemVer | undefined {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(text.trim());
  if (!m) {
    return undefined;
  }
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), prerelease: m[4] ? m[4].split('.') : [] };
}

/** SemVer precedence (§11): negative, zero or positive. */
export function compareSemVer(a: SemVer, b: SemVer): number {
  for (const k of ['major', 'minor', 'patch'] as const) {
    if (a[k] !== b[k]) {
      return a[k] - b[k];
    }
  }
  if (a.prerelease.length === 0 || b.prerelease.length === 0) {
    // A release comes after its pre-releases.
    return (a.prerelease.length === 0 ? 1 : 0) - (b.prerelease.length === 0 ? 1 : 0);
  }
  for (let i = 0; i < Math.max(a.prerelease.length, b.prerelease.length); i++) {
    const x = a.prerelease[i];
    const y = b.prerelease[i];
    if (x === undefined || y === undefined) {
      return x === undefined ? -1 : 1;
    }
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      if (Number(x) !== Number(y)) {
        return Number(x) - Number(y);
      }
    } else if (nx !== ny) {
      // Numeric identifiers come before alphanumeric ones.
      return nx ? -1 : 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

/** `version` satisfies `range`: comparators (`>=`, `>`, `<=`, `<`, `=`) separated by spaces or commas, all of them. */
export function satisfies(version: SemVer, range: string): boolean {
  for (const part of range.split(/[\s,]+/).filter(p => p.length > 0)) {
    const m = /^(>=|<=|>|<|=)?(.+)$/.exec(part);
    const bound = m ? parseSemVer(m[2]) : undefined;
    if (!m || !bound) {
      return false;
    }
    const c = compareSemVer(version, bound);
    const ok = { '>=': c >= 0, '>': c > 0, '<=': c <= 0, '<': c < 0, '=': c === 0 }[(m[1] || '=') as '>=' | '>' | '<=' | '<' | '='];
    if (!ok) {
      return false;
    }
  }
  return true;
}

export type ToolchainStatus =
  | { kind: 'ok'; version: string }
  | { kind: 'old'; version: string }
  | { kind: 'missing'; detail: string }
  | { kind: 'unreadable'; output: string };

/** What `<koloq> --version` says of the toolchain, against `range`. */
export function inspectToolchain(koloq: string, env: NodeJS.ProcessEnv, range: string): Promise<ToolchainStatus> {
  return new Promise(resolve => {
    cp.execFile(koloq, ['--version'], { env, timeout: 20000 }, (err, stdout) => {
      const words = stdout.trim().split(/\s+/);
      const version = words.length >= 2 && (words[0] === 'koloq' || words[0] === 'kqapp') ? parseSemVer(words[1]) : undefined;
      if (version) {
        resolve({ kind: satisfies(version, range) ? 'ok' : 'old', version: words[1] });
      } else if (err && ((err as NodeJS.ErrnoException).code === 'ENOENT' || (err as NodeJS.ErrnoException).code === 'EACCES')) {
        resolve({ kind: 'missing', detail: err.message });
      } else {
        resolve({ kind: 'unreadable', output: (stdout || err?.message || '').trim() });
      }
    });
  });
}

/** The runtime without the toolchain: `koloq` and `kqvm` in `binDir`, no `kqc`. */
export function runtimeOnly(binDir: string | undefined): boolean {
  if (!binDir) {
    return false;
  }
  const has = (name: string) => [name, `${name}.exe`, `${name}.cmd`].some(n => fs.existsSync(path.join(binDir, n)));
  return has('kqapp') && has('kqvm') && !has('kqc');
}

/**
 * The profiler's tools missing from `binDir` (koloq-prof 1.2 rule 3: `koloq-prof` finds `kqvm-prof`
 * beside itself): none when they are there, or when the toolchain is found on the PATH.
 */
export function missingProfilerTools(binDir: string | undefined): string[] {
  if (!binDir) {
    return [];
  }
  const has = (name: string) => [name, `${name}.exe`].some(n => fs.existsSync(path.join(binDir, n)));
  return ['koloq-prof', 'kqvm-prof'].filter(t => !has(t));
}

/** The range the extension declares (`package.json`: `koloq.toolchain`). */
export function requiredToolchain(context: vscode.ExtensionContext): string {
  return context.extension.packageJSON?.koloq?.toolchain ?? '>=1.0.0-alpha.1';
}

/** Check the toolchain, and say what is wrong; the status for the callers and the tests. */
export async function checkToolchain(context: vscode.ExtensionContext, channel: vscode.OutputChannel, quietWhenOk = true): Promise<ToolchainStatus> {
  const range = requiredToolchain(context);
  // A toolchain installed again in place: the names it knows are asked again.
  forgetToolchainNames();
  const problems = settingProblems();
  if (problems.length > 0) {
    for (const problem of problems) {
      channel.appendLine(`[toolchain] ${problem.message}`);
    }
    void vscode.window.showWarningMessage(problems.map(p => p.message).join('. '), 'Open Settings').then(choice => {
      if (choice === 'Open Settings') {
        void vscode.commands.executeCommand('workbench.action.openSettings', problems[0].setting);
      }
    });
  }
  const toolchain = resolveToolchain();
  // The runtime alone has kqapp and no koloq (spec kqapp 1.2): its version is the same.
  const koloq = runtimeOnly(toolchain.binDir) ? toolPath(toolchain, 'kqapp') : toolPath(toolchain, 'koloq');
  const status = await inspectToolchain(koloq, toolchain.env, range);
  const extension = `koloq-vscode ${context.extension.packageJSON.version}`;
  switch (status.kind) {
    case 'ok':
      channel.appendLine(`[toolchain] ${status.version} (${koloq}), ${extension} needs ${range}: ok`);
      // The runtime alone (kqvm, kqapp; spec kqapp 1.2): running and installing
      // applications works, editing needs the whole toolchain.
      if (runtimeOnly(toolchain.binDir)) {
        channel.appendLine('[toolchain] the Koloq runtime only (kqvm, kqapp): applications run and install; the language server, the build and the debugger need the whole toolchain');
        void vscode.window.showInformationMessage(
          'The Koloq runtime only is installed: "Run Application…" and "Install Application…" work; editing Koloq code needs the whole toolchain (kqc, koloq-lsp).');
      }
      {
        const missing = runtimeOnly(toolchain.binDir) ? ['koloq-prof', 'kqvm-prof'] : missingProfilerTools(toolchain.binDir);
        void vscode.commands.executeCommand('setContext', 'koloq.profiler', missing.length === 0);
        if (missing.length > 0 && !runtimeOnly(toolchain.binDir)) {
          channel.appendLine(`[toolchain] no ${missing.join(' nor ')} in ${toolchain.binDir}: profiling is off (build/build.sh all installs both)`);
        }
      }
      if (!quietWhenOk) {
        void vscode.window.showInformationMessage(`Koloq toolchain ${status.version}: what ${extension} needs (${range}).`);
      }
      break;
    case 'old': {
      channel.appendLine(`[toolchain] ${status.version} (${koloq}) is too old: ${extension} needs ${range}`);
      const choice = await vscode.window.showErrorMessage(
        `The Koloq toolchain found is ${status.version}; ${extension} needs ${range}. Install a newer toolchain, or point koloq.cliPath to one.`,
        'Open Settings');
      if (choice === 'Open Settings') {
        void vscode.commands.executeCommand('workbench.action.openSettings', 'koloq.cliPath');
      }
      break;
    }
    case 'missing': {
      channel.appendLine(`[toolchain] koloq not found (${status.detail}); ${extension} needs ${range}`);
      const choice = await vscode.window.showWarningMessage(
        `No Koloq toolchain found (koloq): set koloq.cliPath to its bin directory, or put it on the PATH. ${extension} needs ${range}.`,
        'Open Settings');
      if (choice === 'Open Settings') {
        void vscode.commands.executeCommand('workbench.action.openSettings', 'koloq.cliPath');
      }
      break;
    }
    case 'unreadable':
      channel.appendLine(`[toolchain] unreadable version from ${koloq} --version: ${status.output}`);
      void vscode.window.showWarningMessage(`The version of the Koloq toolchain could not be read (${koloq} --version): ${status.output || 'no output'}.`);
      break;
  }
  return status;
}

/** At activation, and when a path setting changes; the command *Koloq: Check Toolchain*. */
export function registerToolchainCheck(context: vscode.ExtensionContext, channel: vscode.OutputChannel): void {
  void checkToolchain(context, channel);
  const checkAgain = settled(() => void checkToolchain(context, channel));
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.toolchain.check', () => checkToolchain(context, channel, false)),
    vscode.workspace.onDidChangeConfiguration(e => {
      if (['koloq.cliPath', 'koloq.stdLibPath', 'koloq.languageServer.nativePath', 'koloq.debug.adapterPath'].some(s => e.affectsConfiguration(s))) {
        checkAgain();
      }
    }));
}
