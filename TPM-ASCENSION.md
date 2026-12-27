# Ascension TPM compute receipts: physical signing, quote verification, limits

**Two physical the Windows test device compute receipt signatures passed.** Both were produced
in a direct execution session on Windows using the Microsoft Platform Crypto
Provider (PCP), which reported hardware implementation and TPM 2.0, with a new
non-exportable ephemeral RSA2048 signing key on each run. No named/persisted key,
TPM clearing, endorsement-key access, certificate enrollment, PCR extension on
the physical TPM, Group Policy or registry changes, or administrator action was
performed. Freeing both provider and key handles succeeded; no private key or
wrapped private key was exported. The prior software Ed25519 receipt profile
remains independent and unchanged.

## Physical jobs

The cloud compiler independently issued and verified each pure scalar WASM
certificate (frozen 0.8 authority canary and current 0.9 authority canary). The
artifact is a no-import one-function WebAssembly module implementing
`iron_score(x) = x*x+3`. Its exact binary digest is identical across both
releases: `6346d424f68265b09c180c3e127ac7fb325e71c089520ca881b0c6c3ca6b3f48`.

| Run | Proof SHA-256 | Directly observed ephemeral public key pin SHA-256 | Observed output |
| --- | --- | --- | --- |
| 0.8 authority | `4faceebe91a9bafeabf6ea437d0188209456c757be33d8e67c56e01e7030fe09` | `historical-key-pin-withheld` | 28 for input 5 |
| 0.9 authority | `64a49aace636da531d874f01e67d6718a274735c75e0973fe4e4654fe6fcd9c0` | `historical-key-pin-withheld` | 28 for input 5 |

Fresh 32-byte verifier challenges differ. Windows checked the exact supplied
binary and certificate-byte digests, instantiated the module in local Node,
validated the sole export and absence of imports, executed the requested input,
then signed a canonical receipt committing to challenge, audience, job ID,
artifact hash, proof hash, entry, input, observed output, signer key pin, and
provider assertions using RSA PKCS#1 v1.5 / SHA-256. Cloud independently verified
the signature and expected context without executing the guest again; the
authority had already verified the certificate and expected mathematical result.

Receipts and expected digest sets are public-only in:
- `evidence/ascension/tpm/` (0.8)
- `evidence/ascension/tpm-v09/` (current 0.9)

A certificate's verifier/toolchain hashes are version-specific; independently
verify the 0.8 certificate against the frozen 0.8 toolchain and the 0.9
certificate against the corresponding 0.9 authority. The receipt verifier
authenticates the exact proof hash, not the proof itself. Trusted callers must
verify the certificate *before* authorizing execution.

Verify the current receipt:

```sh
node iron.js tpm-receipt verify evidence/ascension/tpm-v09/receipt.json \
  evidence/ascension/tpm-v09/expected.json \
  historical-key-pin-withheld
```

Supply a fresh pre-created verifier-only ledger directory as an optional last
argument to consume an accepted job/challenge exactly once. Invalid receipts
do not consume the challenge. Concurrent attempts use exclusive file creation
in that trusted local ledger. An offline historical signature check without a
ledger is deliberately repeatable; it is not a fresh remote run.

The signing helper `src/tpm-pcp-windows.py` reads a bounded JSON job
(`binary`, `proof` as standard base64, and the exact `expected` object from the
trusted authority), opens the Microsoft PCP, creates a signing-only ephemeral
RSA key with null key name, reports the public enrollment pin, checks its
inputs, executes the no-import WASM with an explicit existing Node executable,
signs the receipt, and frees both handles. Run only with a trusted locally
authorized job and preverified artifact. No unrestricted remote-signing service
is provided. Python standard library only on Windows.

## Physical quote is blocked by Windows policy

A standard TBS TPM2_GetCapability read succeeded and returned family 2.0.
Separate legitimate API attempts to create a transient null-hierarchy primary,
finalize an ephemeral PCP identity key, read a PCR and quote returned the exact
Windows blocked-command code `0x80280400`. Raw commands were not retried via
alternate privilege, no block lists or policy were changed, no persistent key
was provisioned, and no physical PCR values were collected. The successful
supported signing-key path is **not** an AK/PCR quote. See
`evidence/ascension/tpm/policy-refusals.json`.

