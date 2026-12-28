# v0.12 self-hosting lane: core type judgments

## Implemented, bounded compiler behavior

Normal Node `compile` and `run`, including `iron check FILE --full --json`,
now run the pure IRON-written `std/type-pass.iron` before the ordinary
refinement/effect/contract and runtime phases. The JS bridge serializes real
typed AST structure, literal types, host-resolved declarations and argument
signatures; it does not implement the guest's type rules. The guest computes:

- unary arithmetic and logical operators;
- binary integer arithmetic, comparisons, Boolean operators, scalar equality,
  Text and list concatenation, and list membership;
- nonempty homogeneous nested list literals, comprehension output types and
  conditional/block result types;
- user-defined and imported call argument/result types from resolved signatures;
- generic builtin signature substitution for S, [T], [S], T (including
  `at`, `unique`, and `str`).

Concrete type IDs use base primitive + 8 × list depth, with a 64-character
decoded-type ceiling. Signatures carry separate negative tags for generics.
The guest validates shape, arity, stack use and final single-root judgment.
A host checker independently verifies every decoded type. Only after all
eligible tapes match does the bridge commit the guest-generated types to
the AST. A discrepancy withholds compilation before runtime effects; no
unverified result is committed. The pass bootstraps using a private compile
flag, with purity enforced. The guest source is strict UTF-8 and raw-byte
SHA-256 bound. In-process cache entries are keyed by the actual tape; each
reuse receives independent host parity checking. The bridge and guest source
are included in the proof/verification and physical-continuation TCB lists.

The returned `typePass` receipt identifies source SHA-256, guest engine,
committed status, tape count, typed nodes, signature calls, host boundary
leaves and bounded fallback. Up to 48 nodes per tape, 24 tapes/256 typed
nodes per compile are accepted; larger roots may yield bounded child tapes.
There is no speed claim. The standalone browser bundle explicitly retains
host type inference, as does the editor-only Tier 1 pipeline. The Node
compiler still runs the trusted host checker first, so invalid source retains
the incumbent diagnostic rather than being certified by the new pass alone.
Lexical symbol resolution, import identity/candidate selection, scope/ownership
and contextual empty-list typing remain host boundaries. GPU-special calls
remain host-resolved; their eligible argument subexpressions may be checked.

## Verification

```sh
node iron.js run examples/selfhost-scalar.iron --json
node --test test/selfhost-core-types.test.js
node iron.js bootstrap gatebreak -o NEW_DIR
npm run test:source
```

Focused tests check nested type construction, every supported operator,
generic/imported signature calls, malformed tapes, deliberate guest result
mutation before host effects, unchanged invalid-source diagnostics, budget
fallback, warm/cold receipts, and 160 seeded expression programs that all
commit guest types and agree with an independent browser-host execution
oracle. Rebuilding the pre-existing scalar bootstrap produces import-free,
byte-identical 29,681-byte stage1/stage2/stage3, SHA-256
`974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774`.
That is the existing checked scalar compiler's fixed point, not a claim
that the new general-purpose type pass is compiled by that scalar subset.

## Full compiler self-hosting: remaining gates

1. Make an IRON lexical/token and full declaration parser independent of the
   JS AST. Extend bounded memory/UTF-8/Text/list handling independently.
2. Implement scope and symbol resolution in IRON, including unique/moved
   bindings, local environments, import resolution and diagnostics. Keep
   the trusted oracle while bootstrapping.
3. Expand this type pass to full source typing (ownership/edit, contextual
   empty collections, GPU/polymorphic boundaries), then remove the host
   checker as the authoritative precondition only after a complete
   differential invalid-input and mutation test.
4. Replace remaining refinement, effect-contract, ownership, resource
   and general IR lowering passes; general effect closure still has the
   existing bounded 12-node/8-capability IRON envelope with host fallback.
5. Produce general WASM/native/other requested code directly from IRON;
   the existing full binary writer is restricted to arithmetic kernels.
6. Bootstrap the complete compiler with the pinned seed and prove Stage1,
   Stage2 and Stage3 exact byte identity across its complete supported
   language corpus, not just checked function-only scalar IRON.

This is a substantial step toward self-hosting core compiler semantics.
It is not full compiler self-hosting, a proof of all possible source
judgments, a performance guarantee, or a new security certification.
