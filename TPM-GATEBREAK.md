# Gatebreak TPM attestation: independently enrolled trust, not a stronger assertion

## Result

- **the Windows test device physical evidence retained:** v0.9 independently verified real hardware-backed ephemeral Microsoft Platform Crypto Provider signatures, including the current v0.9 WASM proof (input 5, output 28). A PCP signature is not a PCR quote; v0.10 does not relabel it.
- On the Windows test device, the supported Windows `NCryptCreateClaim` platform-claim size query was attempted with a fresh 32-byte nonce, PCR7 mask, and newly generated ephemeral ordinary signing key. The provider returned `0x80090027 NTE_INVALID_PARAMETER`, zero claim bytes. All handles were freed; no existing AIK, EK identity, persistent credential, or device policy was read or changed. Prior raw TBS commands and ephemeral identity-key finalization were refused under Windows command policy (`0x80280400`). There was no bypass.
- **Actual TPM protocol test:** the upstream libtpms 0.9.2 software TPM generated a restricted RSA EK and AK, activated an actual TPM2 credential using the IRON verifier's RSA-OAEP/KDFa/AES-CFB/HMAC implementation, and emitted a genuine signed SHA256 PCR0/7 quote over the retained signed receipt. Independent appraisal confirmed credential activation, AK identity, nonce/receipt, signature and PCR composite. This is a **simulator**, not silicon. Its synthetic CA, test-only device enrollment and signatures are retained as a public test fixture. No secret/private key is exported.
- **17/17** fresh verifier and negative-control tests passed. Read-only appraisal explicitly reports `acceptedOnce:false` and `challengeConsumed:false`. Exclusive verifier ledger acceptance rejects replay. Neither test nor hardware-mode appraisal is exact process execution proof.

Files: `src/tpm-enrollment.js`, `src/tpm-gatebreak-simulator.py`, `test/tpm-gatebreak.test.js`, `evidence/gatebreak/tpm/`. Historical hardware-signing evidence remains in `evidence/ascension/tpm-v09/`.

## Trust boundary and explicit operation

The hardware mode has no bundled trust roots and is fail-closed until a verifier operator provides independently sourced OEM root fingerprints **separate from** the pinned deployment policy. Each configured self-signed CA must be in that registry; the expected device EK cert hash, approved RSA signing receipt key pin, and measured PCR0/2/4/7 values must be in the external policy. All trusted and intermediate certs/leaf must be valid for the entire short policy lifetime. OpenSSL checks an explicit strict chain, endorsement-key EKU, RSA2048 with key encipherment, and offline CRLs (including expiry spanning policy and chain-wide revocation); no ambient root store. No unsupported RSA/ECC variants/cert formats are silently accepted.

An enrollment authority generates a fresh credential encrypted for the certified EK and exact SHA256 AK Name, retains only its hash in a private challenge ledger, then requires proof of activation before signing a short-lived enrollment. This tests possession of the AK on the same TPM as the endorsed EK, under the assumed honest TPM/OEM/authority model. The authority's signing key is separately trusted and must remain private. A malicious or compromised enrollment authority, OEM, trust registry or policy administrator can undermine this assurance; no claim of universal hardware authenticity. Revoked records, stale policy/ticket/CRL, wrong AK, unapproved session signer, mismatched quote challenge, proof, output or PCR are rejected.

Use explicit paths and verifier-controlled parameters. Never load trusted policy, policy hash, deployment mode, OEM root pins, expected ticket, or signer pin from claimant evidence. Production time must be local/trusted (do not allow a claimant-supplied historical verification time). Read-only appraisal:

```js
const E = require('./src/tpm-enrollment');
const v = E.appraiseEnrolled(quote, receipt, expectedTicket, signerPin,
  enrolledAK, trustPolicy, externallyPinnedPolicyHash, 'hardware',
  Date.now(), independentlyInstalledManufacturerRootPins);
```

One-time consumption:

```js
const v = E.verifyEnrolled(quote, receipt, expectedTicket, signerPin,
  enrolledAK, trustPolicy, externallyPinnedPolicyHash, 'hardware',
  existingPrivateReplayLedger, Date.now(), independentlyInstalledManufacturerRootPins);
```

Explicit authority enrollment (only with approved real device material; never automatically provision the Windows test device):

```js
const challenge = E.begin(candidate, trustPolicy, externallyPinnedPolicyHash,
  'hardware', existingPrivateEnrollmentLedger, Date.now(), manufacturerPins);
// Device uses supported TPM2_ActivateCredential on its authorized EK+AK.
const enrolledAK = E.finish(response, trustPolicy, externallyPinnedPolicyHash,
  'hardware', existingPrivateEnrollmentLedger, authorityPrivateKey,
  Date.now(), manufacturerPins);
```

A candidate contains a pseudonymous enrolled device ID, authorized EK certificate and intermediate path, public AK area, qualified name. No endorsement identifiers were collected from the Windows test device. This can use a deployment where the owner has already established independent OEM trust and an authorized AK with credential activation and quote capability. On Windows this may require separately authorized provisioning of a supported AIK/certificate or organizational device-health attestation; neither provisioning nor sharing device boot/identity data with an external service was authorized here. Ordinary ephemeral PCP signing alone cannot substitute. The gate remains closed on physical quote until that deployment prerequisite exists.

## Reproduce the test, not a hardware claim

`node --test test/tpm-gatebreak.test.js` re-appraises only the historical simulator fixture at its recorded **test** timestamp, with explicit **test** mode. This time override is for a frozen fixture, not live validation. The fixture's physical receipt originates from v0.9 and is used as data for the simulation; it is not evidence that a physical quote occurred. The simulator's EK certificate is synthetic and has no hardware trust significance. See simulator source for fresh protocol run. OpenSSL and the supported upstream libtpms are local test prerequisites. Production hardware validation remains untested.

A PCR quote measures an approved platform state, and the quote's qualifying data binds a fresh challenge and signed result. This still does not establish that the quoted binary actually executed or that a result was produced by the measured process. Stronger exact-execution proof requires a separately justified measured launch/TEE and execution measurement architecture (or verifiable computation), not merely an AK and PCRs.

## Supported API references

- Microsoft [NCryptCreateClaim](https://learn.microsoft.com/en-us/windows/win32/api/ncrypt/nf-ncrypt-ncryptcreateclaim)
- Microsoft [Windows SDK ncrypt.h](https://github.com/microsoft/win32metadata/blob/main/generation/WinSDK/RecompiledIdlHeaders/um/ncrypt.h)
- Microsoft [device health attestation and AIK trust](https://learn.microsoft.com/en-us/windows/security/operating-system-security/system-security/protect-high-value-assets-by-controlling-the-health-of-windows-10-based-devices)
- Microsoft [HealthAttestation CSP](https://learn.microsoft.com/en-us/windows/client-management/mdm/healthattestation-csp)
- Microsoft [attestation protocol](https://learn.microsoft.com/en-us/azure/attestation/virtualization-based-security-protocol)
- Microsoft [TPM key attestation trust methods](https://learn.microsoft.com/en-us/openspecs/windows_protocols/ms-wcce/adc2aab5-701b-4f91-9dc0-5615543712bf)
