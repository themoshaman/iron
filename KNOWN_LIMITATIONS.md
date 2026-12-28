# Known limitations and trust boundaries — v0.12.0-rc.1

This is pre-1.0 research software. A passing check, matching hash or successful
replay is not a security certification or production deployment decision.
The final exact RC receipt, not prior development reports, defines which
configurations were exercised.

| Area | What is supported | What is **not** established |
| --- | --- | --- |
| Self-hosting | Bounded IRON-authored guest frontend and analysis, pure semantic/portable artifact gate, fixed compiler component cohort and raw/scalar companion builds. | The complete general compiler independently building itself, arbitrary language/resource coverage, standalone operation without host preparation, typed-AST transport, pure VM, or post-stage ordinary oracle. |
| Semantic validation | Scoped guest name/ownership/type/effect/refinement decisions and exact independent typed AST and, where applicable, artifact parity. | General package/linker semantics self-hosted, all native/effect execution, arbitrary finite-domain ensures or independent arbitrary budget proof. Budget syntax or ordinary checker support does not establish guest proof. |
| Effectful code | Trusted existing service signatures and static effect rows can be checked without invoking services. | External effects in the independently compiled portable artifact path; declaration/metadata is not authorization to access a service. |
| Portable artifact gate | Pure supported source, bounded guest parsing, checked artifact before exclusive output, separate verified run. | Arbitrarily large source/nesting/graphs or unchecked artifact execution. Explicit refusals/fallbacks are part of the documented envelope. |
| Proof and replay | Optional scoped proofs, native/scalar subsets, historical trace consistency and bounded deterministic replay. | General program correctness, universal termination, trace authenticity, or an integrated general autonomous crash/repair engine. The separate bounded arithmetic repair prototype is not a shipped general repair engine. |
| Isolation and provenance | Loaded-source identities, checksums and Node-stage ordinary-compiler entry guards. Selected prior Node child-process API instrumentation saw zero calls. | Kernel syscall/OS process isolation; kernel tracing was unavailable. Host preparation and post-stage ordinary comparison occur in the same process. The interpreter is not an OS sandbox for untrusted code. |
| Platform | Exact previously exercised Linux and Windows x64 Node 24 configurations. | Mac acceptance (not established in preceding evidence), all OS architectures, native SDK/toolchain or hardware certification. Configured CI is not a completed run. |
| Stockroom | 1–32 SKUs, at most 128 chronological events per invocation, fail-closed bounded inventory reconciliation, explicit simulated Clock. | Persistent database, cross-batch duplicate guard, concurrent transactions, warehouse deployment, purchasing or a single 10,240-event invocation. The large test used 80 separate batches and an external orchestration harness. |
| Performance | Matched synthetic checker measurements and resident test fixture with exact semantic/recheck parity. | Universal speed advantage, equal proof assurance, memory/native/runtime superiority, or extrapolation beyond the measured source and workload. |

## Decisive negative evidence

On the exact historical pre-RC source tree
`01e043597a2028a6f5c619fb3b290fda4e7efeb9`, an isolated stronger
incumbent mutation changed a lowerer input annotation from
`fragments:[[[Int]]]=[]` to `[[[Bool]]]`. The ordinary checker accepted
the wrong annotation, the ordinary run was successful, and the canary
artifact and complete fixed-cohort stage artifacts remained byte-identical
to the same-instrumented-source control. Independent semantic checking
then withheld the wrong incumbent via a **typed-AST mismatch**. A separate
valid-shape guest type mutation was rejected inside the candidate stage.
These falsifiers establish why fixed-point byte equality alone is not
evidence for full semantic independence or full compiler self-hosting.

Compiler inputs, typed ASTs, service responses and replay traces can contain
private data. Keep actual records private, review traces before sharing,
and use synthetic fixtures for reproducibility. The source manifest
detects byte changes but does not establish the identity, intent or trust
of the publisher or authorize execution of arbitrary content.

Details: [semantic gate](V012-SEMANTIC-GATE.md),
[portable IR](V012-SELFHOST-PORTABLE-IR.md), [architecture](ARCHITECTURE.md),
[claims-to-evidence](CLAIMS-EVIDENCE.md).
