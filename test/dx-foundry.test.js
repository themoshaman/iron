'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const dx=require('../src/dx-foundry'),root=path.resolve(__dirname,'..');
const tmp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron dx '));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
const cli=(cwd,...args)=>cp.spawnSync(process.execPath,[path.join(root,'iron.js'),...args],{encoding:'utf8',cwd,timeout:15000});
const hello='Hello, IRON and world!';
test('new then run and check without ceremony; existing directory is never modified',t=>{
  const d=tmp(t),p=path.join(d,'hello team');
  const created=cli(d,'new',p);assert.equal(created.status,0,created.stderr);assert.equal(JSON.parse(created.stdout).locked,false);
  const first=cli(p,'run');assert.equal(first.status,0,first.stderr);assert.equal(first.stdout.trim(),hello);
  assert.equal(cli(p,'check').status,0);
  const file=path.join(p,'main.iron'),text=fs.readFileSync(file,'utf8');
  assert.notEqual(cli(d,'new',p).status,0);
  assert.equal(fs.readFileSync(file,'utf8'),text);
  fs.appendFileSync(file,'emit 2 + 3\n');
  assert.match(cli(p,'run').stdout,/5\s*$/);
});
test('locked template retains package tamper detection; reviewed lock updates work',t=>{
  const d=tmp(t),p=path.join(d,'Project 2');
  assert.equal(cli(d,'new',p,'--locked').status,0);
  assert.equal(cli(p,'run').stdout.trim(),hello);
  const file=path.join(p,'main.iron');fs.appendFileSync(file,'emit 99\n');
  const bad=cli(p,'run');assert.notEqual(bad.status,0);assert.match(bad.stderr,/LOCK_MISMATCH/);
  assert.equal(cli(p,'pkg','lock','--update').status,0);
  assert.match(cli(p,'run').stdout,/99\s*$/);
});
test('portable install is networkless, relocatable and refuses overwrite',t=>{
  const d=tmp(t),prefix=path.join(d,'portable app');
  const a=cli(d,'install',prefix);assert.equal(a.status,0,a.stderr);assert.equal(JSON.parse(a.stdout).network,false);
  const relocated=path.join(d,'moved app');fs.renameSync(prefix,relocated);
  let launch;
  if(process.platform==='win32')launch=(cwd,args)=>cp.spawnSync(path.join(relocated,'bin','iron.cmd'),args,{cwd,encoding:'utf8',shell:true});
  else launch=(cwd,args)=>cp.spawnSync(path.join(relocated,'bin','iron'),args,{cwd,encoding:'utf8'});
  const version=launch(d,['--version']);assert.equal(version.status,0,version.stderr);assert.equal(version.stdout.trim(),require('../src/iron').version);
  const p=path.join(d,'demo project');assert.equal(launch(d,['new',p]).status,0);
  const run=launch(p,['run']);assert.equal(run.status,0,run.stderr);assert.equal(run.stdout.trim(),hello);
  assert.notEqual(cli(d,'install',relocated).status,0);
  assert.equal(launch(p,['run']).stdout.trim(),hello);
  assert.throws(()=>dx.install(path.join(root,'forbidden nested dir')),/outside the source tree/);
});
test('release hash verification rejects changed files, duplicate rows, traversal and symlinks',t=>{
  const d=tmp(t),required=['iron.js','src/iron.js','package.json','tools/install.js'];
  for(const n of required){const p=path.join(d,n);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,'fixture '+n);}
  const row=n=>crypto.createHash('sha256').update(fs.readFileSync(path.join(d,n))).digest('hex')+'  '+n+'\n';
  const manifest=path.join(d,'SHA256SUMS'),good=required.map(row).join('');
  fs.writeFileSync(manifest,good);assert.equal(dx.verifyRelease(d).checked,4);
  fs.appendFileSync(path.join(d,required[0]),'drift');assert.throws(()=>dx.verifyRelease(d),/hash mismatch/);
  fs.writeFileSync(path.join(d,required[0]),'fixture '+required[0]);
  fs.writeFileSync(manifest,good+row(required[0]));assert.throws(()=>dx.verifyRelease(d),/duplicate/);
  fs.writeFileSync(manifest,good+'a'.repeat(64)+'  ../outside\n');assert.throws(()=>dx.verifyRelease(d),/Unsafe/);
  if(process.platform!=='win32'){
    fs.symlinkSync(path.join(d,'iron.js'),path.join(d,'fake.js'));
    fs.writeFileSync(manifest,good+row('fake.js'));assert.throws(()=>dx.verifyRelease(d),/Symlinks/);
  }
});
function frame(x){const b=JSON.stringify(x);return 'Content-Length: '+Buffer.byteLength(b)+'\r\n\r\n'+b;}
function messages(s){
  let b=Buffer.from(s),out=[];
  while(b.length){const end=b.indexOf('\r\n\r\n');assert.ok(end>=0);const n=Number(b.toString('utf8',0,end).match(/Content-Length: (\d+)/)[1]);assert.ok(n>0);out.push(JSON.parse(b.toString('utf8',end+4,end+4+n)));b=b.subarray(end+4+n);}
  return out;
}
test('actual stdio LSP emits diagnostics with help and clears after a valid edit',t=>{
  const d=tmp(t),uri='file:///test.iron',doc={uri,languageId:'iron',version:1,text:'emit 1 + false'};
  const input=[{jsonrpc:'2.0',id:1,method:'initialize',params:{}},{jsonrpc:'2.0',method:'textDocument/didOpen',params:{textDocument:doc}},
    {jsonrpc:'2.0',method:'textDocument/didChange',params:{textDocument:{uri,version:2},contentChanges:[{text:'emit 1 + 2'}]}},
    {jsonrpc:'2.0',id:2,method:'textDocument/formatting',params:{textDocument:{uri}}},{jsonrpc:'2.0',id:3,method:'shutdown'},{jsonrpc:'2.0',method:'exit'}].map(frame).join('');
  const child=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'lsp'],{cwd:d,encoding:'utf8',input,timeout:15000});
  assert.equal(child.status,0,child.stderr);const r=messages(child.stdout);
  assert.ok(r.find(m=>m.id===1).result.capabilities.documentFormattingProvider);
  const diag=r.filter(m=>m.method==='textDocument/publishDiagnostics');
  assert.equal(diag[0].params.diagnostics[0].code,'TYPE');assert.match(diag[0].params.diagnostics[0].message,/Tip:/);
  assert.deepEqual(diag[1].params.diagnostics,[]);assert.equal(r.find(m=>m.id===2).result[0].newText,'emit 1 + 2\n');
});
function extractStored(buf,dir){
  let i=0,count=0;
  while(buf.readUInt32LE(i)===0x04034b50){
    assert.equal(buf.readUInt16LE(i+8),0);
    const bytes=buf.readUInt32LE(i+18),len=buf.readUInt16LE(i+26),extra=buf.readUInt16LE(i+28);
    const n=buf.toString('utf8',i+30,i+30+len),off=i+30+len+extra;
    assert.ok(!n.split('/').some(v=>v==='..'||v==='.')&&!path.isAbsolute(n));
    const p=path.join(dir,n);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,buf.subarray(off,off+bytes));i=off+bytes;count++;
  }
  assert.equal(buf.readUInt32LE(i),0x02014b50);return count;
}
test('standalone deterministic VSIX contains real bundled LSP runtime and grammar',t=>{
  const d=tmp(t),one=path.join(d,'a.vsix'),two=path.join(d,'b.vsix');
  const c=cli(d,'vscode','-o',one);assert.equal(c.status,0,c.stderr);
  const a=JSON.parse(c.stdout),b=dx.vscode(two);
  assert.equal(a.sha256,b.sha256);assert.equal(a.extensionId,'nova-local.iron-language-local');
  assert.throws(()=>dx.vscode(one),/EEXIST/);
  const out=path.join(d,'extract');fs.mkdirSync(out);
  assert.equal(extractStored(fs.readFileSync(one),out),a.entries);
  const extension=path.join(out,'extension'),manifest=JSON.parse(fs.readFileSync(path.join(extension,'package.json')));
  assert.equal(manifest.contributes.languages[0].id,'iron');
  const grammar=JSON.parse(fs.readFileSync(path.join(extension,manifest.contributes.grammars[0].path)));
  for(const rule of grammar.patterns)for(const field of ['match','begin','end'])if(rule[field])assert.doesNotThrow(()=>new RegExp(rule[field]));
  const rt=require(path.join(extension,'runtime/src/lsp.js'));const results=[];
  const receive=rt.service(x=>results.push(x));
  receive({id:1,method:'initialize',params:{}});receive({method:'textDocument/didOpen',params:{textDocument:{uri:'file:///standalone.iron',version:1,text:'emit sum([1,2,3])'}}});
  assert.equal(results[0].result.serverInfo.version,require('../src/iron').version);
  assert.deepEqual(results[1].params.diagnostics,[]);
});
test('doctor is read-only capability discovery; targeted diagnostic hints preserve original code',t=>{
  const d=tmp(t),a=cli(d,'doctor');assert.equal(a.status,0,a.stderr);const report=JSON.parse(a.stdout);
  assert.match(report.node,/^v/);assert.match(report.note,/optional/i);
  assert.match(dx.hint({code:'NAME',message:'a was moved into b'}),/destination/);
  assert.match(dx.hint({code:'TYPE',fix:{kind:'example'}}),/iron fix/);
  assert.equal(dx.hint({code:'NOT_REAL'}),null);
});
test('VS Code adapter runs compiler-backed Quick Fix and refuses stale document versions',async()=>{
  const Module=require('node:module'),load=Module._load,uriObj={toString:()=>'file:///mock.iron'};
  let changes=[],warnings=[],applied=[];
  const d={uri:uriObj,languageId:'iron',version:1,source:'use Clock.now\npub fn tick()->Int { now() }\nemit tick()',getText(){return this.source;}};
  const providers={},commands={},disposable=()=>({dispose(){}});
  class Position{constructor(line,character){this.line=line;this.character=character;}}
  class Range{constructor(start,end){this.start=start;this.end=end;}}
  const mock={
    Position,Range,Diagnostic:class{constructor(range,message,severity){Object.assign(this,{range,message,severity});}},
    DiagnosticSeverity:{Error:0},Uri:{parse:x=>x},InlayHint:class{},Hover:class{},CodeAction:class{constructor(title,kind){Object.assign(this,{title,kind});}},
    CodeActionKind:{QuickFix:'quickfix'},WorkspaceEdit:class{constructor(){this.edits=[];}replace(uri,range,newText){this.edits.push({uri,range,newText});}},
    TextEdit:{replace:(range,newText)=>({range,newText})},window:{showWarningMessage:x=>warnings.push(x)},
    commands:{registerCommand:(name,f)=>(commands[name]=f,disposable())},
    workspace:{textDocuments:[d],onDidOpenTextDocument:disposable,onDidCloseTextDocument:disposable,onDidChangeTextDocument:f=>(changes.push(f),disposable()),applyEdit:e=>(applied.push(e),Promise.resolve(true))},
    languages:{createDiagnosticCollection:()=>({set:()=>{},delete:()=>{},dispose(){}}),
      registerInlayHintsProvider:(_,f)=>(providers.hint=f,disposable()),
      registerHoverProvider:(_,f)=>(providers.hover=f,disposable()),
      registerCodeActionsProvider:(_,f)=>(providers.quick=f,disposable()),
      registerDocumentFormattingEditProvider:(_,f)=>(providers.format=f,disposable())}
  };
  let ext;
  try{Module._load=function(name,...args){return name==='vscode'?mock:load.call(this,name,...args);};ext=require('../editors/vscode/extension');}
  finally{Module._load=load;}
  ext.activate({subscriptions:[]});
  const whole=new Range(new Position(0,0),new Position(3,0));
  const action=providers.quick.provideCodeActions(d,whole)[0];assert.ok(action?.command);
  // Current version accepted using actual LSP-derived reviewed edit.
  const cmd=commands[action.command.command];assert.equal(await cmd(action.command.arguments[0]),true);
  assert.equal(applied.length,1);assert.ok(applied[0].edits[0].newText.includes('Clock'));
  d.version=2;d.source+='\n# edit';changes.forEach(f=>f({document:d}));
  assert.equal(await cmd(action.command.arguments[0]),false);assert.equal(applied.length,1);assert.equal(warnings.length,1);
});
