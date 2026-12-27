# Ascension portable self-enforcing sandbox profiles

Linux keeps the existing seccomp-native startup path. The new Windows profile is
one native PE containing both a trusted unrestricted startup supervisor and the
embedded freestanding AppContainer worker. This experimental profile is **withheld for deployment**: all three physical the Windows test device runs refused, as detailed below. It is deliberately not a claim that a Windows
primary token can become an AppContainer in place. No external launcher is
required: the PE itself creates a narrowly scoped, temporary sandbox profile,
writes and byte-verifies its embedded immutable worker image in a fresh private worker directory, grants that
AppContainer read/execute on the copy, and creates the worker suspended with
zero AppContainer capabilities and a dynamic-code-prohibition mitigation.
It verifies the exact AppContainer SID and token capability count, assigns
a one-active-process, kill-on-close Job Object and child-process restriction, and refuses to resume unless
all setup steps succeed. The worker independently checks its token, job and
dynamic-code and child-process mitigations before executing the pure compiled IRON kernel.

Three mandatory negative runtime canaries precede the arithmetic: an
explicitly owner-only synthetic file outside the copy directory must be denied;
an actual parent-owned loopback TCP listener must be inaccessible to the
worker; and an attempted suspended child creation must be denied. If a
probe fails, no successful receipt is emitted. The canary file contains no
user data. Startup creates and deletes only a fresh AppContainer profile and
isolated test artifacts, not global Windows settings. The supervisor itself is
trusted and not confined, the kernel is fixed-input and pure, and a compromised
supervisor/OS is outside this trust boundary. AppContainer may read OS resources
already authorized to application packages. This is stronger than external
launcher dependency but not exact uniform Linux syscall-level equivalence.

The ARM64 macOS adapter calls the deprecated Seatbelt `sandbox_init` from
its own native startup, dynamically resolving Apple's legacy library. It uses
default deny and self process info only. A synthetic file initially readable,
a real loopback listener supplied by a native test harness, and fork must then
be denied before the kernel is called. Unavailable policy/API and any failure
return 125. This is a cross-build-only experimental profile; no native Apple
execution has been observed, so it is not certified as enforcing on macOS.
Modern supported Apple entitlements/App Sandbox would require a separate
native signing/deployment design.

## Build and verification

Obtain official Zig 0.14.1 from the vendor; this round used the Linux x86_64
archive `zig-x86_64-linux-0.14.1.tar.xz` with published archive SHA-256
`24aeeec8af16c381934a6cd7d95c807a8cb2cf7df9fa40d359aa884195c4716c`.
Set `IRON_ZIG` to the trusted absolute binary path, `IRON_LLD_DIR` to the genuine LLVM LLD directory (or use lld-link from PATH), and retain existing LLVM/Z3
requirements. Zig is not bundled.

```sh
iron portable-sandbox build examples/proof-binary.iron windows 5 new-win
iron portable-sandbox verify new-win/sandbox.exe new-win/sandbox.manifest.json examples/proof-binary.iron
iron portable-sandbox build examples/proof-binary.iron macos 5 new-mac
```

The compiler binds source, pure arithmetic proof, selected fixed input, expected
value, compiled object, runtime source, compiler identity and binary SHA-256.
Verification requires exact local byte regeneration; no signature, remote
attestation or machine-code equivalence is inferred. For a controlled Windows diagnostic run
`sandbox.exe` directly; it emits only a successful JSON result after verified
setup, canaries and cleanup. The profile is intentionally not arbitrary FFI,
network-enabled guest code, or an unrestricted app execution facility.

## Physical Windows outcome

Three controlled the Windows test device tests were performed. The first timed out after the suspended token and job checks; the second and third reached worker termination with Windows loader status 0xC0000142 (DLL initialization failure). All returned supervisor exit 125 and reported successful cleanup. Direct worker-mode entry outside the restricted path was refused. No successful arithmetic receipt was emitted. The third attempt used the freestanding, kernel32-import-only embedded worker, still subject to the same AppContainer/child-process/job/dynamic-code restrictions. The final deterministic revision uses genuine lld-link with explicit kernel32 import declarations, /nodefaultlib and /timestamp:0; Windows and macOS exact rebuild tests both pass; a successful native execution remains unestablished. See evidence/ascension/portable-sandbox-windows-development.json for exact artifact hashes and results. Prior v0.7 external launcher remains separately verified. Do not claim uniform self-enforcement or deploy this candidate as a proven Windows sandbox.
