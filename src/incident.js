'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),
  cp=require('node:child_process'),crypto=require('node:crypto'),{Worker,workerData,parentPort,isMainThread}=require('node:worker_threads');
const I=require('./iron'),H=require('./heal'),native=require('./native'),{python}=require('./import-c');
const app=path.join(__dirname,'../apps/queue'),load=name=>fs.readFileSync(path.join(app,name),'utf8');
const sql=(action,dir,n=0)=>cp.execFileSync(python,['-I',path.join(app,'sqlite.py'),action,path.join(dir,'jobs.db'),String(n)],{timeout:8000,encoding:'utf8'});
function record({dir,id,port}){
  const handlers={
    'Clock.now':()=>Date.now(),'Random.draw':([n])=>crypto.randomInt(n),
    'SQLite.count':([table])=>{if(table!=='completed')throw Error('Unknown query.');return Number(sql('count',dir));},
    'Fs.read':([key])=>{if(key!=='queue')throw Error('Unknown key.');return fs.readFileSync(path.join(dir,'queue'),'utf8').trim();},
    'Net.get':([route])=>{
      if(route!=='/'+id)throw Error('Unexpected route.');
      const code='import http.client as h,sys\nc=h.HTTPConnection("127.0.0.1",int(sys.argv[1]),timeout=4)\nc.request("GET",sys.argv[2],headers={"X-Iron-Span":sys.argv[3]})\nr=c.getresponse()\nif r.status!=200: raise ValueError(r.status)\nsys.stdout.buffer.write(r.read(64))';
      return cp.execFileSync(python,['-I','-c',code,String(port),route,id],{timeout:5000,encoding:'utf8'});
    }
  };
  return {id,tape:I.capture(load('report.iron'),{handlers}).tape};
}
if(!isMainThread&&workerData?.incident)parentPort.postMessage(record(workerData));
function start(data){
  return new Promise((resolve,reject)=>{
    const w=new Worker(__filename,{workerData:{...data,incident:true}});
    w.once('message',resolve);w.once('error',reject);
    w.once('exit',code=>{if(code)reject(Error('Worker failed.'));});
  });
}
async function incident(dest,existing=null){
  const root=existing?fs.realpathSync(existing):fs.mkdtempSync(path.join(os.tmpdir(),'iron-queue-'));
  const jobs=existing?['local']:['empty','active'],spans=new Map();
  const folder=id=>existing?root:path.join(root,id);
  const service=load('service.iron');
  const server=http.createServer((req,res)=>{
    const id=req.headers['x-iron-span'],route=req.url;
    if(!jobs.includes(id)||route!=='/'+id||spans.has(id)){res.writeHead(400);res.end();return;}
    const {tape,report}=I.capture(service,{inputs:{route},handlers:{'Fs.read':([key])=>{
      if(key!==route)throw Error('Wrong route.');
      return fs.readFileSync(path.join(folder(id),'total'),'utf8');
    }}});
    spans.set(id,{id:id+'-service',tape});
    res.end(report.output[0]);
  });
  let workers;
  try{
    if(!existing)for(const id of jobs){
      const dir=path.join(root,id);
      fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'queue'),'/'+id);
      fs.writeFileSync(path.join(dir,'total'),id==='active'?'4':'0');sql('seed',dir,id==='active'?3:0);
    }
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
    workers=await Promise.all(jobs.map(id=>start({id,dir:folder(id),port:server.address().port})));
  }finally{
    await new Promise(resolve=>server.close(resolve));if(!existing)fs.rmSync(root,{recursive:true,force:true});
  }
  const group={format:'IRON-DISTRIBUTED/1',spans:workers.flatMap(w=>{
    const remote=spans.get(w.id);
    if(!remote){if(existing)return [w];throw Error('No service span. '+JSON.stringify(w.tape.result.error));}
    return [w,{...remote,parent:{id:w.id,event:w.tape.events.findIndex(e=>e.request.operation==='Net.get')}}];
  })};
  if(existing){
    fs.mkdirSync(dest,{mode:0o700});
    const dump=(name,v)=>fs.writeFileSync(path.join(dest,name),JSON.stringify(v),{flag:'wx',mode:0o600});
    const tape=workers[0].tape;
    dump('worker.irontrace',tape);dump('cluster.irontrace',group);
    const report=I.replay(tape);
    dump('replayed.json',report);
    let repair;
    if(report.error?.code==='ZERO'){
      try{repair=native.save(path.join(dest,'review'),H.propose(tape),true);}
      catch(e){repair={state:'withheld',message:e.message};}
    }
    return {status:report.status,output:report.output,failure:report.error,repair};
  }
  const replay=H.stitch(group),failure=workers[0].tape,active=workers[1].tape;
  if(active.result.output[0]?.[4]!==75||failure.result.error?.code!=='ZERO')throw Error('Unexpected results. '+JSON.stringify(workers.map(w=>w.tape.result)));
  const proposal=H.propose(failure);
  const regression=I.execute(proposal.candidate,{replay:active.events,trace:true});
  if(regression.status!=='ok'||regression.trace.length!==5||JSON.stringify(regression.output)!==JSON.stringify(active.result.output))
    throw Error('Regression on active queue.');
  proposal.report.control=regression.output;
  native.save(dest,proposal,true);
  require('./stitch').split(dest,group);
  for(const [key,v] of Object.entries({'cluster.irontrace':group,'failure.irontrace':failure,'control.irontrace':active,'timeline.json':replay}))
    fs.writeFileSync(path.join(dest,key),JSON.stringify(v),{flag:'wx',mode:0o600});
  return {spans:replay.spans,frames:replay.frames.length,bytes:Buffer.byteLength(JSON.stringify(failure)),repair:proposal.report};
}
module.exports={incident};
