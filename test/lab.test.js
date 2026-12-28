'use strict';
// Unit harness for our own generated file. No browser or networking is required.
// Layout, platform fonts, file download behavior and touch interactions are outside this harness.
const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const html=fs.readFileSync(path.resolve(__dirname,'../IRON-Lab-v0.12.0-rc.1.html'),'utf8');
class Stub {
  constructor(){this.children=[];this.value='';this.textContent='';this.classList={toggle(){}};}
  add(o){if (!this.value)this.value=o.value;this.children.push(o);}
  append(o){this.children.push(o);}
  replaceChildren(){this.children=[];}
  setAttribute(k,v){this[k]=v;}
  setSelectionRange(i,j){this.selectionStart=i;this.selectionEnd=j;}
  stepDown(){this.value--;}
  stepUp(){this.value++;}
  find(s){if(this.textContent===s)return this;for(const child of this.children){const node=child.find(s);if(node)return node;}}
}
function openLab() {
  const nodes=Object.fromEntries(Array.from(html.matchAll(/ id="([A-Za-z]+)"/g),m=>[m[1],new Stub()]));
  const document={getElementById:k=>nodes[k],createElement:()=>new Stub(),addEventListener(){}};
  const ctx=vm.createContext({document,performance,innerWidth:1200,Option:class{constructor(label,value){this.value=value;}}});
  const scripts=Array.from(html.matchAll(/<script>([\s\S]*?)<\/script>/g),m=>m[1]);
  assert.equal(scripts.length,2);
  for(const script of scripts)vm.runInContext(script,ctx,{timeout:5000});
  const choose=key=>{nodes.sample.value=key;nodes.sample.onchange()};
  const find=s=>nodes.report.find(s);
  return {choose,find,nodes,ctx};
}
test('embedded engine and simulated approval controls',()=>{
  const {choose,find}=openLab();choose("infinity");
  assert.ok(find('Run passed'));find('Duplicate vote').onclick();assert.ok(find('Waiting for Neon'));
  find('Restore votes').onclick();assert.ok(find('Run passed'));
  choose('revision');assert.ok(find('Output withheld'));find('Try matching sample').onclick();assert.ok(find('Run passed'));
  choose('combo');assert.ok(find('Counterexample found'));find('Fix the condition').onclick();assert.ok(find('Run passed'));
});
test('embedded debugger moves through effects and reproduces output',()=>{
  const {choose,find,nodes}=openLab();choose('effects');nodes.events.onclick();
  assert.ok(find('Clock.now'));find('Next →').onclick();assert.ok(find('Random.draw'));
  find('Next →').onclick();assert.ok(find('Compute.Gpu.map'));find('← Back').onclick();assert.ok(find('Random.draw'));
  find('Replay from start').onclick();assert.ok(find('Replay matched the original output.'));
});
test('embedded editor diagnostic and reviewed fix',()=>{
  const {choose,find,nodes}=openLab();
  for(const k of ['hello','rounds','takes','ownership']) {choose(k);assert.ok(find('Run passed'),k);}
  nodes.source.value='input n:Int = "7" emit n';nodes.source.oninput();nodes.run.onclick();
  assert.ok(find('Run stopped'));find('Apply and recheck').onclick();assert.ok(find('Run passed'));assert.ok(find('7'));
});
test('trace viewer loads a failure and rewinds through local values',()=>{
  const {find,ctx}=openLab();
  const source=fs.readFileSync(path.resolve(__dirname,'../examples/crash.iron'),'utf8');
  const Iron=require('../src/iron');
  const t=Iron.capture(source,{handlers:Iron.simulation()}).tape;
  ctx.loadTrace(JSON.stringify(t));
  assert.ok(find('fault'));assert.ok(find('main  /  average  ·  7:7'));
  find('← Previous').onclick();assert.ok(find('let remaining'));
  find('Replay from start').onclick();assert.ok(find('Replay reproduced the failure.'));
  t.result.status='ok';assert.throws(()=>ctx.loadTrace(JSON.stringify(t)));
});

test('offline lab verifies, replays and navigates a multi-worker incident',()=>{
  const {nodes,find,choose,ctx}=openLab();assert.ok(find('Run stopped'));
  find('Verify repair').onclick();assert.ok(find('1,024 cases checked'));
  find('Run candidate').onclick();assert.ok(find('Run passed'));
  choose('queue');find('Distributed steps').onclick();assert.ok(find('fault'));
  find('← Earlier').onclick();find('Later →').onclick();find('Inspect this span').onclick();assert.ok(find('fault'));
  ctx.loadTrace(fs.readFileSync(path.resolve(__dirname,'../evidence/native/failure.irontrace'),'utf8'));
  assert.ok(find('fault'));nodes.results.onclick();find('Verify repair').onclick();assert.ok(find('Run candidate'));
});
