'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),O=require('node:os'),P=require('node:path'),C=require('node:crypto');
const E=require('../src/tpm-enrollment'),f=require('../evidence/gatebreak/tpm/simulator-enrollment.json');
const fresh=()=>structuredClone(f);
function app(x=f,mode='test',now=x.verifiedAt,roots){return E.appraiseEnrolled(x.quote,x.receipt,x.expected,x.signerPin,x.enrollment,x.policy,x.policyPin,mode,now,roots);}
function dir(t){const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-gatebreak-test-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));return d;}
function accept(d,x=f){return E.verifyEnrolled(x.quote,x.receipt,x.expected,x.signerPin,x.enrollment,x.policy,x.policyPin,'test',d,x.verifiedAt);}
const changeB64=s=>{let b=Buffer.from(s,'base64');b[b.length-1]^=1;return b.toString('base64');};
test('actual libtpms activation and quote: read-only, never physical',()=>{let v=app();A.equal(v.credentialActivationVerified,true);A.equal(v.receiptBound,true);A.equal(v.pcrPolicyMatched,true);A.equal(v.hardwareAttestation,false);A.equal(v.exactExecutionProof,false);A.equal(v.appraisalOnly,true);A.equal(v.acceptedOnce,false);A.equal(v.challengeConsumed,false);A.deepEqual(v.pcrs,[0,7]);A.equal(f.activatedCredentialOnSameTPM,true);A.equal(f.privateKeysExportedInEvidence,false);});
test('one-time acceptance refuses duplicate challenge',t=>{let d=dir(t),v=accept(d);A.equal(v.acceptedOnce,true);A.equal(v.challengeConsumed,true);A.equal(v.hardwareAttestation,false);A.throws(()=>accept(d),/EEXIST/);});
test('forged enrollment authority signature rejected',()=>{let x=fresh();x.enrollment.signature=changeB64(x.enrollment.signature);A.throws(()=>app(x),/invalid authority enrollment signature/);});
test('wrong externally trusted policy pin rejected',()=>{let x=fresh();x.policyPin='0'.repeat(64);A.throws(()=>app(x),/policy pin mismatch/);});
test('test policy cannot be promoted to hardware',()=>{A.throws(()=>app(f,'hardware'),/mode mismatch/);});
test('relabeled test policy cannot supply its own hardware trust',()=>{let x=fresh();x.policy.mode='hardware';x.policy.devices.simulator.approvedPCRs['2']='0'.repeat(64);x.policy.devices.simulator.approvedPCRs['4']='0'.repeat(64);x.policyPin=E.hashPolicy(x.policy);A.throws(()=>app(x,'hardware'),/independent manufacturer root registry/);A.throws(()=>app(x,'hardware',x.verifiedAt,['0'.repeat(64)]),/absent from independent manufacturer registry/);});
test('tampered PCR values rejected',()=>{let x=fresh();x.quote.pcrValues['7']='a'.repeat(64);A.throws(()=>app(x),/PCR policy mismatch/);});
test('tampered AK public area rejected',()=>{let x=fresh();x.quote.publicArea=changeB64(x.quote.publicArea);A.throws(()=>app(x),/unregistered quote key/);});
test('tampered TPM signature rejected',()=>{let x=fresh();x.quote.signature=changeB64(x.quote.signature);A.throws(()=>app(x),/invalid quote signature/);});
test('expected digest/output mismatch cannot consume acceptance',t=>{let x=fresh(),d=dir(t);x.expected.run.output++;A.throws(()=>accept(d,x),/run\/challenge digest mismatch/);A.deepEqual(F.readdirSync(d),[]);});
test('expired trust policy rejected',()=>{let x=fresh();A.throws(()=>app(x,'test',x.policy.expiresAt),/stale or overlong trust policy/);});
test('expired challenge rejected',()=>{let x=fresh();x.expected.expiresAt=x.verifiedAt;A.throws(()=>app(x),/expired or nonfresh/);});
test('wrong receipt signer refused separately from claimant key',()=>{let x=fresh();x.signerPin='e'.repeat(64);A.throws(()=>app(x),/signer not approved/);});
test('unknown device cannot request credential challenge',t=>{let x=fresh();x.candidate.deviceId='unknown';A.throws(()=>E.begin(x.candidate,x.policy,x.policyPin,'test',dir(t),x.verifiedAt),/unknown device/);});
test('valid certified simulator EK must match independent device pin',t=>{let x=fresh();x.policy.devices.simulator.ekCertificateSha256='1'.repeat(64);x.policyPin=E.hashPolicy(x.policy);A.throws(()=>E.begin(x.candidate,x.policy,x.policyPin,'test',dir(t),x.verifiedAt),/EK certificate pin mismatch/);});
test('invalid CRL fails closed before appraisal',()=>{let x=fresh();x.policy.crls=['-----BEGIN X509 CRL-----\ninvalid\n-----END X509 CRL-----'];x.policyPin=E.hashPolicy(x.policy);A.throws(()=>app(x),/CRL freshness/);});
test('incorrect credential secret cannot issue enrollment',t=>{let x=fresh(),d=dir(t),challenge=E.begin(x.candidate,x.policy,x.policyPin,'test',d,x.verifiedAt);const k=C.generateKeyPairSync('ed25519').privateKey;A.throws(()=>E.finish({format:'IRON-TPM-ACTIVATION-RESPONSE/1',requestId:challenge.requestId,activationSecret:Buffer.alloc(32).toString('base64')},x.policy,x.policyPin,'test',d,k,x.verifiedAt),/incorrect activation secret/);A.equal(F.readdirSync(d).filter(x=>x.endsWith('.consumed')).length,0);});
