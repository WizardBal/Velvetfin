/* Test-only Chromium network capture. Loader identity separates a cold document from carry-in work. */
'use strict';
const {nativeSession}=require('./metrics');
const {performance}=require('node:perf_hooks');
const {completionBounds}=require('./performance-completion');
const typeName=type=>({XHR:'xhr',Fetch:'fetch',Document:'document',Script:'script',Stylesheet:'stylesheet',Image:'image',Font:'font'}[type]||String(type||'other').toLowerCase());
function stackText(stack){if(!stack)return'';const lines=(stack.callFrames||[]).map(frame=>'    at '+(frame.functionName||'<anonymous>')+' ('+frame.url+':'+(frame.lineNumber+1)+':'+(frame.columnNumber+1)+')');return lines.join('\n')+(stack.parent?'\n'+stackText(stack.parent):'');}
function duplicates(requests){const ordered=requests.slice().sort((a,b)=>a.timestamp-b.timestamp),found=[];for(let i=0;i<ordered.length;i++){const current=ordered[i],prior=ordered.slice(0,i).filter(other=>other.method===current.method&&other.url===current.url&&(other.endTimestamp===null||other.endTimestamp>current.timestamp));if(prior.length)found.push({key:current.method+' '+current.url,timestamp:current.timestamp,requestId:current.requestId,hop:current.hop,previous:prior.map(value=>({requestId:value.requestId,hop:value.hop,loaderId:value.loaderId}))});}return found;}
function bytesAt(record,cutoff){if(record.finishedTimestamp!==null&&record.finishedTimestamp<=cutoff)return record.finishedBytes;return(record.responseTimestamp!==null&&record.responseTimestamp<=cutoff?record.responseHeaderBytes:0)+record.chunks.filter(value=>value.timestamp<=cutoff).reduce((sum,value)=>sum+value.encodedDataLength,0);}
const WORKER_CLOCK_TOLERANCE_MS=10;
function resolveWorkerResources(raw,records,primary){
 const main=records.filter(record=>record.loaderId===primary.loaderId),unknown=records.filter(record=>!record.loaderId),proofs=[],covered=[],ambiguities=[];
 const eligible=(raw.resources||[]).map((resource,index)=>({resource,index})).filter(({resource})=>['other','worker'].includes(resource.initiatorType)&&Number.isFinite(resource.startTime)&&Number.isFinite(resource.responseEnd)&&resource.responseEnd>0&&Number.isFinite(resource.transferSize)&&resource.transferSize>=0);
 const bounds=entry=>({lower:raw.timeOrigin+Math.min(entry.resource.startTime,entry.resource.responseEnd)-WORKER_CLOCK_TOLERANCE_MS,upper:raw.timeOrigin+Math.max(entry.resource.startTime,entry.resource.responseEnd)+WORKER_CLOCK_TOLERANCE_MS});
 const matches=(record,entry)=>record.type==='script'&&record.frameId===primary.frameId&&record.url===entry.resource.name&&record.wallTime*1000>=bounds(entry).lower&&record.wallTime*1000<=bounds(entry).upper;
 for(const entry of eligible){
  const known=main.filter(record=>matches(record,entry)),candidates=unknown.filter(record=>matches(record,entry));
  if(known.length===1&&!candidates.length){covered.push({resourceIndex:entry.index,requestId:known[0].requestId,note:'Already represented by a main-document CDP request; no extra count or bytes'});continue;}
  if(!candidates.length)continue;
  const one=candidates[0],reverse=eligible.filter(other=>matches(one,other));
  if(known.length||candidates.length!==1||reverse.length!==1){ambiguities.push({resourceIndex:entry.index,requestIds:candidates.map(record=>record.requestId),knownMainRequestIds:known.map(record=>record.requestId),matchingResourceIndices:reverse.map(other=>other.index),reason:'Worker ownership is not exactly one native resource entry to one CDP request'});continue;}
  proofs.push({request:one,resourceIndex:entry.index,resource:entry.resource,proof:{method:'Current document PerformanceResourceTiming URL plus bounded actual epoch interval',clockToleranceMs:WORKER_CLOCK_TOLERANCE_MS,documentTimeOrigin:raw.timeOrigin,requestEpochMs:one.wallTime*1000,resourceStartEpochMs:raw.timeOrigin+entry.resource.startTime,resourceEndEpochMs:raw.timeOrigin+entry.resource.responseEnd,nativeIntervalReversed:entry.resource.responseEnd<entry.resource.startTime,uncertaintyBoundsEpochMs:bounds(entry)},transferBytesAtSnapshot:entry.resource.transferSize,byteMethod:'PerformanceResourceTiming.transferSize for the uniquely proven worker request; original CDP loaderId remains empty'});
 }
 return{proofs,covered,ambiguities,clockToleranceMs:WORKER_CLOCK_TOLERANCE_MS};
}
async function beginCapture(page,{completeStacks=false}={}){
 const scope=await nativeSession(page);if(!scope.supported)throw Error('Unambiguous performance loader capture requires Chromium CDP: '+scope.unavailable.join('; '));
 const session=scope.session,target=(await session.send('Target.getTargetInfo')).targetInfo;
 if(!target?.targetId||target.type&&target.type!=='page')throw Error('Performance capture requires the actual native page target');
 const targetId=target.targetId;let mainFrameId=null;
 const records=[],latest=new Map(),listeners=[],scripts=[],errors=[],workerStarts=[];let armed=false,primary=null,closed=false,debuggerEnabled=false,runtimeEnabled=false,eventSequence=0;
 const stackCapture={schema:'native-stack-capture/v2',mode:'runtime-async-post-sample-debugger',configured:false,maxCallStackSize:256,asyncDepth:32,commands:[],errors:[]};
 function on(name,callback){session.on(name,callback);listeners.push([name,callback]);}
 on('Network.requestWillBeSent',event=>{
  const previous=latest.get(event.requestId);if(previous&&event.redirectResponse){previous.endTimestamp=event.timestamp;previous.endObservedAt=Date.now();previous.endObservedMono=performance.now();previous.endSequence=++eventSequence;previous.terminal='redirect';previous.finishedTimestamp=event.timestamp;previous.finishedBytes=event.redirectResponse.encodedDataLength||0;}
  const record={targetId,requestId:event.requestId,hop:previous?previous.hop+1:0,loaderId:event.loaderId||'',frameId:event.frameId||null,documentURL:event.documentURL,method:event.request.method,url:event.request.url,type:typeName(event.type),timestamp:event.timestamp,wallTime:event.wallTime,at:event.wallTime*1000,requestObservedAt:Date.now(),requestObservedMono:performance.now(),endObservedAt:null,endObservedMono:null,requestSequence:++eventSequence,endSequence:null,initiator:event.initiator,initiatorStack:stackText(event.initiator?.stack),armed,redirect:!!event.redirectResponse,responseTimestamp:null,responseHeaderBytes:0,status:null,contentType:null,fromDiskCache:false,fromServiceWorker:false,chunks:[],endTimestamp:null,finishedTimestamp:null,finishedBytes:0,terminal:null};
  records.push(record);latest.set(event.requestId,record);
  if(armed&&!primary&&event.type==='Document'&&event.frameId===mainFrameId){if(!event.loaderId){errors.push('Main document request has no loaderId');return;}primary={loaderId:event.loaderId,requestId:event.requestId,frameId:mainFrameId,targetId,requestObservedMono:record.requestObservedMono,timestamp:event.timestamp,wallTime:event.wallTime,url:event.request.url,clockOffsetSeconds:event.wallTime-event.timestamp};}
 });
 on('Network.responseReceived',event=>{const record=latest.get(event.requestId);if(!record)return;Object.assign(record,{responseTimestamp:event.timestamp,responseHeaderBytes:event.response.encodedDataLength||0,responseHeaders:Object.fromEntries(Object.entries(event.response.headers||{}).map(([name,value])=>[name.toLowerCase(),String(value)])),status:event.response.status,contentType:event.response.mimeType||'',fromDiskCache:!!event.response.fromDiskCache,fromServiceWorker:!!event.response.fromServiceWorker,protocol:event.response.protocol});});
 on('Network.dataReceived',event=>{const record=latest.get(event.requestId);if(record)record.chunks.push({timestamp:event.timestamp,dataLength:event.dataLength,encodedDataLength:event.encodedDataLength});});
 on('Network.loadingFinished',event=>{const record=latest.get(event.requestId);if(record)Object.assign(record,{endTimestamp:event.timestamp,endObservedAt:Date.now(),endObservedMono:performance.now(),endSequence:++eventSequence,finishedTimestamp:event.timestamp,finishedBytes:event.encodedDataLength,terminal:'finished'});});
 on('Network.loadingFailed',event=>{const record=latest.get(event.requestId);if(record)Object.assign(record,{endTimestamp:event.timestamp,endObservedAt:Date.now(),endObservedMono:performance.now(),endSequence:++eventSequence,terminal:'failed',failure:{errorText:event.errorText,canceled:!!event.canceled,blockedReason:event.blockedReason}});});
 await session.send('Network.enable');
 const collectScript=event=>{scripts.push({targetId,scriptId:event.scriptId,url:event.url||'',sha256:event.hash,executionContextId:event.executionContextId,context:event.executionContextAuxData||null,hashMethod:'Native Debugger.scriptParsed SHA-256 of parsed script content'});};
 if(completeStacks){
  on('Runtime.consoleAPICalled',event=>{
   if(event.type==='debug'&&event.args?.[0]?.value==='velvetfin-rig-worker-start')workerStarts.push({targetId,...event});
  });
  try{
   for(const [method,params] of [['Runtime.enable',{}],['Runtime.setMaxCallStackSizeToCapture',{size:256}],['Runtime.setAsyncCallStackDepth',{maxDepth:32}]]){
    const response=await session.send(method,params);stackCapture.commands.push({method,params,response});if(method==='Debugger.enable')debuggerEnabled=true;if(method==='Runtime.enable')runtimeEnabled=true;
   }
   stackCapture.configured=true;
  }catch(error){stackCapture.errors.push(String(error.message));}
 }
 const httpState=()=>{const requests=JSON.parse(JSON.stringify(records.filter(record=>/^https?:\/\//i.test(record.url))));return{observedAt:Date.now(),observedMono:performance.now(),sequence:requests.reduce((last,record)=>Math.max(last,record.requestSequence,record.endSequence||0),0),requests,pending:requests.filter(record=>record.endTimestamp===null).map(record=>({targetId,requestId:record.requestId,hop:record.hop,url:record.url,method:record.method,requestObservedAt:record.requestObservedAt}))};};
 return{
  targetId,
  httpState,
  async warmupFrame(){const command={targetId,method:'Page.getFrameTree',params:{},startedAt:Date.now(),startedMono:performance.now()};command.response=await session.send(command.method,command.params);command.completedMono=performance.now();command.completedAt=Date.now();return command;},
  async armReload(warmup){if(armed)throw Error('Performance capture was already armed');const barrier=await this.warmupFrame(),tree=barrier.response;mainFrameId=tree.frameTree.frame.id;if(warmup){const state=httpState();warmup.armFrame=barrier;warmup.armNetwork=state;const completion=completionBounds(warmup,state.requests),ids=new Set(completion.bounds.map(value=>JSON.stringify(value.key)));warmup.armNetwork.effectivePending=state.pending.filter(row=>!ids.has(JSON.stringify([row.targetId,row.requestId,row.hop])));const previous=warmup.observations?.at(-1)?.resourceQuery?.anchorFrame?.response?.frameTree?.frame,current=tree.frameTree.frame;if(!completion.valid||!previous||warmup.armNetwork.effectivePending.length||state.sequence!==warmup.observations.at(-1).network.sequence||['id','loaderId','url','urlFragment'].some(name=>previous[name]!==current[name]))throw Error('Native HTTP restarted or completion proof failed between warmup and timed reload');warmup.armedAt=Date.now();warmup.armedMono=performance.now();}armed=true;},
  snapshotAt(raw){
   if(!primary)throw Error('Reload did not produce a captured main-document loader'+(errors.length?': '+errors.join('; '):''));
   if(!Number.isFinite(raw.timeOrigin)||!Number.isFinite(raw.sampleTime))throw Error('Performance snapshot lacks the native browser time origin/sample time');
   const cutoff=(raw.timeOrigin+raw.sampleTime)/1000-primary.clockOffsetSeconds;
   const sampled=records.filter(record=>record.timestamp<=cutoff).map(record=>{const value=JSON.parse(JSON.stringify(record));value.chunks=value.chunks.filter(chunk=>chunk.timestamp<=cutoff);value.endTimestamp=value.endTimestamp!==null&&value.endTimestamp<=cutoff?value.endTimestamp:null;value.terminal=value.endTimestamp===null?'pending-at-snapshot':value.terminal;if(value.finishedTimestamp===null||value.finishedTimestamp>cutoff){value.finishedTimestamp=null;value.finishedBytes=0;}if(value.responseTimestamp!==null&&value.responseTimestamp>cutoff){value.responseTimestamp=null;value.status=null;value.contentType=null;}value.transferBytesAtSnapshot=bytesAt(record,cutoff);return value;});
   const main=sampled.filter(record=>record.loaderId===primary.loaderId),other=sampled.filter(record=>record.loaderId&&record.loaderId!==primary.loaderId),unknown=sampled.filter(record=>!record.loaderId);
   const workers=resolveWorkerResources(raw,sampled,primary),resolvedWorkerIds=new Set(workers.proofs.map(value=>value.request.requestId+':'+value.request.hop)),unresolved=unknown.filter(record=>!resolvedWorkerIds.has(record.requestId+':'+record.hop));
   const ownedWorkers=workers.proofs.map(value=>({...value.request,documentOwnership:'resource-timing-worker',workerOwnershipProof:value.proof,resourceTiming:value.resource,transferBytesAtSnapshot:value.transferBytesAtSnapshot,transferMethod:value.byteMethod})),cold=main.concat(ownedWorkers).sort((a,b)=>a.timestamp-b.timestamp);
   const workerDuplicateGaps=ownedWorkers.filter(worker=>cold.filter(record=>record.method===worker.method&&record.url===worker.url).length>1).map(worker=>'Worker duplicate overlap lacks a CDP finish event: '+worker.requestId);
   const otherDocumentScopeGaps=other.filter(record=>record.timestamp>=primary.timestamp).map(record=>'Other-document request began after navigation without proven document scope: '+record.requestId);
   const excludedImage=record=>record.type==='image'||/^image\//i.test(record.contentType||'');
   const allDuplicates=duplicates(sampled),cross=allDuplicates.filter(item=>item.previous.some(previous=>previous.loaderId!==sampled.find(record=>record.requestId===item.requestId&&record.hop===item.hop)?.loaderId));
   const currentWorkerStarts=workerStarts.filter(event=>event.args?.[2]?.value===raw.timeOrigin&&event.timestamp<=raw.timeOrigin+raw.sampleTime);
   return{schema_version:1,workerStarts:currentWorkerStarts,stackCapture:JSON.parse(JSON.stringify(stackCapture)),scopeComplete:!unresolved.some(record=>record.timestamp>=primary.timestamp)&&!workers.ambiguities.length&&!workerDuplicateGaps.length&&!otherDocumentScopeGaps.length,scopeGaps:unresolved.filter(record=>record.timestamp>=primary.timestamp).map(record=>'Request has no proven current-document ownership: '+record.requestId).concat(workers.ambiguities.map(value=>value.reason),workerDuplicateGaps,otherDocumentScopeGaps),captureErrors:errors,method:'CDP Network.requestWillBeSent requestId/loaderId with timestamped response/data/loading events',primary,cutoff:{browserTimeOrigin:raw.timeOrigin,browserSampleTime:raw.sampleTime,cdpTimestamp:cutoff},byteMethod:'CDP encoded bytes received by snapshot, including document and response headers; uniquely proven worker uses explicit PerformanceResourceTiming.transferSize; partial pending CDP transfers retained',mainDocument:{requests:main,duplicates:duplicates(main),nonImageBytes:main.filter(record=>!excludedImage(record)).reduce((sum,record)=>sum+record.transferBytesAtSnapshot,0),pendingRequests:main.filter(record=>record.endTimestamp===null).length},otherDocuments:{requests:other,duplicates:duplicates(other)},ownedWorkerResources:workers,coldDocument:{requests:cold,duplicates:duplicates(main),nonImageBytes:main.filter(record=>!excludedImage(record)).reduce((sum,record)=>sum+record.transferBytesAtSnapshot,0)+ownedWorkers.reduce((sum,record)=>sum+record.transferBytesAtSnapshot,0),pendingRequests:main.filter(record=>record.endTimestamp===null).length},unknownLoader:{requests:unknown,unresolvedRequests:unresolved,duplicates:duplicates(unknown)},allCaptured:{requests:sampled,duplicates:allDuplicates},afterSnapshotRequests:JSON.parse(JSON.stringify(records.filter(record=>record.timestamp>cutoff))),crossDocumentDuplicatePairs:cross,scriptHashes:scripts};
  },
  async asyncStackTracesAfterSample(network){
   const copy=value=>JSON.parse(JSON.stringify(value));let debuggerId=null;
   const proof={schema:'native-cdp-async-stacks/v2',method:'post-snapshot native Debugger.getStackTrace; no HTTP refetch',targetId,debuggerId:null,maxDepth:32,maxParents:4096,startedAt:Date.now(),finishedAt:null,commands:[],errors:[],limitReached:false};
   const aliases=[],queue=[],seen=new Set();
   const fail=(id,reason)=>proof.errors.push({stackTraceId:id?copy(id):null,reason});
   const enqueue=(id,depth)=>{
    if(!id||typeof id.id!=='string'||!id.id||Object.keys(id).some(key=>!['id','debuggerId'].includes(key))||id.debuggerId!==undefined&&(typeof id.debuggerId!=='string'||!id.debuggerId)){fail(null,'Malformed native async parent ID');return;}
    const key=JSON.stringify([id.id,id.debuggerId||'']);if(seen.has(key))return;
    if(id.debuggerId&&id.debuggerId!==debuggerId){seen.add(key);fail(id,'Async parent belongs to another native debugger');return;}
    if(depth>=32||seen.size>=4096){proof.limitReached=true;fail(id,'Native async parent resolution bound reached');return;}
    seen.add(key);queue.push({id:copy(id),depth});
   };
   const visit=(stack,depth)=>{let current=stack;while(current){if(depth>=32){proof.limitReached=true;fail(current.parentId,'Native inline async stack bound reached');return;}if(current.parentId)enqueue(current.parentId,depth+1);current=current.parent;depth++;}};
   if(runtimeEnabled&&stackCapture.configured){
    // Initial navigation can replace the renderer/inspector nonce on this same
    // target. Re-read native routing after timing; do not assert the old ID.
    const startedAt=Date.now(),handshake={targetId,method:'Debugger.enable',params:{},startedAt,observedAt:startedAt,completedAt:null},wasEnabled=debuggerEnabled;proof.debuggerHandshake=handshake;if(wasEnabled)session.off('Debugger.scriptParsed',collectScript);else on('Debugger.scriptParsed',collectScript);
    try{handshake.response=copy(await session.send(handshake.method,handshake.params));debuggerEnabled=true;debuggerId=handshake.response?.debuggerId;}
    catch(error){handshake.error=String(error.message);fail(null,handshake.error);}
    finally{handshake.completedAt=Date.now();if(wasEnabled)session.on('Debugger.scriptParsed',collectScript);}
    proof.debuggerId=debuggerId||null;
   }
   if(!debuggerEnabled||!stackCapture.configured||typeof debuggerId!=='string'||!debuggerId){fail(null,'Native debugger was not established before measurement and parent resolution');}
   else{
    for(const row of network.allCaptured.requests)visit(row.initiator?.stack,0);
    for(const event of network.workerStarts||[])visit(event.stackTrace,0);
    for(let index=0;index<queue.length;index++){
     const entry=queue[index],command={targetId,debuggerId,stackTraceId:copy(entry.id),method:'Debugger.getStackTrace',params:{stackTraceId:copy(entry.id)},observedAt:Date.now(),completedAt:null};
     const commandIndex=proof.commands.length;proof.commands.push(command);
     try{
      command.response=copy(await session.send(command.method,command.params));command.completedAt=Date.now();
      if(!command.response?.stackTrace||!Array.isArray(command.response.stackTrace.callFrames))throw Error('Native async parent reply has no StackTrace');
      aliases.push({targetId,debuggerId,stackTraceId:copy(entry.id),stackTrace:copy(command.response.stackTrace),commandIndex});visit(command.response.stackTrace,entry.depth);
     }catch(error){command.completedAt=Date.now();command.error=String(error.message);fail(entry.id,command.error);}
    }
   }
   proof.finishedAt=Date.now();return{asyncStackCapture:proof,asyncStackTraces:aliases};
  },
  async scriptHashesAfterSample(){
   // Runtime ancestry tracking runs during measurement and its cost is included.
   // Debugger metadata and original bodies are read only after the timed snapshot.
   if(completeStacks){try{if(!debuggerEnabled){session.on('Debugger.scriptParsed',collectScript);await session.send('Debugger.enable');debuggerEnabled=true;}await session.send('Runtime.evaluate',{expression:'0',returnByValue:true});}finally{session.off('Debugger.scriptParsed',collectScript);if(debuggerEnabled){await session.send('Debugger.disable');debuggerEnabled=false;}}return JSON.parse(JSON.stringify(scripts));}
   session.on('Debugger.scriptParsed',collectScript);try{await session.send('Debugger.enable');await session.send('Runtime.evaluate',{expression:'0',returnByValue:true});}finally{session.off('Debugger.scriptParsed',collectScript);await session.send('Debugger.disable');}return JSON.parse(JSON.stringify(scripts));
  },
  async sourceProofsAfterSample(network,{base,nativeWebProfile,output,prefix}){
   const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),proofs=[],failures=[];
   const web=new URL('web/',base),nativeFiles=new Map((nativeWebProfile?.files||[]).map(file=>[file.path,file]));
   if(!/^[a-zA-Z0-9-]+$/.test(prefix||''))throw Error('Performance source proof requires an owned file prefix');
   for(const record of network.coldDocument.requests){
    const address=new URL(record.url);if(address.origin!==web.origin||!address.pathname.startsWith(web.pathname)||record.hop||record.redirect||record.fromServiceWorker)continue;
    const name=decodeURIComponent(address.pathname.slice(web.pathname.length))||'index.html',file=nativeFiles.get(name);
    if(!file||!['document','stylesheet','font','image','script'].includes(record.type))continue;
    // Read the original browser response only after every timing/counter snapshot.
    // Missing cache/worker bodies stay unproven and are charged by ownership rules.
    try{
     const answer=await session.send('Network.getResponseBody',{requestId:record.requestId}),bytes=Buffer.from(answer.body,answer.base64Encoded?'base64':'utf8');
     if(!bytes.length)throw Error('Original native response body unavailable');
     const bodyFile=prefix+'-source-'+proofs.length+'.bin',bodyPath=path.join(output,bodyFile);fs.writeFileSync(bodyPath,bytes);
     proofs.push({targetId,requestId:record.requestId,hop:record.hop,url:record.url,sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,bodyBase64:bytes.toString('base64'),bodyFile,method:'direct native CDP Network.getResponseBody; no HTTP refetch'});
    }catch(error){failures.push({targetId,requestId:record.requestId,hop:record.hop,url:record.url,message:String(error.message),fallback:'Unproven ownership is charged to Velvetfin'});}
   }
   return{sourceProofs:proofs,sourceProofErrors:failures};
  },
  async close(){if(closed)return;closed=true;for(const[name,callback]of listeners)session.off(name,callback);try{if(debuggerEnabled)await session.send('Debugger.disable');}finally{try{if(runtimeEnabled)await session.send('Runtime.disable');}finally{await session.send('Network.disable');}}}
 };
}
module.exports={beginCapture,duplicates,bytesAt,stackText,resolveWorkerResources,WORKER_CLOCK_TOLERANCE_MS};
