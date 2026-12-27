'use strict';
// Explicit, serializable continuation VM for an effect-free scalar IRON subset.
// The production IRON compiler supplies the typed AST. This is new bytecode,
// not a claim that native machine-stack snapshots are portable.
const Iron=require('./iron'),crypto=require('node:crypto');
const PROFILE='IRON-SCALAR-CONTINUATION/1',MAX_STEPS=100000,MAX_FRAMES=64,MAX_CODE=4096,MAX_LOCALS=128,MAX_OPERANDS=128;
const fail=m=>{throw Error('Continuation withheld: '+m);};
const need=(v,m)=>{if(!v)fail(m);};
const nameOK=n=>typeof n==='string'&&/^[A-Za-z_][A-Za-z_0-9]*$/.test(n);
const scalar=t=>t==='Int'||t==='Bool';
const int=n=>Number.isSafeInteger(n);
const valid=(v,t)=>t==='Int'?int(v):t==='Bool'?typeof v==='boolean':false;
const norm=v=>Object.is(v,-0)?0:v;
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function value(v,type,range,label){
  need(valid(v,type),label+' has wrong scalar type or integer overflow');
  need(!range||v>=range[0]&&v<=range[1],label+' violates integer bounds');
  return norm(v);
}
function compile(source){
  need(typeof source==='string'&&Buffer.byteLength(source,'utf8')<=65536,'source exceeds limit');
  const c=Iron.compile(source);
  need(c.program.length>0&&c.program.length<=64&&c.program.every(d=>d.kind==='fn'||d.kind==='mode'),'only standalone ordinary functions are accepted');
  const defs=c.program.filter(d=>d.kind==='fn');
  need(defs.length>0,'at least one function is required');
  const functions=Object.create(null);
  for(const d of defs){
    need(nameOK(d.name)&&scalar(d.type)&&d.args.length<=8&&d.args.every(a=>nameOK(a.name)&&scalar(a.type)&&(a.type==='Bool'||Array.isArray(a.bounds))),'function parameters must be Bool or bounded Int and scalar return');
    need(c.effects[d.name].length===0&&!d.budgets&&!d.ensures.length,'effects and separate proof annotations are outside this VM profile');
    functions[d.name]={name:d.name,args:d.args.map(a=>({name:a.name,type:a.type,bounds:a.bounds})),type:d.type,bounds:d.bounds,slots:[],code:[]};
  }
  let total=0;
  for(const d of defs){
    const f=functions[d.name],ins=f.code;
    const emit=(op,arg)=>{need(++total<=MAX_CODE,'bytecode limit exceeded');ins.push([op,arg]);return ins.length-1;};
    const slot=(n,t)=>{need(f.slots.length<MAX_LOCALS&&scalar(t),'local-slot limit or non-scalar local');const s=f.slots.length;f.slots.push({name:n,type:t});return s;};
    const env=new Map(d.args.map(a=>[a.name,slot(a.name,a.type)]));
    const jump=(i)=>{ins[i][1]=ins.length;};
    function expr(n,e){
      need(n&&scalar(n.type),'non-scalar expression');
      switch(n.kind){
        case 'literal':emit('const',value(n.value,n.type,null,'literal'));break;
        case 'var':need(e.has(n.name),'unresolved local');emit('load',e.get(n.name));break;
        case 'unary':need(['-','not'].includes(n.op),'unsupported unary operation');expr(n.arg,e);emit('unary',n.op);break;
        case 'binary':
          if(n.op==='and'||n.op==='or'){
            expr(n.left,e);const x=emit(n.op==='and'?'ifFalse':'ifTrue',null);
            expr(n.right,e);const end=emit('jump',null);jump(x);emit('const',n.op==='or');jump(end);
          }else{
            need(['+','-','*','/','%','==','!=','<','>','<=','>='].includes(n.op),'unsupported binary operation');
            expr(n.left,e);expr(n.right,e);emit('binary',n.op);
          }break;
        case 'if':{
          expr(n.cond,e);const other=emit('ifFalse',null);expr(n.yes,e);const end=emit('jump',null);jump(other);expr(n.no,e);jump(end);break;
        }
        case 'call':{
          need(!n.operation&&Object.hasOwn(functions,n.name),'host or builtin call is unsupported');
          for(const a of n.args)expr(a,e);emit('call',n.name);break;
        }
        case 'block':{
          const local=new Map(e),dead=[];
          for(const l of n.lets){
            need(!l.moved,'move is outside this scalar profile');
            expr(l.expr,local);const i=slot(l.name,l.expr.type);emit('store',i);local.set(l.name,i);dead.push(i);
          }
          expr(n.result,local);for(const i of dead.reverse())emit('clear',i);break;
        }
        default:fail('unsupported expression '+n.kind);
      }
    }
    expr(d.body,env);emit('return',null);
  }
  // Independently derive exact stack types and initialized slots at every
  // instruction. The compiler emits forward branches; recursion uses CALL.
  for(const f of Object.values(functions)){
    const states=Array(f.code.length).fill(null),initial=Array(f.slots.length).fill(false);
    for(let i=0;i<f.args.length;i++)initial[i]=true;
    const queue=[0];states[0]={stack:[],init:initial};
    const edge=(pc,state)=>{need(int(pc)&&pc>=0&&pc<f.code.length,'bad control-flow edge');if(states[pc])need(same(states[pc],state),'inconsistent abstract join');else{states[pc]=state;queue.push(pc);}};
    for(let qi=0;qi<queue.length;qi++){
      const pc=queue[qi],op=f.code[pc],state={stack:states[pc].stack.slice(),init:states[pc].init.slice()},s=state.stack;
      const push=t=>{need(scalar(t)&&s.length<MAX_OPERANDS,'operand bound');s.push(t);};
      const pop=t=>{const x=s.pop();need(x&&(!t||x===t),'abstract operand type mismatch');return x;};
      const advance=()=>edge(pc+1,state);
      switch(op[0]){
        case 'const':push(typeof op[1]==='boolean'?'Bool':'Int');advance();break;
        case 'load':need(state.init[op[1]],'load uninitialized slot');push(f.slots[op[1]].type);advance();break;
        case 'store':need(!state.init[op[1]],'store initialized slot');pop(f.slots[op[1]].type);state.init[op[1]]=true;advance();break;
        case 'clear':need(state.init[op[1]]&&op[1]>=f.args.length,'clear invalid slot');state.init[op[1]]=false;advance();break;
        case 'unary':{const t=op[1]==='not'?'Bool':'Int';pop(t);push(t);advance();break;}
        case 'binary':{
          const operator=op[1];
          if(['==','!='].includes(operator)){const t=pop();pop(t);push('Bool');}
          else{pop('Int');pop('Int');push(['<','>','<=','>='].includes(operator)?'Bool':'Int');}
          advance();break;
        }
        case 'jump':edge(op[1],state);break;
        case 'ifFalse':case 'ifTrue':pop('Bool');edge(op[1],{stack:s.slice(),init:state.init.slice()});advance();break;
        case 'call':{const g=functions[op[1]];for(let i=g.args.length-1;i>=0;i--)pop(g.args[i].type);push(g.type);advance();break;}
        case 'return':pop(f.type);need(s.length===0,'return stack imbalance');break;
        default:fail('unknown instruction');
      }
    }
    need(states.every(Boolean),'unreachable bytecode not supported');
    f.states=states;
  }
  const result={profile:PROFILE,languageVersion:Iron.version,sourceSha256:hash(Buffer.from(source,'utf8')),functions};
  result.codeSha256=hash(Buffer.from(JSON.stringify(result),'utf8'));
  return result;
}
function argumentsFor(program,fn,args){
  need(nameOK(fn)&&Object.hasOwn(program.functions,fn),'unknown entry function');
  const f=program.functions[fn];
  need(Array.isArray(args)&&args.length===f.args.length,'argument arity mismatch');
  return args.map((v,i)=>value(v,f.args[i].type,f.args[i].bounds,'argument '+i));
}
function frame(program,fn,args){
  args=argumentsFor(program,fn,args);
  return {fn,pc:0,locals:args.concat(Array(program.functions[fn].slots.length-args.length).fill(null)),stack:[]};
}
function initialize(program,fn,args){return {entry:fn,steps:0,frames:[frame(program,fn,args)]};}
function exactKeys(o,keys){return !!o&&typeof o==='object'&&!Array.isArray(o)&&same(Object.keys(o).sort(),keys.slice().sort());}
function validate(program,state,entry,args){
  need(exactKeys(state,['entry','steps','frames'])&&state.entry===entry&&int(state.steps)&&state.steps>=0&&state.steps<MAX_STEPS&&Array.isArray(state.frames)&&state.frames.length>0&&state.frames.length<=MAX_FRAMES,'invalid state envelope');
  const expected=argumentsFor(program,entry,args);
  for(let i=0;i<state.frames.length;i++){
    const f=state.frames[i];
    need(exactKeys(f,['fn','pc','locals','stack'])&&nameOK(f.fn)&&Object.hasOwn(program.functions,f.fn),'invalid frame');
    const def=program.functions[f.fn];
    need(int(f.pc)&&f.pc>=0&&f.pc<def.code.length&&Array.isArray(f.locals)&&f.locals.length===def.slots.length&&Array.isArray(f.stack),'invalid PC or slot count');
    const spec=def.states[f.pc];
    need(f.stack.length===spec.stack.length,'operand stack shape does not match PC');
    for(let j=0;j<f.locals.length;j++){
      if(spec.init[j])value(f.locals[j],def.slots[j].type,j<def.args.length?def.args[j].bounds:null,'local '+j);
      else need(f.locals[j]===null,'nonempty dead/uninitialized slot');
    }
    for(let j=0;j<f.stack.length;j++)value(f.stack[j],spec.stack[j],null,'operand '+j);
    if(i===0)need(f.fn===entry&&same(f.locals.slice(0,def.args.length),expected),'entry argument mismatch');
    else{
      const parent=state.frames[i-1],caller=program.functions[parent.fn],op=caller.code[parent.pc];
      need(op[0]==='call'&&op[1]===f.fn,'broken caller continuation');
      const passed=parent.stack.slice(parent.stack.length-def.args.length);
      need(same(passed,f.locals.slice(0,def.args.length)),'caller argument mismatch');
    }
  }
  need(state.steps>=state.frames.length-1,'impossible frame depth');
  if(state.steps===0)need(same(state,initialize(program,entry,args)),'impossible initial state');
  return true;
}
function run(program,raw,limit=MAX_STEPS){
  let state=structuredClone(raw);
  need(int(limit)&&limit>=1&&limit<=MAX_STEPS,'invalid step budget');
  const start=state.steps;const trace=crypto.createHash('sha256');let first=null,last=null;
  const pop=s=>{need(s.length>0,'operand stack underflow');return s.pop();};
  const binary=(op,a,b)=>{
    switch(op){
      case '+':return a+b;case '-':return a-b;case '*':return a*b;
      case '/':case '%':need(b!==0,'division by zero');return op==='/'?Math.trunc(a/b):a%b;
      case '==':return a===b;case '!=':return a!==b;case '<':return a<b;case '>':return a>b;case '<=':return a<=b;case '>=':return a>=b;
      default:fail('unknown binary operation');
    }
  };
  while(state.steps-start<limit){
    need(state.steps<MAX_STEPS,'total instruction budget exceeded');
    const frames=state.frames,f=frames.at(-1),d=program.functions[f.fn],pc=f.pc,[op,arg]=d.code[pc],s=f.stack;
    const where={fn:f.fn,pc,op};
    first??=where;last=where;
    trace.update(JSON.stringify([f.fn,pc,op])+'\n');state.steps++;
    switch(op){
      case 'const':s.push(arg);f.pc++;break;
      case 'load':s.push(f.locals[arg]);f.pc++;break;
      case 'store':f.locals[arg]=pop(s);f.pc++;break;
      case 'clear':f.locals[arg]=null;f.pc++;break;
      case 'unary':s.push(arg==='not'?!pop(s):value(-pop(s),'Int',null,'unary result'));f.pc++;break;
      case 'binary':{
        const b=pop(s),a=pop(s),r=binary(arg,a,b);s.push(value(r,typeof r==='boolean'?'Bool':'Int',null,'binary result'));f.pc++;break;
      }
      case 'jump':f.pc=arg;break;
      case 'ifTrue':case 'ifFalse':{const taken=pop(s)===(op==='ifTrue');f.pc=taken?arg:f.pc+1;break;}
      case 'call':{
        need(frames.length<MAX_FRAMES,'call stack limit exceeded');
        const g=program.functions[arg];frames.push(frame(program,arg,s.slice(s.length-g.args.length)));break;
      }
      case 'return':{
        const output=value(pop(s),d.type,d.bounds,'function return');frames.pop();
        if(!frames.length)return {status:'complete',output,executed:state.steps-start,totalSteps:state.steps,first,last,instructionHash:trace.digest('hex')};
        const p=frames.at(-1);p.stack.splice(p.stack.length-d.args.length,d.args.length,output);p.pc++;break;
      }
      default:fail('unknown runtime instruction');
    }
  }
  need(state.steps<MAX_STEPS,'total instruction budget exceeded');
  return {status:'paused',state,executed:state.steps-start,totalSteps:state.steps,first,last,instructionHash:trace.digest('hex')};
}
module.exports={compile,argumentsFor,initialize,validate,run,PROFILE,MAX_STEPS,MAX_FRAMES};
