'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const F=require('../src/incremental-forge'),{exercise,normalized}=require('../tools/temper-tier1-stress');
function temp(t){const p=fs.mkdtempSync(path.join(os.tmpdir(),'iron-temper-test-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;}
test('missing declared source and malformed UTF-8 produce honest errors; repair propagates',t=>{
 const d=temp(t),f=path.join(d,'a.iron'),g=path.join(d,'b.iron');fs.writeFileSync(path.join(d,'iron-forge.json'),JSON.stringify({format:F.FORMAT,modules:{a:{file:'a.iron',dependencies:[]},b:{file:'b.iron',dependencies:['a']}}}));fs.writeFileSync(g,'pub fn g()->Int needs {} {f()}');
 const fresh=()=>{const n=new F.Workspace(d,{cache:false});const r=n.full();return normalized(n,r);};
 const w=new F.Workspace(d,{cache:false});let r=w.full();assert.equal(r.status,'error');assert.equal(r.failed,1);assert.equal(r.blocked,1);assert.equal(r.diagnostics[0].code,'SOURCE_MISSING');assert.deepEqual(normalized(w,r),fresh());
 fs.writeFileSync(f,'pub fn f()->Int needs {} {1}');r=w.delta(['a']);assert.equal(r.status,'checked');assert.deepEqual(normalized(w,r),fresh());
 fs.writeFileSync(f,Buffer.from([0xc3,0x28]));r=w.delta(['a']);assert.equal(r.diagnostics[0].code,'SOURCE_ENCODING');assert.deepEqual(normalized(w,r),fresh());
 fs.unlinkSync(f);r=w.delta(['a']);assert.equal(r.diagnostics[0].code,'SOURCE_MISSING');assert.deepEqual(normalized(w,r),fresh());
});
test('rejected partial batch cannot silently resume from mixed stale state',t=>{
 if(process.platform==='win32')return;
 const d=temp(t),f=path.join(d,'a.iron'),g=path.join(d,'b.iron');
 fs.writeFileSync(path.join(d,'iron-forge.json'),JSON.stringify({format:F.FORMAT,modules:{a:{file:'a.iron',dependencies:[]},b:{file:'b.iron',dependencies:[]}}}));fs.writeFileSync(f,'fn f()->Int{1}');fs.writeFileSync(g,'fn g()->Int{2}');
 const w=new F.Workspace(d,{cache:false});w.full();fs.writeFileSync(f,'fn f()->Int{false}');fs.unlinkSync(g);fs.symlinkSync(f,g);
 assert.throws(()=>w.delta(['a','b']),/Symbolic/);assert.throws(()=>w.delta([]),/full workspace check/);
 fs.unlinkSync(g);fs.writeFileSync(g,'fn g()->Int{2}');assert.equal(w.full().status,'error');
});
test('competing first opens publish one complete private authority and warm reuse',async t=>{
 if(process.platform==='win32')return;
 const d=temp(t),tmp=path.join(d,'tmp');fs.mkdirSync(tmp,{mode:0o700});const f=path.join(d,'a.iron');fs.writeFileSync(f,'fn a()->Int{1}');
 const exe=path.resolve(__dirname,'../src/incremental-forge.js'),env={...process.env,TMPDIR:tmp};
 const all=await Promise.all(Array.from({length:12},()=>new Promise((resolve,reject)=>cp.execFile(process.execPath,[exe,f],{env},(e,out)=>e?reject(e):resolve(JSON.parse(out))))));
 assert.equal(all.length,12);assert.ok(all.every(x=>x.status==='checked'));
 const local=path.join(tmp,'iron-forge-local-v2-'+process.getuid()),key=path.join(local,'.auth-key');
 assert.equal(fs.statSync(key).size,32);assert.equal(fs.statSync(key).mode&0o077,0);
 assert.deepEqual(fs.readdirSync(local).filter(x=>x.startsWith('.auth-key')),['.auth-key']);
 const r=cp.spawnSync(process.execPath,[exe,f],{env,encoding:'utf8'});assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).cache.summaryHits,1);
});
test('small deterministic mixed graph parity smoke',()=>{const r=exercise(5,4,16,1234);assert.equal(r.parityChecks,r.editBatches+3);assert.equal(r.counts.checked+r.counts.error,r.editBatches);});
test('Neon diamond falsifier: effects, disconnection, Bool split, restoration with identical mtime',async t=>{
 for(const pause of [0,2100]){
  const d=temp(t),spec={core:[],left:['core'],right:['core'],mergepair:['left','right'],mid:['mergepair'],top:['mid'],spoke:['core']},stamp=new Date('2020-01-01T00:00:00.000Z');
  const modules=Object.fromEntries(Object.entries(spec).map(([n,dependencies])=>[n,{file:n+'.iron',dependencies}]));
  fs.writeFileSync(path.join(d,'iron-forge.json'),JSON.stringify({format:F.FORMAT,modules}));
  const core=(body='x+1',effect=false,type='Int')=>(effect?'use Clock.now ':'')+'pub fn f(x:Int)->'+type+' needs '+(effect?'{Clock}':'{}')+' {'+body+'} pub fn g(x:Int)->Int needs {} {x}';
  const branch=(n,body='f(x)',effect=false,type='Int')=>'pub fn '+n+'(x:Int)->'+type+' needs '+(effect?'{Clock}':'{}')+' {'+body+'}';
  const base={core:core(),left:branch('left'),right:branch('right'),mergepair:branch('mergepair','left(x)+right(x)'),mid:branch('mid','mergepair(x)'),top:branch('top','mid(x)'),spoke:branch('spoke','g(x)')};
  const write=(batch)=>{for(const [n,src] of Object.entries(batch)){const f=path.join(d,n+'.iron');fs.writeFileSync(f,src);fs.utimesSync(f,stamp,stamp);}};
  write(base);const w=new F.Workspace(d,{cacheDir:path.join(d,'cache')});
  const compare=r=>{const fresh=new F.Workspace(d,{cache:false});assert.deepEqual(normalized(w,r),normalized(fresh,fresh.full()));assert.equal(w.records.get('spoke').summary.status,'checked');return r;};
  const update=(batch)=>{write(batch);return compare(w.delta(Object.keys(batch)));};
  assert.equal(compare(w.full()).status,'checked');
  const body=update({core:core('x+2')});assert.equal(body.status,'checked');assert.equal(body.work.sourceFilesRead,1);
  let r=update({core:core('x+now()',true)});assert.equal(r.status,'error');assert.equal(w.records.get('left').summary.error.code,'EFFECT');assert.equal(w.records.get('right').summary.error.code,'EFFECT');assert.equal(w.records.get('top').summary.status,'blocked');
  r=update({left:branch('left','f(x)',true),right:branch('right','f(x)',true),mergepair:branch('mergepair','left(x)+right(x)',true),mid:branch('mid','mergepair(x)',true)});
  assert.equal(w.records.get('top').summary.error.code,'EFFECT');assert.equal(w.records.get('mergepair').summary.status,'checked');
  r=update({left:branch('left','x')});assert.equal(w.records.get('left').summary.status,'checked');assert.equal(w.records.get('right').summary.status,'checked');assert.equal(w.records.get('top').summary.error.code,'EFFECT');
  r=update({core:base.core,right:base.right,mergepair:base.mergepair,mid:base.mid});assert.equal(r.status,'checked');
  assert.equal(update({left:base.left}).status,'checked');
  r=update({core:core('true',false,'Bool')});assert.equal(w.records.get('left').summary.error.code,'TYPE');assert.equal(w.records.get('right').summary.error.code,'TYPE');
  r=update({left:branch('left','f(x)',false,'Bool')});assert.equal(w.records.get('left').summary.status,'checked');assert.equal(w.records.get('right').summary.error.code,'TYPE');assert.equal(w.records.get('mergepair').summary.status,'blocked');
  r=update({right:branch('right','f(x)',false,'Bool')});assert.equal(w.records.get('mergepair').summary.error.code,'TYPE');
  if(pause)await new Promise(resolve=>setTimeout(resolve,pause));
  r=update(base);assert.equal(r.status,'checked');assert.equal(r.diagnostics.length,0);
  for(const n of Object.keys(base))assert.equal(fs.statSync(path.join(d,n+'.iron')).mtimeMs,stamp.getTime());
 }
});
