'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const I=require('../src/iron'),B=require('../src/replay-branch');
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,'..',name),'utf8'));
const queue=()=>read('evidence/queue/failure.irontrace');
const native=()=>read('evidence/native/failure.irontrace');
const repair=s=>s.replace('passed * 100 / total','if total == 0 { 0 } else { passed * 100 / total }');
test('branch real queue failure at call entry with matching 5 recorded effects and verified earlier return',()=>{
  const t=queue(),original=JSON.stringify(t),b=B.branch(t,repair(t.source)),old=I.replay(t);
  assert.equal(b.checkpoint.function,'rate');
  assert.equal(b.checkpoint.frameIndex,old.frames.length-2);
  assert.deepEqual(b.checkpoint.locals,{passed:0,total:0});
  assert.equal(b.prefix.matchedFrames,b.checkpoint.frameIndex+1);
  assert.deepEqual(b.prefix.priorTargetCalls,[{args:[3,4],value:75}]);
  assert.deepEqual(b.effects,{recorded:5,replayed:5,liveRequests:0});
  assert.deepEqual(b.tape.events,t.events);
  assert.equal(b.alternateResult.status,'ok');
  assert.equal(b.alternateResult.output[0].at(-1),0);
  assert.deepEqual(b.timeline.slice(0,b.prefix.matchedFrames),old.frames.slice(0,b.prefix.matchedFrames));
  assert.equal(JSON.stringify(t),original);
  assert.equal(I.replay(b.tape).output[0].at(-1),0);
  assert.deepEqual(B.verifyBranch(t,b),b);
  const r=B.rollback(t,b);
  assert.equal(r.error.code,'ZERO');assert.equal(r.replayed,true);
});
test('branch native compact trap with standalone candidate and roll back to original native trace',()=>{
  const t=native(),b=B.branch(t,repair(t.source));
  assert.equal(b.checkpoint.frameIndex,0);
  assert.equal(b.prefix.matchedFrames,1);
  assert.equal(b.alternateResult.status,'ok');
  assert.deepEqual(b.alternateResult.output,[0]);
  assert.deepEqual(b.effects,{recorded:0,replayed:0,liveRequests:0});
  assert.equal(I.replay(b.tape).status,'ok');
  assert.equal(B.rollback(t,b).error.code,'ZERO');
});
test('reject modifications outside selected body and incompatible signature/contract',()=>{
  const t=queue(),good=repair(t.source);
  assert.throws(()=>B.branch(t,good.replace('completed jobs out of four','changed title')),/only the selected/);
  assert.throws(()=>B.branch(t,good.replace('passed: Int[0..31]','passed: Int[0..32]')),/only the selected/);
  assert.throws(()=>B.branch(t,good.replace('-> Int {','-> Int ensure output >= 0 {')),/only the selected/);
  assert.throws(()=>B.branch(t,t.source),/unchanged/);
});
test('earlier target return cannot change while matching superficial verification frames',()=>{
  const s='fn f(x:Int[0..1])->Int { 100 / x }\nverify "positive" { f(1) > 0 }\nemit f(0)\n';
  const t=I.capture(s).tape;
  const candidate=s.replace('100 / x','if x == 0 { 0 } else { 200 / x }');
  assert.throws(()=>B.branch(t,candidate),/earlier target invocation changed/);
});
test('branch refuses transitive effects inside patched function',()=>{
  const s='use Clock.now\nfn f(x:Int[0..1])->Int { 10 / x }\nemit f(0)\n';
  const t=I.capture(s).tape;
  assert.throws(()=>B.branch(t,s.replace('10 / x','now()')),/pure bounded-Int/);
});
test('no new unrecorded downstream effect is ever executed',()=>{
  const s='use Fs.read\nfn f(x:Int[0..1])->Int { 10 / x }\nfn g()->Text { let n=f(0) read(str(n)) }\nemit g()\n';
  let calls=0;const t=I.capture(s,{handlers:{'Fs.read':()=>{calls++;return 'yes';}}}).tape;
  assert.equal(calls,0);
  assert.throws(()=>B.branch(t,s.replace('10 / x','0')),/recorded effects/);
  assert.equal(calls,0);
  assert.throws(()=>B.branch(t,s.replace('10 / x','0'),{handlers:{'Fs.read':()=>{calls++;return 'yes';}}}),/live handlers/);
  assert.equal(calls,0);
});
test('same event count but changed recorded request is refused',()=>{
  const s='use Fs.read\nfn f(x:Int[0..1])->Int { x }\nfn g()->Text { let n=f(1) read(str(n)) }\nemit g()\n';
  let calls=0;const t=I.capture(s,{handlers:{'Fs.read':()=>{calls++;return 'ok';}}}).tape;
  const old=I.replay(t),at=old.frames.findIndex(x=>x.kind==='enter f');
  assert.equal(calls,1);
  assert.throws(()=>B.branch(t,s.replace('{ x }','{ x+1 }'),{at}),/recorded effects/);
  assert.equal(calls,1);
});
test('prefix divergence from shifted coordinates refuses a branch',()=>{
  const t=queue(),patch=repair(t.source).replace('if total == 0 { 0 }','if total == 0 {\n    0 }');
  assert.throws(()=>B.branch(t,patch),/recorded effects|diverged before/);
});
test('explicit checkpoint is required for a faultless trace and must be a call entry',()=>{
  const s='fn f(x:Int[0..1])->Int { x }\nemit f(0)\n',t=I.capture(s).tape;
  assert.throws(()=>B.branch(t,s.replace('{ x }','{ x+1 }')),/explicit call-entry/);
  assert.throws(()=>B.branch(t,s.replace('{ x }','{ x+1 }'),{at:1}),/checkpoint must/);
  assert.deepEqual(B.branch(t,s.replace('{ x }','{ x+1 }'),{at:0}).alternateResult.output,[1]);
});
test('non-repairing alternate timeline is reported as a failure, never a success',()=>{
  const s='fn f(x:Int[0..1])->Int { 10 / x }\nemit f(0)\n',t=I.capture(s).tape;
  const b=B.branch(t,s.replace('10 / x','20 / x'));
  assert.equal(b.alternateResult.status,'error');assert.equal(b.alternateResult.error.code,'ZERO');
  assert.deepEqual(b.alternateResult.output,[]);
});
test('tampered parent result, branch frame, manifest and child tape fail closed',()=>{
  const t=queue(),b=B.branch(t,repair(t.source));
  const corrupt=JSON.parse(JSON.stringify(t));corrupt.result.error.message='forged';
  assert.throws(()=>B.branch(corrupt,repair(t.source)),/Trace diverged/);
  for(const alter of [
    x=>x.timeline[0].locals.passed=9,
    x=>x.effects.liveRequests=1,
    x=>x.prefix.sha256='0'.repeat(64),
    x=>x.tape.result.output[0][4]=9
  ]){
    const bad=JSON.parse(JSON.stringify(b));alter(bad);
    assert.throws(()=>B.verifyBranch(t,bad),/Branch withheld/);
    assert.throws(()=>B.rollback(t,bad),/Branch withheld/);
  }
});
test('truncated debugger history cannot establish a branch prefix',()=>{
  const s='fn f(x:Int[0..3000])->Int { x }\nverify "many calls" for n in range(0,3000) { f(n) >= 0 }\nemit f(0)\n';
  const {tape}=I.capture(s);
  assert.equal(I.replay(tape).truncated,true);
  assert.throws(()=>B.branch(tape,s.replace('{ x }','{ x+1 }'),{at:0}),/truncated frames/);
});
test('only the parsed outer body changes; comment brace outside it is not editable',()=>{
  const s='fn f(x:Int[0..1])->Int { 10 / x + width("}") } # keep } marker\n; emit f(0)\n';
  const t=I.capture(s).tape;
  const c=s.replace('10 / x + width("}")','if x==0 { 0 } else { 10 / x + width("}") }');
  assert.deepEqual(B.branch(t,c).alternateResult.output,[0]);
  assert.throws(()=>B.branch(t,c.replace('keep } marker','changed } marker')),/only the selected/);
});
