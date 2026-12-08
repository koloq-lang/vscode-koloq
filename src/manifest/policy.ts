// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { resolveToolchain } from '../build/resolver';
import { parseToml, Span, TomlTable, TomlValue } from './toml';

/**
 * A compilation policy, `<name>.policy.toml` (language specification chapter 16, koloq 2.17):
 * its checks as you type, with the compiler's messages (`KQC-E377`), completion and hover, as
 * the compiler's reader (`toolchain/kqtc/policy/policy.kq`) and koloq's reader of
 * `[[packages.binary]]` (`toolchain/kqtc/pkg/policy/policy.kq`) accept it. A change of
 * either reader is a change here.
 */

/** The language of `*.policy.toml`. */
export const POLICY_LANGUAGE = 'koloq-policy';

/** The diagnostic code of a policy that is not valid. */
export const INVALID_POLICY = 'KQC-E377';

export interface PolicyKey {
  name: string;
  doc: string;
  /** The value written when the key is completed, as a snippet. */
  insert: string;
  /** The values a string takes. */
  values?: string[];
}

export const EFFECTS = ['allow', 'deny', 'host', 'replace'];
export const VOCABULARY: Record<string, string[]> = {
  construction: ['module-var', 'nondeterministic-val-initializer'],
  type: ['pointer'],
  conversion: ['int-to-pointer'],
};
export const DERIVED_REQUIREMENTS = ['portable-fields', 'no-exclusive-fields', 'no-frozen-fields', 'implements-actor-interface', 'no-argument-constructor', 'exported'];

const VOCABULARY_DOCS: Record<string, string> = {
  'module-var': 'A `var` of the program or of a module; a `val` is not refused.',
  'nondeterministic-val-initializer': 'A module `val` whose initializer calls anything but a deterministic native.',
  pointer: 'A `pointer<T>` written anywhere.',
  'int-to-pointer': 'The `cast` of an integer to a pointer, which the language refuses already (`KQC-E230`): it names the intent of a policy.',
};

const EFFECT_DOCS: Record<string, string> = {
  allow: 'Permitted; a trust boundary of the deduction: what it imports is not judged.',
  host: 'Permitted, the host serves it; a trust boundary of the deduction.',
  deny: 'Refused (`KQC-E376`), with its `message`.',
  replace: 'Refused, with its `message` and what replaces it, `use`.',
};

const TOP_KEYS: PolicyKey[] = [
  { name: 'format', doc: 'The format of the file: `1`. Required.', insert: '1' },
  { name: 'name', doc: 'The policy\'s name in diagnostics, `[a-z0-9][a-z0-9_-]*`. Required; two policies of one name cannot apply together.', insert: '"$1"' },
  { name: 'about', doc: 'A sentence saying what the policy is for.', insert: '"$1"' },
];

const CODE_KEYS: PolicyKey[] = [
  { name: 'default', doc: 'What happens to a module no rule names: `"allow"` (the default; the policy is a list of refusals) or `"deny"` (a list of permissions).', insert: '"${1|allow,deny|}"', values: ['allow', 'deny'] },
  { name: 'deduce', doc: 'With `default = "deny"`: a module no rule names is permitted when everything its library imports is, judged the same way. Default `false`.', insert: '${1|true,false|}' },
];

const RULE_KEYS: PolicyKey[] = [
  { name: 'target', doc: 'A dotted name: a module (`fs`), a sub-module (`net.http`), a declaration (`log.FileSink`, `lang.ffi.load`, `io.file.File.write`), a method a library adds to a type of the language (`string.find`), or a module and every module under it (`net.*`). Required. In one policy, the most precise rule wins.', insert: '"$1"' },
  { name: 'effect', doc: '`allow`, `host`, `deny` or `replace`. Required.', insert: '"${1|deny,replace,allow,host|}"', values: EFFECTS },
  { name: 'message', doc: 'The reason, shown as written in the refusal. Required for `deny` and `replace`.', insert: '"$1"' },
  { name: 'use', doc: 'What to use instead, shown as `help: use <use>`. Required for `replace`, allowed for `deny`.', insert: '"$1"' },
  { name: 'exceptions', doc: 'The modules the rule does not apply to, nor to the modules nested in them.', insert: '["$1"]' },
];

