// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { kqaSettings } from '../settings';
import { commentStart } from '../utils/documentParser';

/** The slots named by their index, `r0` … `r255`, coloured (the settings `kqa.slots.*`). */
const slotRegex = /(?<![A-Za-z0-9_.$#])r(?:0|[1-9][0-9]{0,2})(?![A-Za-z0-9_.$#])/g;

export class KqaSlotDecorationProvider implements vscode.Disposable {
  private decoration = this.createDecoration();

  refresh(editor: vscode.TextEditor | undefined = vscode.window.activeTextEditor): void {
    if (!editor || (editor.document.languageId !== 'kqa' && editor.document.languageId !== 'kqdis')) {
      return;
    }
    const ranges: vscode.Range[] = [];
    for (let line = 0; line < editor.document.lineCount; line++) {
      const text = editor.document.lineAt(line).text;
      const end = commentStart(text);
      let match: RegExpExecArray | null;
      slotRegex.lastIndex = 0;
      while ((match = slotRegex.exec(text)) !== null && match.index < end) {
        ranges.push(new vscode.Range(line, match.index, line, match.index + match[0].length));
      }
    }
    editor.setDecorations(this.decoration, ranges);
  }

  refreshAll(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this.refresh(editor);
    }
  }

  dispose(): void {
    this.decoration.dispose();
  }

  reloadConfiguration(): void {
    this.decoration.dispose();
    this.decoration = this.createDecoration();
    this.refreshAll();
  }

  private createDecoration(): vscode.TextEditorDecorationType {
    const config = kqaSettings();
    return vscode.window.createTextEditorDecorationType({
      color: config.get<string>('slots.color', '#71310f'),
      fontWeight: config.get<string>('slots.fontWeight', '400'),
      backgroundColor: config.get<string>('slots.backgroundColor', 'transparent'),
      border: config.get<string>('slots.border', 'none'),
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });
  }
}
