'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const F=require('../src/incremental-forge');
const {normalized}=require('../tools/temper-tier1-stress');
function setup(t,sources,modules){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'iron-round45-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const stamp=new Date('2020-01-01T00:00:00.000Z');
 const put=(name,src)=>{const file=path.join(root,name+'.iron');fs.writeFileSync(file,src);fs.utimesSync(file,stamp,stamp);};
 const manifest=rows=>fs.writeFileSync(path.join(root,'iron-forge.json'),JSON.stringify({format:F.FORMAT,modules:rows}));
 for(const [n,s] of Object.entries(sources))put(n,s);
 manifest(modules);return {root,stamp,put,manifest};
}
function compare(w,r){
 const fresh=new F.Workspace(w.root,{cache:false}),fr=fresh.full();
 assert.deepEqual(normalized(w,r),normalized(fresh,fr));return r;
}
const rows={a:{file:'a.iron',dependencies:[]},b:{file:'b.iron',dependencies:[]},app:{file:'app.iron',dependencies:['a','b']}};
test('R4 public export collision is independent of dependency/declaration order and rejects alias ambiguity',t=>{
 const f=setup(t,{a:'pub fn shared(x:Int)->Int needs {} {x+1}',b:'pub fn shared(x:Int)->Int needs {} {x+2}',app:'pub fn work(x:Int)->Int needs {} {shared(x)}'},rows);
 const opts={cacheDir:path.join(f.root,'cache')};
 let w=new F.Workspace(f.root,opts),r=compare(w,w.full());assert.equal(r.status,'error');assert.equal(r.diagnostics.length,1);assert.equal(r.diagnostics[0].code,'IMPORT');
 const err=r.diagnostics;
 assert.equal(w.records.get('a').summary.status,'checked');assert.equal(w.records.get('b').summary.status,'checked');assert.equal(r.executionAuthorized,false);
 f.manifest({b:rows.b,a:rows.a,app:{...rows.app,dependencies:['b','a']}});
 w=new F.Workspace(f.root,opts);r=compare(w,w.full());assert.deepEqual(r.diagnostics,err);
 f.put('b','pub fn shared(x:Bool)->Bool needs {} {x}');r=compare(w,w.delta(['b']));assert.deepEqual(r.diagnostics,err);
 f.put('app','pub fn work(x:Int)->Int needs {} {a.shared(x)}');r=compare(w,w.delta(['app']));
 assert.equal(r.diagnostics[0].code,'SYNTAX'); // No module qualification grammar in Tier1 manifest
 f.put('b','pub fn other(x:Int)->Int needs {} {x+2}');f.put('app','pub fn work(x:Int)->Int needs {} {shared(x)+other(x)}');r=compare(w,w.delta(['b','app']));assert.equal(r.status,'checked');
 f.put('app','use Clock.now as shared pub fn work(x:Int)->Int needs {Clock} {shared()}');r=compare(w,w.delta(['app']));assert.equal(r.diagnostics[0].code,'IMPORT');
 f.put('app','use Clock.now as tick pub fn work(x:Int)->Int needs {Clock} {shared(x)+tick()}');r=compare(w,w.delta(['app']));assert.equal(r.status,'checked');assert.deepEqual(w.records.get('app').summary.exports[0].effects,['Clock']);
 f.put('app','fn shared(x:Int)->Int {x} pub fn work(x:Int)->Int needs {} {shared(x)}');r=compare(w,w.delta(['app']));assert.equal(r.diagnostics[0].code,'DUPLICATE');
 f.put('app','pub fn work(x:Int)->Int needs {} {shared(x)}');assert.equal(compare(w,w.delta(['app'])).status,'checked');
 f.put('b','fn shared(x:Int)->Int {x+2}');r=compare(w,w.delta(['b']));assert.equal(r.status,'checked'); // private export not imported
});
test('R5 immediate syntax repair refreshes source and client, including same-byte and mtime controls',t=>{
 const valid='pub fn shared(x:Int)->Int needs {} {x+1}',bad='pub fn shared(x:Int)->Int needs {} {x++}',fixed='pub fn shared(x:Int)->Int needs {} {x+9}';
 assert.equal(Buffer.byteLength(valid),Buffer.byteLength(bad));assert.equal(Buffer.byteLength(valid),Buffer.byteLength(fixed));
 const graph={a:rows.a,app:{file:'app.iron',dependencies:['a']},tail:{file:'tail.iron',dependencies:['app']}};
 const sources={a:valid,app:'pub fn work(x:Int)->Int needs {} {shared(x)}',tail:'pub fn done(x:Int)->Int needs {} {work(x)}'};
 const f=setup(t,sources,graph),direct=setup(t,sources,graph);
 for(const persistent of [false,true]){
  f.put('a',valid);direct.put('a',valid);
  const opts=persistent?{cacheDir:path.join(f.root,'cache')}:{cache:false},dopts=persistent?{cacheDir:path.join(direct.root,'cache')}:{cache:false};
  const w=new F.Workspace(f.root,opts),d=new F.Workspace(direct.root,dopts);
  assert.equal(compare(w,w.full()).status,'checked');assert.equal(compare(d,d.full()).status,'checked');
  f.put('a',bad);let r=compare(w,w.delta(['a']));assert.equal(r.status,'error');assert.equal(w.records.get('a').summary.error.code,'SYNTAX');assert.equal(r.blocked,2);
  f.put('a',fixed);r=compare(w,w.delta(['a']));assert.equal(r.status,'checked');assert.equal(r.diagnostics.length,0);assert.equal(r.work.sourceFilesRead,3);
  const digest=crypto.createHash('sha256').update(fixed).digest('hex');assert.equal(w.records.get('a').source.digest,digest);assert.equal(fs.statSync(path.join(f.root,'a.iron')).mtimeMs,f.stamp.getTime());
  direct.put('a',fixed);const dr=compare(d,d.delta(['a']));assert.deepEqual(normalized(w,r),normalized(d,dr));
  assert.equal(dr.work.sourceFilesRead,1);assert.equal(dr.work.interfaceChanges,0);
  const reopened=new F.Workspace(f.root,opts),rr=compare(reopened,reopened.full());assert.deepEqual(normalized(w,r),normalized(reopened,rr));
  if(persistent)assert.equal(rr.cache.summaryHits,3);
 }
});
