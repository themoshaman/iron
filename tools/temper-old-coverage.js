'use strict';
const path=require('node:path'),fs=require('node:fs'),cp=require('node:child_process'),os=require('node:os');
const {mutations}=require('./temper-mutations');
const testPattern='unmodified existing|unmodified real rate|both original|unmodified actual PGO|safe-range arithmetic|static Bool|independently malformed';
async function main(root){
 const A=require(path.join(root,'src/bootstrap-gatebreak')),B=require(path.join(root,'src/bootstrap-guest')),source=fs.readFileSync(A.SOURCE,'utf8'),seed=fs.readFileSync(A.ASCENSION_SEED),baseline=A.fixedPoint();
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-temper-old-coverage-')),pre=path.join(d,'preload.cjs');
 fs.writeFileSync(pre,"const fs=require('node:fs'); const A=require(process.env.TEMPER_BOOT); const original=A.fixedPoint(); const second=fs.readFileSync(process.env.TEMPER_MUTANT); A.fixedPoint=()=>({...original,first:second,second,third:second});\n");
 const work=[['baseline',baseline.second],...mutations.map(([id,from,to])=>{
 if(source.split(from).length!==2)throw Error('mutation not unique '+id);
 const changed=source.replace(from,to),first=B.compileWith(seed,changed),second=B.compileWith(first,changed),third=B.compileWith(second,changed);
 if(!first.equals(second)||!second.equals(third)||second.equals(baseline.second))throw Error('bad mutant '+id);
 return [id,second]
 })];
 const results=[];let cursor=0;
 async function worker(){while(cursor<work.length){
 const [id,bin]=work[cursor++],file=path.join(d,'m'+results.length+'-'+id+'.wasm');fs.writeFileSync(file,bin);
 let result=await new Promise(resolve=>{const child=cp.spawn(process.execPath,['--require',pre,'--test','--test-reporter=tap','--test-name-pattern',testPattern,path.join(root,'test/bootstrap-gatebreak.test.js')],{env:{...process.env,TEMPER_BOOT:path.join(root,'src/bootstrap-gatebreak.js'),TEMPER_MUTANT:file}});let log='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);child.on('close',code=>resolve({code,log}));child.on('error',e=>resolve({code:null,log:e.message}))});
 let pass=Number(result.log.match(/^# pass (\d+)$/m)?.[1]),fail=Number(result.log.match(/^# fail (\d+)$/m)?.[1]),skip=Number(result.log.match(/^# skipped (\d+)$/m)?.[1]);
 results.push({id,pass,fail,skip,exit:result.code,status:pass+fail!==8?'unclassified':fail>0&&result.code===1?'killed':fail===0&&result.code===0?'survived':'unclassified',witnesses:result.log.split('\n').filter(x=>x.startsWith('not ok '))});
 }}
 try{await Promise.all(Array.from({length:3},()=>worker()));}finally{fs.rmSync(d,{recursive:true,force:true})}
 return {scope:'Original Forge 7 semantic tests plus pinned CLI test; excludes structural fixed-point and source-mutation provenance tests; test files unchanged.',testPattern,results,counts:Object.fromEntries(['killed','survived','unclassified'].map(s=>[s,results.filter(r=>r.id!=='baseline'&&r.status===s).length]))};
}
if(require.main===module)main(path.resolve(process.argv[2])).then(x=>console.log(JSON.stringify(x,null,2))).catch(e=>{console.error(e);process.exitCode=1});
