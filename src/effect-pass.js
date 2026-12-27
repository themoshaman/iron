'use strict';
const loadedSourceSha256=require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(__filename)).digest('hex');
// AST graph serialization/validation only. The closure algorithm is in
// std/effects.iron and evaluated by IRON; this bridge does not solve reachability.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const MAX_NODES=12,MAX_CAPABILITIES=8;
const SOURCE_PATH=path.resolve(__dirname,'../std/effects.iron');
function source(){
  const text=fs.readFileSync(SOURCE_PATH,'utf8');
  return {text,sha256:crypto.createHash('sha256').update(text).digest('hex')};
}
function plan(program,rows,reverse){
  // Nodes having no direct effect and neither incoming nor outgoing calls
  // are isolated and provably have an empty effect row, so omit them.
  const active=new Set(),names=new Set();
  for(const d of program)for(const effect of rows.get(d)){active.add(d);names.add(effect);}
  for(const [callee,users] of reverse){
    active.add(callee);for(const caller of users)active.add(caller);
  }
  const nodes=program.filter(d=>active.has(d)),caps=[...names].sort();
  const size={nodes:nodes.length,statements:program.length,capabilities:caps,edges:[...reverse.values()].reduce((n,s)=>n+s.size,0)};
  if(!caps.length)return {eligible:false,reason:'no-direct-effects',...size};
  if(nodes.length>MAX_NODES||caps.length>MAX_CAPABILITIES)
    return {eligible:false,reason:'graph-outside-verified-bound',...size,limits:{nodes:MAX_NODES,capabilities:MAX_CAPABILITIES}};
  const ids=new Map(nodes.map((d,i)=>[d,i])),n=nodes.length,m=caps.length;
  const calls=Array(n*n).fill(false),direct=Array(n*m).fill(false);
  for(const [callee,users] of reverse)for(const caller of users)
    calls[ids.get(caller)*n+ids.get(callee)]=true;
  // rows are direct-only here, not the host fixed point.
  for(let i=0;i<n;i++)for(let c=0;c<m;c++)direct[i*m+c]=rows.get(nodes[i]).has(caps[c]);
  return {eligible:true,...size,graphNodes:nodes,inputs:{nodes:n,capabilities:m,calls,direct}};
}
function decode(program,plan,vector){
  if(!Array.isArray(vector)||vector.length!==plan.nodes*plan.capabilities.length||
     Array.from(vector).some(v=>typeof v!=='boolean'))throw Error('Malformed IRON effect-closure result.');
  const result=new Map(program.map(d=>[d,new Set()]));
  for(let i=0;i<plan.nodes;i++)for(let c=0;c<plan.capabilities.length;c++)
    if(vector[i*plan.capabilities.length+c])result.get(plan.graphNodes[i]).add(plan.capabilities[c]);
  return result;
}
function equal(program,a,b){
  for(const d of program){
    const ar=a.get(d),br=b.get(d);
    if(ar.size!==br.size||[...ar].some(x=>!br.has(x)))return false;
  }
  return true;
}
module.exports={source,plan,decode,equal,MAX_NODES,MAX_CAPABILITIES};

Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
