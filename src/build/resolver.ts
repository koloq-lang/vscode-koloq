// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import * as cp from 'child_process';
import * as vscode from 'vscode';

export interface PackageManifestInfo {
  rootDir: string;
  manifestPath: string;
  name: string;
  isWorkspace: boolean;
  targets: string[];
}

/**
 * The native Koloq toolchain: the directory of its commands (koloq, koloq-lsp,
 * koloq-dap, ...), its standard library, and the environment every
 * command the extension starts runs with.
 */
export interface KoloqToolchain {
  binDir?: string;
  stdLibDir?: string;
  stdDocDir?: string;
  env: NodeJS.ProcessEnv;
}

/** A path from a setting: VS Code does not expand a leading `~` itself. */
export function expandHome(p: string): string {
  return p === '~' || /^~[\\/]/.test(p) ? path.join(os.homedir(), p.slice(1)) : p;
}

function isDir(p: string | undefined): p is string {
  return !!p && fs.existsSync(p) && fs.statSync(p).isDirectory();
}

function exeName(name: string): string {
  return process.platform === 'win32' ? `${name}.exe` : name;
}

/** A setting naming the tool `name`: a directory means the tool in it. */
export function toolSetting(value: string, name: string): string {
  const p = expandHome(value);
  return isDir(p) ? path.join(p, exeName(name)) : p;
}

/** The settings that hold a path, as `pathProblems` reads them. */
export interface PathSettings {
  cliPath: string;
  stdLibPath: string;
  nativePath: string;
  adapterPath: string;
}

export interface PathProblem {
  setting: string;
  message: string;
}

/** What is wrong with a tool's setting; a bare name is left to the PATH. */
function toolProblem(setting: string, value: string, name: string): PathProblem | undefined {
  const file = toolSetting(value, name);
  if (!file || !/[\\/]/.test(file)) {
    return undefined;
  }
  if (!fs.existsSync(file)) {
    return { setting, message: `${setting}: ${file} does not exist` };
  }
  try {
    fs.accessSync(file, fs.constants.X_OK);
  } catch {
    return { setting, message: `${setting}: ${file} is not executable` };
  }
  return undefined;
}

/** What is wrong with the path settings, each naming its setting (specification 9.3.1). */
export function pathProblems(settings: PathSettings): PathProblem[] {
  const problems: PathProblem[] = [];
  const cliPath = expandHome(settings.cliPath);
  if (cliPath && !isDir(cliPath)) {
    problems.push({ setting: 'koloq.cliPath', message: `koloq.cliPath: ${cliPath} is not a directory` });
  } else if (cliPath) {
    const missing = ['koloq', 'koloq-lsp'].filter(name => !fs.existsSync(path.join(cliPath, exeName(name))));
    if (missing.length > 0) {
      problems.push({
        setting: 'koloq.cliPath',
        message: `koloq.cliPath: no ${missing.join(' or ')} in ${cliPath}: it must be the bin directory of a built toolchain`
      });
    }
  }
  const stdLibPath = expandHome(settings.stdLibPath);
  if (stdLibPath && !isDir(stdLibPath)) {
    problems.push({ setting: 'koloq.stdLibPath', message: `koloq.stdLibPath: ${stdLibPath} is not a directory` });
  }
  for (const problem of [
    toolProblem('koloq.languageServer.nativePath', settings.nativePath, 'koloq-lsp'),
    toolProblem('koloq.debug.adapterPath', settings.adapterPath, 'koloq-dap')
  ]) {
    if (problem) {
      problems.push(problem);
    }
  }
  return problems;
}

/** `pathProblems` of the current settings. */
export function settingProblems(): PathProblem[] {
  const config = vscode.workspace.getConfiguration('koloq');
  return pathProblems({
    cliPath: config.get<string>('cliPath', ''),
    stdLibPath: config.get<string>('stdLibPath', ''),
    nativePath: config.get<string>('languageServer.nativePath', ''),
    adapterPath: config.get<string>('debug.adapterPath', '')
  });
}

