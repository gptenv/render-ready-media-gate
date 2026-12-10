const TEXT = new TextDecoder();
const CONTAINERS = new Set(['moov','trak','mdia','minf','stbl','edts','dinf','mvex','moof','traf','mfra','udta','meta']);
const FOURCC = (bytes, offset) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
const readU32 = (b, o) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(o, false);
const readU64 = (b, o) => Number(new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(o, false));

function fail(message) { throw new Error(message); }

/** Parse MP4 box boundaries through a range reader, without reading mdat payloads. */
export async function inspectMp4(reader, fileBytes, target = 'generic') {
  if (!Number.isSafeInteger(fileBytes) || fileBytes < 8) fail('MP4 file is too small to contain a box header.');
  const issues = [], top = [], nested = [], tracks = [], parsed = { editList: false, movieDurationSeconds: null, codecs: [] };
  let boxesRead = 0;
  async function parseRange(start, end, depth, parent) {
    let cursor = start;
    while (cursor < end) {
      if (++boxesRead > 20000) { issues.push({severity:'warning',code:'box-limit',message:'Stopped after 20,000 MP4 boxes.'}); break; }
      const head = await reader(cursor, Math.min(16, end - cursor));
      if (head.length < 8) { issues.push({severity:'error',code:'truncated-box-header',offset:cursor,message:'Incomplete MP4 box header.'}); break; }
      let boxSize = readU32(head, 0), type = FOURCC(head, 4), headerBytes = 8;
      if (boxSize === 1) {
        if (head.length < 16) { issues.push({severity:'error',code:'truncated-large-box-header',offset:cursor,message:'Incomplete 64-bit MP4 box header.'}); break; }
        boxSize = readU64(head, 8); headerBytes = 16;
      } else if (boxSize === 0) boxSize = end - cursor;
      if (!Number.isSafeInteger(boxSize) || boxSize < headerBytes || cursor + boxSize > end) {
        issues.push({severity:'error',code:'invalid-box-size',offset:cursor,type,message:'MP4 box size is invalid or extends past its parent/file.'}); break;
      }
      const record = {type,offset:cursor,size:boxSize,headerBytes};
      (depth === 0 ? top : nested).push({...record,parent});
      const body = cursor + headerBytes, boxEnd = cursor + boxSize;
      if (type === 'elst') parsed.editList = true;
      if (type === 'trak') tracks.push({offset:cursor});
      if (type === 'hdlr' && boxSize >= headerBytes + 12) {
        const x = await reader(body, Math.min(16, boxEnd - body));
        if (x.length >= 12) tracks.push({handler:FOURCC(x,8)});
      }
      if (type === 'mvhd' && boxSize >= headerBytes + 20) {
        const x = await reader(body, Math.min(32, boxEnd - body));
        if (x.length >= 20) {
          const version = x[0], scaleOffset = version === 1 ? 20 : 12, durationOffset = version === 1 ? 24 : 16;
          if (x.length >= durationOffset + (version === 1 ? 8 : 4)) {
            const scale = readU32(x, scaleOffset), duration = version === 1 ? readU64(x, durationOffset) : readU32(x, durationOffset);
            if (scale > 0 && Number.isFinite(duration)) parsed.movieDurationSeconds = duration / scale;
          }
        }
      }
      if (type === 'stsd' && boxSize >= headerBytes + 16) {
        const x = await reader(body + 8, Math.min(8, boxEnd - body - 8));
        if (x.length >= 8) parsed.codecs.push(FOURCC(x,4));
      }
      if (CONTAINERS.has(type)) {
        const childStart = body + (type === 'meta' ? 4 : 0);
        if (childStart <= boxEnd) await parseRange(childStart, boxEnd, depth + 1, type);
      }
      cursor = boxEnd;
      if (boxSize === 0) break;
    }
    if (cursor < end && end - cursor < 8) issues.push({severity:'error',code:'trailing-partial-box',offset:cursor,message:'Unparsed bytes remain inside an MP4 container.'});
  }
  await parseRange(0, fileBytes, 0, null);
  const types = top.map(b => b.type), moov = top.filter(b => b.type === 'moov'), mdats = top.filter(b => b.type === 'mdat');
  if (types[0] !== 'ftyp') issues.push({severity:'error',code:'ftyp-not-first',message:'MP4 should begin with an ftyp box.'});
  if (moov.length === 0) issues.push({severity:'error',code:'moov-missing',message:'The MP4 movie index (moov) is missing or could not be parsed; the export may still be incomplete.'});
  if (moov.length > 1) issues.push({severity:'error',code:'duplicate-moov',message:'More than one top-level moov box was found.'});
  if (mdats.length === 0) issues.push({severity:'error',code:'mdat-missing',message:'No media-data (mdat) box was found.'});
  const fastStart = moov.length === 1 && mdats.length > 0 && moov[0].offset < mdats[0].offset;
  if (!fastStart) issues.push({severity:target === 'instagram_reels' ? 'error' : 'warning',code:'moov-not-front',message:'The moov box does not precede the first mdat box (fast-start layout).'});
  if (target === 'instagram_reels' && parsed.editList) issues.push({severity:'error',code:'edit-list-present',message:'Instagram Reels requirements specify MP4/MOV without edit lists.'});
  if (target === 'instagram_reels' && !parsed.editList && moov.length === 1 && fastStart) issues.push({severity:'info',code:'instagram-container-layout-ok',message:'The checked MP4 structure has a front moov and no edit list; codec, frame rate, audio layout and playback still need separate validation.'});
  if (parsed.codecs.length) parsed.codecs = [...new Set(parsed.codecs)];
  return {schema:'render-ready-mp4-audit-v1',fileBytes,fileMiB:Math.round(fileBytes/1048576*1000)/1000,target,container:'ISO Base Media File Format (MP4)',topLevelBoxes:top.map(({type,offset,size})=>({type,offset,size})),tracks,parsed,fastStart,boxesRead,issues,verdict:issues.some(i=>i.severity==='error')?'blocked':issues.some(i=>i.severity==='warning')?'review':'structure-ready',scope:'Container structure only; this does not decode the video/audio or prove platform acceptance.'};
}

