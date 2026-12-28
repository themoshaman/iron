'use strict';
// Only CSR serialization, byte transport, output decoding, and bounds here.
// Reachability/union/worklist execution is in IRON Bootstrap-profile WASM.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {compileWith}=require('./bootstrap-guest');
const R=require('./resolver-pass');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.resolve(__dirname,'../std/effects-sparse.iron'),COMPILER=path.resolve(__dirname,'../evidence/temper/bootstrap-fixed-point/stage2.wasm');
const MAX_NODES=16000,MAX_EDGES=65536,MAX_CAPS=31;
const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
let current;
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true}).decode(bytes),sha256:sha(bytes)};}
function build(text,compiler=fs.readFileSync(COMPILER)){
 ensure(sha(compiler)===R.PIN,'Pinned sparse effect compiler mismatch.');
 const bytes=compileWith(compiler,text),module=new WebAssembly.Module(bytes);
 ensure(WebAssembly.Module.imports(module).length===0,'Sparse effect guest must be import-free.');
 const exports=WebAssembly.Module.exports(module);
 ensure(exports.some(x=>x.name==='closeGraph'&&x.kind==='function')&&exports.filter(x=>x.kind==='memory').length===1,'Sparse effect ABI mismatch.');
 return {module,guestSha256:sha(bytes),compilerSha256:R.PIN};
}
function guest(){const s=module.exports.source();if(!current||current.sourceSha256!==s.sha256)current={...build(s.text),sourceSha256:s.sha256};return current;}
function plan(program,rows,reverse){
 const active=new Set(),names=new Set();
 for(const d of program)for(const cap of rows.get(d)){active.add(d);names.add(cap);}
 for(const [callee,users] of reverse){active.add(callee);for(const caller of users)active.add(caller);}
 const graphNodes=program.filter(d=>active.has(d)),capabilities=[...names].sort();
 const nodes=graphNodes.length,edges=[...reverse.values()].reduce((n,s)=>n+s.size,0);
 if(nodes>MAX_NODES||edges>MAX_EDGES||capabilities.length>MAX_CAPS||!nodes||!capabilities.length)
  return {eligible:false,reason:'sparse-graph-outside-verified-bound',nodes,edges,capabilities};
 const ids=new Map(graphNodes.map((d,i)=>[d,i])),caps=new Map(capabilities.map((c,i)=>[c,i]));
 const offsets=[0],users=[],masks=[];
 for(const d of graphNodes){
  let mask=0;for(const c of rows.get(d))mask|=1<<caps.get(c);masks.push(mask);
  for(const caller of reverse.get(d)||[])users.push(ids.get(caller));offsets.push(users.length);
 }
 ensure(users.length===edges,'Graph edge count mismatch.');
 return {eligible:true,graphNodes,capabilities,nodes,edges,offsets,users,masks};
}
function run(p,implementation=module.exports.guest()){
 const {nodes:n,edges:e,capabilities}=p,m=capabilities.length,maskLimit=2**m-1;
 ensure(Number.isInteger(n)&&n>0&&n<=MAX_NODES&&Number.isInteger(e)&&e>=0&&e<=MAX_EDGES&&m>0&&m<=MAX_CAPS,'Sparse graph envelope.');
 ensure(p.masks.length===n&&p.offsets.length===n+1&&p.users.length===e&&p.offsets[0]===0&&p.offsets[n]===e&&p.offsets.every((x,i)=>Number.isInteger(x)&&x>=0&&x<=e&&(!i||x>=p.offsets[i-1]))&&p.users.every(x=>Number.isInteger(x)&&x>=0&&x<n)&&p.masks.every(x=>Number.isInteger(x)&&x>=0&&x<=maskLimit),'Malformed sparse graph.');
 const instance=new WebAssembly.Instance(implementation.module,{}),memory=new Int32Array(instance.exports.memory.buffer);
 ensure(memory.length===262144,'Unexpected guest memory size.');
 memory.set(p.masks,0);memory.set(p.offsets,65536/4);memory.set(p.users,131072/4);
 const processed=instance.exports.closeGraph(n,e,m),masks=Array.from(memory.slice(0,n));
 ensure(Number.isInteger(processed)&&processed>=0&&processed<=n*m&&masks.every(x=>Number.isInteger(x)&&x>=0&&x<=maskLimit),'Malformed sparse closure.');
 let count=0;for(const x of masks)for(let b=0;b<m;b++)if(x&(1<<b))count++;
 ensure(processed===count,'Sparse guest worklist count mismatch.');
 return {masks,processed,sourceSha256:implementation.sourceSha256,guestSha256:implementation.guestSha256,compilerSha256:implementation.compilerSha256};
}
function decode(program,p,r){
 const out=new Map(program.map(d=>[d,new Set()]));
 for(let i=0;i<p.nodes;i++)for(let c=0;c<p.capabilities.length;c++)if(r.masks[i]&(1<<c))out.get(p.graphNodes[i]).add(p.capabilities[c]);
 return out;
}
module.exports={source,build,guest,plan,run,decode,MAX_NODES,MAX_EDGES,MAX_CAPS};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