/** `run`, once the calls have stopped for half a second: a path typed by hand passes through other paths. */
export function settled(run: () => void): () => void {
  let timer: NodeJS.Timeout | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(run, 500);
  };
}

/** The directory on PATH that holds `name`, if any. */
function findOnPath(name: string): string | undefined {
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (dir && fs.existsSync(path.join(dir, name))) {
      return dir;
    }
  }
  return undefined;
}

/**
 * Resolves the native toolchain:
 * 1. Commands: the `koloq.cliPath` setting, else KOLOQ_STD_BIN (set by the
 *    toolchain's environment, koloq.source), else the directory of `koloq` on the PATH.
 * 2. Standard library: the `koloq.stdLibPath` setting, else KOLOQ_STD_LIB, else
 *    `lib/` beside the commands' `bin/` (the installed layout: koloq/bin, koloq/lib,
 *    koloq/doc, as koloq.source sets them).
 * 3. Standard library documentation: KOLOQ_STD_DOC, else `doc/` beside `bin/`.
 * The environment is VS Code's, with the commands' directory first on PATH and
 * KOLOQ_STD_BIN / KOLOQ_STD_LIB / KOLOQ_STD_DOC set: what the tools need, nothing else.
 */
export function resolveToolchain(): KoloqToolchain {
  const config = vscode.workspace.getConfiguration('koloq');
  const binCandidates = [
    expandHome(config.get<string>('cliPath', '')),
    process.env.KOLOQ_STD_BIN
  ];
  const binDir = binCandidates.find(isDir) || findOnPath('koloq') || findOnPath('kqapp');

  const stdCandidates = [
    expandHome(config.get<string>('stdLibPath', '')),
    process.env.KOLOQ_STD_LIB,
    binDir ? path.join(path.dirname(binDir), 'lib') : undefined
  ];
  const stdLibDir = stdCandidates.find(isDir);
  const docCandidates = [
    process.env.KOLOQ_STD_DOC,
    binDir ? path.join(path.dirname(binDir), 'doc') : undefined
  ];
  const stdDocDir = docCandidates.find(isDir);

  const env: NodeJS.ProcessEnv = { ...process.env };
  if (binDir) {
    const entries = (env.PATH || '').split(path.delimiter).filter(e => e && e !== binDir);
    env.PATH = [binDir, ...entries].join(path.delimiter);
    env.KOLOQ_STD_BIN = binDir;
  }
  if (stdLibDir) {
    env.KOLOQ_STD_LIB = stdLibDir;
  }
  if (stdDocDir) {
    env.KOLOQ_STD_DOC = stdDocDir;
  }
  return { binDir, stdLibDir, stdDocDir, env };
}

/** A toolchain command: its path in the toolchain's directory, else its bare name (PATH). */
export function toolPath(toolchain: KoloqToolchain, name: string): string {
  if (toolchain.binDir) {
    const candidate = path.join(toolchain.binDir, exeName(name));
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return name;
}

/** The toolchain's environment with only defined values, as VS Code's process options want it. */
export function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export interface CommandResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs `koloq <args>` in `cwd` to completion, capturing its output. */
export function runKoloq(args: string[], cwd: string, extraEnv: Record<string, string> = {}): Promise<CommandResult> {
  return runTool('koloq', args, cwd, extraEnv);
}

/** Runs `kqapp <args>` (spec kqapp: running, installing, verifying an application) in `cwd`. */
export function runKqapp(args: string[], cwd: string, extraEnv: Record<string, string> = {}): Promise<CommandResult> {
  return runTool('kqapp', args, cwd, extraEnv);
}

function runTool(tool: string, args: string[], cwd: string, extraEnv: Record<string, string>): Promise<CommandResult> {
  const toolchain = resolveToolchain();
  return new Promise((resolve) => {
    const proc = cp.spawn(toolPath(toolchain, tool), args, { cwd, env: { ...toolchain.env, ...extraEnv } });
    let stdout = '';
    let stderr = '';
    proc.stdout?.on('data', (d) => { stdout += d.toString(); });
    proc.stderr?.on('data', (d) => { stderr += d.toString(); });
    proc.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }));
    proc.on('error', (err) => resolve({ code: 1, stdout, stderr: stderr + err.message }));
  });
}

