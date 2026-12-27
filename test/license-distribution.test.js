'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),dx=require('../src/dx-foundry');
const root=path.resolve(__dirname,'..');
const names=['LICENSE','NOTICE','LICENSE_SCOPE.md','THIRD_PARTY_NOTICES.md'];
function tmp(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron license '));t.after(()=>fs.rmSync(d,{force:true,recursive:true}));return d;}
test('licensed portable install retains exact project license and notice',t=>{
 const dest=path.join(tmp(t),'installed');
 dx.install(dest,{verify:true});
 for(const name of [...names,"SOURCE-DISTRIBUTION-MANIFEST.json","SOURCE-SMOKE.log"])assert.deepEqual(fs.readFileSync(path.join(dest,name)),fs.readFileSync(path.join(root,name)));
 assert.ok(dx.verifyRelease(dest).checked>0);
});
test('licensed VSIX retains project notices and Apache metadata',t=>{
 const dest=path.join(tmp(t),'iron.vsix');dx.vscode(dest);
 const b=fs.readFileSync(dest),rows=new Map();let pos=0;
 while(pos+30<=b.length&&b.readUInt32LE(pos)===0x04034b50){
  assert.equal(b.readUInt16LE(pos+8),0); // deterministic stored record
  const size=b.readUInt32LE(pos+18),len=b.readUInt16LE(pos+26),extra=b.readUInt16LE(pos+28),start=pos+30+len+extra;
  const name=b.subarray(pos+30,pos+30+len).toString('utf8');rows.set(name,b.subarray(start,start+size));pos=start+size;
 }
 for(const name of names)assert.deepEqual(rows.get('extension/'+name),fs.readFileSync(path.join(root,name)));
 assert.equal(JSON.parse(rows.get('extension/package.json')).license,'Apache-2.0');
});
