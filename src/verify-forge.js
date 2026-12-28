'use strict';
// Explicit tier-2 solver coverage and authenticated local result cache.
// No cached result is a portable certificate. The current compiler always checks source.
const F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:crypto'),S=require('node:child_process'),I=require('./iron');
const SHA=x=>C.createHash('sha256').update(x).digest('hex'),FMT='IRON-FORGE-VERIFY/1';
function need(ok,msg){if(!ok)throw Error(msg);}
function canon(x){
 if(x===null||typeof x==='string'||typeof x==='boolean')return JSON.stringify(x);
 if(typeof x==='number'){need(Number.isSafeInteger(x),'noncanonical number');return String(x);} // IRON charge/input normalize signed zero.
 if(Array.isArray(x))return '['+x.map(canon).join(',')+']';
 need(x&&typeof x==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(x)),'expected JSON-only input');
 return '{'+Object.keys(x).sort().map(k=>{need(Object.hasOwn(Object.getOwnPropertyDescriptor(x,k),'value'),'accessor refused');return JSON.stringify(k)+':'+canon(x[k]);}).join(',')+'}';
}
const key=x=>SHA(canon(x)),clone=x=>JSON.parse(canon(x));
// Snapshot the files associated with this loaded verifier/compiler. A long-lived
// process must restart after source updates rather than certify stale module exports.
const ROOT=P.resolve(__dirname,'..'),TCB_PATHS=['iron.js','checks.js','complexity.js','effect-pass.js','effect-sparse-pass.js','bootstrap-guest.js','type-pass.js','lexer-pass.js','parser-pass.js','refinement-pass.js','resolver-pass.js','ownership-pass.js','global-pass.js','bootstrap-normal-guest.js','verify-forge.js'].map(f=>P.join(ROOT,'src',f)).concat([P.join(ROOT,'std','effects.iron'),P.join(ROOT,'std','effects-sparse.iron'),P.join(ROOT,'std','type-pass.iron'),P.join(ROOT,'std','lexer-pass.iron'),P.join(ROOT,'std','lexer-wasm.iron'),P.join(ROOT,'std','parser-pass.iron'),P.join(ROOT,'std','refinement-pass.iron'),P.join(ROOT,'std','resolver.iron'),P.join(ROOT,'std','ownership-pass.iron'),P.join(ROOT,'std','global-pass.iron'),P.join(ROOT,'evidence','temper','bootstrap-fixed-point','stage2.wasm'),P.join(ROOT,'verification','ownership.py'),P.join(ROOT,'package.json'),process.execPath]);
const loadedFiles=Object.fromEntries(TCB_PATHS.map(p=>[p,SHA(F.readFileSync(p))]));
const loadedModules=new Map([['iron.js',I],['checks.js',require('./checks')],['complexity.js',require('./complexity')],['effect-pass.js',require('./effect-pass')],['effect-sparse-pass.js',require('./effect-sparse-pass')],['bootstrap-guest.js',require('./bootstrap-guest')],['type-pass.js',require('./type-pass')],['lexer-pass.js',require('./lexer-pass')],['parser-pass.js',require('./parser-pass')],['refinement-pass.js',require('./refinement-pass')],['resolver-pass.js',require('./resolver-pass')],['ownership-pass.js',require('./ownership-pass')],['global-pass.js',require('./global-pass')],['bootstrap-normal-guest.js',require('./bootstrap-normal-guest')]].map(([f,m])=>[P.join(ROOT,'src',f),m.loadedSourceSha256]));
const loadedTcb=key({files:Object.fromEntries(TCB_PATHS.map(p=>[p===process.execPath?'node-executable':P.relative(ROOT,p),loadedFiles[p]])),versions:process.versions,compilerVersion:I.version,platform:process.platform,arch:process.arch});
function tcb(){
 for(const [p,h] of loadedModules)need(typeof h==='string'&&h===loadedFiles[p],'loaded verifier/compiler TCB changed before verifier import; restart before verification');
 for(const p of TCB_PATHS)need(SHA(F.readFileSync(p))===loadedFiles[p],'loaded verifier/compiler TCB changed; restart before verification');
 return loadedTcb;
}
const envIdentity=()=>key({...process.env});
class Cache{
 constructor(dir){
  this.dir=null;this.secret=null;if(dir===undefined)return;
  need(typeof dir==='string'&&dir.length>0,'explicit cache directory required');
  dir=P.resolve(dir);if(!F.existsSync(dir))try{F.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  const st=F.lstatSync(dir);need(st.isDirectory()&&!st.isSymbolicLink()&&F.realpathSync(dir)===dir&&(process.platform==='win32'||(st.mode&0o077)===0),'private real cache directory required');
  // Windows ACLs are not established by mode bits; do not reuse unauthenticated Windows directories.
  need(process.platform!=='win32','persistent cache requires independently validated private POSIX directory; omit cache on Windows');
  const uid=process.getuid();need(st.uid===uid,'cache directory owner mismatch');
  // Independent user-owned authority, never read a key from the supplied cache path.
  const authDir=P.join(F.realpathSync(O.tmpdir()),'iron-forge-local-auth-'+uid);
  const inside=(parent,child)=>{const rel=P.relative(parent,child);return rel===''||(!rel.startsWith('..'+P.sep)&&rel!=='..'&&!P.isAbsolute(rel));};
  need(!inside(dir,authDir)&&!inside(authDir,dir),'cache and independent local authority must be separate');
  try{F.mkdirSync(authDir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  const a=F.lstatSync(authDir);need(a.isDirectory()&&!a.isSymbolicLink()&&a.uid===uid&&(a.mode&0o077)===0&&F.realpathSync(authDir)===authDir,'invalid independent local authority directory');
  const secret=P.join(authDir,'cache-hmac-key');
  // Publish a complete randomly generated key atomically; racing processes share the winner.
  if(!F.existsSync(secret)){
   const tmp=P.join(authDir,'.new-'+C.randomBytes(16).toString('hex'));F.writeFileSync(tmp,C.randomBytes(32),{mode:0o600,flag:'wx'});
   try{F.linkSync(tmp,secret);}catch(e){if(e.code!=='EEXIST')throw e;}finally{F.unlinkSync(tmp);}
  }
  const ss=F.lstatSync(secret);need(ss.isFile()&&!ss.isSymbolicLink()&&ss.uid===uid&&ss.size===32&&(ss.mode&0o077)===0,'invalid independent local cache key');
  this.secret=F.readFileSync(secret);this.dir=dir;this.uid=uid;
 }
 mac(record){return C.createHmac('sha256',this.secret).update('IRON-FORGE-LOCAL-CACHE/1\0').update(this.dir).update('\0').update(canon(record)).digest('hex');}
 read(k,kind){
  if(!this.dir)return null;
  const p=P.join(this.dir,k+'.json');
  try{
   const st=F.lstatSync(p);if(!st.isFile()||st.isSymbolicLink()||st.uid!==this.uid||(st.mode&0o077)||st.size>2097152)return null;
   // Validate the opened descriptor as well as the pathname. A replacement
   // FIFO must never block the local cache lookup, and a growing record must
   // not bypass the existing byte limit.
   const fd=F.openSync(p,F.constants.O_RDONLY|(F.constants.O_NOFOLLOW||0)|(F.constants.O_NONBLOCK||0));
   let raw;try{
    const opened=F.fstatSync(fd);if(!opened.isFile()||opened.uid!==this.uid||(opened.mode&0o077)||opened.size>2097152)return null;
    const bytes=Buffer.allocUnsafe(opened.size+1);let n=0;
    while(n<bytes.length){const count=F.readSync(fd,bytes,n,bytes.length-n,null);if(!count)break;n+=count;}
    if(n!==opened.size)return null;
    raw=bytes.subarray(0,n).toString('utf8');
   }finally{F.closeSync(fd);}
   const envelope=JSON.parse(raw);
   if(!envelope||Array.isArray(envelope)||Object.keys(envelope).length!==2||!Object.hasOwn(envelope,'record')||!Object.hasOwn(envelope,'mac')||raw!==JSON.stringify(envelope))return null;
   const {record,mac}=envelope;
   if(!record||Array.isArray(record)||Object.keys(record).length!==4||!Object.hasOwn(record,'result')||typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac)||record.key!==k||record.kind!==kind||record.format!==FMT)return null;
   if(!C.timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(this.mac(record),'hex')))return null;
   return record.result;
  }catch(_){return null;}
 }
 write(k,kind,result){
  if(!this.dir)return;
  const record={format:FMT,key:k,kind,result},text=JSON.stringify({record,mac:this.mac(record)});
  if(Buffer.byteLength(text)>2097152)return;
  const tmp=P.join(this.dir,'.'+C.randomBytes(16).toString('hex')+'.tmp');
  const destination=P.join(this.dir,k+'.json');
  F.writeFileSync(tmp,text,{flag:'wx',mode:0o600});
  try{
   try{F.renameSync(tmp,destination);}
   catch(e){
    // A directory at a malformed record path cannot be replaced atomically;
    // preserve it and return the newly verified result, not an I/O verdict.
    if(!['EISDIR','ENOTDIR','EEXIST','ENOTEMPTY','EPERM'].includes(e.code))throw e;
    let directory=false;try{directory=F.lstatSync(destination).isDirectory();}catch{}
    if(!directory)throw e;
   }
  }finally{if(F.existsSync(tmp))F.unlinkSync(tmp);}
 }
}
const SOLVER=`import sys,os,json,hashlib,ctypes as c
sys.path.insert(0,sys.argv[1])
from ownership import solve,lib
lib.Z3_get_full_version.restype=c.c_char_p
lib.Z3_get_full_version.argtypes=[]
paths=set()
if sys.platform.startswith('linux'):
 for line in open('/proc/self/maps'):
  parts=line.rstrip().split(None,5)
  if len(parts)==6 and parts[5].startswith('/') and os.path.isfile(parts[5]): paths.add(os.path.realpath(parts[5]))
else:
 n=os.environ.get('IRON_Z3')
 if n and os.path.isabs(n) and os.path.isfile(n): paths.add(os.path.realpath(n))
if not any('z3' in os.path.basename(x).lower() for x in paths): raise RuntimeError('cannot identify actual Z3 binary')
paths.add(os.path.realpath(sys.executable))
h={p:hashlib.file_digest(open(p,'rb'),'sha256').hexdigest() for p in sorted(paths)}
result=solve(sys.stdin.read()) if sys.argv[2]=='solve' else None
print(json.dumps({'engine':'Z3','version':lib.Z3_get_full_version().decode(),'files':h,'result':result}))
`;
function solver(query,timeout,mode){
 const p=S.spawnSync(process.env.IRON_PYTHON||(process.platform==='win32'?'python':'python3'),['-I','-B','-c',SOLVER,P.resolve(__dirname,'../verification'),mode],{input:query||'',encoding:'utf8',timeout:timeout+10000,maxBuffer:1024*1024});
 need(p.error?.code!=='ETIMEDOUT','Z3 subprocess timed out');
 need(!p.error&&p.status===0,'Z3 unavailable or actual shared library identity unavailable');
 let r;try{r=JSON.parse(p.stdout);}catch(_){throw Error('invalid solver output');}
 need(r.engine==='Z3'&&typeof r.version==='string'&&r.version.length>0&&r.files&&typeof r.files==='object'&&!Array.isArray(r.files)&&Object.keys(r.files).length>1&&Object.values(r.files).every(x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x)),'invalid solver identity');
 return {identity:key({engine:r.engine,version:r.version,files:r.files}),version:r.version,result:r.result};
}
const smtInt=x=>x<0?'(- '+String(-x)+')':String(x),safelo=-Number.MAX_SAFE_INTEGER,safehi=Number.MAX_SAFE_INTEGER;
const range=(x,[a,b])=>'(and (<= '+smtInt(a)+' '+x+') (<= '+x+' '+smtInt(b)+'))';
const and=(a,b)=>a==='true'?b:'(and '+a+' '+b+')';
const op=(o,a,b)=>o==='!='?'(not (= '+a+' '+b+'))':'('+(o==='=='?'=':o)+' '+a+' '+b+')';
function constraint(comp,f,timeout){
 const deps=new Map(), obligations=[],defs=[],max=4096;let count=0;
 function add(v,g){need(++count<=max,'solver expansion budget exceeded');obligations.push(g==='true'?v:'(=> '+g+' '+v+')');}
 function term(s,g,ty){need(++count<=max,'solver expansion budget exceeded');const n='v'+count;defs.push('(define-fun '+n+' () '+ty+' '+s+')');if(ty==='Int')add(range(n,[safelo,safehi]),g);return n;}
 function supported(fn){
  need(fn?.body&&['fn','kernel'].includes(fn.kind)&&fn.type==='Int'&&comp.effects[fn.name]?.length===0&&fn.args.every(a=>a.type==='Int'),'outside pure scalar-integer proof profile');
  deps.set(fn.name,fn);
 }
 function exp(n,env,g,stack){
  if(n.kind==='literal'){need(n.type==='Bool'||n.type==='Int'&&Number.isSafeInteger(n.value),'unsupported literal');return n.type==='Bool'?String(n.value):smtInt(n.value);}
  if(n.kind==='var'){need(env.has(n.name),'unknown local binding');return env.get(n.name);}
  if(n.kind==='block'){const e=new Map(env);for(const l of n.lets){need(!l.moved,'ownership operation unsupported');e.set(l.name,exp(l.expr,e,g,stack));}return exp(n.result,e,g,stack);}
  if(n.kind==='unary'){const a=exp(n.arg,env,g,stack);need(['-','not'].includes(n.op),'unsupported unary');return term('('+n.op+' '+a+')',g,n.type);}
  if(n.kind==='if'){const c=exp(n.cond,env,g,stack),a=exp(n.yes,env,and(g,c),stack),b=exp(n.no,env,and(g,'(not '+c+')'),stack);need(['Int','Bool'].includes(n.type),'unsupported conditional type');return term('(ite '+c+' '+a+' '+b+')',g,n.type);}
  if(n.kind==='binary'){
   const a=exp(n.left,env,g,stack),rightGuard=n.op==='and'?and(g,a):n.op==='or'?and(g,'(not '+a+')'):g,b=exp(n.right,env,rightGuard,stack);
   need(['+','-','*','==','!=','>','>=','<','<=','and','or'].includes(n.op)&&['Int','Bool'].includes(n.type)&&['Int','Bool'].includes(n.left.type)&&['Int','Bool'].includes(n.right.type),'unsupported operator or type');
   return term(op(n.op,a,b),g,n.type);
  }
  if(n.kind==='call'&&!n.operation){
   const target=comp.functions.get(n.name);supported(target);need(!stack.includes(target.name)&&stack.length<32,'recursive or deep call unsupported');
   const args=n.args.map(a=>exp(a,env,g,stack)),e=new Map(target.args.map((a,i)=>[a.name,args[i]]));
   target.args.forEach((a,i)=>{if(a.bounds)add(range(args[i],a.bounds),g);});
   const v=exp(target.body,e,g,[...stack,target.name]);if(target.bounds)add(range(v,target.bounds),g);return v;
  }
  throw Error('unsupported AST '+n.kind);
 }
 supported(f);need(f.args.length<=16&&f.args.every(a=>Array.isArray(a.bounds)&&a.bounds.length===2),'bounded Int arguments required');
 const pre=['(set-option :timeout '+timeout+')'],env=new Map();
 f.args.forEach((a,i)=>{const x='x'+i;env.set(a.name,x);pre.push('(declare-const '+x+' Int)','(assert '+range(x,a.bounds)+')');});
 const out=exp(f.body,env,'true',[f.name]);if(f.bounds)add(range(out,f.bounds),'true');
 const cterm=t=>{need(!t.length,'list contract unsupported');if(t.constant!==undefined)return smtInt(t.constant);if(t.name==='output')return out;need(env.has(t.name),'unknown contract variable');return env.get(t.name);};
 for(const c of f.ensures){need(['==','!=','>','>=','<','<='].includes(c.op),'unknown contract operator');add(op(c.op,cterm(c.left),cterm(c.right)),'true');}
 const query=[...pre,...defs,'(assert (not (and true '+obligations.join(' ')+')))','(check-sat)',''].join('\n');
 need(Buffer.byteLength(query)<=524288,'solver query too large');
 return {query,deps:[...deps.values()].sort((a,b)=>a.name.localeCompare(b.name)),obligations:obligations.length};
}
function walk(v,fn){if(!v||typeof v!=='object')return;if(v.kind)fn(v);if(Array.isArray(v))v.forEach(x=>walk(x,fn));else for(const [k,x] of Object.entries(v))if(!['pos','contract'].includes(k))walk(x,fn);}
function finiteCacheable(r,mode){
 if(!r||r.error||!Array.isArray(r.checks)||!r.checks.length)return false;
 if(r.status===(mode==='run'?'ok':'verified'))return r.checks.every(x=>x.passed===true&&Number.isInteger(x.cases)&&x.cases>0&&x.cases===x.total);
 if(r.status!=='failed')return false;
 const last=r.checks.at(-1);
 return r.checks.slice(0,-1).every(x=>x.passed===true&&x.cases===x.total)&&last.passed===false&&Number.isInteger(last.cases)&&last.cases>0&&last.cases<=last.total&&Number.isInteger(last.total)&&last.witness&&typeof last.witness==='object'&&!Array.isArray(last.witness);
}
function verify(source,options={}){
 const allowed=['cacheDir','inputs','mocks','strict','strictTypes','timeoutMs','nondeterministic','handlers','testMode'];
 need(Object.keys(options).every(k=>allowed.includes(k)),'unrecognized Forge option');
 const {cacheDir,inputs={},mocks={},strict=false,strictTypes=true,timeoutMs=3000,nondeterministic=false,handlers,testMode='verify'}=options;
 need(typeof source==='string'&&Buffer.byteLength(source)<=I.limits.source,'source limit exceeded');
 const tc=tcb();
 need([strict,strictTypes,nondeterministic].every(v=>typeof v==='boolean')&&['verify','run'].includes(testMode)&&Number.isInteger(timeoutMs)&&timeoutMs>=1&&timeoutMs<=10000,'invalid Forge options');
 need(inputs&&typeof inputs==='object'&&!Array.isArray(inputs)&&mocks&&typeof mocks==='object'&&!Array.isArray(mocks),'inputs and mocks must be JSON objects');
 need(Object.keys(mocks).every(k=>/^[A-Za-z][A-Za-z0-9_.]{0,127}$/.test(k)),'invalid mock operation');
 need(!handlers||!Object.keys(mocks).length,'do not mix real handlers and fixtures');
 const fixture=clone(mocks),data=clone(inputs),mockHandlers=Object.fromEntries(Object.entries(fixture).map(([name,value])=>[name,()=>clone(value)]));
 const proofs=[],proofCacheable=!handlers&&!nondeterministic;
 let comp;try{comp=I.compile(source,{strictTypes});}catch(_){const r=I.execute(source,{mode:testMode,policy:strict,strictTypes,inputs:data,handlers:handlers||mockHandlers});return {format:FMT,status:r.status,proofCoverage:'none',proofs,tests:{cache:'not-cacheable',report:r}};}
 if(strict&&(!comp.program.some(d=>d.kind==='verify')||!comp.program.some(d=>d.kind==='guard'))){
  const report=I.execute(source,{mode:testMode,policy:true,strictTypes,inputs:data,handlers:handlers||mockHandlers});
  return {format:FMT,status:report.status,proofCoverage:'none',proofs,tests:{cache:'not-requested',key:null,report},trust:'Strict policy prerequisite missing; no solver/cache acceptance.'};
 }
 if(testMode==='run'&&!comp.program.some(d=>d.kind==='verify')){
  return {format:FMT,status:'error',proofCoverage:'none',proofs,tests:{cache:'not-requested',key:null,report:{version:I.version,mode:testMode,status:'error',error:{code:'EMPTY',line:1,column:1,message:'Add at least one verify block for test execution.'},checks:[],gates:[],output:[],steps:0}},trust:'No finite test requested.'};
 }
 const cache=new Cache(cacheDir),environment=envIdentity();tcb();
 let engine=null,engineError=null;
 for(const f of comp.functions.values()){
  if(!f.ensures?.length)continue;
  let q;try{q=constraint(comp,f,timeoutMs);}catch(e){proofs.push({name:f.name,status:'unchecked',reason:e.message});continue;}
  if(!engine&&!engineError)try{engine=solver('',timeoutMs,'identity');}catch(e){engineError=e.message;}
  if(!engine){proofs.push({name:f.name,status:'unchecked',reason:engineError});continue;}
  const k=key({format:FMT,kind:'proof',query:SHA(q.query),dependencyBodies:q.deps.map(d=>[d.name,SHA(source.slice(...d.span))]),tc,environment,engine:engine.identity,timeoutMs,strictTypes,strict,fixture,inputs:data});
  const prior=proofCacheable?cache.read(k,'proof'):null;if(prior?.status==='proved'&&prior.solver==='unsat'&&prior.querySha256===SHA(q.query)&&prior.compilerVersion===I.version&&prior.compilerTcbSha256===tc&&prior.solverIdentitySha256===engine.identity){tcb();proofs.push({...prior,cache:'hit',key:k});continue;}
  let solved;try{solved=solver(q.query,timeoutMs,'solve');need(solved.identity===engine.identity,'solver identity changed while proving');tcb();}catch(e){proofs.push({name:f.name,status:'unchecked',reason:e.message});continue;}
  const r={name:f.name,status:solved.result==='unsat'?'proved':solved.result==='sat'?'disproved':'unchecked',solver:solved.result,solverVersion:solved.version,solverIdentitySha256:solved.identity,compilerVersion:I.version,compilerTcbSha256:tc,...(solved.result==='unknown'?{reason:'Z3 returned unknown, including possible timeout'}:{}),querySha256:SHA(q.query),dependencies:q.deps.map(d=>d.name),obligations:q.obligations};
  if(r.status==='proved'&&proofCacheable)cache.write(k,'proof',r);proofs.push({...r,cache:proofCacheable?(cache.dir?'miss':'disabled'):'not-cacheable',key:k});
 }
 // Static declared-operation closure; any real handler is assumed nondeterministic.
 const proved=proofs.filter(x=>x.status==='proved').length,proofCoverage=proofs.length===0?'none':proved===proofs.length?'complete':proved?'partial':'none';
 if(testMode==='verify'&&!comp.program.some(d=>d.kind==='verify')&&proofs.length){
  const status=proofs.some(x=>x.status==='disproved')?'failed':proved===proofs.length?'verified':'unchecked';
  tcb();return {format:FMT,status,proofCoverage,proofs,tests:{cache:'not-requested',key:null,report:{version:I.version,status:'not-requested',mode:testMode,checks:[],gates:[],output:[],steps:0}},trust:'Contract-only solver coverage; no finite tests requested or run.'};
 }
 const operations=new Set();walk(comp.program,n=>{if(n.operation)operations.add(n.operation);});
 const deterministic=!nondeterministic&&!handlers&&[...operations].every(x=>Object.hasOwn(fixture,x));
 const tk=key({format:FMT,kind:'test',source:SHA(source),tc,environment,strict,strictTypes,inputs:data,mocks:fixture,mode:testMode});
 let report,cacheState=deterministic?(cache.dir?'miss':'disabled'):'not-cacheable';
 if(deterministic){const c=cache.read(tk,'test');if(finiteCacheable(c,testMode)){report=c;cacheState='hit';}}
 if(!report){report=I.execute(source,{mode:testMode,policy:strict,strictTypes,inputs:data,handlers:handlers||mockHandlers});tcb();if(deterministic&&finiteCacheable(report,testMode))cache.write(tk,'test',report);}
 tcb();const status=proofs.some(x=>x.status==='disproved')?'failed':['ok','verified'].includes(report.status)&&proofs.some(x=>x.status==='unchecked')?'unchecked':report.status;
 return {format:FMT,status,proofCoverage,proofs,tests:{cache:cacheState,key:deterministic?tk:null,report},trust:'Local authenticated result memoization; current compiler checked source. No imported cache trust or proof claims for unchecked obligations.'};
}
module.exports={verify};
