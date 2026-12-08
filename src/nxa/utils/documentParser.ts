// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';

/**
 * The structure of an NXA source (the NXA guide, appendix C): the header (`.export`,
 * `.extern`), the sections `.type`, `.data`, `.bss`, and in `.text` the functions —
 * `.fn name(p : T, …) [-> T]`, `.local` (one `name : type [at r<k>]` per line), `.frame N`,
 * `.text`, the body (labels, instructions, nested `.block name` with their own `.local`
 * and `.text`), `.end`. A `.fn` line may end with `handles Type.signal, …`, the signals the
 * function receives. An `.extern T type …` line declares a type of another unit (a type, not
 * a symbol); `.package <name> <version>` names the package of the compatibility section. A
 * label is local to its function; a slot name is a parameter or a local of the function or
 * of a block around the line. `kqdis` writes the same text, with a
 * `; <word>: <OPCODE>` comment after each instruction.
 */

/** A name with its place: a declaration's name, a label, a global. */
export interface NamedRange {
  name: string;
  /** the name itself */
  selectionRange: vscode.Range;
  /** the whole declaration (a label with its colon, a function from `.fn` to `.end`) */
  range: vscode.Range;
}

/** A parameter or a local of a function or a block. */
export interface NxaSlotName extends NamedRange {
  type: string;
  kind: 'parameter' | 'local';
  /** `at r<k>`: the slot it is placed at */
  at?: string;
}

/** A function or a block, and what it declares. */
export interface NxaScope extends NamedRange {
  kind: 'function' | 'block';
  /** a function's text after its name: `(a : int32) -> int32` (its `handles` clause too) */
  signature: string;
  /** a function's `handles` clause: the signals it receives, `Type.signal` */
  handles?: string[];
  slots: NxaSlotName[];
  /** a function's `.frame N` */
  frame?: number;
  /** the labels of a function (a block's are its function's) */
  labels: NamedRange[];
  blocks: NxaScope[];
  /** the lines of its body: after its `.text` to its `.end` */
  bodyStart: number;
  bodyEnd: number;
}

/** An instruction of a body. */
export interface NxaInstruction {
  line: number;
  mnemonic: string;
  mnemonicRange: vscode.Range;
  operands: { text: string; range: vscode.Range }[];
  /** the `; <word>: <OPCODE>` comment kqdis writes after it */
  typed?: { word: number; name: string; range: vscode.Range };
}

/** A line outside a function where the grammar has no place for an instruction or a label. */
export interface NxaMisplaced {
  line: number;
  range: vscode.Range;
  what: 'label' | 'instruction';
}

export interface NxaModel {
  functions: NxaScope[];
  globals: (NamedRange & { type: string; section: 'data' | 'bss' })[];
  /** the types of `.type`, and those of another unit (`.extern T type [kind]`, `external`: `spec` is the line after `type`) */
  types: (NamedRange & { spec: string; external?: boolean })[];
  /** the external symbols: functions, data and labels of another unit */
  externs: (NamedRange & { kind: string; native: boolean })[];
  /** `.package <name> <version>` */
  package?: { name: string; version: string; line: number };
  exports: NamedRange[];
  instructions: NxaInstruction[];
  misplaced: NxaMisplaced[];
}

/**
 * A name of NXA: letters, digits, `_`, `$`, `#` (`total#28`) and inner dots (`Type.method`), or
 * any text between backquotes (`` `Box<int32>` ``, the NXA guide 2.5).
 */
export const NAME = '(?:[A-Za-z_$][A-Za-z0-9_$#]*(?:\\.[A-Za-z0-9_$#]+)*|`[^`\\n]+`)';
const nameAt = new RegExp(`^${NAME}`);
export const SLOT_REGISTER = /^r(?:0|[1-9][0-9]{0,2})$/;

/** The index where the comment of `line` starts (`;` outside a string or a char), or its length. */
export function commentStart(line: string): number {
  let quote = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\' && quote !== '`') {
        i++;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c;
    } else if (c === ';') {
      return i;
    }
  }
  return line.length;
}

export function stripComment(line: string): string {
  return line.substring(0, commentStart(line));
}

/** The operands of `text` (after the mnemonic, from `offset` on its line): split at `,` and `|` outside strings, brackets and parentheses. */
export function splitOperands(text: string, offset: number, line: number): { text: string; range: vscode.Range }[] {
  const out: { text: string; range: vscode.Range }[] = [];
  let depth = 0;
  let quote = '';
  let start = 0;
  const push = (end: number) => {
    const raw = text.substring(start, end);
    const lead = raw.length - raw.trimStart().length;
    const value = raw.trim();
    if (value) {
      out.push({ text: value, range: new vscode.Range(line, offset + start + lead, line, offset + start + lead + value.length) });
    }
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote !== '`') {
        i++;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c;
    } else if (c === '[' || c === '(' || c === '<') {
      depth++;
    } else if ((c === ']' || c === ')' || c === '>') && depth > 0) {
      depth--;
    } else if ((c === ',' || c === '|') && depth === 0) {
      push(i);
      start = i + 1;
    }
  }
  push(text.length);
  return out;
}

