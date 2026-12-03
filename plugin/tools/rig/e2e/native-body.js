/* Passive Chromium response bytes. Never calls Playwright Response.body(),
 * Network.loadNetworkResource, route.fulfill, or another HTTP client. */
'use strict';
const crypto=require('node:crypto');
const {createTrace}=require('./performance-timeline-trace');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const maxAsyncParentReplies=256;
function createAsyncParentReader(session){
 const replies=new Map();
 function read(stackTraceId,row){
  const scope=[row.frameId,row.loaderId,stackTraceId.debuggerId,stackTraceId.id];
  const key=scope.every(value=>typeof value==='string'&&value)?JSON.stringify(scope):null;
  const saved=key&&replies.get(key);
  if(saved){
   replies.delete(key);
   replies.set(key,saved);
   return saved;
  }
  const reply=session.send('Debugger.getStackTrace',{stackTraceId}).then(response=>{
   if(!Array.isArray(response?.stackTrace?.callFrames))throw Error('Native async parent response has no stackTrace frames');
   return structuredClone({method:'Debugger.getStackTrace',stackTraceId,response,stackTrace:response.stackTrace,observedAt:Date.now()});
  });
  if(key){
   // A native parent can outlive Chromium's retained lookup for that exact document and debugger ID.
   replies.set(key,reply);
   if(replies.size>maxAsyncParentReplies)replies.delete(replies.keys().next().value);
   void reply.catch(()=>{if(replies.get(key)===reply)replies.delete(key);});
  }
  return reply;
 }
 return{read,clear(){replies.clear();}};
}
function pinnedRequestId(request){
 const values=request?Object.getOwnPropertySymbols(request).filter(symbol=>symbol.description==='InterceptableRequest').map(symbol=>request[symbol]?._requestId).filter(value=>typeof value==='string'&&value):[];
 if(values.length!==1)throw Error('Pinned native Chromium request identity is unavailable or ambiguous');
 return values[0];
}
function requestIdOf(response){return pinnedRequestId(response._connection?.toImpl?.(response)?.request?.());}
function requestIdOfRequest(request){return pinnedRequestId(request._connection?.toImpl?.(request));}
function initiatorStack(initiator){const frames=[];let stack=initiator?.stack;for(let depth=0;stack&&depth<64;depth++,stack=stack.parent)for(const frame of stack.callFrames||[])frames.push(`${frame.functionName||'(anonymous)'} at ${frame.url}:${frame.lineNumber+1}:${frame.columnNumber+1}`);return frames.join('\n');}
function attributeFaults(events,requests,protocol){
 const errors=[];
 for(const event of events){
  const actual=requests.filter(row=>event.requestGuid&&row.requestGuid===event.requestGuid),native=protocol.filter(row=>event.nativeRequestId&&row.requestId===event.nativeRequestId);
  const valid=actual.length===1&&native.length===1&&actual[0].nativeRequestId===event.nativeRequestId&&actual[0].url===event.url&&actual[0].method===event.method&&native[0].url===event.url&&native[0].method===event.method;
  if(!valid){errors.push({faultId:event.id,requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId,actualMatches:actual.length,nativeMatches:native.length,message:'Exact original Page GUID/native CDP request identity is missing or ambiguous'});continue;}
  event.nativeInitiator={source:'direct native CDP Network.requestWillBeSent.initiator',requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId,url:event.url,method:event.method,loaderId:native[0].loaderId,...(native[0].frameId===undefined?{}:{frameId:native[0].frameId}),initiator:structuredClone(native[0].initiator||{}),resolvedInitiator:structuredClone(native[0].resolvedInitiator||native[0].initiator||{}),asyncStack:structuredClone(native[0].asyncStack||{})};
  event.initiatorStack=initiatorStack(native[0].resolvedInitiator||native[0].initiator);
 }
 return errors;
}
function timelineTerminal(events,native,id){
 if(!events)return;
 const sends=events.filter(row=>row.name==='ResourceSendRequest');
 const ends=events.filter(row=>row.name==='ResourceFinish');
 if(sends.length!==1||ends.length!==1)return;
 const [send]=sends,[finish]=ends,data=send.args.data;
 if(data.requestId!==id||finish.args.data.requestId!==id||data.url!==native.url||data.requestMethod!==native.method||data.frame!==native.frameId||
    !Number.isSafeInteger(send.ts)||send.ts!==Math.round(native.timestamp*1e6)||
    !Number.isSafeInteger(finish.ts)||finish.ts<send.ts||!Number.isSafeInteger(send.pid)||
    !Number.isSafeInteger(send.tid)||finish.pid!==send.pid||finish.tid!==send.tid||
    typeof finish.args.data.didFail!=='boolean')return;
 return {method:'Tracing.ResourceFinish',timestamp:finish.ts/1e6,didFail:finish.args.data.didFail,
  requestTimestamp:send.ts/1e6,rendererPid:send.pid,rendererTid:send.tid,nativeRequestId:id};
}
function retirementRead(request,type){
 if(request.method==='GET')return ['Fetch','XHR','Font','Script','Stylesheet','Image'].includes(type);
 if(request.method!=='POST'||type!=='Fetch')return false;
 const url=new URL(request.url);
 return !url.search&&!url.hash&&!url.username&&!url.password&&
  ['/Velvetfin/HomeReads','/jellyfin/Velvetfin/HomeReads'].includes(url.pathname);
}
function documentRetirements(source,session,page,origin){
 const requests=new Map(),retired=new Map(),attempted=new Set(),timeline=new Map();let main,trace;
 const listeners=[];
 const listen=(method,handler)=>{source.on(method,handler);listeners.push([method,handler]);};
 const owned=url=>{try{return new URL(url).origin===origin;}catch{return false;}};
 listen('Network.requestWillBeSent',({requestId,request,frameId,loaderId,redirectResponse,timestamp,type})=>{
  if(requests.has(requestId))requests.set(requestId,null); // The same CDP ID can span a redirect.
  else if(requestId&&!redirectResponse&&frameId&&loaderId&&owned(request.url)&&retirementRead(request,type))
   requests.set(requestId,{frameId,loaderId,url:request.url,method:request.method,type,timestamp});
 });
 function terminal(method,{requestId,timestamp,canceled}){
  const request=requests.get(requestId);
  if(!request||!Number.isFinite(request.timestamp)||!Number.isFinite(timestamp)||timestamp<request.timestamp)return;
  request.terminal=Object.hasOwn(request,'terminal')?null:{method,timestamp,...(typeof canceled==='boolean'?{canceled}:{})};
 }
 listen('Network.loadingFinished',event=>terminal('Network.loadingFinished',event));
 listen('Network.loadingFailed',event=>terminal('Network.loadingFailed',event));
 listen('Page.frameNavigated',({frame,type})=>{
  if(frame.parentId)return;
  const previous=main;main=frame;
  if(type==='Navigation'&&frame.id&&previous?.id===frame.id&&frame.loaderId&&previous.loaderId&&frame.loaderId!==previous.loaderId&&
     !frame.unreachableUrl&&!previous.unreachableUrl&&owned(previous.url)&&owned(frame.url))retired.set(previous.loaderId,frame.loaderId);
 });
 function displaced(forTrace=false){
  const proof=new Map();
  for(const request of page.pendingByRequest.keys()){
   const row=page.requestRecords.get(request),native=requests.get(row?.nativeRequestId),replacement=retired.get(native?.loaderId);
   if(!native||!replacement||main?.id!==native.frameId||main.loaderId===native.loaderId||row.url!==native.url||row.method!==native.method)continue;
   const exactTerminal=Object.hasOwn(native,'terminal')?native.terminal:native.traceTerminal;
   // Keep a retired read-only POST pending until Chromium proves its terminal.
   const post=native.method==='POST';
   if(post&&!exactTerminal&&!forTrace)continue;
   proof.set(request,{requestGuid:row.requestGuid,nativeRequestId:row.nativeRequestId,frameId:native.frameId,loaderId:native.loaderId,type:native.type,replacementLoaderId:replacement,
    ...(post?{method:native.method}:{}),...(exactTerminal?{terminal:exactTerminal}:{})});
  }
  return proof;
 }
 async function startTrace(){
  trace=createTrace(session,{categories:['devtools.timeline']});
  try{await trace.start();}
  catch(error){try{await trace.cleanup();}finally{trace=null;}throw error;}
 }
 function pendingTraceId(request){
  const row=page.requestRecords.get(request),id=row?.nativeRequestId,native=requests.get(id);
  if(native&&row.requestGuid&&row.method===native.method&&row.url===native.url&&main?.id===native.frameId&&
     !Object.hasOwn(native,'terminal')&&!native.traceTerminal&&!attempted.has(id))return id;
 }
 function retainTimeline(traceEvents){
  // A flush for an older loader can contain the original send of a request still on the current loader.
  const pending=new Map();
  for(const request of page.pendingByRequest.keys()){
   const id=pendingTraceId(request);
   if(id)pending.set(id,pending.has(id)?null:request);
  }
  const owners=new Set(pending.values());
  for(const request of timeline.keys())if(!owners.has(request))timeline.delete(request);
  for(const event of traceEvents){
   if(event.cat!=='devtools.timeline'||event.ph!=='I'||!['ResourceSendRequest','ResourceFinish'].includes(event.name))continue;
   const request=pending.get(event.args?.data?.requestId);
   if(!request)continue;
   const prior=timeline.get(request);
   if(prior===null)continue; // An ambiguous request cannot regain uniqueness in a later window.
   timeline.set(request,prior?.some(row=>row.name===event.name)?null:[...(prior||[]),event]);
  }
 }
 async function readTerminals(){
  for(const request of timeline.keys())if(!page.pendingByRequest.has(request)||!pendingTraceId(request))timeline.delete(request);
  if(!trace){await startTrace();return;}
  const candidates=[...displaced(true)].filter(([,proof])=>!proof.terminal&&!attempted.has(proof.nativeRequestId)&&
   !Object.hasOwn(requests.get(proof.nativeRequestId),'terminal'));
  if(!candidates.length)return;
  const previous=trace;trace=null;
  try{
   let capture;
   try{capture=await previous.finish();}finally{await previous.cleanup();}
   await startTrace();
   retainTimeline(JSON.parse(capture.data.toString('utf8')).traceEvents);
  }catch(error){
   timeline.clear(); // Loss or a failed cut breaks continuity with the earlier windows.
   throw error;
  }
  const current=displaced(true);
  for(const [request,proof] of candidates){
   const id=proof.nativeRequestId,latest=current.get(request),native=requests.get(id);
   const events=timeline.get(request);
   const unchanged=latest&&latest.nativeRequestId===id&&latest.loaderId===proof.loaderId&&
    latest.replacementLoaderId===proof.replacementLoaderId&&latest.frameId===proof.frameId&&
    latest.requestGuid===proof.requestGuid&&!Object.hasOwn(native,'terminal');
   // An early cut can contain the original send while the real native finish is still pending.
   if(unchanged&&events!==null&&!events?.some(row=>row.name==='ResourceFinish'))continue;
   timeline.delete(request);
   attempted.add(id);
   if(!unchanged)continue;
   native.traceTerminal=timelineTerminal(events,native,id);
  }
 }
 return {
  async start(){await session.send('Page.enable');const {frameTree}=await source.send('Page.getFrameTree');main??=frameTree.frame;},
  mainFrame:()=>main,displaced,readTerminals,async close(){
   for(const [method,handler] of listeners)source.off(method,handler);
   listeners.length=0;timeline.clear();await trace?.cleanup();
  }
 };
}

