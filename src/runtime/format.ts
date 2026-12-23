// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * The actor runtime's files (`doc/tools/spec/runtime-config.md`): an actor
 * descriptor (`.actor`, 2) and `runtime.toml` (3), line-oriented TOML. Their lines, their
 * keys and the checks the VM and `koloq build` make, with the same messages. No VS Code
 * here: the tests read it alone.
 */

/** A line of the file, once its comment is cut (1). */
export type RuntimeLine =
  | { kind: 'blank'; line: number }
  | { kind: 'section'; line: number; name: string; start: number; end: number; text: string }
  | {
    kind: 'key'; line: number; section: string; key: string; keyStart: number; keyEnd: number;
    /** the line without its comment, trimmed, as the VM's messages quote it */
    text: string;
    /** the value as written, its kind, and where it is */
    raw: string; value: string | number | string[] | undefined; valueKind: 'string' | 'integer' | 'list' | 'other'; valueStart: number; valueEnd: number;
    /** what is wrong with the value as TOML, as `koloq build` says it (`invalid TOML: …`): a string not closed, more than one word */
    toml?: string;
  }
  | { kind: 'bad'; line: number; text: string };

/** Where a comment starts on `text`: `#` outside a double-quoted string, else its length. */
export function commentAt(text: string): number {
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && quoted) {
      i++;
    } else if (text[i] === '"') {
      quoted = !quoted;
    } else if (text[i] === '#' && !quoted) {
      return i;
    }
  }
  return text.length;
}

/** The lines of `text` (1): blank or a comment, a section, `key = value`, or another form. */
export function parseRuntimeFile(text: string): RuntimeLine[] {
  const out: RuntimeLine[] = [];
  let section = '';
  text.split(/\r?\n/).forEach((full, line) => {
    const code = full.substring(0, commentAt(full));
    const trimmed = code.trim();
    const lead = code.length - code.trimStart().length;
    if (!trimmed) {
      out.push({ kind: 'blank', line });
      return;
    }
    const s = /^\[\s*([^\]]*?)\s*\]$/.exec(trimmed);
    if (s) {
      section = s[1];
      out.push({ kind: 'section', line, name: section, start: lead, end: lead + trimmed.length, text: trimmed });
      return;
    }
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.*)$/.exec(trimmed);
    if (!kv) {
      out.push({ kind: 'bad', line, text: trimmed });
      return;
    }
    const raw = kv[2].trim();
    const valueStart = lead + trimmed.length - kv[2].length + (kv[2].length - kv[2].trimStart().length);
    let value: string | number | string[] | undefined;
    let valueKind: 'string' | 'integer' | 'list' | 'other' = 'other';
    const str = /^"((?:[^"\\]|\\.)*)"$/.exec(raw);
    const list = parseStringList(raw);
    if (list) {
      value = list;
      valueKind = 'list';
    } else if (str) {
      value = str[1].replace(/\\(.)/g, '$1');
      valueKind = 'string';
    } else if (/^[0-9]+$/.test(raw)) {
      value = Number(raw);
      valueKind = 'integer';
    }
    if (!raw) {
      out.push({ kind: 'bad', line, text: trimmed });
      return;
    }
    let toml: string | undefined;
    if (valueKind === 'other') {
      // a key line still, checked by its key as the VM and `koloq build` do (`64M`, `worker`): one word
      value = raw;
      if (raw.startsWith('"')) {
        toml = /^"(?:[^"\\]|\\.)*"/.test(raw) ? 'expected the end of the line' : 'a newline in a single-line string';
      } else if (/\s/.test(raw)) {
        toml = 'expected the end of the line';
      }
    }
    out.push({
      kind: 'key', line, section, key: kv[1], keyStart: lead, keyEnd: lead + kv[1].length, text: trimmed,
      raw, value, valueKind, valueStart, valueEnd: valueStart + raw.length, toml,
    });
  });
  return out;
}

/**
 * The strings of a list on one line (`["a", "b"]`, a comma after the last allowed), or
 * undefined when `raw` is not one. The VM reads a descriptor line by line: a list over
 * several lines makes its next lines refused.
 */
