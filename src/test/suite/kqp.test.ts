// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { runKoloq } from '../../build/resolver';
import type { KoloqApi } from '../../extension';
import { billOfMaterials, describeKqp, packedArchive, readKqp, summary } from '../../packages/kqp';

/** Built packages, `.kqp` (spec koloq chapter 9). */
suite('Built packages (.kqp)', () => {
  let root = '';
  const window = vscode.window as any;
  const saved = { pick: window.showQuickPick, info: window.showInformationMessage, save: window.showSaveDialog };

  suiteSetup(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-kqp-')));
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'resources'));
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "boxed"\nversion = "0.3.0"\ntargets = ["kqs"]\n');
    fs.writeFileSync(path.join(root, 'src', 'boxed.kq'), 'module boxed\n\n/# One. @returns 1. #/\nexport fn one() -> int32 {\n    return 1\n}\n');
    fs.writeFileSync(path.join(root, 'resources', 'data.txt'), 'data\n');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'src', 'boxed.kq')));
  });

  teardown(() => {
    window.showQuickPick = saved.pick;
    window.showInformationMessage = saved.info;
    window.showSaveDialog = saved.save;
  });

  suiteTeardown(() => fs.rmSync(root, { recursive: true, force: true }));

  test('the archive event of pack --message-format json', () => {
    const stderr = '{"reason":"compiling","package":"boxed","version":"0.3.0"}\n'
      + '{"reason":"artifact","package":"boxed","version":"0.3.0","kind":"kqp","path":"/t/boxed-0.3.0.kqp","member":false,"sha256":"ab"}\n';
    assert.deepStrictEqual(packedArchive(stderr), { path: '/t/boxed-0.3.0.kqp', sha256: 'ab' });
    assert.strictEqual(packedArchive('error: nothing\n'), undefined);
  });

  test('"Pack Package…" makes the .kqp, which reads back', async function () {
    this.timeout(180000);
    let told = '';
    window.showQuickPick = async (items: readonly vscode.QuickPickItem[], options?: vscode.QuickPickOptions) => {
      const list = await items;
      return options?.canPickMany ? [] : list.find(i => i.label === 'release');
    };
    window.showInformationMessage = async (message: string) => { told = message; return undefined; };
    await vscode.commands.executeCommand('koloq.package.pack');
    const archive = path.join(root, 'target', 'pack', 'boxed-0.3.0.kqp');
    assert.ok(fs.existsSync(archive), `no ${archive}`);
    assert.match(told, /^Packed boxed-0\.3\.0\.kqp \(sha256:[0-9a-f]{12}…\)$/);
    const names = readKqp(archive).map(e => e.name);
    assert.deepStrictEqual(names, ['kqp.toml', 'koloq.toml', 'lib/boxed.kqs', 'resources/data.txt', 'sbom.cdx.json']);
    const text = describeKqp(archive);
    assert.match(text, /name = "boxed"\nversion = "0\.3\.0"\nprofile = "release"/);
    assert.match(text, /lib\/boxed\.kqs  \(\d+ bytes\)/);
    assert.match(text, /# Not signed\./);
    // its bill of materials (9.14), counted as kqapp verify counts it, then each component
    assert.match(text, /^# Bill of materials \(sbom\.cdx\.json\): 1 components, licenses: MIT OR Apache-2\.0 — "Koloq: Show Bill of Materials" opens it\n#   std \S+ \(MIT OR Apache-2\.0\)\n/m);
  });

  test('"Show Bill of Materials" opens its sbom.cdx.json read-only, as JSON', async () => {
    await vscode.commands.executeCommand('koloq.kqp.showSbom', vscode.Uri.file(path.join(root, 'target', 'pack', 'boxed-0.3.0.kqp')));
    const editor = vscode.window.activeTextEditor;
    assert.strictEqual(editor?.document.uri.scheme, 'kqp');
    assert.strictEqual(editor?.document.uri.query, 'sbom.cdx.json');
    assert.strictEqual(editor?.document.languageId, 'json');
    assert.strictEqual(JSON.parse(editor?.document.getText() ?? '').bomFormat, 'CycloneDX');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });

  test('the schema files, the policies, the reserved table, and a bill that is not CycloneDX (9.3 rules 4 bis and 4 ter)', () => {
    const toml = 'format = 1\n\n[contents]\nsbom = "sbom.cdx.json"\nschema = ["schema/zlog.json", "schema/zlog.sink.json"]\n\n'
      + `[[policy]]\nname = "acme"\nsource = "package:policies/acme.policy.toml"\nchecksum = "sha256:${'ab'.repeat(32)}"\n\n`
      + '[[policy]]\nname = "mesh"\nsource = "std:mesh"\nchecksum = "sha256:9b01"\n\n[schemas]\n';
    assert.deepStrictEqual(summary(toml).slice(1), [
      '# Schema files of its actor interfaces (9.13): schema/zlog.json, schema/zlog.sink.json',
      '# Built under the policies (koloq 2.17), signed with it, applied again by koloq verify-build:',
      '#   acme — package:policies/acme.policy.toml (sha256:abababababab…)',
      '#   mesh — std:mesh (sha256:9b01…)',
      '# [schemas] is reserved for the policies\' configuration schemas: kept, not read by this toolchain.',
      '']);
    const entry = (data: string) => [{ name: 'sbom.cdx.json', data: Buffer.from(data) }];
    assert.deepStrictEqual(billOfMaterials(entry('{"bomFormat":"SPDX"}')), ['# Bill of materials: sbom.cdx.json is not a CycloneDX document', '']);
    assert.match(billOfMaterials(entry('{'))[0], /^# Bill of materials: sbom\.cdx\.json is not JSON/);
    assert.deepStrictEqual(billOfMaterials([]), []);
    assert.deepStrictEqual(billOfMaterials(entry(JSON.stringify({
      bomFormat: 'CycloneDX', metadata: { component: { name: 'app', licenses: [{ expression: 'MIT' }] } },
      components: [{ name: 'zlog', version: '1.4.0', licenses: [{ license: { id: 'Apache-2.0' } }] }, { name: 'std', version: '1.0.0' }],
    }))), [
      '# Bill of materials (sbom.cdx.json): 2 components, licenses: Apache-2.0, MIT — "Koloq: Show Bill of Materials" opens it',
      '#   zlog 1.4.0 (Apache-2.0)',
      '#   std 1.0.0',
      '']);
  });

  test('"Show Built Package" opens it read-only', async () => {
    const archive = path.join(root, 'target', 'pack', 'boxed-0.3.0.kqp');
    await vscode.commands.executeCommand('koloq.kqp.show', vscode.Uri.file(archive));
    const editor = vscode.window.activeTextEditor;
    assert.strictEqual(editor?.document.uri.scheme, 'kqp');
    assert.strictEqual(editor?.document.languageId, 'koloq-kqp');
    assert.match(editor?.document.getText() ?? '', /a built package \(koloq, chapter 9\)/);
  });

  test('"Verify Built Package…" checks its files', async function () {
    this.timeout(60000);
    let told = '';
    window.showQuickPick = async () => [];
    window.showInformationMessage = async (message: string) => { told = message; return undefined; };
    await vscode.commands.executeCommand('koloq.kqp.verify', vscode.Uri.file(path.join(root, 'target', 'pack', 'boxed-0.3.0.kqp')));
    assert.match(told, /^boxed 0\.3\.0 \(release, (?:koloq|koloq)-[^)]+\): 4 files, their SHA-256 verified — SBOM: 1 components, licenses: MIT OR Apache-2\.0 — a library, not an application — built for (?:koloq|koloq)-/);
  });

  test('the Packages view shows a dependency taken from a .kqp', async function () {
    this.timeout(120000);
    const app = path.join(root, 'app');
    fs.mkdirSync(path.join(app, 'src'), { recursive: true });
    fs.writeFileSync(path.join(app, 'koloq.toml'), '[package]\nname = "app"\nversion = "1.0.0"\ntargets = ["kqx"]\n\n'
      + '[dependencies]\nboxed = { kqp = "../target/pack/boxed-0.3.0.kqp" }\n');
    fs.writeFileSync(path.join(app, 'src', 'main.kq'), 'program main\n\nimport boxed\n\nfn main() -> int32 {\n    return boxed.one()\n}\n');
    assert.strictEqual((await runKoloq(['lock'], app)).code, 0);
    const provider = (await vscode.extensions.getExtension<KoloqApi>('koloq.vscode-koloq')!.activate()).packages;
    await provider.refresh(app);
    const [pkg] = provider.getChildren();
    const [dep] = provider.getChildren(pkg);
    const item = provider.getTreeItem(dep);
    assert.strictEqual(item.label, 'boxed');
    assert.match(item.description as string, /^0\.3\.0 · kqp \.\.\/target\/pack\/boxed-0\.3\.0\.kqp · built · release · (?:koloq|koloq)-/);
    assert.strictEqual(item.contextValue, 'koloqDependencyKqp');
    assert.strictEqual((item.iconPath as vscode.ThemeIcon).id, 'package');
  });

  test('koloq-lsp without the sources: the hover from the embedded docs, the definition in the API view', async function () {
    this.timeout(180000);
    // Far from boxed's sources: only its .kqp is there.
    const app = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-kqp-app-')));
    fs.mkdirSync(path.join(app, 'src'));
    const archive = path.join(root, 'target', 'pack', 'boxed-0.3.0.kqp');
    fs.writeFileSync(path.join(app, 'koloq.toml'), '[package]\nname = "far"\nversion = "1.0.0"\ntargets = ["kqx"]\n\n'
      + `[dependencies]\nboxed = { kqp = "${path.relative(app, archive)}" }\n`);
    fs.writeFileSync(path.join(app, 'src', 'main.kq'), 'program main\n\nimport boxed\n\nfn main() -> int32 {\n    return boxed.one()\n}\n');
    assert.strictEqual((await runKoloq(['build'], app)).code, 0);
    const main = vscode.Uri.file(path.join(app, 'src', 'main.kq'));
    const document = await vscode.workspace.openTextDocument(main);
    await vscode.window.showTextDocument(document);
    const at = document.positionAt(document.getText().indexOf('one()') + 1);
    const texts = (hovers: vscode.Hover[]) => hovers.flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value)).join('\n');
    let hovers: vscode.Hover[] = [];
    for (let i = 0; i < 120 && !texts(hovers).includes('One.'); i++) {
      hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', main, at);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    assert.match(texts(hovers), /fn one\(\) -> int32[\s\S]*One\./);
    const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', main, at);
    const target = found.map(l => 'uri' in l ? l.uri : l.targetUri)[0];
    assert.match(target?.fsPath ?? '', /kqlsp-api[\\/][0-9a-f]{16}[\\/]boxed\.kq$/);
    const view = fs.readFileSync(target!.fsPath, 'utf8');
    assert.match(view, /Its sources are not here \(a built package\)/);
    assert.match(view, /\/#\nOne\.\n@returns 1\.\n#\/\nexport fn one\(\) -> int32\n/);
  });

  test('"New Signing Key…" writes it in PEM and copies its public key', async () => {
    const file = path.join(root, 'signing.key');
    window.showSaveDialog = async () => vscode.Uri.file(file);
    window.showInformationMessage = async () => undefined;
    await vscode.commands.executeCommand('koloq.kqp.newKey');
    assert.ok(fs.readFileSync(file, 'utf8').startsWith('-----BEGIN PRIVATE KEY-----\n'));
    assert.match(await vscode.env.clipboard.readText(), /^ed25519:[0-9a-f]{64}$/);
  });
});
