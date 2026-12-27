'use strict';
const loadedSourceSha256=require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(__filename)).digest('hex');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Iron=require('./iron');
const SRC=path.resolve(__dirname,'../std/selfhost-kernel-parser.iron');
function parse(expression,argument){
  const inputs={chars:Array.from(Buffer.from(expression)),argument:Array.from(Buffer.from(argument))};
  if(!inputs.chars.length||inputs.chars.length>256||!inputs.argument.length||inputs.argument.length>128)
    return {eligible:false,reason:'outside-selfhost-byte-bound'};
  const source=fs.readFileSync(SRC,'utf8');
  const r=Iron.execute(source,{inputs});
  if(r.status!=='ok'||r.checks.some(c=>!c.passed))throw Error('IRON kernel parser rejected syntax: '+JSON.stringify(r.error||r.checks));
  if(r.output.length!==1||!Array.isArray(r.output[0]))throw Error('Malformed IRON parser result.');
  if(r.output[0].length===1&&r.output[0][0]===-2)return {eligible:false,reason:'unsupported-token-or-lexer-bound'};
  if(r.output[0].length===1&&r.output[0][0]===-1)throw Error('IRON kernel parser rejected syntax.');
  if(r.output[0].length%2)throw Error('Malformed IRON parser result.');
  const tags=['input','const','+','-','*'];
  const ops=[];let depth=0;
  for(let i=0;i<r.output[0].length;i+=2){
    const [t,v]=r.output[0].slice(i,i+2);
    if(!Object.hasOwn(tags,t)||!Number.isSafeInteger(v))throw Error('Malformed IRON postfix operation.');
    if(t<=1){depth++;ops.push(t===0?['input']:['const',v]);}
    else{if(depth<2)throw Error('IRON postfix stack underflow.');depth--;ops.push([tags[t]]);}
  }
  if(depth!==1)throw Error('IRON postfix stack imbalance.');
  return {eligible:true,ops,engine:'IRON',steps:r.steps,sourceHash:crypto.createHash('sha256').update(source).digest('hex')};
}
function lower(raw,definition,host){
  // The host identifies a validated kernel's body boundary and argument name;
  // IRON independently parses the interior tokens, including unary operators.
  const end=raw.lastIndexOf('}',definition.span[1]-1);
  if(end<definition.body.pos.offset||definition.body.lets.length)return host;
  const expression=raw.slice(definition.body.pos.offset+1,end).trim().replace(/;\s*$/,'');
  const r=parse(expression,definition.args[0].name);
  if(!r.eligible)return host;
  if(JSON.stringify(r.ops)!==JSON.stringify(host.ops))throw Error('IRON kernel parser diverged from independent host parser.');
  return {...host,ops:r.ops};
}
module.exports={parse,lower};

Object.defineProperty(module.exports,'loadedSourceSha256',{value:loadedSourceSha256});
