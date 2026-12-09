// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { kqaSettings } from '../settings';
import { instructionMap } from '../language/instructions';
import { commentStart, NAME, splitOperands } from '../utils/documentParser';

/**
 * Formatting of KQA, as `kqdis` lays a source out: the header and the section directives at
 * the margin; a section's entries and `.fn` one step in; a function's `.local`, `.frame`,
 * `.text` and `.end` at its `.fn`, its locals and body one step further, its labels one
 * step back from the body; a `.block` at the body's indent, its own body one step in. An
 * instruction is `mnemonic op, op`; a comment after it keeps its column when the code fits
 * before it (kqdis's `; n: OPCODE`).
 */
export class KqaFormattingProvider implements vscode.DocumentFormattingEditProvider {
  provideDocumentFormattingEdits(document: vscode.TextDocument, options: vscode.FormattingOptions): vscode.TextEdit[] {
    const config = kqaSettings('format', document.uri);
    const step = ' '.repeat(config.get<number>('indentSize', options.tabSize || 4));
    const normalizeCase = config.get<boolean>('normalizeInstructionCase', true);
    const alignOperands = config.get<boolean>('alignOperands', false);
    const maxBlankLines = config.get<number>('keepConsecutiveBlankLines', 1);

    const lines: string[] = [];
    const instructionLines: number[] = [];
    // the depth of the directives of the scope open (a .fn, a .block), -1 outside one
    const scopes: number[] = [];
    let inSection = false;
    let phase: 'header' | 'local' | 'text' = 'header';
    let blanks = 0;

    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      const cut = commentStart(text);
      const code = text.substring(0, cut).trim();
      const comment = text.substring(cut).trimEnd();
      if (!code && !comment) {
        blanks++;
        if (blanks <= maxBlankLines) {
          lines.push('');
        }
        continue;
      }
      blanks = 0;
      const word = code.split(/\s/)[0];
      const scope = scopes[scopes.length - 1];
      const body = scope === undefined ? 1 : scope + 1;
      let depth: number;
      let formatted = code;

      if (word === '.fn') {
        scopes.length = 0;
        scopes.push(1);
        phase = 'header';
        depth = 1;
      } else if (word === '.block' && scope !== undefined) {
        scopes.push(body);
        phase = 'header';
        depth = body;
      } else if (word === '.end' && scope !== undefined) {
        depth = scope;
        scopes.pop();
        phase = 'text';
      } else if ((word === '.local' || word === '.frame' || word === '.text') && scope !== undefined) {
        phase = word === '.local' ? 'local' : word === '.text' ? 'text' : phase;
        depth = scope;
      } else if (/^\.(export|extern|type|data|bss|text)$/.test(word)) {
        scopes.length = 0;
        inSection = word === '.type' || word === '.data' || word === '.bss';
        depth = 0;
      } else if (!code) {
        // a comment alone: at the indent of what it is in
        depth = scope === undefined ? (inSection ? 1 : 0) : phase === 'header' ? scope : body;
      } else if (scope !== undefined && phase === 'text' && new RegExp(`^${NAME}\\s*:$`).test(code)) {
        depth = body - 1;
        formatted = code.replace(/\s*:$/, ':');
      } else if (scope !== undefined && phase === 'text') {
        depth = body;
        formatted = formatInstruction(code, normalizeCase);
        instructionLines.push(lines.length);
      } else if (scope !== undefined) {
        depth = body;
        formatted = code.replace(/\s*:\s*/, ' : ');
      } else {
        depth = inSection ? 1 : 0;
        formatted = inSection ? code.replace(/^(\S+)\s*:\s*/, '$1 : ') : code;
      }

      let out = step.repeat(depth) + formatted;
      if (comment) {
        const column = text.length - text.substring(cut).length;
        out = !code ? step.repeat(depth) + comment : out.length < column ? out.padEnd(column) + comment : `${out} ${comment}`;
      }
      lines.push(out);
    }
    while (lines.length > 0 && lines[lines.length - 1] === '') {
      lines.pop();
    }
    if (alignOperands) {
      align(lines, instructionLines);
    }

    const result = lines.join('\n') + '\n';
    const whole = new vscode.Range(0, 0, document.lineCount, 0);
    return result === document.getText() ? [] : [vscode.TextEdit.replace(whole, result)];
  }
}

/** `mnemonic op, op`, the mnemonic in lower case when it is one of KQA. */
function formatInstruction(code: string, normalizeCase: boolean): string {
  const m = code.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(.*)$/);
  if (!m) {
    return code;
  }
  const mnemonic = normalizeCase && instructionMap.has(m[1].toLowerCase()) ? m[1].toLowerCase() : m[1];
  if (!m[2]) {
    return mnemonic;
  }
  // `try h, f | h2`: its handlers keep their `|`
  const separators = [...m[2].matchAll(/[,|]/g)].filter(s => depthAt(m[2], s.index!) === 0).map(s => s[0]);
  const operands = splitOperands(m[2], 0, 0).map(o => o.text.replace(/\s+/g, ' '));
  let out = `${mnemonic} ${operands[0] ?? ''}`;
  for (let i = 1; i < operands.length; i++) {
    out += separators[i - 1] === '|' ? ` | ${operands[i]}` : `, ${operands[i]}`;
  }
  return out;
}

/** The depth of brackets and parentheses, outside strings, before `at`. */
function depthAt(text: string, at: number): number {
  let depth = 0;
  let quote = '';
  for (let i = 0; i < at; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') {
        i++;
      } else if (c === quote) {
        quote = '';
      }
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if ('[(<'.includes(c)) {
      depth++;
    } else if (']):>'.includes(c) && c !== ':' && depth > 0) {
      depth--;
    }
  }
  return quote ? 1 : depth;
}

/** The operands of consecutive instructions aligned, after the longest mnemonic. */
function align(lines: string[], instructionLines: number[]): void {
  const groups: number[][] = [];
  for (const index of instructionLines) {
    const last = groups[groups.length - 1];
    if (last && last[last.length - 1] === index - 1) {
      last.push(index);
    } else {
      groups.push([index]);
    }
  }
  for (const group of groups.filter(g => g.length > 1)) {
    const width = Math.max(...group.map(i => lines[i].match(/^\s*\S+/)![0].length));
    for (const i of group) {
      lines[i] = lines[i].replace(/^(\s*\S+) (?=\S)/, (_, head: string) => head.padEnd(width) + ' ');
    }
  }
}
