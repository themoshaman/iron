'use strict';
// The AST tape supplies lexical operation ordering and spelling indexes only.
// The guest assigns binder IDs, determines availability and restores scope.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const R=require('./resolver-pass'),{compileNormalWith}=require('./bootstrap-normal-guest');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.join(__dirname,'../std/ownership-pass.iron'),COMPILER=path.join(__dirname,'../evidence/temper/bootstrap-fixed-point/stage2.wasm');
const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
let current;
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
function build(text,compiler=fs.readFileSync(COMPILER)){
 ensure(sha(compiler)===R.PIN,'Pinned scalar compiler mismatch.');
 const bytes=compileNormalWith(compiler,text),module=new WebAssembly.Module(bytes);
 ensure(WebAssembly.Module.imports(module).length===0,'Ownership guest must be import-free.');
 ensure(JSON.stringify(WebAssembly.Module.exports(module).map(x=>x.name).sort())===JSON.stringify(['ownBind','ownConsume','ownEdit','ownFresh','ownRead','ownRestore','ownScope']),'Unexpected ownership guest exports.');
 return {guest:new WebAssembly.Instance(module,{}).exports,guestSha256:sha(bytes),compilerSha256:R.PIN};
}
function guest(){const src=module.exports.source();if(!current||current.sourceSha256!==src.sha256)current={...build(src.text),sourceSha256:src.sha256};return current;}
const opaqueType=t=>typeof t==='string'&&/Decision|Py/.test(t);
function plan(d,opts={}){const p=R.plan(d,{...opts,ownership:true,typeBoundary:opaqueType});return p.supported&&!p.events.some(e=>e.op===5||e.op===6)?{supported:false,reason:'no-ownership-operations'}:p;}
const refusal=(code,i,pos,edges,moves,edits,restores)=>({ok:false,error:{code,event:i+1,line:pos?.line||1,column:pos?.column||1},edges,moves,edits,restores});
// Unpacked object oracle: actual declaration records and explicit moved flag.
// A lexical block receives a fresh Map of records, and discards it at exit.
function oracle(tape){
 const scopes=[new Map()],edges=[],moves=[],edits=[],restores=[];
 for(let i=0;i<tape.events.length;i++){
  const {op,symbol,pos}=tape.events[i],env=scopes.at(-1),old=env.get(symbol);
  if(op===1)scopes.push(new Map(env));
  else if(op===2){
   ensure(scopes.length>1,'Oracle scope underflow.');const child=scopes.pop(),parent=scopes.at(-1);
   for(const [s,record] of child){const before=parent.get(s);if(before!==record)restores.push([i+1,s,before?before.id*(before.moved?-1:1):0]);}
   // Restore ordering is normalized before comparisons.
  }else if(op===3){
   if(old&&!old.moved)return refusal('DUPLICATE',i,pos,edges,moves,edits,restores);
   env.set(symbol,{id:i+1,moved:false});
  }else if(op===4||op===5){
   if(!old||old.moved)return refusal(old?'MOVED':'NAME',i,pos,edges,moves,edits,restores);
   edges.push([i+1,old.id]);if(op===5){env.set(symbol,{id:old.id,moved:true});moves.push([i+1,old.id]);}
  }else if(op===6){
   if(!old||old.moved)return refusal('LOAN',i,pos,edges,moves,edits,restores);
   edges.push([i+1,old.id]);edits.push([i+1,old.id]);
  }else if(op===7){if(old&&!old.moved)return refusal('LOAN',i,pos,edges,moves,edits,restores);}
  else throw Error('Unknown ownership event.');
 }
 ensure(scopes.length===1,'Oracle unclosed scopes.');return {ok:true,edges,moves,edits,restores};
}
function run(tape,g){
 ensure(Array.isArray(tape.events)&&tape.events.length<=R.MAX_EVENTS&&Number.isSafeInteger(tape.count)&&tape.count>=0&&tape.count<=R.MAX_EVENTS,'Ownership tape bounds.');
 const active=Array(tape.count+1).fill(0),undo=[new Map()],edges=[],moves=[],edits=[],restores=[];
 let depth=0,calls=0;
 const invoke=(n,...v)=>{calls++;return Number(g[n](...v.map(BigInt)));};
 const record=(s,newState)=>{if(!undo.at(-1).has(s))undo.at(-1).set(s,active[s]);active[s]=newState;};
 const reject=(code,i,pos)=>({...refusal(code,i,pos,edges,moves,edits,restores),calls});
 for(let i=0;i<tape.events.length;i++){
  const {op,symbol:s,pos}=tape.events[i];
  ensure([1,2,3,4,5,6,7].includes(op)&&Number.isSafeInteger(s)&&(op<3?s===0:s>=1&&s<=tape.count),'Malformed ownership event.');
  if(op===1){const v=invoke('ownScope',depth,op);ensure(v===depth+1&&v<=R.MAX_DEPTH,'Guest ownership scope entry refused.');depth=v;undo.push(new Map());}
  else if(op===2){
   const v=invoke('ownScope',depth,op);ensure(v===depth-1&&v>=0,'Guest ownership scope exit refused.');
   for(const [s,before] of undo.pop()){const r=invoke('ownRestore',before,active[s]);ensure(Number.isSafeInteger(r)&&r>=-R.MAX_EVENTS&&r<=R.MAX_EVENTS,'Malformed restored ownership state.');active[s]=r;restores.push([i+1,s,r]);}
   depth=v;
  }else if(op===3){
   const r=invoke('ownBind',active[s],i+1);if(r===-2)return reject('DUPLICATE',i,pos);
   ensure(r===i+1,'Malformed guest ownership binder ID.');record(s,r);
  }else if(op===4||op===5||op===6){
   const r=invoke(op===6?'ownEdit':'ownRead',active[s]);
   if(r===-1)return reject('NAME',i,pos);if(r===-4)return reject('MOVED',i,pos);if(r===-5)return reject('LOAN',i,pos);
   ensure(Number.isSafeInteger(r)&&r>0&&r<=i,'Malformed guest ownership use edge.');edges.push([i+1,r]);
   if(op===5){const v=invoke('ownConsume',active[s]);ensure(v===-r,'Guest ownership consumption disagreed with selected ID.');record(s,v);moves.push([i+1,r]);}
   if(op===6)edits.push([i+1,r]);
  }else{const v=invoke('ownFresh',active[s]);if(v===-5)return reject('LOAN',i,pos);ensure(v===0,'Malformed guest edit freshness result.');}
 }
 ensure(depth===0&&undo.length===1,'Guest unclosed ownership scopes.');return {ok:true,edges,moves,edits,restores,calls};
}
function checked(tape,implementation=module.exports.guest()){
 const actual=run(tape,implementation.guest),expected=oracle(tape),logical=r=>({ok:r.ok,error:r.error,edges:r.edges,moves:r.moves,edits:r.edits,restores:r.restores.slice().sort((a,b)=>a[0]-b[0]||a[1]-b[1])});
 ensure(JSON.stringify(logical(actual))===JSON.stringify(logical(expected)),'Guest ownership disagrees with independent declaration oracle.');
 const ids={sourceSha256:implementation.sourceSha256,guestSha256:implementation.guestSha256,compilerSha256:implementation.compilerSha256};
 if(!actual.ok)return {...actual,...ids};
 const binds=new Map(),uses=new Map(),moves=new Map(),edits=new Map();
 tape.events.forEach((e,i)=>{if(e.op===3)binds.set(e.node,i+1);});
 for(const [site,id] of actual.edges)uses.set(tape.events[site-1].node,id);
 for(const [site,id] of actual.moves)moves.set(tape.events[site-1].node,id);
 for(const [site,id] of actual.edits)edits.set(tape.events[site-1].node,id);
 return {...actual,...ids,binds,uses,moveUses:moves,editUses:edits};
}
module.exports={source,build,guest,plan,oracle,run,checked,opaqueType};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
