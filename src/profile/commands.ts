// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { findManifest, findProjectRoot, resolveToolchain, toolPath } from '../build/resolver';
import { missingProfilerTools } from '../build/toolchainCheck';
import { CURRENT_NAMES, toolchainNames } from '../build/cliNames';
import { loadMetadata } from '../packages/metadata';
import { getRunArgsText, getSelectedMember, splitArgs } from '../build/runArgs';
import { StatusBarController } from '../ui/statusBar';
import { ProfileMargin } from './margin';
import { parseProfile, Profile } from './model';
import { PROFILE_VIEW_TYPE, ProfileViewer } from './viewer';

/**
 * Profiling from VS Code (doc/tools/spec/koloq-prof/, chapter 5): "Koloq: Profile
 * Program" runs `koloq profile` (koloq 6.32) — the package's program built as `run` builds
 * it, in the release profile by default, under `koloq-prof run` with its source roots —, or
 * `koloq-prof run` on a `.kqx` chosen in the explorer; the profile then opens in the viewer.
 * "Koloq: Compare Profiles" compares two profiles in the viewer.
 */

let output: vscode.OutputChannel | undefined;

function channel(): vscode.OutputChannel {
  output ??= vscode.window.createOutputChannel('Koloq Profile');
  return output;
}

/** How a `.kqx` is run (the shape of `koloq run --print --json`, spec koloq 6.12 rule 5). */
interface RunPlan {
  program: string;
  args: string[];
  vm_args: string[];
  cwd: string;
  env: Record<string, string>;
  /** each package's sources (`run --print --json`), passed to koloq-prof: the profile keeps them */
  source_roots?: Record<string, string>;
}

/**
 * The profiler's options the settings choose (`koloq.profile.*`; koloq-prof 2.1, 5.4): the mode,
 * the period, the allocation samples, the heap, the timeline, the natives' CPU time. What
 * `koloq-prof run`, `koloq profile` and `koloq test --prof` take alike.
 */
export function profilerOptions(): string[] {
  const config = vscode.workspace.getConfiguration('koloq.profile');
  const args: string[] = [];
  const nativeCpu = config.get<boolean>('nativeCpu', false);
  const timeline = config.get<number>('timelineMicroseconds', 0);
  if (nativeCpu) {
    args.push('--native-cpu');
  }
  if (timeline > 0) {
    args.push('--timeline', String(Math.floor(timeline)));
  }
  if (config.get<boolean>('heap', false)) {
    args.push('--heap');
  }
  // koloq-prof samples by default; a timeline or the natives' CPU time instrument anyway
  if (config.get<string>('mode', 'sampled') === 'instrumented') {
    args.push('--instrument');
  } else if (!nativeCpu && timeline <= 0) {
    const period = Math.floor(config.get<number>('samplePeriodMicroseconds', 500));
    if (period >= 10 && period !== 500) {
      args.push('--period', String(period));
    }
    const allocBytes = Math.floor(config.get<number>('allocBytes', 0));
    if (allocBytes >= 1024) {
      args.push('--alloc-bytes', String(allocBytes));
    }
  }
  return args;
}

/**
 * The arguments `koloq-prof run` takes for `plan`, its profile written to `out` (a `.kqx`
 * profiled as it is); `output`: the option that names it, as the toolchain knows it.
 */
export function profArgs(plan: RunPlan, out: string, output = CURRENT_NAMES.profOutput): string[] {
  const args = ['run', '--quiet', output, out, ...profilerOptions()];
  for (const a of plan.vm_args) {
    args.push('--vm-arg', a);
  }
  for (const [pkg, dir] of Object.entries(plan.source_roots ?? {})) {
    args.push('--source-root', `${pkg}=${dir}`);
  }
  args.push(plan.program);
  if (plan.args.length > 0) {
    args.push('--', ...plan.args);
  }
  return args;
}

/**
 * The build profile a profile is made in: `release` (`koloq.profile.release`, default on:
 * what is shipped, koloq 6.32 rule 6), else the one chosen in the status bar.
 */
export function profilingBuildProfile(active: string | undefined): string {
  return vscode.workspace.getConfiguration('koloq.profile').get<boolean>('release', true) ? 'release' : (active || 'debug');
}

