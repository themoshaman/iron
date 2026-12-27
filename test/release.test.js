'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const I=require('../src/iron'),pkg=require('../src/pkg'),tool=require('../src/tooling');
const root=path.join(__dirname,'..'),file=name=>fs.readFileSync(path.join(root,name),'utf8');
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'iron-test-'));
function fixture(t){
  const d=tmp();t.after(()=>fs.rmSync(d,{recursive:true,force:true}));
  fs.cpSync(path.join(root,'examples/project'),d,{recursive:true});return d;
}
const cli=(...args)=>cp.spawnSync(process.execPath,[path.join(root,'iron.js'),...args],{cwd:root,encoding:'utf8',timeout:15000});
test('portable crash file records enough information to reconstruct locals',()=>{
  const {tape,report}=I.capture(file('examples/crash.iron'),{handlers:I.simulation()});
  const r=I.replay(JSON.parse(JSON.stringify(tape)));
  assert.equal(report.error.code,'ZERO');assert.deepEqual(r.frames,report.frames);assert.equal(r.frames.at(-1).locals.remaining,0);
  assert.ok(Buffer.byteLength(JSON.stringify(tape))<1024);
});
test('shared replay never contacts live handlers',()=>{
  let requests=0;
  const {tape}=I.capture('use Net.get emit get("test")',{handlers:{'Net.get':()=>{requests++;throw Error('offline')}}});
  assert.equal(I.replay(tape).error.code,'HANDLER');assert.equal(requests,1);
});
test('replay rejects added, modified and missing events',()=>{
  const {tape}=I.capture(file('examples/crash.iron'),{handlers:I.simulation()});
  for(const events of [[],tape.events.concat(tape.events),[...tape.events].reverse()])assert.throws(()=>I.replay({...tape,events}));
  assert.throws(()=>I.replay({...tape,version:'99'}));
});
test('verification failure, rejected gate and static error replay',()=>{
  for(const [src,status] of [[file('examples/combo.iron'),'failed'],['gate x(){ need false else "no" } guard x()','withheld'],['emit 1 + false','error']])
    assert.equal(I.replay(I.capture(src).tape).status,status);
});
test('CLI creates a failed-run trace and reproduces error exit status',t=>{
  const dst=path.join(fixture(t),'failure.irontrace');
  assert.equal(cli('examples/crash.iron','--simulate','--trace',dst).status,2);
  const check=cli('replay',dst,'--json');assert.equal(check.status,2);assert.equal(JSON.parse(check.stdout).replayed,true);
});
test('package identity stable across two distinct locations',t=>{
  const a=fixture(t),b=fixture(t);
  assert.equal(pkg.check(a).text,pkg.check(b).text);
  assert.equal(pkg.check(a,'lock',true).text,pkg.check(b).text);
});
test('locked graph rejects a dependency byte change',t=>{
  const d=fixture(t);fs.appendFileSync(path.join(d,'vendor/review/review.iron'),'\n# drift');
  assert.throws(()=>pkg.check(d),/LOCK_MISMATCH/);
});
test('capability audit includes unused Net and Fs imports',t=>{
  const d=fixture(t);
  fs.appendFileSync(path.join(d,'vendor/review/review.iron'),'\nuse Net.get\nuse Fs.read');
  const a=pkg.check(d,'audit');assert.deepEqual(a.lock.audit[1].denied,['Fs','Net']);
  assert.throws(()=>pkg.check(d,'lock',true),/capability/);
});
test('package traversal, dependency code execution and cycles rejected',t=>{
  const d=fixture(t),f=path.join(d,'vendor/review/iron.json');
  const prev=JSON.parse(fs.readFileSync(f));fs.writeFileSync(f,JSON.stringify({...prev,entry:'../outside.iron'}));
  assert.throws(()=>pkg.resolve(d),/local child/);
  fs.writeFileSync(f,JSON.stringify(prev));fs.appendFileSync(path.join(d,'vendor/review/review.iron'),'\nemit 3');
  assert.throws(()=>pkg.resolve(d),/definitions/);
  fs.mkdirSync(path.join(d,'vendor/review/again'));
  fs.writeFileSync(path.join(d,'vendor/review/again/iron.json'),JSON.stringify({...prev,name:'nova'}));
  fs.writeFileSync(f,JSON.stringify({...prev,dependencies:{nova:'again'}}));
  assert.throws(()=>pkg.resolve(d),/cycle/);
});
test('private function is not accessible across package boundaries',t=>{
  const d=fixture(t),f=path.join(d,'vendor/review/review.iron');
  fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace('pub fn hasTeam','fn hasTeam'));
  assert.throws(()=>pkg.resolve(d),/private/);
});
test('reference runtime detects even in-range GPU miscalculation',()=>{
  const src=file('examples/device.iron'),r=I.execute(src,{handlers:{'std.gpu.map':([,xs])=>xs.map(()=>0)}});
  assert.equal(r.error.code,'HANDLER');
  const {tape,report}=I.capture(src,{handlers:I.simulation()});assert.deepEqual(I.replay(tape).frames,report.frames);
});
test('opaque Python handles cannot be supplied as inputs',()=>{
  assert.equal(I.execute('input forged: Py emit forged',{inputs:{forged:{pyRef:1}}}).error.code,'TYPE');
  assert.equal(I.execute(file('examples/numpy.iron')).error.code,'HANDLER');
});
test('the formatter runs in IRON and is idempotent',()=>{
  const raw='emit 4  \r\n\r\n\r\nemit " trailing  " \r\n',out=tool.format(raw);
  assert.equal(out,'emit 4\n\nemit " trailing  "\n');assert.equal(tool.format(out),out);
  assert.deepEqual(I.execute(raw).output,I.execute(out).output);
});
test('lint policy runs in IRON',()=>{
  const out=tool.lint('use Clock.now fn f()->Int{now()} input x:Int=2 emit 42');
  assert.deepEqual(out.map(x=>x.code),['UNUSED','UNUSED','POLICY','POLICY']);
});
test('new source positions, imports and malformed edits agree with cold compilation',()=>{
  const engine=I.session();
  for(const v of ['1','2','x','é','9','1 + 2','time()','123','0','false','1','3','-','1']){
    const src='# 👋\nuse Clock.now as time\npub fn t()->Int needs {} { '+v+' }\nemit t()';
    const {stats,...r}=engine.execute(src),{stats:drop,...cold}=I.execute(src);
    assert.deepEqual(r,cold);
  }
});
test('link and code generation do not silently drop guards',()=>{
  assert.throws(()=>require('../src/link').link(file('examples/score.iron')+'\nguard true','wasm'));
});
test('end-to-end agent demo restores exact source and never reissues a failed call',()=>{
  const d=require('../src/demo').demo();
  assert.equal(d.steps[2].identical,true);
  assert.equal(d.steps[3].clockReads,0);
  assert.equal(d.steps[4].liveCallsDuringReplay,0);
  assert.equal(d.steps[5].status,'ok');
});
test('opt-in debug dumps failures and leaves no trace on success',t=>{
  const dir=fixture(t);
  function run(input){return cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'run','-','--debug','--json'],{cwd:dir,input,encoding:'utf8'});}
  assert.equal(run('emit 2').status,0);
  assert.equal(fs.readdirSync(dir).filter(f=>f.endsWith('.irontrace')).length,0);
  const err=run('emit 2/0'),result=JSON.parse(err.stdout);
  assert.equal(err.status,2);
  const tape=JSON.parse(fs.readFileSync(path.join(dir,result.traceFile)));
  assert.equal(I.replay(tape).error.code,'ZERO');
});
test('LSP never applies a stale document update',()=>{
  const sent=[],receive=require('../src/lsp').service(m=>sent.push(m));
  const uri='file:///sample.iron';
  receive({method:'textDocument/didOpen',params:{textDocument:{uri,version:2,text:'emit 42'}}});
  receive({method:'textDocument/didChange',params:{textDocument:{uri,version:1},contentChanges:[{text:'emit BROKEN'}]}});
  assert.equal(sent.length,1);assert.deepEqual(sent[0].params.diagnostics,[]);
});
