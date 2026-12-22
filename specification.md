# Koloq Visual Studio Code Extension Specification

## 1. Objective

The goal of this extension is to provide first-class Visual Studio Code support for Koloq, a complete high-level language whose source files use the `.kq` extension.

Koloq source files are compiled by `kqc` to KQA assembly, then assembled to `.kqo` objects and linked to `.kqx` executables, `.kqs` static libraries, or `.kqd` dynamic libraries. The language supports systems programming primitives (pointers, manual memory, value/reference types), object-oriented programming (classes, inheritance, virtual/override, operator overloading), generics, extensions, structured exceptions, an actor concurrency model, FFI/native bindings, and rich doc-comments (`/# ... #/`).

The extension must support:

- Syntax highlighting for all Koloq lexical elements.
- Code completion for keywords, types, built-in values, modules, functions, fields, methods, and local declarations.
- Build commands for Koloq packages (`koloq.toml`) into `.kqx`, `.kqs`, or `.kqd` targets, through the package manager `koloq` — the single authority on the project (since 0.5.0, no standalone `kqc` mode).
- Diagnostics integration with the VS Code Problems panel (compiler and static).
- Navigation helpers for functions, classes, types, extensions, modules, and local/global declarations.
- Integration with the native Koloq Language Server (`koloq-lsp`) for diagnostics, hover, definition, references, symbols, rename, completion and signature help.
- Documentation generation and preview through `koloq doc`.
- Optional advanced language services such as formatting, compile-on-save, and run/debug support.
- Debugging adapter (DAP) integration with the native Koloq VM (`koloq-dap`).
- Doc-test runner integration (`koloq test --doc`, in the Test Explorer: 9.2 ter).
- Interactive KQO/executable binary viewer.

Only the **native** toolchain is supported: the extension drives its tools (`koloq`,
`koloq-lsp`, `koloq-dap`, ...) and nothing else.

---

## 2. Extension Identity

### 2.1 Extension Logo

The extension logo is the Koloq application icon of the website (`koloq-lang/website`, `public/brand/koloq_app_icon.svg`, drawn by `brand/src/`):
- **Symbol:** the letter `K`, a stem and a chevron with round ends, in the brand gradient: **Electric Cyan `#00F0FF` ➔ Cobalt `#0052FF` ➔ Royal Purple `#7928CA`**.
- **Container:** Dark squircle using the dark mode primary background `#0B0F19`, a soft cyan glow and a subtle `#1E293B` border, so the logo reads on a light page as on a dark one; the PNG is 256×256 with transparent corners (`icons/koloq-icon.svg`, `icons/koloq-icon.png`).

### 2.2 File Icons

The extension bundles vector file icons aligned with Section 5 of the Koloq Brand Guidelines (`doc/branding/file_icons/`):

| File | Icon | Meaning | Brand Gradient | Glyph & Symbolism |
|------|------|---------|----------------|-------------------|
| `.kq` | `icons/kq-file.svg` | Koloq source | Cyan ➔ Cobalt (`#00F0FF` ➔ `#0052FF`) | The `K` of the logo, `.KQ` tag badge |
| `.kqa` | `icons/kqa-file.svg` | Koloq Assembly source | Amber ➔ Copper (`#FB923C` ➔ `#C2410C`) | Engraved microchip with `ASM` I/O pins |
| `.kqo` | `icons/kqo-file.svg` | Koloq object file | Cobalt ➔ Blue (`#38BDF8` ➔ `#0369A1`) | Isometric 3D bytecode module cube |
| `.kqx` | `icons/kqx-file.svg` | Koloq executable | Emerald ➔ Green (`#34D399` ➔ `#047857`) | Lightning bolt & execution arrow |
| `.kqs` | `icons/kqs-file.svg` | Koloq static library | Violet ➔ Indigo (`#A78BFA` ➔ `#5B21B6`) | Packaged static archive vault |
| `.kqd` | `icons/kqd-file.svg` | Koloq dynamic library | Pink ➔ Fuchsia (`#F472B6` ➔ `#BE185D`) | Dynamic inter-process chain links |
| `.kqp` | `icons/kqp-file.svg` | Koloq built package | Gold ➔ Bronze (`#FCD34D` ➔ `#A16207`) | Sealed parcel with a checked seal (signed, checksummed) |
| `.kqa` (from `kqdis`) | `icons/kqdis-file.svg` | A disassembly written by `kqdis`: a KQA source, its own language when it starts with the header of a dynamic library (`KQD Dynamic Library Disassembly`) | Periwinkle ➔ Indigo (`#818CF8` ➔ `#4338CA`) | `0x2A` over listing lines: bytecode made readable |

The extension registers the icons in `package.json` through the `iconThemes` contribution (`icons/koloq-icon-theme.json`) as well as the language registration icon for `.kq`.

### 2.3 Extension metadata

Recommended extension values:

- **Extension name:** `koloq-vscode`
- **Display name:** `Koloq`
- **Publisher:** `koloq` (identifier `koloq.koloq-vscode`)
- **Language id:** `koloq` (TextMate scope `source.koloq`)
- **File extensions:** `.kq`; `.kqa` (KQA); `.kqx`, `.kqo`, `.kqs`, `.kqd`, `.kqp`, `.kqprof`; `koloq.toml`, `koloq.lock`
- **File type description:** `Koloq`

### 2.4 Package categories

The extension should use these VS Code marketplace categories:

- `Programming Languages`
- `Linters`
- `Formatters`
- `Debuggers`
- `Machine Learning` (if code-lens/symbol embeddings are added later)

---

## 3. Functional Scope

### 3.1 Minimum viable product (Version 0.1.0)

The first usable version (v0.1.0) provides a complete language support experience powered by the LSP server (`koloq-lsp`):

- `.kq` language registration and artifact file icons (`.kq`, `.kqa`, `.kqo`, `.kqx`, `.kqs`, `.kqd`).
- Syntax highlighting based on the Koloq TextMate grammar (keywords, types, literals, comments, annotations, operators, string interpolation `{expr}`, raw strings `r"..."`).
- Bracket matching and brace autoclosing (curly, round, square, angle, and `/# #/` doc-comments).
- Line, block, and doc comment toggling (`//`, `/* */`, `/# #/`).
- Code snippets for common constructs (`program`, `module`, `fn`, `export fn`, `class`, `partial class`, `actor class`, `struct`, `enum`, `if`, `for`, `while`, `try`, `match`, `extension`), the interfaces (`interface`, `actor interface`, `class implements`), `exclusive class`, `partial actor class`, the signals (`signal`, `emit`, `subscribe`, `unsubscribe`, `handles`), the reply calls (`replyto`, its handler), `await … within`, `scheduleAt`, `os.signal`, a sum type (`sumtype`), a match on its cases (`matchcase`) and `using`.
- **LSP-First Integration (`koloq.doc.lsp.server`)**: Complete `vscode-languageclient` integration connected to `koloq-lsp` providing:
  - Completion for keywords, types, and members.
  - Hover previews with Markdown rendering for symbols, types, and doc-comments.
  - Signature help for function calls.
  - Live diagnostics via LSP.
- **Automatic Environment Resolution**: the toolchain is found from `koloq.cliPath`, then `KOLOQ_STD_BIN`, then `PATH` (9.3.1).
- Command `Koloq: Restart Language Server`.

### 3.2 Recommended full version (Versions 0.2.0 & 1.0.0)

The complete version adds build orchestration, documentation, and debugging:

- **Build & Package Management (`koloq`)**: Full support for `koloq.toml` manifest, `koloq.lock` lockfile, `koloq build`, `koloq run`, `koloq test`, and `koloq env`.
- ~~Standalone compilation fallback via `kqc`~~ (removed in 0.5.0: everything goes through `koloq`).
- Problem matcher for compiler output and VS Code Task Provider for `koloq`.
- Compile-on-save support (`koloq.build.compileOnSave`).
- **Documentation**: generate HTML documentation with `koloq doc`, open a webview preview panel, and browse generated docs.
- **Debugger (DAP)**: Debug Adapter Protocol integration for the native Koloq VM (`koloq-dap`) with breakpoints, step-by-step execution, and stack/variables inspection.
- **Doc-test runner**: VS Code `TestController` API integration for `koloq test --doc`.
- **Interactive KQO/Executable binary viewer**: Custom editor for `.kqo` and `.kqx` artifacts.

---

## 4. Language Grammar Requirements

### 4.1 File recognition

The extension must associate the `.kq` extension with the `koloq` language id.

Example language contribution:

```json
{
  "id": "koloq",
  "aliases": ["Koloq", "nx"],
  "extensions": [".kq"],
  "configuration": "./language-configuration.json"
}
```

### 4.2 Source of truth

Syntax highlighting should be based on the authoritative grammar in `doc/lang/guide/appendix-a-grammar.md`, the keyword list in `doc/lang/guide/appendix-b-keywords.md`, and the keyword table of the compiler's lexer in `toolchain/kqtc/frontend/token/kinds.kq`.

### 4.3 Token categories

The grammar must distinguish these categories:

- **Comments:** line (`//`), block (`/* */`), and doc (`/# ... #/`).
- **Keywords:** `program`, `module`, `import`, `export`, `required`, `var`, `val`, `const`, `static`, `fn`, `struct`, `enum`, `class`, `typedef`, `typealias`, `extension`, `operator`, `init`, `if`, `else`, `while`, `for`, `in`, `match`, `try`, `catch`, `finally`, `throw`, `rethrow`, `from`, `return`, `yield`, `break`, `continue`, `await`, `async`, `within`, `replyto`, `new`, `cast`, `is`, `isfrom`, `and`, `or`, `not`, `self`, `super`, `extends`, `virtual`, `override`, `private`, `protected`, `actor`, `spawn`, `future`, `mov`, `clone`, `global`, `true`, `false`, `nil`, `_`.
- **Type keywords:** `int8`, `int16`, `int32`, `int64`, `uint8`, `uint16`, `uint32`, `uint64`, `float`, `float32`, `float64`, `bool`, `char`, `string`, `array`, `tuple`, `map`, `variant`, `pointer`, `iterator`, `fn`, `future`.
- **Type family keywords:** `int`, `signed`, `unsigned`, `float`, `numeric`.
- **Literals:** integers, hex (`0x`), binary (`0b`), floats, strings, raw strings, chars, `true`, `false`, `nil`.
- **Operators:** arithmetic (`+`, `-`, `*`, `/`, `/:`, `%`), bitwise (`&`, `|`, `^`, `~`, `<<`, `>>`), logical (`and`, `or`, `not`), comparison (`==`, `!=`, `<`, `>`, `<=`, `>=`), assignment (`=`, `+=`, `-=`), type tests (`is`, `isfrom`), ternary (`?`), range (`..`), indexing, slicing, call, member access, actor messaging (`await`, `async`), address-of (`&`), dereference (`@`), increment/decrement (`++`, `--`).
- **Punctuation:** `,` `:` `;` `(` `)` `{` `}` `[` `]` `<` `>` `|` `.` `=` `->` `#`.

> All concrete symbol tokens are defined in `KoloqToken.symbols` (`token.py`): `=`, `+`, `-`, `!`, `*`, `/`, `/:`, `%`, `==`, `!=`, `<`, `>`, `<=`, `>=`, `&`, `|`, `^`, `~`, `..`, `<<`, `>>`, `,`, `;`, `:`, `.`, `(`, `)`, `{`, `}`, `[`, `]`, `->`, `?`, `@`, `++`, `--`, `+=`, `-=`, `await`, `async`.
- **Annotations:** `#native(...)`, `#extern(...)`, `#kqc_def(...)`, `#require(...)`.
- **Identifiers:** variable, function, type, module, field, and method names.
- **Imports:** `import <module>` and `import <module> as <alias>` (spec 12.2 rule 5): the
  module and its alias are namespaces, `as` a keyword of the import line only (it is not
  reserved elsewhere); `module <name>` and `program <name>` name a namespace too.
