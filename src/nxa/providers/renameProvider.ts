// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { isName } from '../utils/documentParser';
import { occurrences, symbolAt } from '../utils/symbols';

/**
 * Renames a label, a parameter or a local in its function or block; a function, a global or
 * a type in the file. An exported or external name is not renamed (other files name it).
 */
export class NxaRenameProvider implements vscode.RenameProvider {
  prepareRename(document: vscode.TextDocument, position: vscode.Position): vscode.Range {
    const found = symbolAt(document, position);
    if (!found) {
      throw new Error('There is no label, slot, function, global or type to rename here.');
    }
    if (found.symbol.kind === 'extern') {
      throw new Error(`'${found.symbol.declaration.name}' is declared in another file.`);
    }
    return found.range;
  }

  provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string): vscode.WorkspaceEdit | undefined {
    const found = symbolAt(document, position);
    if (!found || found.symbol.kind === 'extern') {
      return undefined;
    }
    if (!isName(newName) || /^r\d+$/.test(newName)) {
      throw new Error(`'${newName}' is not a name of NXA.`);
    }
    const edit = new vscode.WorkspaceEdit();
    for (const range of occurrences(document, found.symbol)) {
      edit.replace(document.uri, range, newName);
    }
    return edit;
  }
}
