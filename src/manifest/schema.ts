// Copyright (c) 2026 Koloq contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
/**
 * What `koloq.toml` may hold, as koloq's manifest parser accepts it
 * (`toolchain/kqtc/pkg/manifest/manifest.kq`, specification `doc/tools/spec/koloq/`
 * chapter 2). Completion, hover and the checks of `validate.ts` read it; a change of the
 * parser is a change here.
 */

export type ValueKind =
  | 'string' | 'integer' | 'boolean' | 'strings'
  | 'name' | 'version' | 'range' | 'size' | 'path' | 'glob'
  /** An array of tables: the build steps, `[[build.before]]` / `[[build.after]]` (koloq 2.14). */
  | 'steps'
  /** `[policy].files`: relative paths inside the package, each a `.policy.toml` (koloq 2.17). */
  | 'policy-files'
  /** `[policy].profiles`: names of the policies shipped with the standard library. */
  | 'policy-names';

export interface KeySpec {
  name: string;
  kind: ValueKind;
  doc: string;
  /** The value written when the key is completed, as a snippet. */
  insert?: string;
  required?: boolean;
  /** The values allowed (a string, or each item of a list). */
  values?: string[];
  min?: number;
  max?: number;
  /** Accepted by koloq and without any effect. */
  reserved?: boolean;
}

/** How the entries of a table whose keys are names (dependencies, features...) are read. */
export type EntriesKind = 'dependency' | 'tool' | 'patch' | 'native' | 'feature' | 'profile' | 'env' | 'index';

export interface SectionSpec {
  /** The header: `package`, `profile` (whose sub-tables are the profiles)... */
  name: string;
  doc: string;
  keys?: KeySpec[];
  /** A table of named entries instead of fixed keys. */
  entries?: EntriesKind;
  /** What koloq does with a key it does not know: refuses it, or ignores it. */
  unknownKeys: 'error' | 'ignored';
  /** Allowed in a virtual workspace (a manifest with `[workspace]` and no `[package]`). */
  virtual?: boolean;
  /** The snippet completing the whole section. */
  snippet: string;
}

export const DEPENDENCY_KEYS: KeySpec[] = [
  { name: 'version', kind: 'range', doc: 'A version requirement against the package index: `"1.2"` means `>=1.2.0, <2.0.0`.', insert: '"${1:1.0}"' },
  { name: 'git', kind: 'string', doc: 'A git repository URL. Needs exactly one of `tag`, `rev`, `branch`.', insert: '"${1:https://}"' },
  { name: 'tag', kind: 'string', doc: 'With `git`: a tag, the version of the package (`v1.2.0`, or `<subdir>/v1.2.0` in a monorepo).', insert: '"${1:v1.0.0}"' },
  { name: 'rev', kind: 'string', doc: 'With `git`: a commit; the version is a pseudo-version from its date and SHA.', insert: '"$1"' },
  { name: 'branch', kind: 'string', doc: 'With `git`: a branch, fixed at its head when locked; only `koloq update` follows it again.', insert: '"${1:main}"' },
  { name: 'path', kind: 'path', doc: 'A local directory, relative to this package. Used in place, never copied.', insert: '"${1:../}"' },
  { name: 'subdir', kind: 'path', doc: "With `git`: the package's directory in a repository holding several.", insert: '"$1"' },
  { name: 'index', kind: 'name', doc: 'With `version`: the index it comes from, a name of `[indexes]` (koloq 2.16, 5.6). It comes from that index and from it only, whatever another has. Without it, the default index (`--index`, `KOLOQ_INDEX_URL`).', insert: '"$1"' },
  { name: 'kqp', kind: 'string', doc: 'A built package, `.kqp` (koloq 9.5): its `https://` URL, or a file relative to this package. Never compiled; its version is the archive\'s. A URL needs its `checksum`.', insert: '"${1:../dist/}"' },
  { name: 'checksum', kind: 'string', doc: 'With `kqp`: the archive\'s SHA-256, `sha256:<64 hex>`. Required with a URL; `koloq add --kqp` writes it.', insert: '"sha256:$1"' },
  { name: 'mirrors', kind: 'strings', doc: 'With a `kqp` URL: other URLs of the same archive, tried in order after it (koloq 2.4, 5.7). `kqp` stays the source\'s identity: adding or removing a mirror changes nothing in the lock. `koloq add --kqp <url> --mirror <url>` writes them.', insert: '["${1:https://}"]' },
  { name: 'signer', kind: 'string', doc: 'With `kqp`: the key that must have signed it, `ed25519:<64 hex>` (koloq 9.7). The lock keeps the first key it sees until `koloq update`.', insert: '"ed25519:$1"' },
  { name: 'optional', kind: 'boolean', doc: 'Used only when a feature enables it (`dep:<name>` in `[features]`).', insert: 'true' },
  { name: 'features', kind: 'strings', doc: 'Features of the dependency to enable.', insert: '["$1"]' },
  { name: 'link', kind: 'string', values: ['static', 'dynamic'], doc: 'How it is linked: `static` its `.kqs` (into the program), `dynamic` its `.kqd` (loaded at run time, deployed beside the program). Without it, its `.kqs` when it builds one. It must build the kind asked; one named like a standard library module cannot be linked dynamically.', insert: '"${1|static,dynamic|}"' },
];