export function parseStringList(raw: string): string[] | undefined {
  if (!raw.startsWith('[') || !raw.endsWith(']')) {
    return undefined;
  }
  const out: string[] = [];
  const item = /^\s*"((?:[^"\\]|\\.)*)"\s*(?:,|$)/;
  let rest = raw.slice(1, -1);
  while (rest.trim()) {
    const m = item.exec(rest);
    if (!m) {
      return undefined;
    }
    out.push(m[1].replace(/\\(.)/g, '$1'));
    rest = rest.slice(m[0].length);
  }
  return out;
}

const MAX_INT = 2147483647;

/** What a key takes: a string, an integer within bounds, a choice, a duration, a size; its default and meaning (runtime-config 2.3, 3.2). */
export interface KeySpec {
  key: string;
  kind: 'string' | 'integer' | 'choice' | 'pool' | 'duration' | 'size' | 'targets';
  /** an integer's least value; a duration's, in milliseconds */
  min?: number;
  choices?: string[];
  default?: string;
  /** what the key is completed with when it has no default */
  example?: string;
  required?: boolean;
  doc: string;
}

/** The keys of a descriptor, by section (runtime-config 2.3). */
export const DESCRIPTOR_KEYS: Record<string, KeySpec[]> = {
  actor: [
    { key: 'class', kind: 'string', required: true, doc: 'The class described, written as in the code (`"Worker"`, `"workers.Listener"` for a class of module `workers`).' },
    { key: 'name', kind: 'string', doc: 'Registers each actor of the class under this name (`lang.actor.lookup`); the last spawned wins.' },
    { key: 'pool', kind: 'pool', default: '"actors"', doc: 'The worker pool of the actors of the class, when `spawn<T>(pool: …)` gives none.' },
    { key: 'call_wait_timeout', kind: 'duration', min: 1, example: '30s', doc: 'Bounds an `await` to an actor of this class; takes priority over `runtime.toml`. None by default.' },
    { key: 'heap_size', kind: 'size', example: '64M', doc: 'The heap of each actor of the class, as `kqvm --heap-size` takes it; the creator\'s by default.' },
    { key: 'stack_size', kind: 'size', example: '256K', doc: 'The stack of each actor of the class, as `kqvm --stack-size` takes it; the creator\'s by default.' },
  ],
  supervision: [
    { key: 'strategy', kind: 'choice', choices: ['one-for-one', 'one-for-all', 'rest-for-one'], default: '"one-for-one"', doc: 'Which actors of the class restart with a failed one (language 11.7.4).' },
    { key: 'max_restarts', kind: 'integer', min: 0, default: '3', doc: 'Restarts allowed within `within`; past them, a failure ends the program.' },
    { key: 'within', kind: 'duration', min: 1, default: '"1min"', doc: 'The window of `max_restarts`.' },
  ],
  restart: [
    { key: 'policy', kind: 'choice', choices: ['always', 'on-failure', 'never'], default: '"on-failure"', doc: 'When a failed or stopped actor restarts (language 11.7.3).' },
    { key: 'backoff', kind: 'choice', choices: ['none', 'linear', 'exponential'], default: '"none"', doc: 'How the delay before a restart grows: `initial_delay × n` (linear), `initial_delay × 2^(n−1)` (exponential), capped at `max_delay`.' },
    { key: 'initial_delay', kind: 'duration', min: 0, default: '"0s"', doc: 'The base delay before a restart.' },
    { key: 'max_delay', kind: 'duration', min: 0, default: '"0s" (no cap)', doc: 'The largest delay before a restart.' },
  ],
  mailbox: [
    { key: 'limit', kind: 'integer', min: 1, example: '1000', doc: 'The messages of methods that may wait in the mailbox of an actor of the class; the lifecycle messages never count. No bound by default.' },
    { key: 'when_full', kind: 'choice', choices: ['reject', 'wait', 'drop-oldest'], default: '"reject"', doc: 'What a message meets when the mailbox is full: refused, its sender waiting for room within its call time limit, or replacing the oldest waiting message.' },
    { key: 'expired', kind: 'choice', choices: ['run', 'drop'], default: '"run"', doc: 'A call of this process whose caller\'s deadline (`await ... within`) passed before it began: run with no time left, or dropped and counted (`ActorInfo.expired()`). A call under its chain\'s deadline, or from another node, is dropped under either; a call without a reply has no deadline.' },
  ],
  stream: [
    { key: 'credits', kind: 'integer', min: 1, default: '16', doc: 'The values a stream of a method of the class may hold for its reader.' },
    { key: 'when_full', kind: 'choice', choices: ['wait', 'drop-oldest'], default: '"wait"', doc: 'What a `yield` meets past the credits: the method waits for room, or the oldest value is dropped.' },
  ],
  lifecycle: [
    { key: 'start', kind: 'choice', choices: ['on-demand', 'boot'], default: '"on-demand"', doc: 'When the actor starts: at its first use, or with the application. Checked by `koloq build`; the VM does not read it.' },
  ],
  relations: [
    { key: 'requires', kind: 'targets', doc: 'What the actor needs: each starts before it and must be ready; if one fails, the actor does not start, and it stops when one is stopped.' },
    { key: 'wants', kind: 'targets', doc: 'What the actor would like: each starts with it, and its failure does not stop the actor. The one relation a cycle may go through.' },
    { key: 'after', kind: 'targets', doc: 'An order without a need: each that starts does so before the actor, and the actor stops before it.' },
    { key: 'binds_to', kind: 'targets', doc: 'Lives bound together: as `requires` at start, and the actor stops as soon as one of them stops, for any reason.' },
    { key: 'part_of', kind: 'targets', doc: 'What the actor is part of: when one of them is stopped or restarted, so is the actor.' },
    { key: 'ready', kind: 'choice', choices: ['start', 'explicit'], default: '"start"', doc: 'When the actor is ready: at the end of `onStart`, or when it calls `self.ready()`. Messages that arrive before are held.' },
    { key: 'ready_timeout', kind: 'duration', min: 1, example: '8s', doc: 'How long the actor may take to be ready; past it, it has failed. Over 0.' },
  ],
};