- **Classes in pieces:** `partial` before `class` or `actor class` (spec 8.12, `export partial
  actor class Name`) is a declaration keyword; it is no reserved word, an ordinary name
  anywhere else (`var partial = 1`). koloq-lsp completes it with the other keywords; the pieces
  of a class are one class to it (definition, references, hover across the unit's files).
- **The contextual words of the 1.0 language** (spec 1.3 rules 3 to 5): `exclusive` before
  `class` (8.15), `transient` before `var`/`val` (8.14), `interface` and `actor interface` where a
  declaration starts (15.1, 15.7), `implements` in the head of a class or an extension (15.3),
  `signal` before a signal's name in a class body, `emit`, `subscribe` and `unsubscribe` at the
  start of a statement, `handles` after a method's parameters (11.13); each is a name
  elsewhere (`var interface = 1`). The head of a type declaration is one rule, to its `{`.
  Besides: a method named after its interface (`fn CartApi.total`, `fn Ordered<Weight>.rank`,
  `super.CartApi.total()`, 15.3 rules 6 and 9), `operator <symbol>` (8.9, 15.10), the
  constraints `is not exclusive` and `is actor interface` (3.10, 15.9). `within` and `replyto`
  are reserved (11.3 rule 7, 11.8). Tested through VS Code's own TextMate engine
  (`src/test/suite/tokenize.ts`), on single lines and on `test-fixtures/forms/forms.kq`.

### 4.4 Comments

Highlight three comment forms:

- `//` line comments.
- `/* */` block comments.
- `/# #/` doc comments.

Doc comments must be highlighted in a way that distinguishes them as documentation, and Markdown content inside them should be optionally rendered (e.g. in hover previews). fenced ` ```koloq ` blocks in doc comments are compilable and should be marked/syntax-highlighted as Koloq code.

### 4.5 Strings and interpolation

Support syntax highlighting for:

- Double-quoted strings with embedded `{expression}` placeholders.
- Optional format specifiers: `{value:fmt}`.
- Raw strings: `r"..."`.
- Character literals: `'a'`, `'\n'`, etc.
- Escape sequences inside strings and chars.

### 4.6 Numbers

Support:

- Decimal integers.
- Hexadecimal integers (`0x...`).
- Binary integers (`0b...`).
- Floating point (`3.14`, `1e-3`).

### 4.7 Operators and precedence

The operator precedence table is in `doc/lang/guide/appendix-c-operator-precedence.md`. The grammar should highlight all operators, and the extension should optionally use this table for formatting decisions (indentation hints around multi-line expressions, not semantic interpretation unless a formatter is built).

### 4.8 Annotations

Annotations are one-line directives that precede a declaration and look like:

```koloq
#native(function="sqrt", id=0x0001)
#extern(function="abs", key="__koloq_math_abs")
#kqc_def(type="exception_root", key="Exception")
#require(library="base.kqs")
```

The grammar should highlight the `#` marker and the annotation name, and optionally the `key=value` pairs. The extension may provide hover for annotation names and completion for `native`/`extern`/`require`/`kqc_def` after `#`.

---

## 5. Code Completion

### 5.1 Keyword completion

In statement and expression contexts, the extension must propose keywords from `appendix-b-keywords.md`:

- Declarations: `program`, `module`, `import`, `export`, `required`, `var`, `val`, `const`, `static`, `fn`, `struct`, `enum`, `class`, `typedef`, `typealias`, `extension`, `operator`, `init`.
- Control flow: `if`, `else`, `while`, `for`, `in`, `match`, `try`, `catch`, `finally`, `throw`, `rethrow`, `from`, `return`, `yield`, `break`, `continue`, `await`, `async`.
- Type/OO keywords: `new`, `cast`, `is`, `isfrom`, `self`, `super`, `extends`, `virtual`, `override`, `private`, `protected`.
- Actor/concurrency: `actor` (a keyword only before `class`, elsewhere an identifier), `spawn`, `future`, `mov`, `clone`.
- `constructor` is an identifier like any other.
- Literal keywords: `true`, `false`, `nil`.
- Type families: `int`, `signed`, `unsigned`, `float`, `numeric`.
- Built-in types: `int8`, `int16`, `int32`, `int64`, `uint8`, `uint16`, `uint32`, `uint64`, `float32`, `float64`, `bool`, `char`, `string`, `array`, `tuple`, `map`, `variant`, `pointer`, `iterator`, `fn`, `future`.

### 5.2 Type completion

In type contexts (after `:` or in `cast<T>` / generic instantiations), propose:

- Primitive types: `int8`, `int16`, `int32`, `int64`, `uint8`, `uint16`, `uint32`, `uint64`, `float`, `float32`, `float64`, `bool`, `char`.
- Composite types: `string`, `array<T[, N]>`, `tuple<T, ...>`, `map<K, V>`, `variant<T, ...>`, `pointer<T>`, `iterator<T>`, `future<T>`, `fn(...) -> T`.
- Type families: `int`, `signed`, `unsigned`, `float`, `numeric`.
- User-defined types visible in scope: `struct`, `enum`, `class`, `typedef`, `typealias`.
- Generic instantiations: `Array<int32>`, `map<string, int32>`, etc.

### 5.3 Module completion

After `import`, propose known module names in the workspace and standard library paths. The extension should also offer module names in qualified expressions after `module_name.`.
After an import's whole path (`import encoding.json `), koloq-lsp offers `as`; after `as`, nothing
(a new name). An alias completes as its module does (`out.` after `import io as out`).

### 5.4 Symbol completion

After `.` on a value of user type, the extension should propose accessible members:

- Fields and methods of `struct`, `class`, `enum`, and `typedef`.
- Methods contributed by `extension` (if resolvable).
- Static members accessed through a type name.

For `import`/`qualified access`, propose exported symbols from the target module.

### 5.5 Snippet completion

The extension should provide snippets for common constructs:

- `program` — program with `main`.
- `module` — module skeleton.
- `fn` — function declaration.
- `class` — class declaration.
- `actor` — actor class declaration.
- `await`, `async` — an actor message; `all_responses`, `first_response` — several futures;
  `await within` — a bounded wait; `replyto`, `reply handler` — a reply call and its method;
  `scheduleAt` — a timer at an instant.
- `interface`, `actor interface`, `class implements` — interfaces; `exclusive class`,
  `partial actor class`.
- `signal`, `emit`, `subscribe`, `subscribe from`, `unsubscribe`, `handles` — the signals of
  actors.
- `on_os_signal`, `os.signal.notify` — an OS signal routed to an actor (`os.signal`).
- `struct` — struct declaration.
- `enum` — enum declaration.
- `if` — `if` statement.
- `for` — `for` loop.
- `while` — `while` loop.
- `try` — `try/catch/finally`.
- `match` — `match` statement.
- `extension` — extension block.
- `main` — `fn main() { ... }`.

### 5.6 Completion triggers

Trigger characters must include:

- `.` for member/method completion.
- `:` and `->` for type completion.
- `#` for annotation completion.
- `<` and `>` for generic type completion.
- `(` and `,` for signature-aware completion.

**Words.** The `wordPattern` of `language-configuration.json` ends a word at a dot: VS
Code filters the completion items by the word before the cursor, so after `x.` or `io.`
the word is empty and every member is shown. The same word is what a double-click,
Ctrl+D and the whole-word search take: `shop.sell` is two words; a number keeps its
point (`3.14`).

---

## 6. Hover Provider

The hover provider must show useful documentation for:

- Functions and methods.
- Classes, structs, enums, typedefs, typealiases.
- Extensions and their methods.
- Variables and constants.
- Keywords and type names.
- Annotations.

For functions, hover content should include:

- Signature.
- Doc-comment summary and description.
- `@param` and `@returns` tags.
- `@throws` tags.
- `@deprecated` and `@since` tags.
- `@example` snippets (rendered as code blocks, optionally with `nx` highlighting).

The LSP server already implements `textDocument/hover` and renders Markdown via `render_hover`. The extension should consume this and optionally append a link to the generated documentation site when `koloq.docs.baseUrl` is configured.

On the path of an `import`, koloq-lsp says where the library comes from, as `koloq` places it
for the document's package (spec koloq 2.8): a module of the package, a dependency with
its locked version, the standard library, or a global library with its file and whether
the package may use it (0.11.0, guide H.3). On an import alias, in its import or a use
(`out` of `out.println`), the same, preceded by ``imported as `out` ``.

---

## 7. Signature Help

Signature help must activate after:

- Typing `(` after a function/method name.
- Typing `,` inside an argument list.
- Typing `<` after a generic function/class name (for generic signature help).

Signature help must display:

- All overloads of the function.
- The active overload and parameter.
- Parameter names and types.
- Doc-comment text for the active parameter (from `@param`).
- Return type.

The LSP server implements `textDocument/signatureHelp` with `triggerCharacters: ["(", ","]`. The extension should pass these triggers through.

---

## 8. Diagnostics

### 8.1 Compiler diagnostics

The compiler's errors reach the extension two ways: live, from `koloq-lsp` (8.5), which runs
the same analysis as `kqc`; and from the output of `koloq build` / `run` / `test` (which
drive `kqc`), parsed into the Problems panel; the build before a debug session reads
koloq's structured (JSON) diagnostics instead (8.2). The doc-comment warning level
(`--warn-doc`) is the manifest's `warn-doc` setting (9.8).

### 8.2 Error output format

The toolchain prints a diagnostic with the file's path, its line and its column (1-based):

```text
/path/src/main.kq:6:9: error[KQC-E240]: Invalid assignment      kqc (also inside koloq's report)
error: /path/koloq.toml:6:24: dependency 'log': ...             koloq, a manifest's error (spec koloq 1.5)
```

koloq names the package's own files, never the copies it compiles. The extension turns
these lines into diagnostics — file, line, column, severity (`error`, `warning`, `info`),
code (`KQC-E240`), message — with `parseCompilerOutput` (`src/build/diagnostics.ts`) for
the build before a debug session, and with the problem matchers of 10.4 for the tasks. The
former `file.kq(line:column): message` is still read.

The build before a debug session asks koloq for events (`--json`, spec
koloq 6.10) and puts its `diagnostic` events that name a file in the Problems panel —
warnings included, which the text only shows with `-v`; with a koloq older than the
option it runs again without it and reads the text. The tasks keep the human format in
their terminal, read by the problem matchers.

### 8.3 Static diagnostics

The extension should also provide lightweight static diagnostics without invoking the compiler:

- Unclosed string or char literal.
- Unmatched braces/parentheses.
- Unterminated doc comment.
- Duplicate symbol names in the same scope.
- Unknown `import` module.
- Unknown `native`/`extern` id or key.
- Missing `main` in a `program`.
- Suspected `return` outside a function.

### 8.4 Diagnostic refresh policy

Diagnostics should refresh:

- On save.
- On explicit compile command.
- Optionally while typing with debounce.

Recommended debounce for live diagnostics:

```text
500 ms
```

### 8.5 Language server diagnostics

Diagnostics are pushed by `koloq-lsp` via `textDocument/publishDiagnostics`, as the user types: the errors and warnings `kqc` reports for the same text (source `kqc`, with their codes) and the doc-comment checks at level `basic` (source `koloq-doc`). Build output from `koloq` fills a separate collection (`koloq-compiler`).

---
## 9. Build and Package Management (`koloq`)

### 9.1 Architecture: `koloq` is the single authority

Since 0.5.0, every build, run, test and documentation goes through the package manager
`koloq`, activated whenever a `koloq.toml` manifest is found from the active file or the
workspace folder. `koloq` owns the project model: dependencies from git, path or registry,
the lockfile (`koloq.lock`), the store (`~/.koloq`), profiles (`debug`, `release`),
features, workspaces, and the artifacts in **`target/<profile>/`**. The extension invokes
it and renders its results; it does not guess toolchain paths nor compile files on its own.

```mermaid
graph TD
    A[VS Code Editor] --> B{koloq.toml found?}
    B -- Yes --> C[koloq]
    B -- No --> D[Offer: Initialize Package]
    C --> C1[Task Provider 'koloq']
    C --> C2[Build / Run / Test / Doc Commands]
    C --> C3[Status Bar Controller]
    C --> C4[Problem Matchers $koloq, $kqc]
    C --> C5[Debugger: koloq run --print --json]
```

### 9.2 Package Commands (`koloq`)

The extension contributes the following commands for package development:

- `Koloq: Build Project / Workspace` (`koloq.package.build`):
  Runs `koloq build` using the configured profile. In a workspace root (`[workspace]`), builds all workspace members into `target/<profile>/`.
- `Koloq: Build Project (Release)` (`koloq.package.buildRelease`):
  Runs `koloq build --release` producing optimized artifacts in `target/release/`.
- `Koloq: Run Project` (`koloq.package.run`):
  Runs `koloq run`, executing the package's `.kqx` target via `kqvm`.
- `Koloq: Run Project with Arguments...` (`koloq.package.runWithArgs`):
  Asks for the program's arguments (the last ones offered again; quotes group, a
  backslash escapes), remembers them for the package — and the member — in the
  workspace state, and runs `koloq run -- <arguments>`. Run and Debug (a launch
  configuration without `args`) then use them.
- `Koloq: Select Workspace Member` (`koloq.package.selectMember`, also a click on the
  package in the status bar): the member build, run and test act on (`-p`), from
  `koloq metadata`; *Automatic*, the default, takes the active file's member.
- `Koloq: Run Tests` (`koloq.package.test`):
  Runs `koloq test`, including `[test-dependencies]` and executing the test target.
- `Koloq: Clean Project` (`koloq.package.clean`):
  Asks what to clean — everything (the target directory and `.koloq/`), the active
  profile, the documentation, `.koloq/`, or in a workspace one member (`-p`, the members
  from `koloq metadata`) — shows what would go with its sizes (`koloq clean --dry-run`)
  in a modal confirmation, which says so when it includes run-time data (`data/`), then
  runs `koloq clean … --data`. Nothing is removed unless confirmed (spec koloq 6.20).
- `Koloq: Update Lockfile` (`koloq.package.lock`):
  Resolves dependencies and writes/updates `koloq.lock`.
- `Koloq: Environment Doctor` (`koloq.package.envDoctor`):
  Executes `koloq env doctor` to verify toolchain presence (`kqc`, `kqa`, `kql`, `kqvm`), lockfile validity, and store integrity, displaying findings in the `Koloq Build` output channel.
- `Koloq: Show Dependency Tree` (`koloq.package.tree`):
  Executes `koloq tree` to print the full dependency DAG.
- `Koloq: Write OpenRPC Document` (`koloq.package.openrpc`):
  Runs `koloq openrpc --profile <active profile>` (`-p <member>` in a workspace; spec koloq
  6.35) in *Koloq Build* and opens the document it wrote (`Wrote <file>`). A package
  without `schemas = true` gets an error with *Add schemas = true*, which writes the key
  under `[package]` of the nearest `koloq.toml` and runs it again; a package that exports no
  actor interface gets koloq's warning.
- `Koloq: Check Interface Contract` (`koloq.package.contractCheck`):
  Runs `koloq contract check` (spec koloq 6.34) as a task: the package's actor interfaces
  against the highest published version at or below its own.
- `Koloq: Switch Build Profile` (`koloq.package.selectProfile`):
  Presents a QuickPick to switch active build profile (`debug` vs `release`).
- `Koloq: Initialize Package` (`koloq.package.init`):
  Scaffolds a `koloq.toml` and `main.kq` (or `lib.kq`) in the active directory with language (`nx` / `kqa`) and library flags.
- `Koloq: New Package` (`koloq.package.new`):
  Scaffolds a new package in a specified directory via `koloq new <dir>` with language and application/library target prompts.
