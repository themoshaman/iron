# Gatebreak: normal-source self-hosting milestone

**Status: working checked scalar normal-source compiler, not complete IRON
compiler self-hosting.** Ascension's restricted prefix/i32 bootstrap profile
had a genuine three-stage byte-identical fixed point, but could not compile
normal IRON files. Gatebreak uses that actual verified compiler as a seed,
extends its self-reproducing source with a checked normal-IRON frontend and
emits import-free i64 WebAssembly. A user can pass ordinary existing source
files verbatim; no rewriting or host AST/codegen fallback occurs on this route.

## Reproducible bootstrap

`std/bootstrap-gatebreak.iron` is a 34,716-byte source file. The old pinned
Ascension stage2 module reads it and emits Gatebreak stage1. Stage1 compiles the
same source to stage2, and stage2 compiles it to stage3. All three new modules
are 28,600 bytes and exactly equal:

- Frozen Ascension seed SHA-256
  `6aff9bdae58bc32f38a56a0ebbc8c5ff559bd52e1c7cece245af388d5d8608d7`
- Gatebreak source SHA-256
  `64c38a595e84eabaf1871a7670df4da3d1daed74fabba4d930fd5f5d6a9e9a02`
- All three Gatebreak compiler binaries SHA-256
  `1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5`

The initial seed does not invoke the JS stage-0 compiler. Gatebreak source
remains written in the prior Bootstrap implementation profile, so the original
compiler can compile it and it can compile itself. The new compiler export
`compileChecked` implements a distinct full parser/checker/emitter for the
supported normal source subset. Compiler module imports are empty.

Host bridge `src/bootstrap-normal-guest.js` handles only bounded ASCII byte
transport, WASM instantiation, export invocation, output bytes and module
validation. It imports no ordinary IRON parser, AST builder, type checker or
backend. The separate pinned CLI test succeeded in an isolated directory
without `src/iron.js`, `src/backend.js`, the old Bootstrap guest/seed files
or compiler source. Only the pinned Gatebreak binary and transport/CLI were
present. The bootstrapping command validates the frozen seed digest; pinned
normal execution validates the supplied stage2 SHA-256 and never calls the
seeding pipeline.

## Run

```sh
iron bootstrap gatebreak -o ./gatebreak-compiler
iron bootstrap normal examples/ascension/teleport.iron -o ./report.wasm \
  --compiler ./gatebreak-compiler/stage2.wasm \
  --sha256 1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5

# Equivalent explicit self-hosted build path:
iron build examples/contracts/rate.iron --target wasm --selfhosted -o ./rate.wasm \
  --compiler ./gatebreak-compiler/stage2.wasm \
  --sha256 1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5

node -e 'const fs=require("node:fs");const x=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync("report.wasm"))).exports;console.log(x.report(5n,1n))'
# 100n
```

The unpinned convenience route builds the verified fixed point automatically
from the frozen Ascension compiler. A SHA-256 pin identifies exact bytes;
use only trusted compiler binaries. It is not attestation of code origin or
physical hardware.

## Supported ordinary syntax and semantics

- Function-only files (optional leading `mode script`), ordinary `fn`
  declarations, `pub fn` with explicit empty `needs {}`, ASCII normal
  identifiers (narrower than the general lexer; initial letter required),
  `#` and `//` comments.
- `Int` and `Bool`, typed parameters, optional Int input/result refinements
  `Int[lo..hi]`, local `let` with optional Int/Bool type, nested conditionals,
  recursive and mutually recursive calls with checked arities and types.
- Standard infix precedence, parentheses, unary minus and `not`, `if`
  conditions require Bool, same-type branches and equality; `and` and `or`
  preserve short-circuit semantics. Scalar `min`, `max`, `abs`.
- Safe signed Int range ±9,007,199,254,740,991. Arguments and results are
  guarded. Add/sub operations perform checked safe-range tests; division and
  remainder trap on zero. Multiplication checks absolute value against
  SAFE/abs(other), before performing the multiply, to prevent i64 wrap from
  laundering an overflow into a seemingly safe result. No JS floating point
  or i32 approximation is used at runtime.
