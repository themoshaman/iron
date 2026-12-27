'use strict';
// Seeded IRON programs and a separate immutable-list model. Only exercise our own compiler.
const assert=require('node:assert/strict'),Iron=require('../src/iron');
let seed=0x4e4f5641;
const stats={seed,values:0,rejections:0,editComparisons:0,unexpected:0};
const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return Math.floor((seed/4294967296)*n)};
const int=()=>random(201)-100;
const session=Iron.session();
function run(s){const r=Iron.execute(s);return [r.status,r.output,r.error]}
for(let t=0;t<5000;t++){
  const n=random(9)+1,orig=Array.from({length:n},int),expected=orig.slice(),edits=[];
  for(let i=0,m=1+random(6);i<m;i++){
    const dst=random(n),from=random(n),delta=int();
    edits.push('set b['+dst+'] = at(src, '+from+') + '+delta);
    expected[dst]=orig[from]+delta;
  }
  const src='let src = '+JSON.stringify(orig)+' let saved = src let copy = edit src as b { '+edits.join(' ')+' } let taken=move copy ';
  const valid=src+'emit src emit saved emit taken';
  const [state,out]=run(valid);
  assert.equal(state,'ok',valid);assert.deepEqual(out,[orig,orig,expected],valid);stats.values++;
  const bad=[
    ['emit copy','NAME'], ['emit b','NAME'],
    ['emit edit taken as x { set x['+n+']=2 }','INDEX'],
    ['emit edit taken as x { set x[-1]=3 }','INDEX'],
    ['emit edit taken as x { set x[0]=x }','NAME'],
    ['emit edit src as saved { set saved[0]=4 }','LOAN'],
    ['emit edit src as x { set saved[0]=4 }','LOAN'],
    ['emit edit src as x { set x[0]=false }','TYPE'],
    ['let other=move copy emit other','NAME'],
    ['emit [at(copy,0) for i in [0]]','NAME']
  ][t%10];
  const [s,o,e]=run(src+'emit saved '+bad[0]);
  assert.equal(s,'error',bad[0]);assert.deepEqual(o,[]);assert.equal(e.code,bad[1]);stats.rejections++;
}
const comparable=r=>JSON.stringify([r.status,r.output,r.error,r.gates,r.effects,r.checks]);
for(let j=0;j<5000;j++){
  const op=['+','-','*','/','%','<','?'][random(7)];
  const param=random(10),constant=random(10);
  const previous='fn f(x:Int)->Int {x + 1}\nfn g(n:Int)->Int { f(n) }\nemit g('+param+')';
  session.execute(previous);
  const modified=previous.replace('x + 1','x '+op+' '+constant);
  assert.equal(comparable(session.execute(modified)),comparable(Iron.execute(modified)),modified);
  stats.editComparisons++;
}
console.log(JSON.stringify(stats,null,2));
