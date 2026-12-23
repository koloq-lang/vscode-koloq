// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { applying, checkFile, checkGovernedFile, findingText, importsOf, MANIFEST_TABLES, readSchema, resolve, Schema, schemaProblems, shippedSchemas } from '../../manifest/extschema';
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
      ["unknown key 'when' in [applies] (tables, modules, alone, files, published-as, codes) @ when"]);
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
      'unknown check "nope" (class-in-package, one-name-per-class, member-of-implemented, member-of-dependency, function-of-package, subset-of, route, implemented-interface, published-by-package, interface-of-package) @ "nope"',
    ]);
  });

  test('references, published-as, and when a schema applies: tables, modules, alone (2.19 rules 2, 8)', () => {
    const extra = SCHEMA.replace('tables = ["demo"]', 'tables = ["demo"]\nmodules = ["demo_lib"]\nalone = ["demo_alone"]\npublished-as = { table = "demo.workers.<name>", class = "class", kind = "kind" }')
      + '[[table]]\nfile = "manifest"\npath = "demo_alone"\nabout = "Read alone"\nreference = [{ check = "class-in-package", key = "class", kind = "actor" }]\n\n'
      + '[[table.key]]\nname = "class"\ntype = "class"\nabout = "A class"\n';
    assert.deepStrictEqual(read(extra), []);
    assert.deepStrictEqual(read(extra.replace('kind = "actor" }', 'kind = "actor", why = "x" }').replace(', class = "class", kind = "kind" }', ' }')), [
      'published-as needs table, class and kind @ published-as',
      "unknown key 'why' in a reference (check, key, kind, of, signature, with, keyed, code) @ why",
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

  /** The keys runtime.schema.toml gives [mailbox] of a descriptor, in its order: what an unknown key of it lists. */
  const mailboxKeys = (base: Schema) => base.tables.find(t => t.file === 'descriptor' && t.segments.join('.') === 'mailbox')!
    .keys.filter(k => !k.renamed).map(k => k.name).join(', ');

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
    const mailbox = mailboxKeys(base);
    // the list is read by readSchema, the code under test: once, the schema of koloq main as it is written
    assert.strictEqual(mailbox, 'limit, when_full, expired');
    const forms = readSchema(FORMS, 'forms.schema.toml').schema!;
    assert.deepStrictEqual(resolve([base, forms]), []);
    const descriptor = '[actor]\nclass = "a.B"\n[attributes]\ncustomer = "string"\nCustomer = "int"\nregion = "place"\n[mailbox]\nlimit = 0\nalert_above = 1.5\nalert_abov = 1\n';
    const result = checkFile('descriptor', parseToml(descriptor).root, [], [base, forms], parseToml('[forms]\n').root, [], undefined, true);
    // a key of the base (limit) is the runtime's checks', not the schema's
    assert.deepStrictEqual(result.findings.map(f => `${f.error ? 'error' : 'warning'}: ${f.message} @ ${descriptor.slice(f.span[0], f.span[1])}`), [
      'error: the key \'Customer\' of [attributes] is not a key ("retry_limit") @ Customer',
      'error: "place" is not allowed for <attribute> in [attributes] ("string", "int", "bool") @ "place"',
      'error: alert_above in [mailbox] must be in ]0, 1], not 1.5 @ 1.5',
      `error: unknown key 'alert_abov' in [mailbox] (runtime: ${mailbox}; forms: alert_above) @ alert_abov`,
    ]);
    assert.ok(result.based);

    // security.toml checked in a package without [forms]: its presence applies the schema to it alone
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-security-')));
    try {
      const owner = { root: parseToml('[package]\nname = "cart_api"\n').root, dir };
      const security = '[access.name."kam:billing.*"]\ncallers = ["a"]\n[access.name."ext:stripe"]\ncallers = ["b"]\n[acess]\n';
      assert.strictEqual(checkGovernedFile('security.toml', parseToml(security).root, [forms], owner), undefined);
      fs.writeFileSync(path.join(dir, 'security.toml'), security);
      assert.deepStrictEqual((checkGovernedFile('security.toml', parseToml(security).root, [forms], owner) ?? []).map(f => f.message), [
        'the name \'ext:stripe\' in [access.name."ext:stripe"] is not a published name ("kam:<name>" or "kam:<prefix>.*")',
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
      `warning: unknown key 'limt' in [mailbox] (runtime: ${mailboxKeys(base())})`,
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
  // ---- the schema format of D55 (koloq 2.19, T393): codes, unique, conditions, values-with, route ----

  test('the attributes of D55 read, and refused where they do not fit', () => {
    const D55 = [
      'format = 1', 'name = "demo"', '', '[applies]', 'tables = ["demo"]', 'codes = { unknown-table = "DEM-E001", unknown-key = "DEM-E002", common = "DEM-E121" }', '',
      '[[table]]', 'file = "manifest"', 'path = "env"', 'about = "Refused beside [demo]"', 'with = { manifest = "demo", written = false }', 'code = "DEM-E101"', '',
      '[[table]]', 'file = "manifest"', 'path = "demo.item"', 'array = true', 'unique = "name"', 'code = "DEM-E102"', 'about = "An item"',
      'with = { manifest = "package.targets", has_not = "kqx" }', 'message = "is not allowed in a program"',
      'reference = [{ check = "route", key = "route", keyed = { key = "kind", is = ["group", "on-demand"] }, code = "DEM-E104" }]', '',
      '[[table.key]]', 'name = "name"', 'type = "string"', 'pattern = \'[a-z]+\'', 'required = true', 'about = "Its name"', '',
      '[[table.key]]', 'name = "kind"', 'type = "enum"', 'values = ["single", "group", "on-demand", "private"]', 'about = "Its kind"',
      'values-with = [{ value = "private", with = { manifest = "mesh" }, message = "only with [mesh]" }]', '',
      '[[table.key]]', 'name = "factory"', 'type = "function"', 'about = "Its factory"',
      'with = { key = "kind", is = ["on-demand", "group"] }', 'required = { key = "kind", is = "on-demand" }', 'code = "DEM-E103"', '',
      '[[table.key]]', 'name = "buckets"', 'type = "array"', 'items = "int"', 'order = "increasing"', 'about = "Its buckets"', '',
      '[[table.key]]', 'name = "route"', 'type = "string"', 'about = "Its route"', '',
    ].join('\n') + '\n';
    assert.deepStrictEqual(read(D55), []);
    assert.deepStrictEqual(read(D55.replace('code = "DEM-E101"', 'code = "E101"\n[[table.key]]\nname = "x"\ntype = "int"\nabout = "x"')
      .replace('unique = "name"\n', '').replace('array = true', 'array = true\nunique = 1')
      .replace('written = false', 'written = true').replace('check = "route", key', 'check = "subset-of", key').replace('order = "increasing"', 'order = "up"')), [
      '[env] is koloq\'s: a schema gives it only with, message and code, never a [[table.key]] @ "env"',
      'written is written only as written = false @ true',
      '[[table]].code must be a code such as "KAM-E102", not "E101" @ "E101"',
      '[[table]].unique must be a string @ 1',
      'keyed is for the check route @ keyed',
      'order is "increasing", not "up" @ "up"',
    ]);
    const schema = readSchema(D55, 'demo.schema.toml').schema!;
    const check = (text: string) => {
      const root = parseToml(text).root;
      return checkFile('manifest', root, MANIFEST_TABLES, [schema], root, [], undefined, undefined, text).findings
        .map(f => `${findingText(f)} @ ${text.slice(0, f.span[0]).split('\n').length}`);
    };
    const LIB = '[package]\nname = "app"\nversion = "0.1.0"\ntargets = ["kqd"]\n\n[demo]\n\n';
    assert.deepStrictEqual(check(LIB + '[[demo.item]]\nname = "a"\nkind = "single"\n'), []);
    // in any order: each error once
    assert.deepStrictEqual(check(LIB + '[env]\nHOME = {}\n\n[[demo.item]]\nname = "a"\nkind = "private"\nfactory = "make"\nbuckets = [1, 5, 3]\nroute = "GET /a/{key}"\ncolour = 1\n\n'
      + '[[demo.item]]\nname = "a"\nkind = "on-demand"\nroute = "GET /b/{x}/{x}"\n\n[[demo.item]]\nname = "B"\nkind = "group"\n\n[demo.other]\n').sort(), [
      'error[DEM-E101]: [env] is not allowed with [demo] @ 8',
      'error[DEM-E104]: route GET /a/{key}: {key} is refused: the URL of this name carries no actor\'s key @ 16',
      'error[DEM-E002]: [[demo.item]] name = "a": unknown key `colour`; allowed: name, kind, factory, buckets, route @ 17',
      'error[DEM-E102]: [[demo.item]] name = "a": the elements of buckets must be strictly increasing: 3 follows 5 @ 15',
      'error[DEM-E103]: [[demo.item]] name = "a": factory has no effect without kind = "on-demand" or "group" @ 14',
      'error[DEM-E102]: [[demo.item]] name = "a": kind = "private" only with [mesh] @ 13',
      'error[DEM-E121]: the name `a` is already declared at line 12 @ 20',
      'error[DEM-E104]: route GET /b/{x}/{x}: the parameter {x} is named twice @ 22',
      'error[DEM-E104]: route GET /b/{x}/{x}: the path needs {key}, the actor\'s key, under kind = "group" or "on-demand" @ 22',
      'error[DEM-E103]: [[demo.item]] name = "a": needs factory (Its factory) @ 19',
      'error[DEM-E102]: [[demo.item]] name = "B": name must match \'[a-z]+\', not "B" @ 25',
      'error[DEM-E001]: unknown table [demo.other] (neither koloq\'s nor demo\'s) @ 28',
    ].sort());
    // a program (`targets` not written is a program): the table refused with its message, named as koloq names it
    assert.deepStrictEqual(check('[package]\nname = "app"\nversion = "0.1.0"\n\n[demo]\n\n[[demo.item]]\nname = "a"\n'),
      ['error[DEM-E102]: [[demo.item]] name = "a": [demo.item] is not allowed in a program @ 7']);
  });

  /** The Actor Mesh schemas of a Koloq tree (`std/policy`): `mesh` (T393, KAM annex A.1) and `runtime`. */
  const MESH_STD = () => path.dirname(path.dirname(koloqTree('std/policy/mesh.schema.toml')));
  const A1 = path.resolve(__dirname, '../../../test-fixtures/kam-a1');

  test('the examples of KAM annex A.1 section 5: no false diagnostic', () => {
    for (const pkg of ['cart', 'shop_gateway', 'forge', 'forge/builder']) {
      const dir = path.join(A1, pkg);
      const problems = manifestProblems(fs.readFileSync(path.join(dir, 'koloq.toml'), 'utf8'), MESH_STD(), dir).filter(p => p.severity !== 'information');
      assert.deepStrictEqual(problems.map(p => p.message), [], pkg);
    }
    // koloq refuses its package name (2.2, no `.`): the annex's example, not the extension
    const dir = path.join(A1, 'acme.converter');
    assert.deepStrictEqual(manifestProblems(fs.readFileSync(path.join(dir, 'koloq.toml'), 'utf8'), MESH_STD(), dir).filter(p => p.severity !== 'information')
      .map(p => p.message), ['[package].name must match [a-z0-9][a-z0-9_-]* (ASCII)']);
    assert.deepStrictEqual(manifestProblems('[package]\nname = "app"\nversion = "0.1.0"\n\n[application]\nname = "Forge"\n', MESH_STD()).map(p => p.message), [
      '[application] is not allowed in a package that is not the root of a workspace',
      '[application].name is one segment of a published name: a lowercase ASCII letter, then lowercase letters, digits, _ and -, got "Forge"',
    ]);
  });

  test('the forms of A.1 refused with their codes (A.10), as koloq refuses them', () => {
    const problems = (text: string) => manifestProblems(text, MESH_STD()).filter(p => p.code)
      .map(p => `error[${p.code}]: koloq.toml:${text.slice(0, p.span[0]).split('\n').length}: ${p.message}`);
    const nomads = (rest: string) => problems('[package]\nname = "cart"\nversion = "0.1.0"\ntargets = ["kqd"]\n\n[mesh]\n\n' + rest);
    // as koloq's test: each line begins one of the errors
    const has = (out: string[], line: string) => assert.ok(out.some(l => l.startsWith(line)), `${line}\n--- not among:\n${out.join('\n')}`);
    let out = problems('[package]\nname = "app"\nversion = "0.1.0"\n\n[mesh]\n\n[[bus.actor]]\nname = "a"\nclass = "A"\nkind = "single"\n');
    has(out, 'error[KAM-E101]: koloq.toml:5: [mesh] is not allowed in a package that has a program');
    out = nomads('[env]\nHOME = {}\n\n[log]\njournal = false\n');
    has(out, 'error[KAM-E101]: koloq.toml:8: [env] is not allowed in an Actor Mesh package');
    has(out, 'error[KAM-E101]: koloq.toml:12: journal in [log] is not allowed with [mesh]');
    out = nomads('[[bus.actor]]\nname = "one"\nclass = "One"\nkind = "single"\nexpose.jsonrpc = ["api.Api"]\nexpose.http = [\n  { route = "GET /one/{key}", message = "api.Api.get" },\n  { route = "GET /y", message = "other.Api.get" },\n  { route = "GET /z" },\n]\n');
    has(out, 'error[KAM-E104]: koloq.toml:14: route GET /one/{key}: {key} is refused: the URL of this name carries no actor\'s key');
    has(out, 'error[KAM-E104]: koloq.toml:15: route GET /y: message other.Api.get is not of an interface the name exposes');
    has(out, 'error[KAM-E104]: koloq.toml:16: [[bus.actor]] name = "one": expose.http needs message');
    out = nomads('[[config]]\nname = "token"\ndescription = "a token"\nsecret = true\ndefault = "x"\n\n[[telemetry.metric]]\nname = "size"\nkind = "histogram"\nhelp = "size"\nbuckets = [10, 5]\n');
    has(out, 'error[KAM-E106]: koloq.toml:12: [[config]] name = "token": default has no effect without secret other than "true": a required or secret key has no default');
    has(out, 'error[KAM-E107]: koloq.toml:18: [[telemetry.metric]] name = "size": the elements of buckets must be strictly increasing: 5 follows 10: buckets are required with "histogram" and refused elsewhere');
    out = nomads('[[bus.actor]]\nname = "cart"\nclass = "A"\nkind = "single"\n\n[[bus.actor]]\nname = "cart"\nclass = "B"\nkind = "single"\nkinds = 1\n\n[bus.actors.cart]\nclass = "C"\n');
    has(out, 'error[KAM-E121]: koloq.toml:14: the name `cart` is already declared at line 9');
    has(out, 'error[KAM-E002]: koloq.toml:17: [[bus.actor]] name = "cart": unknown key `kinds`; allowed: name, class, kind, factory, handover, prepare, handover_parallel');
    has(out, 'error[KAM-E001]: koloq.toml:19: unknown table [bus.actors] (mesh: did you mean [bus.actor]?)');
  });

  test('a malformed capability reads as koloq build says it (`malformed` of a key)', () => {
    // read as LF: a checkout with core.autocrlf gives the fixture CRLF
    const cart = fs.readFileSync(path.join(A1, 'cart', 'koloq.toml'), 'utf8').replace(/\r\n/g, '\n');
    const star = cart.replace('    "service:http:*.partner.com",\n', '    "service:http:*.partner.com",\n    "*",\n');
    assert.notStrictEqual(star, cart);
    const why = 'a capability is "service:<service>:<target>[:<mode>]", and a joker "*." only leads its target';
    assert.deepStrictEqual(manifestProblems(star, MESH_STD(), path.join(A1, 'cart')).filter(p => p.code).map(p => `${p.code}: ${p.message}`),
      [`KAM-E105: the capability \`*\` is malformed: ${why}`]);
    // a schema may write the attribute, a string
    const schema = (extra: string) => 'format = 1\nname = "demo"\n\n[applies]\ntables = ["demo"]\n\n[[table]]\nfile = "manifest"\npath = "demo"\nabout = "d"\n\n'
      + `[[table.key]]\nname = "tag"\ntype = "string"\npattern = '[a-z]+'\nabout = "a tag"\n${extra}`;
    assert.deepStrictEqual(readSchema(schema('malformed = "tag"\nmessage = "lowercase letters"\n'), 'demo.schema.toml').problems, []);
    assert.ok(readSchema(schema('malformed = 3\n'), 'demo.schema.toml').problems.some(p => p.message.includes('malformed')));
  });

  test('the common rules on headers (A.1 § 1.7, rules 17 and 18), as koloq refuses them', () => {
    const problems = (text: string) => manifestProblems(text, MESH_STD()).filter(p => p.code)
      .map(p => `error[${p.code}]: koloq.toml:${text.slice(0, p.span[0]).split('\n').length}: ${p.message}`);
    const nomads = (rest: string) => problems('[package]\nname = "cart"\nversion = "0.1.0"\ntargets = ["kqd"]\n\n[mesh]\n\n' + rest);
    // koloq's test_the_common_rules_on_headers: what details an element is written as dotted keys or inline
    const name = '[[bus.actor]]\nname = "one"\nclass = "One"\nkind = "single"\n';
    assert.deepStrictEqual(nomads(name + 'expose.jsonrpc = ["api.Api"]\n'), []);
    assert.deepStrictEqual(nomads(name + 'expose = { jsonrpc = ["api.Api"] }\n'), []);
    assert.deepStrictEqual(nomads(name + 'expose.http = [{ route = "GET /one", message = "api.Api.get" }]\nexpose.jsonrpc = ["api.Api"]\n'), []);
    assert.deepStrictEqual(nomads(name + '\n  [bus.actor.expose]   # what it exposes\njsonrpc = ["api.Api"]\n'), [
      'error[KAM-E121]: koloq.toml:13: [bus.actor.expose]: an element of [[bus.actor]] has no sub-table: write expose.<key> = … in the element, or an inline value',
    ]);
    assert.deepStrictEqual(nomads(name + 'expose.jsonrpc = ["api.Api"]\n\n[[bus.actor.expose.http]] # a route\nroute = "GET /one"\nmessage = "api.Api.get"\n'), [
      'error[KAM-E121]: koloq.toml:14: [[bus.actor.expose.http]]: an element of [[bus.actor]] has no sub-table: write expose.http.<key> = … in the element, or an inline value',
    ]);
    // implemented-interface (A.1 § 6.1 rule 5) is read; it needs the code, which the extension has not
    const mesh = readSchema(fs.readFileSync(koloqTree('std/policy/mesh.schema.toml'), 'utf8'), 'mesh.schema.toml');
    assert.deepStrictEqual(mesh.problems.map(p => p.message), []);
    assert.ok(mesh.schema!.tables.some(t => t.references.some(r => r.check === 'implemented-interface')));
  });

  /** The schemas of the T399 branch of koloq (2980b0d): `[[file]] needs`, `published-by-package`, `interface-of-package`. */
  const T399_STD = path.resolve(__dirname, '../../../test-fixtures/t399-std');

  test('[[file]] needs and the checks of security.toml, as koloq reads them (T399)', () => {
    // the schemas of the T399 branch read clean
    const schemas = ['mesh', 'runtime'].map(n => {
      const text = fs.readFileSync(path.join(T399_STD, 'policy', `${n}.schema.toml`), 'utf8');
      assert.deepStrictEqual(read(text, `${n}.schema.toml`), [], n);
      return readSchema(text, `${n}.schema.toml`).schema!;
    });
    assert.deepStrictEqual(resolve(schemas), []);
    assert.deepStrictEqual(schemaProblems(fs.readFileSync(path.join(T399_STD, 'policy', 'mesh.schema.toml'), 'utf8'), 'mesh.schema.toml', T399_STD), []);
    const mesh = schemas[0];
    assert.deepStrictEqual(mesh.files.map(f => [f.kind, f.needs.join(), f.needsCode, f.needsMessage]),
      [['security', 'published-name,exported-interface', 'KAM-E120', 'the package publishes no name and exports no interface']]);
    const checks = mesh.tables.filter(t => t.file === 'security').flatMap(t => t.references.map(r => `${t.segments.join('.')} ${r.check} ${r.key}${r.kind ? ` ${r.kind}` : ''} ${r.code}`));
    assert.deepStrictEqual(checks, [
      'access.name published-by-package target KAM-E120',
      'access.interface interface-of-package target KAM-E120',
      'access.member interface-of-package target member KAM-E120',
      'inspection published-by-package name KAM-E120',
    ]);
    // needs: any, a non-empty list of what koloq knows, code and message; nothing else
    const FILE = (needs: string) => ['format = 1', 'name = "demo"', '[applies]', 'tables = ["demo"]', '[[file]]', 'kind = "security"', 'path = "security.toml"', needs,
      '[[table]]', 'file = "security"', 'path = "access"', 'about = "x"', '[[table.key]]', 'name = "a"', 'type = "int"', 'about = "a"'].join('\n') + '\n';
    assert.deepStrictEqual(read(FILE('needs = { any = ["exported-interface"], code = "KAM-E120", message = "m" }')), []);
    assert.deepStrictEqual(read(FILE('needs = { any = [], code = "KAM-E120", message = "m" }')), ['needs takes any (a non-empty list), message and code @ needs']);
    assert.deepStrictEqual(read(FILE('needs = { any = ["published-name"], message = "m" }')), ['needs takes any (a non-empty list), message and code @ needs']);
    assert.deepStrictEqual(read(FILE('needs = "published-name"')), ['needs takes any (a non-empty list), message and code @ needs']);
    assert.deepStrictEqual(read(FILE('needs = { any = ["published-name", "own-class"], code = "KAM-E120", message = "m", when = 1 }')), [
      "unknown key 'when' in needs (any, code, message) @ when",
      'needs any: unknown "own-class" (published-name, exported-interface) @ "own-class"',
    ]);
    assert.deepStrictEqual(read(FILE('needs = { any = ["published-name"], code = "E120", message = "m" }')).length, 1);
  });

  test('published-by-package before compiling: a name of security.toml is one the manifest publishes', () => {
    const schemas = shippedSchemas(T399_STD);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-t399-')));
    const CART = '[package]\nname = "cart"\nversion = "1.5.0"\ntargets = ["kqd"]\n\n[mesh]\n\n[[bus.actor]]\nname = "cart"\nclass = "store.Basket"\nkind = "on-demand"\nfactory = "store.open"\n';
    const check = (manifestText: string, security: string) => {
      fs.writeFileSync(path.join(dir, 'koloq.toml'), manifestText);
      fs.writeFileSync(path.join(dir, 'security.toml'), security);
      return (checkGovernedFile('security.toml', parseToml(security).root, schemas, { root: parseToml(manifestText).root, dir }, security) ?? [])
        .map(f => `${findingText(f)} @ ${security.slice(0, f.span[0]).split('\n').length}`);
    };
    try {
      // koloq's test_the_targets_of_security_toml, the cases decided before compiling
      assert.deepStrictEqual(check(CART, '[[access.name]]\ntarget = "kam:cart"\nroles = ["shop"]\n\n[[inspection]]\nname = "kam:cart"\narguments = "deny"\n'), []);
      assert.deepStrictEqual(check(CART + '\n[[bus.actor]]\nname = "shop.front"\nclass = "store.Front"\nkind = "single"\n', '[[access.name]]\ntarget = "kam:shop.*"\nroles = ["shop"]\n'), []);
      assert.deepStrictEqual(check(CART, '[[access.name]]\ntarget = "kam:cart.*"\nroles = ["shop"]\n'),
        ['error[KAM-E120]: [[access.name]] target = "kam:cart.*": the package publishes no name under kam:cart.* @ 2']);
      assert.deepStrictEqual(check(CART, '[[access.name]]\ntarget = "kam:carts"\nroles = ["shop"]\n\n[[inspection]]\nname = "kam:shop.*"\nstate = "deny"\n'), [
        'error[KAM-E120]: [[access.name]] target = "kam:carts": the package publishes no name kam:carts @ 2',
        'error[KAM-E120]: [[inspection]] name = "kam:shop.*": the package publishes no name under kam:shop.* @ 6',
      ]);
      assert.deepStrictEqual(check('[package]\nname = "cart_api"\nversion = "1.2.0"\n', '[[access.name]]\ntarget = "kam:cart"\nroles = ["shop"]\n'), [
        'error[KAM-E120]: [[access.name]] target = "kam:cart": the package publishes no name: the roles and the inspection of a name go in the security.toml of the package that publishes it @ 2',
      ]);
      // the old prefix of a published name is told; the other checks are the build's
      assert.deepStrictEqual(check(CART, '[[access.name]]\ntarget = "cnx:cart"\nroles = ["shop"]\n'), [
        'error: [[access.name]] target = "cnx:cart": target is a published name ("kam:<name>" or "kam:<prefix>.*"), not "cnx:cart" (the prefix of a published name is kam:, no longer cnx:) @ 2',
      ]);
      assert.deepStrictEqual(check(CART, '[[access.interface]]\ntarget = "cart_api.Cartt"\nroles = ["customer"]\n'), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a diagnostic shows the code of its error', async () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-kam-')));
    process.env.KQ_TEST_SCHEMA_STD_LIB = MESH_STD();
    try {
      const cart = await vscode.workspace.openTextDocument(path.join(A1, 'cart', 'koloq.toml'));
      await waitFor(() => vscode.languages.getDiagnostics(cart.uri), () => true, 'the cart\'s check', 2000);
      assert.deepStrictEqual(vscode.languages.getDiagnostics(cart.uri).filter(d => d.source === 'koloq.toml' && d.severity <= vscode.DiagnosticSeverity.Warning).map(d => d.message), []);
      const file = path.join(dir, 'koloq.toml');
      fs.writeFileSync(file, '[package]\nname = "cart"\nversion = "0.1.0"\ntargets = ["kqd"]\n\n[mesh]\n\n[[bus.actor]]\nname = "cart"\nclass = "A"\nkind = "single"\n\n[[bus.actor]]\nname = "cart"\nclass = "B"\nkind = "single"\n');
      const document = await vscode.workspace.openTextDocument(file);
      const found = await waitFor(() => vscode.languages.getDiagnostics(document.uri), d => d.some(x => x.code === 'KAM-E121'), 'the code KAM-E121', 10000);
      const twice = found.find(x => x.code === 'KAM-E121')!;
      assert.strictEqual(twice.message, 'the name `cart` is already declared at line 9');
      assert.strictEqual(twice.range.start.line, 13);
    } finally {
      delete process.env.KQ_TEST_SCHEMA_STD_LIB;
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
