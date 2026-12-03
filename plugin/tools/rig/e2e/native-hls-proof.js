/* Validate the native error, its creator and playback recovery in this run.
 * Production identity is bound by native-hls-assemble, not a historical build.
 * Creator stacks bind immediate calls, not every earlier async UI action. */
'use strict';
const crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const BUNDLE='5c8e9855ec855dc9805acef67cdb652482c092f637fcb55161fba3fad34455ed';
const WORKER='e95f1a1d055915f8e02d9c9960b5b459acfae03c389c5d17822690357fc211d2';
const MAIN='5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e';
const prefix='var exports={};var module={exports:exports};function define(f){f()};define.amd=true;(';
const suffix=')(true);';
const stallConsole='HLS Error: Type: mediaError Details: bufferStalledError Fatal: false';
const stallMessage='Playback stalling at @0 due to low buffer (';
function validate(proof,bundle,worker,main){
 const failures=[],need=(ok,name)=>{if(!ok)failures.push(name);};
 try{
  need(proof?.schema==='native-hls-known-issue-proof/v1','schema');
  need(['J-18','J-23','J-27'].includes(proof?.journey),'journey');
  need(proof?.runtimeVersion==='12.2'&&proof?.engine==='chromium','runtime-engine');
  const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
  need(digest(proof?.productionSourceSha256),'production-source-identity');
  need(digest(proof?.productionDllSha256)&&digest(proof?.productionZipSha256)&&proof?.productionReleaseEligible===true&&proof?.identityRuntimeVersion==='12.2','installed-artifact-identity');
  need(Buffer.isBuffer(bundle)&&sha(bundle)===BUNDLE,'native-bundle-hash');
  need(Buffer.isBuffer(worker)&&sha(worker)===WORKER,'blob-hash');
  need(Buffer.isBuffer(main)&&sha(main)===MAIN,'native-main-hash');
  const b=Buffer.isBuffer(bundle)?bundle.toString('utf8'):'',w=Buffer.isBuffer(worker)?worker.toString('utf8'):'';
  const fn=w.startsWith(prefix)&&w.endsWith(suffix)?w.slice(prefix.length,-suffix.length):'';
  need(fn.startsWith('function t(r){e.exports=')&&b.includes('5725:function(e){!'+fn+'(!1)')&&w.slice(99,108)==='e.exports','native-byte-join');
  const x=proof?.exception||{},h=proof?.hls||{},v=proof?.video||{},a=proof?.actor||{},s=proof?.session||{};
  need(typeof x.blobUrl==='string'&&/^blob:http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//.test(x.blobUrl)&&x.workerUrl===x.blobUrl,'blob-identity');
  const source=proof?.nativeSources||{},mainUrl=new URL(source.mainUrl),consoleUrl=new URL(h.consoleUrl),hlsUrl=new URL(source.hlsUrl),blobOrigin=new URL(x.blobUrl.slice(5)).origin;
  need(mainUrl.origin===blobOrigin&&consoleUrl.origin===blobOrigin&&hlsUrl.origin===blobOrigin&&mainUrl.href===consoleUrl.href&&/\/web\/main\.jellyfin\.bundle\.js$/.test(mainUrl.pathname)&&/\/web\/node_modules\.hls\.js\.[^/]+\.chunk\.js$/.test(hlsUrl.pathname),'native-source-url');
  const nativeCaller=stack=>{if(typeof stack!=='string'||/velvetfin(?:\/|\.js)|\/boot\.js/i.test(stack))return false;const frames=stack.split('\n').slice(1).map(v=>v.trim()).filter(Boolean);if(/^at (?:Object\.)?(?:apply|construct)\b/.test(frames[0]||''))frames.shift();const match=(frames[0]||'').match(/https?:\/\/[^\s)]+/);if(!match)return false;try{const url=new URL(match[0].replace(/:\d+:\d+$/,''));return url.href===hlsUrl.href;}catch{return false;}};
  need(nativeCaller(source.blobCallerStack)&&nativeCaller(source.workerCallerStack),'native-creation-callers');
  need(x.sourceSha256===WORKER&&x.scriptId&&x.scriptId===x.frameScriptId&&x.uncaught===true&&x.className==='ReferenceError'&&x.message==='e is not defined'&&x.line===0&&x.column===99,'worker-exception');
  need(h.type==='otherError'&&h.details==='internalException'&&h.fatal===false&&h.event==='demuxerWorker'&&h.enableWorker===false&&typeof h.message==='string'&&h.message.includes('ReferenceError: e is not defined')&&h.message.includes(x.blobUrl),'native-hls-error');
  need(Number.isFinite(x.at)&&Number.isFinite(h.at)&&x.at<=h.at&&Number.isFinite(h.fragmentParsedAt)&&h.fragmentParsedAt>h.at&&Number.isInteger(h.instanceId)&&h.instanceId===h.fragmentInstanceId,'post-error-fragment');
  need(typeof a.userId==='string'&&!!a.userId&&typeof a.itemId==='string'&&!!a.itemId&&a.userId===s.before?.userId&&a.userId===s.after?.userId&&a.itemId===s.before?.itemId&&a.itemId===s.after?.itemId,'actor-item');
  need(!!s.before?.sessionId&&s.before.sessionId===s.after?.sessionId&&s.before.audio===s.after.audio&&s.before.subtitle===s.after.subtitle&&Number.isInteger(s.before.audio)&&Number.isInteger(s.before.subtitle)&&s.before.playMethod==='Transcode'&&s.after.playMethod==='Transcode','stable-session-tracks');
  need(Number.isFinite(v.startedAt)&&v.startedAt>=h.at&&Number.isFinite(v.elapsedMonotonicMs)&&v.elapsedMonotonicMs>=7000&&Number.isFinite(v.startTime)&&Number.isFinite(v.endTime)&&v.endTime-v.startTime>=6&&v.startPaused===false&&v.endPaused===false,'post-error-playback');
  need(Number.isFinite(h.consoleAt)&&h.consoleAt>=x.at&&h.consoleAt<=v.startedAt&&h.consoleCount===1&&h.consoleText==='HLS Error: Type: otherError Details: internalException Fatal: false','console-link');
 }catch(error){failures.push('malformed:'+String(error.message||error));}
 return{eligible:failures.length===0,failures,gateEnabled:false};
}
function hasNativeFrames(stack,header,url,frames,skip=0){
 if(typeof stack!=='string'||/velvetfin(?:\/|\.js)|\/boot\.js/i.test(stack))return false;
 const [first,...calls]=stack.split('\n');
 return first===header&&frames.every(([name,column],index)=>calls[index+skip]?.trim()==='at '+name+' ('+url+':1:'+column+')');
}

