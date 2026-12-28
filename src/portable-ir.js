'use strict';
// Bounded pure general IRON lowering. The IRON guest computes all instruction
// sequencing, branches, short-circuit jumps, lexical scopes and map segments.
// Host bridge serializes typed AST structure, independently checks exact IR,
// then executes only the verified guest code in a capability-free stack VM.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),I=require('./iron');
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.resolve(__dirname,'../std/portable-ir.iron'),FORMAT='IRON-PORTABLE-IR/1';
const MAX_TREE=128,MAX_CODE=1024,MAX_MODULE=16384,MAX_FUNCTIONS=128,MAX_STATEMENTS=256,MAX_ARTIFACT=2*1024*1024;
const ops=['','and','or','==','!=','in','<','>','<=','>=','+','-','*','/','%'];
const unary=['','not','-'];
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
class PortableFault extends Error{constructor(code,message){super(message);this.code=code;}}
const runtimeNeed=(ok,code,message)=>{if(!ok)throw new PortableFault(code,message);};
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
// Artifact-specific trust boundary: pin the actual loaded frontend and all
// guest source/seed files it consumes, not a late on-disk-only identity.
const compilerModules=['iron','checks','complexity','effect-pass','effect-sparse-pass','bootstrap-guest','type-pass','lexer-pass','parser-pass','resolver-pass','ownership-pass','global-pass','bootstrap-normal-guest'];
compilerModules.push('refinement-pass','semantic-rules');
const compilerResources=['../std/effects.iron','../std/effects-sparse.iron','../std/type-pass.iron','../std/lexer-pass.iron','../std/lexer-wasm.iron','../std/parser-pass.iron','../std/resolver.iron','../std/ownership-pass.iron','../std/global-pass.iron','../evidence/temper/bootstrap-fixed-point/stage2.wasm','../verification/ownership.py','../package.json'];
compilerResources.push('../std/refinement-pass.iron','../std/semantic-rules.iron','portable-semantic-cohort.js');
const loadedModules=Object.fromEntries(compilerModules.map(m=>[m+'.js',require('./'+m).loadedSourceSha256]));
loadedModules['portable-ir.js']=loadedSourceSha256;
const allFiles=[...Object.keys(loadedModules),...compilerResources,'../std/portable-ir.iron'];
const files=()=>Object.fromEntries(allFiles.map(f=>[f,sha(fs.readFileSync(path.join(__dirname,f)))]));
const loadedFiles=files();
function stable(){
 for(const [f,h] of Object.entries(loadedModules))need(typeof h==='string'&&loadedFiles[f]===h,'Loaded portable IR compiler changed before import; restart.');
 need(same(files(),loadedFiles),'Loaded portable IR compiler or guest changed; restart.');
 return sha(JSON.stringify({files:loadedFiles,version:I.version}));
}
const supportedType=t=>typeof t==='string'&&/^(?:\[)*(?:Int|Bool|Text|Decision)(?:\])*$/u.test(t);
function pools(){
 const names=[],constants=[],nameMap=new Map(),constantMap=new Map();
 const intern=(list,map,key,value)=>{if(!map.has(key)){map.set(key,list.length);list.push(value);}return map.get(key);};
 const ck=v=>typeof v+':'+JSON.stringify(v);
 return {names,constants,name:v=>intern(names,nameMap,v,v),constant:v=>intern(constants,constantMap,ck(v),v),
  existingName:v=>nameMap.get(v),existingConstant:v=>constantMap.get(ck(v))};
}
function serialize(n,p,fragment=null){
 const nodes=[];
 function visit(x){
  if(fragment&&x!==n){const id=fragment(x);nodes.push([11,id]);need(nodes.length<MAX_TREE,'Portable IR fragment fanout exceeds bound.');return nodes.length-1;}
  need(x&&nodes.length<MAX_TREE,'Portable IR expression outside bounded AST envelope.');
  let row;
  switch(x.kind){
   case 'literal':need(['number','boolean','string'].includes(typeof x.value),'Unsupported portable literal.');row=[1,p.constant(x.value)];break;
   case 'var':row=[2,p.name(x.name)];break;
   case 'unary':row=[3,unary.indexOf(x.op),visit(x.arg)];break;
   case 'binary':row=[4,ops.indexOf(x.op),visit(x.left),visit(x.right)];break;
   case 'call':need(!x.operation,'Portable IR cannot lower host operations.');row=[5,p.name(x.name),...x.args.map(visit)];break;
   case 'list':row=[6,...x.items.map(visit)];break;
   case 'if':row=[7,visit(x.cond),visit(x.yes),visit(x.no)];break;
   case 'block':row=[8,...x.lets.map(visit),visit(x.result)];break;
   case 'let':row=[9,p.name(x.name),x.moved?p.name(x.moved.value):-1,visit(x.expr)];break;
   case 'map':row=[10,p.name(x.item.value),visit(x.from),x.cond?visit(x.cond):-1,visit(x.body)];break;
   case 'edit':row=[12,p.name(x.original.value),...x.writes.map(w=>visit({kind:'portable-write',index:w.index,expr:w.expr}))];break;
   case 'portable-write':row=[13,visit(x.index),visit(x.expr)];break;
   case 'portable-gate':row=[14,p.name(x.name),...x.rules.map(r=>visit({kind:'portable-rule',line:r.pos.line,cond:r.cond,reason:r.reason}))];break;
   case 'portable-rule':row=[15,x.line,visit(x.cond),visit(x.reason)];break;
   case 'portable-verify':row=[16,visit(x.body),...x.domains.flatMap(d=>[p.name(d.name),visit(d.expr)])];break;
   default:throw Error('Unsupported portable IR expression: '+x.kind+'.');
  }
  need(nodes.length<MAX_TREE,'Portable IR expression outside bounded AST envelope.');
  nodes.push(row);return nodes.length-1;
 }
 visit(n);return nodes;
}
// Independent recursive AST compiler, not guest tape execution.
function oracle(n,p){
 const recur=x=>oracle(x,p),name=p.existingName,constant=p.existingConstant;
 switch(n.kind){
  case 'literal':return [[1,constant(n.value)]];
  case 'var':return [[2,name(n.name)]];
  case 'unary':return [...recur(n.arg),[3,unary.indexOf(n.op)]];
  case 'binary':{
   const left=recur(n.left),right=recur(n.right);
   if(n.op==='and'||n.op==='or')return [...left,[n.op==='and'?9:10,right.length+1],...right,[15]];
   return [...left,...right,[4,ops.indexOf(n.op)]];
  }
  case 'call':return [...n.args.flatMap(recur),[5,name(n.name),n.args.length]];
  case 'list':return [...n.items.flatMap(recur),[6,n.items.length]];
  case 'block':return [[7],...n.lets.flatMap(recur),...recur(n.result),[8]];
  case 'let':return [...recur(n.expr),[13,name(n.name),n.moved?name(n.moved.value):-1]];
  case 'if':{
   const yes=recur(n.yes),no=recur(n.no);
   return [...recur(n.cond),[11,yes.length+1],...yes,[12,no.length],...no];
  }
  case 'map':{
   const cond=n.cond?recur(n.cond):[],body=recur(n.body);
   return [...recur(n.from),[14,name(n.item.value),cond.length,body.length],...cond,...body];
  }
  case 'edit':return [[16,name(n.original.value)],...n.writes.flatMap(w=>[...recur(w.index),[17],...recur(w.expr),[22]]),[23]];
  case 'portable-write':return [...recur(n.index),[17],...recur(n.expr),[22]];
  case 'portable-gate':return [[18,name(n.name)],...n.rules.flatMap(r=>{const reason=recur(r.reason);return [...recur(r.cond),[19,reason.length+1],...reason,[20,r.pos.line]];}),[21]];
  case 'portable-rule':{const reason=recur(n.reason);return [...recur(n.cond),[19,reason.length+1],...reason,[20,n.line]];}
  case 'portable-verify':{const code=recur(n.body);return [...n.domains.flatMap(d=>recur(d.expr)),[24,n.domains.length,code.length,...n.domains.map(d=>name(d.name))],...code];}
  default:throw Error('Unsupported independent portable AST oracle.');
 }
}
let guestState,semanticStageActive=false;
function withSemanticStage(fn){need(!semanticStageActive,"Semantic stage nested.");semanticStageActive=true;try{return fn();}finally{semanticStageActive=false;}}
function interpreted(guestSource,inputs){
 need(!semanticStageActive,"Ordinary interpreter entry forbidden in semantic stage.");
 if(!guestState||guestState.sha256!==guestSource.sha256)guestState={sha256:guestSource.sha256,session:I.session()};
 return guestState.session.execute(guestSource.text,{inputs});
}
function countNodes(n){
 const children=x=>{
  switch(x.kind){
   case 'literal':case 'var':return [];
   case 'unary':return [x.arg];case 'binary':return [x.left,x.right];
   case 'call':return x.args;case 'list':return x.items;
   case 'if':return [x.cond,x.yes,x.no];case 'block':return [...x.lets,x.result];
   case 'let':return [x.expr];case 'map':return [x.from,...(x.cond?[x.cond]:[]),x.body];
   case 'edit':return x.writes.map(w=>({kind:'portable-write',index:w.index,expr:w.expr}));
   case 'portable-write':return [x.index,x.expr];
   case 'portable-gate':return x.rules.map(r=>({kind:'portable-rule',line:r.pos.line,cond:r.cond,reason:r.reason}));
   case 'portable-rule':return [x.cond,x.reason];
   case 'portable-verify':return [...x.domains.map(d=>d.expr),x.body];
   default:throw Error('Unsupported portable IR expression: '+x.kind+'.');
  }
 };
 const visit=x=>1+children(x).reduce((n,c)=>n+visit(c),0);return visit(n);
}
function lower(ast,p,guestSource,engine=interpreted){
 const nodesCount=countNodes(ast),fragments=[];let tapes=1,steps=0;
 // Partition only AST structure. Each fragment is itself lowered by the
 // same IRON guest; host never supplies an instruction fragment of its own.
 const nodes=serialize(ast,p,nodesCount>MAX_TREE?child=>{
  const part=lower(child,p,guestSource,engine);tapes+=part.tapes;steps+=part.steps;fragments.push(part.code);return fragments.length-1;
 }:null);
 const r=engine(guestSource,{nodes,fragments});
 need(r.status==='ok'&&r.checks.length===2&&r.checks.every(c=>c.passed)&&r.output.length===1,'IRON portable lowering withheld: '+JSON.stringify(r.error||r.checks));
 const code=r.output[0],shape={1:2,2:2,3:2,4:2,5:3,6:2,7:1,8:1,9:2,10:2,11:2,12:2,13:3,14:4,15:1,16:2,17:1,18:2,19:2,20:2,21:1,22:1,23:1};
 need(Array.isArray(code)&&code.length>0&&code.length<=MAX_CODE&&code.every(row=>Array.isArray(row)&&(row[0]===24?row.length>=4&&row[1]>0&&row.length===row[1]+3&&row[2]>0:row.length===shape[row[0]])&&row.every(Number.isSafeInteger)),'Malformed IRON portable instructions.');
 need(same(code,oracle(ast,p)),'IRON portable lowering disagrees with independent AST oracle.');
 return {code,nodes:nodesCount,steps:steps+r.steps,tapes};
}
function compileWith(sourceText,engine=interpreted){
 need(!semanticStageActive,"Ordinary compiler entry forbidden in semantic stage.");
 need(typeof sourceText==='string'&&sourceText.length<=I.limits.source,'Portable IR source exceeds bound.');
 const compilerSha256=stable(),checked=I.compile(sourceText),g=module.exports.source();
 need(g.sha256===loadedFiles['../std/portable-ir.iron'],'Portable lowering source identity mismatch.');
 need(!Object.values(checked.effects).some(row=>row.length),'Portable IR supports only pure source; no host capabilities.');
 return assemble(checked.program,sourceText,g,compilerSha256,engine);
}
function assemble(program,sourceText,g,compilerSha256,engine){
 const p=pools(),functions=[],statements=[];let codeCount=0,nodes=0,tapes=0;
 function instructions(n){
  const r=lower(n,p,g,engine);codeCount+=r.code.length;nodes+=r.nodes;tapes+=r.tapes;
  need(codeCount<=MAX_MODULE,'Portable IR module instruction bound exceeded.');
  return r.code;
 }
 for(const d of program){
  if(d.kind==='mode')continue;
  if(d.kind==='fn'||d.kind==='kernel'||d.kind==='gate'){
   need(functions.length<MAX_FUNCTIONS,'Portable IR function bound exceeded.');
   need(supportedType(d.type)&&d.args.every(a=>supportedType(a.type)),'Unsupported portable function type.');
   functions.push({name:p.name(d.name),args:d.args.map(a=>({name:p.name(a.name),type:a.type,bounds:a.bounds??null})),
    type:d.type,bounds:d.bounds??null,code:instructions(d.kind==='gate'?{kind:'portable-gate',name:d.name,rules:d.rules}:d.body),
    ...(d.ensures?.length?{ensures:d.ensures.map(c=>({left:c.left,op:c.op,right:c.right}))}:{}),...(d.budgets?{budgets:d.budgets}:{})});
   continue;
  }
  need(statements.length<MAX_STATEMENTS,'Portable IR statement bound exceeded.');
  if(d.kind==='input'){need(supportedType(d.type)&&!d.type.includes('Decision'),'Unsupported portable input type.');statements.push({kind:'input',name:p.name(d.name),type:d.type,bounds:d.bounds??null,code:d.expr?instructions(d.expr):null});}
  else if(d.kind==='let')statements.push({kind:'let',name:p.name(d.name),moved:d.moved?p.name(d.moved.value):-1,code:instructions(d.expr)});
  else if(d.kind==='emit'||d.kind==='guard')statements.push({kind:d.kind,...(d.kind==='guard'?{line:d.pos.line}:{}),code:instructions(d.expr)});
  else if(d.kind==='verify')statements.push({kind:'verify',label:d.label,line:d.pos.line,...(d.domains.length?{quantified:true}:{}),code:instructions(d.domains.length?{kind:'portable-verify',domains:d.domains,body:d.body}:d.body)});
  else throw Error('Unsupported portable IR declaration: '+d.kind+'. No host fallback.');
 }
 const artifact={format:FORMAT,source:sourceText,sourceSha256:sha(Buffer.from(sourceText,'utf8')),lowerSourceSha256:g.sha256,
  lowerBridgeSha256:loadedSourceSha256,compilerSha256,names:p.names,constants:p.constants,functions,statements,
  lowering:{engine:'IRON',validatedAgainst:'independent-host-AST',nodes,instructions:codeCount,tapes}};
 need(Buffer.byteLength(JSON.stringify(artifact))<=MAX_ARTIFACT,'Portable IR artifact too large.');stable();
 return artifact;
}
function compile(sourceText){return compileWith(sourceText);}
function checkBound(value,bounds){if(bounds)runtimeNeed(Number.isSafeInteger(value)&&value>=bounds[0]&&value<=bounds[1],'REFINEMENT','Portable IR bound violated.');return value;}
// Fixed-source compiler-build profile only; never accepted by public run.
const COHORT_PARSER_PROFILE=Object.freeze({data:3000000,depth:I.limits.depth,steps:I.limits.steps*4});
function vm(artifact,inputs,privateProfile=null){
 need(privateProfile===null||privateProfile===COHORT_PARSER_PROFILE,'Invalid private compiler-build profile.');
 const names=artifact.names,constants=artifact.constants,funcs=new Map(artifact.functions.map(f=>[f.name,f]));
 const checks=[],gates=[],output=[],pending=[],guards=[],env=new Map(),sizes=new WeakMap();
 const dataLimit=privateProfile?.data??I.limits.data,depthLimit=privateProfile?.depth??I.limits.depth,stepLimit=privateProfile?.steps??I.limits.steps*4;
 let steps=0,remaining=dataLimit,depth=0,maxDepth=0,outputLeft=I.limits.output,cases=0;
 function size(v){
  if(typeof v==='string')return 2+v.length;
  if(Array.isArray(v)){if(!sizes.has(v))sizes.set(v,2+v.reduce((n,x)=>n+size(x)+1,0));return sizes.get(v);}
  if(v&&typeof v==='object'&&typeof v.gate==='string'&&Array.isArray(v.reasons)){if(!sizes.has(v))sizes.set(v,60+size(v.gate)+size(v.reasons));return sizes.get(v);}
  return 16;
 }
 function charge(v){if(typeof v==='number'){runtimeNeed(Number.isSafeInteger(v),'RANGE','Portable IR integer overflow.');v=v===0?0:v;}
  if(typeof v==='string')runtimeNeed(v.length<=I.limits.text,'LIMIT','Portable IR text limit.');
  if(Array.isArray(v))runtimeNeed(v.length<=I.limits.list,'LIMIT','Portable IR list limit.');
  remaining-=size(v);runtimeNeed(remaining>=0,'LIMIT','Portable IR value budget exceeded.');return v;}
 function input(v,t){
  if(t.startsWith('[')&&t.endsWith(']')){runtimeNeed(Array.isArray(v),'INPUT','Portable IR input list.');runtimeNeed(v.length<=I.limits.list,'LIMIT','Portable IR input list limit.');return charge(v.map(x=>input(x,t.slice(1,-1))));}
  runtimeNeed(t==='Int'?Number.isSafeInteger(v):t==='Bool'?typeof v==='boolean':t==='Text'?typeof v==='string':false,'INPUT','Portable IR input type.');
  return charge(v);
 }
 function builtin(name,args){
  const [a,b]=args;
  switch(name){
   case 'number':runtimeNeed(/^-?(0|[1-9][0-9]*)$/.test(a.trim())&&Number.isSafeInteger(Number(a)),'NUMBER','Portable IR decimal integer.');return Number(a);
   case 'trimEnd':return charge(a.trimEnd());case 'width':case 'len':return a.length;case 'starts':return a.startsWith(b);
   case 'unique':return Array.from(new Set(a));case 'sum':return a.reduce((x,y)=>charge(x+y),0);
   case 'all':return a.every(Boolean);case 'any':return a.some(Boolean);
   case 'at':runtimeNeed(b>=0&&b<a.length,'INDEX','Portable IR index.');return a[b];
   case 'range':runtimeNeed(b-a<=I.limits.list,'LIMIT','Portable IR range limit.');return Array.from({length:Math.max(0,b-a)},(_,i)=>a+i);
   case 'join':runtimeNeed(a.length<=1||b.length*(a.length-1)<=I.limits.text,'LIMIT','Portable IR joined text limit.');return a.join(b);
   case 'min':return Math.min(a,b);case 'max':return Math.max(a,b);case 'abs':return Math.abs(a);case 'str':return String(a);case 'allowed':return a.allowed;case 'reasons':return a.reasons;
   default:throw Error('Unsupported portable builtin '+name+'.');
  }
 }
 function binary(op,a,b){
  switch(ops[op]){
   case '==':return a===b;case '!=':return a!==b;case 'in':return b.includes(a);
   case '<':return a<b;case '>':return a>b;case '<=':return a<=b;case '>=':return a>=b;
   case '+':return Array.isArray(a)?a.concat(b):a+b;case '-':return a-b;case '*':return a*b;
   case '/':case '%':runtimeNeed(b!==0,'ZERO','Portable IR division by zero.');return ops[op]==='/'?Math.trunc(a/b):a%b;
   default:throw Error('Unsupported portable binary opcode.');
  }
 }
 function call(name,args){
  if(!funcs.has(name))return charge(builtin(names[name],args));
  const f=funcs.get(name);
  runtimeNeed(++depth<=depthLimit,'LIMIT','Portable IR call bound.');need(f.args.length===args.length,'Portable IR call arity.');maxDepth=Math.max(maxDepth,depth);
  const local=new Map(f.args.map((a,i)=>[a.name,checkBound(args[i],a.bounds)]));
  try{
   const result=checkBound(segment(f.code,0,f.code.length,local),f.bounds);
   const term=t=>{if(Object.hasOwn(t,'constant'))return t.constant;const value=t.name==='output'?result:args[f.args.findIndex(a=>names[a.name]===t.name)];return t.length?value.length:value;};
   for(const c of f.ensures||[])need(binary(ops.indexOf(c.op),term(c.left),term(c.right))===true,'Portable IR proved postcondition violated.');
   return result;
  }finally{depth--;}
 }
 function segment(code,start,end,local){
  const stack=[],scopes=[local];
  const current=()=>scopes.at(-1),pop=()=>{need(stack.length>0,'Portable IR stack underflow.');return stack.pop();};
  const args=n=>{need(n>=0&&n<=stack.length,'Portable IR argument underflow.');return n?stack.splice(stack.length-n,n):[];};
  let pc=start;
  while(pc<end){
   runtimeNeed(++steps<=stepLimit,'LIMIT','Portable IR instruction budget exceeded.');
   const [op,a,b,c]=code[pc++];
   switch(op){
    case 1:stack.push(constants[a]);break;
    case 2:need(current().has(a),'Portable IR unknown binding.');stack.push(current().get(a));break;
    case 3:{const x=pop();stack.push(a===1?!x:charge(-x));break;}
    case 4:{const rhs=pop(),lhs=pop();stack.push(charge(binary(a,lhs,rhs)));break;}
    case 5:stack.push(call(a,args(b)));break;
    case 6:stack.push(charge(args(a)));break;
    case 7:scopes.push(new Map(current()));break;
    case 8:need(scopes.length>1,'Portable IR scope underflow.');scopes.pop();break;
    case 9:case 10:{const v=pop();const skip=op===9?!v:v;if(skip){stack.push(charge(v));pc+=a;}break;}
    case 11:if(!pop())pc+=a;break;
    case 12:pc+=a;break;
    case 13:{const v=pop();if(b!==-1)current().delete(b);current().set(a,v);break;}
    case 14:{
     const list=pop(),result=[],mapEnv=new Map(current()),condStart=pc,bodyStart=pc+b,after=bodyStart+c;
     need(Array.isArray(list)&&after<=end&&c>0,'Malformed portable comprehension.');
     for(const x of list){mapEnv.set(a,x);if(b===0||segment(code,condStart,bodyStart,mapEnv))result.push(segment(code,bodyStart,after,mapEnv));}
     stack.push(charge(result));pc=after;break;
    }
    case 15:stack.push(charge(pop()));break;
    case 16:{const original=current().get(a);need(Array.isArray(original),'Portable IR edit expects list.');stack.push(original.slice());break;}
    case 17:{const index=stack.at(-1),owned=stack.at(-2);runtimeNeed(Array.isArray(owned)&&Number.isSafeInteger(index)&&index>=0&&index<owned.length,'INDEX','Portable IR edit index.');break;}
    case 18:stack.push({gate:names[a],reasons:[]});break;
    case 19:if(pop())pc+=a;break;
    case 20:{const why=pop(),gate=stack.at(-1);need(typeof why==='string'&&gate&&Array.isArray(gate.reasons),'Malformed portable gate reason.');gate.reasons.push(why.trim()?why:'Rule failed at line '+a);break;}
    case 21:{const gate=pop();charge(gate.reasons);stack.push(charge({gate:gate.gate,allowed:!gate.reasons.length,reasons:gate.reasons}));break;}
    case 22:{const value=pop(),index=pop(),owned=stack.at(-1);owned[index]=value;break;}
    case 23:stack.push(charge(pop()));break;
    case 24:{
     const domains=args(a),ids=code[pc-1].slice(3),local=new Map(current()),after=pc+b;
     need(ids.length===a&&after<=end&&b>0,'Malformed portable verification.');
     let total=1;for(const domain of domains){runtimeNeed(Array.isArray(domain)&&domain.length>0,'EMPTY','Empty portable verification domain.');total*=domain.length;runtimeNeed(Number.isSafeInteger(total)&&total+cases<=I.limits.cases,'LIMIT','Portable verification case cap.');}
     cases+=total;const row={passed:false,cases:0,total};
     for(let i=0;i<total;i++){
      let index=i;for(let j=domains.length-1;j>=0;j--){local.set(ids[j],domains[j][index%domains[j].length]);index=Math.floor(index/domains[j].length);}
      row.cases++;if(!segment(code,pc,after,local)){row.witness=Object.fromEntries(ids.map(id=>[names[id],local.get(id)]));break;}
     }
     if(!row.witness)row.passed=true;stack.push(row);pc=after;break;
    }
    default:throw Error('Unknown portable instruction.');
   }
   need(pc<=end,'Portable IR branch outside segment.');
  }
  need(stack.length===1&&scopes.length===1,'Portable IR stack/scope imbalance.');return pop();
 }
 runtimeNeed(inputs&&typeof inputs==='object'&&!Array.isArray(inputs),'INPUT','Portable IR inputs must be an object.');
 const finish=status=>({status,checks,gates,output:status==='ok'?output:[],steps,...(privateProfile?{resourceUsage:{steps,dataCharged:dataLimit-remaining,maxDepth}}:{})});
 const expected=new Set(artifact.statements.filter(d=>d.kind==='input').map(d=>names[d.name]));
 for(const k of Object.keys(inputs))runtimeNeed(expected.has(k),'INPUT','Unexpected portable input '+k+'.');
 for(const d of artifact.statements){
  const evalCode=(code,local=env)=>segment(code,0,code.length,local);
  if(d.kind==='input'){const has=Object.hasOwn(inputs,names[d.name]);runtimeNeed(has||d.code!==null,'INPUT','Missing portable input.');const value=has?input(inputs[names[d.name]],d.type):evalCode(d.code);env.set(d.name,checkBound(value,d.bounds));}
  else if(d.kind==='let'){const v=evalCode(d.code);if(d.moved!==-1)env.delete(d.moved);env.set(d.name,v);}
  else if(d.kind==='verify'){
   const v=evalCode(d.code);let row;
   if(d.quantified)row={name:d.label,line:d.line,passed:v.passed,cases:v.cases,total:v.total,...(v.witness?{witness:v.witness}:{})};
   else {runtimeNeed(++cases<=I.limits.cases,'LIMIT','Portable verification case cap.');row={name:d.label,line:d.line,passed:v,cases:1,total:1,...(!v?{witness:{}}:{})};}
   checks.push(row);if(!row.passed)return finish('failed');
  }
  else if(d.kind==='guard')guards.push({code:d.code,line:d.line,env:new Map(env)});
  else pending.push({code:d.code,env:new Map(env)});
 }
 for(const g of guards){const decision=charge(segment(g.code,0,g.code.length,g.env));gates.push({...decision,line:g.line});}
 if(gates.some(g=>!g.allowed))return finish('withheld');
 for(const e of pending){const v=segment(e.code,0,e.code.length,e.env);outputLeft-=JSON.stringify(v).length;runtimeNeed(outputLeft>=0,'LIMIT','Portable IR output too large.');output.push(v);}
 return finish('ok');
}
function run(artifact,inputs={}){
 need(artifact&&artifact.format===FORMAT&&typeof artifact.source==='string','Malformed portable IR artifact.');
 need(Buffer.byteLength(JSON.stringify(artifact))<=MAX_ARTIFACT,'Portable IR artifact exceeds bound.');
 const rebuilt=compile(artifact.source);
 need(same(artifact,rebuilt),'Portable IR artifact failed exact independently checked rebuild.');
 const reference=I.execute(rebuilt.source,{inputs});
 if(reference.status==='error'){
  // Execute only independently verified pure bytecode, but never release
  // output on an incumbent error. Exact source coordinates remain the host
  // diagnostic; a dynamic refusal code is compared independently when available.
  let portableErrorCode=null;try{vm(rebuilt,inputs);}catch(err){if(err instanceof PortableFault)portableErrorCode=err.code;}
  stable();return {status:'withheld',referenceStatus:reference.status,error:reference.error??null,checks:reference.checks,gates:reference.gates,output:[],
   errorParity:portableErrorCode&&portableErrorCode===reference.error?.code?'code-matched':'reference-only',portableErrorCode};
 }
 const actual=vm(rebuilt,inputs);
 need(actual.status===reference.status&&same(actual.output,reference.output)&&same(actual.checks,reference.checks)&&same(actual.gates,reference.gates),'Portable IR VM disagrees with independent ordinary interpreter.');stable();
 if(actual.status!=='ok')return {status:'withheld',referenceStatus:actual.status,error:null,checks:actual.checks,gates:actual.gates,output:[],validatedAgainst:'ordinary-interpreter'};
 return {status:'ok',artifactSha256:sha(JSON.stringify(rebuilt)),engine:'IRON-lowered-portable-IR',validatedAgainst:'ordinary-interpreter',checks:actual.checks,gates:actual.gates,output:actual.output,steps:actual.steps,lowering:rebuilt.lowering};
}
function bootstrap(directory=null){
 const g=module.exports.source(),seed=compile(g.text),artifacts=[seed];
 for(let i=0;i<2;i++){
  const prior=artifacts.at(-1);
  const engine=(_source,inputs)=>({status:'ok',...vm(prior,inputs)});
  artifacts.push(compileWith(g.text,engine));
 }
 const digests=artifacts.map(x=>sha(JSON.stringify(x)));
 need(digests.every(x=>x===digests[0]),'Portable lowering pass self-application diverged.');stable();
 const receipt={status:'verified-portable-lowering-pass-fixed-point',sourceSha256:g.sha256,stages:digests.map((sha256,i)=>({stage:i+1,sha256,bytes:Buffer.byteLength(JSON.stringify(artifacts[i]))})),exactByteEquality:true,fullCompilerSelfHosted:false,hostBoundaries:['typed AST serialization','independent host AST oracle','pure stack VM','source parser and semantic checker']};
 if(directory!==null){fs.mkdirSync(directory);for(let i=0;i<3;i++){const dest=path.join(directory,'stage'+(i+1)+'.json');fs.writeFileSync(dest,JSON.stringify(artifacts[i]),{flag:'wx'});need(sha(fs.readFileSync(dest))===digests[i],'Portable bootstrap stage write mismatch.');}fs.writeFileSync(path.join(directory,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});}
 return receipt;
}
// Fixed sample, not a general trust bypass. Prepare five verified artifacts
// with the ordinary compiler, then run them as precompiled VM code only.
// The final ordinary compile/execute is an independent post-stage oracle.
function pipeline(){
 const names=['lexer-pass','parser-pass','type-pass','effects','portable-ir'];
 const artifacts=Object.fromEntries(names.map(n=>[n,compile(fs.readFileSync(path.join(__dirname,'../std',n+'.iron'),'utf8'))]));
 const raw='fn twice(x:Int)->Int{x*2} fn next(x:Int)->Int{twice(x)+1} emit [next(3),next(4)]';
 const L=require('./lexer-pass'),G=require('./parser-pass'),g=module.exports.source(),identity=stable();
 const stage=()=>{
  const lex=vm(artifacts['lexer-pass'],L.input(raw)),decoded=L.decode(raw,lex.output[0]);
  need(!decoded.error,'Precompiled lexer rejected sample.');
  const parse=vm(artifacts['parser-pass'],G.input(decoded.tokens)),ast=G.decode(decoded.tokens,parse.output[0]);
  need(ast.accepted,'Precompiled parser rejected sample.');
  const fns=ast.program.filter(d=>d.kind==='fn'),signatures=new Map(fns.map(d=>[d.name,[...d.args.map(a=>a.type),d.type]]));
  const types={Int:1,Bool:2,Text:3,'[Int]':9};
  const tape=(root,vars)=>{
   const operators=[],arities=[],leaves=[],signaturesIn=[],nodes=[];
   function visit(n){
    let op,children=[],leaf=0,sig=[];
    switch(n.kind){
     case 'literal':op='leaf';leaf=typeof n.value==='number'?1:typeof n.value==='boolean'?2:3;break;
     case 'var':op='leaf';leaf=types[vars.get(n.name)];break;
     case 'binary':op=n.op;children=[n.left,n.right];break;
     case 'call':op='call';children=n.args;sig=signatures.get(n.name).map(t=>types[t]);break;
     case 'list':op='list';children=n.items;break;
     case 'block':need(!n.lets.length,'Unexpected fixed pipeline local.');op='block';children=[n.result];break;
     default:throw Error('Unexpected fixed pipeline AST node.');
    }
    children.forEach(visit);operators.push(op);arities.push(children.length);leaves.push(leaf);signaturesIn.push(sig);nodes.push(n);
   }
   visit(root);return {inputs:{operators,arities,leaves,signatures:signaturesIn},nodes};
  };
  const typeRows=[];
  for(const d of ast.program){
   const vars=new Map(d.kind==='fn'?d.args.map(a=>[a.name,a.type]):[]),t=tape(d.kind==='fn'?d.body:d.expr,vars);
   const r=vm(artifacts['type-pass'],t.inputs),judgments=r.output[0],expected=d.kind==='fn'?types[d.type]:9;
   need(judgments.length===t.nodes.length&&judgments.at(-1)===expected,'Precompiled type judgment disagrees with fixed sample contract.');
   for(let i=0;i<t.nodes.length;i++){const type=Object.keys(types).find(k=>types[k]===judgments[i]);need(type,'Unexpected sample type ID.');t.nodes[i].type=type;}
   typeRows.push(judgments);
  }
  const calls=Array(fns.length*fns.length).fill(false),direct=Array(fns.length).fill(false);
  function edges(n,from){
   if(n.kind==='call'){const to=fns.findIndex(f=>f.name===n.name);need(to>=0,'Unexpected fixed sample call.');calls[from*fns.length+to]=true;n.args.forEach(c=>edges(c,from));}
   else if(n.kind==='block')edges(n.result,from);
   else if(n.kind==='binary'){edges(n.left,from);edges(n.right,from);}
  }
  fns.forEach((f,i)=>edges(f.body,i));
  const effect=vm(artifacts.effects,{nodes:fns.length,capabilities:1,calls,direct});
  need(same(effect.output,[direct]),'Unexpected sample effect closure.');
  const engine=(_source,inputs)=>({status:'ok',...vm(artifacts['portable-ir'],inputs)});
  const candidate=assemble(ast.program,raw,g,identity,engine),result=vm(candidate,{});
  return {candidate,result,lexTokens:decoded.tokens.length,parseRows:parse.output[0].length-1,typeRows,effectRows:effect.output[0],calls};
 };
 const r=stage(); // No I.compile/I.execute inside the above precompiled stage.
 const oracleArtifact=compile(raw),reference=I.execute(raw);
 need(same(r.candidate,oracleArtifact)&&reference.status==='ok'&&same(r.result.output,reference.output),'Precompiled pipeline failed independent post-stage oracle.');
 return {status:'verified-precompiled-portable-pipeline',source:raw,preparedArtifacts:Object.fromEntries(names.map(n=>[n,sha(JSON.stringify(artifacts[n]))])),
  lexTokens:r.lexTokens,parseRows:r.parseRows,typeRows:r.typeRows,effectRows:r.effectRows,calls:r.calls,lowering:r.candidate.lowering,
  artifactSha256:sha(JSON.stringify(r.candidate)),output:r.result.output,ordinaryCompilerCallsInsideStage:0,
  validatedAgainst:'ordinary-compiler-exact-artifact-and-output',fullCompilerSelfHosted:false,
  hostBoundaries:['prior checked artifact preparation','UTF16/token/AST representation bridge','fixed sample signature and call-graph serialization','pure stack VM','independent lowerer oracle and final ordinary compiler validation']};
}
// Fixed cohort only. No source, artifact, resource or profile can be supplied
// to this command. The normal streaming grammar is changed only in memory,
// at its pinned window bound; the ordinary compiler and public VM stay at
// their existing resource envelopes.
const COHORT_PINS=Object.freeze({
 'parser-bootstrap':'91f1a8726d78d209b72e3574ebb3d72e198c453fd5668b795ca5e707977e8103',
 'lexer-pass':'6957035dd49ff40063e647ac27f3d4a63be25a0c9d749c4dff4d53288e0e42b6',
 'type-pass':'70c19fcbf0d669735bcdcc6a2d7063c03066bd09c9ec8ffdd5fd35c1592aa47f',
 'effects':'d934fa9fc8720a3ea21c6563f50382a5caf166122e417a95b5d2e29d128dff86',
 'refinement-pass':'3ad9ac621add7013a00dc58c32de4870edf6ed5a2240032f08a62418e46354db',
 'portable-ir':'dfcd3a3f5d28ce01f8600da294861f2e4690bdca6deaa35d4c157f1a64c4872d'
});
const NORMAL_PARSER_PIN='6837ff0be1dd15f0627f45d872cd24f574fcc3d3315f1afacb2a39456f5a8bb9';
// Companion evidence: the existing import-free Gatebreak scalar stages
// each compile six raw/scalar guests. This is not the portable cohort.
const RAW_SCALAR_PINS=Object.freeze({
 'lexer-wasm':{sha256:'d4ba9fc30cfa2a0b7e92adb13945e9a60ba91081160b4f5df02a9f1aeaad37ee',profile:'raw'},
 'effects-sparse':{sha256:'6ba30cd5e28849f3368cf862ba5239e4bd0702891fe6cb38d4ffaa091305602d',profile:'raw'},
 'resolver':{sha256:'4a249fefa71f85691eef8cb99a1077e9d3269d558c502855cb1b9ab7a39f2d62',profile:'checked-scalar'},
 'ownership-pass':{sha256:'25bd246cf892580040d8c195a6ebb930a3e22867475309a51da96c477f5bfe2a',profile:'checked-scalar'},
 'global-pass':{sha256:'99dcafc25fdc0e4f16f1c701008126bb8371014ecb22354310739b3e2c6d2c1c',profile:'checked-scalar'},
 'semantic-rules':{sha256:'67391c74c64918123e71ed83620a95688499709779335a1c417980d29ba0d096',profile:'checked-scalar'}
});
function rawScalarCompanion(){
 const compilerPin='974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774',raw=require('./bootstrap-guest').compileWith,normal=require('./bootstrap-normal-guest').compileNormalWith;
 const inputs=Object.fromEntries(Object.keys(RAW_SCALAR_PINS).map(n=>[n,new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(path.join(__dirname,'../std',n+'.iron')))]));
 for(const [n,s] of Object.entries(inputs))need(sha(s)===RAW_SCALAR_PINS[n].sha256,'Fixed raw/scalar companion source changed: '+n+'.');
 const stages=[],artifacts=[];
 for(let i=1;i<=3;i++){
  const compiler=fs.readFileSync(path.join(__dirname,'../evidence/temper/bootstrap-fixed-point','stage'+i+'.wasm'));
  need(sha(compiler)===compilerPin&&WebAssembly.Module.imports(new WebAssembly.Module(compiler)).length===0,'Pinned Gatebreak companion stage changed.');
  const generated={},components={};
  for(const [name,sourceText] of Object.entries(inputs)){
   const profile=RAW_SCALAR_PINS[name].profile,bytes=(profile==='raw'?raw:normal)(compiler,sourceText),module=new WebAssembly.Module(bytes);
   need(WebAssembly.Module.imports(module).length===0,'Unexpected companion guest imports.');
   if(i>1)need(bytes.equals(artifacts[0][name]),'Companion '+name+' binary differs from stage1.');
   generated[name]=bytes;components[name]={profile,sha256:sha(bytes),bytes:bytes.length,imports:[],exports:WebAssembly.Module.exports(module)};
  }
  artifacts.push(generated);stages.push({stage:i,compilerSha256:compilerPin,components});
 }
 return {artifacts,receipt:{status:'verified-companion-raw-checked-scalar-binaries',sourcePins:RAW_SCALAR_PINS,stages,exactByteEquality:true,hostParserOrCodegenInvoked:false,fullCompilerSelfHosted:false}};
}
function cohort(directory=null){
 const L=require('./lexer-pass'),G=require('./parser-pass'),identity=stable(),g=module.exports.source();
 const read=n=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(path.join(__dirname,'../std',n+'.iron')));
 const parserSource=read('parser-pass'),window='if stream {97}';
 need(sha(parserSource)===NORMAL_PARSER_PIN&&parserSource.split(window).length===2,'Fixed cohort normal parser source pin changed.');
 const sources=Object.fromEntries(Object.keys(COHORT_PINS).map(n=>[n,n==='parser-bootstrap'?parserSource.replace(window,'if stream {1025}'):read(n)]));
 for(const [n,s] of Object.entries(sources))need(sha(s)===COHORT_PINS[n],'Fixed cohort source pin changed: '+n+'.');
 // Stage 1 is the independently checked preparation. The normal compiler
 // must not be called inside either subsequent stage.
 const seed=Object.fromEntries(Object.entries(sources).map(([n,s])=>[n,compile(s)]));
 const hostAst=Object.fromEntries(Object.entries(sources).map(([n,s])=>[n,I.parse(s)]));
 const digests=a=>Object.fromEntries(Object.entries(a).map(([n,x])=>[n,{sha256:sha(JSON.stringify(x)),bytes:Buffer.byteLength(JSON.stringify(x))}]));
 function stage(prior){
  const parser=prior['parser-bootstrap'],lowerer=prior['portable-ir'],parserSha=sha(JSON.stringify(parser)),lowererSha=sha(JSON.stringify(lowerer)),artifacts={},records={};
  for(const [name,sourceText] of Object.entries(sources)){
   need(sha(sourceText)===COHORT_PINS[name]&&sha(JSON.stringify(parser))===parserSha&&sha(JSON.stringify(lowerer))===lowererSha,'Pinned prior cohort artifact changed.');
   const lex=L.scanWasm(sourceText),decoded=L.decode(sourceText,lex.rows);need(!decoded.error,'Fixed cohort raw guest lexer refusal.');
   const tokens=decoded.tokens,program=[],windows=[];let cursor=0;
   while(cursor<tokens.length-1){
    const end=Math.min(tokens.length-1,cursor+1024),lastWindow=end===tokens.length-1,part=tokens.slice(cursor,end);
    part.push(lastWindow?tokens[end]:{...tokens[end],kind:'end',value:'<end>'});
    let run;
    try{run=vm(parser,{...G.input(part),stream:true,lastWindow},COHORT_PARSER_PROFILE);}
    catch(err){throw Error('Fixed cohort '+name+' parser withheld at token '+cursor+': '+err.message);}
    const rows=run.output[0],consumed=rows?.[0]?.[0];
    need(Number.isSafeInteger(consumed)&&consumed>=1&&consumed<=part.length-1&&(lastWindow||consumed!==part.length-1),'Fixed cohort guest incomplete window.');
    const subset=part.slice(0,consumed);subset.push(part.at(-1));const parsed=G.decode(subset,rows);
    need(parsed.accepted&&parsed.program.length===1,'Fixed cohort guest declaration refusal.');
    program.push(...parsed.program);windows.push({cursor,consumed,name:parsed.program[0].name??parsed.program[0].kind,...run.resourceUsage});cursor+=consumed;
   }
   const engine=(_source,inputs)=>({status:'ok',...vm(lowerer,inputs)});
   artifacts[name]=assemble(program,sourceText,g,identity,engine);
   records[name]={program,tokens:tokens.length,declarations:program.length,lexerSha256:lex.moduleSha256,lexRowsSha256:sha(JSON.stringify(lex.rows)),windows};
  }
  return {artifacts,records,parserSha,lowererSha};
 }
 const all=[seed],records=[{stage:1,components:digests(seed)}];let prior=seed;
 for(let i=2;i<=3;i++){
  const r=stage(prior);
  for(const n of Object.keys(COHORT_PINS)){
   need(same(r.records[n].program,hostAst[n]),'Fixed cohort '+n+' guest AST differs from independent host oracle.');
   need(same(r.artifacts[n],seed[n]),'Fixed cohort '+n+' artifact differs from independent host-oracle seed.');
   delete r.records[n].program;r.records[n].guestAstExact=true;
  }
  records.push({stage:i,components:digests(r.artifacts),priorParserSha256:r.parserSha,priorLowererSha256:r.lowererSha,sourceReceipts:r.records,ordinaryCompilerCallsInsideStage:0});
  all.push(r.artifacts);prior=r.artifacts;
 }
 const companion=rawScalarCompanion();stable();
 const receipt={status:'verified-fixed-source-six-component-portable-cohort',sourcePins:COHORT_PINS,normalParserSourceSha256:NORMAL_PARSER_PIN,
  profile:COHORT_PARSER_PROFILE,normalResourceLimits:{data:I.limits.data,depth:I.limits.depth,steps:I.limits.steps*4},stages:records,exactByteEquality:true,companionRawScalar:companion.receipt,fullCompilerSelfHosted:false,
  hostBoundaries:['initial ordinary compiler preparation of six pinned pure artifacts','pinned import-free raw lexer compiler seed','UTF16/token/AST representation transport','independent AST lowerer oracle and post-stage AST/artifact parity','pure stack VM','fixed-source-only compiler-build resource profile']};
 if(directory!==null){
  fs.mkdirSync(directory);
  for(let i=0;i<all.length;i++){
   const stageDir=path.join(directory,'stage'+(i+1));fs.mkdirSync(stageDir);
   for(const [n,a] of Object.entries(all[i])){
    const dest=path.join(stageDir,n+'.json');fs.writeFileSync(dest,JSON.stringify(a),{flag:'wx'});
    need(sha(fs.readFileSync(dest))===records[i].components[n].sha256,'Fixed cohort artifact write mismatch.');
   }
  }
  for(let i=0;i<companion.artifacts.length;i++){
   const stageDir=path.join(directory,'raw-scalar-stage'+(i+1));fs.mkdirSync(stageDir);
   for(const [n,bytes] of Object.entries(companion.artifacts[i])){
    const dest=path.join(stageDir,n+'.wasm');fs.writeFileSync(dest,bytes,{flag:'wx'});
    need(sha(fs.readFileSync(dest))===companion.receipt.stages[i].components[n].sha256,'Companion binary write mismatch.');
   }
  }
  fs.writeFileSync(path.join(directory,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});
 }
 return receipt;
}
// Only the pinned derived parser artifact can use the private parser profile.
// The closure accepts token windows, never user-supplied artifacts or budgets.
function semanticAPI(){
 let wide=null,wideSha=null;
 const prepareWide=()=>{
  const P=require('./parser-pass'),normal=P.source(),window='if stream {97}';
  need(normal.sha256===NORMAL_PARSER_PIN&&normal.text.split(window).length===2,'Semantic wide parser source pin changed.');
  const derived=normal.text.replace(window,'if stream {1025}');
  need(sha(derived)===COHORT_PINS['parser-bootstrap'],'Semantic wide parser derived source pin changed.');
  wide=compile(derived);wideSha=sha(JSON.stringify(wide));return wideSha;
 };
 const parseWide=inputs=>{need(wide&&sha(JSON.stringify(wide))===wideSha&&inputs.stream===true&&inputs.values.length<=1025&&inputs.values.length===inputs.kinds.length,'Invalid semantic parser window or pinned artifact.');return vm(wide,inputs,COHORT_PARSER_PROFILE);};
 return {vm,assemble,stable,withStage:withSemanticStage,prepareWide,parseWide};
}
function semanticModule(){stable();const S=require('./portable-semantic-cohort');need(S.loadedSourceSha256===loadedFiles['portable-semantic-cohort.js'],'Loaded semantic compiler changed before import; restart.');return S;}
function semanticCheck(sourceText){const S=semanticModule();return S.semanticCheck(sourceText,S.prepare(semanticAPI()));}
function semanticCompile(sourceText){const S=semanticModule();return S.semanticCompile(sourceText,S.prepare(semanticAPI()));}
// Fixed-source-only semantic extension of the existing component cohort.
// Reuse the verified prior (stage 2) parser/type/refinement programs, not host
// typed seed nodes. The private 1024-token parser resource profile remains
// available only on the pinned compiler component sources.
function semanticCohort(){
 const os=require('node:os'),L=require('./lexer-pass'),G=require('./parser-pass'),S=semanticModule();
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-semantic-cohort-'));
 try{
  const out=path.join(dir,'prior'),priorReceipt=cohort(out),prior={};
  const stage2=priorReceipt.stages[1];
  for(const name of Object.keys(COHORT_PINS)){
   const bytes=fs.readFileSync(path.join(out,'stage2',name+'.json'));
   need(sha(bytes)===stage2.components[name].sha256,'Prior semantic cohort artifact digest mismatch.');
   prior[name]=JSON.parse(bytes);
  }
  const read=n=>new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(fs.readFileSync(path.join(__dirname,'../std',n+'.iron')));
  const normal=read('parser-pass'),window='if stream {97}';
  need(sha(normal)===NORMAL_PARSER_PIN&&normal.split(window).length===2,'Fixed semantic parser source pin changed.');
  const sources=Object.fromEntries(Object.keys(COHORT_PINS).map(n=>[n,n==='parser-bootstrap'?normal.replace(window,'if stream {1025}'):read(n)]));
  for(const [name,text] of Object.entries(sources))need(sha(text)===COHORT_PINS[name],'Fixed semantic cohort source changed.');
  const identity=stable(),guestSource=module.exports.source(),prepared={api:{vm},artifacts:{type:prior['type-pass'],refinement:prior['refinement-pass']},local:require('./resolver-pass').guest(),ownership:require('./ownership-pass').guest(),global:require('./global-pass').guest(),rules:require('./semantic-rules').guest()};
  const rawStage2=priorReceipt.companionRawScalar.stages[1].components;
  for(const [key,name] of [['local','resolver'],['ownership','ownership-pass'],['global','global-pass'],['rules','semantic-rules']])
   need(prepared[key].guestSha256===rawStage2[name].sha256,'Prior semantic raw guest artifact digest mismatch: '+name);
  const records=withSemanticStage(()=>{
   const result={};
   for(const [name,sourceText] of Object.entries(sources)){
    const lex=L.scanWasm(sourceText);need(lex.moduleSha256===rawStage2['lexer-wasm'].sha256,'Prior semantic raw lexer artifact digest mismatch.');const decoded=L.decode(sourceText,lex.rows);need(!decoded.error,'Fixed semantic guest lexical refusal.');
    const tokens=decoded.tokens,program=[];let cursor=0,parseRows=0;
    while(cursor<tokens.length-1){
     const end=Math.min(tokens.length-1,cursor+1024),lastWindow=end===tokens.length-1,part=tokens.slice(cursor,end);
     part.push(lastWindow?tokens[end]:{...tokens[end],kind:'end',value:'<end>'});
     const r=vm(prior['parser-bootstrap'],{...G.input(part),stream:true,lastWindow},COHORT_PARSER_PROFILE);
     const rows=r.output[0],consumed=rows?.[0]?.[0];
     need(Number.isSafeInteger(consumed)&&consumed>=1&&consumed<=part.length-1&&(lastWindow||consumed!==part.length-1),'Semantic cohort parser incomplete window.');
     const subset=part.slice(0,consumed);subset.push(part.at(-1));const parsed=G.decode(subset,rows);
     need(parsed.accepted&&parsed.program.length===1,'Semantic cohort guest declaration refusal.');
     program.push(...parsed.program);parseRows+=rows.length-1;cursor+=consumed;
    }
    const stats=S.checkAst(program,prepared);
    // Actual independently typed AST is the input to the prior-stage guest
    // lowerer. No host-generated artifact or typed seed is substituted.
    const engine=(_source,inputs)=>({status:'ok',...vm(prior['portable-ir'],inputs)});
    const artifact=assemble(program,sourceText,guestSource,identity,engine);
    result[name]={program,artifact,tokens:tokens.length,parseRows,declarations:program.length,...stats};
   }
   return result;
  });
  // Ordinary typed AST comparison happens only after independent candidate
  // stage; prior artifact proof remains separate.
  for(const [name,sourceText] of Object.entries(sources)){
   const r=records[name],ordinary=I.compile(sourceText);
   need(same(r.program,ordinary.program)&&same(r.effectRows,ordinary.effects)&&same(r.statementEffects,ordinary.statementEffects),'Fixed semantic cohort '+name+' typed AST/effect mismatch.');
   need(same(r.artifact,prior[name]),'Fixed semantic cohort '+name+' independently typed artifact differs from prior verified seed.');
   r.typedAstSha256=sha(JSON.stringify(r.program));r.typedAstExact=true;
   r.artifactSha256=sha(JSON.stringify(r.artifact));r.artifactExact=true;r.lowering=r.artifact.lowering;
   delete r.program;delete r.artifact;
  }
  stable();return {status:'verified-fixed-source-semantic-cohort',sourcePins:COHORT_PINS,priorStage:2,priorArtifacts:stage2.components,priorRawArtifacts:rawStage2,ordinaryCompilerCallsInsideStage:0,records,fullCompilerSelfHosted:false,executionAuthorized:false};
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}

module.exports={source,pools,serialize,oracle,lower,compile,run,bootstrap,pipeline,cohort,semanticCheck,semanticCompile,semanticCohort,FORMAT,MAX_TREE,MAX_CODE,MAX_MODULE,MAX_ARTIFACT};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
