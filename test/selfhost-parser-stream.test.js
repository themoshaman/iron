'use strict';
const test=require('node:test'),A=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path'),C=require('node:crypto');
const I=require('../src/iron'),P=require('../src/parser-pass');
const root=path.resolve(__dirname,'..');
function host(){const c=vm.createContext({});for(const f of ['complexity','checks','iron'])vm.runInContext(fs.readFileSync(path.join(root,'src',f+'.js'),'utf8'),c);return c.Iron;}
const clean=x=>JSON.parse(JSON.stringify(x));
function stream(s){const c=I.compile(s),p=c.parserPass;A.equal(p.engine,'IRON');A.equal(p.committed,true);A.equal(p.streamed,true);A.equal(p.windows,p.declarations);A.equal(p.validatedAgainst,'host-parser');A.equal(p.sourceSha256,P.source().sha256);return c;}
test('streamed declarations reach both exact public source and token bounds, and preserve every independent AST node',()=>{
 const n=2665,body='let x0=0\n'+Array.from({length:n},(_,i)=>'let x'+(i+1)+'=x'+i+'+1').join('\n')+'\nemit x'+n+' emit 0 emit 0';
 const source=body+' '.repeat(I.limits.source-body.length);
 const c=stream(source),h=host().compile(source);
 A.equal(source.length,65536);A.equal(c.parserPass.tokens,16001);A.equal(c.parserPass.declarations,2669);
 A.deepEqual(clean(c.program),clean(h.program));A.deepEqual(I.execute(source).output,[2665,0,0]);
 A.equal(I.execute(body+';').error.code,'LIMIT');A.equal(I.execute(source+' ').error.code,'LIMIT');
});
test('wide flat expression, list, grouped forms and large block use 95-token declaration envelope; explicit resource/grammar fallback',()=>{
 const cases=[
 ['emit '+Array(24).fill('1').join('+'),[24]],
 ['emit '+Array(47).fill('1').join('+'),[47]],
 ['emit ['+Array(46).fill('1').join(',')+']',[Array(46).fill(1)]],
 ['emit '+'('.repeat(45)+'1'+')'.repeat(45),[1]],
 ['fn f()->Int{'+Array.from({length:15},(_,i)=>'let x'+i+'='+i).join(' ')+' x14} emit f()',[14]]
 ];
 const old=host();for(const [s,out] of cases){const c=stream(s);A.deepEqual(clean(c.program),clean(old.compile(s).program));A.deepEqual(I.execute(s).output,out);}
 const wide=I.execute('emit '+Array(48).fill('1').join('+'));A.equal(wide.status,'ok');A.equal(wide.parserPass.engine,'IRON');A.equal(wide.parserPass.largeWindows,1);A.deepEqual(wide.output,[48]);
 const deep=I.execute('emit '+'-'.repeat(93)+'1');A.equal(deep.status,'ok');A.equal(deep.parserPass.reason,'guest-declaration-resource-limit');A.deepEqual(deep.output,[-1]);
 const annotation=I.execute('@max_time(100) fn f()->Int{1} emit f()');A.equal(annotation.parserPass.engine,'IRON');A.equal(annotation.parserPass.committed,true);
});
test('isolated guest windows do not accumulate recursion from earlier declarations and preserve source positions at cuts',()=>{
 const old=host(),s=Array(24).fill('emit 1').join(' ; # note\r\n')+' ; emit '+'-'.repeat(45)+'1';
 const c=stream(s);A.equal(c.parserPass.declarations,25);A.deepEqual(clean(c.program),clean(old.compile(s).program));A.deepEqual(I.execute(s).output,[...Array(24).fill(1),-1]);
 const cut='let x=1\n'+Array(30).fill('emit x+2*3;').join('\n')+'\n# 🎵\r\nemit x';
 const r=stream(cut);A.deepEqual(clean(r.program),clean(old.compile(cut).program));A.deepEqual(I.execute(cut).output,[...Array(30).fill(7),1]);
});
test('streamed guest boundaries and precedence mutations cannot commit an AST or reach Clock effect',()=>{
 const old=P.source,base=old().text,controls=[
 ['if t in ["+","-"] {5}','if t in ["+","-"] {6}'],
 ['else {[[j]]+tail(r)+[[30,0,j]]}','else {[[j-1]]+tail(r)+[[30,0,j-1]]}']
 ];
 const src='use Clock.now '+Array(20).fill('emit 1;').join(' ')+' emit now()+2*3';
 for(const [a,b] of controls){const text=base.replace(a,b);A.notEqual(text,base);P.source=()=>({text,sha256:C.createHash('sha256').update(text).digest('hex')});try{let effects=0;const r=I.execute(src,{handlers:{'Clock.now':()=>++effects}});A.equal(r.error.code,'PARSE_PASS');A.equal(effects,0);A.deepEqual(r.output,[]);}finally{P.source=old;}}
 const good=I.execute(src,{handlers:{'Clock.now':()=>4}});A.equal(good.status,'ok');A.equal(good.output.at(-1),10);
});
test('independent seeded streamed grammar preserves exact AST and execution across mixed syntax and window cuts',()=>{
 const old=host();let seed=0x71a3bde0;const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 for(let i=0;i<64;i++){
  const x=rnd(11),y=rnd(7);
  const s='fn f(x:Int)->Int{if x>0{x+1}else{0}} let a=['+x+','+y+'] let b=edit a as w{set w[0]='+y+'} '+Array(8+i%7).fill('emit [f(z) for z in b if z>=0];').join(' ');
  const a=stream(s),b=old.compile(s);A.deepEqual(clean(a.program),clean(b.program));A.deepEqual(I.execute(s).output,clean(old.execute(s).output));
 }
});

