'use strict';
// Stdio JSON-RPC. Content-Length is a byte count, positions use UTF-16 code units.
const Iron=require('./iron'),{format}=require('./tooling'),{hint}=require('./dx-foundry');
const fs=require('node:fs'),path=require('node:path'),{fileURLToPath}=require('node:url');
const pos=p=>({line:p.line-1,character:p.column-1});
const compare=(a,b)=>a.line-b.line || a.character-b.character;
function at(s,index){const before=s.slice(0,index).split('\n');return {line:before.length-1,character:before.at(-1).length};}
function offset(s,p){
  if(!Number.isInteger(p.line)||!Number.isInteger(p.character)||p.line<0||p.character<0)throw Error('Invalid position');
  let i=0;
  for(let j=0;j<p.line;j++){i=s.indexOf('\n',i)+1;if(!i)throw Error('Invalid line');}
  const end=s.indexOf('\n',i);
  if(i+p.character>(end<0?s.length:end))throw Error('Position after line end');
  return i+p.character;
}
function hintRows(r){
  const result=[],todo=r.program.slice();
  const hint=(p,label)=>result.push({position:{...pos(p),character:p.column-1+p.value.length},label:'  '+label,paddingLeft:true});
  while(todo.length){
    const n=todo.pop();
    if(n.kind==='fn' && !n.needs) hint(n.pos,r.effects[n.name].length?'needs { '+r.effects[n.name].join(', ')+' }':'pure');
    if(n.kind==='edit') hint(n.loan,'exclusive edit');
    if(n.kind==='let'&&n.moved)hint(n.moved,'consumed');
    for(const x of Object.values(n))if(x && typeof x==='object')todo.push(x);
  }
  return result.sort((a,b)=>compare(a.position,b.position));
}
function service(send) {
  const docs=new Map();
  let shutdown=false;
  function check(d){
    let program,source=d.src,packageIssue=null;
    // Saved package entries use the exact read-only verified lock graph, as
    // CLI check does. No network fetch, lock rewrite, or unsaved graph
    // substitution. Unknown package symbols in an unsaved document cannot
    // truthfully be diagnosed by a standalone typecheck.
    let dir,file;
    try { file=fileURLToPath(d.uri); dir=path.dirname(file); } catch {}
    if(dir&&fs.existsSync(path.join(dir,'iron.json'))){
      try{
        const graph=require('./pkg').check(dir);
        if(path.resolve(file)!==graph.entry)
          packageIssue={code:'PACKAGE_ENTRY',message:'Package diagnostics require the manifest entry file.'};
        else if(d.src!==graph.source.slice(0,graph.ceilings[0].end))
          packageIssue={code:'PACKAGE_UNSAVED',message:'Package type/effect diagnostics deferred: editor changes do not match the verified saved entry. Save and verify the lock before checking the graph.'};
        else source=graph.source;
      }catch(e){
        const relative=e.info?.file;
        // Package resolver's source mapping is relative to the package root;
        // never place a dependency error on a synthetic line in this editor.
        const detail=(relative?relative+':'+e.info.line+':'+e.info.column+' ': '')+e.message;
        packageIssue={code:'PACKAGE_LOCK',message:'Package diagnostics deferred: '+detail+' (run iron pkg verify on the saved graph).'};
      }
    }
    let r;
    if(packageIssue){
      // Continue reporting genuine syntax failures in the open document,
      // but never pretend a standalone name/type lookup checked its graph.
      try { Iron.parse(d.src); r={}; } catch(e){r={error:e.info||{code:'SYNTAX',line:1,column:1,message:e.message}};}
    } else r=d.engine.execute(source,{mode:'check',inspect:tree=>{program=tree;}});
    d.error=r.error;
    const last=at(d.src,d.src.length);
    d.hints=r.error||packageIssue?[]:hintRows({program,effects:r.effects}).filter(h=>compare(h.position,last)<=0);
    const diagnostics=[];
    if(packageIssue)diagnostics.push({range:{start:{line:0,character:0},end:{line:0,character:0}},severity:packageIssue.code==='PACKAGE_LOCK'?1:2,source:'iron',...packageIssue});
    if(r.error) {
      let start=pos(r.error),end={...start,character:start.character+1};
      if(compare(start,last)>0){start={line:0,character:0};end=start;}
      else if(offset(d.src,start)>=d.src.length)end.character--;
      diagnostics.push({range:{start,end},severity:1,source:'iron',code:r.error.code,message:r.error.message+(hint(r.error)?'\nTip: '+hint(r.error):'')});
    }
    d.diagnostics=diagnostics;
    send({jsonrpc:'2.0',method:'textDocument/publishDiagnostics',params:{uri:d.uri,version:d.version,diagnostics}});
  }
  function handle(m){
    const {method,params:p={}}=m,td=p.textDocument||{},d=docs.get(td.uri);
    if(method==='exit'){process.exitCode=shutdown?0:1;process.stdin.pause();return;}
    if(shutdown)throw Error('Server has shut down.');
    switch(method){
      case 'initialize':return {serverInfo:{name:'IRON',version:Iron.version},capabilities:{
        positionEncoding:'utf-16',textDocumentSync:{openClose:true,change:2},
        hoverProvider:true,inlayHintProvider:true,documentFormattingProvider:true,
        codeActionProvider:{codeActionKinds:['quickfix']}}};
      case 'initialized':case '$/cancelRequest':return;
      case 'shutdown':shutdown=true;return null;
      case 'textDocument/didOpen':{
        const item={uri:td.uri,src:td.text,version:td.version,engine:Iron.session()};
        docs.set(td.uri,item);check(item);return;
      }
      case 'textDocument/didClose':
        docs.delete(td.uri);send({jsonrpc:'2.0',method:'textDocument/publishDiagnostics',params:{uri:td.uri,diagnostics:[]}});return;
      case 'textDocument/didChange':{
        if(!d||td.version<=d.version)return;
        let next=d.src;
        for(const edit of p.contentChanges){
          if(!edit.range)next=edit.text;
          else {const a=offset(next,edit.range.start),b=offset(next,edit.range.end);
            if(a>b)throw Error('Inverted range');
            next=next.slice(0,a)+edit.text+next.slice(b);}
        }
        d.src=next;d.version=td.version;check(d);return;
      }
      case 'textDocument/inlayHint':return (d?.hints||[]).filter(h=>!p.range ||
        (compare(h.position,p.range.start)>=0&&compare(h.position,p.range.end)<0));
      case 'textDocument/hover':{
        const hints=d?.hints.filter(h=>h.position.line===p.position.line);
        return hints?.length?{contents:{kind:'plaintext',value:hints.map(h=>h.label.trim()).join(' · ')}}:null;
      }
      case 'textDocument/codeAction':{
        const fix=d?.error?.fix;
        if(!fix || (p.range&&(d.error.line-1<p.range.start.line||d.error.line-1>p.range.end.line)))return [];
        try {Iron.patch(d.src,fix);} catch {return [];}
        return [{title:'IRON '+fix.kind+' → '+fix.text.trim(),kind:'quickfix',diagnostics:d.diagnostics,
          isPreferred:false,edit:{documentChanges:[{textDocument:{uri:d.uri,version:d.version},edits:[
            {range:{start:at(d.src,fix.start),end:at(d.src,fix.end)},newText:fix.text}]}]}}];
      }
      case 'textDocument/formatting':return d?[{range:{start:at(d.src,0),end:at(d.src,d.src.length)},newText:format(d.src)}]:[];
      default:throw Object.assign(Error('Unknown request '+method),{code:-32601});
    }
  }
  return m=>{
    try {const result=handle(m);if(Object.hasOwn(m,'id'))send({jsonrpc:'2.0',id:m.id,result:result??null});}
    catch(e){if(Object.hasOwn(m,'id'))send({jsonrpc:'2.0',id:m.id,error:{code:typeof e.code==='number'?e.code:-32602,message:e.message}});}
  };
}
function start(){
  const receive=service(msg=>{
    const body=JSON.stringify(msg);
    process.stdout.write('Content-Length: '+Buffer.byteLength(body)+'\r\n\r\n'+body);
  });
  let data=Buffer.alloc(0);
  process.stdin.on('data',chunk=>{
    data=Buffer.concat([data,chunk]);
    while(data.length){
      const end=data.indexOf('\r\n\r\n');
      if(end<0&&data.length<=8192)return;
      const head=data.toString('ascii',0,end),length=/^Content-Length:\s*(\d+)\s*$/mi.exec(head);
      if(end<0||!length||+length[1]>2000000) {process.exitCode=2;process.stdin.destroy();return;}
      const n=+length[1];
      if(data.length<end+4+n)return;
      const body=data.toString('utf8',end+4,end+4+n);data=data.subarray(end+4+n);
      try{receive(JSON.parse(body));}catch{process.exitCode=2;process.stdin.destroy();return;}
    }
  });
}
module.exports={start,service};