/**
 * The file of the last text editor that had the focus: a command run while the focus is
 * on a panel, a terminal or a webview (no active text editor) still acts on the package
 * the user was working in, not on the first folder of the workspace.
 */
let lastEditorFile: string | undefined;

export function trackLastEditor(context: vscode.ExtensionContext): void {
  const remember = (editor: vscode.TextEditor | undefined) => {
    if (editor && editor.document.uri.scheme === 'file') {
      lastEditorFile = editor.document.uri.fsPath;
    }
  };
  remember(vscode.window.activeTextEditor);
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(remember));
}

/**
 * Finds the nearest koloq.toml file starting from a directory, else the active editor's
 * file (or the last one, when the focus is elsewhere), else the workspace folders.
 */
export function findManifest(startPath?: string): PackageManifestInfo | undefined {
  const candidateDirs: string[] = [];
  if (startPath) {
    candidateDirs.push(startPath);
  }
  if (vscode.window.activeTextEditor) {
    candidateDirs.push(vscode.window.activeTextEditor.document.uri.fsPath);
  } else if (lastEditorFile) {
    candidateDirs.push(lastEditorFile);
  }
  if (vscode.workspace.workspaceFolders) {
    for (const folder of vscode.workspace.workspaceFolders) {
      candidateDirs.push(folder.uri.fsPath);
    }
  }

  for (const item of candidateDirs) {
    let current = fs.existsSync(item) && fs.statSync(item).isDirectory() ? item : path.dirname(item);
    while (current) {
      const manifestPath = path.join(current, 'koloq.toml');
      if (fs.existsSync(manifestPath)) {
        const parsed = parseManifest(manifestPath);
        return {
          rootDir: current,
          manifestPath,
          name: parsed.name,
          isWorkspace: parsed.isWorkspace,
          targets: parsed.targets
        };
      }
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }

  return undefined;
}

/**
 * The directory whose target/ a package builds into: the root of the workspace it
 * is a member of, else its own. (`koloq metadata --json` gives the complete answer.)
 */
export function findProjectRoot(manifest: PackageManifestInfo): string {
  let current = path.dirname(manifest.rootDir);
  while (current) {
    const candidate = path.join(current, 'koloq.toml');
    if (fs.existsSync(candidate) && parseManifest(candidate).isWorkspace) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return manifest.rootDir;
}

/**
 * Quick parse of koloq.toml to extract package name, workspace state, and targets.
 * (`koloq metadata --json` gives the complete answer.)
 */
function parseManifest(manifestPath: string): { name: string; isWorkspace: boolean; targets: string[] } {
  try {
    const content = fs.readFileSync(manifestPath, 'utf8');
    const isWorkspace = content.includes('[workspace]');
    let name = path.basename(path.dirname(manifestPath));
    const nameMatch = content.match(/name\s*=\s*["']([^"']+)["']/);
    if (nameMatch) {
      name = nameMatch[1];
    }
    const targets: string[] = [];
    const targetsMatch = content.match(/targets\s*=\s*\[(.*?)\]/);
    if (targetsMatch) {
      const parts = targetsMatch[1].split(',');
      for (const part of parts) {
        const cleaned = part.replace(/["'\s]/g, '');
        if (cleaned) {
          targets.push(cleaned);
        }
      }
    }
    return { name, isWorkspace, targets: targets.length > 0 ? targets : ['kqx'] };
  } catch {
    return { name: path.basename(path.dirname(manifestPath)), isWorkspace: false, targets: ['kqx'] };
  }
}
