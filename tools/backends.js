'use strict';
const assert=require('node:assert/strict'), path=require('node:path'), os=require('node:os');
const fs=require('node:fs'), {execFileSync}=require('node:child_process');
const {build,targets}=require('../src/backend'), Iron=require('../src/iron');
const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'iron-test-'));
const src=fs.readFileSync(path.join(__dirname,'../examples/score.iron'),'utf8');
const command=(name,args)=>execFileSync(name,args,{cwd,encoding:'utf8'});
const write=(name,content)=>fs.writeFileSync(path.join(cwd,name),content);
const artifact = {linux:'score.o',windows:'score.obj',macos:'mac.o',ios:'ios.o',android:'android.o',
  header:'score.h',python:'score.py',wasm:'score.wasm',spirv:'score.spv'};
try {
  for(const t of targets) write(artifact[t]||t,build(src,t));
  const signatures=command('file',['score.o','score.obj','mac.o','ios.o','android.o','score.wasm','score.spv']);
  assert.match(signatures,/COFF/); assert.match(signatures,/ELF/);
  assert.match(signatures,/Mach-O/); assert.match(signatures,/SPIR-V/);
  console.log(signatures.trim());
  // Check the LC_BUILD_VERSION platform field, not just Mach-O magic.
  for(const [name,platform] of [['mac.o',1],['ios.o',2]]) {
    const b=fs.readFileSync(path.join(cwd,name));
    let p=32,found;
    for(let i=0;i<b.readUInt32LE(16);i++) {
      if(b.readUInt32LE(p)===0x32) found=b.readUInt32LE(p+8);
      p+=b.readUInt32LE(p+4);
    }
    assert.equal(found,platform);
  }
  const w = new WebAssembly.Instance(new WebAssembly.Module(build(src,'wasm'))).exports.iron_score;
  const result = Iron.execute(src+'\nemit [score(i) for i in range(-1024,1025)]'.replace('score(i)','i * i + 3'));
  assert.equal(result.status,'ok');
  const ref=result.output[0];
  const interpreted=Iron.execute(src.replace('mode strict','mode script')+'\nemit [score(i) for i in range(-1024,1025)]');
  assert.deepEqual(interpreted.output,[ref]);
  for(let i=-1024;i<=1024;i++) {
    assert.equal(w(i),ref[i+1024]); assert.equal(w(i),i*i+3);
  }
  for (const x of [-2147483648,-1025,1025,2147483647]) assert.equal(w(x),-2147483648);
  write('test.c','#include "score.h"\n#include <assert.h>\n'+
    'typedef int32_t i4 __attribute__((vector_size(16)));\n'+
    'extern i4 iron_score_v4(i4);\n'+
    'int main(void){for(int x=-1026;x<=1026;x++){i4 xs={x,x,x,x}; xs[1]=-x; xs[2]=0; xs[3]=7; i4 y=iron_score_v4(xs); '+
    'for(int j=0;j<4;j++){int v=xs[j];int expected=v < -1024 || v > 1024 ? INT32_MIN : v*v+3;'+
    'assert(iron_score(v)==expected);assert(y[j]==expected);}}return 0;}');
  command('gcc',['test.c','score.o','-o','test']); command('./test',[]);
  write('test.cpp','#include "score.h"\nint main(){for(int i=-1024;i<=1024;i++) if(iron_score(i)!=i*i+3) return 1;return 0;}');
  command('g++',['test.cpp','score.o','-o','testcpp']); command('./testcpp',[]);
  command('gcc',['-shared','score.o','-o','score.so']);
  write('check.py','from importlib.machinery import SourceFileLoader\nm=SourceFileLoader("binding","score.py").load_module()\nf=m.load("./score.so")\nfor x in range(-1024,1025):\n    if f(x)!=x*x+3: raise ValueError(x)\n');
  command('python3',['check.py']);
  console.log('PASS  All 2,049 inputs from -1024 through 1024. Interpreter, Wasm, Linux x86-64 scalar and 4-lane SIMD. C, C++ and Python called the native object.');
  console.log('PASS  iOS and macOS platform tags. Other native objects and SPIR-V inspected only. CUDA, Metal and Rust source emitted only.');
} finally { fs.rmSync(cwd,{recursive:true,force:true}); }
