// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { PackageFacts, referenceValues, relativeName } from '../../manifest/actorClasses';
import { readSchema } from '../../manifest/extschema';
import { waitFor } from './fixture';

/**
 * The values of `class`, `factory` and `expose.*` in `[[bus.actor]]`, completed from the
 * package's code as koloq-lsp gives it (`koloq/actorClasses`, D73), by the checks of the schema.
 * The test in koloq.toml needs a toolchain whose koloq-lsp answers the request (koloq T413).
 */

/** The answer of `koloq/actorClasses` for koloq's fixture `toolchain/tests/lsp/fixtures/actor_package`. */
const SHOP: PackageFacts = {
  package: 'shop', modules: ['shop', 'shop.store'],
  classes: [
    { name: 'shop.Cart', actor: true, interface: false, parents: ['root.Actor', 'shop.CartApi'], interfaces: ['shop.CartApi'], members: ['add', 'total'] },
    { name: 'shop.CartApi', actor: true, interface: true, parents: [], interfaces: ['shop.CartApi'], members: ['add', 'total'] },
    { name: 'shop.Plain', actor: false, interface: false, parents: [], interfaces: [], members: [] },
    { name: 'shop.store.Store', actor: true, interface: false, parents: ['root.Actor'], interfaces: [], members: [] },
  ],
  functions: [
    { name: 'shop.open', signature: 'fn (string) -> shop.Cart' },
    { name: 'shop.pooled', signature: 'fn () -> shop.Cart' },
    { name: 'shop.store.open_store', signature: 'fn (string) -> shop.store.Store' },
  ],
};

const SOURCES: Record<string, string> = {
  'src/cart.kq': [
    'module shop', '',
    'export actor interface CartApi {', '    fn add(item : string)', '    fn total() -> int32', '}', '',
    'export actor class Cart extends Actor implements CartApi {', '    var count : int32 = 0', '',
    '    fn add(item : string) var {', '        self.count = self.count + 1', '    }', '',
    '    fn total() -> int32 {', '        return self.count', '    }', '}', '',
    'export class Plain {', '    fn init() var {', '    }', '}', '',
    'export fn open(key : string) -> Cart {', '    return spawn<Cart>()', '}', '',
    'export fn pooled() -> Cart {', '    return spawn<Cart>()', '}', '',
  ].join('\n'),
  'src/store/store.kq': 'module shop.store\n\nexport actor class Store extends Actor {\n}\n',
};

const T399_STD = path.resolve(__dirname, '../../../test-fixtures/t399-std');

suite('class, factory and expose completed from the package\'s code', () => {
  const mesh = () => readSchema(fs.readFileSync(path.join(T399_STD, 'policy', 'mesh.schema.toml'), 'utf8'), 'mesh.schema.toml').schema!;
  const table = (p: string) => mesh().tables.find(t => t.file === 'manifest' && t.segments.join('.') === p)!;
  const values = (p: string, key: string, element: Record<string, string>) => referenceValues(SHOP, table(p).references, key, new Map(Object.entries(element)));

  test('the values each check of the schema takes from the facts', () => {
    assert.strictEqual(relativeName('shop.store.Store', 'shop'), 'store.Store');
    assert.strictEqual(relativeName('cart_api.CartApi', 'shop'), 'cart_api.CartApi');
    // class-in-package: the actor classes, relative to the package's module; no interface, no plain class
    assert.deepStrictEqual(values('bus.actor', 'class', {}), ['Cart', 'store.Store']);
    // function-of-package: the signature the kind asks, returning the element's class
    assert.deepStrictEqual(values('bus.actor', 'factory', { kind: 'on-demand', class: 'Cart' }), ['open']);
    assert.deepStrictEqual(values('bus.actor', 'factory', { kind: 'actor-pool', class: 'Cart' }), ['pooled']);
    assert.deepStrictEqual(values('bus.actor', 'factory', { kind: 'on-demand', class: 'store.Store' }), ['store.open_store']);
    assert.deepStrictEqual(values('bus.actor', 'factory', { kind: 'on-demand' }), ['open', 'store.open_store']);
    assert.deepStrictEqual(values('bus.actor', 'factory', { kind: 'single', class: 'Cart' }), []);
    // implemented-interface: the interfaces the element's class implements; with kind = "member", their members
    assert.deepStrictEqual(values('bus.actor.expose', 'jsonrpc', { class: 'Cart' }), ['shop.CartApi']);
    assert.deepStrictEqual(values('bus.actor.expose', 'bridge', { class: 'shop.Cart' }), ['shop.CartApi.add', 'shop.CartApi.total']);
    assert.deepStrictEqual(values('bus.actor.expose', 'jsonrpc', { class: 'store.Store' }), []);
    assert.deepStrictEqual(values('bus.actor.expose', 'jsonrpc', {}), []);
  });

  test('in koloq.toml, from the running koloq-lsp', async function () {
    this.timeout(180000);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-actors-')));
    process.env.KQ_TEST_SCHEMA_STD_LIB = T399_STD;
    try {
      for (const [file, text] of Object.entries(SOURCES)) {
        fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), text);
      }
      const manifest = [
        '[package]', 'name = "shop"', 'version = "0.1.0"', 'targets = ["kqd"]', '', '[mesh]', '',
        '[[bus.actor]]', 'name = "cart"', 'class = "Cart"', 'kind = "on-demand"', 'factory = ""', 'expose.jsonrpc = [""]', '',
        '[[bus.actor]]', 'name = "pool"', 'class = "Cart"', 'kind = "actor-pool"', 'factory = ""', '',
      ].join('\n');
      fs.writeFileSync(path.join(dir, 'koloq.toml'), manifest);
      const document = await vscode.workspace.openTextDocument(path.join(dir, 'koloq.toml'));
      // the editor's own words and the manifest's snippets left out
      const items = async (line: number, character: number) =>
        ((await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, new vscode.Position(line, character)))?.items ?? [])
          .filter(i => i.kind !== vscode.CompletionItemKind.Text && i.kind !== vscode.CompletionItemKind.Snippet);
      const labels = async (line: number, character: number) => (await items(line, character)).map(i => typeof i.label === 'string' ? i.label : i.label.label);
      // inside the quotes of class = "Cart": the actor classes of the package, once koloq-lsp has analysed it
      assert.deepStrictEqual(await waitFor(() => labels(9, 'class = "'.length), l => l.length > 0, 'the classes from koloq-lsp', 120000), ['Cart', 'store.Store']);
      assert.deepStrictEqual(await labels(11, 'factory = "'.length), ['open']);
      assert.deepStrictEqual(await labels(12, 'expose.jsonrpc = ["'.length), ['shop.CartApi']);
      assert.deepStrictEqual(await labels(18, 'factory = "'.length), ['pooled']);
      // after `=`, outside a string: the value quoted, an array's in brackets
      assert.deepStrictEqual((await items(12, 'expose.jsonrpc = '.length)).map(i => i.insertText), ['["shop.CartApi"]']);
    } finally {
      delete process.env.KQ_TEST_SCHEMA_STD_LIB;
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
