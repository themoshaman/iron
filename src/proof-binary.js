'use strict';
// IRON proof-carrying *restricted WebAssembly* kernel. No arbitrary native-code
// certification: the local compiler, checker, Z3 and WebAssembly engine remain
// trusted. This package is a rechecked claim, not an authenticated signature.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const I=require('./iron'),B=require('./backend');
const FORMAT='IRON-WASM-PROOF/1', LO=-2147483647n,HI=2147483647n;
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const cap=(n,m,label)=>{if(n>m)throw Error(label+' exceeds size limit.');};
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const fileHash=f=>sha(fs.readFileSync(path.join(__dirname,f)));
function tools() {
  const identity={'iron.js':fileHash('iron.js'),'checks.js':fileHash('checks.js'),
    'backend.js':fileHash('backend.js'),'proof-binary.js':fileHash('proof-binary.js'),
    'ownership.py':fileHash('../verification/ownership.py')};
  // v0.5's checker may include the separate complexity pass; adding, removing
  // or changing that dependency invalidates certificates from the old TCB.
  if(fs.existsSync(path.join(__dirname,'complexity.js')))identity['complexity.js']=fileHash('complexity.js');
  // v0.7 binds the actual IRON-written effect checker and its AST bridge.
  if(fs.existsSync(path.join(__dirname,'effect-pass.js')))identity['effect-pass.js']=fileHash('effect-pass.js');
  if(fs.existsSync(path.join(__dirname,'../std/effects.iron')))identity['effects.iron']=fileHash('../std/effects.iron');
  identity['effect-sparse-pass.js']=fileHash('effect-sparse-pass.js');
  identity['effects-sparse.iron']=fileHash('../std/effects-sparse.iron');
  identity['bootstrap-guest.js']=fileHash('bootstrap-guest.js');
  identity['type-pass.js']=fileHash('type-pass.js');
  identity['type-pass.iron']=fileHash('../std/type-pass.iron');
  identity['lexer-pass.js']=fileHash('lexer-pass.js');
  identity['lexer-pass.iron']=fileHash('../std/lexer-pass.iron');
  identity['lexer-wasm.iron']=fileHash('../std/lexer-wasm.iron');
  identity['resolver-pass.js']=fileHash('resolver-pass.js');
  identity['ownership-pass.js']=fileHash('ownership-pass.js');
  identity['global-pass.js']=fileHash('global-pass.js');
  identity['global-pass.iron']=fileHash('../std/global-pass.iron');
  identity['ownership-pass.iron']=fileHash('../std/ownership-pass.iron');
  identity['bootstrap-normal-guest.js']=fileHash('bootstrap-normal-guest.js');
  identity['resolver.iron']=fileHash('../std/resolver.iron');
  identity['resolver-compiler.wasm']=fileHash('../evidence/temper/bootstrap-fixed-point/stage2.wasm');
  identity['refinement-pass.js']=fileHash('refinement-pass.js');
  identity['refinement-pass.iron']=fileHash('../std/refinement-pass.iron');
  identity['parser-pass.js']=fileHash('parser-pass.js');
  identity['parser-pass.iron']=fileHash('../std/parser-pass.iron');
  for(const f of ['selfhost-backend.js','selfhost-parser.js','../std/selfhost-wasm.iron','../std/selfhost-kernel-parser.iron'])identity[f]=fileHash(f);
  return identity;
}
// The compiler/backend exports are already loaded in this Node process. Never
// attach a newly changed on-disk digest to an older loaded implementation.
// Resources/solver bridge are also pinned until restart to prevent mid-issue drift.
const loadedTooling=Object.freeze(tools());
const loadedModules=Object.freeze({'iron.js':I.loadedSourceSha256,'checks.js':require('./checks').loadedSourceSha256,'complexity.js':require('./complexity').loadedSourceSha256,'effect-pass.js':require('./effect-pass').loadedSourceSha256,'effect-sparse-pass.js':require('./effect-sparse-pass').loadedSourceSha256,'bootstrap-guest.js':require('./bootstrap-guest').loadedSourceSha256,'type-pass.js':require('./type-pass').loadedSourceSha256,'lexer-pass.js':require('./lexer-pass').loadedSourceSha256,'parser-pass.js':require('./parser-pass').loadedSourceSha256,'refinement-pass.js':require('./refinement-pass').loadedSourceSha256,'resolver-pass.js':require('./resolver-pass').loadedSourceSha256,'ownership-pass.js':require('./ownership-pass').loadedSourceSha256,'global-pass.js':require('./global-pass').loadedSourceSha256,'bootstrap-normal-guest.js':require('./bootstrap-normal-guest').loadedSourceSha256,'backend.js':B.loadedSourceSha256,'selfhost-backend.js':require('./selfhost-backend').loadedSourceSha256,'selfhost-parser.js':require('./selfhost-parser').loadedSourceSha256});
function stableTools(){
  for(const [name,digest] of Object.entries(loadedModules))need(typeof digest==='string'&&digest===loadedTooling[name],'Loaded proof compiler/verifier changed before proof import; restart before proof issuance or verification.');
  need(canonical(tools())===canonical(loadedTooling),'Loaded proof compiler/verifier changed; restart before proof issuance or verification.');
  return {...loadedTooling};
}
// We lower from the typed source tree independently of backend.js. BigInt is
// used even though the public domain is i32; no rounding may enter the witness.
function shape(source) {
  need(typeof source==='string','Expected source text.');
  cap(Buffer.byteLength(source),I.limits.source,'Source');
  const {program,effects,guarantees}=I.compile(source,{strictTypes:true});
  const kernels=program.filter(d=>d.kind==='kernel');
  need(kernels.length===1&&program.every(d=>['kernel','mode'].includes(d.kind)),
    'Proof supports a standalone one-kernel file only; no dependencies or host code.');
  const k=kernels[0],arg=k.args[0];
  need(k.args.length===1&&arg.type==='Int'&&k.type==='Int'&&Array.isArray(arg.bounds)
    &&arg.bounds.length===2&&arg.bounds.every(Number.isSafeInteger)&&!effects[k.name]?.length,
    'Proof requires a bounded, pure integer kernel.');
  const [lo,hi]=arg.bounds.map(BigInt);need(lo>=LO&&hi<=HI&&lo<=hi,'Invalid signed i32 domain.');
  const ops=[],nodes=[];
  function push(op,args,range) {
    const [a,b]=range;
    need(a>=LO&&b<=HI&&a<=b,'Cannot prove non-sentinel signed i32 intermediate range.');
    cap(nodes.length,2047,'Kernel operation count');
    const node={id:'n'+nodes.length,op,args,range:[Number(a),Number(b)]};
    nodes.push(node);
    return {id:node.id,range};
  }
  function atom(n) {
    if(n.kind==='block'&&n.lets.length===0)return atom(n.result);
    if(n.kind==='var') {
      need(n.name===arg.name,'Unexpected variable.');
      ops.push(['input']);return push('input',[],[lo,hi]);
    }
    if(n.kind==='literal') {
      need(Number.isSafeInteger(n.value),'Expected integer constant.');
      ops.push(['const',n.value]);return push('const',[n.value],[BigInt(n.value),BigInt(n.value)]);
    }
    if(n.kind==='unary'&&n.op==='-') {
      ops.push(['const',0]);const zero=push('const',[0],[0n,0n]),a=atom(n.arg);
      return combine('-',zero,a);
    }
    need(n.kind==='binary'&&['+','-','*'].includes(n.op),'Unsupported proof expression.');
    const a=atom(n.left),b=atom(n.right);return combine(n.op,a,b);
  }
  function combine(op,a,b){
    const points=a.range.flatMap(x=>b.range.map(y=>op==='+'?x+y:op==='-'?x-y:x*y));
    const min=points.reduce((x,y)=>x<y?x:y),max=points.reduce((x,y)=>x>y?x:y);
    ops.push([op]);return push(op,[a.id,b.id],[min,max]);
  }
  const result=atom(k.body),range=result.range.map(Number);
  if(k.bounds)need(range[0]>=k.bounds[0]&&range[1]<=k.bounds[1],'Unproved output refinement.');
  const term=t=>{
    need(!t.length,'List length is outside the restricted scalar profile.');
    if(t.constant!==undefined){need(Number.isSafeInteger(t.constant),'Noninteger contract constant.');return t.constant;}
    if(t.name==='output')return result.id;
    need(t.name===arg.name,'Unknown contract variable.');return 'x';
  };
  const contracts=(k.ensures||[]).map(c=>({left:term(c.left),op:c.op,right:term(c.right)}));
  return {entry:'iron_'+k.name,input:[Number(lo),Number(hi)],output:range,ops,nodes,
    result:result.id,contracts,guarantees,budgets:k.budgets||null};
}
function z3(s) {
  const int=n=>n<0?'(- '+String(-n)+')':String(n);
  const term=n=>typeof n==='number'?int(n):n;
  const between=(v,r)=>'(and (<= '+int(r[0])+' '+v+') (<= '+v+' '+int(r[1])+'))';
  const pre=['(set-option :timeout 3000)','(declare-const x Int)','(assert '+between('x',s.input)+')'];
  const requirements=[];
  for(const n of s.nodes) {
    const expr=n.op==='input'?'x':n.op==='const'?int(n.args[0]):'('+n.op+' '+n.args.join(' ')+')';
    pre.push('(define-fun '+n.id+' () Int '+expr+')');requirements.push(between(n.id,n.range));
  }
  for(const c of s.contracts){
    const a=term(c.left),b=term(c.right);
    need(['==','!=','>','>=','<','<='].includes(c.op),'Unsupported contract comparison.');
    requirements.push(c.op==='!='?'(not (= '+a+' '+b+'))':'('+(c.op==='=='?'=':c.op)+' '+a+' '+b+')');
  }
  const query=pre.join('\n')+'\n(assert (not (and '+requirements.join(' ')+')))\n(check-sat)\n';
  // Recompute the unsatisfiable-negation result on issue *and* verify. We do
  // not trust an arbitrary "unsat" string supplied in the certificate.
  const script=[
    'import sys,json,ctypes as c',
    'sys.path.insert(0,sys.argv[1])',
    'from ownership import solve,lib',
    'lib.Z3_get_full_version.restype=c.c_char_p',
    'lib.Z3_get_full_version.argtypes=[]',
    'print(json.dumps({"result":solve(sys.stdin.read()),"version":lib.Z3_get_full_version().decode()}))'
  ].join('\n');
  const p=spawnSync(process.env.IRON_PYTHON||(process.platform==='win32'?'python':'python3'),
    ['-I','-B','-c',script,path.resolve(__dirname,'../verification')],{
      input:query,encoding:'utf8',timeout:6000,maxBuffer:65536});
  need(!p.error&&p.status===0,'Z3 verifier unavailable or failed.');
  let output;try{output=JSON.parse(p.stdout);}catch(_){throw Error('Invalid Z3 verifier response.');}
  need(output.result==='unsat'&&typeof output.version==='string','Z3 did not discharge the proof; no certificate issued.');
  return {engine:'Z3',version:output.version,result:'unsat',querySha256:sha(query),
    obligations:requirements.length,query};
}
// Independent byte-level witness generator: the only accepted sections are
// fixed type, one local function, one function export, and one code body with
// an i32 domain guard and arithmetic stack instructions. No memory, imports,
// branching loops, calls, indirect calls, or OS effects can be encoded here.
function witness(s) {
  function u(n){const out=[];do{let x=n%128;n=Math.floor(n/128);out.push(x+(n?128:0));}while(n);return out;}
  function signed(n){
    let v=BigInt(n);const out=[];
    for(;;){const b=Number(v&127n);v>>=7n;
      if((v===0n&&!(b&64))||(v===-1n&&(b&64))){out.push(b);return out;}
      out.push(b|128);
    }
  }
  const field=b=>[...u(b.length),...b],section=(i,b)=>[i,...field(b)];
  const name=[...Buffer.from(s.entry,'utf8')];
  const code=[0,0x20,0,0x41,...signed(s.input[0]),0x4e,0x20,0,0x41,...signed(s.input[1]),0x4c,0x71,0x04,0x7f];
  for(const [op,n] of s.ops) {
    if(op==='input')code.push(0x20,0);
    else if(op==='const')code.push(0x41,...signed(n));
    else code.push({'+':0x6a,'-':0x6b,'*':0x6c}[op]);
  }
  code.push(0x05,0x41,...signed(-2147483648),0x0b,0x0b);
  return Buffer.from([0,97,115,109,1,0,0,0,...section(1,[1,0x60,1,0x7f,1,0x7f]),
    ...section(3,[1,0]),...section(7,[1,...field(name),0,0]),...section(10,[1,...field(code)])]);
}
function inspect(binary,s) {
  need(Buffer.isBuffer(binary),'Expected a binary buffer.');
  cap(binary.length,512*1024,'Binary');
  need(binary.equals(witness(s)),'Binary does not match the independent exact bytecode witness.');
  need(WebAssembly.validate(binary),'Invalid WebAssembly module.');
  const mod=new WebAssembly.Module(binary);
  need(WebAssembly.Module.imports(mod).length===0
    &&JSON.stringify(WebAssembly.Module.exports(mod))===JSON.stringify([{name:s.entry,kind:'function'}]),
    'Unexpected WebAssembly module capabilities.');
}
function certificate(source,binary,s) {
  const smt=z3(s);
  return {format:FORMAT,languageVersion:I.version,profile:'standalone-scalar-wasm-i32',
    source,sourceSha256:sha(source),binarySha256:sha(binary),binaryBytes:binary.length,
    tooling:stableTools(),permissionTree:{root:{capabilities:[],dependencies:[]}},
    claims:{entry:s.entry,inputRange:s.input,outputRange:s.output,outsideDomainSentinel:-2147483648,
      intermediateRanges:s.nodes,contracts:s.contracts,checkerGuarantees:s.guarantees,
      declaredBudgets:s.budgets,sourceAllocationConstructionsUpperBound:0,
      excludesHostEffects:true,guestLinearMemoryAbsent:true,
      guestLoopAndCallAbsent:true,wasmImports:[],nativeSafetyCertified:false},
    proof:smt,trust:{signature:false,scope:'Generated standalone WebAssembly module only',
      assumptions:['Trusted local verifier, compiler/checker, Z3 library and WebAssembly engine',
        'No guarantee about embedding host, runtime allocations, wall-clock time, arbitrary native binaries or sandbox replacement']}};
}
function issue(source) {
  stableTools();
  const s=shape(source),binary=B.build(source,'wasm');inspect(binary,s);
  return {binary,certificate:certificate(source,binary,s)};
}
function canonical(v) {
  if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
  if(typeof v==='number'){need(Number.isFinite(v),'Nonfinite certificate value.');return JSON.stringify(v);}
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  need(v&&typeof v==='object','Invalid certificate field.');
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
function verify(binary,proof,expectedSource) {
  need(proof?.format===FORMAT&&typeof proof.source==='string','Missing or unsupported proof.');
  need(Buffer.isBuffer(binary),'Expected a binary buffer.');
  cap(binary.length,512*1024,'Binary');
  cap(Buffer.byteLength(proof.source),I.limits.source,'Source');
  need(proof.binarySha256===sha(binary)&&proof.binaryBytes===binary.length,'Binary hash or length mismatch.');
  need(proof.sourceSha256===sha(proof.source),'Source hash mismatch.');
  if(expectedSource!==undefined)need(proof.source===expectedSource,'Expected source mismatch.');
  // Certificate fields are not trusted. Exact canonical recomputation rejects
  // injected claims, lowered budgets, changed tool hashes, and fake SMT data.
  need(canonical(proof.tooling)===canonical(stableTools()),'Local compiler or verifier digest mismatch.');
  const s=shape(proof.source);
  inspect(binary,s);
  const fresh=certificate(proof.source,binary,s);
  need(canonical(proof)===canonical(fresh),'Certificate claims do not match fresh verification.');
  return {status:'verified',format:FORMAT,profile:fresh.profile,
    binarySha256:fresh.binarySha256,sourceSha256:fresh.sourceSha256,
    claims:fresh.claims,permissionTree:fresh.permissionTree,
    solver:{engine:fresh.proof.engine,version:fresh.proof.version,result:fresh.proof.result},
    trust:fresh.trust};
}
function readCapped(file,limit){need(fs.statSync(file).isFile(),'Expected regular file.');cap(fs.statSync(file).size,limit,'File');const data=fs.readFileSync(file);cap(data.length,limit,'File');return data;}
function write(source,destination){
  need(typeof destination==='string'&&!fs.existsSync(destination),'Choose a new certificate directory.');
  const {binary,certificate:proof}=issue(source);
  fs.mkdirSync(destination,{mode:0o700});
  fs.writeFileSync(path.join(destination,'kernel.wasm'),binary,{flag:'wx'});
  fs.writeFileSync(path.join(destination,'kernel.ironproof.json'),JSON.stringify(proof,null,2)+'\n',{flag:'wx'});
  return {status:'issued',profile:proof.profile,binarySha256:proof.binarySha256,
    sourceSha256:proof.sourceSha256,claims:proof.claims,solver:proof.proof.result,
    trust:proof.trust,files:['kernel.wasm','kernel.ironproof.json']};
}
function verifyFiles(binaryPath,certificatePath,sourcePath){
  return verify(readCapped(binaryPath,512*1024),
    JSON.parse(readCapped(certificatePath,2*1024*1024).toString('utf8')),
    sourcePath===undefined?undefined:readCapped(sourcePath,I.limits.source).toString('utf8'));
}
module.exports=Object.freeze({issue,verify,write,verifyFiles});
