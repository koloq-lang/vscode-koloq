// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * A `.kqprof` file, the profile `koloq-prof run` writes (Koloq doc/tools/spec/koloq-prof/,
 * format 1), and the views computed from it -- the same as `koloq-prof report`'s: per function its
 * inclusive time (once per stack), self time, self time with its natives and collections,
 * instructions, calls, allocations; the callers and callees of a function; the calling
 * context tree cut for a flame graph; the timeline. No VS Code here: the tests read it alone.
 */
import { NATIVE_NAMES } from './natives.generated';

export interface ProfileFunction {
  name: string;
  kind: 'koloq' | 'native' | 'wait' | 'gc';
  /**
   * a native's id, and its wait's (the native that waited); none for the VM's wait for a reply
   * outside a native, `[wait reply]`
   */
  native_id?: number;
}

export interface ProfileThread {
  id: number;
  charged_ns: number;
  cpu_ns: number;
  runs: number;
  calls: number;
}

export interface ProfileNative {
  id: number;
  calls: number;
  ns: number;
  cpu_ns: number;
}

export interface Profile {
  format: string;
  version: number;
  program: string;
  vm: string;
  platform: string;
  mode: string;
  /** "sampled": a node's calls are its samples, no instruction or allocation is counted */
  sample_period_ns?: number;
  time_unit: string;
  wall_ns: number;
  native_cpu: boolean;
  functions: ProfileFunction[];
  /** [function, parent, self_ns, instructions, calls, allocations, allocated_bytes]; node 0 the root */
  nodes: number[][];
  threads: ProfileThread[];
  natives: ProfileNative[];
  opcodes: { name: string; count: number }[];
  timeline_min_ns?: number;
  /** [thread, function, start_ns, length_ns] */
  timeline?: number[][];
  /** sampled: the source files the lines name, under their package's sources */
  files?: { path: string; package: string }[];
  /** sampled: [file, line, self_ns, self_nat_ns, incl_ns, samples, alloc_bytes] */
  lines?: number[][];
  /** each package's source directory when it ran (koloq-prof run --source-root, koloq profile) */
  source_roots?: Record<string, string>;
  /** the heap after each collection, and its peak walked */
  heap?: {
    /** [t_ns, thread, heap, kind, live_bytes, used_bytes] */
    collections: number[][];
    peak?: { t_ns: number; thread: number; heap: number; live_bytes: number; types: { name: string; objects: number; bytes: number }[];
      /** sampled: where the live sampled objects were born */
      sites?: { function: string; file: number; line: number; bytes: number; objects: number }[] };
  };
  /** when a `freeze` copied a value: the frozen region, its objects and the sites of `freeze` (koloq-prof 3.9) */
  frozen?: {
    reserved_bytes: number;
    used_bytes: number;
    blocks: number;
    bytes: number;
    types: { name: string; objects: number; bytes: number }[];
    sites: { function: string; file: number; line: number; freezes: number; bytes: number; objects: number }[];
  };
}

/** A file that is not a profile this reader knows: its message says why. */
export class ProfileError extends Error {}

export function parseProfile(text: string): Profile {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new ProfileError('not JSON');
  }
  const p = data as Profile;
  if (typeof p !== 'object' || p === null || p.format !== 'kqprof') {
    throw new ProfileError('not a Koloq profile');
  }
  if (p.version !== 1) {
    throw new ProfileError(`profile format version ${p.version}; this extension reads version 1`);
  }
  if (!Array.isArray(p.functions) || !Array.isArray(p.nodes) || p.nodes.length === 0) {
    throw new ProfileError('a profile without functions or nodes');
  }
  for (let i = 1; i < p.nodes.length; i++) {
    const n = p.nodes[i];
    if (!Array.isArray(n) || n.length !== 7 || n[0] < 0 || n[0] >= p.functions.length || n[1] < 0 || n[1] >= i) {
      throw new ProfileError(`node ${i} names a function or a parent out of range`);
    }
  }
  for (const r of p.lines ?? []) {
    if (!Array.isArray(r) || r.length < 6 || r[0] < 0 || r[0] >= (p.files ?? []).length) {
      throw new ProfileError('a source line names a file out of range');
    }
  }
  p.threads = p.threads ?? [];
  p.natives = p.natives ?? [];
  p.opcodes = p.opcodes ?? [];
  for (const f of p.functions) {
    f.name = nativeDisplayName(f);
  }
  return p;
}

