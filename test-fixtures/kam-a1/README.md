# The examples of KAM annex A.1, section 5

The manifests of the Actor Mesh annex A.1 (section 5) as the annex writes them, copied from
koloq's `toolchain/tests/pkg/extschema_test.kq`: the cart (an Actor Mesh package), the gateway
(anchored actors), a program delivered as an external service, the forge's root and its
builder (a workspace with an actor-pool). `src/main.kq` gives a package the imports that apply
the `mesh` schema (`[applies] modules`).

`extschema.test.ts` opens each one under the schemas of a Koloq tree (`KOLOQ_TREE`): the
schemas find nothing. Open them in VS Code with a toolchain whose standard library ships the
`mesh` schema of koloq T393 to see the same by hand.

`acme.converter` keeps one diagnostic, koloq's own: `[package].name` refuses a `.` (koloq
`pkg/manifest`, 2.2), so the annex's example does not load in koloq either.
