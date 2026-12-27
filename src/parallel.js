'use strict';

// Deliberately narrow automatic CPU scheduling: a sole top-level integer map
// over one explicit input list, calling a statically pure acyclic scalar DAG.
// Workers run the unchanged IRON source and ordinary interpreter on disjoint
// slices. No alternate evaluator, external effect handlers or shared values.
const { Worker, isMainThread, parentPort, workerData, threadId } = require('node:worker_threads');
const os = require('node:os');
const Iron = require('./iron');
const TAG = 'IRON-PURE-MAP/1';
const MAX_WORKERS = 8;
const MAX_WORKER_MS = 30000;
const scalarTypes = new Set(['Int', 'Bool']);
const unaryOps = new Set(['-', 'not']);
const binaryOps = new Set(['+', '-', '*', '/', '%', '<', '<=', '>', '>=', '==', '!=', 'and', 'or']);
const builtinArity = new Map([['min', 2], ['max', 2], ['abs', 1]]);
const refuse = message => { throw new Error('Parallel map refused: ' + message); };
const plus = (...xs) => Math.min(Iron.limits.steps + 1, xs.reduce((a,b) => a + b, 0));

function plan(source, inputs) {
  let compiled;
  try { compiled = Iron.compile(source); }
  catch (error) { refuse((error.info?.code || 'CHECK') + ': ' + error.message); }
  const { program, functions, effects } = compiled;
  if (program.some(d => !['mode','input','fn','kernel','emit'].includes(d.kind)))
    refuse('only functions/kernels, one input list and one emit are supported; no imports, captures, guards, top-level state or checks');
  for (const [name,row] of Object.entries(effects)) {
    if (!Array.isArray(row) || row.length) refuse('nonempty or unknown effect row: ' + name);
  }
  const inDecls = program.filter(d => d.kind === 'input');
  const emissions = program.filter(d => d.kind === 'emit');
  if (inDecls.length !== 1 || inDecls[0].type !== '[Int]' || inDecls[0].expr)
    refuse('declare exactly one explicit input list using input NAME: [Int]');
  if (emissions.length !== 1) refuse('exactly one emit is required');
  const name = inDecls[0].name;
  const map = emissions[0].expr;
  if (map.kind !== 'map' || map.from.kind !== 'var' || map.from.name !== name ||
      map.cond || map.body.kind !== 'call' || map.body.args.length !== 1 ||
      map.body.args[0].kind !== 'var' || map.body.args[0].name !== map.item.value)
    refuse('expected emit [FUNCTION(x) for x in ' + name + ']; dependent, filtered or capturing maps are not supported');
  const root = functions.get(map.body.name);
  if (!root?.body || root.args.length !== 1 || root.args[0].type !== 'Int' || root.type !== 'Int')
    refuse('the map function must accept and return one integer');
  if (!inputs || typeof inputs !== 'object' || Array.isArray(inputs) ||
      Object.keys(inputs).length !== 1 || !Object.hasOwn(inputs,name) || !Array.isArray(inputs[name]))
    refuse('provide exactly one matching input list named ' + name);
  const values = inputs[name].slice();
  if (!values.length || values.length > Iron.limits.list) refuse('input list size must be 1..'+Iron.limits.list);
  // Array holes must not escape validation through Array.every's sparse semantics.
  for (let i=0;i<values.length;i++) if (!Number.isSafeInteger(values[i]))
    refuse('input list must contain only safe integers');

  // Prove an acyclic user-function call DAG and a worst-case AST evaluation
  // count for each scalar invocation. Reject allocation-producing expressions,
  // effects, guards, recursion and unknown operations rather than presume pure.
  const active = new Set(), costs = new Map(), dependencies = new Map();
  function functionCost(f) {
    if (costs.has(f.name)) return costs.get(f.name);
    if (active.has(f.name)) refuse('recursive call graph at '+f.name);
    if (!f.body || !scalarTypes.has(f.type) || f.args.some(a => !scalarTypes.has(a.type)))
      refuse('only scalar Int/Bool function signatures can be established');
    if (!Object.hasOwn(effects,f.name) || effects[f.name].length)
      refuse('unproved or effectful helper '+f.name);
    active.add(f.name);
    dependencies.set(f.name, new Set());
    const scope = new Set(f.args.map(a => a.name));
    const cost = nodeCost(f.body,scope,f.name);
    active.delete(f.name);
    costs.set(f.name,cost);
    return cost;
  }
  function nodeCost(node,scope,owner) {
    if (!node || !scalarTypes.has(node.type)) refuse('non-scalar/unproved node in '+owner);
    switch (node.kind) {
      case 'literal':
        if (typeof node.value !== 'boolean' && !Number.isSafeInteger(node.value))
          refuse('non-scalar literal in '+owner);
        return 1;
      case 'var':
        if (!scope.has(node.name)) refuse('captured or unresolved value '+node.name);
        return 1;
      case 'unary':
        if (!unaryOps.has(node.op)) refuse('unknown unary operator');
        return plus(1,nodeCost(node.arg,scope,owner));
      case 'binary':
        if (!binaryOps.has(node.op)) refuse('unproved binary operator '+node.op);
        return plus(1,nodeCost(node.left,scope,owner),nodeCost(node.right,scope,owner));
      case 'if':
        return plus(1,nodeCost(node.cond,scope,owner),
          Math.max(nodeCost(node.yes,new Set(scope),owner),nodeCost(node.no,new Set(scope),owner)));
      case 'block': {
        const local = new Set(scope);
        let n = 1;
        for (const d of node.lets) {
          if (d.moved || local.has(d.name)) refuse('unproved local binding '+d.name);
          n = plus(n,nodeCost(d.expr,local,owner)); local.add(d.name);
        }
        return plus(n,nodeCost(node.result,local,owner));
      }
      case 'call': {
        if (node.operation) refuse('external operation in '+owner);
        let n = 1;
        for (const arg of node.args) n = plus(n,nodeCost(arg,scope,owner));
        const callee = functions.get(node.name);
        if (callee) {
          dependencies.get(owner).add(callee.name);
          if (node.args.length !== callee.args.length) refuse('unproved helper arity');
          return plus(n,functionCost(callee));
        }
        if (builtinArity.get(node.name) !== node.args.length) refuse('unproved builtin '+node.name);
        return n;
      }
      default: refuse('unproved expression type '+node.kind+' in '+owner);
    }
  }
  // Confirm every definition, even unused functions, has no unsupported path.
  for (const f of functions.values()) functionCost(f);
  const cost = costs.get(root.name);
  // Original sequential evaluator: input list + per-element input ticks; map
  // and source variable tick; call, argument and body ticks for each item.
  // No list allocation except the input and output arrays. Runtime charges at
  // most 16 bytes per scalar evaluation (overestimate) + 17 bytes per element
  // and 2 bytes for each array. Reject if global interpreter limits cannot be
  // conservatively established; neither splitting nor workers increase them.
  const stepBound = 3 + values.length * (3 + cost);
  const dataBound = 16 * stepBound + 2 * (2 + 17 * values.length);
  if (stepBound > Iron.limits.steps || dataBound > Iron.limits.data)
    refuse('whole-map step/value budget is not proven within original runtime limits');
  return {
    values, name, root:root.name, stepBound, dataBound, effects,
    callDag:Object.fromEntries([...dependencies].map(([n,d]) => [n,[...d].sort()]))
  };
}

