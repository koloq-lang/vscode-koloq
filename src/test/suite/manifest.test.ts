// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { fixtureRoot, positionOf, waitFor } from './fixture';
import { parseToml } from '../../manifest/toml';
import { validateManifest } from '../../manifest/validate';

const HEAD = '[package]\nname = "a"\nversion = "1.0.0"\n';

/** The problems of `text`, as `severity: message @ the underlined text`. */
function problems(text: string): string[] {
  return validateManifest(text).map(p => `${p.severity}: ${p.message} @ ${text.slice(p.span[0], p.span[1])}`);
}

function only(text: string): string {
  const all = problems(text);
  assert.strictEqual(all.length, 1, all.join('\n'));
  return all[0];
}

/** koloq.toml in the editor. */
suite('koloq.toml', () => {
  suite('the TOML reader', () => {
    test('keeps the position of keys and values', () => {
      const text = '[dependencies]\nlog = { git = "u", tag = "v1" }\n';
      const { root, errors } = parseToml(text);
      assert.deepStrictEqual(errors, []);
      const deps = root.entries.get('dependencies')!.value;
      assert.strictEqual(deps.kind, 'table');
      const log = deps.kind === 'table' ? deps.entries.get('log')! : undefined;
      assert.strictEqual(text.slice(...log!.keySpan), 'log');
      const tag = log!.value.kind === 'table' ? log!.value.entries.get('tag')! : undefined;
      assert.strictEqual(text.slice(...tag!.value.span), '"v1"');
    });

    test('reads dotted keys, sub-tables, multi-line arrays and strings', () => {
      const text = '[a]\nb.c = 1\n[a.d]\ne = [\n  "x", # one\n  """y""",\n]\nf = 1979-05-27 07:32:00Z\n';
      const { root, errors } = parseToml(text);
      assert.deepStrictEqual(errors, []);
      const a = root.entries.get('a')!.value;
      assert.ok(a.kind === 'table' && a.entries.has('b') && a.entries.has('d'));
    });

    test('goes on after an error', () => {
      const { root, errors } = parseToml('[package]\nname = oops\nversion = "1.0.0"\n');
      assert.strictEqual(errors.length, 1);
      assert.match(errors[0].message, /not a value/);
      const pkg = root.entries.get('package')!.value;
      assert.ok(pkg.kind === 'table' && pkg.entries.has('version'));
    });

    test('refuses a key defined twice', () => {
      assert.match(parseToml('a = 1\na = 2\n').errors[0].message, /already defined/);
    });
  });

  suite("koloq's rules, with positions", () => {
    test('language and targets: their names only', () => {
      assert.deepStrictEqual(problems(HEAD + 'language = "kqa"\ntargets = ["kqs", "kqd"]\n'), []);
      assert.match(only(HEAD + 'language = "nxa"\n'), /must be one of "kq", "kqa"/);
      assert.strictEqual(problems(HEAD + 'targets = ["nxe"]\n').length, 1);
      assert.match(only(HEAD + 'language = "py"\n'), /must be one of "kq", "kqa"/);
    });

    test('the fixture manifest is clean', () => {
      assert.deepStrictEqual(problems(require('fs').readFileSync(path.join(fixtureRoot, 'koloq.toml'), 'utf8')), []);
    });

    test('optimization_level is 0 to 3', () => {
      assert.strictEqual(only(HEAD + '[profile.fast]\noptimization_level = 4\ndebug_data = false\n'),
        'error: [profile.fast].optimization_level must be an integer 0..3 @ 4');
    });

    test('a declared profile needs both keys', () => {
      assert.match(only(HEAD + '[profile.release]\noptimization_level = 3\n'), /^error: \[profile.release\] needs 'debug_data'/);
    });

    test('a git source needs exactly one of tag/rev/branch', () => {
      assert.strictEqual(only(HEAD + '[dependencies]\nlog = { git = "https://x" }\n'),
        "error: dependency 'log': a git source needs exactly one of tag/rev/branch, found none @ log");
    });

    test('no git key with a version or a path', () => {
      assert.strictEqual(only(HEAD + '[dependencies]\nlog = { version = "1", tag = "v1" }\n'),
        "error: dependency 'log': 'tag' is only valid with a git source @ tag");
    });

    test('a built package, kqp (koloq 2.4, 9.5, 9.7)', () => {
      const sum = 'sha256:' + 'a'.repeat(64);
      const key = 'ed25519:' + 'b'.repeat(64);
      assert.deepStrictEqual(problems(HEAD + `[dependencies]\nlog = { kqp = "../dist/log-1.0.0.kqp" }\n`), []);
      assert.deepStrictEqual(problems(HEAD + `[dependencies]\nlog = { kqp = "https://h/log.kqp", checksum = "${sum}", signer = "${key}" }\n`), []);
      assert.strictEqual(only(HEAD + '[dependencies]\nlog = { kqp = "https://h/log.kqp" }\n'),
        "error: dependency 'log': a .kqp named by its URL needs its checksum (checksum = \"sha256:…\") @ log");
      assert.strictEqual(only(HEAD + '[dependencies]\nlog = { path = "../log", checksum = "x" }\n'),
        "error: dependency 'log': 'checksum' is only valid with a kqp source @ checksum");
      assert.match(only(HEAD + '[dependencies]\nlog = { kqp = "../log.kqp", checksum = "md5:1" }\n'), /checksum must be sha256:<64 hex digits>/);
      assert.match(only(HEAD + '[dependencies]\nlog = { kqp = "../log.kqp", signer = "ed25519:1" }\n'), /signer must be ed25519:<64 hex digits>/);
      assert.match(only(HEAD + '[tool-dependencies]\ngen = { kqp = "../gen.kqp", path = "../gen" }\n'), /exactly one source \(version \| git \| path \| kqp\), found path, kqp/);
      // Its mirrors (koloq 2.4): with a URL only, a list of strings.
      assert.deepStrictEqual(problems(HEAD + `[dependencies]\nlog = { kqp = "https://h/log.kqp", checksum = "${sum}", mirrors = ["https://m/log.kqp"] }\n`), []);
      assert.strictEqual(only(HEAD + '[dependencies]\nlog = { kqp = "../log.kqp", mirrors = ["https://m/log.kqp"] }\n'),
        "error: dependency 'log': 'mirrors' is only valid with a kqp source named by its URL @ mirrors");
      assert.strictEqual(only(HEAD + '[dependencies]\nlog = { version = "1", mirrors = ["https://m/log.kqp"] }\n'),
        "error: dependency 'log': 'mirrors' is only valid with a kqp source @ mirrors");
      assert.match(only(HEAD + `[dependencies]\nlog = { kqp = "https://h/log.kqp", checksum = "${sum}", mirrors = "https://m" }\n`), /mirrors/);
    });

    test('exactly one source', () => {
      assert.match(only(HEAD + '[dependencies]\nlog = { git = "u", path = "../log", tag = "v" }\n'), /exactly one source .* found git, path @ log$/);
    });

    test('an unknown key: refused in [build], ignored (a warning) in [package]', () => {
      assert.match(only(HEAD + '[build]\nsrc-dir = "s"\n'), /^error: \[build\]: unknown key 'src-dir' .* @ src-dir$/);
      assert.strictEqual(only(HEAD + 'licence = "MIT"\n'), "warning: [package]: unknown key 'licence', which koloq ignores @ licence");
    });

    test('values: name, version, targets, sizes', () => {
      assert.match(only('[package]\nname = "My App"\nversion = "1.0.0"\n'), /name must match .* @ "My App"$/);
      assert.match(only('[package]\nname = "a"\nversion = "1.0"\n'), /is not a SemVer version .* @ "1.0"$/);
      assert.match(only(HEAD + 'targets = ["kqx", "exe"]\n'), /unknown value "exe" .* @ "exe"$/);
      assert.match(only(HEAD + 'targets = ["kqs"]\nheap-size = "64M"\n'), /heap-size is what an executable needs/);
      assert.match(only(HEAD + 'heap-size = "lots"\n'), /must be a size such as "64M"/);
    });

    test('a virtual workspace declares only what a workspace may', () => {
      assert.match(only('[workspace]\nmembers = ["*"]\n[dependencies]\nx = "1"\n'), /^error: a virtual workspace .* @ dependencies$/);
      assert.match(only('[workspace]\nmembers = ["*"]\n[build]\nsource-dir = "s"\n'), /can only declare 'target-dir'/);
      assert.deepStrictEqual(problems('[workspace]\nmembers = ["*"]\n[build]\ntarget-dir = "out"\n'), []);
    });

    test('[policy]: files inside the package, profiles by name (koloq 2.17 rule 2), at a virtual root too', () => {
      assert.deepStrictEqual(problems(HEAD + '[policy]\nfiles = ["policies/team.policy.toml"]\nprofiles = ["playground"]\n'), []);
      assert.deepStrictEqual(problems('[workspace]\nmembers = ["*"]\n[policy]\nprofiles = ["mesh"]\n'), []);
      assert.deepStrictEqual(problems(HEAD + '[policy]\nfiles = ["../x.policy.toml", "/abs.policy.toml", "a/../b.policy.toml", "team.toml", "t.policy.toml", "t.policy.toml"]\n'
        + 'profiles = ["Play", "ok"]\n'), [
        "error: [policy].files: '../x.policy.toml' must be a relative path inside the package @ \"../x.policy.toml\"",
        "error: [policy].files: '/abs.policy.toml' must be a relative path inside the package @ \"/abs.policy.toml\"",
        "error: [policy].files: 'team.toml' must name a .policy.toml file @ \"team.toml\"",
        "error: [policy].files: 't.policy.toml' is given twice @ \"t.policy.toml\"",
        "error: [policy].profiles: 'Play' is not a policy name ([a-z0-9][a-z0-9_-]*) @ \"Play\"",
      ]);
      assert.strictEqual(only(HEAD + '[policy]\nfiles = "a.policy.toml"\n'), 'error: [policy].files must be a list of non-empty strings @ "a.policy.toml"');
      assert.strictEqual(only(HEAD + '[policy]\nfile = []\n'), "error: [policy]: unknown key 'file' (expected 'files', 'profiles') @ file");
    });

    test('a manifest without [package] nor [workspace]', () => {
      assert.match(only('[dependencies]\nx = "1"\n'), /^error: missing \[package\] table/);
    });

    test('[runtime]: its dir, the actor runtime\'s files (koloq 2.10 rule 3); an unknown key refused', () => {
      assert.deepStrictEqual(problems(HEAD + '[runtime]\ndir = "deploy"\n'), []);
      assert.deepStrictEqual(problems(HEAD + '[runtime]\ndir = ""\n'), []);
      assert.match(only(HEAD + '[runtime]\nfolder = "x"\n'), /^error: .*folder/);
    });

    test('[assets] is refused, an unknown table ignored', () => {
      assert.strictEqual(only(HEAD + '[assets]\ndir = "x"\n'), 'error: [assets] is replaced by [resources] @ assets');
      assert.match(only(HEAD + '[metadata]\nx = 1\n'), /^warning: \[metadata\] is not a table of koloq.toml/);
    });

    test('[compile], [link], asm-dir, link and a profile\'s warn-doc (koloq spec 2.13)', () => {
      assert.deepStrictEqual(problems(HEAD + '[build]\nasm-dir = "native"\n\n[compile]\nwarn-doc = "basic"\n\n'
        + '[profile.release]\noptimization_level = 3\ndebug_data = false\nwarn-doc = "strict"\n\n'
        + '[dependencies]\nlog = { path = "../log", link = "dynamic" }\n'), []);
      assert.match(only(HEAD + '[compile]\nwarn-doc = "loud"\n'), /^error: .*warn-doc/);
      assert.match(only(HEAD + '[dependencies]\nlog = { path = "../log", link = "shared" }\n'), /^error: .*link/);
      // kqc takes the link options too: a Koloq package may give [link].
      assert.deepStrictEqual(problems(HEAD + '[link]\nentry = "start"\n'), []);
      const asm = '[package]\nname = "a"\nversion = "1.0.0"\nlanguage = "kqa"\ntargets = ["kqx"]\n';
      assert.deepStrictEqual(problems(asm + '\n[link]\nentry = "start"\n'), []);
      assert.match(only(asm + '\n[link]\ninit = "on_load"\n'), /^error: \[link\]\.init concerns an? kqd target/);
    });

    test('a pre-release toolchain requirement is a range', () => {
      assert.deepStrictEqual(problems(HEAD + '[toolchain]\nrequired = ">=1.0.0-alpha.1, <2"\n'), []);
    });

    test('[dev-dependencies] is reported with its new name, [test-dependencies] read', () => {
      assert.strictEqual(only(HEAD + '[dev-dependencies]\nx = { path = "../x" }\n'),
        'error: [dev-dependencies] is now [test-dependencies] (the dependencies only the tests import): rename the table @ dev-dependencies');
      assert.deepStrictEqual(problems(HEAD + '[test-dependencies]\nx = { path = "../x" }\n'), []);
    });

    test('features name features and optional dependencies', () => {
      const deps = '[dependencies]\nlog = { path = "../log", optional = true }\nfmt = { path = "../fmt" }\n';
      assert.deepStrictEqual(problems(HEAD + deps + '[features]\ndefault = ["logging"]\nlogging = ["dep:log"]\n'), []);
      assert.match(only(HEAD + deps + '[features]\nx = ["nope"]\n'), /'nope' is not a feature .* @ "nope"$/);
      assert.match(only(HEAD + deps + '[features]\nx = ["dep:fmt"]\n'), /^warning: .* 'fmt' is not optional/);
    });

    test('[patch] only replaces a source', () => {
      assert.match(only(HEAD + '[patch]\nlog = { path = "../log", version = "1" }\n'), /a patch only replaces the source @ version$/);
    });

    test('a syntax error is underlined where it is', () => {
      assert.strictEqual(only(HEAD + 'description = "open\n'), 'error: this string is not closed @ "open');
    });
  });

  suite('in VS Code', () => {
    const manifestUri = vscode.Uri.file(path.join(fixtureRoot, 'koloq.toml'));

    test('koloq.toml and koloq.lock have their languages', async () => {
      const manifest = await vscode.workspace.openTextDocument(manifestUri);
      assert.strictEqual(manifest.languageId, 'koloq-manifest');
      const lock = await vscode.workspace.openTextDocument({ language: 'koloq-lock', content: 'version = 2\n' });
      assert.strictEqual(lock.languageId, 'koloq-lock');
    });

    test('problems become diagnostics', async () => {
      const document = await vscode.workspace.openTextDocument({
        language: 'koloq-manifest', content: HEAD + '[profile.fast]\noptimization_level = 4\ndebug_data = false\n',
      });
      const diagnostics = await waitFor(() => vscode.languages.getDiagnostics(document.uri), d => d.length > 0, 'diagnostics', 10000);
      assert.strictEqual(diagnostics[0].severity, vscode.DiagnosticSeverity.Error);
      assert.strictEqual(document.getText(diagnostics[0].range), '4');
    });

    test('completion offers the sections, the keys and the values', async () => {
      const document = await vscode.workspace.openTextDocument({
        language: 'koloq-manifest', content: HEAD + 'language = \n[\n[profile.release]\n\n',
      });
      const labels = async (text: string, offset: number) => {
        const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
          document.uri, positionOf(document, text, offset));
        return list.items.map(i => typeof i.label === 'string' ? i.label : i.label.label);
      };
      const keys = await labels('language = ', 0);
      assert.ok(keys.includes('targets') && keys.includes('heap-size') && keys.includes('schemas') && !keys.includes('name'), keys.join(' '));
      const values = await labels('language = ', 'language = '.length);
      assert.ok(values.includes('"kq"') && values.includes('"kqa"') && !values.includes('"nx"'), values.join(' '));
      const headers = await labels('\n[\n', 2);
      assert.ok(headers.includes('dependencies') && headers.includes('profile.release'), headers.join(' '));
      const profile = await labels('[profile.release]\n', '[profile.release]\n'.length);
      assert.ok(profile.includes('optimization_level') && profile.includes('debug_data'), profile.join(' '));
    });

    test('completion inside a dependency offers its keys', async () => {
      const document = await vscode.workspace.openTextDocument({
        language: 'koloq-manifest', content: HEAD + '[dependencies]\nlog = { git = "u", \n',
      });
      const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
        document.uri, positionOf(document, 'git = "u", ', 'git = "u", '.length));
      const labels = list.items.map(i => typeof i.label === 'string' ? i.label : i.label.label);
      assert.ok(labels.includes('tag') && labels.includes('branch') && !labels.includes('git'), labels.join(' '));
    });

    test('hover documents keys and sections', async () => {
      const document = await vscode.workspace.openTextDocument({
        language: 'koloq-manifest', content: HEAD + '[profile.release]\noptimization_level = 3\ndebug_data = false\n',
      });
      const hoverText = async (text: string) => {
        const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider',
          document.uri, positionOf(document, text, 1));
        return hovers.flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value)).join('\n');
      };
      assert.match(await hoverText('optimization_level'), /0 to 3/);
      assert.match(await hoverText('version ='), /SemVer/);
      assert.match(await hoverText('profile.release'), /Built in/);
    });

    test('[policy].files completes the package\'s .policy.toml files', async () => {
      const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-policy-')));
      try {
        fs.mkdirSync(path.join(root, 'policies'));
        fs.mkdirSync(path.join(root, 'target'));
        fs.writeFileSync(path.join(root, 'policies', 'team.policy.toml'), 'name = "team"\n');
        fs.writeFileSync(path.join(root, 'target', 'old.policy.toml'), 'name = "old"\n');
        fs.writeFileSync(path.join(root, 'koloq.toml'), HEAD + '[policy]\nfiles = \n');
        const document = await vscode.workspace.openTextDocument(path.join(root, 'koloq.toml'));
        const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
          document.uri, new vscode.Position(4, 'files = '.length));
        assert.deepStrictEqual(list.items.filter(i => i.kind === vscode.CompletionItemKind.File).map(i => i.insertText), ['["policies/team.policy.toml"]']);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    });

    test('[package].schemas: a boolean, documented (koloq 9.13, 6.35)', async () => {
      assert.deepStrictEqual(problems(HEAD + 'schemas = true\n'), []);
      assert.strictEqual(only(HEAD + 'schemas = "yes"\n'), 'error: [package].schemas must be a boolean @ "yes"');
      const document = await vscode.workspace.openTextDocument({ language: 'koloq-manifest', content: HEAD + 'schemas = true\n' });
      const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, positionOf(document, 'schemas', 1));
      assert.match(hovers.flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value)).join('\n'), /koloq openrpc/);
    });
  });
});
