// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { applying, checkFile, checkGovernedFile, importsOf, readSchema, resolve, Schema, schemaProblems, shippedSchemas } from '../../manifest/extschema';
import { EXTENSION_LANGUAGE } from '../../manifest/extschemaEditor';
import { manifestProblems } from '../../manifest/provider';
import { parseToml } from '../../manifest/toml';
import { DESCRIPTOR_KEYS, KeySpec as FormatKey, RENAMED, RUNTIME_KEYS } from '../../runtime/format';
import { koloqTree, waitFor } from './fixture';

/**
 * The configuration schemas (koloq 2.19): a schema read as koloq reads it, with its messages; a
 * manifest and a descriptor checked against the schemas that apply, as koloq's build checks
 * them; the language of `*.schema.toml`; hover and completion of a described table.
 */
const SCHEMA = [
  'format = 1', 'name = "demo"', '', '[applies]', 'tables = ["demo"]', '',
  '[[table]]', 'file = "manifest"', 'path = "demo"', 'about = "The demo table"', 'one-of = [["keep_images", "keep_for"]]', '',
  '[[table.key]]', 'name = "mode"', 'type = "enum"', 'values = ["fast", "safe"]', 'required = true', 'about = "How it runs"', '',
  '[[table.key]]', 'name = "interval"', 'type = "duration"', 'min = "1s"', 'about = "How often"', 'with = { key = "mode", is = "safe" }', '',
  '[[table.key]]', 'name = "keep_images"', 'type = "int"', 'about = "Images kept"', '',
  '[[table.key]]', 'name = "keep_for"', 'type = "duration"', 'about = "How long"', '',
  '[[table.key]]', 'name = "max"', 'type = ["int", "enum"]', 'values = ["cores"]', 'about = "A number or cores"', '',
  '[[table]]', 'file = "manifest"', 'path = "demo.workers.<name>"', 'names = { name = "name" }', 'array = true', 'about = "A worker"', '',
  '[[table.key]]', 'name = "count"', 'type = "int"', 'min = 1', 'about = "How many"', '',
  '[[table]]', 'file = "descriptor"', 'path = "durability"', 'about = "What an actor keeps"', '',
  '[[table.key]]', 'name = "size"', 'type = "size"', 'max = "1G"', 'about = "Its size"', '',
].join('\n');

/** The base schema the standard library ships, in the Koloq tree. */
const RUNTIME_SCHEMA = () => koloqTree('std/policy/runtime.schema.toml');

