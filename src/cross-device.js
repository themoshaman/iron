'use strict';
// Cross-machine native Windows execution tickets and receipts. Authority runs
// the current exact-byte portable proof verifier on the cloud; Windows trusts
// that explicit authority key, validates the signed job and launches a pinned
// local AppContainer script itself. No API signs arbitrary supplied evidence.
// Neither signature is hardware attestation or a proof of native-code safety.
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const TICKET='IRON-NATIVE-JOB-TICKET/1',RECEIPT='IRON-NATIVE-JOB-RECEIPT/1';
const LAUNCH='IRON-WINDOWS-LAUNCH/1',PROFILE='windows-fixed-input-external-appcontainer-no-caps';
const SHA=/^[0-9a-f]{64}$/,MAX=4*1024*1024,MANIFEST_SIZE=262144,MAX_EVIDENCE=65536,MAX_RECORD=2*MAX_EVIDENCE;
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function refuse(msg){throw Error('Cross-device refused: '+msg+'.');}
function need(ok,msg){if(!ok)refuse(msg);}
const plain=x=>!!x&&typeof x==='object'&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);
function fields(o,names,label){
  need(plain(o)&&Object.keys(o).length===names.length&&names.every(k=>Object.hasOwn(o,k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(o,k),'value')),'invalid '+label+' fields');
}
function canonical(v){
  if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
  if(typeof v==='number'){need(Number.isSafeInteger(v)&&!Object.is(v,-0),'noncanonical integer');return JSON.stringify(v);}
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  need(plain(v),'noncanonical JSON object');
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
const digest=v=>sha(Buffer.from(canonical(v),'utf8'));
const same=(a,b)=>canonical(a)===canonical(b);
function bytes(v,max,label){need(Buffer.isBuffer(v)&&v.length>0&&v.length<=max,'invalid '+label+' bytes');return Buffer.from(v);}
function json(raw,max,label){
  const b=bytes(raw,max,label);let s,o;
  try{s=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(b);o=JSON.parse(s);}
  catch{refuse('malformed '+label+' JSON');}
  // Official files use compact or two-space JSON.stringify, Python launcher
  // uses compact separators. This also rejects duplicate keys and ambiguous
  // alternative numeric representations, instead of signing parser accidents.
  need(s.trim()===JSON.stringify(o)||s.trim()===JSON.stringify(o,null,2),'ambiguous or nonstandard '+label+' JSON');
  need(plain(o),label+' JSON object required');return o;
}
function read(file,max=MAX){
  const st=fs.statSync(file);
  need(st.isFile()&&st.size>0&&st.size<=max,'file outside size limit');
  return bytes(fs.readFileSync(file),max,'file');
}
const readJSON=(file,max=MAX_RECORD)=>json(read(file,max),max,'record');
function key(k,privateType=false){
  let out=k;
  if(typeof k==='string'||Buffer.isBuffer(k)){
    const pem=k.toString();
    need(privateType?/^-----BEGIN PRIVATE KEY-----\r?\n/.test(pem):/^-----BEGIN PUBLIC KEY-----\r?\n/.test(pem),
      privateType?'explicit PKCS#8 private key required':'explicit trusted SPKI public key required');
    try{out=privateType?crypto.createPrivateKey(k):crypto.createPublicKey(k);}catch{refuse('invalid Ed25519 key');}
  }
  need(out instanceof crypto.KeyObject&&out.type===(privateType?'private':'public')&&out.asymmetricKeyType==='ed25519','expected Ed25519 key');
  return out;
}
const keyId=k=>sha(key(k).export({type:'spki',format:'der'}));
const signedBytes=(role,payload)=>Buffer.from('IRON/CROSS-DEVICE/'+role+'/1\u0000'+canonical(payload),'utf8');
function sign(role,payload,priv){return crypto.sign(null,signedBytes(role,payload),key(priv,true)).toString('base64url');}
function signature(role,payload,sig,pub){
  need(typeof sig==='string'&&/^[A-Za-z0-9_-]{86}$/.test(sig),'malformed Ed25519 signature');
  const b=Buffer.from(sig,'base64url');
  need(b.length===64&&b.toString('base64url')===sig&&crypto.verify(null,signedBytes(role,payload),key(pub),b),'invalid '+role+' signature');
}
function context(c){
  fields(c,['audience','jobId','challenge'],'context');
  const token=/^[A-Za-z0-9._:/-]{1,128}$/;
  need(typeof c.audience==='string'&&token.test(c.audience)&&typeof c.jobId==='string'&&token.test(c.jobId)&&
    typeof c.challenge==='string'&&SHA.test(c.challenge),'expected audience, job identifier and 32-byte verifier challenge');
  return {audience:c.audience,jobId:c.jobId,challenge:c.challenge};
}
const challenge=()=>crypto.randomBytes(32).toString('hex');
function fixedInt(v){need(Number.isSafeInteger(v)&&!Object.is(v,-0)&&v>=-2147483647&&v<=2147483647,'invalid non-sentinel fixed input');return v;}
function uint32(v){need(Number.isSafeInteger(v)&&!Object.is(v,-0)&&v>=0&&v<=0xffffffff,'invalid expected DWORD exit');return v;}
function job(input,exit){return {target:'windows',nativeFormat:'PE32+',profile:PROFILE,fixedInput:fixedInt(input),expectedExit:uint32(exit)};}
// Standalone, minimal host-side parser. Cloud's full native-proof-portable
// verifier additionally regenerates the complete PE. Host does NOT pretend to
// replicate that compiler/toolchain; it authenticates the cloud authorization.
function embedded(binary){
  const b=bytes(binary,MAX,'PE artifact');
  need(b.length>=64&&b.subarray(0,2).toString('ascii')==='MZ','expected PE executable');
  const pe=b.readUInt32LE(0x3c);
  need(pe>=64&&pe+24<=b.length&&b.subarray(pe,pe+4).equals(Buffer.from([80,69,0,0])),'invalid PE header');
  const n=b.readUInt16LE(pe+6),opts=b.readUInt16LE(pe+20),opt=pe+24,table=opt+opts;
  need(b.readUInt16LE(pe+4)===0x8664&&n>0&&n<=96&&opts>=112&&
    table+40*n<=b.length&&(b.readUInt16LE(pe+22)&2)!==0&&b.readUInt16LE(opt)===0x20b,'expected x64 PE32+');
  const sections=[];
  for(let i=0;i<n;i++){
    const p=table+40*i,name=b.toString('ascii',p,p+8).replace(/\0.*$/,''),size=b.readUInt32LE(p+8),
      rawSize=b.readUInt32LE(p+16),offset=b.readUInt32LE(p+20),flags=b.readUInt32LE(p+36);
    need(offset+rawSize<=b.length,'section exceeds PE bytes');sections.push({name,size,rawSize,offset,flags});
  }
  const matches=sections.filter(x=>x.name==='.ironprf');
  need(matches.length===1,'exactly one embedded native proof section required');
  const m=matches[0];
  need(m.size===MANIFEST_SIZE&&m.rawSize===MANIFEST_SIZE&&(m.flags&0x40000000)!==0&&!(m.flags&0xa0000000),'invalid native proof data section');
  for(const s of sections)if(s!==m&&s.rawSize)need(m.offset+m.rawSize<=s.offset||s.offset+s.rawSize<=m.offset,'overlapping proof section');
  const data=b.subarray(m.offset,m.offset+MANIFEST_SIZE),nbytes=data.readUInt32LE(8);
  need(data.subarray(0,8).toString('ascii')==='IRONPRT1'&&nbytes>0&&nbytes<=MANIFEST_SIZE-12&&
    data.subarray(12+nbytes).every(x=>x===0),'malformed embedded proof data');
  return {manifest:json(data.subarray(12,12+nbytes),MANIFEST_SIZE,'embedded manifest'),sha256:sha(data)};
}
function sourceResult(manifest,input,exit){
  const source=manifest.sourceProof,claims=source?.claims,permissions=source?.permissionTree?.root;
  need(manifest.format==='IRON-NATIVE-PROOF/1'&&manifest.target==='windows'&&manifest.enforcement===false&&manifest.value===input&&
    typeof source?.source==='string'&&source.sourceSha256===sha(Buffer.from(source.source,'utf8'))&&
    source.profile==='standalone-scalar-wasm-i32'&&source.proof?.result==='unsat'&&
    claims?.excludesHostEffects===true&&claims.guestLinearMemoryAbsent===true&&claims.guestLoopAndCallAbsent===true&&
    claims.nativeSafetyCertified===false&&same(claims.wasmImports,[])&&same(permissions?.capabilities,[])&&same(permissions?.dependencies,[]),
    'unsupported or mismatched manifest/source permission profile');
  need(Array.isArray(claims.inputRange)&&claims.inputRange.length===2&&input>=claims.inputRange[0]&&input<=claims.inputRange[1],
    'fixed input outside verified source bounds');
  // Evaluate the exact locally verified arithmetic witness at the signed
  // constant input, using BigInt; never instantiate/reexecute native job.
  const rows=claims.intermediateRanges,nodes=new Map();let last;
  need(Array.isArray(rows)&&rows.length>0&&rows.length<=2048,'invalid scalar arithmetic witness');
  for(const [i,r] of rows.entries()){
    need(r.id==='n'+i&&Array.isArray(r.args)&&Array.isArray(r.range)&&r.range.length===2&&r.range.every(Number.isSafeInteger),'invalid scalar witness node');
    let value;
    if(r.op==='input'&&r.args.length===0)value=BigInt(input);
    else if(r.op==='const'&&r.args.length===1&&Number.isSafeInteger(r.args[0]))value=BigInt(r.args[0]);
    else if(['+','-','*'].includes(r.op)&&r.args.length===2&&nodes.has(r.args[0])&&nodes.has(r.args[1])){
      const a=nodes.get(r.args[0]),b=nodes.get(r.args[1]);value=r.op==='+'?a+b:r.op==='-'?a-b:a*b;
    }else refuse('unsupported scalar arithmetic witness');
    need(value>=BigInt(r.range[0])&&value<=BigInt(r.range[1])&&value>=-2147483647n&&value<=2147483647n,'scalar witness leaves certified i32 range');
    nodes.set(r.id,value);last=value;
  }
  need(Array.isArray(claims.outputRange)&&claims.outputRange.length===2&&
    last>=BigInt(claims.outputRange[0])&&last<=BigInt(claims.outputRange[1])&&(Number(last)>>>0)===exit,
    'expected exit does not match certified source arithmetic at fixed input');
  return source.sourceSha256;
}
function material(binary,manifestBytes,verificationBytes,launcherBytes,input,exit){
  const b=bytes(binary,MAX,'artifact'),m=bytes(manifestBytes,MANIFEST_SIZE,'external manifest'),
    v=bytes(verificationBytes,1024*1024,'cloud verification'),l=bytes(launcherBytes,256*1024,'trusted launcher');
  const e=embedded(b),external=json(m,MANIFEST_SIZE,'external manifest');
  need(same(e.manifest,external),'external manifest differs from embedded manifest');
  const sourceSha256=sourceResult(e.manifest,fixedInt(input),uint32(exit));
  const verification=json(v,1024*1024,'cloud native proof verification');
  need(verification.status==='verified'&&verification.format==='IRON-NATIVE-PROOF/1'&&verification.target==='windows'&&
    verification.nativeFormat==='PE32+'&&verification.enforcement===false&&verification.binarySha256===sha(b)&&
    verification.sourceSha256===sourceSha256&&verification.embeddedProofEngine==='Z3','mismatched cloud proof verification receipt');
  return {b,m,v,l,artifactBytes:b.length,sourceSha256,digests:{artifactSha256:sha(b),externalManifestSha256:sha(m),
    embeddedManifestSha256:e.sha256,verificationReceiptSha256:sha(v),launcherSha256:sha(l),
    sourcePermissionTreeSha256:digest(e.manifest.sourceProof.permissionTree)}};
}
const MD=['artifactSha256','externalManifestSha256','embeddedManifestSha256','verificationReceiptSha256','launcherSha256','sourcePermissionTreeSha256'];
function ticketShape(t){
  fields(t,['payload','signature'],'ticket');
  const p=t.payload;
  fields(p,['format','algorithm','authorityKeySha256','workerKeySha256','context','job','artifactBytes','sourceSha256','digests'],'ticket payload');
  need(p.format===TICKET&&p.algorithm==='Ed25519'&&typeof p.authorityKeySha256==='string'&&SHA.test(p.authorityKeySha256)&&
    typeof p.workerKeySha256==='string'&&SHA.test(p.workerKeySha256)&&typeof p.sourceSha256==='string'&&SHA.test(p.sourceSha256)&&
    Number.isSafeInteger(p.artifactBytes)&&p.artifactBytes>0&&p.artifactBytes<=MAX,'unsupported ticket or invalid key/material identity');
  context(p.context);
  fields(p.job,['target','nativeFormat','profile','fixedInput','expectedExit'],'ticket job');
  need(same(p.job,job(p.job.fixedInput,p.job.expectedExit)),'unsupported native job profile');
  fields(p.digests,MD,'ticket digest');
  for(const k of MD)need(typeof p.digests[k]==='string'&&SHA.test(p.digests[k]),'invalid '+k);
  return p;
}
function issue({binary,manifestBytes,launcherBytes,expectedSource,context:ctx,fixedInput,expectedExit,workerPublicKey,authorityPrivateKey}){
  const priv=key(authorityPrivateKey,true),pub=crypto.createPublicKey(priv),worker=key(workerPublicKey);
  need(typeof expectedSource==='string'&&Buffer.byteLength(expectedSource)>0&&Buffer.byteLength(expectedSource)<=65536,
    'cloud authority must receive independently expected source');
  const b=bytes(binary,MAX,'artifact'),c=context(ctx),j=job(fixedInput,expectedExit);
  const P=require('./native-proof-portable'); // lazy: Windows host/verifier require no compiler or solver
  const verified=P.verify(b,expectedSource);
  const verificationBytes=Buffer.from(JSON.stringify(verified,null,2)+'\n');
  const m=material(b,manifestBytes,verificationBytes,launcherBytes,j.fixedInput,j.expectedExit);
  const payload={format:TICKET,algorithm:'Ed25519',authorityKeySha256:keyId(pub),workerKeySha256:keyId(worker),
    context:c,job:j,artifactBytes:m.artifactBytes,sourceSha256:m.sourceSha256,digests:m.digests};
  return {ticket:{payload,signature:sign('TICKET',payload,priv)},verificationBytes};
}
function verifyTicket(ticket,authority,worker,expected){
  const t=ticketShape(ticket),a=key(authority),w=key(worker),c=context(expected.context),j=job(expected.fixedInput,expected.expectedExit);
  need(t.authorityKeySha256===keyId(a)&&t.workerKeySha256===keyId(w),'authority or worker key mismatch');
  signature('TICKET',t,ticket.signature,a);
  need(same(t.context,c)&&same(t.job,j),'expected challenge, fixed input or exit mismatch');
  const m=material(expected.binary,expected.manifestBytes,expected.verificationBytes,expected.launcherBytes,j.fixedInput,j.expectedExit);
  need(t.artifactBytes===m.artifactBytes&&t.sourceSha256===m.sourceSha256&&same(t.digests,m.digests),'ticket material digest mismatch');
  return {t,m};
}
const events=['profile-created','folder-acl-applied','child-created-suspended','token-verified','child-resumed','actual-exit-observed','profile-deleted','folder-removed'];
function launcherEvidence(raw,t){
  const e=json(raw,MAX_EVIDENCE,'launcher evidence');
  need(e.format===LAUNCH&&e.artifactSha256===t.digests.artifactSha256&&e.artifactBytes===t.artifactBytes&&
    e.isAppContainer===1&&e.capabilityCount===0&&e.profileSidMatches===true&&e.exit===t.job.expectedExit&&
    Number.isSafeInteger(e.pid)&&e.pid>0&&e.cleanup===true&&e.externalAppContainer===true&&e.enforcement===false&&e.profileCreated===true&&e.profileDeleted===true&&e.dedicatedFolderRemoved===true,'launcher lacks matching PE/actual exit/AppContainer/token/cleanup evidence');
  // All launcher event fields describe what the trusted launcher observed.
  // This is not a comprehensive guest syscall/effect/environment audit.
  need(Array.isArray(e.effectLog)&&e.effectLog.length<=64&&e.effectLog.every(x=>typeof x==='string'&&x.length>0&&x.length<=128),'invalid observed launcher effects');
  let i=0;
  for(const event of e.effectLog)if(event===events[i])i++;
  need(i===events.length,'incomplete ordered launcher lifecycle observations');
  const started=Date.parse(e.startedUtc),finished=Date.parse(e.finishedUtc);
  need(typeof e.startedUtc==='string'&&typeof e.finishedUtc==='string'&&!Number.isNaN(started)&&!Number.isNaN(finished)&&started<=finished,
    'invalid launcher timestamps');
  return e;
}
function ledger(dir,ctx){
  need(typeof dir==='string'&&path.isAbsolute(dir)&&fs.lstatSync(dir).isDirectory(),'explicit trusted existing absolute nonce ledger required');
  // Consume within verifier audience (regardless of job/key) via exclusive
  // create. Failures after creation still consume the challenge; no retry.
  const name=digest({audience:ctx.audience,challenge:ctx.challenge})+'.consumed';
  let fd;
  try{fd=fs.openSync(path.join(fs.realpathSync(dir),name),'wx',0o600);}
  catch(e){if(e.code==='EEXIST')refuse('challenge already consumed');throw e;}
  try{fs.writeFileSync(fd,JSON.stringify(ctx)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function execute(ticket,authority,workerPrivateKey,expected,{python,runRoot,nonceDirectory}){
  need(process.platform==='win32','native host issuer is Windows-only; no simulated execution receipts');
  const priv=key(workerPrivateKey,true),pub=crypto.createPublicKey(priv);
  const {t,m}=verifyTicket(ticket,authority,pub,expected);
  need(typeof python==='string'&&path.isAbsolute(python)&&fs.statSync(python).isFile()&&
    typeof runRoot==='string'&&path.isAbsolute(runRoot)&&fs.lstatSync(runRoot).isDirectory(),'explicit trusted absolute interpreter and existing staging directory required');
  ledger(nonceDirectory,t.context);
  const d=fs.mkdtempSync(path.join(fs.realpathSync(runRoot),'iron-cross-device-'));
  let raw,e;
  try{
    const executable=path.join(d,'kernel.exe'),launcher=path.join(d,'launcher.py');
    fs.writeFileSync(executable,m.b,{flag:'wx',mode:0o700});fs.writeFileSync(launcher,m.l,{flag:'wx',mode:0o600});
    need(sha(read(executable,MAX))===t.digests.artifactSha256&&sha(read(launcher,256*1024))===t.digests.launcherSha256,'staged artifact/launcher digest mismatch');
    // No user-supplied executable arguments or command template. Invoke pinned
    // launcher bytes, exact PE path/hash, and fixed expected exit directly.
    const p=cp.spawnSync(python,['-I','-B',launcher,executable,t.digests.artifactSha256,String(t.job.expectedExit)],{
      cwd:d,windowsHide:true,shell:false,timeout:60000,maxBuffer:MAX_EVIDENCE,encoding:null});
    need(!p.error&&p.status===0&&!p.signal&&Buffer.isBuffer(p.stdout)&&Buffer.isBuffer(p.stderr)&&p.stderr.length===0,'trusted launcher did not complete successfully');
    raw=bytes(p.stdout,MAX_EVIDENCE,'actual launcher stdout');
    e=launcherEvidence(raw,t);
    need(sha(read(executable,MAX))===t.digests.artifactSha256&&sha(read(launcher,256*1024))===t.digests.launcherSha256,'post-run artifact/launcher digest mismatch');
  }finally{
    // Exact newly created private staging directory only.
    fs.rmSync(d,{recursive:true,force:false});
  }
  need(!fs.existsSync(d),'private issuer staging cleanup failed');
  const payload={format:RECEIPT,algorithm:'Ed25519',ticketSha256:digest(ticket),
    workerKeySha256:t.workerKeySha256,context:t.context,job:t.job,actualExit:e.exit,
    artifactDigests:t.digests,launcherReceiptSha256:sha(raw),observedEffectLogSha256:digest(e.effectLog),
    issuerStagingRemoved:true,nativeSelfEnforcement:false};
  return {payload,signature:sign('RECEIPT',payload,priv),launcherEvidenceBase64:raw.toString('base64')};
}
function verifyReceipt(ticket,receipt,authority,worker,expected,nonceDirectory){
  const {t}=verifyTicket(ticket,authority,worker,expected);
  fields(receipt,['payload','signature','launcherEvidenceBase64'],'receipt');
  const p=receipt.payload;
  fields(p,['format','algorithm','ticketSha256','workerKeySha256','context','job','actualExit','artifactDigests',
    'launcherReceiptSha256','observedEffectLogSha256','issuerStagingRemoved','nativeSelfEnforcement'],'receipt payload');
  need(p.format===RECEIPT&&p.algorithm==='Ed25519'&&p.workerKeySha256===t.workerKeySha256&&p.ticketSha256===digest(ticket)&&
    same(p.context,t.context)&&same(p.job,t.job)&&p.actualExit===t.job.expectedExit&&same(p.artifactDigests,t.digests)&&
    p.issuerStagingRemoved===true&&p.nativeSelfEnforcement===false,'receipt does not bind the expected authorized native job');
  signature('RECEIPT',p,receipt.signature,worker);
  need(typeof receipt.launcherEvidenceBase64==='string'&&receipt.launcherEvidenceBase64.length<=4*Math.ceil(MAX_EVIDENCE/3),'invalid launcher receipt encoding');
  const raw=Buffer.from(receipt.launcherEvidenceBase64,'base64');
  need(raw.length>0&&raw.length<=MAX_EVIDENCE&&raw.toString('base64')===receipt.launcherEvidenceBase64&&
    sha(raw)===p.launcherReceiptSha256,'launcher evidence digest mismatch');
  const e=launcherEvidence(raw,t);
  need(digest(e.effectLog)===p.observedEffectLogSha256&&e.exit===p.actualExit,'observed launcher effect or exit mismatch');
  if(nonceDirectory!==undefined)ledger(nonceDirectory,t.context);
  return {status:'signed-native-execution-evidence-verified',profile:PROFILE,context:t.context,job:t.job,
    actualExit:e.exit,artifactSha256:t.digests.artifactSha256,sourceSha256:t.sourceSha256,workerKeySha256:t.workerKeySha256,
    launcherEvidence:e,artifactProofAuthorityVerified:true,jobReexecuted:false,nativeSelfEnforcement:false,
    replayProtection:nonceDirectory===undefined?'signed context only; exact same-context replay requires nonce consumption':'challenge consumed in verifier ledger',
    trust:'Two trusted signer assertions: authority exact-byte source/WASM proof regeneration and worker actual external AppContainer launch observations. No hardware attestation, native machine-code equivalence, comprehensive guest effect audit, or self-enforcement.'};
}
function cli(a){
  const c=a[0];
  if(c==='challenge'&&a.length===1)return {challenge:challenge()};
  if(c==='ticket'&&a.length===11){
    const [_,binary,manifest,source,launcher,ctx,input,exit,worker,authority,out]=a;
    need(!fs.existsSync(out),'ticket output directory must be new');
    const {ticket,verificationBytes}=issue({binary:read(binary),manifestBytes:read(manifest,MANIFEST_SIZE),launcherBytes:read(launcher,256*1024),
      expectedSource:read(source,65536).toString('utf8'),context:readJSON(ctx),fixedInput:Number(input),expectedExit:Number(exit),
      workerPublicKey:read(worker,16384),authorityPrivateKey:read(authority,16384)});
    fs.mkdirSync(out,{mode:0o700});
    fs.writeFileSync(path.join(out,'ticket.json'),JSON.stringify(ticket,null,2)+'\n',{flag:'wx',mode:0o600});
    fs.writeFileSync(path.join(out,'verification.json'),verificationBytes,{flag:'wx',mode:0o600});
    return {status:'ticket-issued',artifactSha256:ticket.payload.digests.artifactSha256,job:ticket.payload.job,context:ticket.payload.context};
  }
  if(c==='host'&&a.length===13){
    const [_,ticketPath,binary,manifest,verification,launcher,ctx,authority,worker,python,runRoot,nonceDir,out]=a;
    need(!fs.existsSync(out),'receipt output file must be new');
    const ticket=readJSON(ticketPath),p=ticketShape(ticket);
    const expected={binary:read(binary),manifestBytes:read(manifest,MANIFEST_SIZE),verificationBytes:read(verification,1024*1024),
      launcherBytes:read(launcher,256*1024),context:readJSON(ctx),fixedInput:p.job.fixedInput,expectedExit:p.job.expectedExit};
    const receipt=execute(ticket,read(authority,16384),read(worker,16384),expected,{python,runRoot,nonceDirectory:nonceDir});
    fs.writeFileSync(out,JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
    return {status:'signed-native-execution-receipt',context:p.context,actualExit:receipt.payload.actualExit};
  }
  if(c==='verify'&&(a.length===12||a.length===13)){
    const [_,ticket,receipt,binary,manifest,verification,launcher,ctx,input,exit,authority,worker,nonceDir]=a;
    return verifyReceipt(readJSON(ticket),readJSON(receipt),read(authority,16384),read(worker,16384),
      {binary:read(binary),manifestBytes:read(manifest,MANIFEST_SIZE),verificationBytes:read(verification,1024*1024),
        launcherBytes:read(launcher,256*1024),context:readJSON(ctx),fixedInput:Number(input),expectedExit:Number(exit)},nonceDir);
  }
  refuse('see command contract: challenge | ticket BINARY MANIFEST SOURCE LAUNCHER CONTEXT INPUT EXIT WORKER_PUBLIC AUTH_PRIVATE NEW_DIR | host TICKET BINARY MANIFEST VERIFICATION LAUNCHER CONTEXT AUTH_PUBLIC WORKER_PRIVATE PYTHON RUN_ROOT WORKER_NONCE_DIR NEW_RECEIPT | verify TICKET RECEIPT BINARY MANIFEST VERIFICATION LAUNCHER CONTEXT INPUT EXIT AUTH_PUBLIC WORKER_PUBLIC [VERIFIER_NONCE_DIR]');
}
if(require.main===module){
  try{console.log(JSON.stringify(cli(process.argv.slice(2)),null,2));}
  catch(e){console.error(JSON.stringify({status:'denied',error:String(e.message)}));process.exitCode=2;}
}
module.exports=Object.freeze({challenge,keyId,issue,verifyTicket,execute,verifyReceipt,cli});
