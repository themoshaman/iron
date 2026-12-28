# IRON v0.12 full roadmap gate (historical planning checklist)

This is the historical full-roadmap acceptance checklist, not an assertion that the bounded v0.12.0-rc.1 scope closes every roadmap item. The feature-frozen RC path is documented in RELEASE-NOTES.md and SOURCE-ACCEPTANCE.md. The already published reference is Apache-2.0 v0.11.2-temper-preview, commit 6874629b78b719570b90131b337eb438844222a6.

## Roadmap acceptance
1. **Full compiler self-hosting:** a clean, import-free or explicitly runtime-only prior compiler must compile the complete new compiler's actual source, not a host-derived AST or hard-coded snapshot. Stage 1 compiles source to stage 2, stage 2 compiles that same source to stage 3. Compare artifacts bit-for-bit, verify version/source identity, independently execute held-out general-language programs, mutation controls proving source changes affect the result, and isolate from host parser/checker/lowerer/code generator. Any deliberately unsupported language features, limits or host dependencies must be named; if present, the full claim is not met.
2. **Incremental large graph:** frozen and candidate compiled against equal work, exact returned diagnostics, invalidation/restoration records; final matched repeat on pinned candidate bytes, including process-start and persistent-session scenarios reported separately.
3. **Real application:** Stockroom's packages locked and installable, fixture-ledger oracle and denied transactions verified; do not imply live production deployment.
4. **Blood comparison:** exact official pinned Blood v0.0.25, verifiable archive and binary digest; same corpus/semantics, fair cold/warm/edit/invalid/repair gates, raw repeat timing distributions and resource context. Frontend-only comparison; Blood warm advantage remains in current checkpoint.
5. **Autonomous repair:** prior standalone arithmetic prototype repeated on original exact bytes. Claim only explicitly contracted nonnegative pure quotient fault, candidate review and independent verification; no general runtime/native crash or unrestricted repair claim. The release tree must not imply this prototype is an integrated command if it is not.

## Shipping gate
- Clean extraction matches all source integrity entries and exact source tree. No private data or unapproved dependencies.
- Source suite, optional proof/provenance suite, and browser artifacts generated from matching source; record environmental skips, no quiet downgrades.
- Portable source installer and offline tarball extraction, CLI sample, locked packages, deterministic VSIX with complete content-type coverage. For the full roadmap, portable/native Linux/Windows/macOS validation would be separate from local Linux checks. The bounded RC only claims verified configurations recorded in its exact receipt; unvalidated Mac and optional native hardware paths remain explicit.
- Version-specific release notes, documentation and manifest generated only after frozen candidate; preserve all prior tags, prebuilt historical scalar fixtures and trace formats unless deliberately versioned.
- Compare current public main to expected parent immediately before any authorized publication. No public branch, tag or release until owner chooses to ship after seeing gate results.

### Reproducing the dual-solver identity test

The optional verifier gate can be configured on a clean host with two independently installed genuine Z3 native libraries. Set `IRON_TEST_Z3_PRIMARY` and `IRON_TEST_Z3_SECONDARY` to their local paths, then run `node --test test/verify-temper.test.js`. Both must exist whenever either is explicitly configured; a missing configured runtime is a failure, not a skipped check. The independent Linux acceptance used native Z3 4.13.3.0 and 4.15.4.0 (official z3-solver wheel), verified distinct library digests and proof/cache identities. These solver libraries are not included in the IRON source distribution.
