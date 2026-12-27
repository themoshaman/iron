# Foundry: genuine IRON compiler components

Orbit's IRON-authored transitive effect pass remains intact. Foundry adds three
further components executed by IRON itself, with independent retained host
checks. This is measurable progress toward bootstrap, **not a fully
self-hosted compiler**.

## Arithmetic kernel lexer and parser

`std/selfhost-kernel-parser.iron` consumes original UTF-8 body bytes and the
declared argument-name bytes, not the host AST's token sequence or host
postfix output. IRON scans whitespace, line comments, identifiers and
decimal integers, then applies a shunting-yard algorithm supporting binary
`+`, `-`, `*`, grouping, precedence, associativity and unary negation.
It emits the actual postfix operation stream used by the backend after
byte-for-byte/operation-for-operation parity against the independent,
trusted host parse. Syntax failures and disagreements stop the build.

Normal standalone kernel builds (every target using the shared representation)
use this result when eligible. The host still identifies the valid kernel
declaration, its body boundary, argument name and refinement range,
checks the complete source and range safety using the existing compiler,
and retains its representation for outside-subset cases. IRON's lexer/parser
is currently limited to 256 body bytes, 128 argument bytes and 48
lexical items including comments. Existing larger kernels continue through
the explicit host fallback. This does not parse full source-language syntax,
imports, ownership, function declarations or arbitrary expressions.

## WebAssembly emitter

`std/selfhost-wasm.iron` generates the **entire binary module** from the
checked arithmetic IR, low/high domain and symbol bytes. It writes WASM
magic and version, type/function/export/code sections, signed and unsigned
LEB128, bounds guards, opcodes for locals/constants/add/subtract/multiply,
and the sentinel branch. The host adapter supplies the validated representation
and checks the resulting module through WebAssembly.validate, and compares
all bytes against the pre-existing independent host backend. Disagreement
fails closed; the build emits the IRON-produced bytes on equality.
The current writer supports 128 operations and a 128-byte ASCII export
symbol; larger kernels use the retained backend. LLVM/native/SPIR-V/Metal/
CUDA code emission remains hosted (sharing the IRON arithmetic parser where
eligible). Proof manifests bind the two new compiler-pass sources and bridges.

    node iron.js build examples/selfhost-foundry.iron --target wasm -o kinetic.wasm

The actual CLI module was 81 bytes (SHA-256
`748d5542b9fc4a0e7f954fdaa6f15696b93994c1f1e64fa9b8120cdde13e02e1`),
with 8,305 IRON parser steps and 1,453 IRON code-generation steps.
Its instantiated WASM function returned 9,694 at -100, -6 at 0,
12 at 3, and 10,294 at 100; outside the declared domain it returned
the existing -2,147,483,648 sentinel.

## Scalar type-inference diagnostic

`std/selfhost-types.iron` evaluates an operator tape of scalar expression
subtrees and performs type inference on its own operand stack: Int,
Bool and Text; unary negation/not; integer arithmetic; integer comparisons;
scalar equality/inequality; Boolean logical operators; Text concatenation;
and conditionals with matching branch types. Literal type tags come from
literal values. Variable/call type resolution is an explicit host trust
boundary; the diagnostic independently inspects eligible argument expressions.
Lists, comprehensions, edits and other unsupported subtree roots use the
host and are counted as fallback. The host compares every inferred node type
against the normal compiler. Mismatch or malformed tape fails closed.
The diagnostic does not replace the normal type checker, symbol resolution,
ownership, contracts, generic/list typing, or call signature validation.

    node iron.js selfhost-check examples/selfhost-scalar.iron

The actual CLI diagnostic checked 10 expressions, 26 scalar tape nodes,
3 trusted identifier/call leaves and 1 unsupported list root, using 3,433
IRON steps. The maximum tape size is 48 nodes; larger subtrees can use
individually eligible child expressions. The existing effect checker still
does its separate transitive effect analysis.

## Evidence and regression

`node --test test/selfhost-foundry.test.js`: 5 tests passed, no failures or
skips. 96 generated kernel programs produced identical postfix and WASM
bytes, and the instantiated modules matched IRON interpreter arithmetic on
864 in-domain values and 192 out-of-domain sentinel checks. 16 signed LEB
boundary values and 127 operations tested exact encoding/full module
validation. 80 generated typed AST expressions passed independent scalar
inference, with invalid syntax, malformed type tapes, unsupported subset,
range/size fallback and injected parity mismatch controls.

See `evidence/foundry/selfhost-tests.log`,
`evidence/foundry/selfhost-wasm-cli.json`,
`evidence/foundry/selfhost-wasm-cli.log`,
`evidence/foundry/selfhost-scalar-cli.json`.

These are multiple **actual compiler passes written in IRON**, executed by
the existing hosted interpreter. Full bootstrap still requires a complete
source grammar, symbol resolver/module system, type checker, ownership and
refinement checker, native backends and equivalent runtime/toolchain
verification. The retained independent host checks are deliberate.
