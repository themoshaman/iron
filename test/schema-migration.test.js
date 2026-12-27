'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const root=path.join(__dirname,'..'),cli=path.join(root,'iron.js');
const python=require('../src/import-c').python;
const sha=s=>crypto.createHash('sha256').update(s).digest('hex');
const supportedHost=process.platform==='linux'&&process.arch==='x64'||
                    process.platform==='win32'&&process.arch==='x64'||
                    process.platform==='darwin'&&process.arch==='arm64';

function kernels(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'iron-schema-test-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const files={};
  for(const [key,source] of Object.entries({
    first:'kernel score(x:Int[-4..4])->Int { x+3 }\n',
    second:'kernel score(x:Int[-4..4])->Int { x*2 }\n',
    wrong:'kernel different(x:Int[-4..4])->Int { x*2 }\n',
    bad:'kernel score(x:Int[-4..4])->Int { x/0 }\n',
    changedBounds:'kernel score(x:Int[-4..5])->Int { x+3 }\n'
  })){
    const file=path.join(directory,key+'.iron');fs.writeFileSync(file,source);
    files[key]={file,source,sha:sha(source)};
  }
  return files;
}

function host(initial,commands,through='cli'){
  const input=commands.map(c=>typeof c==='string'?c:JSON.stringify(c)).join('\n')+'\n';
  const program=through==='cli'?process.execPath:python;
  const args=through==='cli'?[cli,'schema-live',initial]:['-I',path.join(root,'src/schema_live.py'),process.execPath,initial];
  const run=cp.spawnSync(program,args,{cwd:root,encoding:'utf8',input,timeout:90000});
  assert.equal(run.status,0,JSON.stringify({status:run.status,stderr:run.stderr,stdout:run.stdout,error:run.error?.message}));
  assert.equal(run.stderr,'');
  const rows=run.stdout.trim().split('\n').map(JSON.parse);
  assert.equal(rows.length,commands.length+1);
  assert.ok(Number.isSafeInteger(rows[0].pid));
  assert.ok(rows.every(r=>r.pid===rows[0].pid),'native host process must not restart');
  return rows;
}

const tick=(expect,input)=>({tick:{expect,input}});
const migrate=(expect,changes)=>({migrate:{expect,...changes}});
const rollback=expect=>({rollback:{expect}});
const set=(expect,values)=>({set:{expect,values}});
const unchanged=(a,b)=>{
  for(const k of ['revision','schemaGeneration','recordBytes','layout','state','roles','stateSha256','recordSha256','kernel','rollbackAvailable'])
    assert.deepEqual(a[k],b[k],k+' changed despite rejected operation');
};
const rejected=(row,prior,message)=>{
  assert.equal(row.event,'rejected');assert.match(row.message,message);unchanged(row,prior);
};

test('native schema host atomically hot-swaps the code and C-compatible record; rollback restores old bytes and kernel',{skip:!supportedHost},t=>{
  const k=kernels(t),r=host(k.first.file,[
    tick(0,2),
    migrate(1,{kernel:k.second.file,rename:{total:'scoreSum'},add:{
      ready:{type:'Bool',default:true},level:{type:'Int',default:-10}
    }}),
    tick(1,2), // stale compared with migration revision 2
    migrate(2,{kernel:k.changedBounds.file,add:{poison:{type:'Int',default:2}}}),
    {status:true},
    rollback(2),
    tick(3,3),
    migrate(4,{kernel:k.second.file,rename:{calls:'ticks'},add:{ready:{type:'Bool',default:true}}}),
    tick(5,4),
    rollback(6)
  ]);
  const [start,before,after,stale,unbuildable,readback,rolled,oldTick,swapped,newTick,tooLate]=r;
  assert.equal(start.event,'loaded');assert.equal(start.kernel.cases,9);assert.equal(start.kernel.sourceSha256,k.first.sha);
  assert.deepEqual(start.state,{calls:0,total:0});assert.equal(start.recordBytes,16);
  assert.equal(before.value,5);assert.deepEqual(before.state,{calls:1,total:5});assert.equal(before.revision,1);
  assert.equal(after.event,'migrated');assert.equal(after.revision,2);assert.equal(after.schemaGeneration,1);
  assert.deepEqual(after.state,{calls:1,scoreSum:5,ready:true,level:-10});
  assert.deepEqual(after.roles,{calls:'calls',total:'scoreSum'});
  assert.equal(after.recordBytes,32);
  assert.deepEqual(after.layout.map(f=>[f.name,f.offset,f.bytes]),[['calls',0,8],['scoreSum',8,8],['ready',16,1],['level',24,8]]);
  assert.equal(after.kernel.sourceSha256,k.second.sha);assert.notEqual(after.kernel.binarySha256,before.kernel.binarySha256);
  assert.equal(after.rollbackAvailable,true);
  rejected(stale,after,/Stale/);
  rejected(unbuildable,after,/bounds changed/);
  unchanged(readback,after);
  assert.equal(rolled.event,'rollback');assert.equal(rolled.revision,3);assert.equal(rolled.schemaGeneration,2);
  for(const k of ['recordBytes','layout','state','roles','kernel','stateSha256','recordSha256'])assert.deepEqual(rolled[k],before[k],k+' must be restored');
  assert.equal(oldTick.value,6);assert.deepEqual(oldTick.state,{calls:2,total:11});
  assert.deepEqual(swapped.state,{ticks:2,total:11,ready:true});assert.equal(swapped.kernel.sourceSha256,k.second.sha);
  assert.equal(newTick.value,8);assert.deepEqual(newTick.state,{ticks:3,total:19,ready:true});assert.equal(newTick.rollbackAvailable,false);
  rejected(tooLate,newTick,/No immediate rollback/);
  for(const item of Object.values(k))assert.equal(sha(fs.readFileSync(item.file)),item.sha,'kernel source modified');
});

