'use strict';
/* Local, dependency-free distribution and developer tooling.
   Only selected trusted release files are copied; no shell/network installers. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const ROOT=path.resolve(__dirname,'..');
const HINTS={
  LEX:'Check quotes and backslashes; Text literals use double quotes and JSON escapes.',
  SYNTAX:'Check matching braces, parentheses and the declaration above this location.',
  TYPE:'Use Int, Bool, Text or a homogeneous list. Give empty lists an explicit type.',
  NAME:'Check the spelling, local scope and whether move already consumed the value.',
  DUPLICATE:'Choose a new binding name in this lexical scope.',
  ARITY:'Check the function signature and number of arguments.',
  RANGE:'Check the declared integer interval and arithmetic result.',
  LOAN:'Use edit original as freshName { set freshName[index] = value }; the edit name belongs to that block.',
  IMPORT:'Check the operation name and supported host bridge imports in LANGUAGE.md or INTEGRATIONS.md.',
  INPUT:'Supply a JSON object with exact input names using --input DATA.json, or add an input default.',
  INDEX:'List indices are zero-based: check 0 <= index < len(list).',
  ZERO:'The divisor is zero. Check the empty-input case before dividing.',
  NUMBER:'Use an exact signed decimal integer without leading plus or leading zeros.',
  REFINEMENT:'The value violated the declared interval or postcondition. Inspect the concrete value.',
  STRICT:'The range could not be established statically. Add a genuine bound or restructure the expression.',
  HANDLER:'The external operation is unavailable or returned an invalid result. Check explicit host grants and result types.',
  EFFECT:'Declare the exact needs { ... } on public functions and grant host effects separately.',
  BUDGET:'Reduce the implementation work or explicitly review the declared budget.',
  LIMIT:'Split the input or implementation into smaller units; current interpreter limits still apply.',
  SOURCE:'Supply an IRON source file or stdin.',
  CLI:'Run iron --help for the command shape. Use existing paths for inputs and new paths for outputs.'
};
function hint(error){
  if(!error?.code)return null;
  if(error.fix)return 'A reviewable fix is available: iron fix FILE.iron -o NEW.iron (inspect before adopting).';
  if(error.code==='NAME'&&/was moved into/.test(error.message))return 'Use the destination binding, not the moved-from name.';
  if(error.code==='CLI'&&/LOCK_MISMATCH|locked|lock/i.test(error.message))return 'For intentional package changes, review the diff then run iron pkg lock --update in that project.';
  return Object.hasOwn(HINTS,error.code)?HINTS[error.code]:null;
}
const write=(file,data,mode=0o644)=>fs.writeFileSync(file,data,{flag:'wx',mode});
function newDirectory(dest){
  if(typeof dest!=='string'||!dest.length||dest.startsWith('-'))throw Error('Supply a new destination directory.');
  const full=path.resolve(dest),p=path.dirname(full);
  const base=fs.realpathSync(p),target=path.join(base,path.basename(full));
  fs.mkdirSync(target,{mode:0o755}); // exclusive, deliberately never overwrite existing contents
  return target;
}
function under(root,target) {
  const r=path.relative(root,target);
  return r===''||(!r.startsWith('..'+path.sep)&&r!=='..'&&!path.isAbsolute(r));
}
function projectName(name) {
  const s=name.toLowerCase().replace(/[^a-z0-9_-]/g,'-').slice(0,63);
  return /^[a-z]/.test(s)?s:'app-'+s.slice(0,59);
}
function scaffold(dest,{locked=false}={}){
  const target=newDirectory(dest);
  try {
    const example='# Edit the text, then run again.\nlet names = ["IRON", "world"]\nemit "Hello, " + join(names, " and ") + "!"\n';
    const source=path.join(target,'main.iron');
    write(source,example);
    write(path.join(target,'README.md'),'# '+path.basename(target)+'\n\nRun: iron run main.iron\n\nCheck: iron check main.iron\n\nFormat preview: iron fmt main.iron\n'+
      (locked?'\nThis project is locked. Review changes, then run iron pkg lock --update from this directory.\n':'\nWhen ready, add a reviewed iron.json and generate a capability lock with iron pkg lock.\n'));
    write(path.join(target,'.gitignore'),'*.irontrace\niron-failure-*\n');
    if(locked){
      write(path.join(target,'iron.json'),JSON.stringify({name:projectName(path.basename(target)),entry:'main.iron',allow:[]},null,2)+'\n');
      require('./pkg').check(target,'lock');
    }
    return {status:'created',directory:target,entry:source,locked,next:['Open a terminal in the new project directory.','iron run']};
  }catch(e){throw Error('New project directory was created but setup stopped: '+e.message+' (inspect '+target+')');}
}
function localChild(root,rel){
  if(typeof rel!=='string'||!rel.length||rel.includes('\\')||rel.includes('\0')||rel.split('/').some(p=>!p||p==='.'||p==='..')||path.isAbsolute(rel)||/^[A-Za-z]:/.test(rel))
    throw Error('Unsafe release path.');
  let current=root;
  for(const p of rel.split('/')){
    current=path.join(current,p);
    if(fs.lstatSync(current).isSymbolicLink())throw Error('Symlinks are not allowed in release payload: '+rel);
  }
  return current;
}
function verifyRelease(root=ROOT){
  const manifest=localChild(root,'SHA256SUMS'),st=fs.statSync(manifest);
  if(!st.isFile()||st.size>16*1024*1024)throw Error('Expected a bounded SHA256SUMS file.');
  let count=0;const seen=new Set();
  for(const row of fs.readFileSync(manifest,'utf8').trimEnd().split('\n')){
    const m=/^([0-9a-f]{64})  (.+)$/.exec(row);
    if(!m||seen.has(m[2]))throw Error('Malformed or duplicate release manifest row.');
    const [,hash,rel]=m; seen.add(rel);
    const p=localChild(root,rel);
    if(!fs.statSync(p).isFile()||crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')!==hash)
      throw Error('Release hash mismatch: '+rel);
    count++;
  }
  if(!count||!seen.has('iron.js')||!seen.has('src/iron.js')||!seen.has('package.json')||!seen.has('tools/install.js'))throw Error('Release manifest omits required runtime files.');
  return {checked:count,files:seen}; // integrity only; not authenticity
}
const SKIP=new Set(['__pycache__','node_modules','.git','.DS_Store']);
function walk(root,rel,visit){
  const p=localChild(root,rel),st=fs.lstatSync(p);
  if(st.isDirectory()){
    for(const name of fs.readdirSync(p).sort())if(!SKIP.has(name)&&!name.endsWith('.pyc'))walk(root,rel+'/'+name,visit);
  }else if(st.isFile())visit(rel,p,st);
  else throw Error('Unsupported release file: '+rel);
}
function entries(root){
  const list=[],seen=new Set();
  const add=rel=>walk(root,rel,(name,p,st)=>{if(!seen.has(name)){seen.add(name);list.push({name,p,st});}});
  for(const dir of ['src','std','sysroot','apps','verification','examples','editors','tools','test','artifacts','evidence','web','.github']){
    if(fs.existsSync(path.join(root,dir)))add(dir);
  }
  for(const name of fs.readdirSync(root).sort()){
    if(['iron.js','package.json','check-hardware.cmd','SHA256SUMS','LICENSE','NOTICE','.gitattributes','.gitignore','.npmignore','SOURCE-DISTRIBUTION-MANIFEST.json','SOURCE-SMOKE.log'].includes(name)||name.endsWith('.md')||/^IRON-Lab-v[\d.]+(?:-rc\.\d+)?\.html$/.test(name))add(name);
  }
  return list;
}
// Resolve the launcher itself, not only its containing directory: a symlink
// placed on PATH may live anywhere. Keep Node and argv handling identical.
const UNIX_LAUNCHER="#!/usr/bin/env node\n'use strict';\nconst fs = require('node:fs'), path = require('node:path');\nrequire(path.join(path.dirname(fs.realpathSync(__filename)), '..', 'iron.js'));\n";
const WINDOWS_LAUNCHER='@echo off\r\nnode "%~dp0..\\iron.js" %*\r\nexit /b %errorlevel%\r\n';
function install(dest,{verify=false,root=ROOT}={}){
  if(typeof dest!=='string'||!dest.length||dest.startsWith('-'))throw Error('Supply a new installation directory.');
  root=fs.realpathSync(root);
  const parent=fs.realpathSync(path.dirname(path.resolve(dest||'.'))),candidate=path.join(parent,path.basename(path.resolve(dest||'.')));
  if(under(root,candidate))throw Error('Choose an installation directory outside the source tree.');
  const payload=entries(root);
  const checked=verify?verifyRelease(root):null;
  if(checked)for(const e of payload)if(e.name!=='SHA256SUMS'&&!checked.files.has(e.name))throw Error('Unsigned manifest entry in release payload: '+e.name);
  const target=newDirectory(dest);
  try{
    for(const entry of payload){
      const p=path.join(target,...entry.name.split('/'));
      fs.mkdirSync(path.dirname(p),{recursive:true});
      fs.copyFileSync(entry.p,p,fs.constants.COPYFILE_EXCL);
      fs.chmodSync(p,entry.st.mode&0o111?0o755:0o644);
    }
    fs.mkdirSync(path.join(target,'bin'));
    write(path.join(target,'bin','iron'),UNIX_LAUNCHER,0o755);
    write(path.join(target,'bin','iron.cmd'),WINDOWS_LAUNCHER);
    return {status:'installed',directory:target,files:payload.length,manifestIntegrity:checked?checked.checked:'not checked',network:false,launcher:path.join(target,'bin',process.platform==='win32'?'iron.cmd':'iron'),pathDirectory:path.join(target,'bin'),editorInstall:'iron vscode -o iron.vsix; code --install-extension iron.vsix'};
  }catch(e){throw Error('Install directory was created but setup stopped: '+e.message+' (inspect '+target+')');}
}
function commandVersion(command,args){
  const p=spawnSync(command,args,{encoding:'utf8',timeout:2000,windowsHide:true});
  if(p.error||p.status!==0)return null;
  return (p.stdout||p.stderr||'').trim().split(/\r?\n/)[0].slice(0,300);
}
function doctor(){
  return {status:'ready for basic scripts',iron:require('./iron').version,node:process.version,platform:process.platform,
    optional:{python:commandVersion(process.platform==='win32'?'python':'python3',['--version']),clang:commandVersion('clang',['--version']),
    z3:commandVersion('z3',['--version']),vscode:commandVersion(process.platform==='win32'?'code.cmd':'code',['--version'])},
    note:'Basic scripts, checking, LSP and the local installer require only Node 18+. Optional bridges, proofs and targets can require Python packages, Z3 and native toolchains; missing command means not detected, not necessarily absent.'};
}
// A deterministic, uncompressed ZIP writer for the local VSIX. No downloads/npm/Python.
const crcTable=Uint32Array.from({length:256},(_,v)=>{
  for(let i=0;i<8;i++)v=(v&1)?(0xedb88320^(v>>>1)):v>>>1;return v>>>0;
});
function crc32(bytes){let c=0xffffffff;for(const b of bytes)c=crcTable[(c^b)&255]^(c>>>8);return (c^0xffffffff)>>>0;}
function zip(rows){
  let offset=0;const locals=[],central=[];
  for(const [name,data] of rows){
    const n=Buffer.from(name,'utf8'),b=Buffer.from(data),c=crc32(b);
    const local=Buffer.alloc(30),head=Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);local.writeUInt16LE(20,4);local.writeUInt16LE(0x800,6);local.writeUInt16LE(0x21,12);
    local.writeUInt32LE(c,14);local.writeUInt32LE(b.length,18);local.writeUInt32LE(b.length,22);local.writeUInt16LE(n.length,26);
    head.writeUInt32LE(0x02014b50);head.writeUInt16LE(20,4);head.writeUInt16LE(20,6);head.writeUInt16LE(0x800,8);
    head.writeUInt16LE(0x21,14);head.writeUInt32LE(c,16);head.writeUInt32LE(b.length,20);head.writeUInt32LE(b.length,24);
    head.writeUInt16LE(n.length,28);head.writeUInt32LE(offset,42);
    locals.push(local,n,b);central.push(head,n);offset+=local.length+n.length+b.length;
  }
  const dir=Buffer.concat(central),end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(rows.length,8);end.writeUInt16LE(rows.length,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,dir,end]);
}
function vscode(dest,root=ROOT){
  if(typeof dest!=='string'||!dest.endsWith('.vsix'))throw Error('Supply a new .vsix file with -o.');
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'editors/vscode/package.json'),'utf8'));
  const version=require('./iron').version;manifest.version=version;
  const xmlEscape=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const typeXML='<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'+
    ['json','js','iron','py','md','c','ll','txt','lua','plist'].map(x=>'<Default Extension="'+x+'" ContentType="application/octet-stream"/>').join('')+
    '<Default Extension="vsixmanifest" ContentType="text/xml"/><Default Extension="wasm" ContentType="application/wasm"/>'+
    ['LICENSE','NOTICE'].filter(name=>fs.existsSync(path.join(root,name))).map(name=>'<Override PartName="/extension/'+name+'" ContentType="text/plain"/>').join('')+'</Types>';
  const vsixManifest='<?xml version="1.0" encoding="utf-8"?><PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">'+
    '<Metadata><Identity Language="en-US" Id="'+xmlEscape(manifest.name)+'" Version="'+xmlEscape(version)+'" Publisher="'+xmlEscape(manifest.publisher)+'"/>'+
    '<DisplayName>'+xmlEscape(manifest.displayName)+'</DisplayName><Description xml:space="preserve">'+xmlEscape(manifest.description)+'</Description><Tags>iron,language</Tags><Categories>Programming Languages</Categories>'+
    '<Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="'+xmlEscape(manifest.engines.vscode)+'"/></Properties></Metadata>'+
    '<Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/>'+
    '<Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>';
  const rows=[['[Content_Types].xml',typeXML],['extension.vsixmanifest',vsixManifest],['extension/package.json',JSON.stringify(manifest,null,2)+'\n']];
  for(const rel of ['editors/vscode/extension.js','editors/vscode/language-configuration.json','editors/vscode/syntaxes/iron.tmLanguage.json']){
    rows.push(['extension/'+rel.slice('editors/vscode/'.length),fs.readFileSync(localChild(root,rel))]);
  }
  // Retain the project's legal notices in a distributable extension.
  for(const name of ['LICENSE','NOTICE','LICENSE_SCOPE.md','THIRD_PARTY_NOTICES.md']){
    if(fs.existsSync(path.join(root,name)))rows.push(['extension/'+name,fs.readFileSync(localChild(root,name))]);
  }
  // Include shipped compiler/runtime files and standard IRON passes. No workspace script.
  for(const dir of ['src','std','verification'])walk(root,dir,(name,p)=>rows.push(['extension/runtime/'+name,fs.readFileSync(p)]));
  // The normal compiler's bounded IRON-authored guests require the preserved
  // import-free scalar bootstrap compiler, even in the packaged editor host.
  // Include that exact pinned artifact only, never the complete evidence tree.
  const compilerName='evidence/temper/bootstrap-fixed-point/stage2.wasm',compiler=fs.readFileSync(localChild(root,compilerName));
  if(crypto.createHash('sha256').update(compiler).digest('hex')!==require('./resolver-pass').PIN)throw Error('Pinned scalar compiler digest mismatch in editor package.');
  rows.push(['extension/runtime/'+compilerName,compiler]);
  const bytes=zip(rows);write(dest,bytes);
  return {status:'written',file:path.resolve(dest),bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),entries:rows.length,extensionId:manifest.publisher+'.'+manifest.name};
}
function cli(args){
  const [command,a,b]=args;
  if(command==='new'&&(args.length===2||(args.length===3&&b==='--locked')))return scaffold(a,{locked:b==='--locked'});
  if(command==='install'&&(args.length===2||(args.length===3&&b==='--verify')))return install(a,{verify:b==='--verify'});
  if(command==='vscode'&&args.length===3&&a==='-o')return vscode(b);
  if(command==='doctor'&&args.length===1)return doctor();
  throw Error('Use iron new NEW_DIR [--locked] | iron install NEW_DIR [--verify] | iron vscode -o NEW_FILE.vsix | iron doctor.');
}
module.exports={cli,scaffold,install,verifyRelease,vscode,doctor,hint};
