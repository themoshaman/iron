'use strict';
// Receipt and TPM2 quote verification with explicit, separately provisioned
// public-key pins. No claim that a signed PCR quote proves process execution.
const C=require('node:crypto'), F=require('node:fs'), P=require('node:path');
const SIGN='IRON/TPM-RECEIPT/SIGN/1\0', QUOTE='IRON/TPM-RECEIPT/QUOTE/1\0';
const SHA=/^[a-f0-9]{64}$/, TOK=/^[A-Za-z0-9._:/-]{1,128}$/;
const sha=b=>C.createHash('sha256').update(b).digest('hex');
function need(x,m){if(!x)throw Error('TPM receipt refused: '+m);}
function plain(x){return x&&typeof x==='object'&&(Object.getPrototypeOf(x)===Object.prototype||Object.getPrototypeOf(x)===null);}
function fields(x,n){need(plain(x)&&Object.keys(x).length===n.length&&n.every(k=>Object.hasOwn(x,k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(x,k),'value')),'invalid fields');}
function canonical(x){
 if(x===null||typeof x==='boolean'||typeof x==='string')return JSON.stringify(x);
 if(typeof x==='number'){need(Number.isSafeInteger(x)&&!Object.is(x,-0),'noncanonical integer');return String(x);}
 if(Array.isArray(x)){need(x.length<=256,'array too large');return '['+x.map(canonical).join(',')+']';}
 need(plain(x),'noncanonical object');return '{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
}
function hex(x,len,label){need(typeof x==='string'&&x.length===2*len&&/^[a-f0-9]+$/.test(x),'invalid '+label);return Buffer.from(x,'hex');}
function b64(x,max,label){need(typeof x==='string'&&x.length>0&&x.length<=4*Math.ceil(max/3)&&/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(x),'invalid '+label);const y=Buffer.from(x,'base64');need(y.length<=max&&y.toString('base64')===x,'noncanonical '+label);return y;}
function i32(x){need(Number.isSafeInteger(x)&&x>=-2147483647&&x<=2147483647&&!Object.is(x,-0),'noncanonical i32');return x;}
function context(x){fields(x,['audience','jobId','challenge']);need(typeof x.audience==='string'&&TOK.test(x.audience)&&typeof x.jobId==='string'&&TOK.test(x.jobId)&&typeof x.challenge==='string'&&SHA.test(x.challenge),'invalid challenge context');return x;}
function expectedRun(binary,proof,entry,input,output,ctx){
 need(Buffer.isBuffer(binary)&&binary.length>0&&binary.length<=524288&&Buffer.isBuffer(proof)&&proof.length>0&&proof.length<=2097152,'invalid artifacts');
 need(typeof entry==='string'&&/^iron_[A-Za-z0-9_]{1,96}$/.test(entry),'invalid entry');
 return {context:context(ctx),artifactSha256:sha(binary),proofSha256:sha(proof),entry,input:i32(input),output:i32(output)};
}
function validateExpected(e){fields(e,['context','artifactSha256','proofSha256','entry','input','output']);context(e.context);need(typeof e.artifactSha256==='string'&&SHA.test(e.artifactSha256)&&typeof e.proofSha256==='string'&&SHA.test(e.proofSha256),'invalid artifact digest');need(typeof e.entry==='string'&&/^iron_[A-Za-z0-9_]{1,96}$/.test(e.entry),'invalid entry');i32(e.input);i32(e.output);return e;}
function rsaJwk(n,e){need(n.length===256&&(n[0]&128)!==0&&e.length===3&&e.equals(Buffer.from([1,0,1])),'unsupported RSA key');return C.createPublicKey({key:{kty:'RSA',n:n.toString('base64url'),e:e.toString('base64url')},format:'jwk'});}
function parsePcpPublic(blob){
 need(Buffer.isBuffer(blob)&&blob.length===24+3+256,'invalid RSA public blob length');
 need(blob.readUInt32LE(0)===0x31415352&&blob.readUInt32LE(4)===2048&&blob.readUInt32LE(8)===3&&blob.readUInt32LE(12)===256&&blob.readUInt32LE(16)===0&&blob.readUInt32LE(20)===0,'unsupported RSA1 blob');
 return rsaJwk(blob.subarray(27),blob.subarray(24,27));
}
function signedBytes(payload){return Buffer.from(SIGN+canonical(payload),'utf8');}
function verifyReceipt(receipt,expected,pin){
 validateExpected(expected);need(typeof pin==='string'&&SHA.test(pin),'explicit out-of-band key pin required');
 fields(receipt,['payload','publicBlob','signature']);
 const p=receipt.payload;
 fields(p,['format','profile','context','artifactSha256','proofSha256','entry','input','output','keySha256','provider']);
 need(p.format==='IRON-TPM-COMPUTE-RECEIPT/1'&&p.profile==='windows-pcp-rsa2048-sha256-sign-only','unsupported receipt profile');
 const actual={context:p.context,artifactSha256:p.artifactSha256,proofSha256:p.proofSha256,entry:p.entry,input:p.input,output:p.output};
 validateExpected(actual);need(canonical(actual)===canonical(expected),'run/challenge digest mismatch');
 fields(p.provider,['name','tpmVersion','hardwareImplementation','exportPolicy','ephemeral']);
 need(p.provider.name==='Microsoft Platform Crypto Provider'&&p.provider.tpmVersion==='2.0'&&p.provider.hardwareImplementation===true&&p.provider.exportPolicy===0&&p.provider.ephemeral===true,'unexpected provider assertions');
 const blob=b64(receipt.publicBlob,283,'public key'),sig=b64(receipt.signature,256,'signature');
 need(sha(blob)===pin&&p.keySha256===pin,'key pin mismatch');
 need(sig.length===256&&C.verify('sha256',signedBytes(p),{key:parsePcpPublic(blob),padding:C.constants.RSA_PKCS1_PADDING},sig),'invalid receipt signature');
 return {status:'verified-pinned-signer-receipt',signatureVerified:true,jobReexecuted:false,providerClaimsAuthenticated:true,keySha256:pin,hardwareAttestation:false,pcrQuoteVerified:false,exactExecutionProof:false,trust:'Pinned signer assertion; provider provenance must be enrolled independently.'};
}
function quoteBinding(receipt){
 const raw=Buffer.from(canonical(receipt),'utf8');need(raw.length<=16384,'receipt too large');
 return C.createHash('sha256').update(QUOTE).update(raw).digest();
}
class Reader{
 constructor(b){this.b=b;this.o=0;}
 take(n){need(Number.isSafeInteger(n)&&n>=0&&this.o+n<=this.b.length,'truncated TPM structure');const b=this.b.subarray(this.o,this.o+n);this.o+=n;return b;}
 u8(){return this.take(1)[0];} u16(){return this.take(2).readUInt16BE();} u32(){return this.take(4).readUInt32BE();} u64(){return this.take(8).readBigUInt64BE();}
 sized(max){const n=this.u16();need(n<=max,'oversized TPM2B');return this.take(n);}
 end(){need(this.o===this.b.length,'extra TPM bytes');}
}
function parseAK(area){
 const r=new Reader(area);need(r.u16()===1&&r.u16()===0xb,'expected RSA SHA256 AK');
 const attrs=r.u32();
 // fixedTPM, fixedParent, sensitiveDataOrigin, restricted, sign; never decrypt.
 need((attrs&0x50032)===0x50032&&!(attrs&0x20000),'AK must declare fixed restricted signing attributes');
 r.sized(64);need(r.u16()===0x10,'AK symmetric field must be NULL');
 need(r.u16()===0x14&&r.u16()===0xb,'AK scheme must be RSASSA SHA256');
 need(r.u16()===2048,'unsupported AK width');const exponent=r.u32();need(exponent===0||exponent===65537,'unsupported AK exponent');
 const n=r.sized(256);r.end();return rsaJwk(n,Buffer.from([1,0,1]));
}
function parseQuote(at){
 const r=new Reader(at);
 need(r.u32()===0xff544347&&r.u16()===0x8018,'invalid TPM generated magic/quote type');
 const name=r.sized(68),extra=r.sized(64),clock=r.u64(),reset=r.u32(),restart=r.u32(),safe=r.u8(),firmware=r.u64();
 need(safe===1,'clock not marked safe');
 need(r.u32()===1&&r.u16()===0xb&&r.u8()===3,'expected one SHA256 PCR bank and three-byte selector');
 const bitmask=r.take(3);const pcrs=[];for(let i=0;i<24;i++)if(bitmask[i>>3]&(1<<(i%8)))pcrs.push(i);need(pcrs.length>0,'empty PCR selection');
 const digest=r.sized(32);need(digest.length===32,'invalid PCR composite digest');r.end();
 return {name,extra,clock,reset,restart,firmware,pcrs,digest};
}
function parseSignature(raw){const r=new Reader(raw);need(r.u16()===0x14&&r.u16()===0xb,'expected TPM RSASSA SHA256 signature');const s=r.sized(256);need(s.length===256,'invalid TPM signature width');r.end();return s;}
function verifyQuote(bundle,receipt,expected,signerPin,enrollment){
 verifyReceipt(receipt,expected,signerPin);
 fields(bundle,['publicArea','attest','signature','pcrValues']);
 fields(enrollment,['akSha256','qualifiedName','approvedPCRs']);
 need(typeof enrollment.akSha256==='string'&&SHA.test(enrollment.akSha256),'explicit enrolled AK pin required');
 const area=b64(bundle.publicArea,1024,'TPM public area'),at=b64(bundle.attest,2048,'TPM attest'),sig=parseSignature(b64(bundle.signature,262,'TPM signature'));
 need(sha(area)===enrollment.akSha256,'AK pin mismatch');
 const key=parseAK(area),q=parseQuote(at),name=hex(enrollment.qualifiedName,34,'enrolled qualified name');
 need(name.readUInt16BE()===0xb&&q.name.equals(name),'qualified signer mismatch');
 need(q.extra.equals(quoteBinding(receipt)),'quote nonce/receipt binding mismatch');
 need(plain(enrollment.approvedPCRs)&&plain(bundle.pcrValues),'PCR values require explicit baseline');
 const indices=q.pcrs.map(String);
 fields(enrollment.approvedPCRs,indices);fields(bundle.pcrValues,indices);
 const values=indices.map(i=>{const v=hex(bundle.pcrValues[i],32,'PCR value');need(v.equals(hex(enrollment.approvedPCRs[i],32,'approved PCR')),'PCR policy mismatch');return v;});
 need(C.createHash('sha256').update(Buffer.concat(values)).digest().equals(q.digest),'PCR composite mismatch');
 need(C.verify('sha256',at,{key,padding:C.constants.RSA_PKCS1_PADDING},sig),'invalid quote signature');
 return {status:'verified-pinned-AK-quote',signatureVerified:true,receiptBound:true,pcrPolicyMatched:true,pcrs:q.pcrs,clock:q.clock.toString(),resetCount:q.reset,restartCount:q.restart,akSha256:enrollment.akSha256,hardwareAttestation:false,exactExecutionProof:false,trust:'Caller-enrolled AK and baseline; no EK certification or runtime measurement.'};
}
function consumeOnce(dir,ctx){
 context(ctx);need(typeof dir==='string'&&F.statSync(dir).isDirectory(),'existing verifier ledger directory required');
 const file=P.join(dir,sha(Buffer.from(canonical(ctx),'utf8'))+'.consumed');
 F.writeFileSync(file,'IRON TPM receipt accepted\n',{flag:'wx',mode:0o600});return true;
}
function verifyOnce(receipt,expected,pin,dir){const report=verifyReceipt(receipt,expected,pin);consumeOnce(dir,expected.context);return {...report,challengeConsumed:true};}
function verifyQuoteOnce(bundle,receipt,expected,pin,enrollment,dir){const report=verifyQuote(bundle,receipt,expected,pin,enrollment);consumeOnce(dir,expected.context);return {...report,challengeConsumed:true};}
function decodeJSON(path){const b=F.readFileSync(path);need(b.length>0&&b.length<=256*1024,'record outside limit');let s,o;try{s=new TextDecoder('utf8',{fatal:true,ignoreBOM:true}).decode(b);o=JSON.parse(s);}catch{need(false,'invalid JSON');}need(s.trim()===JSON.stringify(o)||s.trim()===JSON.stringify(o,null,2),'noncanonical or ambiguous JSON');return o;}
function cli(args){
 const [cmd,receipt,expected,pin,extra,ledger,quoteLedger]=args;
 if(cmd==='verify'&&(args.length===4||args.length===5)){
  const r=decodeJSON(receipt),e=decodeJSON(expected);
  return extra?verifyOnce(r,e,pin,extra):verifyReceipt(r,e,pin);
 }
 if(cmd==='quote'&&(args.length===6||args.length===7)){const b=decodeJSON(extra),r=decodeJSON(receipt),e=decodeJSON(expected),ak=decodeJSON(ledger);return quoteLedger?verifyQuoteOnce(b,r,e,pin,ak,quoteLedger):verifyQuote(b,r,e,pin,ak);}
 throw Error('Usage: tpm-receipt verify RECEIPT.json EXPECTED.json KEY_SHA256 [EXISTING_LEDGER_DIR] | tpm-receipt quote RECEIPT.json EXPECTED.json KEY_SHA256 QUOTE.json ENROLLMENT.json [EXISTING_LEDGER_DIR]');
}
module.exports={canonical,sha,expectedRun,signedBytes,verifyReceipt,quoteBinding,verifyQuote,verifyQuoteOnce,verifyOnce,cli};
if(require.main===module){try{console.log(JSON.stringify(cli(process.argv.slice(2)),null,2));}catch(e){console.error(e.message);process.exitCode=2;}}
