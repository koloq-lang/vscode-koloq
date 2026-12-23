// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import { parseSpanNs } from '../runtime/format';
import { parseToml, Span, TomlDocument, TomlTable, TomlValue } from './toml';

/**
 * The configuration schemas (koloq spec 2.19): `<name>.schema.toml` files of the standard
 * library's `policy/` directory that describe tables koloq does not know, in a package's
 * manifest, its actor descriptors and the files they name. This module reads a schema as
 * koloq's reader does (`toolchain/kqtc/pkg/extschema/schema.kq`), reporting every problem
 * where the reader stops at the first, and checks a file against the schemas that apply as
 * koloq's build does (`check.kq`), with its messages. A change of either is a change here.
 *
 * A schema without `[applies]` is a base (`runtime`): it describes the tables of an actor
 * descriptor and of `runtime.toml`, and applies to every package with a runtime directory. A
 * schema that writes `extends = "<base>"` adds to it: a table on a path of the base merges keys,
 * a key of the base described again may tighten it, never relax it (`resolve`).
 */

/** The types a key may have (2.19 rule 3), a closed list. */
export const TYPES = ['bool', 'int', 'float', 'fraction', 'string', 'enum', 'duration', 'size', 'rate', 'semver',
  'name', 'key', 'module', 'class', 'interface', 'member', 'function', 'target', 'published', 'array', 'value'];

/** The named checks a table may ask (`reference`), a closed list. */
export const REFERENCES = ['class-in-package', 'one-name-per-class', 'member-of-implemented', 'member-of-dependency',
  'function-of-package', 'subset-of', 'route', 'implemented-interface', 'published-by-package', 'interface-of-package'];

/** The families a key may belong to. */
export const FAMILIES = ['operation', 'guarantee', 'contract', 'identity'];

/** The keys of a `reference` of a `[[table]]`. */
export const REFERENCE_KEYS = ['check', 'key', 'kind', 'of', 'signature', 'with', 'keyed', 'code'];

/** The keys of a condition (`with`, a conditional `required`, `values-with`, `keyed`). */
export const CONDITION_KEYS = ['key', 'manifest', 'is', 'is_not', 'has', 'has_not', 'written'];

export const TOP_KEYS = ['format', 'name', 'extends', 'about', 'applies', 'file', 'table'];
export const APPLIES_KEYS = ['tables', 'modules', 'alone', 'files', 'published-as', 'codes'];
/** The keys of `[applies] codes`. */
export const CODES_KEYS = ['unknown-table', 'unknown-key', 'common'];
export const FILE_KEYS = ['kind', 'path', 'about', 'needs'];
/** What a `[[file]]` may need of its package (`needs any`): a name it publishes, an actor interface its code exports. */
export const NEEDS_KINDS = ['published-name', 'exported-interface'];
export const TABLE_KEYS = ['file', 'path', 'names', 'array', 'extends', 'for', 'about', 'rule', 'one-of', 'reference', 'key',
  'with', 'message', 'unique', 'code'];
export const KEY_KEYS = ['name', 'type', 'items', 'values', 'pattern', 'min', 'max', 'above', 'required', 'default',
  'family', 'stronger', 'with', 'without', 'typed-by', 'about', 'message', 'malformed', 'rule', 'renamed', 'example', 'code', 'values-with', 'order'];

/** The only attributes of a key that is an old name (`renamed`). */
export const RENAMED_KEYS = ['name', 'renamed', 'example', 'about'];

/** The kinds of file every schema may describe; a `[[file]]` adds its own. */
export const FILE_KINDS = ['manifest', 'descriptor', 'runtime-config'];

/** The top-level tables koloq knows in a manifest (2.1 rule 2). */
export const MANIFEST_TABLES = ['package', 'dependencies', 'test-dependencies', 'tool-dependencies', 'toolchain', 'resolution',
  'features', 'profile', 'build', 'compile', 'link', 'patch', 'native', 'assets', 'resources', 'runtime',
  'env', 'indexes', 'policy', 'workspace', 'application'];

/**
 * One condition (`with`, a conditional `required`, `values-with`, `keyed`): the key `key` of the
 * table (`../<key>` for the table that holds it) or the manifest's table or key `manifest` (a
 * dotted path) is written, and its value is one of `is`, none of `isNot`, holds `has` or not
 * `hasNot` (an array) when given; with `absent` (`written = false`), it is not written.
 */
export interface Condition {
  key: string;
  manifest?: string;
  is?: string[];
  isNot?: string[];
  has?: string;
  hasNot?: string;
  absent?: boolean;
}

/** A value of a key allowed only where conditions hold (`values-with`). */
export interface ValueWith { value: string; conditions: Condition[]; code: string; message: string }

/**
 * A named check of a table (`reference`); the extension makes `route` and `published-by-package`
 * only, the others need the code (`kind`, `of` and `signature` serve the completion).
 */
export interface Reference { check: string; key: string; kind: string; of: string; signature: string; conditions: Condition[]; keyed: Condition[]; code: string }

export interface KeySpec {
  name: string;
  types: string[];
  items: string;
  values: string[];
  pattern: string;
  /** A bound as written: a number's text, `key:<name>` or `package-version`; '' for none. */
  min: string;
  max: string;
  above: string;
  required: boolean;
  /** `required` given as conditions: the key is required where they all hold. */
  requiredWhen: Condition[];
  default?: string;
  /** `default` as a value's text ('' for none, or a text in `( )`, which is no value): a condition may hold by it. */
  defaultValue: string;
  family: string;
  conditions: Condition[];
  valuesWith: ValueWith[];
  /** `order = "increasing"`: the elements of an array, each above the one before; '' for none. */
  order: string;
  /** The code of its errors ('' for its table's). */
  code: string;
  without: string[];
  typedBy: string;
  about: string;
  message: string;
  /** `malformed`: what a value that does not match `pattern` is called (`capability`); '' for none. */
  malformed: string;
  rule: string;
  /** The key's new name: this one is an old name, always refused. */
  renamed: string;
  /** The value cited in the message of a renamed key. */
  example: string;
  /** The schema that describes the key: its base's name for a key of the base. */
  owner: string;
  /** A key of a base table: the value is judged by the runtime's own checks (format.ts), unless an extension tightens it. */
  ofBase: boolean;
  /** A key of the base described again by an extension, which tightens it. */
  tightened: boolean;
  /** The attributes written in the schema, for the extension rules. */
  written: string[];
  span: Span;
}

export interface TableSpec {
  /** `manifest`, `descriptor`, or the kind of a `[[file]]`. */
  file: string;
  segments: string[];
  names: Record<string, string>;
  /** The pattern a `<name>` segment must match, when `names` gives one. */
  namesPatterns: Record<string, string>;
  repeated: boolean;
  /** A table of a base schema, or an extension's table on a base's path. */
  onBase: boolean;
  /** The base's keys as the base describes them, for an extension's table on its path. */
  baseKeys: KeySpec[];
  span: Span;
  about: string;
  rule: string;
  oneOf: string[][];
  keys: KeySpec[];
  /** `with`: the table is allowed only where these hold, and `message` says why. */
  conditions: Condition[];
  message: string;
  /** `unique`: the key two elements of an array table never share ('' for none). */
  unique: string;
  /** The code of its errors ('' for none). */
  code: string;
  references: Reference[];
  /** A table of koloq's manifest, described only to say where it is allowed (`with`). */
  koloqTable: boolean;
}

export interface Schema {
  name: string;
  about: string;
  file: string;
  /** No `[applies]`: a base schema, which applies to every package with a runtime directory. */
  isBase: boolean;
  /** The base it extends (`extends = "runtime"`), or ''. */
  extendsName: string;
  extendsSpan: Span;
  appliesTables: string[];
  appliesModules: string[];
  alone: string[];
  /** `[applies] files`: the kinds of `[[file]]` whose presence applies the schema to that file alone. */
  appliesFiles: string[];
  /** It applies for its `alone` tables only: no other table is judged. */
  aloneOnly?: boolean;
  /** `needs`: what the package must have for the file to be allowed (`any`, empty for nothing), checked after compiling. */
  files: { kind: string; path: string; about: string; needs: string[]; needsCode: string; needsMessage: string }[];
  /** `[applies] published-as`: the manifest's table that publishes a class under a kind, and its two keys; undefined for none. */
  publishedAs?: { table: string[]; cls: string; kind: string };
  tables: TableSpec[];
  /** `[applies] codes`: the codes of an unknown table, an unknown key and a common rule ('' for none). */
  codes: { unknownTable: string; unknownKey: string; common: string };
}

export interface Finding {
  message: string;
  span: Span;
  error: boolean;
  /** The code the schema gives the error (`KAM-E102`), shown `error[KAM-E102]`; absent for none. */
  code?: string;
}

// --- reading a schema ------------------------------------------------------------------------

/** The scalar text of a value, for `values` and `with`. */
function scalarText(v: TomlValue): string {
  return v.kind === 'string' ? v.value : v.kind === 'boolean' ? String(v.value)
    : v.kind === 'integer' || v.kind === 'float' ? String(v.value) : '';
}

/**
 * The schema `text`, read from the file `fileName` (its base name checked against `name`), and
 * every problem the reader would stop at; `schema` is undefined when it cannot be used.
 */
