'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const S=require('../tools/temper-scalar'),M=require('../tools/temper-mutations');
const root=path.resolve(__dirname,'..'),compiler=path.join(root,'evidence/temper/bootstrap-fixed-point/stage2.wasm'),bin=fs.readFileSync(compiler);
test('independent seeded scalar BigInt/Bool differential and malformed controls pass actual fixed point',()=>{
 const r=S.assess(root,bin,[...S.canaries(),...S.generated(0x621d2aa1,70),...S.generated(0x83170053,70)],S.invalid);
 assert.equal(r.totals.failures,0,JSON.stringify(r.failures,(_,v)=>typeof v==='bigint'?v+'n':v));
 assert.equal(r.totals.plannedCalls,r.totals.executedCalls);
 assert.equal(r.totals.oracleTraps,r.totals.guestTraps);assert.equal(r.totals.oracleTraps,r.totals.hostTraps);
 assert.equal(r.totals.invalidGuestRejected,r.totals.invalidCases);assert.equal(r.totals.invalidHostRejected,r.totals.invalidCases);
 assert.equal(r.totals.unsupportedGuestRejected,r.totals.unsupportedCases)
});
test('all 17 deliberately defective distinct fixed-point compilers are killed by independent semantic canaries',()=>{
 const r=M.run(root);assert.equal(r.baselineFailures,0);assert.equal(r.counts.killed,17,JSON.stringify(r.counts));assert.ok(r.results.every(x=>x.fixedPoint&&x.witnesses.length));
});
test('cold source stack regression succeeds, larger host-token-limit case distinguished',()=>{
 const r=S.stackProbe(root,compiler);assert.equal(r.results[0].sourceBytes,6638);assert.ok(r.results[0].calls.every(x=>x.matched));assert.ok(r.results[1].compiled);
 for(const x of r.results[1].calls){assert.equal(x.guest,x.expected);assert.equal(x.host.code,'LIMIT');assert.equal(x.matched,false)}
});
