# Streaming IRON global names

The normal Node checker now uses an import-free, pinned scalar-bootstrap
compiled IRON guest for global callable and top-level lexical value
namespaces. It works on existing parser AST nodes independently of whether
the bounded guest lexer/parser was eligible. The guest source
`std/global-pass.iron` builds to SHA-256
`817ea99b15eecdb379ba38c3abc62c2a5ce6b4a690dfa47b3245aff09ac84108`
with the unchanged pinned scalar compiler
`974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774`.

## Semantics and oracle

The host supplies spelling keys, syntax categories and trusted builtin /
service signature metadata. The guest implements registration, reserved
names, callable lookup and symbolic GPU kernel lookup, assigning packed
kind + declaration IDs. A separately maintained incumbent host import /
function / builtin table must agree with each guest result, including
identity rather than just equal signature. The actual checker consumes the
guest-selected row to determine the operation and signature. Forward
references, recursion, gates, kernels, builtins and imported service
aliases are included; package linking and service registry discovery are
not guest responsibilities.

Global value states are independent of callable states. The IRON guest
checks one-time top-level name reservation, ordinary lexical binding,
available or moved reads, and consumption. Guest-selected binder IDs
provide the actual inferred type and name removed on a move, cross-checked
against the original host value/type map. Child lexical scopes use their
own copies of guest state (as the language's host blocks do). Top-level
verification domains evaluate their expressions against the outer scope,
not earlier domain binders. Comprehension and branch scopes, top-level
edit source reads and regular nested expression reads are adopted. The
normal host type checker retains edit alias freshness, loan type, index
and value constraints and all other typing; function-local lexical
availability remains the separate bounded resolver/ownership guests.
Top-level values remain invisible in ordinary function bodies.

For ordinary invalid input the checker retains exact existing source
diagnostics and ordering. A guest/host disagreement is GLOBAL_PASS and
fails compilation before runtime effects. Browser and private bootstrap
are host-only. The Tier1/package frontend remains host-only; no guest
execution or receipt is claimed there. The guest does not replace
package resolution, lexical value typing, interprocedural effects,
contracts, source tokenization, parser, runtime or lowering.

The per-registration and per-lookup guest kernels are streaming bounded
scalar operations; each of the two independent ID namespaces has 65,535
IDs, exceeding the current 16,000 token and 65,536 source UTF-16 unit
limits. No small per-function tape limit is imposed by this pass. Scope
snapshot cost remains proportional to inherited value bindings, like
the incumbent scope maps. There is no claim of a full compiler fixed
point or a measured performance gain.

`I.compile(source).globalPass` identifies the guest, source and compiler
digests, seeded symbols, accepted declarations, top-level and local value
bindings, call sites, symbolic kernel names, value reads and moves,
guest invocation count and cached function reuse. Warm checker cache reused
function calls are not counted as fresh guest adoption. Execute/CLI JSON
schemas are unchanged. The pass and guest source are included in the actual
proof, verifier cache and physical continuation identities.

## Reproduction

```sh
node --test test/selfhost-global.test.js
node --test test/load-provenance-temper.test.js test/proof-temper.test.js test/verify-temper.test.js
node -e 'console.log(require("./src/iron").compile("fn f(x:Int)->Int{x+1} let y=2 emit f(y)").globalPass)'
```

Tests cover forward and recursive calls, gate and GPU kernel references,
service aliases, independent namespaces, nested branch and comprehension
scope, move and edit, verify-domain scoping, 18 invalid exact diagnostic
comparisons, seven compiled mutations, a 2,601-binding high-token source
where guest lexing/parsing fall back, 140-function/141-call fanout,
128 seeded valid and 64 seeded invalid source differentials against the
independent browser-host compiler. A mutated call result with an actual
Clock runtime handler is withheld before effects. The fixed-point guest
build and 65,535 ID endpoints are checked.
