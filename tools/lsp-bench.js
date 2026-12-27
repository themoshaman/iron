'use strict';
const {spawn}=require('node:child_process'),path=require('node:path'),assert=require('node:assert/strict');
const server=spawn(process.execPath,[path.resolve(__dirname,'../iron.js'),'lsp'],{stdio:['pipe','pipe','inherit']});
let buffer=Buffer.alloc(0),pending,seq=0;
server.stdout.on('data',chunk=>{
  buffer=Buffer.concat([buffer,chunk]);
  while(buffer.length){
    const i=buffer.indexOf('\r\n\r\n');if(i<0)return;
    const bytes=Number(buffer.toString('ascii',0,i).split(':')[1]);
    if(buffer.length<i+4+bytes)return;
    const m=JSON.parse(buffer.toString('utf8',i+4,i+4+bytes));
    buffer=buffer.subarray(i+4+bytes);const done=pending;pending=null;done(m);
  }
});
function send(method,params,request=true){
  const body=JSON.stringify({jsonrpc:'2.0',method,params,...(request?{id:++seq}:{})});
  server.stdin.write('Content-Length: '+Buffer.byteLength(body)+'\r\n\r\n'+body);
}
function rpc(method,params,request=true){
  return new Promise((ok,no)=>{
    const timeout=setTimeout(()=>no(Error('timeout '+method)),10000);
    pending=m=>{clearTimeout(timeout);if(m.error)no(Error(m.error.message));else ok(request?m.result:m.params);};
    send(method,params,request);
  });
}
async function run(){
  const init=await rpc('initialize',{capabilities:{}});
  assert.equal(init.capabilities.positionEncoding,'utf-16');
  send('initialized',{},false);
  const uri='file:///iron-benchmark.iron',textDocument={uri};
  const count=300,lines=Array.from({length:count},(_,i)=>'fn item'+i+'(x:Int)->Int { x * '+i+' + 1 }');
  lines.push('use Clock.now','fn stamp()->Int { now() }','# UTF-16 🪐','emit item1(10)');
  let start=performance.now();
  let d=await rpc('textDocument/didOpen',{textDocument:{uri,languageId:'iron',version:1,text:lines.join('\n')}},false);
  const cold=performance.now()-start;
  assert.deepEqual(d.diagnostics,[]);
  const elapsed=[],loc={line:123,character:lines[123].length-3};
  const edit={start:loc,end:{...loc,character:loc.character+1}};
  for(let i=0;i<60;i++){
    start=performance.now();
    d=await rpc('textDocument/didChange',{textDocument:{uri,version:i+2},contentChanges:[{range:edit,text:String(1+(i+1)%8)}]},false);
    elapsed.push(performance.now()-start);
    assert.equal(d.version,i+2);assert.deepEqual(d.diagnostics,[]);
  }
  const hints=await rpc('textDocument/inlayHint',{textDocument,range:{start:{line:300,character:0},end:{line:302,character:0}}});
  assert.match(hints[0].label,/Clock/);
  const bad='use Clock.now\npub fn read() -> Int { now() }';
  const update=async(v,text)=>rpc('textDocument/didChange',{textDocument:{uri,version:v},contentChanges:[{text}]},false);
  d=await update(100,bad);
  assert.equal(d.diagnostics[0].code,'EFFECT');
  const fixes=await rpc('textDocument/codeAction',{textDocument,range:d.diagnostics[0].range,context:{diagnostics:d.diagnostics}});
  const doc=fixes[0].edit.documentChanges[0];
  assert.equal(doc.textDocument.version,100);
  const e=doc.edits[0],q=bad.split('\n');
  q[1]=q[1].slice(0,e.range.start.character)+e.newText+q[1].slice(e.range.end.character);
  d=await update(101,q.join('\n'));assert.deepEqual(d.diagnostics,[]);
  d=await update(102,'let xs=[2] let ys=edit xs as b { set b[0]=3 } let done=move ys emit done');
  const loans=await rpc('textDocument/inlayHint',{textDocument});
  assert.equal(loans.length,2);
  await rpc('shutdown',{});send('exit',{},false);server.stdin.end();
  elapsed.sort((a,b)=>a-b);
  const rounded=x=>+x.toFixed(2);
  console.log(JSON.stringify({runtime:process.version,platform:process.platform,functions:301,edits:60,
    operation:'Pipe write of one-character ranged edit to receipt of published diagnostics. Warm server. Excludes editor rendering.',
    cold_open_ms:rounded(cold),median_ms:rounded((elapsed[29]+elapsed[30])/2),p95_ms:rounded(elapsed[56]),max_ms:rounded(elapsed[59]),
    over_50_ms:elapsed.filter(v=>v>=50).length,checks:['effect hint','versioned edit','recheck','edit and move hints']},null,2));
}
run().catch(e=>{console.error(e);server.kill();process.exitCode=1;});
