'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const P=require('../src/pkg'),I=require('../src/iron'),cli=path.resolve(__dirname,'../iron.js');
function project(t,source,dependency=false){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-round9-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const write=(f,x)=>fs.writeFileSync(path.join(dir,f),x);
 write('iron.json',JSON.stringify({name:'app',entry:'main.iron',allow:[],...(dependency?{dependencies:{dep:'dep'}}:{})}));
 write('main.iron',source);
 if(dependency){fs.mkdirSync(path.join(dir,'dep'));write('dep/iron.json',JSON.stringify({name:'dep',entry:'lib.iron',allow:[]}));}
 return {dir,write};
}
function error(fn){try{fn();}catch(e){return e.info;}assert.fail('Expected structured compiler error');}
const invoke=(cwd,...args)=>cp.spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',timeout:15000});
test('R9 direct and package diagnostics retain real code/location, with package-local filename',t=>{
 const src='# one\n# two\nfn f(x: Int) -> Int { x }\nemit f(true)\n',p=project(t,src);
 const control=error(()=>I.compile(src)),actual=error(()=>P.resolve(p.dir));
 assert.equal(control.code,'TYPE');assert.equal(control.line,4);assert.equal(control.column,8);
 assert.deepEqual(actual,{...control,file:'main.iron',package:'app'});
 for(const args of [['pkg','lock','.','--json'],['pkg','lock','.']]){
   const r=invoke(p.dir,...args);assert.equal(r.status,2);
   if(args.includes('--json'))assert.deepEqual(JSON.parse(r.stdout).error,actual);
   else assert.match(r.stderr,/TYPE at main\.iron:4:8/);
 }
 assert.equal(fs.existsSync(path.join(p.dir,'iron.lock')),false);
 const direct=invoke(p.dir,'check','main.iron','--full','--json');assert.equal(direct.status,2);
 const e=JSON.parse(direct.stdout).error;assert.equal(e.code,'TYPE');assert.equal(e.line,4);assert.equal(e.column,8);
});
test('R9 dependency type and lexical errors map to actual dependency source, not concatenated coordinates',t=>{
 const p=project(t,'# root\r\n# two\r\nemit z(1)\r\n',true);
 const dep='# dep\n# second\npub fn z(x:Int)->Int needs {} {true}\n';
 p.write('dep/lib.iron',dep);
 let e=error(()=>P.resolve(p.dir));assert.deepEqual(e,{...error(()=>I.compile(dep)),file:'dep/lib.iron',package:'dep'});
 assert.equal(e.line,3);assert.equal(e.column,32);
 let r=invoke(p.dir,'pkg','audit','--json');assert.equal(r.status,2);assert.deepEqual(JSON.parse(r.stdout).error,e);
 const bad='# dep\n# second\npub fn z(x:Int)->Int needs {} {x+}\n';p.write('dep/lib.iron',bad);
 e=error(()=>P.resolve(p.dir));assert.deepEqual(e,{...error(()=>I.compile(bad)),file:'dep/lib.iron',package:'dep'});
 assert.equal(e.code,'SYNTAX');
});
test('R9 package-local effect-contract fix offsets are rebased from combined source',t=>{
 const p=project(t,'# root\n# two\nemit z(1)\n',true);
 const dep='# dep\nuse Clock.now\npub fn z(x:Int)->Int {x+now()}\n';p.write('dep/lib.iron',dep);
 const e=error(()=>P.resolve(p.dir)),control=error(()=>I.compile(dep));
 assert.equal(e.code,'EFFECT');assert.deepEqual(e,{...control,file:'dep/lib.iron',package:'dep'});
 assert.ok(e.fix.start>=0&&e.fix.end<=dep.length);
});
test('R9 CRLF source/manifest/lock conversion remains fail-closed until reviewed explicit update',t=>{
 const p=project(t,'emit 7\n');P.check(p.dir,'lock');
 const lock=path.join(p.dir,'iron.lock'),src=path.join(p.dir,'main.iron'),manifest=path.join(p.dir,'iron.json');
 const raw=fs.readFileSync(lock,'utf8');fs.writeFileSync(lock,raw.replaceAll('\n','\r\n'));
 assert.throws(()=>P.check(p.dir),/LOCK_MISMATCH/);P.check(p.dir,'lock',true);assert.equal(fs.readFileSync(lock,'utf8'),raw);
 fs.writeFileSync(src,'emit 7\r\n');assert.throws(()=>P.check(p.dir),/LOCK_MISMATCH/);
 P.check(p.dir,'lock',true);assert.doesNotThrow(()=>P.check(p.dir));
 const updated=fs.readFileSync(lock,'utf8');assert.notEqual(updated,raw);
 fs.writeFileSync(manifest,fs.readFileSync(manifest,'utf8')+'\r\n');assert.throws(()=>P.check(p.dir),/LOCK_MISMATCH/);
 P.check(p.dir,'lock',true);assert.doesNotThrow(()=>P.check(p.dir));
});
