'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
const {build,representation}=require('./backend');
// Freestanding shared kernels never link a C runtime or a platform framework.
function link(source,target) {
  if(target==='wasm')return build(source,'wasm');
  const obj=build(source,target);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-link-'));
  try {
    const sym=representation(source).name,apple=['ios','macos'].includes(target);
    const input=target==='windows'?'kern.obj':'kern.o';
    const out=target==='windows'?'iron.dll':apple?'libiron.dylib':'libiron.so';
    const candidates=[];
    fs.writeFileSync(path.join(dir,input),obj);
    if(apple){
      const ver=target==='ios'?'15.0':'12.0';
      candidates.push(['ld64.lld',['-dylib','-arch','arm64','-platform_version',target,ver,ver,
        '-install_name','@rpath/'+out,'-o',out,input]]);
    }else if(target==='windows'){
      candidates.push(['lld-link',['/dll','/noentry','/nodefaultlib','/timestamp:0','/machine:x64','/export:'+sym,'/out:'+out,input]]);
      fs.writeFileSync(path.join(dir,'iron.def'),'LIBRARY iron.dll\nEXPORTS\n  '+sym+'\n');
      const pe=['-mi386pep','-shared','--no-insert-timestamp','-e','0','-o',out,input,'iron.def'];
      candidates.push(['x86_64-w64-mingw32-ld',pe],['ld',pe]);
    }else if(target==='android'||target==='linux'){
      const args=['-shared','--no-undefined','-soname',out,'-o',out,input];
      candidates.push(['ld.lld',args],[target==='android'?'aarch64-linux-gnu-ld':'x86_64-linux-gnu-ld',args]);
    }else throw Error('Link supports linux, windows, macos, ios, android and wasm.');
    let reason;
    for(const [name,args] of candidates){
      const bin=process.env.IRON_LLD_DIR?path.join(process.env.IRON_LLD_DIR,name):name;
      const r=cp.spawnSync(bin,args,{cwd:dir,timeout:20000,encoding:'utf8',windowsHide:true});
      if(r.status===0 && fs.existsSync(path.join(dir,out)))return fs.readFileSync(path.join(dir,out));
      if(r.stderr)reason=r.stderr.slice(0,700);
    }
    throw Error('Cannot link '+target+'. Need '+candidates[0][0]+'. '+(reason||'Set IRON_LLD_DIR to a compatible installed linker directory.'));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
}
module.exports={link};
