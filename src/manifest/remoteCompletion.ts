// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { runKoloq } from '../build/resolver';
import { lsRemote } from '../packages/addWizard';

/**
 * What `koloq.toml` completion asks outside the file: the packages of the
 * index and their versions (`koloq search` / `info --json`), the tags of a git
 * repository (`git ls-remote`). Each answer is kept five minutes; a failure (no index,
 * no network) gives nothing rather than an error.
 */
const TTL = 5 * 60 * 1000;
const cache = new Map<string, { at: number; value: Promise<unknown> }>();

function cached<T>(key: string, compute: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) {
    return hit.value as Promise<T>;
  }
  const value = compute();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function koloqJson(args: string[], cwd: string): Promise<any> {
  const result = await runKoloq([...args, '--json'], cwd);
  try {
    return result.code === 0 ? JSON.parse(result.stdout) : undefined;
  } catch {
    return undefined;
  }
}

export interface IndexPackage {
  name: string;
  latest: string;
  versions: number;
}

export function indexPackages(cwd: string): Promise<IndexPackage[]> {
  return cached(`search:${cwd}`, async () => (await koloqJson(['search'], cwd))?.packages ?? []);
}

/** The published versions of `name`, highest first. */
export function indexVersions(name: string, cwd: string): Promise<string[]> {
  return cached(`info:${cwd}:${name}`, async () =>
    ((await koloqJson(['info', name], cwd))?.versions ?? []).map((v: { version: string }) => v.version));
}

export function gitRefs(url: string): Promise<{ tags: string[]; branches: string[] }> {
  return cached(`git:${url}`, async () => {
    const refs = await lsRemote(url, 15000);
    return typeof refs === 'string' ? { tags: [], branches: [] } : refs;
  });
}

/** Forgets every answer: for the tests, and after a publish. */
export function clearRemoteCache(): void {
  cache.clear();
}

/** The completion items of values typed in a string, replacing what is typed. */
export function stringItems(values: string[], typed: string, position: vscode.Position,
  kind: vscode.CompletionItemKind, first?: string): vscode.CompletionItem[] {
  const range = new vscode.Range(position.line, position.character - typed.length, position.line, position.character);
  return values.map((v, i) => {
    const item = new vscode.CompletionItem(v, kind);
    item.range = range;
    item.sortText = String(i).padStart(4, '0');
    if (i === 0 && first) {
      item.detail = first;
    }
    return item;
  });
}
