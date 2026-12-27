'use strict';
// Strict small JSON codec; JSON remains an IRON Text at the ABI boundary.
const MAX_TEXT=16384, MAX_NODES=4096, MAX_DEPTH=48;
function checkText(s,label='JSON'){
  if(typeof s!=='string'||Buffer.byteLength(s,'utf8')>MAX_TEXT)throw Error(label+' exceeds 16 KiB or is not text.');
  return s;
}
function parse(s){
  checkText(s);let at=0,nodes=0;
  const ws=()=>{while(/[ \t\r\n]/.test(s[at]||'') && at<s.length)at++;};
  const bad=()=>{throw Error('Invalid JSON at offset '+at+'.');};
  const str=()=>{const start=at;if(s[at++]!=='"')bad();while(at<s.length){let c=s[at++];if(c==='"'){try{return JSON.parse(s.slice(start,at));}catch(e){bad();}}
    if(c==='\\'){if(at>=s.length)bad();at++;}else if(c.charCodeAt(0)<32)bad();}bad();};
  function value(depth){
    ws();if(++nodes>MAX_NODES||depth>MAX_DEPTH)throw Error('JSON structure limit exceeded.');
    const c=s[at];
    if(c==='"')return str();
    if(c==='{'||c==='['){at++;ws();const isObject=c==='{',end=isObject?'}':']',out=isObject?Object.create(null):[];
      if(s[at]===end){at++;return out;}
      while(true){ws();if(isObject){if(s[at]!=='"')bad();const k=str();if(Object.hasOwn(out,k))throw Error('Duplicate JSON object key.');ws();if(s[at++]!==':')bad();out[k]=value(depth+1);}else out.push(value(depth+1));
        ws();if(s[at]===end){at++;return out;}if(s[at++]!==',')bad();}
    }
    const m=/^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(s.slice(at));
    if(!m)bad();at+=m[0].length;const v=JSON.parse(m[0]);
    if(typeof v==='number'&&(!Number.isFinite(v)||(Number.isInteger(v)&&!Number.isSafeInteger(v))))throw Error('JSON number outside safe numeric range.');
    return v;
  }
  const v=value(0);ws();if(at!==s.length)bad();return v;
}
function encode(value){return checkText(JSON.stringify(value));}
function pointer(value,p){
  checkText(p,'JSON pointer');
  if(p==='')return value;
  if(!p.startsWith('/'))throw Error('Use a JSON Pointer starting with /.');
  for(let token of p.slice(1).split('/')){
    if(/~(?![01])/.test(token))throw Error('Invalid JSON Pointer escape.');
    token=token.replace(/~1/g,'/').replace(/~0/g,'~');
    if(Array.isArray(value)&&! /^(0|[1-9]\d*)$/.test(token))throw Error('Invalid JSON array index.');
    if(value===null||typeof value!=='object'||!Object.hasOwn(value,token))throw Error('JSON Pointer not found.');
    value=value[token];
  }
  return value;
}
function jsonHandlers(){
  const read=(args)=>pointer(parse(args[0]),args[1]);
  return {
    'Json.parse':args=>encode(parse(args[0])),
    'Json.get':args=>encode(read(args)),
    'Json.getInt':args=>{const v=read(args);if(!Number.isSafeInteger(v))throw Error('JSON value is not an exact Int.');return v;},
    'Json.getText':args=>{const v=read(args);if(typeof v!=='string')throw Error('JSON value is not Text.');return checkText(v);},
    'Json.getBool':args=>{const v=read(args);if(typeof v!=='boolean')throw Error('JSON value is not Bool.');return v;},
    'Json.encodeText':([s])=>encode(checkText(s))
  };
}
module.exports={parse,encode,pointer,jsonHandlers,checkText,MAX_TEXT};
