// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/**
 * A file of a Koloq checkout, named by KOLOQ_TREE: the test data the extension
 * shares with the toolchain (the language specification, its test policies, the time
 * module's durations, the base schema of the standard library). Without it, or without
 * the file, the test fails and says so: it is never skipped.
 */
export function koloqTree(relative: string): string {
  const tree = process.env.KOLOQ_TREE;
  if (!tree) {
    throw new Error(`KOLOQ_TREE is not set: this test reads ${relative} of a Koloq checkout`);
  }
  const file = path.resolve(tree, relative);
  if (!fs.existsSync(file)) {
    throw new Error(`${file} does not exist: KOLOQ_TREE (${tree}) is not a Koloq checkout of this layout`);
  }
  return file;
}

/**
 * kqc's option for an executable target, as the kqc given knows it: `--kqx`, or `-kqx` for a
 * toolchain from before its long options took two dashes (1.0.0-rc.1).
 */
export function kqxOption(kqc: string, env: NodeJS.ProcessEnv): string {
  const result = cp.spawnSync(kqc, ['--help'], { env, encoding: 'utf8', timeout: 20000 });
  return /--kqx\b/.test(`${result.stdout ?? ''}${result.stderr ?? ''}`) ? '--kqx' : '-kqx';
}

/** The test package (test-fixtures/hello), opened as the workspace by runTest.ts. */
export const fixtureRoot = path.resolve(__dirname, '../../../test-fixtures/hello');
export const mainUri = vscode.Uri.file(path.join(fixtureRoot, 'src', 'main.kq'));

/** The position of the first occurrence of `text` in the document, plus `offset` characters. */
export function positionOf(document: vscode.TextDocument, text: string, offset = 0): vscode.Position {
  const index = document.getText().indexOf(text);
  if (index < 0) {
    throw new Error(`'${text}' not found in ${document.uri.fsPath}`);
  }
  return document.positionAt(index + offset);
}

/** Calls `probe` until it returns a value `accept` takes, or the time is up. */
export async function waitFor<T>(probe: () => Thenable<T> | T, accept: (value: T) => boolean,
                                 what: string, timeoutMs = 120000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  while (Date.now() < deadline) {
    last = await probe();
    if (accept(last)) {
      return last;
    }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error(`timed out waiting for ${what} (last: ${JSON.stringify(last)})`);
}
