// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { ProfileMargin } from './margin';
import { compareViews, computeViews, displayName, flameTree, frozenSummary, heapSummary, parseProfile, Profile, ProfileError, related, Views } from './model';

/**
 * The `.kqprof` viewer: a profile `koloq-prof run` wrote, as `koloq-prof report` reads
 * it -- the head and the threads, the functions (sortable, filtered), a function's callers and
 * callees, a flame graph that zooms on a click, and the timeline when one was recorded. A
 * function's name leads to its definition through the language server's workspace symbols
 * (a sampled profile's source lines also go to the editors' margins: margin.ts).
 */
export const PROFILE_VIEW_TYPE = 'koloq.profileViewer';

/** The most functions the table shows, and the most spans the timeline draws. */
const MAX_ROWS = 3000;
const MAX_SPANS = 20000;

interface Loaded {
  profile: Profile;
  views: Views;
}

class ProfileDocument implements vscode.CustomDocument {
  loaded?: Loaded;
  error?: string;

  constructor(readonly uri: vscode.Uri) {
    try {
      const profile = parseProfile(fs.readFileSync(uri.fsPath, 'utf8'));
      this.loaded = { profile, views: computeViews(profile) };
    } catch (e) {
      this.error = e instanceof ProfileError ? e.message : `cannot read it (${(e as Error).message})`;
    }
  }

  dispose(): void {
    this.loaded = undefined;
  }
}

/** A profile to compare an opened one with (Compare Profiles): the one before, by name. */
export interface Baseline {
  profile: Profile;
  name: string;
}

/** The data the page draws, all computed here: the page only renders. */
function pageData(doc: ProfileDocument, baseline?: Baseline) {
  const { profile: p, views: v } = doc.loaded!;
  const rows = [...v.rows].sort((a, b) => b.inclNs - a.inclNs).slice(0, MAX_ROWS);
  let spans: { t: number; name: string; kind: string; start: number; len: number }[] = [];
  if (p.timeline) {
    spans = p.timeline.slice(0, MAX_SPANS).map(s => ({
      t: s[0], name: rows.find(r => r.index === s[1])?.name ?? p.functions[s[1]]?.name ?? '?',
      kind: p.functions[s[1]]?.kind ?? 'koloq', start: s[2], len: s[3],
    }));
  }
  return {
    file: path.basename(doc.uri.fsPath),
    program: p.program, vm: p.vm, platform: p.platform, mode: p.mode, wallNs: p.wall_ns,
    sampled: p.mode === 'sampled', periodUs: Math.round((p.sample_period_ns ?? 0) / 1000),
    totalNs: v.totalNs, waitNs: v.waitNs, instructions: v.totalInstructions, calls: v.totalCalls,
    contexts: p.nodes.length - 1, functionCount: p.functions.length,
    threads: p.threads, rows, rowsCut: v.rows.length > MAX_ROWS,
    flame: flameTree(p, v),
    timeline: p.timeline ? { minNs: p.timeline_min_ns ?? 0, spans, cut: p.timeline.length > MAX_SPANS } : undefined,
    heap: heapView(p),
    frozen: frozenView(p),
    compare: baseline ? compareView(baseline, p) : undefined,
  };
}

/** The compare tab's data: the first 500 functions by the change of their inclusive time. */
function compareView(baseline: Baseline, p: Profile) {
  const c = compareViews(baseline.profile, p);
  return { against: baseline.name, sameMode: baseline.profile.mode === p.mode, totalA: c.totalA, totalB: c.totalB,
    rows: c.rows.slice(0, 500).map(r => ({ ...r, name: displayName(r.name) })) };
}

