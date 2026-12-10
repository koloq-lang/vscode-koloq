// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { definedEnv, resolveToolchain, runKqapp, toolPath } from '../build/resolver';
import { toolchainNames } from '../build/cliNames';
import { splitArgs } from '../build/runArgs';
import { readKqp } from './kqp';

/**
 * Running and installing built packages (spec koloq 6.12.2, 6.28 to
 * 6.30, 9.12): "Run Application…" in a terminal, "Install / Uninstall Application…",
 * and the "Koloq Applications" view with Run, Upgrade, Reconfigure, Uninstall, Reveal.
 * A secret is asked when it is needed and never written: not to the settings, not to
 * launch.json, not to an installation.
 */
type Pick<T> = vscode.QuickPickItem & { value: T };

/** A variable a built package declares, `[[env]]` of its kqp.toml (spec koloq 9.3 rule 6). */
export interface DeclaredVar {
  name: string;
  package: string;
  description: string;
  required: boolean;
  secret: boolean;
  default?: string;
}

/** The `[[env]]` tables of a kqp.toml, as `pack` writes them (one key per line). */
export function declaredVars(kqpToml: string): DeclaredVar[] {
  const out: DeclaredVar[] = [];
  for (const block of kqpToml.split('\n[[env]]\n').slice(1)) {
    const body = block.split('\n[')[0];
    const value = (key: string): string | undefined => {
      const m = new RegExp(`^${key} = (.*)$`, 'm').exec(body);
      if (!m) {
        return undefined;
      }
      const raw = m[1].trim();
      return raw.startsWith('"') ? JSON.parse(raw) as string : raw;
    };
    out.push({
      name: value('name') ?? '', package: value('package') ?? '', description: value('description') ?? '',
      required: value('required') === 'true', secret: value('secret') === 'true', default: value('default'),
    });
  }
  return out;
}

/** The variables a `.kqp` file declares. */
export function declaredVarsOf(file: string): DeclaredVar[] {
  try {
    const toml = readKqp(file).find(e => e.name === 'kqp.toml')?.data.toString('utf8') ?? '';
    return declaredVars(toml);
  } catch {
    return [];
  }
}

/** The names `koloq` says are missing: `<what>: needs NAME (<package>: <description>)` (9.12 rule 4). */
export function missingVars(stderr: string): { name: string; description: string }[] {
  const out: { name: string; description: string }[] = [];
  for (const m of stderr.matchAll(/needs ([A-Z_][A-Z0-9_]*) \(([^:)]*): ([^)]*)\)/g)) {
    if (!out.some(o => o.name === m[1])) {
      out.push({ name: m[1], description: `${m[3]} (${m[2]})` });
    }
  }
  return out;
}

/** What a built package is designated by (spec koloq 6.12.2 rule 1), and its trust options. */
export interface Designation {
  what: string;
  /** --checksum, --signer, --index. */
  options: string[];
  /** A local file, whose declarations can be read before running. */
  file?: string;
}

