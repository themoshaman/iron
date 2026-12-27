'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const I=require('../src/iron'),H=require('../src/heal'),pkg=require('../src/pkg'),tooling=require('../src/tooling');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const queue=()=>JSON.parse(read('evidence/queue/failure.irontrace'));
const native=()=>JSON.parse(read('evidence/native/failure.irontrace'));
const cluster=()=>JSON.parse(read('evidence/queue/cluster.irontrace'));
const error=(s,code)=>assert.equal(I.execute(s).error?.code,code);
test('finite balance contract covers every pair and shape proof covers any input length',()=>{
  const r=I.execute(read('examples/contracts/tick.iron'));
  assert.equal(r.guarantees[1].cases,10521);
  assert.match(r.guarantees[2].method,/length/);
});
test('contract disproved with concrete witness',()=>{
  const r=I.execute('fn bad(n:Int[0..3])->Int ensure output>=1 {n}');
  assert.equal(r.error.code,'PROOF');assert.match(r.error.message,/"n":0/);
});
test('overlarge and unknown domains receive no proof',()=>{
  error('fn f(x:Int)->Int ensure output>=0 {x}','PROOF');
  error('fn f(x:Int[0..20000])->Int ensure output>=0 {x}','PROOF');
});
test('filtered comprehensions cannot establish length',()=>{
  error('fn shrink(xs:[Int])->[Int] ensure output.len == xs.len { [x for x in xs if x>0] }','PROOF');
});
test('budget traverses calls, conditionals and list constructions',()=>{
  const helper='fn newList(x:Int)->[Int]{[x]} ';
  error(helper+'@max_alloc(0) fn f(x:Int)->Int{if x>0 {len(newList(x))} else {0}}','ALLOC');
  const good=I.compile(helper+'@max_alloc(1) fn f(x:Int)->Int{len(newList(x))}');
  assert.equal(good.guarantees[0].allocationBound,1);
  error(helper+'@max_alloc(1) fn f(x:Int)->Int{len(newList(x))+len(newList(x))}','ALLOC');
  error('@max_alloc(2) fn f(xs:[Int])->[[Int]]{[[x] for x in xs]}','ALLOC');
});
test('recursive budget stays unknown',()=>error('@max_alloc(0) fn f(x:Int)->Int{f(x)}','ALLOC'));
test('blocking check finds indirect disk reads',()=>{
  error('use Fs.read fn disk()->Text{read("x")} fn hidden()->Text{disk()} @no_blocking_io fn tick()->Text{hidden()}','BLOCKING');
});
test('a new effect cannot hide behind a cached signature',()=>{
  const s=I.session(),src='use Fs.read\nfn helper()->Text{"ok"}\n@no_blocking_io fn frame()->Text{helper()}';
  assert.equal(s.execute(src,{mode:'check'}).status,'checked');
  assert.equal(s.execute(src.replace('"ok"','read("x")'),{mode:'check'}).error.code,'BLOCKING');
});
test('native compact failure reconstructs stack and location',()=>{
  const t=native(),r=I.replay(t);assert.equal(r.error.code,'ZERO');
  assert.deepEqual(r.failurePoint.stack,['rate']);t.line++;assert.throws(()=>I.replay(t));
});
test('live fixture captured all five operations',()=>{
  const t=queue(),r=I.replay(t);assert.equal(r.error.code,'ZERO');
  assert.deepEqual(r.failurePoint.stack,['report','rate']);
  assert.equal(r.failurePoint.callers.at(-1).locals.route,'/empty');
  assert.equal(r.failurePoint.callers.at(-1).locals.stamp,t.events[0].value);
  assert.deepEqual(t.events.map(x=>x.request.operation),['Clock.now','Random.draw','Fs.read','Net.get','SQLite.count']);
  assert.deepEqual(r.failurePoint.locals,{passed:0,total:0});
});
test('JSON flag may precede a failing trace',()=>{
  const r=cp.spawnSync(process.execPath,['iron.js','replay','--json','evidence/queue/failure.irontrace'],{cwd:path.join(__dirname,'..'),encoding:'utf8'});
  assert.equal(r.status,2);assert.equal(JSON.parse(r.stdout).failurePoint.locals.total,0);
});
test('typed repair preserves successful inputs and replays five events',()=>{
  const t=queue(),p=H.propose(t);assert.equal(p.report.preserved,992);
  assert.equal(p.report.repaired,32);assert.equal(p.report.events,5);assert.match(p.patch,/ensure output >= 0/);
  assert.equal(p.candidate,read('evidence/queue/candidate.iron'));
});
test('repair refuses an additional unrecorded effect',()=>{
  const s=read('examples/contracts/rate.iron')+'use Clock.now emit rate(0,0) emit now()';
  assert.throws(()=>H.propose(I.capture(s).tape),/replay failed/);
});
test('repair refuses incompatible nonnegative guarantee',()=>{
  const s='fn f(x:Int[0..2])->Int{(x-2)/x} emit f(0)';
  assert.throws(()=>H.propose(I.capture(s).tape));
});
test('repair refuses unbounded or unrelated faults',()=>{
  for(const s of ['fn f(x:Int)->Int{2/x} emit f(0)','emit at([3],7)','emit 4'])
    assert.throws(()=>H.propose(I.capture(s).tape));
});
test('distributed history orders server inside network request',()=>{
  const g=H.stitch(cluster());assert.equal(g.spans.length,4);
  const send=g.frames.findIndex(f=>f.kind==='send → empty-service'),reply=g.frames.findIndex(f=>f.kind==='Net.get');
  assert.ok(send>=0&&reply>send+1);assert.equal(g.frames[send+1].span,'empty-service');
});
test('duplicate spans, missing services, wrong parent and reply mismatches are rejected',()=>{
  for(const change of [s=>s.push(s[0]),s=>s.splice(1,1),s=>s[1].parent.event=0,s=>s[1].parent.id='active',
    s=>s[1].tape.result.output[0]='99']){
    const b=cluster();change(b.spans);assert.throws(()=>H.stitch(b));
  }
});
test('compiler enforces permission source regions and rejects unscoped source',()=>{
  const s='use Net.get fn request()->Text {get("jobs")}';
  assert.throws(()=>I.compile(s,{ceilings:[{name:'math',start:0,end:s.length,allow:[]}]}),/Undeclared/);
  assert.throws(()=>I.compile(s,{ceilings:[]}),/Missing module/);
  assert.doesNotThrow(()=>I.compile(s,{ceilings:[{name:'net',start:0,end:s.length,allow:['Net']}]}));
});
test('move diagnostic identifies new binding and original move site',()=>{
  assert.match(I.execute('fn f(x:Int)->Int{\nlet next=move x\nx}').error.message,/moved into next on line 2/);
});
test('self-hosted scoped AST pass understands moves, edit sources and nested reads',()=>{
  const s='pub fn f(xs:[Int])->Int needs {} {let a=move xs let b=edit a as w{set w[0]=5} let unused=move b if true {len(unused)} else {let dead=3 7}}';
  const r=tooling.lint(s).filter(x=>x.code==='UNUSED_LOCAL');assert.equal(r.length,1);assert.match(r[0].message,/dead/);
});
test('registry rejects ambiguous or unpinned references',()=>{
  for(const url of ['file:///f','http://example.com','https://example.com?a=b','https://tester@example.com'])
    assert.throws(()=>pkg.remoteSpec({url,sha256:'1'.repeat(64)}));
  assert.throws(()=>pkg.remoteSpec({url:'https://example.com',sha256:'a'}));
});
test('independently transported traces stitch into identical causal frames',t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'stitch-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'group.irontrace');
  const report=require('../src/stitch').stitch(path.resolve(__dirname,'../evidence/queue/spans.json'),file);
  const after=JSON.parse(fs.readFileSync(file));
  assert.equal(report.spans.length,4);
  assert.deepEqual(H.stitch(after),H.stitch(cluster()));
});
