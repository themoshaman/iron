'use strict';
// A separate, compact external-manifest format; no embedded proof or SMT.
// Reuse exact policy and recorder generators, not a new security policy.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const I=require('./iron'),B=require('./backend'),T=require('./sandbox-trap');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const FORMAT='IRON-COMPACT-GUARD/1',LIMIT=512*1024;
const policy={architecture:'AUDIT_ARCH_X86_64',setup:['PR_SET_NO_NEW_PRIVS=1','PR_GET_NO_NEW_PRIVS=1','SECCOMP_SET_MODE_FILTER'],
  allowed:['write(fd=1)','write(fd=2)','exit','exit_group'],otherSyscalls:'EPERM',otherArchitecture:'KILL_PROCESS',startupFailure:125};
const trustedFile=path.join(__dirname,'native-sandbox.c');
function compactCode(code){
  const manifest='__attribute__((used,section(".iron.manifest"),aligned(16)))\nconst unsigned char iron_embedded_manifest[IRON_MANIFEST_BYTES]={0};';
  need(code.includes(manifest),'Trusted runtime placeholder changed; compact generation withheld.');
  return code.replace(manifest,'/* Separate compact format: external manifest; no embedded reserved proof region. */');
}
function inspect(binary){
  need(Buffer.isBuffer(binary)&&binary.length>=64&&binary.length<=LIMIT,'Invalid compact artifact size.');
  need(binary.subarray(0,7).equals(Buffer.from([127,69,76,70,2,1,1]))&&binary.readUInt16LE(16)===2&&binary.readUInt16LE(18)===62,'Expected ELF64 static x64 executable.');
  const u64=i=>{const n=binary.readBigUInt64LE(i);need(n<=BigInt(Number.MAX_SAFE_INTEGER),'Invalid ELF integer.');return Number(n);};
  const off=u64(32),entry=u64(24),count=binary.readUInt16LE(56);
  need(count>0&&count<=32&&binary.readUInt16LE(54)===56&&off+count*56<=binary.length,'Invalid ELF header bounds.');
  let stack=false,code=false;
  for(let i=0;i<count;i++){
    const p=off+i*56,t=binary.readUInt32LE(p),f=binary.readUInt32LE(p+4),o=u64(p+8),v=u64(p+16),sz=u64(p+32),mem=u64(p+40);
    need(o+sz<=binary.length&&sz<=mem&&![2,3].includes(t),'Dynamic or malformed segment.');
    if(t===1){need((f&3)!==3,'Writable/executable segment.');if((f&1)&&entry>=v&&entry<v+sz)code=true;}
    if(t===0x6474e551){need(!(f&1),'Executable stack.');stack=true;}
  }
  need(stack&&code,'Missing non-executable stack or executable entry.');return true;
}
function issue(source,originalSource=source){
  const directive=require("./progressive-forge").inspectDirectives(originalSource);
  need(directive.source===source&&!directive.replayable,"Compact source/directive normalization differs.");
  need(process.platform==='linux'&&process.arch==='x64','Compact guarded requires Linux x86-64 native toolchain.');
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-guarded-'));
  try{
    const c=I.compile(source),kernel=c.program.some(x=>x.kind==='kernel');
    let code,domain,defs,objectHash=null,extra=[];
    const trusted=fs.readFileSync(trustedFile,'utf8');
    if(kernel){
      const k=B.representation(source),rows=I.domain(source,k.name.slice(5));
      need(rows.length>0&&rows.every(r=>!r.error&&Number.isSafeInteger(r.value)),'Kernel guarded finite-domain result failed.');
      const object=B.build(source,'linux');fs.writeFileSync(path.join(d,'kernel.o'),object);objectHash=sha(object);
      code=compactCode(trusted);defs=['-DIRON_ENTRY='+k.name,'-DIRON_LO='+k.lo,'-DIRON_HI='+k.hi];extra=['kernel.o'];
      domain={cases:rows.length,successes:rows.length,traps:0,rowsSha256:sha(JSON.stringify(rows))};
    }else{
      const p=T.compileProfile(source),g=T.generate(p);
      code=compactCode(g.code);defs=['-DIRON_ENTRY=unused','-DIRON_LO=0','-DIRON_HI=0'];
      domain={cases:p.rows.length,successes:p.successes,traps:p.traps,rowsSha256:sha(JSON.stringify(p.rows)),ranges:p.steps};
    }
    fs.writeFileSync(path.join(d,'runtime.c'),code);
    const cc=process.env.IRON_LINUX_CC||'gcc',compiler=T.compilerIdentity(cc);
    const flags=['-std=c11','-Os','-nostdlib','-static','-ffreestanding','-fno-pie','-no-pie','-fno-stack-protector','-fno-builtin',
      '-fno-asynchronous-unwind-tables','-fno-unwind-tables','-fno-ident','-s','-Wl,--build-id=none,-z,noexecstack','-DIRON_MANIFEST_BYTES=0',...defs,'runtime.c',...extra,'-o','app'];
    const r=cp.spawnSync(cc,flags,{cwd:d,timeout:30000,encoding:'utf8'});
    need(!r.error&&r.status===0,'Compact guarded build failed: '+String(r.error||r.stderr||r.signal).slice(0,1000));
    const binary=fs.readFileSync(path.join(d,'app'));inspect(binary);
    return {binary,manifest:{format:FORMAT,version:I.version,target:'linux',source,sourceSha256:sha(source),binarySha256:sha(binary),binaryBytes:binary.length,
      originalSource:directive.originalSource,originalSourceSha256:directive.sourceSha256,directives:directive.directives,kind:kernel?'kernel':'fn',runtimeRecorder:!kernel,finiteDomain:domain,generatedRuntimeSha256:sha(code),trustedPolicySha256:sha(trusted),objectHash,compiler,flags,policy,
      scope:'Exact locally regenerated native artifact, exhaustive supported finite input-domain check and static expression/range analysis. No SMT or proof-carrying native section. Runtime policy must actually install; no claim from manifest alone.'}};
  }finally{fs.rmSync(d,{recursive:true,force:true});}
}
function verify(binary,manifest,source){
  need(manifest?.format===FORMAT&&typeof manifest.source==='string','Invalid compact external manifest.');inspect(binary);
  need(sha(binary)===manifest.binarySha256,'Compact artifact digest mismatch.');
  need(typeof manifest.originalSource==='string','Missing original source binding.');
  if(source!==undefined)need(source===manifest.originalSource,'Compact expected original source mismatch.');
  const fresh=issue(manifest.source,manifest.originalSource);
  need(fresh.binary.equals(binary)&&JSON.stringify(fresh.manifest)===JSON.stringify(manifest),'Exact compact artifact/manifest rebuild mismatch.');
  return {status:'verified-rebuild',format:FORMAT,binarySha256:sha(binary),finiteDomain:fresh.manifest.finiteDomain,proof:false,runtimeObserved:false};
}
module.exports={issue,verify};
