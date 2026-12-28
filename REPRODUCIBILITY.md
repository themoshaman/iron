# Reproduce the v0.12.0-rc.1 source checks

Use the exact versioned source archive and compare its SHA-256 against the
release digest. Extract to a fresh directory. On Linux, from the extracted
root:

```sh
sha256sum -c SHA256SUMS
node iron.js --version
node iron.js run examples/hello.iron
node iron.js check examples/forge/progressive/checked.iron
npm run test:source
node --test --test-concurrency=1 test/release-portable-smoke.test.js
node --test --test-concurrency=1 test/portable-semantic-cohort.test.js test/selfhost-portable-ir.test.js
```

The intended Node version family is 24; historical results are from named
Linux and Windows x64 configurations, not every host. On Windows the
archive hash can be checked with PowerShell `Get-FileHash -Algorithm SHA256`
and the Node portable smoke test verifies manifest/install/packaging
behavior. CI's configuration of additional platforms is not proof that
those jobs ran.

## Bounded independent guest and application commands

Use a new output directory/path for every command that writes a file:

```sh
node iron.js portable-ir cohort -o portable-cohort
node iron.js portable-ir semantic-cohort
node iron.js portable-ir semantic-check examples/hello.iron
node iron.js pkg verify examples/stockroom
node iron.js run examples/stockroom/main.iron --locked --policy --simulate --input examples/stockroom/fixtures/valid.json --json
node --test test/stockroom.test.js
```

See README's pure `main.iron` example for semantic-compile/run commands.
The cohort source pins, profile, prior preparation and independent
post-stage exact comparisons are in [semantic gate](V012-SEMANTIC-GATE.md)
and [portable IR](V012-SELFHOST-PORTABLE-IR.md). A stage guard in Node
does not establish kernel isolation.

The external historical Stockroom stress harness and oracle are named in
[claims-to-evidence](CLAIMS-EVIDENCE.md). Run the same harness against the
candidate source in a new scratch directory. It deliberately invokes the
app separately 80 times and carries closing data externally. Match every
input/expected/actual output digest and late refusal control; do not treat
shared-host diagnostic timing as a throughput result.

## Optional proof/provenance

These are separate from the portable source test entrypoint. Supported
genuine Z3 runtimes must be installed independently where required. The
dual-solver identity test takes `IRON_TEST_Z3_PRIMARY` and
`IRON_TEST_Z3_SECONDARY` local library paths; both must exist when either
is configured. Run `node --test test/verify-temper.test.js`. Missing solver
or platform support must be reported, not counted as a pass. Consult
[VERIFY-TEMPER.md](VERIFY-TEMPER.md) and the exact acceptance receipt for
the actual optional suite and environment. Do not substitute the historic
complete TEMPER matrix for the RC source suite.

## Independent historical evidence

The exact earlier candidate tree and archive SHA, five evidence archive
digests, and precise limitations are in [claims-to-evidence](CLAIMS-EVIDENCE.md).
The independent incumbent type falsifier ZIP includes private isolated
mutation scripts and raw results; its reproduction command is
`bash reproduce.sh EXACT_SOURCE_ZIP NEW_OUTPUT_DIRECTORY`. Never mutate
the release tree or execute the receipt as an authority. Obtain the
authorized historical evidence separately; it is not asserted to be
bundled with this source. The audit includes fixture-specific resident
recheck verification and actual refusal controls, and
[BENCHMARKS.md](BENCHMARKS.md) describes the separate matched timing
reproduction. Only compare artifacts/receipts tied to matching exact source
and separately verified tool identities.

The final RC exact versioned source/test/digest/benchmark receipt is
pending this documentation's release-candidate gate; see
[SOURCE-ACCEPTANCE.md](SOURCE-ACCEPTANCE.md). Historical claims do not
establish final RC results.