function documentScripts(session,origin,mainFrame){
 const contexts=new Map();
 const owned=value=>{
  try{const url=new URL(value);return url.origin===origin&&!url.username&&!url.password;}
  catch{return false;}
 };
 const defaultWorld=(aux,frame)=>aux?.isDefault===true&&aux.type==='default'&&aux.frameId===frame?.id;
 const currentFrame=()=>{
  const frame=mainFrame();
  return frame?.id&&frame.loaderId&&!frame.parentId&&!frame.unreachableUrl&&owned(frame.url)?frame:null;
 };
 const inFrame=(context,frame)=>context.frameId===frame.id&&context.loaderId===frame.loaderId;
 session.on('Runtime.executionContextCreated',({context})=>{
  const frame=currentFrame();
  if(!frame||!defaultWorld(context?.auxData,frame)||context.origin!==origin||
     !Number.isSafeInteger(context.id)||context.id<1||typeof context.uniqueId!=='string'||!context.uniqueId)return;
  for(const [id,previous] of contexts)if(!inFrame(previous,frame))contexts.delete(id);
  if(!contexts.has(context.uniqueId))contexts.set(context.uniqueId,{
   id:context.id,uniqueId:context.uniqueId,frameId:frame.id,loaderId:frame.loaderId,scripts:new Map()
  });
 });
 session.on('Runtime.executionContextDestroyed',event=>{
  contexts.delete(event.executionContextUniqueId);
 });
 session.on('Runtime.executionContextsCleared',()=>contexts.clear());
 session.on('Page.frameDetached',({frameId})=>{
  if(frameId===mainFrame()?.id)contexts.clear();
 });
 session.on('Debugger.scriptParsed',event=>{
  const frame=currentFrame();
  if(!frame||!owned(event.url)||event.hasSourceURL||event.isLiveEdit||event.startLine!==0||event.startColumn!==0||
     typeof event.scriptId!=='string'||!event.scriptId||typeof event.hash!=='string'||!/^[0-9a-f]{64}$/.test(event.hash)||
     event.executionContextAuxData&&!defaultWorld(event.executionContextAuxData,frame))return;
  const source=new URL(event.url),webRoot=new URL('.',frame.url).pathname;
  if(!webRoot.endsWith('/web/')||!source.pathname.startsWith(webRoot)||
     !/^[^/]+\.js$/.test(source.pathname.slice(webRoot.length))||source.hash||source.href!==event.url)return;
  const matches=[...contexts.values()].filter(context=>context.id===event.executionContextId&&inFrame(context,frame));
  if(matches.length!==1)return;
  const {scripts}=matches[0],previous=scripts.get(event.url);
  if(previous===undefined)scripts.set(event.url,{id:event.scriptId,hash:event.hash});
  else if(previous?.id!==event.scriptId||previous.hash!==event.hash)scripts.set(event.url,null);
 });
 return document=>{
  const frame=currentFrame();
  if(!frame||!Array.isArray(document)||document.length!==4||
     document[0]!==frame.id||document[1]!==frame.loaderId||!owned(document[2])||!Number.isFinite(document[3]))return;
  const matches=[...contexts.values()].filter(context=>inFrame(context,frame));
  if(matches.length===1)return matches[0];
 };
}

