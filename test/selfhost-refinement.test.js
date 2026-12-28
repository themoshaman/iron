'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),VM=require('node:vm'),C=require('node:crypto');
const I=require('../src/iron'),G=require('../src/refinement-pass');
const H=(()=>{const c=VM.createContext({});for(const f of ['complexity','checks','iron'])VM.runInContext(F.readFileSync(P.join(__dirname,'../src',f+'.js'),'utf8'),c);return c.Iron;})();
const clean=x=>JSON.parse(JSON.stringify(x));
const run=(ops,leaves)=>{const r=I.execute(G.source().text,{inputs:{ops,leaves}});A.equal(r.status,'ok',JSON.stringify(r.error));A.equal(r.checks[0].passed,true);return G.decode(r.output[0]);};
test('guest independently folds signed intervals with exact arithmetic and boundary states',()=>{
 const z=[0,0,0],b=67108863;
 for(const [ops,leaves,range] of [
 [[0,0,2],[[1,-5,2],[1,-3,4],z],[-8,6]],
 [[0,0,3],[[1,-5,2],[1,-3,4],z],[-9,5]],
 [[0,0,4],[[1,-5,2],[1,-3,4],z],[-20,15]],
 [[0,0,4,1],[[1,-5,2],[1,-3,4],z,z],[-15,20]],
 [[0,0,4],[[1,b,b],[1,b,b],z],[b*b,b*b]],
 [[0,1],[[1,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER],z],[-Number.MAX_SAFE_INTEGER,-Number.MAX_SAFE_INTEGER]]
 ])A.deepEqual(run(ops,leaves),{range});
 A.deepEqual(run([0,0,4],[[1,b+1,b+1],[1,1,1],z]),{fallback:'arithmetic-envelope'});
 A.deepEqual(run([0,0,4],[z,[1,1,1],z]),{range:null});
 A.throws(()=>G.decode([[1,2,1]]),/Malformed/);A.throws(()=>G.decode([[2,1,0]]),/Malformed/);
});
test('normal compiler uses guest intervals for actual strict and kernel contract checks',()=>{
 const src='mode strict fn f(x:Int[-3..4])->Int[-7..7]{x*2-1} emit f(2)';
 const r=I.execute(src);A.equal(r.status,'ok');A.deepEqual(r.output,[3]);A.equal(r.refinementPass.engine,'IRON');A.equal(r.refinementPass.committed,true);A.equal(r.refinementPass.queries,2);
 const c=I.compile('kernel f(x:Int[-3..4])->Int{x*2-1}');A.deepEqual(c.program.find(d=>d.kind==='kernel').outputRange,[-7,7]);A.equal(c.refinementPass.queries,1);
 for(const s of ['mode strict fn f(x:Int[-3..4])->Int[-6..7]{x*2-1}',
 'mode strict fn f(x:Int)->Int[0..9]{x+1}','kernel f(x:Int[2147483647..2147483647])->Int{x+1}',
 'mode strict fn f(x:Int[1..4])->Int{x} emit f(0)']){
  const a=I.execute(s),b=H.execute(s);A.equal(a.status,'error');A.deepEqual(a.error,clean(b.error));
 }
});
test('unsupported forms and conservative arithmetic envelope use truthful host fallback',()=>{
 const a=I.execute('mode strict fn f(x:Int[0..100000000])->Int[0..100000000]{x+0}');
 A.equal(a.status,'ok');A.equal(a.refinementPass.fallback['arithmetic-envelope'],1);A.equal(a.refinementPass.queries,0);A.equal(a.refinementPass.engine,'host');
 const s='mode strict fn f(x:Int[0..5])->Int{if true {x}else{0}}';
 A.equal(I.execute(s).status,'ok');A.equal(I.execute('emit 2+3').refinementPass.queries,0);
 A.equal(G.plan(I.parse('emit 1/2')[0].expr,new Map()).eligible,false);
 const tree=I.parse('emit '+Array(25).fill('1').join('+'))[0].expr;
 A.equal(G.plan(tree,new Map()).reason,'tape-limit');
});
test('seeded sign combinations match independent BigInt corners and actual strict compiler',()=>{
 let seed=197;const n=()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0;return seed%31-15;};
 for(let i=0;i<96;i++){
  const a=[n(),n()].sort((x,y)=>x-y),b=[n(),n()].sort((x,y)=>x-y);
  const op=['+','-','*'][i%3],v=a.flatMap(x=>b.map(y=>op==='+'?BigInt(x)+BigInt(y):op==='-'?BigInt(x)-BigInt(y):BigInt(x)*BigInt(y))).map(Number);
  const range=[Math.min(...v),Math.max(...v)];
  const s=`mode strict fn f(x:Int[${a.join('..')}],y:Int[${b.join('..')}])->Int[${range.join('..')}]{x${op}y} emit f(${a[0]},${b[1]})`;
  const r=I.execute(s);A.equal(r.status,'ok',JSON.stringify({s,error:r.error}));A.equal(r.refinementPass.engine,'IRON');A.deepEqual(r.output,clean(H.execute(s).output));
  if(range[0]<range[1]){
   const bad=s.replace(`Int[${range.join('..')}]{`,`Int[${range[0]+1}..${range[1]}]{`);
   A.deepEqual(I.execute(bad).error,clean(H.execute(bad).error));
  }
 }
});
test('planted erroneous arithmetic cannot proceed to runtime effect or promotion',()=>{
 const src=G.source(),f=G.source;const text=src.text.replace('al+bl,ah+bh','al+bl,ah+bh+1');A.notEqual(text,src.text);
 G.source=()=>({text,sha256:C.createHash('sha256').update(text).digest('hex')});
 try{
  let called=0;
  const r=I.execute('mode strict use Clock.now fn f(x:Int[0..4])->Int[1..5]{x+1} emit f(1) emit now()',{handlers:{'Clock.now':()=>++called}});
  A.equal(r.error.code,'REFINEMENT_PASS',JSON.stringify(r.error));A.equal(called,0);A.deepEqual(r.output,[]);
 }finally{G.source=f;}
});
