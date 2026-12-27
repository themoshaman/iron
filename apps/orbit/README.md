# Orbit: end-to-end synthetic data pipeline

Orbit is a bounded demonstrator, not a general data engine or production
attestation protocol. Its stages are part of one data flow and can run across
machines; SQLite data ingress/score storage and GPU discovery do not run inside
the native sandbox child.

## Run

From the IRON v0.7 root:

```sh
node apps/orbit/orbit.js prepare orbit-input
node apps/orbit/orbit.js score orbit-input/request.json orbit-response.json
node apps/orbit/orbit.js keygen orbit-private-key
# Obtain exact request/response SHA-256 by observing the actual source/scoring
# host output. For cross-machine testing, pin the remote receipt hash before
# transferring it; do not trust a digest supplied by the receipt itself.
node apps/orbit/orbit.js finish orbit-input orbit-response.json orbit-output \
  orbit-private-key/signer-private.pem orbit-private-key/trusted-public.pem \
  TRUSTED_RESPONSE_SHA256
node apps/orbit/orbit.js verify orbit-output orbit-private-key/trusted-public.pem \
  EXPECTED_REQUEST_SHA256 TRUSTED_RESPONSE_SHA256
```

The final command is Linux x86-64 because it independently regenerates the
restricted Linux native proof artifacts. Native finish likewise requires Linux
x86-64 seccomp, the existing native compiler and proof verifier dependencies.
The GPU score request is portable: copy **exact** `request.json` to a Windows
GPU host with the same verified Orbit source, run the score command there,
record the receipt SHA-256 independently on that trusted host, then copy the
receipt back. Add `--require-gpu` to finish to refuse CPU fallback. On a machine
without an OpenCL GPU, score honestly reports CPU workers, not a simulated or
physical GPU result. The pipeline refuses test-double receipts.

Use a fresh output directory for every prepare/finish and a separate private
key location. Never package the private key. The example key is generated
locally and has no pre-established production identity; establish independent
trust in its public-key fingerprint.

## One real data flow

1. Python's standard SQLite library creates a local database with exactly 2,049
   synthetic rows (each integer -1024 through 1024 exactly once, permuted in
   deterministic order). The actual ordered SELECT establishes the score
   inputs. DB bytes, row order, source, inputs and a random verifier challenge
   are all bound to a portable score request.
2. Ordinary unannotated IRON w/ auto-dispatch scores each row using `x*x+3`.
   The GPU path, where available, is selected by the deterministic threshold
   and bounded integer proof. The response identifies the observed device,
   transfer/cache receipts and exact result. The coordinator independently
   replays the original CPU program and checks all 2,049 outputs and the
   out-of-band pinned raw response digest. It stores the scores in a *copy* of
   the SQLite origin and re-queries them, including each shard count/sum.
3. The exception-review queue is a real SQL aggregate of those scored rows
   where score < 0. This workload has no exceptions, so `passed=0,total=0`.
   Those actual SQL values become arguments to the restricted native rate
   function. Its sandbox self-test establishes denied filesystem/network
   syscalls, and division traps with the original 206-byte compact wire trace.
   The body-only replay branch verifies preserved prefix and recovers rate
   zero; replay rollback selects the original fault. The hardened native
   repair is different only by an additional contract; the complete 1,024
   case bounded-domain table is compared. Both sandbox-native binaries
   execute the full domains: 2,048 total child executions.
4. Three local cluster processes accept the actual SQL shard counts. An
   invalid native-domain transaction is compensated without publishing an
   epoch. A schema migration retains each process and renames total to
   processed, adding the recovered rate and verified status. Explicit
   rollback restores prior native record and kernel bytes, and migration is
   reapplied and read back at epoch four. These are local cooperative
   processes, not a distributed consensus claim.
5. The final aggregate is 2,049 verified processed rows. A trusted local
   signer verifies and runs the restricted WASM projection `2049-processed`,
   signs its exact proof, artifact, input and output (0 rows remaining), and
   binds the original request challenge. A separate signed pipeline manifest
   commits to all 23 artifacts and the observed stage outcomes. The verifier
   requires a trusted public key and both expected request/receipt digests,
   checks every artifact digest, SQL readback, exact CPU reference, replay
   branch, reverified sandbox artifact bytes, and the projection proof.

## Boundary of trust

The out-of-band score hash must come from an independently observed trusted
scoring host. A caller that fabricates both a report and its supposed trust
pin defeats that assumption. An unsigned remote score report, a test double,
or a mathematically correct CPU output is not hardware attestation. The
signed full manifest authenticates a trusted local coordinator's assertion
about its actual observed stages. It is not a single mathematical proof of
all I/O, GPU execution, host safety or independent execution on an untrusted
machine. The WASM signed receipt proves only the separately scoped bounded
projection under the existing trusted verifier/signer assumptions; offline
verification does not rerun native children, cluster execution, or hardware
dispatch. Challenge context binds this run but a verifier requiring single-use
receipt semantics must maintain a separate nonce ledger.

The SQLite host, OpenCL device and cluster worker processes have different
capabilities; only the restricted calculation children enforce the no-Fs/
no-Net-after-seccomp policy. No external data, network request, service,
credentials or real-user records are needed.
