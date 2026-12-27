# TEMPER first public-source preview — acceptance (2026-12-27)

**221/221 source tests passed, zero failures, zero skips**, Node v24.24.0 on Linux x86-64. Command: `npm run test:source`; Node reported 60.20 seconds. See SOURCE-SMOKE.log for the captured run.

This combines the preceding 216-test source candidate with five focused checks for symlink installation, package-local runtime/verification diagnostics, trace-coordinate preservation, and verified installation of repository metadata. The earlier 216-test suite was independently rerun during the repair. The source preview also sanitizes documentation and fixtures, and omits obsolete browser snapshots and three historical device-specific tests whose physical artifacts are not being redistributed.

The core interpreter and scalar-WASM bootstrap source and stage identities remain unchanged. Earlier frozen TEMPER acceptance (450/450) and the earlier 216/216 source result remain distinct historical records, neither additive nor newly executed as a full matrix. Native hardware, physical attestation, and full-language self-hosting are not certified by the source tests.

The included manifest and checksums describe this source preview, not the retained complete internal bundle. A GitHub-hosted run is a separate result.
