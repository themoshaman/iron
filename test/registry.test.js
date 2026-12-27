'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const pkg=require('../src/pkg'),registry=require('../src/registry'),I=require('../src/iron');
async function fixture(fn){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'iron-pins-')),entries=new Map();
  const server=http.createServer((req,res)=>{
    const value=entries.get(req.url);
    if(!value){res.writeHead(404);res.end();}else res.end(value);
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  const origin='http://127.0.0.1:'+server.address().port;
  const make=(name,allow,source,dependencies={})=>{
    const bytes=JSON.stringify({manifest:{name,allow,entry:'lib.iron',dependencies},source});
    entries.set('/'+name,bytes);return {url:origin+'/'+name,sha256:pkg.digest(bytes).slice(7)};
  };
  const prepare=(rootAllow,middleAllow,leafAllow,leafSource)=>{
    const leaf=make('leaf',leafAllow,leafSource);
    const mid=make('mid',middleAllow,'pub fn middle()->Int needs {} { 7 }',{leaf});
    fs.writeFileSync(path.join(root,'iron.json'),JSON.stringify({name:'root',entry:'app.iron',allow:rootAllow,dependencies:{mid}}));
    fs.writeFileSync(path.join(root,'app.iron'),'emit middle()');
    return leaf;
  };
  function stop(){server.close();server.closeAllConnections?.();}
  try{await fn({root,entries,origin,prepare,stop});}finally{if(server.listening)stop();fs.rmSync(root,{recursive:true,force:true});}
}
test('nested registry fetch, offline lock verification, program execution and cache tamper',()=>fixture(async({origin,root,prepare,stop})=>{
  const leaf=prepare([],[],[],'fn numberOfJobs()->Int {4}');
  const g=await registry.fetchGraph(root,origin);assert.deepEqual(g.cached,['mid','leaf']);stop();
  assert.equal(pkg.check(root,'lock').lock.root,g.root);
  const verified=pkg.check(root);assert.deepEqual(I.execute(verified.source).output,[7]);
  fs.appendFileSync(path.join(root,'iron_cache',leaf.sha256+'.json'),' ');
  assert.throws(()=>pkg.check(root),/digest mismatch/);
}));
test('all ancestors must explicitly grant unused leaf capabilities',()=>fixture(async({root,origin,prepare})=>{
  for(const lists of [[[],['Net'],['Net']],[['Net'],[],['Net']],[['Net'],['Net'],[]]]){
    prepare(...lists,'use Net.get fn fetch()->Text{get("task")}');
    await assert.rejects(registry.fetchGraph(root,origin),/capability/);
    assert.throws(()=>pkg.check(root,'lock'),/capability/);
    assert.deepEqual(pkg.check(root,'audit').lock.audit.find(e=>e.name==='leaf').denied,['Net']);
  }
  prepare(['Net'],['Net'],['Net'],'use Net.get fn fetch()->Text{get("task")}');
  await registry.fetchGraph(root,origin);assert.equal(pkg.check(root,'lock').denied,false);
}));
test('declarations alone cannot exceed root permissions',()=>fixture(async({root,origin,prepare})=>{
  prepare([],[],['Fs'],'fn pure()->Int{4}');
  await assert.rejects(registry.fetchGraph(root,origin),/capability/);
}));
test('wrong origin and mutated registry response fail closed',()=>fixture(async({root,origin,entries,prepare})=>{
  prepare([],[],[],'fn pure()->Int{4}');
  await assert.rejects(registry.fetchGraph(root,'https://example.invalid'),/origin/);
  entries.set('/leaf','{}');await assert.rejects(registry.fetchGraph(root,origin),/digest mismatch/);
}));
