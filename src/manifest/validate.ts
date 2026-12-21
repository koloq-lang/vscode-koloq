// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * The checks of `koloq.toml` in the editor: koloq's manifest rules
 * (`schema.ts`), with the position of what is wrong. koloq stops at the first error; this
 * reports them all, and warns about what koloq ignores without a word (an unknown key of
 * `[package]`, a reserved key), which is usually a typo.
 */

import { parseToml, Span, TomlDocument, TomlEntry, TomlTable, TomlValue } from './toml';
import {
  BUILT_IN_PROFILES, DEPENDENCY_KEYS, ENV_KEYS, GIT_ONLY_KEYS, GIT_REFS, KeySpec, KQP_ONLY_KEYS, PROFILE_KEYS,
  REFUSED_SECTIONS, SECTIONS, SOURCE_KEYS, STEP_KEYS, SectionSpec, keySpec, sectionSpec,
} from './schema';

export type Severity = 'error' | 'warning' | 'information';

export interface Problem {
  message: string;
  span: Span;
  severity: Severity;
  /** The code a configuration schema gives the error (`KAM-E102`), shown as the diagnostic's code. */
  code?: string;
}

const NAME = /^[a-z0-9][a-z0-9_-]*$/;
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;
const RANGE = /^[\s0-9A-Za-z.<>=^~*,+-]+$/;
const SIZE = /^\s*\d+(\.\d+)?\s*[kmgtKMGT]?[bB]?\s*$/;

/** Whether a relative path, split on `/`, leaves its directory once normalized. */
function outsidePackage(parts: string[]): boolean {
  let depth = 0;
  for (const part of parts) {
    if (part === '..') {
      depth -= 1;
      if (depth < 0) {
        return true;
      }
    } else if (part !== '.' && part !== '') {
      depth += 1;
    }
  }
  return false;
}

/** The problems of a manifest's text. */
export function validateManifest(text: string): Problem[] {
  const document = parseToml(text);
  return new Checker(document).check();
}

class Checker {
  private readonly problems: Problem[] = [];

  constructor(private readonly document: TomlDocument) {}

  check(): Problem[] {
    for (const e of this.document.errors) {
      this.problems.push({ message: e.message, span: e.span, severity: 'error' });
    }
    const root = this.document.root;
    const pkg = root.entries.get('package');
    const workspace = root.entries.get('workspace');
    const virtual = !pkg && !!workspace;
    if (!pkg && !workspace) {
      this.error('missing [package] table (or [workspace] for a virtual workspace)', [0, 0]);
    }
    for (const entry of root.entries.values()) {
      this.section(entry, virtual);
    }
    const application = root.entries.get('application');
    if (application && !workspace) {
      this.error('[application] is not allowed in a package that is not the root of a workspace', application.keySpan);
    }
    const appName = application?.value.kind === 'table' ? application.value.entries.get('name')?.value : undefined;
    if (appName?.kind === 'string' && !/^[a-z][a-z0-9_-]*$/.test(appName.value)) {
      this.error(`[application].name is one segment of a published name: a lowercase ASCII letter, then lowercase letters, digits, _ and -, got "${appName.value}"`, appName.span);
    }
    if (pkg && pkg.value.kind === 'table') {
      this.packageRules(pkg.value);
      this.linkRules(pkg.value);
    }
    this.featureRules();
    return this.problems;
  }

  private error(message: string, span: Span): void {
    this.problems.push({ message, span, severity: 'error' });
  }

  private warning(message: string, span: Span): void {
    this.problems.push({ message, span, severity: 'warning' });
  }

  // --- sections --------------------------------------------------------------

  private section(entry: TomlEntry, virtual: boolean): void {
    const name = entry.key;
    if (name in REFUSED_SECTIONS) {
      this.error(REFUSED_SECTIONS[name], entry.keySpan);
      return;
    }
    const spec = sectionSpec(name);
    if (!spec) {
      const where = entry.value.kind === 'table' ? `[${name}]` : `'${name}'`;
      this.warning(`${where} is not a table of koloq.toml: koloq ignores it`, entry.keySpan);
      return;
    }
    if (entry.value.kind !== 'table') {
      this.error(`[${name}] must be a table`, entry.keySpan);
      return;
    }
    if (virtual && !spec.virtual) {
      const allowed = SECTIONS.filter(s => s.virtual).map(s => `[${s.name}]`).join(', ');
      this.error(`a virtual workspace (no [package]) can only declare ${allowed}`, entry.keySpan);
      return;
    }
    const table = entry.value;
    if (spec.entries) {
      for (const e of table.entries.values()) {
        this.namedEntry(spec, e);
      }
    } else {
      this.keys(spec, table, virtual);
    }
  }

