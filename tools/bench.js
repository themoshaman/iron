'use strict';
const Iron=require('../src/iron'),{performance}=require('node:perf_hooks'),os=require('node:os');
const assert=require('node:assert/strict');
const count=650;
const functions=Array.from({length:count},(_,i)=>'fn item'+i+'(x: Int) -> Int { x * '+i+' + 1 }');
const s=Iron.session(), times=[];
let cold,stats;
for (let i=0;i<=31;i++) {
  functions[320]='fn item320(x: Int) -> Int { x * 320 + '+(i+1)+' }';
  const src=functions.join('\n')+'\nemit item320(9)';
  const t=performance.now();
  const r=s.execute(src,{mode:'check'});
  const dt=performance.now()-t;
  assert.equal(r.status,'checked');
  if (i===0) {cold=dt;assert.equal(r.stats.checked,count);}
  else {
    assert.equal(r.stats.reused,count-1);assert.equal(r.stats.checked,1);
    stats=r.stats;times.push(dt);
  }
}
times.sort((a,b)=>a-b);
const ms=n=>Math.round(n*100)/100;
console.log(JSON.stringify({runtime:process.version,platform:os.platform()+' '+os.arch(),cpu:os.cpus()[0]?.model,
  functions:count,edits:times.length,cold_ms:ms(cold),median_ms:ms(times[15]),p95_ms:ms(times[29]),max_ms:ms(times[30]),
  definition_type_checks:stats,scope:'In-process checks. Reuse unchanged syntax for eligible single-line edits and analyze the module. Reuse unchanged function type checks. No link or code generation.'},null,2));
