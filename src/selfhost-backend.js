'use strict';
const loadedSourceSha256=require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(__filename)).digest('hex');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Iron=require('./iron');
const MAX_OPERATIONS=128,MAX_SYMBOL=128;
const SRC=path.resolve(__dirname,'../std/selfhost-wasm.iron');
function lower(k){
  if(k.ops.length>MAX_OPERATIONS||Buffer.byteLength(k.name)>MAX_SYMBOL)return {eligible:false,reason:'kernel-outside-selfhost-bounds'};
  const source=fs.readFileSync(SRC,'utf8');
  const tags={input:0,const:1,'+':2,'-':3,'*':4};
  const inputs={symbol:Array.from(Buffer.from(k.name)),low:k.lo,high:k.hi,
    operations:k.ops.map(([op])=>tags[op]),operands:k.ops.map(([,n])=>n??0)};
  // Host only serializes the existing proven IR. No byte construction here.
  const r=Iron.execute(source,{inputs});
  if(r.status!=='ok'||r.checks.some(c=>!c.passed)||r.output.length!==1||
     !Array.isArray(r.output[0])||r.output[0].some(n=>!Number.isInteger(n)||n<0||n>255))
    throw Error('IRON WASM backend failed: '+JSON.stringify(r.error||r.checks));
  const bytes=Buffer.from(r.output[0]);
  if(!WebAssembly.validate(bytes))throw Error('IRON backend emitted invalid WASM.');
  return {eligible:true,bytes,steps:r.steps,engine:'IRON',sourceHash:crypto.createHash('sha256').update(source).digest('hex')};
}
function emit(k,hostBytes){
  const r=lower(k);
  if(!r.eligible)return hostBytes;
  if(!r.bytes.equals(hostBytes))throw Error('IRON WASM backend diverged from independent host backend.');
  return r.bytes;
}
module.exports={lower,emit,MAX_OPERATIONS,MAX_SYMBOL};

Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
