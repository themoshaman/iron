'use strict';
// Explicit semantic-check path. Ordinary compiler is allowed in prior
// artifact preparation and independent post-stage comparison, never inside
// the candidate stage. Host transports syntax, guest state and type IDs.
const B=require('./portable-ir'),L=require('./lexer-pass'),P=require('./parser-pass'),R=require('./resolver-pass'),O=require('./ownership-pass'),G=require('./global-pass'),T=require('./type-pass'),Q=require('./refinement-pass'),S=require('./semantic-rules'),F=require('./effect-pass'),W=require('./effect-sparse-pass');
const fs=require('node:fs'),crypto=require('node:crypto');
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
class Reject extends Error{constructor(code,message){super(message);this.code=code;}}
const refuse=(code,msg)=>{throw new Reject(code,msg);};
const need=(ok,code,msg)=>{if(!ok)refuse(code,msg);};
const builtin={number:['Text','Int'],trimEnd:['Text','Text'],width:['Text','Int'],starts:['Text','Text','Bool'],len:['[T]','Int'],unique:['[S]','[S]'],sum:['[Int]','Int'],all:['[Bool]','Bool'],any:['[Bool]','Bool'],at:['[T]','Int','T'],range:['Int','Int','[Int]'],join:['[Text]','Text','Text'],min:['Int','Int','Int'],max:['Int','Int','Int'],abs:['Int','Int'],str:['S','Text'],allowed:['Decision','Bool'],reasons:['Decision','[Text]']};
const codes={Int:1,Bool:2,Text:3,Decision:4,Py:5,S:-1,'[T]':-2,'[S]':-3,T:-4};
const opcodes=['','+','-','*','/','%','<','<=','>','>=','==','!=','in','and','or'];
function enc(t){
 let d=0;while(typeof t==='string'&&t.startsWith('[')&&t.endsWith(']')&&!Object.hasOwn(codes,t)){d++;t=t.slice(1,-1);}
 const k=codes[t];need(Number.isSafeInteger(k)&&d<=8&&(d===0||k>0),'UNSUPPORTED','Unsupported pure type descriptor.');return k+d*8;
}
function concrete(t){const id=enc(t);need(id>0,'UNSUPPORTED','Generic annotation is unsupported.');return id;}
function dec(id){const k=id%8,d=Math.floor(id/8),t=['','Int','Bool','Text','Decision','Py'][k];need(Number.isSafeInteger(id)&&k>0&&k<=5&&d<=8,'TYPE','Guest returned unsupported concrete type.');return '['.repeat(d)+t+']'.repeat(d);}
const literal=n=>{const id=codes[{number:'Int',boolean:'Bool',string:'Text'}[typeof n.value]];need(id>0,'UNSUPPORTED','Unsupported literal payload.');return id;};
function prepare(api){
 need(api&&[api.vm,api.assemble,api.stable,api.withStage].every(f=>typeof f==='function'),'INTERNAL','Trusted semantic runtime not supplied.');
 need(sha(fs.readFileSync(__filename))===loadedSourceSha256,'TCB','Loaded semantic module changed; restart.');
 const g=B.source(),p=P.source(),t=T.source(),q=Q.source(),f=F.source();
 const artifacts={lower:B.compile(g.text),parser:B.compile(p.text),type:B.compile(t.text),refinement:B.compile(q.text),effects:B.compile(f.text)};
 const wideParserArtifactSha256=api.prepareWide?.()??null;
 return {api,g,artifacts,wideParserArtifactSha256,registry:require('./iron').semanticRegistry(),sparse:W.guest(),local:R.guest(),ownership:O.guest(),global:G.guest(),rules:S.guest(),identity:api.stable(),prepared:Object.fromEntries(Object.entries(artifacts).map(([k,a])=>[k,sha(JSON.stringify(a))]))};
}
function parseGuest(raw,p){
 need(typeof raw==='string'&&raw.length<=65536,'UNSUPPORTED','Bounded semantic source.');
 const lexical=L.decode(raw,L.scanWasm(raw).rows);
 need(!lexical.error,lexical.error?.code||'LEX','Guest lexer refused source.');
 const {tokens}=lexical;need(tokens.length>1&&tokens.length<=16001,'UNSUPPORTED','Bounded semantic token count.');
 let cursor=0,parseRows=0,steps=0,wideParserWindows=0;const program=[];
 function window(start,max){
  const end=Math.min(tokens.length-1,start+max),lastWindow=end===tokens.length-1,part=tokens.slice(start,end);
  part.push(lastWindow?tokens[end]:{...tokens[end],kind:'end',value:'<end>'});
  return {tokens:part,lastWindow,inputs:{...P.input(part),stream:true,lastWindow}};
 }
 while(cursor<tokens.length-1){
  let part,r,w=window(cursor,96);
  try{r=p.api.vm(p.artifacts.parser,w.inputs);part=P.decodeWindow(w,r.output[0]);}
  catch(err){
   need(p.wideParserArtifactSha256&&typeof p.api.parseWide==='function','PARSE','Guest parser withheld: '+err.message);
   // Retry only with the compiler-pinned wide parser artifact; no host AST,
   // guessed statement cuts or arbitrary user resource profile.
   w=window(cursor,1024);
   try{r=p.api.parseWide(w.inputs);part=P.decodeWindow(w,r.output[0]);wideParserWindows++;}
   catch(e){refuse('PARSE','Wide guest parser withheld: '+e.message);}
  }
  need(part.consumed<=1023,'UNSUPPORTED','Individual declaration outside 1,023-token semantic parser envelope.');
  cursor+=part.consumed;parseRows+=r.output[0].length-1;steps+=r.steps;program.push(...part.program);
 }
 need(cursor===tokens.length-1&&program.length<=8192,'UNSUPPORTED','Bounded semantic declaration count.');
 return {program,lexTokens:tokens.length,parseRows,parserSteps:steps,wideParserWindows};
}
// Semantic candidate accepts guest-created AST and prior pure artifacts. No
// incumbent type map or scope oracle is called. Every leaf ID is declared
// syntax or an already checked guest judgment.
function checkAst(program,p){
 const {api,artifacts,local,ownership,global,rules}=p;
 const services=new Map(p.registry?.services||[]),keywords=new Set(p.registry?.keywords||[]);
 const direct=new Map(program.map(d=>[d,new Set()])),reverse=new Map();let currentDecl=null;
 const stats={globalCalls:0,localCalls:0,ownershipCalls:0,ruleCalls:0,typeCalls:0,typeRows:0,callSites:0,bindings:0,typedNodes:0,streamedLocalScopes:0,adoptedMoves:0,adoptedEdits:0,refinementQueries:0,refinementNodes:0,contractsProved:0};
 const invoke=(g,name,...v)=>{const n=Number(g[name](...v.map(BigInt)));need(Number.isSafeInteger(n),'MALFORMED','Malformed guest scalar result.');return n;};
 const glob=(name,...v)=>{stats.globalCalls++;return invoke(global.guest,name,...v);};
 const rule=(name,...v)=>{stats.ruleCalls++;return invoke(rules.guest,name,...v);};
 const callableStates=new Map(),callableRows=[null],valueRows=[null],topSeen=new Set(),labelStates=new Map(),contexts=new Map();
 function register(name,kind,signature,decl=null,imported=null){
  const id=callableRows.length,r=glob('globalBind',callableStates.get(name)||0,kind,id);
  need(r>0,'DUPLICATE','Guest refused global callable registration: '+name);
  need(r===kind*65536+id,'MALFORMED','Malformed guest global registration.');
  callableStates.set(name,r);callableRows.push({name,signature,decl,imported});
 }
 for(const [name,sig] of Object.entries(builtin))register(name,1,sig.map(enc));
 function sigOf(name,count=true){
  const id=glob('globalLookup',callableStates.get(name)||0),row=callableRows[id];
  need(id>0&&row,'NAME','Guest refused unknown callable '+name);
  need(row.name===name,'MALFORMED','Guest selected unrelated callable.');
  if(count){stats.callSites++;
   if(row.imported)direct.get(currentDecl).add(row.imported.effect);
   else if(row.decl){if(!reverse.has(row.decl))reverse.set(row.decl,new Set());reverse.get(row.decl).add(currentDecl);}
  }return row;
 }
 const definition=d=>['fn','gate','kernel'].includes(d.kind);
 function supportedDecl(d,index){
  need(['fn','gate','kernel','input','let','emit','verify','guard','mode','use'].includes(d.kind),'UNSUPPORTED','Unsupported declaration '+d.kind);
  need(!d.budgets,'UNSUPPORTED','Allocation/time budgets outside semantic envelope.');
  if(d.kind==='mode')need(index===0&&['script','strict'].includes(d.name),'MODE','Mode must be first and supported.');
  if(definition(d)){
   for(const a of d.args)concrete(a.type);
  }
  if(d.kind==='input')need(!/Decision|Py/.test(d.type),'TYPE','Input cannot supply Decision or Py.');
 }
 for(let i=0;i<program.length;i++)supportedDecl(program[i],i);
 for(const d of program)if(d.kind==='use'){
  const descriptor=services.get(d.path);need(descriptor,'IMPORT','Unknown trusted service '+d.path);
  need(rule('semanticType',5,keywords.has(d.name)?1:0)===1,'IMPORT','Reserved import alias.');
  const sig=descriptor.sig.map(t=>t==='kernel'?0:enc(t));
  register(d.name,3,sig,null,{path:d.path,effect:descriptor.effect});
 }
 for(const d of program)if(definition(d))register(d.name,d.kind==='fn'?4:d.kind==='gate'?5:6,[...d.args.map(a=>concrete(a.type)),concrete(d.type)],d);
 function tape(op,children=[],sig=[],leaf=0){
  const operators=children.map(()=> 'leaf').concat(op),arities=children.map(()=>0).concat(children.length),leaves=children.concat(leaf),signatures=children.map(()=>[]).concat([sig]);
  need(operators.length<=48,'UNSUPPORTED','Type operator fanout exceeds guest tape.');
  let r;try{r=api.vm(artifacts.type,{operators,arities,leaves,signatures});}catch(e){refuse('TYPE','Guest type tape refused '+op+': '+e.message);}
  stats.typeCalls++;const v=r.output[0];need(Array.isArray(v)&&v.length===operators.length&&r.checks.length===2&&r.checks.every(c=>c.passed),'TYPE','Guest type tape refused '+op);
  stats.typeRows+=v.length;const id=v.at(-1);dec(id);return id;
 }
 const leaf=t=>tape('leaf',[],[],t);
 const match=(actual,expected)=>expected?tape('if',[2,actual,expected]):actual;
 const item=t=>tape('call',[t],[-2,-4]);
 const hintItem=t=>rule('semanticType',1,t||0);
 function valueContext(states=new Map(),ids=new Map()){
  const nameOf=n=>n.name??n.value;
  const read=n=>{
   const name=nameOf(n),id=glob('valueRead',states.get(name)||0),row=valueRows[id];
   need(id>0&&row,'NAME','Guest refused unavailable value '+name);
   need(row.name===name,'MALFORMED','Guest chose unrelated value');ids.set(n,id);return row.type;
  };
  return {ids,get:read,
   bind(n,type){const name=nameOf(n),id=valueRows.length,r=glob('valueBind',states.get(name)||0,id);need(r>0,'DUPLICATE','Guest refused duplicate value '+name);need(r===id,'MALFORMED','Malformed guest value bind.');states.set(name,r);valueRows.push({name,type});ids.set(n,id);stats.bindings++;},
   move(b){const name=b.moved.value,id=states.get(name)||0,r=glob('valueMove',id);need(r===-id&&id>0&&valueRows[id]?.name===name,'NAME','Guest refused move of unavailable value.');states.set(name,r);stats.adoptedMoves++;},
   edit(n){need(rule('semanticType',4,states.get(n.loan.value)||0)===1,'LOAN','Guest refused existing edit alias.');let t;try{t=read(n.original);}catch(e){refuse('LOAN',e.message);}stats.adoptedEdits++;return t;},
   child(){return valueContext(new Map(states),ids);}};
 }
 function lexicalContext(d){
  const body=d.body??{kind:'list',items:d.rules.flatMap(r=>[r.cond,r.reason])};
  const pseudo={...d,kind:'fn',body};
  const callBoundary=n=>{const r=callableRows[glob('globalLookup',callableStates.get(n.name)||0)];return r?.name===n.name&&r.imported?.effect==='Compute.Gpu';};
  let plan=R.plan(pseudo,{allowNoUses:true,callBoundary}),owned=false;
  if(!plan.supported&&['ownership-move','ownership-edit'].includes(plan.reason)){plan=R.plan(pseudo,{allowNoUses:true,ownership:true,callBoundary});owned=true;}
  if(!plan.supported){
   // Full-sized components may exceed the indexed 255-event tape. The
   // same streaming global-value guest implements lexical snapshots here;
   // this is another guest path, not incumbent type/namespace fallback.
   need(['event-limit','scope-limit','ast-limit','special-call'].includes(plan.reason),'UNSUPPORTED','Guest lexical tape boundary '+plan.reason);
   stats.streamedLocalScopes++;const ctx=valueContext();d.args.forEach(a=>ctx.bind(a,leaf(concrete(a.type))));return ctx;
  }
  const r=owned?O.run(plan,ownership.guest):R.resolve(plan,local.guest);
  if(owned)stats.ownershipCalls+=r.calls;else stats.localCalls+=r.calls;
  need(r.ok,r.error?.code==='MOVED'?'NAME':r.error?.code||'NAME','Guest refused lexical/ownership scope.');
  const uses=new Map(r.edges.map(([site,id])=>{
   const use=plan.events[site-1],binder=plan.events[id-1];
   need([4,5,6].includes(use?.op)&&binder?.op===3&&use.symbol===binder.symbol,'MALFORMED','Guest lexical edge selected unrelated spelling.');
   return [use.node,id];
  })),binds=new Map(),moves=new Map(),edits=new Map(),ids=new Map();
  plan.events.forEach((e,i)=>{if(e.op===3)binds.set(e.node,i+1);});
  for(const [site,id] of r.moves||[])moves.set(plan.events[site-1].node,id);
  for(const [site,id] of r.edits||[])edits.set(plan.events[site-1].node,id);
  const types=new Map();
  const ctx={ids,get(n){const id=uses.get(n);need(types.has(id),'NAME','Guest-selected lexical binding not typed.');ids.set(n,id);return types.get(id);},
   bind(n,type){const id=binds.get(n);need(id&&!types.has(id),'MALFORMED','Missing/repeated guest lexical binder.');types.set(id,type);ids.set(n,id);stats.bindings++;},
   move(b){need(moves.get(b.expr)===uses.get(b.expr)&&moves.has(b.expr),'MALFORMED','Guest move edge missing.');stats.adoptedMoves++;},
   edit(n){need(edits.get(n.original)===uses.get(n.original)&&edits.has(n.original),'MALFORMED','Guest edit edge missing.');stats.adoptedEdits++;return ctx.get(n.original);},
   child(){return ctx;}};
  d.args.forEach(a=>ctx.bind(a,leaf(concrete(a.type))));return ctx;
 }
 function infer(n,env,hint=0){
  need(n&&++stats.typedNodes<=16000,'UNSUPPORTED','Bounded semantic expression count.');
  let t;
  switch(n.kind){
   case 'literal':t=leaf(literal(n));break;
   case 'var':t=leaf(env.get(n));break;
   case 'unary':t=tape(n.op==='-'?'neg':n.op==='not'?'not':'unsupported',[infer(n.arg,env,n.op==='-'?1:2)]);break;
   case 'binary':{
    const op=opcodes.indexOf(n.op),left=infer(n.left,env,rule('semanticHint',op,0,0)),right=infer(n.right,env,rule('semanticHint',op,left,1));
    t=tape(n.op,[left,right]);break;
   }
   case 'call':{
    const row=sigOf(n.name),sig=row.signature;if(row.imported)n.operation=row.imported.path;
    if(row.imported?.effect==='Compute.Gpu'){
     need(n.args.length===2&&n.args[0].kind==='var','TYPE','GPU expects symbolic kernel and integer list.');
     const name=n.args[0].name,id=glob('globalKernel',callableStates.get(name)||0),kernel=callableRows[id];
     need(id>0&&kernel?.name===name&&kernel.decl?.kind==='kernel','TYPE','Guest refused symbolic kernel target.');
     t=tape('call',[infer(n.args[1],env,9)],[9,9]);
    }else t=tape('call',n.args.map((a,i)=>infer(a,env,sig[i]>0&&i<sig.length-1?sig[i]:0)),sig);
    break;
   }
   case 'list':{
    let h=hintItem(hint),parts=[];
    if(!n.items.length){need(h>0,'TYPE','Guest empty list requires list context.');t=leaf(rule('semanticType',2,h));break;}
    for(const a of n.items){h=infer(a,env,h);parts.push(h);}t=tape('list',parts);break;
   }
   case 'if':{const cond=infer(n.cond,env,2),yes=infer(n.yes,env,hint),no=infer(n.no,env,yes);t=tape('if',[cond,yes,no]);break;}
   case 'map':{const from=infer(n.from,env),child=env.child();child.bind(n.item,item(from));const cond=n.cond?infer(n.cond,child,2):null,body=infer(n.body,child,hintItem(hint));t=tape(n.cond?'map-where':'map',n.cond?[from,cond,body]:[from,body]);break;}
   case 'block':{const child=env.child();for(const b of n.lets){let bt=infer(b.expr,child,b.type?concrete(b.type):0);if(b.moved)child.move(b);child.bind(b,bt);}t=tape('block',[infer(n.result,child,hint)]);break;}
   case 'edit':{const original=env.edit(n),element=rule('semanticType',3,original);need(element>0,'LOAN','Guest edit expects scalar list.');for(const w of n.writes){infer(w.index,env,1);infer(w.expr,env,element);}t=leaf(original);break;}
   default:refuse('UNSUPPORTED','Unsupported expression '+n.kind);
  }
  t=match(t,hint);n.type=dec(t);return t;
 }
 const globalEnv=valueContext();
 for(const d of program){
  currentDecl=d;
  if(definition(d)){
   const ctx=lexicalContext(d);contexts.set(d,ctx);
   if(d.body)infer(d.body,ctx,concrete(d.type));else for(const r of d.rules){infer(r.cond,ctx,2);infer(r.reason,ctx,3);}
   continue;
  }
  if(d.kind==='mode'||d.kind==='use')continue;
  if(d.kind==='input'||d.kind==='let'){
   const r=glob('valueTop',topSeen.has(d.name)?1:0);need(r===1,'DUPLICATE','Guest refused reused top-level value.');topSeen.add(d.name);
   const t=d.expr?infer(d.expr,globalEnv,d.type?concrete(d.type):0):leaf(concrete(d.type));if(d.moved)globalEnv.move(d);globalEnv.bind(d,t);
  }else if(d.kind==='verify'){
   need(typeof d.label==='string'&&d.label.trim().length>0,'DUPLICATE','Empty verification label.');
   const id=labelStates.size+1,r=glob('globalBind',labelStates.get(d.label)||0,1,id);
   need(r>0,'DUPLICATE','Guest refused duplicate verification label.');need(r===65536+id,'MALFORMED','Malformed guest verification label ID.');labelStates.set(d.label,r);
   const ctx=globalEnv.child();for(const dom of d.domains)ctx.bind(dom,item(infer(dom.expr,globalEnv)));
   infer(d.body,ctx,2);
  }else infer(d.expr,globalEnv,d.kind==='guard'?4:0);
 }
 // The graph uses only actual guest-selected declaration/import IDs from
 // inference. The host serializes adjacency and direct capability bits; no
 // incumbent fixed point is invoked. Pure rows are empty by absent seeds.
 let closed=direct,effectClosureEngine='no-direct-effects',effectNodes=0,effectEdges=0;
 if([...direct.values()].some(row=>row.size)){
  const matrix=F.plan(program,direct,reverse);
  if(matrix.eligible){
   const r=api.vm(artifacts.effects,matrix.inputs);closed=F.decode(program,matrix,r.output[0]);effectClosureEngine='IRON';effectNodes=matrix.nodes;effectEdges=matrix.edges;
  }else{
   const sparse=W.plan(program,direct,reverse);need(sparse.eligible,'UNSUPPORTED','Effect graph outside guest envelope.');
   const r=W.run(sparse,p.sparse);closed=W.decode(program,sparse,r);effectClosureEngine='IRON-WASM';effectNodes=sparse.nodes;effectEdges=sparse.edges;
  }
 }
 function masks(actual,want){
  const names=[...new Set([...actual,...want])].sort();need(names.length<=31,'UNSUPPORTED','Capability set outside semantic envelope.');
  const encode=a=>[...new Set(a)].reduce((n,c)=>n+2**names.indexOf(c),0);return [encode(actual),encode(want)];
 }
 const effectRows=Object.fromEntries(program.filter(definition).map(d=>[d.name,[...closed.get(d)].sort()]));
 for(const d of program){
  const actual=[...closed.get(d)],want=d.needs||[],kind=d.kind==='fn'?1:d.kind==='emit'?2:d.kind==='kernel'?3:0,[a,b]=masks(actual,want);
  need(rule('semanticEffectContract',kind,d.exported?1:0,d.needs===null||d.needs===undefined?0:1,a,b,actual.length,want.length)===1,'EFFECT','Guest refused effect placement or declared needs.');
 }
 Object.assign(stats,{effectRows,statementEffects:program.map(d=>[...closed.get(d)].sort()),effectClosureEngine,effectNodes,effectEdges,usesHostOperations:program.some(d=>d.kind==='use')});
 // Independent bounded refinement proof using the existing IRON interval tape.
 function interval(n,ranges){
  const plan=Q.plan(n,ranges);if(!plan.eligible)return null;
  let r;try{r=api.vm(artifacts.refinement,plan.inputs);}catch(e){refuse('UNSUPPORTED','Guest interval resource boundary: '+e.message);}
  const decoded=Q.decode(r.output[0]);stats.refinementQueries++;stats.refinementNodes+=plan.nodes;
  need(!decoded.fallback,'UNSUPPORTED','Guest interval arithmetic envelope.');return decoded.range;
 }
 const subset=(range,required)=>rule('semanticSubset',range?1:0,range?.[0]??0,range?.[1]??0,required[0],required[1])===1;
 const kernelBound=[-2147483647,2147483647],strict=program[0]?.kind==='mode'&&program[0].name==='strict';
 const facts=new Map();
 function walk(x,visit){
  if(!x||typeof x!=='object')return;if(Array.isArray(x)){x.forEach(y=>walk(y,visit));return;}
  if(x.kind)visit(x);
  for(const k of ['expr','body','result','rules','lets','arg','args','left','right','cond','yes','no','from','writes','items','index','reason','domains'])if(x[k])walk(x[k],visit);
 }
 function kernel(n,ranges){const r=interval(n,ranges);need(subset(r,kernelBound),'KERNEL','Guest cannot establish bounded signed kernel expression.');
  if(n.kind==='block')kernel(n.result,ranges);else if(n.kind==='unary')kernel(n.arg,ranges);else if(n.kind==='binary'){kernel(n.left,ranges);kernel(n.right,ranges);}return r;}
 for(const d of program){
  let ranges=definition(d)?new Map(d.args.map(a=>[a.name,a.bounds])):facts;
  if(strict)walk(d,n=>{if(n.kind==='let'&&n.moved&&n!==d&&ranges.has(n.moved.value)){if(ranges===facts)ranges=new Map(facts);ranges.delete(n.moved.value);}});
  if(d.kind==='kernel'){
   need(d.args.length===1&&d.type==='Int'&&subset(d.args[0].bounds,kernelBound),'KERNEL','Kernel signature outside guest interval envelope.');
   d.outputRange=kernel(d.body,ranges);if(d.bounds)need(subset(d.outputRange,d.bounds),'REFINEMENT','Kernel result exceeds contract.');
  }
  if(strict&&d.bounds){const expr=d.kind==='input'?d.expr:d.body;if(expr)need(subset(interval(expr,ranges),d.bounds),'REFINEMENT','Guest cannot prove declared result range.');}
  if(strict)walk(d,n=>{if(n.kind==='call'){const f=sigOf(n.name,false).decl;if(f)f.args.forEach((a,i)=>{if(a.bounds)need(subset(interval(n.args[i],ranges),a.bounds),'REFINEMENT','Guest cannot prove call argument range.');});}});
  if(d.kind==='input')facts.set(d.name,d.bounds);
  if(d.kind==='let'){const r=strict?interval(d.expr,facts):null;if(d.moved)facts.delete(d.moved.value);facts.set(d.name,r);}
 }
 // Two independent proof families: structural list-length on return; kernel
 // interval versus constant. Other finite-domain contracts are withheld,
 // never silently delegated as a guest proof.
 function shape(n,ids,target){
  let op=0,a=0,b=0;
  if(n.kind==='var'){op=1;a=ids.get(n)||0;}
  else if(n.kind==='edit'){op=2;a=ids.get(n.original)||0;}
  else if(n.kind==='map'&&!n.cond&&n.from.kind==='var'){op=3;a=ids.get(n.from)||0;}
  else if(n.kind==='block'&&!n.lets.length){op=4;a=shape(n.result,ids,target);}
  else if(n.kind==='if'){op=5;a=shape(n.yes,ids,target);b=shape(n.no,ids,target);}
  return rule('semanticShape',op,a,b,target);
 }
 for(const d of program)if(d.ensures?.length){
  need(!closed.get(d).size,'PROOF','Effectful contract proof withheld.');
  const states=new Map(),rows=[null];
  function bindTerm(name,type,node){const id=rows.length,r=glob('globalBind',states.get(name)||0,4,id);need(r===4*65536+id,'PROOF','Guest refused contract term collision.');states.set(name,r);rows.push({name,type,node});}
  bindTerm('output',concrete(d.type),null);for(const a of d.args)bindTerm(a.name,concrete(a.type),a);
  function term(x){if(x.constant!==undefined)return null;const id=glob('globalLookup',states.get(x.name)||0),r=rows[id];need(r&&r.name===x.name,'PROOF','Guest refused unknown contract term.');if(x.length)need(hintItem(r.type)>0,'PROOF','Contract length requires list.');else match(r.type,1);return r;}
  for(const c of d.ensures){
   term(c.left);const right=term(c.right);
   if(c.left.name==='output'&&c.left.length&&c.right.length&&c.op==='=='){
    const ids=contexts.get(d).ids,target=ids.get(right?.node)||0;need(shape(d.body,ids,target)===1,'PROOF','Guest cannot establish structural length preservation.');stats.contractsProved++;
   }else if(c.left.name==='output'&&!c.left.length&&c.right.constant!==undefined&&d.outputRange){
    need(rule('semanticIntervalProof',...d.outputRange,opcodes.indexOf(c.op),c.right.constant)===1,'UNSUPPORTED','Guest kernel interval does not establish contract.');stats.contractsProved++;
   }else refuse('UNSUPPORTED','Finite-domain contract proof outside semantic guest envelope.');
  }
 }
 return stats;
}
function stage(raw,p,inputs={},checkOnly=false,compileOnly=false){
 return p.api.withStage(()=>{
  const parsed=parseGuest(raw,p),program=parsed.program,stats=checkAst(program,p);
  const receipt={ordinaryCompilerCallsInsideStage:0,lexTokens:parsed.lexTokens,parseRows:parsed.parseRows,parserSteps:parsed.parserSteps,wideParserWindows:parsed.wideParserWindows,wideParserArtifactSha256:p.wideParserArtifactSha256,...stats,guestTypesCommitted:true,prepared:p.prepared,semanticRulesSha256:p.rules.guestSha256,typedAstSha256:sha(JSON.stringify(program))};
  if(checkOnly)return {program,receipt};
  need(!stats.usesHostOperations,'UNSUPPORTED','Portable semantic execution/artifact does not authorize external effects.');
  const engine=(_source,ins)=>({status:'ok',...p.api.vm(p.artifacts.lower,ins)});
  const artifact=p.api.assemble(program,raw,p.g,p.identity,engine);
  const result=compileOnly?undefined:p.api.vm(artifact,inputs);
  return {artifact,result,program,receipt:{...receipt,artifactSha256:sha(JSON.stringify(artifact))}};
 });
}
function candidate(raw,p,inputs={}){return stage(raw,p,inputs,false);}
function semanticCandidate(raw,p){return stage(raw,p,{},true);}
function semanticCheck(raw,p){
 const got=semanticCandidate(raw,p),I=require('./iron'); // independent post-stage oracle only
 need(sha(fs.readFileSync(__filename))===loadedSourceSha256&&p.identity===p.api.stable(),'TCB','Semantic compiler changed during stage.');
 const ordinary=I.compile(raw);
 need(equal(got.program,ordinary.program)&&equal(got.receipt.effectRows,ordinary.effects)&&equal(got.receipt.statementEffects,ordinary.statementEffects),'ORACLE','Post-stage ordinary typed AST or effect-row mismatch.');
 return {status:'checked',executionAuthorized:false,typedAstExact:true,validatedAgainst:'ordinary-compiler-exact-typed-AST',fullCompilerSelfHosted:false,...got.receipt};
}
function semanticCompile(raw,p){
 const got=stage(raw,p,{},false,true),I=require('./iron'); // independent post-stage oracle
 need(sha(fs.readFileSync(__filename))===loadedSourceSha256&&p.identity===p.api.stable(),'TCB','Semantic compiler changed during stage.');
 const ordinary=I.compile(raw),artifact=B.compile(raw);
 need(equal(got.program,ordinary.program)&&equal(got.receipt.effectRows,ordinary.effects)&&equal(got.receipt.statementEffects,ordinary.statementEffects)&&equal(got.artifact,artifact),'ORACLE','Post-stage typed AST or artifact mismatch.');
 return {artifact:got.artifact,receipt:{status:'verified-artifact',executionAuthorized:false,typedAstExact:true,artifactExact:true,validatedAgainst:'ordinary-compiler-exact-typed-AST-and-artifact',fullCompilerSelfHosted:false,...got.receipt}};
}
function verify(raw,p,inputs={}){
 const got=candidate(raw,p,inputs),I=require('./iron');
 const ordinaryTyped=I.compile(raw).program,ordinary=B.compile(raw),result=I.execute(raw,{inputs});
 need(equal(got.program,ordinaryTyped),'ORACLE','Post-stage ordinary typed AST mismatch.');
 need(result.status==='ok'&&equal(got.artifact,ordinary)&&equal(got.result.output,result.output)&&equal(got.result.checks,result.checks),'ORACLE','Post-stage ordinary artifact/output mismatch.');
 return {status:'verified',typedAstExact:true,output:got.result.output,checks:got.result.checks,...got.receipt};
}
module.exports={prepare,candidate,semanticCandidate,semanticCheck,semanticCompile,checkAst,verify,Reject};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
