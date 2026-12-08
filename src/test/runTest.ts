// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import { runTests } from '@vscode/test-electron';

/**
 * Integration tests: a real VS Code (the installed one, or KOLOQ_TEST_VSCODE) with the
 * extension under development, on the test-fixtures/hello package. The Koloq toolchain is
 * the one of the environment (KOLOQ_STD_BIN, koloq.source) or of KOLOQ_TEST_CLI_PATH.
 */
async function main(): Promise<void> {
  const extensionDevelopmentPath = path.resolve(__dirname, '../../');
  const extensionTestsPath = path.resolve(__dirname, './suite/index');
  const workspace = path.resolve(extensionDevelopmentPath, 'test-fixtures', 'hello');
  // Started from a VS Code terminal, the environment is that of its extension host:
  // ELECTRON_RUN_AS_NODE would run the test VS Code as plain Node, and VSCODE_IPC_HOOK
  // would hand the launch to the running VS Code instead of starting a new one.
  for (const name of Object.keys(process.env)) {
    if (name === 'ELECTRON_RUN_AS_NODE' || name.startsWith('VSCODE_')) {
      delete process.env[name];
    }
  }
  try {
    await runTests({
      vscodeExecutablePath: process.env.KOLOQ_TEST_VSCODE || '/usr/share/code/code',
      extensionDevelopmentPath,
      extensionTestsPath,
      launchArgs: [workspace, '--disable-extensions', '--skip-welcome', '--disable-workspace-trust']
    });
  } catch (err) {
    console.error('Integration tests failed:', err);
    process.exit(1);
  }
}

main();
