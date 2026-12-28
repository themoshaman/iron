'use strict';
const test=require('node:test'),A=require('node:assert/strict');
const S=require('../src/portable-semantic-cohort'),I=require('../src/iron'),B=require('../src/portable-ir');
// Capture the internally prepared test seam via module substitution only in
// this process. Production exports and CLI do not expose an unchecked VM.
let p;const semanticCheck=S.semanticCheck;
S.semanticCheck=(raw,prepared)=>{p=prepared;return semanticCheck(raw,prepared);};
try{A.equal(B.semanticCheck('emit 1').status,'checked');}finally{S.semanticCheck=semanticCheck;}
A.ok(p);A.equal(B.experimental,undefined);
test('ordinary compiler and interpreter entries are hard-withheld during candidate stage',()=>{
 A.throws(()=>p.api.withStage(()=>B.compile('emit 1')),/Ordinary compiler entry forbidden/);
 A.throws(()=>p.api.withStage(()=>B.lower({kind:'literal',value:1},B.pools(),B.source())),/Ordinary interpreter entry forbidden/);
});
test('actual guest-parsed pure source commits lexical and global IDs and independent types, then matches exact ordinary artifacts and outputs',()=>{
 const cases=[
 ['fn add(x:Int,y:Int)->Int{let z=x+y z} emit add(2,3)',[5]],
 ['fn f(x:[Int])->[Int]{[z+1 for z in x if z>0]} emit f([1,2])',[[2,3]]],
 ['fn greet(x:Text)->Text{"hi "+x} let a=greet("me") emit a',['hi me']],
 ['fn choose(x:Bool)->Int{if x {1}else{2}} emit choose(false)',[2]],
 ['fn f(x:Int)->Int{g(x)+sum([1,2])} fn g(x:Int)->Int{if x==0{1}else{g(x-1)+1}} emit f(3)',[7]],
 ['fn f(x:Int)->Int{let y:Int=x+1 let z=y*2 z} let x=3 emit f(x)',[8]],
 ['fn f(xs:[[Int]])->[Int]{at(xs,0)} emit f([[1,2],[3]])',[[1,2]]],
 ['fn f(xs:[Text])->Text{join(unique(xs),",")} emit f(["x","x","y"])',['x,y']],
 ['fn f(x:Bool)->Bool{not x and true} emit f(false)',[true]],
 ['fn f()->Int{2} emit f()',[2]],
 ['let x=2 let y=if true{let z=x+1 z}else{x} emit [z+y for z in [1,2]]',[[4,5]]],
 ['input n:Int=3 verify "positive" {n>0} emit n',[3]],
 ['input n:Int fn f(x:Int)->Int{x+1} emit f(n)',[8],{n:7}]
 ];
 for(const [src,out,inputs] of cases){const r=S.verify(src,p,inputs||{});A.equal(r.status,'verified',src);A.equal(r.typedAstExact,true);A.equal(r.ordinaryCompilerCallsInsideStage,0);A.ok(r.typeCalls>0);A.ok(r.globalCalls>0);A.deepEqual(r.output,out,src);}
});
test('semantic invalids are rejected by the independent candidate before ordinary oracle or candidate runtime',()=>{
 const cases=[
 ['fn f(x:Int)->Int{true} emit f(1)','TYPE'],
 ['fn f(x:Int)->Int{x+true} emit f(1)','TYPE'],
 ['fn f(x:Int)->Int{let y:Bool=x y} emit f(1)','TYPE'],
 ['fn f(x:Int)->Int{let y=true+1 y} emit f(1)','TYPE'],
 ['fn f(x:Int)->Int{if x {1}else{2}} emit f(1)','TYPE'],
 ['fn f(x:Bool)->Int{if x {1}else{false}} emit f(true)','TYPE'],
 ['fn f(x:Int)->Int{x} emit f(true)','TYPE'],
 ['fn f(x:Int)->Int{x} emit f()','TYPE'],
 ['emit len(1)','TYPE'],['emit at([1],true)','TYPE'],['emit [1,true]','TYPE'],
 ['emit [z for z in 1]','TYPE'],['emit [z for z in [1] if 1]','TYPE'],
 ['fn f(x:Int)->Int{missing(x)} emit f(1)','NAME'],
 ['fn f(x:Int)->Int{let y=z let z=x y} emit f(1)','NAME'],
 ['fn f(x:Int)->Int{if true{let y=x y}else{y}} emit f(1)','NAME'],
 ['fn f(x:Int,x:Int)->Int{x} emit f(1,2)','DUPLICATE'],
 ['fn f(x:Int)->Int{let x=x x} emit f(1)','DUPLICATE'],
 ['fn f(x:Int)->Int{x} fn f()->Int{1} emit f(1)','DUPLICATE'],
 ['fn len(x:Int)->Int{x} emit len(1)','DUPLICATE'],
 ['let x=1 let x=2 emit x','DUPLICATE'],['emit x','NAME'],
 ['let x=1 fn f()->Int{x} emit f()','NAME'],
 ['verify "x" {1} emit 2','TYPE'],
 ['verify "dup" {true} verify "dup" {true} emit 2','DUPLICATE'],
 ['use Missing.method emit method()','IMPORT'],
 ['emit []','TYPE'],
 ['let x=x emit x','NAME'],['fn f(x:Int)->Int{let y=y y} emit f(1)','NAME'],
 ['let xs=[z for z in [1]] emit z','NAME'],
 ['fn f(xs:[[Int]])->[[Int]]{unique(xs)} emit f([[1]])','TYPE'],
 ['pub fn f()->Int{1} emit f()','EFFECT'],
 ['fn f()->Int needs {Clock} {1} emit f()','EFFECT'],
 ['use Clock.now as len emit 1','DUPLICATE'],
 ['use Clock.now as n fn f()->Int{n(1)} emit f()','TYPE'],
 ['use Clock.now as n fn f()->Int{n()} pub fn g()->Int needs {}{f()} emit g()','EFFECT']
 ];
 for(const [src,code] of cases){A.throws(()=>S.semanticCandidate(src,p),e=>e.code===code,src);if(code!=='UNSUPPORTED')A.equal(I.execute(src,{mode:'check'}).status,'error',src);}
});
test('raw namespace wrong-ID and lexical wrong-ID mutations are rejected inside candidate stage',()=>{
 const global=p.global.guest,local=p.local.guest;
 const m1={...p,global:{...p.global,guest:{...global,globalLookup:x=>{const id=global.globalLookup(x);return id>0n?id-1n:id;}}}};
 A.throws(()=>S.candidate('fn f(x:Int)->Int{x} emit f(2)',m1),e=>e.code==='MALFORMED');
 const m2={...p,local:{...p.local,guest:{...local,resolveUse:x=>{const id=local.resolveUse(x);return id>1n?1n:id;}}}};
 A.throws(()=>S.candidate('fn f(x:Int)->Int{let y=x+1 y} emit f(2)',m2),e=>e.code==='MALFORMED');
});
test('valid-shape wrong guest type is caught by independent post-stage typed AST, even when artifact/output coincide',()=>{
 const T=require('../src/type-pass'),source=T.source().text,mutated=source.replace('if op=="neg" {if a==1 {1} else {0}}','if op=="neg" {if a==1 {2} else {0}}');
 A.notEqual(mutated,source);
 const m={...p,artifacts:{...p.artifacts,type:B.compile(mutated)}};
 const wrong=S.candidate('emit -2',m);A.equal(wrong.program[0].expr.type,'Bool');A.deepEqual(wrong.result.output,[-2]);
 A.deepEqual(wrong.artifact,B.compile('emit -2'));
 A.throws(()=>S.verify('emit -2',m),e=>e.code==='ORACLE'&&/typed AST/.test(e.message));
});
test('seeded 64 valid programs compare exact artifacts and 32 independently refused invalid variants',()=>{
 let seed=0x7d19b2c3;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 for(let i=0;i<64;i++){
  const a=rnd(10),b=rnd(9),x=rnd(15);
  const s=`fn g(x:Int)->Int{x+${a}} fn f(x:Int)->[Int]{let y=g(x) [z+y for z in [x,${b}] if z>=0]} let n=${x} emit f(n)`;
  const r=S.verify(s,p);A.deepEqual(r.output,[[x+x+a,b+x+a]]);A.equal(r.ordinaryCompilerCallsInsideStage,0);
  if(i<32){const bad=i%2?s.replace('z+y for z','missing+y for z'):s.replace('z+y for z','z+true for z');A.throws(()=>S.candidate(bad,p),e=>e.code===(i%2?'NAME':'TYPE'));}
 }
});