export function inspectMp4Bytes(bytes, target='generic') {
  const reader=async(offset,length)=>bytes.subarray(offset,offset+length);
  return inspectMp4(reader,bytes.length,target);
}

function parseTime(text) {
  const m=text.trim().replace(',','.').match(/^(?:(\d+):)?(\d{2}):(\d{2})\.(\d{1,3})$/);
  if(!m)return null;
  const h=Number(m[1]||0),min=Number(m[2]),sec=Number(m[3]),ms=Number((m[4]+'00').slice(0,3));
  if(min>59||sec>59)return null;
  return ((h*60+min)*60+sec)*1000+ms;
}

export function auditCaptions({filename,content}={}) {
  if(typeof filename!=='string'||typeof content!=='string') fail('filename and content are required.');
  const vtt=/\.vtt$/i.test(filename),srt=/\.srt$/i.test(filename);
  if(!vtt&&!srt)fail('Only .vtt and .srt caption files are supported.');
  const lines=content.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').split('\n');
  const issues=[];
  if(vtt&&!/^WEBVTT(?:\s|$)/.test(lines[0]||'')) issues.push({severity:'error',code:'vtt-header-missing',message:'WebVTT files must start with WEBVTT.'});
  const cues=[];
  for(let i=0;i<lines.length;i++){
    const m=lines[i].match(/^\s*((?:\d{2}:)?\d{2}:\d{2}[,.]\d{1,3})\s+-->\s+((?:\d{2}:)?\d{2}:\d{2}[,.]\d{1,3})(?:\s+.*)?$/);
    if(!m){if(lines[i].includes('-->'))issues.push({severity:'error',code:'invalid-timecode',line:i+1,message:'Cue has an invalid time range.'});continue;}
    const startMs=parseTime(m[1]),endMs=parseTime(m[2]);let j=i+1;while(j<lines.length&&lines[j].trim())j++;
    const text=lines.slice(i+1,j).join('\n').trim();cues.push({line:i+1,startMs,endMs,text});i=j;
  }
  if(!cues.length)issues.push({severity:'error',code:'no-cues',message:'No caption cues were found.'});
  let overlaps=0,empty=0,fast=0,previousEnd=-1,maxEnd=0;
  for(const cue of cues){
    if(cue.startMs===null||cue.endMs===null||cue.endMs<=cue.startMs){issues.push({severity:'error',code:'invalid-time-range',line:cue.line,message:'Cue end must be after cue start.'});continue;}
    if(cue.startMs<previousEnd){overlaps++;issues.push({severity:'warning',code:'overlap',line:cue.line,message:'Cue overlaps the preceding cue.'});}
    previousEnd=Math.max(previousEnd,cue.endMs);maxEnd=Math.max(maxEnd,cue.endMs);
    const visible=cue.text.replace(/<[^>]*>/g,'').replace(/\{[^}]*\}/g,'').trim();
    if(!visible){empty++;issues.push({severity:'warning',code:'empty-cue',line:cue.line,message:'Cue has no visible text.'});}
    const cps=visible.replace(/\s/g,'').length/Math.max(1,cue.endMs-cue.startMs)*1000;
    if(cps>20){fast++;issues.push({severity:'warning',code:'fast-reading-rate',line:cue.line,message:'Reading rate exceeds 20 characters per second (heuristic).'});}
  }
  return {schema:'render-ready-caption-audit-v1',filename,format:vtt?'vtt':'srt',cueCount:cues.length,durationMs:maxEnd,overlapCount:overlaps,emptyCueCount:empty,fastReadingCueCount:fast,issues,spellCheck:'not performed',verdict:issues.some(i=>i.severity==='error')?'blocked':issues.some(i=>i.severity==='warning')?'review':'structure-ready'};
}

