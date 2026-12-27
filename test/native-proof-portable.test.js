'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const S=require('../src/native-proof-portable');
const source=fs.readFileSync(path.join(__dirname,'../examples/proof-binary.iron'),'utf8');
const linkerAvailable=name=>{
  const f=process.env.IRON_LLD_DIR?path.join(process.env.IRON_LLD_DIR,name):name;
  const r=cp.spawnSync(f,['--version'],{encoding:'utf8',timeout:5000});return !r.error&&r.status===0&&/LLD/i.test(r.stdout);
};
const havePE=linkerAvailable('lld-link'),haveMach=linkerAvailable('ld64.lld');
const spec=(name,have,fn)=>test(name,{skip:have?false:'Genuine LLVM LLD target linker unavailable'},fn);
for(const target of S.targets){
  spec(target+' genuine executable with independently extracted non-enforcing proof section',target==='windows'?havePE:haveMach,()=>{
    const a=S.issue(source,target,5),i=S.inspect(a.binary),m=S.extract(a.binary,i);
    assert.deepEqual(m,a.manifest);
    assert.equal(i.target,target);assert.equal(m.target,target);
    assert.equal(m.enforcement,false);assert.equal(m.value,5);
    assert.equal(m.sourceProof.proof.engine,'Z3');
    assert.equal(m.sourceProof.proof.result,'unsat');
    assert.equal(m.sourceProof.source,source);
    assert.match(m.claims.scope,/not machine-code equivalence proof/);
    assert.match(m.claims.enforcement,/no Windows AppContainer/);
    if(target==='windows'){
      assert.equal(i.format,'PE32+');assert.equal(i.architecture,'x86_64');
      assert.equal(i.section.name,'.ironprf');assert.equal(i.section.flags&0x20000000,0);
      assert.equal(i.section.flags&0x80000000,0);
    }else{
      assert.equal(i.format,'Mach-O');assert.equal(i.architecture,'arm64');
      assert.equal(i.section.name,'__ironproof');assert.equal(i.section.flags,0);
      assert.equal(i.platform,target==='macos'?1:2);
    }
    const verified=S.verify(a.binary,source);assert.equal(verified.status,'verified');assert.equal(verified.enforcement,false);
  });
}
function rewrite(binary,fn){
  const out=Buffer.from(binary),i=S.inspect(out),m=S.extract(out);
  fn(m);const bytes=Buffer.from(JSON.stringify(m));out.fill(0,i.section.offset,i.section.offset+i.section.size);
  out.write('IRONPRT1',i.section.offset,'ascii');out.writeUInt32LE(bytes.length,i.section.offset+8);bytes.copy(out,i.section.offset+12);
  return out;
}
spec('embedded PE manifest cannot forge enforcement, source proof, linker or native instructions',havePE,()=>{
  const a=S.issue(source,'windows',5),i=S.inspect(a.binary);
  assert.throws(()=>S.verify(rewrite(a.binary,m=>m.enforcement=true)),/Invalid target\/enforcement manifest/);
  for(const alter of [m=>{m.sourceProof.proof.result='sat';},m=>{m.linker.sha256='0'.repeat(64);},m=>{m.value=6;}]){
    assert.throws(()=>S.verify(rewrite(a.binary,alter)),/Exact regenerated native executable\/embedded proof mismatch/);
  }
  const code=i.sections.find(s=>s.flags&0x20000000&&i.entry>=s.vaddr&&i.entry<s.vaddr+s.rawSize);
  const changed=Buffer.from(a.binary);changed[code.offset+i.entry-code.vaddr]^=1;
  assert.throws(()=>S.verify(changed),/Exact regenerated native executable\/embedded proof mismatch/);
  assert.throws(()=>S.verify(a.binary,source+'\n# different'),/Expected source mismatch/);
});
spec('Mach-O proof metadata corruption and cross-platform claims fail',haveMach,()=>{
  const a=S.issue(source,'macos',5),i=S.inspect(a.binary);
  assert.throws(()=>S.verify(rewrite(a.binary,m=>m.target='ios')),/Invalid target\/enforcement manifest/);
  const changed=Buffer.from(a.binary);changed[i.section.offset]^=1;
  assert.throws(()=>S.verify(changed),/Native proof section magic missing/);
  if(i.signatureDescriptor){
    const modified=Buffer.from(a.binary);modified[i.signatureDescriptor.offset]^=1;
    assert.throws(()=>S.verify(modified),/Exact regenerated native executable\/embedded proof mismatch/);
  }
});
spec('fresh file workflow verifies actual native executable with expected source and refuses overwrite',havePE,()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'iron-native-proof-test-'));
  try{
    const dir=path.join(parent,'release'),src=path.join(parent,'source.iron');fs.writeFileSync(src,source);
    const receipt=S.write(source,'windows',dir,5);assert.equal(receipt.status,'issued');assert.equal(receipt.enforcement,false);
    assert.equal(S.verifyFiles(path.join(dir,'kernel.exe'),src).status,'verified');
    assert.throws(()=>S.write(source,'windows',dir,5),/Choose a new/);
    assert.throws(()=>S.issue(source,'linux',5),/Supported non-enforcing/);
    assert.throws(()=>S.issue(source,'windows',1025),/Outside|outside/);
  }finally{fs.rmSync(parent,{recursive:true,force:true});}
});
