# IRON 0.9 · Ascension

Ascension advances five research/engineering tracks on top of the frozen
IRON 0.8 Foundry toolchain. The release keeps the exact old source ZIP
and its signed historical evidence intact. New native proofs use the
current toolchain identity. The restricted scalar proof profile does
not silently extend to arbitrary stateful or foreign code.

## Release goals and acceptance boundaries

1. **Bootstrap.** A compiler must actually consume its own source and
   produce the next executable compiler. The stage-1/stage-2 artifact
   bytes must match; the host loader may instantiate the result but
   cannot perform hidden compilation during that fixed-point step.
   A fixed point for a language subset is not full general IRON
   self-hosting.
2. **Profile-guided native hot-swap.** A measured hot path should drive
   candidate compilation while workload processing continues. Candidate
   equivalence and a speed gate precede safe-point publication; state,
   source identity and rollback are checked. A faster candidate is not
   guaranteed on arbitrary workloads.
3. **Hardware-backed receipt evidence.** A quote must bind the verifier
   challenge, output and artifact identity, and its signature, PCR
   selection/digest and trusted AK must be verified. A TPM quote is
   evidence about a signing key and the selected platform measurements:
   it does not by itself measure every application process or prove
   that a particular machine code path ran. A verifier may need an
   independently enrolled hardware trust anchor and measured execution
   architecture beyond this release.
4. **Live continuation transfer.** Preserve the actual next instruction,
   locals, operand stack and call state within a documented execution
   profile. Authenticated transport, source identity and a single-use
   destination claim prevent unauthorized or accidental duplicate
   resumes. Do not replay past work and label it a continuation. The
   original compact 206-byte trap record is a distinct wire format,
   not a general continuation-size guarantee.
5. **Self-enforcing sandbox.** A real OS policy must be installed and
   verified before untrusted computation, with fail-closed behavior.
   OS capabilities differ; Windows startup code cannot retroactively
   make an already-running unrestricted process an AppContainer.
   A self-launching restricted child can establish a boundary before
   workload execution. Apple cross-compilation is not native runtime
   evidence. No system-wide protections are altered.

## Release compatibility

The interpreted 0.3 through 0.8 trace versions are accepted for replay.
The native trace wire format remains IRON-NATIVE/1 version 0.4.0, with
the same 206-byte reference failure. Proof certificates continue to bind
the exact toolchain; previous v0.7 and v0.8 claims must be re-verified with
their frozen releases rather than rebranded as v0.9 hardware evidence.

The previous v0.8 source archive SHA-256 is
`a25af48a819d7b9967ed36052abced39f53ff5e265e32519c07fbf9fa78d20ef`.
See FOUNDRY.md, ORBIT.md and the previous release evidence for preexisting
features and their platform limitations. New track evidence will live
under `evidence/ascension/`.

## Implemented interfaces

| Track | Command | Boundary |
| --- | --- | --- |
| Bootstrap fixed point | `iron bootstrap build -o NEW_DIR`; `iron bootstrap compile SOURCE -o NEW.wasm --compiler STAGE2.wasm --sha256 PIN` | Import-free WASM compiler for distinct i32 Bootstrap profile, not whole normal language |
| Autonomous PGO | `iron pgo-live examples/pgo-ascension/score.iron` (newline JSON workload commands) | Pure finite scalar hot-value native candidate; no arbitrary live stack rewriting or GPU claim |
| TPM receipt | `iron tpm-receipt verify RECEIPT.json EXPECTED.json KEY_SHA256 [LEDGER]`; quote verifier | Real provider-backed signature evidence; independently pinned RSA identity; raw PCR quote currently refused on the Windows test device |
| QUIC continuation | `iron teleport keygen/request/pause/serve/receive/resume ...` | Effect-free scalar continuation VM, signed frame and single-use receiver nonce; no native CPU stack migration |
| Portable sandbox | `iron portable-sandbox build SOURCE windows|macos FIXED_INT NEW_DIR`; `verify ...` | Self-contained Windows supervisor and embedded restricted worker; actual runtime successful containment is withheld pending Windows loader fix; Apple startup adapter cross-build only |