/** The keys of a build step (koloq 2.14 rule 3). */
export const STEP_KEYS: KeySpec[] = [
  { name: 'tool', kind: 'name', required: true, doc: 'A tool of this package\'s `[tool-dependencies]`.', insert: '"$1"' },
  { name: 'args', kind: 'strings', doc: 'Its arguments. It runs in the package\'s directory.', insert: '["$1"]' },
  { name: 'inputs', kind: 'strings', doc: 'Files and directories of the package it reads: a change runs the step again.', insert: '["$1"]' },
  { name: 'outputs', kind: 'strings', doc: 'What it writes: for `before`, in the package (sources, to commit: a dependency runs no step), required; for `after`, in `target/<profile>/`. A missing one runs the step again.', insert: '["$1"]' },
];

export const GIT_ONLY_KEYS = ['tag', 'rev', 'branch', 'subdir'];
export const SOURCE_KEYS = ['version', 'git', 'path', 'kqp'];
/** The keys only a `kqp` source takes (koloq 2.4). */
export const KQP_ONLY_KEYS = ['checksum', 'signer', 'mirrors'];
export const GIT_REFS = ['tag', 'rev', 'branch'];

/** The keys of `[env.<NAME>]` (koloq 2.15). */
export const ENV_KEYS: KeySpec[] = [
  { name: 'description', kind: 'string', required: true, doc: 'What the variable is for, one sentence: shown when it is missing.', insert: '"$1"' },
  { name: 'type', kind: 'string', values: ['string', 'int', 'bool', 'float', 'path', 'url'], doc: 'How a value is checked before the program runs. Default `string`.', insert: '"${1|string,int,bool,float,path,url|}"' },
  { name: 'required', kind: 'boolean', doc: 'The program does not start without it: `koloq run`, `run --kqp` and an installed launcher stop, naming it.', insert: 'true' },
  { name: 'secret', kind: 'boolean', doc: 'Its value is never shown (`--print` writes `<secret>`) nor written to an installation.', insert: 'true' },
  { name: 'default', kind: 'string', doc: 'The value given when it is unset, by the launching point (`koloq`), not by `kqvm`: the code reads it without repeating it. A string; not with `required` or `secret`.', insert: '"$1"' },
];

export const PROFILE_KEYS: KeySpec[] = [
  { name: 'optimization_level', kind: 'integer', min: 0, max: 3, required: true, doc: 'Passed to `kqc -O`: 0 to 3. Not used for `language = "kqa"`, which has no optimizer.', insert: '${1:0}' },
  { name: 'debug_data', kind: 'boolean', required: true, doc: 'Emit debug data (source lines, variables) for the debugger.', insert: '${1:true}' },
  { name: 'warn-doc', kind: 'string', values: ['off', 'basic', 'strict'], doc: "Overrides `[compile] warn-doc` for this profile (`kqc --warn-doc`).", insert: '"${1|off,basic,strict|}"' },
];