/**
 * A native and its wait are written by their id (`[native 0x0501]`, `[wait 0x0501]`): the
 * VM has no names. Readers name them by `native_id` from the toolchain's catalog
 * (`[native actor_await_all]`), as `koloq-prof report` does; an id the catalog does not know
 * keeps its number.
 */
export function nativeDisplayName(f: ProfileFunction): string {
  if ((f.kind !== 'native' && f.kind !== 'wait') || f.native_id === undefined) {
    return f.name;
  }
  const name = NATIVE_NAMES.get(f.native_id);
  return name === undefined ? f.name : `[${f.kind} ${name}]`;
}

/** A Koloq symbol without the module suffix the compiler adds: `work_s70bcb78fcd` is `work`. */
export function displayName(name: string): string {
  const m = /^(.*)_s[0-9a-f]+$/.exec(name);
  return m && m[1].length > 0 ? m[1] : name;
}

export interface FunctionRow {
  index: number;
  name: string;
  symbol: string;
  kind: string;
  selfNs: number;
  inclNs: number;
  selfPlusNs: number;
  instructions: number;
  calls: number;
  allocations: number;
  bytes: number;
}

export interface Views {
  /** per node: its inclusive time */
  incl: number[];
  /** per node: its children */
  children: number[][];
  rows: FunctionRow[];
  totalNs: number;
  /** the time waited, in `totalNs`: the waits of the natives (sampled) and the VM's waits for a reply */
  waitNs: number;
  totalInstructions: number;
  totalCalls: number;
}

const F = 0, PARENT = 1, SELF = 2, INSTR = 3, CALLS = 4, ALLOCS = 5, BYTES = 6;

/**
 * The views of `koloq-prof report`: a function's inclusive time counts only its outermost nodes on
 * a stack (a recursive function once), its self+nat adds the natives and collections below it
 * up to the next Koloq frame. A wait -- a native's (`[wait sys_sleep]`) or the VM's for a reply
 * (`[wait reply]`) -- is in its callers' inclusive time and in `waitNs`, in no self+nat.
 */
export function computeViews(p: Profile): Views {
  const n = p.nodes.length;
  const incl = p.nodes.map(node => node[SELF]);
  for (let i = n - 1; i >= 1; i--) {
    incl[p.nodes[i][PARENT]] += incl[i];
  }
  const children: number[][] = p.nodes.map(() => []);
  for (let i = 1; i < n; i++) {
    children[p.nodes[i][PARENT]].push(i);
  }
  const rows: FunctionRow[] = p.functions.map((f, index) => ({
    index, name: displayName(f.name), symbol: f.name, kind: f.kind,
    selfNs: 0, inclNs: 0, selfPlusNs: 0, instructions: 0, calls: 0, allocations: 0, bytes: 0,
  }));
  const owner = new Array<number>(n).fill(-1);
  for (let i = 1; i < n; i++) {
    owner[i] = p.functions[p.nodes[i][F]].kind === 'koloq' ? i : owner[p.nodes[i][PARENT]];
  }
  const active = new Array<number>(p.functions.length).fill(0);
  let totalNs = 0, waitNs = 0, totalInstructions = 0, totalCalls = 0;
  // depth first, without recursion: a stack of [node, entered]
  const stack: [number, boolean][] = children[0].map(c => [c, false] as [number, boolean]);
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    const node = top[0];
    const f = p.nodes[node][F];
    if (top[1]) {
      active[f]--;
      stack.pop();
      continue;
    }
    top[1] = true;
    const row = rows[f];
    if (active[f] === 0) {
      row.inclNs += incl[node];
    }
    active[f]++;
    const nd = p.nodes[node];
    row.selfNs += nd[SELF];
    row.instructions += nd[INSTR];
    row.calls += nd[CALLS];
    row.allocations += nd[ALLOCS];
    row.bytes += nd[BYTES];
    if (p.functions[f].kind === 'wait') {
      // a wait is not its caller's work: out of self+nat, as koloq-prof
      waitNs += nd[SELF];
    } else if (owner[node] >= 0) {
      rows[p.nodes[owner[node]][F]].selfPlusNs += nd[SELF];
    }
    totalNs += nd[SELF];
    totalInstructions += nd[INSTR];
    totalCalls += nd[CALLS];
    for (const c of children[node]) {
      stack.push([c, false]);
    }
  }
  return { incl, children, rows, totalNs, waitNs, totalInstructions, totalCalls };
}

