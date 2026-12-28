# Moving from v0.11.2 to v0.12.0-rc.1

The RC is a separate versioned source candidate, not an in-place upgrade
promise. Exact RC migration/compatibility results are recorded only after
the verified release gate. Earlier development tests are not a blanket
migration guarantee.

1. Keep your existing v0.11.2 release, source, lock files, configuration,
   recordings and caches unchanged. Extract the checked RC archive into a
   new directory. Compare its SHA-256 against the release digest.
2. From the RC repository root, use the tested Node.js 24 runtime family.
   Run `node iron.js --version` and confirm it reports **0.12.0-rc.1**.
   Run `node iron.js run examples/hello.iron` and
   `node iron.js check examples/forge/progressive/checked.iron`.
3. If using the local installer, supply a **new** prefix:
   `node iron.js install ../iron-rc-local --verify`. Keep your previous
   launcher/PATH selection available until your own checks succeed.
4. Restart old compiler/editor/Node processes before opening the new
   version. Cache identities include loaded compiler/workspace identities;
   don't reuse or overwrite old caches as a migration strategy. The earlier
   v1→v2 Tier 1 cache redesign did not migrate v1 records. Start with a
   distinct fresh cache and allow the first check to be cold.
5. Run the checks on a copy of your project. Use the source checker to
   identify diagnostics and verify existing locked package data; do not
   blindly regenerate locks or rewrite source. Only adopt a new lock after
   reviewing it against the intended package sources and capabilities.
6. Keep existing recordings untouched. Test replay on copies with the
   matching version/format; replay proves consistency, not authentication.
   Historical source/native wire compatibility is scoped to the retained
   fixtures and verified release tests, not arbitrary historical artifacts.
7. Rebuild any previously generated portable/native artifacts with the
   new compiler in a separate destination. Compiler identity is part of
   their verification/provenance; do not assume an old artifact or proof is
   interchangeable with an RC artifact. Optional external solver/runtime
   configuration is separate from the source archive.
8. Roll back by choosing the original untouched source/install prefix and
   corresponding cache. No automatic data/cache conversion is requested.

The RC's new explicit `portable-ir semantic-check` and
`portable-ir semantic-compile` commands are opt-in verification gates, not
a general migration of all compiler paths. Unsupported features or resources
may be refused; the ordinary interpreter/checker is still separate.

See [source acceptance](SOURCE-ACCEPTANCE.md) for the final RC compatibility
receipt and [known limitations](KNOWN_LIMITATIONS.md).
