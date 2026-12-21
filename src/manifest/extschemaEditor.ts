// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveToolchain } from '../build/resolver';
import {
  APPLIES_KEYS, conditionShown, describedTable, FAMILIES, FILE_KEYS, KEY_KEYS, KeySpec, MANIFEST_TABLES, REFERENCES, schemaProblems, shippedSchemas,
  TABLE_KEYS, TableSpec, TOP_KEYS, TYPE_SHOWN, TYPES, applying, checkGovernedFile, hasRuntimeDir, importsOf, manifestOf, sourceDirOf,
} from './extschema';
import { parseToml } from './toml';

/**
 * A configuration schema in the editor (koloq 2.19): `*.schema.toml` (`koloq-schema`) checked
 * as koloq reads it, its keys and values completed and documented; and, in a manifest or a
 * descriptor, the tables the schemas of the standard library describe, documented on hover and
 * their keys completed.
 */
export const EXTENSION_LANGUAGE = 'koloq-schema';

const KEY_DOCS: Record<string, Record<string, string>> = {
  '': {
    format: 'The format of the file: `1`. Required.',
    name: 'The schema\'s name: the file\'s name without `.schema.toml`. Named in the messages (`mesh: delivery, …`).',
    about: 'What the schema describes.',
  },
  applies: {
    tables: 'The schema applies to a package whose manifest has one of these top-level tables.',
    modules: 'The schema applies to a package that imports one of these modules.',
    alone: 'Tables the schema describes that are read even when it does not apply.',
    'published-as': 'The manifest\'s table that publishes a class under a kind, for `for`: `{ table = "bus.actor", class = "class", kind = "kind" }`; an array table, each element a name.',
    codes: 'The codes of the errors no table names: `{ unknown-table = "KAM-E001", unknown-key = "KAM-E002", common = "KAM-E121" }`, shown `error[KAM-E001]`.',
    files: 'Kinds of `[[file]]`: the presence of such a file applies the schema to that file alone (`["security"]`).',
  },
  file: {
    kind: 'The kind of the file, named by a `[[table]]`\'s `file`; not `manifest` nor `descriptor`, which are always known.',
    path: 'The file, relative to the package. The schema governs it whole.',
    about: 'What the file holds.',
  },
  table: {
    file: '`manifest` (`koloq.toml`), `descriptor` (each `<runtime dir>/<Class>.actor`) or the kind of a `[[file]]`.',
    path: 'The table\'s path, its segments separated by `.`; a `<name>` segment is a name the author chooses, typed by `names`.',
    names: 'The type of each `<name>` segment of the path: `names = { name = "name" }`.',
    array: '`true`: an array of tables, `[[…]]`.',
    extends: '`true`: the table is one koloq or the VM knows (`[mailbox]`); the schema checks the keys it describes and leaves the others to them.',
    for: 'For a descriptor\'s table: the classes it applies to.',
    about: 'What the table is for. Required; shown on hover in the file it describes.',
    rule: 'The rule the table carries, in words.',
    'one-of': 'Groups of keys of which one at most is written: `[["keep_images", "keep_for"]]`.',
    reference: `Named checks on the table's references: \`[{ check = "…" }]\`, ${REFERENCES.map(r => `\`${r}\``).join(', ')}; \`with\` makes one only where its conditions hold, \`code\` gives its errors a code; \`keyed\` (of \`route\`): where its conditions hold, \`{key}\` is required in the route, elsewhere refused.`,
    with: 'Conditions without which the table is refused: `{ manifest = "mesh", written = false }`, `{ key = "../kind", is_not = "private" }`. On a table of koloq\'s manifest, the only thing a schema says of it.',
    message: 'What the error says when a condition of `with` does not hold, instead of the condition.',
    unique: 'For an array table: the key two elements never share (`"name"`); the messages name an element by it (`[[bus.actor]] name = "cart"`).',
    code: 'The code of the table\'s errors (`"KAM-E102"`), shown `error[KAM-E102]`; a key or a reference may give its own.',
    key: 'The table\'s keys, `[[table.key]]`.',
  },
  'table.key': {
    name: 'The key\'s name, or `<name>`, a segment typed by the table\'s `names`: then it stands for each key the author writes, its value of this key\'s type. Required.',
    type: `Its type, or a list of types: ${TYPES.map(t => `\`${t}\``).join(', ')}. Required.`,
    items: 'The type of an array\'s elements.',
    values: 'The values of an `enum`.',
    pattern: 'A regular expression a `string` matches whole.',
    min: 'A lower bound, included: a number, a duration, a size, a rate, or `key:<name>` for another key of the table.',
    max: 'An upper bound, included: a number, a duration, a size, a rate, or `key:<name>`.',
    above: 'A lower bound, excluded.',
    required: '`true`: the table must write the key; or conditions, as `with`, where it must.',
    default: 'Its default, shown, never applied.',
    family: `What the key is about: ${FAMILIES.map(f => `\`${f}\``).join(', ')}.`,
    stronger: 'Its values, from the weakest to the strongest.',
    with: 'A condition, or a list of them, without which the key has no effect: `{ key = "mode", is = "safe" }`; `key` (`../<key>` for the table that holds it) or `manifest = "<table>[.<key>]"`, with `is` or `is_not` (a value or a list), `has` or `has_not` (in an array), or `written = false`.',
    'values-with': 'Values allowed only where conditions hold: `[{ value = "private", with = { manifest = "mesh" }, code = "…", message = "…" }]`.',
    order: '`"increasing"`: the elements of the array, each above the one before.',
    code: 'The code of the key\'s errors (`"KAM-E105"`), instead of its table\'s.',
    without: 'Keys it is not written with.',
    'typed-by': 'Another key of the table whose value gives this key\'s type (`value`).',
    about: 'What the key means. Required; shown on hover and in the message of a missing required key.',
    message: 'Added after `: ` to each message about the key.',
    rule: 'The rule the key carries, in words.',
  },
};

const KEYS_OF: Record<string, string[]> = { '': TOP_KEYS.filter(k => k !== 'applies' && k !== 'file' && k !== 'table'), applies: APPLIES_KEYS, file: FILE_KEYS, table: TABLE_KEYS.filter(k => k !== 'key'), 'table.key': KEY_KEYS };

const HEADERS = [
  { label: '[applies]', snippet: '[applies]\ntables = ["$1"]\n$0', doc: 'When the schema applies.' },
  { label: '[[file]]', snippet: '[[file]]\nkind = "$1"\npath = "$2"\nabout = "$3"\n$0', doc: 'A file of the package the schema governs whole.' },
  { label: '[[table]]', snippet: '[[table]]\nfile = "${1|manifest,descriptor|}"\npath = "$2"\nabout = "$3"\n$0', doc: 'A table the schema describes.' },
  { label: '[[table.key]]', snippet: '[[table.key]]\nname = "$1"\ntype = "${2|' + TYPES.join(',') + '|}"\nabout = "$3"\n$0', doc: 'A key of the table above.' },
];

const md = (text: string) => new vscode.MarkdownString(text);

/** The header path a line is under: `table.key`, `applies`, or `` at the top. */
function headerAt(document: vscode.TextDocument, line: number): string {
  for (let i = line; i >= 0; i--) {
    const m = /^\s*\[\[?\s*([A-Za-z0-9_.-]+)\s*\]/.exec(document.lineAt(i).text);
    if (m) {
      return m[1];
    }
  }
  return '';
}

class SchemaCompletion implements vscode.CompletionItemProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    const prefix = document.lineAt(position.line).text.slice(0, position.character);
    if (/^\s*\[[^\]]*$/.test(prefix)) {
      const typed = /\[+[^\]]*$/.exec(prefix)![0];
      const range = new vscode.Range(position.line, position.character - typed.length, position.line, position.character);
      return HEADERS.map(h => {
        const item = new vscode.CompletionItem(h.label, vscode.CompletionItemKind.Module);
        item.insertText = new vscode.SnippetString(h.snippet);
        item.filterText = h.label;
        item.range = range;
        item.documentation = md(h.doc);
        return item;
      });
    }
    const header = headerAt(document, position.line);
    const assignment = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(prefix);
    if (assignment) {
      return this.values(header, assignment[1], assignment[2]);
    }
    if (!/^\s*[A-Za-z_-]*$/.test(prefix)) {
      return [];
    }
    return (KEYS_OF[header] ?? []).map((k, i) => {
      const item = new vscode.CompletionItem(k, vscode.CompletionItemKind.Property);
      item.documentation = md(KEY_DOCS[header]?.[k] ?? '');
      item.sortText = String(i).padStart(2, '0');
      return item;
    });
  }

  private values(header: string, key: string, typed: string): vscode.CompletionItem[] {
    const values = header === 'table.key' && (key === 'type' || key === 'items') ? TYPES
      : header === 'table.key' && key === 'family' ? FAMILIES
        : header === 'table' && key === 'file' ? ['manifest', 'descriptor']
          : header === 'table' && key === 'reference' ? REFERENCES
            : (header === 'table.key' && key === 'required') || (header === 'table' && key === 'array') ? ['true', 'false'] : [];
    const quoted = (v: string) => v === 'true' || v === 'false' ? v : typed.trimEnd().endsWith('"') ? v : `"${v}"`;
    return values.map(v => {
      const item = new vscode.CompletionItem(v, vscode.CompletionItemKind.EnumMember);
      item.insertText = key === 'reference' && !typed.includes('[') ? `[{ check = "${v}" }]` : quoted(v);
      if (TYPE_SHOWN[v]) {
        item.documentation = md(TYPE_SHOWN[v]);
      }
      return item;
    });
  }
}

class SchemaHover implements vscode.HoverProvider {
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const range = document.getWordRangeAtPosition(position, /[A-Za-z0-9_-]+/);
    if (!range) {
      return undefined;
    }
    const word = document.getText(range);
    const line = document.lineAt(position.line).text;
    if (/^\s*=/.test(line.slice(range.end.character))) {
      const header = headerAt(document, position.line);
      const doc = KEY_DOCS[header]?.[word];
      return doc ? new vscode.Hover(md(`**\`${word}\`**${header ? ` in \`[[${header}]]\`` : ''}\n\n${doc}`), range) : undefined;
    }
    if (/^\s*(type|items)\s*=/.test(line) && TYPE_SHOWN[word]) {
      return new vscode.Hover(md(`**\`${word}\`**: ${TYPE_SHOWN[word]}`), range);
    }
    return undefined;
  }
}

