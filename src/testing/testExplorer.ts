// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { findManifest } from '../build/resolver';
import { loadMetadata, PackageInfo } from '../packages/metadata';
import { StatusBarController } from '../ui/statusBar';
import { profilerOptions, profilingBuildProfile } from '../profile/commands';
import { PROFILE_VIEW_TYPE } from '../profile/viewer';
import { runKoloqTests, TestEvent } from './koloqTests';

/**
 * The Test Explorer: per package, its test programs (`tests/`, found
 * without building), the cases of `tests/cases.toml` and its doc tests (the examples of its
 * documentation comments), both listed by the first run; run through
 * `koloq test --message-format json`, each result as it comes, an output that differs from
 * the one expected shown as a diff.
 */

/** What a run reports: a `vscode.TestRun`, or a recorder in the tests. */
export interface TestReporter {
  started(item: vscode.TestItem): void;
  passed(item: vscode.TestItem): void;
  /** With `expected` and `actual` for an output that differs from the one expected. */
  failed(item: vscode.TestItem, message: string, expected?: string, actual?: string): void;
  errored(item: vscode.TestItem, message: string): void;
  skipped(item: vscode.TestItem): void;
  output(text: string): void;
  /** Under the profiler: the test's profile. */
  profiled?(item: vscode.TestItem, file: string): void;
}

interface PackageTests {
  root: string;
  member?: string;
  pkg: PackageInfo;
  item: vscode.TestItem;
}

/** The test programs under `dir`, as koloq finds them: their names (`net/client`) and files. */
function programTests(dir: string, prefix = ''): { name: string; file: string }[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
  } catch {
    return [];
  }
  const out: { name: string; file: string }[] = [];
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      // `references/` and `fixtures/` of the tests directory hold no test program (spec koloq 6.13).
      const data = prefix === '' && (e.name === 'references' || e.name === 'fixtures');
      if (!e.name.startsWith('.') && !data && !fs.existsSync(path.join(p, 'koloq.toml'))) {
        out.push(...programTests(p, `${prefix}${e.name}/`));
      }
    } else if (e.name.endsWith('.kq')) {
      out.push({ name: prefix + e.name.slice(0, -3), file: p });
    }
  }
  return out;
}

export class KoloqTestExplorer {
  readonly controller: vscode.TestController;
  private readonly packages = new Map<string, PackageTests>();

  constructor(private readonly statusBar?: StatusBarController) {
    this.controller = vscode.tests.createTestController('koloqTests', 'Koloq');
    this.controller.resolveHandler = async item => {
      if (!item) {
        await this.discover();
      }
    };
    this.controller.refreshHandler = () => this.discover();
    this.controller.createRunProfile('Run', vscode.TestRunProfileKind.Run, (request, token) => this.runRequest(request, token, false), true);
    // Each test under the profiler (koloq test --prof, spec koloq 6.13 rule 14).
    this.controller.createRunProfile('Profile', vscode.TestRunProfileKind.Run, (request, token) => this.runRequest(request, token, true), false);
  }

  private async runRequest(request: vscode.TestRunRequest, token: vscode.CancellationToken, profiling: boolean): Promise<void> {
    const run = this.controller.createTestRun(request);
    const profiles: { name: string; file: string }[] = [];
    try {
      await this.run(request.include, request.exclude ?? [], {
        started: i => run.started(i),
        passed: i => run.passed(i),
        failed: (i, m, expected, actual) => run.failed(i, expected !== undefined
          ? vscode.TestMessage.diff(m, expected, actual ?? '')
          : new vscode.TestMessage(m)),
        errored: (i, m) => run.errored(i, new vscode.TestMessage(m)),
        skipped: i => run.skipped(i),
        output: t => run.appendOutput(t.replace(/\r?\n/g, '\r\n')),
        profiled: (i, file) => {
          profiles.push({ name: i.label, file });
          run.appendOutput(`── ${i.label}: profile ${file}\r\n`);
        },
      }, token, profiling);
    } finally {
      run.end();
    }
    if (profiling) {
      await openProfiles(profiles);
    }
  }

  /** The packages of the project of `dir` (else of the active file or the folder), their test programs. */
  async discover(dir?: string): Promise<void> {
    const root = dir ?? findManifest()?.rootDir;
    if (!root) {
      return;
    }
    const metadata = await loadMetadata(root);
    if (typeof metadata !== 'object') {
      return;
    }
    const several = metadata.packages.length > 1;
    for (const pkg of metadata.packages) {
      const id = `${metadata.root}::${pkg.name}`;
      let entry = this.packages.get(id);
      if (!entry) {
        const item = this.controller.createTestItem(id, pkg.name, vscode.Uri.file(pkg.manifest));
        this.controller.items.add(item);
        entry = { root: metadata.root, member: several ? pkg.name : undefined, pkg, item };
        this.packages.set(id, entry);
      }
      const keep = new Set<string>();
      for (const t of programTests(pkg.tests_dir)) {
        keep.add(this.programItem(entry, t.name, t.file).id);
      }
      for (const group of ['doc', 'cases']) {
        const listed = entry.item.children.get(`${id}::${group}`);
        if (listed) {
          keep.add(listed.id);
        }
      }
      entry.item.children.forEach(child => {
        if (!keep.has(child.id)) {
          entry!.item.children.delete(child.id);
        }
      });
    }
  }

