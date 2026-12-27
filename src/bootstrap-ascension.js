'use strict';
// A closed, import-free self-hosted compiler profile. Node is used only for
// seeding stage 0, instantiating WASM and byte transport after seeding.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const SOURCE=path.join(__dirname,'../std/bootstrap-compiler.iron');
const {compileWith,sha}=require('./bootstrap-guest');
function fixedPoint(){
 const source=fs.readFileSync(SOURCE,'utf8');
 const seed=require('./bootstrap-stage0').compile(source);
 const first=compileWith(seed,source);
 const second=compileWith(first,source);
 const third=compileWith(second,source);
 if(!seed.equals(first)||!first.equals(second)||!second.equals(third))throw Error('Bootstrap fixed point violated.');
 return {source,seed,first,second,third,receipt:{
  status:'verified-subset-fixed-point',
  profile:'IRON Bootstrap integer/i32 function profile with explicit linear-memory intrinsics',
  sourceBytes:Buffer.byteLength(source),sourceSha256:sha(source),
  stage0Seed:{engine:'independent JS stage-0',bytes:seed.length,sha256:sha(seed)},
  stage1:{engine:'import-free WASM seed compiler',bytes:first.length,sha256:sha(first)},
  stage2:{engine:'import-free WASM stage1 compiler',bytes:second.length,sha256:sha(second)},
  stage3:{engine:'import-free WASM stage2 compiler',bytes:third.length,sha256:sha(third)},
  exactByteEquality:true,stage1AndLaterHostCodegenFallback:false,compilerImports:[],
  fullIronSelfHosting:false,hostResponsibilities:['stage0 seeding','byte transport','WASM validation and execution','compare/hash artifacts'],
  trustBoundary:'Host trusts WASM engine/spec and independent stage-0 seed. Profile is not general IRON and has raw guest linear-memory intrinsics.'
 }};
}
function publish(dest){
 if(typeof dest!=='string'||!dest)throw Error('Choose a new output directory.');
 const x=fixedPoint();
 fs.mkdirSync(dest);
 for(const [name,bytes] of [['compiler-source.iron',x.source],['stage0-seed.wasm',x.seed],['stage1.wasm',x.first],['stage2.wasm',x.second],['stage3.wasm',x.third],['receipt.json',JSON.stringify(x.receipt,null,2)+'\n']])fs.writeFileSync(path.join(dest,name),bytes,{flag:'wx'});
 return x.receipt;
}
function compileSource(src,dest,compiler,pin){
 const source=fs.readFileSync(src,'utf8');
 const bytes=compiler?fs.readFileSync(compiler):fixedPoint().second;
 if(compiler&&(!/^[a-f0-9]{64}$/.test(pin||'')||sha(bytes)!==pin))throw Error('Expected trusted compiler SHA-256 pin.');
 const out=compileWith(bytes,source);
 fs.writeFileSync(dest,out,{flag:'wx'});
 return {status:'compiled',profile:'IRON Bootstrap',sourceSha256:sha(source),wasmSha256:sha(out),compilerSha256:sha(bytes),seedInvoked:!compiler,bytes:out.length};
}
function cli(args){
 if(['gatebreak','normal'].includes(args[0]))return require('./bootstrap-gatebreak').cli(args);
 const [command,a,b,flag]=args;
 if(command==='build'&&a==='-o'&&b&&args.length===3)return publish(b);
 if(command==='compile'&&a&&b==='-o'&&flag&&args.length===4)return compileSource(a,flag);
 if(command==='compile'&&a&&b==='-o'&&flag&&args[4]==='--compiler'&&args[5]&&args[6]==='--sha256'&&args[7]&&args.length===8)return compileSource(a,flag,args[5],args[7]);
 throw Error('Use iron bootstrap build -o NEW_DIRECTORY or iron bootstrap compile FILE.iron -o NEW.wasm [--compiler STAGE2.wasm --sha256 PIN].');
}
if(require.main===module){try{console.log(JSON.stringify(cli(process.argv.slice(2)),null,2));}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={compileWith,fixedPoint,publish,compileSource,cli,SOURCE,sha};
