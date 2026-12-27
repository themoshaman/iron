'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const A=require('../src/bootstrap-gatebreak'),I=require('../src/iron'),B=require('../src/bootstrap-guest');
const root=path.resolve(__dirname,'..'),state=A.fixedPoint();
const fixture=p=>fs.readFileSync(path.join(root,p),'utf8');
function instance(b){
 const m=new WebAssembly.Module(b);assert.deepEqual(WebAssembly.Module.imports(m),[]);
 assert.ok(WebAssembly.Module.exports(m).every(e=>e.kind==='function'));
 return new WebAssembly.Instance(m,{}).exports;
}
const compile=s=>instance(A.compileNormalWith(state.second,s));
function oracle(source,expression){
 const r=I.execute(source+'\nemit '+expression);
 assert.equal(r.status,'ok',JSON.stringify(r.error));assert.equal(r.output.length,1);return r.output[0];
}
const number=x=>Number(x);
test('frozen stage2 seeds larger compiler; exact 3-stage equality, no host parser, no imports',()=>{
 assert.equal(state.receipt.hostStage0Invoked,false);assert.equal(state.receipt.noHostParserOrCodegenFallback,true);
 assert.equal(state.receipt.fullIronCompilerSelfHosted,false);assert.deepEqual(state.receipt.compilerImports,[]);
 assert.ok(state.source.length>30000);assert.ok(state.second.length>25000);
 assert.deepEqual(state.first,state.second);assert.deepEqual(state.second,state.third);
 assert.notEqual(A.sha(state.second),A.ASCENSION_PIN);
 assert.equal(A.sha(fs.readFileSync(A.ASCENSION_SEED)),A.ASCENSION_PIN);
 assert.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(state.third)),[]);
});
test('unmodified existing recursive ordinary scalar IRON file: complete declared domain differential',()=>{
 const src=fixture('examples/ascension/teleport.iron'),f=compile(src);
 const w=oracle(src,'[weight(i) for i in range(0,21)]'),s=oracle(src,'[subtotal(i) for i in range(0,21)]');
 const p=oracle(src,'[report(i,true) for i in range(0,21)]'),q=oracle(src,'[report(i,false) for i in range(0,21)]');
 for(let i=0;i<=20;i++){
  const n=BigInt(i);assert.equal(number(f.weight(n)),w[i]);assert.equal(number(f.subtotal(n)),s[i]);
  assert.equal(number(f.report(n,1n)),p[i]);assert.equal(number(f.report(n,0n)),q[i]);
 }
 for(const args of [[-1n,1n],[21n,0n],[3n,2n]])assert.throws(()=>f.report(...args),WebAssembly.RuntimeError);
});
test('unmodified real rate source, full bounded domain including all actual zero traps',()=>{
 const src=fixture('examples/contracts/rate.iron'),f=compile(src),values=oracle(src,'[rate(i / 31,i % 31 + 1) for i in range(0,992)]');
 for(let i=0;i<992;i++)assert.equal(number(f.rate(BigInt(Math.trunc(i/31)),BigInt(i%31+1))),values[i]);
 for(let i=0;i<32;i++){
   assert.throws(()=>f.rate(BigInt(i),0n),WebAssembly.RuntimeError);
   assert.equal(I.execute(src+'\nemit rate('+i+',0)').error.code,'ZERO');
 }
 for(const args of [[-1n,3n],[32n,3n],[0n,32n]])assert.throws(()=>f.rate(...args),WebAssembly.RuntimeError);
});
test('both original repaired-rate sources compile directly and match complete 1024-case domains',()=>{
 for(const path of ['examples/god-sent/replay-rate-candidate.iron','examples/replay-branch/native-candidate.iron']){
   const src=fixture(path),f=compile(src),values=oracle(src,'[rate(i / 32,i % 32) for i in range(0,1024)]');
   for(let i=0;i<1024;i++)assert.equal(number(f.rate(BigInt(Math.trunc(i/32)),BigInt(i%32))),values[i]);
 }
});
test('unmodified actual PGO kernel source has all 1000 declared input outputs matching host interpreter',()=>{
 const src=fixture('examples/pgo-ascension/score.iron'),f=compile(src),values=oracle(src,'[score(x) for x in range(1,1001)]');
 for(let i=1;i<=1000;i++)assert.equal(number(f.score(BigInt(i))),values[i-1]);
 assert.throws(()=>f.score(0n),WebAssembly.RuntimeError);assert.throws(()=>f.score(1001n),WebAssembly.RuntimeError);
});
test('safe-range arithmetic, division/remainder, literals and multiplication cannot silently wrap i64',()=>{
 const src='fn add(x:Int,y:Int)->Int{x+y} fn sub(x:Int,y:Int)->Int{x-y} fn mul(x:Int,y:Int)->Int{x*y} fn div(x:Int,y:Int)->Int{x/y} fn rem(x:Int,y:Int)->Int{x%y} fn low()->Int{-9007199254740991} fn high()->Int{9007199254740991}';
 const f=compile(src),max=9007199254740991n;
 assert.equal(f.low(),-max);assert.equal(f.high(),max);
 const values=[-max,-2147483648n,-1234567n,-7n,-1n,0n,1n,7n,1234567n,2147483648n,max];
 for(const x of values)for(const y of values)for(const name of ['add','sub','mul','div','rem']){
  const r=I.execute(src+'\nemit '+name+'('+x+','+y+')');
  if(r.status==='ok')assert.equal(number(f[name](x,y)),r.output[0],name+' '+x+' '+y);
  else {assert.ok(['RANGE','ZERO'].includes(r.error.code),JSON.stringify(r.error));assert.throws(()=>f[name](x,y),WebAssembly.RuntimeError);}
 }
 for(const n of [max+1n,-max-1n,9223372036854775807n,-9223372036854775808n])assert.throws(()=>f.add(n,0n),WebAssembly.RuntimeError);
});
test('static Bool/Int typing, precedence, bindings, short-circuit, scalar builtins, mode script, public empty effects and dynamic return bounds',()=>{
 const src='mode script\n@max_alloc(0) @no_blocking_io\npub fn val(x:Int[-9..9],y:Int) -> Int[-100..100] needs {} { let z:Int = max(abs(x), min(y, 3)) if not false and x != 0 or y == 0 { -z + 2 * (x - y / 2) } else {0} }\nfn short(x: Bool)->Bool { x and (1/0>0) }\nfn alternate(x:Bool)->Bool{x or (1/0>0)}\n';
 const f=compile(src);
 for(let x=-9;x<=9;x++)for(let y=-10;y<=10;y++){
  const r=I.execute(src+'\nemit val('+x+','+y+')');
  if(r.status==='ok')assert.equal(number(f.val(BigInt(x),BigInt(y))),r.output[0]);else assert.throws(()=>f.val(BigInt(x),BigInt(y)),WebAssembly.RuntimeError);
 }
 assert.equal(f.short(0n),0n);assert.equal(f.alternate(1n),1n);
 assert.throws(()=>f.short(1n),WebAssembly.RuntimeError);assert.throws(()=>f.alternate(0n),WebAssembly.RuntimeError);
 const g=compile('fn r(x:Int[-4..4])->Int[0..3] {x+1}');
 assert.equal(g.r(2n),3n);assert.throws(()=>g.r(3n),WebAssembly.RuntimeError);assert.throws(()=>g.r(-2n),WebAssembly.RuntimeError);
});
test('independently malformed inputs refused by normal host and stage2; no unsupported-language fallback',()=>{
 const invalid=[
  'fn x()->Int{1 + true}','fn x()->Bool{1}', 'fn x()->Int{if true {2}else{false}}',
  'fn x()->Int{if 1 {2}else{3}}','fn x()->Bool{not 1}','fn x()->Bool{true < false}',
  'fn x(x:Int)->Int{x} fn y()->Int{x(false)}','fn x(x:Int)->Int{x} fn y()->Int{x()}',
  'fn x(a:Int,a:Int)->Int{a}','fn x()->Int{let x:Int = true x}','fn x()->Int{let x=1 let x=2 x}',
  'fn x()->Int{missing(1)}','fn x(x:Int[9..1])->Int{x}','fn x()->Int{9007199254740992}',
  'fn x()->Int{-9007199254740992}','fn x()->Int{1} fn x()->Int{2}','fn abs()->Int{1}',
  'pub fn x()->Int{1}','fn x()->Int needs {Clock}{1}','fn x() - > Int{1}', 'fn x(a:Int[0. .3])->Int{a}',
  '@max_alloc(0) fn x(n:Int)->Int{if n == 0 {0}else{x(n-1)}}'
 ];
 for(const s of invalid){assert.equal(I.execute(s).status,'error',s);assert.throws(()=>A.compileNormalWith(state.second,s),/guest refused/,s);}
 for(const p of ['examples/hello.iron','examples/effects.iron','examples/ownership.iron','examples/score.iron','examples/clinic/empty.iron']){
  assert.throws(()=>A.compileNormalWith(state.second,fixture(p)),/guest refused/,p);
 }
 for(const s of ['@max_time(3) fn x()->Int{1}','fn x()->Int ensure output == 1 {1}','mode strict fn x()->Int{1}']){
  assert.throws(()=>A.compileNormalWith(state.second,s),/guest refused/,s);
 }
});
test('compiler source change produces different normal compiler and different checked user program bytes',()=>{
 const changed=state.source.replace('if eq(op,9) { let a = out(124) cCall(cCheckHelper()) }','if eq(op,9) { let a = out(125) cCall(cCheckHelper()) }');
 assert.notEqual(changed,state.source);const compiler=B.compileWith(state.second,changed);assert.notDeepEqual(compiler,state.second);
 const input='fn add(x:Int,y:Int)->Int{x+y}';
 const original=A.compileNormalWith(state.second,input),altered=A.compileNormalWith(compiler,input);
 assert.notDeepEqual(original,altered);
 assert.equal(instance(original).add(9n,4n),13n);assert.equal(instance(altered).add(9n,4n),5n);
});
test('pinned stage2 CLI compiles unmodified existing source in directory without any host compiler files',t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-gatebreak-cli-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const src=path.join(d,'rate.iron'),compiler=path.join(d,'stage2.wasm'),out=path.join(d,'rate.wasm');
 const input=fixture('examples/contracts/rate.iron');fs.writeFileSync(src,input);fs.writeFileSync(compiler,state.second);
 for(const n of ['bootstrap-gatebreak.js','bootstrap-normal-guest.js'])fs.copyFileSync(path.join(root,'src',n),path.join(d,n));
 for(const n of ['iron.js','backend.js','bootstrap-stage0.js','bootstrap-guest.js'])assert.equal(fs.existsSync(path.join(d,n)),false);
 const command=[path.join(d,'bootstrap-gatebreak.js'),'normal',src,'-o',out,'--compiler',compiler,'--sha256',A.sha(state.second)];
 let r=cp.spawnSync(process.execPath,command,{cwd:d,encoding:'utf8',timeout:15000});assert.equal(r.status,0,r.stderr);
 const receipt=JSON.parse(r.stdout);assert.equal(receipt.seedInvoked,false);assert.equal(receipt.hostParserInvoked,false);assert.equal(receipt.hostCodegenInvoked,false);
 assert.equal(instance(fs.readFileSync(out)).rate(3n,5n),60n);
 r=cp.spawnSync(process.execPath,command,{cwd:d,encoding:'utf8',timeout:15000});assert.equal(r.status,2);
 const tampered=command.slice();tampered[tampered.length-1]='0'.repeat(64);tampered[4]=path.join(d,'tampered.wasm');
 r=cp.spawnSync(process.execPath,tampered,{cwd:d,encoding:'utf8',timeout:15000});assert.equal(r.status,2);assert.equal(fs.existsSync(tampered[4]),false);
});