async function run(source, inputs, options={}) {
  const p = plan(source,inputs);
  const available = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const requested = options.workers === undefined ? Math.max(1,Math.min(MAX_WORKERS,available || 1)) : options.workers;
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > MAX_WORKERS)
    refuse('worker count must be 1..'+MAX_WORKERS);
  const count = Math.min(requested,p.values.length);
  const jobs = [];
  for (let i=0;i<count;i++) {
    const start = Math.floor(i*p.values.length/count);
    const end = Math.floor((i+1)*p.values.length/count);
    jobs.push({start,end,values:p.values.slice(start,end)});
  }
  const workers = [], timers = [];
  try {
    const pending = jobs.map(job => new Promise((resolve,reject) => {
      let worker;
      try {
        worker = new Worker(__filename,{workerData:{
          tag:TAG,source,inputs:{[p.name]:job.values}
        }});
        workers.push(worker);
      } catch(error) { reject(error); return; }
      const timer = setTimeout(() => reject(new Error('Parallel worker timed out for rows '+job.start+'..'+(job.end-1))),MAX_WORKER_MS);
      timers.push(timer);
      worker.once('message',reply => {
        if (!reply || !Number.isSafeInteger(reply.threadId) || reply.threadId <= 0 ||
            !reply.report || reply.report.status !== 'ok') {
          const detail = reply?.report?.error;
          reject(new Error('Parallel map failed in chunk '+job.start+'..'+(job.end-1)+
            ': '+(detail?.code || 'WORKER')+' '+(detail?.message || reply?.error || 'invalid worker result')+
            '. No output released.'));
          return;
        }
        const r = reply.report, output = r.output;
        if (!Array.isArray(output) || output.length !== 1 || !Array.isArray(output[0]) ||
            output[0].length !== job.values.length || !output[0].every(Number.isSafeInteger) ||
            !Number.isSafeInteger(r.steps) || r.steps < 0) {
          reject(new Error('Parallel worker output or step count failed validation. No output released.'));
          return;
        }
        resolve({start:job.start,end:job.end,threadId:reply.threadId,output:output[0],steps:r.steps});
      });
      worker.once('error',reject);
      worker.once('exit',code => reject(new Error('Parallel worker exited '+code+' before a result. No output released.')));
    }));
    const parts = await Promise.all(pending); // Promise order, never completion order.
    if (new Set(parts.map(x=>x.threadId)).size !== count)
      throw new Error('Parallel worker identities are not distinct. No output released.');
    const output = parts.flatMap(x=>x.output);
    const sequentialSteps = parts.reduce((a,x)=>a+x.steps,0)-3*(count-1);
    if (output.length !== p.values.length || JSON.stringify(output).length > Iron.limits.output ||
        sequentialSteps > p.stepBound || sequentialSteps < 0)
      throw new Error('Parallel whole-map output/budget check failed. No output released.');
    return {
      version:Iron.version,mode:'parallel',status:'ok',checks:[],gates:[],output:[output],
      steps:sequentialSteps,
      effects:p.effects,
      parallel:{
        format:TAG,backend:'Node worker_threads / CPU',function:p.root,
        workers:count,items:p.values.length,ordered:true,
        proof:{pure:true,acyclic:true,independentInputRows:true,maxSequentialSteps:p.stepBound,maxValueBudget:p.dataBound,callDag:p.callDag},
        chunks:parts.map(({start,end,threadId,steps})=>({start,end,threadId,steps}))
      }
    };
  } finally {
    for (const timer of timers) clearTimeout(timer);
    await Promise.allSettled(workers.map(w=>w.terminate()));
  }
}

if (!isMainThread && workerData?.tag === TAG) {
  try {
    const report = Iron.execute(workerData.source,{inputs:workerData.inputs});
    parentPort.postMessage({threadId,report});
  } catch (error) {
    parentPort.postMessage({threadId,error:error.message});
  } finally { parentPort.close(); }
} else module.exports = {plan,run};
