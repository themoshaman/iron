(function(root,factory){
  'use strict';
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./iron'), require('./backend'));
  else root.IronUI=factory(root.Iron,null);
})(globalThis,function(Iron,backend){
  'use strict';
  const ID=/^[A-Za-z][A-Za-z0-9_]{0,47}$/;
  const RESERVED=new Set(['__proto__','constructor','prototype','action','payload','render']);
  const kinds=new Set(['Text','Int','Bool','[Text]','[Int]','[Bool]']);
  const fail=m=>{throw new Error('IRON UI: '+m);};
  const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
  const own=(obj,k)=>Object.prototype.hasOwnProperty.call(obj,k);
  function valid(k){return typeof k==='string'&&ID.test(k)&&!RESERVED.has(k);}
  function freeze(v){if(v&&typeof v==='object'&&!Object.isFrozen(v)){for(const key of Object.keys(v))freeze(v[key]);Object.freeze(v);}return v;}
  function checkedText(v,max=Iron.limits.text){if(typeof v!=='string'||v.length>max)fail('Expected text of at most '+max+' characters.');return v;}
  function typed(v,type,bounds){
    if(type.startsWith('[')){
      if(!Array.isArray(v)||v.length>Iron.limits.list)fail('Expected '+type+' within IRON list limit.');
      const item=type.slice(1,-1);
      // Array.from checks holes as undefined; map alone would bypass type checks.
      return freeze(Array.from(v,x=>typed(x,item,null)));
    }
    if(type==='Text')return checkedText(v);
    if(type==='Bool'&&typeof v==='boolean')return v;
    if(type==='Int'&&Number.isSafeInteger(v)&&(!bounds||(v>=bounds[0]&&v<=bounds[1])))return v;
    fail('Value does not match '+type+(bounds?'['+bounds.join('..')+']':'')+'.');
  }
  function allowedKeys(o,keys){if(!plain(o)||Object.keys(o).some(k=>!keys.includes(k)))fail('Unexpected manifest fields.');}
  function manifest(raw){
    allowedKeys(raw,['title','views','actions','wasm']);
    const title=checkedText(raw.title,120);
    if(!Array.isArray(raw.views)||!raw.views.length||raw.views.length>16)fail('Specify 1–16 view slots.');
    if(!Array.isArray(raw.actions)||!raw.actions.length||raw.actions.length>16)fail('Specify 1–16 actions.');
    const views=raw.views.map(v=>{allowedKeys(v,['id','label','type']);if(!valid(v.id)||!kinds.has(v.type))fail('Invalid view slot.');return {id:v.id,label:checkedText(v.label,100),type:v.type};});
    const actions=raw.actions.map(a=>{allowedKeys(a,['id','label','payload','placeholder']);if(!valid(a.id)||!['none','text'].includes(a.payload))fail('Invalid action.');return {id:a.id,label:checkedText(a.label,100),payload:a.payload,placeholder:a.placeholder===undefined?'':checkedText(a.placeholder,100)};});
    for(const rows of [views,actions])if(new Set(rows.map(r=>r.id)).size!==rows.length)fail('Duplicate manifest IDs.');
    let wasm=null;
    if(raw.wasm!==undefined&&raw.wasm!==null){
      allowedKeys(raw.wasm,['kernel','input','view']);
      wasm={kernel:raw.wasm.kernel,input:raw.wasm.input,view:raw.wasm.view};
      if(!Object.values(wasm).every(valid)||!views.some(v=>v.id===wasm.view&&v.type==='Int'))fail('Invalid WASM projection.');
    }
    return freeze({title,views,actions,wasm});
  }
  function inspect(source,m){
    let c;
    try{c=Iron.compile(source);}catch(e){fail(e.info?e.info.code+' '+e.info.line+':'+e.info.column+' '+e.info.message:e.message);}
    if(c.program.some(d=>d.kind==='use')||Object.values(c.effects).some(e=>e.length))fail('UI reducers must be pure; no host effects.');
    const inputs=c.program.filter(d=>d.kind==='input');
    const fields=inputs.filter(d=>d.name!=='action'&&d.name!=='payload').map(d=>{
      if(!valid(d.name)||!kinds.has(d.type))fail('Unsupported state field '+d.name+'.');
      return {name:d.name,type:d.type,bounds:d.bounds||null};
    });
    if(!fields.length||fields.length>32)fail('Specify 1–32 state input fields.');
    for(const k of ['action','payload'])if(!inputs.some(d=>d.name===k&&d.type==='Text'&&!d.bounds))fail('Reducer must declare input '+k+': Text.');
    if(c.program.filter(d=>d.kind==='emit').length!==fields.length+m.views.length)fail('Emit one value per state field followed by one per manifest view.');
    let kernelSource=null;
    if(m.wasm){
      const field=fields.find(f=>f.name===m.wasm.input);
      const k=c.program.find(d=>d.kind==='kernel'&&d.name===m.wasm.kernel);
      if(!k||!field||field.type!=='Int'||!field.bounds||k.args.length!==1||!k.args[0].bounds||field.bounds[0]<k.args[0].bounds[0]||field.bounds[1]>k.args[0].bounds[1])fail('WASM projection requires a bounded Int state field accepted by the kernel.');
      kernelSource=source.slice(k.span[0],k.span[1]);
    }
    return freeze({fields,kernelSource});
  }
  function createProjection(source,rawManifest){
    if(!backend)fail('Build WASM projection on the host.');
    const m=manifest(rawManifest),desc=inspect(source,m);
    if(!m.wasm)return null;
    const bytes=backend.build(desc.kernelSource,'wasm');
    return {source:desc.kernelSource,bytes:Uint8Array.from(bytes)};
  }
  function verifyProjection(p,desc,m){
    if(!m.wasm){if(p)fail('Undeclared WASM projection.');return null;}
    if(!p||p.source!==desc.kernelSource)fail('Kernel changed; rebuild the WASM bundle.');
    if(backend){
      const exact=backend.build(desc.kernelSource,'wasm');
      if(!p.bytes||exact.length!==p.bytes.length||exact.some((x,i)=>x!==p.bytes[i]))fail('WASM bytes do not match regeneration.');
    }
    // No imports are admitted. Bundle bytes are generated by the IRON backend.
    // The interpreter still independently checks the result on every transaction.
    const module=new WebAssembly.Module(p.bytes);
    if(WebAssembly.Module.imports(module).length)fail('WASM projection cannot import host services.');
    const exports=WebAssembly.Module.exports(module);
    const wanted='iron_'+m.wasm.kernel;
    if(exports.length!==1||exports[0].name!==wanted||exports[0].kind!=='function')fail('WASM projection export mismatch.');
    return new WebAssembly.Instance(module,{}).exports[wanted];
  }
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  function stateFrom(fields,values){
    if(!plain(values)||Object.keys(values).length!==fields.length||fields.some(f=>!own(values,f.name)))fail('State schema does not match.');
    const result=Object.create(null);
    for(const f of fields)result[f.name]=typed(values[f.name],f.type,f.bounds);
    return freeze(result);
  }
  function createApp({source,manifest:rawManifest,projection=null,initialState=null}){
    const m=manifest(rawManifest);
    let desc=inspect(source,m),project=verifyProjection(projection,desc,m);
    const listeners=new Set();
    let busy=false,revision=0;
    let currentSource=source,oldSource=null;
    let current=null;
    function evaluate(src,d,wasm,previous,action,payload){
      const inputs=Object.assign(Object.create(null),previous||{},{action,payload});
      const r=Iron.execute(src,{inputs});
      if(r.status!=='ok'||r.error)fail('Reducer withheld: '+(r.error?r.error.code+' '+r.error.line+':'+r.error.column+' '+r.error.message:r.status));
      if(r.output.length!==d.fields.length+m.views.length)fail('Reducer output count mismatch.');
      const state=stateFrom(d.fields,Object.fromEntries(d.fields.map((f,i)=>[f.name,r.output[i]])));
      if(action==='render'&&previous&&!same(state,previous))fail('Render event must not change state.');
      const view=Object.create(null);
      m.views.forEach((v,i)=>{view[v.id]=typed(r.output[d.fields.length+i],v.type,null);});
      if(wasm){
        const actual=wasm(state[m.wasm.input]);
        if(actual!==view[m.wasm.view])fail('WASM projection disagrees with IRON view; transaction withheld.');
      }
      return freeze({state,view,wasmVerified:!!wasm});
    }
    current=evaluate(source,desc,project,initialState===null?null:stateFrom(desc.fields,initialState),'render','');
    function snapshot(){return freeze({...current,revision});}
    function changed(next,nextSource=currentSource,nextDesc=desc,nextProject=project,previousSource=oldSource){
      current=next;currentSource=nextSource;desc=nextDesc;project=nextProject;oldSource=previousSource;revision++;
      const s=snapshot();
      // Subscribers are observers, not authorities. One failing observer
      // cannot falsify the commit or interrupt other observers.
      for(const fn of [...listeners])try{fn(s);}catch{}
      return s;
    }
    function transaction(fn){if(busy)fail('Reentrant transaction.');busy=true;try{return fn();}finally{busy=false;}}
    function swap(nextSource){
      const nd=inspect(nextSource,m);
      if(!same(nd.fields,desc.fields))fail('Hot swap must preserve the state schema.');
      if(nd.kernelSource!==desc.kernelSource)fail('Kernel changed; rebuild the WASM bundle.');
      const next=evaluate(nextSource,nd,project,current.state,'render','');
      return {next,nd};
    }
    return Object.freeze({
      manifest:m,
      schema:()=>desc.fields,
      source:()=>currentSource,
      snapshot,
      subscribe(fn){if(typeof fn!=='function')fail('Expected observer.');listeners.add(fn);return ()=>listeners.delete(fn);},
      dispatch(action,payload=''){return transaction(()=>{
        const a=m.actions.find(a=>a.id===action);
        if(!a)fail('Unknown action.');
        checkedText(payload,2048);
        if(a.payload==='none'&&payload!=='')fail('Action does not accept payload.');
        return changed(evaluate(currentSource,desc,project,current.state,action,payload));
      });},
      hotSwap(nextSource){return transaction(()=>{
        const {next,nd}=swap(nextSource);
        return changed(next,nextSource,nd,project,currentSource);
      });},
      rollback(){return transaction(()=>{
        if(oldSource===null)fail('No previous version.');
        const {next,nd}=swap(oldSource);
        return changed(next,oldSource,nd,project,null);
      });}
    });
  }
  // Browser adapter renders a declarative view manifest with fixed tags.
  // User-controlled strings never become markup, executable attributes or URLs.
  function mount(root,app){
    if(!root||!root.ownerDocument)fail('Expected DOM root.');
    const doc=root.ownerDocument,m=app.manifest;
    const make=(tag,value)=>{const e=doc.createElement(tag);if(value!==undefined)e.textContent=value;return e;};
    const heading=make('h1',m.title);
    const status=make('p');status.id='status';status.setAttribute('aria-live','polite');
    const display=make('section');display.id='view';display.setAttribute('aria-label','Reactive view');
    const controls=make('section');controls.className='controls';controls.setAttribute('aria-label','Actions');
    function attempt(fn){try{fn();status.textContent='Committed · revision '+app.snapshot().revision;}catch(e){status.textContent=e.message;}}
    for(const a of m.actions){
      const form=make('form');form.className='action';let input;
      if(a.payload==='text'){
        input=make('input');input.type='text';input.maxLength=2048;input.id='input_'+a.id;input.placeholder=a.placeholder;
        const label=make('label',a.label);label.htmlFor=input.id;form.append(label,input);
      }
      const button=make('button',a.label);button.type='submit';button.id='act_'+a.id;form.append(button);
      form.addEventListener('submit',event=>{event.preventDefault();attempt(()=>app.dispatch(a.id,input?input.value:''));});
      controls.append(form);
    }
    const details=make('details');const summary=make('summary','Edit IRON logic · transactional hot swap');const textarea=make('textarea');
    textarea.id='source';textarea.rows=15;textarea.setAttribute('aria-label','IRON source');textarea.value=app.source();
    const save=make('button','Apply hot swap');save.type='button';save.id='swap';save.addEventListener('click',()=>attempt(()=>app.hotSwap(textarea.value)));
    const rewind=make('button','Rollback code');rewind.type='button';rewind.id='rollback';rewind.addEventListener('click',()=>attempt(()=>{app.rollback();textarea.value=app.source();}));
    details.append(summary,textarea,save,rewind);
    function render(s){
      const fragment=doc.createDocumentFragment();
      for(const v of m.views){
        const section=make('article');section.className='card';section.append(make('h2',v.label));
        const val=s.view[v.id];
        let body;
        if(Array.isArray(val)){
          body=make('ul');for(const item of val)body.append(make('li',String(item)));
          if(!val.length)body.append(make('li','No entries'));
        } else body=make('p',String(val));
        body.id='view_'+v.id;
        section.append(body);fragment.append(section);
      }
      const meta=make('p','Revision '+s.revision+(s.wasmVerified?' · IRON + verified WASM projection':' · IRON interpreter'));meta.id='meta';fragment.append(meta);
      display.replaceChildren(fragment);
    }
    root.replaceChildren(heading,status,controls,display,details);
    render(app.snapshot());const dispose=app.subscribe(render);status.textContent='Ready';
    return Object.freeze({dispose});
  }
  return Object.freeze({manifest,inspect,createProjection,createApp,mount});
});
