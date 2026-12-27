'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process');
const Iron=require('./iron'),Auto=require('./auto-dispatch');
const APP=path.join(__dirname,'../apps/orbit');
const COUNT=2049, MAX=4*1024*1024;
const REQUEST='IRON-ORBIT-SCORE-REQUEST/1', RESPONSE='IRON-ORBIT-SCORE-RESPONSE/1';
const sha=x=>crypto.createHash('sha256').update(x).digest('hex');
const need=(ok,msg)=>{if(!ok)throw Error('Orbit refused: '+msg+'.');};
const hex=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const json=x=>JSON.stringify(x,null,2)+'\n';
function plain(v){return v&&typeof v==='object'&&!Array.isArray(v)&&(Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null);}
function fields(o,names){need(plain(o)&&Object.keys(o).sort().join('\0')===names.slice().sort().join('\0'),'unexpected fields');}
function readFile(f,limit=MAX){const st=fs.lstatSync(f);need(st.isFile()&&st.size<=limit,'expected bounded regular file');const b=fs.readFileSync(f);need(b.length===st.size,'file changed during read');return b;}
function parseBytes(bytes){
  need(Buffer.isBuffer(bytes)&&bytes.length<=MAX,'bounded JSON bytes required');
  const str=bytes.toString('utf8'),o=JSON.parse(str);
  need(plain(o)&&(str===json(o)||str===JSON.stringify(o)||str===JSON.stringify(o)+'\n'),'noncanonical or ambiguous JSON');
  return o;
}
function writeNew(file,value){fs.writeFileSync(file,Buffer.isBuffer(value)||typeof value==='string'?value:json(value),{flag:'wx',mode:0o600});}
function sqlite(mode,file,input){
  const p=cp.spawnSync(require('./import-c').python,['-I','-B',path.join(APP,'sqlite_stage.py'),mode,file],
    {encoding:'utf8',timeout:30000,maxBuffer:MAX,input:input===undefined?undefined:JSON.stringify(input),windowsHide:true});
  need(!p.error&&p.status===0,'SQLite stage failed: '+String(p.error||p.stderr||p.signal).slice(-600));
  return JSON.parse(p.stdout);
}
function sourceText(){return fs.readFileSync(path.join(APP,'score.iron'),'utf8');}
function prepare(dir){
  need(typeof dir==='string'&&!fs.existsSync(dir),'prepare requires new output directory');
  fs.mkdirSync(dir,{mode:0o700});
  const db=path.join(dir,'dataset.sqlite'),snapshot=sqlite('create',db);
  const source=sourceText(),inputs={rows:snapshot.rows.map(r=>r.input)};
  const request={format:REQUEST,challenge:crypto.randomBytes(32).toString('hex'),
    source,sourceSha256:sha(source),inputs,inputsSha256:sha(JSON.stringify(inputs.rows)),
    rowCount:snapshot.rows.length,dbSha256:sha(readFile(db)),rowsSha256:sha(JSON.stringify(snapshot.rows)),
    sqliteVersion:snapshot.sqliteVersion,query:snapshot.query};
  writeNew(path.join(dir,'rows.json'),snapshot);
  writeNew(path.join(dir,'score.iron'),source);
  writeNew(path.join(dir,'inputs.json'),inputs);
  const requestBytes=Buffer.from(json(request));writeNew(path.join(dir,'request.json'),requestBytes);
  return {status:'prepared',requestSha256:sha(requestBytes),dbSha256:request.dbSha256,
    rowsSha256:request.rowsSha256,sourceSha256:request.sourceSha256,inputsSha256:request.inputsSha256,
    rows:request.rowCount,sqliteVersion:request.sqliteVersion,files:['dataset.sqlite','rows.json','score.iron','inputs.json','request.json']};
}
function inspectRequest(bytes){
  const r=parseBytes(bytes);
  fields(r,['format','challenge','source','sourceSha256','inputs','inputsSha256','rowCount','dbSha256','rowsSha256','sqliteVersion','query']);
  fields(r.inputs,['rows']);
  need(r.format===REQUEST&&hex(r.challenge)&&hex(r.dbSha256)&&hex(r.rowsSha256),'invalid score request');
  need(r.source===sourceText()&&r.sourceSha256===sha(r.source),'unexpected score source/hash');
  need(r.rowCount===COUNT&&Array.isArray(r.inputs.rows)&&r.inputs.rows.length===COUNT&&
    r.inputs.rows.every((x,i)=>x===((i*1024)%COUNT)-1024)&&r.inputsSha256===sha(JSON.stringify(r.inputs.rows)),'invalid synthetic row order/hash');
  need(r.query==='SELECT id, shard, input FROM rows ORDER BY id'&&typeof r.sqliteVersion==='string','unexpected SQLite query identity');
  const rows=r.inputs.rows.map((input,i)=>({id:i+1,shard:i%3,input}));
  need(r.rowsSha256===sha(JSON.stringify(rows)),'row snapshot hash mismatch');
  return r;
}
async function score(requestBytes,options={}){
  const r=inspectRequest(requestBytes),report=await Auto.run(r.source,r.inputs,{workers:options.workers});
  const receipt={format:RESPONSE,requestSha256:sha(requestBytes),challenge:r.challenge,sourceSha256:r.sourceSha256,
    inputsSha256:r.inputsSha256,dbSha256:r.dbSha256,rowsSha256:r.rowsSha256,
    outputSha256:sha(JSON.stringify(report.output[0])),report};
  verifyScoreReceipt(requestBytes,receipt);
  return receipt;
}
function verifyScoreReceipt(requestBytes,receipt){
  const r=inspectRequest(requestBytes);
  fields(receipt,['format','requestSha256','challenge','sourceSha256','inputsSha256','dbSha256','rowsSha256','outputSha256','report']);
  need(receipt.format===RESPONSE&&receipt.requestSha256===sha(requestBytes)&&receipt.challenge===r.challenge&&
    ['sourceSha256','inputsSha256','dbSha256','rowsSha256'].every(k=>receipt[k]===r[k]),'score receipt does not bind request');
  const expected=Iron.execute(r.source,{inputs:r.inputs});
  const report=receipt.report,d=report?.dispatch;
  need(expected.status==='ok'&&report?.status==='ok'&&report.mode==='auto-dispatch'&&report.steps===expected.steps,
    'score execution report is invalid');
  need(JSON.stringify(report.output)===JSON.stringify(expected.output)&&receipt.outputSha256===sha(JSON.stringify(expected.output[0])),
    'score result differs from independently replayed CPU reference');
  need(d?.format==='IRON-AUTO-DISPATCH/1'&&d.sourceSha256===r.sourceSha256&&d.inputsSha256===r.inputsSha256&&
    d.inputCount===COUNT&&d.plannedBackend==='gpu'&&d.cpuReference?.outputSha256===receipt.outputSha256,
    'dispatch metadata does not bind exact source/input/output');
  need(d.gpuCompatibility?.eligible===true&&d.gpuCompatibility.strictKernelChecked===true&&d.policy?.estimatedArithmeticOps===4098,
    'score workload compatibility metadata differs');
  if(d.selectedBackend==='gpu'){
    need(d.hardwareGpuDispatched===true&&d.adapter==='native OpenCL host'&&d.gpuAttempted===true&&d.gpuProbe===true&&
      d.cpuReferenceParity===true&&d.outputSha256===receipt.outputSha256&&Array.isArray(d.devices)&&d.devices.length>0&&
      d.devices.every(x=>typeof x==='string'&&x)&&d.stats?.gpu?.transferBytes===COUNT*8&&
      d.stats.gpu.cached===1&&d.stats.gpu.hits===0&&JSON.stringify(d.stats.gpu.devices)===JSON.stringify(d.devices),
      'GPU receipt lacks consistent native execution evidence');
  }else need(d.selectedBackend==='cpu'&&d.hardwareGpuDispatched===false&&d.gpuAttempted===false&&d.gpuProbe===true&&
     d.adapter==='native OpenCL host'&&d.cpuReferenceParity===null&&typeof d.reason==='string'&&/fallback/i.test(d.reason),
     'test double, unsupported route or inconsistent CPU fallback');
  return {rowCount:COUNT,outputSha256:receipt.outputSha256,output:expected.output[0],
    backend:d.selectedBackend,reportedGPU:d.hardwareGpuDispatched,devices:d.devices||[],
    trust:'Locally recomputed exact scores; device metadata is a remote host assertion, not a hardware attestation'};
}
module.exports={prepare,score,verifyScoreReceipt,inspectRequest};

