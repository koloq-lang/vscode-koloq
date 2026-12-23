// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveToolchain } from '../build/resolver';
import { checkFile, importsOf, manifestOf, shippedSchemas, sourceDirOf } from '../manifest/extschema';
import { describedHover, describedKeyItems } from '../manifest/extschemaEditor';
import { parseToml, TomlTable } from '../manifest/toml';
import {
  checkDescriptor, checkRuntimeToml, descriptorClass, DESCRIPTOR_KEYS, KeySpec, LONGEST, parseRuntimeFile, poolNames, RUNTIME_KEYS,
  RuntimeProblem,
} from './format';

/**
 * The actor runtime's files in the editor: a descriptor (`koloq-actor`,
 * `*.actor`) and `runtime.toml` (`koloq-runtime`) — their checks as you type, completion and
 * hover of their keys, a descriptor's class to its `actor class`; *Create Actor Descriptor*
 * on an `actor class` of a `.kq`. The format is `doc/tools/spec/runtime-config.md`; where
 * they are, koloq 2.10 rule 3 and 7.3.
 */
export const ACTOR_LANGUAGE = 'koloq-actor';
export const RUNTIME_LANGUAGE = 'koloq-runtime';

/** The package of `file` and its directories: its sources, its runtime files (`[build] source-dir`, `[runtime] dir`). */
export interface RuntimePackage {
  root: string;
  /** `[package].name`, else the directory's name */
  name: string;
  sourceDir: string;
  /** `""` when the package declares none (`[runtime] dir = ""`) */
  runtimeDir: string;
}

/** The package `file` is in: the nearest `koloq.toml` above it. */
export function packageOf(file: string): RuntimePackage | undefined {
  let dir = path.dirname(file);
  for (;;) {
    const manifest = path.join(dir, 'koloq.toml');
    if (fs.existsSync(manifest)) {
      const root = parseToml(fs.readFileSync(manifest, 'utf8')).root;
      const text = (table: string, key: string, fallback: string) => {
        const t = root.entries.get(table)?.value;
        const v = t && t.kind === 'table' ? (t as TomlTable).entries.get(key)?.value : undefined;
        return v && v.kind === 'string' ? v.value : fallback;
      };
      const runtime = text('runtime', 'dir', 'runtime');
      return { root: dir, name: text('package', 'name', path.basename(dir)), sourceDir: path.join(dir, text('build', 'source-dir', 'src')), runtimeDir: runtime ? path.join(dir, runtime) : '' };
    }
    const up = path.dirname(dir);
    if (up === dir) {
      return undefined;
    }
    dir = up;
  }
}

/** An `actor class` of a package's sources: its name as a descriptor writes it (`workers.Listener` in module `workers`). */
export interface ActorClass {
  name: string;
  file: string;
  line: number;
  column: number;
  /** The piece carries the class's header (`export`, `extends`): the class itself, not one of its pieces (spec 8.12). */
  header: boolean;
}

function kqFiles(dir: string): string[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap(e => e.name.startsWith('.') ? []
    : e.isDirectory() ? (fs.existsSync(path.join(dir, e.name, 'koloq.toml')) ? [] : kqFiles(path.join(dir, e.name)))
      : e.name.endsWith('.kq') ? [path.join(dir, e.name)] : []);
}

/** The module a `.kq` declares, "" for a program's file. */
function moduleOf(text: string): string {
  return /^\s*module\s+([A-Za-z_][\w.]*)/m.exec(text)?.[1] ?? '';
}

/**
 * The actor classes the text of a `.kq` declares: `actor class`, and each piece written `partial actor class`
 * (spec 8.12) -- one class may come several times, its header piece marked.
 */