suite('configuration schemas', () => {
  let std = '';
  const HEAD = '[package]\nname = "app"\nversion = "0.1.0"\n';
  const manifest = (text: string) => manifestProblems(HEAD + text, std).filter(p => p.severity !== 'information')
    .map(p => `${p.severity}: ${p.message} @ ${(HEAD + text).slice(p.span[0], p.span[1])}`);
  const read = (text: string, file = 'demo.schema.toml') => readSchema(text, file).problems.map(p => `${p.message} @ ${text.slice(p.span[0], p.span[1])}`);

  suiteSetup(() => {
    std = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-extschema-')));
    fs.mkdirSync(path.join(std, 'policy'));
    fs.writeFileSync(path.join(std, 'policy', 'demo.schema.toml'), SCHEMA);
  });

  suiteTeardown(() => {
    fs.rmSync(std, { recursive: true, force: true });
  });

  test('a schema reads strictly, every problem with its place', () => {
    assert.deepStrictEqual(read(SCHEMA), []);
    assert.strictEqual(shippedSchemas(std).map(s => s.name).join(), 'demo');
    assert.deepStrictEqual(read(SCHEMA.replace('type = "duration"\nmin', 'type = "duraton"\nmin')), ['unknown type "duraton" @ "duraton"']);
    assert.deepStrictEqual(read(SCHEMA.replace('[applies]\n', '[applies]\nwhen = 1\n')),
      ["unknown key 'when' in [applies] (tables, modules, alone, files, published-as) @ when"]);
    assert.deepStrictEqual(read(SCHEMA.replace('name = "demo"', 'name = "other"')), ['the schema other must be in other.schema.toml @ "other"']);
    assert.deepStrictEqual(read([
      'format = 2', 'name = "demo"', 'colour = 1', '[applies]', 'tables = ["demo"]',
      '[[table]]', 'file = "config"', 'path = "demo.<who>"', 'about = "x"',
      '[[table.key]]', 'name = "a"', 'type = "enum"', 'about = "a"', 'family = "other"',
      '[[table.key]]', 'name = "a"', 'type = "array"', 'about = "b"',
      '[[table]]', 'file = "manifest"', 'path = "x"', 'reference = [{ check = "nope" }]',
    ].join('\n') + '\n'), [
      "unknown key 'colour' in a configuration schema (format, name, extends, about, applies, file, table) @ colour",
      'format = 1 expected @ 2',
      "file 'config' is neither manifest, descriptor, runtime-config nor the kind of a [[file]] @ \"config\"",
      "names gives no type to <who> of 'demo.<who>' @ \"demo.<who>\"",
      'the key a is an enum: values lists what it may be @ "a"',
      "family must be operation, guarantee, contract or identity, not 'other' @ \"other\"",
      'the key a is an array: items gives the type of its elements @ "a"',
      'the key a of [demo.<who>] is described twice @ "a"',
      'a [[table]] needs file, path, about and its [[table.key]] @ [[table]]',
      'unknown check "nope" (class-in-package, one-name-per-class, member-of-implemented, member-of-dependency, function-of-package, subset-of) @ "nope"',
    ]);
  });

  test('references, published-as, and when a schema applies: tables, modules, alone (2.19 rules 2, 8)', () => {
    const extra = SCHEMA.replace('tables = ["demo"]', 'tables = ["demo"]\nmodules = ["demo_lib"]\nalone = ["demo_alone"]\npublished-as = { table = "demo.workers.<name>", class = "class", kind = "kind" }')
      + '[[table]]\nfile = "manifest"\npath = "demo_alone"\nabout = "Read alone"\nreference = [{ check = "class-in-package", key = "class", kind = "actor" }]\n\n'
      + '[[table.key]]\nname = "class"\ntype = "class"\nabout = "A class"\n';
    assert.deepStrictEqual(read(extra), []);
    assert.deepStrictEqual(read(extra.replace('kind = "actor" }', 'kind = "actor", why = "x" }').replace(', class = "class", kind = "kind" }', ' }')), [
      'published-as needs table, class and kind @ published-as',
      "unknown key 'why' in a reference (check, key, kind, of, signature) @ why",
    ]);
    const schema = readSchema(extra, 'demo.schema.toml').schema!;
    const names = (manifestText: string, imports: string[] = []) => applying([schema], parseToml(manifestText).root, imports).map(s => `${s.name}${s.aloneOnly ? ' (alone)' : ''}`);
    assert.deepStrictEqual(names('[demo]\nmode = "fast"\n'), ['demo']);
    assert.deepStrictEqual(names('', ['demo_lib.client']), ['demo']);
    assert.deepStrictEqual(names('', ['demo_library']), []);
    assert.deepStrictEqual(names('[demo_alone]\nclass = "a.B"\n'), ['demo (alone)']);
    // a schema applying for its alone tables only judges no other table
    const alone = applying([schema], parseToml('[demo_alone]\nclass = "a.B"\n[other]\n').root);
    assert.deepStrictEqual(checkFile('manifest', parseToml('[demo_alone]\nclass = "a.B"\n[other]\n').root, ['package'], alone, parseToml('[demo_alone]\n').root).findings, []);
  });

  test('keys the author names, the base extended, published names, a schema applying to a file', () => {
    const FORMS = [
      'format = 1', 'name = "forms"', 'extends = "runtime"', '[applies]', 'tables = ["forms"]', 'files = ["security"]',
      '[[file]]', 'kind = "security"', 'path = "security.toml"', 'about = "Who may call whom"',
      '[[table]]', 'file = "descriptor"', 'path = "attributes"', 'names = { attribute = "key" }', 'about = "Attributes"',
      '[[table.key]]', 'name = "<attribute>"', 'type = "enum"', 'values = ["string", "int", "bool"]', 'about = "Its type"',
      '[[table]]', 'file = "descriptor"', 'path = "mailbox"',
      '[[table.key]]', 'name = "alert_above"', 'type = "fraction"', 'about = "The fill above which it alerts"',
      '[[table]]', 'file = "security"', 'path = "access.name.<target>"', 'names = { target = "published" }', 'about = "Who may call a name"',
      '[[table.key]]', 'name = "callers"', 'type = "array"', 'items = "string"', 'about = "Its callers"',
    ].join('\n') + '\n';
    assert.deepStrictEqual(read(FORMS, 'forms.schema.toml'), []);
    assert.deepStrictEqual(read(FORMS.replace('files = ["security"]', 'files = ["secret"]').replace('path = "mailbox"', 'path = "mailbox"\nextends = true')
      .replace('name = "<attribute>"', 'name = "<attr>"'), 'forms.schema.toml'), [
      '[applies] files names secret, which no [[file]] declares @ ["secret"]',
      'names gives no type to the key <attr> of [attributes] @ "<attr>"',
      'extends = true is no longer read: write extends = "runtime" at the top of the file @ extends',
    ]);
    const base = readSchema(fs.readFileSync(RUNTIME_SCHEMA(), 'utf8'), 'runtime.schema.toml').schema!;
    const forms = readSchema(FORMS, 'forms.schema.toml').schema!;
    assert.deepStrictEqual(resolve([base, forms]), []);
    const descriptor = '[actor]\nclass = "a.B"\n[attributes]\ncustomer = "string"\nCustomer = "int"\nregion = "place"\n[mailbox]\nlimit = 0\nalert_above = 1.5\nalert_abov = 1\n';
    const result = checkFile('descriptor', parseToml(descriptor).root, [], [base, forms], parseToml('[forms]\n').root, [], undefined, true);
    // a key of the base (limit) is the runtime's checks', not the schema's
    assert.deepStrictEqual(result.findings.map(f => `${f.error ? 'error' : 'warning'}: ${f.message} @ ${descriptor.slice(f.span[0], f.span[1])}`), [
      'error: the key \'Customer\' of [attributes] is not a key ("retry_limit") @ Customer',
      'error: "place" is not allowed for <attribute> in [attributes] ("string", "int", "bool") @ "place"',
      'error: alert_above in [mailbox] must be in ]0, 1], not 1.5 @ 1.5',
      "error: unknown key 'alert_abov' in [mailbox] (runtime: limit, when_full; forms: alert_above) @ alert_abov",
    ]);
    assert.ok(result.based);

    // security.toml checked in a package without [forms]: its presence applies the schema to it alone
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-security-')));
    try {
      const owner = { root: parseToml('[package]\nname = "cart_api"\n').root, dir };
      const security = '[access.name."cnx:billing.*"]\ncallers = ["a"]\n[access.name."ext:stripe"]\ncallers = ["b"]\n[acess]\n';
      assert.strictEqual(checkGovernedFile('security.toml', parseToml(security).root, [forms], owner), undefined);
      fs.writeFileSync(path.join(dir, 'security.toml'), security);
      assert.deepStrictEqual((checkGovernedFile('security.toml', parseToml(security).root, [forms], owner) ?? []).map(f => f.message), [
        'the name \'ext:stripe\' in [access.name."ext:stripe"] is not a published name ("cnx:<name>" or "cnx:<prefix>.*")',
        "unknown table [acess] (not a table of forms's)",
      ]);
      assert.strictEqual(checkGovernedFile('other.toml', parseToml(security).root, [forms], owner), undefined);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the base extended: tightened, never relaxed; the base alone is lenient', () => {
    const base = () => readSchema(fs.readFileSync(RUNTIME_SCHEMA(), 'utf8'), 'runtime.schema.toml').schema!;
    const extension = (keys: string) => readSchema([
      'format = 1', 'name = "tight"', 'extends = "runtime"', '[applies]', 'tables = ["tight"]',
      '[[table]]', 'file = "descriptor"', 'path = "mailbox"', keys,
    ].join('\n') + '\n', 'tight.schema.toml').schema!;
    const problems = (keys: string) => resolve([base(), extension(keys)]).map(p => p.message);
    assert.deepStrictEqual(problems('[[table.key]]\nname = "limit"\nmax = 1000'), []);
    assert.deepStrictEqual(problems('[[table.key]]\nname = "limit"\nmin = 0\ntype = ["int", "string"]\n[[table.key]]\nname = "when_full"\nvalues = ["wait", "later"]\ndefault = "wait"'), [
      'limit in [mailbox] relaxes runtime: type ["int", "string"] is wider than "int"',
      'limit in [mailbox] relaxes runtime: min 0 is below runtime\'s 1',
      'when_full in [mailbox] changes runtime\'s default ("reject"): an extension keeps the defaults of its base',
      'when_full in [mailbox] relaxes runtime: "later" is not among runtime\'s values ("reject", "wait", "drop-oldest")',
    ]);
    // the editor of a schema: its extension resolved against the standard library's base
    const relaxing = ['format = 1', 'name = "tight"', 'extends = "runtime"', '[applies]', 'tables = ["tight"]',
      '[[table]]', 'file = "descriptor"', 'path = "mailbox"', '[[table.key]]', 'name = "limit"', 'min = 0'].join('\n') + '\n';
    assert.deepStrictEqual(schemaProblems(relaxing, 'tight.schema.toml', path.dirname(path.dirname(RUNTIME_SCHEMA()))).map(p => `${p.message} @ ${relaxing.slice(p.span[0], p.span[1])}`),
      ['limit in [mailbox] relaxes runtime: min 0 is below runtime\'s 1 @ "limit"']);
    // a tightened key judges only what the base accepts: the base's fault is the runtime's checks'
    const tight: Schema[] = [base(), extension('[[table.key]]\nname = "limit"\nmax = 1000')];
    assert.deepStrictEqual(resolve(tight), []);
    const findings = (text: string, schemas: Schema[], manifestText: string) => checkFile('descriptor', parseToml(text).root, [], schemas, parseToml(manifestText).root, [], undefined, true)
      .findings.map(f => `${f.error ? 'error' : 'warning'}: ${f.message}`);
    assert.deepStrictEqual(findings('[mailbox]\nlimit = 2000\n', tight, '[tight]\n'), ['error: limit in [mailbox] must be at most 1000, not 2000']);
    assert.deepStrictEqual(findings('[mailbox]\nlimit = 0\n', tight, '[tight]\n'), []);
    // the base alone: what no schema describes is a warning
    assert.deepStrictEqual(findings('[mailbox]\nlimit = 2000\nlimt = 1\n[durability]\n', tight, ''), [
      "warning: unknown key 'limt' in [mailbox] (runtime: limit, when_full)",
      "warning: unknown table [durability] (not runtime's)",
    ]);
    assert.deepStrictEqual(findings('[durability]\n', [base()], ''), ["warning: unknown table [durability] (not runtime's)"]);
  });

  test('the editor\'s own checks of a descriptor and runtime.toml describe the keys the base schema does', () => {
    // format.ts gives the VM's messages; the base schema is compared with the VM by the gate: the two must name the same keys
    const base = readSchema(fs.readFileSync(RUNTIME_SCHEMA(), 'utf8'), 'runtime.schema.toml').schema!;
    const kinds: Record<string, string[]> = { string: ['string'], pool: ['string'], integer: ['int'], choice: ['enum'], duration: ['duration'], size: ['size', 'int'], targets: ['array'] };
    const described = (keys: FormatKey[]) => keys.map(k => `${k.key} ${kinds[k.kind].join('|')}${k.choices ? ` ${k.choices.join(',')}` : ''}${k.required ? ' required' : ''}`);
    const schemaKeys = (file: string, p: string) => base.tables.find(t => t.file === file && t.segments.join('.') === p)!.keys.filter(k => !k.renamed)
      .map(k => `${k.name} ${k.types.join('|')}${k.types.includes('enum') ? ` ${k.values.join(',')}` : ''}${k.required ? ' required' : ''}`);
    const tables = base.tables.filter(t => t.file === 'descriptor').map(t => t.segments.join('.'));
    assert.deepStrictEqual(tables, Object.keys(DESCRIPTOR_KEYS));
    for (const t of tables) {
      assert.deepStrictEqual(described(DESCRIPTOR_KEYS[t]), schemaKeys('descriptor', t), t);
    }
    assert.deepStrictEqual(described(RUNTIME_KEYS.runtime), schemaKeys('runtime-config', 'runtime'));
    assert.deepStrictEqual(described(RUNTIME_KEYS.pool), schemaKeys('runtime-config', 'runtime.pools.<pool>'));
    const renamed = base.tables.flatMap(t => t.keys.filter(k => k.renamed).map(k => `${t.segments[0]} ${k.name} ${k.renamed} ${k.example}`));
    assert.deepStrictEqual(renamed, RENAMED.map(r => r.join(' ')));
  });

  test('the schemas the standard library ships read clean; a condition holds by a default', () => {
    const dir = path.dirname(RUNTIME_SCHEMA());
    const shipped = fs.readdirSync(dir).filter(f => f.endsWith('.schema.toml'));
    assert.ok(shipped.includes('mesh.schema.toml') && shipped.includes('runtime.schema.toml'), shipped.join(', '));
    for (const f of shipped) {
      assert.deepStrictEqual(read(fs.readFileSync(path.join(dir, f), 'utf8'), f), [], f);
    }
    assert.deepStrictEqual(resolve(shipped.map(f => readSchema(fs.readFileSync(path.join(dir, f), 'utf8'), f).schema!)), []);
    const withDefault = SCHEMA.replace('required = true\nabout = "How it runs"', 'default = "safe"\nabout = "How it runs"');
    const schema = readSchema(withDefault, 'demo.schema.toml').schema!;
    const text = HEAD + '[demo]\ninterval = "10s"\n';
    assert.deepStrictEqual(checkFile('manifest', parseToml(text).root, ['package'], [schema], parseToml(text).root).findings, []);
  });

  test('the imports of a package\'s sources', () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-imports-')));
    try {
      fs.mkdirSync(path.join(dir, 'src', 'sub'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'src', 'main.kq'), 'program app\n\nimport io\nimport demo_lib.client\n');
      fs.writeFileSync(path.join(dir, 'src', 'sub', 'x.kq'), 'module sub.x\n  import fs.temp\n// import not.this\n');
      assert.deepStrictEqual(importsOf(dir), ['demo_lib.client', 'fs.temp', 'io']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a manifest: values, types, bounds, unknown keys and tables, required, with, one-of', () => {
    assert.deepStrictEqual(manifest('\n[demo]\nmode = "safe"\ninterval = "10s"\nmax = "cores"\n\n[[demo.workers.a]]\ncount = 2\n'), []);
    assert.deepStrictEqual(manifest('\n[demo]\nmode = "turbo"\ninterval = "5"\nmax = "all"\nfoo = 1\n'), [
      'error: "turbo" is not allowed for mode in [demo] ("fast", "safe") @ "turbo"',
      'error: interval in [demo] is a duration ("15min"), not "5" @ "5"',
      'error: max in [demo] is an integer or one of its values, not "all" @ "all"',
      "error: unknown key 'foo' in [demo] (demo: mode, interval, keep_images, keep_for, max) @ foo",
      'error: interval in [demo] has no effect without mode = "safe" @ interval',
    ]);
    assert.deepStrictEqual(manifest('\n[demo]\nmode = "safe"\ninterval = "500ms"\n'), ['error: interval in [demo] must be at least 1s, not "500ms" @ "500ms"']);
    assert.deepStrictEqual(manifest('\n[demo]\ninterval = "10s"\nkeep_images = 3\nkeep_for = "1h"\n'), [
      'error: [demo] needs mode (How it runs) @ demo',
      'error: interval in [demo] has no effect without mode = "safe" @ interval',
      'error: keep_images and keep_for in [demo] are not written together @ demo',
    ]);
    assert.deepStrictEqual(manifest('\n[demo]\nmode = "fast"\n\n[[demo.workers.a]]\ncount = 0\n\n[demmo]\nx = 1\n'), [
      'error: count in [demo.workers.a] must be at least 1, not 0 @ 0',
      'error: unknown table [demmo] (demo: did you mean [demo]?) @ demmo',
    ]);
    // without a schema that applies: an unknown table is koloq's warning, nothing more
    assert.deepStrictEqual(manifest('\n[other]\nx = 1\n'), ['warning: [other] is not a table of koloq.toml: koloq ignores it @ other']);
  });

  test('a descriptor: a described table checked, another schema\'s without effect', () => {
    const schemas = shippedSchemas(std);
    const known = ['actor', 'supervision', 'restart', 'mailbox', 'stream', 'lifecycle', 'relations'];
    const check = (descriptor: string, manifestText: string) => {
      const text = '[actor]\nclass = "cart.Cart"\n' + descriptor;
      return checkFile('descriptor', parseToml(text).root, known, schemas, parseToml(HEAD + manifestText).root).findings
        .map(f => `${f.error ? 'error' : 'warning'}: ${f.message} @ ${text.slice(f.span[0], f.span[1])}`);
    };
    assert.deepStrictEqual(check('\n[durability]\nsize = "64M"\n[mailbox]\ncapacity = 4\n', '[demo]\nmode = "fast"\n'), []);
    assert.deepStrictEqual(check('\n[durability]\nsize = "2G"\n\n[durabilty]\n', '[demo]\nmode = "fast"\n'), [
      'error: size in [durability] must be at most 1G, not "2G" @ "2G"',
      // a descriptor: an unknown table is a warning unless a schema that extends the base applies
      'warning: unknown table [durabilty] (demo: did you mean [durability]?) @ durabilty',
    ]);
    assert.deepStrictEqual(check('\n[durability]\nsize = "64M"\n', ''), ['warning: [durability] has no effect: the package declares none of [demo] @ durability']);
  });

  test('the language of a schema, the hover and completion of a described table', async function () {
    this.timeout(30000);
    process.env.KQ_TEST_SCHEMA_STD_LIB = std;
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-extpkg-')));
    try {
      const schemaFile = path.join(dir, 'demo.schema.toml');
      fs.writeFileSync(schemaFile, SCHEMA.replace('type = "duration"\nmin', 'type = "duraton"\nmin'));
      const schemaDoc = await vscode.workspace.openTextDocument(schemaFile);
      assert.strictEqual(schemaDoc.languageId, EXTENSION_LANGUAGE);
      const problems = await waitFor(() => vscode.languages.getDiagnostics(schemaDoc.uri), d => d.length > 0, 'the schema\'s diagnostics', 10000);
      assert.deepStrictEqual(problems.map(d => d.message), ['unknown type "duraton"']);

      fs.mkdirSync(path.join(dir, 'app', 'runtime'), { recursive: true });
      const manifestFile = path.join(dir, 'app', 'koloq.toml');
      fs.writeFileSync(manifestFile, HEAD + '\n[demo]\nmode = "fast"\n\n');
      const document = await vscode.workspace.openTextDocument(manifestFile);
      const hover = ((await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, new vscode.Position(5, 1))) ?? [])
        .flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value)).join('\n');
      assert.match(hover, /How it runs[\s\S]*`"fast"`, `"safe"`[\s\S]*Required[\s\S]*configuration schema demo/);
      const items = (await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, new vscode.Position(6, 0))).items
        .map(i => typeof i.label === 'string' ? i.label : i.label.label);
      assert.ok(items.includes('interval') && items.includes('keep_for') && !items.includes('mode'), items.join(', '));

      const actorFile = path.join(dir, 'app', 'runtime', 'Cart.actor');
      fs.writeFileSync(actorFile, '[actor]\nclass = "Cart"\n\n[durability]\nsize = "2G"\n');
      const actor = await vscode.workspace.openTextDocument(actorFile);
      const found = await waitFor(() => vscode.languages.getDiagnostics(actor.uri), d => d.some(x => /at most 1G/.test(x.message)), 'the descriptor\'s check', 10000);
      assert.ok(!found.some(d => /is not a section of a descriptor/.test(d.message)), found.map(d => d.message).join('\n'));
    } finally {
      delete process.env.KQ_TEST_SCHEMA_STD_LIB;
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
