// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import * as path from 'path';
import { findManifest } from '../build/resolver';

export function registerDebugCommands(context: vscode.ExtensionContext): void {
  // 1. Debug Current File: runs to the first breakpoint (stopOnEntry from the
  // `koloq.debug.stopOnEntry` setting, false by default); stepping in from the start
  // of main is its own command.
  const debugCurrentFile = async (stopOnEntry?: boolean) => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.languageId !== 'koloq') {
      vscode.window.showWarningMessage('Open a Koloq (.kq) file to start debugging.');
      return;
    }

    const fileUri = editor.document.uri;
    const folder = vscode.workspace.getWorkspaceFolder(fileUri);

    const debugConfig: vscode.DebugConfiguration = {
      type: 'koloq',
      request: 'launch',
      name: `Debug ${path.basename(fileUri.fsPath)}`,
      program: fileUri.fsPath
    };
    if (stopOnEntry !== undefined) {
      debugConfig.stopOnEntry = stopOnEntry;
    }

    await vscode.debug.startDebugging(folder, debugConfig);
  };
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.debug.currentFile', () => debugCurrentFile()),
    vscode.commands.registerCommand('koloq.debug.stepIntoProgram', () => debugCurrentFile(true))
  );

  // 2. Debug Project (koloq)
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.debug.project', async () => {
      const manifest = findManifest();
      if (!manifest) {
        vscode.window.showWarningMessage('No koloq.toml manifest found in workspace.');
        return;
      }

      const folder = vscode.workspace.workspaceFolders
        ? vscode.workspace.workspaceFolders.find(f => manifest.rootDir.startsWith(f.uri.fsPath)) || vscode.workspace.workspaceFolders[0]
        : undefined;

      // The package's directory: the provider asks koloq to build it and how to run it.
      const debugConfig: vscode.DebugConfiguration = {
        type: 'koloq',
        request: 'launch',
        name: `Debug ${manifest.name} (koloq)`,
        program: manifest.rootDir,
        profile: 'debug'
      };

      await vscode.debug.startDebugging(folder, debugConfig);
    })
  );
}