/** The build options of `koloq` for the build profile `profile` and the member `member`. */
export function buildOptions(profile: string, member: string | undefined): string[] {
  const args: string[] = [];
  if (profile === 'release') {
    args.push('--release');
  } else if (profile !== 'debug') {
    args.push('--profile', profile);
  }
  if (member) {
    args.push('-p', member);
  }
  return args;
}

/**
 * The arguments of `koloq profile` (koloq 6.32): the package's program, built as `run` builds
 * it, under `koloq-prof run`; the profile to `out` when given (its default is
 * `<target>/<profile>/<package>.kqprof`).
 */
export function koloqProfileArgs(profile: string, member: string | undefined, programArgs: string[], out?: string): string[] {
  return ['profile', ...buildOptions(profile, member), '--quiet', ...(out ? ['-o', out] : []), ...profilerOptions(), '--', ...programArgs];
}

/** What `koloq profile` profiles: the package (a member, or the package of the root), its target directory. */
interface PackageProfile {
  rootDir: string;
  args: string[];
  /** where the profile goes: `<target>/<profile>/<package>.kqprof` */
  out: string;
}

async function packageProfile(statusBar: StatusBarController, chosen?: string): Promise<PackageProfile | undefined> {
  const manifest = findManifest();
  if (!manifest) {
    void vscode.window.showWarningMessage('Profile Program needs a Koloq package (a koloq.toml), or a .kqx chosen in the explorer.');
    return undefined;
  }
  const root = manifest.isWorkspace ? manifest.rootDir : findProjectRoot(manifest);
  const member = chosen ?? getSelectedMember(root);
  const profile = profilingBuildProfile(statusBar.getActiveProfile());
  const metadata = await loadMetadata(manifest.rootDir, profile);
  if (typeof metadata === 'string') {
    channel().appendLine(metadata);
    void vscode.window.showErrorMessage('koloq metadata failed: see the Koloq Profile output.');
    return undefined;
  }
  const pkg = metadata.packages.find(p => member ? p.name === member : p.dir === manifest.rootDir) ?? metadata.packages[0];
  if (!pkg) {
    void vscode.window.showWarningMessage('This workspace has no package to profile: choose a member.');
    return undefined;
  }
  // where koloq would write it (the build profile's directory), said explicitly
  const out = path.join(metadata.target_dir, profile, `${pkg.name}.kqprof`);
  return { rootDir: manifest.rootDir, args: koloqProfileArgs(profile, member, splitArgs(getRunArgsText(root, member)), out), out };
}

/** Runs the toolchain's `tool` with `args` in `cwd`, its output in the channel; resolves with its exit status. */
function runTool(tool: 'koloq-prof' | 'koloq', args: string[], cwd: string, env: Record<string, string>, token: vscode.CancellationToken): Promise<number> {
  const toolchain = resolveToolchain();
  const exe = toolPath(toolchain, tool);
  channel().appendLine(`$ ${tool} ${args.join(' ')}`);
  return new Promise(resolve => {
    const proc = cp.spawn(exe, args, { cwd, env: { ...toolchain.env, ...env } });
    proc.stdout?.on('data', d => channel().append(d.toString()));
    proc.stderr?.on('data', d => channel().append(d.toString()));
    token.onCancellationRequested(() => proc.kill());
    proc.on('close', code => resolve(code ?? 1));
    proc.on('error', err => {
      channel().appendLine(`cannot start ${tool} (${err.message}): is it in the toolchain?`);
      resolve(127);
    });
  });
}

/** Runs `tool` with `args`, cancellable, then opens the profile `out` it writes; returns its path, or undefined when none was written. */
async function profileWith(tool: 'koloq-prof' | 'koloq', args: string[], cwd: string, env: Record<string, string>, out: string, title: string): Promise<string | undefined> {
  if (!profilerReady()) {
    return undefined;
  }
  try {
    fs.rmSync(out, { force: true });
  } catch {
    // an old profile left: the profiler overwrites it
  }
  channel().show(true);
  const code = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title, cancellable: true },
    (_, token) => runTool(tool, args, cwd, env, token));
  if (!fs.existsSync(out)) {
    void vscode.window.showErrorMessage(`No profile written (${tool}'s status ${code}): see the Koloq Profile output.`);
    return undefined;
  }
  channel().appendLine(`profile: ${out} (the program's status ${code})`);
  await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(out), PROFILE_VIEW_TYPE);
  return out;
}

