'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),I=require('../src/iron'),E=require('../src/effect-pass');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..');
const chain='use Clock.now fn get()->Int {now()} fn middle()->Int {get()} pub fn wrap()->Int needs {Clock} {middle()} emit wrap()';
function expectPass(r){
  assert.equal(r.effectPass.engine,'IRON',JSON.stringify(r));assert.equal(r.effectPass.validatedAgainst,'host-fixed-point');
  assert.equal(r.effectPass.sourceSha256,E.source().sha256);assert.ok(r.effectPass.steps>0);
}
function reference(n,m,calls,direct){
  const result=[];
  for(let i=0;i<n;i++){
    const seen=new Set([i]),todo=[i];
    while(todo.length){
      const at=todo.shift();for(let j=0;j<n;j++)if(calls[at*n+j]&&!seen.has(j)){seen.add(j);todo.push(j);}
    }
    for(let c=0;c<m;c++)result.push([...seen].some(j=>direct[j*m+c]));
  }
  return result;
}
function rng(seed){return ()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/0x100000000;};}
test('normal compile consumes IRON closure for transitive chain; real runtime and graph cache match',()=>{
  const a=I.compile(chain);expectPass(a);assert.deepEqual(Object.fromEntries(Object.entries(a.effects)),{get:['Clock'],middle:['Clock'],wrap:['Clock']});
  const r=I.execute(chain,{handlers:I.simulation()});expectPass(r);assert.deepEqual(r.output,[1700000000000]);
  assert.equal(r.effectPass.cached,true);assert.equal(r.effectPass.nodes,4);assert.equal(r.effectPass.edges,3);
  assert.equal(r.effectPass.statements,5);
});
test('mixed effects propagate over recursive SCC, self recursion and disconnected nodes',()=>{
  const src='use Clock.now use Random.draw use Net.get as fetch\n'+
    'fn a()->Int{ if true {b()} else {now()+a()} }\n'+
    'fn b()->Int{ if true {draw(5)} else {a()+width(fetch("x"))} }\n'+
    'fn pure()->Int{2}\nfn wrap()->Int{a()+pure()}\nemit wrap()';
  const r=I.execute(src,{handlers:I.simulation()});expectPass(r);assert.equal(r.status,'ok');assert.deepEqual(r.output,[4]);
  for(const n of ['a','b','wrap'])assert.deepEqual(r.effects[n],['Clock','Net','Random']);
  assert.deepEqual(r.effects.pure,[]);
});
test('all eight actual compiler host capability rows transitively propagate',()=>{
  const src='use Native.call as ncall use SQLite.count as count use Python.module as mod use Python.integer as num use Clock.now use Random.draw use Fs.read as load use Net.get as fetch use Compute.Gpu.map as gpu\n'+
    'kernel k(n:Int[0..1])->Int{n}\n'+
    'fn effects()->Int{ ncall("x",[1])+count("x")+num(mod("x"))+now()+draw(5)+width(load("x"))+width(fetch("x"))+sum(gpu(k,[1])) }\n'+
    'fn outer()->Int{effects()} emit outer()';
  const r=I.execute(src,{mode:'check'});expectPass(r);assert.equal(r.status,'checked');
  const row=['Clock','Compute.Gpu','Fs','Native','Net','Python','Random','SQLite'];
  assert.deepEqual(r.effects.effects,row);assert.deepEqual(r.effects.outer,row);assert.deepEqual(r.effects.k,[]);
  assert.deepEqual(r.effectPass.capabilities,row);
});
test('deterministic randomized typed source graphs agree with independent BFS through all compiler rows',()=>{
  const rand=rng(0x7e66ec7),caps=['Clock','Random','Fs','Net'],m=caps.length;
  const directExpr=['now()','draw(3)','width(load("x"))','width(fetch("x"))'];
  for(let trial=0;trial<120;trial++){
    const n=1+trial%10,p=trial%3===0?0.7:trial%3===1?0.25:0.05;
    const calls=Array.from({length:n*n},()=>rand()<p),direct=Array.from({length:n*m},()=>rand()<0.19);
    if(!direct.some(Boolean))direct[trial%(n*m)]=true;
    const src=['use Clock.now use Random.draw use Fs.read as load use Net.get as fetch'];
    for(let i=0;i<n;i++){
      const terms=['0'];
      for(let j=0;j<n;j++)if(calls[i*n+j])terms.push('f'+j+'()');
      for(let c=0;c<m;c++)if(direct[i*m+c])terms.push(directExpr[c]);
      src.push('fn f'+i+'()->Int{'+terms.join('+')+'}');
    }
    src.push('emit f0()');
    const r=I.execute(src.join('\n'),{mode:'check'});expectPass(r);assert.equal(r.status,'checked');
    const expected=reference(n,m,calls,direct);
    for(let i=0;i<n;i++)assert.deepEqual(r.effects['f'+i],caps.filter((_,c)=>expected[i*m+c]).sort(),'trial '+trial+' f'+i);
  }
});
test('standalone IRON pass validates dimensions and matches BFS up to worst verified bound',()=>{
  const s=E.source(),n=12,m=8,rand=rng(0xb8712);
  for(let trial=0;trial<32;trial++){
    const calls=Array.from({length:n*n},(_,p)=>trial===0||trial===1&&p%n===Math.floor(p/n)+1||trial>=2&&rand()<trial/32);
    const direct=Array.from({length:n*m},(_,p)=>trial===0||trial===1&&p===n*m-1||trial>=2&&rand()<0.2);
    const r=I.execute(s.text,{inputs:{nodes:n,capabilities:m,calls,direct}});
    assert.equal(r.status,'ok',JSON.stringify(r));assert.deepEqual(r.output[0],reference(n,m,calls,direct));
    assert.ok(r.steps<I.limits.steps);assert.equal(r.checks[0].passed,true);
  }
  const malformed=I.execute(s.text,{inputs:{nodes:2,capabilities:1,calls:[false],direct:[true,false]}});
  assert.equal(malformed.status,'failed');assert.deepEqual(malformed.output,[]);
  const unbounded=I.execute(s.text,{inputs:{nodes:13,capabilities:1,calls:[],direct:[]}});
  assert.equal(unbounded.error.code,'REFINEMENT');assert.deepEqual(unbounded.output,[]);
});
test('larger graphs use sparse IRON-WASM; zero-effect graphs explicitly use trusted host reference',()=>{
  const defs=Array.from({length:13},(_,i)=>'fn f'+i+'()->Int{'+(i===12?'now()':'f'+(i+1)+'()')+'}');
  const r=I.execute(['use Clock.now',...defs,'emit f0()'].join('\n'),{handlers:I.simulation()});
  assert.equal(r.status,'ok');assert.deepEqual(r.output,[1700000000000]);assert.equal(r.effectPass.engine,'IRON-WASM');
  assert.equal(r.effectPass.validatedAgainst,'host-fixed-point');assert.ok(r.effectPass.nodes>12);
  for(let i=0;i<13;i++)assert.deepEqual(r.effects['f'+i],['Clock']);
  const empty=I.execute('fn a()->Int {b()} fn b()->Int {a()}',{mode:'check'});
  assert.equal(empty.status,'checked');assert.equal(empty.effectPass.reason,'no-direct-effects');assert.deepEqual(empty.effects.a,[]);
});
test('contracts, policy and incremental checking retain original safety properties',()=>{
  let hits=0;
  const bad=I.execute('use Clock.now fn t()->Int {now()} let value=t()', {handlers:{'Clock.now':()=>++hits}});
  assert.equal(bad.error.code,'EFFECT');assert.equal(hits,0);
  const rejected=I.execute('use Clock.now @no_blocking_io fn t()->Int {now()} emit t()', {handlers:{'Clock.now':()=>++hits}});
  assert.equal(rejected.error.code,'BLOCKING');assert.equal(hits,0);
  const stale='use Clock.now fn t()->Int {now()} pub fn x()->Int needs {} {t()}';
  const fix=I.execute(stale,{mode:'check'}).error.fix;
  assert.equal(fix.kind,'replace-contract');expectPass(I.execute(I.patch(stale,fix),{mode:'check'}));
  const session=I.session(), base='use Clock.now as tick use Random.draw as draw fn x()->Int {tick()} fn y()->Int {x()}';
  assert.deepEqual(session.execute(base,{mode:'check'}).effects.y,['Clock']);
  const changed=base.replace('tick()','draw(1)');
  const r=session.execute(changed,{mode:'check'});expectPass(r);assert.deepEqual(r.effects.y,['Random']);
  assert.deepEqual(session.execute(base,{mode:'check'}).effects.y,['Clock']);
});
test('wrong guest closure cannot reach runtime: independent host parity gate withholds',()=>{
  const correct=E.source,wrong=correct().text.replace('emit effectClosure(nodes, capabilities, reachable(nodes, 0, calls), direct)',
    'emit [false for p in range(0,nodes*capabilities)]');
  assert.notEqual(wrong,correct().text);
  E.source=()=>({text:wrong,sha256:crypto.createHash('sha256').update(wrong).digest('hex')});
  try{
    let hits=0;const r=I.execute(chain,{handlers:{'Clock.now':()=>++hits}});
    assert.equal(r.error.code,'EFFECT_PASS');assert.match(r.error.message,/disagreed/);assert.equal(hits,0);assert.deepEqual(r.output,[]);
  }finally{E.source=correct;}
  expectPass(I.execute(chain,{mode:'check'}));
});
test('standalone browser bundle explicitly uses host fallback with identical effects',()=>{
  const context=vm.createContext({});
  for(const name of ['complexity','checks','iron'])vm.runInContext(fs.readFileSync(path.join(root,'src',name+'.js'),'utf8'),context);
  const r=context.Iron.execute(chain,{handlers:context.Iron.simulation()});
  assert.equal(r.status,'ok');assert.equal(r.effectPass.reason,'browser-host-fallback');
  assert.equal(JSON.stringify(r.effects),JSON.stringify(I.execute(chain,{mode:'check'}).effects));assert.equal(r.output[0],1700000000000);
});
test('v0.6 interpreter trace replay and v0.4 native trace ABI remain unchanged',()=>{
  assert.equal(I.version,'0.12.0-rc.1');assert.equal(I.nativeTraceVersion,'0.4.0');
  const {tape}=I.capture(chain,{handlers:I.simulation()});tape.version='0.6.0';
  const r=I.replay(tape);assert.equal(r.replayed,true);assert.deepEqual(r.output,[1700000000000]);
  const original=JSON.parse(fs.readFileSync(path.join(root,'evidence/native/failure.irontrace'),'utf8'));
  assert.equal(original.version,'0.4.0');const replay=I.replay(original);assert.equal(replay.replayed,true);assert.equal(replay.error.code,'ZERO');
});