test('expanded independent semantic gate adopts owned moves/edits, typed empty lists, gate/guard, verified domains, strict/kernel intervals and sound contract subsets',()=>{
 const cases=[
 ['fn f(xs:[Int])->[Int]{let y=move xs edit y as w{set w[0]=2}} emit f([1])',{adoptedMoves:1,adoptedEdits:1}],
 ['let x=1 let y=move x let xs=[1] emit edit xs as x{set x[0]=y}',{adoptedMoves:1,adoptedEdits:1}],
 ['fn f(x:Int)->Int{let y=if true{let z=move x z}else{x} y+x} emit f(2)',{adoptedMoves:1}],
 ['fn f(x:Int)->Int{let x=move x x} emit f(3)',{adoptedMoves:1}],
 ['let xs:[Int]=[] emit xs',{}],['fn f()->[[Int]]{[[],[1]]} emit f()',{}],
 ['fn f(x:Bool)->[Int]{if x{[]}else{[1]}} emit f(false)',{}],['emit sum([])',{}],
 ['gate g(x:Int){need x>0 else "bad";need x<5 else "big"} guard g(2) emit allowed(g(2))',{}],
 ['fn f(x:Decision)->Bool{allowed(x)} gate g(){need true else "bad"} emit f(g())',{}],
 ['verify "all" for x in [1,2], y in [3,4] {x<y}',{}],
 ['mode strict fn f(x:Int[0..4])->Int[1..5]{x+1} emit f(2)',{refinementQueries:2}],
 ['kernel k(x:Int[0..4])->Int ensure output>=1{x+1} emit k(2)',{contractsProved:1}],
 ['fn f(xs:[Int])->[Int] ensure output.len==xs.len {edit xs as w{set w[0]=2}} emit f([1])',{contractsProved:1,adoptedEdits:1}],
 ['fn f(xs:[Int])->[Int] ensure output.len==xs.len {[z+1 for z in xs]} emit f([1])',{contractsProved:1}],
 ['fn f(xs:[Int],yes:Bool)->[Int] ensure output.len==xs.len {if yes{xs}else{[z+1 for z in xs]}} emit f([1],true)',{contractsProved:1}],
 ['fn even(n:Int)->Bool{if n==0{true}else{odd(n-1)}} fn odd(n:Int)->Bool{if n==0{false}else{even(n-1)}} emit even(4)',{}],
 ['mode script fn f(x:Int[0..2])->Int{x} emit f(1)',{}]
 ];
 for(const [src,stats] of cases){const r=S.semanticCheck(src,p);A.equal(r.status,'checked',src);A.equal(r.executionAuthorized,false);A.equal(r.typedAstExact,true);for(const [k,v] of Object.entries(stats))A.equal(r[k],v,src);}
});
test('ownership, contextual lists, gate, refinement, contract and quantified-scope negative controls withhold before candidate artifact',()=>{
 const cases=[
 ['let x=1 let y=move x emit x','NAME'],
 ['fn f(x:Int)->Int{let y=move x x} emit f(2)','NAME'],
 ['fn f(x:Int)->Int{let y=move x let z=move x z} emit f(2)','NAME'],
 ['fn f(xs:[Int],w:Int)->[Int]{edit xs as w{set w[0]=1}}','LOAN'],
 ['let xs=[1] let y=move xs emit edit xs as w{set w[0]=2}','LOAN'],
 ['let xs=[[1]] emit edit xs as w{set w[0]=[2]}','LOAN'],
 ['let xs=[1] emit edit xs as w{set w[true]=1}','TYPE'],
 ['let xs=[1] emit edit xs as w{set w[0]=true}','TYPE'],
 ['let xs:Int=[] emit xs','TYPE'],['emit at([],0)','TYPE'],['let xs:[Int]=[false] emit xs','TYPE'],
 ['gate g(){need 1 else "bad"} emit allowed(g())','TYPE'],
 ['gate g(){need true else 1} emit allowed(g())','TYPE'],['guard true','TYPE'],
 ['input x:Decision emit allowed(x)','TYPE'],
 ['verify "v" for x in [1], y in [x] {x==y}','NAME'],
 ['mode strict fn f(x:Int[0..4])->Int[1..4]{x+1} emit f(2)','REFINEMENT'],
 ['mode strict fn f(x:Int[0..4])->Int{x} emit f(5)','REFINEMENT'],
 ['kernel k(x:Int[0..4])->Int{x/2} emit k(2)','KERNEL'],
 ['fn f(xs:[Int])->[Int] ensure output.len==xs.len {[z for z in xs if z>0]} emit f([1])','PROOF'],
 ['fn f(xs:[Int])->[Int] ensure output.len==missing.len {xs} emit f([1])','PROOF'],
 ['fn f()->Int ensure output>=0 {1} emit f()','UNSUPPORTED'],
 ['kernel k(x:Int[0..4])->Int ensure output>=100{x+1} emit k(2)','UNSUPPORTED']
 ];
 for(const [src,code] of cases){A.throws(()=>S.semanticCandidate(src,p),e=>e.code===code,src);}
});
test('candidate semantic stage works with incumbent resolver and ownership oracle disabled; malformed ownership guest move is refused',()=>{
 const R=require('../src/resolver-pass'),O=require('../src/ownership-pass'),G=require('../src/global-pass');
 const saved=[R.checked,O.checked,G.Namespace];R.checked=O.checked=()=>{throw Error('host scope oracle forbidden');};G.Namespace=class{constructor(){throw Error('host global checker forbidden');}};
 try{const r=S.semanticCandidate('fn f(xs:[Int])->[Int]{let y=move xs edit y as w{set w[0]=2}} emit f([1])',p);A.equal(r.receipt.ordinaryCompilerCallsInsideStage,0);A.equal(r.receipt.adoptedMoves,1);A.equal(r.artifact,undefined);}finally{[R.checked,O.checked,G.Namespace]=saved;}
 const g=p.ownership.guest,m={...p,ownership:{...p.ownership,guest:{...g,ownConsume:x=>x}}};
 A.throws(()=>S.semanticCandidate('fn f(x:Int)->Int{let y=move x y} emit f(2)',m),/consumption/);
});
test('real CLI semantic-check checks valid source without execution and returns 2/withheld for semantic refusal or unsupported effects',t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-semantic-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'program.iron'),cli=path.resolve(__dirname,'../iron.js');
 const run=src=>{fs.writeFileSync(file,src);const r=spawnSync(process.execPath,[cli,'portable-ir','semantic-check',file,'--json'],{encoding:'utf8'});return {exit:r.status,report:JSON.parse(r.stdout)};};
 const a=run('mode strict fn f(x:Int[0..4])->Int[1..5]{x+1} let xs:[Int]=[] emit xs');A.equal(a.exit,0);A.equal(a.report.status,'checked');A.equal(a.report.executionAuthorized,false);A.equal(a.report.typedAstExact,true);
 for(const [src,code] of [['let x=1 let y=move x emit x','NAME'],['use Clock.now let x=now() emit x','EFFECT']]){const r=run(src);A.equal(r.exit,2);A.equal(r.report.status,'withheld');A.equal(r.report.executionAuthorized,false);A.equal(r.report.code,code);A.equal(r.report.artifact,undefined);}
});

