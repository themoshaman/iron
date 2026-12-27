(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory(require('./iron'));
  else root.IronHeal=factory(root.Iron);
})(globalThis,function(I){
  'use strict';
  function diff(a,b){
    const lines=s=>s.split('\n').slice(0,s.endsWith('\n')?-1:undefined);
    const before=lines(a),after=lines(b);
    if(before.length!==after.length)throw Error('Repair changed line count.');
    let patch='--- a/program.iron\n+++ b/program.iron\n@@ -1,'+before.length+' +1,'+after.length+' @@\n';
    before.forEach((s,i)=>{
      const end=i===before.length-1&&!a.endsWith('\n')?'\n\\ No newline at end of file\n':'\n';
      patch+=s===after[i]?' '+s+end:'-'+s+end+'+'+after[i]+end;
    });
    return patch;
  }
  function propose(raw) {
    const native=raw.format==='IRON-NATIVE/1',t=native?I.normalizeNative(raw):raw;
    const r=I.replay(t),p=r.failurePoint;
    if(r.error?.code!=='ZERO'||!p)throw Error('Only a reproduced zero denominator is eligible.');
    const source=t.source,name=p.stack.at(-1),compiled=I.compile(source),f=compiled.functions.get(name);
    const expr=f?.body?.result;
    if(!f||f.kind!=='fn'||f.body.lets.length||expr?.op!=='/'||expr.right.kind!=='var'||
       expr.pos.line!==p.line||expr.pos.column!==p.column||compiled.effects[name].length||
       !f.args.every(a=>a.bounds&&a.bounds[0]>=0)||!f.args.some(a=>a.name===expr.right.name))
      throw Error('Expected a single pure quotient with a bounded nonnegative denominator argument.');
    const lo=f.body.pos.offset,hi=f.span[1]-1,original=source.slice(lo+1,hi);
    const body=original.trim(),den=expr.right.name;
    if(!body||/[\r\n#]/.test(body)||p.locals[den]!==0)throw Error('Unsupported expression or failure state.');
    const replacement='if '+den+' == 0 { 0 } else { '+body+' }';
    const candidate=source.slice(0,lo)+'ensure output >= 0 {'+original.replace(body,()=>replacement)+source.slice(hi);
    const next=I.compile(candidate,{strictTypes:t.strictTypes});
    const prev=I.domain(source,name),post=I.domain(candidate,name);
    let preserved=0,repaired=0;
    const index=f.args.findIndex(a=>a.name===den);
    for(let i=0;i<prev.length;i++){
      const a=prev[i],b=post[i];
      if(a.error==='ZERO'&&a.line===p.line&&a.column===p.column&&a.args[index]===0&&b.value===0)repaired++;
      else if(!a.error&&a.value===b.value)preserved++;
      else throw Error('Rejected by differential verification at '+JSON.stringify(a.args));
    }
    if(!repaired||!preserved)throw Error('Need failing and successful examples.');
    const after=I.execute(candidate,{inputs:t.inputs,strictTypes:t.strictTypes,policy:t.policy,
      replay:t.events,trace:true,debug:true});
    if(after.status!=='ok'||after.trace.length!==t.events.length||after.checks.some(c=>!c.passed))
      throw Error('Patched replay failed or required new events.');
    const before=native?raw.source:source,edited=native?candidate.slice(0,-(source.length-raw.source.length)):candidate;
    return {before,candidate:edited,patch:diff(before,edited),report:{state:'review required',name,
      policy:'Return zero for zero denominator',failure:p,cases:prev.length,preserved,repaired,
      events:t.events.length,output:after.output,checks:after.checks,guarantees:next.guarantees}};
  }
  function stitch(bundle){
    if(bundle?.format!=='IRON-DISTRIBUTED/1'||!Array.isArray(bundle.spans)||!bundle.spans.length||bundle.spans.length>64)
      throw Error('Expected a bounded distributed recording.');
    const data=new Map(),links=new Map(),roots=[],frames=[];
    for(const s of bundle.spans){
      if(typeof s.id!=='string'||!/^[\w.-]{1,100}$/.test(s.id)||data.has(s.id))throw Error('Duplicate or invalid span.');
      data.set(s.id,{...s,run:I.replay(s.tape)});
    }
    for(const s of data.values()){
      if(!s.parent){roots.push(s);continue;}
      const {id,event}=s.parent,parent=data.get(id),e=parent?.tape.events?.[event],key=id+'/'+event;
      if(!Number.isInteger(event)||event<0||e?.request.operation!=='Net.get'||links.has(key)||
        s.run.status!=='ok'||s.run.output.length!==1||e.value!==s.run.output[0]||
        e.request.args[0]!==s.tape.inputs.route)
        throw Error('Inconsistent network link for '+s.id);
      links.set(key,s);
    }
    const seen=new Set();
    function visit(s){
      if(seen.has(s.id))throw Error('Reused span.');
      seen.add(s.id);
      let i=0;
      for(const f of s.run.frames||[]){
        if(f.request){
          const child=links.get(s.id+'/'+i++);
          if(child){frames.push({span:s.id,kind:'send → '+child.id,line:f.line,request:f.request});visit(child);}
          else if(f.request.operation==='Net.get')throw Error('Unlinked network event.');
        }
        frames.push({...f,span:s.id});
      }
      if(i!==s.tape.events.length)throw Error('Trace frame limit or mismatched events.');
    }
    roots.forEach(visit);
    if(seen.size!==data.size)throw Error('Disconnected cycle.');
    return {format:bundle.format,replayed:true,roots:roots.map(s=>s.id),frames,
      spans:Array.from(data.values(),s=>({id:s.id,parent:s.parent,status:s.run.status,output:s.run.output,failurePoint:s.run.failurePoint}))};
  }
  return {propose,stitch};
});
