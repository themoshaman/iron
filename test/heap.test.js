'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const Iron=require('../src/iron'),{open}=require('../src/heap');
const EXAMPLE=fs.readFileSync(path.join(__dirname,'../examples/heap/cyclic-cache.iron'),'utf8');
const withHeap=(fn)=>{const heap=open();try{return fn(heap);}finally{heap.close();}};
test('IRON executes a cyclic cache; transitive effect and exact stale snapshot behavior',()=>withHeap(h=>{
  const r=Iron.execute(EXAMPLE,{handlers:h.handlers,trace:true});
  assert.equal(r.status,'ok');
  assert.deepEqual(r.effects.cyclic_cache,['Heap']);
  assert.deepEqual(r.output,[['child','parent','child','new child','false','0','2','0']]);
  assert.deepEqual(h.stats(),[0,0,0,0,0]);
  assert.equal(r.trace.length,18);
  assert.equal(r.effectPass.engine,'IRON');
}));
test('Heap disabled by default and explicit needs/proof gates cannot be bypassed',()=>{
  assert.equal(Iron.execute(EXAMPLE).error.code,'HANDLER');
  assert.equal(Iron.execute(EXAMPLE.replace('needs { Heap }','needs {}')).error.code,'EFFECT');
  for(const [decorator,error] of [['@max_alloc(0)','ALLOC'],['@no_blocking_io','BLOCKING']]){
    const report=Iron.execute(EXAMPLE.replace('pub fn cyclic_cache',decorator+'\npub fn cyclic_cache'),{mode:'check'});
    assert.equal(report.error.code,error);
  }
  const bad='use Heap.count\nfn f(id: Text) -> Int needs { Heap } ensure output == 1 { count(id) }\nemit f("x")';
  const report=Iron.execute(bad,{mode:'check'});
  assert.equal(report.error.code,'PROOF',JSON.stringify(report));
});
test('reachable self-cycles, disconnected cycles, weak tokens and root lifetimes',()=>withHeap(h=>{
  const root=h.alloc('root'),a=h.alloc('a'),b=h.alloc('b'),c=h.alloc('c');
  h.link(root,'a',a);h.link(a,'b',b);h.link(b,'a',a);h.link(c,'self',c);
  h.unroot(a);h.unroot(b);h.unroot(c);
  assert.equal(h.collect(),1);assert.throws(()=>h.read(c),/collected/);assert.equal(h.read(b),'b');
  h.unlink(root,'a');assert.equal(h.collect(),2);assert.throws(()=>h.edge(a,'b'),/collected/);
  h.unroot(root);assert.equal(h.collect(),1);assert.deepEqual(h.stats(),[0,0,0,0,0]);
  const replacement=h.alloc('new');assert.notEqual(replacement,root);
  assert.throws(()=>h.read(root),/collected/);
}));
test('explicit roots, exact edge replacement, deletion and byte accounting',()=>withHeap(h=>{
  const a=h.alloc('é'),b=h.alloc('🌍'),c=h.alloc('q');
  assert.deepEqual(h.stats(),[3,0,3,0,7]);
  h.link(a,'λ',b);assert.deepEqual(h.stats(),[3,1,3,0,9]);
  h.link(a,'λ',c);assert.equal(h.edge(a,'λ'),c);assert.equal(h.count(a),1);
  assert.equal(h.link(a,'λ',c),false);assert.deepEqual(h.stats(),[3,1,3,0,9]);
  assert.equal(h.has(a,'λ'),true);h.unlink(a,'λ');assert.equal(h.has(a,'λ'),false);
  assert.throws(()=>h.edge(a,'λ'),/Unknown edge/);assert.equal(h.unlink(a,'λ'),false);
  h.unroot(b);h.root(b);assert.equal(h.collect(),0);
  assert.deepEqual(h.stats(),[3,0,3,0,7]);
}));
test('one-shot snapshots pin graph lifetime, reject conflicts, and never overwrite newer writes',()=>withHeap(h=>{
  const a=h.alloc('a'),b=h.alloc('b');h.link(a,'child',b);h.unroot(b);
  const ticket=h.snapshot(a);h.unroot(a);assert.equal(h.collect(),0);
  const other=h.snapshot(a);
  assert.equal(h.snapshotRead(ticket),'a');
  assert.equal(h.commit(other,'new'),true);assert.equal(h.commit(ticket,'stale'),false);
  assert.throws(()=>h.commit(ticket,'again'),/consumed/);assert.equal(h.read(a),'new');
  assert.equal(h.collect(),2);
  const c=h.alloc('c'),d=h.alloc('d'),t=h.snapshot(c);
  h.link(c,'d',d);assert.equal(h.commit(t,'bad'),false);assert.equal(h.read(c),'c');
  const z=h.snapshot(c);assert.equal(h.cancel(z),true);assert.throws(()=>h.snapshotRead(z),/consumed/);
}));
test('actual asynchronous completions are deterministic under versioned handoff',async()=>{
  const h=open();
  try{
    const a=h.alloc('queued'),old=h.snapshot(a),newer=h.snapshot(a);
    let release;const blocker=new Promise(resolve=>{release=resolve;});
    const slow=(async()=>{const v=h.snapshotRead(old);await blocker;return h.commit(old,v+' stale');})();
    const fast=(async()=>{await Promise.resolve();return h.commit(newer,'completed');})();
    assert.equal(await fast,true);release();assert.equal(await slow,false);
    assert.equal(h.read(a),'completed');
  } finally{h.close();}
});
test('reject cross-run capabilities, fabricated handles, and close invalidates all',()=>{
  const x=open(),y=open();
  try{
    const a=x.alloc('private'),b=y.alloc('other'),ticket=x.snapshot(a);
    for(const bad of [a,ticket,'node_1_bad'])assert.throws(()=>y.read(bad),/Invalid/);
    assert.throws(()=>x.link(a,'bad',b),/Invalid/);
    assert.throws(()=>y.commit(ticket,'bad'),/Invalid/);
    x.close();x.close();assert.throws(()=>x.read(a),/closed/);
    assert.throws(()=>x.snapshotRead(ticket),/closed/);
    assert.throws(()=>x.stats(),/closed/);assert.equal(y.read(b),'other');
  }finally{x.close();y.close();}
});
test('resource ceilings fail atomically and consuming a lease can free commit budget',()=>{
  const h=open({maxNodes:2,maxEdges:1,maxLeases:1,maxTextBytes:8});
  try{
    const a=h.alloc('aa'),b=h.alloc('bb');
    assert.throws(()=>h.alloc('c'),/node ceiling/);h.link(a,'x',b);
    assert.throws(()=>h.link(a,'y',b),/edge ceiling/);
    const ticket=h.snapshot(a);assert.deepEqual(h.stats(),[2,1,2,1,7]);
    assert.throws(()=>h.snapshot(b),/lease ceiling/);
    assert.throws(()=>h.store(a,'123456'),/byte ceiling/);assert.equal(h.read(a),'aa');
    assert.throws(()=>h.commit(ticket,'1234567'),/byte ceiling/);assert.equal(h.snapshotRead(ticket),'aa');
    assert.equal(h.commit(ticket,'12345'),true);assert.deepEqual(h.stats(),[2,1,2,0,8]);
    assert.throws(()=>h.link(b,'',a),/must not be empty/);
  }finally{h.close();}
});
test('large actual graph: 20,000 nodes exceeds guest list ceiling without recursive traversal',()=>withHeap(h=>{
  const n=20000,ids=Array.from({length:n},(_,i)=>h.alloc(String(i)));
  for(let i=0;i<n;i++){h.link(ids[i],'next',ids[(i+1)%n]);if(i>0)h.unroot(ids[i]);}
  assert.equal(h.collect(),0);assert.equal(h.stats()[0],n);assert.equal(h.stats()[1],n);
  assert.equal(h.edge(ids.at(-1),'next'),ids[0]);
  h.unroot(ids[0]);assert.equal(h.collect(),n);assert.deepEqual(h.stats(),[0,0,0,0,0]);
}));
test('replay of effect trace does not issue capabilities or touch a fresh heap',()=>withHeap(h=>{
  const run=Iron.capture(EXAMPLE,{handlers:h.handlers});
  assert.equal(run.report.status,'ok');
  const replay=Iron.replay(run.tape);
  assert.equal(replay.status,'ok');assert.equal(replay.replayed,true);
  assert.deepEqual(replay.output,run.report.output);
  assert.deepEqual(h.stats(),[0,0,0,0,0]);
}));
test('tree ownership transfer adopts rooted children atomically and detached child remains rooted',()=>withHeap(h=>{
  const parent=h.alloc('p'),left=h.alloc('left'),right=h.alloc('right');
  h.adopt(parent,'left',left);h.adopt(parent,'right',right);
  assert.deepEqual(h.stats().slice(0,4),[3,2,1,0]);
  assert.throws(()=>h.adopt(parent,'again',left),/rooted child/);
  assert.equal(h.detach(parent,'left'),left);
  h.unroot(parent);assert.equal(h.collect(),2);assert.equal(h.read(left),'left');
  h.unroot(left);assert.equal(h.collect(),1);
}));
test('graph marking matches independently computed reachability across 80 random graph cases',()=>withHeap(h=>{
  let state=1729;
  const rand=n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state%n;};
  for(let trial=0;trial<80;trial++){
    const n=2+rand(18),ids=Array.from({length:n},(_,i)=>h.alloc(String(i))),edges=Array.from({length:n},()=>new Set()),roots=new Set();
    for(let i=0;i<n;i++){
      for(let j=0;j<n;j++)if(rand(7)===0){edges[i].add(j);h.link(ids[i],'to'+j,ids[j]);}
      if(rand(4)===0)roots.add(i);else h.unroot(ids[i]);
    }
    const reached=new Set(roots);
    // Independent fixed-point closure via row iteration rather than DFS.
    for(let round=0;round<n;round++)for(let i=0;i<n;i++)if(reached.has(i))for(const j of edges[i])reached.add(j);
    assert.equal(h.collect(),n-reached.size);
    for(let i=0;i<n;i++)if(reached.has(i))assert.equal(h.read(ids[i]),String(i));else assert.throws(()=>h.read(ids[i]),/collected/);
    for(const i of roots)h.unroot(ids[i]);
    assert.equal(h.collect(),reached.size);assert.deepEqual(h.stats(),[0,0,0,0,0]);
  }
}));
test('CLI requires explicit Heap permission and executes the graph with permission',()=>{
  const {spawnSync}=require('node:child_process'),root=path.join(__dirname,'..');
  const args=[path.join(root,'iron.js'),'run',path.join(root,'examples/heap/cyclic-cache.iron'),'--json'];
  const denied=spawnSync(process.execPath,args,{encoding:'utf8'});
  assert.equal(denied.status,2,denied.stderr);assert.equal(JSON.parse(denied.stdout).error.code,'HANDLER');
  const accepted=spawnSync(process.execPath,[...args,'--heap'],{encoding:'utf8'});
  assert.equal(accepted.status,0,accepted.stderr);assert.deepEqual(JSON.parse(accepted.stdout).output,[['child','parent','child','new child','false','0','2','0']]);
});
test('repeated collection has a separate cumulative work budget and fails before mutation',()=>{
  const h=open({maxGcWork:8});
  try{
    const a=h.alloc('x');assert.equal(h.collect(),0);assert.equal(h.collect(),0);
    h.unroot(a);assert.throws(()=>h.collect(),/work ceiling/);
    assert.deepEqual(h.stats(),[1,0,0,0,1]);assert.equal(h.read(a),'x');
  }finally{h.close();}
});
