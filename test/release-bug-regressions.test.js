'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process');
const P=require('../src/pkg'),I=require('../src/iron'),cli=path.resolve(__dirname,'../iron.js');
const run=(cwd,exe,args,options={})=>cp.spawnSync(exe,args,{cwd,encoding:'utf8',timeout:15000,...options});
const invoke=(cwd,...args)=>run(cwd,process.execPath,[cli,...args]);
const temp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron release QA '));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
const write=(d,f,x)=>fs.writeFileSync(path.join(d,f),x);
function project(t,source,dependency){
 const dir=temp(t);fs.mkdirSync(path.join(dir,'dep'));
 write(dir,'iron.json',JSON.stringify({name:'app',entry:'main.iron',allow:[],dependencies:{dep:'dep'}}));
 write(dir,'main.iron',source);
 write(dir,'dep/iron.json',JSON.stringify({name:'dep',entry:'lib.iron',allow:[]}));
 write(dir,'dep/lib.iron',dependency);
 const res=invoke(dir,'pkg','lock');assert.equal(res.status,0,res.stderr);return dir;
}
const dep='# dep\n# declaration\npub fn z(x:Int)->Int needs {} {\n  12 / x\n}\n';
test('portable POSIX launcher handles relative and absolute symlink chains on PATH without breaking argv',t=>{
 if(process.platform==='win32'){ // Windows uses its existing cmd launcher; do not report untested POSIX behavior as passed.
   t.skip('POSIX launcher is not used on Windows');return;
 }
 const d=temp(t),prefix=path.join(d,'install with spaces'),bin=path.join(d,'custom bin');
 assert.equal(invoke(d,'install',prefix).status,0);
 fs.mkdirSync(bin);fs.symlinkSync(path.join(prefix,'bin','iron'),path.join(d,'inner link'));
 fs.symlinkSync('../inner link',path.join(bin,'iron'));
 const env={...process.env,PATH:bin+path.delimiter+process.env.PATH};
 for(const cmd of [path.join(prefix,'bin','iron'),path.join(bin,'iron'),'iron']){
   const r=run(d,cmd,['eval','2 + 3'],{env});assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'5');
 }
 assert.equal(run(d,'iron',['--version'],{env}).stdout.trim(),I.version);
});
test('locked runtime reports dependency-local coordinates in text and JSON, keeps trace replay canonical',t=>{
 const source='# app\r\n# comments\r\nemit 1\r\nemit z(0)\r\n',d=project(t,source,dep);
 const direct=I.execute(dep+'\nemit z(0)');assert.equal(direct.error.code,'ZERO');
 const expected={...direct.error,file:'dep/lib.iron',package:'dep'};
 for(const flags of [[],['--locked']]){
   const r=invoke(d,'run','main.iron',...flags);assert.equal(r.status,2);assert.match(r.stderr,/ZERO at dep\/lib\.iron:4:6/);assert.equal(r.stdout.trim(),'');
 }
 let r=invoke(d,'run','main.iron','--json','--trace','fault.irontrace');assert.equal(r.status,2,r.stderr);let report=JSON.parse(r.stdout);
 assert.deepEqual(report.error,expected);assert.deepEqual(report.output,[]);
 const tape=JSON.parse(fs.readFileSync(path.join(d,'fault.irontrace')));assert.equal(tape.result.error.file,undefined);assert.ok(tape.result.error.line>expected.line);
 r=invoke(d,'run','main.iron','--json','--replay','fault.irontrace');assert.equal(r.status,2,r.stderr);report=JSON.parse(r.stdout);assert.equal(report.replayed,true);assert.deepEqual(report.error,expected);
 r=invoke(d,'replay','fault.irontrace','--json');assert.equal(r.status,2,r.stderr);report=JSON.parse(r.stdout);assert.equal(report.replayed,true);assert.deepEqual(report.error,tape.result.error);
});
test('locked verification and test runtime failures preserve package-relative location across report forms',t=>{
 const d=project(t,'# app\nverify "safe" { z(0) == 6 }\nemit 1\n',dep);
 for(const args of [['verify','main.iron','--json'],['verify','main.iron','--tier2'],['test','main.iron']]){
   const r=invoke(d,...args);assert.equal(r.status,2,r.stderr);const result=JSON.parse(r.stdout);const e=result.error||result.tests.report.error;
   assert.equal(e.code,'ZERO');assert.equal(e.file,'dep/lib.iron');assert.equal(e.package,'dep');assert.equal(e.line,4);assert.equal(e.column,6);
 }
 const text=invoke(d,'verify','main.iron');assert.match(text.stderr,/ZERO at dep\/lib\.iron:4:6/);
});
test('locked root runtime diagnostics remain at root while standalone source diagnostics are unchanged',t=>{
 const d=project(t,'# app\nemit 1 / 0\n',dep);let r=invoke(d,'run','main.iron','--json');assert.equal(r.status,2);const e=JSON.parse(r.stdout).error;
 assert.equal(e.file,'main.iron');assert.equal(e.package,'app');assert.equal(e.line,2);assert.equal(e.column,8);
 const standalone=temp(t);write(standalone,'main.iron','# app\nemit 1 / 0\n');r=invoke(standalone,'run','main.iron','--json');assert.equal(r.status,2);const original=JSON.parse(r.stdout).error;
 assert.deepEqual(e,{...original,file:'main.iron',package:'app'});
 write(d,'bad.json','not JSON');r=invoke(d,'run','main.iron','--json','--input','bad.json');assert.equal(r.status,2);const cliError=JSON.parse(r.stdout).error;assert.equal(cliError.code,'CLI');assert.equal(cliError.file,undefined);

});

test('verified portable release includes signed repository metadata but excludes VCS and generation caches',t=>{
 const d=temp(t),root=path.join(d,'source');fs.mkdirSync(root);
 const required=['iron.js','src/iron.js','package.json','tools/install.js','.gitignore','.github/workflows/source.yml'];
 const extras=['.git/config','src/__pycache__/local.pyc','.github/.git/hidden'];
 for(const file of [...required,...extras]){const p=path.join(root,file);fs.mkdirSync(path.dirname(p),{recursive:true});write(root,file,'fixture '+file+'\n');}
 const dx=require('../src/dx-foundry'),sha=require('node:crypto');
 const manifest=names=>names.map(file=>sha.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')+'  '+file+'\n').join('');
 const dest=path.join(d,'destination');
 write(root,'SHA256SUMS',manifest(required.slice(0,4)));assert.throws(()=>dx.install(dest,{root,verify:true}),/Unsigned manifest entry/);assert.equal(fs.existsSync(dest),false);
 write(root,'SHA256SUMS',manifest(required));dx.install(dest,{root,verify:true});
 for(const file of required)assert.deepEqual(fs.readFileSync(path.join(dest,file)),fs.readFileSync(path.join(root,file)));
 for(const file of extras)assert.equal(fs.existsSync(path.join(dest,file)),false);
 assert.equal(dx.verifyRelease(dest).checked,required.length);
});
