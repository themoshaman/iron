'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),Iron=require('../src/iron');
const run=(src)=>Iron.execute(src);
function ok(src,output) {
  const r=run(src);
  assert.equal(r.status,'ok',JSON.stringify(r.error));
  assert.deepEqual(r.output,output);
}
function rejected(src,code,where) {
  const r=run(src);
  assert.equal(r.status,'error',JSON.stringify(r));
  assert.equal(r.error.code,code,JSON.stringify(r.error));
  assert.deepEqual(r.output,[]);
  if(where) {
    assert.equal(r.error.line,where[0]);
    assert.equal(r.error.column,where[1]);
  }
  return r.error;
}
test('R01 Neon: unclosed block before valid sibling fails controlled at declaration boundary',()=>{
  const malformed='fn bad(x:Int)->Int{\n x+1\nfn good()->Int{42}\nemit good()';
  assert.match(rejected(malformed,'SYNTAX',[3,1]).message,/Expected "}", got fn/);
  const fixed=malformed.replace('\nfn good','\n}\nfn good');
  ok(fixed,[42]);
  ok(fixed+'\nemit bad(4)',[42,5]);
  assert.match(rejected('fn bad()->Int{\n 1','SYNTAX',[2,3]).message,/Expected "}", got <end>/);
});
test('R02 Neon: duplicate shadow rejected; fresh lexical bindings isolated across sibling scopes',()=>{
  // IRON's bind rejects same-name shadowing even when the inherited type differs.
  // Shadowing is not supported; test the rejection, not a fabricated acceptance.
  const shadow='fn f(x:Int)->Int{if true {let x:Text="hello" width(x)}else{x}}\nemit f(9)';
  assert.match(rejected(shadow,'DUPLICATE',[1,31]).message,/Name x is already in use/);
  ok(shadow.replace('let x:Text','let y:Text').replace('width(x)','width(y)'),[5]);
  ok('fn f(b:Bool,x:Int)->Int{if b{let q:Text="hello"; width(q)}else{let q:Int=8; q+x}}\nemit f(true,9)\nemit f(false,9)',[5,17]);
  const leak='fn f(x:Int)->Int{let z=if true {let q=1 q}else{x}; q+z}\nemit f(9)';
  assert.match(rejected(leak,'NAME',[1,52]).message,/Unknown value q/);
  ok(leak.replace('q+z','z+x'),[10]);
});
test('R03 Neon: list reads reject empty, negative, length and huge positive indexes atomically',()=>{
  for(const src of ['let xs:[Int]=[]\nemit 42\nemit at(xs,0)','emit 42\nemit at([1,2],-1)','emit 42\nemit at([1,2],2)','emit 42\nemit at([1,2],9007199254740991)']){
    assert.match(rejected(src,'INDEX').message,/out of bounds/);
  }
  ok('emit at([1,2],0)\nemit at([1,2],1)',[1,2]);
  ok('emit at([[1],[2,3]],1)\nemit at(["a"],0)',[[2,3],'a']);
});
test('R03 Neon: edit writes reject same index boundary failures and preserve original on valid endpoints',()=>{
  for(const [list,idx] of [['[]','0'],['[2,4]','-1'],['[2,4]','2'],['[2,4]','9007199254740991']]){
    assert.match(rejected('let xs:[Int]='+list+'\nlet y=edit xs as t {set t['+idx+']=2}\nemit y','INDEX').message,/outside the edit buffer/);
  }
  ok('let xs=[2,4]\nlet y=edit xs as t {set t[0]=7;set t[1]=9}\nemit y\nemit xs',[[7,9],[2,4]]);
});
