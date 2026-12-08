// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { definedEnv, findManifest, resolveToolchain, runKoloq, toolPath } from '../build/resolver';
import { descriptorClass, parseRuntimeFile } from '../runtime/format';
import { packageOf } from '../runtime/runtime';
import { projectRoot } from '../lsp/buildWatch';
import { DependencyInfo, GlobalLibrary, LockedPackage, Metadata, PackageInfo, ToolInfo, loadMetadata } from './metadata';

/**
 * The "Koloq Project" view: the project's packages from `koloq metadata`,
 * their dependencies with the version locked, and below them what those depend on, as
 * `koloq.lock` records it. Every change goes through koloq (`remove`, `update`, `lock`).
 * The global libraries a package imports (spec koloq 2.8) follow its dependencies, with
 * what the lock says of their file; then its tools (spec koloq 2.14), each
 * with its own locked graph below it, and *Run Tool…* (`koloq exec`). Last, the project's
 * profiles: the programs' and the tests', the last written first.
 */
type Node =
  | { kind: 'message'; text: string; tooltip?: string; command?: vscode.Command; icon: string }
  | { kind: 'package'; pkg: PackageInfo; metadata: Metadata }
  | { kind: 'dependency'; dep: DependencyInfo; owner: PackageInfo; metadata: Metadata }
  /** `graph`: the tool whose graph it is in, `""` for the project's. */
  | { kind: 'locked'; entry: LockedPackage; metadata: Metadata; depth: number; graph: string }
  | { kind: 'global'; name: string; owner: PackageInfo; metadata: Metadata }
  | { kind: 'tool'; tool: ToolInfo; owner: PackageInfo; metadata: Metadata }
  | { kind: 'profiles'; files: ProfileFile[] }
  | { kind: 'runtime'; dir: string; files: RuntimeFile[] }
  | { kind: 'runtimeFile'; file: RuntimeFile }
  | { kind: 'profile'; profile: ProfileFile };

/** A file of a package's `runtime/`: a descriptor and the class it describes, or `runtime.toml`. */
export interface RuntimeFile {
  file: string;
  /** the `[actor].class` of a descriptor; undefined for `runtime.toml` */
  className?: string;
}

/** The runtime files of the package at `manifest`: its descriptors (by class), then its `runtime.toml`. */
export function packageRuntimeFiles(manifest: string): { dir: string; files: RuntimeFile[] } | undefined {
  const pkg = packageOf(manifest);
  if (!pkg || !pkg.runtimeDir || !fs.existsSync(pkg.runtimeDir)) {
    return undefined;
  }
  const names = fs.readdirSync(pkg.runtimeDir).filter(n => !n.startsWith('.')).sort();
  const files: RuntimeFile[] = names.filter(n => n.endsWith('.actor')).map(n => {
    const file = path.join(pkg.runtimeDir, n);
    return { file, className: descriptorClass(parseRuntimeFile(fs.readFileSync(file, 'utf8')))?.name };
  });
  if (names.includes('runtime.toml')) {
    files.push({ file: path.join(pkg.runtimeDir, 'runtime.toml') });
  }
  return files.length > 0 ? { dir: pkg.runtimeDir, files } : undefined;
}

/** A profile of the project: a program's or a test's, in a build profile's directory. */
export interface ProfileFile {
  file: string;
  /** `release`, `debug`…: the build profile's directory it is in */
  build: string;
  /** the test it is of, or undefined for a program's */
  test?: string;
  modified: number;
}

/**
 * The profiles in `targetDir`: `<profile>/<package>.kqprof` (koloq profile) and
 * `<profile>/test-profiles/<test>.kqprof` (koloq test --prof), the last written first.
 */
