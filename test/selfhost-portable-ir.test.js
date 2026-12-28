'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:crypto'),S=require('node:child_process');
const I=require('../src/iron'),B=require('../src/portable-ir'),L=require('../src/lexer-pass'),G=require('../src/parser-pass'),root=P.resolve(__dirname,'..');
const sha=v=>C.createHash('sha256').update(v).digest('hex'),clone=x=>JSON.parse(JSON.stringify(x)),read=f=>F.readFileSync(P.join(root,f),'utf8');
function actual(source,inputs={},output){
 const a=B.compile(source),r=B.run(a,inputs);A.equal(a.format,'IRON-PORTABLE-IR/1');A.equal(a.lowering.engine,'IRON');A.equal(r.status,'ok',JSON.stringify(r));A.equal(r.engine,'IRON-lowered-portable-IR');
 A.deepEqual(r.output,I.execute(source,{inputs}).output);if(output!==undefined)A.deepEqual(r.output,output);return {a,r};
}
test('actual pure stack code covers general calls, text, lists, local scope, move, maps and short circuit',()=>{
 for(const [s,inputs,out] of [
 ['emit 1+2*3',{},[7]],['fn f(n:Int)->Int{if n==0{0}else{n+f(n-1)}} emit f(8)',{},[36]],
 ['fn twice(x:Int)->Int{x*2} fn next(x:Int)->Int{twice(x)+1} emit [next(3),next(4)]',{},[[7,9]]],
 ['input x:Int[-2..5]=2 emit if x>0{let y=x+1;y}else{0}',{x:4},[5]],
 ['let a=[1,2,3] let b=move a emit [n*2 for n in b if n>1]',{},[[4,6]]],
 ['emit [[j+i for j in [1,2]] for i in [3,4]]',{},[[[4,5],[5,6]]]],
 ['let xs=["a","b"] emit join(xs,"-") emit width("🎵") emit starts("ab","a")',{},['a-b',2,true]],
 ['emit false and 1/0>0 emit true or 1/0>0',{},[false,true]],
 ['input a:[Int] emit sum(unique(a)) emit at(a,0)',{a:[2,2,3]},[5,2]],
 ['let x=3 emit x let y=move x emit y verify "yes"{true}',{},[3,3]],
 ['fn f(a:Int[-3..3])->Int[-6..6]{a*2} emit f(-2)',{},[-4]],
 ['emit [not false,true and false,1 in [1,2]]',{},[[true,false,true]]],
 ['emit trimEnd("a ") emit number("42") emit str(abs(-3))',{},['a',42,'3']]
 ])actual(s,inputs,out);
});
test('seeded independent arithmetic oracle agrees with actual generated portable VM results',()=>{
 let seed=0x5a0c33ed;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 function expr(depth){if(!depth){const n=rand(12)-5;return {s:'('+n+')',v:BigInt(n)};}const a=expr(depth-1),b=expr(depth-1),op=['+','-','*'][rand(3)];return {s:'('+a.s+op+b.s+')',v:op==='+'?a.v+b.v:op==='-'?a.v-b.v:a.v*b.v};}
 for(let j=0;j<100;j++){const e=expr(1+rand(3));actual('emit '+e.s,{},[Number(e.v)]);}
});
test('actual compiler effect, lexer, parser, type and WASM writers lower into executable portable code',()=>{
 const eff=B.compile(read('std/effects.iron')),inputs={nodes:3,capabilities:2,calls:[false,true,false,false,false,true,false,false,false],direct:[false,false,true,false,false,true]};
 const er=B.run(eff,inputs);A.equal(er.status,'ok');A.deepEqual(er.output,[[true,true,true,true,false,true]]);
 const text='fn f(x:Int)->Int{x+1} emit f(2)',lex=B.compile(read('std/lexer-pass.iron')),lr=B.run(lex,L.input(text));A.equal(lr.status,'ok');
 const tok=L.decode(text,lr.output[0]);A.equal(tok.error,null);
 const parser=B.compile(read('std/parser-pass.iron')),pr=B.run(parser,G.input(tok.tokens));A.equal(pr.status,'ok');A.ok(parser.lowering.instructions>3000);
 A.deepEqual(G.decode(tok.tokens,pr.output[0]).program,I.parse(text));
 const type=B.compile(read('std/type-pass.iron')),tr=B.run(type,{operators:['leaf','leaf','+'],arities:[0,0,2],leaves:[1,1,0],signatures:[[],[],[]]});A.equal(tr.status,'ok');A.deepEqual(tr.output,[[1,1,1]]);
 const wasm=B.compile(read('std/selfhost-wasm.iron')),wr=B.run(wasm,{symbol:[105,114,111,110,95,102],low:0,high:4,operations:[0,1,2],operands:[0,1,0]});
 A.equal(wr.status,'ok');const bytes=Buffer.from(wr.output[0]);A.equal(WebAssembly.validate(bytes),true);A.equal(new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports.iron_f(2),3);
 for(const f of ['std/resolver.iron','std/ownership-pass.iron'])A.equal(B.compile(read(f)).lowering.engine,'IRON');
});
test('lowering pass compiles itself and its precompiled code reproduces exact stage1/2/3',t=>{
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-portable-fixed-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));const out=P.join(d,'fixed');
 const r=B.bootstrap(out);A.equal(r.status,'verified-portable-lowering-pass-fixed-point');A.equal(r.fullCompilerSelfHosted,false);
 A.equal(r.exactByteEquality,true);A.equal(new Set(r.stages.map(x=>x.sha256)).size,1);
 for(const s of r.stages){const bytes=F.readFileSync(P.join(out,'stage'+s.stage+'.json'));A.equal(sha(bytes),s.sha256);A.equal(bytes.length,s.bytes);}
 A.throws(()=>B.bootstrap(out),/EEXIST/);
});
test('fixed actual source reaches precompiled guest lex/parse/type/effect/lowering/VM without ordinary compiler calls inside stage',()=>{
 const r=B.pipeline();A.equal(r.status,'verified-precompiled-portable-pipeline');A.equal(r.ordinaryCompilerCallsInsideStage,0);A.equal(r.fullCompilerSelfHosted,false);
 A.deepEqual(r.output,[[7,9]]);A.equal(r.lexTokens,44);A.deepEqual(r.calls,[false,false,true,false]);A.deepEqual(r.effectRows,[false,false]);
 A.deepEqual(r.typeRows.map(x=>x.at(-1)),[1,1,9]);A.equal(Object.keys(r.preparedArtifacts).length,5);
});
test('malformed or modified artifacts, unsupported declarations and failed source cannot release output',()=>{
 const a=B.compile('emit 1+2');
 for(const update of [x=>{x.statements[0].code[0][1]=1;},x=>{x.source+=' ';},x=>{x.compilerSha256='0'.repeat(64);},x=>{x.lowerSourceSha256='0'.repeat(64);},x=>{x.names.push('extra');}]){
  const candidate=clone(a);update(candidate);A.throws(()=>B.run(candidate),/exact independently checked rebuild/);
 }
 for(const s of ['use Clock.now emit now()','use Clock.now emit 1','input a:Py emit a','input a:Decision emit a'])A.throws(()=>B.compile(s),/Unsupported|pure source|Inputs cannot supply/);
 for(const [s,inputs] of [['emit 1 emit 1/0',{}],['verify "bad"{false} emit 1',{}],['input a:Int[-1..1] emit a',{a:3}]]){
  const r=B.run(B.compile(s),inputs);A.equal(r.status,'withheld');A.deepEqual(r.output,[]);
 }
});
test('malformed guest input and a valid-looking wrong branch displacement are withheld by independent AST oracle',()=>{
 const g=B.source(),bad=g.text.replace('yes.length','no.length'); // source uses len(...) not JS property.
 const changed=g.text.replace('len(yes)+1','len(yes)+2');A.notEqual(changed,g.text);A.equal(bad,g.text);
 const ast=I.parse('emit if true{1}else{2}')[0].expr;
 A.throws(()=>B.lower(ast,B.pools(),{text:changed,sha256:sha(changed)}),/disagrees/);
 for(const nodes of [[[99]],[[3,99,0]],[[1,-1]],[[4,99,0,0]],[[10,0,0,-2,0]]]){
  const r=I.execute(g.text,{inputs:{nodes,fragments:[]}});A.notEqual(r.status,'ok');A.deepEqual(r.output,[]);
 }
});
test('real CLI builds, refuses overwrite, uses exact JSON input and rejects tampering',t=>{
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-portable-cli-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));const src=P.join(d,'p.iron'),artifact=P.join(d,'p.json'),input=P.join(d,'i.json');
 F.writeFileSync(src,'input x:Int emit [x+1,x*2]');F.writeFileSync(input,'{"x":3}');
 const run=(...args)=>S.spawnSync(process.execPath,[P.join(root,'iron.js'),'portable-ir',...args],{encoding:'utf8'});
 let r=run('build',src,'-o',artifact);A.equal(r.status,0,r.stderr);const build=JSON.parse(r.stdout);A.equal(build.sha256,sha(F.readFileSync(artifact)));
 r=run('run',artifact,'--input',input);A.equal(r.status,0,r.stderr);A.deepEqual(JSON.parse(r.stdout).output,[[4,6]]);
 r=run('build',src,'-o',artifact);A.notEqual(r.status,0);A.equal(sha(F.readFileSync(artifact)),build.sha256);
 F.writeFileSync(input,'{"x":3,"x":4}');r=run('run',artifact,'--input',input);A.notEqual(r.status,0);A.doesNotMatch(r.stdout,/"output":\s*\[/);
 const a=JSON.parse(F.readFileSync(artifact));a.statements[1].code[0][1]=99;F.writeFileSync(artifact,JSON.stringify(a));r=run('run',artifact);A.notEqual(r.status,0);
});
test('preloaded compiler and later guest source drift cannot issue stale portable artifacts',t=>{
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-portable-provenance-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));
 for(const f of ['src','std','verification','evidence/temper/bootstrap-fixed-point','package.json']){const q=P.join(d,f);F.mkdirSync(P.dirname(q),{recursive:true});F.cpSync(P.join(root,f),q,{recursive:true});}
 const cp=P.join(d,'src/iron.js');require(cp);F.appendFileSync(cp,'\n// synthetic compiler changed before portable import\n');
 const stale=require(P.join(d,'src/portable-ir'));A.throws(()=>stale.compile('emit 1'),/changed before import/);
 const freshDir=F.mkdtempSync(P.join(O.tmpdir(),'iron-portable-guest-provenance-'));t.after(()=>F.rmSync(freshDir,{recursive:true,force:true}));
 for(const f of ['src','std','verification','evidence/temper/bootstrap-fixed-point','package.json']){const q=P.join(freshDir,f);F.mkdirSync(P.dirname(q),{recursive:true});F.cpSync(P.join(root,f),q,{recursive:true});}
 const fresh=require(P.join(freshDir,'src/portable-ir')),valid=fresh.compile('emit 1');F.appendFileSync(P.join(freshDir,'std/portable-ir.iron'),'\n# changed guest\n');
 A.throws(()=>fresh.run(valid),/changed; restart/);
});

