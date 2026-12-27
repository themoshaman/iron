# Gatebreak: physical cross-device signed continuation

## Verified physical execution

Gatebreak completed the Ascension continuation on **two actual execution
environments**, the Dot Linux cloud and the Windows test device (Windows x64), both Node
24.24.0. The cloud signed a checkpoint, the Windows test device accepted only that specific
receiver-bound dispatch and resumed the next instruction. The actual device
signed its result back to the cloud; the cloud independently verified it
without executing the continuation again.

| Observation | Verified |
|---|---|
| exact matched runtime file set | 8ffcfbb3930546740c68ad737ac23b41077920d6736bad5d531c88e7c3c5a1bd |
| receiver key fingerprint | (historical ephemeral key pin withheld) |
| signed frame size | 1067 bytes |
| active call frames at pause | 4 |
| producer PID / receiver PID | distinct Linux and Windows processes (identifiers withheld) |
| next instruction | weight, PC 2, binary |
| prefix instructions / suffix instructions | 28 / 163 |
| total instructions | 191 |
| returned result | 232 |
| original IRON interpreter independent reference | 232 |
| independent uninterrupted VM reference | 191 instructions |
| replay control | second distinct Windows process refused with exit 2 |
| durable claim before / after retry | same SHA-256, one file, no second receipt |
| verifier reexecuted guest | no |
| hardware attestation | no |

The signed frame has a different wire format than the original 206-byte
native trap format, which remains untouched.

**Transport boundary:** an owner-authorized Library transfer carried the
hash-pinned receiver archive, target's signed challenge/public key, source's
signed dispatch, and target's signed finished receipt/claim marker. This is
real cloud-to-physical-Windows continuation, **not direct HTTP/3 across the
physical machines**. the Windows test device's installed curl does not have HTTP3 support and
no sanctioned direct cloud-to-private-LAN route was available during the
run. No firewall, router, public listener, tunnel, or host-wide configuration
changes were made. The previous Ascension strict TLS-pinned actual QUIC
loopback and HTTP3-to-Chrome WASM evidence is separate.

## Recipient binding and durable replay refusal

The destination generates its ephemeral Ed25519 key and signed challenge
on-device. The challenge pins the receiver identity, receiver public-key
fingerprint, expected sender public-key fingerprint, source, bytecode,
language version, exact input and 32-byte random nonce. The runner hashes
a deterministic local set of ten compiler/VM/transport source files, and
both sender and receiver verify that exact byte set matches. The cloud
independently checks the target's public-key fingerprint and challenge hash
from the authorized device connection, outside the uploaded artifacts.

The source issues a signed dispatch containing the actual mid-execution
frame and signed receiver challenge hash, recipient key fingerprint, sender
key, exact frame hash and next PC. The receiving process requires the
receiver private key and exact saved challenge. It validates both signatures,
the exact source/bytecode identities, selected program, compiled state
shape, expected local device descriptor and runtime, prior to the existing
`T.resume` atomic local claim. It does not accept user-supplied execution
results for signature. It actually resumes the next instruction, checks
the on-disk claim, and signs the resulting output and counters. The local
claim is exclusively created and file-fsynced before execution; Linux also
directory-fsyncs. Windows file-fsync provides the ordinary local-storage
model; this is not a guarantee against a power loss that rolls back
filesystem metadata or an adversarial administrator deleting/copying the
ledger. All repeated invocations must share that same ledger.

The verifier validates both challenge/dispatch signatures, exact request
and frame structure, receiver receipt signature and claim fields, source,
prefix and PC identities, exact prefix/suffix arithmetic, trusted receiver
descriptor and separately established expected output/total instructions.
It does not rerun the guest. The physical test independently copied back
the actual claim file, whose hash matched the signed claim and the
before/after replay observation. It rejected a second invocation before
any duplicate execution or receipt. Both ephemeral private keys were
removed after the successful receipt and replay check; the returned
evidence contains only public keys and signed artifacts.

The signatures are **trusted key-holder assertions**, not TPM evidence or
remote hardware attestation. Device descriptors are host-observed,
out-of-band-pinned identities in this controlled test; a malicious holder of
a trusted private key could make false assertions. A copied key plus a
different ledger is not globally exclusive. There is no consensus
protocol or exactly-once external side-effect claim. The continuation is
still the effect-free bounded scalar VM; native arbitrary registers,
process heaps, pending I/O, and arbitrary native programs remain outside
the profile.

## CLI (transport-independent)

Use the release's `node src/teleport-device.js` standalone CLI on each
authorized machine, with the same exact runtime source files and same
source file. Generate fresh keys locally, exchange **only public keys** and
signed files using an authorized transport, and retain the local ledger.

```sh
# Each command is run in a fresh scoped scratch directory.
# Source machine:
node src/teleport-device.js keygen sender-private.pem sender-public.pem

# Receiver machine: copy trusted sender-public.pem and exact source.iron.
# job.json canonical JSON example (sorted keys):
# {"args":[8,true],"audience":"windows-test","entry":"report"}
mkdir ledger
node src/teleport-device.js keygen receiver-private.pem receiver-public.pem
node src/teleport-device.js challenge source.iron job.json sender-public.pem \
  receiver-private.pem receiver-challenge.json

# Source machine: copy receiver-public.pem + signed receiver-challenge.json.
# Verify receiver key fingerprint and device identity through a trusted channel.
node src/teleport-device.js dispatch source.iron receiver-challenge.json \
  receiver-public.pem sender-private.pem 28 signed-dispatch.json

# Receiver machine: copy signed-dispatch.json back, without copying identity keys.
node src/teleport-device.js accept source.iron receiver-challenge.json signed-dispatch.json \
  sender-public.pem receiver-private.pem ledger device-receipt.json

# Verifier machine: copy device-receipt.json back. Prepare canonical expected.json
# from an independent test/known expected result, instruction total and device pins.
node src/teleport-device.js verify source.iron receiver-challenge.json signed-dispatch.json \
  sender-public.pem receiver-public.pem device-receipt.json expected.json
```

Run `node src/teleport-device.js identity LABEL` to inspect runtime and
device identity for that authorized worker. No automatic discovery,
enrollment, network listener, or physical hardware proof is implied.

## Reproduction and evidence

`node --test --test-concurrency=1 test/teleport-device-gatebreak.test.js`
runs four tests: authentic local continuation and actual nonce claim,
wrong receiver/sender keys and signed dispatch substitutions before any
claim, malformed correctly-signed result refusals, and exact physical
return receipt re-verification with guest execution explicitly prohibited.
There was one preliminary test assertion failure due to matching a more
specific wrong-key denial string, corrected without changing the protocol.
Final four tests passed, zero skipped.

Public physical artifacts and exact hashes:
`evidence/gatebreak/teleport-device/` (SHA256SUMS, runtime file manifest,
keys, challenge, dispatch, receiver receipt, actual claim, replay evidence,
independent expectations and verified receipt). The test log is
`evidence/gatebreak/teleport-device-tests.log`. No credential/private key
or signed Library transfer URL is included.