// --- the tables a schema describes, in a manifest or a descriptor ----------------------------

/** What a described table's key is, for a hover. */
export function describedKeyDoc(key: KeySpec, owner: string): string {
  const parts = [key.about];
  const type = key.types.map(t => t === 'enum' ? key.values.map(v => `\`"${v}"\``).join(', ') : t === 'array' ? `an array of ${TYPE_SHOWN[key.items] ?? key.items}` : TYPE_SHOWN[t] ?? t).join(' or ');
  parts.push(`Type: ${type}.`);
  const bounds = [key.min && `at least ${key.min}`, key.max && `at most ${key.max}`, key.above && `above ${key.above}`].filter(b => b);
  if (bounds.length) {
    parts.push(`Bounds: ${bounds.join(', ')}.`);
  }
  if (key.required) {
    parts.push('Required.');
  } else if (key.requiredWhen.length) {
    parts.push(`Required with ${key.requiredWhen.map(conditionShown).join(' and ')}.`);
  }
  if (key.default !== undefined) {
    parts.push(`Default: \`${key.default}\`.`);
  }
  if (key.conditions.length) {
    parts.push(`Has no effect without ${key.conditions.map(conditionShown).join(' and ')}.`);
  }
  for (const vw of key.valuesWith) {
    parts.push(`\`"${vw.value}"\` only with ${vw.conditions.map(conditionShown).join(' and ')}.`);
  }
  if (key.without.length) {
    parts.push(`Not written with ${key.without.map(w => `\`${w}\``).join(', ')}.`);
  }
  if (key.rule) {
    parts.push(key.rule);
  }
  parts.push(`*(configuration schema ${owner})*`);
  return parts.join('\n\n');
}

/** The table a schema of the standard library describes at `tablePath` in `document`, a file of `kind`: those that apply to its package first. */
export function schemaTable(kind: string, document: vscode.TextDocument, tablePath: string[]): { table: TableSpec; owner: string } | undefined {
  if (tablePath.length === 0 || (kind === 'manifest' && MANIFEST_TABLES.includes(tablePath[0]))) {
    return undefined;
  }
  const schemas = shippedSchemas(resolveToolchain().stdLibDir);
  if (schemas.length === 0) {
    return undefined;
  }
  const owner = kind === 'manifest' ? { root: parseToml(document.getText()).root, dir: path.dirname(document.uri.fsPath) } : manifestOf(document.uri.fsPath);
  // a descriptor lives in a runtime directory: the base schemas apply to its package
  const apply = owner ? applying(schemas, owner.root, importsOf(owner.dir, sourceDirOf(owner.root)), owner.dir,
    kind !== 'manifest' || hasRuntimeDir(owner.root, owner.dir)) : [];
  return describedTable(apply.length ? apply : schemas, kind, tablePath);
}

/** Hover in a manifest or a descriptor: a described table's header, or one of its keys. */
export function describedHover(kind: string, document: vscode.TextDocument, position: vscode.Position, tablePath: string[]): vscode.Hover | undefined {
  const range = document.getWordRangeAtPosition(position, /[A-Za-z0-9_-]+/);
  if (!range) {
    return undefined;
  }
  const line = document.lineAt(position.line).text;
  const header = /^\s*\[\[?([^\]]*)\]/.exec(line);
  const p = header ? header[1].split('.').map(s => s.trim().replace(/^"|"$/g, '')) : tablePath;
  const found = schemaTable(kind, document, p);
  if (!found) {
    return undefined;
  }
  if (header) {
    return new vscode.Hover(md(`**\`[${found.table.segments.join('.')}]\`**\n\n${found.table.about}${found.table.rule ? `\n\n${found.table.rule}` : ''}\n\n*(configuration schema ${found.owner})*`), range);
  }
  if (!/^\s*=/.test(line.slice(range.end.character))) {
    return undefined;
  }
  const key = found.table.keys.find(k => k.name === document.getText(range));
  return key ? new vscode.Hover(md(`**\`${key.name}\`** in \`[${p.join('.')}]\`\n\n${describedKeyDoc(key, found.owner)}`), range) : undefined;
}

