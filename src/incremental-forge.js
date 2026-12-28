'use strict';
// Tier 1 editor/workspace checks. This is intentionally not the production
// build/run/verify entry point: no contract proof, code generation or runtime.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {TextDecoder}=require('node:util'),Iron=require('./iron');
// Cache v2 separates records from still-running v1 processes, whose identity
// function read upgraded source bytes from disk rather than the loaded code.
// This version is part of both compiler/key derivation and authenticated envelopes.
const FORMAT='iron-forge-workspace/1',CACHE_FORMAT='iron-forge-cache/2';
const MAX_MODULES=10000,MAX_MANIFEST=2*1024*1024,MAX_AST=32*1024*1024,MAX_SUMMARY=8*1024*1024;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const workspaceSha=sha(fs.readFileSync(__filename));
const directives=require('./progressive-forge');
const identity=()=>sha(JSON.stringify({version:Iron.version,core:Iron.loadedSourceSha256,workspace:workspaceSha,directives:directives.loadedSourceSha256,format:CACHE_FORMAT}));
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const validName=x=>typeof x==='string'&&/^[a-zA-Z_][a-zA-Z0-9_-]{0,127}$/.test(x);
const h=(...x)=>sha(JSON.stringify(x));
function need(ok,msg){if(!ok)throw Error(msg);}
function safeDir(p,create=false){
 if(create&&!fs.existsSync(p))try{fs.mkdirSync(p,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
 const t=fs.lstatSync(p);need(t.isDirectory()&&!t.isSymbolicLink(),'Invalid cache/workspace directory: '+p);
 return p;
}
function privateDir(p,create=false){
 safeDir(p,create);
 const t=fs.lstatSync(p);
 if(process.platform!=='win32'){need(t.uid===process.getuid()&&(t.mode&0o077)===0,'Forge cache directory must be private and owner-only: '+p);}
 return p;
}
function noSymlinkPath(p){
 const absolute=path.resolve(p),parsed=path.parse(absolute);let q=parsed.root;
 for(const part of absolute.slice(parsed.root.length).split(path.sep).filter(Boolean)){
  q=path.join(q,part);
  if(fs.existsSync(q))need(!fs.lstatSync(q).isSymbolicLink(),'Symbolic link in cache path: '+q);
 }
}
function cacheSecret(directory){
 const file=path.join(directory,'.auth-key');
 // Publish only a fully written key. A competing first-open either sees
 // the old authority or atomically links its own complete candidate.
 if(!fs.existsSync(file)){
  const tmp=path.join(directory,'.auth-key-'+crypto.randomUUID());
  try{
   fs.writeFileSync(tmp,crypto.randomBytes(32),{flag:'wx',mode:0o600});
   try{fs.linkSync(tmp,file);}catch(e){if(e.code!=='EEXIST')throw e;}
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
 }
 need(!fs.lstatSync(file).isSymbolicLink(),'Symbolic cache key refused.');
 const st=fs.lstatSync(file);
 if(process.platform!=='win32')need(st.uid===process.getuid()&&(st.mode&0o077)===0,'Forge cache key must be owner-only.');
 const key=readRegular(file,32);need(key.length===32,'Invalid Forge cache key.');return key;
}
// Cache authentication is local to this machine/user, not a project asset.
// Never accept an imported workspace's .auth-key as authority.
function independentRoot(){
 if(process.platform==='win32')return null;
 const base=fs.realpathSync(os.tmpdir());
 const directory=path.join(base,'iron-forge-local-v2-'+process.getuid());
 noSymlinkPath(directory);privateDir(directory,true);
 return directory;
}
function defaultCache(scope){
 const root=independentRoot();return root?path.join(root,'scope-'+sha(path.resolve(scope))):null;
}
function localFile(root,name){
 need(typeof name==='string'&&name.length<=512&&name.endsWith('.iron')&&
   name.split('/').every(p=>/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(p)&&!p.endsWith('.')),'Expected a local .iron module path.');
 let file=root;for(const part of name.split('/')){file=path.join(file,part);try{need(!fs.lstatSync(file).isSymbolicLink(),'Symbolic links are not Forge inputs: '+name);}catch(e){if(e.code!=='ENOENT')throw e;}}
 return file;
}
function readRegular(file,max,cacheRecord=false){
 const before=fs.lstatSync(file);
 need(!before.isSymbolicLink(),'Symbolic file refused: '+file);
 // A malformed cache record must be a miss, not a blocking FIFO open.
 // O_NONBLOCK also covers replacement by a FIFO between lstat and open;
 // the existing opened-descriptor regular-file and size checks still apply.
 if(cacheRecord)need(before.isFile(),'Expected bounded regular input: '+file);
 const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(cacheRecord?(fs.constants.O_NONBLOCK||0):0));
 try{const st=fs.fstatSync(fd);need(st.isFile()&&st.size<=max,'Expected bounded regular input: '+file);
  const b=fs.readFileSync(fd);need(b.length<=max,'Input exceeds size limit: '+file);return b;
 }finally{fs.closeSync(fd);}
}
function parseManifest(root){
 const f=path.join(root,'iron-forge.json');need(!fs.lstatSync(f).isSymbolicLink(),'Manifest may not be symbolic link.');
 const bytes=readRegular(f,MAX_MANIFEST),m=require('./input-json').parseInputJson(new TextDecoder('utf8',{fatal:true}).decode(bytes));
 need(obj(m)&&m.format===FORMAT&&obj(m.modules)&&Object.keys(m).every(k=>['format','modules'].includes(k)),'Expected '+FORMAT+' manifest.');
 const modules=new Map(),reverse=new Map(),paths=new Set();
 for(const [name,row] of Object.entries(m.modules)){
  need(validName(name)&&obj(row)&&Object.keys(row).every(k=>['file','dependencies','allow','strictTypes'].includes(k))&&
    Array.isArray(row.dependencies)&&row.dependencies.every(validName)&&new Set(row.dependencies).size===row.dependencies.length&&
    (row.allow===undefined||(Array.isArray(row.allow)&&row.allow.every(e=>typeof e==='string'&&/^[A-Za-z][A-Za-z0-9_.]*$/.test(e))&&new Set(row.allow).size===row.allow.length))&&
    (row.strictTypes===undefined||typeof row.strictTypes==='boolean'),'Invalid module '+name+'.');
  const file=localFile(root,row.file);need(!paths.has(file),'Two modules share '+row.file+'.');paths.add(file);
  modules.set(name,{name,file,relative:row.file,deps:row.dependencies.slice().sort(),allow:row.allow?.slice().sort()??null,strictTypes:!!row.strictTypes});reverse.set(name,[]);
 }
 need(modules.size>0&&modules.size<=MAX_MODULES,'Forge module count exceeds bound.');
 const indegree=new Map();
 for(const [name,m] of modules){indegree.set(name,m.deps.length);for(const d of m.deps){need(modules.has(d)&&d!==name,'Unknown/self dependency '+d+' in '+name+'.');reverse.get(d).push(name);}}
 // Deterministic topological order, cycle refusal. Manifest insertion order
 // breaks ties without affecting per-module cache identity.
 const ready=[...modules.keys()].filter(n=>indegree.get(n)===0),order=[];
 for(let i=0;i<ready.length;i++){const n=ready[i];order.push(n);for(const d of reverse.get(n)){const left=indegree.get(d)-1;indegree.set(d,left);if(!left)ready.push(d);}}
 need(order.length===modules.size,'Cyclic Forge workspace dependencies.');
 const rank=new Map(order.map((n,i)=>[n,i]));
 return {modules,reverse,order,rank,manifestHash:sha(bytes),manifestPath:f};
}
class Cache {
 constructor(directory){
  this.disabledReason=process.platform==='win32'?'Persistent cache disabled pending independent Windows ACL verification.':null;
  this.directory=directory&&!this.disabledReason?path.resolve(directory):null;this.compiler=identity();
  if(this.directory){
   noSymlinkPath(this.directory);safeDir(path.dirname(this.directory));privateDir(this.directory,true);
   this.astDir=privateDir(path.join(this.directory,'ast'),true);this.summaryDir=privateDir(path.join(this.directory,'summary'),true);this.secret=cacheSecret(independentRoot());
  }
  this.reset();
 }
 mac(kind,key,checksum){return crypto.createHmac('sha256',this.secret).update(JSON.stringify([CACHE_FORMAT,this.compiler,kind,key,checksum])).digest('hex');}
 reset(){this.stats={astHits:0,astMisses:0,summaryHits:0,summaryMisses:0,invalidRecords:0,writes:0};}
 get(kind,key){
  const hit=kind+'Hits',miss=kind+'Misses';
  if(!this.directory){this.stats[miss]++;return null;}
  const file=path.join(this[kind+'Dir'],key+'.json');
  try{
   const recordStat=fs.lstatSync(file);
   if(process.platform!=='win32')need(recordStat.uid===process.getuid()&&(recordStat.mode&0o077)===0,'Cache record is not owner-only.');
   const bytes=readRegular(file,kind==='ast'?MAX_AST:MAX_SUMMARY,true),r=JSON.parse(bytes);
   need(obj(r)&&r.format===CACHE_FORMAT&&r.compiler===this.compiler&&r.kind===kind&&r.key===key&&obj(r.data)&&r.checksum===sha(JSON.stringify(r.data))&&typeof r.mac==='string'&&/^[a-f0-9]{64}$/.test(r.mac)&&crypto.timingSafeEqual(Buffer.from(r.mac,'hex'),Buffer.from(this.mac(kind,key,r.checksum),'hex')),'Cache envelope/authentication mismatch.');
   this.stats[hit]++;return r.data;
  }catch(e){this.stats[miss]++;if(e.code!=='ENOENT')this.stats.invalidRecords++;return null;}
 }
 put(kind,key,data){
  if(!this.directory)return;
  const dir=this[kind+'Dir'],file=path.join(dir,key+'.json'),tmp=path.join(dir,'.tmp-'+crypto.randomUUID());
  // Encode the payload once. The envelope is byte-identical to a second
  // JSON.stringify over the same fields, including the authenticated digest.
  const payload=JSON.stringify(data),checksum=sha(payload);
  const header=JSON.stringify({format:CACHE_FORMAT,compiler:this.compiler,kind,key,checksum,mac:this.mac(kind,key,checksum)});
  const envelope=header.slice(0,-1)+',"data":'+payload+'}';
  if(Buffer.byteLength(envelope)>(kind==='ast'?MAX_AST:MAX_SUMMARY))return;
  try{fs.writeFileSync(tmp,envelope,{flag:'wx',mode:0o600});
   try{fs.renameSync(tmp,file);this.stats.writes++;}
   catch(e){
    // A directory at a record pathname cannot be atomically replaced by a
    // regular file. Leave it intact; the freshly checked source is the result.
    if(!['EISDIR','ENOTDIR','EEXIST','ENOTEMPTY','EPERM'].includes(e.code))throw e;
    let directory=false;try{directory=fs.lstatSync(file).isDirectory();}catch{}
    if(!directory)throw e;
   }
  }finally{if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
 }
}
function sourceRecord(file){
 let bytes;
 try{bytes=readRegular(file,4*Iron.limits.source);}
 catch(e){if(e.code!=='ENOENT')throw e;return {digest:h('missing-source',file),bytes:0,text:'',physicalLines:0,directives:[],directiveError:{code:'SOURCE_MISSING',line:1,column:1,message:'Declared module source is missing.'}};}
 let text;
 try{text=new TextDecoder('utf8',{fatal:true}).decode(bytes);}
 catch(e){if(!(e instanceof TypeError))throw e;return {digest:sha(bytes),bytes:bytes.length,text:'',physicalLines:0,directives:[],directiveError:{code:'SOURCE_ENCODING',line:1,column:1,message:'Declared module source is not valid UTF-8.'}};}
 const physicalLines=text.length?text.split(/\r\n|\r|\n/).length-(/(?:\r\n|\r|\n)$/.test(text)?1:0):0;
 let d;try{d=directives.inspectDirectives(text);}catch(e){return {digest:sha(bytes),bytes:bytes.length,text,physicalLines,directives:[],directiveError:{code:'DIRECTIVE',line:1,column:1,message:e.message}};}
 return {digest:sha(bytes),bytes:bytes.length,text:d.source,physicalLines,directives:d.directives,normalizedSha256:d.normalizedSha256};
}
function parseCached(cache,src){
 const key=h(cache.compiler,'ast',src.digest),prior=cache.get('ast',key);
 if(prior)return prior;
 let r;if(src.directiveError){r={error:src.directiveError};cache.put('ast',key,r);return r;}
 try{r={program:Iron.parse(src.text)};}catch(e){if(e.info)r={error:e.info};else if(e instanceof RangeError)r={error:{code:'LIMIT',line:1,column:1,message:'Program is too deeply nested.'}};else throw e;}
 cache.put('ast',key,r);return r;
}
function compact(report){
 return {status:report.status,error:report.error??null,exports:report.exports??[],effects:report.effects??{},usedEffects:report.usedEffects??[],deferred:report.deferred??[],strictTypes:report.strictTypes??false,stats:report.stats??{checked:0,reused:0}};
}
// Conservative resident dependency footprint: collect every exact AST string
// matching a direct export name, not just calls. This includes symbolic kernel
// names, local names and any future string-valued reference represented in the
// existing parser. False positives only cause extra checking.
function externalFootprint(program,external){
 const names=new Set(external.map(x=>x.name)),used=new Set(),todo=[program];
 while(todo.length){const x=todo.pop();if(typeof x==='string'){if(names.has(x))used.add(x);}else if(x&&typeof x==='object')for(const v of Object.values(x))todo.push(v);}
 return [...used].sort();
}
// Only skip a checked resident module if the whole direct namespace remains
// identical (including ordering) and every changed row is valid and unused.
// The predicate is deliberately stricter than frontend's external validator;
// unsupported shapes fall through to the ordinary complete-interface check.
function ordinaryExternalRow(d){
 const type=t=>typeof t==='string'&&/^\[{0,8}(?:Int|Bool|Text|Decision|Py)\]{0,8}$/.test(t)&&(t.match(/\[/g)||[]).length===(t.match(/\]/g)||[]).length;
 const range=r=>r===null||r===undefined||(Array.isArray(r)&&r.length===2&&r.every(Number.isSafeInteger)&&r[0]<=r[1]);
 return d&&d.kind==='fn'&&typeof d.name==='string'&&/^[_A-Za-z]\w*$/.test(d.name)&&type(d.type)&&range(d.bounds)&&Array.isArray(d.args)&&d.args.every(a=>a&&typeof a.name==='string'&&type(a.type)&&range(a.bounds))&&Array.isArray(d.effects)&&d.effects.every(e=>typeof e==='string'&&/^[A-Za-z][A-Za-z0-9_.]*$/.test(e));
}
function sameUsedInterfaces(previous,next){
 const old=previous.dependencyExports,footprint=previous.summary.externalFootprint;
 if(previous.summary.status!=='checked'||!Array.isArray(old)||!Array.isArray(footprint)||old.length!==next.length)return false;
 const used=new Set(footprint);
 for(let i=0;i<old.length;i++){
  const a=old[i],b=next[i];if(a===b)continue;if(a.length!==b.length)return false;
  for(let j=0;j<a.length;j++){
   // Names/order unchanged also preserves collision checks against all local
   // definitions, aliases, keywords and other dependencies.
   if(a[j].name!==b[j].name)return false;
   if(JSON.stringify(a[j])!==JSON.stringify(b[j])&&(used.has(b[j].name)||!ordinaryExternalRow(b[j])))return false;
  }
 }
 return true;
}
function summarize(cache,src,depInterfaces,opts){
 const key=h(cache.compiler,'summary',src.digest,depInterfaces.map(x=>[x.name,x.hash]),opts.strictTypes,opts.allow);
 const prior=cache.get('summary',key);
 if(prior&&['checked','error'].includes(prior.status)&&Array.isArray(prior.exports)&&Array.isArray(prior.usedEffects))return {key,summary:prior,cached:true};
 const parsed=parseCached(cache,src),external=depInterfaces.flatMap(x=>x.exports);
 let summary;
 if(parsed.error){summary={status:'error',error:parsed.error,exports:[],effects:{},usedEffects:[],deferred:[],strictTypes:opts.strictTypes,stats:{checked:0,reused:0}};}
 else {
  // parseCached returns a fresh parsed tree or a fresh JSON-decoded copy
  // from the authenticated store. Any disk publication has completed before
  // this call; no in-memory AST is retained. The checker may mutate this
  // exclusively owned tree without cloning or changing the pristine record.
  const footprint=externalFootprint(parsed.program,external);
  summary=compact(Iron.frontend(src.text,{parsed:parsed.program,external,strictTypes:opts.strictTypes}));
  if(summary.status==='checked')summary.externalFootprint=footprint;
  if(summary.status==='checked'&&opts.allow!==null){
   const denied=summary.usedEffects.filter(e=>!opts.allow.includes(e));
   if(denied.length){summary={...summary,status:'error',exports:[],error:{code:'CAPABILITY',line:1,column:1,message:'Module capability ceiling excludes '+denied.join(', ')+'.'}};}
  }
 }
 summary.directives=src.directives||[];summary.normalizedSha256=src.normalizedSha256??null;
 cache.put('summary',key,summary);return {key,summary,cached:false};
}
const interfaceHash=s=>h(s.status,s.status==='checked'?s.exports:[]);
class Heap {
 constructor(rank){this.a=[];this.rank=rank;this.members=new Set();}
 push(v){if(this.members.has(v))return;this.members.add(v);let i=this.a.length;this.a.push(v);while(i){const p=(i-1)>>1;if(this.rank.get(this.a[p])<=this.rank.get(v))break;this.a[i]=this.a[p];i=p;}this.a[i]=v;}
 pop(){const q=this.a[0],last=this.a.pop();this.members.delete(q);if(this.a.length){let i=0;while(true){let j=i*2+1;if(j>=this.a.length)break;if(j+1<this.a.length&&this.rank.get(this.a[j+1])<this.rank.get(this.a[j]))j++;if(this.rank.get(last)<=this.rank.get(this.a[j]))break;this.a[i]=this.a[j];i=j;}this.a[i]=last;}return q;}
 get size(){return this.a.length;}
}
class Workspace {
 constructor(root,{cacheDir=undefined,cache=true,strictTypes=false}={}){
  this.root=safeDir(fs.realpathSync(root));Object.assign(this,parseManifest(this.root));
  if(strictTypes)for(const module of this.modules.values())module.strictTypes=true;
  this.cache=new Cache(cache===false?null:cacheDir===undefined?defaultCache(this.root):cacheDir);
  this.records=new Map();
 }
 ensureManifest(){
  need(!fs.lstatSync(this.manifestPath).isSymbolicLink(),'Forge manifest changed to symlink.');
  need(sha(readRegular(this.manifestPath,MAX_MANIFEST))===this.manifestHash,'Forge manifest changed; reopen workspace graph.');
 }
 resetMetrics(){this.cache.reset();this.work={sourceFilesRead:0,sourceBytesRead:0,modulesChecked:0,modulesCached:0,modulesUnchanged:0,modulesInterfaceReused:0,modulesBlocked:0,interfaceChanges:0};}
 readModule(spec){const file=localFile(this.root,spec.relative),src=sourceRecord(file);this.work.sourceFilesRead++;this.work.sourceBytesRead+=src.bytes;return src;}
 evaluate(name,src=null){
  const spec=this.modules.get(name),previous=this.records.get(name);
  if(!src&&!previous)src=this.readModule(spec);
  const oldSource=previous?.source,meta=src?{digest:src.digest,bytes:src.bytes,physicalLines:src.physicalLines}:oldSource;
  const deps=spec.deps.map(d=>({name:d,record:this.records.get(d)}));
  const blocked=deps.filter(x=>x.record?.summary.status!=='checked').map(x=>x.name);
  let rec;
  if(blocked.length){
   this.work.modulesBlocked++;
   const summary={status:'blocked',error:{code:'DEPENDENCY',line:1,column:1,message:'Unavailable dependency interface: '+blocked.join(', ')+'.'},exports:[],effects:{},usedEffects:[],deferred:[],strictTypes:spec.strictTypes,stats:{checked:0,reused:0}};
   rec={source:meta,key:h('blocked',meta.digest,blocked),summary,interfaceHash:interfaceHash(summary)};
  }else{
   const interfaces=deps.map(x=>({name:x.name,hash:x.record.interfaceHash,exports:x.record.summary.exports}));
   const targetKey=h(this.cache.compiler,'summary',meta.digest,interfaces.map(x=>[x.name,x.hash]),spec.strictTypes,spec.allow);
   if(previous?.key===targetKey){this.work.modulesUnchanged++;return false;}
   if(!src)src=this.readModule(spec);
   const dependencyExports=interfaces.map(x=>x.exports);
   // Exact bytes and complete valid namespace are required; never skip
   // changed source, a prior failed/blocked module, or an unavailable dependency.
   // Keep the ordinary complete-interface persistent key. Do not publish a
   // new disk summary merely from this resident shortcut.
   if(previous&&previous.source.digest===src.digest&&sameUsedInterfaces(previous,dependencyExports)){
    this.records.set(name,{...previous,key:targetKey,dependencyExports});
    this.work.modulesUnchanged++;this.work.modulesInterfaceReused++;return false;
   }
   // A non-listed file might have changed externally; if we must read it
   // during dependency propagation, always use the newly observed digest.
   const checked=summarize(this.cache,src,interfaces,spec),summary=checked.summary;
   if(checked.cached)this.work.modulesCached++;else this.work.modulesChecked++;
   rec={source:{digest:src.digest,bytes:src.bytes,physicalLines:src.physicalLines},key:checked.key,summary,interfaceHash:interfaceHash(summary),dependencyExports};
  }
  const changed=previous?.interfaceHash!==rec.interfaceHash;
  if(changed)this.work.interfaceChanges++;
  this.records.set(name,rec);return changed;
 }
 full(){
  this.ensureManifest();this.resetMetrics();
  try{for(const name of this.order){const spec=this.modules.get(name);this.evaluate(name,this.readModule(spec));}}
  catch(e){this.records.clear();throw e;}
  return this.report('full-scan');
 }
 // The caller certifies that changed[] is the complete batch of observed
 // source changes. This is the delta path for an editor/watcher. It is not a
 // transparent replacement for full(), which discovers unreported changes.
 delta(changed){
  need(this.records.size===this.modules.size,'Do a full workspace check before incremental deltas.');
  need(Array.isArray(changed)&&changed.every(n=>this.modules.has(n)),'Unknown changed Forge module.');
  this.ensureManifest();this.resetMetrics();
  const names=new Set(changed),pending=new Heap(this.rank);for(const n of names)pending.push(n);
  try{while(pending.size){const n=pending.pop();const src=names.has(n)?this.readModule(this.modules.get(n)):null;
   if(this.evaluate(n,src))for(const d of this.reverse.get(n))pending.push(d);
  }}catch(e){this.records.clear();throw e;}
  return this.report('explicit-delta');
 }
 report(mode){
  let lines=0,bytes=0,failed=0,blocked=0,deferred=0,directives=0;
  const diagnostics=[];
  for(const [name,r] of this.records){lines+=r.source.physicalLines;bytes+=r.source.bytes;deferred+=r.summary.deferred?.length||0;directives+=r.summary.directives?.length||0;
   if(r.summary.status!=='checked'){if(r.summary.status==='blocked')blocked++;else failed++;diagnostics.push({module:name,file:this.modules.get(name).relative,...r.summary.error});}}
  return {format:'iron-forge-tier1/1',version:Iron.version,status:failed||blocked?'error':'checked',tier:'frontend-only',mode,executionAuthorized:false,proofs:'deferred',generatedArtifacts:0,modules:this.records.size,physicalLines:lines,sourceBytes:bytes,failed,blocked,deferredDefinitions:deferred,deferredDirectives:directives,diagnostics,work:{...this.work},cache:{compilerSha256:this.cache.compiler,persistent:!!this.cache.directory,disabledReason:this.cache.disabledReason,...this.cache.stats},
   scope:mode==='explicit-delta'?'Caller supplied complete observed change batch; full scan required to discover unreported edits.':'All declared source files read and hashed; no codegen, execution or contract proofs.'};
 }
}
function checkFile(file,{cacheDir=undefined,cache=true,strictTypes=false}={}){
 const resolved=path.resolve(file),parent=path.dirname(resolved);
 need(!fs.lstatSync(resolved).isSymbolicLink(),'Symbolic links are not Forge inputs.');
 const c=new Cache(cache===false?null:cacheDir===undefined?defaultCache(parent):cacheDir),src=sourceRecord(resolved),r=summarize(c,src,[],{strictTypes,allow:null});
 return {format:'iron-forge-tier1/1',version:Iron.version,status:r.summary.status,tier:'frontend-only',executionAuthorized:false,proofs:'deferred',generatedArtifacts:0,physicalLines:src.physicalLines,sourceBytes:src.bytes,diagnostics:r.summary.error?[r.summary.error]:[],exports:r.summary.exports,effects:r.summary.effects,deferred:r.summary.deferred,directives:r.summary.directives??[],sourceSha256:src.digest,normalizedSha256:r.summary.normalizedSha256??null,directivesEnforced:false,cache:{compilerSha256:c.compiler,persistent:!!c.directory,disabledReason:c.disabledReason,...c.stats}};
}
function checkPath(target,options={}){
 const file=path.resolve(target),st=fs.lstatSync(file);need(!st.isSymbolicLink(),'Symbolic links are not Forge inputs.');
 if(st.isDirectory())return new Workspace(file,options).full();
 if(path.basename(file)==='iron-forge.json')return new Workspace(path.dirname(file),options).full();
 return checkFile(file,options);
}
function cli(args){
 const [target,...flags]=args;
 need(typeof target==='string'&&target.length>0,'Use iron check --tier1 FILE.iron|WORKSPACE [--cache DIRECTORY] [--no-cache] [--strict].');
 const opts={};for(let i=0;i<flags.length;i++){const f=flags[i];if(f==='--no-cache')opts.cache=false;else if(f==='--strict')opts.strictTypes=true;else if(f==='--cache'&&flags[i+1])opts.cacheDir=flags[++i];else throw Error('Unknown Forge check flag: '+f);}
 return checkPath(target,opts);
}
if(require.main===module){try{const r=cli(process.argv.slice(2));console.log(JSON.stringify(r,null,2));process.exitCode=r.status==='checked'?0:2;}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={FORMAT,CACHE_FORMAT,Workspace,Cache,checkFile,checkPath,cli,identity,defaultCache};