export function readSchema(text: string, fileName: string): { schema?: Schema; problems: Finding[]; doc: TomlDocument } {
  const problems: Finding[] = [];
  const fail = (message: string, span: Span) => problems.push({ message, span, error: true });
  const doc = parseToml(text);
  for (const e of doc.errors) {
    fail(`invalid TOML: ${e.message}`, e.span);
  }
  const only = (t: TomlTable, what: string, keys: string[]) => {
    for (const [k, e] of t.entries) {
      if (!keys.includes(k)) {
        fail(`unknown key '${k}' in ${what} (${keys.join(', ')})`, e.keySpan);
      }
    }
  };
  const str = (t: TomlTable, key: string, what: string): string => {
    const e = t.entries.get(key);
    if (!e) {
      return '';
    }
    if (e.value.kind !== 'string') {
      fail(`${what}.${key} must be a string`, e.value.span);
      return '';
    }
    return e.value.value;
  };
  const strs = (t: TomlTable, key: string, what: string): string[] => {
    const e = t.entries.get(key);
    if (!e) {
      return [];
    }
    if (e.value.kind !== 'array' || e.value.items.some(i => i.kind !== 'string')) {
      fail(`${what}.${key} must be a list of strings`, e.value.span);
      return [];
    }
    return e.value.items.map(i => (i as { value: string }).value);
  };
  const root = doc.root;
  only(root, 'a configuration schema', TOP_KEYS);
  const format = root.entries.get('format');
  if (!format || format.value.kind !== 'integer' || format.value.value !== 1) {
    fail('format = 1 expected', format ? format.value.span : [0, 0]);
  }
  const schema: Schema = {
    name: str(root, 'name', 'the schema'), about: str(root, 'about', 'the schema'), file: fileName, isBase: false,
    extendsName: str(root, 'extends', 'the schema'), extendsSpan: root.entries.get('extends')?.value.span ?? [0, 0],
    appliesTables: [], appliesModules: [], alone: [], appliesFiles: [], files: [], tables: [],
    codes: { unknownTable: '', unknownKey: '', common: '' },
  };
  const base = path.basename(fileName);
  if (base.endsWith('.schema.toml') && base !== `${schema.name}.schema.toml`) {
    fail(`the schema ${schema.name} must be in ${schema.name}.schema.toml`, root.entries.get('name')?.value.span ?? [0, 0]);
  }
  const applies = root.entries.get('applies');
  if (!applies) {
    // without [applies], a base schema: it always applies (to a package with a runtime directory)
    schema.isBase = true;
    if (schema.extendsName) {
      fail('a base schema (no [applies]) extends nothing', schema.extendsSpan);
    }
  } else if (applies.value.kind !== 'table') {
    fail('[applies] must be a table', applies.keySpan);
  } else {
    only(applies.value, '[applies]', APPLIES_KEYS);
    schema.appliesTables = strs(applies.value, 'tables', '[applies]');
    schema.appliesModules = strs(applies.value, 'modules', '[applies]');
    schema.alone = strs(applies.value, 'alone', '[applies]');
    schema.appliesFiles = strs(applies.value, 'files', '[applies]');
    const codes = applies.value.entries.get('codes');
    if (codes) {
      if (codes.value.kind !== 'table') {
        fail('codes must be a table', codes.keySpan);
      } else {
        only(codes.value, '[applies] codes', CODES_KEYS);
        schema.codes = {
          unknownTable: readCode(codes.value, 'unknown-table', 'codes', fail),
          unknownKey: readCode(codes.value, 'unknown-key', 'codes', fail),
          common: readCode(codes.value, 'common', 'codes', fail),
        };
      }
    }
    const published = applies.value.entries.get('published-as');
    if (published) {
      const p = published.value;
      if (p.kind !== 'table' || !p.entries.has('table') || !p.entries.has('class') || !p.entries.has('kind')) {
        fail('published-as needs table, class and kind', published.keySpan);
      }
      if (p.kind === 'table') {
        only(p, 'published-as', ['table', 'class', 'kind']);
        const [table, cls, kind] = ['table', 'class', 'kind'].map(k => str(p, k, 'published-as'));
        if (table && cls && kind) {
          schema.publishedAs = { table: table.split('.'), cls, kind };
        }
      }
    }
  }
  const kinds = [...FILE_KINDS];
  const files = root.entries.get('file')?.value;
  if (files?.kind === 'array') {
    for (const f of files.items) {
      if (f.kind !== 'table') {
        continue;
      }
      only(f, '[[file]]', FILE_KEYS);
      const kind = str(f, 'kind', '[[file]]');
      if (kinds.includes(kind)) {
        fail(`the file kind ${kind} is given twice, or is one koloq knows`, f.entries.get('kind')?.value.span ?? f.span);
      }
      kinds.push(kind);
      schema.files.push({ kind, path: str(f, 'path', '[[file]]'), about: str(f, 'about', '[[file]]'), ...readNeeds(f, fail, only) });
    }
  }
  const appliesFilesSpan = applies?.value.kind === 'table' ? applies.value.entries.get('files')?.value.span : undefined;
  for (const kind of schema.appliesFiles) {
    if (!schema.files.some(f => f.kind === kind)) {
      fail(`[applies] files names ${kind}, which no [[file]] declares`, appliesFilesSpan ?? [0, 0]);
    }
  }
  const tables = root.entries.get('table');
  if (!tables || tables.value.kind !== 'array') {
    fail('a schema describes its tables in [[table]]', tables ? tables.keySpan : [0, 0]);
  } else {
    for (const t of tables.value.items) {
      if (t.kind !== 'table') {
        continue;
      }
      const table = readTable(t, kinds, fail, only, str, strs, !!schema.extendsName);
      if (!table) {
        continue;
      }
      table.onBase = schema.isBase;
      for (const key of table.keys) {
        key.owner = schema.name;
        key.ofBase = schema.isBase;
      }
      if (schema.tables.some(o => o.file === table.file && o.segments.join('.') === table.segments.join('.'))) {
        fail(`[${table.segments.join('.')}] of the ${table.file} is described twice`, t.entries.get('path')?.value.span ?? t.span);
      }
      schema.tables.push(table);
    }
  }
  return { schema: problems.length === 0 ? schema : undefined, problems, doc };
}

/** `needs = { any = [...], code = …, message = … }` of a `[[file]]`, as koloq reads it. */
function readNeeds(f: TomlTable, fail: Fail, only: Only): { needs: string[]; needsCode: string; needsMessage: string } {
  const out = { needs: [] as string[], needsCode: '', needsMessage: '' };
  const e = f.entries.get('needs');
  if (!e) {
    return out;
  }
  const n = e.value;
  const any = n.kind === 'table' ? n.entries.get('any')?.value : undefined;
  if (n.kind !== 'table' || any?.kind !== 'array' || any.items.length === 0 || !n.entries.has('message') || !n.entries.has('code')) {
    fail('needs takes any (a non-empty list), message and code', e.keySpan);
  }
  if (n.kind !== 'table') {
    return out;
  }
  only(n, 'needs', ['any', 'code', 'message']);
  for (const item of any?.kind === 'array' ? any.items : []) {
    if (item.kind !== 'string') {
      fail('needs.any must be a list of strings', item.span);
    } else if (!NEEDS_KINDS.includes(item.value)) {
      fail(`needs any: unknown "${item.value}" (${NEEDS_KINDS.join(', ')})`, item.span);
    } else {
      out.needs.push(item.value);
    }
  }
  const message = n.entries.get('message')?.value;
  if (message && message.kind !== 'string') {
    fail('needs.message must be a string', message.span);
  }
  out.needsMessage = message?.kind === 'string' ? message.value : '';
  out.needsCode = readCode(n, 'code', 'needs', fail);
  return out;
}

type Fail = (message: string, span: Span) => void;
type Only = (t: TomlTable, what: string, keys: string[]) => void;
type Str = (t: TomlTable, key: string, what: string) => string;
type Strs = (t: TomlTable, key: string, what: string) => string[];

/** A code of the errors a schema names, `<PREFIX>-<letter><digits>` (`KAM-E102`); '' when not written. */
function readCode(t: TomlTable, key: string, what: string, fail: Fail): string {
  const v = t.entries.get(key)?.value;
  if (!v) {
    return '';
  }
  if (v.kind !== 'string') {
    fail(`${what}.${key} must be a string`, v.span);
    return '';
  }
  if (!/^[A-Z][A-Z0-9]*-[A-Z][0-9]+$/.test(v.value)) {
    fail(`${what}.${key} must be a code such as "KAM-E102", not "${v.value}"`, v.span);
    return '';
  }
  return v.value;
}

/** The texts of a scalar or of a list of scalars (`is = "a"`, `is = ["a", "b"]`). */
function scalars(v: TomlValue): string[] {
  return v.kind === 'array' ? v.items.map(scalarText) : [scalarText(v)];
}

/**
 * The conditions of `t[key]`: a table or a list of tables, each `{ key = "...", ... }` or
 * `{ manifest = "...", ... }` with `is`, `is_not`, `has`, `has_not`, `written = false`.
 */
function readConditions(t: TomlTable, key: string, fail: Fail, only: Only): Condition[] {
  const w = t.entries.get(key)?.value;
  if (!w) {
    return [];
  }
  const items = w.kind === 'table' ? [w] : w.kind === 'array' ? w.items : undefined;
  if (!items) {
    fail(`${key} must be a table or a list of tables`, w.span);
    return [];
  }
  const out: Condition[] = [];
  for (const c of items) {
    if (c.kind !== 'table' || c.entries.has('key') === c.entries.has('manifest')) {
      fail(`a condition of ${key} needs key or manifest`, c.span);
      continue;
    }
    only(c, `a condition of ${key}`, CONDITION_KEYS);
    const subject = (c.entries.get('key') ?? c.entries.get('manifest'))!.value;
    if (subject.kind !== 'string') {
      fail(`${key}.${c.entries.has('key') ? 'key' : 'manifest'} must be a string`, subject.span);
      continue;
    }
    const cond: Condition = c.entries.has('key') ? { key: subject.value } : { key: '', manifest: subject.value };
    const is = c.entries.get('is')?.value;
    const isNot = c.entries.get('is_not')?.value;
    const has = c.entries.get('has')?.value;
    const hasNot = c.entries.get('has_not')?.value;
    if (is) {
      cond.is = scalars(is);
    }
    if (isNot) {
      cond.isNot = scalars(isNot);
    }
    if (has) {
      cond.has = scalarText(has);
    }
    if (hasNot) {
      cond.hasNot = scalarText(hasNot);
    }
    const written = c.entries.get('written');
    if (written) {
      if (written.value.kind !== 'boolean' || written.value.value) {
        fail('written is written only as written = false', written.value.span);
      }
      cond.absent = true;
      if (is || isNot || has || hasNot) {
        fail('written = false goes alone with its key', written.keySpan);
      }
    }
    out.push(cond);
  }
  return out;
}