function pinnedWebScript(context,pin,document){
 if(!context||!pin||typeof pin.file!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._-]*\.js$/.test(pin.file))return;
 const path=new URL(pin.file,document[2]).pathname;
 const matches=[...context.scripts].filter(([url])=>new URL(url).pathname===path);
 if(matches.length===1&&matches[0][1]?.hash===pin.sha256)return matches[0][1];
}

function pinnedListenerScript(context,pin,document){
 if(!pin||typeof pin.file!=='string'||!/^\d+\.[0-9a-f]+\.chunk\.js$/.test(pin.file)||
    !Number.isSafeInteger(pin.line)||pin.line<0||!Number.isSafeInteger(pin.column)||pin.column<0)return;
 return pinnedWebScript(context,pin,document);
}

const atListenerSource=(row,script,pin)=>row.scriptId===script.id&&row.lineNumber===pin.line&&row.columnNumber===pin.column;
const validListener=row=>row.useCapture===false&&row.passive===false&&row.once===false&&
 Number.isSafeInteger(row.backendNodeId)&&row.backendNodeId>0;

function artworkEvidence(listeners,script,pin){
 const callbacks=listeners.filter(row=>row.type===pin.type&&atListenerSource(row,script,pin));
 if(!callbacks.every(validListener))return;
 const pending=callbacks.map(row=>row.backendNodeId).sort((first,second)=>first-second);
 if(new Set(pending).size!==pending.length)return;
 return {file:pin.file,sourceSha256:script.hash,line:pin.line,column:pin.column,type:pin.type,pending};
}

