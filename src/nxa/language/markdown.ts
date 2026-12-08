// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { InstructionDefinition, operandLetters, operandNames, TypedOpcode, typedOpcodeMap } from './instructions';

/** The operand names of an NXA form (`add d, a, k` → d, a, k). */
export function formOperands(syntax: string): string[] {
  return syntax.split(/\s+/).slice(1).join(' ').split(',').map(s => s.trim().replace(/^\[\s*$/, '')).filter(Boolean);
}

function escape(text: string): string {
  return text.replace(/\|/g, '\\|');
}

/** An instruction's help: its forms, what each operand is, and the operations the assembler chooses from. */
export function createInstructionMarkdown(instruction: InstructionDefinition): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString(undefined, true);
  markdown.isTrusted = false;
  markdown.appendMarkdown(`**${instruction.name}** — ${instruction.group}\n\n`);
  markdown.appendCodeblock(instruction.syntaxes.join('\n'), 'nxa');
  if (instruction.note) {
    markdown.appendMarkdown(`\n${instruction.note[0].toUpperCase()}${instruction.note.substring(1)}.\n`);
  }
  const names = [...new Set(instruction.syntaxes.flatMap(formOperands))]
    .map(name => name.replace(/^\[,\s*|\]$/g, ''))
    .filter(name => operandNames[name]);
  if (names.length > 0) {
    markdown.appendMarkdown(`\n${names.map(n => `\`${n}\` ${operandNames[n]}`).join(' · ')}\n`);
  }
  markdown.appendMarkdown('\n| operation | form | operands | does |\n|---|---|---|---|\n');
  for (const name of instruction.typed) {
    const op = typedOpcodeMap.get(name);
    if (op) {
      markdown.appendMarkdown(`| \`${op.name}\` | ${op.form} | \`${op.operands || '—'}\` | ${escape(op.effect)} |\n`);
    }
  }
  markdown.appendMarkdown('\nThe assembler chooses the operation from the types of the slots.\n');
  return markdown;
}

/** A VM operation's help, by its typed name (the `; n: ADDI` comment of kqdis, the debugger's disassembly). */
export function createOpcodeMarkdown(op: TypedOpcode): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString(undefined, true);
  markdown.isTrusted = false;
  markdown.appendMarkdown(`**${op.name}** — opcode \`0x${op.opcode.toString(16).toUpperCase().padStart(2, '0')}\`, ${op.form} — ${op.group}\n\n`);
  markdown.appendMarkdown(`${op.effect || '—'}\n\n`);
  const letters = op.operands ? op.operands.split(/\s+/) : [];
  if (letters.length > 0) {
    markdown.appendMarkdown(`Operands: ${letters.map(l => `\`${l}\` ${operandLetters[l] ?? ''}`).join(', ')}\n\n`);
  }
  if (op.nxa.length > 0) {
    markdown.appendMarkdown('Written in NXA as:\n');
    markdown.appendCodeblock(op.nxa.join('\n'), 'nxa');
  } else {
    markdown.appendMarkdown('The assembler does not write it: the compiler or the linker does.\n');
  }
  return markdown;
}
