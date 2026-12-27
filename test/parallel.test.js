'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const Iron = require('../src/iron');
const parallel = require('../src/parallel');
const fixture = fs.readFileSync(path.join(__dirname,'../examples/parallel/score.iron'),'utf8');
const sample = JSON.parse(fs.readFileSync(path.join(__dirname,'../examples/parallel/rows.json'),'utf8'));
const program = (definition,expression='[f(x) for x in rows]') =>
  definition+'\ninput rows: [Int]\nemit '+expression;

test('ordinary pure map sharded across real CPU workers, sequential parity exhaustive domain and exact order', async () => {
  const input = {rows:Array.from({length:2049},(_,i)=>((i*1024)%2049)-1024)};
  const sequential = Iron.execute(fixture,{inputs:input});
  assert.equal(sequential.status,'ok');
  const report = await parallel.run(fixture,input,{workers:4});
  assert.equal(report.status,'ok');
  assert.deepEqual(report.output,sequential.output);
  assert.deepEqual(report.output[0],input.rows.map(x=>x*x+3));
  assert.equal(report.steps,sequential.steps);
  assert.equal(report.parallel.workers,4);
  assert.equal(new Set(report.parallel.chunks.map(x=>x.threadId)).size,4);
  assert.ok(report.parallel.chunks.every(x=>x.threadId>0));
  assert.equal(report.parallel.chunks[0].start,0);
  assert.equal(report.parallel.chunks.at(-1).end,2049);
  for (let i=1;i<4;i++) assert.equal(report.parallel.chunks[i].start,report.parallel.chunks[i-1].end);
  assert.deepEqual(report.parallel.proof.callDag,{square:[],score:['square']});
  assert.ok(report.parallel.proof.maxSequentialSteps>=sequential.steps);
  assert.ok(report.parallel.proof.maxValueBudget<=Iron.limits.data);
});

test('conditional and local scalar computation preserve sequential outputs under uneven and repeated partitions', async () => {
  const src = program('fn f(x: Int) -> Int { if x < 0 { let y = x * x; y + 1 } else { max(x, 3) } }');
  const inputs = {rows:[3,-8,2,-1,5,10,-2,-10,1,3,10]};
  const expected = Iron.execute(src,{inputs});
  assert.equal(expected.status,'ok');
  const [a,b] = await Promise.all([parallel.run(src,inputs,{workers:3}),parallel.run(src,inputs,{workers:2})]);
  assert.deepEqual(a.output,expected.output);
  assert.deepEqual(a.output,b.output);
  assert.equal(a.steps,expected.steps);
  assert.equal(b.steps,expected.steps);
  assert.equal(a.parallel.workers,3);
  assert.equal(b.parallel.workers,2);
});

test('worker count caps to item count; automatic default and one-worker case run same source', async () => {
  const [a,b,c] = await Promise.all([
    parallel.run(fixture,{rows:[1,3]},{workers:8}),
    parallel.run(fixture,{rows:[7]},{workers:1}),
    parallel.run(fixture,sample)
  ]);
  assert.equal(a.parallel.workers,2);
  assert.equal(b.parallel.workers,1);
  assert.deepEqual(a.output,[[4,12]]);
  assert.deepEqual(b.output,[[52]]);
  assert.deepEqual(c.output,Iron.execute(fixture,{inputs:sample}).output);
  assert.ok(c.parallel.workers>=1&&c.parallel.workers<=8);
});

test('effectful, foreign, captured, filtered and dependent computation fails closed before workers', async () => {
  const cases = [
    ['use Clock.now as now\n'+program('fn f(x: Int) -> Int { x + now() }'),/effect|imports/i],
    ['let offset = 5\n'+program('fn f(x: Int) -> Int { x + offset }'),/offset|capture/i],
    [program('fn f(x: Int) -> Int { x * 2 }','[f(x+1) for x in rows]'),/dependent|capturing/i],
    [program('fn f(x: Int) -> Int { x * 2 }','[f(x) for x in rows if x > 0]'),/filtered/i],
    [program('fn f(x: Int) -> Int { x * 2 }')+'\nemit 1',/exactly one emit/i],
    [program('fn f(x: Int) -> Int { sum([x,x]) }'),/unproved|scalar/i],
    [program('fn f(x: Int) -> Int { f(x) }'),/recurs/i],
    ['fn f(x: Int) -> Int { g(x) }\nfn g(x: Int) -> Int { f(x) }\ninput rows: [Int]\nemit [f(x) for x in rows]',/recurs/i],
  ];
  for (const [src,error] of cases) await assert.rejects(parallel.run(src,{rows:[1,2]},{workers:2}),error);
});

test('malformed input, oversized global budget and invalid worker counts fail closed', async () => {
  for(const input of [{rows:[1,2],other:1},{rows:[1,0.5]},{rows:[1,,3]},{rows:[]},
    {rows:[Number.MAX_SAFE_INTEGER+1]}, {rows:Array(4097).fill(1)}])
    await assert.rejects(parallel.run(fixture,input,{workers:2}),/input|size/i);
  for (const workers of [0,9,1.5,NaN]) await assert.rejects(parallel.run(fixture,sample,{workers}),/worker count/i);
  // Two calls at each level cause an exponential abstract step bound even
  // though the source and input themselves fit. Must not reset limits by shard.
  const helpers=['fn g0(x: Int) -> Int { x }'];
  for(let i=1;i<=20;i++) helpers.push('fn g'+i+'(x: Int) -> Int { g'+(i-1)+'(x) + g'+(i-1)+'(x) }');
  const heavy=helpers.join('\n')+'\ninput rows: [Int]\nemit [g20(x) for x in rows]';
  await assert.rejects(parallel.run(heavy,{rows:[1,2]},{workers:2}),/budget/i);
});

test('worker runtime traps reject entire map; no partial output', async () => {
  const src = program('fn f(x: Int) -> Int { 100 / x }');
  await assert.rejects(parallel.run(src,{rows:[1,5,0,10,2,3]},{workers:3}),/ZERO.*No output released/);
  const finite = program('fn f(x: Int) -> Int { x * x }');
  await assert.rejects(parallel.run(finite,{rows:[1,Number.MAX_SAFE_INTEGER]},{workers:2}),/RANGE.*No output released/);
});
