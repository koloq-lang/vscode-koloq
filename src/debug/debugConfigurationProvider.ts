// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import * as fs from 'fs';
import * as vscode from 'vscode';
import { findManifest, findProjectRoot, runKqapp, runKoloq } from '../build/resolver';
import { getRunArgsText, getSelectedMember, splitArgs } from '../build/runArgs';
import { getDebugOutputChannel } from './debugAdapterFactory';
import { updateDiagnosticsFromCompilerOutput } from '../build/diagnostics';
import { toolchainNames } from '../build/cliNames';

/** What `koloq run --print --json` writes (spec koloq 6.12, rule 5). */
interface RunPrint {
  schema_version: number;
  vm: string;
  vm_args: string[];
  program: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Package name → directory of its sources : for `sourceRoots`. */
  source_roots?: Record<string, string>;
  /** `kqapp run`: the variables it takes out of the environment (spec kqapp 2.2 rule 4). */
  env_remove?: string[];
}

/**
 * The launch of an application (B14): `kqapp run <kqp> [options] --print --json`.
 * A secret comes masked (`<secret>`): it is left out, so that the program inherits it from
 * the environment the adapter starts in; a variable `kqapp run` removes is set empty.
 */
export function launchOfKqp(launch: RunPrint): { env: Record<string, string> } {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(launch.env)) {
    if (v !== '<secret>') {
      env[k] = v;
    }
  }
  for (const k of launch.env_remove ?? []) {
    env[k] = '';
  }
  return { env };
}

export class KoloqDebugConfigurationProvider implements vscode.DebugConfigurationProvider {
  /**
   * Provides initial debug configurations when creating launch.json.
   */
  provideDebugConfigurations(
    folder?: vscode.WorkspaceFolder
  ): vscode.ProviderResult<vscode.DebugConfiguration[]> {
    const manifest = findManifest(folder?.uri.fsPath);
    const configs: vscode.DebugConfiguration[] = [{
      type: 'koloq',
      request: 'launch',
      name: 'Koloq: Debug Current File',
      program: '${file}',
      stopOnEntry: false
    }];

    if (manifest) {
      configs.push({
        type: 'koloq',
        request: 'launch',
        name: `Koloq: Debug Project (${manifest.name})`,
        program: '${workspaceFolder}',
        profile: 'debug',
        stopOnEntry: false
      });
    }

    return configs;
  }

  /**
   * F5 without launch.json: debug the package of the active file, or of the folder.
   */
  resolveDebugConfiguration(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration
  ): vscode.ProviderResult<vscode.DebugConfiguration> {
    if (!config.type && !config.request && !config.name) {
      const editor = vscode.window.activeTextEditor;
      config.type = 'koloq';
      config.request = 'launch';
      if (editor && editor.document.languageId === 'koloq') {
        config.name = 'Koloq: Debug Current File';
        config.program = '${file}';
      } else if (folder) {
        config.name = 'Koloq: Debug Project';
        config.program = '${workspaceFolder}';
      } else {
        vscode.window.showErrorMessage('No active Koloq file or package to debug.');
        return undefined;
      }
    }
    if (config.stopOnEntry === undefined) {
      config.stopOnEntry = vscode.workspace.getConfiguration('koloq').get<boolean>('debug.stopOnEntry', false);
    }
    if (!config.cwd) {
      config.cwd = folder ? folder.uri.fsPath : undefined;
    }
    return config;
  }

