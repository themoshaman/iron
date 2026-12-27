'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),examples=path.join(root,'examples/forge/progressive'),P=require('../src/progressive-forge'),I=require('../src/iron');
const cli=(cwd,...args)=>cp.spawnSync(process.execPath,[path.join(root,'iron.js'),...args],{cwd,encoding:'utf8',timeout:30000});
const tmp=t=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'iron-forge-progressive-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;};
test('directive parser only consumes standalone headers and preserves exact source positions',()=>{
  const plain='# @sandbox in a comment\r\nemit "hello @replayable"\r\n';
  const d=P.inspectDirectives(plain);assert.equal(d.source,plain);assert.deepEqual(d.directives,[]);
  const src='# comment\r\n  @replayable  \r\nemit 8\r\n';
  const marked=P.inspectDirectives(src);
  assert.equal(marked.replayable,true);assert.equal(marked.sandbox,false);assert.equal(marked.source.length,src.length);
  assert.equal(marked.source.indexOf('emit'),src.indexOf('emit'));assert.notEqual(marked.sourceSha256,marked.normalizedSha256);
  assert.deepEqual(I.execute(marked.source).output,[8]);
  for(const malformed of ['@sandbox kernel f(n:Int[0..5])->Int{n}','emit 1\n@sandbox','@sandbox\n@sandbox\nemit 1','@sandbox\n@replayable\nemit 1','@replayable # trailing\nemit 0'])
    assert.throws(()=>P.inspectDirectives(malformed),/@sandbox|@replayable|Repeated/);
});
test('plain CLI and lexical ownership work without proof artifacts or attestation',t=>{
  const d=tmp(t),plain=cli(d,'run',path.join(examples,'main.iron'),'--json'),report=JSON.parse(plain.stdout);
  assert.equal(plain.status,0,plain.stderr);assert.deepEqual(report.output,['IRON Forge',[1,4,9,16,25]]);assert.equal(report.guarantees,undefined);
  const own=cli(d,'run',path.join(examples,'ownership.iron'),'--json');assert.equal(own.status,0,own.stderr);
  assert.deepEqual(JSON.parse(own.stdout).output,[[5,10,15],[5,25,15]]);
  assert.deepEqual(fs.readdirSync(d),[]);
  const moved=I.execute('let x=[1,2] let y=move x emit x');assert.equal(moved.error.code,'NAME');
});
test('ordinary effects inferred but not granted; explicit script directory is real and scoped',t=>{
  const d=tmp(t),file=path.join(examples,'effects.iron');
  const refused=cli(d,'run',file,'--json');assert.notEqual(refused.status,0);assert.equal(JSON.parse(refused.stdout).error.code,'HANDLER');
  const granted=cli(d,'script',file,'--read-root',examples,'--json');assert.equal(granted.status,0,granted.stderr);
  assert.deepEqual(JSON.parse(granted.stdout).output,['Hello from an explicitly granted directory.\n']);
  const inspection=P.explain(file);assert.deepEqual(inspection.functions[0].inferredEffects,['Fs']);assert.equal(inspection.hostEffectsExecuted,false);
  assert.deepEqual(inspection.output,[]);assert.equal(inspection.proofArtifactIssued,false);
});
test('opt-in obligations are checked before effects; unsupported annotations and requires fail closed',()=>{
  const good=P.explain(path.join(examples,'checked.iron'));assert.equal(good.status,'checked');
  assert.equal(good.guarantees[0].allocationBound,0);assert.equal(good.guarantees[1].cases,101);
  assert.deepEqual(good.functions[0].args[0].bounds,[0,100]);
  assert.equal(good.functions[0].postconditions.length,1);
  assert.equal(P.explainSource('@imaginary fn x()->Int{1}').error.code,'BUDGET');
  assert.equal(P.explainSource('fn f(n:Int)->Int requires n >= 0 { n }').status,'error');
  assert.equal(P.explainSource('fn f(n:Int[0..5])->Int ensure output > 0 { n }').error.code,'PROOF');
  assert.equal(P.explainSource('use Clock.now @no_blocking_io fn f()->Int{now()} emit f()').error.code,'BLOCKING');
  assert.equal(I.execute('fn f(n:Int[0..5])->Int{n} emit f(-1)').error.code,'REFINEMENT');
});
test('manual migration CLI creates fresh runnable starter, never translates input or overwrites',t=>{
  const d=tmp(t),dest=path.join(d,'migration path'),created=cli(d,'init','--from-blood',dest);
  assert.equal(created.status,0,created.stderr);const r=JSON.parse(created.stdout);
  assert.equal(r.sourceTranslated,false);assert.equal(r.compatibilityClaim,false);
  assert.equal(cli(dest,'run').status,0);
  const checked=cli(dest,'explain');assert.equal(checked.status,0,checked.stderr);assert.equal(JSON.parse(checked.stdout).proofArtifactIssued,false);
  const before=fs.readFileSync(path.join(dest,'main.iron'),'utf8');
  assert.notEqual(cli(d,'init',dest,'--from-blood').status,0);
  assert.equal(fs.readFileSync(path.join(dest,'main.iron'),'utf8'),before);
  assert.match(fs.readFileSync(path.join(dest,'MIGRATION.md'),'utf8'),/does \*\*not\*\* parse/);
});
test('native ordinary bounded fn builds real Linux ELF and runs without certificate artifacts',t=>{
  const d=tmp(t),dest=path.join(d,'score'),source=path.join(examples,'native.iron');
  const result=cli(d,'build',source,'--target','linux','--exe','-o',dest);
  assert.equal(result.status,0,result.stderr);assert.equal(fs.readFileSync(dest).subarray(0,4).toString('hex'),'7f454c46');
  const executed=cp.spawnSync(dest,['5'],{encoding:'utf8'});assert.equal(executed.status,0,executed.stderr);assert.equal(executed.stdout.trim(),'28');
  assert.equal(cp.spawnSync(dest,['101'],{encoding:'utf8'}).status,64);
  assert.deepEqual(fs.readdirSync(d),['score']);
});
test('replayable annotated real JSON effect records exact binding and replays without live handlers',t=>{
  const d=tmp(t),file=path.join(examples,'replay.iron'),source=fs.readFileSync(file,'utf8'),directive=P.inspectDirectives(source),trace=path.join(d,'capture.irontrace');
  const result=P.runReplayable(directive,{trace});assert.equal(result.status,'ok');assert.deepEqual(result.output,[28]);
  const tape=JSON.parse(fs.readFileSync(trace,'utf8'));assert.equal(tape.events.length,1);assert.equal(tape.events[0].request.operation,'Json.getInt');
  assert.equal(tape.forgeDirective.originalSource,source);assert.equal(tape.forgeDirective.sourceSha256,directive.sourceSha256);
  assert.equal(P.verifyReplayBinding(tape,directive).replayable,true);
  const replay=P.runReplayable(directive,{replay:trace});assert.equal(replay.replayed,true);assert.deepEqual(replay.output,[28]);
  assert.equal(replay.forge.authenticated,false);
  const raw=fs.readFileSync(trace);assert.throws(()=>P.runReplayable(directive,{trace}),/EEXIST/);assert.deepEqual(fs.readFileSync(trace),raw);
  assert.throws(()=>P.runReplayable(directive,{}),/requires exactly one/);
  assert.throws(()=>P.runReplayable(P.inspectDirectives(source+'\n# change'),{replay:trace}),/differs/);
  assert.throws(()=>P.verifyReplayBinding({...tape,forgeDirective:{...tape.forgeDirective,sourceSha256:'bad'}},directive),/differs/);
  assert.throws(()=>P.verifyReplayBinding({...tape,forgeDirective:undefined},directive),/Missing/);
});
test('annotated entry point fails closed without recording and supports scoped replay',t=>{
  const d=tmp(t),file=path.join(examples,'replay.iron'),trace=path.join(d,'capture.irontrace');
  assert.notEqual(cli(d,'run',file).status,0);
  const record=cli(d,'run',file,'--trace',trace,'--json');assert.equal(record.status,0,record.stderr+record.stdout);
  assert.deepEqual(JSON.parse(record.stdout).output,[28]);
  const replay=cli(d,'run',file,'--replay',trace,'--json');assert.equal(replay.status,0,replay.stderr+replay.stdout);
  assert.equal(JSON.parse(replay.stdout).replayed,true);
  const inspect=cli(d,'explain',file);assert.equal(inspect.status,0,inspect.stderr);
  assert.equal(JSON.parse(inspect.stdout).directives[0],'replayable');
  const forbidden=cli(d,'run',path.join(examples,'sandbox.iron'));assert.notEqual(forbidden.status,0);
});
test('sandbox annotation selects actual guarded native profile and denial probes; weaker/native incompatible routes fail',t=>{
  const d=tmp(t),source=path.join(examples,'sandbox.iron'),dest=path.join(d,'guarded'),manifest=path.join(d,'guarded.json');
  const weak=cli(d,'build',source,'--target','linux','--exe','--profile','lean','--json','-o',dest);
  assert.notEqual(weak.status,0);assert.equal(fs.existsSync(dest),false);
  const built=cli(d,'build',source,'--target','linux','--exe','--profile-manifest',manifest,'--json','-o',dest);
  assert.equal(built.status,0,built.stderr+built.stdout);const p=JSON.parse(built.stdout).profile;
  const marked=P.inspectDirectives(fs.readFileSync(source,'utf8'));
  assert.equal(p.requestedProfile,'guarded');assert.equal(p.originalSourceSha256,marked.sourceSha256);
  assert.equal(p.sourceSha256,marked.normalizedSha256);assert.equal(p.enforcement,'seccomp-startup-required');assert.equal(p.runtimeObserved,false);
  const run=cp.spawnSync(dest,['5'],{encoding:'utf8'});assert.equal(run.status,0,run.stderr);assert.equal(run.stdout,'28\n');
  const probe=cp.spawnSync(dest,['--self-test'],{encoding:'utf8'});assert.equal(probe.status,0,probe.stderr);assert.match(probe.stdout,/denied EPERM/);
  assert.ok(fs.existsSync(manifest));
  const verified=cli(d,'verify-profile',dest,manifest,'--source',source);
  assert.equal(verified.status,0,verified.stderr+verified.stdout);assert.equal(JSON.parse(verified.stdout).status,'verified-rebuild');
  const changed=path.join(d,'changed.iron');fs.writeFileSync(changed,fs.readFileSync(source,'utf8')+'\n# drift');
  assert.notEqual(cli(d,'verify-profile',dest,manifest,'--source',changed).status,0);
  const incompatible=cli(d,'build',path.join(examples,'replay.iron'),'--target','linux','--exe','-o',path.join(d,'noguest'));
  assert.notEqual(incompatible.status,0);assert.equal(fs.existsSync(path.join(d,'noguest')),false);
});
