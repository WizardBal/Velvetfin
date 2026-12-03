/* Exact owned-process restart evidence; no generic network-error window. */
'use strict';
const crypto=require('node:crypto');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const hash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
function restartErrors(p){
 const failures=[];const need=(condition,message)=>{if(!condition)failures.push(message);};
 try{
  const base=new URL(p.base),q=p.controlRequest,c=p.controlResponse,old=c.oldProcess,next=c.newProcess;
  need(base.hostname==='127.0.0.1'&&['http:','https:'].includes(base.protocol)&&!base.username&&!base.password&&!base.search&&!base.hash,'owned loopback base');
  need(['restart','upgrade'].includes(q.action)&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(q.nonce)&&c.nonce===q.nonce&&c.action===q.action&&c.passed===true&&!c.error,'control identity');
  for(const name of ['requestObservedAt','stopRequestedAt','healthyAt','completedAt'])need(finite(c[name]),'finite '+name);
  for(const proc of [old,next]){need(Number.isInteger(proc.pid)&&proc.pid>0&&/^\d{15,22}$/.test(proc.creationFileTime)&&finite(proc.startEpochMs),'process identity');need(Number((BigInt(proc.creationFileTime)-116444736000000000n)/10000n)===proc.startEpochMs,'native creation time binding');}
  need(old.pid!==next.pid&&old.creationFileTime!==next.creationFileTime,'distinct replacement process');
  need(old.exited===true&&Number.isInteger(old.exitCode)&&finite(old.exitedAt)&&finite(old.observedExitedAt),'actual old exit');
  need(old.startEpochMs<=c.requestObservedAt&&c.requestObservedAt<=c.stopRequestedAt&&c.stopRequestedAt<=old.exitedAt&&old.exitedAt<=old.observedExitedAt&&old.observedExitedAt<=next.startEpochMs&&next.startEpochMs<=c.healthyAt&&c.healthyAt<=c.completedAt,'process chronology');
  const listener=c.listenerOwnership;need(listener?.passed===true&&listener.port===Number(base.port|| (base.protocol==='https:'?443:80))&&listener.expectedPid===next.pid&&Array.isArray(listener.actualPids)&&listener.actualPids.length>0&&listener.actualPids.every(pid=>pid===next.pid),'replacement listener owner');
  need(hash(p.expectedDllSha256)&&c.dll?.expectedSha256===p.expectedDllSha256&&c.dll?.restoredSha256===p.expectedDllSha256,'exact candidate DLL restored');
  if(q.action==='restart')need(c.dll?.beforeSha256===p.expectedDllSha256,'restart began with candidate DLL');
  else{const u=c.upgradeDll;need(c.dll?.beforeSha256===null&&hash(u?.baselineDllSha256)&&hash(u?.baselineZipSha256)&&u.baselineDllSha256!==p.expectedDllSha256&&u.stagedCandidateSha256===p.expectedDllSha256&&u.baselineArchive==='control-events/'+q.nonce+'-baseline.zip','exact baseline and staged candidate provenance');
   const prior=p.baselineControl,bq=prior.request,bc=prior.response,listener=bc.listenerOwnership;
   need(bq.action==='load-baseline'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(bq.nonce)&&bq.nonce!==q.nonce&&bc.nonce===bq.nonce&&bc.action===bq.action&&bc.passed===true&&!bc.error,'actual baseline control identity');
   need(bc.newProcess?.pid===old.pid&&bc.newProcess?.creationFileTime===old.creationFileTime&&bc.newProcess?.startEpochMs===old.startEpochMs&&finite(bc.completedAt)&&finite(bc.healthyAt)&&bc.newProcess.startEpochMs<=bc.healthyAt&&bc.healthyAt<=bc.completedAt&&bc.completedAt<=c.requestObservedAt,'baseline process is the actual upgrade old process');
   need(listener?.passed===true&&listener.port===Number(base.port||(base.protocol==='https:'?443:80))&&listener.expectedPid===old.pid&&Array.isArray(listener.actualPids)&&listener.actualPids.length>0&&listener.actualPids.every(pid=>pid===old.pid),'baseline listener ownership');
   need(typeof bc.baselineInstall?.version==='string'&&/^\d+\.\d+\.\d+\.\d+$/.test(bc.baselineInstall.version)&&bc.baselineInstall.zipSha256===u.baselineZipSha256&&bc.baselineInstall.installedDllSha256===u.baselineDllSha256&&bc.dll?.expectedSha256===p.expectedDllSha256&&bc.dll?.beforeSha256===p.expectedDllSha256&&bc.dll?.restoredSha256===null,'same installed baseline archive and candidate transition');
   for(const [key,value]of Object.entries({request:bq,response:bc})){const artifact=prior.artifacts[key],bytes=Buffer.from(artifact.rawBase64,'base64');need(artifact.relativePath==='control-events/'+bq.nonce+'-'+key+'.json'&&sha(bytes)===artifact.sha256&&JSON.stringify(JSON.parse(bytes.toString('utf8')))===JSON.stringify(value),'actual prior baseline control artifact '+key);}
   const recovery=p.upgradeRecovery,a=recovery.authenticated,rows=recovery.handshakes,selected=rows.find(row=>row.requestId===recovery.recoveryHandshakeId),sockets=recovery.nativeSockets.filter(row=>row.nativeCdpRequestId===selected?.requestId),url=new URL(a.url);
   const pre=recovery.preStopAttempts,after=recovery.recoveryAttempts,identity=recovery.probeIdentity,first=pre?.[0],last=after?.at(-1),preBody=Buffer.from(first?.body?.base64||'','base64');
   need(Array.isArray(pre)&&pre.length===1&&first.status===200&&first.url===a.url&&first.finishedAt<=c.stopRequestedAt&&sha(preBody)===first.body.sha256&&preBody.length===first.body.bytes&&JSON.parse(preBody.toString('utf8')).Id===a.userId&&Array.isArray(after)&&after.length>0&&last.status===200&&last.startedAt===a.startedAt&&last.finishedAt===a.finishedAt&&identity?.userId===a.userId&&identity.tokenSha256===a.tokenSha256&&hash(identity.deviceIdSha256)&&hash(identity.headerSha256?.authorization)&&pre.concat(after).every(row=>row.url===a.url&&row.tokenSha256===identity.tokenSha256&&JSON.stringify(row.requestHeaderSha256)===JSON.stringify(identity.headerSha256))&&Array.isArray(recovery.preStopBrowserCurrentUser)&&recovery.preStopBrowserCurrentUser.length>0,'same native authorization pre-positive and post-upgrade proof');
   need(a.method==='GET'&&a.status===200&&a.userId&&hash(a.tokenSha256)&&url.origin===base.origin&&url.pathname===base.pathname.replace(/\/$/,'')+'/Users/'+a.userId&&finite(a.startedAt)&&finite(a.finishedAt)&&a.startedAt>=c.completedAt&&a.finishedAt>=a.startedAt&&a.finishedAt<=c.stopRequestedAt+90000,'authenticated HTTP upgrade recovery');
   const socketAt=selected?.request?.wallTime*1000+(selected?.response?.timestamp-selected?.request?.timestamp)*1000;
   need(selected?.response?.status===101&&finite(socketAt)&&socketAt>=c.newProcess.startEpochMs&&socketAt>=c.stopRequestedAt&&selected.tokenSha256===a.tokenSha256&&!selected.closed&&!selected.errors?.length&&selected.frames?.some(frame=>finite(frame.timestamp)&&frame.timestamp>=selected.response.timestamp&&frame.bytes>0)&&sockets.length===1&&!sockets[0].closedAt&&!sockets[0].errors?.length&&sockets[0].receivedFrames>0&&finite(recovery.observedAt)&&recovery.observedAt>=c.completedAt&&recovery.observedAt<=c.stopRequestedAt+90000,'live authenticated replacement socket');
  }
  for(const [key,value]of Object.entries({request:q,response:c})){
   const artifact=p.controlArtifacts[key],bytes=Buffer.from(artifact.rawBase64,'base64');
   need(artifact.relativePath==='control-events/'+q.nonce+'-'+key+'.json','confined control artifact path');
   need(sha(bytes)===artifact.sha256&&JSON.stringify(JSON.parse(bytes.toString('utf8')))===JSON.stringify(value),'actual control artifact '+key);
  }
 }catch(error){failures.push('incomplete restart proof: '+error.message);}
 return failures;
}
function errors(p){
 const failures=restartErrors(p);const need=(condition,message)=>{if(!condition)failures.push(message);};
 try{
  need(p?.schema==='availability-faults/v1','schema');
  const base=new URL(p.base),q=p.controlRequest,c=p.controlResponse,r=p.response,v=p.recovery,old=c.oldProcess,next=c.newProcess;
  const owned=url=>{const parsed=new URL(url);return parsed.origin===base.origin&&(base.pathname==='/'||parsed.pathname===base.pathname.replace(/\/$/,'')||parsed.pathname.startsWith(base.pathname.replace(/\/$/,'')+'/'));};
  need(owned(r.url)&&r.url===v.url&&r.method==='GET'&&v.method==='GET'&&r.status===503&&v.status===200,'same exact GET route recovery');
  for(const response of [r,v]){
   const start=response===r?response.requestAt:response.startedAt;
   need(finite(start)&&finite(response.at)&&finite(response.finishedAt)&&start<=response.at&&response.at<=response.finishedAt,'response completion chronology');
   const body=response.body,bytes=Buffer.from(body.base64,'base64');
   need(body.finished===true&&!body.error&&bytes.toString('base64')===body.base64&&Number.isInteger(body.bytes)&&body.bytes===bytes.length&&body.sha256===sha(bytes)&&body.representation==='actual browser-exposed body bytes','actual complete body');
   if(body.bytes===0)need(response.headers?.['content-length']==='0'&&!response.headers?.['content-encoding'],'observed genuine empty HTTP body');
  }
  const captured=r.nativeBody;
  need(captured?.complete===true&&captured.noRefetch===true&&captured.durableMessages===true&&captured.readBy==='direct native CDP Network.getResponseBody; no HTTP refetch','direct original native body without HTTP refetch');
  need(typeof captured?.requestId==='string'&&!!captured.requestId&&typeof captured.loaderId==='string'&&!!captured.loaderId&&captured.loaderId===captured.requestLoaderId&&captured.playwrightRequestGuid===r.transport?.requestGuid&&captured.playwrightResponseGuid===r.transport?.responseGuid,'native body joins original protocol request and loader');
  need(finite(captured?.responseTimestamp)&&finite(captured?.loadingFinishedTimestamp),'native body completed after original response');
  const native=p.pendingAtStop,t=native.timing;
  need(typeof native.requestGuid==='string'&&!!native.requestGuid&&typeof native.responseGuid==='string'&&!!native.responseGuid&&native.requestGuid!==native.responseGuid&&!r.transportError,'actual native transport identities');
  need(native.stopRequestedAt===c.stopRequestedAt&&JSON.stringify(r.transport)===JSON.stringify({requestGuid:native.requestGuid,responseGuid:native.responseGuid,timing:t}),'same actual pending transport proof');
  need(finite(t.startTime)&&finite(t.responseStart)&&finite(t.responseEnd)&&t.responseStart>=0&&t.responseEnd>=t.responseStart,'native transport chronology');
  const firstByteAt=t.startTime+t.responseStart,completeAt=t.startTime+t.responseEnd;
  need(firstByteAt>=c.stopRequestedAt&&completeAt<=v.finishedAt&&r.at>=c.stopRequestedAt&&r.finishedAt<=v.finishedAt,'actual pending request first response inside exact route outage');
  if(q.action==='upgrade')need(firstByteAt<=c.completedAt&&r.at<=c.completedAt,'upgrade failure occurred before owned control completion');
  need(v.startedAt>=c.healthyAt&&v.startedAt>=c.completedAt&&v.finishedAt>=c.completedAt&&v.finishedAt-c.stopRequestedAt<=90000,'bounded independent post-control recovery');
  const attempts=p.recoveryAttempts;
  need(Array.isArray(attempts)&&attempts.length>0&&attempts.every(attempt=>attempt.url===r.url&&attempt.method==='GET'&&finite(attempt.startedAt)&&finite(attempt.finishedAt)&&attempt.startedAt>=c.completedAt&&attempt.startedAt>=c.healthyAt&&attempt.finishedAt>=attempt.startedAt),'exact route recovery attempts');
  need(Array.isArray(attempts)&&attempts.every((attempt,index)=>index===0||attempt.startedAt>=attempts[index-1].finishedAt),'actual sequential recovery attempt order');
  need([r,...attempts].every(response=>response.requestHeaderSha256&&typeof response.requestHeaderSha256==='object'&&!Array.isArray(response.requestHeaderSha256)&&Object.entries(response.requestHeaderSha256).every(([name,value])=>name===name.toLowerCase()&&hash(value))),'actual captured header digest maps');
  const authority=headers=>Object.entries(headers||{}).map(([key,value])=>[key.toLowerCase(),value]).filter(([key])=>/^(authorization|x-emby-authorization|x-emby-token|x-mediabrowser-token)$/.test(key)).sort(([a],[b])=>a.localeCompare(b));
  need(!r.requestHeadersError&&attempts.every(attempt=>JSON.stringify(authority(attempt.requestHeaderSha256))===JSON.stringify(authority(r.requestHeaderSha256))),'same original native request authentication');
  const first=attempts?.find(attempt=>attempt.status===200);
  need(first&&JSON.stringify(first)===JSON.stringify(v)&&finite(p.routeRecoveredAt)&&p.routeRecoveredAt===first.finishedAt,'first exact route successful recovery');
  need(typeof r.id==='string'&&!!r.id,'actual response identity');
 }catch(error){failures.push('incomplete proof: '+error.message);}
 return failures;
}
function expected(page,entry){return(page.expectedAvailabilityFaults||[]).some(p=>{
 const joined=(page.requests||[]).some(request=>request.url===p.response.url&&request.method==='GET'&&request.status===503&&request.at===p.response.requestAt&&JSON.stringify(request.transport)===JSON.stringify(p.response.transport));
 const responseJoined=(page.badResponses||[]).some(response=>response.url===p.response.url&&response.status===503&&response.at===p.response.at&&response.availabilityResponseId===p.response.id&&JSON.stringify(response.transport)===JSON.stringify(p.response.transport));
 if(!joined||!responseJoined||errors(p).length||entry.url!==p.response.url||!finite(entry.at)||entry.at<p.controlResponse.stopRequestedAt||entry.at>p.recovery.finishedAt)return false;
 if(entry.status!==undefined)return entry.status===503&&entry.method==='GET'&&entry.availabilityResponseId===p.response.id&&entry.at===p.response.at;
 return entry.type==='error'&&/^Failed to load resource: the server responded with a status of 503 \([^\r\n]*\)$/.test(entry.text||'')&&Math.abs(entry.at-p.response.at)<=250;
});}
module.exports={errors,expected,sha,restartErrors};
