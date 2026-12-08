// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { toolSetting, resolveToolchain, toolPath, definedEnv } from '../build/resolver';

let debugOutputChannel: vscode.OutputChannel | undefined;

export function getDebugOutputChannel(): vscode.OutputChannel {
  if (!debugOutputChannel) {
    debugOutputChannel = vscode.window.createOutputChannel('Koloq Debug');
  }
  return debugOutputChannel;
}

/**
 * Factory for the Debug Adapter: the native DAP server of the C VM
 * (`koloq-dap`, i.e. `kqvm-dbg --dap-server`), started with the VM options
 * and the environment `koloq run --print --json` gave for the program
 * (`vmArgs`, `env`, set by KoloqDebugConfigurationProvider). The program runs inside
 * the adapter's process, so the adapter's environment and directory are its own.
 */
export class KoloqDebugAdapterDescriptorFactory implements vscode.DebugAdapterDescriptorFactory {
  createDebugAdapterDescriptor(
    session: vscode.DebugSession
  ): vscode.ProviderResult<vscode.DebugAdapterDescriptor> {
    const channel = getDebugOutputChannel();
    const config = vscode.workspace.getConfiguration('koloq');
    const toolchain = resolveToolchain();
    const adapter = toolSetting(config.get<string>('debug.adapterPath', ''), 'koloq-dap') || toolPath(toolchain, 'koloq-dap');
    const args: string[] = session.configuration.vmArgs || [];
    const env = { ...definedEnv(toolchain.env), ...(session.configuration.env || {}) };
    const cwd: string | undefined = session.configuration.cwd;

    channel.appendLine(`[Koloq Debug] Starting Debug Session: ${session.name}`);
    channel.appendLine(`[Koloq Debug] Adapter: ${adapter} ${args.join(' ')}`);
    channel.appendLine(`[Koloq Debug] Working directory: ${cwd}`);
    channel.appendLine(`[Koloq Debug] Program: ${session.configuration.program}`);

    return new vscode.DebugAdapterExecutable(adapter, args, { cwd, env });
  }
}
