/* Bug sensitivity requires the specific observed causal class, never a label. */
'use strict';
function settingsWitness(result,actual){
 try{
  const {documentIdentity}=require('./lifecycle'),read=(proof,snapshot)=>documentIdentity({nativeDocument:proof,current:snapshot,documentStartedAt:proof?.dom?.documentStartedAt}),first=read(actual.beforeNativeDocument,actual.before),last=read(actual.afterNativeDocument,actual.after),number=Number.isFinite;
  if(!actual.baselineKnown||actual.navigationDuringWindow!==false||!first||JSON.stringify(first)!==JSON.stringify(last)||!actual.before.userId||actual.before.userId!==actual.after.userId||!Array.isArray(actual.expectedRows)||!actual.expectedRows.length||new Set(actual.expectedRows).size!==actual.expectedRows.length||![actual.clearedAt,actual.deadline,actual.observedAt].every(number)||actual.deadline<actual.clearedAt+10000||actual.after.at<actual.deadline||actual.observedAt<actual.afterNativeDocument.after.finishedAt||actual.beforeNativeDocument.after.finishedAt>actual.clearedAt||actual.afterNativeDocument.before.startedAt<actual.clearedAt)return false;
  if(actual.after.roots.some(root=>root.visible===true&&root.hero===1&&root.errorRows===0&&actual.expectedRows.every(key=>root.rows[key]?.length)))return false;
  const [frame,loader,url,origin]=first;
  return actual.consumed.some(event=>{
   if(event.kind!=='status'||event.status!==503||event.method!=='GET'||!/\/Velvetfin\/Settings(?:\?|$)/i.test(event.url)||new URL(event.url).origin!==new URL(url).origin||event.error||![event.at,event.completedAt].every(number)||!(origin<=event.at&&event.at<=event.completedAt&&event.completedAt<=actual.before.at))return false;
   const emitted=(result.faults||[]).filter(row=>row.requestGuid===event.requestGuid&&row.nativeRequestId===event.nativeRequestId&&row.id===event.id),requests=(result.requests||[]).filter(row=>row.requestGuid===event.requestGuid),native=(result.nativeFaultRequests||[]).filter(row=>row.requestId===event.nativeRequestId),bodies=(result.faultResponses||[]).filter(row=>row.requestId===event.nativeRequestId);
   if(!event.requestGuid||!event.nativeRequestId||emitted.length!==1||requests.length!==1||requests[0].nativeRequestId!==event.nativeRequestId||requests[0].method!=='GET'||requests[0].url!==event.url||requests[0].status!==503||native.length!==1||native[0].frameId!==frame||native[0].loaderId!==loader||native[0].url!==event.url||native[0].method!=='GET'||event.nativeInitiator?.frameId!==frame||event.nativeInitiator?.loaderId!==loader||bodies.length!==1)return false;
   const body=bodies[0],proof=body.nativeBody,bytes=Buffer.from(body.base64,'base64'),sha=require('node:crypto').createHash('sha256').update(bytes).digest('hex');
   return body.url===event.url&&body.method==='GET'&&body.status===503&&body.faultId===String(event.id)&&body.headers?.['x-velvetfin-test-fault']===String(event.id)&&number(body.at)&&event.at<=body.at&&body.at<=event.completedAt+1500&&bytes.length>0&&body.bytes===bytes.length&&body.sha256===sha&&event.bodySha256===sha&&!body.bodyError&&body.frameId===frame&&proof?.requestId===event.nativeRequestId&&proof.requestFrameId===frame&&(!Object.hasOwn(proof,'responseFrameId')||proof.responseFrameId===frame)&&proof.requestLoaderId===loader&&proof.loaderId===loader&&proof.complete===true&&proof.noRefetch===true&&proof.durableMessages===true&&proof.readBy==='direct native CDP Network.getResponseBody; no HTTP refetch';
  });
 }catch{return false;}
}
function qualify(result,id){
 if(result.setupFailure)return false;
 const failed=(result.lifecycle?.checks||[]).filter(check=>check.id===id&&check.passed===false);
 if(id==='initial-home-mount')return failed.some(check=>check.actual.phase==='fresh-context'&&check.actual.roots.length>1);
 if(id==='home-recovers-after-clear')return failed.some(check=>settingsWitness(result,check.actual));
 if(id==='current-account-home')return failed.some(check=>check.actual.wrong.some(wrong=>wrong.id&&(result.faults||[]).some(event=>event.kind==='reorder'&&event.responseStatus===200&&event.requestedUserId&&event.requestedUserId.toLowerCase()!==check.actual.userId.toLowerCase()&&event.deliveredAt<=check.actual.snapshot.at&&(event.responseItemIds||[]).some(id=>id.toLowerCase()===wrong.id.toLowerCase())&&/refreshLive/.test(event.initiatorStack||''))));
 return false;
}
module.exports={qualify};
