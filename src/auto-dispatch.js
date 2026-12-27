'use strict';

// Automatic CPU/GPU selection for the existing independent pure integer-map
// proof. No kernel declaration, effect annotation or source rewrite is required:
// a narrow arithmetic function may be promoted internally after proving every
// intermediate fits the existing signed-int OpenCL ABI on this input batch.
const crypto = require('node:crypto');
const Iron = require('./iron');
const parallel = require('./parallel');
const backend = require('./backend');
const FORMAT = 'IRON-AUTO-DISPATCH/1';
const MIN_GPU_ITEMS = 1024;
const MIN_GPU_ARITHMETIC_OPS = 2048;
const LIMIT = 2147483647n; // INT_MIN is deliberately reserved by the backend.
const digest = data => crypto.createHash('sha256').update(data).digest('hex');

function candidate(source, p) {
  const failed = reason => ({eligible:false,reason});
  const analysis = Iron.compile(source);
  const f = analysis.functions.get(p.root);
  if (!f?.body || f.body.kind !== 'block' || f.body.lets.length ||
      f.args.length !== 1 || f.args[0].type !== 'Int' || f.type !== 'Int')
    return failed('GPU lowering requires a single scalar arithmetic expression (no local bindings)');
  const arg = f.args[0];
  let lo = BigInt(Math.min(...p.values)), hi = BigInt(Math.max(...p.values));
  const within = ([a,b]) => a >= -LIMIT && b <= LIMIT;
  if (!within([lo,hi])) return failed('input batch is not within the signed 32-bit GPU ABI');
  if (arg.bounds && (lo < BigInt(arg.bounds[0]) || hi > BigInt(arg.bounds[1])))
    return failed('input batch does not satisfy the original function bounds');
  let arithmeticOpsPerItem = 0;
  const intermediates = [];
  function lower(n) {
    let a,b,range,text;
    if (n?.type !== 'Int') throw Error('unproved non-integer expression');
    switch(n.kind) {
      case 'literal':
        if (!Number.isSafeInteger(n.value)) throw Error('unproved integer literal');
        a=BigInt(n.value);range=[a,a];text=String(n.value);break;
      case 'var':
        if(n.name!==arg.name)throw Error('unknown or captured variable');
        range=[lo,hi];text=n.name;break;
      case 'unary':
        if(n.op!=='-')throw Error('unproved unary operation');
        a=lower(n.arg);range=[-a.range[1],-a.range[0]];text='(-'+a.text+')';
        arithmeticOpsPerItem++;break;
      case 'binary':
        if(!['+','-','*'].includes(n.op))throw Error('GPU lowering supports only +, -, * and integer literals');
        a=lower(n.left);b=lower(n.right);
        if(n.op==='+')range=[a.range[0]+b.range[0],a.range[1]+b.range[1]];
        else if(n.op==='-')range=[a.range[0]-b.range[1],a.range[1]-b.range[0]];
        else {
          const products=a.range.flatMap(x=>b.range.map(y=>x*y));
          range=[products.reduce((m,x)=>x<m?x:m),products.reduce((m,x)=>x>m?x:m)];
        }
        text='('+a.text+' '+n.op+' '+b.text+')';
        arithmeticOpsPerItem++;break;
      default:throw Error('GPU lowering cannot establish '+n.kind+' (no calls, branches, loops or effects)');
    }
    if(!within(range))throw Error('a conservative intermediate interval exceeds the signed 32-bit GPU ABI');
    intermediates.push({kind:n.kind,op:n.op??null,range:range.map(Number)});
    return {range,text};
  }
  try {
    const result=lower(f.body.result);
    if(f.bounds && (result.range[0]<BigInt(f.bounds[0]) || result.range[1]>BigInt(f.bounds[1])))
      return failed('GPU interval does not establish the original result refinement');
    // Internal compiler input only. No file or original source is changed.
    // Recompile through IRON's original strict kernel validator as a second
    // fail-closed compatibility gate, then use the existing OpenCL backend.
    const kernelSource='mode strict\nkernel '+f.name+'('+arg.name+': Int['+lo+'..'+hi+']) -> Int { '+result.text+' }\n';
    const compiled=Iron.compile(kernelSource,{strictTypes:true});
    const kernel=compiled.functions.get(f.name);
    if(!kernel||kernel.kind!=='kernel')throw Error('strict kernel validation produced no kernel');
    const code=backend.opencl(kernel);
    return {
      eligible:true,kernel,code,kernelSource,arithmeticOpsPerItem,
      proof:{range:[Number(lo),Number(hi)],resultRange:result.range.map(Number),
        intervals:intermediates,strictKernelChecked:true,kernelSourceSha256:digest(kernelSource),
        openCLSourceSha256:digest(code)}
    };
  }catch(error){return failed(error.message);}
}
function cpuWorkers(n, explicit) {
  return explicit===undefined?Math.min(4,Math.max(1,Math.ceil(n/256))):explicit;
}