/** A `[[table]]`; `partial` in a schema that extends a base, where a table on a base's path may leave out what the base says. */
function readTable(t: TomlTable, kinds: string[], fail: Fail, only: Only, str: Str, strs: Strs, partial: boolean): TableSpec | undefined {
  const what = '[[table]]';
  only(t, what, TABLE_KEYS);
  const ext = t.entries.get('extends');
  if (ext) {
    fail('extends = true is no longer read: write extends = "runtime" at the top of the file', ext.keySpan);
  }
  // a table of koloq's manifest is described only to say where it is allowed (`with`): its keys stay koloq's
  const fileValue = t.entries.get('file')?.value;
  const pathValue = t.entries.get('path')?.value;
  const koloqTable = fileValue?.kind === 'string' && fileValue.value === 'manifest' && pathValue?.kind === 'string'
    && MANIFEST_TABLES.includes(pathValue.value);
  if (koloqTable && (t.entries.has('key') || !t.entries.has('with'))) {
    fail(`[${(pathValue as { value: string }).value}] is koloq's: a schema gives it only with, message and code, never a [[table.key]]`, pathValue!.span);
  }
  if (!t.entries.has('file') || !t.entries.has('path') || (!t.entries.has('about') && !partial) || (!t.entries.has('key') && !koloqTable)) {
    fail('a [[table]] needs file, path, about and its [[table.key]]', t.span);
  }
  const table: TableSpec = {
    file: str(t, 'file', what), segments: [], names: {}, namesPatterns: {}, repeated: false, onBase: false, baseKeys: [],
    span: t.entries.get('path')?.value.span ?? t.span, about: str(t, 'about', what), rule: str(t, 'rule', what), oneOf: [], keys: [],
    conditions: readConditions(t, 'with', fail, only), message: str(t, 'message', what), unique: str(t, 'unique', what),
    code: readCode(t, 'code', what, fail), references: [], koloqTable,
  };
  if (t.entries.has('file') && !kinds.includes(table.file)) {
    fail(`file '${table.file}' is neither manifest, descriptor, runtime-config nor the kind of a [[file]]`, t.entries.get('file')!.value.span);
  }
  const names = t.entries.get('names')?.value;
  if (names?.kind === 'table') {
    for (const [n, e] of names.entries) {
      // a segment's type, or `{ type = "...", pattern = '...' }`
      let type: TomlValue | undefined = e.value;
      if (e.value.kind === 'table') {
        only(e.value, 'a segment of names', ['type', 'pattern']);
        type = e.value.entries.get('type')?.value;
        const pattern = e.value.entries.get('pattern')?.value;
        if (pattern?.kind === 'string') {
          table.namesPatterns[n] = pattern.value;
        } else if (pattern) {
          fail(`names.${n}.pattern must be a string`, pattern.span);
        }
      }
      if (type?.kind !== 'string') {
        fail(`names.${n} must be a string`, type?.span ?? e.value.span);
      } else if (!TYPES.includes(type.value)) {
        fail(`unknown type "${type.value}"`, type.span);
      } else {
        table.names[n] = type.value;
      }
    }
  }
  const p = str(t, 'path', what);
  const pathSpan = t.entries.get('path')?.value.span ?? t.span;
  table.segments = p ? p.split('.') : [];
  for (const s of table.segments) {
    if (s === '') {
      fail(`the path '${p}' does not read`, pathSpan);
    } else if (s.startsWith('<')) {
      if (!s.endsWith('>') || s.length < 3) {
        fail(`the path '${p}' does not read: '${s}'`, pathSpan);
      } else if (!(s.slice(1, -1) in table.names)) {
        fail(`names gives no type to ${s} of '${p}'`, pathSpan);
      }
    }
  }
  const array = t.entries.get('array')?.value;
  table.repeated = array?.kind === 'boolean' && array.value;
  if (table.unique && !table.repeated) {
    fail('unique is for an array table (array = true)', t.entries.get('unique')!.keySpan);
  }
  if (t.entries.has('for')) {
    strs(t, 'for', what);
    if (table.file !== 'descriptor') {
      fail('for is for a descriptor\'s table only', t.entries.get('for')!.keySpan);
    }
  }
  const oneOf = t.entries.get('one-of')?.value;
  if (oneOf) {
    if (oneOf.kind !== 'array' || oneOf.items.some(g => g.kind !== 'array' || g.items.some(i => i.kind !== 'string'))) {
      fail('one-of must be a list of lists of keys', oneOf.span);
    } else {
      table.oneOf = oneOf.items.map(g => (g as { items: TomlValue[] }).items.map(i => (i as { value: string }).value));
    }
  }
  const reference = t.entries.get('reference')?.value;
  if (reference) {
    if (reference.kind !== 'array') {
      fail('reference must be a list of tables', reference.span);
    } else {
      for (const r of reference.items) {
        const check = r.kind === 'table' ? r.entries.get('check')?.value : undefined;
        if (!check) {
          fail('each reference needs check', r.span);
        } else if (check.kind !== 'string' || !REFERENCES.includes(check.value)) {
          fail(`unknown check "${scalarText(check)}" (${REFERENCES.join(', ')})`, check.span);
        }
        if (r.kind === 'table') {
          only(r, 'a reference', REFERENCE_KEYS);
          for (const k of ['key', 'kind', 'of', 'signature']) {
            str(r, k, 'reference');
          }
          const keyed = r.entries.get('keyed');
          if (keyed && check?.kind === 'string' && check.value !== 'route') {
            fail('keyed is for the check route', keyed.keySpan);
          }
          table.references.push({
            check: check ? scalarText(check) : '', key: str(r, 'key', 'reference'), kind: str(r, 'kind', 'reference'),
            of: str(r, 'of', 'reference'), signature: str(r, 'signature', 'reference'), conditions: readConditions(r, 'with', fail, only),
            keyed: readConditions(r, 'keyed', fail, only), code: readCode(r, 'code', 'reference', fail),
          });
        }
      }
    }
  }
  const keys = t.entries.get('key');
  if (keys) {
    if (keys.value.kind !== 'array' || keys.value.items.some(k => k.kind !== 'table')) {
      fail('[[table.key]] must be an array of tables', keys.keySpan);
    } else {
      for (const k of keys.value.items as TomlTable[]) {
        const key = readKey(k, fail, only, str, strs, partial);
        if (key.name.startsWith('<') && (!key.name.endsWith('>') || !(key.name.slice(1, -1) in table.names))) {
          fail(`names gives no type to the key ${key.name} of [${table.segments.join('.')}]`, k.entries.get('name')?.value.span ?? k.span);
        }
        if (table.keys.some(o => o.name === key.name)) {
          fail(`the key ${key.name} of [${table.segments.join('.')}] is described twice`, k.entries.get('name')?.value.span ?? k.span);
        }
        table.keys.push(key);
      }
    }
  }
  return table;
}

/** A `[[table.key]]`; `partial` in a schema that extends a base (a key of the base described again need not repeat it). */
function readKey(k: TomlTable, fail: Fail, only: Only, str: Str, strs: Strs, partial: boolean): KeySpec {
  const what = '[[table.key]]';
  only(k, what, KEY_KEYS);
  const nameSpan = k.entries.get('name')?.value.span ?? k.span;
  const key: KeySpec = {
    name: str(k, 'name', what), types: [], items: '', values: [], pattern: str(k, 'pattern', what), min: '', max: '', above: '',
    required: false, requiredWhen: [], defaultValue: '', family: '', conditions: [], valuesWith: [], order: '', code: '',
    without: strs(k, 'without', what), typedBy: str(k, 'typed-by', what),
    about: str(k, 'about', what), message: str(k, 'message', what), malformed: str(k, 'malformed', what), rule: str(k, 'rule', what),
    renamed: '', example: '', owner: '', ofBase: false, tightened: false, written: [...k.entries.keys()], span: nameSpan,
  };
  if (!k.entries.has('name')) {
    fail('a [[table.key]] needs name, type and about', k.span);
  }
  if (k.entries.has('renamed')) {
    // an old name: always refused, its message names the new one
    only(k, 'a renamed [[table.key]]', RENAMED_KEYS);
    key.renamed = str(k, 'renamed', what);
    const example = k.entries.get('example')?.value;
    key.example = example ? scalarText(example) : '';
    return key;
  }
  if (k.entries.has('example')) {
    fail('example is for a renamed key', k.entries.get('example')!.keySpan);
  }
  if (!partial && (!k.entries.has('type') || !k.entries.has('about'))) {
    fail('a [[table.key]] needs name, type and about', k.span);
  }
  const type = k.entries.get('type')?.value;
  if (type?.kind === 'string') {
    key.types = [type.value];
  } else if (type) {
    key.types = strs(k, 'type', what);
  }
  for (const ty of key.types) {
    if (!TYPES.includes(ty)) {
      fail(`unknown type "${ty}"`, type!.span);
    }
  }
  if (k.entries.has('items')) {
    key.items = str(k, 'items', what);
    if (!TYPES.includes(key.items) || key.items === 'array') {
      fail(`unknown type "${key.items}" for items`, k.entries.get('items')!.value.span);
    }
  }
  if (key.types.includes('array') && !key.items && !partial) {
    fail(`the key ${key.name} is an array: items gives the type of its elements`, nameSpan);
  }
  const values = k.entries.get('values')?.value;
  if (values) {
    if (values.kind !== 'array') {
      fail('values must be a list', values.span);
    } else {
      key.values = values.items.map(scalarText);
    }
  }
  if (key.types.includes('enum') && key.values.length === 0 && !partial) {
    fail(`the key ${key.name} is an enum: values lists what it may be`, nameSpan);
  }
  for (const b of ['min', 'max', 'above'] as const) {
    const v = k.entries.get(b)?.value;
    if (!v) {
      continue;
    }
    if (v.kind === 'integer' || v.kind === 'float' || v.kind === 'string') {
      key[b] = String(v.value);
    } else {
      fail(`${what}.${b} must be a number, key:<name> or package-version`, v.span);
    }
  }
  const required = k.entries.get('required')?.value;
  if (required) {
    if (required.kind === 'boolean') {
      key.required = required.value;
    } else if (required.kind === 'table' || required.kind === 'array') {
      key.requiredWhen = readConditions(k, 'required', fail, only);
    } else {
      fail('required must be true, false or conditions', required.span);
    }
  }
  const def = k.entries.get('default')?.value;
  if (def) {
    key.default = def.kind === 'string' ? `"${def.value}"` : scalarText(def);
    key.defaultValue = scalarText(def);
  }
  if (k.entries.has('family')) {
    key.family = str(k, 'family', what);
    if (!FAMILIES.includes(key.family)) {
      fail(`family must be operation, guarantee, contract or identity, not '${key.family}'`, k.entries.get('family')!.value.span);
    }
  }
  key.conditions = readConditions(k, 'with', fail, only);
  const valuesWith = k.entries.get('values-with')?.value;
  if (valuesWith) {
    if (valuesWith.kind !== 'array') {
      fail('values-with must be a list of tables', valuesWith.span);
    } else {
      for (const e of valuesWith.items) {
        if (e.kind !== 'table' || !e.entries.has('value') || !e.entries.has('with')) {
          fail('each entry of values-with needs value and with', e.span);
          continue;
        }
        only(e, 'an entry of values-with', ['value', 'with', 'code', 'message']);
        key.valuesWith.push({
          value: scalarText(e.entries.get('value')!.value), conditions: readConditions(e, 'with', fail, only),
          code: readCode(e, 'code', 'values-with', fail), message: str(e, 'message', 'values-with'),
        });
      }
    }
  }
  key.code = readCode(k, 'code', what, fail);
  if (k.entries.has('order')) {
    key.order = str(k, 'order', what);
    if (key.order !== 'increasing') {
      fail(`order is "increasing", not "${key.order}"`, k.entries.get('order')!.value.span);
    }
  }
  return key;
}

// --- resolving the extensions ----------------------------------------------------------------

/** A problem of a schema found by `resolve`: its file, and where. */
export interface SchemaProblem extends Finding {
  file: string;
}

const typesText = (types: string[]) => types.length === 1 ? `"${types[0]}"` : `[${types.map(t => `"${t}"`).join(', ')}]`;

