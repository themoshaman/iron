'use strict';
const test=require('node:test'),A=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const I=require('../src/iron'),G=require('../src/global-pass');
const root=path.resolve(__dirname,'..');
function host(){const c=vm.createContext({});for(const f of ['complexity','checks','iron'])vm.runInContext(fs.readFileSync(path.join(root,'src',f+'.js'),'utf8'),c);return c.Iron;}
const clean=x=>JSON.parse(JSON.stringify(x));
function receipt(s){const p=I.compile(s).globalPass;A.equal(p.engine,'IRON-WASM');A.equal(p.validatedAgainst,'incumbent-callable-and-value-maps');A.equal(p.compilerSha256,G.PIN);return p;}
test('pinned import-free scalar guest reproducibly implements both global namespaces',()=>{
 const a=G.guest(),b=G.build(G.source().text);A.equal(a.guestSha256,b.guestSha256);A.equal(a.guestSha256,'817ea99b15eecdb379ba38c3abc62c2a5ce6b4a690dfa47b3245aff09ac84108');A.equal(a.sourceSha256,G.source().sha256);
 A.equal(Number(a.guest.globalBind(0n,4n,65535n)),4*65536+65535);A.equal(Number(a.guest.globalLookup(BigInt(4*65536+65535))),65535);A.equal(Number(a.guest.globalKernel(BigInt(4*65536+65535))),0);
 A.equal(Number(a.guest.valueBind(0n,65535n)),65535);A.equal(Number(a.guest.valueMove(65535n)),-65535);A.equal(Number(a.guest.valueRead(-65535n)),-4);
 A.equal(Number(a.guest.globalBind(0n,4n,65536n)),-3);A.equal(Number(a.guest.valueBind(0n,65536n)),-3);
});
test('actual checker consumes callable IDs for forward, recursive, builtin, service, gate and kernel references',()=>{
 const s='fn f(x:Int)->Int{g(x)+len([x])} fn g(x:Int)->Int{if x==0{1}else{g(x-1)+1}} emit f(3)';
 const p=receipt(s);A.equal(p.adoptedDeclarations,2);A.equal(p.adoptedCalls,4);A.deepEqual(I.execute(s).output,[5]);
 const gate='gate g(x:Int){need x>0 else "no"} fn f(x:Int)->Bool{allowed(g(x))} emit f(3)';A.equal(receipt(gate).adoptedCalls,3);A.deepEqual(I.execute(gate).output,[true]);
 const clock='use Clock.now as now fn value()->Int{now()} emit value()';A.equal(receipt(clock).adoptedDeclarations,2);A.equal(receipt(clock).adoptedCalls,2);A.deepEqual(I.execute(clock,{handlers:{'Clock.now':()=>7}}).output,[7]);
 const device=fs.readFileSync(path.join(root,'examples/device.iron'),'utf8'),k=receipt(device);A.equal(k.adoptedKernelNames,1);A.equal(k.adoptedDeclarations,3);A.equal(I.execute(device,{handlers:I.simulation()}).status,'ok');
});
test('global value symbols are separate from callables; scopes, moves, edit, verify domains and rebinding preserve runtime semantics',()=>{
 const cases=[
 ['input x:Int=1 let y=move x emit y',[1],1],
 ['let x=2 let y=if true{let z=move x let x=z+1 x}else{x} emit x+y',[5],1],
 ['let xs=[1,2] let ys=edit xs as w{set w[0]=7} emit ys+xs',[[7,2,1,2]],0],
 ['let x=2 let y=[if z>1{let q=move z q+x}else{z+x} for z in [1,2]] emit y',[[3,4]],1],
 ['fn f(x:Int)->Int{x+1} let f=3 emit f+f(f)',[7],0],
 ['input n:Int=2 verify "all" for x in [1,2], y in [n] {x<=y} emit n',[2],0],
 ['let n=1 let q=move n emit if true{let n=q+1 n}else{q}',[2],1]
 ];
 const old=host();for(const [s,out,m] of cases){const p=receipt(s);A.equal(p.adoptedValueMoves,m,s);A.ok(p.adoptedValueReads>0,s);A.deepEqual(I.execute(s).output,out,s);A.deepEqual(clean(old.execute(s).output),out,s);}
});
test('unknown, duplicated, reserved, moved, invalid GPU names and error precedence remain exact against browser oracle',()=>{
 const cases=[
 'fn f(x:Int)->Int{missing(x)}','fn len(x:Int)->Int{x}','fn f()->Int{1} fn f()->Int{2}',
 'use Clock.now as len emit 1','use Clock.now as now use Clock.now as now emit now()','use Clock.now as f fn f()->Int{1} emit f()',
 'use Missing.service as x emit x()','input x:Int=2 fn f()->Int{x} emit f()',
 'let x=1 let y=move x emit x','let x=1 let y=move x let z=move x emit z','let x=1 let y=move x let x=2 emit y',
 'let x=1 verify "v" for z in [x], y in [z] {y==z}',
 'use std.gpu.map as gpu fn k(x:Int)->Int{x} emit gpu(k,[1])',
 'use std.gpu.map as gpu emit gpu(missing,[1])','emit missing() + true','let x=true+1 emit missing()',
 'let x=1 let y=if true{let x=2 x}else{x} emit y',
 'let xs=[1] let y=move xs emit edit xs as w{set w[0]=2}'
 ];
 const old=host();for(const s of cases){const a=I.execute(s),b=old.execute(s);A.equal(a.status,'error',s);A.deepEqual(a.error,clean(b.error),s);}
});
test('full-size top-level and high-fanout call sites use streaming guests',()=>{
 const n=2600,s='let x0=0\n'+Array.from({length:n},(_,i)=>'let x'+(i+1)+'=x'+i+'+1').join('\n')+'\nemit x'+n;
 const c=I.compile(s);A.equal(c.lexPass.engine,'IRON-WASM');A.equal(c.parserPass.engine,'IRON');A.equal(c.parserPass.streamed,true);A.equal(c.globalPass.adoptedTopBindings,n+1);A.equal(c.globalPass.adoptedValueBindings,n+1);A.equal(c.globalPass.adoptedValueReads,n+1);A.deepEqual(I.execute(s).output,[n]);A.equal(c.globalPass.calls,45+3*(n+1));
 const fan=Array.from({length:140},(_,i)=>'fn f'+i+'(x:Int)->Int{x+1}').join('\n')+'\nemit sum(['+Array.from({length:140},(_,i)=>'f'+i+'('+i+')').join(',')+'])';
 const q=receipt(fan);A.equal(q.adoptedDeclarations,140);A.equal(q.adoptedCalls,141);A.deepEqual(I.execute(fan).output,[140*141/2]);
});
test('seven compiled mutations are killed by normal checker; no runtime effect under corrupted call result',()=>{
 const src=G.source().text,controls=[
 ['if active != 0 { -2 }','if active != 0 { kind*65536+id }','fn f()->Int{1} fn f()->Int{2}'],
 ['if kind == 2 { 0 } else { id }','if kind == 2 { 0 } else { id-1 }','fn f()->Int{1} emit f()'],
 ['if kind == 6 { id } else { 0 }','if kind == 4 { id } else { 0 }','use std.gpu.map as gpu kernel k(x:Int[0..5])->Int{x} emit gpu(k,[2])'],
 ['if seen == 1 { -2 }','if seen == 1 { 1 }','let x=1 let x=2 emit x'],
 ['if active > 0 { -2 } else { id }','if active > 0 { id } else { id }','let x=1 emit if true{let x=2 x}else{x}'],
 ['if active == 0 { 0 } else { -4 }','if active == 0 { 0 } else { -active }','let x=1 let y=move x emit x'],
 ['else { -active }','else { active }','let x=1 let y=move x emit y']
 ];
 const real=G.guest;
 function mutant(a,b){const changed=src.replace(a,b);A.notEqual(changed,src);return {...G.build(changed),sourceSha256:crypto.createHash('sha256').update(changed).digest('hex')};}
 try{
  for(const [a,b,s] of controls){const g=mutant(a,b);G.guest=()=>g;A.equal(I.execute(s).error.code,'GLOBAL_PASS',s);}
  G.guest=()=>mutant(...controls[1]);let calls=0;const r=I.execute('use Clock.now as now emit now()',{handlers:{'Clock.now':()=>++calls}});A.equal(r.error.code,'GLOBAL_PASS');A.equal(calls,0);A.deepEqual(r.output,[]);
 }finally{G.guest=real;}
});
test('browser and Tier1 frontend remain host-only; warm cache does not claim reused function calls',()=>{
 const src='fn g(x:Int)->Int{x+1} fn f(x:Int)->Int{g(x)} emit f(2)',old=host();
 A.equal(old.compile(src).globalPass.engine,'host');A.equal(I.frontend(src).globalPass,undefined);
 const cache=new Map(),cold=I.compile(src,{cache}).globalPass,warm=I.compile(src,{cache}).globalPass;
 A.equal(cold.adoptedCalls,2);A.equal(warm.adoptedCalls,1);A.equal(warm.cachedFunctions,2);
 A.deepEqual(I.execute(src).output,[3]);
});
test('seeded 128 positive source executions and 64 invalid diagnostics compare independent browser host',()=>{
 const old=host();let seed=0x012bcdef;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 for(let i=0;i<128;i++){
  const a=rnd(20),b=rnd(15),c=rnd(8);
  const src=`fn g(x:Int)->Int{x+${a}} fn f(x:Int)->Int{g(x)+${b}} let x=${i} let y=if x>${c}{let z=move x f(z)}else{g(x)} emit f(y)+x`;
  const p=receipt(src);A.equal(p.adoptedCalls,4);A.equal(p.adoptedValueMoves,1);const r=I.execute(src),h=old.execute(src);A.equal(r.status,'ok');A.deepEqual(r.output,clean(h.output),src);
  if(i<64){const bad=i%2?src.replace('f(z)','missing(z)'):src.replace('f(y)+x','f(y)+z');const a=I.execute(bad),b=old.execute(bad);A.equal(a.status,'error');A.deepEqual(a.error,clean(b.error),bad);}
 }
});
