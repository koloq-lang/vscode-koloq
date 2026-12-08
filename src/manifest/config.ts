// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { parseToml, Span, TomlTable, TomlValue } from './toml';

/**
 * `~/.koloq/config.toml`, the machine's configuration that koloq and kqapp share (koloq
 * 7.4, kqapp 5.3): its checks as you type, completion and hover, as koloq's reader
 * (`toolchain/kqtc/pkg/config/config.kq`) accepts it. A change of the reader is a
 * change here.
 */

/** The language of `~/.koloq/config.toml`. */
export const CONFIG_LANGUAGE = 'koloq-config';

export interface ConfigKey {
  name: string;
  doc: string;
  /** The value written when the key is completed, as a snippet. */
  insert: string;
}

export const INDEX_KEYS: ConfigKey[] = [
  { name: 'url', doc: 'The index\'s git URL, used where no project names it (`koloq search --index <name>`, `kqapp install --index <name>`). In a project, `[indexes]` gives it, and both must be the same.', insert: '"${1:https://}"' },
  { name: 'http', doc: 'The index\'s HTTPS view, read by kqapp: an `https://` URL ending in `/`, or a directory (a path or a `file://` URL) on a machine without a network (kqapp 4.2, 5.3). koloq ignores it. Not with `ssh`.', insert: '"${1:https://}"' },
  { name: 'ssh', doc: 'The index\'s files over SSH, read by kqapp: an `ssh://` URL ending in `/`, the directory of a checkout of the index on a machine reached over SSH (kqapp 4.2, 5.3). koloq ignores it. Not with `http`.', insert: '"ssh://${1:user@host}/${2:path}/"' },
  { name: 'require-signature', doc: 'Every built package of this index must be signed by one of `signers` (koloq 5.9 rule 1). Default `false`.', insert: '${1|true,false|}' },
  { name: 'signers', doc: 'The keys this index\'s packages may be signed by, `ed25519:<hex>`; with `require-signature = true` only.', insert: '["ed25519:$1"]' },
];

export const AUTH_KEYS: ConfigKey[] = [
  { name: 'token-env', doc: 'The variable that holds the token (koloq 5.8). Exactly one of `token-env`, `token-command`, `netrc`.', insert: '"${1:TOKEN}"' },
  { name: 'token-command', doc: 'A command, a list of strings, that prints the token; run without a shell (koloq 5.8 rule 3). Exactly one of `token-env`, `token-command`, `netrc`.', insert: '["$1"]' },
  { name: 'netrc', doc: '`true`: the login and password of `~/.netrc` for that host, sent as Basic (koloq 5.8). Exactly one of `token-env`, `token-command`, `netrc`.', insert: 'true' },
  { name: 'header', doc: 'The header sent. Default `Authorization`; ignored for a registry.', insert: '"${1:Authorization}"' },
  { name: 'scheme', doc: 'What precedes the token in the header: default `Bearer` for `Authorization`, none for another header; ignored for a registry.', insert: '"${1:Bearer}"' },
  { name: 'username', doc: 'The account of a registry (`oci://`, koloq 5.8 rule 7), the password being the token; not a secret. Ignored for an `https://` download.', insert: '"$1"' },
];

export const POLICY_KEYS: ConfigKey[] = [
  { name: 'files', doc: 'The machine\'s policy files (koloq 2.17, 7.4 rule 4), each ending in `.policy.toml`: every build on this machine is checked against them, besides the package\'s own. `~` is the home directory; a relative path is taken from this file\'s directory.', insert: '["${1:~/.koloq/}"]' },
];

export const OCI_KEYS: ConfigKey[] = [
  { name: 'docker-config', doc: 'Whether Docker\'s configuration gives a registry\'s account when `[auth]` has none (koloq 5.11, 5.8 rule 7). Default `true`.', insert: '${1|true,false|}' },
];

const TABLE_DOCS: Record<string, string> = {
  index: 'How this machine reaches an index, and whom it trusts there (koloq 7.4 rule 1, kqapp 5.3). `[index.koloq]` applies to the default index.',
  auth: 'The credentials of a host, never the token itself: where it comes from (koloq 5.8).',
  oci: 'The registries of packages (koloq 5.11).',
  policy: 'The machine\'s compilation policies (koloq 2.17, 7.4 rule 4): `files`, applied to every build on this machine.',
};

