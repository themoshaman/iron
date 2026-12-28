# Bounded IRON-authored lexical ownership analysis

This candidate adds a distinct guest pass for function-local lexical move and
edit operations. The earlier lexical resolver is unchanged for ownership-free
code; ownership-bearing supported functions use the new IRON guest for guest
binder identity, availability, consumption and non-consuming edit checks.
The same pinned import-free scalar fixed point compiles
`std/ownership-pass.iron` to the expected guest digest
`0b56a9240c5a495a5e674fd18b8f0a7792738ee922b5b49db256ad62a9d4cc53`.

The AST bridge serializes scope boundaries, lexical symbol indices, binding
events, reads, moves, edit source reads and edit alias freshness checks. It
does not compute lexical availability. The guest returns a signed binding
ID (positive = available, negative = moved, zero = absent); a single indexed
undo log per scope supplies restoration inputs to the guest. A separate
declaration-record oracle clones a Map for each lexical scope, uses explicit
moved flags instead of signed state, and checks every binding use, move, edit,
scope restoration and first lexical refusal. Each transition is bounded.
The host type checker consumes the validated guest ID to obtain inferred
types, select the spelling actually deleted on a move and read the edit source
type. It independently checks the original spelling lookup, availability and
types, and verifies every expected edge, move and edit was consumed. A valid
shape guest mutation fails closed as OWNERSHIP_PASS, before runtime effects.
Ordinary invalid source retains incumbent diagnostics and their priority,
including NAME for a moved binding and LOAN for an invalid edit source or alias.

IRON's actual lexical semantics here are deliberately preserved: a block
inherits its parent's bindings but a move in the block does not remove a
parent binding outside the block; both if branches are checked; moving a name
into itself and rebinding a moved spelling are permitted. A local edit is a
non-consuming copy of a scalar list; write expressions see the surrounding
lexical environment, not the fresh alias. Edit type checks and index/value
typing stay host-side. No general ownership, alias analysis or external
device security claim is made.

Bounds shared with lexical resolution: 255 events/function, 64 scopes,
1,024 visited AST expressions, 64 accepted functions/program and 4,096 total
accepted events. Opaque Decision/Py signatures, annotations and calls,
GPU kernel-name special argument syntax, top-level bindings, gates/kernels,
contracts, unsupported AST kinds, over-budget input and editor/front-end /
browser / private-bootstrap paths stay host-side. Fallback counts record
unaccepted function plans; top-level behavior is represented by the host
engine, not guest adoption. Calls to scalar/list operations and recursion
are supported for lexical ownership, not general interprocedural analysis.

`I.compile(source).ownershipPass` reports the guest/source/compiler digests,
guest calls, accepted function/event counts, adopted lexical uses/moves/edits
and explicit function fallback counts. The existing resolver receipt records
its own original ownership-fallback boundary. Warm cache reuse is labeled,
not claimed as fresh adoption. No execute/CLI JSON schema changes. This pass
adds ownership bridge and source bytes to proof, verification-cache and
physical-continuation compiler identities.

Reproduce:
```sh
node --test test/selfhost-ownership.test.js
node --test test/load-provenance-temper.test.js test/proof-temper.test.js test/verify-temper.test.js
node -e 'console.log(require("./src/iron").compile("fn f(x:[Int])->[Int]{let y=move x y}").ownershipPass)'
```
Focused coverage: 10 positive source fixtures; 10 invalid diagnostics;
four compiled guest mutations; actual effect withholding; 128 seeded valid
source executions and 64 invalid diagnostic comparisons against the
browser-host compiler; exact event bounds and independent scalar build.
These are bounded differential checks, not a formal proof or full
compiler self-hosting.
