#!/usr/bin/env node
// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/*
 * Takes the screenshots of the README (the Marketplace page) in images/, in a real VS Code
 * with the extension installed from its .vsix, on a copy of the koloq-lang/samples
 * workspace. Run it again at each version.
 *
 * Usage: node scripts/screenshots.js <samples clone> [<scene>...]
 *   KOLOQ_STD_BIN   the Koloq toolchain (koloq.source sets it), required
 *   KOLOQ_SHOTS_VSIX    a .vsix to install; by default `vsce package` builds one
 *   KOLOQ_SHOTS_VSCODE  the VS Code version to download (default: stable)
 * The scenes: editor, project, testing, debugger, diagnostic (all by default).
 *
 * VS Code runs with its own user and extension folders, in a temporary folder that also
 * holds the copy of the samples, so no personal path, user or machine name shows.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { downloadAndUnzipVSCode, resolveCliArgsFromVSCodeExecutablePath } = require('@vscode/test-electron');
const { _electron } = require('playwright-core');

const root = path.join(__dirname, '..');
const out = path.join(root, 'images');
const WIDTH = 1280;
const HEIGHT = 800;
// The scene that changes a file of the workspace comes last.
const ALL = ['editor', 'project', 'testing', 'debugger', 'diagnostic'];

const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

function fail(message) {
  console.error(`screenshots: ${message}`);
  process.exit(1);
}

/** The environment of the VS Code it starts: not that of a VS Code terminal around it. */
function cleanEnv() {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (name === 'ELECTRON_RUN_AS_NODE' || name.startsWith('VSCODE_')) {
      delete env[name];
    }
  }
  return env;
}

/** Copies the samples workspace, without its git history and build outputs. */
function copySamples(from, to) {
  const skip = new Set(['.git', 'target', '.koloq', 'node_modules']);
  fs.cpSync(from, to, { recursive: true, filter: src => !skip.has(path.basename(src)) });
}

function vsix(tmp) {
  if (process.env.KOLOQ_SHOTS_VSIX) {
    return path.resolve(process.env.KOLOQ_SHOTS_VSIX);
  }
  const file = path.join(tmp, 'koloq.vsix');
  cp.execFileSync('npx', ['--yes', '@vscode/vsce@4.1.1', 'package', '--out', file], { cwd: root, stdio: 'inherit' });
  return file;
}

const settings = {
  'workbench.colorTheme': 'Default Dark Modern',
  'workbench.iconTheme': 'koloq-icons',
  'workbench.startupEditor': 'none',
  'workbench.tips.enabled': false,
  'workbench.enableExperiments': false,
  'workbench.secondarySideBar.defaultVisibility': 'hidden',
  'workbench.layoutControl.enabled': false,
  'workbench.activity.showAccounts': false,
  'workbench.editor.empty.hint': 'hidden',
  'chat.disableAIFeatures': true,
  'chat.commandCenter.enabled': false,
  'window.commandCenter': false,
  'window.title': '${rootName}',
  'window.restoreWindows': 'none',
  'editor.fontSize': 13,
  'editor.minimap.enabled': false,
  'editor.stickyScroll.enabled': false,
  'editor.hover.delay': 100,
  'breadcrumbs.enabled': true,
  'git.enabled': false,
  'git.openRepositoryInParentFolders': 'never',
  'telemetry.telemetryLevel': 'off',
  'update.mode': 'none',
  'extensions.autoCheckUpdates': false,
  'extensions.ignoreRecommendations': true,
  'security.workspace.trust.enabled': false,
  'terminal.integrated.enablePersistentSessions': false,
  // A terminal shows no user or machine name: a shell without profile, its prompt `$`.
  'terminal.integrated.defaultProfile.osx': 'koloq-shots',
  'terminal.integrated.defaultProfile.linux': 'koloq-shots',
  'terminal.integrated.profiles.osx': { 'koloq-shots': { path: '/bin/sh', env: { PS1: '$ ', ENV: '' } } },
  'terminal.integrated.profiles.linux': { 'koloq-shots': { path: '/bin/sh', env: { PS1: '$ ', ENV: '' } } },
  'koloq.cliPath': process.env.KOLOQ_STD_BIN
};

class Session {
  constructor(app, win) {
    this.app = app;
    this.win = win;
  }

