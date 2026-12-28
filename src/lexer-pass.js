'use strict';
// Serialization only: IRON computes boundaries, token classes and positions.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.resolve(__dirname,'../std/lexer-pass.iron'),MAX_UNITS=192;
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
function input(text){return {chars:Array.from({length:text.length},(_,i)=>text.charCodeAt(i))};}
function decode(text,rows){
  if(!Array.isArray(rows)||!rows.length||rows.length>text.length+1)throw Error('Malformed guest lexical rows.');
  const kinds=['end','int','text','id','symbol'],tokens=[];let previous=0,terminal=false,error=null;
  for(let i=0;i<rows.length;i++){
    const row=rows[i];if(!Array.isArray(row)||row.length!==5||!row.every(Number.isSafeInteger))throw Error('Malformed guest lexical row.');
    const [k,start,end,line,column]=row;
    if(terminal||start<previous||end<start||end>text.length||line<1||column<1||line>text.length+1||column>text.length+1)
      throw Error('Malformed guest lexical bounds.');
    const pos={line,column,offset:start};
    if(k===-1||k===-2||k===-3){
      if(start!==end||start>=text.length||i!==rows.length-1)throw Error('Malformed guest lexical fault.');
      if(k===-3&&tokens.length!==16000)throw Error('Malformed guest lexical limit.');
      terminal=true;error={code:k===-3?'LIMIT':'LEX',line,column,message:k===-3?'Too many tokens.':k===-2?'Unclosed string.':'Unexpected character '+JSON.stringify(text[start])+'.'};
    }else if(k===0){
      if(start!==text.length||end!==start||i!==rows.length-1)throw Error('Malformed guest end token.');
      terminal=true;tokens.push({...pos,value:'<end>',kind:'end'});
    }else{
      if(!Object.hasOwn(kinds,k)||start===end)throw Error('Malformed guest lexical token.');
      tokens.push({...pos,kind:kinds[k],value:text.slice(start,end)});
    }
    previous=end;
  }
  if(!terminal)throw Error('Missing guest lexical terminator.');
  return {tokens,error};
}
// Larger inputs use the pinned import-free raw Bootstrap compiler. The host
// only transports UTF-16 and rows; classification lives in std/lexer-wasm.iron.
const WASM_SOURCE=path.resolve(__dirname,'../std/lexer-wasm.iron');
const STAGE2=path.resolve(__dirname,'../evidence/temper/bootstrap-fixed-point/stage2.wasm');
const STAGE2_SHA='974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774';
function wasmSource(){const bytes=fs.readFileSync(WASM_SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
let wasmCache=null;
function scanWasm(text){
  if(typeof text!=='string'||text.length>65536)throw Error('Expected bounded UTF-16 source.');
  const stage=fs.readFileSync(STAGE2),guest=module.exports.wasmSource();
  if(sha(stage)!==STAGE2_SHA)throw Error('Pinned lexing compiler digest mismatch.');
  if(sha(Buffer.from(guest.text,'utf8'))!==guest.sha256)throw Error('Lexer source digest mismatch.');
  if(!wasmCache||wasmCache.sourceSha256!==guest.sha256){
    const binary=require('./bootstrap-guest').compileWith(stage,guest.text);
    const compiled=new WebAssembly.Module(binary);
    if(WebAssembly.Module.imports(compiled).length)throw Error('Lexing guest must be import-free.');
    wasmCache={sourceSha256:guest.sha256,moduleSha256:sha(binary),compiled};
  }
  const instance=new WebAssembly.Instance(wasmCache.compiled,{});
  const view=new DataView(instance.exports.memory.buffer);
  if(view.byteLength!==16*65536||typeof instance.exports.scan!=='function')throw Error('Malformed lexical WASM ABI.');
  for(let i=0;i<text.length;i++)view.setUint16(i*2,text.charCodeAt(i),true);
  const count=instance.exports.scan(text.length);
  if(!Number.isInteger(count)||count<1||count>16001||count>text.length+1)throw Error('Malformed guest lexical row count.');
  const rows=Array.from({length:count},(_,i)=>Array.from({length:5},(_,j)=>view.getInt32(131104+i*20+j*4,true)));
  return {rows,sourceSha256:wasmCache.sourceSha256,moduleSha256:wasmCache.moduleSha256,compilerSha256:STAGE2_SHA};
}
module.exports={source,input,decode,MAX_UNITS,wasmSource,scanWasm};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
