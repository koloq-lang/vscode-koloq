// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseCompilerOutput } from '../../build/diagnostics';
import { runKoloq } from '../../build/resolver';
import { packageRuntimeFiles } from '../../packages/packagesView';
import { checkDescriptor, checkRuntimeToml, parseRuntimeFile, parseSize, parseSpanNs } from '../../runtime/format';
import { actorClassesIn, descriptorText, distinctActorClasses } from '../../runtime/runtime';
import { koloqTree, waitFor } from './fixture';
import { toolchainNames } from '../../build/cliNames';

const messages = (problems: { severity: string; message: string }[]) => problems.map(p => `${p.severity}: ${p.message}`);

/** The actor runtime's files (doc/tools/spec/runtime-config.md). */
suite('Runtime files', () => {
  let root: string;

  suiteSetup(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-runtime-')));
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'runtime'));
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "app"\nversion = "1.0.0"\ntargets = ["kqx"]\n');
    fs.writeFileSync(path.join(root, 'src', 'main.kq'),
      'program app\n\nactor class Worker extends Actor {\n    fn init() var {\n    }\n}\n\nactor class Idle extends Actor {\n    fn init() var {\n    }\n}\n\nfn main() {\n}\n');
    fs.writeFileSync(path.join(root, 'runtime', 'worker.actor'), '[actor]\nclass = "Worker"\npool = "io"\n\n[restart]\npolicy = "always"\n');
    fs.writeFileSync(path.join(root, 'runtime', 'runtime.toml'), '[runtime]\ncall_wait_timeout = "5s"\n\n[runtime.pools.io]\nthreads = 2\n');
  });

  test('a descriptor checked as the VM does (2.2): its class, the values of its keys, a line of another form', () => {
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nclass = "W"\n[restart]\npolicy = "sometimes"\n'))),
      ['error: line 4: [restart].policy must be "always", "on-failure" or "never": policy = "sometimes"']);
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nname = "w"\n'))), ['error: [actor].class is missing']);
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nclass = "W"\n[supervision]\nmax_restarts = "3"\nwithin = "0s"\n'))), [
      'error: line 4: [supervision].max_restarts must be an integer from 0 to 2147483647: max_restarts = "3"',
      'error: line 5: [supervision].within must be a duration in a string, from 1ms to 24day 20h 31min 23s 647ms ("30s", "1min 30s"): within = "0s"']);
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nclass = "W" # the worker\nnot a line\n'))),
      ["error: line 3 is not 'key = value' nor a [section]: not a line"]);
    // the durations (2.3): a string as systemd.time(7) writes one, within bounds; the names before 1.0 refused with the new form
    const SPAN = 'a duration in a string, from 1ms to 24day 20h 31min 23s 647ms ("30s", "1min 30s")';
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile(
      '[actor]\nclass = "W"\ncall_wait_timeout = "1h 30min"\n[supervision]\nwithin = "1min"\n[restart]\ninitial_delay = "0s"\nmax_delay = "1.5s"\n'))), []);
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile(
      '[actor]\nclass = "W"\ncall_wait_timeout = 30000\n[supervision]\nwithin = "30"\n[restart]\ninitial_delay = "25day"\n'))), [
      `error: line 3: [actor].call_wait_timeout must be ${SPAN}: call_wait_timeout = 30000`,
      `error: line 5: [supervision].within must be ${SPAN}: within = "30"`,
      'error: line 7: [restart].initial_delay must be a duration in a string, from 0s to 24day 20h 31min 23s 647ms ("30s", "1min 30s"): initial_delay = "25day"']);
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile(
      '[actor]\nclass = "W"\ncall_wait_timeout_ms = 30000\n[supervision]\nwithin_seconds = 60\n[restart]\ninitial_delay_ms = 0\nmax_delay_ms = 0\n'))), [
      'error: line 3: [actor].call_wait_timeout_ms must be renamed: write `call_wait_timeout = "30s"`, a duration in a string: call_wait_timeout_ms = 30000',
      'error: line 5: [supervision].within_seconds must be renamed: write `within = "1min"`, a duration in a string: within_seconds = 60',
      'error: line 7: [restart].initial_delay_ms must be renamed: write `initial_delay = "500ms"`, a duration in a string: initial_delay_ms = 0',
      'error: line 8: [restart].max_delay_ms must be renamed: write `max_delay = "30s"`, a duration in a string: max_delay_ms = 0']);
    // the sizes, quoted or not, and the mailbox
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile(
      '[actor]\nclass = "W"\nheap_size = "64M"\nstack_size = 262144\n[mailbox]\nlimit = 100\nwhen_full = "drop-oldest"\n'))), []);
    // a size without quotes is refused, a number of bytes is not; a value without quotes is checked by its key
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nclass = "W"\nstack_size = 256K\nheap_size = 1048576\nname = worker\n'))), [
      'error: line 3: [actor].stack_size must be a size in a string, as `kqvm --stack-size` takes it (`stack_size = "256K"`), or a number of bytes: stack_size = 256K',
      'error: line 5: [actor].name must be a string: name = worker']);
    // what koloq build refuses as TOML, at its line
    const toml = (text: string) => checkDescriptor(parseRuntimeFile(text)).map(p => `${p.line + 1}: ${p.message}`);
    assert.deepStrictEqual(toml('[actor]\nclass = "W"\nmax_x = 1 2\n'), ['3: invalid TOML: expected the end of the line']);
    assert.deepStrictEqual(toml('[actor]\nclass = "W"\n[actor]\n'), ['3: invalid TOML: [actor] is defined twice']);
    assert.deepStrictEqual(toml('[actor]\nclass = "W"\nname = "w\n').slice(0, 1), ['3: invalid TOML: a newline in a single-line string']);
    assert.deepStrictEqual(toml('[actor]\nclass = "W"\n[restart]\npolicy = "always"\npolicy = "never"\n'), ["5: invalid TOML: 'policy' is defined twice"]);
    assert.deepStrictEqual(toml('[actor]\nclass = "W"\nclass = "V"\n'), ["3: invalid TOML: 'class' is defined twice"]);
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile(
      '[actor]\nclass = "W"\nheap_size = "lots"\n[mailbox]\nlimit = 0\nwhen_full = "spill"\nexpired = "skip"\n'))), [
      'error: line 3: [actor].heap_size must be a size in a string, as `kqvm --heap-size` takes it (`heap_size = "64M"`, "3G"), or a number of bytes: heap_size = "lots"',
      'error: line 5: [mailbox].limit must be an integer from 1 to 2147483647: limit = 0',
      'error: line 6: [mailbox].when_full must be "reject", "wait" or "drop-oldest": when_full = "spill"',
      // koloq's tests/lang/modules/runtime basics (a20): the same text
      'error: line 7: [mailbox].expired must be "run" or "drop": expired = "skip"']);
    assert.deepStrictEqual([parseSize('64M'), parseSize('1.5k'), parseSize('3GB'), parseSize('0'), parseSize('-1M'), parseSize('64X')],
      [64 * 1024 * 1024, 1536, 3 * 1024 ** 3, 0, 0, 0]);
    // ignored, so that a descriptor of a later version still loads (2.3)
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nclass = "W"\nweight = 3\n[later]\nx = 1\n'))).map(m => m.split(':')[0]), ['hint', 'hint']);
  });

  test('a duration read as the VM and the time module read it: the cases of tests/lang/modules/time/data/spans.txt', () => {
    const cases = fs.readFileSync(koloqTree('tests/lang/modules/time/data/spans.txt'), 'utf8')
      .split('\n').filter(l => l && !l.startsWith('#'));
    assert.ok(cases.length > 60, `${cases.length} cases`);
    const wrong = cases.flatMap(l => {
      const [text, expected] = l.split('\t');
      const got = parseSpanNs(text);
      return (got === undefined ? 'refused' : String(got)) === expected ? [] : [`${JSON.stringify(text)}: ${got}, expected ${expected}`];
    });
    assert.deepStrictEqual(wrong, []);
  });

  test('runtime.toml checked strictly (3.3): sections, keys, values, pool names', () => {
    assert.deepStrictEqual(messages(checkRuntimeToml(parseRuntimeFile('[runtime]\ncall_wait_timeout_ms = 0\n[runtime.pools.io]\nthreads = 4\nkind = "x"\n[pools]\n'))), [
      'error: line 2: call_wait_timeout_ms renamed: write `call_wait_timeout = "30s"`, a duration in a string: call_wait_timeout_ms = 0',
      "error: line 5: unknown key 'kind' in [runtime.pools.io]",
      'error: line 6: unknown section [pools]']);
    assert.deepStrictEqual(messages(checkRuntimeToml(parseRuntimeFile('threads = 2\n[runtime.pools.a b]\n'))), [
      "error: line 1: 'threads' is outside any section",
      'error: line 2: unknown section [runtime.pools.a b]']);
    assert.deepStrictEqual(messages(checkRuntimeToml(parseRuntimeFile('[runtime]\ncall_wait_timeout = "0s"\n[runtime.pools.io]\nthreads = two\n'))), [
      'error: line 2: call_wait_timeout must be a duration in a string, from 1ms to 24day 20h 31min 23s 647ms ("30s", "1min 30s"): call_wait_timeout = "0s"',
      'error: line 4: threads must be a positive integer: threads = two']);
    const many = Array.from({ length: 33 }, (_, i) => `[runtime.pools.p${i}]\nthreads = 1\n`).join('');
    assert.deepStrictEqual(messages(checkRuntimeToml(parseRuntimeFile(many))), ['error: line 65: more than 32 pools: [runtime.pools.p32]']);
  });

  test('the languages, and the checks as you type: a class no actor class declares, a class described twice', async () => {
    const worker = await vscode.workspace.openTextDocument(path.join(root, 'runtime', 'worker.actor'));
    assert.strictEqual(worker.languageId, 'koloq-actor');
    const toml = await vscode.workspace.openTextDocument(path.join(root, 'runtime', 'runtime.toml'));
    assert.strictEqual(toml.languageId, 'koloq-runtime');
    await vscode.window.showTextDocument(worker);
    await waitFor(() => vscode.languages.getDiagnostics(worker.uri), d => d.length === 0, 'no problem in worker.actor', 30000);
    fs.writeFileSync(path.join(root, 'runtime', 'other.actor'), '[actor]\nclass = "Worker"\n');
    const ghost = path.join(root, 'runtime', 'ghost.actor');
    fs.writeFileSync(ghost, '[actor]\nclass = "Ghost"\n');
    try {
    const ghostDoc = await vscode.workspace.openTextDocument(ghost);
    const found = await waitFor(() => vscode.languages.getDiagnostics(ghostDoc.uri), d => d.length > 0, 'the class not found', 30000);
    assert.match(found[0].message, /no actor class 'Ghost' in app's sources/);
    const twice = await vscode.workspace.openTextDocument(path.join(root, 'runtime', 'other.actor'));
    const both = await waitFor(() => vscode.languages.getDiagnostics(twice.uri), d => d.length > 0, 'the class described twice', 30000);
    assert.match(both[0].message, /class 'Worker' is declared twice: other.actor and worker.actor/);
    } finally {
      fs.rmSync(path.join(root, 'runtime', 'other.actor'), { force: true });
      fs.rmSync(ghost, { force: true });
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });

  test('[stream], and the sections koloq build checks: [lifecycle].start and [relations] (koloq 7.3 rule 5)', () => {
    // the guide's example: lists of targets on one line, read whole
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile(
      '[actor]\nclass = "shop.Gateway"\n\n[lifecycle]\nstart = "boot"\nrecover = "immediate"\n\n[relations]\n' +
      'requires = ["shop.LocalCache", "cnx:shop.database", "ext:pgsql"]\nwants = ["cnx:shop.cache",]\nafter = []\n' +
      'ready = "explicit"\nready_timeout = "8s"\n\n[stream]\ncredits = 32\nwhen_full = "drop-oldest"\n'))), []);
    const key = (text: string) => parseRuntimeFile(text).find(l => l.kind === 'key' && l.key === 'requires');
    assert.deepStrictEqual(key('[relations]\nrequires = [ "a.B" , "cnx:x" ] # two\n'), {
      kind: 'key', line: 1, section: 'relations', key: 'requires', keyStart: 0, keyEnd: 8, text: 'requires = [ "a.B" , "cnx:x" ]',
      raw: '[ "a.B" , "cnx:x" ]', value: ['a.B', 'cnx:x'], valueKind: 'list', valueStart: 11, valueEnd: 30, toml: undefined,
    });
    // each refusal of koloq build, at its line
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile(
      '[actor]\nclass = "W"\n[lifecycle]\nstart = "eager"\n[relations]\nrequires = "a.B"\nwants = ["", "c.D"]\nafter = ["cnx:"]\n' +
      'ready = "never"\nready_timeout = "0s"\nneeds = ["a.B"]\n[stream]\ncredits = 0\nwhen_full = "reject"\n'))), [
      'error: line 4: [lifecycle].start must be "on-demand" or "boot": start = "eager"',
      'error: line 6: [relations].requires must be a list of targets on one line: actor classes ("shop.LocalCache"), services ("cnx:shop.database"), external dependencies ("ext:pgsql"): requires = "a.B"',
      'error: line 7: [relations].wants holds a target that is not a name',
      "error: line 8: [relations].after: 'cnx:' names nothing",
      'error: line 9: [relations].ready must be "start" or "explicit": ready = "never"',
      'error: line 10: [relations].ready_timeout must be a duration in a string, from 1ms to 24day 20h 31min 23s 647ms ("30s", "1min 30s"): ready_timeout = "0s"',
      'error: line 11: unknown key [relations].needs (requires, wants, after, binds_to, part_of, ready, ready_timeout)',
      'error: line 13: [stream].credits must be an integer from 1 to 2147483647: credits = 0',
      'error: line 14: [stream].when_full must be "wait" or "drop-oldest": when_full = "reject"']);
    // a list over several lines: the VM reads a line at a time, and refuses the next one
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nclass = "W"\n[relations]\nrequires = [\n  "a.B",\n]\n'))), [
      'error: line 4: [relations].requires must be a list of targets on one line: actor classes ("shop.LocalCache"), services ("cnx:shop.database"), external dependencies ("ext:pgsql"): requires = [',
      "error: line 5 is not 'key = value' nor a [section]: \"a.B\",",
      "error: line 6 is not 'key = value' nor a [section]: ]"]);
    // a section neither the VM nor koloq reads is still a hint
    assert.deepStrictEqual(messages(checkDescriptor(parseRuntimeFile('[actor]\nclass = "W"\n[health]\n'))),
      ['hint: [health] is not a section of a descriptor: ignored (a later version may read it)']);
  });

  test('completion: the keys of a section with their defaults, the choices, the pools of runtime.toml', async () => {
    const file = path.join(root, 'runtime', 'scratch.actor');
    fs.writeFileSync(file, '[actor]\nclass = "Worker"\n\n[restart]\n\n');
    const doc = await vscode.workspace.openTextDocument(file);
    const at = async (line: number, text: string) => {
      const editor = await vscode.window.showTextDocument(doc);
      await editor.edit(e => e.replace(new vscode.Range(line, 0, line, doc.lineAt(line).text.length), text));
      const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', doc.uri, new vscode.Position(line, text.length));
      // this provider's: keys and values (other documents' words are mixed in a whole run)
      return list.items.filter(i => i.kind === vscode.CompletionItemKind.Property || i.kind === vscode.CompletionItemKind.EnumMember).map(i => typeof i.label === 'string' ? i.label : i.label.label);
    };
    try {
      assert.deepStrictEqual(await at(4, ''), ['policy', 'backoff', 'initial_delay', 'max_delay']);
      assert.deepStrictEqual(await at(4, 'backoff = '), ['"none"', '"linear"', '"exponential"']);
      assert.deepStrictEqual(await at(2, 'pool = '), ['"actors"', '"io"']);
      // a target of a relation: the actor classes of the sources, then the prefixes
      await at(4, '[relations]\n');
      const targets = async (text: string) => {
        const editor = await vscode.window.showTextDocument(doc);
        await editor.edit(e => e.replace(new vscode.Range(5, 0, 5, doc.lineAt(5).text.length), text));
        const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', doc.uri, new vscode.Position(5, text.length));
        return list.items.filter(i => i.kind === vscode.CompletionItemKind.Class || i.kind === vscode.CompletionItemKind.Keyword).map(i => i.label);
      };
      assert.deepStrictEqual(await targets('requires = ["Idle", "W'), ['Worker', 'Idle', 'cnx:', 'ext:']);
      assert.deepStrictEqual(await targets('ready = ["W'), []);
    } finally {
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      fs.rmSync(file, { force: true });
    }
  });

  test('hover on a key; a descriptor\'s class goes to its actor class', async () => {
    const doc = await vscode.workspace.openTextDocument(path.join(root, 'runtime', 'worker.actor'));
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', doc.uri, new vscode.Position(5, 2));
    const text = hovers.flatMap(h => h.contents.map(c => typeof c === 'string' ? c : (c as vscode.MarkdownString).value)).join('\n');
    assert.match(text, /When a failed or stopped actor restarts/);
    assert.match(text, /Default: `"on-failure"`/);
    const locations = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeDefinitionProvider', doc.uri, new vscode.Position(1, 11));
    assert.ok(locations.some(l => l.uri.fsPath === path.join(root, 'src', 'main.kq') && l.range.start.line === 2), JSON.stringify(locations));
  });

  test('an actor class written in pieces: each `partial actor class` piece, the header one kept for the class (spec 8.12)', () => {
    const text = 'module workers\n\nexport partial actor class Listener extends Actor {\n}\n\npartial actor class Listener {\n}\n\nexport required partial actor class Sink extends Actor {\n}\n';
    assert.deepStrictEqual(actorClassesIn(text, 'f.kq').map(c => [c.name, c.line, c.column, c.header]),
      [['workers.Listener', 2, 27, true], ['workers.Listener', 5, 20, false], ['workers.Sink', 8, 36, true]]);
    // `actor` on every piece: the class once, at the piece that carries `extends`, whatever the order
    const pieces = 'module workers\n\npartial actor class Pump {\n}\n\npartial actor class Pump extends Actor {\n}\n\nactor class Plain extends Actor {\n}\n';
    const found = actorClassesIn(pieces, 'g.kq');
    assert.deepStrictEqual(found.map(c => [c.name, c.line, c.header]), [['workers.Pump', 2, false], ['workers.Pump', 5, true], ['workers.Plain', 8, true]]);
    assert.deepStrictEqual(distinctActorClasses(found).map(c => [c.name, c.line]), [['workers.Pump', 5], ['workers.Plain', 8]]);
  });

  test('Create Actor Descriptor writes runtime/<Class>.actor, its class and the defaults commented', async () => {
    const written = await vscode.commands.executeCommand<string>('koloq.runtime.createDescriptor', { file: path.join(root, 'src', 'main.kq'), line: 7 });
    assert.strictEqual(written, path.join(root, 'runtime', 'Idle.actor'));
    assert.strictEqual(fs.readFileSync(written, 'utf8'), descriptorText('Idle'));
    assert.deepStrictEqual(checkDescriptor(parseRuntimeFile(descriptorText('Idle'))), [], 'a new descriptor has no problem');
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(path.join(root, 'src', 'main.kq')));
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider',
      vscode.Uri.file(path.join(root, 'src', 'main.kq')), new vscode.Range(2, 0, 2, 0));
    assert.ok(actions.some(a => a.title === 'Create Actor Descriptor for Worker' || a.title === 'Open the descriptor of Worker'), JSON.stringify(actions.map(a => a.title)));
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('an error koloq build finds in a runtime file, placed on its line (koloq 7.3 rule 2)', async function () {
    this.timeout(180000);
    const toml = path.join(root, 'runtime', 'runtime.toml');
    const kept = fs.readFileSync(toml, 'utf8');
    fs.writeFileSync(toml, '[runtime]\n# the pools\ntimeout = 3\n');
    try {
      const built = await runKoloq(['build', ...(await toolchainNames()).jsonEvents], root);
      const placed = parseCompilerOutput(built.stdout + built.stderr, root).filter(d => d.file === toml);
      assert.deepStrictEqual(placed.map(d => [d.line, d.message]), [[2, "app: unknown key 'timeout' in [runtime]"]], built.stderr);
    } finally {
      fs.writeFileSync(toml, kept);
    }
  });

  test('the package\'s runtime files for the Koloq Project view: the descriptors by class, then runtime.toml; [runtime] dir followed', () => {
    const files = packageRuntimeFiles(path.join(root, 'koloq.toml'))!;
    assert.deepStrictEqual(files.files.map(f => f.className ?? path.basename(f.file)), ['Idle', 'Worker', 'runtime.toml']);
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "app"\nversion = "1.0.0"\ntargets = ["kqx"]\n\n[runtime]\ndir = ""\n');
    assert.strictEqual(packageRuntimeFiles(path.join(root, 'koloq.toml')), undefined);
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "app"\nversion = "1.0.0"\ntargets = ["kqx"]\n');
  });
});