/* This join only runs after the pinned worker proof establishes the native sources. */
function recoveredStartupStall(result,proof,worker,workerConsoleIndex){
 if(proof.journey!=='J-18'||proof.engine!=='chromium'||proof.runtimeVersion!=='12.2')return null;
 try{
  const {nativeHlsObservation:observed,nativeHlsPlayback:playback}=result.server;
  const {origin,events,mediaEvents}=observed,{hlsUrl,mainUrl}=proof.nativeSources;
  const stalls=events.filter(row=>row.kind==='error'&&row.details==='bufferStalledError');
  if(stalls.length!==1)return null;
  const stall=stalls[0],{mediaId,instanceId,bufferInfo}=stall;
  const recoveries=events.filter(row=>row.kind==='stall-resolved'&&row.instanceId===instanceId);
  if(recoveries.length!==1||!Number.isSafeInteger(instanceId)||instanceId<=0||instanceId!==worker.instanceId||
   !Number.isSafeInteger(mediaId)||mediaId<=0||worker.mediaId!==mediaId)return null;
  const resolved=recoveries[0],rate=stall.media?.playbackRate;
  const active=media=>media?.mediaId===mediaId&&media.paused===false&&media.seeking===false&&media.ended===false&&media.playbackRate===rate;
  if(!Number.isFinite(rate)||rate<=0)return null;
  if(stall.type!=='mediaError'||stall.fatal!==false||stall.enableWorker!==false||!active(stall.media)||stall.media.time!==0||
   resolved.mediaId!==mediaId||resolved.enableWorker!==false||!active(resolved.media)||!Number.isFinite(resolved.media.time)||
   !(resolved.media.time>0&&resolved.media.time<1))return null;
  const ranges=bufferInfo?.buffered;
  if(!Array.isArray(ranges)||ranges.length!==1||ranges[0].start!==0||bufferInfo.start!==0||bufferInfo.bufferedIndex!==0||
   !Number.isFinite(stall.buffer)||stall.buffer<=0||stall.buffer!==bufferInfo.len||stall.buffer!==bufferInfo.end||stall.buffer!==ranges[0].end)return null;
  if(!stall.message?.startsWith(stallMessage)||!stall.message.endsWith(')')||
   !isDeepStrictEqual(JSON.parse(stall.message.slice(stallMessage.length,-1)),bufferInfo))return null;
  // The playback fixture can wrap the native observer's trigger a second time.
  const recoveryCalls=resolved.stack?.split('\n').slice(1,3).map(line=>line.trim());
  const recoverySkip=recoveryCalls?.[0]==='at e.wrapped (<anonymous>:53:24)'&&
   recoveryCalls[1]==='at Hls.trigger (eval at <anonymous> (eval at evaluate (:311:30)), <anonymous>:1:518)'?2:1;
  if(!hasNativeFrames(stall.stack,'Error: '+stall.message,hlsUrl,[['r._reportStall',465963],['r.poll',463760],['r.tick',462195]])||
   !hasNativeFrames(resolved.stack,'Error',hlsUrl,[['r.stallResolved',464158],['r.poll',462612]],recoverySkip))return null;
  const lifecycle=mediaEvents.filter(event=>event.media?.mediaId===mediaId);
  if(lifecycle.length!==3)return null;
  const [play,waiting,playing]=lifecycle;
  if(![play,waiting,playing].every(event=>event.trusted===true&&active(event.media)&&Number.isFinite(event.at))||
   play.type!=='play'||waiting.type!=='waiting'||playing.type!=='playing'||play.media.time!==0||waiting.media.time!==0||
   !Number.isFinite(playing.media.time)||playing.media.time<0||playing.media.time>=1)return null;
  const started=stall.stalled?.start,stallAt=origin+stall.at,resolvedAt=origin+resolved.at;
  if(![origin,worker.at,started,stall.at,resolved.at,stallAt,resolvedAt].every(Number.isFinite)||
   !(0<=play.at&&play.at<waiting.at&&waiting.at<=started&&started<=stall.at&&worker.at<stall.at&&stall.at<playing.at&&playing.at<resolved.at&&
   resolved.at-started<=1000&&origin+playing.at<=playback.startedAtEpochMs&&resolvedAt<=playback.startedAtEpochMs+playback.elapsedMonotonicMs))return null;
  const before=playback.before.filter(video=>video.mediaId===mediaId),after=playback.after.filter(video=>video.mediaId===mediaId);
  if(before.length!==1||after.length!==1||before[0].paused!==false||after[0].paused!==false||
   !Number.isFinite(before[0].time)||!Number.isFinite(after[0].time)||before[0].time<=0||after[0].time-before[0].time<6)return null;
  const rows=result.rawDiagnostics.console;
  const console=rows.filter(row=>row.type==='error'&&row.text===stallConsole);
  if(console.length!==1||console[0].url!==mainUrl||!Number.isFinite(console[0].at)||Math.abs(console[0].at-stallAt)>25)return null;
  const consoleIndex=rows.indexOf(console[0]);
  return consoleIndex===workerConsoleIndex?null:{consoleIndex,mediaId,instanceId,stallAt,resolvedAt};
 }catch{return null;}
}
module.exports={validate,recoveredStartupStall,BUNDLE,WORKER,MAIN};
