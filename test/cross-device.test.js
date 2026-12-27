'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),
  os=require('node:os'),C=require('node:crypto'),cp=require('node:child_process');
const R=require('../src/cross-device'),P=require('../src/native-proof-portable');
const sha=x=>C.createHash('sha256').update(x).digest('hex');
const canonical=x=>Array.isArray(x)?'['+x.map(canonical).join(',')+']':
  x!==null&&typeof x==='object'?'{' + Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}':JSON.stringify(x);
const digest=x=>sha(Buffer.from(canonical(x),'utf8'));
const sign=(role,payload,key)=>C.sign(null,Buffer.from('IRON/CROSS-DEVICE/'+role+'/1\0'+canonical(payload),'utf8'),key).toString('base64url');
const keypair=()=>C.generateKeyPairSync('ed25519'),clone=x=>JSON.parse(JSON.stringify(x));
const prefix=path.join(__dirname,'../evidence/v06');
function fixture(){
  // Protocol-control-only synthetic worker/authority signatures over a
  // preexisting v0.6 verified PE; these are not real run evidence. Real v0.7
  // cross-machine launch is separately recorded with actual public keys.
  const binary=fs.readFileSync(path.join(prefix,'native-proof-windows/kernel.exe')),
    manifestBytes=fs.readFileSync(path.join(prefix,'native-proof-windows/kernel.nativeproof.json')),
    verificationBytes=fs.readFileSync(path.join(prefix,'native-proof-windows-verify.json')),
    launcherBytes=Buffer.from('# Protocol test fixture; never launched\n');
  const old=JSON.parse(manifestBytes),i=P.inspect(binary),authority=keypair(),worker=keypair();
  const context={audience:'test-worker',jobId:'test-only-not-live',challenge:R.challenge()};
  const expected={binary,manifestBytes,verificationBytes,launcherBytes,context,fixedInput:5,expectedExit:28};
  const job={target:'windows',nativeFormat:'PE32+',profile:'windows-fixed-input-external-appcontainer-no-caps',fixedInput:5,expectedExit:28};
  const digests={artifactSha256:sha(binary),externalManifestSha256:sha(manifestBytes),
    embeddedManifestSha256:sha(binary.subarray(i.section.offset,i.section.offset+i.section.rawSize)),
    verificationReceiptSha256:sha(verificationBytes),launcherSha256:sha(launcherBytes),
    sourcePermissionTreeSha256:digest(old.sourceProof.permissionTree)};
  const tp={format:'IRON-NATIVE-JOB-TICKET/1',algorithm:'Ed25519',authorityKeySha256:R.keyId(authority.publicKey),workerKeySha256:R.keyId(worker.publicKey),
    context,job,artifactBytes:binary.length,sourceSha256:old.sourceProof.sourceSha256,digests};
  const ticket={payload:tp,signature:sign('TICKET',tp,authority.privateKey)};
  const evidence={format:'IRON-WINDOWS-LAUNCH/1',artifactSha256:digests.artifactSha256,artifactBytes:binary.length,isAppContainer:1,
    capabilityCount:0,profileSidMatches:true,pid:1,exit:28,cleanup:true,startedUtc:'2000-01-01T00:00:00.000Z',finishedUtc:'2000-01-01T00:00:00.001Z',
    effectLog:['profile-created','folder-acl-applied','child-created-suspended','token-verified','child-resumed','actual-exit-observed','profile-deleted','folder-removed'],
    externalAppContainer:true,enforcement:false,profileCreated:true,profileDeleted:true,dedicatedFolderRemoved:true};
  const raw=Buffer.from(JSON.stringify(evidence)+'\n');
  const rp={format:'IRON-NATIVE-JOB-RECEIPT/1',algorithm:'Ed25519',ticketSha256:digest(ticket),workerKeySha256:tp.workerKeySha256,context,job,
    actualExit:28,artifactDigests:digests,launcherReceiptSha256:sha(raw),observedEffectLogSha256:digest(evidence.effectLog),
    issuerStagingRemoved:true,nativeSelfEnforcement:false};
  const receipt={payload:rp,signature:sign('RECEIPT',rp,worker.privateKey),launcherEvidenceBase64:raw.toString('base64')};
  return {ticket,receipt,expected,authority,worker,evidence};
}
function verify(f,t=f.ticket,r=f.receipt,e=f.expected,ledger){return R.verifyReceipt(t,r,f.authority.publicKey,f.worker.publicKey,e,ledger);}
test('test-only independently signed fixture verifies both trusted keys and all hashes without launching a process',()=>{
  const f=fixture(),orig=cp.spawnSync;
  try{
    cp.spawnSync=()=>{throw Error('offline verifier must not spawn process');};
    assert.equal(R.verifyTicket(f.ticket,f.authority.publicKey,f.worker.publicKey,f.expected).t.job.expectedExit,28);
    const v=verify(f);
    assert.equal(v.status,'signed-native-execution-evidence-verified');assert.equal(v.actualExit,28);
    assert.equal(v.jobReexecuted,false);assert.equal(v.nativeSelfEnforcement,false);
  }finally{cp.spawnSync=orig;}
});
test('modified ticket, wrong authority/worker, substituted artifact/manifest/verification/launcher and context all refuse',()=>{
  const f=fixture(),t=clone(f.ticket);
  t.payload.digests.artifactSha256='f'.repeat(64);assert.throws(()=>verify(f,t),/invalid TICKET signature/);
  assert.throws(()=>R.verifyTicket(f.ticket,keypair().publicKey,f.worker.publicKey,f.expected),/authority or worker key mismatch/);
  assert.throws(()=>R.verifyTicket(f.ticket,f.authority.publicKey,keypair().publicKey,f.expected),/authority or worker key mismatch/);
  for(const k of ['manifestBytes','verificationBytes','launcherBytes']){
    const e={...f.expected,[k]:Buffer.concat([f.expected[k],Buffer.from('\n')])};
    assert.throws(()=>verify(f,f.ticket,f.receipt,e),/ticket material digest mismatch/);
  }
  const b=Buffer.from(f.expected.binary);b[1024]^=1;
  assert.throws(()=>verify(f,f.ticket,f.receipt,{...f.expected,binary:b}),/verification|digest|manifest/);
  for(const e of [{...f.expected,fixedInput:6},{...f.expected,expectedExit:29},
    {...f.expected,context:{...f.expected.context,challenge:R.challenge()}}])
    assert.throws(()=>verify(f,f.ticket,f.receipt,e),/expected challenge, fixed input or exit mismatch/);
});
test('even a trusted test worker cannot misstate token, exit, cleanup or omit lifecycle observations',()=>{
  const f=fixture();
  for(const alter of [e=>e.isAppContainer=0,e=>e.capabilityCount=1,e=>e.exit=29,e=>e.cleanup=false,e=>e.profileDeleted=false,
    e=>e.effectLog=e.effectLog.filter(x=>x!=='token-verified'),e=>e.enforcement=true,e=>e.artifactSha256='0'.repeat(64)]){
    const evidence=clone(f.evidence);alter(evidence);
    const raw=Buffer.from(JSON.stringify(evidence)+'\n'),r=clone(f.receipt);
    r.launcherEvidenceBase64=raw.toString('base64');r.payload.launcherReceiptSha256=sha(raw);
    r.payload.observedEffectLogSha256=digest(evidence.effectLog);r.signature=sign('RECEIPT',r.payload,f.worker.privateKey);
    assert.throws(()=>verify(f,f.ticket,r),/launcher lacks matching|incomplete ordered/);
  }
});
test('mutated receipt signature, evidence bytes and ambiguous duplicate JSON fail closed',()=>{
  const f=fixture(),r=clone(f.receipt);
  r.payload.observedEffectLogSha256='4'.repeat(64);assert.throws(()=>verify(f,f.ticket,r),/invalid RECEIPT signature/);
  const bad=clone(f.receipt);bad.launcherEvidenceBase64=Buffer.from('{}').toString('base64');
  assert.throws(()=>verify(f,f.ticket,bad),/launcher evidence digest mismatch/);
  const raw=Buffer.from('{"exit":99,'+JSON.stringify(f.evidence).slice(1));
  const ambiguous=clone(f.receipt);ambiguous.launcherEvidenceBase64=raw.toString('base64');ambiguous.payload.launcherReceiptSha256=sha(raw);
  ambiguous.signature=sign('RECEIPT',ambiguous.payload,f.worker.privateKey);
  assert.throws(()=>verify(f,f.ticket,ambiguous),/ambiguous or nonstandard launcher evidence/);
});
test('ticket-bound constant expected DWORD must match certified arithmetic, even with trusted authority signature',()=>{
  const f=fixture(),t=clone(f.ticket);
  t.payload.job.expectedExit=29;t.signature=sign('TICKET',t.payload,f.authority.privateKey);
  assert.throws(()=>R.verifyTicket(t,f.authority.publicKey,f.worker.publicKey,{...f.expected,expectedExit:29}),/expected exit does not match certified source arithmetic/);
});
test('verification challenge is consumed exactly once in durable verifier ledger, invalid receipt cannot consume',t=>{
  const f=fixture(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'orbit-verifier-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const r=clone(f.receipt);r.payload.observedEffectLogSha256='0'.repeat(64);
  assert.throws(()=>verify(f,f.ticket,r,f.expected,dir),/invalid RECEIPT signature/);
  assert.deepEqual(fs.readdirSync(dir),[]);
  assert.match(verify(f,f.ticket,f.receipt,f.expected,dir).replayProtection,/consumed/);
  assert.equal(fs.readdirSync(dir).length,1);
  assert.throws(()=>verify(f,f.ticket,f.receipt,f.expected,dir),/challenge already consumed/);
});
test('host issuer does not allow simulated Linux runs or provide arbitrary evidence-signing API',{skip:process.platform==='win32'},()=>{
  const f=fixture();
  assert.throws(()=>R.execute(f.ticket,f.authority.publicKey,f.worker.privateKey,f.expected,{}),/Windows-only/);
  assert.equal(typeof R.signEvidence,'undefined');
});
