'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),I=require('../src/iron');
const root=path.resolve(__dirname,'..');
test('v0.11 replays a real frozen v0.9 capture with exact historical result',()=>{
 const original=JSON.parse(fs.readFileSync(path.join(root,'evidence/gatebreak/v09-trace.irontrace'),'utf8'));
 a.equal(original.version,'0.9.0');const now=I.replay(original);a.equal(now.replayed,true);a.deepEqual(now.output,[9]);a.equal(I.version,'0.11.2');a.equal(I.nativeTraceVersion,'0.4.0');
});
test('historical browser bytes retained and current HTML emitted from current engine',()=>{
 const hash=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,p))).digest('hex');
 a.equal(hash('apps/web/IRON-Queue-v0.9.html'),'2843a8b34e45938a287da6f9269f7076908c172dec90ede265f596b8ee1cb14a');
 const B=require('../src/ui-build'),src=fs.readFileSync(path.join(root,'apps/web/queue.iron'),'utf8'),man=require('../apps/web/queue.ui.json');
 a.equal(fs.readFileSync(path.join(root,'apps/web/IRON-Queue-v0.11.2.html'),'utf8'),B.bundle(src,man));
});
test('v0.11 replays an exact original v0.10 capture without changing historical data',()=>{
 const old=JSON.parse(fs.readFileSync(path.join(root,'evidence/forge/v010-trace.irontrace'),'utf8'));
 a.equal(old.version,'0.10.0');const r=I.replay(old);a.equal(r.replayed,true);a.deepEqual(r.output,[49]);
});
test('v0.11.2 replays the frozen v0.11.0 capture unchanged',()=>{
 const original=JSON.parse(fs.readFileSync(path.join(root,'evidence/temper/v0110-trace.irontrace'),'utf8'));a.equal(original.version,'0.11.0');const now=I.replay(original);a.equal(now.replayed,true);a.deepEqual(now.output,[27]);
});
