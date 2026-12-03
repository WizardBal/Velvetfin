/* Host-retained, unsliced session evidence. Only independently joined indices
 * can carry the exact native startup annotation; every raw row is retained. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const native=require('./native-session');
const startup=require('./native-startup-context');
const rules=require('./native-warning-allowlist.json');
const httpAvailability=require('./availability-faults'),socketAvailability=require('./availability-websocket');
const clone=value=>JSON.parse(JSON.stringify(value));
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
function freeze(value){if(value&&typeof value==='object'){for(const part of Object.values(value))freeze(part);Object.freeze(value);}return value;}
function warning(entry){return entry?.type==='warning'&&rules.some(rule=>!rule.during&&new RegExp(rule.message).test(entry.text||'')&&new RegExp(rule.source).test(entry.url||''));}
function unexpected(raw,{allowAvailability=true,nativeHlsObservation=null,runtimeVersion=null,authQualification=null}={}){
 const eligible=startup.qualifiedSnapshot(raw);
 for(const row of authQualification?.startup||[]){eligible.consoleIndices.add(row.consoleIndex);eligible.socketErrorIndices.add(row.socketIndex+':'+row.errorIndex);}for(const row of authQualification?.logout||[])eligible.consoleIndices.add(row.consoleIndex);const authHttp=new Set((authQualification?.logout||[]).map(row=>row.httpIndex));
 const hls=nativeHlsObservation?.rawDiagnostics===raw?require('./native-hls-qualification').qualification(nativeHlsObservation,runtimeVersion):null;
 if(hls){eligible.consoleIndices.add(hls.consoleIndex);if(hls.startupStall)eligible.consoleIndices.add(hls.startupStall.consoleIndex);}
 const valid=(values,helper)=>(Array.isArray(values)?values:[]).filter(proof=>{try{return helper.errors(proof).length===0;}catch{return false;}});
 const context={console:raw.console||[],sockets:raw.sockets||[],requests:raw.requests||[],badResponses:raw.badResponses||[],expectedAvailabilityFaults:valid(raw.availabilityFaults,httpAvailability),expectedAvailabilitySocketFaults:valid(raw.availabilitySocketFaults,socketAvailability)};
 const permitted=entry=>{if(!allowAvailability)return false;try{return httpAvailability.expected(context,entry)||socketAvailability.expected(context,entry);}catch{return false;}};
 return[].concat((raw.console||[]).filter((row,index)=>row.type==='error'&&!eligible.consoleIndices.has(index)&&!permitted(row)||row.type==='warning'&&!warning(row)).map(entry=>({kind:'console',entry})),(raw.exceptions||[]).map(entry=>({kind:'exception',entry})),(raw.badResponses||[]).filter((row,index)=>!authHttp.has(index)&&!permitted(row)).map(entry=>({kind:'HTTP',entry})),(raw.unhandledRejections||[]).map(entry=>({kind:'unhandled-rejection',entry})),(raw.handshakes||[]).filter(row=>row.status>=400&&!permitted(row)).map(entry=>({kind:'WebSocket-handshake',entry})),(raw.sockets||[]).flatMap((row,index)=>(row.errors||[]).flatMap((entry,errorIndex)=>eligible.socketErrorIndices.has(index+':'+errorIndex)||permitted(row)?[]:[{kind:'WebSocket-error',entry,socketIndex:index,errorIndex}])),(raw.captureErrors||[]).concat(eligible.problems).map(entry=>({kind:'capture-failure',entry})));
}
function reportUnhandled(){
 const pending=new Set();window.__vfSessionDiagnosticPending=pending;
 addEventListener('unhandledrejection',event=>{let reason;try{const value=event.reason;reason=value instanceof Error?{name:value.name,message:value.message,stack:value.stack}:typeof value==='object'?JSON.parse(JSON.stringify(value)):String(value);}catch{reason=String(event.reason);}const delivery=window.__vfReportSessionUnhandled({at:Date.now(),url:location.href,timeOrigin:performance.timeOrigin,reason});pending.add(delivery);delivery.then(()=>pending.delete(delivery),()=>pending.delete(delivery));});
}
async function install(page,{kind,output,prefix,startedAt=Date.now(),captureNativeAuth=false,captureNativeHls=false,captureNativeClose=false}={}){
 if(!['interactive-login','authenticated-native-resume'].includes(kind))throw Error('Explicit initial session kind required');
 page.nativeAuthEvidenceEnabled=!!captureNativeAuth;
 page.nativeAuthArtifactOutput=captureNativeAuth?output:null;
 const ledger=[],authResponses=[],currentUsers=[],authRequests=[],authSockets=[],pendingAuth=new Set(),captureErrors=[],inputs=[__filename,require.resolve('./native-session'),require.resolve('./native-startup-context'),require.resolve('./native-startup-replacement'),require.resolve('./native-auth-observer'),require.resolve('./native-auth-transition'),require.resolve('./native-auth-audit'),require.resolve('./native-probe-auth'),require.resolve('./playwright'),require.resolve('./run'),require.resolve('./program'),require.resolve('./native-warning-allowlist.json'),require.resolve('./availability-faults'),require.resolve('./availability-websocket')].map(file=>({path:file,sha256:hash(fs.readFileSync(file))}));let setup,setupArtifact;
 let hlsCdp=null,hlsCdpError=null;if(captureNativeHls){for(const file of [require.resolve('./native-hls-observer'),require.resolve('./native-hls-cdp'),require.resolve('./cdp'),require.resolve('./native-hls-proof'),require.resolve('./native-hls-assemble'),require.resolve('./native-hls-qualification'),require.resolve('./playback')])inputs.push({path:file,sha256:hash(fs.readFileSync(file))});await require('./native-hls-observer').attach(page);try{hlsCdp=await require('./native-hls-cdp').attach(page);}catch(error){hlsCdpError=String(error.stack||error);}}
 await startup.begin(page);
 if(captureNativeClose){for(const file of [require.resolve('./native-socket-close-observer'),require.resolve('./native-socket-close-browser')])inputs.push({path:file,sha256:hash(fs.readFileSync(file))});}
 let authObserver=null,authObserverError=null;if(captureNativeAuth)try{authObserver=await require('./native-auth-observer').attach(page,{output,captureClose:captureNativeClose});}catch(error){authObserverError=String(error);}
 page.availabilityFaults ||= [];
 await page.context.exposeBinding('__vfReportSessionUnhandled',({frame},entry)=>{ledger.push({...clone(entry),receivedAt:Date.now(),frameUrl:frame.url()});});
 await page.context.addInitScript(reportUnhandled);
 const onResponse=response=>{
  const request=response.request(),responseUrl=new URL(response.url());
  if(captureNativeAuth&&request.method()==='GET'&&response.status()===200&&/\/users\/(?:me|[a-f0-9-]{32,36})$/i.test(responseUrl.pathname)){
   const task=(async()=>{const bytes=await response.body(),row={requestGuid:request._guid,url:responseUrl.origin+responseUrl.pathname,status:response.status(),at:Date.now(),sha256:hash(bytes),byteLength:bytes.length};if(output){const name=prefix+'-current-user-'+row.sha256+'.bin';fs.writeFileSync(path.join(output,name),bytes);row.bodyArtifact={path:name,sha256:row.sha256,byteLength:bytes.length};}try{row.userId=JSON.parse(bytes.toString('utf8')).Id;}catch{row.parseError='Current-user response is not JSON';}currentUsers.push(row);})().catch(error=>currentUsers.push({captureError:String(error)}));pendingAuth.add(task);task.finally(()=>pendingAuth.delete(task));
  }
  if((!captureNativeAuth&&kind!=='interactive-login')||response.request().method()!=='POST'||!new URL(response.url()).pathname.toLowerCase().endsWith('/users/authenticatebyname'))return;
  const task=(async()=>{const bytes=await response.body(),entry={endpoint:'Users/AuthenticateByName',actualUrl:response.url(),status:response.status(),at:Date.now(),byteLength:bytes.length,sha256:hash(bytes)};let body;try{body=JSON.parse(bytes.toString('utf8'));}catch{entry.parseError='Native authentication response is not JSON';}if(output){fs.mkdirSync(output,{recursive:true});const name=prefix+'-browser-auth-'+authResponses.length+'-'+entry.sha256+'.bin';fs.writeFileSync(path.join(output,name),bytes);entry.bodyArtifact={path:name,sha256:entry.sha256,byteLength:bytes.length};}if(body){entry.fields={userId:body.User?.Id,serverId:body.ServerId,tokenSha256:body.AccessToken?hash(Buffer.from(body.AccessToken)):null};entry.actualBodyKeys=Object.keys(body);entry.userIdField='User.Id';entry.serverIdField='ServerId';}authResponses.push(entry);})().catch(error=>authResponses.push({endpoint:'Users/AuthenticateByName',captureError:String(error)}));pendingAuth.add(task);task.finally(()=>pendingAuth.delete(task));
 };
 const onRequest=request=>{
  if(!captureNativeAuth)return;
  const url=new URL(request.url()),{isAuthenticationPath,headerEvidence,emptyTokenDevice}=require('./native-auth-observer');
  if(!isAuthenticationPath(url.pathname))return;
  const at=Date.now(),queryParameters=[...url.searchParams].map(([name,value])=>({name,sha256:hash(Buffer.from(value))})),task=(async()=>{const headers=await request.allHeaders(),tokens=[];for(const [name,value] of Object.entries(headers)){if(/^(x-emby-token|x-mediabrowser-token)$/i.test(name)&&value)tokens.push({header:name.toLowerCase(),sha256:hash(Buffer.from(value))});if(/^(authorization|x-emby-authorization|x-mediabrowser-authorization)$/i.test(name)){const matches=[...String(value).matchAll(/(?:^|[,\s])token\s*=\s*"([^"]+)"/gi)];if(matches.length===1)tokens.push({header:name.toLowerCase(),sha256:hash(Buffer.from(matches[0][1]))});}}
   const emptyDevice=url.pathname.endsWith('/SyncPlay/List')?emptyTokenDevice(headers):undefined;
   const safe=headerEvidence(headers);authRequests.push({requestGuid:request._guid,method:request.method(),url:url.origin+url.pathname,at,tokens,queryParameters,...safe,...(emptyDevice?{emptyTokenDeviceIdSha256:emptyDevice}:{})});})().catch(error=>captureErrors.push({at:Date.now(),phase:'auth-request-headers',message:String(error)}));pendingAuth.add(task);task.finally(()=>pendingAuth.delete(task));
 };
 const onSocket=socket=>{if(!captureNativeAuth)return;const url=new URL(socket.url()),tokens=[];for(const [name,value] of url.searchParams)if(/^(api_?key|token|access_token)$/i.test(name)&&value)tokens.push({parameter:name.toLowerCase(),sha256:hash(Buffer.from(value))});authSockets.push({url:url.origin+url.pathname,playwrightGuid:socket._guid,at:Date.now(),tokens});};
 page.raw.on('websocket',onSocket);
 page.raw.on('request',onRequest);
 page.raw.on('response',onResponse);
 if(kind==='interactive-login'&&page.rigEnvironment?.engine==='chromium'){
  const session=await page.context.newCDPSession(page.raw),urls=new Map();page.bootstrapObserver=session;page.bootstrapHandshakes=[];
  session.on('Network.webSocketCreated',event=>urls.set(event.requestId,event.url));session.on('Network.webSocketHandshakeResponseReceived',event=>page.bootstrapHandshakes.push({url:urls.get(event.requestId)||event.response.url,status:event.response.status,at:Date.now()}));await session.send('Network.enable');
 }
 async function flush(){let timer;try{await Promise.race([(async()=>{await Promise.allSettled([...pendingAuth]);if(authObserver)await authObserver.flush();if(!page.raw.isClosed())for(const frame of page.raw.frames())await frame.evaluate(()=>Promise.allSettled([...window.__vfSessionDiagnosticPending||[]])).catch(error=>captureErrors.push({at:Date.now(),phase:'frame-ledger-flush',message:String(error)}));})(),new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('Diagnostic delivery flush exceeded five real seconds')),5000))]);}catch(error){captureErrors.push({at:Date.now(),phase:'ledger-flush',message:String(error)});}finally{clearTimeout(timer);}}
 function raw(){const proof=startup.snapshot(page);return freeze(clone({console:page.console,exceptions:page.exceptions,badResponses:page.badResponses,unhandledRejections:ledger,requests:page.requests,failedRequests:page.failedRequests||[],sockets:page.sockets,handshakes:page.bootstrapHandshakes||[],availabilityFaults:[...page.availabilityFaults,...page.expectedAvailabilityFaults||[]],expectedAvailabilityFaults:page.expectedAvailabilityFaults||[],availabilitySocketFaults:[...page.availabilitySocketFaults||[],...page.expectedAvailabilitySocketFaults||[]],authenticationResponses:authResponses,authenticationCurrentUsers:currentUsers,authenticationRequests:authRequests,authenticationSockets:authSockets,authenticationActions:page.nativeAuthenticationActions||[],nativeAuthTrace:authObserver?.trace||null,nativeAuthTraceError:authObserverError,captureErrors:[...captureErrors,...startup.captureErrors(page),...(authObserver?.trace.closeCapture?.errors||[])],...(proof?{nativeStartup:proof}:{})}));}
 async function verify(expectedUserId){
  await flush();
  if(kind==='interactive-login'){
   const response=authResponses.find(row=>row.status===200&&row.fields?.userId&&row.fields?.serverId&&row.fields?.tokenSha256);if(!response)throw Error('No actual successful interactive browser authentication response bytes/identity');if(norm(response.fields.userId)!==norm(expectedUserId))throw Error('Interactive browser authentication returned another fixture identity');
   page.nativeExpectedSession={userId:response.fields.userId,serverId:response.fields.serverId};page.nativeSessionBootstrap={kind:'real interactive browser username/password authentication',userId:response.fields.userId,serverId:response.fields.serverId,tokenSha256:response.fields.tokenSha256,authenticationSource:{...response,userIdField:'User.Id',serverIdField:'ServerId'}};
  }
  await native.verify(page);
  const end=Date.now()+45000;while(!page.sockets.some(socket=>!socket.closedAt&&!socket.errors.length&&socket.receivedFrames>0&&[...new URL(socket.url).searchParams.keys()].some(key=>/^(api_?key|token|access_token)$/i.test(key)))){if(Date.now()>end)throw Error('Initial native authenticated socket has no live received frame');await new Promise(resolve=>setTimeout(resolve,100));}
  page.nativeSessionBootstrap.liveSockets=clone(page.sockets.filter(socket=>!socket.closedAt&&!socket.errors.length&&socket.receivedFrames>0));page.nativeSessionBootstrap.handshakes=clone(page.bootstrapHandshakes||[]);
 }
 async function complete(error){
  if(setup)return setup;await flush();const diagnostics=raw(),bootstrap=clone(page.nativeSessionBootstrap||{}),identity={userId:bootstrap.nativeIdentity?.userId||bootstrap.userId,serverId:bootstrap.nativeIdentity?.serverId||bootstrap.serverId},authQualification=qualifyRaw(diagnostics,bootstrap),issues=unexpected(diagnostics,{allowAvailability:false,authQualification});if(error)issues.push({kind:'setup-failure',message:String(error.stack||error)});
  setup=freeze(clone({kind,startedAt,completedAt:Date.now(),passed:!error&&!issues.length&&bootstrap.verified===true,unexpected:issues,identity,bootstrap,producerInputs:inputs,authQualification,...diagnostics}));
  if(output){fs.mkdirSync(output,{recursive:true});const name=prefix+'-initial-setup.json',bytes=Buffer.from(JSON.stringify(setup,null,2)+'\n');fs.writeFileSync(path.join(output,name),bytes);setupArtifact=freeze({path:name,sha256:hash(bytes),byteLength:bytes.length});}return setup;
 }
 async function finish(){await flush();if(!setup)await complete(Error('Initial setup did not complete'));const diagnostics=raw(),result={setup,setupArtifact,rawDiagnostics:diagnostics,availabilityFaults:diagnostics.availabilityFaults};if(captureNativeHls)try{result.nativeHlsEvidence={captureEnabled:true,gateEnabled:false,observation:await require('./native-hls-observer').snapshot(page),cdp:hlsCdp?.snapshot?await hlsCdp.snapshot():hlsCdp,cdpError:hlsCdpError,inputClosure:inputs};}catch(error){result.nativeHlsEvidence={captureEnabled:true,gateEnabled:false,captureError:String(error.stack||error),inputClosure:inputs};}return result;}
 async function close(){page.raw.off('websocket',onSocket);page.raw.off('request',onRequest);page.raw.off('response',onResponse);if(authObserver)await authObserver.close();if(hlsCdp?.close)await hlsCdp.close();await native.detach(page);}
 function qualifyRaw(diagnostics,bootstrap=page.nativeSessionBootstrap,{accountSwitch}={}){if(!captureNativeAuth)return{startup:[],logout:[]};try{return require('./native-auth-transition').classify(diagnostics,bootstrap,{output,accountSwitch,summary:JSON.parse(fs.readFileSync(path.join(process.env.VELVETFIN_RIG_RUN,'run-summary.json'),'utf8'))});}catch{return{startup:[],logout:[]};}}
 async function qualify(){await flush();return qualifyRaw(raw());}
 const observer={kind,startedAt,verify,complete,finish,close,flush,raw,ledger,qualify,qualifyRaw};page.sessionDiagnostics=observer;return observer;
}
module.exports={install,reportUnhandled,unexpected,warning,freeze};
