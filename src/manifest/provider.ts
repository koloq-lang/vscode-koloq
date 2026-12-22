// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as nodePath from 'path';
import * as vscode from 'vscode';
import { resolveToolchain } from '../build/resolver';
import { describedValueItems } from './actorClasses';
import { gitRefs, indexPackages, indexVersions, stringItems } from './remoteCompletion';
import { parseToml, TomlTable } from './toml';
import {
  BUILT_IN_PROFILES, DEPENDENCY_KEYS, ENV_KEYS, KeySpec, PROFILE_KEYS, SECTIONS, STEP_KEYS, keyDoc, keySpec, sectionSpec,
} from './schema';
import { checkFile, importsOf, MANIFEST_TABLES, shippedSchemas, sourceDirOf } from './extschema';
import { describedHover, describedKeyItems } from './extschemaEditor';
import { Problem, validateManifest } from './validate';

/** The language of `koloq.toml`. */
export const MANIFEST_LANGUAGE = 'koloq-manifest';

const DEPENDENCY_SECTIONS = ['dependencies', 'test-dependencies', 'tool-dependencies', 'patch'];

/** The build steps' headers (koloq 2.14), offered at the start of a line. */
const STEP_HEADERS = [
  { when: 'before', snippet: '[[build.before]]\ntool = "${1:tool}"\nargs = [${2}]\ninputs = [${3}]\noutputs = ["${4:src/generated}"]\n$0',
    doc: 'A step run before the package is compiled: a tool of `[tool-dependencies]` writing `outputs` in the package (sources included, to commit).' },
  { when: 'after', snippet: '[[build.after]]\ntool = "${1:tool}"\nargs = [${2}]\noutputs = ["${3:resources/}"]\n$0',
    doc: 'A step run once the artifacts are built: what the program needs at run time, in `target/<profile>/`.' },
];

/** Diagnostics, completion and hover for `koloq.toml`. */
export function registerManifestSupport(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('koloq.toml');
  context.subscriptions.push(diagnostics);

  const timers = new Map<string, NodeJS.Timeout>();
  const refresh = (document: vscode.TextDocument, delay: number) => {
    if (document.languageId !== MANIFEST_LANGUAGE) {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      diagnostics.set(document.uri, toDiagnostics(document));
    }, delay));
  };
  vscode.workspace.textDocuments.forEach(d => refresh(d, 0));
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(d => refresh(d, 0)),
    vscode.workspace.onDidChangeTextDocument(e => refresh(e.document, 300)),
    vscode.workspace.onDidCloseTextDocument(d => diagnostics.delete(d.uri)),
    vscode.languages.registerCompletionItemProvider(MANIFEST_LANGUAGE, new ManifestCompletion(), '[', '"', ' ', '{', ','),
    vscode.languages.registerHoverProvider(MANIFEST_LANGUAGE, new ManifestHover()),
  );
}

/**
 * The manifest's problems: koloq's rules, and its tables koloq does not know checked against the
 * configuration schemas of the standard library (koloq 2.19), which then replace the warning that
 * koloq ignores them.
 */
export function manifestProblems(text: string, stdLib = resolveToolchain().stdLibDir, dir?: string): Problem[] {
  const problems = validateManifest(text);
  const schemas = shippedSchemas(stdLib);
  if (schemas.length === 0) {
    return problems;
  }
  const root = parseToml(text).root;
  const { findings, handled } = checkFile('manifest', root, MANIFEST_TABLES, schemas, root, importsOf(dir, sourceDirOf(root)), dir, undefined, text);
  return [
    ...problems.filter(p => ![...handled].some(t => p.message === `[${t}] is not a table of koloq.toml: koloq ignores it` || p.message === `'${t}' is not a table of koloq.toml: koloq ignores it`)),
    ...findings.map(f => ({ message: f.message, span: f.span, severity: f.error ? 'error' as const : 'warning' as const, ...(f.code ? { code: f.code } : {}) })),
  ];
}

