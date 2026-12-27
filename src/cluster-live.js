'use strict';
// Bounded local coordinator. The worker channels are private; only aggregate
// outcomes from this coordinator are externally visible. No network protocol.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),
  cp=require('node:child_process'),crypto=require('node:crypto'),readline=require('node:readline'),
  {isDeepStrictEqual:equal}=require('node:util');
const python=require('./import-c').python;
const WORKER=path.join(__dirname,'cluster_worker.py');
const MAX_COMMAND=65536,MAX_SOURCE=1<<20,MAX_JOURNAL=128,WAIT=55000;
function requireThat(ok,msg){if(!ok)throw Error(msg);}
function object(x){return x!==null&&typeof x==='object'&&!Array.isArray(x);}
function keys(x,required=[],optional=[]){
  requireThat(object(x)&&required.every(k=>Object.hasOwn(x,k))&&
    Object.keys(x).every(k=>required.includes(k)||optional.includes(k)),'Unexpected or missing command fields');
}
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
function pick(x){
  return {revision:x.revision,schemaGeneration:x.schemaGeneration,recordBytes:x.recordBytes,layout:x.layout,
    state:x.state,roles:x.roles,stateSha256:x.stateSha256,recordSha256:x.recordSha256,
    kernel:x.kernel,rollbackAvailable:x.rollbackAvailable};
}
const same=(a,b)=>equal(pick(a),pick(b));
const compatible=(a,b)=>equal(a.layout,b.layout)&&equal(a.roles,b.roles)&&equal(a.kernel,b.kernel)&&a.recordBytes===b.recordBytes;
function snapshot(s,worker){
  requireThat(object(s)&&s.pid===worker.child.pid&&Number.isSafeInteger(s.revision)&&s.revision>=0&&
    Number.isSafeInteger(s.schemaGeneration)&&s.schemaGeneration>=0&&Array.isArray(s.layout)&&
    object(s.state)&&object(s.roles)&&hash(s.stateSha256)&&hash(s.recordSha256)&&object(s.kernel)&&
    hash(s.kernel.binarySha256)&&hash(s.kernel.sourceSha256)&&Array.isArray(s.kernel.signature)&&
    s.kernel.signature.length===3&&Number.isSafeInteger(s.kernel.cases)&&s.kernel.cases>0&&
    Number.isSafeInteger(s.recordBytes)&&s.recordBytes>0&&typeof s.rollbackAvailable==='boolean',
    'Malformed worker snapshot');
  return s;
}
function publicWorkers(rows){return rows.map((s,i)=>({worker:i,pid:s.pid,...pick(s)}));}
function strictJSON(line){
  const result=JSON.parse(line);
  // JSON.parse accepts duplicate names silently. Scan the already-validated
  // grammar to reject duplicates (including equivalent escaped key names).
  let i=0;
  const ws=()=>{while(i<line.length&&/\s/.test(line[i]))i++;};
  function str(){const start=i++;while(i<line.length){if(line[i]==='\\'){i+=2;continue;}if(line[i++]==='"')break;}return JSON.parse(line.slice(start,i));}
  function value(depth=0){
    requireThat(depth<=64,'JSON nesting limit exceeded'); ws();
    if(line[i]==='"'){str();return;}
    if(line[i]==='{'){
      i++;ws();const seen=new Set();if(line[i]==='}'){i++;return;}
      for(;;){ws();const key=str();requireThat(!seen.has(key),'Duplicate JSON key');seen.add(key);ws();i++;value(depth+1);ws();if(line[i++]==='}')return;}
    }
    if(line[i]==='['){
      i++;ws();if(line[i]===']'){i++;return;}
      for(;;){value(depth+1);ws();if(line[i++]===']')return;}
    }
    while(i<line.length&&!/[\s,\]}]/.test(line[i]))i++;
  }
  value();return result;
}

