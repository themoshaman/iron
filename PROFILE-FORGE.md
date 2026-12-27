# IRON Forge: composable executable profiles

Existing commands remain valid. `--value` applies only to fixed-input native kernel executables (Windows/macOS/iOS/Android); Linux executables read argv. A native object remains an object; use
`--exe` for an executable. Profiles describe **what is emitted** and not a
promise that a host will execute it safely. No profile is selected based on an
ambient machine capability. Unsupported combinations are refused rather than
falling back to unguarded code.

| Profile | Supported output | Runtime additions |
|---|---|---|
| lean / bare (alias; default) | Existing kernel targets, including WASM, native object/shared, native executable | No proof, sandbox, GPU, network, receipt, heap or replay runtime in a standalone scalar kernel. Linux x64 executable uses a freestanding decimal-argv/write/exit runtime, with no libc or dynamic loader. |
| guarded | Linux x64 executable, bounded kernel or supported bounded integer fn | Real startup seccomp allowlist, finite-domain checks and external exact-rebuild manifest, **no Z3**. Bounded fn includes the native fault recorder (zero-division trap); kernel has no recorder because this kernel subset contains no trap-capable expression. |
| verified | WASM module; Windows/macOS/iOS fixed-input executable | Existing scoped Z3/WASM proof; WASM external certificate, native embedded metadata. Native metadata-only profile explicitly has no OS enforcement. |
| ascension | Linux/Windows/macOS bounded kernel executable | Existing proof plus OS startup sandbox profile. macOS requires explicit experimental opt-in and remains cross-build only. Windows uses trusted launcher with embedded restricted child. |

`--enable proof,sandbox` composes supported capabilities; choosing sandbox
alone on Linux selects compact guarded. Portable Windows/macOS sandbox
requires explicit proof feature or ascension. GPU/network/receipt/teleport/PGO/
hot-swap/Python/heap currently require their established separate commands;
they are not linked into a scalar kernel. Trying to enable these as executable
profile features is refused. Source's inferred transitive effects are taken
from the existing compiler and reported; unsupported effectful native
programs fail rather than losing an implementation dependency. These are
scoped native kernel builds, not an arbitrary-program dead-code eliminator.

The implicit existing bounded native **fn** executable remains compatible with
its legacy diagnostic runtime. Explicit lean/bare Linux x64 bounded fn uses
a trace-free freestanding runtime, with arithmetic zero traps returning exit70
and no serialized trace; `--enable trace` selects the old diagnostic runtime.
Explicit trace-free native fn cross-target builds remain unsupported rather
than silently including a recorder. Use guarded Linux for seccomp plus bounded
fn recorder.

## Examples

```sh
# Existing implicit build; Linux executable now freestanding for scalar kernel.
iron build examples/proof-binary.iron --target linux --exe -o score
./score 5

# Scope-limited sandbox with independently reproducible external manifest.
iron build examples/proof-binary.iron --target linux --exe --profile guarded \
  --profile-manifest score.guard.json -o score.guard
iron verify-profile score.guard score.guard.json --source examples/proof-binary.iron
./score.guard --self-test
./score.guard 5

# Existing 206-byte native trap wire, seccomp, no proof padding.
iron build examples/contracts/rate.iron --target linux --exe --profile guarded \
  --profile-manifest rate.guard.json -o rate.guard
./rate.guard 0 0 2> failure.irontrace

# WASM certificate is mandatory as an external output; the WASM itself is
# byte-identical to lean and contains no additional runtime imports.
iron build examples/proof-binary.iron --target wasm --profile verified \
  --profile-manifest score.proof.json -o score.wasm
iron verify-binary score.wasm score.proof.json --source examples/proof-binary.iron

# Full existing embedded proof + sandbox, not the compact guarded profile.
iron build examples/proof-binary.iron --target linux --exe --profile ascension \
  --profile-manifest score.asc.json -o score.asc
iron verify-native score.asc --source examples/proof-binary.iron
```

`@sandbox` on its own source header invokes compact guarded Linux and binds
original text, normalized compiler text, directive identity and both digests
in the exact-rebuild manifest. A weaker or unsupported explicit profile
is refused. Source-level `@replayable` is a separate recorded interpreter
workflow; native builds cannot silently drop it.

The compact guard reuses the existing policy and probe implementation byte
for byte at source level, removing only the reserved 256 KiB embedded
manifest declaration. The new format is separate; existing native-sandbox
and sandbox-trap verification formats are not changed. It additionally
validates static x64 ELF program headers, no writable executable segment,
no executable stack, no dynamic interpreter or dependency, source finite
domain, trusted policy source digest, generated runtime, relevant toolchain,
and complete byte-for-byte regeneration. The runtime fail-closed seccomp
installation is mandatory before any source calculation. The external
manifest is hash-bound reproducible build evidence, not a signed receipt,
proof of all native machine-code behavior, or OS attestation.

## Direct measurements

See `evidence/forge/runtime-profile-artifacts/matrix.json` for exact emitted
artifact sizes, gzip-9, Brotli-9, external manifest bytes, hashes, and scoped
native Linux/WASM executions. Compression measures transport size only; no
compressed executable is claimed to run directly. Windows and Apple rows
are cross-build measurements; portable startup restrictions are only
runtime-observed where prior Gatebreak evidence explicitly established
the same exact PE. The new artifact builder itself always reports
`runtimeObserved:false`; a separate real execution is required.

On the representative score kernel, Linux lean was ~8.8 KiB, compact guarded
~9.1 KiB (272-byte overhead), full ascension ~272 KiB. Compact guarded bounded
fn was ~9.1 KiB and emitted the exact existing 206-byte trace, with real
negative seccomp probes. This result is for these supported scalar fixtures,
not a promise that arbitrary production applications fit in 10 KiB.

Final bounded-fn fixtures: bare 8,736 bytes (gzip 709, Brotli 656), guarded 9,072 bytes (gzip 1,386, Brotli 1,332); both return 350 for arguments 7 2 and trap exit70 for 0 0. Bare trap has zero stderr bytes; guarded trap emits the exact 206 bytes. Neither path loaded the proof module in the direct evidence process.
