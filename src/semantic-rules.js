'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {compileNormalWith}=require('./bootstrap-normal-guest'),{PIN}=require('./resolver-pass');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.join(__dirname,'../std/semantic-rules.iron'),COMPILER=path.join(__dirname,'../evidence/temper/bootstrap-fixed-point/stage2.wasm');
const expected=['semanticCompare','semanticEffectContract','semanticHint','semanticIntervalProof','semanticShape','semanticSubset','semanticType'];
let current;
function source(){const b=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b),sha256:sha(b)};}
function build(text,compiler=fs.readFileSync(COMPILER)){
 if(sha(compiler)!==PIN)throw Error('Semantic guest pinned compiler digest mismatch.');
 const bytes=compileNormalWith(compiler,text),mod=new WebAssembly.Module(bytes);
 if(WebAssembly.Module.imports(mod).length||JSON.stringify(WebAssembly.Module.exports(mod).map(x=>x.name).sort())!==JSON.stringify(expected))throw Error('Malformed semantic guest surface.');
 return {guest:new WebAssembly.Instance(mod,{}).exports,guestSha256:sha(bytes),compilerSha256:PIN};
}
function guest(){const s=module.exports.source();if(!current||current.sourceSha256!==s.sha256)current={...build(s.text),sourceSha256:s.sha256};return current;}
module.exports={source,build,guest,PIN};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
