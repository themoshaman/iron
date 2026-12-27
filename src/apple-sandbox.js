'use strict';
// Dedicated Gatebreak Apple probe; does not replace the preserved v0.9
// portable-sandbox path. Cross-build receipts establish no native enforcement.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const I=require('./iron'),B=require('./backend'),P=require('./proof-binary'),{calc}=require('./portable-sandbox');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const FORMAT='IRON-APPLE-SANDBOX-CANARY/1';
const POLICY='(version 1) (deny default) (allow process-info* (target self))';
const PROBES=['fileReadErrno','fileWriteOpenErrno','loopbackConnectErrno','loopbackBindErrno','forkErrno','spawnErrno'];
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
function run(tool,args,opts={}){
 const p=cp.spawnSync(tool,args,{timeout:180000,maxBuffer:4*1024*1024,encoding:null,...opts});
 need(!p.error&&p.status===0,'Apple sandbox build failed: '+String(p.error||p.stderr||p.signal).slice(0,2500));
 return p.stdout;
}
function inspectMachO(b){
 need(Buffer.isBuffer(b)&&b.length>=32&&b.readUInt32LE(0)===0xfeedfacf,'Expected little-endian Mach-O 64-bit.');
 const cpu=b.readUInt32LE(4),kind=b.readUInt32LE(12),n=b.readUInt32LE(16),total=b.readUInt32LE(20);
 need(cpu===0x0100000c&&kind===2,'Expected Apple ARM64 executable.');
 need(n>0&&n<4096&&total<=b.length-32,'Invalid Mach-O load-command region.');
 let off=32,platform=null,minos=null,signature=null,entry=false;
 for(let i=0;i<n;i++){
  need(off+8<=32+total,'Truncated Mach-O load command.');
  const cmd=b.readUInt32LE(off),sz=b.readUInt32LE(off+4);
  need(sz>=8&&sz%4===0&&off+sz<=32+total,'Invalid Mach-O load command.');
  if(cmd===0x32){need(sz>=24,'Invalid build-version command.');platform=b.readUInt32LE(off+8);minos=b.readUInt32LE(off+12);}
  if(cmd===0x24){need(sz>=16,'Invalid version-min command.');platform=1;minos=b.readUInt32LE(off+8);}
  if(cmd===0x1d){need(sz===16,'Invalid code-signature command.');const start=b.readUInt32LE(off+8),len=b.readUInt32LE(off+12);need(len>0&&start<=b.length&&len<=b.length-start,'Invalid code-signature region.');signature={offset:start,size:len,sha256:hash(b.subarray(start,start+len))};}
  if(cmd===0x80000028)entry=true;
  off+=sz;
 }
 need(off===32+total&&platform===1&&Number.isInteger(minos)&&entry,'Missing macOS build version or executable entry.');
 return {format:'Mach-O',arch:'arm64',filetype:'MH_EXECUTE',platform:'macOS',minimumOS:[minos>>>16,(minos>>>8)&255,minos&255].join('.'),
  loadCommands:n,entryPointDeclared:entry,codeSignatureRegion:signature,nativeSignatureVerified:false};
}
function issue(source,value){
 const c=calc(source,value),tool=process.env.IRON_ZIG;
 need(typeof tool==='string'&&path.isAbsolute(tool)&&fs.statSync(tool).isFile(),'Set IRON_ZIG to absolute trusted Zig 0.14.1 executable.');
 const version=run(tool,['version']).toString().trim();need(version==='0.14.1','Requires Zig 0.14.1.');
 const witness=P.issue(source),obj=B.build(source,'macos');
 const runtime=fs.readFileSync(path.join(__dirname,'apple-sandbox-probe.c'));
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-apple-gatebreak-'));
 const env={...process.env,ZIG_LOCAL_CACHE_DIR:path.join(d,'cache')};
 try{
  fs.writeFileSync(path.join(d,'runtime.c'),runtime);fs.writeFileSync(path.join(d,'kernel.o'),obj);
  const flags=['cc','-target','aarch64-macos.12.0','-O2','-g0','-s','-std=c11',
   '-DIRON_KERNEL='+c.name,'-DIRON_INPUT='+c.value,'-DIRON_EXPECTED='+c.expected,'runtime.c','kernel.o','-o','apple-sandbox.macos'];
  run(tool,flags,{cwd:d,env});
  const binary=fs.readFileSync(path.join(d,'apple-sandbox.macos'));need(binary.length<=16*1024*1024,'Apple artifact exceeds 16 MiB.');
  const machO=inspectMachO(binary);
  return {binary,manifest:{format:FORMAT,languageVersion:I.version,source,sourceSha256:hash(source),fixedInput:c.value,expected:c.expected,
   binarySha256:hash(binary),kernelObjectSha256:hash(obj),runtimeSha256:hash(runtime),wasmWitnessSha256:hash(witness.binary),
   certificate:witness.certificate,compiler:{name:'Zig',version,sha256:hash(fs.readFileSync(tool)),flags},machO,
   policy:POLICY,controls:PROBES,claims:{artifact:'ARM64 macOS cross-build; source proof and exact reproducibility only',enforcement:'runtime-unobserved',nativeTestRequired:true,deprecatedSeatbelt:true,productionAppSandboxEquivalent:false}}};
 }finally{fs.rmSync(d,{recursive:true,force:true});}
}
function write(source,value,dir){
 need(typeof dir==='string'&&!fs.existsSync(dir),'Supply a new output directory.');
 const {binary,manifest}=issue(source,value);fs.mkdirSync(dir,{mode:0o700});
 fs.writeFileSync(path.join(dir,'apple-sandbox.macos'),binary,{flag:'wx',mode:0o700});
 fs.writeFileSync(path.join(dir,'apple-sandbox.manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
 return {status:'cross-built',binarySha256:manifest.binarySha256,expected:manifest.expected,machO:manifest.machO,nativeEnforcementObserved:false};
}
function verify(binary,manifest,source){
 need(manifest?.format===FORMAT&&typeof manifest.source==='string'&&hash(binary)===manifest.binarySha256,'Apple manifest/artifact mismatch.');
 if(source!==undefined)need(source===manifest.source,'Apple expected source mismatch.');
 const fresh=issue(manifest.source,manifest.fixedInput);
 need(binary.equals(fresh.binary)&&JSON.stringify(manifest)===JSON.stringify(fresh.manifest),'Apple exact regenerated binary/manifest mismatch.');
 return {status:'cross-build-verified',binarySha256:manifest.binarySha256,expected:manifest.expected,machO:manifest.machO,nativeEnforcementObserved:false};
}
function cli(args){
 if(args[0]==='build'&&args.length===4)return write(fs.readFileSync(args[1],'utf8'),Number(args[2]),args[3]);
 if(args[0]==='verify'&&(args.length===3||args.length===4)){
  need(fs.statSync(args[2]).size<=1024*1024,'Apple manifest too large.');
  return verify(fs.readFileSync(args[1]),JSON.parse(fs.readFileSync(args[2],'utf8')),args[3]?fs.readFileSync(args[3],'utf8'):undefined);
 }
 throw Error('apple-sandbox build SOURCE FIXED_INT NEW_DIR | apple-sandbox verify BINARY MANIFEST [EXPECTED_SOURCE]');
}
if(require.main===module){try{console.log(JSON.stringify(cli(process.argv.slice(2)),null,2));}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={issue,write,verify,inspectMachO,cli,FORMAT,POLICY,PROBES};
