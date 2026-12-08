// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { parseToml, Span, TomlTable, TomlValue } from '../manifest/toml';

/**
 * `tests/cases.toml` (spec koloq chapter 8; test cases specification): its checks as you
 * type, completion and hover. A file in a `programs/` directory is one of the
 * toolchain's own suites, whose format also takes `[build]`, `build`, `kqc_flags` and
 * programs in assembly; any other is a package's, as `koloq test` reads it.
 */

/** The language of `cases.toml`. */
export const CASES_LANGUAGE = 'koloq-cases';

export interface CaseKey {
  name: string;
  doc: string;
  insert: string;
  /** The toolchain's suites only (`programs/cases.toml`). */
  suiteOnly?: boolean;
  required?: boolean;
  /** Written as its own table (`[case.expect]`), not completed as a key. */
  table?: boolean;
}

const EXPECT_DOC_TEXT = 'What the case expects, as `[case.expect]`. Without `code`, the status 0 (in a package).';

export const CASE_KEYS: CaseKey[] = [
  { name: 'id', required: true, doc: "The case's name, unique in the file: what `koloq test <filter>` matches and the report names.", insert: '"$1"' },
  { name: 'program', doc: 'The test program run, by its name (`net/client` for `tests/net/client.kq`). Default: the `id`.', insert: '"$1"' },
  { name: 'programs', doc: 'Several programs with the same settings: one case each, named `<id>/<program>`. Instead of `program`.', insert: '["$1"]' },
  { name: 'vm_args', doc: 'Options of the virtual machine, before the program (`["--heap-size", "8M"]`).', insert: '["$1"]' },
  { name: 'args', doc: "The program's arguments. `{run}`, `{bin}`, `{suite}`: the run directory, its `bin/`, the tests directory.", insert: '["$1"]' },
  { name: 'env', doc: 'Variables set for the run.', insert: '{ ${1:NAME} = "$2" }' },
  { name: 'env_unset', doc: 'Variables removed for the run, before `env` is applied.', insert: '["$1"]' },
  { name: 'files', doc: 'Files placed in the run directory before the run: `{ "<destination>" = "<source>" }`, the source relative to the tests directory. A destination under `bin/` puts the program in `bin/` too.', insert: '{ "$1" = "fixtures/$2" }' },
  { name: 'cwd', doc: "The directory the program runs in, relative to the run directory. Default: the package's directory.", insert: '"$1"' },
  { name: 'timeout', doc: 'Seconds the run may take. Default: `koloq test --timeout`, else 60.', insert: '${1:10}' },
  { name: 'expect', table: true, doc: EXPECT_DOC_TEXT, insert: '{ $1 }' },
  { name: 'build', suiteOnly: true, doc: 'Libraries built before the program: `[{ lib, kind, flags }]` (the toolchain\'s suites; in a package, the package graph builds them).', insert: '[{ lib = "$1", kind = "${2|kql,nxd|}" }]' },
  { name: 'kqc_flags', suiteOnly: true, doc: "Options added to the program's build (the toolchain's suites; in a package, the profile chooses them).", insert: '["$1"]' },
];

export const EXPECT_KEYS: CaseKey[] = [
  { name: 'code', doc: 'The exit status, or `"nonzero"`. Default `0` in a package.', insert: '${1:0}' },
  { name: 'stdout', doc: 'A file (relative to the tests directory) the standard output must equal.', insert: '"${1:references/}"' },
  { name: 'stdout_text', doc: 'The text the standard output must equal. Neither this nor `stdout`: the program\'s reference, when it has one.', insert: '"$1\\n"' },
  { name: 'stdout_contains', doc: 'Fragments the standard output must hold.', insert: '["$1"]' },
  { name: 'stdout_lacks', doc: 'Fragments the standard output must not hold.', insert: '["$1"]' },
  { name: 'stdout_prefix', doc: 'Only the lines starting with one of these are compared with `stdout` / `stdout_text`.', insert: '["$1"]' },
  { name: 'line_count', doc: 'Lines that must be exactly a text, counted: `[{ line = "ready", count = 2 }, { line = "retry", at_least = 1 }]`.', insert: '[{ line = "$1", count = ${2:1} }]' },
  { name: 'stderr_text', doc: 'The error output, exactly (both trimmed).', insert: '"$1"' },
  { name: 'stderr_contains', doc: 'Fragments the error output must hold; with `compile = "fail"`, the compiler\'s message.', insert: '["$1"]' },
  { name: 'stderr_lacks', doc: 'Fragments the error output must not hold.', insert: '["$1"]' },
  { name: 'files', doc: 'Files the run must leave, byte for byte: `{ "<produced>" = "<expected>" }`, relative to the run directory and to the tests directory.', insert: '{ "$1" = "fixtures/$2" }' },
  { name: 'compile', doc: '`"fail"`: the program must not compile; nothing runs.', insert: '"fail"' },
];