test('schema host fails closed on malformed fields, stage errors, stale revisions, unsupported edits and unsafe state',{skip:!supportedHost},t=>{
  const k=kernels(t),controls=[
    [migrate(0,{rename:{unknown:'x'}}),/rename/],
    [migrate(0,{rename:{calls:'total'}}),/rename/],
    [migrate(0,{rename:{calls:'same',total:'same'}}),/rename/],
    [migrate(0,{rename:{total:'_fields_'}}),/field name/],
    [migrate(0,{add:{total:{type:'Int',default:0}}}),/Colliding/],
    [migrate(0,{add:{newName:{type:'Text',default:'x'}}}),/Unsupported field type/],
    [migrate(0,{add:{newName:{type:'Int',default:true}}}),/Int field/],
    [migrate(0,{add:{newName:{type:'Bool',default:1}}}),/Bool field/],
    [migrate(0,{add:{newName:{type:'Int',default:Number.MAX_SAFE_INTEGER+1}}}),/Int field/],
    [migrate(0,{add:{newName:{type:'Int'}}}),/missing object fields/],
    [migrate(0,{add:{newName:{type:'Int',default:2,extra:true}}}),/Unexpected/],
    [migrate(0,{drop:['total']}),/Unexpected/],
    [migrate(0,{changeType:{total:'Bool'}}),/Unexpected/],
    [migrate(0,{}),/Empty migration/],
    [migrate(0,{add:Object.fromEntries(Array.from({length:31},(_,i)=>['f'+i,{type:'Int',default:0}]))}),/field limit/],
    [migrate(0,{kernel:k.wrong.file}),/symbol or input bounds changed/],
    [migrate(0,{kernel:k.bad.file}),/Kernel stage rejected/],
    [tick(0,5),/Outside kernel/],
    [tick(0,true),/Outside kernel/],
    [tick(true,2),/Stale/],
    [set(0,{calls:2}),/host-managed/],
    [set(0,{unknown:1}),/Unknown/],
    [rollback(0),/No immediate rollback/],
    ['{"status":true,"status":true}',/Duplicate JSON key/],
    ['{"tick":{"expect":0,"expect":0,"input":1}}',/Duplicate JSON key/],
    [{status:true,tick:{expect:0,input:2}},/Use one operation/],
    ['{invalid json',/Expecting/],
    [' '.repeat(65537),/Command too large/]
  ];
  const r=host(k.first.file,[...controls.map(x=>x[0]),
    migrate(0,{rename:{total:'sum'},add:{extra:{type:'Int',default:2},ready:{type:'Bool',default:false}}}),
    set(1,{extra:Number.MAX_SAFE_INTEGER,ready:true}),
    set(2,{extra:Number.MAX_SAFE_INTEGER+1}),
    set(2,{sum:4,ready:false}),
    tick(2,-4),
    rollback(3),
    {status:true}
  ],'direct');
  controls.forEach(([,rx],i)=>rejected(r[i+1],r[0],rx));
  const [m,s,invalid,partial,worked,noRollback,again]=r.slice(controls.length+1);
  assert.equal(m.event,'migrated');assert.deepEqual(m.state,{calls:0,sum:0,extra:2,ready:false});
  assert.equal(s.event,'set');assert.deepEqual(s.state,{calls:0,sum:0,extra:Number.MAX_SAFE_INTEGER,ready:true});
  rejected(invalid,s,/Int field/);rejected(partial,s,/host-managed/);
  assert.equal(worked.event,'tick');assert.deepEqual(worked.state,{calls:1,sum:-1,extra:Number.MAX_SAFE_INTEGER,ready:true});
  rejected(noRollback,worked,/No immediate rollback/);
  unchanged(again,worked);
});
