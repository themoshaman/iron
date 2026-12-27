# IRON 0.11.1 · Temper

Temper is a correctness and adversarial regression round, not a new-feature
sprint. Forge 0.11.0 is preserved as a separate immutable source ZIP:
SHA-256 `bed10423b3f5b362a989c5c9aaf54615e9bcddcb06002fbffbdf16e4eeff34d2`.

## Final acceptance

**450/450 distinct tests passed, zero failures or skips**, from exactly 59
test files on final source (350 runtime/editor tests plus 100 proof/native
tests). An independent 27/27 verifier/provenance run with Z3 5.5 also passed;
these are overlapping tests, not added to the 450. Final-source 6,017 scalar
programs/30,080 calls and 1,083 fresh graph comparisons repeated without
disagreements. The retained 15,000 fuzz checks yielded zero unexpected
results. Real Chrome 151 passed the exact updated bundle with no page errors
or external requests. The earlier interrupted regression pass is retained
as historical evidence and not counted toward final acceptance.

## Independent reviewers

Before repair work began, both requested reviewers were consulted in their
existing/new private chats. C's Gatebreak audit reported 356 passing tests
with eight blocked by her environment, a real cold long-function stack error,
eight surviving source-code mutations out of 17, and profile-local PGO
speedups tied to hot inputs rather than general acceleration. These are
reviewer-reported observations, not promoted to our own reproduced results.
Neon High supplied five concrete runtime-argument arithmetic/boolean tests
and a seven-module hub/diamond/chain type/effect invalidation sequence.
The first broader Neon prompt was interrupted/error; the narrower questions
received substantive answers. Neon did not execute Forge. C's latest independent prototype was still running when the main repair
began; she later returned corrected Gatebreak-only reproductions and her
own isolated chunked-scanner patch. Her old cold Node22 repro failed at
3,056 spaces in a trivial function (threshold varies with V8 warmup), and
she identified the original full-length old test as a mistaken host token
limit case. Our corrected cold regression uses 40,000 spaces, the 6,638-byte
valid function, and 1,565 short comment lines. She reported all eight
specifically identified former mutation survivors killed by her corrected
tests; our independent 17-mutant definitions and test outcomes are reported
separately. We used our own divide-and-conquer scanner repair, not copied
prototype output. C did not complete testing the Forge source ZIP;
latest source attachment to her chat was not confirmed. Neon supplied
reasoned test cases, not execution claims.

## Confirmed repairs and validation boundaries

- The old import-free compiler cold-crashed on a normal ~6.6 KB function and
  a long comment. The new divide-and-conquer byte scans avoid linear stack
  growth. Cold 53-let, original 60-let stress and exact 65,536-byte bounds
  were exercised; limits on grammar, functions, locals and arguments remain.
- Existing comparison, intermediate overflow, all-argument guards, precedence,
  lexical scope and typed local semantics now have explicit regression coverage.
  Where a manufactured mutant was killed, this is test sensitivity, not a
  claim that original production compiler had the manufactured fault.
- Independent generated-program fuzzing compares real WASM output to
  exact BigInt expectations and the interpreter, with separate negative and
  unsupported controls. Cold compiler and warm compiler paths are distinguished.
- The incremental workspace checker was challenged on changed signatures and
  transitive effects in a real hub, diamond and deep chain, including same-size
  and same-timestamp edits, multiple failed and repaired states, and parity
  against a fresh no-cache check. Large fan-out is not claimed below 150ms.
- PGO is explicitly a hot-value specialization; calibration on distinct
  and shuffled 50%,60%,90%,99% hot distributions tested exact result parity,
  no staged optimization without a dominant input, and measured profile-local
  native throughput only.
- The native profile API now validates the original source/header provenance,
  so an artificial normalized source or false directive record cannot select
  a weaker profile. CLI profile verification refuses oversized/nonregular
  artifact inputs before reading unbounded bytes.
- Verification cache repair tracks loaded-code identity as well as current
  file digests. The follow-up preloading-before-verifier variant was also
  reproduced and closed: seven actual Node TCB components now report
  immutable load-time source identities that are checked before cache
  acceptance, proof issuance/recheck or dependent receipt operations.
  A browser VM confirmed the UMD behavior remains unchanged. This assumes
  a trusted local account and loader; it is not resistance to same-account
  JS tampering or racing the filesystem loader itself. Deterministic failure tests, timeouts,
  missing solver and imported/tampered entries remain separate.

## Independent stress results

| Gate | Evidence |
| --- | --- |
| Cold scanner regression | Frozen 6,638-byte function fails; revised cold guest compiles and evaluates correctly; 65,536-byte input scan passes |
| Fixed-point compiler | 29,681-byte import-free stage1 = stage2 = stage3; SHA-256 `974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774` |
| Differential scalar tests | 6,017 programs and 30,080 actual runtime calls per old/new compiler; 6,060 expected traps; 316 malformed rejects; zero disagreements; 4,507 unique generated source strings |
| Mutation coverage | 7/17 killed by original Forge semantic/CLI tests, 17/17 killed by new independent canaries on both compiler versions |
| Heterogeneous graph testing | 1,000 randomized batches, 1,966 selected source edits, 39 periodic resets and 1,059 small-graph full no-cache comparisons; 24 additional 529-module full no-cache comparisons, all matched |
| Hub invalidation scope | 502 direct hub dependents; 24-deep chain; final concurrent-load body-only edit 0.976ms, effect fanout 822.318ms, return-type fanout 286.633ms (not <150ms) |
| Historical native trace | Compact guarded fixture emitted exact 206 bytes, SHA-256 `fb3db3b37553d26515706f17ba16f9fdee014a004069bf91237fd26a2a9f6386`; actual seccomp denial controls passed |

The unchanged Forge semantic tests did not kill all intentionally planted
mutants; the new canaries are a stronger falsification suite, not evidence
that the 10 surviving test mutants represented 10 active Forge bugs.

The final-source exact repeat again matched all 1,083 comparisons: body-only hub 0.833ms, effect fanout 329.007ms and signature fanout 165.853ms. These results confirm workload-dependent elapsed time and no broad 150ms claim. The large-graph results are a genuine worst-fanout stress measurement rather
than the earlier fast local edit metric. Performance varies under concurrent
load; correctness parity is the release gate.

Primary evidence and exact measured scope are in `evidence/temper/`.
Additional track documentation and the original Forge/Gatebreak receipts
are retained separately. No claim of zero remaining bugs, arbitrary native
compilation, full general self-host, hardware quote, native Apple deployment,
or direct cross-device QUIC is made.