async function notificationEvidence(session,objectId,listeners,script,pin){
 const types=pin.types;
 if(!Array.isArray(types)||types.length!==2||types[0]!=='click'||types[1]!=='keydown')return;
 const callbacks=listeners.filter(row=>atListenerSource(row,script,pin));
 const proof={file:pin.file,sourceSha256:script.hash,line:pin.line,column:pin.column,types};
 if(!callbacks.length)return {...proof,pending:[]};
 if(callbacks.length!==2||!callbacks.every(validListener)||!types.every(type=>callbacks.some(row=>row.type===type)))return;
 const backend=callbacks[0].backendNodeId;
 if(callbacks[1].backendNodeId!==backend)return;
 try{
  const {node}=await session.send('DOM.describeNode',{objectId,depth:0});
  if(node?.nodeType!==9||node.backendNodeId!==backend)return;
 }catch{return undefined;}
 return {...proof,documentBackendNodeId:backend,pending:types.map(type=>({type,backendNodeId:backend}))};
}

async function hiddenHomeArtwork(session,pending,objectGroup){
 const observations=await Promise.all(pending.map(async backendNodeId=>{
  try{
   const {object}=await session.send('DOM.resolveNode',{backendNodeId,objectGroup});
   if(!object?.objectId)return;
   const {result}=await session.send('Runtime.callFunctionOn',{objectId:object.objectId,returnByValue:true,
    functionDeclaration:function(){
     if(!this.isConnected||this.tagName!=='A'||!this.classList.contains('cardImageContainer')||!this.classList.contains('lazy'))return null;
     const section=this.closest('#homeTab > .sections.homeSectionsContainer');
     const root=section?.parentElement.querySelector(':scope > .mqh-root');
     if(!root||root.closest('.hide,[hidden]')||!root.getClientRects().length||section.className!=='sections homeSectionsContainer')return null;
     const sectionDisplay=getComputedStyle(section).display;
     const fadeClass=['lazy-image-fadein','lazy-image-fadein-fast'].find(name=>this.classList.contains(name));
     const animations=this.getAnimations().length,painted=this.style.backgroundImage.startsWith('url(');
     if(sectionDisplay!=='none'||!fadeClass||getComputedStyle(this).animationName!=='fadein'||animations||!painted||this.hasAttribute('data-src'))return null;
     return{tag:this.tagName,sectionClass:section.className,sectionDisplay,fadeClass,animations,painted};
    }.toString()});
   if(result?.value)return{backendNodeId,...result.value};
  }catch{return undefined;}
 }));
 return observations.filter(Boolean);
}

