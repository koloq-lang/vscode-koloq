// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { findManifest, runKoloq } from '../build/resolver';
import { getSelectedMember } from '../build/runArgs';
import { parseToml, TomlTable } from '../manifest/toml';
import { loadMetadata, Metadata, PackageInfo } from './metadata';

/**
 * "Koloq: Add Dependency": which member, then where from — the package index
 * (`koloq search`, `koloq info`), another member of the workspace, a git repository (its
 * real tags and branches, `git ls-remote`), a local folder — then `--test`, `--optional`
 * and the features the dependency declares. Every change goes through `koloq add`.
 */
type Pick<T> = vscode.QuickPickItem & { value: T };

// The wizard's steps in the Koloq Build channel: what was asked, what git or koloq said.
let traceChannel: vscode.OutputChannel | undefined;
function trace(line: string): void {
  traceChannel?.appendLine(`[add] ${line}`);
}

/** An error of a step: in a notification and in the channel, shown. */
function fail(message: string): void {
  trace(`error: ${message}`);
  traceChannel?.show(true);
  void vscode.window.showErrorMessage(message);
}

/** What `koloq add` is given: the name, then its options. */
export interface AddRequest {
  name: string;
  args: string[];
  /** The features the dependency declares, when they could be read. */
  features: string[];
}

/** The tags (highest version first) and branches of `git ls-remote --tags --heads`. */
export function parseLsRemote(output: string): { tags: string[]; branches: string[] } {
  const tags = new Set<string>();
  const branches: string[] = [];
  for (const line of output.split('\n')) {
    const ref = line.split('\t')[1]?.trim();
    if (ref?.startsWith('refs/tags/')) {
      tags.add(ref.slice('refs/tags/'.length).replace(/\^\{\}$/, ''));
    } else if (ref?.startsWith('refs/heads/')) {
      branches.push(ref.slice('refs/heads/'.length));
    }
  }
  return { tags: [...tags].sort(compareTags), branches: branches.sort() };
}

/** Versions first, highest first (`v1.10.0` before `v1.9.0`), then the other tags. */
function compareTags(a: string, b: string): number {
  const va = versionOf(a);
  const vb = versionOf(b);
  if (va && vb) {
    for (let i = 0; i < 3; i++) {
      if (va[i] !== vb[i]) {
        return vb[i] - va[i];
      }
    }
    return a.localeCompare(b);
  }
  return va ? -1 : vb ? 1 : a.localeCompare(b);
}

function versionOf(tag: string): number[] | undefined {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?$/.exec(tag);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : undefined;
}

/** The package name a repository URL suggests: its last part, without `.git`. */
export function nameFromUrl(url: string): string {
  const last = url.replace(/\/+$/, '').split(/[/:]/).pop() ?? '';
  return last.replace(/\.git$/, '');
}

/** The name and the features a package folder's koloq.toml declares. */
export function readPackage(dir: string): { name: string; features: string[] } | undefined {
  let text: string;
  try {
    text = fs.readFileSync(path.join(dir, 'koloq.toml'), 'utf8');
  } catch {
    return undefined;
  }
  const root = parseToml(text).root;
  const table = (t: TomlTable, key: string) => {
    const v = t.entries.get(key)?.value;
    return v?.kind === 'table' ? v : undefined;
  };
  const pkg = table(root, 'package');
  const name = pkg?.entries.get('name')?.value;
  if (name?.kind !== 'string') {
    return undefined;
  }
  return { name: name.value, features: [...(table(root, 'features')?.entries.keys() ?? [])] };
}

/**
 * The tags and branches of `url`, or git's error. Git may not ask for credentials (no
 * terminal, no askpass, ssh in batch mode): a repository that needs them fails at once.
 */
export function lsRemote(url: string, timeout = 30000): Promise<{ tags: string[]; branches: string[] } | string> {
  const env = {
    ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '',
    GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND ?? 'ssh -o BatchMode=yes',
  };
  return new Promise(resolve => {
    cp.execFile('git', ['ls-remote', '--tags', '--heads', url], { timeout, env }, (error, stdout, stderr) => {
      if (error) {
        resolve((stderr || error.message).trim() || `no answer within ${timeout / 1000} s`);
      } else {
        resolve(parseLsRemote(stdout));
      }
    });
  });
}

async function koloqJson(args: string[], cwd: string): Promise<any | string> {
  const result = await runKoloq([...args, '--json'], cwd);
  if (result.code !== 0) {
    return (result.stderr || result.stdout).trim().replace(/^error: /, '');
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    return `koloq ${args[0]} --json gave no JSON: koloq is too old.`;
  }
}

const slash = (p: string) => p.split(path.sep).join('/');