## Genuine simulator quote verification (software, not silicon)

To exercise the real TPM2 wire format and verifier independently of the blocked
physical command path, a Debian libtpms 0.9.2 emulator was downloaded to a
disposable directory and verified against Debian's published SHA-256:
`6748109482aeabfa564b33ddd158aab8e26dabf5943389b372d9dd6c7d5564d4`.
No system install was performed. `src/tpm-simulator.py` loads an explicit
libtpms library path, starts isolated temporary software TPM2 state, extends
simulated PCR 7 with a deterministic test measurement, verifies PCR0/PCR7
against an independently calculated baseline, creates a restricted RSA AK,
executes genuine TPM2_Quote over a domain-separated digest of the historical
physical PCP receipt, reads the returned public area and qualified name, flushes
the AK, and removes the simulator state.

The verifier strictly parses TPMT_PUBLIC, TPMS_ATTEST (magic, quote type,
qualified signer, nonce, clock info, single SHA-256 PCR selection and composite
digest), and TPMT_SIGNATURE. It requires fixedTPM/fixedParent/
sensitiveDataOrigin/restricted/sign object attributes and no decrypt attribute.
It separately pins the AK public area and qualified name, requires exact
approved PCR indices/values, independently computes the selected PCR composite,
and checks the RSA signature. The qualifying data binds the entire previously
verified physical-signature receipt, including challenge and signature. This
does not combine the simulator's PCR state with the Windows test device's state; it proves
only the quote-verification implementation and protocol binding on an emulator.

```sh
node iron.js tpm-receipt quote evidence/ascension/tpm/receipt.json \
  evidence/ascension/tpm/expected.json \
  historical-key-pin-withheld \
  evidence/ascension/tpm/simulated-quote-bundle.json \
  evidence/ascension/tpm/simulated-quote-enrollment.json
```

An optional already existing ledger directory after the enrollment path
enables one-use quote acceptance. Reproduce emulator evidence only with
`python3 -B src/tpm-simulator.py /absolute/path/to/libtpms.so.0 RECEIPT.json`.
The optional simulator dependency is not included in the release.

Nine tests include the two physical signatures, altered expected artifact and
certificate hash, changed context/input/output, wrong pin, modified payload and
signature, changed RSA key, challenge reuse, PCR baseline/composite/signature
tamper, wrong AK and qualified name, and a fresh software signature refusing
transplantation into the old quote. The test deliberately demonstrates that an
arbitrary software key can claim a provider identity; only the independently
observed pin and trusted enrollment channel justify the hardware-backed signer
classification.

## Trust boundary and remaining requirements

Both physical signer receipts authenticate a key directly observed on the
authorized the Windows test device session, not a universally hardware-certified key identity.
The provider asserts hardware implementation; the cryptographic receipt alone
cannot independently prove those metadata claims or which process executed.
An unknown machine could fabricate a key and provider claims unless the key
were provisioned via a separately verified trust anchor. The physical signing
key is ordinary signing-only, not a certified restricted AK. The quote verifier
checks only *caller-enrolled* AK/raw qualified-name pin and explicitly approved
PCR baseline; an untrusted caller may not enroll its own key or PCRs and call
it trusted. No EK certificate chain validation, credential activation, trusted
platform enrollment, event-log appraisal or measured process-execution
mechanism is shipped. A valid enrolled PCR quote could establish selected
measured platform state, not proof that an arbitrary binary ran unaltered.
Attesting exact execution requires further trusted measurement/isolation,
hardware root enrollment and policy enforcement. Reports therefore always
retain `hardwareAttestation:false` and `exactExecutionProof:false`. This is
not a trustless proof of output or general device integrity, and does not
claim hardware attestation where the Windows platform refused it.

Primary references: [Microsoft CNG ephemeral key API](https://learn.microsoft.com/windows/win32/api/ncrypt/nf-ncrypt-ncryptcreatepersistedkey),
[Microsoft platform crypto provider](https://learn.microsoft.com/windows/win32/seccertenroll/cng-key-storage-providers),
[Microsoft TBS command blocking](https://learn.microsoft.com/en-gb/windows/win32/tbs/command-blocking),
[Debian libtpms package checksum](https://packages.debian.org/trixie/amd64/libtpms0/download).
