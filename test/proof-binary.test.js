'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const proof=require('../src/proof-binary');
const B=require('../src/backend');
const source='@max_alloc(0) @no_blocking_io kernel score(x:Int[0..1024])->Int ensure output>=0{x*x+3}';
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const sample=()=>proof.issue(source);
const clone=o=>JSON.parse(JSON.stringify(o));
test('issued WASM exact-byte witness, solver claims, budgets and permission tree',()=>{
  const {binary,certificate}=sample();
  assert.ok(binary.equals(B.build(source,'wasm')));
  assert.equal(certificate.binarySha256,sha(binary));
  assert.equal(certificate.sourceSha256,sha(source));
  assert.equal(certificate.proof.engine,'Z3');
  assert.equal(certificate.proof.result,'unsat');
  assert.equal(certificate.proof.querySha256,sha(certificate.proof.query));
  assert.equal(certificate.proof.obligations,6);
  assert.deepEqual(certificate.claims.inputRange,[0,1024]);
  assert.deepEqual(certificate.claims.outputRange,[3,1048579]);
  assert.equal(certificate.claims.sourceAllocationConstructionsUpperBound,0);
  assert.deepEqual(certificate.claims.declaredBudgets,{max_alloc:0,no_blocking_io:true});
  assert.equal(certificate.claims.excludesHostEffects,true);
  assert.equal(certificate.claims.guestLinearMemoryAbsent,true);
  assert.equal(certificate.claims.nativeSafetyCertified,false);
  assert.deepEqual(certificate.permissionTree.root,{capabilities:[],dependencies:[]});
  const verified=proof.verify(binary,certificate,source);
  assert.equal(verified.status,'verified');assert.equal(verified.solver.result,'unsat');
  const mod=new WebAssembly.Module(binary);
  assert.deepEqual(WebAssembly.Module.imports(mod),[]);
  const w=new WebAssembly.Instance(mod).exports.iron_score;
  for(let n=0;n<=1024;n++)assert.equal(w(n),n*n+3);
  for(const n of [-1,1025,-2147483648,2147483647])assert.equal(w(n),-2147483648);
});
test('signed and unary arithmetic, deterministic issue, order-independent JSON object keys',()=>{
  const code='kernel score(x:Int[-40..30])->Int{-x-7}';
  const a=proof.issue(code),b=proof.issue(code);
  assert.ok(a.binary.equals(b.binary));
  assert.deepEqual(a.certificate,b.certificate);
  const reordered=Object.fromEntries(Object.entries(a.certificate).reverse());
  assert.equal(proof.verify(a.binary,reordered).status,'verified');
  const w=new WebAssembly.Instance(new WebAssembly.Module(a.binary)).exports.iron_score;
  for(let n=-40;n<=30;n++)assert.equal(w(n),-n-7);
});
test('certificate cannot bless modified bytes even with attacker-recomputed artifact hash',()=>{
  const {binary,certificate}=sample();
  const changed=Buffer.from(binary);changed[changed.length-1]^=1;
  assert.throws(()=>proof.verify(changed,certificate),/Binary hash or length mismatch/);
  const recert=clone(certificate);recert.binarySha256=sha(changed);
  assert.throws(()=>proof.verify(changed,recert),/independent exact bytecode witness/);
  const different=B.build('kernel score(x:Int[0..1024])->Int{x+3}','wasm');
  recert.binarySha256=sha(different);recert.binaryBytes=different.length;
  assert.throws(()=>proof.verify(different,recert),/independent exact bytecode witness/);
});
test('source, claims, provenance, proof query and permissions all fail closed when forged',()=>{
  const {binary,certificate}=sample();
  const bad=clone(certificate);bad.source+='\n# modified';
  assert.throws(()=>proof.verify(binary,bad),/Source hash mismatch/);
  bad.sourceSha256=sha(bad.source);
  assert.throws(()=>proof.verify(binary,bad,source),/Expected source mismatch/);
  // Comment-only change plus a new SHA is itself a legitimate source variant.
  // Supplying the expected source distinguishes that variant. A semantic
  // source change, even with a refreshed hash, cannot match the old bytes.
  bad.source=source.replace('x*x+3','x*x+4');bad.sourceSha256=sha(bad.source);
  assert.throws(()=>proof.verify(binary,bad),/independent exact bytecode witness/);
  for(const alter of [
    c=>{c.claims.guestLinearMemoryAbsent=false;},
    c=>{c.claims.nativeSafetyCertified=true;},
    c=>{c.claims.sourceAllocationConstructionsUpperBound=999;},
    c=>{c.permissionTree.root.capabilities=['Net'];},
    c=>{c.proof.result='sat';},
    c=>{c.proof.query='(check-sat)';c.proof.querySha256=sha(c.proof.query);},
    c=>{c.trust.signature=true;},
    c=>{c.extras={allow:true};}
  ]){const p=clone(certificate);alter(p);assert.throws(()=>proof.verify(binary,p),/Certificate claims do not match/);}
  const p=clone(certificate);p.tooling['iron.js']='0'.repeat(64);
  assert.throws(()=>proof.verify(binary,p),/Local compiler or verifier digest mismatch/);
});
test('unsupported source/native binaries, unsafe arithmetic and false postconditions cannot obtain certificate',()=>{
  for(const code of [
    'use Clock.now kernel score(x:Int[0..1])->Int{x}',
    'fn score(x:Int[0..1])->Int{x}',
    'kernel a(x:Int[0..1])->Int{x} kernel b(x:Int[0..1])->Int{x}',
    'kernel score(x:Int[0..50000])->Int{x*x}',
    'kernel score(x:Int[0..8])->Int ensure output>10{x}',
    'kernel score(x:Int[0..8])->Int{x/2}'
  ])assert.throws(()=>proof.issue(code));
  const {certificate}=sample(),unknown=Buffer.from([0x7f,69,76,70,2,1,1]);
  certificate.binarySha256=sha(unknown);certificate.binaryBytes=unknown.length;
  assert.throws(()=>proof.verify(unknown,certificate),/independent exact bytecode witness/);
});
test('solver unavailable is not silently treated as passing',()=>{
  const before=process.env.IRON_PYTHON;
  try{
    process.env.IRON_PYTHON='/nonexistent/iron-proof-solver';
    assert.throws(()=>proof.issue(source),/Z3 verifier unavailable or failed/);
  }finally{
    if(before===undefined)delete process.env.IRON_PYTHON;
    else process.env.IRON_PYTHON=before;
  }
});
test('write and verifyFiles use actual fresh binary and certificate files, refuse overwrite',()=>{
  const parent=fs.mkdtempSync(path.join(os.tmpdir(),'iron-proof-test-'));
  try{
    const dest=path.join(parent,'release'),src=path.join(parent,'input.iron');fs.writeFileSync(src,source);
    const receipt=proof.write(source,dest);
    assert.equal(receipt.status,'issued');
    const binary=path.join(dest,'kernel.wasm'),certificate=path.join(dest,'kernel.ironproof.json');
    assert.equal(proof.verifyFiles(binary,certificate,src).status,'verified');
    assert.throws(()=>proof.write(source,dest),/Choose a new certificate directory/);
    fs.writeFileSync(src,source.replace('x*x+3','x*x+4'));
    assert.throws(()=>proof.verifyFiles(binary,certificate,src),/Expected source mismatch/);
    const bad=JSON.parse(fs.readFileSync(certificate));bad.permissionTree.root.capabilities=['Fs'];
    fs.writeFileSync(certificate,JSON.stringify(bad));
    assert.throws(()=>proof.verifyFiles(binary,certificate),/Certificate claims do not match/);
  }finally{fs.rmSync(parent,{recursive:true,force:true});}
});
