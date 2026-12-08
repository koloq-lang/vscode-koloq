// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import { runKoloq } from '../build/resolver';

/** A dependency as `koloq metadata` describes it (spec koloq 6.21). */
export interface DependencyInfo {
  name: string;
  kind: 'normal' | 'test';
  source: 'index' | 'git' | 'path' | 'kqp';
  version: string;
  git: string;
  ref: string;
  subdir: string;
  path: string;
  /** A built package's URL or file, its `sha256:` and its expected signer (spec koloq 2.4, 9.7); absent from an older koloq. */
  kqp?: string;
  checksum?: string;
  signer?: string;
  optional: boolean;
  /** `static`, `dynamic`, or `""` when not written (spec koloq 2.4). */
  link: string;
}

/** A package of the project: the root package, or a workspace member. */
export interface PackageInfo {
  name: string;
  version: string;
  dir: string;
  manifest: string;
  language: string;
  targets: string[];
  source_dir: string;
  tests_dir: string;
  artifacts: Record<string, string>;
  dependencies: DependencyInfo[];
  features: Record<string, string[]>;
  /** Its `[resolution] allow_global_libs` (`false` for a dependency); absent from an older koloq. */
  allow_global_libs?: boolean;
  /** The global libraries its sources import (spec koloq 2.8). */
  global_libs?: string[];
  /** Its `[tool-dependencies]` (spec koloq 2.14, 6.21); absent from an older koloq. */
  tools?: ToolInfo[];
  /** Its `[[build.before]]` and `[[build.after]]` steps. */
  build_steps?: { before: BuildStepInfo[]; after: BuildStepInfo[] };
}

/** A tool of a package (spec koloq 6.21): its source as declared, its locked version, its program. */
export interface ToolInfo {
  name: string;
  source: 'index' | 'git' | 'path' | 'kqp';
  /** As a dependency's (spec koloq 6.21); absent from an older koloq. */
  kqp?: string;
  checksum?: string;
  signer?: string;
  version: string;
  git: string;
  ref: string;
  subdir: string;
  path: string;
  features: string[];
  /** The lock's, `""` when not locked. */
  locked_version: string;
  /** The `.kqx` a build gives (built or not), `""` when not locked or without a toolchain. */
  program: string;
}

/** A build step (spec koloq 2.14). */
export interface BuildStepInfo {
  tool: string;
  args: string[];
  inputs: string[];
  outputs: string[];
}

/** A `[[tool]]` of `koloq.lock` (spec koloq 4.1). */
export interface LockedTool {
  name: string;
  version: string;
  source: string;
  resolved: string;
  checksum: string;
  dependencies: string[];
  used_by: string[];
}

/** A global library `koloq.lock` records (spec koloq 4.1), and its file now. */
export interface GlobalLibrary {
  name: string;
  location: 'KOLOQ_LIB_DIR' | 'KOLOQ_STD_LIB';
  /** The file found now, `""` when missing. */
  path: string;
  checksum: string;
  used_by: string[];
  status: 'ok' | 'changed' | 'missing';
}

/** An entry of `koloq.lock`. */
export interface LockedPackage {
  name: string;
  version: string;
  source: string;
  resolved: string;
  checksum: string;
  dependencies: string[];
  /** The tool whose graph it is in, `""` for the project's (spec koloq 4.1); absent from an older koloq. */
  tool?: string;
  /** The key the lock trusts for its built packages (spec koloq 4.1, 9.7), `""` for none. */
  signer?: string;
  /** Named by `kqp`: its archive in the store, its profile and ABI identity (`""` when not there). */
  archive?: string;
  profile?: string;
  abi?: string;
  /** Of the index: the `sha256:` of the `.kqp` the build took instead of compiling it, `""` when compiled. */
  prebuilt?: string;
}

export interface LockState {
  path: string;
  status: 'in-sync' | 'out-of-date' | 'missing' | 'unknown';
  message: string;
  added: string[];
  removed: string[];
  changed: string[];
}

export interface Metadata {
  schema_version: number;
  root: string;
  virtual: boolean;
  target_dir: string;
  profile: string;
  profiles: string[];
  packages: PackageInfo[];
  lock: LockState;
  locked: LockedPackage[];
  /** The directories of `KOLOQ_LIB_DIR`. */
  global_lib_dirs?: string[];
  globals?: GlobalLibrary[];
  /** A virtual workspace root's tools, for `koloq exec` at the root. */
  root_tools?: ToolInfo[];
  locked_tools?: LockedTool[];
}

/**
 * The project of `dir` as `koloq metadata` describes it — offline, writing nothing in it —
 * or the error koloq gave.
 */
export async function loadMetadata(dir: string, profile?: string): Promise<Metadata | string> {
  const args = ['metadata'];
  if (profile === 'release') {
    args.push('--release');
  } else if (profile && profile !== 'debug') {
    args.push('--profile', profile);
  }
  const result = await runKoloq(args, dir);
  if (result.code !== 0) {
    return (result.stderr || result.stdout).trim().replace(/^error: /, '');
  }
  let metadata: Metadata;
  try {
    metadata = JSON.parse(result.stdout) as Metadata;
  } catch {
    return 'koloq is too old for this view: it needs `koloq metadata`.';
  }
  return metadata;
}
