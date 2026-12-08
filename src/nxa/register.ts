// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { NxaCompletionProvider } from './providers/completionProvider';
import { NxaDefinitionProvider } from './providers/definitionProvider';
import { NxaDiagnosticsProvider } from './providers/diagnosticsProvider';
import { NxaDocumentSymbolProvider } from './providers/documentSymbolProvider';
import { NxaFormattingProvider } from './providers/formattingProvider';
import { NxaHoverProvider } from './providers/hoverProvider';
import { NxaLabelDecorationProvider } from './providers/labelDecorationProvider';
import { NxaReferenceProvider } from './providers/referenceProvider';
import { NxaRenameProvider } from './providers/renameProvider';
import { NxaSlotDecorationProvider } from './providers/slotDecorationProvider';
import { NxaSignatureHelpProvider } from './providers/signatureHelpProvider';
import { showInstructionHelp } from './providers/instructionHelpWebview';

/**
 * NXA, the Koloq assembly: what the extension offers for it —
 * completion, hover, signature help, outline, go to / references / rename of labels,
 * slot names, functions and globals, formatting, checks, label and slot colours, the
 * instruction help — for the frame-slot VM's NXA, on the instruction table
 * of the toolchain's documentation (`instructions.generated.ts`). Building goes
 * through koloq (a mixed package's `asm/`, or a `language = "kqa"` package), not here.
 */
const selector: vscode.DocumentSelector = { language: 'nxa', scheme: 'file' };
/** What reads NXA, a source or a listing of `kqdis` (B16): it is the same text. */
const readers: vscode.DocumentSelector = [{ language: 'nxa' }, { language: 'kqdis' }];

export function registerNxa(context: vscode.ExtensionContext): void {
  const diagnostics = new NxaDiagnosticsProvider();
  const labelDecorations = new NxaLabelDecorationProvider();
  const slotDecorations = new NxaSlotDecorationProvider();
  const refresh = () => {
    labelDecorations.refreshAll();
    slotDecorations.refreshAll();
  };
  const live = (document: vscode.TextDocument) =>
    vscode.workspace.getConfiguration('nxa', document.uri).get<boolean>('liveDiagnostics', true);
  context.subscriptions.push(
    diagnostics,
    labelDecorations,
    slotDecorations,
    vscode.languages.registerCompletionItemProvider(selector, new NxaCompletionProvider(), ' ', ',', '.'),
    vscode.languages.registerHoverProvider(readers, new NxaHoverProvider()),
    vscode.languages.registerSignatureHelpProvider(selector, new NxaSignatureHelpProvider(), ' ', ','),
    vscode.languages.registerDocumentSymbolProvider(readers, new NxaDocumentSymbolProvider()),
    vscode.languages.registerDefinitionProvider(readers, new NxaDefinitionProvider()),
    vscode.languages.registerReferenceProvider(readers, new NxaReferenceProvider()),
    vscode.languages.registerDocumentFormattingEditProvider(selector, new NxaFormattingProvider()),
    vscode.languages.registerRenameProvider(selector, new NxaRenameProvider()),
    vscode.commands.registerCommand('nxa.showInstructionHelp', () => showInstructionHelp(context)),
    vscode.workspace.onDidOpenTextDocument(document => {
      if (document.languageId === 'nxa') {
        diagnostics.update(document);
      }
    }),
    vscode.workspace.onDidSaveTextDocument(document => {
      if (document.languageId === 'nxa') {
        diagnostics.update(document);
        refresh();
      }
    }),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document.languageId === 'nxa') {
        if (live(event.document)) {
          diagnostics.update(event.document);
        }
        refresh();
      }
    }),
    vscode.window.onDidChangeActiveTextEditor(editor => {
      labelDecorations.refresh(editor);
      slotDecorations.refresh(editor);
    }),
    vscode.window.onDidChangeVisibleTextEditors(refresh),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('nxa.labels')) {
        labelDecorations.reloadConfiguration();
      }
      if (event.affectsConfiguration('nxa.slots')) {
        slotDecorations.reloadConfiguration();
      }
    }),
  );
  for (const document of vscode.workspace.textDocuments) {
    if (document.languageId === 'nxa') {
      diagnostics.update(document);
    }
  }
  refresh();
}
