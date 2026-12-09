// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { kqaSettings } from '../settings';
import { parseKqa } from '../utils/documentParser';

export class KqaLabelDecorationProvider implements vscode.Disposable {
  private decoration = this.createDecoration();

  refresh(editor: vscode.TextEditor | undefined = vscode.window.activeTextEditor): void {
    if (!editor || (editor.document.languageId !== 'kqa' && editor.document.languageId !== 'kqdis')) {
      return;
    }

    const ranges = parseKqa(editor.document).functions.flatMap(fn => fn.labels.map(label => label.range));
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
      color: config.get<string>('labels.color', '#ae8f14'),
      fontWeight: config.get<string>('labels.fontWeight', '400'),
      backgroundColor: config.get<string>('labels.backgroundColor', 'transparent'),
      border: config.get<string>('labels.border', 'none'),
      after: {
        contentText: config.get<string>('labels.afterText', ''),
        color: config.get<string>('labels.color', '#ae8f14'),
        margin: '0 0 0 0.5em'
      },
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
    });
  }
}