async function historyListenerCensus(session,context,document,sources,objectGroup,documentListeners){
 if(!sources?.length)return;
 const read=async(objectId,depth)=>{
  const result=await session.send('DOMDebugger.getEventListeners',{objectId,depth,pierce:false});
  if(!Array.isArray(result.listeners))throw Error('Native listener inventory is missing');
  return result.listeners;
 };
 let attachedWindow=[];
 if(sources.some(source=>source.callsites.some(site=>site.scope==='window'))){
  const response=await session.send('Runtime.evaluate',{expression:'window',uniqueContextId:context.uniqueId,objectGroup,silent:true});
  if(response.exceptionDetails||!response.result?.objectId)return;
  attachedWindow=await read(response.result.objectId,1);
 }
 const detachedNodes=await session.send('DOM.getDetachedDomNodes');
 if(!Array.isArray(detachedNodes.detachedNodes))return;
 const detachedIds=new Set(detachedNodes.detachedNodes.map(row=>row.treeNode?.backendNodeId));
 if([...detachedIds].some(id=>!Number.isSafeInteger(id)||id<1))return;
 const detached=[];
 for(const backendNodeId of detachedIds){
  const {object}=await session.send('DOM.resolveNode',{backendNodeId,objectGroup});
  if(!object?.objectId)return;
  detached.push(...await read(object.objectId,-1));
 }
 const groups={document:documentListeners,window:attachedWindow,detached},observed=[];
 for(const source of sources){
  const script=pinnedWebScript(context,source,document);
  if(!script)continue;
  const scriptUrl=new URL(source.file,document[2]).href;
  for(const {scope,line,column,type} of source.callsites){
   const count=groups[scope].filter(row=>row.scriptId===script.id&&row.lineNumber===line&&row.columnNumber===column&&
    (type===undefined||row.type===type)).length;
   if(count)observed.push({scope,line,column,...(type?{type}:{}),scriptUrl,sourceSha256:script.hash,count});
  }
 }
 return observed;
}

