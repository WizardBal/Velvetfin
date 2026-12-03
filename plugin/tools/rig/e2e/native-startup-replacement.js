/* Exact native startup replacement proof. Raw diagnostics are never rewritten. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const LOADED_SHA256=hash(fs.readFileSync(__filename));
const PINS=Object.freeze({serverVersion:'12.2',engine:'webkit',browserVersion:'26.5',browserRevision:'2336',
 sdk:'3099b14b90b3940b4917108b630adbe250fc29b4f2d19d6737f46487aaf941fe',
 main:'5ddd1a9db7171efe85d499687015c9c9b3fe9cda5822b9e1ea83b3907a22477e',probeId:8802,probeLine:1,probeColumn:674639,probeEndColumn:674937,startupMs:5000,replacementMs:750});
const ERROR='WebSocket is closed before the connection is established.';
const FINAL_EXPRESSION='JSON.stringify({timeOrigin:performance.timeOrigin,rows:window.__vfNativeStartup?.rows,snapshot:window.__vfNativeStartup?.snapshot()})';
const list=value=>Array.isArray(value)?value:[];
const only=(values,predicate)=>{const found=values.filter(predicate);return found.length===1?found[0]:null;};
const uid=value=>String(value||'').replace(/-/g,'').toLowerCase();
const positiveId=value=>Number.isInteger(value)&&value>0;
const sameActor=(value,context)=>uid(value.uid)===uid(context.expectedUserId)&&uid(value.serverId)===uid(context.expectedServerId);
function baseUrl(value){try{const url=new URL(value);if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash)return null;url.pathname=url.pathname.replace(/\/+$/,'')+'/';return url;}catch{return null;}}
function sourceUrl(value,base,file){try{const url=new URL(value);return !url.username&&!url.password&&!url.hash&&url.origin===base.origin&&decodeURIComponent(url.pathname)===base.pathname+'web/'+file?url.origin+decodeURIComponent(url.pathname)+url.search:null;}catch{return null;}}
function socketAddress(value,base){
 try{const url=new URL(String(value));if(url.protocol==='http:')url.protocol='ws:';const expected=new URL('socket',base);expected.protocol='ws:';
  if(url.protocol!=='ws:'||url.username||url.password||url.hash||url.host!==expected.host||url.pathname!==expected.pathname||[...url.searchParams.keys()].join(',')!=='ApiKey')return null;
  const token=url.searchParams.get('ApiKey');if(!token)return null;const full=url.href;url.searchParams.set('ApiKey','REDACTED');return{url:url.href,urlSha256:hash(full),tokenSha256:hash(token)};
 }catch{return null;}
}
function nativeStack(value,sdkUris,mainUris){
 if(typeof value!=='string')return false;let decoded;try{decoded=decodeURIComponent(value);}catch{return false;}
 if(/velvetfin|mq-dev\.js/i.test(decoded))return false;
 // Every frame must belong to an actually executed, byte-pinned script in
 // this protocol session. Only WebKit's single top Inspector eval is synthetic.
 const allowed=new Map(),seen=new Set();for(const [kind,uris]of [['sdk',sdkUris],['main',mainUris]])for(const uri of uris){const url=new URL(uri);allowed.set(uri,kind);allowed.set(url.origin+url.pathname,kind);}
 const frames=decoded.split(/\r?\n/).filter(frame=>frame!=='');if(frames[0]==='eval code@')frames.shift();
 if(!frames.length)return false;
 for(const frame of frames){const match=frame.match(/^((?:[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*)?)@(https?:\/\/\S+):([1-9][0-9]*):([1-9][0-9]*)$/),kind=match&&allowed.get(match[2]);if(!kind||match[1].split('.').includes('eval'))return false;seen.add(kind);}
 return seen.has('sdk')&&seen.has('main');
}
function nativeClock(events,sessionId){
 const rows=events.filter(row=>row.sessionId===sessionId),anchors=rows.filter(row=>row.kind==='willSend');
 if(!anchors.length||rows.some(row=>!['created','willSend','handshake','error','closed','frame'].includes(row.kind)||row.kind!=='created'&&!Number.isFinite(row.nativeTimestamp))||anchors.some(row=>!Number.isFinite(row.wallTime)||anchors.filter(other=>other.requestId===row.requestId).length!==1))return null;
 const origin=anchors[0].wallTime*1000-anchors[0].nativeTimestamp*1000;
 if(anchors.some(row=>Math.abs(row.wallTime*1000-row.nativeTimestamp*1000-origin)>2))return null;
 return row=>Number.isFinite(row.nativeTimestamp)?origin+row.nativeTimestamp*1000:null;
}
function normalCloseFrame(row){
 if(row.opcode!==8||typeof row.payloadData!=='string')return false;
 if(row.payloadData==='')return true;
 if(!/^[a-zA-Z0-9+/]*={0,2}$/.test(row.payloadData))return false;
 const bytes=Buffer.from(row.payloadData,'base64');if(bytes.toString('base64')!==row.payloadData||bytes.length<2||bytes.length>125||![1000,1001].includes(bytes.readUInt16BE(0)))return false;
 try{new TextDecoder('utf-8',{fatal:true}).decode(bytes.subarray(2));return true;}catch{return false;}
}
function scriptProofs(evidence,base,start,end){
 const scripts=list(evidence.scripts),commands=list(evidence.scriptCommands);if(!scripts.length||commands.length!==scripts.length)return false;
 return scripts.every(row=>{const command=commands[row.commandIndex],source=command?.response?.scriptSource;
  return ['sdk','main'].includes(row.kind)&&Number.isInteger(row.commandIndex)&&row.commandIndex>=0&&scripts.filter(other=>other.commandIndex===row.commandIndex).length===1&&scripts.filter(other=>other.sessionId===row.sessionId&&other.scriptId===row.scriptId).length===1&&
   typeof row.sessionId==='string'&&!!row.sessionId&&typeof row.scriptId==='string'&&!!row.scriptId&&sourceUrl(row.url,base,row.kind==='sdk'?'node_modules.@jellyfin.sdk.bundle.js':'main.jellyfin.bundle.js')&&
   command.method==='Debugger.getScriptSource'&&command.sessionId===row.sessionId&&command.url===row.url&&command.params?.scriptId===row.scriptId&&Object.keys(command.params).join(',')==='scriptId'&&!command.error&&
   Number.isFinite(command.startedAt)&&Number.isFinite(command.completedAt)&&command.startedAt>=start&&command.completedAt>=command.startedAt&&command.completedAt<=end&&typeof source==='string'&&
   row.sha256===PINS[row.kind]&&hash(source)===row.sha256&&row.bytes===Buffer.byteLength(source);
 });
}
function nativeStartupState(){
 const ids=new WeakMap();let next=0,last='';const rows=[];
 const id=value=>value&&typeof value==='object'?(ids.has(value)?ids.get(value):(ids.set(value,++next),next)):null;
 const snapshot=(wrapper,socket,nextUrl,stack)=>{const client=window.ApiClient,sdk=client?._sdk;wrapper=wrapper||sdk?.webSocket;socket=socket||wrapper?.socket;return{at:Date.now(),timeOrigin:performance.timeOrigin,clientId:id(client),sdkId:id(sdk),wrapperId:id(wrapper),socketId:id(socket),readyState:socket?.readyState,url:socket?.url,nextUrl:nextUrl==null?null:String(nextUrl),sameCurrentWrapper:!!wrapper&&wrapper===sdk?.webSocket,uid:client?.getCurrentUserId?.(),serverId:client?.serverId?.(),stack};};
 window.__vfNativeStartup={snapshot,rows};
 function frame(){try{const row=snapshot(),key=JSON.stringify({...row,at:undefined});if(key!==last){rows.push(row);last=key;}}catch(error){rows.push({at:Date.now(),observerError:String(error)});}if(performance.now()<7000)requestAnimationFrame(frame);}requestAnimationFrame(frame);
}

function finalCoverage(evidence,probe,address,base){
 const coverage=evidence.coverage,deadline=evidence.context.startedAt+PINS.startupMs;
 if(!coverage||coverage.startedAt!==evidence.context.startedAt||!Number.isFinite(coverage.completedAt)||coverage.completedAt<deadline||coverage.completedAt>deadline+1000)return false;
 const sessions=new Set(list(evidence.scripts).map(row=>row.sessionId)),commands=list(coverage.commands);
 if(commands.length!==sessions.size||commands.some(row=>!sessions.has(row.sessionId)||commands.filter(other=>other.sessionId===row.sessionId).length!==1||row.method!=='Runtime.evaluate'||JSON.stringify(row.params)!==JSON.stringify({expression:FINAL_EXPRESSION,returnByValue:true})||row.error||row.response?.wasThrown||row.response?.exceptionDetails||row.response?.result?.type!=='string'||!Number.isFinite(row.startedAt)||!Number.isFinite(row.completedAt)||row.startedAt<deadline||row.completedAt<row.startedAt||row.completedAt>coverage.completedAt))return false;
 const command=only(commands,row=>row.sessionId===probe.sessionId);
 if(!command||command.method!=='Runtime.evaluate'||JSON.stringify(command.params)!==JSON.stringify({expression:FINAL_EXPRESSION,returnByValue:true})||command.error||command.response?.wasThrown||command.response?.exceptionDetails||command.response?.result?.type!=='string'||
  !Number.isFinite(command.startedAt)||!Number.isFinite(command.completedAt)||command.startedAt<deadline||command.completedAt<command.startedAt||command.completedAt>coverage.completedAt)return false;
 let state;try{state=JSON.parse(command.response.result.value);}catch{return false;}const row=state.snapshot;
 return Array.isArray(state.rows)&&state.timeOrigin===evidence.context.timeOrigin&&row&&Number.isFinite(row.at)&&row.at>=deadline&&row.at>=command.startedAt-20&&row.at<=command.completedAt+20&&row.timeOrigin===state.timeOrigin&&
  ['clientId','sdkId','wrapperId'].every(name=>row[name]===probe[name])&&positiveId(row.socketId)&&row.socketId!==probe.socketId&&row.readyState===1&&row.sameCurrentWrapper===true&&sameActor(row,evidence.context)&&
  JSON.stringify(socketAddress(row.url,base))===JSON.stringify(address)&&list(evidence.snapshots).some(snapshot=>snapshot.socketId===row.socketId&&snapshot.readyState===1&&JSON.stringify(snapshot.address)===JSON.stringify(address))&&![...list(evidence.snapshots),...state.rows].some(snapshot=>!snapshot||!Number.isFinite(snapshot.at)||snapshot.at>=probe.at&&snapshot.at<=coverage.completedAt&&
   (snapshot.timeOrigin!==probe.timeOrigin||!sameActor(snapshot,evidence.context)||!['clientId','sdkId','wrapperId'].every(name=>snapshot[name]===probe[name])));
}

function qualifyStartupReplacements(evidence,consoleRows=[],socketRows=[]){
 const context=evidence?.context||{},base=baseUrl(context.base),joined=[];
 const result=()=>({schema:'native-startup-replacement-qualification/v4',helper:{path:__filename,sha256:LOADED_SHA256},pins:PINS,joined,
  unclassifiedConsole:consoleRows.filter((_,index)=>!joined.some(row=>row.consoleIndex===index)),
  unclassifiedSocketErrors:socketRows.flatMap((socket,socketIndex)=>list(socket.errors).map((error,errorIndex)=>({socketIndex,errorIndex,error}))).filter(row=>!joined.some(match=>match.socketIndex===row.socketIndex&&match.socketErrorIndex===row.errorIndex))});
 if(evidence.schema!=='native-startup-replacement-evidence/v4'||!base||context.engine!==PINS.engine||context.browserVersion!==PINS.browserVersion||context.browserRevision!==PINS.browserRevision||context.serverVersion!==PINS.serverVersion||context.nativeWebVerified!==true||
  !/^[a-f0-9]{32}$/.test(uid(context.expectedUserId))||!/^[a-f0-9]{32}$/.test(uid(context.expectedServerId))||!/^[a-f0-9]{64}$/.test(context.tokenSha256||'')||
  !Number.isFinite(context.startedAt)||!Number.isFinite(context.timeOrigin)||list(evidence.captureErrors).length||evidence.pauseCount!==0||
  evidence.probeLocation?.lineNumber!==PINS.probeLine||evidence.probeLocation?.columnNumber!==PINS.probeColumn||evidence.probeLocation?.endColumnNumber!==PINS.probeEndColumn)return result();
 const sdkSources=list(evidence.sources).filter(source=>source.kind==='sdk'&&source.status===200&&source.sha256===PINS.sdk&&sourceUrl(source.url,base,'node_modules.@jellyfin.sdk.bundle.js'));
 const mainSources=list(evidence.sources).filter(source=>source.kind==='main'&&source.status===200&&source.sha256===PINS.main&&sourceUrl(source.url,base,'main.jellyfin.bundle.js'));
 if(!sdkSources.length||!mainSources.length)return result();
 if(list(evidence.sources).some(source=>(source.kind==='sdk'||source.kind==='main')&&(source.status!==200||source.sha256!==PINS[source.kind])))return result();
 const sdkUris=new Set(sdkSources.map(source=>sourceUrl(source.url,base,'node_modules.@jellyfin.sdk.bundle.js'))),mainUris=new Set(mainSources.map(source=>sourceUrl(source.url,base,'main.jellyfin.bundle.js')));
 const auth=evidence.authentication,identity=evidence.nativeIdentity,deadline=context.startedAt+PINS.startupMs;
 if(!scriptProofs(evidence,base,context.startedAt,deadline))return result();
 if(auth?.status!==200||auth.endpoint!=='Users/AuthenticateByName'||!identity||!sameActor({uid:identity.uid,serverId:identity.serverId},context)||uid(identity.userId)!==uid(context.expectedUserId)||
  !list(evidence.currentUsers).some(row=>{try{const url=new URL(row.url),body=row.response?.bodyText,parsed=JSON.parse(body);return typeof body==='string'&&row.bodySha256===hash(body)&&uid(parsed.Id)===uid(row.userId)&&row.status===200&&row.method==='GET'&&!url.username&&!url.password&&url.origin===base.origin&&[base.pathname+'Users/'+context.expectedUserId,base.pathname+'Users/Me'].some(path=>url.pathname.toLowerCase()===path.toLowerCase())&&uid(row.userId)===uid(context.expectedUserId)&&row.at>=context.startedAt&&row.at<=deadline;}catch{return false;}}))return result();
 const events=list(evidence.socketEvents),probes=list(evidence.probes),snapshots=list(evidence.snapshots),candidates=[];
 for(const [consoleIndex,error]of consoleRows.entries()){
  if(error.type!=='error'||error.at<context.startedAt||error.at>deadline||!sdkUris.has(sourceUrl(error.url,base,'node_modules.@jellyfin.sdk.bundle.js')))continue;
  const match=String(error.text).match(/^WebSocket connection to '([^']+)' failed: WebSocket is closed before the connection is established\.$/),address=match&&socketAddress(match[1],base);
  if(!address||address.tokenSha256!==context.tokenSha256)continue;
  const probe=only(probes,row=>row.probeId===PINS.probeId&&row.readyState===0&&row.sameCurrentWrapper===true&&sameActor(row,context)&&row.timeOrigin===context.timeOrigin&&
   [row.clientId,row.sdkId,row.wrapperId,row.socketId].every(positiveId)&&typeof row.sessionId==='string'&&!!row.sessionId&&row.at>=context.startedAt&&row.at<=error.at+20&&error.at-row.at<=500&&
   row.address?.urlSha256===address.urlSha256&&row.nextAddress?.urlSha256===address.urlSha256&&row.address?.url===address.url&&row.nextAddress?.url===address.url&&row.address?.tokenSha256===context.tokenSha256&&row.nextAddress?.tokenSha256===context.tokenSha256&&
   row.location?.sourceSha256===PINS.sdk&&typeof row.location.scriptId==='string'&&!!row.location.scriptId&&sdkUris.has(sourceUrl(row.location.url,base,'node_modules.@jellyfin.sdk.bundle.js'))&&row.location.lineNumber===evidence.probeLocation?.lineNumber&&
   row.location.columnNumber>=evidence.probeLocation?.columnNumber&&row.location.columnNumber<evidence.probeLocation?.endColumnNumber&&
   nativeStack(row.stack,new Set(list(evidence.scripts).filter(script=>script.sessionId===row.sessionId&&script.kind==='sdk').map(script=>sourceUrl(script.url,base,'node_modules.@jellyfin.sdk.bundle.js'))),new Set(list(evidence.scripts).filter(script=>script.sessionId===row.sessionId&&script.kind==='main').map(script=>sourceUrl(script.url,base,'main.jellyfin.bundle.js')))));
  if(!probe)continue;
  const script=only(list(evidence.scripts),row=>row.sessionId===probe.sessionId&&row.scriptId===probe.location.scriptId);
  const mainScript=only(list(evidence.scripts),row=>row.sessionId===probe.sessionId&&row.kind==='main'&&mainUris.has(sourceUrl(row.url,base,'main.jellyfin.bundle.js')));
  if(!script||script.kind!=='sdk'||script.sha256!==PINS.sdk||script.url!==probe.location.url||!mainScript)continue;
  const clock=nativeClock(events,probe.sessionId);if(!clock)continue;
  // Console records have no native request ID. Reject every competing exact
  // protocol cause, including unresolved ones; receipt delivery order is not
  // an event clock and cannot establish the association.
  const possibleErrors=events.filter(row=>row.kind==='error'&&row.errorText===ERROR).filter(row=>{
   const created=only(events,event=>event.kind==='created'&&event.sessionId===row.sessionId&&event.requestId===row.requestId);
   if(!created?.address?.urlSha256)return true;if(created.address.urlSha256!==address.urlSha256)return false;
   const causeClock=nativeClock(events,row.sessionId);return !causeClock||causeClock(row)>=probe.at-1&&causeClock(row)<=probe.at+500;
  });
  if(possibleErrors.length!==1||possibleErrors[0].sessionId!==probe.sessionId)continue;
  const protocolError=possibleErrors[0];
  const oldCreated=only(events,row=>row.kind==='created'&&typeof row.requestId==='string'&&!!row.requestId&&row.sessionId===probe.sessionId&&row.address?.url===address.url&&row.address?.tokenSha256===context.tokenSha256&&row.address?.urlSha256===address.urlSha256&&row.at<=probe.at+20&&probe.at-row.at<=1000&&
   row.requestId===protocolError.requestId);
  if(!oldCreated)continue;const old=events.filter(row=>row.sessionId===oldCreated.sessionId&&row.requestId===oldCreated.requestId),oldSent=only(old,row=>row.kind==='willSend'),oldError=only(old,row=>row.kind==='error');
  if(!oldSent||clock(oldSent)>probe.at+1||probe.at-clock(oldSent)>1000||old.filter(row=>row.kind==='created').length!==1||old.filter(row=>row.kind==='error').length!==1||old.filter(row=>row.kind==='handshake').length>1||
   !oldError||clock(oldError)<probe.at-1||clock(oldError)>probe.at+500||!old.some(row=>row.kind==='closed'&&clock(row)>=probe.at-1&&clock(row)<=probe.at+500)||old.some(row=>row.kind==='handshake'&&(row.status!==101||clock(row)<probe.at-1)||row.kind==='frame'&&(!normalCloseFrame(row)||clock(row)<probe.at-1)))continue;
  const closed=old.filter(row=>row.kind==='closed'),firstClosed=Math.min(...closed.map(clock));
  if(closed.some(row=>clock(row)<probe.at-1||clock(row)>probe.at+500)||clock(oldError)>firstClosed+1||old.some(row=>['handshake','frame'].includes(row.kind)&&clock(row)>firstClosed+1))continue;
  const replacement=only(events,row=>row.kind==='created'&&typeof row.requestId==='string'&&!!row.requestId&&row.sessionId===probe.sessionId&&row.requestId!==oldCreated.requestId&&row.address?.url===address.url&&row.address?.tokenSha256===context.tokenSha256&&row.address?.urlSha256===address.urlSha256&&row.at>=probe.at-20&&row.at<=probe.at+PINS.replacementMs&&
   events.some(event=>event.kind==='handshake'&&event.sessionId===row.sessionId&&event.requestId===row.requestId&&event.status===101&&event.at<=deadline)&&
   events.some(event=>event.kind==='frame'&&event.sessionId===row.sessionId&&event.requestId===row.requestId&&['ForceKeepAlive','KeepAlive'].includes(event.messageType)&&event.at<=deadline));
  if(!replacement)continue;const replaced=events.filter(row=>row.sessionId===replacement.sessionId&&row.requestId===replacement.requestId),handshake=only(replaced,row=>row.kind==='handshake'),sent=only(replaced,row=>row.kind==='willSend');
  if(replaced.filter(row=>row.kind==='created').length!==1||!sent||clock(sent)<probe.at-1||clock(sent)>probe.at+PINS.replacementMs||!handshake||handshake.status!==101||clock(handshake)<clock(sent)||clock(handshake)>deadline||
   !replaced.some(row=>row.kind==='frame'&&row.opcode===1&&['ForceKeepAlive','KeepAlive'].includes(row.messageType)&&clock(row)>=clock(handshake)&&clock(row)<=deadline)||replaced.some(row=>['error','closed'].includes(row.kind)&&clock(row)<=deadline||row.kind==='frame'&&(![1].includes(row.opcode)||!['ForceKeepAlive','KeepAlive'].includes(row.messageType)||clock(row)<clock(handshake))))continue;
  const continuity=snapshots.some(row=>row.at>=probe.at&&row.at<=deadline&&row.timeOrigin===context.timeOrigin&&row.clientId===probe.clientId&&row.sdkId===probe.sdkId&&row.wrapperId===probe.wrapperId&&
   positiveId(row.socketId)&&row.socketId!==probe.socketId&&row.readyState===1&&row.sameCurrentWrapper===true&&sameActor(row,context)&&row.address?.url===address.url&&row.address?.tokenSha256===context.tokenSha256&&row.address?.urlSha256===address.urlSha256);
  if(!continuity||!finalCoverage(evidence,probe,address,base))continue;
  const rawSocket=only(socketRows.map((row,index)=>({row,index})),value=>value.row.url===address.url&&Math.abs(value.row.createdAt-oldCreated.at)<=50&&value.row.closedAt>=probe.at-20&&value.row.closedAt<=probe.at+500&&list(value.row.errors).length===1&&value.row.errors[0]===ERROR&&value.row.receivedFrames===0);
  if(!rawSocket)continue;
  candidates.push({consoleIndex,socketIndex:rawSocket.index,socketErrorIndex:0,probeId:probe.probeId,probeAt:probe.at,oldRequestId:oldCreated.requestId,replacementRequestId:replacement.requestId,
   sessionId:probe.sessionId,clientId:probe.clientId,sdkId:probe.sdkId,wrapperId:probe.wrapperId,oldSocketId:probe.socketId,url:address.url,urlSha256:address.urlSha256,nativeClock:{oldSentAt:clock(oldSent),oldErrorAt:clock(oldError),replacementSentAt:clock(sent),replacementHandshakeAt:clock(handshake)},
   reason:'Pinned native updateUrl replaces its CONNECTING startup socket; same authenticated actor and SDK lifetime receive a real 101/KeepAlive replacement. Raw error retained.'});
 }
 for(const candidate of candidates)if(candidates.filter(row=>row.consoleIndex===candidate.consoleIndex).length===1&&candidates.filter(row=>row.socketIndex===candidate.socketIndex).length===1&&
  candidates.filter(row=>row.sessionId===candidate.sessionId&&row.oldRequestId===candidate.oldRequestId).length===1&&candidates.filter(row=>row.sessionId===candidate.sessionId&&row.replacementRequestId===candidate.replacementRequestId).length===1)joined.push(candidate);
 return result();
}

const observerOwners=new WeakMap();
async function attachStartupReplacementObserver(page,options){
 const target=page.raw||page,signature=JSON.stringify([options.base,options.summary?.runtimeVersion,path.resolve(options.root),options.browserVersion,options.browserRevision]),prior=observerOwners.get(target);
 if(prior){if(prior.signature!==signature)throw Error('Native startup observer is already bound to another owned context');return prior.promise;}
 const promise=createStartupReplacementObserver(page,options);observerOwners.set(target,{signature,promise});return promise;
}
async function createStartupReplacementObserver(page,{base,summary,root,browserVersion,browserRevision}){
 const source=fs.readFileSync(path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@jellyfin.sdk.bundle.js'),'utf8');
 if(hash(source)!==PINS.sdk)throw Error('Native startup SDK source changed; qualification unavailable');
 const anchor='{key:"updateUrl",value:function(e){',start=source.indexOf(anchor)+anchor.length,end=source.indexOf('{key:"onStatusChange"',start),lineNumber=source.slice(0,start).split('\n').length-1,columnNumber=start-source.lastIndexOf('\n',start)-1,endColumnNumber=end-source.lastIndexOf('\n',end)-1;
 if(source.indexOf(anchor)!==source.lastIndexOf(anchor)||start<anchor.length||end<start)throw Error('Native updateUrl probe anchor is ambiguous');
 const evidence={schema:'native-startup-replacement-evidence/v4',context:{engine:page.rigEnvironment.engine,browserVersion,browserRevision,serverVersion:summary.runtimeVersion,base,nativeWebVerified:summary.nativeWebProfile?.verification?.passed===true},
  helper:{path:__filename,sha256:LOADED_SHA256},probeLocation:{lineNumber,columnNumber,endColumnNumber},sources:[],scripts:[],scriptCommands:[],probes:[],snapshots:[],socketEvents:[],currentUsers:[],captureErrors:[],pauseCount:0},reads=[],deferredReads=[],listeners=[],configured=new Set(),locations=new Map();let deferredIndex=0,coveragePromise;
 const address=value=>socketAddress(value,baseUrl(base)),on=(emitter,event,callback)=>{emitter.on(event,callback);listeners.push([emitter,event,callback]);};
 const normalize=row=>{if(row.url){row.address=address(row.url);delete row.url;}if(row.nextUrl){row.nextAddress=address(row.nextUrl);delete row.nextUrl;}return row;};
 await page.context.addInitScript(nativeStartupState);
 on(page.raw,'response',response=>{const url=response.url(),parsed=new URL(url),kind=sourceUrl(url,baseUrl(base),'node_modules.@jellyfin.sdk.bundle.js')?'sdk':sourceUrl(url,baseUrl(base),'main.jellyfin.bundle.js')?'main':null;
  if(kind)deferredReads.push(()=>response.body().then(bytes=>evidence.sources.push({kind,url,status:response.status(),sha256:hash(bytes)})).catch(error=>evidence.captureErrors.push(String(error))));
  if(response.request().method()==='GET'&&/\/Users\/(?:[a-f0-9-]+|Me)$/i.test(parsed.pathname))reads.push(response.body().then(bytes=>{const bodyText=bytes.toString('utf8'),body=JSON.parse(bodyText);evidence.currentUsers.push({url,method:'GET',status:response.status(),userId:body.Id,at:Date.now(),bodySha256:hash(bytes),response:{bodyText}});}).catch(error=>evidence.captureErrors.push(String(error))));
 });
 if(page.rigEnvironment.engine==='webkit'){
  const delegate=page.raw._connection.toImpl(page.raw).delegate,regex='^'+new URL('web/node_modules.',base).href.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?:%40|@)jellyfin\\.sdk\\.bundle\\.js(?:\\?[^#]*)?$';
  const setup=session=>{if(!session||configured.has(session))return;configured.add(session);const sessionId=session.sessionId,scripts=new Map(),socketUrls=new Map(),scriptReads=new Map();
   const captureScript=(scriptId,url)=>{if(scriptReads.has(scriptId))return scriptReads.get(scriptId);const kind=sourceUrl(url,baseUrl(base),'node_modules.@jellyfin.sdk.bundle.js')?'sdk':sourceUrl(url,baseUrl(base),'main.jellyfin.bundle.js')?'main':null;if(!kind)return()=>Promise.reject(Error('Resolved native script URL is unavailable'));
    let pending;const read=()=>{if(pending)return pending;const command={sessionId,method:'Debugger.getScriptSource',params:{scriptId},url,startedAt:Date.now()},commandIndex=evidence.scriptCommands.push(command)-1;
     pending=session.send(command.method,command.params).then(response=>{command.response=response;command.completedAt=Date.now();if(typeof response.scriptSource!=='string')throw Error('Native resolved script source unavailable');const row={kind,sessionId,scriptId,url,sha256:hash(response.scriptSource),bytes:Buffer.byteLength(response.scriptSource),commandIndex};evidence.scripts.push(row);return row;}).catch(error=>{command.completedAt=Date.now();command.error=String(error);evidence.captureErrors.push(String(error));return null;});return pending;};scriptReads.set(scriptId,read);deferredReads.push(read);return read;};
   const bindLocation=location=>{const existing=locations.get(sessionId);if(existing?.scriptId===location.scriptId&&existing.lineNumber===location.lineNumber&&existing.columnNumber===location.columnNumber)return;
    const bound={...location,url:scripts.get(location.scriptId)};locations.set(sessionId,bound);
    const read=captureScript(location.scriptId,bound.url);deferredReads.push(()=>read().then(row=>{if(row)bound.sourceSha256=row.sha256;}).catch(error=>evidence.captureErrors.push(String(error))));};
   on(session,'Debugger.scriptParsed',row=>{scripts.set(row.scriptId,row.url);if(sourceUrl(row.url,baseUrl(base),'node_modules.@jellyfin.sdk.bundle.js')||sourceUrl(row.url,baseUrl(base),'main.jellyfin.bundle.js'))captureScript(row.scriptId,row.url);});on(session,'Debugger.breakpointResolved',row=>bindLocation(row.location));
   on(session,'Debugger.paused',()=>{evidence.pauseCount++;session.send('Debugger.resume').catch(error=>evidence.captureErrors.push(String(error)));});
   on(session,'Debugger.didSampleProbe',event=>{try{const row=normalize(JSON.parse(event.sample.payload.value));evidence.probes.push({...row,probeId:event.sample.probeId,sessionId,location:locations.get(sessionId)});}catch(error){evidence.captureErrors.push(String(error));}});
   on(session,'Network.webSocketCreated',event=>{socketUrls.set(event.requestId,address(event.url));evidence.socketEvents.push({kind:'created',sessionId,requestId:event.requestId,at:Date.now(),address:socketUrls.get(event.requestId)});});
   on(session,'Network.webSocketWillSendHandshakeRequest',row=>evidence.socketEvents.push({kind:'willSend',sessionId,requestId:row.requestId,at:Date.now(),nativeTimestamp:row.timestamp,wallTime:row.walltime}));
   for(const [event,kind]of [['Network.webSocketHandshakeResponseReceived','handshake'],['Network.webSocketFrameError','error'],['Network.webSocketClosed','closed']])on(session,event,row=>evidence.socketEvents.push({kind,sessionId,requestId:row.requestId,at:Date.now(),nativeTimestamp:row.timestamp,status:row.response?.status,errorText:row.errorMessage}));
   on(session,'Network.webSocketFrameReceived',row=>{let messageType;try{messageType=JSON.parse(row.response.payloadData).MessageType;}catch{}evidence.socketEvents.push({kind:'frame',sessionId,requestId:row.requestId,at:Date.now(),nativeTimestamp:row.timestamp,opcode:row.response.opcode,payloadData:row.response.opcode===8?row.response.payloadData:undefined,messageType});});
   reads.push((async()=>{await session.send('Debugger.enable');await session.send('Debugger.setBreakpointsActive',{active:true});const result=await session.send('Debugger.setBreakpointByUrl',{urlRegex:regex,lineNumber,columnNumber,options:{autoContinue:true,actions:[{type:'probe',id:PINS.probeId,data:'JSON.stringify(window.__vfNativeStartup.snapshot(this,this.socket,e,new Error().stack))'}]}});if(result.locations?.length===1)bindLocation(result.locations[0]);else if(result.locations?.length>1)evidence.captureErrors.push('Native updateUrl breakpoint resolved ambiguously');})().catch(error=>evidence.captureErrors.push(String(error))));
  };
  const update=()=>{setup(delegate._session);setup(delegate._provisionalPage?._session);for(const frame of delegate._targetIdToFrameSession.values())setup(frame._session);};update();on(delegate._pageProxySession,'Target.targetCreated',update);on(page.raw,'framenavigated',update);
 }
 await Promise.allSettled(reads);
 const hasPotential=()=>{const start=evidence.context.startedAt,end=start+PINS.startupMs,bootstrap=page.nativeSessionBootstrap,actor={expectedUserId:bootstrap?.userId,expectedServerId:bootstrap?.serverId};return evidence.probes.some(probe=>probe.readyState===0&&probe.sameCurrentWrapper===true&&sameActor(probe,actor)&&probe.address?.tokenSha256===bootstrap?.tokenSha256&&probe.at>=start&&probe.at<=end&&evidence.socketEvents.some(error=>{if(error.kind!=='error'||error.errorText!==ERROR||error.sessionId!==probe.sessionId)return false;const clock=nativeClock(evidence.socketEvents,probe.sessionId),created=only(evidence.socketEvents,row=>row.kind==='created'&&row.sessionId===error.sessionId&&row.requestId===error.requestId);return clock&&created?.address?.urlSha256===probe.address?.urlSha256&&clock(error)>=probe.at-1&&clock(error)<=probe.at+500&&clock(error)<=end;}));};
 const withinDeadline=async action=>{const remaining=evidence.context.startedAt+PINS.startupMs-Date.now();if(!Number.isFinite(remaining)||remaining<=0)throw Error('Native deferred source capture exceeded original startup deadline');let timer;try{return await Promise.race([action(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Native deferred source capture exceeded original startup deadline')),remaining);})]);}finally{clearTimeout(timer);}};
 const completeCoverage=()=>coveragePromise||(coveragePromise=(async()=>{
  const deadline=evidence.context.startedAt+PINS.startupMs;
  // Only an observed native CONNECTING replacement plus native error can use
  // this annotation. Other startups return immediately and remain strict.
  if(!hasPotential())return evidence;
  if(!Number.isFinite(deadline))throw Error('Native startup observation has no initial deadline');
  const coverage=evidence.coverage={startedAt:evidence.context.startedAt,commands:[]};
  while(Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,Math.min(100,deadline-Date.now())));
  for(const session of configured){if(!evidence.scripts.some(row=>row.sessionId===session.sessionId))continue;
   const command={sessionId:session.sessionId,method:'Runtime.evaluate',params:{expression:FINAL_EXPRESSION,returnByValue:true},startedAt:Date.now()};coverage.commands.push(command);
   let timer;try{command.response=await Promise.race([session.send(command.method,command.params),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Native startup final command barrier timed out')),Math.max(1,deadline+1000-Date.now()));})]);}catch(error){command.error=String(error);evidence.captureErrors.push(String(error));}finally{clearTimeout(timer);command.completedAt=Date.now();}
  }
  coverage.completedAt=Date.now();if(coverage.completedAt>deadline+1000)evidence.captureErrors.push('Native startup observation barrier exceeded deadline');return evidence;
 })());
 return{evidence,hasPotential,start(){if(!Number.isFinite(evidence.context.startedAt))evidence.context.startedAt=Date.now();},completeCoverage,async completeInitial(){for(let index=0;index<3;index++){const count=reads.length;await withinDeadline(()=>Promise.allSettled(reads));if(count===reads.length)break;}
  // Read the retained original responses and executing script IDs only after
  // native bootstrap; large source transfers must not precede the race probe.
  for(let index=0;index<3&&deferredIndex<deferredReads.length;index++){const batch=deferredReads.slice(deferredIndex);deferredIndex=deferredReads.length;await withinDeadline(()=>Promise.allSettled(batch.map(read=>read())));}
  if(deferredIndex<deferredReads.length)evidence.captureErrors.push('Native deferred source capture did not settle');const bootstrap=page.nativeSessionBootstrap;evidence.authentication=bootstrap?.authenticationSource;evidence.nativeIdentity=bootstrap?.nativeIdentity;
  evidence.context.expectedUserId=bootstrap?.userId;evidence.context.expectedServerId=bootstrap?.serverId;evidence.context.tokenSha256=bootstrap?.tokenSha256;
  const state=await withinDeadline(()=>page.raw.evaluate(()=>({timeOrigin:performance.timeOrigin,rows:window.__vfNativeStartup?[...window.__vfNativeStartup.rows,window.__vfNativeStartup.snapshot()]:[]})));evidence.context.timeOrigin=state.timeOrigin;evidence.snapshots=state.rows.map(row=>normalize({...row}));return evidence;
 },stop(){for(const [emitter,event,callback]of listeners)emitter.removeListener(event,callback);}};
}

module.exports={PINS,FINAL_EXPRESSION,qualifyStartupReplacements,attachStartupReplacementObserver};