export function actorClassesIn(text: string, file: string): ActorClass[] {
  const module = moduleOf(text);
  const out: ActorClass[] = [];
  text.split(/\r?\n/).forEach((line, i) => {
    const m = /^(\s*(export\s+(?:required\s+)?)?(partial\s+)?actor\s+class\s+)([A-Za-z_]\w*)/.exec(line);
    if (m) {
      const header = !m[3] || !!m[2] || /^\s*(?:<[^{]*>)?\s*extends\b/.test(line.slice(m[0].length));
      out.push({ name: module ? `${module}.${m[4]}` : m[4], file, line: i, column: m[1].length, header });
    }
  });
  return out;
}

/** Each class once, at the piece that carries its header when there is one, else at its first piece. */
export function distinctActorClasses(classes: ActorClass[]): ActorClass[] {
  const byName = new Map<string, ActorClass>();
  for (const c of classes) {
    const kept = byName.get(c.name);
    if (!kept || (c.header && !kept.header)) {
      byName.set(c.name, c);
    }
  }
  return classes.filter(c => byName.get(c.name) === c);
}

/** The actor classes of a package's sources, each once. */
export function actorClasses(pkg: RuntimePackage): ActorClass[] {
  return distinctActorClasses(kqFiles(pkg.sourceDir).flatMap(f => actorClassesIn(fs.readFileSync(f, 'utf8'), f)));
}

/** The text of `file`: the open document's, else the file's. */
function textOf(file: string): string {
  const open = vscode.workspace.textDocuments.find(d => d.uri.fsPath === file);
  if (open) {
    return open.getText();
  }
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** The descriptors beside `file` (its runtime directory), but itself. */
function siblings(file: string): string[] {
  try {
    return fs.readdirSync(path.dirname(file)).filter(n => n.endsWith('.actor') && !n.startsWith('.'))
      .map(n => path.join(path.dirname(file), n)).filter(f => f !== file);
  } catch {
    return [];
  }
}

/**
 * A descriptor checked against the configuration schemas of the standard library (koloq 2.19):
 * the base schema describes the tables the VM reads, an extension that applies to the package
 * adds or tightens; a table only another schema describes has no effect. The format's hints on an
 * unknown table or key give way to the schema's findings.
 */
function extensionTables(document: vscode.TextDocument, problems: RuntimeProblem[]): RuntimeProblem[] {
  const schemas = shippedSchemas(resolveToolchain().stdLibDir);
  if (schemas.length === 0) {
    return problems;
  }
  const owner = manifestOf(document.uri.fsPath);
  const imports = owner ? importsOf(owner.dir, sourceDirOf(owner.root)) : [];
  // the base schema describes the tables the VM reads: koloq checks them all, the VM's keys by the format's rules
  const known = schemas.some(s => s.isBase) ? [] : Object.keys(DESCRIPTOR_KEYS);
  // a descriptor lives in the runtime directory: the base schema applies to its package
  const { findings, handled, based } = checkFile('descriptor', parseToml(document.getText()).root, known, schemas, owner?.root, imports, owner?.dir, true, document.getText());
  const kept = problems.filter(p => ![...handled].some(t => p.message.startsWith(`[${t}] is not a section of a descriptor`))
    && !(based && / is not a key of a descriptor: ignored$/.test(p.message)));
  for (const f of findings) {
    const start = document.positionAt(f.span[0]);
    const end = document.positionAt(f.span[1]);
    kept.push({ line: start.line, start: start.character, end: end.line === start.line ? end.character : 1000, severity: f.error ? 'error' : 'warning', message: f.message, ...(f.code ? { code: f.code } : {}) });
  }
  return kept;
}

/** The problems of a document, the format's and the package's (its class, a class described twice). */
export function documentProblems(document: vscode.TextDocument): RuntimeProblem[] {
  const lines = parseRuntimeFile(document.getText());
  if (document.languageId === RUNTIME_LANGUAGE) {
    return checkRuntimeToml(lines);
  }
  const problems = extensionTables(document, checkDescriptor(lines));
  const described = descriptorClass(lines);
  if (described && described.name) {
    const at = { line: described.line, start: described.start, end: described.end };
    for (const other of siblings(document.uri.fsPath)) {
      if (descriptorClass(parseRuntimeFile(textOf(other)))?.name === described.name) {
        problems.push({ ...at, severity: 'error', message: `class '${described.name}' is declared twice: ${path.basename(document.uri.fsPath)} and ${path.basename(other)}` });
      }
    }
    const pkg = packageOf(document.uri.fsPath);
    if (pkg && !actorClasses(pkg).some(c => c.name === described.name)) {
      problems.push({ ...at, severity: 'warning', message: `no actor class '${described.name}' in ${pkg.name}'s sources: the descriptor applies to none of its actors` });
    }
  }
  return problems;
}

function keySpecs(languageId: string, section: string): KeySpec[] | undefined {
  if (languageId === ACTOR_LANGUAGE) {
    return DESCRIPTOR_KEYS[section];
  }
  return section === 'runtime' ? RUNTIME_KEYS.runtime : /^runtime\.pools\./.test(section) ? RUNTIME_KEYS.pool : undefined;
}

function keyDoc(spec: KeySpec): vscode.MarkdownString {
  const md = new vscode.MarkdownString(spec.doc);
  const value = spec.kind === 'integer' ? `an integer from ${spec.min ?? 0} to 2147483647`
    : spec.kind === 'choice' ? spec.choices!.map(c => `\`"${c}"\``).join(', ')
      : spec.kind === 'pool' ? 'a pool name: 1 to 64 letters, digits, `_` or `-`'
        : spec.kind === 'duration' ? `a duration in a string, as systemd.time(7) writes one (\`"30s"\`, \`"1min 30s"\`, \`"500ms"\`), from ${spec.min ? '1ms' : '0s'} to ${LONGEST}`
          : spec.kind === 'size' ? 'a size: a number of bytes, or a number with `K`, `M` or `G` (`"64M"`, `"3G"`)'
            : spec.kind === 'targets' ? 'a list on one line of actor classes (`"shop.LocalCache"`), services (`"cnx:shop.database"`) and external dependencies (`"ext:pgsql"`)' : 'a string';
  md.appendMarkdown(`\n\nValue: ${value}.${spec.default ? ` Default: \`${spec.default}\`.` : ''}${spec.required ? ' Required.' : ''}`);
  return md;
}

const SECTION_DOCS: Record<string, string> = {
  actor: 'The class described, its name, its pool, its `await` bound, its heap and stack (runtime-config 2.3).',
  supervision: 'How the actors of the class are supervised: which restart together, how many restarts in a window (language 11.7.4).',
  restart: 'When an actor restarts, and the delay before it (language 11.7.3).',
  mailbox: 'How many messages may wait in the mailbox of an actor of the class, and what a message meets when it is full (runtime-config 2.3).',
  stream: 'How many values a stream of a method of the class holds for its reader, and what a `yield` meets past them (runtime-config 2.3).',
  lifecycle: 'When the actor starts: at its first use (`"on-demand"`) or with the application (`"boot"`). Checked by `koloq build`; the VM does not read it.',
  relations: 'What the actor depends on, and when it is ready (koloq 7.3). Checked by `koloq build`: a target without a prefix must be an actor class of the application, and a cycle through any relation but `wants` is refused. The services (`cnx:`) and external dependencies (`ext:`) go to the `.kqp`\'s `[needs]`. The VM does not read it.',
  runtime: 'The whole program: how long an `await` waits (runtime-config 3.2).',
};

/** The pools a descriptor may name: those of the `runtime.toml` beside it, and `actors`. */
function knownPools(file: string): string[] {
  const toml = path.join(path.dirname(file), 'runtime.toml');
  return ['actors', ...poolNames(parseRuntimeFile(textOf(toml))).filter(p => p !== 'actors')];
}

class RuntimeFiles implements vscode.CompletionItemProvider, vscode.HoverProvider, vscode.DefinitionProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    const before = document.lineAt(position).text.substring(0, position.character);
    const lines = parseRuntimeFile(document.getText());
    const actor = document.languageId === ACTOR_LANGUAGE;
    if (/^\s*\[[\w.-]*$/.test(before)) {
      const names = actor ? Object.keys(DESCRIPTOR_KEYS) : ['runtime', 'runtime.pools.actors', 'runtime.pools.'];
      return names.map(n => {
        const item = new vscode.CompletionItem(n, vscode.CompletionItemKind.Module);
        item.documentation = new vscode.MarkdownString(SECTION_DOCS[n] ?? 'A worker pool: `[runtime.pools.<name>]`, its `threads`.');
        item.insertText = n.endsWith('.') ? new vscode.SnippetString(`${n}\${1:name}]`) : `${n}]`;
        item.range = document.getWordRangeAtPosition(position, /[\w.-]+/);
        return item;
      });
    }
    const section = [...lines].reverse().find(l => l.line < position.line && l.kind === 'section');
    const specs = section && section.kind === 'section' ? keySpecs(document.languageId, section.name) : undefined;
    if (!specs) {
      // a table a configuration schema describes: its keys not yet written
      if (actor && section && section.kind === 'section' && /^\s*[A-Za-z0-9_-]*$/.test(before)) {
        const present = lines.filter(l => l.kind === 'key' && l.section === section.name).map(l => (l as { key: string }).key);
        return describedKeyItems('descriptor', document, section.name.split('.'), present);
      }
      return [];
    }
    const target = /^\s*([A-Za-z0-9_-]+)\s*=\s*\[(?:\s*"[^"]*"\s*,)*\s*"([\w.:-]*)$/.exec(before);
    if (target && specs.find(s => s.key === target[1])?.kind === 'targets') {
      // an actor class of the package's sources, or the prefix of a service or an external dependency
      const pkg = packageOf(document.uri.fsPath);
      const names = [...(pkg ? actorClasses(pkg).map(c => c.name) : []), 'cnx:', 'ext:'];
      return names.map((n, i) => {
        const item = new vscode.CompletionItem(n, n.endsWith(':') ? vscode.CompletionItemKind.Keyword : vscode.CompletionItemKind.Class);
        item.sortText = String(i).padStart(3, '0');
        item.range = new vscode.Range(position.line, position.character - target[2].length, position.line, position.character);
        return item;
      });
    }
    const value = /^\s*([A-Za-z0-9_-]+)\s*=\s*"?[\w-]*$/.exec(before);
    if (value) {
      const spec = specs.find(s => s.key === value[1]);
      const choices = spec?.kind === 'choice' ? spec.choices! : spec?.kind === 'pool' ? knownPools(document.uri.fsPath) : [];
      return choices.map((c, i) => {
        const item = new vscode.CompletionItem(`"${c}"`, vscode.CompletionItemKind.EnumMember);
        item.sortText = String(i).padStart(2, '0');
        // what is typed of the value, from after `=` to the cursor
        item.range = new vscode.Range(position.line, before.length - before.replace(/^.*=\s*/, '').length, position.line, position.character);
        return item;
      });
    }
    if (!/^\s*[A-Za-z0-9_-]*$/.test(before)) {
      return [];
    }
    const set = new Set(lines.filter(l => l.kind === 'key' && section && l.section === (section as { name: string }).name).map(l => (l as { key: string }).key));
    // the keys an extension of the base schema adds to a table the VM reads, after the VM's
    const added = actor && section && section.kind === 'section'
      ? describedKeyItems('descriptor', document, section.name.split('.'), [...set, ...specs.map(s => s.key)]) : [];
    return [...specs.filter(s => !set.has(s.key)).map((s, i) => {
      const item = new vscode.CompletionItem(s.key, vscode.CompletionItemKind.Property);
      item.sortText = String(i).padStart(2, '0');  // the specification's order
      item.documentation = keyDoc(s);
      item.detail = s.default ? `default ${s.default}` : s.required ? 'required' : undefined;
      // an integer, a choice, a duration or a size: its default, else an example
      const shown = (s.default ?? '').replace(/^"([^"]*)".*$/, '$1');
      item.insertText = new vscode.SnippetString(s.kind === 'integer' ? `${s.key} = \${1:${/^\d+$/.test(s.default ?? '') ? s.default : s.example ?? s.min ?? 0}}`
        : s.kind === 'choice' ? `${s.key} = "\${1|${s.choices!.join(',')}|}"`
          : s.kind === 'duration' || s.kind === 'size' ? `${s.key} = "\${1:${s.default ? shown : s.example ?? ''}}"`
            : s.kind === 'targets' ? `${s.key} = ["\${1}"]` : `${s.key} = "\${1}"`);
      return item;
    }), ...added];
  }

  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const l = parseRuntimeFile(document.getText()).find(x => x.line === position.line);
    if (!l) {
      return undefined;
    }
    const tableName = l.kind === 'section' ? l.name : l.kind === 'key' ? l.section : '';
    if (document.languageId === ACTOR_LANGUAGE && tableName && !DESCRIPTOR_KEYS[tableName]) {
      return describedHover('descriptor', document, position, tableName.split('.'));
    }
    if (l.kind === 'section') {
      const doc = SECTION_DOCS[l.name] ?? (/^runtime\.pools\./.test(l.name) ? 'A worker pool: its `threads`, its `type` (runtime-config 3.2).' : undefined);
      return doc ? new vscode.Hover(new vscode.MarkdownString(doc)) : undefined;
    }
    if (l.kind !== 'key') {
      return undefined;
    }
    if (document.languageId === ACTOR_LANGUAGE && l.section === 'actor' && l.key === 'class' && position.character >= l.valueStart) {
      const pkg = packageOf(document.uri.fsPath);
      const found = pkg ? actorClasses(pkg).find(c => c.name === l.value) : undefined;
      return new vscode.Hover(new vscode.MarkdownString(found
        ? `\`actor class ${l.value}\` — ${path.relative(pkg!.root, found.file)}:${found.line + 1}`
        : `No actor class \`${l.value}\` in the package's sources.`));
    }
    const spec = keySpecs(document.languageId, l.section)?.find(s => s.key === l.key);
    if (!spec && document.languageId === ACTOR_LANGUAGE) {
      // a key an extension of the base schema adds to a table the VM reads
      return describedHover('descriptor', document, position, l.section.split('.'));
    }
    return spec && position.character <= l.keyEnd ? new vscode.Hover(keyDoc(spec), new vscode.Range(l.line, l.keyStart, l.line, l.keyEnd)) : undefined;
  }

  provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.Location | undefined {
    const described = descriptorClass(parseRuntimeFile(document.getText()));
    if (!described || described.line !== position.line) {
      return undefined;
    }
    const pkg = packageOf(document.uri.fsPath);
    const found = pkg ? actorClasses(pkg).find(c => c.name === described.name) : undefined;
    return found ? new vscode.Location(vscode.Uri.file(found.file), new vscode.Position(found.line, found.column)) : undefined;
  }
}