/** Asks for a built package: a file, a URL, `github:` or the index. */
export async function chooseBuiltPackage(given: vscode.Uri | undefined, title: string): Promise<Designation | undefined> {
  if (given?.fsPath.endsWith('.kqp')) {
    return { what: given.fsPath, options: [], file: given.fsPath };
  }
  const kind = await vscode.window.showQuickPick<Pick<string>>([
    { label: 'A .kqp file…', value: 'file' },
    { label: 'From the package index…', description: '<name>[@<requirement>], the highest version built for this runtime', value: 'index' },
    { label: 'A URL…', description: 'https://…/<name>-<version>.kqp, with its checksum or signer', value: 'url' },
    { label: 'A GitHub release…', description: 'github:<owner>/<repo>[@<tag>], with its checksum or signer', value: 'github' },
    { label: 'Over SSH…', description: 'ssh://<host>/<path>.kqp with its checksum or signer, or a delivery folder ssh://<host>/<path>/ with its signer', value: 'ssh' },
  ], { placeHolder: title });
  if (!kind) {
    return undefined;
  }
  if (kind.value === 'file') {
    const picked = await vscode.window.showOpenDialog({ title, canSelectMany: false, filters: { 'Built package': ['kqp'] } });
    return picked?.[0] ? { what: picked[0].fsPath, options: [], file: picked[0].fsPath } : undefined;
  }
  if (kind.value === 'index') {
    const what = await vscode.window.showInputBox({ prompt: 'The package, and a requirement', placeHolder: 'zlog or zlog@1.4' });
    if (!what) {
      return undefined;
    }
    const index = await vscode.window.showInputBox({
      prompt: 'The index (empty: the default one, KOLOQ_INDEX_URL)', placeHolder: 'a name of ~/.koloq/config.toml, or a URL',
    });
    if (index === undefined) {
      return undefined;
    }
    return { what: what.trim(), options: index.trim() ? ['--index', index.trim()] : [] };
  }
  if (kind.value === 'ssh') {
    return chooseOverSsh();
  }
  const what = await vscode.window.showInputBox({
    prompt: kind.value === 'url' ? 'The archive\'s https:// URL' : 'The repository, and a tag (none: the latest release)',
    placeHolder: kind.value === 'url' ? 'https://…/zlog-1.4.0.kqp' : 'github:acme/zlog@v1.4.0',
    validateInput: v => kind.value === 'url'
      ? (/^https:\/\//.test(v.trim()) ? undefined : 'an https:// URL')
      : (/^github:[^/@\s]+\/[^/@\s]+(@\S+)?$/.test(v.trim()) ? undefined : 'github:<owner>/<repo>[@<tag>]'),
  });
  if (!what) {
    return undefined;
  }
  // A .kqp runs code on this machine: its checksum or its signer (spec koloq 6.12.2 rule 1).
  const trust = await vscode.window.showQuickPick<Pick<string>>([
    { label: 'By its checksum', description: 'sha256:<64 hex>, as its publisher gives it', value: '--checksum' },
    { label: 'By its signer', description: 'ed25519:<64 hex>, the publisher\'s key', value: '--signer' },
  ], { placeHolder: 'How to trust it' });
  if (!trust) {
    return undefined;
  }
  const value = await askTrust(trust.value);
  return value ? { what: what.trim(), options: [trust.value, value] } : undefined;
}

/**
 * An archive or a delivery folder over SSH (kqapp spec 2.1): a file is trusted by its checksum
 * or its signer; a folder, which brings new versions, by its signer only, with `--package` when
 * it holds several packages (rule 6). The machine reaches the host as its `sftp` does.
 */
async function chooseOverSsh(): Promise<Designation | undefined> {
  const what = (await vscode.window.showInputBox({
    prompt: 'The archive, or a delivery folder (ending with /)',
    placeHolder: 'ssh://build-01/srv/dist/zlog-1.4.0.kqp or ssh://build-01/srv/dist/',
    validateInput: v => sshDesignationProblem(v.trim()),
  }))?.trim();
  if (!what) {
    return undefined;
  }
  if (!what.endsWith('/')) {
    const trust = await vscode.window.showQuickPick<Pick<string>>([
      { label: 'By its checksum', description: 'sha256:<64 hex>, as its publisher gives it', value: '--checksum' },
      { label: 'By its signer', description: 'ed25519:<64 hex>, the publisher\'s key', value: '--signer' },
    ], { placeHolder: 'How to trust it' });
    if (!trust) {
      return undefined;
    }
    const value = await askTrust(trust.value);
    return value ? { what, options: [trust.value, value] } : undefined;
  }
  const signer = await askTrust('--signer', 'Its signer: a folder brings new versions, and a signer holds for them all');
  if (!signer) {
    return undefined;
  }
  const pkg = await vscode.window.showInputBox({
    prompt: 'The package, when the folder holds several (empty: its only one)', placeHolder: 'zlog',
    validateInput: v => /^[A-Za-z0-9_.-]*$/.test(v.trim()) ? undefined : 'a package name',
  });
  if (pkg === undefined) {
    return undefined;
  }
  return { what, options: ['--signer', signer, ...(pkg.trim() ? ['--package', pkg.trim()] : [])] };
}

/** Why `v` is not an `ssh://` archive or folder (kqapp spec 2.1), or nothing. */
export function sshDesignationProblem(v: string): string | undefined {
  if (!/^ssh:\/\/[^/\s]+\/\S+$/.test(v)) {
    return 'ssh://[<user>@]<host>[:<port>]/<path>';
  }
  if (v.includes('#')) {
    return 'no # fragment over SSH';
  }
  return v.endsWith('/') || v.endsWith('.kqp') ? undefined : 'a .kqp file, or a folder ending with /';
}

/** A checksum or a signer, checked as it is typed. */
async function askTrust(option: string, prompt?: string): Promise<string | undefined> {
  const checksum = option === '--checksum';
  const value = await vscode.window.showInputBox({
    prompt: prompt ?? (checksum ? 'Its checksum' : 'Its signer'),
    placeHolder: checksum ? 'sha256:…' : 'ed25519:…',
    validateInput: v => (checksum ? /^sha256:[0-9a-f]{64}$/ : /^ed25519:[0-9a-f]{64}$/).test(v.trim())
      ? undefined : `${checksum ? 'sha256' : 'ed25519'}: and 64 lowercase hex digits`,
  });
  return value?.trim() || undefined;
}

/** Whether a variable reads as a secret: declared so, or named like one when nothing is known. */
function looksSecret(name: string, declared: DeclaredVar[]): boolean {
  const d = declared.find(v => v.name === name);
  return d ? d.secret : /TOKEN|SECRET|PASSWORD|PASSWD|KEY/.test(name);
}

/** The directory a run starts in: the workspace's first folder, else the home. */
function runDir(): string {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
}

/**
 * "Koloq: Run Application…" (B14, spec kqapp 2.2): the required variables asked (a
 * secret in a masked input), the arguments asked, then `kqapp run` in an integrated
 * terminal, so that the program has a real standard input. Nothing is written.
 */
export async function runBuiltPackage(channel: vscode.OutputChannel, given?: vscode.Uri): Promise<void> {
  const designation = await chooseBuiltPackage(given, 'Run which built package?');
  if (!designation) {
    return;
  }
  const declared = designation.file ? declaredVarsOf(designation.file) : [];
  const env: Record<string, string> = {};
  // What koloq would run: fetched and checked; the required variables it misses asked.
  for (let round = 0; round < 3; round++) {
    const args = ['run', designation.what, ...designation.options, '--print', '--json'];
    channel.appendLine(`> kqapp ${args.join(' ')}`);
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Fetching ${path.basename(designation.what)}...` },
      () => runKqapp(args, runDir(), env));
    if (result.code === 0) {
      break;
    }
    const missing = missingVars(result.stderr);
    if (missing.length === 0 || round === 2) {
      channel.append(result.stderr);
      vscode.window.showErrorMessage(`kqapp run: ${result.stderr.trim().split('\n').pop()?.replace(/^error: /, '')}`);
      channel.show(true);
      return;
    }
    for (const m of missing) {
      const value = await vscode.window.showInputBox({
        prompt: `${m.name}: ${m.description}`, password: looksSecret(m.name, declared), ignoreFocusOut: true,
      });
      if (value === undefined) {
        return;
      }
      env[m.name] = value;
    }
  }
  const argsText = await vscode.window.showInputBox({ prompt: 'The program\'s arguments (none: leave empty)' });
  if (argsText === undefined) {
    return;
  }
  const toolchain = resolveToolchain();
  const terminal = vscode.window.createTerminal({
    name: `Koloq: ${path.basename(designation.what)}`,
    shellPath: toolPath(toolchain, 'kqapp'),
    shellArgs: ['run', designation.what, ...designation.options, '--', ...splitArgs(argsText)],
    cwd: runDir(),
    env: { ...definedEnv(toolchain.env), ...env },
  });
  terminal.show();
}

/** An installed package, as `kqapp list --json` gives it (spec koloq 6.28 rule 10). */
export interface Installed {
  name: string;
  version: string;
  sha256: string;
  signer: string;
  programs: string[];
  origin: string;
  index: string;
  abi: string;
  dir: string;
  available: string;
  abi_ok: boolean;
}

/** Whether `update` may take a higher version: from an index, a GitHub release or a delivery folder. */
export function floats(e: Installed): boolean {
  return !!e.index || e.origin.startsWith('github:') || (e.origin.startsWith('ssh://') && e.origin.endsWith('/'));
}

/**
 * What installing `e` again from its origin needs besides it: its index; for a GitHub release
 * or a delivery folder, the signer it was trusted by, and for a folder the package it holds
 * (kqapp spec 2.1 rule 6).
 */
export function originOptions(e: Installed): string[] {
  if (e.index) {
    return ['--index', e.index];
  }
  const folder = e.origin.startsWith('ssh://') && e.origin.endsWith('/');
  if ((folder || e.origin.startsWith('github:')) && e.signer) {
    return ['--signer', e.signer, ...(folder ? ['--package', e.name] : [])];
  }
  return [];
}

/** The output of `install --list --json`; none when it is not one. */
export function parseInstalled(stdout: string): Installed[] {
  try {
    const list = JSON.parse(stdout.trim() || '[]');
    return Array.isArray(list) ? list as Installed[] : [];
  } catch {
    return [];
  }
}

/** The root an installation is under: `<root>/installs/<name>/<version>-<h>`. */
export function installRoot(entry: Installed): string {
  return path.dirname(path.dirname(path.dirname(entry.dir)));
}

/** The launcher of a program: `<root>/bin/<program>` (`.cmd` on Windows). */
export function launcherOf(entry: Installed, program: string): string {
  return path.join(installRoot(entry), 'bin', process.platform === 'win32' ? `${program}.cmd` : program);
}

/** `NAME=VALUE, …` asked, never a secret (koloq refuses one in an installation). */
async function askEnv(prompt: string): Promise<string[] | undefined> {
  const text = await vscode.window.showInputBox({
    prompt, placeHolder: 'LOG_LEVEL=debug, PORT=8080 (none: leave empty; a secret is never written there)',
    validateInput: v => v.split(',').map(s => s.trim()).filter(s => s).every(s => /^[A-Za-z_][A-Za-z0-9_]*=/.test(s))
      ? undefined : 'NAME=VALUE, separated by commas',
  });
  if (text === undefined) {
    return undefined;
  }
  return text.split(',').map(s => s.trim()).filter(s => s).flatMap(s => ['--env', s]);
}

type Node = { kind: 'installed'; entry: Installed } | { kind: 'message'; text: string; icon: string };

/** The "Koloq Applications" view (B14): `kqapp list --json`. */
export class InstalledProvider implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private entries: Installed[] = [];
  private problem = '';

  async refresh(): Promise<void> {
    const result = await runKqapp(['list', '--json'], os.homedir());
    this.problem = result.code === 0 ? '' : (result.stderr.trim().split('\n').pop() ?? 'kqapp list failed');
    this.entries = parseInstalled(result.stdout);
    this.changed.fire(undefined);
  }

  all(): Installed[] {
    return this.entries;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'message') {
      const item = new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None);
      item.iconPath = new vscode.ThemeIcon(node.icon);
      return item;
    }
    const e = node.entry;
    const item = new vscode.TreeItem(`${e.name} ${e.version}`, vscode.TreeItemCollapsibleState.None);
    item.description = [e.programs.join(', '), e.available ? `→ ${e.available} available` : '',
      e.abi_ok ? '' : 'toolchain changed', floats(e) ? '' : 'pinned'].filter(s => s).join(' · ');
    item.iconPath = e.abi_ok
      ? new vscode.ThemeIcon(e.available ? 'arrow-circle-up' : 'terminal')
      : new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
    item.tooltip = new vscode.MarkdownString([
      `**${e.name}** ${e.version}`, '', `From \`${e.origin}\`${e.index ? ` (index ${e.index})` : ''}`,
      `Built for ${e.abi}${e.abi_ok ? '' : ' — this runtime has another ABI: Upgrade takes a version built for it'}`,
      e.signer ? `Signed by ${e.signer}` : 'Not signed', `sha256:${e.sha256}`, '', e.dir,
    ].join('\n\n'));
    item.contextValue = e.available || !e.abi_ok ? 'koloqInstalledUpgradable' : 'koloqInstalled';
    return item;
  }

  getChildren(node?: Node): Node[] {
    if (node) {
      return [];
    }
    if (this.problem) {
      return [{ kind: 'message', text: this.problem.replace(/^error: /, ''), icon: 'warning' }];
    }
    if (this.entries.length === 0) {
      return [{ kind: 'message', text: 'No application installed (Koloq: Install Application…)', icon: 'info' }];
    }
    return this.entries.map(entry => ({ kind: 'installed' as const, entry }));
  }
}

