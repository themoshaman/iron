# IRON-written portable lowering and real compiler-pass fixed point

## Scope
The new `std/portable-ir.iron` is a pure IRON general stack-code writer.
It consumes structural AST rows with child indexes, literal/name pool
indexes, operators and declaration metadata, not host-determined instruction
or branch locations. The guest emits concrete instruction rows and computes
all branch displacements, short-circuit tests, lexical scope transitions,
function-call argument counts, list construction and inline comprehension
segments. Larger ASTs are partitioned structurally: the host may supply only
fragments generated recursively by the same guest. Every fragment and
complete expression is checked byte-for-byte against a structurally separate
recursive host AST lowerer. A discrepancy withholds the artifact.

The capability-free portable stack VM in `src/portable-ir.js` executes only
the checked guest code. Its instruction stream is independent of the AST
and contains explicit control flow. It implements pure Int/Bool/Text,
nested lists, ordinary function calls/recursion, typed inputs and defaults,
refinement argument/result bounds, local and top-level lets/moves, list
comprehensions/filters, branches, arithmetic, comparisons and pure builtins.
IRON emits explicit edit-copy/start, checked index, write and result
instructions; immutable sources stay unchanged. Pure gate rules generate
short-circuit reason branches and Decision values (allowed/reasons); guard
and emit are both deferred and denial withholds every emission. Quantified
verify uses guest-generated domain evaluation and loop-body instructions,
with ordinary case ceilings, Cartesian order and first failure witness.
Host-proved ensure/budget metadata stays in the artifact, and the VM
independently checks return bounds and each postcondition on actual calls.
No live host operations, imports/host capabilities, Py handles, or native
code target are admitted; unsupported source is refused without fallback.
Ordinary source validation and static semantic/ownership/contract proof
remain independent host boundaries. This is not a security certification
or a replacement for the existing native/WASM kernel backend.

## Real entrypoints
```sh
node iron.js portable-ir build SOURCE.iron -o NEW.json
node iron.js portable-ir run NEW.json --input OPTIONAL_DATA.json
node iron.js portable-ir bootstrap -o NEW_DIR
node iron.js portable-ir pipeline
```
Omit the entire --input option when no input is needed. Outputs use exact
integer JSON parsing, never overwrite an existing destination, and only
release ordinary execution results after agreement. The deterministic
artifact binds source, guest lowerer, actual loaded compiler/bridge and
all frontend resource identities (including the scalar compiler seed).
Run rebuilds and compares the complete artifact before execution; an
independent ordinary interpreter must agree with the portable VM's checks
and result. Verification failure and gate denial are independently matched
(including witnesses and reasons), withholding every emission. Ordinary
runtime errors retain exact host source diagnostics; the verified pure VM
also attempts the execution and records matching dynamic refusal codes
when available. Any runtime error or VM disagreement withholds output;
source coordinates are still the incumbent reference. There is no runtime performance
or complete language claim. Each AST fragment is at most 128 rows,
each expression at most 1,024 instructions, module at most 16,384
instructions, 128 functions / 256 statements, and 2 MiB serialized artifact.
The VM independently caps step count, call depth, list/text/value/output
budgets. These are explicitly bounded developer artifacts.

## Self-application with strong, precisely limited evidence
`portable-ir bootstrap` builds the IRON lowering source using the ordinary
host interpreter of the IRON guest (stage 1). Stage 2 then executes the
stage 1 generated portable stack-code lowerer to regenerate every fragment
of its own source, including the lowering routine itself. Stage 3 repeats
using stage 2. All three complete canonical artifact bytes must be equal;
each fresh artifact and a receipt are written to the new directory. The host
AST serializer, independent host AST oracle, source checker, and pure VM
remain; this is an exact **lowering-pass** self-application fixed point,
not full standalone compiler self-hosting.

`portable-ir pipeline` prepares five checked portable forms of the actual
IRON lexer, declaration/expression parser, type judgment pass, effect closure
pass and this portable lowerer. For a fixed sample containing two ordinary
functions, a function-to-function call and a list emission, the stage runs
those precompiled artifacts in the pure VM: raw UTF16 -> 44 tokens -> 22
AST rows -> type roots Int, Int, [Int] -> pure graph closure -> 16 concrete
instructions -> [7,9]. No ordinary compiler/interpreter call occurs inside
that stage. The UTF16/token/AST bridge, fixed-sample signature and graph
serialization, and lowerer oracle remain host operations. The complete
candidate artifact and output are independently compared to ordinary
compile/run only after that stage. The resulting evidence is genuine
general codegen and executable compiler passes, not a universal standalone
compiler. The original restricted scalar Stage1/2/3 fixed point is unchanged.

Tests also compile and run actual lexer/parser/type/effect and WASM-writing
sources, including validation of a generated WebAssembly module, and
compile the resolver and ownership sources. The focused suite covers 100
independent BigInt arithmetic programs, nested lists/maps/text, recursion,
bound/refusal behavior, altered artifacts, malformed guest rows, wrong
branch displacement, CLI exact JSON/no-overwrite and stale-loaded provenance.

## Fixed six-component source cohort and companion binaries

The separate fixed command:

```sh
node iron.js portable-ir cohort -o NEW_COHORT_DIR
```

prepares six exact pinned source artifacts: the stream parser with its
**only** in-memory change from a 97-row normal window guard to 1,025 rows,
lexer, type pass, effects, refinement and portable lowerer. It accepts
no arbitrary source, artifact, parser or resource options. Stage 2 and
stage 3 each use the pinned import-free raw WASM lexer, the preceding
stage's compiled stream parser and the preceding stage's portable lowerer
to parse and rebuild all six full sources. No ordinary compiler or
interpreter call occurs inside either stage. Every guest AST is matched
against a stage-1 independent ordinary AST after each stage; all six
artifact byte strings are equal across all three stages. The cohort
covers 12,961 raw token rows including end markers and 119 declarations
per stage. The compiler's largest lowering declaration consumes 935
tokens. Source pins and per-window resource receipts are recorded.

Only the fixed, internally prepared precompiled cohort parser uses a
3,000,000-unit value-accounting profile (observed maximum 2,615,830).
Its instruction and call-depth ceilings remain 2,000,000 and 100,
observed maximum 185,857 instructions and depth 82. Ordinary VM
and normal IRON runtime remain at their existing limits; the same 935
token target is refused through ordinary portable run at the 1,000,000
value budget. Each cohort parser window is at most 1,025 rows including
end. The command writes three directories of six checked JSON artifacts
only after all gates pass, plus a receipt. It never overwrites.

The receipt separately includes companion raw/scalar WASM reproducibility:
the existing pinned exact Gatebreak stages 1/2/3 independently compile
the raw lexer and sparse-effects guests using the raw Bootstrap ABI and
the lexical resolver, ownership, global resolver and supplementary semantic-rules guests using the
checked scalar ABI. All six resulting binaries are import-free and
byte-identical across stages, written in three separate raw-scalar
directories. This is distinct from the six-component portable cohort.

Both verifications are fixed-source compiler-component evidence, not a
full unbounded compiler or native backend fixed point. Host preparation,
raw lexer pinned compiler seed, representation transport, independent AST
lowering and post-stage oracle, and pure stack VM remain visible boundaries.
