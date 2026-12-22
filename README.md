<p align="center"><img src="https://raw.githubusercontent.com/koloq-lang/vscode-koloq/main/icons/koloq-icon.png" alt="Koloq" width="128"></p>

# Koloq Support

Visual Studio Code support for **Koloq**: the language, its package manager
`koloq`, its tests, its debugger, its assembly and its compiled files — all driven by
the native Koloq toolchain.

> **Alpha.** This extension follows the toolchain `1.0.0-rc`. It needs a Koloq
> toolchain `>=1.0.0-rc.1` (*Koloq: Check Toolchain* says which one it found).

## Getting started

1. Install the Koloq toolchain and make its commands reachable: either start VS Code from
   a shell where `koloq.source` was sourced (it sets `KOLOQ_STD_BIN` and `KOLOQ_STD_LIB`),
   or set **`koloq.cliPath`** to the directory holding `koloq`, `koloq-lsp` and
   `koloq-dap`.
2. Open a folder holding a `koloq.toml` — or run **Koloq: New Package** to create one.
3. Press the ▶ button of an `.kq` editor to build and run the package, or open the
   **Testing** view to run its tests.

## The language

- **Highlighting** of `.kq` sources, string interpolation, annotations and doc-comments.
- **Language server** (`koloq-lsp`): errors and warnings as you type, completion of keywords,
  types, modules and symbols, hover with documentation, signature help, go to definition
  (into your dependencies and the standard library), find references, rename, document
  outline, and **Format Document**.
- **Quick fix** for an `import` of a package you do not depend on yet: add it to
  `koloq.toml`.
- **Snippets** for programs, modules, functions, classes (`partial class` too), interfaces,
  actors and their signals (`signal`, `emit`, `subscribe`, `handles`), reply calls (`replyto`),
  `await … within`, `try`/`catch`, `for … in`, `match`.

