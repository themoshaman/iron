'use strict';
const test=require('node:test'),A=require('node:assert/strict'),F=require('node:fs'),P=require('node:path'),VM=require('node:vm'),C=require('node:crypto');
const I=require('../src/iron'),L=require('../src/lexer-pass');
function host(){
 const ctx=VM.createContext({});
 for(const f of ['complexity','checks','iron'])VM.runInContext(F.readFileSync(P.join(__dirname,'../src',f+'.js'),'utf8'),ctx);
 return ctx.Iron;
}
const h=host(),json=v=>JSON.parse(JSON.stringify(v));
function receipt(r){A.equal(r.lexPass?.engine,'IRON',JSON.stringify(r));A.equal(r.lexPass.committed,true);A.equal(r.lexPass.validatedAgainst,'host-lexer');A.equal(r.lexPass.sourceSha256,L.source().sha256);}
const keywords=new Set('input let fn gate need else verify guard emit if for in and or not true false use as pub needs kernel edit set mode move ensure'.split(' '));
// Independent host-regex oracle uses raw source; no guest classification code.
function reference(s){
 const re=/\s+|#[^\n]*|\/\/[^\n]*|"(?:[^"\\\r\n]|\\.)*"|[0-9]+|[A-Za-z_]\w*|==|!=|->|\.\.|\.|@|>=|<=|[-+*\/%()[\]{},:;=<>^]/y;
 let line=1,column=1,i=0;const tokens=[];
 while(i<s.length){
  const pos={line,column,offset:i},m=re.exec(s);
  if(!m)return {tokens,error:{code:'LEX',line,column,message:s[i]==='"'?'Unclosed string.':'Unexpected character '+JSON.stringify(s[i])+'.'}};
  const v=m[0],split=v.split('\n');i+=v.length;line+=split.length-1;column=split.length===1?column+v.length:split.at(-1).length+1;
  if(/^\s|^#|^\/\//.test(v))continue;
  const kind=/^\d/.test(v)?'int':v.startsWith('"')?'text':/^[A-Za-z_]/.test(v)&&!keywords.has(v)?'id':'symbol';
  if(tokens.length===16000)return {tokens,error:{code:'LIMIT',line:pos.line,column:pos.column,message:'Too many tokens.'}};
  tokens.push({...pos,kind,value:v});
 }
 tokens.push({line,column,offset:i,value:'<end>',kind:'end'});return {tokens,error:null};
}
const guest=L.source().text;
function rows(s){const r=I.execute(guest,{inputs:L.input(s)});A.equal(r.status,'ok',JSON.stringify({s,error:r.error}));return L.decode(s,r.output[0]);}
test('standalone IRON lexer exact whole grammar, keyword boundaries and UTF-16 coordinates',()=>{
 for(const s of [
  [...keywords].join(' '),[...keywords].map(v=>v+'_').join(' '),
  '0 001 99999999999999999999 a_1 _ _123 x1 aZ z9',
  '== != -> .. . @ >= <= - + * / % ( ) [ ] { } , : ; = < > ^',
  ' \uFEFF\t\r\n\v\f\u00a0\u1680\u2000\u200a\u2028\u2029\u202f\u205f\u3000 emit 1',
  '# comment \r still\u2028 comment\n// another \r comment\n emit "🎵"',
  '"a" "b\\\"c" "\\n" "\\uABCD" "\\x" "" "\u2028" "\u2029" "\u0000" "\ud800"',
  '', '\n\r', 'abcé', 'emit !', 'emit "abc', '"bad\r"', '"bad\n"', '"bad\\\u2028"', '"bad\\\u2029"', '"bad\\\r"', '"bad\\\n"', '"\\', '😀', '\u0085', '\u180e', '\u200b'
 ])A.deepEqual(rows(s),reference(s),JSON.stringify(s));
});
test('normal Node compile commits guest tokens into Parser and preserves exact AST and run behavior',()=>{
 for(const s of [
  'emit 1+2','mode strict fn twice(x:Int[0..4])->Int[0..8]{x*2} emit twice(3)',
  '\uFEFF# header\nlet x=[1,2,3]\n emit [n*2 for n in x if n>1]',
  'use Clock.now as now\n emit now()','let x=[1,2] let y=edit x as z{set z[0]=3;} emit y',
  'emit "𝄞 🎵 \\u263a" // end\r\n emit "other"','verify "eq" {1==1} emit if true {1}else{2}'
 ]){const a=I.execute(s,{handlers:I.simulation()}),b=h.execute(s,{handlers:h.simulation()});A.equal(a.status,'ok',JSON.stringify(a));receipt(a);A.deepEqual(json(a.output),json(b.output),s);A.deepEqual(json(I.parse(s)),json(h.parse(s)),s);const c=I.compile(s);receipt(c);A.deepEqual(json(c.program),json(h.compile(s).program),s);}
});
test('seeded valid and invalid raw source corpus independently compares every lexical row',()=>{
 let x=0xb991ac3d;const rand=n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x%n;};
 const corpus=['a','_', '9','0','emit','if','<','=','!','-','>','.','@','^','[',']','{','}','(',')',',',':',';','%','*','+','/','//','#','\n','\r',' ','\u2028','\uFEFF','"','\\','👁','\ud800','é','\u0085'];
 for(let i=0;i<320;i++){
  let s='';const n=rand(60);
  for(let j=0;j<n;j++)s+=corpus[rand(corpus.length)];
  A.deepEqual(rows(s),reference(s),'fuzz '+i+' '+JSON.stringify(s));
 }
 for(let i=0;i<120;i++){
  const n=rand(999),m=rand(999),s='let x='+n+'\n# note\nemit x+'+m+' // trailing '+i;
  const a=I.execute(s),b=h.execute(s);receipt(a);A.equal(a.status,b.status);A.deepEqual(a.output,json(b.output));
 }
});
test('invalid programs preserve existing lexical, semantic string, range and syntax diagnostics',()=>{
 for(const s of ['emit !','emit "x','emit "a\\z"','emit 9007199254740992','emit 1\nemit "bad\r"','emit 😀','emit [1,','emit false+1','\uFEFF\n emit \u200b','emit 1\n# comment\n@','']){
  const a=I.execute(s),b=h.execute(s);A.equal(a.status,'error',s);A.deepEqual(a.error,json(b.error),s);A.deepEqual(a.output,[]);
 }
});
test('bounded guest handles dense worst-case inputs, long tokens, comments and escapes',()=>{
 for(const s of ['a+'.repeat(96),'a '.repeat(96),'.'.repeat(192),'9'.repeat(192),' '.repeat(192),'#'+'a'.repeat(191),'"'+'a'.repeat(190)+'"','"'+('\\a').repeat(95)+'"','"'+('\\a').repeat(95)+'\\'])A.deepEqual(rows(s),reference(s),s);
 const a=I.execute('emit 1'+' '.repeat(186));receipt(a);A.equal(a.lexPass.utf16Units,192);
 const b=I.execute('emit 1'+' '.repeat(187));A.equal(b.lexPass.engine,'IRON-WASM');A.deepEqual(b.output,[1]);
 A.equal(h.execute('emit 1').lexPass.reason,'browser-host-fallback');receipt(I.session().execute('emit 1'));const session=I.session();A.equal(session.execute('emit 1'+' '.repeat(187)).lexPass.engine,'IRON-WASM');A.equal(session.execute('emit 2'+' '.repeat(187)).lexPass.reason,'warm-incremental-reparse');
 const bad=I.execute(guest,{inputs:{chars:[-1]}});A.notEqual(bad.status,'ok');A.deepEqual(bad.output,[]);
});
test('malformed guest rows and valid-shape token/fault mutations are rejected before runtime',()=>{
 for(const r of [[],[[0,0,0,1,1]],[[1,0,1,1,1]],[[9,0,1,1,1],[0,1,1,1,2]],[[1,0,2,1,1],[0,1,1,1,2]],[[1,0,1,1,1],[0,1,1,0,2]],[[0,1,1,1,2],[0,1,1,1,2]]])
  A.throws(()=>L.decode('1',r),/Malformed|Missing/);
 const real=L.source;
 const bad=real().text.replace('if letter(c) {','if letter(c) {').replace('[if keyword(xs,i,j) {4} else {3},j]','[3,j]');
 A.notEqual(bad,real().text);
 L.source=()=>({text:bad,sha256:C.createHash('sha256').update(bad).digest('hex')});
 try{let calls=0; const a=I.execute('use Clock.now emit now()',{handlers:{'Clock.now':()=>++calls}});A.equal(a.error.code,'LEX_PASS');A.match(a.error.message,/disagrees/);A.equal(calls,0);A.deepEqual(a.output,[]);}
 finally{L.source=real;}
 receipt(I.execute('emit 1'));
 const fault=real().text.replace('if j<0 {[-2,i]}','if j<0 {[-1,i]}');A.notEqual(fault,real().text);
 L.source=()=>({text:fault,sha256:C.createHash('sha256').update(fault).digest('hex')});
 try{A.equal(I.execute('emit "x').error.code,'LEX_PASS');}finally{L.source=real;}
 A.equal(I.execute('emit "x').error.message,'Unclosed string.');
});
test('strict UTF-8 SHA source identity and deterministic cold/warm receipts',()=>{
 A.equal(L.source().sha256,C.createHash('sha256').update(F.readFileSync(P.join(__dirname,'../std/lexer-pass.iron'))).digest('hex'));
 const s='emit 123+456';const a=I.execute(s),b=I.execute(s);receipt(a);A.deepEqual(a.lexPass,b.lexPass);A.deepEqual(a.output,b.output);
});

