'use strict';
const fs=require('node:fs'),path=require('node:path');
const {compileNormalWith,sha}=require('./bootstrap-normal-guest');
const SOURCE=path.join(__dirname,'../std/bootstrap-gatebreak.iron');
const ASCENSION_SEED=path.join(__dirname,'../evidence/ascension/bootstrap-fixed-point/stage2.wasm');
const ASCENSION_PIN='6aff9bdae58bc32f38a56a0ebbc8c5ff559bd52e1c7cece245af388d5d8608d7';
function fixedPoint(){
 const source=fs.readFileSync(SOURCE,'utf8'),seed=fs.readFileSync(ASCENSION_SEED);
 if(sha(seed)!==ASCENSION_PIN)throw Error('Frozen Ascension compiler seed digest mismatch.');
 const {compileWith}=require('./bootstrap-guest');
 const first=compileWith(seed,source),second=compileWith(first,source),third=compileWith(second,source);
 if(!first.equals(second)||!second.equals(third))throw Error('Gatebreak compiler fixed point violated.');
 return {source,first,second,third,receipt:{
  status:'verified-bootstrap-plus-normal-scalar-fixed-point',
  compilerSourceBytes:Buffer.byteLength(source),compilerSourceSha256:sha(source),
  frozenAscensionSeedSha256:ASCENSION_PIN,hostStage0Invoked:false,compilerImports:[],
  stage1:{bytes:first.length,sha256:sha(first)},stage2:{bytes:second.length,sha256:sha(second)},stage3:{bytes:third.length,sha256:sha(third)},
  exactByteEquality:true,normalCompilerExport:'compileChecked',normalSourceProfile:'ordinary function-only checked scalar IRON (Int/Bool, refinements, lexical bindings, recursion, infix arithmetic, short-circuit logic, conditionals)',
  normalTargetAbi:'WASM i64 signed Int; Bool encoded 0n/1n; out-of-range and zero arithmetic trap',
  noHostParserOrCodegenFallback:true,fullIronCompilerSelfHosted:false,
  remainingHost:'General lists/text/gates/input/emit/effects/contracts/packages/native target compiler and normal host pipeline remain.'
 }};
}
function publish(dest){
 if(typeof dest!=='string'||!dest)throw Error('Choose a new output directory.');
 const x=fixedPoint();fs.mkdirSync(dest);
 for(const [name,bytes] of [['compiler-source.iron',x.source],['stage1.wasm',x.first],['stage2.wasm',x.second],['stage3.wasm',x.third],['receipt.json',JSON.stringify(x.receipt,null,2)+'\n']])fs.writeFileSync(path.join(dest,name),bytes,{flag:'wx'});
 return x.receipt;
}
function compileNormal(src,dest,compiler,pin){
 const source=fs.readFileSync(src,'utf8'),bytes=compiler?fs.readFileSync(compiler):fixedPoint().second;
 if(compiler&&(!/^[a-f0-9]{64}$/.test(pin||'')||sha(bytes)!==pin))throw Error('Expected trusted Gatebreak compiler SHA-256 pin.');
 const target=compileNormalWith(bytes,source);
 fs.writeFileSync(dest,target,{flag:'wx'});
 return {status:'compiled-checked-scalar',profile:'IRON Gatebreak',compilerSha256:sha(bytes),sourceSha256:sha(source),wasmSha256:sha(target),bytes:target.length,seedInvoked:!compiler,hostParserInvoked:false,hostCodegenInvoked:false,integerAbi:'i64 BigInt, safe signed Int or Bool 0n/1n'};
}
function cli(args){
 const [cmd,a,b,c]=args;
 if(cmd==='gatebreak'&&a==='-o'&&b&&args.length===3)return publish(b);
 if(cmd==='normal'&&a&&b==='-o'&&c){
  if(args.length===4)return compileNormal(a,c);
  if(args.length===8&&args[4]==='--compiler'&&args[5]&&args[6]==='--sha256'&&args[7])return compileNormal(a,c,args[5],args[7]);
 }
 throw Error('Use iron bootstrap gatebreak -o NEW_DIRECTORY or iron bootstrap normal FILE.iron -o NEW.wasm [--compiler STAGE2.wasm --sha256 PIN].');
}
if(require.main===module){try{console.log(JSON.stringify(cli(process.argv.slice(2)),null,2));}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={fixedPoint,publish,compileNormal,compileNormalWith,cli,SOURCE,ASCENSION_SEED,ASCENSION_PIN,sha};
