'use strict';
// Runtime byte transport only. Does not import, call or depend on stage-0.
const crypto=require('node:crypto'),fs=require('node:fs');
const loadedSourceSha256=crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
const MAX_SOURCE=65536;
const OUTPUT=131072,MAX_OUTPUT=131072;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function validCompiler(bytes){
  const mod=new WebAssembly.Module(bytes);
  if(WebAssembly.Module.imports(mod).length!==0)throw Error('Bootstrap compiler must be import-free.');
  const exports=WebAssembly.Module.exports(mod);
  if(!exports.some(x=>x.name==='memory'&&x.kind==='memory')||!exports.some(x=>x.name==='compile'&&x.kind==='function'))throw Error('Bootstrap compiler ABI missing.');
  return mod;
}
function compileWith(compilerBytes,source){
  if(typeof source!=='string'||source.length===0||source.length>MAX_SOURCE||/[^\x09\x0a\x0d\x20-\x7e]/.test(source))throw Error('Expected bounded ASCII Bootstrap source.');
  const input=Buffer.from(source,'ascii'),module=validCompiler(compilerBytes);
  const guest=new WebAssembly.Instance(module,{});
  const memory=new Uint8Array(guest.exports.memory.buffer);
  if(memory.length!==16*65536)throw Error('Invalid compiler memory size.');
  memory.set(input,0);
  let size;
  try{size=guest.exports.compile(input.length);}
  catch(e){throw Error('Bootstrap source refused by guest compiler: '+e.message);}
  if(!Number.isInteger(size)||size<8||size>MAX_OUTPUT)throw Error('Bootstrap compiler returned invalid byte count.');
  const bytes=Buffer.from(memory.subarray(OUTPUT,OUTPUT+size));
  let compiled;
  try{compiled=new WebAssembly.Module(bytes);}catch(e){throw Error('Bootstrap compiler emitted invalid WASM: '+e.message);}
  if(WebAssembly.Module.imports(compiled).length!==0)throw Error('Unexpected generated imports.');
  return bytes;
}
module.exports={compileWith,validCompiler,sha};

Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
