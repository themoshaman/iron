'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),I=require('../src/iron');
const root=path.resolve(__dirname,'..'),cli=path.join(root,'iron.js');
const invoke=(...args)=>cp.spawnSync(process.execPath,[cli,...args],{encoding:'utf8',cwd:root,timeout:30000});
test('explicit normal build path compiles real recursive ordinary IRON source and executes checked BigInt WASM; no host codegen',t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'iron-selfhosted-cli-'));t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 const src='examples/ascension/teleport.iron',out=path.join(temp,'normal.wasm');
 const r=invoke('build',src,'--target','wasm','--selfhosted','-o',out);a.equal(r.status,0,r.stderr||r.stdout);
 const receipt=JSON.parse(r.stdout);a.equal(receipt.hostParserInvoked,false);a.equal(receipt.hostCodegenInvoked,false);
 const m=new WebAssembly.Module(fs.readFileSync(out));a.deepEqual(WebAssembly.Module.imports(m),[]);
 const run=new WebAssembly.Instance(m).exports.report;
 for(let n=0;n<=20;n++)for(const q of [false,true]){const expected=I.execute(fs.readFileSync(path.join(root,src),'utf8')+'\nemit report('+n+','+q+')').output[0];a.equal(run(BigInt(n),q?1n:0n),BigInt(expected));}
 a.throws(()=>run(21n,0n),WebAssembly.RuntimeError);
 const bad=path.join(temp,'unsupported.iron'),badout=path.join(temp,'bad.wasm');
 fs.writeFileSync(bad,'use Clock.now\nfn report() -> Int { now() }\n');
 const refused=invoke('build',bad,'--target','wasm','--selfhosted','-o',badout);a.notEqual(refused.status,0);a.equal(fs.existsSync(badout),false);
 const notWasm=invoke('build',src,'--target','windows','--selfhosted','-o',badout);a.notEqual(notWasm.status,0);a.equal(fs.existsSync(badout),false);
});
