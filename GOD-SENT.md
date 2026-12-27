# IRON 0.5.0 · God Sent

This is a private prototype release on the verified Phase 1 source archive
SHA-256 746e0378140e5e86e56608e84e0b5ca633631499fbc77ed245e5749d3e165201.
The Phase 1 target evidence is retained under evidence/phase1 (including physical
Quest 3, Windows, RTX 5060 CUDA/OpenCL and native crash traces, Apple cross-linking).
These are baseline results, not claims of every new God Sent feature executing on
each platform. New evidence is under evidence/godsent. The native IRON-NATIVE/1
format stays version 0.4.0 so cross-target 206-byte traces and prior artifact
hashes remain stable. The interpreter version is 0.5.0; legacy interpreted
0.3/0.4 recordings still replay.

## 1. Proof-carrying binaries

```sh
node iron.js certify examples/proof-binary.iron -o new-proof
node iron.js verify-binary new-proof/kernel.wasm new-proof/kernel.ironproof.json --source examples/proof-binary.iron
```

A standalone scalar integer WebAssembly module and its sidecar proof are
cryptographically bound to exact source, compiler/checker and artifact bytes.
The verifier independently derives exact bytecode, recomputes interval bounds,
rechecks declared scalar contracts in actual Z3, and checks a permission tree
with no host imports and no dependencies. Changed artifact bytes, false claims,
unknown profiles and missing solver fail closed. The optional pinned source
prevents substitution of a different independently valid program.

This is not a universal native executable signature: only the supported
memory-free, standalone integer WASM profile is certified. It is not a
replacement for OS sandboxes or a claim about arbitrary native code, malicious
embedding hosts, signer identity or universal memory safety. The verifier
requires the same trusted local tool/solver identities; a certificate is not
secret-key signed. The actual verifier takes solver startup time, not a
promised millisecond latency guarantee.

## 2. Replay branching ("edit the past")

```sh
node iron.js branch evidence/queue/failure.irontrace examples/replay-branch/queue-candidate.iron -o new-branch.json
node iron.js verify-branch evidence/queue/failure.irontrace new-branch.json
node iron.js rollback-branch evidence/queue/failure.irontrace new-branch.json
```

The recorded failure is reproduced first. A compatible bounded pure function
body is replaced at an eligible function-entry checkpoint, after proving
earlier recorded frames and prior invocation returns agree. The alternate
timeline consumes the same recorded effect requests/results; it never calls
live services. The receipt carries the parent/branch digest and verified
prefix evidence. Original source and tape stay untouched. For the queue
fixture, 14 checkpoint-prefix frames and one prior successful invocation
match, all five effects replay, and the replacement yields zero instead of
division-by-zero. A native 206-byte trace can seed the same interpreter
branch workflow. Rollback selects the independently verified original
timeline; a replayed original failure returns exit 2.

Scope: replay from the beginning using recorded responses and a bounded pure
compatible body change, with a function-entry checkpoint (optional --at zero-based
frame). This is not copying or rewinding arbitrary native process memory,
rewriting past effects, or a physical native hot swap inside a running trace.

## 3. Compile-time work and complexity budgets

See COMPLEXITY.md for syntax, cost model and fail-closed cases. The checker
supports conservative O(1), O(n), O(n log n) (linear proofs only) and polynomial
O(n^k) upper bounds, with @max_time(N) expressed as abstract guest work units.
It can reject a quadratic map declared linear and a finite worst-case bound
that exceeds budget. It deliberately does not claim physical WCET, estimated
milliseconds, or automatic asymptotic analysis of arbitrary programs.

## 4. Effect-driven CPU parallelism

```sh
node iron.js parallel examples/parallel/score.iron --input examples/parallel/rows.json --workers 4
```

Ordinary IRON source declares one scalar-list input and a sole direct map
over a pure scalar non-recursive call DAG. The scheduler proves independence,
conservatively bounds aggregate guest work/value limits, partitions rows across
real CPU worker threads, and reassembles exact order. No live host effects are
available; faults yield no partial result. Four workers evaluated all 2,049
permuted inputs with exact sequential parity and matching step accounting.
This is an explicit compiler/runtime command for the supported ordinary map
fragment, not automatic parallelization of arbitrary programs, a guarantee
of elapsed speedup, or GPU offload.

## 5. Live schema migration

```sh
node iron.js schema-live examples/score.iron < examples/schema-live/commands.jsonl
```

See SCHEMA-LIVE.md. A persistent native scalar-kernel host stages a new native
binary and a compatible host-managed C-layout record together. Add/rename
keeps existing values/roles; a rejected edit modifies neither state nor code.
Immediate rollback restores original kernel and exact original record bytes.
The demonstration checks every input in each 2,049-value kernel domain and
preserves one PID through live swaps/rollback. Revisions reject stale writes,
and subsequent mutations invalidate old rollback. Safe-point staging blocks
for the bounded build/check; arbitrary native application heap migration,
unrestricted ABI changes, asynchronous workers or zero downtime are not
claimed.

## Verify

Run npm test, optionally with IRON_ANDROID_QEMU and IRON_LLD_DIR set for the
real AArch64 cross-target regression. Run npm run build for the offline lab.
The browser lab remains an offline replay/check UI and now embeds the work
checker; native sidecar verification, CPU workers and schema host are CLI
features. Read saved evidence for exact tool versions and scoped limitations.


## Integrated release evidence

- All 157 integration tests passed, zero skips, including actual AArch64
  QEMU native-trap exhaustive tests and new CLI verification tests.
- 5,000 generated valid inputs, 5,000 invalid rejections and 5,000 incremental
  comparisons passed unchanged; zero unexpected outcomes.
- All four rebuilt Phase 1 Windows/Android crash and macOS/iOS kernel
  artifacts are byte-identical to the previously validated binaries.
- Warm LSP median 10.51 ms, 58/60 edits under 50 ms (2 above); 31-edit
  incremental median 10.38 ms. Measured synthetic workloads, not proof of
  comparative superiority or a wall-time guarantee.
- New CLI features tested on Linux; preserved byte-identical Phase 1 artifacts
  and original device/physical evidence separately, not claimed as new-feature
  Windows/Quest/iOS runtime coverage.
