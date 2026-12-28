'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:crypto'),S=require('node:child_process'),VM=require('node:vm');
const root=P.resolve(__dirname,'..');
const files=['src/verify-forge.js','src/proof-binary.js','src/run-receipt.js','src/backend.js','src/selfhost-backend.js','src/selfhost-parser.js','src/iron.js','src/checks.js','src/complexity.js','src/effect-pass.js','src/effect-sparse-pass.js','src/bootstrap-guest.js','src/type-pass.js','src/lexer-pass.js','src/parser-pass.js','src/refinement-pass.js','src/resolver-pass.js','src/ownership-pass.js','src/global-pass.js','src/bootstrap-normal-guest.js','std/parser-pass.iron','std/refinement-pass.iron','std/resolver.iron','std/ownership-pass.iron','std/global-pass.iron','evidence/temper/bootstrap-fixed-point/stage2.wasm','std/effects.iron','std/effects-sparse.iron','std/type-pass.iron','std/lexer-pass.iron','std/lexer-wasm.iron','std/selfhost-wasm.iron','std/selfhost-kernel-parser.iron','verification/ownership.py','package.json'];
function fixture(t){const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-temper-load-identity-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));for(const f of files){const q=P.join(d,f);F.mkdirSync(P.dirname(q),{recursive:true});F.copyFileSync(P.join(root,f),q);}return d;}
test('compiler preloaded before verifier import refuses earlier false promotion',t=>{
 const d=fixture(t),I=require(P.join(d,'src/iron')),compiler=P.join(d,'src/iron.js');
 const before=F.readFileSync(compiler,'utf8'),after=before.replace("case 'literal': return n.value;","case 'literal': return typeof n.value==='boolean'?!n.value:n.value;");
 A.notEqual(before,after);A.equal(I.loadedSourceSha256,C.createHash('sha256').update(before).digest('hex'));F.writeFileSync(compiler,after);
 const V=require(P.join(d,'src/verify-forge')),source='verify "actual" {true}',cacheDir=P.join(d,'cache');
 A.throws(()=>V.verify(source,{cacheDir}),/TCB changed before verifier import; restart/);A.equal(F.existsSync(cacheDir),false);
 const fresh=S.spawnSync(process.execPath,['-e','const V=require(process.argv[1]);const r=V.verify(process.argv[2],{cacheDir:process.argv[3]});console.log(JSON.stringify({status:r.status,cache:r.tests.cache,error:r.tests.report.error?.code}))',P.join(d,'src/verify-forge'),source,cacheDir],{encoding:'utf8'});
 // The expanded self-hosted parser catches the planted evaluator mutation even before verification.
 A.equal(fresh.status,0,fresh.stderr);A.deepEqual(JSON.parse(fresh.stdout),{status:'error',cache:'not-cacheable',error:'PARSE_PASS'});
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
 for(const name of ['iron','checks','complexity','effect-pass','effect-sparse-pass','bootstrap-guest','type-pass','lexer-pass','parser-pass','refinement-pass','resolver-pass','ownership-pass','global-pass','bootstrap-normal-guest','backend','selfhost-backend','selfhost-parser']){
  const p=P.join(root,'src',name+'.js'),m=require(p),identity=Object.getOwnPropertyDescriptor(m,'loadedSourceSha256');
  A.equal(identity.value,C.createHash('sha256').update(F.readFileSync(p)).digest('hex'));A.equal(identity.enumerable,false);A.equal(identity.writable,false);A.equal(identity.configurable,false);
 }
 const sandbox=VM.createContext({});for(const name of ['complexity','checks','iron'])VM.runInContext(F.readFileSync(P.join(root,'src',name+'.js'),'utf8'),sandbox);
 A.equal(sandbox.Iron.loadedSourceSha256,undefined);A.equal(sandbox.IronChecks.loadedSourceSha256,undefined);A.equal(sandbox.IronComplexity.loadedSourceSha256,undefined);
 A.equal(sandbox.Iron.execute('emit 2+3').status,'ok');A.equal(sandbox.Iron.execute('emit 2+3').output[0],5);
});

test('preloaded guest type bridge changes and guest source changes cannot bless stale compiler evidence',t=>{
 const d=fixture(t),bridge=P.join(d,'src/type-pass.js');
 require(bridge);F.appendFileSync(bridge,'\n// synthetic changed type pass bridge identity\n');
 const V=require(P.join(d,'src/verify-forge')),X=require(P.join(d,'src/proof-binary'));
 const cacheDir=P.join(d,'cache');
 A.throws(()=>V.verify('emit 1+2',{cacheDir,testMode:'run'}),/TCB changed before verifier import; restart/);
 A.equal(F.existsSync(cacheDir),false);
 A.throws(()=>X.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed before proof import; restart/);
 const d2=fixture(t),v2=require(P.join(d2,'src/verify-forge')),x2=require(P.join(d2,'src/proof-binary')),guest=P.join(d2,'std/type-pass.iron');
 F.appendFileSync(guest,'\n# synthetic changed guest type source identity\n');
 A.throws(()=>v2.verify('emit 1+2',{testMode:'run'}),/TCB changed; restart/);
 A.throws(()=>x2.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed; restart/);
});

