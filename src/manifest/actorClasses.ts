// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { languageClient } from '../lsp/client';
import { Reference } from './extschema';
import { schemaTable } from './extschemaEditor';

/**
 * The values of a described table's key taken from the package's code (koloq-lsp's
 * `koloq/actorClasses`, koloq-lsp 1.4), by the check the schema gives the key: `class-in-package`
 * the actor classes, `function-of-package` the functions whose signature suits the element's
 * `kind`, `implemented-interface` the interfaces the element's class implements. A class and a
 * function are offered relative to the package's module, as the manifest writes them.
 */

/** A class or an interface of the package, as `koloq/actorClasses` gives it. */
export interface ClassFacts {
  name: string;
  actor: boolean;
  interface: boolean;
  parents: string[];
  interfaces: string[];
  members: string[];
}

/** The answer of `koloq/actorClasses`. */
export interface PackageFacts {
  package: string;
  modules: string[];
  classes: ClassFacts[];
  functions: { name: string; signature: string }[];
}

/** The keys of the element of an array table being written: `kind`, `class`… as strings. */
export type Element = Map<string, string>;

/** The package's facts from the running koloq-lsp; undefined without it, outside a package, or from a server that does not know the request. */
export async function packageFacts(uri: vscode.Uri): Promise<PackageFacts | undefined> {
  const client = languageClient();
  if (!client) {
    return undefined;
  }
  try {
    return (await client.sendRequest<PackageFacts | null>('koloq/actorClasses', { uri: uri.toString() })) ?? undefined;
  } catch {
    return undefined;
  }
}

/** `name` relative to the package's module: `shop.store.Store` is `store.Store` in the package `shop`. */
export function relativeName(name: string, pkg: string): string {
  return name.startsWith(`${pkg}.`) ? name.slice(pkg.length + 1) : name;
}

/** The class `written` names, relative to the package's module or in full; undefined when it is none of its classes. */
function classNamed(facts: PackageFacts, written: string | undefined): ClassFacts | undefined {
  return written === undefined ? undefined
    : facts.classes.find(c => c.name === `${facts.package}.${written}`) ?? facts.classes.find(c => c.name === written);
}

/**
 * Whether the conditions of a reference hold on the element: a condition on one of its keys
 * (`kind`, `../kind`) is judged, one on the manifest is left to the checks and holds here.
 */
function holds(ref: Reference, element: Element): boolean {
  return ref.conditions.every(c => {
    if (c.manifest) {
      return true;
    }
    const v = element.get(c.key.replace(/^(\.\.\/)+/, ''));
    if (c.absent) {
      return v === undefined;
    }
    return v !== undefined && !(c.is && !c.is.includes(v)) && !(c.isNot && c.isNot.includes(v));
  });
}

/** The values the references of a table offer for `key`, in the element `element`. */
export function referenceValues(facts: PackageFacts, references: Reference[], key: string, element: Element): string[] {
  const out: string[] = [];
  const add = (v: string) => {
    if (!out.includes(v)) {
      out.push(v);
    }
  };
  for (const ref of references.filter(r => r.key === key && holds(r, element))) {
    if (ref.check === 'class-in-package') {
      facts.classes.filter(c => !c.interface && (ref.kind !== 'actor' || c.actor)).forEach(c => add(relativeName(c.name, facts.package)));
    } else if (ref.check === 'function-of-package' && ref.signature) {
      const cls = classNamed(facts, element.get('class'));
      // the element's class when it names one, else any actor class of the package
      const returned = cls ? [cls.name] : facts.classes.filter(c => c.actor && !c.interface).map(c => c.name);
      const wanted = returned.map(r => ref.signature.replace('<class>', r));
      facts.functions.filter(f => wanted.includes(f.signature)).forEach(f => add(relativeName(f.name, facts.package)));
    } else if (ref.check === 'implemented-interface') {
      const cls = classNamed(facts, element.get(ref.of.replace(/^(\.\.\/)+/, '') || 'class'));
      for (const iface of cls?.interfaces ?? []) {
        if (ref.kind === 'member') {
          (facts.classes.find(c => c.name === iface)?.members ?? []).forEach(m => add(`${iface}.${m}`));
        } else {
          add(iface);
        }
      }
    }
  }
  return out;
}

/** The checks whose values come from the package's code, and how their items show. */
const CHECK_ITEMS: Record<string, vscode.CompletionItemKind> = {
  'class-in-package': vscode.CompletionItemKind.Class,
  'function-of-package': vscode.CompletionItemKind.Function,
  'implemented-interface': vscode.CompletionItemKind.Interface,
};

/** The string keys of the element of the array table at `line`: from its header to the next one. */
export function elementAt(document: vscode.TextDocument, line: number): Element {
  const isHeader = (l: number) => /^\s*\[/.test(document.lineAt(l).text);
  let start = line;
  while (start > 0 && !isHeader(start)) {
    start--;
  }
  const element: Element = new Map();
  for (let l = start + 1; l < document.lineCount && !isHeader(l); l++) {
    const m = /^\s*([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"/.exec(document.lineAt(l).text);
    if (m && !element.has(m[1])) {
      element.set(m[1], m[2]);
    }
  }
  return element;
}

/**
 * After `key = ` in a table a configuration schema describes (`[[bus.actor]]`, `expose.jsonrpc`
 * written as a dotted key): the values its reference takes from the package's code; undefined
 * when the key has no such reference, so that the other completions answer.
 */
export async function describedValueItems(document: vscode.TextDocument, position: vscode.Position, sectionPath: string[],
  prefix: string): Promise<vscode.CompletionItem[] | undefined> {
  const m = /^\s*([A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(prefix);
  if (!m || sectionPath.length === 0) {
    return undefined;
  }
  const parts = m[1].split('.');
  const key = parts[parts.length - 1];
  const found = schemaTable('manifest', document, [...sectionPath, ...parts.slice(0, -1)]);
  const references = found?.table.references.filter(r => r.key === key && r.check in CHECK_ITEMS) ?? [];
  if (references.length === 0) {
    return undefined;
  }
  const facts = await packageFacts(document.uri);
  if (!facts) {
    return [];
  }
  const typed = m[2];
  const inString = (typed.match(/"/g)?.length ?? 0) % 2 === 1;
  const word = inString ? typed.slice(typed.lastIndexOf('"') + 1) : '';
  const range = new vscode.Range(position.line, position.character - word.length, position.line, position.character);
  const array = found!.table.keys.find(k => k.name === key)?.types.includes('array') ?? false;
  const kind = references[0].kind === 'member' ? vscode.CompletionItemKind.Method : CHECK_ITEMS[references[0].check];
  return referenceValues(facts, references, key, elementAt(document, position.line)).map((v, i) => {
    const item = new vscode.CompletionItem(v, kind);
    item.insertText = inString ? v : array && !typed.includes('[') ? `["${v}"]` : `"${v}"`;
    item.filterText = inString ? v : `"${v}"`;
    item.range = range;
    item.sortText = String(i).padStart(4, '0');
    item.detail = `${references[0].check} · ${facts.package}`;
    return item;
  });
}