/** The sections of a descriptor that `koloq build` checks and the VM does not read (koloq 7.3 rule 5): `[relations]` refuses an unknown key, `[lifecycle]` lets one pass. */
export const BUILD_SECTIONS = ['lifecycle', 'relations'];

/** The keys of `runtime.toml`: `[runtime]`, and each `[runtime.pools.<name>]` (runtime-config 3.2). */
export const RUNTIME_KEYS: Record<'runtime' | 'pool', KeySpec[]> = {
  runtime: [
    { key: 'call_wait_timeout', kind: 'duration', min: 1, example: '30s', doc: 'How long an `await` waits for its reply (language 11.8.2); none by default. Not under the debugger.' },
    { key: 'remote_timeout', kind: 'duration', min: 1, default: '"30s"', doc: 'How long an `await` of an actor of another node waits when nothing else bounds it (language 11.8.6); `kqvm --remote-timeout` takes priority.' },
  ],
  pool: [
    { key: 'threads', kind: 'integer', min: 1, default: 'one per core', doc: 'The number of workers of the pool; `kqvm --workers <n>` takes priority for the pool `actors`.' },
    { key: 'type', kind: 'string', doc: 'Descriptive only.' },
  ],
};

/** The names the time keys had before 1.0, refused with the new form (runtime-config 2.3): section, old key, new key, an example; `runtime` is runtime.toml's. */
export const RENAMED: [string, string, string, string][] = [
  ['actor', 'call_wait_timeout_ms', 'call_wait_timeout', '30s'],
  ['supervision', 'within_seconds', 'within', '1min'],
  ['restart', 'initial_delay_ms', 'initial_delay', '500ms'],
  ['restart', 'max_delay_ms', 'max_delay', '30s'],
  ['runtime', 'call_wait_timeout_ms', 'call_wait_timeout', '30s'],
];

const renamedText = (to: string, example: string) => `renamed: write \`${to} = "${example}"\`, a duration in a string`;

/** The longest duration a key takes: 2^31−1 milliseconds. */
export const LONGEST = '24day 20h 31min 23s 647ms';
const spanText = (least: string) => `a duration in a string, from ${least} to ${LONGEST} ("30s", "1min 30s")`;
/** A target of a relation (koloq 7.3 rule 5): an actor class of the application, a service `cnx:…`, an external dependency `ext:…`. */
const TARGET_TEXT = 'a list of targets on one line: actor classes ("shop.LocalCache"), services ("cnx:shop.database"), external dependencies ("ext:pgsql")';

const SIZE_TEXT: Record<string, string> = {
  heap_size: 'a size in a string, as `kqvm --heap-size` takes it (`heap_size = "64M"`, "3G"), or a number of bytes',
  stack_size: 'a size in a string, as `kqvm --stack-size` takes it (`stack_size = "256K"`), or a number of bytes',
};

