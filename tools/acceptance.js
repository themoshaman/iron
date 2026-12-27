'use strict';
// Linux-only release integration. Uses a private temporary tree, no external service.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-accept-')),base=path.join(__dirname,'..');
const file=n=>path.join(dir,n),read=f=>fs.readFileSync(f,'utf8'),out={};
function run(cmd,args,input,status=0,cwd=base){
  const r=cp.spawnSync(cmd,args,{cwd,input,encoding:'utf8',timeout:90000});
  assert.equal(r.status,status,cmd+' '+args.join(' ')+'\n'+(r.stderr+r.stdout).slice(0,800));
  return r.stdout;
}
function cli(args,input,status=0){return JSON.parse(run(process.execPath,['iron.js',...args,'--json'],input,status));}
try{
  const lib=file('queue.so'),wr=file('queue.iron'),names='bytes,completed,waiting,filter_job';
  run('gcc',['-shared','-fPIC','examples/interop/queue.c','-o',lib]);
  const header='examples/interop/queue.h';
  assert.equal(cli(['import-c',header,'-o',file('value.iron')]).translated,1);
  assert.equal(cli(['import-c',header,'--borrow','bytes,waiting,filter_job','-o',wr]).translated,4);
  const opts=['--native',wr,'--library',lib,'--permit',names];
  const r=cli(['run','examples/interop/queue.iron',...opts,'--trace',file('abi.irontrace')]);
  assert.deepEqual(r.output,[4,3,1,1]);
  for(const text of ['emit c_bytes("a\\u0000b")','emit c_waiting([1])','emit c_waiting([1,-1])','emit c_filter_job(4,"unknown")']){
    assert.equal(cli(['run','-',...opts],text,2).error.code,'HANDLER');
  }
  fs.unlinkSync(lib);
  assert.deepEqual(cli(['replay',file('abi.irontrace')]).output,r.output);
  out.c={results:r.output,refusals:4,offlineReplay:true};
  const cpp=file('cpp.iron'),dll=file('cpp.so');
  run('g++',['-shared','-fPIC','examples/interop/records.cpp','-o',dll]);
  assert.equal(cli(['import-c','examples/interop/records.hpp','--borrow','positive','-o',cpp]).translated,2);
  out.cpp=cli(['run','-','--native',cpp,'--library',dll,'--permit','diff,positive'],'emit c_diff([8,5]) emit c_positive(42,"positive")').output;
  assert.deepEqual(out.cpp,[3,1]);
  const src='examples/score.iron';
  out.swap=cli(['swap',src,'examples/contracts/score-v2.iron','--value','4']);
  assert.equal(new Set(out.swap.map(x=>x.pid)).size,1);assert.deepEqual(out.swap.map(x=>x.total),[19,43,62]);
  const changed=file('wrong.iron');
  fs.writeFileSync(changed,read(path.join(base,src)).replace('-1024','-512'));
  assert.match(cli(['swap',src,changed,'--value','4'],null,2).error.message,/bounds changed/);
  const commands=[{tick:4},{load:changed},{tick:4},{load:'examples/contracts/score-v2.iron'},{tick:4},{rollback:true},{tick:4}];
  const live=run(process.execPath,['iron.js','live',src],commands.map(x=>JSON.stringify(x)).join('\n')).trim().split('\n').map(x=>JSON.parse(x));
  assert.equal(new Set(live.map(e=>e.pid)).size,1);
  assert.equal(live[2].event,'rejected');
  assert.deepEqual(live.filter(x=>x.event==='tick').map(x=>x.total),[19,38,62,81]);
  out.live=live;
  const app=file('incident'),trap=file('trap');
  const q=cli(['incident','-o',app]);assert.equal(q.repair.events,5);
  assert.equal(q.repair.smt.proved.length,4);
  out.queue={events:q.repair.events,distributedFrames:q.frames,spans:q.spans.length,control:q.repair.control[0][4],empty:q.repair.output[0][4]};
  const db=file('data');fs.mkdirSync(db);fs.writeFileSync(path.join(db,'queue'),'/local\n');fs.writeFileSync(path.join(db,'total'),'10');
  run('python3',['-I','apps/queue/sqlite.py','seed',path.join(db,'jobs.db'),'9']);
  const pct=cli(['queue',db,'-o',file('job')]).output[0][4];assert.equal(pct,90);out.queue.userDataPercent=pct;
  out.native=cli(['supervise','examples/contracts/rate.iron','0','0','-o',trap]).native;
  const auto=cli(['run','examples/clinic/empty.iron','--heal',file('review')],null,2);
  assert.equal(auto.repair.smt.proved.length,4);
  assert.equal(cli(['run','-','--heal',file('denied')],'emit at([1],2)',2).repair.state,'withheld');
  for(const cwd of [app,trap]){
    run('patch',['--batch','-p1','-i','repair.patch'],null,0,cwd);
    assert.equal(read(path.join(cwd,'program.iron')),read(path.join(cwd,'candidate.iron')));
  }
  const before=file('before'),after=file('after');
  for(const [source,target] of [['examples/contracts/rate.iron',before],[path.join(trap,'candidate.iron'),after]])
    cli(['build',source,'--exe','--target','linux','-o',target]);
  const verdict=run('python3',['-I','-c',
    'import sys,subprocess as sp,json\nfor n in range(32):\n for d in range(32):\n  args=[str(n),str(d)]\n  x,y=(sp.run([exe]+args,capture_output=True,text=True,timeout=3) for exe in sys.argv[1:])\n  assert y.returncode==0 and int(y.stdout)==(n*100//d if d else 0)\n  if d:assert x.returncode==0 and x.stdout==y.stdout\n  else:assert x.returncode==70 and json.loads(x.stderr)["args"]==[n,d]\nprint("1024 pairs, 2048 executions")',before,after]);
  out.native.allInputs=verdict.trim();
  run(before,['32','7'],null,64);
  out.executables={};
  for(const target of ['windows','android','linux']){
    const dest=file(target);
    cli(['build',src,'--exe','--target',target,'--value','4','-o',dest]);
    const desc=run('file',['-b',dest]).trim();
    if(target==='windows'){
      assert.match(desc,/PE32\+/);assert.match(run('objdump',['-p',dest]),/AddressOfEntryPoint\s+0*[1-9a-f]/);
    }else if(target==='android'){
      assert.match(desc,/aarch64/);assert.match(run('readelf',['-l',dest]),/Entry point 0x[1-9a-f]/);
    }else assert.equal(run(dest,['4']).trim(),'19');
    out.executables[target]={format:desc,executed:target==='linux'};
  }
  console.log(JSON.stringify(out,null,2));
}finally{fs.rmSync(dir,{recursive:true,force:true});}
