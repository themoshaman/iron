'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const I=require('../src/iron'),H=require('../src/heap');
const root=path.resolve(__dirname,'..');
test('normal CLI allocates and collects 5,001 nodes using guest IRON expressions',()=>{
 const p=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'run',path.join(root,'examples/foundry/large-graph.iron'),'--heap','--json'],{encoding:'utf8',timeout:30000});assert.equal(p.status,0,p.stderr||p.stdout);
 const r=JSON.parse(p.stdout);assert.deepEqual(r.output,[[5000,5000,5001,0]]);assert.equal(r.effectPass.engine,'IRON');
});
test('persistent explicit heap session processes 20,000 real guest allocations across four bounded executions',()=>{
 const heap=H.open();
 try{
  const init=I.execute('use Heap.alloc\nemit alloc("cache")',{handlers:heap.handlers});assert.equal(init.status,'ok');const handle=init.output[0];
  const source=`input root: Text
input start: Int
use Heap.adopt
use Heap.alloc
use Heap.count
fn batch(p: Text,b: Int) -> Int {
  let accepted = [adopt(p,str(b * 1000 + i),alloc("entry")) for i in range(0,1000)]
  if all(accepted) {len(accepted)} else {0}
}
fn five(p: Text,n: Int) -> Int {sum([batch(p,n+i) for i in range(0,5)])}
emit five(root,start)
emit count(root)`;
  for(let i=0;i<4;i++){const r=I.execute(source,{handlers:heap.handlers,inputs:{root:handle,start:i*5}});assert.equal(r.status,'ok',JSON.stringify(r.error));assert.deepEqual(r.output,[5000,(i+1)*5000]);}
  const done=I.execute('input root: Text\nuse Heap.unroot\nuse Heap.collect\nuse Heap.stats\nemit unroot(root)\nemit collect()\nemit stats()',{handlers:heap.handlers,inputs:{root:handle}});
  assert.equal(done.status,'ok',JSON.stringify(done.error));assert.deepEqual(done.output,[true,20001,[0,0,0,0,0]]);
 }finally{heap.close();}
});
test('standard iron serve CLI hosts real IRON on a temporary loopback port and exits cleanly',async t=>{
 const os=require('node:os'),d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-foundry-api-'));
 const profile=path.join(d,'services.json'),source=path.join(d,'api.iron');
 fs.writeFileSync(profile,JSON.stringify({format:'IRON-SERVICES/1'}));
 fs.writeFileSync(source,'input n: Int[0..100]\nemit n * 2\n');
 const child=cp.spawn(process.execPath,[path.join(root,'iron.js'),'serve',source,'--services',profile],{stdio:['ignore','pipe','pipe']});
 t.after(()=>{if(child.exitCode===null)child.kill('SIGTERM');fs.rmSync(d,{recursive:true,force:true});});
 const address=await new Promise((resolve,reject)=>{
  let text='',timer=setTimeout(()=>reject(Error('Listener startup timed out')),10000);
  child.stdout.on('data',b=>{text+=b;if(text.includes('\n')){clearTimeout(timer);try{resolve(JSON.parse(text.split('\n')[0]));}catch(e){reject(e);}}});
  child.once('error',e=>{clearTimeout(timer);reject(e);});
  child.once('exit',code=>{clearTimeout(timer);reject(Error('Unexpected server exit '+code));});
 });
 assert.equal(address.host,'127.0.0.1');
 const url='http://127.0.0.1:'+address.port+'/run';
 const send=n=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({n})});
 let r=await send(21);assert.equal(r.status,200);assert.deepEqual(await r.json(),{output:[42]});
 r=await send(101);assert.equal(r.status,400);await r.text();
 const stopped=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
 child.kill('SIGTERM');const exit=await stopped;assert.equal(exit.code,0);
});