function toDiagnostics(document: vscode.TextDocument): vscode.Diagnostic[] {
  return manifestProblems(document.getText(), undefined, document.uri.scheme === 'file' ? nodePath.dirname(document.uri.fsPath) : undefined).map(p => {
    let range = new vscode.Range(document.positionAt(p.span[0]), document.positionAt(p.span[1]));
    if (range.isEmpty) {
      range = document.lineAt(range.start.line).range;
    }
    const severity = p.severity === 'error' ? vscode.DiagnosticSeverity.Error
      : p.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
    const d = new vscode.Diagnostic(range, p.message, severity);
    d.source = 'koloq.toml';
    if (p.code) {
      d.code = p.code;
    }
    return d;
  });
}

// --- where the cursor is ---------------------------------------------------------------

/** The table a line belongs to: the path of the last header above it, `[]` at the top. */
function sectionAt(document: vscode.TextDocument, line: number): string[] {
  for (let i = line; i >= 0; i--) {
    const m = /^\s*\[\[?([^\]]*)\]/.exec(document.lineAt(i).text);
    if (m) {
      return splitKeyPath(m[1]);
    }
  }
  return [];
}

function splitKeyPath(text: string): string[] {
  return text.split('.').map(k => k.trim().replace(/^["']|["']$/g, '')).filter(k => k.length > 0);
}

/** The keys a table of `path` takes, with the section they are documented under. */
function keysOf(path: string[]): { section: string; keys: KeySpec[] } | undefined {
  if (path.length === 1) {
    const spec = sectionSpec(path[0]);
    return spec?.keys ? { section: spec.name, keys: spec.keys } : undefined;
  }
  if (path.length === 2 && path[0] === 'profile') {
    return { section: `profile.${path[1]}`, keys: PROFILE_KEYS };
  }
  if (path.length === 2 && path[0] === 'env') {
    return { section: `env.${path[1]}`, keys: ENV_KEYS };
  }
  if (path.length === 2 && path[0] === 'build' && (path[1] === 'before' || path[1] === 'after')) {
    return { section: `build.${path[1]}`, keys: STEP_KEYS };
  }
  if (path.length === 2 && DEPENDENCY_SECTIONS.includes(path[0])) {
    return { section: `${path[0]}.${path[1]}`, keys: DEPENDENCY_KEYS };
  }
  return undefined;
}

/** In a `{ … }` still open before `offset` on the line: the keys it already has. */
function openInlineTable(prefix: string): { keys: string[]; atKey: boolean } | undefined {
  let depth = 0;
  let start = -1;
  let inString: string | undefined;
  for (let i = 0; i < prefix.length; i++) {
    const c = prefix[i];
    if (inString) {
      if (c === inString) {
        inString = undefined;
      }
    } else if (c === '"' || c === "'") {
      inString = c;
    } else if (c === '{') {
      depth++;
      start = i;
    } else if (c === '}') {
      depth--;
    }
  }
  if (depth <= 0 || inString) {
    return undefined;
  }
  const inside = prefix.slice(start + 1);
  const keys = [...inside.matchAll(/([A-Za-z0-9_-]+)\s*=/g)].map(m => m[1]);
  const current = inside.split(',').pop() ?? '';
  return { keys, atKey: !current.includes('=') };
}

function markdown(text: string): vscode.MarkdownString {
  return new vscode.MarkdownString(text);
}

// --- completion --------------------------------------------------------------------

class ManifestCompletion implements vscode.CompletionItemProvider {
  async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.CompletionItem[]> {
    const prefix = document.lineAt(position.line).text.slice(0, position.character);
    const path = sectionAt(document, position.line);
    const inDependencies = path.length > 0 && DEPENDENCY_SECTIONS.includes(path[0]) && document.uri.scheme === 'file';
    if (inDependencies) {
      const remote = await this.dependencyString(document, position, path, prefix);
      if (remote) {
        return remote;
      }
    }
    if (path.length > 0 && !keysOf(path) && document.uri.scheme === 'file' && !openInlineTable(prefix)) {
      // a key of a table a schema describes, whose values come from the package's code (`class`, `factory`, `expose.*`)
      const described = await describedValueItems(document, position, path, prefix);
      if (described) {
        return described;
      }
    }
    const items = this.local(document, position, prefix);
    if (inDependencies && path.length === 1 && /^\s*[A-Za-z0-9_-]*$/.test(prefix)) {
      items.push(...await this.indexNames(document, path));
    }
    return items;
  }

  /**
   * In the string of a dependency: its versions from the index (`name = "…"`, `version =
   * "…"`), or the tags and branches of its repository (`tag = "…"`, `branch = "…"`).
   */
  private async dependencyString(document: vscode.TextDocument, position: vscode.Position, path: string[],
    prefix: string): Promise<vscode.CompletionItem[] | undefined> {
    const m = /([A-Za-z0-9_-]+)\s*=\s*"([^"]*)$/.exec(prefix);
    if (!m) {
      return undefined;
    }
    const [, key, typed] = m;
    const inline = /^\s*([A-Za-z0-9_-]+)\s*=\s*\{/.exec(prefix)?.[1];
    const dep = path.length === 2 ? path[1] : inline ?? (path.length === 1 ? key : undefined);
    if (!dep) {
      return undefined;
    }
    const cwd = nodePath.dirname(document.uri.fsPath);
    if (key === dep || key === 'version') {
      const versions = await indexVersions(dep, cwd);
      return stringItems(versions, typed, position, vscode.CompletionItemKind.Constant, 'latest');
    }
    if (key === 'tag' || key === 'branch') {
      const url = this.gitOf(document, position, path, dep);
      if (!url) {
        return [];
      }
      const refs = await gitRefs(url);
      return key === 'tag'
        ? stringItems(refs.tags, typed, position, vscode.CompletionItemKind.Constant, 'highest version')
        : stringItems(refs.branches, typed, position, vscode.CompletionItemKind.Reference);
    }
    return undefined;
  }

  /** The `git` URL of the dependency: on its line, else in its `[dependencies.<dep>]` table. */
  private gitOf(document: vscode.TextDocument, position: vscode.Position, path: string[], dep: string): string | undefined {
    const onLine = /\bgit\s*=\s*"([^"]+)"/.exec(document.lineAt(position.line).text)?.[1];
    if (onLine || path.length !== 2) {
      return onLine;
    }
    const section = parseToml(document.getText()).root.entries.get(path[0])?.value;
    const table = section?.kind === 'table' ? section.entries.get(dep)?.value : undefined;
    const git = table?.kind === 'table' ? table.entries.get('git')?.value : undefined;
    return git?.kind === 'string' ? git.value : undefined;
  }

  /** At the start of a line of `[dependencies]`: the packages of the index not there yet. */
  private async indexNames(document: vscode.TextDocument, path: string[]): Promise<vscode.CompletionItem[]> {
    const present = this.presentKeys(document, path);
    const packages = await indexPackages(nodePath.dirname(document.uri.fsPath));
    return packages.filter(p => !present.includes(p.name)).map(p => {
      const item = new vscode.CompletionItem(p.name, vscode.CompletionItemKind.Module);
      item.insertText = new vscode.SnippetString(`${p.name} = "\${1:${p.latest}}"`);
      item.detail = `${p.latest} · package index`;
      item.documentation = markdown(`\`${p.name}\` from the package index: ${p.versions} version${p.versions === 1 ? '' : 's'}, the latest ${p.latest}.`);
      item.sortText = `5${p.name}`;
      return item;
    });
  }

  private local(document: vscode.TextDocument, position: vscode.Position, prefix: string): vscode.CompletionItem[] {
    const header = /^\s*\[\[?([^\]]*)$/.exec(prefix);
    if (header) {
      return this.headers(document, position, header[1]);
    }
    const path = sectionAt(document, position.line);
    const inline = openInlineTable(prefix);
    if (inline) {
      if (inline.atKey && path.length === 1 && DEPENDENCY_SECTIONS.includes(path[0])) {
        return this.keys(DEPENDENCY_KEYS, inline.keys, `${path[0]}`, false);
      }
      return [];
    }
    const assignment = /^\s*([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(prefix);
    if (assignment) {
      return this.values(path, assignment[1], assignment[2], document);
    }
    if (/^\s*[A-Za-z0-9_-]*$/.test(prefix)) {
      const owner = keysOf(path);
      const present = this.presentKeys(document, path);
      const items = owner ? this.keys(owner.keys, present, owner.section, true) : describedKeyItems('manifest', document, path, present);
      return [...items, ...this.sections(document, position, prefix)];
    }
    return [];
  }

  private presentKeys(document: vscode.TextDocument, path: string[]): string[] {
    let table: TomlTable | undefined = parseToml(document.getText()).root;
    for (const key of path) {
      const value: unknown = table?.entries.get(key)?.value;
      table = (value as TomlTable | undefined)?.kind === 'table' ? value as TomlTable : undefined;
    }
    return table ? [...table.entries.keys()] : [];
  }

  private keys(keys: KeySpec[], present: string[], section: string, lineStart: boolean): vscode.CompletionItem[] {
    // A build step is written as its own `[[build.before]]` table, not as a key.
    return keys.filter(k => !present.includes(k.name) && k.kind !== 'steps').map((k, i) => {
      const item = new vscode.CompletionItem(k.name, vscode.CompletionItemKind.Property);
      item.insertText = new vscode.SnippetString(`${k.name} = ${k.insert ?? '$1'}`);
      item.documentation = markdown(keyDoc(section, k));
      item.detail = k.required ? 'required' : k.reserved ? 'reserved' : undefined;
      item.sortText = `${k.required ? 0 : 1}${String(i).padStart(2, '0')}`;
      if (!lineStart) {
        item.sortText = String(i).padStart(2, '0');
      }
      return item;
    });
  }

  /** Whole sections, at the start of a line: `[package]` with its usual keys. */
  private sections(document: vscode.TextDocument, position: vscode.Position, prefix: string): vscode.CompletionItem[] {
    const present = parseToml(document.getText()).root.entries;
    const range = new vscode.Range(position.line, position.character - prefix.trimStart().length, position.line, position.character);
    const steps = STEP_HEADERS.map(h => {
      const item = new vscode.CompletionItem(`[[build.${h.when}]]`, vscode.CompletionItemKind.Module);
      item.insertText = new vscode.SnippetString(h.snippet);
      item.filterText = `build.${h.when}`;
      item.range = range;
      item.documentation = markdown(h.doc);
      item.sortText = `9build.${h.when}`;
      return item;
    });
    return [...SECTIONS.filter(s => s.entries === 'profile' || !present.has(s.name)).map(s => {
      const item = new vscode.CompletionItem(`[${s.name}]`, vscode.CompletionItemKind.Module);
      item.insertText = new vscode.SnippetString(s.snippet);
      item.filterText = s.name;
      item.range = range;
      item.documentation = markdown(s.doc);
      item.sortText = `9${s.name}`;
      return item;
    }), ...steps];
  }

  /** Inside `[` … : the section names, `profile.debug` and `profile.release` included. */
  private headers(document: vscode.TextDocument, position: vscode.Position, typed: string): vscode.CompletionItem[] {
    const closed = document.lineAt(position.line).text.slice(position.character).trimStart().startsWith(']');
    const range = new vscode.Range(position.line, position.character - typed.length, position.line, position.character);
    const names = [
      ...SECTIONS.filter(s => s.entries !== 'profile').map(s => ({ name: s.name, doc: s.doc })),
      ...Object.entries(BUILT_IN_PROFILES).map(([p, d]) => ({ name: `profile.${p}`, doc: `The \`${p}\` profile. Built in: ${d}` })),
    ];
    return names.map(({ name, doc }) => {
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Module);
      item.insertText = closed ? name : `${name}]`;
      item.range = range;
      item.documentation = markdown(doc);
      return item;
    });
  }

  /** After `key = `: the values the key takes. */
  private values(path: string[], key: string, typed: string, document: vscode.TextDocument): vscode.CompletionItem[] {
    const owner = keysOf(path);
    const spec = owner ? keySpec(owner.keys, key) : undefined;
    if (!spec) {
      return [];
    }
    const quoted = (v: string) => typed.trimEnd().endsWith('"') ? v : `"${v}"`;
    if (spec.kind === 'boolean') {
      return ['true', 'false'].map(v => new vscode.CompletionItem(v, vscode.CompletionItemKind.Value));
    }
    if (spec.kind === 'integer' && spec.min !== undefined && spec.max !== undefined) {
      const items: vscode.CompletionItem[] = [];
      for (let v = spec.min; v <= spec.max; v++) {
        items.push(new vscode.CompletionItem(String(v), vscode.CompletionItemKind.Value));
      }
      return items;
    }
    if (spec.kind === 'policy-files' || spec.kind === 'policy-names') {
      const found = spec.kind === 'policy-files'
        ? policyFiles(nodePath.dirname(document.uri.fsPath))
        : policyProfiles();
      return found.map(v => {
        const item = new vscode.CompletionItem(`"${v}"`, vscode.CompletionItemKind.File);
        item.insertText = !typed.includes('[') ? `["${v}"]` : quoted(v);
        item.filterText = v;
        return item;
      });
    }
    if (spec.values) {
      const inArray = spec.kind === 'strings';
      return spec.values.map(v => {
        const item = new vscode.CompletionItem(`"${v}"`, vscode.CompletionItemKind.EnumMember);
        item.insertText = inArray && !typed.includes('[') ? `["${v}"]` : quoted(v);
        item.filterText = v;
        return item;
      });
    }
    return [];
  }
}

/** The `.policy.toml` files of a package, relative to it: its build output and VCS left out. */
function policyFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string, rel: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < 4 && !e.name.startsWith('.') && e.name !== 'target' && e.name !== 'node_modules') {
          walk(nodePath.join(dir, e.name), name, depth + 1);
        }
      } else if (e.name.endsWith('.policy.toml')) {
        found.push(name);
      }
    }
  };
  walk(root, '', 0);
  return found.sort();
}

