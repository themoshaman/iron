# Gatebreak Windows sandbox closure

## Observed on the Windows test device

The single-distribution Windows PE now runs without an external launcher. The
trusted supervisor extracts its exact freestanding worker to a private temporary
folder, byte-verifies and locks the file, and launches it suspended using a fresh
AppContainer SID with **zero capabilities**. Both supervisor and worker verify a
kernel Job Object with active-process limit one, kill-on-close and neither
BREAKAWAY_OK nor SILENT_BREAKAWAY_OK. The worker independently verifies its own
AppContainer token, empty capabilities, job limits and dynamic-code prohibition.

Before calculating it must prove a synthetic owner-only file is inaccessible,
and that ordinary and explicit breakaway child creation are denied. The network
canary requires either exact WSAEACCES or a bounded, unsuccessful two-second
TCP loopback attempt. The parent independently confirms the live listener can
accept connections before and after the worker, no worker connection reached the
listener, and the fresh AppContainer SID is absent from the configured loopback
exemption list both before and after. The exemption query is Microsoft's read-only
[NetworkIsolationGetAppContainerConfig API](https://learn.microsoft.com/en-us/windows/win32/api/networkisolation/nf-networkisolation-networkisolationgetappcontainerconfig); no exemption or OS policy is modified.
A timeout is reported accurately as `timeout-no-connection`, not universal
network denial. A successful connection, unknown error, provider initialization
failure, missing exemption evidence, or failed canary refuses output.

Three actual runs on the Windows test device returned IRON result 28 for fixed input 5 and
supervisor exit 0, cleanup true, and the full scoped receipt. The last two took
2,078 and 2,109 ms. Extracting the embedded worker by exact SHA and launching it
outside its sandbox returned 0xFFFFFFFF with no output; its test copy was
removed. Direct supervisor worker-mode invocation returned 125. Full artifact
SHA-256: `42d7042b1f7d08bf8495aaaf3d103fbba31306fe646a375baa2f6744b1ef4a73`.
Embedded worker SHA-256: `08347706a8af48c36e8902800e4e65f9f9105322384f8ff2a15e2de4e4cc1a64`.
The original and post-run artifact hash matched.

## What changed and why

The exact prior v0.7 diagnostic PE and launcher were copied into a new diagnostic
folder and rerun. The baseline, dynamic-code mitigation alone, restrictive job
alone, and system-temp-path baseline succeeded at exit 28. The child-process
creation mitigation alone and all three together failed with 0xC0000142
(DLL initialization failed), the same old loader failure. The redundant,
incompatible startup attribute was replaced by the already-required verified
non-breakaway Job Object; both actual process creation probes remain mandatory.
No other restriction was removed. The first revised worker reached the network
probe, and the next precise diagnostic confirmed nonblocking connection
select timed out. The completed version distinguishes that specific bounded
blocked attempt from explicit WSAEACCES and adds live controls and read-only
loopback-exemption checks. Earlier fail-closed attempts remain in evidence.

The emitted artifact and the test harness target a trusted, fixed-input, pure
IRON kernel whose nonnegative result fits 30 bits for the result-status tag.
The trusted supervisor itself is not confined; it creates new temporary
sandbox resources only. This is not arbitrary FFI confinement, a formal
machine-code equivalence proof, a claim that every network endpoint is blocked,
or hardware-backed attestation. AppContainer retains documented access to
already authorized OS resources. macOS remains a genuine cross-build with
no observed native Seatbelt execution, and the prior Linux seccomp profile is
unchanged. Historical Ascension refusals in SANDBOX-ASCENSION.md refer to v0.9.

## Evidence and reproduction

See `evidence/gatebreak/windows-sandbox-differential/` for the exact passed
Windows PE, proof manifest, byte regeneration result, original v0.7 differential
matrix and script, intermediate refusals, repeated physical receipt and direct
worker negative test. The matrix script expects a copied prior v0.7 launcher
and its exact diagnostic PE alongside it (both preserved under historic Orbit
evidence), and does not alter the old originals. The repeated-run script is a
local verification harness, not needed to launch the supervisor. Use trusted
Zig 0.14.1 and genuine LLD from `IRON_LLD_DIR` for deterministic build/verify;
see historical SANDBOX-ASCENSION.md for toolchain provenance and CLI commands.
