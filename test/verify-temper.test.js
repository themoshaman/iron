'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),O=require('node:os'),P=require('node:path'),S=require('node:child_process');
const V=require('../src/verify-forge'),I=require('../src/iron');
function temp(t){const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-temper-verify-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));return d;}
const proof='fn inc(x:Int[0..10])->Int{x+1}\nfn score(x:Int[0..10])->Int ensure output>=0{inc(x)}';
function withEnv(values,fn){const old=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));try{for(const [k,v] of Object.entries(values))if(v===undefined)delete process.env[k];else process.env[k]=v;return fn();}finally{for(const [k,v] of Object.entries(old))if(v===undefined)delete process.env[k];else process.env[k]=v;}}
test('signed zero follows interpreter semantics with and without cache',t=>{
 const s='input x:Int\nverify "zero" {x==0}\nemit x',cacheDir=temp(t),opt={testMode:'run',inputs:{x:-0}};
 A.equal(I.execute(s,{mode:'run',inputs:{x:-0}}).status,'ok');
 const a=V.verify(s,opt),b=V.verify(s,{...opt,cacheDir}),c=V.verify(s,{...opt,inputs:{x:0},cacheDir});
 A.equal(a.status,'ok');A.deepEqual(a.tests.report.output,[0]);A.equal(b.tests.cache,'miss');A.equal(c.tests.cache,'hit');A.deepEqual(c.tests.report.output,[0]);
});
test('loaded compiler change refuses stale process instead of publishing stale cache',t=>{
 const d=temp(t),root=P.resolve(__dirname,'..');
 for(const f of ['src/verify-forge.js','src/iron.js','src/checks.js','src/complexity.js','src/effect-pass.js','src/effect-sparse-pass.js','src/bootstrap-guest.js','src/type-pass.js','src/lexer-pass.js','src/parser-pass.js','src/refinement-pass.js','src/resolver-pass.js','src/ownership-pass.js','src/global-pass.js','src/bootstrap-normal-guest.js','std/parser-pass.iron','std/refinement-pass.iron','std/resolver.iron','std/ownership-pass.iron','std/global-pass.iron','evidence/temper/bootstrap-fixed-point/stage2.wasm','std/effects.iron','std/effects-sparse.iron','std/type-pass.iron','std/lexer-pass.iron','std/lexer-wasm.iron','verification/ownership.py','package.json']){const q=P.join(d,f);F.mkdirSync(P.dirname(q),{recursive:true});F.copyFileSync(P.join(root,f),q);}
 const X=require(P.join(d,'src/verify-forge')),s='verify "actual" {true}',cacheDir=P.join(d,'cache');
 A.equal(X.verify(s,{cacheDir}).status,'verified');
 const compiler=P.join(d,'src/iron.js'),before=F.readFileSync(compiler,'utf8'),after=before.replace("case 'literal': return n.value;","case 'literal': return typeof n.value==='boolean'?!n.value:n.value;");
 A.notEqual(before,after);F.writeFileSync(compiler,after);
 A.throws(()=>X.verify(s,{cacheDir}),/loaded verifier\/compiler TCB changed; restart/);
 const fresh=S.spawnSync(process.execPath,['-e','const V=require(process.argv[1]);const r=V.verify(process.argv[2],{cacheDir:process.argv[3]});console.log(JSON.stringify({status:r.status,cache:r.tests.cache,error:r.tests.report.error?.code}))',P.join(d,'src/verify-forge'),s,cacheDir],{encoding:'utf8'});
 // Expanded parser detects the deliberately mutated evaluator before any cacheable result.
 A.equal(fresh.status,0,fresh.stderr);A.deepEqual(JSON.parse(fresh.stdout),{status:'error',cache:'not-cacheable',error:'PARSE_PASS'});
});
test('timeout/unknown is never persisted and later actual UNSAT is separately identified',t=>{
 const cacheDir=temp(t),s='fn f(x:Int[0..30],y:Int[0..30],z:Int[0..10])->Int ensure output>=0 { (x*y-z)*(x*y-z)+(y*z-x)*(y*z-x)+(z*x-y)*(z*x-y) }';
 const a=V.verify(s,{cacheDir,timeoutMs:1});A.equal(a.proofs[0].status,'unchecked');A.equal(a.proofs[0].solver,'unknown');A.equal(a.status,'unchecked');A.deepEqual(F.readdirSync(cacheDir),[]);
 const b=V.verify(s,{cacheDir,timeoutMs:1});A.equal(b.status,'unchecked');A.notEqual(b.proofs[0].cache,'hit');A.deepEqual(F.readdirSync(cacheDir),[]);
 // Do not demand that the timed-out hard query finish under an arbitrary
 // larger limit on a contended host. Separately prove a small control.
 const c=V.verify(proof,{cacheDir,timeoutMs:10000});A.equal(c.status,'verified');A.equal(c.proofs[0].solver,'unsat');A.equal(c.proofs[0].compilerVersion,I.version);A.match(c.proofs[0].compilerTcbSha256,/^[a-f0-9]{64}$/);A.match(c.proofs[0].solverIdentitySha256,/^[a-f0-9]{64}$/);A.notEqual(c.proofs[0].key,a.proofs[0].key);A.equal(F.readdirSync(cacheDir).length,1);
});
test('actual solver identity change invalidates proof even with identical source',t=>{
 const cacheDir=temp(t),aLib=process.env.IRON_TEST_Z3_PRIMARY||'/usr/lib/x86_64-linux-gnu/libz3.so.4',bLib=process.env.IRON_TEST_Z3_SECONDARY||'/tmp/iron-temper-venv/lib/python3.12/site-packages/z3/lib/libz3.so';
 if(!F.existsSync(aLib)||!F.existsSync(bLib)){
  // CI can require this optional gate with explicit, independently installed
  // genuine solver paths. An explicit configuration failure is not a skip.
  A.ok(!process.env.IRON_TEST_Z3_PRIMARY&&!process.env.IRON_TEST_Z3_SECONDARY,'Configured second genuine Z3 test runtime is missing.');
  t.skip('two genuine Z3 runtimes unavailable');return;
 }
 const [a,b]=[aLib,bLib].map(lib=>withEnv({IRON_Z3:lib},()=>V.verify(proof,{cacheDir})));
 for(const r of [a,b]){A.equal(r.status,'verified');A.equal(r.proofs[0].solver,'unsat');A.equal(r.proofs[0].cache,'miss');A.equal(r.proofs[0].compilerVersion,I.version);}
 A.notEqual(a.proofs[0].solverIdentitySha256,b.proofs[0].solverIdentitySha256);A.notEqual(a.proofs[0].key,b.proofs[0].key);
 A.equal(a.proofs[0].compilerTcbSha256,b.proofs[0].compilerTcbSha256);
});
test('malformed, ambiguous and imported cache payloads cannot authenticate',t=>{
 const cacheDir=temp(t),src='verify "actual" {true} emit 7',opt={cacheDir,testMode:'run'};
 const r=V.verify(src,opt),file=P.join(cacheDir,r.tests.key+'.json'),raw=F.readFileSync(file,'utf8'),env=JSON.parse(raw);
 for(const bad of ['{"record":',raw.slice(0,-1)+',"mac":"'+env.mac+'"}',JSON.stringify({...env,extra:0}),JSON.stringify({record:{...env.record,result:{status:'verified',checks:[{passed:true,cases:1,total:1}],output:[999]}},mac:env.mac})]){
  F.writeFileSync(file,bad);const next=V.verify(src,opt);A.equal(next.status,'ok');A.equal(next.tests.cache,'miss');A.deepEqual(next.tests.report.output,[7]);}
});
test('deterministic failed witness cache never survives source correction',t=>{
 const cacheDir=temp(t),src='input x:Int\nverify "positive" {x>1}',opt={cacheDir,inputs:{x:1}};
 const a=V.verify(src,opt),b=V.verify(src,opt);A.equal(a.status,'failed');A.equal(b.status,'failed');A.equal(b.tests.cache,'hit');
 const c=V.verify(src.replace('x>1','x>=1'),opt);A.equal(c.status,'verified');A.equal(c.tests.cache,'miss');A.notEqual(c.tests.key,b.tests.key);
});
test('short circuit and nested refinements are conditional, not eager SMT obligations',()=>{
 const s='fn limited(x:Int[0..3])->Int[0..6]{x*2}\nfn choose(x:Int[0..1])->Int ensure output>=0{if x==0 {0} else {if x==1 or (9007199254740991+1>0) {limited(x)} else {0}}}';
 const r=V.verify(s);A.equal(r.status,'verified');A.equal(r.proofs[0].solver,'unsat');A.deepEqual(r.proofs[0].dependencies,['choose','limited']);
 const rows=I.domain(s,'choose');A.deepEqual(rows.map(x=>x.value),[0,2]);
 const unsafe=s.replace('x==1 or','x==0 or');const bad=V.verify(unsafe);A.equal(bad.status,'error');A.equal(bad.tests.report.error.code,'PROOF');
});
test('seeded arithmetic metamorphic family independently agrees with bounded interpreter and SMT',()=>{
 let state=0x4c11db7;const rand=()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state;};
 const samples=Array.from({length:6},(_,i)=>({name:'m'+i,a:1+rand()%7,b:1+rand()%7,k:rand()%9}));
 const src=samples.map(({name,a,b,k})=>'fn '+name+'(x:Int[-4..4],y:Int[-3..3])->Int ensure output>=0{let z=x*'+a+'+y*'+b+' if x>=0 {z*z+'+k+'} else {(-z)*(-z)+'+k+'}}').join('\n');
 const r=V.verify(src);A.equal(r.status,'verified');A.equal(r.proofs.length,samples.length);A.ok(r.proofs.every(x=>x.solver==='unsat'));
 let checked=0;for(const q of samples){for(const row of I.domain(src,q.name)){const [x,y]=row.args.map(BigInt),z=x*BigInt(q.a)+y*BigInt(q.b),out=z*z+BigInt(q.k);A.equal(row.value,Number(out));checked++;}}A.equal(checked,378);
});
