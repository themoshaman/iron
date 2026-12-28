'use strict';
// Receiver-bound physical continuation protocol. Trusted key assertions, not
// TPM attestation. Underlying T.resume consumes a local nonce before execution.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const T=require('./teleport-frame'),V=require('./teleport-vm');
const MAX=65536,CHALLENGE='IRON-TELEPORT-DEVICE-CHALLENGE/1',DISPATCH='IRON-TELEPORT-DEVICE-DISPATCH/1',RECEIPT='IRON-TELEPORT-DEVICE-RECEIPT/1';
const FILES=['src/iron.js','src/checks.js','src/complexity.js','src/effect-pass.js','src/effect-sparse-pass.js','src/bootstrap-guest.js','src/type-pass.js','src/lexer-pass.js','src/parser-pass.js','src/refinement-pass.js','src/resolver-pass.js','src/ownership-pass.js','src/global-pass.js','src/bootstrap-normal-guest.js','std/parser-pass.iron','std/refinement-pass.iron','std/resolver.iron','std/ownership-pass.iron','std/global-pass.iron','evidence/temper/bootstrap-fixed-point/stage2.wasm','std/effects.iron','std/effects-sparse.iron','std/type-pass.iron','std/lexer-pass.iron','std/lexer-wasm.iron','src/teleport-vm.js','src/teleport-frame.js','src/teleport-device.js','src/network-http3.js','src/network-json.js'];
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const digest=v=>sha(T.canonical(v));
const same=(a,b)=>T.canonical(a)===T.canonical(b);
const need=(ok,m)=>{if(!ok)throw Error('Device continuation withheld: '+m);};
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const fields=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const token=v=>typeof v==='string'&&/^[A-Za-z0-9._-]{1,80}$/.test(v);
function key(v,kind){
  let k=v;
  if(!(v instanceof crypto.KeyObject)){
    need(typeof v==='string'||Buffer.isBuffer(v),'expected PEM key');
    need(v.toString().startsWith('-----BEGIN '+(kind==='private'?'PRIVATE':'PUBLIC')+' KEY-----'),'explicit '+kind+' PEM key required');
    k=kind==='private'?crypto.createPrivateKey(v):crypto.createPublicKey(v);
  }
  need(k.type===kind&&k.asymmetricKeyType==='ed25519','Ed25519 '+kind+' key required');return k;
}
const keyId=k=>sha(key(k,'public').export({type:'spki',format:'der'}));
const publicOf=k=>crypto.createPublicKey(key(k,'private'));
const signedBytes=(role,p)=>Buffer.from('IRON/TELEPORT-DEVICE/'+role+'/1\0'+T.canonical(p));
function sign(role,p,k){return {payload:p,signature:crypto.sign(null,signedBytes(role,p),key(k,'private')).toString('base64url')};}
function verifySigned(role,w,pub){
  need(fields(w,['payload','signature'])&&typeof w.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(w.signature),'invalid '+role+' envelope');
  const sig=Buffer.from(w.signature,'base64url');
  need(sig.length===64&&sig.toString('base64url')===w.signature&&crypto.verify(null,signedBytes(role,w.payload),key(pub,'public'),sig),'invalid '+role+' signature');
  return w.payload;
}
function runtimeIdentity(){
  const root=path.resolve(__dirname,'..'),files=FILES.map(name=>({name,sha256:sha(fs.readFileSync(path.join(root,name)))}));
  return {files,sha256:digest(files)};
}
function device(label){
  need(token(label),'invalid device label');
  return {label,platform:process.platform,arch:process.arch,hostname:os.hostname(),node:process.version,runtimeSha256:runtimeIdentity().sha256};
}
function validDevice(d){
  return fields(d,['label','platform','arch','hostname','node','runtimeSha256'])&&token(d.label)&&token(d.platform)&&token(d.arch)&&token(d.hostname)&&typeof d.node==='string'&&/^v[0-9]+\.[0-9]+\.[0-9]+$/.test(d.node)&&hex(d.runtimeSha256);
}
function challenge(source,job,senderPublic,receiverPrivate){
  need(fields(job,['entry','args','audience']),'expected entry/args/audience');
  const r=T.request(source,job.entry,job.args,job.audience);
  return sign('CHALLENGE',{format:CHALLENGE,request:r,senderKeySha256:keyId(senderPublic),receiverKeySha256:keyId(publicOf(receiverPrivate)),receiver:device(job.audience)},receiverPrivate);
}
function checkChallenge(source,challenge,receiverPublic,senderPublic){
  const c=verifySigned('CHALLENGE',challenge,receiverPublic),r=c.request;
  need(fields(c,['format','request','senderKeySha256','receiverKeySha256','receiver'])&&c.format===CHALLENGE&&validDevice(c.receiver)&&c.receiver.label===r?.audience,'invalid challenge job or device');
  need(c.receiverKeySha256===keyId(receiverPublic)&&c.senderKeySha256===keyId(senderPublic)&&c.receiver.runtimeSha256===runtimeIdentity().sha256,'wrong sender/receiver key or runtime pin');
  need(same(r,T.request(source,r.entry,r.args,r.audience,r.nonce)),'wrong source, inputs or version');
  return c;
}
function dispatch(source,challenge,receiverPublic,senderPrivate,steps,label='DotCloud'){
  const senderPublic=publicOf(senderPrivate),c=checkChallenge(source,challenge,receiverPublic,senderPublic);
  const p=T.pause(source,c.request,senderPrivate,steps);
  return sign('DISPATCH',{format:DISPATCH,challengeSha256:digest(challenge),receiverKeySha256:c.receiverKeySha256,senderKeySha256:c.senderKeySha256,
    sender:device(label),frame:p.text,frameSha256:p.receipt.frameSha256,prefix:p.receipt.executed,next:p.receipt.next},senderPrivate);
}
function checkDispatch(source,challenge,dispatch,receiverPublic,senderPublic){
  const c=checkChallenge(source,challenge,receiverPublic,senderPublic),d=verifySigned('DISPATCH',dispatch,senderPublic);
  need(fields(d,['format','challengeSha256','receiverKeySha256','senderKeySha256','sender','frame','frameSha256','prefix','next'])&&d.format===DISPATCH&&validDevice(d.sender)&&d.sender.runtimeSha256===c.receiver.runtimeSha256,'invalid dispatch or source runtime');
  need(d.challengeSha256===digest(challenge)&&d.receiverKeySha256===c.receiverKeySha256&&d.senderKeySha256===c.senderKeySha256,'dispatch challenge or recipient mismatch');
  const f=T.verify(source,c.request,senderPublic,d.frame);
  const top=f.p.state.frames.at(-1),next={fn:top.fn,pc:top.pc,op:f.program.functions[top.fn].code[top.pc][0]};
  need(f.frameSha256===d.frameSha256&&f.p.prefix.executed===d.prefix&&same(next,d.next),'dispatch frame hash or PC mismatch');
  return {c,d,f};
}
function accept(source,challenge,dispatch,senderPublic,receiverPrivate,ledger){
  const receiverPublic=publicOf(receiverPrivate),{c,d}=checkDispatch(source,challenge,dispatch,receiverPublic,senderPublic);
  need(same(c.receiver,device(c.receiver.label)),'receiver execution environment changed from challenge');
  const run=T.resume(source,c.request,senderPublic,d.frame,ledger);
  const claimFile=path.join(ledger,c.request.nonce+'.claim'),claimBytes=fs.readFileSync(claimFile),claimText=new TextDecoder('utf-8',{fatal:true}).decode(claimBytes);
  need(claimText.endsWith('\n'),'claim marker not canonical');
  const claim=T.readCanonical(claimText.slice(0,-1));
  const expectedClaim={format:'IRON-TELEPORT-CLAIM/1',nonce:c.request.nonce,audience:c.request.audience,requestSha256:digest(c.request),frameSha256:d.frameSha256,receiverPid:run.receiverPid};
  need(same(claim,expectedClaim),'actual durable claim differs from execution');
  return sign('RECEIPT',{format:RECEIPT,challengeSha256:digest(challenge),dispatchSha256:digest(dispatch),receiverKeySha256:c.receiverKeySha256,
    receiver:device(c.receiver.label),claim,claimSha256:sha(claimBytes),execution:run},receiverPrivate);
}
// No guest execution here: verify trusted receiver assertions and all job/prefix
// bindings; compare with separately obtained expected result/count.
function verifyReceipt(source,challenge,dispatch,senderPublic,receiverPublic,receipt,expected){
  const {c,d,f}=checkDispatch(source,challenge,dispatch,receiverPublic,senderPublic),r=verifySigned('RECEIPT',receipt,receiverPublic),e=r.execution;
  need(fields(r,['format','challengeSha256','dispatchSha256','receiverKeySha256','receiver','claim','claimSha256','execution'])&&r.format===RECEIPT,'invalid receipt fields');
  need(r.challengeSha256===digest(challenge)&&r.dispatchSha256===digest(dispatch)&&r.receiverKeySha256===c.receiverKeySha256&&same(r.receiver,c.receiver),'receipt receiver/challenge mismatch');
  need(fields(e,['status','producerPid','receiverPid','sourceSha256','codeSha256','frameSha256','frameBytes','signerSha256','nonceConsumed','startedAt','last','prefixSteps','executedAfterResume','totalSteps','prefixInstructionHash','suffixInstructionHash','replayedPrefix','liveEffects','output'])&&e.status==='complete','invalid execution receipt');
  const expectedClaim={format:'IRON-TELEPORT-CLAIM/1',nonce:c.request.nonce,audience:c.request.audience,requestSha256:digest(c.request),frameSha256:d.frameSha256,receiverPid:e.receiverPid};
  need(same(r.claim,expectedClaim)&&r.claimSha256===sha(T.canonical(expectedClaim)+'\n'),'receipt nonce claim mismatch');
  const last=e.last;
  need(last&&Object.hasOwn(f.program.functions,last.fn)&&Number.isSafeInteger(last.pc)&&f.program.functions[last.fn].code[last.pc]?.[0]==='return'&&last.op==='return','invalid return PC');
  need(e.producerPid===f.p.producerPid&&Number.isSafeInteger(e.receiverPid)&&e.receiverPid>0&&e.sourceSha256===c.request.sourceSha256&&e.codeSha256===c.request.codeSha256&&e.frameSha256===d.frameSha256&&e.frameBytes===f.frameBytes&&e.signerSha256===c.senderKeySha256&&e.nonceConsumed===true&&same(e.startedAt,d.next)&&e.prefixSteps===d.prefix&&e.prefixInstructionHash===f.p.prefix.instructionHash&&hex(e.suffixInstructionHash)&&Number.isSafeInteger(e.executedAfterResume)&&e.executedAfterResume>0&&e.prefixSteps+e.executedAfterResume===e.totalSteps&&e.totalSteps<=V.MAX_STEPS&&e.replayedPrefix===false&&e.liveEffects===0,'execution continuation mismatch');
  need(fields(expected,['output','totalSteps','receiverPlatform','receiverArch','receiverHostname','senderPlatform','senderLabel'])&&same(expected.output,e.output)&&expected.totalSteps===e.totalSteps&&expected.receiverPlatform===r.receiver.platform&&expected.receiverArch===r.receiver.arch&&expected.receiverHostname===r.receiver.hostname&&expected.senderPlatform===d.sender.platform&&expected.senderLabel===d.sender.label,'independent expectation mismatch');
  return {status:'verified-signed-device-continuation',challengeSha256:r.challengeSha256,dispatchSha256:r.dispatchSha256,receiptSha256:digest(receipt),receiverKeySha256:r.receiverKeySha256,
    receiver:r.receiver,sender:d.sender,frameSha256:e.frameSha256,claimSha256:r.claimSha256,prefixSteps:e.prefixSteps,executedAfterResume:e.executedAfterResume,totalSteps:e.totalSteps,
    resumedAt:e.startedAt,output:e.output,jobReexecuted:false,hardwareAttestation:false};
}
function read(p,max=MAX){const st=fs.statSync(p);need(st.isFile()&&st.size>0&&st.size<=max,'invalid file '+p);return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(p));}
const json=p=>T.readCanonical(read(p).replace(/\n$/,''),MAX);
const write=(p,v)=>fs.writeFileSync(p,T.canonical(v),{flag:'wx',mode:0o600});
function cli(args){
  const [op,...a]=args;
  if(op==='keygen'&&a.length===2){
    need(!a.some(x=>fs.existsSync(x))&&a[0]!==a[1],'new key paths required');
    const k=crypto.generateKeyPairSync('ed25519');
    fs.writeFileSync(a[0],k.privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600});
    fs.writeFileSync(a[1],k.publicKey.export({type:'spki',format:'pem'}),{flag:'wx',mode:0o644});return {status:'created',keySha256:keyId(k.publicKey)};
  }
  if(op==='identity'&&a.length===1)return {device:device(a[0]),runtime:runtimeIdentity()};
  if(op==='challenge'&&a.length===5){const r=challenge(read(a[0]),json(a[1]),read(a[2]),read(a[3]));write(a[4],r);return {status:'issued-challenge',challengeSha256:digest(r),receiver:r.payload.receiver};}
  if(op==='dispatch'&&a.length===6){const r=dispatch(read(a[0]),json(a[1]),read(a[2]),read(a[3]),Number(a[4]));write(a[5],r);return {status:'issued-dispatch',dispatchSha256:digest(r),frameSha256:r.payload.frameSha256,prefix:r.payload.prefix,next:r.payload.next};}
  if(op==='accept'&&a.length===7){const r=accept(read(a[0]),json(a[1]),json(a[2]),read(a[3]),read(a[4]),a[5]);write(a[6],r);return {status:'signed-continuation-receipt',receiptSha256:digest(r),execution:r.payload.execution,receiver:r.payload.receiver};}
  if(op==='verify'&&a.length===7)return verifyReceipt(read(a[0]),json(a[1]),json(a[2]),read(a[3]),read(a[4]),json(a[5]),json(a[6]));
  throw Error('teleport-device keygen PRIV PUB | identity LABEL | challenge SOURCE JOB SENDER_PUB RECEIVER_PRIV OUTPUT | dispatch SOURCE CHALLENGE RECEIVER_PUB SENDER_PRIV STEPS OUTPUT | accept SOURCE CHALLENGE DISPATCH SENDER_PUB RECEIVER_PRIV LEDGER OUTPUT | verify SOURCE CHALLENGE DISPATCH SENDER_PUB RECEIVER_PUB RECEIPT EXPECTED');
}
if(require.main===module){try{console.log(JSON.stringify(cli(process.argv.slice(2)),null,2));}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={runtimeIdentity,device,challenge,dispatch,accept,verifyReceipt,cli,keyId};