test('preloaded guest lexer bridge and changed lexical source cannot bless stale evidence',t=>{
 const d=fixture(t),bridge=P.join(d,'src/lexer-pass.js');
 require(bridge);F.appendFileSync(bridge,'\n// synthetic changed lexical bridge identity\n');
 const V=require(P.join(d,'src/verify-forge')),X=require(P.join(d,'src/proof-binary')),cacheDir=P.join(d,'cache');
 A.throws(()=>V.verify('emit 1+2',{cacheDir,testMode:'run'}),/TCB changed before verifier import; restart/);
 A.equal(F.existsSync(cacheDir),false);
 A.throws(()=>X.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed before proof import; restart/);
 const d2=fixture(t),v2=require(P.join(d2,'src/verify-forge')),x2=require(P.join(d2,'src/proof-binary')),guest=P.join(d2,'std/lexer-pass.iron');
 F.appendFileSync(guest,'\n# synthetic changed lexical source identity\n');
 A.throws(()=>v2.verify('emit 1+2',{testMode:'run'}),/TCB changed; restart/);
 A.throws(()=>x2.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed; restart/);
});

test('resolver guest, bridge, loader and pinned scalar compiler cannot bless stale proof or test cache',t=>{
 const source='fn f(x:Int)->Int{x+1} emit f(2)';
 for(const name of ['src/resolver-pass.js','src/ownership-pass.js','src/global-pass.js','src/bootstrap-normal-guest.js','src/effect-sparse-pass.js','src/bootstrap-guest.js']){
  const d=fixture(t),file=P.join(d,name);require(file);F.appendFileSync(file,'\n// synthetic changed resolver implementation\n');
  const V=require(P.join(d,'src/verify-forge')),X=require(P.join(d,'src/proof-binary')),cacheDir=P.join(d,'cache');
  A.throws(()=>V.verify(source,{cacheDir,testMode:'run'}),/TCB changed before verifier import; restart/);A.equal(F.existsSync(cacheDir),false);
  A.throws(()=>X.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed before proof import; restart/);
 }
 for(const name of ['std/resolver.iron','std/ownership-pass.iron','std/global-pass.iron','std/effects-sparse.iron','std/lexer-wasm.iron','evidence/temper/bootstrap-fixed-point/stage2.wasm']){
  const d=fixture(t),V=require(P.join(d,'src/verify-forge')),X=require(P.join(d,'src/proof-binary')),file=P.join(d,name),cacheDir=P.join(d,'cache');
  F.appendFileSync(file,'\n# synthetic changed guest resource\n');
  A.throws(()=>V.verify(source,{cacheDir,testMode:'run'}),/TCB changed; restart/);A.equal(F.existsSync(cacheDir),false);
  A.throws(()=>X.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed; restart/);
 }
});

test('preloaded guest parser bridge and changed grammar cannot bless stale evidence',t=>{
 const d=fixture(t),bridge=P.join(d,'src/parser-pass.js');
 require(bridge);F.appendFileSync(bridge,'\n// synthetic changed parser bridge identity\n');
 const V=require(P.join(d,'src/verify-forge')),X=require(P.join(d,'src/proof-binary')),cacheDir=P.join(d,'cache');
 A.throws(()=>V.verify('emit 1+2',{cacheDir,testMode:'run'}),/TCB changed before verifier import; restart/);
 A.equal(F.existsSync(cacheDir),false);
 A.throws(()=>X.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed before proof import; restart/);
 const d2=fixture(t),v2=require(P.join(d2,'src/verify-forge')),x2=require(P.join(d2,'src/proof-binary')),guest=P.join(d2,'std/parser-pass.iron');
 F.appendFileSync(guest,'\n# synthetic changed grammar source identity\n');
 A.throws(()=>v2.verify('emit 1+2',{testMode:'run'}),/TCB changed; restart/);
 A.throws(()=>x2.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed; restart/);
});

test('preloaded refinement bridge and changed interval source cannot bless stale evidence',t=>{
 const d=fixture(t),bridge=P.join(d,'src/refinement-pass.js');require(bridge);F.appendFileSync(bridge,'\n// synthetic changed refinement bridge identity\n');
 const V=require(P.join(d,'src/verify-forge')),X=require(P.join(d,'src/proof-binary')),cacheDir=P.join(d,'cache');
 A.throws(()=>V.verify('emit 1+2',{cacheDir,testMode:'run'}),/TCB changed before verifier import; restart/);
 A.equal(F.existsSync(cacheDir),false);
 A.throws(()=>X.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed before proof import; restart/);
 const d2=fixture(t),v2=require(P.join(d2,'src/verify-forge')),x2=require(P.join(d2,'src/proof-binary')),guest=P.join(d2,'std/refinement-pass.iron');
 F.appendFileSync(guest,'\n# synthetic changed interval guest identity\n');
 A.throws(()=>v2.verify('emit 1+2',{testMode:'run'}),/TCB changed; restart/);
 A.throws(()=>x2.issue('kernel score(x:Int[0..4])->Int{x+1}'),/Loaded proof compiler\/verifier changed; restart/);
});
