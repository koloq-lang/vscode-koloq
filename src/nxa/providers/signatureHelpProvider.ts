// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { instructionMap } from '../language/instructions';
import { createInstructionMarkdown, formOperands } from '../language/markdown';
import { instructionAt, parseNxa } from '../utils/documentParser';

/** The forms of the instruction being written, the operand at the cursor highlighted. */
export class NxaSignatureHelpProvider implements vscode.SignatureHelpProvider {
  provideSignatureHelp(document: vscode.TextDocument, position: vscode.Position): vscode.SignatureHelp | undefined {
    const instruction = instructionAt(parseNxa(document), position.line);
    const definition = instruction && instructionMap.get(instruction.mnemonic);
    if (!instruction || !definition || position.character <= instruction.mnemonicRange.end.character) {
      return undefined;
    }
    const before = document.lineAt(position).text.substring(instruction.mnemonicRange.end.character, position.character);
    const active = (before.match(/[,|]/g) ?? []).length;
    const help = new vscode.SignatureHelp();
    help.signatures = definition.syntaxes.map(syntax => {
      const info = new vscode.SignatureInformation(syntax, createInstructionMarkdown(definition));
      info.parameters = formOperands(syntax).map(name => new vscode.ParameterInformation(name));
      return info;
    });
    const fits = help.signatures.findIndex(s => s.parameters.length > active);
    help.activeSignature = Math.max(0, fits);
    help.activeParameter = active;
    return help;
  }
}
