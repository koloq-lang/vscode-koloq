// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { instructionMap } from '../language/instructions';
import { parseNxa } from '../utils/documentParser';

/**
 * The checks of NXA while it is written (the assembler's own come with a build): an unknown
 * mnemonic, a wrong number of operands, a label defined twice in one function, a label or
 * an instruction outside a `.fn` (KQA-E112).
 */
export class NxaDiagnosticsProvider {
  private readonly collection = vscode.languages.createDiagnosticCollection('nxa');

  update(document: vscode.TextDocument): void {
    if (document.languageId !== 'nxa') {
      return;
    }
    const model = parseNxa(document);
    const diagnostics: vscode.Diagnostic[] = [];
    const warn = (range: vscode.Range, message: string, code?: string) => {
      const d = new vscode.Diagnostic(range, message, vscode.DiagnosticSeverity.Warning);
      d.source = 'nxa';
      if (code) {
        d.code = code;
      }
      diagnostics.push(d);
    };

    for (const fn of model.functions) {
      const seen = new Map<string, vscode.Range[]>();
      for (const label of fn.labels) {
        seen.set(label.name, [...(seen.get(label.name) ?? []), label.selectionRange]);
      }
      for (const [name, ranges] of seen) {
        if (ranges.length > 1) {
          ranges.forEach(r => warn(r, `The label '${name}' is defined ${ranges.length} times in ${fn.name}.`));
        }
      }
    }
    for (const instruction of model.instructions) {
      const definition = instructionMap.get(instruction.mnemonic);
      if (!definition) {
        warn(instruction.mnemonicRange, `Unknown instruction '${instruction.mnemonic}'.`, 'KQA-E200');
      } else if (!definition.variadic && !definition.operandCounts.includes(instruction.operands.length)) {
        warn(instruction.mnemonicRange, `${definition.name} takes ${definition.operandCounts.join(' or ')} operand(s), not ${instruction.operands.length}: ${definition.syntaxes.join(' · ')}.`);
      }
    }
    for (const m of model.misplaced) {
      warn(m.range, `${m.what === 'label' ? 'A label' : 'An instruction'} must be inside a .fn … .end.`, 'KQA-E112');
    }
    this.collection.set(document.uri, diagnostics);
  }

  dispose(): void {
    this.collection.dispose();
  }
}