const GENERIC_KEYS = (table: string): PolicyKey[] => [
  { name: 'name', doc: `The notion refused: ${VOCABULARY[table].map(v => `\`${v}\``).join(', ')}. Required.`, insert: `"\${1|${VOCABULARY[table].join(',')}|}"`, values: VOCABULARY[table] },
  { name: 'message', doc: 'The reason, shown as written in the refusal. Required.', insert: '"$1"' },
  { name: 'use', doc: 'What to use instead, shown as `help: use <use>`.', insert: '"$1"' },
];

const DERIVED_DOCS: Record<string, string> = {
  'portable-fields': 'Every field is portable, unless it is `transient` or `static`.',
  'no-exclusive-fields': 'No field holds an `exclusive` instance.',
  'implements-actor-interface': 'The class implements an actor interface.',
  'no-argument-constructor': 'Its constructor is the only one, without arguments.',
  exported: 'The class is exported.',
  'no-frozen-fields': 'No field of a `frozen T` type, unless it is `transient`.',
};

const DERIVED_KEYS: PolicyKey[] = [
  { name: 'base', doc: 'A type (`acme.Entity`): the rules apply to every class of the unit derived from it, at any depth. Required.', insert: '"$1"' },
  { name: 'message', doc: 'The reason, shown as written in the refusal. Required.', insert: '"$1"' },
  ...DERIVED_REQUIREMENTS.map(r => ({ name: r, doc: `${DERIVED_DOCS[r]} A boolean.`, insert: 'true' })),
];

const EXPORTS_KEYS: PolicyKey[] = [
  { name: 'actor-classes-derive-from', doc: 'A type every exported actor class derives from.', insert: '"$1"' },
  { name: 'actor-classes-implement-actor-interface', doc: 'Every exported actor class implements an actor interface. A boolean.', insert: 'true' },
  { name: 'message', doc: 'The reason, shown as written in the refusal. Required.', insert: '"$1"' },
];

const BINARY_KEYS: PolicyKey[] = [
  { name: 'name', doc: 'The package trusted without its sources. Required.', insert: '"$1"' },
  { name: 'version', doc: 'A version requirement (koloq 2.4) the package must meet.', insert: '"${1:1.0}"' },
  { name: 'checksum', doc: 'The `sha256:` of its `.kqp` or of the global library.', insert: '"sha256:$1"' },
  { name: 'about', doc: 'Why it is trusted.', insert: '"$1"' },
];

const PACKAGES_KEYS: PolicyKey[] = [
  { name: 'when', doc: '`"lock"` (the default): every resolution judges the graph before writing the lock, and `koloq policy check` judges the lock; `"check"`: `koloq policy check` only.', insert: '"${1|lock,check|}"', values: ['lock', 'check'] },
];
const LICENSES_KEYS: PolicyKey[] = [
  { name: 'allow', doc: 'The licenses permitted, SPDX expressions (`"MIT"`, `"Apache-2.0"`, `"LicenseRef-acme"`). A package\'s license, its manifest\'s `license`, is evaluated whole: `OR` is a choice, `AND` requires each part. Required.', insert: '["$1"]' },
  { name: 'unlicensed', doc: 'A package without a license: `"deny"` (the default), `"warn"` or `"allow"`.', insert: '"${1|deny,warn,allow|}"', values: ['deny', 'warn', 'allow'] },
];
const EXCEPTION_KEYS: PolicyKey[] = [
  { name: 'package', doc: 'The package the exception is for. Required.', insert: '"$1"' },
  { name: 'allow', doc: 'The licenses permitted for it, SPDX expressions. Required.', insert: '["$1"]' },
  { name: 'reason', doc: 'Why. Required.', insert: '"$1"' },
];
const SOURCES_KEYS: PolicyKey[] = [
  { name: 'indexes', doc: 'The only indexes a dependency may come from (`koloq`: the official one).', insert: '["$1"]' },
  { name: 'git', doc: 'The only prefixes a git dependency\'s URL may start with; `[]`: no git dependency.', insert: '["${1:https://}"]' },
  { name: 'path', doc: 'A path dependency: `"any"` (the default), `"workspace"` (under the project\'s directory) or `"none"`.', insert: '"${1|any,workspace,none|}"', values: ['any', 'workspace', 'none'] },
];
const BAN_KEYS: PolicyKey[] = [
  { name: 'name', doc: 'The package banned. Required.', insert: '"$1"' },
  { name: 'versions', doc: 'A version range (koloq 3.2); without it, every version.', insert: '"${1:<1.0.0}"' },
  { name: 'reason', doc: 'Why, shown in the refusal. Required.', insert: '"$1"' },
  { name: 'use', doc: 'The replacement, shown as `help: use <use>`.', insert: '"$1"' },
];
const DUPLICATES_KEYS: PolicyKey[] = [
  { name: 'effect', doc: 'Two versions of one package in the graph: `"deny"`, `"warn"` (the default) or `"allow"`.', insert: '"${1|deny,warn,allow|}"', values: ['deny', 'warn', 'allow'] },
];
const YANKED_KEYS: PolicyKey[] = [
  { name: 'effect', doc: 'A version its index has yanked: `"deny"` or `"warn"` (the default).', insert: '"${1|deny,warn|}"', values: ['deny', 'warn'] },
];

/** The keys of each table, by its header path. */
const TABLE_KEYS: Record<string, PolicyKey[]> = {
  '': TOP_KEYS,
  code: CODE_KEYS,
  'code.rule': RULE_KEYS,
  'code.construction': GENERIC_KEYS('construction'),
  'code.type': GENERIC_KEYS('type'),
  'code.conversion': GENERIC_KEYS('conversion'),
  'code.derived': DERIVED_KEYS,
  'code.exports': EXPORTS_KEYS,
  packages: PACKAGES_KEYS,
  'packages.licenses': LICENSES_KEYS,
  'packages.licenses.exceptions': EXCEPTION_KEYS,
  'packages.sources': SOURCES_KEYS,
  'packages.signers': [],
  'packages.ban': BAN_KEYS,
  'packages.duplicates': DUPLICATES_KEYS,
  'packages.yanked': YANKED_KEYS,
  'packages.binary': BINARY_KEYS,
  'packages.advisories': [],
};

const TABLE_DOCS: Record<string, string> = {
  code: 'The rules on the code (language specification 16.1): `default`, `deduce`, and its arrays of tables.',
  'code.rule': 'A rule on a name: `target`, `effect`, `message`, `use`, `exceptions` (16.1 rule 3).',
  'code.construction': 'A generic rule on how a value is built (16.4): `module-var`, `nondeterministic-val-initializer`.',
  'code.type': 'A generic rule on the types written (16.4): `pointer`.',
  'code.conversion': 'A generic rule on the conversions (16.4): `int-to-pointer`.',
  'code.derived': 'What every class of the unit derived from `base` must hold (16.4 rule 4); the first requirement broken is reported.',
  'code.exports': 'What every exported actor class of the unit must be (16.4 rule 5).',
  packages: 'What the graph of dependencies may hold (koloq 2.18): `when`, and its tables. Judged at each resolution and by `koloq policy check`.',
  'packages.licenses': 'The licenses permitted (koloq 2.18 rule 1): `allow`, `unlicensed`, `[[packages.licenses.exceptions]]`.',
  'packages.licenses.exceptions': 'Licenses permitted for one package: `package`, `allow`, `reason`.',
  'packages.sources': 'Where a dependency may come from (2.18 rule 2): `indexes`, `git`, `path`. A table not written allows everything.',
  'packages.signers': 'For each index named, the keys (`ed25519:<hex>`) one of which must have signed each built package taken from it (2.18 rule 3): `acme = ["ed25519:…"]`.',
  'packages.ban': 'A package banned (2.18): `name`, `versions`, `reason`, `use`.',
  'packages.duplicates': 'Two versions of one package in the graph: `effect`.',
  'packages.yanked': 'A version its index has yanked: `effect`.',
  'packages.advisories': 'Reserved (security advisories, after 1.0): accepted, not read.',
  'packages.binary': 'A package trusted without its sources under this policy\'s rules on the code (koloq 2.17 rule 6): `name`, `version`, `checksum`, `about`.',
};

const HEADERS = [
  { label: '[code]', snippet: '[code]\ndefault = "${1|allow,deny|}"\n$0', key: 'code' },
  { label: '[[code.rule]]', snippet: '[[code.rule]]\ntarget = "$1"\neffect = "${2|deny,replace,allow,host|}"\nmessage = "$3"\n$0', key: 'code.rule' },
  { label: '[[code.construction]]', snippet: '[[code.construction]]\nname = "${1|module-var,nondeterministic-val-initializer|}"\nmessage = "$2"\n$0', key: 'code.construction' },
  { label: '[[code.type]]', snippet: '[[code.type]]\nname = "pointer"\nmessage = "$1"\n$0', key: 'code.type' },
  { label: '[[code.conversion]]', snippet: '[[code.conversion]]\nname = "int-to-pointer"\nmessage = "$1"\n$0', key: 'code.conversion' },
  { label: '[[code.derived]]', snippet: '[[code.derived]]\nbase = "$1"\nmessage = "$2"\n$0', key: 'code.derived' },
  { label: '[[code.exports]]', snippet: '[[code.exports]]\nactor-classes-implement-actor-interface = true\nmessage = "$1"\n$0', key: 'code.exports' },
  { label: '[packages]', snippet: '[packages]\nwhen = "${1|lock,check|}"\n$0', key: 'packages' },
  { label: '[packages.licenses]', snippet: '[packages.licenses]\nallow = ["${1:MIT}"]\n$0', key: 'packages.licenses' },
  { label: '[[packages.licenses.exceptions]]', snippet: '[[packages.licenses.exceptions]]\npackage = "$1"\nallow = ["$2"]\nreason = "$3"\n$0', key: 'packages.licenses.exceptions' },
  { label: '[packages.sources]', snippet: '[packages.sources]\nindexes = ["$1"]\n$0', key: 'packages.sources' },
  { label: '[packages.signers]', snippet: '[packages.signers]\n${1:index} = ["ed25519:$2"]\n$0', key: 'packages.signers' },
  { label: '[[packages.ban]]', snippet: '[[packages.ban]]\nname = "$1"\nreason = "$2"\n$0', key: 'packages.ban' },
  { label: '[packages.duplicates]', snippet: '[packages.duplicates]\neffect = "${1|deny,warn,allow|}"\n$0', key: 'packages.duplicates' },
  { label: '[packages.yanked]', snippet: '[packages.yanked]\neffect = "${1|deny,warn|}"\n$0', key: 'packages.yanked' },
  { label: '[[packages.binary]]', snippet: '[[packages.binary]]\nname = "$1"\nchecksum = "sha256:$2"\n$0', key: 'packages.binary' },
];

export interface PolicyProblem {
  message: string;
  span: Span;
  severity: 'error' | 'warning';
}

const NAME = /^[a-z0-9][a-z0-9_-]*$/;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Whether `t` is a target: dotted identifiers, optionally ended by `.*` (16.1 rule 4). */
export function validTarget(t: string): boolean {
  const body = t.endsWith('.*') ? t.slice(0, -2) : t;
  return body !== '' && body.split('.').every(p => IDENT.test(p));
}

type Report = (message: string, span: Span, severity?: 'error' | 'warning') => void;

/** The checks of `text`, as the compiler and koloq read it; all of them, where the readers stop at the first. */
export function validatePolicy(text: string): PolicyProblem[] {
  const problems: PolicyProblem[] = [];
  const report: Report = (message, span, severity = 'error') => problems.push({ message, span, severity });
  const doc = parseToml(text);
  for (const e of doc.errors) {
    report(e.message, e.span);
  }
  const root = doc.root;
  for (const [k, e] of root.entries) {
    if (!['format', 'name', 'about', 'code', 'packages'].includes(k)) {
      report(`unknown key "${k}" (format, name, about, code, packages)`, e.keySpan);
    }
  }
  const format = root.entries.get('format');
  if (!format) {
    report('the key format is missing (format = 1)', [0, 0]);
  } else if (format.value.kind !== 'integer') {
    report('format must be a number (1)', format.value.span);
  } else if (format.value.value !== 1) {
    report(`format ${format.value.value} is not known (1)`, format.value.span);
  }
  const name = root.entries.get('name');
  if (!name || name.value.kind !== 'string') {
    report('the key name is missing or is not a string', name ? name.value.span : [0, 0]);
  } else if (!NAME.test(name.value.value)) {
    report(`the name "${name.value.value}" is not valid: lowercase letters, digits, '_' and '-', starting with a letter or a digit`, name.value.span);
  }
  const about = root.entries.get('about');
  if (about && about.value.kind !== 'string') {
    report('about must be a string', about.value.span);
  }
  const packages = root.entries.get('packages');
  if (packages) {
    if (packages.value.kind !== 'table') {
      report('[packages] must be a table', packages.keySpan);
    } else {
      checkPackages(packages.value, report);
    }
  }
  const code = root.entries.get('code');
  if (code) {
    if (code.value.kind !== 'table') {
      report('[code] must be a table', code.keySpan);
    } else {
      checkCode(code.value, report);
    }
  }
  return problems;
}

/** The tables of `[[code.<key>]]`, or a problem when it is not an array of tables. */
function tablesOf(value: TomlValue, key: string, span: Span, where: string, report: Report): TomlTable[] {
  if (value.kind !== 'array' || value.items.some(i => i.kind !== 'table')) {
    report(`${key} must be written [[${where}.${key}]]`, span);
    return [];
  }
  return value.items as TomlTable[];
}

function str(t: TomlTable, key: string, report: Report): string | undefined {
  const e = t.entries.get(key);
  if (!e) {
    return undefined;
  }
  if (e.value.kind !== 'string') {
    report(`${key} must be a string`, e.value.span);
    return undefined;
  }
  return e.value.value;
}

function bool(t: TomlTable, key: string, report: Report): void {
  const e = t.entries.get(key);
  if (e && e.value.kind !== 'boolean') {
    report(`${key} must be true or false`, e.value.span);
  }
}

/** Where a table of an array is reported when it lacks a key: its first key, else its header. */
function at(t: TomlTable): Span {
  const first = [...t.entries.values()][0];
  return first ? first.keySpan : t.span;
}

function checkCode(code: TomlTable, report: Report): void {
  for (const [k, e] of code.entries) {
    const v = e.value;
    if (k === 'default') {
      if (v.kind !== 'string' || (v.value !== 'allow' && v.value !== 'deny')) {
        report('default must be "allow" or "deny"', v.span);
      }
    } else if (k === 'deduce') {
      if (v.kind !== 'boolean') {
        report('deduce must be true or false', v.span);
      }
    } else if (k === 'rule') {
      tablesOf(v, k, e.keySpan, 'code', report).forEach(t => checkRule(t, report));
    } else if (k in VOCABULARY) {
      tablesOf(v, k, e.keySpan, 'code', report).forEach(t => checkGeneric(k, t, report));
    } else if (k === 'derived') {
      tablesOf(v, k, e.keySpan, 'code', report).forEach(t => checkDerived(t, report));
    } else if (k === 'exports') {
      tablesOf(v, k, e.keySpan, 'code', report).forEach(t => checkExports(t, report));
    } else {
      report(`unknown key "${k}" in [code] (default, deduce, rule, construction, type, conversion, derived, exports)`, e.keySpan);
    }
  }
}

function checkRule(t: TomlTable, report: Report): void {
  for (const [k, e] of t.entries) {
    if (k === 'exceptions') {
      if (e.value.kind !== 'array' || e.value.items.some(i => i.kind !== 'string')) {
        report('exceptions must be a list of module names', e.value.span);
      }
    } else if (!RULE_KEYS.some(r => r.name === k)) {
      report(`unknown key "${k}" in [[code.rule]] (target, effect, message, use, exceptions)`, e.keySpan);
    }
  }
  const target = str(t, 'target', report);
  const effect = str(t, 'effect', report);
  const message = str(t, 'message', report);
  const use = str(t, 'use', report);
  if (!t.entries.has('target') || target === '') {
    report('[[code.rule]] needs a target', at(t));
  } else if (target !== undefined && !validTarget(target)) {
    report(`the target "${target}" is not a name: dotted identifiers, a * only at the end (net.*)`, t.entries.get('target')!.value.span);
  }
  if (effect !== undefined || !t.entries.has('effect')) {
    const value = effect ?? '';
    if (!EFFECTS.includes(value)) {
      report(`unknown effect "${value}" (allow, deny, host, replace)`, t.entries.get('effect')?.value.span ?? at(t));
      return;
    }
    const refuses = value === 'deny' || value === 'replace';
    if (refuses && !message) {
      report(`${value} needs a message`, at(t));
    }
    if (value === 'replace' && !use) {
      report('replace needs use', at(t));
    }
    if (use && !refuses) {
      report('use is for deny and replace', t.entries.get('use')!.keySpan);
    }
  }
}

function checkGeneric(table: string, t: TomlTable, report: Report): void {
  for (const [k, e] of t.entries) {
    if (!['name', 'message', 'use'].includes(k)) {
      report(`unknown key "${k}" in [[code.${table}]] (name, message, use)`, e.keySpan);
    }
  }
  const name = str(t, 'name', report);
  if ((name !== undefined || !t.entries.has('name')) && !VOCABULARY[table].includes(name ?? '')) {
    report(`unknown ${table} "${name ?? ''}" (${VOCABULARY[table].join(', ')})`, t.entries.get('name')?.value.span ?? at(t));
  }
  if (!str(t, 'message', report)) {
    report(`[[code.${table}]] needs a message`, at(t));
  }
  str(t, 'use', report);
}

function checkDerived(t: TomlTable, report: Report): void {
  for (const [k, e] of t.entries) {
    if (DERIVED_REQUIREMENTS.includes(k)) {
      bool(t, k, report);
    } else if (k !== 'base' && k !== 'message') {
      report(`unknown requirement "${k}" in [[code.derived]] (base, message, ${DERIVED_REQUIREMENTS.join(', ')})`, e.keySpan);
    }
  }
  const base = str(t, 'base', report);
  if (!base || !validTarget(base) || base.endsWith('.*')) {
    report('[[code.derived]] needs a base: a type (acme.Entity)', t.entries.get('base')?.value.span ?? at(t));
  }
  if (!str(t, 'message', report)) {
    report('[[code.derived]] needs a message', at(t));
  }
}

function checkExports(t: TomlTable, report: Report): void {
  for (const [k, e] of t.entries) {
    if (k === 'actor-classes-implement-actor-interface') {
      bool(t, k, report);
    } else if (k === 'actor-classes-derive-from') {
      str(t, k, report);
    } else if (k !== 'message') {
      report(`unknown key "${k}" in [[code.exports]] (actor-classes-derive-from, actor-classes-implement-actor-interface, message)`, e.keySpan);
    }
  }
  if (!str(t, 'message', report)) {
    report('[[code.exports]] needs a message', at(t));
  }
}

/** `[packages]` (koloq 2.17 rule 6, 2.18), as koloq reads it, with its messages. */
function checkPackages(p: TomlTable, report: Report): void {
  const only = (t: TomlTable, what: string, keys: string[]) => {
    for (const [k, e] of t.entries) {
      if (!keys.includes(k)) {
        report(`unknown key '${k}' in ${what} (${keys.join(', ')})`, e.keySpan);
      }
    }
  };
  const strings = (t: TomlTable, key: string, what: string): string[] => {
    const v = t.entries.get(key)?.value;
    if (!v) {
      return [];
    }
    if (v.kind !== 'array' || v.items.some(i => i.kind !== 'string')) {
      report(`${what} must be a list of strings`, v.span);
      return [];
    }
    if (v.items.some(i => i.kind === 'string' && i.value === '')) {
      report(`${what} must be a list of non-empty strings`, v.span);
    }
    return v.items.map(i => (i as { value: string }).value);
  };
  const string = (t: TomlTable, key: string, what: string): string | undefined => {
    const v = t.entries.get(key)?.value;
    if (v && v.kind !== 'string') {
      report(`${what} must be a string`, v.span);
      return undefined;
    }
    return v?.value as string | undefined;
  };
  const oneOf = (t: TomlTable, key: string, what: string, values: string[]) => {
    const v = string(t, key, what);
    if (v !== undefined && !values.includes(v)) {
      report(`${what} must be ${values.join(', ')}, not '${v}'`, t.entries.get(key)!.value.span);
    }
  };
  const table = (key: string, what: string): TomlTable | undefined => {
    const e = p.entries.get(key);
    if (!e) {
      return undefined;
    }
    if (e.value.kind !== 'table') {
      report(`${what} must be a table`, e.keySpan);
      return undefined;
    }
    return e.value;
  };
  const tables = (t: TomlTable, key: string): TomlTable[] | undefined => {
    const v = t.entries.get(key)?.value;
    return v?.kind === 'array' && v.items.every(i => i.kind === 'table') ? v.items as TomlTable[] : undefined;
  };
  only(p, '[packages]', ['when', 'licenses', 'sources', 'signers', 'ban', 'duplicates', 'yanked', 'binary', 'advisories']);
  oneOf(p, 'when', '[packages].when', ['lock', 'check']);
  const licenses = table('licenses', '[packages.licenses]');
  if (licenses) {
    only(licenses, '[packages.licenses]', ['allow', 'unlicensed', 'exceptions']);
    if (!licenses.entries.has('allow')) {
      report('[packages.licenses] needs allow, the licenses it permits', p.entries.get('licenses')!.keySpan);
    }
    strings(licenses, 'allow', '[packages.licenses].allow');
    oneOf(licenses, 'unlicensed', '[packages.licenses].unlicensed', ['deny', 'warn', 'allow']);
    if (licenses.entries.has('exceptions')) {
      const list = tables(licenses, 'exceptions');
      if (!list) {
        report('[packages.licenses].exceptions must be a list of tables', licenses.entries.get('exceptions')!.keySpan);
      }
      for (const x of list ?? []) {
        if (!x.entries.has('package') || !x.entries.has('allow') || !x.entries.has('reason')) {
          report('each exception of [packages.licenses] needs package, allow and reason', x.span);
        }
        only(x, 'an exception of [packages.licenses]', ['package', 'allow', 'reason']);
        string(x, 'package', 'an exception\'s package');
        strings(x, 'allow', 'an exception\'s allow');
        string(x, 'reason', 'an exception\'s reason');
      }
    }
  }
  const sources = table('sources', '[packages.sources]');
  if (sources) {
    only(sources, '[packages.sources]', ['indexes', 'git', 'path']);
    strings(sources, 'indexes', '[packages.sources].indexes');
    strings(sources, 'git', '[packages.sources].git');
    oneOf(sources, 'path', '[packages.sources].path', ['any', 'workspace', 'none']);
  }
  const signers = table('signers', '[packages.signers]');
  for (const [index] of signers?.entries ?? []) {
    for (const k of strings(signers!, index, `[packages.signers].${index}`)) {
      if (!k.startsWith('ed25519:')) {
        report(`[packages.signers].${index}: '${k}' is not a key (ed25519:<hex>)`, signers!.entries.get(index)!.value.span);
      }
    }
  }
  if (p.entries.has('ban')) {
    const list = tables(p, 'ban');
    if (!list) {
      report('[[packages.ban]] must be an array of tables', p.entries.get('ban')!.keySpan);
    }
    for (const b of list ?? []) {
      if (!b.entries.has('name') || !b.entries.has('reason')) {
        report('each [[packages.ban]] needs name and reason', b.span);
      }
      only(b, '[[packages.ban]]', ['name', 'versions', 'reason', 'use']);
      string(b, 'name', '[[packages.ban]].name');
      string(b, 'reason', '[[packages.ban]].reason');
      const versions = string(b, 'versions', '[[packages.ban]].versions');
      if (versions !== undefined && (versions.trim() === '' || !/^[\s0-9A-Za-z.<>=^~*,+-]+$/.test(versions))) {
        report(`[[packages.ban]].versions: '${versions}' is not a version range`, b.entries.get('versions')!.value.span);
      }
      string(b, 'use', '[[packages.ban]].use');
    }
  }
  for (const [key, values] of [['duplicates', ['deny', 'warn', 'allow']], ['yanked', ['deny', 'warn']]] as [string, string[]][]) {
    const t = table(key, `[packages.${key}]`);
    if (t) {
      only(t, `[packages.${key}]`, ['effect']);
      oneOf(t, 'effect', `[packages.${key}].effect`, values);
    }
  }
  if (p.entries.has('binary')) {
    const list = tables(p, 'binary');
    if (!list) {
      report('[[packages.binary]] must be an array of tables', p.entries.get('binary')!.keySpan);
    }
    for (const item of list ?? []) {
      for (const [bk, be] of item.entries) {
        if (!BINARY_KEYS.some(b => b.name === bk)) {
          report(`unknown key '${bk}' in [[packages.binary]] (name, version, checksum, about)`, be.keySpan);
        } else if (be.value.kind !== 'string') {
          report(`[[packages.binary]].${bk} must be a string`, be.value.span);
        } else if (bk === 'checksum' && !/^sha256:[0-9a-f]{64}$/.test(be.value.value)) {
          report('[[packages.binary]].checksum must be sha256:<64 hex digits>', be.value.span);
        }
      }
      const n = item.entries.get('name')?.value;
      if (!n || n.kind !== 'string' || n.value === '') {
        report('[[packages.binary]] needs a name', at(item));
      }
    }
  }
}

// --- the editor ----------------------------------------------------------------

/** The header path a line is under: `code.rule`, `packages.binary`, or `` at the top. */
function tableAt(document: vscode.TextDocument, line: number): string {
  for (let i = line; i >= 0; i--) {
    const m = /^\s*\[\[?\s*([A-Za-z0-9_.-]+)\s*\]/.exec(document.lineAt(i).text);
    if (m) {
      return m[1];
    }
  }
  return '';
}

const md = (text: string) => new vscode.MarkdownString(text);

/** The modules of the standard library, from its libraries: what a target most often names. */
function standardModules(): string[] {
  const std = resolveToolchain().stdLibDir;
  try {
    return std ? fs.readdirSync(std).filter(f => f.endsWith('.kqs')).map(f => path.basename(f, '.kqs')).sort() : [];
  } catch {
    return [];
  }
}

class PolicyCompletion implements vscode.CompletionItemProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    const prefix = document.lineAt(position.line).text.slice(0, position.character);
    if (/^\s*\[[^\]]*$/.test(prefix)) {
      const typed = /\[+[^\]]*$/.exec(prefix)![0];
      return this.headers(new vscode.Range(position.line, position.character - typed.length, position.line, position.character));
    }
    const table = tableAt(document, position.line);
    const keys = TABLE_KEYS[table] ?? [];
    const assignment = /^\s*([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(prefix);
    if (assignment) {
      return this.values(table, keys.find(k => k.name === assignment[1]), assignment[2]);
    }
    if (!/^\s*[A-Za-z_-]*$/.test(prefix)) {
      return [];
    }
    const present = this.presentKeys(document, position.line);
    const items = keys.filter(k => !present.includes(k.name)).map((k, i) => {
      const item = new vscode.CompletionItem(k.name, vscode.CompletionItemKind.Property);
      item.insertText = new vscode.SnippetString(`${k.name} = ${k.insert}`);
      item.documentation = md(k.doc);
      item.sortText = String(i).padStart(2, '0');
      return item;
    });
    const start = new vscode.Range(position.line, position.character - prefix.trimStart().length, position.line, position.character);
    items.push(...this.headers(start));
    return items;
  }

  /** After `key = `: the effects, the notions of a generic rule, the modules a target names. */
  private values(table: string, key: PolicyKey | undefined, typed: string): vscode.CompletionItem[] {
    if (!key) {
      return [];
    }
    const quoted = (v: string) => typed.trimEnd().endsWith('"') ? v : `"${v}"`;
    let values: { value: string; doc?: string; kind: vscode.CompletionItemKind }[] = [];
    if (key.values) {
      values = key.values.map(v => ({ value: v, doc: EFFECT_DOCS[v] ?? VOCABULARY_DOCS[v], kind: vscode.CompletionItemKind.EnumMember }));
    } else if (key.insert === 'true') {
      values = ['true', 'false'].map(v => ({ value: v, kind: vscode.CompletionItemKind.Value }));
      return values.map(v => new vscode.CompletionItem(v.value, v.kind));
    } else if (table === 'code.rule' && (key.name === 'target' || key.name === 'exceptions')) {
      values = standardModules().flatMap(m => key.name === 'target'
        ? [{ value: m, kind: vscode.CompletionItemKind.Module }, { value: `${m}.*`, kind: vscode.CompletionItemKind.Module }]
        : [{ value: m, kind: vscode.CompletionItemKind.Module }]);
    }
    const inArray = key.name === 'exceptions';
    return values.map(v => {
      const item = new vscode.CompletionItem(`"${v.value}"`, v.kind);
      item.insertText = inArray && !typed.includes('[') ? `["${v.value}"]` : quoted(v.value);
      item.filterText = v.value;
      if (v.doc) {
        item.documentation = md(v.doc);
      }
      return item;
    });
  }

  private headers(range: vscode.Range): vscode.CompletionItem[] {
    return HEADERS.map(h => {
      const item = new vscode.CompletionItem(h.label, vscode.CompletionItemKind.Module);
      item.insertText = new vscode.SnippetString(h.snippet);
      item.filterText = h.label;
      item.range = range;
      item.documentation = md(TABLE_DOCS[h.key]);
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

class PolicyHover implements vscode.HoverProvider {
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const line = document.lineAt(position.line).text;
    const header = /^\s*\[\[?\s*([A-Za-z0-9_.-]+)\s*\]/.exec(line);
    if (header && TABLE_DOCS[header[1]]) {
      const range = new vscode.Range(position.line, line.indexOf('['), position.line, line.lastIndexOf(']') + 1);
      if (range.contains(position)) {
        return new vscode.Hover(md(`**\`${line.trim()}\`**\n\n${TABLE_DOCS[header[1]]}`), range);
      }
    }
    const range = document.getWordRangeAtPosition(position, /[A-Za-z0-9_-]+/);
    if (!range) {
      return undefined;
    }
    const word = document.getText(range);
    const table = tableAt(document, position.line);
    if (/^\s*=/.test(line.slice(range.end.character))) {
      const spec = (TABLE_KEYS[table] ?? []).find(k => k.name === word);
      return spec ? new vscode.Hover(md(`**\`${spec.name}\`**${table ? ` in \`[${table}]\`` : ''}\n\n${spec.doc}`), range) : undefined;
    }
    const doc = (/^\s*effect\s*=/.test(line) ? EFFECT_DOCS[word] : undefined) ?? (/^\s*name\s*=/.test(line) ? VOCABULARY_DOCS[word] : undefined);
    return doc ? new vscode.Hover(md(`**\`${word}\`**\n\n${doc}`), range) : undefined;
  }
}

/** Checks, completion and hover for `*.policy.toml`. */
export function registerPolicySupport(context: vscode.ExtensionContext): void {
  const diagnostics = vscode.languages.createDiagnosticCollection('policy.toml');
  const timers = new Map<string, NodeJS.Timeout>();
  const refresh = (document: vscode.TextDocument, delay: number) => {
    if (document.languageId !== POLICY_LANGUAGE) {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      diagnostics.set(document.uri, validatePolicy(document.getText()).map(p => {
        let range = new vscode.Range(document.positionAt(p.span[0]), document.positionAt(p.span[1]));
        if (range.isEmpty) {
          range = document.lineAt(range.start.line).range;
        }
        const d = new vscode.Diagnostic(range, p.message,
          p.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error);
        d.source = 'policy.toml';
        if (p.severity === 'error') {
          d.code = INVALID_POLICY;
        }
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
    vscode.languages.registerCompletionItemProvider(POLICY_LANGUAGE, new PolicyCompletion(), '[', ' ', '"'),
    vscode.languages.registerHoverProvider(POLICY_LANGUAGE, new PolicyHover()),
  );
}
