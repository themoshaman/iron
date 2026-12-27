'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const Orbit=require('../src/orbit');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const json=o=>Buffer.from(JSON.stringify(o,null,2)+'\n');
const host=process.platform==='linux'&&process.arch==='x64';
function temp(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-orbit-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
test('actual SQLite query yields 2049 fixed synthetic input rows bound to portable request and source',t=>{
  const d=path.join(temp(t),'prepared'),p=Orbit.prepare(d);
  const bytes=fs.readFileSync(path.join(d,'request.json')),r=Orbit.inspectRequest(bytes);
  assert.equal(p.requestSha256,sha(bytes)); assert.equal(p.dbSha256,sha(fs.readFileSync(path.join(d,'dataset.sqlite'))));
  assert.equal(p.rows,2049);assert.equal(new Set(r.inputs.rows).size,2049);assert.equal(Math.min(...r.inputs.rows),-1024);assert.equal(Math.max(...r.inputs.rows),1024);
  const rows=JSON.parse(fs.readFileSync(path.join(d,'rows.json'))).rows;
  assert.equal(p.rowsSha256,sha(JSON.stringify(rows)));assert.deepEqual(rows.map(x=>x.input),r.inputs.rows);
  const wrong=structuredClone(r);wrong.inputs.rows.reverse();wrong.inputsSha256=sha(JSON.stringify(wrong.inputs.rows));
  assert.throws(()=>Orbit.inspectRequest(json(wrong)),/row order/);
  const edited=structuredClone(r); edited.source=edited.source.replace('+ 3','+ 4');edited.sourceSha256=sha(edited.source);
  assert.throws(()=>Orbit.inspectRequest(json(edited)),/source\/hash/);
  assert.throws(()=>Orbit.prepare(d),/new output directory/);
});

test('real scoring route exact parity, request/output tamper and fabricated GPU receipt refusal',async t=>{
  const base=temp(t),dir=path.join(base,'prepared');
  Orbit.prepare(dir);const request=fs.readFileSync(path.join(dir,'request.json'));
  const actual=await Orbit.score(request,{workers:2}),receipt=json(actual),pin=sha(receipt);
  const v=Orbit.pinScore(request,receipt,pin);
  assert.equal(v.rowCount,2049);assert.equal(v.output.reduce((a,b)=>a+b,0),716882947);
  const wrongOutput=structuredClone(actual);wrongOutput.report.output[0][10]++;
  wrongOutput.outputSha256=sha(JSON.stringify(wrongOutput.report.output[0]));
  assert.throws(()=>Orbit.verifyScoreReceipt(request,wrongOutput),/independently replayed CPU/);
  const wrongRequest=structuredClone(actual);wrongRequest.challenge='0'.repeat(64);
  assert.throws(()=>Orbit.verifyScoreReceipt(request,wrongRequest),/does not bind request/);
  const fake=structuredClone(actual),d=fake.report.dispatch;
  Object.assign(d,{selectedBackend:'gpu',hardwareGpuDispatched:true,adapter:'native OpenCL host',
    gpuAttempted:true,gpuProbe:true,cpuReferenceParity:true,outputSha256:fake.outputSha256,devices:['invented GPU'],
    stats:{gpu:{devices:['invented GPU'],transferBytes:16392,cached:1,hits:0}}});
  // A correct mathematical result plus fabricated device metadata is not a
  // hardware proof. Even internally plausible metadata cannot replace a
  // separately observed receipt hash.
  assert.throws(()=>Orbit.pinScore(request,json(fake),pin),/out-of-band SHA-256/);
  assert.throws(()=>Orbit.pinScore(request,receipt),/out-of-band SHA-256/);
  if(v.backend==='cpu')assert.throws(()=>Orbit.pinScore(request,receipt,pin,true),/hardware-scoring/);
  const testDouble=structuredClone(actual);testDouble.report.dispatch.selectedBackend='gpu-test-double';
  assert.throws(()=>Orbit.verifyScoreReceipt(request,testDouble),/test double/);
  assert.equal(v.reportedGPU,v.backend==='gpu');
});

test('actual end-to-end SQLite -> score -> seccomp trap -> branch -> cluster rollback -> signed final projection',{skip:!host,timeout:180000},async t=>{
  const base=temp(t),prepared=path.join(base,'prepared'),output=path.join(base,'output'),scorePath=path.join(base,'score.json');
  const p=Orbit.prepare(prepared),request=fs.readFileSync(path.join(prepared,'request.json'));
  const score=await Orbit.score(request,{workers:2}),bytes=json(score);fs.writeFileSync(scorePath,bytes);
  const pair=crypto.generateKeyPairSync('ed25519'),other=crypto.generateKeyPairSync('ed25519');
  const opts={signerPrivate:pair.privateKey,trustedPublic:pair.publicKey,trustedReceiptSha256:sha(bytes)};
  await assert.rejects(Orbit.finish(prepared,scorePath,output,{...opts,trustedReceiptSha256:'0'.repeat(64)}),/out-of-band SHA-256/);
  assert.equal(fs.existsSync(output),false);
  await assert.rejects(Orbit.finish(prepared,scorePath,output,{...opts,trustedPublic:other.publicKey}),/signer does not match/);
  assert.equal(fs.existsSync(output),false);
  const result=await Orbit.finish(prepared,scorePath,output,opts);
  assert.equal(result.status,'complete');assert.equal(result.summary.rows,2049);assert.equal(result.summary.scoreSum,716882947);
  assert.equal(result.summary.scoreBackend,score.report.dispatch.selectedBackend);
  assert.equal(result.summary.recovery.traceBytes,206);assert.equal(result.summary.recovery.nativeCases,2048);
  assert.equal(result.summary.recovery.preserved,992);assert.equal(result.summary.recovery.repaired,32);
  assert.equal(result.summary.queue.passed,0);assert.equal(result.summary.queue.total,0);
  assert.equal(result.summary.clusterEpoch,4);assert.equal(result.summary.remainingRows,0);
  assert.equal(result.verification.artifactCount,23);assert.equal(result.verification.signatureVerified,true);
  assert.equal(result.verification.remoteHardwareAttestation,false);assert.equal(result.verification.projectionReexecuted,false);
  assert.equal(sha(fs.readFileSync(path.join(prepared,'dataset.sqlite'))),p.dbSha256,'origin DB is unchanged');
  const check=()=>Orbit.verifyBundle(output,pair.publicKey,p.requestSha256,sha(bytes));
  const wrongKey=()=>Orbit.verifyBundle(output,other.publicKey,p.requestSha256,sha(bytes));
  assert.throws(wrongKey,/signer\/assertion mismatch/);
  assert.throws(()=>Orbit.verifyBundle(output,pair.publicKey,'0'.repeat(64),sha(bytes)),/expected request\/scoring receipt/);
  const manifestPath=path.join(output,'pipeline-manifest.json'),original=fs.readFileSync(manifestPath),m=JSON.parse(original);
  m.payload.summary.remainingRows=1;fs.writeFileSync(manifestPath,json(m));
  assert.throws(check,/signature invalid/);
  fs.writeFileSync(manifestPath,original);
  const artifact=path.join(output,'sqlite-results.json'),origin=fs.readFileSync(artifact);fs.appendFileSync(artifact,' ');
  assert.throws(check,/artifact hash\/size mismatch/);fs.writeFileSync(artifact,origin);
  assert.equal(check().status,'verified');
});