function nestedList(target,prefix='emit ',suffix=''){
 // Balanced groups avoid confusing the host expression-depth ceiling with
 // declaration token capacity. Use the independent host parser only to
 // construct an exact-size test fixture, not for guest cuts.
 const groups=14,make=n=>'['+Array.from({length:groups},(_,i)=>'['+Array(Math.floor(n/groups)+(i<n%groups?1:0)).fill(String(i%9)).join(',')+']').join(',')+']';
 let n=Math.floor((target-30)/2),s=prefix+make(n)+suffix;
 while(I.parse(s)[0].tokenCount>target){s=prefix+make(--n)+suffix;}
 while(I.parse(s)[0].tokenCount+2<=target){s=prefix+make(++n)+suffix;}
 if(I.parse(s)[0].tokenCount===target-1)s+=';';
 A.equal(I.parse(s)[0].tokenCount,target);return s;
}
test('general large declaration profile commits exact ordinary 94/95/96 and 927/928/929 tokens independently of source identity',()=>{
 const old=host(),samples=[
 ...[94,95,96].map(n=>['emit ['+Array(Math.floor((n-2)/2)).fill('1').join(',')+']'+(n%2?';':''),n]),
 ...[927,928,929,1023,1024].map(n=>[nestedList(n),n])
 ];
 for(const [s,n] of samples){
  const a=I.compile(s),b=old.compile(s);A.equal(I.parse(s)[0].tokenCount,n);A.deepEqual(clean(a.program),clean(b.program));
  const r=I.execute(s);A.equal(r.status,'ok');A.deepEqual(r.output,clean(old.execute(s).output));
  if(n>1023){A.equal(a.parserPass.engine,'host');A.equal(a.parserPass.reason,'outside-guest-token-bound');continue;}
  A.equal(a.parserPass.engine,'IRON');A.equal(a.parserPass.committed,true);
  if(n>95){A.equal(a.parserPass.largeWindows,1);A.equal(a.parserPass.windowTokens,1024);A.equal(a.parserPass.compilerDataBudget,3000000);A.equal(a.parserPass.largeSourceSha256,P.largeSource().sha256);A.ok(a.parserPass.peakLargeWindowData<=3000000);}
  else {A.equal(a.parserPass.largeWindows,undefined);A.equal(a.parserPass.windowTokens,96);}
 }
 const f=nestedList(928,'fn original()->[[Int]]{','}'),g=f.replace('original','renamed');
 const one=f+' fn tiny()->Int{7} emit original() emit tiny()',two='fn tiny()->Int{7} '+g+' emit tiny() emit renamed()';
 for(const s of [one,two]){const a=I.compile(s),b=old.compile(s);A.equal(a.parserPass.largeWindows,1);A.equal(a.parserPass.windows,4);A.deepEqual(clean(a.program),clean(b.program));A.deepEqual(I.execute(s).output,clean(old.execute(s).output));}
 const deep=I.execute('emit '+'-'.repeat(94)+'1');A.equal(deep.status,'ok');A.equal(deep.parserPass.reason,'guest-declaration-resource-limit');
});
test('actual compiler declarations use general large profile while ordinary parser execution retains original runtime limit',()=>{
 A.equal(I.limits.data,1000000);A.equal(I.limits.depth,100);A.equal(I.limits.steps,500000);
 for(const f of ['std/portable-ir.iron','std/parser-pass.iron','std/type-pass.iron','std/lexer-pass.iron']){
  const source=fs.readFileSync(path.join(root,f),'utf8'),a=I.compile(source);A.equal(a.parserPass.engine,'IRON',f);A.ok(a.parserPass.largeWindows>0,f);A.ok(a.parserPass.peakLargeWindowData<=3000000,f);
 }
 const L=require('../src/lexer-pass'),s=nestedList(928),tokens=L.decode(s,L.scanWasm(s).rows).tokens,normal=I.execute(P.largeSource().text,{inputs:{...P.input(tokens),stream:true,lastWindow:true}});
 A.equal(normal.status,'error');A.equal(normal.error.code,'LIMIT');A.deepEqual(normal.output,[]);
});
test('wide grammar result mutations never commit an AST or execute Clock effects',()=>{
 const original=P.source,base=original().text,text=base.replace('if t in ["+","-"] {5}','if t in ["+","-"] {6}');
 const source='use Clock.now emit ['+['[now()+2*3,1]',...Array(16).fill('[1+2*3,1]')].join(',')+']';
 A.ok(I.parse(source)[1].tokenCount>95);A.notEqual(text,base);
 P.source=()=>({text,sha256:C.createHash('sha256').update(text).digest('hex')});
 try{let effects=0;const r=I.execute(source,{handlers:{'Clock.now':()=>++effects}});A.equal(r.error.code,'PARSE_PASS');A.equal(effects,0);A.deepEqual(r.output,[]);}finally{P.source=original;}
 const r=I.execute(source,{handlers:{'Clock.now':()=>4}});A.equal(r.status,'ok');A.equal(r.parserPass.largeWindows,1);A.deepEqual(r.output[0][0],[10,1]);
});

test('budget annotations remain exact through a 928-token ordinary streamed declaration and mixed declaration windows',()=>{
 const old=host(),large=nestedList(928,'@no_blocking_io @max_alloc(15) fn annotated()->[[Int]]{','}');
 const s='@no_blocking_io fn tiny()->Int{7} '+large+' emit tiny() emit annotated()';
 const a=I.compile(s),b=old.compile(s);A.equal(a.parserPass.engine,'IRON');A.equal(a.parserPass.largeWindows,1);A.deepEqual(clean(a.program),clean(b.program));
 A.deepEqual(a.program.find(d=>d.name==='annotated').budgets,{no_blocking_io:true,max_alloc:15});A.deepEqual(I.execute(s).output,clean(old.execute(s).output));
});
