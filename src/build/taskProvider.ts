// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { findManifest, resolveToolchain, toolPath, definedEnv } from './resolver';
import { loadMetadata } from '../packages/metadata';

export interface KoloqTaskDefinition extends vscode.TaskDefinition {
  type: 'koloq';
  command: string; // 'build' | 'run' | 'test' | 'clean' | 'lock' | 'update' | 'env' | 'tree'
  profile?: string;
  features?: string[];
  locked?: boolean;
  offline?: boolean;
  package?: string;
  /** A workspace member: `-p <member>` (spec koloq 1.3). */
  member?: string;
  /** `exec`: the tool to run (spec koloq 6.24). */
  tool?: string;
  args?: string[];
}

export class KoloqTaskProvider implements vscode.TaskProvider {
  public static readonly koloqType = 'koloq';

  public async provideTasks(): Promise<vscode.Task[]> {
    const tasks: vscode.Task[] = [];
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders || workspaceFolders.length === 0) {
      return tasks;
    }

    for (const folder of workspaceFolders) {
      const manifest = findManifest(folder.uri.fsPath);
      if (manifest) {
        // We are in a koloq project/workspace!
        tasks.push(this.createKoloqTask(
          folder,
          { type: 'koloq', command: 'build', profile: 'debug' },
          'build',
          vscode.TaskGroup.Build
        ));

        tasks.push(this.createKoloqTask(
          folder,
          { type: 'koloq', command: 'build', profile: 'release' },
          'build (release)'
        ));

        tasks.push(this.createKoloqTask(
          folder,
          { type: 'koloq', command: 'test' },
          'test',
          vscode.TaskGroup.Test
        ));

        tasks.push(this.createKoloqTask(
          folder,
          { type: 'koloq', command: 'run' },
          'run'
        ));

        tasks.push(this.createKoloqTask(
          folder,
          { type: 'koloq', command: 'clean' },
          'clean',
          vscode.TaskGroup.Clean
        ));

        tasks.push(this.createKoloqTask(
          folder,
          { type: 'koloq', command: 'env', args: ['doctor'] },
          'env doctor'
        ));

        // One `exec <tool>` per tool a package declares (spec koloq 2.14, 6.24), run in
        // that package's directory; `(<package>)` in a workspace.
        const metadata = await loadMetadata(manifest.rootDir);
        if (typeof metadata === 'object') {
          const several = metadata.packages.length > 1;
          for (const pkg of metadata.packages) {
            for (const tool of pkg.tools ?? []) {
              tasks.push(this.createKoloqTask(
                folder,
                { type: 'koloq', command: 'exec', tool: tool.name, ...(several ? { member: pkg.name } : {}) },
                several ? `exec ${tool.name} (${pkg.name})` : `exec ${tool.name}`,
                undefined,
                pkg.dir
              ));
            }
          }
        }
      }
    }

    return tasks;
  }

  public resolveTask(task: vscode.Task): vscode.Task | undefined {
    const definition = task.definition;
    if (definition.type === KoloqTaskProvider.koloqType) {
      const folder = task.scope as vscode.WorkspaceFolder || (vscode.workspace.workspaceFolders ? vscode.workspace.workspaceFolders[0] : undefined);
      if (!folder) return undefined;
      return this.createKoloqTask(folder, definition as KoloqTaskDefinition, task.name, task.group);
    }
    return undefined;
  }

  public createKoloqTask(
    folder: vscode.WorkspaceFolder,
    definition: KoloqTaskDefinition,
    name: string,
    group?: vscode.TaskGroup,
    cwd?: string
  ): vscode.Task {
    const toolchain = resolveToolchain();
    const args: string[] = [];

    // Command
    args.push(definition.command);

    // Profile
    if (definition.profile) {
      if (definition.profile === 'release') {
        args.push('--release');
      } else {
        args.push('--profile', definition.profile);
      }
    }

    // Features
    if (definition.features && definition.features.length > 0) {
      args.push('--features', definition.features.join(','));
    }

    // Flags
    if (definition.locked) {
      args.push('--locked');
    }
    if (definition.offline) {
      args.push('--offline');
    }

    // Sub-member directory
    if (definition.package) {
      args.push('-C', definition.package);
    }

    // A workspace member, before a run's `--`
    if (definition.member) {
      args.push('-p', definition.member);
    }

    // `exec`: the tool, its arguments after `--`
    if (definition.command === 'exec' && definition.tool) {
      args.push(definition.tool);
    }

    // Trailing program args (e.g. for run)
    if (definition.args && definition.args.length > 0) {
      if (definition.command === 'run' || definition.command === 'exec') {
        args.push('--', ...definition.args);
      } else {
        args.push(...definition.args);
      }
    }

    const execution = new vscode.ProcessExecution(toolPath(toolchain, 'koloq'), args, {
      cwd: cwd || findManifest(folder.uri.fsPath)?.rootDir || folder.uri.fsPath,
      env: definedEnv(toolchain.env)
    });

    const task = new vscode.Task(
      definition,
      folder,
      name,
      'koloq',
      execution,
      ['$koloq', '$kqc']
    );

    if (group) {
      task.group = group;
    }

    return task;
  }
}
