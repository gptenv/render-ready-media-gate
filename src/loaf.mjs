const te=new TextEncoder();
function octal(value,length){return value.toString(8).padStart(length-1,'0')+'\0';}
function putText(out,offset,length,value){const bytes=te.encode(value);out.set(bytes.subarray(0,length),offset);}
function tarFile(name,bytes){
  if(name.length>100||name.startsWith('/')||name.split('/').includes('..'))throw new Error('Unsafe archive path.');
  const h=new Uint8Array(512);putText(h,0,100,name);putText(h,100,8,octal(0o644,8));putText(h,108,8,octal(0,8));putText(h,116,8,octal(0,8));putText(h,124,12,octal(bytes.length,12));putText(h,136,12,octal(Math.floor(Date.now()/1000),12));h.fill(32,148,156);h[156]=48;putText(h,257,6,'ustar\0');putText(h,263,2,'00');let sum=0;for(const b of h)sum+=b;putText(h,148,8,octal(sum,8));
  const pad=(512-bytes.length%512)%512;return [h,bytes,new Uint8Array(pad)];
}
async function sha(bytes){const h=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('');}

export async function readinessReportToLoaf(report){
  const reportBytes=te.encode(JSON.stringify(report,null,2));
  const note=te.encode('Render Ready Media Gate receipt. The report records supplied checks only; it does not prove platform acceptance or publication.\n');
  const parts=[...tarFile('render-ready/report.json',reportBytes),...tarFile('render-ready/README.txt',note),new Uint8Array(1024)];
  const tar=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const p of parts){tar.set(p,offset);offset+=p.length;}
  const cs=new CompressionStream('gzip'),writer=cs.writable.getWriter();await writer.write(tar);await writer.close();const gz=new Uint8Array(await new Response(cs.readable).arrayBuffer());
  const hex=[...gz].map(x=>x.toString(16).padStart(2,'0')).join('');
  return {text:`SHA256(-)=${await sha(te.encode(hex))} ${hex}`,archiveBytes:gz.length,sourceBytes:reportBytes.length,files:2,format:'LoaF'};
}
