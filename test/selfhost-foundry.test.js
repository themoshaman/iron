'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const B=require('../src/backend'),I=require('../src/iron');
const W=require('../src/selfhost-backend'),P=require('../src/selfhost-parser'),T=require('../src/selfhost-types');
const baseline=(k)=>{
  const u=n=>n<128?[n]:[(n&127)|128,...u(n>>>7)];
  const s=n=>{const out=[];for(;;){const b=n&127;n>>=7;if((n===0&&!(b&64))||(n===-1&&(b&64)))return out.concat(b);out.push(b|128);}};
  const sized=a=>[...u(a.length),...a],section=(n,a)=>[n,...sized(a)];
  const body=[0,0x20,0,0x41,...s(k.lo),0x4e,0x20,0,0x41,...s(k.hi),0x4c,0x71,0x04,0x7f];
  for(const [op,n] of k.ops)if(op==='input')body.push(32,0);else if(op==='const')body.push(65,...s(n));else body.push({'+':106,'-':107,'*':108}[op]);
  body.push(5,65,...s(-2147483648),11,11);
  return Buffer.from([0,97,115,109,1,0,0,0,...section(1,[1,96,1,127,1,127]),...section(3,[1,0]),...section(7,[1,...sized(Array.from(Buffer.from(k.name))),0,0]),...section(10,[1,...sized(body)])]);
};
const source=(expr,name='k')=>'kernel '+name+'(x: Int[-4..4])->Int{ '+expr+' }';
const rng=(()=>{let x=0xf07da;return n=>((x=(Math.imul(x,1664525)+1013904223)>>>0)%n);})();
const expression=(depth)=>depth===0?(rng(2)?'x':String(rng(7))):rng(4)===0?'-('+expression(depth-1)+')':'('+expression(depth-1)+['+','-','*'][rng(3)]+expression(depth-1)+')';
test('96 generated arithmetic kernels: independent IRON parsing, exact module bytes, actual WASM CPU and IRON interpreter parity',()=>{
  for(let i=0;i<96;i++){
    const expr=expression(1+i%3),s=source(expr),k=B.representation(s),parsed=P.parse(expr,'x');
    assert.equal(parsed.eligible,true,expr);assert.deepEqual(parsed.ops,k.ops,expr);
    const module=W.lower(k);assert.equal(module.engine,'IRON');
    assert.deepEqual(module.bytes,baseline(k),expr);
    const guest=new WebAssembly.Instance(new WebAssembly.Module(module.bytes)).exports[k.name];
    for(let x=-4;x<=4;x++)assert.equal(guest(x),I.execute(s+'\nemit k('+x+')').output[0],expr);
    assert.equal(guest(-5),-2147483648);assert.equal(guest(5),-2147483648);
  }
});
test('parser precedence, associativity, comments, unary minus, identifiers and negative controls',()=>{
  for(const expr of ['x+2*3','(x+2)*3','-x-2','--x','x--2','x*( -3)','0 - x - 1','x + // comment\n 2','#note\n(x)']){
    const k=B.representation(source(expr));assert.deepEqual(P.parse(expr,'x').ops,k.ops);
  }
  for(const expr of ['x +','()','(x','x)','x x','x ++ 1','2 (x)','(x)(x)'])assert.throws(()=>P.parse(expr,'x'),/rejected syntax/);
  assert.equal(P.parse('x/foo','x').eligible,false);
  assert.equal(P.parse('x'+'+1'.repeat(24),'x').eligible,false);
  assert.throws(()=>P.lower(source('x'),I.compile(source('x')).program[0],{ops:[['const',7]]}),/diverged/);
});
test('signed and unsigned LEB boundary encodings and longer real symbol and section lengths',()=>{
  for(const n of [-2147483647,-1048577,-8193,-8192,-65,-64,-1,0,63,64,127,128,8191,8192,1048576,2147483647]){
    const k={name:'iron_'+('a'.repeat(123)),lo:-8192,hi:8192,ops:[['const',n]]};
    const r=W.lower(k);assert.equal(r.eligible,true);assert.deepEqual(r.bytes,baseline(k),String(n));
    assert.equal(new WebAssembly.Instance(new WebAssembly.Module(r.bytes)).exports[k.name](0),n);
  }
  const balanced=n=>n===1?[['const',1]]:[...balanced(n/2),...balanced(n/2),['+']];
  const k={name:'iron_big',lo:0,hi:1,ops:balanced(64)};
  assert.equal(k.ops.length,127);const b=W.lower(k);assert.deepEqual(b.bytes,baseline(k));
  assert.equal(new WebAssembly.Instance(new WebAssembly.Module(b.bytes)).exports.iron_big(0),64);
  assert.equal(W.lower({...k,ops:balanced(128)}).eligible,false);
  assert.throws(()=>W.emit(k,Buffer.from('wrong')),/diverged/);
});
test('actual scalar inference for 80 generated mixed arithmetic, logic, text, conditional ASTs',()=>{
  const ints=['1','-2','3*4','8+2','5-2','12/3','5%2'];
  const texts=['"a"','"b"+"c"','"q"'];
  const bools=['true','false','not true','(3<=4)','(2==1)','("a"!="b")'];
  for(let i=0;i<80;i++){
    const pick=a=>a[rng(a.length)],group=i%3===0?ints:i%3===1?texts:bools;
    const s='emit if '+pick(bools)+' { '+pick(group)+' } else { '+pick(group)+' }';
    const p=I.compile(s).program;
    const checked=T.checkProgram(p);assert.ok(checked.typedNodes>=4,s);assert.equal(checked.fallback,0);
  }
});
test('scalar checker rejects mismatched operand types, malformed tapes and compound parity tampering',()=>{
  for(const [o,l] of [
    [['leaf','leaf','+'],['Int','Bool','']],
    [['leaf','leaf','and'],['Int','Bool','']],
    [['leaf','leaf','=='],['Text','Int','']],
    [['leaf','neg'],['Bool','']],
    [['leaf','leaf','leaf','if'],['Int','Text','Text','']],
    [['leaf','leaf'],['Int','Int']],
    [['+'],['']]
  ])assert.throws(()=>T.infer(o,l),/rejected/);
  const n=I.compile('emit 1+2').program[0].expr;n.type='Bool';
  assert.throws(()=>T.checkExpression(n),/diverged/);
  const fallback=T.checkExpression(I.compile('emit [1,2]').program[0].expr);
  assert.equal(fallback.eligible,false);
});
