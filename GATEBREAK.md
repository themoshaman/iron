# IRON 0.10 · Gatebreak

This release targets the remaining Ascension acceptance gates instead of
renaming already-demonstrated features. The frozen v0.9 Ascension source
ZIP is preserved at SHA-256
`500bb361b0c71907349f912830bb1f5377534a7bff10808b47751c3209212601`.

## Acceptance gates

1. **General-language bootstrap.** The prior stage-2 compiler is a real
   fixed point for a restricted i32 Bootstrap profile. The gate is to
   compile ordinary unmodified normal IRON sources without host code
   generation, including accurate safe-integer/refinement semantics.
   Full compiler self-hosting ultimately includes the entire normal lexer,
   parser, type/effect system, IR and all intended targets; a subset
   remains a subset.
2. **Windows native sandbox.** Preserve zero-capability AppContainer,
   dynamic-code policy, no-child semantics and mandatory negative
   runtime canaries before releasing any calculation. The single
   distribution executable may contain a trusted startup supervisor
   that creates an isolated worker; that is not in-place restriction of
   the supervisor. Reproduce and eliminate the actual DLL-init failure.
3. **Physical TPM attestation.** A hardware-backed signer is not an
   enrolled attestation key, and a PCR quote is not proof of arbitrary
   runtime execution. Use supported platform APIs only. A successful
   hardware appraisal must trust an independent enrollment/measurement
   policy, not a job-provided trust root. No TPM policy changes or
   identifiers shared with an unapproved remote authority.
4. **Physical continuation.** The previous release genuinely proved
   strict HTTP/3 between local processes and an embedding-host bridge
   to Chrome WASM. This gate requires distinct devices, actual suffix
   execution, expected source/VM/account binding and separate evidence
   about how the bytes were transported. A physical handoff over an
   authorized file transfer is not automatically direct HTTP/3.
5. **Apple native sandbox.** Cross-linking and static artifact
   verification do not establish native containment. Use a native Mac
   and independently controlled canaries for filesystem, network and
   process denied operations. An unavailable host is a tested blocker,
   not an implicit pass.

No old certified binaries or historical device receipts are relabeled
as this compiler's output. Interpreted traces 0.3 through 0.9 remain
readable and native wire version 0.4 is unchanged. Prior evidence and
release guides remain in the archive.

## Gate 1 — checked normal-source compiler: substantial closure, general gate still held

A new 34,716-byte compiler source (SHA-256
`64c38a595e84eabaf1871a7670df4da3d1daed74fabba4d930fd5f5d6a9e9a02`)
was compiled with the unchanged frozen Ascension stage2, without
running the JS stage0 compiler. Three successive self-compilations
produced identical 28,600-byte WASM modules (SHA-256
`1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5`).

The new import-free frontend compiles ordinary, unmodified IRON scalar
function files directly, without the incumbent host parser or code
generator. It implements checked signed safe integers (i64 WebAssembly
ABI; BigInt on JS hosts), Bool, logical short-circuiting, infix precedence,
lexical bindings, recursion, argument and return refinements and
arithmetic traps. Five existing real projects passed all 4,156 declared
domain comparisons, including zero division in the original rate and
the two retained repairs. 605 arithmetic edge checks, 399 typed
expression comparisons, malformed and unsupported code refusal and a
changed compiler control further exercise the actual rules. Pinned
stage2 works in a directory without host compiler files or seed source.

```sh
iron bootstrap gatebreak -o new-compiler
iron bootstrap normal examples/ascension/teleport.iron -o teleport.wasm \
  --compiler new-compiler/stage2.wasm \
  --sha256 1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5
iron build examples/contracts/rate.iron --target wasm --selfhosted -o rate.wasm
```

The opt-in `--selfhosted` build never falls back to the ordinary
compiler for an unsupported source. It is not the proof-carrying i32
kernel target. General lists, Text, top-level input/emit/gates, host
effects, contracts/budgets, modules, the normal interpreter, general
native backends and complete compiler self-hosting remain open.
See BOOTSTRAP-GATEBREAK.md.

## Gate 2 — Windows portable sandbox: physical PASS for bounded profile

The previous exact v0.7 PE and launcher were tested on the Windows test device as
a differential control. Zero-capability AppContainer plus dynamic-code
mitigation alone, a one-process job alone and an alternate system-temp
path all worked. Adding only the child-process mitigation attribute
reproduced status 0xC0000142; that attribute was replaced by an
independently checked one-process Job Object with neither explicit
nor silent breakaway permitted. The worker must deny ordinary and
breakaway process creation before calculating. The alternative retains
the security property rather than skipping child creation checks.

The exact self-contained PE SHA-256
`42d7042b1f7d08bf8495aaaf3d103fbba31306fe646a375baa2f6744b1ef4a73`
ran directly on physical the Windows test device three times and returned 28 with
exit 0 and successful cleanup. The embedded freestanding worker SHA
`08347706a8af48c36e8902800e4e65f9f9105322384f8ff2a15e2de4e4cc1a64`
is pinned in the enclosing artifact. Parent and worker checked token,
zero capabilities, job/no-breakaway limits and dynamic-code policy.
A synthetic private file was refused; both ordinary and breakaway
child-spawn attempts were refused. Fresh SID had no loopback exemption,
the listener accepted pre/post positive-control connections and did not
accept a worker connection during its bounded timeout. This is a
precisely scoped loopback observation, not universal network denial.
Extracting the worker and invoking it unsandboxed returned 0xffffffff
without output. The physical binary was exactly rebuilt, and the prior
failed diagnostics remain in the archive.

