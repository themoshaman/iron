'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),readline=require('node:readline');
const root=path.join(__dirname,'..'),cli=path.join(root,'iron.js');
const supportedHost=process.platform==='linux'&&process.arch==='x64'||
                    process.platform==='win32'&&process.arch==='x64'||
                    process.platform==='darwin'&&process.arch==='arm64';
const all={prepared:3,committed:3,finalized:3};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-cluster-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const old=path.join(dir,'old.iron'),next=path.join(dir,'next.iron');
  fs.writeFileSync(old,'kernel score(x:Int[-4..4])->Int{x+3}\n');
  fs.writeFileSync(next,'kernel score(x:Int[-4..4])->Int{x*2}\n');
  return {old,next};
}
const tick=(expectEpoch,inputs)=>({tick:{expectEpoch,inputs}});
const migration=(expectEpoch,kernel,fault)=>({migrate:{expectEpoch,kernel,
  rename:{total:'sum'},add:{ready:{type:'Bool',default:true}},...(fault?{fault}:{})}});
const rolled=(row,prior,phase,progress)=>{
  assert.equal(row.event,'rolled_back');assert.equal(row.poisoned,false);
  assert.equal(row.epoch,prior.epoch);assert.deepEqual(row.workers,prior.workers);
  assert.deepEqual(row.rolledBackWorkers,[0,1,2]);assert.deepEqual(row.progress,progress);
  assert.equal(row.failures[0].phase,phase);assert.ok(!Object.hasOwn(row,'values'));
};
function committed(row,op,epoch){assert.equal(row.event,'committed');assert.equal(row.operation,op);
  assert.equal(row.epoch,epoch);assert.deepEqual(row.progress,all);assert.equal(row.poisoned,false);}

test('3-process cluster quarantines every phase, compensates partial private commits/finalization and publishes one epoch',{skip:!supportedHost},t=>{
  const k=fixture(t),commands=[
    tick(0,[1,2,3]),
    tick(1,[1,99,3]), // actual worker native-domain refusal, not an injected fault
    migration(1,k.next,{worker:1,phase:'prepare',kind:'reject'}),
    migration(1,k.next,{worker:1,phase:'commit',kind:'reject'}),
    migration(1,k.next,{worker:1,phase:'finalize',kind:'reject'}),
    {status:true},
    migration(1,k.next),
    {rollback:{expectEpoch:2}},
    tick(2,[1,2,3]), // stale
    tick(3,[2,3,4]),
    '{"status":true,"status":true}',
    {status:true}
  ];
  const p=cp.spawnSync(process.execPath,[cli,'cluster-live',k.old,'--workers','3','--allow-test-faults'],
    {cwd:root,encoding:'utf8',timeout:180000,input:commands.map(c=>typeof c==='string'?c:JSON.stringify(c)).join('\n')+'\n'});
  assert.equal(p.status,0,p.stderr||p.stdout);assert.equal(p.stderr,'');
  const r=p.stdout.trim().split('\n').map(JSON.parse);assert.equal(r.length,commands.length+1);
  const [init,before,invalid,prepare,commit,finalize,status,after,rollback,stale,again,duplicate,last]=r;
  assert.equal(init.event,'loaded');assert.equal(init.epoch,0);assert.equal(new Set(init.workers.map(w=>w.pid)).size,3);
  committed(before,'tick',1);assert.deepEqual(before.values,[4,5,6]);
  rolled(invalid,before,'prepare',{prepared:2,committed:0,finalized:0});
  assert.match(invalid.failures[0].reason,/Outside kernel/);
  rolled(prepare,before,'prepare',{prepared:2,committed:0,finalized:0});
  rolled(commit,before,'commit',{prepared:3,committed:2,finalized:0});
  rolled(finalize,before,'finalize',{prepared:3,committed:3,finalized:2});
  assert.deepEqual(status.workers,before.workers);
  committed(after,'migrate',2);
  for(let i=0;i<3;i++){
    assert.equal(after.workers[i].pid,before.workers[i].pid);
    assert.deepEqual(after.workers[i].state,{calls:1,sum:4+i,ready:true});
    assert.equal(after.workers[i].recordBytes,24);
    assert.notEqual(after.workers[i].kernel.binarySha256,before.workers[i].kernel.binarySha256);
  }
  assert.equal(rollback.event,'rollback');assert.equal(rollback.epoch,3);assert.deepEqual(rollback.progress,all);
  for(let i=0;i<3;i++)for(const key of ['layout','state','roles','recordBytes','stateSha256','recordSha256','kernel'])
    assert.deepEqual(rollback.workers[i][key],before.workers[i][key]);
  assert.equal(stale.event,'rejected');assert.match(stale.message,/Stale/);assert.deepEqual(stale.workers,rollback.workers);
  committed(again,'tick',4);assert.deepEqual(again.values,[5,6,7]);
  assert.equal(duplicate.event,'rejected');assert.match(duplicate.message,/Duplicate JSON key/);
  assert.deepEqual(last.workers,again.workers);
});

