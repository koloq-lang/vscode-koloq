// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  LanguageClient,
  LanguageClientOptions,
  ServerOptions
} from 'vscode-languageclient/node';
import { resolveToolchain, settingProblems, toolPath, toolSetting, definedEnv } from '../build/resolver';
import { BuildWatch } from './buildWatch';

let client: LanguageClient | undefined;
let buildWatch: BuildWatch | undefined;
let following: vscode.Disposable | undefined;
let outputChannel: vscode.OutputChannel | undefined;
let restarts: Promise<void> = Promise.resolve();

/**
 * Starts or restarts the Koloq Language Server, koloq-lsp: the `koloq.languageServer.nativePath`
 * setting, else the toolchain's koloq-lsp (KOLOQ_STD_BIN), else koloq-lsp on the PATH. One at a
 * time: a client still starting cannot be stopped.
 */
export function startLanguageServer(context: vscode.ExtensionContext): Promise<void> {
  restarts = restarts.then(() => restartLanguageServer(context));
  return restarts;
}

async function restartLanguageServer(context: vscode.ExtensionContext): Promise<void> {
  if (client) {
    await stopLanguageServer();
  }

  if (!outputChannel) {
    outputChannel = vscode.window.createOutputChannel('Koloq Language Server');
    context.subscriptions.push(outputChannel);
  }

  const config = vscode.workspace.getConfiguration('koloq');
  const enabled = config.get<boolean>('languageServer.enabled', true);
  if (!enabled) {
    outputChannel.appendLine('[Info] Koloq Language Server is disabled in settings.');
    return;
  }

  outputChannel.appendLine('[Info] Initializing Koloq Language Server...');
  for (const problem of settingProblems()) {
    outputChannel.appendLine(`[Error] ${problem.message}`);
  }

  const toolchain = resolveToolchain();
  const configuredPath = toolSetting(config.get<string>('languageServer.nativePath', ''), 'koloq-lsp');
  if (!configuredPath && !toolchain.binDir) {
    // VS Code started from the desktop: no KOLOQ_STD_BIN, no toolchain on PATH.
    outputChannel.appendLine('[Error] Koloq toolchain not found: set "koloq.cliPath" to its bin directory ' +
      '(e.g. devenv/koloq/bin), or start VS Code from a shell where KOLOQ_STD_BIN is set. ' +
      'The language server starts as soon as the setting changes.');
    return;
  }
  const serverPath = configuredPath || toolPath(toolchain, 'koloq-lsp');
  const docsBaseUrl = config.get<string>('docs.baseUrl', '');
  const librarySources = config.get<string[]>('languageServer.librarySources', []);

  outputChannel.appendLine(`[Info] Server: ${serverPath}`);
  outputChannel.appendLine(`[Info] KOLOQ_STD_LIB: ${toolchain.stdLibDir || '(not found)'}`);

  const serverOptions: ServerOptions = {
    command: serverPath,
    args: ['--stdio'],
    options: {
      env: definedEnv(toolchain.env)
    }
  };

  const clientOptions: LanguageClientOptions = {
    documentSelector: [{ scheme: 'file', language: 'koloq' }],
    outputChannel: outputChannel,
    traceOutputChannel: outputChannel,
    synchronize: {
      // The sources, and what changes the imports (koloq-lsp analyses the open documents
      // again): the manifests, the locks, the libraries a build writes -- and the target
      // directory itself: the first build creates it with all it holds, and VS Code then
      // reports the directory only, not the libraries in it.
      fileEvents: [
        vscode.workspace.createFileSystemWatcher('**/*.kq'),
        vscode.workspace.createFileSystemWatcher('**/{koloq.toml,koloq.lock}'),
        vscode.workspace.createFileSystemWatcher('**/*.{kqs,kqd}'),
        vscode.workspace.createFileSystemWatcher('**/target'),
        // the end of a build (koloq 6.11 rule 9): VS Code may miss the libraries of a target
        // directory created at once (after a Clean), never this file, written last
        vscode.workspace.createFileSystemWatcher('**/.koloq/context.toml'),
        // the compilation policies (koloq 2.17): the package's and the workspace root's, and
        // the machine's configuration naming its own; a machine's policy file outside the
        // workspace is heard of when the configuration or a manifest is saved
        vscode.workspace.createFileSystemWatcher('**/*.policy.toml'),
        vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.join(os.homedir(), '.koloq')), 'config.toml')),
      ]
    },
    initializationOptions: {
      koloq: {
        docs: {
          baseUrl: docsBaseUrl
        },
        format: {
          keepConsecutiveBlankLines: vscode.workspace.getConfiguration('koloq').get<number>('format.keepConsecutiveBlankLines', 1)
        },
        maxUnits: vscode.workspace.getConfiguration('koloq').get<number>('languageServer.maxUnits', 4),
        ...(librarySources.length > 0 ? { librarySources: librarySources } : {})
      }
    }
  };

  client = new LanguageClient(
    'koloqLanguageServer',
    'Koloq Language Server',
    serverOptions,
    clientOptions
  );

  try {
    await client.start();
    outputChannel.appendLine('[Info] Koloq Language Server started successfully.');
    // The end of each build said to koloq-lsp, VS Code's watcher missing new trees (buildWatch.ts).
    const started = client;
    buildWatch = new BuildWatch(uris => {
      void started.sendNotification('workspace/didChangeWatchedFiles', { changes: uris.map(u => ({ uri: u.toString(), type: 2 })) });
    });
    const follow = (d: vscode.TextDocument) => {
      if (d.languageId === 'koloq' && d.uri.scheme === 'file') {
        buildWatch?.follow(d.uri.fsPath);
      }
    };
    vscode.workspace.textDocuments.forEach(follow);
    following = vscode.workspace.onDidOpenTextDocument(follow);
    vscode.window.setStatusBarMessage('Koloq Language Server (koloq-lsp) running', 4000);
  } catch (error) {
    // A client that failed to start cannot be stopped: kept, it would block every restart.
    client = undefined;
    if (serverPath === 'koloq-lsp' && toolchain.binDir) {
      outputChannel.appendLine(`[Error] No koloq-lsp in ${toolchain.binDir}, nor on the PATH: koloq.cliPath must be ` +
        'the bin directory of a built toolchain (a bootstrap seed has no koloq-lsp).');
    }
    outputChannel.appendLine(`[Error] Failed to start Koloq Language Server: ${error}`);
    vscode.window.showErrorMessage(`Failed to start Koloq Language Server: ${error}`);
  }
}

/** The running language client, for the extension's own requests (`koloq/actorClasses`); undefined when none runs. */
export function languageClient(): LanguageClient | undefined {
  return client?.isRunning() ? client : undefined;
}

/**
 * Stops the running Koloq Language Server.
 */
export async function stopLanguageServer(): Promise<void> {
  if (!client) {
    return;
  }
  if (outputChannel) {
    outputChannel.appendLine('[Info] Stopping Koloq Language Server...');
  }
  const stopping = client;
  client = undefined;
  following?.dispose();
  buildWatch?.dispose();
  following = undefined;
  buildWatch = undefined;
  try {
    await stopping.stop();
  } catch (error) {
    // A client that crashed has nothing left to stop.
    outputChannel?.appendLine(`[Info] ${error}`);
  }
}
