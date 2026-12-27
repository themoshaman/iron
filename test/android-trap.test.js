'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),I=require('../src/iron');
const qemu=process.env.IRON_ANDROID_QEMU;
const root=path.resolve(__dirname,'..'), sourceFile=path.join(root,'examples/contracts/rate.iron');
const fixture=fs.readFileSync(path.join(root,'evidence/native/failure.irontrace'));
const source=fs.readFileSync(sourceFile,'utf8');
const native=require('../src/native');
function withTemp(fn){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-aarch64-test-'));try{return fn(dir);}finally{fs.rmSync(dir,{recursive:true,force:true});}}
function build(dir,src,p='test'){
  const f=path.join(dir,p+'.iron'),a=path.join(dir,p+'.elf');fs.writeFileSync(f,src);
  const r=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'build',f,'--target','android','--exe','-o',a],{encoding:'utf8',timeout:30000});
  assert.equal(r.status,0,r.stderr); fs.chmodSync(a,0o700);
  const elf=fs.readFileSync(a); assert.equal(elf.subarray(0,4).toString('hex'),'7f454c46'); assert.equal(elf.readUInt16LE(18),183);
  return a;
}
function execute(a,args){const r=cp.spawnSync(qemu,[a,...args.map(String)],{encoding:null,timeout:5000});assert.ifError(r.error);return r;}
function expectedTrace(src,row) {return Buffer.from(JSON.stringify({format:'IRON-NATIVE/1',version:I.nativeTraceVersion,source:src,args:row.args,line:row.line,column:row.column})+'\n');}
function domainCheck(a,src,name){
  const rows=I.domain(src,name);let passed=0,trapped=0;
  for(const row of rows){
    const r=execute(a,row.args);
    if(row.error){assert.equal(r.status,70);assert.equal(r.stdout.length,0);assert.deepEqual(r.stderr,expectedTrace(src,row));trapped++;}
    else {assert.equal(r.status,0);assert.equal(r.stderr.length,0);assert.equal(r.stdout.toString(),row.value+'\n');passed++;}
  }
  return {passed,trapped};
}
test('Android QEMU AArch64 rate full domain, byte-identical 206-byte trace, CLI replay and invalid argv',{skip:!qemu,timeout:120000},()=>withTemp(dir=>{
  const a=build(dir,source,'rate');
  const trap=execute(a,[0,0]);assert.equal(trap.status,70);assert.deepEqual(trap.stderr,fixture);assert.equal(trap.stderr.length,206);
  const trace=path.join(dir,'rate.irontrace');fs.writeFileSync(trace,trap.stderr);
  const replay=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'replay','--json',trace],{encoding:'utf8',timeout:10000});
  assert.equal(replay.status,2);const report=JSON.parse(replay.stdout);assert.equal(report.replayed,true);assert.equal(report.error.code,'ZERO');
  const count=domainCheck(a,source,'rate');assert.deepEqual(count,{passed:992,trapped:32});
  for(const args of [[],[1],[1,2,3],['-1',1],['32',1],['oops',1],['1x',1],['',1],[' ',1],['+',1],['9999999999999999999999999',1],['1 ',1],['9007199254740992',1]]) {
    const r=execute(a,args);assert.equal(r.status,64,JSON.stringify(args));assert.equal(r.stderr.length,0);assert.equal(r.stdout.length,0);
  }
  const control=execute(a,[' +003','04']);assert.equal(control.status,0);assert.equal(control.stdout.toString(),'75\n');
}));
test('Android QEMU generic conditionals, signed argv and large signed boundary',{skip:!qemu,timeout:120000},()=>withTemp(dir=>{
  const custom='fn combine(a: Int[-3..3], b: Int[-2..2], c: Int[0..3]) -> Int {\n  if a == b { a - c } else { (a * 2 + c) / b }\n}\n';
  const a=build(dir,custom,'combine');assert.deepEqual(domainCheck(a,custom,'combine'),{passed:116,trapped:24});
  const negative='fn boundary(n: Int[-9007199254740991..-9007199254740990]) -> Int { n }\n';
  const n=build(dir,negative,'boundary');
  assert.deepEqual(domainCheck(n,negative,'boundary'),{passed:2,trapped:0});
  for(const args of [['-9007199254740992'],['-9223372036854775808'],['-9999999999999999999'],['-']]){
    assert.equal(execute(n,args).status,64);
  }
  const fixed=fs.readFileSync(path.join(root,'evidence/native/candidate.iron'),'utf8');
  const f=build(dir,fixed,'fixed');const r=execute(f,[0,0]);assert.equal(r.status,0);assert.equal(r.stdout.toString(),'0\n');assert.equal(r.stderr.length,0);
}));
test('Android trap lowering withholds unsupported effects and expression forms (no QEMU required)',()=>{
  for(const src of ['use Clock.now fn t(n:Int[0..3])->Int { now() }','fn t(n:Int[0..3])->Int { let x = n + 1 x }','fn t(n:Int)->Int { n }'])
    assert.throws(()=>native.executable(src,'android'),/Unsupported native expression|single pure bounded integer function/);
});
