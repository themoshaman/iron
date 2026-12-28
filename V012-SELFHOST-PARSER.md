# v0.12: IRON-written declaration / expression parser (third self-host lane)
The pure `std/parser-pass.iron` consumes independently validated **guest lexical
tokens**, supplying only their text and kind IDs. It uses recursive descent
for declarations, argument lists, typed bindings, scopes and other grammar
productions, and Pratt precedence/associativity for expressions. It determines
all AST node kinds, structure, order, child/operand relationships, declarations,
and top-level start/end token indexes itself. No JS AST, parse events, or
host-determined token grouping are supplied as input.

Supported ordinary grammar within bounds:
- mode and use/path/alias statements; typed inputs with defaults and refined
  integer bounds; typed/untyped lets and move bindings; guard and emit;
- fn, pub fn, kernel, typed or refined arguments/result, needs paths, ensure
  integer/list-length obligations (signed bounds), block-local lets;
- gate need/else rules, verify labels and finite-domain clauses;
- literals, identifiers, calls and argument lists, unary negation/not,
  all binary precedence levels, nested parentheses, lists, comprehensions
  with optional conditions, if/else blocks, edit/as/set writes;
- optional semicolons, trailing list/argument commas, original raw token
  position and top-level UTF-16 extent mapping; budget annotations for
  max_alloc, max_time, no_blocking_io and all complexity forms, including
  annotated public functions and kernels.

The JS bridge **only** decodes typed postfix structural rows, validates stack
and shape, maps guest token indexes to original lexical positions and text,
and converts literal JSON/safe integers and type/bound token spans to their
existing AST representation. Normal Node compilation independently runs the
incumbent parser first, preserving its exact syntax and semantic-literal
diagnostics. For accepted source in the supported envelope it compares
the guest result with the complete incumbent AST (including token positions,
field ordering and declaration spans), then replaces all host AST nodes with
guest-decoded nodes before checking, runtime or downstream lowering. Malformed
guest results and in-envelope disagreement withhold compilation as PARSE_PASS.
No unchecked result falls through to execution. Guest runtime failures within
the envelope also withhold, not silent fallback.

The original whole-program path uses at most 48 tokens including end
marker. Streamed parsing now admits larger sources through the existing
ordinary lexer envelope; see V012-PARSER-STREAM.md for the declaration
and compiler-only resource caps. Budget grammar computes ordered metadata
and complexity structure in IRON; exact numeric literal conversion remains
in the decoder, and static budget proof remains the incumbent semantic
checker. Browser,
public parse(), Tier 1 editor-only frontend and private bootstrap remain host.
There is no whole-compiler or unbounded parser performance claim. The host
checker remains responsible for lexical name resolution, type/ownership,
contract and other semantic validity. Full compiler self-hosting still needs
larger resource envelopes, complete source semantic checks
and general code generation, plus complete-corpus stage1/2/3 fixed-point proof.

Guest source bytes are strict UTF-8 with SHA-256 and purity checked. Cached
rows are keyed by token texts and kinds; current source coordinates are
decoded fresh and complete AST equality is checked on every use, including
cache hits. Both guest source and loaded bridge are in the verifier, proof
and physical-continuation TCB. Source-invalid diagnostics remain incumbent
rather than guest-produced: standalone tests exercise syntax-invalid token
streams separately, including intentionally semantic-invalid literals.

## Reproduce
```sh
printf 'fn twice(x:Int)->Int{x*2} emit twice(3)\n' | node iron.js run - --json
node --test test/selfhost-parser-full.test.js
npm run test:source
```
The focused suites compare 27 handpicked complete programs, 18 distinct
nested precedence/call/list forms, 240 seeded grammar builds (all 240 actual guest commits), 20 invalid syntax samples, boundary-depth/size/fallback
cases, malicious precedence mutation, AST/span shape failures, source identity,
cache coordinate revalidation and exact warm/cold parity.
