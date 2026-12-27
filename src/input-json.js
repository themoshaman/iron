'use strict';
// Ordinary IRON JSON inputs have only safe signed integers, not floats.
// Validate the decimal token before the JSON.parse Number can round it.
// Syntax and object/string/escape handling stay with the native JSON parser.
const MAX='9007199254740991';
function exactSafeInteger(integer,fraction='',exponent=''){
  // Sign was consumed separately; safe range is symmetric.
  const significant=(integer+fraction).replace(/^0+/,'');
  if(!significant)return true; // Every valid scientific spelling of zero is exact.
  let e=0;
  if(exponent){
    let i=0,negative=false;
    if(exponent[0]==='-'||exponent[0]==='+'){
      negative=exponent[0]==='-';i++;
    }
    // A nonzero coefficient cannot be made integral and safe if exponent
    // magnitude exceeds the number of coefficient digits plus 16.
    // Cap before arithmetic, with no unbounded BigInt or zero expansion.
    const cap=integer.length+fraction.length+MAX.length;
    for(;i<exponent.length;i++){
      e=e*10+exponent.charCodeAt(i)-48;
      if(e>cap)return false;
    }
    if(negative)e=-e;
  }
  const shift=e-fraction.length;
  let magnitude=significant;
  if(shift<0){
    const remove=-shift;
    if(remove>=magnitude.length)return false; // Nonzero value strictly between 0 and 1.
    const end=magnitude.length-remove;
    for(let i=end;i<magnitude.length;i++)if(magnitude[i]!=='0')return false;
    magnitude=magnitude.slice(0,end);
  }else{
    if(magnitude.length+shift>MAX.length)return false;
    magnitude+='0'.repeat(shift);
  }
  return magnitude.length<MAX.length||(magnitude.length===MAX.length&&magnitude<=MAX);
}
function parseInputJson(source){
  if(typeof source!=='string')throw TypeError('Expected JSON input text.');
  const parsed=JSON.parse(source);
  const number=/-?(0|[1-9][0-9]*)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?/y;
  // Validated JSON string immediately followed by colon is an object key.
  // Exact decoded equality is tracked independently for each nested object.
  const stack=[];
  for(let i=0;i<source.length;){
    const c=source.charCodeAt(i);
    if(c===34){ // The entire validated JSON string, including escaped quotes.
      const start=i++;
      while(i<source.length){
        const ch=source.charCodeAt(i++);
        if(ch===92)i++;
        else if(ch===34)break;
      }
      let end=i;
      while(end<source.length&&[9,10,13,32].includes(source.charCodeAt(end)))end++;
      if(source.charCodeAt(end)===58){
        const key=JSON.parse(source.slice(start,i)),keys=stack[stack.length-1];
        if(!keys)throw Error('Invalid JSON object key.');
        if(keys.has(key))throw Error('Duplicate input JSON object key at offset '+start+'.');
        keys.add(key);
      }
    }else if(c===123||c===91){stack.push(c===123?new Set():null);i++;
    }else if(c===125||c===93){stack.pop();i++;
    }else if(c===45||(c>=48&&c<=57)){
      number.lastIndex=i;
      const m=number.exec(source);
      if(!m||!exactSafeInteger(m[1],m[2],m[3])||!Number.isSafeInteger(Number(m[0]))){
        throw Error('Input JSON number at offset '+i+' must be an exact safe integer.');
      }
      i=number.lastIndex;
    }else i++;
  }
  return parsed;
}
module.exports={parseInputJson};
