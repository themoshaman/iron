'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const I=require('../src/iron'),P=require('../src/pgo-live');
const root=path.resolve(__dirname,'..'),direct=path.join(root,'src/pgo-live.js');
const score=path.join(root,'examples/pgo-ascension/score.iron'),source=fs.readFileSync(score,'utf8');
const supported=process.platform==='linux'&&process.arch==='x64';
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function fixture(t,s){
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-pgo-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const f=path.join(d,'kernel.iron');fs.writeFileSync(f,s);return {d,f};
}
function run(f,commands,cli=false){
 const args=cli?[path.join(root,'iron.js'),'pgo-live',f]:[direct,f];
 const r=cp.spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',input:commands.map(c=>JSON.stringify(c)).join('\n')+'\n',timeout:90000});
 assert.equal(r.status,0,r.stderr||r.stdout);assert.equal(r.stderr,'');
 const rows=r.stdout.trim().split('\n').map(JSON.parse);
 assert.equal(rows.length,commands.length+1);assert.ok(rows.every(r=>r.pid===rows[0].pid));
 return rows;
}
test('autonomous native hot-input PGO compiles while a subsequent tick executes; publishes only if equivalent and faster, rollback retains live state',{skip:!supported},()=>{
 const trained=[...Array(508).fill(7),8,9,10,11];
 const [start,batch,during,swap,hot,cold,rolled,after,rejected]=run(score,[{batch:trained},{tick:23},{wait:true},{tick:7},{tick:13},{rollback:true},{tick:13},{tick:1001}],true);
 const domain=I.domain(source,'score').map(r=>r.value),get=x=>domain[x-1];
 const sum=xs=>String(xs.reduce((a,x)=>a+BigInt(get(x)),0n));
 assert.equal(start.event,'loaded');assert.equal(start.active,'baseline');assert.equal(start.baselineGate.cases,1000);assert.equal(start.sourceSha256,hash(source));
 assert.equal(batch.compileState,'compiling');assert.equal(batch.executedWith,'baseline');assert.equal(batch.active,'baseline');
 assert.deepEqual(batch.output,trained.map(get));assert.equal(batch.state.total,sum(trained));assert.equal(batch.profile.samples,512);
 assert.equal(batch.profile.hot[0].input,7);assert.equal(batch.profile.hot[0].count,508);assert.equal(batch.profile.hot[0].value,get(7));
 assert.equal(during.executedWith,'baseline');assert.deepEqual(during.output,[get(23)]);assert.equal(during.state.calls,513);
 assert.equal(during.stateSha256,swap.stateSha256);assert.equal(swap.state.total,sum([...trained,23]));
 assert.equal(swap.compileState,'optimized',swap.reason);assert.equal(swap.active,'optimized');assert.equal(swap.revision,1);
 assert.equal(swap.publishedAtCalls,513);assert.equal(swap.candidateGate.cases,1000);assert.equal(swap.candidateGate.outsideDomainControls,4);
 assert.equal(swap.candidateGate.referenceRowsSha256,swap.baselineGate.referenceRowsSha256);
 assert.notEqual(swap.candidate.sha256,swap.baseline.sha256);
 assert.equal(swap.candidate.profileSha256,batch.profile.profileSha256);
 assert.equal(swap.benchmark.sameOutput,true);assert.equal(swap.benchmark.rounds,5);assert.ok(swap.benchmark.speedup>=swap.benchmark.requiredSpeedup);
 assert.equal(swap.physicalGpuDispatched,false);
 assert.equal(hot.executedWith,'optimized');assert.deepEqual(hot.output,[get(7)]);
 assert.equal(cold.executedWith,'optimized');assert.deepEqual(cold.output,[get(13)]);
 assert.equal(cold.state.total,sum([...trained,23,7,13]));
 assert.equal(rolled.event,'rollback');assert.equal(rolled.active,'baseline');assert.equal(rolled.revision,2);
 assert.equal(rolled.stateSha256,cold.stateSha256);assert.equal(rolled.rollbackAvailable,false);
 assert.deepEqual(after.output,[get(13)]);assert.equal(after.executedWith,'baseline');assert.equal(after.state.calls,516);
 assert.equal(rejected.event,'rejected');assert.equal(rejected.stateSha256,after.stateSha256);assert.equal(rejected.revision,after.revision);
});
test('uniform observed profile does not stage hot specialization; invalid batch and unavailable rollback are atomic',{skip:!supported},t=>{
 const {f}=fixture(t,'kernel work(x:Int[1..1024])->Int { x*2 }\n');const vals=Array.from({length:512},(_,i)=>i+1);
 const [start,batch,status,bad,rollback]=run(f,[{batch:vals},{status:true},{batch:[1,1025,2]},{rollback:true}]);
 assert.equal(batch.compileState,'collecting');assert.match(batch.reason,/no dominant input/);assert.equal(batch.candidate,null);assert.equal(batch.profile,null);
 assert.equal(batch.state.calls,512);assert.equal(batch.state.total,String(vals.reduce((a,b)=>a+b*2,0)));
 assert.equal(status.stateSha256,batch.stateSha256);assert.equal(bad.event,'rejected');assert.equal(bad.stateSha256,batch.stateSha256);
 assert.equal(rollback.event,'rejected');assert.equal(rollback.stateSha256,batch.stateSha256);assert.equal(start.active,'baseline');
});
test('native exact aggregate overflow rejects entire batch and does not alter native profile or state',{skip:!supported},t=>{
 const {f}=fixture(t,'fn f(x:Int[0..1])->Int { 9007199254740991 }\n');
 const [initial,bad,good,status]=run(f,[{batch:Array(1025).fill(0)},{tick:1},{status:true}]);
 assert.equal(bad.event,'rejected');assert.match(bad.message,/aggregate overflow/);assert.equal(bad.stateSha256,initial.stateSha256);
 assert.deepEqual(good.output,[9007199254740991]);assert.equal(good.state.calls,1);assert.equal(good.state.total,'9007199254740991');
 assert.equal(status.profile,null);
});
test('source front gate rejects reachable trap, unsafe expression, excessive domain, effects, extra declarations and unsupported calls',()=>{
 for(const s of [
  'fn f(x:Int[0..3])->Int { 9/x }',
  'fn f(x:Int[1..3])->Int { x*9007199254740991 }',
  'fn f(x:Int[0..20000])->Int { x }',
  'fn f(x:Int[0..3],y:Int[0..3])->Int { x+y }',
  'fn f(x:Int)->Int { x }',
  'fn f(x:Int[0..3])->Int { x }\nemit 4',
  'fn f(x:Int[0..3])->Int { abs(x) }',
  'use Clock.now fn f(x:Int[0..3])->Int { now() }'
 ])assert.throws(()=>P.lower(s),undefined,s);
 const a=P.lower('fn f(x:Int[-5..5])->Int { if x >= 0 { x*2 } else { -x } }');
 assert.deepEqual(a.rows,[5,4,3,2,1,0,2,4,6,8,10]);
});
test('independent native equivalence gate detects deliberately wrong cold value and out-of-domain guard',{skip:!supported},t=>{
 const {d}=fixture(t,'fn f(x:Int[0..2])->Int {x*3}');
 const python=require('../src/import-c').python,manifest=path.join(d,'manifest.json');
 fs.writeFileSync(manifest,JSON.stringify(P.lower('fn f(x:Int[0..2])->Int {x*3}')));
 const code=`import sys, json, pathlib, importlib.util
spec=importlib.util.spec_from_file_location('pgo_host',sys.argv[1]);p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
s=json.loads(pathlib.Path(sys.argv[2]).read_text());work=pathlib.Path(sys.argv[2]).parent
for n,c in enumerate(['#include <stdint.h>\\nint64_t iron_pgo_kernel(int64_t x){return x==2?7:x*3;}','#include <stdint.h>\\nint64_t iron_pgo_kernel(int64_t x){return x*3;}']):
    f=work/('wrong'+str(n)+'.c');d=work/('wrong'+str(n)+'.so')
    f.write_text(c.replace('int64_t iron_pgo_kernel','__attribute__((visibility("default"))) int64_t iron_pgo_kernel'))
    p.compile_shared('gcc',f,d)
    lib,fn=p.loaded(d)
    try:p.verify_native(fn,s)
    except ValueError as e:print(str(e))
    else:raise RuntimeError('invalid candidate was accepted')
`;
 const r=cp.spawnSync(python,['-I','-B','-c',code,path.join(root,'src/pgo-host.py'),manifest],{encoding:'utf8',timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/full-domain equivalence failed at input 2/);assert.match(r.stdout,/outside-domain sentinel failed/);
});

test('explicit benchmark-policy negative control withholds a verified candidate below speedup gate without changing native state',{skip:!supported},t=>{
 const {d}=fixture(t,'fn f(x:Int[0..2])->Int {x*3}');
 const python=require('../src/import-c').python,manifest=path.join(d,'manifest.json');
 fs.writeFileSync(manifest,JSON.stringify(P.lower('fn f(x:Int[0..2])->Int {x*3}')));
 // This measures the controller decision, not speed. The actual compiled
 // candidate and actual full-domain gate remain in place; deliberately inject
 // a below-threshold benchmark decision to avoid hardware timing flakiness.
 const code=`import sys,json,pathlib,importlib.util
spec=importlib.util.spec_from_file_location('pgo_host',sys.argv[1]);p=importlib.util.module_from_spec(spec);spec.loader.exec_module(p)
m=pathlib.Path(sys.argv[2]);s=json.loads(m.read_text());h=p.Host(s,m.parent)
try:
    h.measure_versions=lambda a,b:{'speedup':1.0,'requiredSpeedup':p.MIN_SPEEDUP,'testDouble':True}
    first=h.command({'batch':[1]*512});end=h.command({'wait':True})
    print(json.dumps({'first':first,'end':end}))
finally:h.close()
`;
 const q=cp.spawnSync(python,['-I','-B','-c',code,path.join(root,'src/pgo-host.py'),manifest],{encoding:'utf8',timeout:60000});
 assert.equal(q.status,0,q.stderr);const {first,end}=JSON.parse(q.stdout);
 assert.equal(end.compileState,'withheld');assert.equal(end.active,'baseline');assert.equal(end.revision,0);
 assert.equal(end.stateSha256,first.stateSha256);assert.equal(end.candidateGate.cases,3);
 assert.equal(end.benchmark.testDouble,true);assert.match(end.reason,/measured speedup gate/);
});
