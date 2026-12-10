// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as cp from 'child_process';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { findManifest, resolveToolchain, toolPath } from '../build/resolver';
import { loadMetadata, PackageInfo } from '../packages/metadata';
import { KqdisModel, parseKqdis } from './model';

/**
 * `.kqa`, the disassembly `kqdis` writes: a KQA source, so its outline,
 * folding, hover (a mnemonic, the typed operation of `; n: ADDI`), go to and references are
 * KQA's (`src/kqa/register.ts`); here, the way between it and the sources — from a
 * `; main.kq:7` mark to that line, from a `.kq` line to its instructions.
 * A compiled file (`.kqo`, `.kqx`, `.kqs`, `.kqd`) opens on a light page; `kqdis -s` runs
 * only when asked ("Disassemble"), cancellable.
 */
export const KQDIS_LANGUAGE = 'kqdis';
const BINARIES = ['.kqo', '.kqx', '.kqs', '.kqd'];

const models = new WeakMap<vscode.TextDocument, { version: number; model: KqdisModel }>();

export function modelOf(document: vscode.TextDocument): KqdisModel {
  const cached = models.get(document);
  if (cached && cached.version === document.version) {
    return cached.model;
  }
  const model = parseKqdis(document.getText());
  models.set(document, { version: document.version, model });
  return model;
}

/** From a `; main.kq:7` mark to that line of the source. */
class KqdisNavigation implements vscode.DefinitionProvider {
  async provideDefinition(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Location | undefined> {
    const mark = modelOf(document).marks.find(m => m.line === position.line);
    if (!mark) {
      return undefined;
    }
    const source = await sourceFile(document, mark.file);
    return source ? new vscode.Location(source, new vscode.Position(mark.sourceLine - 1, 0)) : undefined;
  }
}

/** The source file a mark names: in the sources of a package of the binary's project. */
async function sourceFile(document: vscode.TextDocument, file: string): Promise<vscode.Uri | undefined> {
  const binary = binaryOf(document.uri.fsPath);
  const manifest = binary ? findManifest(path.dirname(binary)) : undefined;
  if (manifest) {
    const metadata = await loadMetadata(manifest.rootDir);
    if (typeof metadata === 'object') {
      const owner = metadata.packages.find(p => Object.values(p.artifacts).includes(binary!));
      for (const pkg of owner ? [owner, ...metadata.packages] : metadata.packages) {
        const candidate = path.join(pkg.source_dir, file);
        if (fs.existsSync(candidate)) {
          return vscode.Uri.file(candidate);
        }
      }
    }
  }
  const found = await vscode.workspace.findFiles(`**/${file}`, '**/{target,node_modules}/**', 2);
  return found.length === 1 ? found[0] : undefined;
}

/** Where the disassembly of `binary` is kept: the extension's storage, not beside it. */
function kqdisPathFor(storage: vscode.Uri, binary: string): string {
  const hash = crypto.createHash('sha1').update(binary).digest('hex').slice(0, 12);
  return path.join(storage.fsPath, 'kqdis', `${hash}-${path.basename(binary)}.kqa`);
}

/** The binary a `.kqa` of the storage was made from (`kqdis` does not write it in the listing): beside it, `<.kqa>.from`. */
function binaryOf(listing: string): string | undefined {
  try {
    return fs.readFileSync(`${listing}.from`, 'utf8').trim() || undefined;
  } catch {
    return undefined;
  }
}

/** `kqdis -s <binary>` (the source lines interleaved), cancellable; the `.kqa` written. */
export async function disassemble(storage: vscode.Uri, binary: string): Promise<string | undefined> {
  const out = kqdisPathFor(storage, binary);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const toolchain = resolveToolchain();
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Disassembling ${path.basename(binary)}...`, cancellable: true },
    (_progress, token) => new Promise<string | undefined>(resolve => {
      const proc = cp.spawn(toolPath(toolchain, 'kqdis'), ['--source', binary, '-o', out], { env: toolchain.env });
      let stderr = '';
      proc.stderr?.on('data', d => { stderr += d.toString(); });
      token.onCancellationRequested(() => proc.kill());
      proc.on('error', err => { void vscode.window.showErrorMessage(`kqdis: ${err.message}`); resolve(undefined); });
      proc.on('close', code => {
        if (token.isCancellationRequested) {
          resolve(undefined);
        } else if (code !== 0 || !fs.existsSync(out)) {
          void vscode.window.showErrorMessage(`kqdis failed: ${stderr.trim() || `exit ${code}`}`);
          resolve(undefined);
        } else {
          fs.writeFileSync(`${out}.from`, binary);
          resolve(out);
        }
      });
    }));
}

async function openDisassembly(storage: vscode.Uri, binary: string, column?: vscode.ViewColumn): Promise<vscode.TextEditor | undefined> {
  const out = await disassemble(storage, binary);
  if (!out) {
    return undefined;
  }
  const document = await vscode.languages.setTextDocumentLanguage(await vscode.workspace.openTextDocument(out), KQDIS_LANGUAGE);
  return vscode.window.showTextDocument(document, { viewColumn: column, preview: false });
}

/** The page a compiled file opens on: what it is, and "Disassemble". */
class BinaryViewer implements vscode.CustomReadonlyEditorProvider {
  constructor(private readonly storage: vscode.Uri) {}

  openCustomDocument(uri: vscode.Uri): vscode.CustomDocument {
    return { uri, dispose: () => undefined };
  }

  resolveCustomEditor(document: vscode.CustomDocument, panel: vscode.WebviewPanel): void {
    const file = document.uri.fsPath;
    const kinds: Record<string, string> = {
      '.kqo': 'object file', '.kqx': 'executable', '.kqs': 'static library', '.kqd': 'dynamic library',
    };
    const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
    const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    panel.webview.options = { enableScripts: true };
    panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>body{font-family:var(--vscode-font-family);padding:2em;color:var(--vscode-foreground)}
td{padding:.2em 1em .2em 0}button{margin-top:1.5em;padding:.4em 1.2em;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:none;cursor:pointer}</style>
</head><body><h2>${escape(path.basename(file))}</h2>
<table><tr><td>Kind</td><td>Koloq ${kinds[path.extname(file)] ?? 'binary'}</td></tr>
<tr><td>Size</td><td>${size.toLocaleString('en')} bytes</td></tr>
<tr><td>Path</td><td>${escape(file)}</td></tr></table>
<p>Disassembling runs <code>kqdis -s</code>: the sections, the code with its source lines.</p>
<button id="go">Disassemble</button>
<script>const vscode = acquireVsCodeApi(); document.getElementById('go').onclick = () => vscode.postMessage('disassemble');</script>
</body></html>`;
    panel.webview.onDidReceiveMessage(async message => {
      if (message === 'disassemble') {
        await openDisassembly(this.storage, file, panel.viewColumn);
      }
    });
  }
}

