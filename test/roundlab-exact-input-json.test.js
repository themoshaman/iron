'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),C=require('node:child_process');
const {parseInputJson}=require('../src/input-json');
const cli=P.resolve(__dirname,'../iron.js');
const json=token=>'{"x":'+token+'}';
const exact=[
 ['9007199254740991',9007199254740991],['-9007199254740991',-9007199254740991],
 ['1',1],['5.0',5],['5.00000000000000000000000000',5],['5e0',5],['50e-1',5],['0.05e2',5],['-0.05e2',-5],
 ['9007199254740991000000e-6',9007199254740991],['9.007199254740991e15',9007199254740991],
 ['0e99999999999',0],['0.0e-99999999999',0],['1e+0000000000000000000000000001',10],
 ['0.'+'0'.repeat(1000)+'1e1001',1],
];
const inexact=['9007199254740991.4','-9007199254740991.4','4.9999999999999999','1.0000000000000000001','1.5','9007199254740992','-9007199254740992','9007199254740991.00000000000000000001','1e-10000','-1e-10000','1e9999999999','5e-1','5000000000000000000000000001e-27','9.007199254740992e15'];
exact.push(['90071992547409910e-1',9007199254740991]);
test('ordinary JSON input accepts only mathematically exact signed-safe-integer tokens',()=>{
 for(const [t,v] of exact) A.equal(parseInputJson(json(t)).x,v,t);
 for(const t of inexact) A.throws(()=>parseInputJson(json(t)),/exact safe integer/,t);
 A.equal(Object.is(parseInputJson(json('-0.000e10000000')).x,-0),true);
});
test('seeded decimal/exponent tokens agree with a direct rational BigInt oracle',()=>{
 let state=0x6ad05701;
 const rand=n=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)%n};
 const digits=n=>Array.from({length:n},()=>String(rand(10))).join('');
 const max=9007199254740991n;
 let yes=0,no=0;
 for(let i=0;i<2000;i++){
   const negative=rand(2)!==0,whole=rand(3)?String(rand(9)+1)+digits(rand(20)):'0',frac=digits(rand(20)),e=rand(51)-25;
   const token=(negative?'-':'')+whole+(frac?'.'+frac:'')+'e'+e;
   let numerator=BigInt(whole+frac),denominator=1n;
   const shift=e-frac.length;if(shift>=0)numerator*=10n**BigInt(shift);else denominator=10n**BigInt(-shift);
   if(numerator%denominator===0n&&numerator/denominator<=max){
     const expected=Number(numerator/denominator)*(negative?-1:1);
     A.equal(parseInputJson(json(token)).x,expected,token);yes++;
   }else{A.throws(()=>parseInputJson(json(token)),/exact safe integer/,token);no++}
 }
 A.ok(yes>100&&no>100);
});
test('native JSON syntax, nested lists, booleans and quoted numeric-looking strings preserved',()=>{
 const raw='{"nested":[[1,5.0,-20e-1],[],[true,false,null]],"name":"\\\" 4.9999999999999999 1e999999", "9007199254740991.4":"key","x":2,"z":3}';
 A.deepEqual(parseInputJson(raw),JSON.parse(raw));
 A.throws(()=>parseInputJson('{"x":[[1,2],[4.9999999999999999]]}'),/exact safe integer/);
 for(const raw of ['{"x":01}','{"x":1.}','{"x":.5}','{"x":1e}','{"x":NaN}','{"x":1,}','{"x":"bad\\q"}','[1,2']) A.throws(()=>parseInputJson(raw),SyntaxError,raw);
});
test('duplicate decoded input keys refused independently in every nested object',()=>{
 const good=['{"x":1,"y":{"x":2}}','{"x":[{"a":1},{"a":2}]}','{"a":"x: 2","b":"a"}','{"__proto__":1,"constructor":2}','{"a":1,"A":2}'];
 for(const raw of good) A.deepEqual(parseInputJson(raw),JSON.parse(raw),raw);
 for(const raw of ['{"x":1,"x":2}','{"a":{"x":1,"x":2}}','{"a":[{"b":1,"b":2}]}','{"a":1,"\\u0061":2}', '{"a\\u0062":1,"ab":2}','{"\\uD83D\\uDE00":1,"😀":2}']) A.throws(()=>parseInputJson(raw),/Duplicate input JSON object key/,raw);
});
test('actual ordinary CLI run rejects prior rounded/underflow inputs, accepts exact decimal integers and nested lists',t=>{
 const dir=F.mkdtempSync(P.join(O.tmpdir(),'iron-roundlab-json-'));t.after(()=>F.rmSync(dir,{recursive:true,force:true}));
 const src=P.join(dir,'app.iron'),input=P.join(dir,'input.json');F.writeFileSync(src,'input x: Int\nemit x\n');
 const run=raw=>{F.writeFileSync(input,raw);const r=C.spawnSync(process.execPath,[cli,'run',src,'--input',input,'--json'],{encoding:'utf8',timeout:15000});return {exit:r.status,report:JSON.parse(r.stdout)}};
 for(const token of ['9007199254740991.4','4.9999999999999999','1e-10000','-9007199254740991.4','1.5']){
   const r=run(json(token));A.equal(r.exit,2,token);A.equal(r.report.status,'error',token);A.match(r.report.error.message,/exact safe integer/,token);
 }
 for(const [token,v] of exact.slice(0,9)){const r=run(json(token));A.equal(r.exit,0,token);A.deepEqual(r.report.output,[v],token);}
 F.writeFileSync(src,'input x: [Int]\nemit x\n');const valid=run('{"x":[5.0,-2,0.000e-10000]}');A.equal(valid.exit,0);A.deepEqual(valid.report.output,[[5,-2,0]]);
 const bad=run('{"x":[1,4.9999999999999999]}');A.equal(bad.exit,2);A.match(bad.report.error.message,/exact safe integer/);
 const duplicate=run('{"x":[1],"\\u0078":[2]}');A.equal(duplicate.exit,2);A.match(duplicate.report.error.message,/Duplicate input JSON object key/);
});
test('script ordinary input file uses the same lexical exactness and duplicate-key policy',t=>{
 const dir=F.mkdtempSync(P.join(O.tmpdir(),'iron-roundlab-script-json-'));t.after(()=>F.rmSync(dir,{recursive:true,force:true}));
 const src=P.join(dir,'app.iron'),input=P.join(dir,'input.json');F.writeFileSync(src,'input x: Int\nemit x\n');
 const run=raw=>{F.writeFileSync(input,raw);const r=C.spawnSync(process.execPath,[cli,'script',src,'--input',input,'--json'],{encoding:'utf8',timeout:15000});return {exit:r.status,report:JSON.parse(r.stdout)}};
 for(const raw of ['{"x":4.9999999999999999}','{"x":9007199254740991.4}','{"x":1e-10000}','{"x":1,"\\u0078":2}']){
  const r=run(raw);A.equal(r.exit,2,raw);A.equal(r.report.status,'error');A.match(r.report.error.message,/exact safe integer|Duplicate input JSON object key/);
 }
 for(const [token,want] of [['5.0',5],['-9007199254740991',-9007199254740991],['50e-1',5]]){const r=run(json(token));A.equal(r.exit,0,token);A.deepEqual(r.report.output,[want]);}
 F.writeFileSync(src,'input x: [[Int]]\nemit x\n');const r=run('{"x":[[5.0],[-2,0e10000]]}');A.equal(r.exit,0);A.deepEqual(r.report.output,[[[5],[-2,0]]]);
});
test('script rejects empty input path but accepts empty user argument after separator',t=>{
 const dir=F.mkdtempSync(P.join(O.tmpdir(),'iron-roundlab-script-empty-'));t.after(()=>F.rmSync(dir,{recursive:true,force:true}));
 const src=P.join(dir,'app.iron');F.writeFileSync(src,'emit 1\n');
 const run=args=>{const r=C.spawnSync(process.execPath,[cli,'script',src,'--json',...args],{encoding:'utf8',timeout:15000});return {exit:r.status,report:JSON.parse(r.stdout)}};
 const empty=run(['--input','']);A.equal(empty.exit,2);A.match(empty.report.error.message,/input path must not be empty/);
 const absent=run([]);A.equal(absent.exit,0);A.deepEqual(absent.report.output,[1]);
 F.writeFileSync(src,'input args: [Text]\nemit args\n');const tail=run(['--','']);A.equal(tail.exit,0);A.deepEqual(tail.report.output,[['']]);
});