const PIPELINE='IRON-ORBIT-PIPELINE/1', SIGN_DOMAIN='IRON/ORBIT/PIPELINE/SIGN/1\0';
const ARTIFACTS=Object.freeze([
  'request.json','score-receipt.json','source-dataset.sqlite','result-dataset.sqlite','sqlite-results.json',
  'original-rate.iron','repaired-rate.iron','branch-rate.iron','failure.irontrace','branch.json','repair.json','sandbox-evidence.json',
  'native-original/program.sandbox-trap.elf','native-original/program.sandbox-trap.manifest.json',
  'native-repaired/program.sandbox-trap.elf','native-repaired/program.sandbox-trap.manifest.json',
  'cluster-count.iron','cluster.json',
  'projection.iron','projection.wasm','projection.ironproof.json','projection-receipt.json','projection-context.json'
]);
const rateSource=()=>fs.readFileSync(path.join(__dirname,'../examples/contracts/rate.iron'),'utf8');
const clusterSource='kernel count(x: Int[0..1024]) -> Int { x }\n';
const projectionSource='kernel orbit_remaining(processed: Int[0..2049]) -> Int ensure output >= 0 { 2049 - processed }\n';
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function canonical(v){
  if(v===null||typeof v==='string'||typeof v==='boolean')return JSON.stringify(v);
  if(typeof v==='number'){need(Number.isSafeInteger(v)&&!Object.is(v,-0),'noncanonical number');return JSON.stringify(v);}
  if(Array.isArray(v))return '['+v.map(canonical).join(',')+']';
  need(plain(v),'noncanonical signed object');
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
}
function key(k,kind){
  if(!(k instanceof crypto.KeyObject))k=kind==='private'?crypto.createPrivateKey(k):crypto.createPublicKey(k);
  need(k instanceof crypto.KeyObject&&k.type===kind&&k.asymmetricKeyType==='ed25519','expected explicit Ed25519 '+kind+' key');
  return k;
}
function trustedPublic(k){
  // Require only public-key material in verifier; no implicit trust in a key
  // attached to the signed package.
  if(typeof k==='string'||Buffer.isBuffer(k))need(k.toString().startsWith('-----BEGIN PUBLIC KEY-----'),'trusted key must be public SPKI');
  return key(k,'public');
}
const keyHash=k=>sha(k.export({type:'spki',format:'der'}));
function signerKeys(privateKey,publicKey){
  const priv=key(privateKey,'private'),pub=trustedPublic(publicKey);
  need(keyHash(crypto.createPublicKey(priv))===keyHash(pub),'signer does not match explicit trusted public key');
  return {priv,pub};
}
function pinScore(requestBytes,receiptBytes,expectedSha,requireGpu=false) {
  need(hex(expectedSha)&&sha(receiptBytes)===expectedSha,
    'score receipt must match explicit trusted out-of-band SHA-256 observed on scoring host');
  const receipt=parseBytes(receiptBytes),checked=verifyScoreReceipt(requestBytes,receipt);
  need(!requireGpu||checked.backend==='gpu','expected genuine hardware-scoring host route, not CPU fallback');
  return checked;
}
function artifact(dir,name){
  need(ARTIFACTS.includes(name),'unknown pipeline artifact');
  let current=dir;
  for(const part of name.split('/')){
    current=path.join(current,part);
    need(!fs.lstatSync(current).isSymbolicLink(),'artifact path uses symbolic link');
  }
  return readFile(current);
}
const artifactRows=dir=>Object.fromEntries(ARTIFACTS.map(name=>{const b=artifact(dir,name);return [name,{sha256:sha(b),bytes:b.length}];}));
function projectionContext(requestBytes,r){return {audience:'orbit-local-reviewer',jobId:'orbit-'+sha(requestBytes).slice(0,32),challenge:r.challenge};}

