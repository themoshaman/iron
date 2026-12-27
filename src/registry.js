'use strict';
// Fetch only on an explicit command. Never run package code or installation scripts.
const pkg=require('./pkg'),path=require('node:path'),fs=require('node:fs');
async function fetchGraph(root,origin){
  if(!origin||new URL(origin).origin!==origin)throw Error('Supply --origin https://registry.example with no trailing path.');
  const dir=fs.realpathSync(root),cache=path.join(dir,'iron_cache');
  if(!fs.existsSync(cache))fs.mkdirSync(cache,{mode:0o700});
  pkg.local(dir,'iron_cache');
  const signal=AbortSignal.timeout(15000),cached=[],seen=new Set();
  let total=0,n=0;
  async function visit(m,folder,depth){
    if(++n>128||depth>24||seen.has(m.name))throw Error('Registry graph repeats a name or exceeds its limits.');
    seen.add(m.name);
    for(const name of Object.keys(m.dependencies||{}).sort()){
      const ref=m.dependencies[name];
      if(typeof ref==='string'){
        if(!folder)throw Error('Remote dependencies must be pinned.');
        const child=pkg.local(folder,ref);
        await visit(JSON.parse(pkg.read(child,'iron.json',16384).text),child,depth+1);continue;
      }
      const url=pkg.remoteSpec(ref);
      if(url.origin!==origin)throw Error('Unapproved registry origin.');
      const file=path.join(cache,ref.sha256+'.json');
      if(!fs.existsSync(file)){
        const response=await fetch(url,{signal,redirect:'error',credentials:'omit'});
        if(!response.ok||!response.body)throw Error('Registry response '+response.status);
        let size=0;const parts=[];
        for await(const part of response.body){
          size+=part.length;total+=part.length;
          if(size>524288||total>8388608)throw Error('Registry byte limit.');
          parts.push(part);
        }
        const bytes=Buffer.concat(parts);
        if(pkg.digest(bytes)!=='sha256:'+ref.sha256)throw Error('Remote digest mismatch.');
        fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
      }
      const bundle=pkg.remote(dir,ref);
      if(bundle.manifest.name!==name)throw Error('Registry package name mismatch.');
      cached.push(name);await visit(bundle.manifest,null,depth+1);
    }
  }
  await visit(JSON.parse(pkg.read(dir,'iron.json',16384).text),dir,0);
  const graph=pkg.resolve(dir);
  if(graph.denied)throw Error('Undeclared package capability. Inspect pkg audit.');
  return {cached,bytes:total,root:graph.lock.root};
}
module.exports={fetchGraph};
