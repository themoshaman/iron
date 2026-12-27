# IRON 0.11.0 Forge

Forge is a separate, reversible release from Gatebreak 0.10.0. Its goal is
less runtime overhead, shorter edit feedback and ordinary-first syntax,
not a claim of parity with another language's entire ecosystem.

## Acceptance

**412 distinct tests passed, zero skips** across the retained and new
acceptance groups. One legacy CLI expectation initially failed because
the default check now intentionally defers the old full effect pass;
the unchanged advanced guarantee was confirmed through explicit
`check --full` in a targeted rerun. The new Tier 1 behavior has its own
independent tests. Fifteen thousand fuzz comparisons, value checks and
negative controls yielded zero unexpected results. Actual Chrome 151
ran the exact Forge browser bundle, including WASM, hot-swap, rollback,
inert text and responsive layout; no page errors or external requests.
The lean Android artifact also exited with the correct 28 under QEMU
AArch64, not a physical-device claim. All group logs and the counting
method are in `evidence/forge/acceptance-summary.json`.

## Daily workflow

```sh
node iron.js init first-project --from-blood
node iron.js check first-project/main.iron
node iron.js run first-project/main.iron
node iron.js explain first-project/main.iron
node iron.js test examples/hello.iron --cache ./private-test-cache
node iron.js verify examples/forge/progressive/checked.iron --tier2 --cache ./private-proof-cache
```

Use a **new** directory for init, and a locally trusted private directory
for caching. These are local development caches, not portable proof
certificates. CI should gate on the aggregate result and must treat
`unchecked` as non-passing.

## Runtime profiles

All sizes below are actual artifacts for narrowly supported scalar IRON
kernels or bounded functions, not an estimate for all applications.

| Artifact | Lean / bare | Guarded | Verified / ascension |
| --- | ---: | ---: | ---: |
| Linux kernel ELF | 8,792 B | 9,064 B | 271,872 B ascension |
| Linux bounded fn ELF | 8,736 B (explicit bare) | 9,072 B | separate proof/native commands |
| Windows kernel PE | 2,560 B | compact unsupported | 264,704 B verified; 36,864 B ascension |
| macOS ARM64 Mach-O | 16,880 B | compact unsupported | 281,120 B verified; 50,720 B experimental ascension |
| Android ARM64 ELF | 1,976 B | not integrated | not integrated |
| iOS ARM64 Mach-O | 33,016 B | not integrated | separate metadata witness path |
| WASM | 72 B | not integrated | 72 B + external proof certificate |

Lean kernel ELF executes directly with no dynamic loader, proof section,
sandbox setup or trace producer; its gzip size is 789 B. Explicit bare
bounded functions also omit the recorder. The Linux native guarded mode
uses real seccomp before the program runs, a compact separate manifest,
and exact-rebuild verification. Bounded-function guarded mode captures an
exact 206-byte compatible failure record; the kernel-only guarded mode
has no recorder. Actual sandbox denied getpid/openat/socket and disallowed
FD writes while preserving the allowed outputs. Both builds avoided the
Z3 proof module. Full proof commands retain separate, larger artifacts.

Native executable output keeps the established `--exe` selector; object
and linked artifact kinds remain explicit. Old implicit bounded native
`--exe` builds retain the historical trap recorder for compatibility,
rather than silently changing the 206-byte wire format. Use explicit
`--profile bare` or `--profile lean` to request recorder-free bounded
Linux native compilation. Windows/macOS/iOS/Android lean kernel
cross-builds are not proof of native deployment on each target. The exact
Windows lean PE reached the Windows test device and matched its hash, but the one
native launch request did not return an exit receipt; Windows lean
execution remains unverified. No retry or protection change was made.

The selected profile reports exact artifact hash, byte counts, selected
and excluded modules, artifact semantics and any real verification scope.
There is no automatic arbitrary-function linker dead-strip guarantee.
Unsupported GPU, receipt, hot-swap, telemetry and network modules are
refused as native profile switches, while their established dedicated
commands remain available. Ascension currently composes supported
proof/sandbox features, not a monolithic TPM/receipt/PGO-native runtime.

## Separate feedback and assurance

- `iron check FILE` is the frontend-only query path, no guest execution,
  solver, code generation or sandbox compilation. Check reports
  `executionAuthorized:false` and deferred proof/budget obligations.
- `iron check FILE --full` preserves legacy bounded static checking.
- `iron verify FILE --tier2` queries actual Z3 for eligible scalar
  integer contract obligations. Unknown, unsupported and unavailable
  results remain unchecked. A separate authenticated local cache binds
  the current trusted compiler, transitive bodies, solver identity,
  options and fixture inputs. Unrelated definitions can reuse proofs.
- `iron test FILE` runs actual test assertions and configured fixed
  mock effects; completed deterministic assertion-counterexample failures
  may be reused *as failures*. Tests with real or nondeterministic host
  handlers are not skipped. Whole-run caching is conservative because
  tests share top-level state, so an unrelated source edit can miss.
- Forge has a checked multi-module workspace manifest and incremental
  session with explicit complete change batches; disk-wide scans are
  measured separately, and only the session's actual observed edits
  can enjoy short incremental checks. There is no claim that the
  complete legacy package compiler is now an incremental native linker.

## Verified incremental latency

The benchmark generated and actually parsed/checked 1,020,000 nonempty
IRON code lines (102,000 functions, 2,000 modules, 15,117,151 source bytes).
The workload is generated modular source, not a real third-party application.
Twenty real 510-line-module edits were submitted with complete change lists.

| Measurement | Observed time |
| --- | ---: |
| Cold full parse/type/effect and cache | 59.175 s |
| Warm full disk scan | 788.5 ms |
| Fresh process, 2,000/2,000 persistent summary hits | 1.736 s |
| Incremental changed-module median | 31.718 ms |
| Incremental changed-module p95 | 51.208 ms |
| Incremental changed-module maximum | 114.524 ms |
| Transitive incompatible interface edit | 35.24 ms |
| Cached transitive repair | 25.57 ms |

All 20 changed-module runs met the requested 150 ms target in this
specific workload. No-op or empty-delta measurements are separate.
Full scans are not claimed to finish under 150 ms. File write time,
editor rendering, LSP transport, solver, native code generation and
sandbox compilation are excluded from the changed-module timing. Evidence:
`evidence/forge/tier1-million-loc.json`.

## Progressive disclosure and compatibility

The ordinary programs need no replay, proof or TPM annotations.
`@sandbox` and `@replayable` are explicit standalone source header
directives; unsupported target or action combinations refuse. Sandbox
run must use the appropriate native artifact and its external manifest.
Replayable interpreter runs require a distinct new trace path or an
existing trace with matching source. The historic wire formats remain
unchanged; interpreter capture binds the original and normalized source.
`requires(...)` and per-function mixed runtime profiles are not yet
grammar/features; checked argument ranges, `ensure`, and explicit
guard/gate blocks are the existing IRON equivalents.

`init --from-blood` is an idioms-and-migration starter, not a source
translator or claim of BLOOD compatibility. The source language still
has bounded native paths. Gatebreak's native Apple, physical PCR quote,
full compiler bootstrap and direct cross-device QUIC remain independent
open gates. Frozen Gatebreak evidence is retained, including the exact
historical runtime verifier; Forge refuses stale runtime pins rather than
relabeling earlier signatures.

For detailed implementation/evidence:
- PROFILE-FORGE.md
- INCREMENTAL-FORGE.md
- VERIFY-FORGE.md
- PROGRESSIVE-FORGE.md
