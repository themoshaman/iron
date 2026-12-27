# IRON · TEMPER

**A research programming language for explicit effects, checked arithmetic, and reproducible debugging.**

Source preview · Compiler version 0.11.2 · [Apache-2.0](LICENSE)

IRON combines a small typed language, lexical ownership and explicit effect contracts with optional verification, native lowering and deterministic replay. Ordinary scripts need only the interpreter; heavier guarantees are deliberately opt-in.

## Quickstart

From a clone of this repository or an extracted source release, open a terminal at the repository root. Install Node.js 24 (the tested runtime); no npm install or compiler toolchain is required for the quickstart.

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

Open [IRON-Lab-v0.11.2.html](IRON-Lab-v0.11.2.html) in a local browser to explore the offline playground, replay viewer and repair suggestions. It contains an interpreter and synthetic examples; it does not need network access.

## What is available

| Interface | Scope |
| --- | --- |
| Interpreter, checker, formatter, linter, LSP | [Language guide](LANGUAGE.md), [editor setup](editors/README.md) |
| Package locks and explicit effects | [Integrations](INTEGRATIONS.md), [architecture](ARCHITECTURE.md) |
| Checked scalar native/Wasm lowering | [Forge profiles](PROFILE-FORGE.md), [scalar subset](BOOTSTRAP-TEMPER.md) |
| Optional SMT verification | [Verification scope](VERIFY-TEMPER.md); requires a supported separately installed solver |
| Deterministic replay | Synthetic examples and [trace branch workflow](GOD-SENT.md) |
| Additional interop, GPU, UI, live swap and distributed experiments | [Foundry](FOUNDRY.md), [historical acceptance](TEMPER.md) |

## Evidence and limits

- The original frozen TEMPER archive passed **450/450** distinct tests. That is a historical complete-matrix result, not a result of CI on today's source distribution.
- The v0.11.2 source preview passed **234/234** local source tests, with zero skips/failures; the separate mixed-version cache gate passed 8/8. The v0.11.1 public preview passed 221/221, and the preceding ten-round source candidate passed 216/216. See [SOURCE-ACCEPTANCE.md](SOURCE-ACCEPTANCE.md). These test counts are not additive; hosted CI is separately reported.
- Tier 1 cache format v2 isolates results from pre-fix v1 processes across an in-place compiler upgrade. Existing v1 cache records are intentionally not migrated; the first v2 check is cold. Restart old editor/library processes to use the upgraded checker.
- The pinned scalar WebAssembly bootstrap has an import-free, byte-identical stage1/stage2/stage3 fixed point. Full IRON is **not** self-hosted; arbitrary language features are not claimed to compile natively.
- CPU/GPU selection, kernel sandboxing, live migration, receipts, physical hardware and cross-platform behavior are scoped experiments. The interpreter is not a security boundary for untrusted code. Do not treat a passing check or a signed receipt alone as proof of safe execution.
- Full historical native/hardware tests require toolchains, fixtures and platform access not included here. Use `npm run test:source` for the portable source subset. CI configuration does not mean a hosted run has already passed.

More: [limitations and trust boundaries](ARCHITECTURE.md), [prior verification](TEMPER.md), [changes](CHANGELOG.md).

## Contribute and license

[Contributing](CONTRIBUTING.md) · [Security reporting](SECURITY.md) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [License scope](LICENSE_SCOPE.md)

Original IRON project source is licensed under Apache-2.0. Optional third-party dependencies and system SDKs are acquired separately and retain their own terms. This source preview does not distribute the native prebuilt acceptance binaries or standalone Node installer.
