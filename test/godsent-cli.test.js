'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),I=require('../src/iron');
const run=(args,expected=0)=>{const r=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),...args],{cwd:root,encoding:'utf8',timeout:30000});assert.equal(r.status,expected,r.stderr||r.stdout);return r.stdout;};
const json=(args,expected=0)=>JSON.parse(run(args,expected));
const temp=t=>{const p=fs.mkdtempSync(path.join(os.tmpdir(),'iron-cli-godsent-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;};
test('v0.11 CLI keeps native wire protocol byte-compatible and legacy failure replay',()=>{
  assert.equal(run(['--version']).trim(),'0.12.0-rc.1');assert.equal(I.nativeTraceVersion,'0.4.0');
  const r=json(['replay','--json','evidence/native/failure.irontrace'],2);
  assert.equal(r.replayed,true);assert.equal(r.error.code,'ZERO');assert.equal(r.error.line,3);
});
test('certify then verify actual CLI sidecar; refuse changed artifact and overwrite',t=>{
  const folder=path.join(temp(t),'proof'),binary=path.join(folder,'kernel.wasm'),proof=path.join(folder,'kernel.ironproof.json');
  const issued=json(['certify','examples/proof-binary.iron','-o',folder]);
  assert.equal(issued.status,'issued');
  const verified=json(['verify-binary',binary,proof,'--source','examples/proof-binary.iron']);assert.equal(verified.status,'verified');assert.equal(verified.solver.result,'unsat');
  run(['certify','examples/proof-binary.iron','-o',folder],2);
  const bytes=fs.readFileSync(binary);bytes[bytes.length-1]^=1;fs.writeFileSync(binary,bytes);
  run(['verify-binary',binary,proof],2);
});
test('branch verify rollback CLI keeps original failure while alternate queue passes',t=>{
  const output=path.join(temp(t),'branch.json'),trace='evidence/queue/failure.irontrace',candidate='examples/replay-branch/queue-candidate.iron';
  const before=fs.readFileSync(path.join(root,trace));
  const b=json(['branch',trace,candidate,'-o',output]);assert.equal(b.status,'branched');assert.equal(b.alternateResult.status,'ok');assert.equal(b.effects.liveRequests,0);
  const v=json(['verify-branch',trace,output]);assert.equal(v.status,'verified');assert.equal(v.prefix.matchedFrames,14);
  const rolled=json(['rollback-branch',trace,output],2);assert.equal(rolled.error.code,'ZERO');
  assert.deepEqual(fs.readFileSync(path.join(root,trace)),before);
  run(['branch',trace,candidate,'-o',output],2);
});
test('parallel CLI matches original sequential execution and returns ordered distinct workers',()=>{
  const data=JSON.parse(fs.readFileSync(path.join(root,'examples/parallel/rows.json')));
  const r=json(['parallel','examples/parallel/score.iron','--input','examples/parallel/rows.json','--workers','4']);
  assert.equal(r.parallel.workers,4);assert.equal(new Set(r.parallel.chunks.map(c=>c.threadId)).size,4);
  assert.deepEqual(r.output,I.execute(fs.readFileSync(path.join(root,'examples/parallel/score.iron'),'utf8'),{inputs:data}).output);
});
