# Manual checks

To run in VS Code with the `.vsix` under test and an up-to-date toolchain
(`build/build.sh all`). Each scenario says what to do and what you should see. Tick
the boxes as you go; note next to a box whatever differs.

**Setup.** Install the `.vsix` (*Extensions › … › Install from VSIX…*), reload the
window, open a Koloq project (for example `Koloq-Samples/Probe`, or a package created by
`koloq new demo`). The *Koloq Build* output must say `[toolchain] … ok`.

---

## 1. Import aliases

In a `.kq` file of a program, write:

```koloq
import io as out
import encoding.json as json

fn main() {
    out.println("a")
    var v : json.JsonValue = json.parse("[1]")
    out.println("b")
}
```

- [ ] **Highlighting**: `import` and `as` as keywords; `io`, `out`, `encoding.json`,
      `json` as module names (the same color as in a plain `import io`).
- [ ] **Hover on `out`** in `import io as out` *and* in `out.println`: "imported as
      `out` -- **io**: the standard library (…)".
- [ ] **Completion**: after `out.` → the functions of `io` (`println`, `print`…).
- [ ] **Completion of `as`**: on a line `import log ` (trailing space), Ctrl+Space offers
      `as` (and no other keyword).
- [ ] **Go to Definition** (F12) on the `out` of `out.println` → jumps to the `out` of the
      line `import io as out`. On `println` → the source of `io`.
- [ ] **References** (Shift+F12) on `out` → the import line and both `out.println`.
- [ ] **Rename** (F2) `json` to `js` → the import and both uses change; the code still
      compiles. Renaming to `out` → refused ("already declared/used"). Renaming to
      `var` → refused ("is not a name").
- [ ] **Shadowing**: in another function, `var out = "x"` then `out.len()`; the alias's
      references do not include that `out`.
- [ ] **Error KQC-E316**: add `io.println("c")` → error "The module 'io' is
      imported as 'out' …". *(Known: it underlines `println` instead of `io`.)*
- [ ] **Error KQC-E315**: an extra `import log as out` → error on the second `out`.

## 1a. Importing the package's library after a Clean

- [ ] Open `Koloq-Samples/Monitor/src/main.kq` (`import monitor`). In the Koloq
      Project view, *Clean…* on Monitor (or `koloq clean` at the root): the import turns
      red ("Unable to import module 'monitor' … build it").
- [ ] *Build* on Monitor (or `koloq build` in a terminal): the error goes away by itself
      within a second or two, without touching the file.

## 2. KQA and its disassembly listings (kqdis)

### 2.1 A `.kqa` file

Create `example.kqa`:

```kqa
.export main
.extern native io_println fn
.text
    .fn twice(n : int32) -> int32
    .local
        total : int32
    .text
        add total, n, n
        jgt total, 10, big
        ret total
    big:
        .block inner
        .local
            k : int64
        .text
            mov k, 0x2A
        .end
        ret total
    .end
```

- [ ] **Highlighting**: `.fn`, `.local`, `.text`, `.block`, `.end` as directives; `twice` and
      its parameter `n`; `add`, `jgt`, `ret`, `mov` as mnemonics; `big:` as a label
      (golden color); `0x2A` as a number; no `R0`/`SP` anywhere.
- [ ] **Completion at the start of a line** of the body: `mov`, `add`, `callk`, `jle`… in
      lower case, with their forms (`add d, a, b · add d, a, k`).
- [ ] **Completion after `jgt total, 10, `**: the label `big`, `total`, `n`, `r0`…;
      **not** `k` (local to the block).
- [ ] **Hover on `add`**: its forms, then the table of the operations `ADDI`, `ADDIK`,
      `ADDL`, `ADDLK`, `ADDF` with their effect.
- [ ] **Hover on `k`** in the block: "local `k : int64`"; on `r3`: "slot 3 of the
      frame".
- [ ] **Signature help**: typing `callk ` then commas highlights the current parameter
      (`d`, `f`, `n`).