/** A bound's magnitude, to compare two bounds of a key; -1 when it is not a number, a duration or a size. */
function boundMagnitude(key: KeySpec, text: string): number {
  if (full('-?[0-9]+(\\.[0-9]+)?', text)) {
    return parseFloat(text);
  }
  for (const ty of ['duration', 'size', 'rate']) {
    if (key.types.includes(ty)) {
      const m = magnitude(ty, text);
      if (m >= 0) {
        return m;
      }
    }
  }
  return -1;
}

/** Whether the bound `ext` keeps the base's `base` or tightens it: higher for a lower bound, lower for an upper one. */
function boundKept(key: KeySpec, base: string, ext: string, lower: boolean): boolean {
  if (!base || base === ext) {
    return true;
  }
  if (!ext) {
    return false;
  }
  const b = boundMagnitude(key, base);
  const e = boundMagnitude(key, ext);
  if (b < 0 || e < 0) {
    return false;
  }
  return lower ? e >= b : e <= b;
}

/**
 * The key `ext` of an extension, which describes again the base's key `base` of `[path]`: what it
 * does not write comes from the base; what it writes may add or tighten, never relax.
 */
function mergeKey(fail: (span: Span, message: string) => void, p: string, baseName: string, base: KeySpec, ext: KeySpec): void {
  const head = `${ext.name} in [${p}]`;
  const written = (a: string) => ext.written.includes(a);
  let tightens = false;
  if (written('default') && ext.defaultValue !== base.defaultValue) {
    fail(ext.span, `${head} changes ${baseName}'s default ("${base.defaultValue}"): an extension keeps the defaults of its base`);
  }
  if (written('about') && ext.about !== base.about) {
    fail(ext.span, `${head} changes ${baseName}'s about: an extension keeps the about of its base`);
  }
  if (written('type')) {
    if (ext.types.some(t => !base.types.includes(t))) {
      fail(ext.span, `${head} relaxes ${baseName}: type ${typesText(ext.types)} is wider than ${typesText(base.types)}`);
    }
    tightens ||= ext.types.length < base.types.length;
  } else {
    ext.types = base.types;
  }
  if (written('items')) {
    if (base.items && ext.items !== base.items) {
      fail(ext.span, `${head} relaxes ${baseName}: items "${ext.items}" is not "${base.items}"`);
    }
  } else {
    ext.items = base.items;
  }
  if (written('values')) {
    for (const v of ext.values) {
      if (base.values.length > 0 && !base.values.includes(v)) {
        fail(ext.span, `${head} relaxes ${baseName}: "${v}" is not among ${baseName}'s values (${base.values.map(b => `"${b}"`).join(', ')})`);
      }
    }
    tightens ||= base.values.length === 0 || ext.values.length < base.values.length;
  } else {
    ext.values = base.values;
  }
  for (const bound of ['min', 'max', 'above'] as const) {
    const b = base[bound];
    let e = ext[bound];
    if (!written(bound)) {
      e = b;
    } else if (!boundKept(ext, b, e, bound !== 'max')) {
      fail(ext.span, `${head} relaxes ${baseName}: ${bound} ${e} is ${bound === 'max' ? 'above' : 'below'} ${baseName}'s ${b}`);
    } else if (e !== b) {
      tightens = true;
    }
    ext[bound] = e;
  }
  if (written('required')) {
    if (base.required && !ext.required) {
      fail(ext.span, `${head} relaxes ${baseName}: it is required there`);
    }
    tightens ||= ext.required && !base.required;
  } else {
    ext.required = base.required;
  }
  if (written('pattern')) {
    if (base.pattern && ext.pattern !== base.pattern) {
      fail(ext.span, `${head} changes ${baseName}'s pattern: a pattern is added where ${baseName} has none, never replaced`);
    }
    tightens ||= !base.pattern;
  } else {
    ext.pattern = base.pattern;
  }
  if (written('renamed') || base.renamed) {
    if (ext.renamed !== base.renamed) {
      fail(ext.span, `${head} changes ${baseName}'s renamed: an extension keeps the old names of its base`);
    }
    ext.example = base.example;
  }
  ext.defaultValue = base.defaultValue;
  ext.default = base.default;
  ext.about = base.about;
  for (const [a, f] of [['rule', 'rule'], ['message', 'message'], ['malformed', 'malformed'], ['typed-by', 'typedBy'], ['family', 'family']] as const) {
    if (!written(a)) {
      ext[f] = base[f];
    }
  }
  ext.owner = baseName;
  ext.ofBase = true;
  ext.tightened = tightens || ext.conditions.length > 0 || ext.without.length > 0;
}

/**
 * The extensions of `schemas` resolved, in place: a schema that extends a base gets, for each table
 * it writes on the base's path, the base's keys with its own; a schema that does not extend the
 * base may not describe a base's table. The problems found, each with its schema's file.
 */
export function resolve(schemas: Schema[]): SchemaProblem[] {
  const problems: SchemaProblem[] = [];
  const bases = schemas.filter(b => b.isBase);
  for (const s of schemas) {
    const fail = (span: Span, message: string) => problems.push({ file: s.file, message, span, error: true });
    if (!s.extendsName) {
      if (s.isBase) {
        continue;
      }
      for (const t of s.tables) {
        for (const b of bases) {
          if (b.name !== s.name && b.tables.some(bt => bt.file === t.file && bt.segments.join('.') === t.segments.join('.'))) {
            fail(t.span, `[${t.segments.join('.')}] is ${b.name}'s: write extends = "${b.name}" at the top of the file to add to it`);
          }
        }
      }
      continue;
    }
    const base = schemas.find(b => b.name === s.extendsName);
    if (!base) {
      fail(s.extendsSpan, `extends names "${s.extendsName}", which is no schema of the standard library (${bases.map(b => b.name).join(', ')})`);
      continue;
    }
    if (base.extendsName) {
      fail(s.extendsSpan, `extends names "${base.name}", which itself extends "${base.extendsName}": one level only`);
      continue;
    }
    if (!base.isBase) {
      fail(s.extendsSpan, `extends names "${base.name}", which has [applies]: only a base schema is extended`);
      continue;
    }
    for (const t of s.tables) {
      const p = t.segments.join('.');
      const bt = base.tables.find(x => x.file === t.file && x.segments.join('.') === p);
      if (!bt) {
        if (!t.about) {
          fail(t.span, 'a [[table]] needs file, path, about and its [[table.key]]');
        }
        t.keys.forEach(k => completeKey(fail, k));
        continue;
      }
      t.onBase = true;
      t.baseKeys = bt.keys;
      t.about ||= bt.about;
      t.rule ||= bt.rule;
      if (Object.keys(t.names).length === 0) {
        t.names = bt.names;
        t.namesPatterns = bt.namesPatterns;
      }
      const merged: KeySpec[] = [];
      for (const bk of bt.keys) {
        const k = t.keys.find(x => x.name === bk.name);
        if (k) {
          mergeKey(fail, p, base.name, bk, k);
        }
        merged.push(k ?? bk);
      }
      for (const k of t.keys.filter(x => !bt.keys.some(b => b.name === x.name))) {
        completeKey(fail, k);
        merged.push(k);
      }
      t.keys = merged;
    }
  }
  return problems;
}

/** A key that is not the base's, in a schema that extends one: written whole. */
function completeKey(fail: (span: Span, message: string) => void, k: KeySpec): void {
  if (k.renamed) {
    return;
  }
  if (k.types.length === 0 || !k.about) {
    fail(k.span, 'a [[table.key]] needs name, type and about');
  } else if (k.types.includes('array') && !k.items) {
    fail(k.span, `the key ${k.name} is an array: items gives the type of its elements`);
  } else if (k.types.includes('enum') && k.values.length === 0) {
    fail(k.span, `the key ${k.name} is an enum: values lists what it may be`);
  }
}

/**
 * The problems of the schema `text` (its file `fileName`) as koloq would see it in the standard
 * library at `stdLib`: those of its reading, then those of its extension resolved against the
 * schemas shipped there (read again: `resolve` changes what it resolves), its own only.
 */
export function schemaProblems(text: string, fileName: string, stdLib: string | undefined): Finding[] {
  const read = readSchema(text, fileName);
  if (read.problems.length > 0 || !read.schema || !stdLib) {
    return read.problems;
  }
  const dir = path.join(stdLib, 'policy');
  let others: Schema[] = [];
  try {
    others = fs.readdirSync(dir).filter(f => f.endsWith('.schema.toml') && f !== fileName).sort()
      .map(f => readSchema(fs.readFileSync(path.join(dir, f), 'utf8'), f).schema).filter((s): s is Schema => !!s);
  } catch {
    // no standard library: the reading alone
  }
  return resolve([...others, read.schema]).filter(p => p.file === fileName);
}

/** The schemas the standard library at `stdLib` ships, read (those that do not read are left out); cached by their dates. */
let cache: { key: string; schemas: Schema[] } | undefined;
export function shippedSchemas(stdLib: string | undefined): Schema[] {
  // the integration tests give a standard library of their own (the extension host's process is theirs)
  stdLib = process.env.KQ_TEST_SCHEMA_STD_LIB || stdLib;
  if (!stdLib) {
    return [];
  }
  const dir = path.join(stdLib, 'policy');
  let files: string[];
  try {
    files = fs.readdirSync(dir).filter(f => f.endsWith('.schema.toml')).sort();
  } catch {
    return [];
  }
  const key = files.map(f => {
    try {
      return `${f}@${fs.statSync(path.join(dir, f)).mtimeMs}`;
    } catch {
      return f;
    }
  }).join('|') + `|${dir}`;
  if (cache?.key !== key) {
    const read = files.map(f => readSchema(fs.readFileSync(path.join(dir, f), 'utf8'), f).schema).filter((s): s is Schema => !!s);
    // a schema whose extension does not resolve is left out, as one that does not read
    const broken = new Set(resolve(read).map(p => p.file));
    cache = { key, schemas: read.filter(s => !broken.has(s.file)) };
  }
  return cache.schemas;
}

// --- checking a file -----------------------------------------------------------------------

/**
 * The schemas that apply to a package (2.19 rule 2): one of their `[applies] tables` is a
 * top-level table of its manifest, or its sources import one of their `modules` (or a module
 * under it); a schema whose `alone` tables only are written applies to those tables alone. The
 * base schemas (no `[applies]`) apply to a package with a runtime directory, last: an extension's
 * table on a base's path, which holds the base's keys with its own, is found first.
 */
export function applying(schemas: Schema[], manifest: TomlTable, imports: string[] = [], dir?: string, hasRuntime = false): Schema[] {
  const out: Schema[] = [];
  for (const s of schemas) {
    if (s.isBase) {
      continue;
    }
    if (s.appliesTables.some(t => manifest.entries.has(t)) || s.appliesModules.some(m => imports.some(i => i === m || i.startsWith(`${m}.`)))) {
      out.push(s);
      continue;
    }
    const alone = s.alone.filter(t => manifest.entries.has(t));
    // a [[file]] of `[applies] files` present in the package applies the schema to it alone
    const files = dir ? s.files.filter(f => s.appliesFiles.includes(f.kind) && fs.existsSync(path.join(dir, f.path))).map(f => f.kind) : [];
    if (alone.length > 0 || files.length > 0) {
      out.push({
        ...s, aloneOnly: true, files: s.files.filter(f => files.includes(f.kind)),
        tables: s.tables.filter(t => (t.file === 'manifest' && alone.includes(t.segments[0])) || files.includes(t.file)),
      });
    }
  }
  if (hasRuntime) {
    out.push(...schemas.filter(s => s.isBase));
  }
  return out;
}

