'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),fixtures='examples/interop/foundry';
const available=(command,args=[])=>cp.spawnSync(command,args,{encoding:'utf8',timeout:15000}).status===0;
const python=process.env.IRON_PYTHON||'python3';
const libclang=process.platform==='linux'&&available(python,['-I','-c',"import ctypes as c; from ctypes.util import find_library; c.CDLL(find_library('clang-19') or find_library('clang') or 'libclang-19.so.19')"]);
const gcc=available('gcc',['--version']),gpp=available('g++',['--version']);
const packages=available(python,['-I','-c','import scipy.special, sympy, pandas']);
function temp(fn){const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-interop-foundry-'));try{return fn(d);}finally{fs.rmSync(d,{recursive:true,force:true});}}
function cli(args,input,status=0){
  const r=cp.spawnSync(process.execPath,['iron.js',...args,'--json'],{cwd:root,input,encoding:'utf8',timeout:45000});
  assert.equal(r.status,status,r.error?.message+'\n'+r.stdout+'\n'+r.stderr);
  return JSON.parse(r.stdout);
}
function reject(args,input,pattern){
  const r=cp.spawnSync(process.execPath,['iron.js',...args,'--json'],{cwd:root,input,encoding:'utf8',timeout:45000});
  assert.notEqual(r.status,0,r.stdout);
  assert.match(r.stdout+r.stderr,pattern);
  return r;
}
function compile(command,args){const r=cp.spawnSync(command,args,{cwd:root,encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stderr);}
const openSslHeader='/usr/include/openssl/crypto.h';
const openSslLib=['/lib/x86_64-linux-gnu/libcrypto.so.3','/lib/aarch64-linux-gnu/libcrypto.so.3','/usr/lib64/libcrypto.so.3'].find(p=>fs.existsSync(p));
test('C scalar, bool, mixed string and natural padding record run against an actually compiled shared library',{skip:!(libclang&&gcc)},()=>temp(d=>{
  const wrap=path.join(d,'wrap.iron'),so=path.join(d,'fixture.so');
  const opts=['--include',fixtures+'/include','--define','FOUNDRY_OFFSET=7'];
  const report=cli(['import-c',fixtures+'/scalars.h',...opts,'--borrow','borrowed_compare','-o',wrap]);
  assert.equal(report.translated,4);assert.equal(report.skipped,4);
  compile('gcc',['-shared','-fPIC','-I'+fixtures+'/include','-DFOUNDRY_OFFSET=7',fixtures+'/scalars.c','-o',so]);
  const abi=JSON.parse(fs.readFileSync(wrap+'.json','utf8'));
  assert.equal(abi.format,'iron-abi/2');
  assert.deepEqual(abi.accepted.find(x=>x.name==='wide_add').args,['i64','u16','bool']);
  assert.deepEqual(abi.accepted.find(x=>x.name==='summarize').args[0].fields.map(f=>f.kind),['i8','u16','i64']);
  assert.equal(abi.accepted.find(x=>x.name==='borrowed_compare').shape,'mixed');
  const args=['run','-','--native',wrap,'--library',so,'--permit','wide_add,summarize,borrowed_compare'];
  const source='emit c_wide_add(4000000000,65535,1)\nemit c_summarize([-2,65535,4000000000])\nemit c_borrowed_compare("ABC","ABZ",2)';
  const trace=path.join(d,'run.irontrace');
  assert.deepEqual(cli([...args,'--trace',trace],source).output,[4000065542,4000065533,0]);
  reject(args,'emit c_wide_add(1,65536,1)',/REFINEMENT/);
  reject(args,'emit c_wide_add(1,2,2)',/REFINEMENT/);
  reject(args,'emit c_summarize([-129,0,4])',/Outside ABI range/);
  reject(args,'emit c_borrowed_compare("A\\u0000B","A",1)',/Embedded NUL/);
  reject(args,'use Native.mixed as unsafe_mixed\nemit unsafe_mixed("borrowed_compare",["A","B","1.0"])',/Invalid ABI decimal argument/);
  reject(args,'emit c_outside_safe()',/Native symbol was not granted/);
  reject(['run','-','--native',wrap,'--library',so,'--permit','outside_safe'],'emit c_outside_safe()',/Outside IRON safe integer range/);
  const bad=structuredClone(abi);bad.accepted[0].args[0]='u64';
  fs.writeFileSync(wrap+'.json',JSON.stringify(bad));
  reject(args,source,/Native ABI declaration digest mismatch/);
  fs.unlinkSync(so);
  assert.deepEqual(cli(['replay',trace]).output,[4000065542,4000065533,0]);
}));
test('C selection, explicit borrow and compiler flag restrictions fail closed',{skip:!libclang},()=>temp(d=>{
  const p=path.join(d,'no.iron'),base=['import-c',fixtures+'/scalars.h','--include',fixtures+'/include','--define','FOUNDRY_OFFSET=7'];
  reject([...base,'--only','borrowed_compare','-o',p],undefined,/requires --borrow/);
  reject([...base,'--only','mutate','-o',p],undefined,/unsupported argument type/);
  reject([...base,'--only','retained','-o',p],undefined,/unsupported return type/);
  reject([...base,'--only','fraction','-o',p],undefined,/unsupported return type/);
  reject([...base,'--only','variadic','-o',p],undefined,/variadic/);
  reject([...base,'--only','not_real','-o',p],undefined,/not declared/);
  reject(['import-c',fixtures+'/scalars.h','--define','FOUNDRY_OFFSET=1;bad','-o',p],undefined,/Invalid include\/define/);
  assert.equal(fs.existsSync(p),false);
  assert.equal(fs.existsSync(p+'.json'),false);
  const r=cli([...base,'--only','wide_add','-o',p]);
  assert.equal(r.translated,1);
  assert.equal(r.skipped,7);
  reject([...base,'--only','wide_add','-o',p],undefined,/unused output filename/);
}));
test('C++ noexcept namespaced function wider than 32 bits runs; ambiguous overloads withheld',{skip:!(libclang&&gpp)},()=>temp(d=>{
  const wrap=path.join(d,'cpp.iron'),so=path.join(d,'fixture.so');
  const result=cli(['import-c',fixtures+'/overload.hpp','--cpp','-o',wrap]);
  assert.equal(result.translated,1);assert.equal(result.skipped,3);
  const abi=JSON.parse(fs.readFileSync(wrap+'.json','utf8'));
  assert.ok(abi.skip.filter(d=>d.name==='ambiguous').every(x=>x.reason==='ambiguous overload'));
  assert.ok(abi.skip.find(d=>d.name==='may_throw').reason.includes('noexcept'));
  compile('g++',['-std=c++17','-shared','-fPIC',fixtures+'/overload.cpp','-o',so]);
  const args=['run','-','--native',wrap,'--library',so,'--permit','wide'];
  assert.deepEqual(cli(args,'emit c_wide(7000000000,-123)').output,[6999999877]);
  reject(args,'emit c_wide(7000000000,-32769)',/REFINEMENT/);
}));
test('installed OpenSSL header and libcrypto actual version/case compare agree with independent ctypes',{skip:!(libclang&&fs.existsSync(openSslHeader)&&openSslLib)},()=>temp(d=>{
  const wrap=path.join(d,'openssl.iron'),names='OpenSSL_version_num,OPENSSL_version_major,OPENSSL_strncasecmp';
  const t=cli(['import-c',openSslHeader,'--only',names,'--borrow','OPENSSL_strncasecmp','-o',wrap]);
  assert.equal(t.translated,3);
  const run=['run',fixtures+'/openssl.iron','--native',wrap,'--library',openSslLib,'--permit',names];
  const actual=cli(run).output;
  const p=cp.spawnSync(python,['-I','-c','import ctypes as c,json,sys\nl=c.CDLL(sys.argv[1]);l.OpenSSL_version_num.restype=c.c_ulong;l.OPENSSL_version_major.restype=c.c_uint;l.OPENSSL_strncasecmp.argtypes=[c.c_char_p,c.c_char_p,c.c_size_t];l.OPENSSL_strncasecmp.restype=c.c_int\nprint(json.dumps([l.OpenSSL_version_num(),l.OPENSSL_version_major(),l.OPENSSL_strncasecmp(b"IRON",b"iron",4)]))',openSslLib],{encoding:'utf8',timeout:20000});
  assert.equal(p.status,0,p.stderr);
  assert.deepEqual(actual,JSON.parse(p.stdout));
  assert.equal(actual[2],0);
}));
const intro='use Python.module as m\nuse Python.call as c\nuse Python.integer as i\nuse Python.values as values\n';
test('actual SciPy, SymPy and pandas integer-oriented profile calls and recorded replay',{skip:!packages},()=>temp(d=>{
  const trace=path.join(d,'py.irontrace');
  const result=cli(['run',fixtures+'/python.iron','--python','scipy.special,sympy,pandas,math:gcd','--trace',trace]);
  assert.deepEqual(result.output,[[2598960,42,1,18,6,1,3,7,7]]);
  assert.deepEqual(cli(['replay',trace]).output,result.output);
  reject(['run','-','--python','scipy.special'],intro+'emit i(c(m("scipy.special"),"comb",[65,1]))',/Combinatorics argument domain/);
}));
test('explicit generic function grant admits only named callable, supports exact integer and sequence and rejects unsupported results',()=>{
  const args=['run','-','--python','math:gcd,calendar:monthrange'];
  assert.deepEqual(cli(args,intro+'emit i(c(m("math"),"gcd",[84,126]))\nemit values(c(m("calendar"),"monthrange",[2026,12]))').output,[42,[1,31]]);
  reject(args,intro+'emit i(c(m("math"),"isqrt",[25]))',/Unsupported Python operation/);
  reject(args,intro+'emit i(c(m("os"),"getpid",[]))',/module not granted/);
  reject(['run','-','--python','math:sin'],intro+'emit i(c(m("math"),"sin",[1]))',/cannot be interpreted as an integer/);
  reject(['run','-','--python','math:factorial'],intro+'emit i(c(m("math"),"factorial",[30]))',/Outside IRON safe integer range/);
  reject(['run','-','--python','math:__dict__'],intro+'emit i(c(m("math"),"gcd",[1,1]))',/invalid function grant/);
});
test('explicit generic grant reaches a real, previously unsupported PyPI callable without adding a profile method',{skip:!packages},()=>{
  const args=['run','-','--python','sympy:totient'];
  assert.deepEqual(cli(args,intro+'emit i(c(m("sympy"),"totient",[36]))').output,[12]);
  reject(args,intro+'emit i(c(m("sympy"),"factorial",[3]))',/Unsupported Python operation/);
});
test('explicit JSON invocation handles real Pillow text, SciPy kwargs and nested JSON values',{skip:!(packages&&available(python,['-I','-c','import PIL.ImageColor']))},()=>temp(d=>{
  const tape=path.join(d,'json.irontrace');
  const args=['run',fixtures+'/python-json.iron','--python','PIL.ImageColor:getrgb,scipy.special:comb,json:loads','--trace',tape];
  const result=cli(args);
  assert.deepEqual(result.output,[[18,52,86],2598960,'{"a":[1,true,null,2.5]}']);
  assert.deepEqual(cli(['replay',tape]).output,result.output);
}));
test('JSON invocation refuses duplicate keys, nonfinite/unsafe integers, excessive nesting, private kwargs and ungranted functions',()=>{
  const jsintro='use Python.module as m\nuse Python.invoke as calljson\nuse Python.json as asjson\n';
  const source=(module,fn,wire)=>jsintro+'emit asjson(calljson(m('+JSON.stringify(module)+'),'+JSON.stringify(fn)+','+JSON.stringify(wire)+'))';
  const args=['run','-','--python','json:dumps'];
  assert.deepEqual(cli(args,source('json','dumps',JSON.stringify({args:[{ok:true}],kwargs:{sort_keys:true}}))).output,['"{\\"ok\\": true}"']);
  reject(args,source('json','dumps','{"args":[{"a":1,"a":2}],"kwargs":{}}'),/Duplicate JSON key/);
  reject(args,source('json','dumps','{"args":[NaN],"kwargs":{}}'),/Non-finite JSON number/);
  reject(args,source('json','dumps','{"args":[1e999],"kwargs":{}}'),/Non-finite JSON number/);
  reject(args,source('json','dumps','{"args":[9007199254740992],"kwargs":{}}'),/Outside IRON safe integer range/);
  reject(args,source('json','dumps','{"args":['+'['.repeat(17)+'1'+']'.repeat(17)+'],"kwargs":{}}'),/JSON depth or item budget/);
  reject(args,source('json','dumps','{"args":[1],"kwargs":{"__x":2}}'),/public keyword names/);
  reject(args,source('json','loads','{"args":["42"],"kwargs":{}}'),/not explicitly granted/);
  reject(['run','-','--python','math'],source('math','gcd','{"args":[1,2],"kwargs":{}}'),/not explicitly granted/);
  reject(['run','-','--python','datetime:date'],source('datetime','date','{"args":[2026,12,1],"kwargs":{}}'),/Unsupported Python JSON result type/);
});