const SECRET_KEYS = ['token', 'password', 'secret'];

export interface ConfigProblem {
  message: string;
  span: Span;
}

/** The checks of `text`, as koloq and kqapp read it (koloq 7.4). */
export function validateConfig(text: string): ConfigProblem[] {
  const problems: ConfigProblem[] = [];
  const error = (message: string, span: Span) => problems.push({ message, span });
  const doc = parseToml(text);
  for (const e of doc.errors) {
    error(e.message, e.span);
  }
  for (const [key, entry] of doc.root.entries) {
    const v = entry.value;
    if (key === 'format') {
      if (v.kind !== 'integer' || v.value !== 1) {
        error('format = 1 expected', v.span);
      }
    } else if (key === 'index' || key === 'auth') {
      if (v.kind !== 'table') {
        error(`${key} must be a table`, entry.keySpan);
        continue;
      }
      for (const [name, sub] of v.entries) {
        const where = key === 'index' ? `[index.${name}]` : `[auth."${name}"]`;
        if (sub.value.kind !== 'table') {
          error(`${where} must be a table`, sub.keySpan);
        } else if (key === 'index') {
          checkIndex(where, sub.value, error);
        } else {
          checkAuth(where, sub.value, error);
        }
      }
    } else if (key === 'oci') {
      if (v.kind !== 'table') {
        error('[oci] must be a table', entry.keySpan);
        continue;
      }
      for (const [k, e] of v.entries) {
        if (k !== 'docker-config') {
          error(`[oci]: unknown key '${k}' (expected docker-config)`, e.keySpan);
        } else if (e.value.kind !== 'boolean') {
          error('[oci].docker-config must be true or false', e.value.span);
        }
      }
    } else if (key === 'policy') {
      if (v.kind !== 'table') {
        error('[policy] must be a table', entry.keySpan);
        continue;
      }
      checkPolicy(v, error);
    } else {
      error(`unknown table or key '${key}' (expected format, [index.<name>], [auth."<host>"], [policy], [oci])`, entry.keySpan);
    }
  }
  return problems;
}

type Report = (message: string, span: Span) => void;

function noSecret(where: string, t: TomlTable, error: Report): void {
  for (const [k, e] of t.entries) {
    if (SECRET_KEYS.includes(k)) {
      error(`${where}.${k}: a token is never written here: give token-env or token-command (spec 5.8)`, e.keySpan);
    }
  }
}

function str(v: TomlValue | undefined): string | undefined {
  return v?.kind === 'string' ? v.value : undefined;
}

function checkIndex(where: string, t: TomlTable, error: Report): void {
  noSecret(where, t, error);
  for (const [k, e] of t.entries) {
    const v = e.value;
    const s = str(v);
    if (SECRET_KEYS.includes(k)) {
      continue;
    } else if (k === 'url' || k === 'http' || k === 'ssh') {
      if (s === undefined) {
        error(`${where}.${k} must be a string`, v.span);
      } else if (k === 'http' && s.includes('://') && !s.startsWith('file://') && !s.endsWith('/')) {
        error(`${where}.http must end with / (the base of the index's files)`, v.span);
      } else if (k === 'ssh' && (!s.startsWith('ssh://') || !s.endsWith('/'))) {
        error(`${where}.ssh must be an ssh:// URL ending with / (the directory of the index's files)`, v.span);
      }
    } else if (k === 'require-signature') {
      if (v.kind !== 'boolean') {
        error(`${where}.require-signature must be true or false`, v.span);
      }
    } else if (k === 'signers') {
      if (v.kind !== 'array' || v.items.some(i => i.kind !== 'string' || !/^ed25519:[0-9a-fA-F]+$/.test(i.value))) {
        error(`${where}.signers must be a list of ed25519:<hex> keys`, v.span);
      }
    } else {
      error(`${where}: unknown key '${k}' (expected url, http, ssh, require-signature, signers)`, e.keySpan);
    }
  }
  if (t.entries.has('http') && t.entries.has('ssh')) {
    error(`${where}: http and ssh: give the index's files one way`, t.entries.get('ssh')!.keySpan);
  }
  const signers = t.entries.get('signers')?.value;
  const required = t.entries.get('require-signature')?.value;
  const requires = required?.kind === 'boolean' && required.value;
  if (signers?.kind === 'array' && signers.items.length > 0 && !requires) {
    error(`${where}: signers without require-signature = true`, t.entries.get('signers')!.keySpan);
  }
  if (requires && !(signers?.kind === 'array' && signers.items.length > 0)) {
    error(`${where}: require-signature = true needs its signers`, t.entries.get('require-signature')!.keySpan);
  }
}

