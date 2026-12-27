'use strict';
// Small independently emitted WASM continuation profile. No prefix code is
// emitted at all. Only a verified one-frame, straight-line Int suffix is
// compiled, with narrower non-sentinel signed-i32 results checked in Wasm.
(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.IronTeleportWasm=factory();
})(typeof globalThis==='object'?globalThis:this,function(){
  const need=(x,m)=>{if(!x)throw Error('WASM continuation withheld: '+m);};
  const MIN=-2147483647,MAX=2147483647,enc=new TextEncoder();
  const valid=x=>Number.isSafeInteger(x)&&x>=MIN&&x<=MAX;
  const u=n=>{const out=[];do{let b=n&127;n>>>=7;out.push(n?b|128:b);}while(n);return out;};
  const s=n=>{let x=BigInt(n),out=[];for(;;){const b=Number(x&127n);x>>=7n;
    if((x===0n&&!(b&64))||(x===-1n&&(b&64)))return out.concat(b);out.push(b|128);}};
  const sized=a=>[...u(a.length),...a],sec=(n,a)=>[n,...sized(a)],name=v=>sized(Array.from(enc.encode(v)));
  const get=i=>[0x20,...u(i)],set=i=>[0x21,...u(i)],tee=i=>[0x22,...u(i)],constant=n=>[0x42,...s(n)];
  function build(program,state){
    need(state&&Array.isArray(state.frames)&&state.frames.length===1&&Number.isSafeInteger(state.steps)&&state.steps>0&&state.steps<100000,'one paused scalar frame required');
    const f=state.frames[0],d=program.functions[f.fn],spec=d?.states[f.pc];
    need(f.fn===state.entry&&spec&&d.type==='Int'&&d.slots.every(x=>x.type==='Int')&&d.args.every(x=>x.type==='Int'),'Int-only function and valid saved PC required');
    need(Array.isArray(f.locals)&&f.locals.length===d.slots.length&&Array.isArray(f.stack)&&f.stack.length===spec.stack.length&&spec.stack.every(t=>t==='Int'),'malformed continuation');
    for(let i=0;i<f.locals.length;i++){need(spec.init[i]?valid(f.locals[i]):f.locals[i]===null,'invalid saved local');
      if(i<d.args.length){const b=d.args[i].bounds;need(Array.isArray(b)&&f.locals[i]>=b[0]&&f.locals[i]<=b[1],'saved argument out of range');}}
    need(f.stack.every(valid),'invalid saved operand');
    const temp=d.slots.length,body=[1,...u(temp+1),0x7e];
    const check=(lo=MIN,hi=MAX)=>[...tee(temp),...get(temp),...constant(Math.max(MIN,lo)),0x53,...get(temp),...constant(Math.min(MAX,hi)),0x55,0x72,0x04,0x40,0x00,0x0b];
    // Refuse second invocation on the same instance before touching state.
    body.push(0x23,0,0x04,0x40,0x00,0x0b);
    for(let i=0;i<f.locals.length;i++)if(spec.init[i])body.push(...constant(f.locals[i]),...set(i));
    for(const x of f.stack)body.push(...constant(x));
    const tick=[0x23,0,0x41,1,0x6a,0x24,0];
    let finished=false,count=0;
    const arithmetic={'+':0x7c,'-':0x7d,'*':0x7e,'/':0x7f,'%':0x81};
    for(let pc=f.pc;pc<d.code.length;pc++){
      const [op,arg]=d.code[pc];count++;body.push(...tick);
      need(state.steps+count<=100000,'total VM instruction budget');
      if(op==='const'){need(valid(arg),'constant outside non-sentinel signed i32 subset');body.push(...constant(arg));}
      else if(op==='load')body.push(...get(arg));
      else if(op==='store')body.push(...set(arg));
      else if(op==='clear')body.push(...constant(0),...set(arg));
      else if(op==='binary'){
        need(Object.hasOwn(arithmetic,arg),'unsupported suffix operator');body.push(arithmetic[arg],...check());
      }else if(op==='unary'){
        need(arg==='-','unsupported suffix unary operation');body.push(...constant(-1),0x7e,...check());
      }else if(op==='return'){
        const b=d.bounds;body.push(...check(b?.[0]??MIN,b?.[1]??MAX),0x0f,0x0b);finished=true;
        need(pc===d.code.length-1,'suffix has code beyond return');break;
      }else need(false,'branches, recursive calls and effects are not WASM continuation candidates');
    }
    need(finished,'return missing');
    const steps=[0,0x23,0,0x0b];
    const bytes=Uint8Array.from([0,97,115,109,1,0,0,0,
      ...sec(1,[2,0x60,0,1,0x7e,0x60,0,1,0x7f]),...sec(3,[2,0,1]),
      ...sec(6,[1,0x7f,1,0x41,0,0x0b]),...sec(7,[2,...name('resume'),0,0,...name('steps'),0,1]),
      ...sec(10,[2,...sized(body),...sized(steps)])]);
    need(WebAssembly.validate(bytes),'invalid emitted module');
    return {bytes,expectedSuffixSteps:count,startedAt:{fn:f.fn,pc:f.pc,op:d.code[f.pc][0]},prefixSteps:state.steps};
  }
  const fromB64=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
  const hex=a=>Array.from(new Uint8Array(a),x=>x.toString(16).padStart(2,'0')).join('');
  const canonical=v=>{
    if(v===null||typeof v==='boolean'||typeof v==='string')return JSON.stringify(v);
    if(typeof v==='number'){need(Number.isSafeInteger(v)&&!Object.is(v,-0),'non-exact integer');return String(v);}
    if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
    need(v&&typeof v==='object','bad canonical value');
    return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
  };
  const hash=async bytes=>hex(await crypto.subtle.digest('SHA-256',bytes));
  // Browser verifies pinned recipient job, exact source hash, compiled
  // bytecode hash, trusted public signer and complete signed state anew.
  // The source-to-IR compiler is hosted; the pinned code digest came from it.
  async function verifyAndRun(source,request,pinnedSPKI,frameText,program){
    need(typeof frameText==='string'&&enc.encode(frameText).length<=16384,'frame byte bound');
    const f=JSON.parse(frameText),p=f.payload;
    need(canonical(f)===frameText&&p?.format==='IRON-TELEPORT/1'&&canonical(p.request)===canonical(request),'canonical request mismatch');
    need(request.format==='IRON-TELEPORT-REQUEST/1'&&request.profile===program.profile&&request.languageVersion===program.languageVersion,'request version/profile mismatch');
    const hashable={...program};delete hashable.codeSha256;
    need(await hash(enc.encode(source))===request.sourceSha256&&program.sourceSha256===request.sourceSha256&&await hash(enc.encode(JSON.stringify(hashable)))===request.codeSha256&&program.codeSha256===request.codeSha256,'source or bytecode pin mismatch');
    const spki=fromB64(pinnedSPKI),publicKey=await crypto.subtle.importKey('spki',spki,{name:'Ed25519'},false,['verify']);
    need(await hash(spki)===p.signerSha256&&/^[A-Za-z0-9_-]{86}$/.test(f.signature)&&await crypto.subtle.verify('Ed25519',publicKey,fromB64(f.signature),enc.encode('IRON-TELEPORT/1\0'+canonical(p))),'signature mismatch');
    need(p.state.entry===request.entry&&request.args.length===program.functions[request.entry]?.args.length&&canonical(p.state.frames[0]?.locals.slice(0,request.args.length))===canonical(request.args)&&p.state.steps===p.prefix.executed,'saved entry inputs or prefix count mismatch');
    const m=build(program,p.state),inst=new WebAssembly.Instance(new WebAssembly.Module(m.bytes));
    const output=Number(inst.exports.resume()),steps=inst.exports.steps();
    need(steps===m.expectedSuffixSteps&&valid(output),'unexpected WASM result');
    let repeatedRejected=false;try{inst.exports.resume();}catch{repeatedRejected=true;}need(repeatedRejected,'repeat invocation not rejected');
    return {status:'complete',signatureVerifiedInBrowser:true,frameSha256:await hash(enc.encode(frameText)),moduleSha256:await hash(m.bytes),moduleBytes:m.bytes.length,
      startedAt:m.startedAt,prefixSteps:m.prefixSteps,executedAfterResume:steps,totalSteps:m.prefixSteps+steps,replayedPrefix:false,repeatSameInstanceRejected:repeatedRejected,output};
  }
  return {build,verifyAndRun};
});
