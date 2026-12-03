// proves: VF-0154, VF-0155, VF-0156
/* Actual native HTTP/WebSocket consumers through the owned loopback proxy.
 * Source declarations and injected diagnostics are never execution waivers. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {launch,sleep}=require('./playwright'),{signIn,credentials,expectedNative}=require('./run'),nativeSession=require('./native-session'),faultBodyObserver=require('./fault-body-observer');
const assert=(ok,message)=>{if(!ok)throw Error(message)};
async function bounded(promise,label,ms=15000){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(Error('fixture stage timed out: '+label)),ms))]);}finally{clearTimeout(timer);}}
const escape=value=>String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const endpoints=[
 {name:'settings',base:150,pattern:'/Velvetfin/Settings(?:\\?|$)',method:'GET'},
 {name:'preferences-read',base:154,pattern:'/DisplayPreferences/velvetfin(?:\\?|$)',method:'GET'},
 {name:'preferences-write',base:158,pattern:'/DisplayPreferences/velvetfin(?:\\?|$)',method:'POST'},
 {name:'current-user',base:162,pattern:uid=>'/Users/(?:Me|'+escape(uid)+')(?:\\?|$)',method:'GET'},
 {name:'views',base:166,pattern:uid=>'/(?:UserViews|Users/'+escape(uid)+'/Views)(?:\\?|$)',method:'GET'},
 {name:'items',base:170,pattern:'/Items\\?',method:'GET'},
 {name:'resume',base:174,pattern:'/(?:UserItems/Resume|Users/[^/]+/Items/Resume)(?:\\?|$)',method:'GET'},
 {name:'next-up',base:178,pattern:'/Shows/NextUp(?:\\?|$)',method:'GET'},
 {name:'latest',base:182,pattern:'/(?:Items/Latest|UserItems/Latest|Users/[^/]+/Items/Latest)(?:\\?|$)',method:'GET'},
 {name:'genres',base:186,pattern:'/Genres(?:\\?|$)',method:'GET'},
 {name:'image',base:190,pattern:'/Images/',method:'GET'},
 {name:'index',base:194,pattern:'/web/(?:index\\.html)?(?:$|[?#])',method:'GET'},
 {name:'playback-info',base:198,pattern:'/PlaybackInfo(?:\\?|$)',method:'POST'},
 {name:'session',base:202,pattern:'/socket(?:\\?|$)',method:'GET'},
 {name:'assets',base:416,pattern:'/web/velvetfin/(?:boot|velvetfin)\\.js(?:\\?|$)',method:'GET'}
];
function urlKey(value){const url=new URL(value,'http://127.0.0.1');for(const key of [...url.searchParams.keys()])if(/^(api_?key|token|access_token)$/i.test(key))url.searchParams.set(key,'REDACTED');url.searchParams.sort();return url.pathname+url.search;}
function safeUrl(value){const url=new URL(value);for(const key of [...url.searchParams.keys()])if(/^(api_?key|token|access_token)$/i.test(key))url.searchParams.set(key,'REDACTED');return url.href;}
function safeRequest(row){return{...row,url:safeUrl(row.url),body:/AuthenticateByName/i.test(row.url)?'REDACTED_AUTH':row.body};}
function safeText(value){return String(value).replace(/([?&](?:ApiKey|api_key|token|access_token)=)[^&'"#\s]+/gi,'$1REDACTED');}
function safeConsole(row){return{...row,text:safeText(row.text)};}
function retainFailure(record,error){record.error=safeText(error.stack||error);}
function observerAuthorization({DeviceId,AccessToken}){
 const identity=`MediaBrowser Client="VelvetfinEndpointObserver", Device="owned-local-fixture", DeviceId="${DeviceId}", Version="1.0"`;
 return AccessToken===undefined?identity:`${identity}, Token="${AccessToken}"`;
}
async function apiGet(base,auth,route){
 const response=await fetch(new URL(route.replace(/^\/+/,''),base.endsWith('/')?base:base+'/'),{
  signal:AbortSignal.timeout(15000),headers:{Accept:'application/json',Authorization:observerAuthorization(auth)}
 });
 const text=await response.text();
 assert(response.ok,'independent server read failed '+route+': '+response.status);
 return JSON.parse(text);
}
async function observer(base,user,password,role='current'){
 const DeviceId='endpoint-observer-'+role;
 const response=await fetch(new URL('Users/AuthenticateByName',base.endsWith('/')?base:base+'/'),{
  signal:AbortSignal.timeout(15000),method:'POST',headers:{'Content-Type':'application/json',Authorization:observerAuthorization({DeviceId})},
  body:JSON.stringify({Username:user,Pw:password})
 });
 assert(response.ok,'independent observer authentication failed');
 const value=await response.json();
 return {UserId:value.User.Id,AccessToken:value.AccessToken,DeviceId};
}
async function writePrefs(base,auth,value){
 const response=await fetch(new URL(`DisplayPreferences/velvetfin?userId=${auth.UserId}&client=velvetfin`,base.endsWith('/')?base:base+'/'),{
  signal:AbortSignal.timeout(15000),method:'POST',headers:{'Content-Type':'application/json',Authorization:observerAuthorization(auth)},body:JSON.stringify(value)
 });
 assert(response.ok,'owned fixture preference restoration failed');
}
async function retainedRead(base,auth,route,phase,ledger){
 const url=new URL(route.replace(/^\/+/,''),base.endsWith('/')?base:base+'/'),startedAt=Date.now();
 const response=await fetch(url,{signal:AbortSignal.timeout(15000),headers:{Accept:'application/json',Authorization:observerAuthorization(auth)}});
 const bytes=Buffer.from(await response.arrayBuffer()),finishedAt=Date.now(),rawBody=bytes.toString('utf8');
 let body;
 try{body=JSON.parse(rawBody);}
 catch{throw Error(`independent native API read returned invalid JSON during ${phase} (HTTP ${response.status}, ${bytes.length} bytes)`);}
 ledger.push({phase,userId:auth.UserId,url:url.href,method:'GET',status:response.status,startedAt,finishedAt,rawBody,
  rawBodySha256:crypto.createHash('sha256').update(bytes).digest('hex'),body});
 assert(response.ok,'independent native API read failed '+route+': '+response.status);
 return body;
}
async function readRecoveryBaseline(base,auth,people,record){
 const otherPerson=people['shared-device-b'],owner=people.admin;
 assert(otherPerson?.Id&&otherPerson?.Name&&otherPerson?.Password&&owner?.Id&&owner?.Name&&owner?.Password,'independent fixture accounts unavailable');
 const identities=[auth.UserId,otherPerson.Id,owner.Id].map(id=>id.toLowerCase());
 assert(new Set(identities).size===3&&otherPerson.Policy?.IsAdministrator!==true,'recovery baseline requires three distinct actors including a non-admin comparison');
 const other=await observer(base,otherPerson.Name,otherPerson.Password,'other');
 assert(other.UserId.toLowerCase()===otherPerson.Id.toLowerCase(),'second account identity differs');
 const admin=await observer(base,owner.Name,owner.Password,'admin');
 assert(admin.UserId.toLowerCase()===owner.Id.toLowerCase(),'oracle admin identity differs');
 record.autoRecovery={secondActor:other.UserId,reads:[]};
 const retain=(who,route,phase)=>retainedRead(base,who,route,phase,record.autoRecovery.reads);
 const currentPrefs=await retain(auth,`/DisplayPreferences/velvetfin?userId=${auth.UserId}&client=velvetfin`,'baseline-current');
 const otherPrefs=await retain(other,`/DisplayPreferences/velvetfin?userId=${other.UserId}&client=velvetfin`,'baseline-other');
 const config=await retain(admin,'/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration','baseline-config');
 return {other,retain,currentPrefs,otherPrefs,config};
}
async function serverState(base,auth){return{preferences:await apiGet(base,auth,`/DisplayPreferences/velvetfin?userId=${auth.UserId}&client=velvetfin`),settings:await apiGet(base,auth,'/Velvetfin/Settings')};}
async function authorization(base,auth,state,get=route=>apiGet(base,auth,route),complete=false){
 const all=await get(`/Items?userId=${auth.UserId}&Recursive=true&Limit=150000${complete?'&EnableTotalRecordCount=true':''}`),views=await get(`/Users/${auth.UserId}/Views`),prefs=state.preferences.CustomPrefs;
 const hidden=prefs.libsCustom==='1'?(prefs.libsHidden||'').split(',').filter(Boolean):(state.settings.defaultHidden||[]),hiddenIds=new Set(hidden.map(id=>id.toLowerCase())),excluded=new Set(),included=new Set(),viewIds=new Set(views.Items.map(view=>view.Id.toLowerCase()));
 // Query every accessible library when one is hidden: a title in a hidden
 // library remains visible if an accessible visible library also contains it.
 if(hidden.some(id=>viewIds.has(id.toLowerCase())))for(const library of views.Items){const id=library.Id.toLowerCase(),data=await get(`/Items?userId=${auth.UserId}&ParentId=${library.Id}&Recursive=true&Limit=150000${complete?'&EnableTotalRecordCount=true':''}`),target=hiddenIds.has(id)?excluded:included;for(const item of data.Items)target.add(item.Id.toLowerCase());}
 for(const id of hiddenIds)if(viewIds.has(id))excluded.add(id);
 return{ids:new Set(all.Items.concat(views.Items).map(item=>item.Id.toLowerCase()).filter(id=>!excluded.has(id)||included.has(id))),views:views.Items,unqueryableHiddenReferences:hidden.filter(id=>!viewIds.has(id.toLowerCase()))};
}
function imageFailureObserver(){
 if(window.__endpointImageObserver)return;window.__endpointImageObserver=true;window.__endpointImageFailures=[];const refreshers=[];window.__endpointRefreshImageFailures=()=>refreshers.forEach(refresh=>refresh());
 document.addEventListener('error',event=>{const image=event.target;if(!(image instanceof HTMLImageElement))return;const owner=image.closest('.mqh-card[data-id],.mqh-slide[data-id]');if(!owner)return;const row={url:image.currentSrc||image.src,itemId:owner.dataset.id,imageClass:image.className,trusted:event.isTrusted,errorAt:Date.now(),decode:{finished:false}};window.__endpointImageFailures.push(row);
  image.decode().then(()=>row.decode={finished:true,decoded:true,at:Date.now()},error=>row.decode={finished:true,decoded:false,name:error.name,message:error.message,at:Date.now()});
  const refresh=()=>{const text=owner.querySelector('.mqh-title-text,.mqh-art-text'),action=owner.querySelector('.mqh-hit'),box=text?.getBoundingClientRect(),style=text?getComputedStyle(text):null;let ownerOpacity=1;for(let node=owner;node;node=node.parentElement){const computed=getComputedStyle(node);if(computed.display==='none'||computed.visibility==='hidden')ownerOpacity=0;ownerOpacity*=Number(computed.opacity);}const ownerBox=owner.getBoundingClientRect(),ownerVisible=ownerOpacity>=0.99&&ownerBox.width>0&&ownerBox.height>0&&ownerBox.bottom>0&&ownerBox.top<innerHeight&&ownerBox.right>0&&ownerBox.left<innerWidth&&(!owner.classList.contains('mqh-slide')||owner.classList.contains('is-active'));let effectiveOpacity=1;for(let node=text;node;node=node.parentElement){const computed=getComputedStyle(node);if(computed.display==='none'||computed.visibility==='hidden')effectiveOpacity=0;effectiveOpacity*=Number(computed.opacity);}row.after={sampledAt:Date.now(),effectiveOpacity,ownerOpacity,ownerVisible,connected:owner.isConnected,itemId:owner.dataset.id,text:text?.textContent||'',visible:!!box&&box.width>0&&box.height>0&&box.bottom>0&&box.top<innerHeight&&box.right>0&&box.left<innerWidth&&style.visibility!=='hidden'&&style.display!=='none'&&effectiveOpacity>0&&(!owner.classList.contains('mqh-slide')||owner.classList.contains('is-active')),textBox:box?.toJSON(),fontSize:style?.fontSize,color:style?.color,actionLabel:action?.getAttribute('aria-label'),actionId:action?.closest('[data-id]')?.dataset.id};};refreshers.push(refresh);setTimeout(refresh,0);
 },true);
}
async function quiesce(page,{clock=()=>performance.now(),wait=sleep}={}){
 const timeout=20000,deadline=clock()+timeout;
 await bounded(page.raw.waitForLoadState('networkidle',{timeout}),'initial native request quiescence',timeout+1000);
 const decodedImages=await bounded(page.raw.evaluate(()=>Array.from(document.querySelectorAll('.mqh-root img'))
  .filter(image=>image.complete&&image.naturalWidth>0)
  .map(image=>({url:image.currentSrc||image.src,itemId:image.closest('[data-id]')?.dataset.id,width:image.naturalWidth,height:image.naturalHeight}))),
 'initial decoded-image snapshot',Math.max(1,deadline-clock()));
 for(;;){
  const unanswered=[];
  for(const request of page.pendingByRequest.keys()){
   const row=page.requestRecords.get(request);
   assert(row,'pending native request is missing its request record');
   if(!row.status)unanswered.push(safeRequest(row));
  }
  const remaining=deadline-clock();
  if(!unanswered.length||remaining<=0)return{
   at:Date.now(),pending:[...page.pending.entries()],unanswered,decodedImages,
   meaning:'Pending response bodies with already observed headers cannot be retroactively selected by a later proxy rule. All unanswered requests must settle before arming.'
  };
  await wait(Math.min(25,remaining));
 }
}
async function visible(page){return bounded(page.raw.evaluate(()=>{
 window.__endpointRefreshImageFailures?.();const displayed=node=>{const box=node.getBoundingClientRect();return box.width>0&&box.height>0&&!node.closest('.hide,[hidden]');};
 const items=[...document.querySelectorAll('.mqh-root [data-id],.mqh-browse [data-id],.mqh-pop [data-id]')].filter(node=>node.dataset.id);
 const libraryShortcut=node=>node.matches('.mqh-card.mqh-card--library')&&
  node.closest('.mqh-row[data-row]')?.dataset.row==='libraries'&&!!node.closest('.mqh-root')&&
  !node.closest('.mqh-browse,.mqh-pop')&&!!node.querySelector(':scope > .mqh-hit.itemAction[data-action="link"]');
 const libraryLinks=[],mediaIds=[];
 for(const node of items)(libraryShortcut(node)?libraryLinks:mediaIds).push(node.dataset.id);
 return{imageFailures:window.__endpointImageFailures||[],url:location.href,uid:window.ApiClient?.getCurrentUserId?.()||null,roots:document.querySelectorAll('.mqh-root').length,heroes:document.querySelectorAll('.mqh-hero').length,panels:document.querySelectorAll('.mqx-panel').length,visibleRoots:[...document.querySelectorAll('.mqh-root')].filter(displayed).length,ids:items.map(node=>node.dataset.id),libraryLinks,mediaIds,xss:window.__vfXss||window.__velvetfinXss||false,rejections:window.__endpointRejections||[],bodyText:document.body.innerText.slice(0,1500),nativePlayerForeignNodes:[...document.querySelectorAll('.videoPlayerContainer,.videoOsd,.videoSubtitles')].reduce((sum,node)=>sum+node.querySelectorAll('[class*=mqh-],[class*=mqx-],[class*=mq-detail]').length,0),images:[...document.querySelectorAll('.mqh-slide.is-active img')].map(node=>({complete:node.complete,width:node.naturalWidth,opacity:getComputedStyle(node).opacity}))};
 }),'visible browser state');}
function assertVisible(state,allow,uid){
 assert(state.roots<=1&&state.heroes<=1&&state.panels<=1,'fault duplicated an owned UI surface');
 const viewIds=new Set(allow.views.map(view=>view.Id.toLowerCase()));
 assert(state.mediaIds.every(id=>allow.ids.has(id.toLowerCase()))&&state.libraryLinks.every(id=>viewIds.has(id.toLowerCase())),
  'fault displayed a server-inaccessible or hidden owned item');
 assert(!state.uid||state.uid===uid,'browser native authority changed unexpectedly');
 assert(!state.xss,'fault executed server text');
 assert(state.nativePlayerForeignNodes===0,'Velvetfin nodes leaked into native player controls');
}
function changes(before,after){return Object.keys({...before,...after}).filter(key=>before[key]!==after[key]);}
function assertState(before,after,allowHero){assert(JSON.stringify(before.settings)===JSON.stringify(after.settings),'fault altered actual private server settings');const changed=changes(before.preferences.CustomPrefs,after.preferences.CustomPrefs);assert(changed.every(key=>allowHero&&key==='hero'),'fault altered an unrelated or unreadable preference key: '+changed);return changed;}
function nativeBoot(page,reason){const window={start:Date.now(),end:Date.now()+2000,reason};(page.expectedNativeAuthWindows||=[]).push(window);}
async function preparePlayback(page,base,auth){const data=await apiGet(base,auth,`/Items?userId=${auth.UserId}&IncludeItemTypes=Episode&Recursive=true&Fields=Overview,MediaSources,MediaStreams&Limit=200`),item=data.Items.find(item=>item.RunTimeTicks>=250000000&&!/<(?:img|style|script)\b/i.test(item.Overview||''));assert(item,'plain-overview30second playback fixture missing');await page.navigate(new URL('web/#/details?id='+item.Id,base).href);await page.waitFor(()=>document.querySelector('#itemDetailPage:not(.hide) .btnPlay'),{timeout:30000});return item;}
async function attemptSave(page,record,phase='fault'){const attempt={phase,startedAt:Date.now()};(record.saveAttempts||=[]).push(attempt);if(phase==='fault')record.saveAttempt=attempt;await page.click('.mqx-hbtn');await page.waitFor(()=>document.querySelector('.mqx-panel'),{timeout:30000});const select=page.raw.locator('.mqx-panel [aria-label="Featured titles"]'),strict=record.endpoint==='preferences-read'&&record.variant<3,done=page.raw.locator('.mqx-panel .mqx-done');if(strict){attempt.ui={selectCount:await select.count(),doneCount:await done.count(),selectVisible:await select.isVisible(),selectEnabled:await select.isEnabled(),doneVisible:await done.isVisible(),doneEnabled:await done.isEnabled()};assert(attempt.ui.selectCount===1&&attempt.ui.doneCount===1&&attempt.ui.selectVisible&&attempt.ui.selectEnabled&&attempt.ui.doneVisible&&attempt.ui.doneEnabled,'preference save controls unavailable to actual user');}attempt.previous=await select.inputValue();attempt.selected=attempt.previous==='random'?'latest':'random';await select.selectOption(attempt.selected);if(strict){attempt.actualSelected=await select.inputValue();attempt.selectedAt=Date.now();assert(attempt.actualSelected===attempt.selected&&attempt.selected!==attempt.previous,'native preference selection did not change');attempt.doneStartedAt=Date.now();await done.click();attempt.doneCompletedAt=Date.now();await page.waitFor(()=>!document.querySelector('.mqx-panel'),{timeout:15000});attempt.panelClosed=true;}else await page.click('.mqx-done');await sleep(500);attempt.finishedAt=Date.now();return attempt;}
function errorAccounting(page,record,rule,faults,responses,starts){
 const intentional=[],knownWarnings=[],unexpected=[];
 const sameBody=(response,fault)=>{
  if(response.sha256&&response.sha256===fault.responseSha256&&!(record.endpoint==='assets'&&[0,1].includes(record.variant)&&response.bytes===0&&fault.responseBytes>0))return true;
  const digest=response.headers?.['x-velvetfin-test-body-sha256'];
  if(record.endpoint!=='assets'||![0,1].includes(record.variant)||response.method!=='GET'||fault.method!=='GET'||fault.kind!=='status'||response.status!==[401,503][record.variant]||response.bytes!==0||response.sha256!==crypto.createHash('sha256').update('').digest('hex')||!digest||digest!==fault.responseSha256||digest!==fault.bodyDigestHeader||response.headers?.['x-velvetfin-test-fault']!==String(rule.id)||fault.responseHeaders?.['x-velvetfin-test-fault']!==String(rule.id)||fault.responseHeaders?.['x-velvetfin-test-body-sha256']!==digest||fault.responseFinished!==true||!(fault.responseFinishedAt>=fault.at)||!(fault.proxyWrittenBytes>0)||fault.proxyWrittenBytes!==fault.responseBytes||fault.proxyWrittenSha256!==digest||fault.error)return false;
  response.bodyProof={kind:'browser-discarded-error-script-body',browserBytes:response.bytes,browserSha256:response.sha256,proxyWrittenBytes:fault.proxyWrittenBytes,proxyBodySha256:fault.proxyWrittenSha256,digestHeader:digest,bytesMeaning:'Proxy stream finish proves bytes written by the proxy, not received or read by the browser.'};return true;
 };
 const matchingResponse=entry=>responses.find(response=>response.faultId===String(rule.id)&&urlKey(response.url)===urlKey(entry.url)&&response.status===(entry.status||Number(/status of (\d+)/.exec(entry.text||'')?.[1]))&&Math.abs(response.at-entry.at)<=1500&&faults.some(fault=>fault.ruleId===rule.id&&fault.injected&&fault.status===response.status&&urlKey(fault.path)===urlKey(response.url)&&sameBody(response,fault)));
 for(const response of page.badResponses.slice(starts.responses)){const match=matchingResponse(response);if(match)intentional.push({kind:'HTTP',entry:response,consumer:match,ruleId:rule.id});else unexpected.push({kind:'HTTP',entry:response});}
 for(const entry of page.console.slice(starts.console).filter(entry=>['warning','error'].includes(entry.type))){
  if(entry.type==='warning'&&expectedNative(page,entry)){knownWarnings.push(safeConsole(entry));continue;}
  const direct=/^Failed to load resource: the server responded with a status of \d+ \([^)]*\)$/.test(entry.text)&&matchingResponse(entry);
  const socketUrl=/^WebSocket connection to '([^']+)' failed: Error during WebSocket handshake: Unexpected response code: (\d+)$/.exec(entry.text),socket=socketUrl&&/\/node_modules\.%40jellyfin\.sdk\.bundle\.js\?/.test(entry.url||'')&&faults.find(fault=>fault.websocket&&fault.injected&&fault.status===Number(socketUrl[2])&&urlKey(fault.path)===urlKey(socketUrl[1])&&entry.at>=fault.at&&entry.at<=fault.respondedAt+3000&&responses.some(response=>response.websocket&&response.faultId===String(rule.id)&&response.status===fault.status&&urlKey(response.url)===urlKey(fault.path))&&record.sockets.some(socket=>urlKey(socket.url)===urlKey(fault.path)));
  const ownSource=entry.type==='warning'&&/\/velvetfin\/velvetfin\.js(?:\?|$)/.test(entry.url||''),recent=faults.find(fault=>fault.injected&&!fault.websocket&&entry.at>=fault.at&&entry.at<=(fault.respondedAt||fault.at)+5000);
  const saveWarning=ownSource&&record.saveAttempt&&['preferences-read','preferences-write'].includes(record.endpoint)&&record.variant<3&&entry.at>=record.saveAttempt.startedAt&&entry.text.startsWith('[Velvetfin] preferences could not be confirmed and saved; existing server choices were preserved')&&recent;
  const visibilityWarning=ownSource&&['items','views'].includes(record.endpoint)&&recent&&['[Velvetfin] hidden library unavailable; querying visible libraries until retry','[Velvetfin] library list unavailable; feeds wait until retry'].some(prefix=>entry.text.startsWith(prefix));
  const genreWarning=ownSource&&record.endpoint==='genres'&&recent&&entry.text.startsWith('[Velvetfin] browse genre:Fixture Drama');
  const safeEntry=safeConsole(entry);
  if(direct||socket||saveWarning||visibilityWarning||genreWarning)intentional.push({kind:direct?'resource-console':socket?'injected-websocket-handshake':'own-operation-diagnostic',entry:safeEntry,ruleId:rule.id,consumer:direct||socket&&responses.find(response=>response.websocket&&response.faultId===String(rule.id)&&response.status===socket.status&&urlKey(response.url)===urlKey(socket.path))||null,consumerSocket:socket&&record.sockets.find(row=>urlKey(row.url)===urlKey(socket.path))||null,fault:socket||recent||null,saveAttempt:saveWarning?record.saveAttempt:null});else unexpected.push({kind:'console',entry:safeEntry});
 }
 const rejections=record.during?.rejections||[];
 for(const exception of page.exceptions.slice(starts.exceptions)){
  const rejection=rejections.find(row=>Math.abs(row.at-exception.at)<100&&row.response?.faultId===String(rule.id)&&faults.some(fault=>fault.ruleId===rule.id&&fault.injected&&fault.status===row.response.status&&urlKey(fault.path)===urlKey(row.response.url)));
  const consumer=rejection&&responses.find(response=>response.faultId===String(rule.id)&&response.status===rejection.response.status&&urlKey(response.url)===urlKey(rejection.response.url)&&response.sha256&&faults.some(fault=>fault.ruleId===rule.id&&fault.responseSha256===response.sha256));
  if(rejection&&consumer)intentional.push({kind:'injected-response-rejection',entry:exception,rejection,ruleId:rule.id,consumer,fault:faults.find(fault=>fault.ruleId===rule.id&&fault.responseSha256===consumer.sha256)});else unexpected.push({kind:'exception',entry:exception});
 }
 for(const rejection of rejections)if(!intentional.some(entry=>entry.rejection===rejection))unexpected.push({kind:'unhandled-rejection',entry:rejection});
 return{intentional,knownWarnings,unexpected,scope:'Only exact marked injected responses/handshakes and bounded matching operation diagnostics are intentional. Unmatched native401/404/Response errors are not waived.'};
}
async function markOwnedViews(page,base,pattern,nativeBodies,armed){
 const origin=new URL(base).origin,regex=new RegExp(pattern);
 const asset=new URL('web/velvetfin/velvetfin.js',base.replace(/\/$/,'')+'/').href;
 const {requestIdOfRequest}=require('./native-body'),{VIEW_OWNER_HEADER}=require('./fault-proxy');
 await page.raw.route(url=>url.origin===origin&&regex.test(url.href),async route=>{
  const request=route.request();
  if(!armed()||request.resourceType()!=='fetch'||request.method()!=='GET')return route.fallback();
  let requestId;
  try{requestId=requestIdOfRequest(request);}catch{return route.fallback();}
  const source=nativeBodies.requestRecord(requestId);
  if(source?.url!==request.url()||source.initiator?.type!=='script'||
   !source.initiator.stack?.callFrames?.some(frame=>frame.functionName==='getJSON'&&frame.url?.split('?')[0]===asset))return route.fallback();
  return route.fallback({headers:{...await request.allHeaders(),[VIEW_OWNER_HEADER]:'velvetfin'}});
 });
}
async function resumeOwnedViews(page,login,homeUrl){
 const homeHash=new URL(homeUrl).hash;
 const destination=()=>page.waitFor(hash=>{
  if(location.hash===hash&&document.querySelector('.mqx-hbtn'))return 'home';
  const controls=document.querySelectorAll('#txtManualName,.btnManual');
  if(Array.from(controls).some(control=>control.getBoundingClientRect().width>0))return 'login';
 },{timeout:45000},homeHash);
 if(await destination()==='home')return;
 await login();
 await bounded(page.navigate(homeUrl),'direct Views recovery after native sign-in',50000);
 await bounded(page.reload(),'direct Views reload after native sign-in',50000);
 assert(await destination()==='home','native sign-in did not restore the direct UserViews Home route');
}
async function observeSocketResponses(page,responses){
 const session=await page.context.newCDPSession(page.raw),socketUrls=new Map();
 session.on('Network.webSocketCreated',event=>socketUrls.set(event.requestId,event.url));
 session.on('Network.webSocketHandshakeResponseReceived',event=>{
  const url=socketUrls.get(event.requestId)||event.response.url;
  const headers=Object.fromEntries(Object.entries(event.response.headers).map(([key,value])=>[key.toLowerCase(),String(value)]));
  responses.push({url:url?safeUrl(url):url,method:'GET',websocket:true,status:event.response.status,faultId:headers['x-velvetfin-test-fault']||null,at:Date.now(),headers:{'content-type':headers['content-type'],'x-velvetfin-test-fault':headers['x-velvetfin-test-fault']}});
 });
 await session.send('Network.enable');
 return session;
}
async function run({base,user,password,output,pidFile,only=[]}){
 fs.mkdirSync(output,{recursive:true});const proxy=await require('./fault-proxy').create(base),results=[],selection=only.length?only:(process.env.VELVETFIN_ENDPOINT_ONLY||'').split(',').filter(Boolean);
 try{for(const endpoint of endpoints)for(let variant=0;variant<4;variant++){
  const id='VF-'+String(endpoint.base+variant).padStart(4,'0');if(selection.length&&!selection.includes(id))continue;
  const label=['401','503-recovery','malformed','stale-navigation'][variant],record={name:id+' '+endpoint.name+' '+label,endpoint:endpoint.name,variant,behaviorIds:[id],passed:false,assertions:[],requests:[],faults:[],sockets:[]};
  // proves: VF-0021
  // The automatic Settings and Views recovery cases jointly establish Home recovery.
  const autoRecovery=variant===1&&['settings','views','items'].includes(endpoint.name),autoViews=autoRecovery&&endpoint.name==='views';
  const ownedViews=endpoint.name==='views'&&!autoViews;
  // An empty Browse key keeps Home visible and exercises direct UserViews and Genres over GET.
  const homeRoute=(autoViews||ownedViews||endpoint.name==='genres')?'web/#/home?mq=':'web/#/home';
  let recoveryPrepared,recoveryOther,recoveryFaultWatch,viewsRecovery;
  let browser,page,auth,original,rule,pattern,cloneConfig,saveFixture=false,starts={console:0,responses:0,exceptions:0,requests:0},eventStart=proxy.events.length,caseStart=0,pendingNavigation,responses=[],responseTasks=[],handshakeSession,nativeBodies;
  const markStage=stage=>{record.stage=stage;(record.checkpoints||=[]).push({stage,at:Date.now()});};
  const checkpoint=stage=>{markStage(stage);if(page){record.requests=page.requests.slice(starts.requests).map(safeRequest);record.console=page.console.slice(starts.console).map(safeConsole);record.exceptions=page.exceptions.slice(starts.exceptions);record.consumerResponses=responses;record.sockets=page.sockets;}record.faults=rule?proxy.events.slice(eventStart).filter(fault=>fault.ruleId===rule.id):[];fs.writeFileSync(path.join(output,'endpoint-'+id+'-progress.json'),JSON.stringify(record,null,2)+'\n');console.log(JSON.stringify({name:record.name,stage}));};
  try{
   checkpoint('browser-launch');browser=await bounded(launch({engine:'chromium',layout:'desktop',base:proxy.base,pidFile}),'browser launch',45000);checkpoint('browser-started');
   page=await bounded(nativeSession.createPage({browser,base:proxy.base,user,password}),'real native persisted-session context',30000);caseStart=page.requests.length;if(endpoint.name==='preferences-read'&&variant<3||autoRecovery)await page.context.addInitScript(require('./lifecycle').instrument);await page.context.addInitScript(()=>{window.__endpointRejections=[];addEventListener('unhandledrejection',event=>{const reason=event.reason;window.__endpointRejections.push({at:Date.now(),text:String(reason),response:reason instanceof Response?{url:reason.url,status:reason.status,faultId:reason.headers.get('x-velvetfin-test-fault')}:null,stack:reason?.stack||null});});});
   checkpoint('native-resume');await bounded(page.navigate(new URL(homeRoute,proxy.base).href),'native resume document',50000);await page.waitFor(()=>document.querySelector('.mqh-root .mqh-card[data-id]')&&document.querySelector('.mqh-hero'),{timeout:45000});await nativeSession.verify(page);const native=await bounded(credentials(page),'native credential observation');checkpoint('independent-observer');auth=await observer(base,user,password);assert(native.UserId===auth.UserId,'browser and independent observer differ');original=await serverState(base,auth);if(endpoint.name==='preferences-read'&&variant<3){record.preferenceReads=[];const prefRoute='/DisplayPreferences/velvetfin?userId='+auth.UserId+'&client=velvetfin',readPrefs=()=>retainedRead(base,auth,prefRoute,'preference',record.preferenceReads);original.preferences=await readPrefs();const peopleIndex=process.argv.indexOf('--people');assert(peopleIndex>=0&&process.argv[peopleIndex+1],'disposable people file is required for row oracle');const adminPerson=JSON.parse(fs.readFileSync(process.argv[peopleIndex+1],'utf8')).users.admin;assert(adminPerson?.Id&&adminPerson?.Name&&adminPerson?.Password,'disposable admin fixture missing');const owner=await observer(base,adminPerson.Name,adminPerson.Password);assert(owner.UserId.toLowerCase()===adminPerson.Id.toLowerCase(),'native row oracle admin identity mismatch');const config=await retainedRead(base,owner,'/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration','admin-config',record.preferenceReads),settings=await retainedRead(base,auth,'/Velvetfin/Settings','settings',record.preferenceReads),get=route=>retainedRead(base,auth,route,'oracle',record.preferenceReads);record.preferenceOracleClock={nowMs:Date.now(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone};record.preferenceOracle=await require('./j08-rows').readOracle({get,userId:auth.UserId,settings,config,prefs:original.preferences,requireComplete:true,nowMs:record.preferenceOracleClock.nowMs});record.preferenceScenario={kind:'same-document-retry',variant,scope:'Selected scenario; the contract also permits native authentication for 401; that alternative is not qualified by this evidence.'};record.preferenceOracle.config=config;record.preferenceOracle.settings=settings;record.preferenceOracle.prefs=original.preferences;record.preferenceOracle.off=(original.preferences.CustomPrefs.rowsOff||'').split(',').filter(Boolean);const family=require('./j08-rows').group;record.preferenceOracleCoverage=Object.fromEntries(record.preferenceOracle.order.map(key=>{const rows=Object.entries(record.preferenceOracle.rows).filter(([name])=>family(name)===key),enabled=!record.preferenceOracle.off.includes(key);return[key,{enabled,withContent:enabled?rows.filter(([,spec])=>spec.count>0).map(([name])=>name):[],empty:enabled?rows.filter(([,spec])=>spec.count===0).map(([name])=>name):[]}];}));const trace=[];await require('./lazy-settlement').settle(page,{userId:auth.UserId,readPrefs,expectedPrefs:original.preferences,trace,phase:'endpoint healthy baseline'});record.preferenceBaseline=await require('./lifecycle').read(page);record.preferenceBaselineSettlement=trace;assert(require('./lifecycle').documentIdentity(record.preferenceBaseline),'baseline native document identity missing');record.preferenceBaselineRows=await require('./j08-rows').snapshot(page);const baselineErrors=require('./j08-rows').validateRows(record.preferenceBaselineRows,record.preferenceOracle,record.preferenceOracle.off);assert(!record.preferenceOracle.unresolved.length&&!baselineErrors.length,'independent healthy baseline row oracle failed: '+baselineErrors.join('; '));}
   if(autoRecovery){
    const index=process.argv.indexOf('--people');assert(index>=0&&process.argv[index+1],'disposable people file required for automatic recovery');
    const people=JSON.parse(fs.readFileSync(process.argv[index+1],'utf8')).users;
    const {other,retain,currentPrefs,otherPrefs,config}=await readRecoveryBaseline(base,auth,people,record);
    recoveryOther=other;
    assert(JSON.stringify(currentPrefs)===JSON.stringify(original.preferences),'retained baseline current preferences differ');
    const authorizedIds=[...(await authorization(base,auth,original,route=>retain(auth,route,'baseline-authorization'),true)).ids];
    recoveryPrepared=await require('./endpoint-auto-recovery').prepare({page,base,auth,other:recoveryOther,apiGet,retain,prefs:original.preferences,otherPrefs,config,authorizedIds});
    record.autoRecovery.baseline=recoveryPrepared.baseline;
   }
   record.initialQuiescenceBeforeFixture=await quiesce(page);assert(!record.initialQuiescenceBeforeFixture.unanswered.length,'initial native unanswered HTTP requests remain before changing endpoint fixtures');
   if(endpoint.name==='latest'){await writePrefs(base,auth,{...original.preferences,CustomPrefs:{...original.preferences.CustomPrefs,home:'off'}});saveFixture=true;record.fixtureChanges=[{key:'home',value:'off',reason:'Observe the native Latest endpoint; Velvetfin feeds use paged Items instead.'}];nativeBoot(page,'Native document reload restores authenticated SDK state');await bounded(page.reload(),'document reload',50000);await sleep(1000);}
   if(endpoint.name==='playback-info')record.playbackItem=await preparePlayback(page,proxy.base,auth);
   checkpoint('authorization-oracle');record.server={before:await serverState(base,auth)};if(endpoint.name==='preferences-read'&&variant<3)record.server.before.preferences=await retainedRead(base,auth,'/DisplayPreferences/velvetfin?userId='+auth.UserId+'&client=velvetfin','before',record.preferenceReads);const allow=await authorization(base,auth,record.server.before);record.authorizedIds=[...allow.ids];record.authorization={nativeViews:allow.views.map(view=>view.Id),unqueryableHiddenReferences:allow.unqueryableHiddenReferences};record.initialQuiescence=await quiesce(page);assert(!record.initialQuiescence.unanswered.length,'initial native unanswered HTTP requests remain before fault arming');record.setup=nativeSession.setupRecord(page);record.setup.unexpected=nativeSession.setupUnexpected(page,record.setup);record.setup.passed=page.nativeSessionBootstrap.verified===true&&!record.setup.unexpected.length;assert(record.setup.passed,'native setup has an unwaived diagnostic');starts={console:page.console.length,responses:page.badResponses.length,exceptions:page.exceptions.length,requests:page.requests.length};pattern=typeof endpoint.pattern==='function'?endpoint.pattern(auth.UserId):endpoint.pattern;
   const ackMalformed=endpoint.name==='preferences-write'&&variant===2,observeJSON=ackMalformed||variant<2&&!['assets','image','index','session','latest','playback-info'].includes(endpoint.name),kind=variant<2?'status':variant===2?(['index','assets'].includes(endpoint.name)?'empty':'malformed'):'hold';rule=proxy.set({pattern,method:endpoint.method,kind,armed:false,velvetfinViews:ownedViews,forwardConfirmedPreferenceWrite:ackMalformed,forwardMalformedImage:endpoint.name==='image'&&variant===2,bodyDigestProof:ackMalformed||variant<2&&(endpoint.name==='assets'||observeJSON),status:variant===0?401:503,times:variant===3||ackMalformed?1:undefined,contentType:endpoint.name==='assets'?'text/javascript':endpoint.name==='index'?'text/html':endpoint.name==='image'&&variant===2?'image/png':'application/json'});record.target={pattern,method:endpoint.method,hits:0};
   if(endpoint.name==='image'||endpoint.name==='preferences-read'&&variant<3||autoRecovery||ownedViews){nativeBodies=await require('./native-body').observe(page,{origin:new URL(proxy.base).origin,pattern,method:endpoint.method,asyncStackDepth:endpoint.name==='preferences-read'?32:0});record.nativeBodyObserver={readBy:'direct native CDP Network.getResponseBody; no HTTP refetch',durableMessages:true};if(endpoint.name==='image'){await page.context.addInitScript(imageFailureObserver);await page.raw.evaluate(imageFailureObserver);}}
   if(ownedViews)await markOwnedViews(page,proxy.base,pattern,nativeBodies,()=>rule.armed&&!record.faultClearedAt);
   if(observeJSON){cloneConfig={origin:new URL(proxy.base).origin,method:endpoint.method,pattern,ruleId:rule.id,status:ackMalformed?200:rule.status,digest:crypto.createHash('sha256').update(ackMalformed?'{"truncated":':JSON.stringify({error:'injected owned-loopback fault',ruleId:rule.id})).digest('hex'),...(ackMalformed?{purpose:'confirmed-preferences-write-malformed-ack',preferencePath:new URL(proxy.base).pathname.replace(/\/$/,'')+'/DisplayPreferences/velvetfin',userId:auth.UserId}:{})};record.cloneObserver={config:cloneConfig,scope:'Actual bytes read by the TEST observer from native Response.clone(), not a claim that native UI consumed its error body.'};await page.context.addInitScript(faultBodyObserver.install,cloneConfig);await page.raw.evaluate(faultBodyObserver.install,cloneConfig);}
   page.raw.on('response',response=>{const faultId=response.headers()['x-velvetfin-test-fault'];if(faultId||new RegExp(pattern).test(response.url())){if(nativeBodies){responseTasks.push(nativeBodies.readResponse(response).then(row=>{const original=page.requestRecords.get(response.request());if(original)Object.assign(original,{nativeRequestId:row.requestId,nativeLoaderId:row.loaderId});responses.push(row);},error=>responses.push({url:response.url(),method:response.request().method(),status:response.status(),faultId:faultId||null,at:Date.now(),bodyError:String(error.message),nativeBody:{complete:false,noRefetch:true}})));return;}const row={url:response.url(),method:response.request().method(),status:response.status(),faultId:faultId||null,at:Date.now(),headers:{'x-velvetfin-test-fault':faultId||null,'x-velvetfin-test-body-sha256':response.headers()['x-velvetfin-test-body-sha256']||null,'x-velvetfin-test-upstream-status':response.headers()['x-velvetfin-test-upstream-status']||null,'content-type':response.headers()['content-type']||null}};responses.push(row);responseTasks.push(response.body().then(body=>{row.bytes=body.length;row.sha256=crypto.createHash('sha256').update(body).digest('hex');const timing=response.request().timing();row.transport={requestGuid:response.request()._guid,responseGuid:response._guid,timing:{startTime:timing.startTime,responseStart:timing.responseStart,responseEnd:timing.responseEnd}};}).catch(error=>row.bodyError=String(error.message)));}});
   if(endpoint.name==='session')handshakeSession=await observeSocketResponses(page,responses);
   nativeBoot(page,'Native document bootstrap authentication during fault probe');
   if(autoRecovery)recoveryFaultWatch=require('./endpoint-auto-recovery').track(page,url=>new RegExp(pattern).test(url));rule.armed=true;record.target.armedAt=Date.now();checkpoint('fault-armed');
   if(endpoint.name==='preferences-write')pendingNavigation=attemptSave(page,record);else if(endpoint.name==='playback-info')pendingNavigation=page.raw.locator('#itemDetailPage:not(.hide) .btnPlay').first().click();else pendingNavigation=bounded(page.reload(),'fault document trigger',50000);
   pendingNavigation.catch(error=>record.triggerError=String(error.message));
   const deadline=Date.now()+25000;while(!rule.hits&&Date.now()<deadline){if(endpoint.name==='genres')await page.raw.mouse.wheel(0,12000).catch(()=>{});await sleep(100);}assert(rule.hits>0,'fault never reached a real '+endpoint.name+' browser consumer');
   if(variant===3){const until=Date.now()+10000;while(endpoint.name!=='session'&&!proxy.events.slice(eventStart).some(fault=>fault.ruleId===rule.id&&fault.responseReceivedAt)&&Date.now()<until)await sleep(50);if(endpoint.name!=='session')assert(proxy.events.slice(eventStart).some(fault=>fault.ruleId===rule.id&&(fault.upstreamStatus===200||endpoint.name==='preferences-write'&&fault.upstreamStatus===204)),'held operation did not retain a real successful upstream response');await bounded(page.navigate(new URL(['index','assets'].includes(endpoint.name)?'web/index.html#/mypreferencesmenu':'web/#/mypreferencesmenu',proxy.base).href),'stale destination',50000);record.staleDestination=page.url;record.faultClearedAt=Date.now();proxy.clear();await sleep(700);assert(new URL(page.url).hash.startsWith('#/mypreferencesmenu'),'late response revived its old route');}
   else{if(!autoViews)await sleep(700);if(endpoint.name==='preferences-read'){
     const attempt=await attemptSave(page,record);
     await bounded(page.raw.evaluate(async()=>{const prefs=window.Velvetfin?.prefs;if(!prefs)throw Error('preference save observer unavailable');await prefs.saving;if(prefs.pendingSaves!==0)throw Error('preference save did not settle');}),'settled preference save',15000);
     await sleep(300);attempt.settledAt=Date.now();
     const attemptedFaults=proxy.events.slice(eventStart).filter(fault=>fault.ruleId===rule.id&&fault.injected&&fault.at>=attempt.startedAt&&fault.at<=attempt.settledAt);
     const writes=page.requests.slice(starts.requests).filter(request=>request.method==='POST'&&/\/DisplayPreferences\/(?:velvetfin|marquee)(?:\?|$)/i.test(request.url)&&request.at>=record.target.armedAt&&request.at<=attempt.settledAt);
     assert(attemptedFaults.length,'save attempt did not encounter an injected unreadable preference read');assert(!writes.length,'unreadable preference read authorized a preference POST');
     record.unreadablePreferenceProof={startedAt:attempt.startedAt,settledAt:attempt.settledAt,faultRuleId:rule.id,faults:attemptedFaults,writes};
    }}
   const faultViewport=async()=>{(autoViews?markStage:checkpoint)('fault-hit-visible-state');record.during=await visible(page);assertVisible(record.during,allow,auth.UserId);if(endpoint.name==='preferences-read'&&variant===2)assert(record.during.rejections.length===0,'unreadable preference response produced an unhandled rejection');if(variant===3)assert(record.during.visibleRoots===0,'late response mounted home over a different native route');record.assertions.push('visible');};
   if(!autoViews)await faultViewport();
   // proves: VF-0190, VF-0191, VF-0192 -- native decoder failure, exact received bytes, readable same-item fallback and the recovery below.
   if(endpoint.name==='image'&&variant<3){
    await bounded(Promise.allSettled(responseTasks.slice()),'actual image response bodies',5000);
    const matched=record.during.imageFailures.filter(row=>row.trusted&&row.decode.finished&&row.decode.decoded===false&&row.after?.ownerVisible&&/\/Items\/([a-f0-9]{32})\/Images\/Logo(?:[/?]|$)/i.test(row.url)&&row.url.match(/\/Items\/([a-f0-9]{32})\/Images\/Logo/i)[1].toLowerCase()===row.itemId.toLowerCase());
    assert(matched.length>0,'no visible same-item native Logo decoder failure was exercised');record.imageFallbackProofs=[];record.readableImageFallbacks=[];const itemCache=new Map();
    for(const failure of matched){assert(failure.after.visible&&failure.after.effectiveOpacity>=0.99&&failure.after.connected&&failure.after.itemId===failure.itemId&&failure.after.actionId===failure.itemId&&failure.after.text,'a visible failed Logo lost its readable same-item text/action fallback');let actual=itemCache.get(failure.itemId);if(!actual){actual=await apiGet(base,auth,`/Users/${auth.UserId}/Items/${failure.itemId}`);itemCache.set(failure.itemId,actual);}assert(actual.Id===failure.itemId&&failure.after.text===actual.Name&&failure.after.actionLabel.includes(actual.Name),'failed Logo fallback lost its actual server item name/identity');record.readableImageFallbacks.push({failure,server:{Id:actual.Id,Name:actual.Name}});const baseline=record.initialQuiescence.decodedImages.find(image=>image.itemId===failure.itemId&&urlKey(image.url)===urlKey(failure.url));if(baseline){const fault=proxy.events.slice(eventStart).find(fault=>fault.ruleId===rule.id&&urlKey(new URL(fault.path,proxy.base).href)===urlKey(failure.url)&&fault.injected&&(variant!==2||fault.imageMutationApplied)),response=responses.find(response=>response.faultId===String(rule.id)&&urlKey(response.url)===urlKey(failure.url)&&response.sha256===fault?.responseSha256);assert(fault&&response,'same-item image decoder failure lacks exact actual browser/proxy body SHA');record.imageFallbackProofs.push({failure,baseline,server:{Id:actual.Id,Name:actual.Name},fault,response,correctIdentity:true,readableText:true});}}
    assert(record.imageFallbackProofs.length>0,'no previously decoded same-item Logo was failed and recovered through a readable fallback');
   }
   const faultConsumers=()=>{record.faults=proxy.events.slice(eventStart).filter(fault=>fault.ruleId===rule.id);record.target.hits=rule.hits;record.requests=page.requests.slice(starts.requests).map(safeRequest);record.sockets=page.sockets;const consumers=record.requests.filter(request=>request.method===endpoint.method&&new RegExp(pattern).test(request.url)&&(!autoViews||request.at<=record.autoRecovery.faultClearedAt)),socketConsumers=record.sockets.filter(socket=>new RegExp(pattern).test(socket.url));assert(record.faults.length&&record.target.hits>0&&(consumers.length||endpoint.name==='session'&&socketConsumers.length),'proxy counter has no matching real browser consumer');record.target.consumerRequests=consumers;record.target.consumerSockets=socketConsumers;record.assertions.push('requests');};
   if(!autoViews)faultConsumers();
   const faultServerState=async()=>{(autoViews?markStage:checkpoint)('fault-server-state');record.server.during=await serverState(base,auth);if(endpoint.name==='preferences-read'&&variant<3)record.server.during.preferences=await retainedRead(base,auth,'/DisplayPreferences/velvetfin?userId='+auth.UserId+'&client=velvetfin','during',record.preferenceReads);record.changedDuring=assertState(record.server.before,record.server.during,endpoint.name==='preferences-write'&&[2,3].includes(variant));};
   if(!autoViews)await faultServerState();
   if(ackMalformed){
    // proves: VF-0160 -- one confirmed native204 write; malformed ACK is not preference data; actual unrelated-key/state and fresh-read proofs.
    await bounded(Promise.allSettled(responseTasks.slice()),'confirmed malformed ACK actual response bodies',5000);const writes=record.faults.filter(fault=>fault.ackMutationApplied);assert(writes.length===1&&writes[0].upstreamStatus===204&&writes[0].upstreamResponse?.status===204,'malformed ACK did not follow exactly one actual204 write');const posted=record.requests.filter(request=>request.method==='POST'&&new RegExp(pattern).test(request.url));assert(posted.length===1,'malformed ACK caused extra native preference writes');const written=responses.find(response=>response.method==='POST'&&response.faultId===String(rule.id)),priorResponse=responses.filter(response=>response.method==='GET'&&response.status===200&&response.transport&&response.transport.timing.startTime>=record.saveAttempt.startedAt&&response.transport.timing.startTime+response.transport.timing.responseEnd<=written?.transport?.timing.startTime).at(-1),prior=page.preferenceReads.filter(read=>read.readable&&read.requestedAt>=record.saveAttempt.startedAt&&read.url===priorResponse?.url).at(-1);assert(prior&&priorResponse,'preference write did not follow an actual confirmed fresh native preference read');assert(record.server.during.preferences.CustomPrefs.hero===record.saveAttempt.selected,'confirmed edited key did not persist before malformed ACK recovery');assert(record.changedDuring.length===1&&record.changedDuring[0]==='hero','malformed ACK changed unrelated preferences');record.ackWriteProof={priorConfirmedRead:{...prior,transport:priorResponse.transport},write:{...posted[0],transport:written.transport},upstream:writes[0].upstreamResponse,editedKey:'hero',expectedValue:record.saveAttempt.selected,actualValue:record.server.during.preferences.CustomPrefs.hero,unrelatedKeysPreserved:true};}
   const faultClone=async()=>{if(cloneConfig){checkpoint('original-document-body-proofs');record.cloneObserver.capture=await bounded(page.raw.evaluate(faultBodyObserver.collect),'actual marked native Fetch clones',5000);record.cloneObserver.errors=faultBodyObserver.errors(record.cloneObserver.capture,cloneConfig);assert(!record.cloneObserver.errors.length,'marked native clone witness failed: '+record.cloneObserver.errors.join('; '));await bounded(Promise.allSettled(responseTasks.slice()),'original marked response body proofs',5000);}};
   if(!autoViews){await faultClone();checkpoint('recovery-document');}
   if(endpoint.name==='preferences-read'&&variant<3){const lifecycle=require('./lifecycle');record.preferenceBeforeClear=await lifecycle.read(page);const before=lifecycle.documentIdentity(record.preferenceBeforeClear),baseline=record.preferenceBaseline.current,baselineRoot=baseline?.roots?.find(root=>root.visible),expected=Object.entries(baselineRoot?.rows||{}).filter(([,ids])=>ids.length).map(([key])=>key);assert(before&&baselineRoot&&expected.length,'preference retry baseline/document missing');record.faultClearedAt=Date.now();proxy.clear();const end=Date.now()+75000;let after;while(Date.now()<end){after=await lifecycle.read(page);const root=after.current?.roots?.find(row=>row.visible),retry=page.requests.some(row=>row.method==='GET'&&row.status===200&&row.at>=record.faultClearedAt&&new RegExp(pattern).test(row.url));if(retry&&root&&root.hero===1)break;await sleep(250);}const recoveryTrace=[];await require('./lazy-settlement').settle(page,{userId:auth.UserId,readPrefs:()=>retainedRead(base,auth,'/DisplayPreferences/velvetfin?userId='+auth.UserId+'&client=velvetfin','settlement',record.preferenceReads),expectedPrefs:original.preferences,trace:recoveryTrace,phase:'endpoint same-document recovery'});record.preferenceRecoverySettlement=recoveryTrace;const refreshedSettings=await retainedRead(base,auth,'/Velvetfin/Settings','settings-recovered',record.preferenceReads),freshGet=route=>retainedRead(base,auth,route,'oracle-recovered',record.preferenceReads);record.preferenceRecoveryOracleClock={nowMs:Date.now(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone};record.preferenceRecoveryOracle=await require('./j08-rows').readOracle({get:freshGet,userId:auth.UserId,settings:refreshedSettings,config:record.preferenceOracle.config,prefs:original.preferences,requireComplete:true,nowMs:record.preferenceRecoveryOracleClock.nowMs});record.preferenceRecoveryOracle.off=record.preferenceOracle.off;record.preferenceRecoveryOracleCoverage=Object.fromEntries(record.preferenceRecoveryOracle.order.map(key=>{const rows=Object.entries(record.preferenceRecoveryOracle.rows).filter(([name])=>require('./j08-rows').group(name)===key),enabled=!record.preferenceOracle.off.includes(key);return[key,{enabled,withContent:enabled?rows.filter(([,spec])=>spec.count>0).map(([name])=>name):[],empty:enabled?rows.filter(([,spec])=>spec.count===0).map(([name])=>name):[]}];}));record.preferenceRecoveredRows=await require('./j08-rows').snapshot(page);const rowErrors=require('./j08-rows').validateRows(record.preferenceRecoveredRows,record.preferenceRecoveryOracle,record.preferenceOracle.off);assert(!rowErrors.length,'independent recovered content row oracle failed: '+rowErrors.join('; '));after=await lifecycle.read(page);record.preferenceAfterClear=after;record.preferenceExpectedRows=expected;const root=after?.current?.roots?.find(row=>row.visible);assert(JSON.stringify(lifecycle.documentIdentity(after))===JSON.stringify(before)&&after.current.userId?.toLowerCase()===auth.UserId.toLowerCase()&&page.requests.some(row=>row.method==='GET'&&row.status===200&&row.at>=record.faultClearedAt&&new RegExp(pattern).test(row.url))&&root&&root.hero===1&&root.errorRows===0,'preference fault did not recover current Home on the original document');}else if(autoRecovery){
    const recovery=require('./endpoint-auto-recovery');
    record.autoRecovery.faultRequests=recoveryFaultWatch.entries;
    let selected;
    if(autoViews){
     markStage('recovery-document');
     const events=()=>proxy.events.slice(eventStart).filter(fault=>fault.ruleId===rule.id);
     const scope=identity=>({requests:page.requests,native:nativeBodies.requestRecords,bodies:responses,identity});
     const armedAt=record.target.armedAt,faultEntries=recoveryFaultWatch.entries;
     viewsRecovery={events,faultEntries,ruleId:rule.id,armedAt,scope,beforeClear:async identity=>{
      await Promise.all([faultViewport(),faultServerState()]);
      const deadline=Date.now()+5000;
      while(!recovery.hasCompletedViewsFault(events(),faultEntries,scope(identity),rule.id,armedAt)){
       const remaining=deadline-Date.now();
       assert(remaining>0,'complete native Views fault bodies missing before clear');
       await bounded(Promise.allSettled([...recoveryFaultWatch.bodyTasks,...responseTasks]),'native Views fault bodies before clear',remaining);
       if(!recovery.hasCompletedViewsFault(events(),faultEntries,scope(identity),rule.id,armedAt))await sleep(Math.min(20,remaining));
      }
     }};
    }else{
     await bounded(Promise.allSettled(recoveryFaultWatch.bodyTasks.slice()),'faulted recovery body evidence',5000);
     recoveryFaultWatch.stop();
     selected=recovery.selectFault(record.faults,recoveryFaultWatch.entries,rule.id);
     record.autoRecovery.faultedOperation=selected;
    }
    await recovery.recover({page,base,auth,other:recoveryOther,apiGet,retain:(who,route,phase)=>retainedRead(base,who,route,phase,record.autoRecovery.reads),prepared:recoveryPrepared,clear:()=>{
     proxy.clear();
     if(autoViews){recoveryFaultWatch.stop();record.target.hits=rule.hits;}
    },selected,views:viewsRecovery,record:record.autoRecovery});
    record.faultClearedAt=record.autoRecovery.faultClearedAt;
    if(autoViews){faultConsumers();await faultClone();}
   }else{record.faultClearedAt=record.faultClearedAt||Date.now();proxy.clear();nativeBoot(page,'Native explicit retry document bootstrap');await bounded(page.navigate(new URL(homeRoute,proxy.base).href),'explicit recovery document',50000);await bounded(page.reload(),'document reload',50000);}
   if(ownedViews)await resumeOwnedViews(page,()=>bounded(signIn(page,proxy.base,user,password,auth.UserId),'recovery native sign-in',55000),new URL(homeRoute,proxy.base).href);
   else if(!await page.raw.locator('.mqx-hbtn').count()){assert(!(endpoint.name==='preferences-read'&&variant<3||autoRecovery),'same-document recovery lost its native Customize control');await bounded(signIn(page,proxy.base,user,password),'recovery native sign-in',55000);}
    if(endpoint.name==='preferences-write'){await attemptSave(page,record,'recovery');await sleep(300);}else if(endpoint.name==='playback-info'){
     const playback=require('./playback'),item=await preparePlayback(page,proxy.base,auth);await playback.start(page,{observeHls:false});
     const sample=async first=>{const session=await playback.session(page,base,{...item,userId:auth.UserId}),video=await page.evaluate(first=>{if(first)window.__endpointPlaybackVideo=Array.from(document.querySelectorAll('video')).find(node=>!node.paused&&!node.ended&&node.currentTime>0);const node=window.__endpointPlaybackVideo,players=[...document.querySelectorAll('.videoPlayerContainer,.videoOsd,.videoSubtitles,video')].filter(element=>element.getBoundingClientRect().width>0),overlays=[...document.querySelectorAll('.mqh-root,.mqx-panel,.mq-detail-modal,.mq-track-menu')].filter(element=>element.getBoundingClientRect().width>0);return{sameNode:!!node&&node.isConnected&&[...document.querySelectorAll('video')].includes(node),source:node?.currentSrc||'',currentTime:node?.currentTime,paused:node?.paused,ended:node?.ended,monotonic:performance.now(),playerCount:players.length,foreignNodes:players.reduce((count,element)=>count+element.querySelectorAll('[class*=mq-],[class*=mqh-],[class*=mqx-]').length,0),visibleOverlays:overlays.length};},first);return{session:{id:session.Id,userId:session.UserId,itemId:session.NowPlayingItem?.Id},video};};
     const before=await sample(true);await sleep(1500);const after=await sample(false);for(const row of [before,after])assert(row.session.id&&row.session.userId===auth.UserId&&row.session.itemId===item.Id&&row.video.sameNode&&row.video.source&&row.video.currentTime>0&&!row.video.paused&&!row.video.ended&&row.video.playerCount>0&&row.video.foreignNodes===0&&row.video.visibleOverlays===0,'retried playback lost actor, item, video or native UI ownership');assert(before.session.id===after.session.id&&before.video.source===after.video.source&&after.video.monotonic-before.video.monotonic>=1000&&after.video.currentTime-before.video.currentTime>=0.5,'retried playback did not advance the same video and session over real time');record.playbackRecovery={userId:auth.UserId,itemId:item.Id,before,after};await playback.stop(page);
    }else if(endpoint.name==='genres'){await page.raw.mouse.wheel(0,12000);await sleep(500);}
   if(endpoint.name==='latest')await page.waitFor(()=>document.querySelector('#indexPage:not(.hide) .card[data-id]'),{timeout:45000});else if(endpoint.name!=='playback-info')await page.waitFor(()=>document.querySelector('.mqh-root .mqh-card[data-id]'),{timeout:45000});
   if(endpoint.name==='image')await page.waitFor(()=>[...document.querySelectorAll('.mqh-slide.is-active img')].some(image=>image.complete&&image.naturalWidth>0),{timeout:15000});
   checkpoint('recovery-visible-state');record.recovered=await visible(page);assertVisible(record.recovered,allow,auth.UserId);if(endpoint.name==='image'&&variant<3){const ids=record.imageFallbackProofs.map(proof=>proof.failure.itemId);await page.waitFor(ids=>Array.from(document.querySelectorAll('.mqh-root img')).some(image=>ids.includes(image.closest('[data-id]')?.dataset.id)&&/\/Images\/Logo(?:[/?]|$)/i.test(image.currentSrc||image.src)&&image.complete&&image.naturalWidth>0&&getComputedStyle(image).opacity==='1'),{timeout:15000},ids);record.recovered.sameItemImages=await page.raw.evaluate(ids=>Array.from(document.querySelectorAll('.mqh-root img')).filter(image=>ids.includes(image.closest('[data-id]')?.dataset.id)&&image.complete&&image.naturalWidth>0).map(image=>({itemId:image.closest('[data-id]').dataset.id,url:image.currentSrc||image.src,width:image.naturalWidth,height:image.naturalHeight,opacity:getComputedStyle(image).opacity})),ids);assert(record.recovered.sameItemImages.some(image=>record.imageFallbackProofs.some(proof=>proof.failure.itemId===image.itemId&&urlKey(proof.failure.url)===urlKey(image.url))),'recovery did not decode the exact same-item faulted Logo URL');}record.recovered.recoveryScope=(endpoint.name==='preferences-read'&&variant<3||autoRecovery)?'Same-document automatic retry; expected rows derive from an independently settled healthy baseline.':'Explicit fresh document/native authentication or operation retry; automatic startup backoff is tested by the separate scripted B4 lane.';
   const recoveryRequests=page.requests.slice(starts.requests).filter(request=>request.at>=record.faultClearedAt&&request.method===endpoint.method&&new RegExp(pattern).test(request.url)&&request.status===200||request.at>=record.faultClearedAt&&request.method===endpoint.method&&new RegExp(pattern).test(request.url)&&request.status===204);record.recovered.operationRequests=recoveryRequests.map(safeRequest);
   if(endpoint.name==='session'){record.recovered.sockets=page.sockets.filter(socket=>socket.createdAt>=record.faultClearedAt&&!socket.closedAt&&!socket.errors.length);assert(record.recovered.sockets.length,'native socket did not reconnect after explicit document retry');}else assert(recoveryRequests.length,'the exact faulted browser operation has no successful real recovery response');
   record.server.after=await serverState(base,auth);if(endpoint.name==='preferences-read'&&variant<3)record.server.after.preferences=await retainedRead(base,auth,'/DisplayPreferences/velvetfin?userId='+auth.UserId+'&client=velvetfin','after',record.preferenceReads);record.changedAfter=assertState(record.server.before,record.server.after,endpoint.name==='preferences-write');record.assertions.push('state');
   checkpoint('response-body-proofs');await sleep(200);await bounded(Promise.allSettled(responseTasks),'response body proofs',10000);record.consumerResponses=responses;if(ownedViews&&variant===3)record.nativeHeldViewsRequests=nativeBodies.requestRecords;if(endpoint.name==='preferences-read'&&variant<3){await nativeBodies.collect();record.nativePreferenceRequests=nativeBodies.requestRecords;record.nativePreferenceCaptureErrors=nativeBodies.captureErrors;assert(!record.nativePreferenceCaptureErrors.length,'native preference evidence capture failed');}if(autoRecovery){await nativeBodies.collect();record.autoRecovery.nativeRequests=nativeBodies.requestRecords;record.autoRecovery.nativeCaptureErrors=nativeBodies.captureErrors;assert(!record.autoRecovery.nativeCaptureErrors.length,'native selected recovery evidence capture failed');if(viewsRecovery){const recovery=require('./endpoint-auto-recovery'),proof=record.autoRecovery,identity=require('./lifecycle').documentIdentity(proof.before);const original=recovery.selectViewsFault(record.faults,proof.faultRequests,viewsRecovery.ruleId,viewsRecovery.scope(identity),viewsRecovery.armedAt,proof.faultClearedAt);assert(original.requestGuid===proof.faultedOperation.requestGuid&&original.viewsFaultId===proof.faultedOperation.viewsFaultId,'final independent Views fault identity differs');const verified=recovery.viewsRetry(proof.requests,proof.faultedOperation,proof.faultClearedAt,viewsRecovery.scope(identity));assert(verified?.guid===proof.retry.guid,'final independent Views retry identity is missing or ambiguous');}}record.errorAccounting=errorAccounting(page,record,rule,record.faults,responses,starts);assert(!record.errorAccounting.unexpected.length,'unexpected error outside an exact intentional fault: '+JSON.stringify(record.errorAccounting.unexpected.slice(0,3)));record.assertions.push('console');record.passed=true;
  }catch(error){retainFailure(record,error);}
  finally{
   if(recoveryFaultWatch)recoveryFaultWatch.stop();proxy.clear();checkpoint('retaining-raw-outcomes');if(page&&!record.setup){record.setup=nativeSession.setupRecord(page);record.setup.unexpected=nativeSession.setupUnexpected(page,record.setup);record.setup.passed=page.nativeSessionBootstrap?.verified===true&&!record.setup.unexpected.length;}if(page){await bounded(Promise.allSettled(responseTasks),'retaining response bodies',5000).catch(error=>record.bodyRetentionError=String(error.message));record.requests=page.requests.slice(starts.requests).map(safeRequest);if(endpoint.name==='preferences-read'&&variant<3){record.preferenceFullRequests=page.requests.slice(caseStart).map(safeRequest);const writes=record.preferenceFullRequests.filter(row=>row.method==='POST'&&/\/DisplayPreferences\//i.test(new URL(row.url).pathname));if(writes.length){record.passed=false;record.preferenceUnexpectedPosts=writes;}}record.sockets=page.sockets;record.faults=rule?proxy.events.slice(eventStart).filter(fault=>fault.ruleId===rule.id):[];record.console=page.console.slice(starts.console).map(safeConsole);record.exceptions=page.exceptions.slice(starts.exceptions);record.badResponses=page.badResponses.slice(starts.responses);record.consumerResponses=responses;record.during=record.during||await visible(page).catch(()=>null);if(rule)record.errorAccounting=errorAccounting(page,record,rule,record.faults,responses,starts);await bounded(page.screenshot(path.join(output,'endpoint-'+id+'.png')),'failure screenshot',10000).catch(()=>{});await bounded(page.raw.content(),'retaining native markup',5000).then(html=>fs.writeFileSync(path.join(output,'endpoint-'+id+'.html'),html)).catch(()=>{});}
   if(auth&&original&&(saveFixture||endpoint.name==='preferences-write'||endpoint.name==='preferences-read')){try{await writePrefs(base,auth,original.preferences);record.fixtureRestored=JSON.stringify((await serverState(base,auth)).preferences)===JSON.stringify(original.preferences);if(!record.fixtureRestored)throw Error('fixture preferences differ after restoration');}catch(error){record.passed=false;record.cleanupError=String(error.message);}}
   if(page)await bounded(nativeSession.detach(page),'detach native setup observer',3000).catch(()=>{});if(nativeBodies)await bounded(nativeBodies.close(),'detach direct native body observer',3000).catch(error=>record.nativeBodyCleanupError=String(error.message));if(handshakeSession)await bounded(handshakeSession.detach(),'detach handshake observer',3000).catch(()=>{});if(browser)await bounded(browser.close(),'owned browser cleanup',10000).catch(error=>{record.passed=false;record.cleanupError=String(error.message);if(browser.proc?.exitCode===null){if(process.platform==='win32')try{require('node:child_process').execFileSync('taskkill',['/PID',String(browser.proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});}catch(error){record.cleanupKillError=String(error.message);}else browser.proc.kill('SIGKILL');}});if(page&&endpoint.name==='preferences-read'&&variant<3){record.requests=page.requests.slice(starts.requests).map(safeRequest);record.preferenceFullRequests=page.requests.slice(caseStart).map(safeRequest);record.console=page.console.slice(starts.console).map(safeConsole);record.exceptions=page.exceptions.slice(starts.exceptions);record.badResponses=page.badResponses.slice(starts.responses);record.consumerResponses=responses;record.faults=rule?proxy.events.slice(eventStart).filter(fault=>fault.ruleId===rule.id):[];if(nativeBodies){record.nativePreferenceRequests=nativeBodies.requestRecords;record.nativePreferenceCaptureErrors=nativeBodies.captureErrors;}if(rule){record.errorAccounting=errorAccounting(page,record,rule,record.faults,responses,starts);if(record.errorAccounting.unexpected.length)record.passed=false;}const writes=record.preferenceFullRequests.filter(row=>row.method==='POST'&&/\/DisplayPreferences\//i.test(new URL(row.url).pathname));if(writes.length){record.passed=false;record.preferenceUnexpectedPosts=writes;}}fs.writeFileSync(path.join(output,'endpoint-'+id+'.json'),JSON.stringify(record,null,2)+'\n');
  }
  results.push(record);console.log(JSON.stringify({name:record.name,passed:record.passed,error:record.error?.split('\n')[0]}));fs.writeFileSync(path.join(output,'endpoint-corpus-receipt.json'),JSON.stringify({passed:results.every(row=>row.passed),complete:results.length===60,results,requiredCases:60,diagnosticSelection:selection},null,2)+'\n');
 }
 return{passed:results.every(row=>row.passed),complete:results.length===60,results,behaviorIds:[...new Set(results.filter(row=>row.passed).flatMap(row=>row.behaviorIds))]};
 }finally{await bounded(proxy.close(),'owned proxy cleanup',10000);}
}
module.exports={run,endpoints,errorAccounting,urlKey,authorization,observer,readRecoveryBaseline,observeSocketResponses,retainFailure,quiesce,resumeOwnedViews};
