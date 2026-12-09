// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as vscode from 'vscode';

/**
 * The settings of KQA, `kqa.*`. Until 1.0, a key the user has not set under `kqa` is
 * still read under `nxa`, the name these settings had up to 0.19.1: a settings.json
 * written then keeps its effect.
 */
export interface KqaSettings {
  get<T>(key: string, defaultValue: T): T;
}

function isSet<T>(inspected: ReturnType<vscode.WorkspaceConfiguration['inspect']> | undefined): boolean {
  if (!inspected) {
    return false;
  }
  const values = inspected as { globalValue?: T; workspaceValue?: T; workspaceFolderValue?: T;
    globalLanguageValue?: T; workspaceLanguageValue?: T; workspaceFolderLanguageValue?: T };
  return [values.globalValue, values.workspaceValue, values.workspaceFolderValue,
    values.globalLanguageValue, values.workspaceLanguageValue, values.workspaceFolderLanguageValue]
    .some(v => v !== undefined);
}

/** The settings under `kqa.<section>` (or `kqa` when no section), for a resource or not. */
export function kqaSettings(section?: string, scope?: vscode.ConfigurationScope): KqaSettings {
  const name = (root: string) => (section ? `${root}.${section}` : root);
  const current = vscode.workspace.getConfiguration(name('kqa'), scope);
  const former = vscode.workspace.getConfiguration(name('nxa'), scope);
  return {
    get<T>(key: string, defaultValue: T): T {
      if (isSet<T>(current.inspect<T>(key)) || !isSet<T>(former.inspect<T>(key))) {
        return current.get<T>(key, defaultValue);
      }
      return former.get<T>(key, defaultValue);
    },
  };
}

/** Whether a change of configuration touches `kqa.<section>`, or its former name. */
export function affectsKqa(event: vscode.ConfigurationChangeEvent, section: string): boolean {
  return event.affectsConfiguration(`kqa.${section}`) || event.affectsConfiguration(`nxa.${section}`);
}
