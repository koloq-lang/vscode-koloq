// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { directives, primitives } from '../language/constants';
import { instructionMap, instructions, takesLabel } from '../language/instructions';
import { createInstructionMarkdown } from '../language/markdown';
import { instructionAt, parseNxa, scopesAt, slotsAt } from '../utils/documentParser';

/**
 * Completion in NXA: the mnemonics at the start of a body's line; after a mnemonic, the
 * parameters and locals in scope, the temporaries `r<k>`, the labels of the function for a
 * jump or `try`, the functions and globals; after `.`, the directives; after `:` or `(`,
 * the types.
 */
export class NxaCompletionProvider implements vscode.CompletionItemProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    const before = document.lineAt(position).text.substring(0, position.character);
    const items: vscode.CompletionItem[] = [];
    const model = parseNxa(document);

    if (/^\s*\.[a-z]*$/.test(before)) {
      for (const [directive, what] of Object.entries(directives)) {
        const item = new vscode.CompletionItem(directive, vscode.CompletionItemKind.Keyword);
        item.detail = what;
        item.range = document.getWordRangeAtPosition(position, /\.[a-z]*/);
        items.push(item);
      }
      return items;
    }
    const types = () => [...primitives, ...model.types.map(t => t.name)]
      .map(type => new vscode.CompletionItem(type, vscode.CompletionItemKind.TypeParameter));
    if (/:\s*[A-Za-z0-9_]*$/.test(before)) {
      // a declaration's type: a parameter, a local, a global, a return type
      return types();
    }

    const scopes = scopesAt(model, position.line);
    const inBody = scopes.length > 0 && position.line >= scopes[scopes.length - 1].bodyStart;
    if (inBody && /^\s*[A-Za-z_]*$/.test(before)) {
      for (const instruction of instructions) {
        const item = new vscode.CompletionItem(instruction.name, vscode.CompletionItemKind.Keyword);
        item.detail = instruction.syntaxes.join(' · ');
        item.documentation = createInstructionMarkdown(instruction);
        const operands = instruction.syntaxes[0].split(/\s+/).slice(1).join(' ').split(',').map(s => s.trim()).filter(s => s && !s.startsWith('['));
        item.insertText = operands.length > 0 && !instruction.variadic
          ? new vscode.SnippetString(`${instruction.name} ${operands.map((o, i) => `\${${i + 1}:${o}}`).join(', ')}`)
          : instruction.name;
        items.push(item);
      }
      return items;
    }

    const instruction = instructionAt(model, position.line);
    if (!instruction || position.character <= instruction.mnemonicRange.end.character) {
      return items;
    }
    if (/\(\s*[A-Za-z0-9_]*$/.test(before)) {
      // the modifier `(T)` of an operand
      return types();
    }
    if (takesLabel(instruction.mnemonic) && scopes.length > 0) {
      for (const label of scopes[0].labels) {
        const item = new vscode.CompletionItem(label.name, vscode.CompletionItemKind.Reference);
        item.detail = `label of ${scopes[0].name}`;
        items.push(item);
      }
    }
    for (const slot of slotsAt(model, position.line)) {
      const item = new vscode.CompletionItem(slot.name, vscode.CompletionItemKind.Variable);
      item.detail = `${slot.kind} : ${slot.type}`;
      items.push(item);
    }
    const frame = scopes[0]?.frame;
    for (let k = 0; k < Math.max(frame ?? 0, 8); k++) {
      const item = new vscode.CompletionItem(`r${k}`, vscode.CompletionItemKind.Variable);
      item.detail = 'slot by its index';
      item.sortText = `~r${String(k).padStart(3, '0')}`;
      items.push(item);
    }
    if (instructionMap.has(instruction.mnemonic) && /^call|^mov$|^actor_/.test(instruction.mnemonic)) {
      for (const fn of model.functions) {
        const item = new vscode.CompletionItem(fn.name, vscode.CompletionItemKind.Function);
        item.detail = `.fn ${fn.name}${fn.signature}`;
        items.push(item);
      }
      for (const ext of model.externs) {
        const item = new vscode.CompletionItem(ext.name, vscode.CompletionItemKind.Function);
        item.detail = `.extern${ext.native ? ' native' : ''} ${ext.name} ${ext.kind}`;
        items.push(item);
      }
    }
    for (const global of model.globals) {
      const item = new vscode.CompletionItem(global.name, vscode.CompletionItemKind.Field);
      item.detail = `.${global.section} ${global.name} : ${global.type}`;
      items.push(item);
    }
    for (const word of ['true', 'false', 'null']) {
      items.push(new vscode.CompletionItem(word, vscode.CompletionItemKind.Constant));
    }
    return items;
  }
}
