'use strict';
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const {digest}=require('./pkg'),Iron=require('./iron');
const python=process.env.IRON_PYTHON||(process.platform==='win32'?'python':'python3');
const scalar=t=>typeof t==='string'&&/^(?:[iu](?:8|16|32|64)|bool)$/.test(t);
const identifier=s=>typeof s==='string'&&/^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
function descriptorShape(a){
  const first=a[0];
  return a.every(scalar)?'call':
    a.length===1&&first==='cstring'?'string':
    a.length===1&&first?.kind==='struct'?'record':
    a.length===2&&first==='i32'&&a[1]==='callback'?'callback':
    a.includes('cstring')&&a.every(t=>scalar(t)||t==='cstring')?'mixed':null;
}
function payload(m){
  return {language:m.language,target:m.target,header:m.header,includeDirs:m.includeDirs,defines:m.defines,only:m.only,accepted:m.accepted};
}
function boundDigest(m){return digest(JSON.stringify(payload(m)));}
function validDecl(d,language,legacy=false){
  if(!d||typeof d!=='object'||!identifier(d.name)||
     !identifier(d.symbol)||(!legacy&&language==='c'&&d.symbol!==d.name)||
     !Array.isArray(d.args)||d.args.length>8||!scalar(d.result))return false;
  if(legacy&&(!['i32','u32'].includes(d.result)||d.shape==='mixed'))return false;
  const shape=descriptorShape(d.args),borrowed=shape==='callback'||shape==='string'||shape==='mixed'||d.args[0]?.borrowed===true;
  if(!shape||d.shape!==shape||d.ownership!==(borrowed?'borrowed-call':'value'))return false;
  if(shape==='record'){
    const a=d.args[0];
    if(typeof a.borrowed!=='boolean'||!Number.isInteger(a.size)||a.size<1||a.size>128||![1,2,4,8].includes(a.align)||!Array.isArray(a.fields)||a.fields.length<1||a.fields.length>16||
       a.fields.some(f=>!f||!identifier(f.name)||!scalar(f.kind)||!Number.isInteger(f.offset)||f.offset<0||f.offset>=a.size))return false;
    if(legacy&&a.fields.some(f=>!['i32','u32'].includes(f.kind)))return false;
  }
  if(legacy&&d.args.some(t=>scalar(t)&&!['i32','u32'].includes(t)))return false;
  return true;
}
function verifyManifest(abi,source){
  const legacy=abi?.format==='iron-abi/1';
  if(!abi||(!legacy&&abi.format!=='iron-abi/2')||abi.wrapper!==digest(source)||abi.target!==process.platform+'-'+process.arch||
     !['c','c++'].includes(abi.language)||!Array.isArray(abi.accepted)||abi.accepted.length>4096||
     abi.accepted.some(d=>!validDecl(d,abi.language,legacy))||new Set(abi.accepted.map(d=>d.name)).size!==abi.accepted.length)
    throw Error('Native wrapper, declaration schema or target mismatch.');
  if(!legacy&&(abi.declarations!==boundDigest(abi)||!source.toString('utf8').startsWith('# ABI declarations '+abi.declarations+'\n')))
    throw Error('Native ABI declaration digest mismatch.');
  return abi;
}
function translate(header,cpp=/\.(hpp|hh|hxx)$/i.test(header),borrow=[],options={}){
  const dirs=options.includeDirs||[],defines=options.defines||[],only=options.only||[];
  if(!Array.isArray(only)||only.length>256||only.some(n=>!identifier(n))||new Set(only).size!==only.length)
    throw Error('Invalid or duplicate --only symbol.');
  if(!Array.isArray(dirs)||dirs.length>32||!Array.isArray(defines)||defines.length>32||
    defines.some(d=>typeof d!=='string'||!/^[A-Za-z_][A-Za-z0-9_]*(?:=[A-Za-z0-9_+.-]{1,128})?$/.test(d)))throw Error('Invalid include/define configuration.');
  const includeDirs=dirs.map(d=>{
    if(typeof d!=='string'||!d||d.length>1024||d.includes('\0'))throw Error('Invalid include directory.');
    const resolved=fs.realpathSync(d);if(!fs.statSync(resolved).isDirectory())throw Error('Expected include directory.');return resolved;
  });
  const data=fs.readFileSync(header);
  if(data.length>4194304)throw Error('Header is too large.');
  const r=cp.spawnSync(python,['-I',path.join(__dirname,'headers.py'),path.resolve(header),cpp?'cpp':'c',JSON.stringify({includeDirs,defines})],
    {timeout:20000,encoding:'utf8',maxBuffer:4194304});
  if(r.status!==0)throw r.error||Error(r.stderr||'libclang failed.');
  const declarations=JSON.parse(r.stdout),seen=new Set(),skip=[],accepted=[];
  const variants=new Map();
  for(const d of declarations){
    if(!variants.has(d.name))variants.set(d.name,new Set());
    variants.get(d.name).add(d.symbol);
  }
  for(const d of declarations){
    if(only.length&&!only.includes(d.name)){skip.push({name:d.name,reason:'not selected by --only'});continue;}
    if(d.skip||seen.has(d.name)||variants.get(d.name).size>1){skip.push({name:d.name,reason:d.skip||(variants.get(d.name).size>1?'ambiguous overload':'duplicate declaration')});continue;}
    const a=d.args,first=a[0];
    const shape=descriptorShape(a);
    const borrowed=shape==='callback'||shape==='string'||shape==='mixed'||first?.borrowed;
    if(!shape||borrowed&&!borrow.includes(d.name)){
      skip.push({name:d.name,reason:shape?'requires --borrow (call-scoped, never retained)':'unsupported argument combination'});continue;
    }
    seen.add(d.name);accepted.push({name:d.name,symbol:d.symbol,args:d.args,result:d.result,shape,ownership:borrowed?'borrowed-call':'value'});
  }
  if(only.some(n=>!seen.has(n)))throw Error('Requested declarations missing or unsupported: '+only.filter(n=>!seen.has(n)).map(n=>n+': '+(skip.find(x=>x.name===n)?.reason||'not declared')).join('; '));
  const types={i8:'Int[-128..127]',u8:'Int[0..255]',i16:'Int[-32768..32767]',u16:'Int[0..65535]',
    i32:'Int[-2147483648..2147483647]',u32:'Int[0..4294967295]',
    i64:'Int[-9007199254740991..9007199254740991]',u64:'Int[0..9007199254740991]',bool:'Int[0..1]'};
  const manifest={format:'iron-abi/2',language:cpp?'c++':'c',target:process.platform+'-'+process.arch,
    header:digest(data),includeDirs,defines,only,accepted,skip};
  manifest.declarations=boundDigest(manifest);
  const wrappers=['# ABI declarations '+manifest.declarations,'# Generated ABI declarations. Supply the trusted matching library explicitly.'];
  for(const shape of new Set(accepted.map(d=>d.shape)))wrappers.push('use Native.'+shape+' as native_'+shape);
  for(const d of accepted){
    const fields=d.args.map((t,i)=>'a'+i+': '+(t?.kind==='struct'?'[Int]':types[t]||'Text')).join(', ');
    const params=d.args.map((t,i)=>d.shape==='mixed'&&scalar(t)?'str(a'+i+')':'a'+i).join(', ');
    wrappers.push('pub fn c_'+d.name+'('+fields+') -> Int needs { Native } {\n  native_'+d.shape+'("'+d.name+'", '+(['call','mixed'].includes(d.shape)?'['+params+']':params)+')\n}');
  }
  const src=wrappers.join('\n')+'\n';
  Iron.compile(src);
  manifest.wrapper=digest(src);
  verifyManifest(manifest,Buffer.from(src));
  return {src,manifest};
}
function write(header,output,cpp,borrow=[],options={}){
  const {src,manifest}=translate(header,cpp,borrow,options);
  if(fs.existsSync(output)||fs.existsSync(output+'.json'))throw Error('Choose an unused output filename.');
  fs.writeFileSync(output,src,{flag:'wx'});fs.writeFileSync(output+'.json',JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
  return {file:output,abi:output+'.json',translated:manifest.accepted.length,skipped:manifest.skip.length};
}
module.exports={translate,write,verifyManifest,python};
