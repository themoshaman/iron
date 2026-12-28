'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),VM=require('node:vm'),C=require('node:crypto');
const I=require('../src/iron'),L=require('../src/lexer-pass'),G=require('../src/parser-pass');
function host(){
 const ctx=VM.createContext({});
 for(const f of ['complexity','checks','iron'])VM.runInContext(F.readFileSync(P.join(__dirname,'../src',f+'.js'),'utf8'),ctx);
 return ctx.Iron;
}
const H=host(),json=x=>JSON.parse(JSON.stringify(x));
const lexer=L.source().text,grammar=G.source().text;
function tokens(s){const r=I.execute(lexer,{inputs:L.input(s)});A.equal(r.status,'ok',JSON.stringify(r.error));const t=L.decode(s,r.output[0]);A.equal(t.error,null);return t.tokens;}
function standalone(s){const t=tokens(s);A.equal(G.eligibility(t),null,s);const r=I.execute(grammar,{inputs:G.input(t)});A.equal(r.status,'ok',JSON.stringify({s,error:r.error}));return G.decode(t,r.output[0]);}
function receipt(r){A.equal(r.parserPass?.engine,'IRON',JSON.stringify(r));A.equal(r.parserPass.committed,true);A.equal(r.parserPass.validatedAgainst,'host-parser');A.equal(r.parserPass.sourceSha256,G.source().sha256);A.ok(r.parserPass.declarations>=1);}
const cases=[
 ['emit 1+2*3-4/2%2'],
 ['emit ((1+2)*3)'],
 ['emit not false and true or false'],
 ['emit -(-2)+3'],
 ['emit "🎵" + "𝄞" # comment\r\n emit 1'],
 ['let xy:[Int]=[1,2,] ; emit at(xy,0)'],
 ['input x:Int[-2..5]=2 emit x'],
 ['input x:Int emit x',{x:7}],
 ['let a:[[Int]]=[[1],[2,3]] emit a'],
 ['let a:[Int]=[] emit a'],
 ['let a=[1,2] let b=move a emit b'],
 ['let a=[1,2] let b=edit a as z{set z[0]=3;set z[1]=4;} emit b'],
 ['emit [x+1 for x in [1,2] if x>1]'],
 ['emit [x*2 for x in [1,2]]'],
 ['emit if true {let x=1; x+2}else{0}'],
 ['fn f(a:Int,)->Int{a;} ; emit f(2,)'],
 ['pub fn f()->Bool needs {} {not false} emit f()'],
 ['pub fn t(x:Int[-2..5])->Int[-3..6] needs {} {x+1} emit t(2)'],
 ['kernel score(x:Int[0..4])->Int{x+1}'],
 ['use Clock.now as n emit n()'],
 ['use Clock.now pub fn f()->Int needs {Clock,}{now()} emit f()'],
 ['gate g(x:Int){need x>0 else "bad";need x<3 else "big"} emit allowed(g(2))'],
 ['verify "all" for x in [1,2], y in [3,4] {x<y}'],
 ['fn f(x:[Int])->[Int] ensure output.len==x.len {x}'],
 ['fn f()->Int ensure output>=-1;ensure output<=2; {1} emit f()'],
 ['kernel score(x:Int[0..4])->Int ensure output>=x{x+1}'],
 ['mode script gate g(){need true else "bad"} guard g() emit 2']
];
test('standalone guest consumes actual IRON token stream and reproduces exact incumbent AST shape and spans',()=>{
 for(const [s] of cases){
  const r=standalone(s);A.equal(r.accepted,true,s);A.equal(JSON.stringify(r.program),JSON.stringify(H.parse(s)),s);
 }
});
test('actual Node compilation commits independently decoded guest declarations and expression trees',()=>{
 for(const [s,inputs] of cases){
  const a=I.execute(s,{inputs:inputs||{},handlers:I.simulation()}),b=H.execute(s,{inputs:inputs||{},handlers:H.simulation()});
  A.equal(a.status,'ok',JSON.stringify({s,error:a.error}));receipt(a);A.deepEqual(a.output,json(b.output),s);
  const c=I.compile(s),d=H.compile(s);receipt(c);A.deepEqual(json(c.program),json(d.program),s);
 }
});
test('Pratt precedence, associativity, deeply nested calls, lists and blocks match independent host parser',()=>{
 const exprs=[
  '1+2*3-4/2%2','1<2==true and false or true','not false or true and false','1 in [1,2] == true',
  '-(1+2)*-3','at([[1,2],[3,4]],1)','[if true {1}else{2},3]','if not false {if true {1}else{2}}else{3}',
  '[x+1 for x in [1,2] if x>1]','[at([x],0) for x in [2]]','f(g(1),h(2,3),)',
  'a-b-c','a/b/c','a and b or c and d','input','[[]]','1==2!=false','not not true'
 ];
 for(const e of exprs){const s='emit '+e,r=standalone(s);A.equal(r.accepted,true,e);A.equal(JSON.stringify(r.program),JSON.stringify(H.parse(s)),e);}
});
test('seeded diverse grammar streams compare exact AST and actual execution, with bounded coverage receipts',()=>{
 let seed=0x7814cc05;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 function atom(){return String(rand(13)+1)}
 function arith(depth){if(depth===0)return atom();switch(rand(5)){case 0:return '-('+arith(depth-1)+')';case 1:return '('+arith(depth-1)+')';case 2:return arith(depth-1)+'+'+arith(depth-1);case 3:return arith(depth-1)+'*'+arith(depth-1);default:return 'if true {'+arith(depth-1)+'}else{'+arith(depth-1)+'}';}}
 let actual=0;
 for(let i=0;i<240;i++){
  let e=arith(1+rand(2));const n=rand(4);
  const s=n===0?'emit '+e:n===1?'let x='+e+' emit x':n===2?'fn f()->Int{'+e+'} emit f()':'emit [ '+e+', '+atom()+']';
  const t=tokens(s);if(G.eligibility(t))continue;
  const r=standalone(s);A.equal(r.accepted,true,s);A.equal(JSON.stringify(r.program),JSON.stringify(H.parse(s)),s);
  const a=I.execute(s),b=H.execute(s);A.equal(a.status,'ok',JSON.stringify({s,error:a.error}));receipt(a);A.deepEqual(a.output,json(b.output),s);actual++;
 }
 A.equal(actual,240,'seeded actual commits '+actual);
});
test('malformed syntax rejects inside standalone guest; ordinary host diagnostics unchanged',()=>{
 const bad=['','emit','emit 1+','emit (1','emit [1,','emit f(1,,2)','emit if true{1}','let x=','let :Int=1','let x:Int=','input x:','fn f(->Int{1}','fn f(x:Int)->Int{','fn f()->Int needs {Clock {1}','gate g(){need true "x"}','verify "x" for x [1]{true}','emit [x for x [1]]','let x=edit a as z{set q[0]=1}','fn f()->Int ensure output {1}','fn f(x:Int[0..])->Int{x}'];
 for(const s of bad){const r=standalone(s);A.equal(r.accepted,false,s);A.throws(()=>H.parse(s));const a=I.execute(s),b=H.execute(s);A.equal(a.status,'error');A.deepEqual(a.error,json(b.error),s);A.deepEqual(a.output,[]);}
 // Literal validity and semantic checking intentionally remain host boundaries.
 for(const s of ['emit "bad\\q"','emit 9007199254740992','fn f(x:Int[2..1])->Int{x}','emit false+1','emit []']){
  const a=I.execute(s),b=H.execute(s);A.equal(a.status,'error');A.deepEqual(a.error,json(b.error),s);
 }
});
test('exact token envelope, deepest supported forms, actual annotations and truthful lexer fallback and warm/cold parity',()=>{
 for(const s of ['emit '+Array(23).fill('1').join('+')+';','emit '+'-'.repeat(45)+'1','emit '+'not '.repeat(45)+'false','emit '+'('.repeat(22)+'1'+')'.repeat(22),'emit ['+Array(22).fill('1').join(',')+']']){
  const a=I.execute(s),b=H.execute(s);A.equal(a.status,'ok',JSON.stringify(a));receipt(a);A.deepEqual(a.output,json(b.output));
 }
 const wide=I.execute('emit '+Array(24).fill('1').join('+'));receipt(wide);A.equal(wide.parserPass.streamed,true);A.deepEqual(wide.output,[24]);
 const long=I.execute('emit 1'+' '.repeat(187));receipt(long);
 const budget=I.execute('@max_time(100) fn f()->Int{1} emit f()');A.equal(budget.status,'ok',JSON.stringify(budget));receipt(budget);
 const a=I.execute('emit 1+2'),b=I.session().execute('emit 1+2');receipt(a);receipt(b);A.deepEqual(a.parserPass,b.parserPass);
 A.equal(H.execute('emit 1').parserPass.reason,'browser-host-fallback');
});
test('malformed structural result and plausible wrong AST cannot execute or reach effects',()=>{
 const t=tokens('emit 1');
 for(const r of [[],[[2]],[[1],[1,1]],[[2],[4,1],[13,0],[30,0,2]],[[2],[1,1],[13,0],[30,1,2]],[[2],[1,1],[13,0],[30,0,1]],[[2],[99,0],[30,0,2]],[[2],[1,2],[13,0],[30,0,2]]])A.throws(()=>G.decode(t,r),/Malformed/);
 const real=G.source,wrong=real().text.replace('if t in ["+","-"] {5}','if t in ["+","-"] {6}');A.notEqual(wrong,real().text);
 G.source=()=>({text:wrong,sha256:C.createHash('sha256').update(wrong).digest('hex')});
 try{let calls=0;const r=I.execute('use Clock.now emit now()+2*3',{handlers:{'Clock.now':()=>++calls}});A.equal(r.error.code,'PARSE_PASS');A.match(r.error.message,/disagrees/);A.equal(calls,0);A.deepEqual(r.output,[]);}
 finally{G.source=real;}
 const r=I.execute('emit 1+2*3');receipt(r);A.deepEqual(r.output,[7]);
});
test('raw source identity, token input shape and cache revalidation remain deterministic',()=>{
 A.equal(G.source().sha256,C.createHash('sha256').update(F.readFileSync(P.join(__dirname,'../std/parser-pass.iron'))).digest('hex'));
 const a=I.execute('emit 3*4+2'),b=I.execute('emit 3*4+2');receipt(a);A.deepEqual(a.parserPass,b.parserPass);
 // Same token text but distinct original spans must yield distinct valid AST coordinates.
 const x='emit 1+2',y='# 🎵\r\n emit   1+2';for(const s of [x,y])A.equal(JSON.stringify(standalone(s).program),JSON.stringify(H.parse(s)));
 for(const inputs of [{values:['emit','<end>'],kinds:[4]},{values:['<end>'],kinds:[1]},{values:['emit','<end>'],kinds:[0,0]}]){
  const r=I.execute(grammar,{inputs});A.notEqual(r.status,'ok');A.deepEqual(r.output,[]);
 }
});

