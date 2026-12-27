'use strict';
// A dedicated worker owns stdio. The interpreter makes bounded synchronous requests.
const {Worker,isMainThread,parentPort}=require('node:worker_threads');
const fs=require('node:fs'),path=require('node:path');
const {python,verifyManifest}=require('./import-c');
if(!isMainThread){
  const {spawn}=require('node:child_process');
  const child=spawn(python,['-I','-B','-u',path.join(__dirname,'host.py')],{stdio:['pipe','pipe','pipe'],windowsHide:true});
  let current,buffer='',failure='',stderr='';
  function answer(line){
    if(!current)return;
    const data=new Uint8Array(current,8),flags=new Int32Array(current,0,2);
    let bytes=Buffer.from(line);
    if(bytes.length>data.length)bytes=Buffer.from('{"error":"Host response too large"}');
    data.set(bytes);Atomics.store(flags,1,bytes.length);Atomics.store(flags,0,1);Atomics.notify(flags,0);current=null;
  }
  function stop(message){
    failure=message;answer(JSON.stringify({error:message}));child.kill();
  }
  child.on('error',e=>stop(e.message));child.stdin.on('error',e=>stop(e.message));
  child.stderr.setEncoding('utf8');child.stderr.on('data',s=>{stderr=(stderr+s).slice(-1200)});
  child.stdout.setEncoding('utf8');child.stdout.on('data',s=>{
    buffer+=s;
    if(buffer.length>1500000)return stop('Oversized host response.');
    const nl=buffer.indexOf('\n');
    if(nl>=0){answer(buffer.slice(0,nl));buffer=buffer.slice(nl+1);}
  });
  child.on('exit',code=>{failure='Foreign host stopped ('+code+'). '+stderr;answer(JSON.stringify({error:failure}));parentPort.close();});
  parentPort.on('message',m=>{
    if(m===null){child.stdin.end();return;}
    if(m.kill){stop('Worker timed out.');return;}
    current=m.block;
    if(failure)return answer(JSON.stringify({error:failure}));
    child.stdin.write(m.payload+'\n');
  });
} else {
  function open({modules=[],native,library,permit=[],gpu=false}={}){
    const config={modules,gpu};
    if(native||library||permit.length){
      if(!native||!library||!permit.length)throw Error('Native execution needs --native WRAPPERS.iron, --library FILE and --permit NAME[,NAME].');
      const sidecar=native+'.json';
      if(fs.statSync(sidecar).size>4194304||fs.statSync(native).size>262144)throw Error('Native wrapper or sidecar exceeds budget.');
      const abi=verifyManifest(JSON.parse(fs.readFileSync(sidecar,'utf8')),fs.readFileSync(native));
      if(permit.length>256||new Set(permit).size!==permit.length||permit.some(n=>typeof n!=='string'||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(n)))throw Error('Invalid or duplicate permitted declaration.');
      config.native=permit.map(name=>{
        const d=abi.accepted.find(x=>x.name===name);if(!d)throw Error('Missing permitted declaration '+name);return d;
      });
      config.library=fs.realpathSync(library);
      if(!fs.statSync(config.library).isFile())throw Error('Expected regular native library file.');
    }
    const worker=new Worker(__filename);
    let dead=false;
    const allowedTorch=modules.includes('torch');
    let firstTorchImport=allowedTorch, firstCudaInit=allowedTorch;
    function request(payload){
      if(dead)throw Error('Foreign host closed.');
      const block=new SharedArrayBuffer(8+1048576),flags=new Int32Array(block,0,2);
      worker.postMessage({block,payload:JSON.stringify(payload)});
      const coldImport=firstTorchImport && payload.op==='Python.module' && payload.args?.[0]==='torch';
      const coldCuda=firstCudaInit && payload.op==='Python.call' && payload.args?.[1]==='cuda_stride2';
      const deadline=coldImport||coldCuda?90000:20000;
      if(Atomics.wait(flags,0,0,deadline)==='timed-out'){
        worker.postMessage({kill:true});dead=true;throw Error('Foreign host timeout.');
      }
      const answer=JSON.parse(Buffer.from(block,8,Atomics.load(flags,1)).toString());
      if(answer.error)throw Error(answer.error);
      if(coldImport)firstTorchImport=false;
      if(coldCuda)firstCudaInit=false;
      return answer.value;
    }
    const handlers={};
    function close(){if(!dead){worker.postMessage(null);dead=true;}}
    try {request({setup:config});} catch(e){close();throw e;}
    if(modules.length)for(const name of ['module','call','apply','attr','integer','text','values','invoke','json']){
      const op='Python.'+name;handlers[op]=args=>request({op,args});
    }
    if(native)for(const op of ['Native.call','Native.string','Native.record','Native.callback','Native.mixed'])handlers[op]=args=>request({op,args});
    if(gpu)handlers['Compute.Gpu.map']=([name,values],reference,kernel)=>{
      const code=require('./backend').opencl(kernel);
      const out=request({op:'Compute.Gpu.map',args:[code,values]});
      if(JSON.stringify(out)!==JSON.stringify(reference()))throw Error('Device output disagrees with reference.');
      return out;
    };
    if(gpu)handlers['std.gpu.map']=handlers['Compute.Gpu.map'];
    return {handlers,close,devices:()=>request({op:'devices'}),stats:()=>request({op:'stats'})};
  }
  module.exports={open};
}
