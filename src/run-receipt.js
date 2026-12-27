'use strict';
// Signed receipts for the existing exact-witness scalar WASM proof profile.
// The trusted local signer rechecks the proof and really runs the job once.
// A verifier authenticates that signer's assertion, not independent execution
// by an untrusted machine. No hardware attestation, SNARK, or side-effect claim
// about the host. Offline receipt verification never invokes the guest.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const P=require('./proof-binary');
const FORMAT='IRON-RUN-RECEIPT/1',PROFILE='standalone-scalar-wasm-i32';
const ASSERTION='trusted-signer-rechecked-proof-and-executed-bounded-input-once';
const SIGN_DOMAIN='IRON/RUN-RECEIPT/SIGN/1\u0000';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const HEX=/^[0-9a-f]{64}$/;
const maxProof=2*1024*1024,maxBinary=512*1024,maxReceipt=16*1024;
function need(ok,msg){if(!ok)throw Error('Run receipt refused: '+msg+'.');}
function plain(o){return !!o&&typeof o==='object'&&(Object.getPrototypeOf(o)===Object.prototype||Object.getPrototypeOf(o)===null);}
function fields(o,names,label){
  need(plain(o)&&Object.keys(o).sort().join('\u0000')===names.slice().sort().join('\u0000'),
       'invalid '+label+' fields');
  // All signed fields are data, not user-supplied JavaScript accessors.
  const d=Object.getOwnPropertyDescriptors(o);
  need(names.every(k=>Object.hasOwn(d[k],'value')),'non-data '+label+' field');
}
function canonical(v){
  if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
  if(typeof v==='number'){need(Number.isSafeInteger(v)&&!Object.is(v,-0),'noncanonical integer');return JSON.stringify(v);}
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  need(plain(v),'noncanonical object');
  const keys=Object.keys(v).sort();
  return '{'+keys.map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
const signedBytes=p=>Buffer.from(SIGN_DOMAIN+canonical(p),'utf8');
function context(c){
  fields(c,['audience','jobId','challenge'],'context');
  const token=/^[A-Za-z0-9._:/-]{1,128}$/;
  need(typeof c.audience==='string'&&token.test(c.audience),'invalid verifier audience');
  need(typeof c.jobId==='string'&&token.test(c.jobId),'invalid job identifier');
  need(typeof c.challenge==='string'&&HEX.test(c.challenge),'expected verifier-issued 32-byte hex challenge');
  return {audience:c.audience,jobId:c.jobId,challenge:c.challenge};
}
function challenge(){return crypto.randomBytes(32).toString('hex');}
function i32(v,label){
  need(Number.isSafeInteger(v)&&!Object.is(v,-0)&&v>=-2147483647&&v<=2147483647,
    label+' is not a non-sentinel signed i32');return v;
}
function bytes(x,limit,label){
  need(Buffer.isBuffer(x)&&x.length>0&&x.length<=limit,'invalid '+label+' bytes');return Buffer.from(x);
}
function strictJSON(data,limit,label){
  const b=bytes(data,limit,label);
  let s,o;
  try{s=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b);o=JSON.parse(s);}
  catch{need(false,'malformed '+label+' JSON');}
  // Accept compact JSON or the exact normal JSON.stringify(...,null,2) layout,
  // with optional outer whitespace. Refuse ambiguous duplicate-key documents,
  // alternate numeric encodings, etc. The digest still commits to exact bytes.
  const content=s.trim();
  need(content===JSON.stringify(o)||content===JSON.stringify(o,null,2),'ambiguous or nonstandard '+label+' JSON encoding');
  need(plain(o),label+' must be an object');
  return {bytes:b,object:o};
}
function parseReceipt(raw){return strictJSON(raw,maxReceipt,'receipt').object;}
function privateKey(k){
  let out=k;
  if(typeof k==='string'||Buffer.isBuffer(k)){
    const pem=k.toString();
    need(/^-----BEGIN PRIVATE KEY-----\r?\n/.test(pem),'expected Ed25519 PKCS#8 private key');
    try{out=crypto.createPrivateKey(k);}catch{need(false,'invalid signer private key');}
  }
  need(out instanceof crypto.KeyObject&&out.type==='private'&&out.asymmetricKeyType==='ed25519',
    'expected Ed25519 private key');
  return out;
}
function publicKey(k){
  let out=k;
  if(typeof k==='string'||Buffer.isBuffer(k)){
    const pem=k.toString();
    // Intentionally reject private PEMs: verification must receive a trusted
    // public key explicitly, not recover a public key from an untrusted receipt.
    need(/^-----BEGIN PUBLIC KEY-----\r?\n/.test(pem),'expected explicit Ed25519 SPKI public key');
    try{out=crypto.createPublicKey(k);}catch{need(false,'invalid trusted public key');}
  }
  need(out instanceof crypto.KeyObject&&out.type==='public'&&out.asymmetricKeyType==='ed25519',
    'expected explicit Ed25519 public key');
  return out;
}
function keyId(pub){return sha(pub.export({type:'spki',format:'der'}));}
const DIGESTS=['artifactSha256','proofSha256','inputSha256','effectLogSha256','outputSha256'];
const taggedHash=(role,v)=>sha(Buffer.from('IRON/RUN/'+role+'/1\u0000'+canonical(v),'utf8'));
function expectedRun(binary,proofBytes,input,output,effectLog,ctx){
  const b=bytes(binary,maxBinary,'artifact'),p=bytes(proofBytes,maxProof,'proof');
  i32(input,'input');i32(output,'output');
  need(Array.isArray(effectLog)&&effectLog.length===0,'restricted profile requires an explicitly empty effect log');
  return {context:context(ctx),digests:{artifactSha256:sha(b),proofSha256:sha(p),
    inputSha256:taggedHash('INPUT-I32',input),effectLogSha256:taggedHash('EFFECT-LOG',[]),
    outputSha256:taggedHash('OUTPUT-I32',output)}};
}
function checkExpected(x){
  fields(x,['context','digests'],'expected receipt');
  const c=context(x.context);fields(x.digests,DIGESTS,'expected digest');
  for(const name of DIGESTS)need(typeof x.digests[name]==='string'&&HEX.test(x.digests[name]),'expected '+name+' missing or malformed');
  need(x.digests.effectLogSha256===taggedHash('EFFECT-LOG',[]),'expected effect log is not empty');
  return {context:c,digests:Object.fromEntries(DIGESTS.map(k=>[k,x.digests[k]]))};
}
function recheck(binary,proofBytes,input){
  const b=bytes(binary,maxBinary,'artifact'),p=strictJSON(proofBytes,maxProof,'proof');
  const verified=P.verify(b,p.object);
  const claims=verified.claims;
  need(verified.status==='verified'&&verified.profile===PROFILE&&claims?.excludesHostEffects===true&&
    claims.guestLinearMemoryAbsent===true&&claims.guestLoopAndCallAbsent===true&&
    Array.isArray(claims.wasmImports)&&claims.wasmImports.length===0&&
    Array.isArray(verified.permissionTree?.root?.capabilities)&&verified.permissionTree.root.capabilities.length===0&&
    Array.isArray(verified.permissionTree?.root?.dependencies)&&verified.permissionTree.root.dependencies.length===0,
    'proof is not the supported no-host-effect scalar WASM profile');
  i32(input,'input');
  need(Array.isArray(claims.inputRange)&&input>=claims.inputRange[0]&&input<=claims.inputRange[1],
    'input outside the verified domain');
  return {b,p,verified,claims};
}
function checkOutput(output,claims){
  i32(output,'output');
  need(Array.isArray(claims.outputRange)&&output>=claims.outputRange[0]&&output<=claims.outputRange[1],
    'output outside the verified range');
}
function run(binary,proofBytes,input,ctx,signer){
  // Context and key validity are explicit before evaluating any guest.
  const c=context(ctx),priv=privateKey(signer),pub=crypto.createPublicKey(priv);
  const {b,p,claims}=recheck(binary,proofBytes,input);
  const mod=new WebAssembly.Module(b);
  need(WebAssembly.Module.imports(mod).length===0&&
    JSON.stringify(WebAssembly.Module.exports(mod))===JSON.stringify([{name:claims.entry,kind:'function'}]),
    'unexpected guest imports or exports');
  // The exact witness permits one bounded loop-free arithmetic function only.
  // No other call, host import/handler, network, random, clock or Fs effect.
  const instance=new WebAssembly.Instance(mod,{}),output=instance.exports[claims.entry](input);
  checkOutput(output,claims);
  const effectLog=[];
  const expected=expectedRun(b,p.bytes,input,output,effectLog,c);
  const payload={format:FORMAT,profile:PROFILE,assertion:ASSERTION,algorithm:'Ed25519',
    signerKeySha256:keyId(pub),context:expected.context,digests:expected.digests};
  const signature=crypto.sign(null,signedBytes(payload),priv).toString('base64url');
  return {receipt:{payload,signature},output,effectLog};
}
function validateReceipt(r){
  fields(r,['payload','signature'],'receipt');
  const p=r.payload;
  fields(p,['format','profile','assertion','algorithm','signerKeySha256','context','digests'],'signed payload');
  need(p.format===FORMAT&&p.profile===PROFILE&&p.assertion===ASSERTION&&p.algorithm==='Ed25519','unsupported receipt version/profile');
  need(typeof p.signerKeySha256==='string'&&HEX.test(p.signerKeySha256),'malformed signer key fingerprint');
  const bound=checkExpected({context:p.context,digests:p.digests});
  need(typeof r.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(r.signature),'malformed Ed25519 signature');
  const signature=Buffer.from(r.signature,'base64url');
  need(signature.length===64&&signature.toString('base64url')===r.signature,'noncanonical Ed25519 signature');
  return {p,bound,signature};
}
function verify(receipt,trusted,expected){
  // Explicit expected values/hashes and pretrusted key are mandatory. Never
  // substitute a public key or expected job context supplied by the receipt.
  const pub=publicKey(trusted),e=checkExpected(expected),{p,bound,signature}=validateReceipt(receipt);
  need(p.signerKeySha256===keyId(pub),'signer key mismatch');
  need(crypto.verify(null,signedBytes(p),pub,signature),'invalid signature');
  need(canonical(bound.context)===canonical(e.context),'expected job context or challenge mismatch');
  for(const k of DIGESTS)need(bound.digests[k]===e.digests[k],'expected '+k+' mismatch');
  return {status:'signature-verified',format:FORMAT,profile:PROFILE,signerKeySha256:p.signerKeySha256,
    context:e.context,digests:e.digests,jobReexecuted:false,proofRechecked:false,
    replayProtection:'context-bound; exact same-context replay requires nonce consumption',
    trust:'Authenticates a trusted signer assertion only; not independent proof of untrusted execution or hardware attestation'};
}
function verifyArtifacts(receipt,trusted,data){
  fields(data,['binary','proofBytes','input','output','effectLog','context'],'expected run data');
  const e=expectedRun(data.binary,data.proofBytes,data.input,data.output,data.effectLog,data.context);
  const v=verify(receipt,trusted,e);
  // Optional fresh static proof verification offline. proof-binary.verify()
  // compiles/inspects module bytes but never instantiates or invokes the kernel.
  const {claims}=recheck(data.binary,data.proofBytes,data.input);
  checkOutput(data.output,claims);
  return {...v,proofRechecked:true};
}
function replayKey(ctx){
  // Challenges are single use within a verifier audience regardless of job,
  // signer identity or expected data. Don't namespace by job (would allow reuse).
  return taggedHash('CONSUMED-CHALLENGE',{audience:ctx.audience,challenge:ctx.challenge});
}
function verifyOnce(receipt,trusted,expected,used){
  need(used instanceof Set,'explicit nonce set required');
  const v=verify(receipt,trusted,expected),k=replayKey(v.context);
  need(!used.has(k),'challenge already consumed');
  used.add(k);
  return {...v,replayProtection:'challenge consumed in caller-provided in-memory nonce set'};
}
function verifyOnceFile(receipt,trusted,expected,directory){
  need(typeof directory==='string'&&fs.lstatSync(directory).isDirectory(),'existing trusted nonce ledger directory required');
  const dir=fs.realpathSync(directory),v=verify(receipt,trusted,expected),k=replayKey(v.context),marker=path.join(dir,k+'.consumed');
  // Atomic create-exclusive prevents concurrent reuse. If a subsequent write
  // fails, the marker still consumes the nonce (fail closed).
  let fd;
  try{fd=fs.openSync(marker,'wx',0o600);}
  catch(e){if(e.code==='EEXIST')need(false,'challenge already consumed');throw e;}
  try{
    fs.writeFileSync(fd,JSON.stringify({format:FORMAT,audience:v.context.audience,
      challenge:v.context.challenge,jobId:v.context.jobId,signerKeySha256:v.signerKeySha256})+'\n');
    fs.fsyncSync(fd);
  }finally{fs.closeSync(fd);}
  return {...v,replayProtection:'challenge consumed by exclusive-create marker in caller-provided nonce ledger'};
}
module.exports=Object.freeze({challenge,expectedRun,run,verify,verifyArtifacts,verifyOnce,verifyOnceFile,parseReceipt});