Read the individual `*-ASCENSION.md` guides for the exact invocations,
dependency and trust requirements, and the evidence. New commands remain
opt-in; ordinary Foundry scripts and certified bounded native profiles
are preserved.

## Bootstrap evidence

The validated final restricted compiler source is 13,043 bytes
(SHA-256 `e035740901f3acf0f284ba9ba8ad0309e4913250e5a48f8984c2b863f88706a0`).
Stage 0 seed and three successive real self-compilations are all identical
11,190-byte WASM modules, each SHA-256
`6aff9bdae58bc32f38a56a0ebbc8c5ff559bd52e1c7cece245af388d5d8608d7`.
Stage-2 pinned compilation also works with host seed source and compiler
physically absent. Changed compiler source changes the produced program,
and 32 generated application programs and recursive cases matched the
independent oracle. This establishes a fixed point for the Bootstrap
profile, not full normal-language self-hosting.

## PGO evidence

The native C state engine consumed 512 training values: 508 were input
7. It triggered background GCC compilation, continued baseline calls,
then published a verified new machine-code library at call 513 in the
same process. Full 1,000-point domain comparisons and four outside-domain
controls all matched before publication. A five-round interleaved native
measurement gave **4.989×** median profile-local kernel throughput
excluding compilation/control-plane overhead; this is not a general
speedup or end-to-end latency guarantee. Exact native state was preserved
at swap and rollback, and the demonstration processed 516 successful
calls. Other profiles may be withheld for equivalence or speed.

## Live continuation evidence

The signed 1,067-byte continuation crossed a real TLS-verified,
HTTP/3-only local UDP/QUIC connection between different producer and
receiver processes. At pause it held four active function frames and two
operands. The producer executed 28 instructions; the receiver began at
`weight`, PC 2 (binary arithmetic), executed only the remaining 163
instructions and returned 232, identical to both independent IRON
execution and the 191-instruction uninterrupted VM run. Repeated resume
was refused. This is genuine continuation transfer on two processes on
one host, not proof of cross-device migration or portable native stacks.
The original 206-byte trap trace remains unchanged.

## Hardware-backed receipt evidence

The actual the Windows test device Windows run executed the frozen v0.8 certified,
no-import WASM kernel for input 5, producing 28. A fresh RSA-2048 key from
Microsoft Platform Crypto Provider was observed locally to have hardware
implementation, TPM version 2.0, export policy zero, no stored key name
and explicitly released handles. Its public key SHA-256 was pinned by
the trusted observation before the result. Current v0.9 cloud verification
authenticates the challenge, artifact/proof hashes and output without
rerunning the job, and refuses same-ledger nonce replay.

TPM2 GetCapability confirmed family 2.0. Windows denied transient primary
creation, PCR read, TPM2_Quote and identity-key finalization with status
0x80280400. No policy change or bypass was attempted. The signed receipt
does not prove remote measured boot, genuine silicon by signature alone,
or exact runtime execution independently of the trusted host. A separate
TPMS_ATTEST/quote verifier is available for a genuinely enrolled quote,
but this physical run has **no** PCR quote. See TPM-ASCENSION.md and the
public-only evidence.

A separate real Chrome 151 test additionally delivered a signed 894-byte
one-frame, straight-line arithmetic continuation to a local browser
embedding. Chrome WebCrypto authenticated the frame, checked the pinned
source/bytecode and independently generated the exact 246-byte WASM
suffix. The producer had already executed 6 instructions with two live
operands, and the browser executed only the next 7 and produced 427.
Tampered signature, wrong source and repeated resume on that instance
were rejected. The final browser bridge used actual strict HTTP/3 at its trusted embedding host, which claimed the nonce then handed the exact frame bytes to Chrome. This is not direct browser QUIC, cross-physical-machine transfer, an Internet-wide exactly-once protocol or a general native stack transfer.

