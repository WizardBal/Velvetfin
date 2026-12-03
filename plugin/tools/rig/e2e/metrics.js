/* Test-only browser instrumentation installed before jellyfin-web. */
'use strict';
const creatorFile=require('node:fs').realpathSync(__filename);
const creatorLoadedSha256=require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(creatorFile)).digest('hex');
const sessions=new WeakMap();
async function nativeSession(page){
 if(page.rigEnvironment?.engine!=='chromium')return{supported:false,unavailable:['Chromium CDP is unavailable in '+(page.rigEnvironment?.engine||'this engine')]};
 if(!sessions.has(page)){const pending=page.context.newCDPSession(page.raw).then(session=>{page.raw.once('close',()=>{sessions.delete(page);session.detach().catch(()=>{});});return{supported:true,session};},error=>({supported:false,unavailable:[String(error)]}));sessions.set(page,pending);}
 return sessions.get(page);
}
function instrument(options={}){
 const captureJsTraffic=options.captureJsTraffic!==false,captureJsLifecycle=options.captureJsLifecycle!==false;
 const captureJsStacks=captureJsTraffic&&options.captureJsStacks!==false;
 const captureSeededTimeouts=options.captureSeededTimeouts===true;
 const longRunTelemetry=options.longRunTelemetry===true,performanceLedgers=[];
 if(longRunTelemetry&&(!captureJsTraffic||!captureJsLifecycle))throw Error('Long-run telemetry requires JS traffic and lifecycle bookkeeping');
 if(captureSeededTimeouts&&!captureJsLifecycle)throw Error('Seeded timeout attribution requires lifecycle bookkeeping');
 window.__vfTraffic=captureJsTraffic?[]:null;
 if(captureJsTraffic){
 const nativeFetch=window.fetch;
 window.fetch=function(input,options){const entry={url:typeof input==='string'?new URL(input,location.href).href:input.url,at:Date.now(),stack:captureJsStacks?String(new Error().stack):null};window.__vfTraffic.push(entry);return nativeFetch.apply(this,arguments).then(response=>{entry.status=response.status;if(longRunTelemetry)entry.completed=true;return response;},error=>{entry.error=String(error);if(longRunTelemetry)entry.completed=true;throw error;});};
 const open0=XMLHttpRequest.prototype.open,send0=XMLHttpRequest.prototype.send;
 XMLHttpRequest.prototype.open=function(method,url,...rest){this.__vfTrafficEntry={url:new URL(url,location.href).href,method,at:Date.now(),stack:captureJsStacks?String(new Error().stack):null};window.__vfTraffic.push(this.__vfTrafficEntry);return open0.call(this,method,url,...rest);};
 XMLHttpRequest.prototype.send=function(...args){const entry=this.__vfTrafficEntry;this.addEventListener('loadend',()=>{if(entry){entry.status=this.status;if(longRunTelemetry)entry.completed=true;}},{once:true});return send0.apply(this,args);};
 }
 // Both native logout classifiers bind the fetch call above to its served coordinates.
 const captureWorkerStarts=options.captureWorkerStarts===true;
 if(captureWorkerStarts&&typeof window.Worker==='function'){
  window.Worker=new Proxy(window.Worker,{construct(target,args,newTarget){
   if(typeof args[0]==='string'&&(args[0]==='blurhash.worker.bundle.js'||args[0].endsWith('/blurhash.worker.bundle.js'))){
    try{console.debug('velvetfin-rig-worker-start',new URL(args[0],document.baseURI).href,performance.timeOrigin);}catch{}
   }
   return Reflect.construct(target,args,newTarget);
  }});
 }
 const supported=typeof PerformanceObserver==='function'?(PerformanceObserver.supportedEntryTypes||[]):[];
 const metrics={captureJsInitiatorStacks:captureJsStacks,instrumentation:{schema:'performance-instrumentation/v2',settings:{captureJsStacks,captureJsTraffic,captureJsLifecycle,longRunTelemetry}},longTasks:[],shifts:[],heroVisibleMs:null,heroRafVisibleMs:null,heroVisibilityMethod:null,rowVisibleMs:null,startedAt:performance.now(),capabilities:{jsTraffic:captureJsTraffic,jsLifecycleCounters:captureJsLifecycle,longTasks:supported.includes('longtask'),layoutShift:supported.includes('layout-shift'),elementTiming:supported.includes('element')},elementTiming:{identifier:'velvetfin-hero',marked:false,entries:[],status:supported.includes('element')?'waiting-for-hero':'unsupported',fallback:'RAF loaded image with visible geometry'},unavailable:[]};
 if(captureWorkerStarts)metrics.instrumentation.settings.captureWorkerStarts=true;
 if(!captureJsTraffic)metrics.unavailable.push('JS traffic bookkeeping disabled by explicit instrumentation configuration');
 if(!captureJsLifecycle)metrics.unavailable.push('JS lifecycle counters disabled by explicit instrumentation configuration');
 window.__vfMetrics=metrics;
 for(const [type,target] of [['longtask','longTasks'],['layout-shift','shifts']]){if(!supported.includes(type)){metrics.unavailable.push(type);continue;}try{const consume=entries=>{for(const e of entries)metrics[target].push({start:e.startTime,duration:e.duration,value:e.value||0,hadRecentInput:!!e.hadRecentInput,attribution:Array.from(e.attribution||[]).map(value=>typeof value.toJSON==='function'?value.toJSON():({name:value.name,containerType:value.containerType,containerName:value.containerName,containerId:value.containerId,containerSrc:value.containerSrc})),sources:Array.from(e.sources||[]).map(source=>({node:source.node?{tag:source.node.tagName,id:source.node.id,className:String(source.node.className),parentId:source.node.parentElement?.id,parentClass:String(source.node.parentElement?.className)}:null,previousRect:source.previousRect?.toJSON(),currentRect:source.currentRect?.toJSON()}))});};const observer=new PerformanceObserver(list=>consume(list.getEntries()));observer.observe({type,buffered:true});performanceLedgers.push({observer,consume});}catch(error){metrics.capabilities[type==='longtask'?'longTasks':'layoutShift']=false;metrics.unavailable.push(type+': '+String(error));}}
 // Snapshot and long-lane drains consume the native observer queues before their cutoff.
 window.__vfDrainPerformanceRecords=()=>{for(const {observer,consume} of performanceLedgers)consume(observer.takeRecords());};
 // Only the long lanes stream native resource entries and expose an acknowledged drain.
 if(longRunTelemetry){
  metrics.resourceEvents=[];
  if(supported.includes('resource')){try{const consume=entries=>{for(const entry of entries)metrics.resourceEvents.push(entry.toJSON());};const observer=new PerformanceObserver(list=>consume(list.getEntries()));observer.observe({type:'resource',buffered:true});performanceLedgers.push({observer,consume});}catch(error){metrics.unavailable.push('resource stream: '+String(error));}}else metrics.unavailable.push('resource stream unsupported');
  const generation=String(performance.timeOrigin)+'-'+Date.now()+'-'+Math.random();let sequence=0,pending=null;
  window.__vfTelemetry={
   prepare(){
    if(pending)return pending.chunk;
    window.__vfDrainPerformanceRecords();
    const ledgers={traffic:window.__vfTraffic,longTasks:metrics.longTasks,shifts:metrics.shifts,resources:metrics.resourceEvents},counts=Object.fromEntries(Object.entries(ledgers).map(([key,value])=>[key,value.length]));
    const token=generation+':'+(++sequence),chunk={schema_version:1,generation,sequence,token,timeOrigin:performance.timeOrigin,sampleTime:performance.now(),url:location.href,counts,traffic:ledgers.traffic.slice(),longTasks:ledgers.longTasks.slice(),shifts:ledgers.shifts.slice(),resources:ledgers.resources.slice(),unhandled:Array.from(window.__vfUnhandled||[]),elementTiming:metrics.elementTiming};
    pending={token,counts,completedTraffic:ledgers.traffic.map(entry=>entry.completed===true),chunk};return chunk;
   },
   acknowledge(token){
    if(!pending||pending.token!==token)return{acknowledged:false,reason:'document generation or pending token changed'};
    const counts=pending.counts,unfinished=window.__vfTraffic.slice(0,counts.traffic).filter((entry,index)=>!pending.completedTraffic[index]);
    // In-flight requests are exported now and again on completion. They retain
    // their mutable completion record; newer arrivals are outside every prefix.
    window.__vfTraffic.splice(0,counts.traffic,...unfinished);metrics.longTasks.splice(0,counts.longTasks);metrics.shifts.splice(0,counts.shifts);metrics.resourceEvents.splice(0,counts.resources);pending=null;
    return{acknowledged:true,retainedInFlight:unfinished.length,remaining:{traffic:window.__vfTraffic.length,longTasks:metrics.longTasks.length,shifts:metrics.shifts.length,resources:metrics.resourceEvents.length}};
   }
  };
 }
 const HeroMarkerObserver=window.MutationObserver;
 window.__vfCounts=null;
 if(captureJsLifecycle){
 const counts={timeouts:new Set(),intervals:new Set(),observers:new Set()};window.__vfCounts=counts;
 const timerOrigins=captureSeededTimeouts?new Map():null;
 const imageObserverOrigins=captureSeededTimeouts?new WeakMap():null;
 const scriptFrame=frame=>frame?.match(/^\s*at (?:[^(]+ \()?(https?:\/\/[^\s()]+):([1-9][0-9]*):([1-9][0-9]*)\)?$/);
 let observerId=0;
 if(timerOrigins){
  window.__vfSeededTimeouts=timerOrigins;
  metrics.instrumentation.settings.captureSeededTimeouts=true;
  window.__vfReadSeededObservers=()=>Array.from(counts.observers,ref=>imageObserverOrigins.get(ref.deref())).filter(Boolean);
 }
 const setTimeout0=window.setTimeout,clearTimeout0=window.clearTimeout,setInterval0=window.setInterval,clearInterval0=window.clearInterval;
 window.setTimeout=function(fn,delay,...args){
  let id;
  id=setTimeout0(function(...values){counts.timeouts.delete(id);timerOrigins?.delete(id);if(typeof fn==='function')fn.apply(window,values);else(0,eval)(String(fn));},delay,...args);
  counts.timeouts.add(id);
  // The leak lane also waits for the observed native one-minute cache jobs.
  if(timerOrigins&&(delay===1000||delay===6000||delay===10000||delay===86400000||longRunTelemetry&&(delay===60000||delay===60001))){
   const frameCount=delay===86400000?4:1;
   const frames=String(new Error().stack||'').split('\n',2+frameCount).slice(2).map(scriptFrame);
   const [start,...callers]=frames;
   if(start&&frames.length===frameCount&&callers.every(frame=>frame?.[1]===start[1])){
    timerOrigins.set(id,{id,delayMs:delay,scriptUrl:start[1],line:Number(start[2])-1,column:Number(start[3])-1,
     ...(callers.length?{callers:callers.map(frame=>[Number(frame[2])-1,Number(frame[3])-1])}:{})});
   }
  }
  return id;
 };
 window.clearTimeout=function(id){counts.timeouts.delete(id);counts.intervals.delete(id);timerOrigins?.delete(id);return clearTimeout0(id);};
 window.setInterval=function(...args){const id=setInterval0(...args);counts.intervals.add(id);return id;};
 window.clearInterval=function(id){counts.intervals.delete(id);counts.timeouts.delete(id);timerOrigins?.delete(id);return clearInterval0(id);};
 for(const key of ['ResizeObserver','IntersectionObserver','MutationObserver']){
  const Native=window[key];if(!Native)continue;
  const Wrapped=class extends Native{
   constructor(...args){
    super(...args);
    this.__vfRef=new WeakRef(this);this.__vfTargets=new WeakSet();this.__vfTargetCount=0;
    if(imageObserverOrigins&&key==='IntersectionObserver'){
     const frame=scriptFrame(String(new Error().stack||'').split('\n',3)[2]);
     if(frame)imageObserverOrigins.set(this,{id:++observerId,scriptUrl:frame[1],line:Number(frame[2])-1,column:Number(frame[3])-1});
    }
   }
   observe(target,...args){if(!this.__vfTargets.has(target)){this.__vfTargets.add(target);this.__vfTargetCount++;}counts.observers.add(this.__vfRef);return super.observe(target,...args);}
   disconnect(){this.__vfTargets=new WeakSet();this.__vfTargetCount=0;counts.observers.delete(this.__vfRef);return super.disconnect();}
  };
  if(typeof Native.prototype.unobserve==='function')Wrapped.prototype.unobserve=function(target){if(this.__vfTargets.has(target)){this.__vfTargets.delete(target);this.__vfTargetCount--;}if(!this.__vfTargetCount)counts.observers.delete(this.__vfRef);return Native.prototype.unobserve.call(this,target);};
  window[key]=Wrapped;
 }
 }
 let elementObserver=null,heroMarker=null;
 const markHero=function(){if(metrics.elementTiming.marked)return;const image=document.querySelector('.mqh-slide.is-active .mqh-slide-art img');if(!image)return;image.setAttribute('elementtiming',metrics.elementTiming.identifier);metrics.elementTiming.marked=true;metrics.elementTiming.status=metrics.capabilities.elementTiming?'marked-waiting-for-native-entry':'marked-fallback';if(heroMarker){heroMarker.disconnect();heroMarker=null;}};
 if(metrics.capabilities.elementTiming){try{elementObserver=new PerformanceObserver(list=>{for(const entry of list.getEntries()){if(entry.identifier!==metrics.elementTiming.identifier)continue;const box=entry.intersectionRect;metrics.elementTiming.entries.push({name:entry.name,entryType:entry.entryType,startTime:entry.startTime,duration:entry.duration,renderTime:entry.renderTime,loadTime:entry.loadTime,identifier:entry.identifier,naturalWidth:entry.naturalWidth,naturalHeight:entry.naturalHeight,id:entry.id,url:entry.url,intersectionRect:box?.toJSON?.()||null});if(entry.renderTime>0&&box?.width>0&&box?.height>0){metrics.heroVisibleMs=entry.renderTime;metrics.heroVisibilityMethod='native-element-timing';metrics.elementTiming.status='native-entry';performance.mark('velvetfin-hero-visible',{startTime:entry.renderTime});elementObserver.disconnect();}}});elementObserver.observe({type:'element',buffered:true});}catch(error){metrics.capabilities.elementTiming=false;metrics.elementTiming.status='observer-unavailable';metrics.unavailable.push('element: '+String(error));}}
 // The runner's paint marker must not enter the application's observer counts.
 if(typeof HeroMarkerObserver==='function'){heroMarker=new HeroMarkerObserver(markHero);heroMarker.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});}markHero();
 function visible(image){
  if(!image||!image.complete||!image.naturalWidth)return false;
  const style=getComputedStyle(image);
  // An image that cannot satisfy the paint check does not need a layout read.
  if(style.opacity!=='1'||style.visibility==='hidden')return false;
  const box=image.getBoundingClientRect();
  return box.width>0&&box.height>0&&box.top<innerHeight&&box.bottom>0&&box.left<innerWidth&&box.right>0;
 }
 function paint(){markHero();if(metrics.heroRafVisibleMs===null&&visible(document.querySelector('.mqh-slide.is-active .mqh-slide-art img'))){metrics.heroRafVisibleMs=performance.now();if(metrics.heroVisibleMs===null){metrics.heroVisibleMs=metrics.heroRafVisibleMs;metrics.heroVisibilityMethod='raf-loaded-image-geometry';}}if(metrics.rowVisibleMs===null&&visible(document.querySelector('.mqh-row .mqh-card[data-id] img')))metrics.rowVisibleMs=performance.now();if(metrics.heroVisibleMs===null||metrics.rowVisibleMs===null)requestAnimationFrame(paint);}requestAnimationFrame(paint);
}
async function snapshot(page){
 const result=await page.evaluate(()=>{window.__vfDrainPerformanceRecords?.();for(const ref of window.__vfCounts?.observers||[])if(!ref.deref())window.__vfCounts.observers.delete(ref);return({timeOrigin:performance.timeOrigin,sampleTime:performance.now(),navigation:performance.getEntriesByType('navigation').map(x=>x.toJSON()),resources:performance.getEntriesByType('resource').map(x=>({name:x.name,startTime:x.startTime,responseStart:x.responseStart,responseEnd:x.responseEnd,transferSize:x.transferSize,encodedBodySize:x.encodedBodySize,decodedBodySize:x.decodedBodySize,duration:x.duration,initiatorType:x.initiatorType})),metrics:window.__vfMetrics,...(window.__vfSeededTimeouts?{nativeTimeoutCandidates:[...window.__vfSeededTimeouts.values()],nativeObserverCandidates:window.__vfReadSeededObservers()}:{}),counts:{timeouts:window.__vfCounts?.timeouts.size??null,intervals:window.__vfCounts?.intervals.size??null,observers:window.__vfCounts?.observers.size??null,domElements:document.getElementsByTagName('*').length,domNodes:document.getElementsByTagName('*').length,nativeDomNodes:null,jsEventListeners:null,heap:performance.memory?.usedJSHeapSize||null,heapMethod:performance.memory?'performance.memory.usedJSHeapSize':null}});});
 const scope=await nativeSession(page);result.native={capabilities:{cdp:scope.supported,heap:false,dom:false,listeners:false},heap:null,dom:null,unavailable:scope.unavailable||[]};
 if(scope.supported){const values=await Promise.allSettled([scope.session.send('Runtime.getHeapUsage'),scope.session.send('Memory.getDOMCounters')]);if(values[0].status==='fulfilled'){result.native.heap=values[0].value;result.native.capabilities.heap=true;result.counts.heap=values[0].value.usedSize;result.counts.heapMethod='CDP Runtime.getHeapUsage';}else result.native.unavailable.push('Runtime.getHeapUsage: '+String(values[0].reason));if(values[1].status==='fulfilled'){result.native.dom=values[1].value;result.native.capabilities.dom=true;result.native.capabilities.listeners=true;result.counts.nativeDomNodes=values[1].value.nodes;result.counts.jsEventListeners=values[1].value.jsEventListeners;}else result.native.unavailable.push('Memory.getDOMCounters: '+String(values[1].reason));}
 return result;
}
function createTelemetryDrain(page,{file,identity,sourceFiles=[]}){
 const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
 if(!identity?.zipSha256||!identity?.dllSha256||!identity?.sourceSha256)throw new Error('Long-lane telemetry requires exact ZIP, DLL and production source identities');
 const sources=[__filename,path.join(__dirname,'playwright.js'),...sourceFiles].map(name=>({path:path.resolve(name),sha256:crypto.createHash('sha256').update(fs.readFileSync(name)).digest('hex')}));
 fs.mkdirSync(path.dirname(file),{recursive:true});const initial=fs.openSync(file,'wx');fs.closeSync(initial);let queue=Promise.resolve();
 function append(value){const bytes=Buffer.from(JSON.stringify(value)+'\n'),fd=fs.openSync(file,'a');let offset;try{offset=fs.fstatSync(fd).size;fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}return{file:path.resolve(file),offsetBytes:offset,lengthBytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};}
 page.beforeTelemetryNavigation=async phase=>{if(page.url==='about:blank')return;return drain(phase);};
 function drain(phase){const work=queue.then(async()=>{
  const chunk=await page.evaluate(()=>{if(!window.__vfTelemetry)throw new Error('Long-lane telemetry was not installed');return window.__vfTelemetry.prepare();});
  // A failed durable append never acknowledges or clears browser records.
  const reference=append({schema_version:1,type:'telemetry-chunk',at:new Date().toISOString(),identity,sources,phase,chunk});
  const acknowledgement=await page.evaluate(token=>window.__vfTelemetry?.acknowledge(token)||{acknowledged:false,reason:'document changed before acknowledgement'},chunk.token);
  append({schema_version:1,type:'telemetry-acknowledgement',at:new Date().toISOString(),phase,chunkReference:reference,token:chunk.token,acknowledgement});
  if(!acknowledgement.acknowledged)throw new Error('Raw telemetry retained but browser acknowledgement failed: '+JSON.stringify(acknowledgement));
  return{...reference,token:chunk.token,generation:chunk.generation,counts:chunk.counts,acknowledgement,order:'prepare -> durable append and fsync -> acknowledge test ledgers; caller GC follows'};
 });queue=work.catch(()=>{});return work;}
 return drain;
}
function instrumentationSource(options={}){
 if(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(creatorFile)).digest('hex')!==creatorLoadedSha256)throw Error('Instrumentation creator file changed since module load');
 const captureJsTraffic=options.captureJsTraffic!==false,captureJsLifecycle=options.captureJsLifecycle!==false,longRunTelemetry=options.longRunTelemetry===true;
 if(longRunTelemetry&&(!captureJsTraffic||!captureJsLifecycle))throw Error('Long-run telemetry requires JS traffic and lifecycle bookkeeping');
 const settings={captureJsStacks:captureJsTraffic&&options.captureJsStacks!==false,captureJsTraffic,captureJsLifecycle,longRunTelemetry,
  ...(options.captureSeededTimeouts===true?{captureSeededTimeouts:true}:{}),
  ...(options.captureWorkerStarts===true?{captureWorkerStarts:true}:{})};
 const url='velvetfin-test-instrumentation://metrics/init.js',installSource='('+String(instrument)+')('+JSON.stringify(settings)+');\n//# sourceURL='+url+'\n';
 // The pinned Playwright InitScript constructor wraps content in this exact IIFE.
 // Declare its complete executed bytes before installation; native scriptParsed
 // must independently report the same hash, including the transport wrapper.
 const source='(() => {\n      '+installSource+'\n    })();';
 return{url,source,installSource,sha256:require('node:crypto').createHash('sha256').update(source).digest('hex'),installSha256:require('node:crypto').createHash('sha256').update(installSource).digest('hex'),settings,creator:{schema:'node-loaded-metrics-creator/v1',path:creatorFile,sha256:creatorLoadedSha256},role:'exact Node-built test instrumentation installed before native code',transport:'pinned Playwright InitScript IIFE'};
}
function measurement(result,{profile='small-lan',cpuThrottle=1,requests=[],duplicates=[],network=null}={}){
 const m=result.metrics||{},resources=result.resources||[],tasks=(m.longTasks||[]).filter(x=>x.duration>50),requestTypes=new Map(requests.map(request=>[request.url,request]));
 const nonImages=resources.filter(resource=>{const request=requestTypes.get(resource.name);return request?.type!=='image'&&!/^image\//i.test(request?.contentType||'')&&resource.initiatorType!=='img'&&!/\.(?:png|jpe?g|gif|webp|avif|svg|ico)(?:[?#]|$)/i.test(resource.name);});
 const whole=network&&(network.coldDocument||network.mainDocument),ownership=network?.budgetOwnership;
 return{profile,cpuThrottle,firstHeroMs:m.heroVisibleMs,firstRowMs:m.rowVisibleMs,
  requests:ownership?ownership.totals.charged.requests:whole?whole.requests.length:requests.length,
  duplicateRequests:ownership?ownership.totals.globalDuplicateRequests:whole?whole.duplicates.length:duplicates.length,
  nonImageBytes:ownership?ownership.totals.charged.nonImageBytes:whole?whole.nonImageBytes:nonImages.reduce((n,x)=>n+x.transferSize,0),
  networkBudgetScope:ownership?.policy||'whole-document-diagnostic',networkOwnershipComplete:ownership?.complete===true,
  wholePage:whole?{requests:whole.requests.length,nonImageBytes:whole.nonImageBytes,duplicateRequests:whole.duplicates.length}:null,
  longTaskScope:'whole-current-document',longTasks:m.capabilities?.longTasks===false?null:tasks.length,totalBlockingTimeMs:m.capabilities?.longTasks===false?null:tasks.reduce((n,x)=>n+Math.max(0,x.duration-50),0),maxLongTaskMs:m.capabilities?.longTasks===false?null:tasks.length?Math.max(...tasks.map(x=>x.duration)):0,layoutShift:m.capabilities?.layoutShift===false?null:(m.shifts||[]).filter(x=>!x.hadRecentInput).reduce((n,x)=>n+x.value,0)};
}
function budgets(actual,{reportOnlyThrottled=false}={}){
 const fs=require('node:fs'),path=require('node:path'),root=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..');
 const all=JSON.parse(fs.readFileSync(process.env.VELVETFIN_RIG_BUDGETS||path.join(root,'tools/perf/budgets.json'),'utf8')),limits={...all[actual.profile]};
 if([4,6].includes(actual.cpuThrottle))for(const metric of Object.keys(limits))limits[metric]*=2;
 const failures=[],errors=[],reportOnly=reportOnlyThrottled&&[4,6].includes(actual.cpuThrottle);
 for(const key of Object.keys(limits)){
  if(typeof actual[key]!=='number'||!Number.isFinite(actual[key])||actual[key]<0)errors.push(`${key}: ${actual[key]} unavailable or invalid`);
  else if(actual[key]>limits[key])failures.push(`${key}: ${actual[key]} > ${limits[key]}`);
 }
 if(!Number.isInteger(actual.cpuThrottle)||![1,4,6].includes(actual.cpuThrottle))errors.push('Unknown or unrecorded CPU throttle');
 if(actual.networkBudgetScope!=='velvetfin-plus-unproven'||actual.networkOwnershipComplete!==true)errors.push('Current Velvetfin-plus-unproven network ownership proof is required');
 if([4,6].includes(actual.cpuThrottle)){
  if(typeof actual.maxLongTaskMs!=='number'||!Number.isFinite(actual.maxLongTaskMs)||actual.maxLongTaskMs<0)errors.push('CPU throttled long task measurement unavailable or invalid');
  else if(actual.maxLongTaskMs>=200)failures.push('CPU throttled long task >=200ms');
 }
 return{passed:!errors.length&&(reportOnly||!failures.length),reportOnly,limits,actual,failures:failures.concat(errors),errors};
}
module.exports={instrument,instrumentationSource,snapshot,measurement,budgets,nativeSession,createTelemetryDrain};
