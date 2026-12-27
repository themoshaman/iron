'use strict';
// Mutants are isolated in memory; original compiler source and pins never change.
const fs=require('node:fs'),path=require('node:path');
const S=require('./temper-scalar');
const mutations=[
 ['cmp-eq-as-ne','if eq(op,3) { 81 }','if eq(op,3) { 82 }'],
 ['cmp-ne-as-eq','if eq(op,4) { 82 }','if eq(op,4) { 81 }'],
 ['cmp-lt-as-le','if eq(op,5) { 83 }','if eq(op,5) { 87 }'],
 ['cmp-le-as-lt','if eq(op,6) { 87 }','if eq(op,6) { 83 }'],
 ['cmp-gt-as-ge','if eq(op,7) { 85 }','if eq(op,7) { 89 }'],
 ['cmp-ge-as-gt','if eq(op,7) { 85 } else { 89 }','if eq(op,7) { 85 } else { 85 }'],
 ['unchecked-add-intermediate','let a = out(124) cCall(cCheckHelper())','let a = out(124) 0'],
 ['unchecked-sub-intermediate','let b = out(125) cCall(cCheckHelper())','let b = out(125) 0'],
 ['unchecked-mul-intermediate','if eq(op,11) { cCall(cMulHelper()) }','if eq(op,11) { out(126) }'],
 ['skip-second-param-guard','let a = cBounds(i,cArg(row,i))','let a = if eq(i,1) {0}else{cBounds(i,cArg(row,i))}'],
 ['skip-third-param-guard','let a = cBounds(i,cArg(row,i))','let a = if eq(i,2) {0}else{cBounds(i,cArg(row,i))}'],
 ['skip-return-guard','let n = cBounds(slot,add(row,12))','let n = 0'],
 ['comparison-equality-order','if le(op,4) { 3 }','if le(op,4) { 4 }'],
 ['branch-scope-leak','let d = st(65560,count)','let d = 0'],
 ['63-local-limit','let d = st(65568,add(ld(add(row,8)),64))\n  let args = cParams(row,1)','let d = st(65568,add(ld(add(row,8)),63))\n  let args = cParams(row,1)'],
 ['short-and-inverted','if eq(op,2) { out(69) } else { 0 }','if eq(op,2) { 0 } else { out(69) }'],
 ['short-or-constant','if eq(op,2) { 0 } else { 1 },0','if eq(op,2) { 0 } else { 0 },0']
];
function run(root){
 const A=require(path.join(root,'src/bootstrap-gatebreak')),B=require(path.join(root,'src/bootstrap-guest')),source=fs.readFileSync(A.SOURCE,'utf8'),seed=fs.readFileSync(A.ASCENSION_SEED),baseline=B.compileWith(seed,source);
 let records=S.canaries(),bad=S.invalid,base=S.assess(root,baseline,records,bad,60,false),results=[];
 for(const [id,from,to] of mutations){let matches=source.split(from).length-1;if(matches!==1){results.push({id,status:'unapplied',matches});continue}
 let change=source.replace(from,to),first,second,third;
 try{first=B.compileWith(seed,change);second=B.compileWith(first,change);third=B.compileWith(second,change)}catch(e){results.push({id,status:'mutation-build-failed',error:e.message});continue}
 if(first.equals(baseline)){results.push({id,status:'unchanged'});continue}
 let stable=first.equals(second)&&second.equals(third);if(!stable){results.push({id,status:'fixed-point-failed'});continue}
 const test=S.assess(root,second,records,bad,2,false);
 results.push({id,status:test.totals.failures?'killed':'survived',fixedPoint:true,artifactSha256:S.sha(second),failureCount:test.totals.failures,witnesses:test.failures});
 }
 return {sourceSha256:S.sha(source),baselineSha256:S.sha(baseline),baselineFailures:base.totals.failures,planned:mutations.length,results,counts:Object.fromEntries(['killed','survived','unapplied','mutation-build-failed','unchanged','fixed-point-failed'].map(s=>[s,results.filter(r=>r.status===s).length]))}
}
if(require.main===module)console.log(JSON.stringify(run(path.resolve(process.argv[2])),(_,v)=>typeof v==='bigint'?v+'n':v,2));
module.exports={run,mutations};
