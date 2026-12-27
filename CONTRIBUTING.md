# Contributing to IRON

IRON is an early research compiler/runtime. Small, reproducible changes with negative cases and positive controls are welcome.

1. Use Node.js 24 and start from a clean checkout. The source test suite needs no npm dependencies.
2. Reproduce an issue using a minimal synthetic IRON program and record the expected and actual outcomes, command, version and platform.
3. Keep patches scoped. Add a deterministic test that fails on the original implementation and passes on the repair. Run `npm run test:source` before opening a pull request.
4. Do not edit hash-pinned bootstrap binaries, proofs, trace fixtures or package locks merely to make tests pass. For intentional fixture changes, explain provenance and regenerate affected artifacts with their documented tools.
5. Regenerate the current browser playground with `node tools/build.js` when a source example or embedded engine changes. Release maintainers regenerate the integrity manifest only after reviewing intended file changes. A matching hash is not a proof of correctness or publisher identity.

Optional integrations require the appropriate platform and documented external tools. Distinguish a skipped or untested check from a pass; never infer hardware validation from a simulator alone.

Use synthetic data; never include credentials, private logs, device identities or user inputs in bug reports. For security-sensitive issues, follow [SECURITY.md](SECURITY.md).

By submitting a contribution, you represent that you can contribute it under the project's Apache-2.0 license. Preserve third-party attribution and do not add dependencies or copied code without reviewing their licenses.
