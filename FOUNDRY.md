# IRON 0.8 — Foundry

Foundry builds on the frozen IRON 0.7 Orbit release. It is a developer-usable
general-purpose milestone, **not** a claim of complete replacement for Python,
Rust, C++, Go, TypeScript, Swift or Kotlin.

## What works and what is still open

| Area | Implemented and independently exercised | Unfinished |
| --- | --- | --- |
| Memory / ownership | Explicit per-run graph heap; rooted graphs, adopted/detached children, cycle collection, versioned snapshot leases; 20,000 actual guest allocations across four bounded embedding executions; 5,001 nodes allocated and reclaimed in standalone CLI | Native typed records, general mutable references/static lifetime proofs, fully general async scheduler, resource-unlimited execution |
| C/C++ / Python | Expanded ABI scalar types and borrowed C-string calls, explicit grants, system library and installed Python callable interoperability with strict JSON positional/keyword arguments and results | Arbitrary templates/classes/pointers/ABI, complete Python object model and any PyPI package, proof of third-party library correctness |
| Self-hosting | IRON-written eligible arithmetic lexer/parser and complete WASM module byte generation in the ordinary backend; opt-in scalar type inference; previous transitive effect pass | Complete language parser, all types and target code generators, stage-0/1 bootstrap and self-hosted native compiler |
| Scripting | Expression eval, STDIN, positional arguments and explicit read-root/clock/random; same compiler, opt-in strict and release policy | Native executable without a runtime, general floats/objects, packages and shell workflows |
| Networking | Host-granted endpoint names and methods, verified HTTPS, WSS and genuine HTTP/3-only HTTPS GET over QUIC with fixed address and ALPN; WebSocket text messages, strict bounded JSON, SQLite named prepared statements, loopback JSON service | Production HTTP/3 server, long-lived WebSocket streams, full general database drivers and load/security audit |
| Reactive UI | Same typed IRON model and actions on host and browser, independent WASM numeric projection; transactional replacement/rollback, CSP and text rendering | Native mobile views, multi-client synchronization, production web framework, general WASM UI runtime |
| Developer experience | Project scaffold, portable offline launcher, separate Linux x64 single-file offline installer bundling verified official Node/runtime license, actual LSP-backed VS Code extension bundle, human hints and doctor, hash-manifest install | Native compiler as a single executable, self-contained Windows/macOS installers, signed distribution/editor marketplace |

## Start in under a minute

The source tree runs with Node. No npm install for the basic language,
local script runner, LSP or UI builder. Some optional hosts require a
newer Node (tested 24), Python packages, C toolchain and/or Z3.

```sh
node iron.js --version
node iron.js install /tmp/iron-foundry --verify
export PATH="/tmp/iron-foundry/bin:$PATH"
iron new /tmp/hello-foundry
cd /tmp/hello-foundry
iron run
iron eval 'sum([n*n for n in range(1,6)])'
iron doctor
```

For Linux x64 without preinstalled Node, use the separately delivered IRON-v0.8.0-Foundry-linux-x64.run with `sh FILE NEW_DIRECTORY`. It includes the official Node v24.24.0 runtime and license; the source ZIP still requires Node. See DX-FOUNDRY.md for tested prerequisites and integrity details.

On Windows run the provided `bin/iron.cmd` launcher. The installer copies
a trusted local release to a new destination; it does not place files in a
global directory, install Node, or alter PATH. Hash checking detects file
corruption, not publisher identity. To build the extension, use
`iron vscode -o iron.vsix` and install that local VSIX in VS Code.

## Deep dives

- `MEMORY-FOUNDRY.md`: graph arena, leases and resource policy
- `INTEROP-FOUNDRY.md`: ABI, trusted library grants, and Python bridging
- `SELFHOST-FOUNDRY.md`: IRON parser, WASM encoder, type diagnostic and limits
- `SCRIPT-FOUNDRY.md`: quick scripts and explicit capabilities
- `NETWORK-FOUNDRY.md`: endpoint profile and JSON/SQL/HTTP service
- `UI-FOUNDRY.md`: reactive UI, shared model, WASM, and rollback
- `DX-FOUNDRY.md`: install, onboarding, VS Code, and diagnostics

## Integrity and compatibility

The interpreted 0.3–0.7 trace formats remain readable, and the 206-byte
native trace wire format remains unchanged. The old v0.7 signed native
artifacts are preserved as historical evidence, not relabeled as v0.8.
Proof toolchain identities now bind the IRON lexer/parser and WebAssembly
encoder sources plus their host bridges. A verifier must reject an older
certificate if the compiler/tool identities differ; use the frozen v0.7
release to verify its exact physical RTX/Windows results. New v0.8
sandboxed binary issue/verify and fresh Orbit tests exercise the current
compiler, and a negative test confirms the historical binary is not
mistaken for the current toolchain.

All new dynamic heap/interop/network/UI conveniences are explicit runtime
capabilities or host adapters. They do not silently become eligible for the
restricted proof-carrying binary or no-files/no-network kernel sandbox
profiles. Trusted host components and external packages are not made
mathematically safe merely by declaring a capability.

The original 0.7 ZIP remains SHA-256
`9a0d9bdd66df5a05410c8ffb519550402b173106d66a05d1d15f1bd47b8136cd`.

Evidence for Foundry is under `evidence/foundry/`. Orbit and earlier
physical device evidence are retained as previous-release results.

## Release acceptance

- **287 distinct tests passed across acceptance runs:** retained 226
  tests and 61 Foundry tests. The first retained run had 225 passes and one
  fail-closed Z3 timeout in a receipt test. Its complete 8-test file was
  rerun alone, 8/8 passed, without changing the timeout or proof rules.
  All 61 new tests passed together. Zero skips on this Linux environment.
- 15,000 deterministic fuzz checks (5,000 positive values, 5,000 expected
  rejections, 5,000 incremental comparisons): zero unexpected results.
- Actual warm LSP round-trip median **4.96 ms**, p95 13.91 ms, 60 edits
  in a 301-function module. In-process incremental checks median 5.58 ms,
  p95 13.65 ms, 31 edits in a 650-function module with 649 cached type
  checks. No editor rendering in LSP benchmark; no link or codegen in
  incremental benchmark. These are local observations, not universal SLAs.
- The exact v0.7 physical RTX/SQLite artifact bundle independently
  re-verified with the frozen v0.7 tooling (23 signed artifacts); no new
  hardware run is inferred. New v0.8 retained native sandbox and Orbit
  regression tests were executed against the current toolchain.
- 20,000 real IRON guest allocations across four persistent-heap batches;
  a single CLI 5,001-node allocation/reclamation passed. A one-run
  20,000-node attempt hit its cumulative value budget and withheld
  output; this negative result is retained rather than increasing limits.
- Browser Chrome 151 verification of the exact bundled queue HTML,
  and real local HTTPS, WS/WSS, SQLite and strict HTTP/3/QUIC tests.
  Browser responsiveness isn't a native Apple/Android app test.
- VS Code package generated and archive integrity checked, editor adapter
  tested with actual IRON language server; not a physical VS Code GUI test.
- Linux standalone installer is built after source ZIP freeze, so final
  installer and smoke-test digests are delivered in a separate release
  receipt. The development snapshot previously passed in two
  no-preinstalled-Node tests (6.50 s, 7.11 s).

Logs: `evidence/foundry/retained-regressions.log`,
`receipt-sequential-rerun.log`, `new-regressions.log`, `fuzz.json`,
`lsp.json`, `benchmark.json` and the individual track receipts.