  private keys(spec: SectionSpec, table: TomlTable, virtual: boolean): void {
    for (const e of table.entries.values()) {
      const key = keySpec(spec.keys, e.key);
      if (!key) {
        if (spec.unknownKeys === 'error') {
          const expected = (spec.keys ?? []).map(k => `'${k.name}'`).join(', ');
          this.error(`[${spec.name}]: unknown key '${e.key}' (expected ${expected})`, e.keySpan);
        } else {
          this.warning(`[${spec.name}]: unknown key '${e.key}', which koloq ignores`, e.keySpan);
        }
        continue;
      }
      if (virtual && spec.name === 'build' && e.key !== 'target-dir') {
        this.error(`a virtual workspace's [build] can only declare 'target-dir'`, e.keySpan);
        continue;
      }
      this.value(`[${spec.name}].${e.key}`, key, e.value);
      if (key.reserved) {
        this.problems.push({ message: `[${spec.name}].${e.key} is reserved: it has no effect`, span: e.keySpan, severity: 'information' });
      }
    }
    for (const key of spec.keys ?? []) {
      if (key.required && !table.entries.has(key.name)) {
        this.error(`[${spec.name}] needs '${key.name}'`, table.span);
      }
    }
  }

  /** Checks a value against `key`'s kind; `where` names it in the messages. */
  private value(where: string, key: KeySpec, value: TomlValue): void {
    const str = (): string | undefined => {
      if (value.kind !== 'string') {
        this.error(`${where} must be a string`, value.span);
        return undefined;
      }
      return value.value;
    };
    switch (key.kind) {
      case 'string': {
        const s = str();
        if (s !== undefined && key.values && !key.values.includes(s)) {
          this.error(`${where} must be one of ${key.values.map(v => `"${v}"`).join(', ')}`, value.span);
        }
        return;
      }
      case 'name': {
        const s = str();
        if (s !== undefined && !NAME.test(s)) {
          this.error(`${where} must match [a-z0-9][a-z0-9_-]* (ASCII)`, value.span);
        }
        return;
      }
      case 'version': {
        const s = str();
        if (s !== undefined && !SEMVER.test(s)) {
          this.error(`${where}: '${s}' is not a SemVer version (such as 1.2.3)`, value.span);
        }
        return;
      }
      case 'range': {
        const s = str();
        if (s !== undefined && (s.trim() === '' || !RANGE.test(s))) {
          this.error(`${where}: '${s}' is not a version requirement (such as "1.2" or ">=1.2, <2")`, value.span);
        }
        return;
      }
      case 'size': {
        const s = str();
        if (s !== undefined && (!SIZE.test(s) || parseFloat(s) <= 0)) {
          this.error(`${where} must be a size such as "64M", got "${s}"`, value.span);
        }
        return;
      }
      case 'path': {
        const s = str();
        if (s !== undefined && where !== '[build].target-dir' && (s.startsWith('/') || /^[A-Za-z]:/.test(s) || s.split(/[\\/]/).includes('..'))) {
          this.error(`${where} must be a relative path inside the package`, value.span);
        }
        return;
      }
      case 'integer':
        if (value.kind !== 'integer') {
          this.error(`${where} must be an integer`, value.span);
        } else if ((key.min !== undefined && value.value < key.min) || (key.max !== undefined && value.value > key.max)) {
          this.error(`${where} must be an integer ${key.min}..${key.max}`, value.span);
        }
        return;
      case 'boolean':
        if (value.kind !== 'boolean') {
          this.error(`${where} must be a boolean`, value.span);
        }
        return;
      case 'steps':
        this.steps(where, value);
        return;
      case 'policy-files':
      case 'policy-names':
        this.policyList(where, key, value);
        return;
      case 'strings':
      case 'glob':
        if (value.kind !== 'array' || value.items.some(i => i.kind !== 'string')) {
          this.error(`${where} must be a list of strings`, value.span);
          return;
        }
        for (const item of value.items) {
          if (item.kind === 'string' && key.values && !key.values.includes(item.value)) {
            this.error(`${where}: unknown value "${item.value}" (expected ${key.values.map(v => `"${v}"`).join(', ')})`, item.span);
          }
        }
        return;
    }
  }

