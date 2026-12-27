# IRON v0.7.0 · Orbit

Orbit is a tested cross-component integration release built from the frozen
v0.6.0 Verified Compute archive (SHA-256
567b862c45f2e5f0246edc76d7081245d0a8bb96b843698574af93096bc4ef61).
The earlier releases and hardware receipts remain intact. New evidence is under
evidence/orbit, evidence/self-hosted-effects*, and the new app/test folders.
The interpreter version is 0.7.0; the existing native trace wire version remains
0.4.0 (including the exact previously validated 206-byte crash recording).

## 1. One real end-to-end SQLite + GPU + native sandbox application

See apps/orbit/README.md for commands, including the equivalent
iron orbit prepare|score|keygen|finish|verify CLI. The captured real two-host
run is in evidence/orbit/rtx-pipeline. Its manifest SHA-256 is:
95aea24e3b533eda7fd91dd12154816d7c6692f56371eee213df274dd586cdce

- Actual SQLite source contains 2,049 synthetic ordered rows.
- The exact request SHA256 2404c718f98c30f5f5be097785775be2f7aa7ea24ea43d0da015695c2ea90b05
  was shipped to the Windows test device. Its RTX 5060 scored all 2,049 using actual native
  OpenCL and returned receipt SHA256
  <historical-key-pin-withheld>.
  The cloud independently checked every ordered result, stored them in a
  SQLite copy and queried the data back. Score sum: 716882947.
- A real SQL query of the exception queue found passed=0,total=0. Those
  inputs reached the real restricted Linux native function under seccomp.
  The guarded zero-denominator trap exited 70 and produced the exact
  original 206-byte trace. Verified body-only replay recovered zero.
  The repaired native executable preserved 992 prior successes, repaired
  32 traps, and passed all 1,024 domain cases. Original plus repaired:
  2,048 actual native sandbox child runs.
- The three live local native worker processes consumed the real SQLite
  shard counts (683 each). An invalid transaction was compensated;
  compatible record migration was committed, had an exact rollback,
  and was reapplied/read back at epoch 4.
- The final count of 2,049 fed a proof-verified, Ed25519-signed bounded
  WASM computation reporting zero remaining rows. A separate signed
  manifest binds all 23 artifacts and stage results.
- Independent cloud verification checked all artifact digests, SQLite
  readback, CPU reference, replay branch, exact regenerated native
  sandbox artifacts and final projection proof, without executing the
  signed projection again.

The app is deliberately compartmentalized. SQLite, GPU host and coordinator
operations do not run within the restricted no-Fs/no-Net native arithmetic
child. They run as different cooperating components of the same causal data
flow. The GPU receipt hash was independently observed on the Windows test device and pinned
before transfer; GPU metadata is not a hardware attestation. Local native/cluster
execution evidence in the final bundle is an authenticated trusted signer
assertion, not an independent remote execution proof. The bounded trap is a
guarded native division check and exit70, not a claim of hardware SIGFPE.

The following historical verification procedure requires the separate, retained device evidence and ephemeral key pin; it is not runnable from the public source preview alone:

~~~sh
node iron.js orbit verify evidence/orbit/rtx-pipeline evidence/orbit/rtx-pipeline-public.pem \
  2404c718f98c30f5f5be097785775be2f7aa7ea24ea43d0da015695c2ea90b05 \
  <historical-key-pin-withheld>
~~~

## 2. Actual cross-device, externally sandboxed native computation

The cloud compiler generated a genuine v0.7 PE artifact for fixed input 5,
embedded its arithmetic Z3/WASM semantic witness, independently regenerated
the exact native image, and signed a fresh challenge-bound job ticket for
the independently pinned Windows test-device worker public key.

- The exact PE SHA-256
  a37f0f4bba64f0580b982d3b06795896acc1159d8eb0687826f4a343b328ab93
  (264,704 bytes) was transferred to the actual physical Windows PC.
- the Windows test device verified the authority signature and exact artifact/manifest,
  verification receipt, launcher hashes and expected context. It launched
  that PE inside an external temporary AppContainer: token IsAppContainer=1,
  zero capabilities, profile SID matched. The actual process exited 28.
  Temporary profile and staging directory deletion passed.
- the Windows test device signed the measured launcher result with its own ephemeral
  locally generated private key (never uploaded). Signed receipt SHA-256:
  5224d68d6c97ee7ceccd7d57acae0683d8db5f608e512f7f08d97805731b0ec4.
- The cloud verified both signature chains against pinned public keys,
  exact expected input, exit, challenge, artifact and effect-log hashes,
  without re-executing the job. The host refused the consumed challenge
  before any second child creation; its private key was removed.

This uses real machines (cloud Linux and physical the Windows test device Windows), not a
local simulation or Quest reconnect requirement. It authenticates authority
and trusted worker assertions, not trustless remote attestation, native
machine-code equivalence, self-applied Windows isolation or arbitrary guest
effect auditing. The PE explicitly declares enforcement:false, because the
external launcher, not the binary, creates and verifies the AppContainer.
Signed ticket/receipt, public keys and reproducible launcher are saved; no
private signer keys are packaged.

Use the cross-device challenge, ticket, host and verify commands from
node src/cross-device.js or node iron.js cross-device. The host issuer is
Windows-only and requires the exact trusted launcher, explicit Python path,
private local key, existing private staging and nonce-ledger directories.

## 3. First self-hosted compiler pass

See SELF-HOSTED-EFFECTS.md. Typed program AST call edges and direct effect rows
are serialized into bounded Boolean matrices. The actual IRON source
std/effects.iron implements transitive closure (Warshall) and unions reachable
capability rows, including strongly connected/cyclic graphs. Normal eligible
Node compile consumes IRON-produced rows after checking them against the
independent trusted host fixed-point implementation. Mismatch fails before
guest effects; bootstrap, pure/no-direct-effect programs, large graphs and
standalone browser builds explicitly retain host fallback. Evidence receipts
state the engine, source hash, cached vs computed result and parity check.
120 typed-graph differential cases and 32 maximum-bound standalone matrices
passed; this is one real compiler pass, not a fully self-hosted compiler.

~~~sh
node iron.js check examples/effects.iron --json
~~~

Output includes effectPass.engine=IRON, capability rows, implementation SHA-256
and independent host parity. The original parser/type checker, bootstrap,
host AST bridge and large-graph fallback are still trusted.

## Release regression (v0.7.0)

* 226/226 tests passed, zero failed/skipped, bounded test concurrency 2
  (123.49 seconds), with the Android QEMU and Apple LLVM toolchains available.
* 15,000 deterministic fuzz checks: 5,000 valid values, 5,000 expected
  rejections and 5,000 incremental comparisons; zero unexpected results.
* Fresh retained-toolchain rebuilds of the four Phase 1 targets are
  byte-identical to the prior tested binaries. This does not establish a
  fresh physical Apple or Android run.
* Warm LSP edit median 7.47 ms, p95 18.13 ms (60 edits, 301 functions).
  In-process incremental check median 10.63 ms, p95 27.80 ms
  (31 edits, 650 functions); one type check and 649 reused. These are
  environment-specific observations, not comparative performance claims.
* An earlier unrestricted-concurrency run had three fail-closed Z3 timeout
  refusals (223 passed). The bounded rerun passed without raising the proof
  timeout or relaxing any check. Both logs are retained; proof availability
  under high contention is not guaranteed.

Evidence: `evidence/orbit/final-bounded-concurrency-tests.log`,
`evidence/orbit/final-tests.log`, `evidence/orbit/fuzz.json`,
`evidence/orbit/lsp.json`, `evidence/orbit/benchmark.json`.
