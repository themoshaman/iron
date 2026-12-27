'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const R=require('../src/runtime-profiles'),B=require('../src/backend');
const source=fs.readFileSync(path.join(__dirname,'../examples/proof-binary.iron'),'utf8');
const cli=path.join(__dirname,'../iron.js'),file=path.join(__dirname,'../examples/proof-binary.iron');
test('default planner excludes unrequested functionality, rejects unavailable modules and contradictory directives',()=>{
  const p=R.checkOptions(source,{target:'wasm'});
  a.deepEqual(p.selected,[]);
  a.throws(()=>R.checkOptions(source,{target:'linux',kind:'exe',value:1}),/fixed-input native kernel/);
  a.throws(()=>R.checkOptions(source,{target:'windows',kind:'object',value:1}),/fixed-input native kernel/);
  a.throws(()=>R.checkOptions(source,{target:'windows',kind:'exe',value:''}),/exact safe integer/);
  a.doesNotThrow(()=>R.checkOptions(source,{target:'windows',kind:'exe',value:5}));a.equal(R.checkOptions(source,{target:'wasm',profile:'bare'}).profile,'lean');
  a.throws(()=>R.checkOptions(source,{target:'wasm',enable:['gpu']}),/not integrated/);
  a.throws(()=>R.checkOptions(source,{target:'wasm',enable:['sandbox']}),/no unguarded fallback/);
  a.throws(()=>R.checkOptions(source,{target:'ios',kind:'exe',profile:'ascension'}),/no unguarded fallback/);
  a.throws(()=>R.checkOptions(source,{target:'linux',kind:'exe',profile:'lean',directives:{sandbox:true}}),/@sandbox requires/);
  a.throws(()=>R.checkOptions(source,{target:'linux',kind:'exe',directives:{replayable:true}}),/@replayable native build/);
  a.throws(()=>R.checkOptions(source,{target:'macos',kind:'exe',profile:'ascension'}),/cross-build-only/);
});
test('explicit bounded fn chooses lean Linux or legacy trace opt-in; implicit legacy path preserved',()=>{
  const f='fn formula(x: Int[0..4]) -> Int { x + 2 }';
  a.deepEqual(R.checkOptions(f,{target:'linux',kind:'exe',profile:'lean'}).selected,[]);
  a.throws(()=>R.checkOptions(f,{target:'windows',kind:'exe',profile:'lean'}),/--enable trace/);
  a.deepEqual(R.checkOptions(f,{target:'linux',kind:'exe',profile:'lean',enable:['trace']}).selected,['trace']);
  a.equal(R.checkOptions(f,{target:'linux',kind:'exe',explicit:false}).isKernel,false);
});
test('lean WASM exact existing bytes, importless runtime; verified uses real external certificate',()=>{
  const lean=R.build(source,{target:'wasm'}),verified=R.build(source,{target:'wasm',profile:'verified'});
  a.ok(lean.bytes.equals(B.build(source,'wasm')));
  a.ok(lean.bytes.equals(verified.bytes));a.equal(lean.manifest,undefined);
  a.deepEqual(lean.report.included,[]);a.equal(lean.report.proof,'none');
  const m=new WebAssembly.Module(lean.bytes);a.deepEqual(WebAssembly.Module.imports(m),[]);
  a.equal(new WebAssembly.Instance(m).exports.iron_score(5),28);
  a.equal(verified.manifest.proof.result,'unsat');a.equal(verified.report.verification,'verified');
  a.equal(verified.report.manifestRequired,true);
});
test('Linux lean native scalar executable has no dynamic loader, tiny artifact, real output and range failures',{skip:process.platform!=='linux'||process.arch!=='x64'},()=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-profile-test-'));
  try{
    const app=path.join(d,'lean'),result=cp.spawnSync(process.execPath,[cli,'build',file,'--target','linux','--exe','--profile','lean','--json','-o',app],{encoding:'utf8'});
    a.equal(result.status,0,result.stderr||result.stdout);const j=JSON.parse(result.stdout);
    a.equal(j.profile.backend,'lean-linux-freestanding');a.deepEqual(j.profile.included,[]);a.equal(j.profile.runtimeObserved,false);
    a.ok(j.profile.artifactSize.bytes<20000);a.ok(j.profile.artifactSize.gzipBytes<3000);a.ok(j.profile.artifactSize.brotliBytes<3000);
    for(const [args,status,stdout] of [[['5'],0,'28\n'],[['  +5'],0,'28\n'],[['1024'],0,'1048579\n'],[['-1'],64,''],[['1025'],64,''],[['999999999999999999999999999'],64,''],[['5 '],64,''],[[],64,''],[['5','5'],64,'']]){
      const r=cp.spawnSync(app,args,{encoding:'utf8'});a.equal(r.status,status,args.join(','));a.equal(r.stdout,stdout);
    }
    const b=fs.readFileSync(app),ph=Number(b.readBigUInt64LE(32));for(let i=0;i<b.readUInt16LE(56);i++)a.ok(![2,3].includes(b.readUInt32LE(ph+i*b.readUInt16LE(54))));
    const legacy=require('../src/native').executable(source,'linux');a.ok(b.length<legacy.length/10);
  }finally{fs.rmSync(d,{recursive:true,force:true});}
});
test('guarded Linux builds compact proof-free seccomp artifact with real denial probes',{skip:process.platform!=='linux'||process.arch!=='x64'},()=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-profile-guarded-'));
  try{
    const x=R.build(source,{target:'linux',kind:'exe',profile:'guarded'});a.deepEqual(x.report.included,['sandbox']);a.equal(x.report.verification,'verified-rebuild');a.equal(x.report.proof,'none');a.ok(x.bytes.length<20000);
    a.equal(x.report.runtimeObserved,false);a.equal(x.report.enforcement,'seccomp-startup-required');
    const f=path.join(d,'app');fs.writeFileSync(f,x.bytes,{mode:0o700});
    const r=cp.spawnSync(f,['5'],{encoding:'utf8'});a.equal(r.status,0);a.equal(r.stdout,'28\n');
    const probe=cp.spawnSync(f,['--self-test'],{encoding:'utf8'});a.equal(probe.status,0);a.match(probe.stdout,/getpid\/openat\/socket\/write/);
    a.equal(R.verifyCompact(x.bytes,x.manifest,source).status,'verified-rebuild');const changed=Buffer.from(x.bytes);changed[changed.length-1]^=1;a.throws(()=>R.verifyCompact(changed,x.manifest,source),/digest mismatch/);
  }finally{fs.rmSync(d,{recursive:true,force:true});}
});
test('explicit proof requirement will not leave an unpaired artifact if external proof cannot be emitted',()=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-profile-manifest-'));
  try{
    const app=path.join(d,'kernel.wasm'),manifest=path.join(d,'proof.json');
    const args=[cli,'build',file,'--target','wasm','--profile','verified','--json','-o',app];
    const fail=cp.spawnSync(process.execPath,args,{encoding:'utf8'});a.notEqual(fail.status,0);a.equal(fs.existsSync(app),false);
    const good=cp.spawnSync(process.execPath,[...args,'--profile-manifest',manifest],{encoding:'utf8'});a.equal(good.status,0,good.stderr||good.stdout);
    const certificate=JSON.parse(fs.readFileSync(manifest));a.equal(certificate.proof.result,'unsat');
    a.equal(require('../src/proof-binary').verify(fs.readFileSync(app),certificate,source).status,'verified');
  }finally{fs.rmSync(d,{recursive:true,force:true});}
});

