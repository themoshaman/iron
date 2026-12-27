'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const I=require('../src/iron'),F=require('../src/incremental-forge');
const root=path.resolve(__dirname,'..'),cli=path.join(root,'iron.js');
function temp(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-audit-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function invoke(d,args,input){const r=cp.spawnSync(process.execPath,[cli,...args],{cwd:d,input,encoding:'utf8',timeout:15000});assert.ifError(r.error);return {exit:r.status,body:JSON.parse(r.stdout)};}
test('G exact integers and duplicate keys agree on run, auto, parallel and mock inputs',t=>{
 const d=temp(t);fs.writeFileSync(path.join(d,'m.iron'),'fn plus(x:Int)->Int{x+1} input rows:[Int] emit [plus(x) for x in rows]');
 fs.writeFileSync(path.join(d,'mock.iron'),'use Clock.now verify "control" {true} emit now()');
 for(const [raw,valid] of [['0.50e1',true],['4.9999999999999999',false],['1e-10000',false],['9007199254740992',false]]) {
  fs.writeFileSync(path.join(d,'i.json'),'{"rows":['+raw+']}');fs.writeFileSync(path.join(d,'mock.json'),'{"Clock.now":'+raw+'}');
  for(const mode of ['run','auto','parallel','test']) {
   const args=mode==='test'?['test','mock.iron','--mocks','mock.json','--json']:[mode,'m.iron','--input','i.json',...(mode==='run'?['--json']:['--workers','2'])];
   const r=invoke(d,args);assert.equal(r.exit,valid?0:2,mode+' '+raw);if(!valid)assert.equal(r.body.status,'error');
  }
 }
 for(const [input,mock] of [['{"rows":[9],"rows":[5]}','{"Clock.now":9,"Clock.now":5}'],['{"rows":[9],"\\u0072ows":[5]}','{"Clock.now":9,"\\u0043lock.now":5}']]){
  fs.writeFileSync(path.join(d,'i.json'),input);fs.writeFileSync(path.join(d,'mock.json'),mock);
  for(const mode of ['run','auto','parallel','test']){
   const args=mode==='test'?['test','mock.iron','--mocks','mock.json','--json']:[mode,'m.iron','--input','i.json',...(mode==='run'?['--json']:['--workers','2'])];
   assert.equal(invoke(d,args).exit,2);
  }
 }
});
test('G malformed UTF-8 is refused by check, full check, run and stdin',t=>{
 const d=temp(t),bad=Buffer.concat([Buffer.from('emit "'),Buffer.from([0xc3,0x28]),Buffer.from('"')]);fs.writeFileSync(path.join(d,'bad.iron'),bad);
 for(const args of [['check','bad.iron'],['check','bad.iron','--full'],['run','bad.iron'],['run','-']]){
  const r=invoke(d,[...args,'--json'],args.includes('-')?bad:undefined);assert.equal(r.exit,2);assert.equal(r.body.error?.code??r.body.diagnostics?.[0].code,'SOURCE_ENCODING');assert.deepEqual(r.body.output??[],[]);
 }
 const r=invoke(d,['run','-','--json'],'\ufeffemit "é"');assert.equal(r.exit,0);assert.deepEqual(r.body.output,['é']);
});
test('G duplicate workspace manifest keys fail closed',t=>{
 const d=temp(t);fs.writeFileSync(path.join(d,'a.iron'),'pub fn a()->Int needs {} {1}');
 fs.writeFileSync(path.join(d,'iron-forge.json'),'{"format":"iron-forge-workspace/1","modules":{"a":{"file":"a.iron","dependencies":["missing"],"dependencies":[]}}}');
 assert.throws(()=>new F.Workspace(d,{cache:false}),/Duplicate/);
});
test('G scoped replay retains the permission context and emits no live effects',()=>{
 const s='use Clock.now emit now()',t=I.capture(s,{ceilings:[{start:0,end:100,allow:[],name:'offline'}],handlers:{'Clock.now':()=>{throw Error('must not run');}}});
 assert.equal(t.report.error.code,'CAPABILITY');const r=I.replay(JSON.parse(JSON.stringify(t.tape)));assert.equal(r.error.code,'CAPABILITY');assert.deepEqual(r.output,[]);
 const altered=structuredClone(t.tape);delete altered.ceilings;assert.throws(()=>I.replay(altered),/diverged/i);
 const malformed=structuredClone(t.tape);malformed.ceilings=[{}];assert.throws(()=>I.replay(malformed),/permission context/);
});
test('C Tier 1 identity remains bound to loaded compiler and directive modules',t=>{
 const d=temp(t),copy=path.join(d,'src');fs.cpSync(path.join(root,'src'),copy,{recursive:true});
 const oldF=require(path.join(copy,'incremental-forge.js')),before=oldF.identity();
 for(const name of ['iron.js','incremental-forge.js','progressive-forge.js'])fs.appendFileSync(path.join(copy,name),'\n// synthetic upgrade\n');
 assert.equal(oldF.identity(),before);
 const fresh=cp.execFileSync(process.execPath,['-e','console.log(require(process.argv[1]).identity())',path.join(copy,'incremental-forge.js')],{encoding:'utf8'}).trim();
 assert.notEqual(fresh,before);
});
test('C a competing private Tier 2 directory creation accepts only the real directory',t=>{
 if(process.platform==='win32')return;
 const d=temp(t),cache=path.join(d,'cache'),V=require('../src/verify-forge');const orig=fs.mkdirSync;
 try{fs.mkdirSync=(p,o)=>{if(p===cache){orig(p,o);const e=Error('competing creation');e.code='EEXIST';throw e;}return orig(p,o);};
  const v=V.verify('verify "ok" {true} emit 42',{cacheDir:cache,testMode:'run'});assert.equal(v.status,'ok');assert.deepEqual(v.tests.report.output,[42]);
 }finally{fs.mkdirSync=orig;}
});
test('Neon cyclic module dependencies are refused; clean DAG succeeds',t=>{
 const d=temp(t),p=path.join(d,'iron-forge.json'),modules={a:{file:'a.iron',dependencies:['b']},b:{file:'b.iron',dependencies:['a']}};
 fs.writeFileSync(path.join(d,'a.iron'),'pub fn a()->Int needs {} {1}');fs.writeFileSync(path.join(d,'b.iron'),'pub fn b()->Int needs {} {2}');
 fs.writeFileSync(p,JSON.stringify({format:F.FORMAT,modules}));assert.throws(()=>new F.Workspace(d,{cache:false}),/Cyclic/);
 modules.b.dependencies=[];fs.writeFileSync(p,JSON.stringify({format:F.FORMAT,modules}));assert.equal(new F.Workspace(d,{cache:false}).full().status,'checked');
});
test('Neon malformed and altered traces refuse, with valid replay control',t=>{
 const d=temp(t),s='use Clock.now emit now()+now()',original=I.capture(s,{handlers:{'Clock.now':()=>21}}).tape;
 assert.deepEqual(I.replay(original).output,[42]);
 for(const modify of [x=>x.events.push(x.events[0]),x=>x.events.pop(),x=>x.events[0].value=9007199254740992,x=>x.events[0].value=20]){
  const m=structuredClone(original);modify(m);assert.throws(()=>I.replay(m));
 }
 const f=path.join(d,'t.json');fs.writeFileSync(f,JSON.stringify(original).slice(0,-1));assert.equal(invoke(d,['replay','--json',f]).exit,2);
 assert.deepEqual(I.replay(original).output,[42]);
});
test('Neon host-return domain and failure do not release output',()=>{
 for(const v of [9007199254740992,-9007199254740992]){const r=I.execute('use Clock.now emit now()-1',{handlers:{'Clock.now':()=>v}});assert.equal(r.status,'error');assert.deepEqual(r.output,[]);}
 const good=I.execute('use Clock.now emit now()',{handlers:{'Clock.now':()=>9007199254740991}});assert.deepEqual(good.output,[9007199254740991]);
 const stopped=I.execute('use Clock.now emit now()',{handlers:{'Clock.now':()=>{throw Error('fixture');}}});assert.equal(stopped.status,'error');assert.deepEqual(stopped.output,[]);assert.deepEqual(I.execute('emit 2+3').output,[5]);
});
test('Neon static effect transitivity and no ambient replay handlers',()=>{
 const s='use Clock.now fn leaf()->Int {now()} fn helper()->Int {leaf()} emit helper()';
 const a=I.capture(s,{handlers:{'Clock.now':()=>21}}),b=I.capture(s,{handlers:{'Clock.now':()=>42}});
 assert.notDeepEqual(a.report.output,b.report.output);assert.deepEqual(I.replay(a.tape).output,[21]);assert.deepEqual(I.replay(a.tape).output,[21]);
 const falsePure='use Clock.now pub fn leaf()->Int needs {Clock} {now()} pub fn helper()->Int needs {} {leaf()}';
 assert.equal(I.frontend(falsePure).error.code,'EFFECT');
});
test('Neon multi-hop forwarding retains conservative dead-branch effects and restores',t=>{
 const d=temp(t),names=['origin','r1','r2','r3','gateCheck','top'],modules=Object.fromEntries(names.map((n,i)=>[n,{file:n+'.iron',dependencies:i?[names[i-1]]:[]}]));
 fs.writeFileSync(path.join(d,'iron-forge.json'),JSON.stringify({format:F.FORMAT,modules}));const stamp=new Date('2020-01-01');
 const put=(n,s)=>{const f=path.join(d,n+'.iron');fs.writeFileSync(f,s);fs.utimesSync(f,stamp,stamp);};
 const pure='pub fn origin(x:Int)->Int needs {} {x+1}';put('origin',pure);
 for(let i=1;i<4;i++)put(names[i],'pub fn '+names[i]+'(x:Int)->Int needs {} {'+names[i-1]+'(x)}');
 put('gateCheck','pub fn gateCheck(x:Int)->Int needs {} {if false {r3(x)} else {x}}');put('top','pub fn top(x:Int)->Int needs {} {gateCheck(x)}');
 const w=new F.Workspace(d,{cacheDir:path.join(d,'cache')});
 const parity=r=>{const n=new F.Workspace(d,{cache:false}),q=n.full();assert.equal(r.status,q.status);assert.deepEqual(r.diagnostics,q.diagnostics);return r;};
 assert.equal(parity(w.full()).status,'checked');
 put('origin','use Clock.now pub fn origin(x:Int)->Int needs {Clock} {x+now()}');assert.equal(parity(w.delta(['origin'])).status,'error');
 for(let i=1;i<4;i++)put(names[i],'pub fn '+names[i]+'(x:Int)->Int needs {Clock} {'+names[i-1]+'(x)}');
 const bad=parity(w.delta(['r1','r2','r3']));assert.equal(bad.status,'error');assert.equal(w.records.get('gateCheck').summary.error.code,'EFFECT');
 put('origin',pure);for(let i=1;i<4;i++)put(names[i],'pub fn '+names[i]+'(x:Int)->Int needs {} {'+names[i-1]+'(x)}');
 assert.equal(parity(w.delta(['origin','r1','r2','r3'])).status,'checked');
});
test('Neon integer token corruption and duplicate trace keys fail before replay',t=>{
 const d=temp(t),tape=I.capture('use Clock.now emit now()',{handlers:{'Clock.now':()=>5}}).tape,f=path.join(d,'trace.json'),serialized=JSON.stringify(tape);
 fs.writeFileSync(f,serialized);assert.equal(invoke(d,['replay','--json',f]).exit,0);
 for(const text of [serialized.replace('"value":5','"value":4.9999999999999999'),serialized.replace('"value":5','"value":1,"value":5')]){
  assert.notEqual(text,serialized);fs.writeFileSync(f,text);const r=invoke(d,['replay','--json',f]);assert.equal(r.exit,2);assert.deepEqual(r.body.output,[]);
 }
});

test('G cache v2 separates old v1 writers and readers across an in-place upgrade',t=>{
 if(process.platform==='win32')return; // Persistent Tier 1 is intentionally unavailable on Windows.
 const d=temp(t),live=path.join(d,'live'),next=path.join(d,'next'),app=path.join(d,'app'),tmp=path.join(d,'tmp');
 fs.mkdirSync(live);fs.mkdirSync(next);fs.mkdirSync(app);fs.mkdirSync(tmp,{mode:0o700});
 for(const out of [live,next])fs.cpSync(path.join(root,'src'),path.join(out,'src'),{recursive:true});
 const legacy=path.join(live,'src','incremental-forge.js'),core=path.join(live,'src','iron.js');
 const oldIdentity="const identity=()=>sha(JSON.stringify({version:Iron.version,core:sha(fs.readFileSync(require.resolve('./iron'))),workspace:sha(fs.readFileSync(__filename)),directives:sha(fs.readFileSync(require.resolve('./progressive-forge'))),format:CACHE_FORMAT}));";
 const current=fs.readFileSync(legacy,'utf8'),old=current.replace("CACHE_FORMAT='iron-forge-cache/2'","CACHE_FORMAT='iron-forge-cache/1'").replace('iron-forge-local-v2-','iron-forge-local-v1-').replace(/const identity=\(\)=>[^\n]+;/,oldIdentity);
 assert.notEqual(current,old);assert.ok(old.includes(oldIdentity));fs.writeFileSync(legacy,old);
 const engine=fs.readFileSync(core,'utf8'),mutant=engine.replace("pos.value === 'true';",'1;'.padEnd(21));assert.notEqual(engine,mutant);fs.writeFileSync(core,mutant);
 const file=path.join(app,'f.iron');fs.writeFileSync(file,'fn f()->Int{true}\n');
 const cwd=d,env={...process.env,TMPDIR:tmp},f=legacy,seed=path.join(d,'shared'),warm=path.join(d,'primed');
 function child(code){return JSON.parse(cp.execFileSync(process.execPath,['-e',code,JSON.stringify({live,next,app,file,seed,warm,d})],{cwd,env,encoding:'utf8'}));}
 const sample="(F,cacheDir,strictTypes=false)=>F.checkFile(x.file,{cache:!!cacheDir,cacheDir,strictTypes})";
 const setup="const fs=require('node:fs'),p=require('node:path'),x=JSON.parse(process.argv[1]),read=q=>require(p.join(q,'src','incremental-forge.js')),sample="+sample+";";
 const reference=child(setup+"const A=read(x.live),B=read(x.next); console.log(JSON.stringify({a:sample(A,null),b:sample(B,null),bStrict:sample(B,null,true),warm:sample(B,x.warm),warmHit:sample(B,x.warm)}))");
 assert.equal(reference.a.status,'checked');assert.equal(reference.b.status,'error');assert.equal(reference.b.diagnostics[0].code,'TYPE');
 assert.equal(reference.warmHit.cache.summaryHits,1);
 const oldProcess=child(setup+"const A=read(x.live); fs.renameSync(x.live,p.join(x.d,'retired'));fs.renameSync(x.next,x.live);console.log(JSON.stringify({cold:sample(A,x.seed),warm:sample(A,x.warm)}))");
 for(const r of Object.values(oldProcess)){assert.equal(r.status,'checked');assert.notEqual(r.cache.compilerSha256,reference.b.cache.compilerSha256);assert.equal(r.cache.summaryHits,0);assert.equal(r.cache.astHits,0);}
 const actual=child(setup+"const B=read(x.live);console.log(JSON.stringify({strict:sample(B,x.seed,true),plain:sample(B,x.seed),repeat:sample(B,x.seed),primed:sample(B,x.warm)}))");
 const stable=r=>{const {cache,...answer}=r;return answer;};
 for(const [name,r] of Object.entries(actual))assert.deepEqual(stable(r),stable(name==='strict'?reference.bStrict:reference.b));
 assert.equal(actual.strict.cache.astHits,0);assert.equal(actual.strict.cache.summaryHits,0);assert.equal(actual.plain.cache.summaryHits,0);assert.equal(actual.repeat.cache.summaryHits,1);assert.equal(actual.primed.cache.summaryHits,1);
 const reader=dir=>fs.readdirSync(dir,{recursive:true}).filter(n=>n.endsWith('.json')).map(n=>JSON.parse(fs.readFileSync(path.join(dir,n))));
 const records=reader(seed);assert.ok(records.some(r=>r.format==='iron-forge-cache/1'));assert.ok(records.some(r=>r.format==='iron-forge-cache/2'));
 for(const r of records.filter(r=>r.format==='iron-forge-cache/1'))assert.notEqual(r.compiler,reference.b.cache.compilerSha256);
 assert.ok(fs.existsSync(path.join(tmp,'iron-forge-local-v1-'+process.getuid(),'.auth-key')));assert.ok(fs.existsSync(path.join(tmp,'iron-forge-local-v2-'+process.getuid(),'.auth-key')));
});
