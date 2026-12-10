import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectMp4Bytes,auditCaptions,analyzeUploadTrace,compareUploadManifests,buildReadinessReport} from '../src/analysis.mjs';
import {readinessReportToLoaf} from '../src/loaf.mjs';

const u32=n=>Uint8Array.of(n>>>24,n>>>16&255,n>>>8&255,n&255);
const box=(type,...parts)=>{const body=concat(...parts);return concat(u32(body.length+8),new TextEncoder().encode(type),body);};
const concat=(...xs)=>{const out=new Uint8Array(xs.reduce((n,x)=>n+x.length,0));let i=0;for(const x of xs){out.set(x,i);i+=x.length;}return out;};
const fixture=({edit=false,moovFront=true}={})=>{
  const ftyp=box('ftyp',new TextEncoder().encode('isom0000'));
  const mvhdBody=new Uint8Array(20);mvhdBody.set(u32(1000),12);mvhdBody.set(u32(60000),16);
  const mvhd=box('mvhd',mvhdBody),elst=box('elst',new Uint8Array(8));
  const trak=box('trak',...(edit?[box('edts',elst)]:[]),box('mdia',box('hdlr',new Uint8Array(8),new TextEncoder().encode('vide'))));
  const moov=box('moov',mvhd,trak),mdat=box('mdat',Uint8Array.of(1,2,3));
  return concat(ftyp,...(moovFront?[moov,mdat]:[mdat,moov]));
};

test('MP4 parser accepts front-moov and reports duration without reading payload',async()=>{
  const bytes=fixture();const result=await inspectMp4Bytes(bytes,'generic');assert.equal(result.verdict,'structure-ready');assert.equal(result.fastStart,true);assert.equal(result.parsed.movieDurationSeconds,60);assert.ok(result.boxesRead>=4);
});
test('Instagram profile blocks late moov and edit lists',async()=>{
  const result=await inspectMp4Bytes(fixture({edit:true,moovFront:false}),'instagram_reels');assert.equal(result.verdict,'blocked');assert.ok(result.issues.some(x=>x.code==='edit-list-present'));assert.ok(result.issues.some(x=>x.code==='moov-not-front'));
});
test('MP4 parser rejects malformed box extents',async()=>{
  const bytes=concat(u32(100),new TextEncoder().encode('ftyp'),Uint8Array.of(1));const result=await inspectMp4Bytes(bytes);assert.equal(result.verdict,'blocked');assert.ok(result.issues.some(x=>x.code==='invalid-box-size'));
});
test('caption audit detects overlap and malformed timestamp',()=>{
  const result=auditCaptions({filename:'captions.srt',content:'1\n00:00:01,000 --> 00:00:03,000\nFirst\n\n2\n00:00:02,000 --> 00:00:04,000\nSecond'});assert.equal(result.overlapCount,1);assert.equal(result.verdict,'review');
  assert.equal(auditCaptions({filename:'bad.vtt',content:'not webvtt'}).verdict,'blocked');
});
test('trace triage does not confuse TikTok transfer with publication',()=>{
  const result=analyzeUploadTrace({platform:'tiktok',events:[0,0,0].map((uploaded_bytes,i)=>({status:'PROCESSING_UPLOAD',uploaded_bytes,video_size:1000,at:i}))});assert.equal(result.state,'upload-stalled');assert.equal(result.retryRecommendation,'do-not-retry-until-current-upload-is-reconciled');
});
test('manifest equality checks hash, size, and duplicate paths',()=>{
  const f={path:'clip.mp4',size:1,sha256:'a'.repeat(64)};assert.equal(compareUploadManifests({expected:{files:[f]},received:{files:[f]}}).ok,true);const bad=compareUploadManifests({expected:{files:[f]},received:{files:[f,f]}});assert.equal(bad.ok,false);assert.deepEqual(bad.duplicatePaths.received,['clip.mp4']);
});
test('readiness report summarizes blockers and scope',()=>{const report=buildReadinessReport({platform:'instagram_reels',mp4:{issues:[{severity:'error',code:'x'}]}});assert.equal(report.verdict,'blocked');assert.equal(report.publicationState,'not verified');});
test('LoaF receipt header verifies the gzip archive and contains report JSON',async()=>{
  const receipt=await readinessReportToLoaf({schema:'fixture-v1',title:'LoaF check'});const match=receipt.text.match(/^SHA256\(-\)=([a-f0-9]{64}) ([a-f0-9]+)$/);assert.ok(match);const hex=match[2],actual=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(hex)))].map(x=>x.toString(16).padStart(2,'0')).join('');assert.equal(actual,match[1]);const compressed=Uint8Array.from(hex.match(/.{2}/g),x=>parseInt(x,16));const ds=new DecompressionStream('gzip'),writer=ds.writable.getWriter();await writer.write(compressed);await writer.close();const tar=new Uint8Array(await new Response(ds.readable).arrayBuffer());assert.equal(new TextDecoder().decode(tar.subarray(257,263)),'ustar\0');assert.ok(new TextDecoder().decode(tar).includes('"title": "LoaF check"'));assert.equal(receipt.format,'LoaF');
});