export interface Related {
  name: string;
  symbol: string;
  inclNs: number;
  calls: number;
}

/** The callers (`callers` true) or the callees of function `index`, with the inclusive time of those calls. */
export function related(p: Profile, v: Views, index: number, callers: boolean): Related[] {
  const acc = new Map<number, Related>();
  for (let i = 1; i < p.nodes.length; i++) {
    const parent = p.nodes[i][PARENT];
    if (parent === 0) {
      continue;
    }
    const other = callers
      ? (p.nodes[i][F] === index ? p.nodes[parent][F] : -1)
      : (p.nodes[parent][F] === index ? p.nodes[i][F] : -1);
    if (other < 0) {
      continue;
    }
    const r = acc.get(other) ?? { name: displayName(p.functions[other].name), symbol: p.functions[other].name, inclNs: 0, calls: 0 };
    r.inclNs += v.incl[i];
    r.calls += p.nodes[i][CALLS];
    acc.set(other, r);
  }
  return [...acc.values()].sort((a, b) => b.inclNs - a.inclNs);
}

/** A flame graph's node: the tree cut to what can be seen. */
export interface FlameNode {
  name: string;
  kind: string;
  value: number;
  self: number;
  children: FlameNode[];
}

/**
 * The calling context tree for a flame graph: a node whose inclusive time is under `minShare`
 * of the total is left out (a million contexts are not drawn; their time stays in their
 * parent's width). The root's children are the stacks' bottom frames.
 */
export function flameTree(p: Profile, v: Views, minShare = 0.001): FlameNode {
  const total = v.incl[0] || 1;
  const build = (node: number): FlameNode => {
    const fn = node === 0 ? undefined : p.functions[p.nodes[node][F]];
    return {
      name: fn ? displayName(fn.name) : 'all',
      kind: fn ? fn.kind : 'root',
      value: v.incl[node],
      self: p.nodes[node][SELF],
      children: v.children[node]
        .filter(c => v.incl[c] / total >= minShare)
        .sort((a, b) => v.incl[b] - v.incl[a])
        .map(build),
    };
  };
  return build(0);
}

/** A heap's live bytes over the run: its largest and last, and its points. */
export interface HeapSeries {
  heap: number;
  maxLive: number;
  maxTNs: number;
  lastLive: number;
  collections: number;
  /** [t_ns, live_bytes] after each collection */
  points: [number, number][];
}

export interface HeapSummary {
  /** collections by kind: young, mature, old, full, compaction */
  kinds: number[];
  /** the heaps, the largest first */
  heaps: HeapSeries[];
  peak?: { tNs: number; heap: number; thread: number; liveBytes: number; types: { name: string; objects: number; bytes: number }[];
    births: { function: string; where: string; bytes: number; samples: number }[] };
}