  private programItem(entry: PackageTests, name: string, file: string): vscode.TestItem {
    const id = `${entry.item.id}::test::${name}`;
    let item = entry.item.children.get(id);
    if (!item) {
      item = this.controller.createTestItem(id, name, vscode.Uri.file(file));
      item.range = new vscode.Range(0, 0, 0, 0);
      entry.item.children.add(item);
    }
    return item;
  }

  private docItem(entry: PackageTests, name: string, file: string, line: number, symbol: string): vscode.TestItem {
    const groupId = `${entry.item.id}::doc`;
    let group = entry.item.children.get(groupId);
    if (!group) {
      group = this.controller.createTestItem(groupId, 'Doc tests');
      group.sortText = '~';  // after the test programs
      entry.item.children.add(group);
    }
    const id = `${entry.item.id}::test::${name}`;
    let item = group.children.get(id);
    if (!item) {
      item = this.controller.createTestItem(id, symbol || name, vscode.Uri.file(file));
      item.description = name;
      group.children.add(item);
    }
    item.range = new vscode.Range(Math.max(line - 1, 0), 0, Math.max(line - 1, 0), 0);
    return item;
  }

  /** A case of `tests/cases.toml`, under the package's *Cases*, at its `[[case]]` header. */
  private caseItem(entry: PackageTests, name: string, file: string, line: number): vscode.TestItem {
    const groupId = `${entry.item.id}::cases`;
    let group = entry.item.children.get(groupId);
    if (!group) {
      group = this.controller.createTestItem(groupId, 'Cases', vscode.Uri.file(file));
      group.sortText = '}';  // after the test programs, before the doc tests
      entry.item.children.add(group);
    }
    const id = `${entry.item.id}::test::${name}`;
    let item = group.children.get(id);
    if (!item) {
      item = this.controller.createTestItem(id, name, vscode.Uri.file(file));
      group.children.add(item);
    }
    item.range = new vscode.Range(Math.max(line - 1, 0), 0, Math.max(line - 1, 0), 0);
    return item;
  }

  /** The package an item is (or is under), and what to pass koloq for it. */
  private target(item: vscode.TestItem): { entry: PackageTests; filter?: string; docOnly?: boolean } | undefined {
    for (const entry of this.packages.values()) {
      if (item.id === entry.item.id) {
        return { entry };
      }
      if (item.id === `${entry.item.id}::doc`) {
        return { entry, docOnly: true };
      }
      if (item.id === `${entry.item.id}::cases`) {
        return { entry };
      }
      if (item.id.startsWith(`${entry.item.id}::test::`)) {
        return { entry, filter: item.id.slice(`${entry.item.id}::test::`.length) };
      }
    }
    return undefined;
  }

  /** Runs `include` (all when undefined), but `exclude`, reporting to `reporter`. */
  async run(include: readonly vscode.TestItem[] | undefined, exclude: readonly vscode.TestItem[],
    reporter: TestReporter, token?: vscode.CancellationToken, profiling = false): Promise<void> {
    if (this.packages.size === 0) {
      await this.discover();
    }
    const items: vscode.TestItem[] = [];
    if (include) {
      items.push(...include);
    } else {
      this.controller.items.forEach(i => items.push(i));
    }
    // One koloq run per package: the whole package unless a single test or the doc
    // tests alone were asked for.
    const runs = new Map<string, { entry: PackageTests; filter?: string; docOnly?: boolean; whole: boolean }>();
    for (const item of items) {
      const t = this.target(item);
      if (!t) {
        continue;
      }
      const previous = runs.get(t.entry.item.id);
      if (!previous) {
        runs.set(t.entry.item.id, { ...t, whole: !t.filter && !t.docOnly });
      } else if (previous.filter !== t.filter || previous.docOnly !== t.docOnly) {
        runs.set(t.entry.item.id, { entry: t.entry, whole: true });
      }
    }
    const excluded = new Set(exclude.map(i => i.id));
    for (const r of runs.values()) {
      if (token?.isCancellationRequested) {
        break;
      }
      await this.runPackage(r.entry, r.whole ? {} : { filter: r.filter, docOnly: r.docOnly }, excluded, reporter, token, profiling);
    }
  }