/** The text of a new descriptor of `className`: its class, the sections with their defaults commented. */
export function descriptorText(className: string): string {
  return [
    `# How the actors of ${className} are supervised (doc/tools/spec/runtime-config.md, 2.3).`,
    '[actor]',
    `class = "${className}"`,
    '# name = ""',
    '# pool = "actors"',
    '',
    '[supervision]',
    '# strategy = "one-for-one"    # "one-for-all", "rest-for-one"',
    '# max_restarts = 3',
    '# within = "1min"',
    '',
    '[restart]',
    '# policy = "on-failure"       # "always", "never"',
    '# backoff = "none"            # "linear", "exponential"',
    '# initial_delay = "0s"',
    '# max_delay = "0s"            # no cap',
    '',
    '[mailbox]',
    '# limit = 1000                # no bound by default',
    '# when_full = "reject"        # "wait", "drop-oldest"',
    '# expired = "run"             # "drop"',
    '',
  ].join('\n');
}

/** *Create Actor Descriptor*: `<runtime dir>/<Class>.actor` for the actor class at the cursor (or chosen), opened. */
async function createDescriptor(target?: { file: string; line: number }): Promise<string | undefined> {
  const editor = vscode.window.activeTextEditor;
  const file = target?.file ?? editor?.document.uri.fsPath;
  if (!file || !file.endsWith('.kq')) {
    void vscode.window.showWarningMessage('Put the cursor on an `actor class` of a .kq file.');
    return undefined;
  }
  const pkg = packageOf(file);
  if (!pkg || !pkg.runtimeDir) {
    void vscode.window.showWarningMessage(pkg ? 'The package declares no runtime directory ([runtime] dir = "").' : 'This file is not in a Koloq package.');
    return undefined;
  }
  const classes = actorClassesIn(textOf(file), file);
  const line = target?.line ?? editor?.selection.active.line ?? 0;
  const distinct = distinctActorClasses(classes);
  const chosen = classes.find(c => c.line === line) ?? (distinct.length === 1 ? distinct[0]
    : (await vscode.window.showQuickPick(distinct.map(c => ({ label: c.name, c })), { placeHolder: 'The actor class to describe' }))?.c);
  if (!chosen) {
    if (classes.length === 0) {
      void vscode.window.showWarningMessage('This file declares no actor class.');
    }
    return undefined;
  }
  const out = path.join(pkg.runtimeDir, `${chosen.name.split('.').pop()}.actor`);
  if (!fs.existsSync(out)) {
    fs.mkdirSync(pkg.runtimeDir, { recursive: true });
    fs.writeFileSync(out, descriptorText(chosen.name));
  }
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(out));
  return out;
}

