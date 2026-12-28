'use strict';
const test=require('node:test'),C=require('node:crypto'),A=require('node:assert/strict'),F=require('node:fs'),O=require('node:os'),P=require('node:path');
const V=require('../src/verify-forge');
const proof='fn inc(x:Int[0..10])->Int { x+1 }\nfn score(x:Int[0..10])->Int ensure output >= 0 { if x>0 {inc(x)} else {0} }';
const source=proof+'\nverify "actual" { score(1)==2 }';
function temp(t){const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-forge-verify-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));return d;}
test('real solver, authenticated warm reuse, independent dependency invalidation',t=>{
 const cacheDir=temp(t),opts={cacheDir};
 const first=V.verify(source,opts);A.equal(first.status,'verified');A.equal(first.proofs[0].solver,'unsat');A.equal(first.proofs[0].cache,'miss');A.deepEqual(first.proofs[0].dependencies,['inc','score']);A.equal(first.tests.cache,'miss');A.equal(first.tests.report.checks[0].cases,1);
 const warm=V.verify(source,opts);A.equal(warm.proofs[0].cache,'hit');A.equal(warm.tests.cache,'hit');
 const unrelated=V.verify(source+'\nfn unrelated(x:Int)->Int {x+3}',opts);A.equal(unrelated.proofs[0].cache,'hit');A.equal(unrelated.tests.cache,'miss');
 const changed=V.verify(source.replace('x+1','x+2').replace('score(1)==2','score(1)==3'),opts);A.equal(changed.proofs[0].cache,'miss');A.notEqual(changed.proofs[0].key,first.proofs[0].key);A.equal(changed.tests.cache,'miss');
 const options=V.verify(source,{...opts,timeoutMs:2999});A.equal(options.proofs[0].cache,'miss');A.notEqual(options.proofs[0].key,first.proofs[0].key);
});
test('contract-only real solver does not pretend finite tests occurred',()=>{const r=V.verify(proof);A.equal(r.status,'verified');A.equal(r.proofCoverage,'complete');A.equal(r.tests.report.status,'not-requested');A.equal(r.tests.report.checks.length,0);});
test('unsupported division and list obligations explicitly unchecked',()=>{
 const r=V.verify('fn div(x:Int[1..3])->Int ensure output >= 0 {x/2} verify "d" {div(1)==0}');
 A.equal(r.status,'unchecked');A.equal(r.tests.report.status,'verified');A.equal(r.proofCoverage,'none');A.equal(r.proofs[0].status,'unchecked');
 const l=V.verify('fn copy(x:[Int])->[Int] ensure output.len == x.len {[y for y in x]}');
 A.equal(l.status,'unchecked');A.equal(l.tests.report.status,'not-requested');
});
test('compiler disproves bad contract and never caches it',t=>{
 const cacheDir=temp(t),src='fn bad(x:Int[0..2])->Int ensure output > 0 {x} verify "d" {bad(1)==1}';
 const r=V.verify(src,{cacheDir});A.equal(r.status,'error');A.equal(r.tests.report.error.code,'PROOF');A.deepEqual(F.readdirSync(cacheDir),[]);
});
test('deterministic run-mode test cache binds inputs, mocked execution and environment',t=>{
 const cacheDir=temp(t),src='use Clock.now\ninput n:Int\nverify "positive" {n>0}\nemit now()',opts={cacheDir,testMode:'run',inputs:{n:1},mocks:{'Clock.now':42}};
 const r=V.verify(src,opts);A.equal(r.status,'ok');A.deepEqual(r.tests.report.output,[42]);A.equal(r.tests.cache,'miss');
 const h=V.verify(src,opts);A.equal(h.tests.cache,'hit');A.deepEqual(h.tests.report.output,[42]);
 const m=V.verify(src,{...opts,mocks:{'Clock.now':43}});A.equal(m.tests.cache,'miss');A.deepEqual(m.tests.report.output,[43]);
 const n=V.verify(src,{...opts,inputs:{n:2}});A.equal(n.tests.cache,'miss');
 const old=process.env.IRON_FORGE_TEST_ONLY;try{process.env.IRON_FORGE_TEST_ONLY='changed';A.equal(V.verify(src,opts).tests.cache,'miss');}finally{if(old===undefined)delete process.env.IRON_FORGE_TEST_ONLY;else process.env.IRON_FORGE_TEST_ONLY=old;}
});
test('real or explicitly nondeterministic handlers run every invocation',t=>{
 const cacheDir=temp(t),s='use Clock.now verify "checked" {true} emit now()';let hits=0;
 const opts={cacheDir,testMode:'run',handlers:{'Clock.now':()=>++hits}};
 const a=V.verify(s,opts),b=V.verify(s,opts);A.equal(a.tests.cache,'not-cacheable');A.equal(b.tests.cache,'not-cacheable');A.deepEqual(a.tests.report.output,[1]);A.deepEqual(b.tests.report.output,[2]);A.equal(hits,2);
 const mock={cacheDir,testMode:'run',mocks:{'Clock.now':9},nondeterministic:true};A.equal(V.verify(s,mock).tests.cache,'not-cacheable');A.equal(V.verify(s,mock).tests.cache,'not-cacheable');
});
test('tampered local cache entry fails MAC and reruns actual tests',t=>{
 const cacheDir=temp(t),s='verify "actual" {true} emit 7',opts={cacheDir,testMode:'run'};
 const first=V.verify(s,opts),p=P.join(cacheDir,first.tests.key+'.json'),record=JSON.parse(F.readFileSync(p,'utf8'));
 record.record.result.output=[999];F.writeFileSync(p,JSON.stringify(record));const fresh=V.verify(s,opts);A.equal(fresh.tests.cache,'miss');A.deepEqual(fresh.tests.report.output,[7]);A.equal(V.verify(s,opts).tests.cache,'hit');
});
test('deterministic assertion failures reused as failures; runtime and effect errors never cached',t=>{
 const cacheDir=temp(t),s='verify "false" {false}',opts={cacheDir};
 for(let i=0;i<2;i++){const r=V.verify(s,opts);A.equal(r.status,'failed');A.equal(r.tests.cache,i===0?'miss':'hit');A.deepEqual(r.tests.report.checks[0].witness,{});}
 for(let i=0;i<2;i++){const r=V.verify('verify "runtime" {1/0==0}',opts);A.equal(r.status,'error');A.equal(r.tests.cache,'miss');}
 const u=V.verify('use Clock.now verify "true" {true} emit now()',{cacheDir,testMode:'run'});A.equal(u.status,'error');A.equal(u.tests.cache,'not-cacheable');
});
test('unsafe cache directory refused',t=>{const d=temp(t);F.chmodSync(d,0o755);A.throws(()=>V.verify('verify "yes" {true}',{cacheDir:d}),/private real cache directory/);});
test('solver unavailable cannot reuse or certify previously proved obligation',t=>{
 const cacheDir=temp(t),first=V.verify(source,{cacheDir});A.equal(first.proofs[0].status,'proved');
 const old=process.env.IRON_PYTHON;
 try {process.env.IRON_PYTHON=P.join(cacheDir,'missing-python');const r=V.verify(source,{cacheDir});A.equal(r.status,'unchecked');A.equal(r.proofs[0].status,'unchecked');A.equal(r.proofCoverage,'none');}
 finally{if(old===undefined)delete process.env.IRON_PYTHON;else process.env.IRON_PYTHON=old;}
});
test('run mode with neither contracts nor test assertions refuses empty success',()=>{const r=V.verify('emit 1',{testMode:'run'});A.equal(r.status,'error');A.equal(r.tests.cache,'not-requested');A.equal(r.tests.report.error.code,'EMPTY');});

