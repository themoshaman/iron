'use strict';
// Build a standalone browser UI from IRON reducer and declarative manifest.
// No bundler/dependency download, remote assets, or generated app JavaScript.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const UI=require('./ui-runtime');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.resolve(root,file),'utf8');
const hash=value=>crypto.createHash('sha256').update(value,'utf8').digest('base64');
const json=value=>JSON.stringify(value).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
function bundle(source,manifest){
  const projection=UI.createProjection(source,manifest);
  UI.createApp({source,manifest,projection}); // Validate defaults, view shape and projection.
  const settings={source,manifest,projection:projection?{source:projection.source,bytes:[...projection.bytes]}:null};
  const scripts=['src/complexity.js','src/checks.js','src/iron.js','src/ui-runtime.js'].map(read).join('\n');
  const bootstrap=`
(function(){
  const config=${json(settings)};
  if(config.projection)config.projection.bytes=Uint8Array.from(config.projection.bytes);
  try{IronUI.mount(document.getElementById('app'),IronUI.createApp(config));}
  catch(e){document.getElementById('app').textContent=e.message;}
})();
`;
  const script=('\n'+scripts+'\n'+bootstrap+'\n').replace(/<\/script/gi,'<\\/script');
  const style='\n'+read('apps/web/ui.css')+'\n';
  const csp="default-src 'none'; script-src 'sha256-"+hash(script)+"' "+(projection?"'wasm-unsafe-eval' ":"")+"; style-src 'sha256-"+hash(style)+"'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
  return '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>IRON Reactive UI</title><style>'+style+'</style></head><body><main id="app">Loading IRON…</main><script>'+script+'</script></body></html>\n';
}
function build(sourcePath,manifestPath,outputPath){
  const source=fs.readFileSync(sourcePath,'utf8');
  const manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  const html=bundle(source,manifest);
  fs.writeFileSync(outputPath,html,{flag:'wx'});
  return {status:'built',path:outputPath,bytes:Buffer.byteLength(html),sha256:crypto.createHash('sha256').update(html).digest('hex')};
}
if(require.main===module){
  try{
    const args=process.argv.slice(2);
    if(args.length!==4||args[2]!=='-o')throw Error('Usage: node src/ui-build.js SOURCE.iron MANIFEST.ui.json -o NEW.html');
    console.log(JSON.stringify(build(args[0],args[1],args[3]),null,2));
  }catch(e){console.error(e.message);process.exitCode=2;}
}
module.exports={build,bundle};
