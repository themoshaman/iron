#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const Iron = require('./src/iron');
const usage = 'iron check [FILE|WORKSPACE] [--tier1] [--cache DIR|--no-cache] [--strict] | iron check FILE --full\niron verify FILE [--tier2] [--cache DIR] [--mocks JSON] [--input JSON] | iron test FILE [--cache DIR] [--mocks JSON]\niron verify-profile BINARY MANIFEST [--source SOURCE]\niron build SOURCE --target TARGET [--profile lean|guarded|verified|ascension] [--enable MODULE,...] [--profile-manifest NEW.json] -o OUTPUT\niron init DEST --from-blood | iron explain [SOURCE]\niron tpm-appraise BUNDLE RECEIPT EXPECTED SIGNER_SHA ENROLLMENT POLICY POLICY_SHA test|hardware [--roots ROOT_PINS.json]\niron build SOURCE --target wasm --selfhosted -o NEW.wasm [--compiler STAGE2.wasm --sha256 PIN]\niron bootstrap gatebreak -o NEW_DIR | iron bootstrap normal SOURCE -o NEW.wasm [--compiler STAGE2.wasm --sha256 PIN]\niron teleport-device [keygen|identity|challenge|dispatch|accept|verify] ...\niron apple-sandbox [build|verify] ...\niron tpm-receipt verify RECEIPT.json EXPECTED.json KEY_SHA256 [EXISTING_LEDGER_DIR] | iron tpm-receipt quote RECEIPT.json EXPECTED.json KEY_SHA256 QUOTE.json ENROLLMENT.json [EXISTING_LEDGER_DIR]\niron portable-sandbox build SOURCE windows|macos FIXED_INT NEW_DIR | iron portable-sandbox verify BINARY MANIFEST [EXPECTED_SOURCE]\niron bootstrap build -o NEW_DIR | iron bootstrap compile FILE.iron -o NEW.wasm [--compiler STAGE2.wasm --sha256 PIN]\niron teleport [keygen|request|pause|serve|receive|resume|wasm] ...\niron pgo-live SOURCE\niron ui build SOURCE.iron MANIFEST.ui.json -o NEW.html\niron serve SOURCE.iron --services PROFILE.json [--port PORT]\niron selfhost-check SOURCE\niron portable-ir build SOURCE -o NEW.json | iron portable-ir run ARTIFACT [--input DATA.json] | iron portable-ir bootstrap -o NEW_DIR | iron portable-ir pipeline | iron portable-ir cohort -o NEW_DIR | iron portable-ir semantic-check SOURCE | iron portable-ir semantic-compile SOURCE -o NEW.json | iron portable-ir semantic-cohort\niron new DEST [--locked] | iron install NEW_PREFIX | iron vscode -o NEW_FILE.vsix | iron doctor\niron run FILE [--services PROFILE.json] [--heap]\niron eval EXPRESSION | iron -e EXPRESSION\niron script FILE [--clock] [--random] [--read-root DIRECTORY] [--input DATA.json] [--strict] [--policy] [-- ARGS...]\niron orbit [prepare|score|keygen|finish|verify] ...\niron sandbox-trap SOURCE -o NEW_DIR\niron verify-trap BINARY [--source SOURCE]\niron run-trap BINARY ARG... [--source SOURCE]\niron cross-device [challenge|ticket|host|verify] ...\niron native-proof SOURCE --target windows|macos|ios -o NEW_DIR [--value N]\niron verify-native-proof BINARY [--source SOURCE]\niron sandbox-native SOURCE -o NEW_DIR\niron verify-native BINARY [--source SOURCE]\niron run-native BINARY INPUT|--self-test [--source SOURCE]\niron receipt challenge\niron receipt run BINARY PROOF INPUT CONTEXT.json PRIVATE.pem -o NEW.json\niron receipt verify RECEIPT.json BINARY PROOF INPUT OUTPUT CONTEXT.json PUBLIC.pem [--ledger DIR]\niron auto FILE --input DATA.json [--workers N]\niron synthesize SPEC -o NEW_DIR [--native]\niron cluster-live KERNEL.iron [--workers N]\niron branch TRACE CANDIDATE.iron -o RECORD.json [--at FRAME]\niron verify-branch TRACE RECORD.json\niron rollback-branch TRACE RECORD.json\niron certify SOURCE -o NEW_DIR\niron verify-binary BINARY CERTIFICATE [--source FILE]\niron parallel FILE --input DATA.json [--workers N]\niron schema-live KERNEL.iron\niron live KERNEL.iron\niron stitch spans.json -o combined.irontrace\niron queue DIRECTORY -o REPORT | iron run FILE --heal NEW_DIR\niron incident -o DIR | iron heal TRACE -o DIR [--smt] | iron replay --json TRACE\niron supervise FILE ARG... -o DIR | iron swap V1 V2 --value N\niron build FILE --target TARGET --exe [--value N] -o OUTPUT\niron pkg fetch ROOT --origin ORIGIN | iron demo | iron lsp | iron lint FILE | iron fmt FILE | iron replay FILE.irontrace | iron gpu list\niron pkg lock|audit|verify [DIRECTORY] [--update]\niron import-c HEADER [--cpp] [--borrow NAME,...] [--include DIR,...] [--define NAME,...] [--only NAME,...] -o WRAPPERS.iron\niron run FILE [--locked] [--python numpy,torch,fastapi] [--gpu]\niron run FILE --native WRAPPERS.iron --library PATH --permit SYMBOL[,SYMBOL]\niron [run|check|verify] FILE.iron [--input DATA.json] [--json] [--strict] [--policy] [--simulate] [--debug | --trace FILE | --replay FILE]\niron build KERNEL.iron --target TARGET [--link] -o OUTPUT\niron ast FILE.iron | iron fix FILE.iron -o NEW.iron\nUse - for a program on stdin. Use --version for the interpreter version.';
function read(path, cap) {
  if (path !== '-' && fs.statSync(path).size > cap) throw new Error('File too large.');
  const bytes = fs.readFileSync(path === '-' ? 0 : path);
  if (bytes.length > cap) throw new Error('File too large.');
  let text;
  try { text = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
  catch { const e = new Error('Invalid UTF-8 input.'); e.code='SOURCE_ENCODING'; throw e; }
  if (text.length > cap) throw new Error('File too large.');
  return text;
}
function display(r,source) {
  if (r.replayed) console.log('REPLAY MATCHED  Recorded '+r.status);
  if (r.simulated) console.log('SIMULATION  Fixed clock, deterministic draw, CPU reference kernel');
  if (r.status === 'checked') console.log('CHECKED  Syntax and types only');
  for (const row of r.checks) {
    console.log((row.passed?'PASS':'FAIL')+'  '+row.name+'  ('+row.cases+'/'+row.total+')');
    if (row.witness) console.log('      line '+row.line+'  '+JSON.stringify(row.witness));
  }
  for (const g of r.gates) {
    console.log((g.allowed?'ALLOW':'HOLD ')+' '+g.gate);
    for (const reason of g.reasons) console.log('      '+reason);
  }
  if (r.error) {
    const {line,column,code,message,file} = r.error;
    console.error(code+' at '+(file?file+':':'')+line+':'+column+'  '+message);
    if (source&&!file) console.error(source.split(/\r\n?|\n/)[line-1]+'\n'+' '.repeat(column-1)+'^');
    const hint=require('./src/dx-foundry').hint(r.error); if(hint) console.error('Tip: '+hint);
  } else {
    for (const v of r.output) console.log(typeof v === 'string'?v:JSON.stringify(v));
  }
}
async function main(args) {
  if (!args.length || (args[0]!=='script' && args[0]!=='eval' && args[0]!=='-e' && args.includes('--help'))) { console.log(usage); return args.length?0:2; }
  if (args.length===1 && args[0]==='--version') { console.log(Iron.version); return 0; }
  const json = args.includes('--json') || ['parallel','auto'].includes(args[0]);
  let src = '',r,host,services,heap,packageLocations;
  const localReport=report=>packageLocations?require('./src/pkg').locateReport(report,packageLocations):report;
  const output=v=>console.log(typeof v==='string'?v:JSON.stringify(v,null,2));
  try {
    const arg=k=>args.includes(k)?args[args.indexOf(k)+1]:undefined;
    const sourceOf=f=>read(f,4*Iron.limits.source);
    if(['init','explain'].includes(args[0])){const p=require('./src/progressive-forge').cli(args);output(p.report);return p.exitCode;}
    if(args[0]==='portable-ir'){
      const P=require('./src/portable-ir'),{parseInputJson}=require('./src/input-json');
      args=args.filter(x=>x!=='--json');
      if(args[1]==='build'&&args.length===5&&args[3]==='-o'){
        const source=read(args[2],Iron.limits.source*4),artifact=P.compile(source),bytes=JSON.stringify(artifact);
        fs.writeFileSync(args[4],bytes,{flag:'wx'});
        output({status:'written',file:args[4],format:artifact.format,bytes:Buffer.byteLength(bytes),sha256:require('node:crypto').createHash('sha256').update(bytes).digest('hex'),lowering:artifact.lowering});return 0;
      }
      if(args[1]==='run'&&(args.length===3||(args.length===5&&args[3]==='--input'))){
        const artifact=parseInputJson(read(args[2],P.MAX_ARTIFACT)),inputs=args.length===5?parseInputJson(read(args[4],Iron.limits.data)):{};const r=P.run(artifact,inputs);output(r);return r.status==='ok'?0:2;
      }
      if(args[1]==='bootstrap'&&args.length===4&&args[2]==='-o'){output(P.bootstrap(args[3]));return 0;}
      if(args[1]==='pipeline'&&args.length===2){output(P.pipeline());return 0;}
      if(args[1]==='cohort'&&args.length===4&&args[2]==='-o'){output(P.cohort(args[3]));return 0;}
      if(args[1]==='semantic-cohort'&&args.length===2){output(P.semanticCohort());return 0;}
      if(args[1]==='semantic-compile'&&args.length===5&&args[3]==='-o'){
        try{const r=P.semanticCompile(read(args[2],Iron.limits.source*4)),bytes=JSON.stringify(r.artifact);
          fs.writeFileSync(args[4],bytes,{flag:'wx'});output({...r.receipt,status:'written',file:args[4],bytes:Buffer.byteLength(bytes)});return 0;
        }catch(e){output({status:'withheld',executionAuthorized:false,code:e.code||e.info?.code||'SEMANTIC',message:e.message});return 2;}
      }
      if(args[1]==='semantic-check'&&args.length===3){
        try{const r=P.semanticCheck(read(args[2],Iron.limits.source*4));output(r);return 0;}
        catch(e){output({status:'withheld',executionAuthorized:false,code:e.code||e.info?.code||'SEMANTIC',message:e.message});return 2;}
      }
      throw Error('Use iron portable-ir build SOURCE -o NEW.json | run ARTIFACT [--input DATA.json] | bootstrap -o NEW_DIR | pipeline | cohort -o NEW_DIR | semantic-check SOURCE | semantic-compile SOURCE -o NEW.json | semantic-cohort.');
    }
    if(args[0]==='verify-profile'){
      args=args.filter(x=>x!=='--json');
      if(!(args.length===3||(args.length===5&&args[3]==='--source')))throw Error('Use iron verify-profile BINARY MANIFEST [--source SOURCE].');
      const before=fs.lstatSync(args[1]);if(!before.isFile()||before.size<1||before.size>2097152)throw Error('Profile binary must be a bounded regular file.');
      const fd=fs.openSync(args[1],fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0)|(fs.constants.O_NONBLOCK||0));let b;
      try{const st=fs.fstatSync(fd);if(!st.isFile()||st.size<1||st.size>2097152)throw Error('Profile binary must be a bounded regular file.');
        b=Buffer.alloc(st.size);let at=0;while(at<b.length){const n=fs.readSync(fd,b,at,b.length-at,at);if(!n)throw Error('Profile binary changed while reading.');at+=n;}
        if(fs.readSync(fd,Buffer.alloc(1),0,1,b.length)!==0)throw Error('Profile binary changed while reading.');
      }finally{fs.closeSync(fd);}
      output(require('./src/runtime-profiles').verifyCompact(b,JSON.parse(read(args[2],2097152)),args[4]?sourceOf(args[4]):undefined));return 0;
    }
    const deepCheck=args.includes('--full')||args.includes('--policy')||args.includes('--locked');
    if(args[0]==='check'&&args.includes('--tier1')&&deepCheck)throw Error('Choose frontend-only --tier1 or legacy --full/--locked/--policy, not both.');
    // Default editor check is static and cannot authorize a run. Explicit --full
    // retains the legacy bounded contracts/budgets checks, not native proofs.
    if(args[0]==='check'&&!args.includes('--full')&&!args.includes('--policy')&&!args.includes('--locked')){
      const vals=args.slice(1).filter(x=>!['--tier1','--json'].includes(x));
      if(!vals.length||vals[0].startsWith('--'))vals.unshift('main.iron');
      if(vals[0]!=='-'&&!(fs.statSync(vals[0]).isFile()&&fs.existsSync(require('node:path').join(require('node:path').dirname(require('node:path').resolve(vals[0])),'iron.json')))){
        const v=require('./src/incremental-forge').cli(vals);
        if(json)output(v);else {console.log(v.status==='checked'?'CHECKED  Frontend only; proofs deferred.':'ERROR  Frontend refused.');for(const e of v.diagnostics||[])console.error(e.code+' at '+e.line+':'+e.column+'  '+e.message);}
        return v.status==='checked'?0:2;
      }
    }
    if(args[0]==='check'){args=args.filter(x=>!['--full','--tier1'].includes(x));}
    if(args[0]==='teleport-device'){output(require('./src/teleport-device').cli(args.slice(1)));return 0;}
    if(args[0]==='apple-sandbox'){output(require('./src/apple-sandbox').cli(args.slice(1)));return 0;}
    if(args[0]==='tpm-appraise'){
      if(!(args.length===9||(args.length===11&&args[9]==='--roots')))throw Error('Supply BUNDLE RECEIPT EXPECTED SIGNER_SHA ENROLLMENT POLICY POLICY_SHA test|hardware [--roots ROOT_PINS.json].');
      const [cmd,bundle,receipt,expected,pin,enrollment,policy,policyPin,mode,,roots]=args;
      if(!['test','hardware'].includes(mode)||mode==='hardware'&&!roots||mode==='test'&&roots)throw Error('Hardware appraisal requires independent manufacturer root pins; test mode cannot specify roots.');
      const data=f=>require('./src/network-json').parse(read(f,262144));
      // Read-only appraisal doesn't do credential activation, enroll a device,
      // consume a ledger, or accept the job. The policy and root pins must come
      // from an independent trusted deployment, not the receipt provider.
      output(require('./src/tpm-enrollment').appraiseEnrolled(data(bundle),data(receipt),data(expected),pin,data(enrollment),data(policy),policyPin,mode,Date.now(),roots?data(roots):undefined));return 0;
    }
    if(args[0]==='tpm-receipt'){output(require('./src/tpm-receipt').cli(args.slice(1)));return 0;}
    if(args[0]==='portable-sandbox'){output(require('./src/portable-sandbox').cli(args.slice(1)));return 0;}
    if(args[0]==='build'&&args.includes('--selfhosted')){
      // This is an explicit compiler profile, not a silent alternate path.
      // No incumbent parser, type checker, backend or proof pipeline runs here.
      if(!args[1]||args[1].startsWith('-'))throw Error('Self-hosted build requires a normal IRON source file.');
      const opts=new Map();let selected=false;
      for(let i=2;i<args.length;i++){
        const flag=args[i];
        if(flag==='--selfhosted'&&!selected){selected=true;continue;}
        if(!['--target','-o','--compiler','--sha256'].includes(flag)||opts.has(flag)||!args[i+1]||args[i+1].startsWith('--'))throw Error('Use --target wasm --selfhosted -o NEW.wasm [--compiler STAGE2.wasm --sha256 PIN].');
        opts.set(flag,args[++i]);
      }
      if(!selected||opts.get('--target')!=='wasm'||!opts.has('-o')||opts.has('--compiler')!==opts.has('--sha256'))throw Error('Self-hosted build supports only checked scalar WASM. No host fallback.');
      output(require('./src/bootstrap-gatebreak').compileNormal(args[1],opts.get('-o'),opts.get('--compiler'),opts.get('--sha256')));return 0;
    }
    if(args[0]==='bootstrap'){output(require('./src/bootstrap-ascension').cli(args.slice(1)));return 0;}
    if(args[0]==='teleport')return require('./src/teleport-cli').cli(args.slice(1));
    if(args[0]==='pgo-live')return require('./src/pgo-live').main(args.slice(1));
    if(args[0]==='ui'){
      if(args.length!==6||args[1]!=='build'||args[4]!=='-o')throw Error('Use iron ui build SOURCE.iron MANIFEST.ui.json -o NEW.html.');
      output(require('./src/ui-build').build(args[2],args[3],args[5]));return 0;
    }
    if(args[0]==='serve'){
      if((args.length!==4&&args.length!==6)||args[2]!=='--services'||(args.length===6&&args[4]!=='--port'))throw Error('Use iron serve SOURCE.iron --services PROFILE.json [--port PORT].');
      const serverPath=require('node:path').join(__dirname,'src/network-service.js');
      // Keep the listener process attached to the foreground terminal, and
      // relay interrupts to its normal graceful shutdown handlers.
      const child=require('node:child_process').spawn(process.execPath,[serverPath,args[3],args[1],...(args.length===6?[args[5]]:[])],{stdio:'inherit'});
      const relay=signal=>{try{child.kill(signal);}catch{}};
      const sigInt=()=>relay('SIGINT'),sigTerm=()=>relay('SIGTERM');
      process.on('SIGINT',sigInt);process.on('SIGTERM',sigTerm);
      try{return await new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve(code??(signal?1:2)));});}
      finally{process.removeListener('SIGINT',sigInt);process.removeListener('SIGTERM',sigTerm);}
    }
    if(args[0]==='selfhost-check'){
      if(args.length!==2)throw Error('Supply SOURCE.');
      output(require('./src/selfhost-types').checkProgram(Iron.compile(sourceOf(args[1])).program));return 0;
    }
    if(['new','install','vscode','doctor'].includes(args[0])){
      output(require('./src/dx-foundry').cli(args));return 0;
    }
    if(['run','check','verify','test'].includes(args[0]) && args.length===1)args.push('main.iron');
    if(['script','eval','-e'].includes(args[0])){
      const script=require('./src/script').run(args);
      if(script.json) console.log(JSON.stringify(script.result,null,2));else display(script.result,script.source);
      return ({ok:0,checked:0,verified:0,failed:1,withheld:3,error:2})[script.result.status]??2;
    }
    if(args[0]==='orbit'){
      const child=require('node:child_process').spawnSync(process.execPath,[require('node:path').join(__dirname,'apps/orbit/orbit.js'),...args.slice(1)],{stdio:'inherit'});
      if(child.error)throw child.error;return child.status??2;
    }
    if(args[0]==='sandbox-trap'){
      if(!args[1]||args.length!==4||args[2]!=='-o')throw Error('Supply SOURCE -o NEW_DIR.');
      output(require('./src/sandbox-trap').write(sourceOf(args[1]),arg('-o')));return 0;
    }
    if(args[0]==='verify-trap'){
      if(!args[1]||!(args.length===2||(args.length===4&&args[2]==='--source')))throw Error('Supply BINARY [--source FILE].');
      output(require('./src/sandbox-trap').verifyFiles(args[1],arg('--source')));return 0;
    }
    if(args[0]==='run-trap'){
      const sourceIndex=args.indexOf('--source');
      if(!args[1]||sourceIndex!==-1&&sourceIndex!==args.length-2)throw Error('Supply BINARY ARG... [--source FILE].');
      const inputs=args.slice(2,sourceIndex===-1?args.length:sourceIndex);
      const r=require('./src/sandbox-trap').runVerified(args[1],inputs,arg('--source'));output(r);return r.exitCode??2;
    }
    if(args[0]==='cross-device'){
      output(require('./src/cross-device').cli(args.slice(1)));return 0;
    }
    if(args[0]==='native-proof'){
      if(!args[1]||!arg('--target')||!arg('-o')||!(args.length===6||(args.length===8&&args.includes('--value'))))throw Error('Supply SOURCE --target windows|macos|ios -o NEW_DIR [--value N].');
      output(require('./src/native-proof-portable').write(sourceOf(args[1]),arg('--target'),arg('-o'),arg('--value')===undefined?undefined:Number(arg('--value'))));return 0;
    }
    if(args[0]==='verify-native-proof'){
      if(!args[1]||!(args.length===2||(args.length===4&&args[2]==='--source')))throw Error('Supply BINARY [--source FILE].');
      output(require('./src/native-proof-portable').verifyFiles(args[1],arg('--source')));return 0;
    }
    if(args[0]==='sandbox-native'){
      if(!args[1]||args.length!==4||args[2]!=='-o')throw Error('Supply SOURCE -o NEW_DIR.');
      output(require('./src/native-sandbox').write(sourceOf(args[1]),arg('-o')));return 0;
    }
    if(args[0]==='verify-native'){
      if(!args[1]||!(args.length===2||(args.length===4&&args[2]==='--source')))throw Error('Supply BINARY [--source FILE].');
      output(require('./src/native-sandbox').verifyFiles(args[1],arg('--source')));return 0;
    }
    if(args[0]==='run-native'){
      if(!args[1]||!args[2]||!(args.length===3||(args.length===5&&args[3]==='--source')))throw Error('Supply BINARY INPUT|--self-test [--source SOURCE].');
      const r=require('./src/native-sandbox').runVerified(args[1],[args[2]],arg('--source'));
      output(r);return r.status==='ok'?0:r.exitCode??2;
    }
    if(args[0]==='receipt'){
      const R=require('./src/run-receipt'), crypto=require('node:crypto');
      if(args[1]==='challenge'&&args.length===2){output({challenge:R.challenge()});return 0;}
      const bytes=(p,n)=>{const st=fs.statSync(p);if(!st.isFile()||st.size>n)throw Error('Receipt artifact exceeds limit.');return fs.readFileSync(p);};
      const integer=s=>{if(typeof s!=='string'||!/^[-+]?\d+$/.test(s)||!Number.isSafeInteger(Number(s)))throw Error('Expected exact integer.');return Number(s);};
      const context=p=>JSON.parse(read(p,65536));
      if(args[1]==='run'&&args.length===9&&args[7]==='-o'){
        const result=R.run(bytes(args[2],524288),bytes(args[3],2097152),integer(args[4]),context(args[5]),crypto.createPrivateKey(bytes(args[6],16384)));
        fs.writeFileSync(args[8],JSON.stringify(result.receipt,null,2)+'\n',{flag:'wx',mode:0o600});output({status:'signed',file:args[8],output:result.output});return 0;
      }
      if(args[1]==='verify'&&(args.length===9||(args.length===11&&args[9]==='--ledger'))){
        const receipt=R.parseReceipt(bytes(args[2],1024*1024));
        const b=bytes(args[3],524288),p=bytes(args[4],2097152),input=integer(args[5]),value=integer(args[6]),ctx=context(args[7]),pub=crypto.createPublicKey(bytes(args[8],16384));
        const expected=R.expectedRun(b,p,input,value,[],ctx);
        const staticCheck=R.verifyArtifacts(receipt,pub,{binary:b,proofBytes:p,input,output:value,effectLog:[],context:ctx});
        const result=args.length===11?{...R.verifyOnceFile(receipt,pub,expected,args[10]),proofRechecked:staticCheck.proofRechecked}:staticCheck;
        output(result);return 0;
      }
      throw Error('See iron --help for receipt commands; verification requires an explicit trusted public key and expected context/output.');
    }
    if(args[0]==='auto'){
      if(!args[1]||!arg('--input')||!(args.length===4||(args.length===6&&args.includes('--workers'))))throw Error('Supply FILE --input DATA.json [--workers N].');
      const result=await require('./src/auto-dispatch').run(sourceOf(args[1]),require('./src/input-json').parseInputJson(read(arg('--input'),Iron.limits.data)),{workers:arg('--workers')===undefined?undefined:Number(arg('--workers'))});
      output(result);return 0;
    }
    if(args[0]==='synthesize'){
      if(!args[1]||!arg('-o')||!(args.length===4||(args.length===5&&args.includes('--native'))))throw Error('Supply SPEC -o NEW_DIR [--native].');
      const result=require('./src/synthesize').write(sourceOf(args[1]),arg('-o'),{native:args.includes('--native')});
      output(result);return result.status==='synthesized'?0:3;
    }
    if(args[0]==='cluster-live'){
      return await require('./src/cluster-live').main(args.slice(1));
    }
    if(args[0]==='branch'){
      if(!args[1]||!args[2]||!arg('-o')||!(args.length===5||(args.length===7&&args.includes('--at'))))
        throw Error('Supply TRACE CANDIDATE.iron -o NEW_RECORD.json [--at FRAME].');
      const tape=JSON.parse(read(args[1],8*Iron.limits.data)),candidate=sourceOf(args[2]);
      const receipt=require('./src/replay-branch').branch(tape,candidate,{at:arg('--at')===undefined?undefined:Number(arg('--at'))});
      fs.writeFileSync(arg('-o'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
      output({status:'branched',file:arg('-o'),checkpoint:receipt.checkpoint,prefix:receipt.prefix,effects:receipt.effects,alternateResult:receipt.alternateResult});return 0;
    }
    if(['verify-branch','rollback-branch'].includes(args[0])){
      if(args.length!==3||!args[1]||!args[2])throw Error('Supply TRACE RECORD.json.');
      const B=require('./src/replay-branch'),tape=JSON.parse(read(args[1],8*Iron.limits.data)),record=JSON.parse(read(args[2],8*Iron.limits.data));
      if(args[0]==='verify-branch'){const v=B.verifyBranch(tape,record);output({status:'verified',checkpoint:v.checkpoint,prefix:v.prefix,effects:v.effects,alternateResult:v.alternateResult});return 0;}
      const v=B.rollback(tape,record);output(v);return ({ok:0,failed:1,withheld:3,error:2})[v.status]??2;
    }
    if(args[0]==='certify'){
      if(!args[1]||!arg('-o')||args.length!==4||args[2]!=='-o')throw Error('Supply SOURCE -o NEW_DIR.');
      output(require('./src/proof-binary').write(sourceOf(args[1]),arg('-o')));return 0;
    }
    if(args[0]==='verify-binary'){
      if(!args[1]||!args[2]||!(args.length===3||(args.length===5&&args[3]==='--source')))throw Error('Supply BINARY CERTIFICATE [--source FILE].');
      output(require('./src/proof-binary').verifyFiles(args[1],args[2],arg('--source')));return 0;
    }
    if(args[0]==='parallel'){
      if(!args[1]||!arg('--input')||!(args.length===4||(args.length===6&&args.includes('--workers'))))throw Error('Supply FILE --input DATA.json [--workers N].');
      output(await require('./src/parallel').run(sourceOf(args[1]),require('./src/input-json').parseInputJson(read(arg('--input'),Iron.limits.data)),{workers:arg('--workers')===undefined?undefined:Number(arg('--workers'))}));return 0;
    }
    if(['live','schema-live'].includes(args[0])){
      if(!args[1])throw Error('Provide one initial kernel.');
      const proc=require('node:child_process').spawnSync(require('./src/import-c').python,
        ['-I',require('node:path').join(__dirname,args[0]==='schema-live'?'src/schema_live.py':'src/live.py'),process.execPath,args[1]],{stdio:'inherit'});
      if(proc.error)throw proc.error;
      return proc.status??2;
    }
    if(args[0]==='stitch'){
      output(require('./src/stitch').stitch(args[1],arg('-o')));return 0;
    }
    if(args[0]==='queue'){
      const dest=arg('-o');if(!args[1]||!dest||fs.existsSync(dest))throw Error('Supply input directory and new report directory.');
      const report=await require('./src/incident').incident(dest,args[1]);output(report);return report.status==='ok'?0:2;
    }
    if(['incident','heal','supervise'].includes(args[0])){
      const dest=arg('-o');
      if(!dest||fs.existsSync(dest))throw Error('Choose a new report directory with -o.');
      if(args[0]==='incident')output(await require('./src/incident').incident(dest));
      else if(args[0]==='heal')output(require('./src/native').save(dest,require('./src/heal').propose(JSON.parse(read(args[1],8*Iron.limits.data))),args.includes('--smt')));
      else output(require('./src/native').supervise(sourceOf(args[1]),args.slice(2,args.indexOf('-o')),dest));
      return 0;
    }
    if(args[0]==='swap'){output(require('./src/native').swap(sourceOf(args[1]),sourceOf(args[2]),Number(arg('--value'))));return 0;}
    if(args[0]==='pkg'&&args[1]==='fetch'){output(await require('./src/registry').fetchGraph(args[2],arg('--origin')));return 0;}
    if(args[0]==='demo'){output(require('./src/demo').demo());return 0;}
    if(args[0]==='lsp'){require('./src/lsp').start();return 0;}
    if(args[0]==='gpu' && args[1]==='list'){
      host=require('./src/host').open({gpu:true});output({backend:'OpenCL',devices:host.devices()});host.close();return 0;
    }
    if(args[0]==='pkg'){
      const items=args.slice(2).filter(a=>!['--json','--update'].includes(a));
      if(items.length>1 || !args[1])throw Error(usage);
      const g=require('./src/pkg').check(items[0]||'.',args[1],args.includes('--update'));
      output({root:g.lock.root,audit:g.lock.audit,denied:g.denied});return g.denied?3:0;
    }
    if(args[0]==='import-c'){
      if(!args[1]||!args.includes('-o')||!args[args.indexOf('-o')+1])throw Error(usage);
      output(require('./src/import-c').write(args[1],args[args.indexOf('-o')+1],args.includes('--cpp')||undefined,arg('--borrow')?.split(','),{includeDirs:arg('--include')?.split(',')||[],defines:arg('--define')?.split(',')||[],only:arg('--only')?.split(',')||[]}));return 0;
    }
    if(args[0]==='lint'||args[0]==='fmt'){
      if(!args[1] || (args[1]!=='-'&&args[1].startsWith('-')) || !(args.length===2 || (args.length===3 && args[2]==='--json')))throw Error('Use iron '+args[0]+' FILE.');
      const t=require('./src/tooling'),text=read(args[1],4*Iron.limits.source);
      if(args[0]==='lint')output(t.lint(text));else process.stdout.write(t.format(text));return 0;
    }
    if(args[0]==='replay'){
      const tape=require('./src/input-json').parseInputJson(read(args.slice(1).find(s=>s!=='--json'),8*Iron.limits.data));
      if(tape.forgeDirective)require('./src/progressive-forge').verifyReplayBinding(tape);
      if(tape.format==='IRON-DISTRIBUTED/1'){output(require('./src/heal').stitch(tape));return 0;}
      const run=Iron.replay(tape);
      if(json)output(run);else display(run,tape.source);
      return ({ok:0,failed:1,withheld:3,error:2})[run.status]??2;
    }
    const mode = ['run','check','verify','test','ast','fix','build'].includes(args[0]) ? args.shift() : 'run';
    let exe=false,linked=false,locked=false,gpu=false,debug=false,heapEnabled=false,tier2=false,nondeterministic=false;
    let file, data, strict = false, strictTypes = false, simulate = false;
    const flags = new Map();
    const allowed = {run:['--input','--heal','--trace','--replay','--python','--native','--library','--permit','--services'],verify:['--input','--cache','--mocks'],test:['--input','--cache','--mocks'],check:[],
      build:['--target','-o','--value','--profile','--enable','--profile-manifest'],fix:['-o'],ast:[]}[mode];
    while (args.length) {
      const a = args.shift();
      if (a === '--json') continue;
      if(a==='--locked' && ['run','check','verify','test'].includes(mode))locked=true;
      else if(a==='--tier2'&&mode==='verify')tier2=true;
      else if(a==='--nondeterministic'&&['verify','test'].includes(mode))nondeterministic=true;
      else if(a==='--exe' && mode==='build')exe=true;
      else if(a==='--link' && mode==='build')linked=true;
      else if(a==='--debug' && mode==='run')debug=true;
      else if(a==='--gpu' && mode==='run')gpu=true;
      else if(a==='--heap' && mode==='run')heapEnabled=true;
      else if (a === '--strict'&&mode!=='build') strictTypes = true;
      else if (a === '--policy' && ['run','verify','check','test'].includes(mode)) strict = true;
      else if (a === '--simulate' && mode==='run') simulate = true;
      else if (allowed.includes(a)) {
        if(flags.has(a))throw Error('Duplicate option: '+a);
        const value=args.shift();
        if(typeof value!=='string'||value.length===0||value.startsWith('--')||value==='-o')throw Error('Expected a nonempty value for '+a+'.');
        flags.set(a,value);
      }
      else if (!file && (!a.startsWith('-') || a === '-')) file = a;
      else throw new Error(usage);
    }
    data = flags.get('--input');
    if (!file || (data==='-' && file==='-')) throw new Error(usage);
    const path=require('node:path');
    if(file!=='-'&&['run','check','verify','test'].includes(mode)&&fs.existsSync(path.join(path.dirname(path.resolve(file)),'iron.json')))locked=true;
    if(locked){
      const path=require('node:path'),g=require('./src/pkg').check(path.dirname(path.resolve(file)));
      if(path.resolve(file)!==g.entry)throw Error('Locked mode requires the manifest entry file.');
      src=g.source;packageLocations=g.locations;
    }else src = read(file,Iron.limits.source*4);
    const P=require('./src/progressive-forge'),directive=P.inspectDirectives(src);
    if(directive.directives.length&&locked)throw Error('Source profile annotations in locked packages are not supported.');
    if(directive.directives.length&&mode==='fix')throw Error('Use an explicit manual edit for annotated sources.');
    src=directive.source;
    const inputs = data ? require('./src/input-json').parseInputJson(read(data,Iron.limits.data)) : {};
    if(mode==='check'&&!deepCheck){
      const report=localReport(Iron.frontend(src,{strictTypes}));if(directive.directives.length)report.directives=directive.directives;
      if(json)output(report);else {console.log(report.status==='checked'?'CHECKED  Frontend only; proofs deferred.':'ERROR  Frontend refused.');if(report.error)console.error(report.error.code+' at '+(report.error.file?report.error.file+':':'')+report.error.line+':'+report.error.column+'  '+report.error.message);}
      return report.status==='checked'?0:2;
    }
    if(['verify','test'].includes(mode)){
      if(directive.directives.length)throw Error('Annotated execution requires its supported runtime path; verify/test cannot bypass sandbox or replay directives.');
      const mocks=flags.has('--mocks')?require('./src/input-json').parseInputJson(read(flags.get('--mocks'),Iron.limits.data)):{};
      const result=require('./src/verify-forge').verify(src,{cacheDir:flags.get('--cache'),inputs,mocks,strict,strictTypes,nondeterministic,testMode:mode==='test'?'run':'verify'});
      const status=result.status,report=localReport(result.tests.report);
      if(tier2||mode==='test'){output({...result,tests:{...result.tests,report}});return status==='verified'||status==='ok'?0:status==='unchecked'?3:status==='failed'?1:2;}
      r={...report,testStatus:report.status,status,tier2:{status,proofCoverage:result.proofCoverage,proofs:result.proofs,testCache:result.tests.cache}};
      if(json)output(r);else {if(report.status!=='not-requested')display(report,src);console.log('TIER 2 '+status.toUpperCase()+'; proof coverage '+result.proofCoverage);}
      return status==='unchecked'?3:status==='failed'?1:({ok:0,checked:0,verified:0,withheld:3,error:2})[status]??2;
    }
    const dest = flags.get('-o');
    if (mode==='build' || mode==='fix') {
      if (!dest) throw new Error('Choose a new output file with -o.');
      const target = flags.get('--target');
      let bytes;
      if(exe&&linked)throw Error('Choose one output kind.');
      let profileReport=null, profileManifest=null;
      if (mode==='build') {
        const explicit=flags.has('--profile')||flags.has('--enable')||flags.has('--profile-manifest');
        const result=require('./src/runtime-profiles').build(src,{target,kind:exe?'exe':linked?'linked':'object',value:flags.get('--value'),profile:flags.get('--profile'),enable:flags.has('--enable')?flags.get('--enable').split(','):[],explicit,originalSource:directive.originalSource,directives:{sandbox:directive.sandbox,replayable:directive.replayable}});
        bytes=result.bytes;profileReport=result.report;profileManifest=result.manifest;
        const manifestPath=flags.get('--profile-manifest');
        if(profileReport.manifestRequired&&!manifestPath)throw Error('This profile requires --profile-manifest NEW.json.');
        if(manifestPath && !profileManifest)profileManifest=profileReport;
        if(manifestPath && (path.resolve(manifestPath)===path.resolve(dest)||fs.existsSync(manifestPath)))throw Error('Choose a distinct new profile manifest file.');
        if(fs.existsSync(dest))throw Error('Choose a new output file.');
      }
      else {
        const check = Iron.execute(src,{mode:'check',strictTypes});
        if (!check.error?.fix) throw new Error('No automatic edit available.');
        bytes = Iron.patch(src,check.error.fix,{strictTypes});
      }
      fs.writeFileSync(dest,bytes,{flag:'wx',mode:exe||profileReport?.kind==='exe'?0o755:0o644});
      try{if(flags.has('--profile-manifest'))fs.writeFileSync(flags.get('--profile-manifest'),JSON.stringify(profileManifest,null,2)+'\n',{flag:'wx',mode:0o644});}
      catch(e){fs.unlinkSync(dest);throw e;}
      const report=profileReport&&(directive.directives.length||flags.has('--profile')||flags.has('--enable')||flags.has('--profile-manifest'))?profileReport:null;
      console.log(json ? JSON.stringify({status:'written',file:dest,target,...(report?{profile:report}:{})}) : 'WROTE  '+dest+(report?'\n'+JSON.stringify(report,null,2):''));
      return 0;
    }
    if (mode==='ast') {
      const checked = Iron.execute(src,{mode:'check',strictTypes});
      if (checked.error) { console.log(JSON.stringify(checked,null,2)); return 2; }
      console.log(JSON.stringify(Iron.compile(src,{strictTypes}).program,null,2)); return 0;
    }
    const tr = flags.get('--trace'), re = flags.get('--replay'),heal=flags.get('--heal');
    if(mode==='run'&&directive.sandbox)throw Error('@sandbox requires a supported native guarded build; interpreter refuses to run it.');
    if(mode==='run'&&directive.replayable){
      if(heapEnabled||locked||debug||heal||gpu||flags.has('--services')||flags.has('--python')||flags.has('--native')||flags.has('--library')||flags.has('--permit')||(re&&data))throw Error('@replayable cannot use live/foreign handlers, locked/heap/debug/heal, or new replay inputs.');
      const run=P.runReplayable(directive,{trace:tr,replay:re,inputs,strictTypes,policy:strict,simulate});
      if(json)output(run);else display(run,src);
      return ({ok:0,checked:0,verified:0,failed:1,withheld:3,error:2})[run.status]??2;
    }
    if(heal&&(re||tr||debug||fs.existsSync(heal)))throw Error('--heal requires a new directory and records its own trace.');
    const modules=flags.get('--python')?.split(',')||[],native=flags.get('--native'),
      library=flags.get('--library'),permit=flags.get('--permit')?.split(',')||[];
    const foreign=modules.length||native||gpu||library||permit.length;
    const profile=flags.get('--services');
    if((profile||heapEnabled)&&(simulate||re))throw Error('Live services/heap cannot be enabled for simulation or replay.');
    if(debug&&(tr||re))throw Error('Choose one of --debug, --trace or --replay.');
    if (re && (tr || simulate || data || foreign)) throw Error('Replay uses only the saved inputs and events.');
    if(locked&&native)throw Error('Native wrappers must not be appended to a locked graph.');
    if(gpu&&simulate)throw Error('Choose either hardware or simulation.');
    if(native)src+='\n'+read(native,Iron.limits.source*4);
    if(re){
      const tape=require('./src/input-json').parseInputJson(read(re,8*Iron.limits.data));
      if(tape.source!==src)throw Error('Trace source differs from program.');
      r=Iron.replay(tape);
    }else{
      const handlers=simulate?Iron.simulation():{};
      if(mode==='run' && !simulate && fs.existsSync(require('node:path').join(__dirname,'src/network-foundry.js')))Object.assign(handlers,require('./src/network-foundry').jsonHandlers());
      if(profile){services=require('./src/network-foundry').openProfile(profile);Object.assign(handlers,services.handlers);}
      if(heapEnabled){heap=require('./src/heap').open();Object.assign(handlers,heap.handlers);}
      if(foreign){
        // Host creation is deferred until an allowed effect executes.
        const lazy=op=>(...a)=>{
          if(!host) host=require('./src/host').open({modules,native,library,permit,gpu});
          if(!host.handlers[op])throw Error('No matching operation granted.');
          return host.handlers[op](...a);
        };
        if(modules.length)for(const n of ['module','call','apply','attr','integer','text','values','invoke','json']) handlers['Python.'+n]=lazy('Python.'+n);
        if(gpu)for(const op of ['Compute.Gpu.map','std.gpu.map'])handlers[op]=lazy(op);
        if(native||library||permit.length){
          if(!native||!library||!permit.length)throw Error('Supply --native, --library and --permit together.');
          for(const op of ['Native.call','Native.record','Native.string','Native.callback','Native.mixed'])handlers[op]=lazy(op);
        }
      }
      const opts={inputs,mode,policy:strict,strictTypes,handlers};
      if(tr||debug||heal){
        const recording=Iron.capture(src,opts);
        r=recording.report;
        if(heal&&['failed','error'].includes(r.status)){
          const path=require('node:path');
          fs.mkdirSync(heal,{mode:0o700});r.traceFile=path.join(heal,'failure.irontrace');
          fs.writeFileSync(r.traceFile,JSON.stringify(recording.tape),{flag:'wx',mode:0o600});
          try{r.repair=require('./src/native').save(path.join(heal,'review'),require('./src/heal').propose(recording.tape),true);}
          catch(e){r.repair={state:'withheld',message:e.message};}
          if(!json)output({trace:r.traceFile,repair:r.repair});
        }else if(tr||r.status==='error'||r.status==='failed'){
          const name=tr||'iron-failure-'+require('node:crypto').randomUUID()+'.irontrace';
          fs.writeFileSync(name,JSON.stringify(recording.tape),{flag:'wx',mode:0o600});
          r.traceFile=name;
          if(!json)console.log('TRACE  '+name);
        }
      }else r=Iron.execute(src,opts);
      if(simulate)r.simulated=true;
      if(host&&r.status==='ok')r.host=host.stats();
    }
  } catch (err) {
    if(host)host.close();
    const located=err?.info;
    const structured=located&&typeof located.file==='string'&&typeof located.package==='string'&&typeof located.code==='string'&&typeof located.message==='string'&&Number.isInteger(located.line)&&located.line>0&&Number.isInteger(located.column)&&located.column>0;
    r = {version:Iron.version,status:'error',checks:[],gates:[],output:[],error:structured?located:{line:1,column:1,code:err.code==='SOURCE_ENCODING'?'SOURCE_ENCODING':'CLI',message:err.message}};
  }
  if(host)host.close();
  if(services)services.close();
  if(heap)heap.close();
  r=localReport(r);
  if (json) console.log(JSON.stringify(r,null,2)); else display(r,src);
  return ({ok:0,checked:0,verified:0,failed:1,withheld:3,error:2})[r.status]??2;
}
main(process.argv.slice(2)).then(code=>{process.exitCode=code});
