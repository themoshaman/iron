'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const S=require('../src/sandbox-trap'),N=require('../src/native-sandbox'),H=require('../src/heal');
const original=fs.readFileSync(path.join(__dirname,'../examples/contracts/rate.iron'),'utf8');
const wire=fs.readFileSync(path.join(__dirname,'../evidence/native/failure.irontrace'),'utf8');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const active=process.platform==='linux'&&process.arch==='x64';
const spec=(name,fn)=>test(name,{skip:!active},fn);
const temp=fn=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-orbit-trap-test-'));try{return fn(d);}finally{fs.rmSync(d,{recursive:true,force:true});}};
const app=(dir,source)=>{const r=S.write(source,dir);return path.join(dir,r.files[0]);};
spec('static ELF manifest binds deterministic finite-domain source/trap behavior',()=>{
  const a=S.issue(original),b=S.issue(original),m=S.extract(a.binary);
  assert.ok(a.binary.equals(b.binary));assert.deepEqual(m,a.manifest);
  assert.equal(m.nativeWireVersion,'0.4.0');assert.equal(m.finiteDomain.cases,1024);
  assert.equal(m.finiteDomain.successes,992);assert.equal(m.finiteDomain.reachableZeroTraps,32);
  assert.deepEqual(m.finiteDomain.trapLocations,['3:16']);
  assert.match(m.claims.scope,/not a totality proof/);
  assert.deepEqual(m.permissionPolicy.permittedAfterSetup,['write(fd=1)','write(fd=2)','exit','exit_group']);
  assert.equal(S.verify(a.binary,original).status,'verified');
});
spec('real child trap retains 206-byte trace and positive calculation plus invalid control',()=>temp(d=>{
  const f=app(path.join(d,'original'),original);
  const r=S.runVerified(f,[0,0]);assert.equal(r.status,'trap');assert.equal(r.exitCode,70);
  assert.equal(r.traceBytes,206);assert.equal(r.stderr,wire);assert.equal(r.stdout,'');
  assert.deepEqual(r.trace,JSON.parse(wire));
  const good=S.runVerified(f,['7','2']);assert.equal(good.status,'ok');assert.equal(good.stdout,'350\n');
  const invalid=S.runVerified(f,['32','0']);assert.equal(invalid.status,'invalid-input');assert.equal(invalid.exitCode,64);
  assert.equal(invalid.stdout,'');assert.equal(invalid.stderr,'');assert.equal(invalid.trace,null);
  const probe=S.runVerified(f,['--self-test']);assert.equal(probe.status,'self-test');
  assert.equal(probe.stdout,'IRON sandbox enforced: getpid/openat/socket/write(fd=9) denied EPERM\n');
  const h=H.propose(r.trace);assert.equal(h.report.preserved,992);assert.equal(h.report.repaired,32);
  const fixed=app(path.join(d,'candidate'),h.candidate);
  const repaired=S.runVerified(fixed,[0,0]);assert.equal(repaired.status,'ok');assert.equal(repaired.exitCode,0);
  assert.equal(repaired.stdout,'0\n');assert.equal(repaired.trace,null);
}));
spec('entire original and repaired domains execute as real verified child matrices (2048 total)',()=>temp(d=>{
  const f=app(path.join(d,'original'),original);
  const m=S.runCases(f);assert.equal(m.status,'verified-matrix');assert.equal(m.cases,1024);
  assert.equal(m.successes,992);assert.equal(m.traps,32);assert.equal(m.invalid,0);
  const candidate=H.propose(JSON.parse(wire)).candidate,fix=app(path.join(d,'candidate'),candidate);
  const post=S.runCases(fix);assert.equal(post.cases,1024);assert.equal(post.successes,1024);assert.equal(post.traps,0);
  assert.equal(post.invalid,0);assert.notEqual(post.runtimeRowsSha256,m.runtimeRowsSha256);
}));
spec('real child cannot calculate or emit trap when kernel policy installation is denied',()=>temp(d=>{
  const f=app(path.join(d,'original'),original),src=path.join(d,'block.c'),exe=path.join(d,'block');
  fs.writeFileSync(src,`#include <stddef.h>
#include <linux/filter.h>
#include <linux/seccomp.h>
#include <linux/prctl.h>
#include <asm/unistd.h>
#include <sys/prctl.h>
#include <unistd.h>
int main(int argc,char **argv){
  if(argc!=2)return 9;
  struct sock_filter f[]={BPF_STMT(BPF_LD|BPF_W|BPF_ABS,offsetof(struct seccomp_data,nr)),
    BPF_JUMP(BPF_JMP|BPF_JEQ|BPF_K,__NR_seccomp,0,1),BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ERRNO|1),
    BPF_STMT(BPF_RET|BPF_K,SECCOMP_RET_ALLOW)};
  struct sock_fprog p={sizeof(f)/sizeof(f[0]),f};
  if(prctl(PR_SET_NO_NEW_PRIVS,1,0,0,0)||prctl(PR_SET_SECCOMP,SECCOMP_MODE_FILTER,&p))return 10;
  char *args[]={argv[1],"0","0",0};execv(argv[1],args);return 11;
}`);
  const cc=cp.spawnSync(process.env.IRON_LINUX_CC||'gcc',[src,'-o',exe],{encoding:'utf8',timeout:10000});
  assert.equal(cc.status,0,cc.stderr);const r=cp.spawnSync(exe,[f],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,125,r.stderr);assert.equal(r.stdout,'');assert.equal(r.stderr,'IRON sandbox enforcement unavailable\n');
}));
spec('recomputed normalized ELF hash and forged finite-domain claims cannot bless tampering',()=>{
  const {binary}=S.issue(original),i=N.elfInfo(binary),seg=i.segments.find(s=>s.type===1&&(s.flags&1)&&i.entry>=s.vaddr&&i.entry<s.vaddr+s.filesz);
  const changed=Buffer.from(binary);changed[seg.offset+i.entry-seg.vaddr]^=1;
  assert.throws(()=>S.verify(changed),/Normalized ELF digest mismatch/);
  const normalized=Buffer.from(changed);normalized.fill(0,i.manifest.offset,i.manifest.offset+i.manifest.size);
  function rewrite(b,fn){
    const out=Buffer.from(b),m=S.extract(out);fn(m);const data=Buffer.from(JSON.stringify(m));
    out.fill(0,i.manifest.offset,i.manifest.offset+i.manifest.size);out.write('IRONTRP1',i.manifest.offset);out.writeUInt32LE(data.length,i.manifest.offset+8);data.copy(out,i.manifest.offset+12);
    return out;
  }
  assert.throws(()=>S.verify(rewrite(changed,m=>{m.normalizedElfSha256=hash(normalized);})),/Exact regenerated native trap ELF\/manifest mismatch/);
  assert.throws(()=>S.verify(rewrite(binary,m=>{m.finiteDomain.reachableZeroTraps=0;})),/Exact regenerated native trap ELF\/manifest mismatch/);
  assert.throws(()=>S.verify(binary,original+'\n'),/Expected source mismatch/);
});
spec('unsupported effect/source/overflow and stale output directory fail closed',()=>temp(d=>{
  for(const source of [
    'use Clock.now fn rate(x:Int[0..1])->Int {now()}',
    'fn rate(x:Int[0..50000])->Int{x*x}',
    'fn rate(x:Int[0..10])->Int{let y=x y}',
    'fn rate(x:Int[0..1])->Int{x%1}'
  ])assert.throws(()=>S.issue(source));
  const output=path.join(d,'build'),f=app(output,original),sourcePath=path.join(d,'original.iron');fs.writeFileSync(sourcePath,original);
  assert.equal(S.verifyFiles(f,sourcePath).status,'verified');assert.throws(()=>S.write(original,output),/Choose a new/);
}));
