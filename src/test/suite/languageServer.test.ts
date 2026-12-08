// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { expandHome } from '../../build/resolver';
import { mainUri, positionOf, waitFor } from './fixture';

/**
 * The language services of koloq-lsp, through VS Code's own commands — what the editor
 * asks when a user hovers, jumps to a definition, completes...
 */
suite('koloq-lsp in VS Code', () => {
  let document: vscode.TextDocument;

  suiteSetup(async () => {
    document = await vscode.workspace.openTextDocument(mainUri);
    await vscode.window.showTextDocument(document);
    // The server is ready once it answers a hover (its first analysis can take seconds).
    await waitFor(
      () => vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', mainUri,
        positionOf(document, 'greet("Koloq")', 1)),
      hovers => !!hovers && hovers.length > 0,
      'the first hover');
  });

  test('a path setting may start with ~', () => {
    assert.strictEqual(expandHome('~/Dev/bin'), path.join(os.homedir(), 'Dev', 'bin'));
    assert.strictEqual(expandHome('~'), os.homedir());
    assert.strictEqual(expandHome('/opt/~/bin'), '/opt/~/bin');
    assert.strictEqual(expandHome(''), '');
  });

  test('a failed start does not block the next one', async function () {
    this.timeout(120000);
    const config = vscode.workspace.getConfiguration('koloq');
    const window = vscode.window as any;
    const saved = window.showErrorMessage;
    let told = '';
    window.showErrorMessage = async (message: string) => { told += message; return undefined; };
    try {
      await config.update('languageServer.nativePath', '/nonexistent/koloq-lsp', vscode.ConfigurationTarget.Global);
      await waitFor(async () => told, text => text.includes('Failed to start'), 'the failed start');
      await config.update('languageServer.nativePath', undefined, vscode.ConfigurationTarget.Global);
      await waitFor(
        () => vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', mainUri,
          positionOf(document, 'greet("Koloq")', 1)),
        hovers => !!hovers && hovers.length > 0,
        'a hover from the restarted server');
    } finally {
      window.showErrorMessage = saved;
      await config.update('languageServer.nativePath', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('a path typed by hand: the server starts once, on the last value', async function () {
    this.timeout(120000);
    const config = vscode.workspace.getConfiguration('koloq');
    const window = vscode.window as any;
    const saved = window.showErrorMessage;
    let told = '';
    window.showErrorMessage = async (message: string) => { told += message; return undefined; };
    try {
      for (const partial of ['/', '/nonexistent', '/nonexistent/koloq-lsp']) {
        await config.update('languageServer.nativePath', partial, vscode.ConfigurationTarget.Global);
      }
      await config.update('languageServer.nativePath', undefined, vscode.ConfigurationTarget.Global);
      await new Promise(resolve => setTimeout(resolve, 1000));
      await waitFor(
        () => vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', mainUri,
          positionOf(document, 'greet("Koloq")', 1)),
        hovers => !!hovers && hovers.length > 0,
        'a hover from the restarted server');
      assert.strictEqual(told, '');
    } finally {
      window.showErrorMessage = saved;
    }
  });

  test('a .kq file is in the koloq language', () => {
    assert.strictEqual(document.languageId, 'koloq');
  });

  test('hover shows the doc-comment of the called function', async () => {
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider',
      mainUri, positionOf(document, 'greet("Koloq")', 1));
    const text = hovers.flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value)).join('\n');
    assert.match(text, /Builds a greeting/);
    assert.match(text, /name/);
  });

  test('go to definition reaches the declaration', async () => {
    const locations = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
      'vscode.executeDefinitionProvider', mainUri, positionOf(document, 'greet("Koloq")', 1));
    assert.ok(locations.length > 0, 'no definition');
    const first = locations[0];
    const range = 'targetRange' in first ? first.targetRange : first.range;
    assert.strictEqual(range.start.line, positionOf(document, 'fn greet').line);
  });

  test('find references lists the declaration and the call', async () => {
    const refs = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider',
      mainUri, positionOf(document, 'fn greet', 4));
    const lines = refs.map(r => r.range.start.line).sort((a, b) => a - b);
    assert.deepStrictEqual(lines, [positionOf(document, 'fn greet').line, positionOf(document, 'greet("Koloq")').line]);
  });

  test('document symbols give the outline', async () => {
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
      'vscode.executeDocumentSymbolProvider', mainUri);
    const names = symbols.map(s => s.name);
    assert.ok(names.includes('greet'), `symbols: ${names}`);
    assert.ok(names.includes('main'), `symbols: ${names}`);
  });

  test('completion offers the names in scope and the keywords', async () => {
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
      mainUri, positionOf(document, 'io.println(message)'));
    const labels = list.items.map(i => typeof i.label === 'string' ? i.label : i.label.label);
    assert.ok(labels.includes('greet'), 'greet not offered');
    assert.ok(labels.includes('message'), 'message not offered');
    assert.ok(labels.includes('var'), 'var not offered');
  });

  test('completion after a module offers its functions', async () => {
    const editor = await vscode.window.showTextDocument(document);
    const at = positionOf(document, '    io.println(message)');
    await editor.edit(e => e.insert(at, '    io.\n'));
    try {
      const list = await waitFor(
        () => vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
          mainUri, at.translate(0, 7), '.'),
        l => l.items.some(i => (typeof i.label === 'string' ? i.label : i.label.label) === 'println'),
        'io members');
      assert.ok(list.items.length > 0);
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('a dot ends a word: completion after it is not filtered away', async () => {
    // VS Code filters the completion items by the word before the cursor, and the same
    // word is what a double-click, Ctrl+D and the whole-word search take: after `x.`
    // and `io.` it must be empty, and `shop.sell` two words; a number keeps its point.
    const editor = await vscode.window.showTextDocument(document);
    const at = positionOf(document, '    io.println(message)');
    await editor.edit(e => e.insert(at, '    var x : string = "a"\n    x.\n    io.\n    shop.sell(3.14)\n'));
    try {
      const word = (line: number, character: number) => {
        const range = document.getWordRangeAtPosition(new vscode.Position(line, character));
        return range ? document.getText(range) : undefined;
      };
      assert.strictEqual(word(at.line + 1, 6), undefined, 'a word after `x.`');
      assert.strictEqual(word(at.line + 2, 7), undefined, 'a word after `io.`');
      assert.strictEqual(word(at.line + 3, 5), 'shop');
      assert.strictEqual(word(at.line + 3, 10), 'sell');
      assert.strictEqual(word(at.line + 3, 15), '3.14');
      for (const [line, character, what] of [[at.line + 1, 6, 'x'], [at.line + 2, 7, 'io']] as const) {
        const list = await waitFor(
          () => vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
            mainUri, new vscode.Position(line, character), '.'),
          l => l.items.length > 0, `the members of ${what}`);
        assert.ok(list.items.length > 0);
      }
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
  });

  test('signature help shows the parameters of the call', async () => {
    const help = await vscode.commands.executeCommand<vscode.SignatureHelp>('vscode.executeSignatureHelpProvider',
      mainUri, positionOf(document, 'greet("Koloq")', 6), '(');
    assert.ok(help && help.signatures.length > 0, 'no signature');
    assert.match(help.signatures[0].label, /greet\(name : string\)/);
  });

  test('rename produces edits for every occurrence', async () => {
    const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider',
      mainUri, positionOf(document, 'var message', 4), 'text');
    // `message` is declared once and used once.
    const edits = edit.get(mainUri);
    assert.deepStrictEqual(edits.map(e => e.range.start.line),
      [positionOf(document, 'var message').line, positionOf(document, 'io.println(message)').line]);
    assert.ok(edits.every(e => e.newText === 'text'));
  });

  test('an import alias: its definition, references, hover, rename, completion and errors', async function () {
    this.timeout(180000);
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-alias-')));
    const uri = vscode.Uri.file(path.join(dir, 'alias.kq'));
    fs.writeFileSync(uri.fsPath, ['program alias', '', 'import io as out', 'import encoding.json as json', '',
      'fn main() {', '    out.println("a")', '    var v : json.JsonValue = json.parse("1")', '    out.println("b")', '}', ''].join('\n'));
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      await vscode.window.showTextDocument(doc);
      const alias = positionOf(doc, 'as out', 4);
      const use = positionOf(doc, 'out.println("b")', 1);
      // The server is ready once it answers on the alias.
      const hovers = await waitFor(
        () => vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', uri, use),
        h => !!h && h.length > 0, 'a hover on the alias');
      const text = hovers.flatMap(h => h.contents.map(c => typeof c === 'string' ? c : c.value)).join('\n');
      assert.match(text, /imported as `out`/);
      assert.match(text, /\*\*io\*\*/);

      const definitions = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>(
        'vscode.executeDefinitionProvider', uri, use);
      const target = 'targetRange' in definitions[0] ? definitions[0].targetRange : definitions[0].range;
      assert.ok(target.start.isEqual(positionOf(doc, 'as out', 3)), JSON.stringify(target));

      const refs = await vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', uri, alias);
      assert.deepStrictEqual(refs.map(r => r.range.start.line).sort((x, y) => x - y), [2, 6, 8]);

      const edit = await vscode.commands.executeCommand<vscode.WorkspaceEdit>('vscode.executeDocumentRenameProvider',
        uri, positionOf(doc, 'json.parse', 1), 'js');
      const edits = edit.get(uri);
      assert.deepStrictEqual(edits.map(e => `${e.range.start.line}:${e.range.start.character}`), ['3:24', '7:12', '7:29']);
      assert.ok(edits.every(e => e.newText === 'js'));

      // Completion offers `as` after an import's path.
      const editor = await vscode.window.showTextDocument(doc);
      const end = positionOf(doc, 'import encoding.json as json').translate(1, 0);
      await editor.edit(e => e.insert(end, 'import log \n'));
      const keywords = (l: vscode.CompletionList) => l.items.filter(i => i.kind === vscode.CompletionItemKind.Keyword)
        .map(i => typeof i.label === 'string' ? i.label : i.label.label);
      const list = await waitFor(
        () => vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
          uri, end.translate(0, 11)),
        // The answer for the text as edited (without --sync, the first may be the previous one's):
        // koloq-lsp's keywords, VS Code adding the snippets.
        l => keywords(l).length === 1, 'the completion after an import');
      assert.deepStrictEqual(keywords(list), ['as']);
      await vscode.commands.executeCommand('workbench.action.files.revert');

      // The module named by its own name: KQC-E316, from kqc.
      await editor.edit(e => e.insert(positionOf(doc, '    out.println("b")'), '    io.println("c")\n'));
      const diagnostics = await waitFor(() => vscode.languages.getDiagnostics(uri),
        d => d.some(x => String(typeof x.code === 'object' ? x.code.value : x.code) === 'KQC-E316'), 'KQC-E316');
      assert.ok(diagnostics.every(d => d.source === 'kqc'));
      await vscode.commands.executeCommand('workbench.action.files.revert');
    } finally {
      await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test('an error in the text is published as a diagnostic, and goes away', async () => {
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit(e => e.insert(positionOf(document, '    io.println(message)'), '    var broken : int32 = "x"\n'));
    try {
      const diagnostics = await waitFor(() => vscode.languages.getDiagnostics(mainUri),
        d => d.some(x => x.severity === vscode.DiagnosticSeverity.Error), 'an error diagnostic');
      assert.ok(diagnostics.some(d => d.source === 'kqc'), JSON.stringify(diagnostics));
    } finally {
      await vscode.commands.executeCommand('workbench.action.files.revert');
    }
    await waitFor(() => vscode.languages.getDiagnostics(mainUri),
      d => !d.some(x => x.severity === vscode.DiagnosticSeverity.Error), 'the error to go away');
  });
});
