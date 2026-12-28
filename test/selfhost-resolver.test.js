'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),crypto=require('node:crypto');
const I=require('../src/iron'),R=require('../src/resolver-pass'),B=require('../src/bootstrap-gatebreak');
const root=path.join(__dirname,'..');
function browser(){const ctx=vm.createContext({});for(const f of ['complexity','checks','iron'])vm.runInContext(fs.readFileSync(path.join(root,'src',f+'.js'),'utf8'),ctx);return ctx.Iron;}
function tape(source){return R.plan(I.parse(source).find(n=>n.kind==='fn'));}
const cases=[
 ['fn f(x:Int)->Int{let y=x y}',[1,4]],
 ['fn f(x:Int)->Int{let a=x let b=a b+x}',[1,4,6,1]],
 ['fn f(x:Int)->Int{if true {let y=x y} else {let y=x y}}',[1,5,1,10]],
 ['fn f(x:Int)->[Int]{[y+x for y in [x] if y>0]}',[1,5,5,1]],
 ['fn f(x:Int)->Int{let x=x x}','DUPLICATE'],
 ['fn f(x:Int,x:Int)->Int{x}','DUPLICATE'],
 ['fn f(x:Int)->Int{let y=y y}','NAME'],
 ['fn f(x:Int)->Int{if true {let y=x y} else {y}}','NAME'],
 ['fn f(x:Int)->Int{let a=b let b=x a}','NAME'],
 ['input g:Int fn f()->Int{g}','NAME'],
 ['fn f(x:Int)->[Int]{[x for x in [x]]}','DUPLICATE'],
 ['fn f(x:Int)->[Int]{[y for y in [y]]}','NAME']
];
function accept(c){assert.equal(c.resolverPass.engine,'IRON-WASM');assert.equal(c.resolverPass.validatedAgainst,'host-scope-stack');assert.ok(c.resolverPass.adoptedUses>0);assert.equal(c.resolverPass.compilerSha256,R.PIN);assert.match(c.resolverPass.guestSha256,/^[a-f0-9]{64}$/);return c.resolverPass;}
test('pinned scalar stages are identical import-free; resolver guest independently reproducible',()=>{
 const fp=B.fixedPoint();assert.equal(B.sha(fp.second),R.PIN);assert.deepEqual(fp.first,fp.second);assert.deepEqual(fp.third,fp.second);
 assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(fp.second)),[]);
 assert.deepEqual(fs.readFileSync(path.join(root,'evidence/temper/bootstrap-fixed-point/stage2.wasm')),fp.second);
 const one=R.build(R.source().text,fp.second),two=R.guest();assert.equal(one.guestSha256,two.guestSha256);assert.equal(one.compilerSha256,R.PIN);
 assert.equal(R.source().sha256,two.sourceSha256);
});
test('G exact 12 source cases match guest edges or first lexical diagnostic; actual compiler consumes each supported edge',()=>{
 const host=browser();
 for(const [source,expected] of cases){const p=tape(source),r=R.checked(p);assert.equal(p.supported,true,source);const legacy=host.execute(source,{mode:'check'});
  if(Array.isArray(expected)){
   assert.equal(r.ok,true);assert.deepEqual(r.edges.map(e=>e[1]),expected);assert.equal(legacy.status,'checked');
   const got=accept(I.compile(source));assert.equal(got.adoptedUses,expected.length);assert.ok(got.calls<=2*got.events);
  }else{
   assert.equal(r.ok,false);assert.equal(r.error.code,expected);assert.equal(legacy.error.code,expected);assert.equal(r.error.line,legacy.error.line);assert.equal(r.error.column,legacy.error.column);
   assert.deepEqual(I.execute(source,{mode:'check'}).error,JSON.parse(JSON.stringify(legacy.error)));
  }
 }
});
test('supported recursive calls, ordinary calls, sequential lets, branch scopes and comprehension execute with guest IDs',()=>{
 const source='fn h(x:Int)->Int{if x==0{1}else{x*h(x-1)}} fn f(x:Int)->[Int]{let y=x [z+y+h(z) for z in [x,2] if z>0]} emit f(3)';
 const report=accept(I.compile(source));assert.equal(report.functions,2);assert.ok(report.adoptedUses>=7);assert.deepEqual(I.execute(source).output,[[12,7]]);
});
test('host error priority survives an invalid guest name in a later expression',()=>{
 const host=browser(),src='fn f(x:Int)->Int{let y=true+1 missing}';assert.equal(R.checked(tape(src)).error.code,'NAME');
 const old=host.execute(src,{mode:'check'}),now=I.execute(src,{mode:'check'});assert.equal(now.error.code,'TYPE');assert.deepEqual(now.error,JSON.parse(JSON.stringify(old.error)));
});
test('move, edit, GPU kernel-name argument, global names and nonfunctions remain explicit host boundaries',()=>{
 const moved='fn f(x:[Int])->[Int]{let y=move x y} emit f([1])',edited='fn f(xs:[Int])->[Int]{edit xs as w {set w[0]=3}} emit f([1])';
 for(const [src,why,want] of [[moved,'ownership-move',[[1]]],[edited,'ownership-edit',[[3]]]]){const c=I.compile(src);assert.equal(c.resolverPass.engine,'host');assert.equal(c.resolverPass.fallback[why],1);assert.deepEqual(I.execute(src).output,want);}
 const plain=I.compile('input x:Int=2 let y=x+1 emit y');assert.equal(plain.resolverPass.engine,'host');assert.equal(plain.resolverPass.adoptedUses,0);
 const gpu=fs.readFileSync(path.join(root,'examples/device.iron'),'utf8');assert.equal(I.compile(gpu).resolverPass.fallback['special-call'],1);assert.equal(I.execute(gpu,{handlers:I.simulation()}).status,'ok');
 const h=browser().compile(cases[0][0]);assert.equal(h.resolverPass.engine,'host');assert.equal(h.resolverPass.adoptedUses,0);
 const direct=I.frontend(cases[0][0]);assert.equal(direct.status,'checked');assert.equal(direct.effectsEngine,'host-static-fixed-point');assert.equal(direct.resolverPass,undefined);
 const session=I.session();for(const src of ['fn f(x:Int)->Int{let y=x y} emit f(2)','fn f(x:Int)->Int{let z=x z+1} emit f(2)','fn f(x:Int)->Int{let y=x y} emit f(2)'])assert.deepEqual(session.execute(src).output,I.execute(src).output);
});
test('bounded 255 events, 64 scope levels and linear indexed guest invocation count',()=>{
 const exact='fn f(x:Int)->[Int]{['+Array(252).fill('x').join(',')+']}';const above='fn f(x:Int)->[Int]{['+Array(253).fill('x').join(',')+']}';
 const p=tape(exact),r=R.checked(p);assert.equal(p.events.length,R.MAX_EVENTS);assert.equal(r.edges.length,252);assert.ok(r.calls<=2*p.events.length);assert.equal(accept(I.compile(exact)).adoptedUses,252);
 assert.equal(tape(above).reason,'event-limit');const fallback=I.compile(above);assert.equal(fallback.resolverPass.engine,'host');assert.equal(fallback.resolverPass.fallback['event-limit'],1);
 const scope=(n,m)=>({events:[...Array(n).fill({op:1,symbol:0}),...Array(m).fill({op:2,symbol:0})],count:0});
 assert.equal(R.checked(scope(64,64)).ok,true);assert.throws(()=>R.checked(scope(65,65)),/scope entry/);assert.throws(()=>R.checked(scope(0,1)),/scope exit/);assert.throws(()=>R.checked(scope(1,0)),/unclosed scope/);
 assert.throws(()=>R.checked({events:[{op:4,symbol:0}],count:1}),/Malformed resolver event/);
 assert.throws(()=>R.checked({events:Array(256).fill({op:1,symbol:0}),count:0}),/tape bounds/);
 const large=Array.from({length:66},(_,i)=>'fn f'+i+'(x:Int)->Int{x}').join('\n');const c=I.compile(large);assert.equal(c.resolverPass.functions,R.MAX_FUNCTIONS);assert.equal(c.resolverPass.fallback['program-function-limit'],2);
});
test('three guest mutations are killed; actual compiler fails closed before Clock effect',()=>{
 const src=R.source().text;
 const controls=[['active != 0','active == 0',cases[4][0]],['active / 256 == depth','active / 256 > depth',cases[7][0]],['else { active % 256 }','else { active % 255 }','fn f(x:Int)->Int{let y=x y}']];
 // Modulus mutation changes the active ID of an inner-scope binder (depth 1).
 for(const [a,b,source] of controls){const changed=src.replace(a,b);assert.notEqual(changed,src);const mutant={...R.build(changed),sourceSha256:crypto.createHash('sha256').update(changed).digest('hex')};assert.throws(()=>R.checked(tape(source),mutant),/resolver|Guest|guest/i);}
 const mutated=src.replace('else { active % 256 }','else { 1 }');const implementation={...R.build(mutated),sourceSha256:crypto.createHash('sha256').update(mutated).digest('hex')};
 const original=R.guest;R.guest=()=>implementation;try{let called=0;const report=I.execute('use Clock.now fn f(x:Int)->Int{let y=x+1 y} emit f(now())',{handlers:{'Clock.now':()=>++called}});assert.equal(report.error.code,'RESOLVER_PASS');assert.equal(called,0);assert.deepEqual(report.output,[]);}
 finally{R.guest=original;}
 assert.deepEqual(I.execute('fn f(x:Int)->Int{let y=x+1 y} emit f(2)').output,[3]);
});
test('seeded scope corpus: 128 genuine compiler executions and 64 invalid diagnostics agree with independent browser host',()=>{
 const host=browser();let seed=0x43ca31a2;const next=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 for(let i=0;i<128;i++){
  const n=next(20),m=1+next(7),k=next(3)+1;
  const src=`fn f(x:Int)->[Int]{let a=x+${n} let b=if x>${m} {let c=a+${k} c} else {let c=a-${k} c} [z+b for z in [a,x,b] if z>${m}]} emit f(${i%13})`;
  const c=I.compile(src);assert.ok(accept(c).adoptedUses>=9);const r=I.execute(src),h=host.execute(src);assert.equal(r.status,h.status);assert.deepEqual(r.output,JSON.parse(JSON.stringify(h.output)));
  if(i<64){const invalid=i%2?src.replace('let b=if','let a=if'):src.replace('z+b for z','missing+b for z');const a=I.execute(invalid),b=host.execute(invalid);assert.equal(a.status,'error');assert.deepEqual(a.error,JSON.parse(JSON.stringify(b.error)));}
 }
});