async function listenerEvidence(session,currentContext,document,artworkPin,notificationPin,historySources){
 const context=currentContext(document),artworkScript=pinnedListenerScript(context,artworkPin,document);
 if(!artworkScript||artworkPin.type!=='animationend')return;
 const notificationScript=pinnedListenerScript(context,notificationPin,document);
 const objectGroup='velvetfin-native-listener-inspection';
 try{
  const response=await session.send('Runtime.evaluate',{
   expression:`window===window.top&&location.href===${JSON.stringify(document[2])}&&performance.timeOrigin===${document[3]}?document:null`,
   uniqueContextId:context.uniqueId,objectGroup,silent:true
  });
  const objectId=response?.result?.objectId;
  if(response?.exceptionDetails||!objectId||response.result.subtype!=='node')return;
  // Chromium places event handler handles in the inspected object's group.
  const result=await session.send('DOMDebugger.getEventListeners',{objectId,depth:-1,pierce:false});
  if(!Array.isArray(result?.listeners))return;
  const nativeArtwork=artworkEvidence(result.listeners,artworkScript,artworkPin);
  if(!nativeArtwork)return;
  const route=new URL(document[2]).hash.split('?')[0];
  if(nativeArtwork.pending.length&&route==='#/home'){
   const hiddenHome=await hiddenHomeArtwork(session,nativeArtwork.pending,objectGroup);
   if(hiddenHome.length)nativeArtwork.hiddenHome=hiddenHome;
  }
  const nativeNotifications=notificationScript?await notificationEvidence(session,objectId,result.listeners,notificationScript,notificationPin):undefined;
  const historyField=route==='#/login'?'nativeLoginListeners':route==='#/details'?'nativeDetailsListeners':undefined;
  const history=historyField?await historyListenerCensus(session,context,document,historySources,objectGroup,result.listeners).catch(()=>undefined):undefined;
  if(currentContext(document)!==context||pinnedListenerScript(context,artworkPin,document)!==artworkScript)return;
  return {nativeArtwork,...(nativeNotifications&&pinnedListenerScript(context,notificationPin,document)===notificationScript?{nativeNotifications}:{}),
   ...(history?{[historyField]:history}:{})};
 }finally{
  await session.send('Runtime.releaseObjectGroup',{objectGroup});
 }
}

