// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as vscode from 'vscode';
import * as path from 'path';

let diagnosticCollection: vscode.DiagnosticCollection | undefined;

export function getCompilationDiagnosticCollection(): vscode.DiagnosticCollection {
  if (!diagnosticCollection) {
    diagnosticCollection = vscode.languages.createDiagnosticCollection('koloq-compiler');
  }
  return diagnosticCollection;
}

/** A diagnostic read from the output of `kqc` or `koloq`. */
export interface OutputDiagnostic {
  file: string;
  /** 0-based. */
  line: number;
  /** 0-based. */
  column: number;
  severity: 'error' | 'warning' | 'information';
  code?: string;
  message: string;
}

// kqc: `/path/src/main.kq:6:9: error[KQC-E240]: Invalid assignment` (its own lines, or
// inside koloq's `kqc failed` report); the source line and the caret that follow are skipped.
const KQC_LINE = /^\s*(.*?):(\d+):(\d+):\s+(error|warning|info|note)(?:\[([A-Za-z0-9-]+)\])?:\s+(.*)$/;
// koloq: `koloq: error: /path/koloq.toml:6:24: dependency 'log': ...` (spec koloq 1.5); a
// toolchain of the earlier form writes `error: …` alone.
const KOLOQ_LINE = /^(?:koloq: )?error:\s+(.*?):(\d+):(\d+):\s+(.*)$/;
// koloq on a built package (spec koloq 9.4, 9.5, 9.7): `error: zlog 1.4.0: <why>` or
// `error: zlog: checksum mismatch …`, `dependency declared as 'zlog' but its .kqp is …`,
// `tool 'gen': its .kqp holds no program …` -- placed at the dependency's entry (B13).
const KQP_ERROR = /^(?:koloq: )?error:\s+(?:dependency declared as '([^']+)'|tool '([^']+)'|([A-Za-z_][A-Za-z0-9_-]*)(?: [0-9][^:\s]*)?):?\s+(.*(?:checksum mismatch|built for (?:koloq|koloq)-|signed by|not signed|koloq\.lock trusts|not a valid \.kqp|its \.kqp|\.kqp is the package|\.kqp not found).*)$/;

/** The entry of `name` in the manifest of `dir` (a dependency, a tool): its line and column, 0-based. */
export function dependencyEntry(dir: string, name: string): { file: string; line: number; column: number } | undefined {
  const file = path.join(dir, 'koloq.toml');
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  let section = '';
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const header = /^\s*\[([^\]]+)\]/.exec(lines[i]);
    if (header) {
      section = header[1].trim();
      continue;
    }
    if (/dependencies$/.test(section) && new RegExp(`^\\s*"?${name.replace(/[-]/g, '\\-')}"?\\s*=`).test(lines[i])) {
      return { file, line: i, column: lines[i].indexOf(name) };
    }
  }
  return undefined;
}

// The former kqc: `example.kq(6:5): message`.
const LEGACY_LINE = /^\s*(.*?)\((\d+):(\d+)\):\s*(.*)$/;

/**
 * The diagnostics in the output of `kqc` or `koloq`, their files resolved against
 * `baseDir` (a file named alone, as the former kqc did, is `primaryFile` when it has
 * that name).
 */