The current v0.9 proof was then freshly issued and independently
verified in the cloud (proof SHA-256
`64a49aace636da531d874f01e67d6718a274735c75e0973fe4e4654fe6fcd9c0`;
mathematically unchanged WASM binary SHA-256
`6346d424f68265b09c180c3e127ac7fb325e71c089520ca881b0c6c3ca6b3f48`).
A second real the Windows test device hardware-provider calculation/signature
returned 28 using a **new** ephemeral PCP key and fresh challenge.
The v0.9 cloud CLI independently verified the signature, exact artifact
and proof hashes and nonce, consumed its test ledger and refused a
repeat. This real v0.9 device canary remains hardware-backed signing,
not a physical PCR quote or runtime attestation.

The quote path was exercised against a genuine isolated libtpms 0.9.2
**software TPM simulator**, not a hand-serialized fake quote. Its
restricted ephemeral RSA AK signed an actual TPM2 quote over the
receipt binding and PCR0/PCR7 values (independent zero/extend
baseline). The verifier checked the exact quote signature, challenge
binding, selection and PCR digest. This validates the wire/protocol
implementation, not physical the Windows test device state.

## Portable sandbox disposition

The retained Linux native seccomp tests, including the mandatory
negative probes and fail-closed startup, passed in the current build.
The new Windows self-contained launcher architecture does not require a
separate executable or script: the trusted supervisor establishes an
AppContainer with zero capabilities, verifies the suspended worker token,
places it under restrictive job/child-process/dynamic-code policy and
withholds results on any failure. The first three actual the Windows test device
startup attempts returned 125 with cleanup and no calculation; the
worker timed out or Windows rejected DLL initialization with 0xC0000142,
including a freestanding embedded worker attempt. Cross-linked candidate
artifacts and test controls are included, but **successful Windows
self-enforcement remains unverified/held**. The earlier verified
external AppContainer launch remains a separate usable profile.

The experimental macOS ARM64 Seatbelt startup adapter genuinely
cross-links with the retained toolchain. A physical macOS runtime,
legacy API behavior and production signed Apple application entitlements
were not tested. Neither Windows nor macOS may be presented as proven
uniform seccomp-equivalent enforcement. See SANDBOX-ASCENSION.md.

The final freestanding Windows candidate was made byte-reproducible by
linking the worker with the retained genuine LLVM lld-link and explicit
kernel32 imports, with timestamp 0 and no default libraries. Both Windows
and Apple targets now pass exact-artifact regeneration. The final
deterministic build was **not** the exact third physical attempt and has
not passed a native Windows run; earlier build mismatches and all three
physical refusals are retained in evidence. It remains a held diagnostic
profile, rather than a certified deployable sandbox.

## Release acceptance

- **324 distinct tests passed with zero skips:** all 287 retained Foundry
  regression tests passed in one sequential run, 24 new stable track and
  compatibility tests passed in one run, 9 TPM tests passed, and all 4
  final portable sandbox static rebuild/control tests passed. The earlier
  Windows reproducibility failures are retained; regenerated artifacts
  now match exactly. The physical Windows runtime remains held.
- 15,000 deterministic fuzz cases: 5,000 valid, 5,000 expected refusals,
  5,000 incremental comparisons, zero unexpected outcomes.
- The current browser queue was rebuilt and separately exercised in
  actual Chrome 151, including WASM, code swap and rollback.
- The retained Linux sandbox, source proof, native 206-byte trap,
  Android QEMU, Apple/Windows cross-target and prior distributed
  execution regressions all passed. This is not new physical Apple or
  Android validation.
- LSP benchmark under active development load: 12.88 ms warm median,
  30.59 ms p95, 60 edits; incremental check 9.2 ms median, 33.72 ms p95,
  31 edits. Different machine load than the prior 4.96 ms Foundry
  observation. These measurements are not a universal latency claim.
- The frozen v0.8 source ZIP is unchanged. Historical signed artifacts
  are not relabeled as current proof outputs.

Evidence: `evidence/ascension/retained-regressions.log`,
`new-stable-regressions.log`, `tpm-final-regression.log`,
`portable-sandbox-tests.log`, individual receipts, and the frozen
previous-release evidence. No TPM persistent provisioning or system
protection changes were required.
