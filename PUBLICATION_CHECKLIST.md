# Publication gate

This source candidate is staged, not automatically published.

## Completed
- User selected Apache-2.0 for original source.
- Standard license text included at root; project NOTICE and license-scope clarification included.
- Local Node and editor package metadata declares Apache-2.0, private npm setting retained.
- The immutable acceptance archive SHA remains unchanged.
- System/include stubs reviewed as small IRON-specific declarations; local examples named vendor are IRON fixtures.
- Original source and selected synthetic traces, import-free bootstrap WASM stages, and summary evidence are carried into this candidate. Prebuilt executables, native shared objects, static-linked libraries and historical hardware/device evidence are excluded.

## Before publicly distributing the full acceptance bundle
- Review ownership/provenance if any externally sourced contribution is discovered, including third-party copied material; preserve all original notices.
- Audit each prebuilt native artifact's actual linked components and exact versions, license texts, any required corresponding source or relinkable objects, redistributable SDK terms, and restrictions. Do not simply relabel the binary.
- Review the Node standalone installer separately: package license and combined upstream notices, exact official runtime digest/version, and distribution obligations. Verify any future installer contains the IRON LICENSE and NOTICE as well as Node's upstream LICENSE. The source candidate now includes notice retention in the local installer and generated VSIX; inspect and revalidate the exact public artifact before publishing any packaged extension.
- Inspect raw historical physical-device evidence and logs for unrelated names, local paths, device identifiers, public-key/attestation records and private account metadata. Do not expose raw sensitive evidence or private keys; use synthetic fixtures or appropriately scoped public summaries.
- Avoid changing original frozen compiler/runtime source (hash-pinned proofs and bootstrap must remain independently reproducible).
- Final owner approval to expose the repository and source to the public. No release may silently imply completed full-language bootstrap, native Apple runtime enforcement, or physical PCR-quote validation.

The 450/450 count is the verified complete internal final-source acceptance run, not a claim that every test runs without the held fixtures and optional external dependencies. The source-only preview ships the full test code but a documented runnable core subset. See the source acceptance note for its own actual result.