/** Whether the package at `dir` has a runtime directory: `[runtime].dir`, `runtime` by default, `""` for none. */
export function hasRuntimeDir(manifest: TomlTable, dir: string | undefined): boolean {
  if (!dir) {
    return false;
  }
  const runtime = manifest.entries.get('runtime')?.value;
  const named = runtime?.kind === 'table' ? runtime.entries.get('dir')?.value : undefined;
  const runtimeDir = named?.kind === 'string' ? named.value : 'runtime';
  try {
    return runtimeDir !== '' && fs.statSync(path.join(dir, runtimeDir)).isDirectory();
  } catch {
    return false;
  }
}

/** A manifest's `[build].source-dir`, `src` by default. */
export function sourceDirOf(manifest: TomlTable): string {
  const build = manifest.entries.get('build')?.value;
  const dir = build?.kind === 'table' ? build.entries.get('source-dir')?.value : undefined;
  return dir?.kind === 'string' ? dir.value : 'src';
}

/** The modules the sources of the package at `dir` import (`[applies] modules`), read again after a few seconds. */
const importCache = new Map<string, { at: number; imports: string[] }>();
export function importsOf(dir: string | undefined, sourceDir = 'src'): string[] {
  if (!dir) {
    return [];
  }
  const cached = importCache.get(dir);
  if (cached && Date.now() - cached.at < 5000) {
    return cached.imports;
  }
  const found = new Set<string>();
  const walk = (d: string, depth: number) => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && depth < 8 && !e.name.startsWith('.')) {
        walk(p, depth + 1);
      } else if (e.name.endsWith('.kq')) {
        try {
          for (const m of fs.readFileSync(p, 'utf8').matchAll(/^\s*import\s+([A-Za-z_][\w.]*)/gm)) {
            found.add(m[1]);
          }
        } catch {
          // a file that went away
        }
      }
    }
  };
  walk(path.join(dir, sourceDir), 0);
  const imports = [...found].sort();
  importCache.set(dir, { at: Date.now(), imports });
  return imports;
}

const matches = (spec: string, actual: string) => spec === actual || (spec.startsWith('<') && spec.endsWith('>'));
const pathMatches = (spec: string[], actual: string[]) => spec.length === actual.length && spec.every((s, i) => matches(s, actual[i]));
const prefixMatches = (spec: string[], actual: string[]) => spec.length > actual.length && actual.every((a, i) => matches(spec[i], a));

/** The table of `schemas` that describes `p` in a file of `kind`, and the schema's name. */
export function describedTable(schemas: Schema[], kind: string, p: string[]): { table: TableSpec; owner: string } | undefined {
  for (const s of schemas) {
    const table = s.tables.find(t => t.file === kind && pathMatches(t.segments, p));
    if (table) {
      return { table, owner: s.name };
    }
  }
  return undefined;
}

function shown(p: string[]): string {
  return `[${p.map(x => /^[A-Za-z0-9_-]+$/.test(x) ? x : `"${x}"`).join('.')}]`;
}

function valueText(v: TomlValue): string {
  return v.kind === 'string' ? `"${v.value}"` : v.kind === 'boolean' || v.kind === 'integer' || v.kind === 'float' ? String(v.value)
    : v.kind === 'array' ? 'an array' : v.kind === 'datetime' ? v.value : 'a table';
}

const full = (pattern: string, text: string) => {
  try {
    return new RegExp(`^(?:${pattern})$`).test(text);
  } catch {
    return false;
  }
};

/** A duration in nanoseconds (the grammar of `time.span`, the VM's), a size in bytes, a rate per second; -1 when it does not read. */
export function magnitude(ty: string, text: string): number {
  const body = text.trim();
  if (ty === 'duration') {
    const ns = parseSpanNs(body);
    return ns === undefined ? -1 : Number(ns);
  }
  if (ty === 'size') {
    return sizeBytes(body);
  }
  if (ty !== 'rate') {
    return -1;
  }
  const slash = body.indexOf('/');
  if (slash <= 0) {
    return -1;
  }
  const per = ['s', 'min', 'h', 'd'].indexOf(body.slice(slash + 1));
  const number = body.slice(0, slash).trim();
  if (per < 0 || !full('[0-9]+(\\.[0-9]+)?', number)) {
    return -1;
  }
  return parseFloat(number) / [1, 60, 3600, 86400][per];
}

/**
 * A size as `kqvm --heap-size` reads one, in bytes: digits (a decimal point allowed), an optional
 * `K`, `M` or `G` in either case, always powers of 1024, then an optional `B`; -1 otherwise.
 */
function sizeBytes(text: string): number {
  let number = text;
  let factor = 1;
  if (number.endsWith('B') || number.endsWith('b')) {
    number = number.slice(0, -1);
  }
  for (const [unit, f] of [['K', 1024], ['M', 1048576], ['G', 1073741824]] as const) {
    if (number.endsWith(unit) || number.endsWith(unit.toLowerCase())) {
      number = number.slice(0, -1);
      factor = f;
      break;
    }
  }
  // more than 0, as the VM wants
  return full('[0-9]+(\\.[0-9]+)?', number) && parseFloat(number) > 0 ? parseFloat(number) * factor : -1;
}

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

/** Whether `v` has the type `ty` (2.19 rule 3). */
export function hasType(ty: string, v: TomlValue, key: KeySpec): boolean {
  switch (ty) {
    case 'bool': return v.kind === 'boolean';
    case 'int': return v.kind === 'integer';
    case 'float': case 'fraction': return v.kind === 'integer' || v.kind === 'float';
    case 'array': return v.kind === 'array';
    case 'value': return v.kind !== 'array' && v.kind !== 'table';
  }
  if (v.kind !== 'string') {
    return false;
  }
  const s = v.value;
  switch (ty) {
    case 'string': return !key.pattern || full(key.pattern, s);
    case 'enum': return key.values.includes(s);
    case 'duration': case 'size': case 'rate': return magnitude(ty, s) >= 0;
    case 'semver': return SEMVER.test(s);
    case 'name': return full('[a-z0-9_-]+(\\.[a-z0-9_-]+)*', s);
    case 'key': return full('[a-z][a-z0-9_]*', s);
    case 'module': return full('[a-z_][a-z0-9_]*(\\.[a-z_][a-z0-9_]*)*', s);
    // a class or a function of the package may be named relative to its module: `Basket`, `store.Basket`, `web.make`
    case 'class': return full('([a-z_][a-z0-9_]*\\.)*[A-Z][A-Za-z0-9_]*', s);
    case 'interface': return full('[a-z_][a-z0-9_]*(\\.[a-z_][a-z0-9_]*)*\\.[A-Z][A-Za-z0-9_]*', s);
    case 'member': return full('[a-z_][a-z0-9_]*(\\.[a-z_][a-z0-9_]*)*\\.[A-Z][A-Za-z0-9_]*\\.[a-z_][A-Za-z0-9_]*', s);
    case 'function': return full('([a-z_][a-z0-9_]*\\.)*[a-z_][A-Za-z0-9_]*', s);
    // a published name has the grammar of [[bus.actor]] name: each segment starts with a letter
    case 'target': return full('kam:[a-z][a-z0-9_-]*(\\.[a-z][a-z0-9_-]*)*', s) || full('ext:[a-z0-9_-]+(\\.[a-z0-9_-]+)*', s);
    case 'published': return full('kam:[a-z][a-z0-9_-]*(\\.[a-z][a-z0-9_-]*)*(\\.\\*)?', s);
  }
  return false;
}

/** How a type is shown in a message: `a duration ("15min")`. */
export const TYPE_SHOWN: Record<string, string> = {
  duration: 'a duration ("15min")', size: 'a size ("64M")', rate: 'a rate ("20/s")', semver: 'a version ("1.2.0")',
  fraction: 'a fraction in ]0, 1]', class: 'a class ("<module>.<Class>", or "<Class>" of the package\'s module)', interface: 'an interface ("<module>.<Interface>")',
  member: 'a member ("<module>.<Interface>.<member>")', function: 'a function ("<module>.<function>", or "<function>" of the package\'s module)',
  target: 'a target ("kam:<name>" or "ext:<name>")', published: 'a published name ("kam:<name>" or "kam:<prefix>.*")', name: 'a published name ("media.player")', key: 'a key ("retry_limit")',
  module: 'a module name', int: 'an integer', float: 'a number', bool: 'true or false', string: 'a string',
  enum: 'one of its values', array: 'an array', value: 'a value',
};

function boundValue(bound: string, ty: string, table: TomlTable): number {
  if (bound.startsWith('key:')) {
    const v = table.entries.get(bound.slice(4))?.value;
    return !v ? -1 : v.kind === 'integer' || v.kind === 'float' ? v.value : v.kind === 'string' ? magnitude(ty, v.value) : -1;
  }
  if (ty === 'duration' || ty === 'size' || ty === 'rate') {
    return magnitude(ty, bound);
  }
  return full('-?[0-9]+(\\.[0-9]+)?', bound) ? parseFloat(bound) : -1;
}

function numberOf(v: TomlValue, ty: string): number {
  return v.kind === 'integer' || v.kind === 'float' ? v.value : v.kind === 'string' ? magnitude(ty, v.value) : v.kind === 'array' ? v.items.length : -1;
}

class Walk {
  readonly findings: Finding[] = [];
  /** Only a base schema applies to the file: an unknown table or key is a warning, not an error. */
  lenient = false;
  /** The tables that hold the one checked, the closest last: a condition's `../<key>`, a route's interfaces. */
  readonly parents: TomlTable[] = [];
  /** The element of an array table being checked, as the messages name it (`[[bus.actor]] name = "cart"`), and the length of its path; '' outside one. */
  label = '';
  labelDepth = 0;
  /** The length of the path of the element of an array table being checked; 0 outside one. */
  elementDepth = 0;
  /** The file's lines, to tell a table declared by a header from one by dotted keys or inline (A.1 § 1.7); empty without the text. */
  lines: string[] = [];
  /** The governed file's name, as the messages name it (`security.toml`). */
  fileName = '';
  /** `unique`: the offset of each value already seen, by `<table path>\t<value>`. */
  readonly seen = new Map<string, number>();
  constructor(readonly kind: string, readonly schemas: Schema[], readonly manifest: TomlTable | undefined = undefined,
    readonly lineOf: (offset: number) => number | undefined = () => undefined) {}
  /** A table or a key no schema describes: a warning under a base schema alone, else an error. */
  unknown(span: Span, message: string, code = ''): void {
    if (this.lenient) {
      this.warning(span, message);
    } else {
      this.error(span, message, code);
    }
  }
  /** An error; inside an element of an array table, its message follows the element's name. */
  error(span: Span, message: string, code = ''): void {
    this.plainError(span, this.label ? `${this.label}: ${message}` : message, code);
  }
  /** An error whose message names its place itself (a route, a name declared twice). */
  plainError(span: Span, message: string, code: string): void {
    this.findings.push({ message, span, error: true, ...(code ? { code } : {}) });
  }
  warning(span: Span, message: string): void {
    this.findings.push({ message, span, error: false });
  }
}

