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

test('ordinary-source fast lane agrees with the directive adapter across byte boundaries',t=>{
 const d=temp(t),file=path.join(d,'fixture.iron'),D=require('../src/progressive-forge'),I=require('../src/iron'),crypto=require('node:crypto');
 const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
 for(const raw of [
  Buffer.from('fn x()->Int{1}'),
  Buffer.from('\ufeff# é 🦊\r\nfn x()->Int{1}\r\n'),
  Buffer.from('# café\rfn x()->Int{1}\r'),
  Buffer.from('emit "@sandbox"'),
  Buffer.from('# literal @replayable in a comment\nfn x()->Int{1}'),
  Buffer.from('@sandbox\nfn x()->Int{1}'),
  Buffer.from('@replayable\r\nfn x()->Int{1}'),
  Buffer.from('@sandbox\n@replayable\nfn x()->Int{1}'),
  Buffer.from('fn x()->Int{1}\n@sandbox'),
  Buffer.from([0xef,0xbb,0xbf,0xc3,0x28]),
 ]){
  fs.writeFileSync(file,raw);const a=F.checkFile(file,{cache:false}),b=F.checkFile(file,{cacheDir:path.join(d,'cache')});
  const answer=r=>{const {cache,...v}=r;return v;};assert.deepEqual(answer(a),answer(b));assert.equal(a.sourceSha256,hash(raw));
  let text;try{text=new TextDecoder('utf8',{fatal:true}).decode(raw);}catch{assert.equal(a.diagnostics[0].code,'SOURCE_ENCODING');continue;}
  let inspected;try{inspected=D.inspectDirectives(text);}catch{assert.equal(a.diagnostics[0].code,'DIRECTIVE');continue;}
  assert.deepEqual(a.directives,inspected.directives);assert.equal(a.normalizedSha256,inspected.normalizedSha256);
  const front=I.frontend(inspected.source);assert.equal(a.status,front.status);
 }
});

test('single-serialization cache envelope remains canonical and persistent AST stays pristine',t=>{
 if(process.platform==='win32')return;
 const d=temp(t),crypto=require('node:crypto'),I=require('../src/iron'),hash=v=>crypto.createHash('sha256').update(v).digest('hex');
 const cacheDir=path.join(d,'cache'),c=new F.Cache(cacheDir),key=hash('isolated test key'),data={program:[{name:'🦊',values:[1,true,null],nested:{q:'quote " line\n'}}]};
 c.put('ast',key,data);const checksum=hash(JSON.stringify(data)),expected=JSON.stringify({format:F.CACHE_FORMAT,compiler:c.compiler,kind:'ast',key,checksum,mac:c.mac('ast',key,checksum),data});
 assert.equal(fs.readFileSync(path.join(cacheDir,'ast',key+'.json'),'utf8'),expected);assert.deepEqual(c.get('ast',key),data);
 const file=path.join(d,'test.iron'),src='pub fn f(x:Int)->Int needs {} {let q=x+1 q*2}';fs.writeFileSync(file,src);
 const a=F.checkFile(file,{cacheDir}),b=F.checkFile(file,{cacheDir,strictTypes:true});
 assert.equal(a.status,'checked');assert.equal(b.status,'checked');assert.equal(b.cache.astHits,1);
 const astKey=hash(JSON.stringify([c.compiler,'ast',hash(src)]));const pristine=c.get('ast',astKey);
 assert.deepEqual(pristine,{program:I.parse(src)});
 const before=JSON.stringify(pristine);const b2=F.checkFile(file,{cacheDir,strictTypes:true});assert.equal(b2.cache.summaryHits,1);assert.equal(JSON.stringify(c.get('ast',astKey)),before);
});

test('1k+ high-fanout with branching diamond preserves complete summaries, diagnostics, and authenticated cache reuse',t=>{
 if(process.platform==='win32')return;
 const d=temp(t),modules={},cacheDir=path.join(d,'cache'),stamp=new Date('2020-01-01T00:00:00Z');
 const put=(n,src)=>{const f=path.join(d,n+'.iron');fs.writeFileSync(f,src);fs.utimesSync(f,stamp,stamp);};
 const add=(n,deps,src)=>{modules[n]={file:n+'.iron',dependencies:deps,strictTypes:true};put(n,src);};
 const good='pub fn hub(x:Int[0..100])->Int needs {} {x+1}';add('hub',[],good);
 for(let i=0;i<1024;i++)add('c'+i,['hub'],'pub fn c'+i+'(x:Int[0..100])->Int needs {} {hub(x)}');
 add('left',['hub'],'pub fn left(x:Int[0..100])->Int needs {} {hub(x)}');
 add('right',['hub'],'pub fn right(x:Int[0..100])->Int needs {} {hub(x)}');
 add('diamond',['left','right'],'pub fn diamond(x:Int[0..100])->Int needs {} {left(x)+right(x)}');
 for(let i=0;i<32;i++){const n='t'+i,dep=i?'t'+(i-1):'diamond';add(n,[dep],'pub fn '+n+'(x:Int[0..100])->Int needs {} {'+dep+'(x)}');}
 fs.writeFileSync(path.join(d,'iron-forge.json'),JSON.stringify({format:F.FORMAT,modules}));
 const w=new F.Workspace(d,{cacheDir}),stable=(x,r)=>JSON.parse(JSON.stringify({status:r.status,diagnostics:r.diagnostics.slice().sort((a,b)=>a.module.localeCompare(b.module)),failed:r.failed,blocked:r.blocked,physicalLines:r.physicalLines,sourceBytes:r.sourceBytes,records:[...x.records.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([n,v])=>[n,v.summary])}));
 function parity(r){const fresh=new F.Workspace(d,{cache:false});assert.deepEqual(stable(w,r),stable(fresh,fresh.full()));return r;}
 const initial=parity(w.full());assert.equal(initial.status,'checked');
 const reopened=new F.Workspace(d,{cacheDir}),warm=reopened.full();assert.equal(warm.cache.summaryHits,Object.keys(modules).length);assert.deepEqual(stable(reopened,warm),stable(w,initial));
 put('hub',good.replace('x+1','x+2'));const body=parity(w.delta(['hub']));assert.equal(body.work.sourceFilesRead,1);assert.equal(body.work.interfaceChanges,0);
 put('hub','pub fn hub(x:Int[0..90])->Int needs {} {x}');const contract=parity(w.delta(['hub']));assert.equal(contract.status,'error');assert.equal(contract.failed,1026);assert.equal(contract.blocked,33);assert.ok(contract.cache.astHits>=1026);
 put('hub',good);const restored=parity(w.delta(['hub']));assert.equal(restored.status,'checked');assert.ok(restored.cache.summaryHits>=1026);
 put('hub','use Clock.now pub fn hub(x:Int[0..100])->Int needs {Clock} {x+now()}');
 // Although omitted from the explicit edit batch, this dependent is re-read
 // while propagating the changed hub interface and its real edit must be seen.
 put('c7','pub fn c7(x:Int[0..100])->Int needs {Clock} {hub(x)}');
 const effect=parity(w.delta(['hub']));assert.equal(effect.status,'error');assert.equal(w.records.get('c7').summary.status,'checked');assert.equal(effect.failed,1025);
 put('c7','pub fn c7(x:Int[0..100])->Int needs {} {hub(x)}');put('hub',good);
 assert.equal(parity(w.delta(['hub','c7'])).status,'checked');
});
