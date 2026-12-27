'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Iron=require('./iron');
const SRC=path.resolve(__dirname,'../std/selfhost-types.iron');
const scalar=t=>['Int','Bool','Text'].includes(t);
function tape(n,operators,leaves,expected,boundaries){
  if(!n||!scalar(n.type))return false;
  let op,leaf='';
  if(n.kind==='literal'){op='leaf';leaf={number:'Int',boolean:'Bool',string:'Text'}[typeof n.value];}
  else if(n.kind==='var'||n.kind==='call'){op='leaf';leaf=n.type;boundaries.push(n);}
  else if(n.kind==='unary'&&['-','not'].includes(n.op)){
    op=n.op==='-'?'neg':'not';
    if(!tape(n.arg,operators,leaves,expected,boundaries))return false;
  }else if(n.kind==='binary'&&['+','-','*','/','%','<','<=','>','>=','==','!=','and','or'].includes(n.op)){
    op=n.op;
    if(!tape(n.left,operators,leaves,expected,boundaries)||!tape(n.right,operators,leaves,expected,boundaries))return false;
  }else if(n.kind==='if'&&!n.yes.lets.length&&!n.no.lets.length){
    op='if';
    if(!tape(n.cond,operators,leaves,expected,boundaries)||!tape(n.yes.result,operators,leaves,expected,boundaries)||!tape(n.no.result,operators,leaves,expected,boundaries))return false;
  }else if(n.kind==='block'&&!n.lets.length)return tape(n.result,operators,leaves,expected,boundaries);
  else return false;
  operators.push(op);leaves.push(leaf);expected.push(n.type);return operators.length<=48;
}
function infer(operators,leaves){
  const source=fs.readFileSync(SRC,'utf8');
  const r=Iron.execute(source,{inputs:{operators,leaves}});
  if(r.status!=='ok'||r.checks.some(c=>!c.passed))throw Error('IRON scalar type checker rejected expression: '+JSON.stringify(r.error||r.checks));
  if(r.output.length!==1||!Array.isArray(r.output[0])||r.output[0].length!==operators.length||r.output[0].some(t=>!scalar(t)))throw Error('Malformed IRON scalar types.');
  return {engine:'IRON',types:r.output[0],steps:r.steps,sourceHash:crypto.createHash('sha256').update(source).digest('hex')};
}
function checkExpression(n){
  const operators=[],leaves=[],expected=[],boundaries=[];
  if(!tape(n,operators,leaves,expected,boundaries)||!operators.length)return {eligible:false,reason:'outside-scalar-type-subset'};
  const r=infer(operators,leaves);
  if(JSON.stringify(r.types)!==JSON.stringify(expected))throw Error('IRON scalar type checker diverged from host type checker.');
  return {eligible:true,...r,nodes:operators.length,hostBoundaryLeaves:boundaries.length,boundaries,validatedAgainst:'host-type-checker'};
}
// Check top-level declaration expressions and function bodies. For unsupported
// root or oversized tree explicitly visit available child subexpressions.
function checkProgram(program){
  const out=[];let fallback=0;
  const kinds=new Set(['literal','var','call','unary','binary','if','block','map','list','edit']);
  function visit(n){
    if(!n||typeof n!=='object')return;
    if(Array.isArray(n)){for(const x of n)visit(x);return;}
    if(typeof n.type==='string'&&kinds.has(n.kind)){
      const result=checkExpression(n);
      if(result.eligible){
        out.push(result);
        // Function calls are trusted boundaries, but their argument subexpressions
        // deserve their own independent scalar checks where eligible.
        for(const b of result.boundaries)if(b.kind==='call')visit(b.args);
        return;
      }
      fallback++;
    }
    for(const [name,c] of Object.entries(n))if(['expr','body','result','rules','lets','arg','args','left','right','cond','yes','no','item','from','writes','items'].includes(name))visit(c);
  }
  for(const d of program)visit(d);
  return {engine:'IRON',checkedExpressions:out.length,typedNodes:out.reduce((s,r)=>s+r.nodes,0),
    hostBoundaryLeaves:out.reduce((s,r)=>s+r.hostBoundaryLeaves,0),
    steps:out.reduce((s,r)=>s+r.steps,0),fallback,sourceHash:out[0]?.sourceHash??null};
}
module.exports={infer,checkExpression,checkProgram};
