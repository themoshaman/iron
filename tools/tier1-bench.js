'use strict';
// Reproducible end-to-end generated-code project benchmark. Every physical
// source line is code; no blank or comment padding. Cold check reads disk,
// parses/type/effect checks each module and writes persistent authenticated CAS.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {performance}=require('node:perf_hooks'),{Workspace,FORMAT}=require('../src/incremental-forge');
const MODULES=Number(process.env.FORGE_BENCH_MODULES||2000),FUNCTIONS=Number(process.env.FORGE_BENCH_FUNCTIONS||51);
if(!Number.isInteger(MODULES)||MODULES<64||MODULES>10000||!Number.isInteger(FUNCTIONS)||FUNCTIONS<2||FUNCTIONS>125)throw Error('Invalid benchmark scale.');
const name=i=>'module_'+String(i).padStart(4,'0'),entry=i=>'entry_'+String(i).padStart(4,'0');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-tier1-million-'));
const stamp=()=>performance.now(),round=n=>+n.toFixed(3),timed=fn=>{const t=stamp(),value=fn();return {ms:round(stamp()-t),value};};
const metric=a=>{a=[...a].sort((a,b)=>a-b);return {samples:a.length,medianMs:round(a.length%2?a[Math.floor(a.length/2)]:(a[a.length/2-1]+a[a.length/2])/2),p95Ms:round(a[Math.ceil(.95*a.length)-1]),maxMs:round(a.at(-1)),under10Ms:a.filter(x=>x<10).length};};
function moduleSource(i){
 const f=[];
 for(let j=0;j<FUNCTIONS;j++){
  const fn=j===0?'pub fn '+entry(i)+'(x:Int)->Int needs {} {':'fn item_'+i+'_'+j+'(x:Int)->Int {';
  const a=j===0&&i>0&&i<32?entry(i-1)+'(x)':'x + '+((i+j)%31+1);
  f.push([fn,'  let a = '+a,'  let b = a * 2','  let c = b - 3','  let d = c + 4','  let e = d * 5','  let f = e - 6','  let g = f + 7','  g','}'].join('\n'));
 }
 return f.join('\n')+'\n';
}
function write(i,s){fs.writeFileSync(path.join(dir,name(i)+'.iron'),s);}
function summary(r){return {status:r.status,modules:r.modules,physicalLines:r.physicalLines,sourceBytes:r.sourceBytes,failed:r.failed,blocked:r.blocked,work:r.work,cache:r.cache};}
try{
 const creation=timed(()=>{
  const modules={};let bytes=0,nonempty=0;
  for(let i=0;i<MODULES;i++){const src=moduleSource(i);write(i,src);bytes+=Buffer.byteLength(src);nonempty+=src.split('\n').filter(Boolean).length;modules[name(i)]={file:name(i)+'.iron',dependencies:i>0&&i<32?[name(i-1)]:[]};}
  fs.writeFileSync(path.join(dir,'iron-forge.json'),JSON.stringify({format:FORMAT,modules}));
  return {modules:MODULES,functions:MODULES*FUNCTIONS,physicalCodeLines:nonempty,sourceBytes:bytes};
 });
 console.error('Generated '+creation.value.physicalCodeLines+' nonempty code lines in '+creation.ms+' ms.');
 const cold=timed(()=>{const w=new Workspace(dir,{cacheDir:path.join(dir,'trusted-cache')});return {w,report:w.full()};});
 let w=cold.value.w;rCheck(cold.value.report);
 console.error('Cold check '+cold.ms+' ms; '+cold.value.report.work.modulesChecked+' typed modules.');
 function rCheck(r){assert.equal(r.status,'checked',JSON.stringify(r.diagnostics.slice(0,3)));assert.equal(r.physicalLines,creation.value.physicalCodeLines);}
 const warmFull=timed(()=>w.full());rCheck(warmFull.value);
 const localIdx=Math.floor(MODULES/2),localSrc=moduleSource(localIdx),local=[],localWrite=[],localStats=[];
 for(let i=0;i<20;i++){
  const wr=timed(()=>write(localIdx,localSrc.replace('let g = f + 7','let g = f + '+(i+8))));
  const check=timed(()=>w.delta([name(localIdx)]));rCheck(check.value);assert.equal(check.value.work.sourceFilesRead,1);assert.equal(check.value.work.interfaceChanges,0);assert.equal(check.value.work.modulesChecked,1);
  local.push(check.ms);localWrite.push(wr.ms);localStats.push({checked:check.value.work.modulesChecked,sourceBytes:check.value.work.sourceBytesRead});
 }
 const noChange=[],noChangeEmpty=[];
 for(let i=0;i<20;i++){const t=timed(()=>w.delta([name(localIdx)]));rCheck(t.value);assert.equal(t.value.work.modulesUnchanged,1);noChange.push(t.ms);const z=timed(()=>w.delta([]));rCheck(z.value);noChangeEmpty.push(z.ms);}
 // A genuine interface change at the beginning of the 32-module chain.
 // Replace just the first function; keep the same physical number of code lines.
 const original=moduleSource(0),start=original.indexOf('fn item_0_1'),changed=[
  'pub fn '+entry(0)+'(x:Bool)->Int needs {} {','  let a = if x {1} else {0}','  let b = a * 2','  let c = b - 3','  let d = c + 4','  let e = d * 5','  let f = e - 6','  let g = f + 7','  g','}'
 ].join('\n')+'\n'+original.slice(start);
 write(0,changed);const impact=timed(()=>w.delta([name(0)]));
 assert.equal(impact.value.status,'error');assert.equal(impact.value.failed,1);assert.equal(impact.value.blocked,30);assert.equal(impact.value.work.interfaceChanges,32);
 const repairWrite=timed(()=>write(0,original));const repair=timed(()=>w.delta([name(0)]));rCheck(repair.value);
 const persistent=timed(()=>new Workspace(dir,{cacheDir:path.join(dir,'trusted-cache')}).full());rCheck(persistent.value);assert.equal(persistent.value.cache.summaryHits,MODULES);assert.equal(persistent.value.work.modulesChecked,0);
 console.log(JSON.stringify({
  format:'iron-forge-million-loc-benchmark/1',runtime:process.version,platform:process.platform,arch:process.arch,cpu:os.cpus()[0]?.model,logicalCPUs:os.cpus().length,
  construction:{...creation.value,creationMs:creation.ms},cold:{milliseconds:cold.ms,...summary(cold.value.report)},
  warmFullNoChange:{milliseconds:warmFull.ms,...summary(warmFull.value)},
  warmLocalEdits:{...metric(local),writeMs:metric(localWrite),perSampleWork:localStats[0],operation:'One changed source module read, hashed, parsed and real type/ownership/effects checked; 19+ unchanged downstream modules not assumed to need work if interface unchanged.'},
  warmUnchangedFile:metric(noChange),warmEmptyDelta:metric(noChangeEmpty),
  transitiveInterfaceEdit:{milliseconds:impact.ms,...summary(impact.value),diagnosticCount:impact.value.diagnostics.length,firstDiagnostic:impact.value.diagnostics[0]},
  transitiveRepair:{milliseconds:repair.ms,writeMs:repairWrite.ms,...summary(repair.value)},
  persistentFreshSession:{milliseconds:persistent.ms,...summary(persistent.value)},
  scope:'Generated multi-module actual IRON source, nonempty code LOC (no padding). All source files read and hashed at cold/full scan; local and explicit-delta samples receive complete edit list and exclude file write time (reported separately). No editor rendering, LSP transport, codegen, Z3, release proofs, or sandbox generation. Development machine not isolated from other workloads.'
 },null,2));
}finally{fs.rmSync(dir,{recursive:true,force:true});}
