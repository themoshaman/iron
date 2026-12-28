'use strict';
const test=require('node:test'),A=require('node:assert/strict'),C=require('node:crypto');
const I=require('../src/iron'),E=require('../src/effect-sparse-pass');
function plan(n,caps,edges,masks){
 const groups=Array.from({length:n},()=>[]);for(const [a,b] of edges)groups[a].push(b);
 const users=[],offsets=[0];for(const group of groups){users.push(...group);offsets.push(users.length);}
 return {nodes:n,edges:users.length,capabilities:Array.from({length:caps},(_,i)=>'c'+i),masks,offsets,users};
}
function oracle(p){
 const out=p.masks.slice(),n=p.nodes;
 // Independent naive per-node propagation fixed point, not the guest's BFS.
 for(let pass=0;pass<n;pass++){
  let changed=false;
  for(let from=0;from<n;from++)for(let i=p.offsets[from];i<p.offsets[from+1];i++){
   const to=p.users[i],next=out[to]|out[from];if(out[to]!==next){out[to]=next;changed=true;}
  }
  if(!changed)return out;
 }
 return out;
}
test('import-free sparse guest independently rebuilds the expected binary',()=>{
 const s=E.source(),a=E.guest(),b=E.build(s.text);
 A.equal(a.guestSha256,b.guestSha256);A.equal(a.guestSha256,'60944d523205e84d360904880f021315e37c2946e2877373519373ae0bcbd886');
 A.deepEqual(WebAssembly.Module.imports(a.module),[]);
});
test('random graphs, cycles, diamonds, disconnected and multi-capability closure match host oracle',()=>{
 let seed=0x1704;const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 for(let i=0;i<80;i++){
  const n=13+i,c=1+i%8,edges=Array.from({length:n*(1+i%4)},()=>[rand(n),rand(n)]),masks=Array.from({length:n},()=>rand(1<<c));
  const p=plan(n,c,edges,masks),r=E.run(p);A.deepEqual(r.masks,oracle(p),'trial '+i);
 }
});
test('full declared 16000-node, 65536-edge and 31-capability bounds with exact outputs',()=>{
 const n=16000,masks=Array(n).fill(0);masks[0]=0x7fffffff;
 const edges=Array.from({length:n},(_,i)=>[i,(i+1)%n]);
 while(edges.length<65536)edges.push([edges.length%n,(edges.length+17)%n]);
 const p=plan(n,31,edges,masks),r=E.run(p);A.equal(r.processed,n*31);A.ok(r.masks.every(x=>x===0x7fffffff));
 A.throws(()=>E.run({...p,nodes:n+1}),/envelope/);A.throws(()=>E.run({...p,edges:65537}),/envelope/);
 A.throws(()=>E.run({...p,users:[n,...p.users.slice(1)]}),/Malformed/);
});
test('large real compiler graph uses guest propagation and adopts the exact rows',()=>{
 const n=1000,src=['use Clock.now','fn root()->Int{now()}',...Array.from({length:n-1},(_,i)=>'fn f'+(i+1)+'()->Int{root()}'),'emit f999()'].join('\n');
 const r=I.execute(src,{mode:'check'});A.equal(r.status,'checked');A.equal(r.effectPass.engine,'IRON-WASM');A.equal(r.effectPass.nodes,1001);A.equal(r.effectPass.processed,1001);
 A.equal(Object.keys(r.effects).length,n);A.ok(Object.values(r.effects).every(x=>JSON.stringify(x)==='["Clock"]'));
});
test('planted omission invalidates guest result before actual effects',()=>{
 const orig=E.source,s=orig(),text=s.text.replace('let a=st(word(0,user),bor(old,bit))','let a=st(word(0,user),old)');
 A.notEqual(text,s.text);
 const defs=Array.from({length:14},(_,i)=>'fn f'+i+'()->Int{'+(i===13?'now()':'f'+(i+1)+'()')+'}');
 E.source=()=>({text,sha256:C.createHash('sha256').update(text).digest('hex')});
 try{
  let count=0;const r=I.execute(['use Clock.now',...defs,'emit f0()'].join('\n'),{handlers:{'Clock.now':()=>++count}});
  A.equal(r.error.code,'EFFECT_PASS');A.equal(count,0);A.deepEqual(r.output,[]);
 }finally{E.source=orig;}
});