function named(line: number, text: string, name: string, from = 0): NamedRange {
  const at = text.indexOf(name, from);
  const range = new vscode.Range(line, at, line, at + name.length);
  return { name, selectionRange: range, range };
}

const parsed = new WeakMap<vscode.TextDocument, { version: number; model: NxaModel }>();

/** The structure of `document`, kept for its version (a listing of kqdis can be long). */
export function parseNxa(document: vscode.TextDocument): NxaModel {
  const cached = parsed.get(document);
  if (cached && cached.version === document.version) {
    return cached.model;
  }
  const model = parseText(document);
  parsed.set(document, { version: document.version, model });
  return model;
}

function parseText(document: vscode.TextDocument): NxaModel {
  const model: NxaModel = { functions: [], globals: [], types: [], externs: [], exports: [], instructions: [], misplaced: [] };
  type Phase = 'header' | 'local' | 'text';
  let section: 'none' | 'type' | 'data' | 'bss' | 'text' = 'none';
  // the scopes open at the line: a function, then its blocks
  const stack: { scope: NxaScope; phase: Phase }[] = [];
  // in `.type`, the braces of a type left open: its members on the next lines
  let typeDepth = 0;

  for (let line = 0; line < document.lineCount; line++) {
    const full = document.lineAt(line).text;
    const text = stripComment(full);
    const trimmed = text.trim();
    if (!trimmed) {
      continue;
    }
    const indent = text.length - text.trimStart().length;
    const word = trimmed.split(/\s/)[0];
    const top = stack[stack.length - 1];

    if (word === '.fn') {
      const m = trimmed.match(new RegExp(`^\\.fn\\s+(${NAME}(?:@${NAME})?)\\s*(.*)$`));
      if (m) {
        const name = named(line, text, m[1], indent + 3);
        const fn: NxaScope = {
          ...name, kind: 'function', signature: m[2], slots: [], labels: [], blocks: [], bodyStart: line + 1, bodyEnd: line,
        };
        // `handles Type.signal, …` after the parameters and the result
        const handles = m[2].match(/^(.*?[)\s])handles\s+(.+)$/);
        if (handles) {
          fn.handles = handles[2].split(',').map(h => h.trim()).filter(h => h);
        }
        for (const p of (handles ? handles[1] : m[2]).replace(/->.*$/, '').replace(/^\(|\)\s*$/g, '').split(',')) {
          const pm = p.match(new RegExp(`^\\s*(${NAME})\\s*:\\s*(.+?)\\s*$`));
          if (pm) {
            const at = text.indexOf(pm[1], name.selectionRange.end.character);
            const r = new vscode.Range(line, at, line, at + pm[1].length);
            fn.slots.push({ name: pm[1], type: pm[2], kind: 'parameter', selectionRange: r, range: r });
          }
        }
        model.functions.push(fn);
        stack.length = 0;
        stack.push({ scope: fn, phase: 'header' });
      }
      continue;
    }
    if (word === '.block' && top) {
      const m = trimmed.match(new RegExp(`^\\.block\\s+(${NAME})`));
      const name = m ? named(line, text, m[1], indent + 6) : named(line, text, '.block', indent);
      const block: NxaScope = {
        ...name, kind: 'block', signature: '', slots: [], labels: stack[0].scope.labels, blocks: [], bodyStart: line + 1, bodyEnd: line,
      };
      top.scope.blocks.push(block);
      stack.push({ scope: block, phase: 'header' });
      continue;
    }
    if (word === '.end' && top) {
      top.scope.bodyEnd = line - 1;
      top.scope.range = new vscode.Range(top.scope.range.start, new vscode.Position(line, full.length));
      stack.pop();
      continue;
    }
    if (word === '.local' && top) {
      top.phase = 'local';
      continue;
    }
    if (word === '.frame' && top) {
      const n = parseInt(trimmed.split(/\s+/)[1] ?? '', 10);
      if (!isNaN(n)) {
        top.scope.frame = n;
      }
      continue;
    }
    if (word === '.text') {
      if (top) {
        top.phase = 'text';
        top.scope.bodyStart = line + 1;
      } else {
        section = 'text';
      }
      continue;
    }
    if (word === '.data' || word === '.bss' || word === '.type') {
      section = word === '.data' ? 'data' : word === '.bss' ? 'bss' : 'type';
      stack.length = 0;
      continue;
    }
    if (word === '.package') {
      const m = trimmed.match(/^\.package\s+(\S+)(?:\s+(\S+))?/);
      if (m) {
        model.package = { name: m[1], version: m[2] ?? '', line };
      }
      continue;
    }
    if (word === '.export' || word === '.extern') {
      const m = trimmed.match(new RegExp(`^\\.(export|extern)\\s+(?:(required|native)\\s+)?(${NAME})(?:@${NAME})?\\s*(\\S*)\\s*(.*)$`));
      if (m) {
        const name = named(line, text, m[3], indent + m[1].length + 1);
        if (m[1] === 'export') {
          model.exports.push(name);
        } else if (m[4] === 'type') {
          // a type of another unit, its kind or an alias written in place: a type, not a symbol
          name.range = new vscode.Range(line, indent, line, indent + trimmed.length);
          model.types.push({ ...name, spec: m[5], external: true });
        } else {
          model.externs.push({ ...name, kind: m[4], native: m[2] === 'native' });
        }
      }
      continue;
    }

    if (top && top.phase === 'local') {
      const m = trimmed.match(new RegExp(`^(${NAME})\\s*:\\s*(.+?)(?:\\s+at\\s+(r\\d+))?$`));
      if (m) {
        const name = named(line, text, m[1], indent);
        top.scope.slots.push({ ...name, type: m[2], kind: 'local', at: m[3] });
      }
      continue;
    }
    if (top && top.phase === 'text') {
      const label = trimmed.match(new RegExp(`^(${NAME})\\s*:$`));
      if (label) {
        const name = named(line, text, label[1], indent);
        name.range = new vscode.Range(line, indent, line, indent + trimmed.length);
        stack[0].scope.labels.push(name);
        continue;
      }
      const m = trimmed.match(/^([A-Za-z_][A-Za-z0-9_]*)\b\s*(.*)$/);
      if (m) {
        const mnemonicRange = new vscode.Range(line, indent, line, indent + m[1].length);
        const restAt = indent + trimmed.indexOf(m[2], m[1].length);
        const instruction: NxaInstruction = {
          line, mnemonic: m[1], mnemonicRange, operands: m[2] ? splitOperands(m[2], restAt, line) : [],
        };
        const comment = full.substring(commentStart(full));
        const typed = comment.match(/^;\s*(\d+):\s*([A-Z][A-Z0-9_]*)\s*$/);
        if (typed) {
          const at = commentStart(full) + comment.indexOf(typed[2]);
          instruction.typed = { word: parseInt(typed[1], 10), name: typed[2], range: new vscode.Range(line, at, line, at + typed[2].length) };
        }
        model.instructions.push(instruction);
      }
      continue;
    }
    if (section === 'data' || section === 'bss') {
      const m = trimmed.match(new RegExp(`^(${NAME})\\s*:\\s*(.+)$`));
      if (m) {
        model.globals.push({ ...named(line, text, m[1], indent), type: m[2].trim(), section });
      }
      continue;
    }
    if (section === 'type') {
      const m = typeDepth === 0 ? trimmed.match(new RegExp(`^(?:forward\\s+)?(${NAME})\\s*:\\s*(.+)$`)) : null;
      if (m) {
        model.types.push({ ...named(line, text, m[1], indent), spec: m[2].trim() });
      }
      typeDepth = Math.max(0, typeDepth + braceBalance(text));
      continue;
    }
    // In `.text`, outside any function: a label or an instruction has no place (KQA-E112).
    if (section === 'text') {
      const range = new vscode.Range(line, indent, line, indent + trimmed.length);
      model.misplaced.push({ line, range, what: new RegExp(`^${NAME}\\s*:$`).test(trimmed) ? 'label' : 'instruction' });
    }
  }
  return model;
}

