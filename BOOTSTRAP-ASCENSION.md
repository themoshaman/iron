# IRON Ascension: genuine restricted stage-2 bootstrapping

**Status:** Import-free self-hosting fixed point is demonstrated for the
explicit IRON Bootstrap compiler profile. The entire general-purpose IRON
compiler is NOT yet self-hosted. This does not remove the existing host parser,
type checker, interpreter, native backends or the effect-checker fallback.

## What is actually compiled

`std/bootstrap-compiler.iron` is the complete source of a self-reproducing
parser/checker/WASM emitter for a deliberately restricted, IRON-style integer
function language. The compiler reads its own source bytes, recognizes function
headers, symbols, parameters, local bindings, expressions, conditionals and
calls, checks names/arity/resource bounds and emits WASM sections, function
bodies, exports, and signed/unsigned LEB immediates directly. It does not embed a
copy of its output or call a host codegen service.

The 13,043-byte compiler source expands to an 11,190-byte import-free WASM
module. Independent stage 0 (`src/bootstrap-stage0.js`) parses/emits the seed.
Three subsequent self-compilations use the exact source bytes:

1. The stage-0 seed WASM parses and compiles that source to stage 1.
2. Stage 1 WASM parses and compiles that source to stage 2.
3. Stage 2 WASM parses and compiles that source to stage 3.

All four artifacts have the exact SHA-256
`6aff9bdae58bc32f38a56a0ebbc8c5ff559bd52e1c7cece245af388d5d8608d7`.
The compiler source SHA-256 is
`e035740901f3acf0f284ba9ba8ad0309e4913250e5a48f8984c2b863f88706a0`.

The runtime byte transporter (`src/bootstrap-guest.js`) instantiates an
import-free compiler module, places exact ASCII source bytes at guest memory
offset zero, invokes the compiler export, reads result bytes, validates the
module with the WASM engine and returns them. It never constructs source ASTs,
instructions or output bytes. The pinned stage-2 CLI path does not even load
the stage-0 JS file. Its executed smoke test runs in an isolated directory
containing only the runtime bridge and CLI, with neither stage-0 compiler nor
compiler source available.

## Try it

From the IRON release root:

```sh
node iron.js bootstrap build -o ./new-bootstrap
node iron.js bootstrap compile examples/bootstrap/recursive.iron -o ./program.wasm \
  --compiler ./new-bootstrap/stage2.wasm \
  --sha256 6aff9bdae58bc32f38a56a0ebbc8c5ff559bd52e1c7cece245af388d5d8608d7
node -e 'const fs=require("node:fs");const x=new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync("program.wasm"))).exports;console.log(x.solve(6,18))'
# 738
```

The unpinned convenience `compile FILE -o OUTPUT` generates and verifies a
fresh fixed point (stage 0 is used in that case). The optional explicit
`--compiler ... --sha256 ...` route takes an already trusted pinned stage-2
WASM artifact. It does not compile the compiler again. A SHA is a byte identity
pin, not authenticity or proof of hardware execution; use only trusted compiler
artifacts.

## Supported grammar and meaning

Bootstrap uses deliberately distinct semantics, and is **not** the checked
general IRON language accepted by the existing parser/type checker. The
Bootstrap-profile grammar is a practical bridge toward a future self-hosted
full compiler:

- ASCII `fn identifier(args: Int, ...) -> Int { expression }` declarations.
- All functions are exported, arguments and returns are signed WASM i32.
  Recursion, mutual recursion and forward calls allowed.
- `let identifier = expression` block bindings, optional semicolon, final
  result expression. Nested conditional blocks have lexical scopes. No active
  name shadowing. Calls and arithmetic are prefix-style ordinary calls.
- `if expression { ... } else { ... }`, zero is false, nonzero true.
- Decimal signed i32 literals, variables, calls; built-in integer operations
  `add sub mul div rem eq ne lt le gt ge band bor shl shu`. Arithmetic uses
  WASM i32 wrapping, signed comparisons/division; division traps where WASM
  mandates traps. No claim of general IRON checked integer semantics.
- Explicit guest-linear-memory intrinsics `ld lb st sb trap` for the
  bootstrap implementation itself. These are intentional low-level profile
  features (not general IRON builtins): word/byte loads, word/byte stores
  returning zero, and trapping. Memory is 16 WASM pages, guest-private with
  no imports. They do not open host files, sockets or other system resources.
  This is not a general ownership proof; the compiler and emitted programs
  intentionally have direct access to their own guest memory.
- No general IRON lists/Text/Py/Bool, infix expressions, kernels, effects,
  `verify` contracts, range proofs, package graph, or native executable
  emission. These remain work for later stages.

Resource envelope: at most 65,536 ASCII source bytes, 256 functions, 8
parameters per function, 64 local slots per function and 131,072 output bytes.
The recursive implementation also depends on its WASM engine stack; excessively
deep/long inputs can fail closed with a compiler trap. The raw intrinsics and
ordinary profile programs do not inherit the existing IRON proof-carrying
restricted kernel contract.

## Tests and anti-quine evidence

Run `node --test --test-concurrency=1 test/bootstrap-ascension.test.js`.
Eight targeted tests exercise the actual executable compilers:

- byte-for-byte equality of all four generated compiler modules; no imports;
- independently parsed/code-generated recursive and local-scope app, 377
  runtime outputs checked against JavaScript factorial/GCD/branch oracle;
- another module with mutual recursion, wrapping boundaries and guest
  memory stores/loads;
- 32 generated distinct programs, 1,568 arithmetic executions matched;
- edited compiler source changes the addition opcode to subtraction, compiled
  by stage 2 into a genuinely different compiler executable. That altered
  compiler generates a different app module yielding 13 where the unchanged
  compiler yields 27. This is direct evidence that the compiler parses source
  and is not a quine, copied binary, or fixed-output wrapper;
- 20 malformed/unsupported inputs refused by both compilers;
- pinned stage2 compile while JS seed function throws, plus tampered pinned
  SHA and destination overwrite refusals;
- separate process missing stage0 and compiler source still compiles/executes
  a changed input successfully.

Exact artifacts and receipts: `evidence/ascension/bootstrap-fixed-point/`,
`bootstrap-cli.json`, `bootstrap-pinned-compile.json`,
`bootstrap-recursive.wasm`, `bootstrap-recursive-run.json` and
`bootstrap-tests.log`.

## Remaining toward true general-purpose stage 2

Extend the self-hosting language profile to support the existing checked IRON
value/ownership/effect model, general parser/AST/type validation, existing proof
contracts and multiple code generators. Then reimplement the normal production
compiler in that language, compile it to a complete executable, and reproduce
its whole executable from the same source without a host fallback. This
milestone establishes the compiler-bootstrapping mechanism, not completion of
that much larger migration.
