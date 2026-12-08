// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { INVALID_POLICY, POLICY_LANGUAGE, validatePolicy } from '../../manifest/policy';
import { koloqTree, waitFor } from './fixture';

/**
 * A compilation policy, `<name>.policy.toml` (language specification 16, koloq 2.17): checked
 * as the compiler reads it, with its messages, `[[packages.binary]]` as koloq reads it; its
 * language, completion and hover.
 */
suite('policy.toml', () => {
  const messages = (text: string) => validatePolicy(text).map(p => `${p.severity === 'warning' ? 'warning: ' : ''}${p.message} @ ${text.slice(p.span[0], p.span[1])}`);
  const HEAD = 'format = 1\nname = "acme"\n';

  test('the compiler\'s test policies are valid', () => {
    const dir = koloqTree('tests/lang/regression/fixtures/policies');
    const files = fs.readdirSync(dir).filter(f => f.endsWith('.policy.toml') && f !== 'invalid.policy.toml');
    assert.ok(files.length >= 5, files.join(', '));
    for (const f of files) {
      assert.deepStrictEqual(messages(fs.readFileSync(path.join(dir, f), 'utf8')), [], f);
    }
    assert.deepStrictEqual(messages(fs.readFileSync(path.join(dir, 'invalid.policy.toml'), 'utf8')),
      ['unknown effect "forbid" (allow, deny, host, replace) @ "forbid"']);
  });

  test('the file: format, name, about, its keys (16.1 rule 1)', () => {
    assert.deepStrictEqual(messages('name = "A b"\nabout = 3\nrules = 1\n'), [
      'unknown key "rules" (format, name, about, code, packages) @ rules',
      'the key format is missing (format = 1) @ ',
      'the name "A b" is not valid: lowercase letters, digits, \'_\' and \'-\', starting with a letter or a digit @ "A b"',
      'about must be a string @ 3',
    ]);
    assert.deepStrictEqual(messages('format = 2\n'), ['format 2 is not known (1) @ 2', 'the key name is missing or is not a string @ ']);
    assert.deepStrictEqual(messages('format = "1"\nname = "a"\ncode = 1\npackages = 2\n'), [
      'format must be a number (1) @ "1"', '[packages] must be a table @ packages', '[code] must be a table @ code']);
  });

  test('[code] and its rules (16.1 rules 2 to 5)', () => {
    assert.deepStrictEqual(messages(HEAD + '[code]\ndefault = "refuse"\ndeduce = "yes"\nrules = 1\n'), [
      'default must be "allow" or "deny" @ "refuse"',
      'deduce must be true or false @ "yes"',
      'unknown key "rules" in [code] (default, deduce, rule, construction, type, conversion, derived, exports) @ rules',
    ]);
    assert.deepStrictEqual(messages(HEAD + '[code]\nrule = 1\n'), ['rule must be written [[code.rule]] @ rule']);
    assert.deepStrictEqual(messages(HEAD + [
      '[[code.rule]]', 'target = "net.*.x"', 'effect = "deny"',
      '[[code.rule]]', 'target = "fs"', 'effect = "replace"', 'message = "no"',
      '[[code.rule]]', 'target = "log"', 'effect = "allow"', 'use = "x"', 'exceptions = "m"', 'why = 1',
      '[[code.rule]]', 'effect = "deny"', 'message = "m"',
    ].join('\n') + '\n'), [
      'the target "net.*.x" is not a name: dotted identifiers, a * only at the end (net.*) @ "net.*.x"',
      'deny needs a message @ target',
      'replace needs use @ target',
      'exceptions must be a list of module names @ "m"',
      'unknown key "why" in [[code.rule]] (target, effect, message, use, exceptions) @ why',
      'use is for deny and replace @ use',
      '[[code.rule]] needs a target @ effect',
    ]);
  });

  test('the generic rules: a closed vocabulary (16.4)', () => {
    assert.deepStrictEqual(messages(HEAD + [
      '[[code.construction]]', 'name = "nondeterministic-val-initializer"', 'message = "m"',
      '[[code.construction]]', 'name = "impure-val-initializer"', 'message = "m"',
      '[[code.type]]', 'name = "pointer"', 'reason = "m"',
      '[[code.derived]]', 'base = "acme.*"', 'portable-fields = "yes"', 'serializable = true', 'message = "m"',
      '[[code.exports]]', 'actor-classes-implement-actor-interface = 1', 'name = "x"',
    ].join('\n') + '\n'), [
      'unknown construction "impure-val-initializer" (module-var, nondeterministic-val-initializer) @ "impure-val-initializer"',
      'unknown key "reason" in [[code.type]] (name, message, use) @ reason',
      '[[code.type]] needs a message @ name',
      'portable-fields must be true or false @ "yes"',
      'unknown requirement "serializable" in [[code.derived]] (base, message, portable-fields, no-exclusive-fields, no-frozen-fields, implements-actor-interface, no-argument-constructor, exported) @ serializable',
      '[[code.derived]] needs a base: a type (acme.Entity) @ "acme.*"',
      'actor-classes-implement-actor-interface must be true or false @ 1',
      'unknown key "name" in [[code.exports]] (actor-classes-derive-from, actor-classes-implement-actor-interface, message) @ name',
      '[[code.exports]] needs a message @ actor-classes-implement-actor-interface',
    ]);
  });

  test('[[packages.binary]], as koloq reads it (2.17 rule 6)', () => {
    assert.deepStrictEqual(messages(HEAD + `[[packages.binary]]\nname = "zlog"\nversion = "1.4"\nchecksum = "sha256:${'0'.repeat(64)}"\nabout = "audited"\n`), []);
    assert.deepStrictEqual(messages(HEAD + '[packages]\nsource = 1\n[[packages.binary]]\nsum = "x"\nchecksum = "md5:1"\nversion = 1\n'), [
      "unknown key 'source' in [packages] (when, licenses, sources, signers, ban, duplicates, yanked, binary, advisories) @ source",
      "unknown key 'sum' in [[packages.binary]] (name, version, checksum, about) @ sum",
      '[[packages.binary]].checksum must be sha256:<64 hex digits> @ "md5:1"',
      '[[packages.binary]].version must be a string @ 1',
      '[[packages.binary]] needs a name @ sum',
    ]);
  });

  test('[packages]: what the graph may hold, as koloq reads it (2.18)', () => {
    const SPEC = [
      '[packages]', 'when = "lock"',
      '[packages.licenses]', 'allow = ["MIT", "Apache-2.0"]', 'unlicensed = "deny"',
      '[[packages.licenses.exceptions]]', 'package = "report"', 'allow = ["LGPL-2.1-only"]', 'reason = "reviewed"',
      '[packages.sources]', 'indexes = ["acme"]', 'git = ["https://git.acme.com/"]', 'path = "workspace"',
      '[packages.signers]', 'acme = ["ed25519:3f9c"]',
      '[[packages.ban]]', 'name = "leftpad"', 'versions = "<1.4.2"', 'reason = "abandoned"', 'use = "text"',
      '[packages.duplicates]', 'effect = "warn"',
      '[packages.yanked]', 'effect = "deny"',
      '[packages.advisories]',
    ].join('\n') + '\n';
    assert.deepStrictEqual(messages(HEAD + SPEC), []);
    assert.deepStrictEqual(messages(HEAD + [
      '[packages]', 'when = "always"',
      '[packages.licenses]', 'unlicensed = "maybe"', 'licences = 1',
      '[[packages.licenses.exceptions]]', 'package = "report"',
      '[packages.sources]', 'path = "near"',
      '[packages.signers]', 'acme = ["3f9c"]',
      '[[packages.ban]]', 'name = "leftpad"', 'version = "1"',
      '[packages.yanked]', 'effect = "allow"',
    ].join('\n') + '\n'), [
      "[packages].when must be lock, check, not 'always' @ \"always\"",
      "unknown key 'licences' in [packages.licenses] (allow, unlicensed, exceptions) @ licences",
      '[packages.licenses] needs allow, the licenses it permits @ licenses',
      "[packages.licenses].unlicensed must be deny, warn, allow, not 'maybe' @ \"maybe\"",
      'each exception of [packages.licenses] needs package, allow and reason @ [[packages.licenses.exceptions]]',
      "[packages.sources].path must be any, workspace, none, not 'near' @ \"near\"",
      "[packages.signers].acme: '3f9c' is not a key (ed25519:<hex>) @ [\"3f9c\"]",
      'each [[packages.ban]] needs name and reason @ [[packages.ban]]',
      "unknown key 'version' in [[packages.ban]] (name, versions, reason, use) @ version",
      "[packages.yanked].effect must be deny, warn, not 'allow' @ \"allow\"",
    ]);
  });

  test('its language, diagnostics, completion and hover', async function () {
    this.timeout(30000);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-policy-')));
    try {
      const file = path.join(dir, 'acme.policy.toml');
      fs.writeFileSync(file, HEAD + '\n[[code.rule]]\ntarget = "fs"\neffect = "forbid"\n\n[[code.construction]]\nname = \n');
      const document = await vscode.workspace.openTextDocument(file);
      assert.strictEqual(document.languageId, POLICY_LANGUAGE);
      const diagnostics = await waitFor(() => vscode.languages.getDiagnostics(document.uri), d => d.length > 0, 'the diagnostics', 10000);
      assert.ok(diagnostics.some(d => d.message === 'unknown effect "forbid" (allow, deny, host, replace)' && d.code === INVALID_POLICY && d.range.start.line === 5),
        diagnostics.map(d => `${d.range.start.line}: ${d.message}`).join('\n'));

      const complete = async (line: number, character: number) => (await vscode.commands.executeCommand<vscode.CompletionList>(
        'vscode.executeCompletionItemProvider', document.uri, new vscode.Position(line, character))).items;
      const names = (await complete(8, 'name = '.length)).map(i => i.filterText);
      assert.deepStrictEqual(names.filter(n => n === 'module-var' || n === 'nondeterministic-val-initializer'), ['module-var', 'nondeterministic-val-initializer']);
      const keys = (await complete(6, 0)).map(i => typeof i.label === 'string' ? i.label : i.label.label);
      assert.ok(keys.includes('message') && keys.includes('use') && !keys.includes('target') && !keys.includes('effect') && keys.includes('[[packages.binary]]'), keys.join(', '));

      const hover = async (line: number, character: number) => ((await vscode.commands.executeCommand<vscode.Hover[]>(
        'vscode.executeHoverProvider', document.uri, new vscode.Position(line, character))) ?? [])
        .flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value)).join('\n');
      assert.match(await hover(4, 2), /dotted name/);
      assert.match(await hover(3, 4), /A rule on a name/);
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