export function analyzeUploadTrace({platform,events,expectedBytes,stalledPolls=3}={}) {
  if(!['tiktok','instagram','youtube'].includes(platform))fail('platform must be tiktok, instagram or youtube.');
  if(!Array.isArray(events)||events.length<1||events.length>200)fail('Provide 1 to 200 chronological status events.');
  const normalized=events.map((e,i)=>({index:i,status:String(e.status||e.status_code||e.uploadStatus||'').toUpperCase(),uploadedBytes:Number.isFinite(e.uploaded_bytes)?e.uploaded_bytes:Number.isFinite(e.uploadedBytes)?e.uploadedBytes:null,videoBytes:Number.isFinite(e.video_size)?e.video_size:Number.isFinite(e.videoBytes)?e.videoBytes:expectedBytes??null,postId:e.post_id||e.media_id||e.video_id||null,at:e.at||null}));
  const issues=[];let sameBytes=0,stalled=false,last=null;
  for(const e of normalized){if(e.uploadedBytes!==null){if(last!==null&&e.uploadedBytes===last)sameBytes++;else sameBytes=0;last=e.uploadedBytes;if(e.videoBytes!==null&&e.uploadedBytes>e.videoBytes)issues.push({severity:'error',code:'bytes-exceed-size',event:e.index,message:'Reported uploaded bytes exceed the expected file size.'});}}
  stalled=normalized.length>=stalledPolls&&normalized.slice(-stalledPolls).every(e=>e.uploadedBytes!==null)&&new Set(normalized.slice(-stalledPolls).map(e=>e.uploadedBytes)).size===1&&normalized.at(-1).uploadedBytes<(normalized.at(-1).videoBytes??Infinity);
  const lastEvent=normalized.at(-1),status=lastEvent.status;
  let state='unknown',retry='reconcile-before-retry',meaning='Observed response does not establish that a post is live.';
  if(platform==='tiktok'){
    if(/PUBLISH_COMPLETE|PUBLISHED|DONE/.test(status)){state='published';retry='do-not-retry';meaning='The supplied status indicates publication complete.';}
    else if(/FAILED|ERROR/.test(status)){state='failed';retry=lastEvent.postId?'check-platform-state-before-retry':'retry-after-correcting-the-failure';meaning='The supplied status indicates a known failure.';}
    else if(stalled){state='upload-stalled';retry='do-not-retry-until-current-upload-is-reconciled';meaning='Reported uploaded byte count has not advanced across the configured trailing polls.';}
    else if(/PROCESSING_UPLOAD|UPLOAD_IN_PROGRESS|PENDING_UPLOAD/.test(status)){state='uploading';retry='continue-polling-with-backoff';meaning='Upload is still reported in progress; it is not proof of publication.';}
  } else if(platform==='instagram'){
    if(status==='FINISHED'){state='container-upload-finished';retry='do-not-retry-upload;check-media-publish-result';meaning='Instagram FINISHED signals container processing is done; it does not alone prove the media was published.';}
    else if(status==='PUBLISHED'||lastEvent.postId&&/PUBLISH_COMPLETE/.test(status)){state='published';retry='do-not-retry';meaning='A published identifier/status was supplied.';}
    else if(/ERROR|EXPIRED/.test(status)){state='failed-or-expired';retry='check-container-and-publish-state-before-retry';meaning='Container failed or expired; reconcile remote state before starting again.';}
    else if(status==='IN_PROGRESS'){state='processing';retry='continue-polling-with-backoff';meaning='Container is processing; no publication claim is made.';}
  } else {
    if(status==='PROCESSED'||status==='UPLOADED'&&lastEvent.postId){state='uploaded-or-processed';retry='check-privacy-and-public-video-state';meaning='YouTube upload processing status does not by itself establish public visibility.';}
    else if(/FAILED|REJECTED/.test(status)){state='failed';retry='reconcile-video-id-before-retry';meaning='The supplied upload status indicates failure.';}
    else if(status==='UPLOADING'){state='uploading';retry='continue-polling-with-backoff';meaning='Upload is still in progress.';}
  }
  if(stalled&&state==='uploading')state='upload-stalled';
  return {schema:'render-ready-upload-trace-v1',platform,eventCount:normalized.length,expectedBytes:expectedBytes??null,observed:normalized,state,stalled,issues,retryRecommendation:retry,meaning,limitations:['This classifies only the supplied status snapshots; no platform API was called.','A safe retry decision depends on idempotency and checking the live platform state.']};
}