/** The `{` minus the `}` of `text`, outside strings, chars and backquoted names. */
function braceBalance(text: string): number {
  let n = 0;
  let quote = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\' && quote !== '`') {
        i++;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c;
    } else if (c === '{') {
      n++;
    } else if (c === '}') {
      n--;
    }
  }
  return n;
}

/** The innermost function or block whose lines hold `line`, and those around it, outermost first. */
export function scopesAt(model: NxaModel, line: number): NxaScope[] {
  const out: NxaScope[] = [];
  let candidates = model.functions;
  for (;;) {
    const inner = candidates.find(s => s.range.start.line <= line && line <= s.range.end.line);
    if (!inner) {
      return out;
    }
    out.push(inner);
    candidates = inner.blocks;
  }
}

/** The parameters and locals visible at `line`: those of its function and of the blocks around it, the innermost last. */
export function slotsAt(model: NxaModel, line: number): NxaSlotName[] {
  return scopesAt(model, line).flatMap(s => s.slots);
}

/** The instruction of `line`, if it has one. */
export function instructionAt(model: NxaModel, line: number): NxaInstruction | undefined {
  return model.instructions.find(i => i.line === line);
}

/** The NXA name under `position`. */
export function wordRangeAt(document: vscode.TextDocument, position: vscode.Position): vscode.Range | undefined {
  return document.getWordRangeAtPosition(position, new RegExp(NAME));
}

/** Whether `name` is a name of NXA, not a keyword. */
export function isName(name: string): boolean {
  const m = name.match(nameAt);
  return !!m && m[0] === name;
}
