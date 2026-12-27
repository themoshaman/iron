'use strict';
/* Explicit module planner. Build-time capabilities are not runtime observations.
 * Existing native verifiers remain authoritative; this layer never weakens them. */
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto'),zlib=require('node:zlib');
const I=require('./iron');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const names=['lean','bare','guarded','verified','ascension'];
const known=['proof','sandbox','trace','gpu','network','receipt','hot-swap','teleport','pgo','python','heap'];
const implemented=['proof','sandbox','trace'];
const native=['linux','windows','macos','ios','android'];
function checkOptions(source,options={}){
  const actual=require('./progressive-forge').inspectDirectives(options.originalSource??source);
  const directives={sandbox:actual.sandbox,replayable:actual.replayable};
  // A caller may supply normalized text only when it also binds the true original.
  // Interpret source-requested restrictions from that original, never caller flags.
  need(actual.source===source,'Profile original-source normalization differs.');
  if(options.directives!==undefined){
    const supplied=options.directives;
    need(supplied&&typeof supplied==='object','Invalid source directive options.');
    // Maintain useful diagnostics for contradictory explicit requests before rejecting provenance.
    if(supplied.sandbox&&options.profile&&!['guarded','ascension'].includes(options.profile))throw Error('@sandbox requires guarded or ascension; refusing weaker profile.');
    if(supplied.replayable&&!actual.replayable)throw Error('@replayable native build directive differs from original source.');
    need(Boolean(supplied.sandbox)===actual.sandbox&&Boolean(supplied.replayable)===actual.replayable,'Profile directive flags differ from original source.');
  }
  const requestedProfile=options.profile??(directives.sandbox?'guarded':'lean'),profile=requestedProfile==='bare'?'lean':requestedProfile,target=options.target,kind=options.kind??'object';
  if(directives.sandbox)need(['guarded','ascension'].includes(profile),'@sandbox requires guarded or ascension; refusing weaker profile.');
  if(directives.replayable)throw Error('@replayable native build is unavailable; use the supported recorded interpreter route.');
  need(names.includes(profile),'Unknown runtime profile: '+profile);
  need(['object','linked','exe'].includes(kind),'Invalid artifact kind.');
  need(typeof target==='string'&&target.length,'Choose a build target.');
  const enable=options.enable??[];
  need(Array.isArray(enable)&&enable.every(v=>typeof v==='string')&&new Set(enable).size===enable.length,'--enable requires unique comma-separated feature names.');
  for(const v of enable){need(known.includes(v),'Unknown runtime feature: '+v);need(implemented.includes(v),'Runtime feature '+v+' is not integrated with native build profiles; use its separate supported command.');}
  const {program,effects}=I.compile(source);
  const used=[...new Set(Object.values(effects).flat())].sort();
  const planned=new Set(enable);
  if(profile==='verified'||profile==='ascension')planned.add('proof');
  if(profile==='guarded'||profile==='ascension')planned.add('sandbox');
  const compact=planned.has('sandbox')&&target==='linux'&&!planned.has('proof');
  if(planned.has('sandbox')&&['windows','macos'].includes(target))need(planned.has('proof'),'Portable Windows/macOS sandbox currently requires explicit proof opt-in (or ascension); no compact fallback.');
  const isKernel=program.some(d=>d.kind==='kernel');
  const explicit=options.explicit??Object.hasOwn(options,'profile');
  if(options.value!==undefined){
    need(kind==='exe'&&isKernel&&['windows','macos','ios','android'].includes(target),'--value is supported only on fixed-input native kernel executables; runtime argv and object builds do not use it.');
    need((typeof options.value==='number'||typeof options.value==='string'&&/^-?\d+$/.test(options.value))&&Number.isSafeInteger(Number(options.value)),'--value requires an exact safe integer.');
  }
  if(planned.has('trace'))need(kind==='exe'&&!isKernel&&['linux','windows','android'].includes(target)&&!planned.has('proof')&&(!planned.has('sandbox')||compact),'Trace opt-in supports existing bounded native fn executable only; it cannot be combined with the kernel proof/sandbox profiles.');
  if(compact&&!isKernel)planned.add('trace');
  if(explicit&&kind==='exe'&&!isKernel&&!planned.has('trace')&&target!=='linux')throw Error('Explicit trace-free lean bounded fn builds currently support Linux x64 only; use --enable trace for the supported legacy native diagnostic runtime.');
  if(planned.has('proof')){
    need(used.length===0,'This runtime profile currently supports only pure checked kernels; source effects: '+used.join(', '));
    need(program.filter(d=>d.kind==='kernel').length===1,'Proof/sandbox profile requires a single supported kernel.');
  }
  if(planned.has('sandbox')){
    need(kind==='exe'&&['linux','windows','macos'].includes(target),'Sandbox profile requires --exe on linux, windows or macos; no unguarded fallback.');
    if(target==='linux')need(options.value===undefined,'Linux sandbox takes a runtime argv input; omit --value.');
    if(target==='macos')need(enable.includes('sandbox'),'macOS sandbox is experimental, cross-build-only: also explicitly opt in with --enable sandbox.');
  }else if(planned.has('proof')){
    need((target==='wasm'&&kind!=='exe')||(kind==='exe'&&['windows','macos','ios'].includes(target)),
      'Verified profile supports WASM modules or native metadata executables on Windows/macOS/iOS, not this target/kind. For Linux native enforcement select guarded; no silent fallback.');
  }
  if(directives.sandbox)need(compact,'@sandbox source directive currently requires compact guarded Linux for exact original-source binding.');
  return {profile,requestedProfile,target,kind,compact,explicit,directives,requested:[...enable],selected:[...planned].sort(),effects:used,isKernel};
}
function leanLinux(source){
  need(process.platform==='linux'&&process.arch==='x64','Lean Linux executable currently needs Linux x86-64 compiler; no cross-host fallback.');
  const B=require('./backend'),k=B.representation(source);
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-lean-'));
  try{
    fs.writeFileSync(path.join(d,'kernel.o'),B.build(source,'linux'));
    fs.copyFileSync(path.join(__dirname,'runtime-profile-linux.c'),path.join(d,'runtime.c'));
    const cc=process.env.IRON_LINUX_CC||'gcc';
    const args=['-Os','-ffreestanding','-fno-builtin','-fno-stack-protector','-fno-pie','-no-pie','-nostdlib','-static','-s','-Wl,--gc-sections,--build-id=none',
      '-DIRON_KERNEL='+k.name,'-DIRON_LO='+k.lo,'-DIRON_HI='+k.hi,'runtime.c','kernel.o','-o','app'];
    const r=cp.spawnSync(cc,args,{cwd:d,timeout:30000,encoding:'utf8'});
    need(!r.error&&r.status===0,'Lean freestanding build failed: '+String(r.error||r.stderr||r.signal).slice(0,1000));
    const b=fs.readFileSync(path.join(d,'app'));
    need(b.subarray(0,4).equals(Buffer.from([127,69,76,70]))&&b[4]===2&&b[5]===1,'Lean compiler did not emit ELF64 little-endian.');
    // No dynamic interpreter or dynamic loader section, even if compiler flags change.
    const ph=b.readBigUInt64LE(32),sz=b.readUInt16LE(54),n=b.readUInt16LE(56);
    need(ph<=BigInt(b.length)&&sz>=56&&Number(ph)+sz*n<=b.length,'Malformed ELF program headers.');
    for(let i=0;i<n;i++)need(![2,3].includes(b.readUInt32LE(Number(ph)+i*sz)),'Unexpected dynamic interpreter in lean binary.');
    return b;
  }finally{fs.rmSync(d,{recursive:true,force:true});}
}
function leanFnLinux(source){
  need(process.platform==='linux'&&process.arch==='x64','Lean bounded fn requires Linux x86-64 compiler.');
  const T=require('./sandbox-trap'),p=T.compileProfile(source);
  const definitions=p.definitions.split('\n').filter(line=>!line.startsWith('static const char iron_trace_prefix[]')).join('\n');
  need(!definitions.includes('iron_trace_prefix'),'Lean source retained trace serialization.');
  const runtime=fs.readFileSync(path.join(__dirname,'runtime-profile-fn-linux.c'),'utf8');
  const code=definitions+runtime+'\n'+p.compute+
    '__attribute__((used,noreturn)) static void iron_entry(unsigned long *stack){if(stack[0]!=IRON_ARGC+1)quit(64);long long input[IRON_ARGC];for(unsigned i=0;i<IRON_ARGC;i++)if(!parse((const char*)stack[i+2],iron_bounds[i][0],iron_bounds[i][1],&input[i]))quit(64);output(compute(input));quit(0);}\n'+
    "__asm__(\".global _start\\n.type _start,@function\\n_start:\\nmov %rsp,%rdi\\nandq $-16,%rsp\\ncall iron_entry\\nud2\\n\");\n";
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-lean-fn-'));
  try{
    fs.writeFileSync(path.join(d,'runtime.c'),code);
    const args=['-Os','-ffreestanding','-fno-builtin','-fno-stack-protector','-fno-pie','-no-pie','-nostdlib','-static','-s','-Wl,--gc-sections,--build-id=none,-z,noexecstack','runtime.c','-o','app'];
    const r=cp.spawnSync(process.env.IRON_LINUX_CC||'gcc',args,{cwd:d,timeout:30000,encoding:'utf8'});
    need(!r.error&&r.status===0,'Lean bounded fn compiler failed: '+String(r.error||r.stderr||r.signal).slice(0,1000));
    const b=fs.readFileSync(path.join(d,'app'));need(!b.includes(Buffer.from('IRON-NATIVE/1')),'Unexpected native trace prefix in lean executable.');
    return b;
  }finally{fs.rmSync(d,{recursive:true,force:true});}
}
function size(bytes){
  return {bytes:bytes.length,gzipBytes:zlib.gzipSync(bytes,{level:9}).length,brotliBytes:zlib.brotliCompressSync(bytes,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:9}}).length};
}
function build(source,options={}){
  const p=checkOptions(source,options),{target,kind}=p,features=new Set(p.selected);
  let bytes,manifest,backend,verification=null,enforcement='none',trace=false;
  const value=options.value===undefined?undefined:Number(options.value);
  if(features.has('sandbox')){
    if(p.compact){
      const S=require('./compact-guarded'),x=S.issue(source,options.originalSource??source);verification=S.verify(x.binary,x.manifest,options.originalSource??source);bytes=x.binary;manifest=x.manifest;backend='compact-guarded-linux';enforcement='seccomp-startup-required';trace=x.manifest.runtimeRecorder;
    }else if(target==='linux'){
      const S=require('./native-sandbox'),x=S.issue(source);verification=S.verify(x.binary,source);bytes=x.binary;manifest=x.manifest;backend='native-sandbox-linux';enforcement='seccomp-startup-required';
    }else{
      const S=require('./portable-sandbox'),x=S.issue(source,target,value);
      verification=S.verify(x.binary,x.manifest,source);bytes=x.binary;manifest=x.manifest;backend='portable-sandbox-'+target;
      enforcement=target==='windows'?'AppContainer-job-startup-required':'experimental-Seatbelt-cross-build-only';
    }
  }else if(features.has('proof')){
    if(target==='wasm'){
      const P=require('./proof-binary'),x=P.issue(source);bytes=x.binary;manifest=x.certificate;verification=P.verify(bytes,manifest,source);backend='certified-wasm';
    }else{
      const P=require('./native-proof-portable'),x=P.issue(source,target,value);bytes=x.binary;manifest=x.manifest;verification=P.verify(bytes,source);backend='native-proof-metadata-only';
    }
  }else if(kind==='exe'){
    need(native.includes(target),'No executable backend for '+target);
    if(target==='linux'&&!p.isKernel&&p.explicit&&!features.has('trace')){bytes=leanFnLinux(source);backend='lean-linux-freestanding-fn';}
    else if(target==='linux'&&p.isKernel&&process.platform==='linux'&&process.arch==='x64'){bytes=leanLinux(source);backend='lean-linux-freestanding';}
    else {bytes=require('./native').executable(source,target,options.value);backend='legacy-native-'+target;trace=!p.isKernel;}
  }else if(kind==='linked'){bytes=require('./link').link(source,target);backend='linked-kernel-'+target;}
  else {bytes=require('./backend').build(source,target);backend='kernel-'+target;}
  if(!Buffer.isBuffer(bytes))bytes=Buffer.from(bytes);
  if(trace)features.add('trace'); // Existing bounded-fn trap diagnostics preserved.
  const info={format:'IRON-RUNTIME-PROFILE/1',requestedProfile:p.requestedProfile,profile:p.profile,target,kind,sourceSha256:sha(source),originalSourceSha256:sha(options.originalSource??source),directives:p.directives,artifactSha256:sha(bytes),backend,
    sourceEffects:p.effects,requested:p.requested,included:[...features].sort(),excluded:known.filter(x=>!features.has(x)),
    proof:features.has('proof')?'verified scoped source/WASM witness; not formal arbitrary native safety':'none',
    enforcement,runtimeObserved:false,verification:verification?.status??null,
    artifactSize:size(bytes),manifestRequired:p.compact||features.has('proof')&&(target==='wasm'||(features.has('sandbox')&&target!=='linux')),
    semantics:kind==='exe'?(target==='linux'?'runtime argv, stdout decimal result':p.isKernel?'fixed input, backend-specific process status/receipt':'runtime arguments, legacy diagnostic runtime'):'module or object, no process startup'};
  return {bytes,report:info,manifest};
}
module.exports={build,checkOptions,size,names,known,verifyCompact:(...args)=>require('./compact-guarded').verify(...args)};
