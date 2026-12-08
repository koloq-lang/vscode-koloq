// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import * as vscode from 'vscode';
import * as fs from 'fs';
import { findManifest, runKoloq } from '../build/resolver';
import { indexPackages } from '../manifest/remoteCompletion';
import { parseToml, TomlValue } from '../manifest/toml';
import { runAdd } from './addWizard';
import { loadMetadata, Metadata, PackageInfo } from './metadata';

/**
 * The quick fix of an `import foo` kqc cannot resolve (KQC-E301): "Add
 * dependency `foo`" when `foo` is another member of the workspace or a package of the
 * index; else the Add Dependency wizard. And of an import koloq refuses as a global library
 * (spec koloq 2.8): "Allow global libraries" in the package's koloq.toml.
 */
const UNRESOLVED = /Unable to import module '([^']+)'/;
const GLOBAL = /^'([^']+)' is a global library \(.*allow_global_libs = true$/;

/** The global library an import refused by koloq names. */
export function refusedGlobal(diagnostic: vscode.Diagnostic): string | undefined {
  return GLOBAL.exec(diagnostic.message)?.[1];
}

/**
 * The change of the manifest `text` that sets `[resolution] allow_global_libs = true`:
 * the value replaced, the key added under the header, or the table added at the end;
 * undefined for an inline `resolution = { … }`, which cannot be extended.
 */
export function allowGlobalLibsEdit(text: string): { offset: number; length: number; text: string } | undefined {
  const resolution = parseToml(text).root.entries.get('resolution')?.value;
  if (!resolution) {
    const gap = text.length === 0 ? '' : text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n';
    return { offset: text.length, length: 0, text: `${gap}[resolution]\nallow_global_libs = true\n` };
  }
  if (resolution.kind !== 'table' || resolution.inline) {
    return undefined;
  }
  const value = resolution.entries.get('allow_global_libs')?.value;
  if (value) {
    return { offset: value.span[0], length: value.span[1] - value.span[0], text: 'true' };
  }
  const eol = text.indexOf('\n', resolution.span[1]);
  return eol < 0
    ? { offset: text.length, length: 0, text: '\nallow_global_libs = true\n' }
    : { offset: eol + 1, length: 0, text: 'allow_global_libs = true\n' };
}

/** The package an unresolved import names: the first part of `a.b.c`. */
export function unresolvedPackage(diagnostic: vscode.Diagnostic): string | undefined {
  const code = typeof diagnostic.code === 'object' ? diagnostic.code.value : diagnostic.code;
  const m = UNRESOLVED.exec(diagnostic.message);
  return m && (code === undefined || String(code).includes('E301')) ? m[1].split('.')[0] : undefined;
}

interface Fix {
  title: string;
  name: string;
  args: string[];
}

export class ImportFixProvider implements vscode.CodeActionProvider {
  static readonly kinds = [vscode.CodeActionKind.QuickFix];

  async provideCodeActions(document: vscode.TextDocument, _range: vscode.Range,
    context: vscode.CodeActionContext): Promise<vscode.CodeAction[]> {
    const names = [...new Set(context.diagnostics.map(unresolvedPackage).filter((n): n is string => !!n))];
    const globals = context.diagnostics.filter(d => refusedGlobal(d));
    const manifest = names.length > 0 || globals.length > 0 ? findManifest(document.uri.fsPath) : undefined;
    if (!manifest) {
      return [];
    }
    const metadata = await loadMetadata(manifest.rootDir);
    if (typeof metadata === 'string') {
      return [];
    }
    const owner = metadata.packages.find(p => document.uri.fsPath.startsWith(p.dir + path.sep));
    const target = owner ?? metadata.packages[0];
    const actions: vscode.CodeAction[] = [];
    // Only the root package and the members may use global libraries: a source of
    // theirs. A dependency's is refused whatever its manifest says.
    if (globals.length > 0 && owner) {
      const action = await this.allowGlobals(owner, globals);
      if (action) {
        actions.push(action);
      }
      const title = `Add a dependency for \`${refusedGlobal(globals[0])}\`…`;
      const add = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
      add.command = { title: 'Add Dependency', command: 'koloq.package.add' };
      add.diagnostics = globals;
      actions.push(add);
    }
    if (names.length === 0) {
      return actions;
    }
    const index = await indexPackages(target.dir);
    for (const name of names) {
      // A test dependency: only the tests import it — move it to [dependencies].
      if (target.dependencies.some(d => d.name === name && d.kind === 'test')
          && !target.dependencies.some(d => d.name === name && d.kind === 'normal')) {
        const title = `Move \`${name}\` to [dependencies] (only the tests can import a test dependency)`;
        const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
        action.command = { title, command: 'koloq.package.moveToDependencies', arguments: [metadata.root, target.name, name] };
        action.diagnostics = context.diagnostics.filter(d => unresolvedPackage(d) === name);
        action.isPreferred = true;
        actions.push(action);
        continue;
      }
      const fixes: Fix[] = [];
      const member = metadata.packages.find(p => p.name === name && p !== target);
      if (member) {
        fixes.push({ title: `Add dependency \`${name}\` (workspace member)`, name,
          args: ['--path', path.relative(target.dir, member.dir).split(path.sep).join('/')] });
      }
      const published = index.find(p => p.name === name);
      if (published) {
        fixes.push({ title: `Add dependency \`${name}\` ${published.latest} (package index)`, name,
          args: ['--version', published.latest] });
      }
      for (const fix of fixes) {
        const action = new vscode.CodeAction(fix.title, vscode.CodeActionKind.QuickFix);
        action.command = { title: fix.title, command: 'koloq.package.addResolved', arguments: [metadata.root, target.name, fix.name, fix.args] };
        action.diagnostics = context.diagnostics.filter(d => unresolvedPackage(d) === name);
        action.isPreferred = fixes.length === 1;
        actions.push(action);
      }
      if (fixes.length === 0) {
        const action = new vscode.CodeAction(`Add a dependency for \`${name}\`…`, vscode.CodeActionKind.QuickFix);
        action.command = { title: 'Add Dependency', command: 'koloq.package.add' };
        actions.push(action);
      }
    }
    return actions;
  }

