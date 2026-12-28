'use strict';
const fs=require('node:fs'),path=require('node:path');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const names=['infinity','revision','crash','device','hello','combo','effects','ownership','rounds','takes'];
const group=JSON.parse(read('evidence/queue/cluster.irontrace'));
const samples={queue:group.spans[0].tape.source,tick:read('examples/contracts/tick.iron'),
  ...Object.fromEntries(names.map(n=>[n,read('examples/'+n+'.iron')]))};
const html=read('web/lab.html').replace('/*ENGINE*/',()=>['src/complexity.js','src/checks.js','src/iron.js','src/heal.js'].map(read).join('\n').replace(/<\/script/gi,'<\\/script'))
  .replace('/*CLUSTER*/',()=>JSON.stringify(group).replace(/</g,'\\u003c'))
  .replace('/*DEFAULTS*/',()=>JSON.stringify({revision:read('examples/revision.json')}))
  .replace('/*EXAMPLES*/',()=>JSON.stringify(samples).replace(/</g,'\\u003c'));
fs.writeFileSync(path.join(__dirname,'..','IRON-Lab-v0.12.0-rc.1.html'),html);