- `Koloq: Add Dependency...` (`koloq.package.add`; also `+` in the Packages view and in the
  title bar of a `koloq.toml`), `src/packages/addWizard.ts`. In a workspace, first the
  member (the one chosen in the status bar, or the active file's, offered first); then
  where from: *the package index* (`koloq search --json`, then the versions of `koloq info
  --json`, highest first: the version chosen is the requirement, `--version`), *another
  member* not yet a dependency (`--path`, relative), *a git repository* (the URL, then its
  tags — highest version first — and branches read by `git ls-remote`, or a commit,
  `--rev`; the name proposed from the URL), *a local folder* (folder picker; the name read
  from its `koloq.toml`). Last, a multi-select: *Test dependency* (`--test`), *Optional*
  (`--optional`), and the features the dependency declares (`--features`), read from the
  member's or folder's manifest or from `koloq info <name>@<version>`. It runs `koloq add
  … -p <member> --json` (which locks), prints it in *Koloq Build* and says what was
  added.
- Quick fix of an unresolved `import foo` (`KQC-E301`, from koloq-lsp or a build;
  `src/packages/importFix.ts`): *Add dependency `foo` (workspace member)* when another
  member is named `foo`, *Add dependency `foo` <latest> (package index)* when the index
  holds it — the first part of `foo.bar` is the package — else *Add a dependency for
  `foo`…*, the wizard. The fix runs `koloq add` as the wizard does. When `foo` is a test
  dependency of the file's package, the only fix is *Move `foo` to [dependencies]*:
  `koloq remove foo`, then `koloq add foo` without `--test`, with the same source,
  `optional` and `features`, read from the entry (put back as it was if the add fails).
- `Koloq: Release Package...` (`koloq.package.release`, `src/packages/release.ts`): `koloq
  release` (spec koloq 6.15). The member in a workspace; *patch* / *minor* / *major* (each
  with the version it gives) or another version; options *Push*, *Publish* (implies
  Push), *Skip the tests*, *Allow no tests*. It runs `--dry-run` first — its checks
  (clean tree, lock, tag) fail before anything is written — then shows the plan
  (`Releasing <name> <old> -> <new> (tag …)`) in a modal confirmation saying what will
  be committed, tagged, pushed, published; only *Release* runs it.
- `Koloq: Remove Dependency`, `Koloq: Update Dependency`, `Koloq: Why Is It Here?`
  (`koloq.packages.removeDependency`, `updateDependency`, `why`): on a dependency of the
  Packages view, or from the palette with a QuickPick of the dependencies of every member
  (`koloq metadata`: the version locked, the source, `test`, the member). Remove asks for a
  confirmation and runs `koloq remove <name> [-p <member>]`. `koloq.package.remove`, the
  former command, opens the same list.

### 9.2 bis The Koloq Project view (0.7.0)

An Explorer view, shown when the folder holds a `koloq.toml`, fed by `koloq metadata`
(spec koloq 6.21): the state of the lock when it is not in sync (a node that runs
`koloq lock`), then each package of the project (the root, the workspace members) — its
version and targets; under it its dependencies — the version `koloq.lock` holds, the
source, `test` / `optional` — and under each what it depends on, as the lock records it.
A dependency not locked, or that the lock would change, shows a warning. Actions: on a
dependency, *Update* (`koloq update <name>`), *Remove* (`koloq remove <name> -p
<member>`, after a confirmation), *Why Is It Here?* (`koloq why`), *Open Its koloq.toml*
(a path dependency); in the title, *Add Dependency*, *Lock Dependencies* (when the lock
is out of date), *Refresh*; in its menu, *Clean Project…* and *Fetch Dependencies*
(`koloq fetch`). The view follows the changes of `koloq.toml` and `koloq.lock`.
On a package (2026-11-10, asked by the user): *Build*, and on a package with a program
*Run*, *Debug* and *Profile Program*, each on that package (`koloq` in its directory, `-p
<member>` in a workspace; Debug as *Debug Project* on its directory); *Clean…* its files
(`koloq clean`, `-p <member>` in a workspace), after the list of what goes and a
confirmation.

**Global libraries** (0.11.0, spec koloq 2.8): after its dependencies, a package shows the
global libraries its sources import (`metadata`'s `global_libs`) — `geometry · global ·
KOLOQ_LIB_DIR` — with what `koloq.lock` says of their file (`globals`): nothing when it is
the one locked, `changed`, `missing` or `not locked` with a warning. The tooltip gives the
file, the checksum locked, and whether the package allows them. Actions: *Why Is It
Here?* (`koloq why`), *Reveal Global Library File*. Nothing is shown for a package that
imports none.

**Tools** (0.11.0, spec koloq 2.14): after its global libraries, a package
shows its `[tool-dependencies]` (`metadata`'s `tools`) — `gen · tool · 1.2.0 · ../gen`, a
warning when not locked — and below each tool its own locked graph (the entries of
`locked` marked `tool`, under `locked_tools`), never mixed with the project's. The
tooltip gives the source, the locked commit, which build steps run it, its program.
Actions: *Run Tool…* (inline too) asks the arguments on one line and runs `koloq exec
[-p <package>] <tool> -- <args>` as a task in the package's directory; *Why Is It
Here?* (`koloq why <tool>`: the packages that declare it). A virtual root's tools
(`root_tools`) are not shown yet.

The task provider gives one `koloq: exec <tool>` task per tool a package declares
(`exec <tool> (<package>)` in a workspace), run in that package's directory; a
`tasks.json` task `{ "type": "koloq", "command": "exec", "tool": "gen", "args": [...] }`
passes its arguments after `--`. A build step that fails, or writes nothing it declares,
is reported by koloq at the step's `[[build.before]]` / `[[build.after]]` header of
`koloq.toml` (spec koloq 6.11): the Problems panel shows it there, from a build command
or from a task (`$koloq`).

After each refresh, in the background, `koloq env doctor --json` says which locked
packages are not in the store (or no longer match their checksum): those show *not
fetched* / *corrupted in the store* with a warning, and a node at the top runs *Fetch*.
A lock that cannot be checked offline (`unknown`: a dependency neither in the store nor
in a local clone) offers *Fetch* too, here and in the code lens of `koloq.toml`.

**The lock is checked, never written, on save.** Each save of a `koloq.toml` runs `koloq
lock --check --json` (offline, writes nothing). When the lock no longer matches, a code
lens over the first dependency table says so — `koloq.lock is out of date (+extra -old
~util) — Lock now` — and *Lock now* runs `koloq lock` in that project, then checks again.
`build`, `run`, `test` and *Add Dependency* lock anyway. The setting
`koloq.package.lockOnSave` (default `false`) locks at once on a drift instead.

### 9.2 ter The Test Explorer (0.8.0)

VS Code's *Testing* view, fed by `koloq test --json` (spec koloq 6.10,
*Test events*; `src/testing/`). Per package (each member of a workspace), its **test
programs** — the `.kq` files of its tests directory (`tests_dir` of `koloq metadata`),
found without building, each opening its file — and, under *Doc tests*, its **doc tests**:
the examples of its documentation comments (spec koloq 6.13), listed by the first run,
named by what they document, each opening the documented declaration. Running a package
runs `koloq test [-p <member>]`; one test, `koloq test <name>`; the doc tests alone,
`--doc`; with the profile of the status bar. Results come as koloq reports them: a
failed test shows what the program wrote, a test that did not compile kqc's message
(and, for a doc test, the declaration it documents); a package that does not build
marks its tests errored with the build's error. Cancelling stops koloq. Adding or
removing a `.kq` file discovers the tests again; *Refresh* too.

**Cases and references (0.11.0).** `references/` and `fixtures/` of the tests directory
hold no test program. Under *Cases*, the cases of `tests/cases.toml` (test cases
specification, §6), listed by the first run, each opening its `[[case]]` header. A whole
run drops a program koloq does not run on its own (named by a case, without a
reference). A failure shows the engine's report (`status` and `detail` of the
`test-result` event) — a timeout, an exit status the case does not expect — and an output
that differs from the reference or the case's text is a diff of the expected output
(`expected`) and the program's.

**`cases.toml` (0.11.0).** A file named `cases.toml` is the language `koloq-cases`
(`src/testing/casesFile.ts`): TOML colouring, and, as koloq reads it (spec koloq chapter
8), checks as you type — an unknown key, a program that is not a test program, a missing
file, a name given twice, `[build]`/`build`/`kqc_flags` in a package — placed on the key;
completion of the keys of `[[case]]` and `[case.expect]` (each documented), of the
headers, of a `program` among the test programs, of `compile = "fail"` and
`code = "nonzero"`; hover on keys and headers. A `cases.toml` in a `programs/` directory
is a toolchain suite's (test cases specification): its own keys are accepted there.

**`config.toml` (0.17.0).** `~/.koloq/config.toml` (a file `config.toml` in a directory
`.koloq`), the machine's configuration koloq and kqapp share (koloq 7.4, kqapp 5.3), is the
language `koloq-config` (`src/manifest/config.ts`): TOML colouring, and, as koloq reads it,
checks as you type: `format = 1`, an unknown table or key, a token written in it, `http`
that does not end with `/`, `ssh` that is not an `ssh://` URL ending with `/`, `http` and
`ssh` together, `signers` and `require-signature` without each other, an `[auth."<host>"]`
without exactly one of `token-env`, `token-command`, `netrc = true`, `[policy]` with a key
other than `files` or a file that is not a `.policy.toml` (7.4 rule 4); completion of the
headers (`[index.<name>]`, `[auth."<host>"]`, `[oci]`, `[policy]`) and of the keys of each table, `url`,
`http`, `ssh`, `require-signature` and `signers` of an index (each documented); hover on keys
and headers.

**`*.policy.toml` (0.20.0).** A compilation policy, `<name>.policy.toml` (the language
specification, chapter 16; `koloq` 2.17), is the language `koloq-policy`
(`src/manifest/policy.ts`): TOML colouring, and checks as you type with the compiler's
messages, each a diagnostic `KQC-E377` where the compiler would stop at the first: `format`,
`name`, `about`, an unknown key; `[code]` (`default`, `deduce`); a `[[code.rule]]` (its target
a dotted name, `*` only at the end; its effect `allow`, `host`, `deny` or `replace`; the
message of a refusal, the `use` of `replace`; its `exceptions`); the closed vocabulary of
`[[code.construction]]` (`module-var`, `nondeterministic-val-initializer`), `[[code.type]]`
(`pointer`) and `[[code.conversion]]` (`int-to-pointer`); the requirements of
`[[code.derived]]` (`no-frozen-fields` among them) and the keys of `[[code.exports]]`; and, as `koloq` reads it, `[packages]`
(`koloq` 2.18): `when`, `[packages.licenses]` with its exceptions, `[packages.sources]`,
`[packages.signers]`, `[[packages.ban]]`, `[packages.duplicates]`, `[packages.yanked]`,
`[[packages.binary]]` (2.17 rule 6), `[packages.advisories]` reserved; a license is not looked
up in the SPDX License List there, `koloq` does that. Completion of the headers, of the keys of each table not yet written,
of the effects, of the vocabulary and of a target or an exception among the modules of the
standard library (its `.kqs`); hover on headers, keys, effects and notions. A target is not
looked up in the libraries: `kqc --check-policy` does that.

**Configuration schemas (0.20.0).** A schema of the standard library,
`$KOLOQ_STD_LIB/policy/<name>.schema.toml` (`koloq` 2.19), describes tables `koloq` does
not know (`src/manifest/extschema.ts`, `extschemaEditor.ts`):
- **its file** is the language `koloq-schema`: checked as `koloq` reads it, every problem
  where the reader stops at the first (`format`, `name` the file's name, `[applies]`,
  `[[file]]`, `[[table]]`, `[[table.key]]`, the closed lists of types, families and named
  checks; a key `<name>` typed by `names`, `extends` on a table `koloq` or the VM knows, the
  type `published`, `[applies] files` naming a `[[file]]`), its headers, keys and values completed, its keys and types documented on hover;
- **a manifest and a descriptor** are checked against the schemas that apply to their
  package (one of `[applies] tables` in its `koloq.toml`, or one of its `modules` imported by
  its sources; a schema whose `alone` tables only are written judges those alone), with
  `koloq`'s messages: a table
  nobody knows (with *did you mean*), a key, a type, a value, a bound, `required`, `with`,
  `without`, `one-of`, a segment or a key the author names against its type; a table only a
  schema that does not apply describes is a warning. A table `koloq` or the VM knows that a
  schema `extends` has the keys it describes checked, the others left to them. A `.toml` file
  of the package that a schema governs (`[[file]]`) is checked whole, by the schemas that apply
  to the package and by those whose `[applies] files` names its kind, its presence enough. A
  described table's header and keys are documented on hover (its `about`, its type, bounds,
  default, conditions), its keys not yet written completed. The schemas are read again when
  their files change. `for` and `reference`, which read what the package compiles (its
  classes, interfaces, functions), are checked by `koloq build` after compiling; the editor
  reads their form (a `reference` a table: `check`, `key`, `kind`, `of`, `signature`;
  `[applies] published-as`: `table`, `class`, `kind`).

**The schema format of D55 (koloq T393, KAM annex A.1).** The editor reads and checks, as
`koloq` does (`pkg/extschema/schema.kq`, `check.kq`):
- **codes**: `code` on a `[[table]]`, a `[[table.key]]`, a `reference` or an entry of
  `values-with`, and `[applies] codes` (`unknown-table`, `unknown-key`, `common`), each
  `<PREFIX>-<letter><digits>`. An error that has one shows it as the diagnostic's code
  (`KAM-E102`, beside the source in the Problems view and the hover), its message `koloq`'s;
- **`unique`** on an array table: an element whose key repeats another's is refused (the
  name `cart` is already declared at line 9, the `common` code), and the messages of an
  element name it: `[[bus.actor]] name = "cart": …`;
- **conditions** (`with`, `required`, `values-with`, a reference's `with` and `keyed`): `key`
  (`../<key>` for the table that holds it) or `manifest = "<table>[.<key>]"` (`package.targets`
  not written is a program), with `is` and `is_not` a value or a list, `has` and `has_not` in
  an array, or `written = false`; `required` as conditions; `values-with`, a value allowed only
  where its conditions hold; `with` and `message` on a table, and on a table of `koloq`'s
  manifest (`[env]`), which a schema describes by them alone;
- **`route`**, the one named check made before compiling: a parameter named twice, a member of
  an interface the name does not expose, `{key}` required where `keyed` holds and refused
  elsewhere; `order = "increasing"`; `published-as` on an array table; the types `class` and
  `function` named relative to the package's module (`store.Basket`, `make`).

**The checks of security.toml (koloq T399).** `[[file]]` takes `needs = { any = [...], code =
…, message = … }`, `any` a non-empty list of `"published-name"` and `"exported-interface"`,
`code` and `message` required, nothing else; `koloq build` checks it after compiling. The named
checks `published-by-package` and `interface-of-package` are read; `published-by-package` is
made before compiling, as `koloq` makes it: `"kam:<name>"` a name the manifest publishes (by
`published-as`, any kind), `"kam:<prefix>.*"` covering one, a package that publishes none told
where the value belongs. `interface-of-package` reads the code: `koloq build`'s. A published
name and a target are written `kam:` (`ext:` for a target), a value written `cnx:` told so.
`test-fixtures/t399-std` holds the schemas of that branch (2980b0d).

**Values from the package's code (koloq T413).** After `key = ` in a described table of
`koloq.toml`, a key whose `reference` reads the code is completed from koloq-lsp's
`koloq/actorClasses` (koloq-lsp 1.4, the package's sources as they are, not built;
`manifest/actorClasses.ts`): `class-in-package` the classes (`kind = "actor"`: the actor
classes) relative to the package's module (`Cart`, `store.Store`); `function-of-package` the
functions whose signature is the reference's for the element (`fn (string) -> <class>` with
`kind = "on-demand"`, `fn () -> <class>` with `"actor-pool"`, the element's `class`, else any
actor class); `implemented-interface` the interfaces the element's `class` implements (with
`kind = "member"`, their members). A condition on the manifest is left to the checks; the
element is read from its header to the next. An inline table (`expose = { … }`) is not
completed. Without koloq-lsp, or one from before the request, nothing is offered.

`[application]` (`name`) is a table of `koloq.toml`, at the root of a workspace only.
`test-fixtures/kam-a1` holds the examples of A.1 section 5: they give no diagnostic but
`acme.converter`'s name, which `koloq` refuses too (2.2: no `.` in a package name).

### 9.2 quater KQA files (0.9.0; the frame-slot VM's)

`.kqa`, the Koloq assembly, is a language of this extension (`src/kqa/`, merged from
`vscode/kqa-vscode`). Only the assembly of the frame-slot VM is supported (the KQA guide,
`doc/asm/guide/`; appendix C its grammar): every instruction is in a `.fn name(p : T, …)
[-> T]`, with its `.local` (`name : type [at r<k>]`), `.frame N`, `.text`, body and `.end`;
a `.block name` nests a scope with its own locals; an operand is a slot — a parameter or a
local by its name, a temporary `r<k>` —, an immediate, a type modifier `(T)`, `[g]`,
`[p.x]`, `(T) [p + d]`, a function, a label of the function.

- **Highlighting** (`syntaxes/kqa.tmLanguage.json`): the directives, `.package <name>
  <version>` among them; a function's name and parameters, and its `handles Type.signal, …`
  clause (guide 19.6); labels; declarations (`name : type`, `at r<k>`), a member on its own
  line with its modifiers; in `.type`, `interface`, `actor interface`, `implements`,
  `exclusive` and the member modifiers `transient` and `signal`; `.extern T type [kind]`
  (`struct`, `enum`, `class`, `actor class`, `interface`, `actor interface`, or an alias
  written in place) and what an `.extern` line depends on, `from <library> [<package>
  <version>] [optional] [= 0x<fingerprint>] {, <member> = 0x<fingerprint>}` (guide 25.6);
  the mnemonic, first word of a body line; slots `r<k>`; modifiers; names with `#n`
  (`total#28`) and inner dots, and any name between backquotes (`` `Box<int32>` ``, guide
  2.5); the `; <word>: <OPCODE>` comment `kqdis` writes after an instruction.
- **The instruction table** (`src/kqa/instructions.generated.ts`, written by
  `scripts/gen_kqa_instructions.js`): each mnemonic of the assembler (`add`), its forms
  (`add d, a, b`, `add d, a, k`) and the typed operations it is written as (`ADDI`,
  `ADDIK`, `ADDL`…), from the KQA guide's appendix A, checked against
  `doc/format/opcodes.md` (generated from the source of `kqtc.format.opcode`) and appendix
  B: a difference stops the generator. `gt`, `ge` and the slot forms of `jgt`, `jge`,
  which the assembler turns around, are added. 111 instructions, 199 operations: the twelve
  wide forms (`NEWARRX` … `AUNSUBX`, 0x10 to 0x1B) have no KQA spelling of their own (the
  assemblers choose them, `kqdis` writes them as the short ones) but are named in a hover.
