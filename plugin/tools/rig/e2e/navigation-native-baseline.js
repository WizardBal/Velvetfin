/* These classifications apply only to the held native details operation in
 * this suite. Raw errors remain in every record. Unknown errors still fail. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..');
const baselineFiles={Movie:'.test-results/rig-receipts/run-84/journeys/stock-Movie.json',Episode:'.test-results/rig-receipts/run-84/journeys/stock-Episode.json'};
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const fingerprint=stack=>String(stack||'').split('\n').filter(line=>/http:\/\/127\.0\.0\.1:\d+\/(?:jellyfin\/)?web\/[^\s)]*\.(?:bundle|chunk)\.js/.test(line)).map(line=>line.replace(/http:\/\/127\.0\.0\.1:\d+\//g,'http://LOOPBACK/')).join('\n');
function canonical(value,userId){const u=new URL(value);u.pathname=u.pathname.replace(/^\/jellyfin\//,'/');for(const name of [...u.searchParams.keys()])if(/^userid$/i.test(name)&&u.searchParams.get(name)===userId)u.searchParams.set(name,'CURRENT_ACTOR');u.searchParams.sort();return u.pathname+'?'+u.searchParams.toString()}
function classify(page,{spec,fixture,held,starts}){
 const output={method:'Exact stock-operation/path/native-initiator/held-response phase matching; no global error exemption',classifications:[],exceptionClassifications:[],baseline:null};
 if(spec.action!=='switch'||![12,13].includes(spec.index)||!held?.releasedAt||held.status!==200)return output;
 const type=spec.index===12?'Movie':'Episode',file=baselineFiles[type],bytes=fs.readFileSync(path.join(ROOT,file)),baseline=JSON.parse(bytes),item=type==='Movie'?fixture.movie:fixture.episode;
 if(baseline.stock!==true||baseline.passed!==true||baseline.final?.plugin!==false||baseline.item?.Id!==item.Id||baseline.pending?.status!==200||baseline.pending?.delivered!==true)return output;
 output.baseline={path:file,sha256:sha(bytes),stock:true,item:baseline.item,firstUserId:baseline.firstUserId,secondUserId:baseline.secondUserId,pending:baseline.pending,pendingAncestors:baseline.pendingAncestors};
 for(const response of page.badResponses.slice(starts.responses)){
  const url=new URL(response.url),ancestor=url.pathname.toLowerCase().endsWith('/items/'+item.Id.toLowerCase()+'/ancestors'),lateNative=type==='Episode'&&response.status===404&&response.at>=held.releasedAt&&response.at<=held.releasedAt+4000;
  const duringLogout=(page.expectedNativeWindows||[]).some(window=>response.at>=window.start&&response.at<=window.end);
  if(!(ancestor&&response.status===401&&duringLogout&&response.at<held.releasedAt||lateNative))continue;
  const native=(page.nativeTraffic||[]).find(request=>request.url===response.url&&request.at>=held.requestedAt&&Math.abs(request.at-response.at)<5000&&fingerprint(request.stack)&&!/\/velvetfin\/(?:velvetfin|boot)\.js/.test(request.stack||''));
  if(!native)continue;
  const candidatePath=canonical(response.url,fixture.b.UserId),stockRequest=(baseline.initiators||[]).find(request=>canonical(request.url,baseline.secondUserId)===candidatePath&&fingerprint(request.stack)===fingerprint(native.stack)&&!/\/velvetfin\/(?:velvetfin|boot)\.js/.test(request.stack||''));
  if(!stockRequest)continue;
  const stockBad=(baseline.badResponses||[]).find(row=>row.status===response.status&&canonical(row.url,baseline.secondUserId)===candidatePath);
  const stockTransport=ancestor&&baseline.pendingAncestors?.status===401&&baseline.pendingAncestors.delivered===true&&canonical(baseline.pendingAncestors.url,baseline.secondUserId)===candidatePath;
  if(!stockBad&&!stockTransport)continue;
  if(lateNative&&(!stockBad||stockBad.at<baseline.pending.releasedAt||stockRequest.at<baseline.pending.releasedAt||native.at<held.releasedAt))continue;
  output.classifications.push({response,request:{url:native.url,at:native.at,stack:native.stack},stock:{path:file,sha256:output.baseline.sha256,response:stockBad||null,transport:stockTransport?baseline.pendingAncestors:null,request:stockRequest},reason:ancestor?'The old native Ancestors request uses its invalidated original token during native logout.':'The stock native Episode controller resumes its held old item and requests its collections or series under the new restricted actor.'});
 }
 for(const exception of page.exceptions.slice(starts.exceptions)){
  if(exception.text!=='Response')continue;
  const rejection=(page.navigationRejections||[]).find(row=>row.response?.status===404&&Math.abs(row.at-exception.at)<=100&&!row.reasonStack&&output.classifications.some(cause=>cause.response.status===404&&cause.response.url===row.response.url&&Math.abs(cause.response.at-exception.at)<=100));
  const cause=output.classifications.find(row=>row.response.status===404&&row.response.url===rejection?.response.url&&Math.abs(row.response.at-exception.at)<=100);
  const stockException=(baseline.exceptions||[]).find(row=>row.text==='Response'&&cause?.stock.response&&Math.abs(row.at-cause.stock.response.at)<=100);
  if(cause&&rejection&&stockException)output.exceptionClassifications.push({exception,rejection,stockException,stockResponse:cause.stock.response,baselinePath:file,baselineSha256:output.baseline.sha256,reason:'The actual rejected Response object URL/status identifies the same stock-native held Episode404; arbitrary Response exceptions remain failures.'});
 }
 return output;
}
function checkedView(page,starts,classification){
 const matches=response=>classification.classifications.some(row=>row.response===response);
 const resourceError=entry=>classification.classifications.some(row=>entry.url===row.response.url&&Math.abs(entry.at-row.response.at)<1000&&entry.type==='error'&&new RegExp('^Failed to load resource: the server responded with a status of '+row.response.status+' \\((?:Unauthorized|Not Found)\\)$').test(entry.text));
 return{...page,console:page.console.slice(starts.console).filter(entry=>!resourceError(entry)),exceptions:page.exceptions.slice(starts.exceptions).filter(exception=>!classification.exceptionClassifications.some(row=>row.exception===exception)),badResponses:page.badResponses.slice(starts.responses).filter(response=>!matches(response))};
}
module.exports={classify,checkedView,baselineFiles,fingerprint,canonical};
