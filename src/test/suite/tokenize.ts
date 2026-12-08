// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

/**
 * The extension's TextMate grammars run by the engine VS Code itself uses (vscode-textmate
 * and vscode-oniguruma, taken from the running VS Code: no dependency of the extension), so a
 * test sees the scopes the editor shows, rules that span several words included.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
const root = path.resolve(__dirname, '../../..');
const grammarFiles: Record<string, string> = {
  'source.koloq': 'koloq.tmLanguage.json',
  'source.nxa': 'nxa.tmLanguage.json',
  'source.kqdis': 'kqdis.tmLanguage.json',
};

/** A module of VS Code's own, from its packed or unpacked node_modules. */
function vscodeModule(name: string): any {
  for (const dir of ['node_modules.asar', 'node_modules', 'node_modules.asar.unpacked']) {
    const where = path.join(vscode.env.appRoot, dir, name);
    try {
      return require(where);
    } catch {
      // the next place
    }
  }
  throw new Error(`${name} not found under ${vscode.env.appRoot}`);
}

let registry: Promise<any> | undefined;

function getRegistry(): Promise<any> {
  if (!registry) {
    registry = (async () => {
      const textmate = vscodeModule('vscode-textmate');
      const oniguruma = vscodeModule('vscode-oniguruma');
      const wasmDirs = ['node_modules.asar.unpacked', 'node_modules', 'node_modules.asar'];
      const wasm = wasmDirs.map(d => path.join(vscode.env.appRoot, d, 'vscode-oniguruma', 'release', 'onig.wasm')).find(f => fs.existsSync(f));
      if (!wasm) {
        throw new Error('onig.wasm not found');
      }
      const bytes = fs.readFileSync(wasm);
      await oniguruma.loadWASM(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      return new textmate.Registry({
        onigLib: Promise.resolve({
          createOnigScanner: (patterns: string[]) => new oniguruma.OnigScanner(patterns),
          createOnigString: (s: string) => new oniguruma.OnigString(s),
        }),
        loadGrammar: async (scopeName: string) => {
          const file = grammarFiles[scopeName];
          if (!file) {
            return null;
          }
          const text = fs.readFileSync(path.join(root, 'syntaxes', file), 'utf8');
          return textmate.parseRawGrammar(text, file);
        },
      });
    })();
  }
  return registry;
}

/** One token: its text and its scopes, the innermost last. */
export interface Token {
  text: string;
  scopes: string[];
}

/** The tokens of `text` (one or several lines) under the grammar `scopeName`. */
export async function tokenize(scopeName: string, text: string): Promise<Token[][]> {
  const textmate = vscodeModule('vscode-textmate');
  const grammar = await (await getRegistry()).loadGrammar(scopeName);
  let stack = textmate.INITIAL;
  const out: Token[][] = [];
  for (const line of text.split('\n')) {
    const result = grammar.tokenizeLine(line, stack);
    out.push(result.tokens.map((t: { startIndex: number; endIndex: number; scopes: string[] }) =>
      ({ text: line.slice(t.startIndex, t.endIndex), scopes: t.scopes })));
    stack = result.ruleStack;
  }
  return out;
}

/**
 * `word:scope` for each token of `text` that is not blank, with its innermost scope, the
 * grammar's own scope (`source.koloq`) left out: what a word is shown as.
 */
export async function scopesOf(scopeName: string, text: string): Promise<string[]> {
  const lines = await tokenize(scopeName, text);
  return lines.flat().filter(t => t.text.trim().length > 0)
    .map(t => `${t.text.trim()}:${t.scopes.length > 1 ? t.scopes[t.scopes.length - 1] : '-'}`);
}

/** The innermost scope of the first token whose text is `word`, in `text`. */
export async function scopeOfWord(scopeName: string, text: string, word: string, nth = 0): Promise<string> {
  const found = (await tokenize(scopeName, text)).flat().filter(t => t.text.trim() === word);
  if (found.length <= nth) {
    return '<absent>';
  }
  const t = found[nth];
  return t.scopes.length > 1 ? t.scopes[t.scopes.length - 1] : '-';
}
