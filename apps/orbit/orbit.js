#!/usr/bin/env node
'use strict';
const fs=require('node:fs');
const orbit=require('../../src/orbit');
(async()=>{
  const [cmd,...args]=process.argv.slice(2);
  if(cmd==='prepare'&&args.length===1){console.log(JSON.stringify(orbit.prepare(args[0]),null,2));return;}
  if(cmd==='score'&&args.length===2){const receipt=await orbit.score(fs.readFileSync(args[0]));fs.writeFileSync(args[1],JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o600});
    console.log(JSON.stringify({status:'scored',requestSha256:receipt.requestSha256,outputSha256:receipt.outputSha256,dispatch:receipt.report.dispatch},null,2));return;}
  if(cmd==='keygen'&&args.length===1){console.log(JSON.stringify(orbit.keygen(args[0]),null,2));return;}
  if(cmd==='finish'&&(args.length===6||args.length===7&&args[6]==='--require-gpu')){
    const [prepared,receipt,out,priv,pub,trustedReceiptSha256]=args;
    console.log(JSON.stringify(await orbit.finish(prepared,receipt,out,{signerPrivate:fs.readFileSync(priv),trustedPublic:fs.readFileSync(pub),
      trustedReceiptSha256,requireGpu:args[6]==='--require-gpu'}),null,2));return;}
  if(cmd==='verify'&&args.length===4){const [out,pub,request,receipt]=args;
    console.log(JSON.stringify(orbit.verifyBundle(out,fs.readFileSync(pub),request,receipt),null,2));return;}
  throw Error('Usage: node apps/orbit/orbit.js prepare NEW_DIR | score REQUEST.json RECEIPT.json | keygen NEW_PRIVATE_DIR | finish PREPARED_DIR RECEIPT.json NEW_DIR PRIVATE.pem TRUSTED_PUBLIC.pem TRUSTED_RECEIPT_SHA256 [--require-gpu] | verify NEW_DIR TRUSTED_PUBLIC.pem EXPECTED_REQUEST_SHA256 EXPECTED_RECEIPT_SHA256');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
