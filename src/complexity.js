// Conservative integer polynomial upper bounds in a deliberately small pure fragment.
// A work unit is a defined static cost, not elapsed time, instruction count, or WCET.
(function(root,factory){
  if(typeof module==='object'&&module.exports){
    const loadedSourceSha256=require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(__filename)).digest('hex');
    module.exports=factory();
    Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
  }
  else root.IronComplexity=factory();
})(globalThis,function(){
  'use strict';
  const ONE=[1n],ZERO=[0n],N=[0n,1n],MAX_DEGREE=16,MAX_VISITS=100000;
  const scalar=t=>t==='Int'||t==='Bool', list=t=>t==='[Int]'||t==='[Bool]';
  const supported=t=>scalar(t)||list(t);
  const constant=n=>[BigInt(n)];
  const trim=p=>{while(p.length>1&&p.at(-1)===0n)p.pop();return p;};
  const add=(...ps)=>trim(Array.from({length:Math.max(1,...ps.map(p=>p.length))},
    (_,i)=>ps.reduce((s,p)=>s+(p[i]||0n),0n)));
  function mul(a,b){
    if(a.length+b.length-2>MAX_DEGREE)throw Error('Polynomial degree exceeds analyzer limit.');
    const p=Array(a.length+b.length-1).fill(0n);
    for(let i=0;i<a.length;i++)for(let j=0;j<b.length;j++)p[i+j]+=a[i]*b[j];
    if(p.some(x=>x.toString(2).length>2048))throw Error('Polynomial coefficient exceeds analyzer limit.');
    return trim(p);
  }
  const evaluate=(p,n)=>p.reduceRight((s,c)=>s*n+c,0n);
  const display=n=>n<=BigInt(Number.MAX_SAFE_INTEGER)?Number(n):n.toString();
  function signedLiteral(n){
    if(n.kind==='literal'&&n.type==='Int')return BigInt(n.value);
    if(n.kind==='unary'&&n.op==='-'&&n.arg.kind==='literal'&&n.arg.type==='Int')return -BigInt(n.arg.value);
    return null;
  }
  // Given an input list size polynomial, abstract cost counts:
  // 1 per evaluated expression; each list item scanned/copied/produced costs a
  // unit (up to two extra scans when a newly constructed list is charged);
  // one extra unit per call argument, and per local binding/write.
  // We conservatively sum both conditional branches and all short-circuit operands.
  // This is a cost algebra over guest operations, excluding host/runtime internals,
  // argument loading, debug, allocation byte costs and output serialization.
  function bound({functions,effects,limits},root){
    const active=new Set();let visits=0;
    function bump(){if(++visits>MAX_VISITS)throw Error('Static analysis visit limit reached.');}
    function reject(n,why){throw Error(why+' (line '+(n.pos?.line||1)+')');}
    const value=(t,length)=>({type:t,length:list(t)?length:null});
    const result=(t,cost,length)=>({cost,value:value(t,length)});
    function checkType(n,t){if(!supported(t))reject(n,'Unsupported type '+t+' in work proof');}
    function functionCost(f,inputs){
      bump();
      if(!f.body||active.has(f)||effects[f.name]?.length)reject(f,'Recursive, effectful or non-function work is unknown');
      if(!supported(f.type)||f.args.some(a=>!supported(a.type)))reject(f,'Function signature outside bounded work fragment');
      active.add(f);
      try{return expr(f.body,new Map(f.args.map((a,i)=>[a.name,inputs[i]])));}
      finally{active.delete(f);}
    }
    function expr(n,env){
      bump();checkType(n,n.type);
      const sub=m=>expr(m,env);
      switch(n.kind){
        case 'literal':return result(n.type,ONE);
        case 'var':{
          const v=env.get(n.name);if(!v)reject(n,'Unknown value shape');
          return {cost:ONE,value:v};
        }
        case 'block':{
          const local=new Map(env),costs=[ONE];
          for(const l of n.lets){
            const r=expr(l.expr,local); costs.push(r.cost,ONE);
            if(l.moved)local.delete(l.moved.value);
            local.set(l.name,r.value);
          }
          const r=expr(n.result,local);return {cost:add(...costs,r.cost),value:r.value};
        }
        case 'unary':{const r=sub(n.arg);return result(n.type,add(ONE,r.cost));}
        case 'if':{
          const c=sub(n.cond),y=sub(n.yes),x=sub(n.no);
          return result(n.type,add(ONE,c.cost,y.cost,x.cost),list(n.type)?add(y.value.length,x.value.length):null);
        }
        case 'list':{
          const costs=n.items.map(x=>sub(x).cost), length=constant(n.items.length);
          return result(n.type,add(ONE,...costs,mul(constant(2),length)),length);
        }
        case 'map':{
          const from=sub(n.from),l=from.value.length,local=new Map(env);
          if(!l||!scalar(n.from.type.slice(1,-1)))reject(n,'Unknown map source shape');
          local.set(n.item.value,value(n.from.type.slice(1,-1)));
          const cond=n.cond?expr(n.cond,local).cost:ZERO,body=expr(n.body,local).cost;
          return result(n.type,add(ONE,from.cost,mul(l,add(constant(3),cond,body))),l);
        }
        case 'edit':{
          const l=env.get(n.original.value)?.length;
          if(!l)reject(n,'Unknown edit input shape');
          const costs=n.writes.flatMap(w=>[ONE,sub(w.index).cost,sub(w.expr).cost]);
          return result(n.type,add(ONE,mul(constant(2),l),...costs),l);
        }
        case 'binary':{
          const l=sub(n.left),r=sub(n.right),base=add(ONE,l.cost,r.cost);
          if(n.op==='in')return result(n.type,add(base,r.value.length));
          if(n.op==='+'&&list(n.type)){
            const len=add(l.value.length,r.value.length);return result(n.type,add(base,mul(constant(2),len)),len);
          }
          if(!scalar(n.left.type)||!scalar(n.right.type))reject(n,'Unsupported binary operand type');
          return result(n.type,base);
        }
        case 'call':{
          if(n.operation)reject(n,'Host effect work is unknown');
          const a=n.args.map(sub),base=add(ONE,constant(a.length),...a.map(x=>x.cost));
          const f=functions.get(n.name);
          if(f){
            const r=functionCost(f,a.map(x=>x.value));return {cost:add(base,r.cost),value:r.value};
          }
          if(['len','at','abs','min','max'].includes(n.name))return result(n.type,add(base,ONE));
          if(['sum','all','any'].includes(n.name))return result(n.type,add(base,ONE,a[0].value.length));
          if(n.name==='range'){
            const lo=signedLiteral(n.args[0]),hi=signedLiteral(n.args[1]);
            if(lo===null||hi===null)reject(n,'Range needs explicit literal bounds for a work proof');
            const len=hi>lo?hi-lo:0n;
            if(len>BigInt(limits.list))reject(n,'Literal range exceeds runtime list cap');
            return result(n.type,add(base,ONE,mul(constant(2),[len])),[len]);
          }
          reject(n,'Unsupported builtin '+n.name+' in work proof');break;
        }
        default:reject(n,'Unknown expression '+n.kind+' in work proof');
      }
    }
    if(root.args.some(a=>!supported(a.type))||!supported(root.type))
      reject(root,'Function signature outside bounded work fragment');
    const p=functionCost(root,root.args.map(a=>value(a.type,list(a.type)?N:null))).cost;
    // Bound n by the sum of permitted top-level list lengths. Treating each
    // parameter as at most n overestimates lengths but preserves sound bounds.
    const maxN=BigInt(root.args.filter(a=>list(a.type)).length)*BigInt(limits.list);
    return {degree:p.length-1,coefficients:p.map(display),maxInputItems:display(maxN),
      maxWork:evaluate(p,maxN),visits};
  }
  function analyze(ctx,d){
    const {max_time,complexity}=d.budgets;
    if(max_time===undefined&&complexity===undefined)return null;
    let b;
    try{b=bound(ctx,d);}
    catch(e){ctx.fail(max_time!==undefined?'TIME':'COMPLEXITY',d.pos,'No work proof issued: '+e.message+'.');}
    // O(n) is also an upper bound for O(n log n) with n>=2; we do not
    // derive logarithmic terms. Polynomial degree k must not exceed allowed k.
    const allowed=complexity===undefined?MAX_DEGREE:({'1':0,n:1,'n log n':1}[complexity]??Number(complexity.slice(2)));
    if(complexity!==undefined&&b.degree>allowed)
      ctx.fail('COMPLEXITY',d.pos,'Cannot prove O('+complexity+'): polynomial upper-bound degree '+b.degree+' exceeds allowed degree '+allowed+'.');
    if(max_time!==undefined&&b.maxWork>BigInt(max_time))
      ctx.fail('TIME',d.pos,'Abstract work budget '+max_time+' exceeded. Conservative bound '+b.maxWork+'.');
    return {method:'conservative guest-operation polynomial',inputMeasure:'n = sum of scalar-list argument lengths',
      coefficients:b.coefficients,degree:b.degree,maxInputItems:b.maxInputItems,
      workBound:display(b.maxWork),units:'abstract guest work units (not elapsed time or hardware WCET)',
      complexity:complexity===undefined?null:'O('+complexity+')'};
  }
  return {analyze};
});
