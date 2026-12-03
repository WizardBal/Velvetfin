/* Explicit B.4 scenarios on disposable accounts, native pages and real HTTP. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const crypto=require('node:crypto');
const{Faults}=require('./faults'),{sleep,launch}=require('./playwright');
const{signIn,credentials,apiGet,domSummary,expectedNative,logout,runOne}=require('./run');
const nativeSession=require('./native-session');
const sessionDiagnostics=require('./session-diagnostics');
const offlineProof=require('./offline-proof');
const scenarios=[
 
 // proves: VF-0427
 ['VF-0427','startup-settings'],
 // proves: VF-0428
 ['VF-0428','new-device-preferences'],
 
 // proves: VF-0429
 ['VF-0429','preference-write-retry'],
 // proves: VF-0430
 ['VF-0430','overlapping-saves'],
 
 // proves: VF-0431
 ['VF-0431','account-switch-pending'],
 // proves: VF-0432
 ['VF-0432','slow-images'],
 
 // proves: VF-0433
 ['VF-0433','all-requests-slow'],
 // proves: VF-0434
 ['VF-0434','offline-twenty-seconds'],
 
 // proves: VF-0435
 ['VF-0435','abandoned-request'],
 // proves: VF-0436
 ['VF-0436','established-websocket-drop'],
 
 // proves: VF-0437
 ['VF-0437','server-restart'],
 // proves: VF-0438
 ['VF-0438','expired-token']
];
const assert=(value,message)=>{if(!value)throw Error(message);};
async function until(test,timeout,message){const end=Date.now()+timeout;do{if(await test())return;await sleep(100);}while(Date.now()<end);throw Error(message);}
const prefsRoute=id=>'/DisplayPreferences/velvetfin?userId='+id+'&client=velvetfin';
async function healthy(page,timeout=45000){await page.waitFor(()=>{const root=document.querySelector('#indexPage:not(.hide) .mqh-root');return root&&root.querySelector('.mqh-hero')&&root.querySelector('.mqh-card[data-id]')&&!root.querySelector('.mqh-load-error');},{timeout});}
async function save(page,patch){return page.evaluate(patch=>window.Velvetfin.prefs.save(patch),patch);}
async function readPrefs(page,url,token){return page.evaluate(async({url,token})=>{const startedAt=Date.now(),response=await fetch(url,{method:'GET',cache:'no-store',credentials:'same-origin',headers:{'X-MediaBrowser-Token':token,Authorization:'MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="velvetfin-rig", Version="1.0", Token="'+token+'"'}}),body=await response.json();return{url,method:'GET',status:response.status,startedAt,finishedAt:Date.now(),body};},{url,token});}
async function readServer(base,creds,route){const url=new URL(route.replace(/^\/+/,''),base.endsWith('/')?base:base+'/').href,startedAt=Date.now(),response=await fetch(url,{signal:AbortSignal.timeout(15000),headers:{'X-Emby-Token':creds.AccessToken,'X-MediaBrowser-Token':creds.AccessToken,Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="velvetfin-rig", Version="1.0", Token="${creds.AccessToken}"`,Accept:'application/json'}}),rawBody=await response.text(),finishedAt=Date.now();let body;try{body=JSON.parse(rawBody);}catch(error){body=null;}return{userId:creds.UserId,url,method:'GET',status:response.status,startedAt,finishedAt,rawBody,body};}
const norm=id=>String(id||'').replace(/-/g,'').toLowerCase();
const movieBrowse='#indexPage:not(.hide) .mqh-browse[data-browse="latestMovies"]';
const latestShows='#indexPage:not(.hide) .mqh-root .mqh-row[data-row="latestShows"]';
const ownedPreferences='/DisplayPreferences/velvetfin(?:\\?|$)';

function newDevicePrivacyObserver(){
 if(window!==window.top||!/^https?:$/.test(location.protocol))return;
 const initialPreferenceKeys=Object.keys(localStorage).filter(key=>key.startsWith('velvetfin:prefs:server:'));
 const selector='.mqh-slide[data-id],.mqh-card[data-id],.mqh-pop[data-id]';
 const insertions=[],pointers=[];
 function media(node,parent){
  const ancestor=match=>node.closest(match)||parent?.closest(match);
  const row=ancestor('.mqh-row[data-row]')?.dataset.row||null;
  if(row==='libraries')return null;
  const surface=node.matches('.mqh-pop')?'hover':ancestor('.mqh-browse')?'browse':'home';
  return {surface,id:node.dataset.id,row};
 }
 function record(records){
  for(const mutation of records){
   const parent=mutation.target instanceof Element?mutation.target:null;
   for(const node of [...mutation.addedNodes,...mutation.removedNodes]){
    if(!(node instanceof Element))continue;
    const items=[...(node.matches(selector)?[node]:[]),...node.querySelectorAll(selector)];
    for(const item of items){
     const seen=media(item,parent);
     if(seen)insertions.push({...seen,at:Date.now(),url:location.href});
    }
   }
  }
 }
 const observer=new MutationObserver(record);
 observer.observe(document,{childList:true,subtree:true});
 addEventListener('pointermove',event=>{
  if(!(event.target instanceof Element))return;
  const card=event.target.closest('.mqh-card[data-id]');
  const surface=event.target.closest('.mqh-browse')?'browse':event.target.closest('.mqh-root')?'home':null;
  if(surface)pointers.push({at:Date.now(),url:location.href,surface,id:card?.dataset.id||null,isTrusted:event.isTrusted,pointerType:event.pointerType});
 },{passive:true,capture:true});
 window.__vfNewDevicePrivacy=()=>{
  record(observer.takeRecords());
  const activePreviews=[...document.querySelectorAll('.mqh-pop[data-id]:not(.is-leaving)')].filter(node=>
   node.getClientRects().length>0&&getComputedStyle(node).visibility==='visible').map(node=>node.dataset.id);
  return {at:Date.now(),url:location.href,actor:window.ApiClient?.getCurrentUserId()||null,timeOrigin:performance.timeOrigin,
   initialPreferenceKeys,homeRoots:document.querySelectorAll('#indexPage:not(.hide) .mqh-root').length,
   browseKey:document.querySelector('#indexPage:not(.hide) .mqh-browse')?.dataset.browse||null,
   items:[...document.querySelectorAll(selector)].map(node=>media(node,null)).filter(Boolean),
   insertions:insertions.slice(),pointers:pointers.slice(),activePreviews};
 };
}

async function prepareNewDeviceVisibility(base,account,api){
 const userId=account.UserId;
 const views=await readServer(base,account,'/Users/'+userId+'/Views');
 const settings=await readServer(base,account,'/Velvetfin/Settings');
 const original=await readServer(base,account,prefsRoute(userId));
 assert(views.status===200&&Array.isArray(views.body?.Items)&&settings.status===200
  &&Array.isArray(settings.body?.defaultHidden)&&original.status===200&&original.body?.CustomPrefs,
 'fresh-device native views, settings or saved preferences are unavailable');
 const hidden=views.body.Items.find(view=>view.Name==='Movies'&&view.CollectionType==='movies');
 assert(hidden&&!settings.body.defaultHidden.some(id=>norm(id)===norm(hidden.Id)),
  'fresh-device personal Movies choice must differ from the actual server defaults');
 const seeded={...original.body,CustomPrefs:{...original.body.CustomPrefs,libsCustom:'1',libsHidden:hidden.Id}};
 const written=await api(account,'POST',prefsRoute(userId),seeded);
 assert([200,204].includes(written.status),'could not seed the exact disposable personal hidden-library choice');
 const preferences=await readServer(base,account,prefsRoute(userId));
 assert(preferences.status===200&&JSON.stringify(preferences.body?.CustomPrefs)===JSON.stringify(seeded.CustomPrefs),
  'native readback did not confirm the personal hidden-library choice');
 const types=new Set(['movies','tvshows','homevideos','musicvideos','mixed']);
 const eligible=views.body.Items.filter(view=>!view.CollectionType||types.has(view.CollectionType));
 const parents=[],libraries=[];
 for(const view of eligible){
  const query=new URLSearchParams({userId,ParentId:view.Id,Recursive:'true',EnableTotalRecordCount:'true',Limit:'150000'});
  const response=await readServer(base,account,'/Items?'+query);
  const items=response.body?.Items;
  assert(response.status===200&&Array.isArray(items)&&response.body.TotalRecordCount===items.length
   &&items.every(item=>typeof item.Id==='string'&&norm(item.Id))&&new Set(items.map(item=>norm(item.Id))).size===items.length,
  'fresh-device native parent inventory is incomplete or ambiguous');
  parents.push(response);
  libraries.push({id:view.Id,items:items.map(item=>({id:item.Id}))});
 }
 const {allowed,forbidden}=require('./hidden-library-journey').membership(libraries,[hidden.Id]);
 assert(allowed.length&&forbidden.length,'fresh-device fixture lacks both visible and hidden-only titles');
 return {proof:{schema:'scripted-new-device-visibility/v1',actor:userId,hiddenLibraryId:hidden.Id,
  inventory:{views,settings,preferences,parents}},allowed:new Set(allowed),forbidden};
}

async function observeNewDeviceVisibility({page,base,creds,faults,nativeFaultObserver,proof,allowed,beforePrefs}){
 const lifecycle=require('./lifecycle');
 const owns=request=>{
  const url=new URL(request.url);
  return request.method==='GET'&&url.pathname.endsWith('/DisplayPreferences/velvetfin')
   &&norm(url.searchParams.get('userId'))===norm(creds.UserId)&&url.searchParams.get('client')==='velvetfin';
 };
 const owner=identity=>JSON.stringify([identity[0],identity[1],identity[3]]);
 let documentOwner;
 async function checkpoint(){
  const startedAt=Date.now();
  const observation=await lifecycle.read(page);
  const identity=lifecycle.documentIdentity(observation);
  const browser=await page.evaluate(()=>window.__vfNewDevicePrivacy());
  const finishedAt=Date.now();
  assert(identity&&identity[2]===browser.url&&identity[3]===browser.timeOrigin
   &&norm(browser.actor)===norm(creds.UserId)&&norm(observation.current.userId)===norm(creds.UserId),
  'fresh-device visibility observation escaped the owned actor or document');
  if(documentOwner===undefined)documentOwner=owner(identity);
  assert(owner(identity)===documentOwner&&browser.initialPreferenceKeys.length===0&&browser.homeRoots===1,
   'fresh-device privacy recovery changed document, started with preferences cached or lost its Home owner');
  assert([...browser.items,...browser.insertions].every(item=>allowed.has(norm(item.id))),
   'new device exposed a hidden-only or unauthorized title during preference recovery');
  return {startedAt,finishedAt,document:{current:observation.current,nativeDocument:observation.nativeDocument},browser};
 }
 const failure=()=>faults.events.find(event=>event.kind==='status'&&event.status===503&&event.completedAt&&owns(event));
 const hold=()=>faults.events.find(event=>event.kind==='hold'&&event.responseStatus===200&&event.responseReceivedAt&&owns(event));
 const settings=()=>page.requests.find(request=>request.method==='GET'&&request.status===200
  &&new URL(request.url).pathname.endsWith('/Velvetfin/Settings')&&!page.pending.has('GET '+request.url));
 await until(()=>failure()&&hold()&&faults.held.size===1&&settings(),
  20000,'a marked failure and an actual held preference retry did not follow the native Settings read');
 await page.raw.locator('#indexPage:not(.hide) .mqh-root').waitFor({state:'attached',timeout:10000});
 const retry=hold();
 assert(failure().respondedAt<=retry.at&&!retry.deliveredAt&&norm(retry.requestedUserId)===norm(creds.UserId),
  'the second owned preference read was not held after the first failure');
 proof.before=await checkpoint();
 proof.settingsGuid=settings().requestGuid;
 assert(proof.before.browser.browseKey===null,'fresh device unexpectedly opened Browse before route input');
 await page.evaluate(()=>{location.hash='/home?mq=latestMovies';});
 const browse=page.raw.locator(movieBrowse);
 await browse.waitFor({state:'visible',timeout:15000});
 const inputStartedAt=Date.now(),pointerAt=await page.evaluate(()=>Date.now());
 await browse.hover({timeout:10000});
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 proof.blocked=await checkpoint();
 assert(proof.blocked.browser.browseKey==='latestMovies'&&proof.blocked.browser.pointers.some(pointer=>
  pointer.at>=pointerAt&&pointer.surface==='browse'&&pointer.pointerType==='mouse'&&pointer.isTrusted&&pointer.url===proof.blocked.browser.url),
 'held preference window did not exercise Browse with a real pointer');
 proof.blocked.pointerStartedAt=pointerAt;
 proof.blocked.inputStartedAt=inputStartedAt;
 assert(faults.held.size===1&&!retry.deliveredAt&&!page.requests.some(request=>owns(request)&&request.status===200),
  'a preference response reached the browser before the blocked Browse observation');
 assert(JSON.stringify(proof.inventory.preferences.body.CustomPrefs)===JSON.stringify(beforePrefs.CustomPrefs),
  'the native preference baseline changed before Browse recovery');
 const responsePromise=page.raw.waitForResponse(response=>response.request()._guid===retry.requestGuid,{timeout:15000});
 proof.releasedAt=Date.now();
 const [response]=await Promise.all([responsePromise,faults.clear()]);
 proof.retryResponse=await nativeFaultObserver.readResponse(response);
 await until(()=>retry.deliveredAt&&page.requests.some(request=>request.requestGuid===retry.requestGuid
  &&request.preferenceRead?.readable===true&&!request.preferenceRead.pending),10000,'the held preference response never reached Jellyfin Web');
 const native=proof.retryResponse;
 const recovered=JSON.parse(Buffer.from(native.base64,'base64').toString('utf8'));
 assert(native.status===200&&native.requestId===retry.nativeRequestId&&native.nativeBody?.complete===true
  &&native.nativeBody.playwrightRequestGuid===retry.requestGuid&&retry.deliveredAt>=proof.releasedAt
  &&JSON.stringify(recovered.CustomPrefs)===JSON.stringify(beforePrefs.CustomPrefs),
 'the exact held native response did not recover the same saved preferences');
 async function hover(surface,kind){
  const card=surface.locator('.mqh-card[data-id]').first();
  await card.waitFor({state:'visible',timeout:30000});
  const id=await card.getAttribute('data-id');
  assert(/^[0-9a-f-]+$/i.test(id||'')&&allowed.has(norm(id)),'recovered surface did not offer an authorized card');
  await page.raw.mouse.move(0,0);
  const inputStartedAt=Date.now(),pointerStartedAt=await page.evaluate(()=>Date.now());
  await card.locator('.mqh-art').hover({timeout:10000});
  await page.raw.locator('.mqh-pop:not(.is-leaving)[data-id="'+id+'"]').waitFor({state:'visible',timeout:15000});
  const sample=await checkpoint();
  assert(sample.browser.pointers.some(pointer=>pointer.at>=pointerStartedAt&&pointer.surface===kind&&norm(pointer.id)===norm(id)
   &&pointer.isTrusted&&pointer.pointerType==='mouse'&&pointer.url===sample.browser.url),
  'recovered card was not hovered through trusted mouse input');
  return {...sample,cardId:id,pointerStartedAt,inputStartedAt};
 }
 proof.browse=await hover(browse,'browse');
 await page.raw.mouse.move(0,0);
 await page.evaluate(()=>{location.hash='/home';});
 await browse.waitFor({state:'detached',timeout:15000});
 await healthy(page);
 proof.home=await hover(page.raw.locator(latestShows),'home');
 proof.persisted=await readServer(base,creds,prefsRoute(creds.UserId));
 assert(proof.persisted.status===200&&JSON.stringify(proof.persisted.body?.CustomPrefs)===JSON.stringify(beforePrefs.CustomPrefs),
  'failed fresh-device read overwrote saved personal choices');
 assert(!page.requests.some(request=>request.method==='POST'&&new URL(request.url).pathname.endsWith('/DisplayPreferences/velvetfin')),
  'fresh-device failed read authorized a preference write');
}
async function revocationControl(base,creds,method,route){
 const url=new URL(route.replace(/^\/+/,''),base.endsWith('/')?base:base+'/').href,startedAt=Date.now(),response=await fetch(url,{method,cache:'no-store',signal:AbortSignal.timeout(15000),headers:{'X-MediaBrowser-Token':creds.AccessToken,Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="velvetfin-rig", Version="1.0", Token="${creds.AccessToken}"`}}),rawBody=await response.text();
 return{url,method,status:response.status,startedAt,finishedAt:Date.now(),rawBody,rawBodySha256:crypto.createHash('sha256').update(rawBody).digest('hex'),tokenSha256:crypto.createHash('sha256').update(creds.AccessToken).digest('hex')};
}
function nativeRequestTokenHash(headers){
 const names=Object.keys(headers).filter(name=>/^(?:authorization|x-(?:emby|mediabrowser)-(?:authorization|token))$/i.test(name));
 if(names.length!==1)return null;
 const name=names[0],value=headers[name];
 if(name.toLowerCase()==='authorization')return require('./native-auth-observer').headerEvidence(headers).tokens?.[0]?.sha256||null;
 return /^x-(?:emby|mediabrowser)-token$/i.test(name)&&typeof value==='string'&&value
  ?crypto.createHash('sha256').update(value).digest('hex'):null;
}
async function observeExpiredTokenReload(page,address){
 const url=new URL('System/Info',address.endsWith('/')?address:address+'/').href;
 const pattern='^'+url.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'$';
 const body=await require('./native-body').observe(page,{origin:address,pattern,method:'GET',statuses:[401]});
 try{
  const socket=await require('./availability-websocket').observe(page);
  return {url,body,socket,async close(){try{await body.close();}finally{await socket.close();}}};
 }catch(error){await body.close();throw error;}
}
function emptyCancelledDenial(row){
 const body=row.nativeBody,event=body?.loadingFailure;
 return row.status===401&&row.headers?.['content-length']==='0'&&row.faultId===null
  &&body?.complete===false&&row.bodyError==='Actual native loading failure: net::ERR_ABORTED'
  &&event?.event==='Network.loadingFailed'&&event.requestId===row.requestId&&event.type==='Fetch'
  &&event.errorText==='net::ERR_ABORTED'&&event.canceled===true
  &&Number.isFinite(event.timestamp)&&event.timestamp>=body.responseTimestamp;
}
function expiredTokenDiagnostics(record,page){
 const proof=record.observations.tokenRevocation,{browserRequest, browserResponse}=proof;
 const http=entry=>entry.url===browserRequest.url&&entry.at>=browserRequest.at
  &&Math.abs(entry.at-browserResponse.at)<=100&&(entry.status===401||entry.type==='error'
   &&entry.text==='Failed to load resource: the server responded with a status of 401 (Unauthorized)');
 const address=new URL(browserRequest.url),base=address.href.slice(0,-'System/Info'.length);
 const socket=new URL('socket',base.replace(/^http/,'ws')).href,sdk=new URL('web/node_modules.@jellyfin.sdk.bundle.js',base).href;
 const reason='Error during WebSocket handshake: Unexpected response code: 403';
 const failures=proof.socketHandshakes.filter(row=>row.errors?.length);
 const errors=page.sockets.filter(row=>row.errors.length);
 let socketConsole;
 if(failures.length===1&&errors.length===1){
  const [native]=failures,[browser]=errors,[error]=native.errors;
  const frames=native.initiator?.stack?.callFrames||[];
  const at=native.request?.wallTime*1000+(error.timestamp-native.request?.timestamp)*1000;
  const source=frames[0]?.url,sourceUrl=source&&new URL(source);
  const nativeSdk=sourceUrl&&decodeURIComponent(sourceUrl.origin+sourceUrl.pathname)===sdk&&!sourceUrl.hash
   &&(!sourceUrl.search||/^\?[a-f0-9]{20}$/.test(sourceUrl.search));
  const console=page.console.filter(entry=>entry.type==='error'&&entry.url===source
   &&entry.text===`WebSocket connection to '${socket}' failed: ${reason}`&&Math.abs(entry.at-at)<=100);
  if(native.url===socket&&native.tokenSha256===null&&!native.response&&native.frames.length===0&&native.errors.length===1
   &&native.request?.wallTime*1000>=proof.reloadStartedAt&&error.event==='Network.webSocketFrameError'
   &&error.requestId===native.requestId&&error.errorMessage===reason&&error.timestamp>=native.request.timestamp
   &&native.closed?.timestamp>=error.timestamp&&at<=record.observations.loggedOutAt
   &&native.initiator?.type==='script'&&nativeSdk
   &&browser.nativeCdpRequestId===native.requestId&&browser.url===socket&&browser.errors.length===1
   &&browser.errors[0]===reason&&browser.closedAt>=browser.createdAt&&console.length===1)socketConsole=console[0];
 }
 const unexpectedConsole=page.console.filter(entry=>entry.type==='error'&&entry!==socketConsole&&!http(entry)
  ||entry.type==='warning'&&!sessionDiagnostics.warning(entry));
 const responses=page.badResponses.filter(entry=>!http(entry));
 return {console:unexpectedConsole,responses,exceptions:page.exceptions,native:socketConsole?[]:errors};
}
function nativeFaultScope(name){
 const scopes={
  'startup-settings':{route:/\/Velvetfin\/Settings(?:\?|$)/,method:'GET',exact:2},
  'new-device-preferences':{route:/\/DisplayPreferences\/velvetfin(?:\?|$)/,method:'GET',exact:1},
  'preference-write-retry':{route:/\/DisplayPreferences\/(?:velvetfin|marquee)(?:\?|$)/,method:'POST',exact:1}
 },scope=scopes[name];
 return scope?{...scope,pattern:scope.route.source,matches(item){return item.method===scope.method&&item.status===503&&scope.route.test(item.url);},matchesEvent(event){return event.kind==='status'&&event.method===scope.method&&event.status===503&&scope.route.test(event.url);}}:null;
}
function captureFaultResponse(response,{name,record,responseTasks,nativeFaultObserver,startupBodyObserver,page,readDocument}){
 const faultId=response.headers()['x-velvetfin-test-fault'];if(!faultId)return null;
 const request=response.request(),item={faultId,url:response.url(),requestGuid:request._guid,method:request.method(),status:response.status(),at:Date.now()};record.faultResponses.push(item);
 const scope=nativeFaultScope(name),nativeMatch=!!scope&&scope.matches(item);
 if(nativeMatch){
  const observer=nativeFaultObserver||startupBodyObserver,nativeRead=observer?Promise.resolve().then(()=>observer.readResponse(response)):Promise.reject(Error('Scoped native response observer is unavailable'));
  responseTasks.push(nativeRead.then(nativeResponse=>{item.nativeResponse=nativeResponse;item.nativeBody=nativeResponse.nativeBody;item.bytes=nativeResponse.bytes;item.sha256=nativeResponse.sha256;item.bodySource='direct-native-cdp';if(nativeResponse.url!==item.url||nativeResponse.method!==item.method||nativeResponse.status!==item.status||nativeResponse.nativeBody?.playwrightRequestGuid!==item.requestGuid||!nativeResponse.nativeBody?.complete||!Number.isInteger(item.bytes)||typeof item.sha256!=='string'||!item.sha256)throw Error('Direct native response body is incomplete or does not join the actual response and Playwright request GUID');}).catch(error=>{record.nativeFaultCaptureErrors=record.nativeFaultCaptureErrors||[];record.nativeFaultCaptureErrors.push({requestGuid:item.requestGuid,phase:'readResponse',message:String(error.stack||error)});}));
  if(name==='startup-settings')responseTasks.push((readDocument?readDocument(page):require('./lifecycle').read(page)).then(document=>{item.documentObservedAt=Date.now();item.document=document;}).catch(error=>{item.documentObservedAt=Date.now();item.documentCaptureError=String(error.stack||error);}));
 }else responseTasks.push(response.body().then(body=>{item.bytes=body.length;item.sha256=crypto.createHash('sha256').update(body).digest('hex');}).catch(error=>{item.bodyError=String(error.message);}));
 return item;
}
function retainNativeFaultEvidence(record,page,observer,name){
 const scope=nativeFaultScope(name);if(!scope)throw Error('Native fault evidence requested outside its explicit scenario scope');
 record.nativeFaultRequests=observer.requestRecords;
 record.nativeFaultResponses=name==='new-device-preferences'?observer.records.filter(response=>response.status===503):observer.records;
 if(name==='new-device-preferences'&&record.observations.newDeviceVisibility?.retryResponse){
  const proof=record.observations.newDeviceVisibility;
  proof.otherPreferenceResponses=observer.records.filter(row=>row.status===200&&row.requestId!==proof.retryResponse.requestId);
 }
 record.nativeFaultCaptureErrors=[...(record.nativeFaultCaptureErrors||[]),...observer.captureErrors];
 const expected=record.faults.filter(scope.matchesEvent),issues=[],marked=record.faultResponses.filter(item=>scope.matches(item));
 const exactCount=scope.exact===undefined?expected.length>=scope.minimum:expected.length===scope.exact;
 if(!exactCount)issues.push(`Expected status-fault count does not meet ${scope.exact===undefined?'minimum '+scope.minimum:'exact '+scope.exact}`);
 if(record.nativeFaultResponses.length!==expected.length)issues.push('Native observer found an extra/unmarked 503 or missed a marked status-fault response');
 if(marked.length!==expected.length)issues.push('Marked response count differs from scoped actual status-fault events');
 if(new Set(expected.map(event=>event.requestGuid)).size!==expected.length||new Set(expected.map(event=>event.nativeRequestId)).size!==expected.length)issues.push('Scoped status-fault events reuse or lack request identities');
 const nativeBody=require('./native-body');record.requestIdentityErrors=nativeBody.attributeFaults(expected,record.requests,record.nativeFaultRequests);
 for(const event of expected){
  const requestMatches=record.nativeFaultRequests.filter(row=>row.requestId===event.nativeRequestId),browserMatches=record.requests.filter(row=>row.requestGuid===event.requestGuid),responseMatches=record.nativeFaultResponses.filter(row=>row.nativeBody?.requestId===event.nativeRequestId&&row.faultId===String(event.id)),itemMatches=record.faultResponses.filter(row=>row.faultId===String(event.id)&&row.requestGuid===event.requestGuid&&row.url===event.url&&row.method===event.method&&row.status===event.status);
  if(requestMatches.length!==1||browserMatches.length!==1||responseMatches.length!==1||itemMatches.length!==1){issues.push(`Fault ${event.id} lacks one matching browser request, native request, native body response, and marked response record`);continue;}
  const request=requestMatches[0],browserRequest=browserMatches[0],response=responseMatches[0],item=itemMatches[0],raw=Buffer.from(response.base64||'','base64'),digest=crypto.createHash('sha256').update(raw).digest('hex'),native=item.nativeResponse,nativeBytes=Buffer.from(native?.base64||'','base64');
  const valid=request.url===event.url&&request.method===event.method&&request.requestId===event.nativeRequestId&&browserRequest.url===event.url&&browserRequest.method===event.method&&browserRequest.nativeRequestId===event.nativeRequestId&&browserRequest.status===503&&response.url===event.url&&response.method===event.method&&response.status===503&&response.faultId===String(event.id)&&!response.bodyError&&response.bytes===raw.length&&response.base64===raw.toString('base64')&&response.sha256===digest&&event.bodySha256===digest&&response.nativeBody?.complete===true&&response.nativeBody?.noRefetch===true&&response.nativeBody?.requestId===event.nativeRequestId&&response.nativeBody?.requestLoaderId===request.loaderId&&response.nativeBody?.loaderId===request.loaderId&&response.loaderId===request.loaderId&&!!request.loaderId&&response.frameId===request.frameId&&!!request.frameId&&response.nativeBody?.requestFrameId===request.frameId&&response.nativeBody?.responseFrameId===request.frameId&&response.nativeBody?.durableMessages===true&&response.nativeBody?.readBy==='direct native CDP Network.getResponseBody; no HTTP refetch'&&item.nativeBody?.requestId===event.nativeRequestId&&item.nativeBody?.playwrightRequestGuid===event.requestGuid&&item.bodySource==='direct-native-cdp'&&item.bytes===raw.length&&item.sha256===digest&&native?.url===event.url&&native?.method===event.method&&native?.status===503&&native?.bytes===raw.length&&native?.nativeBody?.requestId===event.nativeRequestId&&native?.nativeBody?.playwrightRequestGuid===event.requestGuid&&native?.nativeBody?.complete===true&&native?.nativeBody?.noRefetch===true&&nativeBytes.equals(raw)&&native?.base64===raw.toString('base64')&&native?.sha256===digest;
  if(!valid)issues.push(`Fault ${event.id} native body bytes/hash or actual GUID/native-ID/URL/method/status join is invalid`);
 }
 if(record.nativeFaultCaptureErrors.length)issues.push('Native fault response/body capture reported errors');
 if(record.requestIdentityErrors.length)issues.push('Native fault request identity correlation reported errors');
 if(issues.length){record.nativeFaultCaptureErrors.push(...issues.map(message=>({phase:'raw-join',message})));return false;}return true;
}
async function closeScenario(record,steps){
 for(const [step,close]of steps){try{await close();}catch(error){record.cleanupErrors=record.cleanupErrors||[];record.cleanupErrors.push({step,error:String(error.stack||error)});record.passed=false;record.error=record.error||'Scenario cleanup failed: '+step;}}
}
async function connectivityProbe({url,token}){
 try{const response=await fetch(url,{cache:'no-store',headers:{'X-MediaBrowser-Token':token,Authorization:'MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="velvetfin-rig", Version="1.0", Token="'+token+'"'}});return{url,failed:false,status:response.status};}
 catch(error){return{url,failed:true,error:String(error)};}
}
async function run({browser,base,people,output,api,authFixture}){
 const fixture=require('./fuzz-state'),keys=['adult-history','shared-device-b'],baseline=await fixture.capture(keys,{auth:authFixture,api}),results=[];
 fs.writeFileSync(path.join(output,'scripted-server-baseline.json'),JSON.stringify(baseline,null,2)+'\n');
 try{
 for(const[id,name]of scenarios){
   const record={id,name,startedAt:new Date().toISOString(),passed:false,assertions:[],observations:{},expectedInjectedDiagnostics:[],faultResponses:[]};const responseTasks=[];let page,proxy,proxyBrowser,faults,creds,initialCreds,before,identityStart=0,nativeFaultObserver,tokenObserver,newDevice,accountBodyObserver,accountDiagnostics;
  try{
   record.restoration=await fixture.restore(baseline,{auth:authFixture,api});
   if(name==='established-websocket-drop')proxy=await require('./fault-proxy').create(base);
   const address=proxy?.base||base,person=people['adult-history'];
   if(proxy)proxyBrowser=await launch({base:address,engine:'chromium',layout:'desktop'});
   page=await nativeSession.createPage({browser:proxyBrowser||browser,base:address,user:person.Name,password:person.Password,expectedUserId:person.Id,options:{reducedMotion:'no-preference'}});faults=new Faults(page.context);await faults.install();
    if(name==='account-switch-pending'){
     accountDiagnostics=await sessionDiagnostics.install(page,{kind:'authenticated-native-resume',output,prefix:'vf-0431-'+crypto.randomUUID(),captureNativeAuth:true});
    }
   const bodyScope=nativeFaultScope(name);if(bodyScope)nativeFaultObserver=await require('./native-body').observe(page,{origin:address,pattern:bodyScope.pattern,method:bodyScope.method,statuses:name==='new-device-preferences'?[503,200]:[503]});
   if(['account-switch-pending','startup-settings','expired-token','new-device-preferences'].includes(name))await page.context.addInitScript(require('./lifecycle').instrument);
   page.raw.on('response',response=>{captureFaultResponse(response,{name,record,responseTasks,nativeFaultObserver,page});});
   if(name==='startup-settings')faults.set({pattern:'/Velvetfin/Settings(?:\\?|$)',kind:'status',status:503,times:2});
   if(name==='new-device-preferences'){
    const signed=await authFixture('adult-history'),account={UserId:signed.User.Id,AccessToken:signed.AccessToken};
    newDevice=await prepareNewDeviceVisibility(base,account,api);
    record.observations.newDeviceVisibility=newDevice.proof;
    record.observations.forbiddenIds=newDevice.forbidden;
    await page.context.addInitScript(newDevicePrivacyObserver);
    faults.set({pattern:ownedPreferences,method:'GET',kind:'status',status:503,times:1});
    faults.set({pattern:ownedPreferences,method:'GET',kind:'hold',times:1});
   }
    await page.navigate(new URL('web/#/home',address).href);
    if(accountDiagnostics){
     await accountDiagnostics.verify(person.Id);
     record.setup=await accountDiagnostics.complete();
     assert(record.setup.passed,'initial account session produced unexpected diagnostics');
     record.nativeSession=record.setup.bootstrap;
    }else record.nativeSession=await nativeSession.verify(page);
    creds=await credentials(page);initialCreds=creds;identityStart=page.requests.length;
   let firstPrefsRead;if(name==='account-switch-pending'){record.observations.firstBaselineCurrentUserRead=await readPrefs(page,new URL('Users/'+creds.UserId,address.endsWith('/')?address:address+'/').href,creds.AccessToken);assert(record.observations.firstBaselineCurrentUserRead.status===200&&record.observations.firstBaselineCurrentUserRead.body?.Id?.toLowerCase()===creds.UserId.toLowerCase(),'first-account native identity read failed');firstPrefsRead=await readServer(base,creds,prefsRoute(creds.UserId));record.observations.actualServerPrefsByUser={};record.observations.actualServerPrefsByUser[creds.UserId]={userId:creds.UserId,beforePrefs:firstPrefsRead.body,beforeRead:firstPrefsRead};assert(firstPrefsRead.status===200&&firstPrefsRead.body?.CustomPrefs,'first-account preference baseline read failed');before=firstPrefsRead.body;}else before=await apiGet(base,creds,prefsRoute(creds.UserId));record.before=before;
   if(name==='startup-settings'){
    const routeBefore=page.url;await healthy(page,75000);record.observations.recoveredWithoutNavigation=page.url===routeBefore;assert(record.observations.recoveredWithoutNavigation,'settings recovery navigated instead of repairing the existing home');
    assert(faults.events.length===2&&faults.events.every(event=>event.status===503),'two real startup settings failures were not consumed');
    const last=faults.events.at(-1);assert(Date.now()-last.at<=35000,'home missed the first real backoff after the final settings failure');
    await Promise.all(responseTasks);
    let recovered;
    try{const document=await require('./lifecycle').read(page);recovered={receivedAt:Date.now(),document};}
    catch(error){recovered={receivedAt:Date.now(),captureError:String(error.stack||error)};}
    const failures=record.faultResponses.filter(item=>item.method==='GET'&&item.status===503&&/\/Velvetfin\/Settings(?:\?|$)/i.test(item.url)).map(item=>({faultId:item.faultId,requestGuid:item.requestGuid,url:item.url,status:item.status,observedAt:item.documentObservedAt,document:item.document,captureError:item.documentCaptureError}));
    record.observations.startupRecovery={schema:'scripted-startup-recovery-observation/v1',failures:failures,recovered:recovered};
    assert(failures.length===2&&failures.every(item=>item.requestGuid&&item.observedAt&&item.document&&!item.captureError),'actual startup failure documents were not captured');
    assert(recovered.document&&!recovered.captureError,'actual recovered startup document was not captured');
   }else if(name==='new-device-preferences'){
    const {proof,allowed}=newDevice;
    await observeNewDeviceVisibility({page,base,creds,faults,nativeFaultObserver,proof,allowed,beforePrefs:before});
    record.observations.preferenceFaultClearedAt=proof.releasedAt;
    record.observations.failClosedIds=proof.blocked.browser.items.map(item=>norm(item.id));
    record.observations.finalItemIds=proof.home.browser.items.map(item=>norm(item.id));
   }else{
    await healthy(page);
    if(name==='preference-write-retry'){
     faults.set({pattern:'/DisplayPreferences/velvetfin(?:\\?|$)',method:'POST',kind:'status',status:503,times:1});
     assert(await save(page,{hero:'random'})===false,'injected failed write was reported successful');
     const failedEvent=faults.events.find(event=>event.kind==='status'&&event.method==='POST'&&/\/DisplayPreferences\/velvetfin(?:\?|$)/i.test(event.url));
     await until(()=>!!failedEvent?.completedAt,5000,'failed preference write response was not completed');
     // Page.requests and the failed-write completion use the runner's clock.
     const startedAt=Date.now();
     const [response,read]=await Promise.all([
      page.raw.waitForResponse(row=>row.url()===failedEvent.url&&row.request().method()==='GET',{timeout:5000}),
      readPrefs(page,failedEvent.url,creds.AccessToken),
     ]);
     const finishedAt=Date.now(),requestGuid=response.request()._guid;
     const requests=page.requests.filter(request=>request.method==='GET'&&request.url===read.url&&request.at>=startedAt&&request.at<=finishedAt);
     record.observations.failedWriteRead={...read,browserStartedAt:read.startedAt,browserFinishedAt:read.finishedAt,startedAt,finishedAt,requestGuid};
     assert(requests.length===1&&requestGuid&&requests[0].requestGuid===requestGuid&&requests[0].status===response.status(),
      'the intermediate preference GET must match one exact browser request');
     assert(startedAt>=failedEvent.completedAt&&read.status===200&&response.status()===read.status&&
      JSON.stringify(read.body.CustomPrefs)===JSON.stringify(before.CustomPrefs),
      'failed write was not followed by an actual read proving the saved record stayed unchanged');
     await faults.clear();assert(await save(page,{hero:'random'}),'explicit real retry did not succeed');const saved=await apiGet(base,creds,prefsRoute(creds.UserId));assert(saved.CustomPrefs.hero==='random','retry was not saved by Jellyfin');record.observations.allowedChangedKeys=['hero'];
    }else if(name==='overlapping-saves'){
     faults.set({pattern:'/DisplayPreferences/velvetfin(?:\\?|$)',method:'POST',kind:'reorder',ms:600,times:1});
     const start=page.requests.length;record.observations.results=await page.evaluate(async()=>{const prefs=window.Velvetfin.prefs;return Promise.all([prefs.save({hero:'latest'}),prefs.save({rowsOff:['gems']})]);});
     assert(record.observations.results.every(value=>value===true),'an overlapping save failed');const writes=page.requests.slice(start).filter(request=>request.method==='POST'&&/\/DisplayPreferences\/velvetfin/.test(request.url));
     assert(writes.length===2&&faults.events.length===1&&faults.events[0].deliveredAt,'overlap did not consume the held first real POST');assert(writes[1].at>=faults.events[0].deliveredAt,'second save was dispatched before the first response completed');
     const saved=await apiGet(base,creds,prefsRoute(creds.UserId));assert(saved.CustomPrefs.hero==='latest'&&saved.CustomPrefs.rowsOff==='gems','overlapping writes lost one changed key');record.observations.writes=writes;record.observations.allowedChangedKeys=['hero','rowsOff'];
    }else if(name==='account-switch-pending'){
     accountBodyObserver=await require('./native-body').observe(page,{origin:address,pattern:'/UserItems/Resume(?:\\?|$)|/Velvetfin/HomeReads(?:\\?|$)',
      statuses:[200],trackRetiredDocuments:true});
     await accountBodyObserver.readRetiredDocumentTerminals();
     faults.set({pattern:'/UserItems/Resume\\?(?:[^&#]*&)*Limit=40(?:&|$)|/Velvetfin/HomeReads(?:\\?|$)',kind:'hold',times:1,requestedUserId:creds.UserId,matchesRequest:req=>{
      if(req.method()==='GET')return true;
      if(req.method()!=='POST')return false;
      const headers=req.headers();
      const auth=[headers.authorization,headers['x-emby-authorization'],headers['x-emby-token']].find(Boolean)||'';
      if(!auth.includes(creds.AccessToken))return false;
      try{const list=JSON.parse(req.postData()||'[]');return Array.isArray(list)&&list.some(q=>q?.operation==='UserItems/Resume'&&String(q?.parameters?.Limit??q?.parameters?.limit)==='40');}catch{return false;}
     }});
     await page.reload();
     await until(()=>faults.held.size===1&&faults.events[0]?.responseReceivedAt,15000,'no real old-account Velvetfin Resume response was held');
     const held=faults.events[0],oldRequest=page.requests.find(row=>row.requestGuid===held.requestGuid);
     await page.captureInitiators();
     assert(oldRequest?.type==='fetch'&&/\/velvetfin\/velvetfin\.js/.test(oldRequest.initiatorStack||''),
      'the held request is not the old Velvetfin fetch');
     const lifecycle=require('./lifecycle');
     const holdingDocument=await lifecycle.read(page);
     const first=creds.UserId,firstPrefs=record.before;await logout(page,{nativeOnly:true});const other=people['shared-device-b'];await signIn(page,address,other.Name,other.Password,other.Id);creds=await credentials(page);identityStart=page.requests.length;assert(creds&&creds.UserId!==first,'native account switch did not change accounts');record.observations.firstUser=first;record.observations.secondUser=creds.UserId;
     record.observations.secondBaselineCurrentUserRead=await readPrefs(page,new URL('Users/'+creds.UserId,address.endsWith('/')?address:address+'/').href,creds.AccessToken);assert(record.observations.secondBaselineCurrentUserRead.status===200&&record.observations.secondBaselineCurrentUserRead.body?.Id?.toLowerCase()===creds.UserId.toLowerCase(),'second-account native identity baseline read failed');
     const secondPrefsBeforeRead=await readServer(base,creds,prefsRoute(creds.UserId)),secondPrefsBefore=secondPrefsBeforeRead.body;record.observations.actualServerPrefsByUser[creds.UserId]={userId:creds.UserId,beforePrefs:secondPrefsBefore,beforeRead:secondPrefsBeforeRead};assert(secondPrefsBeforeRead.status===200&&secondPrefsBefore?.CustomPrefs,'second-account preference baseline read failed');await healthy(page);const switchedAt=Date.now();
     const currentUserRead=await readPrefs(page,new URL('Users/'+creds.UserId,address.endsWith('/')?address:address+'/').href,creds.AccessToken);record.observations.currentUserRead=currentUserRead;assert(currentUserRead.status===200&&currentUserRead.body?.Id?.toLowerCase()===creds.UserId.toLowerCase(),'new account current-user request did not return its actual identity');
     const replacementDocument=await lifecycle.read(page);
     const allowed=await require('./allowed-items').get({creds,fetch:route=>apiGet(base,creds,route)});record.observations.allowedItemIds=[...allowed];
     await faults.clear();
     await until(()=>held.deliveredAt,10000,'the old Velvetfin response release did not complete');
     await accountBodyObserver.readRetiredDocumentTerminals();
     record.observations.nativeHeldDisplacement=[...accountBodyObserver.displacedDocumentRequests().values()]
      .find(row=>row.requestGuid===held.requestGuid)||null;
     record.observations.nativeHeldRequests=accountBodyObserver.requestRecords;
     record.observations.heldDocuments={holding:holdingDocument,replacement:replacementDocument};
     const displacement=record.observations.nativeHeldDisplacement;
     const holding=lifecycle.documentIdentity(holdingDocument),replacement=lifecycle.documentIdentity(replacementDocument);
     const retired=displacement&&holding&&replacement&&displacement.nativeRequestId===oldRequest.nativeRequestId
      &&displacement.frameId===holding[0]&&holding[0]===replacement[0]&&displacement.loaderId===holding[1]&&holding[1]!==replacement[1]
      &&norm(holdingDocument.current.userId)===norm(first)&&norm(replacementDocument.current.userId)===norm(creds.UserId);
     assert(oldRequest.status===200&&!page.pending.has(oldRequest.method+' '+oldRequest.url)||retired,
      'neither an actual old response nor exact old-document retirement was observed');
     assert(held.responseStatus===200&&norm(held.requestedUserId)===norm(first)&&held.deliveredAt>=switchedAt,
      'old response was not actually held until the new person signed in');
     record.observations.switchedAt=switchedAt;record.observations.heldVelvetfinRequestGuid=held.requestGuid;
     const ids=await page.evaluate(()=>Array.from(document.querySelectorAll('.mqh-root [data-id]')).map(node=>node.dataset.id.toLowerCase()));assert(ids.every(id=>allowed.has(id)),'late old-account response populated the restricted new account');
     const observed=new(require('./lifecycle').Observation)();await observed.rows(page,creds,route=>apiGet(base,creds,route),allowed);record.observations.accountChecks=observed.checks;assert(!observed.failures().length,'late data no longer belongs to the current person\'s My List, watched or Continue Watching state');
     const secondPrefsAfterRead=await readServer(base,creds,prefsRoute(creds.UserId)),secondPrefsAfter=secondPrefsAfterRead.body;record.observations.actualServerPrefsByUser[creds.UserId]={...record.observations.actualServerPrefsByUser[creds.UserId],userId:creds.UserId,afterPrefs:secondPrefsAfter,afterRead:secondPrefsAfterRead};assert(secondPrefsAfterRead.status===200&&secondPrefsAfter?.CustomPrefs,'second-account preference after-read failed');assert(JSON.stringify(secondPrefsAfter.CustomPrefs)===JSON.stringify(secondPrefsBefore.CustomPrefs),'account switch changed the second account preference record');}else if(name==='slow-images'){
     faults.set({pattern:'/Images/',kind:'delay',ms:3000});await page.reload();await healthy(page);await until(()=>faults.events.length>0,15000,'no real images were delayed');
     await page.raw.mouse.move(1,1);const first=await page.evaluate(()=>document.querySelector('.mqh-slide.is-active')?.dataset.id);assert(first,'image-delay fixture has no active hero');await page.waitFor(id=>document.querySelector('.mqh-slide.is-active')?.dataset.id!==id,{timeout:25000},first);record.observations.advancedFrom=first;record.observations.advancedTo=await page.evaluate(()=>document.querySelector('.mqh-slide.is-active')?.dataset.id);
    }else if(name==='all-requests-slow'){
     faults.set({pattern:'.',kind:'delay',ms:3000});const start=Date.now();await page.reload();await healthy(page,60000);assert(faults.events.some(event=>event.plannedDelayMs===3000),'three-second network delay was not actually applied');record.observations.realElapsedMs=Date.now()-start;
     await faults.clear();
     await until(()=>faults.events.every(event=>Number.isFinite(event.completedAt)),15000,'delayed routes did not finish their interception');
    }else if(name==='offline-twenty-seconds'){
     const url=new URL('Velvetfin/Settings',address.endsWith('/')?address:address+'/').href,onlineBefore=await page.evaluate(connectivityProbe,{url,token:creds.AccessToken});record.observations.offlinePrecondition={url,cacheMode:'no-store',onlineBefore};assert(!onlineBefore.failed&&onlineBefore.status===200,'the authenticated transport probe did not work before going offline');const start=Date.now();let probe,offline;
     await page.context.setOffline(true);try{offline=await page.evaluate(()=>navigator.onLine===false);probe=await page.evaluate(connectivityProbe,{url,token:creds.AccessToken});await sleep(20000);}finally{await page.context.setOffline(false);}
     const end=Date.now(),online=await page.evaluate(()=>navigator.onLine===true),restored=await page.evaluate(connectivityProbe,{url,token:creds.AccessToken});
     record.observations.offlineWindow={start,end,url,cacheMode:'no-store',onlineBefore,offlineNavigator:offline,onlineNavigator:online,probe,restored,restoredStatus:restored.status};assert(end-start>=20000&&offline&&online&&probe.failed&&!restored.failed&&restored.status===200,'actual offline transport or restoration was not proven');await healthy(page,45000);
    }else if(name==='abandoned-request'){
     faults.set({pattern:'/Items\\?|/Velvetfin/HomeReads(?:\\?|$)',kind:'never',times:1,matchesRequest:req=>req.method()==='GET'||(req.method()==='POST'&&(()=>{try{const list=JSON.parse(req.postData()||'[]');return Array.isArray(list)&&list.some(q=>q?.operation==='Items');}catch{return false;}})())});await page.raw.mouse.wheel(0,16000);await until(()=>faults.pending.size===1,15000,'no actual request remained unanswered');const pending=faults.events.find(event=>event.kind==='never'&&faults.pending.size===1);assert(pending?.requestGuid,'unanswered Items request has no actual request GUID');const pendingObservedAt=Date.now();
     let navigatedAt;
     await until(()=>{
      navigatedAt=Date.now();
      return navigatedAt>pendingObservedAt;
     },1000,'the navigation clock did not advance after observing the pending request');
     await page.navigate(new URL('web/#/mypreferencesmenu',address).toString());
     const destination=page.url;
     await faults.clear();
     const clearedAt=Date.now();
     await sleep(600);
     await until(()=>Date.now()-clearedAt>=600,1000,'the post-clear clock did not measure the full settle interval');
     const visibleHome=await page.raw.locator('.mqh-root:visible').count();
     assert(page.url===destination&&!visibleHome,'abandoned request revived its old home route');
     const observedAt=Date.now();
     record.observations.destination=destination;
     record.observations.abandonedRequest={requestGuid:pending.requestGuid,pendingObservedAt,navigatedAt,clearedAt,observedAt};
    }else if(name==='established-websocket-drop'){
     await until(()=>page.sockets.some(socket=>!socket.closedAt&&socket.receivedFrames>0),15000,'no live native authenticated WebSocket received a frame');const previous=page.sockets.length;
     const dropped=proxy.dropWebSockets();assert(dropped.count>0,'proxy did not drop an established socket');record.observations.dropped=dropped;
     await until(()=>page.sockets.slice(previous).some(socket=>!socket.closedAt&&socket.receivedFrames>0),45000,'native client did not reconnect and receive a real server frame');record.observations.sockets=page.sockets;await healthy(page);
    }else if(name==='server-restart'){
     const journey=await runOne('J-24',page,address,creds,output);
     record.observations.journey=journey;
     assert(journey.status==='pass','actual owned-server restart journey failed: '+journey.error);
    }else if(name==='expired-token'){
     const tokenSha256=crypto.createHash('sha256').update(creds.AccessToken).digest('hex'),control={userId:creds.UserId,tokenSha256};record.observations.tokenRevocation=control;
     await require('./lazy-settlement').settle(page,{userId:creds.UserId,phase:'before token revocation'});
     control.preRevocationSettlement=await require('./sequence-settlement').settle(page,faults);
     control.before=await revocationControl(base,creds,'GET','/Users/'+creds.UserId);assert(control.before.status===200&&JSON.parse(control.before.rawBody).Id.toLowerCase()===creds.UserId.toLowerCase(),'owned fixture token was not authorized before revocation');
     control.logout=await revocationControl(base,creds,'POST','/Sessions/Logout');assert([200,204].includes(control.logout.status),'owned fixture token was not invalidated');control.denied=await revocationControl(base,creds,'GET','/Users/'+creds.UserId);assert(control.denied.status===401,'the expired fixture token still authorized a request');
     tokenObserver=await observeExpiredTokenReload(page,address);
     control.reloadStartedAt=Date.now();
     const [response]=await Promise.all([page.raw.waitForResponse(candidate=>
      candidate.status()===401&&candidate.url()===tokenObserver.url&&candidate.request().method()==='GET'
       &&candidate.request().frame()===page.raw.mainFrame(),{timeout:30000}),page.reload()]);
     const request=response.request();
     const ledger=page.requests.filter(row=>row.requestGuid===request._guid);
     const [original,headers]=await Promise.all([tokenObserver.body.readResponse(response),request.allHeaders()]);
     control.browserResponse=original;
     control.browserRequest={requestGuid:request._guid,nativeRequestId:original.requestId,url:response.url(),
      method:request.method(),status:response.status(),at:ledger[0]?.at,tokenSha256:nativeRequestTokenHash(headers)};
     await page.waitFor(()=>!document.querySelector('.mqh-root,.mqh-hero,.mqx-hbtn')
      &&Array.from(document.querySelectorAll('#txtManualName,.btnManual,.userSelectionItem')).some(node=>node.getClientRects().length>0),{timeout:30000});
     record.observations.loggedOutDocument=await require('./lifecycle').read(page);
     record.observations.loggedOut=await domSummary(page);
     record.observations.loggedOutAt=Date.now();
     await tokenObserver.body.collect();
     tokenObserver.socket.join();
     control.nativeRequests=tokenObserver.body.requestRecords;
     control.nativeResponses=tokenObserver.body.records;
     control.captureErrors=tokenObserver.body.captureErrors;
     control.socketHandshakes=tokenObserver.socket.handshakes;
     assert(ledger.length===1&&ledger[0].nativeRequestId===original.requestId&&control.browserRequest.tokenSha256===tokenSha256
      &&(original.nativeBody?.complete===true&&!original.bodyError||emptyCancelledDenial(original)),
      'native reload did not capture the exact old-token System/Info denial');
     assert(!control.captureErrors.length,'native reload response capture failed');
     const refreshed=await authFixture('adult-history'),fresh={UserId:refreshed.User.Id,AccessToken:refreshed.AccessToken};assert(fresh.UserId.toLowerCase()===creds.UserId.toLowerCase(),'fresh fixture read changed account');control.afterRead=await readServer(base,fresh,prefsRoute(fresh.UserId));assert(control.afterRead.status===200&&JSON.stringify(control.afterRead.body?.CustomPrefs)===JSON.stringify(before.CustomPrefs),'token revocation changed persisted preferences');
    }
   }
   await page.captureInitiators();
   const summary=await domSummary(page);record.observations.finalDom=summary;
   if(!['abandoned-request','expired-token'].includes(name))assert(summary.roots===1&&summary.heroes===1,'recovery did not leave exactly one home and hero');
   for(const request of page.requests.slice(identityStart)){const url=new URL(request.url),uid=url.searchParams.get('userId')||url.searchParams.get('UserId');assert(!uid||uid.toLowerCase()===creds.UserId.toLowerCase(),'new request carries another fixture account identity');}
   record.assertions.push('visible','requests');
   if(name!=='expired-token'){
    let afterCreds=creds,afterRead,after;if(name==='account-switch-pending'){const signed=await authFixture('adult-history');afterCreds={UserId:signed.User.Id,AccessToken:signed.AccessToken};assert(afterCreds.UserId.toLowerCase()===initialCreds.UserId.toLowerCase(),'refreshed first-account server-read identity changed');afterRead=await readServer(base,afterCreds,prefsRoute(afterCreds.UserId));record.observations.actualServerPrefsByUser[afterCreds.UserId].afterRead=afterRead;record.observations.actualServerPrefsByUser[afterCreds.UserId].afterPrefs=afterRead.body;assert(afterRead.status===200&&afterRead.body?.CustomPrefs,'first-account preference after-read failed');after=afterRead.body;}else after=await apiGet(base,afterCreds,prefsRoute(afterCreds.UserId));const changed=Object.keys({...before.CustomPrefs,...after.CustomPrefs}).filter(key=>before.CustomPrefs[key]!==after.CustomPrefs[key]);assert(changed.every(key=>(record.observations.allowedChangedKeys||[]).includes(key)),'scenario overwrote an unrelated saved preference');record.after=after;if(name==='account-switch-pending'){record.observations.actualServerPrefsByUser[afterCreds.UserId].afterPrefs=after;record.observations.actualServerPrefsByUser[afterCreds.UserId].afterRead=afterRead;}
   }else record.after=record.observations.tokenRevocation.afterRead.body;record.assertions.push('state');
   // Expected injected failures remain in raw evidence. No unmatched exception,
   // native error or Velvetfin warning is silently removed from a positive run.
    await Promise.all(responseTasks);
    if(accountDiagnostics){
     Object.assign(record,await accountDiagnostics.finish());
     const raw=record.rawDiagnostics;
     record.authQualification=accountDiagnostics.qualifyRaw(raw,record.setup.bootstrap,{accountSwitch:[person.Id,people['shared-device-b'].Id]});
     const failures=sessionDiagnostics.unexpected(raw,{allowAvailability:false,authQualification:record.authQualification});
     record.unexpected={
      console:failures.filter(row=>row.kind==='console').map(row=>row.entry),
      responses:failures.filter(row=>row.kind==='HTTP').map(row=>row.entry),
      exceptions:raw.exceptions,
      native:failures.filter(row=>!['console','HTTP','exception'].includes(row.kind))
     };
     assert(raw.nativeAuthTrace?.errors?.length===0&&!raw.nativeAuthTraceError,'native sign-out diagnostic capture was incomplete');
     assert(!failures.length,'scenario produced an unexpected native sign-out diagnostic');
    }else if(name==='expired-token'){
     record.unexpected=expiredTokenDiagnostics(record,page);
     assert(Object.values(record.unexpected).every(rows=>rows.length===0),'unexpected diagnostics after cached-token revocation');
    }else{
     const injected=faults.events;
     const matches=entry=>injected.some(event=>event.kind==='status'&&event.injected&&!event.error&&record.faultResponses.some(response=>response.faultId===String(event.id)&&response.url===event.url&&response.status===event.status&&response.sha256===event.bodySha256)&&entry.at>=event.at&&entry.at<=(event.completedAt||event.at)+1500&&(entry.url===event.url&&(entry.status===event.status||new RegExp('status of '+event.status+'(?: |$)').test(entry.text||''))||name==='preference-write-retry'&&entry.type==='warning'&&/^\[Velvetfin\] preferences could not be confirmed and saved; existing server choices were preserved/.test(entry.text||'')))||offlineProof.matches({...record,requests:page.requests,failedRequests:page.failedRequests,sockets:page.sockets},entry);
     record.expectedInjectedDiagnostics=[...page.console,...page.badResponses].filter(matches);
     const unexpectedConsole=page.console.filter(entry=>['error','warning'].includes(entry.type)&&!expectedNative(page,entry)&&!matches(entry)),unexpectedResponses=page.badResponses.filter(entry=>!expectedNative(page,entry)&&!matches(entry));
     record.unexpected={console:unexpectedConsole,responses:unexpectedResponses,exceptions:page.exceptions};
     assert(!unexpectedConsole.length&&!unexpectedResponses.length&&!page.exceptions.length,'scenario produced an unexpected console/HTTP/exception failure');
    }
    record.assertions.push('console');
   record.passed=true;
  }catch(error){record.error=String(error.stack||error);}
  finally{
    if(accountDiagnostics&&!record.rawDiagnostics)await closeScenario(record,[['retain account diagnostics',async()=>Object.assign(record,await accountDiagnostics.finish())]]);
   if(accountBodyObserver)await closeScenario(record,[['close account body observer',()=>accountBodyObserver.close()]]);
    if(page){await Promise.all(responseTasks);const diagnostics=record.rawDiagnostics||page;record.requests=diagnostics.requests;record.console=diagnostics.console;record.badResponses=diagnostics.badResponses;record.failedRequests=diagnostics.failedRequests;record.exceptions=diagnostics.exceptions;record.sockets=diagnostics.sockets;record.faults=faults?.events||[];
    if(nativeFaultObserver){try{await nativeFaultObserver.collect();if(!retainNativeFaultEvidence(record,page,nativeFaultObserver,name)){record.passed=false;record.error=record.error||'Scoped native response/body/request capture was incomplete or ambiguous';}}catch(error){record.nativeFaultCaptureErrors=[...(record.nativeFaultCaptureErrors||[]),{phase:'collect',message:String(error.stack||error)}];record.passed=false;record.error=record.error||'Direct native response capture failed';}}
     record.unhandledRejections=record.rawDiagnostics?.unhandledRejections??await page.evaluate(()=>Array.isArray(window.__vfUnhandled)?window.__vfUnhandled:null).catch(()=>null);if(!Array.isArray(record.unhandledRejections)||record.unhandledRejections.length){record.passed=false;record.error=record.error||'Unhandled rejection tracking was unavailable or nonempty';}await page.screenshot(path.join(output,'scripted-'+name+'.png')).catch(()=>{});}
    if(page){record.nativeSession=record.setup?.bootstrap||page.nativeSessionBootstrap;record.bootstrapHandshakes=record.rawDiagnostics?.handshakes||page.bootstrapHandshakes;record.blockedRequests=(proxyBrowser||browser).blocked;}
    await closeScenario(record,[...(faults?[['clear faults',()=>faults.clear()]]:[]),...(nativeFaultObserver?[['close native body observer',()=>nativeFaultObserver.close()]]:[]),...(tokenObserver?[['close token observer',()=>tokenObserver.close()]]:[]),...(page?[['detach native session',()=>accountDiagnostics?accountDiagnostics.close():nativeSession.detach(page)],['close context',()=>page.context.close()]]:[]),...(proxyBrowser?[['close proxy browser',()=>proxyBrowser.close()]]:[]),...(proxy?[['close proxy',()=>proxy.close()]]:[])]);
   record.finishedAt=new Date().toISOString();results.push(record);fs.writeFileSync(path.join(output,'scripted-recovery-receipt.json'),JSON.stringify({schema_version:1,passed:results.length===scenarios.length&&results.every(result=>result.passed),required:scenarios,results},null,2)+'\n');
  }
 }
 }finally{await fixture.restore(baseline,{auth:authFixture,api});}
 return{passed:results.length===scenarios.length&&results.every(result=>result.passed),results,behaviorIds:results.filter(result=>result.passed).map(result=>result.id)};
}
module.exports={run,scenarios,captureFaultResponse,retainNativeFaultEvidence,closeScenario};
