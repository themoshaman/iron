'use strict';
// Enforcing startup profiles for a strict pure IRON kernel. Windows uses an
// embedded supervisor and a embedded freestanding AppContainer worker. The Apple profile
// is experimental, fail closed, and cross-build-only until native validation.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const B=require('./backend'),I=require('./iron'),P=require('./proof-binary');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const FORMAT='IRON-SELF-SANDBOX/1';
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const targetData={
 windows:{triple:'x86_64-windows-gnu',runtime:'portable-sandbox-windows.c',filename:'sandbox.exe',policy:'embedded freestanding AppContainer worker, no capabilities, suspended token verification, single-process non-breakaway job and dynamic code mitigation',testedScope:'Windows worker canary probes are required at runtime'},
 macos:{triple:'aarch64-macos.12.0',runtime:'portable-sandbox-macos.c',filename:'sandbox.macos',policy:'experimental deprecated Seatbelt sandbox_init, default deny with self process info only',testedScope:'cross-build only; runtime requires actual macOS validation'}
};
function run(tool,args,opts={}){
  const r=cp.spawnSync(tool,args,{timeout:180000,maxBuffer:4*1024*1024,encoding:null,...opts});
  need(!r.error&&r.status===0,'Sandbox tool failed: '+String(r.error||r.stderr||r.signal).slice(0,2500));return r.stdout;
}
function zig(){
  const tool=process.env.IRON_ZIG;
  need(typeof tool==='string'&&path.isAbsolute(tool)&&fs.statSync(tool).isFile(),'Set IRON_ZIG to the absolute path of a trusted Zig 0.14.1 binary.');
  const version=run(tool,['version']).toString().trim();
  need(version==='0.14.1','Pin Zig 0.14.1 for this profile.');
  return {tool,version,sha256:sha(fs.readFileSync(tool))};
}
function calc(source,value){
  const r=B.representation(source);
  need(typeof r.name==='string'&&/^iron_[a-zA-Z_]\w*$/.test(r.name),'Invalid bounded kernel symbol.');
  const n=value===undefined?Math.min(r.hi,Math.max(0,r.lo)):value;
  need(Number.isSafeInteger(n)&&n>=r.lo&&n<=r.hi,'Fixed native input outside certified domain.');
  const expected=I.execute(source+'\nemit '+r.name.slice(5)+'('+n+')\n');
  need(expected.status==='ok'&&expected.output.length===1&&Number.isInteger(expected.output[0])&&expected.output[0]>=0&&expected.output[0]<=0x7fffffff,'Fixed result must fit nonnegative signed i32.');
  return {name:r.name,value:n,expected:expected.output[0]};
}
function issue(source,target,value){
  const spec=targetData[target];need(spec,'Choose windows or macos; Linux retains iron sandbox-native.');
  const c=calc(source,value);if(target==="windows")need(c.expected<=0x3fffffff,"Windows result exceeds tagged sandbox status range.");
  const tool=zig(),witness=P.issue(source),obj=B.build(source,target);
  const runtime=fs.readFileSync(path.join(__dirname,spec.runtime));
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-portable-sandbox-'));
  const env={...process.env,ZIG_LOCAL_CACHE_DIR:path.join(d,'local-cache')};
  try{
    fs.writeFileSync(path.join(d,'runtime.c'),runtime);fs.writeFileSync(path.join(d,'kernel.o'),obj);
    let worker=null,workerFlags=null,workerSource=null,workerLinker=null;
    const base=['cc','-target',spec.triple,'-O2','-g0','-s','-DIRON_KERNEL='+c.name,'-DIRON_INPUT='+c.value,'-DIRON_EXPECTED='+c.expected];
    let args=[...base,'runtime.c','kernel.o'];
    if(target==='windows'){
      workerSource=fs.readFileSync(path.join(__dirname,'portable-sandbox-worker.c'));
      fs.writeFileSync(path.join(d,'worker.c'),workerSource);
      const compileWorker=[...base,'-ffreestanding','-fno-builtin','-fno-stack-protector','-c','worker.c','-o','worker.o'];
      const linker=process.env.IRON_LLD_DIR?path.join(process.env.IRON_LLD_DIR,'lld-link'):'lld-link';
      const linkerVersion=run(linker,['--version']).toString().trim();
      let linkerPath=path.isAbsolute(linker)?linker:(process.env.PATH||'').split(path.delimiter).map(p=>path.join(p,linker)).find(p=>fs.existsSync(p));
      need(linkerPath&&/LLD/.test(linkerVersion),'Genuine LLVM lld-link required.');
      workerLinker={version:linkerVersion,sha256:sha(fs.readFileSync(fs.realpathSync(linkerPath)))};
      const exports=['LoadLibraryExW','GetProcAddress','GetCurrentProcess','CloseHandle','FreeLibrary','GetCommandLineW','CreateFileW','GetLastError','GetModuleFileNameW','CreateProcessW','TerminateProcess','WaitForSingleObject','IsProcessInJob','QueryInformationJobObject','GetProcessMitigationPolicy','ExitProcess'];
      fs.writeFileSync(path.join(d,'kernel32.def'),'LIBRARY kernel32.dll\nEXPORTS\n'+exports.join('\n')+'\n');
      const libWorker=['/lib','/def:kernel32.def','/machine:x64','/out:kernel32.lib'];
      const linkWorker=['/entry:iron_worker_start','/nodefaultlib','/subsystem:console','/machine:x64','/timestamp:0','/out:worker.exe','worker.o','kernel.o','kernel32.lib'];
      workerFlags={compile:compileWorker,imports:libWorker,link:linkWorker,importDefinition:exports};
      run(tool.tool,compileWorker,{cwd:d,env});run(linker,libWorker,{cwd:d,env});run(linker,linkWorker,{cwd:d,env});worker=fs.readFileSync(path.join(d,'worker.exe'));
      need(worker.length<1024*1024&&worker.subarray(0,2).equals(Buffer.from('MZ')),'Invalid embedded freestanding worker.');
      fs.writeFileSync(path.join(d,'worker-embedded.h'),'static const unsigned char worker_binary[]={'+Array.from(worker).join(',')+'};\n');
      args=[...base,'runtime.c'];
    }
    if(target==='windows')args.push('-municode','-Wl,--subsystem,console','-luserenv','-ladvapi32','-lws2_32');
    args.push('-o',spec.filename);
    run(tool.tool,args,{cwd:d,env});
    const binary=fs.readFileSync(path.join(d,spec.filename));
    need(binary.length<16*1024*1024,'Native sandbox artifact exceeds 16 MiB.');
    need(target==='windows'?binary.subarray(0,2).equals(Buffer.from('MZ')):binary.readUInt32LE(0)===0xfeedfacf,'Wrong native binary format.');
    return {binary,manifest:{format:FORMAT,version:I.version,target,value:c.value,expected:c.expected,source,
      sourceSha256:sha(Buffer.from(source)),binarySha256:sha(binary),kernelObjectSha256:sha(obj),runtimeSha256:sha(runtime),
      workerSha256:worker?sha(worker):null,workerSourceSha256:workerSource?sha(workerSource):null,
      compiler:{workerFlags,workerLinker,name:'Zig',version:tool.version,sha256:tool.sha256,flags:args},certificate:witness.certificate,
      wasmWitnessSha256:sha(witness.binary),policy:spec.policy,testing:spec.testedScope,
      claims:{scope:'restricted pure fixed-input kernel; trusted compiler and bootstrap; arithmetic source proof, not machine-code proof',supervisor:target==='windows'?'trusted unrestricted supervisor; embedded exact freestanding worker enters sandbox before payload':'legacy Seatbelt startup call, no external launcher required; cross-build only',uniformAcrossOS:false}}};
  }finally{fs.rmSync(d,{recursive:true,force:true});}
}
function write(source,target,dir,value){
  need(!fs.existsSync(dir),'Choose a new output directory.');
  const {binary,manifest}=issue(source,target,value);fs.mkdirSync(dir,{mode:0o700});
  fs.writeFileSync(path.join(dir,targetData[target].filename),binary,{flag:'wx',mode:0o700});
  fs.writeFileSync(path.join(dir,'sandbox.manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {status:'issued',target,binarySha256:manifest.binarySha256,value:manifest.value,expected:manifest.expected,policy:manifest.policy,testing:manifest.testing};
}
function verify(binary,manifest,source){
  need(manifest?.format===FORMAT&&typeof manifest.source==='string'&&targetData[manifest.target],'Malformed sandbox manifest.');
  need(binary.length<=16*1024*1024&&sha(binary)===manifest.binarySha256,'Sandbox artifact hash mismatch.');
  if(source!==undefined)need(source===manifest.source,'Sandbox expected source mismatch.');
  const fresh=issue(manifest.source,manifest.target,manifest.value);
  need(fresh.binary.equals(binary)&&JSON.stringify(fresh.manifest)===JSON.stringify(manifest),'Exact regenerated sandbox binary/manifest mismatch.');
  return {status:'verified-rebuild',target:manifest.target,binarySha256:manifest.binarySha256,expected:manifest.expected,policy:manifest.policy,
    runtimeObserved:false,testing:manifest.testing};
}
function readManifest(file){need(fs.statSync(file).size<1024*1024,'Manifest too large.');return JSON.parse(fs.readFileSync(file,'utf8'));}
function cli(args){
  const [command,source,target,value,output]=args;
  if(command==='build'&&args.length===5)return write(fs.readFileSync(source,'utf8'),target,output,Number(value));
  if(command==='verify'&&(args.length===3||args.length===4)){
    const binary=fs.readFileSync(args[1]),manifest=readManifest(args[2]);return verify(binary,manifest,args[3]?fs.readFileSync(args[3],'utf8'):undefined);
  }
  throw Error('portable-sandbox build SOURCE windows|macos FIXED_INT NEW_DIR | portable-sandbox verify BINARY MANIFEST [EXPECTED_SOURCE]');
}
if(require.main===module){try{console.log(JSON.stringify(cli(process.argv.slice(2)),null,2));}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={issue,write,verify,cli,calc};
