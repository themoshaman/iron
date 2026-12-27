'use strict';
const test=require('node:test'),A=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {spawn,spawnSync}=require('node:child_process');
const I=require('../src/iron'),VM=require('../src/teleport-vm'),T=require('../src/teleport-frame');
const root=path.resolve(__dirname,'..'),example=path.join(root,'examples/ascension/teleport.iron');
const source=fs.readFileSync(example,'utf8'),keys=()=>crypto.generateKeyPairSync('ed25519');
const tmp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-teleport-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
const call=args=>spawnSync(process.execPath,[path.join(root,'iron.js'),'teleport',...args],{encoding:'utf8',timeout:30000});
const requireSuccess=r=>{A.equal(r.status,0,r.stderr+r.stdout);return JSON.parse(r.stdout);};
const read=p=>fs.readFileSync(p,'utf8');
const independent=(s,fn,args)=>{const r=I.execute(s+'\nemit '+fn+'('+args.map(x=>JSON.stringify(x)).join(',')+')');A.equal(r.status,'ok',JSON.stringify(r.error));return r.output[0];};
function forged(text,priv,mutate){const f=JSON.parse(text);mutate(f.payload);f.signature=crypto.sign(null,Buffer.from('IRON-TELEPORT/1\0'+T.canonical(f.payload)),priv).toString('base64url');return T.canonical(f);}

