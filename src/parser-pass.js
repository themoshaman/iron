'use strict';
// Only serialization and AST row decoding. The grammar and precedence live in IRON.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const sha=v=>crypto.createHash('sha256').update(v).digest('hex');
const loadedSourceSha256=sha(fs.readFileSync(__filename));
const SOURCE=path.resolve(__dirname,'../std/parser-pass.iron'),MAX_TOKENS=48,MAX_STREAM_TOKENS=96,MAX_DECLARATION_TOKENS=95,MAX_LARGE_STREAM_TOKENS=1024,MAX_LARGE_DECLARATION_TOKENS=1023,MAX_COMPILER_DATA=3000000;
const kinds=['end','int','text','id','symbol'];
function source(){const bytes=fs.readFileSync(SOURCE);return {text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes),sha256:sha(bytes)};}
// The only grammar change is the declared window capacity, not a source
// program or filename exception. The host never supplies declaration cuts.
function largeSource(){
  const base=module.exports.source(),from='if stream {97}',to='if stream {1025}';
  if(sha(Buffer.from(base.text,'utf8'))!==base.sha256||base.text.split(from).length!==2)
    throw Error('Malformed large-parser source basis.');
  const text=base.text.replace(from,to);
  return {text,sha256:sha(Buffer.from(text,'utf8')),baseSha256:base.sha256};
}
function input(tokens){return {values:tokens.map(t=>t.value),kinds:tokens.map(t=>kinds.indexOf(t.kind))};}
function eligibility(tokens){
  if(tokens.length>MAX_TOKENS)return 'outside-guest-token-bound';
  return null;
}
// Preflight is a capacity check only. The incumbent AST does not supply
// window cuts or grammar structure. The guest controls every consumed span.
function streamEligibility(tokens,program){
  if(program.some(d=>!Number.isSafeInteger(d.tokenCount)||d.tokenCount>MAX_LARGE_DECLARATION_TOKENS))return 'outside-guest-token-bound';
  return null;
}
function window(tokens,start,large=false){
  if(!Number.isSafeInteger(start)||start<0||start>=tokens.length-1)throw Error('Malformed parser window start.');
  const end=Math.min(tokens.length-1,start+(large?MAX_LARGE_STREAM_TOKENS:MAX_STREAM_TOKENS)),lastWindow=end===tokens.length-1;
  const rows=tokens.slice(start,end);
  rows.push(lastWindow?tokens[end]:{...tokens[end],kind:'end',value:'<end>'});
  return {tokens:rows,lastWindow,inputs:{...input(rows),stream:true,lastWindow}};
}
function decodeWindow(w,rows){
  if(!Array.isArray(rows)||!Array.isArray(rows[0])||rows[0].length!==1)throw Error('Malformed guest parser window.');
  const consumed=rows[0][0];
  if(!Number.isSafeInteger(consumed)||consumed<1||consumed>w.tokens.length-1||(!w.lastWindow&&consumed===w.tokens.length-1))throw Error('IRON parser disagrees with independent host AST: invalid or incomplete window boundary.');
  const part=w.tokens.slice(0,consumed);part.push(w.tokens.at(-1));
  const decoded=decode(part,rows);
  if(!decoded.accepted)throw Error('IRON parser refused a bounded complete declaration.');
  return {...decoded,consumed};
}
function decode(tokens,rows){
  const malformed=()=>{throw Error('Malformed guest parser rows.');};
  const end=tokens.length-1,stack=[],program=[];
  if(!Array.isArray(rows)||!rows.length||rows.length>tokens.length*3+1||rows.some(row=>!Array.isArray(row)||!row.length||!row.every(Number.isSafeInteger)))malformed();
  if(rows.length===1&&rows[0].length===1&&rows[0][0]===-1)return {accepted:false};
  if(rows[0].length!==1||rows[0][0]!==end)malformed();
  const pos=i=>{if(i<0||i>=end)malformed();return tokens[i];};
  const value=i=>pos(i).value;
  const span=(a,b)=>{if(a<0||b<=a||b>end)malformed();return tokens.slice(a,b).map(t=>t.value).join('');};
  const signed=i=>{const negative=value(i)==='-',t=pos(negative?i+1:i);
    if(t.kind!=='int')malformed();const n=Number(t.value);if(!Number.isSafeInteger(n))malformed();return (negative?-1:1)*n;};
  const bounds=(lo,hi)=>{if((lo===-1)!==(hi===-1))malformed();if(lo===-1)return null;const a=signed(lo),b=signed(hi);if(a>b)malformed();return [a,b];};
  const pop=()=>{if(!stack.length)malformed();return stack.pop();};
  const take=n=>{if(n<0||n>stack.length)malformed();return n?stack.splice(stack.length-n,n):[];};
  let previous=0;
  for(const row of rows.slice(1)){
    const [op,p,a,b,c,d]=row;
    const sizes={1:2,2:2,3:2,4:2,5:3,6:3,7:3,8:2,9:5,10:6,11:13,12:7,13:2,14:2,15:3,16:5,17:3,18:4,19:4,20:2,21:2,22:4,23:5,24:2,25:2,26:3,27:3,28:4,29:3,30:3};
    if(row.length!==sizes[op])malformed();
    if(op===30){
      if(stack.length!==1||p!==previous||a<=p||a>end)malformed();
      const n=pop(),last=pos(a-1);
      if(!['fn','kernel','gate','verify','input','let','emit','guard','mode','use'].includes(n.kind))malformed();
      n.span=[pos(p).offset,last.offset+last.value.length];n.tokenCount=a-p;
      program.push(n);previous=a;continue;
    }
    const at=pos(p);
    switch(op){
      case 1:{
        let literal;
        if(at.kind==='text')literal=JSON.parse(at.value);
        else if(at.kind==='int'){literal=Number(at.value);if(!Number.isSafeInteger(literal))malformed();}
        else if(at.value==='true'||at.value==='false')literal=at.value==='true';
        else malformed();
        stack.push({kind:'literal',pos:at,value:literal});break;
      }
      case 2:stack.push({kind:'var',pos:at,name:at.value});break;
      case 3:stack.push({kind:'unary',pos:at,op:at.value,arg:pop()});break;
      case 4:{const right=pop(),left=pop();stack.push({kind:'binary',pos:at,op:at.value,left,right});break;}
      case 5:stack.push({kind:'call',pos:at,name:at.value,args:take(a)});break;
      case 6:stack.push({kind:'list',pos:at,items:take(a)});break;
      case 7:{const result=pop(),lets=take(a);stack.push({kind:'block',pos:at,lets,result});break;}
      case 8:{const no=pop(),yes=pop(),cond=pop();stack.push({kind:'if',pos:at,cond,yes,no});break;}
      case 9:{
        if((a===-1)!==(b===-1))malformed();
        const node=pop(),moved=c===-1?null:pos(c);
        if(moved&&(node.kind!=='var'||node.pos!==moved))malformed();
        const expr=moved?{kind:node.kind,name:node.name,pos:node.pos}:node;
        stack.push({kind:'let',name:at.value,pos:at,type:a===-1?null:span(a,b),expr,moved});break;
      }
      case 10:stack.push({name:at.value,pos:at,type:span(a,b),bounds:bounds(c,d)});break;
      case 11:{
        const [,,,,,,needCount,contractIndex,endIndex,lo,hi,kernel,ensureCount]=row;
        if((d!==0&&d!==1)||(kernel!==0&&kernel!==1)||needCount< -1)malformed();
        const body=pop(),ensures=take(ensureCount),needs=needCount===-1?null:take(needCount),args=take(a),contract=pos(contractIndex);
        stack.push({kind:kernel?'kernel':'fn',pos:at,name:at.value,args,type:span(b,c),bounds:bounds(lo,hi),body,exported:!!d,needs,contract,endContract:pos(endIndex).offset,ensures});break;
      }
      case 12:{
        if(c!==0&&c!==1)malformed();
        stack.push({kind:'input',pos:at,name:at.value,type:span(a,b),bounds:bounds(d,row[6]),expr:c?pop():null});break;
      }
      case 13:case 14:stack.push({kind:op===13?'emit':'guard',pos:at,expr:pop()});break;
      case 15:stack.push({kind:'mode',pos:at,name:value(a)});break;
      case 16:stack.push({kind:'use',pos:at,path:span(a,b),name:value(c)});break;
      case 17:stack.push(span(p,a));break;
      case 18:{if(b!==0&&b!==1)malformed();const cond=b?pop():null,from=pop(),body=pop();stack.push({kind:'map',pos:at,item:pos(a),from,cond,body});break;}
      case 19:{const rules=take(b),args=take(a);stack.push({kind:'gate',pos:at,name:at.value,args,type:'Decision',rules});break;}
      case 20:{const reason=pop(),cond=pop();stack.push({pos:at,cond,reason});break;}
      case 21:stack.push({pos:at,name:at.value,expr:pop()});break;
      case 22:{const body=pop(),domains=take(b),label=JSON.parse(value(a));stack.push({kind:'verify',pos:at,label,domains,body});break;}
      case 23:stack.push({kind:'edit',pos:at,original:pos(a),loan:pos(b),writes:take(c)});break;
      case 24:{const expr=pop(),index=pop();stack.push({pos:at,index,expr});break;}
      case 25:stack.push({constant:signed(p)});break;
      case 26:if(a!==0&&a!==1)malformed();stack.push({name:at.value,length:!!a});break;
      case 27:{const right=pop(),left=pop();stack.push({pos:at,left,op:value(a),right});break;}
      case 28:{
        const key=at.value;let v;
        if(a===1){if(!['max_alloc','max_time'].includes(key)||pos(b).kind!=='int')malformed();v=Number(value(b));if(!Number.isSafeInteger(v)||v<0)malformed();}
        else if(a===7){if(key!=='no_blocking_io'||b!==0)malformed();v=true;}
        else {
          if(key!=='complexity')malformed();
          if(a===2||a===3||a===4){if(b!==0)malformed();v=a===2?'1':a===3?'n':'n log n';}
          else if(a===5||a===6){if(a===5&&pos(b).kind!=='int')malformed();const degree=a===5?Number(value(b)):b;if(!Number.isSafeInteger(degree)||degree<1||degree>16||(a===6&&degree<2))malformed();v=degree===1?'n':'n^'+degree;}
          else malformed();
        }
        stack.push({budgetKey:key,budgetValue:v});break;
      }
      case 29:{
        if(at.value!=='@'||a<1||a>4)malformed();
        const declaration=pop(),entries=take(a),budgets={};
        if(!['fn','kernel'].includes(declaration.kind))malformed();
        for(const entry of entries){if(!entry||!['max_alloc','max_time','complexity','no_blocking_io'].includes(entry.budgetKey)||Object.hasOwn(budgets,entry.budgetKey))malformed();budgets[entry.budgetKey]=entry.budgetValue;}
        declaration.budgets=budgets;stack.push(declaration);break;
      }
      default:malformed();
    }
  }
  if(stack.length||!program.length||previous!==end)malformed();
  return {accepted:true,program};
}
module.exports={source,largeSource,input,eligibility,streamEligibility,window,decodeWindow,decode,MAX_TOKENS,MAX_STREAM_TOKENS,MAX_DECLARATION_TOKENS,MAX_LARGE_STREAM_TOKENS,MAX_LARGE_DECLARATION_TOKENS,MAX_COMPILER_DATA};
Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
for(const k of ['MAX_LARGE_STREAM_TOKENS','MAX_LARGE_DECLARATION_TOKENS','MAX_COMPILER_DATA'])Object.defineProperty(module.exports,k,{value:module.exports[k],writable:false,configurable:false});
