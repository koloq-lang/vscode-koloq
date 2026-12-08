// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/**
 * The end of a build, said to koloq-lsp without VS Code's file watcher: that watcher misses
 * whole trees created while the editor runs (a target directory after a *Clean*, a project
 * made since), and koloq-lsp then keeps an import unresolved that a build has made available.
 * `koloq` writes `.koloq/context.toml` last, when a build ends (koloq 6.11 rule 9): each
 * project of an open `.kq` (the directory of its workspace, else of its package) is watched
 * here, without recursion — the directory for `.koloq` and `koloq.lock`, and `.koloq/` for
 * `context.toml` — and koloq-lsp told (`workspace/didChangeWatchedFiles`, guide H.1).
 */
export class BuildWatch implements vscode.Disposable {
  private readonly watched = new Map<string, fs.FSWatcher[]>();
  private readonly pending = new Map<string, NodeJS.Timeout>();

  constructor(private readonly notify: (uris: vscode.Uri[]) => void) {}

  /** Watches the project of the `.kq` file `file`, if not yet. */
  follow(file: string): void {
    const root = projectRoot(file);
    if (!root || this.watched.has(root)) {
      return;
    }
    const watchers: fs.FSWatcher[] = [];
    this.watched.set(root, watchers);
    const watchMeta = () => {
      const meta = path.join(root, '.koloq');
      if (watchers.length > 1 || !fs.existsSync(meta)) {
        return;
      }
      try {
        watchers.push(fs.watch(meta, (_event, name) => {
          if (name === null || String(name) === 'context.toml') {
            this.changed(root, path.join(meta, 'context.toml'));
          }
        }));
      } catch {
        // a directory that went away: watched again when it comes back
      }
    };
    try {
      watchers.push(fs.watch(root, (_event, name) => {
        const entry = name === null ? '' : String(name);
        if (entry === '.koloq') {
          if (!fs.existsSync(path.join(root, '.koloq')) && watchers.length > 1) {
            watchers.pop()?.close();
          }
          watchMeta();
        } else if (entry === 'koloq.lock') {
          this.changed(root, path.join(root, 'koloq.lock'));
        }
      }));
    } catch {
      return;
    }
    watchMeta();
  }

  /** Said once the writes settle: a build writes several files at its end. */
  private changed(root: string, file: string): void {
    const timer = this.pending.get(root);
    if (timer) {
      clearTimeout(timer);
    }
    this.pending.set(root, setTimeout(() => {
      this.pending.delete(root);
      this.notify([vscode.Uri.file(file)]);
    }, 300));
  }

  dispose(): void {
    for (const timer of this.pending.values()) {
      clearTimeout(timer);
    }
    for (const watchers of this.watched.values()) {
      watchers.forEach(w => w.close());
    }
    this.watched.clear();
  }
}

/** The project of `file`: the directory of its workspace's `koloq.toml` (`[workspace]`), else of its package's. */
export function projectRoot(file: string): string | undefined {
  let dir = path.dirname(file);
  let pkg: string | undefined;
  for (;;) {
    const manifest = path.join(dir, 'koloq.toml');
    if (fs.existsSync(manifest)) {
      pkg ??= dir;
      try {
        if (/^\s*\[workspace\]/m.test(fs.readFileSync(manifest, 'utf8'))) {
          return dir;
        }
      } catch {
        // unreadable: not a workspace
      }
    }
    const up = path.dirname(dir);
    if (up === dir) {
      return pkg;
    }
    dir = up;
  }
}