  async keys(...combos) {
    for (const combo of combos) {
      await this.win.keyboard.press(combo);
      await this.win.waitForTimeout(150);
    }
  }

  /** Runs a command of the palette by its title. */
  async command(title) {
    await this.keys('Escape', `${mod}+Shift+P`);
    await this.win.locator('.quick-input-widget input').waitFor();
    await this.win.keyboard.type(title, { delay: 10 });
    await this.win.waitForTimeout(500);
    await this.keys('Enter');
    await this.win.waitForTimeout(400);
  }

  /** Opens a file of the workspace and puts the cursor at line:column. */
  async open(file, line, column) {
    await this.keys('Escape', `${mod}+P`);
    await this.win.locator('.quick-input-widget input').waitFor();
    await this.win.keyboard.type(file, { delay: 10 });
    await this.win.waitForTimeout(700);
    await this.keys('Enter');
    await this.win.waitForTimeout(800);
    if (line) {
      await this.keys('Control+G');
      await this.win.keyboard.type(`${line}:${column || 1}`);
      await this.keys('Enter');
      await this.win.waitForTimeout(300);
    }
  }

  /** Hides the panel (problems, terminal...) when it is open. */
  async hidePanel() {
    const hide = this.win.locator('.part.panel .action-label[aria-label^="Hide Panel"]').first();
    if (await hide.isVisible()) {
      await hide.click();
      await this.win.waitForTimeout(300);
    }
  }

  async shot(name) {
    await this.win.waitForTimeout(500);
    const file = path.join(out, `${name}.png`);
    await this.win.screenshot({ path: file });
    console.log(`screenshots: ${path.relative(root, file)}`);
  }
}

/** Source highlighting and the documentation of a standard-library call on hover. */
async function editor(s) {
  await s.open('Vault/src/generator.kq', 126, 58);
  await s.command('Show or Focus Hover');
  await s.win.locator('.monaco-hover .hover-contents').first().waitFor({ timeout: 60000 });
  await s.shot('editor-hover');
}

/** An import of a package the manifest does not declare, and its quick fix. */
async function diagnostic(s, workspace) {
  const file = path.join(workspace, 'Probe', 'src', 'formatter.kq');
  const text = fs.readFileSync(file, 'utf8');
  const at = text.indexOf('\nimport ');
  fs.writeFileSync(file, text.slice(0, at) + '\nimport vault' + text.slice(at));
  const line = text.slice(0, at).split('\n').length + 1;
  await s.open('Probe/src/formatter.kq', line, 8);
  await s.win.locator('.squiggly-error').first().waitFor({ timeout: 120000 });
  await s.command('View: Focus Problems');
  await s.command('View: Focus Active Editor Group');
  await s.keys(`${mod}+Period`);
  await s.win.locator('.action-widget').first().waitFor({ timeout: 30000 });
  await s.shot('diagnostic-quick-fix');
  await s.keys('Escape');
  fs.writeFileSync(file, text);
}

/** The Koloq Project view of the explorer: the members of the workspace. */
async function project(s) {
  await s.command('View: Close All Editors');
  await s.open('koloq.toml');
  await s.hidePanel();
  await s.command('View: Show Explorer');
  await s.command('Explorer: Focus on Koloq Project View');
  // The folders of the workspace folded, so that the view has the height of the side bar.
  const folders = s.win.locator('.explorer-viewlet .pane-header', { hasText: 'samples' }).first();
  if ((await folders.getAttribute('aria-expanded')) === 'true') {
    await folders.click();
  }
  await s.win.waitForTimeout(2000);
  await s.shot('project-view');
  await folders.click();
}

/** The tests of a package, run from the Testing view. */
async function testing(s) {
  await s.open('Vault/tests/generator_test.kq', 12, 1);
  await s.command('Testing: Focus on Test Explorer View');
  const row = s.win.locator('.test-explorer .monaco-list-row', { hasText: /^vault$/ }).first();
  await row.waitFor({ timeout: 60000 });
  await row.hover();
  await row.locator('.codicon-testing-run-icon').first().click();
  await row.locator('.codicon-testing-passed-icon').first().waitFor({ timeout: 300000 });
  if ((await row.getAttribute('aria-expanded')) !== 'true') {
    await row.locator('.monaco-tl-twistie').click();
  }
  await s.win.mouse.move(0, 0);
  await s.win.waitForTimeout(2000);
  await s.shot('testing');
  await s.hidePanel();
}