/** From the line of a `.kq` file to its instructions, in the disassembly of its package. */
async function showInstructions(storage: vscode.Uri): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'koloq') {
    void vscode.window.showWarningMessage('Open a .kq file, then put the cursor on a line.');
    return;
  }
  const file = editor.document.uri.fsPath;
  const line = editor.selection.active.line + 1;
  const manifest = findManifest(file);
  const metadata = manifest ? await loadMetadata(manifest.rootDir) : undefined;
  if (!metadata || typeof metadata !== 'object') {
    void vscode.window.showWarningMessage('This file is not in a Koloq package.');
    return;
  }
  const pkg: PackageInfo | undefined = metadata.packages.find(p => file.startsWith(p.source_dir + path.sep));
  if (!pkg) {
    return;
  }
  const relative = path.relative(pkg.source_dir, file).split(path.sep).join('/');
  const find = (document: vscode.TextDocument) =>
    modelOf(document).marks.filter(m => m.sourceLine === line && (m.file === relative || m.file.endsWith('/' + relative)));
  let target = vscode.workspace.textDocuments.find(d => d.languageId === KQDIS_LANGUAGE && find(d).length > 0);
  if (!target) {
    const binary = pkg.artifacts.kqx ?? pkg.artifacts.kqs ?? pkg.artifacts.kqd;
    if (!binary || !fs.existsSync(binary)) {
      void vscode.window.showWarningMessage(`${pkg.name} is not built: build it, then try again.`);
      return;
    }
    const opened = await openDisassembly(storage, binary, vscode.ViewColumn.Beside);
    target = opened?.document;
  }
  const marks = target ? find(target) : [];
  if (!target || marks.length === 0) {
    void vscode.window.showInformationMessage(`No instruction for ${relative}:${line} (a line without code, or built without debug data).`);
    return;
  }
  const shown = await vscode.window.showTextDocument(target, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
  shown.selections = marks.map(m => new vscode.Selection(m.line, 0, m.end, shown.document.lineAt(m.end).text.length));
  shown.revealRange(new vscode.Range(marks[0].line, 0, marks[0].end, 0), vscode.TextEditorRevealType.InCenter);
}

export function registerKqdis(context: vscode.ExtensionContext): void {
  const storage = context.globalStorageUri;
  const selector: vscode.DocumentSelector = { language: KQDIS_LANGUAGE };
  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(selector, new KqdisNavigation()),
    vscode.window.registerCustomEditorProvider('koloq.binaryViewer', new BinaryViewer(storage),
      { supportsMultipleEditorsPerDocument: true }),
    vscode.commands.registerCommand('koloq.kqa.disassemble', async (uri?: vscode.Uri) => {
      const file = uri?.fsPath ?? vscode.window.activeTextEditor?.document.uri.fsPath;
      if (!file || !BINARIES.includes(path.extname(file))) {
        void vscode.window.showWarningMessage('Choose a .kqo, .kqx, .kqs or .kqd file to disassemble.');
        return;
      }
      await openDisassembly(storage, file);
    }),
    vscode.commands.registerCommand('koloq.kqa.showInstructions', () => showInstructions(storage)),
  );
}
