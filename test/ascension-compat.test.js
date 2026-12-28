'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const I=require('../src/iron');
test('v0.11 replays exact v0.8 capture, legacy trap and current native wire',()=>{
 const old=JSON.parse(fs.readFileSync(path.join(__dirname,'../evidence/ascension/v08-trace.irontrace'),'utf8'));assert.equal(old.version,'0.8.0');
 const report=I.replay(old);assert.equal(report.replayed,true);assert.deepEqual(report.output,[7]);
 const wire=fs.readFileSync(path.join(__dirname,'../evidence/native/failure.irontrace'));
 assert.equal(wire.length,206);assert.equal(JSON.parse(wire).version,'0.4.0');
 assert.equal(crypto.createHash('sha256').update(wire).digest('hex'),'fb3db3b37553d26515706f17ba16f9fdee014a004069bf91237fd26a2a9f6386');
 assert.equal(I.replay(JSON.parse(wire)).error.code,'ZERO');
 assert.equal(I.version,'0.12.0-rc.1');assert.equal(I.nativeTraceVersion,'0.4.0');
});
test('current UI HTML regenerated from current compiler, historical verified HTML separately unchanged',()=>{
 const root=path.resolve(__dirname,'..'),B=require('../src/ui-build'),src=fs.readFileSync(path.join(root,'apps/web/queue.iron'),'utf8'),manifest=require('../apps/web/queue.ui.json');
 const current=fs.readFileSync(path.join(root,'apps/web/IRON-Queue-v0.12.0-rc.1.html'),'utf8');
 assert.equal(B.bundle(src,manifest),current);
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'apps/web/IRON-Queue.html'))).digest('hex'),'411f31c4b5afcb6b8d9ca7a8b68345fddb8be6dcda4b2daa6f969554dce94ff8');
});