/** Where the dependency comes from, and what the user chose there; undefined when cancelled. */
async function chooseSource(metadata: Metadata, target: PackageInfo): Promise<AddRequest | undefined> {
  const present = new Set(target.dependencies.map(d => d.name));
  const members = metadata.packages.filter(p => p.name !== target.name && !present.has(p.name));
  const items: Pick<string>[] = [
    { label: '$(search) From the package index…', description: 'koloq search', value: 'index' },
    ...members.map(p => ({ label: `$(folder) ${p.name}`, description: `workspace member · ${p.version}`, value: `member:${p.name}` })),
    { label: '$(git-branch) From a git repository…', description: 'a URL, then a tag or a branch', value: 'git' },
    { label: '$(folder-opened) From a local folder…', description: 'a folder holding a koloq.toml', value: 'folder' },
  ];
  const source = await vscode.window.showQuickPick(items, { placeHolder: `Add a dependency to ${target.name}: from where?` });
  if (!source) {
    trace('no source chosen');
    return undefined;
  }
  trace(`to ${target.name}, from ${source.value}`);
  if (source.value.startsWith('member:')) {
    const member = metadata.packages.find(p => p.name === source.value.slice('member:'.length))!;
    return { name: member.name, args: ['--path', slash(path.relative(target.dir, member.dir))], features: Object.keys(member.features) };
  }
  if (source.value === 'index') {
    return fromIndex(target);
  }
  if (source.value === 'git') {
    return fromGit();
  }
  return fromFolder(target);
}

async function fromIndex(target: PackageInfo): Promise<AddRequest | undefined> {
  const found = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'Reading the package index...' },
    () => koloqJson(['search'], target.dir));
  if (typeof found === 'string') {
    fail(`koloq search: ${found}`);
    return undefined;
  }
  const packages: { name: string; latest: string; versions: number }[] = found.packages ?? [];
  if (packages.length === 0) {
    vscode.window.showInformationMessage('The package index holds no package.');
    return undefined;
  }
  const chosen = await vscode.window.showQuickPick(
    packages.map(p => ({ label: p.name, description: `${p.latest} · ${p.versions} version${p.versions === 1 ? '' : 's'}`, value: p.name })),
    { placeHolder: 'Package', matchOnDescription: true });
  if (!chosen) {
    return undefined;
  }
  const info = await koloqJson(['info', chosen.value], target.dir);
  if (typeof info === 'string') {
    fail(`koloq info: ${info}`);
    return undefined;
  }
  const versions: { version: string }[] = info.versions ?? [];
  const version = await vscode.window.showQuickPick(
    versions.map((v, i) => ({ label: v.version, description: i === 0 ? 'latest' : undefined, value: v.version })),
    { placeHolder: `${chosen.value}: the lowest version accepted (same major)` });
  if (!version) {
    return undefined;
  }
  const selected = await koloqJson(['info', `${chosen.value}@${version.value}`], target.dir);
  const features = typeof selected === 'object' && selected.selected ? Object.keys(selected.selected.features ?? {}) : [];
  return { name: chosen.value, args: ['--version', version.value], features };
}

async function fromGit(): Promise<AddRequest | undefined> {
  const url = (await vscode.window.showInputBox({
    prompt: 'Git repository URL', placeHolder: 'https://github.com/org/repo', ignoreFocusOut: true,
  }))?.trim();
  if (!url) {
    trace('git: no URL given');
    return undefined;
  }
  trace(`git ls-remote --tags --heads ${url}`);
  // The list opens at once, busy while git reads the refs; on an error it closes.
  let failure: string | undefined;
  const closing = new vscode.CancellationTokenSource();
  const items = lsRemote(url).then(refs => {
    if (typeof refs === 'string') {
      failure = refs;
      closing.cancel();
      return [];
    }
    trace(`git: ${refs.tags.length} tag(s), ${refs.branches.length} branch(es)`);
    return [
      ...refs.tags.map(t => ({ label: `$(tag) ${t}`, value: ['--tag', t] })),
      ...refs.branches.map(b => ({ label: `$(git-branch) ${b}`, description: 'branch: moves on update', value: ['--branch', b] })),
      { label: '$(git-commit) A commit…', value: ['--rev'] },
    ];
  });
  const ref = await vscode.window.showQuickPick<Pick<string[]>>(items,
    { placeHolder: `Tag (highest version first) or branch of ${url}`, ignoreFocusOut: true }, closing.token);
  await items;
  if (failure !== undefined) {
    fail(`git ls-remote ${url}: ${failure}`);
    return undefined;
  }
  if (!ref) {
    trace('git: no ref chosen');
    return undefined;
  }
  let refArgs = ref.value;
  if (refArgs[0] === '--rev') {
    const rev = await vscode.window.showInputBox({ prompt: 'Commit (full or abbreviated hash)', ignoreFocusOut: true });
    if (!rev) {
      return undefined;
    }
    refArgs = ['--rev', rev];
  }
  const name = await vscode.window.showInputBox({
    prompt: 'The package name (its koloq.toml [package] name)', value: nameFromUrl(url), ignoreFocusOut: true,
  });
  if (!name) {
    return undefined;
  }
  return { name, args: ['--git', url, ...refArgs], features: [] };
}