/** Whether the toolchain has the profiler; when not, says what is missing. */
function profilerReady(): boolean {
  const missing = missingProfilerTools(resolveToolchain().binDir);
  if (missing.length > 0) {
    void vscode.window.showErrorMessage(`The Koloq toolchain has no ${missing.join(' nor ')}: profiling needs them (build/build.sh all installs both).`);
    return false;
  }
  return true;
}

/** Profiles the `.kqx` of `plan` with `koloq-prof run`, then opens the profile; returns its path, or undefined when none was written. */
export async function profilePlan(plan: RunPlan): Promise<string | undefined> {
  const out = plan.program.replace(/\.kqx$/i, '') + '.kqprof';
  return profileWith('koloq-prof', profArgs(plan, out, (await toolchainNames()).profOutput), plan.cwd, plan.env, out, `Profiling ${path.basename(plan.program)}`);
}

/** Profiles the package's program with `koloq profile`, then opens the profile. */
async function profilePackage(statusBar: StatusBarController, member?: string): Promise<string | undefined> {
  const target = await packageProfile(statusBar, member);
  return target ? profileWith('koloq', target.args, target.rootDir, {}, target.out, `Profiling ${path.basename(target.out, '.kqprof')}`) : undefined;
}

/** A format of `koloq-prof export` (koloq-prof 2.4), and why a profile cannot be written in it ("" when it can). */
export interface ExportFormat {
  label: string;
  format: 'folded' | 'speedscope' | 'pprof' | 'chrome';
  lines: boolean;
  extension: string;
  detail: string;
  refusal: string;
}

/** The formats `profile` can be exported to, with koloq-prof's refusals (2.4 rule 2) said beforehand. */
export function exportFormats(profile: Profile): ExportFormat[] {
  const sampled = profile.mode === 'sampled';
  const traced = (profile.timeline?.length ?? 0) > 0 || (profile.heap?.collections?.length ?? 0) > 0;
  return [
    { label: 'speedscope', format: 'speedscope', lines: false, extension: '.speedscope.json', detail: 'speedscope.app', refusal: '' },
    { label: 'folded stacks', format: 'folded', lines: false, extension: '.folded', detail: 'flamegraph.pl, inferno, Firefox Profiler', refusal: '' },
    { label: 'pprof', format: 'pprof', lines: false, extension: '.pb.gz', detail: 'go tool pprof: functions, calls, allocations', refusal: '' },
    {
      label: 'pprof, by source line', format: 'pprof', lines: true, extension: '.lines.pb.gz', detail: 'go tool pprof -lines',
      refusal: sampled ? '' : 'an instrumented profile has no source lines: profile in sampled mode',
    },
    {
      label: 'Chrome trace', format: 'chrome', lines: false, extension: '.trace.json', detail: 'chrome://tracing, Perfetto: the timeline, the heap',
      refusal: traced ? '' : 'the profile has neither a timeline nor a heap: profile with koloq.profile.timelineMicroseconds or koloq.profile.heap',
    },
  ];
}

/** The arguments of `koloq-prof export` writing `profile` to `out` in `format`. */
export function profExportArgs(format: ExportFormat, profile: string, out: string): string[] {
  return ['export', '--format', format.format, ...(format.lines ? ['--lines'] : []), '-o', out, profile];
}

/** The profile a command is given: a file (the explorer), a profile of the Koloq Project view. */
function profileUri(target: unknown): vscode.Uri | undefined {
  if (target instanceof vscode.Uri) {
    return target;
  }
  const file = (target as { profile?: { file?: string } } | undefined)?.profile?.file;
  return file ? vscode.Uri.file(file) : undefined;
}

/** The profile shown in the active editor (the viewer), if any. */
function activeProfile(): vscode.Uri | undefined {
  const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  return input instanceof vscode.TabInputCustom && input.viewType === PROFILE_VIEW_TYPE ? input.uri : undefined;
}

