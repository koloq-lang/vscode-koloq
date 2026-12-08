// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { CONFIG_LANGUAGE, validateConfig } from '../../manifest/config';
import { waitFor } from './fixture';

/**
 * `~/.koloq/config.toml` (koloq 7.4, kqapp 5.3): checked as koloq reads it, with its
 * language, completion of its tables and keys, `ssh` and `http` of an index included, and hover.
 */
suite('config.toml', () => {
  const messages = (text: string) => validateConfig(text).map(p => p.message);

  test('the checks koloq makes', () => {
    assert.deepStrictEqual(messages([
      'format = 1',
      '[index.acme]',
      'url = "https://git.acme.com/koloq-index.git"',
      'http = "https://koloq-index.acme.com/"',
      'require-signature = true',
      'signers = ["ed25519:3f9c"]',
      '[index.build]',
      'ssh = "ssh://deploy@dist.acme.com/srv/koloq-index/"',
      '[index.offline]',
      'http = "/mnt/index"',
      '[auth."ghcr.io"]',
      'username = "me"',
      'token-env = "GHCR_TOKEN"',
      '[oci]',
      'docker-config = false',
      '[policy]',
      'files = ["~/.koloq/acme.policy.toml", "team.policy.toml"]',
    ].join('\n') + '\n'), []);
    assert.deepStrictEqual(messages('[policy]\nfile = ["a.policy.toml"]\nfiles = ["a.toml", "b.policy.toml", "b.policy.toml"]\n'), [
      "unknown key 'file' in [policy] (files)",
      "[policy].files: 'a.toml' must name a .policy.toml file",
      "[policy].files: 'b.policy.toml' is given twice",
    ]);
    assert.deepStrictEqual(messages('[policy]\nfiles = "a.policy.toml"\n'), ['[policy].files must be a list of non-empty paths']);
    assert.deepStrictEqual(messages('[index.build]\nssh = "ssh://h/srv/index"\n'),
      ["[index.build].ssh must be an ssh:// URL ending with / (the directory of the index's files)"]);
    assert.deepStrictEqual(messages('[index.build]\nssh = "sftp://h/srv/index/"\n'),
      ["[index.build].ssh must be an ssh:// URL ending with / (the directory of the index's files)"]);
    assert.deepStrictEqual(messages('[index.acme]\nhttp = "https://a.com/x"\n'),
      ["[index.acme].http must end with / (the base of the index's files)"]);
    assert.deepStrictEqual(messages('[index.acme]\nhttp = "https://a.com/"\nssh = "ssh://h/i/"\n'),
      ["[index.acme]: http and ssh: give the index's files one way"]);
    assert.deepStrictEqual(messages('[index.acme]\nsigners = ["ed25519:ab"]\n'),
      ['[index.acme]: signers without require-signature = true']);
    assert.deepStrictEqual(messages('[index.acme]\nrequire-signature = true\n'),
      ['[index.acme]: require-signature = true needs its signers']);
    assert.deepStrictEqual(messages('[index.acme]\nmirror = "x"\n'),
      ["[index.acme]: unknown key 'mirror' (expected url, http, ssh, require-signature, signers)"]);
    assert.deepStrictEqual(messages('[auth."a.com"]\ntoken = "abc"\ntoken-env = "T"\n'),
      ['[auth."a.com"].token: a token is never written here: give token-env or token-command (spec 5.8)']);
    assert.deepStrictEqual(messages('[auth."a.com"]\ntoken-env = "T"\nnetrc = true\n'),
      ['[auth."a.com"] needs exactly one of token-env, token-command, netrc = true']);
    assert.deepStrictEqual(messages('format = 2\n[registry]\n'), [
      'format = 1 expected',
      "unknown table or key 'registry' (expected format, [index.<name>], [auth.\"<host>\"], [policy], [oci])",
    ]);
  });

  test('its language, completion and hover', async () => {
    const home = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-config-'))), '.koloq');
    fs.mkdirSync(home);
    const file = path.join(home, 'config.toml');
    fs.writeFileSync(file, 'format = 1\n\n[index.build]\nurl = "https://git.acme.com/index.git"\n\n\n[auth."a.com"]\n\n');
    const document = await vscode.workspace.openTextDocument(file);
    assert.strictEqual(document.languageId, CONFIG_LANGUAGE);
    const labels = async (line: number, character: number) => {
      const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider',
        document.uri, new vscode.Position(line, character));
      return list.items.map(i => typeof i.label === 'string' ? i.label : i.label.label);
    };
    // the extension activates on the language: its completion is there once it offers a key
    const index = await waitFor(() => labels(4, 0), l => l.includes('ssh'), 'the config.toml completion', 30000);
    assert.ok(['ssh', 'http', 'signers', 'require-signature'].every(k => index.includes(k)) && !index.includes('url')
      && !index.includes('token-env'), index.join());
    const auth = await labels(7, 0);
    assert.ok(auth.includes('token-env') && auth.includes('username') && !auth.includes('ssh'), auth.join());
    const top = await labels(1, 0);
    assert.ok(top.includes('[index.<name>]') && top.includes('[auth."<host>"]') && !top.includes('format'), top.join());
    const hovers = await vscode.commands.executeCommand<vscode.Hover[]>('vscode.executeHoverProvider', document.uri, new vscode.Position(3, 1));
    const text = hovers.map(h => h.contents.map(c => (c as vscode.MarkdownString).value).join()).join();
    assert.match(text, /The index's git URL/);
  });
});
