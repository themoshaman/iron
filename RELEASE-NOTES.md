# IRON v0.12.0-rc.1 — research source release candidate

**Target version:** 0.12.0-rc.1
**Distribution:** original Apache-2.0 source only. No bundled native
redistributables or standalone Node installer.

This feature-frozen release candidate advances the compiler and portable
execution research without claiming a complete standalone compiler.
See [changes](CHANGELOG.md), [source acceptance](SOURCE-ACCEPTANCE.md)
and [claims-to-evidence](CLAIMS-EVIDENCE.md). Publication and exact release
acceptance are determined by the actual public tag, source digest and
matching final receipts; the earlier development tree is not this RC.

### In scope

- IRON-authored bounded frontend, semantic and static analysis passes,
  including independent opt-in semantic checks and pure portable artifact
  compilation. External service signatures and declared effects may be
  checked without running services.
- Fixed pinned component semantic cohort and companion import-free raw/scalar
  builds with deterministic artifacts and independent typed-AST parity.
- Resident per-export incremental invalidation, separately measured CLI
  checker workloads, and a real bounded synthetic application (Stockroom).
- Verified source-distribution workflows, local installation and a locally
  packaged editor extension.
- Local persistent cache correctness fixes: malformed or nonregular cache records are treated as misses; do not bypass authentication or proof validation. A directory occupying a record path is preserved rather than masking the ordinary source verdict. This is not a performance or general filesystem-hardening claim.

### Not claimed

Full general compiler self-hosting; arbitrary budget or contract proof;
an integrated general autonomous repair engine; package/linker semantics
implemented independently of the host; portable external-effect/native
execution; universal platform support, production safety, or a universal
performance lead over another language. Node-level stage guards and
instrumentation are not kernel syscall isolation. Mac acceptance was not
established in the preceding development evidence. The source release
contains research code and scoped project-produced evidence, not a complete
native/hardware acceptance package.

An important negative control found that a deliberately wrong incumbent
type could leave all fixed-stage artifacts identical; the independent
semantic typed-AST gate detected the discrepancy. Fixed byte equality alone
therefore cannot justify a full self-hosting claim.

Start with the [README](README.md), [known limitations](KNOWN_LIMITATIONS.md),
[upgrade guidance](MIGRATION.md), and [reproduction instructions](REPRODUCIBILITY.md).
Historical performance evidence, including Blood's measured warm-process
advantage, is in [BENCHMARKS.md](BENCHMARKS.md).

The preceding published preview notes are preserved below.

---

# IRON TEMPER — source preview release notes

**Tag:** v0.11.2-temper-preview  
**Compiler version:** 0.11.2  
**Distribution:** Apache-2.0 original source; no bundled native prebuilt executables or standalone Node installer.

This maintenance preview carries forward v0.11.1 and addresses independent audit findings:

- Tier 1 cache identity follows the loaded compiler, workspace checker, and directive adapter rather than newly installed files. Cache format v2 and its own default local authority separate AST and summary records from still-running v1 processes during in-place upgrades. Existing v1 cache records are not migrated; the first v2 check is cold.
- Exact integer and duplicate-key JSON handling is shared by ordinary, parallel, auto, and mock execution. Workspace manifests reject duplicate keys, and malformed UTF-8 source is rejected consistently.
- Scoped recordings retain the permission-ceiling context during replay. Alternate-timeline branching remains withheld for such recordings.
- Concurrent Tier 2 cache-directory creation accepts a competing creation only after normal owner/private-directory validation.

The versioned candidate passed 234/234 local source tests, with zero failures or skips, and the independent mixed-generation cache gate passed 8/8. The 221/221 result for v0.11.1 and 450-case historical complete acceptance matrix remain separate. Hosted GitHub Actions is a separate check. See [SOURCE-ACCEPTANCE.md](SOURCE-ACCEPTANCE.md) and [CHANGELOG.md](CHANGELOG.md).

Verify the release archive digest and run `sha256sum -c SHA256SUMS` from the extracted source root on Linux. The included manifest detects byte changes but does not authenticate a publisher. The offline playground and original scalar WASM bootstrap fixtures are included; historical source and native trace formats remain independently scoped.

This is experimental research software, not full-language self-hosting, arbitrary native compilation, universal replay authenticity, universal sandbox enforcement, or a production security certification. Full native and hardware validation requires additional private/optional fixtures and platform access.
