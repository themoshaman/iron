'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),{pathToFileURL}=require('node:url');
const Iron=require('../src/iron'),tool=require('../src/tooling'),Lsp=require('../src/lsp');
const root=path.resolve(__dirname,'..');
// Original normalization semantics: trim each line, retain nonempty lines
// and exactly the first interior empty line immediately after a nonempty line.
function reference(src) {
 const clean=src.replace(/\r\n/g,'\n').split('\n').map(x=>x.trimEnd());
 return clean.filter((x,i)=>x.length>0||(i>0&&i+1<clean.length&&clean[i-1].length>0)).join('\n').trimEnd()+'\n';
}
test('R08 formatter handles 4095/4096/4097 lines and retains original normalization across chunk boundaries',()=>{
 for(const n of [4095,4096,4097]){
  const source='#\n'.repeat(n-1)+'emit 1';
  assert.equal(Iron.execute(source,{mode:'check'}).status,'checked');
  const out=tool.format(source);assert.equal(out,source+'\n');assert.equal(tool.format(out),out);
 }
 const blocks=['# trailing  \r\n'.repeat(511),'\r\n\r\n# boundary  \r\n', '# more\n'.repeat(508),'\n\n','emit "  preserved  "  \r\n','\r\n'];
 const source=blocks.join('').repeat(4)+'emit 1';
 const formatted=tool.format(source);
 assert.equal(formatted,reference(source));assert.equal(tool.format(formatted),formatted);
 assert.deepEqual(Iron.execute(formatted).output,Iron.execute(source).output);
});
test('R08 CLI formatter handles exact C reproduction while checker accepts',t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-temper-fmt-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 const file=path.join(d,'sample.iron'),source='#\n'.repeat(4096)+'emit 1';fs.writeFileSync(file,source);
 const check=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'check',file,'--json'],{encoding:'utf8',timeout:30000});
 assert.equal(check.status,0,check.stderr);assert.equal(JSON.parse(check.stdout).status,'checked');
 const fmt=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'fmt',file],{encoding:'utf8',timeout:30000});
 assert.equal(fmt.status,0,fmt.stderr);assert.equal(fmt.stdout,source+'\n');
});
test('R08 LSP saved package graph matches CLI, unsaved analysis is explicitly deferred, lock mismatch fails without writes',t=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-temper-lsp-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
 fs.cpSync(path.join(root,'examples/project'),d,{recursive:true});
 const file=path.join(d,'main.iron'),uri=pathToFileURL(file).href,text=fs.readFileSync(file,'utf8'),lock=path.join(d,'iron.lock'),pinned=fs.readFileSync(lock);
 const check=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'check',file,'--json'],{encoding:'utf8',timeout:30000});
 assert.equal(check.status,0,check.stderr);assert.equal(JSON.parse(check.stdout).status,'checked');
 const messages=[],receive=Lsp.service(m=>messages.push(m));
 const open=(version,src)=>receive({method:'textDocument/didOpen',params:{textDocument:{uri,version,text:src}}});
 const change=(version,src)=>receive({method:'textDocument/didChange',params:{textDocument:{uri,version},contentChanges:[{text:src}]}});
 const diagnostics=()=>messages.at(-1).params.diagnostics;
 open(1,text);assert.deepEqual(diagnostics(),[]);
 receive({id:1,method:'textDocument/inlayHint',params:{textDocument:{uri},range:{start:{line:0,character:0},end:{line:1000,character:0}}}});
 const hints=messages.at(-1).result;assert.ok(hints.every(h=>h.position.line<text.split('\n').length));
 change(2,text+'\n# unsaved');assert.equal(diagnostics()[0].code,'PACKAGE_UNSAVED');assert.equal(diagnostics()[0].severity,2);
 change(3,text+'\nfn bad()->Int{');assert.equal(diagnostics()[0].code,'PACKAGE_UNSAVED');assert.ok(diagnostics().some(d=>d.code==='SYNTAX'));
 change(4,text);assert.deepEqual(diagnostics(),[]);assert.deepEqual(fs.readFileSync(lock),pinned);
 const dependency=path.join(d,'vendor/review',JSON.parse(fs.readFileSync(path.join(d,'vendor/review/iron.json'))).entry);
 fs.appendFileSync(dependency,'\n# changed\n');
 change(5,text);assert.equal(diagnostics()[0].code,'PACKAGE_LOCK');assert.equal(diagnostics()[0].severity,1);assert.match(diagnostics()[0].message,/LOCK_MISMATCH/);assert.deepEqual(fs.readFileSync(lock),pinned);
});
