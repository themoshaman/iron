# Changelog

## v0.12.0-rc.1 — feature-frozen research candidate

- Bounded IRON-authored lexer/parser, lexical/global name and ownership passes, operator types, interval refinement and transitive effect closure; explicit host comparison and resource boundaries remain.
- Opt-in independent semantic source check and pure source-to-portable-artifact compilation. Actual guest decisions produce typed ASTs consumed by the prior guest lowerer; independent ordinary typed-AST/artifact parity is required before an artifact file is written.
- Portable IR expands to the documented pure edit/copy, Decision gate/guard, quantified verification and supported contract behaviors. Host-operation metadata can be checked without executing effects; external-service portable execution remains withheld.
- Fixed-source six-component portable semantic cohort and companion raw/scalar compiler builds; reproducible scoped artifacts, not complete general compiler self-hosting.
- Resident Tier 1 per-export invalidation and persistent cache identity separation, with explicit cache-generation and restart guidance.
- Correctness-only local cache record handling: nonregular, malformed, or unusable AST, summary, proof and finite-test records are not trusted. Refuse nonregular input without blocking; preserve occupied directory records and compute or verify the source normally. Authentication, proof and source-result checks remain required.
- Stockroom bounded four-package inventory reconciliation example, locked synthetic fixtures and independent oracle; the 10,240-movement stress run consists of 80 separate 128-event batches.
- Source packaging, local install, deterministic VSIX and exact versioned browser assets; source-only Apache-2.0 distribution.

The RC does not establish general proof/repair, full compiler self-hosting,
Mac validation, native/effectful portable execution or production assurance.
Exact final RC results are recorded separately in [source acceptance](SOURCE-ACCEPTANCE.md).
Earlier development and benchmark measurements are historical, not RC results.

## v0.11.2-temper-preview — audit maintenance

- Share exact safe-integer and duplicate-key decoding across run, parallel, auto and mock inputs; reject invalid UTF-8 rather than replacing bytes.
- Reject duplicate keys in Forge workspace manifests. Preserve the permission ceiling context in direct API recordings; alternate timeline branching is withheld for ceiling-scoped recordings until scope remapping is supported.
- Bind Tier 1 cache identity to the implementation actually loaded in the process; tolerate a competing Tier 2 private directory creation only after the normal directory checks. Tier 1 cache v2 also isolates authenticated AST and summary records from still-running pre-fix v1 processes during an in-place upgrade; existing v1 caches are not migrated.
- Replay remains a consistency check, not an authenticity guarantee. Native binary size varies with target/toolchain. High-fanout interface changes and body-only edits remain different workloads.

## v0.11.1-temper-preview — source preview

The first public candidate retains compiler version 0.11.1 and the frozen scalar bootstrap identity. This is pre-1.0 research software and does not promise API stability.

### Fixed during the source QA round

- Exact decimal/exponent parsing for ordinary CLI JSON inputs; refuse rounded fractional or out-of-range values and duplicate decoded object keys.
- Missing or empty command options and surplus formatter/linter arguments produce errors instead of being ignored.
- Formatter handles larger line counts while preserving idempotence and semantics within existing text limits.
- Saved-package editor diagnostics use the verified graph; unsaved graph analysis is explicitly deferred.
- Package diagnostics retain the relevant source file and local position. Byte-locked package sources are not automatically converted to another line-ending style.
- Regression coverage for malformed programs, lexical scoping, list boundaries, import collisions, incremental error recovery and deterministic replay.

- POSIX install launcher resolves relative and absolute symlink chains, including paths with spaces.
- Runtime and verification diagnostics in locked packages now report dependency-local locations; stored trace coordinates remain canonical.
- Verified portable installation preserves repository metadata and excludes transient Git/cache internals.

### Release preparation

- Apache 2.0 license and notices for original source, source-only test entry point and integrity manifest.
- Quickstart, contribution and vulnerability-reporting guidance, and read-only source CI.
- Historical private device-specific evidence and native redistributable binaries are held separately.
- Earlier acceptance counts and measurements remain historical, not new public CI results.

See [ROUNDLAB.md](ROUNDLAB.md) for the ten-round scope and [TEMPER.md](TEMPER.md) for the earlier frozen compiler hardening.

