'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const Iron=require('../src/iron');
const auto=require('../src/auto-dispatch');
const dir=path.join(__dirname,'../examples/auto-dispatch');
const source=fs.readFileSync(path.join(dir,'score.iron'),'utf8');
const small=JSON.parse(fs.readFileSync(path.join(dir,'small.json'),'utf8'));
const large=JSON.parse(fs.readFileSync(path.join(dir,'large.json'),'utf8'));
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const shape=f=>'fn f(x: Int) -> Int { '+f+' }\ninput rows: [Int]\nemit [f(x) for x in rows]';
function fixture(dispatch,deviceList=['TEST DOUBLE / NOT A GPU']){
  const state={opened:0,dispatched:0,closed:0};
  return {state,openGpuForTest:()=>{
    state.opened++;
    return {devices:()=>deviceList,close:()=>state.closed++,stats:()=>({testDouble:true}),
      handlers:{'Compute.Gpu.map':(x,r,k)=>{state.dispatched++;return dispatch(x,r,k);}}};
  }};
}

test('small ordinary unannotated source stays CPU with no GPU initialization',async()=>{
  const m=fixture(()=>assert.fail('GPU must not dispatch small map'));
  const r=await auto.run(source,small,{workers:2,openGpuForTest:m.openGpuForTest});
  assert.equal(r.mode,'auto-dispatch');
  assert.equal(r.dispatch.plannedBackend,'cpu');
  assert.equal(r.dispatch.selectedBackend,'cpu');
  assert.equal(r.dispatch.gpuProbe,false);
  assert.equal(r.dispatch.hardwareGpuDispatched,false);
  assert.deepEqual(m.state,{opened:0,dispatched:0,closed:0});
  assert.deepEqual(r.output,Iron.execute(source,{inputs:small}).output);
  assert.equal(r.dispatch.policy.estimatedArithmeticOps,22);
  assert.equal(r.dispatch.gpuCompatibility.strictKernelChecked,true);
});

test('large identical ordinary source automatically chooses GPU candidate, exact parity and test-double provenance',async()=>{
  const digest=hash(source);
  const m=fixture(([name,values],ref,kernel)=>{
    assert.equal(name,'score');
    assert.equal(kernel.kind,'kernel');
    assert.deepEqual(kernel.args[0].bounds,[-1024,1024]);
    const result=values.map(x=>x*x+3); assert.deepEqual(ref(),result);
    return result;
  });
  const r=await auto.run(source,large,{workers:2,openGpuForTest:m.openGpuForTest});
  assert.equal(r.dispatch.sourceSha256,digest);
  assert.equal(hash(source),digest);
  assert.equal(r.dispatch.plannedBackend,'gpu');
  assert.equal(r.dispatch.selectedBackend,'gpu-test-double');
  assert.equal(r.dispatch.hardwareGpuDispatched,false);
  assert.equal(r.dispatch.gpuAttempted,true);
  assert.equal(r.dispatch.cpuReferenceParity,true);
  assert.equal(r.dispatch.policy.estimatedArithmeticOps,4098);
  assert.equal(r.dispatch.policy.calibratedSpeedup,false);
  assert.equal(r.dispatch.outputSha256,r.dispatch.cpuReference.outputSha256);
  assert.deepEqual(r.output,Iron.execute(source,{inputs:large}).output);
  assert.deepEqual(r.output[0],large.rows.map(x=>x*x+3));
  assert.deepEqual(m.state,{opened:1,dispatched:1,closed:1});
});

test('threshold is deterministic and requires both sufficient input count and arithmetic work',async()=>{
  const m=fixture(([,v])=>v.map(x=>x*x+3));
  const a=await auto.run(source,{rows:Array(1023).fill(3)},{workers:1,openGpuForTest:m.openGpuForTest});
  assert.equal(a.dispatch.plannedBackend,'cpu'); assert.equal(m.state.opened,0);
  const b=await auto.run(source,{rows:Array(1024).fill(3)},{workers:1,openGpuForTest:m.openGpuForTest});
  assert.equal(b.dispatch.plannedBackend,'gpu'); assert.equal(b.dispatch.selectedBackend,'gpu-test-double');
  const c=await auto.run(shape('x'),large,{workers:1,openGpuForTest:m.openGpuForTest});
  assert.equal(c.dispatch.plannedBackend,'cpu'); assert.equal(c.dispatch.policy.estimatedArithmeticOps,0);
  assert.deepEqual(c.output,[large.rows]); assert.equal(m.state.opened,1);
});