async function run(source,inputs,options={}) {
  const p=parallel.plan(source,inputs); // validates purity, map shape and global budgets first
  const gpu=candidate(source,p);
  const estimatedArithmeticOps=gpu.eligible?gpu.arithmeticOpsPerItem*p.values.length:null;
  const preferGpu=gpu.eligible&&p.values.length>=MIN_GPU_ITEMS&&estimatedArithmeticOps>=MIN_GPU_ARITHMETIC_OPS;
  const dispatch={
    format:FORMAT,sourceSha256:digest(source),inputsSha256:digest(JSON.stringify(p.values)),
    inputCount:p.values.length,
    policy:{deterministic:true,minGPUItems:MIN_GPU_ITEMS,minGPUArithmeticOps:MIN_GPU_ARITHMETIC_OPS,
      estimatedArithmeticOps,maxSequentialSteps:p.stepBound,
      calibratedSpeedup:false},
    gpuCompatibility:gpu.eligible?{eligible:true,arithmeticOpsPerItem:gpu.arithmeticOpsPerItem,...gpu.proof}:gpu,
    plannedBackend:preferGpu?'gpu':'cpu',
    selectedBackend:'cpu',
    reason:gpu.eligible?'static work/length below GPU policy threshold':gpu.reason,
    gpuProbe:false,gpuAttempted:false,hardwareGpuDispatched:false,cpuReferenceParity:null
  };
  // Snapshot validated input rows: CPU and GPU must consume the same exact
  // values, even if the caller mutates the original input after awaiting.
  const cpu=await parallel.run(source,{[p.name]:p.values},{workers:cpuWorkers(p.values.length,options.workers)});
  const cpuValues=cpu.output[0];
  dispatch.cpuReference={workers:cpu.parallel.workers,steps:cpu.steps,outputSha256:digest(JSON.stringify(cpuValues))};
  const finish = output => ({...cpu,mode:'auto-dispatch',output:[output],dispatch});
  if(!preferGpu)return finish(cpuValues);
  let host;
  const injected=options.openGpuForTest!==undefined;
  if(injected&&typeof options.openGpuForTest!=='function')throw Error('Invalid injected GPU test adapter.');
  dispatch.adapter=injected?'injected test double (not device evidence)':'native OpenCL host';
  dispatch.gpuProbe=true;
  try {
    let devices;
    try {
      host=injected?options.openGpuForTest():require('./host').open({gpu:true});
      // Missing runtime, failed initialization, or discovery failure are
      // pre-dispatch and can safely fall back to the already-verified CPU.
      devices=host.devices();
    } catch(error) {
      dispatch.reason='GPU discovery unavailable; CPU fallback: '+error.message;
      return finish(cpuValues);
    }
    if(!Array.isArray(devices)||!devices.every(d=>typeof d==='string'&&d))
      throw Error('Malformed GPU device discovery. No output released.');
    dispatch.devices=[...devices];
    if(!devices.length){
      dispatch.reason='No OpenCL GPU detected; CPU fallback';
      return finish(cpuValues);
    }
    const handler=host.handlers?.['Compute.Gpu.map'];
    if(typeof handler!=='function')throw Error('GPU adapter missing map handler. No output released.');
    dispatch.gpuAttempted=true;
    // The native host itself checks the result against reference(). This
    // independent comparison remains mandatory even for another adapter.
    // Defensive copies prevent an adapter mutating the expected reference.
    let result;
    try {
      result=handler([gpu.kernel.name,[...p.values]],()=>[...cpuValues],gpu.kernel);
    } catch(error) {
      throw Error('GPU dispatch failed: '+error.message+'. No output released.');
    }
    if(!Array.isArray(result)||result.length!==cpuValues.length)
      throw Error('GPU output disagreement (shape). No output released.');
    for(let i=0;i<result.length;i++)if(!Number.isSafeInteger(result[i])||result[i]!==cpuValues[i])
      throw Error('GPU output disagreement at row '+i+'. No output released.');
    let stats=null;
    if(typeof host.stats==='function')stats=host.stats();
    if(!injected && (!stats?.gpu || stats.gpu.transferBytes!==p.values.length*8 ||
        stats.gpu.cached!==1 || stats.gpu.hits!==0 || !Array.isArray(stats.gpu.devices) ||
        JSON.stringify(stats.gpu.devices)!==JSON.stringify(devices)))
      throw Error('Native GPU execution receipt did not establish one dispatch/data transfer. No output released.');
    dispatch.selectedBackend=injected?'gpu-test-double':'gpu';
    dispatch.reason='large compatible pure arithmetic map; exact CPU reference parity';
    dispatch.cpuReferenceParity=true;
    dispatch.hardwareGpuDispatched=!injected;
    dispatch.stats=stats;
    dispatch.outputSha256=digest(JSON.stringify(result));
    return finish([...result]);
  } finally { if(host&&typeof host.close==='function')host.close(); }
}

module.exports={run,MIN_GPU_ITEMS,MIN_GPU_ARITHMETIC_OPS};