/** A finding as koloq writes it: `error[KAM-E102]: <message>`, `warning: <message>`. */
export function findingText(f: Finding): string {
  return `${f.error ? 'error' : 'warning'}${f.code ? `[${f.code}]` : ''}: ${f.message}`;
}

const withMessage = (detail: string, key: KeySpec) => key.message ? `${detail}: ${key.message}` : detail;

/**
 * `published-by-package`, before compiling: the value of `ref.key`, "kam:<name>" or
 * "kam:<prefix>.*", is a name the manifest publishes, of any kind, or a prefix that covers one.
 * A package that publishes no name is told where the value belongs instead.
 */
function checkPublished(w: Walk, table: TomlTable, spec: TableSpec, ref: Reference): void {
  const v = table.entries.get(ref.key)?.value;
  if (!ref.key || v?.kind !== 'string' || !hasType('published', v, plainKey(ref.key))) {
    // not a published name: the key's type reports it
    return;
  }
  const code = ref.code || spec.code;
  const names = publishedNames(w.schemas, w.manifest).map(n => n.name);
  if (names.length === 0) {
    w.error(v.span, `the package publishes no name: the roles and the inspection of a name go in the ${w.fileName} of the package that publishes it`, code);
    return;
  }
  const name = v.value.slice('kam:'.length);
  if (name.endsWith('.*')) {
    const prefix = name.slice(0, -1);
    if (!names.some(n => n.startsWith(prefix))) {
      w.error(v.span, `the package publishes no name under ${v.value}`, code);
    }
  } else if (!names.includes(name)) {
    w.error(v.span, `the package publishes no name ${v.value}`, code);
  }
}

/**
 * The names the manifest publishes, by the `published-as` table of each schema (`[[bus.actor]]`):
 * an element's name (the table's `unique` key), its kind and its class, each written.
 */
export function publishedNames(schemas: Schema[], manifest: TomlTable | undefined): { name: string; kind: string; cls: string }[] {
  const out: { name: string; kind: string; cls: string }[] = [];
  for (const s of schemas) {
    const nameKey = s.publishedAs && s.tables.find(t => t.file === 'manifest' && t.segments.join('.') === s.publishedAs!.table.join('.'))?.unique;
    if (!s.publishedAs || !nameKey || !manifest) {
      continue;
    }
    let tables: TomlValue[] = [manifest];
    for (const seg of s.publishedAs.table) {
      const next: TomlValue[] = [];
      for (const t of tables) {
        const v = t.kind === 'table' ? (seg.startsWith('<') ? [...t.entries.values()].map(e => e.value) : [t.entries.get(seg)?.value]) : [];
        for (const x of v) {
          // an array table: each of its elements
          next.push(...(x?.kind === 'array' ? x.items : x ? [x] : []));
        }
      }
      tables = next;
    }
    for (const t of tables) {
      const [name, kind, cls] = [nameKey, s.publishedAs.kind, s.publishedAs.cls].map(k => {
        const v = t.kind === 'table' ? t.entries.get(k)?.value : undefined;
        return v?.kind === 'string' ? v.value : '';
      });
      if (name && kind && cls) {
        out.push({ name, kind, cls });
      }
    }
  }
  return out;
}

/** The place of `p` as a message names it: `[a.b]`; inside the element of an array table, '' for the element itself, its sub-table's path for one. */
function rel(w: Walk, p: string[]): string {
  if (!w.label || p.length < w.labelDepth) {
    return shown(p);
  }
  return p.slice(w.labelDepth).join('.');
}

/** ` in <place>`, or '' in the element itself. */
const inPlace = (w: Walk, p: string[]) => rel(w, p) ? ` in ${rel(w, p)}` : '';

/** The code of the errors of a key: its own, else its table's. */
const keyCode = (spec: TableSpec, key: KeySpec) => key.code || spec.code;

/** What a refused value written with the old prefix of a published name adds to its message. */
const oldPrefix = (v: TomlValue) => v.kind === 'string' && v.value.startsWith('cnx:') ? ' (the prefix of a published name is kam:, no longer cnx:)' : '';

/**
 * A string that does not match the key's pattern: the value named by what it is
 * (`the capability `*` is malformed: <why>`) when the schema says it, else the pattern itself.
 */
function patternFailure(where: string, key: KeySpec, v: TomlValue): string {
  if (key.malformed && v.kind === 'string') {
    return `the ${key.malformed} \`${v.value}\` is malformed: ${key.message || key.about}${oldPrefix(v)}`;
  }
  return withMessage(`${where} must match '${key.pattern}', not ${valueText(v)}${oldPrefix(v)}`, key);
}

function checkValue(w: Walk, p: string[], table: TomlTable, key: KeySpec, v: TomlValue, code = ''): void {
  const where = `${key.name}${inPlace(w, p)}`;
  let types = key.types;
  const typedBy = key.typedBy ? table.entries.get(key.typedBy)?.value : undefined;
  if (typedBy?.kind === 'string') {
    types = [typedBy.value];
  }
  const ty = types.find(t => hasType(t, v, key));
  if (!ty) {
    if (types.length === 1 && types[0] === 'string' && v.kind === 'string' && key.pattern) {
      w.error(v.span, patternFailure(where, key, v), code);
    } else if (types.length === 1 && types[0] === 'enum' && v.kind === 'string') {
      w.error(v.span, withMessage(`${valueText(v)} is not allowed for ${where} (${key.values.map(x => `"${x}"`).join(', ')})`, key), code);
    } else {
      w.error(v.span, withMessage(`${where} is ${types.map(t => TYPE_SHOWN[t] ?? t).join(' or ')}, not ${valueText(v)}${oldPrefix(v)}`, key), code);
    }
    return;
  }
  if (ty === 'array' && v.kind === 'array') {
    const bad = v.items.find(i => !hasType(key.items, i, key));
    if (bad) {
      if (key.items === 'string' && bad.kind === 'string' && key.pattern) {
        w.error(bad.span, patternFailure(`an element of ${where}`, key, bad), code);
        return;
      }
      w.error(bad.span, withMessage(`an element of ${where} is ${TYPE_SHOWN[key.items] ?? key.items}, not ${valueText(bad)}${oldPrefix(bad)}`, key), code);
      return;
    }
    if (key.order === 'increasing') {
      const j = v.items.findIndex((x, i) => i > 0 && numberOf(x, key.items) <= numberOf(v.items[i - 1], key.items));
      if (j > 0) {
        w.error(v.items[j].span, withMessage(`the elements of ${where} must be strictly increasing: ${valueText(v.items[j])} follows ${valueText(v.items[j - 1])}`, key), code);
        return;
      }
    }
  }
  const n = numberOf(v, ty);
  if (ty === 'fraction' && (n <= 0 || n > 1)) {
    w.error(v.span, withMessage(`${where} must be in ]0, 1], not ${valueText(v)}`, key), code);
    return;
  }
  if (['int', 'float', 'fraction', 'duration', 'size', 'rate', 'array'].includes(ty)) {
    const min = boundValue(key.min, ty, table);
    const max = boundValue(key.max, ty, table);
    const above = boundValue(key.above, ty, table);
    if (key.min && min >= 0 && n < min) {
      w.error(v.span, withMessage(`${where} must be at least ${key.min}, not ${valueText(v)}`, key), code);
    } else if (key.max && max >= 0 && n > max) {
      w.error(v.span, withMessage(`${where} must be at most ${key.max}, not ${valueText(v)}`, key), code);
    } else if (key.above && above >= 0 && n <= above) {
      w.error(v.span, withMessage(`${where} must be above ${key.above}, not ${valueText(v)}`, key), code);
    }
  }
}

/**
 * Whether the condition holds on `table`: a key not written takes its `default` (when the schema
 * gives one that is a value); `../<key>` reads the table that holds this one; `manifest` reads the
 * manifest, where `package.targets` not written is koloq's default, a program.
 */
function conditionHolds(w: Walk, c: Condition, table: TomlTable, spec: TableSpec): boolean {
  let holder: TomlTable | undefined = table;
  let name = c.key;
  let up = 0;
  if (c.manifest) {
    const parts = c.manifest.split('.');
    holder = w.manifest;
    for (const part of parts.slice(0, -1)) {
      const next: TomlValue | undefined = holder?.entries.get(part)?.value;
      holder = next?.kind === 'table' ? next : undefined;
    }
    name = parts[parts.length - 1];
  } else {
    while (name.startsWith('../')) {
      name = name.slice(3);
      up++;
    }
    if (up > 0) {
      if (w.parents.length < up) {
        return !!c.absent;
      }
      holder = w.parents[w.parents.length - up];
    }
  }
  const v = holder?.entries.get(name)?.value;
  let written = !!v;
  let text = '';
  let items: string[] = [];
  if (v) {
    if (v.kind === 'array') {
      items = v.items.map(scalarText);
    } else {
      text = scalarText(v);
    }
  } else if (c.manifest === 'package.targets') {
    written = true;
    items = ['kqx'];
  } else if (!c.manifest && up === 0) {
    const def = spec.keys.find(k => k.name === name)?.defaultValue ?? '';
    if (def && !def.startsWith('(')) {
      written = true;
      text = def;
    }
  }
  if (c.absent) {
    return !written;
  }
  return written && !(c.is && !c.is.includes(text)) && !(c.isNot && c.isNot.includes(text))
    && !(c.has && !items.includes(c.has)) && !(c.hasNot && items.includes(c.hasNot));
}

const allHold = (w: Walk, conditions: Condition[], table: TomlTable, spec: TableSpec) => conditions.every(c => conditionHolds(w, c, table, spec));

/** What a condition reads, as the messages name it: `kind`, `[mesh]`, `[package] targets`. */
function conditionSubject(c: Condition): string {
  if (!c.manifest) {
    return c.key.replace(/^(\.\.\/)+/, '');
  }
  const parts = c.manifest.split('.');
  return parts.length === 1 ? `[${parts[0]}]` : `[${parts.slice(0, -1).join('.')}] ${parts[parts.length - 1]}`;
}

const quotedOr = (values: string[]) => values.map(v => `"${v}"`).join(' or ');

