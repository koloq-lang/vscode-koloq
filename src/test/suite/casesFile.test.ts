// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CASES_LANGUAGE, casesContext, programNames, validateCases } from '../../testing/casesFile';

/**
 * `tests/cases.toml` (spec koloq chapter 8): checked as koloq reads it, with its
 * language, completion of its keys and programs, and hover.
 */
suite('cases.toml', () => {
  let tests: string;
  const write = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(tests, rel)), { recursive: true });
    fs.writeFileSync(path.join(tests, rel), text);
  };
  const messages = (text: string, dir = tests) => validateCases(text, casesContext(path.join(dir, 'cases.toml'))).map(p => p.message);

  suiteSetup(() => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-cases-')));
    fs.writeFileSync(path.join(root, 'koloq.toml'), '[package]\nname = "demo"\nversion = "0.1.0"\ntargets = ["kqs"]\n');
    tests = path.join(root, 'tests');
    write('cli.kq', 'program cli\n\nfn main() {\n}\n');
    write('net/client.kq', 'program client\n\nfn main() {\n}\n');
    write('hello.kq', 'program hello\n\nfn main() {\n}\n');
    write('references/hello.ref', 'hi\n');
    write('fixtures/a.txt', 'a');
    write('fixtures/skip.kq', 'not a program');
  });

  test('the checks koloq makes, placed', () => {
    assert.deepStrictEqual(messages('[[case]]\nid = "a"\nprogram = "cli"\nfiles = { "x" = "fixtures/a.txt" }\n[case.expect]\ncode = 2\n'), []);
    assert.deepStrictEqual(messages('[[case]]\nid = "cli"\n'), []);  // runs `cli`, which has no reference
    assert.deepStrictEqual(messages('[[case]]\nid = "hello"\n'), ["[[case]] #1: 'hello' is the name of a test program"]);
    assert.deepStrictEqual(messages('[[case]]\nid = "a"\nprogram = "ghost"\nkqc_flags = ["-O"]\n'), [
      "[[case]] #1: 'kqc_flags' does not apply in a package: the profile chooses the compiler's options",
      "[[case]] #1: no test program 'ghost' (tests/ghost.kq)",
    ]);
    assert.deepStrictEqual(messages('[[case]]\nprogram = "cli"\n'), ["[[case]] #1: id is required: the case's name"]);
    assert.deepStrictEqual(messages('[[case]]\nid = "a"\nprogram = "cli"\n[case.expect]\ncompile = "yes"\nstdout = "nope.ref"\n'), [
      '[[case]] #1: compile must be "fail"', "[[case]] #1: no file 'nope.ref' in the tests directory"]);
    assert.deepStrictEqual(messages('[build]\ndynamic = ["x"]\n'), ['[build] does not apply in a package: the package graph builds the libraries']);
    assert.deepStrictEqual(messages('[[case]]\nid = "a"\nprograms = ["cli", "net/client"]\n\n[[case]]\nid = "a"\nprogram = "cli"\n'), []);
    assert.deepStrictEqual(messages('[[case]]\nid = "a"\nprogram = "cli"\n\n[[case]]\nid = "a"\nprogram = "cli"\n'),
      ["[[case]] #2: the case 'a' is given twice"]);
    const [p] = validateCases('[[case]]\nid = "a"\nprogram = "cli"\ncwdd = "."\n', casesContext(path.join(tests, 'cases.toml')));
    assert.match(p.message, /unknown key 'cwdd'/);
    assert.strictEqual(p.span[0], '[[case]]\nid = "a"\nprogram = "cli"\n'.length);
  });

  test("a toolchain suite's programs/cases.toml takes its own keys", () => {
    const programs = path.join(path.dirname(tests), 'suite', 'programs');
    fs.mkdirSync(programs, { recursive: true });
    fs.writeFileSync(path.join(programs, 'x.kq'), 'program x\n');
    assert.deepStrictEqual(messages('[build]\ndynamic = ["d"]\n\n[[case]]\nid = "x"\nkqc_flags = ["-O", "2"]\n', programs), []);
  });

  test('the test programs, as koloq finds them', () => {
    assert.deepStrictEqual(programNames(tests), ['cli', 'hello', 'net/client']);
  });

  test('its language, completion and hover', async () => {
    const file = path.join(tests, 'cases.toml');
    fs.writeFileSync(file, '[[case]]\nid = "a"\nprogram = ""\n\n[case.expect]\n\n');
    const document = await vscode.workspace.openTextDocument(file);
    assert.strictEqual(document.languageId, CASES_LANGUAGE);
    const labels = async (line: number, character: number) => {
      const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
        document.uri, new vscode.Position(line, character));
      return list.items.map(i => typeof i.label === 'string' ? i.label : i.label.label);
    };
    const programs = await labels(2, 11);
    assert.ok(['cli', 'hello', 'net/client'].every(p => programs.includes(p)), programs.join());
    const expect = await labels(5, 0);
    assert.ok(expect.includes('stdout_text') && expect.includes('compile') && !expect.includes('args'), expect.join());
    const caseKeys = await labels(3, 0);
    assert.ok(caseKeys.includes('args') && caseKeys.includes('timeout') && !caseKeys.includes('id') && !caseKeys.includes('kqc_flags'),
      caseKeys.join());
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, new vscode.Position(2, 2));
    const text = hovers.map(h => h.contents.map(c => (c as vscode.MarkdownString).value).join()).join();
    assert.match(text, /The test program run/);
  });
});