- Signed i64 WASM ABI: call with BigInt, Int returns BigInt; Bool parameters
  and outputs are 0n/1n (validated at boundaries). Raw WASM i64 call conversion
  itself is modulo 2^64, so callers must not coerce an out-of-i64 BigInt to
  the raw ABI expecting a trap. Within the ABI, unsafe Int and non-Bool
  values are rejected by the generated module. No imported capabilities,
  no exported guest memory or raw memory intrinsics in normal programs.
- Specific contracts `@max_alloc(0)` and `@no_blocking_io`. The entire
  normal-source profile excludes heap allocations and external effects.
  To preserve the host allocation check's conservative behavior, annotated
  zero-allocation functions refuse ordinary calls (scalar allocation-free
  builtins remain allowed). No general contract proof, abstract complexity
  or machine timing claim.

Unsupported syntax is an explicit failed compilation, not delegated to the
ordinary host compiler. `mode strict`, kernels, lists, Text, input/emit,
top-level state, verify/guards/gates, effect imports, heap, arbitrary
foreign code, package graphs, `ensure`, annotations other than those listed,
and general compiler lowering are still outside this profile. The WASM
runtime can trap on resource exhaustion; interpreter-specific step,
recursion and allocation accounting are not reproduced in the guest.
Diagnostics at this milestone are guest refusal/trap rather than full
ordinary IRON diagnostic codes and locations.

## Actual differential evidence

`test/bootstrap-gatebreak.test.js`: 10/10 successful tests, no skips.

Five **unmodified previous-release** source files compiled and executed:

| Exact input file | Domain validation |
| --- | --- |
| examples/ascension/teleport.iron | 84 outputs over declared recursive Int and Bool inputs |
| examples/contracts/rate.iron | 992 normal outputs and 32 zero-divide traps |
| examples/god-sent/replay-rate-candidate.iron | 1,024 repaired outputs |
| examples/replay-branch/native-candidate.iron | 1,024 repaired outputs |
| examples/pgo-ascension/score.iron | 1,000 normal outputs |

The ordinary host interpreter was used only as an independent test oracle,
not to compile or generate target bytes. 4,156 existing-file cases matched.
An additional 605 arithmetic edge combinations and 399 typed/precedence/
short-circuit tests matched the host oracle, with separate boundary traps.
22 invalid scalar sources independently failed the ordinary host and guest
compiler; 5 existing full-language examples and 3 unsupported contract or
strict-mode sources were explicitly rejected without fallback.
Changing compiler source to emit subtraction instead of addition produced
a genuinely different compiler and a different compiled normal module
(9+4 changed from 13 to 5), ruling out fixed-output substitution.

Artifacts and receipts in `evidence/gatebreak/bootstrap-*`:
fixed-point source and binary modules, exact root CLI normal compile and
opt-in build results, compiled ordinary teleport/rate WASM and actual
execution outputs, and complete test logs.

## Full-host dependency inventory (remaining gate)

A complete stage2 for IRON 1.0 has not been reached. The normal pipeline
still uses the following host paths outside the explicit checked scalar
route:

- `src/iron.js` ordinary lexer/parser, typed AST/ownership/effect
  validation, interpreter and full runtime value/data/effect model.
- `src/checks.js`, `src/complexity.js`, `src/effect-pass.js` static
  budgets, mathematical proof contracts and host fixed-point validation.
- `src/selfhost-*.js` bounded IRON pass bridges, exact independent host
  parity checks, and existing unsupported-case fallbacks.
- `src/backend.js`, `src/native.js`, `src/lower.py` and platform
  toolchains for native/kernel/shader/ABI generation.
- Package/link/FFI/network/heap/UI and IDE implementations that still
  execute as host code. They are not implicitly covered by these compiler
  fixed-point artifacts.

The next actual closure is supporting general IRON program structure and
typed value representations (including lists and text), then complete
effect/ownership/contracts and compiler generation across all targets in
self-hosted code. Only when that complete compiler compiles itself and
reproduces its whole executable under equivalent requirements can the
general Stage2 gate be marked finished.
