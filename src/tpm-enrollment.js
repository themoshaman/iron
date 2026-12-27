'use strict';
// Verifier-owned policy and RSA-EK credential-activation enrollment.
// The deployment pin and policy are TRUSTED inputs, never sourced from evidence.
// "test" policy never reports hardware attestation. No software root is shipped
// or automatically trusted. A production operator must separately validate the
// OEM root and provision the expected device EK cert pin and measured PCR values.
const C=require('node:crypto'), F=require('node:fs'), O=require('node:os'), P=require('node:path'), S=require('node:child_process'), T=require('./tpm-receipt');
const SHA=/^[a-f0-9]{64}$/, ID=/^[A-Za-z0-9_-]{1,64}$/, OID_EK='2.23.133.8.1';
const DOMAIN='IRON/TPM-ENROLLMENT/1\0', SHA_DOMAIN='IRON/TPM-POLICY/1\0';
function need(ok,msg){if(!ok)throw Error('TPM enrollment refused: '+msg);}
function plain(x){return x&&typeof x==='object'&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);}
function fields(x,n){need(plain(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(x,k),'value')),'invalid fields');}
function hex(s,len=32){need(typeof s==='string'&&s.length===2*len&&/^[a-f0-9]+$/.test(s),'invalid hexadecimal digest/name');return Buffer.from(s,'hex');}
function id(s){need(typeof s==='string'&&ID.test(s),'invalid identifier');return s;}
function normB64(s,max){need(typeof s==='string'&&s.length>0&&s.length<=4*Math.ceil(max/3),'invalid base64 size');const b=Buffer.from(s,'base64');need(b.length<=max&&b.toString('base64')===s,'invalid base64 encoding');return b;}
const sha=T.sha;
const hashPolicy=policy=>sha(Buffer.from(SHA_DOMAIN+T.canonical(policy),'utf8'));
const signed=p=>Buffer.from(DOMAIN+T.canonical(p),'utf8');
function time(t){need(Number.isSafeInteger(t)&&t>=0&&t<=8.64e15,'invalid timestamp');return t;}
function pcrPolicy(p,mode){
 need(plain(p),'PCR baseline absent');
 const ids=Object.keys(p);need(ids.length>0&&ids.length<=24&&ids.every(i=>/^(?:[0-9]|1[0-9]|2[0-3])$/.test(i)),'invalid baseline selection');
 for(const i of ids)hex(p[i]);
 if(mode==='hardware'){need(['0','2','4','7'].every(i=>Object.hasOwn(p,i)),'hardware policy requires PCR0/2/4/7');need(ids.some(i=>p[i]!=='0'.repeat(64)),'all-zero hardware baseline refused');}
 return p;
}
function certificate(pem){need(typeof pem==='string'&&pem.length<=16384&&/^-----BEGIN CERTIFICATE-----\r?\n/.test(pem),'explicit X.509 PEM required');const cert=new C.X509Certificate(pem);need(cert.toString().trim()===pem.trim().replace(/\r\n/g,'\n'),'one canonical certificate PEM required');return cert;}
function privateKey(pem){let k=pem;if(!(k instanceof C.KeyObject))k=C.createPrivateKey(k);need(k.type==='private'&&k.asymmetricKeyType==='ed25519','explicit Ed25519 enrollment key required');return k;}
function authorityKey(pem){
 need(typeof pem==='string'&&pem.length<=512&&pem.startsWith('-----BEGIN PUBLIC KEY-----'),'explicit authority public key PEM required');
 const k=C.createPublicKey(pem);need(k.asymmetricKeyType==='ed25519'&&k.type==='public','Ed25519 authority key required');return k;
}
function policy(policy,pin,mode,now=Date.now(),hardwareRootPins){
 time(now);need(mode==='test'||mode==='hardware','explicit deployment mode required');
 need(typeof pin==='string'&&SHA.test(pin),'independently pinned verifier policy required');
 fields(policy,['format','mode','audience','issuedAt','expiresAt','authorityPublicKey','trustedRoots','crls','devices','revokedEnrollments']);
 need(policy.format==='IRON-TPM-TRUST-POLICY/1'&&policy.mode===mode,'deployment mode mismatch; no test promotion');
 need(hashPolicy(policy)===pin,'verifier policy pin mismatch');
 id(policy.audience);time(policy.issuedAt);time(policy.expiresAt);
 need(policy.issuedAt<=now&&now<policy.expiresAt&&policy.expiresAt-policy.issuedAt<=24*3600*1000,'stale or overlong trust policy');
 const authority=authorityKey(policy.authorityPublicKey);
 need(Array.isArray(policy.trustedRoots)&&policy.trustedRoots.length>0&&policy.trustedRoots.length<=16,'trusted OEM/CA roots required');
 const roots=policy.trustedRoots.map(p=>{const c=certificate(p);need(c.ca&&c.checkIssued(c)&&c.verify(c.publicKey),'explicit CA trust anchor must be a self-signed CA');return c;});
 need(new Set(roots.map(c=>sha(c.raw))).size===roots.length,'duplicate root');
 for(const c of roots) need(Date.parse(c.validFrom)<=now&&Date.parse(c.validTo)>=policy.expiresAt,'root validity does not cover policy');
 if(mode==='hardware'){
  need(Array.isArray(hardwareRootPins)&&hardwareRootPins.length>0&&hardwareRootPins.length<=128,'independent manufacturer root registry required');
  for(const p of hardwareRootPins)hex(p);
  need(new Set(hardwareRootPins).size===hardwareRootPins.length&&roots.every(c=>hardwareRootPins.includes(sha(c.raw))),'root absent from independent manufacturer registry');
 }else need(hardwareRootPins===undefined,'test mode must not use a hardware registry');
 need(Array.isArray(policy.crls)&&policy.crls.length>0&&policy.crls.length<=32&&policy.crls.every(c=>typeof c==='string'&&c.length<=524288&&c.startsWith('-----BEGIN X509 CRL-----')),'fresh offline CRLs required');
 for(const crl of policy.crls){
  const r=S.spawnSync('openssl',['crl','-noout','-lastupdate','-nextupdate'],{input:crl,encoding:'utf8',timeout:10000,maxBuffer:8192,env:{...process.env,LC_ALL:'C'}});
  const m=r.stdout?.match(/^lastUpdate=(.+)\r?\nnextUpdate=(.+)\r?\n?$/);
  need(!r.error&&r.status===0&&m&&Date.parse(m[1])<=now&&Date.parse(m[2])>=policy.expiresAt,'CRL freshness does not cover policy');
 }
 need(Array.isArray(policy.revokedEnrollments)&&policy.revokedEnrollments.length<=256,'invalid revocation list');for(const x of policy.revokedEnrollments)hex(x);
 need(new Set(policy.revokedEnrollments).size===policy.revokedEnrollments.length,'duplicate revocation');
 need(plain(policy.devices)&&Object.keys(policy.devices).length>0&&Object.keys(policy.devices).length<=128,'explicit device allowlist required');
 for(const [name,d] of Object.entries(policy.devices)){
  id(name);fields(d,['ekCertificateSha256','approvedPCRs','receiptSignerPins']);hex(d.ekCertificateSha256);pcrPolicy(d.approvedPCRs,mode);
  need(Array.isArray(d.receiptSignerPins)&&d.receiptSignerPins.length>0&&d.receiptSignerPins.length<=8,'explicit approved session signer pins required');for(const pin of d.receiptSignerPins)hex(pin);
  need(new Set(d.receiptSignerPins).size===d.receiptSignerPins.length,'duplicate signer pin');
 }
 return {policy,pin,mode,authority,roots,now};
}
function rsa2048(k){need(k.asymmetricKeyType==='rsa'&&k.asymmetricKeyDetails?.modulusLength===2048&&k.asymmetricKeyDetails?.publicExponent===65537n,'RSA2048 exponent65537 required');return k;}
function verifyCert(leaf,chain,pv){
 const ek=certificate(leaf);need(!ek.ca&&ek.keyUsage?.includes(OID_EK),'not an endorsement-key certificate');
 rsa2048(ek.publicKey);need(Date.parse(ek.validFrom)<=pv.now&&Date.parse(ek.validTo)>=pv.policy.expiresAt,'EK certificate validity does not cover policy');
 need(Array.isArray(chain)&&chain.length<=8,'invalid intermediate chain');
 const inter=chain.map(c=>{const x=certificate(c);need(x.ca&&Date.parse(x.validFrom)<=pv.now&&Date.parse(x.validTo)>=pv.policy.expiresAt,'intermediate is not a CA valid throughout policy');return x.toString();});
 const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-tpm-certcheck-'));
 try{
  const write=(n,v)=>{const f=P.join(d,n);F.writeFileSync(f,v,{mode:0o600,flag:'wx'});return f;};
  const roots=write('roots.pem',pv.roots.map(c=>c.toString()).join('\n')), cert=write('ek.pem',ek.toString()), crl=write('crls.pem',pv.policy.crls.join('\n'));
  const args=['verify','-x509_strict','-auth_level','2','-purpose','any','-no-CAfile','-no-CApath','-no-CAstore','-CAfile',roots,'-CRLfile',crl,'-crl_check_all','-attime',String(Math.floor(pv.now/1000))];
  if(inter.length)args.push('-untrusted',write('inter.pem',inter.join('\n')));
  args.push(cert);const r=S.spawnSync('openssl',args,{encoding:'utf8',timeout:10000,maxBuffer:128*1024});
  need(!r.error&&r.status===0,'EK certificate path/revocation verification failed');
  const usage=S.spawnSync('openssl',['x509','-in',cert,'-noout','-ext','keyUsage'],{encoding:'utf8',timeout:10000,maxBuffer:8192});
  need(!usage.error&&usage.status===0&&/\bKey Encipherment\b/.test(usage.stdout),'EK certificate lacks keyEncipherment');
  return {key:ek.publicKey,certSha256:sha(ek.raw)};
 }finally{F.rmSync(d,{recursive:true,force:true});}
}
class Reader{constructor(b){this.b=b;this.o=0;}take(n){need(Number.isSafeInteger(n)&&n>=0&&this.o+n<=this.b.length,'invalid TPM public area length');const v=this.b.subarray(this.o,this.o+n);this.o+=n;return v;}u16(){return this.take(2).readUInt16BE();}u32(){return this.take(4).readUInt32BE();}sized(max){const n=this.u16();need(n<=max,'oversized TPM public parameter');return this.take(n);}}
function akPublic(s){
 const b=normB64(s,1024),r=new Reader(b);
 need(r.u16()===1&&r.u16()===0xb,'AK not RSA SHA256');const a=r.u32();
 need((a&0x50032)===0x50032&&!(a&0x20000),'not fixed restricted signing AK');
 r.sized(64);need(r.u16()===0x10&&r.u16()===0x14&&r.u16()===0xb&&r.u16()===2048,'unsupported AK scheme or width');
 const ex=r.u32();need(ex===0||ex===65537,'invalid exponent');const n=r.sized(256);need(n.length===256&&(n[0]&128)!==0&&r.o===b.length,'invalid AK modulus');
 return {area:b,akSha256:sha(b),akName:'000b'+sha(b)};
}
function candidate(c,pv){
 fields(c,['deviceId','ekCertificate','intermediates','akPublicArea','qualifiedName']);id(c.deviceId);
 need(Object.hasOwn(pv.policy.devices,c.deviceId),'unknown device');const d=pv.policy.devices[c.deviceId];
 const ak=akPublic(c.akPublicArea),qn=hex(c.qualifiedName,34);need(qn.readUInt16BE()===0xb,'invalid qualified name');
 const ek=verifyCert(c.ekCertificate,c.intermediates,pv);
 need(ek.certSha256===d.ekCertificateSha256,'device EK certificate pin mismatch');
 return {...ak,deviceId:c.deviceId,qualifiedName:c.qualifiedName,ekCertificateSha256:ek.certSha256,ekPublicKey:ek.key};
}
function uint32(n){const b=Buffer.alloc(4);b.writeUInt32BE(n);return b;}
function tpm2b(b){need(b.length<=65535,'TPM2B too big');const h=Buffer.alloc(2);h.writeUInt16BE(b.length);return Buffer.concat([h,b]);}
function kdfa(key,label,u,v,bits){
 need(bits===128||bits===256,'unsupported KDF width');
 return C.createHmac('sha256',key).update(Buffer.concat([uint32(1),Buffer.from(label+'\0'),u,v,uint32(bits)])).digest().subarray(0,bits/8);
}
function makeCredential(ek,akName,credential){
 rsa2048(ek);const name=hex(akName,34);need(name.readUInt16BE()===0xb,'invalid AK name');
 need(Buffer.isBuffer(credential)&&credential.length===32,'32-byte random activation secret required');
 const seed=C.randomBytes(32),storage=kdfa(seed,'STORAGE',name,Buffer.alloc(0),128),integrity=kdfa(seed,'INTEGRITY',Buffer.alloc(0),Buffer.alloc(0),256);
 const cipher=C.createCipheriv('aes-128-cfb',storage,Buffer.alloc(16));const enc=Buffer.concat([cipher.update(tpm2b(credential)),cipher.final()]);
 const mac=C.createHmac('sha256',integrity).update(enc).update(name).digest();
 const eSeed=C.publicEncrypt({key:ek,padding:C.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256',oaepLabel:Buffer.from('IDENTITY\0')},seed);
 seed.fill(0);storage.fill(0);integrity.fill(0);
 return {credentialBlob:tpm2b(Buffer.concat([tpm2b(mac),enc])).toString('base64'),encryptedSecret:tpm2b(eSeed).toString('base64')};
}
function privateLedger(dir){
 need(typeof dir==='string'&&P.isAbsolute(dir),'absolute private authority ledger required');const st=F.lstatSync(dir);
 need(st.isDirectory()&&!st.isSymbolicLink()&&(process.platform==='win32'||(st.mode&0o077)===0),'authority ledger must be a private real directory');
 need(F.realpathSync(dir)===P.resolve(dir),'authority ledger path must be real');return dir;
}
const challengeFile=(dir,rid,suffix)=>P.join(privateLedger(dir),hex(rid).toString('hex')+suffix);
function begin(candidateRecord,policyConfig,policyPin,mode,dir,now=Date.now(),hardwareRootPins){
 const pv=policy(policyConfig,policyPin,mode,now,hardwareRootPins),c=candidate(candidateRecord,pv),secret=C.randomBytes(32),requestId=C.randomBytes(32).toString('hex');
 const challenge=makeCredential(c.ekPublicKey,c.akName,secret),secretHash=sha(secret);secret.fill(0);
 const state={format:'IRON-TPM-ACTIVATION-PENDING/1',requestId,mode,policyPin,deviceId:c.deviceId,akSha256:c.akSha256,akName:c.akName,qualifiedName:c.qualifiedName,ekCertificateSha256:c.ekCertificateSha256,secretHash,issuedAt:now,expiresAt:Math.min(now+300000,pv.policy.expiresAt)};
 F.writeFileSync(challengeFile(dir,requestId,'.pending'),JSON.stringify(state)+'\n',{flag:'wx',mode:0o600});
 return {format:'IRON-TPM-ACTIVATION-CHALLENGE/1',mode,requestId,expiresAt:state.expiresAt,...challenge};
}
function readState(f){const st=F.lstatSync(f);need(st.isFile()&&!st.isSymbolicLink()&&st.size<=8192&&((st.mode&0o077)===0||process.platform==='win32'),'invalid private state file');return JSON.parse(F.readFileSync(f,'utf8'));}
function finish(response,policyConfig,policyPin,mode,dir,authorityPrivate,now=Date.now(),hardwareRootPins){
 const pv=policy(policyConfig,policyPin,mode,now,hardwareRootPins);fields(response,['format','requestId','activationSecret']);
 need(response.format==='IRON-TPM-ACTIVATION-RESPONSE/1','invalid activation response');
 const req=hex(response.requestId).toString('hex'),s=readState(challengeFile(dir,req,'.pending'));
 fields(s,['format','requestId','mode','policyPin','deviceId','akSha256','akName','qualifiedName','ekCertificateSha256','secretHash','issuedAt','expiresAt']);
 need(s.format==='IRON-TPM-ACTIVATION-PENDING/1'&&s.requestId===req&&s.mode===mode&&s.policyPin===policyPin&&s.issuedAt<=now&&now<s.expiresAt,'stale or mismatched activation');
 const answer=normB64(response.activationSecret,32);need(answer.length===32&&C.timingSafeEqual(Buffer.from(sha(answer),'hex'),hex(s.secretHash)),'incorrect activation secret');answer.fill(0);
 const key=privateKey(authorityPrivate),a=C.createPublicKey(key);
 need(a.export({type:'spki',format:'der'}).equals(pv.authority.export({type:'spki',format:'der'})),'authority signing key mismatch');
 // Consume before signing, including in race; no repeat enrollment possible.
 F.writeFileSync(challengeFile(dir,req,'.consumed'),'activation verified\n',{flag:'wx',mode:0o600});
 const payload={format:'IRON-TPM-ENROLLED-AK/1',mode,policyPin,deviceId:s.deviceId,enrollmentId:req,akSha256:s.akSha256,akName:s.akName,qualifiedName:s.qualifiedName,ekCertificateSha256:s.ekCertificateSha256,issuedAt:now,expiresAt:Math.min(now+3600000,pv.policy.expiresAt),credentialActivation:'rsa-ek-sha256-oaep-kdfa-aes128cfb'};
 return {payload,signature:C.sign(null,signed(payload),key).toString('base64')};
}
function verifiedEnrollment(record,pv){
 fields(record,['payload','signature']);const p=record.payload;
 fields(p,['format','mode','policyPin','deviceId','enrollmentId','akSha256','akName','qualifiedName','ekCertificateSha256','issuedAt','expiresAt','credentialActivation']);
 need(p.format==='IRON-TPM-ENROLLED-AK/1'&&p.mode===pv.mode&&p.policyPin===pv.pin&&p.credentialActivation==='rsa-ek-sha256-oaep-kdfa-aes128cfb','wrong enrollment policy or mode');
 id(p.deviceId);hex(p.enrollmentId);hex(p.akSha256);hex(p.akName,34);hex(p.qualifiedName,34);hex(p.ekCertificateSha256);
 need(p.akName==='000b'+p.akSha256&&p.qualifiedName.startsWith('000b'),'invalid AK name binding');
 time(p.issuedAt);time(p.expiresAt);need(p.issuedAt<=pv.now&&pv.now<p.expiresAt&&p.expiresAt<=pv.policy.expiresAt&&p.expiresAt-p.issuedAt<=3600000,'expired enrollment');
 need(Object.hasOwn(pv.policy.devices,p.deviceId),'device enrollment removed');const d=pv.policy.devices[p.deviceId];
 need(p.ekCertificateSha256===d.ekCertificateSha256&&!pv.policy.revokedEnrollments.includes(p.enrollmentId),'revoked or unpinned enrollment');
 const s=normB64(record.signature,64);need(s.length===64&&C.verify(null,signed(p),pv.authority,s),'invalid authority enrollment signature');
 return {payload:p,device:d};
}
function enrolledAppraisal(bundle,receipt,expected,signerPin,record,policyConfig,policyPin,mode,dir,now=Date.now(),hardwareRootPins){
 const pv=policy(policyConfig,policyPin,mode,now,hardwareRootPins),en=verifiedEnrollment(record,pv);
 fields(expected,['run','issuedAt','expiresAt']);time(expected.issuedAt);time(expected.expiresAt);
 need(expected.issuedAt<=now&&now<expected.expiresAt&&expected.expiresAt-expected.issuedAt<=300000,'expired or nonfresh verifier challenge');
 need(expected.run?.context?.audience===pv.policy.audience,'wrong verifier audience');
 need(en.device.receiptSignerPins.includes(signerPin),'signer not approved by deployment');
 const ak=akPublic(bundle.publicArea);need(ak.akSha256===en.payload.akSha256&&ak.akName===en.payload.akName,'unregistered quote key');
 const a={akSha256:en.payload.akSha256,qualifiedName:en.payload.qualifiedName,approvedPCRs:en.device.approvedPCRs};
 const v=dir===null?{...T.verifyQuote(bundle,receipt,expected.run,signerPin,a),challengeConsumed:false}:T.verifyQuoteOnce(bundle,receipt,expected.run,signerPin,a,privateLedger(dir));
 return {...v,status:mode==='hardware'?'enrolled-AK-platform-quote-verified':'test-only-enrolled-AK-quote-verified',mode,credentialActivationVerified:true,deploymentPolicyPin:policyPin,hardwareAttestation:mode==='hardware',exactExecutionProof:false,appraisalOnly:dir===null,acceptedOnce:dir!==null,trust:mode==='hardware'?'Conditional on independent OEM trust anchor/device enrollment, current revocation policy and PCR baseline; not proof of exact execution.':'Software/test policy; never hardware attestation.'};
}
function verifyEnrolled(bundle,receipt,expected,signerPin,record,policyConfig,policyPin,mode,dir,now=Date.now(),hardwareRootPins){
 privateLedger(dir);return enrolledAppraisal(bundle,receipt,expected,signerPin,record,policyConfig,policyPin,mode,dir,now,hardwareRootPins);
}
function appraiseEnrolled(bundle,receipt,expected,signerPin,record,policyConfig,policyPin,mode,now=Date.now(),hardwareRootPins){
 return enrolledAppraisal(bundle,receipt,expected,signerPin,record,policyConfig,policyPin,mode,null,now,hardwareRootPins);
}
module.exports={hashPolicy,policy,verifyCert,makeCredential,begin,finish,verifyEnrolled,appraiseEnrolled};