/** The keys of a described table not yet written, for a completion in a manifest or a descriptor. */
export function describedKeyItems(kind: string, document: vscode.TextDocument, tablePath: string[], present: string[]): vscode.CompletionItem[] {
  const found = schemaTable(kind, document, tablePath);
  if (!found) {
    return [];
  }
  // an old name (`renamed`) is refused, never proposed
  return found.table.keys.filter(k => !present.includes(k.name) && !k.renamed && !k.name.startsWith('<')).map((k, i) => {
    const item = new vscode.CompletionItem(k.name, vscode.CompletionItemKind.Property);
    const value = k.types[0] === 'enum' ? `"\${1|${k.values.join(',')}|}"` : k.types[0] === 'bool' ? '${1|true,false|}'
      : ['int', 'float', 'fraction'].includes(k.types[0]) ? '$1' : k.types[0] === 'array' ? '[$1]' : '"$1"';
    item.insertText = new vscode.SnippetString(`${k.name} = ${value}`);
    item.documentation = md(describedKeyDoc(k, found.owner));
    item.detail = k.required ? 'required' : undefined;
    item.sortText = `${k.required ? 0 : 1}${String(i).padStart(2, '0')}`;
    return item;
  });
}

/** The problems of a file a schema governs (`[[file]]`): a `.toml` of a package that no language of the extension reads. */
function governedProblems(document: vscode.TextDocument): vscode.Diagnostic[] {
  const owner = manifestOf(document.uri.fsPath);
  const schemas = owner ? shippedSchemas(resolveToolchain().stdLibDir) : [];
  if (!owner || schemas.length === 0) {
    return [];
  }
  const relative = path.relative(owner.dir, document.uri.fsPath).split(path.sep).join('/');
  const findings = checkGovernedFile(relative, parseToml(document.getText()).root, schemas, owner, document.getText()) ?? [];
  return findings.map(f => {
    const d = new vscode.Diagnostic(new vscode.Range(document.positionAt(f.span[0]), document.positionAt(f.span[1])), f.message,
      f.error ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning);
    d.source = 'configuration schema';
    if (f.code) {
      d.code = f.code;
    }
    return d;
  });
}