/** The debugger stopped at a breakpoint, with the call stack and the local variables. */
async function debuggerScene(s) {
  await s.open('Vault/src/cli_app.kq', 89, 9);
  await s.keys('F9');
  await s.command('Koloq: Debug Current File');
  await s.win.locator('.codicon-debug-stackframe').first().waitFor({ timeout: 120000 });
  await s.keys(`${mod}+Shift+D`);
  const locals = s.win.locator('.debug-view-content .monaco-list-row', { hasText: 'Locals' }).first();
  await locals.waitFor({ timeout: 30000 });
  if ((await locals.getAttribute('aria-expanded')) !== 'true') {
    await locals.click();
  }
  await s.hidePanel();
  await s.win.waitForTimeout(1500);
  await s.shot('debugger');
  await s.keys('Shift+F5');
  await s.win.waitForTimeout(1500);
  await s.command('View: Show Explorer');
}

async function main() {
  const samples = process.argv[2];
  if (!samples || !fs.existsSync(path.join(samples, 'koloq.toml'))) {
    fail('usage: node scripts/screenshots.js <samples clone> [<scene>...]');
  }
  if (!process.env.KOLOQ_STD_BIN) {
    fail('KOLOQ_STD_BIN is not set: source koloq.source first');
  }
  const scenes = process.argv.slice(3).length ? process.argv.slice(3) : ALL;
  for (const scene of scenes) {
    if (!ALL.includes(scene)) {
      fail(`unknown scene '${scene}' (${ALL.join(', ')})`);
    }
  }
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'koloq-shots-')));
  const workspace = path.join(tmp, 'samples');
  copySamples(path.resolve(samples), workspace);
  // The lock as this toolchain writes it: a lock an older toolchain wrote is shown out of date.
  cp.execFileSync('koloq', ['lock'], {
    cwd: workspace,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...process.env, PATH: process.env.KOLOQ_STD_BIN + path.delimiter + process.env.PATH }
  });
  const userData = path.join(tmp, 'user');
  const extensions = path.join(tmp, 'extensions');
  fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify(settings, null, 2));
  fs.mkdirSync(out, { recursive: true });

  const executable = await downloadAndUnzipVSCode(process.env.KOLOQ_SHOTS_VSCODE || 'stable');
  const [cli, ...cliArgs] = resolveCliArgsFromVSCodeExecutablePath(executable)
    .filter(arg => !arg.startsWith('--user-data-dir') && !arg.startsWith('--extensions-dir'));
  cp.execFileSync(cli, [...cliArgs, '--extensions-dir', extensions, '--user-data-dir', userData,
    '--install-extension', vsix(tmp), '--force'], { stdio: 'inherit', env: cleanEnv() });

  const app = await _electron.launch({
    executablePath: executable,
    env: cleanEnv(),
    args: [workspace, `--user-data-dir=${userData}`, `--extensions-dir=${extensions}`,
      '--skip-welcome', '--skip-release-notes', '--disable-workspace-trust', '--disable-telemetry',
      '--disable-updates', '--disable-gpu-sandbox']
  });
  try {
    const win = await app.firstWindow();
    await app.evaluate(({ BrowserWindow }, size) => {
      const w = BrowserWindow.getAllWindows()[0];
      w.unmaximize();
      w.setContentSize(size.width, size.height);
      w.center();
    }, { width: WIDTH, height: HEIGHT });
    await win.locator('.monaco-workbench').waitFor();
    await win.waitForTimeout(5000);
    const s = new Session(app, win);
    for (const scene of scenes) {
      try {
        if (scene === 'editor') await editor(s);
        if (scene === 'diagnostic') await diagnostic(s, workspace);
        if (scene === 'debugger') await debuggerScene(s);
        if (scene === 'project') await project(s);
        if (scene === 'testing') await testing(s);
      } catch (err) {
        // What the window showed when the scene failed, kept outside the temporary folder.
        const seen = path.join(os.tmpdir(), `koloq-shots-failed-${scene}.png`);
        await win.screenshot({ path: seen }).catch(() => undefined);
        throw new Error(`scene ${scene}: ${err.message}\n(the window then: ${seen})`);
      }
    }
  } finally {
    await app.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(err => fail(err.stack || String(err)));
