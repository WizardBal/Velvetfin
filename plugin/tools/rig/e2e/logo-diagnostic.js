/* Passive J-21 diagnostics. Capture original Chromium logo response bytes via
 * CDP; no refetch, production export, native patch, or success inference. */
'use strict';
const nativeBody=require('./native-body');
const crypto=require('node:crypto');

function installDocumentTrace(){
  if(window.__rigLogoTrace)return;
  const events=[],ids=new WeakMap();let next=0,dropped=0;
  const snap=node=>{if(!ids.has(node))ids.set(node,++next);return{id:ids.get(node),className:node.className,style:node.getAttribute('style'),trackedSource:node._mqLogoSrc??null,connected:node.isConnected,parent:node.parentElement?.className||null,inManagedIntro:!!node.closest('.mq-detail-intro')};};
  const push=(kind,node,oldValue)=>{if(events.length>=100){dropped++;return;}events.push({at:performance.now(),kind,oldValue:oldValue??null,...snap(node)});};
  const logos=node=>{if(node.nodeType!==1)return[];return [...(node.matches('.detailLogo')?[node]:[]),...node.querySelectorAll('.detailLogo')];};
  new MutationObserver(records=>{for(const record of records){if(record.type==='attributes'&&record.target.matches('.detailLogo'))push(record.attributeName,record.target,record.oldValue);if(record.type==='childList'){for(const node of record.addedNodes)for(const logo of logos(node))push('added',logo);for(const node of record.removedNodes)for(const logo of logos(node))push('removed',logo);}}}).observe(document,{subtree:true,childList:true,attributes:true,attributeOldValue:true,attributeFilter:['style','class']});
  window.__rigLogoTrace={snapshot:()=>({events,dropped,current:Array.from(document.querySelectorAll('.detailLogo')).map(snap)})};
  window.__rigActiveLogo=itemId=>Array.from(document.querySelectorAll('#itemDetailPage:not(.hide) .detailLogo')).find(node=>{const b=node.getBoundingClientRect(),s=getComputedStyle(node);return b.width>0&&b.height>0&&s.visibility!=='hidden'&&s.display!=='none'&&s.backgroundImage.toLowerCase().includes('/items/'+itemId.toLowerCase()+'/images/logo');})||null;
}
async function installTrace(page){
 await page.raw.addInitScript(installDocumentTrace);
 await page.raw.evaluate(installDocumentTrace);
}

async function observeItem(page,base,itemId){
 const pattern='/Items/'+itemId+'/Images/Logo(?:[/?]|$)';
 const chromium=page.rigEnvironment?.engine==='chromium';
 const observer=chromium?await nativeBody.observe(page,{origin:base,pattern,method:'GET'}):null,failed=[],fallback=[],tasks=[];
 const onResponse=response=>{if(chromium||!new RegExp(pattern,'i').test(response.url()))return;const row={url:response.url(),status:response.status(),method:response.request().method(),requestGuid:response.request()._guid};fallback.push(row);tasks.push(response.body().then(bytes=>{row.base64=bytes.toString('base64');row.sha256=crypto.createHash('sha256').update(bytes).digest('hex');row.bytes=bytes.length;row.nativeBody={complete:true,noRefetch:true,readBy:'original Playwright response body'};},error=>{row.bodyError=String(error.message);}));};
 const onFailure=request=>{if(new RegExp(pattern,'i').test(request.url()))failed.push({url:request.url(),requestGuid:request._guid,method:request.method(),failure:request.failure(),at:Date.now()});};
 page.raw.on('requestfailed',onFailure);
 page.raw.on('response',onResponse);
 return async()=>{
  let captureError=null,trace=null;
  try{const deadline=Date.now()+10000;do{if(observer)await observer.collect();else await Promise.allSettled(tasks);if((observer?.records||fallback).some(row=>row.nativeBody?.complete||row.bodyError))break;await new Promise(resolve=>setTimeout(resolve,50));}while(Date.now()<deadline);}catch(error){captureError=String(error.stack||error);}
  page.raw.off('requestfailed',onFailure);page.raw.off('response',onResponse);
  try{trace=await page.evaluate(()=>window.__rigLogoTrace?.snapshot()||null);}catch(error){captureError=(captureError||'')+' trace: '+String(error.message);}
  const evidence={kind:'J-21-passive-logo-diagnostic',itemId,trace,requests:observer?.requestRecords||[],responses:observer?.records||fallback,requestFailures:failed,captureErrors:observer?.captureErrors||[],captureError,bodySource:chromium?'Original Chromium CDP Network.getResponseBody, no refetch':'Original Playwright response body, no refetch'};
  try{if(observer)await observer.close();}catch(error){evidence.closeError=String(error.message);}
  return evidence;
 };
}
module.exports={installTrace,observeItem};
