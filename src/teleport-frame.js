'use strict';
// Authenticated continuation envelope. A trusted producer signs actual VM
// state and a receiver-issued job. A signature is not remote attestation.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const VM=require('./teleport-vm'),H3=require('./network-http3');
const FRAME='IRON-TELEPORT/1',REQUEST='IRON-TELEPORT-REQUEST/1',MAX_FRAME=16384;
const fail=m=>{throw Error('Teleport withheld: '+m);};
const need=(v,m)=>{if(!v)fail(m);};
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
function canonical(v,depth=0){
  need(depth<96,'canonical structure too deep');
  if(v===null||typeof v==='boolean'||typeof v==='string')return JSON.stringify(v);
  if(typeof v==='number'){need(Number.isSafeInteger(v)&&!Object.is(v,-0),'canonical exact integers only');return String(v);}
  if(Array.isArray(v))return '['+v.map(x=>canonical(x,depth+1)).join(',')+']';
  need(v&&typeof v==='object'&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null),'canonical plain objects only');
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k],depth+1)).join(',')+'}';
}
function readCanonical(text,max=MAX_FRAME){
  need(typeof text==='string'&&Buffer.byteLength(text,'utf8')<=max,'canonical byte limit');
  let parsed;
  try{parsed=JSON.parse(text);}catch{fail('invalid JSON');}
  need(canonical(parsed)===text,'noncanonical or ambiguous JSON');return parsed;
}
const keys=(v,expected)=>v&&typeof v==='object'&&!Array.isArray(v)&&JSON.stringify(Object.keys(v).sort())===JSON.stringify(expected.slice().sort());
function key(input,type){
  let k;
  if(input instanceof crypto.KeyObject)k=input;
  else{
    need(typeof input==='string'||Buffer.isBuffer(input),'expected PEM key');
    const label=type==='private'?'PRIVATE KEY':'PUBLIC KEY';
    need(Buffer.from(input).toString('utf8').startsWith('-----BEGIN '+label+'-----'),'expected '+type+' PEM');
    k=type==='private'?crypto.createPrivateKey(input):crypto.createPublicKey(input);
  }
  need(k.type===type&&k.asymmetricKeyType==='ed25519','Ed25519 '+type+' key required');return k;
}
const signerHash=pub=>hash(pub.export({type:'spki',format:'der'}));
const challenge=()=>crypto.randomBytes(32).toString('hex');
function request(source,entry,args,audience,nonce=challenge()){
  const p=VM.compile(source);
  need(typeof audience==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(audience)&&hex(nonce),'invalid audience or nonce');
  return {format:REQUEST,profile:p.profile,languageVersion:p.languageVersion,sourceSha256:p.sourceSha256,codeSha256:p.codeSha256,
    entry,args:VM.argumentsFor(p,entry,args),audience,nonce};
}
function validateRequest(source,r){
  need(keys(r,['format','profile','languageVersion','sourceSha256','codeSha256','entry','args','audience','nonce'])&&r.format===REQUEST,'bad job request');
  const program=VM.compile(source),expected=request(source,r.entry,r.args,r.audience,r.nonce);
  need(canonical(r)===canonical(expected),'request source, bytecode, or version mismatch');
  return program;
}
const signatureInput=p=>Buffer.from('IRON-TELEPORT/1\0'+canonical(p),'utf8');
function pause(source,r,privateKey,steps){
  const program=validateRequest(source,r),priv=key(privateKey,'private'),pub=crypto.createPublicKey(priv);
  const run=VM.run(program,VM.initialize(program,r.entry,r.args),steps);
  need(run.status==='paused'&&run.executed===steps,'requested checkpoint is not mid-execution');
  VM.validate(program,run.state,r.entry,r.args);
  const payload={format:FRAME,request:r,signerSha256:signerHash(pub),producerPid:process.pid,state:run.state,
    prefix:{executed:run.executed,last:run.last,instructionHash:run.instructionHash}};
  const sig=crypto.sign(null,signatureInput(payload),priv).toString('base64url');
  const text=canonical({payload,signature:sig});
  need(Buffer.byteLength(text,'utf8')<=MAX_FRAME,'signed checkpoint exceeds 16 KiB');
  return {text,receipt:{status:'paused',producerPid:process.pid,frameSha256:hash(Buffer.from(text)),frameBytes:Buffer.byteLength(text),executed:run.executed,
    frames:run.state.frames.length,next:nextInstruction(program,run.state),last:run.last,instructionHash:run.instructionHash,signerSha256:payload.signerSha256}};
}
function nextInstruction(program,state){
  const f=state.frames.at(-1);return {fn:f.fn,pc:f.pc,op:program.functions[f.fn].code[f.pc][0]};
}
function verify(source,r,publicKey,text){
  const program=validateRequest(source,r),pub=key(publicKey,'public'),frame=readCanonical(text);
  need(keys(frame,['payload','signature'])&&typeof frame.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(frame.signature),'bad frame envelope');
  const p=frame.payload;
  need(keys(p,['format','request','signerSha256','producerPid','state','prefix'])&&p.format===FRAME,'bad signed payload');
  need(p.signerSha256===signerHash(pub),'untrusted signer');
  const sig=Buffer.from(frame.signature,'base64url');
  need(sig.length===64&&sig.toString('base64url')===frame.signature&&crypto.verify(null,signatureInput(p),pub,sig),'invalid signature');
  need(canonical(p.request)===canonical(r),'request nonce, audience, entry, inputs or version mismatch');
  need(Number.isSafeInteger(p.producerPid)&&p.producerPid>0,'invalid producer process evidence');
  VM.validate(program,p.state,r.entry,r.args);
  need(keys(p.prefix,['executed','last','instructionHash'])&&p.prefix.executed===p.state.steps&&p.prefix.executed>0&&hex(p.prefix.instructionHash),'invalid signed prefix evidence');
  const last=p.prefix.last;
  need(keys(last,['fn','pc','op'])&&Object.hasOwn(program.functions,last.fn)&&Number.isSafeInteger(last.pc)&&program.functions[last.fn].code[last.pc]?.[0]===last.op,'invalid last instruction');
  return {program,p,frameSha256:hash(Buffer.from(text,'utf8')),frameBytes:Buffer.byteLength(text,'utf8')};
}
function claim(ledger,r,frameSha256){
  need(typeof ledger==='string'&&ledger.length>0&&fs.statSync(ledger).isDirectory(),'dedicated existing nonce ledger directory required');
  const directory=fs.realpathSync(ledger),file=path.join(directory,r.nonce+'.claim');
  let fd;
  try{fd=fs.openSync(file,'wx',0o600);}catch(e){if(e.code==='EEXIST')fail('nonce already consumed');throw e;}
  // Claim BEFORE executing any suffix. Failure does not delete the claim.
  try{
    fs.writeFileSync(fd,canonical({format:'IRON-TELEPORT-CLAIM/1',nonce:r.nonce,audience:r.audience,requestSha256:hash(canonical(r)),frameSha256,receiverPid:process.pid})+'\n');
    fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
  // Linux directory fsync makes the create durable under the local-storage
  // model. No distributed lease or replay protection across separate ledgers.
  if(process.platform==='linux'){
    const dirfd=fs.openSync(directory,'r');try{fs.fsyncSync(dirfd);}finally{fs.closeSync(dirfd);}
  }
}
function resume(source,r,publicKey,text,ledger){
  const v=verify(source,r,publicKey,text),next=nextInstruction(v.program,v.p.state);
  claim(ledger,r,v.frameSha256);
  const run=VM.run(v.program,v.p.state);
  need(run.status==='complete'&&canonical(run.first)===canonical(next),'suffix did not start at exact saved PC or finish');
  return {status:'complete',producerPid:v.p.producerPid,receiverPid:process.pid,sourceSha256:r.sourceSha256,codeSha256:r.codeSha256,
    frameSha256:v.frameSha256,frameBytes:v.frameBytes,signerSha256:v.p.signerSha256,nonceConsumed:true,startedAt:run.first,
    last:run.last,prefixSteps:v.p.prefix.executed,executedAfterResume:run.executed,totalSteps:run.totalSteps,
    prefixInstructionHash:v.p.prefix.instructionHash,suffixInstructionHash:run.instructionHash,replayedPrefix:false,liveEffects:0,output:run.output};
}
function fetchFrame(url,caFile){
  const u=new URL(url);
  need(u.protocol==='https:'&&u.hostname==='localhost'&&u.port&&u.pathname==='/'&&!u.search&&!u.hash&&!u.username&&!u.password,'transport requires dedicated HTTPS localhost port and / route');
  need(typeof caFile==='string'&&fs.statSync(caFile).isFile(),'explicit TLS trust file required');
  // Strict HTTP/3 client validates protocol 3, peer address, no redirects or TCP
  // fallback; fetch exact bytes from dedicated one-response QUIC endpoint.
  const env={PATH:process.env.PATH,SystemRoot:process.env.SystemRoot};
  for(const k of Object.keys(env))if(env[k]===undefined)delete env[k];
  return H3.get({url:u.href,address:'127.0.0.1',caFile:path.resolve(caFile)},env);
}
const transport=()=>({protocol:'HTTP/3',tlsVerified:true,pinnedAddress:'127.0.0.1',tcpFallback:false});
function receive(source,r,publicKey,url,caFile,ledger){
  const text=fetchFrame(url,caFile);return {...resume(source,r,publicKey,text,ledger),transport:transport()};
}
function prepareWasm(source,r,publicKey,text,ledger){
  const v=verify(source,r,publicKey,text),m=require('./teleport-wasm').build(v.program,v.p.state);
  claim(ledger,r,v.frameSha256);
  return {bytes:m.bytes,program:v.program,receipt:{status:'wasm-continuation-prepared',frameSha256:v.frameSha256,
    startedAt:m.startedAt,prefixSteps:m.prefixSteps,expectedSuffixSteps:m.expectedSuffixSteps,nonceConsumed:true,moduleSha256:hash(m.bytes)}};
}
function receiveWasm(source,r,publicKey,url,caFile,ledger){
  const text=fetchFrame(url,caFile),prepared=prepareWasm(source,r,publicKey,text,ledger);
  return {...prepared,text,receipt:{...prepared.receipt,transport:transport()}};
}
module.exports={canonical,readCanonical,request,pause,verify,resume,receive,prepareWasm,receiveWasm,challenge,MAX_FRAME};
