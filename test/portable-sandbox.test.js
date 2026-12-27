'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const S=require('../src/portable-sandbox');
const source=fs.readFileSync(path.join(__dirname,'../examples/proof-binary.iron'),'utf8');
test('portable sandbox validates fixed input, expected IRON result and rejects unsupported targets before building',()=>{
  a.deepEqual(S.calc(source,5),{name:'iron_score',value:5,expected:28});
  a.throws(()=>S.calc(source,-1),/outside certified domain/);
  a.throws(()=>S.issue(source,'ios',5),/Choose windows or macos/);
  a.throws(()=>S.calc('use Fs.read emit read("x")',5));
});
test('portable sandbox binary tampering and invalid expected source refused before compiler invocation',()=>{
  const b=Buffer.from('test');
  const m={format:'IRON-SELF-SANDBOX/1',target:'windows',source, binarySha256:crypto.createHash('sha256').update(b).digest('hex')};
  a.throws(()=>S.verify(Buffer.concat([b,Buffer.from('!')]),m),/hash mismatch/);
  a.throws(()=>S.verify(b,m,source+' '),/expected source mismatch/);
  a.throws(()=>S.verify(b,{...m,target:'ios'}),/Malformed/);
});
for(const target of ['windows','macos'])test('genuine '+target+' native sandbox compiled and exact rebuild verified',{skip:!process.env.IRON_ZIG},()=>{
 const x=S.issue(source,target,5);
 a.equal(x.manifest.expected,28);
 a.equal(x.manifest.certificate.proof.result,'unsat');
 a.equal(x.manifest.target,target);
 a.equal(S.verify(x.binary,x.manifest,source).status,'verified-rebuild');
 const altered=Buffer.from(x.binary);altered[altered.length-1]^=1;
 a.throws(()=>S.verify(altered,x.manifest,source),/hash mismatch/);
});
