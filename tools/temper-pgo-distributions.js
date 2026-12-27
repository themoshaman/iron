'use strict';
// Independent calibration: the optimizer specializes observed argument values,
// not loops in arbitrary code. Training data consists entirely of synthetic inputs.
const F=require('node:fs'),P=require('node:path'),C=require('node:child_process'),I=require('../src/iron');
const root=P.resolve(__dirname,'..'),file=P.join(root,'examples/pgo-ascension/score.iron'),source=F.readFileSync(file,'utf8'),reference=I.domain(source,'score').map(r=>r.value);
let rng=0x7341aec9;const random=n=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng%n;};
const rows=[];
for(const hot of [0,256,307,461,508]){
 const xs=Array(hot).fill(7);
 for(let i=0;i<512-hot;i++)xs.push(8+i);
 for(let i=xs.length-1;i>0;i--){const j=random(i+1);[xs[i],xs[j]]=[xs[j],xs[i]];}
 const commands=[{batch:xs},{wait:true},{batch:[7,8,1000]},{status:true}];
 const r=C.spawnSync(process.execPath,[P.join(root,'iron.js'),'pgo-live',file],{cwd:root,encoding:'utf8',input:commands.map(x=>JSON.stringify(x)).join('\n')+'\n',timeout:90000});
 if(r.status!==0)throw Error(r.stderr||'PGO failed');
 const [start,train,wait,check,status]=r.stdout.trim().split('\n').map(JSON.parse);
 if(JSON.stringify(train.output)!==JSON.stringify(xs.map(x=>reference[x-1]))||JSON.stringify(check.output)!==JSON.stringify([7,8,1000].map(x=>reference[x-1])))throw Error('Native parity failure');
 rows.push({hot,share:hot/512,trainingInputs:512,active:wait.active,compileState:wait.compileState,reason:wait.reason??null,benchmark:wait.benchmark??null,baselineGateCases:start.baselineGate.cases,postTrainingParity:true,physicalGPU:false});
}
console.log(JSON.stringify({scope:'Synthetic shuffled value distributions. Native kernel throughput only, excluding compilation/profiling/I/O; no general optimization or app-speed claim.',seed:'0x7341aec9',rows},null,2));
