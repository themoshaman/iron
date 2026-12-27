'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), Iron=require('../src/iron');
const {build}=require('../src/backend');
const fs=require('node:fs'),path=require('node:path');
const example=name=>fs.readFileSync(path.resolve(__dirname,'../examples/'+name+'.iron'),'utf8');
const err=(src,code,options)=>{
  const r=Iron.execute(src,options);
  assert.equal(r.error?.code,code,JSON.stringify(r));assert.deepEqual(r.output,[]);
};
test('owned edits preserve source',()=>assert.deepEqual(Iron.execute(example('ownership')).output,[[5,10,15],[5,25,15]]));
test('move consumption and capture order',()=>{
  err('let x = [1] let y = move x emit x','NAME');
  assert.deepEqual(Iron.execute('let x = 2 emit x let y = move x emit y').output,[2,2]);
  err('let x = 1 let y = move x let x = true','DUPLICATE');
});
test('loan names cannot escape or alias another writer',()=>{
  err('let x = [1] emit edit x as b { set b[0]=b }','NAME');
  err('let x = [1] emit edit x as b { set x[0]=1 }','LOAN');
  err('let x = [1] emit edit x as x { set x[0]=1 }','LOAN');
  err('let x = [1] emit edit x as b { set b[-1]=1 }','INDEX');
  err('let x = [1] emit edit x as b { set b[1]=1 }','INDEX');
  err('let x = [1] emit edit x as b { set b[0]=false }','TYPE');
});
test('effect inference is transitive, including cycles',()=>{
  const src='use Clock.now fn x() -> Int { y() } fn y() -> Int { if true {now()} else {x()} } emit x()';
  const r=Iron.execute(src,{handlers:{'Clock.now':()=>42}});
  assert.deepEqual(r.effects.x,['Clock']);assert.deepEqual(r.effects.y,['Clock']);assert.deepEqual(r.output,[42]);
});
test('pure checks, guards and preflight cannot call effects',()=>{
  for(const action of ['verify "bad" { x()==0 }','gate g() { need x()==0 else "oops" }','let t=x()'])
    err('use Clock.now fn x()-> Int {now()} '+action,'EFFECT');
});
test('withheld results never touch a handler',()=>{
  let hits=0;
  const r=Iron.execute('use Clock.now emit now() gate g(){need false else "stop"} guard g()',
      {handlers:{'Clock.now':()=>++hits}});
  assert.equal(r.status,'withheld');assert.equal(hits,0);
});
test('default handlers deny, explicit host controls effects',()=>{
  err('use Fs.read emit read("config")','HANDLER');
  const r=Iron.execute('use Fs.read as load use Net.get emit load("a")+get("b")',
    {handlers:{'Fs.read':([path])=>path,'Net.get':([url])=>url}});
  assert.deepEqual(r.output,['ab']);
  err('use Random.draw emit draw(2)','HANDLER',{handlers:{'Random.draw':()=>2}});
});
test('automatic contract fix is derived and rechecked',()=>{
  const source='use Clock.now pub fn t() -> Int {now()}';
  const fix=Iron.execute(source).error.fix;
  assert.equal(fix.kind,'replace-contract');
  assert.equal(Iron.execute(Iron.patch(source,fix),{mode:'check'}).status,'checked');
  assert.throws(()=>Iron.patch(source,{...fix,text:'bogus'}));
  assert.throws(()=>Iron.patch('  '+source,fix));
  err('pub fn k()-> Int needs {Clock} {1}','EFFECT');
});
test('trace replay, local snapshots and divergent traces',()=>{
  const src=example('effects'),r=Iron.execute(src,{trace:true,handlers:Iron.simulation()});
  assert.equal(r.trace.length,3); assert.equal(r.trace[2].locals.seed,17);
  const next=Iron.execute(src,{replay:r.trace,handlers:{'Clock.now':()=>{throw Error('live call');}}});
  assert.deepEqual(next.output,r.output);
  err(src,'REPLAY',{replay:r.trace.slice(1)});
  err(src,'REPLAY',{replay:r.trace.concat(r.trace)});
  err(src,'REPLAY',{replay:r.trace.slice(0,2)});
});
test('kernel range, GPU shape and CPU simulation',()=>{
  err('kernel bad(x:Int[-50000..50000])->Int {x*x}','KERNEL');
  err('kernel bad(x:Int[0..10])->Int {x/2}','KERNEL');
  err('kernel bad(x:Int)->Int {x}','KERNEL');
  err('kernel bad(x:Int[0..10])->Int[1..3] { x+1 }','REFINEMENT');
  const src='kernel k(x:Int[0..10])->Int {x*2} use Compute.Gpu.map emit map(k,[1,3])';
  err(src,'HANDLER',{handlers:{'Compute.Gpu.map':()=>[1]}});
  assert.deepEqual(Iron.execute(src,{handlers:Iron.simulation()}).output,[[2,6]]);
});
test('strict mode rejects an unproved call before running',()=>{
  const s='input n: Int = 3 fn f(x: Int[0..5])->Int {x} emit f(n)';
  assert.deepEqual(Iron.execute(s).output,[3]);
  err(s,'REFINEMENT',{inputs:{n:7}});err('mode strict '+s,'REFINEMENT',{mode:'check'});
  assert.deepEqual(Iron.execute('mode strict '+s.replace('n: Int','n: Int[1..4]')).output,[3]);
  err('mode strict fn f(x:Int[0..5])->Int{x} fn g(x:Int[0..5])->Int{let y=move x let x=8 f(x)}','REFINEMENT');
});
test('incremental check invalidates direct signature dependents',()=>{
  const s=Iron.session(), a='fn inc(x:Int)->Int{x+1} fn useIt()->Int{inc(3)} emit useIt()';
  assert.equal(s.execute(a).stats.checked,2);
  const b=s.execute(a.replace('x+1','x+2'));
  assert.deepEqual(b.output,[5]); assert.deepEqual(b.stats,{checked:1,reused:1});
  assert.equal(s.execute(a.replace('x:Int)->Int{x+1','x:Int)->Bool{true')).error.code,'TYPE');
  s.clear(); assert.equal(s.execute(a).stats.checked,2);
});
test('cache cannot hide new effects behind same type',()=>{
  const s=Iron.session(),src='use Clock.now fn t()->Int { 1 } pub fn z()->Int needs {} {t()} emit z()';
  assert.deepEqual(s.execute(src).output,[1]);
  assert.equal(s.execute(src.replace(' 1 ',' now() ')).error.code,'EFFECT');
});
test('cached effectful code still performs and records operations',()=>{
  const s=Iron.session(),src=example('effects'),o={trace:true,handlers:Iron.simulation()};
  const first=s.execute(src,o),repeat=s.execute(src,o);
  assert.equal(repeat.stats.checked,0);assert.deepEqual(repeat.trace,first.trace);
});
test('Wasm binary runs signed kernels, bounds and constants',()=>{
  for (const [op,fn] of [['x*x+3',x=>x*x+3],['-x-7',x=>-x-7],['3-x*2',x=>3-x*2],['7',()=>7]]) {
    const k=new WebAssembly.Instance(new WebAssembly.Module(build('kernel go(x:Int[-128..128])->Int{'+op+'}','wasm'))).exports.iron_go;
    for(let i=-130;i<=130;i++) assert.equal(k(i),i<-128||i>128?-2147483648:fn(i));
  }
});
test('backend refuses to discard a verification block',()=>{
  assert.throws(()=>build(example('score')+'\nverify "bad" { false }','wasm'));
});
test('typed AST edits recheck literals without changing the original source',()=>{
  for(const source of ['input x: Bool = "false" emit x','input n:Int="15" emit n','mode strict input n:Int[1..10]=17 emit n']){
    const d=Iron.execute(source,{mode:'check'}).error;
    assert.equal(d.fix.node,'literal');
    const patched=Iron.patch(source,d.fix);
    assert.equal(Iron.execute(patched).status,'ok');
    assert.notEqual(source,patched);
  }
});
test('revision-bound approvals detect stale and malformed evidence',()=>{
  const src=example('revision');
  const inputs=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../examples/revision.json'),'utf8'));
  assert.equal(Iron.execute(src,{policy:true,inputs}).status,'withheld');
  inputs.records[2][1]='R30';
  assert.equal(Iron.execute(src,{policy:true,inputs}).status,'ok');
  inputs.records[0]=[];
  assert.equal(Iron.execute(src,{policy:true,inputs}).status,'withheld');
});