test('Temper pinned fixed point remains import-free with historical stage2 preserved',()=>{
 assert.equal(A.sha(state.second),'974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774');
 assert.equal(A.sha(state.source),'e2f68df69d1126551f62fce90bb4e495d21a86ee3b1670788ba635d51e2bd937');
 assert.equal(A.sha(fixtureBytes('evidence/gatebreak/bootstrap-fixed-point/stage2.wasm')),'1355a8037bc36ff58de4aa2366de9c20fa5121e50233a64f3872b8314b727ab5');
});
function fixtureBytes(p){return fs.readFileSync(path.join(root,p));}
test('reviewer C: frozen cold compiler stack failure on 53-line program, fixed cold output and original larger case',()=>{
 const old=fixtureBytes('evidence/gatebreak/bootstrap-fixed-point/stage2.wasm');
 const small='fn f(x:Int)->Int{\n'+Array.from({length:53},(_,i)=>'let s'+i+' = '+ '(x + 1) * 2 - '.repeat(8)+'x;').join('\n')+'\ns52\n}';
 const large='fn f(x:Int)->Int{\n'+Array.from({length:60},(_,i)=>'let step'+i+' = '+ '(x + 1) * 2 - '.repeat(40)+'x;').join('\n')+'\nx\n}';
 // Each invocation uses a fresh process; no previously warmed guest frames.
 const script=`const fs=require('fs'),A=require('./src/bootstrap-normal-guest');const input=JSON.parse(fs.readFileSync(0,'utf8'));try{const wasm=A.compileNormalWith(Buffer.from(input.compiler,'base64'),input.source);const f=new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports.f;console.log(String(f(3n)));}catch(e){console.error(e.message);process.exitCode=2;}`;
 const run=(compiler,source)=>cp.spawnSync(process.execPath,['-e',script],{cwd:root,input:JSON.stringify({compiler:compiler.toString('base64'),source}),encoding:'utf8',timeout:20000});
 assert.equal(small.length,6638);assert.equal(large.length,34571);
 const before=run(old,small);assert.equal(before.status,2);assert.match(before.stderr,/Maximum call stack size exceeded/);
 for(const [source,value] of [[small,oracle(small,'f(3)')],[large,3]]){
  const after=run(state.second,source);assert.equal(after.status,0,after.stderr);assert.equal(after.stdout.trim(),String(value));
 }
});
test('Temper range scanners preserve comments, nested braces, whitespace, long tokens and exact 65536-byte source limit',()=>{
 const pad=(head,tail,ch=' ')=>head+ch.repeat(65536-head.length-tail.length)+tail;
 for(const src of [
  pad('fn f()->Int{','1}'),
  pad('fn f()->Int{#','\n1}','x'),
  pad('fn f()->Int{//','\n1}','{'),
  pad('#','\nfn f()->Int{1}','}'),
  pad('fn f()->Int{1} //','', '{'),
  pad('fn f()->Int{','1}','0'),
  'fn f()->Int{if true {# } {{{\n if false { 2 } else {1}}else{// { }}\n3}}',
  'fn f()->Int{1}\n'+(' # {{{}}\n \t // }{{\r\n').repeat(2500)
 ]){assert.ok(src.length<=65536);assert.equal(compile(src).f(),1n);}
 const id='x'.repeat(5000);
 assert.equal(compile('fn '+id+'(a:Int)->Int{a} fn f()->Int{'+id+'(1)}').f(),1n);
 for(const source of [pad('fn f()->Int{#','\n1','}'),pad('fn f()->Int{ //','','}'),pad('fn f()->Int{','1}','0')+' ']){
  assert.throws(()=>A.compileNormalWith(state.second,source),/guest refused|bounded ASCII/);
 }
});
test('reviewer C: all six comparisons, precedence, non-wrapping intermediates, every refined argument and branch scope',()=>{
 const source='fn eq(a:Int,b:Int)->Bool{a==b} fn ne(a:Int,b:Int)->Bool{a!=b} fn lt(a:Int,b:Int)->Bool{a<b} fn le(a:Int,b:Int)->Bool{a<=b} fn gt(a:Int,b:Int)->Bool{a>b} fn ge(a:Int,b:Int)->Bool{a>=b} fn cmp(a:Int,b:Int)->Bool{true == a < b} fn sub(a:Int,b:Int)->Bool{a-b<0} fn add(a:Int,b:Int)->Bool{a+b>0} fn mul(a:Int,b:Int)->Bool{a*b>0}';
 const f=compile(source),M=9007199254740991n,values=[-M,-1n,0n,1n,3n,M];
 for(const a of values)for(const b of values)for(const [name,expected] of Object.entries({eq:a===b,ne:a!==b,lt:a<b,le:a<=b,gt:a>b,ge:a>=b,cmp:a<b}))assert.equal(f[name](a,b),expected?1n:0n);
 assert.throws(()=>f.sub(-M,M),WebAssembly.RuntimeError);assert.throws(()=>f.add(M,M),WebAssembly.RuntimeError);assert.throws(()=>f.mul(M,2n),WebAssembly.RuntimeError);
 const params=Array.from({length:8},(_,i)=>'a'+i+':Int[0..5]').join(',');
 const refs=compile('fn f('+params+')->Int{'+Array.from({length:8},(_,i)=>'a'+i).join('+')+'}').f;
 assert.equal(refs(...Array(8).fill(5n)),40n);
 for(let i=0;i<8;i++)for(const bad of [-1n,6n]){const args=Array(8).fill(0n);args[i]=bad;assert.throws(()=>refs(...args),WebAssembly.RuntimeError);}
 assert.throws(()=>compile('fn f()->Int{if true {let q=1 q}else{2} + q}'),/guest refused/);
 const locals='fn f(x:Int)->Int{'+Array.from({length:64},(_,i)=>'let s'+i+' = '+(i?'s'+(i-1):'x')+'+1;').join('\n')+'s63}';
 assert.equal(compile(locals).f(3n),67n);
 assert.throws(()=>compile(locals.replace('s63}','let overflow=1; s63}')),/guest refused/);
});
test('Neon High: intermediate overflow, multiplication wrap, high/low comparisons and true short circuit',()=>{
 const src='fn mid(x:Int)->Int{(x+1)-1} fn mul(x:Int,y:Int)->Int{x*y} fn lt(x:Int,y:Int)->Bool{x<y} fn gt(x:Int,y:Int)->Bool{x>y} fn andg(b:Bool,x:Int)->Bool{b and (x+1>0)} fn org(b:Bool,x:Int)->Bool{b or (x+1>0)}';
 const f=compile(src),M=9007199254740991n;
 assert.throws(()=>f.mid(M),WebAssembly.RuntimeError); assert.equal(f.mid(M-1n),M-1n);
 assert.throws(()=>f.mul(4294967296n,4294967296n),WebAssembly.RuntimeError);
 assert.equal(f.mul(4294967296n,2n),8589934592n);
 for(const [a,b] of [[-M,M],[M,-M],[4294967296n,0n],[0n,4294967296n],[4294967296n,4294967297n]]){
  assert.equal(f.lt(a,b),a<b?1n:0n);assert.equal(f.gt(a,b),a>b?1n:0n);
 }
 assert.equal(f.andg(0n,M),0n);assert.equal(f.org(1n,M),1n);
 assert.throws(()=>f.andg(1n,M),WebAssembly.RuntimeError);assert.throws(()=>f.org(0n,M),WebAssembly.RuntimeError);
 assert.equal(f.andg(1n,1n),1n);assert.equal(f.org(0n,1n),1n);
});

