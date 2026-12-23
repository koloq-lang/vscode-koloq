# Changelog

## Unreleased

- `koloq.toml` and the actor descriptors are checked against the configuration schemas of
  decision D55 (koloq 2.19, the Actor Mesh manifest of KAM annex A.1): codes, `unique`, the
  wider conditions, `required` under conditions, `values-with`, a conditional `reference`,
  `route`, `published-as` on an array table. An error a schema gives a code shows it as the
  diagnostic's code (`KAM-E102`). `[application]` is known at the root of a workspace.
- In `[[bus.actor]]`, `class`, `factory` and `expose.*` complete from the package's code, as
  koloq-lsp's `koloq/actorClasses` gives it, unbuilt: its actor classes, the functions whose
  signature suits `kind` (`fn (key : string) -> <class>` for `"on-demand"`, `fn () -> <class>`
  for `"actor-pool"`), the interfaces the element's class implements.
- The schemas of koloq T399 read: `[[file]] needs` and the checks `published-by-package`
  (made as you type in `security.toml`: a name the package does not publish) and
  `interface-of-package`. A published name is written `kam:`, as koloq writes it.
- A schema key may carry `malformed = "<name>"` beside `pattern`: a value that does not match reads
  `the capability `*` is malformed: <message>` (koloq 2.19), as `koloq build` says it, instead of
  `must match '<pattern>'`; a string element of an array under a `pattern` reads the same way.
- Disassemble is offered in the explorer on `.kqx` and `.kqs` files (not on `.kqe`, `.kql`);
  `stopOnEntry` proposed in `launch.json` is `false`, the setting's default; the README no
  longer says `koloq.build.defaultProfile` takes a profile of `koloq.toml`.
- An actor descriptor's `[mailbox]` knows `expired` (koloq's runtime schema): `"run"`, the
  default, or `"drop"`, what becomes of a call whose caller's deadline passed before it began;
  a wrong value reads `[mailbox].expired must be "run" or "drop"`, as the VM says it, and a new
  descriptor names it. `runtime.toml` knows `[runtime] remote_timeout` (a duration, `"30s"` by
  default): how long an `await` of another node's actor waits when nothing else bounds it. The
  profiler names the natives of koloq's catalog as it is now (`actor_expired`, `link_*`,
  `metrics_*` among them).

## 0.20.1

- The Marketplace page shows the Koloq logo, as the website does, and screenshots of the
  extension at work; the `.kq` file icon carries the `K` of the logo.