/** *Export Profile…*: a format, then a file; `koloq-prof export` writes it. Returns the file written. */
async function exportProfile(uri?: vscode.Uri, chosen?: { format: string; lines?: boolean; out: string }): Promise<string | undefined> {
  const file = uri ?? activeProfile() ?? (await vscode.window.showOpenDialog({
    title: 'The profile to export', canSelectMany: false, filters: { 'Koloq profiles': ['kqprof'] },
  }))?.[0];
  if (!file) {
    return undefined;
  }
  let profile: Profile;
  try {
    profile = parseProfile(fs.readFileSync(file.fsPath, 'utf8'));
  } catch (e) {
    void vscode.window.showErrorMessage(`${path.basename(file.fsPath)}: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }
  const formats = exportFormats(profile);
  const format = chosen
    ? formats.find(f => f.format === chosen.format && f.lines === !!chosen.lines)
    : (await vscode.window.showQuickPick(formats.map(f => ({ label: f.label, description: f.refusal ? 'not for this profile' : f.detail, f })),
      { placeHolder: `Export ${path.basename(file.fsPath)} as…` }))?.f;
  if (!format) {
    return undefined;
  }
  if (format.refusal) {
    void vscode.window.showWarningMessage(`${format.label}: ${format.refusal}.`);
    return undefined;
  }
  const base = file.fsPath.replace(/\.kqprof$/i, '');
  const out = chosen?.out ?? (await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(base + format.extension), title: `Export as ${format.label}` }))?.fsPath;
  if (!out) {
    return undefined;
  }
  const code = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Exporting ${path.basename(file.fsPath)}`, cancellable: true },
    (_, token) => runTool('koloq-prof', profExportArgs(format, file.fsPath, out), path.dirname(file.fsPath), {}, token));
  if (code !== 0 || !fs.existsSync(out)) {
    channel().show(true);
    void vscode.window.showErrorMessage(`koloq-prof export failed (status ${code}): see the Koloq Profile output.`);
    return undefined;
  }
  if (!chosen) {
    void vscode.window.showInformationMessage(`Exported to ${out}.`, 'Reveal').then(choice => {
      if (choice === 'Reveal') {
        void vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(out));
      }
    });
  }
  return out;
}

async function compareProfiles(viewer: ProfileViewer, first?: vscode.Uri, second?: vscode.Uri): Promise<void> {
  const pick = async (title: string) => (await vscode.window.showOpenDialog({
    title, canSelectMany: false, filters: { 'Koloq profiles': ['kqprof'] },
  }))?.[0];
  const before = first ?? await pick('The profile before');
  if (!before) {
    return;
  }
  const after = second ?? await pick(`Compare ${path.basename(before.fsPath)} with`);
  if (!after) {
    return;
  }
  // the one after, in the viewer, compared with the one before: its Compare tab, and each
  // line's change in the editors' margins
  await viewer.compare(before, after);
}

export function registerProfiling(context: vscode.ExtensionContext, statusBar: StatusBarController): void {
  const margin = new ProfileMargin();   // the source lines of the last sampled profile opened
  const viewer = new ProfileViewer(margin);
  context.subscriptions.push(
    margin,
    vscode.commands.registerCommand('koloq.profile.hideCosts', () => margin.clear()),
    // for the tests: the lines decorated per file (not in the command palette)
    vscode.commands.registerCommand('koloq.profile.marginLines', () => Object.fromEntries(margin.decorated)),
    vscode.commands.registerCommand('koloq.profile.marginTexts', () => Object.fromEntries(margin.texts)),
    vscode.window.registerCustomEditorProvider(PROFILE_VIEW_TYPE, viewer,
      { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }),
    vscode.commands.registerCommand('koloq.profile.run', async (target?: vscode.Uri | { pkg?: { name: string } }) => {
      // a .kqx from the explorer: profiled as it is, in its directory
      if (target instanceof vscode.Uri && /\.kqx$/i.test(target.fsPath)) {
        return profilePlan({ program: target.fsPath, args: [], vm_args: [], cwd: path.dirname(target.fsPath), env: {} });
      }
      // a package of the Koloq Project view: that member
      const member = target && !(target instanceof vscode.Uri) ? target.pkg?.name : undefined;
      return profilePackage(statusBar, member);
    }),
    vscode.commands.registerCommand('koloq.profile.export', (target?: unknown, chosen?: { format: string; lines?: boolean; out: string }) =>
      exportProfile(profileUri(target), chosen)),
    vscode.commands.registerCommand('koloq.profile.compare', (target?: unknown, second?: unknown) =>
      compareProfiles(viewer, profileUri(target), profileUri(second))),
    vscode.commands.registerCommand('koloq.profile.delete', async (target?: unknown) => {
      const uri = profileUri(target);
      if (!uri) {
        return;
      }
      const choice = await vscode.window.showWarningMessage(`Delete the profile ${path.basename(uri.fsPath)}?`, { modal: true }, 'Delete');
      if (choice === 'Delete') {
        fs.rmSync(uri.fsPath, { force: true });
      }
    }),
  );
}
