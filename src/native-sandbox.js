'use strict';
// Restricted self-sandboxing ELF profile. A source/WASM proof does NOT prove
// arbitrary native translation. We regenerate trusted toolchain output and
// compare exact bytes; kernel policy is separately verified by child probes.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const crypto=require('node:crypto'),cp=require('node:child_process');
const proof=require('./proof-binary'),B=require('./backend'),I=require('./iron');
const FORMAT='IRON-ELF-SANDBOX/1', MAGIC=Buffer.from('IRONSBX1'), SIZE=262144,LIMIT=2*1024*1024;
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const requireValid=(ok,msg)=>{if(!ok)throw Error(msg);};
const policy=Object.freeze({
  architecture:'AUDIT_ARCH_X86_64',kernel:'Linux seccomp BPF',
  setup:['PR_SET_NO_NEW_PRIVS=1','PR_GET_NO_NEW_PRIVS=1','SECCOMP_SET_MODE_FILTER'],
  permittedAfterSetup:['write(fd=1)','write(fd=2)','exit','exit_group'],
  allOtherSyscalls:'EPERM',wrongArchitecture:'KILL_PROCESS',
  inputs:'one bounded integer from argv; no read syscall',
  inheritedOutputs:'stdout/stderr only; host controls what those descriptors point to',
  failClosedExit:125,landlock:false
});
function execute(bin,args,opts={}){
  const r=cp.spawnSync(bin,args,{encoding:null,timeout:30000,maxBuffer:4*1024*1024,...opts});
  requireValid(!r.error&&r.status===0,'Native sandbox compiler failed: '+String(r.error||r.stderr||r.signal).slice(0,600));
  return r.stdout;
}
function resolveProgram(p) {
  const candidates=path.isAbsolute(p)||p.includes(path.sep)?[p]:(process.env.PATH||'').split(path.delimiter).filter(Boolean).map(d=>path.join(d,p));
  for(const candidate of candidates){
    try{fs.accessSync(candidate,fs.constants.X_OK);if(fs.statSync(candidate).isFile())return fs.realpathSync(candidate);}catch(_){}
  }
  throw Error('Compiler component unavailable: '+p);
}
function compilerIdentity(cc) {
  const id=p=>{const real=resolveProgram(p);return {name:path.basename(real),sha256:sha(fs.readFileSync(real))};};
  const info={gcc:id(cc),version:execute(cc,['--version']).toString('utf8').split('\n')[0]};
  for(const component of ['cc1','as','ld']){
    const resolved=execute(cc,['-print-prog-name='+component]).toString('utf8').trim();
    info[component]=id(resolved);
  }
  info.lowerPySha256=sha(fs.readFileSync(path.join(__dirname,'lower.py')));
  return info;
}
function makeElf(source,witness) {
  requireValid(process.platform==='linux'&&process.arch==='x64','Native sandbox profile requires Linux x86-64 toolchain.');
  const name=witness.certificate.claims.entry,[lo,hi]=witness.certificate.claims.inputRange;
  requireValid(/^iron_[A-Za-z_][A-Za-z0-9_]*$/.test(name),'Unsupported native symbol.');
  const cc=process.env.IRON_LINUX_CC||'gcc', identity=compilerIdentity(cc);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-sandbox-build-'));
  const runtime=fs.readFileSync(path.join(__dirname,'native-sandbox.c'));
  try{
    const obj=B.build(source,'linux');
    fs.writeFileSync(path.join(dir,'kernel.o'),obj);
    fs.writeFileSync(path.join(dir,'native-sandbox.c'),runtime);
    const flags=['-std=c11','-O2','-nostdlib','-static','-ffreestanding','-fno-pie','-no-pie','-fno-stack-protector','-fno-builtin',
      '-fno-asynchronous-unwind-tables','-fno-unwind-tables','-fno-ident','-Wl,--build-id=none,-z,noexecstack',
      '-DIRON_ENTRY='+name,'-DIRON_LO='+lo,'-DIRON_HI='+hi,'-DIRON_MANIFEST_BYTES='+SIZE,
      'native-sandbox.c','kernel.o','-o','app'];
    execute(cc,flags,{cwd:dir});
    const binary=fs.readFileSync(path.join(dir,'app'));
    return {binary,compiler:identity,kernelObjectSha256:sha(obj),runtimeSha256:sha(runtime),
      profileVerifierSha256:sha(fs.readFileSync(__filename)),command:flags};
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function elfInfo(binary){
  requireValid(Buffer.isBuffer(binary)&&binary.length>=64&&binary.length<=LIMIT,'Invalid ELF size.');
  requireValid(binary.subarray(0,7).equals(Buffer.from([127,69,76,70,2,1,1]))
    &&binary.readUInt16LE(16)===2&&binary.readUInt16LE(18)===62&&binary.readUInt32LE(20)===1,
    'Need static ELF64 x86-64 executable.');
  const u16=i=>binary.readUInt16LE(i),u32=i=>binary.readUInt32LE(i);
  const u64=i=>{const n=binary.readBigUInt64LE(i);requireValid(n<=BigInt(Number.MAX_SAFE_INTEGER),'Unsupported ELF integer.');return Number(n);};
  const phoff=u64(32),shoff=u64(40),phnum=u16(56),shnum=u16(60),stringsIndex=u16(62),entry=u64(24);
  requireValid(u16(52)===64&&u16(54)===56&&u16(58)===64&&phnum>0&&phnum<=32&&shnum>0&&shnum<=256
    &&phoff+56*phnum<=binary.length&&shoff+64*shnum<=binary.length&&stringsIndex<shnum,'Malformed ELF tables.');
  const segments=[];
  for(let i=0;i<phnum;i++){
    const p=phoff+56*i,type=u32(p),flags=u32(p+4),offset=u64(p+8),vaddr=u64(p+16),filesz=u64(p+32),memsz=u64(p+40);
    requireValid(offset+filesz<=binary.length&&filesz<=memsz,'Malformed ELF segment.');
    requireValid(type!==2&&type!==3,'Dynamic loader/dependencies not allowed.');
    if(type===1)requireValid((flags&3)!==3,'Writable/executable ELF segment not allowed.');
    if(type===0x6474e551)requireValid(!(flags&1),'Executable stack not allowed.');
    segments.push({type,flags,offset,vaddr,filesz,memsz});
  }
  requireValid(segments.some(s=>s.type===0x6474e551),'Explicit non-executable stack required.');
  requireValid(segments.some(s=>s.type===1&&s.flags&1&&entry>=s.vaddr&&entry<s.vaddr+s.filesz),'Entry not inside executable bytes.');
  const sections=[];
  for(let i=0;i<shnum;i++){
    const p=shoff+64*i,section={nameIndex:u32(p),type:u32(p+4),flags:u64(p+8),addr:u64(p+16),offset:u64(p+24),size:u64(p+32)};
    if(section.type!==8)requireValid(section.offset+section.size<=binary.length,'Malformed ELF section.');
    sections.push(section);
  }
  const str=sections[stringsIndex];
  requireValid(str.type===3,'Invalid ELF string table.');
  for(const s of sections){
    requireValid(s.nameIndex<str.size,'Malformed ELF section name.');
    const start=str.offset+s.nameIndex,end=binary.indexOf(0,start);
    requireValid(end>=start&&end<str.offset+str.size,'Malformed ELF name terminator.');
    s.name=binary.toString('ascii',start,end);
  }
  const found=sections.filter(s=>s.name==='.iron.manifest');
  requireValid(found.length===1,'Exactly one embedded manifest section required.');
  const m=found[0];
  requireValid(m.type===1&&m.flags===2&&m.size===SIZE&&m.offset>=64,'Invalid embedded manifest size/flags.');
  requireValid(segments.some(s=>s.type===1&&s.flags===4&&m.offset>=s.offset&&m.offset+m.size<=s.offset+s.filesz
    &&m.addr===s.vaddr+m.offset-s.offset),'Manifest must be mapped wholly read-only.');
  for(const s of sections)if(s!==m&&s.type!==8&&s.size>0)requireValid(m.offset+m.size<=s.offset||s.offset+s.size<=m.offset,'Overlapping manifest section.');
  return {entry,manifest:m,sections,segments};
}
function normalized(binary,info=elfInfo(binary)){
  const b=Buffer.from(binary);b.fill(0,info.manifest.offset,info.manifest.offset+SIZE);return b;
}
function encodeManifest(value){
  const json=Buffer.from(JSON.stringify(value),'utf8');
  requireValid(json.length<=SIZE-12,'Embedded manifest exceeds restricted profile limit.');
  const b=Buffer.alloc(SIZE);MAGIC.copy(b);b.writeUInt32LE(json.length,8);json.copy(b,12);return b;
}
function extract(binary,info=elfInfo(binary)){
  const b=binary.subarray(info.manifest.offset,info.manifest.offset+SIZE);
  requireValid(b.subarray(0,8).equals(MAGIC),'Missing embedded IRON sandbox manifest.');
  const n=b.readUInt32LE(8);
  requireValid(n>0&&n<=SIZE-12&&b.subarray(12+n).every(x=>x===0),'Invalid manifest length/padding.');
  let result;try{result=JSON.parse(b.toString('utf8',12,12+n));}catch(_){throw Error('Invalid embedded manifest JSON.');}
  requireValid(result?.format===FORMAT&&typeof result.sourceProof?.source==='string','Unsupported embedded manifest.');
  return result;
}
function issue(source) {
  // Source and WASM witness prove only the scoped arithmetic semantics; no
  // transference of formal guarantees to arbitrary machine-code instructions.
  const witness=proof.issue(source),compiled=makeElf(source,witness);
  const binary=compiled.binary,info=elfInfo(binary),m=info.manifest;
  requireValid(binary.subarray(m.offset,m.offset+SIZE).every(x=>x===0),'Compiler did not produce clean manifest placeholder.');
  const manifest={format:FORMAT,languageVersion:I.version,profile:'restricted-linux-x64-static-elf',
    normalizedElfSha256:sha(normalized(binary,info)),elfBytes:binary.length,
    sourceProof:witness.certificate,wasmWitnessSha256:sha(witness.binary),
    compiler:compiled.compiler,kernelObjectSha256:compiled.kernelObjectSha256,
    runtimeSha256:compiled.runtimeSha256,profileVerifierSha256:compiled.profileVerifierSha256,
    nativeBuildFlags:compiled.command,permissionPolicy:policy,
    claims:{nativeTranslation:'exact locally regenerated bytes; not a formal machine-code equivalence proof',
      embeddedProof:'scope-limited arithmetic/WASM semantic witness, not arbitrary native safety',
      kernelEnforcement:'requires successful no_new_privs and seccomp installation before source calculation',
      enforcementProof:'runtime child probe needed; manifest alone cannot establish host kernel support',
      noDynamicLoader:true,noWritableExecutableSegment:true,trust:'trusted local compiler, verifier, OS, kernel and embedding host; no signer identity'}};
  encodeManifest(manifest).copy(binary,m.offset);
  return {binary,manifest};
}
function verify(binary,expectedSource) {
  const info=elfInfo(binary),manifest=extract(binary,info);
  requireValid(manifest.elfBytes===binary.length&&manifest.normalizedElfSha256===sha(normalized(binary,info)),'Normalized ELF digest mismatch.');
  const source=manifest.sourceProof.source;
  if(expectedSource!==undefined)requireValid(source===expectedSource,'Expected source mismatch.');
  const fresh=issue(source);
  requireValid(fresh.binary.equals(binary),'Exact regenerated ELF/embedded proof mismatch.');
  return {status:'verified',format:FORMAT,profile:manifest.profile,binarySha256:sha(binary),
    normalizedElfSha256:manifest.normalizedElfSha256,sourceSha256:manifest.sourceProof.sourceSha256,
    permissionPolicy:manifest.permissionPolicy,claims:manifest.claims,embeddedProofEngine:manifest.sourceProof.proof.engine};
}
function readCapped(file,limit){requireValid(fs.statSync(file).isFile()&&fs.statSync(file).size<=limit,'File exceeds profile scope.');const b=fs.readFileSync(file);requireValid(b.length<=limit,'File exceeds profile scope.');return b;}
function write(source,destination){
  requireValid(typeof destination==='string'&&!fs.existsSync(destination),'Choose a new sandbox output directory.');
  const {binary,manifest}=issue(source);
  fs.mkdirSync(destination,{mode:0o700});
  fs.writeFileSync(path.join(destination,'kernel.sandbox.elf'),binary,{flag:'wx',mode:0o700});
  fs.writeFileSync(path.join(destination,'kernel.sandbox.manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return {status:'issued',profile:manifest.profile,binarySha256:sha(binary),normalizedElfSha256:manifest.normalizedElfSha256,
    sourceSha256:manifest.sourceProof.sourceSha256,permissionPolicy:manifest.permissionPolicy,claims:manifest.claims,
    files:['kernel.sandbox.elf','kernel.sandbox.manifest.json']};
}
function verifyFiles(binaryPath,sourcePath){
  return verify(readCapped(binaryPath,LIMIT),sourcePath===undefined?undefined:readCapped(sourcePath,I.limits.source).toString('utf8'));
}
function runVerified(binaryPath,args,sourcePath){
  requireValid(Array.isArray(args)&&args.length===1&&typeof args[0]==='string'&&args[0].length<=128,
    'Provide one bounded integer or --self-test.');
  const binary=readCapped(binaryPath,LIMIT);
  const checked=verify(binary,sourcePath===undefined?undefined:readCapped(sourcePath,I.limits.source).toString('utf8'));
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-sandbox-run-'));
  try{
    // Execute the verified bytes, not the mutable original path.
    const executable=path.join(dir,'verified.elf');
    fs.writeFileSync(executable,binary,{flag:'wx',mode:0o700});
    requireValid(fs.readFileSync(executable).equals(binary),'Private staged executable differs.');
    const r=cp.spawnSync(executable,args,{encoding:'utf8',timeout:5000,maxBuffer:64*1024});
    requireValid(!r.error,'Sandbox child failed to run: '+String(r.error));
    return {status:r.status===0?'ok':r.status===125?'enforcement-unavailable':'failed',
      exitCode:r.status,signal:r.signal,stdout:r.stdout,stderr:r.stderr,binarySha256:checked.binarySha256};
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
module.exports=Object.freeze({issue,verify,write,verifyFiles,runVerified,elfInfo,extract});
