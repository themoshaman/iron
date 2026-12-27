'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),cli=path.join(root,'iron.js');
function run(args,expected=0){const r=cp.spawnSync(process.execPath,[cli,...args],{cwd:root,encoding:'utf8',timeout:90000});assert.equal(r.status,expected,r.stderr||r.stdout);return r.stdout;}
const json=(args,expected=0)=>JSON.parse(run(args,expected));
test('Orbit historical v0.7 signed evidence is retained but v0.11 refuses stale toolchain provenance',{skip:process.platform!=='linux'||process.arch!=='x64'},()=>{
  const bundle='evidence/orbit/rtx-pipeline',pub='evidence/orbit/rtx-pipeline-public.pem';
  const request='2404c718f98c30f5f5be097785775be2f7aa7ea24ea43d0da015695c2ea90b05',receipt='10206ac0ea17b91c2d20577be5b55995d424b5c40382c3f78e2b4cd28a341887';
  const r=cp.spawnSync(process.execPath,[cli,'orbit','verify',bundle,pub,request,receipt],{cwd:root,encoding:'utf8',timeout:90000});
  assert.equal(r.status,1);assert.match(r.stderr,/Exact regenerated native trap ELF\/manifest mismatch/);
  assert.equal(require('node:crypto').createHash('sha256').update(fs.readFileSync(path.join(root,bundle,'pipeline-manifest.json'))).digest('hex'),'95aea24e3b533eda7fd91dd12154816d7c6692f56371eee213df274dd586cdce');
  run(['orbit','verify',bundle,pub,request,'0'.repeat(64)],1);
});
test('fresh v0.11 verified sandbox trap reproduces exact Quest-compatible 206 wire bytes',{skip:process.platform!=='linux'||process.arch!=='x64'},t=>{
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-foundry-orbit-cli-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  const source='examples/contracts/rate.iron',target=path.join(d,'new');
  const issued=json(['sandbox-trap',source,'-o',target]),b=path.join(target,issued.files[0]);
  const v=json(['verify-trap',b,'--source',source]);assert.equal(v.status,'verified');
  const r=json(['run-trap',b,'0','0','--source',source],70);assert.equal(r.status,'trap');assert.equal(r.traceBytes,206);
  assert.deepEqual(Buffer.from(r.stderr),fs.readFileSync(path.join(root,'evidence/native/failure.irontrace')));
});
test('explicit full compiler check exposes the IRON-authored pass from typed effect graph',()=>{
  const r=json(['check','examples/effects.iron','--full','--json']);assert.equal(r.status,'checked');
  assert.equal(r.effectPass.engine,'IRON');assert.equal(r.effectPass.validatedAgainst,'host-fixed-point');
  assert.deepEqual(r.effects.sample,['Clock','Compute.Gpu','Random']);
});