/** A condition in words, for a hover: `` `kind` = "on-demand" or "actor-pool" ``, `` `[mesh]` not written ``. */
export function conditionShown(c: Condition): string {
  const subject = `\`${conditionSubject(c)}\``;
  if (c.absent) {
    return `${subject} not written`;
  }
  const parts = [c.is && `${subject} = ${quotedOr(c.is)}`, c.isNot && `${subject} other than ${quotedOr(c.isNot)}`,
    c.has && `"${c.has}" in ${subject}`, c.hasNot && `no "${c.hasNot}" in ${subject}`].filter(x => x);
  return parts.length ? parts.join(' and ') : subject;
}

/** Why a key or a table is refused when the condition `c` does not hold. */
function conditionFailure(c: Condition): string {
  const subject = conditionSubject(c);
  if (c.absent) {
    return `is not allowed with ${subject}`;
  }
  if (c.hasNot) {
    return `is not allowed with "${c.hasNot}" in ${subject}`;
  }
  if (c.has) {
    return `has no effect without "${c.has}" in ${subject}`;
  }
  if (c.is) {
    return `has no effect without ${subject} = ${quotedOr(c.is)}`;
  }
  if (c.isNot) {
    return `has no effect without ${subject} other than ${quotedOr(c.isNot)}`;
  }
  return `has no effect without ${subject}`;
}

/** The keys `spec` describes, by the schema that describes them: `runtime: limit, when_full; mesh: monitor`. */
function keysByOwner(spec: TableSpec, owner: string): string {
  const groups = new Map<string, string[]>();
  // an old name is refused, never proposed
  for (const key of spec.keys.filter(k => !k.renamed)) {
    const who = key.owner || owner;
    groups.set(who, [...(groups.get(who) ?? []), key.name]);
  }
  return [...groups].map(([who, names]) => `${who}: ${names.join(', ')}`).join('; ');
}

/** The keys a table allows, for an unknown key under a schema that codes it: `name, class, kind`. */
const allowed = (spec: TableSpec) => spec.keys.filter(k => !k.renamed && !k.name.startsWith('<')).map(k => k.name).join(', ');

/**
 * Whether the schema judges the value of `key`: a key of the base is judged by the runtime's own
 * checks (format.ts, with the VM's messages), unless an extension tightens it, and then only a
 * value the base accepts (the fault the base sees is reported once, by those checks).
 */
function judged(w: Walk, spec: TableSpec, key: KeySpec, table: TomlTable, v: TomlValue): boolean {
  if (!key.ofBase) {
    return !key.renamed;
  }
  if (!key.tightened) {
    return false;
  }
  const base = spec.baseKeys.find(b => b.name === key.name);
  if (!base) {
    return true;
  }
  const scratch = new Walk(w.kind, w.schemas);
  checkValue(scratch, spec.segments, table, base, v);
  return scratch.findings.length === 0;
}

function checkTable(w: Walk, p: string[], table: TomlTable, spec: TableSpec, owner: string, at: Span): void {
  for (const c of spec.conditions) {
    if (!conditionHolds(w, c, table, spec)) {
      w.error(at, `${rel(w, p) || shown(p)} ${spec.message || conditionFailure(c)}`, spec.code);
    }
  }
  for (const ref of spec.references) {
    if (ref.check === 'route' && allHold(w, ref.conditions, table, spec)) {
      checkRoute(w, table, spec, ref);
    } else if (ref.check === 'published-by-package' && allHold(w, ref.conditions, table, spec)) {
      checkPublished(w, table, spec, ref);
    }
  }
  const unknownCode = w.schemas.find(s => s.name === owner)?.codes.unknownKey ?? '';
  // a key the author names (`<attribute>`): its name typed by `names`, its value by the key
  const named = spec.keys.find(x => x.name.startsWith('<'));
  for (const [k, e] of table.entries) {
    const child = e.value;
    const key = spec.keys.find(x => x.name === k);
    if ((child.kind === 'table' || child.kind === 'array') && !key) {
      w.parents.push(table);
      const walked = walkChild(w, [...p, k], child, e.keySpan);
      w.parents.pop();
      if (walked) {
        continue;
      }
    }
    if (key) {
      if (judged(w, spec, key, table, child)) {
        checkValue(w, p, table, key, child, keyCode(spec, key));
      }
    } else if (named) {
      const type = spec.names[named.name.slice(1, -1)];
      if (type && !hasType(type, { kind: 'string', value: k, span: e.keySpan }, plainKey(k))) {
        w.error(e.keySpan, `the key '${k}' of ${shown(p)} is not ${TYPE_SHOWN[type] ?? type}`, keyCode(spec, named));
      } else {
        checkValue(w, p, table, named, child, keyCode(spec, named));
      }
    } else if (unknownCode) {
      w.unknown(e.keySpan, `unknown key \`${k}\`${inPlace(w, p)}; allowed: ${allowed(spec)}`, unknownCode);
    } else {
      w.unknown(e.keySpan, `unknown key '${k}' in ${shown(p)} (${keysByOwner(spec, owner)})`);
    }
  }
  for (const key of spec.keys.filter(x => !x.name.startsWith('<'))) {
    if (key.ofBase && !key.tightened) {
      // the runtime's own checks judge a key of the base
      continue;
    }
    const code = keyCode(spec, key);
    const e = table.entries.get(key.name);
    const needed = key.required || (key.requiredWhen.length > 0 && allHold(w, key.requiredWhen, table, spec));
    if (needed && !e) {
      w.error(at, withMessage(`${rel(w, p) ? `${rel(w, p)} ` : ''}needs ${key.name} (${key.about})`, key), code);
    }
    if (!e) {
      continue;
    }
    for (const c of key.conditions) {
      if (!conditionHolds(w, c, table, spec)) {
        w.error(e.keySpan, withMessage(`${key.name}${inPlace(w, p)} ${conditionFailure(c)}`, key), code);
      }
    }
    for (const other of key.without) {
      if (table.entries.has(other)) {
        w.error(e.keySpan, withMessage(`${key.name} and ${other}${inPlace(w, p)} are not written together`, key), code);
      }
    }
    const text = scalarText(e.value);
    for (const vw of key.valuesWith.filter(x => x.value === text)) {
      for (const c of vw.conditions) {
        if (!conditionHolds(w, c, table, spec)) {
          w.error(e.keySpan, `${key.name} = "${text}"${inPlace(w, p)} ${vw.message || conditionFailure(c)}`, vw.code || code);
        }
      }
    }
  }
  for (const group of spec.oneOf) {
    const written = group.filter(g => table.entries.has(g));
    if (written.length > 1) {
      w.error(at, `${written.join(' and ')}${inPlace(w, p)} are not written together`, spec.code);
    }
  }
}

/** `unique`: the element's value of the key, not already that of another element of the table. */
function checkUnique(w: Walk, element: TomlTable, spec: TableSpec, owner: string): void {
  const e = spec.unique ? element.entries.get(spec.unique) : undefined;
  if (!e) {
    return;
  }
  const value = scalarText(e.value);
  const mark = `${spec.segments.join('.')}\t${value}`;
  const first = w.seen.get(mark);
  if (first === undefined) {
    w.seen.set(mark, e.keySpan[0]);
    return;
  }
  const line = w.lineOf(first);
  w.plainError(e.keySpan, `the ${spec.unique} \`${value}\` is already declared ${line === undefined ? 'above' : `at line ${line}`}`,
    w.schemas.find(s => s.name === owner)?.codes.common ?? '');
}

/** `route`: the route of an HTTP exposure, `"<METHOD> <path>"`: no parameter named twice, a member of an exposed interface, and `{key}` where `keyed` holds, never elsewhere. */
function checkRoute(w: Walk, table: TomlTable, spec: TableSpec, ref: Reference): void {
  const e = table.entries.get(ref.key);
  if (e?.value.kind !== 'string') {
    return;
  }
  const route = e.value.value;
  const code = ref.code || spec.code;
  const names: string[] = [];
  for (let start = route.indexOf('{'); start >= 0; start = route.indexOf('{', start + 1)) {
    const end = route.indexOf('}', start + 1);
    if (end < 0) {
      w.plainError(e.value.span, `route ${route}: a parameter is not closed by }`, code);
      return;
    }
    const name = route.slice(start + 1, end);
    if (names.includes(name)) {
      w.plainError(e.value.span, `route ${route}: the parameter {${name}} is named twice`, code);
    }
    names.push(name);
    start = end;
  }
  // the member the route reaches, of an interface the parent table exposes
  const parent = w.parents[w.parents.length - 1];
  if (parent) {
    const exposed = [...parent.entries.values()].flatMap(x => x.value.kind === 'array' ? x.value.items : [])
      .filter(i => i.kind === 'string').map(i => (i as { value: string }).value);
    for (const memberKey of ['message', 'signal']) {
      const m = table.entries.get(memberKey);
      if (m?.value.kind === 'string') {
        const parts = m.value.value.split('.');
        if (parts.length > 1 && !exposed.includes(parts.slice(0, -1).join('.'))) {
          w.plainError(m.value.span, `route ${route}: ${memberKey} ${m.value.value} is not of an interface the name exposes`, code);
        }
      }
    }
  }
  if (ref.keyed.length === 0) {
    return;
  }
  const keyed = allHold(w, ref.keyed, table, spec);
  if (keyed && !names.includes('key')) {
    const under = ref.keyed.filter(c => c.is).map(c => `${conditionSubject(c)} = ${quotedOr(c.is!)}`).join(' and ');
    w.plainError(e.value.span, `route ${route}: the path needs {key}, the actor's key, under ${under}`, code);
  } else if (!keyed && names.includes('key')) {
    w.plainError(e.value.span, `route ${route}: {key} is refused: the URL of this name carries no actor's key`, code);
  }
}

/** A key with nothing but a name, to type a name the author writes. */
function plainKey(name: string): KeySpec {
  return { name, types: [], items: '', values: [], pattern: '', min: '', max: '', above: '', required: false, requiredWhen: [], defaultValue: '', family: '',
    conditions: [], valuesWith: [], order: '', code: '', without: [], typedBy: '', about: '', message: '', malformed: '', rule: '', renamed: '', example: '', owner: '', ofBase: false,
    tightened: false, written: [], span: [0, 0] };
}

/** The last segment of `p`, when it is a `<…>` one, checked against the type and pattern `names` gives it. */
function checkSegments(w: Walk, p: string[], spec: TableSpec, at: Span): void {
  const i = spec.segments.length - 1;
  const seg = spec.segments[i];
  if (i < 0 || i >= p.length || !seg.startsWith('<')) {
    return;
  }
  const name = seg.slice(1, -1);
  const type = spec.names[name];
  const pattern = spec.namesPatterns[name] ?? '';
  if (type && !hasType(type, { kind: 'string', value: p[i], span: at }, plainKey(p[i]))) {
    w.error(at, `the name '${p[i]}' in ${shown(p)} is not ${TYPE_SHOWN[type] ?? type}`, spec.code);
  } else if (type && pattern && !full(pattern, p[i])) {
    w.error(at, `the name '${p[i]}' in ${shown(p)} does not match '${pattern}'`, spec.code);
  }
}

