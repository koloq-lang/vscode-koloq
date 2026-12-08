// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Profile } from './model';

/**
 * The costs in the margin: a sampled profile's source lines shown at the end of
 * each line of the editors whose file the profile names -- its own time, with the natives and
 * collections it ran, and its inclusive time -- the hot lines highlighted and marked in the
 * overview ruler. The profile names a file by its path under its package's sources
 * (`frontend/lexer/lexer.kq`): an editor's file is the one whose path ends with it.
 */

export interface LineCost {
  selfNs: number;
  selfNatNs: number;
  inclNs: number;
  samples: number;
  /** the bytes the allocation samples on this line stand for */
  allocBytes: number;
}

/** A line is hot from this share of the profile's time (its own, natives included). */
const HOT_SHARE = 0.01;

/** A file of the profile: its package and its path (two packages may each have a `main.kq`). */
export function fileKey(f: { path: string; package?: string }): string {
  return (f.package ?? '') + '\u0000' + f.path;
}

/** The path part of a fileKey. */
function keyPath(key: string): string {
  return key.slice(key.indexOf('\u0000') + 1);
}

/** The profile's lines by file (fileKey), then by line number (1-based). */
export function lineCosts(p: Profile): Map<string, Map<number, LineCost>> {
  const out = new Map<string, Map<number, LineCost>>();
  const files = p.files ?? [];
  for (const r of p.lines ?? []) {
    const file = files[r[0]] ? fileKey(files[r[0]]) : undefined;
    if (!file) {
      continue;
    }
    let lines = out.get(file);
    if (!lines) {
      lines = new Map();
      out.set(file, lines);
    }
    const c = lines.get(r[1]) ?? { selfNs: 0, selfNatNs: 0, inclNs: 0, samples: 0, allocBytes: 0 };
    c.selfNs += r[2];
    c.selfNatNs += r[3];
    c.inclNs += r[4];
    c.samples += r[5];
    c.allocBytes += r[6] ?? 0;
    lines.set(r[1], c);
  }
  return out;
}

/** The profile's file that `fsPath` is: the longest of `files` its path ends with, at a separator. */
export function matchFile(fsPath: string, files: Iterable<string>): string | undefined {
  const p = fsPath.replace(/\\/g, '/');
  let best: string | undefined;
  for (const f of files) {
    if ((p === f || p.endsWith('/' + f)) && (best === undefined || f.length > best.length)) {
      best = f;
    }
  }
  return best;
}

/** `p` with its links resolved (/tmp and /private/tmp are one), as it is when it cannot be. */
function realPath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** The profile's files under their package's root, by absolute path: the exact match the suffix of a path cannot give. */
export function absoluteFiles(p: Profile): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of p.files ?? []) {
    const root = f.package ? p.source_roots?.[f.package] : undefined;
    if (root) {
      out.set(realPath(path.join(root, f.path)), fileKey(f));
    }
  }
  return out;
}

function ms(ns: number): string {
  return (ns / 1e6).toFixed(ns >= 1e8 ? 0 : 1);
}