test('guarded bounded fn exact 206-byte recorder and actual canaries, without SMT',{skip:process.platform!=='linux'||process.arch!=='x64'},()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-profile-trap-'));try{
 const src=fs.readFileSync(path.join(__dirname,'../examples/contracts/rate.iron'),'utf8');
 const x=R.build(src,{target:'linux',kind:'exe',profile:'guarded'});a.deepEqual(x.report.included,['sandbox','trace']);a.equal(x.report.proof,'none');a.ok(x.bytes.length<20000);
 const app=path.join(d,'app');fs.writeFileSync(app,x.bytes,{mode:0o700});
 const r=cp.spawnSync(app,['0','0'],{encoding:'utf8'});a.equal(r.status,70);a.equal(r.stdout,'');a.equal(Buffer.byteLength(r.stderr),206);a.equal(r.stderr,fs.readFileSync(path.join(__dirname,'../evidence/native/failure.irontrace'),'utf8'));
 const good=cp.spawnSync(app,['7','2'],{encoding:'utf8'});a.equal(good.status,0);a.equal(good.stdout,'350\n');
 const probe=cp.spawnSync(app,['--self-test'],{encoding:'utf8'});a.equal(probe.status,0);a.match(probe.stdout,/denied EPERM/);
 }finally{fs.rmSync(d,{recursive:true,force:true});}
});

test('bare Linux bounded fn has no trace serialization, real result, and exit-only trap',{skip:process.platform!=='linux'||process.arch!=='x64'},()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-profile-bare-fn-'));try{
 const src=fs.readFileSync(path.join(__dirname,'../examples/contracts/rate.iron'),'utf8');
 const x=R.build(src,{target:'linux',kind:'exe',profile:'bare'});a.deepEqual(x.report.included,[]);a.equal(x.report.profile,'lean');a.equal(x.report.backend,'lean-linux-freestanding-fn');a.ok(x.bytes.length<20000);a.equal(x.bytes.includes(Buffer.from('IRON-NATIVE/1')),false);
 const app=path.join(d,'app');fs.writeFileSync(app,x.bytes,{mode:0o700});
 const trap=cp.spawnSync(app,['0','0'],{encoding:'utf8'});a.equal(trap.status,70);a.equal(trap.stderr,'');a.equal(trap.stdout,'');
 const r=cp.spawnSync(app,['7','2'],{encoding:'utf8'});a.equal(r.status,0);a.equal(r.stdout,'350\n');
 }finally{fs.rmSync(d,{recursive:true,force:true});}
});
