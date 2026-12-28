'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {Workspace,FORMAT}=require('../src/incremental-forge');
test('resident reuse is restricted to untouched source and unchanged complete namespace, with cold lexical/type/effect parity',t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-export-reuse-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));const put=(name,s)=>fs.writeFileSync(path.join(d,name+'.iron'),s);
 const row=(file,dependencies,allow=[])=>({file:file+'.iron',dependencies,allow});
 fs.writeFileSync(path.join(d,'iron-forge.json'),JSON.stringify({format:FORMAT,modules:{hub:row('hub',[],['Clock']),a:row('a',['hub']),b:row('b',['hub']),c:row('c',['a','b']),d:row('d',['c'])}}));
 const original='pub fn hot(x:Int)->Int needs {} {x} pub fn spare(x:Int)->Int needs {} {x}';put('hub',original);put('a','pub fn a(x:Int)->Int needs {} {hot(x)}');put('b','pub fn b(x:Int)->Int needs {} {x}');put('c','pub fn c(x:Int)->Int needs {} {a(x)+b(x)}');put('d','pub fn d(x:Int)->Int needs {} {c(x)}');
 const w=new Workspace(d,{cache:false});assert.equal(w.full().status,'checked');
 const project=r=>JSON.stringify([...r.records].map(([n,x])=>[n,x.source,x.summary.status,x.summary.error,x.summary.exports,x.summary.effects,x.summary.usedEffects,x.summary.deferred,x.summary.strictTypes,x.summary.stats]));
 function delta(changed,expect,checks,reuses,blocked){const r=w.delta(changed);const cold=new Workspace(d,{cache:false});const c=cold.full();assert.equal(r.status,expect);assert.deepEqual(r.diagnostics,c.diagnostics);assert.equal(project(w),project(cold));assert.equal(r.work.modulesChecked,checks);assert.equal(r.work.modulesInterfaceReused,reuses);assert.equal(r.work.modulesBlocked,blocked);return r;}
 put('hub',original.replace('spare(x:Int)->Int needs {} {x}','spare(x:Int)->Bool needs {} {x==1}'));delta(['hub'],'checked',1,2,0);
 // Editing an unreported source encountered by propagation must not reuse it.
 put('b','pub fn b(x:Int)->Int needs {} {spare(x)}');put('hub','use Clock.now '+original.replace('spare(x:Int)->Int needs {} {x}','spare(x:Int)->Int needs {Clock} {x+now()}'));let r=delta(['hub'],'error',2,1,2);assert.equal(r.diagnostics.find(x=>x.module==='b').code,'EFFECT');
 put('hub',original);put('b','pub fn b(x:Int)->Int needs {} {x}');delta(['hub','b'],'checked',4,1,0);
 put('hub',original.replace('hot(x:Int)->Int needs {} {x}','hot(x:Int)->Bool needs {} {x==1}'));r=delta(['hub'],'error',2,1,2);assert.equal(r.diagnostics.find(x=>x.module==='a').code,'TYPE');
 put('hub',original);delta(['hub'],'checked',4,1,0);
 // Added names must invalidate all direct clients, even a client with no call.
 put('hub',original+' pub fn b(x:Int)->Int needs {} {x}');r=delta(['hub'],'error',3,0,2);assert.equal(r.diagnostics.find(x=>x.module==='b').code,'DUPLICATE');
});