export class ProfileMargin implements vscode.Disposable {
  private readonly cost = vscode.window.createTextEditorDecorationType({
    after: { color: new vscode.ThemeColor('editorCodeLens.foreground'), margin: '0 0 0 3em' },
  });
  private readonly hot = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: new vscode.ThemeColor('editor.rangeHighlightBackground'),
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.warningForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
  });
  private costs = new Map<string, Map<number, LineCost>>();
  private totalNs = 0;
  private source = '';
  /** Compare Profiles: the lines of the profile before, for each line's change */
  private before?: Map<string, Map<number, LineCost>>;
  /** the profile's files by their absolute path, where it knows each package's root */
  private absolute = new Map<string, string>();
  private readonly subscription: vscode.Disposable;
  /** Per document, the lines decorated last (for the tests and the status). */
  readonly decorated = new Map<string, number>();
  /** Per document, the texts shown last (the tests) */
  readonly texts = new Map<string, string[]>();

  constructor() {
    this.subscription = vscode.window.onDidChangeVisibleTextEditors(editors => editors.forEach(e => this.decorate(e)));
  }

  /** Shows the lines of `p` (the profile at `source`) in every editor, now and when one opens. */
  show(p: Profile, source: string, baseline?: Profile): void {
    this.costs = lineCosts(p);
    this.before = baseline ? lineCosts(baseline) : undefined;
    this.absolute = absoluteFiles(p);
    this.totalNs = (p.threads ?? []).reduce((s, t) => s + t.charged_ns, 0);
    this.source = source;
    void vscode.commands.executeCommand('setContext', 'koloq.profileMargin', this.costs.size > 0);
    vscode.window.visibleTextEditors.forEach(e => this.decorate(e));
  }

  clear(): void {
    this.costs = new Map();
    this.source = '';
    void vscode.commands.executeCommand('setContext', 'koloq.profileMargin', false);
    for (const e of vscode.window.visibleTextEditors) {
      e.setDecorations(this.cost, []);
      e.setDecorations(this.hot, []);
    }
    this.decorated.clear();
    this.texts.clear();
    this.before = undefined;
  }

  /** Without the package's root: the file whose path the document's ends with (the first of a name two packages share). */
  private bySuffix(fsPath: string): string | undefined {
    const keys = [...this.costs.keys()];
    const p = matchFile(fsPath, keys.map(keyPath));
    return p === undefined ? undefined : keys.find(k => keyPath(k) === p);
  }

  private decorate(editor: vscode.TextEditor): void {
    const doc = editor.document;
    if (doc.uri.scheme !== 'file') {
      return;
    }
    const file = this.absolute.get(realPath(doc.uri.fsPath)) ?? this.bySuffix(doc.uri.fsPath);
    const lines = file !== undefined ? this.costs.get(file) : undefined;
    const costs: vscode.DecorationOptions[] = [];
    const hot: vscode.Range[] = [];
    for (const [line, c] of lines ?? []) {
      if (line < 1 || line > doc.lineCount || c.inclNs <= 0) {
        continue;
      }
      const end = doc.lineAt(line - 1).range.end;
      const share = this.totalNs > 0 ? c.selfNatNs / this.totalNs : 0;
      const own = c.selfNatNs > c.selfNs ? `${ms(c.selfNs)} ms (+natives ${ms(c.selfNatNs - c.selfNs)})` : `${ms(c.selfNs)} ms`;
      let text = c.selfNatNs > 0 ? `self ${own} · incl ${ms(c.inclNs)} ms` : `incl ${ms(c.inclNs)} ms`;
      if (this.before && file !== undefined) {
        // its change since the profile before (its own time with its natives; 0 before when absent)
        const was = this.before.get(file)?.get(line)?.selfNatNs ?? 0;
        const delta = c.selfNatNs - was;
        text += ` · Δ ${delta >= 0 ? '+' : ''}${ms(delta)} ms`;
      }
      costs.push({
        range: new vscode.Range(end, end),
        renderOptions: { after: { contentText: text } },
        hoverMessage: new vscode.MarkdownString(
          `**koloq-prof** (${this.source})\n\n` +
          `- self: ${ms(c.selfNs)} ms, ${c.samples} samples\n` +
          `- self with the natives and collections it ran: ${ms(c.selfNatNs)} ms (${(share * 100).toFixed(2)} %)\n` +
          `- inclusive (all it called): ${ms(c.inclNs)} ms` +
          (c.allocBytes > 0 ? `\n- allocated (sampled): ${(c.allocBytes / 1024).toFixed(0)} KB` : '')),
      });
      if (share >= HOT_SHARE) {
        hot.push(new vscode.Range(line - 1, 0, line - 1, 0));
      }
    }
    editor.setDecorations(this.cost, costs);
    editor.setDecorations(this.hot, hot);
    this.decorated.set(doc.uri.fsPath, costs.length);
    this.texts.set(doc.uri.fsPath, costs.map(o => String(o.renderOptions?.after?.contentText ?? '')));
  }

  dispose(): void {
    this.subscription.dispose();
    this.cost.dispose();
    this.hot.dispose();
  }
}
