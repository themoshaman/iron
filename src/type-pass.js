'use strict';
// Serialization and validation only. Type rules are in std/type-pass.iron.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.resolve(__dirname,'../std/type-pass.iron');
const MAX_NODES=48,MAX_TOTAL_NODES=256,MAX_TAPES=24;
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
const kinds=new Set(['literal','var','call','edit','unary','binary','if','block','map','list']);
const childKeys=new Set(['expr','body','result','rules','lets','arg','args','left','right','cond','yes','no','from','writes','items','index','reason','domains']);
const BASE=['','Int','Bool','Text','Decision','Py'];
const GENERIC={'S':-1,'[T]':-2,'[S]':-3,'T':-4};
function encode(t,{signature=false}={}){
  if(signature&&Object.hasOwn(GENERIC,t))return GENERIC[t];
  if(typeof t!=='string'||t.length>64)throw Error('Unsupported type descriptor.');
  let depth=0;
  while(t.startsWith('[')&&t.endsWith(']')){depth++;t=t.slice(1,-1);}
  const base=BASE.indexOf(t);
  if(base<1)throw Error('Malformed concrete type descriptor.');
  return base+depth*8;
}
function decode(t){
  if(!Number.isSafeInteger(t)||t<1||t>253||t%8<1||t%8>5)throw Error('Malformed guest type ID.');
  const dig=Math.floor(t/8),result='['.repeat(dig)+BASE[t%8]+']'.repeat(dig);
  if(result.length>64)throw Error('Guest type descriptor exceeds bound.');
  return result;
}
function tape(root,resolve){
  const operators=[],arities=[],leaves=[],signatures=[],nodes=[],boundary=[],deferred=[];let calls=0;
  function visit(n){
    if(!n||typeof n.type!=='string'||!kinds.has(n.kind)||nodes.length>=MAX_NODES)return false;
    let op,parts=[],leaf=0,sig=[];
    switch(n.kind){
      case 'literal':op='leaf';leaf=encode({number:'Int',boolean:'Bool',string:'Text'}[typeof n.value]);break;
      case 'var':case 'edit':
        op='leaf';leaf=encode(n.type);boundary.push(n);
        if(n.kind==='edit')deferred.push(...n.writes.flatMap(w=>[w.index,w.expr]));
        break;
      case 'call': {
        const signature=resolve(n);
        // GPU's special kernel-name parameter is explicitly a host boundary.
        if(!signature){op='leaf';leaf=encode(n.type);boundary.push(n);deferred.push(...n.args);}
        else {op='call';parts=n.args;sig=signature.map(t=>encode(t,{signature:true}));calls++;}
        break;
      }
      case 'unary':op=n.op==='-'?'neg':n.op==='not'?'not':null;parts=[n.arg];break;
      case 'binary':op=n.op;parts=[n.left,n.right];break;
      case 'if':op='if';parts=[n.cond,n.yes,n.no];break;
      case 'block':op='block';parts=[n.result];deferred.push(...n.lets.map(b=>b.expr));break;
      case 'map':op=n.cond?'map-where':'map';parts=n.cond?[n.from,n.cond,n.body]:[n.from,n.body];break;
      case 'list':
        if(!n.items.length){op='leaf';leaf=encode(n.type);boundary.push(n);}
        else {op='list';parts=n.items;}
        break;
    }
    if(!op||parts.some(p=>!visit(p))||nodes.length>=MAX_NODES)return false;
    operators.push(op);arities.push(parts.length);leaves.push(leaf);signatures.push(sig);nodes.push(n);return true;
  }
  if(!visit(root)||!operators.some(op=>op!=='leaf'))return null;
  return {inputs:{operators,arities,leaves,signatures},nodes,boundary,deferred,calls};
}
function plan(program,resolve=()=>null){
  const tapes=[],seen=new Set();let fallback=0,typedNodes=0,boundaryLeaves=0,signatureCalls=0;
  function visit(n){
    if(!n||typeof n!=='object'||seen.has(n))return;
    seen.add(n);
    if(Array.isArray(n)){for(const v of n)visit(v);return;}
    if(typeof n.type==='string'&&kinds.has(n.kind)){
      const next=tape(n,resolve);
      if(next&&tapes.length<MAX_TAPES&&typedNodes+next.nodes.length<=MAX_TOTAL_NODES){
        tapes.push(next);typedNodes+=next.nodes.length;boundaryLeaves+=next.boundary.length;signatureCalls+=next.calls;
        for(const v of next.deferred)visit(v);
        return;
      }
      // Leaves are already typed by the host resolver and do not constitute an
      // independent guest judgment. Oversized trees can yield eligible children.
      fallback++;
    }
    for(const [k,v] of Object.entries(n))if(childKeys.has(k))visit(v);
  }
  for(const n of program)visit(n);
  return {tapes,typedNodes,boundaryLeaves,signatureCalls,fallback};
}
function verify(tape,types){
  if(!Array.isArray(types)||types.length!==tape.nodes.length)throw Error('Malformed guest type result.');
  const decoded=types.map(decode);
  for(let i=0;i<decoded.length;i++)if(decoded[i]!==tape.nodes[i].type)throw Error('Guest type result disagrees with independent host type checker at tape node '+i+'.');
  return decoded;
}
function commit(tape,types){
  // Actual decoded guest types become the typed nodes consumed by effect,
  // refinement, contract and runtime passes. Never commit an unchecked vector.
  for(let i=0;i<types.length;i++)tape.nodes[i].type=types[i];
}
module.exports={source,plan,verify,commit,MAX_NODES,MAX_TOTAL_NODES,MAX_TAPES};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
