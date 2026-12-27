'use strict';
const {build}=require('../src/backend'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const source=fs.readFileSync(path.join(root,'examples/score.iron'),'utf8');
const dest=path.join(root,'artifacts');
fs.mkdirSync(dest,{recursive:true});
const extensions={linux:'linux-x86_64.o',windows:'windows-x86_64.obj',macos:'macos-arm64.o',ios:'ios-arm64.o',
  android:'android-arm64.o',header:'h',rust:'rs',python:'py',wasm:'wasm',llvm:'ll',glsl:'comp',spirv:'spv',metal:'metal',cuda:'cu'};
for(const [target,ext] of Object.entries(extensions)){
  const bytes=build(source,target);
  fs.writeFileSync(path.join(dest,'score.'+ext),bytes,{flag:'wx'});
}
