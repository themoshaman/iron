'use strict';
// Freestanding Windows x64 executable for the same bounded pure fn subset as
// Linux native.js portable(). No downloaded runtime; import libraries contain
// only symbol names and are built in a private temp directory, never shipped.
const I=require('./iron'),fs=require('node:fs'),path=require('node:path'),
  cp=require('node:child_process');
function checked(source) {
  const {program,effects}=I.compile(source),f=program[0];
  if(program.length!==1||f.kind!=='fn'||f.type!=='Int'||effects[f.name].length||
     !f.args.length||f.args.length>8||f.args.some(a=>a.type!=='Int'||!a.bounds))
    throw Error('Windows native trap backend needs one pure bounded integer function.');
  const rows=I.domain(source,f.name);
  return {f,rows};
}
function evaluated(source) {
  const {f,rows}=checked(source);
  const args=f.args.map((_,i)=>'%a'+i),param=args.map(a=>'i64 '+a).join(', ');
  let code=[],seq=0,here='entry';
  const val=()=>'%v'+seq++,label=()=> 'L'+seq++;
  function block(name){code.push(name+':');here=name;}
  function add(op){const v=val();code.push('  '+v+' = '+op);return v;}
  function br(name){code.push('  br label %'+name);}
  function conditional(v,yes,no){code.push('  br i1 '+v+', label %'+yes+', label %'+no);}
  function expr(n) {
    if(n.kind==='block'&&!n.lets.length)return expr(n.result);
    if(n.kind==='var'){
      const a=args[f.args.findIndex(a=>a.name===n.name)];
      if(a===undefined)throw Error('Unexpected native variable.'); return a;
    }
    if(n.kind==='literal'&&n.type==='Int')return String(n.value);
    if(n.kind==='if'){
      const condition=add('icmp ne i64 '+expr(n.cond)+', 0');
      const yes=label(),no=label(),join=label();
      conditional(condition,yes,no);
      block(yes);const y=expr(n.yes),ya=here;br(join);
      block(no);const x=expr(n.no),xa=here;br(join);
      block(join);return add('phi i64 [ '+y+', %'+ya+' ], [ '+x+', %'+xa+' ]');
    }
    if(n.kind!=='binary'||!['+','-','*','/','==','!=','>=','>','<','<='].includes(n.op))
      throw Error('Unsupported native expression.');
    const l=expr(n.left),r=expr(n.right);
    if(n.op==='/'){
      const z=add('icmp eq i64 '+r+', 0'),trap=label(),ok=label();
      conditional(z,trap,ok);block(trap);
      code.push('  call void @iron_trap(i64 '+n.pos.line+', i64 '+n.pos.column+', '+param+')');
      code.push('  unreachable');block(ok);
      return add('sdiv i64 '+l+', '+r);
    }
    const ar={'+':'add','-':'sub','*':'mul'}[n.op];
    if(ar)return add(ar+' i64 '+l+', '+r);
    const cmp={ '==':'eq','!=':'ne','>':'sgt','<':'slt','>=':'sge','<=':'sle' }[n.op];
    const b=add('icmp '+cmp+' i64 '+l+', '+r);return add('zext i1 '+b+' to i64');
  }
  block('entry');const out=expr(f.body);code.push('  ret i64 '+out);
  const declaration='declare void @iron_trap(i64, i64, '+args.map(()=> 'i64').join(', ')+') noreturn\n';
  return {f,rows,args,param,declaration,
    evalIR:'define i64 @iron_eval('+param+') {\n'+code.join('\n')+'\n}\n'};
}
function LLVMbytes(name,s){
  const b=Buffer.from(s,'utf8'),lit=Array.from(b,x=>'\\'+x.toString(16).padStart(2,'0').toUpperCase()).join('');
  return {name,len:b.length,definition:'@'+name+' = private unnamed_addr constant ['+b.length+' x i8] c"'+lit+'"\n'};
}
// Strict decimal parser: optional ASCII leading whitespace/sign, complete
// token required, never wraps and never accepts values outside exact Int range.
const parser=String.raw`
define i1 @parse_int(ptr %p, ptr %result) {
entry:
  br label %skip
skip:
  %s = phi ptr [ %p, %entry ], [ %snext, %skip_more ]
  %c = load i16, ptr %s, align 2
  %space = icmp eq i16 %c, 32
  %ge9 = icmp uge i16 %c, 9
  %le13 = icmp ule i16 %c, 13
  %range = and i1 %ge9, %le13
  %white = or i1 %space, %range
  br i1 %white, label %skip_more, label %sign
skip_more:
  %snext = getelementptr i16, ptr %s, i64 1
  br label %skip
sign:
  %minus = icmp eq i16 %c, 45
  %plus = icmp eq i16 %c, 43
  %signed = or i1 %minus, %plus
  %after = getelementptr i16, ptr %s, i64 1
  %first = select i1 %signed, ptr %after, ptr %s
  br label %loop
loop:
  %q = phi ptr [ %first, %sign ], [ %next, %digit_ok ]
  %n = phi i64 [ 0, %sign ], [ %value, %digit_ok ]
  %seen = phi i1 [ false, %sign ], [ true, %digit_ok ]
  %x = load i16, ptr %q, align 2
  %end = icmp eq i16 %x, 0
  br i1 %end, label %done, label %digit
digit:
  %lower = icmp uge i16 %x, 48
  %upper = icmp ule i16 %x, 57
  %decimal = and i1 %lower, %upper
  %below = icmp ule i64 %n, 900719925474099
  %safe = and i1 %decimal, %below
  br i1 %safe, label %accumulate, label %invalid
accumulate:
  %digit16 = sub i16 %x, 48
  %d = zext i16 %digit16 to i64
  %mul = mul i64 %n, 10
  %value = add i64 %mul, %d
  %fits = icmp ule i64 %value, 9007199254740991
  br i1 %fits, label %digit_ok, label %invalid
digit_ok:
  %next = getelementptr i16, ptr %q, i64 1
  br label %loop
done:
  br i1 %seen, label %success, label %invalid
success:
  %neg = sub i64 0, %n
  %number = select i1 %minus, i64 %neg, i64 %n
  store i64 %number, ptr %result, align 8
  ret i1 true
invalid:
  ret i1 false
}
`;
const output=String.raw`
declare dllimport ptr @GetStdHandle(i32)
declare dllimport i32 @WriteFile(ptr, ptr, i32, ptr, ptr)
declare dllimport void @ExitProcess(i32) noreturn
declare dllimport ptr @GetCommandLineW()
declare dllimport ptr @CommandLineToArgvW(ptr, ptr)
define void @emit(ptr %h, ptr %p, i32 %length) {
entry:
  %written = alloca i32, align 4
  br label %loop
loop:
  %buf = phi ptr [ %p, %entry ], [ %nextbuf, %more ]
  %remaining = phi i32 [ %length, %entry ], [ %left, %more ]
  %done = icmp eq i32 %remaining, 0
  br i1 %done, label %finish, label %write
write:
  store i32 0, ptr %written, align 4
  %r = call i32 @WriteFile(ptr %h, ptr %buf, i32 %remaining, ptr %written, ptr null)
  %n = load i32, ptr %written, align 4
  %nonzero = icmp ne i32 %r, 0
  %positive = icmp ugt i32 %n, 0
  %within = icmp ule i32 %n, %remaining
  %v = and i1 %positive, %within
  %ok = and i1 %nonzero, %v
  br i1 %ok, label %more, label %fail
more:
  %n64 = zext i32 %n to i64
  %nextbuf = getelementptr i8, ptr %buf, i64 %n64
  %left = sub i32 %remaining, %n
  br label %loop
finish:
  ret void
fail:
  call void @ExitProcess(i32 74)
  unreachable
}
define void @number(ptr %h, i64 %n) {
entry:
  %b = alloca [24 x i8], align 8
  %negative = icmp slt i64 %n, 0
  %neg = sub i64 0, %n
  %abs = select i1 %negative, i64 %neg, i64 %n
  br label %loop
loop:
  %left = phi i64 [ %abs, %entry ], [ %quo, %loop ]
  %i = phi i64 [ 24, %entry ], [ %prev, %loop ]
  %quo = udiv i64 %left, 10
  %rem = urem i64 %left, 10
  %digit = trunc i64 %rem to i8
  %ascii = add i8 %digit, 48
  %prev = sub i64 %i, 1
  %p = getelementptr [24 x i8], ptr %b, i64 0, i64 %prev
  store i8 %ascii, ptr %p, align 1
  %again = icmp ne i64 %quo, 0
  br i1 %again, label %loop, label %sign
sign:
  br i1 %negative, label %minus, label %write
minus:
  %m = sub i64 %prev, 1
  %dash = getelementptr [24 x i8], ptr %b, i64 0, i64 %m
  store i8 45, ptr %dash, align 1
  br label %write
write:
  %start = phi i64 [ %prev, %sign ], [ %m, %minus ]
  %ptr = getelementptr [24 x i8], ptr %b, i64 0, i64 %start
  %len = sub i64 24, %start
  %len32 = trunc i64 %len to i32
  call void @emit(ptr %h, ptr %ptr, i32 %len32)
  ret void
}
`;
function windowsIR(source) {
  const {f,args,param,evalIR}=evaluated(source);
  const literals=[
    LLVMbytes('traceprefix',JSON.stringify({format:'IRON-NATIVE/1',version:I.nativeTraceVersion,source}).slice(0,-1)+',"args":['),
    LLVMbytes('comma',','),LLVMbytes('line','],"line":'),LLVMbytes('column',',"column":'),
    LLVMbytes('traceend','}\n'),LLVMbytes('newline','\n')
  ];
  const emit=(name)=>{const c=literals.find(x=>x.name===name);return '  call void @emit(ptr %h, ptr @'+c.name+', i32 '+c.len+')\n';};
  let trap='define void @iron_trap(i64 %line, i64 %column, '+param+') noreturn {\nentry:\n  %h = call ptr @GetStdHandle(i32 -12)\n'+emit('traceprefix');
  args.forEach((a,i)=>{if(i)trap+=emit('comma');trap+='  call void @number(ptr %h, i64 '+a+')\n';});
  trap+=emit('line')+'  call void @number(ptr %h, i64 %line)\n'+emit('column')+
    '  call void @number(ptr %h, i64 %column)\n'+emit('traceend')+'  call void @ExitProcess(i32 70)\n  unreachable\n}\n';
  let entry='define void @iron_start() noreturn {\nentry:\n  %argc = alloca i32, align 4\n'+
    args.map((_,i)=>'  %slot'+i+' = alloca i64, align 8\n').join('')+
    '  %cmd = call ptr @GetCommandLineW()\n  %argv = call ptr @CommandLineToArgvW(ptr %cmd, ptr %argc)\n'+
    '  %badargv = icmp eq ptr %argv, null\n  br i1 %badargv, label %invalid, label %count\ncount:\n'+
    '  %argcval = load i32, ptr %argc, align 4\n  %correct = icmp eq i32 %argcval, '+(args.length+1)+'\n'+
    '  br i1 %correct, label %arg0, label %invalid\n';
  f.args.forEach((a,i)=>{
    const lo=a.bounds[0],hi=a.bounds[1];
    entry+='arg'+i+':\n  %ptr'+i+' = getelementptr ptr, ptr %argv, i64 '+(i+1)+'\n'+
      '  %txt'+i+' = load ptr, ptr %ptr'+i+', align 8\n  %parsed'+i+' = call i1 @parse_int(ptr %txt'+i+', ptr %slot'+i+')\n'+
      '  br i1 %parsed'+i+', label %bounds'+i+', label %invalid\nbounds'+i+':\n'+
      '  %a'+i+' = load i64, ptr %slot'+i+', align 8\n  %lo'+i+' = icmp sge i64 %a'+i+', '+lo+'\n'+
      '  %hi'+i+' = icmp sle i64 %a'+i+', '+hi+'\n  %valid'+i+' = and i1 %lo'+i+', %hi'+i+'\n'+
      '  br i1 %valid'+i+', label %'+(i===args.length-1?'run':'arg'+(i+1))+', label %invalid\n';
  });
  entry+='run:\n  %result = call i64 @iron_eval('+param+')\n  %h = call ptr @GetStdHandle(i32 -11)\n'+
    '  call void @number(ptr %h, i64 %result)\n'+emit('newline')+'  call void @ExitProcess(i32 0)\n'+
    '  unreachable\ninvalid:\n  call void @ExitProcess(i32 64)\n  unreachable\n}\n';
  return literals.map(x=>x.definition).join('')+output+parser+evalIR+trap+entry;
}
function run(bin,args,opts={}){
  const r=cp.spawnSync(bin,args,{timeout:30000,...opts});
  if(r.status!==0)throw r.error||Error(String(r.stderr||r.signal||'native compiler failed').slice(0,1000));
  return r.stdout;
}
function executable(source,dir){
  const python=require('./import-c').python,lower=path.join(__dirname,'lower.py'),
    ld=process.env.IRON_PE_LD||'ld';
  const make=(name,code)=>fs.writeFileSync(path.join(dir,name),run(python,['-I',lower,'windows'],{input:code}));
  make('app.obj',windowsIR(source));
  // GNU PE ld can synthesize standard import metadata by exporting names from
  // a throwaway DLL of matching name. The fake DLL has no runtime purpose and
  // is deleted before linking app.exe; only the import-library archive remains.
  const imports={
    'KERNEL32.dll':['GetStdHandle','WriteFile','ExitProcess','GetCommandLineW'],
    'SHELL32.dll':['CommandLineToArgvW']
  },libs=[];
  for(const [dll,names] of Object.entries(imports)){
    const stem=dll.toLowerCase().replace('.dll',''),obj=stem+'.obj',def=stem+'.def',lib=stem+'.a';
    make(obj,names.map(n=>'define void @'+n+'() { ret void }\n').join(''));
    fs.writeFileSync(path.join(dir,def),'LIBRARY '+dll+'\nEXPORTS\n '+names.join('\n ')+'\n');
    run(ld,['-mi386pep','--no-insert-timestamp','-shared','-e','0','-o',dll,'--out-implib',lib,obj,def],{cwd:dir});
    fs.unlinkSync(path.join(dir,dll));libs.push(lib);
  }
  run(ld,['-mi386pep','--no-insert-timestamp','--subsystem','console','-e','iron_start','-o','app.exe','app.obj',...libs],{cwd:dir});
  return fs.readFileSync(path.join(dir,'app.exe'));
}
module.exports={evaluated,windowsIR,executable};
