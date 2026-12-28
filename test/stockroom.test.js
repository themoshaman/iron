'use strict';
// Independent host-side test oracle only; the application itself is 100% IRON.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = path.resolve(__dirname, '..');
const app = path.join(root, 'examples/stockroom');
const cli = path.join(root, 'iron.js');
const main = path.join(app, 'main.iron');
const fixture = name => JSON.parse(fs.readFileSync(path.join(app,'fixtures',name+'.json'),'utf8'));
const clone = x => JSON.parse(JSON.stringify(x));
const temp = fs.mkdtempSync(path.join(os.tmpdir(),'iron-stockroom-test-'));
let serial = 0;
function run(args) {
  const run = spawnSync(process.execPath,[cli, ...args],{cwd:root, encoding:'utf8', timeout:15000, maxBuffer:32*1024*1024});
  assert.equal(run.error,undefined,run.error?.message);
  let json;
  try { json = JSON.parse(run.stdout); } catch { assert.fail(`Exit ${run.status}: ${run.stdout}\n${run.stderr}`); }
  return {exit:run.status,json};
}
function runInput(input,opts = {}) {
  const filename = path.join(temp,`input-${serial++}.json`);
  fs.writeFileSync(filename,typeof input==='string'?input:JSON.stringify(input));
  return run(['run',opts.main||main,'--locked','--policy',...(opts.simulate===false?[]:['--simulate']),'--input',filename,'--json',...(opts.args||[])]);
}
function oracle(x) {
  const rows = x.catalog.map(([opening,min,cap])=>[opening,0,0,0,opening,min,cap,0]);
  for (let i=0;i<x.events.length;i++) {
    const [sku,q,reason]=x.events[i], r=rows[sku];
    if(reason===1)r[1]+=q; else if(reason===2)r[2]-=q; else r[3]+=q;
    r[4]+=q;
    if(r[4]<0||r[4]>r[6])return {bad:i};
  }
  for(const r of rows)r[7]=r[4]<=r[5]?r[6]-r[4]:0;
  const cols=[0,1,2,3,4,7];
  const totals=cols.map(c=>rows.reduce((sum,row)=>sum+row[c],0));
  return {out:['stockroom-reconciliation/v1',x.batch,1700000000000,x.events.length,
    ['opening','received','shipped','correction','ending','reorder_level','capacity','suggested_reorder'],x.skus,rows,
    ['opening','received','shipped','correction','ending','suggested_reorder'],totals,x.skus.filter((_,i)=>rows[i][7]>0)]};
}
function expectOk(x) {
  const expected=oracle(x);
  assert.ok(expected.out,'oracle input valid');
  const {exit,json}=runInput(x);
  assert.equal(exit,0,JSON.stringify(json.error||json.gates));
  assert.equal(json.status,'ok');
  assert.ok(json.checks.every(c=>c.passed));
  assert.equal(json.gates.length,1);
  assert.equal(json.gates[0].allowed,true);
  assert.deepEqual(json.output,expected.out);
  return json;
}
function expectDenied(x,reason) {
  const {exit,json}=runInput(x);
  assert.equal(exit,3,JSON.stringify(json));
  assert.equal(json.status,'withheld');
  assert.equal(json.gates[0].allowed,false);
  assert.ok(json.gates[0].reasons.some(r=>r.includes(reason)),JSON.stringify(json.gates));
  assert.deepEqual(json.output,[]);
  return json;
}
function modified(f) {const x=fixture('valid'); f(x); return x;}
let seed=0x31415926;
function next(n) {seed=(Math.imul(seed,1664525)+1013904223)>>>0; return seed%n;}
function generated(b,skuCount,nEvents) {
  const skus=Array.from({length:skuCount},(_,i)=>`SKU-${i}`);
  const catalog=skus.map(()=>{const cap=1+next(100000);return [next(cap+1),next(cap+1),cap];});
  const stocks=catalog.map(r=>r[0]);
  const events=[];
  for(let i=0;i<nEvents;i++) {
    const sku=next(skuCount), cap=catalog[sku][2], stock=stocks[sku];
    const receive=stock===0||(stock<cap&&next(2)===1);
    const q=receive?1+next(cap-stock):-(1+next(stock));
    const reason=next(3)===0?3:receive?1:2;
    events.push([sku,q,reason]); stocks[sku]+=q;
  }
  return {batch:`B-${b}`,skus,catalog,event_ids:events.map((_,i)=>`E-${b}-${i}`),events};
}
test('locked package verifies and only Clock is requested',()=>{
  const verify=run(['pkg','verify',app]); assert.equal(verify.exit,0);
  const audit=run(['pkg','audit',app]); assert.equal(audit.exit,0);
  assert.equal(audit.json.denied,false);
  const capabilities=[...new Set(audit.json.audit.flatMap(a=>a.requested))];
  assert.deepEqual(capabilities,['Clock']);
  const ck=run(['check',main,'--full','--locked','--policy','--json']);
  assert.equal(ck.exit,0); assert.equal(ck.json.status,'checked');
});
test('reference batch reconciles exact outputs including alerts',()=>{
  const result=expectOk(fixture('valid'));
  assert.deepEqual(result.output[8],[42,25,36,1,32,58]);
  assert.deepEqual(result.output[9],['WIDGET-B','GASKET-7']);
});
test('maximum catalog and event cardinalities (including single-SKU concentration)',()=>{
  expectOk(fixture('boundary')); expectOk(fixture('boundary-single'));
  expectOk(generated('max-random',32,128));
  const x=generated('max-labels',32,128);
  x.skus=x.skus.map(v=>v.padEnd(64,'X'));
  x.event_ids=x.event_ids.map(v=>v.padEnd(64,'X'));
  expectOk(x);
});
test('exact edges: empty batch, threshold, zero stock and maximum quantity',()=>{
  const x={batch:'EMPTY',skus:['X','Y','Z'],catalog:[[0,0,1],[100000,100000,100000],[4,3,5]],event_ids:[],events:[]};
  expectOk(x);
  expectOk({...x,event_ids:['A','B'],events:[[1,-100000,2],[1,100000,1]]});
});
test('seeded 64 valid ledgers match an independent imperative oracle',()=>{
  for(let i=0;i<64;i++) expectOk(generated(i,1+next(32),next(129)));
});
test('duplicate IDs, mismatched shapes and catalog limits denied',()=>{
  const cases=[
    [x=>x.skus[0]=x.skus[1],'SKU labels'], [x=>x.skus[0]='','SKU labels'],
    [x=>x.skus[0]='A ','SKU labels'], [x=>x.event_ids[1]=x.event_ids[0],'Event identifiers'],
    [x=>x.event_ids[0]='','Event identifiers'],[x=>x.batch='','Batch identifier'],
    [x=>x.catalog[0]=[1,2],'Catalog requires'], [x=>x.catalog[0]=[51,2,50],'Catalog requires'],
    [x=>x.catalog[0]=[1,2,100001],'Catalog requires'], [x=>x.catalog[0]=[-1,2,5],'Catalog requires'],
    [x=>x.catalog[0]=[1,6,5],'Catalog requires'],[x=>x.catalog[0]=[1,0,0],'Catalog requires'],
    [x=>x.catalog.pop(),'Catalog requires'],[x=>x.event_ids.pop(),'Events require'],
    [x=>x.events[0]=[0,2],'Events require'],[x=>x.events[0]=[99,2,1],'Events require'],
    [x=>x.events[0]=[-1,2,1],'Events require'],[x=>x.events[0]=[0,-2,1],'Events require'],
    [x=>x.events[0]=[0,2,2],'Events require'],[x=>x.events[0]=[0,1,4],'Events require'],
    [x=>x.events[0]=[0,0,3],'Events require'],[x=>x.events[0]=[0,100001,1],'Events require'],
  ];
  for(const [change,reason] of cases)expectDenied(modified(change),reason);
  expectDenied(generated('too-many',1,129),'Events require');
  expectDenied(generated('too-many-sku',33,1),'Catalog requires');
});
test('chronological underflow and overflow remain denied if subsequent row repairs ending balance',()=>{
  const x={batch:'TIMELINE',skus:['X'],catalog:[[3,1,5]],event_ids:['A','B'],events:[[0,-4,2],[0,4,1]]};
  expectDenied(x,'zero-based event: 0');
  expectDenied({...x,events:[[0,3,1],[0,-3,2]]},'zero-based event: 0');
});
test('seeded 32 injected invalid timelines report exact first offending event',()=>{
  for(let i=0;i<32;i++) {
    const x=generated(`bad-${i}`,1+next(8),2+next(64));
    const point=next(x.events.length), sku=x.events[point][0];
    const stock=x.catalog[sku][0]+x.events.slice(0,point).filter(e=>e[0]===sku).reduce((a,e)=>a+e[1],0);
    // Keep quantities in legal range; force a violation. Stock==max requires overflow +1.
    x.events[point]=[sku,stock<100000?-(stock+1):1,stock<100000?2:1];
    assert.equal(oracle(x).bad,point);
    expectDenied(x,`zero-based event: ${point}`);
  }
});
test('invalid JSON shape, duplicate keys and exact integer semantics fail closed',()=>{
  const obj=fixture('valid');
  for(const input of [modified(x=>x.events[0][1]='10'),modified(x=>delete x.events),modified(x=>x.extra=true),
    JSON.stringify(obj).replace('"batch":','"batch":"duplicate","batch":'),
    JSON.stringify(obj).replace('[0,10,1]','[0,10.0000000000000001,1]')]) {
    const result=runInput(input); assert.equal(result.exit,2);assert.equal(result.json.status,'error');assert.deepEqual(result.json.output,[]);
  }
});
test('missing Clock capability denies successful batch without partial output',()=>{
  const result=runInput(fixture('valid'),{simulate:false});
  assert.equal(result.exit,2);assert.equal(result.json.error.code,'HANDLER');assert.deepEqual(result.json.output,[]);
  assert.equal(result.json.error.file,'vendor/report/report.iron');
});
test('repeatability, one effect in valid trace, zero effects in denied trace, offline replay',()=>{
  const valid=fixture('valid');
  const trace=path.join(temp,'valid.irontrace');
  const one=runInput(valid,{args:['--trace',trace]}); assert.equal(one.exit,0);
  assert.deepEqual(one.json.output,expectOk(valid).output);
  const t=JSON.parse(fs.readFileSync(trace,'utf8'));assert.equal(t.events.length,1);assert.equal(t.events[0].request.operation,'Clock.now');
  const again=run(['run',main,'--locked','--policy','--replay',trace,'--json']);
  assert.equal(again.exit,0);assert.equal(again.json.replayed,true);assert.deepEqual(again.json.output,one.json.output);
  const bad=modified(x=>x.event_ids[0]=x.event_ids[1]);
  const badTrace=path.join(temp,'denied.irontrace');
  const denied=runInput(bad,{args:['--trace',badTrace]});assert.equal(denied.exit,3);assert.deepEqual(denied.json.output,[]);
  assert.equal(JSON.parse(fs.readFileSync(badTrace,'utf8')).events.length,0);
  const deniedAgain=run(['run',main,'--locked','--policy','--replay',badTrace,'--json']);
  assert.equal(deniedAgain.exit,3);assert.equal(deniedAgain.json.replayed,true);assert.deepEqual(deniedAgain.json.output,[]);
});
test('locked copy detects tampered dependency before execution',()=>{
  const copy=path.join(temp,'tamper');fs.cpSync(app,copy,{recursive:true});
  fs.appendFileSync(path.join(copy,'vendor/report/report.iron'),'\n# changed bytes\n');
  const result=runInput(fixture('valid'),{main:path.join(copy,'main.iron')});
  assert.equal(result.exit,2);assert.deepEqual(result.json.output,[]);
  assert.match(JSON.stringify(result.json.error),/lock/i);
});
test.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
