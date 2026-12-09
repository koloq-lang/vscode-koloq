// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { affectsKqa, kqaSettings } from './settings';
import { KqaCompletionProvider } from './providers/completionProvider';
import { KqaDefinitionProvider } from './providers/definitionProvider';
import { KqaDiagnosticsProvider } from './providers/diagnosticsProvider';
import { KqaDocumentSymbolProvider } from './providers/documentSymbolProvider';
import { KqaFormattingProvider } from './providers/formattingProvider';
import { KqaHoverProvider } from './providers/hoverProvider';
import { KqaLabelDecorationProvider } from './providers/labelDecorationProvider';
import { KqaReferenceProvider } from './providers/referenceProvider';
import { KqaRenameProvider } from './providers/renameProvider';
import { KqaSlotDecorationProvider } from './providers/slotDecorationProvider';
import { KqaSignatureHelpProvider } from './providers/signatureHelpProvider';
import { showInstructionHelp } from './providers/instructionHelpWebview';

/**
 * KQA, the Koloq assembly: what the extension offers for it —
 * completion, hover, signature help, outline, go to / references / rename of labels,
 * slot names, functions and globals, formatting, checks, label and slot colours, the
 * instruction help — for the frame-slot VM's KQA, on the instruction table
 * of the toolchain's documentation (`instructions.generated.ts`). Building goes
 * through koloq (a mixed package's `asm/`, or a `language = "kqa"` package), not here.
 */
const selector: vscode.DocumentSelector = { language: 'kqa', scheme: 'file' };
/** What reads KQA, a source or a listing of `kqdis` (B16): it is the same text. */
const readers: vscode.DocumentSelector = [{ language: 'kqa' }, { language: 'kqdis' }];

export function registerKqa(context: vscode.ExtensionContext): void {
  const diagnostics = new KqaDiagnosticsProvider();
  const labelDecorations = new KqaLabelDecorationProvider();
  const slotDecorations = new KqaSlotDecorationProvider();
  const refresh = () => {
    labelDecorations.refreshAll();
    slotDecorations.refreshAll();
  };
  const live = (document: vscode.TextDocument) =>
    kqaSettings(undefined, document.uri).get<boolean>('liveDiagnostics', true);
  context.subscriptions.push(
    diagnostics,
    labelDecorations,
    slotDecorations,
    vscode.languages.registerCompletionItemProvider(selector, new KqaCompletionProvider(), ' ', ',', '.'),
    vscode.languages.registerHoverProvider(readers, new KqaHoverProvider()),
    vscode.languages.registerSignatureHelpProvider(selector, new KqaSignatureHelpProvider(), ' ', ','),
    vscode.languages.registerDocumentSymbolProvider(readers, new KqaDocumentSymbolProvider()),
    vscode.languages.registerDefinitionProvider(readers, new KqaDefinitionProvider()),
    vscode.languages.registerReferenceProvider(readers, new KqaReferenceProvider()),
    vscode.languages.registerDocumentFormattingEditProvider(selector, new KqaFormattingProvider()),
    vscode.languages.registerRenameProvider(selector, new KqaRenameProvider()),
    vscode.commands.registerCommand('kqa.showInstructionHelp', () => showInstructionHelp(context)),
    vscode.workspace.onDidOpenTextDocument(document => {
      if (document.languageId === 'kqa') {
        diagnostics.update(document);
      }
    }),
    vscode.workspace.onDidSaveTextDocument(document => {
      if (document.languageId === 'kqa') {
        diagnostics.update(document);
        refresh();
      }
    }),
    vscode.workspace.onDidChangeTextDocument(event => {
      if (event.document.languageId === 'kqa') {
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
      if (affectsKqa(event, 'labels')) {
        labelDecorations.reloadConfiguration();
      }
      if (affectsKqa(event, 'slots')) {
        slotDecorations.reloadConfiguration();
      }
    }),
  );
  for (const document of vscode.workspace.textDocuments) {
    if (document.languageId === 'kqa') {
      diagnostics.update(document);
    }
  }
  refresh();
}
