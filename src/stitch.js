'use strict';
const fs=require('node:fs'),path=require('node:path'),{read}=require('./pkg'),H=require('./heal');
const cap=8000000;
function stitch(file,dest){
  const root=path.dirname(path.resolve(file));
  const descriptors=JSON.parse(read(root,path.basename(file),65536).text);
  if(!Array.isArray(descriptors)||descriptors.length>64)throw Error('Expected a list of local spans.');
  let left=cap;
  const spans=descriptors.map(({id,parent,file})=>{
    const raw=read(root,file,left).text;
    left-=Buffer.byteLength(raw);
    return {id,tape:JSON.parse(raw),parent};
  });
  const bundle={format:'IRON-DISTRIBUTED/1',spans},bytes=JSON.stringify(bundle);
  if(Buffer.byteLength(bytes)>cap)throw Error('Combined trace too large.');
  const report=H.stitch(bundle);
  fs.writeFileSync(dest,bytes,{flag:'wx',mode:0o600});
  return {file:dest,spans:report.spans,frames:report.frames.length};
}
function split(dir,bundle){
  const records=bundle.spans.map(({id,parent,tape},i)=>{
    const file='span-'+i+'.irontrace';
    fs.writeFileSync(path.join(dir,file),JSON.stringify(tape),{flag:'wx',mode:0o600});
    return {id,parent,file};
  });
  fs.writeFileSync(path.join(dir,'spans.json'),JSON.stringify(records,null,2)+'\n',{flag:'wx',mode:0o600});
}
module.exports={stitch,split};