test('fixed source cohort independently reparses and rebuilds all six portable components and six raw/scalar companions across three exact stages',t=>{
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-portable-cohort-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));const dest=P.join(d,'cohort');
 const r=B.cohort(dest);A.equal(r.status,'verified-fixed-source-six-component-portable-cohort');A.equal(r.fullCompilerSelfHosted,false);A.equal(r.exactByteEquality,true);
 A.deepEqual(r.profile,{data:3000000,depth:100,steps:2000000});A.deepEqual(r.normalResourceLimits,{data:1000000,depth:100,steps:2000000});
 A.equal(r.stages.length,3);A.equal(Object.keys(r.stages[0].components).length,6);
 for(const s of r.stages){
  A.deepEqual(s.components,r.stages[0].components);
  for(const [n,c] of Object.entries(s.components)){const bytes=F.readFileSync(P.join(dest,'stage'+s.stage,n+'.json'));A.equal(bytes.length,c.bytes);A.equal(sha(bytes),c.sha256);}
  if(s.stage>1){
   A.equal(s.ordinaryCompilerCallsInsideStage,0);A.equal(Object.values(s.sourceReceipts).reduce((n,x)=>n+x.tokens,0),12961);A.equal(Object.values(s.sourceReceipts).reduce((n,x)=>n+x.declarations,0),119);
   const lower=s.sourceReceipts['portable-ir'],big=lower.windows.find(w=>w.name==='lower');A.equal(big.consumed,935);A.equal(big.dataCharged,2615830);A.ok(Object.values(s.sourceReceipts).every(x=>x.guestAstExact));
   A.equal(Math.max(...Object.values(s.sourceReceipts).flatMap(x=>x.windows.map(w=>w.maxDepth))),82);
  }
 }
 const raw=r.companionRawScalar;A.equal(raw.status,'verified-companion-raw-checked-scalar-binaries');A.equal(raw.exactByteEquality,true);A.equal(raw.hostParserOrCodegenInvoked,false);
 A.equal(Object.keys(raw.stages[0].components).length,6);A.ok(raw.stages[0].components['semantic-rules']);
 for(const s of raw.stages){A.deepEqual(s.components,raw.stages[0].components);for(const [n,c] of Object.entries(s.components)){
  const bytes=F.readFileSync(P.join(dest,'raw-scalar-stage'+s.stage,n+'.wasm'));A.equal(bytes.length,c.bytes);A.equal(sha(bytes),c.sha256);A.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(bytes)),[]);
 }}
 // The private profile cannot leak to ordinary portable execution.
 const source=read('std/portable-ir.iron'),tokens=L.decode(source,L.scanWasm(source).rows).tokens,big=r.stages[1].sourceReceipts['portable-ir'].windows.find(w=>w.name==='lower');
 const end=Math.min(tokens.length-1,big.cursor+1024),lastWindow=end===tokens.length-1,part=tokens.slice(big.cursor,end);part.push(lastWindow?tokens[end]:{...tokens[end],kind:'end',value:'<end>'});
 const artifact=JSON.parse(F.readFileSync(P.join(dest,'stage1','parser-bootstrap.json'),'utf8')),normal=B.run(artifact,{...G.input(part),stream:true,lastWindow});
 A.equal(normal.status,'withheld');A.equal(normal.error.code,'LIMIT');A.deepEqual(normal.output,[]);
 A.throws(()=>B.cohort(dest),/EEXIST/);
 const cli=S.spawnSync(process.execPath,[P.join(root,'iron.js'),'portable-ir','cohort','-o',P.join(d,'invalid'),'--data','9000000'],{encoding:'utf8'});A.notEqual(cli.status,0);A.equal(F.existsSync(P.join(d,'invalid')),false);
});