test('exact resumable bytecode on real IRON functions: differential across 42 inputs and 4 checkpoint cuts',()=>{
  const p=VM.compile(source);
  let checks=0;
  for(let n=0;n<=20;n++)for(const priority of [false,true]){
    const args=[n,priority],oracle=independent(source,'report',args),initial=VM.initialize(p,'report',args),whole=VM.run(p,initial);
    A.equal(whole.output,oracle);
    for(const cut of new Set([1,Math.floor(whole.totalSteps/3),Math.floor(whole.totalSteps/2),whole.totalSteps-1])){
      const prefix=VM.run(p,initial,cut);A.equal(prefix.status,'paused');
      VM.validate(p,prefix.state,'report',args);
      const saved=JSON.parse(JSON.stringify(prefix.state)),top=saved.frames.at(-1);
      const suffix=VM.run(p,saved);A.equal(suffix.output,oracle);
      A.deepEqual(suffix.first,{fn:top.fn,pc:top.pc,op:p.functions[top.fn].code[top.pc][0]});
      A.equal(prefix.executed+suffix.executed,whole.totalSteps);A.equal(suffix.totalSteps,whole.totalSteps);
      checks++;
    }
  }
  A.equal(checks,168);
});
test('short circuit, zero-argument calls, scalar bounds, arithmetic overflow and refusal of unsupported syntax/effects',()=>{
  const s='fn zero()->Int { 9 } fn flag(b:Bool)->Bool { b or 10 / 0 == 0 } fn n(a:Int[-10..10])->Int { let t = if a < 0 { -a } else { a }; zero() + t }';
  const p=VM.compile(s);
  A.equal(VM.run(p,VM.initialize(p,'flag',[true])).output,true);
  A.throws(()=>VM.run(p,VM.initialize(p,'flag',[false])),/division by zero/);
  A.equal(VM.run(p,VM.initialize(p,'n',[-5])).output,14);
  A.throws(()=>VM.initialize(p,'n',[11]),/bounds/);
  const big=VM.compile('fn b(n:Int[9007199254740991..9007199254740991])->Int { n + 1 }');
  A.throws(()=>VM.run(big,VM.initialize(big,'b',[9007199254740991])),/overflow/);
  const bounded=VM.compile('fn b(n:Int[0..2])->Int[0..2] { n+1 }');
  A.throws(()=>VM.run(bounded,VM.initialize(bounded,'b',[2])),/return violates/);
  for(const bad of ['use Clock.now fn h()->Int { now() }','fn k(x:Int)->Int{x}','fn h()->[Int]{[1]}','@max_alloc(0) fn h()->Int{1}','fn h()->Int{let x=1; let y=move x; y}','fn h()->Int{len([1])}'])
    A.throws(()=>VM.compile(bad),Error,bad);
  A.throws(()=>VM.run(VM.compile('fn f(n:Int[0..1])->Int { f(n) }'),{entry:'f',steps:0,frames:[{fn:'f',pc:0,locals:[0],stack:[]}]}),/call stack limit/);
});
test('signed frame binds request, exact source version and code; malformed trusted frames refused before nonce consumption',t=>{
  const d=tmp(t),pair=keys(),other=keys(),r=T.request(source,'report',[6,true],'worker-A'),p=T.pause(source,r,pair.privateKey,25);
  A.ok(p.receipt.frames>=2);
  const reject=(fn,pattern)=>{A.throws(fn,pattern);A.deepEqual(fs.readdirSync(d),[]);};
  reject(()=>T.resume(source,r,other.publicKey,p.text,d),/untrusted signer/);
  reject(()=>T.resume(source+'\n',r,pair.publicKey,p.text,d),/source.*mismatch/);
  reject(()=>T.resume(source,{...r,languageVersion:'0.0.0'},pair.publicKey,p.text,d),/source.*mismatch/);
  reject(()=>T.resume(source,{...r,audience:'worker-B'},pair.publicKey,p.text,d),/request nonce, audience/);
  reject(()=>T.resume(source,{...r,nonce:T.challenge()},pair.publicKey,p.text,d),/request nonce, audience/);
  reject(()=>T.resume(source,{...r,args:[5,true]},pair.publicKey,p.text,d),/request nonce, audience/);
  const untrusted=JSON.parse(p.text);untrusted.payload.state.steps++;reject(()=>T.resume(source,r,pair.publicKey,T.canonical(untrusted),d),/invalid signature/);
  reject(()=>T.resume(source,r,pair.publicKey,p.text.replace(/^\{/,'{"signature":"abc",'),d),/noncanonical or ambiguous/);
  for(const mutator of [v=>v.state.frames.at(-1).pc=9999,v=>v.state.frames.at(-1).stack.push(5),v=>v.state.frames[0].locals[0]=7,v=>v.state.frames.at(-1).locals[0]=19,v=>v.prefix.executed++,v=>v.state.frames[0].fn='toString']){
    reject(()=>T.resume(source,r,pair.publicKey,forged(p.text,pair.privateKey,mutator),d),/invalid|mismatch|shape|continuation/);
  }
  const resumed=T.resume(source,r,pair.publicKey,p.text,d);
  A.equal(resumed.output,independent(source,'report',[6,true]));
  A.deepEqual(resumed.startedAt,p.receipt.next);A.equal(fs.readdirSync(d).length,1);
  A.throws(()=>T.resume(source,r,pair.publicKey,p.text,d),/nonce already consumed/);
});
test('trap in resumed suffix retains nonce claim; source refuses completed or invalid checkpoint',t=>{
  const d=tmp(t),s='fn f(n:Int[0..2])->Int { let x = n-1; 10/x }',pair=keys(),r=T.request(s,'f',[1],'trap');
  A.throws(()=>T.pause(s,r,pair.privateKey,0),/step budget/);
  const p=T.pause(s,r,pair.privateKey,4);
  A.throws(()=>T.resume(s,r,pair.publicKey,p.text,d),/division by zero/);
  A.equal(fs.readdirSync(d).length,1);
  A.throws(()=>T.resume(s,r,pair.publicKey,p.text,d),/nonce already consumed/);
  A.throws(()=>T.pause('fn f()->Int {1}',T.request('fn f()->Int {1}','f',[],'done'),pair.privateKey,9),/not mid-execution/);
});
function processResult(child){return new Promise((resolve,reject)=>{let stdout='',stderr='';child.stdout.on('data',d=>stdout+=d);child.stderr.on('data',d=>stderr+=d);child.on('error',reject);child.on('close',status=>resolve({status,stdout,stderr}));});}
test('two simultaneous destination processes can consume a receiver nonce only once',async t=>{
  const d=tmp(t),ledger=path.join(d,'ledger');fs.mkdirSync(ledger);
  const args=path.join(d,'args'),request=path.join(d,'request'),priv=path.join(d,'private'),pub=path.join(d,'public'),frame=path.join(d,'frame');fs.writeFileSync(args,'[8,true]');
  requireSuccess(call(['keygen',priv,pub]));
  const job=call(['request',example,'report',args,'consumer-W']);A.equal(job.status,0,job.stderr);fs.writeFileSync(request,job.stdout);
  requireSuccess(call(['pause',example,request,'60',priv,frame]));
  const invoke=()=>processResult(spawn(process.execPath,[path.join(root,'iron.js'),'teleport','resume',example,request,pub,frame,ledger],{stdio:['ignore','pipe','pipe']}));
  const runs=await Promise.all([invoke(),invoke()]);
  A.deepEqual(runs.map(r=>r.status).sort(),[0,2]);A.match(runs.find(r=>r.status!==0).stderr,/already consumed/);
  A.equal(JSON.parse(runs.find(r=>r.status===0).stdout).output,independent(source,'report',[8,true]));
  A.equal(fs.readdirSync(ledger).length,1);
});
async function serve(t,cert,key,frame){
  const child=spawn(process.execPath,[path.join(root,'iron.js'),'teleport','serve',frame,cert,key],{stdio:['ignore','pipe','pipe']});t.after(()=>child.kill());
  let stderr='';child.stderr.on('data',b=>stderr+=b);
  const port=await new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error('QUIC server timeout '+stderr)),10000);
    child.stdout.on('data',b=>{text+=b;if(text.includes('\n')){clearTimeout(timer);resolve(Number(text.split('\n')[0]));}});
    child.on('exit',code=>{clearTimeout(timer);reject(Error('QUIC source exited '+code+' '+stderr));});child.on('error',e=>{clearTimeout(timer);reject(e);});});
  A.ok(Number.isInteger(port)&&port>0);return {url:'https://localhost:'+port+'/',child};
}
test('actual HTTP/3 pinned-TLS cross-process continuation with full stack state and exact instruction counts',async t=>{
  const curl=spawnSync('curl',['--version'],{encoding:'utf8'});
  if(curl.status!==0||!/^Features:.*\bHTTP3\b/m.test(curl.stdout)){t.skip('strict HTTP/3 curl unavailable');return;}
  const d=tmp(t),ledger=path.join(d,'ledger');fs.mkdirSync(ledger);
  const probe=spawnSync('cc',['-Wall','-Wextra','-Werror',path.join(root,'src/teleport-http3.c'),'-o',path.join(d,'probe'),'-lssl','-lcrypto'],{encoding:'utf8'});
  if(probe.status!==0){t.skip('OpenSSL QUIC server fixture compiler unavailable');return;}
  const args=path.join(d,'args'),request=path.join(d,'request'),priv=path.join(d,'private'),pub=path.join(d,'public'),frame=path.join(d,'frame'),tlsKey=path.join(d,'tls-key'),cert=path.join(d,'cert');
  fs.writeFileSync(args,'[8,true]');requireSuccess(call(['keygen',priv,pub]));
  const job=call(['request',example,'report',args,'h3-worker']);A.equal(job.status,0,job.stderr);fs.writeFileSync(request,job.stdout);
  const p=VM.compile(source),whole=VM.run(p,VM.initialize(p,'report',[8,true]));
  // Pick an actual mid-call checkpoint immediately before arithmetic, with
  // both live locals and an active operand stack. Don't replay it at receiver.
  let cutoff;
  for(let n=20;n<whole.totalSteps-5;n++){
    const v=VM.run(p,VM.initialize(p,'report',[8,true]),n);
    const top=v.state.frames.at(-1);
    if(v.state.frames.length>=4&&top.stack.length>=2&&p.functions[top.fn].code[top.pc][0]==='binary'&&v.state.frames.some(f=>f.locals.some((x,i)=>x!==null&&i>=p.functions[f.fn].args.length))){cutoff=n;break;}
  }
  A.ok(cutoff);
  const paused=requireSuccess(call(['pause',example,request,String(cutoff),priv,frame]));
  A.ok(paused.frames>=4);A.equal(paused.next.op,'binary');
  const x=spawnSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1','-keyout',tlsKey,'-out',cert],{encoding:'utf8'});A.equal(x.status,0,x.stderr);
  const server=await serve(t,cert,tlsKey,frame);
  const out=requireSuccess(call(['receive',example,request,pub,server.url,cert,ledger]));
  A.notEqual(out.producerPid,out.receiverPid);A.equal(out.producerPid,paused.producerPid);
  A.deepEqual(out.transport,{protocol:'HTTP/3',tlsVerified:true,pinnedAddress:'127.0.0.1',tcpFallback:false});
  A.deepEqual(out.startedAt,paused.next);A.equal(out.frameSha256,paused.frameSha256);
  A.equal(out.output,independent(source,'report',[8,true]));A.equal(out.output,whole.output);
  A.equal(out.prefixSteps+out.executedAfterResume,whole.totalSteps);A.equal(out.totalSteps,whole.totalSteps);A.equal(out.replayedPrefix,false);A.equal(out.liveEffects,0);
  const state=JSON.parse(read(frame)).payload.state;
  A.equal(state.frames.length,paused.frames);A.ok(state.frames.at(-1).stack.length>=2);
  A.equal(fs.readdirSync(ledger).length,1);
  const repeat=await serve(t,cert,tlsKey,frame),denied=call(['receive',example,request,pub,repeat.url,cert,ledger]);
  A.equal(denied.status,2,denied.stderr);A.match(denied.stderr,/nonce already consumed/);
  if(process.env.IRON_TELEPORT_EVIDENCE){
    fs.writeFileSync(process.env.IRON_TELEPORT_EVIDENCE,JSON.stringify({status:'pass',source:'examples/ascension/teleport.iron',sourceSha256:out.sourceSha256,paused,receiver:out,independentIronOutput:whole.output,independentTotalVmSteps:whole.totalSteps,activeFramesAtPause:state.frames.length,operandCount:state.frames.at(-1).stack.length,repeatRejected:true,sameMachine:true},null,2)+'\n');
  }
});
