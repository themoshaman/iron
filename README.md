# IRON · TEMPER

**A research programming language for explicit effects, checked arithmetic, and reproducible debugging.**

Research source release candidate · Compiler version 0.12.0-rc.1 · [Apache-2.0](LICENSE)

IRON combines a small typed language, lexical ownership and explicit effect contracts with optional verification, restricted native lowering and deterministic replay. Ordinary scripts need only the interpreter; heavier guarantees are deliberately opt-in.

**Scope of this RC:** bounded IRON-authored compiler passes, independently checked portable semantic/lowering paths, an incremental workspace checker and a synthetic inventory application. The complete general compiler is **not self-hosted**. An ordinary compiler prepares trusted guest artifacts and separately checks results afterward. The Node-stage guard is not kernel process isolation. The interpreter is not a security sandbox for untrusted programs. See [known limitations](KNOWN_LIMITATIONS.md) before relying on any guarantee.

## Quickstart

From a clone of this repository or an extracted source release, open a terminal at the repository root. Install Node.js 24 (the tested runtime family); no npm install or compiler toolchain is required for the Node-only quickstart. Use an independent source archive and check its release digest first; see [installation](SOURCE-INSTALL.md). The pre-RC evidence used specific Linux and Windows x64 configurations, not all platforms.

```sh
node iron.js --version
node iron.js run examples/hello.iron
node iron.js check examples/forge/progressive/checked.iron
npm run test:source
```

The hello program prints `Hello, world!` and the squares from 1 through 5. Try your own `main.iron`:

```iron
fn percentage(done: Int, total: Int) -> Int {
  if total == 0 { 0 } else { done * 100 / total }
}
emit percentage(3, 5)
```

```sh
node iron.js run main.iron
# 60
```

To check the bounded independent semantic path without running the program, and optionally produce a separately verified portable artifact:

```sh
node iron.js portable-ir semantic-check main.iron
node iron.js portable-ir semantic-compile main.iron -o main-portable.json
node iron.js portable-ir run main-portable.json
```

The compile path does **not** execute the source. It writes only a new destination after independent typed-AST and artifact equality. The portable run command separately revalidates its artifact. Unsupported input is withheld rather than silently compiled by a host-only fallback. Direct host services are outside portable artifact execution; the source-only semantic check does not authorize such services.

For a human-readable example of finite verification and exact bounds, see [LANGUAGE.md](LANGUAGE.md) and [CONTRACTS.md](CONTRACTS.md). For static checking, the language computes transitive effect requirements; for example:

```iron
use Clock.now as tick
pub fn timestamp() -> Int needs { Clock } { tick() }
emit timestamp()
```

A declaration of an effect describes the requirement; it does not itself grant host access. The interpreter denies missing handlers by default. This is a programming-language property, not a universal operating-system security boundary.

## Debug a reproducible failure

All input below is synthetic. The recorded failure is a fixed arithmetic trap and intentionally returns an error; replay confirms the original failure rather than masking it.

```sh
node iron.js replay evidence/native/failure.irontrace --json
```

The source fixture is exactly 206 bytes. Recorded traces can contain program source, inputs and service responses; review before sharing. Reproducing a trace establishes consistency, not attestation or authorship.

Open [IRON-Lab-v0.12.0-rc.1.html](IRON-Lab-v0.12.0-rc.1.html) in a local browser to explore the offline playground, replay viewer and repair suggestions. It contains an interpreter and synthetic examples; it does not need network access.

## What is available

| Interface | Scope |
| --- | --- |
| Interpreter, checker, formatter, linter, LSP | [Language guide](LANGUAGE.md), [editor setup](editors/README.md) |
| Package locks and explicit effects | [Integrations](INTEGRATIONS.md), [architecture](ARCHITECTURE.md) |
| Independent guest semantic and portable compiler gates | [Semantic gate](V012-SEMANTIC-GATE.md), [portable IR](V012-SELFHOST-PORTABLE-IR.md) |
| Inventory reconciliation in IRON | [Stockroom](examples/stockroom/README.md) |
| Checked scalar native/Wasm lowering | [Forge profiles](PROFILE-FORGE.md), [scalar subset](BOOTSTRAP-TEMPER.md) |
| Optional SMT verification | [Verification scope](VERIFY-TEMPER.md); requires a supported separately installed solver |
| Deterministic replay | Synthetic examples and [trace branch workflow](GOD-SENT.md) |
| Additional interop, GPU, UI, live swap and distributed experiments | [Foundry](FOUNDRY.md), [historical acceptance](TEMPER.md) |

## Evidence and limits

- The exact earlier pre-RC candidate passed 369/369 Linux source tests and 39/39 optional proof/provenance tests, with 487 source hashes verified. These numbers describe that source tree only. [Source acceptance](SOURCE-ACCEPTANCE.md) records the RC gate separately; do not substitute historical results for fresh RC evidence.
- The bounded scalar fixed point and fixed six-component portable semantic cohort are reproducibility results, not proof of a standalone full compiler. A deliberate incorrect incumbent type was accepted while fixed artifacts still matched; the independent typed-AST semantic comparison withheld it. See [reproducibility](REPRODUCIBILITY.md) and [claims-to-evidence matrix](CLAIMS-EVIDENCE.md).
- The incremental checker distinguishes resident per-export rechecks from fresh-process latency. Historical matched Blood data showed IRON winning the measured fresh project-cache case and Blood winning the warm unchanged CLI case. See [benchmark methods and limitations](BENCHMARKS.md); neither is a universal ordering.
- Stockroom is a working bounded synthetic inventory reconciliation tool, with host input/clock plumbing and an independent oracle. It handles at most 32 SKUs and 128 events per invocation. Its 10,240-movement stress evidence used 80 separate batches with external opening-balance orchestration, not one invocation or persistent warehouse storage.
- Mac acceptance, general proof/repair, native/effectful portable execution, package-linker self-hosting, and operating-system isolation are not established. CI configuration is not a completed hosted run.

For upgrading, use a fresh source extraction and restart old editor/compiler processes. See [migration](MIGRATION.md), [release notes](RELEASE-NOTES.md), [known limitations](KNOWN_LIMITATIONS.md), [source installation](SOURCE-INSTALL.md) and [changes](CHANGELOG.md).

## Contribute and license

[Contributing](CONTRIBUTING.md) · [Security reporting](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [License scope](LICENSE_SCOPE.md)

Original IRON project source is licensed under Apache-2.0. Optional third-party dependencies and system SDKs are acquired separately and retain their own terms. This source release candidate does not distribute the native prebuilt acceptance binaries or standalone Node installer.
