// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseCompilerOutput } from '../../build/diagnostics';

/**
 * What a build prints, read as diagnostics: by the parser of the debugger's build
 * (`parseCompilerOutput`) and by the `$kqc` / `$koloq` problem matchers of the tasks.
 * The lines are those koloq and the native kqc print today.
 */
const OUTPUT = [
  '   Compiling app 0.1.0',
  'error: kqc failed (exit 1): /w/app/src/main.kq -s /w/app/src -d /w/app/target/debug -O 0 -f --no-source-modules --lib /w/app/target/debug/app.kqs -l /w/lib -kqx app',
  'Compiling program: app',
  '/w/app/src/main.kq:6:9: error[KQC-E240]: Invalid assignment',
  '   6 |     var x : int32 = "s"',
  '     |         ^',
  '/w/app/src/main.kq:2:1: warning[KQC-W002]: Unreachable code detected',
  'Compilation failure (1 error)',
].join('\n');

suite('Build output as diagnostics', () => {
  test('kqc: file, line, column, severity and code', () => {
    const found = parseCompilerOutput(OUTPUT, '/w/app');
    assert.deepStrictEqual(found, [
      { file: '/w/app/src/main.kq', line: 5, column: 8, severity: 'error', code: 'KQC-E240', message: 'Invalid assignment' },
      { file: '/w/app/src/main.kq', line: 1, column: 0, severity: 'warning', code: 'KQC-W002', message: 'Unreachable code detected' },
    ]);
  });

  test("koloq: a manifest's error at its key", () => {
    const found = parseCompilerOutput("error: /w/app/koloq.toml:6:24: dependency 'log': 'tag' is only valid with a git source", '/w');
    assert.deepStrictEqual(found, [{ file: '/w/app/koloq.toml', line: 5, column: 23, severity: 'error',
      message: "dependency 'log': 'tag' is only valid with a git source" }]);
  });

  test("koloq on a built package: at the dependency's entry of koloq.toml", () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-diag-')));
    fs.writeFileSync(path.join(dir, 'koloq.toml'), '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\n'
      + 'zlog = { kqp = "../zlog.kqp" }\n\n[tool-dependencies]\ngen = { kqp = "../gen.kqp" }\n');
    try {
      const at = (line: string) => parseCompilerOutput(line, dir).map(d => [d.line, d.column, d.message]);
      assert.deepStrictEqual(at('error: zlog: checksum mismatch: expected sha256:00, downloaded sha256:11 (../zlog.kqp)'),
        [[5, 0, 'zlog: checksum mismatch: expected sha256:00, downloaded sha256:11 (../zlog.kqp)']]);
      assert.deepStrictEqual(at('error: zlog 1.4.0: built for koloq-0.9.0, this toolchain is koloq-1.0.0-alpha.1: take a .kqp built for it, or its sources').map(d => d[0]), [5]);
      assert.deepStrictEqual(at('error: zlog 1.4.0: built for koloq-1.0.0-beta.6+f8 (a package of a beta, to be rebuilt), this toolchain is koloq-1+f8;1.0.0-rc.1: take a .kqp built for it, or its sources').map(d => d[0]), [5]);
      assert.deepStrictEqual(at('error: zlog 1.4.0: built for koloq-1+f8;1.0.0-rc.1, this toolchain is koloq-1+f9;1.1.0: take a .kqp built for it, or its sources').map(d => d[0]), [5]);
      assert.deepStrictEqual(at("error: dependency declared as 'zlog' but its .kqp is the package 'other' (/x/a.kqp)").map(d => d[0]), [5]);
      assert.deepStrictEqual(at("error: tool 'gen': its .kqp holds no program gen (bin/gen.kqx)").map(d => d[0]), [8]);
      // Another error, or a package the manifest does not declare: not placed.
      assert.deepStrictEqual(at('error: other 1.0.0: built for koloq-0.9.0, this toolchain is koloq-1'), []);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('the former kqc format is still read', () => {
    const found = parseCompilerOutput('\tmain.kq(6:9): Invalid assignment', '/w/app', '/w/app/src/main.kq');
    assert.deepStrictEqual(found.map(d => [d.file, d.line, d.column]), [['/w/app/src/main.kq', 5, 8]]);
  });

  test('the events of koloq --message-format json', () => {
    const events = [
      '{"reason":"compiling","package":"app","version":"0.1.0"}',
      '{"reason":"diagnostic","file":"/w/app/src/main.kq","line":8,"column":5,"severity":"error","code":"KQC-E240","message":"Invalid assignment"}',
      '{"reason":"diagnostic","file":"","line":0,"column":0,"severity":"warning","code":"","message":"no file: not for the Problems panel"}',
      '{"reason":"finished","success":false,"message":"kqc failed (exit 1)"}',
    ].join('\n');
    assert.deepStrictEqual(parseCompilerOutput(events, '/w/app'), [
      { file: '/w/app/src/main.kq', line: 7, column: 4, severity: 'error', code: 'KQC-E240', message: 'Invalid assignment' },
    ]);
  });

  test('the problem matchers of the tasks read the same lines', () => {
    const pkg = require(path.resolve(__dirname, '../../../package.json'));
    const matcher = (name: string) => {
      const m = pkg.contributes.problemMatchers.find((p: any) => p.name === name);
      return new RegExp((Array.isArray(m.pattern) ? m.pattern[0] : m.pattern).regexp);
    };
    const kqc = OUTPUT.split('\n').filter(l => matcher('kqc').test(l));
    assert.deepStrictEqual(kqc, [OUTPUT.split('\n')[3], OUTPUT.split('\n')[6]]);
    const koloq = matcher('koloq');
    assert.ok(koloq.test("error: /w/app/koloq.toml:6:24: dependency 'log': bad"));
    assert.ok(!koloq.test(OUTPUT.split('\n')[1]), 'the `kqc failed` command line is not a position');
  });
});
