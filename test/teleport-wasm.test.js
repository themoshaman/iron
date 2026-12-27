'use strict';
const test=require('node:test'),A=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process');
const T=require('../src/teleport-frame'),V=require('../src/teleport-vm'),W=require('../src/teleport-wasm'),Iron=require('../src/iron');
const source='fn price(n:Int[0..100])->Int { let subtotal=n*7; (subtotal+5)*(n-1) }\n';
const pair=()=>crypto.generateKeyPairSync('ed25519');
const tmp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-teleport-wasm-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
function instance(bytes){return new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;}
test('WASM continuation is genuine suffix code, with live operands, local state, counters and range traps',t=>{
  const ledger=tmp(t),p=V.compile(source),k=pair(),r=T.request(source,'price',[8],'wasm'),a=T.pause(source,r,k.privateKey,6),f=JSON.parse(a.text).payload.state.frames[0];
  A.equal(f.pc,6);A.ok(f.stack.length===2&&f.locals[1]===56);
  const prep=T.prepareWasm(source,r,k.publicKey,a.text,ledger),w=instance(prep.bytes);
  const whole=V.run(p,V.initialize(p,'price',[8]));A.equal(Number(w.resume()),whole.output);
  A.equal(w.steps(),whole.executed-a.receipt.executed);A.throws(()=>w.resume(),WebAssembly.RuntimeError);
  A.throws(()=>T.prepareWasm(source,r,k.publicKey,a.text,ledger),/already consumed/);
  // Across 41 argument values, prove executable suffix results match the
  // original independent IRON interpreter, rather than returning a constant.
  for(let n=0;n<=40;n++){
    const v=V.run(p,V.initialize(p,'price',[n]),6),m=W.build(p,v.state),w=instance(m.bytes),result=Iron.execute(source+'emit price('+n+')').output[0];
    A.equal(Number(w.resume()),result);A.equal(w.steps(),m.expectedSuffixSteps);
  }
  const bad=V.compile('fn k(x:Int[-2147483647..2147483647])->Int { x*x }'),v=V.run(bad,V.initialize(bad,'k',[2147483647]),2);
  A.throws(()=>instance(W.build(bad,v.state).bytes).resume(),WebAssembly.RuntimeError);
  const zero=V.compile('fn k(x:Int[0..1])->Int { 10/x }'),z=V.run(zero,V.initialize(zero,'k',[0]),2);
  A.throws(()=>instance(W.build(zero,z.state).bytes).resume(),WebAssembly.RuntimeError);
});
test('actual Chrome WebCrypto authenticates signed continuation and WASM executes only next instruction onward',async t=>{
  let playwright,chrome;
  try{playwright=require('playwright');chrome=process.env.IRON_TELEPORT_CHROME||playwright.chromium.executablePath();}
  catch{t.skip('optional Chrome/Playwright unavailable');return;}
  if(!fs.existsSync(chrome)){t.skip('optional Chrome executable unavailable');return;}
  const dir=tmp(t),file=path.join(dir,'index.html');fs.writeFileSync(file,'<!doctype html><meta charset="utf-8"><title>IRON continuation</title>');
  const k=pair(),r=T.request(source,'price',[8],'chrome-worker'),a=T.pause(source,r,k.privateKey,6);
  // H3 bridge is optional in this browser-specific test; if available, fetch
  // the exact signed checkpoint and prepare it before handing it to Chrome.
  const root=path.resolve(__dirname,'..'),curl=spawnSync('curl',['--version'],{encoding:'utf8'}),
    h3probe=spawnSync('cc',['-Wall','-Wextra','-Werror',path.join(root,'src/teleport-http3.c'),'-o',path.join(dir,'quic-probe'),'-lssl','-lcrypto'],{encoding:'utf8'});
  let p,receivedText=a.text;
  const ledger=path.join(dir,'ledger');fs.mkdirSync(ledger);
  if(curl.status===0&&/^Features:.*\bHTTP3\b/m.test(curl.stdout)&&h3probe.status===0){
    const f=path.join(dir,'frame'),cert=path.join(dir,'cert'),key=path.join(dir,'key');fs.writeFileSync(f,a.text);
    const x=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',key,'-out',cert],{encoding:'utf8'});A.equal(x.status,0,x.stderr);
    const child=spawn(path.join(dir,'quic-probe'),[cert,key,f],{stdio:['ignore','pipe','pipe']});t.after(()=>child.kill());
    const port=await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('QUIC startup timeout')),8000);child.stdout.once('data',b=>{clearTimeout(timer);resolve(Number(String(b).trim()));});child.once('exit',c=>{clearTimeout(timer);reject(Error('QUIC source exit '+c));});});
    p=T.receiveWasm(source,r,k.publicKey,'https://localhost:'+port+'/',cert,ledger);
    receivedText=p.text;A.equal(receivedText,a.text);A.equal(p.receipt.transport.protocol,'HTTP/3');
  }else p=T.prepareWasm(source,r,k.publicKey,a.text,ledger);
  const spki=k.publicKey.export({type:'spki',format:'der'}).toString('base64url'),whole=V.run(p.program,V.initialize(p.program,'price',[8]));
  const browser=await playwright.chromium.launch({executablePath:chrome,headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
  const page=await browser.newPage(),errors=[],external=[];page.on('pageerror',e=>errors.push(String(e.message)));page.on('request',q=>{if(/^https?:/.test(q.url()))external.push(q.url());});
  await page.goto(require('node:url').pathToFileURL(file).href);
  await page.addScriptTag({content:readWasm()});
  const input={source,request:r,spki,text:receivedText,program:p.program};
  const result=await page.evaluate(async x=>window.IronTeleportWasm.verifyAndRun(x.source,x.request,x.spki,x.text,x.program),input);
  A.equal(result.signatureVerifiedInBrowser,true);A.equal(result.moduleSha256,p.receipt.moduleSha256);A.equal(result.frameSha256,a.receipt.frameSha256);
  A.deepEqual(result.startedAt,a.receipt.next);A.equal(result.output,whole.output);A.equal(result.prefixSteps+result.executedAfterResume,whole.totalSteps);
  A.equal(result.totalSteps,whole.totalSteps);A.equal(result.replayedPrefix,false);A.equal(result.repeatSameInstanceRejected,true);
  const damaged=JSON.parse(a.text);damaged.payload.state.frames[0].stack[0]=99;
  await A.rejects(page.evaluate(async x=>window.IronTeleportWasm.verifyAndRun(x.source,x.request,x.spki,x.text,x.program),{...input,text:T.canonical(damaged)}),/signature mismatch/);
  await A.rejects(page.evaluate(async x=>window.IronTeleportWasm.verifyAndRun(x.source+'\n',x.request,x.spki,x.text,x.program),input),/source or bytecode pin mismatch/);
  A.deepEqual(errors,[]);A.deepEqual(external,[]);
  if(process.env.IRON_TELEPORT_BROWSER_EVIDENCE)fs.writeFileSync(process.env.IRON_TELEPORT_BROWSER_EVIDENCE,JSON.stringify({status:'pass',browser:browser.version(),verifiedFinalOutput:whole.output,activeOperandStackAtPause:2,paused:a.receipt,nodePrepared:p.receipt,browserResult:result,noExternalRequests:true,malformedSignatureRejected:true,wrongSourceRejected:true,scope:'Browser verifies signed frame and pinned source/bytecode and independently emits same straight-line WASM suffix. Node host fetches signed frame over TLS-pinned HTTP/3 if transport receipt present, then hands exact bytes to Chrome; no direct Chrome QUIC or cross-machine claim.'},null,2)+'\n');
});
function readWasm(){return fs.readFileSync(path.resolve(__dirname,'../src/teleport-wasm.js'),'utf8');}
