'use strict';
const fs=require('node:fs'),path=require('node:path'),Iron=require('./iron');
function pass(name,inputs){
  const source=fs.readFileSync(path.join(__dirname,'../std/'+name+'.iron'),'utf8');
  const r=Iron.execute(source,{inputs});
  if(r.status!=='ok') throw new Error('IRON '+name+' failed: '+r.error?.message);
  return r.output;
}
// Serialize one function at a time. Indexes refer to preorder expression nodes.
function astPass(f){
  const tags=[],names=[],startsAt=[],endsAt=[],bindings=[],positions=[];
  function put(t,n,pos){
    const i=tags.length;tags.push(t);names.push(n||'');startsAt.push(0);endsAt.push(0);positions.push(pos);return i;
  }
  function visit(node){
    if(node.kind==='block'){
      const local=[];
      for(const b of node.lets){
        const i=put('let',b.name,b.pos);local.push(i);bindings.push(i);
        visit(b.expr);startsAt[i]=tags.length;
      }
      visit(node.result);
      for(const i of local)endsAt[i]=tags.length;
      return;
    }
    if(node.kind==='var'||node.kind==='edit')put('read',node.name||node.original.value,node.pos);
    else put(node.kind,node.name,node.pos);
    for(const key of ['cond','yes','no','left','right','from','body','arg'])if(node[key])visit(node[key]);
    for(const a of node.args||node.items||[])visit(a);
    for(const w of node.writes||[]){visit(w.index);visit(w.expr);}
  }
  visit(f.body);
  if(!bindings.length)return [];
  if(tags.length>4096||tags.length*bindings.length>12500)
    return [{line:f.pos.line,code:'LINT_LIMIT',message:'Local use scan exceeds the AST pass budget.'}];
  const [unused]=pass('ast',{tags,names,startsAt,endsAt,bindings});
  return unused.map(i=>({line:positions[i].line,code:'UNUSED_LOCAL',message:'Unused local '+names[i]+'. Keep any required effects.'}));
}
function lint(src){
  const {program,effects}=Iron.compile(src);
  const names=[],calls=[],exported=[],inputs=[],reads=[];
  for(const d of program){
    if(d.kind==='input') inputs.push(d.name);
    if(d.kind==='fn'||d.kind==='gate') names.push(d.name);
    if(d.exported) exported.push(d.name);
  }
  const todo=program.slice();
  while(todo.length){
    const n=todo.pop();
    if(n.kind==='call')calls.push(n.name);
    if(n.kind==='var')reads.push(n.name);
    if(n.kind==='edit')reads.push(n.original.value);
    for(const v of Object.values(n)) if(v && typeof v==='object')todo.push(v);
  }
  const count=k=>program.filter(d=>d.kind===k).length;
  const [dead,ignored,policy]=pass('lint',{names,calls,exported,inputs,reads,
    checks:count('verify'),guards:count('guard'),emits:count('emit'),effects:Object.values(effects).flat().length+count('use')});
  const warnings=program.filter(d=>d.kind==='fn').flatMap(astPass);
  for(const d of program) {
    const unused=d.kind==='input'?ignored:dead;
    if(['fn','gate','input'].includes(d.kind)&&unused.includes(d.name))
      warnings.push({line:d.pos.line,code:'UNUSED',message:'Unused '+d.kind+' '+d.name+'.'});
  }
  for(const message of policy)warnings.push({line:1,code:'POLICY',message});
  return warnings;
}
function format(src) {
  const lines=src.replace(/\r\n/g,'\n').split('\n');
  // Keep the IRON-authored normalization pass within its list, step and
  // output budgets. A blank line's keep decision depends on only its
  // immediate predecessor's trimmed content and whether a successor exists.
  // Carry that exact boundary information into each independent chunk.
  const out=[];
  let previousNonempty=false;
  for(let i=0;i<lines.length;){
    let end=i,chars=0;
    while(end<lines.length&&end-i<512&&(end===i||chars+lines[end].length<=32768)){
      chars+=lines[end++].length;
    }
    const chunk=lines.slice(i,end);
    out.push(...pass('format',{lines:chunk,previousNonempty,hasNext:end<lines.length})[0]);
    previousNonempty=chunk.at(-1).trimEnd().length>0;
    i=end;
  }
  return out.join('\n').trimEnd()+'\n';
}
module.exports={format,lint};
