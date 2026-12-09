// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseCompilerOutput } from '../../build/diagnostics';
import { runKoloq } from '../../build/resolver';
import { KoloqTaskProvider } from '../../build/taskProvider';
import type { KoloqApi } from '../../extension';
import { validateManifest } from '../../manifest/validate';
import { splitArgs, toolTask } from '../../packages/packagesView';
import type { PackagesNode, PackagesProvider } from '../../packages/packagesView';

/**
 * Tools from packages (spec koloq 2.14, 6.24): `[tool-dependencies]` and the
 * build steps checked in `koloq.toml`, a tool `gen` (with a library `json` of its own
 * graph) under its package in the Packages view, and the task `koloq exec` runs it with.
 */
suite('Tools', () => {
  let provider: PackagesProvider;
  let root: string;

  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const label = (n: PackagesNode) => provider.getTreeItem(n).label as string;
  const description = (n: PackagesNode) => provider.getTreeItem(n).description as string;
  const messages = (text: string) => validateManifest(text).map(p => p.message);
  const HEAD = '[package]\nname = "app"\nversion = "0.1.0"\n\n[tool-dependencies]\ngen = { path = "../gen" }\n';

  suiteSetup(async () => {
    const api = await vscode.extensions.getExtension<KoloqApi>('koloq.koloq-vscode')!.activate();
    provider = api.packages;
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-tools-')));
    write('json/koloq.toml', '[package]\nname = "json"\nversion = "1.1.0"\ntargets = ["kqs"]\n');
    write('json/src/json.kq', 'module json\n\nexport fn v() -> int32 {\n    return 1\n}\n');
    write('gen/koloq.toml', '[package]\nname = "gen"\nversion = "1.2.0"\n\n[dependencies]\njson = { path = "../json" }\n');
    write('gen/src/main.kq', 'program gen\n\nimport io\nimport json\n\nfn main() {\n    io.println("gen {json.v()}")\n}\n');
    write('app/koloq.toml', HEAD + '\n[[build.before]]\ntool = "gen"\nargs = ["x"]\noutputs = ["src/x.kq"]\n');
    write('app/src/main.kq', 'program app\n\nfn main() {\n}\n');
  });

  test('koloq.toml: the tools and the steps are checked as koloq reads them', () => {
    assert.deepStrictEqual(messages(HEAD + '\n[[build.before]]\ntool = "gen"\noutputs = ["src/x.kq"]\n'), []);
    assert.deepStrictEqual(messages(HEAD.replace('{ path = "../gen" }', '{ path = "../gen", optional = true }')),
      ["tool 'gen': 'optional' does not apply to a tool"]);
    assert.deepStrictEqual(messages(HEAD + '\n[[build.before]]\ntool = "ghost"\noutputs = ["x"]\n'),
      ["[[build.before]] #1: tool 'ghost' is not declared in [tool-dependencies]"]);
    assert.deepStrictEqual(messages(HEAD + '\n[[build.before]]\ntool = "gen"\n'),
      ['[[build.before]] #1: outputs is required: what the step writes in the package']);
    assert.deepStrictEqual(messages(HEAD + '\n[[build.after]]\ntool = "gen"\noutputs = ["../x"]\ncwd = "."\n'), [
      "[[build.after]] #1: outputs must be relative paths inside the target directory, got '../x'",
      "[[build.after]] #1: unknown key 'cwd' (expected 'tool', 'args', 'inputs', 'outputs')",
    ]);
    // A virtual root declares tools, no steps.
    assert.deepStrictEqual(messages('[workspace]\nmembers = []\n\n[tool-dependencies]\ngen = "1.0"\n'), []);
  });

  test('the Packages view shows the tool, its locked graph, and runs it with koloq exec', async () => {
    const app = path.join(root, 'app');
    const lock = await runKoloq(['lock'], app);
    assert.strictEqual(lock.code, 0, lock.stderr);
    await provider.refresh(app);
    const pkg = provider.getChildren().find(n => label(n) === 'app')!;
    const tool = provider.getChildren(pkg).find(n => n.kind === 'tool')!;
    assert.deepStrictEqual([label(tool), description(tool)], ['gen', 'tool · 1.2.0 · ../gen']);
    assert.strictEqual(provider.getTreeItem(tool).contextValue, 'koloqTool');
    assert.match((provider.getTreeItem(tool).tooltip as vscode.MarkdownString).value, /Run by the build steps: \[\[build\.before\]\]/);
    // Its graph, not the project's.
    const [json] = provider.getChildren(tool);
    assert.deepStrictEqual([label(json), description(json)], ['json', '1.1.0']);

    assert.deepStrictEqual(splitArgs('-o "a b" \'c\' d'), ['-o', 'a b', 'c', 'd']);
    const task = toolTask('gen', (pkg as Extract<PackagesNode, { kind: 'package' }>).pkg, provider.current(), ['--x']);
    const execution = task.execution as vscode.ProcessExecution;
    assert.deepStrictEqual(execution.args, ['exec', 'gen', '--', '--x']);
    assert.strictEqual(execution.options?.cwd, app);
  });

  test('a task per tool, and a failing step placed in koloq.toml', () => {
    const folder: vscode.WorkspaceFolder = { uri: vscode.Uri.file(root), name: 'tools', index: 0 };
    const task = new KoloqTaskProvider().createKoloqTask(folder,
      { type: 'koloq', command: 'exec', tool: 'gen', member: 'a', args: ['x'] }, 'exec gen (a)', undefined, root);
    assert.deepStrictEqual((task.execution as vscode.ProcessExecution).args, ['exec', '-p', 'a', 'gen', '--', 'x']);
    const manifest = path.join(root, 'app', 'koloq.toml');
    const [d] = parseCompilerOutput(`error: ${manifest}:9:9: build step 'gen' of app failed (exit 3)`, root);
    assert.deepStrictEqual([d.file, d.line, d.column, d.message], [manifest, 8, 8, "build step 'gen' of app failed (exit 3)"]);
  });
});
