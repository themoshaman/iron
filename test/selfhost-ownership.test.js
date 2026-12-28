'use strict';
const test=require('node:test'),A=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const I=require('../src/iron'),O=require('../src/ownership-pass'),R=require('../src/resolver-pass');
const root=path.resolve(__dirname,'..');
function host(){const c=vm.createContext({});for(const f of ['complexity','checks','iron'])vm.runInContext(fs.readFileSync(path.join(root,'src',f+'.js'),'utf8'),c);return c.Iron;}
const clean=v=>JSON.parse(JSON.stringify(v));
const tape=s=>O.plan(I.parse(s).find(d=>d.kind==='fn'));
function accept(src,m,e){const receipt=I.compile(src).ownershipPass;A.equal(receipt.engine,'IRON-WASM');A.equal(receipt.validatedAgainst,'host-declaration-oracle');A.equal(receipt.adoptedMoves,m);A.equal(receipt.adoptedEdits,e);A.equal(receipt.compilerSha256,R.PIN);A.ok(receipt.calls<=3*receipt.events);return receipt;}
test('exact pinned scalar compiler builds import-free IRON ownership guest',()=>{
 const a=O.guest(),b=O.build(O.source().text);
 A.equal(a.guestSha256,b.guestSha256);A.equal(a.sourceSha256,O.source().sha256);A.equal(a.compilerSha256,R.PIN);
 A.equal(a.guestSha256,'0b56a9240c5a495a5e674fd18b8f0a7792738ee922b5b49db256ad62a9d4cc53');
});
test('actual compiler adopts moves, rebindings, edit copies and nested scope restoration',()=>{
 const cases=[
  ['fn f(x:Int)->Int{let y=move x y} emit f(7)',[7],1,0],
  ['fn f(x:Int)->Int{let x=move x let y=move x let x=y x+y} emit f(7)',[14],2,0],
  ['fn f(x:[Int])->[Int]{let y=move x let z=move y z} emit f([1,2])',[[1,2]],2,0],
  ['fn f(x:Int)->Int{let y=if true{let q=move x q}else{let q=move x q} y+x} emit f(3)',[6],2,0],
  ['fn f(x:Int)->[Int]{let y=move x [if z>1{let w=move z w+y}else{z+y} for z in [1,2]]} emit f(4)',[[5,6]],2,0],
  ['fn f(xs:[Int])->[Int]{let y=edit xs as w{set w[0]=3} let z=move y z+xs} emit f([1])',[[3,1]],1,1],
  ['fn f(xs:[Int],n:Int)->[Int]{let q=move n let y=edit xs as n{set n[0]=q+at(xs,0);set n[1]=q} xs+y} emit f([1,2],5)',[[1,2,6,5]],1,1],
  ['fn f(xs:[Text])->[Text]{let y=edit xs as w{set w[0]="hi"} xs+y} emit f(["old"])', [['old','hi']],0,1],
  ['fn f(x:Bool)->Bool{let y=move x not y} emit f(false)',[true],1,0],
  ['fn f(x:Int)->Int{let y=if true{let a=move x let x=a+1 x}else{x} x+y} emit f(4)',[9],1,0]
 ];
 const old=host();
 for(const [s,out,m,e] of cases){const r=O.checked(tape(s));A.equal(r.ok,true,s);A.equal(r.moves.length,m);A.equal(r.edits.length,e);const p=accept(s,m,e);A.equal(p.adoptedUses,r.edges.length);A.deepEqual(I.execute(s).output,out,s);A.deepEqual(clean(old.execute(s).output),out,s);}
});
test('guest refusal and original diagnostics preserve use-before-binding, double move, edit errors and earlier type priority',()=>{
 const cases=[
 ['fn f(x:Int)->Int{let y=move z let z=x y}','NAME','NAME'],
 ['fn f(x:Int)->Int{let y=move x let z=move x z}','MOVED','NAME'],
 ['fn f(x:Int)->Int{let y=move x x}','MOVED','NAME'],
 ['fn f(x:Int)->Int{let y=if true{let z=move x x}else{x} y}','MOVED','NAME'],
 ['fn f(x:Int)->Int{let y=move x let y=1 y}','DUPLICATE','DUPLICATE'],
 ['fn f(xs:[Int])->[Int]{let y=move xs edit xs as w{set w[0]=1}}','LOAN','LOAN'],
 ['fn f(xs:[Int],w:Int)->[Int]{edit xs as w{set w[0]=1}}','LOAN','LOAN'],
 ['fn f(xs:[Int])->[Int]{edit xs as w{set w[0]=w}}','NAME','NAME'],
 ['fn f(x:Int)->Int{let z=true+1 let y=move x x}','MOVED','TYPE'],
 ['fn f(x:Int)->Int{let y=move x let z=edit y as w{set w[0]=1} y}',null,'LOAN']
 ];
 const old=host();
 for(const [s,guest,code] of cases){const r=O.checked(tape(s));A.equal(r.error?.code??null,guest,s);const got=I.execute(s),prior=old.execute(s);A.equal(got.error.code,code,s);A.deepEqual(got.error,clean(prior.error),s);}
});
test('bounds and scalar/list boundaries retain host behavior and make fallback explicit',()=>{
 const exact='fn f(x:Int)->[Int]{let y=move x ['+Array(250).fill('y').join(',')+']}';
 A.equal(tape(exact).events.length,255);A.equal(accept(exact,1,0).adoptedUses,251);
 const above=exact.replace('y,y','y,y,y');A.equal(tape(above).reason,'event-limit');A.equal(I.compile(above).ownershipPass.fallback['event-limit'],1);
 const no='fn f(x:Int)->Int{x+1}';A.equal(I.compile(no).ownershipPass.engine,'host');
 const top='let x=1 let y=move x emit y';A.equal(I.compile(top).ownershipPass.engine,'host');A.deepEqual(I.execute(top).output,[1]);
 A.equal(O.plan({kind:'fn',type:'Int',args:[{name:'x',type:'Py'}],body:{kind:'var',name:'x'}}).reason,'unsupported-binding-type');
 const gate='gate g(x:Int){need x>0 else "no"} fn f(x:Int)->Bool{let v=g(x) let z=move v allowed(z)} emit f(2)';A.equal(I.compile(gate).ownershipPass.fallback['special-call'],1);A.deepEqual(I.execute(gate).output,[true]);
 const old=host();A.equal(old.compile(exact).ownershipPass.engine,'host');
 const session=I.session();const src='fn f(x:Int)->Int{let y=move x y} emit f(3)';A.deepEqual(session.execute(src).output,[3]);A.deepEqual(session.execute(src).output,[3]);
});
test('four ownership guest mutations and actual compilation withholding before runtime effect',()=>{
 const original=O.source().text,controls=[
  ['else { -state }','else { state }','fn f(x:Int)->Int{let y=move x y}'],
  ['if state == 0 { -1 } else { -4 }','if state == 0 { -1 } else { -state }','fn f(x:Int)->Int{let y=move x x}'],
  ['else { before }','else { after }','fn f(x:Int)->Int{let y=if true{let q=move x q}else{x} y+x}'],
  ['if state > 0 { -5 } else { 0 }','if state > 0 { 0 } else { 0 }','fn f(xs:[Int],w:Int)->[Int]{edit xs as w{set w[0]=1}}']
 ];
 const mutant=(a,b)=>{const s=original.replace(a,b);A.notEqual(s,original);return {...O.build(s),sourceSha256:crypto.createHash('sha256').update(s).digest('hex')};};
 for(const [a,b,s] of controls)A.throws(()=>O.checked(tape(s),mutant(a,b)),/guest|Guest|ownership/i);
 const saved=O.guest;O.guest=()=>mutant(...controls[0]);try{let called=0;const r=I.execute('use Clock.now fn f(x:Int)->Int{let y=move x y} emit f(now())',{handlers:{'Clock.now':()=>++called}});A.equal(r.error.code,'OWNERSHIP_PASS');A.equal(called,0);A.deepEqual(r.output,[]);}finally{O.guest=saved;}
});
test('seeded 128 positive execution and 64 invalid diagnostic differentials',()=>{
 const old=host();let seed=0x50e6a23;const next=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 for(let i=0;i<128;i++){
  const a=next(10),b=next(13),k=next(7);
  const s=`fn f(xs:[Int],x:Int)->[Int]{let y=move x let z=if y>${k}{let p=move xs edit p as w{set w[0]=y+${a}}}else{let p=move xs edit p as w{set w[1]=y-${b}}} z+xs+[y]} emit f([1,2],${i%15})`;
  accept(s,3,2);const got=I.execute(s),prior=old.execute(s);A.equal(got.status,'ok');A.deepEqual(got.output,clean(prior.output),s);
  if(i<64){const bad=i%2?s.replace('z+xs+[y]','z+xs+[x]'):s.replace('edit p as w','edit xs as w');const a=I.execute(bad),b=old.execute(bad);A.equal(a.status,'error');A.deepEqual(a.error,clean(b.error),bad);}
 }
});