function wasmRows(s){const r=L.scanWasm(s);A.match(r.moduleSha256,/^[a-f0-9]{64}$/);return L.decode(s,r.rows);}
test('raw guest exact full UTF-16 and token limits, long lexemes and crossed partitions',()=>{
 const cases=[
  'emit 1'+' '.repeat(65530), ' '.repeat(65536), '#'+ 'a'.repeat(65535),
  '//'+ '🎵'.repeat(32767), '9'.repeat(65536), 'A'.repeat(65536),
  '"'+ 'a'.repeat(65534)+'"', '"'+ ('\\a').repeat(32767)+'"',
  '"'+ ('\\a').repeat(32767)+'\\', '"'+ 'a'.repeat(65534)+'\r',
  '+'.repeat(16000)+' '.repeat(49536), '+'.repeat(16001),
  'a '.repeat(16000)+'!', 'a '.repeat(16000)+'# tail',
  'a '.repeat(16000)+'a', '\r\n'.repeat(32768),
  '#'+ 'a'.repeat(32766)+'\n'+ ' '.repeat(32761)+'emit !',
  ' '.repeat(32766)+'"\\\u2028"', ' '.repeat(32766)+'"\\\u2029"',
  ' '.repeat(32766)+'"\u2028\u2029"', ' '.repeat(32766)+'"\\\r"',
  [...keywords].join(' '), [...keywords].map(v=>v+'_').join(' '),
  ' \uFEFF\t\r\n\v\f\u00a0\u1680\u2000\u200a\u2028\u2029\u202f\u205f\u3000 emit 1',
  '# comment \r still\u2028 comment\n// another \r comment\n emit "🎵"',
  '"\\\ud800"','😀','\u0085','\u180e','\u200b',''
 ];
 for(const [i,s] of cases.entries())A.deepEqual(wasmRows(s),reference(s),'wasm row parity case '+i);
 A.throws(()=>L.scanWasm(' '.repeat(65537)),/bounded UTF-16/);
 const valid=I.execute('emit 1'+' '.repeat(65530));A.equal(valid.status,'ok');A.equal(valid.lexPass.engine,'IRON-WASM');A.deepEqual(valid.output,[1]);
 const bad=I.execute('+'.repeat(16001));A.deepEqual(bad.error,{code:'LIMIT',line:1,column:16001,message:'Too many tokens.'});
 A.deepEqual(I.execute(' '.repeat(65537)).error,json(h.execute(' '.repeat(65537)).error));
});
test('raw guest seeded arbitrary UTF-16 row parity',()=>{
 let x=0xf7410953;const rand=n=>{x=(Math.imul(x,1664525)+1013904223)>>>0;return x%n;};
 const alphabet=[...keywords,'a','_','1','?','@','^','*','[',']','//','#','\n','\r','\t','\u2028','\u2029','\uFEFF','"','\\','👁','\ud800','é','\u0085',' '];
 for(let i=0;i<400;i++){
  let s=' '.repeat(rand(2048));for(let j=0,n=rand(1024);j<n;j++)s+=alphabet[rand(alphabet.length)];
  A.deepEqual(wasmRows(s),reference(s),'raw seeded case '+i);
 }
 // Generate 100 entirely tokenizable streams, including many lexemes that
 // cross recursive partition boundaries; random malformed streams above
 // separately exercise early stops.
 const legal=[...keywords,'alpha_1','_','314159','!=','==','->','..','@','^','+','-','*','[',']','"👁"','"\\a"','// tail\r still\n','# comment\u2028 still\n','\r\n','\t','\u2028','\u2029','\uFEFF'];
 for(let i=0;i<100;i++){
  let s='';for(let j=0;j<512;j++)s+=legal[rand(legal.length)]+' ';
  const expected=reference(s);A.equal(expected.error,null);A.deepEqual(wasmRows(s),expected,'valid raw seeded case '+i);
 }
 // Generate the precise ECMAScript whitespace set independently.
 const whitespace=Array.from({length:65536},(_,i)=>String.fromCharCode(i)).filter(c=>/\s/.test(c)).join('');
 A.deepEqual(wasmRows(whitespace+'emit 1'),reference(whitespace+'emit 1'));
});
test('raw guest malformed rows and changed IRON token classes/faults fail closed',()=>{
 A.throws(()=>L.decode('x',[[-3,0,0,1,1]]),/limit/);
 const real=L.wasmSource,s=' '.repeat(200)+'emit 1';
 const alter=(from,to)=>()=>{const orig=real().text;const text=orig.replace(from,to);A.notEqual(text,orig);return {text,sha256:C.createHash('sha256').update(text).digest('hex')};};
 L.wasmSource=alter('if keyword(p,sub(j,p)) {4} else {3}','if keyword(p,sub(j,p)) {3} else {3}');
 try{const r=I.execute(s);A.equal(r.error.code,'LEX_PASS');A.match(r.error.message,/disagrees/);A.deepEqual(r.output,[]);}finally{L.wasmSource=real;}
 L.wasmSource=alter('if ge(j,-1) {fault(-2,p)}','if ge(j,-1) {fault(-1,p)}');
 try{A.equal(I.execute(' '.repeat(200)+'"a').error.code,'LEX_PASS');}finally{L.wasmSource=real;}
 A.equal(I.execute(s).lexPass.engine,'IRON-WASM');
});
test('cold subprocess scans maximal comment, identifier, digit and escaped string lexemes without stack overflow',()=>{
 const {spawnSync}=require('node:child_process');
 for(const expression of ["'#'+'x'.repeat(65535)","'a'.repeat(65536)","'9'.repeat(65536)",'\'"\'+("\\\\a").repeat(32767)+\'"\'']){
  const code="const L=require('./src/lexer-pass');const s="+expression+";const r=L.scanWasm(s);const d=L.decode(s,r.rows);if(d.error||d.tokens.at(-1).offset!==65536)process.exit(2);";
  const r=spawnSync(process.execPath,['-e',code],{cwd:P.join(__dirname,'..'),encoding:'utf8',timeout:10000});
  A.equal(r.status,0,r.stderr);
 }
});
