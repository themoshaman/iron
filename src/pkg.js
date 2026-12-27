'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {TextDecoder}=require('node:util'),Iron=require('./iron');
const digest=data=>'sha256:'+crypto.createHash('sha256').update(data).digest('hex');
const valid=s=>typeof s==='string' && /^[a-z][a-z0-9_-]{0,62}$/.test(s);
const object=v=>v && typeof v==='object' && !Array.isArray(v);
const fail=m=>{throw new Error(m)};
const effect=p=>p==='std.gpu.map'?'Compute.Gpu':p.split('.').slice(0,-1).join('.');
function local(dir,name) {
  if(typeof name!=='string' || name.length>240 || !name.split('/').every(x=>/^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(x) && !x.endsWith('.'))) fail('Expected a local child path.');
  for(const part of name.split('/')) {
    dir=path.join(dir,part);
    const stat=fs.lstatSync(dir);
    if(stat.isSymbolicLink()) fail('Symbolic links are not package inputs.');
  }
  return dir;
}
function read(dir,name,max) {
  const file=local(dir,name),s=fs.statSync(file);
  if(!s.isFile() || s.size>max) fail('Expected a bounded regular file at '+name);
  const bytes=fs.readFileSync(file);
  return {text:new TextDecoder('utf8',{fatal:true}).decode(bytes),id:digest(bytes)};
}
function remoteSpec(spec){
  if(!object(spec)||Object.keys(spec).sort().join(',')!=='sha256,url'||typeof spec.url!=='string'||
     typeof spec.sha256!=='string'||!/^[0-9a-f]{64}$/.test(spec.sha256))fail('Expected pinned url and sha256.');
  const url=new URL(spec.url);
  if(url.username||url.password||url.hash||url.search||!(url.protocol==='https:'||
     (url.protocol==='http:'&&url.hostname==='127.0.0.1')))fail('Use HTTPS without credentials, fragments or query parameters.');
  return url;
}
function remote(root,spec) {
  remoteSpec(spec);
  const cached=read(root,'iron_cache/'+spec.sha256+'.json',524288);
  if(cached.id!=='sha256:'+spec.sha256)fail('Remote digest mismatch.');
  const data=JSON.parse(cached.text);
  if(!object(data)||!object(data.manifest)||typeof data.source!=='string'||Object.keys(data).sort().join(',')!=='manifest,source')
    fail('Invalid remote payload.');
  return data;
}
// Preserve compiler diagnostics in their original package-local source coordinates.
// Concatenation uses a literal LF separator, matching the compiler's lexer.
function locatePosition(pos,locations){
  if(!pos || pos.file || !Number.isInteger(pos.line) || pos.line<1) return pos;
  let loc=locations[0];
  for(const candidate of locations){if(candidate.lineStart>pos.line)break;loc=candidate;}
  if(!loc)return pos;
  const info={...pos,file:loc.file,package:loc.name,line:pos.line-loc.lineStart+1};
  if(pos.fix && (Object.hasOwn(pos.fix,'start') || Object.hasOwn(pos.fix,'end'))){
    const {start,end}=pos.fix;
    if(Number.isInteger(start)&&Number.isInteger(end)&&start>=loc.start&&end>=start&&end<=loc.end)
      info.fix={...pos.fix,start:start-loc.start,end:end-loc.start};
    else delete info.fix;
  }
  return info;
}
function locateError(err,locations){
  if(err?.info)err.info=locatePosition(err.info,locations);
  return err;
}
// Reports are user-facing views; keep trace events, replay snapshots and
// authenticated verification cache records in their original coordinates.
function locateReport(report,locations){
  if(!report?.error || report.error.code==='CLI' || !locations?.length)return report;
  return {...report,error:locatePosition(report.error,locations)};
}
function compileLocated(source,locations,options){
  try{return Iron.compile(source,options);}catch(err){throw locateError(err,locations);}
}
function resolve(root) {
  const base=fs.realpathSync(root), packages=new Map(),symbols=new Map(),active=new Set();
  let bytes=0;
  const load=(dir,name,depth,ancestors=[],spec=null)=>{
    if(depth>24 || packages.size+active.size>=128) fail('Package graph limit exceeded.');
    const packet=spec?remote(base,spec):null;
    const file=packet?{id:'sha256:'+spec.sha256}:read(dir,'iron.json',16384),m=packet?packet.manifest:JSON.parse(file.text);
    if(!object(m) || !valid(m.name) || (name&&name!==m.name) || (m.dependencies!==undefined && !object(m.dependencies)) ||
      !Array.isArray(m.allow) || m.allow.some(x=>typeof x!=='string') || typeof m.entry!=='string' || !m.entry.endsWith('.iron'))
      fail('Expected name, entry, allow and optional dependencies in iron.json.');
    if(Object.keys(m).some(k=>!['name','entry','allow','dependencies'].includes(k))) fail('Unknown manifest field.');
    if(active.has(m.name)) fail('Dependency cycle involving '+m.name);
    if(packages.has(m.name)) fail('Package names must be unique. Duplicate '+m.name);
    active.add(m.name);
    if(Object.keys(m.dependencies||{}).length>64) fail('Too many direct dependencies.');
    const deps=Object.create(null);
    const allow=new Set(m.allow),chain=ancestors.concat([allow]);
    for(const key of Object.keys(m.dependencies||{}).sort()) {
      if(!valid(key)) fail('Invalid dependency name.');
      const ref=m.dependencies[key];
      if(object(ref))deps[key]=load(null,key,depth+1,chain,ref).id;
      else if(packet)fail('Registry dependencies must be pinned.');
      else deps[key]=load(local(dir,ref),key,depth+1,chain).id;
    }
    if(packet&&!/^[a-zA-Z0-9_-]+\.iron$/.test(m.entry))fail('Expected one remote entry name.');
    const src=packet?{text:packet.source,id:digest(packet.source)}:read(dir,m.entry,4*Iron.limits.source);
    bytes+=src.text.length+1;
    if(bytes>Iron.limits.source) fail('Combined package source exceeds the compiler budget.');
    const sourceFile=packet?'registry:'+m.name+'/'+m.entry:path.relative(base,path.resolve(dir,m.entry)).split(path.sep).join('/');
    let tree;
    try{tree=Iron.parse(src.text);}catch(err){throw locateError(err,[{file:sourceFile,name:m.name,lineStart:1,start:0,end:src.text.length}]);}
    const direct=new Set();
    for(const node of tree) {
      if(node.kind==='use') direct.add(effect(node.path));
      if(['fn','gate','kernel','use'].includes(node.kind)) {
        if(symbols.has(node.name)) fail('Conflicting declaration '+node.name);
        symbols.set(node.name,{module:m.name,exported:!!node.exported});
      } else if(depth>0) fail('Dependencies may contain definitions and imports only.');
    }
    const content={name:m.name,manifest:file.id,source:src.id,dependencies:deps};
    const id=digest(JSON.stringify(content));
    const p={id,entry:m.entry,sourceFile,content,src:src.text,tree,allow,chain,ancestors,direct};
    active.delete(m.name);packages.set(m.name,p);return p;
  };
  const top=load(base,null,0);
  const group=[top,...Array.from(packages.values()).filter(p=>p!==top)];
  const source=group.map(p=>p.src).join('\n');
  let locationOffset=0,lineStart=1;
  const locations=group.map(p=>{
    const loc={file:p.sourceFile,name:p.content.name,lineStart,start:locationOffset,end:locationOffset+p.src.length};
    locationOffset+=p.src.length+1;
    lineStart+=p.src.split('\n').length;
    return loc;
  });
  const {effects}=compileLocated(source,locations);
  const records=Object.create(null),audit=[],ceilings=[];
  let offset=0;
  for(const p of group){
    const needed=new Set(p.direct);
    const todo=[...p.tree];
    while(todo.length){
      const n=todo.pop();
      if(n.kind==='call') {
        const s=symbols.get(n.name);
        if(s && s.module!==p.content.name && (!s.exported || !Object.hasOwn(p.content.dependencies,s.module)))
          fail(p.content.name+' cannot call private or undeclared '+n.name);
        for(const e of effects[n.name]||[]) needed.add(e);
      }
      for(const item of Object.values(n)) if(item && typeof item==='object') todo.push(item);
    }
    records[p.id]=p.content;
    const requested=[...new Set([...needed,...p.allow])].sort();
    const denied=requested.filter(e=>p.chain.some(a=>!a.has(e)));
    ceilings.push({name:p.content.name,start:offset,end:offset+p.src.length,
      allow:[...p.allow].filter(e=>p.ancestors.every(a=>a.has(e)))});
    offset+=p.src.length+1;
    audit.push({name:p.content.name,requested,denied,imports:[...p.direct].sort(),id:p.id});
  }
  const lock={format:'iron-lock/1',root:top.id,packages:records,audit};
  return {base,source,locations,ceilings,entry:path.resolve(base,top.entry),
    lock,text:JSON.stringify(lock,null,2)+'\n',denied:audit.some(a=>a.denied.length)};
}
function check(root,action='verify',update=false) {
  const g=resolve(root);
  if(action==='audit') return g;
  compileLocated(g.source,g.locations,{ceilings:g.ceilings});
  if(g.denied) fail('Undeclared package capability. Run iron pkg audit.');
  if(action==='lock'){
    const dest=path.join(g.base,'iron.lock');
    if(update) {
      const tmp=path.join(g.base,'.lock-'+crypto.randomUUID());
      fs.writeFileSync(tmp,g.text,{flag:'wx'}); fs.renameSync(tmp,dest);
    } else fs.writeFileSync(dest,g.text,{flag:'wx'});
  } else if(action!=='verify') fail('Expected pkg lock, pkg audit or pkg verify.');
  if(read(g.base,'iron.lock',1024*1024).text!==g.text) fail('LOCK_MISMATCH. Content or permissions changed.');
  return g;
}
module.exports={resolve,check,digest,remoteSpec,remote,read,local,locateReport};
