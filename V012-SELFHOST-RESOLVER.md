# IRON v0.12 candidate — bounded self-hosted lexical names

`std/resolver.iron` implements lexical scope depth, duplicate refusal, live declaration IDs, name-use resolution and scope retirement in checked scalar IRON. The previously pinned import-free scalar compiler (`974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774`) compiles it to import-free WebAssembly. The bridge validates the digest and guest export surface. G's independent lexical prototype served as the basis; the indexed bridge retires only symbols bound in the exiting scope, rather than scanning all symbol states at every event. Guest invocation count is bounded by events plus successful non-root bindings. This is not an execution-time benchmark.

The AST serializer supplies spelling IDs and ordered events with source positions, not resolution decisions. Node full compilation checks every guest use-to-binder edge and lexical refusal against an independent stack-of-Map oracle. When a function is accepted, the Checker records actual type judgments by validated guest binder ID and consumes the guest-selected ID to determine variable types. Existing host type lookup remains an independent cross-check. Every expected edge must be consumed. A disagreement is `RESOLVER_PASS` before execution or external effects, not silent fallback. For ordinary invalid source, the original host type checker retains diagnostic ordering (a preceding TYPE can legitimately precede a later NAME), richer error text and locations.

Included subset: function arguments, sequential local lets, nested and sibling branch scopes, comprehensions (the source expression precedes the comprehension binding), value arguments of ordinary calls, nested lists, expressions and recursive call arguments. Function call names and signatures still come from host global resolution. Top-level/global bindings, gates, kernels, ownership moves and edit scopes, special GPU kernel-name arguments, contracts, host parser and downstream full lowering remain host-side. Scope shadowing is refused per current language rules. The per-run bounds are 255 events per supported function, 64 lexical scopes, 1,024 visited expression nodes, 64 accepted functions and 4,096 total events. Above these bounds, unsupported forms, and no-use declarations retain explicitly counted host behavior. A real caller's normal warm session may reuse an identical already-checked function; reused checks are not counted as freshly adopted guest edges.

The `I.compile(source).resolverPass` receipt identifies engine, compiler/source/guest SHA-256, adopted use count, event/call count, accepted functions and fallback reasons. Public `I.frontend` / Tier 1 remains deliberately host-only and never loads/executes the Wasm guest. The Node compile API exposes this receipt without changing normal `execute` / CLI JSON payload semantics. Browser and private compiler-pass bootstrap retain host resolution. The proof/verifier loaded identities and physical-continuation TCB now bind the resolver bridge, loader, source and pinned compiler bytes; proof/cache certificates from a prior TCB are not silently reused.

Expected guest SHA-256 for this exact source: `7f1a940a4a9796097d2e15d19daaf7859f9cd2054d297b4407d3397a58f127dc`.

## Reproduce

```sh
node --test test/selfhost-resolver.test.js
node --test test/load-provenance-temper.test.js test/proof-temper.test.js test/verify-temper.test.js
node -e 'const I=require("./src/iron");console.log(I.compile("fn f(x:Int)->Int{let y=x+1 y}").resolverPass)'
```

Focused cases re-exercise all 12 of G's original source examples, three guest mutations, actual compiler effect withholding under mutated IDs, 128 seeded valid executions and 64 invalid diagnostics against the independent browser host, explicit boundary/fallback cases, and provenance controls. They are bounded differential checks, not a formal proof or a claim of full compiler self-hosting. A full declaration/expression parser, global and ownership resolution, type/effect contract closure beyond current subsets, and full self-hosted lowering remain unimplemented.
