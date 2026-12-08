// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';

/**
 * The program arguments of `koloq run`, remembered per package and member in
 * the workspace state: `Koloq: Run Project with Arguments…` asks for them, Run and Debug
 * use them.
 */
let state: vscode.Memento | undefined;

export function initRunArgs(context: vscode.ExtensionContext): void {
  state = context.workspaceState;
}

function key(root: string, member: string | undefined): string {
  return `koloq.runArgs:${root}#${member ?? ''}`;
}

/** The arguments remembered for the program of `root` (and `member`), as typed. */
export function getRunArgsText(root: string, member?: string): string {
  return state?.get<string>(key(root, member)) ?? '';
}

export async function setRunArgsText(root: string, member: string | undefined, text: string): Promise<void> {
  await state?.update(key(root, member), text);
}

/** `text` split as a shell would: blanks separate, quotes group, a backslash escapes. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  let current = '';
  let quote: string | undefined;
  let has = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) {
        quote = undefined;
      } else if (c === '\\' && quote === '"' && i + 1 < text.length) {
        current += text[++i];
      } else {
        current += c;
      }
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (c === '\\' && i + 1 < text.length) {
      current += text[++i];
      has = true;
    } else if (/\s/.test(c)) {
      if (has || current) {
        out.push(current);
      }
      current = '';
      has = false;
    } else {
      current += c;
      has = true;
    }
  }
  if (has || current) {
    out.push(current);
  }
  return out;
}

/** The workspace member chosen in the status bar for `root`; undefined: the active file's. */
export function getSelectedMember(root: string): string | undefined {
  return state?.get<string>(`koloq.member:${root}`) || undefined;
}

export async function setSelectedMember(root: string, member: string | undefined): Promise<void> {
  await state?.update(`koloq.member:${root}`, member ?? '');
}
