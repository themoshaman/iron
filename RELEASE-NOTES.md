# IRON TEMPER — source preview release notes

**Tag:** v0.11.1-temper-preview  
**Compiler version:** 0.11.1  
**Distribution:** Apache-2.0 original source; no bundled native prebuilt executables or standalone Node installer.

This preview includes the ten-round source QA repairs plus package runtime diagnostic localization and portable launcher repairs, source test suite, offline browser playground, language and integration guides, pinned original scalar WASM bootstrap fixtures, and synthetic replay artifacts.

See [CHANGELOG.md](CHANGELOG.md) for changes and [README.md](README.md) for commands. Verify the archive's release SHA-256 and run `sha256sum -c SHA256SUMS` from the extracted source root on Linux. The included manifest detects byte changes but does not authenticate a publisher. The final source run passed 221/221 tests with zero skips or failures. This result is separate from the preserved 450-case historical complete acceptance matrix. Full native and hardware validation requires additional private/optional fixtures and platform access.

This is an experimental research release, not full-language self-hosting, arbitrary native compilation or a production security certification.