class Worker{
  constructor(index,source,allowFaults){
    this.index=index;this.buffer=null;this.waiter=null;this.broken=null;this.stderr='';
    this.child=cp.spawn(python,['-I',WORKER,process.execPath,source,...(allowFaults?['--allow-test-faults']:[])],
      {stdio:['pipe','pipe','pipe'],windowsHide:true});
    this.lines=readline.createInterface({input:this.child.stdout,crlfDelay:Infinity});
    this.lines.on('line',line=>{
      try{requireThat(Buffer.byteLength(line)<=MAX_COMMAND*2,'Oversized worker response');const data=strictJSON(line);
        if(this.waiter){const {resolve,timer}=this.waiter;this.waiter=null;clearTimeout(timer);resolve(data);}
        else if(this.buffer===null)this.buffer=data;
        else this.fail('Unsolicited worker response');
      }catch(e){this.fail(e.message);}
    });
    this.child.stderr.on('data',b=>{this.stderr=(this.stderr+b.toString()).slice(-1000);});
    this.child.stdin.on('error',e=>this.fail('Worker input failure: '+e.message));
    this.child.on('error',e=>this.fail('Worker process failure: '+e.message));
    this.child.on('exit',(code,signal)=>this.fail('Worker exited ('+(code??signal)+')'));
  }
  fail(reason){
    if(!this.broken)this.broken=String(reason).slice(0,300);
    if(this.waiter){const {reject,timer}=this.waiter;this.waiter=null;clearTimeout(timer);reject(Error(this.broken));}
  }
  get alive(){return !this.broken&&this.child.exitCode===null&&this.child.signalCode===null;}
  read(){
    if(this.buffer!==null){const v=this.buffer;this.buffer=null;return Promise.resolve(v);}
    if(!this.alive)return Promise.reject(Error(this.broken||'Worker unavailable'));
    requireThat(!this.waiter,'Worker has an outstanding call');
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.fail('Worker response timed out'),WAIT);
      this.waiter={resolve,reject,timer};
    });
  }
  async call(command){
    requireThat(this.alive,'Worker unavailable');
    const line=JSON.stringify(command)+'\n';requireThat(Buffer.byteLength(line)<=MAX_COMMAND,'Worker command too large');
    const response=this.read();
    this.child.stdin.write(line,e=>{if(e)this.fail('Worker input failure');});
    return response;
  }
  async stop(){
    if(this.child.exitCode!==null||this.child.signalCode!==null){this.lines.close();return;}
    await new Promise(resolve=>{
      let finished=false;
      const done=()=>{if(finished)return;finished=true;clearTimeout(kill);clearTimeout(limit);resolve();};
      this.child.once('exit',done);
      // Only this coordinator-owned child; never signal unrelated processes.
      const kill=setTimeout(()=>{if(this.child.exitCode===null&&this.child.signalCode===null)this.child.kill();},1000);
      const limit=setTimeout(done,2500);
      this.child.stdin.end();
    });
    this.lines.close();
  }
}
async function startWorkers(n,source,allowFaults){
  const workers=Array.from({length:n},(_,i)=>new Worker(i,source,allowFaults));
  try{
    const rows=await Promise.all(workers.map(async w=>{
      const r=await w.read();requireThat(r.event==='loaded'&&r.epoch===0&&r.phase==='idle',
        'Worker '+w.index+' could not initialize: '+String(r.message||r.event));
      return snapshot(r.snapshot,w);
    }));
    requireThat(new Set(rows.map(x=>x.pid)).size===n,'Worker processes are not distinct');
    requireThat(rows.every(s=>same(s,rows[0])),'Worker initial records/kernels disagree');
    requireThat(rows.every(s=>s.kernel.sourceSha256===path.basename(source,'.iron'))&&workers.every(w=>w.alive),
      'Pinned initial source or worker availability differs');
    return {workers,rows};
  }catch(e){await Promise.allSettled(workers.map(w=>w.stop()));throw e;}
}

