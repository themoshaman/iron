'use strict';
const test=require('node:test'),A=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn,spawnSync}=require('node:child_process');
const J=require('../src/network-json'), N=require('../src/network-foundry'), Iron=require('../src/iron'), {DatabaseSync}=require('node:sqlite');
const root=path.join(__dirname,'..');
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'iron-net-'));
function cli(args){return spawnSync(process.execPath,[path.join(root,'iron.js'),...args],{encoding:'utf8',timeout:15000});}
function firstLine(child){return new Promise((resolve,reject)=>{let text='';const timeout=setTimeout(()=>reject(Error('Fixture startup timeout.')),5000);child.stdout.on('data',b=>{text+=b;if(text.includes('\n')){clearTimeout(timeout);resolve(JSON.parse(text.split('\n')[0]));}});child.once('error',e=>{clearTimeout(timeout);reject(e)});child.once('exit',code=>{clearTimeout(timeout);reject(Error('Fixture stopped: '+code));});});}
async function fixture(t){
  const d=tmp(),key=path.join(d,'key.pem'),cert=path.join(d,'cert.pem'),log=path.join(d,'log');
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const cmd=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout',key,'-out',cert],{encoding:'utf8'});
  A.equal(cmd.status,0,cmd.stderr);
  fs.writeFileSync(log,'');
  const child=spawn(process.execPath,[path.join(root,'apps/foundry-service/transport-fixture.js'),key,cert,log],{stdio:['ignore','pipe','inherit']});
  t.after(()=>{child.kill();});
  const ports=await firstLine(child);
  const h='http://127.0.0.1:'+ports.http,s='https://localhost:'+ports.https,w='ws://127.0.0.1:'+ports.http,ws='wss://127.0.0.1:'+ports.https;
  const grants={format:'IRON-SERVICES/1',endpoints:{
    get:{url:h+'/ok',methods:['GET']},post:{url:h+'/post',methods:['POST']},redirect:{url:h+'/redirect',methods:['GET']},
    large:{url:h+'/large',methods:['GET']},invalid:{url:h+'/invalid',methods:['GET']},
    tls:{url:s+'/secure',address:'127.0.0.1',caFile:cert,methods:['GET']},badTLS:{url:s+'/secure',address:'127.0.0.1',methods:['GET']},
    ws:{url:w+'/ws',methods:['WS']},wss:{url:ws+'/ws',caFile:cert,methods:['WS']},wsRedirect:{url:w+'/redirect',methods:['WS']}
  }};
  return {d,grants,log,ports};
}
test('strict JSON pointer codec, duplicate keys and exact numeric boundary',()=>{
  const h=N.jsonHandlers();
  A.equal(h['Json.getInt'](['{"a/b":{"~x":[4]}}','/a~1b/~0x/0']),4);
  A.equal(h['Json.getBool'](['{"ok":true}','/ok']),true);
  A.equal(h['Json.getText'](['{"test":"hello"}','/test']),'hello');
  A.equal(h['Json.get'](['{"test":null}','/test']),'null');
  A.equal(h['Json.encodeText'](['\"\n']),JSON.stringify('\"\n'));
  for(const bad of ['{"a":1,"\\u0061":2}','{"a":1,}','[1,]','9007199254740992','1e400','[01]','{"a":"\\q"}','["x"]junk'])A.throws(()=>J.parse(bad),Error,bad);
  A.throws(()=>h['Json.get'](['[]','/length']));
  A.throws(()=>h['Json.get'](['{"x":1}','/x~2']));
  A.throws(()=>h['Json.getInt'](['3.25','']));
  A.equal(h['Json.get'](['{"__proto__":{"x":1}}','/__proto__/x']),'1');
  A.throws(()=>J.parse('['.repeat(60)+'1'+']'.repeat(60)));
});
test('real local HTTP GET/POST, TLS CA validation, native WebSocket/WSS, deny redirect/oversize/malformed',async t=>{
  const {grants,log}=await fixture(t),svc=N.open(grants);
  t.after(()=>svc.close());const h=svc.handlers;
  A.equal(h['Net.get'](['get']),'{"n":42,"hello":"world"}');
  A.equal(h['Net.post'](['post','{"n":7}']),'{"n":7}');
  A.equal(h['Net.get'](['tls']),'{"n":42,"hello":"world"}');
  A.throws(()=>h['Net.get'](['badTLS']),/self-signed|certificate/i);
  A.equal(h['Net.websocket'](['ws','ping']),'ping');
  A.equal(h['Net.websocket'](['wss','secure ping']),'secure ping');
  A.throws(()=>h['Net.websocket'](['wsRedirect','x']),Error);
  A.throws(()=>h['Net.get'](['redirect']),/302|redirect/i);
  A.throws(()=>h['Net.get'](['large']),/16 KiB/i);
  A.throws(()=>h['Net.get'](['invalid']),/UTF-8/);
  A.throws(()=>h['Net.get'](['https://127.0.0.1/forbidden']),/not granted/);
  A.throws(()=>h['Net.post'](['get','{}']),/not granted/);
  A.throws(()=>h['Net.post'](['post','{"dupe":1,"dupe":2}']),/Duplicate/);
  const logs=fs.readFileSync(log,'utf8');
  A.equal((logs.match(/WS \/ws\n/g)||[]).length,2); // WS redirect did not follow
  A.ok(!logs.includes('/forbidden'));A.equal((logs.match(/POST \/post\n/g)||[]).length,1);
  A.throws(()=>N.open({format:'IRON-SERVICES/1',endpoints:{a:{url:'https://localhost/',methods:['GET']}}}),/pinned/);
  A.throws(()=>N.open({format:'IRON-SERVICES/1',endpoints:{a:{url:'ws://localhost/',methods:['WS']}}}),/literal/);
});
test('named SQLite queries, exact parameters, explicit mutation and restrictive authorizer',t=>{
  const d=tmp(),file=path.join(d,'real.sqlite');t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const db=new DatabaseSync(file);db.exec("CREATE TABLE jobs(id INTEGER PRIMARY KEY, title TEXT); INSERT INTO jobs VALUES(1,'alpha');");db.close();
  const statements={by:{kind:'read',sql:'SELECT id,title FROM jobs WHERE title=?'},all:{kind:'read',sql:'SELECT id,title FROM jobs ORDER BY id'},append:{kind:'write',sql:'INSERT INTO jobs(title) VALUES(?)'}};
  const cfg={format:'IRON-SERVICES/1',database:{file,write:true,statements}};
  const s=N.open(cfg);t.after(()=>s.close());const h=s.handlers;
  A.deepEqual(JSON.parse(h['SQLite.query'](['by','["alpha"]'])),[{id:1,title:'alpha'}]);
  A.equal(h['SQLite.query'](['by','["alpha\' OR 1=1 --"]']),'[]');
  A.equal(h['SQLite.exec'](['append','["alpha\' OR 1=1 --"]']),1);
  A.equal(JSON.parse(h['SQLite.query'](['all','[]'])).length,2);
  A.throws(()=>h['SQLite.query'](['DROP TABLE jobs','[]']),/not granted/);
  A.throws(()=>h['SQLite.query'](['append','["other"]']),/not granted/);
  A.throws(()=>h['SQLite.exec'](['append','[{"x":"unsafe"}]']),/scalar/);
  A.throws(()=>N.open({format:cfg.format,database:{file,statements}}),/write grant/);
  for(const sql of ['SELECT 1; SELECT 2','SELECT load_extension(\'foo\')','SELECT name FROM sqlite_schema','PRAGMA journal_mode'])A.throws(()=>N.open({format:cfg.format,database:{file,statements:{bad:{kind:'read',sql}}}}),Error,sql);
  s.close();const reopened=new DatabaseSync(file,{readOnly:true});A.equal(reopened.prepare('SELECT count(*) AS n FROM jobs').get().n,2);reopened.close();
});
test('real CLI grants, transitive effects, trace replay uses recorded effects only',async t=>{
  const {d,grants,log}=await fixture(t),profile=path.join(d,'profile.json'),file=path.join(d,'run.iron'),trace=path.join(d,'run.irontrace');
  fs.writeFileSync(profile,JSON.stringify(grants));fs.writeFileSync(file,'mode strict\nuse Net.get as fetch\nuse Json.getInt as jint\npub fn result()->Int needs { Net, Json } { jint(fetch("get"), "/n") }\nemit result()\n');
  const c=cli(['run',file,'--services',profile,'--trace',trace,'--json']);
  A.equal(c.status,0,c.stderr+c.stdout);const r=JSON.parse(c.stdout);A.deepEqual(r.output,[42]);A.deepEqual(r.effects.result,['Json','Net']);
  const before=fs.readFileSync(log,'utf8');
  const rep=cli(['replay',trace,'--json']);A.equal(rep.status,0,rep.stdout+rep.stderr);A.deepEqual(JSON.parse(rep.stdout).output,[42]);A.equal(fs.readFileSync(log,'utf8'),before);
  A.equal(cli(['run',file,'--json']).status,2);
  A.throws(()=>Iron.compile('mode strict use Net.get as fetch pub fn bad()->Text needs {} { fetch("get") }'),/effect|needs/i);
});
test('standalone loopback IRON HTTP JSON service executes real typed inputs',async t=>{
  const d=tmp();t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const profile=path.join(d,'profile.json'),source=path.join(d,'app.iron');
  fs.writeFileSync(profile,'{"format":"IRON-SERVICES/1"}');
  fs.writeFileSync(source,'mode strict\ninput value: Int\nfn square(x: Int)->Int { x*x }\nemit square(value)\n');
  const p=spawn(process.execPath,[path.join(root,'src/network-service.js'),profile,source],{stdio:['ignore','pipe','inherit']});t.after(()=>p.kill());
  const {port}=await firstLine(p),url='http://127.0.0.1:'+port+'/run';
  const post=body=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body});
  let r=await post('{"value":9}');A.equal(r.status,200);A.deepEqual(await r.json(),{output:[81]});
  r=await post('{"value":"bad"}');A.equal(r.status,400);
  r=await post('{"value":1,"value":2}');A.equal(r.status,400);
  r=await post('x'.repeat(17000));A.equal(r.status,413);
  r=await fetch(url);A.equal(r.status,404);
});
test('database preflight and rejected compilation cause no persistent SQL mutation; mutation replay is non-reexecuting',t=>{
  const d=tmp(),file=path.join(d,'real.sqlite'),profile=path.join(d,'services.json'),src=path.join(d,'run.iron'),trace=path.join(d,'out.irontrace');
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const db=new DatabaseSync(file);db.exec('CREATE TABLE events(v INTEGER);');db.close();
  const original=fs.readFileSync(file);
  const cfg={format:'IRON-SERVICES/1',database:{file,write:true,statements:{append:{kind:'write',sql:'INSERT INTO events VALUES(?)'}}}};
  fs.writeFileSync(profile,JSON.stringify(cfg));
  const s=N.openProfile(profile);A.deepEqual(fs.readFileSync(file),original);
  A.throws(()=>s.handlers['SQLite.exec'](['append','["broken",{"x":1}]']));
  A.deepEqual(fs.readFileSync(file),original);s.close();
  fs.writeFileSync(src,'mode strict use SQLite.exec as insert emit insert("append","[6]") + true');
  A.equal(cli(['run',src,'--services',profile,'--json']).status,2);
  A.deepEqual(fs.readFileSync(file),original);
  fs.writeFileSync(src,'use SQLite.exec as insert emit insert("append","[6]")');
  A.equal(cli(['run',src,'--services',profile,'--trace',trace,'--json']).status,0);
  const mutation=fs.readFileSync(file);A.notDeepEqual(mutation,original);
  A.equal(cli(['replay',trace,'--json']).status,0);A.deepEqual(fs.readFileSync(file),mutation);
  const read=new DatabaseSync(file,{readOnly:true});A.deepEqual(read.prepare('SELECT v FROM events').all().map(r=>r.v),[6]);read.close();
});
test('runnable seeded read-only catalog API uses real SQLite and receives safe JSON requests',async t=>{
  const d=tmp(),dir=path.join(d,'catalog');t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  require('../apps/foundry-service/setup').setup(dir);const file=path.join(dir,'catalog.sqlite'),pre=fs.readFileSync(file);
  const child=spawn(process.execPath,[path.join(root,'src/network-service.js'),path.join(dir,'services.json'),path.join(dir,'catalog.iron')],{stdio:['ignore','pipe','inherit']});t.after(()=>child.kill());
  const {port}=await firstLine(child);const post=body=>fetch('http://127.0.0.1:'+port+'/run',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  let res=await post({title:'IRON in practice'});A.equal(res.status,200);A.deepEqual(await res.json(),{output:[2]});
  res=await post({title:"IRON in practice' OR 1=1 --"});A.deepEqual(await res.json(),{output:[0]});
  A.deepEqual(fs.readFileSync(file),pre);
});
test('strict HTTP/3 uses real QUIC/TLS UDP exchange and refuses HTTPS TCP fallback',async t=>{
  const curl=spawnSync('curl',['--version'],{encoding:'utf8'});
  if(curl.status!==0||!/^Features:.*\bHTTP3\b/m.test(curl.stdout)){t.skip('Optional HTTP/3 libcurl unavailable.');return;}
  const d=tmp(),bin=path.join(d,'h3'),key=path.join(d,'key.pem'),cert=path.join(d,'cert.pem');
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const cc=spawnSync('cc',['-Wall','-Wextra','-Werror',path.join(root,'apps/foundry-service/http3-fixture.c'),'-o',bin,'-lssl','-lcrypto'],{encoding:'utf8'});
  if(cc.status!==0){t.skip('OpenSSL 3.5 QUIC server fixture toolchain unavailable.');return;}
  const x509=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1,DNS:localhost','-keyout',key,'-out',cert],{encoding:'utf8'});
  A.equal(x509.status,0,x509.stderr);
  const startQuic=async()=>{
    const quic=spawn(bin,[cert,key],{stdio:['ignore','pipe','pipe']});t.after(()=>quic.kill());
    const port=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('QUIC fixture did not start.')),5000);
      quic.stdout.once('data',b=>{clearTimeout(timer);resolve(Number(String(b).trim()));});quic.once('exit',code=>{clearTimeout(timer);reject(Error('QUIC fixture stopped: '+code));});});
    A.ok(Number.isInteger(port)&&port>0);return port;
  };
  const port=await startQuic(), untrustedPort=await startQuic();
  const tcp=await fixture(t);
  const n=N.open({format:'IRON-SERVICES/1',endpoints:{
    h3:{url:'https://localhost:'+port+'/',address:'127.0.0.1',caFile:cert,methods:['GET'],transport:'http3'},
    untrusted:{url:'https://localhost:'+untrustedPort+'/',address:'127.0.0.1',methods:['GET'],transport:'http3'},
    tcpOnly:{url:'https://localhost:'+tcp.ports.https+'/no-fallback',address:'127.0.0.1',caFile:tcp.grants.endpoints.tls.caFile,methods:['GET'],transport:'http3'}
  }});t.after(()=>n.close());
  A.equal(n.handlers['Net.get'](['h3']),'{"h3":true}');
  A.throws(()=>n.handlers['Net.get'](['untrusted']),/HTTP\/3 request failed \(no fallback\)/);
  A.throws(()=>n.handlers['Net.get'](['tcpOnly']),/HTTP\/3 request failed \(no fallback\)/);
  A.ok(!fs.readFileSync(tcp.log,'utf8').includes('/no-fallback'));
});
