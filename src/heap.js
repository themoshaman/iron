'use strict';
// Dynamic graph arena. All mutable state is per run and private to the
// explicitly authorized Heap handler. The guest only receives opaque tokens.
const {randomBytes}=require('node:crypto');
const DEFAULTS=Object.freeze({maxNodes:100000,maxEdges:300000,maxLeases:10000,maxTextBytes:32*1024*1024,maxGcWork:20000000});
const bytes=s=>Buffer.byteLength(s,'utf8');
function text(v,limit,name){
  if(typeof v!=='string'||v.length>limit)throw Error(name+' must be Text of at most '+limit+' characters.');
  return v;
}
function open(options={}){
  const config={...DEFAULTS,...options};
  for(const k of Object.keys(config)){
    if(!Object.hasOwn(DEFAULTS,k)||!Number.isSafeInteger(config[k])||config[k]<1||config[k]>DEFAULTS[k])
      throw Error('Invalid heap ceiling '+k+'.');
  }
  const nodes=new Map(),leases=new Map(),roots=new Set();
  let edgeCount=0,textBytes=0,closed=false;
  let serial=0,gcWork=0;
  const live=()=>{if(closed)throw Error('Heap arena closed.');};
  function node(id){
    live();
    const n=nodes.get(id);
    if(!n)throw Error('Invalid or collected node token.');
    return n;
  }
  function lease(id){
    live();
    const l=leases.get(id);
    if(!l)throw Error('Invalid or consumed lease token.');
    return l;
  }
  function budget(delta){
    if(textBytes+delta>config.maxTextBytes)throw Error('Heap Text/edge-label byte ceiling exceeded.');
  }
  function bump(n){
    if(n.revision===Number.MAX_SAFE_INTEGER)throw Error('Heap revision ceiling exceeded.');
    n.revision++;
  }
  function fresh(kind){
    if(serial===Number.MAX_SAFE_INTEGER)throw Error('Heap handle serial exhausted.');
    return kind+'_'+(++serial)+'_'+randomBytes(24).toString('base64url');
  }
  const alloc=v=>{
    live();text(v,16384,'Node payload');
    if(nodes.size>=config.maxNodes)throw Error('Heap node ceiling exceeded.');
    const count=bytes(v);budget(count);
    const id=fresh('node');
    nodes.set(id,{value:v,revision:0,edges:new Map()});
    roots.add(id);textBytes+=count;
    return id;
  };
  const read=id=>node(id).value;
  const root=id=>{node(id);roots.add(id);return true;};
  const unroot=id=>{node(id);return roots.delete(id);};
  const store=(id,v)=>{
    const n=node(id);text(v,16384,'Node payload');
    if(n.value===v)return false;
    const delta=bytes(v)-bytes(n.value);
    budget(delta);bump(n);
    n.value=v;textBytes+=delta;
    return true;
  };
  const link=(from,key,to)=>{
    const n=node(from);node(to);text(key,256,'Edge label');
    if(!key.length)throw Error('Edge label must not be empty.');
    const prev=n.edges.get(key);
    if(prev===to)return false;
    if(prev===undefined){
      if(edgeCount>=config.maxEdges)throw Error('Heap edge ceiling exceeded.');
      budget(bytes(key));
    }
    bump(n);
    if(prev===undefined){edgeCount++;textBytes+=bytes(key);}
    n.edges.set(key,to);
    return true;
  };
  const unlink=(from,key)=>{
    const n=node(from);text(key,256,'Edge label');
    if(!n.edges.has(key))return false;
    bump(n);n.edges.delete(key);edgeCount--;textBytes-=bytes(key);
    return true;
  };
  const has=(from,key)=>{text(key,256,'Edge label');return node(from).edges.has(key);};
  const edge=(from,key)=>{
    text(key,256,'Edge label');
    const destination=node(from).edges.get(key);
    if(destination===undefined)throw Error('Unknown edge label.');
    node(destination);return destination;
  };
  const count=id=>node(id).edges.size;
  const adopt=(parent,key,child)=>{
    node(child);
    if(!roots.has(child))throw Error('Adopt requires a rooted child.');
    link(parent,key,child);roots.delete(child);return true;
  };
  const detach=(parent,key)=>{
    const child=edge(parent,key);
    unlink(parent,key);roots.add(child);return child;
  };
  const snapshot=id=>{
    const n=node(id);
    if(leases.size>=config.maxLeases)throw Error('Heap lease ceiling exceeded.');
    budget(bytes(n.value));
    const ticket=fresh('lease');
    leases.set(ticket,{id,value:n.value,revision:n.revision});
    textBytes+=bytes(n.value);
    return ticket;
  };
  const snapshotRead=ticket=>lease(ticket).value;
  function consume(ticket,l){
    leases.delete(ticket);textBytes-=bytes(l.value);
  }
  const commit=(ticket,v)=>{
    const l=lease(ticket);text(v,16384,'Node payload');
    const n=node(l.id);
    if(n.revision!==l.revision){consume(ticket,l);return false;}
    // Account for the simultaneously consumed snapshot, to allow atomic
    // commits at the ceiling. Rejecting a budget keeps the ticket alive.
    const delta=bytes(v)-bytes(n.value)-bytes(l.value);
    budget(delta);
    if(v!==n.value)bump(n);
    n.value=v;textBytes+=delta;leases.delete(ticket);
    return true;
  };
  const cancel=ticket=>{const l=lease(ticket);consume(ticket,l);return true;};
  const collect=()=>{
    live();
    // Precharge a conservative full-arena visit estimate before touching
    // state, so repeated sweeps cannot evade the separate work ceiling.
    const cost=nodes.size*2+edgeCount*2+roots.size+leases.size+1;
    if(gcWork+cost>config.maxGcWork)throw Error('Heap collection work ceiling exceeded.');
    gcWork+=cost;
    const marked=new Set(),pending=[];
    const push=id=>{if(!marked.has(id)){marked.add(id);pending.push(id);}};
    for(const id of roots)push(id);
    for(const l of leases.values())push(l.id);
    while(pending.length){
      const n=nodes.get(pending.pop());
      for(const next of n.edges.values())push(next);
    }
    let removed=0;
    for(const [id,n] of nodes){
      if(marked.has(id))continue;
      edgeCount-=n.edges.size;
      textBytes-=bytes(n.value);
      for(const key of n.edges.keys())textBytes-=bytes(key);
      nodes.delete(id);removed++;
    }
    return removed;
  };
  const stats=()=>{live();return [nodes.size,edgeCount,roots.size,leases.size,textBytes];};
  const close=()=>{if(!closed){closed=true;nodes.clear();roots.clear();leases.clear();edgeCount=0;textBytes=0;}};
  const functions={alloc,read,root,unroot,store,link,unlink,has,edge,count,adopt,detach,snapshot,snapshotRead,commit,cancel,collect,stats};
  const handlers=Object.freeze(Object.fromEntries(Object.entries(functions).map(([name,f])=>['Heap.'+name,args=>f(...args)])));
  return Object.freeze({...functions,handlers,close});
}
module.exports={open,DEFAULTS};
