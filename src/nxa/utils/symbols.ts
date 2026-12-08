// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { commentStart, NamedRange, NAME, NxaModel, parseNxa, scopesAt, wordRangeAt } from './documentParser';

/** What a name of an NXA source stands for, and the lines it is a name in. */
export interface NxaSymbol {
  kind: 'label' | 'slot' | 'function' | 'global' | 'type' | 'extern';
  declaration: NamedRange;
  /** the lines where the name means this declaration: its function or block, else the file */
  from: number;
  to: number;
}

/**
 * The declaration the name `name` at `line` stands for: a label of the function, a
 * parameter or a local of the innermost scope that declares it, a function, a global, a
 * type, an extern.
 */
export function resolve(model: NxaModel, name: string, line: number, lastLine: number): NxaSymbol | undefined {
  const scopes = scopesAt(model, line);
  const fn = scopes[0];
  const label = fn?.labels.find(l => l.name === name);
  if (label) {
    return { kind: 'label', declaration: label, from: fn.range.start.line, to: fn.range.end.line };
  }
  for (const scope of [...scopes].reverse()) {
    const slot = scope.slots.find(s => s.name === name);
    if (slot) {
      return { kind: 'slot', declaration: slot, from: scope.range.start.line, to: scope.range.end.line };
    }
  }
  const whole = (kind: NxaSymbol['kind'], declaration: NamedRange | undefined) =>
    declaration ? { kind, declaration, from: 0, to: lastLine } : undefined;
  return whole('function', model.functions.find(f => f.name === name))
    ?? whole('global', model.globals.find(g => g.name === name))
    ?? whole('type', model.types.find(t => t.name === name))
    ?? whole('extern', model.externs.find(e => e.name === name));
}

/** The symbol of the name under `position` in `document`, and the name's range there. */
export function symbolAt(document: vscode.TextDocument, position: vscode.Position): { symbol: NxaSymbol; range: vscode.Range } | undefined {
  const range = wordRangeAt(document, position);
  if (!range || range.start.character >= commentStart(document.lineAt(position.line).text)) {
    return undefined;
  }
  const model = parseNxa(document);
  const word = document.getText(range);
  // `p.x`, `Class.method`: the part under the cursor's first segment, or the whole name
  const first = word.split('.')[0];
  const symbol = resolve(model, word, position.line, document.lineCount - 1) ?? resolve(model, first, position.line, document.lineCount - 1);
  if (!symbol) {
    return undefined;
  }
  const length = symbol.declaration.name.length;
  return { symbol, range: new vscode.Range(range.start, range.start.translate(0, length)) };
}

/**
 * Where the symbol is named: its declaration and every name of its lines that stands for
 * it (a name followed by `.x` included), outside comments and strings; a name a nearer
 * scope declares again is left out.
 */
export function occurrences(document: vscode.TextDocument, symbol: NxaSymbol): vscode.Range[] {
  const model = parseNxa(document);
  const name = symbol.declaration.name;
  const out: vscode.Range[] = [];
  const pattern = new RegExp(NAME, 'g');
  for (let line = symbol.from; line <= symbol.to; line++) {
    const text = document.lineAt(line).text;
    const end = commentStart(text);
    let m: RegExpExecArray | null;
    while ((m = pattern.exec(text)) !== null && m.index < end) {
      if (inString(text, m.index) || (m.index > 0 && /[A-Za-z0-9_$#.]/.test(text[m.index - 1]))) {
        continue;
      }
      if (m[0] !== name && m[0].split('.')[0] !== name) {
        continue;
      }
      const again = resolve(model, name, line, document.lineCount - 1);
      if (again && again.declaration.selectionRange.isEqual(symbol.declaration.selectionRange)) {
        out.push(new vscode.Range(line, m.index, line, m.index + name.length));
      }
    }
  }
  return out;
}

function inString(text: string, at: number): boolean {
  let quote = '';
  for (let i = 0; i < at; i++) {
    if (quote) {
      if (text[i] === '\\') {
        i++;
      } else if (text[i] === quote) {
        quote = '';
      }
    } else if (text[i] === '"' || text[i] === "'") {
      quote = text[i];
    }
  }
  return quote !== '';
}