  /** `[policy].files` and `[policy].profiles` (koloq 2.17 rule 2), with koloq's messages. */
  private policyList(where: string, key: KeySpec, value: TomlValue): void {
    if (value.kind !== 'array' || value.items.some(i => i.kind !== 'string' || i.value === '')) {
      this.error(`${where} must be a list of non-empty strings`, value.span);
      return;
    }
    const seen = new Set<string>();
    for (const item of value.items) {
      if (item.kind !== 'string') {
        continue;
      }
      const v = item.value;
      if (key.kind === 'policy-files') {
        const parts = v.replace(/\\/g, '/').split('/');
        if (v.startsWith('/') || v.startsWith('\\') || /^[A-Za-z]:/.test(v) || outsidePackage(parts)) {
          this.error(`${where}: '${v}' must be a relative path inside the package`, item.span);
        } else if (!v.endsWith('.policy.toml')) {
          this.error(`${where}: '${v}' must name a .policy.toml file`, item.span);
        }
      } else if (!NAME.test(v)) {
        this.error(`${where}: '${v}' is not a policy name ([a-z0-9][a-z0-9_-]*)`, item.span);
      }
      if (seen.has(v)) {
        this.error(`${where}: '${v}' is given twice`, item.span);
      }
      seen.add(v);
    }
  }

  /** `[[build.before]]` / `[[build.after]]` (koloq 2.14 rule 3), each step checked. */
  private steps(where: string, value: TomlValue): void {
    const when = where.endsWith('.after') ? 'after' : 'before';
    if (value.kind !== 'array' || value.items.some(i => i.kind !== 'table')) {
      this.error(`[build].${when} must be an array of tables ([[build.${when}]])`, value.span);
      return;
    }
    const tools = this.document.root.entries.get('tool-dependencies');
    const declared = tools?.value.kind === 'table' ? [...tools.value.entries.keys()] : [];
    value.items.forEach((item, i) => {
      if (item.kind !== 'table') {
        return;
      }
      const what = `[[build.${when}]] #${i + 1}`;
      for (const e of item.entries.values()) {
        const key = keySpec(STEP_KEYS, e.key);
        if (!key) {
          this.error(`${what}: unknown key '${e.key}' (expected ${STEP_KEYS.map(k => `'${k.name}'`).join(', ')})`, e.keySpan);
          continue;
        }
        if (key.name === 'tool') {
          if (e.value.kind !== 'string' || !e.value.value) {
            this.error(`${what}: tool must be a non-empty string`, e.value.span);
          } else if (!declared.includes(e.value.value)) {
            this.error(`${what}: tool '${e.value.value}' is not declared in [tool-dependencies]`, e.value.span);
          }
          continue;
        }
        if (e.value.kind !== 'array' || e.value.items.some(v => v.kind !== 'string')) {
          this.error(`${what}: ${key.name} must be a list of strings`, e.value.span);
          continue;
        }
        if (key.name === 'inputs' || key.name === 'outputs') {
          const inside = when === 'after' && key.name === 'outputs' ? 'the target directory' : 'the package';
          for (const v of e.value.items) {
            if (v.kind === 'string' && (!v.value || v.value.startsWith('/') || v.value.includes('\\') || /^[A-Za-z]:/.test(v.value) || v.value.split('/').includes('..'))) {
              this.error(`${what}: ${key.name} must be relative paths inside ${inside}, got '${v.value}'`, v.span);
            }
          }
        }
      }
      if (!item.entries.has('tool')) {
        this.error(`${what}: tool must be a non-empty string`, item.span);
      }
      const outputs = item.entries.get('outputs');
      if (when === 'before' && (!outputs || (outputs.value.kind === 'array' && outputs.value.items.length === 0))) {
        this.error(`${what}: outputs is required: what the step writes in the package`, item.span);
      }
    });
  }