const CASE_DOC = 'A test case: a test program run in a way of its own, and, in `[case.expect]`, what it must produce (spec koloq chapter 8).';
const EXPECT_DOC = EXPECT_DOC_TEXT;

export interface CasesProblem {
  message: string;
  span: Span;
  severity: 'error' | 'warning';
}

/** Where a `cases.toml` is: in a package's tests directory, or a toolchain suite's `programs/`. */
export interface CasesContext {
  /** The directory holding the file (the programs). */
  dir: string;
  /** A toolchain suite (`programs/`): its own keys allowed, files relative to its parent. */
  suite: boolean;
}

export function casesContext(file: string): CasesContext {
  const dir = path.dirname(file);
  return { dir, suite: path.basename(dir) === 'programs' };
}

const quoted = (keys: CaseKey[], suite: boolean) =>
  keys.filter(k => suite || !k.suiteOnly).map(k => `'${k.name}'`).join(', ');

/** The checks of `text`, read as koloq reads it (spec koloq 8.7). `context` adds those that look at files. */
export function validateCases(text: string, context?: CasesContext): CasesProblem[] {
  const problems: CasesProblem[] = [];
  const error = (message: string, span: Span) => problems.push({ message, span, severity: 'error' });
  const doc = parseToml(text);
  for (const e of doc.errors) {
    error(e.message, e.span);
  }
  const suite = context?.suite ?? false;
  const suiteDir = context ? (suite ? path.dirname(context.dir) : context.dir) : undefined;
  const exists = (rel: string) => !suiteDir || fs.existsSync(path.join(suiteDir, rel));
  const isProgram = (p: string) => !context
    || fs.existsSync(path.join(context.dir, `${p}.kq`)) || (suite && fs.existsSync(path.join(context.dir, p)));
  for (const [key, entry] of doc.root.entries) {
    if (key === 'build' && !suite) {
      error('[build] does not apply in a package: the package graph builds the libraries', entry.keySpan);
    } else if (key !== 'case' && !(key === 'build' && suite)) {
      error(`unknown key '${key}' (expected 'case')`, entry.keySpan);
    }
  }
  const cases = doc.root.entries.get('case')?.value;
  if (!cases) {
    return problems;
  }
  if (cases.kind !== 'array') {
    error('case must be an array of tables: [[case]]', doc.root.entries.get('case')!.keySpan);
    return problems;
  }
  const seen = new Set<string>();
  cases.items.forEach((t, i) => {
    const n = `[[case]] #${i + 1}`;
    if (t.kind !== 'table') {
      error(`${n} must be a table`, t.span);
      return;
    }
    for (const [key, entry] of t.entries) {
      const spec = CASE_KEYS.find(k => k.name === key);
      if (spec?.suiteOnly && !suite) {
        error(key === 'build'
          ? `${n}: 'build' does not apply in a package: the package graph builds the libraries`
          : `${n}: 'kqc_flags' does not apply in a package: the profile chooses the compiler's options`, entry.keySpan);
      } else if (!spec) {
        error(`${n}: unknown key '${key}' (expected ${quoted(CASE_KEYS, suite)})`, entry.keySpan);
      }
    }
    const id = str(t.entries.get('id')?.value);
    if (!id) {
      error(`${n}: id is required: the case's name`, t.span);
      return;
    }
    const programsValue = t.entries.get('programs')?.value;
    const listed = programsValue?.kind === 'array' ? programsValue.items.map(str).filter((p): p is string => !!p) : undefined;
    const programs = listed ?? [str(t.entries.get('program')?.value) ?? id];
    const programSpan = (t.entries.get('programs') ?? t.entries.get('program') ?? t.entries.get('id'))!.keySpan;
    for (const p of programs) {
      if (p.endsWith('.kqa') && !suite) {
        error(`${n}: '${p}': a program in assembly does not apply in a package`, programSpan);
      } else if (!isProgram(p)) {
        error(suite ? `${n}: no program '${p}' (${p}.kq)` : `${n}: no test program '${p}' (tests/${p}.kq)`, programSpan);
      }
    }
    for (const name of listed ? listed.map(p => `${id}/${p}`) : [id]) {
      if (seen.has(name)) {
        error(`${n}: the case '${name}' is given twice`, t.entries.get('id')!.keySpan);
      }
      seen.add(name);
      // Another test of that name: a test program run on its own (spec koloq 8.3).
      const program = listed ? undefined : programs[0];
      const runsItself = program === name && context !== undefined && !fs.existsSync(path.join(context.dir, 'references', `${name}.ref`));
      if (!suite && context && fs.existsSync(path.join(context.dir, `${name}.kq`)) && !runsItself) {
        error(`${n}: '${name}' is the name of a test program`, t.entries.get('id')!.keySpan);
      }
    }
    const timeout = t.entries.get('timeout');
    if (timeout && timeout.value.kind !== 'integer') {
      error(`${n}: timeout must be a number of seconds`, timeout.keySpan);
    }
    filesOf(t, 'files', n, exists, error);
    const expect = t.entries.get('expect');
    if (!expect) {
      return;
    }
    if (expect.value.kind !== 'table') {
      error(`${n}: expect must be a table`, expect.keySpan);
      return;
    }
    const x = expect.value;
    for (const [key, entry] of x.entries) {
      if (!EXPECT_KEYS.some(k => k.name === key)) {
        error(`${n}: unknown key 'expect.${key}' (expected ${quoted(EXPECT_KEYS, suite)})`, entry.keySpan);
      }
    }
    const compile = x.entries.get('compile');
    if (compile && str(compile.value) !== 'fail') {
      error(`${n}: compile must be "fail"`, compile.keySpan);
    }
    const code = x.entries.get('code');
    if (code && code.value.kind !== 'integer' && str(code.value) !== 'nonzero') {
      error(`${n}: code must be an exit status or "nonzero"`, code.keySpan);
    }
    const stdout = x.entries.get('stdout');
    const stdoutFile = str(stdout?.value);
    if (stdout && stdoutFile && !exists(stdoutFile)) {
      error(`${n}: no file '${stdoutFile}' in the tests directory`, stdout.keySpan);
    }
    filesOf(x, 'files', n, exists, error);
  });
  return problems;
}