export const BUILT_IN_PROFILES: Record<string, string> = {
  debug: '`optimization_level = 0`, `debug_data = true` unless declared.',
  release: '`optimization_level = 3`, `debug_data = false` unless declared.',
};

export const SECTIONS: SectionSpec[] = [
  {
    name: 'package', unknownKeys: 'ignored',
    doc: 'The package: its name, version, and what it builds. Without it, the manifest must be a virtual workspace (`[workspace]`).',
    keys: [
      { name: 'name', kind: 'name', required: true, doc: 'The package name: lower-case ASCII letters, digits, `_` and `-`, starting with a letter or a digit.', insert: '"$1"' },
      { name: 'version', kind: 'version', required: true, doc: 'A SemVer version (`1.2.3`, `1.0.0-beta.1`). `koloq release` moves it.', insert: '"${1:0.1.0}"' },
      { name: 'edition', kind: 'integer', reserved: true, doc: 'Default `1`. Reserved: no effect in v1.', insert: '1' },
      { name: 'language', kind: 'string', values: ['kq', 'kqa'], doc: 'The language of the sources: `"kq"` (default) or `"kqa"` (assembly).', insert: '"${1|kq,kqa|}"' },
      { name: 'targets', kind: 'strings', values: ['kqx', 'kqs', 'kqd'], doc: 'What the package builds: `"kqx"` a program, `"kqs"` a static library, `"kqd"` a dynamic library. Default `["kqx"]`. With a library and a program, the program is `src/main.kq`.', insert: '["${1|kqx,kqs,kqd|}"]' },
      { name: 'description', kind: 'string', doc: 'One line describing the package.', insert: '"$1"' },
      { name: 'license', kind: 'string', doc: 'The license, as an SPDX expression (`MIT`, `Apache-2.0`).', insert: '"${1:MIT}"' },
      { name: 'authors', kind: 'strings', doc: 'The authors, `"Name <email>"`.', insert: '["$1"]' },
      { name: 'embed_docs', kind: 'boolean', doc: 'Embed the documentation in the libraries built. Default `true`.', insert: '${1:true}' },
      { name: 'schemas', kind: 'boolean', doc: 'Write the schema file of each exported actor interface, `schema/<module>.json` beside the library built, and carry them in the `.kqp` (`koloq pack`); `koloq openrpc` makes its document from them. The documentation is embedded for them, whatever `embed_docs` says. Default `false`.', insert: '${1:true}' },
      { name: 'heap-size', kind: 'size', doc: 'The heap of the program (`"64M"`). Only with `"kqx"` in `targets`.', insert: '"${1:64M}"' },
      { name: 'stack-size', kind: 'size', doc: 'The stack of the program (`"1M"`). Only with `"kqx"` in `targets`.', insert: '"${1:1M}"' },
    ],
    snippet: '[package]\nname = "${1:name}"\nversion = "${2:0.1.0}"\ntargets = ["${3|kqx,kqs,kqd|}"]\n$0',
  },
  {
    name: 'dependencies', unknownKeys: 'error', entries: 'dependency',
    doc: 'The packages this one uses. Each entry gives exactly one source: `"1.2"` or `{ version = … }` (package index), `{ git = …, tag | rev | branch = … }`, `{ path = … }`, or a built package `{ kqp = …, checksum = … }`.',
    snippet: '[dependencies]\n${1:name} = ${2:{ git = "${3:https://}", tag = "${4:v1.0.0}" \\}}\n$0',
  },
  {
    name: 'test-dependencies', unknownKeys: 'error', entries: 'dependency',
    doc: 'Packages only the tests import (`tests/`); `src/` never sees them, and the packages depending on this one do not inherit them. Resolved and locked by every command, compiled only by `koloq test`.',
    snippet: '[test-dependencies]\n${1:name} = ${2:{ path = "${3:../}" \\}}\n$0',
  },
  {
    name: 'tool-dependencies', unknownKeys: 'error', entries: 'tool', virtual: true,
    doc: 'Tools: programs published as packages (a generator, a linter, a packer), run by the build steps or by `koloq exec`, never linked. The sources of a dependency (`"1.2"`, `git` with `tag`/`rev`/`branch`, `path`) and `features`; each tool has a resolution graph of its own, locked as `[[tool]]`, and is built once, in release, in the store. A virtual workspace root declares tools for `koloq exec` at the root only.',
    snippet: '[tool-dependencies]\n${1:name} = ${2:{ git = "${3:https://}", tag = "${4:v1.0.0}" \\}}\n$0',
  },
  {
    name: 'toolchain', unknownKeys: 'ignored', virtual: true,
    doc: 'The toolchain the package needs.',
    keys: [
      { name: 'required', kind: 'range', doc: 'A version range the toolchain must satisfy (`kqc --version`, such as `1.0.0-alpha.1+b7.dev`): `build`, `run`, `test` fail otherwise, `env` reports `MISMATCH`. A pre-release toolchain is compared by precedence (`1.0.0-alpha.1` satisfies `>=0.1.0` and `<1.0.0`, not `>=1.0.0`); its build metadata is ignored.', insert: '"${1:>=1.0.0-alpha.1}"' },
      { name: 'channel', kind: 'string', reserved: true, doc: 'Reserved: no effect.', insert: '"$1"' },
    ],
    snippet: '[toolchain]\nrequired = "${1:>=0.2.0}"\n$0',
  },
  {
    name: 'resolution', unknownKeys: 'ignored', virtual: true,
    doc: 'How imports are resolved beyond the declared dependencies and the standard library.',
    keys: [
      { name: 'allow_global_libs', kind: 'boolean', doc: 'Default `false`. Whether an `import` may use a *global library*: a `.kqs`/`.kqd` installed on the machine, in `KOLOQ_LIB_DIR` or in `KOLOQ_STD_LIB` without the standard library\'s identity, and declared by no dependency. With `false`, such an import is an error. With `true`, it is searched after the standard library, recorded with its checksum in `koloq.lock` (`[[global]]`) and part of the build fingerprint. Read for the root package and the workspace members only: a dependency\'s is ignored with a warning. `koloq publish` refuses a package that uses one.', insert: '${1:true}' },
    ],
    snippet: '[resolution]\nallow_global_libs = ${1:true}\n$0',
  },
  {
    name: 'features', unknownKeys: 'error', entries: 'feature',
    doc: 'Named sets of optional dependencies. An entry is another feature, or `dep:<name>`, which enables the optional dependency `<name>`. `default`, if declared, is always enabled.',
    snippet: '[features]\n${1:default} = [${2:"dep:${3:name}"}]\n$0',
  },
  {
    name: 'profile', unknownKeys: 'error', entries: 'profile', virtual: true,
    doc: 'Build profiles: `[profile.<name>]` with `optimization_level` (0 to 3) and `debug_data`. `debug` and `release` exist without being declared.',
    snippet: '[profile.${1:release}]\noptimization_level = ${2:3}\ndebug_data = ${3:false}\n$0',
  },
  {
    name: 'build', unknownKeys: 'error', virtual: true,
    doc: 'Where the sources, the tests and the build output are.',
    keys: [
      { name: 'source-dir', kind: 'path', doc: 'Default `"src"`. A relative path inside the package (`"."` for the package root).', insert: '"${1:src}"' },
      { name: 'tests-dir', kind: 'path', doc: 'Default `"tests"`. A relative path inside the package.', insert: '"${1:tests}"' },
      { name: 'target-dir', kind: 'path', doc: 'Default `"target"`. Any path, relative to the package root. The only key of `[build]` a virtual workspace may declare.', insert: '"${1:target}"' },
      { name: 'asm-dir', kind: 'path', doc: 'Default `"asm"`. The `.kqa` sources of a mixed package: assembled and linked into it; the `.kq` code reaches each function with `#extern(function="f", key="<label>")`.', insert: '"${1:asm}"' },
      { name: 'before', kind: 'steps', doc: 'The steps run before the package is compiled, `[[build.before]]`: a tool of `[tool-dependencies]` with `args`, `inputs`, `outputs` (required: what it writes, sources included, to commit). Run again only when the tool, the `args` or an `input` changed, or an `output` is missing; not for another profile. A dependency runs none.', insert: '' },
      { name: 'after', kind: 'steps', doc: 'The steps run once the artifacts are built, `[[build.after]]`: what the program needs at run time, written into `target/<profile>/` (`resources/…` is what `koloq run` gives the program). Once per profile.', insert: '' },
    ],
    snippet: '[build]\nsource-dir = "${1:src}"\n$0',
  },
  {
    name: 'compile', unknownKeys: 'error',
    doc: 'What the package asks of the compiler, the same on every machine.',
    keys: [
      { name: 'warn-doc', kind: 'string', values: ['off', 'basic', 'strict'], doc: '`kqc --warn-doc`: `basic` checks the documentation comments against the code, `strict` also missing summaries and undocumented parameters. Warnings only (`-v`); a profile may override it.', insert: '"${1|basic,strict,off|}"' },
    ],
    snippet: '[compile]\nwarn-doc = "${1|basic,strict,off|}"\n$0',
  },
  {
    name: 'link', unknownKeys: 'error',
    doc: 'What the package asks of what links it: `kqc` for Koloq sources, `kql` for assembly (the same options). A function is named as the source names it. A mixed package building a `kqd` cannot give `init` / `fini` yet (koloq spec 2.13).',
    keys: [
      { name: 'entry', kind: 'string', doc: 'With a `kqx` target: the entry function (`-e`), instead of `main`.', insert: '"${1:start}"' },
      { name: 'binding', kind: 'string', values: ['lazy', 'now'], doc: 'With a `kqd` target: symbols resolved when used (`lazy`, the default) or all at load (`now`).', insert: '"${1|lazy,now|}"' },
      { name: 'init', kind: 'string', doc: 'With a `kqd` target: the function run when the library is loaded (`--init`).', insert: '"$1"' },
      { name: 'fini', kind: 'string', doc: 'With a `kqd` target: the function run when the library is unloaded (`--fini`).', insert: '"$1"' },
    ],
    snippet: '[link]\n${1:entry} = "$2"\n$0',
  },
  {
    name: 'patch', unknownKeys: 'error', entries: 'patch', virtual: true,
    doc: 'Replaces the source of a package everywhere in the graph: `name = { git = … }` or `{ path = … }`. Only the root\'s `[patch]` applies.',
    snippet: '[patch]\n${1:name} = { path = "${2:../}" }\n$0',
  },
  {
    name: 'native', unknownKeys: 'error', entries: 'native',
    doc: 'The C libraries the package uses through `lang.ffi`: `lib = ">=1.2"` requires a version, `lib = {}` presence only. `build` warns and `env doctor` fails when one is missing.',
    snippet: '[native]\n${1:lib} = "${2:>=1.0}"\n$0',
  },
  {
    name: 'env', unknownKeys: 'error', entries: 'env',
    doc: 'The environment variables the code reads (koloq 2.15), one `[env.<NAME>]` each: `description`, `type`, `required`, `secret`, `default`. A built package carries those of its program\'s whole graph; the launching point gives the defaults and checks the required ones.',
    snippet: '[env.${1:NAME}]\ndescription = "$2"\n$0',
  },
  {
    name: 'indexes', unknownKeys: 'error', entries: 'index', virtual: true,
    doc: 'The package indexes the project uses besides the default one (koloq 2.16): `name = "<git URL>"`. A dependency names one with `index = "<name>"`, and comes from it only. At the project\'s root only; the machine says how to reach it in `~/.koloq/config.toml`.',
    snippet: '[indexes]\n${1:name} = "${2:https://}"\n$0',
  },
  {
    name: 'policy', unknownKeys: 'error', virtual: true,
    doc: 'The compilation policies the package is built under (koloq 2.17): every compilation of the build, its dependencies\' included, is checked against them, and `kqc` refuses what they refuse (`KQC-E376`). They add to the machine\'s (`~/.koloq/config.toml`) and, in a workspace, to the root\'s; a dependency\'s own `[policy]` is ignored. What is applied is locked in `koloq.lock`.',
    keys: [
      { name: 'files', kind: 'policy-files', doc: 'Default `[]`. The package\'s policy files: relative paths inside the package, each ending in `.policy.toml`.', insert: '["${1:policies/}"]' },
      { name: 'profiles', kind: 'policy-names', doc: 'Default `[]`. Policies shipped with the standard library, by name: `$KOLOQ_STD_LIB/policy/<name>.policy.toml`.', insert: '["$1"]' },
    ],
    snippet: '[policy]\nfiles = ["${1:policies/}"]\n$0',
  },
  {
    name: 'resources', unknownKeys: 'error',
    doc: 'The files the program reads at run time, deployed under `<target>/resources/<package>/`. Without the table, a `resources/` directory is taken whole.',
    keys: [
      { name: 'dir', kind: 'path', doc: 'Default `"resources"`, inside the package; `""` for none.', insert: '"${1:resources}"' },
      { name: 'include', kind: 'glob', doc: 'Default `["**"]`. gitignore-style patterns.', insert: '["${1:**}"]' },
      { name: 'exclude', kind: 'glob', doc: 'Default `[]`. gitignore-style patterns.', insert: '["$1"]' },
    ],
    snippet: '[resources]\ndir = "${1:resources}"\ninclude = ["${2:**}"]\n$0',
  },
  {
    name: 'runtime', unknownKeys: 'error',
    doc: 'The actor runtime\'s files of the package (koloq 2.10, 7.3): its `.actor` descriptors and, for a program, its `runtime.toml`, checked by the build and deployed under `<target>/<profile>/runtime/<package>/`, where the VM reads them. Without the table, a `runtime/` directory is taken.',
    keys: [
      { name: 'dir', kind: 'path', doc: 'Default `"runtime"`, inside the package; `""` for none. Flat: the files directly in it. A declared directory that does not exist is an error at build time.', insert: '"${1:runtime}"' },
    ],
    snippet: '[runtime]\ndir = "${1:runtime}"\n$0',
  },
  {
    name: 'workspace', unknownKeys: 'ignored', virtual: true,
    doc: 'Several packages built together: one resolution, one lock, one target directory. Without `[package]`, a virtual workspace.',
    keys: [
      { name: 'members', kind: 'glob', doc: 'Glob patterns naming the member directories, each holding a package.', insert: '["$1"]' },
    ],
    snippet: '[workspace]\nmembers = ["${1:*}"]\n$0',
  },
  {
    name: 'application', unknownKeys: 'error', virtual: true,
    doc: 'The application the workspace makes (Actor Mesh annex A.1): read at the root of a workspace only, beside `[workspace]`; its members that have a program are its packages.',
    keys: [
      { name: 'name', kind: 'string', required: true, doc: 'The application\'s name, one segment of a published name: a lowercase ASCII letter, then lowercase letters, digits, `_` and `-`.', insert: '"$1"' },
    ],
    snippet: '[application]\nname = "$1"\n$0',
  },
];

/** Tables koloq refuses outright, with why. */
export const REFUSED_SECTIONS: Record<string, string> = {
  assets: '[assets] is replaced by [resources]',
  'dev-dependencies': '[dev-dependencies] is now [test-dependencies] (the dependencies only the tests import): rename the table',
};

export function sectionSpec(name: string): SectionSpec | undefined {
  return SECTIONS.find(s => s.name === name);
}

export function keySpec(keys: KeySpec[] | undefined, name: string): KeySpec | undefined {
  return keys?.find(k => k.name === name);
}

/** The Markdown of a key's hover. */
export function keyDoc(section: string, key: KeySpec): string {
  const extra = key.required ? ' *(required)*' : key.reserved ? ' *(reserved)*' : '';
  return `**\`${key.name}\`** in \`[${section}]\`${extra}\n\n${key.doc}`;
}
