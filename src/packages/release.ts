// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import * as vscode from 'vscode';
import { findManifest, runKoloq } from '../build/resolver';
import { getSelectedMember } from '../build/runArgs';
import { loadMetadata, PackageInfo } from './metadata';

/**
 * "Koloq: Release Package": `koloq release` (spec koloq 6.15) — it commits
 * and tags, so a `--dry-run` is shown first and nothing happens without a confirmation.
 */
type Pick<T> = vscode.QuickPickItem & { value: T };

/** The version `patch` / `minor` / `major` gives from `current` (spec koloq 6.15). */
export function bumpVersion(current: string, part: 'patch' | 'minor' | 'major'): string {
  const m = /^(\d+)\.(\d+)\.(\d+)(-.+)?$/.exec(current);
  if (!m) {
    return part;
  }
  let [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const pre = m[4] !== undefined;
  // A pre-release becomes the version it prepares when that is what the part raises.
  if (part === 'major') {
    if (!(pre && minor === 0 && patch === 0)) {
      major++;
    }
    minor = 0;
    patch = 0;
  } else if (part === 'minor') {
    if (!(pre && patch === 0)) {
      minor++;
    }
    patch = 0;
  } else if (!pre) {
    patch++;
  }
  return `${major}.${minor}.${patch}`;
}

/** The package a command acts on: the only one, else a member picked (the selected or active one first). */
export async function chooseMember(placeHolder = 'Release which member?'): Promise<{ root: string; target: PackageInfo; several: boolean } | undefined> {
  const manifest = findManifest();
  if (!manifest) {
    vscode.window.showErrorMessage('No koloq.toml found: no package here.');
    return undefined;
  }
  const metadata = await loadMetadata(manifest.rootDir);
  if (typeof metadata === 'string') {
    vscode.window.showErrorMessage(`koloq metadata: ${metadata}`);
    return undefined;
  }
  if (metadata.packages.length === 1) {
    return { root: metadata.root, target: metadata.packages[0], several: false };
  }
  const selected = getSelectedMember(metadata.root);
  const active = vscode.window.activeTextEditor?.document.uri.fsPath;
  const preferred = metadata.packages.find(p => p.name === selected)
    ?? metadata.packages.find(p => active && active.startsWith(p.dir + path.sep));
  const picked = await vscode.window.showQuickPick(
    [...metadata.packages].sort((a, b) => (a === preferred ? -1 : b === preferred ? 1 : 0))
      .map(p => ({ label: p.name, description: p.version, value: p })),
    { placeHolder });
  return picked && { root: metadata.root, target: picked.value, several: true };
}

export async function releasePackage(channel: vscode.OutputChannel): Promise<void> {
  const chosen = await chooseMember();
  if (!chosen) {
    return;
  }
  const { root, target } = chosen;
  const parts = ['patch', 'minor', 'major'] as const;
  const version = await vscode.window.showQuickPick<Pick<string>>([
    ...parts.map(p => ({ label: p, description: `${target.version} → ${bumpVersion(target.version, p)}`, value: p })),
    { label: 'Other version…', description: `the first release of ${target.version}, or any higher version`, value: '' },
  ], { placeHolder: `Release ${target.name} ${target.version} as` });
  if (!version) {
    return;
  }
  let wanted = version.value;
  if (!wanted) {
    wanted = await vscode.window.showInputBox({
      prompt: `The version of ${target.name} to release (not lower than ${target.version})`,
      value: target.version,
      validateInput: v => /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(v.trim()) ? undefined : 'A version: 1.2.3 or 1.2.3-beta.1',
    }) ?? '';
    if (!wanted) {
      return;
    }
  }
  const options = await vscode.window.showQuickPick<Pick<string>>([
    { label: 'Push', description: '--push: the commit and the tag to origin', value: '--push' },
    { label: 'Publish', description: '--publish: add the version to the package index (needs Push)', value: '--publish' },
    { label: 'Pack', description: '--pack: make its .kqp too; with Publish, upload it and add it to the index (spec koloq 6.15)', value: '--pack' },
    { label: 'Skip the tests', description: '--no-test', value: '--no-test' },
    { label: 'Allow no tests', description: '--allow-no-tests: a package without tests may be released', value: '--allow-no-tests' },
  ], { canPickMany: true, placeHolder: 'Options (none: commit and tag locally, after the tests)' });
  if (!options) {
    return;
  }
  const flags = options.map(o => o.value);
  if (flags.includes('--publish') && !flags.includes('--push')) {
    flags.push('--push');
  }
  // Where the .kqp goes (spec koloq 9.8): the repository of origin on GitHub, or a target named.
  if (flags.includes('--pack') && flags.includes('--publish')) {
    const upload = await vscode.window.showInputBox({
      prompt: 'Where to upload the .kqp (empty: the GitHub repository of origin)', placeHolder: 'github:<owner>/<repo>[@<tag>]',
      validateInput: v => !v.trim() || /^github:[^/@\s]+\/[^/@\s]+(@\S+)?$/.test(v.trim()) ? undefined : 'github:<owner>/<repo> or github:<owner>/<repo>@<tag>',
    });
    if (upload === undefined) {
      return;
    }
    if (upload.trim()) {
      flags.push('--upload', upload.trim());
    }
  }
  const args = ['release', wanted.trim(), ...flags, ...(chosen.several ? ['-p', target.name] : [])];

  // The plan, and the checks (clean tree, lock, tag), before anything is written.
  const plan = await runKoloq([...args, '--dry-run'], root);
  channel.appendLine(`> koloq ${args.join(' ')} --dry-run`);
  channel.append(plan.stdout + plan.stderr);
  if (plan.code !== 0) {
    vscode.window.showErrorMessage(`koloq release: ${plan.stderr.trim().replace(/^error: /, '')}`);
    channel.show(true);
    return;
  }
  const releasing = plan.stdout.split('\n').find(l => l.startsWith('Releasing')) ?? `Releasing ${target.name} ${wanted}`;
  const effects = [
    flags.includes('--no-test') ? undefined : 'runs the tests,',
    'commits koloq.toml and koloq.lock and creates the tag',
    flags.includes('--push') ? ', pushes them to origin' : '',
    flags.includes('--publish') ? ' and adds the version to the package index' : '',
    flags.includes('--pack') ? (flags.includes('--publish') ? ', then packs it, uploads the .kqp and adds it to the index' : ', and packs it into a .kqp') : '',
  ].filter(e => e !== undefined).join(' ').replace(' ,', ',');
  const answer = await vscode.window.showWarningMessage(`${releasing}.`,
    { modal: true, detail: `This ${effects}.` }, 'Release');
  if (answer !== 'Release') {
    return;
  }
  channel.appendLine(`> koloq ${args.join(' ')}`);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Releasing ${target.name} ${wanted}...` },
    () => runKoloq(args, root));
  channel.append(result.stdout + result.stderr);
  if (result.code !== 0) {
    vscode.window.showErrorMessage(`koloq release: ${result.stderr.trim().split('\n').pop()?.replace(/^error: /, '')}`);
    channel.show(true);
    return;
  }
  vscode.window.showInformationMessage(releasing.replace(/^Releasing/, 'Released'));
  await vscode.commands.executeCommand('koloq.packages.refresh');
}