async function fromFolder(target: PackageInfo): Promise<AddRequest | undefined> {
  const picked = await vscode.window.showOpenDialog({
    canSelectFolders: true, canSelectFiles: false, canSelectMany: false,
    defaultUri: vscode.Uri.file(path.dirname(target.dir)), openLabel: 'Add as dependency',
  });
  if (!picked || picked.length === 0) {
    return undefined;
  }
  const dir = picked[0].fsPath;
  const pkg = readPackage(dir);
  if (!pkg) {
    fail(`${dir} holds no koloq.toml with a [package] name.`);
    return undefined;
  }
  return { name: pkg.name, args: ['--path', slash(path.relative(target.dir, dir))], features: pkg.features };
}

/** --test, --optional, --features: a multi-select; undefined when cancelled. */
async function chooseOptions(request: AddRequest): Promise<string[] | undefined> {
  const items: Pick<string>[] = [
    { label: 'Test dependency', description: '--test: only the tests import it, not src/', value: '--test' },
    { label: 'Optional', description: '--optional: enabled by a feature', value: '--optional' },
    ...request.features.map(f => ({ label: `Feature ${f}`, description: '--features', value: f })),
  ];
  const chosen = await vscode.window.showQuickPick(items, {
    canPickMany: true, placeHolder: `${request.name}: options (none for a plain dependency)`,
  });
  if (!chosen) {
    return undefined;
  }
  const flags = chosen.filter(c => c.value.startsWith('--')).map(c => c.value);
  const features = chosen.filter(c => !c.value.startsWith('--')).map(c => c.value);
  return features.length > 0 ? [...flags, '--features', features.join(',')] : flags;
}

/** The whole wizard, then `koloq add`; the output goes to `channel`. */
export async function addDependency(channel: vscode.OutputChannel): Promise<void> {
  traceChannel = channel;
  trace('Add Dependency');
  const manifest = findManifest();
  if (!manifest) {
    fail('No koloq.toml found.');
    return;
  }
  const metadata = await loadMetadata(manifest.rootDir);
  if (typeof metadata === 'string') {
    fail(`koloq metadata: ${metadata}`);
    return;
  }
  // The member: asked, the one of the active file first, then the one of the status bar.
  let target = metadata.packages.length === 1 ? metadata.packages[0] : undefined;
  if (!target) {
    // the file as resolved: koloq gives the packages' directories resolved (a project
    // reached through a link, macOS's /var -> /private/var)
    const active = realOrSame(vscode.window.activeTextEditor?.document.uri.fsPath);
    const current = metadata.packages.find(p => active && active.startsWith(realOrSame(p.dir) + path.sep));
    const selected = metadata.packages.find(p => p.name === getSelectedMember(metadata.root));
    const rank = (p: PackageInfo) => (p === current ? 0 : p === selected ? 1 : 2);
    const picked = await vscode.window.showQuickPick(
      [...metadata.packages].sort((a, b) => rank(a) - rank(b)).map(p => ({
        label: p.name,
        description: [slash(path.relative(metadata.root, p.dir)) || '.',
          p === current ? 'current file' : p === selected ? 'selected in the status bar' : ''].filter(t => t).join(' · '),
        value: p,
      })),
      { placeHolder: 'Add the dependency to which member?' });
    if (!picked) {
      return;
    }
    target = picked.value;
  }
  const request = await chooseSource(metadata, target);
  if (!request) {
    return;
  }
  const options = await chooseOptions(request);
  if (!options) {
    return;
  }
  await runAdd(channel, metadata, target, request.name, [...request.args, ...options]);
}

/** `koloq add <name> <args> [-p <member>] --json` in the project, then says what was added. */
export async function runAdd(channel: vscode.OutputChannel, metadata: Metadata, target: PackageInfo,
  name: string, options: string[]): Promise<boolean> {
  const member = metadata.packages.length > 1 ? ['-p', target.name] : [];
  const args = ['add', name, ...options, ...member, '--json'];
  channel.appendLine(`> koloq ${args.join(' ')}`);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Adding ${name}...` },
    () => runKoloq(args, metadata.root));
  channel.append(result.stdout + result.stderr);
  if (result.code !== 0) {
    fail(`koloq add: ${result.stderr.trim().replace(/^error: /, '')}`);
    channel.show(true);
    return false;
  }
  let added = name;
  try {
    const changes = JSON.parse(result.stdout);
    const entry = (changes.added as string[]).concat(changes.changed).find(e => e.split(' ')[0] === name);
    added = entry ?? added;
  } catch {
    // a koloq without add --json: the name is enough
  }
  vscode.window.showInformationMessage(`Added ${added} to ${target.name}.`);
  await vscode.commands.executeCommand('koloq.packages.refresh');
  return true;
}

/** `file` with its links resolved, or as it is when it cannot be (gone, not given). */
function realOrSame(file: string | undefined): string {
  if (!file) {
    return '';
  }
  try {
    return fs.realpathSync(file);
  } catch {
    return file;
  }
}