function str(v: TomlValue | undefined): string | undefined {
  return v?.kind === 'string' ? v.value : undefined;
}

function filesOf(t: TomlTable, key: string, n: string, exists: (rel: string) => boolean,
  error: (message: string, span: Span) => void): void {
  const entry = t.entries.get(key);
  if (!entry) {
    return;
  }
  if (entry.value.kind !== 'table') {
    error(`${n}: ${key} must be a table of file names`, entry.keySpan);
    return;
  }
  for (const f of entry.value.entries.values()) {
    const source = str(f.value);
    if (source && !exists(source)) {
      error(`${n}: no file '${source}' in the tests directory`, entry.keySpan);
    }
  }
}

// --- the editor ----------------------------------------------------------------

/** The table a line is in: `case`, `expect` (`[case.expect]`), or `` at the top. */
function tableAt(document: vscode.TextDocument, line: number): 'case' | 'expect' | '' {
  for (let i = line; i >= 0; i--) {
    const m = /^\s*\[\[?\s*([^\]]*?)\s*\]/.exec(document.lineAt(i).text);
    if (m) {
      return m[1] === 'case' ? 'case' : m[1] === 'case.expect' ? 'expect' : '';
    }
  }
  return '';
}

/** The test programs of `dir`, by name (`net/client`), as `koloq test` finds them. */
export function programNames(dir: string, prefix = ''): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const data = prefix === '' && (e.name === 'references' || e.name === 'fixtures');
      if (!e.name.startsWith('.') && !data && !fs.existsSync(path.join(p, 'koloq.toml'))) {
        out.push(...programNames(p, `${prefix}${e.name}/`));
      }
    } else if (e.name.endsWith('.kq')) {
      out.push(prefix + e.name.slice(0, -3));
    }
  }
  return out.sort();
}

const md = (text: string) => new vscode.MarkdownString(text);