function walkChild(w: Walk, p: string[], value: TomlValue, at: Span): boolean {
  const found = describedTable(w.schemas, w.kind, p);
  if (found) {
    checkSegments(w, p, found.table, at);
    if (found.table.repeated && value.kind === 'array') {
      for (const item of value.items) {
        if (item.kind === 'table') {
          checkHeader(w, p, item.span, true, found.owner);
          checkUnique(w, item, found.table, found.owner);
          const [label, depth, elementDepth] = [w.label, w.labelDepth, w.elementDepth];
          const unique = found.table.unique ? item.entries.get(found.table.unique)?.value : undefined;
          if (found.table.unique) {
            w.label = `[${shown(p)}]${unique?.kind === 'string' ? ` ${found.table.unique} = "${unique.value}"` : ''}`;
            w.labelDepth = p.length;
          }
          w.elementDepth = p.length;
          checkTable(w, p, item, found.table, found.owner, item.span);
          [w.label, w.labelDepth, w.elementDepth] = [label, depth, elementDepth];
        }
      }
      return true;
    }
    if (value.kind === 'table') {
      checkHeader(w, p, value.span, false, found.owner);
      checkTable(w, p, value, found.table, found.owner, at);
      return true;
    }
    return false;
  }
  if (value.kind === 'table' && w.schemas.some(s => s.tables.some(t => t.file === w.kind && prefixMatches(t.segments, p)))) {
    for (const [k, e] of value.entries) {
      if (!walkChild(w, [...p, k], e.value, e.keySpan)) {
        w.unknown(e.keySpan, `unknown table ${shown([...p, k])} (${suggestion(w.schemas, w.kind, [...p, k])})`, unknownTableCode(w, [...p, k]));
      }
    }
    return true;
  }
  return false;
}

/**
 * Whether the table at `offset` is declared by a header (`[a.b]`, `[[a.b]]`, spaces before it
 * allowed), as koloq tells it: by its line, which a header begins with `[`; a table declared by
 * dotted keys or inline begins at a key, never at `[`.
 */
function isHeader(w: Walk, offset: number): boolean {
  const line = w.lineOf(offset);
  return line !== undefined && line > 0 && line <= w.lines.length && w.lines[line - 1].trim().startsWith('[');
}

/**
 * The common rules of a schema's TOML files on a table its header declares (Actor Mesh annex A.1
 * § 1.7, rules 17 and 18): two levels at most, and no sub-table under an element of an array
 * table: what details an element is written as dotted keys or inline values. The manifest only:
 * the descriptors and security.toml keep the forms their schemas give; a schema without a code
 * for its common rules (koloq's own) keeps TOML's forms.
 */
function checkHeader(w: Walk, p: string[], span: Span, repeated: boolean, owner: string): void {
  const code = w.schemas.find(s => s.name === owner)?.codes.common ?? '';
  if (w.kind !== 'manifest' || !code || !isHeader(w, span[0])) {
    return;
  }
  const place = repeated ? `[${shown(p)}]` : shown(p);
  if (w.elementDepth > 0 && p.length > w.elementDepth) {
    w.plainError(span, `${place}: an element of [${shown(p.slice(0, w.elementDepth))}] has no sub-table: `
      + `write ${p.slice(w.elementDepth).join('.')}.<key> = … in the element, or an inline value`, code);
  } else if (p.length > 2) {
    w.plainError(span, `${place}: a header has two levels at most: write the rest as dotted keys of ${shown(p.slice(0, 2))}`, code);
  }
}

/** The code of an unknown table: that of the first schema that applies and names one. */
function unknownTableCode(w: Walk, p: string[]): string {
  return w.schemas.find(s => s.codes.unknownTable
    && (p.length === 1 || s.tables.some(t => t.file === w.kind && t.segments.length > 0 && matches(t.segments[0], p[0]))))?.codes.unknownTable ?? '';
}

/** Two names one edit apart. */
function close(a: string, b: string): boolean {
  if (a === b) {
    return false;
  }
  const [x, y] = a.length <= b.length ? [a, b] : [b, a];
  if (y.length - x.length > 1) {
    return false;
  }
  let i = 0, j = 0, edits = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      i++;
      j++;
    } else {
      if (++edits > 1) {
        return false;
      }
      if (x.length === y.length) {
        i++;
      }
      j++;
    }
  }
  return edits + (y.length - j) + (x.length - i) <= 1;
}

function suggestion(schemas: Schema[], kind: string, p: string[]): string {
  // the base first: `neither runtime's nor mesh's`; only the schemas that describe a table of that kind of file
  const names: string[] = [];
  for (const baseFirst of [true, false]) {
    for (const s of schemas) {
      if (s.isBase === baseFirst && !names.includes(s.name) && (kind === 'manifest' || s.tables.some(t => t.file === kind))) {
        names.push(s.name);
      }
    }
  }
  const wanted = p[p.length - 1];
  for (const s of schemas) {
    for (const t of s.tables) {
      if (t.file === kind && t.segments.length === p.length) {
        const last = t.segments[t.segments.length - 1];
        if (!last.startsWith('<') && close(last, wanted)) {
          return `${s.name}: did you mean ${shown([...p.slice(0, -1), last])}?`;
        }
      }
    }
  }
  if (kind === 'manifest') {
    return `neither koloq's nor ${names.join('\'s nor ')}'s`;
  }
  if (kind === 'descriptor') {
    return names.length === 1 ? `not ${names[0]}'s` : `neither ${names.join('\'s nor ')}'s`;
  }
  return `not a table of ${names.join('\'s nor ')}'s`;
}

/**
 * A governed file checked (2.19 rules 4, 5): `root` the file parsed, of the kind `kind`; `known`
 * the tables koloq reads itself. With a schema that applies, a table nobody knows is an error, a
 * described one is checked; a table only a schema that does not apply describes is a warning. A
 * descriptor is governed by the base schema: an unknown table or key there is a warning, unless
 * a schema that extends the base applies. Returns the findings and the top-level tables they
 * concern (left to this check), and whether a base schema applied (its checks replace the format's hints).
 */
export function checkFile(kind: string, root: TomlTable, known: string[], schemas: Schema[], manifest: TomlTable | undefined, imports: string[] = [], dir?: string,
  hasRuntime = manifest ? hasRuntimeDir(manifest, dir) : false, text?: string): { findings: Finding[]; handled: Set<string>; based: boolean } {
  const handled = new Set<string>();
  const apply = manifest ? applying(schemas, manifest, imports, dir, hasRuntime) : [];
  const others = schemas.filter(s => !s.isBase && !apply.some(a => a.name === s.name));
  const strict = (kind !== 'manifest' && kind !== 'descriptor' && apply.length > 0)
    || apply.some(s => (!s.aloneOnly && !s.isBase) || (s.isBase && kind === 'descriptor'));
  const extended = apply.some(s => s.extendsName && !s.aloneOnly);
  const why = `the package declares none of ${others.flatMap(s => s.appliesTables.map(t => `[${t}]`)).join(', ')}`;
  const w = new Walk(kind, apply, manifest, lineIn(text));
  w.lines = text?.split('\n') ?? [];
  w.lenient = kind === 'descriptor' && !extended;
  for (const [k, e] of root.entries) {
    if (known.includes(k)) {
      // a table koloq knows: its own checks judge it; a schema may say where it is allowed
      const found = describedTable(apply, kind, [k]);
      for (const c of found?.table.conditions ?? []) {
        if (!conditionHolds(w, c, e.value.kind === 'table' ? e.value : { kind: 'table', entries: new Map(), span: e.keySpan, inline: false }, found!.table)) {
          w.error(e.keySpan, `${shown([k])} ${found!.table.message || conditionFailure(c)}`, found!.table.code);
        }
      }
      continue;
    }
    if (apply.length > 0 && walkChild(w, [k], e.value, e.keySpan)) {
      handled.add(k);
      continue;
    }
    if (others.some(s => s.tables.some(t => t.file === kind && t.segments.length > 0 && matches(t.segments[0], k)))) {
      w.warning(e.keySpan, `${shown([k])} has no effect: ${why}`);
      handled.add(k);
    } else if (strict) {
      w.unknown(e.keySpan, `unknown table ${shown([k])} (${suggestion(apply, kind, [k])})`, unknownTableCode(w, [k]));
      handled.add(k);
    }
  }
  return { findings: w.findings, handled, based: apply.some(s => s.isBase && s.tables.some(t => t.file === kind)) };
}

/**
 * A file a schema governs whole (`[[file]]`, 2.19 rule 2), checked against the schemas that
 * govern it in the package of `owner`: those that apply to the package, and those whose
 * `[applies] files` names its kind, which apply to it alone (its presence suffices). Every
 * table of the file must be described. Undefined when no schema governs a file at `relative`.
 */
export function checkGovernedFile(relative: string, root: TomlTable, schemas: Schema[], owner: { root: TomlTable; dir: string }, text?: string): Finding[] | undefined {
  const apply = applying(schemas, owner.root, importsOf(owner.dir, sourceDirOf(owner.root)), owner.dir);
  const governing: Schema[] = [];
  let kind = '';
  for (const s of apply) {
    const spec = s.files.find(f => path.normalize(f.path) === path.normalize(relative));
    if (spec) {
      governing.push(s);
      kind = spec.kind;
    }
  }
  if (governing.length === 0) {
    return undefined;
  }
  const w = new Walk(kind, governing, owner.root, lineIn(text));
  w.lines = text?.split('\n') ?? [];
  w.fileName = path.basename(relative);
  for (const [k, e] of root.entries) {
    if (!walkChild(w, [k], e.value, e.keySpan)) {
      w.unknown(e.keySpan, `unknown table ${shown([k])} (${suggestion(governing, kind, [k])})`, unknownTableCode(w, [k]));
    }
  }
  return w.findings;
}

/** The line (from 1) of an offset of `text`, for a message that names another line; undefined without the text. */
function lineIn(text: string | undefined): (offset: number) => number | undefined {
  return offset => text === undefined ? undefined : text.slice(0, offset).split('\n').length;
}

/** The manifest of the package a file at `file` belongs to: the nearest `koloq.toml` above it, parsed, and its directory. */
export function manifestOf(file: string): { root: TomlTable; dir: string } | undefined {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'koloq.toml');
    if (fs.existsSync(candidate)) {
      try {
        return { root: parseToml(fs.readFileSync(candidate, 'utf8')).root, dir };
      } catch {
        return undefined;
      }
    }
    if (path.dirname(dir) === dir) {
      return undefined;
    }
  }
}