test('source-to-artifact semantic-compile directly lowers guest-typed program with exact ordinary parity and never executes it',()=>{
 const cases=[
  'fn add(x:Int,y:Int)->Int{let z=x+y z} emit add(2,3)',
  'fn f(xs:[Int])->[Int]{let y=move xs edit y as w{set w[0]=2}} emit f([1])',
  'gate g(x:Int){need x>0 else "bad"} guard g(2) emit allowed(g(2))',
  'verify "all" for x in [1,2], y in [3,4] {x<y} emit 1',
  'fn f(xs:[Int])->[Int] ensure output.len==xs.len {edit xs as w{set w[0]=2}} emit f([1])',
  'kernel k(x:Int[0..4])->Int ensure output>=1{x+1} emit k(2)',
  'emit 1/0' // valid typed program, compile-only must not execute trap
 ];
 for(const src of cases){const r=S.semanticCompile(src,p);A.equal(r.receipt.status,'verified-artifact',src);A.equal(r.receipt.typedAstExact,true);A.equal(r.receipt.artifactExact,true);A.equal(r.receipt.executionAuthorized,false);A.equal(r.receipt.ordinaryCompilerCallsInsideStage,0);A.deepEqual(r.artifact,B.compile(src));}
});
test('real CLI semantic-compile writes only exact verified artifact, refuses invalid source and existing destination without alteration',t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-semantic-build-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'program.iron'),out=path.join(dir,'artifact.json'),cli=path.resolve(__dirname,'../iron.js');
 const run=(src,dst)=>{fs.writeFileSync(file,src);const r=spawnSync(process.execPath,[cli,'portable-ir','semantic-compile',file,'-o',dst,'--json'],{encoding:'utf8'});return {exit:r.status,report:JSON.parse(r.stdout)};};
 const src='fn f(xs:[Int])->[Int]{let y=move xs edit y as w{set w[0]=2}} emit f([1])',a=run(src,out);
 A.equal(a.exit,0);A.equal(a.report.status,'written');A.equal(a.report.artifactExact,true);A.equal(a.report.executionAuthorized,false);const bytes=fs.readFileSync(out);
 A.deepEqual(JSON.parse(bytes),B.compile(src));A.equal(run(src,out).exit,2);A.deepEqual(fs.readFileSync(out),bytes);
 const bad=path.join(dir,'bad.json');const b=run('let x=1 let y=move x emit x',bad);A.equal(b.exit,2);A.equal(b.report.status,'withheld');A.equal(fs.existsSync(bad),false);
 const unsupported=path.join(dir,'unsupported.json');A.equal(run('use Clock.now emit now()',unsupported).exit,2);A.equal(fs.existsSync(unsupported),false);
});

