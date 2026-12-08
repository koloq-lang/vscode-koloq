// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { symbolAt } from '../utils/symbols';

/** Go to the declaration of a label, a parameter or a local, a function, a global, a type, an extern. */
export class NxaDefinitionProvider implements vscode.DefinitionProvider {
  provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.Definition | undefined {
    const found = symbolAt(document, position);
    return found ? new vscode.Location(document.uri, found.symbol.declaration.selectionRange) : undefined;
  }
}
