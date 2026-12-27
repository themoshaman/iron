'use strict';
// Deterministic finite grammar search. Product contracts are mathematical, not
// inferred intent. No model calls, effects, deployment, or arbitrary program search.
const I=require('./iron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),cp=require('node:child_process'),crypto=require('node:crypto');
const LIMITS=Object.freeze({inputs:1024,args:4,outputPairs:1000000,terminals:12,attempts:200000,semanticCells:2000000,arithmeticCost:7,conditionalBranchCost:3});
const MAX=BigInt(Number.MAX_SAFE_INTEGER),MIN=-MAX;
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const okInt=x=>x>=MIN&&x<=MAX;
const key=v=>v.join(',');
const cmp=(op,a,b)=>({'==':()=>a===b,'!=':()=>a!==b,'<':()=>a<b,'<=':()=>a<=b,'>':()=>a>b,'>=':()=>a>=b})[op]();
function parse(request){
  if(typeof request!=='string'||request.length>16384)throw Error('Request must be at most 16,384 characters.');
  const cleaned=request.split(/\r?\n/).map(l=>l.replace(/#.*$|\/\/.*$/g,'')).join('\n').trim();
  const parts=cleaned.split(/\bensure\b/),head=parts.shift().trim(),clauses=parts.map(x=>x.trim().replace(/;$/,'').trim());
  if(!clauses.length||clauses.length>8||clauses.some(c=>!c))throw Error('Supply one through eight nonempty ensure clauses.');
  if((head.match(/\bsynthesize\b/g)||[]).length!==1)throw Error('Expected exactly one synthesize signature.');
  const header=head.replace(/\bsynthesize(?:\s+fn)?\s+/,'fn ');
  const pr=I.parse(header+' { 0 }'),f=pr[0];
  if(pr.length!==1||f.kind!=='fn'||f.exported||f.needs!==null||f.ensures.length||
      f.type!=='Int'||f.args.length<1||f.args.length>LIMITS.args||f.args.some(a=>a.type!=='Int'||!a.bounds||a.name==='output')||
      new Set(f.args.map(a=>a.name)).size!==f.args.length)
    throw Error('Use one pure nonexported fn, one to four bounded Int arguments (not output), and Int return.');
  const types=f.args.map(a=>a.name+': Int').concat('output: Int').join(', ');
  const asts=clauses.map(c=>{
    const q=I.compile('fn __synth_contract('+types+')->Bool { '+c+' }');
    if(q.program.length!==1||q.program[0].name!=='__synth_contract'||q.effects.__synth_contract.length)
      throw Error('Each ensure must be one pure boolean mathematical expression.');
    return q.program[0].body;
  });
  const literals=new Set([0,1,2]);
  let usedOutput=false;
  function validate(n){
    if(n.kind==='block'){if(n.lets.length)throw Error('Contract locals unsupported.');validate(n.result);return;}
    if(n.kind==='literal'&&(n.type==='Int'||n.type==='Bool')){
      if(n.type==='Int')literals.add(Math.abs(n.value));return;
    }
    if(n.kind==='var'){if(n.name==='output')usedOutput=true;return;}
    if(n.kind==='unary'&&['-','not'].includes(n.op)){validate(n.arg);return;}
    if(n.kind==='binary'&&['+','-','*','==','!=','<','<=','>','>=','and','or'].includes(n.op)){validate(n.left);validate(n.right);return;}
    if(n.kind==='if'){validate(n.cond);validate(n.yes);validate(n.no);return;}
    throw Error('Contract expression outside exact integer/boolean fragment: '+n.kind+'.');
  }
  asts.forEach(validate);
  if(!usedOutput)throw Error('At least one ensure must constrain output.');
  if(literals.size+f.args.length>LIMITS.terminals)throw Error('Too many grammar terminals; reduce distinct literals or arguments.');
  return {header,f,clauses,asts,literals:[...literals].sort((a,b)=>a-b)};
}
function evalMath(n,env){
  switch(n.kind){
    case 'block':return evalMath(n.result,env);
    case 'var':return env[n.name];
    case 'literal':return n.type==='Int'?BigInt(n.value):n.value;
    case 'unary':return n.op==='-'?-evalMath(n.arg,env):!evalMath(n.arg,env);
    case 'if':return evalMath(evalMath(n.cond,env)?n.yes:n.no,env);
    case 'binary':{
      const a=evalMath(n.left,env);
      if(n.op==='and')return a&&evalMath(n.right,env);
      if(n.op==='or')return a||evalMath(n.right,env);
      const b=evalMath(n.right,env);
      if(n.op==='+')return a+b;if(n.op==='-')return a-b;if(n.op==='*')return a*b;
      return cmp(n.op,a,b);
    }
  }
  throw Error('Invalid mathematical AST.');
}
function containsOutput(n){
  if(n.kind==='var')return n.name==='output';
  return Object.values(n).some(x=>x&&typeof x==='object'&&x.kind&&containsOutput(x));
}
function exactOutput(asts){
  for(const {result:n} of asts)if(n.kind==='binary'&&n.op==='=='){
    if(n.left.kind==='var'&&n.left.name==='output'&&!containsOutput(n.right))return n.right;
    if(n.right.kind==='var'&&n.right.name==='output'&&!containsOutput(n.left))return n.left;
  }
  return null;
}
function rowsFor(spec){
  const {f,asts}=spec;
  const widths=f.args.map(a=>BigInt(a.bounds[1])-BigInt(a.bounds[0])+1n);
  const count=widths.reduce((a,b)=>a*b,1n);
  if(count>BigInt(LIMITS.inputs))throw Error('Input Cartesian product exceeds '+LIMITS.inputs+' tuples.');
  const lo=f.bounds?BigInt(f.bounds[0]):MIN,hi=f.bounds?BigInt(f.bounds[1]):MAX;
  const exact=exactOutput(asts);
  if(!exact&&f.bounds&&count*(hi-lo+1n)>BigInt(LIMITS.outputPairs))
    throw Error('Explicit input/output Cartesian product exceeds '+LIMITS.outputPairs+' pairs.');
  const rows=[],ambiguous=[];
  let checks=0,none=null,unproved=false;
  for(let i=0;i<Number(count);i++){
    let q=BigInt(i),env=Object.create(null),args=[];
    for(let j=0;j<f.args.length;j++){
      const v=BigInt(f.args[j].bounds[0])+q%widths[j];q/=widths[j];
      args.push(Number(v));env[f.args[j].name]=v;
    }
    function allows(output){checks++;env.output=output;return output>=lo&&output<=hi&&asts.every(a=>evalMath(a,env)===true);}
    const feasible=[];
    if(exact){
      const v=evalMath(exact,env);
      if(typeof v!=='bigint')throw Error('Exact output equality must yield an integer.');
      if(allows(v))feasible.push(Number(v));
    }else if(f.bounds){
      // Full finite scan unless two distinct feasible outputs already prove ambiguity.
      for(let v=lo;v<=hi;v++)if(allows(v)){feasible.push(Number(v));if(feasible.length===2)break;}
    }else{
      // Without a finite output declaration we may prove ambiguity by concrete
      // valid witnesses, but cannot prove uniqueness or unsatisfiability by sampling.
      const probes=new Set([0n,1n,-1n,2n,-2n,lo,hi,...spec.literals.flatMap(x=>[BigInt(x),-BigInt(x)]),...args.map(BigInt)]);
      for(const v of probes)if(allows(v)){feasible.push(Number(v));if(feasible.length===2)break;}
      if(feasible.length<2)unproved=true;
    }
    if(feasible.length===0){if((exact||f.bounds)&&none===null)none={args};}
    else if(feasible.length>1){if(!ambiguous.length)ambiguous.push({args,outputs:feasible});}
    else rows.push({args,value:feasible[0]});
  }
  const evidence={inputTuples:Number(count),checkedOutputAssignments:checks,outputDomain:f.bounds||'safe integers',
    determinacyMethod:exact?'exact equality witness per input':f.bounds?'finite output enumeration':'ambiguity witness probes only'};
  if(none)return {status:'unsatisfiable',reason:'No output satisfies every contract for this input.',evidence:{...evidence,counterexample:none}};
  if(ambiguous.length)return {status:'underconstrained',reason:'Two distinct outputs satisfy the contracts for the same input.',evidence:{...evidence,counterexample:ambiguous[0]}};
  if(unproved)return {status:'withheld',reason:'For inequality-only contracts, declare bounded Int output or an exact output equality.',evidence};
  return {status:'determinate',rows,evidence};
}
function search(spec,rows){
  const target=key(rows.map(r=>r.value)),levels=new Map(),seen=new Map(),terminals=[];
  let attempts=0,limit=null;
  const tally=()=>({attempts,semanticStates:seen.size,limits:LIMITS,
    grammar:'vars and nonnegative literals; +, -, * up to 7 expression nodes; single if comparing terminals with +/-/* branches up to 3 nodes; safe intermediate arithmetic'});
  function test(text,values,cost,keep=true){
    if(++attempts>LIMITS.attempts){limit='attempt cap';return null;}
    if(values.some(x=>!Number.isSafeInteger(x)))return null;
    const k=key(values);
    if(k===target)return {text,cost};
    if(!keep||seen.has(k))return null;
    if((seen.size+1)*rows.length>LIMITS.semanticCells){limit='semantic table cell cap';return null;}
    const e={text,values,cost};seen.set(k,e);
    if(!levels.has(cost))levels.set(cost,[]);levels.get(cost).push(e);
    return null;
  }
  const raw=spec.f.args.map((a,j)=>({text:a.name,values:rows.map(r=>r.args[j])}))
    .concat(spec.literals.map(x=>({text:String(x),values:rows.map(()=>x)})));
  for(const e of raw){
    terminals.push({...e,cost:1});
    const found=test(e.text,e.values,1);if(found)return {found,evidence:tally()};if(limit)return {limit,evidence:tally()};
  }
  // Cost-ordered arithmetic enumeration; semantic dedup preserves the
  // least-cost, safe representative of each expression vector.
  for(let cost=3;cost<=LIMITS.arithmeticCost;cost+=2){
    for(let a=1;a<cost-1;a+=2){
      const b=cost-1-a;
      for(const l of levels.get(a)||[])for(const r of levels.get(b)||[])for(const op of ['+','-','*']){
        const values=l.values.map((x,j)=>op==='+'?x+r.values[j]:op==='-'?x-r.values[j]:x*r.values[j]);
        const found=test('('+l.text+' '+op+' '+r.text+')',values,cost);
        if(found)return {found,evidence:tally()};if(limit)return {limit,evidence:tally()};
      }
    }
  }
  // A single conditional, with terminal comparisons and simple branches.
  // Search in increasing interpreter tree work, including both branch blocks.
  const predicates=[];
  for(const l of terminals)for(const r of terminals)for(const op of ['<','<=','==','!=','>=','>']){
    const values=l.values.map((x,j)=>cmp(op,x,r.values[j]));
    if(values.every(Boolean)||!values.some(Boolean))continue;
    const k=values.map(x=>x?'1':'0').join('');
    if(!predicates.some(p=>p.key===k))predicates.push({key:k,values,text:l.text+' '+op+' '+r.text});
  }
  for(const cost of [8,10,12])for(const p of predicates){
    for(const a of [1,3]){
      const b=cost-6-a;if(![1,3].includes(b))continue;
      for(const yes of levels.get(a)||[])for(const no of levels.get(b)||[]){
        const found=test('if '+p.text+' { '+yes.text+' } else { '+no.text+' }',
          p.values.map((v,j)=>v?yes.values[j]:no.values[j]),cost,false);
        if(found)return {found,evidence:tally()};if(limit)return {limit,evidence:tally()};
      }
    }
  }
  return {evidence:tally()};
}
function independentSMT(spec,candidate){
  const f=I.compile(candidate).program[0];
  const run=cp.spawnSync(require('./import-c').python,['-I','-B',path.join(__dirname,'../verification/synthesis.py')],
    {input:JSON.stringify({args:spec.f.args,bounds:spec.f.bounds,contracts:spec.asts,candidate:f.body}),encoding:'utf8',timeout:25000,maxBuffer:1048576});
  if(run.status!==0)throw run.error||Error((run.stderr||'Independent solver failed.').trim().slice(-1000));
  const report=JSON.parse(run.stdout);
  if(report.engine!=='Z3'||report.status!=='proved')throw Error('Independent solver did not issue proof.');
  return report;
}
function candidateSource(spec,found){
  let header=spec.header;
  if(spec.f.budgets?.max_alloc===undefined)header='@max_alloc(0) '+header;
  if(spec.f.budgets?.complexity===undefined)header='@complexity(O(1)) '+header;
  const active=[],sidecar=[];
  for(const clause of spec.clauses){
    let supported=false;
    try{const ast=I.parse(header+' ensure '+clause+' { 0 }');supported=ast.length===1&&ast[0].ensures.length===1;}catch{}
    (supported?active:sidecar).push(clause);
  }
  // Extended mathematics stays in a precise sidecar; do not pass off a comment
  // as a native IRON ensure. The proof receipt contains the original request.
  const source=sidecar.map(c=>c.split(/\r?\n/).map((l,i)=>'# synthesis '+(i===0?'ensure ':'')+l).join('\n')).join('\n')+(sidecar.length?'\n':'')+
    header+'\n'+active.map(c=>'ensure '+c+'\n').join('')+'{ '+found.text+' }\n';
  return {source,active,sidecar};
}
function synthesize(request){
  const base={format:'IRON-SYNTHESIS/1',engineVersion:I.version,requestSha256:typeof request==='string'?sha(request):null,limits:LIMITS};
  let spec,domain;
  try{spec=parse(request);domain=rowsFor(spec);}
  catch(e){return {status:'withheld',reason:e.message,evidence:base};}
  if(domain.status!=='determinate')return {status:domain.status,reason:domain.reason,evidence:{...base,domain:domain.evidence}};
  const enumeration=search(spec,domain.rows);
  const evidence={...base,domain:domain.evidence,grammar:enumeration.evidence};
  if(!enumeration.found){
    const status=enumeration.limit?'search_limit':'grammar_exhausted';
    return {status,reason:enumeration.limit?'Bounded search stopped at '+enumeration.limit+'.':'No expression in the finite supported grammar matched all required outputs.',evidence};
  }
  const generated=candidateSource(spec,enumeration.found);
  let compiled,actual,smt;
  try{
    compiled=I.compile(generated.source);
    actual=I.domain(generated.source,spec.f.name);
    if(actual.length!==domain.rows.length||actual.some((r,i)=>r.error||r.value!==domain.rows[i].value||key(r.args)!==key(domain.rows[i].args)))
      throw Error('Fresh IRON runtime finite-domain validation did not match the mathematical specification.');
    smt=independentSMT(spec,generated.source);
  }catch(e){return {status:'withheld',reason:e.message,evidence};}
  return {status:'synthesized',source:generated.source,evidence:{
    ...evidence,sourceSha256:sha(generated.source),name:spec.f.name,expression:enumeration.found.text,
    expressionCost:enumeration.found.cost,contractClauses:spec.clauses,activeCompilerEnsures:generated.active,
    sidecarMathematicalEnsures:generated.sidecar,checkerGuarantees:compiled.guarantees,finiteDomain:actual,smt,
    scope:'All supported contracts over declared bounded inputs; contracts do not establish intent beyond what they state. Review before use.'}};
}
function nativeValidate(result){
  if(process.platform!=='linux'||process.arch!=='x64')throw Error('Native validation currently requires Linux x86-64.');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'iron-synth-'));
  try{
    const bytes=require('./native').executable(result.source,'linux'),app=path.join(tmp,'candidate');
    fs.writeFileSync(app,bytes,{mode:0o700});
    for(const row of result.evidence.finiteDomain){
      const r=cp.spawnSync(app,row.args.map(String),{encoding:'utf8',timeout:5000,maxBuffer:65536});
      if(r.status!==0||r.stderr||r.stdout!==row.value+'\n')throw Error('Native candidate mismatch for '+JSON.stringify(row.args));
    }
    return {bytes,receipt:{target:'linux-x86_64',cases:result.evidence.finiteDomain.length,sha256:sha(bytes),size:bytes.length}};
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
function write(request,dest,{native=false}={}){
  if(typeof dest!=='string'||!dest||fs.existsSync(dest))throw Error('Choose a new synthesis output directory.');
  const result=synthesize(request);
  if(result.status!=='synthesized')return result;
  let build;
  if(native){
    try{build=nativeValidate(result);result.evidence.native=build.receipt;}
    catch(e){return {status:'withheld',reason:'Requested native validation failed: '+e.message,evidence:{...result.evidence,native:null}};}
  }
  fs.mkdirSync(dest,{mode:0o700});
  for(const [name,bytes] of Object.entries({'request.iron':request,'candidate.iron':result.source,'proof.json':JSON.stringify(result.evidence,null,2)+'\n'}))
    fs.writeFileSync(path.join(dest,name),bytes,{flag:'wx',mode:0o600});
  if(build)fs.writeFileSync(path.join(dest,'candidate.linux-x86_64'),build.bytes,{flag:'wx',mode:0o700});
  return {...result,directory:dest};
}
module.exports={synthesize,write};
