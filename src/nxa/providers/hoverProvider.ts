// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { directives, typeKeywords } from '../language/constants';
import { instructionMap, typedOpcodeMap } from '../language/instructions';
import { createInstructionMarkdown, createOpcodeMarkdown } from '../language/markdown';
import { commentStart, instructionAt, NAME, parseNxa, scopesAt, SLOT_REGISTER, slotsAt } from '../utils/documentParser';

/**
 * Hover in NXA (and in a `.kqa` listing): a mnemonic, its forms and the operations it is
 * written as; a typed operation (`ADDI`, in kqdis's `; n: ADDI`), what it does; a parameter or
 * a local, its type; `r<k>`, a slot by its index; a label, a function, a global, a directive.
 */
export class NxaHoverProvider implements vscode.HoverProvider {
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const range = document.getWordRangeAtPosition(position, new RegExp(`\\.[a-z]+|${NAME}`));
    if (!range) {
      return undefined;
    }
    const word = document.getText(range);
    const model = parseNxa(document);
    const instruction = instructionAt(model, position.line);

    if (instruction?.typed?.range.contains(position)) {
      const op = typedOpcodeMap.get(instruction.typed.name);
      if (op) {
        const markdown = createOpcodeMarkdown(op);
        markdown.appendMarkdown(`\nWord ${instruction.typed.word} of the TEXT section.\n`);
        return new vscode.Hover(markdown, instruction.typed.range);
      }
    }
    if (range.start.character >= commentStart(document.lineAt(position.line).text)) {
      return undefined;
    }
    if (instruction && instruction.mnemonicRange.contains(position)) {
      const definition = instructionMap.get(instruction.mnemonic);
      return definition ? new vscode.Hover(createInstructionMarkdown(definition), range) : undefined;
    }
    if (directives[word]) {
      return new vscode.Hover(new vscode.MarkdownString(`\`${word}\`: ${directives[word]}`), range);
    }
    if (/^[A-Z][A-Z0-9_]*$/.test(word) && typedOpcodeMap.has(word)) {
      return new vscode.Hover(createOpcodeMarkdown(typedOpcodeMap.get(word)!), range);
    }
    if (SLOT_REGISTER.test(word)) {
      return new vscode.Hover(new vscode.MarkdownString(`\`${word}\`: slot ${word.substring(1)} of the frame, by its index`), range);
    }
    const slot = [...slotsAt(model, position.line)].reverse().find(s => s.name === word);
    if (slot) {
      const at = slot.at ? `, at ${slot.at}` : '';
      return new vscode.Hover(new vscode.MarkdownString(`${slot.kind} \`${slot.name} : ${slot.type}\`${at}`), range);
    }
    const scopes = scopesAt(model, position.line);
    const label = scopes[0]?.labels.find(l => l.name === word);
    if (label) {
      return new vscode.Hover(new vscode.MarkdownString(`label of \`${scopes[0].name}\`, line ${label.selectionRange.start.line + 1}`), range);
    }
    const fn = model.functions.find(f => f.name === word || f.name.split('@')[0] === word);
    if (fn) {
      const markdown = new vscode.MarkdownString();
      markdown.appendCodeblock(`.fn ${fn.name}${fn.signature}`, 'nxa');
      return new vscode.Hover(markdown, range);
    }
    const global = model.globals.find(g => g.name === word);
    if (global) {
      return new vscode.Hover(new vscode.MarkdownString(`global (\`.${global.section}\`) \`${global.name} : ${global.type}\``), range);
    }
    const type = model.types.find(t => t.name === word);
    if (type) {
      const markdown = new vscode.MarkdownString();
      markdown.appendCodeblock(type.external ? `.extern ${type.name} type ${type.spec}`.trimEnd() : `${type.name} : ${type.spec}`, 'nxa');
      return new vscode.Hover(markdown, range);
    }
    const ext = model.externs.find(e => e.name === word);
    if (ext) {
      return new vscode.Hover(new vscode.MarkdownString(`\`.extern${ext.native ? ' native' : ''} ${ext.name} ${ext.kind}\``), range);
    }
    if (word === 'fnobj') {
      return new vscode.Hover(new vscode.MarkdownString('**fnobj(T, …) -> R**: a function value of the language, held by a field, an element or an arm, stored as `__nx_funcobj` (the NXA guide, 5.10)'), range);
    }
    if (typeKeywords.includes(word)) {
      return new vscode.Hover(new vscode.MarkdownString(`**${word}**: an NXA type`), range);
    }
    return undefined;
  }
}