/** On the line of an `actor class`: *Create Actor Descriptor*, or open the one that exists. */
class DescriptorActions implements vscode.CodeActionProvider {
  provideCodeActions(document: vscode.TextDocument, range: vscode.Range): vscode.CodeAction[] {
    const found = actorClassesIn(document.getText(), document.uri.fsPath).find(c => c.line === range.start.line);
    const pkg = found ? packageOf(document.uri.fsPath) : undefined;
    if (!found || !pkg || !pkg.runtimeDir) {
      return [];
    }
    const existing = path.join(pkg.runtimeDir, `${found.name.split('.').pop()}.actor`);
    const action = new vscode.CodeAction(fs.existsSync(existing) ? `Open the descriptor of ${found.name}` : `Create Actor Descriptor for ${found.name}`,
      vscode.CodeActionKind.Empty);
    action.command = { title: action.title, command: 'koloq.runtime.createDescriptor', arguments: [{ file: document.uri.fsPath, line: found.line }] };
    return [action];
  }
}

export function registerRuntimeFiles(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('koloq-runtime');
  const severity = { error: vscode.DiagnosticSeverity.Error, warning: vscode.DiagnosticSeverity.Warning, hint: vscode.DiagnosticSeverity.Hint };
  const check = (document: vscode.TextDocument) => {
    if (document.languageId !== ACTOR_LANGUAGE && document.languageId !== RUNTIME_LANGUAGE) {
      return;
    }
    diagnostics.set(document.uri, documentProblems(document).map(p => {
      const end = Math.min(p.end, document.lineAt(Math.min(p.line, document.lineCount - 1)).text.length);
      const d = new vscode.Diagnostic(new vscode.Range(p.line, Math.min(p.start, end), p.line, end), p.message, severity[p.severity]);
      d.source = 'koloq runtime';
      if (p.code) {
        d.code = p.code;
      }
      return d;
    }));
  };
  const selector: vscode.DocumentSelector = [{ language: ACTOR_LANGUAGE }, { language: RUNTIME_LANGUAGE }];
  const files = new RuntimeFiles();
  context.subscriptions.push(
    diagnostics,
    vscode.languages.registerCompletionItemProvider(selector, files, '[', '"', '='),
    vscode.languages.registerHoverProvider(selector, files),
    vscode.languages.registerDefinitionProvider({ language: ACTOR_LANGUAGE }, files),
    vscode.languages.registerCodeActionsProvider({ language: 'koloq' }, new DescriptorActions()),
    vscode.commands.registerCommand('koloq.runtime.createDescriptor', (target?: { file: string; line: number }) => createDescriptor(target)),
    vscode.workspace.onDidOpenTextDocument(check),
    vscode.workspace.onDidChangeTextDocument(e => check(e.document)),
    vscode.workspace.onDidCloseTextDocument(d => diagnostics.delete(d.uri)),
  );
  vscode.workspace.textDocuments.forEach(check);
}
