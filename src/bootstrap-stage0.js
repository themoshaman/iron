'use strict';
// Independent stage-0 compiler for the explicit IRON Bootstrap profile.
// Host stage-0 is used only to seed the self-hosted WASM compiler.
const NAMES=Object.freeze({
 add:[2,[0x6a]], sub:[2,[0x6b]], mul:[2,[0x6c]], div:[2,[0x6d]], rem:[2,[0x6f]],
 eq:[2,[0x46]], ne:[2,[0x47]], lt:[2,[0x48]], gt:[2,[0x4a]], le:[2,[0x4c]], ge:[2,[0x4e]],
 band:[2,[0x71]], bor:[2,[0x72]], shl:[2,[0x74]], shu:[2,[0x76]],
 ld:[1,[0x28,2,0]], lb:[1,[0x2d,0,0]], st:[2,[0x36,2,0,0x41,0]], sb:[2,[0x3a,0,0,0x41,0]],
 trap:[0,[0x00]]
});
const RESERVED=new Set(['fn','let','if','else','Int','memory',...Object.keys(NAMES)]);
const MAX_SOURCE=65536,MAX_PARAMS=8,MAX_FUNCS=256,MAX_LOCALS=64;
const u=n=>[128|(n&127),128|((n>>>7)&127),128|((n>>>14)&127),128|((n>>>21)&127),(n>>>28)&15];
const s=n=>[128|(n&127),128|((n>>>7)&127),128|((n>>>14)&127),128|((n>>>21)&127),((n>>>28)&15)|(n<0?112:0)];
function lex(src){
 if(typeof src!=='string'||src.length>MAX_SOURCE||/[^\x09\x0a\x0d\x20-\x7e]/.test(src))throw Error('Bootstrap source must be bounded ASCII.');
 const r=/(?:\s+|#[^\n]*|[A-Za-z][A-Za-z0-9_]*|[0-9]+|->|[-(),:{}=;])/gy;
 let p=0,t=[];while(p<src.length){r.lastIndex=p;const m=r.exec(src);if(!m)throw Error('Invalid bootstrap token at '+p);p=r.lastIndex;if(!/^\s|^#/.test(m[0]))t.push(m[0]);}return t;
}
function parse(src){
 const t=lex(src);let i=0;
 const take=x=>t[i]===x?(i++,true):false;
 const expect=x=>{if(!take(x))throw Error('Expected '+x+', got '+t[i]);};
 const name=()=>{const n=t[i++];if(!n||!/^[A-Za-z][A-Za-z0-9_]*$/.test(n))throw Error('Expected identifier.');return n;};
 const userName=()=>{const n=name();if(RESERVED.has(n))throw Error('Reserved name '+n);return n;};
 const fns=[];
 function block(){expect('{');const lets=[];while(take('let')){const n=userName();expect('=');lets.push({name:n,expr:expr()});take(';');}const value=expr();take(';');expect('}');return {lets,value};}
 function expr(){
  if(take('if')){const cond=expr(),a=block();expect('else');return {kind:'if',cond,a,b:block()};}
  if(t[i]==='-'||/^\d+$/.test(t[i]||'')){const negative=take('-'),raw=t[i++];if(!/^\d+$/.test(raw||''))throw Error('Expected integer.');const val=(negative?-1:1)*Number(raw);if(!Number.isInteger(val)||val< -2147483648||val>2147483647)throw Error('i32 literal out of range.');return {kind:'const',val};}
  const n=name();if(take('(')){const args=[];if(!take(')')){do{args.push(expr());}while(take(','));expect(')');}return {kind:'call',name:n,args};}
  return {kind:'local',name:n};
 }
 while(i<t.length){
  expect('fn');const n=userName();if(fns.some(f=>f.name===n)||fns.length>=MAX_FUNCS)throw Error('Duplicate function or count limit.');
  expect('(');let args=[];if(!take(')')){do{const a=userName();if(args.includes(a)||args.length>=MAX_PARAMS)throw Error('Duplicate parameter or arity limit.');expect(':');expect('Int');args.push(a);}while(take(','));expect(')');}
  expect('->');expect('Int');const body=block();fns.push({name:n,args,body});
 }
 if(!fns.length)throw Error('No functions.');return fns;
}
function compile(src){
 const fns=parse(src),out=[0,97,115,109,1,0,0,0],section=(id,body)=>out.push(id,...u(body.length),...body);
 const sec1=[...u(MAX_PARAMS+1)];for(let a=0;a<=MAX_PARAMS;a++)sec1.push(0x60,...u(a),...Array(a).fill(0x7f),...u(1),0x7f);section(1,sec1);
 section(3,[...u(fns.length),...fns.flatMap(f=>u(f.args.length))]);
 section(5,[1,0,...u(16)]);
 const sec7=[...u(fns.length+1),...u(6),109,101,109,111,114,121,2,...u(0)];fns.forEach((f,i)=>sec7.push(...u(f.name.length),...Buffer.from(f.name),0,...u(i)));section(7,sec7);
 const sec10=[...u(fns.length)];for(const f of fns){
  const body=[1,...u(MAX_LOCALS),0x7f];let next=f.args.length;const scope=new Map(f.args.map((n,i)=>[n,i]));
  const emitConst=n=>body.push(0x41,...s(n));
  const block=b=>{const previous=new Map(scope);for(const l of b.lets){if(scope.has(l.name)||next>=f.args.length+MAX_LOCALS)throw Error('Duplicate or excessive locals.');expression(l.expr);const n=next++;scope.set(l.name,n);body.push(0x21,...u(n));}expression(b.value);scope.clear();for(const [k,v] of previous)scope.set(k,v);};
  const expression=e=>{if(e.kind==='const')return emitConst(e.val);if(e.kind==='local'){if(!scope.has(e.name))throw Error('Unknown local '+e.name);return body.push(0x20,...u(scope.get(e.name)));}
  if(e.kind==='if'){expression(e.cond);body.push(0x04,0x7f);block(e.a);body.push(0x05);block(e.b);return body.push(0x0b);}
  if(e.kind==='call'){const builtin=Object.hasOwn(NAMES,e.name)?NAMES[e.name]:null;const index=fns.findIndex(x=>x.name===e.name),arity=builtin?builtin[0]:index>=0?fns[index].args.length:-1;if(arity!==e.args.length)throw Error('Unknown call or arity mismatch '+e.name);e.args.forEach(expression);if(builtin)body.push(...builtin[1]);else body.push(0x10,...u(index));return;}
  throw Error('Unexpected expression.');};
  block(f.body);body.push(0x0b);sec10.push(...u(body.length),...body);
 }
 section(10,sec10);const result=Buffer.from(out);if(result.length>131072||!WebAssembly.validate(result))throw Error('Stage0 emitted invalid/oversized WASM.');return result;
}
module.exports={compile,NAMES,MAX_SOURCE,MAX_PARAMS,MAX_FUNCS,MAX_LOCALS};
