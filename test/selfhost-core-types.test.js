'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto'),path=require('node:path');
const I=require('../src/iron'),T=require('../src/type-pass');
function receipt(r){assert.equal(r.typePass?.engine,'IRON',JSON.stringify(r));assert.equal(r.typePass.committed,true);assert.equal(r.typePass.validatedAgainst,'host-type-checker');assert.equal(r.typePass.sourceSha256,T.source().sha256);assert.ok(r.typePass.typedNodes>0);}
function browser(){const ctx=vm.createContext({});for(const f of ['complexity','checks','iron'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../src',f+'.js'),'utf8'),ctx);return ctx.Iron;}
test('actual compile adopts guest scalar, list, comprehension and local-block types',()=>{
 const src='fn positive(n:Int)->Bool{n>0}\nlet xs:[Int]=[]\nlet y=[[1,2],[3]]+[[4]]\nemit [x+1 for x in xs+[1,2,3] if x in [1,3]]\nemit if positive(4){let a=y a}else{[[0]]}\nemit "x"+"y"';
 const r=I.execute(src);assert.equal(r.status,'ok');receipt(r);assert.deepEqual(r.output,[[2,4],[[1,2],[3],[4]],'xy']);assert.ok(r.typePass.boundaryLeaves>0);assert.ok(r.typePass.signatureCalls>0);
 const c=I.compile(src);receipt(c);assert.equal(c.program[3].expr.type,'[Int]');assert.equal(c.program[4].expr.type,'[[Int]]');
});
test('all supported guest operators match independent browser-host type judgments and output',()=>{
 const host=browser();
 const expressions=['1+2','1-2','2*2','9/2','9%2','-3','not false','true and false','true or false','1==2','1!=2','1<2','1<=2','1>2','1>=2','"a"+"b"','"a"=="b"','true!=false','1 in [1,2]','[1]+[2]','[[1]]+[[2]]','if true{[1]}else{[0]}','[x+2 for x in [1,2]]','[x>1 for x in [1,2] if x<3]'];
 for(const expr of expressions){const src='emit '+expr,r=I.execute(src),h=host.execute(src);receipt(r);assert.equal(r.status,h.status,expr);assert.equal(JSON.stringify(r.output),JSON.stringify(h.output),expr);}
});
test('standalone pure guest rejects malformed tapes and infers nested lists',()=>{
 const src=T.source().text;
 for(const [operators,arities,leaves,signatures,expected] of [
 [['leaf','leaf','list'],[0,0,2],[1,1,0],[[],[],[]],[1,1,9]],
 [['leaf','list','list'],[0,1,1],[2,0,0],[[],[],[]],[2,10,18]],
 [['leaf','leaf','list'],[0,0,2],[1,2,0],[[],[],[]],null],
 [['leaf','neg'],[0,2],[1,0],[[],[]],null],
 [['leaf','unknown'],[0,1],[1,0],[[],[]],null],
 [['leaf','leaf'],[0,0],[1,2],[[],[]],null],
 [['leaf','list'],[0,-1],[1,0],[[],[]],null],
 [['leaf'],[0],[8],[[]],null],
 [['leaf','leaf','call'],[0,0,2],[17,1,0],[[],[],[-2,1,-4]],[17,1,9]],
 [['leaf','call'],[0,1],[9,0],[[],[-3,-3]],[9,9]],
 [['leaf','call'],[0,1],[17,0],[[],[-3,-3]],null],
 [['leaf','call'],[0,1],[2,0],[[],[1,1]],null],
 [['call'],[0],[0],[[1]],[1]]]){
 const r=I.execute(src,{inputs:{operators,arities,leaves,signatures}});
 if(expected){assert.equal(r.status,'ok',JSON.stringify(r));assert.deepEqual(r.output,[expected]);}
 else {assert.notEqual(r.status,'ok',JSON.stringify(r));assert.deepEqual(r.output,[]);}
 }
});
test('actual generic and imported call signatures are checked in the guest from resolution data',()=>{
 const src='use Clock.now fn f(x:[Int])->Int{at(x,0)} fn g()->Int{f(unique([2,2]))} emit g()+now() emit at([[3]],0) emit str(true) emit len([[1]])';
 const r=I.execute(src,{handlers:I.simulation()});receipt(r);assert.ok(r.typePass.signatureCalls>=8);assert.deepEqual(r.output,[1700000000002,[3],"true",1]);
});
test('mutated valid-length guest vector is withheld before runtime effects',()=>{
 const original=T.source;const text=original().text.replace('emit types','emit [2 for i in range(0,len(operators))]');
 assert.notEqual(text,original().text);T.source=()=>({text,sha256:crypto.createHash('sha256').update(text).digest('hex')});
 try{let called=0;const r=I.execute('use Clock.now emit now()+1',{handlers:{'Clock.now':()=>++called}});assert.equal(r.error.code,'TYPE_PASS');assert.match(r.error.message,/disagrees/);assert.equal(called,0);assert.deepEqual(r.output,[]);}
 finally{T.source=original;}
 receipt(I.execute('emit 1+2'));
});
test('invalid source retains host diagnostics and no guest commits',()=>{
 const host=browser();
 for(const expr of ['true+1','1 in [false]','if 1{2}else{3}','[1,true]','false*true','1==true']){
 const r=I.execute('emit '+expr),h=host.execute('emit '+expr);assert.equal(r.status,'error');assert.equal(JSON.stringify(r.error),JSON.stringify(h.error));assert.equal(r.typePass,undefined);
 }
});
test('bounded fallback and deterministic warm/cold compiler receipt',()=>{
 const source='emit ['+Array.from({length:80},(_,i)=>String(i)).join(',')+']\nemit 3+4';
 const a=I.execute(source),b=I.execute(source);receipt(a);assert.ok(a.typePass.fallback>0);assert.ok(a.typePass.typedNodes<=T.MAX_TOTAL_NODES);assert.deepEqual(a,b);
 const h=browser().execute(source);assert.equal(h.typePass.reason,'browser-host-fallback');assert.equal(JSON.stringify(a.output),JSON.stringify(h.output));
});

test('seeded differential corpus covers real guest typing and browser-host execution',()=>{
 let seed=0x7e6c120;
 const rand=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 function expr(t,d){
  if(d===0)return t==='Int'?String(rand(6)):t==='Bool'?(rand(2)?'true':'false'):t==='Text'?JSON.stringify(['a','b','xy'][rand(3)]):t==='[Int]'?'['+rand(9)+']':'[['+rand(9)+']]';
  const e=(u=t)=>expr(u,d-1);
  switch(t){
   case 'Int': return ['('+e()+'+'+e()+')','('+e()+'*'+e()+')','at('+e('[Int]')+',0)','len('+e('[[Int]]')+')','max('+e()+','+e()+')'][rand(5)];
   case 'Bool':return ['('+e('Int')+'<'+e('Int')+')','('+e()+' or '+e()+')','('+e('Text')+'=='+e('Text')+')','('+e('Int')+' in '+e('[Int]')+')'][rand(4)];
   case 'Text':return ['('+e()+'+'+e()+')','str('+e('Int')+')','if '+e('Bool')+' {'+e()+'} else {'+e()+'}'][rand(3)];
   case '[Int]':return ['('+e()+'+'+e()+')','['+e('Int')+','+e('Int')+']','unique('+e()+')','[x'+d+'+1 for x'+d+' in '+e()+']'][rand(4)];
   case '[[Int]]':return ['['+e('[Int]')+']','('+e()+'+'+e()+')','if '+e('Bool')+' {'+e()+'} else {'+e()+'}'][rand(3)];
  }
 }
 const host=browser();let commits=0;
 for(let i=0;i<160;i++){
  const t=['Int','Bool','Text','[Int]','[[Int]]'][i%5],src='emit '+expr(t,1+i%3),r=I.execute(src),h=host.execute(src);
  assert.equal(r.status,h.status,src);assert.equal(JSON.stringify(r.output),JSON.stringify(h.output),src);
  assert.equal(JSON.stringify(r.error),JSON.stringify(h.error),src);
  assert.equal(I.compile(src).program[0].expr.type,t);
  if(r.typePass?.engine==='IRON'){receipt(r);commits++;}
 }
 assert.equal(commits,160);
});