test('trusted host operation signatures and guest matrix/sparse effect closure compare all ordinary effect rows without execution',()=>{
 const cases=[
 ['use Clock.now emit now()','IRON',{}],
 ['use Clock.now as n pub fn f()->Int needs {Clock}{n()} emit f()','IRON',{f:['Clock']}],
 ['use Clock.now as n use Random.draw as r fn f()->Int{n()} pub fn g()->Int needs {Clock,Random}{f()+r(3)} emit g()','IRON',{f:['Clock'],g:['Clock','Random']}],
 ['use std.gpu.map as gpu kernel k(x:Int[0..4])->Int{x+1} emit gpu(k,[1,2])','IRON',{k:[]}],
 ['use Python.module as m use Python.text as t emit t(m("math"))','IRON',{}],
 ['use Net.get as get fn text(x:Text)->Text{get(x)} emit text("https://example.invalid")','IRON',{text:['Net']}]
 ];
 for(const [src,engine,rows] of cases){const r=S.semanticCheck(src,p);A.equal(r.status,'checked',src);A.equal(r.executionAuthorized,false);A.equal(r.effectClosureEngine,engine);A.deepEqual(r.effectRows,rows);A.ok(r.statementEffects.length>0);}
 const src='use Clock.now as n fn f0()->Int{n()} '+Array.from({length:15},(_,i)=>'fn f'+(i+1)+'()->Int{f'+i+'()}').join(' ')+' emit f15()';
 const r=S.semanticCheck(src,p);A.equal(r.effectClosureEngine,'IRON-WASM');A.equal(Object.keys(r.effectRows).length,16);for(const row of Object.values(r.effectRows))A.deepEqual(row,['Clock']);
 A.throws(()=>S.semanticCompile('use Clock.now emit now()',p),e=>e.code==='UNSUPPORTED');
});
test('guest trusted service/alias and transitive effect refusal controls, including valid-shape matrix mutation caught post-stage',()=>{
 const cases=[
 ['use Clock.now as len emit 1','DUPLICATE'],
 ['use Clock.now as n use Random.draw as n emit 1','DUPLICATE'],
 ['use Clock.now as f fn f()->Int{1} emit f()','DUPLICATE'],
 ['use Missing.service as n emit n()','IMPORT'],
 ['use Random.draw as r emit r(true)','TYPE'],
 ['use Clock.now as n fn f()->Int{n()} pub fn g()->Int needs {}{f()} emit g()','EFFECT'],
 ['use Clock.now let x=now() emit x','EFFECT'],
 ['use Clock.now gate g(){need now()>0 else "bad"} emit allowed(g())','EFFECT'],
 ['use Clock.now verify "v" {now()>0} emit 1','EFFECT'],
 ['use std.gpu.map as gpu fn k(x:Int)->Int{x} emit gpu(k,[1])','TYPE'],
 ['use std.gpu.map as gpu emit gpu(missing,[1])','TYPE']
 ];
 for(const [src,code] of cases)A.throws(()=>S.semanticCandidate(src,p),e=>e.code===code,src);
 const F=require('../src/effect-pass'),text=F.source().text,changed=text.replace('(p / m == j or at(reach, (p / m) * n + j))','(p / m == j)');A.notEqual(changed,text);
 const m={...p,artifacts:{...p.artifacts,effects:B.compile(changed)}};
 const src='use Clock.now as n fn f()->Int{n()} fn g()->Int{f()} emit g()';
 const wrong=S.semanticCandidate(src,m);A.deepEqual(wrong.receipt.effectRows,{f:['Clock'],g:[]});
 A.throws(()=>S.semanticCheck(src,m),e=>e.code==='ORACLE'&&/effect-row/.test(e.message));
});

test('ordinary source larger than 95-token declaration is independently wide-guest-parsed, semantically typed and actually lowered',()=>{
 const src='fn f(x:Int)->Int{let y0=x+1 '+Array.from({length:36},(_,i)=>'let y'+(i+1)+'=y'+i+'+1').join(' ')+' y36} emit f(2)';
 const r=S.semanticCompile(src,p);A.ok(r.receipt.wideParserWindows>=1);A.match(r.receipt.wideParserArtifactSha256,/^[a-f0-9]{64}$/);
 A.equal(r.receipt.typedAstExact,true);A.equal(r.receipt.artifactExact,true);A.equal(r.receipt.ordinaryCompilerCallsInsideStage,0);A.equal(r.receipt.executionAuthorized,false);
 A.deepEqual(B.run(r.artifact).output,[39]);
});
