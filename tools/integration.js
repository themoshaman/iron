'use strict';
// Optional end-to-end harness for this Linux build environment. No network I/O.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync,spawnSync}=require('node:child_process');
const base=path.join(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'iron-host-'));
const file=f=>path.join(tmp,f);
const cli=(args,status=0,input)=>{
  const r=spawnSync(process.execPath,['iron.js',...args,'--json'],{cwd:base,input,encoding:'utf8',timeout:30000});
  assert.equal(r.status,status,r.stderr+r.stdout);return JSON.parse(r.stdout);
};
const run=(cmd,args)=>execFileSync(cmd,args,{cwd:base,encoding:'utf8',timeout:30000});
const results={};
try{
  for(const [name,ext,fn,expected] of [['arithmetic','h','twice',42],['math','hpp','halve',10]]){
    const cpp=ext==='hpp';
    const src='examples/interop/'+name,wrapper=file(name+'.iron'),so=file(name+'.so');
    const translated=cli(['import-c',src+'.'+ext,'-o',wrapper]);
    assert.equal(translated.translated,cpp?1:2);
    assert.equal(translated.skipped,cpp?1:2);
    run(cpp?'g++':'gcc',['-shared','-fPIC',src+(cpp?'.cpp':'.c'),'-o',so]);
    const options=['run','-','--native',wrapper,'--library',so,'--permit',fn];
    const test=cli([...options,'--trace',file(name+'.irontrace')],0,'emit c_'+fn+'(21)');
    assert.deepEqual(test.output,[expected]);
    const rej=cli(options,2,'emit c_'+fn+'(2147483648)');
    assert.equal(rej.error.code,'REFINEMENT');
    if(!cpp)assert.equal(cli(options,2,'emit c_quarter(32)').error.code,'HANDLER');
    fs.unlinkSync(so);
    assert.deepEqual(cli(['replay',file(name+'.irontrace')]).output,[expected]);
    results[ext]={translated:translated.translated,skipped:translated.skipped,call:fn,actual:expected,replayedAfterLibraryRemoved:true};
  }
  if(fs.existsSync('/usr/include/openssl/ssl.h')){
    const t=cli(['import-c','/usr/include/openssl/ssl.h','-o',file('declarations.iron')]);
    results.opensslHeaderOnly={translated:t.translated,skipped:t.skipped};
  }
  for(const [name,expected] of [['numpy',55],['fastapi','FastAPI']]){
    const tape=file(name+'.irontrace');
    const r=cli(['examples/'+name+'.iron','--python',name,'--trace',tape]);
    assert.deepEqual(r.output,[expected]);assert.deepEqual(cli(['replay',tape]).output,[expected]);
    results[name]={result:expected,objects:r.host.objects,replayedWithoutHost:true};
  }
  assert.equal(cli(['examples/numpy.iron','--python','fastapi'],2).error.code,'HANDLER');
  const linux=file('score.so'),windows=file('score.dll');
  for(const [target,dest] of [['linux',linux],['windows',windows]])
    cli(['build','examples/score.iron','--link','--target',target,'-o',dest]);
  const x=run('python3',['-c','import ctypes as c,sys; f=c.CDLL(sys.argv[1]).iron_score; print(sum(f(x)==x*x+3 for x in range(-1024,1025)))',linux]);
  assert.equal(+x,2049);
  assert.ok(run('objdump',['-p',windows]).includes('iron_score'));
  results.link={linux:'2049/2049 native calls',windows:'iron_score export found, no Windows execution'};
  const g=cli(['gpu','list']);results.gpu=g;
  if(g.devices.length) {
    const r=cli(['examples/device.iron','--gpu']);
    assert.deepEqual(r.output,[[4,7,12,19],[7,3,7]]);assert.equal(r.host.gpu.hits,1);
    results.gpu.runtime=r.host;
  } else {
    const r=cli(['examples/device.iron','--gpu'],2);assert.equal(r.error.code,'HANDLER');
    results.gpu.runtime='No device. The hardware path refused dispatch.';
  }
  const cpu=cli(['examples/device.iron','--simulate']);
  assert.deepEqual(cpu.output,[[4,7,12,19],[7,3,7]]);
  results.reference=cpu.output;
  console.log(JSON.stringify(results,null,2));
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