/** The policies shipped with the standard library: `$KOLOQ_STD_LIB/policy/<name>.policy.toml`. */
function policyProfiles(): string[] {
  const std = resolveToolchain().stdLibDir;
  try {
    return std ? fs.readdirSync(nodePath.join(std, 'policy')).filter(f => f.endsWith('.policy.toml')).map(f => f.slice(0, -'.policy.toml'.length)).sort() : [];
  } catch {
    return [];
  }
}

// --- hover ---------------------------------------------------------------------

class ManifestHover implements vscode.HoverProvider {
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const described = describedHover('manifest', document, position, sectionAt(document, position.line));
    if (described) {
      return described;
    }
    const range = document.getWordRangeAtPosition(position, /[A-Za-z0-9_-]+/);
    if (!range) {
      return undefined;
    }
    const word = document.getText(range);
    const line = document.lineAt(position.line).text;
    const header = /^\s*\[\[?([^\]]*)\]/.exec(line);
    if (header) {
      return this.headerHover(splitKeyPath(header[1]), range);
    }
    const before = line.slice(0, range.start.character);
    const after = line.slice(range.end.character);
    if (!/^\s*=/.test(after)) {
      return undefined;
    }
    const path = sectionAt(document, position.line);
    if (openInlineTable(before)) {
      const spec = keySpec(DEPENDENCY_KEYS, word);
      return spec ? new vscode.Hover(markdown(keyDoc(path.join('.'), spec)), range) : undefined;
    }
    if (path.length === 1 && DEPENDENCY_SECTIONS.includes(path[0])) {
      return new vscode.Hover(markdown(this.dependencySummary(path[0], word, after)), range);
    }
    const owner = keysOf(path);
    const spec = owner ? keySpec(owner.keys, word) : undefined;
    return spec && owner ? new vscode.Hover(markdown(keyDoc(owner.section, spec)), range) : undefined;
  }

  private headerHover(path: string[], range: vscode.Range): vscode.Hover | undefined {
    const spec = sectionSpec(path[0]);
    if (!spec) {
      return undefined;
    }
    let text = `**\`[${path[0]}]\`**\n\n${spec.doc}`;
    if (path[0] === 'profile' && path.length === 2) {
      const builtIn = BUILT_IN_PROFILES[path[1]];
      text = `**\`[profile.${path[1]}]\`**\n\n${builtIn ? `Built in: ${builtIn} Declared, it takes both keys.` : 'A profile of its own, selected by `--profile ' + path[1] + '`.'}`;
    }
    return new vscode.Hover(markdown(text), range);
  }

  private dependencySummary(section: string, name: string, after: string): string {
    const value = after.replace(/^\s*=\s*/, '').trim();
    const kind = /\bgit\s*=/.test(value) ? 'a git repository'
      : /\bpath\s*=/.test(value) ? 'a local directory'
      : 'the package index';
    const what = section === 'patch' ? 'Patch' : section === 'test-dependencies' ? 'Test dependency' : 'Dependency';
    return `**${what} \`${name}\`**, from ${kind}.\n\n\`koloq why ${name}\` shows what needs it; \`koloq tree\` the whole graph.`;
  }
}
