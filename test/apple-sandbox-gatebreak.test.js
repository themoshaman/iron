'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const A=require('../src/apple-sandbox'),root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'examples/proof-binary.iron'),'utf8');
const available=process.env.IRON_ZIG&&fs.existsSync(process.env.IRON_ZIG);
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
test('actual Apple ARM64 native target recompiles exactly; old source and witness remain pinned; runtime claim withheld',{skip:!available},()=>{
 const a=A.issue(source,5),b=A.issue(source,5);
 assert.ok(a.binary.equals(b.binary));assert.deepEqual(a.manifest,b.manifest);
 assert.equal(a.manifest.machO.format,'Mach-O');assert.equal(a.manifest.machO.arch,'arm64');
 assert.equal(a.manifest.machO.platform,'macOS');assert.equal(a.manifest.machO.filetype,'MH_EXECUTE');
 assert.ok(a.manifest.machO.codeSignatureRegion);assert.equal(a.manifest.machO.nativeSignatureVerified,false);
 assert.equal(a.manifest.expected,28);assert.equal(a.manifest.binarySha256,sha(a.binary));
 assert.equal(a.manifest.sourceSha256,sha(source));assert.equal(a.manifest.certificate.proof.result,'unsat');assert.equal(a.manifest.certificate.proof.engine,'Z3');
 assert.equal(a.manifest.controls.length,6);assert.equal(a.manifest.claims.enforcement,'runtime-unobserved');
 const v=A.verify(a.binary,a.manifest,source);assert.equal(v.nativeEnforcementObserved,false);
 const corrupt=Buffer.from(a.binary);corrupt[corrupt.length-1]^=1;
 assert.throws(()=>A.verify(corrupt,a.manifest,source),/artifact mismatch/);
 const m={...a.manifest,claims:{...a.manifest.claims,enforcement:'runtime-observed'}};
 assert.throws(()=>A.verify(a.binary,m,source),/regenerated binary\/manifest mismatch/);
 assert.throws(()=>A.verify(a.binary,a.manifest,source+'\n'),/expected source mismatch/);
});
test('Mach-O inspector rejects non-Apple, wrong CPU, wrong filetype and malformed load commands',()=>{
 assert.throws(()=>A.inspectMachO(Buffer.alloc(32)),/Mach-O/);
 const h=Buffer.alloc(40);h.writeUInt32LE(0xfeedfacf,0);h.writeUInt32LE(7,4);h.writeUInt32LE(2,12);h.writeUInt32LE(1,16);h.writeUInt32LE(8,20);
 assert.throws(()=>A.inspectMachO(h),/ARM64 executable/);h.writeUInt32LE(0x0100000c,4);h.writeUInt32LE(1,12);
 assert.throws(()=>A.inspectMachO(h),/ARM64 executable/);h.writeUInt32LE(2,12);h.writeUInt32LE(0x32,32);h.writeUInt32LE(8,36);
 assert.throws(()=>A.inspectMachO(h),/build-version/);
});
test('native receipt validator rejects simulated/malformed denial, bad expected result, missing positive controls; loopback driver observes actual test connection',()=>{
 const py=require('../src/import-c').python,code=`
import sys,importlib.util,json,socket,time
sp=importlib.util.spec_from_file_location('apple',sys.argv[1]);m=importlib.util.module_from_spec(sp);sp.loader.exec_module(m)
base={'status':'control-pass','kernelExecuted':False,'closedExtraFDs':True,**{k:0 for k in m.PROBES}}
yes={'status':'sandboxed','kernelExecuted':True,'closedExtraFDs':True,'policy':'legacy-seatbelt-default-deny','result':28,**{k:1 for k in m.PROBES}}
assert m.validate_result(json.dumps(base).encode(),'--control',28)==base
assert m.validate_result(json.dumps(yes).encode(),'--enforce',28)==yes
for mode,x in [('--control',{**base,'kernelExecuted':True}),('--control',{**base,'forkErrno':13}),('--enforce',{**yes,'spawnErrno':2}),('--enforce',{**yes,'result':29}),('--enforce',{**yes,'fileReadErrno':0}),('--enforce',{**yes,'closedExtraFDs':False})]:
 try:m.validate_result(json.dumps(x).encode(),mode,28)
 except ValueError:pass
 else:raise RuntimeError('Unacceptable canary result accepted')
t=b'a'*64;listener=m.Listener(t)
try:
 with socket.create_connection(('127.0.0.1',listener.port),timeout=2) as c:c.sendall(t)
 listener.wait_control()
finally:listener.close()
assert listener.snapshot()==[{'loopback':True,'bytes':64,'exactToken':True}]
print('receipt gate + real loopback fixture passed; not a macOS enforcement test')
`;
 const r=cp.spawnSync(py,['-I','-B','-c',code,path.join(root,'src/apple-sandbox-run.py')],{encoding:'utf8',timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/not a macOS enforcement test/);
});
test('native driver explicitly refuses to execute Apple artifact on non-macOS ARM64 host',{skip:process.platform==='darwin'&&process.arch==='arm64'},()=>{
 const r=cp.spawnSync(require('../src/import-c').python,['-I','-B',path.join(root,'src/apple-sandbox-run.py'),'not-an-artifact','not-a-manifest','--expected-binary-sha256','0'.repeat(64),'--expected-manifest-sha256','0'.repeat(64)],{encoding:'utf8',timeout:30000});
 assert.equal(r.status,125,r.stderr);const row=JSON.parse(r.stdout);assert.equal(row.status,'not-run');assert.equal(row.nativeEnforcementObserved,false);
});

test('native runner demands independent artifact and manifest pins; replacing either or both is rejected',()=>{
 const py=require('../src/import-c').python,code=`import sys,importlib.util,tempfile,pathlib,hashlib
sp=importlib.util.spec_from_file_location('apple',sys.argv[1]);a=importlib.util.module_from_spec(sp);sp.loader.exec_module(a)
with tempfile.TemporaryDirectory() as d:
 x=pathlib.Path(d)/'binary';y=pathlib.Path(d)/'manifest';x.write_bytes(b'known');y.write_bytes(b'known metadata')
 bx=hashlib.sha256(x.read_bytes()).hexdigest();by=hashlib.sha256(y.read_bytes()).hexdigest()
 a.check_pins(x,y,bx,by)
 for b,m in [('0'*64,by),(bx,'0'*64),('',by)]:
  try:a.check_pins(x,y,b,m)
  except ValueError:pass
  else:raise RuntimeError('bad independent pin accepted')
 x.write_bytes(b'substituted');y.write_bytes(b'substituted metadata')
 try:a.check_pins(x,y,bx,by)
 except ValueError:pass
 else:raise RuntimeError('substitution accepted')
print('independent pin gate passed')
`;
 const r=cp.spawnSync(py,['-I','-B','-c',code,path.join(root,'src/apple-sandbox-run.py')],{encoding:'utf8',timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/independent pin gate passed/);
});