- [ ] **Diagnostics**: add `bogus total` → "Unknown instruction 'bogus'" (KQA-E200);
      `add total, n` → "add takes 3 operand(s), not 2"; a label `lost:` after the
      last `.end` → "A label must be inside a .fn … .end" (KQA-E112).
- [ ] **Outline**: `twice` with `n`, `total`, the block `inner`, the label `big`.
- [ ] **F12 / F2 on `big`**: goes to the label; renaming changes both occurrences only
      in `twice` (another function with its own `big:` is left alone).
- [ ] **Format** (Shift+Alt+F) a badly indented file (everything in column 0, `MOV  x ,  4`) →
      the `kqdis` layout: `.fn` at 4 spaces, body at 8, labels at 4, a block's contents
      at 12, `mov x, 4` in lower case.
- [ ] **Snippets**: `.fn`, `.block`, `loop`, `callk`, `try`, `program` insert; the
      program produced by `program` assembles (`kqa -o example.kqo example.kqa`).
- [ ] **KQA: Show Instruction Help** (palette): instructions grouped by family, each
      card with its forms and its operations.

### 2.2 Disassembly `.kqa`

Build the program (`koloq build`), then in the explorer, click the `.kqx` in
`target/debug/` → lightweight page → **Disassemble**.

- [ ] The listing opens in the KQDIS language, highlighted like KQA; each instruction ends
      with `; 15: CALLK` (the number and the operation in a distinct color).
- [ ] **Hover on `CALLK`** in that comment: "**CALLK** — opcode `0xA0`, iABx — Calls"
      and its effect; hover on `callk`: its forms.
- [ ] **Outline**: the functions (`main`, `greet_s…`), expandable; fold a `.fn`.
- [ ] **F12 on a `callk …, greet_s…`** → the `.fn greet_s…`; **F12 on a mark
      `; main.kq:13`** → line 13 of `main.kq`.
- [ ] From `main.kq`, right click › **Show Instructions for This Line** → the listing
      opens beside it, with the line's instructions selected.
- [ ] Reload the window then F12 on a mark again: the source is still found.

### 2.3 Debugger (the only point of this part that the tests do not cover)