![A Koloq source: highlighting, and the documentation of a standard-library call on hover](https://raw.githubusercontent.com/koloq-lang/vscode-koloq/main/images/editor-hover.png)

![An import of a package the manifest does not declare, and its quick fix](https://raw.githubusercontent.com/koloq-lang/vscode-koloq/main/images/diagnostic-quick-fix.png)

## `koloq.toml`, the manifest

- Every key and table **checked as you type**, as `koloq` reads them, with the error
  placed on the key: unknown keys, wrong values, a `tag` without `git`, a build step
  naming an undeclared tool…
- **Completion** of tables and keys (each documented), of package names and versions from
  the package index, of the tags and branches of a git dependency.
- **Hover** on every key and table.
- A code lens **Lock now** when `koloq.lock` no longer matches the manifest (or set
  `koloq.package.lockOnSave`).

## The Koloq Project view

In the Explorer, **Koloq Project** shows the project — the package, or each member of a
workspace — with its
dependencies, test dependencies and tools, as `koloq.lock` resolved them: the version,
where it comes from (index, git, path, store), and its own dependencies.

- Add, remove, update a dependency; **Why is it here?**; open its `koloq.toml`.
- **Tools** (`[tool-dependencies]`): the programs a project runs, with their own locked
  graph; **Run Tool…** runs one through `koloq exec`.
- **Global libraries** a project allows (`[resolution] allow_global_libs`), with their
  file on the machine.
- Fetch and lock from the view's title bar.

![The Koloq Project view of a workspace](https://raw.githubusercontent.com/koloq-lang/vscode-koloq/main/images/project-view.png)

## Built packages (`.kqp`)

A `.kqp` is a package as `koloq` builds it, in one file ready to hand to others: a dependency
or a tool can come from one instead of its sources, and is then never compiled.

- **Koloq: Pack Package (.kqp)…** makes one (`release` by default; with its sources, or signed, as
  options), and gives its SHA-256.
- **Koloq: Release Package…** can pack the version too, and with *Publish* upload it to the
  GitHub release of its tag and add it to the package index. **Koloq: Publish Built
  Package…** does so for an archive made earlier. `koloq` takes the token from `GH_TOKEN`,
  `GITHUB_TOKEN` or `gh auth token`; the extension never asks for one.
- **Koloq: Verify Built Package…** checks an archive's files and signature, and can rebuild
  it from its sources and compare. **Koloq: New Signing Key…** makes a signing key.
- A `.kqp` opens read-only from the Explorer's menu (*Show Built Package*): its `kqp.toml`,
  its files, whether it is signed.
- In `koloq.toml`: `greet = { kqp = "https://…/greet-0.1.0.kqp", checksum = "sha256:…" }`,
  or a file relative to the package; `signer = "ed25519:…"` requires a key.
- The Koloq Project view marks them `built`, `prebuilt` (taken from the index instead of being
  compiled) and `signed`. Hover and completion work from the documentation the library
  embeds, and *Go to Definition* opens a read-only view of its API.

These need a toolchain with `koloq pack` (Koloq `3ebacb14b` or later).

## Applications (`kqapp`)

An **application** is a built package that has a program. `kqapp`, the toolchain's tool for
whoever uses one, runs and installs it with the Koloq runtime only — no compiler, no
project.

- **Koloq: Run Application…** (a `.kqp` file, a package of an index, an `https://` URL or a
  GitHub release): the variables it requires are asked — a secret in a masked input,
  never written anywhere — then it runs in a terminal.
- **Koloq: Install Application…** makes its programs your commands; the **Koloq
  Applications** view (in the Explorer) lists what is installed, with *Run*, *Update*,
  *Reconfigure…*, *Uninstall…* and *Reveal Installation*.
- `"kqp"` in a launch configuration debugs an application.

## Build, run, debug

- **Koloq: Build Project / Workspace**, **Build (Release)**, **Run Project**,
  **Run Project with Arguments…**, **Clean**, **Switch Build Profile** (also from the
  status bar), **Select Workspace Member**.
- Compiler errors land in the **Problems** view, on the right file and line, including
  the failures of build steps (`[[build.before]]`, `[[build.after]]`).
- **Tasks**: an `koloq` task type (`build`, `run`, `test`, `exec`…) for `tasks.json`, and a
  task per tool of the project.
- **Debugging** on the Koloq VM: breakpoints, stepping, call stack, variables, the
  sources of your dependencies; **Debug Project**, **Debug Current File**, or a `koloq`
  configuration in `launch.json`.
- **Compile on save** (`koloq.build.compileOnSave`).

![The debugger stopped at a breakpoint: the call stack and the local variables](https://raw.githubusercontent.com/koloq-lang/vscode-koloq/main/images/debugger.png)

## Tests

The **Testing** view lists each package's tests, as `koloq test` runs them:

- the **test programs** under `tests/` (found without building);
- the **cases** of `tests/cases.toml` — a program run with arguments, variables, files, a
  timeout, and what it must print or return, or that it must not compile;
- the **doc tests**: the examples of the documentation comments.

Run all of them, a package, or one test. A failure says why (an exit status, a timeout,
a wrong output); an output that differs from `tests/references/<name>.ref` opens as a
**diff** of the expected and actual output.

![The tests of a package, run from the Testing view](https://raw.githubusercontent.com/koloq-lang/vscode-koloq/main/images/testing.png)

`tests/cases.toml` is checked as you type, with completion and hover for every key:

```toml
[[case]]
id = "greet-fr"
program = "cli"
args = ["--name", "Ada"]
env = { GREETINGS_LANG = "fr" }

[case.expect]
stdout_text = "Bonjour, Ada\n"
```

## Documentation

**Koloq: Generate Documentation** builds the package's documentation (`koloq doc`),
in HTML or Markdown, previewed in VS Code or opened in the browser. Hover shows the
documentation of the standard library and of your dependencies.

## Assembly and compiled files

- **`.kqa`** (Koloq assembly, the frame-slot VM's): highlighting, completion of
  instructions, slots (parameters, locals, `r<k>`) and labels, hover and help for each
  instruction and its typed operations, outline, go to and rename a label or a slot name,
  formatting as `kqdis` lays it out, checks as you type.
- **`.kqo`, `.kqx`, `.kqs`, `.kqd`**: open a compiled file to see its disassembly
  (`kqdis`); a `.kqa` listing is KQA, with the operation of each instruction explained and
  its source lines one click away.

## Actor runtime files

A package's `runtime/` holds how its actors are supervised (`*.actor`) and, for a program, its
worker pools and `await` bound (`runtime.toml`). Both are checked as you type, with the
messages the VM gives, and complete their keys with their defaults; a descriptor's class leads
to its `actor class`. **Create Actor Descriptor** (a quick action on an `actor class`) writes
one with every setting commented. The *Koloq Project* view lists them under each package.

## Profiling

**Koloq: Profile Program** (the editor's Run menu, a program in the *Koloq Project* view, a
`.kqx` in the explorer) builds the release of your program, runs it under the profiler
(`koloq profile`) and opens the profile: the functions with their callers and callees, a
flame graph, the timeline, the heap, and the cost of each source line in the editor's margin.
A test runs under the profiler from the Test Explorer (*Profile*). The profiles of the project
are listed in the *Koloq Project* view; **Compare Profiles** and **Export Profile…**
(speedscope, pprof, Chrome trace…) work on any of them.

## Settings

| Setting | What it does |
|---|---|
| `koloq.cliPath` | the directory of the Koloq commands (default: `KOLOQ_STD_BIN`, else `koloq` on `PATH`) |
| `koloq.stdLibPath` | the standard library (default: `KOLOQ_STD_LIB`) |
| `koloq.build.defaultProfile` | `debug` or `release`, the profile builds start with |
| `koloq.build.offline`, `koloq.build.locked` | build offline, or refuse a lock that would change |
| `koloq.build.features` | the features to enable |
| `koloq.build.indexUrl` | the package index for registry dependencies |
| `koloq.build.compileOnSave` | build when an `.kq` file is saved |
| `koloq.package.lockOnSave` | lock when a saved `koloq.toml` no longer matches the lock |
| `koloq.languageServer.enabled` | the language server (on by default) |
| `koloq.doc.format`, `koloq.doc.includePrivate`, `koloq.doc.includeDependencies` | what the documentation holds |
| `koloq.debug.stopOnEntry` | stop at the start of `main` |
| `koloq.format.keepConsecutiveBlankLines` | blank lines *Format Document* keeps |
| `koloq.profile.*` | Profile Program: the release build or not, sampled or instrumented, the period, the heap, a timeline |
| `kqa.*` | the assembly editor: checks, colours, formatting |

## Troubleshooting

- **Installed over `nx-vscode`**: up to 0.19.1 the extension was `nxlang.nx-vscode`; it is
  now `koloq.koloq-vscode`, which VS Code does not take for an update. Uninstall the old one
  (`code --uninstall-extension nxlang.nx-vscode`): both would register the same languages
  and commands. Settings, keybindings and tasks written for the old one use the names of
  Koloq now (`koloq.*`, `kqa.*`; `nxa.*` is still read until 1.0).
- **The toolchain is not found, or too old** (a warning at start-up): set `koloq.cliPath`, or start VS Code from a shell
  where `koloq.source` was sourced. **Koloq: Check Toolchain** says what it finds.
- **`spawn koloq-lsp ENOENT`**: `koloq.cliPath` is not the directory holding `koloq-lsp`. It is the
  `bin` of a built toolchain (`devenv/koloq/bin`, with `lib` beside it); the archive of a
  bootstrap seed has neither.
- **The language server stopped**: **Koloq: Restart Language Server**; its log is in the
  *Output* panel (*Koloq Language Server*).
- **A build fails before compiling**: **Koloq: Environment Doctor** (`koloq env doctor`)
  lists what is wrong in the project's environment.
- Build output is in the *Output* panel, *Koloq Build*.
