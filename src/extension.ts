// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { startLanguageServer, stopLanguageServer } from './lsp/client';
import { KoloqTaskProvider } from './build/taskProvider';
import { registerBuildCommands } from './build/commands';
import { StatusBarController } from './ui/statusBar';
import { findManifest, resolveToolchain, settled, trackLastEditor } from './build/resolver';
import { KoloqDebugAdapterDescriptorFactory } from './debug/debugAdapterFactory';
import { KoloqDebugConfigurationProvider } from './debug/debugConfigurationProvider';
import { registerDebugCommands } from './debug/commands';
import { getCompilationDiagnosticCollection } from './build/diagnostics';
import { registerConfigSupport } from './manifest/config';
import { registerPolicySupport } from './manifest/policy';
import { registerExtensionSchemaSupport } from './manifest/extschemaEditor';
import { registerManifestSupport } from './manifest/provider';
import { LockCheck, registerLockCheck } from './manifest/lockCheck';
import { PackagesProvider, registerPackagesView } from './packages/packagesView';
import { getBuildOutputChannel } from './build/commands';
import { initRunArgs } from './build/runArgs';
import { registerImportFix } from './packages/importFix';
import { releasePackage } from './packages/release';
import { KqpContentProvider, newSigningKey, packPackage, publishKqp, showBillOfMaterials, showKqp, verifyKqp } from './packages/kqp';
import { registerInstalled } from './packages/installed';
import { registerNxa } from './nxa/register';
import { registerKqdis } from './kqdis/kqdis';
import { registerProfiling } from './profile/commands';
import { registerToolchainCheck } from './build/toolchainCheck';
import { KoloqTestExplorer, registerTestExplorer } from './testing/testExplorer';
import { registerCasesSupport } from './testing/casesFile';
import { registerRuntimeFiles } from './runtime/runtime';

let taskProvider: KoloqTaskProvider | undefined;
let statusBarController: StatusBarController | undefined;

/** What the extension gives other extensions and its tests. */
export interface KoloqApi {
  packages: PackagesProvider;
  lockCheck: LockCheck;
  tests: KoloqTestExplorer;
}

