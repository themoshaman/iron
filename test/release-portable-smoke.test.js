'use strict';
const {test}=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),O=require('node:os'),S=require('node:child_process');
const root=P.resolve(__dirname,'..'),version=require('../package.json').version,dx=require('../src/dx-foundry');
function tmp(t){const d=F.mkdtempSync(P.join(O.tmpdir(),'iron-portable-'));t.after(()=>F.rmSync(d,{recursive:true,force:true}));return d;}
function cli(base,args,code=0,cwd=base){
 const r=S.spawnSync(process.execPath,[P.join(base,'iron.js'),...args],{cwd,encoding:'utf8',timeout:60000,windowsHide:true});
 A.ifError(r.error);A.equal(r.status,code,r.stderr+'\n'+r.stdout);return r.stdout;
}
const json=(base,args,code=0,cwd=base)=>JSON.parse(cli(base,args,code,cwd));
test('portable source install, hello, strict source diagnostics, locked projects and sample applications',t=>{
 const d=tmp(t),install=P.join(d,'Install Space Å'),integrity=dx.verifyRelease(root);
 A.equal(integrity.checked,integrity.files.size);
 A.equal(cli(root,['--version']).trim(),version);
 const r=json(root,['install',install,'--verify']);A.equal(r.status,'installed');A.equal(r.manifestIntegrity,integrity.checked);
 A.equal(dx.verifyRelease(install).checked,integrity.checked);
 A.equal(cli(install,['--version']).trim(),version);
 A.ok(F.existsSync(P.join(install,'bin','iron')));A.ok(F.existsSync(P.join(install,'bin','iron.cmd')));
 const hello=json(install,['run',P.join('examples','hello.iron'),'--json']);A.equal(hello.status,'ok');A.deepEqual(hello.output,['Hello, world!',[1,4,9,16,25]]);
 const bad=P.join(d,'bad.iron');F.writeFileSync(bad,'fn bad()->Int{true}');
 const diagnostic=json(install,['check',bad,'--tier1','--no-cache','--json'],2);A.equal(diagnostic.diagnostics[0].code,'TYPE');
 F.writeFileSync(bad,Buffer.from([0xc3,0x28]));A.equal(json(install,['check',bad,'--tier1','--no-cache','--json'],2).diagnostics[0].code,'SOURCE_ENCODING');
 const project=P.join(d,'New project');A.equal(json(install,['new',project,'--locked']).status,'created');
 A.equal(json(install,['pkg','verify',project]).denied,false);
 A.equal(json(install,['run','main.iron','--locked','--json'],0,project).status,'ok');
 F.appendFileSync(P.join(project,'main.iron'),'\n# reviewed change\n');
 const lock=json(install,['run','main.iron','--locked','--json'],2,project);A.match(lock.error.message,/LOCK_MISMATCH|lock/i);
 A.equal(json(install,['pkg','lock','--update'],0,project).denied,false);A.equal(json(install,['pkg','verify',project]).denied,false);
 for(const sample of ['project','stockroom'])A.equal(json(install,['pkg','verify',P.join('examples',sample)]).denied,false);
 const app=json(install,['run',P.join('examples','stockroom','main.iron'),'--locked','--policy','--simulate','--input',P.join('examples','stockroom','fixtures','valid.json'),'--json']);
 A.equal(app.status,'ok');A.deepEqual(app.output[8],[42,25,36,1,32,58]);
 const refusal=json(install,['run',P.join('examples','stockroom','main.iron'),'--locked','--policy','--simulate','--input',P.join('examples','stockroom','fixtures','invalid-transient.json'),'--json'],3);
 A.equal(refusal.status,'withheld');A.deepEqual(refusal.output,[]);
});
test('offline npm pack inventory includes every source manifest entry and no extras',t=>{
 const d=tmp(t),env={...process.env,npm_config_cache:P.join(d,'npm-cache'),npm_config_audit:'false',npm_config_fund:'false'};
 // npm.cmd needs the ordinary Windows command shell. All command arguments
 // here are fixed literals; paths are passed as cwd/environment, not shell text.
 const r=S.spawnSync(process.platform==='win32'?'npm.cmd':'npm',['pack','--offline','--ignore-scripts','--dry-run','--json'],{cwd:root,env,encoding:'utf8',timeout:60000,windowsHide:true,shell:process.platform==='win32'});
 A.ifError(r.error);A.equal(r.status,0,r.stderr);const meta=JSON.parse(r.stdout)[0];
 const manifest=dx.verifyRelease(root).files,expected=[...manifest,'SHA256SUMS'].sort(),actual=meta.files.map(f=>f.path).sort();
 A.deepEqual(actual,expected);for(const f of meta.files)A.equal(f.size,F.statSync(P.join(root,...f.path.split('/'))).size,f.path);
});
test('VSIX structural package has an OPC content type for every shipped part',t=>{
 const d=tmp(t),file=P.join(d,'iron.vsix'),again=P.join(d,'iron2.vsix');
 dx.vscode(file);dx.vscode(again);
 const b=F.readFileSync(file);A.deepEqual(F.readFileSync(again),b);const entries=new Map();let pos=0;
 while(pos+30<=b.length&&b.readUInt32LE(pos)===0x04034b50){
  A.equal(b.readUInt16LE(pos+8),0);const len=b.readUInt16LE(pos+26),extra=b.readUInt16LE(pos+28),size=b.readUInt32LE(pos+18),start=pos+30+len+extra;
  entries.set(b.subarray(pos+30,pos+30+len).toString('utf8'),b.subarray(start,start+size));pos=start+size;
 }
 const types=entries.get('[Content_Types].xml').toString('utf8'),
 defaults=new Set([...types.matchAll(/<Default Extension="([^"]+)"/g)].map(x=>x[1].toLowerCase())),
 override=new Set([...types.matchAll(/<Override PartName="([^"]+)"/g)].map(x=>x[1]));
 for(const name of entries.keys())if(name!=='[Content_Types].xml')A.ok(defaults.has(P.posix.extname(name).slice(1).toLowerCase())||override.has('/'+name),'Missing part type: '+name);
 for(const name of ['LICENSE','NOTICE','LICENSE_SCOPE.md','THIRD_PARTY_NOTICES.md'])A.deepEqual(entries.get('extension/'+name),F.readFileSync(P.join(root,name)));
 A.equal(JSON.parse(entries.get('extension/package.json')).version,version);
 A.ok(entries.has('extension/runtime/src/lsp.js'));
 const pinned='evidence/temper/bootstrap-fixed-point/stage2.wasm',packed=entries.get('extension/runtime/'+pinned);
 A.deepEqual(packed,F.readFileSync(P.join(root,...pinned.split('/'))));
 A.equal(require('node:crypto').createHash('sha256').update(packed).digest('hex'),require('../src/resolver-pass').PIN);
 A.deepEqual(WebAssembly.Module.imports(new WebAssembly.Module(packed)),[]);
 // Fresh process, runtime files extracted from the VSIX alone. No fallback
 // to the repository source or its evidence path is permitted.
 const extracted=P.join(d,'extracted-runtime');F.mkdirSync(extracted);
 for(const [name,bytes] of entries){
  if(!name.startsWith('extension/runtime/'))continue;
  const parts=name.slice('extension/runtime/'.length).split('/');A.ok(parts.every(part=>part&&part!=='.'&&part!=='..'));
  const file=P.join(extracted,...parts);F.mkdirSync(P.dirname(file),{recursive:true});F.writeFileSync(file,bytes);
 }
 const source=[
  'fn f(x:Int)->Int{let y=x+1 y*2} emit f(3)',
  'fn f(x:[Int])->[Int]{let y=edit x as w{set w[0]=3} let z=move y z+x} emit f([1])',
  'fn inc(x:Int)->Int{x+1} let points=[1,2] let next=move points emit [inc(x) for x in next]'
 ];
 const child=S.spawnSync(process.execPath,['-e','const I=require(process.argv[1]); const S=JSON.parse(process.argv[2]); console.log(JSON.stringify(S.map(s=>{const r=I.execute(s),c=I.compile(s);return {...r,resolverPass:c.resolverPass,ownershipPass:c.ownershipPass};})));',P.join(extracted,'src','iron.js'),JSON.stringify(source)],{cwd:extracted,encoding:'utf8',timeout:60000,windowsHide:true});
 A.ifError(child.error);A.equal(child.status,0,child.stderr);
 const results=JSON.parse(child.stdout);A.deepEqual(results.map(r=>r.status),['ok','ok','ok']);
 A.deepEqual(results.map(r=>r.output),[[8],[[3,1]],[[2,3]]]);
 A.equal(results[0].resolverPass.engine,'IRON-WASM');A.equal(results[0].resolverPass.compilerSha256,require('../src/resolver-pass').PIN);
 A.equal(results[1].ownershipPass.engine,'IRON-WASM');A.equal(results[1].ownershipPass.compilerSha256,require('../src/resolver-pass').PIN);
});
