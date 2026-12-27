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