async function clusterProcess(dir,counts,rate) {
  const Cluster=require('./cluster-live').Cluster;
  const sourcePath=path.join(dir,'cluster-count.iron');writeNew(sourcePath,clusterSource);
  const cluster=new Cluster(sourcePath,3,false);
  const all={prepared:3,committed:3,finalized:3};
  const check=(r,event,epoch)=>need(r.event===event&&r.epoch===epoch&&!r.poisoned,'cluster did not reach '+event+' epoch '+epoch);
  const mutate=(r,event,epoch)=>{check(r,event,epoch);need(same(r.progress,all),'cluster did not reach all three worker acknowledgments');};
  const fields=['layout','state','roles','recordBytes','stateSha256','recordSha256','kernel'];
  try{
    const initial=await cluster.start();check(initial,'loaded',0);
    need(new Set(initial.workers.map(w=>w.pid)).size===3,'expected three distinct worker processes');
    const count=await cluster.command({tick:{expectEpoch:0,inputs:counts}});mutate(count,'committed',1);
    need(same(count.values,counts)&&count.workers.every((w,i)=>w.state.calls===1&&w.state.total===counts[i]),
      'cluster native count tick differs from SQL group counts');
    // A real invalid native-domain input makes one worker refuse; verify
    // compensation before migration. No synthetic crash/fault injection.
    const denied=await cluster.command({tick:{expectEpoch:1,inputs:[counts[0],1025,counts[2]]}});
    check(denied,'rolled_back',1);
    need(same(denied.rolledBackWorkers,[0,1,2])&&same(denied.workers,count.workers),
      'cluster failed to preserve previous epoch after domain refusal');
    const migration={rename:{total:'processed'},add:{recoveryRate:{type:'Int',default:rate},verified:{type:'Bool',default:true}}};
    const updated=await cluster.command({migrate:{expectEpoch:1,...migration}});mutate(updated,'committed',2);
    need(updated.workers.every((w,i)=>w.pid===count.workers[i].pid&&
      same(w.state,{calls:1,processed:counts[i],recoveryRate:rate,verified:true})&&w.recordBytes>count.workers[i].recordBytes),
      'schema migration did not preserve per-shard count or recovery state');
    const rollback=await cluster.command({rollback:{expectEpoch:2}});mutate(rollback,'rollback',3);
    need(rollback.workers.every((w,i)=>w.pid===count.workers[i].pid&&fields.every(k=>same(w[k],count.workers[i][k]))),
      'cluster rollback did not restore exact prior record and kernel');
    const final=await cluster.command({migrate:{expectEpoch:3,...migration}});mutate(final,'committed',4);
    need(final.workers.every((w,i)=>w.pid===count.workers[i].pid&&fields.every(k=>same(w[k],updated.workers[i][k]))),
      'final migration differs from verified successful migration');
    const readback=await cluster.command({status:true});check(readback,'status',4);
    need(same(readback.workers,final.workers),'cluster final readback mismatch');
    const result={initial,count,denied,updated,rollback,final,readback,
      processed:final.workers.reduce((n,w)=>n+w.state.processed,0),scope:'Three local cooperative worker processes; no network or distributed-consensus claim'};
    writeNew(path.join(dir,'cluster.json'),result);
    return result;
  }finally{await cluster.close();}
}
function sandboxRecover(dir,queue) {
  const Sandbox=require('./sandbox-trap'),Heal=require('./heal'),Branch=require('./replay-branch');
  const originalPath=path.join(dir,'original-rate.iron'),before=rateSource();writeNew(originalPath,before);
  const originalDir=path.join(dir,'native-original'),original=Sandbox.write(before,originalDir);
  const originalElf=path.join(originalDir,'program.sandbox-trap.elf');
  const selfTest=Sandbox.runVerified(originalElf,['--self-test'],originalPath);
  need(selfTest.status==='self-test'&&selfTest.exitCode===0,'native sandbox enforcement not established');
  const args=[queue.passed,queue.total];
  need(args.every(x=>Number.isSafeInteger(x)&&x>=0&&x<=31),'SQL rate inputs exceed bounded trap profile');
  const trapped=Sandbox.runVerified(originalElf,args,originalPath);
  need(trapped.status==='trap'&&trapped.exitCode===70&&trapped.traceBytes===206&&
    same(trapped.trace?.args,args)&&trapped.trace?.source===before,'expected 206-byte SQL-derived native trap did not occur');
  writeNew(path.join(dir,'failure.irontrace'),trapped.stderr);
  const proposal=Heal.propose(trapped.trace);
  need(proposal.report.cases===1024&&proposal.report.preserved===992&&proposal.report.repaired===32&&
    same(proposal.report.output,[0]),'rate repair differential proof differs');
  const repairedPath=path.join(dir,'repaired-rate.iron');writeNew(repairedPath,proposal.candidate);
  // Replay branching requires a body-only edit. The native candidate has one
  // additional contract from Heal; compare the two complete bounded domains.
  const branchCandidate=proposal.candidate.replace('ensure output >= 0 {','{');
  need(branchCandidate!==proposal.candidate&&same(Iron.domain(branchCandidate,'rate'),Iron.domain(proposal.candidate,'rate')),
    'body-only replay candidate differs from hardened native repair');
  writeNew(path.join(dir,'branch-rate.iron'),branchCandidate);
  const branch=Branch.branch(trapped.trace,branchCandidate),verified=Branch.verifyBranch(trapped.trace,branch);
  const rollback=Branch.rollback(trapped.trace,branch);
  need(verified.alternateResult.status==='ok'&&same(verified.alternateResult.output,[0])&&
    verified.effects.liveRequests===0&&rollback.error?.code==='ZERO','recovered branch or rollback failed');
  writeNew(path.join(dir,'branch.json'),branch);
  writeNew(path.join(dir,'repair.json'),{...proposal.report,patch:proposal.patch,branchBodyEquivalent:true,
    replayRollback:{status:rollback.status,error:rollback.error}});
  const repairedDir=path.join(dir,'native-repaired'),repaired=Sandbox.write(proposal.candidate,repairedDir);
  const repairedElf=path.join(repairedDir,'program.sandbox-trap.elf');
  const repairedTest=Sandbox.runVerified(repairedElf,['--self-test'],repairedPath);
  const fixed=Sandbox.runVerified(repairedElf,args,repairedPath);
  need(repairedTest.status==='self-test'&&fixed.status==='ok'&&fixed.exitCode===0&&fixed.stdout==='0\n'&&!fixed.stderr,
    'repaired native sandbox execution failed');
  const originalMatrix=Sandbox.runCases(originalElf,undefined,originalPath);
  const repairedMatrix=Sandbox.runCases(repairedElf,undefined,repairedPath);
  need(originalMatrix.cases===1024&&originalMatrix.successes===992&&originalMatrix.traps===32&&originalMatrix.invalid===0&&
    repairedMatrix.cases===1024&&repairedMatrix.successes===1024&&repairedMatrix.traps===0&&repairedMatrix.invalid===0,
    'native differential matrix counts differ');
  const report={original,selfTest,trigger:{sql:queue.sql,args},trapped,repaired,repairedTest,fixed,originalMatrix,repairedMatrix,
    branchDigest:sha(readFile(path.join(dir,'branch.json'))),scope:'Calculation child has no filesystem/network syscalls after installed seccomp; SQLite and GPU are separate host operations'};
  writeNew(path.join(dir,'sandbox-evidence.json'),report);
  return {rate:Number(fixed.stdout.trim()),traceBytes:trapped.traceBytes,repairCases:proposal.report.cases,
    preserved:proposal.report.preserved,repaired:proposal.report.repaired,nativeCases:originalMatrix.cases+repairedMatrix.cases,matchedFrames:verified.prefix.matchedFrames};
}
async function finish(preparedDir,scoreFile,dir,options={}){
  const {priv,pub}=signerKeys(options.signerPrivate,options.trustedPublic);
  need(typeof dir==='string'&&!fs.existsSync(dir),'finish requires new output directory');
  const requestBytes=readFile(path.join(preparedDir,'request.json')),r=inspectRequest(requestBytes);
  const receiptBytes=readFile(scoreFile),checked=pinScore(requestBytes,receiptBytes,options.trustedReceiptSha256,!!options.requireGpu);
  const originalDB=path.join(preparedDir,'dataset.sqlite'),dbBytes=readFile(originalDB);
  need(sha(dbBytes)===r.dbSha256,'SQLite origin database mismatch');
  const dbSnapshot=sqlite('read',originalDB);
  need(dbSnapshot.rows.length===COUNT&&sha(JSON.stringify(dbSnapshot.rows))===r.rowsSha256&&
    same(dbSnapshot.rows.map(x=>x.input),r.inputs.rows),'live SQLite origin snapshot mismatch');
  fs.mkdirSync(dir,{mode:0o700});
  writeNew(path.join(dir,'request.json'),requestBytes);writeNew(path.join(dir,'score-receipt.json'),receiptBytes);
  writeNew(path.join(dir,'source-dataset.sqlite'),dbBytes);
  const resultDB=path.join(dir,'result-dataset.sqlite');writeNew(resultDB,dbBytes);
  const sql=sqlite('apply',resultDB,checked.output);
  need(same(sql,sqlite('audit',resultDB,checked.output))&&sql.scoredRows===COUNT&&sql.groups.length===3&&
    sql.groups.reduce((n,g)=>n+g.count,0)===COUNT&&sql.groups.reduce((n,g)=>n+g.scoreSum,0)===checked.output.reduce((n,x)=>n+x,0),
    'SQLite output storage/aggregate readback mismatch');
  writeNew(path.join(dir,'sqlite-results.json'),sql);
  const recovery=sandboxRecover(dir,sql.emptyExceptionQueue);
  const cluster=await clusterProcess(dir,sql.groups.map(g=>g.count),recovery.rate);
  need(cluster.processed===sql.scoredRows&&cluster.processed===COUNT,'final cluster count differs from SQL result');
  // Only the bounded final remaining-count projection is a signed WASM proof
  // execution receipt. The pipeline manifest separately signs the host's
  // checked evidence bundle; it does not prove all I/O or remote hardware.
  const P=require('./proof-binary'),Receipts=require('./run-receipt');
  const proof=P.issue(projectionSource),proofBytes=Buffer.from(json(proof.certificate));
  const context=projectionContext(requestBytes,r);
  const projection=Receipts.run(proof.binary,proofBytes,cluster.processed,context,priv);
  need(projection.output===0&&projection.effectLog.length===0,'projection did not prove zero remaining rows');
  const projectionVerified=Receipts.verifyArtifacts(projection.receipt,pub,{binary:proof.binary,proofBytes,
    input:cluster.processed,output:projection.output,effectLog:[],context});
  need(projectionVerified.status==='signature-verified'&&projectionVerified.proofRechecked,'projection receipt verification failed');
  writeNew(path.join(dir,'projection.iron'),projectionSource);
  writeNew(path.join(dir,'projection.wasm'),proof.binary);
  writeNew(path.join(dir,'projection.ironproof.json'),proofBytes);
  writeNew(path.join(dir,'projection-receipt.json'),projection.receipt);
  writeNew(path.join(dir,'projection-context.json'),context);
  const payload={format:PIPELINE,assertion:'trusted-local-coordinator-checked-recorded-pipeline-and-projection',
    signerKeySha256:keyHash(pub),context,requestSha256:sha(requestBytes),trustedScoreReceiptSha256:options.trustedReceiptSha256,
    summary:{rows:sql.scoredRows,scoreSum:sql.groups.reduce((n,g)=>n+g.scoreSum,0),scoreBackend:checked.backend,
      reportedGPU:checked.reportedGPU,devices:checked.devices,
      gpuTrust:'The explicitly pinned scoring-host receipt binds the exact output and observed device metadata; no hardware attestation.',
      queue:sql.emptyExceptionQueue,recovery,clusterEpoch:cluster.final.epoch,processedRows:cluster.processed,remainingRows:projection.output,
      sandboxScope:'Native arithmetic child only; host SQLite, OpenCL, and coordinator operations are separate and not no-Fs/no-Net claims'},
    artifacts:artifactRows(dir)};
  const signature=crypto.sign(null,Buffer.from(SIGN_DOMAIN+canonical(payload)),priv).toString('base64url');
  const manifest={payload,signature};
  writeNew(path.join(dir,'pipeline-manifest.json'),manifest);
  // No successful outcome until independent offline verification of signatures,
  // artifacts, exact SQL data, CPU parity, replay branch and projection.
  const verified=verifyBundle(dir,pub,sha(requestBytes),options.trustedReceiptSha256);
  return {status:'complete',manifestSha256:sha(readFile(path.join(dir,'pipeline-manifest.json'))),summary:payload.summary,
    signerKeySha256:keyHash(pub),verification:verified};
}
function verifyBundle(dir,publicKey,expectedRequestSha,expectedScoreSha){
  const pub=trustedPublic(publicKey);
  const manifest=parseBytes(readFile(path.join(dir,'pipeline-manifest.json')));
  fields(manifest,['payload','signature']);
  const p=manifest.payload;
  fields(p,['format','assertion','signerKeySha256','context','requestSha256','trustedScoreReceiptSha256','summary','artifacts']);
  need(p.format===PIPELINE&&p.assertion==='trusted-local-coordinator-checked-recorded-pipeline-and-projection'&&p.signerKeySha256===keyHash(pub),
    'pipeline signer/assertion mismatch');
  need(typeof manifest.signature==='string'&&/^[A-Za-z0-9_-]{86}$/.test(manifest.signature)&&
    Buffer.from(manifest.signature,'base64url').toString('base64url')===manifest.signature&&
    crypto.verify(null,Buffer.from(SIGN_DOMAIN+canonical(p)),pub,Buffer.from(manifest.signature,'base64url')),'pipeline signature invalid');
  need(hex(expectedRequestSha)&&p.requestSha256===expectedRequestSha&&hex(expectedScoreSha)&&p.trustedScoreReceiptSha256===expectedScoreSha,
    'expected request/scoring receipt identity mismatch');
  fields(p.artifacts,ARTIFACTS);
  need(canonical(p.artifacts)===canonical(artifactRows(dir)),'pipeline artifact hash/size mismatch');
  const requestBytes=artifact(dir,'request.json'),scoreBytes=artifact(dir,'score-receipt.json'),r=inspectRequest(requestBytes);
  need(sha(requestBytes)===expectedRequestSha&&sha(artifact(dir,'source-dataset.sqlite'))===r.dbSha256,'origin request/DB mismatch');
  const checked=pinScore(requestBytes,scoreBytes,expectedScoreSha);
  need(checked.backend===p.summary.scoreBackend&&checked.reportedGPU===p.summary.reportedGPU,'signed routing evidence differs');
  need(sha(JSON.stringify(sqlite('read',path.join(dir,'source-dataset.sqlite')).rows))===r.rowsSha256,'origin rows differ');
  const sql=parseBytes(artifact(dir,'sqlite-results.json'));
  need(same(sql,sqlite('audit',path.join(dir,'result-dataset.sqlite'),checked.output))&&
    p.summary.rows===sql.scoredRows&&p.summary.scoreSum===sql.groups.reduce((n,g)=>n+g.scoreSum,0)&&same(p.summary.queue,sql.emptyExceptionQueue),
    'stored SQLite result differs');
  const native=parseBytes(artifact(dir,'sandbox-evidence.json'));
  const trace=JSON.parse(artifact(dir,'failure.irontrace').toString('utf8'));
  need(same(trace.args,[sql.emptyExceptionQueue.passed,sql.emptyExceptionQueue.total])&&
    native.trapped.traceBytes===artifact(dir,'failure.irontrace').length&&native.trapped.traceBytes===p.summary.recovery.traceBytes&&
    native.trapped.exitCode===70&&native.selfTest.status==='self-test'&&native.repairedTest.status==='self-test'&&
    native.fixed.exitCode===0&&Number(native.fixed.stdout.trim())===p.summary.recovery.rate&&
    native.originalMatrix?.cases===1024&&native.originalMatrix.successes===992&&native.originalMatrix.traps===32&&
    native.repairedMatrix?.cases===1024&&native.repairedMatrix.successes===1024&&native.repairedMatrix.traps===0&&p.summary.recovery.nativeCases===2048,
    'native trap not bound to SQL aggregate');
  const originalSource=artifact(dir,'original-rate.iron').toString('utf8'),candidateSource=artifact(dir,'repaired-rate.iron').toString('utf8');
  const repair=require('./heal').propose(trace);
  need(trace.source===originalSource&&repair.candidate===candidateSource&&
    repair.report.cases===p.summary.recovery.repairCases&&repair.report.preserved===p.summary.recovery.preserved&&repair.report.repaired===p.summary.recovery.repaired,
    'repaired finite-domain proof does not match trap');
  const Sandbox=require('./sandbox-trap');
  const oldCheck=Sandbox.verifyFiles(path.join(dir,'native-original/program.sandbox-trap.elf'),path.join(dir,'original-rate.iron'));
  const nextCheck=Sandbox.verifyFiles(path.join(dir,'native-repaired/program.sandbox-trap.elf'),path.join(dir,'repaired-rate.iron'));
  need(oldCheck.binarySha256===native.trapped.binarySha256&&nextCheck.binarySha256===native.fixed.binarySha256,
    'native sandbox artifact does not match executed evidence');
  const branch=require('./replay-branch').verifyBranch(trace,parseBytes(artifact(dir,'branch.json')));
  need(branch.alternateResult.status==='ok'&&same(branch.alternateResult.output,[p.summary.recovery.rate])&&
    branch.tape.source.startsWith(artifact(dir,'branch-rate.iron').toString('utf8'))&&branch.prefix.matchedFrames===p.summary.recovery.matchedFrames,
    'replay result differs');
  const cluster=parseBytes(artifact(dir,'cluster.json'));
  need(cluster.processed===sql.scoredRows&&cluster.final.epoch===p.summary.clusterEpoch&&
    cluster.final.workers.reduce((n,w)=>n+w.state.processed,0)===p.summary.processedRows&&
    cluster.final.workers.every((w,i)=>w.state.processed===sql.groups[i].count&&w.state.recoveryRate===p.summary.recovery.rate&&w.state.verified===true),
    'cluster state does not bind SQL group counts and recovery');
  const rollbackFields=['layout','state','roles','recordBytes','stateSha256','recordSha256','kernel'];
  need(cluster.initial.event==='loaded'&&cluster.count.epoch===1&&cluster.denied.event==='rolled_back'&&
    same(cluster.denied.workers,cluster.count.workers)&&cluster.updated.epoch===2&&cluster.rollback.event==='rollback'&&
    cluster.rollback.epoch===3&&cluster.rollback.workers.every((w,i)=>rollbackFields.every(k=>same(w[k],cluster.count.workers[i][k])))&&
    cluster.final.epoch===4&&same(cluster.readback.workers,cluster.final.workers),'cluster rollback/readback evidence differs');
  const context=projectionContext(requestBytes,r);
  need(same(context,p.context)&&same(context,parseBytes(artifact(dir,'projection-context.json'))),'projection challenge mismatch');
  const receipt=parseBytes(artifact(dir,'projection-receipt.json'));
  need(artifact(dir,'projection.iron').toString('utf8')===projectionSource&&
    parseBytes(artifact(dir,'projection.ironproof.json')).source===projectionSource,'unexpected projection source');
  const projection=require('./run-receipt').verifyArtifacts(receipt,pub,{binary:artifact(dir,'projection.wasm'),
    proofBytes:artifact(dir,'projection.ironproof.json'),input:cluster.processed,output:p.summary.remainingRows,effectLog:[],context});
  need(p.summary.remainingRows===COUNT-cluster.processed&&projection.status==='signature-verified'&&projection.proofRechecked,
    'projection proof/result mismatch');
  return {status:'verified',artifactCount:ARTIFACTS.length,signatureVerified:true,
    sqliteReadback:true,scoreCPUReferenceRecomputed:true,replayBranchVerified:true,nativeSandboxArtifactsReverified:true,projectionProofRechecked:true,
    projectionReexecuted:false,nativeAndClusterExecutionEvidence:'authenticated trusted signer assertion; not independently rerun by this verifier',
    remoteHardwareAttestation:false,signerKeySha256:keyHash(pub)};
}
function keygen(dir){
  need(typeof dir==='string'&&!fs.existsSync(dir),'keygen requires a new private directory');
  fs.mkdirSync(dir,{mode:0o700});
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519');
  writeNew(path.join(dir,'signer-private.pem'),privateKey.export({type:'pkcs8',format:'pem'}));
  writeNew(path.join(dir,'trusted-public.pem'),publicKey.export({type:'spki',format:'pem'}));
  return {signerKeySha256:keyHash(publicKey),warning:'Keep signer-private.pem private. Establish trust in public key independently; this demo key is not a production identity.'};
}
Object.assign(module.exports,{finish,verifyBundle,keygen,pinScore});