/** The units of a span, in nanoseconds (systemd.time(7), as `time.span` and the VM read them). */
const SPAN_UNITS: Record<string, bigint> = (() => {
  const ns = 1n, us = 1000n, ms = 1000000n, s = 1000000000n, min = 60n * s, h = 60n * min, d = 24n * h;
  const out: Record<string, bigint> = {};
  const put = (names: string[], v: bigint) => names.forEach(n => (out[n] = v));
  put(['ns', 'nsec'], ns);
  put(['us', 'usec', 'µs', 'μs'], us);
  put(['ms', 'msec'], ms);
  put(['s', 'sec', 'second', 'seconds'], s);
  put(['m', 'min', 'minute', 'minutes'], min);
  put(['h', 'hr', 'hour', 'hours'], h);
  put(['d', 'day', 'days'], d);
  put(['w', 'week', 'weeks'], 7n * d);
  put(['M', 'month', 'months'], 2629800n * s);
  put(['y', 'year', 'years'], 31557600n * s);
  return out;
})();
const NS_MAX = 9223372036854775807n;

/**
 * A duration as systemd.time(7) writes one (`"30s"`, `"1h 30min"`, `"1.5h"`): one or more
 * numbers, each with its unit; its value in nanoseconds (a part below one cut), or undefined
 * when it is not one (a number without a unit, a sign, an unknown unit, too long).
 */
export function parseSpanNs(text: string): bigint | undefined {
  let i = 0;
  let total = 0n;
  let parts = 0;
  const t = text;
  const space = () => { while (i < t.length && (t[i] === ' ' || t[i] === '\t')) { i++; } };
  space();
  while (i < t.length) {
    const num = /^(\d+)(?:\.(\d+))?|^\.(\d+)/.exec(t.slice(i));
    if (!num) {
      return undefined;
    }
    i += num[0].length;
    const whole = BigInt(num[1] ?? '0');
    const fraction = num[2] ?? num[3] ?? '';
    space();
    const unit = /^[A-Za-zµμ]+/.exec(t.slice(i));
    if (!unit || SPAN_UNITS[unit[0]] === undefined) {
      return undefined;
    }
    i += unit[0].length;
    const per = SPAN_UNITS[unit[0]];
    total += whole * per + (fraction ? (BigInt(fraction) * per) / 10n ** BigInt(fraction.length) : 0n);
    if (total > NS_MAX) {
      return undefined;
    }
    parts++;
    space();
  }
  return parts > 0 ? total : undefined;
}

/** A size as `kqvm --heap-size` takes it: a number (a fraction allowed), then K, M or G and B, in either case; its bytes, or 0. */
export function parseSize(text: string): number {
  const m = /^[ \t]*((?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)[ \t]*([kKmMgG])?[bB]?[ \t]*$/.exec(text);
  if (!m) {
    return 0;
  }
  const value = Number(m[1]);
  const factor = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }[(m[2] ?? '').toLowerCase() as 'k' | 'm' | 'g'] ?? 1;
  return value > 0 ? Math.floor(value * factor) : 0;
}

/** A pool name (runtime-config 3.2 rule 1). */
export const POOL_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const POOL_SECTION = /^runtime\.pools\.(.*)$/;

export interface RuntimeProblem {
  line: number;
  start: number;
  end: number;
  severity: 'error' | 'warning' | 'hint';
  message: string;
  /** The code a configuration schema gives the error (`KAM-E102`), shown as the diagnostic's code. */
  code?: string;
}

