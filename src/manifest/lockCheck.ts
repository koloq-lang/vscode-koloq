// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../build/resolver';
import { MANIFEST_LANGUAGE } from './provider';

/**
 * The lock checked on each save of a `koloq.toml`: `koloq lock --check
 * --json` — offline, writing nothing. Nothing is locked on its own:
 * a drift is shown by a code lens "Lock now" over the dependencies, unless the setting
 * `koloq.package.lockOnSave` asks to lock at once.
 */
interface Drift {
  status: string;
  added: string[];
  removed: string[];
  changed: string[];
}

export class LockCheck implements vscode.CodeLensProvider {
  private readonly drifts = new Map<string, Drift>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeCodeLenses = this.changed.event;

  /** Checks the lock of the project of `manifest` (a koloq.toml path). */
  async check(manifest: string): Promise<Drift | undefined> {
    const result = await runKoloq(['lock', '--check', '--json'], path.dirname(manifest));
    let drift: Drift | undefined;
    try {
      const state = JSON.parse(result.stdout);
      drift = state.status === 'in-sync' ? undefined : state;
    } catch {
      drift = undefined;  // a koloq without lock --check, or an invalid manifest
    }
    if (drift) {
      this.drifts.set(manifest, drift);
    } else {
      this.drifts.delete(manifest);
    }
    this.changed.fire();
    return drift;
  }

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    const drift = this.drifts.get(document.uri.fsPath);
    if (!drift) {
      return [];
    }
    // Over the first dependency table, else at the top.
    const text = document.getText();
    const at = text.search(/^\s*\[(dev-)?dependencies\]/m);
    const line = at >= 0 ? document.positionAt(at).line : 0;
    const what = [...drift.added.map(a => `+${a.split(' ')[0]}`), ...drift.removed.map(r => `-${r.split(' ')[0]}`),
      ...drift.changed.map(c => `~${c}`)].join(' ');
    if (drift.status === 'unknown') {
      return [new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
        title: '$(cloud-download) koloq.lock cannot be checked offline — Fetch',
        tooltip: (drift as Drift & { message?: string }).message,
        command: 'koloq.packages.fetch',
      })];
    }
    return [new vscode.CodeLens(new vscode.Range(line, 0, line, 0), {
      title: `$(lock) koloq.lock is ${drift.status.replace(/-/g, ' ')}${what ? ` (${what})` : ''} — Lock now`,
      command: 'koloq.manifest.lockNow',
      arguments: [document.uri.fsPath],
    })];
  }
}

export function registerLockCheck(context: vscode.ExtensionContext): LockCheck {
  const check = new LockCheck();
  // Locks, then checks again: the lock watcher misses projects outside the workspace.
  const lockNow = async (manifest: string) => {
    await vscode.commands.executeCommand('koloq.packages.lock', manifest);
    await check.check(manifest);
  };
  context.subscriptions.push(
    vscode.languages.registerCodeLensProvider(MANIFEST_LANGUAGE, check),
    vscode.workspace.onDidSaveTextDocument(async document => {
      if (document.languageId !== MANIFEST_LANGUAGE) {
        return;
      }
      const drift = await check.check(document.uri.fsPath);
      if (drift && vscode.workspace.getConfiguration('koloq').get<boolean>('package.lockOnSave', false)) {
        await lockNow(document.uri.fsPath);
      }
    }),
    vscode.commands.registerCommand('koloq.manifest.lockNow', lockNow),
    // A lock written elsewhere (Lock, build, add): check the open manifests again.
    vscode.workspace.createFileSystemWatcher('**/koloq.lock').onDidChange(async () => {
      for (const d of vscode.workspace.textDocuments) {
        if (d.languageId === MANIFEST_LANGUAGE) {
          await check.check(d.uri.fsPath);
        }
      }
    }),
  );
  return check;
}
