'use strict';
const {test}=require('node:test'), A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:child_process');
const root=P.resolve(__dirname,'..'),cli=P.join(root,'iron.js');
const call=(...args)=>C.spawnSync(process.execPath,[cli,...args],{cwd:root,encoding:'utf8',timeout:90000});
const folder=t=>{const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-forge-entry-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));return d;};
const put=(d,n,s)=>{const p=P.join(d,n);F.writeFileSync(p,s);return p;};
test('entrypoint default check defers advanced obligations, explicit --full still rejects them',t=>{
 const d=folder(t),f=put(d,'bad.iron','fn add(x:Int[0..2])->Int ensure output < x {x+1}\n');
 const fast=call('check',f,'--no-cache','--json');A.equal(fast.status,0,fast.stderr||fast.stdout);const r=JSON.parse(fast.stdout);A.equal(r.tier,'frontend-only');A.equal(r.executionAuthorized,false);A.equal(r.proofs,'deferred');A.equal(r.deferred.length,1);
 const deep=call('check',f,'--full','--json');A.notEqual(deep.status,0);A.equal(JSON.parse(deep.stdout).status,'error');
});
test('unsupported proof never appears verified in aggregate JSON even when finite checks passed',t=>{
 const d=folder(t),f=put(d,'limited.iron','fn div(x:Int[1..3])->Int ensure output >= 0 {x/2}\nverify "d" {div(1)==0}\n');
 const v=call('verify',f,'--json');A.equal(v.status,3,v.stderr||v.stdout);const r=JSON.parse(v.stdout);A.equal(r.status,'unchecked');A.equal(r.testStatus,'verified');A.equal(r.tier2.status,'unchecked');
});
test('profile constraints cannot be bypassed by test/verify mode',t=>{
 const d=folder(t);
 for(const annotation of ['@sandbox','@replayable']){
  const f=put(d,annotation.slice(1)+'.iron',annotation+'\nfn add(x:Int[0..2])->Int {x+1}\nverify "a" {add(1)==2}\n');
  for(const cmd of ['verify','test','run']){const r=call(cmd,f,'--json');A.notEqual(r.status,0);A.equal(JSON.parse(r.stdout).status,'error');}
 }
});
test('test command does not certify a program with no test blocks',t=>{
 const d=folder(t),f=put(d,'only.iron','fn add(x:Int[0..2])->Int ensure output > x {x+1}\n');
 const r=call('test',f,'--json');A.notEqual(r.status,0);A.notEqual(JSON.parse(r.stdout).status,'verified');
});
test('strict policy still requires both a test and a guard; contract alone cannot certify',t=>{
 const d=folder(t),f=put(d,'strict.iron','fn add(x:Int[0..2])->Int ensure output > x {x+1}\n');
 const r=call('verify',f,'--policy','--json');A.notEqual(r.status,0);A.notEqual(JSON.parse(r.stdout).status,'verified');
});
