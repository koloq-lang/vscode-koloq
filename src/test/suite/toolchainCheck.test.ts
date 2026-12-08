// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pathProblems, resolveToolchain, toolPath, toolSetting } from '../../build/resolver';
import { compareSemVer, inspectToolchain, parseSemVer, satisfies } from '../../build/toolchainCheck';

/** The toolchain the extension needs, checked at activation. */
suite('Toolchain check', () => {
  const v = (s: string) => parseSemVer(s)!;

  test('versions compare as koloq compares them: pre-releases by precedence, build metadata ignored', () => {
    const order = ['0.9.0', '1.0.0-alpha.1', '1.0.0-alpha.2', '1.0.0-alpha.10', '1.0.0-alpha.beta', '1.0.0-beta.1', '1.0.0', '1.0.1'];
    for (let i = 0; i + 1 < order.length; i++) {
      assert.ok(compareSemVer(v(order[i]), v(order[i + 1])) < 0, `${order[i]} < ${order[i + 1]}`);
    }
    assert.strictEqual(compareSemVer(v('1.0.0-alpha.1+b2.dev'), v('1.0.0-alpha.1+b1')), 0);
    assert.strictEqual(parseSemVer('1.0'), undefined);
  });

  test('the declared range', () => {
    assert.ok(satisfies(v('1.0.0-alpha.1+b2.dev'), '>=1.0.0-alpha.1'));
    assert.ok(satisfies(v('1.2.0'), '>=1.0.0-alpha.1'));
    assert.ok(!satisfies(v('0.1.0'), '>=1.0.0-alpha.1'));
    assert.ok(satisfies(v('1.0.0-beta.1'), '>=1.0.0-alpha.1 <2.0.0'));
    assert.ok(!satisfies(v('2.0.0'), '>=1.0.0-alpha.1, <2.0.0'));
  });

  test('a tool\'s setting may be the directory holding it', () => {
    const bin = resolveToolchain().binDir!;
    assert.strictEqual(toolSetting(bin, 'koloq-lsp'), path.join(bin, 'koloq-lsp'));
    assert.strictEqual(toolSetting(path.join(bin, 'koloq-lsp'), 'koloq-lsp'), path.join(bin, 'koloq-lsp'));
    assert.strictEqual(toolSetting('koloq-lsp', 'koloq-lsp'), 'koloq-lsp');
    assert.strictEqual(toolSetting('', 'koloq-lsp'), '');
  });

  test('the path settings: each problem names its setting', () => {
    const none = { cliPath: '', stdLibPath: '', nativePath: '', adapterPath: '' };
    const bin = resolveToolchain().binDir!;
    assert.deepStrictEqual(pathProblems(none), []);
    assert.deepStrictEqual(pathProblems({ ...none, cliPath: bin, nativePath: bin, adapterPath: 'koloq-dap' }), []);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-settings-')));
    try {
      const data = path.join(dir, 'data');
      fs.writeFileSync(data, 'data\n', { mode: 0o644 });
      const problems = (settings: Partial<typeof none>) => pathProblems({ ...none, ...settings }).map(p => p.message);
      assert.deepStrictEqual(problems({ cliPath: path.join(dir, 'none') }), [`koloq.cliPath: ${path.join(dir, 'none')} is not a directory`]);
      assert.deepStrictEqual(problems({ cliPath: dir }), [`koloq.cliPath: no koloq or koloq-lsp in ${dir}: it must be the bin directory of a built toolchain`]);
      assert.deepStrictEqual(problems({ stdLibPath: data }), [`koloq.stdLibPath: ${data} is not a directory`]);
      assert.deepStrictEqual(problems({ nativePath: dir }), [`koloq.languageServer.nativePath: ${path.join(dir, 'koloq-lsp')} does not exist`]);
      assert.deepStrictEqual(problems({ adapterPath: data }), [`koloq.debug.adapterPath: ${data} is not executable`]);
      assert.deepStrictEqual(pathProblems({ ...none, adapterPath: data }).map(p => p.setting), ['koloq.debug.adapterPath']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('koloq --version: ok, too old, missing, unreadable', async () => {
    const toolchain = resolveToolchain();
    const ok = await inspectToolchain(toolPath(toolchain, 'koloq'), toolchain.env, '>=1.0.0-alpha.1');
    assert.strictEqual(ok.kind, 'ok', JSON.stringify(ok));
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'koloq-toolchain-')));
    try {
      const old = path.join(dir, 'old-koloq');
      fs.writeFileSync(old, '#!/bin/sh\necho "koloq 0.1.0"\n', { mode: 0o755 });
      assert.deepStrictEqual(await inspectToolchain(old, process.env, '>=1.0.0-alpha.1'), { kind: 'old', version: '0.1.0' });
      const odd = path.join(dir, 'odd-koloq');
      fs.writeFileSync(odd, '#!/bin/sh\necho "something else"\n', { mode: 0o755 });
      assert.strictEqual((await inspectToolchain(odd, process.env, '>=1.0.0-alpha.1')).kind, 'unreadable');
      assert.strictEqual((await inspectToolchain(path.join(dir, 'none'), process.env, '>=1.0.0-alpha.1')).kind, 'missing');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