  // --- named entries -----------------------------------------------------------

  private namedEntry(spec: SectionSpec, e: TomlEntry): void {
    switch (spec.entries) {
      case 'dependency':
        this.dependency(`dependency '${e.key}'`, e, false);
        return;
      case 'tool':
        // The sources of a dependency (koloq 2.14 rule 1); neither optional nor linked.
        if (e.value.kind === 'table') {
          for (const k of ['optional', 'link']) {
            const entry = e.value.entries.get(k);
            if (entry) {
              this.error(`tool '${e.key}': '${k}' does not apply to a tool`, entry.keySpan);
            }
          }
        }
        this.dependency(`dependency '${e.key}'`, e, false);
        return;
      case 'patch':
        this.dependency(`[patch].${e.key}`, e, true);
        return;
      case 'native':
        this.native(e);
        return;
      case 'feature':
        if (e.value.kind !== 'array' || e.value.items.some(i => i.kind !== 'string')) {
          this.error(`[features].${e.key} must be a list of strings`, e.value.span);
        }
        return;
      case 'profile':
        this.profile(e);
        return;
      case 'env':
        this.env(e);
        return;
      case 'index':
        this.index(e);
        return;
    }
  }

  /** `[env.<NAME>]` (koloq 2.15). */
  private env(e: TomlEntry): void {
    const where = `[env.${e.key}]`;
    if (!/^[A-Z_][A-Z0-9_]*$/.test(e.key)) {
      this.error(`${where}: is not a portable variable name ([A-Z_][A-Z0-9_]*)`, e.keySpan);
    } else if (e.key.startsWith('KOLOQ_')) {
      this.error(`${where}: KOLOQ_ variables are the toolchain's`, e.keySpan);
    }
    const v = e.value;
    if (v.kind !== 'table') {
      this.error(`${where} must be a table with a description`, e.keySpan);
      return;
    }
    for (const k of v.entries.values()) {
      const key = keySpec(ENV_KEYS, k.key);
      if (!key) {
        this.error(`${where}: unknown key '${k.key}' (expected default, description, required, secret, type)`, k.keySpan);
      } else {
        this.value(`${where}.${k.key}`, key, k.value);
      }
    }
    if (!v.entries.has('description')) {
      this.error(`${where} needs a description: what the variable is for`, e.keySpan);
    }
    const flag = (name: string) => { const x = v.entries.get(name); return x?.value.kind === 'boolean' && x.value.value === true; };
    const def = v.entries.get('default');
    if (def && (flag('required') || flag('secret'))) {
      this.error(`${where}: a default is not given to a required or secret variable`, def.keySpan);
    }
    const type = v.entries.get('type');
    if (def?.value.kind === 'string' && type?.value.kind === 'string') {
      const value = def.value.value;
      const fits = type.value.value === 'int' ? /^[+-]?\d+$/.test(value)
        : type.value.value === 'bool' ? /^(true|false)$/i.test(value)
        : type.value.value === 'float' ? !isNaN(Number(value)) && value.trim() !== ''
        : type.value.value === 'url' ? /^[^:]+:\/\/./.test(value)
        : type.value.value === 'path' ? value !== '' : true;
      if (!fits) {
        this.error(`${where}.default '${value}' is not ${type.value.value === 'int' ? 'an' : 'a'} ${type.value.value}`, def.value.span);
      }
    }
  }

  /** `[indexes]` (koloq 2.16). */
  private index(e: TomlEntry): void {
    const where = `[indexes].${e.key}`;
    if (e.key === 'koloq') {
      this.error(`${where}: 'koloq' is the default index's name (--index, KOLOQ_INDEX_URL)`, e.keySpan);
    } else if (!/^[a-z0-9][a-z0-9_-]*$/.test(e.key)) {
      this.error(`${where}: an index is named as a package is ([a-z0-9][a-z0-9_-]*)`, e.keySpan);
    }
    if (e.value.kind !== 'string') {
      this.error(`${where} must be a string: the index's git URL`, e.value.span);
    }
  }