export function parseCompilerOutput(rawOutput: string, baseDir: string, primaryFile?: string): OutputDiagnostic[] {
  const out: OutputDiagnostic[] = [];
  const resolve = (file: string): string => {
    const f = file.trim();
    if (path.isAbsolute(f)) {
      return f;
    }
    if (primaryFile && path.basename(primaryFile) === path.basename(f) && !f.includes('/')) {
      return primaryFile;
    }
    return path.resolve(baseDir, f);
  };
  for (const line of rawOutput.split(/\r?\n/)) {
    // An event of `koloq --json` (spec koloq 6.10): only diagnostics
    // that name a file go to the Problems panel.
    if (line.startsWith('{')) {
      try {
        const e = JSON.parse(line);
        if (e.reason === 'diagnostic' && e.file) {
          const severity = e.severity === 'warning' ? 'warning' : e.severity === 'error' ? 'error' : 'information';
          out.push({ file: resolve(e.file), line: e.line - 1, column: e.column - 1, severity,
            code: e.code || undefined, message: e.message });
        }
        continue;
      } catch {
        // Not an event: read as a line below.
      }
    }
    const kqp = KQP_ERROR.exec(line);
    if (kqp) {
      const name = kqp[1] ?? kqp[2] ?? kqp[3];
      const entry = dependencyEntry(baseDir, name);
      if (entry) {
        out.push({ ...entry, severity: 'error', message: line.replace(/^(?:koloq: )?error:\s+/, '') });
        continue;
      }
    }
    let m = KOLOQ_LINE.exec(line);
    if (m) {
      out.push({ file: resolve(m[1]), line: +m[2] - 1, column: +m[3] - 1, severity: 'error', message: m[4].trim() });
      continue;
    }
    m = KQC_LINE.exec(line);
    if (m) {
      const severity = m[4] === 'warning' ? 'warning' : m[4] === 'error' ? 'error' : 'information';
      out.push({ file: resolve(m[1]), line: +m[2] - 1, column: +m[3] - 1, severity, code: m[5], message: m[6].trim() });
      continue;
    }
    m = LEGACY_LINE.exec(line);
    if (m) {
      const message = m[4].trim();
      const severity = /^warning/i.test(message) ? 'warning' : /^info/i.test(message) ? 'information' : 'error';
      out.push({ file: resolve(m[1]), line: +m[2] - 1, column: +m[3] - 1, severity, message });
    }
  }
  return out.map(d => ({ ...d, line: Math.max(0, d.line), column: Math.max(0, d.column) }));
}

/**
 * Puts the diagnostics of a build's output (`kqc`, `koloq`) in the Problems panel,
 * replacing those of the previous build.
 */
export function updateDiagnosticsFromCompilerOutput(
  rawOutput: string,
  baseDir: string,
  primaryFile?: string
): void {
  const collection = getCompilationDiagnosticCollection();
  collection.clear();

  const diagnosticsByFile = new Map<string, vscode.Diagnostic[]>();
  for (const d of parseCompilerOutput(rawOutput, baseDir, primaryFile)) {
    const severity = d.severity === 'error' ? vscode.DiagnosticSeverity.Error
      : d.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Information;
    const diag = new vscode.Diagnostic(new vscode.Range(d.line, d.column, d.line, d.column + 1), d.message, severity);
    // koloq's own: the manifest, the actor runtime's files (koloq 7.3 rule 2)
    diag.source = /(koloq\.toml|runtime\.toml|\.actor)$/.test(d.file) ? 'koloq' : 'kqc';
    if (d.code) {
      diag.code = d.code;
    }
    if (!diagnosticsByFile.has(d.file)) {
      diagnosticsByFile.set(d.file, []);
    }
    diagnosticsByFile.get(d.file)!.push(diag);
  }

  if (diagnosticsByFile.size > 0) {
    for (const [filePath, diags] of diagnosticsByFile) {
      collection.set(vscode.Uri.file(filePath), diags);
    }
  } else if (primaryFile && (rawOutput.includes('Compilation failure') || rawOutput.includes('Error:') || rawOutput.includes('error:'))) {
    // A failure that names no position (a command-line or configuration error).
    const fallbackDiag = new vscode.Diagnostic(
      new vscode.Range(0, 0, 0, 1),
      rawOutput.trim() || 'Compilation failed',
      vscode.DiagnosticSeverity.Error
    );
    fallbackDiag.source = 'kqc';
    collection.set(vscode.Uri.file(primaryFile), [fallbackDiag]);
  }
}

export function clearCompilerDiagnostics(): void {
  if (diagnosticCollection) {
    diagnosticCollection.clear();
  }
}
