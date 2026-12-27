'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const S=require('../src/native-sandbox');
const source=fs.readFileSync(path.join(__dirname,'../examples/proof-binary.iron'),'utf8');
const enabled=process.platform==='linux'&&process.arch==='x64';
const spec=(name,fn)=>test(name,{skip:!enabled},fn);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const temp=fn=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-native-sandbox-test-'));try{return fn(d);}finally{fs.rmSync(d,{recursive:true,force:true});}};
const child=(bin,args)=>cp.spawnSync(bin,args,{encoding:'utf8',timeout:4000});
function app(d,binary){const f=path.join(d,'app');fs.writeFileSync(f,binary,{mode:0o700});return f;}
function rewriteManifest(binary,mutate){
  const out=Buffer.from(binary),{manifest:m}=S.elfInfo(out),manifest=S.extract(out);
  mutate(manifest);
  const bytes=Buffer.from(JSON.stringify(manifest));
  out.fill(0,m.offset,m.offset+m.size);
  out.write('IRONSBX1',m.offset,'ascii');out.writeUInt32LE(bytes.length,m.offset+8);bytes.copy(out,m.offset+12);
  return out;
}
spec('ELF manifest independently binds exact regenerated static native executable and source proof',()=>{
  const issued=S.issue(source),repeat=S.issue(source);
  assert.ok(issued.binary.equals(repeat.binary));
  const info=S.elfInfo(issued.binary),manifest=S.extract(issued.binary);
  assert.deepEqual(manifest,issued.manifest);
  assert.equal(manifest.profile,'restricted-linux-x64-static-elf');
  assert.equal(manifest.sourceProof.proof.engine,'Z3');
  assert.equal(manifest.sourceProof.proof.result,'unsat');
  const normalized=Buffer.from(issued.binary);normalized.fill(0,info.manifest.offset,info.manifest.offset+info.manifest.size);
  assert.equal(hash(normalized),manifest.normalizedElfSha256);
  assert.equal(info.manifest.flags,2);
  assert.equal(manifest.elfBytes,issued.binary.length);
  assert.deepEqual(manifest.permissionPolicy.permittedAfterSetup,['write(fd=1)','write(fd=2)','exit','exit_group']);
  assert.match(manifest.claims.nativeTranslation,/not a formal machine-code equivalence proof/);
  assert.ok(info.segments.every(s=>s.type!==2&&s.type!==3));
  assert.equal(S.verify(issued.binary,source).status,'verified');
});
spec('real kernel policy permits calculation and denies synthetic syscall probes in child only',()=>temp(d=>{
  const {binary}=S.issue(source);assert.equal(S.verify(binary,source).status,'verified');
  const f=app(d,binary);
  for(const [n,result] of [[0,3],[1,4],[5,28],[1024,1048579]]){
    const r=child(f,[String(n)]);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout,result+'\n');
  }
  const probe=child(f,['--self-test']);assert.equal(probe.status,0,probe.stderr);
  assert.equal(probe.stdout,'IRON sandbox enforced: getpid/openat/socket/write(fd=9) denied EPERM\n');
  for(const invalid of ['-1','1025','x','2147483649','5abc','']) {
    const r=child(f,[invalid]);assert.equal(r.status,64,r.stderr);assert.equal(r.stdout,'');
  }
  const bad=child(f,[]);assert.equal(bad.status,64);assert.equal(bad.stdout,'');
}));
spec('real parent filter denial of installation yields fail-closed exit before calculation',()=>temp(d=>{
  const {binary}=S.issue(source),f=app(d,binary);
  // This helper installs a more restrictive filter in its own test child
  // before exec. It denies only the seccomp syscall, including the target's
  // attempted installation. It makes no host setting changes.
  const helper=path.join(d,'block.c'),block=path.join(d,'block');
  fs.writeFileSync(helper,`#include <stddef.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <linux/prctl.h>
#include <asm/unistd.h>
#include <sys/prctl.h>
#include <unistd.h>
#include <stdio.h>
int main(int argc,char **argv){
  if(argc!=2)return 9;
  struct sock_filter f[]={
    BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),
    BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,__NR_seccomp,0,1),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|1),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)};
  struct sock_fprog p={sizeof(f)/sizeof(f[0]),f};
  if(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)||prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&p)){perror("test outer filter");return 10;}
  char *args[]={argv[1],"5",0};execv(argv[1],args);perror("test exec");return 11;
}`);
  const compiled=child(process.env.IRON_LINUX_CC||'gcc',[helper,'-o',block]);assert.equal(compiled.status,0,compiled.stderr);
  const denied=child(block,[f]);
  assert.equal(denied.status,125,denied.stderr);assert.equal(denied.stdout,'');
  assert.equal(denied.stderr,'IRON sandbox enforcement unavailable\n');
}));
spec('machine-code tampering cannot be hidden by attacker-recomputed normalized ELF digest',()=>{
  const {binary}=S.issue(source),info=S.elfInfo(binary);
  const s=info.segments.find(x=>x.type===1&&(x.flags&1)&&info.entry>=x.vaddr&&info.entry<x.vaddr+x.filesz);
  const changed=Buffer.from(binary);changed[s.offset+info.entry-s.vaddr]^=1;
  assert.throws(()=>S.verify(changed),/Normalized ELF digest mismatch/);
  const normalized=Buffer.from(changed);normalized.fill(0,info.manifest.offset,info.manifest.offset+info.manifest.size);
  const forged=rewriteManifest(changed,m=>{m.normalizedElfSha256=hash(normalized);});
  assert.throws(()=>S.verify(forged),/Exact regenerated ELF\/embedded proof mismatch/);
});
spec('manifest permission, solver and tool identity forgeries fail; trusted source pin enforced',()=>{
  const {binary}=S.issue(source);
  for(const alter of [
    m=>{m.permissionPolicy.permittedAfterSetup.push('socket');},
    m=>{m.sourceProof.proof.result='sat';},
    m=>{m.compiler.gcc.sha256='0'.repeat(64);},
    m=>{m.claims.nativeTranslation='all native code formally proved safe';}
  ])assert.throws(()=>S.verify(rewriteManifest(binary,alter)),/Exact regenerated ELF\/embedded proof mismatch/);
  assert.throws(()=>S.verify(binary,source+'\n# changed'),/Expected source mismatch/);
});
spec('restricted source and unsupported binary fail closed; fresh file APIs and verified child execution',()=>temp(d=>{
  const out=path.join(d,'release'),src=path.join(d,'input.iron');fs.writeFileSync(src,source);
  const receipt=S.write(source,out);assert.equal(receipt.status,'issued');
  const f=path.join(out,'kernel.sandbox.elf');
  assert.equal(S.verifyFiles(f,src).status,'verified');
  const r=S.runVerified(f,['5'],src);assert.equal(r.status,'ok');assert.equal(r.stdout,'28\n');
  assert.throws(()=>S.write(source,out),/Choose a new/);
  assert.throws(()=>S.issue('use Clock.now kernel s(x:Int[0..5])->Int{x}'));
  assert.throws(()=>S.verify(Buffer.from([0,97,115,109,1,0,0,0])),/Invalid ELF size/);
  const bytes=fs.readFileSync(f);bytes[0]^=1;fs.writeFileSync(f,bytes);
  assert.throws(()=>S.runVerified(f,['5'],src));
}));
