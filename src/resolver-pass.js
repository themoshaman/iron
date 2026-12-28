'use strict';
// AST event serialization and bounded Wasm orchestration. The guest owns
// binding/use decisions, declaration IDs and scope retirement. A structurally
// different scope-stack oracle checks every edge before an ID may be consumed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {compileNormalWith}=require('./bootstrap-normal-guest');
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.join(__dirname,'../std/resolver.iron');
const COMPILER=path.join(__dirname,'../evidence/temper/bootstrap-fixed-point/stage2.wasm');
const PIN='974bdb83c9f5ba4c6dd40f272a615ba6562f3a3a084c249f59719b074534a774';
const MAX_EVENTS=255,MAX_DEPTH=64,MAX_AST_NODES=1024,MAX_FUNCTIONS=64,MAX_TOTAL_EVENTS=4096;
let current;
const ensure=(ok,message)=>{if(!ok)throw Error(message);};
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
function build(text,compiler=fs.readFileSync(COMPILER)){
  ensure(sha(compiler)===PIN,'Pinned scalar compiler digest mismatch.');
  const bytes=compileNormalWith(compiler,text),module=new WebAssembly.Module(bytes);
  ensure(WebAssembly.Module.imports(module).length===0,'Resolver guest must be import-free.');
  const actual=WebAssembly.Module.exports(module).map(x=>x.name).sort();
  ensure(JSON.stringify(actual)===JSON.stringify(['resolveBind','resolveRetire','resolveScope','resolveUse']),'Unexpected resolver guest exports.');
  return {guest:new WebAssembly.Instance(module,{}).exports,guestSha256:sha(bytes),compilerSha256:PIN};
}
function guest(){
  const src=module.exports.source();
  if(!current||current.sourceSha256!==src.sha256){
    const next=build(src.text);current={...next,sourceSha256:src.sha256};
  }
  return current;
}
// Events: enter/leave lexical scope (1/2), bind (3), use (4). Declaration
// objects and use-node objects are retained out-of-band; no semantic IDs are
// guessed by the AST serializer. General global name/call lookup stays host-side.
function plan(d,{callBoundary=()=>false,ownership=false,typeBoundary=()=>false,allowNoUses=false}={}){
  if(d?.kind!=='fn'||!d.body)return {supported:false,reason:'non-function'};
  if(typeBoundary(d.type)||d.args.some(a=>typeBoundary(a.type)))return {supported:false,reason:'unsupported-binding-type'};
  const events=[],names=new Map();let depth=0,nodes=0,reason=null;
  const event=(op,name,node,pos)=>{
    if(events.length===MAX_EVENTS){reason='event-limit';return;}
    if(op===1&&++depth>MAX_DEPTH){reason='scope-limit';return;}
    if(op===2)--depth;
    if(name&&!names.has(name))names.set(name,names.size+1);
    events.push({op,symbol:name?names.get(name):0,node,pos});
  };
  function walk(n){
    if(reason)return;
    if(!n||++nodes>MAX_AST_NODES){reason='ast-limit';return;}
    switch(n.kind){
      case 'literal':return;
      case 'var':event(4,n.name,n,n.pos);return;
      case 'block':
        event(1);for(const b of n.lets){
          if(reason)return;
          if(b.type&&typeBoundary(b.type)){reason='unsupported-binding-type';return;}
          if(b.moved&&!ownership){reason='ownership-move';return;}
          if(b.moved)event(5,b.moved.value,b.expr,b.moved);else walk(b.expr);if(!reason)event(3,b.name,b,b.pos);
        }
        walk(n.result);if(!reason)event(2);return;
      case 'map':
        walk(n.from);if(reason)return;event(1);if(reason)return;event(3,n.item.value,n.item,n.item);
        if(n.cond)walk(n.cond);walk(n.body);if(!reason)event(2);return;
      case 'if':walk(n.cond);walk(n.yes);walk(n.no);return;
      case 'binary':walk(n.left);walk(n.right);return;
      case 'unary':walk(n.arg);return;
      case 'list':for(const x of n.items){walk(x);if(reason)break;}return;
      case 'call':
        // GPU has a kernel-name parameter, not a lexical value expression.
        if(callBoundary(n)){reason='special-call';return;}
        for(const x of n.args){walk(x);if(reason)break;}return;
      case 'edit':
        if(!ownership){reason='ownership-edit';return;}
        event(6,n.original.value,n.original,n.pos);if(reason)return;
        event(7,n.loan.value,n.loan,n.loan);if(reason)return;
        for(const w of n.writes){walk(w.index);walk(w.expr);if(reason)break;}return;
      default:reason='unsupported-'+String(n.kind);
    }
  }
  for(const a of d.args){event(3,a.name,a,a.pos);if(reason)break;}
  walk(d.body);
  if(reason)return {supported:false,reason};
  ensure(depth===0,'Serializer emitted unclosed scopes.');
  if(!allowNoUses&&!events.some(e=>e.op===4||ownership&&(e.op===5||e.op===6)))return {supported:false,reason:'no-uses'};
  return {supported:true,events,count:names.size};
}
const refusal=(code,index,pos)=>({ok:false,error:{code,event:index+1,line:pos?.line||1,column:pos?.column||1},edges:[]});
// Independent semantic oracle: a stack of Maps, searching from inner to outer
// for *each* use and refusing any shadowing. No packed IDs or guest transitions.
function oracle(tape){
  const scopes=[new Map()],edges=[];
  const find=symbol=>{for(let k=scopes.length-1;k>=0;k--)if(scopes[k].has(symbol))return scopes[k].get(symbol);return 0;};
  for(let i=0;i<tape.events.length;i++){
    const e=tape.events[i];
    if(e.op===1)scopes.push(new Map());
    else if(e.op===2){ensure(scopes.length>1,'Oracle scope underflow.');scopes.pop();}
    else if(e.op===3){if(find(e.symbol))return refusal('DUPLICATE',i,e.pos);scopes.at(-1).set(e.symbol,i+1);}
    else if(e.op===4){const binder=find(e.symbol);if(!binder)return refusal('NAME',i,e.pos);edges.push([i+1,binder]);}
    else throw Error('Unknown oracle event.');
  }
  ensure(scopes.length===1,'Oracle unclosed scope.');return {ok:true,edges};
}
// Indexed guest bridge: visiting an event or retiring one bound symbol is O(1).
// The scope bucket remembers only successful binding events; guest checks each
// retirement, and the oracle independently checks the entire edge relation.
function resolve(tape,g){
  ensure(Array.isArray(tape.events)&&tape.events.length<=MAX_EVENTS&&Number.isSafeInteger(tape.count)&&tape.count>=0&&tape.count<=MAX_EVENTS,'Resolver tape bounds.');
  const active=Array(tape.count+1).fill(0),scopes=[[]],edges=[];let depth=0,calls=0;
  const invoke=(method,...args)=>{calls++;return Number(g[method](...args.map(BigInt)));};
  for(let i=0;i<tape.events.length;i++){
    const {op,symbol,pos}=tape.events[i];
    ensure([1,2,3,4].includes(op)&&Number.isSafeInteger(symbol)&&(op<3?symbol===0:symbol>=1&&symbol<=tape.count),'Malformed resolver event.');
    if(op===1){const next=invoke('resolveScope',depth,op);ensure(next===depth+1&&next<=MAX_DEPTH,'Guest scope entry refused.');depth=next;scopes.push([]);}
    else if(op===2){
      const next=invoke('resolveScope',depth,op);ensure(next===depth-1&&next>=0,'Guest scope exit refused.');
      for(const sym of scopes.pop()){
        const r=invoke('resolveRetire',active[sym],depth);ensure(r===0,'Guest binding retirement refused.');active[sym]=r;
      }
      depth=next;
    }else if(op===3){
      const r=invoke('resolveBind',active[symbol],depth,i+1);
      if(r===-2)return {...refusal('DUPLICATE',i,pos),calls};
      ensure(Number.isSafeInteger(r)&&r>0&&r<=MAX_DEPTH*256+MAX_EVENTS,'Malformed guest binding state.');
      active[symbol]=r;scopes[depth].push(symbol);
    }else{
      const r=invoke('resolveUse',active[symbol]);
      if(r===-1)return {...refusal('NAME',i,pos),calls};
      ensure(Number.isSafeInteger(r)&&r>0&&r<=i,'Malformed guest use-to-binder edge.');edges.push([i+1,r]);
    }
  }
  ensure(depth===0&&scopes.length===1,'Guest unclosed scope.');return {ok:true,edges,calls};
}
function checked(tape,implementation=module.exports.guest()){
  const actual=resolve(tape,implementation.guest),expected=oracle(tape);
  const logical=r=>({ok:r.ok,error:r.error,edges:r.edges});
  ensure(JSON.stringify(logical(actual))===JSON.stringify(logical(expected)),'Guest lexical resolution disagrees with independent host scope oracle.');
  if(!actual.ok)return {...actual,sourceSha256:implementation.sourceSha256,guestSha256:implementation.guestSha256,compilerSha256:implementation.compilerSha256};
  const binds=new Map(),uses=new Map();
  tape.events.forEach((e,i)=>{if(e.op===3)binds.set(e.node,i+1);});
  actual.edges.forEach(([use,binder])=>{uses.set(tape.events[use-1].node,binder);});
  return {...actual,binds,uses,sourceSha256:implementation.sourceSha256,guestSha256:implementation.guestSha256,compilerSha256:implementation.compilerSha256};
}
module.exports={source,build,guest,plan,oracle,resolve,checked,PIN,MAX_EVENTS,MAX_DEPTH,MAX_AST_NODES,MAX_FUNCTIONS,MAX_TOTAL_EVENTS};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
