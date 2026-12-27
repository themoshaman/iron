'use strict';
// Independent scalar oracle: no compiler or interpreter evaluation helpers used.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),os=require('node:os');
const MAX=9007199254740991n;
const checked=x=>{if(x>MAX||x< -MAX)throw Error('RANGE');return x};
const outcome=f=>{try{return {ok:true,value:f()}}catch(e){return {ok:false,code:e.message}}};
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const lit=x=>typeof x==='boolean'?String(x):String(x);
const param=(v,t)=>({s:v,t,ev:e=>e[v]});
const constant=(v,t=typeof v==='boolean'?'Bool':'Int')=>({s:lit(v),t,ev:()=>v});
function op(o,a,b){return {s:'('+a.s+' '+o+' '+b.s+')',t:['+','-','*','/','%'].includes(o)?'Int':'Bool',ev:e=>{
 const x=a.ev(e);if(o==='and')return x&&b.ev(e);if(o==='or')return x||b.ev(e);const y=b.ev(e);
 switch(o){case '+':return checked(x+y);case '-':return checked(x-y);case '*':return checked(x*y);case '/':if(y===0n)throw Error('ZERO');return checked(x/y);case '%':if(y===0n)throw Error('ZERO');return x%y;case '<':return x<y;case '<=':return x<=y;case '>':return x>y;case '>=':return x>=y;case '==':return x===y;case '!=':return x!==y;default:throw Error('bad oracle')}
 }}}
