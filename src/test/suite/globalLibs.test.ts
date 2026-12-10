// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../../build/resolver';
import type { KoloqApi } from '../../extension';
import { allowGlobalLibsEdit, ImportFixProvider } from '../../packages/importFix';
import type { PackagesNode, PackagesProvider } from '../../packages/packagesView';
import { toolchainNames } from '../../build/cliNames';

/**
 * Global libraries (spec koloq 2.8): a library `geometry.kqs` in a temporary
 * `KOLOQ_LIB_DIR`, imported by `app`, which allows it, and by `strict`, which does not.
 */
suite('Global libraries', () => {
  let provider: PackagesProvider;
  let root: string;
  let libs: string;
  const saved = process.env.KOLOQ_LIB_DIR;

  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const label = (n: PackagesNode) => provider.getTreeItem(n).label as string;
  const description = (n: PackagesNode) => provider.getTreeItem(n).description as string;
  const appNode = () => provider.getChildren().find(n => label(n) === 'app')!;
  const program = (name: string) => `program ${name}\n\nimport io\nimport geometry\n\nfn main() {\n    io.println("{geometry.area(3, 4)}")\n}\n`;

  suiteSetup(async () => {
    const api = await vscode.extensions.getExtension<KoloqApi>('koloq.koloq-vscode')!.activate();
    provider = api.packages;
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-globals-')));
    write('geometry/koloq.toml', '[package]\nname = "geometry"\nversion = "0.1.0"\ntargets = ["kqs"]\n');
    write('geometry/src/geometry.kq', 'module geometry\n\nexport fn area(w : int32, h : int32) -> int32 {\n    return w * h\n}\n');
    assert.strictEqual((await runKoloq(['build'], path.join(root, 'geometry'))).code, 0);
    libs = path.join(root, 'libs');
    fs.mkdirSync(libs);
    fs.copyFileSync(path.join(root, 'geometry/target/debug/geometry.kqs'), path.join(libs, 'geometry.kqs'));
    process.env.KOLOQ_LIB_DIR = libs;
    write('app/koloq.toml', '[package]\nname = "app"\nversion = "0.1.0"\n\n[resolution]\nallow_global_libs = true\n');
    write('app/src/main.kq', program('app'));
    write('strict/koloq.toml', '[package]\nname = "strict"\nversion = "0.1.0"\n');
    write('strict/src/main.kq', program('strict'));
  });

  suiteTeardown(() => {
    if (saved === undefined) {
      delete process.env.KOLOQ_LIB_DIR;
    } else {
      process.env.KOLOQ_LIB_DIR = saved;
    }
  });

  test('the edit that allows them, whatever the manifest holds', () => {
    const apply = (text: string) => {
      const e = allowGlobalLibsEdit(text)!;
      return text.slice(0, e.offset) + e.text + text.slice(e.offset + e.length);
    };
    assert.strictEqual(apply('[package]\nname = "a"\n'), '[package]\nname = "a"\n\n[resolution]\nallow_global_libs = true\n');
    assert.strictEqual(apply('[resolution]\nallow_global_libs = false\n'), '[resolution]\nallow_global_libs = true\n');
    assert.strictEqual(apply('[resolution]\n\n[features]\n'), '[resolution]\nallow_global_libs = true\n\n[features]\n');
    assert.strictEqual(allowGlobalLibsEdit('resolution = { }\n'), undefined);
  });

  test('the Packages view shows them under the package, with the state of their file', async () => {
    assert.strictEqual((await runKoloq(['lock'], path.join(root, 'app'))).code, 0);
    await provider.refresh(path.join(root, 'app'));
    const [geometry] = provider.getChildren(appNode());
    assert.deepStrictEqual([label(geometry), description(geometry)], ['geometry', 'global · KOLOQ_LIB_DIR']);
    // Another file than the one locked: changed; then gone: missing.
    fs.appendFileSync(path.join(libs, 'geometry.kqs'), Buffer.from([0]));
    await provider.refresh(path.join(root, 'app'));
    assert.strictEqual(description(provider.getChildren(appNode())[0]), 'global · KOLOQ_LIB_DIR · changed');
    const copy = path.join(root, 'geometry.kqs');
    fs.renameSync(path.join(libs, 'geometry.kqs'), copy);
    try {
      await provider.refresh(path.join(root, 'app'));
      const node = provider.getChildren(appNode())[0];
      assert.strictEqual(description(node), 'global · KOLOQ_LIB_DIR · missing');
    } finally {
      fs.renameSync(copy, path.join(libs, 'geometry.kqs'));
    }
  });

  test('an import refused gets "Allow global libraries", after which it builds', async () => {
    const result = await runKoloq(['build', ...(await toolchainNames()).jsonEvents], path.join(root, 'strict'));
    assert.notStrictEqual(result.code, 0);
    // The events are on stderr (spec koloq 6.10).
    const event = result.stderr.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l))
      .find(e => e.reason === 'diagnostic');
    assert.ok(event, result.stdout + result.stderr);
    assert.strictEqual(event.file, path.join(root, 'strict/src/main.kq'));
    assert.strictEqual(event.line, 4);
    const main = await vscode.workspace.openTextDocument(event.file);
    const diagnostic = new vscode.Diagnostic(new vscode.Range(event.line - 1, event.column - 1, event.line - 1, event.column + 7), event.message);
    const actions = await new ImportFixProvider().provideCodeActions(main, diagnostic.range,
      { diagnostics: [diagnostic], only: undefined, triggerKind: vscode.CodeActionTriggerKind.Invoke });
    assert.deepStrictEqual(actions.map(a => a.title),
      ['Allow global libraries in strict ([resolution] allow_global_libs = true)', 'Add a dependency for `geometry`…']);
    assert.ok(await vscode.workspace.applyEdit(actions[0].edit!));
    const manifest = vscode.workspace.textDocuments.find(d => d.uri.fsPath === path.join(root, 'strict/koloq.toml'))!;
    assert.ok(await manifest.save());
    assert.match(fs.readFileSync(path.join(root, 'strict/koloq.toml'), 'utf8'), /\[resolution\]\nallow_global_libs = true\n/);
    const built = await runKoloq(['build'], path.join(root, 'strict'));
    assert.strictEqual(built.code, 0, built.stderr);
    assert.match(built.stderr, /strict uses global libraries \(geometry\)/);
  });
});
