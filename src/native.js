'use strict';
const I=require('./iron'),B=require('./backend'),H=require('./heal');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
function run(bin,args,opts={}){
  const r=cp.spawnSync(bin,args,{encoding:'utf8',timeout:30000,...opts});
  if(r.status!==0)throw r.error||Error(String(r.stderr||r.signal||bin+' failed').slice(0,600));
  return r.stdout;
}
function temp(fn){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-native-'));
  try{return fn(dir)}finally{fs.rmSync(dir,{recursive:true,force:true})}
}
function portable(source){
  const {program,effects}=I.compile(source),f=program[0];
  if(program.length!==1||f.kind!=='fn'||f.type!=='Int'||effects[f.name].length||
     !f.args.length||f.args.length>8||f.args.some(a=>!a.bounds))
    throw Error('Native trap backend needs a single pure bounded integer function.');
  I.domain(source,f.name); // Reject all reachable IRON range or refinement failures.
  const args=f.args.map((a,i)=>'a'+i),lines=[];
  let index=0;
  function expr(n){
    if(n.kind==='block'&&!n.lets.length)return expr(n.result);
    if(n.kind==='var')return args[f.args.findIndex(a=>a.name===n.name)];
    if(n.kind==='literal'&&n.type==='Int')return n.value+'LL';
    const temp='t'+index++;
    if(n.kind==='if'){
      const cond=expr(n.cond);lines.push('long long '+temp+'; if('+cond+'){');
      lines.push(temp+'='+expr(n.yes)+';}else{');
      lines.push(temp+'='+expr(n.no)+';}');return temp;
    }
    if(n.kind!=='binary'||!['+','-','*','/','==','!=','>=','>','<','<='].includes(n.op))throw Error('Unsupported native expression.');
    const l=expr(n.left),r=expr(n.right);
    if(n.op==='/')lines.push('if(('+r+')==0) return trap('+n.pos.line+','+n.pos.column+',argv);');
    lines.push('long long '+temp+'=('+l+') '+n.op+' ('+r+');');return temp;
  }
  const out=expr(f.body);
  const prefix=JSON.stringify({format:'IRON-NATIVE/1',version:I.nativeTraceVersion,source}).slice(0,-1)+',"args":[';
  const lit=Array.from(Buffer.from(prefix),x=>'\\'+x.toString(8).padStart(3,'0')).join('');
  return '#include <stdio.h>\n#include <stdlib.h>\n#include <errno.h>\n'+
   'static int trap(int line,int column,char **argv){ fputs("'+lit+'",stderr);'+
   'for(int i=1;i<='+args.length+';i++)fprintf(stderr,"%s%lld",i==1?"":",",strtoll(argv[i],NULL,10));'+
   'fprintf(stderr,"],\\"line\\":%d,\\"column\\":%d}\\n",line,column);return 70;}\n'+
   'int main(int argc,char **argv){if(argc!='+(args.length+1)+')return 64;char *end;\n'+
   args.map((a,i)=>'errno=0;long long '+a+'=strtoll(argv['+(i+1)+'],&end,10);if(errno||*end||end==argv['+(i+1)+']||'+a+'<'+f.args[i].bounds[0]+'LL||'+a+'>'+f.args[i].bounds[1]+'LL)return 64;').join('\n')+
   '\n'+lines.join('\n')+'\nprintf("%lld\\n",'+out+');return 0;}\n';
}
function executable(source,target,value) {
  if(target==='android'&&!I.parse(source).some(d=>d.kind==='kernel')){
    if(value!==undefined)throw Error('Android native fn executable reads arguments at runtime; omit --value.');
    return require('./android-trap').executable(source);
  }
  return temp(dir=>{
    const file=path.join(dir,'app');
    if(target==='linux'){
      const kernel=I.parse(source).some(d=>d.kind==='kernel');
      const cc=['-O2','-std=c11','-static','-o','app','app.c'];
      if(kernel){
        const k=B.representation(source);
        fs.writeFileSync(path.join(dir,'kernel.o'),B.build(source,target));cc.push('kernel.o');
        fs.writeFileSync(file+'.c','#include <stdio.h>\n#include <stdlib.h>\n'+B.build(source,'header')+
         '\nint main(int argc,char**argv){if(argc!=2)return 64;char *e;long long x=strtoll(argv[1],&e,10);if(e==argv[1]||*e||x<'+k.lo+'||x>'+k.hi+')return 64; printf("%d\\n",'+k.name+'(x));return 0;}');
      }else fs.writeFileSync(file+'.c',portable(source));
      run(process.env.IRON_LINUX_CC||'gcc',cc,{cwd:dir});
    }else if(target==='windows'&&!I.parse(source).some(d=>d.kind==='kernel')){
      if(value!==undefined)throw Error('Windows native fn executable reads arguments at runtime; omit --value.');
      return require('./windows-native').executable(source,dir);
    }else if(['windows','android','macos','ios'].includes(target)){
      const k=B.representation(source);
      const x=Number(value??Math.min(k.hi,Math.max(0,k.lo)));
      if(!Number.isSafeInteger(x)||x<k.lo||x>k.hi)throw Error('Outside kernel domain.');
      const android=target==='android',win=target==='windows',ver=target==='ios'?'15.0':'12.0';
      const entry=android?'_start':win?'iron_start':'main';
      const llvm=B.build(source,'llvm');
      const code=(android?llvm.split('define <4')[0]:llvm)+'\ndefine i32 @'+entry+'() {\n  %r = call i32 @'+k.name+'(i32 '+x+')\n'+
        (android?'  call void asm sideeffect "mov x8, #93\\0Asvc #0", "{w0}"(i32 %r)\n  unreachable':'  ret i32 %r')+'\n}\n';
      const bytes=run(require('./import-c').python,[path.join(__dirname,'lower.py'),target],{input:code,encoding:null});
      fs.writeFileSync(file+'.o',bytes);
      const candidates=win?[['lld-link','/subsystem:console','/machine:x64','/timestamp:0','/entry:iron_start','/nodefaultlib','/out:app','app.o'],
        ['x86_64-w64-mingw32-ld','-mi386pep','--no-insert-timestamp','-e','iron_start','-o','app','app.o'],
        ['ld','-mi386pep','--no-insert-timestamp','-e','iron_start','-o','app','app.o']]:
        android?[['ld.lld','-static','-pie','-e','_start','-o','app','app.o']]:
        [['ld64.lld','-arch','arm64','-platform_version',target,ver,ver,'-e','_main','-o','app','app.o']];
      let last;
      for(const [bin,...args] of candidates){
        try{run(process.env.IRON_LLD_DIR?path.join(process.env.IRON_LLD_DIR,bin):bin,args,{cwd:dir});last=null;break;}
        catch(e){last=e;}
      }
      if(last&&android&&last.code==='ENOENT')return require('./arm64').link(bytes,k.name);
      if(last)throw last;
    }else throw Error('No executable backend for '+target);
    return fs.readFileSync(file);
  });
}
function prove(p){
  const ast=source=>I.compile(source).functions.get(p.report.name);
  p.report.smt=JSON.parse(run(require('./import-c').python,['-I','-B',path.join(__dirname,'../verification/repair.py')],
    {input:JSON.stringify([ast(p.before),ast(p.candidate)])}));
  return p;
}
function save(dir,proposal,requireSMT=false){
  if(requireSMT)prove(proposal);
  fs.mkdirSync(dir,{mode:0o700});
  const {before,candidate,patch,report}=proposal;
  for(const [name,bytes] of Object.entries({'program.iron':before,'candidate.iron':candidate,
      'repair.patch':patch,'report.json':JSON.stringify(report,null,2)+'\n'}))
    fs.writeFileSync(path.join(dir,name),bytes,{flag:'wx',mode:0o600});
  return report;
}
function supervise(source,args,dest){
  if(process.platform!=='linux')throw Error('Linux native supervisor only.');
  return temp(dir=>{
    const app=path.join(dir,'original');
    fs.writeFileSync(app,executable(source,'linux'),{mode:0o700});
    const crash=cp.spawnSync(app,args,{timeout:5000,encoding:'utf8'});
    if(crash.status!==70)throw Error('Expected a trapped division. Status '+crash.status);
    const raw=JSON.parse(crash.stderr),p=H.propose(raw);
    const fixed=path.join(dir,'fixed');
    fs.writeFileSync(fixed,executable(p.candidate,'linux'),{mode:0o700});
    const output=Number(run(fixed,args).trim());
    if(output!==p.report.output[0])throw Error('Native candidate diverged.');
    p.report.native={originalExit:crash.status,candidateExit:0,output,bytes:Buffer.byteLength(crash.stderr)};
    save(dest,p,true);
    fs.writeFileSync(path.join(dest,'failure.irontrace'),crash.stderr,{mode:0o600,flag:'wx'});
    return p.report;
  });
}
function swap(old,next,value){
  return temp(dir=>{
    const a=B.representation(old),b=B.representation(next);
    if(a.name!==b.name||a.lo!==b.lo||a.hi!==b.hi)throw Error('Kernel name or bounds changed.');
    if(!Number.isInteger(value)||value<a.lo||value>a.hi)throw Error('Invalid live input.');
    const manifest=[old,next].map((source,i)=>{
      const name=a.name.slice(5),rows=I.domain(source,name),src=path.join(dir,'v'+i+'.iron');
      fs.writeFileSync(src,source);
      return {file:src,rows};
    });
    return JSON.parse(run(require('./import-c').python,['-I',path.join(__dirname,'swap.py')],{
      input:JSON.stringify({node:process.execPath,cli:path.join(__dirname,'../iron.js'),name:a.name,value,manifest})}));
  });
}
module.exports={prove,executable,save,supervise,swap};