export function projectProfiles(targetDir: string): ProfileFile[] {
  const out: ProfileFile[] = [];
  const list = (dir: string) => {
    try {
      return fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  for (const build of list(targetDir).filter(e => e.isDirectory())) {
    const dir = path.join(targetDir, build.name);
    const add = (where: string, test: boolean) => {
      for (const e of list(where).filter(f => f.isFile() && f.name.endsWith('.kqprof'))) {
        const file = path.join(where, e.name);
        out.push({ file, build: build.name, test: test ? e.name.slice(0, -7).replace(/__/g, '/') : undefined, modified: fs.statSync(file).mtimeMs });
      }
    };
    add(dir, false);
    add(path.join(dir, 'test-profiles'), true);
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** The entry of `name` in the lock's graph `graph` (`""`: the project's, spec koloq 4.1). */
function lockedIn(metadata: Metadata, name: string, graph: string): LockedPackage | undefined {
  return metadata.locked.find(e => e.name === name && (e.tool ?? '') === graph);
}

export type PackagesNode = Node;

export class PackagesProvider implements vscode.TreeDataProvider<Node> {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private metadata: Metadata | string | undefined;
  /** What `koloq env doctor` says of locked packages, by name: not fetched, corrupted. */
  private store = new Map<string, string>();
  private generation = 0;

  /** The project described last, for the commands. */
  current(): Metadata | undefined {
    return typeof this.metadata === 'object' ? this.metadata : undefined;
  }

  /** Describes the project again: of `dir`, else of the active file or the folder. */
  async refresh(dir?: string): Promise<void> {
    const manifest = dir ? undefined : findManifest();
    const root = dir ?? manifest?.rootDir;
    this.metadata = root ? await loadMetadata(root) : undefined;
    void vscode.commands.executeCommand('setContext', 'koloq.packagesLockDrift',
      typeof this.metadata === 'object' && this.metadata.lock.status !== 'in-sync');
    this.changed.fire(undefined);
    // The store is checked after: doctor computes checksums, the tree does not wait.
    const generation = ++this.generation;
    this.checked = typeof this.metadata === 'object' ? this.checkStore(this.metadata.root, generation) : Promise.resolve();
  }

  /** Draws the tree again, the project described as before (a profile written or removed). */
  redraw(): void {
    this.changed.fire(undefined);
  }

  /** Done when the store of the last refresh is checked (for the tests). */
  checked: Promise<void> = Promise.resolve();

  private async checkStore(root: string, generation: number): Promise<void> {
    const result = await runKoloq(['env', 'doctor', '--json'], root);
    const store = new Map<string, string>();
    try {
      for (const p of JSON.parse(result.stdout).problems as { kind: string; message: string }[]) {
        const name = p.kind === 'store' ? /^'(\S+) /.exec(p.message)?.[1] : undefined;
        if (name) {
          store.set(name, p.message);
        }
      }
    } catch {
      // a koloq without env doctor --json: no store status
    }
    if (generation === this.generation && (store.size > 0 || this.store.size > 0)) {
      this.store = store;
      this.changed.fire(undefined);
    }
  }

  getTreeItem(node: Node): vscode.TreeItem {
    switch (node.kind) {
      case 'message': {
        const item = new vscode.TreeItem(node.text, vscode.TreeItemCollapsibleState.None);
        item.iconPath = new vscode.ThemeIcon(node.icon);
        item.tooltip = node.tooltip;
        item.command = node.command;
        item.contextValue = 'koloqMessage';
        return item;
      }
      case 'package': {
        const item = new vscode.TreeItem(node.pkg.name, vscode.TreeItemCollapsibleState.Expanded);
        item.description = `${node.pkg.version} · ${node.pkg.targets.join(', ')}`;
        item.iconPath = new vscode.ThemeIcon('package');
        item.tooltip = new vscode.MarkdownString(`**${node.pkg.name}** ${node.pkg.version}\n\n${node.pkg.dir}`);
        // a package with a program can be profiled from here
        item.contextValue = node.pkg.targets.includes('kqx') ? 'koloqPackageProgram' : 'koloqPackage';
        item.resourceUri = vscode.Uri.file(node.pkg.manifest);
        item.command = { title: 'Open koloq.toml', command: 'vscode.open', arguments: [vscode.Uri.file(node.pkg.manifest)] };
        return item;
      }
      case 'dependency': {
        const locked = lockedIn(node.metadata, node.dep.name, '');
        const drift = node.metadata.lock.changed.includes(node.dep.name)
          || node.metadata.lock.added.some(a => a.startsWith(node.dep.name + ' '));
        const missing = this.store.get(node.dep.name);
        const children = locked && locked.dependencies.length > 0;
        const item = new vscode.TreeItem(node.dep.name,
          children ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        const marks = [node.dep.kind === 'test' ? 'test' : '', node.dep.optional ? 'optional' : ''].filter(m => m);
        item.description = [locked ? locked.version : 'not locked', sourceText(node.dep), ...marks, ...builtMarks(locked),
          missing ? storeText(missing) : ''].filter(t => t).join(' · ');
        item.iconPath = !locked || drift || missing
          ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'))
          : new vscode.ThemeIcon(node.dep.source === 'path' ? 'folder' : node.dep.source === 'git' ? 'git-branch'
            : node.dep.source === 'kqp' ? 'package' : 'library');
        item.tooltip = new vscode.MarkdownString([
          `**${node.dep.name}**${node.dep.kind === 'test' ? ' (test)' : ''}${node.dep.optional ? ' (optional)' : ''} of ${node.owner.name}`,
          `Source: ${sourceText(node.dep)}`,
          locked ? `Locked: ${locked.version} (${locked.resolved})` : 'Not in koloq.lock: run Lock.',
          ...builtTooltip(locked),
          drift ? 'The lock is out of date for it: run Lock.' : '',
          missing ?? '',
        ].filter(l => l).join('\n\n'));
        // A built package gets "Show Built Package" too (B13).
        item.contextValue = locked?.archive ? 'koloqDependencyKqp' : 'koloqDependency';
        return item;
      }
      case 'locked': {
        const item = new vscode.TreeItem(node.entry.name,
          node.entry.dependencies.length > 0 && node.depth < 8
            ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        const missing = this.store.get(node.entry.name);
        item.description = [node.entry.version, ...builtMarks(node.entry), missing ? storeText(missing) : ''].filter(t => t).join(' · ');
        item.iconPath = missing
          ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'))
          : new vscode.ThemeIcon('library');
        item.tooltip = `${node.entry.name} ${node.entry.version}\n${node.entry.source}${missing ? `\n\n${missing}` : ''}`;
        item.contextValue = 'koloqLocked';
        return item;
      }
      case 'global': {
        const global = node.metadata.globals?.find(g => g.name === node.name);
        const item = new vscode.TreeItem(node.name, vscode.TreeItemCollapsibleState.None);
        const status = global ? global.status : 'not locked';
        item.description = ['global', global?.location ?? '', status === 'ok' ? '' : status].filter(t => t).join(' · ');
        item.iconPath = status === 'ok'
          ? new vscode.ThemeIcon('globe')
          : new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
        item.tooltip = new vscode.MarkdownString(globalTooltip(node.name, node.owner, global));
        item.contextValue = 'koloqGlobal';
        if (global?.path) {
          item.resourceUri = vscode.Uri.file(global.path);
        }
        return item;
      }
      case 'tool': {
        const locked = node.metadata.locked_tools?.find(t => t.name === node.tool.name);
        const item = new vscode.TreeItem(node.tool.name, locked && locked.dependencies.length > 0
          ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
        item.description = ['tool', node.tool.locked_version || 'not locked', sourceText(node.tool)].join(' · ');
        item.iconPath = node.tool.locked_version
          ? new vscode.ThemeIcon('tools')
          : new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
        const steps = node.owner.build_steps;
        const uses = (['before', 'after'] as const).filter(w => (steps?.[w] ?? []).some(s => s.tool === node.tool.name));
        item.tooltip = new vscode.MarkdownString([
          `**${node.tool.name}**: a tool of ${node.owner.name} (koloq 2.14)`,
          `Source: ${sourceText(node.tool)}`,
          locked ? `Locked: ${locked.version} (${locked.resolved}), its own graph` : 'Not in koloq.lock: run Lock.',
          uses.length > 0 ? `Run by the build steps: ${uses.map(w => `[[build.${w}]]`).join(', ')}` : 'Run by no build step: `koloq exec`.',
          node.tool.program ? `Program: ${node.tool.program}` : '',
        ].filter(l => l).join('\n\n'));
        item.contextValue = 'koloqTool';
        return item;
      }
      case 'runtime': {
        const item = new vscode.TreeItem('Runtime', vscode.TreeItemCollapsibleState.Collapsed);
        item.description = path.basename(node.dir);
        item.iconPath = new vscode.ThemeIcon('server-process');
        item.tooltip = 'The actor runtime\'s files of the package (koloq 2.10, 7.3): its descriptors, its runtime.toml.';
        item.contextValue = 'koloqRuntime';
        return item;
      }
      case 'runtimeFile': {
        const f = node.file;
        const item = new vscode.TreeItem(f.className ?? path.basename(f.file), vscode.TreeItemCollapsibleState.None);
        item.description = f.className !== undefined ? path.basename(f.file) : 'pools, await bound';
        item.iconPath = new vscode.ThemeIcon(f.className !== undefined ? 'symbol-class' : 'settings-gear');
        item.resourceUri = vscode.Uri.file(f.file);
        item.tooltip = f.file;
        item.contextValue = 'koloqRuntimeFile';
        item.command = { title: 'Open', command: 'vscode.open', arguments: [vscode.Uri.file(f.file)] };
        return item;
      }
      case 'profiles': {
        const item = new vscode.TreeItem('Profiles', vscode.TreeItemCollapsibleState.Collapsed);
        item.description = String(node.files.length);
        item.iconPath = new vscode.ThemeIcon('pulse');
        item.tooltip = 'The profiles of the project: Profile Program, and the tests run under the profiler (the last first).';
        item.contextValue = 'koloqProfiles';
        return item;
      }
      case 'profile': {
        const p = node.profile;
        const item = new vscode.TreeItem(p.test ?? path.basename(p.file, '.kqprof'), vscode.TreeItemCollapsibleState.None);
        item.description = [p.test ? 'test' : 'program', p.build, new Date(p.modified).toLocaleString()].join(' · ');
        item.iconPath = new vscode.ThemeIcon(p.test ? 'beaker' : 'pulse');
        item.tooltip = p.file;
        item.resourceUri = vscode.Uri.file(p.file);
        item.contextValue = 'koloqProfile';
        item.command = { title: 'Open Profile', command: 'vscode.openWith', arguments: [vscode.Uri.file(p.file), 'koloq.profileViewer'] };
        return item;
      }
    }
  }

  getChildren(node?: Node): Node[] {
    const metadata = this.metadata;
    if (!node) {
      if (metadata === undefined) {
        return [{ kind: 'message', text: 'No koloq.toml in this folder', icon: 'info' }];
      }
      if (typeof metadata === 'string') {
        return [{ kind: 'message', text: 'koloq metadata failed', tooltip: metadata, icon: 'error' }];
      }
      const nodes: Node[] = [];
      if (metadata.lock.status === 'unknown') {
        // Offline, a dependency neither in the store nor in a local clone: fetching helps.
        nodes.push({
          kind: 'message', icon: 'cloud-download',
          text: 'koloq.lock cannot be checked offline: Fetch',
          tooltip: metadata.lock.message,
          command: { title: 'Fetch', command: 'koloq.packages.fetch' },
        });
      } else if (metadata.lock.status !== 'in-sync') {
        nodes.push({
          kind: 'message', icon: 'warning',
          text: `koloq.lock is ${metadata.lock.status.replace(/-/g, ' ')}: Lock`,
          tooltip: metadata.lock.message || 'koloq.lock does not match the manifests.',
          command: { title: 'Lock', command: 'koloq.packages.lock' },
        });
      }
      if (this.store.size > 0) {
        const count = this.store.size;
        nodes.push({
          kind: 'message', icon: 'cloud-download',
          text: `${count} locked package${count === 1 ? ' is' : 's are'} not in the store: Fetch`,
          tooltip: [...this.store.values()].join('\n'),
          command: { title: 'Fetch', command: 'koloq.packages.fetch' },
        });
      }
      for (const pkg of metadata.packages) {
        nodes.push({ kind: 'package', pkg, metadata });
      }
      const profiles = projectProfiles(metadata.target_dir);
      if (profiles.length > 0) {
        nodes.push({ kind: 'profiles', files: profiles });
      }
      return nodes;
    }
    if (node.kind === 'profiles') {
      return node.files.map(profile => ({ kind: 'profile' as const, profile }));
    }
    if (node.kind === 'runtime') {
      return node.files.map(file => ({ kind: 'runtimeFile' as const, file }));
    }
    if (node.kind === 'package') {
      const runtime = packageRuntimeFiles(node.pkg.manifest);
      return [
        ...(runtime ? [{ kind: 'runtime' as const, dir: runtime.dir, files: runtime.files }] : []),
        ...node.pkg.dependencies.map(dep => ({ kind: 'dependency' as const, dep, owner: node.pkg, metadata: node.metadata })),
        ...globalNames(node.pkg, node.metadata).map(name => ({ kind: 'global' as const, name, owner: node.pkg, metadata: node.metadata })),
        ...(node.pkg.tools ?? []).map(tool => ({ kind: 'tool' as const, tool, owner: node.pkg, metadata: node.metadata })),
      ];
    }
    // A tool's dependencies are those of its own graph (spec koloq 3.8).
    const graph = node.kind === 'tool' ? node.tool.name : node.kind === 'locked' ? node.graph : '';
    const entry = node.kind === 'dependency'
      ? lockedIn(node.metadata, node.dep.name, '')
      : node.kind === 'locked' ? node.entry
        : node.kind === 'tool' ? node.metadata.locked_tools?.find(t => t.name === node.tool.name) : undefined;
    if (!entry || node.kind === 'message' || node.kind === 'global' || node.kind === 'profile' || node.kind === 'runtimeFile') {
      return [];
    }
    const depth = node.kind === 'locked' ? node.depth + 1 : 1;
    return entry.dependencies.flatMap(d => {
      const name = d.split(' ')[0];
      const found = lockedIn(node.metadata, name, graph);
      return found ? [{ kind: 'locked' as const, entry: found, metadata: node.metadata, depth, graph }] : [];
    });
  }
}

/** The global libraries of a package: those it imports, and those the lock says it used (now missing). */
function globalNames(pkg: PackageInfo, metadata: Metadata): string[] {
  const names = [...(pkg.global_libs ?? [])];
  for (const g of metadata.globals ?? []) {
    if (g.used_by.includes(pkg.name) && !names.includes(g.name)) {
      names.push(g.name);
    }
  }
  return names.sort();
}

function globalTooltip(name: string, owner: PackageInfo, global: GlobalLibrary | undefined): string {
  const lines = [`**${name}**: a global library imported by ${owner.name}, not part of the standard library (koloq 2.8)`];
  if (!global) {
    lines.push('Not in koloq.lock: run Lock.');
  } else {
    lines.push(`${global.location}: ${global.path || 'not found'}`, `Locked: ${global.checksum}`);
    if (global.status === 'changed') {
      lines.push('The file differs from the lock: the build will rebuild, `--locked` fails. Run Lock to record it.');
    } else if (global.status === 'missing') {
      lines.push(`It is no longer in ${global.location}: the build fails.`);
    }
  }
  if (owner.allow_global_libs === false) {
    lines.push('`[resolution] allow_global_libs` is not set: the build refuses this import.');
  }
  return lines.join('\n\n');
}

/** The store problem in a few words. */
function storeText(message: string): string {
  return message.includes('not fetched') ? 'not fetched' : 'corrupted in the store';
}

function sourceText(dep: DependencyInfo | ToolInfo): string {
  if (dep.source === 'path') {
    return dep.path;
  }
  if (dep.source === 'git') {
    return `${dep.git}${dep.ref ? ' ' + dep.ref.replace(':', ' ') : ''}`;
  }
  if (dep.source === 'kqp') {
    return `kqp ${dep.kqp ?? ''}`;
  }
  return `index ${dep.version}`;
}

/** What a locked package's built package says of it (B13): `built · release · koloq-…`, `prebuilt`, `signed`. */
export function builtMarks(locked: LockedPackage | undefined): string[] {
  if (!locked) {
    return [];
  }
  const marks: string[] = [];
  if (locked.source.startsWith('kqp+')) {
    marks.push(['built', locked.profile, locked.abi].filter(t => t).join(' · '));
  } else if (locked.prebuilt) {
    marks.push('prebuilt');
  }
  if (locked.signer) {
    marks.push('signed');
  }
  return marks;
}

/** The tooltip lines of a built package (B13). */
function builtTooltip(locked: LockedPackage | undefined): string[] {
  if (!locked) {
    return [];
  }
  return [
    locked.archive ? `Built package: ${locked.archive}` : '',
    locked.prebuilt ? `Taken from a .kqp of the index (${locked.prebuilt.substring(0, 19)}…), not compiled: --from-source compiles it.` : '',
    locked.signer ? `Signed by ${locked.signer} (the key koloq.lock trusts)` : '',
  ].filter(l => l);
}

/** Registers the view, its refresh on manifest and lock changes, and its commands. */
export function registerPackagesView(context: vscode.ExtensionContext, channel: vscode.OutputChannel): PackagesProvider {
  const provider = new PackagesProvider();
  context.subscriptions.push(vscode.window.registerTreeDataProvider('koloqPackages', provider));

  const watcher = vscode.workspace.createFileSystemWatcher('**/{koloq.toml,koloq.lock}');
  const refresh = () => { void provider.refresh(provider.current()?.root); };
  watcher.onDidChange(refresh);
  watcher.onDidCreate(refresh);
  watcher.onDidDelete(refresh);
  context.subscriptions.push(watcher);
  // A profile written or removed: the Profiles group again (no koloq needed).
  const profiles = vscode.workspace.createFileSystemWatcher('**/{*.kqprof,*.actor,runtime.toml}', false, true, false);
  profiles.onDidCreate(() => provider.redraw());
  profiles.onDidDelete(() => provider.redraw());
  context.subscriptions.push(profiles);
  void provider.refresh();
  // The project of the active editor: the view follows it (activated by a compiled file's page,
  // a folder above the projects, it would stay empty, or on the first project it saw).
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
    const file = editor?.document.uri.scheme === 'file' ? editor.document.uri.fsPath : undefined;
    const root = file ? projectRoot(file) : undefined;
    // compared resolved: koloq gives the root resolved (a link, macOS's /private/var)
    const resolved = (p: string | undefined) => { try { return p ? fs.realpathSync(p) : p; } catch { return p; } };
    if (root && resolved(root) !== resolved(provider.current()?.root)) {
      void provider.refresh(root);
    }
  }));

  // A koloq command on the project, its output in the Build channel, then a refresh.
  const run = async (args: string[], what: string) => {
    const metadata = provider.current();
    if (!metadata) {
      return;
    }
    channel.appendLine(`> koloq ${args.join(' ')}`);
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: what }, () => runKoloq(args, metadata.root));
    channel.append(result.stdout + result.stderr);
    if (result.code !== 0) {
      vscode.window.showErrorMessage(`koloq ${args[0]}: ${result.stderr.trim().replace(/^error: /, '')}`);
      channel.show(true);
    }
    await provider.refresh(metadata.root);
  };
  // The member a dependency belongs to, for `-p` (a single package needs none).
  const memberArgs = (owner: PackageInfo) => {
    const metadata = provider.current();
    return metadata && metadata.packages.length > 1 ? ['-p', owner.name] : [];
  };

  // From the palette there is no node: the dependency is chosen in a QuickPick.
  const pickDependency = async (node: Node | undefined, verb: string): Promise<Node | undefined> => {
    if (node) {
      return node;
    }
    await provider.refresh();
    const metadata = provider.current();
    const nodes: Node[] = metadata
      ? metadata.packages.flatMap(owner => owner.dependencies.map(dep => ({ kind: 'dependency' as const, dep, owner, metadata })))
      : [];
    if (nodes.length === 0) {
      vscode.window.showInformationMessage('No dependency in this project.');
      return undefined;
    }
    const several = metadata!.packages.length > 1;
    const picked = await vscode.window.showQuickPick(nodes.map(n => {
      const d = n as Extract<Node, { kind: 'dependency' }>;
      const locked = lockedIn(metadata!, d.dep.name, '');
      return {
        label: d.dep.name,
        description: [locked?.version ?? 'not locked', sourceText(d.dep), d.dep.kind === 'test' ? 'test' : '',
          several ? `in ${d.owner.name}` : ''].filter(t => t).join(' · '),
        node: n,
      };
    }), { placeHolder: `Dependency to ${verb}` });
    return picked?.node;
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('koloq.packages.refresh', refresh),
    vscode.commands.registerCommand('koloq.packages.fetch', () => run(['fetch'], 'Fetching...')),
    // From the view, the project it shows; from a code lens, the project of that koloq.toml.
    vscode.commands.registerCommand('koloq.packages.lock', async (manifest?: string) => {
      if (typeof manifest !== 'string') {
        return run(['lock'], 'Locking...');
      }
      const result = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: 'Locking...' },
        () => runKoloq(['lock'], path.dirname(manifest)));
      channel.appendLine('> koloq lock');
      channel.append(result.stdout + result.stderr);
      if (result.code !== 0) {
        vscode.window.showErrorMessage(`koloq lock: ${result.stderr.trim().replace(/^error: /, '')}`);
      }
      await provider.refresh(provider.current()?.root);
    }),
    vscode.commands.registerCommand('koloq.packages.removeDependency', async (given?: Node) => {
      const node = await pickDependency(given, 'remove');
      if (node?.kind !== 'dependency') {
        return;
      }
      const answer = await vscode.window.showWarningMessage(
        `Remove ${node.dep.name} from ${node.owner.name}?`, { modal: true }, 'Remove');
      if (answer === 'Remove') {
        await run(['remove', node.dep.name, ...memberArgs(node.owner)], `Removing ${node.dep.name}...`);
      }
    }),
    vscode.commands.registerCommand('koloq.packages.updateDependency', async (given?: Node) => {
      const node = await pickDependency(given, 'update');
      if (node?.kind === 'dependency' || node?.kind === 'locked') {
        const name = node.kind === 'dependency' ? node.dep.name : node.entry.name;
        await run(['update', name], `Updating ${name}...`);
      }
    }),
    vscode.commands.registerCommand('koloq.packages.showKqp', async (given?: Node) => {
      const metadata = provider.current();
      const locked = given?.kind === 'dependency' && metadata ? lockedIn(metadata, given.dep.name, '') : undefined;
      if (locked?.archive) {
        await vscode.commands.executeCommand('koloq.kqp.show', vscode.Uri.file(locked.archive));
      }
    }),
    vscode.commands.registerCommand('koloq.packages.why', async (given?: Node) => {
      const node = await pickDependency(given, 'explain');
      if (node?.kind === 'dependency' || node?.kind === 'locked' || node?.kind === 'global' || node?.kind === 'tool') {
        const name = node.kind === 'dependency' ? node.dep.name : node.kind === 'locked' ? node.entry.name
          : node.kind === 'tool' ? node.tool.name : node.name;
        const metadata = provider.current();
        if (!metadata) {
          return;
        }
        const result = await runKoloq(['why', name], metadata.root);
        channel.appendLine(`> koloq why ${name}`);
        channel.append(result.stdout + result.stderr);
        channel.show(true);
      }
    }),
    // `koloq exec` (spec 6.24), in a terminal: the tool runs in the package's directory.
    vscode.commands.registerCommand('koloq.packages.runTool', async (node: Node) => {
      if (node?.kind !== 'tool') {
        return;
      }
      const typed = await vscode.window.showInputBox({
        prompt: `Arguments of ${node.tool.name} (run in ${node.owner.dir})`, placeHolder: '--help',
      });
      if (typed === undefined) {
        return;
      }
      await vscode.tasks.executeTask(toolTask(node.tool.name, node.owner, provider.current(), splitArgs(typed)));
    }),
    vscode.commands.registerCommand('koloq.packages.revealGlobal', async (node: Node) => {
      const file = node?.kind === 'global' ? node.metadata.globals?.find(g => g.name === node.name)?.path : undefined;
      if (file) {
        await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(file));
      }
    }),
    vscode.commands.registerCommand('koloq.packages.openDependency', async (node: Node) => {
      if (node?.kind === 'dependency' && node.dep.source === 'path') {
        const manifest = vscode.Uri.file(path.resolve(node.owner.dir, node.dep.path, 'koloq.toml'));
        await vscode.commands.executeCommand('vscode.open', manifest);
      }
    }),
  );
  return provider;
}

/** Arguments typed on one line: split on blanks, `"…"` and `'…'` kept whole. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

/** The task running `koloq exec [-p <owner>] <tool> -- <args>` in `owner`'s directory (spec koloq 6.24). */
export function toolTask(tool: string, owner: PackageInfo, metadata: Metadata | undefined, args: string[]): vscode.Task {
  const toolchain = resolveToolchain();
  const member = metadata && metadata.packages.length > 1 ? ['-p', owner.name] : [];
  const execution = new vscode.ProcessExecution(toolPath(toolchain, 'koloq'), ['exec', ...member, tool, '--', ...args], {
    cwd: owner.dir, env: definedEnv(toolchain.env),
  });
  // `$koloq`: an error placed at a manifest's key (the tool not declared...) reaches Problems.
  return new vscode.Task({ type: 'koloq', command: 'exec', tool, ...(member.length ? { member: owner.name } : {}), args },
    vscode.TaskScope.Workspace, `exec ${tool}`, 'koloq', execution, ['$koloq']);
}
