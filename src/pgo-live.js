'use strict';
// Trusted compiler front gate: finite, single-argument, pure scalar Int
// functions. Native code is generated from the parsed, checked IRON AST.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),crypto=require('node:crypto');
const I=require('./iron');
const hash=x=>crypto.createHash('sha256').update(x).digest('hex');
function int(n){if(!Number.isSafeInteger(n))throw Error('Invalid exact integer constant.');return n<0?'(-INT64_C('+(-n)+'))':'INT64_C('+n+')';}
function lower(source){
 const {program,effects}=I.compile(source),defs=program.filter(n=>['fn','kernel'].includes(n.kind));
 if(defs.length!==1||program.some(n=>!['fn','kernel','mode'].includes(n.kind)))throw Error('PGO requires exactly one standalone bounded pure scalar fn or kernel.');
 const f=defs[0],a=f.args[0];
 if(f.args.length!==1||a.type!=='Int'||!a.bounds||f.type!=='Int'||effects[f.name]?.length)throw Error('PGO requires one bounded Int argument, Int result, and no host effects.');
 const [lo,hi]=a.bounds;
 if(!Number.isSafeInteger(lo)||!Number.isSafeInteger(hi)||hi<lo||hi-lo+1>16384)throw Error('PGO finite domain cannot exceed 16,384 integer values.');
 let nodes=0;
 function expr(n){
  if(++nodes>512)throw Error('PGO expression-node ceiling exceeded.');
  if(n.kind==='block'&&!n.lets.length)return expr(n.result);
  if(n.kind==='var'&&n.name===a.name&&n.type==='Int')return 'x';
  if(n.kind==='literal'&&n.type==='Int')return int(n.value);
  if(n.kind==='literal'&&n.type==='Bool')return n.value?'1':'0';
  if(n.kind==='if')return '('+expr(n.cond)+' ? '+expr(n.yes)+' : '+expr(n.no)+')';
  if(n.kind==='unary'&&['-','not'].includes(n.op))return '('+(n.op==='not'?'!':'-')+expr(n.arg)+')';
  if(n.kind==='binary'&&['+','-','*','/','%','==','!=','<','<=','>','>=','and','or'].includes(n.op)){
   const op=n.op==='and'?'&&':n.op==='or'?'||':n.op;
   return '('+expr(n.left)+' '+op+' '+expr(n.right)+')';
  }
  throw Error('Unsupported PGO expression: '+n.kind+'. Use scalar arithmetic, comparisons or conditionals only.');
 }
 const expression=expr(f.body);
 const rows=I.domain(source,f.name);
 if(rows.length!==hi-lo+1||rows.some((r,i)=>r.args.length!==1||r.args[0]!==lo+i||!Number.isSafeInteger(r.value)))
  throw Error('PGO requires a total function over the full finite domain; reachable trap or unsafe integer rejected.');
 // Validated IRON evaluation rejects every unsafe integer intermediate over
 // this domain. C64 arithmetic is exact within that subset. The native
 // baseline and candidate must nevertheless match all IRON rows independently.
 return {format:'IRON-PGO-LIVE/1',languageVersion:I.version,name:f.name,sourceSha256:hash(source),lo,hi,expression,nodes,
  rows:rows.map(r=>r.value),rowsSha256:hash(JSON.stringify(rows.map(r=>r.value)))};
}
function main(args){
 try{
  if(!Array.isArray(args)||args.length!==1)throw Error('Usage: iron pgo-live SOURCE (newline JSON commands tick, batch, status, wait, rollback).');
  if(process.platform!=='linux'||process.arch!=='x64')throw Error('Native PGO live profile currently implemented for Linux x86-64.');
  const file=args[0],st=fs.statSync(file);
  if(!st.isFile()||st.size>4*I.limits.source)throw Error('Invalid PGO source file.');
  const source=fs.readFileSync(file,'utf8'),manifest=lower(source),dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-pgo-live-'));
  try{
   const spec=path.join(dir,'manifest.json');
   fs.writeFileSync(spec,JSON.stringify(manifest),{flag:'wx',mode:0o600});
   const r=cp.spawnSync(require('./import-c').python,['-I','-B',path.join(__dirname,'pgo-host.py'),spec],{stdio:'inherit'});
   if(r.error)throw r.error;
   return r.status??2;
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
 }catch(e){console.error(e.message);return 2;}
}
if(require.main===module)process.exitCode=main(process.argv.slice(2));
module.exports={main,lower};
