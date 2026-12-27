'use strict';
// Optional libcurl-backed strict QUIC client. HTTP/3 is never negotiated by
// fallback or an unpinned Alt-Svc route. Curl must genuinely support HTTP3.
const {spawnSync}=require('node:child_process');
const {isIP}=require('node:net'),J=require('./network-json');
function get(spec,env){
  const url=new URL(spec.url),host=url.hostname,port=url.port||'443';
  const args=['--disable','--http3-only','--noproxy','*','--proxy','','--proto','=https','--tlsv1.3',
    '--no-location','--max-redirs','0','--globoff','--silent','--show-error','--max-time','4',
    '--connect-timeout','3','--max-filesize',String(J.MAX_TEXT),'--request','GET',
    '--header','Accept-Encoding: identity','--write-out','\nIRON-HTTP3:%{http_code} %{http_version} %{remote_ip}\n'];
  if(!isIP(host))args.push('--resolve',host+':'+port+':'+spec.address);
  if(spec.caFile)args.push('--cacert',spec.caFile);
  args.push('--',url.href);
  const child=spawnSync('curl',args,{encoding:null,env,timeout:6000,maxBuffer:128*1024,windowsHide:true});
  if(child.error)throw Error('HTTP/3 transport unavailable or failed: '+child.error.message);
  if(child.status!==0)throw Error('HTTP/3 request failed (no fallback): '+String(child.stderr||'').trim().slice(0,300));
  const trailer=Buffer.from('\nIRON-HTTP3:'),ix=child.stdout.lastIndexOf(trailer);
  if(ix<0)throw Error('Missing HTTP/3 transport metadata.');
  const m=/^([0-9]{3}) (3) ([0-9.]+)\n$/.exec(child.stdout.subarray(ix+trailer.length).toString('ascii'));
  if(!m||m[3]!==spec.address)throw Error('HTTP/3 protocol or pinned-address mismatch.');
  if(Number(m[1])<200||Number(m[1])>=300)throw Error('HTTP/3 status '+m[1]+'; redirects are not followed.');
  let body;try{body=new TextDecoder('utf-8',{fatal:true}).decode(child.stdout.subarray(0,ix));}catch(e){throw Error('HTTP/3 reply is not valid UTF-8.');}
  return J.checkText(body,'HTTP/3 reply');
}
module.exports={get};