/** Whether `value` fits `spec`; the message's `<what>` when it does not. */
function invalid(spec: KeySpec, l: Extract<RuntimeLine, { kind: 'key' }>): string | undefined {
  switch (spec.kind) {
    case 'string':
      return l.valueKind === 'string' ? undefined : 'a string';
    case 'pool':
      return l.valueKind === 'string' && POOL_NAME.test(String(l.value)) ? undefined
        : "a pool name (1 to 64 letters, digits, '_' or '-')";
    case 'choice':
      return l.valueKind === 'string' && spec.choices!.includes(String(l.value)) ? undefined
        : spec.choices!.map(c => `"${c}"`).join(', ').replace(/, ([^,]*)$/, ' or $1');
    case 'integer': {
      const n = l.valueKind === 'integer' ? Number(l.value) : NaN;
      return !isNaN(n) && n >= (spec.min ?? 0) && n <= MAX_INT ? undefined
        : `an integer from ${spec.min ?? 0} to ${MAX_INT}`;
    }
    case 'duration': {
      const ns = l.valueKind === 'string' ? parseSpanNs(String(l.value)) : undefined;
      const ms = ns === undefined ? -1n : ns / 1000000n;
      return ms >= BigInt(spec.min ?? 0) && ms <= BigInt(MAX_INT) ? undefined : spanText(spec.min ? '1ms' : '0s');
    }
    case 'size':
      // a size in a string (`"64M"`), or a number of bytes written bare; `64M` without quotes is refused
      return (l.valueKind === 'string' && parseSize(String(l.value)) > 0) || (l.valueKind === 'integer' && Number(l.value) > 0)
        ? undefined : SIZE_TEXT[spec.key];
    case 'targets':
      return l.valueKind === 'list' ? undefined : TARGET_TEXT;
  }
}

/** What is wrong with a target of a relation, as `koloq build` says it; undefined when it names something. */
function badTarget(key: string, target: string): string | undefined {
  if (!target) {
    return `[relations].${key} holds a target that is not a name`;
  }
  if (target === 'cnx:' || target === 'ext:') {
    return `[relations].${key}: '${target}' names nothing`;
  }
  return undefined;
}

const lineProblem = (l: RuntimeLine & { kind: 'bad' }): RuntimeProblem => ({
  line: l.line, start: 0, end: 1000, severity: 'error',
  message: `line ${l.line + 1} is not 'key = value' nor a [section]: ${l.text}`,
});

/** The problems of a descriptor (runtime-config 2.2): the VM refuses a spawn of its class with the first error. */
export function checkDescriptor(lines: RuntimeLine[]): RuntimeProblem[] {
  const out: RuntimeProblem[] = [];
  let className: string | undefined;
  // what `koloq build` reads as TOML first: a section or a key of a section defined twice
  const sections = new Set<string>();
  const keys = new Set<string>();
  const toml = (l: RuntimeLine, what: string) =>
    out.push({ line: l.line, start: 0, end: 1000, severity: 'error', message: `invalid TOML: ${what}` });
  for (const l of lines) {
    if (l.kind === 'section') {
      if (sections.has(l.name)) {
        toml(l, `[${l.name}] is defined twice`);
      }
      sections.add(l.name);
    } else if (l.kind === 'key') {
      const key = `${l.section}\u0000${l.key}`;
      if (keys.has(key)) {
        toml(l, `'${l.key}' is defined twice`);
        continue;
      }
      keys.add(key);
    }
    if (l.kind === 'bad') {
      out.push(lineProblem(l));
    } else if (l.kind === 'section' && !DESCRIPTOR_KEYS[l.name]) {
      out.push({ line: l.line, start: l.start, end: l.end, severity: 'hint', message: `[${l.name}] is not a section of a descriptor: ignored (a later version may read it)` });
    } else if (l.kind === 'key' && l.toml) {
      toml(l, l.toml);
    } else if (l.kind === 'key') {
      const renamed = RENAMED.find(([section, key]) => section === l.section && key === l.key && section !== 'runtime');
      if (renamed) {
        out.push({ line: l.line, start: l.keyStart, end: l.keyEnd, severity: 'error', message: `line ${l.line + 1}: [${l.section}].${l.key} must be ${renamedText(renamed[2], renamed[3])}: ${l.text}` });
        continue;
      }
      const spec = DESCRIPTOR_KEYS[l.section]?.find(k => k.key === l.key);
      if (!spec) {
        if (l.section === 'relations') {
          out.push({ line: l.line, start: l.keyStart, end: l.keyEnd, severity: 'error', message: `line ${l.line + 1}: unknown key [relations].${l.key} (${DESCRIPTOR_KEYS.relations.map(k => k.key).join(', ')})` });
        } else if (DESCRIPTOR_KEYS[l.section] && l.section !== 'lifecycle') {
          out.push({ line: l.line, start: l.keyStart, end: l.keyEnd, severity: 'hint', message: `[${l.section}].${l.key} is not a key of a descriptor: ignored` });
        }
        continue;
      }
      if (spec.key === 'class' && l.section === 'actor') {
        className = l.valueKind === 'string' ? String(l.value).trim() : '';
      }
      const what = invalid(spec, l);
      if (what) {
        out.push({ line: l.line, start: l.valueStart, end: l.valueEnd, severity: 'error', message: `line ${l.line + 1}: [${l.section}].${l.key} must be ${what}: ${l.text}` });
      } else if (spec.kind === 'targets') {
        const bad = (l.value as string[]).map(t => badTarget(l.key, t)).find(m => m);
        if (bad) {
          out.push({ line: l.line, start: l.valueStart, end: l.valueEnd, severity: 'error', message: `line ${l.line + 1}: ${bad}` });
        }
      }
    }
  }
  if (!className) {
    const header = lines.find(l => l.kind === 'section' && l.name === 'actor');
    out.push({ line: header?.line ?? 0, start: 0, end: 1000, severity: 'error', message: '[actor].class is missing' });
  }
  return out;
}

