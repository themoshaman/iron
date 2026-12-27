'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),S=require('../src/synthesize'),I=require('../src/iron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),read=name=>fs.readFileSync(path.join(root,'examples/synthesis',name+'.iron'),'utf8');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
function withTemp(fn){const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-synth-test-'));try{return fn(d);}finally{fs.rmSync(d,{recursive:true,force:true});}}
test('synthesize square from mathematical output contract and budgets; deterministically rerun proof',()=>{
  const spec=read('score'),a=S.synthesize(spec),b=S.synthesize(spec);
  assert.equal(a.status,'synthesized',a.reason);assert.deepEqual(a,b);
  assert.equal(a.evidence.finiteDomain.length,9);assert.deepEqual(a.evidence.finiteDomain.map(r=>r.value),[19,12,7,4,3,4,7,12,19]);
  assert.equal(a.evidence.requestSha256,sha(spec));assert.equal(a.evidence.sourceSha256,sha(a.source));
  assert.equal(a.evidence.checkerGuarantees[0].allocationBound,0);assert.equal(a.evidence.checkerGuarantees[0].work.degree,0);
  assert.equal(a.evidence.smt.engine,'Z3');assert.deepEqual(a.evidence.smt.properties.map(p=>p.result),['sat','unsat','unsat','unsat']);
  assert.deepEqual(I.execute(a.source+'\nemit score(4)').output,[19]);
  assert.deepEqual(a.evidence.sidecarMathematicalEnsures,['output == x*x + 3']);
});
test('inequality/disjunction specification determines max; preserve core supported ensures',()=>{
  const r=S.synthesize(read('maximum'));assert.equal(r.status,'synthesized',r.reason);assert.equal(r.evidence.finiteDomain.length,25);
  assert.match(r.source,/if /);assert.deepEqual(r.evidence.activeCompilerEnsures,['output >= a','output >= b']);
  assert.deepEqual(r.evidence.sidecarMathematicalEnsures,['output == a or output == b']);
  assert.ok(r.evidence.finiteDomain.every(row=>row.value===Math.max(...row.args)));
  assert.deepEqual(I.execute(r.source+'\nemit maximum(0,2)').output,[2]);
});
test('ambiguity and impossible schemas fail closed, with concrete witnesses',()=>{
  for(const spec of [read('ambiguous'),'synthesize fn choose(a:Int[0..2])->Int\nensure output >= a']){
    const r=S.synthesize(spec);assert.equal(r.status,'underconstrained');assert.equal(r.source,undefined);
    const {args,outputs}=r.evidence.domain.counterexample;assert.equal(outputs.length,2);
    assert.notEqual(outputs[0],outputs[1]);assert.ok(outputs.every(x=>x>=args[0]));
  }
  const x=S.synthesize('synthesize fn choose(a:Int[0..2])->Int[0..3]\nensure output == a+5');
  assert.equal(x.status,'unsatisfiable');assert.equal(x.source,undefined);assert.deepEqual(x.evidence.domain.counterexample.args,[0]);
  const impossible=S.synthesize('synthesize fn choose(a:Int[0..1])->Int[0..3]\nensure output >= 3\nensure output < 3');
  assert.equal(impossible.status,'unsatisfiable');assert.equal(impossible.source,undefined);
});
test('genuine bounded grammar exhaustion is not mathematical unsatisfiability',()=>{
  const r=S.synthesize('synthesize fn target(x:Int[0..4])->Int\nensure output == if x == 2 {1} else {if x == 4 {1} else {0}}');
  assert.equal(r.status,'grammar_exhausted');assert.equal(r.source,undefined);assert.equal(r.evidence.domain.inputTuples,5);
  assert.ok(r.evidence.grammar.attempts>100);
});
test('insufficient work budget, unsupported expressions and oversized domain withhold source',()=>{
  const tight=S.synthesize('@max_time(5) '+read('score'));
  assert.equal(tight.status,'withheld');assert.equal(tight.source,undefined);assert.match(tight.reason,/budget|work/i);
  for(const spec of ['synthesize fn f(x:Int)->Int\nensure output == x',
      'synthesize fn f(x:Int[0..1024])->Int\nensure output == x',
      'synthesize fn f(x:Int[0..4])->Int\nensure output == x/2',
      'synthesize fn f(x:Int[0..4])->Int\nensure x >= 0',
      'synthesize fn x(output:Int[0..2])->Int\nensure output==0']){
    const r=S.synthesize(spec);assert.equal(r.status,'withheld');assert.equal(r.source,undefined);
  }
});
test('CLI writes reviewable source, hash-bound proof and original request, and refuses overwrite and ambiguity',()=>withTemp(tmp=>{
  const spec=path.join(root,'examples/synthesis/score.iron'),dest=path.join(tmp,'proof');
  const args=[path.join(root,'iron.js'),'synthesize',spec,'-o',dest];
  const r=cp.spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).status,'synthesized');
  const proof=JSON.parse(fs.readFileSync(path.join(dest,'proof.json'),'utf8'));
  assert.equal(proof.sourceSha256,sha(fs.readFileSync(path.join(dest,'candidate.iron'))));
  assert.equal(proof.requestSha256,sha(fs.readFileSync(path.join(dest,'request.iron'))));
  const repeat=cp.spawnSync(process.execPath,args,{encoding:'utf8',timeout:30000});
  assert.notEqual(repeat.status,0);assert.equal(proof.sourceSha256,sha(fs.readFileSync(path.join(dest,'candidate.iron'))));
  const denied=path.join(tmp,'denied');
  const refusal=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'synthesize',path.join(root,'examples/synthesis/ambiguous.iron'),'-o',denied],{encoding:'utf8',timeout:30000});
  assert.equal(refusal.status,3);assert.equal(JSON.parse(refusal.stdout).status,'underconstrained');assert.equal(fs.existsSync(denied),false);
}));
test('optional Linux x86-64 native compile checks every input, actual binary independently executed',{skip:process.platform!=='linux'||process.arch!=='x64'},()=>withTemp(tmp=>{
  const dest=path.join(tmp,'native');
  const r=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'synthesize',path.join(root,'examples/synthesis/score.iron'),'-o',dest,'--native'],{encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,r.stderr+r.stdout);
  const report=JSON.parse(r.stdout),app=path.join(dest,'candidate.linux-x86_64'),bytes=fs.readFileSync(app);
  assert.equal(report.evidence.native.target,'linux-x86_64');assert.equal(report.evidence.native.cases,9);assert.equal(report.evidence.native.sha256,sha(bytes));
  assert.equal(bytes.subarray(0,4).toString('hex'),'7f454c46');
  for(const [x,expected] of [[-4,19],[0,3],[4,19]]){
    const run=cp.spawnSync(app,[String(x)],{encoding:'utf8'});assert.equal(run.status,0);assert.equal(run.stdout,expected+'\n');assert.equal(run.stderr,'');
  }
}));
