'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),p=require('node:path'),cp=require('node:child_process'),I=require('../src/iron');
const cli=p.resolve(__dirname,'../iron.js');
function run(args,opts={}){return cp.spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:10000,...opts});}
function json(args,expect=0,opts={}){const r=run([...args,'--json'],opts);a.equal(r.status,expect,r.stderr||r.stdout);return JSON.parse(r.stdout);}
function temp(t){const d=fs.mkdtempSync(p.join(os.tmpdir(),'iron-script-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
test('eval and -e compile real IRON expressions with no proof boilerplate',()=>{
 const r=run(['eval','sum([x*x for x in range(1,5)])']);a.equal(r.status,0);a.equal(r.stdout.trim(),'30');a.equal(run(['-e','2+3']).stdout.trim(),'5');
 a.equal(json(['eval','1/0'],2).error.code,'ZERO');a.equal(json(['eval','true+2'],2).error.code,'TYPE');
});
test('quick script stdin and -- argv preserve strings verbatim, strict checks remain',()=>{
 const r=run(['script','-','--','--version','--help','A B'],{input:'input args: [Text] = []\nemit args\n'});a.equal(r.status,0,r.stderr);a.deepEqual(JSON.parse(r.stdout),['--version','--help','A B']);
 const invalid=json(['script','-','--strict'],2,{input:'input n: Int = 2\nfn f(x: Int[1..5]) -> Int {x}\nemit f(n)'});a.equal(invalid.error.code,'REFINEMENT');
 const normal=json(['script','-'],0,{input:'input n: Int = 2\nfn f(x: Int[1..5]) -> Int {x}\nemit f(n)'});a.deepEqual(normal.output,[2]);
});
test('read-only file grant is explicit, restricted and checks symlink and traversal',t=>{
 const d=temp(t),root=p.join(d,'root');fs.mkdirSync(root);fs.writeFileSync(p.join(d,'private.txt'),'secret');fs.writeFileSync(p.join(root,'test.txt'),'hello');fs.symlinkSync(p.join(d,'private.txt'),p.join(root,'outside.txt'));
 const script=name=>'use Fs.read\nemit read('+JSON.stringify(name)+')';
 a.equal(json(['script','-'],2,{input:script('test.txt')}).error.code,'HANDLER');
 a.deepEqual(json(['script','-','--read-root',root],0,{input:script('test.txt')}).output,['hello']);
 for(const name of ['../private.txt','outside.txt',p.join(d,'private.txt')])a.equal(json(['script','-','--read-root',root],2,{input:script(name)}).error.code,'HANDLER');
});
test('clock and random effects remain denied unless explicitly granted',()=>{
 const input='use Clock.now\nuse Random.draw\nemit now()\nemit draw(10)';
 a.equal(json(['script','-'],2,{input}).error.code,'HANDLER');
 const r=json(['script','-','--clock','--random'],0,{input});a.ok(r.output[0]>0);a.ok(r.output[1]>=0&&r.output[1]<10);
});
test('script policy gate remains on explicit request and no implicit privileged runtime',()=>{
 const r=run(['script','-','--policy'],{input:'emit 1'});a.notEqual(r.status,0);
 a.equal(run(['eval','3','--unknown']).status,2);
});

test('scripts get strict JSON parsing and typed access without a network grant',()=>{
 const r=json(['script','-'],0,{input:'use Json.getInt\nuse Json.getText\nemit getInt("{\\"n\\":42}", "/n")\nemit getText("{\\"a\\":\\"hello\\"}", "/a")'});
 a.deepEqual(r.output,[42,'hello']);
 const bad=json(['script','-'],2,{input:'use Json.parse\nemit parse("{\\"a\\":1,\\"a\\":2}")'});
 a.equal(bad.error.code,'HANDLER');
});
