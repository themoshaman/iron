'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),{performance}=require('node:perf_hooks');
const F=require('../src/incremental-forge');
const quant=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.min(a.length-1,Math.ceil(a.length*p)-1)];
const stats=a=>({samples:a.length,medianMs:quant(a,.5),p95Ms:quant(a,.95),maxMs:Math.max(...a)});
const normalized=(w,r)=>JSON.parse(JSON.stringify({status:r.status,diagnostics:r.diagnostics.slice().sort((a,b)=>a.module.localeCompare(b.module)),failed:r.failed,blocked:r.blocked,lines:r.physicalLines,bytes:r.sourceBytes,modules:[...w.records.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([n,x])=>[n,x.summary.status,x.summary.error,x.summary.exports,x.summary.effects,x.summary.usedEffects,x.summary.deferred,x.summary.strictTypes])}));
function fixture(root,fanout,chain){
 const modules={},states={},variants={};
 const add=(n,deps,make,initial=0,opts={})=>{modules[n]={file:n+'.iron',dependencies:deps,...opts};states[n]=initial;variants[n]=make;};
 add('hub',[],(v,nonce)=>[
 'pub fn hub(x:Int[0..10])->Int needs {} {x+'+nonce+'}',
 'use Clock.now pub fn hub(x:Int[0..10])->Int needs {Clock} {x+now()}',
 'pub fn hub(x:Int[0..5])->Int needs {} {x}',
 'pub fn hub(x:Bool)->Bool needs {} {x}',
 'pub fn hub(x:Int)->Int {false}',
 null
 ][v],0,{strictTypes:true});
 for(let i=0;i<fanout;i++){
   let n='client'+i;add(n,['hub'],(v,nonce)=>[
    'pub fn '+n+'(x:Int[0..10])->Int needs {} {hub(x)+'+nonce+'}',
    'pub fn '+n+'(x:Int[0..5])->Int needs {Clock} {hub(x)}',
    'pub fn '+n+'(x:Bool)->Bool needs {} {hub(x)}',
    'pub fn '+n+'(x:Int)->Int needs {} {x}',
    'pub fn '+n+'(x:Int)->Int {false}',
    null
   ][v],0,{strictTypes:i%2===0,...(i%7===0?{allow:[]}: {})});
 }
 for(let i=0;i<chain;i++){const n='chain'+i,d=i?'chain'+(i-1):'client0';add(n,[d],(v,nonce)=>[
  'pub fn '+n+'(x:Int[0..10])->Int needs {} {'+d+'(x)+'+nonce+'}',
  'pub fn '+n+'(x:Int[0..5])->Int needs {Clock} {'+d+'(x)}',
  'pub fn '+n+'(x:Bool)->Bool needs {} {'+d+'(x)}',
  'pub fn '+n+'(x:Int)->Int needs {} {x}',
  'pub fn '+n+'(x:Int)->Int {false}',
  null
 ][v],0,{strictTypes:i%2===0});}
 add('left',['hub'],(v,nonce)=>'pub fn left(x:Int[0..10])->Int needs '+(v%2?'{Clock}':'{}')+' {hub(x)+'+nonce+'}',0);
 add('right',['hub'],(v,nonce)=>'pub fn right(x:Int[0..10])->Int needs '+(v%2?'{Clock}':'{}')+' {hub(x)+'+nonce+'}',0);
 add('diamond',['left','right'],(v,nonce)=>'pub fn diamond(x:Int[0..10])->Int needs '+(v%2?'{Clock}':'{}')+' {left(x)+right(x)+'+nonce+'}',0);
 add('standalone',[],(v,nonce)=>[
  '@replayable\npub fn standalone(x:Int)->Int needs {} {x+'+nonce+'}',
  'use Clock.now pub fn standalone(x:Int)->Int needs {Clock} {x+now()}',
  'pub fn standalone(x:Int)->Int {true}',
  'let x=[1] let y=move x emit x',
  Buffer.from([0xc3,0x28]),
  null
 ][v]);
 fs.writeFileSync(path.join(root,'iron-forge.json'),JSON.stringify({format:F.FORMAT,modules}));
 function write(n,v,nonce){states[n]=v;const text=variants[n](v,nonce),file=path.join(root,modules[n].file);if(text===null){if(fs.existsSync(file))fs.unlinkSync(file);}else fs.writeFileSync(file,text);}
 for(const n of Object.keys(modules))write(n,0,0);
 return {names:Object.keys(modules),states,write};
}
function exercise(fanout,chain,randomEdits,seed){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'iron-temper-stress-'));
 try{
  const f=fixture(root,fanout,chain),cacheDir=path.join(root,'cache'),w=new F.Workspace(root,{cacheDir});
  const latency=[],freshLatency=[],counts={},classes={},work={maxRead:0,maxChecked:0,maxBlocked:0,maxCached:0},scenarios=[];
  let edits=0,parity=0,randomSourceEdits=0;
  const fresh=()=>{const start=performance.now(),n=new F.Workspace(root,{cache:false}),r=n.full();freshLatency.push(performance.now()-start);return normalized(n,r);};
  function check(r){assert.deepEqual(normalized(w,r),fresh());parity++;}
  check(w.full());
  function run(label,batch){
   const startWrite=performance.now();for(const [n,v] of batch)f.write(n,v,edits+1);
   const writeMs=performance.now()-startWrite,start=performance.now(),r=w.delta(batch.map(x=>x[0])),ms=performance.now()-start;
   edits++;latency.push(ms);classes[label]??=[];classes[label].push(ms);
   counts[r.status]=(counts[r.status]||0)+1;for(const [a,b] of [['maxRead','sourceFilesRead'],['maxChecked','modulesChecked'],['maxBlocked','modulesBlocked'],['maxCached','modulesCached']])work[a]=Math.max(work[a],r.work[b]);
   check(r);if(label!=='random')scenarios.push({label,batch,ms,writeMs,status:r.status,work:r.work,diagnostics:r.diagnostics.length});return r;
  }
  run('hub-body',[['hub',0]]);run('hub-effect',[['hub',1]]);run('hub-restore',[['hub',0]]);
  run('hub-refinement',[['hub',2]]);run('hub-restore',[['hub',0]]);
  run('hub-signature',[['hub',3]]);run('hub-restore',[['hub',0]]);
  run('hub-missing',[['hub',5]]);run('hub-restore',[['hub',0]]);
  run('diamond-multi',[['hub',1],['left',1],['right',1],['diamond',1]]);
  run('diamond-restore',[['hub',0],['left',0],['right',0],['diamond',0]]);
  run('chain-propagation',[['client0',4]]);run('chain-restore',[['client0',0]]);
  run('invalid-encoding',[['standalone',4]]);run('encoding-restore',[['standalone',0]]);
  // Delta deliberately cannot guarantee discovery of an unreported edit.
  f.write('standalone',2,1);const hidden=w.delta([]);assert.equal(hidden.status,'checked');assert.equal(hidden.work.sourceFilesRead,0);
  const start=performance.now(),discovery=w.full(),fullDiscoveryMs=performance.now()-start;assert.equal(discovery.status,'error');check(discovery);
  run('unreported-restore',[['standalone',0]]);
  // Cross-process persistence can use old records but cannot forget a changed source.
  f.write('standalone',3,2);const reopened=new F.Workspace(root,{cacheDir}),rr=reopened.full();assert.deepEqual(normalized(reopened,rr),fresh());parity++;
  assert.equal(rr.status,'error');w.full();run('stale-cache-restore',[['standalone',0]]);
  let randomState=seed>>>0;const random=()=>{randomState^=randomState<<13;randomState^=randomState>>>17;randomState^=randomState<<5;return randomState>>>0;};
  for(let i=0;i<randomEdits;i++){
   if(i>0&&i%25===0)run('random-reset',f.names.map(n=>[n,0]));
   const k=1+random()%3,batch=[],seen=new Set();
   for(let j=0;j<k;j++){const n=f.names[random()%f.names.length];if(seen.has(n))continue;seen.add(n);let v=random()%6;if(n==='left'||n==='right'||n==='diamond')v%=2;if(v===f.states[n]&&v!==0)v=0;batch.push([n,v]);}
   randomSourceEdits+=batch.length;run('random',batch);
  }
  return {modules:f.names.length,directHubDependents:fanout+2,chainLength:chain,randomSeed:seed,randomizedBatches:randomEdits,randomSourceEdits,editBatches:edits,parityChecks:parity,counts,latency:stats(latency),byClass:Object.fromEntries(Object.entries(classes).map(([k,v])=>[k,stats(v)])),freshNoCache:stats(freshLatency),fullDiscoveryMs,staleCacheReopen:{summaryHits:rr.cache.summaryHits,summaryMisses:rr.cache.summaryMisses,status:rr.status},work,scenarios};
 }finally{fs.rmSync(root,{recursive:true,force:true});}
}
function main(){const small=exercise(12,7,1000,0x1a2b3c4d),large=exercise(500,24,4,0x99887766);return {format:'iron-temper-tier1-stress/1',node:process.version,platform:process.platform,arch:process.arch,cpu:os.cpus()[0]?.model,scope:'Tier 1 frontend only. Exact module diagnostics, exports, effects, used effects, deferred and source totals vs fresh no-cache workspace full checks. No proof or execution.',small,large};}
if(require.main===module)console.log(JSON.stringify(main(),null,2));
module.exports={exercise,normalized};