test('guest edit instructions copy original buffers, enforce ordered writes and leave immutable source values',()=>{
 for(const [source,expected] of [
 ['let a=[1,2] let b=edit a as z{set z[0]=at(a,1);set z[1]=at(a,0);} emit a emit b',[[1,2],[2,1]]],
 ['fn f(a:[Int])->[Int] ensure output.len==a.len {edit a as z{set z[0]=2}} emit f([1,3])',[[2,3]]],
 ['let a=["a","b"] let b=edit a as z{set z[1]="c";set z[1]="d"} emit a emit b',[["a","b"],["a","d"]]],
 ['let a=[true,false] emit if true {let b=edit a as z{set z[1]=true} b}else{a}',[[true,true]]]
 ]){const {a}=actual(source,{},expected);const all=[...a.functions,...a.statements].flatMap(d=>d.code||[]);A.ok(all.some(x=>x[0]===16));A.ok(all.some(x=>x[0]===17));A.ok(all.some(x=>x[0]===22));}
 const g=B.source(),changed=g.text.replace('+[[17]]+','+[[23]]+');A.notEqual(changed,g.text);
 const ast=I.parse('let a=[1] emit edit a as z{set z[0]=2}')[1].expr;
 A.throws(()=>B.lower(ast,B.pools(),{text:changed,sha256:sha(changed)}),/disagrees/);
});
test('actual gate and Decision paths independently evaluate reason order, deferred guards and denial',()=>{
 const source='gate g(x:Int){need x>0 else "bad";need x<3 else " "} emit g(2) emit g(4) emit reasons(g(4)) emit allowed(g(1))';
 const {a,r}=actual(source);A.deepEqual(r.output,[{gate:'g',allowed:true,reasons:[]},{gate:'g',allowed:false,reasons:['Rule failed at line 1']},['Rule failed at line 1'],true]);
 A.ok(a.functions[0].code.some(row=>row[0]===18));A.ok(a.functions[0].code.some(row=>row[0]===19));
 actual('gate g(){need true else str(1/0)} emit allowed(g())',{},[true]);
 actual('gate g(x:Int){need x>0 else "bad"} fn f(d:Decision)->Bool{allowed(d)} emit f(g(1))',{},[true]);
 const both='gate g(x:Int){need x>0 else "bad";need x<0 else "large"} emit 7 guard g(-1) guard g(1)';
 const denied=B.run(B.compile(both));A.equal(denied.status,'withheld');A.equal(denied.referenceStatus,'withheld');A.equal(denied.validatedAgainst,'ordinary-interpreter');A.deepEqual(denied.gates,I.execute(both).gates);A.deepEqual(denied.output,[]);
 const allowed='gate g(){need true else "bad"} emit 2 guard g()';A.deepEqual(actual(allowed,{},[2]).r.gates,I.execute(allowed).gates);
});
test('quantified guest verification emits explicit loop instructions and independently matches first witness and case cap',()=>{
 const valid='input n:Int=3 verify "pairs" for x in range(0,n), y in [3,4]{x<y} emit n';
 const {a,r}=actual(valid,{},[3]);A.ok(a.statements.find(d=>d.kind==='verify').code.some(row=>row[0]===24));
 A.deepEqual(r.checks,[{name:'pairs',line:1,passed:true,cases:6,total:6}]);
 const fail='verify "pairs" for x in [1,2], y in [2,3]{x<y} emit 5',bad=B.run(B.compile(fail));
 A.equal(bad.status,'withheld');A.equal(bad.referenceStatus,'failed');A.equal(bad.validatedAgainst,'ordinary-interpreter');
 A.deepEqual(bad.checks,I.execute(fail).checks);A.deepEqual(bad.checks[0].witness,{x:2,y:2});A.equal(bad.checks[0].cases,3);A.deepEqual(bad.output,[]);
 const simple=B.run(B.compile('verify "bad"{false} emit 1'));A.deepEqual(simple.checks,[{name:'bad',line:1,passed:false,cases:1,total:1,witness:{}}]);A.equal(simple.validatedAgainst,'ordinary-interpreter');
 const empty=B.run(B.compile('verify "empty" for x in range(0,0){true} emit 1'));A.equal(empty.error.code,'EMPTY');A.equal(empty.errorParity,'code-matched');A.deepEqual(empty.output,[]);
 const too=B.run(B.compile('verify "too" for x in range(0,101), y in range(0,100){true} emit 1'));A.equal(too.error.code,'LIMIT');A.equal(too.errorParity,'code-matched');A.deepEqual(too.output,[]);
});
test('proved contract metadata and runtime postconditions/bounds accompany checked portable artifacts',()=>{
 const {a}=actual('@max_time(100) fn f(x:Int[0..3])->Int[0..4] ensure output>=x {x+1} emit f(2)',{},[3]);
 A.deepEqual(a.functions[0].bounds,[0,4]);A.deepEqual(a.functions[0].budgets,{max_time:100});A.equal(a.functions[0].ensures[0].op,'>=');
 const bad=clone(a);bad.functions[0].ensures[0].op='==';A.throws(()=>B.run(bad),/exact independently checked rebuild/);
 A.throws(()=>B.compile('fn f(x:Int[0..3])->Int ensure output<x {x+1} emit f(2)'),/Counterexample/);
});
test('common dynamic VM refusals independently match incumbent codes without exposing partial output',()=>{
 for(const [source,inputs,code] of [
 ['emit 1 emit 1/0',{},'ZERO'],['input a:Int[-1..1] emit a',{a:3},'REFINEMENT'],
 ['input a:Int emit a',{},'INPUT'],['input a:Int emit a',{a:"bad"},'INPUT'],
 ['emit at([1],2)',{},'INDEX'],['let a=[1] emit edit a as z{set z[2]=3}',{},'INDEX'],
 ['emit number("x")',{},'NUMBER'],['emit 9007199254740991+1',{},'RANGE']
 ]){const r=B.run(B.compile(source),inputs);A.equal(r.status,'withheld');A.equal(r.error.code,code);A.equal(r.portableErrorCode,code);A.equal(r.errorParity,'code-matched');A.deepEqual(r.output,[]);}
});
