'use strict';
// The developer grants named endpoints and prepared SQL in a separate host profile.
// Guest code never controls destinations, TLS trust, database files or SQL text.
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),{spawnSync}=require('node:child_process');
const J=require('./network-json');
const {openDatabase,validateDatabase,params}=require('./network-sql');
const GRANT_NAME=/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;
function object(o){return o&&typeof o==='object'&&!Array.isArray(o);}
function endpoint(name,s,base){
  if(!GRANT_NAME.test(name)||!object(s)||typeof s.url!=='string'||s.url.length>1024||!Array.isArray(s.methods)||s.methods.length===0||s.methods.some(m=>!['GET','POST','WS'].includes(m))||new Set(s.methods).size!==s.methods.length||Object.keys(s).some(k=>!['url','methods','address','caFile','transport'].includes(k)))throw Error('Invalid endpoint grant '+name+'.');
  const u=new URL(s.url);
  const isWS=['ws:','wss:'].includes(u.protocol),secure=['https:','wss:'].includes(u.protocol);
  if(!['http:','https:','ws:','wss:'].includes(u.protocol)||u.username||u.password||u.hash||!u.hostname||s.methods.some(m=>(m==='WS')!==isWS))throw Error('Unsupported endpoint URL/method.');
  const host=u.hostname.replace(/^\[|\]$/g,'');
  // The WebSocket built-in supports only fixed numeric addresses here: no implicit DNS.
  if(isWS&&!net.isIP(host))throw Error('WebSocket endpoints require a literal IP address.');
  const address=net.isIP(host)?host:s.address;
  if(!net.isIP(address)||s.address!==undefined&&s.address!==address||isWS&&s.address!==undefined&&s.address!==host)throw Error('Endpoint must use a literal IP or an explicitly pinned address.');
  const transport=s.transport===undefined?'default':s.transport;
  if(!['default','http3'].includes(transport)||transport==='http3'&&(u.protocol!=='https:'||s.methods.length!==1||s.methods[0]!=='GET'||net.isIP(address)!==4))throw Error('HTTP/3 profile requires HTTPS GET and a fixed IPv4 address.');
  let caFile;
  if(s.caFile!==undefined){if(!secure||typeof s.caFile!=='string')throw Error('Custom CA requires a TLS endpoint.');caFile=fs.realpathSync(path.resolve(base,s.caFile));const st=fs.statSync(caFile);if(!st.isFile()||st.size>128*1024)throw Error('Invalid CA file.');}
  return {url:u.href,address,methods:new Set(s.methods),caFile,transport};
}
function open(config,base=process.cwd()){
  if(!object(config)||config.format!=='IRON-SERVICES/1'||Object.keys(config).some(k=>!['format','endpoints','database'].includes(k))||config.endpoints!==undefined&&!object(config.endpoints))throw Error('Expected IRON-SERVICES/1 profile.');
  const endpoints=new Map();
  for(const [name,s] of Object.entries(config.endpoints||{}))endpoints.set(name,endpoint(name,s,base));
  if(endpoints.size>128)throw Error('Too many endpoint grants.');
  const dbConfig=config.database===undefined?null:validateDatabase(config.database,base);
  if(dbConfig)openDatabase(dbConfig,{validateOnly:true}); // read-only prepare, never execute
  let db=null,closed=false,networkCalls=0;
  function sql(kind,args){
    if(closed)throw Error('Services closed.');
    const spec=dbConfig?.statements[args[0]];
    if(!spec||spec.kind!==kind)throw Error('SQL statement not granted for this operation.');
    params(args[1]); // Invalid requests never open the writable connection.
    if(!db){validateDatabase(dbConfig,base);db=openDatabase(dbConfig);}
    return db.handlers[kind==='read'?'SQLite.query':'SQLite.exec'](args);
  }
  const remote=(method,args)=>{
    if(closed)throw Error('Services closed.');
    const [name,body]=args, spec=endpoints.get(name);
    if(!spec||!spec.methods.has(method))throw Error('Endpoint or method not granted.');
    if(method==='POST')J.parse(body);
    if(method==='WS')J.checkText(body,'WebSocket request');
    if(++networkCalls>128)throw Error('Service instance network request budget exceeded (128).');
    const env={};
    // Do not inherit proxy toggles, preload hooks, CA overrides or Node options.
    for(const key of ['PATH','SystemRoot','WINDIR','TMPDIR','TEMP','TMP'])if(process.env[key]!==undefined)env[key]=process.env[key];
    if(method==='WS'&&spec.caFile)env.NODE_EXTRA_CA_CERTS=spec.caFile;
    if(spec.transport==='http3'){
      return require('./network-http3').get(spec,env);
    }
    const child=spawnSync(process.execPath,['--max-old-space-size=64',path.join(__dirname,'network-client-worker.js')],
      {input:JSON.stringify({spec:{url:spec.url,address:spec.address,caFile:spec.caFile},method,body}),encoding:'utf8',timeout:6000,maxBuffer:128*1024,windowsHide:true,env});
    if(child.error)throw Error('Network transport failed: '+child.error.message);
    if(child.status!==0)throw Error('Network transport stopped without a result.');
    const result=JSON.parse(child.stdout);
    if(result.error)throw Error(result.error);
    return J.checkText(result.value,'Network reply');
  };
  return {handlers:{...J.jsonHandlers(),'Net.get':a=>remote('GET',a),'Net.post':a=>remote('POST',a),'Net.websocket':a=>remote('WS',a),...(dbConfig?{'SQLite.query':a=>sql('read',a),'SQLite.exec':a=>sql('write',a)}:{})},
    close(){if(!closed){closed=true;db?.close();}}};
}
function openProfile(filename){
  const resolved=fs.realpathSync(filename),st=fs.statSync(resolved);
  if(!st.isFile()||st.size>J.MAX_TEXT)throw Error('Service profile must be a small existing file.');
  return open(J.parse(fs.readFileSync(resolved,'utf8')),path.dirname(resolved));
}
module.exports={open,openProfile,jsonHandlers:J.jsonHandlers};
