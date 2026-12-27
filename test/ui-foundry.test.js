'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),crypto=require('node:crypto');
const UI=require('../src/ui-runtime'),Build=require('../src/ui-build');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'apps/web/queue.iron'),'utf8');
const manifest=require('../apps/web/queue.ui.json');
const app=opts=>UI.createApp({source,manifest,projection:UI.createProjection(source,manifest),...opts});
const json=x=>JSON.parse(JSON.stringify(x));
test('typed reactive model executes actual IRON and WASM under Node; snapshots immutable',()=>{
  const a=app(),before=a.snapshot();
  assert.equal(before.wasmVerified,true);assert.equal(before.view.score,3);
  const one=a.dispatch('complete');assert.equal(one.state.completed,1);assert.equal(one.view.score,4);
  assert.equal(one.view.progress,'1/3');assert.match(one.view.tasks[0],/^✓/);
  const two=a.dispatch('add','Regression');assert.equal(two.view.progress,'1/4');assert.equal(two.state.tasks.at(-1),'Regression');
  assert.throws(()=>two.state.tasks.push('unobserved write'));
  assert.equal(before.state.completed,0);assert.equal(before.state.tasks.length,3);
  assert.equal(a.dispatch('rename','Production').view.heading,'Production');
  assert.equal(a.dispatch('reset').view.progress,'0/4');
});
test('state handoff uses identical input schema and rejects invalid/extra/sparse data',()=>{
  const a=app();a.dispatch('complete');a.dispatch('add','Backend task');
  const b=app({initialState:json(a.snapshot().state)});
  assert.deepEqual(json(a.snapshot().state),json(b.snapshot().state));
  assert.deepEqual(json(a.snapshot().view),json(b.snapshot().view));
  assert.throws(()=>app({initialState:{tasks:['x'],completed:2,title:'x'}}),/withheld/);
  assert.throws(()=>app({initialState:{tasks:['x'],completed:101,title:'x'}}),/Value does not match/);
  assert.throws(()=>app({initialState:{tasks:['x'],completed:0,title:'x',extra:1}}),/schema/);
  assert.throws(()=>app({initialState:{tasks:Array(2),completed:0,title:'x'}}),/Expected text/);
  assert.throws(()=>a.dispatch('unknown'),/Unknown action/);
  assert.throws(()=>a.dispatch('complete','unexpected'),/does not accept/);
  assert.throws(()=>a.dispatch('add','x'.repeat(2049)),/at most 2048/);
  // No action failure may commit a revision.
  assert.equal(a.snapshot().revision,2);
});
test('transactional hot swap/rollback preserves state and affects later actions; observer failures isolated',()=>{
  const a=app();const seen=[];
  a.subscribe(()=>{throw Error('observer failed');});a.subscribe(s=>seen.push(s.revision));
  const unsubscribe=a.subscribe(()=>assert.throws(()=>a.dispatch('reset'),/Reentrant/));
  a.dispatch('complete');
  const first=a.snapshot();
  const v2=source.replace('completed + 1','completed + 2').replace('Foundry Queue','NEW DEFAULT');
  const ss=a.hotSwap(v2);
  assert.deepEqual(json(ss.state),json(first.state));assert.equal(ss.revision,2);
  assert.equal(a.dispatch('complete').state.completed,3);
  const rolled=a.rollback();assert.equal(rolled.state.completed,3);assert.equal(a.source(),source);
  a.dispatch('reset');assert.equal(a.dispatch('complete').state.completed,1);
  assert.throws(()=>a.rollback(),/No previous/);assert.deepEqual(seen,[1,2,3,4,5,6]);
  unsubscribe();
});
test('failed swap and failed event do not mutate committed source, state, view, revision or rollback',()=>{
  const a=app();a.dispatch('complete');const before=a.snapshot();
  for(const [candidate,message] of [
    ['broken syntax',/SYNTAX|TYPE/],
    [source.replace('completed: Int[0..100]','completed: Int[0..99]'),/state schema/],
    [source+'\nuse Clock.now as t',/pure/],
    [source.replace('x * x + 3','x * x + 4'),/Kernel changed/],
    [source.replace('emit nextCompleted','emit 101'),/Value does not match/],
    [source.replace('emit nextTitle\nemit nextTitle','emit nextTitle\nemit 7'),/Expected text/],
    [source.replace('emit scoreReference(nextCompleted)','emit scoreReference(nextCompleted) + 1'),/WASM projection disagrees/],
    [source.replace('min(len(nextTasks), completed + 1)','min(len(nextTasks), completed + 1)').replace('if action == "complete"','if action == "render"'),/Render event must not change/],
    [source.replace('emit scoreReference(nextCompleted)','emit scoreReference(nextCompleted) / 0'),/withheld/],
  ]) {
    assert.throws(()=>a.hotSwap(candidate),message);
    assert.deepEqual(a.snapshot(),before);assert.equal(a.source(),source);
  }
  const eventTrap=source.replace('min(len(nextTasks), completed + 1)','completed / 0');
  a.hotSwap(eventTrap);const installed=a.snapshot();
  assert.throws(()=>a.dispatch('complete'),/withheld/);
  assert.deepEqual(a.snapshot(),installed);assert.equal(a.source(),eventTrap);
  a.rollback();assert.equal(a.dispatch('complete').state.completed,2);
});
test('manifest validates schema, WASM bytes regenerated on host, optional pure non-WASM generic app',()=>{
  const p=UI.createProjection(source,manifest);
  assert.ok(WebAssembly.validate(p.bytes));assert.equal(p.bytes.length,72);
  const altered={source:p.source,bytes:p.bytes.slice()};altered.bytes[altered.bytes.length-11]^=1;
  assert.throws(()=>app({projection:altered}),/regeneration/);
  assert.throws(()=>app({projection:null}),/rebuild/);
  assert.throws(()=>app({manifest:{...manifest,views:[manifest.views[0],manifest.views[0]]}}),/Duplicate/);
  assert.throws(()=>UI.manifest({...manifest,actions:[{id:'constructor',label:'x',payload:'none'}]}),/Invalid action/);
  const src='input count: Int = 0\ninput action: Text\ninput payload: Text\nlet next = if action == "inc" { count + 1 } else { count }\nemit next\nemit next';
  const m={title:'Plain',views:[{id:'counter',label:'Counter',type:'Int'}],actions:[{id:'inc',label:'Increment',payload:'none'}]};
  const plain=UI.createApp({source:src,manifest:m});
  assert.equal(plain.dispatch('inc').view.counter,1);assert.equal(plain.snapshot().wasmVerified,false);
});
class Node {
  constructor(doc,tag){this.ownerDocument=doc;this.tagName=tag;this.childNodes=[];this.listeners={};this.attrs={};this.value='';this._text='';}
  set textContent(v){this._text=String(v);this.childNodes=[];}
  get textContent(){return this._text+this.childNodes.map(n=>n.textContent).join('');}
  setAttribute(k,v){this.attrs[k]=v;}
  append(...rows){for(const row of rows){if(row.tagName==='#fragment')this.append(...row.childNodes);else this.childNodes.push(row);}}
  replaceChildren(...rows){this._text='';this.childNodes=[];this.append(...rows);}
  addEventListener(k,fn){this.listeners[k]=fn;}
  fire(k){assert.ok(this.listeners[k],k);this.listeners[k]({preventDefault(){}});}
  submit(button){assert.equal(button.tagName,'button');this.fire('submit');}
  find(pred){if(pred(this))return this;for(const c of this.childNodes){const node=c.find(pred);if(node)return node;}}
}
function dom(html){
  const document={createElement(tag){return new Node(document,tag);},createDocumentFragment(){return new Node(document,'#fragment');},getElementById(id){return main.find(n=>n.id===id);}};
  const main=new Node(document,'main');main.id='app';
  const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m=>m[1]);
  assert.equal(scripts.length,1);
  const ctx=vm.createContext({document});
  vm.runInContext(scripts[0],ctx,{timeout:5000});
  const at=id=>{const n=document.getElementById(id);assert.ok(n,id);return n;};
  const dispatch=(id,text)=>{if(text!==undefined)at('input_'+id).value=text;const button=at('act_'+id);main.find(n=>n.tagName==='form'&&n.childNodes.includes(button)).submit(button);};
  return {main,dispatch,at,ctx};
}
test('generated browser scripts execute in isolated DOM-contract harness with Node parity and XSS controls',()=>{
  const html=Build.bundle(source,manifest),d=dom(html),server=app();
  assert.equal(d.at('view_progress').textContent,'0/3');
  const hostile='</script><script>globalThis.pwned=1</script><img src=x onerror="globalThis.pwned=1">';
  for(const [id,payload] of [['complete'],['add',hostile],['rename',hostile],['complete'],['reset'],['complete']]){
    server.dispatch(id,payload||'');d.dispatch(id,payload);
    const s=server.snapshot();
    assert.equal(d.at('view_heading').textContent,s.view.heading);
    assert.equal(d.at('view_progress').textContent,s.view.progress);
    assert.equal(d.at('view_score').textContent,String(s.view.score));
    assert.deepEqual(d.at('view_tasks').childNodes.map(n=>n.textContent),s.view.tasks);
  }
  assert.equal(d.at('view_heading').textContent,hostile);assert.equal(d.ctx.pwned,undefined);
  assert.equal(d.main.find(n=>n.tagName==='img'||n.tagName==='script'),undefined);
  d.at('source').value=source.replace('completed + 1','completed + 2');
  d.at('swap').fire('click');d.dispatch('complete');
  assert.equal(d.at('view_progress').textContent,'3/4');assert.equal(d.at('view_score').textContent,'12');
  d.at('source').value='invalid';d.at('swap').fire('click');
  assert.match(d.at('status').textContent,/IRON UI:/);assert.equal(d.at('view_progress').textContent,'3/4');
  d.at('rollback').fire('click');d.dispatch('reset');d.dispatch('complete');
  assert.equal(d.at('view_progress').textContent,'1/4');assert.match(d.at('meta').textContent,/WASM projection/);
});
test('offline build escapes source/manifest data and hashes exact CSP script/style; file write exclusive',()=>{
  const injected=source.replace('"Foundry Queue"',JSON.stringify('</script><script>globalThis.pwned=1</script>'));
  const html=Build.bundle(injected,{...manifest,title:'<img src=x onerror="globalThis.pwned=1">'});
  assert.equal([...html.matchAll(/<script>/g)].length,1);
  assert.ok(html.includes("connect-src 'none'"));assert.ok(html.includes("'wasm-unsafe-eval'"));
  for(const tag of ['script','style']){
    const content=html.match(new RegExp('<'+tag+'>([\\s\\S]*?)</'+tag+'>'))[1];
    const hash=crypto.createHash('sha256').update(content).digest('base64');
    assert.ok(html.includes("'sha256-"+hash+"'"));
  }
  const d=dom(html);
  assert.equal(d.ctx.pwned,undefined);assert.equal(d.at('view_heading').textContent,'</script><script>globalThis.pwned=1</script>');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-ui-'));
  try{
    const out=path.join(dir,'app.html'),jsonPath=path.join(root,'apps/web/queue.ui.json'),ironPath=path.join(root,'apps/web/queue.iron');
    const result=Build.build(ironPath,jsonPath,out);assert.equal(result.status,'built');
    assert.equal(result.bytes,fs.statSync(out).size);
    assert.throws(()=>Build.build(ironPath,jsonPath,out),/EEXIST/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('network stdlib real loopback JSON service and UI share the exact strict IRON reducer',async()=>{
  const {serve}=require('../src/network-service'),{once}=require('node:events');
  const a=app(),server=serve(source,{port:0});
  try{
    await once(server,'listening');
    const endpoint='http://127.0.0.1:'+server.address().port+'/run';
    for(const [action,payload] of [['complete',''],['add','Server-parity task'],['rename','Shared source'],['complete',''],['reset','']]){
      const state=a.snapshot().state;
      const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...state,action,payload})});
      assert.equal(response.status,200);
      const report=await response.json(),local=a.dispatch(action,payload);
      const want=[...a.schema().map(f=>local.state[f.name]),...a.manifest.views.map(v=>local.view[v.id])];
      assert.deepEqual(report.output,json(want));
    }
    const bad=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({tasks:['x'],completed:200,title:'x',action:'render',payload:''})});
    assert.equal(bad.status,400);const rejected=await bad.json();assert.equal(rejected.status,'error');
    assert.equal(a.snapshot().state.completed,0);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