test('crashed worker poisons aggregate; recovery replays pinned committed sources into 3 new workers before publication',{skip:!supportedHost},async t=>{
  const k=fixture(t),child=cp.spawn(process.execPath,[cli,'cluster-live',k.old,'--workers','3','--allow-test-faults'],
    {cwd:root,stdio:['pipe','pipe','pipe']});
  const lines=readline.createInterface({input:child.stdout,crlfDelay:Infinity}),it=lines[Symbol.asyncIterator]();
  let stderr='';child.stderr.on('data',b=>stderr+=b.toString());
  const exit=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}));});
  t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();lines.close();});
  async function next(){const r=await it.next();assert.equal(r.done,false,stderr);return JSON.parse(r.value);}
  async function send(c){child.stdin.write(JSON.stringify(c)+'\n');return next();}
  const init=await next();assert.equal(init.event,'loaded');
  const one=await send(tick(0,[1,2,3]));committed(one,'tick',1);
  const before=await send(migration(1,k.next));committed(before,'migrate',2);
  // Modify the caller's original file after accepted migration. Recovery
  // must replay the hashed private copy, not reread this changed path.
  fs.writeFileSync(k.next,'kernel score(x:Int[-4..4])->Int{x*3}\n');
  const crash=await send({migrate:{expectEpoch:2,add:{unsafe:{type:'Bool',default:true}},fault:{
    worker:1,phase:'commit',kind:'crash'}}});
  assert.equal(crash.event,'withheld');assert.equal(crash.epoch,2);assert.equal(crash.poisoned,true);
  assert.deepEqual(crash.progress,{prepared:3,committed:2,finalized:0});
  assert.deepEqual(crash.rolledBackWorkers,[0,2]);
  assert.ok(!Object.hasOwn(crash,'workers'));assert.ok(!Object.hasOwn(crash,'values'));
  const withheld=await send({status:true});assert.equal(withheld.event,'withheld');assert.ok(!Object.hasOwn(withheld,'workers'));
  const blocked=await send(tick(2,[1,2,3]));assert.equal(blocked.event,'rejected');assert.ok(!Object.hasOwn(blocked,'workers'));
  const stale=await send({recover:{expectEpoch:1}});assert.equal(stale.event,'rejected');assert.ok(!Object.hasOwn(stale,'workers'));
  const recovered=await send({recover:{expectEpoch:2}});
  assert.equal(recovered.event,'recovered');assert.equal(recovered.epoch,2);assert.equal(recovered.verifiedJournalEntries,2);
  assert.equal(new Set(recovered.workers.map(w=>w.pid)).size,3);
  for(let i=0;i<3;i++){
    const {pid:oldPid,...old}=before.workers[i],{pid:newPid,...fresh}=recovered.workers[i];
    assert.deepEqual(fresh,old);assert.notEqual(newPid,oldPid);
  }
  const advance=await send(tick(2,[2,3,4]));committed(advance,'tick',3);assert.deepEqual(advance.values,[4,6,8]);
  assert.deepEqual(advance.workers.map(w=>w.state),[
    {calls:2,sum:8,ready:true},{calls:2,sum:11,ready:true},{calls:2,sum:14,ready:true}
  ]);
  const noRollback=await send({rollback:{expectEpoch:3}});rolled(noRollback,advance,'prepare',{prepared:0,committed:0,finalized:0});
  child.stdin.end();assert.deepEqual(await exit,{code:0,signal:null});assert.equal(stderr,'');
});

test('test faults are denied without opt-in and malformed worker counts fail before startup',{skip:!supportedHost},t=>{
  const k=fixture(t);
  const invalid=cp.spawnSync(process.execPath,[cli,'cluster-live',k.old,'--workers','2'],{cwd:root,encoding:'utf8',timeout:10000});
  assert.equal(invalid.status,2);assert.match(invalid.stdout,/3 to 8/);
  const rejected=cp.spawnSync(process.execPath,[cli,'cluster-live',k.old],{cwd:root,encoding:'utf8',timeout:90000,
    input:JSON.stringify(migration(0,k.next,{worker:0,phase:'prepare',kind:'crash'}))+'\n'});
  assert.equal(rejected.status,0,rejected.stdout);
  const [start,refused]=rejected.stdout.trim().split('\n').map(JSON.parse);
  assert.equal(refused.event,'rejected');assert.match(refused.message,/Test faults disabled/);assert.deepEqual(refused.workers,start.workers);
});
