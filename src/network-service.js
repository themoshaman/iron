'use strict';
// Explicit loopback listener running an IRON program per JSON request.
const http=require('node:http'),fs=require('node:fs');
const Iron=require('./iron'),J=require('./network-json'),Services=require('./network-foundry');
function serve(source,{handlers=Services.jsonHandlers(),port=0,host='127.0.0.1'}={}){
  if(host!=='127.0.0.1'||!Number.isInteger(port)||port<0||port>65535)throw Error('Listener only supports an explicit loopback port.');
  const checked=Iron.execute(source,{mode:'check',strictTypes:true});
  if(checked.error)throw Error('Invalid service program: '+checked.error.message);
  const server=http.createServer({requestTimeout:5000,headersTimeout:3000,maxHeaderSize:8192},(req,res)=>{
    function reply(status,data){if(res.writableEnded||res.destroyed)return;res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Connection':'close'});res.end(JSON.stringify(data));}
    if(req.method!=='POST'||req.url!=='/run'){reply(404,{error:'Use POST /run.'});req.resume();return;}
    if(!/^application\/json(?:\s*;.*)?$/i.test(req.headers['content-type']||'')||req.headers['content-encoding']){reply(415,{error:'Expected uncompressed application/json.'});req.resume();return;}
    const buffers=[];let bytes=0,oversized=false;
    req.on('data',chunk=>{if(oversized)return;bytes+=chunk.length;if(bytes>J.MAX_TEXT){oversized=true;reply(413,{error:'Request body exceeds 16 KiB.'});return;}buffers.push(chunk);});
    req.on('end',()=>{if(oversized)return;try{
      const raw=new TextDecoder('utf8',{fatal:true}).decode(Buffer.concat(buffers));
      const inputs=J.parse(raw);if(!inputs||typeof inputs!=='object'||Array.isArray(inputs))throw Error('Inputs must be a JSON object.');
      const report=Iron.execute(source,{inputs,handlers,strictTypes:true});
      if(report.status==='ok')reply(200,{output:report.output});else reply(400,{status:report.status,error:report.error||null});
    }catch(e){reply(400,{error:e.message});}});
    req.on('error',()=>reply(400,{error:'Invalid request.'}));
  });
  server.maxConnections=32;server.keepAliveTimeout=1000;
  server.listen(port,host);
  return server;
}
if(require.main===module){
  let svc,server;
  try{
    const [, , profile,file,portText]=process.argv;
    if(!profile||!file||process.argv.length>5)throw Error('Usage: node src/network-service.js PROFILE.json SOURCE.iron [PORT]');
    svc=Services.openProfile(profile);
    if(fs.statSync(file).size>Iron.limits.source)throw Error('Source too large.');
    server=serve(fs.readFileSync(file,'utf8'),{handlers:svc.handlers,port:portText===undefined?0:Number(portText)});
    server.on('listening',()=>console.log(JSON.stringify({host:'127.0.0.1',port:server.address().port})));
    server.on('error',e=>{svc.close();console.error(e.message);process.exitCode=2;});
    for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>server.close(()=>{svc.close();process.exitCode=0;}));
  }catch(e){svc?.close();console.error(e.message);process.exitCode=2;}
}
module.exports={serve};
