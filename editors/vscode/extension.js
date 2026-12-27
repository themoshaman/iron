'use strict';
// Development adapter. Runs the same LSP service in-process. No workspace code is executed.
const v=require('vscode');
const fs=require('node:fs'),path=require('node:path');
const server=fs.existsSync(path.join(__dirname,'runtime','src','lsp.js'))?'./runtime/src/lsp':'../../src/lsp';
const {service}=require(server);
const position=p=>new v.Position(p.line,p.character);
const range=r=>new v.Range(position(r.start),position(r.end));
const uri=d=>d.uri.toString();
function activate(ctx){
  const diagnostics=v.languages.createDiagnosticCollection('iron');
  const versions=new Map();
  let answer,id=0;
  const receive=service(m=>{
    if(m.method==='textDocument/publishDiagnostics'){
      const {uri,diagnostics:list}=m.params;
      diagnostics.set(v.Uri.parse(uri),list.map(d=>{
        const x=new v.Diagnostic(range(d.range),d.message,v.DiagnosticSeverity.Error);
        x.source='iron';x.code=d.code;return x;
      }));
    }else answer=m.result;
  });
  function sync(d){
    if(d.languageId!=='iron')return;
    const key=uri(d),version=d.version;
    if(versions.get(key)===version)return;
    const td={uri:key,version};
    if(!versions.has(key))receive({method:'textDocument/didOpen',params:{textDocument:{...td,text:d.getText()}}});
    else receive({method:'textDocument/didChange',params:{textDocument:td,contentChanges:[{text:d.getText()}]}});
    versions.set(key,version);
  }
  function request(method,d,fields={}){
    sync(d);answer=null;
    receive({id:++id,method:'textDocument/'+method,params:{textDocument:{uri:uri(d)},...fields}});
    return answer;
  }
  const close=d=>{
    const key=uri(d);
    if(!versions.delete(key))return;
    receive({method:'textDocument/didClose',params:{textDocument:{uri:key}}});
    diagnostics.delete(d.uri);
  };
  ctx.subscriptions.push(diagnostics,v.workspace.onDidOpenTextDocument(sync),v.workspace.onDidCloseTextDocument(close),
    v.workspace.onDidChangeTextDocument(e=>sync(e.document)),
    v.languages.registerInlayHintsProvider('iron',{provideInlayHints(d,r){
      return (request('inlayHint',d,{range:r})||[]).map(h=>new v.InlayHint(position(h.position),h.label));
    }}),
    v.languages.registerHoverProvider('iron',{provideHover(d,p){
      const h=request('hover',d,{position:p});return h?new v.Hover(h.contents.value):undefined;
    }}),
    v.commands.registerCommand('iron.applyReviewedFix',async spec=>{
      // A delayed Quick Fix cannot edit a changed document. Only accept the exact
      // version and source used by the trusted server to derive this correction.
      const doc=v.workspace.textDocuments.find(d=>uri(d)===spec.uri);
      if(!doc||doc.version!==spec.version||doc.getText()!==spec.source){
        v.window.showWarningMessage('IRON Quick Fix expired after an edit. Request Quick Fix again.');return false;
      }
      const fresh=request('codeAction',doc,{range:spec.range})||[];
      const a=fresh.find(x=>x.title===spec.title&&JSON.stringify(x.edit.documentChanges)===JSON.stringify(spec.changes));
      if(!a)return false;
      const edit=new v.WorkspaceEdit();
      for(const change of a.edit.documentChanges)for(const e of change.edits)edit.replace(doc.uri,range(e.range),e.newText);
      return v.workspace.applyEdit(edit);
    }),
    v.languages.registerCodeActionsProvider('iron',{provideCodeActions(d,r){
      return (request('codeAction',d,{range:r})||[]).map(a=>{
        const action=new v.CodeAction(a.title,v.CodeActionKind.QuickFix);
        action.command={title:a.title,command:'iron.applyReviewedFix',arguments:[
          {uri:uri(d),version:d.version,source:d.getText(),range:r,title:a.title,changes:a.edit.documentChanges}]};
        return action;
      });
    }}),
    v.languages.registerDocumentFormattingEditProvider('iron',{provideDocumentFormattingEdits(d){
      return (request('formatting',d)||[]).map(e=>v.TextEdit.replace(range(e.range),e.newText));
    }}));
  v.workspace.textDocuments.forEach(sync);
}
module.exports={activate};