test('require explicit finite tests in run mode even for contract-bearing source',()=>{const r=V.verify(proof,{testMode:'run'});A.equal(r.status,'error');A.equal(r.tests.report.error.code,'EMPTY');A.equal(r.tests.cache,'not-requested');});
test('strict-policy test guard requirement is enforced and keyed',t=>{const cacheDir=temp(t),source='verify "yes" {true}';A.equal(V.verify(source,{cacheDir,strict:false}).status,'verified');const strict=V.verify(source,{cacheDir,strict:true});A.equal(strict.status,'error');A.equal(strict.tests.report.error.code,'STRICT');A.equal(strict.tests.cache,'not-requested');const contract=V.verify(proof,{cacheDir,strict:true});A.equal(contract.status,'error');A.equal(contract.tests.report.error.code,'STRICT');A.deepEqual(contract.proofs,[]);});

test('imported cache records and attacker-supplied local key cannot authenticate',t=>{
 const source='verify "yes" {true} emit 7',cacheDir=temp(t),importDir=temp(t),opts={cacheDir,testMode:'run'};
 const a=V.verify(source,opts),file=a.tests.key+'.json',record=JSON.parse(F.readFileSync(P.join(cacheDir,file),'utf8'));
 F.copyFileSync(P.join(cacheDir,file),P.join(importDir,file));F.chmodSync(P.join(importDir,file),0o600);
 const attacker=C.randomBytes(32);F.writeFileSync(P.join(importDir,'.local-cache-key'),attacker,{mode:0o600});
 const b=V.verify(source,{...opts,cacheDir:importDir});A.equal(b.tests.cache,'miss');A.deepEqual(b.tests.report.output,[7]);
 A.equal(F.existsSync(P.join(cacheDir,'.local-cache-key')),false);
});