async function transaction(workers,before,epoch,operations,fault=null){
  const token=crypto.randomBytes(16).toString('hex'),candidate=[],progress={prepared:0,committed:0,finalized:0};
  const failures=[];
  // An internal failure must never release the private candidate snapshot.
  for(const phase of ['prepare','commit','finalize']){
    const replies=await Promise.allSettled(workers.map((w,i)=>{
      const command={token,expectEpoch:epoch};
      if(phase==='prepare')command.operation=operations[i];
      if(fault?.worker===i&&fault.phase===phase)command.fault=fault.kind;
      return w.call({[phase]:command});
    }));
    for(let i=0;i<workers.length;i++){
      const r=replies[i],w=workers[i];
      if(r.status==='rejected'){
        failures.push({worker:i,phase,reason:String(r.reason?.message||'Worker unavailable').slice(0,250),transport:true});continue;
      }
      try{
        const ack=r.value,
          expected={prepare:'prepared',commit:'committed',finalize:'finalized'}[phase];
        requireThat(ack.event===expected,'Worker refused: '+String(ack.message||ack.event));
        requireThat(ack.token===token&&ack.phase===expected&&
          ack.epoch===(phase==='finalize'?epoch+1:epoch),'Stale worker acknowledgment');
        const current=snapshot(ack.snapshot,w);
        if(phase==='prepare'){
          requireThat(same(current,before[i]),'Worker pre-transaction state drift');
          const next=snapshot(ack.candidate,w);
          requireThat(next.revision===before[i].revision+1,'Candidate revision mismatch');
          const operation=Object.keys(operations[i])[0];
          const schemaDelta=['migrate','rollback'].includes(operation)?1:0;
          requireThat(next.schemaGeneration===before[i].schemaGeneration+schemaDelta,'Candidate schema generation mismatch');
          const pinned=operations[i].migrate?.kernel;
          if(pinned)requireThat(next.kernel.sourceSha256===path.basename(pinned,'.iron'),'Pinned migration source differs');
          if(Object.hasOwn(operations[i],'tick'))requireThat(Number.isSafeInteger(next.value),'Missing native tick value');
          candidate[i]=next;
        }else requireThat(same(current,candidate[i]),'Staged candidate identity mismatch');
        progress[expected]++;
      }catch(e){failures.push({worker:i,phase,reason:String(e.message).slice(0,250),transport:false});}
    }
    if(!failures.length&&phase==='prepare'&&!candidate.every(s=>compatible(s,candidate[0])))
      failures.push({worker:null,phase,reason:'Candidate layout, roles or native kernels disagree',transport:false});
    if(failures.length)break;
  }
  if(!failures.length&&!workers.every(w=>w.alive))
    failures.push({worker:workers.findIndex(w=>!w.alive),phase:'finalize',reason:'Worker unavailable before aggregate release',transport:true});
  if(!failures.length)return {ok:true,rows:candidate,progress};
  // All workers, including those privately finalized, can still compensate.
  // No new command has been released, so the previous epoch is authoritative.
  const aborts=await Promise.allSettled(workers.map(w=>w.call({abort:{token,expectEpoch:epoch}})));
  const rolledBack=[];
  for(let i=0;i<workers.length;i++){
    const r=aborts[i];
    try{
      requireThat(r.status==='fulfilled','Worker cannot acknowledge compensation');
      const ack=r.value;requireThat(ack.event==='aborted'&&ack.token===token&&ack.epoch===epoch&&ack.phase==='idle','Compensation refused');
      requireThat(same(snapshot(ack.snapshot,workers[i]),before[i]),'Compensated record or kernel differs');
      rolledBack.push(i);
    }catch(e){failures.push({worker:i,phase:'abort',reason:String(e.message).slice(0,250),transport:true});}
  }
  // Unknown process state is poison even if other workers acknowledged rollback.
  const poisoned=rolledBack.length!==workers.length||failures.some(f=>f.transport)||!workers.every(w=>w.alive);
  return {ok:false,poisoned,rolledBack,failures,progress};
}

