/* Passive native-auth trace. This records evidence only; it never classifies errors. */
'use strict';
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const LOADED_SHA256=hash(fs.readFileSync(__filename));
const LOGOUT_SCRIPT='velvetfin-logout';
function isAuthenticationPath(pathname){
 return /\/(?:system\/(?:info|endpoint)|playback\/bitratetest|userviews|syncplay\/list|sessions\/logout|users\/authenticatebyname|users\/(?:me|[a-f0-9-]{32,36})|items\/[a-f0-9]{32}\/ancestors)$/i.test(pathname);
}
function isLogoutScript(url,base){
 return /^\?v=[a-f0-9]{12}$/.test(url.search)&&url.href===base.href+'web/velvetfin/velvetfin.js'+url.search;
}
function installedPlugin(run,summary){
 try{
  const directory=fs.realpathSync(run);
  if(fs.realpathSync(summary.runDirectory)!==directory||!/^run-\d+$/.test(path.basename(directory))||
     path.basename(path.dirname(directory)).toLowerCase()!=='velvetfin-rig'||!/^\d+(?:\.\d+){3}$/.test(summary.pluginVersion))return null;
  const dll=path.join(directory,'plugins','Velvetfin_'+summary.pluginVersion,'Jellyfin.Plugin.Velvetfin.dll');
  if(fs.realpathSync(dll)!==dll)return null;
  const bytes=fs.readFileSync(dll);
  return hash(bytes)===summary.pluginDllSha256?bytes:null;
 }catch{return null;}
}
function headerEvidence(headers){
 const entries=Object.entries(headers||{}),found=entries.filter(([name])=>/^(?:authorization|x-emby-authorization|x-mediabrowser-authorization|x-emby-token|x-mediabrowser-token)$/i.test(name));
 if(found.length!==1||found[0][0].toLowerCase()!=='authorization'||typeof found[0][1]!=='string')return {};
 const value=found[0][1];
 const field=name=>{const marker=new RegExp('(?:^|[,\\s])'+name+'\\s*=','gi'),matches=[...value.matchAll(marker)];if(matches.length!==1)return null;const tail=value.slice(matches[0].index+matches[0][0].length),quoted=tail.match(/^\s*"([^"\r\n]+)"(?=\s*(?:,|$))/);return quoted?quoted[1]:null;};
 const device=field('deviceid'),token=field('token');if(!device||!token)return {};
 return {headerSha256:{authorization:hash(Buffer.from(value))},deviceIdSha256:hash(Buffer.from(device)),tokens:[{header:'authorization',sha256:hash(Buffer.from(token))}]};
}
function emptyTokenDevice(headers){
 const fields=Object.entries(headers||{}).filter(([name])=>/^(?:cookie|authorization|x-emby-authorization|x-mediabrowser-authorization|x-emby-token|x-mediabrowser-token)$/i.test(name));
 if(fields.length!==1||fields[0][0].toLowerCase()!=='authorization'||typeof fields[0][1]!=='string')return;
 const envelope=fields[0][1].match(/^MediaBrowser Client="[^"\r\n]+", Device="[^"\r\n]+", DeviceId="([^"\r\n]+)", Version="[^"\r\n]+", Token=""$/);
 return envelope?hash(Buffer.from(envelope[1])):undefined;
}
async function attach(page,{output,captureClose=false}={}){
 if(page.rigEnvironment?.engine!=='chromium')return null;
 if(hash(fs.readFileSync(__filename))!==LOADED_SHA256)throw Error('Loaded native auth observer source changed');
 if(!output)throw Error('Native auth capture requires an owned artifact directory');fs.mkdirSync(output,{recursive:true});
 const persist=bytes=>{const digest=hash(bytes),name='native-auth-bytes-'+digest+'.bin',file=path.join(output,name);if(fs.existsSync(file)){if(hash(fs.readFileSync(file))!==digest)throw Error('Existing native auth artifact hash mismatch');}else fs.writeFileSync(file,bytes,{flag:'wx'});return{path:name,sha256:digest,byteLength:bytes.length};};
 const run=process.env.VELVETFIN_RIG_RUN;
 const summary=JSON.parse(fs.readFileSync(path.join(run,'run-summary.json'),'utf8')),base=new URL(`http://127.0.0.1:${summary.port}${summary.baseUrl}/`),profile=summary.nativeWebProfile;
 if(!Array.isArray(profile?.files))throw Error('Owned native webroot manifest is missing');
 const nativeFiles=new Set(profile.files.filter(row=>typeof row.path==='string'&&/^[^/\\]+\.js$/.test(row.path)).map(row=>row.path));
 const instrumentation=page.trustedInstrumentationSources?.[0];
 if(!instrumentation||instrumentation.url!=='velvetfin-test-instrumentation://metrics/init.js'||typeof instrumentation.source!=='string'||hash(Buffer.from(instrumentation.source))!==instrumentation.sha256)throw Error('Exact installed test instrumentation is unavailable');
 const instrumentationSourceArtifact=persist(Buffer.from(instrumentation.source));
 const session=await page.context.newCDPSession(page.raw),tasks=new Set(),trace={schema:'native-auth-cdp/v2',sourceProof:'script-parsed-sha256/v1',helper:{path:__filename,sha256:LOADED_SHA256},sessionId:session._guid,pageGuid:page.raw._guid,browserVersion:page.context.browser()?.version()||null,contexts:[],contextEvents:[],frameNavigations:[],documentRequests:[],requests:[],responses:[],sourceResponses:[],sockets:[],scripts:[],sources:[],commands:[],errors:[]};
 const parents=require('./native-body').createAsyncParentReader(session);
 trace.instrumentation={url:instrumentation.url,sha256:instrumentation.sha256,sourceArtifact:instrumentationSourceArtifact,settings:instrumentation.settings,creator:instrumentation.creator,transport:instrumentation.transport};
 const closeModule=captureClose?require('./native-socket-close-observer'):null,closeSource=closeModule?.source();
 if(captureClose)trace.closeCapture={schema:'native-close-call/v1',creator:{path:require.resolve('./native-socket-close-observer'),sha256:closeModule.loadedSha256},browserSource:{path:closeModule.browserPath,sha256:closeModule.browserLoaded},sourceSha256:hash(Buffer.from(closeSource)),sourceArtifact:persist(Buffer.from(closeSource)),url:'velvetfin-test-instrumentation://native-socket-close/init.js',calls:[],scripts:[],commands:[],errors:[]};
 const track=(promise,phase)=>{const task=promise.catch(error=>trace.errors.push({phase,message:String(error)})).finally(()=>tasks.delete(task));tasks.add(task);};
 const sourceKind=url=>{try{if(url===instrumentation.url)return 'instrumentation';const parsed=new URL(url);if(isLogoutScript(parsed,base))return LOGOUT_SCRIPT;if(parsed.origin!==base.origin||parsed.hash)return null;const p=decodeURIComponent(parsed.pathname),prefix=base.pathname+'web/';if(!p.startsWith(prefix))return null;const name=p.slice(prefix.length);if(!nativeFiles.has(name))return null;return name==='node_modules.@jellyfin.sdk.bundle.js'?'sdk':name==='node_modules.axios.bundle.js'?'axios':name==='main.jellyfin.bundle.js'?'main':'native:'+name;}catch{return null;}};
 const trackSource=(promise,kind,row,phase)=>track(kind===LOGOUT_SCRIPT?promise.catch(error=>{row.error=String(error);}):promise,phase);
 const parsedSource=event=>({sessionId:session._guid,scriptId:event.scriptId,url:event.url,
  executionContextId:event.executionContextId,at:Date.now(),sha256:event.hash,
  scriptParsed:{hash:event.hash,startLine:event.startLine,startColumn:event.startColumn,
   endLine:event.endLine,endColumn:event.endColumn,...(event.length===undefined?{}:{length:event.length}),
   ...(event.isLiveEdit===undefined?{}:{isLiveEdit:event.isLiveEdit})}});
 const relevant=url=>{try{return isAuthenticationPath(new URL(url).pathname);}catch{return false;}};
 async function resolveParents(stack,row,seen=new Set(),depth=0){
  if(!stack)return;
  if(depth>=64)throw Error('Native auth stack exceeded depth limit');
  if(stack.parent)return resolveParents(stack.parent,row,seen,depth+1);
  if(!stack.parentId)return;
  const stackTraceId=structuredClone(stack.parentId),key=JSON.stringify(stackTraceId);
  if(seen.has(key))throw Error('Repeated native auth parent ID');
  seen.add(key);
  const reply=await parents.read(stackTraceId,row);
  row.parentReads.push({method:reply.method,params:{stackTraceId:structuredClone(reply.stackTraceId)},response:structuredClone(reply.response)});
  stack.parent=structuredClone(reply.stackTrace);
  await resolveParents(stack.parent,row,seen,depth+1);
 }
 function stackProof(row){row.resolvedInitiator=structuredClone(row.initiator||{});row.parentReads=[];if(row.resolvedInitiator.stack)track(resolveParents(row.resolvedInitiator.stack,row),'async-parent');}
 session.on('Runtime.executionContextCreated',event=>trace.contexts.push({id:event.context.id,uniqueId:event.context.uniqueId,origin:event.context.origin,auxData:event.context.auxData,at:Date.now()}));
 session.on('Runtime.executionContextDestroyed',event=>trace.contextEvents.push({kind:'destroyed',executionContextId:event.executionContextId,executionContextUniqueId:event.executionContextUniqueId,at:Date.now()}));
 session.on('Runtime.executionContextsCleared',()=>trace.contextEvents.push({kind:'cleared',at:Date.now()}));
 if(captureClose){
  session.on('Runtime.bindingCalled',event=>{if(event.name!=='__vfNativeCloseCapture')return;try{trace.closeCapture.calls.push(closeModule.sanitize(event.payload,event.executionContextId));}catch{trace.closeCapture.errors.push({phase:'binding-payload',at:Date.now(),message:'Malformed close target, context, stack or state'});}});
  session.on('Debugger.scriptParsed',event=>{
   if(event.url===trace.closeCapture.url)trace.closeCapture.scripts.push(parsedSource(event));
  });
 }
 session.on('Page.frameNavigated',event=>trace.frameNavigations.push({frameId:event.frame.id,loaderId:event.frame.loaderId,parentId:event.frame.parentId,url:event.frame.url,at:Date.now()}));
 session.on('Debugger.scriptParsed',event=>{
  const kind=sourceKind(event.url);
  if(kind)trace.scripts.push({kind,...parsedSource(event)});
 });
 session.on('Network.requestWillBeSent',event=>{if(event.type==='Document'){const u=new URL(event.request.url);trace.documentRequests.push({requestId:event.requestId,loaderId:event.loaderId,frameId:event.frameId,url:u.origin+u.pathname,method:event.request.method,timestamp:event.timestamp,wallTime:event.wallTime,at:Date.now()});}if(!relevant(event.request.url))return;const u=new URL(event.request.url),queryParameters=[...u.searchParams].map(([name,value])=>({name,sha256:hash(Buffer.from(value))})),row={requestId:event.requestId,loaderId:event.loaderId,frameId:event.frameId,url:u.origin+u.pathname,method:event.request.method,timestamp:event.timestamp,wallTime:event.wallTime,at:Date.now(),queryParameters,...headerEvidence(event.request.headers),initiator:event.initiator};
  if(u.pathname.endsWith('/SyncPlay/List')){const device=emptyTokenDevice(event.request.headers);if(device)row.emptyTokenDeviceIdSha256=device;}
  trace.requests.push(row);stackProof(row);});
 session.on('Network.responseReceived',event=>{if(sourceKind(event.response.url))trace.sourceResponses.push({requestId:event.requestId,loaderId:event.loaderId,frameId:event.frameId,url:event.response.url,status:event.response.status,timestamp:event.timestamp,at:Date.now()});if(!relevant(event.response.url))return;const u=new URL(event.response.url);trace.responses.push({requestId:event.requestId,loaderId:event.loaderId,frameId:event.frameId,url:u.origin+u.pathname,status:event.response.status,timestamp:event.timestamp});});
 session.on('Network.webSocketCreated',event=>{const u=new URL(event.url),tokens=[];for(const [name,value] of u.searchParams)if(/^(api_?key|token|access_token)$/i.test(name)&&value)tokens.push({parameter:name.toLowerCase(),sha256:hash(Buffer.from(value))});const row={kind:'created',requestId:event.requestId,url:u.origin+u.pathname,tokens,initiator:event.initiator,at:Date.now()};trace.sockets.push(row);stackProof(row);});
 for(const [eventName,kind] of [['Network.webSocketWillSendHandshakeRequest','willSend'],['Network.webSocketHandshakeResponseReceived','handshake'],['Network.webSocketFrameReceived','frame'],['Network.webSocketFrameError','error'],['Network.webSocketClosed','closed']])session.on(eventName,event=>trace.sockets.push({kind,requestId:event.requestId,timestamp:event.timestamp,wallTime:event.wallTime,status:event.response?.status,errorMessage:event.errorMessage,opcode:event.response?.opcode,payloadData:kind==='frame'?event.response?.payloadData:undefined,at:Date.now()}));
 let recordedPlugin=false;
 const onResponse=response=>{
  const kind=sourceKind(response.url());if(!kind)return;
  const row={kind,url:response.url(),status:response.status(),at:Date.now(),requestGuid:response.request()._guid};
  try{row.nativeRequestId=require('./native-body').requestIdOf(response);}catch(error){row.requestIdentityError=String(error);}
  trace.sources.push(row);
  trackSource(response.body().then(bytes=>{
   row.sha256=hash(bytes);row.bodyArtifact=persist(bytes);row.bytes=bytes.length;
   if(kind===LOGOUT_SCRIPT&&row.status===200&&!recordedPlugin){
    recordedPlugin=true;
    const dll=installedPlugin(run,summary);
    if(dll)trace.installedPlugin=persist(dll);
   }
  }),kind,row,'source-response');
 };page.raw.on('response',onResponse);
 for(const [method,params] of [['Runtime.enable',{}],['Debugger.enable',{}],['Debugger.setAsyncCallStackDepth',{maxDepth:32}],['Page.enable',{}],['Network.enable',{}]]){const command={method,sessionId:session._guid,params,startedAt:Date.now()};trace.commands.push(command);try{command.response=await session.send(method,params);command.completedAt=Date.now();}catch(error){command.error=String(error);trace.errors.push({phase:method,message:String(error)});}}
 if(captureClose)for(const [method,params] of [['Runtime.addBinding',{name:'__vfNativeCloseCapture'}],['Page.addScriptToEvaluateOnNewDocument',{source:closeSource}]]){const command={method,sessionId:session._guid,params,startedAt:Date.now()};trace.closeCapture.commands.push(command);try{command.response=await session.send(method,params);command.completedAt=Date.now();}catch{command.error='Close observer installation failed';trace.closeCapture.errors.push({phase:method,at:Date.now(),message:'Close observer installation failed'});}}
 return{trace,async flush(){await Promise.allSettled([...tasks]);},async close(){page.raw.off('response',onResponse);await Promise.allSettled([...tasks]);parents.clear();await session.detach();}};
}
module.exports={attach,headerEvidence,emptyTokenDevice,isAuthenticationPath,isLogoutScript,LOGOUT_SCRIPT};
