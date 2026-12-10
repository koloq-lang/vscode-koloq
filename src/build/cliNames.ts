// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as cp from 'child_process';
import { resolveToolchain, toolPath } from './resolver';
import { runtimeOnly } from './toolchainCheck';

/**
 * The names of the commands and options the extension passes, as the toolchain found knows
 * them. Some were renamed: `kqapp upgrade` became `kqapp update`, `koloq clean --yes` became
 * `--data`, `koloq-prof run --out` became `-o`, and the events of `build`, `run`, `test` and
 * `pack` are asked with `--json` instead of `--message-format json`. An older toolchain only
 * knows the earlier names; the extension speaks to both, reading each tool's `--help`, so
 * that each name is chosen by itself: a toolchain may know some new names and not others.
 */
export interface CliNames {
  /** `kqapp <update>`: move installed applications to their newest version. */
  kqappUpdate: string;
  /** `koloq clean … <cleanData>`: the run-time data removed too, without asking. */
  cleanData: string;
  /** `koloq-prof run <profOutput> <file>`: where the profile is written. */
  profOutput: string;
  /** The events of `koloq build|run|test|pack` as JSON lines. */
  jsonEvents: string[];
}

/** The current names. */
export const CURRENT_NAMES: CliNames = { kqappUpdate: 'update', cleanData: '--data', profOutput: '-o', jsonEvents: ['--json'] };

/** The earlier names, those of a toolchain from before the renames. */
export const EARLIER_NAMES: CliNames = { kqappUpdate: 'upgrade', cleanData: '--yes', profOutput: '--out', jsonEvents: ['--message-format', 'json'] };

/** The `--help` texts the names are read from; one missing (a tool absent, or no answer) keeps its current name. */
export interface ToolchainHelp {
  /** `kqapp --help`. */
  kqapp?: string;
  /** `koloq clean --help`. */
  clean?: string;
  /** `koloq-prof run --help`. */
  profRun?: string;
  /** `koloq build --help`. */
  build?: string;
}

/** The names the help texts show: an earlier name only where the help shows it and not the current one. */
export function namesFromHelp(help: ToolchainHelp): CliNames {
  const subcommands = (text: string) => (/\{([a-z,-]+)\}/.exec(text)?.[1] ?? '').split(',');
  const kqapp = help.kqapp ? subcommands(help.kqapp) : [];
  return {
    kqappUpdate: kqapp.includes('upgrade') && !kqapp.includes('update') ? EARLIER_NAMES.kqappUpdate : CURRENT_NAMES.kqappUpdate,
    cleanData: help.clean && /--yes\b/.test(help.clean) && !/--data\b/.test(help.clean) ? EARLIER_NAMES.cleanData : CURRENT_NAMES.cleanData,
    profOutput: help.profRun && /--out\b/.test(help.profRun) && !/(^|[\s[,])-o\b/.test(help.profRun) ? EARLIER_NAMES.profOutput : CURRENT_NAMES.profOutput,
    jsonEvents: help.build && /--message-format\b/.test(help.build) && !/--json\b/.test(help.build) ? EARLIER_NAMES.jsonEvents : CURRENT_NAMES.jsonEvents,
  };
}

/** What `tool args` prints, on either stream; undefined when it cannot run. */
function helpOf(tool: string, args: string[], env: NodeJS.ProcessEnv): Promise<string | undefined> {
  return new Promise(resolve => {
    cp.execFile(tool, args, { env, timeout: 20000 }, (err, stdout, stderr) => {
      const text = `${stdout ?? ''}${stderr ?? ''}`;
      resolve(text.trim().length > 0 ? text : (err ? undefined : text));
    });
  });
}

let cached: { key: string; names: Promise<CliNames> } | undefined;

/** The names the toolchain found (`koloq.cliPath`, else the PATH) knows, asked once per toolchain. */
export function toolchainNames(): Promise<CliNames> {
  const toolchain = resolveToolchain();
  const kqapp = toolPath(toolchain, 'kqapp');
  if (cached && cached.key === kqapp) {
    return cached.names;
  }
  const env = toolchain.env;
  // The runtime alone has kqapp and no koloq (spec kqapp 1.2): only kqapp's names matter.
  const whole = !runtimeOnly(toolchain.binDir);
  const koloq = toolPath(toolchain, 'koloq');
  const names = Promise.all([
    helpOf(kqapp, ['--help'], env),
    whole ? helpOf(koloq, ['clean', '--help'], env) : Promise.resolve(undefined),
    whole ? helpOf(toolPath(toolchain, 'koloq-prof'), ['run', '--help'], env) : Promise.resolve(undefined),
    whole ? helpOf(koloq, ['build', '--help'], env) : Promise.resolve(undefined),
  ]).then(([kqappHelp, clean, profRun, build]) => namesFromHelp({ kqapp: kqappHelp, clean, profRun, build }));
  cached = { key: kqapp, names };
  return names;
}

/** Forget the names asked: the toolchain may have changed. */
export function forgetToolchainNames(): void {
  cached = undefined;
}
