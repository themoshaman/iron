'use strict';
// Held-out acceptance adapted to actual IRON grammar and documented scope.
// Ordinary compiler remains an independent oracle, not a claim of full bootstrap.
const test=require('node:test'),A=require('node:assert/strict'),I=require('../src/iron'),B=require('../src/portable-ir');
function pass(s,output,inputs={}){
 const r=B.run(B.compile(s),inputs);A.equal(r.status,'ok',JSON.stringify(r.error));A.deepEqual(r.output,output);
 const h=I.execute(s,{inputs});A.equal(h.status,'ok');A.deepEqual(h.output,output);return r;
}
function reject(s,code,match){
 const h=I.execute(s);A.equal(h.status,'error');A.equal(h.error.code,code);A.deepEqual(h.output,[]);A.throws(()=>B.compile(s),match);
}
function trap(s,inputs,code){const r=B.run(B.compile(s),inputs);A.equal(r.status,'withheld');A.equal(r.error.code,code);A.equal(r.portableErrorCode,code);A.equal(r.errorParity,'code-matched');A.deepEqual(r.output,[]);}
test('held-out empty list expected type flows through annotations, returns, arguments, both branches and nesting',()=>{
 for(const [s,out] of [
 ['let xs:[Int]=[] emit len(xs)',[0]],
 ['fn mk()->[Int]{[]} emit len(mk())',[0]],
 ['fn count(xs:[Int])->Int{len(xs)} emit count([])',[0]],
 ['fn choose(c:Bool)->[Int]{if c {[]}else{[1,2]}} emit len(choose(true)) emit len(choose(false))',[0,2]],
 ['fn choose(c:Bool)->[Int]{if c {[1,2]}else{[]}} emit len(choose(true)) emit len(choose(false))',[2,0]],
 ['let xss:[[Int]]=[[]] emit len(xss) emit len(at(xss,0))',[1,0]]
 ])pass(s,out);
 reject('let xs=[] emit len(xs)','TYPE',/empty list a type/);
 reject('let xss=[[]] emit len(xss)','TYPE',/empty list a type/);
 reject('fn bad()->[Bool]{let xs:[Int]=[] xs}','TYPE',/Expected \[Bool\], found \[Int\]/);
});
test('sequential value edits preserve originals and ownership transfers reject stale same-scope names',()=>{
 pass('let a=[10] let b=edit a as z{set z[0]=at(a,0)+5} let c=edit b as z{set z[0]=at(b,0)+5} emit a emit b emit c',[[10],[15],[20]]);
 pass('fn move_len(xs:[Int])->Int{let y=move xs len(y)} emit move_len([1,2,3])',[3]);
 reject('fn bad(xs:[Int])->Int{let y=move xs len(xs)}','NAME',/moved into y/);
 trap('let a=[1,2] emit a emit edit a as z{set z[0]=3;set z[2]=4}',{},'INDEX');
});
test('gate/guard evaluation denies buffered output before a guarded fault and admits valid control',()=>{
 const pre='gate idx(xs:[Int],i:Int,d:Int){need i>=0 and i<len(xs) else "index";need d!=0 else "zero"}';
 const bad=B.run(B.compile(pre+' guard idx([10],1,0) emit 1/0'));
 A.equal(bad.status,'withheld');A.equal(bad.referenceStatus,'withheld');A.deepEqual(bad.output,[]);A.deepEqual(bad.gates[0].reasons,['index','zero']);
 const good=pass(pre+' guard idx([10],0,2) emit 10/2',[5]);A.equal(good.gates[0].allowed,true);
});
test('finite verification last witness, checked maximum Int and explicit empty-domain behavior',()=>{
 const r=B.run(B.compile('verify "end" for i in range(0,4){i<3} emit 1'));
 A.equal(r.status,'withheld');A.equal(r.referenceStatus,'failed');A.deepEqual(r.output,[]);A.deepEqual(r.checks,[{name:'end',line:1,passed:false,cases:4,total:4,witness:{i:3}}]);
 const positive=pass('verify "bounded" for v in [0,1,9007199254740991]{v>=0} emit 1',[1]);A.equal(positive.checks[0].cases,3);
 trap('verify "empty" for i in range(0,0){true} emit 1',{},'EMPTY');
});
test('runtime nonconstant safe integer, multiplication, signed division and contract boundary controls',()=>{
 const mul='input a:Int input b:Int emit a*b',add='input a:Int input b:Int emit a+b';
 trap(mul,{a:4294967296,b:4294967296},'RANGE');trap(mul,{a:67108864,b:134217728},'RANGE');
 trap(add,{a:4503599627370496,b:4503599627370496},'RANGE');trap(add,{a:-9007199254740991,b:-1},'RANGE');
 pass(mul,[-9007199254740991],{a:9007199254740991,b:-1});
 pass('input a:Int input b:Int emit a/b emit a%b',[-2,-1],{a:-7,b:3});
 trap('input a:Int input b:Int emit a/b',{a:1,b:0},'ZERO');
 const f='input n:Int fn cap(x:Int[0..4])->Int ensure output>=0 {x+1} emit cap(n)';
 pass(f,[5],{n:4});trap(f,{n:5},'REFINEMENT');
});
