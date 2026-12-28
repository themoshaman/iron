'use strict';
// Structural serialization only: arithmetic interval evaluation is guest-owned.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const loadedSourceSha256=crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex');
const MAX_NODES=48,SOURCE_PATH=path.resolve(__dirname,'../std/refinement-pass.iron');
function source(){const text=fs.readFileSync(SOURCE_PATH,'utf8');return {text,sha256:crypto.createHash('sha256').update(text).digest('hex')};}
const safeRange=r=>Array.isArray(r)&&r.length===2&&r.every(Number.isSafeInteger)&&r[0]<=r[1];
function plan(node,env){
  const ops=[],leaves=[];
  function add(op,value=[0,0,0]) {ops.push(op);leaves.push(value);return ops.length<=MAX_NODES;}
  function walk(n){
    if(n.kind==='literal'&&typeof n.value==='number'&&Number.isSafeInteger(n.value))return add(0,[1,n.value,n.value]);
    if(n.kind==='var'){const raw=env.get(n.name);return add(0,safeRange(raw)?[1,...raw]:[0,0,0]);}
    if(n.kind==='block'&&!n.lets.length)return walk(n.result);
    if(n.kind==='unary'&&n.op==='-')return walk(n.arg)&&add(1);
    if(n.kind==='binary'&&['+','-','*'].includes(n.op))return walk(n.left)&&walk(n.right)&&add({'+':2,'-':3,'*':4}[n.op]);
    return false;
  }
  if(!walk(node))return {eligible:false,reason:ops.length>MAX_NODES?'tape-limit':'unsupported-expression'};
  return {eligible:true,inputs:{ops,leaves},nodes:ops.length};
}
function decode(value){
  if(!Array.isArray(value)||value.length!==1||!Array.isArray(value[0])||value[0].length!==3)throw Error('Malformed IRON interval result.');
  const [state,lo,hi]=value[0];
  if(state===1&&safeRange([lo,hi]))return {range:[lo===0?0:lo,hi===0?0:hi]};
  if((state===0||state===2)&&lo===0&&hi===0)return state===0?{range:null}:{fallback:'arithmetic-envelope'};
  throw Error('Malformed IRON interval state.');
}
module.exports={source,plan,decode,MAX_NODES};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