/** The heap tab's data: the five largest heaps' curves (at most 400 points each), the peak's first 200 types. */
function heapView(p: Profile) {
  const h = heapSummary(p);
  if (!h) {
    return undefined;
  }
  const curves = h.heaps.slice(0, 5).map(s => {
    const step = Math.max(1, Math.ceil(s.points.length / 400));
    return { heap: s.heap, points: s.points.filter((_, i) => i % step === 0 || i === s.points.length - 1) };
  });
  return { kinds: h.kinds, heaps: h.heaps.slice(0, 50).map(({ points: _, ...rest }) => rest), curves,
    peak: h.peak ? { ...h.peak, types: h.peak.types.slice(0, 200), births: h.peak.births.slice(0, 100) } : undefined };
}

/** The frozen region's data, its first 200 types and 100 sites. */
function frozenView(p: Profile) {
  const f = frozenSummary(p);
  return f ? { ...f, types: f.types.slice(0, 200), sites: f.sites.slice(0, 100) } : undefined;
}

/** Opens the definition of a profiled function: `Class@method` or `name`, by the workspace symbols. */
export async function openFunction(name: string): Promise<boolean> {
  const [container, member] = name.includes('@') ? name.split('@', 2) : ['', name];
  const query = member.replace(/[<\[].*$/, '');
  const symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>('vscode.executeWorkspaceSymbolProvider', query) ?? [];
  const wanted = symbols.filter(s => s.name === query && (container === '' || (s.containerName ?? '').endsWith(container)));
  const best = wanted[0] ?? symbols.find(s => s.name === query);
  if (!best) {
    void vscode.window.showInformationMessage(`No definition of ${name} in the workspace (a library's, or a native).`);
    return false;
  }
  await vscode.window.showTextDocument(best.location.uri, { selection: best.location.range, preview: true });
  return true;
}

export class ProfileViewer implements vscode.CustomReadonlyEditorProvider<ProfileDocument> {
  constructor(private readonly margin?: ProfileMargin) {}

  /** The profiles to compare with, by the path of the one they are compared with. */
  private readonly baselines = new Map<string, Baseline>();

  /** Opens `after` compared with `before` (Compare Profiles). */
  async compare(before: vscode.Uri, after: vscode.Uri): Promise<void> {
    try {
      this.baselines.set(after.fsPath, { profile: parseProfile(fs.readFileSync(before.fsPath, 'utf8')), name: path.basename(before.fsPath) });
    } catch (e) {
      void vscode.window.showErrorMessage(`${path.basename(before.fsPath)}: ${e instanceof ProfileError ? e.message : (e as Error).message}`);
      return;
    }
    // beside the active editor: the margins of the source stay in view
    await vscode.commands.executeCommand('vscode.openWith', after, PROFILE_VIEW_TYPE, { preview: false, viewColumn: vscode.ViewColumn.Beside });
  }

  openCustomDocument(uri: vscode.Uri): ProfileDocument {
    return new ProfileDocument(uri);
  }

  resolveCustomEditor(doc: ProfileDocument, panel: vscode.WebviewPanel): void {
    panel.webview.options = { enableScripts: true };
    if (!doc.loaded) {
      panel.webview.html = errorPage(path.basename(doc.uri.fsPath), doc.error ?? 'unreadable');
      return;
    }
    const baseline = this.baselines.get(doc.uri.fsPath);
    if (doc.loaded.profile.lines?.length) {
      this.margin?.show(doc.loaded.profile, path.basename(doc.uri.fsPath), baseline?.profile);
    }
    const nonce = [...Array(24)].map(() => Math.floor(Math.random() * 36).toString(36)).join('');
    panel.webview.html = profilePage(nonce, JSON.stringify(pageData(doc, baseline)).replace(/</g, '\\u003c'));
    panel.webview.onDidReceiveMessage(async (message: { type: string; index?: number; name?: string }) => {
      const loaded = doc.loaded;
      if (!loaded) {
        return;
      }
      if (message.type === 'focus' && typeof message.index === 'number') {
        void panel.webview.postMessage({
          type: 'related', index: message.index,
          callers: related(loaded.profile, loaded.views, message.index, true).slice(0, 50),
          callees: related(loaded.profile, loaded.views, message.index, false).slice(0, 50),
        });
      } else if (message.type === 'open' && message.name) {
        await openFunction(message.name);
      }
    });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function errorPage(file: string, error: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<style>body{font-family:var(--vscode-font-family);padding:2em;color:var(--vscode-foreground)}</style></head>
<body><h2>${escapeHtml(file)}</h2><p>Not a profile this extension reads: ${escapeHtml(error)}.</p>
<p>A profile is what <code>koloq-prof run</code> writes (format 1).</p></body></html>`;
}

function profilePage(nonce: string, data: string): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
body{font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);color:var(--vscode-foreground);padding:0 1em 2em}
h2{margin:.6em 0 .2em} .head{opacity:.8;margin-bottom:.6em}
.tabs button{background:none;border:none;border-bottom:2px solid transparent;color:var(--vscode-foreground);padding:.4em 1em;cursor:pointer}
.tabs button.on{border-bottom-color:var(--vscode-focusBorder);font-weight:bold}
table{border-collapse:collapse;width:100%} th,td{text-align:right;padding:.15em .6em;white-space:nowrap}
th{position:sticky;top:0;background:var(--vscode-editor-background);cursor:pointer} td.name,th.name{text-align:left;width:100%}
tr.fn:hover{background:var(--vscode-list-hoverBackground)} tr.sel{background:var(--vscode-list-activeSelectionBackground);color:var(--vscode-list-activeSelectionForeground)}
a{color:var(--vscode-textLink-foreground);cursor:pointer;text-decoration:none} a:hover{text-decoration:underline}
input{background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border,transparent);padding:.2em .4em;margin:.4em 0}
.split{display:flex;gap:1.5em} .split>div{flex:1;min-width:0} .muted{opacity:.7}
#flame{position:relative;width:100%;overflow:hidden} .f{position:absolute;height:17px;line-height:17px;font-size:11px;overflow:hidden;white-space:nowrap;
 box-sizing:border-box;border:1px solid var(--vscode-editor-background);padding-left:3px;cursor:pointer;color:#111}
.k-koloq{background:#e8a33d}.k-native{background:#6aa3d8}.k-gc{background:#9c6ad8}.k-root{background:#bbb}
.k-wait{background:repeating-linear-gradient(135deg,#d0d0d0 0 4px,#e4e4e4 4px 8px)}
#lanes{position:relative;width:100%} .lane{position:relative;border-top:1px solid var(--vscode-panel-border)} .lname{font-size:11px;opacity:.7}
.s{position:absolute;height:12px;box-sizing:border-box;border:1px solid var(--vscode-editor-background);font-size:9px;overflow:hidden;white-space:nowrap;color:#111}
.up{color:var(--vscode-charts-red)} .down{color:var(--vscode-charts-green)} svg.curve{display:block;margin:.8em 0} .c0{stroke:var(--vscode-charts-blue)} .c1{stroke:var(--vscode-charts-orange)} .c2{stroke:var(--vscode-charts-green)} .c3{stroke:var(--vscode-charts-purple)} .c4{stroke:var(--vscode-charts-red)} svg text{fill:var(--vscode-foreground);font-size:11px}
</style></head><body>
<div id="app"></div>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
const D = ${data};
const ms = ns => (ns / 1e6).toFixed(1);
const pct = (a, b) => b > 0 ? (100 * a / b).toFixed(2) + '%' : '';
const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
let tab = D.compare ? 'compare' : 'functions', sortKey = 'inclNs', filter = '', selected = -1, rel = null, zoom = [];
function el(id){ return document.getElementById(id); }
function render(){
  const tabs = (D.compare ? ['compare'] : []).concat(['functions','flame']).concat(D.timeline ? ['timeline'] : []).concat(D.heap || D.frozen ? ['heap'] : []);
  const names = {compare:'Compare', functions:'Functions', flame:'Flame graph', timeline:'Timeline', heap:'Heap'};
  el('app').innerHTML =
    '<h2>' + esc(D.file) + '</h2><div class="head">' + esc(D.program) + ' &middot; ' + esc(D.vm) + ' &middot; ' + esc(D.platform) +
    (D.sampled ? ' &middot; sampled every ' + D.periodUs + ' &micro;s' : '') +
    ' &middot; wall ' + ms(D.wallNs) + ' ms, counted ' + ms(D.totalNs) + ' ms (every thread' +
    (D.waitNs > 0 ? ', of which waited ' + ms(D.waitNs) + ' ms, ' + pct(D.waitNs, D.totalNs) : '') + ') &middot; ' +
    (D.sampled ? D.calls.toLocaleString('en') + ' samples (times are estimates), '
               : D.instructions.toLocaleString('en') + ' instructions, ' + D.calls.toLocaleString('en') + ' calls, ') +
    D.contexts.toLocaleString('en') + ' call contexts</div>' +
    '<div class="tabs">' + tabs.map(t => '<button data-tab="' + t + '" class="' + (t === tab ? 'on' : '') + '">' + names[t] + '</button>').join('') + '</div>' +
    '<div id="body"></div>';
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); });
  if (tab === 'functions') renderFunctions(); else if (tab === 'flame') renderFlame(); else if (tab === 'timeline') renderTimeline(); else if (tab === 'compare') renderCompare(); else renderHeap();
}
function renderFunctions(){
  // a sampled profile counts samples, no instruction or allocation
  const cols = D.sampled ? [['inclNs','incl ms'],['selfNs','self ms'],['selfPlusNs','self+nat ms'],['calls','samples']]
    : [['inclNs','incl ms'],['selfNs','self ms'],['selfPlusNs','self+nat ms'],['instructions','instructions'],['calls','calls'],['allocations','allocs']];
  // by self time, a wait is not work: its rows are left out, as in koloq-prof's table by self time
  const bySelf = sortKey === 'selfNs' || sortKey === 'selfPlusNs';
  const rows = D.rows.filter(r => (filter === '' || r.name.toLowerCase().includes(filter)) && !(bySelf && r.kind === 'wait')).sort((a,b) => b[sortKey] - a[sortKey]);
  let h = '<div class="muted">Threads: ' + D.threads.map(t => '#' + t.id + ' ' + ms(t.charged_ns) + ' ms (cpu ' + ms(t.cpu_ns) + ', ' + t.runs + ' runs)').join(' &middot; ') + '</div>';
  h += '<input id="filter" placeholder="Filter functions" value="' + esc(filter) + '">' + (D.rowsCut ? ' <span class="muted">(the first ' + D.rows.length + ' by inclusive time)</span>' : '') +
       (bySelf && D.waitNs > 0 ? ' <span class="muted">(the waits, [wait &hellip;], are not in the order by self time)</span>' : '');
  h += '<div class="split"><div><table><tr>' + cols.map(c => '<th data-k="' + c[0] + '">' + c[1] + (sortKey === c[0] ? ' &#9660;' : '') + '</th>').join('') +
       '<th>share</th><th class="name">function</th></tr>';
  for (const r of rows.slice(0, 500)) {
    h += '<tr class="fn' + (r.index === selected ? ' sel' : '') + '" data-i="' + r.index + '"><td>' + ms(r.inclNs) + '</td><td>' + ms(r.selfNs) + '</td><td>' + ms(r.selfPlusNs) +
         (D.sampled ? '</td><td>' + r.calls.toLocaleString('en')
           : '</td><td>' + r.instructions.toLocaleString('en') + '</td><td>' + r.calls.toLocaleString('en') + '</td><td>' + r.allocations.toLocaleString('en')) +
         '</td><td>' + pct(r.inclNs, D.totalNs) + '</td><td class="name">' + (r.kind === 'koloq' ? '<a data-open="' + esc(r.symbol) + '">' + esc(r.name) + '</a>' : esc(r.name)) + '</td></tr>';
  }
  h += '</table></div><div id="rel">' + relatedHtml() + '</div></div>';
  el('body').innerHTML = h;
  el('filter').oninput = e => { filter = e.target.value.toLowerCase(); renderFunctions(); el('filter').focus(); };
  document.querySelectorAll('th[data-k]').forEach(th => th.onclick = () => { sortKey = th.dataset.k; renderFunctions(); });
  document.querySelectorAll('tr.fn').forEach(tr => tr.onclick = e => {
    if (e.target.dataset.open) return;
    selected = Number(tr.dataset.i); rel = null; vscode.postMessage({type:'focus', index: selected}); renderFunctions();
  });
  bindOpen();
}
function relatedHtml(){
  if (selected < 0) return '<p class="muted">Choose a function: its callers and callees, with the time of those calls.</p>';
  if (!rel || rel.index !== selected) return '<p class="muted">&hellip;</p>';
  const table = (title, list) => '<h3>' + title + '</h3><table><tr><th>ms</th><th>' + (D.sampled ? 'samples' : 'calls') + '</th><th class="name">function</th></tr>' +
    list.map(r => '<tr><td>' + ms(r.inclNs) + '</td><td>' + r.calls.toLocaleString('en') + '</td><td class="name"><a data-open="' + esc(r.symbol) + '">' + esc(r.name) + '</a></td></tr>').join('') + '</table>';
  return table('Callers', rel.callers) + table('Callees', rel.callees);
}
function bindOpen(){ document.querySelectorAll('[data-open]').forEach(a => a.onclick = () => vscode.postMessage({type:'open', name: a.dataset.open})); }
function renderFlame(){
  let node = D.flame;
  for (const k of zoom) node = node.children[k] || node;
  let h = '<div class="muted">Each box is a function in the context of its callers, as wide as its inclusive time; a click zooms on it' +
          (zoom.length ? ', <a id="unzoom">back to the whole</a>' : '') + '. Under 0.1% of the time is left out.</div><div id="flame"></div>';
  el('body').innerHTML = h;
  if (zoom.length) el('unzoom').onclick = () => { zoom = []; renderFlame(); };
  const box = el('flame'), W = box.clientWidth || 800, rowH = 18;
  let depth = 0, html = '';
  const draw = (n, x, w, d, pathIdx) => {
    if (w < 1) return;
    depth = Math.max(depth, d);
    html += '<div class="f k-' + n.kind + '" style="left:' + x + 'px;top:' + (d * rowH) + 'px;width:' + w + 'px" data-p="' + pathIdx.join(',') + '" title="' +
            esc(n.name) + ' — ' + ms(n.value) + ' ms (' + pct(n.value, D.flame.value) + '), self ' + ms(n.self) + ' ms">' + esc(n.name) + '</div>';
    let cx = x;
    n.children.forEach((c, i) => { const cw = n.value > 0 ? w * c.value / n.value : 0; draw(c, cx, cw, d + 1, pathIdx.concat([i])); cx += cw; });
  };
  draw(node, 0, W, 0, []);
  box.style.height = ((depth + 1) * rowH + 4) + 'px';
  box.innerHTML = html;
  box.querySelectorAll('.f').forEach(f => f.onclick = () => { const p = f.dataset.p; zoom = zoom.concat(p === '' ? [] : p.split(',').map(Number)); renderFlame(); });
}
function renderCompare(){
  const C = D.compare, d = n => (n >= 0 ? '+' : '') + ms(n);
  let h = '<div class="muted">' + esc(C.against) + ' &rarr; ' + esc(D.file) + ': counted ' + ms(C.totalA) + ' ms &rarr; ' + ms(C.totalB) + ' ms (' + d(C.totalB - C.totalA) + ' ms)' +
    (C.sameMode ? '' : ' &middot; <b>one sampled, the other instrumented: instrumenting slows every call, compare runs made the same way</b>') +
    '. A run on a busy machine changes every time.</div>';
  h += '<table><tr><th>incl before</th><th>incl after</th><th>&Delta; incl</th><th>self before</th><th>self after</th><th>&Delta; self</th><th class="name">function</th></tr>' +
    C.rows.map(r => '<tr><td>' + ms(r.inclA) + '</td><td>' + ms(r.inclB) + '</td><td class="' + (r.inclB > r.inclA ? 'up' : 'down') + '">' + d(r.inclB - r.inclA) + '</td><td>' + ms(r.selfA) + '</td><td>' + ms(r.selfB) + '</td><td class="' + (r.selfB > r.selfA ? 'up' : 'down') + '">' + d(r.selfB - r.selfA) + '</td><td class="name">' + esc(r.name) + '</td></tr>').join('') + '</table>';
  el('body').innerHTML = h;
}
function renderHeap(){
  el('body').innerHTML = (D.heap ? heapHtml() : '') + (D.frozen ? frozenHtml() : '');
}
function frozenHtml(){
  const F = D.frozen, mb = b => (b / 1048576).toFixed(2);
  let h = '<h3>Frozen region: ' + mb(F.usedBytes) + ' MB in ' + F.blocks.toLocaleString('en') + ' blocks, of ' + mb(F.reservedBytes) +
    ' MB reserved (kqvm --frozen-size)</h3><div class="muted">' + mb(F.bytes) + ' MB of objects, every value frozen during the run: nothing leaves the region.</div>';
  h += '<table><tr><th>MB</th><th>share</th><th>objects</th><th class="name">type</th></tr>' +
    F.types.map(t => '<tr><td>' + mb(t.bytes) + '</td><td>' + pct(t.bytes, F.bytes) + '</td><td>' + t.objects.toLocaleString('en') + '</td><td class="name">' + esc(t.name) + '</td></tr>').join('') + '</table>';
  if (F.sites.length) {
    h += '<h3>Where freeze ran</h3><table><tr><th>MB</th><th>share</th><th>freezes</th><th>objects</th><th class="name">function</th><th class="name">line</th></tr>' +
      F.sites.map(s => '<tr><td>' + mb(s.bytes) + '</td><td>' + pct(s.bytes, F.bytes) + '</td><td>' + s.freezes.toLocaleString('en') + '</td><td>' + s.objects.toLocaleString('en') + '</td><td class="name">' + esc(s.function) + '</td><td class="name">' + esc(s.where) + '</td></tr>').join('') + '</table>';
  }
  return h;
}
function heapHtml(){
  const H = D.heap, mb = b => (b / 1048576).toFixed(2);
  let h = '<div class="muted">' + H.kinds[0] + ' young, ' + H.kinds[1] + ' mature, ' + H.kinds[2] + ' old, ' + H.kinds[3] + ' full collections, ' + H.kinds[4] +
    ' compactions. Live: payload bytes allocated less freed after each collection (exact after an old or full one).</div>';
  const W = 760, Ht = 160, tmax = Math.max(1, ...H.curves.flatMap(c => c.points.map(p => p[0]))), lmax = Math.max(1, ...H.curves.flatMap(c => c.points.map(p => p[1])));
  h += '<svg width="' + W + '" height="' + (Ht + 20) + '" class="curve">' + H.curves.map((c, k) =>
    '<polyline fill="none" stroke-width="1.5" class="c' + k + '" points="' + c.points.map(p => (p[0] / tmax * W).toFixed(1) + ',' + (Ht - p[1] / lmax * Ht).toFixed(1)).join(' ') + '"><title>heap ' + c.heap + '</title></polyline>').join('') +
    '<text x="0" y="' + (Ht + 16) + '" class="muted">0 s</text><text x="' + (W - 60) + '" y="' + (Ht + 16) + '" class="muted">' + (tmax / 1e9).toFixed(2) + ' s</text><text x="4" y="12" class="muted">' + mb(lmax) + ' MB</text></svg>';
  h += '<table><tr><th>heap</th><th>max live MB</th><th>at s</th><th>last live MB</th><th>collections</th></tr>' +
    H.heaps.map(r => '<tr><td>' + r.heap + '</td><td>' + mb(r.maxLive) + '</td><td>' + (r.maxTNs / 1e9).toFixed(3) + '</td><td>' + mb(r.lastLive) + '</td><td>' + r.collections + '</td></tr>').join('') + '</table>';
  if (H.peak) {
    h += '<h3>Live objects at the peak: ' + mb(H.peak.liveBytes) + ' MB at ' + (H.peak.tNs / 1e9).toFixed(3) + ' s, heap ' + H.peak.heap + '</h3><table><tr><th>MB</th><th>share</th><th>objects</th><th class="name">type</th></tr>' +
      H.peak.types.map(t => '<tr><td>' + mb(t.bytes) + '</td><td>' + pct(t.bytes, H.peak.liveBytes) + '</td><td>' + t.objects.toLocaleString('en') + '</td><td class="name">' + esc(t.name) + '</td></tr>').join('') + '</table>';
    if (H.peak.births.length) {
      h += '<h3>Where they were born (sampled)</h3><table><tr><th>MB</th><th>share</th><th>samples</th><th class="name">function</th><th class="name">line</th></tr>' +
        H.peak.births.map(b => '<tr><td>' + mb(b.bytes) + '</td><td>' + pct(b.bytes, H.peak.liveBytes) + '</td><td>' + b.samples + '</td><td class="name">' + esc(b.function) + '</td><td class="name">' + esc(b.where) + '</td></tr>').join('') + '</table>';
    }
  } else {
    h += '<p class="muted">No collection of every generation walked the heap: set <code>koloq.profile.heap</code> (koloq-prof run --heap) to count the live objects by type at each new peak.</p>';
  }
  return h;
}
function renderTimeline(){
  const T = D.timeline;
  let h = '<div class="muted">Every call that lasted at least ' + (T.minNs / 1000) + ' &micro;s, on its thread' + (T.cut ? ' (the first ' + T.spans.length + ')' : '') + '.</div><div id="lanes"></div>';
  el('body').innerHTML = h;
  if (T.spans.length === 0) { el('lanes').innerHTML = '<p class="muted">No span.</p>'; return; }
  const W = el('lanes').clientWidth || 800;
  const t0 = Math.min(...T.spans.map(s => s.start)), t1 = Math.max(...T.spans.map(s => s.start + s.len));
  const scale = W / Math.max(1, t1 - t0);
  const threads = [...new Set(T.spans.map(s => s.t))].sort((a, b) => a - b);
  let html = '';
  for (const t of threads) {
    const spans = T.spans.filter(s => s.t === t).sort((a, b) => a.start - b.start || b.len - a.len);
    const ends = []; let rows = 0, lane = '';
    for (const s of spans) {
      while (ends.length && ends[ends.length - 1] <= s.start) ends.pop();
      const level = ends.length; ends.push(s.start + s.len); rows = Math.max(rows, level + 1);
      const x = (s.start - t0) * scale, w = Math.max(1, s.len * scale);
      lane += '<div class="s k-' + s.kind + '" style="left:' + x + 'px;top:' + (14 + level * 13) + 'px;width:' + w + 'px" title="' + esc(s.name) + ' — ' + ms(s.len) + ' ms">' + (w > 40 ? esc(s.name) : '') + '</div>';
    }
    html += '<div class="lane" style="height:' + (16 + rows * 13) + 'px"><span class="lname">thread ' + t + '</span>' + lane + '</div>';
  }
  el('lanes').innerHTML = html;
}
window.addEventListener('message', e => { if (e.data.type === 'related') { rel = e.data; if (tab === 'functions') { el('rel').innerHTML = relatedHtml(); bindOpen(); } } });
window.addEventListener('resize', () => { if (tab !== 'functions') render(); });
render();
</script></body></html>`;
}
