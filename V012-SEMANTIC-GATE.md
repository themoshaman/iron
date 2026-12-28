# Independent guest source semantic gates (bounded compiler profile)

Three explicit portable-IR commands:
- `iron portable-ir semantic-check SOURCE`: independently guest-parse and type
  the source, validate supported effects/refinement/contracts and compare the
  complete typed AST and all effect rows with the ordinary compiler **after**
  the candidate stage. No execution and no executable artifact.
- `iron portable-ir semantic-compile SOURCE -o NEW.json`: pure supported
  source only; actual guest-typed AST feeds the prior prepared portable guest
  lowerer. After exact independent ordinary typed AST and artifact parity,
  writes only a new destination (never overwrite). No candidate runtime
  execution. Any refusal returns exit 2 and no artifact.
- `iron portable-ir semantic-cohort`: fixed pinned six-component compiler
  cohort, not arbitrary resource override. Obtains actual independently
  verified stage-2 parser/type/refinement/effect/lowerer artifacts from
  existing cohort. Guest-parses and semantically types all six component
  sources, then directly lowers the independently typed AST with the prior
  guest lowerer. Only after that stage compares typed AST, complete effect
  rows and exact artifact bytes to the independent ordinary/prior verified
  artifacts. Temporary stage files are cleaned. No execution authorized,
  no full-compiler fixed-point claim.

## Independence and trust surface

The ordinary compiler prepares the trusted guest pass artifacts beforehand.
During candidate stage no I.compile or I.execute / incumbent Checker is
called. Guarded portable compiler and interpreted lowerer entrypoints refuse
inside the stage. Raw pinned import-free UTF16 lexer, ordinary/wide precompiled
IRON parser, raw IRON lexical/ownership/global WASM guests, precompiled
IRON type/refinement/matrix-effect programs, raw sparse IRON effect guest
and supplementary pinned scalar `std/semantic-rules.iron` govern semantic
decisions. Host transports syntax, declared types, trusted static builtin
and operation descriptors, stores selected IDs, structures adjacency and
scope snapshots, and orchestrates the actual guest judgments. The old
independent lowerer instruction oracle remains. Another guest-based streaming
namespace path is available if a local event tape exceeds its envelope;
this is explicitly counted, not an incumbent fallback. The tests disable
incumbent lexical/ownership/global oracles inside accepted candidate stages.

The ordinary registry export is metadata only (fresh signature copies; no
handler access). Effects are propagated by actual IRON matrix guest or, for
larger graphs, raw IRON sparse guest; declared needs, placement and duplicate
capabilities are guest-checked. Complete per-declaration and public
definition effect rows are independently compared after the candidate.
A `semantic-check` receipt is never authorization to execute external
services. Any use/import is refused by portable `semantic-compile`, even
if no direct effect is used. Existing portable run still re-verifies exact
artifact and independent ordinary execution.

## Admitted scope

Int, Bool, Text, Decision and Py descriptors, nested list context including
explicitly/contextually typed empty lists; pure builtin and trusted existing
service signatures, exact call arguments/returns/generic matching, symbolic
GPU kernel references, forward and mutual recursion, sequential local/global
lets, inputs, moves and scalar-list edit operations, if/comprehension scopes,
gates/guard and quantified verification domains. Strict bounded integer
intervals and kernels use the existing IRON interval arithmetic with guest
subset and signed-kernel range checks; two sound contract families are
implemented (structural list length preservation on return, kernel interval
versus constant). Unknown or over-envelope proof obligations are withheld.
Effectful ensures are refused.

Existing 65,536 UTF-16 units and 16,000 real tokens remain the source limits.
Independent parser windows begin with ordinary 96-real-token stream windows,
retry on refusal with the exact pinned derived 1025-row parser artifact
(1024 real tokens + sentinel; at most 1023 real tokens per declaration) and
its private compiler-only data profile. No arbitrary user artifact or
runtime profile can be passed to this closure. No ordinary runtime resource
limit is changed. Other gates: at most 8192 declarations / 16000 typed
expression visits, local lexical guest 255 events (streaming guest path
counted for larger local scopes), 48-row operator type tape, effect matrix
or existing sparse envelope, existing portable artifact/VM bounds.
Individual parser resource refusal is explicit. No filename-based admission.

**Explicit residuals:** package linker / external workspace interfaces,
general native execution, effectful portable execution, arbitrary finite
domain ensure proofs, allocation/time/budget proof (annotation grammar is guest-parsed, but independent semantic acceptance withholds budget proofs), inferred types outside eight list levels, other guest resource
envelopes. Ordinary host compiler remains the independent final oracle and
initial trusted artifact preparation is required. This is not a fully
self-hosted full language implementation.

Verification gate:
```sh
node --test test/portable-semantic-cohort.test.js test/selfhost-portable-ir.test.js
node iron.js portable-ir semantic-cohort
node iron.js portable-ir semantic-compile example.iron -o new-artifact.json
```
Independent typed AST comparison is essential: a compiled wrong-type
mutation can produce the exact same portable artifact/output and still must
be withheld. Wrong binding IDs, wrong ownership consumption and a valid-shape
wrong effect closure are independently detected. CLI tests demonstrate
invalid/unsupported source writes no file, existing output is unchanged,
and compile-only source with division by zero is never executed.
