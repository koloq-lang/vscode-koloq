// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { KqaScope, parseKqa } from '../utils/documentParser';

/** The outline: the types, the globals, the functions with their parameters, locals, blocks and labels. */
export class KqaDocumentSymbolProvider implements vscode.DocumentSymbolProvider {
  provideDocumentSymbols(document: vscode.TextDocument): vscode.DocumentSymbol[] {
    const model = parseKqa(document);
    const symbols: vscode.DocumentSymbol[] = [];
    for (const type of model.types) {
      symbols.push(new vscode.DocumentSymbol(type.name, type.spec, vscode.SymbolKind.Struct, type.range, type.selectionRange));
    }
    for (const global of model.globals) {
      symbols.push(new vscode.DocumentSymbol(global.name, `.${global.section} ${global.type}`, vscode.SymbolKind.Variable, global.range, global.selectionRange));
    }
    const scope = (s: KqaScope): vscode.DocumentSymbol => {
      const symbol = new vscode.DocumentSymbol(s.name, s.kind === 'function' ? s.signature : '.block',
        s.kind === 'function' ? vscode.SymbolKind.Function : vscode.SymbolKind.Namespace, s.range, s.selectionRange);
      for (const slot of s.slots) {
        symbol.children.push(new vscode.DocumentSymbol(slot.name, slot.type, vscode.SymbolKind.Variable, slot.range, slot.selectionRange));
      }
      for (const block of s.blocks) {
        symbol.children.push(scope(block));
      }
      if (s.kind === 'function') {
        for (const label of s.labels) {
          symbol.children.push(new vscode.DocumentSymbol(label.name, 'label', vscode.SymbolKind.Key, label.range, label.selectionRange));
        }
      }
      return symbol;
    };
    for (const fn of model.functions) {
      symbols.push(scope(fn));
    }
    return symbols;
  }
}
