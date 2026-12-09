// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { occurrences, symbolAt } from '../utils/symbols';

/** The names of a declaration, in its function or block for a label or a slot name, else in the file. */
export class KqaReferenceProvider implements vscode.ReferenceProvider {
  provideReferences(document: vscode.TextDocument, position: vscode.Position, context: vscode.ReferenceContext): vscode.Location[] {
    const found = symbolAt(document, position);
    if (!found) {
      return [];
    }
    return occurrences(document, found.symbol)
      .filter(r => context.includeDeclaration || !r.isEqual(found.symbol.declaration.selectionRange))
      .map(r => new vscode.Location(document.uri, r));
  }
}