async function observe(page,{origin,pattern,method,statuses,timeoutMs=10000,asyncStackDepth=0,trackRetiredDocuments=false,trackSeededTimers=false}={}){
 if(page.rigEnvironment?.engine!=='chromium')throw Error('Direct native body evidence requires the pinned Chromium transport');
 if(typeof pattern!=='string'||!pattern)throw Error('Native body observer requires an explicit owned response pattern');if(statuses&&(!Array.isArray(statuses)||statuses.some(value=>!Number.isInteger(value))))throw Error('Native body status scope must be actual integer HTTP statuses');
 if(![0,32].includes(asyncStackDepth))throw Error('Native async stack capture is opt-in and bounded to depth32');
 if(trackSeededTimers&&(!trackRetiredDocuments||!asyncStackDepth))throw Error('Seeded timer source requires native document and Debugger tracking');
 const address=new URL(origin||page.url);if(address.hostname!=='127.0.0.1'||!['http:','https:'].includes(address.protocol)||address.username||address.password)throw Error('Native body observer requires the owned loopback origin');
 // The driver's original request packet can precede delivery to a separate body observer.
 const primary=trackRetiredDocuments?page.raw?._connection?.toImpl?.(page.raw)?.delegate?._mainFrameSession?._client:null;
 if(trackRetiredDocuments&&(!primary||typeof primary.on!=='function'||typeof primary.off!=='function'||typeof primary.send!=='function'))
  throw Error('Pinned Chromium primary driver transport is unavailable for native document ownership');
 const session=await page.context.newCDPSession(page.raw),requests=new Map(),records=[],byId=new Map(),tasks=new Set(),captureErrors=[],asyncCommands=[];let closed=false,debuggerEnabled=false;
 const asyncParentReplies=createAsyncParentReader(session);
 const retirement=trackRetiredDocuments?documentRetirements(primary,session,page,address.origin):null;
 const ownedScripts=trackSeededTimers?documentScripts(session,address.origin,retirement.mainFrame):null;
 async function resolveParents(stack,row,seen=new Set(),depth=0){
  if(!stack)return;if(depth>=64)throw Error('Native async parent tree exceeded its bounded depth');
  if(stack.parent)return resolveParents(stack.parent,row,seen,depth+1);
  if(!stack.parentId)return;const stackTraceId=structuredClone(stack.parentId),key=JSON.stringify(stackTraceId);if(seen.has(key))throw Error('Native async parent ID repeated in its own chain');seen.add(key);
  const reply=await asyncParentReplies.read(stackTraceId,row);
  row.asyncStack.parentReads.push(structuredClone(reply));
  stack.parent=structuredClone(reply.stackTrace);
  await resolveParents(stack.parent,row,seen,depth+1);
 }
 const eligible=(url,verb)=>{try{return new URL(url).origin===address.origin&&new RegExp(pattern).test(url)&&(!method||verb===method);}catch{return false;}};
 session.on('Network.requestWillBeSent',event=>{if(!eligible(event.request.url,event.request.method))return;const row={requestId:event.requestId,loaderId:event.loaderId,...(event.frameId===undefined?{}:{frameId:event.frameId}),url:event.request.url,method:event.request.method,requestTimestamp:event.timestamp,requestWallTime:event.wallTime,initiator:structuredClone(event.initiator||{}),resolvedInitiator:structuredClone(event.initiator||{}),asyncStack:{enabled:asyncStackDepth===32,maxDepth:asyncStackDepth,commands:structuredClone(asyncCommands),parentReads:[]}};requests.set(event.requestId,row);if(asyncStackDepth){const task=resolveParents(row.resolvedInitiator.stack,row).catch(error=>captureErrors.push({requestId:event.requestId,phase:'native-async-parent',message:String(error.message)})).finally(()=>tasks.delete(task));tasks.add(task);}});
 session.on('Network.responseReceived',event=>{
  const request=requests.get(event.requestId);if(!request||!eligible(event.response.url,request.method)||statuses&&!statuses.includes(event.response.status))return;
  const headers=Object.fromEntries(Object.entries(event.response.headers).map(([key,value])=>[key.toLowerCase(),String(value)]));
  const row={...request,url:event.response.url,status:event.response.status,type:event.type,at:Date.now(),headers,faultId:headers['x-velvetfin-test-fault']||null,nativeBody:{requestId:event.requestId,loaderId:event.loaderId,requestLoaderId:request.loaderId,...(request.frameId===undefined?{}:{requestFrameId:request.frameId}),...(event.frameId===undefined?{}:{responseFrameId:event.frameId}),responseTimestamp:event.timestamp,readBy:'direct native CDP Network.getResponseBody; no HTTP refetch',durableMessages:true,noRefetch:true,complete:false}};
  records.push(row);byId.set(event.requestId,row);
 });
 session.on('Network.loadingFinished',event=>{
  const row=byId.get(event.requestId);if(!row||row.nativeBody.startedAt)return;row.nativeBody.startedAt=Date.now();row.nativeBody.loadingFinishedTimestamp=event.timestamp;row.nativeBody.encodedDataLength=event.encodedDataLength;
  const task=session.send('Network.getResponseBody',{requestId:event.requestId}).then(answer=>{const bytes=Buffer.from(answer.body,answer.base64Encoded?'base64':'utf8');row.bytes=bytes.length;row.base64=bytes.toString('base64');row.sha256=sha(bytes);row.nativeBody.complete=true;if(!row.loaderId||row.loaderId!==row.nativeBody.requestLoaderId)row.bodyError='Actual native request/response loader identity is missing or differs';if(!bytes.length&&Number(row.headers['content-length'])>0)row.bodyError='Direct native body is empty despite a positive observed Content-Length';},error=>row.bodyError=String(error.message)).finally(()=>{row.nativeBody.finishedAt=Date.now();tasks.delete(task);});tasks.add(task);
 });
 session.on('Network.loadingFailed',event=>{
  const at=Date.now(),failure={event:'Network.loadingFailed',requestId:event.requestId,timestamp:event.timestamp,type:event.type,errorText:event.errorText,canceled:event.canceled,blockedReason:event.blockedReason};
  const request=requests.get(event.requestId);
  if(request)request.loadingFailure={...failure,at};
  const response=byId.get(event.requestId);
  if(response){response.bodyError='Actual native loading failure: '+event.errorText;response.nativeBody.failedAt=at;response.nativeBody.loadingFailure=failure;}
 });
 async function close(){
  if(closed)return;
  closed=true;await Promise.allSettled([...tasks]);asyncParentReplies.clear();
  try{await retirement?.close();}
  finally{
   try{if(debuggerEnabled){await session.send('Debugger.setAsyncCallStackDepth',{maxDepth:0});await session.send('Debugger.disable');}}
   finally{try{if(ownedScripts)await session.send('Runtime.disable');}finally{await session.detach();}}
  }
 }
 try{
  if(retirement)await retirement.start();
  if(ownedScripts)await session.send('Runtime.enable');
  if(asyncStackDepth){const enabled=await session.send('Debugger.enable');debuggerEnabled=true;asyncCommands.push({method:'Debugger.enable',response:structuredClone(enabled)});const response=await session.send('Debugger.setAsyncCallStackDepth',{maxDepth:asyncStackDepth});asyncCommands.push({method:'Debugger.setAsyncCallStackDepth',params:{maxDepth:asyncStackDepth},response:structuredClone(response)});}
  await session.send('Network.enable',{maxTotalBufferSize:10000000,maxResourceBufferSize:2000000,enableDurableMessages:true});
 }catch(error){
  try{await close();}catch{} // Preserve the original setup failure if the owned session is already gone.
  throw error;
 }
 async function readByRequestId(requestId){const deadline=Date.now()+timeoutMs;while(Date.now()<deadline&&!closed){const row=byId.get(requestId);if(row?.nativeBody.finishedAt||row?.bodyError)return structuredClone(row);await new Promise(resolve=>setTimeout(resolve,10));}throw Error('Actual native request body did not complete: '+requestId);}
 async function readResponse(response){const requestId=requestIdOf(response),row=await readByRequestId(requestId);if(row.url!==response.url()||row.method!==response.request().method()||row.status!==response.status())throw Error('Actual native request ID does not match the original Response URL/method/status');row.nativeBody.playwrightRequestGuid=response.request()._guid;row.nativeBody.playwrightResponseGuid=response._guid;return row;}
 return{records,captureErrors,requestRecord:requestId=>requests.get(requestId),get requestRecords(){return [...requests.values()];},currentMainFrame:retirement?.mainFrame,displacedDocumentRequests:retirement?.displaced,readRetiredDocumentTerminals:retirement?.readTerminals,
  nativeTimerScriptHash:ownedScripts?(document,url)=>closed?undefined:ownedScripts(document)?.scripts.get(url)?.hash:undefined,
  nativeListenerEvidence:ownedScripts?(document,artworkPin,notificationPin,historySources)=>closed?undefined:
   listenerEvidence(session,ownedScripts,document,artworkPin,notificationPin,historySources):undefined,
  readByRequestId,readResponse,async collect(){for(let pass=0;pass<10;pass++){await Promise.allSettled([...tasks]);await new Promise(resolve=>setTimeout(resolve,0));if(!tasks.size)return records;}throw Error('Native direct-body reads did not settle');},close};
}
module.exports={observe,requestIdOf,requestIdOfRequest,initiatorStack,attributeFaults,createAsyncParentReader};
