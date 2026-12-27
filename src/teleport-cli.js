'use strict';
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),{spawnSync}=require('node:child_process');
const T=require('./teleport-frame');
const usage='teleport keygen PRIVATE.pem PUBLIC.pem\nteleport request SOURCE FUNCTION ARGS.json AUDIENCE\nteleport pause SOURCE REQUEST.json STEPS PRIVATE.pem FRAME.json\nteleport resume SOURCE REQUEST.json PUBLIC.pem FRAME.json LEDGER_DIR\nteleport serve FRAME.json CERT.pem TLS_KEY.pem\nteleport receive SOURCE REQUEST.json PUBLIC.pem HTTPS_URL CA.pem LEDGER_DIR\nteleport wasm SOURCE REQUEST.json PUBLIC.pem FRAME.json LEDGER_DIR OUTPUT.wasm';
const read=(p,n=65536)=>{const stat=fs.statSync(p);if(!stat.isFile()||stat.size>n)throw Error('Invalid or oversized input: '+p);return new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(p));};
const request=p=>T.readCanonical(read(p,16385).replace(/\n$/,''));
function print(value){console.log(typeof value==='string'?value:JSON.stringify(value));}
function cli(args){
  const [op,...a]=args;
  if(op==='keygen'&&a.length===2){
    if(a[0]===a[1]||a.some(x=>fs.existsSync(x)))throw Error('Key paths must be new and distinct.');
    const pair=crypto.generateKeyPairSync('ed25519');
    fs.writeFileSync(a[0],pair.privateKey.export({type:'pkcs8',format:'pem'}),{flag:'wx',mode:0o600});
    fs.writeFileSync(a[1],pair.publicKey.export({type:'spki',format:'pem'}),{flag:'wx',mode:0o644});print({status:'created'});return 0;
  }
  if(op==='request'&&a.length===4){
    print(T.canonical(T.request(read(a[0]),a[1],JSON.parse(read(a[2],16384)),a[3])));return 0;
  }
  if(op==='pause'&&a.length===5&&/^[1-9][0-9]*$/.test(a[2])){
    const p=T.pause(read(a[0]),request(a[1]),read(a[3],16384),Number(a[2]));
    fs.writeFileSync(a[4],p.text,{flag:'wx',mode:0o600});print(p.receipt);return 0;
  }
  if(op==='resume'&&a.length===5){
    print(T.resume(read(a[0]),request(a[1]),read(a[2],16384),read(a[3],16384),a[4]));return 0;
  }
  if(op==='wasm'&&a.length===6){
    if(fs.existsSync(a[5]))throw Error('Choose a new WASM output filename.');
    const m=T.prepareWasm(read(a[0]),request(a[1]),read(a[2],16384),read(a[3],16384),a[4]);
    fs.writeFileSync(a[5],m.bytes,{flag:'wx'});print(m.receipt);return 0;
  }
  if(op==='receive'&&a.length===6){
    print(T.receive(read(a[0]),request(a[1]),read(a[2],16384),a[3],a[4],a[5]));return 0;
  }
  if(op==='serve'&&a.length===3){
    T.readCanonical(read(a[0],16384)); // dedicated frame; no arbitrary files
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iron-teleport-h3-')),bin=path.join(dir,'h3');
    try{
      const cc=spawnSync('cc',['-Wall','-Wextra','-Werror',path.join(__dirname,'teleport-http3.c'),'-o',bin,'-lssl','-lcrypto'],{encoding:'utf8',timeout:15000});
      if(cc.status!==0)throw Error('OpenSSL 3.5 QUIC compiler unavailable: '+String(cc.stderr).slice(0,500));
      const server=spawnSync(bin,[path.resolve(a[1]),path.resolve(a[2]),path.resolve(a[0])],{stdio:'inherit',timeout:30000});
      if(server.status!==0)throw Error('QUIC checkpoint server stopped.');return 0;
    }finally{fs.rmSync(dir,{recursive:true,force:true});}
  }
  throw Error(usage);
}
if(require.main===module){try{process.exitCode=cli(process.argv.slice(2));}catch(e){console.error(e.message);process.exitCode=2;}}
module.exports={cli,usage};