test('Tier2 actual CLI malformed proof/test records are misses and cannot mask the verified source verdict',async t=>{
 if(process.platform==='win32')return t.skip('Persistent Tier2 cache requires independently validated POSIX ownership.');
 const SP=require('node:child_process'),cli=P.resolve(__dirname,'../iron.js');
 const project=r=>({...r,proofs:r.proofs.map(({cache,key,...p})=>p),tests:{report:r.tests.report}});
 for(const pass of [true,false])await t.test(pass?'verified source':'failing finite assertion',sub=>{
  const d=temp(sub),src=P.join(d,'source.iron'),cacheDir=P.join(d,'cache');F.writeFileSync(src,pass?source:source.replace('score(1)==2','score(1)==3'));
  const run=(cache=true,env=process.env,expect=pass?0:1)=>{const p=SP.spawnSync(process.execPath,[cli,'verify',src,'--tier2','--json',...(cache?['--cache',cacheDir]:[])],{encoding:'utf8',env,timeout:30000});A.equal(p.error,undefined,p.error?.message);A.equal(p.status,expect,p.stderr||p.stdout);return JSON.parse(p.stdout);};
  const cold=run(false),prime=run();A.equal(cold.proofs[0].solver,'unsat');A.equal(cold.status,pass?'verified':'failed');A.deepEqual(project(prime),project(cold));A.equal(prime.proofs[0].cache,'miss');A.equal(prime.tests.cache,'miss');
  const warm=run();A.deepEqual(project(warm),project(cold));A.equal(warm.proofs[0].cache,'hit');A.equal(warm.tests.cache,'hit');
  for(const target of ['proof','test'])for(const kind of ['fifo','symlink-fifo','directory','oversize','truncated','bitflip','wrong-identity','nonprivate']){
   const record=P.join(cacheDir,(target==='proof'?prime.proofs[0].key:prime.tests.key)+'.json');A.ok(F.lstatSync(record).isFile());let sentinel=null;
   switch(kind){
    case 'fifo':{F.unlinkSync(record);const q=SP.spawnSync('mkfifo',['-m','600',record],{encoding:'utf8'});A.equal(q.status,0,q.stderr);break;}
    case 'symlink-fifo':{F.unlinkSync(record);sentinel=P.join(d,target+'-fifo');const q=SP.spawnSync('mkfifo',['-m','600',sentinel],{encoding:'utf8'});A.equal(q.status,0,q.stderr);F.symlinkSync(sentinel,record);break;}
    case 'directory':F.unlinkSync(record);F.mkdirSync(record,{mode:0o700});sentinel=P.join(record,'sentinel');F.writeFileSync(sentinel,'untouched',{mode:0o600});break;
    case 'oversize':F.truncateSync(record,2097153);break;
    case 'truncated':F.writeFileSync(record,'{"record":');break;
    case 'bitflip':{const r=JSON.parse(F.readFileSync(record,'utf8'));r.mac=(r.mac[0]==='0'?'1':'0')+r.mac.slice(1);F.writeFileSync(record,JSON.stringify(r));break;}
    case 'wrong-identity':{const r=JSON.parse(F.readFileSync(record,'utf8'));r.record.key='0'.repeat(64);F.writeFileSync(record,JSON.stringify(r));break;}
    case 'nonprivate':F.chmodSync(record,0o644);break;
   }
   const r=run();A.deepEqual(project(r),project(cold),target+' '+kind);A.equal(r.proofs[0].solver,'unsat');A.equal(r.proofs[0].cache,target==='proof'?'miss':'hit',target+' '+kind);A.equal(r.tests.cache,target==='test'?'miss':'hit',target+' '+kind);
   if(kind==='symlink-fifo'){A.ok(F.lstatSync(sentinel).isFIFO());F.unlinkSync(sentinel);}
   if(kind==='directory'){
    A.equal(F.readFileSync(sentinel,'utf8'),'untouched');A.ok(F.lstatSync(record).isDirectory());const again=run();A.deepEqual(project(again),project(cold));A.equal(target==='proof'?again.proofs[0].cache:again.tests.cache,'miss');
    // Remove only the test-owned directory after preserving its contents was verified.
    F.unlinkSync(sentinel);F.rmdirSync(record);const rebuilt=run();A.deepEqual(project(rebuilt),project(cold));A.equal(target==='proof'?rebuilt.proofs[0].cache:rebuilt.tests.cache,'miss');
   }
   const restored=run();A.deepEqual(project(restored),project(cold));A.equal(restored.proofs[0].cache,'hit');A.equal(restored.tests.cache,'hit');
  }
  const changedEnv=run(true,{...process.env,IRON_TIER2_MALFORMED_CONTROL:'different'});A.deepEqual(project(changedEnv),project(cold));A.equal(changedEnv.proofs[0].cache,'miss');A.equal(changedEnv.tests.cache,'miss');
  F.writeFileSync(src,(pass?source:source.replace('score(1)==2','score(1)==3')).replace('x+1','x+2').replace('score(1)==2','score(1)==3').replace('score(1)==3',pass?'score(1)==3':'score(1)==2'));
  const changedCold=run(false),changed=run();A.deepEqual(project(changed),project(changedCold));A.equal(changed.proofs[0].cache,'miss');A.notEqual(changed.proofs[0].key,prime.proofs[0].key);A.equal(changed.tests.cache,'miss');
  F.writeFileSync(src,source);const unavailable=run(true,{...process.env,IRON_PYTHON:P.join(d,'missing-python')},3);A.equal(unavailable.status,'unchecked');A.equal(unavailable.proofs[0].status,'unchecked');A.equal(unavailable.proofCoverage,'none');
 });
});
