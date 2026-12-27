'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const {execute,compile} = require('../src/iron');
const example = name=>readFileSync(path.resolve(__dirname,'../examples/'+name+'.iron'),'utf8');
const run = (s,opt) => {
  const r = execute(s,opt);
  assert.equal(r.status, 'ok', JSON.stringify(r));
  return r.output;
};
const error = (s,code,opt)=>{
  const r = execute(s,opt);
  assert.equal(r.status,'error'); assert.equal(r.error.code,code,JSON.stringify(r)); assert.deepEqual(r.output,[]);
};
test('hello and typed inputs',()=>{
  assert.deepEqual(run(example('hello'),{inputs:{name:'IRON'}}),['Hello, IRON!',[1,4,9,16,25]]);
});
test('precedence and operators',()=>{
  assert.deepEqual(run('emit 2 + 3 * 4 emit (2+3)*4 emit -7 / 3 emit -7%3 emit 2*4==8 and not false or false'),[14,20,-2,-1,true]);
});
test('comments, CRLF, Unicode, semicolons',()=>{
  assert.deepEqual(run('\uFEFF# hello\r\nemit "🔥 // #"; // comment\r\nemit "\\u2605"'),['🔥 // #','★']);
});
test('recursive function and forward references',()=>{
  assert.deepEqual(run('emit fact(6) fn fact(n: Int) -> Int { if n == 0 { 1 } else { n * fact(n-1) } }'),[720]);
});
test('short circuit and lazy branches',()=>{
  assert.deepEqual(run('emit true or 1/0 == 0 emit false and 1/0 == 0 emit if true { 9 } else { 1/0 }'),[true,false,9]);
});
test('typed lists, membership, map, filter and concatenation',()=>{
  assert.deepEqual(run('let xs: [Int] = [] emit [x+1 for x in xs+[1,2,3] if x in [1,3]] emit unique(["G","G","C"])'),[[2,4],['G','C']]);
});
test('builtins and empty collections',()=>{
  assert.deepEqual(run('emit all([]) emit any([]) emit sum([]) emit min(2,3) emit abs(-9) emit join(["G","C"],"+")'),[true,false,0,2,9,'G+C']);
});
test('gates collect every reason in order',()=>{
  const src = 'gate vote(a: Bool) { need a else "G" need a else "C" } emit reasons(vote(false))';
  assert.deepEqual(run(src),[['G','C']]);
});
test('no emission on failed guard, even before its declaration',()=>{
  const r = execute('emit 1 / 0 guard halt() gate halt() { need false else "stop" }');
  assert.equal(r.status,'withheld'); assert.deepEqual(r.output,[]);
});
test('later runtime fault cancels all queued output',()=>error('emit "before" emit 1/0','ZERO'));
test('verification precedes guards and emit',()=>{
  const r = execute('guard halt() gate halt() { need 1/0 == 3 else "stop" } emit "after" verify "bad" { false }');
  assert.equal(r.status,'failed'); assert.deepEqual(r.gates,[]); assert.deepEqual(r.output,[]);
});
test('Infinity checks 129 bounded cases',()=>{
  const r = execute(example('infinity'),{strict:true});
  assert.deepEqual(r.checks.map(x=>x.cases),[1,128]); assert.equal(r.status,'ok');
});
test('independent approval oracle covers 170 input lists with and without proof',()=>{
  const source = example('infinity').split('verify')[0]+'guard release(proof, votes) emit "ok"';
  const names = ['G','C','Neon','Guest'];
  let count = 0;
  function tryVotes(votes) {
    for (const proof of [false,true]) {
      const expected = proof && votes.slice().sort().join('|')==='C|G|Neon';
      const r = execute(source,{inputs:{proof,votes}});
      assert.equal(r.status,expected?'ok':'withheld',JSON.stringify({proof,votes}));
      count++;
    }
    if (votes.length < 3) for (const id of names) tryVotes([...votes,id]);
  }
  tryVotes([]); assert.equal(count,170);
  assert.equal(execute(source,{inputs:{votes:names}}).status,'withheld');
});
test('simulated duplicate approval withholds output',()=>{
  const r = execute(example('infinity'),{inputs:{votes:['G','G','C']}});
  assert.deepEqual(r.gates[0].reasons,['Waiting for Neon']); assert.equal(r.status,'withheld'); assert.deepEqual(r.output,[]);
});
test('counterexample is replayable, model fix passes all six cases',()=>{
  const src = example('combo'), r = execute(src);
  assert.equal(r.status,'failed'); assert.deepEqual(r.checks[0].witness,{hands:1,stamina:20});
  const repaired = execute(src.replace('hands == 2','hands in [1, 2]'));
  assert.equal(repaired.status,'ok'); assert.equal(repaired.checks[0].cases,6);
});
test('uneven task distribution',()=>{
  assert.deepEqual(run(example('rounds'),{inputs:{rounds:2,perRound:11}}),['22 tasks in total',['D gets 6','G gets 6','C gets 6','Neon gets 4']]);
});
test('an empty team blocks division',()=>{
  assert.equal(execute(example('rounds'),{inputs:{team:[]}}).status,'withheld');
});
test('tied listening scores',()=>assert.deepEqual(run(example('takes')),[['Take 2','Take 4']]));
test('check mode never evaluates and verify mode never emits',()=>{
  assert.equal(execute('emit 1/0',{mode:'check'}).status,'checked');
  const r = execute('verify "yes" { true } emit 1/0',{mode:'verify'});
  assert.equal(r.status,'verified'); assert.deepEqual(r.output,[]);
});
test('strict mode and explicit verify reject missing checks',()=>{
  error('emit 0','STRICT',{strict:true}); error('emit 1','EMPTY',{mode:'verify'});
  error('verify "x" { true } emit 2','STRICT',{strict:true});
});
test('data cannot forge a Decision',()=>error('input d: Decision guard d','TYPE',{inputs:{d:{allowed:true}}}));
test('inputs must match the declaration',()=>{
  error('input x: [Int]','INPUT',{inputs:{x:[1,"2"]}});
  error('input x: Bool','INPUT',{inputs:{x:1}});
  error('input x: Text','INPUT'); error('emit 1','INPUT',{inputs:{fake:1}});
});
test('source positions are preserved',()=>{
  const r = execute('emit 1\nemit nope');
  assert.equal(r.error.line,2); assert.equal(r.error.column,6);
  assert.equal(compile('emit true').program[0].expr.type,'Bool');
});
test('no host name lookup or property access',()=>{
  error('emit process','NAME'); error('emit x.y','SYNTAX'); error('emit constructor()','NAME');
  assert.deepEqual(run('let __proto__ = 17 emit __proto__'),[17]);
});
test('detection of invalid even unreachable code',()=>{
  error('emit if false { 1 } else { true }','TYPE');
  error('fn f() -> Bool { 4 }','TYPE'); error('gate forbidden() { need "ok" else "no" }','TYPE');
});
test('gate rules cannot depend on hidden globals',()=>error('let ok = true gate g() { need ok else "x" }','NAME'));
test('witness on runtime error',()=>{
  const r = execute('verify "divide" for n in [1,0,2] { 5/n > 0 }');
  assert.equal(r.error.code,'ZERO'); assert.deepEqual(r.checks[0].witness,{n:0});
});
for (const [code,src] of [
  ['EMPTY','verify "v" for x in range(2,2) { true }'],
  ['LIMIT','verify "v" for x in range(0,101), y in range(0,101) { true }'],
  ['LIMIT','fn f() -> Bool { f() } emit f()'],
  ['LIMIT','emit range(0,999999)'],
  ['LIMIT','emit '+'('.repeat(150)+'1'+')'.repeat(150)],
  ['LIMIT','let xs = range(0,4096) emit [xs for x in xs]'],
  ['DUPLICATE','let a = 1 let a = 2'], ['DUPLICATE','fn len() -> Int { 0 }'],
  ['TYPE','emit [1,true]'], ['TYPE','guard true'], ['TYPE','emit []'],
  ['LEX','emit "escape\\q"'],['SYNTAX','gate g() {}'], ['ARITY','emit max(1)'],
  ['RANGE','emit 9007199254740991 + 1'], ['RANGE','emit 9007199254740992'], ['INDEX','emit at([1],-1)']
]) test(code+' '+src.slice(0,34),()=>error(src,code));
test('CLI statuses, JSON, stdin and separate input file',()=>{
  const cli = (args,input)=>spawnSync(process.execPath,['iron.js',...args,'--json'],{cwd:path.join(__dirname,'..'),encoding:'utf8',input});
  for(const [args,input,code,status] of [
    [['run','-'],'emit 3',0,'ok'],
    [['examples/combo.iron'],undefined,1,'failed'],
    [['-'],'emit nope',2,'error'],
    [['examples/infinity.iron','--strict','--input','examples/withhold.json'],undefined,3,'withheld']
  ]) {
    const r = cli(args,input);
    assert.equal(r.status,code,r.stderr); assert.equal(JSON.parse(r.stdout).status,status);
  }
});
