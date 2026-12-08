// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { KoloqApi } from '../../extension';
import type { TestReporter } from '../../testing/testExplorer';

/**
 * The Test Explorer: test programs found without building, doc tests
 * and the cases of `tests/cases.toml` from the run, a wrong output as a diff.
 */
suite('Test Explorer', () => {
  let root: string;
  let api: KoloqApi;

  suiteSetup(async () => {
    api = await vscode.extensions.getExtension<KoloqApi>('koloq.vscode-koloq')!.activate();
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-tests-')));
    fs.mkdirSync(path.join(root, 'src'));
    fs.mkdirSync(path.join(root, 'tests'));
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "calc"\nversion = "1.0.0"\ntargets = ["kqs"]\n');
    fs.writeFileSync(path.join(root, 'src', 'calc.kq'),
      'module calc\n\n/#\nTwice.\n@example\n    calc.twice(2)   // => 4\n#/\nexport fn twice(n : int32) -> int32 {\n    return 2 * n\n}\n');
    fs.writeFileSync(path.join(root, 'tests', 'good.kq'), 'program good\n\nimport calc\n\nfn main() {\n}\n');
    fs.writeFileSync(path.join(root, 'tests', 'bad.kq'),
      'program bad\n\nimport calc\nimport io\nimport os\n\nfn main() {\n    io.println("boom")\n    os.exit(3)\n}\n');
  });

  const recorder = () => {
    const log: string[] = [];
    const reporter: TestReporter = {
      started: i => log.push(`started ${i.label}`),
      passed: i => log.push(`passed ${i.label}`),
      failed: (i, m, expected, actual) => log.push(expected === undefined
        ? `failed ${i.label}: ${m}` : `failed ${i.label}: ${JSON.stringify(expected)} != ${JSON.stringify(actual)}`),
      errored: (i, m) => log.push(`errored ${i.label}: ${m}`),
      skipped: i => log.push(`skipped ${i.label}`),
      output: () => undefined,
    };
    return { log, reporter };
  };
  const children = (item: vscode.TestItem) => {
    const out: vscode.TestItem[] = [];
    item.children.forEach(c => out.push(c));
    return out;
  };
  const calc = () => {
    let found: vscode.TestItem | undefined;
    api.tests.controller.items.forEach(i => { if (i.label === 'calc') { found = i; } });
    return found!;
  };

  test('the test programs, found without building', async () => {
    await api.tests.discover(root);
    assert.deepStrictEqual(children(calc()).map(c => c.label), ['bad', 'good']);
    assert.ok(!fs.existsSync(path.join(root, 'target')));
  });

  test('a run: each result, the program\'s output, the doc tests listed', async () => {
    const { log, reporter } = recorder();
    await api.tests.run([calc()], [], reporter);
    assert.deepStrictEqual(log, [
      'started bad', 'failed bad: boom', 'started good', 'passed good',
      'started calc.twice', 'passed calc.twice']);
    const doc = children(calc()).find(c => c.label === 'Doc tests')!;
    const [twice] = children(doc);
    assert.strictEqual(twice.description, 'doc/calc.twice');
    assert.strictEqual(twice.uri!.fsPath, path.join(root, 'src', 'calc.kq'));
    assert.strictEqual(twice.range!.start.line, 7);
  });

  test('one test alone', async () => {
    const { log, reporter } = recorder();
    const good = children(calc()).find(c => c.label === 'good')!;
    await api.tests.run([good], [], reporter);
    assert.deepStrictEqual(log, ['started good', 'passed good']);
  });

  test('one test under the profiler: its profile, in the release build by default', async function () {
    this.timeout(180000);
    const profiles: string[] = [];
    const { log, reporter } = recorder();
    reporter.profiled = (i, file) => profiles.push(`${i.label} ${file}`);
    const good = children(calc()).find(c => c.label === 'good')!;
    await api.tests.run([good], [], reporter, undefined, true);
    assert.deepStrictEqual(log, ['started good', 'passed good']);
    assert.deepStrictEqual(profiles, [`good ${path.join(root, 'target', 'release', 'test-profiles', 'good.kqprof')}`]);
    assert.ok(fs.existsSync(path.join(root, 'target', 'release', 'test-profiles', 'good.kqprof')));
  });

  test('the cases of tests/cases.toml, a reference, and a wrong output as a diff', async () => {
    const tests = path.join(root, 'tests');
    fs.mkdirSync(path.join(tests, 'references'), { recursive: true });
    fs.writeFileSync(path.join(tests, 'references', 'shout.ref'), 'HEY\n');
    fs.writeFileSync(path.join(tests, 'references', 'skip.kq'), 'not a test program');
    fs.writeFileSync(path.join(tests, 'shout.kq'), 'program shout\n\nimport calc\nimport io\n\nfn main() {\n    io.println("hey")\n}\n');
    fs.writeFileSync(path.join(tests, 'exit.kq'), 'program exit\n\nimport calc\nimport os\n\nfn main() {\n    os.exit(4)\n}\n');
    fs.writeFileSync(path.join(tests, 'cases.toml'), '[[case]]\nid = "exits-4"\nprogram = "exit"\n[case.expect]\ncode = 4\n');
    await api.tests.discover(root);
    assert.deepStrictEqual(children(calc()).filter(c => !c.children.size).map(c => c.label).sort(), ['bad', 'exit', 'good', 'shout']);
    const { log, reporter } = recorder();
    await api.tests.run([calc()], [], reporter);
    assert.ok(log.includes('failed shout: "HEY\\n" != "hey\\n"'), log.join('\n'));
    assert.ok(log.includes('passed exits-4'), log.join('\n'));
    // `exit` runs only in its case (it has no reference): no item of its own after a whole run.
    assert.deepStrictEqual(children(calc()).filter(c => !c.children.size).map(c => c.label).sort(), ['bad', 'good', 'shout']);
    const cases = children(calc()).find(c => c.label === 'Cases')!;
    const [exits] = children(cases);
    assert.strictEqual(exits.uri!.fsPath, path.join(tests, 'cases.toml'));
    assert.strictEqual(exits.range!.start.line, 0);
  });
});