test('C corrected cold whitespace reproducer; 40000 spaces and 1565 short comment lines',()=>{
 const old=fixtureBytes('evidence/gatebreak/bootstrap-fixed-point/stage2.wasm');
 const src='fn f()->Int{'+' '.repeat(40000)+'1}';
 const comments='fn f()->Int{\n'+('# }{\n').repeat(1565)+'1}';
 const script=`const fs=require('fs'),A=require('./src/bootstrap-normal-guest');const i=JSON.parse(fs.readFileSync(0,'utf8'));try {const wasm=A.compileNormalWith(Buffer.from(i.compiler,'base64'),i.source);console.log(String(new WebAssembly.Instance(new WebAssembly.Module(wasm),{}).exports.f()));}catch(e){console.error(e.message);process.exitCode=2;}`;
 const run=(compiler,source)=>cp.spawnSync(process.execPath,['-e',script],{cwd:root,input:JSON.stringify({compiler:compiler.toString('base64'),source}),encoding:'utf8',timeout:20000});
 const prior=run(old,src);assert.equal(prior.status,2);assert.match(prior.stderr,/Maximum call stack size exceeded/);
 for(const input of [src,comments]){
  const result=run(state.second,input);
  assert.equal(result.status,0,result.stderr);assert.equal(result.stdout.trim(),'1');
 }
});