  private async allowGlobals(owner: PackageInfo, diagnostics: vscode.Diagnostic[]): Promise<vscode.CodeAction | undefined> {
    // The manifest as the editor has it, saved or not.
    const manifest = await vscode.workspace.openTextDocument(vscode.Uri.file(owner.manifest));
    const change = allowGlobalLibsEdit(manifest.getText());
    if (!change) {
      return undefined;
    }
    const title = `Allow global libraries in ${owner.name} ([resolution] allow_global_libs = true)`;
    const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
    action.edit = new vscode.WorkspaceEdit();
    action.edit.replace(manifest.uri, new vscode.Range(manifest.positionAt(change.offset),
      manifest.positionAt(change.offset + change.length)), change.text);
    action.diagnostics = diagnostics;
    action.isPreferred = true;
    return action;
  }
}

/**
 * The options of `koloq add` that declare again the entry `name` of `[test-dependencies]`
 * of the manifest `text`: its source, `optional`, `features`; undefined when not found.
 */
export function addArgsOf(text: string, name: string): string[] | undefined {
  const section = parseToml(text).root.entries.get('test-dependencies')?.value;
  const entry: TomlValue | undefined = section?.kind === 'table' ? section.entries.get(name)?.value : undefined;
  if (entry?.kind === 'string') {
    return ['--version', entry.value];
  }
  if (entry?.kind !== 'table') {
    return undefined;
  }
  const args: string[] = [];
  for (const key of ['version', 'git', 'tag', 'rev', 'branch', 'subdir', 'path']) {
    const v = entry.entries.get(key)?.value;
    if (v?.kind === 'string') {
      args.push(`--${key}`, v.value);
    }
  }
  const optional = entry.entries.get('optional')?.value;
  if (optional?.kind === 'boolean' && optional.value) {
    args.push('--optional');
  }
  const features = entry.entries.get('features')?.value;
  if (features?.kind === 'array') {
    const names = features.items.flatMap(i => (i.kind === 'string' ? [i.value] : []));
    if (names.length > 0) {
      args.push('--features', names.join(','));
    }
  }
  return args;
}

export function registerImportFix(context: vscode.ExtensionContext, channel: vscode.OutputChannel): void {
  context.subscriptions.push(
    vscode.languages.registerCodeActionsProvider('koloq', new ImportFixProvider(),
      { providedCodeActionKinds: ImportFixProvider.kinds }),
    // remove, then add again without --test: the same source, optional and features.
    vscode.commands.registerCommand('koloq.package.moveToDependencies', async (root: string, member: string, name: string) => {
      const metadata = await loadMetadata(root);
      const target = typeof metadata === 'object' ? metadata.packages.find(p => p.name === member) : undefined;
      if (typeof metadata !== 'object' || !target) {
        return;
      }
      const args = addArgsOf(fs.readFileSync(target.manifest, 'utf8'), name);
      if (!args) {
        vscode.window.showErrorMessage(`${name} is not in [test-dependencies] of ${member}.`);
        return;
      }
      const scope = metadata.packages.length > 1 ? ['-p', member] : [];
      channel.appendLine(`> koloq remove ${name} ${scope.join(' ')}`);
      const removed = await runKoloq(['remove', name, ...scope], root);
      channel.append(removed.stdout + removed.stderr);
      if (removed.code !== 0) {
        vscode.window.showErrorMessage(`koloq remove: ${removed.stderr.trim().replace(/^error: /, '')}`);
        channel.show(true);
        return;
      }
      if (!await runAdd(channel, metadata, target, name, args)) {
        // Put it back where it was rather than lose it.
        await runAdd(channel, metadata, target, name, [...args, '--test']);
      }
    }),
    vscode.commands.registerCommand('koloq.package.addResolved',
      async (root: string, member: string, name: string, args: string[]) => {
        const metadata: Metadata | string = await loadMetadata(root);
        const target: PackageInfo | undefined = typeof metadata === 'object'
          ? metadata.packages.find(p => p.name === member) : undefined;
        if (typeof metadata === 'object' && target) {
          await runAdd(channel, metadata, target, name, args);
        }
      }),
  );
}