/** Registers the commands and the view (B14). */
export function registerInstalled(context: vscode.ExtensionContext, channel: vscode.OutputChannel): InstalledProvider {
  const provider = new InstalledProvider();
  context.subscriptions.push(vscode.window.registerTreeDataProvider('koloqInstalled', provider));
  void provider.refresh();

  const run = async (args: string[], what: string): Promise<boolean> => {
    channel.appendLine(`> kqapp ${args.join(' ')}`);
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: what }, () => runKqapp(args, os.homedir()));
    channel.append(result.stdout + result.stderr);
    await provider.refresh();
    if (result.code !== 0) {
      vscode.window.showErrorMessage(`kqapp ${args[0]}: ${result.stderr.trim().split('\n').pop()?.replace(/^error: /, '')}`);
      channel.show(true);
      return false;
    }
    const said = (result.stdout + result.stderr).trim().split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('note:'));
    vscode.window.showInformationMessage(said.slice(0, 2).join(' — ') || 'Done');
    return true;
  };
  const pickInstalled = async (node: Node | undefined, verb: string): Promise<Installed | undefined> => {
    if (node?.kind === 'installed') {
      return node.entry;
    }
    await provider.refresh();
    const picked = await vscode.window.showQuickPick(provider.all().map(e => ({
      label: e.name, description: `${e.version} · ${e.programs.join(', ')}`, value: e,
    })), { placeHolder: `${verb} which installed package?` });
    return picked?.value;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.kqp.run', (uri?: vscode.Uri) => runBuiltPackage(channel, uri)),
    vscode.commands.registerCommand('koloq.kqp.install', async (uri?: vscode.Uri) => {
      const designation = await chooseBuiltPackage(uri, 'Install which built package?');
      if (!designation) {
        return;
      }
      const env = await askEnv('Variables written into its launchers');
      if (!env) {
        return;
      }
      await run(['install', designation.what, ...designation.options, ...env], `Installing ${path.basename(designation.what)}...`);
    }),
    vscode.commands.registerCommand('koloq.installed.refresh', () => provider.refresh()),
    vscode.commands.registerCommand('koloq.installed.uninstall', async (node?: Node) => {
      const e = await pickInstalled(node, 'Uninstall');
      if (!e) {
        return;
      }
      const ok = await vscode.window.showWarningMessage(`Uninstall ${e.name} ${e.version}?`,
        { modal: true, detail: `Its launchers (${e.programs.join(', ')}) and its copy go; its data stay.` }, 'Uninstall');
      if (ok) {
        await run(['uninstall', e.name], `Uninstalling ${e.name}...`);
      }
    }),
    vscode.commands.registerCommand('koloq.installed.upgrade', async (node?: Node) => {
      const e = await pickInstalled(node, 'Update');
      if (e) {
        await run([(await toolchainNames()).kqappUpdate, e.name], `Updating ${e.name}...`);
      }
    }),
    vscode.commands.registerCommand('koloq.installed.upgradeAll', async () => run([(await toolchainNames()).kqappUpdate], 'Updating the installed packages...')),
    vscode.commands.registerCommand('koloq.installed.reconfigure', async (node?: Node) => {
      const e = await pickInstalled(node, 'Reconfigure');
      if (!e) {
        return;
      }
      const env = await askEnv(`Variables for ${e.name}'s launchers (they replace the ones it has)`);
      if (!env) {
        return;
      }
      await run(['install', e.origin, ...originOptions(e), '--force', ...env], `Reconfiguring ${e.name}...`);
    }),
    vscode.commands.registerCommand('koloq.installed.reveal', async (node?: Node) => {
      const e = await pickInstalled(node, 'Reveal');
      if (e) {
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(e.dir));
      }
    }),
    vscode.commands.registerCommand('koloq.installed.run', async (node?: Node) => {
      const e = await pickInstalled(node, 'Run');
      if (!e) {
        return;
      }
      const program = e.programs.length === 1 ? e.programs[0]
        : (await vscode.window.showQuickPick(e.programs, { placeHolder: 'Which program?' }));
      if (!program) {
        return;
      }
      const argsText = await vscode.window.showInputBox({ prompt: `${program}'s arguments (none: leave empty)` });
      if (argsText === undefined) {
        return;
      }
      const toolchain = resolveToolchain();
      vscode.window.createTerminal({
        name: `Koloq: ${program}`, shellPath: launcherOf(e, program), shellArgs: splitArgs(argsText),
        cwd: runDir(), env: definedEnv(toolchain.env),
      }).show();
    }),
  );
  return provider;
}
