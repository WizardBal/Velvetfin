/* Owned metadata and exact-snapshot startup annotations. No raw row is removed. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const startup=require('./native-startup-replacement');
const states=new WeakMap(),hash=value=>crypto.createHash('sha256').update(value).digest('hex'),clone=value=>JSON.parse(JSON.stringify(value));
const names={sdk:'node_modules.@jellyfin.sdk.bundle.js',main:'main.jellyfin.bundle.js'},norm=value=>typeof value==='string'?value.replace(/-/g,'').toLowerCase():'';
const rootPath=()=>path.resolve(process.env.VELVETFIN_WORKSPACE_ROOT||path.join(__dirname,'../../../..'));
const key=page=>page.raw||page;
const need=(value,message)=>{if(!value)throw Error(message);};
const readJson=file=>{const bytes=fs.readFileSync(file);return{bytes,value:JSON.parse(bytes),sha256:hash(bytes)};};
const critical=['runtimeVersion','runtime','runDirectory','port','baseUrl','pluginVersion','pluginDllSha256','pluginZipSha256'];
function metadata({root=rootPath(),runDirectory=process.env.VELVETFIN_RIG_RUN,engine,browserVersion,base}={}){
 if(engine!==startup.PINS.engine||!runDirectory)return null;
 root=path.resolve(root);const directory=path.resolve(runDirectory),summaryInput=readJson(path.join(directory,'run-summary.json')),summary=summaryInput.value;
 if(summary.runtimeVersion!==startup.PINS.serverVersion)return null;
 need(path.resolve(summary.runDirectory)===directory&&/^run-\d+$/.test(path.basename(directory))&&path.basename(path.dirname(directory)).toLowerCase()==='velvetfin-rig','Owned native run directory differs');
 need(Number.isInteger(summary.port)&&summary.port>0&&summary.port<=65535&&typeof summary.baseUrl==='string'&&/^(?:\/[A-Za-z0-9_-]+)*$/.test(summary.baseUrl),'Owned native base metadata missing');
 const expectedBase=`http://127.0.0.1:${summary.port}${summary.baseUrl}/`;need(base===undefined||base===expectedBase,'Owned native base differs');
 const runtime=path.join(root,'.test-results/rig-runtime-12.2');need(path.resolve(summary.runtime)===runtime,'Native runtime is outside the pinned owned cache');
 const browserFile=path.join(root,'tools/test-deps/node_modules/playwright-core/browsers.json'),browserInput=readJson(browserFile),browsers=browserInput.value.browsers.filter(row=>row.name==='webkit');
 need(browsers.length===1&&browsers[0].revision===startup.PINS.browserRevision&&browsers[0].browserVersion===startup.PINS.browserVersion,'Actual browser metadata differs from pin');
 need(browserVersion===startup.PINS.browserVersion,'Actual native browser version differs');
 const profile=summary.nativeWebProfile;need(profile&&path.resolve(profile.sourceWebroot)===path.join(runtime,'jellyfin-web')&&Array.isArray(profile.files),'Actual native source metadata missing');
 const runtimeSources={};for(const [kind,name]of Object.entries(names)){const file=path.join(runtime,'jellyfin-web',name),bytes=fs.readFileSync(file),rows=profile.files.filter(row=>row.path===name);need(hash(bytes)===startup.PINS[kind]&&rows.length===1&&rows[0].sourceSha256===startup.PINS[kind]&&rows[0].configuredSha256===startup.PINS[kind]&&rows[0].bytes===bytes.length,'Actual native source bytes/profile differ: '+kind);runtimeSources[kind]={path:path.relative(root,file).replace(/\\/g,'/'),sha256:hash(bytes),bytes:bytes.length};}
 const peopleInput=readJson(path.join(directory,'people.json'));need(peopleInput.value.users&&typeof peopleInput.value.users==='object','Actual owned fixture metadata missing');
 return{root,directory,summary,people:peopleInput.value.users,base:expectedBase,browserVersion,record:{schema:'owned-native-startup-authority/v1',engine,browserVersion,summary:{name:'run-summary.json',sha256:summaryInput.sha256,bodyText:summaryInput.bytes.toString('utf8')},people:{name:'people.json',sha256:peopleInput.sha256},browser:{path:path.relative(root,browserFile).replace(/\\/g,'/'),sha256:browserInput.sha256},runtimeSources}};
}
function expectedFor(authority,bootstrap,fixtureId){
 need(bootstrap&&bootstrap.authenticationSource?.endpoint==='Users/AuthenticateByName'&&bootstrap.authenticationSource.status===200&&bootstrap.authenticationSource.userIdField==='User.Id'&&bootstrap.authenticationSource.serverIdField==='ServerId','Actual native authentication provenance missing');
 const uid=norm(bootstrap.userId),server=norm(bootstrap.serverId);need(/^[a-f0-9]{32}$/.test(uid)&&/^[a-f0-9]{32}$/.test(server)&&/^[a-f0-9]{64}$/.test(bootstrap.tokenSha256||''),'Actual native actor/token missing');
 need(norm(bootstrap.nativeIdentity?.uid)===uid&&norm(bootstrap.nativeIdentity?.userId)===uid&&norm(bootstrap.nativeIdentity?.serverId)===server,'Actual native identity differs');
 if(fixtureId!==undefined)need(norm(fixtureId)===uid,'Intended fixture actor differs');
 const people=Object.entries(authority.people).filter(([,row])=>norm(row.Id)===uid);need(people.length===1,'Actual actor is not a unique owned fixture');
 return{fixtureKey:people[0][0],expected:{base:authority.base,engine:'webkit',browserVersion:authority.browserVersion,browserRevision:startup.PINS.browserRevision,serverVersion:authority.summary.runtimeVersion,expectedUserId:bootstrap.userId,expectedServerId:bootstrap.serverId,tokenSha256:bootstrap.tokenSha256}};
}
async function begin(page,{base,fixtureId}={}){
 if(states.has(key(page)))return states.get(key(page));
 const state={errors:[],completed:false,fixtureId};states.set(key(page),state);
 if(page.rigEnvironment?.engine!=='webkit'||!process.env.VELVETFIN_RIG_RUN)return state;
 try{
  const browser=page.context.browser?.()||page.raw.context?.().browser?.();state.authority=metadata({engine:page.rigEnvironment.engine,browserVersion:browser?.version(),base});if(!state.authority)return state;
  state.observer=await startup.attachStartupReplacementObserver(page,{base:state.authority.base,summary:state.authority.summary,root:state.authority.root,browserVersion:state.authority.browserVersion,browserRevision:startup.PINS.browserRevision});
  state.onRequest=request=>{try{if(!request.isNavigationRequest()||request.frame()!==page.raw.mainFrame())return;const url=new URL(request.url()),baseUrl=new URL(state.authority.base);if(url.origin!==baseUrl.origin||![baseUrl.pathname+'web',baseUrl.pathname+'web/',baseUrl.pathname+'web/index.html'].includes(url.pathname))return;
   if(state.firstDocument){let prior=request.redirectedFrom?.();while(prior&&prior!==state.firstRequest)prior=prior.redirectedFrom?.();if(prior===state.firstRequest)return;state.replaced=true;state.errors.push('Initial native document was replaced before source capture completed');stop(page);return;}
   state.firstRequest=request;state.observer.start();state.firstDocument={url:request.url(),at:Date.now(),requestGuid:request._guid};
  }catch(error){state.errors.push(String(error));}};page.raw.on('request',state.onRequest);
 }catch(error){state.errors.push(String(error));}
 return state;
}
async function complete(page){
 const state=states.get(key(page));if(!state||state.completed||!state.observer)return;
 state.completed=true;try{
  need(page.nativeSessionBootstrap?.verified===true,'Native bootstrap did not verify before source reads');need(state.firstDocument&&!state.replaced,'First owned native document was not preserved');
  state.bootstrap=clone(page.nativeSessionBootstrap);const binding=expectedFor(state.authority,state.bootstrap,state.fixtureId);state.binding=binding;
  const exercise=state.observer.hasPotential();if(exercise){await state.observer.completeInitial();await state.observer.completeCoverage();}const evidence=state.observer.evidence;
  need(Number.isFinite(evidence.context.startedAt)&&evidence.context.startedAt<=state.firstDocument.at&&state.firstDocument.at<=evidence.context.startedAt+startup.PINS.startupMs,'Native startup first-document scope changed');
  if(exercise)for(const kind of Object.keys(names))need(evidence.sources.some(row=>row.kind===kind&&row.sha256===startup.PINS[kind]&&row.status===200)&&evidence.scripts.some(row=>row.kind===kind&&row.sha256===startup.PINS[kind]),'Actual deferred native source proof differs: '+kind);
  const handshakes=evidence.socketEvents.filter(row=>row.kind==='handshake').flatMap(row=>{const created=evidence.socketEvents.filter(event=>event.kind==='created'&&event.sessionId===row.sessionId&&event.requestId===row.requestId);return created.length===1&&created[0].address?[{url:created[0].address.url,status:row.status,at:row.at,protocol:'WebKitInspector',nativeSessionId:row.sessionId,nativeRequestId:row.requestId}]:[];});
  page.bootstrapHandshakes=clone(handshakes);page.nativeSessionBootstrap.handshakes=clone(handshakes);state.bootstrap=clone(page.nativeSessionBootstrap);
 }catch(error){state.errors.push(String(error));}finally{stop(page);}
}
function stop(page){const state=states.get(key(page));if(!state)return;if(state.onRequest){page.raw.off('request',state.onRequest);state.onRequest=null;}if(!state.stopped){state.observer?.stop();state.stopped=true;}}
function captureErrors(page){const state=states.get(key(page));return state?[...state.errors,...state.observer?.evidence.captureErrors||[],...(state.observer?.evidence.pauseCount?['Native startup debugger paused']:[])]:[];}
function snapshot(page){const state=states.get(key(page));if(!state?.observer)return null;return clone({schema:'native-startup-snapshot/v1',authority:state.authority.record,fixtureKey:state.binding?.fixtureKey,bootstrap:state.bootstrap,firstDocument:state.firstDocument,evidence:state.observer.evidence});}
function qualifiedSnapshot(raw,{root=rootPath(),runDirectory=process.env.VELVETFIN_RIG_RUN}={}){
 const empty=()=>({consoleIndices:new Set(),socketErrorIndices:new Set(),problems:[]});if(!raw.nativeStartup)return empty();
 if(!(raw.console||[]).some(row=>row.type==='error')&&!(raw.sockets||[]).some(row=>row.errors?.length))return empty();
 try{
  const scope=raw.nativeStartup;need(scope.schema==='native-startup-snapshot/v1'&&scope.authority?.schema==='owned-native-startup-authority/v1','Native startup snapshot schema differs');
  const authority=metadata({root,runDirectory,engine:scope.authority.engine,browserVersion:scope.authority.browserVersion});need(authority,'Owned native authority unavailable');
  need(scope.authority.summary.name==='run-summary.json'&&scope.authority.summary.sha256===hash(Buffer.from(scope.authority.summary.bodyText)),'Initial summary bytes differ');const original=JSON.parse(scope.authority.summary.bodyText);need(critical.every(name=>Object.hasOwn(original,name)&&original[name]===authority.summary[name]),'Owned summary changed startup authority');
  need(original.nativeWebProfile?.sourceWebroot===authority.summary.nativeWebProfile.sourceWebroot&&Object.keys(names).every(kind=>{const name=names[kind],before=original.nativeWebProfile.files?.filter(row=>row.path===name),after=authority.summary.nativeWebProfile.files.filter(row=>row.path===name);return before?.length===1&&after.length===1&&['sourceSha256','configuredSha256','bytes'].every(field=>before[0][field]===after[0][field]);}),'Initial native source metadata differs');
  need(scope.authority.people.name==='people.json'&&scope.authority.people.sha256===authority.record.people.sha256&&scope.authority.browser.path===authority.record.browser.path&&scope.authority.browser.sha256===authority.record.browser.sha256&&JSON.stringify(scope.authority.runtimeSources)===JSON.stringify(authority.record.runtimeSources),'Owned native metadata bytes differ');
  const binding=expectedFor(authority,scope.bootstrap);need(binding.fixtureKey===scope.fixtureKey,'Owned fixture key differs');
  need(Object.entries(binding.expected).every(([name,value])=>scope.evidence?.context?.[name]===value),'Native evidence context differs from owned authority');
  need(typeof scope.firstDocument?.requestGuid==='string'&&!!scope.firstDocument.requestGuid&&Number.isFinite(scope.firstDocument.at),'First native document identity missing');
  const firstUrl=new URL(scope.firstDocument.url),baseUrl=new URL(authority.base);need(firstUrl.origin===baseUrl.origin&&![firstUrl.username,firstUrl.password,firstUrl.hash].some(Boolean)&&[baseUrl.pathname+'web',baseUrl.pathname+'web/',baseUrl.pathname+'web/index.html'].includes(firstUrl.pathname),'First native document escaped owned base');
  const documents=(raw.requests||[]).filter(row=>row.requestGuid===scope.firstDocument.requestGuid&&row.type==='document'&&row.method==='GET'&&row.status===200&&row.url===scope.firstDocument.url&&Number.isFinite(row.at)&&Math.abs(row.at-scope.firstDocument.at)<=5);
  need(documents.length===1&&scope.evidence.context.startedAt<=scope.firstDocument.at&&scope.firstDocument.at<=scope.evidence.context.startedAt+startup.PINS.startupMs,'First native document is absent from this snapshot');
  const result=startup.qualifyStartupReplacements(scope.evidence,raw.console||[],raw.sockets||[]);
  return{consoleIndices:new Set(result.joined.map(row=>row.consoleIndex)),socketErrorIndices:new Set(result.joined.map(row=>row.socketIndex+':'+row.socketErrorIndex)),problems:[]};
 }catch(error){return{...empty(),problems:[String(error)]};}
}
module.exports={begin,complete,stop,snapshot,captureErrors,qualifiedSnapshot,metadata,expectedFor};
