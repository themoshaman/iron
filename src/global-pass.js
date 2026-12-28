'use strict';
// The host supplies names and metadata rows, never a lookup result. Guest
// selects packed namespace transitions and declaration IDs. The incumbent
// checker separately supplies the exact host table result as an oracle.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {compileNormalWith}=require('./bootstrap-normal-guest'),{PIN}=require('./resolver-pass');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.join(__dirname,'../std/global-pass.iron'),COMPILER=path.join(__dirname,'../evidence/temper/bootstrap-fixed-point/stage2.wasm');
const MAX_IDS=65535,BASE=65536;
const kindCode=Object.freeze({builtin:1,keyword:2,import:3,fn:4,gate:5,kernel:6});
const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};let current;
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
function build(text,compiler=fs.readFileSync(COMPILER)){
 ensure(sha(compiler)===PIN,'Pinned scalar compiler digest mismatch.');
 const bytes=compileNormalWith(compiler,text),module=new WebAssembly.Module(bytes);
 ensure(WebAssembly.Module.imports(module).length===0,'Global namespace guest must be import-free.');
 ensure(JSON.stringify(WebAssembly.Module.exports(module).map(x=>x.name).sort())===JSON.stringify(['globalBind','globalKernel','globalLookup','valueBind','valueMove','valueRead','valueTop']),'Unexpected global namespace guest exports.');
 return {guest:new WebAssembly.Instance(module,{}).exports,guestSha256:sha(bytes),compilerSha256:PIN};
}
function guest(){const src=module.exports.source();if(!current||current.sourceSha256!==src.sha256)current={...build(src.text),sourceSha256:src.sha256};return current;}
class Namespace{
 constructor(implementation=module.exports.guest()){
  this.g=implementation.guest;this.active=new Map();this.rows=[null];this.valueRows=[null];this.valueScopes=new WeakMap();this.topNames=new Set();
  this.stats={engine:'IRON-WASM',pass:'global-names',source:'std/global-pass.iron',sourceSha256:implementation.sourceSha256,guestSha256:implementation.guestSha256,compilerSha256:implementation.compilerSha256,validatedAgainst:'incumbent-callable-and-value-maps',seeded:0,adoptedDeclarations:0,adoptedCalls:0,adoptedKernelNames:0,adoptedTopBindings:0,adoptedValueBindings:0,adoptedValueReads:0,adoptedValueMoves:0,calls:0,cachedFunctions:0};
 }
 invoke(method,...args){this.stats.calls++;const r=Number(this.g[method](...args.map(BigInt)));ensure(Number.isSafeInteger(r),'Malformed global guest result.');return r;}
 bind(name,kind,row,hostAllowed,seed=false){
  ensure(typeof name==='string'&&Object.hasOwn(kindCode,kind),'Malformed global namespace row.');
  const id=this.rows.length;ensure(id<=MAX_IDS,'Global namespace ID bound exceeded.');
  const active=this.active.get(name)||0,r=this.invoke('globalBind',active,kindCode[kind],id);
  ensure((r>0)===hostAllowed,'Guest registration disagrees with incumbent declaration maps.');
  if(!hostAllowed){ensure(r===-2,'Unexpected global refusal.');return false;}
  ensure(r===kindCode[kind]*BASE+id,'Malformed global guest declaration ID.');
  this.active.set(name,r);this.rows.push({name,kind,row});
  if(seed)this.stats.seeded++;else this.stats.adoptedDeclarations++;return true;
 }
 // Values are independent of callables. Scope snapshots are guest state,
 // not the incumbent type Map. Top-level spellings remain reserved after move.
 startValues(env){this.valueScopes.set(env,new Map());}
 cloneValues(parent,child){const states=this.valueScopes.get(parent);if(states)this.valueScopes.set(child,new Map(states));}
 top(name,hostSeen){
  const r=this.invoke('valueTop',this.topNames.has(name)?1:0);
  ensure(r===(hostSeen?-2:1),'Guest top-level binding history disagrees with incumbent.');
  if(r===1){this.topNames.add(name);this.stats.adoptedTopBindings++;}
 }
 bindValue(env,name,type){
  const states=this.valueScopes.get(env);if(!states)return;
  const id=this.valueRows.length;ensure(id<=MAX_IDS,'Global value ID bound exceeded.');
  const r=this.invoke('valueBind',states.get(name)||0,id),hostAllowed=!env.has(name);
  ensure(r===(hostAllowed?id:-2),'Guest value binding disagrees with incumbent availability.');
  if(hostAllowed){states.set(name,r);this.valueRows.push({name,type});this.stats.adoptedValueBindings++;}
 }
 readValue(env,name,hostType){
  const states=this.valueScopes.get(env);if(!states)return hostType;
  const r=this.invoke('valueRead',states.get(name)||0);
  if(!env.has(name)){
   ensure(r===(env.has('@moved:'+name)?-4:0),'Guest value refusal disagrees with incumbent availability.');
   return hostType;
  }
  const row=this.valueRows[r];ensure(r>0&&row?.name===name&&row.type===hostType,'Guest selected a different global value binding.');
  this.stats.adoptedValueReads++;return row.type;
 }
 moveValue(env,name){
  const states=this.valueScopes.get(env);if(!states)return name;
  const id=states.get(name)||0,r=this.invoke('valueMove',id),row=this.valueRows[-r];
  ensure(r===-id&&id>0&&row?.name===name&&env.has(name)&&row.type===env.get(name),'Guest moved a different global value binding.');
  states.set(name,r);this.stats.adoptedValueMoves++;return row.name;
 }
 // With no host row, a miss must be a zero; a nonzero result must identify
 // the identical declaration and callable category, not just the same type.
 resolve(name,hostKind,hostRow,kernelOnly=false){
  const r=this.invoke(kernelOnly?'globalKernel':'globalLookup',this.active.get(name)||0);
  if(hostKind===null){ensure(r===0,'Guest selected a callable absent from incumbent maps.');return null;}
  ensure(r>0&&r<this.rows.length,'Guest failed to resolve incumbent callable.');
  const got=this.rows[r];ensure(got.name===name&&got.kind===hostKind&&got.row===hostRow,'Guest selected a different global declaration.');
  if(kernelOnly)this.stats.adoptedKernelNames++;else this.stats.adoptedCalls++;
  return got;
 }
}
module.exports={source,build,guest,Namespace,kindCode,MAX_IDS,PIN};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
