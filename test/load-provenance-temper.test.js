'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:crypto'),S=require('node:child_process'),VM=require('node:vm');
const root=P.resolve(__dirname,'..');
const files=['src/verify-forge.js','src/proof-binary.js','src/run-receipt.js','src/backend.js','src/selfhost-backend.js','src/selfhost-parser.js','src/iron.js','src/checks.js','src/complexity.js','src/effect-pass.js','std/effects.iron','std/selfhost-wasm.iron','std/selfhost-kernel-parser.iron','verification/ownership.py','package.json'];
function fixture(t){const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-temper-load-identity-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));for(const f of files){const q=P.join(d,f);F.mkdirSync(P.dirname(q),{recursive:true});F.copyFileSync(P.join(root,f),q);}return d;}
test('compiler preloaded before verifier import refuses earlier false promotion',t=>{
 const d=fixture(t),I=require(P.join(d,'src/iron')),compiler=P.join(d,'src/iron.js');
 const before=F.readFileSync(compiler,'utf8'),after=before.replace("case 'literal': return n.value;","case 'literal': return typeof n.value==='boolean'?!n.value:n.value;");
 A.notEqual(before,after);A.equal(I.loadedSourceSha256,C.createHash('sha256').update(before).digest('hex'));F.writeFileSync(compiler,after);
 const V=require(P.join(d,'src/verify-forge')),source='verify "actual" {true}',cacheDir=P.join(d,'cache');
 A.throws(()=>V.verify(source,{cacheDir}),/TCB changed before verifier import; restart/);A.equal(F.existsSync(cacheDir),false);
 const fresh=S.spawnSync(process.execPath,['-e','const V=require(process.argv[1]);const r=V.verify(process.argv[2],{cacheDir:process.argv[3]});console.log(JSON.stringify({status:r.status,cache:r.tests.cache}))',P.join(d,'src/verify-forge'),source,cacheDir],{encoding:'utf8'});
 A.equal(fresh.status,0,fresh.stderr);A.deepEqual(JSON.parse(fresh.stdout),{status:'failed',cache:'miss'});
});
test('transitive checker preloaded independently before compiler/verifier import is rejected',t=>{
 const d=fixture(t),checker=P.join(d,'src/checks.js');require(checker);F.appendFileSync(checker,'\n// synthetic changed checker identity\n');
 const V=require(P.join(d,'src/verify-forge')),cacheDir=P.join(d,'cache');
 A.throws(()=>V.verify('verify "actual" {true}',{cacheDir}),/TCB changed before verifier import; restart/);A.equal(F.existsSync(cacheDir),false);
});
test('backend preloaded before proof import refuses issue after on-disk edit',t=>{
 const d=fixture(t),backend=P.join(d,'src/backend.js');require(backend);F.appendFileSync(backend,'\n// synthetic changed backend identity\n');
 const X=require(P.join(d,'src/proof-binary'));
 A.throws(()=>X.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed before proof import; restart/);
});
test('Node identities are exact immutable and nonenumerable; browser UMD remains operational',()=>{
 for(const name of ['iron','checks','complexity','effect-pass','backend','selfhost-backend','selfhost-parser']){
  const p=P.join(root,'src',name+'.js'),m=require(p),identity=Object.getOwnPropertyDescriptor(m,'loadedSourceSha256');
  A.equal(identity.value,C.createHash('sha256').update(F.readFileSync(p)).digest('hex'));A.equal(identity.enumerable,false);A.equal(identity.writable,false);A.equal(identity.configurable,false);
 }
 const sandbox=VM.createContext({});for(const name of ['complexity','checks','iron'])VM.runInContext(F.readFileSync(P.join(root,'src',name+'.js'),'utf8'),sandbox);
 A.equal(sandbox.Iron.loadedSourceSha256,undefined);A.equal(sandbox.IronChecks.loadedSourceSha256,undefined);A.equal(sandbox.IronComplexity.loadedSourceSha256,undefined);
 A.equal(sandbox.Iron.execute('emit 2+3').status,'ok');A.equal(sandbox.Iron.execute('emit 2+3').output[0],5);
});
