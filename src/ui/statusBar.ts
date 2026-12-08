// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';
import { findManifest, findProjectRoot } from '../build/resolver';
import { getSelectedMember } from '../build/runArgs';

export class StatusBarController {
  private activePackageItem: vscode.StatusBarItem;
  private activeProfileItem: vscode.StatusBarItem;
  private buildButton: vscode.StatusBarItem;
  private runButton: vscode.StatusBarItem;
  private testButton: vscode.StatusBarItem;

  private activeProfile: string = 'debug';

  constructor(context: vscode.ExtensionContext) {
    const priority = 60;

    // 1. Package Name
    this.activePackageItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, priority + 4);
    this.activePackageItem.command = 'koloq.package.tree';
    this.activePackageItem.tooltip = 'Click to view dependency tree';
    context.subscriptions.push(this.activePackageItem);

    // 2. Profile Selector
    this.activeProfileItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, priority + 3);
    this.activeProfileItem.command = 'koloq.package.selectProfile';
    this.activeProfileItem.tooltip = 'Click to switch build profile';
    context.subscriptions.push(this.activeProfileItem);

    // 3. Build Button
    this.buildButton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, priority + 2);
    this.buildButton.text = '$(gear) Build';
    this.buildButton.command = 'koloq.package.build';
    this.buildButton.tooltip = 'Build Koloq package (koloq build)';
    context.subscriptions.push(this.buildButton);

    // 4. Run Button
    this.runButton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, priority + 1);
    this.runButton.text = '$(play) Run';
    this.runButton.command = 'koloq.package.run';
    this.runButton.tooltip = 'Run Koloq package target (koloq run)';
    context.subscriptions.push(this.runButton);

    // 5. Test Button
    this.testButton = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, priority);
    this.testButton.text = '$(beaker) Test';
    this.testButton.command = 'koloq.package.test';
    this.testButton.tooltip = 'Run Koloq package tests (koloq test)';
    context.subscriptions.push(this.testButton);

    // Read default profile from settings
    const config = vscode.workspace.getConfiguration('koloq');
    this.activeProfile = config.get<string>('build.defaultProfile', 'debug');

    this.refresh();
  }

  public getActiveProfile(): string {
    return this.activeProfile;
  }

  public setActiveProfile(profile: string): void {
    this.activeProfile = profile;
    this.updateProfileDisplay();
  }

  public refresh(): void {
    const manifest = findManifest();
    if (manifest) {
      // In a workspace, the member chosen for build / run / test (-p), else the
      // active file's; a click chooses another.
      const root = manifest.isWorkspace ? manifest.rootDir : findProjectRoot(manifest);
      const member = getSelectedMember(root);
      const workspace = manifest.isWorkspace || root !== manifest.rootDir;
      this.activePackageItem.text = workspace
        ? `$(package) ${member ?? manifest.name}${member ? '' : ' (auto)'}`
        : `$(package) ${manifest.name}`;
      this.activePackageItem.command = workspace ? 'koloq.package.selectMember' : 'koloq.package.tree';
      this.activePackageItem.tooltip = workspace
        ? 'The workspace member build, run and test act on: click to choose'
        : 'Click to view the dependency tree';
      this.activePackageItem.show();

      this.updateProfileDisplay();
      this.activeProfileItem.show();

      this.buildButton.show();

      // Show Run button only if package declares a kqx target
      if (manifest.targets.includes('kqx')) {
        this.runButton.show();
      } else {
        this.runButton.hide();
      }

      this.testButton.show();
    } else {
      this.activePackageItem.hide();
      this.activeProfileItem.hide();
      this.buildButton.hide();
      this.runButton.hide();
      this.testButton.hide();
    }
  }

  private updateProfileDisplay(): void {
    this.activeProfileItem.text = `$(tools) ${this.activeProfile}`;
  }

  public dispose(): void {
    this.activePackageItem.dispose();
    this.activeProfileItem.dispose();
    this.buildButton.dispose();
    this.runButton.dispose();
    this.testButton.dispose();
  }
}
