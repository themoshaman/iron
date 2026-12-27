'use strict';
// Restricted Orbit native trace profile. Division-by-zero is a reachable,
// deliberately trapped behavior, not a totality proof. The child applies
// exactly the existing trusted Linux x64 seccomp policy before calculation.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const I=require('./iron');
const FORMAT='IRON-SANDBOX-TRAP/1',MAGIC=Buffer.from('IRONTRP1'),SIZE=262144,LIMIT=2*1024*1024;
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const LOW=-2147483647n,HIGH=2147483647n;
const policy=Object.freeze({kernel:'Linux seccomp BPF',architecture:'AUDIT_ARCH_X86_64',
  setup:['PR_SET_NO_NEW_PRIVS=1','PR_GET_NO_NEW_PRIVS=1','SECCOMP_SET_MODE_FILTER'],
  permittedAfterSetup:['write(fd=1)','write(fd=2)','exit','exit_group'],allOtherSyscalls:'EPERM',
  wrongArchitecture:'KILL_PROCESS',inheritedOutputs:'stdout/stderr only; host controls their destination',
  failClosedExit:125,nativeTrapExit:70});
function compileProfile(source){
  need(typeof source==='string'&&Buffer.byteLength(source)<=I.limits.source,'Invalid native trace source.');
  const c=I.compile(source),f=c.program[0];
  need(c.program.length===1&&f.kind==='fn'&&f.type==='Int'&&!c.effects[f.name]?.length
    &&f.args.length>0&&f.args.length<=8&&f.args.every(a=>a.type==='Int'&&a.bounds?.length===2&&a.bounds.every(Number.isSafeInteger)),
    'One pure bounded integer fn required.');
  const bounds=f.args.map(a=>a.bounds);
  need(bounds.every(([lo,hi])=>BigInt(lo)>=LOW&&BigInt(hi)<=HIGH&&lo<=hi),'Native input bounds outside signed arithmetic profile.');
  const rows=I.domain(source,f.name),lines=[],steps=[];
  let next=0;
  const names=f.args.map((a,i)=>'a'+i);
  const valid=(n,range)=>{
    need(range[0]>=LOW&&range[1]<=HIGH&&range[0]<=range[1],'Unproved signed arithmetic range.');
    need(steps.length<2048,'Native trace expression budget exceeded.');
    steps.push({line:n.pos.line,column:n.pos.column,range:range.map(Number)});
    return range;
  };
  function expr(n){
    if(n.kind==='block'&&!n.lets.length)return expr(n.result);
    if(n.kind==='var'){
      const i=f.args.findIndex(a=>a.name===n.name);need(i>=0,'Unsupported native variable.');
      return {value:names[i],range:valid(n,bounds[i].map(BigInt))};
    }
    if(n.kind==='literal'&&n.type==='Int'){
      need(Number.isSafeInteger(n.value),'Invalid integer literal.');
      return {value:String(n.value)+'LL',range:valid(n,[BigInt(n.value),BigInt(n.value)])};
    }
    if(n.kind==='literal'&&n.type==='Bool'){
      const v=n.value?1:0;return {value:String(v)+'LL',range:valid(n,[BigInt(v),BigInt(v)])};
    }
    const t='t'+next++;
    if(n.kind==='if'){
      const cond=expr(n.cond);lines.push('long long '+t+';if('+cond.value+'){');
      const yes=expr(n.yes);lines.push(t+'='+yes.value+';}else{');
      const no=expr(n.no);lines.push(t+'='+no.value+';}');
      return {value:t,range:valid(n,[yes.range[0]<no.range[0]?yes.range[0]:no.range[0],yes.range[1]>no.range[1]?yes.range[1]:no.range[1]])};
    }
    need(n.kind==='binary'&&['+','-','*','/','==','!=','>=','>','<','<='].includes(n.op),'Unsupported native trace expression.');
    const l=expr(n.left),r=expr(n.right);let range;
    if(n.op==='/'){
      // The nonzero divisor's magnitude is at least one. This conservative
      // bound applies only to successful return, and the real zero trap is
      // emitted before the native division instruction.
      const abs=v=>v<0n?-v:v,max=abs(l.range[0])>abs(l.range[1])?abs(l.range[0]):abs(l.range[1]);
      range=[-max,max];lines.push('if(('+r.value+')==0)trap('+n.pos.line+','+n.pos.column+',input);');
    }else if(['+','-','*'].includes(n.op)){
      const q=l.range.flatMap(a=>r.range.map(b=>n.op==='+'?a+b:n.op==='-'?a-b:a*b));
      range=[q.reduce((a,b)=>a<b?a:b),q.reduce((a,b)=>a>b?a:b)];
    }else range=[0n,1n];
    lines.push('long long '+t+'=('+l.value+') '+n.op+' ('+r.value+');');
    return {value:t,range:valid(n,range)};
  }
  const output=expr(f.body);
  const prefix=JSON.stringify({format:'IRON-NATIVE/1',version:I.nativeTraceVersion,source}).slice(0,-1)+',"args":[';
  const literal=Array.from(Buffer.from(prefix),x=>'\\'+x.toString(8).padStart(3,'0')).join('');
  const successes=rows.filter(r=>!r.error).length,traps=rows.length-successes;
  need(rows.every(r=>r.error==='ZERO'||Number.isSafeInteger(r.value)&&r.value>=Number(LOW)&&r.value<=Number(HIGH)),
    'Unsupported finite-domain outcome.');
  const locations=[...new Set(rows.filter(r=>r.error).map(r=>r.line+':'+r.column))];
  return {source,name:f.name,bounds,rows,steps,guarantees:c.guarantees,successes,traps,locations,
    definitions:'#define IRON_ARGC '+f.args.length+'\nstatic const char iron_trace_prefix[]="'+literal+'";\n'+
      'static const long long iron_bounds[IRON_ARGC][2]={'+bounds.map(([lo,hi])=>'{'+lo+'LL,'+hi+'LL}').join(',')+'};\n',
    compute:'static long long compute(const long long *input){\n'+names.map((n,i)=>'long long '+n+'=input['+i+'];').join('\n')+'\n'+lines.join('\n')+'\nreturn '+output.value+';\n}\n'};
}
function runTool(bin,args,opts={}){
  const r=cp.spawnSync(bin,args,{encoding:null,timeout:30000,maxBuffer:4*1024*1024,...opts});
  need(!r.error&&r.status===0,'Native trap compiler failed: '+String(r.error||r.stderr||r.signal).slice(0,600));return r.stdout;
}
function resolveProgram(p){
  for(const f of(path.isAbsolute(p)||p.includes(path.sep)?[p]:(process.env.PATH||'').split(path.delimiter).filter(Boolean).map(d=>path.join(d,p)))){
    try{fs.accessSync(f,fs.constants.X_OK);if(fs.statSync(f).isFile())return fs.realpathSync(f);}catch(_){}
  }throw Error('Compiler component unavailable: '+p);
}
function compilerIdentity(cc){
  const id=p=>{const real=resolveProgram(p);return {name:path.basename(real),sha256:sha(fs.readFileSync(real))};};
  const r={gcc:id(cc),version:runTool(cc,['--version']).toString('utf8').split('\n')[0]};
  for(const c of ['cc1','as','ld'])r[c]=id(runTool(cc,['-print-prog-name='+c]).toString('utf8').trim());
  return r;
}
function generate(profile){
  const trusted=fs.readFileSync(path.join(__dirname,'native-sandbox.c'),'utf8'),tail=fs.readFileSync(path.join(__dirname,'sandbox-trap-runtime.c'),'utf8');
  const cut=trusted.indexOf('static int parse('),probeStart=trusted.indexOf('static __attribute__((noreturn)) void probe('),entry=trusted.indexOf('__attribute__((used,noinline,noreturn)) void iron_sandbox_entry');
  need(cut>0&&probeStart>cut&&entry>probeStart,'Trusted runtime layout unavailable.');
  const prefix=trusted.slice(0,cut),probe=trusted.slice(probeStart,entry);
  // Reuse the exact verified v0.6 policy and probe implementations; the
  // profile-specific tail only parses bounded arguments and reports results.
  const code=prefix+profile.definitions+tail+'\n'+profile.compute+probe+
    '__attribute__((used,noinline,noreturn)) void iron_sandbox_entry(unsigned long *stack){\n'+
    'long before_pid=sys0(__NR_getpid);if(!enforce()){SAY(2,"IRON sandbox enforcement unavailable\\n");finish(125);}\n'+
    'unsigned long argc=stack[0];char **argv=(char **)(stack+1);if(argc==2&&same(argv[1],"--self-test"))probe(before_pid);\n'+
    'long long input[IRON_ARGC];if(argc!=IRON_ARGC+1)finish(64);for(unsigned i=0;i<IRON_ARGC;i++)if(!parse_trap_arg(argv[i+1],iron_bounds[i][0],iron_bounds[i][1],&input[i]))finish(64);\n'+
    'long long result=compute(input);if(!number(1,result)||!write_all(1,"\\n",1))finish(74);finish(0);}\n'+
    '__asm__(".global _start\\n.type _start,@function\\n_start:\\nmov %rsp,%rdi\\nandq $-16,%rsp\\ncall iron_sandbox_entry\\nud2\\n");\n';
  return {code,policyRuntimeSha256:sha(trusted),tailSha256:sha(tail)};
}
function build(profile){
  need(process.platform==='linux'&&process.arch==='x64','Native sandbox trap profile requires Linux x86-64.');
  const cc=process.env.IRON_LINUX_CC||'gcc',compiler=compilerIdentity(cc),g=generate(profile),dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-sandbox-trap-build-'));
  try{
    fs.writeFileSync(path.join(dir,'sandbox-trap.c'),g.code);
    const flags=['-std=c11','-O2','-nostdlib','-static','-ffreestanding','-fno-pie','-no-pie','-fno-stack-protector','-fno-builtin',
      '-fno-asynchronous-unwind-tables','-fno-unwind-tables','-fno-ident','-Wl,--build-id=none,-z,noexecstack',
      '-DIRON_ENTRY=unused','-DIRON_LO=0','-DIRON_HI=0','-DIRON_MANIFEST_BYTES='+SIZE,'sandbox-trap.c','-o','app'];
    runTool(cc,flags,{cwd:dir});
    return {binary:fs.readFileSync(path.join(dir,'app')),compiler,flags,generatedSha256:sha(g.code),policyRuntimeSha256:g.policyRuntimeSha256,tailSha256:g.tailSha256};
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function info(binary){return require('./native-sandbox').elfInfo(binary);}
function normalized(binary,i=info(binary)){const b=Buffer.from(binary);b.fill(0,i.manifest.offset,i.manifest.offset+SIZE);return b;}
function encode(m){
  const data=Buffer.from(JSON.stringify(m));need(data.length<=SIZE-12,'Native trap manifest exceeds profile scope.');
  const bytes=Buffer.alloc(SIZE);MAGIC.copy(bytes);bytes.writeUInt32LE(data.length,8);data.copy(bytes,12);return bytes;
}
function extract(binary,i=info(binary)){
  const b=binary.subarray(i.manifest.offset,i.manifest.offset+SIZE);need(b.subarray(0,8).equals(MAGIC),'Missing native trap manifest.');
  const n=b.readUInt32LE(8);need(n>0&&n<=SIZE-12&&b.subarray(12+n).every(x=>x===0),'Malformed native trap manifest.');
  let m;try{m=JSON.parse(b.toString('utf8',12,12+n));}catch(_){throw Error('Invalid native trap manifest JSON.');}
  need(m?.format===FORMAT&&typeof m.source==='string','Unsupported native trap manifest.');return m;
}
function issue(source){
  const p=compileProfile(source),b=build(p),i=info(b.binary);
  need(b.binary.subarray(i.manifest.offset,i.manifest.offset+SIZE).every(x=>x===0),'Manifest placeholder not zero.');
  const manifest={format:FORMAT,languageVersion:I.version,nativeWireVersion:I.nativeTraceVersion,
    source,sourceSha256:sha(source),profile:'linux-x64-bounded-pure-native-trap',
    normalizedElfSha256:sha(normalized(b.binary,i)),elfBytes:b.binary.length,
    finiteDomain:{name:p.name,inputBounds:p.bounds,cases:p.rows.length,successes:p.successes,reachableZeroTraps:p.traps,trapLocations:p.locations,
      evaluatorRowsSha256:sha(JSON.stringify(p.rows)),conservativeIntermediateRanges:p.steps,sourceContracts:p.guarantees},
    toolchain:{compiler:b.compiler,compilerSha256:sha(fs.readFileSync(path.join(__dirname,'iron.js'))),
      checksSha256:sha(fs.readFileSync(path.join(__dirname,'checks.js'))),
      complexitySha256:sha(fs.readFileSync(path.join(__dirname,'complexity.js'))),
      generatorSha256:sha(fs.readFileSync(__filename)),policyVerifierSha256:sha(fs.readFileSync(path.join(__dirname,'native-sandbox.js'))),
      buildFlags:b.flags,generatedSha256:b.generatedSha256,policyRuntimeSha256:b.policyRuntimeSha256,tailSha256:b.tailSha256},
    permissionPolicy:policy,
    claims:{scope:'finite-domain interpreter outcomes and conservative signed arithmetic bounds; division by zero is permitted to trap, not a totality proof',
      nativeTranslation:'exact locally regenerated static ELF bytes plus actual runtime comparisons; not arbitrary native safety or WASM equivalence',
      nativeTrace:'wire version 0.4.0; exit 70 on guarded reachable zero denominator with source/args/location JSON',
      enforcement:'must install real Linux no_new_privs and seccomp filter before calculation; fail closed 125; no dynamic loader, RWX segments or executable stack',
      trust:'trusted local compiler, verifier, kernel, and host; source pin optional but recommended; stdout/stderr inherited; no signer identity'}};
  encode(manifest).copy(b.binary,i.manifest.offset);return {binary:b.binary,manifest};
}
function verify(binary,expectedSource){
  const i=info(binary),m=extract(binary,i);
  need(m.elfBytes===binary.length&&m.normalizedElfSha256===sha(normalized(binary,i)),'Normalized ELF digest mismatch.');
  if(expectedSource!==undefined)need(m.source===expectedSource,'Expected source mismatch.');
  const fresh=issue(m.source);
  need(fresh.binary.equals(binary),'Exact regenerated native trap ELF/manifest mismatch.');
  return {status:'verified',format:FORMAT,profile:m.profile,binarySha256:sha(binary),sourceSha256:m.sourceSha256,
    normalizedElfSha256:m.normalizedElfSha256,finiteDomain:m.finiteDomain,permissionPolicy:m.permissionPolicy,claims:m.claims};
}
function readCapped(file,limit=LIMIT){need(fs.statSync(file).isFile()&&fs.statSync(file).size<=limit,'File exceeds profile scope.');const b=fs.readFileSync(file);need(b.length<=limit,'File exceeds profile scope.');return b;}
function write(source,destination){
  need(typeof destination==='string'&&!fs.existsSync(destination),'Choose a new native trap directory.');
  const {binary,manifest}=issue(source);fs.mkdirSync(destination,{mode:0o700});
  fs.writeFileSync(path.join(destination,'program.sandbox-trap.elf'),binary,{flag:'wx',mode:0o700});
  fs.writeFileSync(path.join(destination,'program.sandbox-trap.manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return {status:'issued',profile:manifest.profile,binarySha256:sha(binary),sourceSha256:manifest.sourceSha256,
    finiteDomain:manifest.finiteDomain,permissionPolicy:manifest.permissionPolicy,claims:manifest.claims,
    files:['program.sandbox-trap.elf','program.sandbox-trap.manifest.json']};
}
function verifyFiles(binaryPath,sourcePath){
  return verify(readCapped(binaryPath),sourcePath===undefined?undefined:readCapped(sourcePath,I.limits.source).toString('utf8'));
}
function prepare(binaryPath,sourcePath,fn){
  const binary=readCapped(binaryPath),m=extract(binary),checked=verify(binary,sourcePath===undefined?undefined:readCapped(sourcePath,I.limits.source).toString('utf8'));
  const profile=compileProfile(m.source),dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-sandbox-trap-run-'));
  try{
    const executable=path.join(dir,'verified.elf');fs.writeFileSync(executable,binary,{flag:'wx',mode:0o700});
    need(fs.readFileSync(executable).equals(binary),'Staged native trap bytes differ.');
    return fn(executable,profile,checked.binarySha256);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}
function expectedRow(profile,args){
  if(args.length!==profile.bounds.length||!args.every(x=>/^-?\d+$/.test(x)&&Number.isSafeInteger(Number(x))))return null;
  const values=args.map(Number);
  if(!values.every((x,i)=>x>=profile.bounds[i][0]&&x<=profile.bounds[i][1]))return null;
  return profile.rows.find(r=>r.args.every((x,i)=>x===values[i]))||null;
}
function traceFor(profile,row){
  return JSON.stringify({format:'IRON-NATIVE/1',version:I.nativeTraceVersion,source:profile.source,args:row.args,line:row.line,column:row.column})+'\n';
}
function one(executable,profile,artifactSha,args){
  need(Array.isArray(args)&&args.length<=9&&args.every(x=>(typeof x==='string'||Number.isSafeInteger(x))&&String(x).length<=128),'Invalid native trap arguments.');
  args=args.map(String);
  const p=cp.spawnSync(executable,args,{encoding:'utf8',timeout:5000,maxBuffer:128*1024});
  need(!p.error&&!p.signal,'Verified native trap child failed: '+String(p.error||p.signal));
  const r={exitCode:p.status,stdout:p.stdout,stderr:p.stderr,traceBytes:0,trace:null,binarySha256:artifactSha};
  if(p.status===125){
    need(p.stdout==='','Sandbox enforcement failure released output.');return {...r,status:'enforcement-unavailable'};
  }
  if(args.length===1&&args[0]==='--self-test'){
    need(p.status===0&&p.stdout==='IRON sandbox enforced: getpid/openat/socket/write(fd=9) denied EPERM\n'&&!p.stderr,'Native trap filter self-test failed.');
    return {...r,status:'self-test'};
  }
  const row=expectedRow(profile,args);
  if(!row){need(p.status===64&&!p.stdout&&!p.stderr,'Invalid input did not fail closed.');return {...r,status:'invalid-input'};}
  if(row.error==='ZERO'){
    const expected=traceFor(profile,row);need(p.status===70&&!p.stdout&&p.stderr===expected,'Native trace differs from finite-domain expected behavior.');
    return {...r,status:'trap',traceBytes:Buffer.byteLength(p.stderr),trace:JSON.parse(p.stderr)};
  }
  need(p.status===0&&p.stdout===String(row.value)+'\n'&&!p.stderr,'Native calculation differs from finite-domain expected behavior.');
  return {...r,status:'ok'};
}
function runVerified(binaryPath,args,sourcePath){return prepare(binaryPath,sourcePath,(exe,p,hash)=>one(exe,p,hash,args));}
function runCases(binaryPath,cases,sourcePath){
  return prepare(binaryPath,sourcePath,(exe,p,hash)=>{
    const requested=cases===undefined?p.rows.map(r=>r.args):cases;
    need(Array.isArray(requested)&&requested.length>0&&requested.length<=16384,'Invalid native case matrix.');
    const result={status:'verified-matrix',binarySha256:hash,cases:requested.length,successes:0,traps:0,invalid:0};
    const digest=crypto.createHash('sha256');
    for(const args of requested){
      const r=one(exe,p,hash,args);
      need(r.status!=='enforcement-unavailable','Kernel enforcement unavailable during matrix.');
      need(r.status!=='self-test','Self-test is separate from arithmetic cases.');
      if(r.status==='ok')result.successes++;else if(r.status==='trap')result.traps++;else result.invalid++;
      digest.update(JSON.stringify([args,r.status,r.exitCode,r.stdout,sha(r.stderr)])+'\n');
    }
    return {...result,runtimeRowsSha256:digest.digest('hex')};
  });
}
module.exports=Object.freeze({issue,verify,write,verifyFiles,runVerified,runCases,extract,compileProfile,generate,compilerIdentity});
