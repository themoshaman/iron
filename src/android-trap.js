'use strict';
// Freestanding Linux AArch64 userspace ABI for Android-compatible ELF.
// No libc, dynamic dependency, fallback stub, fixed argv or fabricated trace.
const I=require('./iron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process');
function run(bin,args,opts={}){
  const r=cp.spawnSync(bin,args,{timeout:30000,encoding:'utf8',maxBuffer:16*1024*1024,...opts});
  if(r.status!==0)throw r.error||Error(String(r.stderr||r.signal||bin+' failed').slice(0,1400));
  return r.stdout;
}
function representation(source) {
  const {program,effects}=I.compile(source),f=program[0];
  if(program.length!==1||f.kind!=='fn'||f.type!=='Int'||effects[f.name].length||
      !f.args.length||f.args.length>8||f.args.some(a=>a.type!=='Int'||!a.bounds))
    throw Error('Android native trap backend needs a single pure bounded integer function.');
  I.domain(source,f.name); // Match Linux finite-domain validation; only ZERO faults allowed.
  return f;
}
function llvm(source){
  const f=representation(source), argc=f.args.length;
  const globals=[], functions=[];
  let constID=0, id=0, block='entry';
  const args=f.args.map((_,i)=>'%a'+i);
  function emit(s){functions.push('  '+s);}
  function reg(op){const v='%v'+id++;emit(v+' = '+op);return v;}
  function label(name){functions.push(name+':');block=name;}
  function next(prefix){return prefix+id++;}
  function lit(s){
    const b=Buffer.from(s), n='@text'+constID++;
    globals.push(n+' = private unnamed_addr constant ['+b.length+' x i8] c"'+[...b].map(x=>'\\'+x.toString(16).padStart(2,'0')).join('')+'"');
    return {n,len:b.length};
  }
  function write(fd,s){const {n,len}=lit(s);emit('call void @write_all(i64 '+fd+', ptr '+n+', i64 '+len+')');}
  function expr(n){
    if(n.kind==='block'&&!n.lets.length)return expr(n.result);
    if(n.kind==='var')return args[f.args.findIndex(a=>a.name===n.name)];
    if(n.kind==='literal'&&n.type==='Int')return String(n.value);
    if(n.kind==='if'){
      const cond=expr(n.cond), yes=next('then'), no=next('else'), end=next('merge');
      emit('br i1 '+cond+', label %'+yes+', label %'+no);
      label(yes);const y=expr(n.yes), yend=block; emit('br label %'+end);
      label(no);const nval=expr(n.no),nend=block;emit('br label %'+end);
      label(end);return reg('phi '+(n.type==='Bool'?'i1':'i64')+' ['+y+', %'+yend+'], ['+nval+', %'+nend+']');
    }
    if(n.kind!=='binary'||!['+','-','*','/','==','!=','>=','>','<','<='].includes(n.op))throw Error('Unsupported native expression.');
    const l=expr(n.left),r=expr(n.right);
    if(n.op==='/'){
      const zero=reg('icmp eq i64 '+r+', 0'), bad=next('trap'), ok=next('div');
      emit('br i1 '+zero+', label %'+bad+', label %'+ok);
      label(bad);emit('call void @trap(i64 '+n.pos.line+', i64 '+n.pos.column+', '+args.map(x=>'i64 '+x).join(', ')+')');emit('ret i32 70');label(ok);
    }
    const arithmetic={'+':'add','-':'sub','*':'mul','/':'sdiv'},comparisons={'==':'eq','!=':'ne','>=':'sge','>':'sgt','<':'slt','<=':'sle'};
    if(arithmetic[n.op])return reg(arithmetic[n.op]+' i64 '+l+', '+r);
    return reg('icmp '+comparisons[n.op]+' '+(n.left.type==='Bool'?'i1':'i64')+' '+l+', '+r);
  }
  functions.push('define i32 @iron_main(ptr %stack) {');label('entry');
  const count=reg('load i64, ptr %stack, align 8'), match=reg('icmp eq i64 '+count+', '+(argc+1));
  emit('br i1 '+match+', label %arg0, label %invalid');
  label('invalid');emit('ret i32 64');
  for(let i=0;i<argc;i++){
    label('arg'+i);
    const slot=reg('getelementptr ptr, ptr %stack, i64 '+(i+2)),ptr=reg('load ptr, ptr '+slot+', align 8');
    const val=reg('call i64 @parse_decimal(ptr '+ptr+')');
    const [lo,hi]=f.args[i].bounds;
    const low=reg('icmp sge i64 '+val+', '+lo), high=reg('icmp sle i64 '+val+', '+hi),good=reg('and i1 '+low+', '+high);
    emit(args[i]+' = add i64 '+val+', 0');
    emit('br i1 '+good+', label %'+(i===argc-1?'body':'arg'+(i+1))+', label %invalid');
  }
  label('body');const value=expr(f.body);
  emit('call void @print_int(i64 1, i64 '+value+')');write(1,'\n');emit('ret i32 0');functions.push('}');
  functions.push('define internal void @trap(i64 %line, i64 %column, '+args.map(x=>'i64 '+x).join(', ')+') {');label('entry');
  write(2,JSON.stringify({format:'IRON-NATIVE/1',version:I.nativeTraceVersion,source}).slice(0,-1)+',"args":[');
  for(let i=0;i<argc;i++){if(i)write(2,',');emit('call void @print_int(i64 2, i64 '+args[i]+')');}
  write(2,'],"line":');emit('call void @print_int(i64 2, i64 %line)');write(2,',"column":');emit('call void @print_int(i64 2, i64 %column)');write(2,'}\n');emit('ret void');functions.push('}');
  return fs.readFileSync(path.join(__dirname,'android-trap-runtime.ll'),'utf8')+'\n'+globals.join('\n')+'\n'+functions.join('\n')+'\n';
}
function executable(source) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-android-trap-'));
  try {
    const obj=run(require('./import-c').python,[path.join(__dirname,'lower.py'),'android'],{input:llvm(source),encoding:null});
    fs.writeFileSync(path.join(dir,'app.o'),obj);
    const linker=process.env.IRON_LLD_DIR?path.join(process.env.IRON_LLD_DIR,'ld.lld'):'ld.lld';
    run(linker,['-static','-pie','--no-dynamic-linker','--no-undefined','-e','_start','-o','app','app.o'],{cwd:dir});
    return fs.readFileSync(path.join(dir,'app'));
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
}
module.exports={executable,llvm};