Set a breakpoint in `main.kq`, start **Debug** (F5 or the editor's Run menu).

- [ ] It stops on the right line; stepping (F10/F11/Shift+F11) is normal.
- [ ] **Variables › Registers** panel: the frame slots `r0`, `r1`… then `EXC` (no more
      `R0`–`R15`, `SP`, `FP`).
- [ ] Right click in the editor › **Open Disassembly View**: the typed operations
      (`ADDI r0, r1, r2`, `CALLK …`), one word per instruction; stepping there advances
      one instruction at a time.
- [ ] Debug console: evaluating a local variable gives its value.

## 3. Profiler

- [ ] **Editor Run menu** (the triangle at the top right of a `.kq`): *Profile Program*
      next to *Run* and *Debug*. Starting it → a cancellable notification, the *Koloq
      Profile* output with `$ koloq profile --release …`, then the profile opens.
- [ ] The profile is in `target/release/<package>.kqprof` (**release** by default).
      Unticking `koloq.profile.release` → profiles the build chosen in the status bar
      (`target/debug/…`).
- [ ] **Viewer**: tabs Functions (sort, filter, callers/callees, name → definition),
      Flame graph (click = zoom), and depending on the settings Timeline / Heap.
- [ ] **Costs in the margin** for a sampled profile: the hot lines annotated in the
      editor; *Koloq: Hide Profile Costs* removes them.
- [ ] **Koloq Project view**: right click on a program package › *Profile Program*;
      a **Profiles** group at the bottom, the most recent first; click = open.
- [ ] On a profile in the view: *Export Profile…*, *Compare Profiles*, the trash can
      (*Delete Profile*, with a confirmation).
- [ ] **Export Profile…** (also in the viewer's title bar): choosing *speedscope* → a
      `.speedscope.json` file is written; on an instrumented profile, *pprof, by source
      line* is marked "not for this profile" and refused with the reason, without
      starting koloq-prof; *Chrome trace* likewise without a timeline or heap.
- [ ] **Test Explorer** (flask): on a test, the menu of the ▶ button offers **Profile**;
      running it → the test passes, its output says `── <test>: profile …/target/release/test-profiles/<test>.kqprof`
      and the profile opens; on several tests, a list lets you choose which one to open.
- [ ] **Right click on a `.kqx`** in the explorer › *Profile Program* → a profile next to
      the `.kqx`.
- [ ] Setting `koloq.profile.allocBytes = 4096` → the command started contains
      `--alloc-bytes 4096` (*Koloq Profile* output).

On the command line (the toolchain):

- [ ] `koloq test --prof` in a package with tests: each test followed by
      `    profile: …/test-profiles/<name>.kqprof`; `koloq test --instrument` alone → error
      "add --prof".

## 3a. A package's menu in the Koloq Project view

In `Koloq-Samples` (a workspace), right click on a program member (`Probe`):

- [ ] The menu offers **Build**, **Run**, **Debug**, **Profile Program**, then **Clean…**;
      on a library member, only **Build** and **Clean…**.
- [ ] **Build**: a task `koloq build -p <member>` in the terminal, for that member only.
- [ ] **Run**: the member's program runs (with its arguments from *Run Project with
      Arguments*).
- [ ] **Debug**: the session starts on that member; a breakpoint in its sources
      stops.
- [ ] **Clean…**: the list of what would be removed for that member only, then a
      confirmation; afterwards, `target/debug/<member>.kqx` is gone, the other members' are not.

## 4. Actor runtime files

In a program package that declares `actor class Worker extends Actor { … }` in `src/`:

- [ ] **`koloq.toml`**: add `[runtime]` then `dir = "runtime"` → no warning;
      completion and hover for `dir`; an unknown key (`folder = "x"`) → error.
- [ ] On the line `actor class Worker`, the light bulb (Ctrl+.) offers **Create Actor
      Descriptor for Worker** → `runtime/Worker.actor` is created and opened, with
      `class = "Worker"` and the other settings commented out. Running the action again →
      *Open the descriptor of Worker*.
- [ ] The `.actor` file has its icon (a supervisor and three actors) and TOML
      highlighting.
- [ ] **Completion**: under `[restart]`, the missing keys in the order of the spec with
      their default; after `backoff = ` → `"none"`, `"linear"`, `"exponential"`; under
      `[actor]`, after `pool = ` → `"actors"` and the pools of `runtime/runtime.toml`.
- [ ] **Hover** on a key (`policy`): its meaning, its values, its default; on a
      section; on the value of `class`: the `actor class` and its line.
- [ ] **F12 on the value of `class`** → the declaration `actor class Worker`.
- [ ] **Diagnostics** (the same words as the VM):
      - `policy = "sometimes"` → "[restart].policy must be "always", "on-failure" or
        "never": policy = "sometimes"";
      - `max_restarts = "3"` → "… must be an integer from 0 to 2147483647 …";
      - a line `oops` → "line N is not 'key = value' nor a [section]: oops";
      - remove `class` → "[actor].class is missing";
      - `class = "Ghost"` → warning "no actor class 'Ghost' in <package>'s sources";
      - a second `.actor` with the same class → "class 'Worker' is declared twice";
      - an unknown key (`weight = 3`) → a mere hint (greyed out), not an error;
      - (0.16.0) `within = "1min 30s"` under `[supervision]`, `heap_size = "64M"` and
        `stack_size = 262144` under `[actor]`, `[mailbox]` with `limit = 100` and
        `when_full = "wait"` → no problem;
      - `within = "30"` → "[supervision].within must be a duration in a string, from 1ms to
        24day 20h 31min 23s 647ms (…)"; `initial_delay = "25day"` → the same, from 0s;
      - `within_seconds = 60` → "[supervision].within_seconds must be renamed: write
        `within = "1min"`, a duration in a string"; `heap_size = 64M` (no quotes) →
        "[actor].heap_size must be a size in a string, as `kqvm --heap-size` takes it
        (`heap_size = "64M"`, "3G"), or a number of bytes"; `heap_size = 1048576` → no problem;
      - what `koloq build` refuses as TOML, on its line: `policy` written twice in `[restart]`
        → "invalid TOML: 'policy' is defined twice"; `[actor]` twice → "invalid TOML: [actor]
        is defined twice"; `name = "w` → "invalid TOML: a newline in a single-line string";
        `weight = 1 2` → "invalid TOML: expected the end of the line";
      - completion under `[restart]`: `initial_delay` inserts `initial_delay = "0s"`; under
        `[mailbox]`, after `when_full = ` → `"reject"`, `"wait"`, `"drop-oldest"`.
- [ ] **`runtime/runtime.toml`**: language *Koloq Runtime Configuration*; completion of
      `[runtime]`, `[runtime.pools.…]`, `threads`, `call_wait_timeout`; errors:
      `call_wait_timeout_ms = 5000` → "call_wait_timeout_ms renamed: write
      `call_wait_timeout = "30s"`, a duration in a string",
      `[pools]` → "unknown section [pools]", `kind = "x"` under a pool → "unknown key",
      `threads = 0` → "must be a positive integer", a key before any section → "is
      outside any section".
- [ ] **Build error placed in the file**: leave `timeout = 3` under `[runtime]` in
      `runtime.toml`, run *Build* → the error appears on that line of the file (source
      `koloq`), and on the command line `error: …/runtime/runtime.toml:2:1: app: unknown key
      'timeout' in [runtime]`.
- [ ] **Koloq Project view**: under the package, a **Runtime** group listing `Worker`
      (`Worker.actor`) then `runtime.toml`; click = open; it follows the creation and
      deletion of the files.
- [ ] With `[runtime] dir = ""` → no Runtime group any more, and the action *Create Actor
      Descriptor* is no longer offered.

---

## 5. Classes in several pieces, `partial class` (version 0.15.0)

In a module (or a program) of two files, for example `src/shape_a.kq` and
`src/shape_b.kq`:

```koloq
// shape_a.kq                          // shape_b.kq
partial class Shape {                  export partial class Shape {
    var name : string = ""                 fn label() -> string {
    fn init(n : string) var {                  return "shape " + self.name
        self.name = n                      }
    }                                  }
}
```

- [ ] **Highlighting**: `partial` highlighted like `class` and `export` before `class` and
      `actor class`; elsewhere (`var partial = 1`) it is an ordinary name.
- [ ] **Completion**: at the start of a line at file level, `par` → `partial` with the
      form `partial class Name { ... }`; the snippet *Partial Class* (`partial class`).
- [ ] **No error** in either file; `self.name` in `shape_b.kq`: hover →
      `var name : string = ""`, F12 → `shape_a.kq`.
- [ ] **References** of `name` (Shift+F12): both files.
- [ ] **Outline**: in each file, `Shape` with only the members written in that
      file (`name`, `init` in `shape_a.kq`; `label` in `shape_b.kq`).
- [ ] **Language errors**: remove `partial` from one of the pieces → `KQC-E113`; put
      `export` on both → `KQC-E113` "only one piece … carries …".
- [ ] **Actor** (0.15.1): a program with `partial actor class Worker extends Actor { … }`
      and another piece `partial actor class Worker { … }` (`actor` on every piece;
      `partial class Worker` → a kqc error) → no error; the light bulb *Create Actor
      Descriptor for Worker* on the line of each piece, a single `Worker` entry; F12 on
      `class = "Worker"` of a `.actor` → the piece that carries `extends`.

---

## 6. The 1.0 language: interfaces, signals, KQA (version 0.16.0)

Open the example files of the extension's sources, `test-fixtures/forms/` (`forms.kq`,
`forms.kqa`, `forms.listing.kqa`), or copy `forms.kq` into a package's `src/`.

- [ ] **`.kq` highlighting**: `interface`, `actor interface`, `implements`, `exclusive`,
      `transient`, `partial`, `signal`, `emit`, `subscribe`, `unsubscribe`, `handles`,
      `within`, `replyto` shown as keywords; `fn CartV2.total`: `CartV2.` as a type, `total` as
      a function; `operator <`: `<` as the operator's name; `is not exclusive` in `keep<…>`;
      `import os.signal`: `os.signal` a module name, not a keyword. Type `var interface = 1`
      or `var signal = 2` in a function → ordinary names.
- [ ] **Snippets** (`.kq`): `interface`, `actor interface`, `class implements`, `signal`,
      `emit`, `subscribe`, `handles`, `replyto`, `reply handler`, `await within`,
      `scheduleAt`, `on_os_signal` each insert their form.
- [ ] **`.kqa` highlighting** (`forms.kqa`): `.package geo 1.2.0`; on the `.extern` lines
      `type` and its kind (`actor class`, `int32`, `array<int32, 3>`), `from`, the library,
      package and version, the fingerprint; in `.type` `interface`, `implements`, `exclusive`,
      `transient`, `signal`; the `handles` clause of `.fn Display@show`; the names between
      backquotes (``` `Box<int32>` ```) shown whole.
- [ ] **No problem** in `forms.kqa`; **hover** on `koloq_actor` in `Display : actor class
      extends koloq_actor` → `.extern koloq_actor type actor class`; **outline**: the types,
      among them those of `.extern … type`, and `Display@show` with `self` and `track`.
- [ ] **Completion** after `callk n, ` in `main` → `lib_value` (a function of another unit),
      not `koloq_actor` (a type).
- [ ] **`.kqa`** (`forms.listing.kqa`, or *Disassemble* on a built object): the same forms highlighted;
      `Handle : exclusive class`, `implements`, the `.extern … from … = 0x…` lines, `handles`.
- [ ] **Snippets** (`.kqa`): `.package`, `.extern type`, `.extern from`, `interface`,
      `class implements`, `handles`.

---

## 7. Debugging the signals of actors (version 0.16.0)

In a program package, the program of `src/test/suite/debugSignals.test.ts` (its `PROGRAM`) as
`src/main.kq`: a `Ticker` that emits `ticked`, two `Listener`s subscribed to it (the second
one busy for 3 s), a `Client` that calls `async t.idle() replyto self.answered`.

- [ ] A breakpoint on `emit ticked(n)` (line 14), *Debug Project* → it stops there; the *Call
      Stack* lists one thread per actor (`Actor #2 [Ticker]`, …).
- [ ] **Step Into** (F11) on the `emit` → it stops at the start of `count` (`handles
      TickerApi.ticked`), on the subscriber that runs it first.
- [ ] *Variables*, **Current Message**: `kind` `SIGNAL (no reply)`, `signal`
      `TickerApi.ticked`, `method` `Listener@count`, `sender` the ticker.
- [ ] In the *Call Stack*, the other `Listener` (busy in `nap`): its mailbox scope lists
      `signal TickerApi.ticked to Listener@count from Actor #… (1 args)`.
- [ ] A breakpoint on `return 7` in `idle` (line 18), Continue → it stops there, in the
      message the reply call sent; **Step Out** (Shift+F11) → it stops at the start of
      `answered` in the `Client` thread. Continue → the output ends with `heard 3 3 answer 7`.

---

## 8. The small syntax, operators of a class, `config.toml`, SSH, the frozen region (version 0.17.0)

In a `.kq` file of a package:

- [ ] **Assignments and ranges**: `x *= 2`, `x <<= 1`, `x >>= n`, `x |= m`, `x ^= m` each
      shown as one assignment operator; `x << 2` a shift, `x <= y` a comparison;
      `for i in 1..=10` with `..=` as one range operator.
- [ ] **Numbers**: `1_000_000`, `1e9`, `2.5e-3`, `6.022_140e23` each shown whole as a number.
- [ ] **Labels**: `outer: for row in rows {` → `outer` as a label, `for` a keyword;
      `break outer` and `continue outer` → `outer` as a label.
- [ ] **Operators of a class**: `operator string () -> string`, `operator []= (i : int32,
      v : T) var`, `operator ~ () -> Bits` → `string`, `[]=` and `~` as the operator's name.
- [ ] **`abstract`**: `abstract class Shape {` and `abstract fn area() -> float64` → a
      modifier; `var abstract = 1` → an ordinary name.
- [ ] **Frozen values**: `val t : frozen map<string, int32> = freeze build()` → `frozen` and
      `freeze` as keywords.
- [ ] **Doc comments**: in `/# … #/`, `@param`, `@returns`, `@effect` as tags, and
      `read-only may-repeat` after `@effect` set apart.
- [ ] **KQA**: in `.type`, `Rule : struct { check : fnobj(int32) -> bool }` → `fnobj` as a
      type; hover on it → *a function value of the language*.

Open `~/.koloq/config.toml` (create it if needed; it is read by every `koloq` and `kqapp`:
keep a copy, and restore it after):

- [ ] The status bar shows *Koloq Configuration*. Under `[index.build]`, Ctrl+Space →
      `url`, `http`, `ssh`, `require-signature`, `signers`, each documented; `ssh` inserts
      `ssh = "ssh://user@host/path/"`.
- [ ] `ssh = "ssh://h/srv/index"` (no `/` at the end) → an error on the value; add
      `http = "https://a.com/"` in the same table → *http and ssh: give the index's files one
      way*; `token = "x"` → *a token is never written here*.
- [ ] At the start of an empty line, `[` → `[index.<name>]`, `[auth."<host>"]`, `[oci]`;
      hover on `require-signature` → its rule.

With a machine reached over SSH holding a delivery folder (archives named
`<name>-<version>.kqp`, signed by a key you have):

- [ ] *Koloq: Install Application…* → *Over SSH…*; `ssh://<host>/<path>/zlog` → *a .kqp file, or
      a folder ending with /*; `ssh://<host>/<path>/`, its signer, the package (empty when the
      folder holds one) → installed; the *Koloq Applications* view shows it, not *pinned*.
- [ ] *Reconfigure…* on it, a variable → installed again from the folder, no question about its
      signer.
- [ ] An archive of the folder, `ssh://<host>/<path>/zlog-1.4.0.kqp`, with its checksum → installed.

Profile a program that freezes a value (`val t : frozen map<string, int32> = freeze build()`):

- [ ] The *Heap* tab → *Frozen region: … of 64.00 MB reserved (kqvm --frozen-size)*, its types,
      and *Where freeze ran* with the function and line of `freeze`.

## 9. Sum types, `using`, destructuring, the patterns of a match (version 0.18.0)

In a `.kq` file of a package:

- [ ] **`using`**: `using (f = open("a")) {` → `using` as a keyword; `val using = 3` → an
      ordinary name.
- [ ] **Destructuring**: `val (a, b) = pair()`, `val { left, right } = p`,
      `for val (k, v) in m {` → each name shown as a declared one, `_` set apart.
- [ ] **Sum types**: `typedef Shape variant<struct Circle { r : float64 }, struct Empty { }>`
      → `Circle` and `Empty` as types; `val s = Shape.Circle { r: 2.0 }` → `r` a field,
      `2.0` a number.
- [ ] **Patterns**: in a `match`, `Shape.Circle { r: unit } if unit > 0.0: 1.0` → `unit`
      a plain name, `if` a keyword; `_: throw Error("x")` → `throw` a keyword;
      `is int32: print("i")` → `int32` a type, `print` a call.
- [ ] **Snippets**: `sumtype`, `matchcase` and `using` expand to a sum type, a match on its
      cases and a `using` block, which compile once a `Resource` holding `Closeable` exists.

## 10. The RC1's forms (version 0.19.0)

In a `.kq` file of a package:

- [ ] **`?.` and `??`**: `val n = user?.name ?? "anon"` → `??` as an operator, `name` a
      member; `log?.close()` → `close` a call.
- [ ] **`try` as a value**: `val v = try parse(s) catch (e : ParseError) 0` → `try` and
      `catch` as keywords, `ParseError` a type.
- [ ] **Generic typedefs**: `val r = Result<int32>.Ok { value: n }` → `Ok` a type, `int32` a
      primitive, `n` a plain name; `val o : Result<int32>.Ok = { value: m }` → `m` a plain name.
- [ ] **Lambdas**: `xs.reduce(0, | acc, x | { acc + x })` → `acc` and `x` as parameters;
      `val m = a | b` → `|` the bitwise or.

## 11. The names (version 0.19.1)

- [ ] **Palette**: `>Koloq: ` lists the commands; *Koloq: Check Toolchain* answers
      *Koloq toolchain …: what koloq-vscode … needs*.
- [ ] **Views**: *Koloq Project* and *Koloq Applications* in the explorer;
      *Koloq Build*, *Koloq Debug*, *Koloq Profile* and
      *Koloq Language Server* in the list of the *Output* panel.
- [ ] **Languages**: a `.kq` file → *Koloq* in the status bar, highlighted and checked;
      `koloq.toml` → *Koloq Manifest*.
- [ ] **What was set before**: a `settings.json` (`koloq.cliPath`…), a key binding on a
      `koloq.…` command and a `launch.json` whose configuration is named
      *Koloq: Debug Current File* still work.

## 12. A pause while the program runs native code (version 0.19.1)

In a program package, as `src/main.kq`, a program that spends seconds in one native call:

```koloq
program long_native

import crypto.kdf
import io

fn main() {
    io.println("hashing")
    var salt : array<uint8> = "0123456789abcdef".bytes()
    var key : array<uint8> = crypto.kdf.pbkdf2(crypto.kdf.KdfHash.SHA256, "secret".bytes(), salt, 40000000, 32)
    io.println("derived {key.len()}")
}
```

- [ ] *Debug Project*, then **Pause** (F6) once `hashing` is printed → the *Call Stack* shows
      the thread `Actor #1 [main] (RUNNING)`, and under it, instead of frames, the message
      *This thread runs native code: no frame until it reaches an instruction*.
- [ ] *Variables* is empty; a *Watch* expression says the same message; **Step Over** (F10)
      → the same message, in a notification.
- [ ] **Continue** (F5) → the program goes on and prints `derived 32`.

## 13. Actor interfaces and built packages (version 0.20.0)

In a library package (`targets = ["kqs"]`) whose `src/` exports an `actor interface` with a
documented method:

- [ ] With `nx-vscode` 0.19.1 installed, `code --install-extension koloq-vscode-0.20.0.vsix`
      → the *Extensions* view lists *Koloq* (`koloq.koloq-vscode`) beside the old one;
      `code --uninstall-extension nxlang.nx-vscode`, reload → a `.kq` file is coloured once,
      *Koloq: Check Toolchain* answers *… what koloq-vscode 0.20.0 needs …*.
- [ ] In the user settings, `"nxa.format.indentSize": 2` (and no `kqa.format.indentSize`) →
      *Format Document* on a `.kqa` indents by 2; add `"kqa.format.indentSize": 8` → by 8.
- [ ] *Koloq: Write OpenRPC Document* without `schemas` in `[package]` → an error with
      *Add schemas = true*; the button writes the key and `target/debug/openrpc.json` opens, a
      method `<module>.<Interface>#<method>`.
- [ ] *Koloq: Pack Package…*, then *Show Built Package* on the `.kqp` → above `kqp.toml`,
      `# Bill of materials (sbom.cdx.json): … components, licenses: …` and `# Schema files of its
      actor interfaces: schema/<module>.json`; *Show Bill of Materials* (its explorer menu)
      opens the JSON.
- [ ] *Koloq: Check Interface Contract* → a task runs `koloq contract check`; with no index
      configured, its terminal says `contract check: no index configured -- pass --index or set
      KOLOQ_INDEX_URL`.
- [ ] In `runtime/<Class>.actor`, add `[relations]` then `requires = ["` → the completion lists
      the package's actor classes, `cnx:` and `ext:`; `ready = "never"` is underlined;
      `[lifecycle]` `start = "boot"` is not.
- [ ] With `policies/team.policy.toml` in the package, `[policy]` then `files = ` in
      `koloq.toml` → the completion offers `["policies/team.policy.toml"]`; `file = []` is
      underlined (unknown key); `profiles = ["Play"]` is underlined (not a policy name).
- [ ] In `~/.koloq/config.toml`, `[policy]` `files = ["acme.toml"]` → underlined: "must name a
      .policy.toml file".
- [ ] Open `policies/team.policy.toml`: its language is *Koloq Compilation Policy*; type
      `[[` → the headers (`[[code.rule]]`, `[[code.construction]]`, `[[packages.binary]]`…);
      in a `[[code.rule]]`, `effect = "forbid"` is underlined `KQC-E377` "unknown effect"; in a
      `[[code.construction]]`, `name = ` offers `module-var` and
      `nondeterministic-val-initializer`; hover on `target` explains a target.
- [ ] In the policy, `[packages.sources]` `path = "near"` → underlined "must be any, workspace,
      none, not 'near'".
- [ ] With a toolchain that ships `mesh.schema.toml`: open it → language *Koloq
      Configuration Schema*, no problem; in a package declaring `[mesh]`, a table of the schema
      in `koloq.toml` → its keys completed, hover gives their `about`; a misspelt table →
      "unknown table … (mesh: did you mean …?)"; the same table without `[mesh]` →
      "has no effect" (a warning).
- [ ] A `.kqp` built under a policy, *Show Built Package* → `# Built under the policies` and one
      line per policy (name, source, start of its checksum).

## 14. What the tutorial says of the editor (at each version)

The tutorial (`doc/lang/tutorial`) tells its reader what VS Code shows; these boxes check
that it still does. Copy `doc/lang/tutorial/shop/02` and `shop/04` somewhere, open each copy.

- [ ] **Step 2**, `shop/02`, `src/main.kq`: type `catalog.` in `main` → the completion lists
      the map's members; type `Status.` → `OPEN`, `PAID`, `SHIPPED`.
- [ ] **Step 2**: hover on `Cents` in `money` → its declaration and its comment; F12 on `money`
      in `main` → the cursor moves to `fn money`.
- [ ] **Step 2**: change `price: 4500` to `price: "x"` → the line is underlined at once, with
      an `KQC-E…` message; undo.
- [ ] **Step 4**, `shop/04`, `src/lib.kq`: a breakpoint on `if self.status != Status.OPEN`, then
      *Koloq: Debug Project (koloq)* → the program stops there, the first time `add` is called.
- [ ] **Step 4**: *Variables* shows `self`, `product` and `quantity`, and `self` unfolds to the
      order's lines; *Call Stack* shows `add`, then `order_of`, then `main` (compiled names).
- [ ] **Step 4**: **Step Over** (F10) runs one line, **Step Into** (F11) enters a call,
      **Continue** (F5) stops at the next call of `add`; with the breakpoint removed, it runs
      to the end, and the *Debug Console* shows the output, which ends with
      `till closed: 60.00 taken`.
- [ ] **Step 4, `koloq-dbg`**, in a real terminal (not the editor's): in the copy of `shop/04`,
      `koloq build`, then `koloq-dbg -b main target/debug/shop.kqx`. **F5** starts the program and
      stops it on `main`; **F8** runs one line, **F7** steps into a call, **F5** runs on; `?`
      lists the keys; `q` quits. Note any key that does nothing.

---

**Feedback.** For each unticked box: the scenario, what happened, and if possible the
contents of the *Koloq Build*, *Koloq Profile* or *Koloq Language Server* output.
