#!/usr/bin/env node
'use strict';
try{
  const args=process.argv.slice(2);
  const r=require('../src/dx-foundry').cli(['install',...args]);
  console.log(JSON.stringify(r,null,2));
}catch(e){console.error(e.message);process.exitCode=2;}