function rng(seed){let n=seed>>>0;return k=>{n^=n<<13;n^=n>>>17;n^=n<<5;return (n>>>0)%k}}
const values=[-MAX,-MAX+1n,-4294967296n,-1234n,-3n,-1n,0n,1n,2n,7n,1234n,4294967296n,MAX-1n,MAX];
function generated(seed,count){
 const rand=rng(seed),pick=a=>a[rand(a.length)], x=param('x','Int'),y=param('y','Int'),p=param('p','Bool');
 function expr(t,d){if(d===0||rand(5)===0)return t==='Int'?pick([x,y,constant(pick(values))]):pick([p,constant(false),constant(true)]);
 const k=rand(5);
 if(k===0){let c=expr('Bool',d-1),a=expr(t,d-1),b=expr(t,d-1);return {s:'(if '+c.s+' {'+a.s+'} else {'+b.s+'})',t,ev:e=>c.ev(e)?a.ev(e):b.ev(e)}}
 if(t==='Int'){let a=expr('Int',d-1),b=expr('Int',d-1);if(k===1)return {s:'abs('+a.s+')',t,ev:e=>{let v=a.ev(e);return v<0n?-v:v}};return op(pick(['+','-','*','/','%']),a,b)}
 if(k===1){let a=expr('Bool',d-1);return {s:'(not '+a.s+')',t,ev:e=>!a.ev(e)}}if(k===2)return op(pick(['and','or','==','!=']),expr('Bool',d-1),expr('Bool',d-1));
 return op(pick(['<','<=','>','>=','==','!=']),expr('Int',d-1),expr('Int',d-1))
 }
 const records=[];for(let i=0;i<count;i++){let t=rand(2)?'Int':'Bool',e=expr(t,2+rand(3)),source='fn f(x:Int,y:Int,p:Bool)->'+t+'{'+e.s+'}',calls=[];
 for(let j=0;j<5;j++){let argv=[pick(values),pick(values),Boolean(rand(2))];calls.push({argv,want:outcome(()=>e.ev({x:argv[0],y:argv[1],p:argv[2]}))})}
 records.push({id:'seed-'+seed+'-'+i,source,calls})}return records
}
function canaries(){
 const ret=(id,source,cases)=>({id,source,calls:cases.map(([argv,value])=>({argv,want:value==='TRAP'?{ok:false,code:id.includes('refinement')?'REFINEMENT':id.startsWith('short-')?'ZERO':'RANGE'}:{ok:true,value}}))});
 const r=[];
 for(const o of ['<','<=','>','>=','==','!=']) r.push(ret('cmp-'+o,'fn f(x:Int,y:Int)->Bool{x '+o+' y}',[[-1n,0n],[0n,0n],[1n,0n],[-MAX,MAX],[MAX,-MAX],[MAX,-1n],[-1n,MAX],[MAX,MAX],[-MAX,-MAX]].map(argv=>[argv,op(o,param('x','Int'),param('y','Int')).ev({x:argv[0],y:argv[1]})])));
 r.push(ret('add-overflow-intermediate','fn f(x:Int)->Int{(x+1)-1}',[[[MAX],'TRAP'],[[0n],0n]]),ret('sub-overflow-intermediate','fn f(x:Int)->Int{(x-1)+1}',[[[-MAX],'TRAP'],[[0n],0n]]),ret('mul-overflow-intermediate','fn f(x:Int)->Int{(x*2)/2}',[[[MAX],'TRAP'],[[3n],3n]]),ret('mul-wrap','fn f(x:Int,y:Int)->Int{x*y}',[[[4294967296n,4294967296n],'TRAP'],[[3n,4n],12n]]));
 r.push(ret('precedence','fn f(x:Int,y:Int)->Bool{true == x < y}',[[[1n,2n],true],[[2n,1n],false]]),ret('branch-lexical','fn f(x:Bool)->Int{if x {let a=2 a}else{let a=3 a}}',[[[true],2n],[[false],3n]]));
 r.push(ret('all-arg-refinements','fn f(a:Int[0..3],b:Int[1..4],c:Int[-2..2])->Int{a+b+c}',[[[0n,1n,-2n],-1n],[[4n,1n,0n],'TRAP'],[[0n,0n,0n],'TRAP'],[[0n,5n,0n],'TRAP'],[[0n,1n,-3n],'TRAP'],[[0n,1n,3n],'TRAP']]));
 r.push(ret('return-refinement','fn f(x:Int)->Int[0..5]{x}',[[[1n],1n],[[6n],'TRAP'],[[-1n],'TRAP']]));
 r.push(ret('short-or','fn f(x:Bool)->Bool{x or (1/0>0)}',[[[true],true],[[false],'TRAP']]),ret('short-and','fn f(x:Bool)->Bool{x and (1/0>0)}',[[[false],false],[[true],'TRAP']]));
 let body=Array.from({length:64},(_,i)=>'let a'+i+'='+i).join(' ');r.push(ret('64-locals','fn f()->Int{'+body+' a63}',[[[],63n]]));
 return r
}
const invalid=[
 ['branch-leak','fn f(p:Bool)->Int{let q=if p {let a=1 a}else{2} a}'],
 ['branch-cross-leak','fn f(p:Bool)->Int{if p {let a=1 a}else{a}}'],
 ['bad-name','fn f()->Int{let 2x=1 2x}'],
 ['bad-op','fn f()->Bool{1 = 1}'],
 ['bad-char','fn f()->Int{1 $ 2}'],
 ['unclosed-comment-char','fn f()->Int{1 / / 2}'],
 ['invalid-return-type','fn f()->Bool{1}'],
 ['invalid-let-type','fn f()->Int{let x:Bool=1 x}'],
 ['wrong-arity','fn g(x:Int)->Int{x} fn f()->Int{g()}'],
 ['huge-literal','fn f()->Int{9007199254740992}'],
 ['dup-local','fn f()->Int{let x=1 let x=2 x}'],
 ['trailing-malformed','fn f()->Int{1} @'],
 ['unclosed-brace','fn f()->Int{1'],
 ['empty',''],
 ['bad-range','fn f(x:Int[3..1])->Int{x}'],
 ['non-scalar-profile','fn f(x:Text)->Text{x}'],
 ['bool-order','fn f()->Bool{true < false}'],
 ['65-locals','fn f()->Int{'+Array.from({length:65},(_,i)=>'let a'+i+'='+i).join(' ')+' a64}']
];
const unsupported=new Set(['non-scalar-profile','65-locals']);
function malformedGenerated(seed,count){
 const rand=rng(seed),records=[];
 for(let i=0;i<count;i++){let n=rand(10000),m=rand(10000),v='fn bad'+i+'(x:Int)->Int{ x+'+n+' }',k=i%6;
 let text=[v.replace('x+','x $ +'),v.slice(0,-1),v.replace('x+','x && '),v.replace('x+'+n,'x+'),v.replace('x+'+n,'('+n+'+'+m),v+' @'][k];
 records.push(['malformed-'+seed+'-'+i,text]);}
 return records;
}
function getRuntime(root){return {I:require(path.join(root,'src/iron.js')),compile:require(path.join(root,'src/bootstrap-normal-guest.js')).compileNormalWith}}
function stringify(v){return JSON.stringify(v,(_,x)=>typeof x==='bigint'?x+'n':x)}
function compare(a,b){return a.ok===b.ok&&(!a.ok||a.value===b.value)}
function assess(root,bin,records,malformed,limit=60,checkInterpreter=true){
 const {I,compile}=getRuntime(root), totals={programs:0,compiled:0,compileRejected:0,plannedCalls:0,executedCalls:0,interpreterCalls:0,oracleTraps:0,guestTraps:0,hostTraps:0,invalidCases:0,invalidGuestRejected:0,invalidHostRejected:0,unsupportedCases:0,unsupportedGuestRejected:0,failures:0}, failures=[];
 function fail(r,kind,extra){totals.failures++;if(failures.length<limit)failures.push({id:r.id,source:r.source,kind,...extra})}
 for(const r of records){totals.programs++;totals.plannedCalls+=r.calls.length;let guest;
 try{guest=new WebAssembly.Instance(new WebAssembly.Module(compile(bin,r.source))).exports;totals.compiled++}catch(e){totals.compileRejected++;fail(r,'valid-guest-compile-rejected',{message:e.message});}
 for(const c of r.calls){if(c.want.ok===false)totals.oracleTraps++;let w=c.want;
 if(checkInterpreter){totals.interpreterCalls++;let h=I.execute(r.source+'\nemit f('+c.argv.map(lit).join(',')+')');let host=h.status==='ok'?{ok:true,value:typeof h.output[0]==='boolean'?h.output[0]:BigInt(h.output[0])}:{ok:false,code:h.error.code};if(!host.ok)totals.hostTraps++;if(!compare(host,w)||!host.ok&&host.code!==w.code)fail(r,'interpreter-oracle-disagreement',{args:c.argv,host,want:w});}
 if(guest){totals.executedCalls++;let g;try{let v=guest.f(...c.argv.map(x=>typeof x==='boolean'?(x?1n:0n):x));g={ok:true,value:typeof w.value==='boolean'?Boolean(v):v};if(typeof w.value==='boolean'&&v!==0n&&v!==1n)throw Error('invalid-bool-result')}catch(e){g={ok:false,code:e.constructor.name};totals.guestTraps++}if(!compare(g,w))fail(r,'guest-oracle-disagreement',{args:c.argv,guest:g,want:w})}
 }}
 for(const [id,source] of malformed){let u=unsupported.has(id);totals[u?'unsupportedCases':'invalidCases']++;let gr=false;try{compile(bin,source)}catch{gr=true}if(gr)totals[u?'unsupportedGuestRejected':'invalidGuestRejected']++;else fail({id,source},u?'unsupported-profile-accepted':'invalid-source-accepted',{});if(checkInterpreter){let h=I.execute(source,{mode:'check'});if(!u&&h.status==='error')totals.invalidHostRejected++;if(!u&&h.status!=='error')fail({id,source},'host-accepted-invalid',{})}}
 return {totals,failures}
}
function run(root,compiler,count){
 let bin=fs.readFileSync(compiler),seeds=[0x621d2aa1,0x83170053,0xdead10c1],records=[...canaries(),...seeds.flatMap(s=>generated(s,count))];
 const malformed=[...invalid,...seeds.flatMap(s=>malformedGenerated(s,100))];
 const result=assess(root,bin,records,malformed);
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-temper-entry-')),src=path.join(dir,'sample.iron'),out=path.join(dir,'sample.wasm');
 fs.writeFileSync(src,canaries()[0].source);const cli=cp.spawnSync(process.execPath,[path.join(root,'iron.js'),'bootstrap','normal',src,'-o',out,'--compiler',compiler,'--sha256',sha(bin)],{encoding:'utf8'});let entry;
 try{entry={exit:cli.status,output:JSON.parse(cli.stdout),sampleResult:String(new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(out))).exports.f(1n,2n))}}catch(e){entry={exit:cli.status,stdout:cli.stdout,stderr:cli.stderr,error:e.message}}
 fs.rmSync(dir,{recursive:true,force:true});
 return {compilerSha256:sha(bin),compilerBytes:bin.length,seeds,countPerSeed:count,distinctGeneratedSources:new Set(records.filter(r=>r.id.startsWith('seed-')).map(r=>r.source)).size,distinctSourceStrings:new Set(records.map(r=>r.source)).size,corpusSha256:sha(stringify(records)),malformedCorpusSha256:sha(stringify(malformed)),entry,...result}
}
if(require.main===module){let [root,bin,count='100']=process.argv.slice(2);console.log(JSON.stringify(run(path.resolve(root),path.resolve(bin),Number(count)),(_,v)=>typeof v==='bigint'?v+'n':v,2))}
module.exports={canaries,invalid,generated,assess,run,sha,stringify};
function stackProbe(root,compiler){
 const bin=fs.readFileSync(compiler),{I,compile}=getRuntime(root),results=[];
 for(const [locals,repeat] of [[53,8],[60,40]]){
  const source='fn f(x:Int)->Int{\n'+Array.from({length:locals},(_,i)=>'let s'+i+' = '+ '(x + 1) * 2 - '.repeat(repeat)+'x;').join('\n')+'\ns'+(locals-1)+'\n}';
  let ex,err;try{ex=new WebAssembly.Instance(new WebAssembly.Module(compile(bin,source))).exports}catch(e){err=e.message}
  const calls=[];for(const x of [-3n,0n,2n]){let a=checked(checked(x+1n)*2n),val=a;for(let i=1;i<repeat;i++)val=checked(val-a);val=checked(val-x);
    let host=I.execute(source+'\nemit f('+x+')');let guest;try{if(ex)guest=ex.f(x)}catch(e){guest=e.message}
    calls.push({arg:String(x),expected:String(val),host:host.status==='ok'?String(host.output[0]):host.error,guest:typeof guest==='bigint'?String(guest):guest??null,matched:guest===val&&host.status==='ok'&&BigInt(host.output[0])===val})
  }
  results.push({locals,repeat,sourceBytes:Buffer.byteLength(source),sourceSha256:sha(source),compiled:!!ex,error:err??null,calls})
 }return {compilerSha256:sha(bin),results};
}
module.exports.stackProbe=stackProbe;
