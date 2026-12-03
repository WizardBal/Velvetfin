/* Initial worker HTTP completion only. Ownership and byte counters never change.
 * Fetch finale reports resource timing after end-of-body; a native buffered entry
 * is an observation of completion. Reversed timing bounds are used only for
 * request association, never for completion time or elapsed duration.
 * https://fetch.spec.whatwg.org/#fetch-finale
 * https://www.w3.org/TR/resource-timing/#sec-creating-resource-timing-entry
 */
'use strict';
const METHOD='performance.getEntriesByType("resource").map(entry=>entry.toJSON())';
const finite=value=>typeof value==='number'&&Number.isFinite(value),nonnegative=value=>finite(value)&&value>=0,equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function address(value){try{const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)return null;url.hash='';return url.href;}catch{return null;}}
function queryValid(query){
 if(query?.schema==='native-resource-buffer-observation/v2'){
  const frame=query.frame,after=query.frameAfter,last=query.anchorFrame,root=frame?.response?.frameTree?.frame,end=after?.response?.frameTree?.frame,tail=last?.response?.frameTree?.frame,r=query.response,a=query.anchor;
  const same=(x,y)=>x&&y&&['id','loaderId','url','urlFragment'].every(name=>x[name]===y[name]);
  return !!(root&&same(root,end)&&same(root,tail)&&[frame,after,last].every(value=>value?.targetId===query.targetId&&value.method==='Page.getFrameTree'&&equal(value.params,{})&&nonnegative(value.startedMono)&&nonnegative(value.completedMono)&&value.startedMono<=value.completedMono)&&typeof query.targetId==='string'&&query.targetId&&typeof root.id==='string'&&root.id&&typeof root.loaderId==='string'&&root.loaderId&&address(root.url)&&address(root.url)===address(r?.documentURL)&&(root.urlFragment===undefined||typeof root.urlFragment==='string'&&(root.urlFragment===''||root.urlFragment.startsWith('#')))&&root.url+(root.urlFragment||'')===r.documentURL&&query.method===METHOD&&Array.isArray(r.resources)&&finite(r.timeOrigin)&&r.timeOrigin>0&&nonnegative(r.sampleStart)&&nonnegative(r.sampleTime)&&r.sampleStart<=r.sampleTime&&a?.timeOrigin===r.timeOrigin&&a.documentURL===r.documentURL&&nonnegative(a.at)&&a.at>=r.sampleTime&&nonnegative(query.nodeBeforeMono)&&nonnegative(query.nodeAfterMono)&&nonnegative(query.anchorBeforeMono)&&nonnegative(query.anchorAfterMono)&&frame.completedMono<=query.nodeBeforeMono&&query.nodeBeforeMono<=query.nodeAfterMono&&query.nodeAfterMono<=after.startedMono&&after.completedMono<=query.anchorBeforeMono&&query.anchorBeforeMono<=query.anchorAfterMono&&query.anchorAfterMono<=last.startedMono);
 }
 const frame=query?.frame,root=frame?.response?.frameTree?.frame,response=query?.response,after=query?.frameAfter,next=after?.response?.frameTree?.frame;
 if(!after||after.targetId!==query?.targetId||after.method!=='Page.getFrameTree'||!equal(after.params,{})||!root||!next||!['id','loaderId','url','urlFragment'].every(name=>root[name]===next[name])||(root.urlFragment!==undefined&&(typeof root.urlFragment!=='string'||root.urlFragment!==''&&!root.urlFragment.startsWith('#')))||root.url+(root.urlFragment||'')!==response?.documentURL||!finite(after.startedAt)||!finite(after.completedAt)||after.startedAt<query.wallAfter||after.completedAt<after.startedAt)return false;
 return query?.schema==='native-resource-buffer-observation/v1'&&query.method===METHOD&&typeof query.targetId==='string'&&query.targetId&&frame?.targetId===query.targetId&&frame.method==='Page.getFrameTree'&&equal(frame.params,{})&&typeof root?.id==='string'&&root.id&&typeof root.loaderId==='string'&&root.loaderId&&address(root.url)&&address(root.url)===address(response?.documentURL)&&Array.isArray(response?.resources)&&finite(response.timeOrigin)&&response.timeOrigin>0&&finite(response.sampleTime)&&response.sampleTime>=0&&['nodeBeforeEpochMs','nodeAfterEpochMs','wallBefore','wallAfter','startedAt','completedAt'].every(name=>finite(query[name]))&&query.nodeBeforeEpochMs<=query.nodeAfterEpochMs&&query.wallBefore<=query.wallAfter&&Math.abs(query.wallBefore-query.nodeBeforeEpochMs)<=2&&Math.abs(query.wallAfter-query.nodeAfterEpochMs)<=2&&query.startedAt===Math.floor(query.nodeBeforeEpochMs)&&query.completedAt===Math.ceil(query.nodeAfterEpochMs)&&response.timeOrigin+response.sampleTime>=query.startedAt&&response.timeOrigin+response.sampleTime<=query.completedAt&&finite(frame.startedAt)&&finite(frame.completedAt)&&frame.startedAt<=frame.completedAt&&frame.completedAt<=query.wallBefore;
}
function bufferCompletions(query,requests){
 if(!queryValid(query)||!Array.isArray(requests))return[];
 const root=query.frame.response.frameTree.frame,response=query.response;
 const queryEnd=query.schema==='native-resource-buffer-observation/v2'?response.timeOrigin+response.sampleTime:query.completedAt;
 const documents=requests.filter(row=>row.targetId===query.targetId&&row.frameId===root.id&&row.type==='document'&&finite(row.timestamp)&&finite(row.wallTime)&&row.wallTime*1000<=queryEnd).sort((a,b)=>a.timestamp-b.timestamp),document=documents.at(-1);
 if(!document||document.loaderId!==root.loaderId||address(document.url)!==address(response.documentURL))return[];
 const results=[];
 for(let index=0;index<response.resources.length;index++){
  const resource=response.resources[index];
  if(resource?.entryType!=='resource'||resource.initiatorType!=='other'||!address(resource.name)||!['startTime','responseEnd'].every(name=>finite(resource[name])&&resource[name]>=0)||!['encodedBodySize','decodedBodySize','transferSize'].every(name=>Number.isSafeInteger(resource[name])&&resource[name]>0))continue;
  if(query.schema==='native-resource-buffer-observation/v2'&&(resource.startTime>response.sampleTime||resource.responseEnd>response.sampleTime))continue;
  if(response.resources.filter(value=>value?.name===resource.name&&value.initiatorType==='other').length!==1)continue;
  const uncertaintyBoundsEpochMs={lower:response.timeOrigin+Math.min(resource.startTime,resource.responseEnd)-10,upper:response.timeOrigin+Math.max(resource.startTime,resource.responseEnd)+10};
  const candidates=requests.filter(row=>row.targetId===query.targetId&&row.frameId===root.id&&row.url===resource.name&&finite(row.wallTime)&&row.wallTime*1000>=uncertaintyBoundsEpochMs.lower&&row.wallTime*1000<=uncertaintyBoundsEpochMs.upper);
  if(candidates.length!==1)continue;const row=candidates[0];
  // Native loaderless workers use the exact worker script URL as documentURL.
  // This alternate model is scoped by the unchanged page/frame loader barrier,
  // unique native buffer entry and request clock; arbitrary documents stay out.
  const workerSelfDocument=row.documentURL===row.url&&new URL(row.url).origin===new URL(response.documentURL).origin;
  const queryStart=query.schema==='native-resource-buffer-observation/v2'?response.timeOrigin+response.sampleStart:query.startedAt;
  if(row.armed!==false||row.endTimestamp!==null||row.type!=='script'||row.method!=='GET'||row.loaderId!==''||row.hop!==0||row.redirect||!workerSelfDocument||!finite(row.timestamp)||row.timestamp<document.timestamp||row.wallTime<document.wallTime||row.wallTime*1000>queryStart)continue;
  results.push({key:[row.targetId,row.requestId,row.hop],resourceIndex:index,completionUpperBound:query.schema==='native-resource-buffer-observation/v2'?response.sampleTime:query.completedAt,association:{clockToleranceMs:10,documentTimeOrigin:response.timeOrigin,requestEpochMs:row.wallTime*1000,resourceStartTime:resource.startTime,resourceResponseEnd:resource.responseEnd,nativeIntervalReversed:resource.responseEnd<resource.startTime,uncertaintyBoundsEpochMs}});
 }
 return results;
}
const requestKey=row=>JSON.stringify([row.targetId,row.requestId,row.hop]);
function completionBounds(warmup,requests){
 if(warmup?.schema==='native-pre-reload-warmup/v3')return completionBoundsV3(warmup,requests);
 const invalid={valid:false,bounds:[]};
 if(warmup?.schema!=='native-pre-reload-warmup/v2'||!Array.isArray(warmup.observations)||!Array.isArray(warmup.requests)||!Array.isArray(warmup.completionProofs)||!finite(warmup.quietStartedAt)||!finite(warmup.finishedAt)||warmup.quietStartedAt>warmup.finishedAt)return invalid;
 const actual=new Map(requests.map(row=>[requestKey(row),row])),core=['targetId','requestId','hop','url','method','type','loaderId','frameId','documentURL','timestamp','wallTime','armed','requestSequence','requestObservedAt','redirect'];
 if(new Set(warmup.requests.map(requestKey)).size!==warmup.requests.length||warmup.requests.some(row=>!actual.has(requestKey(row))||core.some(name=>!equal(row[name],actual.get(requestKey(row))[name]))))return invalid;
 const found=new Map();let quiet=null,document=null,count=null,previousAt=-Infinity,previousSequence=-1;
 for(let index=0;index<warmup.observations.length;index++){
  const observation=warmup.observations[index],query=observation.resourceQuery,sequence=observation.network?.sequence;
  if(!Number.isSafeInteger(sequence)||sequence<previousSequence||!finite(observation.at)||observation.at<previousAt||observation.at>warmup.finishedAt)return invalid;
  previousAt=observation.at;previousSequence=sequence;
  const seen=warmup.requests.filter(row=>row.requestSequence<=sequence).map(row=>row.endSequence!==null&&row.endSequence>sequence?{...row,endTimestamp:null,endSequence:null,endObservedAt:null,terminal:null}:row),completions=bufferCompletions(query,seen);
  if(sequence!==Math.max(0,...seen.flatMap(row=>[row.requestSequence,row.endSequence||0])))return invalid;
  if(!equal(completions,observation.completions))return invalid;
  for(const value of completions){const key=JSON.stringify(value.key);if(!found.has(key))found.set(key,{...value,observationIndex:index});}
  const valid=queryValid(query),native=observation.native||{},frame=query?.frame?.response?.frameTree?.frame||{};
  if(valid&&(!equal([query.response.documentURL,query.response.timeOrigin,query.response.sampleTime],[native.documentURL,native.timeOrigin,native.sampleTime])||query.frameAfter.completedAt>observation.at))return invalid;
  const effective=seen.filter(row=>row.endTimestamp===null&&!found.has(requestKey(row))),network=observation.network;
  if(network.requestCount!==seen.length||!Array.isArray(network.effectivePending)||!equal(network.effectivePending.map(requestKey).sort(),effective.map(requestKey).sort()))return invalid;
  const currentDocument=JSON.stringify([native.timeOrigin,frame.id,frame.loaderId,typeof native.documentURL==='string'?native.documentURL.split('#')[0]:null]);
  const ready=valid&&finite(native.heroVisibleMs)&&finite(native.rowVisibleMs)&&native.hero?.visible===true&&native.row?.visible===true;
  if(quiet===null||!ready||effective.length||document!==currentDocument||count!==seen.length)quiet=ready&&!effective.length?Math.max(observation.at,query.completedAt):null;
  document=currentDocument;count=seen.length;
 }
 const bounds=[...found.values()];
 if(!equal(bounds,warmup.completionProofs)||bounds.some(value=>value.completionUpperBound>warmup.quietStartedAt)||quiet!==warmup.quietStartedAt||previousAt!==warmup.finishedAt||warmup.finishedAt-quiet<500)return invalid;
 return{valid:true,bounds};
}
function completionBoundsV3(warmup,requests){
 const invalid={valid:false,bounds:[]},observations=warmup.observations;
 if(!Array.isArray(observations)||!observations.length||!Array.isArray(warmup.requests)||!Array.isArray(warmup.completionProofs)||!nonnegative(warmup.startedMono)||!nonnegative(warmup.finishedMono)||warmup.finishedMono-warmup.startedMono>30000||!nonnegative(warmup.quietStartedAt))return invalid;
 const actual=new Map(requests.map(row=>[requestKey(row),row])),core=['targetId','requestId','hop','url','method','type','loaderId','frameId','documentURL','timestamp','wallTime','armed','requestSequence','requestObservedAt','requestObservedMono','redirect'];
 const cutoff=observations.at(-1)?.network?.sequence;
 if(new Set(warmup.requests.map(requestKey)).size!==warmup.requests.length||warmup.requests.some(row=>{const later=actual.get(requestKey(row));if(!later||core.some(name=>!equal(row[name],later[name])))return true;const future=row.endSequence===null&&Number.isSafeInteger(later.endSequence)&&later.endSequence>cutoff&&finite(warmup.armedMono)&&finite(later.endObservedMono)&&later.endObservedMono>=warmup.armedMono&&finite(later.endTimestamp)&&later.endTimestamp>=row.timestamp&&['finished','failed','redirect'].includes(later.terminal);const pending=row.terminal===null&&later.terminal==='pending-at-snapshot'&&['endTimestamp','endSequence','endObservedMono','endObservedAt'].every(name=>row[name]===null&&later[name]===null);return !future&&!pending&&['endTimestamp','endSequence','endObservedMono','terminal'].some(name=>!equal(row[name],later[name]));}))return invalid;
 const sequences=new Set();for(const row of warmup.requests){if(!Number.isSafeInteger(row.requestSequence)||row.requestSequence<=0||sequences.has(row.requestSequence)||!nonnegative(row.requestObservedMono)||row.requestObservedMono>warmup.finishedMono||row.armed!==false)return invalid;sequences.add(row.requestSequence);if(row.endSequence!==null){if(!Number.isSafeInteger(row.endSequence)||row.endSequence<=row.requestSequence||sequences.has(row.endSequence)||!nonnegative(row.endObservedMono)||row.endObservedMono<row.requestObservedMono||row.endObservedMono>warmup.finishedMono)return invalid;sequences.add(row.endSequence);}else if(row.endTimestamp!==null||row.endObservedMono!==null)return invalid;}
 let quiet=null,doc=null,count=null,previousMono=warmup.startedMono,previousSeq=-1,lastAnchor=null;const found=new Map();
 for(let i=0;i<observations.length;i++){
  const o=observations[i],q=o.resourceQuery,n=o.network,native=o.native||{},seq=n?.sequence;
  if(!Number.isSafeInteger(seq)||seq<previousSeq||!nonnegative(o.atMono)||o.atMono<previousMono||o.atMono>warmup.finishedMono)return invalid;previousMono=o.atMono;previousSeq=seq;
  const seen=warmup.requests.filter(row=>row.requestSequence<=seq).map(row=>row.endSequence!==null&&row.endSequence>seq?{...row,endTimestamp:null,endSequence:null,endObservedAt:null,endObservedMono:null,terminal:null}:row);
  if(seq!==Math.max(0,...seen.flatMap(row=>[row.requestSequence,row.endSequence||0])))return invalid;
  const valid=q?.schema==='native-resource-buffer-observation/v2'&&queryValid(q),values=valid?bufferCompletions(q,seen):[];if(!equal(values,o.completions))return invalid;
  for(const value of values){const k=JSON.stringify(value.key);if(!found.has(k))found.set(k,{...value,observationIndex:i});}
  const effective=seen.filter(row=>row.endTimestamp===null&&!found.has(requestKey(row)));
  const pending=seen.filter(row=>row.endTimestamp===null);
  if(n.requestCount!==seen.length||!Array.isArray(n.pending)||!equal(n.pending.map(requestKey).sort(),pending.map(requestKey).sort())||!Array.isArray(n.effectivePending)||!equal(n.effectivePending.map(requestKey).sort(),effective.map(requestKey).sort())||seen.some(row=>row.requestObservedMono>n.observedMono||row.endObservedMono!==null&&row.endObservedMono>n.observedMono))return invalid;
  if(valid&&(!equal([q.response.documentURL,q.response.timeOrigin,q.response.sampleTime],[native.documentURL,native.timeOrigin,native.sampleTime])||!nonnegative(n.observedMono)||!nonnegative(n.afterMono)||q.frameAfter.completedMono>n.observedMono||n.observedMono>q.anchorBeforeMono||q.anchorFrame.completedMono>n.afterMono||n.afterMono>o.atMono))return invalid;
  const frame=q?.frame?.response?.frameTree?.frame||{},current=JSON.stringify([native.timeOrigin,frame.id,frame.loaderId,typeof native.documentURL==='string'?native.documentURL.split('#')[0]:null]);
  const ready=valid&&n.afterSequence===seq&&nonnegative(native.heroVisibleMs)&&native.heroVisibleMs<=native.sampleTime&&nonnegative(native.rowVisibleMs)&&native.rowVisibleMs<=native.sampleTime&&native.hero?.visible===true&&native.row?.visible===true;
  if(quiet===null||!ready||effective.length||doc!==current||count!==seen.length)quiet=ready&&!effective.length?q.anchor.at:null;
  if(valid&&lastAnchor!==null&&doc===current&&q.anchor.at<lastAnchor)return invalid;
  doc=current;count=seen.length;lastAnchor=valid?q.anchor.at:null;
 }
 const bounds=[...found.values()],origin=observations.at(-1).resourceQuery?.response?.timeOrigin;if(!equal(bounds,warmup.completionProofs)||bounds.some(value=>value.association.documentTimeOrigin!==origin||value.completionUpperBound>warmup.quietStartedAt)||quiet!==warmup.quietStartedAt||previousMono!==warmup.finishedMono||lastAnchor===null||lastAnchor-quiet<500)return invalid;
 return{valid:true,bounds};
}
module.exports={METHOD,queryValid,bufferCompletions,completionBounds};
