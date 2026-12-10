// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import * as vscode from 'vscode';
import { runKqapp, runKoloq } from '../build/resolver';
import { chooseMember } from './release';
import { toolchainNames } from '../build/cliNames';

/**
 * Built packages, `.kqp` (spec koloq chapter 9): pack one, publish
 * it, verify it, make a signing key, and show what an archive holds.
 */
type Pick<T> = vscode.QuickPickItem & { value: T };

/** An entry of a `.kqp`: a regular file of a ustar archive in gzip (spec koloq 9.2). */
export interface KqpEntry {
  name: string;
  data: Buffer;
}

/** The entries of the `.kqp` at `file`, in its order; kqp.toml is the first (9.2 rule 2). */
export function readKqp(file: string): KqpEntry[] {
  const tar = zlib.gunzipSync(fs.readFileSync(file));
  const out: KqpEntry[] = [];
  let at = 0;
  const field = (h: Buffer, start: number, width: number) => {
    const end = h.indexOf(0, start);
    return h.subarray(start, end >= 0 && end < start + width ? end : start + width).toString('utf8');
  };
  while (at + 512 <= tar.length && tar[at] !== 0) {
    const header = tar.subarray(at, at + 512);
    const prefix = field(header, 345, 155);
    const name = (prefix ? prefix + '/' : '') + field(header, 0, 100);
    const size = parseInt(field(header, 124, 12).trim() || '0', 8);
    out.push({ name, data: tar.subarray(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** The text of the read-only view of a `.kqp`: its kqp.toml, then its files (B13). */
export function describeKqp(file: string): string {
  const entries = readKqp(file);
  const toml = entries.find(e => e.name === 'kqp.toml')?.data.toString('utf8') ?? '';
  // The [[file]] tables, one line each (they say their SHA-256 already).
  const head = toml.split('\n[[file]]')[0].trimEnd();
  const lines = [`# ${path.basename(file)} — a built package (koloq, chapter 9)`, '', ...summary(toml), ...billOfMaterials(entries), head, '', '# Files', ''];
  for (const e of entries) {
    if (e.name !== 'kqp.toml') {
      lines.push(`${e.name}  (${e.data.length} bytes)`);
    }
  }
  const sig = entries.find(e => e.name === 'kqp.sig');
  lines.push('', sig ? '# Signed: kqp.sig holds the signer\'s PUBLIC KEY and a SIGNATURE of kqp.toml.'
    + ' "Koloq: Verify Built Package…" checks it.' : '# Not signed.');
  return lines.join('\n') + '\n';
}

/**
 * What running a `.kqp` needs (B14, spec koloq 9.3 rules 5, 6): its programs, the variables
 * its graph declares, the C libraries it calls; comment lines above its kqp.toml.
 */
export function summary(toml: string): string[] {
  const programs = /^programs = \[(.*)\]$/m.exec(toml)?.[1].replace(/"/g, '').split(',').map(s => s.trim()).filter(s => s) ?? [];
  const out = [`# Programs: ${programs.length ? programs.join(', ') + ' — "Koloq: Run Application…", "Koloq: Install Application…"' : 'none (a library)'}`];
  const vars = [...toml.matchAll(/\n\[\[env\]\]\nname = "([^"]*)"\npackage = "([^"]*)"\ndescription = ("(?:[^"\\]|\\.)*")((?:\n(?:type|required|secret|default) = [^\n]*)*)/g)];
  if (vars.length) {
    out.push('# Variables it reads:');
    for (const v of vars) {
      const marks = [/required = true/.test(v[4]) ? 'required' : '', /secret = true/.test(v[4]) ? 'secret' : '',
        /type = "([^"]*)"/.exec(v[4])?.[1] ?? '', /default = ("(?:[^"\\]|\\.)*")/.exec(v[4])?.[1] ? `default ${/default = ("(?:[^"\\]|\\.)*")/.exec(v[4])![1]}` : '']
        .filter(m => m);
      out.push(`#   ${v[1]}${marks.length ? ` (${marks.join(', ')})` : ''} — ${JSON.parse(v[3])} [${v[2]}]`);
    }
  }
  const native = toml.split('\n[native]\n')[1]?.split('\n\n')[0].split('\n').filter(l => l.trim()) ?? [];
  if (native.length) {
    out.push('# C libraries it calls (checked when it runs or is installed):');
    for (const line of native) {
      const m = /^"?([^"=]+?)"? = \{ version = "([^"]*)", packages = \[(.*)\] \}$/.exec(line.trim());
      out.push(m ? `#   ${m[1]}${m[2] ? ' ' + m[2] : ''} [${m[3].replace(/"/g, '')}]` : `#   ${line.trim()}`);
    }
  }
  const schemas = /^schema = \[(.*)\]$/m.exec(toml)?.[1].replace(/"/g, '').split(',').map(x => x.trim()).filter(x => x) ?? [];
  if (schemas.length) {
    out.push(`# Schema files of its actor interfaces (9.13): ${schemas.join(', ')}`);
  }
  const policies = [...toml.matchAll(/^\[\[policy\]\]\nname = "([^"]*)"\nsource = "([^"]*)"\nchecksum = "([^"]*)"$/gm)];
  if (policies.length) {
    out.push('# Built under the policies (koloq 2.17), signed with it, applied again by koloq verify-build:');
    for (const p of policies) {
      out.push(`#   ${p[1]} — ${p[2]} (${p[3].slice(0, 'sha256:'.length + 12)}…)`);
    }
  }
  if (/^\[schemas\]$/m.test(toml)) {
    out.push('# [schemas] is reserved for the policies\' configuration schemas: kept, not read by this toolchain.');
  }
  out.push('');
  return out;
}

/** The bill of materials of a `.kqp`'s entry `name` (9.14), parsed; undefined when it has none or it is not CycloneDX. */
interface Bill { components: { name: string; version: string; licenses: string[] }[]; licenses: string[] }
function readBill(entries: KqpEntry[]): Bill | undefined {
  const entry = entries.find(e => e.name === SBOM);
  if (!entry) {
    return undefined;
  }
  type Component = { name?: string; version?: string; licenses?: { expression?: string; license?: { id?: string; name?: string } }[] };
  const licensesOf = (c?: Component) => (c?.licenses ?? []).map(l => l.expression ?? l.license?.id ?? l.license?.name ?? '').filter(l => l);
  const doc = JSON.parse(entry.data.toString('utf8')) as { bomFormat?: string; metadata?: { component?: Component }; components?: Component[] };
  if (doc.bomFormat !== 'CycloneDX') {
    return undefined;
  }
  const components = (doc.components ?? []).map(c => ({ name: c.name ?? '?', version: c.version ?? '', licenses: licensesOf(c) }));
  const licenses = [...new Set([...licensesOf(doc.metadata?.component), ...components.flatMap(c => c.licenses)])].sort();
  return { components, licenses };
}

/** The entry of a `.kqp` that holds its bill of materials (9.14 rule 1). */
export const SBOM = 'sbom.cdx.json';

/**
 * What the bill of materials says, as comment lines above kqp.toml: its components and
 * licenses, as `kqapp verify` counts them, then each component.
 */
export function billOfMaterials(entries: KqpEntry[]): string[] {
  let bill: Bill | undefined;
  try {
    bill = readBill(entries);
  } catch (e) {
    return [`# Bill of materials: ${SBOM} is not JSON (${(e as Error).message})`, ''];
  }
  if (!bill) {
    return entries.some(e => e.name === SBOM) ? [`# Bill of materials: ${SBOM} is not a CycloneDX document`, ''] : [];
  }
  return [
    `# Bill of materials (${SBOM}): ${bill.components.length} components, licenses: ${bill.licenses.join(', ') || 'none declared'}`
      + ' — "Koloq: Show Bill of Materials" opens it',
    ...bill.components.map(c => `#   ${c.name} ${c.version}${c.licenses.length ? ` (${c.licenses.join(', ')})` : ''}`),
    '',
  ];
}

/** The `kqp:` documents: a `.kqp` shown read-only (B13); with a query, the entry it names, as it is. */
export class KqpContentProvider implements vscode.TextDocumentContentProvider {
  provideTextDocumentContent(uri: vscode.Uri): string {
    try {
      if (uri.query) {
        const entry = readKqp(uri.path).find(e => e.name === uri.query);
        return entry ? entry.data.toString('utf8') : `# ${uri.path} has no ${uri.query}\n`;
      }
      return describeKqp(uri.path);
    } catch (e) {
      return `# ${uri.path}: not a readable .kqp (${(e as Error).message})\n`;
    }
  }
}

/** The `.kqp` the command acts on: the one given (explorer), else one picked. */
async function kqpFile(given: vscode.Uri | undefined, title: string): Promise<string | undefined> {
  if (given?.fsPath.endsWith('.kqp')) {
    return given.fsPath;
  }
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri;
  const picked = await vscode.window.showOpenDialog({
    title, canSelectMany: false, filters: { 'Built package': ['kqp'] }, defaultUri: folder,
  });
  return picked?.[0]?.fsPath;
}

/** The `artifact` event of kind `kqp` of `pack --json` (spec 6.25). */
export function packedArchive(stderr: string): { path: string; sha256: string } | undefined {
  for (const line of stderr.split('\n')) {
    try {
      const e = JSON.parse(line);
      if (e.reason === 'artifact' && e.kind === 'kqp') {
        return { path: e.path, sha256: e.sha256 };
      }
    } catch {
      // A line that is not an event.
    }
  }
  return undefined;
}

/** "Koloq: Pack Package…" (B13): `koloq pack`, the profile and the options asked. */
export async function packPackage(channel: vscode.OutputChannel): Promise<void> {
  const chosen = await chooseMember('Pack which member?');
  if (!chosen) {
    return;
  }
  const { root, target } = chosen;
  const profile = await vscode.window.showQuickPick<Pick<string>>([
    { label: 'release', description: 'the default: what is distributed', value: 'release' },
    { label: 'debug', description: 'with the line of each instruction and the source files\' names', value: 'debug' },
  ], { placeHolder: `Pack ${target.name} ${target.version} with the profile` });
  if (!profile) {
    return;
  }
  const options = await vscode.window.showQuickPick<Pick<string>>([
    { label: 'With the sources', description: '--with-sources: src/, so that anyone can rebuild and compare', value: '--with-sources' },
    { label: 'Sign it', description: '--sign <key>: kqp.sig, with a key of "Koloq: New Signing Key…"', value: '--sign' },
  ], { canPickMany: true, placeHolder: 'Options (none: the package alone, not signed)' });
  if (!options) {
    return;
  }
  const args = ['pack', '--profile', profile.value, ...(await toolchainNames()).jsonEvents, ...(chosen.several ? ['-p', target.name] : [])];
  if (options.some(o => o.value === '--with-sources')) {
    args.push('--with-sources');
  }
  if (options.some(o => o.value === '--sign')) {
    const key = await vscode.window.showOpenDialog({ title: 'The private key that signs it (PEM)', canSelectMany: false });
    if (!key?.[0]) {
      return;
    }
    args.push('--sign', key[0].fsPath);
  }
  channel.appendLine(`> koloq ${args.join(' ')}`);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Packing ${target.name} ${target.version}...` },
    () => runKoloq(args, root));
  channel.append(result.stdout + result.stderr);
  const archive = packedArchive(result.stderr);
  if (result.code !== 0 || !archive) {
    const last = result.stderr.trim().split('\n').map(l => { try { return JSON.parse(l).message ?? l; } catch { return l; } }).filter(Boolean).pop();
    vscode.window.showErrorMessage(`koloq pack: ${String(last ?? 'failed').replace(/^error: /, '')}`);
    channel.show(true);
    return;
  }
  const answer = await vscode.window.showInformationMessage(
    `Packed ${path.basename(archive.path)} (sha256:${archive.sha256.substring(0, 12)}…)`, 'Show', 'Copy SHA-256');
  if (answer === 'Copy SHA-256') {
    await vscode.env.clipboard.writeText(`sha256:${archive.sha256}`);
  } else if (answer === 'Show') {
    await showKqp(vscode.Uri.file(archive.path));
  }
}

/** Opens the read-only view of a `.kqp` (B13). */
export async function showKqp(given?: vscode.Uri): Promise<void> {
  const file = await kqpFile(given, 'The .kqp to show');
  if (!file) {
    return;
  }
  // The `koloq-kqp` language (its `.kqp` path): kqp.toml's highlighting.
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'kqp', path: file }));
  await vscode.window.showTextDocument(doc, { preview: true });
}

/** "Koloq: Show Bill of Materials": the `sbom.cdx.json` of a `.kqp`, read-only, as JSON (9.14). */
export async function showBillOfMaterials(given?: vscode.Uri): Promise<void> {
  const file = await kqpFile(given, 'The .kqp whose bill of materials to show');
  if (!file) {
    return;
  }
  if (!readKqp(file).some(e => e.name === SBOM)) {
    vscode.window.showWarningMessage(`${path.basename(file)} has no bill of materials (${SBOM}).`);
    return;
  }
  const doc = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: 'kqp', path: file, query: SBOM }));
  await vscode.window.showTextDocument(await vscode.languages.setTextDocumentLanguage(doc, 'json'), { preview: true });
}

/** "Koloq: Verify Built Package…" (L5, spec 6.26): `koloq verify`, `--rebuild` and a signer asked. */
export async function verifyKqp(channel: vscode.OutputChannel, given?: vscode.Uri): Promise<void> {
  const file = await kqpFile(given, 'The .kqp to verify');
  if (!file) {
    return;
  }
  const options = await vscode.window.showQuickPick<Pick<string>>([
    { label: 'Rebuild it', description: 'koloq verify-build: from its sources, and compare lib/ and bin/', value: '--rebuild' },
    { label: 'Require a signer', description: '--signer ed25519:<hex>', value: '--signer' },
  ], { canPickMany: true, placeHolder: 'Checks beyond its files and its signature (none: those only)' });
  if (!options) {
    return;
  }
  // The archive alone is kqapp's (spec kqapp 2.7); rebuilding it compiles: koloq's verify-build.
  const rebuild = options.some(o => o.value === '--rebuild');
  const tool = rebuild ? 'koloq' : 'kqapp';
  const args = [rebuild ? 'verify-build' : 'verify', file];
  if (options.some(o => o.value === '--signer')) {
    const signer = await vscode.window.showInputBox({
      prompt: 'The key that must have signed it', placeHolder: 'ed25519:<64 hex digits>',
      validateInput: v => /^ed25519:[0-9a-f]{64}$/.test(v.trim()) ? undefined : 'ed25519: and 64 lowercase hex digits',
    });
    if (!signer) {
      return;
    }
    args.push('--signer', signer.trim());
  }
  channel.appendLine(`> ${tool} ${args.join(' ')}`);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Verifying ${path.basename(file)}...` },
    () => (rebuild ? runKoloq : runKqapp)(args, path.dirname(file)));
  channel.append(result.stdout + result.stderr);
  if (result.code !== 0) {
    vscode.window.showErrorMessage(`${tool} ${args[0]}: ${result.stderr.trim().split('\n').pop()?.replace(/^error: /, '')}`);
    channel.show(true);
    return;
  }
  const lines = result.stdout.trim().split('\n').map(l => l.trim());
  vscode.window.showInformationMessage(lines.join(' — '));
}

/** "Koloq: Publish Built Package…" (B13, spec 6.16): `koloq publish --kqp`, uploaded or already hosted. */
export async function publishKqp(channel: vscode.OutputChannel, given?: vscode.Uri): Promise<void> {
  const file = await kqpFile(given, 'The .kqp to publish');
  if (!file) {
    return;
  }
  const how = await vscode.window.showQuickPick<Pick<string>>([
    { label: 'Upload it', description: 'to the GitHub release of its tag (the repository\'s, or a target you name)', value: 'upload' },
    { label: 'It is hosted already', description: '--url: koloq checks the URL gives the same bytes', value: 'url' },
  ], { placeHolder: `Publish ${path.basename(file)}` });
  if (!how) {
    return;
  }
  const args = ['publish', '--kqp', file];
  if (how.value === 'url') {
    const url = await vscode.window.showInputBox({ prompt: 'Where it is hosted', placeHolder: 'https://…/' + path.basename(file) });
    if (!url) {
      return;
    }
    args.push('--url', url.trim());
  } else {
    const upload = await vscode.window.showInputBox({
      prompt: 'Where to upload it (empty: the GitHub repository of origin)', placeHolder: 'github:<owner>/<repo>[@<tag>]',
      validateInput: v => !v.trim() || /^github:[^/@\s]+\/[^/@\s]+(@\S+)?$/.test(v.trim()) ? undefined : 'github:<owner>/<repo> or github:<owner>/<repo>@<tag>',
    });
    if (upload === undefined) {
      return;
    }
    if (upload.trim()) {
      args.push('--upload', upload.trim());
    }
  }
  const push = await vscode.window.showWarningMessage(`Publish ${path.basename(file)} to the package index?`,
    { modal: true, detail: 'It is uploaded (unless hosted already), then added to its version\'s entry of the index. "Publish and push" pushes the index; "Prepare" leaves the commit for review.' },
    'Publish and push', 'Prepare');
  if (!push) {
    return;
  }
  if (push === 'Publish and push') {
    args.push('--push');
  }
  channel.appendLine(`> koloq ${args.join(' ')}`);
  const manifestDir = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? path.dirname(file);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Publishing ${path.basename(file)}...` },
    () => runKoloq(args, manifestDir));
  channel.append(result.stdout + result.stderr);
  if (result.code !== 0) {
    const message = result.stderr.trim().split('\n').pop()?.replace(/^error: /, '') ?? 'failed';
    // No token: say how to log in (spec 9.8 rule 3); the extension never asks for one.
    const hint = /no token/.test(message) ? ' — log in once with `gh auth login`, or set GH_TOKEN' : '';
    vscode.window.showErrorMessage(`koloq publish: ${message}${hint}`);
    channel.show(true);
    return;
  }
  vscode.window.showInformationMessage(result.stdout.trim().split('\n')[0] ?? 'Published');
}

/** "Koloq: New Signing Key…" (L5, spec 6.27): `koloq key new`, the public key copied. */
export async function newSigningKey(channel: vscode.OutputChannel): Promise<void> {
  const target = await vscode.window.showSaveDialog({
    title: 'Where to keep the private key (readable by you only; never commit it)',
    defaultUri: vscode.Uri.file(path.join(process.env.HOME ?? '', '.koloq', 'signing.key')),
  });
  if (!target) {
    return;
  }
  const result = await runKoloq(['key', 'new', target.fsPath], path.dirname(target.fsPath));
  channel.appendLine(`> koloq key new ${target.fsPath}`);
  channel.append(result.stdout + result.stderr);
  if (result.code !== 0) {
    vscode.window.showErrorMessage(`koloq key new: ${result.stderr.trim().split('\n').pop()?.replace(/^error: /, '')}`);
    return;
  }
  const key = result.stdout.trim();
  await vscode.env.clipboard.writeText(key);
  vscode.window.showInformationMessage(`Signing key made; its public key, copied: ${key.substring(0, 20)}…`);
}
