'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:child_process');
const cli=P.resolve(__dirname,'../iron.js');
function temp(t){const d=F.mkdtempSync(P.join(O.tmpdir(),'iron round '));t.after(()=>F.rmSync(d,{recursive:true,force:true}));return d;}
function call(d,...args){return C.spawnSync(process.execPath,[cli,...args],{cwd:d,encoding:'utf8',timeout:15000});}
test('R7 public run flags refuse missing and empty values before pure program output',t=>{
 const d=temp(t);F.writeFileSync(P.join(d,'d.iron'),'input x: Int = 1\nemit x\n');
 for(const flag of ['--input','--trace','--replay','--heal','--python','--native','--library','--permit','--services']){
  for(const tail of [[],['']]) {
   const r=call(d,'run','d.iron',flag,...tail);A.equal(r.status,2,flag+' '+r.stdout+' '+r.stderr);A.equal(r.stdout,'');A.match(r.stderr,/Expected a nonempty value/);
  }
 }
 for(const [mode,flags] of [['verify',['--input','--cache','--mocks']],['test',['--input','--cache','--mocks']],['build',['--target','-o','--value','--profile','--enable','--profile-manifest']],['fix',['-o']]]){
  for(const flag of flags){const r=call(d,mode,'d.iron',flag,'');A.equal(r.status,2,mode+flag);A.match(r.stderr,/Expected a nonempty value/);}
 }
 A.equal(call(d,'run','d.iron').stdout.trim(),'1');
 F.writeFileSync(P.join(d,'data.json'),'{"x":5}');
 A.equal(call(d,'run','d.iron','--input','data.json').stdout.trim(),'5');
 A.equal(call(d,'run','d.iron','--input','missing.json').status,2);
 A.equal(call(d,'run','d.iron','--input','data.json','--input','data.json').status,2);
});
test('R7 fmt/lint reject unexpected extra positional arguments and unknown flags',t=>{
 const d=temp(t);F.writeFileSync(P.join(d,'d.iron'),'emit 2+3  \n');
 for(const cmd of ['fmt','lint']){
  A.equal(call(d,cmd,'d.iron').status,0);
  for(const tail of [['other.iron'],['--bogus'],['other.iron','--bogus']]) {
   const r=call(d,cmd,'d.iron',...tail);A.equal(r.status,2);A.equal(r.stdout,'');
  }
 }
});
test('R10 seeded simulated clock trace is deterministic and valid replay matches',t=>{
 const d=temp(t);F.writeFileSync(P.join(d,'c.iron'),'use Clock.now as now\nemit now()\n');
 for(const name of ['a.irontrace','b.irontrace']){const r=call(d,'run','c.iron','--simulate','--trace',name);A.equal(r.status,0,r.stderr);}
 const a=F.readFileSync(P.join(d,'a.irontrace'));A.deepEqual(a,F.readFileSync(P.join(d,'b.irontrace')));
 const result=call(d,'run','c.iron','--replay','a.irontrace','--json');A.equal(result.status,0,result.stderr);
 const parsed=JSON.parse(result.stdout);A.equal(parsed.replayed,true);A.deepEqual(parsed.output,JSON.parse(a).result.output);
});
