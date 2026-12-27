'use strict';
// Local test fixture. The WebSocket server implements only the one short masked
// text frame needed by this fixture; IRON uses Node's standard WebSocket client.
const http=require('node:http'),https=require('node:https'),crypto=require('node:crypto'),fs=require('node:fs');
const log=process.argv[4];
function handler(req,res){
  fs.appendFileSync(log,req.method+' '+req.url+'\n');
  if(req.url==='/redirect'){res.writeHead(302,{Location:'/forbidden'});res.end();return;}
  if(req.url==='/large'){res.end('x'.repeat(20000));return;}
  if(req.url==='/invalid'){res.end(Buffer.from([0xff,0x00]));return;}
  if(req.method==='POST'){let body='';req.on('data',b=>body+=b);req.on('end',()=>res.end(body));return;}
  res.setHeader('content-type','application/json');res.end('{"n":42,"hello":"world"}');
}
function ws(req,socket,head){
  fs.appendFileSync(log,'WS '+req.url+'\n');
  if(req.url==='/redirect'){socket.end('HTTP/1.1 302 Found\r\nLocation: /ws\r\nConnection: close\r\n\r\n');return;}
  if(req.url!=='/ws'){socket.destroy();return;}
  const accept=crypto.createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  let b=head, replied=false;socket.on('error',()=>{});
  const consume=()=>{if(replied||b.length<6)return;const length=b[1]&127;if(length>125||!(b[1]&128)||b[0]!==0x81){socket.destroy();return;}if(b.length<6+length)return;
    replied=true;const payload=b.subarray(6,6+length).map((x,i)=>x^b[2+(i%4)]);
    socket.write(Buffer.concat([Buffer.from([0x81,payload.length]),payload]));socket.end(Buffer.from([0x88,0]));};
  socket.on('data',chunk=>{b=Buffer.concat([b,chunk]);consume();});consume();
}
const h=http.createServer(handler),s=https.createServer({key:fs.readFileSync(process.argv[2]),cert:fs.readFileSync(process.argv[3])},handler);
for(const srv of [h,s])srv.on('upgrade',ws);
Promise.all([h,s].map(srv=>new Promise((r,j)=>{srv.once('error',j);srv.listen(0,'127.0.0.1',r)}))).then(()=>console.log(JSON.stringify({http:h.address().port,https:s.address().port})));