- **Completion**: the mnemonics at the start of a body line (a snippet of their first
  form); after a mnemonic, the parameters and locals in scope (a block's only inside it),
  `r<k>`, the function's labels after a jump or `try`, the functions and externs after a
  call, the globals; the directives after `.`; the types after `:` and in `(T)`.
- **Hover**: a mnemonic — its forms, what each operand is, its operations with their form,
  operands and effect; a typed operation (`ADDI`) — its opcode, form and effect; a
  parameter or a local — its type and slot; `r<k>`; a label, a function, a global, a type,
  an extern (a type of another unit shows its `.extern` line: it is a type, not a symbol,
  and is offered where a type is, not after a call), a directive. **Signature help**: the
  forms, the operand at the cursor.
- **Outline**: types, globals, functions with their parameters, locals, blocks and labels.
  **Go to, references, rename**: a label and a slot name within their function or block, a
  function, a global or a type in the file; an extern is not renamed.
- **Formatting** (`kqa.format.*`): laid out as `kqdis` does — directives and sections at the
  margin, `.fn` one step in, its locals and body two steps, labels one step back from the
  body, a block's body one step further; `mnemonic op, op`, mnemonics in lower case
  (`kqa.format.normalizeInstructionCase`, default on); a comment keeps its column when the
  code fits before it.
- **Checks as you type** (`kqa.liveDiagnostics`, default on): an unknown instruction
  (`KQA-E200`), a wrong number of operands, a label defined twice in a function, a label or
  an instruction outside a `.fn` (`KQA-E112`).
- Colours for labels and for `r<k>` (`kqa.labels.*`, `kqa.slots.*`); *KQA: Show
  Instruction Help*, the table by family.

Building is koloq's: a mixed package's `asm/`, or a `language = "kqa"` package; the
extension has no command that assembles a file alone.

### 9.2 quinquies Disassembly: compiled files and `.kqa` (0.9.0; the frame-slot VM's)

A compiled file (`.kqo`, `.kqx`, `.kqs`, `.kqd`) opens on a light page (custom editor
`koloq.binaryViewer`): its name, kind, size and path, and a **Disassemble** button —
disassembling can be heavy and opening such a file is often a misclick. *Disassemble*
(the button, the explorer context menu, the palette: `koloq.kqa.disassemble`) runs
`kqdis --source <file>` in a cancellable notification and writes the result to the extension's
storage (never beside the binary; the binary's path beside it, `<.kqa>.from`), then opens it.

What `kqdis` writes is a KQA source that assembles to the same bytes, each instruction
followed by `; <word>: <OPCODE>` (its index in the TEXT section and its typed operation);
`kqdis --source` puts `; <file>:<line>` and the source line, commented, before the instructions of
each source line; a `.kqd` starts with its header and its flags. `.kqa` is a language of
this extension (`src/kqdis/`): its grammar is KQA's after the `.kqd` header, and KQA's hover,
outline, folding, go to and references are its own. Besides:

- go to definition from a source mark to that line of the `.kq` file (in the sources of
  the binary's package, through `koloq metadata`, else the only workspace file of that
  name);
- hover on the typed operation of an instruction's comment: its opcode, form and effect.

From a `.kq` file, *Show Instructions for This Line* (`koloq.kqa.showInstructions`,
editor context menu) selects, beside it, the instructions of the cursor's line in the
disassembly of its package's artifact: an open `.kqa` that has that line, else one made
from the built `.kqx` (else `.kqs`, `.kqd`). A line without code, or a build without debug
data, says so. The forms of the 1.0 language in a listing (`.package`, the `from … = 0x…`
of each `.extern`, the `handles` clause, `exclusive class`, `implements`, `transient`,
`signal`, the types of other units, names between backquotes) are KQA's
(`test-fixtures/forms/forms.listing.kqa`, written by `kqdis` from an object). Not done: comparing two disassemblies, re-disassembling on rebuild.

### 9.2 sexies Built packages, `.kqp` (0.12.0)

The `.kqp` of `koloq` (its specification, chapter 9): a package as it was built, ready to
hand to others. The extension drives `koloq` and never reads a token or a private key
itself.

- **`Koloq: Pack Package…`**: `koloq pack --json`, the member picked, the
  profile asked (`release` first), and as options `--with-sources` and `--sign <key>` (a
  key picked). The archive is announced with its SHA-256: *Show* opens it, *Copy SHA-256*
  copies `sha256:<hex>`, what a manifest's `checksum` or a publisher's page gives.
- **`Koloq: Release Package…`** (9.2) offers *Pack* (`--pack`); with *Publish*, it asks
  where the `.kqp` goes (`github:<owner>/<repo>[@<tag>]`, empty for the repository of
  `origin`), and the plan of the dry run says it.
- **`Koloq: Publish Built Package…`**: `koloq publish --kqp <file>`, uploaded (`--upload`) or
  hosted already (`--url`), then pushed to the index or prepared for review. Without a token
  `koloq` says so, and the extension adds how to log in (`gh auth login`, `GH_TOKEN`).
- **`Koloq: Verify Built Package…`**: `koloq verify`, its files and its signature always,
  `--rebuild` and `--signer` as options; what it prints is shown.
- **`Koloq: New Signing Key…`**: `koloq key new` where the user says (default
  `~/.koloq/signing.key`); the public key, `ed25519:<hex>`, is copied.
- **A `.kqp` file opens read-only** (`Show Built Package`, in the explorer's menu of a `.kqp`
  with *Verify* and *Publish*): a document of the `kqp:` scheme and the `koloq-kqp`
  language, its `kqp.toml` (without the `[[file]]` tables), then its files with their sizes,
  and whether it is signed. The extension reads the archive itself (gzip, ustar). Above
  kqp.toml, comment lines: its programs, variables and C libraries; its bill of materials
  (`sbom.cdx.json`, koloq 9.14) counted as `kqapp verify` counts it (components, licenses)
  and each component; the schema files of `[contents].schema`; the policies it was built
  under (`[[policy]]`, koloq 2.17: name, source, checksum); a note when the reserved
  `[schemas]` is there (kept, not read).
- **`Koloq: Show Bill of Materials`** (explorer menu of a `.kqp`): its `sbom.cdx.json`,
  read-only, as JSON (`kqp:<file>?sbom.cdx.json`).
- **`koloq.toml`** (9.8): the `kqp` source, its `checksum` and `signer`, completed,
  documented and checked as `koloq` checks them.
- **The Packages view** (9.2 bis): a dependency named by `kqp` has the icon `package` and
  `built · <profile> · <abi>`; a package of the index taken from a `.kqp` says `prebuilt`;
  a signed one `signed`; the tooltip gives the archive, the `.kqp` taken and the key the
  lock trusts; *Show Built Package* in its menu. All from `koloq metadata` (its spec 6.21).
- **`koloq-lsp`** (11.2): the hover and the completion of a dependency without its sources come
  from the documentation its library embeds; *Go to Definition* opens the API view koloq-lsp
  writes from it (`<store>/tmp/kqlsp-api/…`), which the extension makes read-only
  (`files.readonlyInclude`, a default it contributes).
- **Diagnostics** (8.1): an error of `koloq` on a built package (checksum, ABI identity,
  signer, an archive not valid or of another package, a tool's program missing) is placed
  at the dependency's entry of `koloq.toml`.

### 9.2 septies Running and installing applications

**The words**, as the toolchain's specifications use them: a **package** is
a directory of sources with a `koloq.toml` (koloq 1.1); a **project** is the package or the
workspace a command works on, whose packages are its **members**; a **built package** is a
`.kqp` archive (koloq chapter 9), whatever it holds; an **application** is a built package
that has a program, what `kqapp` runs and installs (kqapp 1.1). The extension's names
follow: the *Koloq Project* view (9.2 bis), *Pack Package (.kqp)…*, *Show / Verify /
Publish Built Package…* (any `.kqp`), *Run / Install / Update / Reconfigure / Uninstall
Application…* and the *Koloq Applications* view. Their identifiers (`koloqPackages`,
`koloqInstalled`, `koloq.kqp.*`, `koloq.installed.*`) are unchanged, so that a layout or a
key binding stays.

What `kqapp` runs and installs (its specification, `doc/tools/spec/kqapp`; `koloq`'s
before 2026-11-05): one program of an application — a `.kqp` that has a program — on a
machine with the Koloq runtime, under the user's account. The extension drives `kqapp`;
it never writes a secret — not to the settings, not to `launch.json`, not to
an installation.

- **`Koloq: Run Application…`** (palette, and the explorer's menu of a `.kqp`): a `.kqp`
  file, a package of the index (`<name>[@<requirement>]`, an index named or the default
  one), an `https://` URL or `github:<owner>/<repo>[@<tag>]` — the last two with their
  checksum or their signer — or, *Over SSH…* (0.17.0), an `ssh://` archive with its
  checksum or signer, or a delivery folder `ssh://<host>/<path>/` with its signer, and the
  package when it holds several (`--package`, kqapp 2.1 rule 6); `kqapp` reaches the host
  as the machine's `sftp` does. The extension asks `kqapp run … --print --json` first:
  each required variable `kqapp` says is missing is asked (a secret — declared so, or named
  like one — in a masked input), then the program's arguments, and the program runs in an
  **integrated terminal** (`kqapp run …`, a real standard input), the values given in
  the terminal's environment only.
- **`Koloq: Install Application…`** (palette, the explorer's menu of a `.kqp`, the view's
  title): the same choices, then `NAME=VALUE` variables written into the launchers (never a
  secret: `kqapp` refuses one), then `kqapp install`. A library `.kqp` is refused by
  `kqapp` (it is a dependency, for `koloq`).
- **The "Koloq Applications" view** (the explorer), from `kqapp list
  --json`, shown with or without a project: each installed package with its programs, `→
  <version> available` when its origin has a newer one, `toolchain changed` when the
  runtime's ABI identity is another, `pinned` for a URL or a file. *Run* (an inline button:
  the launcher in a terminal, its arguments asked), *Update* (inline when there is
  something to take; *Update All* in the title), *Reconfigure…* (`install --force` with
  other variables), *Uninstall…* (its data stay), *Reveal Installation*. Where it installs is
  `KOLOQ_INSTALL_ROOT`, as `kqapp` reads it; the extension has no setting of its own.
- **The view of a `.kqp`** (9.2 sexies) begins with what running it needs: its programs, the
  variables its graph declares (required, secret, type, default, the package that declares
  each), the C libraries it calls.
- **Debugging a built package**: a launch configuration with `"kqp"` (and `"kqpOptions"`:
  `--checksum`, `--signer`, `--index`) is resolved with `kqapp run --print --json`, as a
  project is with `run --print --json` (15); its sources are found when it was packed
  `--with-sources`. A secret comes masked and is left out, so that the program inherits it
  from VS Code's environment; a variable `kqapp run` removes is set empty.
- **`Koloq: Verify Built Package…`**: `kqapp verify` (its files, its signature, whether it is
  an application, which runtime it is for); *Rebuild it* runs `koloq verify-build` instead,
  which compiles.
- **`koloq.toml`** (9.8): `[env.<NAME>]` (`description`, `type`, `required`, `secret`,
  `default`) and `[indexes]` completed, documented and checked as `koloq` checks them (a
  portable name, not `KOLOQ_*`; a description; no default with `required` or
  `secret`; a default of its type; `koloq` reserved, the default index's name); a dependency's `index`, with a
  `version` only. `[policy]` (koloq 2.17), at a virtual workspace root too: `files`, relative
  paths inside the package ending in `.policy.toml`, completed with the package's own
  (its `target` and hidden directories left out); `profiles`, policy names, completed with
  those of `$KOLOQ_STD_LIB/policy/`; an unknown key, a path outside the package, a name
  twice refused with `koloq`'s messages.
- **A machine with the runtime only** (`kqvm`, `kqapp`, no `kqc`): *Koloq: Check Toolchain*
  reads the version from `kqapp --version` and says so — applications run and install;
  the language server, the build and the debugger need the whole toolchain.

### 9.2 octies Profiling

The profiler of the toolchain, `koloq-prof` ([its specification](../../doc/tools/spec/koloq-prof/),
chapter 5 for what the extension does), from `src/profile/`:

- **Profile Program** (`koloq.profile.run`): `koloq profile` on the package's program, the
  release build by default (`koloq.profile.release`), or `koloq-prof run` on a `.kqx` of the
  explorer; from the editor's *Run* menu, a program package of the *Koloq Project* view, the
  explorer; the profile opened. The settings `koloq.profile.*` give `koloq-prof run` its options
  (mode, period, allocation samples, heap, timeline, natives' CPU time). Without `koloq-prof` or
  `kqvm-prof` in the toolchain, the menus hide them (context key `koloq.profiler`).
- **The Test Explorer's *Profile*** run profile: `koloq test --prof`, each test's profile
  said and opened.
- **The profile viewer** (custom editor `koloq.profileViewer`, `*.kqprof`): Functions (sort,
  filter, callers and callees, a name to its definition), Flame graph, Timeline, Heap,
  Compare; a sampled profile's costs in the editors' margins (*Hide Profile Costs*). A
  native and its wait, written by their id (`[native 0x0501]`), are named by `native_id`
  as `koloq-prof report` names them (`[native actor_await_all]`, `[wait actor_await_all]`),
  from the toolchain's catalog (`src/profile/natives.generated.ts`, written by
  `scripts/gen_natives.js` from `toolchain/kqtc/format/natives/natives.kq`; a test compares
  it with the catalog of `KOLOQ_TREE`); an id the catalog does not know keeps its number.
  The VM's wait for a reply outside a native (a `kind` `"wait"` without `native_id`) keeps
  its name, `[wait reply]`. Every wait, a native's or the VM's, is counted as `koloq-prof
  report` counts it (koloq-prof 1.5): in its callers' inclusive time, in no self+nat, not in
  the order by self time or self+nat, and in the time waited the head gives (*of which
  waited*); it is drawn hatched in the flame graph and the timeline.
- **Compare Profiles**, **Export Profile…** (`koloq-prof export`: speedscope, folded, pprof, pprof
  by line, Chrome trace; the formats a profile cannot take said before running), and the
  project's profiles under *Profiles* in the *Koloq Project* view (open, export, compare,
  delete).

### 9.2 nonies The actor runtime's files

A package's `runtime/` (or the directory `[runtime] dir` names, koloq 2.10 rule 3) holds its
actor descriptors and, for a program, its `runtime.toml`; `koloq build` checks them and deploys
them under `<target>/<profile>/runtime/<package>/` (koloq 7.3). Their format is
`doc/tools/spec/runtime-config.md`. From `src/runtime/`:

- two languages, `koloq-actor` (`*.actor`) and `koloq-runtime` (`runtime.toml`), the TOML
  grammar, an icon;
- the keys of runtime-config 2.3 and 3.2: `[actor]` `class`, `name`, `pool`,
  `call_wait_timeout`, `heap_size`, `stack_size`; `[supervision]` `strategy`,
  `max_restarts`, `within`; `[restart]` `policy`, `backoff`, `initial_delay`, `max_delay`;
  `[mailbox]` `limit`, `when_full`; `[stream]` `credits`, `when_full`; `[runtime]`
  `call_wait_timeout`. The sections `koloq build` checks and the VM does not read (koloq 7.3
  rule 5): `[lifecycle]` `start`, its other keys let through; `[relations]` `requires`,
  `wants`, `after`, `binds_to`, `part_of` (lists of targets on one line, as the VM reads a
  line at a time: an actor class, `cnx:<service>`, `ext:<dependency>`), `ready`,
  `ready_timeout`, any other key refused, an empty target or a bare `cnx:`/`ext:` refused
  with koloq's message. A duration is a string as
  systemd.time(7) writes one (`"30s"`, `"1min 30s"`), read as `time.span` reads it (the
  cases of `tests/lang/modules/time/data/spans.txt`), within its bounds; a size in a string as
  `kqvm --heap-size` takes it (`"64M"`), or a number of bytes written bare (`64M` without
  quotes is refused). A value without quotes is checked by its key (`name = worker`: "must be
  a string"). The names before 1.0 (`call_wait_timeout_ms`,
  `within_seconds`, `initial_delay_ms`, `max_delay_ms`) are refused with the new form;
- checks as you type, with the VM's messages (runtime-config 2.2, 3.3; compared with those of
  `koloq build`): a line of another form, `[actor].class` missing, a value of the wrong type,
  out of its bounds or not one of its choices; in a descriptor, what `koloq build` refuses as
  TOML, on its line (`invalid TOML: 'policy' is defined twice`, `[actor] is defined twice`,
  `a newline in a single-line string`, `expected the end of the line`); in `runtime.toml` an unknown section or key, a key outside a section, a pool's
  name, more than 32 pools; a class described twice in the directory; a warning for a class
  no `actor class` of the package's sources declares; a hint for a key a descriptor ignores;
- completion of the sections, of the keys not yet written (documented, with their default),
  of the choices, of the pools of the `runtime.toml` beside a descriptor, of the targets of a
  relation (the package's actor classes, `cnx:`, `ext:`); hover on a key and a
  section; from `[actor].class` to its `actor class` (go to definition, hover);
- **Create Actor Descriptor** (`koloq.runtime.createDescriptor`, a code action on an `actor
  class` line, each `partial actor class` piece included; a class in pieces is described once,
  found at the piece that carries its header, `export` or `extends`): `<runtime dir>/<Class>.actor`, its class (`module.Class` in a module) and its
  sections with their defaults commented;
- in the *Koloq Project* view, under a package, **Runtime**: its descriptors by class, then
  its `runtime.toml`.

`[runtime]` is a table of `koloq.toml` (§9.8): its `dir`.

### 9.3 Files outside a package & the toolchain environment

- `Koloq: Run Package of Current File` (`koloq.runCurrentFile`): runs `koloq.package.run`
  for the package of the active `.kq` file. Contributes a Play button (`$(play)`) in the
  editor title bar (`editor/title/run`). A file outside any package is not compiled on its
  own: the extension offers `Koloq: Initialize Package`.
- The standalone commands of 0.3.x (`koloq.compileCurrentFile`, the `kqc` task type) are
  removed.

#### 9.3.1 The native toolchain

The extension uses only the **native** toolchain, installed as `koloq/bin`, `koloq/lib`,
`koloq/doc` (e.g. `devenv/koloq/` in a development tree): `koloq`, `kqc`, `kqa`, `kql`,
`kqdis`, `koloq-lsp`, `koloq-doc` are launchers running Koloq programs on the C VM `kqvm` beside
them; `koloq-dap` is the debug adapter. A tool needs only its directory on `PATH`
and `KOLOQ_STD_LIB`.

`resolveToolchain` (`src/build/resolver.ts`) finds:

| What | Order |
|---|---|
| commands | `koloq.cliPath` → `KOLOQ_STD_BIN` → the directory of `koloq` on `PATH` |
| standard library | `koloq.stdLibPath` → `KOLOQ_STD_LIB` → `lib/` beside the commands' `bin/` |
| standard library documentation | `KOLOQ_STD_DOC` → `doc/` beside `bin/` |

Every process the extension starts (tasks, `koloq-lsp`, the debug adapter, `koloq doc`) gets
VS Code's environment with the commands' directory first on `PATH` and `KOLOQ_STD_BIN`,
`KOLOQ_STD_LIB`, `KOLOQ_STD_DOC` set. These variables come from `koloq.source` (the development environment):
a VS Code started from the desktop does not have them, and the extension then asks for
`koloq.cliPath`. The settings holding a path (`koloq.cliPath`, `koloq.stdLibPath`,
`koloq.languageServer.nativePath`, `koloq.debug.adapterPath`) may start with `~`, the
user's home directory. The last two name a tool: a directory there means the tool in it.

A change of one of those settings restarts `koloq-lsp`, also after a start that failed, once
the setting has stopped changing for half a second: a path typed by hand passes through
other paths on its way. The restarts run one after the other.

**The path settings are checked** (`pathProblems`, `src/build/resolver.ts`), at activation,
when one changes, and by *Koloq: Check Toolchain*. Each problem names its setting, in a
warning that opens it and in the output of the server:

| Setting | A problem when |
|---|---|
| `koloq.cliPath` | not a directory; a directory without `koloq` or `koloq-lsp` (a bootstrap seed has neither) |
| `koloq.stdLibPath` | not a directory |
| `koloq.languageServer.nativePath`, `koloq.debug.adapterPath` | a path that is not a file, or not executable; a bare name is looked up on `PATH` |

A setting left empty is not a problem.

**The toolchain the extension needs.**
`package.json` declares it, `"koloq": { "toolchain": ">=1.0.0-rc.1" }`. At activation,
and when `koloq.cliPath` changes, the extension runs `koloq --version` (its second word, the
full SemVer) and compares as koloq does: pre-releases by SemVer precedence, build metadata
(`+b2.dev`) ignored (`src/build/toolchainCheck.ts`). A toolchain too old gets an error that
names the version found and the range needed; none found, a warning that points to
`koloq.cliPath`; either offers *Open Settings*. The result is written in the *Koloq Build*
channel (`[toolchain] …`), and *Koloq: Check Toolchain* (`koloq.toolchain.check`) checks
again and says the result even when it is good.

**The names it passes.** Some commands and options of the toolchain were renamed:
`kqapp update`, `koloq clean --data`, `koloq-prof run -o <file>`, and `--json` for the
events of `koloq build`, `run`, `test` and `pack` (with `run --print`, the plan as well).
The extension reads, once per toolchain, the help of `kqapp`, `koloq clean`,
`koloq-prof run` and `koloq build`, and chooses each name by itself
(`src/build/cliNames.ts`): where the help shows only the earlier name, it passes
`kqapp upgrade`, `clean --yes`, `--out` or `--message-format json`; otherwise the current
one. A toolchain that knows some new names and not yet the others is spoken to as well.
koloq's errors are read with or without the tool's name before them (`koloq: error: …`, `error: …`).

### 9.4 Task Providers

#### 9.4.1 `koloq` Task Provider (`type: "koloq"`)

The extension registers an `koloq` Task Provider that auto-detects default build, test, and clean tasks, and allows customization in `.vscode/tasks.json`:

```json
{
  "version": "2.0.0",
  "tasks": [
    {
      "type": "koloq",
      "command": "build",
      "profile": "debug",
      "group": { "kind": "build", "isDefault": true },
      "problemMatcher": ["$koloq", "$kqc"]
    },
    {
      "type": "koloq",
      "command": "test",
      "group": { "kind": "test", "isDefault": true },
      "problemMatcher": ["$koloq", "$kqc"]
    }
  ]
}
```

Task definition schema properties:
- `command`: `"build"` | `"run"` | `"test"` | `"clean"` | `"lock"` | `"update"` | `"env"`
- `profile`: string (e.g. `"debug"` | `"release"`)
- `features`: array of strings (`["feat1", "feat2"]`)
- `locked`: boolean (flag `--locked` for CI checks)
- `offline`: boolean (flag `--offline`)
- `package`: string (sub-directory path for workspace members)
- `args`: array of strings passed to executable for `run`

### 9.5 Status Bar Integration

When a `koloq.toml` file is present in the workspace, the extension provides dynamic Status Bar items:

- `$(package) <name>`: Displays the active package name.
- `$(tools) debug` / `$(tools) release`: Displays active build profile; clicking opens a QuickPick to toggle profile.
- `$(gear) Build`: One-click build triggering `koloq.package.build`.
- `$(play) Run`: One-click run triggering `koloq.package.run`.
- `$(beaker) Test`: One-click test triggering `koloq.package.test`.

### 9.6 Documentation Commands

- `Koloq: Generate Documentation` (`koloq.doc.generate`): runs `koloq doc` for the
  package (or workspace member) of the active file, into `<target>/doc/` — the target
  directory `koloq metadata` gives, `[build] target-dir` included; `--format` from
  `koloq.doc.format` (`html`, `md`), `--private` when `koloq.doc.includePrivate` is set,
  `--deps` (every package of the graph, with an index) when
  `koloq.doc.includeDependencies` is set.
- `Koloq: Preview Documentation` (`koloq.doc.preview`): opens `<target>/doc/index.html`
  in a VS Code Webview panel with asset base URI injection; `index.md` in the Markdown
  preview.
- `Koloq: Open Documentation in Browser` (`koloq.doc.openBrowser`): opens it in the
  system browser.

### 9.7 Compile-on-Save

The `koloq.build.compileOnSave` setting runs `koloq build` whenever an `.kq` file of a
package is saved. Default: `false`.

### 9.8 Editing `koloq.toml` (0.6.0)

`koloq.toml` is in the `koloq-manifest` language and `koloq.lock` in `koloq-lock`, both
highlighted by a TOML grammar (`syntaxes/toml.tmLanguage.json`). For `koloq.toml`:

- **Diagnostics with positions**, as the file is typed: the rules of koloq's manifest
  parser (specification `doc/tools/spec/koloq/` chapter 2) — syntax, unknown keys (an
  error where koloq refuses them, a warning where it ignores them), value types and
  formats (name, SemVer version, sizes, `targets`, `optimization_level` 0 to 3), one
  source per dependency and one `tag`/`rev`/`branch` per git source, what a virtual
  workspace may declare, `[patch]` and `[native]` forms, `heap-size` without a program,
  features that name no feature, `dep:` entries that name no optional dependency.
  Unlike koloq, every problem is reported, not only the first.
- **Completion** of sections (whole snippets at a line start, names after `[`), of the
  keys a table does not have yet, of the keys of an inline dependency table, and of
  values (`language`, `targets`, booleans, optimization levels). In `[dependencies]`,
  `[test-dependencies]` and `[patch]` (0.7.0, `src/manifest/remoteCompletion.ts`): at the
  start of a line, the packages of the index not declared yet (`koloq search --json`,
  inserted as `name = "<latest>"`); in `name = "…"` or `version = "…"`, the published
  versions, highest first (`koloq info --json`); in `tag = "…"` / `branch = "…"`, the
  tags (highest version first) / branches of the dependency's `git` URL (`git
  ls-remote`). Answers are kept five minutes; no index or no network gives nothing.
- **Hover** on a key, a section header or a dependency name.
- **`[resolution] allow_global_libs`** (0.11.0): no longer reserved; its hover says what a
  global library is, where koloq looks for one, and that only the root package and the
  members may use them. An import koloq refuses as a global library (`'geometry' is a
  global library (…)`, at the `import`, through `--json`) gets two quick
  fixes in the source: *Allow global libraries in <package>* (sets the key to `true` in
  that package's `koloq.toml`, saved or not) and *Add a dependency for `geometry`…*.
  `koloq.lock`'s `[[global]]` tables are highlighted like its `[[package]]` ones.
- **`[tool-dependencies]` and the build steps** (0.11.0, spec koloq 2.14): the table takes
  a dependency's sources and `features` (`optional` and `link` are errors), versions and
  tags completed as for `[dependencies]`, in a virtual root too. `[[build.before]]` and
  `[[build.after]]` are offered as snippets at the start of a line; their keys (`tool`,
  `args`, `inputs`, `outputs`) are completed and documented, and checked as koloq reads
  them: a `tool` declared in `[tool-dependencies]`, the paths inside the package (the
  target directory for an `after` step's `outputs`), a `before` step's `outputs`
  required. `koloq.lock`'s `[[tool]]` tables are highlighted like the others.
- **Snippets** for the dependency forms (`depgit`, `depmono`, `depbranch`, `deprev`,
  `deppath`, `depversion`, `depoptional`), a package (`kqpackage`), a workspace
  (`kqworkspace`) and a profile (`kqprofile`).

The rules live in `src/manifest/schema.ts` and `validate.ts`: a change of koloq's manifest
parser is a change there.

---

## 10. Configuration

### 10.1 Package Manager & Build Settings

```json
{
  "koloq.build.defaultProfile": "debug",
  "koloq.build.offline": false,
  "koloq.build.locked": false,
  "koloq.build.features": [],
  "koloq.build.indexUrl": "",
  "koloq.build.compileOnSave": false,
  "koloq.doc.includePrivate": false,
  "koloq.doc.includeDependencies": false,
  "koloq.doc.format": "html"
}
```

### 10.2 Toolchain Settings

```json
{
  "koloq.cliPath": "",
  "koloq.stdLibPath": ""
}
```

- **`koloq.cliPath`**: directory of the Koloq commands (`koloq`, `koloq-lsp`,
  `koloq-dap`, ...). Default: `KOLOQ_STD_BIN`, else the directory of `koloq` on `PATH`.
- **`koloq.stdLibPath`**: the standard library directory. Default: `KOLOQ_STD_LIB`, else
  `lib/` beside the commands' `bin/`.

Removed in 0.5.0: `koloq.pythonPath`, `koloq.compilerPath`, the package manager's path,
`koloq.languageServer.implementation`, `koloq.languageServer.module`,
`koloq.debug.adapterModule`, `koloq.debug.autoBuild`.

### 10.3 Language Server Settings

```json
{
  "koloq.languageServer.enabled": true,
  "koloq.languageServer.nativePath": "",
  "koloq.languageServer.librarySources": [],
  "koloq.languageServer.maxUnits": 4,
  "koloq.docs.baseUrl": ""
}
```

### 10.4 Problem Matchers

The extension contributes two problem matchers, the files found absolute or relative to
the workspace folder (`autoDetect`):

1. **`$kqc`**: `^\t?(.*?):(\d+):(\d+):\s+(error|warning|info|note)(?:\[([A-Za-z0-9-]+)\])?:\s+(.*)$`
   — file 1, line 2, column 3, severity 4, code 5, message 6.
2. **`$koloq`**: `^error:\s+(.*?):(\d+):(\d+):\s+(.*)$` — file 1, line 2, column 3,
   message 4 (an error of koloq that names a place in a file).

---

## 11. Navigation Features

### 11.1 Document symbols

The extension must expose symbols for the current `.kq` file:

- `program` / `module` header.
- `import` statements.
- `var` / `val` / `const` bindings.
- `fn` declarations.
- `class` declarations, `struct` declarations, `enum` declarations.
- `typedef` / `typealias` declarations.
- `extension` declarations.
- `operator` overloads.
- `actor class` declarations, from `actor`.
- `partial class` pieces (spec 8.12): each piece in its own file's outline, from `partial`.
- Nested types and methods.

### 11.2 Go to Definition

Go to Definition must work for:

- Local variables and constants.
- Function and method names.
- Class, struct, enum, typedef, and typealias names.
- Module names in `import` and qualified access.
- An import alias (`out` of `out.println`): its `import io as out`.
- Fields and methods accessed through `.`.
- `self` and `super`.
- Global symbols referenced with `global.`.

### 11.3 Find References

Find References must find uses of a symbol in the current document. Workspace-wide references can be added later when cross-file indexing is available.
An import alias's references are its uses in its file (not a local variable of the same
name, which hides it) and its import.

### 11.4 Rename Symbol

Rename Symbol should support:

- Variables and constants.
- Function and method names.
- Classes, structs, enums, typedefs, typealiases.
- Fields and method parameters.
- Modules (not recommended; may be a global refactor operation).
- Import aliases: in their import and their uses, their file only (guide H.3).

---

## 12. Formatter

*Format Document* and *Format Selection* on a `.kq` file are koloq-lsp's
(`textDocument/formatting`, `textDocument/rangeFormatting`; guide appendix H.3).

### 12.1 Formatting goals

Conservative, on the tokens of the text — the tokens after it are the tokens before:

- the lines of a block indented by the depth of its braces (`editor.tabSize`,
  `editor.insertSpaces`); a line that continues a statement (inside parentheses, after
  an operator) keeps the author's alignment, moved as the statement's first line is;
- the spaces that are missing added: around `=`, `==`, `!=`, `<=`, `>=`, `->`, `await`,
  `+=`, `-=`, `and`, `or`, around the `:` of a declaration (`name : type`, the
  repository's style), after a comma; those before a comma removed;
- spaces never narrowed between two tokens (they may align a column), nor touched
  inside a string, an attribute (`#extern(key="…")`), around `<` / `>`, `+`, `-`, `*`;
- trailing spaces removed (not the two of a Markdown line break in a doc-comment),
  consecutive blank lines limited, the blank lines at the end removed;
- comments kept, moved with their line; a text with a syntax error is not formatted.

### 12.2 Example output

```koloq
module shapes

export struct Point {
    x : int32,
    y : int32
}

export fn add(a : int32, b : int32) -> int32 {
    return a + b
}
```

### 12.3 Formatter settings

```json
{
  "editor.tabSize": 4,
  "editor.insertSpaces": true,
  "koloq.format.keepConsecutiveBlankLines": 1
}
```

---

## 13. Snippets

The extension should provide snippets for common structures.

### 13.1 Program

```text
program ${1:myapp}

fn main() {
    ${2:// entry point}
}
```

### 13.2 Module

```text
module ${1:my_module}

export fn ${2:hello}() {
    ${3:// TODO}
}
```

### 13.3 Function

```text
fn ${1:name}(${2:params})${3: -> ${4:ReturnType}} {
    ${5:// body}
}
```

### 13.4 Class

```text
class ${1:Name} {
    fn init() {
        ${2:// constructor}
    }
}
```

### 13.5 Actor class

```text
actor class ${1:Counter} extends Actor {
    private var value: int32 = 0

    fn ${2:increment}(${3:by}: int32) var {
        ${4:// body}
    }
}
```

### 13.6 Try-catch

```text
try {
    ${1:// guarded}
} catch (${2:e: Exception}) {
    ${3:// handler}
}
```

### 13.7 For-in

```text
for ${1:i} in ${2:0..10} {
    ${3:// body}
}
```

### 13.8 Match

```text
match (${1:value}) {
    ${2:1}: ${3:// branch}
    _: ${4:// default}
}
```

---

### 13.9 Actor messages

A message is sent with `await` or `async`; each starts a statement, a `return` value, or the value of a declaration or an assignment.

```text
var ${1:result} = await ${2:actor}.${3:getValue}(${4})
var ${1:pending} = async ${2:actor}.${3:getValue}(${4})
var ${1:value} = await ${2:pending}
var ${1:results} = await all_responses(${2:futures})
var ${1:first} = await first_response(${2:futures})
var ${1:result} = await ${2:actor}.${3:getValue}(${4}) within ${5:500}
async ${1:actor}.${2:getValue}(${3}) replyto self.${4:onReply}
```

### 13.10 Interfaces and signals

The snippets of interfaces, signals and reply calls, at their defaults, make one program
that `kqc` compiles and `kqvm` runs (`syntax.test.ts`).

```text
interface ${1:Shape} {
    fn ${2:area}() -> ${3:int32}
}
signal ${1:changed}(${2:value}: ${3:int32})
emit ${1:changed}(${2:value})
subscribe ${1:source}.${2:changed}
fn ${1:onChanged}(${2:value}: ${3:int32}) handles ${4:Source}.${5:changed} var {
    ${0}
}
```

## 14. Language Server Integration

### 14.1 Server Location & Launch

The Koloq Language Server is **`koloq-lsp`**, native (`toolchain/tools/kqlsp`, library
`kqtc.lsp`; guide appendix H). The extension starts `koloq.languageServer.nativePath`, else
`koloq-lsp` from the toolchain (9.3.1), with `--stdio` and the toolchain's environment.

### 14.2 Capabilities

`koloq-lsp` provides diagnostics (`kqc`'s, and doc-comment checks with source `koloq-doc`),
hover, definition, references, document symbols, rename (refused with a reason when unsafe),
completion by context, signature help, formatting (§12) and code actions (the quick fixes
with one safe correction, a function's doc-comment completed; guide H.3), with UTF-16
positions by default. Its workspace
is the package of the document, its `path` dependencies and its `[workspace]` members;
its imports are searched where `koloq` builds what the package may import (`koloq
metadata`'s `lib_dirs`: the project's own libraries, and its git / index dependencies
built in the store, whose sources go to definition opens). The client watches
`koloq.toml`, `koloq.lock` and the `.kqs` / `.kqd` files of the workspace folders: after a
build, koloq-lsp analyses the open documents again (an import just built is found without an
edit). It watches the compilation policies too (koloq 2.17): the `*.policy.toml` files of
the workspace folders and `~/.koloq/config.toml`, so that what a policy refuses is shown
again once it changed; a machine's policy file outside the workspace is heard of when the
configuration or a manifest is saved. Checked from VS Code by the integration tests (19.2).

### 14.3 Initialization options

`initializationOptions.koloq`: `docs.baseUrl` (hovers link to the `koloq-doc` page of a
declaration) and `librarySources` (directories of the installed libraries' sources, for
go to definition; default `KOLOQ_LIB_SRC`), from the settings of the same names; and
`maxUnits`, from `koloq.languageServer.maxUnits` (the most units koloq-lsp keeps analysed,
each in an actor of its own: guide H.1; default 4).

### 14.4 Future LSP extensions

The references of a declaration imported from another module of the workspace still go
through that module's last build (guide H.5).

---

## 15. Debugger Support

### 15.1 Architecture: Debug Adapter Protocol (DAP)

```text
┌──────────┐  koloq run --print --json   ┌────────┐
│ VS Code  │ ──────────────────────────► │ koloq  │  builds, then says how `run` starts the
│ (client) │ ◄── program, args, cwd,     └────────┘  program
│          │     vm_args, env
│          │          DAP (stdio)        ┌──────────────────────────────┐
│          │ ◄─────────────────────────► │ koloq-dap <vm_args>   │  the C VM's DAP
└──────────┘                             │ (kqvm-dbg --dap-server)        │  server; the program
                                         └──────────────────────────────┘  runs in its process
```

- **`KoloqDebugConfigurationProvider`**: a launch `program` that is a `.kq` file or a
  package directory is built and described by `koloq run --print --json` (`--profile`,
  program `args` after `--`; spec `koloq` 6.12 rule 5); its `program`, `args`, `cwd`,
  `vm_args` and `env` become the launch configuration. A `.kqx` is debugged as it is, its
  `.kqd` searched beside it. A build failure fills the Problems panel and stops the launch.
- **`KoloqDebugAdapterDescriptorFactory`**: starts `koloq.debug.adapterPath`, else
  `koloq-dap` from the toolchain, with `vm_args` and the toolchain's environment
  plus `env`, in `cwd`. The program runs inside the adapter's process: those are its own.

### 15.2 Supported Features

The adapter supports breakpoints (line, conditional, hit count, log points, function, data),
continue / step over / step into / step out / pause / terminate, threads (actors), stack,
scopes and variables, evaluate (Debug Console and hovers), exception info, loaded sources,
read memory and disassembly. Restart is emulated by VS Code.

The VM is the frame-slot one: the *Registers* scope lists the current frame's slots,
`r0` to the last, then `EXC`; positions (`pc`, `instructionPointerReference`, a
disassembly's addresses) count 32-bit words of the TEXT section, not bytes; the
*Disassembly* view shows the typed operations (`ADDI r0, r1, r2`); the heap starts at
`0x100000`. The protocol is unchanged: the extension shows these values, it does not read
them.

**Actors, signals, reply calls** (kqvm 5 rules 2 to 5; language 11.13 rule 10). Each actor is a
thread (`Actor #2 [Ticker]`); a frame's scopes are *Locals*, *Actor State*, *Current
Message*, the mailbox, *Globals* and *Registers*. A step into an `emit` with subscribers
stops at the start of the first method that receives the signal; that method's current
message is `SIGNAL (no reply)` with its signal (`TickerApi.ticked`); a signal waiting in a
busy subscriber's mailbox is listed `signal TickerApi.ticked to Listener@count from Actor
#2 (1 args)`; a step out of the method a reply call runs stops at the start of the caller's
method after `replyto`. The extension has nothing of its own for them: VS Code's *Call
Stack* and *Variables* show what the adapter gives (`debugSignals.test.ts` checks the five
through the extension's adapter).

**Source paths.** The debug information names each source file by its package and its
path in that package; the launch passes `sourceRoots` (15.4) so that the adapter gives
VS Code the file itself, also when two files of a program and a dependency share a name.
A `.kqx` built from files of no package (`kqc hello.kq`) names them by their path alone:
the launch passes them under the root `""` (15.4).

### 15.3 Launch Configurations (`launch.json`)

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "koloq",
      "request": "launch",
      "name": "Koloq: Debug Current File",
      "program": "${file}"
    },
    {
      "type": "koloq",
      "request": "launch",
      "name": "Koloq: Debug Project (koloq)",
      "program": "${workspaceFolder}",
      "profile": "debug"
    }
  ]
}
```

F5 without `launch.json` debugs the package of the active `.kq` file (or of the folder).

### 15.4 Configuration Attributes

| Attribute | Type | Default | Description |
|-----------|------|---------|-------------|
| `program` | `string` | `${file}` | A `.kq` file or a package directory (built as `koloq run` would), or a built `.kqx`. |
| `stopOnEntry` | `boolean` | `koloq.debug.stopOnEntry` (`false`) | Pause at the start of `main`. Without it, the program runs to the first breakpoint. |
| `cwd` | `string` | `${workspaceFolder}` | Working directory of the program. |
| `args` | `string[]` | `[]` | Arguments passed to the program. |
| `profile` | `string` | `"debug"` | Build profile. |
| `sourceRoots` | `object` | from `koloq run --print --json`; for a `.kqx`, `{"": cwd}` | Package name → directory of its sources. The debug information names each file by its package and its path from there; the adapter finds the files with it. The key `""` is the root of the files of no package: for a `.kqx`, the configuration's `cwd`, else the directory of the open `.kq` file, else the workspace folder or the program's. |

### 15.5 Editor UI & Command Palette Integration

- **Editor Title Action**: "Debug Koloq File" in the editor toolbar (`editor/title/run`).
- **Commands**: `Koloq: Debug Current File` (`koloq.debug.currentFile`) and `Koloq: Debug
  Project` (`koloq.debug.project`) run to the first breakpoint (`stopOnEntry` from the
  setting); `Koloq: Debug Current File, Stopping at the Start of main`
  (`koloq.debug.stepIntoProgram`) pauses at the start of `main`, to step from there.
- **Settings**: `koloq.debug.adapterPath` (default: `koloq-dap` of the toolchain),
  `koloq.debug.stopOnEntry` (default `false`).

---

## 16. Object / Artifact Support

The extension must support `.kqo`, `.kqx`, `.kqs`, and `.kqd` artifacts as first-class output files by version 1.0.0.

Required features:

- Binary file detection.
- Open `.kqo` as structured read-only view.
- Display sections: Data, BSS, Constant pool, Text, Relocation table, Metadata, Debug.
- Show compiled metadata and exported symbols.

---

## 17. Implementation Architecture

### 17.1 Structure (0.5.0)

The extension is written in TypeScript and bundled by esbuild into `dist/extension.js`
(`npm run bundle`; `tsc` type-checks and compiles the tests into `out/`).

```text
vscode-koloq/
  package.json, tsconfig.json, language-configuration.json
  icons/, syntaxes/{koloq,toml}.tmLanguage.json, snippets/{koloq,koloq-toml}.code-snippets
  src/
    extension.ts                       activation, toolchain warning, watchers
    build/resolver.ts                  native toolchain (9.3.1), koloq.toml lookup, koloq runner
    build/runArgs.ts                   remembered program arguments and member (9.2)
    build/taskProvider.ts              `koloq` tasks
    build/commands.ts                  package, run and documentation commands
    build/diagnostics.ts               build output → Problems panel
    lsp/client.ts                      koloq-lsp client
    debug/debugConfigurationProvider.ts  koloq run --print --json → launch configuration
    debug/debugAdapterFactory.ts       koloq-dap
    debug/commands.ts                  debug commands
    ui/statusBar.ts                    package, profile, build / run / test buttons
    manifest/toml.ts                   TOML reader keeping positions
    manifest/schema.ts, validate.ts    koloq.toml rules (9.8)
    manifest/provider.ts               koloq.toml diagnostics, completion, hover
    manifest/lockCheck.ts              lock check on save, "Lock now" lens (9.2 bis)
    manifest/config.ts, policy.ts      ~/.koloq/config.toml and *.policy.toml (9.2 ter)
    manifest/extschema.ts, extschemaEditor.ts  configuration schemas (9.2 ter)
    manifest/actorClasses.ts           class, factory, expose completed from koloq/actorClasses (9.2 ter)
    packages/addWizard.ts              the Add Dependency wizard
    packages/importFix.ts              quick fix of an unresolved import
    packages/release.ts                Release Package
    testing/koloqTests.ts              koloq test --json, its events
    testing/testExplorer.ts            the Test Explorer (9.2 ter)
    manifest/remoteCompletion.ts       index and git answers for koloq.toml completion (9.8)
    packages/metadata.ts, packagesView.ts  the Koloq Project view (9.2 bis)
    test/runTest.ts, test/suite/       integration tests (19.2)
  test-fixtures/hello/                 the package the integration tests open
```

### 17.2 Generated constants

The extension should avoid duplicating compiler data manually when possible.

Recommended approach:

- Add a generation script that reads `appendix-b-keywords.md`, `appendix-a-grammar.md`, and the lexer's keyword table `toolchain/kqtc/frontend/token/kinds.kq`.
- Generate TypeScript constants for keywords, types, operators, annotations, and snippets.
- Commit the generated constants, so that the extension needs no toolchain sources at run time. `scripts/gen_kqa_instructions.js` does so for the KQA instruction table (`src/kqa/instructions.generated.ts`), `scripts/gen_natives.js` for the natives' names (`src/profile/natives.generated.ts`).

Example generated files:

```text
src/language/generatedKeywords.ts
src/language/generatedTypes.ts
src/language/generatedOperators.ts
```

### 17.3 Runtime extraction alternative

As an alternative, the extension could read the token list from the toolchain at activation time. This is more dynamic but needs the compiler's sources on the machine; static generation is the recommended approach.

---

## 18. Build & Execution Service (`koloq`)

### 18.1 Responsibilities

The build service manages execution for both project packaging (`koloq`) and standalone compilation (`kqc`):

- Detect `koloq.toml` manifests and workspace roots (`[workspace] members = [...]`).
- Resolve the `koloq` executable (`koloq.cliPath`, `KOLOQ_STD_BIN`, `PATH`).
- Inject required environment variables (`KOLOQ_STD_LIB`, `KOLOQ_HOME`, `PATH`).
- Execute build, run, test, lock, clean, and doctor processes.
- Stream execution logs to the `Koloq Build` output channel.
- Propagate compiler and package diagnostics to the VS Code Problems panel via problem matchers.
- Drive status bar updates (active package, active profile, build state).

### 18.2 Output Channels

The extension provides a dedicated output channel for all package and compiler operations:

```text
Koloq Build
```

All commands (`koloq.package.build`, `koloq.package.run`, `koloq.package.envDoctor`, etc.) write timestamped, structured logs to this channel and reveal it upon failure.

### 18.3 Command Resolution Order

The toolchain's commands are found as 9.3.1 says (`koloq.cliPath` → `KOLOQ_STD_BIN` →
`PATH`); there is no Python fallback.

### 18.4 Workspace & Monorepo Support

When opening a directory containing a `koloq.toml` with:

```toml
[workspace]
members = ["core", "app", "libs/*"]
```

the extension runs `koloq` from the active file's directory, so that the member it is in
is the current member (spec `koloq` 1.3); `koloq build` at the root builds all members
into the shared `target/<profile>/` with one `koloq.lock`. The member
(`-p`) is chosen in the status bar (9.2).

---

## 19. Testing Requirements

### 19.1 Unit tests

Unit tests should cover:

- Keyword list generation.
- Type list generation.
- Operator list generation.
- Diagnostic parser.
- Command argument builder.
- Completion provider logic.
- Signature help provider logic.
- Document symbol parser.
- Path resolver.

### 19.2 Extension tests

`npm test` compiles, bundles and runs the integration tests (`src/test/suite/`) in a real
VS Code (`/usr/share/code/code`, or `KOLOQ_TEST_VSCODE`) with a temporary profile, on
`test-fixtures/hello`, with the toolchain of the development environment. `runTest.ts` drops
`ELECTRON_RUN_AS_NODE` and `VSCODE_*` so that it also runs from a VS Code terminal.

- `koloq-lsp.test.ts`: language id; hover with the doc-comment; definition; references;
  document symbols; completion (names in scope, keywords, members of a module); signature
  help; rename edits; an error published as a diagnostic, then cleared.
- `debug.test.ts`: a breakpoint stops the program on its line, the stack's top frame is
  that line of that file, the program then runs to its end with its arguments; with two
  files of the same name, each breakpoint stops in its own file (15.2).

The other suites of `src/test/suite/` cover the Koloq Project view, dependency
management, `koloq.toml` support, the Test Explorer, KQA and `.kqa`, built packages, the
profiler and the runtime files. Not covered: the tasks.

### 19.3 Manual tests

Manual test scenarios:

- Open a valid `.kq` file.
- Check syntax highlighting.
- Trigger keyword/type completion.
- Trigger member completion after `.`.
- Compile a `program`.
- Compile a `module`.
- Introduce a syntax error and verify the Problems panel.
- Use Go to Definition on a local variable.
- Use Go to Definition on a `module.symbol`.
- Use hover on a doc-commented function.
- Verify signature help on a function call.
- Generate koloq-doc and open the preview/browser.
- Set a breakpoint and run the program with the DAP debugger.
- Run doc-tests for a doc-commented function.
- Open an `.kqo` file in the artifact viewer.

---

## 20. Versions

What each version of the extension brought is in the changelog (§23). Since 0.5.0 the
extension uses the native toolchain only and goes through `koloq` for everything a package
does (§9.1).

The extension has its own repository, `vscode-koloq`, apart from the toolchain's. Its
version is `package.json`'s alone, `MAJOR.MINOR.PATCH` (the Marketplace takes no pre-release
tag), 0.x until the toolchain's 1.0.0: `npm version <V> --no-git-tag-version` writes it and
the lock. A published version is tagged `v<version>`, and the workflow `vscode-publish`
publishes it from that tag.

Its tests read some of the toolchain's test data from a Koloq checkout, named by
`KOLOQ_TREE`: the language specification's keywords, the test policies, the time
module's durations, the base schema of the standard library. Without it, those tests fail and say so.

---

## 21. Acceptance Criteria

A version of the extension
is accepted when, on a copy of `Koloq-Samples` built with `koloq build`:

- Opening a `.kq` file activates the extension (language `koloq`), and every source of the
  samples opens in koloq-lsp without an error: their imports (the workspace's members, the
  dependencies in the store) are found.
- Hover, go to definition, find references (across the units of the workspace, without a
  build), document symbols, rename, completion and signature help answer (§14).
- *Format Document* keeps the tokens of every source and is idempotent (§12); the quick
  fixes of guide H.3 apply.
- `koloq.toml` has its completion, hover, checks and snippets (§9.2); the Packages view,
  Add Dependency, the lock check and Release go through `koloq` (§9.1).
- Build, Run and Debug go through `koloq` and `koloq-dap`: a breakpoint stops on its
  line, in its own file when two files share a name (§15).
- The Test Explorer runs the test programs and the doc tests (§9.2 ter); `koloq doc` builds
  and previews the documentation.
- `.kqa` and `.kqa` files have their language support; a compiled file opens on its page and
  disassembles on request (§9.2 quater, quinquies).
- The integration tests pass (§19.2) and the extension packages as a `.vsix`.

---

## 22. References

- `doc/lang/guide/` — complete language reference (all chapters and appendices).
- `doc/lang/guide/appendix-a-grammar.md` — grammar.
- `doc/lang/guide/appendix-b-keywords.md` — keywords.
- `doc/lang/guide/appendix-c-operator-precedence.md` — operator precedence.
- `doc/lang/guide/appendix-d-format-specifiers.md` — format specifiers.
- `doc/lang/guide/appendix-f-koloq-doc.md` — the documentation generator `koloq-doc`.
- `doc/lang/guide/appendix-g-koloq.md`, `doc/tools/spec/koloq/` — the package manager `koloq`.
- `doc/lang/guide/appendix-h-koloq-lsp.md` — the language server `koloq-lsp`.
- `doc/tools/spec/kqc.md` — the compiler `kqc`.

---

## 23. Changelog

### Unreleased
- The profile viewer reads the VM's wait for a reply, `[wait reply]` (a wait without
  `native_id`): named, under the function that waited, out of its self+nat and of the order
  by self time, counted in the time waited the head now gives, hatched in the flame graph and
  the timeline (§9.2 octies).

### v0.20.0
Before the 1.0: what `koloq` gained for the actor interfaces and the built packages.
- A new extension for VS Code: `koloq.koloq-vscode`, its `.vsix` `koloq-vscode-0.20.0.vsix`;
  up to 0.19.1 it was `nxlang.nx-vscode`. VS Code does not update one into the other: the
  new one is installed, then the old one uninstalled
  (`code --uninstall-extension nxlang.nx-vscode`), since both would register the same
  languages and commands. What the old one kept for itself does not pass to the new one:
  its settings under its own names, the keybindings and tasks naming its commands, its
  state (the recent choices of its pickers, the trust given to a workspace's tools).
- The assembly language is KQA, as the toolchain names it: the language `kqa` (`source.kqa`),
  its settings `kqa.*` and its command `kqa.showInstructionHelp`. Until 1.0, a setting not
  set under `kqa.*` is still read under its former name `nxa.*`. The header of a dynamic
  library's listing is recognised as `kqdis` writes it, `KQD`.
- The names of Koloq, as the toolchain took them: the identifier `koloq.koloq-vscode`
  ("Koloq"), the language `koloq` (`.kq`, `source.koloq`), `.kqa` for KQA and the
  listings of `kqdis`, the binaries `.kqx`, `.kqo`, `.kqs`, `.kqd`, `.kqp`, the profiles
  `.kqprof`, `koloq.toml` and `koloq.lock`, the settings and commands `koloq.*`, the
  debugger type `koloq` (`koloq-dap`), the variables `KOLOQ_*`, the codes `KQC-`,
  `KQA-`, `KQL-`, `KQVM-E`. The tools keep their names (`kqc`, `koloq`, `kqvm`...) and the
  icons theirs, for now. The target kinds of `koloq metadata` are read under both names.
- The extension's own repository, `vscode-koloq`, with its history: its version in
  `package.json` alone, its tests reading the toolchain's test data through
  `KOLOQ_TREE` (§20), its publication by the workflow `vscode-publish`.
- The toolchain it needs: `>=1.0.0-rc.1`, the first one whose tools bear the names of Koloq;
  an older one has the former names, which the extension no longer calls.
- Debugging a `.kqx` built from files of no package opens their sources: the launch
  passes the root `""` of `sourceRoots` (§15.4).
- Completion after a dot (`x.`, `io.`) lists the members again: a dot ends a word (§5.6).
- The profile viewer names the natives and their waits (`[native actor_await_all]`), as
  `koloq-prof report` does, no longer by their id (§9.2 octies).
- `koloq.toml`: `[package].schemas`, completed, documented and checked.
- *Koloq: Write OpenRPC Document* (`koloq openrpc`): the document opened once written; a
  package without `schemas = true` is offered to add it.
- *Koloq: Check Interface Contract* (`koloq contract check`).
- A `.kqp` shown: its bill of materials (components, licenses), its schema files, the policies
  it was built under, the reserved `[schemas]`; *Show Bill of Materials* opens its `sbom.cdx.json`.
- Actor descriptors: `[stream]` (`credits`, `when_full`), `[lifecycle].start` and `[relations]`
  (`requires`, `wants`, `after`, `binds_to`, `part_of`, `ready`, `ready_timeout`) completed,
  documented and checked as `koloq build` checks them; a list of targets on one line is a value,
  no longer an error of TOML.
- The compilation policies (koloq 2.17): `[policy]` (`files`, `profiles`) in `koloq.toml` and
  `[policy].files` in `~/.koloq/config.toml`, completed, documented and checked; the language
  server hears of a change of a `*.policy.toml` or of the configuration.
- `*.policy.toml`: a language of its own, checked with the compiler's messages (`KQC-E377`),
  its headers, keys, effects, notions and targets completed, documented on hover; its
  `[packages]` (`koloq` 2.18) checked as `koloq` reads it.
- Configuration schemas (`koloq` 2.19): `*.schema.toml` a language of its own, checked,
  completed and documented; in a manifest or a descriptor, the tables the standard library's
  schemas describe checked with `koloq`'s messages, documented on hover, their keys completed.

### v0.19.1
The RC1's extension.
- The language is named Koloq in what the extension shows and in its documents: the titles
  and categories of the commands (*Koloq: Build Project / Workspace*), the views, the
  languages' names, the output channels, the messages, the snippets. Identifiers (commands,
  settings, language ids) do not change; the language's alias `Koloq` leaves.
- The error of a `.kqp` built for another ABI is placed at its dependency in `koloq.toml` when
  the ABI is named `koloq-…` too (the betas' is `koloq-…`).
- Not yet tried by hand under Windows.

### v0.19.0
The language's forms of the RC1.
- `.kq`: `a?.b`, `a?.m()` and `a ?? b`, each one symbol; `try e catch (e : C) v` as a value
  (it needed no change).
- `.kq`: a generic typedef and typealias (`typedef Result<T> variant<…>`, `typealias Pair<T>
  tuple<T, T>`), the literal of a generic case (`Result<int32>.Ok { value: n }`) and a literal
  whose type is declared (`val o : Result<int32>.Ok = { value: m }`): their values are not types.
- `.kq`: the parameters of a lambda, with or without their types (`| x, y | { … }`,
  `|x : int32| -> int32 { … }`, `-> R` optional), shown as parameters, its `|` apart from the
  bitwise or.
- The toolchain it needs: `>=1.0.0-beta.6` (build 27), the first one whose kqc accepts these
  forms.
- Not yet tried by hand under Windows.

### v0.18.1
- Snippets: `sumtype` (a typedef whose variant has its cases in line), `matchcase` (a match
  on its cases) and `using`.
- `.kq`: the values of an unqualified literal (`Point { x: a }`, `Box<int32> { v: n }`, after
  `=`, `(`, `,`, `[`, `:` or `return`) are no longer shown as types.
- Not yet tried by hand under Windows.

### v0.18.0
Sum types, `using`, destructuring and the patterns of a match.
- `.kq`: `using (f = e) block`, `using` a keyword before `(` only; `abstract` before several
  modifiers (`abstract exclusive partial class`); a declaration by destructuring
  (`val (a, b) = t`, `var (x : int32, _, (y, z)) = t`, `val { x, y } = p`, `for val (k, v) in m`),
  each name of the target shown declared; the literal of a case (`Shape.Circle { r: 2.0 }`)
  and the struct pattern of a match (`{ x: 0, y: y }:`), whose fields are not annotations and
  whose values are not types; after `is` and `isfrom` a type, and the `:` of a match's branch
  no longer read as an annotation (`_: throw E()`, `is int32: print(…)`).
- Not yet tried by hand under Windows.

### v0.17.0
The language of LC10's beta, and the machine's configuration.
- `.kq`: the compound assignments `*= /= %= &= |= ^= <<= >>=` (`<<=` one operator, a shift
  no longer shown as two comparisons), `a..=b`, a float with an exponent (`1e9`,
  `2.5e-3`), the labels of a loop (`outer: for`, `break outer`, `continue outer`);
  `operator string ()`, `operator []=`, the unary and bitwise operators of a class;
  `abstract` before a class and a method, a name elsewhere; `freeze` and `frozen`; in a doc
  comment, its tags and `@effect read-only | destructive | may-repeat`.
- KQA: `fnobj(T, ...) -> R`, a function value held by a member (the KQA guide, 5.10), with
  its hover.
- `~/.koloq/config.toml`: checks, completion and hover (§9.2 ter), an index's `ssh` and `http`
  among them.
- *Install Application…* and *Run Application…*: *Over SSH…*, an archive or a delivery folder
  (§9.2 septies); an application from a folder is not shown *pinned*, and *Reconfigure…*
  installs it again with its signer and its package (a GitHub release with its signer).
- The profile viewer: the frozen region (`frozen`, koloq-prof 3.9) in the *Heap* tab, its size
  reserved by `kqvm --frozen-size` and taken, its objects by type, the sites of `freeze`.
- Not yet tried by hand under Windows.

### v0.16.0
The 1.0 language, KQA and the actor runtime's files.
- `.kq`: interfaces and actor interfaces, `implements`, explicit implementations
  (`fn CartApi.total`, `super.CartApi.total()`), operators in an interface, `exclusive`,
  `transient`, the constraints `is not exclusive` and `is actor interface`, the signals
  (`signal`, `emit`, `subscribe`, `unsubscribe`, `handles`), `within` and `replyto`; the
  contextual words stay names elsewhere.
- KQA and `.kqa`: names between backquotes, `.package`, `.extern T type [kind]` and the
  `from …` of an `.extern` line, `interface`, `implements`, `exclusive`, `transient`, `signal`,
  the `handles` clause; an external type is a type, not a symbol. The instruction table has
  the twelve wide forms (199 operations).
- Actor descriptors and `runtime.toml`: durations in strings, the names before 1.0 refused,
  `heap_size`, `stack_size` (a size in a string, or a number of bytes), `[mailbox]`; what
  `koloq build` refuses as TOML in a descriptor, on its line.
- Snippets: interfaces, signals, reply calls, `await … within`, `scheduleAt`, `os.signal`;
  they compile and run together.
- An icon for `.kqa` files (`icons/kqdis-file.svg`).
- Debugging: the signals and the reply calls checked from VS Code through the extension's
  adapter (a step into an `emit`, the current message of a signal, a waiting signal, a step out
  of a reply call).
- `koloq.toml`: the default index is named `koloq`, after the project's rule of names: an
  `[indexes]` key `koloq` is refused, `koloq` is an ordinary index name.
- The toolchain it needs: `>=1.0.0-beta.5` (the runtime files and the snippets follow it).

### v0.15.1
`partial actor class` on every piece of an actor class: the language's rule now (spec 8.12;
a `partial class` piece of an actor class is an error of kqc).
- The runtime files find a class in pieces once, at the piece that carries its header (`export`,
  `extends`): go to definition and hover from a descriptor, the choice of *Create Actor
  Descriptor*.
- The outline of an `actor class` starts at `actor`, of a `partial actor class` at `partial`
  (it started at `class`).
- `MANUAL_CHECKS.md` part 5: the actor check written with `actor` on both pieces.

### v0.15.0
Classes in pieces, `partial class` (the language's spec 8.12).
- `partial` highlighted before `class` and `actor class`, an ordinary name elsewhere;
  completed by koloq-lsp with its form; the snippet *Partial Class*.
- The outline shows, in each file, the piece of a class written there with its members.
- A `partial actor class` is an actor class for the runtime files: its descriptors find it,
  *Create Actor Descriptor* offers it.

### Unreleased
Running and installing built packages (§9.2 septies).
- *Run Application…* (a file, the index, a URL, a GitHub release) in a terminal, the
  required variables asked, a secret masked and never written.
- *Install Application…*, and the "Koloq Applications" view: *Run*, *Update*,
  *Update All*, *Reconfigure…*, *Uninstall…*, *Reveal Installation*.
- The view of a `.kqp` shows its programs, variables and C libraries.
- `"kqp"` in a launch configuration debugs a built package.
- `[env.<NAME>]`, `[indexes]` and a dependency's `index` in `koloq.toml`; a built
  package dependency's `mirrors`.
- A machine with the Koloq runtime only (`kqvm`, `kqapp`) is recognised.
- The names (§9.2 septies, *The words*): the *Koloq Project* view (was *Koloq Packages*),
  the *Koloq Applications* view (was *Koloq Installed Programs*), *Run / Install /
  Update / Reconfigure / Uninstall Application…*, *Pack Package (.kqp)…*.
- Running, installing, listing, upgrading, uninstalling, debugging and verifying an
  application go through `kqapp` (the toolchain's new tool, 2026-11-05); *Rebuild it*
  through `koloq verify-build`.
- `.kqp` has its icon (`icons/kqp-file.svg`, §2.2); `.kqa` has one language, `kqa`, with
  `icons/kqa-file.svg` (the unused `koloq-asm` and the old `kqa.svg` removed).

### v0.13.0
`await` and `async` in the language (§5, §13.9).
- `await` and `async` as control flow; `=>` and `~>` shown as invalid; `actor` a keyword
  only before `class`; `constructor` no keyword; `0o` literals.
- Snippets for actor messages: `await`, `async`, `await future`, `await all_responses`,
  `await first_response`.
- The `.kqa` hovers of the message instructions name `await` and `async`.

### v0.12.1
The toolchain's settings, after an installation on another machine (§9.3.1).
- The language server starts again after a start that failed: the change of a setting
  could no longer restart it, only reloading the window did.
- The path settings are checked at activation, when one changes and by *Koloq: Check
  Toolchain*; each problem names its setting.
- `~` in a path setting; a directory in `koloq.languageServer.nativePath` or
  `koloq.debug.adapterPath` means the tool in it.
- A path typed by hand restarts the server once, on its last value.

### v0.12.0
The language server on actors, built packages.
- Built packages, `.kqp` (§9.2 sexies): *Pack Package…*, *Publish Built Package…* (the upload
  to a GitHub release included), *Verify Built Package…*, *New Signing Key…*, `--pack` and the
  upload target in *Release Package…*; a `.kqp` opens read-only; `kqp`, `checksum` and
  `signer` in `koloq.toml`; built, prebuilt and signed packages in the Packages view;
  `koloq`'s errors on a built package placed at the dependency's entry.
- A dependency without its sources (a `.kqp`), or a library whose sources koloq-lsp is not told:
  *Go to Definition* opens a read-only API view, from the documentation the library embeds.
- koloq-lsp answers from actors that own their analysis: a hover during an analysis in under
  100 ms, the first hover twice as fast, a lower peak of memory;
  `koloq.languageServer.maxUnits`.

### v0.11.0
Global libraries, tools from packages, tests on the toolchain's test engine.
- Global libraries (`[resolution] allow_global_libs`): checked and documented in
  `koloq.toml`, shown in the Koloq Packages view.
- Tools from packages: `[tool-dependencies]` and the build steps in `koloq.toml`; the tools
  in the Packages view, *Run Tool…*, a task per tool; a failing step placed in the manifest.
- Tests on the toolchain's test engine: the cases of `tests/cases.toml` in the Testing view,
  a wrong output as a diff, why a test failed; `cases.toml` checked as you type.
- A README (the extension's page) and a logo with transparent corners.

### v0.10.0
The alpha: its version in `VERSION`, its `.vsix` shipped with the toolchain's build `b2`.
The language server on the project model. Checked on a copy of
Koloq-Samples (§21): its 76 sources open without an error, keep their tokens when formatted.
- koloq-lsp finds the imports of git and index dependencies built in the store, and goes to
  their sources (koloq metadata's `lib_dirs`, spec 6.21); after a build, the open documents
  are analysed again (the client watches manifests, locks and libraries).
- Format Document / Format Selection on `.kq` files, by koloq-lsp: conservative, on the
  tokens (§12); `koloq.format.keepConsecutiveBlankLines`.
- Quick fixes from koloq-lsp (import a library used without its import, `_ =`, a stray `;`,
  `override` added or removed, a stale `@param` / `@returns`), and *Document* / *Add the
  missing @param / @returns* on a function (guide H.3).
- Find All References reaches the other units of the workspace without a build: koloq-lsp
  compiles the document's module first (guide H.2).
- The debugger stops in the right file when two files share a name (a program's and a
  dependency's `util.kq`; integration test).
- The toolchain it needs is checked at activation (`>=1.0.0-alpha.1`): too old or missing
  is said at once (9.3.1); *Koloq: Check Toolchain*.
- A command run with the focus on a panel or a terminal acts on the package of the last
  file edited (it found no `koloq.toml` and did nothing); *Run Project with Arguments* and
  *Select Workspace Member* say so when there is none.
- `[link]` is accepted in a Koloq package too: `kqc` takes the link options; a mixed package's `kqd` cannot give `init` / `fini` yet (koloq spec 2.13).

### v0.9.0
Driving `kqc` / `kqa` / `kql` from the manifest (koloq spec 2.13),
mixed `nx` + `kqa` packages, the Koloq assembly and its disassembly in this extension.
- `.kqa` files: the support of kqa-vscode merged, on the assembler's own instruction
  table (9.2 quater); `vscode/kqa-vscode` is retired.
- `.kqa` files: highlighting, outline and folding, go to a call target, a label, a data
  row or a source line, hover on an instruction (9.2 quinquies).
- `.kqo` / `.kqx` / `.kqs` / `.kqd` open on a light page with *Disassemble* (`kqdis --source`,
  cancellable); *Show Instructions for This Line* from a `.kq` file.
- `koloq.toml`: `[compile]` (`warn-doc`), `[link]` (`entry`, `binding`, `init`, `fini`; a
  `language = "kqa"` package only), `[build] asm-dir`, a dependency's `link`, a profile's
  `warn-doc` — completion, hover, checks, snippets (koloq spec 2.3, 2.4, 2.13).

### v0.8.0
Tests and docs. Checked on a copy of Koloq-Samples: vault's five
test programs found, run and reported through `koloq test --json`. With
0.7.1 and 0.7.2 (the Add Dependency fixes), new in 0.8.0:
- The Test Explorer: the test programs of each package, and the examples of its
  documentation comments as doc tests (`koloq test` runs them, koloq spec 6.13); results
  from `koloq test --json` as they come (9.2 ter).
- `[dev-dependencies]` is now `[test-dependencies]` (koloq, 2026-10-26: "dev" read as
  "available to `src/` while developing", which these never are): schema, completion,
  hover, the wizard's *Test dependency* (`koloq add --test`), `test` in the Packages view;
  the old table is reported with the new name.
- Quick fix *Move `foo` to [dependencies]* on an `import foo` of a test dependency (koloq
  now adds a hint to that build error too).

### v0.7.2
- Add Dependency writes each step in the *Koloq Build* channel (`[add] …`: the source,
  the `git ls-remote` run and what it found, `koloq add`), and an error of a step shows
  that channel as well as the notification.

### v0.7.1
Fixes from the first manual test of 0.7.0:
- Add Dependency offers the member of the active file first ("current file"), then the
  one selected in the status bar; the status bar's choice no longer comes first.
- From a git repository: the list of tags opens at once, busy while git reads them, and
  closes with git's error when it fails. Git may not ask for credentials (no terminal
  prompt, no askpass, ssh in batch mode): a repository that needs them fails at once
  instead of waiting for the timeout. The same for the tag completion of `koloq.toml`.

### v0.7.0
Packages, dependencies and workspaces managed from the editor,
every change through koloq. Checked on a copy of Koloq-Samples: a git dependency added to
one member, seen in the view, that member built, run and cleaned alone. New in 0.7.0:
- Program arguments for Run and Debug (`Koloq: Run Project with Arguments...`), and the
  workspace member chosen in the status bar (`-p`) (9.2).
- The Koloq Packages view: packages, dependencies with their locked versions, the lock's
  state; update, remove, why, lock from the view (9.2 bis).
- "Koloq: Clean Project" chooses what to clean (everything, a profile, the docs, `.koloq/`,
  a member), lists it with sizes and asks for a confirmation that calls out run-time data
  (`koloq clean`, spec koloq 6.20).
- Completion of package names, versions, tags and branches in the dependency tables (9.8).
- Quick fix "Add dependency `foo`" on an unresolved `import foo`.
- Remove / Update / Why Is It Here? from the palette too.
- `Koloq: Release Package...`: `koloq release` after a dry run and a confirmation.
- The Packages view shows the locked packages missing from the store (`env doctor`) and
  offers Fetch; Clean and Fetch in its menu.
- Documentation: `--format` and `--deps` (settings `koloq.doc.format`,
  `koloq.doc.includeDependencies`), written where `koloq metadata` puts the target
  directory; a Markdown index opens in the Markdown preview.
- "Add Dependency" is a wizard: the package index with its versions, workspace members, git
  with its real tags and branches, a local folder; then test / optional / features.
- The lock checked on each save of `koloq.toml`, a "Lock now" code lens on a drift; setting
  `koloq.package.lockOnSave` (9.2 bis).

### v0.6.0
The machine interface of koloq and `koloq.toml` as a first-class
file. With 0.5.3 and 0.5.4 (below): `koloq.toml` / `koloq.lock` languages, grammar, checks
with positions, completion, hover and snippets; build errors in the Problems panel; the
debugger opens a package's sources and runs to the first breakpoint. New in 0.6.0:
- The build before a debug session reads koloq's `--json` events: its
  diagnostics, warnings included, reach the Problems panel (8.2).

### v0.5.4
- Debugging runs to the first breakpoint: the debug commands and the proposed launch
  configurations no longer force `stopOnEntry`, which comes from `koloq.debug.stopOnEntry`
  (`false`). `Koloq: Debug Current File, Stopping at the Start of main` pauses at `main`
  for stepping (15.4, 15.5).

### v0.5.3 (preview of 0.6.0)
- `koloq.toml` and `koloq.lock` have their languages and a TOML grammar; `koloq.toml` gets
  diagnostics with positions, completion, hover and snippets (9.8).
- Build errors reach the Problems panel again: the problem matchers and the parser read
  the current `file:line:column: error[CODE]: message` of kqc and koloq's
  `error: file:line:column:` (8.2, 10.4); koloq names the package's files, not its copies.
- Debugging a package opens the right source: the launch passes `sourceRoots` (the
  `source_roots` of `koloq run --print --json`) to the adapter (15.4).

### v0.5.2
- `koloq` tasks and commands run from the active file's directory (else the package's), so
  that `koloq` finds the project and, in a workspace, the member the file is in — they ran
  in the workspace folder, which fails when it is a directory above the package
  (`no koloq.toml in … or any parent directory`).

### v0.5.1
- Without a toolchain (VS Code started from the desktop, no `koloq.cliPath`), the language
  server is not started: its output says to set `koloq.cliPath` instead of failing with
  `spawn koloq-lsp ENOENT`; it starts as soon as the setting changes.

### v0.5.0
- **Native toolchain only.** The Python toolchain (venv, `koloq.source` parsing,
  `python -m ...`) is no longer used. Commands from `koloq.cliPath` →
  `KOLOQ_STD_BIN` → `PATH`; `KOLOQ_STD_LIB` / `KOLOQ_STD_DOC` from their variables or beside
  `bin/`; a warning with a link to `koloq.cliPath` when the toolchain is not found.
- **Everything through `koloq`.** Standalone `kqc` mode removed (`koloq.compileCurrentFile`,
  `kqc` task type); `Run Current File` runs its package.
  Documentation by `koloq doc` into `<target>/doc/`.
- **Language server**: `koloq-lsp` only (the Python language server option is gone).
- **Debugger**: `koloq-dap`, launched from `koloq run --print --json` (build included,
  no `preLaunchTask`); `program` may be a `.kq` file, a package directory or a `.kqx`.
- **Settings removed**: `koloq.pythonPath`, `koloq.compilerPath`, the package manager's path,
  `koloq.languageServer.implementation`, `koloq.languageServer.module`,
  `koloq.debug.adapterModule`, `koloq.debug.autoBuild`; **added**: `koloq.debug.adapterPath`.
- **Packaging**: bundled by esbuild (`dist/extension.js`); `node_modules`, sources, tests,
  `specification.md` and the work plan left out of the `.vsix`.
- **Tests**: integration tests in VS Code (`npm test`), first check of `koloq-lsp` from VS Code.

### v0.3.10
- Aligned environment resolution strictly with the two-step activation sequence of the development environment (`source .venv/bin/activate && source .venv/pkm/koloq.source`).
- Added automatic discovery and parsing of `koloq.source` (`findKoloqSource` / `parseKoloqSource`) to extract `BUILDDIR`, `DEVENV`, `HOMEDIR`, `KOLOQ_STD_LIB`, `KOLOQ_STD_DOC`, `ROOTDIR`, `PYTHONPATH`, and CLI bin directories (`kqc`, `kqvm`, `kqa`, `kql`, `kqdis`, `koloq`).
- Updated `koloq.runCurrentFile` terminal execution to source `.venv/bin/activate` and `.venv/pkm/koloq.source` before invoking `kqvm`, providing full interactive environment setup and Koloq prompt branding.
- Enhanced binary discovery across `PATH` and added explicit `-std` argument propagation in standalone compilation (`resolveKqcInvocation`), resolving `root` and module resolution errors when running files outside the `Koloq` checkout.
- Unified LSP (`client.ts`) and DAP (`debugAdapterFactory.ts`) environment synthesis via `resolveKoloqEnvironment`.

### v0.3.9
- Silenced compiler outputs from the Output panel during standalone compilation and debug pre-launch, preventing the Output panel from automatically popping up over the editor/terminal.
- Directed compilation diagnostics exclusively to the VS Code Problems panel (`koloq-compiler` DiagnosticCollection).
- Completely overhauled code snippets (`koloq.code-snippets`) to strictly conform to the authoritative Koloq grammar and standard library APIs:
  - Corrected `println` and `print` to `io.println` and `io.print` (requiring `import io`).
  - Added proper class declarations with mutable attributes (`var`/`val`), mutating constructors (`fn init(...) var`), and instance methods without explicit `self` in parameters.
  - Fixed actor class snippets to explicitly inherit from `Actor` (`actor class Name extends Actor`) and use `spawn<T>()`.
  - Corrected `extension` syntax to `extension<myself: T is Type>`.
  - Fixed `for` loop snippet to `for var i in 0..10` (`var` required for inline range loop variables).
  - Added missing idiomatic snippets: `import`, `constructor`, `mutating method`, `class extends`, `typedef`, `typealias`, `try catch finally`, and doc comments (`/# ... #/`).

### v0.3.8
- Populated compiler errors and warnings into the VS Code Problems panel (`koloq-compiler` DiagnosticCollection) on compile failure during debug pre-launch and standalone execution.
- Added regex parser for `kqc` / `koloq` compiler output lines matching `file(line:col): message`.
- Added fallback diagnostics for general compilation errors without explicit source coordinates.

### v0.3.7
- Integrated Debug Adapter Protocol (DAP) launch and attach configurations for `kqvm`.
- Added configuration provider with automatic pre-launch compilation of `.kq` source files.
- Fixed syntax error in compiled `out/build/resolver.js`.

### v0.3.6
- Fixed VM and compiler execution in terminal: ensured invocation always uses the virtualenv Python (`.venv/bin/python3`) with `PYTHONPATH` and `KOLOQ_STD_LIB` prefixed, avoiding system Python shebang dispatch and resolving `ModuleNotFoundError: No module named 'blake3'`.

### v0.3.5
- Fixed VSIX packaging: bundled runtime `node_modules` (including `vscode-languageclient` and its dependencies) into the `.vsix` package, resolving activation failure (`Cannot find module 'vscode-languageclient/node'`) and unblocking all contributed commands including `koloq.runCurrentFile`.

### v0.3.4
- Added `Koloq: Run Current File` (`koloq.runCurrentFile`) command to compile standalone `.kq` files (or run package target) and execute via `kqvm` in an integrated terminal (`Koloq Run`).
- Added Play button (`$(play)`) contribution in editor title run bar (`editor/title/run` menu group `navigation@1`), positioned next to Debug (`navigation@2`).
- Integrated automatic document saving and terminal reuse/recreation.
- Added `resolveKqvmInvocation` supporting environment variables (`VIRTUAL_ENV`, `PYTHONPATH`, `KOLOQ_STD_LIB`, and future `KOLOQ_CLI_PATH`).

### v0.3.3
- Added official file icon contributions and associations for all Koloq file extensions (`.kqx`, `.kqo`, `.kqs`, `.kqd`, `.kqa`, `.kq`).
- Cleaned up deprecated `activationEvents` in package.json.

### v0.3.2
- Implemented complete toolchain environment synthesis matching the development environment (`VIRTUAL_ENV`, `PYTHONPATH`, `PATH`, `KOLOQ_STD_LIB`).
- Added forward-compatibility support for `KOLOQ_CLI_PATH` / `KOLOQ_BIN_DIR` and `koloq.cliPath`.
- Documented intermediate Python toolchain restrictions in §9.3.1 and §10.2.


