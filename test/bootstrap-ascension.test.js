'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const A=require('../src/bootstrap-ascension'),G=require('../src/bootstrap-guest'),B=require('../src/bootstrap-stage0');
const state=A.fixedPoint();
function instantiate(bytes){const m=new WebAssembly.Module(bytes);assert.deepEqual(WebAssembly.Module.imports(m),[]);return new WebAssembly.Instance(m,{}).exports;}
test('stage0 and 3 successive self-compilation outputs are byte-for-byte identical',()=>{
 const {source,seed,first,second,third,receipt}=state;
 assert.ok(Buffer.byteLength(source)>10000);assert.ok(second.length>10000);
 assert.deepEqual(seed,first);assert.deepEqual(first,second);assert.deepEqual(second,third);
 assert.equal(receipt.fullIronSelfHosting,false);assert.equal(receipt.stage1AndLaterHostCodegenFallback,false);
 assert.deepEqual(receipt.compilerImports,[]);
 assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(third)),[]);
});
test('real compiler-generated recursive application and branch-local variables match independent JS oracle',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../examples/bootstrap/recursive.iron'),'utf8')+
 '\nfn branch(x: Int) -> Int { let root = mul(x,7) if lt(x,0) { let p = sub(0,root) add(p,2) } else { let p = root add(p,3) } }';
 const w=G.compileWith(state.second,src);assert.deepEqual(w,B.compile(src));const f=instantiate(w);
 const fact=x=>x<=1?1:x*fact(x-1),gcd=(a,b)=>b===0?a:gcd(b,a%b);
 for(let n=0;n<=10;n++)for(let m=1;m<=16;m++)assert.equal(f.solve(n,m),fact(n)+gcd(fact(n),m));
 for(let x=-100;x<=100;x++)assert.equal(f.branch(x),x<0?-x*7+2:x*7+3);
});
test('mutual recursion, forward declarations, wrapping i32 and actual guest linear-memory instructions',()=>{
 const src='fn even(x: Int) -> Int { if eq(x,0) { 1 } else { odd(sub(x,1)) } } fn odd(x: Int) -> Int { if eq(x,0) { 0 } else { even(sub(x,1)) } } fn write(x: Int) -> Int { let k = st(1232,x) ld(1232) } fn min() -> Int { -2147483648 } fn max() -> Int { 2147483647 } fn wrap() -> Int { add(2147483647,1) } fn bytes(x: Int) -> Int { let z = sb(77,x) lb(77) }';
 const a=G.compileWith(state.second,src),b=B.compile(src);assert.deepEqual(a,b);const f=instantiate(a);
 for(let x=0;x<128;x++){assert.equal(f.even(x),1-x%2);assert.equal(f.odd(x),x%2);}
 assert.equal(f.min(),-2147483648);assert.equal(f.max(),2147483647);assert.equal(f.wrap(),-2147483648);
 assert.equal(f.write(123456),123456);assert.equal(f.bytes(257),1);
});
test('32 independently generated programs compile identically and execute expected arithmetic',()=>{
 let seed=1707;const next=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed;};
 for(let i=0;i<32;i++){
   const a=next()%100,b=next()%100,c=next()%100;
   const src=`fn mix${i}(x: Int,y: Int) -> Int { let z = add(mul(x,${a}),${b}) if gt(y,0) { add(z,mul(y,${c})) } else { sub(z,mul(y,${c})) } }`;
   const w=G.compileWith(state.third,src);assert.deepEqual(w,B.compile(src));const f=instantiate(w)['mix'+i];
   for(let x=-3;x<=3;x++)for(let y=-3;y<=3;y++)assert.equal(f(x,y),x*a+b+Math.abs(y)*c);
 }
});
test('changed compiler source produces different compiler and changed emitted operation (no quine or snapshot)',()=>{
 const source=state.source.replace('if eq(c,6579297) { 106 }','if eq(c,6579297) { 107 }');
 assert.notEqual(source,state.source);const changed=G.compileWith(state.second,source);
 assert.notDeepEqual(changed,state.second);assert.deepEqual(changed,B.compile(source));
 const app='fn calculate(x: Int) -> Int { add(x,7) }';
 const ordinary=G.compileWith(state.second,app),altered=G.compileWith(changed,app);
 assert.notDeepEqual(ordinary,altered);assert.equal(instantiate(ordinary).calculate(20),27);assert.equal(instantiate(altered).calculate(20),13);
});
test('guest rejects malformed or unsupported source, unknown symbols, arity and range violations',()=>{
 const bad=[
  '', 'fn f(x: Int) -> Bool { x }', 'fn f()->Int{1+2}', 'fn f() -> Int { missing() }','fn f() -> Int { local }',
  'fn f() -> Int { add(1) }', 'fn f() -> Int { add(1,2,3) }','fn f() -> Int { let x = 1 let x = 2 x }',
  'fn f(x:Int,x:Int)->Int { x }','fn f()->Int{0} fn f()->Int{1}','fn memory()->Int{0}','fn add()->Int{1}',
  'fn f()->Int{2147483648}','fn f()->Int{-2147483649}','fn f()->Int{21474836480}','fn f()->Int{-21474836480}',
  'fn f()->Int{1} junk','fn f()->Int{if 1 {2}}','fn f()->Int{\u00e9}','fn f()->Int{1 foo}'
 ];
 for(const src of bad){assert.throws(()=>G.compileWith(state.second,src),undefined,JSON.stringify(src));assert.throws(()=>B.compile(src),undefined,JSON.stringify(src));}
});
test('pinned prebuilt stage2 compiles with JS stage0 disabled; validates hash before output and refuses overwrite',t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-bootstrap-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const src=path.join(d,'p.iron'),compiler=path.join(d,'stage2.wasm'),dest=path.join(d,'p.wasm');
 fs.writeFileSync(src,'fn run(x: Int) -> Int { sub(mul(x,4),3) }');fs.writeFileSync(compiler,state.second);
 const old=B.compile;
 try{B.compile=()=>{throw Error('host seed fallback executed');};
  assert.throws(()=>A.compileSource(src,dest,compiler,'0'.repeat(64)),/SHA-256/);assert.equal(fs.existsSync(dest),false);
  const report=A.compileSource(src,dest,compiler,A.sha(state.second));assert.equal(report.seedInvoked,false);
  const f=instantiate(fs.readFileSync(dest));assert.equal(f.run(12),45);
  assert.throws(()=>A.compileSource(src,dest,compiler,A.sha(state.second)),/EEXIST/);
 }finally{B.compile=old;}
});
test('pinned stage2 CLI works in isolated directory with no stage0 file or compiler source',t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-bootstrap-cli-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const src=path.join(d,'p.iron'),compiler=path.join(d,'stage2.wasm'),dest=path.join(d,'p.wasm');
 fs.writeFileSync(src,'fn run(x: Int) -> Int { add(x,99) }');fs.writeFileSync(compiler,state.second);
 for(const name of ['bootstrap-guest.js','bootstrap-ascension.js'])fs.copyFileSync(path.join(__dirname,'../src',name),path.join(d,name));
 assert.equal(fs.existsSync(path.join(d,'bootstrap-stage0.js')),false);
 assert.equal(fs.existsSync(path.join(d,'../std/bootstrap-compiler.iron')),false);
 const r=cp.spawnSync(process.execPath,[path.join(d,'bootstrap-ascension.js'),'compile',src,'-o',dest,'--compiler',compiler,'--sha256',A.sha(state.second)],{encoding:'utf8',timeout:30000,cwd:d});
 assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).seedInvoked,false);assert.equal(instantiate(fs.readFileSync(dest)).run(23),122);
});