/** The `[actor].class` of a descriptor, its line and columns; undefined when it has none. */
export function descriptorClass(lines: RuntimeLine[]): { name: string; line: number; start: number; end: number } | undefined {
  const l = lines.find(x => x.kind === 'key' && x.section === 'actor' && x.key === 'class' && x.valueKind === 'string');
  return l && l.kind === 'key' ? { name: String(l.value).trim(), line: l.line, start: l.valueStart + 1, end: l.valueEnd - 1 } : undefined;
}

/** The problems of `runtime.toml` (runtime-config 3.3): strict, the program does not start on the first. */
export function checkRuntimeToml(lines: RuntimeLine[]): RuntimeProblem[] {
  const out: RuntimeProblem[] = [];
  const pools = new Set<string>();
  for (const l of lines) {
    if (l.kind === 'bad') {
      out.push(lineProblem(l));
    } else if (l.kind === 'section') {
      const pool = POOL_SECTION.exec(l.name);
      if (pool) {
        if (!POOL_NAME.test(pool[1])) {
          // a pool's name is 1 to 64 letters, digits, _ or -: the VM knows no other section
          out.push({ line: l.line, start: l.start, end: l.end, severity: 'error', message: `line ${l.line + 1}: unknown section ${l.text}` });
        } else if (pools.add(pool[1]).size > 32) {
          out.push({ line: l.line, start: l.start, end: l.end, severity: 'error', message: `line ${l.line + 1}: more than 32 pools: ${l.text}` });
        }
      } else if (l.name !== 'runtime') {
        out.push({ line: l.line, start: l.start, end: l.end, severity: 'error', message: `line ${l.line + 1}: unknown section ${l.text}` });
      }
    } else if (l.kind === 'key') {
      if (!l.section) {
        out.push({ line: l.line, start: l.keyStart, end: l.keyEnd, severity: 'error', message: `line ${l.line + 1}: '${l.key}' is outside any section` });
        continue;
      }
      const keys = l.section === 'runtime' ? RUNTIME_KEYS.runtime : POOL_SECTION.test(l.section) ? RUNTIME_KEYS.pool : undefined;
      if (!keys) {
        continue;  // the section is already reported
      }
      const renamed = l.section === 'runtime' ? RENAMED.find(([section, key]) => section === 'runtime' && key === l.key) : undefined;
      if (renamed) {
        out.push({ line: l.line, start: l.keyStart, end: l.keyEnd, severity: 'error', message: `line ${l.line + 1}: ${l.key} ${renamedText(renamed[2], renamed[3])}: ${l.text}` });
        continue;
      }
      const spec = keys.find(k => k.key === l.key);
      if (!spec) {
        out.push({ line: l.line, start: l.keyStart, end: l.keyEnd, severity: 'error', message: `line ${l.line + 1}: unknown key '${l.key}' in [${l.section}]` });
        continue;
      }
      if (invalid(spec, l)) {
        const what = spec.kind === 'integer' ? 'a positive integer' : spec.kind === 'duration' ? spanText('1ms') : 'a string';
        out.push({ line: l.line, start: l.valueStart, end: l.valueEnd, severity: 'error', message: `line ${l.line + 1}: ${l.key} must be ${what}: ${l.text}` });
      }
    }
  }
  return out;
}

/** The pools a `runtime.toml` names. */
export function poolNames(lines: RuntimeLine[]): string[] {
  return lines.flatMap(l => {
    const m = l.kind === 'section' ? POOL_SECTION.exec(l.name) : null;
    return m ? [m[1]] : [];
  });
}
