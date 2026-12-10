// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as cp from 'child_process';
import {
  findManifest,
  findProjectRoot,
  resolveToolchain,
  runKoloq,
  toolPath
} from './resolver';
import { KoloqTaskProvider, KoloqTaskDefinition } from './taskProvider';
import { getRunArgsText, getSelectedMember, setRunArgsText, setSelectedMember, splitArgs } from './runArgs';
import { loadMetadata } from '../packages/metadata';
import { addDependency } from '../packages/addWizard';
import { StatusBarController } from '../ui/statusBar';
import { toolchainNames } from './cliNames';

let buildOutputChannel: vscode.OutputChannel | undefined;
let docOutputChannel: vscode.OutputChannel | undefined;

export function getBuildOutputChannel(): vscode.OutputChannel {
  if (!buildOutputChannel) {
    buildOutputChannel = vscode.window.createOutputChannel('Koloq Build');
  }
  return buildOutputChannel;
}

export function getDocOutputChannel(): vscode.OutputChannel {
  if (!docOutputChannel) {
    docOutputChannel = vscode.window.createOutputChannel('Koloq Doc');
  }
  return docOutputChannel;
}

export function registerBuildCommands(
  context: vscode.ExtensionContext,
  taskProvider: KoloqTaskProvider,
  statusBar: StatusBarController
): void {
  const channel = getBuildOutputChannel();
  const docChannel = getDocOutputChannel();
  context.subscriptions.push(channel, docChannel);

  async function cleanCommand(target?: PackageTarget): Promise<void> {
    const manifest = findManifest(target?.dir);
    if (!manifest) {
      vscode.window.showWarningMessage('No koloq.toml found: nothing to clean.');
      return;
    }
    const cwd = target?.dir ?? manifest.rootDir;
    const profile = statusBar.getActiveProfile() || 'debug';
    const choices: (vscode.QuickPickItem & { args: string[] })[] = [
      { label: 'Everything', description: 'the target directory and .koloq/', args: [] },
      { label: `Profile ${profile}`, description: `target/${profile}/`, args: ['--profile', profile] },
      { label: 'Documentation', description: 'target/doc/', args: ['--doc'] },
      { label: 'Metadata', description: '.koloq/', args: ['--meta'] },
    ];
    // A workspace: one member's files too (`-p`), the members from `koloq metadata`.
    const metadata = await runKoloq(['metadata'], cwd);
    if (metadata.code === 0) {
      try {
        const packages: { name: string }[] = JSON.parse(metadata.stdout).packages || [];
        if (packages.length > 1) {
          for (const p of packages) {
            choices.push({ label: `Member ${p.name}`, description: `its files in the target directory`, args: ['-p', p.name] });
          }
        }
      } catch {
        // A koloq without metadata: no member choice.
      }
    }
    // A package of the Koloq Project view: its own files (`-p` in a workspace), no choice to make.
    const picked = target
      ? { label: target.member ? `Member ${target.member}` : 'Everything', args: target.member ? ['-p', target.member] : [] }
      : await vscode.window.showQuickPick(choices, { placeHolder: 'What to clean?' });
    if (!picked) {
      return;
    }
    const preview = await runKoloq(['clean', ...picked.args, '--dry-run'], cwd);
    if (preview.code !== 0) {
      vscode.window.showErrorMessage(`koloq clean: ${(preview.stderr || preview.stdout).trim()}`);
      return;
    }
    const lines = preview.stdout.split(/\r?\n/).filter(l => l.trim());
    if (lines.length === 0 || lines[0] === 'Nothing to clean') {
      vscode.window.showInformationMessage('Nothing to clean.');
      return;
    }
    const data = lines.filter(l => l.includes('run-time data'));
    const detail = lines.map(l => l.replace(/^Would remove /, '').replace(/^\s*includes run-time data /, '  data: ')).join('\n');
    const warning = data.length > 0
      ? 'This removes run-time data written by the program (data/): it cannot be rebuilt.'
      : 'Everything listed can be rebuilt.';
    const answer = await vscode.window.showWarningMessage(
      `Clean ${picked.label.toLowerCase()}? ${warning}`, { modal: true, detail }, 'Remove');
    if (answer !== 'Remove') {
      return;
    }
    const dataOption = (await toolchainNames()).cleanData;
    const result = await runKoloq(['clean', ...picked.args, dataOption], cwd);
    channel.appendLine(`> koloq clean ${picked.args.join(' ')} ${dataOption}`);
    channel.append(result.stdout + result.stderr);
    if (result.code !== 0) {
      vscode.window.showErrorMessage(`koloq clean failed: ${result.stderr.trim()}`);
      return;
    }
    statusBar.refresh();
    vscode.window.showInformationMessage(`Cleaned: ${picked.label}.`);
  }

  /** A package of the Koloq Project view: its directory, and its name when the project has several (`-p`). */
  type PackageNode = { pkg?: { name: string; dir: string }; metadata?: { packages: unknown[] } };
  type PackageTarget = { dir: string; member?: string };
  function packageTarget(node?: PackageNode): PackageTarget | undefined {
    if (!node?.pkg) {
      return undefined;
    }
    return { dir: node.pkg.dir, member: (node.metadata?.packages.length ?? 1) > 1 ? node.pkg.name : undefined };
  }

  // Helper to run a koloq task
  async function runKoloqCommand(
    command: string,
    profile?: string,
    extraArgs?: string[],
    target?: PackageTarget
  ): Promise<void> {
    const manifest = findManifest(target?.dir);
    if (!manifest && command !== 'init' && command !== 'new') {
      const choice = await vscode.window.showWarningMessage(
        'No koloq.toml found in current workspace. Would you like to initialize one?',
        'Initialize Package',
        'Cancel'
      );
      if (choice === 'Initialize Package') {
        await vscode.commands.executeCommand('koloq.package.init');
      }
      return;
    }

    const folder = vscode.workspace.workspaceFolders
      ? (manifest ? vscode.workspace.workspaceFolders.find(f => manifest.rootDir.startsWith(f.uri.fsPath)) : undefined) || vscode.workspace.workspaceFolders[0]
      : undefined;

    if (!folder) {
      vscode.window.showErrorMessage('No workspace folder available to run koloq task.');
      return;
    }

    const activeProfile = profile || (['build', 'run', 'test'].includes(command) ? statusBar.getActiveProfile() : undefined);
    // The member chosen in the status bar (-p), and for run the arguments remembered.
    const root = manifest ? (manifest.isWorkspace ? manifest.rootDir : findProjectRoot(manifest)) : undefined;
    const member = target ? target.member : root && ['build', 'run', 'test'].includes(command) ? getSelectedMember(root) : undefined;
    let args = extraArgs;
    if (command === 'run' && args === undefined && root) {
      args = splitArgs(getRunArgsText(root, member));
    }
    const definition: KoloqTaskDefinition = {
      type: 'koloq',
      command,
      profile: activeProfile,
      member,
      args
    };

    // koloq finds the project from its directory: the active file's (in a workspace, the
    // member it is in is the current member), else the package's — never the workspace
    // folder, which may be a directory above the package.
    const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
    const cwd = target?.dir ?? (manifest && activeFile && activeFile.startsWith(manifest.rootDir + path.sep)
      ? path.dirname(activeFile)
      : manifest?.rootDir);

    const taskName = `${command}${member ? ` ${member}` : ''}${activeProfile ? ` (${activeProfile})` : ''}`;
    const task = taskProvider.createKoloqTask(folder, definition, taskName, undefined, cwd);
    await vscode.tasks.executeTask(task);
  }

  // 1. Build
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.build', async () => {
      await runKoloqCommand('build');
    })
  );

  // 2. Build Release
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.buildRelease', async () => {
      await runKoloqCommand('build', 'release');
    })
  );

  // 3. Run
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.run', async () => {
      await runKoloqCommand('run');
    })
  );

  // 4. Test
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.test', async () => {
      await runKoloqCommand('test');
    })
  );

  // 5. Clean: choose what, see it (`--dry-run`), confirm — run-time data called out —
  // then remove (spec koloq 6.20).
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.clean', async () => {
      await cleanCommand();
    })
  );

  // 5b. From a package of the Koloq Project view: build, run, debug, clean that package
  // (`-p <member>` in a workspace), beside Profile Program.
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.packages.build', (node?: PackageNode) => runKoloqCommand('build', undefined, undefined, packageTarget(node))),
    vscode.commands.registerCommand('koloq.packages.run', (node?: PackageNode) => runKoloqCommand('run', undefined, undefined, packageTarget(node))),
    vscode.commands.registerCommand('koloq.packages.clean', (node?: PackageNode) => cleanCommand(packageTarget(node))),
    vscode.commands.registerCommand('koloq.packages.debug', async (node?: PackageNode) => {
      const target = packageTarget(node);
      if (!target) {
        return;
      }
      // The package's directory: the debug provider builds it and asks koloq how to run it.
      await vscode.debug.startDebugging(vscode.workspace.getWorkspaceFolder(vscode.Uri.file(target.dir)), {
        type: 'koloq', request: 'launch', name: `Debug ${node!.pkg!.name}`, program: target.dir, profile: 'debug',
      });
    }),
  );

  // 6. Lock
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.lock', async () => {
      await runKoloqCommand('lock');
    })
  );

  // 7. Environment Doctor
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.envDoctor', async () => {
      await runKoloqCommand('env', undefined, ['doctor']);
    })
  );

  // 8. Tree
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.tree', async () => {
      await runKoloqCommand('tree');
    })
  );

  // The package of the active file, and in a workspace the member chosen in the status bar:
  // the directory koloq runs in and its -p.
  function interfacePackage(): { cwd: string; member?: string; manifest: string } | undefined {
    const manifest = findManifest();
    if (!manifest) {
      return undefined;
    }
    const root = manifest.isWorkspace ? manifest.rootDir : findProjectRoot(manifest);
    const member = getSelectedMember(root);
    const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
    const cwd = activeFile && activeFile.startsWith(manifest.rootDir + path.sep) ? path.dirname(activeFile) : manifest.rootDir;
    return { cwd, member, manifest: manifest.manifestPath };
  }

  // 8b. Write OpenRPC Document (koloq openrpc, spec 6.35): the package built, its actor
  // interfaces' schema files made one document, opened once written.
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.openrpc', async (): Promise<string | undefined> => {
      const target = interfacePackage();
      if (!target) {
        await offerInitialize('No Koloq package (koloq.toml) to describe.');
        return undefined;
      }
      const args = ['openrpc', '--profile', statusBar.getActiveProfile(), ...(target.member ? ['-p', target.member] : [])];
      channel.appendLine(`> koloq ${args.join(' ')}`);
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Writing the OpenRPC document (koloq openrpc)…' },
        () => runKoloq(args, target.cwd));
      channel.append(result.stdout + result.stderr);
      const wrote = /^Wrote (.+)$/m.exec(result.stdout);
      if (result.code === 0 && wrote) {
        const file = path.resolve(target.cwd, wrote[1].trim());
        await vscode.window.showTextDocument(vscode.Uri.file(file));
        return file;
      }
      const said = (result.stderr.trim().split('\n').reverse().find(l => /^(error|warning|openrpc):/.test(l.trim())) ?? result.stderr.trim()).trim();
      if (result.code === 0) {
        vscode.window.showWarningMessage(said || 'koloq openrpc wrote no document.');
        return undefined;
      }
      const noSchemas = /openrpc: (\S+) writes no schema files/.exec(result.stderr);
      if (noSchemas) {
        const choice = await vscode.window.showErrorMessage(
          `${noSchemas[1]} writes no schema files: OpenRPC needs \`schemas = true\` in its [package].`, 'Add schemas = true', 'Cancel');
        if (choice === 'Add schemas = true' && await addSchemasKey(target.cwd)) {
          return vscode.commands.executeCommand<string | undefined>('koloq.package.openrpc');
        }
        return undefined;
      }
      channel.show(true);
      vscode.window.showErrorMessage(`koloq openrpc failed: ${said}`);
      return undefined;
    })
  );

  // `schemas = true` in the [package] of the koloq.toml nearest to `dir`, saved. False when
  // it has none (a virtual workspace: the member's own koloq.toml takes it).
  async function addSchemasKey(dir: string): Promise<boolean> {
    const manifest = findManifest(dir);
    if (!manifest) {
      return false;
    }
    const doc = await vscode.workspace.openTextDocument(manifest.manifestPath);
    const header = [...Array(doc.lineCount).keys()].find(i => /^\s*\[package\]\s*(#.*)?$/.test(doc.lineAt(i).text));
    if (header === undefined) {
      vscode.window.showErrorMessage(`${manifest.manifestPath} has no [package]: add schemas = true to the member's koloq.toml.`);
      return false;
    }
    const edit = new vscode.WorkspaceEdit();
    edit.insert(doc.uri, new vscode.Position(header + 1, 0), 'schemas = true\n');
    return await vscode.workspace.applyEdit(edit) && await doc.save();
  }

  // 8c. Check Interface Contract (koloq contract check, spec 6.34): the actor interfaces
  // against the highest published version at or below the manifest's.
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.contractCheck', async () => {
      await runKoloqCommand('contract', undefined, ['check']);
    })
  );

  // 9. Switch Build Profile
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.selectProfile', async () => {
      const current = statusBar.getActiveProfile();
      const selection = await vscode.window.showQuickPick(
        [
          { label: 'debug', description: 'Debug build with symbols and debug info', picked: current === 'debug' },
          { label: 'release', description: 'Optimized release build', picked: current === 'release' }
        ],
        { placeHolder: 'Select active Koloq build profile' }
      );
      if (selection) {
        statusBar.setActiveProfile(selection.label);
        vscode.window.showInformationMessage(`Active Koloq build profile set to: ${selection.label}`);
      }
    })
  );

  // 9b. Choose the workspace member build / run / test act on (-p).
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.selectMember', async () => {
      const manifest = findManifest();
      if (!manifest) {
        void vscode.window.showWarningMessage('No koloq.toml found: open a file of the workspace, then choose its member.');
        return;
      }
      const root = manifest.isWorkspace ? manifest.rootDir : findProjectRoot(manifest);
      const metadata = await loadMetadata(root);
      if (typeof metadata === 'string') {
        vscode.window.showErrorMessage(`koloq metadata: ${metadata}`);
        return;
      }
      const current = getSelectedMember(root);
      const items = [
        { label: 'Automatic', description: "the active file's member, else the whole workspace", member: undefined as string | undefined },
        ...metadata.packages.map(p => ({ label: p.name, description: `${p.version} · ${p.targets.join(', ')}`, member: p.name as string | undefined })),
      ].map(i => ({ ...i, picked: i.member === current }));
      const picked = await vscode.window.showQuickPick(items, { placeHolder: 'The member build, run and test act on' });
      if (picked) {
        await setSelectedMember(root, picked.member);
        statusBar.refresh();
      }
    })
  );

  // 9c. Run with arguments, remembered per package / member for Run and Debug.
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.runWithArgs', async () => {
      const manifest = findManifest();
      if (!manifest) {
        void vscode.window.showWarningMessage('No koloq.toml found: open a file of the package, then run it with arguments.');
        return;
      }
      const root = manifest.isWorkspace ? manifest.rootDir : findProjectRoot(manifest);
      const member = getSelectedMember(root);
      const text = await vscode.window.showInputBox({
        prompt: `Arguments of ${member ?? manifest.name} (quotes group, kept for Run and Debug)`,
        value: getRunArgsText(root, member),
        placeHolder: '--port 1883 --verbose',
      });
      if (text === undefined) {
        return;
      }
      await setRunArgsText(root, member, text);
      await runKoloqCommand('run', undefined, splitArgs(text));
    })
  );

  // 10. New Package (koloq new <name>)
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.new', async () => {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || folders.length === 0) {
        vscode.window.showErrorMessage('Open a workspace folder first to create a new package.');
        return;
      }

      const name = await vscode.window.showInputBox({
        prompt: 'Enter new package directory name',
        placeHolder: 'my_app'
      });
      if (!name) return;

      const langSelection = await vscode.window.showQuickPick(
        [
          { label: 'nx', description: 'High-level Koloq source (.kq) [Default]' },
          { label: 'kqa', description: 'Hand-crafted Koloq Assembly (.kqa)' }
        ],
        { placeHolder: 'Select package source language' }
      );
      if (!langSelection) return;

      const typeSelection = await vscode.window.showQuickPick(
        [
          { label: 'Application (kqx)', description: 'Scaffolds main.kq and executable target', lib: false },
          { label: 'Library (kqs)', description: 'Scaffolds lib.kq and static library target', lib: true }
        ],
        { placeHolder: 'Select package artifact target' }
      );
      if (!typeSelection) return;

      const args = [name, '--language', langSelection.label];
      if (typeSelection.lib) {
        args.push('--lib');
      }

      await runKoloqCommand('new', undefined, args);
      statusBar.refresh();
    })
  );

  // 11. Init package (koloq init [name])
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.init', async () => {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || folders.length === 0) {
        vscode.window.showErrorMessage('Open a folder in VS Code first to initialize a Koloq package.');
        return;
      }

      const name = await vscode.window.showInputBox({
        prompt: 'Package name (leave blank to use current folder name)',
        value: path.basename(folders[0].uri.fsPath)
      });

      const langSelection = await vscode.window.showQuickPick(
        [
          { label: 'nx', description: 'High-level Koloq source (.kq) [Default]' },
          { label: 'kqa', description: 'Hand-crafted Koloq Assembly (.kqa)' }
        ],
        { placeHolder: 'Select package language' }
      );
      if (!langSelection) return;

      const typeSelection = await vscode.window.showQuickPick(
        [
          { label: 'Application (kqx)', description: 'Scaffolds main.kq and targets = ["kqx"]', lib: false },
          { label: 'Library (kqs)', description: 'Scaffolds lib.kq and targets = ["kqs"]', lib: true }
        ],
        { placeHolder: 'Select package type' }
      );
      if (!typeSelection) return;

      const args: string[] = [];
      if (name) {
        args.push(name);
      }
      args.push('--language', langSelection.label);
      if (typeSelection.lib) {
        args.push('--lib');
      }

      await runKoloqCommand('init', undefined, args);
      statusBar.refresh();
    })
  );

  // 12. Add dependency: the wizard (index, members, git tags, folder), then koloq add
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.package.add', () => addDependency(channel))
  );

  // 13. Remove dependency (koloq remove <name>)
  context.subscriptions.push(
    // Kept for existing key bindings: the palette's "Remove Dependency" of the Packages view.
    vscode.commands.registerCommand('koloq.package.remove', () =>
      vscode.commands.executeCommand('koloq.packages.removeDependency'))
  );

  // 14. Run the package of the current file (koloq run)
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.runCurrentFile', async (uri?: vscode.Uri) => {
      let fileUri = uri;
      if (!fileUri && vscode.window.activeTextEditor) {
        fileUri = vscode.window.activeTextEditor.document.uri;
      }

      if (!fileUri || !fileUri.fsPath.endsWith('.kq')) {
        vscode.window.showWarningMessage('Open or select a Koloq (.kq) file to run.');
        return;
      }

      const activeEditor = vscode.window.activeTextEditor;
      if (activeEditor && activeEditor.document.uri.toString() === fileUri.toString() && activeEditor.document.isDirty) {
        await activeEditor.document.save();
      }
      const filePath = fileUri.fsPath;
      if (!findManifest(filePath)) {
        await offerInitialize(`${path.basename(filePath)} is not in a Koloq package (no koloq.toml): nothing to run.`);
        return;
      }
      await vscode.commands.executeCommand('koloq.package.run');
    })
  );

  async function offerInitialize(message: string): Promise<void> {
    const choice = await vscode.window.showWarningMessage(message, 'Initialize Package', 'Cancel');
    if (choice === 'Initialize Package') {
      await vscode.commands.executeCommand('koloq.package.init');
    }
  }

  // Helper to determine target for koloq-doc: `koloq doc` documents the package (or the
  // workspace member) of the active file into <target>/doc/, the target directory being
  // the one `koloq metadata` gives (it may be set by [build] target-dir).
  async function resolveDocTarget(): Promise<{ startDir: string; outputDir: string } | undefined> {
    const editor = vscode.window.activeTextEditor;
    const manifest = findManifest(editor?.document.uri.fsPath);
    if (!manifest) {
      return undefined;
    }
    const startDir = editor && editor.document.languageId === 'koloq'
      ? path.dirname(editor.document.uri.fsPath)
      : manifest.rootDir;
    const metadata = await loadMetadata(startDir);
    const targetDir = typeof metadata === 'object' ? metadata.target_dir : path.join(findProjectRoot(manifest), 'target');
    return { startDir, outputDir: path.join(targetDir, 'doc') };
  }

  // The index `koloq doc` wrote: index.html, or index.md with --format md.
  function docIndex(outputDir: string): string | undefined {
    return ['index.html', 'index.md'].map(f => path.join(outputDir, f)).find(f => fs.existsSync(f));
  }

  async function offerGenerate(): Promise<void> {
    const choice = await vscode.window.showInformationMessage(
      'Documentation not generated yet. Generate now?', 'Generate', 'Cancel');
    if (choice === 'Generate') {
      await vscode.commands.executeCommand('koloq.doc.generate');
    }
  }

  // 15. Generate Documentation
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.doc.generate', async () => {
      const target = await resolveDocTarget();
      if (!target) {
        await offerInitialize('No Koloq package (koloq.toml) to document.');
        return;
      }

      const config = vscode.workspace.getConfiguration('koloq');
      const args = ['doc', '-C', target.startDir, '--format', config.get<string>('doc.format', 'html')];
      if (config.get<boolean>('doc.includePrivate', false)) {
        args.push('--private');
      }
      if (config.get<boolean>('doc.includeDependencies', false)) {
        args.push('--deps');
      }

      docChannel.show(true);
      docChannel.appendLine(`[koloq doc] koloq ${args.join(' ')}`);
      docChannel.appendLine(`[koloq doc] Output directory: ${target.outputDir}`);

      const toolchain = resolveToolchain();

      await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: 'Generating Koloq Documentation (koloq doc)...',
          cancellable: false
        },
        () => new Promise<void>((resolve) => {
          const proc = cp.spawn(toolPath(toolchain, 'koloq'), args, {
            cwd: target.startDir,
            env: toolchain.env
          });

          let output = '';
          let errOutput = '';

          proc.stdout?.on('data', (d) => {
            const str = d.toString();
            output += str;
            docChannel.append(str);
          });

          proc.stderr?.on('data', (d) => {
            const str = d.toString();
            errOutput += str;
            docChannel.append(str);
          });

          proc.on('close', (code) => {
            if (code === 0) {
              if (errOutput.includes('no documented symbols found')) {
                vscode.window.showWarningMessage('koloq-doc: No documented symbols found. Make sure your .kq source has /# ... #/ doc-comments.');
              } else {
                vscode.window.showInformationMessage(
                  `koloq-doc generated in ${target.outputDir}`,
                  'Preview in Editor',
                  'Open in Browser'
                ).then(action => {
                  if (action === 'Preview in Editor') {
                    vscode.commands.executeCommand('koloq.doc.preview');
                  } else if (action === 'Open in Browser') {
                    vscode.commands.executeCommand('koloq.doc.openBrowser');
                  }
                });
              }
            } else {
              vscode.window.showErrorMessage(`koloq-doc generation failed with exit code ${code}. Check 'Koloq Doc' output.`);
            }
            resolve();
          });
        })
      );
    })
  );

  // 16. Preview Documentation in Webview
  let currentWebviewPanel: vscode.WebviewPanel | undefined;

  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.doc.preview', async () => {
      const target = await resolveDocTarget();
      if (!target) return;

      const indexPath = docIndex(target.outputDir);
      if (!indexPath) {
        await offerGenerate();
        return;
      }
      if (indexPath.endsWith('.md')) {
        await vscode.commands.executeCommand('markdown.showPreviewToSide', vscode.Uri.file(indexPath));
        return;
      }

      if (currentWebviewPanel) {
        currentWebviewPanel.reveal(vscode.ViewColumn.Beside);
      } else {
        currentWebviewPanel = vscode.window.createWebviewPanel(
          'koloqDocPreview',
          'Koloq Documentation Preview',
          vscode.ViewColumn.Beside,
          {
            enableScripts: true,
            localResourceRoots: [vscode.Uri.file(target.outputDir)]
          }
        );

        currentWebviewPanel.onDidDispose(() => {
          currentWebviewPanel = undefined;
        });
      }

      // Read index.html and rewrite asset links for webview
      let html = fs.readFileSync(indexPath, 'utf8');
      const baseUri = currentWebviewPanel.webview.asWebviewUri(vscode.Uri.file(target.outputDir)).toString();
      
      // Inject <base> tag to resolve all relative scripts, styles, and links seamlessly
      if (html.includes('<head>')) {
        html = html.replace('<head>', `<head><base href="${baseUri}/">`);
      } else {
        html = `<base href="${baseUri}/">${html}`;
      }

      currentWebviewPanel.webview.html = html;
    })
  );

  // 17. Open koloq-doc in External Browser
  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.doc.openBrowser', async () => {
      const target = await resolveDocTarget();
      if (!target) return;

      const indexPath = docIndex(target.outputDir);
      if (!indexPath) {
        await offerGenerate();
        return;
      }

      await vscode.env.openExternal(vscode.Uri.file(indexPath));
    })
  );
}