function checkPolicy(t: TomlTable, error: Report): void {
  for (const [k, e] of t.entries) {
    const v = e.value;
    if (k !== 'files') {
      error(`unknown key '${k}' in [policy] (files)`, e.keySpan);
    } else if (v.kind !== 'array' || v.items.some(i => i.kind !== 'string' || i.value === '')) {
      error('[policy].files must be a list of non-empty paths', v.span);
    } else {
      const seen = new Set<string>();
      for (const item of v.items) {
        const p = item.kind === 'string' ? item.value : '';
        if (!p.endsWith('.policy.toml')) {
          error(`[policy].files: '${p}' must name a .policy.toml file`, item.span);
        } else if (seen.has(p)) {
          error(`[policy].files: '${p}' is given twice`, item.span);
        }
        seen.add(p);
      }
    }
  }
}

function checkAuth(where: string, t: TomlTable, error: Report): void {
  noSecret(where, t, error);
  let sources = 0;
  for (const [k, e] of t.entries) {
    const v = e.value;
    if (SECRET_KEYS.includes(k)) {
      continue;
    } else if (k === 'header' || k === 'scheme' || k === 'token-env' || k === 'username') {
      if (v.kind !== 'string') {
        error(`${where}.${k} must be a string`, v.span);
      }
      sources += k === 'token-env' ? 1 : 0;
    } else if (k === 'token-command') {
      if (v.kind !== 'array' || v.items.length === 0 || v.items.some(i => i.kind !== 'string')) {
        error(`${where}.token-command must be a non-empty list of strings`, v.span);
      }
      sources++;
    } else if (k === 'netrc') {
      if (v.kind !== 'boolean') {
        error(`${where}.netrc must be true or false`, v.span);
      } else if (v.value) {
        sources++;
      }
    } else {
      error(`${where}: unknown key '${k}' (expected header, scheme, token-env, token-command, netrc, username)`, e.keySpan);
    }
  }
  if (sources !== 1) {
    error(`${where} needs exactly one of token-env, token-command, netrc = true`, t.span);
  }
}

// --- the editor ----------------------------------------------------------------

