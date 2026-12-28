'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),cp=require('node:child_process');
const F=require('../src/incremental-forge'),I=require('../src/iron');
function temp(t){const p=fs.mkdtempSync(path.join(os.tmpdir(),'iron-forge-tier1-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;}
const put=(d,n,s)=>fs.writeFileSync(path.join(d,n),s);
const manifest=(d,modules)=>put(d,'iron-forge.json',JSON.stringify({format:F.FORMAT,modules}));
function graph(t){
 const d=temp(t);manifest(d,{
  a:{file:'a.iron',dependencies:[]},b:{file:'b.iron',dependencies:['a']},c:{file:'c.iron',dependencies:['b']},d:{file:'d.iron',dependencies:[]}
 });
 put(d,'a.iron','pub fn f(x:Int)->Int needs {} {x+1}');
 put(d,'b.iron','pub fn g(x:Int)->Int needs {} {f(x)}');
 put(d,'c.iron','pub fn h(x:Int)->Int needs {} {g(x)}');
 put(d,'d.iron','fn unrelated(x:Int)->Int {x}');
 return d;
}
test('Tier1 actual parser/type/ownership/effect frontend skips budgets and proof obligations, not ordinary validation',()=>{
 const src='@max_alloc(0) fn bad(n:Int[0..2])->Int ensure output == 0 {n+1}';
 const r=I.frontend(src);assert.equal(r.status,'checked');assert.equal(r.proofs,'deferred');assert.equal(r.executionAuthorized,false);assert.equal(r.generatedArtifacts,0);assert.equal(r.deferred.length,1);
 assert.throws(()=>I.compile(src),/Counterexample/);
 for(const s of ['fn bad()->Int {true}','let x=[1] let y=move x emit x','use Clock.now pub fn bad()->Int needs {} {now()}'])
  assert.equal(I.frontend(s).status,'error',s);
 const allowed=I.frontend('use Clock.now pub fn stamp()->Int needs {Clock} {now()} emit stamp()');
 assert.equal(allowed.status,'checked');assert.deepEqual(allowed.exports[0].effects,['Clock']);assert.deepEqual(allowed.usedEffects,['Clock']);
});
test('persistent cache reopens across instances, hashes original bytes, defers source directives',t=>{
 const d=temp(t),f=path.join(d,'main.iron');
 put(d,'main.iron','@replayable\nfn f(x:Int)->Int{x}\nemit f(7)\n');
 let r=F.checkFile(f);assert.equal(r.status,'checked');assert.deepEqual(r.directives,['replayable']);assert.equal(r.directivesEnforced,false);
 assert.equal(r.sourceSha256,crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'));assert.notEqual(r.sourceSha256,r.normalizedSha256);
 assert.equal(r.cache.astMisses,1);assert.equal(r.cache.summaryMisses,1);assert.equal(r.cache.writes,2);
 r=F.checkFile(f);assert.equal(r.cache.summaryHits,1);assert.equal(r.cache.astHits,0);assert.equal(r.cache.writes,0);
 const p=cp.spawnSync(process.execPath,[path.resolve(__dirname,'../src/incremental-forge.js'),f],{encoding:'utf8'});
 assert.equal(p.status,0,p.stderr);assert.equal(JSON.parse(p.stdout).cache.summaryHits,1);
 put(d,'main.iron','fn f()->Int{1}\n@sandbox\n');r=F.checkFile(f);assert.equal(r.status,'error');assert.equal(r.diagnostics[0].code,'DIRECTIVE');
});
test('local body edit only rechecks edited module; effect interface edit checks dependent and blocks transitive clients',t=>{
 const d=graph(t),w=new F.Workspace(d);
 let r=w.full();assert.equal(r.status,'checked');assert.equal(r.work.modulesChecked,4);assert.equal(r.cache.astMisses,4);
 put(d,'a.iron','pub fn f(x:Int)->Int needs {} {x+2}');
 r=w.delta(['a']);assert.equal(r.status,'checked');assert.equal(r.work.modulesChecked,1);assert.equal(r.work.sourceFilesRead,1);assert.equal(r.work.interfaceChanges,0);
 put(d,'a.iron','use Clock.now pub fn f(x:Int)->Int needs {Clock} {x+now()}');
 r=w.delta(['a']);assert.equal(r.status,'error');assert.equal(r.work.modulesChecked,2);assert.equal(r.work.modulesBlocked,1);assert.equal(r.cache.astHits,1);assert.equal(r.work.interfaceChanges,3);
 assert.equal(r.diagnostics.find(x=>x.module==='b').code,'EFFECT');assert.equal(r.diagnostics.find(x=>x.module==='c').code,'DEPENDENCY');
 put(d,'b.iron','pub fn g(x:Int)->Int needs {Clock} {f(x)}');
 put(d,'c.iron','pub fn h(x:Int)->Int needs {Clock} {g(x)}');
 r=w.delta(['c','b']);assert.equal(r.status,'checked');assert.deepEqual(w.records.get('c').summary.exports[0].effects,['Clock']);
});
test('public direct dependencies only; private and undeclared imports refused; capability ceiling enforced',t=>{
 const d=graph(t);
 put(d,'a.iron','fn hidden()->Int{1} pub fn f(x:Int)->Int needs {} {x}');
 put(d,'b.iron','pub fn g(x:Int)->Int needs {} {hidden()}');
 let r=new F.Workspace(d).full();assert.equal(r.status,'error');assert.equal(r.diagnostics.find(x=>x.module==='b').code,'NAME');
 put(d,'b.iron','pub fn g(x:Int)->Int needs {} {f(x)}');
 put(d,'c.iron','pub fn h(x:Int)->Int needs {} {f(x)}');
 r=new F.Workspace(d).full();assert.equal(r.diagnostics.find(x=>x.module==='c').code,'NAME');
 manifest(d,{a:{file:'a.iron',dependencies:[],allow:[]}});
 put(d,'a.iron','use Clock.now pub fn f(x:Int)->Int needs {Clock} {now()}');
 r=new F.Workspace(d).full();assert.equal(r.diagnostics[0].code,'CAPABILITY');
});
test('strict input refinement interface changes invalidate clients, including same-type signature narrowing',t=>{
 const d=temp(t);manifest(d,{a:{file:'a.iron',dependencies:[]},b:{file:'b.iron',dependencies:['a'],strictTypes:true}});
 put(d,'a.iron','pub fn f(x:Int[0..10])->Int needs {} {x}');
 put(d,'b.iron','pub fn g(x:Int[0..10])->Int needs {} {f(x)}');
 let w=new F.Workspace(d);assert.equal(w.full().status,'checked');
 put(d,'a.iron','pub fn f(x:Int[0..5])->Int needs {} {x}');
 const r=w.delta(['a']);assert.equal(r.status,'error');assert.equal(r.diagnostics.find(x=>x.module==='b').code,'REFINEMENT');
 assert.match(r.diagnostics[0].message,/x in 0\.\.5/);
});
test('full scan discovers unreported file changes; explicit delta advertises complete-change-list assumption',t=>{
 const d=graph(t),w=new F.Workspace(d);assert.equal(w.full().status,'checked');
 put(d,'d.iron','fn unrelated(x:Int)->Int {true}');
 let r=w.delta([]);assert.equal(r.status,'checked');assert.match(r.scope,/complete observed change batch/);assert.equal(r.work.sourceFilesRead,0);
 r=w.full();assert.equal(r.status,'error');assert.equal(r.work.sourceFilesRead,4);assert.equal(r.diagnostics[0].module,'d');
});
test('workspace graph cache across processes reuses all summaries; manifest changes require reopening',t=>{
 const d=graph(t);let w=new F.Workspace(d),r=w.full();assert.equal(r.status,'checked');
 w=new F.Workspace(d);r=w.full();assert.equal(r.cache.summaryHits,4);assert.equal(r.cache.astHits,0);assert.equal(r.work.modulesCached,4);assert.equal(r.work.modulesChecked,0);
 r=w.full();assert.equal(r.work.modulesUnchanged,4);
 manifest(d,{d:{file:'d.iron',dependencies:[]}});assert.throws(()=>w.delta([]),/manifest changed/);assert.equal(new F.Workspace(d).full().modules,1);
});
test('coherently rehashed forged summary and AST records are rejected by owner-private cache MAC',t=>{
 const d=temp(t),f=path.join(d,'bad.iron');put(d,'bad.iron','fn invalid()->Int{true}');
 let r=F.checkFile(f);assert.equal(r.status,'error');
 const cache=F.defaultCache(d),summary=path.join(cache,'summary'),ast=path.join(cache,'ast');
 const summaryFile=path.join(summary,fs.readdirSync(summary)[0]),a=JSON.parse(fs.readFileSync(summaryFile,'utf8'));
 a.data.status='checked';a.data.error=null;a.checksum=crypto.createHash('sha256').update(JSON.stringify(a.data)).digest('hex');fs.writeFileSync(summaryFile,JSON.stringify(a));
 r=F.checkFile(f);assert.equal(r.status,'error');assert.equal(r.cache.invalidRecords,1);assert.equal(r.cache.astHits,1);
 fs.unlinkSync(summaryFile);const astFile=path.join(ast,fs.readdirSync(ast)[0]),b=JSON.parse(fs.readFileSync(astFile,'utf8'));
 b.data={program:I.parse('fn invalid()->Int{1}')};b.checksum=crypto.createHash('sha256').update(JSON.stringify(b.data)).digest('hex');fs.writeFileSync(astFile,JSON.stringify(b));
 r=F.checkFile(f);assert.equal(r.status,'error');assert.equal(r.cache.invalidRecords,1);assert.equal(r.cache.astMisses,1);
});
test('imported cache authentication key is ignored; independent local owner secret binds records',t=>{
 if(process.platform==='win32')return;
 const d=temp(t),f=path.join(d,'test.iron'),c=path.join(d,'imported-cache');fs.mkdirSync(c,{mode:0o700});
 const fake=crypto.randomBytes(32);fs.writeFileSync(path.join(c,'.auth-key'),fake,{mode:0o600});
 put(d,'test.iron','fn x()->Int{false}');let r=F.checkFile(f,{cacheDir:c});assert.equal(r.status,'error');
 const summaryFile=path.join(c,'summary',fs.readdirSync(path.join(c,'summary'))[0]),record=JSON.parse(fs.readFileSync(summaryFile,'utf8'));
 record.data.status='checked';record.data.error=null;
 record.checksum=crypto.createHash('sha256').update(JSON.stringify(record.data)).digest('hex');
 record.mac=crypto.createHmac('sha256',fake).update(JSON.stringify([record.format,record.compiler,record.kind,record.key,record.checksum])).digest('hex');
 fs.writeFileSync(summaryFile,JSON.stringify(record));
 r=F.checkFile(f,{cacheDir:c});assert.equal(r.status,'error');assert.equal(r.cache.invalidRecords,1);
});
test('cycles, unknown dependencies, unsafe source paths and symlink cache paths refused',t=>{
 const d=temp(t);put(d,'a.iron','fn f()->Int{1}');put(d,'b.iron','fn g()->Int{1}');
 manifest(d,{a:{file:'a.iron',dependencies:['b']},b:{file:'b.iron',dependencies:['a']}});assert.throws(()=>new F.Workspace(d),/Cyclic/);
 manifest(d,{a:{file:'a.iron',dependencies:['missing']}});assert.throws(()=>new F.Workspace(d),/Unknown/);
 manifest(d,{a:{file:'../a.iron',dependencies:[]}});assert.throws(()=>new F.Workspace(d),/local/);
 if(process.platform!=='win32'){
  fs.symlinkSync(path.join(d,'a.iron'),path.join(d,'link.iron'));manifest(d,{a:{file:'link.iron',dependencies:[]}});assert.throws(()=>new F.Workspace(d),/Symbolic/);
  const outside=temp(t);fs.symlinkSync(outside,path.join(d,'.iron-forge-cache'));assert.throws(()=>F.checkFile(path.join(d,'a.iron'),{cacheDir:path.join(d,'.iron-forge-cache')}),/Symbolic/);
 }
});
test('no-cache frontend never writes cache and never invokes evaluator or full proof code',t=>{
 const d=temp(t),f=path.join(d,'x.iron');put(d,'x.iron','fn f(x:Int)->Int{x/0} emit f(1)');
 const r=F.checkFile(f,{cache:false});assert.equal(r.status,'checked');assert.equal(r.proofs,'deferred');assert.equal(r.cache.writes,0);assert.equal(fs.existsSync(path.join(d,'.iron-forge-cache')),false);
});

test('malformed persistent cache record cannot block or replace the actual source verdict',async t=>{
 if(process.platform==='win32')return t.skip('Persistent cache disabled on Windows pending ACL validation.');
 const cli=path.resolve(__dirname,'../iron.js');
 const project=r=>Object.fromEntries(Object.entries(r).filter(([k])=>k!=='cache'&&k!=='work'));
 for(const valid of [true,false])for(const cacheKind of ['summary','ast'])for(const kind of ['valid-control','fifo','symlink','symlink-fifo','directory','oversize','malformed-json','nonprivate'])await t.test(`${valid?'valid':'invalid'} source / ${cacheKind} / ${kind}`,sub=>{
  const d=temp(sub),cache=path.join(d,'cache');manifest(d,{a:{file:'a.iron',dependencies:[]}});
  put(d,'a.iron',valid?'pub fn a(x:Int)->Int needs {} {x}':'pub fn a(x:Int)->Int needs {} {true}');
  const run=flags=>{const p=cp.spawnSync(process.execPath,[cli,'check','--tier1',d,'--json',...flags],{encoding:'utf8',timeout:3000});assert.equal(p.error,undefined,p.error?.message);assert.equal(p.status,valid?0:2,p.stderr);return JSON.parse(p.stdout);};
  const cold=run(['--no-cache']),prime=run(['--cache',cache]);assert.deepEqual(project(prime),project(cold));assert.equal(prime.work.modulesChecked,1);
  const summary=path.join(cache,'summary'),recordDir=path.join(cache,cacheKind);const records=fs.readdirSync(recordDir);assert.equal(records.length,1);const record=path.join(recordDir,records[0]);let sentinel=null;
  // A summary hit deliberately bypasses AST lookup; remove only the synthetic
  // summary control to exercise the AST path through the actual CLI.
  const clearSummary=()=>{for(const name of fs.readdirSync(summary))fs.unlinkSync(path.join(summary,name));};
  if(cacheKind==='ast')clearSummary();
  switch(kind){
   case 'fifo':{fs.unlinkSync(record);const q=cp.spawnSync('mkfifo',['-m','600',record],{encoding:'utf8'});if(q.error?.code==='ENOENT')return sub.skip('mkfifo not available');assert.equal(q.status,0,q.stderr);break;}
   case 'symlink':{fs.unlinkSync(record);sentinel=path.join(d,'target');fs.writeFileSync(sentinel,'untouched',{mode:0o600});fs.symlinkSync(sentinel,record);break;}
   case 'symlink-fifo':{fs.unlinkSync(record);sentinel=path.join(d,'target-fifo');const q=cp.spawnSync('mkfifo',['-m','600',sentinel],{encoding:'utf8'});if(q.error?.code==='ENOENT')return sub.skip('mkfifo not available');assert.equal(q.status,0,q.stderr);fs.symlinkSync(sentinel,record);break;}
   case 'directory':{fs.unlinkSync(record);fs.mkdirSync(record,{mode:0o700});sentinel=path.join(record,'sentinel');fs.writeFileSync(sentinel,'untouched',{mode:0o600});break;}
   case 'oversize':fs.truncateSync(record,(cacheKind==='ast'?32:8)*1024*1024+1);break;
   case 'malformed-json':fs.writeFileSync(record,'{"format":');break;
   case 'nonprivate':fs.chmodSync(record,0o644);break;
  }
  const after=run(['--cache',cache]);assert.deepEqual(project(after),project(cold));assert.equal(after.status,valid?'checked':'error');
  if(kind==='valid-control'){
   assert.equal(after.cache.invalidRecords,0);assert.equal(after.cache[cacheKind+'Hits'],1);assert.equal(after.work.modulesChecked,cacheKind==='ast'?1:0);
  }else{
   assert.equal(after.cache.summaryHits,0);assert.equal(after.cache.summaryMisses,1);assert.equal(after.cache.invalidRecords,1);assert.equal(after.work.modulesChecked,1);
   assert.equal(after.cache.astHits,cacheKind==='ast'?0:1);assert.equal(after.cache.astMisses,cacheKind==='ast'?1:0);
  }
  if(sentinel){if(kind==='symlink-fifo')assert(fs.lstatSync(sentinel).isFIFO());else assert.equal(fs.readFileSync(sentinel,'utf8'),'untouched');}
  if(kind==='directory'){
   assert(fs.lstatSync(record).isDirectory());assert.equal(after.cache.writes,cacheKind==='ast'?1:0);
   if(cacheKind==='ast')clearSummary();const again=run(['--cache',cache]);assert.deepEqual(project(again),project(cold));assert.equal(again.cache.invalidRecords,1);assert.equal(again.work.modulesChecked,1);
  }else if(kind!=='valid-control'){
   assert(fs.lstatSync(record).isFile());if(cacheKind==='ast')clearSummary();const again=run(['--cache',cache]);assert.deepEqual(project(again),project(cold));assert.equal(again.cache[cacheKind+'Hits'],1);assert.equal(again.work.modulesChecked,cacheKind==='ast'?1:0);
  }
 });
});