/** The heap of `p` as `koloq-prof report --heap` shows it: undefined when no collection ran. */
export function heapSummary(p: Profile): HeapSummary | undefined {
  if (!p.heap || !Array.isArray(p.heap.collections) || p.heap.collections.length === 0) {
    return undefined;
  }
  const kinds = [0, 0, 0, 0, 0];
  const byHeap = new Map<number, HeapSeries>();
  for (const [t, , heap, kind, live] of p.heap.collections) {
    if (kind >= 0 && kind < kinds.length) {
      kinds[kind]++;
    }
    let s = byHeap.get(heap);
    if (!s) {
      s = { heap, maxLive: 0, maxTNs: 0, lastLive: 0, collections: 0, points: [] };
      byHeap.set(heap, s);
    }
    s.collections++;
    s.lastLive = live;
    s.points.push([t, live]);
    if (live > s.maxLive) {
      s.maxLive = live;
      s.maxTNs = t;
    }
  }
  const heaps = [...byHeap.values()].sort((a, b) => b.maxLive - a.maxLive);
  const pk = p.heap.peak;
  let peak: HeapSummary['peak'];
  if (pk) {
    const merged = new Map<string, { name: string; objects: number; bytes: number }>();
    for (const t of pk.types ?? []) {   // types of one name together (dynamic and fixed arrays)
      const m = merged.get(t.name) ?? { name: t.name, objects: 0, bytes: 0 };
      m.objects += t.objects;
      m.bytes += t.bytes;
      merged.set(t.name, m);
    }
    peak = { tNs: pk.t_ns, heap: pk.heap, thread: pk.thread, liveBytes: pk.live_bytes, types: [...merged.values()].sort((a, b) => b.bytes - a.bytes),
      births: (pk.sites ?? []).map(s => ({ function: displayName(s.function), samples: s.objects, bytes: s.bytes,
        where: s.file >= 0 && p.files?.[s.file] ? `${p.files[s.file].path}:${s.line}` : '' })) };
  }
  return { kinds, heaps, peak };
}

/** The frozen region of a run (koloq-prof 3.9), as `koloq-prof report --heap` shows it. */
export interface FrozenSummary {
  /** reserved by `kqvm --frozen-size` */
  reservedBytes: number;
  /** taken by its blocks, whole pages each */
  usedBytes: number;
  blocks: number;
  /** the payload of its objects */
  bytes: number;
  types: { name: string; objects: number; bytes: number }[];
  sites: { function: string; where: string; freezes: number; bytes: number; objects: number }[];
}

/** The frozen region of `p`: undefined when the program froze nothing. */
export function frozenSummary(p: Profile): FrozenSummary | undefined {
  const f = p.frozen;
  if (!f || typeof f !== 'object') {
    return undefined;
  }
  const byBytes = <T extends { bytes: number }>(a: T, b: T) => b.bytes - a.bytes;
  return {
    reservedBytes: f.reserved_bytes ?? 0, usedBytes: f.used_bytes ?? 0, blocks: f.blocks ?? 0, bytes: f.bytes ?? 0,
    types: [...(f.types ?? [])].sort(byBytes),
    sites: (f.sites ?? []).map(s => ({ function: displayName(s.function), freezes: s.freezes, bytes: s.bytes, objects: s.objects,
      where: s.file >= 0 && p.files?.[s.file] ? `${p.files[s.file].path}:${s.line}` : '' })).sort(byBytes),
  };
}

/** A function in two profiles: matched by its shown name, as `koloq-prof diff` does. */
export interface CompareRow {
  name: string;
  selfA: number;
  selfB: number;
  inclA: number;
  inclB: number;
}

/** `before` against `after` by function, the largest change of inclusive time first (or of self time, `bySelf`). */
export function compareViews(before: Profile, after: Profile, bySelf = false): { rows: CompareRow[]; totalA: number; totalB: number } {
  const va = computeViews(before);
  const vb = computeViews(after);
  const rows = new Map<string, CompareRow>();
  const row = (name: string) => {
    let r = rows.get(name);
    if (!r) {
      r = { name, selfA: 0, selfB: 0, inclA: 0, inclB: 0 };
      rows.set(name, r);
    }
    return r;
  };
  for (const r of va.rows) {
    const c = row(r.name);
    c.selfA += r.selfNs;
    c.inclA += r.inclNs;
  }
  for (const r of vb.rows) {
    const c = row(r.name);
    c.selfB += r.selfNs;
    c.inclB += r.inclNs;
  }
  const key = (r: CompareRow) => Math.abs(bySelf ? r.selfB - r.selfA : r.inclB - r.inclA);
  return { rows: [...rows.values()].filter(r => key(r) > 0).sort((a, b) => key(b) - key(a)), totalA: va.totalNs, totalB: vb.totalNs };
}
