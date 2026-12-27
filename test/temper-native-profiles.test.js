'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const R=require('../src/runtime-profiles'),I=require('../src/iron'),P=require('../src/progressive-forge');
const platform=process.platform==='linux'&&process.arch==='x64';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const temp=fn=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-temper-profile-'));try{return fn(d);}finally{fs.rmSync(d,{recursive:true,force:true});}};
function app(dir,src,profile,options={}){
 const x=R.build(src,{target:'linux',kind:'exe',profile,...options}),file=path.join(dir,profile+'-'+sha(x.bytes).slice(0,14));
 fs.writeFileSync(file,x.bytes,{mode:0o700,flag:'wx'});return {...x,file};
}
function run(file,args,status,stdout='',stderr=''){
 const r=cp.spawnSync(file,args.map(String),{encoding:'utf8',timeout:5000});a.ifError(r.error);a.equal(r.signal,null);a.equal(r.status,status,args.join(' '));a.equal(r.stdout,stdout);a.equal(r.stderr,stderr);return r;
}
test('all six comparator boundary variants produce independent expected native values',{skip:!platform},()=>temp(d=>{
 const variants=[['<',[11,22,22]],['<=',[11,11,22]],['>',[22,22,11]],['>=',[22,11,11]],['==',[22,11,22]],['!=',[11,22,11]]];
 for(const [op,expected] of variants){
  const src='fn compare(x: Int[-1..1]) -> Int { if x '+op+' 0 { 11 } else { 22 } }';
  a.deepEqual(I.domain(src,'compare').map(r=>r.value),expected,op);
  for(const profile of ['bare','guarded']){
   const x=app(d,src,profile);
   [-1,0,1].forEach((v,i)=>run(x.file,[v],0,expected[i]+'\n'));
  }
 }
}));
test('signed i32 boundary kernel arithmetic matches interpreter, reserved sentinel and intermediate overflow refused',{skip:!platform},()=>temp(d=>{
 const good=[
  ['kernel cap(x: Int[2147483645..2147483646]) -> Int { x + 1 }',[2147483645,2147483646],[2147483646,2147483647]],
  ['kernel floor(x: Int[-2147483646..-2147483645]) -> Int { x - 1 }',[-2147483646,-2147483645],[-2147483647,-2147483646]],
  ['kernel square(x: Int[46339..46340]) -> Int { x * x }',[46339,46340],[2147302921,2147395600]]
 ];
 for(const [src,inputs,expected] of good){
  const name=I.parse(src)[0].name;a.deepEqual(I.domain(src,name).map(r=>r.value),expected);
  for(const profile of ['lean','guarded']){
   const x=app(d,src,profile);
   inputs.forEach((v,i)=>run(x.file,[v],0,expected[i]+'\n'));
   // Exact int32 underflow, overflow, malformed decimal and extra argv all refuse.
   for(const arg of ['2147483648','-2147483648','-2147483649','99999999999999999999999','123x','']) {
    const r=cp.spawnSync(x.file,[arg],{encoding:'utf8'});a.equal(r.status,64);a.equal(r.stdout,'');
   }
  }
 }
 const invalid=[
  'kernel bad(x: Int[2147483647..2147483647]) -> Int { (x + 1) - 1 }',
  'kernel bad(x: Int[-2147483647..-2147483647]) -> Int { (x - 1) + 1 }',
  'kernel bad(x: Int[46341..46341]) -> Int { (x * x) - x }',
  'kernel bad(x: Int[-2147483648..-2147483648]) -> Int { x }'
 ];
 for(const src of invalid)for(const profile of ['lean','guarded','ascension'])a.throws(()=>R.checkOptions(src,{target:'linux',kind:'exe',profile}),/signed 32-bit|takes one Int/);
}));
test('guarded/bare signed division and lazy branch-local traps preserve exact oracle outcomes',{skip:!platform},()=>temp(d=>{
 const src='fn divide(x: Int[-3..3], y: Int[-1..1]) -> Int { if x < 0 { x / y } else { x + 5 } }';
 const rows=I.domain(src,'divide');a.equal(rows.length,21);a.equal(rows.filter(r=>r.error==='ZERO').length,3);
 for(const profile of ['bare','guarded']){
  const x=app(d,src,profile);
  for(const row of rows){
   if(row.error==='ZERO'){
    const wire=profile==='guarded'?JSON.stringify({format:'IRON-NATIVE/1',version:I.nativeTraceVersion,source:src,args:row.args,line:row.line,column:row.column})+'\n':'';
    run(x.file,row.args,70,'',wire);
   }else run(x.file,row.args,0,String(row.value)+'\n');
  }
  if(profile==='guarded')run(x.file,['--self-test'],0,'IRON sandbox enforced: getpid/openat/socket/write(fd=9) denied EPERM\n');
 }
 const fail='fn overflow(x: Int[0..0]) -> Int { (2147483647 + x + 1) - 1 }';
 for(const profile of ['bare','guarded'])a.throws(()=>R.build(fail,{target:'linux',kind:'exe',profile}),/Unproved signed arithmetic range/);
}));
test('source and directive binding rejects normalized bypass and forged flags; raw original verified',{skip:!platform},()=>temp(d=>{
 const raw='@sandbox\nkernel safe(x: Int[0..1]) -> Int { x + 1 }',source=P.inspectDirectives(raw).source;
 const opts={target:'linux',kind:'exe',originalSource:raw};
 a.equal(R.checkOptions(source,opts).profile,'guarded');
 a.throws(()=>R.checkOptions(source,{...opts,directives:{sandbox:false}}),/directive flags differ/);
 a.throws(()=>R.checkOptions(source,{...opts,profile:'bare'}),/@sandbox requires/);
 a.throws(()=>R.checkOptions(source+' ',opts),/normalization differs/);
 a.throws(()=>R.checkOptions(raw,opts),/normalization differs/);
 const x=app(d,source,'guarded',{originalSource:raw});
 a.equal(R.verifyCompact(x.bytes,x.manifest,raw).status,'verified-rebuild');
 a.throws(()=>R.verifyCompact(x.bytes,x.manifest,source),/original source mismatch/);
 const altered={...x.manifest,originalSource:raw.replace('@sandbox','@replayable')};
 a.throws(()=>R.verifyCompact(x.bytes,altered),/normalization differs/);
 const alteredPolicy=structuredClone(x.manifest);alteredPolicy.policy.allowed.push('getpid');a.throws(()=>R.verifyCompact(x.bytes,alteredPolicy,raw),/rebuild mismatch/);
 const alteredDigest={...x.manifest,originalSourceSha256:'0'.repeat(64)};a.throws(()=>R.verifyCompact(x.bytes,alteredDigest,raw),/rebuild mismatch/);
 const tampered=Buffer.from(x.bytes);tampered[tampered.length-1]^=1;
 a.throws(()=>R.verifyCompact(tampered,x.manifest,raw),/digest mismatch/);
}));
test('value flag is fixed-input native-only; unsupported profile combinations reject rather than fallback',()=>{
 const src='kernel safe(x: Int[0..1]) -> Int { x }';
 for(const target of ['wasm','linux','windows','macos','ios','android']){
  for(const kind of ['object','linked'])a.throws(()=>R.checkOptions(src,{target,kind,value:0}),/fixed-input native kernel/);
 }
 a.throws(()=>R.checkOptions(src,{target:'linux',kind:'exe',value:0}),/fixed-input native kernel/);
 for(const value of ['','0.5','1e0',' 1','+1','9007199254740992',NaN,Infinity,null])a.throws(()=>R.checkOptions(src,{target:'windows',kind:'exe',value}),/exact safe integer/);
 for(const target of ['windows','macos','ios','android'])a.doesNotThrow(()=>R.checkOptions(src,{target,kind:'exe',value:0}));
 for(const target of ['wasm','ios','android'])a.throws(()=>R.checkOptions(src,{target,kind:'exe',profile:'guarded'}),/no unguarded fallback/);
 for(const feature of ['gpu','network','hot-swap','receipt'])a.throws(()=>R.checkOptions(src,{target:'linux',kind:'exe',enable:[feature]}),/not integrated/);
 a.throws(()=>R.checkOptions(src,{target:'linux',kind:'exe',profile:'verified'}),/no silent fallback/);
});
test('verified scoped WASM proof binds source, artifact and certificate without runtime claim',()=>{
 const src='@max_alloc(0) @no_blocking_io\nkernel score(x: Int[0..2]) -> Int { x + 1 }';
 const x=R.build(src,{target:'wasm',profile:'verified'}),Proof=require('../src/proof-binary');
 a.equal(x.report.enforcement,'none');a.equal(x.report.runtimeObserved,false);a.equal(x.report.manifestRequired,true);
 a.equal(Proof.verify(x.bytes,x.manifest,src).status,'verified');
 a.throws(()=>Proof.verify(x.bytes,x.manifest,src+' '));
 const bad=structuredClone(x.manifest);bad.proof.result='sat';a.throws(()=>Proof.verify(x.bytes,bad,src));
 const mutated=Buffer.from(x.bytes);mutated[mutated.length-1]^=1;a.throws(()=>Proof.verify(mutated,x.manifest,src));
});
test('legacy implicit native fn keeps JS-safe 53-bit boundaries while explicit bare/guarded refuse wider contract',{skip:!platform},()=>temp(d=>{
 const src='fn boundary(x: Int[9007199254740990..9007199254740991]) -> Int { x - 1 }';
 const x=R.build(src,{target:'linux',kind:'exe'});a.deepEqual(x.report.included,['trace']);
 const f=path.join(d,'legacy');fs.writeFileSync(f,x.bytes,{mode:0o700,flag:'wx'});
 run(f,['9007199254740990'],0,'9007199254740989\n');
 run(f,['9007199254740991'],0,'9007199254740990\n');
 run(f,['9007199254740992'],64);run(f,['9999999999999999999999999999'],64);
 for(const profile of ['bare','guarded'])a.throws(()=>R.build(src,{target:'linux',kind:'exe',profile}),/outside signed arithmetic profile/);
 const overflow='fn boundary(x: Int[9007199254740991..9007199254740991]) -> Int { (x + 1) - 1 }';
 a.throws(()=>R.build(overflow,{target:'linux',kind:'exe'}),/Integer overflow/);
}));
