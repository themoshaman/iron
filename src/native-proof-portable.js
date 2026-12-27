'use strict';
// Non-enforcing native artifact metadata for real PE and Mach-O executables.
// The manifest is embedded *before* genuine linking (so a Mach-O ad-hoc
// signature, if produced by LLD, is not invalidated by post-link rewriting).
// The embedded proof concerns source/WASM arithmetic only, not native safety.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const P=require('./proof-binary'),B=require('./backend'),I=require('./iron');
const FORMAT='IRON-NATIVE-PROOF/1',MAGIC=Buffer.from('IRONPRT1'),SIZE=262144,LIMIT=4*1024*1024;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const need=(v,msg)=>{if(!v)throw Error(msg);};
const targets=['windows','macos','ios'];
function run(bin,args,opts={}){
  const r=cp.spawnSync(bin,args,{timeout:30000,maxBuffer:4*1024*1024,encoding:null,...opts});
  need(!r.error&&r.status===0,'Native proof tool failed: '+String(r.error||r.stderr||r.signal).slice(0,1000));return r.stdout;
}
function resolve(p){
  for(const f of (path.isAbsolute(p)||p.includes(path.sep)?[p]:(process.env.PATH||'').split(path.delimiter).filter(Boolean).map(d=>path.join(d,p)))){
    try{fs.accessSync(f,fs.constants.X_OK);if(fs.statSync(f).isFile())return path.resolve(f);}catch(_){}
  }
  throw Error('Genuine LLVM LLD linker missing: '+p);
}
function linkerFor(target){
  const name=target==='windows'?'lld-link':'ld64.lld';
  const executable=resolve(process.env.IRON_LLD_DIR?path.join(process.env.IRON_LLD_DIR,name):name);
  const version=run(executable,['--version']).toString('utf8').trim();
  need(/LLD/i.test(version),'Unrecognized LLD linker identity.');
  return {executable,identity:{name,version,sha256:sha(fs.readFileSync(fs.realpathSync(executable)))}};
}
function encodeManifest(m){
  const json=Buffer.from(JSON.stringify(m),'utf8');need(json.length<=SIZE-12,'Native embedded manifest exceeds profile limit.');
  const bytes=Buffer.alloc(SIZE);MAGIC.copy(bytes);bytes.writeUInt32LE(json.length,8);json.copy(bytes,12);return bytes;
}
function decodeManifest(bytes){
  need(bytes.length===SIZE&&bytes.subarray(0,8).equals(MAGIC),'Native proof section magic missing.');
  const n=bytes.readUInt32LE(8);
  need(n>0&&n<=SIZE-12&&bytes.subarray(12+n).every(x=>x===0),'Malformed native proof section.');
  let m;try{m=JSON.parse(bytes.toString('utf8',12,12+n));}catch(_){throw Error('Invalid embedded native manifest JSON.');}
  need(m?.format===FORMAT&&typeof m.sourceProof?.source==='string','Unsupported native manifest.');
  return m;
}
function inspectPE(b){
  const pe=b.readUInt32LE(0x3c);need(pe>=64&&pe+24<=b.length&&b.subarray(pe,pe+4).equals(Buffer.from([80,69,0,0])),'Invalid PE header.');
  const machine=b.readUInt16LE(pe+4),n=b.readUInt16LE(pe+6),opts=b.readUInt16LE(pe+20),characteristics=b.readUInt16LE(pe+22),opt=pe+24,table=opt+opts;
  need(machine===0x8664&&n>0&&n<=96&&opts>=112&&table+40*n<=b.length&&(characteristics&2)&&b.readUInt16LE(opt)===0x20b,'Expected Windows x64 executable PE32+.');
  const entry=b.readUInt32LE(opt+16),sections=[];
  for(let i=0;i<n;i++){
    const p=table+40*i,name=b.toString('ascii',p,p+8).replace(/\0.*$/,''),size=b.readUInt32LE(p+8),vaddr=b.readUInt32LE(p+12),rawSize=b.readUInt32LE(p+16),offset=b.readUInt32LE(p+20),flags=b.readUInt32LE(p+36);
    need(offset+rawSize<=b.length,'PE section outside file.');
    sections.push({name,size,vaddr,rawSize,offset,flags});
  }
  need(sections.some(s=>s.flags&0x20000000&&entry>=s.vaddr&&entry<s.vaddr+s.rawSize),'PE entry not in executable section.');
  const found=sections.filter(s=>s.name==='.ironprf');need(found.length===1,'Exactly one PE native proof section required.');
  const m=found[0];need(m.size===SIZE&&m.rawSize===SIZE&&(m.flags&0x40000000)&&!(m.flags&0xa0000000),'PE native proof section must be sized, read-only, and non-executable.');
  for(const s of sections)if(s!==m&&s.rawSize)need(m.offset+m.rawSize<=s.offset||s.offset+s.rawSize<=m.offset,'Overlapping PE proof section.');
  return {target:'windows',format:'PE32+',architecture:'x86_64',entry,section:m,sections};
}
function inspectMach(b){
  const u32=i=>b.readUInt32LE(i),u64=i=>{const n=b.readBigUInt64LE(i);need(n<=BigInt(Number.MAX_SAFE_INTEGER),'Mach-O integer too large.');return Number(n);};
  need(u32(4)===0x0100000c&&u32(12)===2,'Expected ARM64 Mach-O executable.');
  const n=u32(16),end=32+u32(20);need(n>0&&n<=128&&end<=b.length,'Malformed Mach-O load commands.');
  const sections=[],segments=[];let pos=32,platform=null,entry=null,signature=null;
  const name=(p,n)=>b.toString('ascii',p,p+n).replace(/\0.*$/,'');
  for(let i=0;i<n;i++){
    need(pos+8<=end,'Truncated Mach-O command.');
    const cmd=u32(pos),size=u32(pos+4);need(size>=8&&size%8===0&&pos+size<=end,'Invalid Mach-O command size.');
    if(cmd===0x19){
      need(size>=72,'Truncated Mach-O segment.');
      const seg={name:name(pos+8,16),vaddr:u64(pos+24),vmSize:u64(pos+32),offset:u64(pos+40),fileSize:u64(pos+48),maxProt:u32(pos+56),initialProt:u32(pos+60)};
      const count=u32(pos+64);need(72+80*count<=size&&seg.offset+seg.fileSize<=b.length,'Malformed Mach-O segment size.');
      segments.push(seg);
      for(let j=0;j<count;j++){
        const p=pos+72+j*80,s={name:name(p,16),segment:name(p+16,16),vaddr:u64(p+32),size:u64(p+40),offset:u32(p+48),flags:u32(p+64)};
        const kind=s.flags&0xff;if(![1,12,18].includes(kind))need(s.offset+s.size<=b.length,'Mach-O section outside file.');
        sections.push(s);
      }
    }else if(cmd===0x32){
      need(size>=24&&platform===null,'Invalid Mach-O platform command.');platform=u32(pos+8);
    }else if(cmd===0x80000028){need(size===24&&entry===null,'Invalid Mach-O entry command.');entry=u64(pos+8);}
    else if(cmd===0x1d){need(size===16&&signature===null,'Invalid Mach-O signature descriptor.');signature={offset:u32(pos+8),size:u32(pos+12)};need(signature.offset+signature.size<=b.length,'Mach-O signature descriptor out of bounds.');}
    pos+=size;
  }
  need(pos===end&&[1,2].includes(platform)&&entry!==null,'Missing/invalid Mach-O platform or entry.');
  need(segments.some(s=>s.name==='__TEXT'&&(s.initialProt&4)&&entry>=s.offset&&entry<s.offset+s.fileSize),'Mach-O entry outside executable TEXT.');
  const found=sections.filter(s=>s.name==='__ironproof'&&s.segment==='__TEXT');
  need(found.length===1,'Exactly one Mach-O native proof section required.');
  const m=found[0];need(m.size===SIZE&&(m.flags&0xff)===0&&!(m.flags&0x80000400),'Invalid Mach-O native proof data section.');
  need(segments.some(s=>s.name==='__TEXT'&&!(s.initialProt&2)&&m.offset>=s.offset&&m.offset+m.size<=s.offset+s.fileSize),'Mach-O proof data must be non-writable.');
  for(const s of sections)if(s!==m&&s.size&&![1,12,18].includes(s.flags&0xff))need(m.offset+m.size<=s.offset||s.offset+s.size<=m.offset,'Overlapping Mach-O proof section.');
  return {target:platform===1?'macos':'ios',format:'Mach-O',architecture:'arm64',entry,platform,section:m,signatureDescriptor:signature,sections,segments};
}
function inspect(binary){
  need(Buffer.isBuffer(binary)&&binary.length>=64&&binary.length<=LIMIT,'Native proof artifact outside size scope.');
  if(binary.subarray(0,2).toString('ascii')==='MZ')return inspectPE(binary);
  if(binary.readUInt32LE(0)===0xfeedfacf)return inspectMach(binary);
  throw Error('Unsupported native proof artifact format.');
}
function extract(binary,info=inspect(binary)){return decodeManifest(binary.subarray(info.section.offset,info.section.offset+SIZE));}
function issue(source,target,value){
  need(targets.includes(target),'Supported non-enforcing native proof targets: windows, macos, ios.');
  const witness=P.issue(source),k=B.representation(source);
  const x=value===undefined?Math.min(k.hi,Math.max(0,k.lo)):value;
  need(Number.isSafeInteger(x)&&x>=k.lo&&x<=k.hi,'Constant native input outside certified domain.');
  const win=target==='windows',ver=target==='ios'?'15.0':'12.0';
  const entry=win?'iron_start':'main';
  const payload=B.build(source,'llvm')+'\ndefine i32 @'+entry+'() {\n  %r = call i32 @'+k.name+'(i32 '+x+')\n  ret i32 %r\n}\n';
  const linker=linkerFor(target),args=win?['/subsystem:console','/machine:x64','/timestamp:0','/entry:iron_start','/nodefaultlib','/out:app','/include:iron_manifest','app.o']:
    ['-arch','arm64','-platform_version',target,ver,ver,'-e','_main','-o','app','app.o'];
  const object=B.build(source,target);
  const manifest={format:FORMAT,languageVersion:I.version,profile:'native-manifest-metadata-only',target,value:x,enforcement:false,
    sourceProof:witness.certificate,wasmWitnessSha256:sha(witness.binary),
    payloadIRSha256:sha(payload),standaloneKernelObjectSha256:sha(object),
    linker:linker.identity,linkFlags:args,lowerPySha256:sha(fs.readFileSync(path.join(__dirname,'lower.py'))),
    verifierSha256:sha(fs.readFileSync(__filename)),
    claims:{scope:'source/WASM arithmetic proof only; native translation exact locally regenerated bytes, not machine-code equivalence proof',
      enforcement:'false; no Windows AppContainer, macOS/iOS sandbox, or native runtime validation',
      capabilities:'source permission tree only, not OS-level restriction',
      artifactBinding:'manifest embedded before genuine link, verified by exact full-byte regeneration; external receipt gives final full-binary SHA-256',
      signing:'no signer identity or deployment validation; no post-link patching'}};
  const data=encodeManifest(manifest),section=win?'.ironprf':'__TEXT,__ironproof';
  // Constant bytes are part of the original native object and link. No
  // post-link mutation: particularly important for Mach-O signature data.
  const literal=[...data].map(n=>'\\'+n.toString(16).padStart(2,'0')).join('');
  const ir=payload+'\n@iron_manifest = constant ['+SIZE+' x i8] c"'+literal+'", section "'+section+'", align 16\n'+
    '@llvm.used = appending global [1 x ptr] [ptr @iron_manifest], section "llvm.metadata"\n';
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-portable-proof-'));
  try{
    const obj=run(require('./import-c').python,[path.join(__dirname,'lower.py'),target],{input:ir});
    fs.writeFileSync(path.join(d,'app.o'),obj);run(linker.executable,args,{cwd:d});
    const binary=fs.readFileSync(path.join(d,'app')),info=inspect(binary);
    need(info.target===target&&binary.subarray(info.section.offset,info.section.offset+SIZE).equals(data),'Genuine linker did not preserve exact proof section.');
    return {binary,manifest};
  }finally{fs.rmSync(d,{recursive:true,force:true});}
}
function verify(binary,expectedSource){
  const info=inspect(binary),manifest=extract(binary,info);
  need(manifest.target===info.target&&manifest.enforcement===false,'Invalid target/enforcement manifest.');
  if(expectedSource!==undefined)need(manifest.sourceProof.source===expectedSource,'Expected source mismatch.');
  const fresh=issue(manifest.sourceProof.source,info.target,manifest.value);
  need(fresh.binary.equals(binary),'Exact regenerated native executable/embedded proof mismatch.');
  return {status:'verified',format:FORMAT,target:info.target,nativeFormat:info.format,
    binarySha256:sha(binary),sourceSha256:manifest.sourceProof.sourceSha256,
    enforcement:false,claims:manifest.claims,embeddedProofEngine:manifest.sourceProof.proof.engine,
    signatureDescriptor:info.signatureDescriptor||null};
}
function readCapped(file,limit){need(fs.statSync(file).isFile()&&fs.statSync(file).size<=limit,'File outside profile size limit.');const b=fs.readFileSync(file);need(b.length<=limit,'File outside profile size limit.');return b;}
function write(source,target,destination,value){
  need(typeof destination==='string'&&!fs.existsSync(destination),'Choose a new native proof directory.');
  const {binary,manifest}=issue(source,target,value);
  fs.mkdirSync(destination,{mode:0o700});const filename=target==='windows'?'kernel.exe':'kernel.'+target;
  fs.writeFileSync(path.join(destination,filename),binary,{flag:'wx',mode:0o700});
  fs.writeFileSync(path.join(destination,'kernel.nativeproof.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return {status:'issued',target,binarySha256:sha(binary),sourceSha256:manifest.sourceProof.sourceSha256,
    enforcement:false,claims:manifest.claims,files:[filename,'kernel.nativeproof.json']};
}
function verifyFiles(binaryPath,sourcePath){return verify(readCapped(binaryPath,LIMIT),
  sourcePath===undefined?undefined:readCapped(sourcePath,I.limits.source).toString('utf8'));}
module.exports=Object.freeze({issue,verify,write,verifyFiles,inspect,extract,targets});