  private dependency(where: string, e: TomlEntry, patch: boolean): void {
    const v = e.value;
    if (v.kind === 'string') {
      if (patch) {
        this.error(`${where} must be a git or path source, e.g. { path = "../${e.key}" }`, v.span);
      } else {
        this.value(where, { name: 'version', kind: 'range', doc: '' }, v);
      }
      return;
    }
    if (v.kind !== 'table') {
      this.error(`${where} must be a version string or an inline table`, v.span);
      return;
    }
    for (const k of v.entries.values()) {
      const key = keySpec(DEPENDENCY_KEYS, k.key);
      if (!key) {
        this.error(`${where}: unknown key '${k.key}' (expected ${DEPENDENCY_KEYS.map(d => d.name).join(', ')})`, k.keySpan);
        continue;
      }
      if (patch && ['version', 'features', 'optional'].includes(k.key)) {
        this.error(`${where}: '${k.key}' not allowed — a patch only replaces the source`, k.keySpan);
        continue;
      }
      if (key.kind === 'range') {
        this.value(`${where}.${k.key}`, key, k.value);
      } else if (key.kind === 'boolean' || key.kind === 'strings' || key.values) {
        this.value(`${where}.${k.key}`, key, k.value);
      } else if (k.value.kind !== 'string') {
        this.error(`${where}.${k.key} must be a string`, k.value.span);
      }
    }
    // A patch's `version` is refused above already.
    const sources = SOURCE_KEYS.filter(s => v.entries.has(s) && !(patch && s === 'version'));
    if (sources.length !== 1) {
      const found = sources.length ? sources.join(', ') : 'none';
      this.error(`${where} must declare exactly one source (version | git | path | kqp), found ${found}`, e.keySpan);
      return;
    }
    // An index's package names its index (koloq 2.4 rule 3, 2.16).
    const index = v.entries.get('index');
    if (index && sources[0] !== 'version') {
      this.error(`${where}: 'index' is only valid with a version (an index's package)`, index.keySpan);
    }
    // A built package (koloq 2.4, 9.5, 9.7).
    for (const k of KQP_ONLY_KEYS) {
      const entry = v.entries.get(k);
      if (entry && sources[0] !== 'kqp') {
        this.error(`${where}: '${k}' is only valid with a kqp source`, entry.keySpan);
      }
    }
    if (sources[0] === 'kqp') {
      const location = v.entries.get('kqp');
      const checksum = v.entries.get('checksum');
      const signer = v.entries.get('signer');
      if (location?.value.kind === 'string' && location.value.value.includes('://') && !checksum) {
        this.error(`${where}: a .kqp named by its URL needs its checksum (checksum = "sha256:…")`, e.keySpan);
      }
      if (checksum?.value.kind === 'string' && !/^sha256:[0-9a-f]{64}$/.test(checksum.value.value)) {
        this.error(`${where}.checksum must be sha256:<64 hex digits>`, checksum.value.span);
      }
      if (signer?.value.kind === 'string' && !/^ed25519:[0-9a-f]{64}$/.test(signer.value.value)) {
        this.error(`${where}.signer must be ed25519:<64 hex digits>`, signer.value.span);
      }
      const mirrors = v.entries.get('mirrors');
      if (mirrors && location?.value.kind === 'string' && !location.value.value.includes('://')) {
        this.error(`${where}: 'mirrors' is only valid with a kqp source named by its URL`, mirrors.keySpan);
      }
    }
    if (sources[0] === 'git') {
      const refs = GIT_REFS.filter(r => v.entries.has(r));
      if (refs.length !== 1) {
        this.error(`${where}: a git source needs exactly one of tag/rev/branch, found ${refs.length ? refs.join(', ') : 'none'}`, e.keySpan);
      }
    } else {
      for (const k of GIT_ONLY_KEYS) {
        const entry = v.entries.get(k);
        if (entry) {
          this.error(`${where}: '${k}' is only valid with a git source`, entry.keySpan);
        }
      }
    }
  }

  private native(e: TomlEntry): void {
    const v = e.value;
    const where = `[native].${e.key}`;
    if (v.kind === 'string') {
      this.value(where, { name: e.key, kind: 'range', doc: '' }, v);
      return;
    }
    if (v.kind === 'table') {
      for (const k of v.entries.values()) {
        if (k.key !== 'version') {
          this.error(`${where}: unknown key '${k.key}' (only 'version')`, k.keySpan);
        } else {
          this.value(`${where}.version`, { name: 'version', kind: 'range', doc: '' }, k.value);
        }
      }
      return;
    }
    this.error(`${where} must be a version range ("${e.key} = \\">=1.2\\"") or {} for presence only`, v.span);
  }