/** The table a line is in: `index`, `auth`, `oci`, `policy`, or `` at the top. */
function tableAt(document: vscode.TextDocument, line: number): string {
  for (let i = line; i >= 0; i--) {
    const m = /^\s*\[\s*([A-Za-z_-]+)/.exec(document.lineAt(i).text);
    if (m) {
      return m[1];
    }
  }
  return '';
}

function keysOf(table: string): ConfigKey[] {
  return table === 'index' ? INDEX_KEYS : table === 'auth' ? AUTH_KEYS : table === 'oci' ? OCI_KEYS : table === 'policy' ? POLICY_KEYS : [];
}

const md = (text: string) => new vscode.MarkdownString(text);

const HEADERS = [
  { label: '[index.<name>]', snippet: '[index.${1:name}]\n$0', doc: TABLE_DOCS.index },
  { label: '[auth."<host>"]', snippet: '[auth."${1:host}"]\ntoken-env = "${2:TOKEN}"\n$0', doc: TABLE_DOCS.auth },
  { label: '[oci]', snippet: '[oci]\ndocker-config = ${1|true,false|}\n$0', doc: TABLE_DOCS.oci },
  { label: '[policy]', snippet: '[policy]\nfiles = ["${1:~/.koloq/}"]\n$0', doc: TABLE_DOCS.policy },
];

class ConfigCompletion implements vscode.CompletionItemProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    const prefix = document.lineAt(position.line).text.slice(0, position.character);
    if (/^\s*\[[^\]]*$/.test(prefix)) {
      const typed = /\[[^\]]*$/.exec(prefix)![0];
      return this.headers(new vscode.Range(position.line, position.character - typed.length, position.line, position.character));
    }
    if (!/^\s*[A-Za-z_-]*$/.test(prefix)) {
      return [];
    }
    const table = tableAt(document, position.line);
    const present = this.presentKeys(document, position.line);
    const items = keysOf(table).filter(k => !present.includes(k.name)).map((k, i) => {
      const item = new vscode.CompletionItem(k.name, vscode.CompletionItemKind.Property);
      item.insertText = new vscode.SnippetString(`${k.name} = ${k.insert}`);
      item.documentation = md(k.doc);
      item.sortText = String(i).padStart(2, '0');
      return item;
    });
    if (table === '' && !present.includes('format')) {
      const format = new vscode.CompletionItem('format', vscode.CompletionItemKind.Property);
      format.insertText = 'format = 1';
      format.documentation = md('The version of this file\'s format: `1`.');
      items.push(format);
    }
    const start = new vscode.Range(position.line, position.character - prefix.trimStart().length, position.line, position.character);
    items.push(...this.headers(start));
    return items;
  }

  private headers(range: vscode.Range): vscode.CompletionItem[] {
    return HEADERS.map(h => {
      const item = new vscode.CompletionItem(h.label, vscode.CompletionItemKind.Module);
      item.insertText = new vscode.SnippetString(h.snippet);
      item.filterText = h.label;
      item.range = range;
      item.documentation = md(h.doc);
      item.sortText = `9${h.label}`;
      return item;
    });
  }

  /** The keys already written in the table of `line`. */
  private presentKeys(document: vscode.TextDocument, line: number): string[] {
    const keys: string[] = [];
    for (const step of [-1, 1]) {
      for (let i = line + step; i >= 0 && i < document.lineCount; i += step) {
        const text = document.lineAt(i).text;
        if (/^\s*\[/.test(text)) {
          break;
        }
        const m = /^\s*([A-Za-z_-]+)\s*=/.exec(text);
        if (m) {
          keys.push(m[1]);
        }
      }
    }
    return keys;
  }
}

class ConfigHover implements vscode.HoverProvider {
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const range = document.getWordRangeAtPosition(position, /[A-Za-z_-]+/);
    if (!range) {
      return undefined;
    }
    const word = document.getText(range);
    const line = document.lineAt(position.line).text;
    const header = /^\s*\[\s*([A-Za-z_-]+)/.exec(line);
    if (header && header[1] === word && TABLE_DOCS[word]) {
      return new vscode.Hover(md(`**\`[${word}${word === 'index' ? '.<name>' : word === 'auth' ? '."<host>"' : ''}]\`**\n\n${TABLE_DOCS[word]}`), range);
    }
    if (!/^\s*=/.test(line.slice(range.end.character))) {
      return undefined;
    }
    const table = tableAt(document, position.line);
    const spec = keysOf(table).find(k => k.name === word);
    return spec ? new vscode.Hover(md(`**\`${spec.name}\`** in \`[${table}]\`\n\n${spec.doc}`), range) : undefined;
  }
}

/** Checks, completion and hover for `~/.koloq/config.toml`. */
export function registerConfigSupport(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('config.toml');
  const timers = new Map<string, NodeJS.Timeout>();
  const refresh = (document: vscode.TextDocument, delay: number) => {
    if (document.languageId !== CONFIG_LANGUAGE) {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      diagnostics.set(document.uri, validateConfig(document.getText()).map(p => {
        let range = new vscode.Range(document.positionAt(p.span[0]), document.positionAt(p.span[1]));
        if (range.isEmpty) {
          range = document.lineAt(range.start.line).range;
        }
        const d = new vscode.Diagnostic(range, p.message, vscode.DiagnosticSeverity.Error);
        d.source = 'config.toml';
        return d;
      }));
    }, delay));
  };
  vscode.workspace.textDocuments.forEach(d => refresh(d, 0));
  context.subscriptions.push(
    diagnostics,
    vscode.workspace.onDidOpenTextDocument(d => refresh(d, 0)),
    vscode.workspace.onDidChangeTextDocument(e => refresh(e.document, 300)),
    vscode.workspace.onDidCloseTextDocument(d => diagnostics.delete(d.uri)),
    vscode.languages.registerCompletionItemProvider(CONFIG_LANGUAGE, new ConfigCompletion(), '[', ' '),
    vscode.languages.registerHoverProvider(CONFIG_LANGUAGE, new ConfigHover()),
  );
}
