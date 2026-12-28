'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:crypto');
test('proof and receipt refuse a stale loaded compiler after an on-disk TCB change',t=>{
 const root=P.resolve(__dirname,'..'),d=F.mkdtempSync(P.join(O.tmpdir(),'iron-temper-proof-guard-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));
 for(const f of ['src/proof-binary.js','src/run-receipt.js','src/backend.js','src/selfhost-backend.js','src/selfhost-parser.js','src/iron.js','src/checks.js','src/complexity.js','src/effect-pass.js','src/effect-sparse-pass.js','src/bootstrap-guest.js','src/type-pass.js','src/lexer-pass.js','src/parser-pass.js','src/refinement-pass.js','src/resolver-pass.js','src/ownership-pass.js','src/global-pass.js','src/bootstrap-normal-guest.js','std/parser-pass.iron','std/refinement-pass.iron','std/resolver.iron','std/ownership-pass.iron','std/global-pass.iron','evidence/temper/bootstrap-fixed-point/stage2.wasm','std/effects.iron','std/effects-sparse.iron','std/type-pass.iron','std/lexer-pass.iron','std/lexer-wasm.iron','std/selfhost-wasm.iron','std/selfhost-kernel-parser.iron','verification/ownership.py','package.json']){const q=P.join(d,f);F.mkdirSync(P.dirname(q),{recursive:true});F.copyFileSync(P.join(root,f),q);}
 const X=require(P.join(d,'src/proof-binary')),R=require(P.join(d,'src/run-receipt')),source='kernel score(x:Int[0..4])->Int{x+1}';
 const a=X.issue(source),proof=Buffer.from(JSON.stringify(a.certificate)),keys=C.generateKeyPairSync('ed25519'),ctx={audience:'synthetic-verifier',jobId:'synthetic',challenge:'1'.repeat(64)};
 const run=R.run(a.binary,proof,2,ctx,keys.privateKey);A.equal(run.output,3);
 const compiler=P.join(d,'src/iron.js'),before=F.readFileSync(compiler,'utf8'),after=before.replace('const program = lexical?new Parser(lexical.tokens).program():reparse(source,previous);',"if(source.includes('kernel score('))throw Error('synthetic updated compiler refusal');\n    const program = lexical?new Parser(lexical.tokens).program():reparse(source,previous);");
 A.notEqual(after,before);F.writeFileSync(compiler,after);
 const refusal=/Loaded proof compiler\/verifier changed; restart/;
 A.throws(()=>X.issue(source),refusal);
 A.throws(()=>X.verify(a.binary,a.certificate),refusal);
 A.throws(()=>R.run(a.binary,proof,2,ctx,keys.privateKey),refusal);
 A.throws(()=>R.verifyArtifacts(run.receipt,keys.publicKey,{binary:a.binary,proofBytes:proof,input:2,output:3,effectLog:[],context:ctx}),refusal);
 // Signature-only validation is still an explicit authenticated historical assertion.
 const expected=R.expectedRun(a.binary,proof,2,3,[],ctx);A.equal(R.verify(run.receipt,keys.publicKey,expected).status,'signature-verified');
});
