'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:child_process');
const cli=P.resolve(__dirname,'../iron.js');
test('verify-profile rejects oversized regular input before accepting artifact bytes',t=>{
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-temper-size-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));const p=P.join(d,'big');
 const fd=F.openSync(p,'wx');F.ftruncateSync(fd,64*1024*1024);F.closeSync(fd);
 const r=C.spawnSync(process.execPath,[cli,'verify-profile',p,P.join(d,'missing.json'),'--json'],{encoding:'utf8',timeout:10000});
 A.notEqual(r.status,0);A.match(JSON.parse(r.stdout).error.message,/bounded regular file/);
});
test('verify-profile rejects non-regular input rather than treating it as binary',t=>{
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-temper-dir-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));
 const r=C.spawnSync(process.execPath,[cli,'verify-profile',d,P.join(d,'missing.json'),'--json'],{encoding:'utf8',timeout:10000});
 A.notEqual(r.status,0);A.equal(JSON.parse(r.stdout).status,'error');A.match(JSON.parse(r.stdout).error.message,/bounded regular file|EISDIR/);
});

test('verify-profile refuses a named pipe without blocking',{skip:process.platform!=='linux'},t=>{
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-temper-pipe-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));const p=P.join(d,'pipe');
 A.equal(C.spawnSync('mkfifo',[p]).status,0);const r=C.spawnSync(process.execPath,[cli,'verify-profile',p,P.join(d,'missing.json'),'--json'],{encoding:'utf8',timeout:3000});
 A.equal(r.status,2);A.match(JSON.parse(r.stdout).error.message,/bounded regular file/);
});
