/* Initial native readiness only. This gate must finish before timed navigation. */
'use strict';
const {sleep}=require('./playwright');
const {performance}=require('node:perf_hooks');
const {METHOD,queryValid,bufferCompletions}=require('./performance-completion');
const QUIET_MS=500,TIMEOUT_MS=30000,POLL_MS=50;
async function waitForWarmup(page,capture,{now=()=>performance.now(),pause=sleep,wall=Date.now}={}){
 const proof={schema:'native-pre-reload-warmup/v3',quietMs:QUIET_MS,timeoutMs:TIMEOUT_MS,pollMs:POLL_MS,startedMono:now(),startedAt:wall(),finishedMono:null,finishedAt:null,quietStartedAt:null,observations:[],completionProofs:[]};
 const completed=new Map();
 let document=null,requestCount=null;
 while(true){
  let timer,native,query;
  try{const sample=await Promise.race([(async()=>{
   const frame=await capture.warmupFrame(),wallBefore=wall(),nodeBeforeMono=now();
   const response=await page.evaluate(()=>{
   const sampleStart=performance.now();
   const image=value=>{if(!value)return null;const r=value.getBoundingClientRect(),s=getComputedStyle(value);return{complete:value.complete,naturalWidth:value.naturalWidth,naturalHeight:value.naturalHeight,rect:{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height},viewport:{width:innerWidth,height:innerHeight},style:{opacity:s.opacity,visibility:s.visibility},visible:!!(value.complete&&value.naturalWidth&&r.width>0&&r.height>0&&r.top<innerHeight&&r.bottom>0&&r.left<innerWidth&&r.right>0&&s.opacity==='1'&&s.visibility!=='hidden')};};
   const result={documentURL:location.href,timeOrigin:performance.timeOrigin,resources:performance.getEntriesByType('resource').map(entry=>entry.toJSON()),heroVisibleMs:window.__vfMetrics?.heroVisibleMs??null,rowVisibleMs:window.__vfMetrics?.rowVisibleMs??null,hero:image(document.querySelector('.mqh-slide.is-active .mqh-slide-art img')),row:image(document.querySelector('.mqh-row .mqh-card[data-id] img'))};result.sampleStart=sampleStart;result.sampleTime=performance.now();return result;
   });
   const nodeAfterMono=now(),wallAfter=wall(),frameAfter=await capture.warmupFrame(),network=capture.httpState(),anchorBeforeMono=now();
   const anchor=await page.evaluate(()=>({timeOrigin:performance.timeOrigin,at:performance.now(),documentURL:location.href}));
   const anchorAfterMono=now(),anchorFrame=await capture.warmupFrame(),networkAfter=capture.httpState(),{resources,...native}=response;
   return{native,network,networkAfter,query:{schema:'native-resource-buffer-observation/v2',targetId:frame.targetId,method:METHOD,frame,frameAfter,wallBefore,wallAfter,nodeBeforeMono,nodeAfterMono,anchor,anchorBeforeMono,anchorAfterMono,anchorFrame,response:{documentURL:response.documentURL,timeOrigin:response.timeOrigin,sampleStart:response.sampleStart,sampleTime:response.sampleTime,resources}}};
  })(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Native readiness observation did not finish before the overall warmup deadline')),Math.max(1,TIMEOUT_MS-(now()-proof.startedMono)));})]);native=sample.native;query=sample.query;var network=sample.network,networkAfter=sample.networkAfter;}
  catch(error){proof.finishedMono=now();proof.finishedAt=wall();proof.requests=capture.httpState().requests;error.warmupEvidence=proof;throw error;}
  finally{clearTimeout(timer);}
  const at=now(),ready=queryValid(query)&&network.sequence===networkAfter.sequence&&Number.isFinite(native.heroVisibleMs)&&Number.isFinite(native.rowVisibleMs)&&native.hero?.visible===true&&native.row?.visible===true;
  const completions=bufferCompletions(query,network.requests),observationIndex=proof.observations.length;
  for(const completion of completions){const id=JSON.stringify(completion.key);if(!completed.has(id))completed.set(id,{...completion,observationIndex});}
  const main=query.frame.response?.frameTree?.frame||{},effectivePending=network.pending.filter(row=>!completed.has(JSON.stringify([row.targetId,row.requestId,row.hop]))),documentKey=JSON.stringify([native.timeOrigin,main.id,main.loaderId,typeof native.documentURL==='string'?native.documentURL.split('#')[0]:null]);
  proof.observations.push({atMono:at,native,resourceQuery:query,completions,network:{observedAt:network.observedAt,observedMono:network.observedMono,afterMono:networkAfter.observedMono,afterSequence:networkAfter.sequence,sequence:network.sequence,requestCount:network.requests.length,pending:network.pending,effectivePending}});
  if(proof.quietStartedAt===null||!ready||effectivePending.length||document!==documentKey||requestCount!==network.requests.length)proof.quietStartedAt=ready&&!effectivePending.length?query.anchor.at:null;
  document=documentKey;requestCount=network.requests.length;proof.completionProofs=[...completed.values()];
  if(at-proof.startedMono<=TIMEOUT_MS&&proof.quietStartedAt!==null&&query.anchor.at-proof.quietStartedAt>=QUIET_MS){proof.finishedMono=at;proof.finishedAt=wall();proof.requests=network.requests;return proof;}
  if(at-proof.startedMono>=TIMEOUT_MS){proof.finishedMono=at;proof.finishedAt=wall();proof.requests=network.requests;const error=Error('Initial native hero/row and zero pending HTTP did not stabilize before timed reload');error.warmupEvidence=proof;throw error;}
  await pause(POLL_MS);
 }
}
module.exports={waitForWarmup,QUIET_MS,TIMEOUT_MS,POLL_MS};
