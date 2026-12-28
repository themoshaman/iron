'use strict';
// Explicit progressive-disclosure adapter. Not a second parser or evaluator.
// Only the two reserved, standalone source-header directives are consumed.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Iron=require('./iron');
const sha=text=>crypto.createHash('sha256').update(text,'utf8').digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SAMPLE=path.resolve(__dirname,'../examples/forge/progressive');
function inspectDirectives(originalSource){
  if(typeof originalSource!=='string')throw Error('Expected IRON source text.');
  const reserved=/^\s*@(sandbox|replayable)\b/;
  let closed=false;const directives=[];
  // Retain line endings and exact UTF-16 offsets, including diagnostic line locations.
  // The reserved spellings must appear literally before the per-line rule can
  // match. Keep the directive decision inside this adapter, rather than
  // allowing a caller to bypass the loaded implementation on an upgrade.
  const hasReserved=originalSource.includes('@sandbox')||originalSource.includes('@replayable');
  const parts=hasReserved?originalSource.split(/(\r\n|\r|\n)/):[originalSource];
  if(hasReserved)for(let i=0;i<parts.length;i+=2){
    const line=parts[i],m=reserved.exec(line);
    if(m){
      if(closed||!new RegExp('^\\s*@'+m[1]+'\\s*$').test(line))
        throw Error('@'+m[1]+' must be on its own header line before code. This release does not support per-function mixed profiles.');
      if(directives.includes(m[1]))throw Error('Repeated @'+m[1]+' annotation.');
      directives.push(m[1]);
      parts[i]=' '.repeat(line.length);
    }else if(!/^\s*(?:#.*|\/\/.*)?$/.test(line))closed=true;
  }
  if(directives.includes('sandbox')&&directives.includes('replayable'))
    throw Error('@sandbox and @replayable cannot be combined yet: native sandbox recorder integration is not implemented.');
  const source=parts.join('');
  const sourceSha256=sha(originalSource);
  return {source,originalSource,directives,sandbox:directives.includes('sandbox'),replayable:directives.includes('replayable'),
    sourceSha256,normalizedSha256:source===originalSource?sourceSha256:sha(source)};
}
function readBounded(file,max){
  const st=fs.statSync(file);
  if(!st.isFile()||st.size>max)throw Error('Expected a regular file within the size limit.');
  // The CLI also strips a leading BOM; hash binds the decoded compiler source.
  return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file)).replace(/^\uFEFF/,'');
}
function present(d){
  return {format:'IRON-FORGE-PROGRESSIVE/1',directives:[...d.directives],sourceSha256:d.sourceSha256,normalizedSha256:d.normalizedSha256};
}
function replayBinding(d){
  if(!d.replayable||d.sandbox)throw Error('Expected @replayable source.');
  return {...present(d),originalSource:d.originalSource};
}
function verifyReplayBinding(tape,d){
  const binding=tape?.forgeDirective;
  if(!binding||binding.format!=='IRON-FORGE-PROGRESSIVE/1'||typeof binding.originalSource!=='string'
    ||binding.originalSource.length>Iron.limits.source)throw Error('Missing or malformed @replayable source binding.');
  const actual=inspectDirectives(binding.originalSource),expected=replayBinding(actual);
  // Recompute every field; reject even extra fields in a binding.
  if(Object.keys(binding).sort().join(',')!==Object.keys(expected).sort().join(',')||
    Object.keys(expected).some(k=>JSON.stringify(binding[k])!==JSON.stringify(expected[k]))||
    tape.source!==actual.source||actual.source.length>Iron.limits.source||
    (d&&(d.originalSource!==actual.originalSource||d.source!==actual.source)))
    throw Error('@replayable source binding differs from the recorded program.');
  return actual;
}
function runReplayable(d,{trace,replay,inputs={},strictTypes=false,policy=false,simulate=false}={}){
  const canonical=inspectDirectives(d.originalSource);
  if(!canonical.replayable||canonical.sandbox||d.source!==canonical.source)
    throw Error('Expected exactly one @replayable header.');
  d=canonical;
  if(!!trace===!!replay)throw Error('@replayable requires exactly one --trace NEW_FILE or --replay RECORD.');
  if(replay){
    if(simulate||strictTypes||policy||Object.keys(inputs).length)throw Error('Replay uses only its saved options, inputs and events.');
    const tape=JSON.parse(readBounded(replay,8*Iron.limits.data));
    verifyReplayBinding(tape,d);
    const report=Iron.replay(tape);
    return {...report,forge:{...present(d),recording:'replayed; no live handlers',authenticated:false}};
  }
  // Reserve the output before the guest can run. Do not overwrite prior records.
  const fd=fs.openSync(trace,'wx',0o600);
  try{
    const handlers=simulate?{...Iron.simulation(),...require('./network-foundry').jsonHandlers()}:
      require('./network-foundry').jsonHandlers();
    const {report,tape}=Iron.capture(d.source,{inputs,strictTypes,policy,handlers});
    tape.forgeDirective=replayBinding(d);
    fs.writeFileSync(fd,JSON.stringify(tape),'utf8');
    return {...report,traceFile:trace,forge:{...present(d),recording:'captured',authenticated:false}};
  }finally{fs.closeSync(fd);}
}
function ownershipFacts(program){
  const seen=new WeakSet(),stack=[program];let edits=0,moves=0;
  while(stack.length){
    const n=stack.pop();
    if(!n||typeof n!=='object'||seen.has(n))continue;
    seen.add(n);
    if(n.kind==='edit')edits++;
    if(n.kind==='let'&&n.moved)moves++;
    for(const v of Object.values(n))if(v&&typeof v==='object')stack.push(v);
  }
  return {lexicalEdits:edits,lexicalMoves:moves};
}
function explainSource(source,entry='<source>',scope='single file'){
  const d=inspectDirectives(source);
  let program=[];
  const r=Iron.execute(d.source,{mode:'check',inspect:p=>{program=p;}});
  const base={version:Iron.version,entry,scope,inspection:'static checking only; declared finite pure obligations may be evaluated',
    ...present(d),status:r.status,hostEffectsExecuted:false,nativeSandboxEnforced:false,proofArtifactIssued:false,receiptIssued:false,
    requiredRuntimeAction:d.sandbox?'native guarded/ascension build with OS enforcement; interpreter refuses':
      d.replayable?'record or replay with an explicit trace path':'ordinary run/build, subject to backend limits'};
  if(r.status!=='checked')return {...base,error:r.error,guarantees:[],output:[]};
  const imports=program.filter(x=>x.kind==='use').map(x=>({local:x.name,operation:x.path}));
  const functions=program.filter(x=>['fn','kernel','gate'].includes(x.kind)).map(x=>({
    name:x.name,kind:x.kind,args:x.args.map(a=>({name:a.name,type:a.type,bounds:a.bounds||null})),returnType:x.type??'Decision',
    declaredEffects:x.needs??null,inferredEffects:r.effects?.[x.name]||[],optInBudgets:x.budgets??null,
    postconditions:(x.ensures||[]).map(e=>({line:e.pos.line,left:e.left,op:e.op,right:e.right}))
  }));
  return {...base,strictTypes:r.strictTypes,imports,functions,ownership:ownershipFacts(program),
    checksDeclared:program.filter(x=>x.kind==='verify').length,guardsDeclared:program.filter(x=>x.kind==='guard').length,
    guarantees:r.guarantees||[],output:[],
    notes:['Type/effect/ownership checking does not require a signed proof. Imports and inferred effects do not grant host capabilities.',
      'Only explicitly requested checked annotations are reported. A static guarantee is not a native proof certificate.',
      'No timing, full memory-safety, remote integrity or OS enforcement claim is issued by explain.']};
}
function explain(file='main.iron'){
  const entry=path.resolve(file),dir=path.dirname(entry);
  const manifest=path.join(dir,'iron.json');
  if(fs.existsSync(manifest)){
    const graph=require('./pkg').check(dir);
    if(graph.entry!==entry)throw Error('Locked inspection requires the manifest entry.');
    if(inspectDirectives(graph.source).directives.length)throw Error('Source directives are not supported in locked package graphs yet.');
    return explainSource(graph.source,entry,'verified locked package graph');
  }
  return explainSource(readBounded(entry,4*Iron.limits.source),entry);
}
const FILES=['main.iron','native.iron','ownership.iron','effects.iron','message.txt','checked.iron','sandbox.iron','replay.iron'];
function initFromBlood(destination){
  if(typeof destination!=='string'||!destination||destination.startsWith('-'))throw Error('Supply a new migration destination directory.');
  const absolute=path.resolve(destination),base=fs.realpathSync(path.dirname(absolute)),directory=path.join(base,path.basename(absolute));
  fs.mkdirSync(directory,{mode:0o755});
  try{
    for(const file of FILES)fs.copyFileSync(path.join(SAMPLE,file),path.join(directory,file),fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(path.join(SAMPLE,'MIGRATION.md'),path.join(directory,'MIGRATION.md'),fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(path.join(directory,'.gitignore'),'*.irontrace\n*.receipt.json\n',{flag:'wx',mode:0o644});
  }catch(e){throw Error('Migration directory created but setup stopped: '+e.message+' (inspect '+directory+')');}
  return {status:'created',directory,files:[...FILES,'MIGRATION.md','.gitignore'],entry:path.join(directory,'main.iron'),
    mode:'manual idiom migration starter for BLOOD developers',sourceTranslated:false,compatibilityClaim:false,
    next:['Open a terminal in the new directory.','iron run','iron explain','Read MIGRATION.md to port your source manually.']};
}
function cli(args){
  if(args[0]==='init'&&args.length===3&&(args[1]==='--from-blood'||args[2]==='--from-blood')){
    const dest=args[1]==='--from-blood'?args[2]:args[1];
    return {report:initFromBlood(dest),exitCode:0};
  }
  if(args[0]==='explain'&&(args.length===1||(args.length===2&&!args[1].startsWith('-')))){
    const report=explain(args[1]);return {report,exitCode:report.status==='checked'?0:2};
  }
  throw Error('Use iron init NEW_DIRECTORY --from-blood (manual migration starter) or iron explain [FILE].');
}
module.exports={cli,inspectDirectives,present,replayBinding,verifyReplayBinding,runReplayable,explainSource,explain,initFromBlood};

Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
