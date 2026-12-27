'use strict';
const fs=require('node:fs'),http=require('node:http'),https=require('node:https');
const {isIP}=require('node:net');
const {TextDecoder}=require('node:util');
const J=require('./network-json');
const MAX=J.MAX_TEXT, TIMEOUT=4000;
function utf8(buf){try{return new TextDecoder('utf-8',{fatal:true}).decode(buf);}catch(e){throw Error('Network response is not valid UTF-8.');}}
function request(spec,method,body){
  return new Promise((resolve,reject)=>{
    const u=new URL(spec.url), secure=u.protocol==='https:', transport=secure?https:http;
    const hostname=u.hostname.replace(/^\[|\]$/g,''), ip=spec.address;
    let finished=false, timer;
    const done=(err,value)=>{if(finished)return;finished=true;clearTimeout(timer);if(err)reject(err);else resolve(value);};
    const options={hostname,port:u.port|| (secure?443:80),method,path:u.pathname+u.search,agent:false,
      headers:{Accept:'application/json, text/plain','Accept-Encoding':'identity',Connection:'close'},
      maxHeaderSize:8192,
      lookup(_name,opts,cb){const family=isIP(ip);if(opts.all)cb(null,[{address:ip,family}]);else cb(null,ip,family);}};
    if(secure){options.rejectUnauthorized=true;options.minVersion='TLSv1.2';if(spec.caFile)options.ca=fs.readFileSync(spec.caFile);}
    if(method==='POST'){options.headers['Content-Type']='application/json; charset=utf-8';options.headers['Content-Length']=Buffer.byteLength(body);}
    const req=transport.request(options,res=>{
      if(!res.statusCode||res.statusCode<200||res.statusCode>=300){done(Error('HTTP status '+res.statusCode+'; redirects are not followed.'));res.destroy();req.destroy();return;}
      if(res.headers['content-encoding']&&res.headers['content-encoding']!=='identity'){done(Error('Unsupported response content encoding.'));res.destroy();req.destroy();return;}
      const buffers=[];let bytes=0;
      res.on('data',b=>{bytes+=b.length;if(bytes>MAX){done(Error('Network body exceeds 16 KiB.'));res.destroy();req.destroy();return;}buffers.push(b);});
      res.on('aborted',()=>done(Error('Incomplete HTTP response.')));
      res.on('error',e=>done(e));
      res.on('end',()=>{try{done(null,utf8(Buffer.concat(buffers)));}catch(e){done(e);}});
    });
    req.on('error',e=>done(e));
    timer=setTimeout(()=>{done(Error('HTTP request timed out.'));req.destroy();},TIMEOUT);
    req.end(method==='POST'?body:undefined);
  });
}
function websocket(spec,body){
  return new Promise((resolve,reject)=>{
    if(typeof WebSocket!=='function'){reject(Error('This Node runtime lacks its built-in WebSocket client.'));return;}
    let ws,done=false,timer;
    const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);try{ws?.close();}catch{}if(e)reject(e);else resolve(v);};
    try{ws=new WebSocket(spec.url);}catch(e){finish(e);return;}
    timer=setTimeout(()=>finish(Error('WebSocket request timed out.')),TIMEOUT);
    ws.addEventListener('open',()=>{try{ws.send(body);}catch(e){finish(e);}});
    ws.addEventListener('message',event=>{try{if(typeof event.data!=='string')throw Error('Only text WebSocket replies are supported.');finish(null,J.checkText(event.data,'WebSocket reply'));}catch(e){finish(e);}});
    ws.addEventListener('error',()=>finish(Error('WebSocket handshake or transport failed.')));
    ws.addEventListener('close',()=>finish(Error('WebSocket closed without reply.')));
  });
}
(async()=>{
  try{
    const {spec,method,body}=JSON.parse(fs.readFileSync(0,'utf8'));
    const value=method==='WS'?await websocket(spec,body):await request(spec,method,body);
    process.stdout.write(JSON.stringify({value}),()=>process.exit(0));
  }catch(e){process.stdout.write(JSON.stringify({error:e.message}),()=>process.exit(0));}
})();
