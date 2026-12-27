'use strict';
const path=require('node:path'),S=require('./temper-scalar');
const seeds=[0x621d2aa1,0x83170053,0xdead10c1],cases=[...S.canaries(),...seeds.flatMap(s=>S.generated(s,2000))];
function run(root){
 const I=require(path.resolve(root,'src/iron.js')),counts={},bad=[];
 for(const r of cases)for(const c of r.calls){if(c.want.ok)continue;counts[c.want.code]=(counts[c.want.code]||0)+1;const h=I.execute(r.source+'\nemit f('+c.argv.map(String).join(',')+')');if(h.status!=='error'||h.error?.code!==c.want.code)bad.push({id:r.id,source:r.source,argv:c.argv,want:c.want,got:h.error??h.output})}
 return {root:path.basename(root),oracleTrapClassCounts:counts,disagreements:bad}
}
console.log(JSON.stringify(process.argv.slice(2).map(run),(_,v)=>typeof v==='bigint'?v+'n':v,2));