const OWN_LANGUAGES = ['koloq-manifest', 'koloq-lock', 'koloq-config', 'koloq-policy', 'koloq-actor', 'koloq-runtime', 'koloq-cases', 'koloq-kqp'];

/** Checks, completion and hover for `*.schema.toml`; the checks of the files a schema governs. */
export function registerExtensionSchemaSupport(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('schema.toml');
  const timers = new Map<string, NodeJS.Timeout>();
  const refresh = (document: vscode.TextDocument, delay: number) => {
    if (document.uri.scheme === 'file' && document.uri.fsPath.endsWith('.toml') && document.languageId !== EXTENSION_LANGUAGE
        && !OWN_LANGUAGES.includes(document.languageId)) {
      const key = document.uri.toString();
      clearTimeout(timers.get(key));
      timers.set(key, setTimeout(() => {
        timers.delete(key);
        diagnostics.set(document.uri, governedProblems(document));
      }, delay));
      return;
    }
    if (document.languageId !== EXTENSION_LANGUAGE) {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      diagnostics.set(document.uri, schemaProblems(document.getText(), path.basename(document.uri.fsPath), resolveToolchain().stdLibDir).map(p => {
        let range = new vscode.Range(document.positionAt(p.span[0]), document.positionAt(p.span[1]));
        if (range.isEmpty) {
          range = document.lineAt(range.start.line).range;
        }
        const d = new vscode.Diagnostic(range, p.message, vscode.DiagnosticSeverity.Error);
        d.source = 'schema.toml';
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
    vscode.languages.registerCompletionItemProvider(EXTENSION_LANGUAGE, new SchemaCompletion(), '[', ' ', '"'),
    vscode.languages.registerHoverProvider(EXTENSION_LANGUAGE, new SchemaHover()),
  );
}