export async function activate(context: vscode.ExtensionContext): Promise<KoloqApi> {
  console.log(`Activating Koloq Support extension v${context.extension.packageJSON.version} (koloq-vscode)...`);

  // The package a command acts on, when the focus is not on a text editor.
  trackLastEditor(context);

  // Remembered per project: the member chosen and the program's arguments.
  initRunArgs(context);

  // 0. Register Compiler Diagnostic Collection for Problems panel
  context.subscriptions.push(getCompilationDiagnosticCollection());

  // 1. Initialize Task Provider
  taskProvider = new KoloqTaskProvider();
  context.subscriptions.push(
    vscode.tasks.registerTaskProvider(KoloqTaskProvider.koloqType, taskProvider)
  );

  // 1b. The toolchain this extension needs : said at once when too old or missing.
  registerToolchainCheck(context, getBuildOutputChannel());

  // 2. Initialize Status Bar
  statusBarController = new StatusBarController(context);

  // 3. Register Build and Package Commands
  registerBuildCommands(context, taskProvider, statusBarController);

  // 4. Register Debug Adapter and Configuration Providers
  const debugConfigProvider = new KoloqDebugConfigurationProvider();
  const debugAdapterFactory = new KoloqDebugAdapterDescriptorFactory();
  context.subscriptions.push(
    vscode.debug.registerDebugConfigurationProvider('koloq', debugConfigProvider)
  );
  context.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory('koloq', debugAdapterFactory)
  );
  registerDebugCommands(context);

  // 4b. koloq.toml: diagnostics, completion, hover
  registerManifestSupport(context);
  const lockCheck = registerLockCheck(context);
  // 4b bis. tests/cases.toml: diagnostics, completion, hover (spec koloq chapter 8)
  registerCasesSupport(context);
  // 4b ter. ~/.koloq/config.toml: diagnostics, completion, hover (koloq 7.4, kqapp 5.3)
  registerConfigSupport(context);
  // 4b quater. *.policy.toml: diagnostics, completion, hover (language specification 16, koloq 2.17)
  registerPolicySupport(context);
  // 4b quinquies. *.schema.toml: diagnostics, completion, hover (koloq 2.19)
  registerExtensionSchemaSupport(context);
  registerRuntimeFiles(context);

  // 4c. The Koloq Project view, shown when the folder holds a koloq.toml.
  const updateHasManifest = async () => {
    const found = await vscode.workspace.findFiles('**/koloq.toml', '**/{target,node_modules}/**', 1);
    void vscode.commands.executeCommand('setContext', 'koloq.hasManifest', found.length > 0);
  };
  void updateHasManifest();
  const packages = registerPackagesView(context, getBuildOutputChannel());
  registerImportFix(context, getBuildOutputChannel());
  registerNxa(context);
  registerKqdis(context);
  registerProfiling(context, statusBarController);
  const tests = registerTestExplorer(context, statusBarController);
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.release', () => releasePackage(getBuildOutputChannel())),
    // Built packages, .kqp (spec koloq chapter 9).
    vscode.workspace.registerTextDocumentContentProvider('kqp', new KqpContentProvider()),
    vscode.commands.registerCommand('koloq.package.pack', () => packPackage(getBuildOutputChannel())),
    vscode.commands.registerCommand('koloq.kqp.show', (uri?: vscode.Uri) => showKqp(uri)),
    vscode.commands.registerCommand('koloq.kqp.showSbom', (uri?: vscode.Uri) => showBillOfMaterials(uri)),
    vscode.commands.registerCommand('koloq.kqp.verify', (uri?: vscode.Uri) => verifyKqp(getBuildOutputChannel(), uri)),
    vscode.commands.registerCommand('koloq.kqp.publish', (uri?: vscode.Uri) => publishKqp(getBuildOutputChannel(), uri)),
    vscode.commands.registerCommand('koloq.kqp.newKey', () => newSigningKey(getBuildOutputChannel())));
  registerInstalled(context, getBuildOutputChannel());

  // 5. Register command to restart LSP
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.restartLsp', async () => {
      vscode.window.showInformationMessage('Restarting Koloq Language Server...');
      await startLanguageServer(context);
    })
  );

  // 5. Watch for active editor changes to refresh Status Bar
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => {
      statusBarController?.refresh();
    })
  );

  // 6. Watch for koloq.toml file events
  const manifestWatcher = vscode.workspace.createFileSystemWatcher('**/koloq.toml');
  manifestWatcher.onDidCreate(() => { statusBarController?.refresh(); void updateHasManifest(); });
  manifestWatcher.onDidChange(() => statusBarController?.refresh());
  manifestWatcher.onDidDelete(() => { statusBarController?.refresh(); void updateHasManifest(); });
  context.subscriptions.push(manifestWatcher);

  // 7. Compile-on-save support
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(async (document) => {
      if (document.languageId !== 'koloq') return;
      const config = vscode.workspace.getConfiguration('koloq');
      const compileOnSave = config.get<boolean>('build.compileOnSave', false);
      if (compileOnSave && findManifest(document.uri.fsPath)) {
        await vscode.commands.executeCommand('koloq.package.build');
      }
    })
  );

  // 8. Watch for configuration changes
  const restartServer = settled(() => void startLanguageServer(context));
  context.subscriptions.push(
    vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('koloq')) {
        statusBarController?.refresh();
        if (e.affectsConfiguration('koloq.languageServer') || e.affectsConfiguration('koloq.cliPath') ||
            e.affectsConfiguration('koloq.stdLibPath')) {
          restartServer();
        }
      }
    })
  );

  // 9. Start LSP server on activation
  warnIfNoToolchain();
  await startLanguageServer(context);
  return { packages, lockCheck, tests };
}

/**
 * VS Code started from the desktop has neither KOLOQ_STD_BIN nor the toolchain on its
 * PATH (they come from koloq.source): say how to point the extension at it.
 */
function warnIfNoToolchain(): void {
  if (resolveToolchain().binDir) {
    return;
  }
  vscode.window.showWarningMessage(
    'Koloq toolchain not found: set "koloq.cliPath" to its bin directory (e.g. devenv/koloq/bin), ' +
    'or start VS Code from a shell where KOLOQ_STD_BIN is set.',
    'Open Settings'
  ).then(choice => {
    if (choice === 'Open Settings') {
      vscode.commands.executeCommand('workbench.action.openSettings', 'koloq.cliPath');
    }
  });
}

export async function deactivate(): Promise<void> {
  await stopLanguageServer();
  statusBarController?.dispose();
}