class CasesCompletion implements vscode.CompletionItemProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    const prefix = document.lineAt(position.line).text.slice(0, position.character);
    const context = casesContext(document.uri.fsPath);
    if (/^\s*\[\[?[^\]]*$/.test(prefix)) {
      const typed = /\[\[?([^\]]*)$/.exec(prefix)![0];
      const range = new vscode.Range(position.line, position.character - typed.length, position.line, position.character);
      return [
        this.header('[[case]]', '[[case]]\nid = "$1"\nprogram = "$2"\n$0', CASE_DOC, range),
        this.header('[case.expect]', '[case.expect]\n$0', EXPECT_DOC, range),
      ];
    }
    const value = /^\s*([A-Za-z_]+)\s*=\s*"?([^"]*)$/.exec(prefix);
    if (value) {
      return this.values(tableAt(document, position.line), value[1], prefix, context);
    }
    if (!/^\s*[A-Za-z_]*$/.test(prefix)) {
      return [];
    }
    const table = tableAt(document, position.line);
    const keys = table === 'case' ? CASE_KEYS : table === 'expect' ? EXPECT_KEYS : [];
    const present = this.presentKeys(document, position.line);
    const items = keys.filter(k => (context.suite || !k.suiteOnly) && !k.table && !present.includes(k.name)).map((k, i) => {
      const item = new vscode.CompletionItem(k.name, vscode.CompletionItemKind.Property);
      item.insertText = new vscode.SnippetString(`${k.name} = ${k.insert}`);
      item.documentation = md(k.doc);
      item.detail = k.required ? 'required' : undefined;
      item.sortText = `${k.required ? 0 : 1}${String(i).padStart(2, '0')}`;
      return item;
    });
    const start = new vscode.Range(position.line, position.character - prefix.trimStart().length, position.line, position.character);
    items.push(this.header('[[case]]', '[[case]]\nid = "$1"\nprogram = "$2"\n$0', CASE_DOC, start));
    if (table === 'case') {
      items.push(this.header('[case.expect]', '[case.expect]\n$0', EXPECT_DOC, start));
    }
    return items;
  }

  private header(label: string, snippet: string, doc: string, range: vscode.Range): vscode.CompletionItem {
    const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Module);
    item.insertText = new vscode.SnippetString(snippet);
    item.filterText = label;
    item.range = range;
    item.documentation = md(doc);
    item.sortText = `9${label}`;
    return item;
  }

  /** The keys already written in the table of `line`. */
  private presentKeys(document: vscode.TextDocument, line: number): string[] {
    const keys: string[] = [];
    for (let i = line - 1; i >= 0; i--) {
      const text = document.lineAt(i).text;
      if (/^\s*\[/.test(text)) {
        break;
      }
      const m = /^\s*([A-Za-z_]+)\s*=/.exec(text);
      if (m) {
        keys.push(m[1]);
      }
    }
    return keys;
  }

  private values(table: string, key: string, prefix: string, context: CasesContext): vscode.CompletionItem[] {
    const inString = /"[^"]*$/.test(prefix);
    const value = (v: string, kind: vscode.CompletionItemKind) => {
      const item = new vscode.CompletionItem(v, kind);
      item.insertText = inString ? v : `"${v}"`;
      return item;
    };
    if (table === 'case' && (key === 'program' || key === 'programs')) {
      return programNames(context.dir).map(p => value(p, vscode.CompletionItemKind.File));
    }
    if (table === 'expect' && key === 'compile') {
      return [value('fail', vscode.CompletionItemKind.EnumMember)];
    }
    if (table === 'expect' && key === 'code' && !inString) {
      return [new vscode.CompletionItem('0', vscode.CompletionItemKind.Value), value('nonzero', vscode.CompletionItemKind.EnumMember)];
    }
    return [];
  }
}

class CasesHover implements vscode.HoverProvider {
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const range = document.getWordRangeAtPosition(position, /[A-Za-z_.]+/);
    if (!range) {
      return undefined;
    }
    const word = document.getText(range);
    const line = document.lineAt(position.line).text;
    if (/^\s*\[\[\s*case\s*\]\]/.test(line) && word === 'case') {
      return new vscode.Hover(md(`**\`[[case]]\`**\n\n${CASE_DOC}`), range);
    }
    if (/^\s*\[\s*case\.expect\s*\]/.test(line)) {
      return new vscode.Hover(md(`**\`[case.expect]\`**\n\n${EXPECT_DOC}`), range);
    }
    if (!/^\s*=/.test(line.slice(range.end.character))) {
      return undefined;
    }
    const table = tableAt(document, position.line);
    const spec = (table === 'case' ? CASE_KEYS : table === 'expect' ? EXPECT_KEYS : []).find(k => k.name === word);
    return spec ? new vscode.Hover(md(`**\`${spec.name}\`** in \`[${table === 'case' ? '[case]' : 'case.expect'}]\`\n\n${spec.doc}`), range) : undefined;
  }
}

/** Checks, completion and hover for `cases.toml`. */
export function registerCasesSupport(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('cases.toml');
  const timers = new Map<string, NodeJS.Timeout>();
  const refresh = (document: vscode.TextDocument, delay: number) => {
    if (document.languageId !== CASES_LANGUAGE) {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      const where = document.uri.scheme === 'file' ? casesContext(document.uri.fsPath) : undefined;
      diagnostics.set(document.uri, validateCases(document.getText(), where).map(p => {
        let range = new vscode.Range(document.positionAt(p.span[0]), document.positionAt(p.span[1]));
        if (range.isEmpty) {
          range = document.lineAt(range.start.line).range;
        }
        const d = new vscode.Diagnostic(range, p.message,
          p.severity === 'error' ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
        d.source = 'cases.toml';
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
    vscode.languages.registerCompletionItemProvider(CASES_LANGUAGE, new CasesCompletion(), '[', '"', ' '),
    vscode.languages.registerHoverProvider(CASES_LANGUAGE, new CasesHover()),
  );
}
