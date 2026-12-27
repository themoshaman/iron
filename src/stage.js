'use strict';
// Private helper used by the interactive native host.
const fs=require('node:fs'),I=require('./iron'),B=require('./backend'),{link}=require('./link');
const [file,dest,target]=process.argv.slice(2);
try{
  const stat=fs.statSync(file);
  if(!stat.isFile()||stat.size>4*I.limits.source)throw Error('Invalid kernel file.');
  const source=fs.readFileSync(file,'utf8'),{name,lo,hi}=B.representation(source);
  const rows=I.domain(source,name.slice(5));
  const bytes=link(source,target);
  fs.writeFileSync(dest,bytes,{flag:'wx',mode:0o700});
  console.log(JSON.stringify({name,lo,hi,rows}));
}catch(e){console.error(e.message);process.exitCode=2;}