test('all supported @ budget forms independently produce exact ordered AST metadata and spans',()=>{
 const cases=[
 ['@max_alloc(000) @no_blocking_io @complexity(O(1)) @max_time(000100) fn f()->Int{1} emit f()',{max_alloc:0,no_blocking_io:true,complexity:'1',max_time:100}],
 ['@complexity(O(n)) fn f(x:Int)->Int{x+1} emit f(2)',{complexity:'n'}],
 ['@complexity(O(n log n)) fn f(x:Int)->Int{x+1} emit f(2)',{complexity:'n log n'}],
 ['@complexity(O(n^01)) fn f(x:Int)->Int{x+1} emit f(2)',{complexity:'n'}],
 ['@complexity(O(n^016)) fn f(x:Int)->Int{x+1} emit f(2)',{complexity:'n^16'}],
 ['@complexity(O(n*n*n)) fn f(x:Int)->Int{x+1} emit f(2)',{complexity:'n^3'}],
 ['@max_time(100) pub fn f()->Int needs {} {1} emit f()',{max_time:100}],
 ['@max_time(100) pub kernel k(x:Int[0..4])->Int needs {} {x+1}',{max_time:100}],
 ['@max_time(100) fn f(x:Int[0..3])->Int ensure output>=x {x+1} emit f(2)',{max_time:100}],
 ["# 🎵\r\n@no_blocking_io\n@max_time(100)\nfn f()->Int{1}; emit f()",{no_blocking_io:true,max_time:100}]
 ];
 for(const [s,budgets] of cases){
  const r=standalone(s);A.equal(r.accepted,true,s);A.equal(JSON.stringify(r.program),JSON.stringify(H.parse(s)),s);
  const d=r.program.find(x=>x.budgets);A.deepEqual(d.budgets,budgets);A.deepEqual(Object.keys(d.budgets),Object.keys(budgets));A.equal(s[d.span[0]],'@');
  const a=I.execute(s),b=H.execute(s);A.equal(a.status,'ok',JSON.stringify(a.error));receipt(a);A.deepEqual(a.output,json(b.output));A.deepEqual(json(I.compile(s).program),json(H.compile(s).program));
 }
 const many='@complexity(O('+Array(16).fill('n').join('*')+')) fn f()->Int{1} emit f()';
 const a=I.execute(many);A.equal(a.status,'ok',JSON.stringify(a.error));receipt(a);A.deepEqual(I.compile(many).program[0].budgets,{complexity:'n^16'});
});
test('malformed budget grammar and invalid statically checked annotations preserve exact incumbent diagnostics',()=>{
 const suffix=' fn f()->Int{1}',cases=[
 '@unknown'+suffix,'@max_time(1) @max_time(2)'+suffix,'@max_time(-1)'+suffix,'@max_alloc()'+suffix,
 '@max_time(9007199254740992)'+suffix,'@complexity(O(01))'+suffix,'@complexity(O(n^0))'+suffix,'@complexity(O(n^17))'+suffix,
 '@complexity(O(n log x))'+suffix,'@complexity(O(n*n*m))'+suffix,'@complexity(O('+Array(17).fill('n').join('*')+'))'+suffix,
 '@no_blocking_io()'+suffix,'@max_time(100) gate g(){need true else "bad"}','pub kernel k(x:Int[0..4])->Int{x}',
 '@max_alloc(0) fn f()->[Int]{[1]}','@max_time(0) fn f()->Int{1}','@complexity(O(1)) fn f(xs:[Int])->[Int]{[x+1 for x in xs]}'
 ];
 for(const s of cases){
  const a=I.execute(s),b=H.execute(s);A.equal(a.status,'error',s);A.deepEqual(a.error,json(b.error),s);A.deepEqual(a.output,[]);
 }
 for(const s of cases.slice(0,10)){
  const t=tokens(s);if(t.length>48)continue;const r=I.execute(grammar,{inputs:G.input(t)});A.equal(r.status,'ok',s);
  let rejected=false;try{rejected=!G.decode(t,r.output[0]).accepted}catch{rejected=true;}A.equal(rejected,true,s);
 }
});
test('valid-looking wrong normalized budget metadata is withheld before host effects',()=>{
 const original=G.source,wrong=original().text.replace('[j+2,5,j+1]','[j+2,6,2]');A.notEqual(wrong,original().text);
 G.source=()=>({text:wrong,sha256:C.createHash('sha256').update(wrong).digest('hex')});
 const s='use Clock.now @complexity(O(n^3)) fn f()->Int{1} emit now()';
 try{let effects=0;const r=I.execute(s,{handlers:{'Clock.now':()=>++effects}});A.equal(r.error.code,'PARSE_PASS');A.equal(effects,0);A.deepEqual(r.output,[]);}finally{G.source=original;}
 const r=I.execute(s,{handlers:{'Clock.now':()=>7}});A.equal(r.status,'ok');receipt(r);A.deepEqual(r.output,[7]);
});
