# Gatebreak: macOS sandbox validation gate

**Status: actual Apple ARM64 cross-build and exact rebuild verified.
Native macOS enforcement is not observed until the native-only canary
runner completes on an ARM64 Mac.** The experimental legacy startup adapter
is not a claim that every OS exposes uniform self-sandboxing.

The existing `portable-sandbox macos` release path remains untouched.
The new independent harness is intentionally stricter and has six positive
and negative controls in one exact native executable.

## 1. Reproducible cross-build

Use the trusted Zig 0.14.1 executable and existing LLVM/Z3 backend:

    export IRON_ZIG=/absolute/path/to/zig
    node src/apple-sandbox.js build examples/proof-binary.iron 5 NEW_DIR
    node src/apple-sandbox.js verify NEW_DIR/apple-sandbox.macos NEW_DIR/apple-sandbox.manifest.json examples/proof-binary.iron

The build emits a genuine ARM64 Mach-O executable (macOS 12.0 deployment
target), linked with the existing IRON-generated native kernel. The manifest
includes the source proof, WASM witness digest, native kernel-object digest,
runtime digest, pinned compiler identity and flags, exact Mach-O digest and
bounded load-command inspection. A repeated build must reproduce the exact
artifact and manifest. The code-signature load command is inspected but
not called a verified signature on Linux. The tested fixture expects 28
for the fixed input 5. No native macOS execution or sandbox policy result
can be inferred from the binary format, a static link, Z3's arithmetic
proof or cross-host verification alone.

## 2. Native-only diagnostic

On a native ARM64 Mac, transfer the exact verified executable, manifest and
isolated test runner. Run:

    python3 src/apple-sandbox-run.py NEW_DIR/apple-sandbox.macos NEW_DIR/apple-sandbox.manifest.json \
      --expected-binary-sha256 BINARY_PIN --expected-manifest-sha256 MANIFEST_PIN \
      > apple-native-receipt.json

Supply both SHA-256 pins from the independently verified original cross-build
source, not from an untrusted candidate on the receiving Mac. The pins block
replacement of both the native executable and its own metadata.

This requires only Python 3 and the standard macOS tools already present
on that host. It does not install anything, invoke a third-party sandbox
launcher, inspect personal files, enable system settings, contact external
hosts or send private data. It verifies the expected artifact, makes a
temporary private copy, and checks the copy with native `codesign --verify
--strict`. If signature verification fails, it refuses to execute. An
explicit optional `--adhoc-sign-copy` argument allows a **local ad-hoc
signature on only the temporary copy**; the receipt then binds the
resulting native binary digest separately and does not claim unchanged
cross artifact bytes.

The runner creates a new mode-0600 synthetic file containing a fresh
random 64-character token, and an ephemeral TCP listener bound only to
127.0.0.1. It runs the same local native binary twice:

| Probe | Unsandboxed positive control | Self-applied strict legacy Seatbelt |
|---|---|---|
| File read open | opens synthetic file and reads exact token | kernel must return EPERM/EACCES on open |
| File write open | opens synthetic file for writing, no write/modify | kernel must return EPERM/EACCES |
| Outbound loopback connect | one actual connection carrying exact token | socket/connect returns EPERM/EACCES; listener receives no second connection |
| Loopback bind | binds an ephemeral loopback port then closes | socket/bind returns EPERM/EACCES |
| Fork | fixture child exits 42 | fork returns EPERM/EACCES |
| Spawn | same binary's child fixture exits 42 | posix_spawn returns EPERM/EACCES |

The positive control never executes the IRON kernel. The enforce path loads
the legacy sandbox API, clears/checks inherited descriptors above stderr
with the process descriptor table, and applies the explicit
`(version 1) (deny default) (allow process-info* (target self))`
profile before any canary or kernel execution. The binary executes the
fixed-input kernel only after **every** explicit denial and independently
checks its return value. Output is released on its inherited stdout only.
This is a cooperative trusted bootstrap: OS/runtime initialization and
dynamic loader activity before policy installation are outside the payload
sandbox. No unknown plugin or arbitrary code is evaluated.

The driver requires native macOS ARM64, exact result schema, valid native
code signature, unchanged artifact and fixture bytes, successful full
positive control, six required denial errnos, no additional listener
connection, expected arithmetic result and temporary fixture cleanup. An
unavailable legacy API, already-sandboxed startup, any canary mismatch,
unrecognized failure reason, or timeout fails closed. On macOS versions
where legacy initialization is removed or restricted, the correct result
is withheld, not an unsandboxed fallback. Exit 125 means no accepted
enforcement result. The receipt is a local observation from a trusted
driver, not a remote attestation or proof of arbitrary guest containment.

## 3. Supported Apple deployment path and its limit

Apple's documented, **supported** production application sandbox is the
macOS App Sandbox capability with code-signing entitlements. The supplied
`src/apple-sandbox-entitlements.plist` is a minimal entitlement template
for a normal Xcode macOS application target. It enables App Sandbox
without a network client/server entitlement or arbitrary file exceptions.

Build a normal signed app target in Xcode with this capability enabled.
Use a dedicated app identifier and deliberately configure only the
permissions your application needs. Inspect the signed app entitlements
(read-only):

    /usr/bin/codesign -d --entitlements :- /path/to/YourApp.app
    /usr/bin/codesign --verify --strict /path/to/YourApp.app

App Sandbox restricts resources from application launch, including network
access absent the relevant entitlements. It does allow access to the app's
container and specified OS resources. It can also run helper executables
within the sandbox; Apple documents sandbox inheritance, rather than a
universal ban on creating subprocesses. Therefore the supported App
Sandbox entitlement alone cannot establish the exact same default-deny
file/process policy as IRON's Linux seccomp profile. A separate signed
app integration test with a dedicated temporary synthetic external
fixture and explicit child inheritance controls is still required.
The Gatebreak native diagnostic above is intentionally **legacy Seatbelt**,
not an App Sandbox entitlement test, and must not be confused with one.

The C `sandbox_init` API has long been deprecated and may not be available
on future systems; loading its symbols dynamically is an experimental
compatibility mechanism, not a supported new production API. We do not
promise future OS support or bypass platform security. If exact process
denial is essential and the legacy method is unavailable, do not execute
a native payload under a falsely equivalent App Sandbox claim. A distinct
supported containment strategy and its own native proof is needed.

Apple documentation:

- [Configuring the macOS App Sandbox](https://developer.apple.com/documentation/xcode/configuring-the-macos-app-sandbox)
- [Accessing files from the macOS App Sandbox](https://developer.apple.com/documentation/security/accessing-files-from-the-macos-app-sandbox)
- [Enabling App Sandbox and helper inheritance](https://developer.apple.com/library/archive/documentation/Miscellaneous/Reference/EntitlementKeyReference/Chapters/EnablingAppSandbox.html)

## 4. Evidence and scope

See `evidence/gatebreak/apple-sandbox/` for cross-build and exact rebuild
receipts, executable and manifest, regression log, and explicit Linux
native-host refusal. The control validator and dedicated loopback fixture
are independently tested on Linux, but these are not Mac sandbox tests.

    IRON_ZIG=/absolute/path/to/zig node --test --test-concurrency=1 test/apple-sandbox-gatebreak.test.js

No macOS VM, Docker, network service, or synthetic Apple result substitutes
for actual native execution on the ARM64 Mac test device or another appropriate ARM64 Mac.
