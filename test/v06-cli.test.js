'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),cli=path.join(root,'iron.js');
function run(args,expected=0){const r=cp.spawnSync(process.execPath,[cli,...args],{cwd:root,encoding:'utf8',timeout:90000});assert.equal(r.status,expected,r.stderr||r.stdout);return r.stdout;}
function read(args,expected=0){return JSON.parse(run(args,expected));}
function temporary(t){const p=fs.mkdtempSync(path.join(os.tmpdir(),'iron-v06-cli-'));t.after(()=>fs.rmSync(p,{recursive:true,force:true}));return p;}
test('v0.6 verified native sandbox command, verified execution, kernel self-test',{skip:process.platform!=='linux'||process.arch!=='x64'},t=>{
  const p=path.join(temporary(t),'native'),source='examples/proof-binary.iron';
  assert.equal(read(['sandbox-native',source,'-o',p]).status,'issued');
  const bin=path.join(p,'kernel.sandbox.elf');
  assert.equal(read(['verify-native',bin,'--source',source]).status,'verified');
  assert.equal(read(['run-native',bin,'5','--source',source]).stdout,'28\n');
  const control=read(['run-native',bin,'--self-test','--source',source]);
  assert.equal(control.status,'ok');assert.match(control.stdout,/getpid\/openat\/socket\/write\(fd=9\) denied EPERM/);
});
test('v0.6 CLI signs, verifies without job reexecution, consumes nonce, denies altered output',t=>{
  const p=temporary(t),pair=crypto.generateKeyPairSync('ed25519');
  const priv=path.join(p,'private.pem'),pub=path.join(p,'public.pem'),ctx=path.join(p,'context.json'),out=path.join(p,'run.json'),proofdir=path.join(p,'proof'),ledger=path.join(p,'ledger');
  fs.writeFileSync(priv,pair.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600});
  fs.writeFileSync(pub,pair.publicKey.export({type:'spki',format:'pem'}));
  fs.writeFileSync(ctx,JSON.stringify({audience:'test-verifier',jobId:'test-job',challenge:read(['receipt','challenge']).challenge}));
  fs.mkdirSync(ledger);
  read(['certify','examples/proof-binary.iron','-o',proofdir]);
  const bin=path.join(proofdir,'kernel.wasm'),proof=path.join(proofdir,'kernel.ironproof.json');
  assert.equal(read(['receipt','run',bin,proof,'5',ctx,priv,'-o',out]).output,28);
  const result=read(['receipt','verify',out,bin,proof,'5','28',ctx,pub,'--ledger',ledger]);
  assert.equal(result.proofRechecked,true);assert.equal(result.jobReexecuted,false);
  run(['receipt','verify',out,bin,proof,'5','28',ctx,pub,'--ledger',ledger],2);
  run(['receipt','verify',out,bin,proof,'5','29',ctx,pub],2);
});
test('v0.6 CPU-small auto route avoids GPU probe and matches scalar math',()=>{
  const r=read(['auto','examples/auto-dispatch/score.iron','--input','examples/auto-dispatch/small.json','--workers','4']);
  const xs=JSON.parse(fs.readFileSync(path.join(root,'examples/auto-dispatch/small.json'))).rows;
  assert.equal(r.dispatch.selectedBackend,'cpu');assert.equal(r.dispatch.gpuAttempted,false);assert.deepEqual(r.output,[xs.map(x=>x*x+3)]);
});
