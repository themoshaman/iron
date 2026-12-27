'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),I=require('../src/iron');
const cp=require('node:child_process'),path=require('node:path');
const check=source=>I.execute(source,{mode:'check'});
const work=(source,name)=>{const r=check(source);assert.equal(r.status,'checked',JSON.stringify(r));return r.guarantees.find(x=>x.name===name).work;};
const reject=(source,code)=>{const r=check(source);assert.equal(r.error?.code,code,JSON.stringify(r));assert.deepEqual(r.output,[]);};
const map='fn plus(xs:[Int])->[Int] { [x+1 for x in xs] }';
const quadratic='fn cross(xs:[Int])->Int { sum([sum([x*y for y in xs]) for x in xs]) }';
test('linear proof declares a stricter upper bound than n log n and exposes exact worst-domain abstract work',()=>{
  const src='@complexity(O(n log n)) @max_time(50000)\n'+map;
  const w=work(src,'plus');
  assert.deepEqual(w.coefficients,[3,6]);assert.equal(w.degree,1);assert.equal(w.maxInputItems,4096);assert.equal(w.workBound,24579);
  assert.equal(w.complexity,'O(n log n)');assert.match(w.units,/not elapsed time or hardware WCET/);
  const run=I.execute(src+'\nemit plus([1,2,3])');
  assert.equal(run.status,'ok');assert.deepEqual(run.output,[[2,3,4]]);
  reject('@complexity(O(1)) '+map,'COMPLEXITY');
});
test('nested iteration fails linear and n log n policies, accepts a quadratic upper bound',()=>{
  reject('@complexity(O(n)) '+quadratic,'COMPLEXITY');
  reject('@complexity(O(n log n)) '+quadratic,'COMPLEXITY');
  const a=work('@complexity(O(n^2)) '+quadratic,'cross');
  const b=work('@complexity(O(n*n)) '+quadratic,'cross');
  assert.deepEqual(a,b);assert.equal(a.degree,2);
  const run=I.execute('@complexity(O(n^2)) '+quadratic+'\nemit cross([1,2,3])');
  assert.equal(run.status,'ok');assert.deepEqual(run.output,[36]);
});
test('max_time boundary and actual scalar execution; not a physical time assertion',()=>{
  const fn='fn score(n:Int)->Int { n*n+3 }';
  const baseline=work('@complexity(O(1)) '+fn,'score');
  assert.equal(baseline.degree,0);assert.equal(baseline.workBound,6);assert.equal(baseline.maxInputItems,0);
  assert.equal(work('@max_time(6) '+fn,'score').workBound,6);
  reject('@max_time(5) '+fn,'TIME');
  assert.deepEqual(I.execute('@max_time(6) '+fn+'\nemit score(5)').output,[28]);
  assert.equal(work('@max_time(24579) '+map,'plus').workBound,24579);
  reject('@max_time(24578) '+map,'TIME');
});
test('transitive call shapes, multiple list arguments, conditionals and edits remain conservative',()=>{
  const src='fn inner(xs:[Int])->[Int]{[x+1 for x in xs]}\n'+
      '@complexity(O(n)) fn mergeLists(a:[Int],b:[Int])->[Int]{ if len(a)>0 {inner(a+b)} else {edit b as loan {set loan[0]=3}} }';
  const w=work(src,'mergeLists');assert.equal(w.degree,1);assert.equal(w.maxInputItems,8192);
  assert.deepEqual(I.execute(src+'\nemit mergeLists([1],[2,3])').output,[[2,3,4]]);
  assert.deepEqual(I.execute(src+'\nlet empty:[Int]=[] emit mergeLists(empty, [1,2])').output,[[3,2]]);
  const hidden='fn slow(xs:[Int])->Int{sum([sum([x*y for y in xs]) for x in xs])}\n@complexity(O(n)) fn call(xs:[Int])->Int{slow(xs)}';
  reject(hidden,'COMPLEXITY');
});
test('literal range is bounded, dynamic range and unknown builtins fail closed',()=>{
  const src='@complexity(O(1)) @max_time(1000) fn r()->Int{sum(range(-3,7))}';
  assert.equal(work(src,'r').degree,0);assert.deepEqual(I.execute(src+'\nemit r()').output,[15]);
  reject('@complexity(O(1)) fn r(n:Int[0..10])->Int{sum(range(0,n))}','COMPLEXITY');
  reject('@max_time(100000) fn r()->Int{sum(range(0,5000))}','TIME');
  reject('@complexity(O(n^2)) fn u(xs:[Int])->[Int]{unique(xs)}','COMPLEXITY');
});
test('recursion, host effects, deep containers, text and malformed budgets issue no proof',()=>{
  reject('@complexity(O(1)) fn r(x:Int)->Int{r(x)}','COMPLEXITY');
  reject('fn a(x:Int)->Int{b(x)} @max_time(1000) fn b(x:Int)->Int{a(x)}','TIME');
  let hits=0;
  const run=I.execute('use Clock.now @max_time(1000) fn f()->Int{now()} emit f()',
    {handlers:{'Clock.now':()=>++hits}});assert.equal(run.error.code,'TIME');assert.equal(hits,0);
  reject('@complexity(O(n^2)) fn f(xs:[[Int]])->[[Int]]{xs}','COMPLEXITY');
  reject('@max_time(1000) fn f(t:Text)->Int{width(t)}','TIME');
  for(const src of ['@complexity(O(n^0))','@complexity(O(n^17))','@max_time(4) @max_time(4)'])
    reject(src+' fn a()->Int{1}','BUDGET');
  reject('@complexity(O(n log x)) fn a()->Int{1}','SYNTAX');
});
test('incremental checks cannot reuse outdated transitive work obligations',()=>{
  const sess=I.session();
  const lean='fn helper(xs:[Int])->Int{sum(xs)}\n@complexity(O(n)) fn outer(xs:[Int])->Int{helper(xs)}';
  assert.equal(sess.execute(lean,{mode:'check'}).status,'checked');
  const changed=lean.replace('sum(xs)','sum([sum([x*y for y in xs]) for x in xs])');
  assert.equal(sess.execute(changed,{mode:'check'}).error.code,'COMPLEXITY');
  assert.equal(sess.execute(lean,{mode:'check'}).status,'checked');
});
test('CLI rejects insufficient budget before guest run and exposes machine-readable receipts',()=>{
  const cli=path.resolve(__dirname,'../iron.js');
  const pass=cp.spawnSync(process.execPath,[cli,'check','-','--full','--json'],{input:'@max_time(50000) @complexity(O(n)) '+map,encoding:'utf8'});
  assert.equal(pass.status,0,pass.stderr);assert.equal(JSON.parse(pass.stdout).guarantees[0].work.workBound,24579);
  const fail=cp.spawnSync(process.execPath,[cli,'run','-','--json'],{input:'@max_time(5) '+map+' emit plus([1,2,3])',encoding:'utf8'});
  assert.notEqual(fail.status,0);const r=JSON.parse(fail.stdout);assert.equal(r.error.code,'TIME');assert.deepEqual(r.output,[]);
});
test('sampled interpreter guest body steps never exceed the symbolic abstract-work upper bound',()=>{
  // Both runs charge the same input validation. Replacing the literal emit
  // with a function call and its single variable argument adds one tick,
  // leaving the tested function-body evaluator ticks as the difference.
  for(const [name,definition,policy,max] of [['plus',map,'O(n)',64],['cross',quadratic,'O(n^2)',24]]){
    for(let n=0;n<=max;n++){
      const inputs={xs:Array.from({length:n},(_,i)=>i)};
      const run=I.execute('@complexity('+policy+') '+definition+'\ninput xs:[Int] emit '+name+'(xs)',{inputs});
      const baseline=I.execute('input xs:[Int] emit 0',{inputs});
      assert.equal(run.status,'ok');assert.equal(baseline.status,'ok');
      const actual=BigInt(run.steps-baseline.steps-1);
      const bound=run.guarantees[0].work.coefficients.reduceRight((s,c)=>s*BigInt(n)+BigInt(c),0n);
      assert.ok(actual>=0n&&actual<=bound,name+' n='+n+' actual='+actual+' bound='+bound);
    }
  }
});
