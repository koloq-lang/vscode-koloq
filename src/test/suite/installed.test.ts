// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runKqapp, runKoloq } from '../../build/resolver';
import { runtimeOnly } from '../../build/toolchainCheck';
import { launchOfKqp } from '../../debug/debugConfigurationProvider';
import { validateManifest } from '../../manifest/validate';
import {
  Installed, InstalledProvider, declaredVars, floats, installRoot, launcherOf, missingVars, originOptions, parseInstalled,
  sshDesignationProblem,
} from '../../packages/installed';
import { describeKqp, packedArchive } from '../../packages/kqp';
import { toolchainNames } from '../../build/cliNames';

/** Running and installing built packages (spec koloq 2.15, 2.16, 6.12.2, 6.28 to 6.30, 9.12). */
suite('Running and installing built packages', () => {
  let root = '';

  suiteSetup(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'kq-installed-')));
  });

  suiteTeardown(() => {
    delete process.env.KOLOQ_INSTALL_ROOT;
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('the [[env]] of a kqp.toml, and the variables koloq says are missing', () => {
    const toml = 'format = 1\n\n[package]\nname = "app"\n\n[[env]]\nname = "TOKEN"\npackage = "app"\ndescription = "The \\"token\\""\n'
      + 'required = true\nsecret = true\n\n[[env]]\nname = "LEVEL"\npackage = "log"\ndescription = "How much"\ndefault = "info"\n\n[[file]]\npath = "x"\n';
    assert.deepStrictEqual(declaredVars(toml), [
      { name: 'TOKEN', package: 'app', description: 'The "token"', required: true, secret: true, default: undefined },
      { name: 'LEVEL', package: 'log', description: 'How much', required: false, secret: false, default: 'info' },
    ]);
    const stderr = 'error: app 0.2.0: needs TOKEN (app: The service\'s token): set it, or --env TOKEN=…\n'
      + 'error: app 0.2.0: needs DB_URL (store: The database, as a URL): set it, or --env DB_URL=…\n';
    assert.deepStrictEqual(missingVars(stderr).map(m => m.name), ['TOKEN', 'DB_URL']);
    assert.strictEqual(missingVars(stderr)[1].description, 'The database, as a URL (store)');
  });

  test('over SSH: an archive or a delivery folder, and what installing it again needs (kqapp 2.1)', () => {
    assert.strictEqual(sshDesignationProblem('ssh://build-01/srv/dist/zlog-1.4.0.kqp'), undefined);
    assert.strictEqual(sshDesignationProblem('ssh://deploy@build-01:2222/srv/dist/'), undefined);
    assert.strictEqual(sshDesignationProblem('ssh://h/~/dist/'), undefined);
    assert.strictEqual(sshDesignationProblem('ssh://h/srv/dist/zlog'), 'a .kqp file, or a folder ending with /');
    assert.strictEqual(sshDesignationProblem('ssh://h/srv/a.kqp#sha256'), 'no # fragment over SSH');
    assert.strictEqual(sshDesignationProblem('https://h/a.kqp'), 'ssh://[<user>@]<host>[:<port>]/<path>');
    const signer = `ed25519:${'ab'.repeat(32)}`;
    const app = (origin: string, more: Partial<Installed> = {}): Installed => ({
      name: 'zlog', version: '1.4.0', sha256: '', signer, programs: ['zlog'], origin, index: '', abi: '', dir: '',
      available: '', abi_ok: true, ...more,
    });
    assert.deepStrictEqual(originOptions(app('ssh://h/srv/dist/')), ['--signer', signer, '--package', 'zlog']);
    assert.deepStrictEqual(originOptions(app('github:acme/zlog')), ['--signer', signer]);
    assert.deepStrictEqual(originOptions(app('ssh://h/srv/dist/zlog-1.4.0.kqp')), []);
    assert.deepStrictEqual(originOptions(app('zlog', { index: 'acme' })), ['--index', 'acme']);
    assert.ok(floats(app('ssh://h/srv/dist/')) && floats(app('github:acme/zlog')) && floats(app('zlog', { index: 'acme' })));
    assert.ok(!floats(app('ssh://h/srv/dist/zlog-1.4.0.kqp')) && !floats(app('/tmp/zlog-1.4.0.kqp')));
  });

  test('install --list --json, its root and its launchers', () => {
    const list = parseInstalled('[{"name":"zlog","version":"1.4.0","sha256":"ab","signer":"","programs":["zlogcat"],"origin":"zlog@1.4",'
      + '"index":"https://h/i.git","abi":"koloq-1.0.0-beta.1","dir":"/r/installs/zlog/1.4.0-abcd","available":"1.4.3","abi_ok":true}]');
    assert.strictEqual(list.length, 1);
    assert.strictEqual(installRoot(list[0]), '/r');
    assert.strictEqual(launcherOf(list[0], 'zlogcat'), path.join('/r', 'bin', process.platform === 'win32' ? 'zlogcat.cmd' : 'zlogcat'));
    assert.deepStrictEqual(parseInstalled('not json'), []);
  });

  test('a built package debugged: secrets inherited, removed variables emptied', () => {
    const launch = launchOfKqp({
      schema_version: 1, vm: 'kqvm', vm_args: ['-l', 'bin'], program: 'bin/app.kqx', args: [], cwd: '/', env: { TOKEN: '<secret>', LEVEL: 'info' },
      env_remove: ['KOLOQ_RESOURCE_PATH'],
    });
    assert.deepStrictEqual(launch.env, { LEVEL: 'info', KOLOQ_RESOURCE_PATH: '' });
  });

  test('the runtime alone: kqapp and kqvm, no kqc', () => {
    const bin = path.join(root, 'runtime-bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'kqapp'), '');
    fs.writeFileSync(path.join(bin, 'kqvm'), '');
    assert.strictEqual(runtimeOnly(bin), true);
    fs.writeFileSync(path.join(bin, 'kqc'), '');
    assert.strictEqual(runtimeOnly(bin), false);
    assert.strictEqual(runtimeOnly(undefined), false);
  });

  test('[env.<NAME>], [indexes] and index in koloq.toml are checked as koloq checks them', () => {
    const messages = (toml: string) => validateManifest(toml).map(p => p.message);
    const head = '[package]\nname = "app"\nversion = "0.1.0"\n\n';
    assert.deepStrictEqual(messages(head + '[env.TOKEN]\ndescription = "x"\nrequired = true\nsecret = true\n'), []);
    assert.ok(messages(head + '[env.port]\ndescription = "x"\n').some(m => m.includes('is not a portable variable name')));
    assert.ok(messages(head + '[env.KOLOQ_HOME]\ndescription = "x"\n').some(m => m.includes("KOLOQ_ variables are the toolchain's")));
    assert.ok(messages(head + '[env.PORT]\ntype = "int"\n').some(m => m.includes('needs a description')));
    assert.ok(messages(head + '[env.PORT]\ndescription = "x"\nrequired = true\ndefault = "1"\n').some(m => m.includes('a default is not given to a required or secret variable')));
    assert.ok(messages(head + '[env.PORT]\ndescription = "x"\ntype = "int"\ndefault = "eighty"\n').some(m => m.includes("default 'eighty' is not an int")));
    assert.ok(messages(head + '[env.PORT]\ndescription = "x"\nlevel = 1\n').some(m => m.includes("unknown key 'level'")));
    assert.deepStrictEqual(messages(head + '[indexes]\nacme = "https://h/i.git"\n\n[dependencies]\nauth = { version = "1.0", index = "acme" }\n'), []);
    assert.ok(messages(head + '[indexes]\nkoloq = "https://h/i.git"\n').some(m => m.includes("'koloq' is the default index's name")));
    assert.ok(messages(head + '[dependencies]\nauth = { path = "../auth", index = "acme" }\n').some(m => m.includes("'index' is only valid with a version")));
  });

  test('a program packed with its variables and C libraries, shown, installed and listed', async function () {
    this.timeout(300000);
    const dir = path.join(root, 'app');
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'koloq.toml'), '[package]\nname = "app"\nversion = "0.2.0"\ntargets = ["kqx"]\n\n[native]\nm = {}\n\n'
      + '[env.TOKEN]\ndescription = "The token"\nrequired = true\nsecret = true\n\n[env.LEVEL]\ndescription = "How much"\ndefault = "info"\n');
    fs.writeFileSync(path.join(dir, 'src', 'main.kq'), 'program main\n\nimport io\n\nfn main() {\n    io.println("app ran")\n}\n');
    const packed = await runKoloq(['pack', ...(await toolchainNames()).jsonEvents], dir);
    const archive = packedArchive(packed.stderr);
    assert.ok(archive, packed.stderr);
    const text = describeKqp(archive!.path);
    assert.ok(text.includes('# Programs: app'), text);
    assert.ok(text.includes('#   TOKEN (required, secret) — The token [app]'), text);
    assert.ok(text.includes('#   LEVEL (default "info") — How much [app]'), text);
    assert.ok(text.includes('# C libraries it calls'), text);
    process.env.KOLOQ_INSTALL_ROOT = path.join(root, 'installs-root');
    const installed = await runKqapp(['install', archive!.path], dir);
    assert.strictEqual(installed.code, 0, installed.stderr);
    const provider = new InstalledProvider();
    await provider.refresh();
    assert.deepStrictEqual(provider.all().map(e => `${e.name} ${e.version} ${e.programs.join(',')}`), ['app 0.2.0 app']);
    assert.ok(fs.existsSync(launcherOf(provider.all()[0], 'app')));
    const item = provider.getTreeItem(provider.getChildren()[0]);
    assert.ok(String(item.description).includes('pinned'), String(item.description));
  });
});
