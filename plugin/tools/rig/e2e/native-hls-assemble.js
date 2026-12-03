/* Assemble only exact same-journey evidence; incomplete joins stay ineligible. */
'use strict';
const {validate,recoveredStartupStall,BUNDLE,WORKER,MAIN}=require('./native-hls-proof');
const crypto=require('node:crypto');
function assemble(result,runtimeVersion){
 const output={gateEnabled:false,eligible:false,missing:[],proof:null,startupStall:null};
 try{
  const data=result.server||{},observation=data.nativeHlsObservation,playback=data.nativeHlsPlayback,trace=result.nativeHlsEvidence?.cdp,consoleRows=result.rawDiagnostics?.console||[];
  const identity=result.nativeHlsEvidence?.productionIdentity,identityBytes=Buffer.from(identity?.identityFileBase64||'','base64'),identityContent=JSON.parse(identityBytes.toString('utf8'));if(crypto.createHash('sha256').update(identityBytes).digest('hex')!==identity?.identityFileSha256||(identityContent.workspaceIdentityAtLaunch?.sourceSha256||identityContent.identity?.sourceSha256)!==identity?.sourceSha256||identityContent.pluginDllSha256!==identity?.dllSha256||identityContent.pluginZipSha256!==identity?.zipSha256||identityContent.runtimeVersion!==identity?.runtimeVersion||identityContent.releaseEligible!==identity?.releaseEligible)throw Error('production identity receipt missing or inconsistent');
  if(!observation||!playback||!trace?.supported||trace.errors?.length)throw Error('same-journey playback, passive observation or clean CDP trace missing');
  if(observation.captureErrors?.length)throw Error('passive observer reported capture failures');
  const workers=(trace.workers||[]).filter(w=>w.targetType==='worker'&&w.url?.startsWith('blob:')&&w.scripts?.some(s=>s.url===w.url&&s.sha256===WORKER));
  if(workers.length!==1)throw Error('expected one exact HLS blob target');
  const target=workers[0],scripts=target.scripts.filter(s=>s.url===target.url&&s.sha256===WORKER&&s.base64),pauses=(target.pauses||[]).filter(p=>p.reason==='exception'&&p.data?.className==='ReferenceError'&&p.data?.uncaught===true);
  if(scripts.length!==1||pauses.length!==1)throw Error('missing or ambiguous blob source or uncaught worker exception');
  const script=scripts[0],pause=pauses[0],frame=pause.frames?.[0];
  const inDocument=b=>Number.isFinite(b.at)&&b.at>=observation.origin&&b.at<=pause.at;
  const passiveWorkers=(observation.workers||[]).filter(w=>w.url===target.url),blobs=(observation.blobs||[]).filter(b=>b.url===target.url&&b.sha256===WORKER&&b.base64),bundles=(observation.nativeBundles||[]).filter(b=>b.sha256===BUNDLE&&b.base64&&b.status===200&&inDocument(b)),mains=(observation.nativeBundles||[]).filter(b=>b.sha256===MAIN&&b.base64&&b.status===200&&inDocument(b));
  if(passiveWorkers.length!==1||blobs.length!==1||bundles.length!==1||mains.length!==1||passiveWorkers[0].errors?.length!==1)throw Error('native main/bundle/blob/worker event association missing or ambiguous');
  const error=passiveWorkers[0].errors[0];if(error.trusted!==true||error.filename!==target.url||error.line!==1||error.column!==100)throw Error('trusted native worker error location unavailable or different');
  const events=(observation.events||[]).filter(e=>e.kind==='error'&&e.message?.includes(target.url));if(events.length!==1)throw Error('HLS event association missing or ambiguous');
  const h=events[0],fragments=(observation.events||[]).filter(e=>e.kind==='fragment-parsed'&&e.instanceId===h.instanceId&&e.at>h.at);if(!fragments.length)throw Error('same-HLS-instance post-error parsed fragment missing');
  const console=consoleRows.filter(e=>e.type==='error'&&e.text==='HLS Error: Type: otherError Details: internalException Fatal: false');if(console.length!==1)throw Error('expected one exact console event');
  const state=value=>({userId:value.UserId,itemId:value.ItemId,sessionId:value.Id,audio:value.PlayState?.AudioStreamIndex,subtitle:value.PlayState?.SubtitleStreamIndex,playMethod:value.PlayState?.PlayMethod});
  const before=playback.before?.find(v=>!v.paused),after=playback.after?.find(v=>!v.paused),elapsed=playback.elapsedMonotonicMs;
  const proof={schema:'native-hls-known-issue-proof/v1',journey:result.journey,runtimeVersion,engine:result.environment?.engine,productionSourceSha256:identity.sourceSha256,productionDllSha256:identity.dllSha256,productionZipSha256:identity.zipSha256,productionReleaseEligible:identity.releaseEligible,identityRuntimeVersion:identity.runtimeVersion,exception:{blobUrl:target.url,workerUrl:passiveWorkers[0].url,sourceSha256:script.sha256,scriptId:script.scriptId,frameScriptId:frame?.location?.scriptId,uncaught:pause.data.uncaught,className:pause.data.className,message:pause.data.description?.split('\n')[0]?.replace(/^ReferenceError: /,''),line:frame?.location?.lineNumber,column:frame?.location?.columnNumber,at:pause.at},hls:{type:h.type,details:h.details,fatal:h.fatal,event:h.event,enableWorker:h.enableWorker,message:h.message,at:observation.origin+h.at,fragmentParsedAt:observation.origin+fragments[0].at,instanceId:h.instanceId,fragmentInstanceId:fragments[0].instanceId,consoleAt:console[0].at,consoleCount:console.length,consoleText:console[0].text},actor:{userId:playback.userId,itemId:playback.itemId},session:{before:state(playback.initialSession),after:state(playback.finalSession)},video:{startedAt:playback.startedAtEpochMs,elapsedMonotonicMs:elapsed,startTime:before?.time,endTime:after?.time,startPaused:before?.paused,endPaused:after?.paused}};
  proof.nativeSources={mainUrl:mains[0].url,hlsUrl:bundles[0].url,blobCallerStack:blobs[0].callerStack,workerCallerStack:passiveWorkers[0].callerStack};proof.hls.consoleUrl=console[0].url;
  const bundle=Buffer.from(bundles[0].base64,'base64'),worker=Buffer.from(blobs[0].base64,'base64'),main=Buffer.from(mains[0].base64,'base64'),cdpWorker=Buffer.from(script.base64,'base64');if(!worker.equals(cdpWorker))throw Error('passive blob and CDP script bytes differ');
  output.proof=proof;output.validation=validate(proof,bundle,worker,main);output.eligible=output.validation.eligible;output.sourceReferences={bundleSha256:bundles[0].sha256,mainSha256:mains[0].sha256,workerSha256:blobs[0].sha256,targetId:target.targetId,scriptId:script.scriptId,consoleIndex:consoleRows.indexOf(console[0])};
  if(output.validation.failures.every(failure=>failure==='installed-artifact-identity')){
   output.startupStall=recoveredStartupStall(result,proof,h,output.sourceReferences.consoleIndex);
  }
 }catch(error){output.missing.push(String(error.message||error));}
 return output;
}
module.exports={assemble};
