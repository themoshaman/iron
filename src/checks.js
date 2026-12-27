// Scope of the guarantees is defined in CONTRACTS.md. No effects run during proofs.
(function(root,factory){
  if(typeof module==='object'&&module.exports){
    const loadedSourceSha256=require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(__filename)).digest('hex');
    module.exports=factory();
    Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
  }
  else root.IronChecks=factory();
})(globalThis,function(){
  'use strict';
  const complexity=typeof module==='object'&&module.exports?require('./complexity'):globalThis.IronComplexity;
  const allocationFree=new Set(['len','at','abs','min','max','all','any','sum','width','starts','allowed','reasons']);
  function check({program,functions,effects,rows,limits,fail,Runtime,walk,checkBound,ceilings}){
    const reports=[],memo=new Map(),visiting=new Set();
    function allocations(f){
      if(memo.has(f))return memo.get(f);
      if(visiting.has(f)||!f.body||effects[f.name].length)return Infinity;
      visiting.add(f);
      let count=0;
      walk(f.body,n=>{
        if(['list','edit'].includes(n.kind))count++;
        if(n.kind==='map')count=Infinity; // unbounded dynamic repetition
        if(n.kind==='binary' && n.op==='+' && n.type!=='Int')count++;
        if(n.kind==='call'){
          if(functions.has(n.name))count+=allocations(functions.get(n.name));
          else if(!allocationFree.has(n.name))count++;
        }
      });
      visiting.delete(f);memo.set(f,count);return count;
    }
    const compare=(a,op,b)=>{
      switch(op){
        case '>=':return a>=b;case '>':return a>b;case '<=':return a<=b;case '<':return a<b;
        case '==':return a===b;case '!=':return a!==b;default:return false;
      }
    };
    function prove(f,c){
      if(effects[f.name].length)fail('PROOF',c.pos,'Only pure functions can carry a proved contract.');
      const names=new Map(f.args.map(a=>[a.name,a]));
      if(names.has('output'))fail('PROOF',f.pos,'The name output is reserved in a contract.');
      function validate(term){
        if(term.constant!==undefined)return;
        const t=term.name==='output'?f.type:names.get(term.name)?.type;
        if(!t || (term.length?!t.startsWith('['):t!=='Int'))fail('PROOF',c.pos,'Expected an integer or a list length in this contract.');
      }
      validate(c.left);validate(c.right);
      // A shape theorem is conditional on returning. No termination claim.
      if(c.left.name==='output' && c.left.length && c.right.length && c.op==='=='){
        const id=c.right.name;
        if(!names.has(id))fail('PROOF',c.pos,'Expected an input list.');
        function same(e) {
          if(e.kind==='var')return e.name===id;
          if(e.kind==='edit')return e.original.value===id;
          if(e.kind==='map')return !e.cond && e.from.kind==='var' && e.from.name===id;
          if(e.kind==='block')return !e.lets.length&&same(e.result);
          if(e.kind==='if')return same(e.yes)&&same(e.no);
          return false;
        }
        if(!same(f.body))fail('PROOF',c.pos,'Length preservation is not established for this expression.');
        return {method:'structural length preservation on return'};
      }
      if(c.left.name==='output' && !c.left.length && c.right.constant!==undefined && f.outputRange){
        const [lo,hi]=f.outputRange, k=c.right.constant;
        if(compare(lo,c.op,k)&&compare(hi,c.op,k)&&(c.op!=='!=' || k<lo || k>hi))
          return {method:'kernel interval',range:[lo,hi]};
      }
      let cardinality=1;
      for(const a of f.args){
        if(!a.bounds)fail('PROOF',c.pos,'Use bounded Int arguments for finite proofs.');
        cardinality*=a.bounds[1]-a.bounds[0]+1;
        if(cardinality>16384)fail('PROOF',c.pos,'More than 16,384 combinations. No proof issued.');
      }
      if(f.args.length>16)fail('PROOF',c.pos,'Too many proof variables.');
      const runtime=new Runtime(functions,{steps:0},{}),env=new Map();
      function value(t,result){
        if(t.constant!==undefined)return t.constant;
        const x=t.name==='output'?result:env.get(t.name);
        return t.length?x.length:x;
      }
      for(let i=0;i<cardinality;i++){
        let index=i;
        for(const a of f.args){
          const n=a.bounds[1]-a.bounds[0]+1;
          env.set(a.name,a.bounds[0]+index%n);index=Math.floor(index/n);
        }
        const witness=()=>JSON.stringify(Object.fromEntries(env));
        let result;
        try{result=checkBound(runtime.evaluate(f.body,env),f.bounds,f.pos);}
        catch(e){fail('PROOF',c.pos,'Evaluation failed on '+witness()+'. '+e.message);}
        if(!compare(value(c.left,result),c.op,value(c.right,result)))
          fail('PROOF',c.pos,'Counterexample '+witness()+' produced '+JSON.stringify(result)+'.');
      }
      return {method:'exhaustive finite domain',cases:cardinality};
    }
    for(const d of program){
      if(ceilings){
        const area=ceilings.find(a=>a.start<=d.span[0] && d.span[1]<=a.end);
        if(!area)fail('CAPABILITY',d.pos,'Missing module permission scope.');
        const needs=d.kind==='use'?[d.path==='std.gpu.map'?'Compute.Gpu':d.path.split('.').slice(0,-1).join('.')]:[...rows.get(d)];
        for(const capability of needs)if(!area.allow.includes(capability))
          fail('CAPABILITY',d.pos,'Undeclared package capability '+capability+' in '+area.name+'.');
      }
      if(d.budgets){
        const {max_alloc,no_blocking_io}=d.budgets;
        if(no_blocking_io && effects[d.name].length)
          fail('BLOCKING',d.pos,'Cannot exclude blocking via '+effects[d.name].join(', ')+'.');
        const bound=max_alloc===undefined?null:allocations(d);
        if(max_alloc!==undefined && (!Number.isFinite(bound)||bound>max_alloc))
          fail('ALLOC',d.pos,'Allocation budget '+max_alloc+' exceeded. Conservative bound '+(Number.isFinite(bound)?bound:'unknown')+'.');
        const work=complexity.analyze({functions,effects,limits,fail},d);
        reports.push({name:d.name,limits:d.budgets,allocationBound:bound,...(work?{work}:{} )});
      }
      for(const c of d.ensures||[])reports.push({name:d.name,line:c.pos.line,...prove(d,c)});
    }
    return reports;
  }
  return {check};
});
