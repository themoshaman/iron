'use strict';
// Import-free checked compiler loader. No ordinary IRON parser, AST, lowerer,
// stage-0 compiler or code generation in this file.
const crypto=require('node:crypto'),fs=require('node:fs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const OUTPUT=131072,MAX_OUTPUT=131072,MAX_SOURCE=65536;
function compileNormalWith(compiler,source){
 if(typeof source!=='string'||source.length<1||source.length>MAX_SOURCE||/[^\x09\x0a\x0d\x20-\x7e]/.test(source))throw Error('Gatebreak checked compiler requires bounded ASCII source.');
 const bytes=Buffer.from(source,'ascii'),mod=new WebAssembly.Module(compiler);
 if(WebAssembly.Module.imports(mod).length!==0)throw Error('Gatebreak compiler must be import-free.');
 const symbols=WebAssembly.Module.exports(mod);
 if(!symbols.some(x=>x.name==='compileChecked'&&x.kind==='function')||!symbols.some(x=>x.name==='memory'&&x.kind==='memory'))throw Error('Missing Gatebreak checked compiler ABI.');
 const host=new WebAssembly.Instance(mod,{}),memory=new Uint8Array(host.exports.memory.buffer);
 if(memory.length!==16*65536)throw Error('Unexpected Gatebreak compiler memory.');
 memory.set(bytes,0);
 let size;
 try{size=host.exports.compileChecked(bytes.length);}
 catch(e){throw Error('Unsupported or invalid checked scalar IRON source (guest refused): '+e.message);}
 if(!Number.isInteger(size)||size<8||size>MAX_OUTPUT)throw Error('Gatebreak compiler returned invalid byte count.');
 const target=Buffer.from(memory.subarray(OUTPUT,OUTPUT+size));
 let module;try{module=new WebAssembly.Module(target);}catch(e){throw Error('Gatebreak compiler returned an invalid module: '+e.message);}
 if(WebAssembly.Module.imports(module).length!==0||WebAssembly.Module.exports(module).some(x=>x.kind!=='function'))throw Error('Unexpected capability surface in checked scalar module.');
 return target;
}
module.exports={compileNormalWith,sha};

Object.defineProperty(module.exports,'loadedSourceSha256',{value:sha(fs.readFileSync(__filename))});