test('unsafe signed-32-bit intervals and unsupported GPU operations conservatively stay CPU',async()=>{
  const m=fixture(()=>assert.fail('GPU must not dispatch'));
  for(const [src,inputs,reason] of [
    [source,{rows:Array(1024).fill(50000)},/interval.*signed 32-bit/],
    [shape('x / 2'),large,/only \+, -, \*/],
    ['fn helper(x: Int) -> Int { x*x }\n'+shape('helper(x)+3'),large,/cannot establish call/],
    [shape('if x > 0 { x*x } else { -x }'),large,/cannot establish if/],
  ]){
    const r=await auto.run(src,inputs,{workers:1,openGpuForTest:m.openGpuForTest});
    assert.equal(r.dispatch.selectedBackend,'cpu');
    assert.equal(r.dispatch.gpuCompatibility.eligible,false);
    assert.match(r.dispatch.gpuCompatibility.reason,reason);
    assert.deepEqual(r.output,Iron.execute(src,{inputs}).output);
  }
  assert.equal(m.state.opened,0);
});

test('unavailable GPU discovery gives explicit CPU fallback but does not claim hardware',async()=>{
  const m=fixture(()=>assert.fail('No GPU should dispatch'),[]);
  const a=await auto.run(source,large,{workers:1,openGpuForTest:m.openGpuForTest});
  assert.equal(a.dispatch.plannedBackend,'gpu');
  assert.equal(a.dispatch.selectedBackend,'cpu');
  assert.equal(a.dispatch.gpuProbe,true);
  assert.equal(a.dispatch.gpuAttempted,false);
  assert.equal(a.dispatch.hardwareGpuDispatched,false);
  assert.match(a.dispatch.reason,/No OpenCL GPU/);
  assert.deepEqual(m.state,{opened:1,dispatched:0,closed:1});
  let closed=0;
  const b=await auto.run(source,large,{workers:1,openGpuForTest:()=>({
    devices:()=>{throw Error('unavailable fixture')},close:()=>{closed++}
  })});
  assert.equal(b.dispatch.selectedBackend,'cpu');
  assert.match(b.dispatch.reason,/discovery unavailable/);
  assert.equal(closed,1);
  assert.deepEqual(a.output,b.output);
});

test('incorrect GPU values, malformed outputs and dispatch failures withhold the whole result',async()=>{
  const programs=[
    [([,v])=>v.map((x,i)=>x*x+3+(i===11?1:0)),/disagreement at row 11.*No output released/],
    [([,v])=>v.slice(1),/disagreement \(shape\).*No output released/],
    [()=>{throw Error('dispatch unavailable fixture')},/dispatch failed.*No output released/],
    [([,v],ref)=>{const x=ref();x[0]=123;return x},/disagreement at row 0.*No output released/]
  ];
  for(const [fn,error] of programs){
    const m=fixture(fn);
    await assert.rejects(auto.run(source,large,{workers:1,openGpuForTest:m.openGpuForTest}),error);
    assert.deepEqual(m.state,{opened:1,dispatched:1,closed:1});
  }
});

test('underlying pure map certificate and CPU trap gates remain unchanged',async()=>{
  const m=fixture(()=>assert.fail('no device probe expected'));
  for(const [src,input,error] of [
    ['use Clock.now as now\n'+shape('x + now()'),small,/effect|imports/i],
    [shape('f(x)'),small,/recurs/i],
    [shape('100 / x'),{rows:[1,2,0]},/ZERO.*No output released/],
    [source,{rows:[1,Number.MAX_SAFE_INTEGER]},/RANGE.*No output released/]
  ])await assert.rejects(auto.run(src,input,{workers:1,openGpuForTest:m.openGpuForTest}),error);
  assert.equal(m.state.opened,0);
});