  private profile(e: TomlEntry): void {
    const v = e.value;
    if (v.kind !== 'table') {
      this.error(`[profile.${e.key}] must be a table`, e.keySpan);
      return;
    }
    for (const k of v.entries.values()) {
      const key = keySpec(PROFILE_KEYS, k.key);
      if (k.key === 'assets') {
        this.error(`[profile.${e.key}].assets: assets are replaced by [resources]`, k.keySpan);
      } else if (!key) {
        this.warning(`[profile.${e.key}]: unknown key '${k.key}', which koloq ignores`, k.keySpan);
      } else {
        this.value(`[profile.${e.key}].${k.key}`, key, k.value);
      }
    }
    for (const key of PROFILE_KEYS.filter(k => k.required)) {
      if (!v.entries.has(key.name)) {
        const builtIn = BUILT_IN_PROFILES[e.key] ? ` (declaring [profile.${e.key}] replaces its defaults: ${BUILT_IN_PROFILES[e.key]})` : '';
        this.error(`[profile.${e.key}] needs '${key.name}'${builtIn}`, v.span);
      }
    }
  }

  // --- rules across tables ---------------------------------------------------------

  private packageRules(pkg: TomlTable): void {
    const targets = pkg.entries.get('targets');
    const kinds = targets?.value.kind === 'array'
      ? targets.value.items.flatMap(i => i.kind === 'string' ? [i.value] : [])
      : ['kqx'];
    for (const key of ['heap-size', 'stack-size']) {
      const e = pkg.entries.get(key);
      if (e && !kinds.includes('kqx')) {
        this.error(`[package].${key} is what an executable needs: targets build none`, e.keySpan);
      }
    }
  }

  /** `[link]` (koloq spec 2.13): an `kqa` package's; each key with the target it concerns. */
  private linkRules(pkg: TomlTable): void {
    const link = this.document.root.entries.get('link');
    if (link?.value.kind !== 'table') {
      return;
    }
    const targets = pkg.entries.get('targets');
    const kinds = targets?.value.kind === 'array'
      ? targets.value.items.flatMap(i => i.kind === 'string' ? [i.value] : [])
      : ['kqx'];
    for (const [key, e] of link.value.entries) {
      const needed = key === 'entry' ? 'kqx' : 'kqd';
      if (['entry', 'binding', 'init', 'fini'].includes(key) && !kinds.includes(needed)) {
        this.error(`[link].${key} concerns an ${needed} target: targets build none`, e.keySpan);
      }
    }
  }

  /** `dep:<name>` names an optional dependency; another entry, a feature. */
  private featureRules(): void {
    const root = this.document.root;
    const features = root.entries.get('features');
    if (features?.value.kind !== 'table') {
      return;
    }
    const optional = new Set<string>();
    const all = new Set<string>();
    for (const section of ['dependencies', 'test-dependencies']) {
      const deps = root.entries.get(section);
      if (deps?.value.kind !== 'table') {
        continue;
      }
      for (const d of deps.value.entries.values()) {
        all.add(d.key);
        const opt = d.value.kind === 'table' ? d.value.entries.get('optional') : undefined;
        if (opt?.value.kind === 'boolean' && opt.value.value) {
          optional.add(d.key);
        }
      }
    }
    for (const f of features.value.entries.values()) {
      if (f.value.kind !== 'array') {
        continue;
      }
      for (const item of f.value.items) {
        if (item.kind !== 'string') {
          continue;
        }
        if (item.value.startsWith('dep:')) {
          const dep = item.value.slice(4);
          if (!all.has(dep)) {
            this.warning(`[features].${f.key}: '${dep}' is not a dependency, so this entry does nothing`, item.span);
          } else if (!optional.has(dep)) {
            this.warning(`[features].${f.key}: '${dep}' is not optional (optional = true), so it is always used`, item.span);
          }
        } else if (!features.value.entries.has(item.value)) {
          this.error(`[features].${f.key}: '${item.value}' is not a feature (an optional dependency is 'dep:${item.value}')`, item.span);
        }
      }
    }
  }
}
