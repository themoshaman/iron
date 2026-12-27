'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const P=require('../src/proof-binary'),R=require('../src/run-receipt');
const source='@max_alloc(0) @no_blocking_io kernel score(x:Int[0..100])->Int ensure output>=0{x*x+3}';
const keys=()=>crypto.generateKeyPairSync('ed25519');
const clone=v=>JSON.parse(JSON.stringify(v));
const ctx=()=>({audience:'nova/team',jobId:'job-004',challenge:R.challenge()});
function fixture(){
  const {binary,certificate}=P.issue(source),proofBytes=Buffer.from(JSON.stringify(certificate,null,2)+'\n');
  const key=keys(),context=ctx(),input=4,{receipt,output,effectLog}=R.run(binary,proofBytes,input,context,key.privateKey);
  const data={binary,proofBytes,input,output,effectLog,context};
  const expected=R.expectedRun(binary,proofBytes,input,output,effectLog,context);
  return {receipt,output,effectLog,data,expected,key,certificate};
}
test('signer rechecks valid proof and actually executes once, compact Ed25519 receipt verifies without running guest',()=>{
  const original=WebAssembly.Instance;let calls=0;
  let f;
  try{
    WebAssembly.Instance=function(...args){calls++;return new original(...args);};
    f=fixture();assert.equal(calls,1);
    assert.equal(f.output,19);assert.deepEqual(f.effectLog,[]);
    assert.equal(f.receipt.payload.algorithm,'Ed25519');
    assert.equal(Buffer.from(f.receipt.signature,'base64url').length,64);
    assert.ok(Buffer.byteLength(JSON.stringify(f.receipt))<1400);
    assert.equal(f.receipt.payload.digests.artifactSha256,crypto.createHash('sha256').update(f.data.binary).digest('hex'));
    assert.equal(f.receipt.payload.digests.proofSha256,crypto.createHash('sha256').update(f.data.proofBytes).digest('hex'));
    assert.deepEqual(Object.keys(f.receipt).sort(),['payload','signature']);
    assert.equal(JSON.stringify(f.receipt).includes('PRIVATE KEY'),false);
    WebAssembly.Instance=function(){throw Error('Verifier must not instantiate a guest');};
    const v=R.verify(f.receipt,f.key.publicKey,f.expected);
    assert.equal(v.status,'signature-verified');assert.equal(v.jobReexecuted,false);assert.equal(v.proofRechecked,false);
    const a=R.verifyArtifacts(f.receipt,f.key.publicKey,f.data);
    assert.equal(a.proofRechecked,true);assert.equal(a.jobReexecuted,false);
    assert.equal(R.verify(f.receipt,f.key.publicKey.export({type:'spki',format:'pem'}),f.expected).status,'signature-verified');
    assert.equal(calls,1);
  }finally{WebAssembly.Instance=original;}
});
test('wrong trusted key, private verifying key, malformed signature and payload substitution are rejected',()=>{
  const f=fixture(),other=keys();
  assert.throws(()=>R.verify(f.receipt,other.publicKey,f.expected),/signer key mismatch/);
  assert.throws(()=>R.verify(f.receipt,f.key.privateKey,f.expected),/explicit Ed25519 public key/);
  assert.throws(()=>R.verify(f.receipt,f.key.privateKey.export({type:'pkcs8',format:'pem'}),f.expected),/explicit Ed25519 SPKI public key/);
  const malformed=clone(f.receipt);malformed.signature='oops';
  assert.throws(()=>R.verify(malformed,f.key.publicKey,f.expected),/malformed Ed25519 signature/);
  const bad=clone(f.receipt);bad.payload.digests.outputSha256='0'.repeat(64);
  const expected=clone(f.expected);expected.digests.outputSha256='0'.repeat(64);
  assert.throws(()=>R.verify(bad,f.key.publicKey,expected),/invalid signature/);
  const sig=clone(f.receipt);const b=Buffer.from(sig.signature,'base64url');b[0]^=1;sig.signature=b.toString('base64url');
  assert.throws(()=>R.verify(sig,f.key.publicKey,f.expected),/invalid signature/);
  const extra=clone(f.receipt);extra.payload.attested=true;
  assert.throws(()=>R.verify(extra,f.key.publicKey,f.expected),/invalid signed payload fields/);
});
test('expected input, output, artifact, exact proof bytes and job context are explicitly checked',()=>{
  const f=fixture();
  for(const key of ['artifactSha256','proofSha256','inputSha256','outputSha256']){
    const e=clone(f.expected);e.digests[key]='1'.repeat(64);
    assert.throws(()=>R.verify(f.receipt,f.key.publicKey,e),new RegExp(key+' mismatch'));
  }
  for(const key of ['audience','jobId','challenge']){
    const e=clone(f.expected);e.context[key]=key==='challenge'?R.challenge():'other';
    assert.throws(()=>R.verify(f.receipt,f.key.publicKey,e),/context or challenge mismatch/);
  }
  const changedProofBytes=Buffer.concat([f.data.proofBytes,Buffer.from('\n')]);
  assert.throws(()=>R.verifyArtifacts(f.receipt,f.key.publicKey,{...f.data,proofBytes:changedProofBytes}),/proofSha256 mismatch/);
  assert.throws(()=>R.verifyArtifacts(f.receipt,f.key.publicKey,{...f.data,output:20}),/outputSha256 mismatch/);
  assert.throws(()=>R.verifyArtifacts(f.receipt,f.key.publicKey,{...f.data,input:5}),/inputSha256 mismatch/);
  const bin=Buffer.from(f.data.binary);bin[bin.length-1]^=1;
  assert.throws(()=>R.verifyArtifacts(f.receipt,f.key.publicKey,{...f.data,binary:bin}),/artifactSha256 mismatch/);
  assert.throws(()=>R.verify(f.receipt,f.key.publicKey,undefined),/expected receipt fields/);
});
test('verified challenge is single use in explicit in-memory nonce ledger; audience/job substitution is rejected',()=>{
  const f=fixture(),used=new Set();
  assert.match(R.verifyOnce(f.receipt,f.key.publicKey,f.expected,used).replayProtection,/consumed/);
  assert.equal(used.size,1);
  assert.throws(()=>R.verifyOnce(f.receipt,f.key.publicKey,f.expected,used),/challenge already consumed/);
  // Same challenge signed for a new job is not fresh within the same audience.
  const context={...f.data.context,jobId:'different'};
  const b=R.run(f.data.binary,f.data.proofBytes,f.data.input,context,f.key.privateKey);
  const e=R.expectedRun(f.data.binary,f.data.proofBytes,f.data.input,b.output,b.effectLog,context);
  assert.throws(()=>R.verifyOnce(b.receipt,f.key.publicKey,e,used),/challenge already consumed/);
  const fresh={...context,challenge:R.challenge()};
  const next=R.run(f.data.binary,f.data.proofBytes,f.data.input,fresh,f.key.privateKey);
  const nextE=R.expectedRun(f.data.binary,f.data.proofBytes,f.data.input,next.output,next.effectLog,fresh);
  assert.equal(R.verifyOnce(next.receipt,f.key.publicKey,nextE,used).status,'signature-verified');
  assert.equal(used.size,2);
});
test('durable nonce marker refuses same-context replay without creating marker on invalid receipt',t=>{
  const f=fixture(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-receipt-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bad=clone(f.receipt);bad.payload.digests.inputSha256='f'.repeat(64);
  assert.throws(()=>R.verifyOnceFile(bad,f.key.publicKey,f.expected,dir),/invalid signature/);
  assert.deepEqual(fs.readdirSync(dir),[]);
  const ok=R.verifyOnceFile(f.receipt,f.key.publicKey,f.expected,dir);
  assert.match(ok.replayProtection,/exclusive-create/);
  const rows=fs.readdirSync(dir);assert.equal(rows.length,1);
  assert.match(rows[0],/^[a-f0-9]{64}\.consumed$/);
  assert.throws(()=>R.verifyOnceFile(f.receipt,f.key.publicKey,f.expected,dir),/challenge already consumed/);
});
test('unsupported inputs or forged proof cannot produce a signed result or execute guest',()=>{
  const f=fixture(),original=WebAssembly.Instance;let instances=0;
  try{
    WebAssembly.Instance=function(...args){instances++;return new original(...args);};
    for(const bad of [-1,101,-2147483648,2147483648,2.5,NaN,-0,'4']){
      assert.throws(()=>R.run(f.data.binary,f.data.proofBytes,bad,f.data.context,f.key.privateKey));
    }
    const proof=clone(f.certificate);proof.permissionTree.root.capabilities=['Net'];
    assert.throws(()=>R.run(f.data.binary,Buffer.from(JSON.stringify(proof)),4,f.data.context,f.key.privateKey),/Certificate claims do not match/);
    const bin=Buffer.from(f.data.binary);bin[bin.length-1]^=1;
    assert.throws(()=>R.run(bin,f.data.proofBytes,4,f.data.context,f.key.privateKey),/Binary hash or length mismatch/);
    const other=crypto.generateKeyPairSync('ed448');assert.throws(()=>R.run(f.data.binary,f.data.proofBytes,4,f.data.context,other.privateKey),/Ed25519 private key/);
    assert.equal(instances,0);
  }finally{WebAssembly.Instance=original;}
});
test('proof duplicate-key ambiguity, receipt duplicate keys, undeclared effect data and malformed context fail closed',()=>{
  const f=fixture();
  const proof=Buffer.from('{"format":"forged",'+JSON.stringify(f.certificate).slice(1));
  assert.throws(()=>R.run(f.data.binary,proof,4,f.data.context,f.key.privateKey),/ambiguous or nonstandard proof/);
  const raw=Buffer.from(JSON.stringify(f.receipt,null,2)+'\n');
  assert.deepEqual(R.parseReceipt(raw),f.receipt);
  const duplicate=Buffer.from('{"signature":"fake",'+JSON.stringify(f.receipt).slice(1));
  assert.throws(()=>R.parseReceipt(duplicate),/ambiguous or nonstandard receipt/);
  assert.throws(()=>R.expectedRun(f.data.binary,f.data.proofBytes,4,19,[{op:'Net'}],f.data.context),/empty effect log/);
  const extra=({...f.data.context,ignored:true});
  assert.throws(()=>R.run(f.data.binary,f.data.proofBytes,4,extra,f.key.privateKey),/invalid context fields/);
  assert.throws(()=>R.run(f.data.binary,f.data.proofBytes,4,{...f.data.context,challenge:'small'},f.key.privateKey),/verifier-issued/);
});
test('compact and official pretty proof forms produce different bound receipts; authentic PEM signer accepted',()=>{
  const f=fixture(),compact=Buffer.from(JSON.stringify(f.certificate));
  const alt=R.run(f.data.binary,compact,4,f.data.context,f.key.privateKey.export({type:'pkcs8',format:'pem'}));
  assert.equal(alt.output,f.output);
  assert.notEqual(alt.receipt.payload.digests.proofSha256,f.receipt.payload.digests.proofSha256);
  assert.throws(()=>R.verify(alt.receipt,f.key.publicKey,f.expected),/proofSha256 mismatch/);
  const e=R.expectedRun(f.data.binary,compact,4,19,[],f.data.context);
  assert.equal(R.verify(alt.receipt,f.key.publicKey,e).status,'signature-verified');
});