  /**
   * Resolves what to debug, once VS Code has substituted ${file}, ${workspaceFolder}...:
   * - a `.kqx`: debugged as it is, its `.kqd` libraries searched beside it;
   * - a `.kq` file or a directory of a package: `koloq run --print --json` builds the
   *   package (the member the file is in, in a workspace) and says how `run` would
   *   start its program — the program, its arguments, directory, VM options and
   *   variables — which the adapter then starts exactly that way.
   */
  async resolveDebugConfigurationWithSubstitutedVariables(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration
  ): Promise<vscode.DebugConfiguration | undefined> {
    const channel = getDebugOutputChannel();
    if (config.kqp) {
      return this.resolveKqp(folder, config, channel);
    }
    const program: string = config.program || '';
    const cwd: string = config.cwd || (folder ? folder.uri.fsPath : path.dirname(program));

    if (program.endsWith('.kqx')) {
      if (!fs.existsSync(program)) {
        vscode.window.showErrorMessage(`Koloq executable not found: ${program}`);
        return undefined;
      }
      // A program built from files of no package (`kqc hello.kq`) names them by their
      // path alone: the adapter finds them under the root "" of sourceRoots. It is the
      // directory the configuration names, else the open Koloq file's, else the
      // workspace folder or the program's.
      const editor = vscode.window.activeTextEditor?.document;
      const openDir = editor && editor.uri.scheme === 'file' && editor.fileName.endsWith('.kq')
        ? path.dirname(editor.fileName) : undefined;
      config.sourceRoots = config.sourceRoots || { '': config.cwd || openDir || cwd };
      config.cwd = cwd;
      config.vmArgs = config.vmArgs || ['-l', path.dirname(program)];
      return config;
    }

    const startDir = program && fs.existsSync(program) && fs.statSync(program).isDirectory()
      ? program
      : path.dirname(program || cwd);
    const manifest = findManifest(startDir);
    if (!manifest) {
      vscode.window.showErrorMessage(`${program || startDir} is not in a Koloq package (no koloq.toml): nothing to debug.`);
      return undefined;
    }

    // Diagnostics as events (spec koloq 6.10) for the Problems panel: with `--print`, `--json`
    // gives them as well as the plan; a toolchain of the earlier names asks them apart.
    const events = (await toolchainNames()).jsonEvents;
    const args = ['run', '-C', startDir, '--print', '--json', ...events.filter(a => a !== '--json')];
    const profile: string = config.profile || 'debug';
    if (profile === 'release') {
      args.push('--release');
    } else {
      args.push('--profile', profile);
    }
    // No arguments in the configuration: those remembered for Run.
    if (config.args === undefined) {
      const root = manifest.isWorkspace ? manifest.rootDir : findProjectRoot(manifest);
      config.args = splitArgs(getRunArgsText(root, getSelectedMember(root)));
    }
    args.push('--', ...(config.args || []));

    channel.appendLine(`[Koloq Debug] koloq ${args.join(' ')} (in ${cwd})`);
    let result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Building ${manifest.name} for debugging...` },
      () => runKoloq(args, cwd)
    );
    if (result.code !== 0 && /--message-format/.test(result.stderr)) {
      // A koloq older than --message-format: its lines are read instead.
      args.splice(args.indexOf('--message-format'), 2);
      result = await runKoloq(args, cwd);
    }
    updateDiagnosticsFromCompilerOutput(result.stderr, manifest.rootDir, program.endsWith('.kq') ? program : undefined);
    if (result.code !== 0) {
      channel.appendLine(result.stderr);
      channel.show(true);
      vscode.window.showErrorMessage(`Building ${manifest.name} failed: see the Problems panel and the 'Koloq Debug' output.`);
      return undefined;
    }

    let launch: RunPrint;
    try {
      launch = JSON.parse(result.stdout);
    } catch {
      channel.appendLine(`[Koloq Debug] Unexpected output of koloq run --print --json:\n${result.stdout}`);
      vscode.window.showErrorMessage('koloq is too old for the debugger: it needs `koloq run --print --json`.');
      return undefined;
    }

    config.program = launch.program;
    config.args = launch.args;
    config.cwd = launch.cwd;
    config.vmArgs = launch.vm_args;
    config.env = launch.env;
    // The debug information names each file by its package and its path from that
    // package's sources: the adapter finds the files through these roots.
    config.sourceRoots = config.sourceRoots || launch.source_roots;
    return config;
  }

  /** An application (`"kqp"` in launch.json, B14): what `kqapp run` would start. */
  private async resolveKqp(
    folder: vscode.WorkspaceFolder | undefined,
    config: vscode.DebugConfiguration,
    channel: vscode.OutputChannel
  ): Promise<vscode.DebugConfiguration | undefined> {
    const cwd: string = config.cwd || (folder ? folder.uri.fsPath : process.cwd());
    const args = ['run', String(config.kqp), ...(config.kqpOptions || []), '--print', '--json', '--', ...(config.args || [])];
    channel.appendLine(`[Koloq Debug] kqapp ${args.join(' ')} (in ${cwd})`);
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Fetching ${config.kqp} for debugging...` },
      () => runKqapp(args, cwd));
    if (result.code !== 0) {
      channel.appendLine(result.stderr);
      channel.show(true);
      vscode.window.showErrorMessage(`kqapp run: ${result.stderr.trim().split('\n').pop()?.replace(/^error: /, '')}`);
      return undefined;
    }
    let launch: RunPrint;
    try {
      launch = JSON.parse(result.stdout);
    } catch {
      vscode.window.showErrorMessage('kqapp is too old to debug an application: it needs `kqapp run --print --json`.');
      return undefined;
    }
    config.program = launch.program;
    config.args = launch.args;
    config.cwd = launch.cwd;
    config.vmArgs = launch.vm_args;
    config.env = launchOfKqp(launch).env;
    config.sourceRoots = config.sourceRoots || launch.source_roots;
    return config;
  }
}
