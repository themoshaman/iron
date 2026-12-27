'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const cli=(args)=>cp.spawnSync(process.execPath,['iron.js',...args,'--json'],{cwd:path.join(__dirname,'..'),encoding:'utf8',timeout:90000});
const results={};
for(const [name,args] of Object.entries({inventory:['gpu','list'],torch:['examples/torch.iron','--python','torch'],opencl:['examples/device.iron','--gpu'],endToEnd:['examples/accelerator.iron','--python','torch','--gpu']})){
  const r=cli(args);
  if(!r.stdout){results[name]={status:'error',message:String(r.error||r.stderr).slice(0,300)};continue;}
  const row=JSON.parse(r.stdout);
  if(row.error)results[name]={status:'error',message:row.error.message};
  else{
    if(name==='endToEnd'){
      assert.deepEqual(row.output,Array(2).fill([19,3,7,67,1027]));assert.equal(row.host.gpu.hits,1);
    }else if(name==='torch')assert.deepEqual(row.output,[55]);
    else if(name==='opencl')assert.deepEqual(row.output,[[4,7,12,19],[7,3,7]]);
    results[name]={status:'ok',output:row.output,host:row.host,devices:row.devices};
  }
}
results.passed=Object.values(results).every(x=>x.status==='ok')&&results.inventory.devices.length>0;
console.log(JSON.stringify(results,null,2));
if(!results.passed)process.exitCode=2;
