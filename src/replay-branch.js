'use strict';
// Bounded edit-the-past: deterministically re-execute from recorded inputs,
// approve only an identical observable prefix ending at a pure function entry,
// and consume exactly the original effect tape. Never run live effect handlers.
// Not a native heap snapshot, arbitrary-instruction rewind, or live patch.
const I=require('./iron');
const crypto=require('node:crypto');
const LIMIT=()=>8*I.limits.data;
const json=x=>JSON.stringify(x);
const same=(a,b)=>json(a)===json(b);
const hash=x=>crypto.createHash('sha256').update(json(x),'utf8').digest('hex');
function copyJSON(value,name){
  let encoded;
  try{encoded=json(value);}catch{throw Error('Malformed '+name+'.');}
  if(typeof encoded!=='string'||Buffer.byteLength(encoded,'utf8')>LIMIT())
    throw Error(name+' exceeds the branch input limit.');
  return JSON.parse(encoded);
}
function deny(reason){throw Error('Branch withheld: '+reason+'.');}
function validateRun(run,name){
  if(!Array.isArray(run.frames)||run.truncated||run.failurePoint?.callersTruncated)
    deny(name+' timeline has missing or truncated frames');
}
function bodyRange(source,f){
  const start=f.body.pos.offset;
  // Preserve every byte outside the matching outer braces, including optional
  // semicolons and comments between body end and statement span end. Ignore
  // delimiters inside IRON strings and line comments, just as the parser does.
  if(source[start]!=='{')deny('malformed function body span');
  let depth=0;
  for(let i=start;i<f.span[1];i++){
    const ch=source[i];
    if(ch==='"'){
      for(i++;i<f.span[1];i++){
        if(source[i]==='\\')i++;
        else if(source[i]==='"')break;
      }
      continue;
    }
    if(ch==='#'||(ch==='/'&&source[i+1]==='/')){
      while(i<f.span[1]&&source[i]!=='\n')i++;
      continue;
    }
    if(ch==='{')depth++;
    else if(ch==='}'&&--depth===0)return [start,i+1];
  }
  deny('malformed function body span');
}
function boundedFunction(compiled,name){
  const f=compiled.functions.get(name);
  if(!f||f.kind!=='fn'||f.type!=='Int'||!f.body||!f.args.length||f.args.length>8||
      !Array.isArray(compiled.effects[name])||compiled.effects[name].length||
      f.args.some(a=>a.type!=='Int'||!Array.isArray(a.bounds)))
    deny('target must be an ordinary pure bounded-Int function');
  let cases=1;
  for(const a of f.args){
    cases*=a.bounds[1]-a.bounds[0]+1;
    if(!Number.isSafeInteger(cases)||cases>16384)deny('target domain exceeds 16,384 cases');
  }
  return f;
}
function normalize(raw,candidate){
  if(raw?.format==='IRON-NATIVE/1'){
    // Normalization itself reproduces the compact trap before any branching.
    const t=I.normalizeNative(raw);
    // Accept either the original standalone native function with its body edited,
    // or the fully normalized source including the exact synthetic emit.
    const parsed=I.parse(candidate);
    if(parsed.length===1&&parsed[0].kind==='fn')
      candidate+=t.source.slice(raw.source.length);
    return {t,candidate};
  }
  return {t:raw,candidate};
}
function priorReturns(source,candidate,name,f,frames){
  // A matching verify/guard frame can hide a changed intermediate return.
  // Recompute every previously entered call's return in the bounded pure
  // domain, independently of the displayed frame and without effect handlers.
  const calls=frames.filter(x=>x.kind==='enter '+name);
  if(!calls.length)return [];
  let oldRows,newRows;
  try{oldRows=I.domain(source,name);newRows=I.domain(candidate,name);}
  catch{deny('prior pure calls could not be independently re-evaluated');}
  const indexed=rows=>new Map(rows.map(r=>[json(r.args),r]));
  const left=indexed(oldRows),right=indexed(newRows);
  return calls.map(frame=>{
    const args=f.args.map(a=>frame.locals[a.name]);
    if(!args.every(Number.isSafeInteger))deny('recorded prior call lacks its bounded input state');
    const before=left.get(json(args)),after=right.get(json(args));
    if(!before||!after||before.error||after.error||!Object.hasOwn(before,'value')||
      !Object.hasOwn(after,'value')||before.value!==after.value)
      deny('an earlier target invocation changed its returned value');
    return {args,value:before.value};
  });
}
function branch(parent,candidateSource,options={}){
  const raw=copyJSON(parent,'Parent trace');
  if(Object.hasOwn(raw,'ceilings'))deny('module-scoped permission context cannot be safely remapped during a branch');
  if(typeof candidateSource!=='string'||candidateSource.length>I.limits.source)
    deny('candidate source is missing or too large');
  if(!options||typeof options!=='object'||Array.isArray(options)||Object.keys(options).some(k=>k!=='at'))
    deny('only a checkpoint index is accepted; live handlers are not allowed');
  // Validate the original recording before reading any candidate result.
  const before=I.replay(raw);
  validateRun(before,'parent');
  const {t,candidate}=normalize(raw,candidateSource);
  let at=options.at;
  if(at===undefined){
    // Default to the last entry into the innermost function of a reproduced fault.
    const failing=before.failurePoint?.stack?.at(-1),fault=before.frames.findIndex(x=>x.kind==='fault');
    if(!failing||fault<0)deny('explicit call-entry checkpoint required without a reproduced fault');
    at=before.frames.findLastIndex((x,i)=>i<fault&&x.kind==='enter '+failing);
  }
  if(!Number.isSafeInteger(at)||at<0||at>=before.frames.length)deny('invalid checkpoint index');
  const point=before.frames[at],name=point.kind.startsWith('enter ')?point.kind.slice(6):null;
  if(!name||point.stack?.at(-1)!==name)deny('checkpoint must be the entry of the target function');
  if(point.stack.filter(x=>x===name).length!==1)deny('cannot switch within an active recursive target invocation');
  const old=I.compile(t.source,{strictTypes:t.strictTypes});
  const next=I.compile(candidate,{strictTypes:t.strictTypes});
  const f=boundedFunction(old,name),g=boundedFunction(next,name);
  const [a,b]=bodyRange(t.source,f),[c,d]=bodyRange(candidate,g);
  if(t.source.slice(0,a)!==candidate.slice(0,c)||t.source.slice(b)!==candidate.slice(d))
    deny('only the selected compatible function body may change');
  if(t.source.slice(a,b)===candidate.slice(c,d))deny('candidate body is unchanged');
  const oldPrefix=before.frames.slice(0,at+1);
  const calls=priorReturns(t.source,candidate,name,f,oldPrefix.slice(0,-1));
  // All effects are replayed even if their count is zero. A request mismatch,
  // failure to consume the full tape, or any extra event prevents release.
  // capture passes a truthy array (including []) into Runtime; no host object,
  // foreign library, network, clock or filesystem handler is provided.
  const {report:after,tape}=I.capture(candidate,{
    inputs:t.inputs,policy:t.policy,strictTypes:t.strictTypes,debug:true,replay:t.events
  });
  validateRun(after,'candidate');
  if(after.error?.code==='REPLAY'||!same(tape.events,t.events))deny('candidate changed or failed to consume the recorded effects');
  const newPrefix=after.frames.slice(0,at+1);
  if(!same(oldPrefix,newPrefix))deny('candidate diverged before the chosen function-entry checkpoint');
  // Independent replay of the generated branch tape must itself agree.
  // This checks candidate result and exact recorded requests a second time.
  const verified=I.replay(tape);
  validateRun(verified,'verified branch');
  if(!same(verified.frames,after.frames))deny('branch tape did not independently reproduce its timeline');
  const receipt={
    format:'IRON-BRANCH/1',
    // Digests commit to JSON serialization of parsed data, not file whitespace,
    // producer identity or a cryptographic signature of the original recording.
    parentSha256:hash(raw),
    branchSha256:hash(tape),
    checkpoint:{frameIndex:at,kind:point.kind,function:name,line:point.line,column:point.column,stack:point.stack,locals:point.locals},
    prefix:{matchedFrames:oldPrefix.length,sha256:hash(oldPrefix),priorTargetCalls:calls,
      matchedRecordedEffects:oldPrefix.filter(x=>x.request).length},
    effects:{recorded:t.events.length,replayed:tape.events.length,liveRequests:0},
    originalResult:t.result,
    alternateResult:tape.result,
    timeline:after.frames,
    // Separate immutable-by-convention child tape; original is never altered.
    tape
  };
  return receipt;
}
function verifyBranch(parent,record){
  const r=copyJSON(record,'Branch receipt'),raw=copyJSON(parent,'Parent trace');
  if(r?.format!=='IRON-BRANCH/1'||r.parentSha256!==hash(raw)||
    r.branchSha256!==hash(r.tape)||typeof r.tape?.source!=='string')deny('branch or parent digest mismatch');
  const fresh=branch(raw,r.tape.source,{at:r.checkpoint?.frameIndex});
  if(!same(fresh,r))deny('branch receipt does not match independently reproduced evidence');
  return fresh;
}
function rollback(parent,record){
  // Validate both the receipt and the original before selecting the old timeline.
  // No files, external effects, process memory or deployed code are modified.
  verifyBranch(parent,record);
  return I.replay(copyJSON(parent,'Parent trace'));
}
module.exports={branch,verifyBranch,rollback};
