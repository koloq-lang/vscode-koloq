// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import { CURRENT_NAMES, EARLIER_NAMES, namesFromHelp } from '../../build/cliNames';
import { parseCompilerOutput } from '../../build/diagnostics';
import { profArgs } from '../../profile/commands';
import { testArgs } from '../../testing/koloqTests';

/**
 * The names the extension passes, read from each tool's help: a toolchain of the current
 * names, one of the earlier names, and one between the two are all spoken to.
 */
suite('The names of the toolchain found', () => {
  const plan = { program: 'p.kqx', args: [], vm_args: [], cwd: '.', env: {} };
  const older = EARLIER_NAMES;
  const current = CURRENT_NAMES;
  const earlierHelp = {
    kqapp: 'usage: kqapp [-h] [--version]\n             {run,install,list,upgrade,uninstall,info,search,verify} ...\n',
    clean: 'usage: koloq clean [-h] [--dry-run] [--yes]\n  --yes  Remove the run-time data too\n',
    profRun: 'usage: koloq-prof run [--out <file>] [--period <us> | --instrument] [--source-root <package>=<dir>]... [--quiet] <program.kqx>\n',
    build: 'usage: koloq build [-h] [--message-format {human,json}]\n',
  };
  const currentHelp = {
    kqapp: 'usage: kqapp [-h] [--version]\n             {run,install,list,update,uninstall,info,search,verify} ...\n',
    clean: 'usage: koloq clean [-h] [--dry-run] [--data]\n  --data  Remove the run-time data (data/) too, without asking\n',
    profRun: 'usage: koloq-prof run [-o <file>] [--period <us> | --instrument] [--quiet] <program.kqx>\n',
    build: 'usage: koloq build [-h] [--json] [-q]\n',
  };

  test('a toolchain of the current names, or one whose help is unknown', () => {
    assert.deepStrictEqual(current, { kqappUpdate: 'update', cleanData: '--data', profOutput: '-o', jsonEvents: ['--json'] });
    assert.deepStrictEqual(namesFromHelp(currentHelp), current);
    assert.deepStrictEqual(namesFromHelp({}), current);
  });

  test('a toolchain of the earlier names', () => {
    assert.deepStrictEqual(older, { kqappUpdate: 'upgrade', cleanData: '--yes', profOutput: '--out', jsonEvents: ['--message-format', 'json'] });
    assert.deepStrictEqual(namesFromHelp(earlierHelp), older);
  });

  test('a toolchain between the two: each name chosen by itself', () => {
    const between = namesFromHelp({ kqapp: currentHelp.kqapp, clean: currentHelp.clean, profRun: earlierHelp.profRun, build: earlierHelp.build });
    assert.deepStrictEqual(between, { kqappUpdate: 'update', cleanData: '--data', profOutput: '--out', jsonEvents: ['--message-format', 'json'] });
  });

  test('koloq-prof run, with either name of its output', () => {
    assert.deepStrictEqual(profArgs(plan, 'o.kqprof', current.profOutput), ['run', '--quiet', '-o', 'o.kqprof', 'p.kqx']);
    assert.deepStrictEqual(profArgs(plan, 'o.kqprof', older.profOutput), ['run', '--quiet', '--out', 'o.kqprof', 'p.kqx']);
  });

  test('koloq test, its events asked by either name', () => {
    const request = { cwd: '.' };
    assert.deepStrictEqual(testArgs(request, current.jsonEvents).slice(0, 2), ['test', '--json']);
    assert.deepStrictEqual(testArgs(request, older.jsonEvents).slice(0, 3), ['test', '--message-format', 'json']);
  });

  test("koloq's errors, with or without the tool's name before them", () => {
    for (const prefix of ['', 'koloq: ']) {
      const found = parseCompilerOutput(`${prefix}error: /w/app/koloq.toml:6:24: dependency 'log': no version`, '/w/app');
      assert.deepStrictEqual(found.map(d => [d.file, d.line, d.column, d.message]),
        [['/w/app/koloq.toml', 5, 23, "dependency 'log': no version"]], prefix);
    }
  });
});