The unrestricted startup supervisor is trusted. This is not hardware
attestation, arbitrary application sandboxing or exact equivalence
to Linux seccomp. See SANDBOX-GATEBREAK.md.

## Gate 3 — TPM hardware attestation: protocol advanced; physical quote held

On the Windows test device, a supported Windows NCryptCreateClaim platform size query
using a newly generated ordinary ephemeral PCP signing key and fresh
nonce returned 0x80090027 (invalid parameter), with zero output. No
persistent key, existing identity key, endorsement identifier or policy
change was involved. Previous raw TPM quote and PCR requests explicitly
returned 0x80280400. Earlier actual hardware-backed PCP signing runs
remain valid; they are not reclassified as hardware-attested execution.

The new verifier-owned policy implements separate deployment and
manufacturer-root pins, certified EK validation and CRL freshness,
credential activation, independently signed restricted AK enrollment,
PCR selection/baseline, freshness/revocation and one-use acceptance.
An actual libtpms simulator executed the TPM2_ActivateCredential protocol
and generated a real signed quote. It was independently validated
against the exact receipt/challenge, policy, enrolled AK and PCR
baseline. A synthetic/test trust domain can never pass the hardware
mode. No production OEM keys, device identity or accepted hardware
measurement policy is shipped or silently trusted. An independently
enrolled, authorized physical attestation key and approved hardware
baseline are still needed. Even a correctly verified hardware quote
does not itself prove execution of arbitrary machine code.
See TPM-GATEBREAK.md.

## Gate 4 — physical continuation: PASS for distinct devices; direct QUIC held

The cloud and the Windows test device used fresh ephemeral sender and recipient signing
keys and exact matching runtime identity
`8ffcfbb3930546740c68ad737ac23b41077920d6736bad5d531c88e7c3c5a1bd`.
The cloud producer paused after 28 instructions with four frames and
live operands. The actual the Windows test device Windows process accepted the
recipient-bound signed frame, resumed function `weight` at PC 2,
and executed the next 163 instructions, returning 232 and matching the
191-step uninterrupted reference. Signed receipt verification in the
cloud did not reexecute the job. Replay from another process was
refused, the claim and original receipt stayed unchanged, and both
private keys were removed. All public artifacts, including the
independent received claim and verified receipt, are retained.

The physical transfer was via the authorized Library route, explicitly
not direct HTTP/3. The prior strict local HTTP/3 + Chrome WASM tests
still pass. the Windows test device installed curl lacked HTTP/3 and the cloud had
no sanctioned direct route to the private LAN; no firewall/router or
public tunneling changes were made. Cross-device resumable execution
is verified; cross-device QUIC transport remains a separate held
network gate. See TELEPORT-GATEBREAK.md.

## Gate 5 — Apple: rigorous cross-build and ready native test; physical execution held

The new ARM64 Mach-O diagnostic has a pinned exact independent rebuild,
source proof expected result 28, positive controls on the same code
that do not execute the workload and six runtime canaries (file read
and write, network connect and bind, fork and spawn). A native-only
runner validates independent expected executable/manifest hashes,
native code-signature checks, actual parent-positive controls,
no mutation/second accepted connection and cleanup. A non-macOS
host is explicitly refused. It is a legacy Seatbelt diagnostics
profile, not modern application signing/deployment attestation.
the ARM64 Mac test device was offline throughout this run. Real native enforcement
cannot be claimed until the Mac is available. See APPLE-GATEBREAK.md
for the exact command and prerequisites.

## Final acceptance

- **364 distinct automated tests passed across acceptance runs,
  zero skips.** The 234 retained runtime tests initially had two
  Android link-tool discovery failures (ld.lld not on the default PATH);
  the complete three-test Android file then passed with the already
  retained toolchain explicitly selected. The other 232 passed on
  the first run. All 53 retained proof/native tests passed sequentially,
  all 33 other retained Ascension tests passed, and the final 44-test
  gate/portable-sandbox suite passed together. Logs retain the original
  environmental failures instead of treating an unrun test as a pass.
- 15,000 deterministic fuzz checks, zero unexpected results.
- Current v0.10 reactive browser application passed real Chrome 151
  WASM, hot-swap and rollback tests with no page errors or external
  requests.
- The old v0.9 ZIP remains unchanged; exact physical Windows binary,
  normal compiler stage2, public-only physical continuation and TPM
  enrollment evidence are included in the new source archive.
- Local warm LSP benchmark 6.77 ms median, 17.18 ms p95 (60 edits);
  in-process incremental checks 7.86 ms median (31 edits; 649 cached
  checks). These are environment-specific metrics, not universal SLAs.