export function compareUploadManifests({expected,received}={}){
  for(const [name,manifest] of [['expected',expected],['received',received]])if(!manifest||!Array.isArray(manifest.files)||manifest.files.length>10000)fail(`${name} manifest must contain up to 10,000 files.`);
  const index=(m,label)=>{const map=new Map(),duplicates=[];for(const f of m.files){if(typeof f.path!=='string'||!f.path||f.path.startsWith('/')||f.path.split(/[\\/]/).includes('..'))fail(`${label} contains an unsafe path.`);if(map.has(f.path)){duplicates.push(f.path);continue;}if(!Number.isSafeInteger(f.size)||f.size<0||typeof f.sha256!=='string'||! /^[a-f0-9]{64}$/i.test(f.sha256))fail(`${label} contains an invalid size or SHA-256.`);map.set(f.path,{path:f.path,size:f.size,sha256:f.sha256.toLowerCase()});}return {map,duplicates};};
  const a=index(expected,'Expected'),b=index(received,'Received'),missing=[],extra=[],changed=[];
  for(const [path,file] of a.map){const got=b.map.get(path);if(!got)missing.push(path);else if(got.size!==file.size||got.sha256!==file.sha256)changed.push({path,expected:file,received:got});}
  for(const path of b.map.keys())if(!a.map.has(path))extra.push(path);
  const ok=!missing.length&&!extra.length&&!changed.length&&!a.duplicates.length&&!b.duplicates.length;
  return {schema:'render-ready-upload-manifest-v1',ok,expectedFiles:a.map.size,receivedFiles:b.map.size,missing,extra,changed,duplicatePaths:{expected:a.duplicates,received:b.duplicates},interpretation:'A matching SHA-256 and size show byte equality, not successful playback or platform acceptance.'};
}

export function buildReadinessReport({title='Media dispatch readiness report',platform='generic',mp4=null,captions=[],uploadTrace=null,manifestComparison=null}={}){
  if(typeof title!=='string'||title.length>160)fail('title must be at most 160 characters.');
  if(!['generic','instagram_reels','tiktok','youtube'].includes(platform))fail('Unsupported platform profile.');
  const checks=[];
  if(mp4)checks.push(mp4);
  if(!Array.isArray(captions)||captions.length>20)fail('Provide up to 20 caption check reports.');
  checks.push(...captions);
  if(uploadTrace)checks.push(uploadTrace);
  if(manifestComparison)checks.push(manifestComparison);
  const blockers=checks.flatMap(c=>(c.issues||[]).filter(i=>i.severity==='error'));
  const warnings=checks.flatMap(c=>(c.issues||[]).filter(i=>i.severity==='warning'));
  const verdict=blockers.length?'blocked':warnings.length?'review':'ready-for-next-step';
  return {schema:'render-ready-media-dispatch-report-v1',createdAt:new Date().toISOString(),title,platform,verdict,summary:{checkCount:checks.length,blockerCount:blockers.length,warningCount:warnings.length},checks,publicationState:'not verified',notes:['Preflight results do not prove that a platform accepts, processes, or publishes the file.','Platform upload and publication APIs require account-specific authorization not performed by this service.'],nextSteps:verdict==='blocked'?['Resolve the listed structural or status blockers.','Run the local file check again on the final exact file.']:verdict==='review'?['Review each warning against the target platform and playback.','Retain the exact file hash and upload status receipt.']:['Upload using the chosen platform’s current documented workflow.','Verify the platform processing result and live post separately.']};
}