  private async runPackage(entry: PackageTests, what: { filter?: string; docOnly?: boolean }, excluded: Set<string>,
    reporter: TestReporter, token?: vscode.CancellationToken, profiling = false): Promise<void> {
    const items = new Map<string, vscode.TestItem>();
    const reported = new Set<string>();
    let failure = '';
    const diagnostics: string[] = [];
    await runKoloqTests({
      cwd: entry.root, member: entry.member, filter: what.filter, docOnly: what.docOnly,
      // under the profiler: the release build by default, as Profile Program (koloq.profile.release)
      profile: profiling ? profilingBuildProfile(this.statusBar?.getActiveProfile()) : this.statusBar?.getActiveProfile(),
      profiler: profiling ? profilerOptions() : undefined,
    }, (e: TestEvent) => {
      switch (e.reason) {
        case 'test': {
          const item = e.kind === 'doc'
            ? this.docItem(entry, e.name, e.file, e.line, e.symbol)
            : e.kind === 'case'
              ? this.caseItem(entry, e.name, e.file, e.line)
              : this.programItem(entry, e.name, e.file);
          items.set(e.name, item);
          break;
        }
        case 'test-started': {
          const item = items.get(e.name);
          if (item && !excluded.has(item.id)) {
            reporter.started(item);
          }
          break;
        }
        case 'test-result': {
          const item = items.get(e.name);
          if (!item || excluded.has(item.id)) {
            break;
          }
          reported.add(e.name);
          if (e.profile) {
            reporter.profiled?.(item, e.profile);
          }
          if (e.output) {
            reporter.output(`── ${e.name}\n${e.output}${e.output.endsWith('\n') ? '' : '\n'}`);
          }
          if (e.outcome === 'ok' || e.outcome === 'built') {
            reporter.passed(item);
          } else if (e.outcome === 'failed') {
            // A wrong output, a timeout: what the engine says; a failing program: what it printed.
            const said = e.status && e.status !== 'FAULT' && e.detail ? `${e.status}: ${e.detail.trim()}` : '';
            if (e.status === 'MISMATCH' && e.expected) {
              reporter.failed(item, said, e.expected, e.output);
            } else {
              reporter.failed(item, said || e.output.trim() || `exit ${e.exit}`);
            }
          } else {
            reporter.errored(item, e.output.trim());
          }
          break;
        }
        case 'diagnostic':
          if (e.severity === 'error') {
            diagnostics.push(`${e.file}:${e.line}:${e.column}: ${e.message}`);
          }
          break;
        case 'finished':
          if (!e.success) {
            failure = [e.message, ...diagnostics].filter(l => l).join('\n');
          }
          break;
      }
    }, token);
    // A whole run lists every test: a program koloq does not run on its own (a case's, without
    // a reference) is not one.
    if (!what.filter && !what.docOnly && !failure) {
      entry.item.children.forEach(child => {
        if (child.id.includes('::test::') && ![...items.values()].some(i => i.id === child.id)) {
          entry.item.children.delete(child.id);
        }
      });
    }
    // The package did not build, or a test was never reported: say so on each.
    for (const [name, item] of items) {
      if (!reported.has(name) && !excluded.has(item.id)) {
        if (failure) {
          reporter.errored(item, failure);
        } else {
          reporter.skipped(item);
        }
      }
    }
    if (failure && items.size === 0) {
      reporter.errored(entry.item, failure);
    }
  }
}

/** The profiles of a run under the profiler: the one opened in the viewer, or the one chosen among several. */
async function openProfiles(profiles: { name: string; file: string }[]): Promise<void> {
  if (profiles.length === 0) {
    return;
  }
  let chosen: { name: string; file: string } | undefined = profiles[0];
  if (profiles.length > 1) {
    const pick = await vscode.window.showQuickPick(profiles.map(p => ({ label: p.name, description: p.file, file: p.file })),
      { placeHolder: `${profiles.length} tests profiled: open the profile of…` });
    chosen = pick ? { name: pick.label, file: pick.file } : undefined;
  }
  if (chosen) {
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(chosen.file), PROFILE_VIEW_TYPE);
  }
}

export function registerTestExplorer(context: vscode.ExtensionContext, statusBar?: StatusBarController): KoloqTestExplorer {
  const explorer = new KoloqTestExplorer(statusBar);
  context.subscriptions.push(explorer.controller);
  // A test program added or removed: discover again.
  const watcher = vscode.workspace.createFileSystemWatcher('**/*.kq');
  const again = () => { if (explorer.controller.items.size > 0) { void explorer.discover(); } };
  watcher.onDidCreate(again);
  watcher.onDidDelete(again);
  context.subscriptions.push(watcher);
  return explorer;
}
