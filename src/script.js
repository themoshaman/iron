'use strict';
// Convenience frontend to the same compiler, not a second unchecked evaluator.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const Iron=require('./iron');
function readFile(file,max){const st=fs.statSync(file);if(!st.isFile()||st.size>max)throw Error('Expected a regular file within the size limit.');return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file));}
function readSource(file){if(file!=='-')return readFile(file,4*Iron.limits.source);
 const chunks=[],buf=Buffer.alloc(4096);let total=0;for(;;){const n=fs.readSync(0,buf,0,buf.length,null);if(!n)break;total+=n;if(total>4*Iron.limits.source)throw Error('Script exceeds source limit.');chunks.push(Buffer.from(buf.subarray(0,n)));}return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)).replace(/^\uFEFF/,'');}
function rootReader(root){
 const base=fs.realpathSync(root);if(!fs.statSync(base).isDirectory())throw Error('Read root must be a directory.');
 return ([name])=>{
  if(typeof name!=='string'||name.includes('\0')||path.isAbsolute(name))throw Error('Read a relative path inside the granted root.');
  const target=path.resolve(base,name),relative=path.relative(base,target);
  if(relative===''||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('File is outside the granted root.');
  const actual=fs.realpathSync(target);
  if(actual!==target)throw Error('Symlinks are not supported by this read grant.');
  const fd=fs.openSync(target,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
  try { const st=fs.fstatSync(fd);if(!st.isFile()||st.size>Iron.limits.text)throw Error('Expected a small regular text file.');
   // Read exactly the checked length, not an unbounded stream.
   const bytes=Buffer.alloc(st.size),n=fs.readSync(fd,bytes,0,bytes.length,0);
   if(n!==bytes.length)throw Error('File changed during read.');
   const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
   if(text.length>Iron.limits.text)throw Error('Text exceeds runtime limit.');return text;
  }finally{fs.closeSync(fd);}
 };
}
function run(argv){
 const args=[...argv],mode=args.shift(),file=args.shift();
 if(!file||!['script','eval','-e'].includes(mode))throw Error('Use iron script FILE [options] or iron eval EXPRESSION.');
 let json=false,strictTypes=false,policy=false,clock=false,random=false,root=null,inputPath=null,tail=null;
 while(args.length){const a=args.shift(); if(a==='--'){tail=args.splice(0);break;}
  if(a==='--json'&&!json)json=true;else if(a==='--strict'&&!strictTypes)strictTypes=true;else if(a==='--policy'&&!policy)policy=true;
  else if(a==='--clock'&&!clock)clock=true;else if(a==='--random'&&!random)random=true;
  else if(a==='--read-root'&&root===null&&args.length)root=args.shift();
  else if(a==='--input'&&inputPath===null&&args.length){inputPath=args.shift();if(inputPath==='')throw Error('Script input path must not be empty.');}
  else throw Error('Unknown or repeated script option: '+a);
 }
 const source=mode==='script'?readSource(file):'emit ('+file+')\n';
 const inputs=inputPath?require('./input-json').parseInputJson(readFile(inputPath,Iron.limits.data)):{};
 if(inputs===null||typeof inputs!=='object'||Array.isArray(inputs))throw Error('Script inputs must be a JSON object.');
 if(tail!==null){if(Object.hasOwn(inputs,'args'))throw Error('Supply args through either -- or --input, not both.');Object.defineProperty(inputs,'args',{value:tail,enumerable:true,writable:true,configurable:true});}
 const handlers=require("./network-foundry").jsonHandlers();
 if(clock)handlers['Clock.now']=()=>Date.now();
 if(random)handlers['Random.draw']=([n])=>{if(!Number.isSafeInteger(n)||n<1||n>2**48-1)throw Error('Random upper bound must fit 48 bits.');return crypto.randomInt(n);};
 if(root!==null)handlers['Fs.read']=rootReader(root);
 const result=Iron.execute(source,{inputs,strictTypes,policy,handlers});
 return {result,source,json};
}
module.exports={run,rootReader};