class Cluster{
  constructor(initial,n,allowFaults){
    this.n=n;this.allowFaults=allowFaults;this.root=fs.mkdtempSync(path.join(os.tmpdir(),'iron-cluster-'));
    this.workers=[];this.epoch=0;this.published=[];this.initialRows=[];this.journal=[];this.poisoned=false;
    try{this.initial=this.pin(initial);}catch(e){fs.rmSync(this.root,{recursive:true,force:true});throw e;}
  }
  pin(file){
    requireThat(typeof file==='string'&&file.length>0&&file.length<=4096,'Expected kernel source file');
    const fd=fs.openSync(file,'r');
    let bytes;
    try{
      const stat=fs.fstatSync(fd);requireThat(stat.isFile()&&stat.size<=MAX_SOURCE,'Invalid or overlarge kernel source');
      const buf=Buffer.alloc(MAX_SOURCE+1);let size=0;
      while(size<buf.length){const n=fs.readSync(fd,buf,size,buf.length-size,null);if(n===0)break;size+=n;}
      requireThat(size<=MAX_SOURCE,'Kernel source too large');bytes=buf.subarray(0,size);
    }finally{fs.closeSync(fd);}
    const dest=path.join(this.root,sha(bytes)+'.iron');
    if(fs.existsSync(dest))requireThat(sha(fs.readFileSync(dest))===sha(bytes),'Pinned source changed');
    else fs.writeFileSync(dest,bytes,{flag:'wx',mode:0o600});
    return dest;
  }
  async start(){
    const {workers,rows}=await startWorkers(this.n,this.initial,this.allowFaults);
    this.workers=workers;this.initialRows=rows;this.published=rows;return this.view('loaded');
  }
  view(event,details={}){
    return {event,epoch:this.epoch,poisoned:this.poisoned,
      ...(!this.poisoned?{workers:publicWorkers(this.published)}:{}),...details};
  }
  checkEpoch(value){
    requireThat(Number.isSafeInteger(value)&&value===this.epoch,'Stale or invalid cluster epoch');
  }
  fault(v){
    if(!Object.hasOwn(v,'fault'))return null;
    requireThat(this.allowFaults,'Test faults disabled');
    keys(v.fault,['worker','phase','kind']);
    requireThat(Number.isInteger(v.fault.worker)&&v.fault.worker>=0&&v.fault.worker<this.n&&
      ['prepare','commit','finalize'].includes(v.fault.phase)&&['reject','crash'].includes(v.fault.kind),'Invalid test fault');
    return v.fault;
  }
  async status(){
    if(this.poisoned)return this.view('withheld',{message:'Cluster poisoned; explicit verified recovery required'});
    try{
      const responses=await Promise.all(this.workers.map(w=>w.call({status:true})));
      for(let i=0;i<this.n;i++){
        const r=responses[i];requireThat(r.event==='status'&&r.epoch===this.epoch&&['idle','finalized'].includes(r.phase)&&
          same(snapshot(r.snapshot,this.workers[i]),this.published[i]),'Worker status differs from published epoch');
      }
      requireThat(this.workers.every(w=>w.alive),'Worker unavailable after status readback');
      return this.view('status');
    }catch(e){this.poisoned=true;return this.view('withheld',{message:'Worker state could not be verified; recovery required'});}
  }
  async mutation(op,payload){
    requireThat(!this.poisoned,'Cluster poisoned; only status and verified recovery available');
    requireThat(this.journal.length<MAX_JOURNAL,'Cluster journal limit reached');
    let operations;
    const fields={tick:['inputs'],set:['values'],migrate:[],rollback:[]};
    keys(payload,['expectEpoch',...fields[op]],op==='migrate'?['kernel','rename','add','fault']:['fault']);
    this.checkEpoch(payload.expectEpoch);
    const fault=this.fault(payload);
    if(op==='tick'){
      requireThat(Array.isArray(payload.inputs)&&payload.inputs.length===this.n&&payload.inputs.every(Number.isSafeInteger),
        'Provide one integral input per worker');
      operations=payload.inputs.map(input=>({tick:{input}}));
    }else if(op==='set'){
      requireThat(Array.isArray(payload.values)&&payload.values.length===this.n&&payload.values.every(object),
        'Provide one values object per worker');
      operations=payload.values.map(values=>({set:{values}}));
    }else if(op==='migrate'){
      const changes={};
      for(const k of ['rename','add'])if(Object.hasOwn(payload,k))changes[k]=payload[k];
      if(Object.hasOwn(payload,'kernel'))changes.kernel=this.pin(payload.kernel);
      requireThat(Object.keys(changes).length>0,'Empty migration');
      operations=Array.from({length:this.n},()=>({migrate:changes}));
    }else operations=Array.from({length:this.n},()=>({rollback:{}}));
    const result=await transaction(this.workers,this.published,this.epoch,operations,fault);
    if(result.ok){
      this.epoch++;this.published=result.rows;
      this.journal.push({operations,rows:result.rows});
      return this.view(op==='rollback'?'rollback':'committed',
        {operation:op,progress:result.progress,...(op==='tick'?{values:result.rows.map(r=>r.value)}:{})});
    }
    this.poisoned=result.poisoned;
    return this.view(this.poisoned?'withheld':'rolled_back',{operation:op,progress:result.progress,
      rolledBackWorkers:result.rolledBack,failures:result.failures});
  }
  async recover(payload){
    keys(payload,['expectEpoch']);this.checkEpoch(payload.expectEpoch);
    requireThat(this.poisoned,'Recovery applies only to a poisoned cluster');
    await Promise.allSettled(this.workers.map(w=>w.stop()));this.workers=[];
    try{
      const {workers,rows}=await startWorkers(this.n,this.initial,this.allowFaults);
      this.workers=workers;
      requireThat(rows.every((s,i)=>same(s,this.initialRows[i])),'Initial source/kernel differs from checkpoint');
      let current=rows,e=0;
      for(const entry of this.journal){
        const r=await transaction(workers,current,e,entry.operations);
        requireThat(r.ok&&r.rows.every((s,i)=>same(s,entry.rows[i])),'Recovery replay deviates from committed checkpoint');
        current=r.rows;e++;
      }
      requireThat(e===this.epoch&&current.every((s,i)=>same(s,this.published[i])),'Recovery final digest mismatch');
      this.published=current;this.poisoned=false;
      return this.view('recovered',{verifiedJournalEntries:this.journal.length});
    }catch(e){
      await Promise.allSettled(this.workers.map(w=>w.stop()));this.workers=[];
      return this.view('withheld',{message:'Recovery refused: '+String(e.message).slice(0,220)});
    }
  }
  async command(value){
    requireThat(object(value)&&Object.keys(value).length===1,'Use one cluster operation');
    const [op,payload]=Object.entries(value)[0];
    if(op==='status'){requireThat(payload===true,'Use true for status');return this.status();}
    if(op==='recover')return this.recover(payload);
    requireThat(['tick','set','migrate','rollback'].includes(op),'Unknown cluster operation');
    return this.mutation(op,payload);
  }
  async close(){await Promise.allSettled(this.workers.map(w=>w.stop()));fs.rmSync(this.root,{recursive:true,force:true});}
}
// Limit command allocation while draining oversized input before the next line.
async function* inputLines(stream){
  let parts=[],count=0,oversized=false;
  for await(const chunk of stream){
    let start=0;
    for(let i=0;i<=chunk.length;i++){
      if(i<chunk.length&&chunk[i]!==10)continue;
      const b=chunk.subarray(start,i);start=i+1;count+=b.length;
      if(count>MAX_COMMAND){oversized=true;parts=[];}else if(!oversized)parts.push(b);
      if(i===chunk.length)break;
      yield oversized?null:Buffer.concat(parts).toString('utf8');parts=[];count=0;oversized=false;
    }
  }
  if(count||oversized)yield oversized?null:Buffer.concat(parts).toString('utf8');
}
async function main(args){
  let cluster;
  try{
    requireThat(Array.isArray(args)&&args.length>0,'Usage: iron cluster-live KERNEL.iron [--workers N]');
    const initial=args[0];let n=3,allowFaults=false,seen=false;
    for(let i=1;i<args.length;i++){
      if(args[i]==='--workers'&&!seen&&i+1<args.length){n=Number(args[++i]);seen=true;}
      else if(args[i]==='--allow-test-faults'&&!allowFaults)allowFaults=true;
      else throw Error('Unknown or duplicate cluster argument');
    }
    requireThat(Number.isInteger(n)&&n>=3&&n<=8,'Cluster requires 3 to 8 local workers');
    cluster=new Cluster(initial,n,allowFaults);const emit=v=>console.log(JSON.stringify(v));
    emit(await cluster.start());
    for await(const line of inputLines(process.stdin)){
      try{requireThat(line!==null,'Cluster command too large');emit(await cluster.command(strictJSON(line)));}
      catch(e){emit(cluster.view('rejected',{message:String(e.message).slice(0,300)}));}
    }
    return cluster.poisoned?2:0;
  }catch(e){console.log(JSON.stringify({event:'error',message:String(e.message).slice(0,300)}));return 2;}
  finally{if(cluster)await cluster.close();}
}
module.exports={main,Cluster,strictJSON};
