// proves: VF-0387, VF-0484
'use strict';
const fs=require('node:fs'),crypto=require('node:crypto');
const {credentials}=require('./run');
const playback=require('./playback');
const {nativeHeaders}=require('./native-probe-auth');
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const arg=name=>{const i=process.argv.indexOf('--'+name);assert(i>=0&&process.argv[i+1],'J28 missing '+name);return process.argv[i+1];};
const stable=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a.localeCompare(b))):v);
const same=(a,b)=>stable(a)===stable(b);
const norm=id=>String(id||'').replace(/-/g,'').toLowerCase();
async function bounded(label,task,ms){let timer;try{return await Promise.race([task(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('J28 '+label+' timed out')),ms);})]);}finally{clearTimeout(timer);}}
const CONFIG='Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration';
const phaseQuietMs=500;
const prefRoute=id=>`DisplayPreferences/velvetfin?userId=${encodeURIComponent(id)}&client=velvetfin`;
// This uses the real signed-in browser's Client, Device, DeviceId, Version and
// token for all account-scoped operations, never the synthetic Rig identity.
async function auth(page){const c=await credentials(page);assert(c?.AccessToken&&c.UserId,'J28 native credentials absent');const n=await nativeHeaders(page,c.AccessToken);assert(norm(n.userId)===norm(c.UserId),'J28 Native SDK and credential actor differ');return n;}
async function request(n,method,route,body,ledger){
 const raw=body===undefined?null:JSON.stringify(body),headers={...n.headers,...(body===undefined?{}:{'Content-Type':'application/json'})};
 const row=ledger?{method,route,startedAt:Date.now(),requestBody:raw,headerSha256:Object.fromEntries(Object.entries(headers).map(([k,v])=>[k,crypto.createHash('sha256').update(v).digest('hex')]))}:null;
 if(row){assert(raw===null||Buffer.byteLength(raw)<=1048576,'J28 preference request exceeds ledger bound');ledger.push(row);}
 try{const response=await fetch(new URL(route,n.base.replace(/\/$/,'')+'/'),{method,headers,body:raw===null?undefined:raw,signal:AbortSignal.timeout(15000)});if(row)row.status=response.status;let text;if(row){const chunks=[];let size=0;for await(const chunk of response.body||[]){size+=chunk.length;if(size>1048576)throw Error('J28 preference response exceeds ledger bound');chunks.push(chunk);}text=Buffer.concat(chunks).toString('utf8');row.completedAt=Date.now();row.responseBytes=size;row.responseSha256=crypto.createHash('sha256').update(text).digest('hex');row.responseBody=text;}else text=await response.text();
  assert(response.ok,`J28 ${method} ${route.split('?')[0]} HTTP ${response.status}`);if(!text)return null;try{return JSON.parse(text);}catch{if(method==='GET')throw Error('J28 expected JSON response');return text;}
 }catch(error){if(row){row.completedAt??=Date.now();row.error=String(error.message||error);}throw error;}
}
function preferenceResetErrors(original,readback){
 if(!original||!readback||!original.CustomPrefs||!readback.CustomPrefs)return ['preference record missing'];
 const strip=value=>Object.fromEntries(Object.entries(value).filter(([key])=>!['look','theme'].includes(key)));
 const issues=[];if(readback.CustomPrefs.look!==''||readback.CustomPrefs.theme!=='on')issues.push('look/theme reset did not persist');
 if(!same(strip(original.CustomPrefs),strip(readback.CustomPrefs)))issues.push('unrelated CustomPrefs changed');
 const outer=value=>Object.fromEntries(Object.entries(value).filter(([key])=>key!=='CustomPrefs'));
 if(!same(outer(original),outer(readback)))issues.push('unrelated preference fields changed');return issues;
}
// Dashboard scan/loading controls and player time/volume sliders change for
// reasons unrelated to theme. Fixed link/button sets below retain every class,
// label, computed style and viewport rectangle. Dashboard appearance can change;
// its native controls remain intact; player palette, font and corners can change.
async function session(admin,item){const deadline=Date.now()+10000;do{const list=await request(admin,'GET','Sessions');const found=list.find(x=>norm(x.UserId)===norm(admin.userId)&&x.NowPlayingItem?.Id===item.Id);if(found)return found;await new Promise(resolve=>setTimeout(resolve,200));}while(Date.now()<deadline);throw Error('J28 owned Native playback session missing');}
// Jellyfin 12 Home loads its tab controller asynchronously. Its controller's
// loadSections creates these Native sections only after actor/views resolution.
// Keep the document mounted until that witness and its requests have settled.
function pendingEvidence(page,origin){
 const safe=value=>{try{const u=new URL(value);return u.origin+u.pathname;}catch{return null;}};
 const entries=[...page.pendingByRequest.keys()];return {at:Date.now(),count:entries.length,truncated:entries.length>80,entries:entries.slice(0,80).map(r=>{const record=page.requestRecords.get(r)||{};let timing=null,frame=null,frameId=null;try{timing=r.timing();}catch{}try{const f=r.frame();frame=safe(f.url());frameId=f._guid||null;}catch{}return {requestGuid:record.requestGuid||r._guid||null,nativeRequestId:record.nativeRequestId||null,method:r.method(),url:safe(r.url()),type:r.resourceType(),status:record.status??null,observedAt:record.at??null,timingStartTime:timing?.startTime??null,frameId,frameUrl:frame,currentDocument:origin?{timeOrigin:origin.timeOrigin,url:safe(origin.url)}:null,loaderId:null,association:'unresolved'};})};
}
async function nativeHomeReady(page,actor,trace){
 const deadline=Date.now()+30000,remaining=()=>{const ms=deadline-Date.now();assert(ms>0,'J28 Native Home readiness deadline exceeded');return ms;};
 trace.startedAt=Date.now();
 try{
  const origin=await page.waitFor(id=>{const root=document.querySelector('#indexPage:not(.hide) #homeTab > .sections.homeSectionsContainer');const uid=String(window.ApiClient?.getCurrentUserId?.()||'').replace(/-/g,'').toLowerCase();return root?.querySelector('.verticalSection')&&uid===id?{timeOrigin:performance.timeOrigin,url:location.href,uid,sections:root.querySelectorAll('.verticalSection').length}:null;},{timeout:remaining()},norm(actor));
  trace.nativeSections=origin;trace.pendingObservations=[pendingEvidence(page,origin)];
  while(true){
   await page.raw.waitForLoadState('networkidle',{timeout:remaining()});
   const current=await bounded('Native Home two animation frames',()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{const root=document.querySelector('#indexPage:not(.hide) #homeTab > .sections.homeSectionsContainer');resolve({timeOrigin:performance.timeOrigin,url:location.href,uid:String(window.ApiClient?.getCurrentUserId?.()||'').replace(/-/g,'').toLowerCase(),sections:root?.querySelectorAll('.verticalSection').length||0});})))),remaining());
   assert(current.timeOrigin===origin.timeOrigin&&current.url===origin.url&&current.uid===origin.uid&&current.sections>0,'J28 Native Home document or controller changed while settling');
   const pending=pendingEvidence(page,origin);trace.pendingObservations.push(pending);if(trace.pendingObservations.length>16)trace.pendingObservations.splice(1,1);
   if(pending.count===0){trace.completedAt=Date.now();trace.afterFrames=current;trace.pending=0;return;}
   const waitMs=remaining();await new Promise((resolve,reject)=>{let timer;const finish=error=>{clearTimeout(timer);page.raw.off('requestfinished',done);page.raw.off('requestfailed',done);error?reject(error):resolve();};const done=()=>finish();page.raw.on('requestfinished',done);page.raw.on('requestfailed',done);timer=setTimeout(()=>finish(Error('J28 Native Home pending requests did not settle')),waitMs);if(page.pendingByRequest.size===0)finish();});
  }
 }catch(error){trace.failedAt=Date.now();trace.error=String(error.message||error);trace.pendingAtFailure=pendingEvidence(page,trace.nativeSections);throw error;}
}
// Drain all observed requests without assigning them to a document or deleting
// ledger entries. Check actor and document stability around network idle and
// two frames; the blank boundary is checked separately before the next load.
async function settleBoundary(page,actor,trace,quietMs=0){
 const deadline=Date.now()+30000,remaining=()=>{const ms=deadline-Date.now();assert(ms>0,'J28 phase boundary deadline exceeded');return ms;};trace.startedAt=Date.now();
 try{const origin=await page.evaluate(()=>({timeOrigin:performance.timeOrigin,url:location.href,uid:String(window.ApiClient?.getCurrentUserId?.()||'').replace(/-/g,'').toLowerCase()}));trace.origin=origin;if(actor)assert(origin.uid===norm(actor),'J28 outgoing actor differs');else assert(origin.url==='about:blank','J28 blank boundary missing');trace.pendingObservations=[pendingEvidence(page,origin)];
  while(true){
   await page.raw.waitForLoadState('networkidle',{timeout:remaining()});
   // Same-document Home navigation can queue row reads well after networkidle.
   const requestsBefore=quietMs?page.requests.length:0;
   if(quietMs)await bounded('phase boundary quiet window',()=>new Promise(resolve=>setTimeout(resolve,quietMs)),remaining());
   const current=await bounded('phase boundary two animation frames',()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve({timeOrigin:performance.timeOrigin,url:location.href,uid:String(window.ApiClient?.getCurrentUserId?.()||'').replace(/-/g,'').toLowerCase()}))))),remaining());
   assert(current.timeOrigin===origin.timeOrigin&&current.url===origin.url&&current.uid===origin.uid,'J28 phase boundary document or actor changed');
   const pending=pendingEvidence(page,origin);
   trace.pendingObservations.push(pending);
   if(trace.pendingObservations.length>16)trace.pendingObservations.splice(1,1);
   if(pending.count===0){
    if(quietMs&&page.requests.length!==requestsBefore)continue;
    trace.completedAt=Date.now();trace.pending=0;return origin;
   }
   const waitMs=remaining();await new Promise((resolve,reject)=>{let timer;const finish=error=>{clearTimeout(timer);page.raw.off('requestfinished',done);page.raw.off('requestfailed',done);error?reject(error):resolve();};const done=()=>finish();page.raw.on('requestfinished',done);page.raw.on('requestfailed',done);timer=setTimeout(()=>finish(Error('J28 phase boundary pending requests did not settle')),waitMs);if(page.pendingByRequest.size===0)finish();});
  }
 }catch(error){trace.failedAt=Date.now();trace.error=String(error.message||error);trace.pendingAtFailure=pendingEvidence(page,trace.origin);throw error;}
}
async function navigateBlank(page){await page.captureInitiators();if(page.beforeTelemetryNavigation)await page.beforeTelemetryNavigation('before-navigate');await page.raw.goto('about:blank',{waitUntil:'domcontentloaded',timeout:45000});}
async function phaseDocument({settleOutgoing,openBlank,settleBlank,openHome,verifyFresh}){const previous=await settleOutgoing();await openBlank();await settleBlank();await openHome();await verifyFresh(previous);}
async function freshPhaseHome(page,base,actor,trace){await phaseDocument({settleOutgoing:()=>settleBoundary(page,actor,trace.outgoing={},phaseQuietMs),openBlank:()=>navigateBlank(page),settleBlank:()=>settleBoundary(page,null,trace.blank={}),openHome:()=>page.navigate(new URL('web/#/home',base).toString()),verifyFresh:async previous=>{const current=await page.evaluate(()=>({timeOrigin:performance.timeOrigin,url:location.href}));trace.fresh=current;assert(current.timeOrigin!==previous.timeOrigin&&new URL(current.url).hash.split('?')[0]==='#/home','J28 phase did not load a fresh Home document');}});}
async function beforeRoutes(page,e){const current=await auth(page);const trace={};e.server.nativeHomeBeforeRoutes=trace;await nativeHomeReady(page,current.userId,trace);}
async function capture(page,kind){return page.evaluate(kind=>{
 const root=document.querySelector(kind==='dashboard'?'#dashboardPage':'#videoOsdPage');
 if(!root)return null;
 const visible=n=>{const r=n.getBoundingClientRect(),s=getComputedStyle(n);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden';};
 const selectors=kind==='dashboard'?['a[href*="/dashboard/settings"]','a[href*="/dashboard/devices"]','a[href*="/dashboard/activity"]']:['.btnPreviousTrack','.btnRewind','.btnPause','.btnFastForward','.btnNextTrack','.btnSubtitles','.btnAudio','.buttonMute','.btnVideoOsdSettings','.btnFullscreen'];
 const controls=selectors.map(selector=>{const n=root.querySelector(selector);if(!n)return {selector,missing:true};const r=n.getBoundingClientRect(),s=getComputedStyle(n);return {selector,tag:n.tagName,classes:n.className,aria:n.getAttribute('aria-label'),title:n.getAttribute('title'),href:n.getAttribute('href'),disabled:!!n.disabled,visible:visible(n),rect:{x:r.x,y:r.y,width:r.width,height:r.height},style:{color:s.color,background:s.backgroundColor,font:s.fontFamily,fontSize:s.fontSize,border:s.borderRadius,display:s.display,opacity:s.opacity}};});
 const pause=root.querySelector('.btnPause');let hit=null;if(kind==='player'&&pause){const r=pause.getBoundingClientRect(),top=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);hit=!!top&&(top===pause||pause.contains(top));}
 const playbackState=kind==='player'?{document:performance.timeOrigin,paused:document.querySelector('video')?.paused??null}:{};
 return {root:{id:root.id,classes:root.className,visible:visible(root)},theme:{active:!!document.querySelector('#velvetfin-theme')&&!document.querySelector('#velvetfin-theme').disabled,dashboardActive:!!document.querySelector('#velvetfin-dashboard')&&!document.querySelector('#velvetfin-dashboard').disabled,actor:window.ApiClient?.getCurrentUserId?.()||null},foreign:root.querySelectorAll('[class*=mq-],[class*=mqh-],[class*=mqx-]').length,controls,hit,...playbackState};
 },kind);}
async function returnFromPlayer(page,layout){
 await page.evaluate(()=>{location.hash='/home';});
 return page.waitFor(tv=>{
  const visible=node=>!!node?.getClientRects().length&&getComputedStyle(node).visibility==='visible';
  const tab=document.querySelector('#indexPage:not(.hide) #homeTab');
  const card=tab?.querySelector(tv?'.card[data-id]':'.mqh-root .mqh-card[data-id]');
  if(location.hash.split('?')[0]!=='#/home'||!visible(card))return null;
  const theme=document.querySelector('#velvetfin-theme'),dashboard=document.querySelector('#velvetfin-dashboard');
  return {document:performance.timeOrigin,visible:true,actor:window.ApiClient?.getCurrentUserId?.()||null,
   active:!!theme&&!theme.disabled,dashboardActive:!!dashboard&&!dashboard.disabled,
   rgb:getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb').trim(),
   playerVisible:visible(document.querySelector('#videoOsdPage:not(.hide)')),
   playing:[...document.querySelectorAll('video')].some(video=>!video.paused&&!video.ended)};
 },{timeout:20000},layout==='tv');
}
async function captureGeneral(page){return page.evaluate(()=>{
 const root=document.querySelector('#dashboardGeneralPage.page.type-interior:not(.hide)');if(!root)return null;
 const visible=n=>{const r=n.getBoundingClientRect(),s=getComputedStyle(n);return n.isConnected&&r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&!n.closest('.hide,[hidden],[aria-hidden="true"]');};
 const snap=n=>{const r=n.getBoundingClientRect(),s=getComputedStyle(n);return {tag:n.tagName,id:n.id,classes:n.className,type:n.getAttribute('type'),name:n.getAttribute('name'),disabled:!!n.disabled,visible:visible(n),rect:{x:r.x,y:r.y,width:r.width,height:r.height},style:{color:s.color,background:s.backgroundColor,borderColor:s.borderColor,font:s.fontFamily,fontSize:s.fontSize}};};
 const nodes=Array.from(root.querySelectorAll('input,select,textarea,button')).filter(visible);
 return {root:snap(root),controls:nodes.map(snap),theme:{dashboardActive:!!document.querySelector('#velvetfin-dashboard')&&!document.querySelector('#velvetfin-dashboard').disabled,actor:window.ApiClient?.getCurrentUserId?.()||null},foreign:root.querySelectorAll('[class*=mq-],[class*=mqh-],[class*=mqx-]').length};
 });}
function generalConfigChangedFields(expected,actual){
 if(!expected||!actual||typeof expected!=='object'||typeof actual!=='object'||Array.isArray(expected)||Array.isArray(actual))return ['<configuration>'];
 return [...new Set([...Object.keys(expected),...Object.keys(actual)])].sort().filter(key=>!same(expected[key],actual[key])).map(key=>/^[A-Za-z][A-Za-z0-9]{0,63}$/.test(key)?key:'<unrecognized field>');
}
function cachePathShape(object){
 if(!object||!Object.prototype.hasOwnProperty.call(object,'CachePath'))return 'missing';const value=object.CachePath;
 if(value===null)return 'null';if(typeof value==='string')return value.length?'nonempty string':'empty string';return typeof value;
}
function generalSaveErrors(original,posted,saved,expectedName,cacheValue){
 const issues=[];if(!posted||!saved||!same(posted,saved))issues.push('native submission and readback differ');
 if(saved?.ServerName!==expectedName)issues.push('ServerName did not persist');
 if(posted?.CachePath!==cacheValue)issues.push('CachePath does not match native form');
 if(!same(original?.CachePath,posted?.CachePath)&&!((cachePathShape(original)==='null'||cachePathShape(original)==='missing')&&posted?.CachePath===''))issues.push('unexpected CachePath normalization ('+cachePathShape(original)+' to '+cachePathShape(posted)+')');
 if(generalConfigChangedFields(original,saved).some(k=>k!=='ServerName'&&k!=='CachePath'))issues.push('unrelated configuration changed');
 return issues;
}
const configHash=value=>crypto.createHash('sha256').update(stable(value)).digest('hex');
function reloadNameShape(expected,actual){
 return {expectedLength:typeof expected==='string'?expected.length:null,actualLength:typeof actual==='string'?actual.length:null,trimEqual:typeof expected==='string'&&typeof actual==='string'&&expected.trim()===actual.trim(),hashEqual:typeof expected==='string'&&typeof actual==='string'&&configHash(expected)===configHash(actual)};
}
async function finishGeneralSave(primary,drain,restore){
 const failures=primary?[primary]:[];try{await drain();}catch(error){failures.push(error);}try{await restore();}catch(error){failures.push(error);}
 if(failures.length)throw new AggregateError(failures,'J28 General save, drain or restoration failed: '+failures.map(e=>String(e.message||e)).join(' | '));
}
// Jellyfin Web persists its React Query state for 12.x. Retire only the
// General configuration query so this test observes the native GET on reload.
function retireGeneralQuery({origin,actor}){
 const owns=()=>location.href===origin.url&&performance.timeOrigin===origin.timeOrigin&&
  String(window.ApiClient?.getCurrentUserId?.()||'').replace(/-/g,'').toLowerCase()===actor;
 if(!owns())throw Error('J28 General document or actor changed before query retirement');
 return new Promise((resolve,reject)=>{
  const open=indexedDB.open('keyval-store');let absent=false;
  open.onupgradeneeded=()=>{absent=true;open.transaction.abort();};
  open.onerror=()=>{if(absent&&open.error?.name==='AbortError')resolve(0);else reject(Error('J28 General query database could not open'));};
  open.onsuccess=()=>{
   const db=open.result;
   if(!db.objectStoreNames.contains('keyval')){db.close();resolve(0);return;}
   const tx=db.transaction('keyval','readwrite'),store=tx.objectStore('keyval');let removed=0,failure;
   tx.oncomplete=()=>{db.close();resolve(removed);};
   tx.onabort=()=>{db.close();reject(failure||Error('J28 General query retirement did not commit'));};
   const key='jellyfin-query-cache',read=store.get(key);
   read.onsuccess=()=>{
    try{
     if(!owns())throw Error('J28 General document or actor changed during query retirement');
     const state=read.result;if(state===undefined)return;
     const queries=state.clientState?.queries;
     if(!Array.isArray(queries))throw Error('J28 General persisted query cache has an unexpected shape');
     const kept=queries.filter(query=>!Array.isArray(query?.queryKey)||query.queryKey.length!==1||query.queryKey[0]!=='Configuration');
     removed=queries.length-kept.length;
     if(removed)store.put({...state,clientState:{...state.clientState,queries:kept}},key);
    }catch(error){failure=error;tx.abort();}
   };
  };
 });
}
async function reloadGeneral(page,admin,endpoint,expected,checkpoint){
 const raw=page.raw,frame=raw.mainFrame(),actor=norm(admin.userId),controller=new AbortController();
 const boundary=await settleBoundary(page,actor,{}),url=new URL(boundary.url);
 assert(url.origin===endpoint.origin&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&url.hash.split('?')[0]==='#/dashboard/settings','J28 General query retirement requires the owned loopback General route');
 const snapshot=()=>({timeOrigin:performance.timeOrigin,url:location.href,actor:window.ApiClient?.getCurrentUserId?.()||null,dashboardActive:document.querySelector('#velvetfin-dashboard')?.disabled===false});
 const origin=await page.evaluate(snapshot);
 assert(origin.url===boundary.url&&origin.timeOrigin===boundary.timeOrigin&&norm(origin.actor)===actor,'J28 General document or actor changed at '+checkpoint);
 await bounded('General '+checkpoint+' query retirement',()=>page.evaluate(retireGeneralQuery,{origin,actor}),15000);
 const requests=new Set();let navigated=false;
 const onNavigate=current=>{if(current===frame)navigated=current.url()===origin.url;};
 const onRequest=request=>{
  if(!navigated||request.method()!=='GET'||!['xhr','fetch'].includes(request.resourceType())||request.serviceWorker()||request.frame()!==frame)return;
  const url=new URL(request.url());if(url.origin===endpoint.origin&&url.pathname===endpoint.pathname&&url.search===endpoint.search)requests.add(request);
 };
 raw.on('framenavigated',onNavigate);raw.on('request',onRequest);
 try{
  const [response]=await Promise.all([
   raw.waitForResponse(candidate=>requests.has(candidate.request()),{timeout:30000,signal:controller.signal}),
   raw.reload({waitUntil:'domcontentloaded',timeout:45000})
  ]);
  assert(response.status()===200&&!response.fromServiceWorker(),'J28 General '+checkpoint+' native configuration response invalid');
  const body=await bounded('General '+checkpoint+' native configuration body',()=>response.json(),15000);
  assert(same(expected,body),'J28 General '+checkpoint+' native configuration differs: '+(generalConfigChangedFields(expected,body).join(', ')||'<configuration>'));
  const input=raw.locator('#dashboardGeneralPage:not(.hide) input[name="ServerName"]').first();
  await input.waitFor({state:'visible',timeout:30000});
  try{await raw.waitForFunction(value=>document.querySelector('#dashboardGeneralPage:not(.hide) input[name="ServerName"]')?.value===value,expected.ServerName,{timeout:30000});}
  catch(error){const shape=reloadNameShape(expected.ServerName,await input.inputValue());throw new Error('J28 General '+checkpoint+' field mismatch: '+JSON.stringify(shape),{cause:error});}
  const settled=await settleBoundary(page,actor,{}),current=await page.evaluate(snapshot);
  assert(navigated&&current.timeOrigin!==origin.timeOrigin&&current.timeOrigin===settled.timeOrigin&&current.url===origin.url&&current.url===settled.url&&norm(current.actor)===actor&&current.dashboardActive===origin.dashboardActive,'J28 General '+checkpoint+' document, route, actor or look differs');
  assert(await input.inputValue()===expected.ServerName,'J28 General '+checkpoint+' field changed after settling');
 }finally{controller.abort();raw.off('request',onRequest);raw.off('framenavigated',onNavigate);}
}
async function verifyGeneralSave(page,admin){
 const route='System/Configuration',original=await request(admin,'GET',route);assert(original&&typeof original.ServerName==='string','J28 General original configuration missing ServerName');
 const input=page.raw.locator('#dashboardGeneralPage:not(.hide) input[name="ServerName"]').first(),submit=page.raw.locator('#dashboardGeneralPage:not(.hide) button[type="submit"]').first();
 const expected=original.ServerName+' J28',endpoint=new URL(route,admin.base.replace(/\/$/,'')+'/');let primary,evidence;
 try{
  await reloadGeneral(page,admin,endpoint,original,'before save');
  assert(await input.inputValue()===original.ServerName,'J28 General field differs from server configuration');const cacheValue=await page.raw.locator('#dashboardGeneralPage:not(.hide) input[name="CachePath"]').first().inputValue();await input.fill(expected);assert(await input.inputValue()===expected,'J28 General edit failed');
  const [responseResult,clickResult]=await Promise.allSettled([page.raw.waitForResponse(r=>{const u=new URL(r.url());return u.origin===endpoint.origin&&u.pathname===endpoint.pathname&&r.request().method()==='POST';},{timeout:15000}),submit.click({timeout:10000})]);
  if(responseResult.status==='rejected'||clickResult.status==='rejected')throw new AggregateError([responseResult,clickResult].filter(r=>r.status==='rejected').map(r=>r.reason),'J28 General native submit or response failed');
  const response=responseResult.value;assert(response.ok(),'J28 General native save failed HTTP '+response.status());const posted=response.request().postDataJSON(),saved=await request(admin,'GET',route),issues=generalSaveErrors(original,posted,saved,expected,cacheValue);assert(!issues.length,'J28 General native save: '+issues.join(', '));evidence={originalHash:configHash(original),normalizedHash:configHash({...saved,ServerName:original.ServerName}),cacheHash:configHash(saved.CachePath)};
  // Response headers alone do not prove the native save callback completed.
  // Drain its response body and all observed native work, then require a stable
  // document/actor across network idle and two animation frames before reloading.
  const saveBodyError=await bounded('General native save response completion',()=>response.finished(),15000);assert(!saveBodyError,'J28 General native save response did not complete');
  await settleBoundary(page,admin.userId,{});await settleGeneral(page);
  assert(await submit.isEnabled(),'J28 General native save control remains disabled');
  assert(await input.inputValue()===expected,'J28 General saved field changed before reload');
  await reloadGeneral(page,admin,endpoint,saved,'after save');
 }catch(error){primary=error;}
 await finishGeneralSave(primary,()=>settleBoundary(page,admin.userId,{}),async()=>{await request(admin,'POST',route,original);assert(same(await request(admin,'GET',route),original),'J28 General configuration restoration differs');});
 return {nativeSave:true,readback:true,reloaded:true,restored:true,...evidence};
}
async function settleGeneral(page){return bounded('General geometry and transitions',()=>page.evaluate(async()=>{
 const root=document.querySelector('#dashboardGeneralPage.page.type-interior:not(.hide)');if(!root)throw Error('J28 General missing while settling');
 const nodes=()=>[root,...Array.from(root.querySelectorAll('input,select,textarea,button')).filter(n=>{const r=n.getBoundingClientRect(),s=getComputedStyle(n);return r.width>0&&r.height>0&&s.display!=='none'&&s.visibility!=='hidden'&&!n.closest('.hide,[hidden],[aria-hidden="true"]');})];
 for(const node of nodes())getComputedStyle(node).color;
 let previous='',stable=0;for(let frame=0;frame<600;frame++){
  await new Promise(resolve=>requestAnimationFrame(resolve));const current=nodes().map(n=>{const r=n.getBoundingClientRect();return [r.x,r.y,r.width,r.height];});
  const animations=root.getAnimations({subtree:true}).some(a=>a.playState==='running'&&Number.isFinite(a.effect?.getComputedTiming?.().endTime));
  const serialized=JSON.stringify(current);stable=serialized===previous&&!animations?stable+1:0;previous=serialized;if(stable>=6)return;
 }throw Error('J28 General geometry or animations did not settle');
 }),15000);}
// Pinned 12.2 Native selectors. Do not accept cached hidden pages or dialogs.
function protectedSurface(input){
 const kind=typeof input==='string'?input:input.kind,mode=typeof input==='string'?null:input.mode;
 const specs={search:['#searchPage','#searchTextInput'],settings:['#myPreferencesMenuPage','a[href]'],metadata:['.dialogContainer .dialog:not(.hide) .editItemMetadataForm','.editItemMetadataForm #txtName']};
 const spec=specs[kind];if(!spec)return null;
 const displayed=node=>{if(!node||!node.isConnected||node.closest('.hide,[hidden],[aria-hidden="true"]'))return false;const rect=node.getBoundingClientRect();if(!(rect.width>0&&rect.height>0))return false;for(let n=node;n&&n.nodeType===1;n=n.parentElement){const style=getComputedStyle(n),opacity=Number(style.opacity);if(style.display==='none'||style.visibility==='hidden'||style.visibility==='collapse'||!Number.isFinite(opacity)||opacity<=0)return false;}return true;};
 const root=Array.from(document.querySelectorAll(spec[0])).find(displayed);if(!root)return null;
 const selector=kind==='metadata'?'#txtName':spec[1],control=Array.from(root.querySelectorAll(selector)).find(displayed);if(!control||!root.contains(control))return null;
 const snap=node=>{const s=getComputedStyle(node),r=node.getBoundingClientRect();return{tag:node.tagName,id:node.id,classes:node.className,connected:node.isConnected,visible:displayed(node),rect:{x:r.x,y:r.y,width:r.width,height:r.height},style:{color:s.color,background:s.backgroundColor,font:s.fontFamily,fontSize:s.fontSize,border:s.borderRadius,display:s.display,visibility:s.visibility,opacity:s.opacity}};};
 const link=document.querySelector('#velvetfin-theme'),surface={kind,active:true,containsControl:root.contains(control),root:snap(root),control:snap(control),theme:{active:!!link&&!link.disabled,dashboardActive:!!document.querySelector('#velvetfin-dashboard')&&!document.querySelector('#velvetfin-dashboard').disabled,actor:window.ApiClient?.getCurrentUserId?.()||null}};
 if(!mode)return surface;
 const normalize=id=>String(id||'').replace(/-/g,'').toLowerCase(),origin={timeOrigin:performance.timeOrigin,url:location.href,actor:normalize(window.ApiClient?.getCurrentUserId?.())};
 const chain=[];for(let n=root;n&&n.nodeType===1;n=n.parentElement)chain.push(n);
 const animations=()=>{const out=[];for(const node of chain)for(const a of node.getAnimations({subtree:false})){const timing=a.effect?.getComputedTiming?.()||{};out.push({node:node.tagName+'#'+node.id+'.'+String(node.className||'').replace(/\s+/g,'.'),id:a.id||null,name:a.animationName||null,playState:a.playState,currentTime:a.currentTime,startTime:a.startTime,duration:timing.duration,iterations:timing.iterations,endTime:timing.endTime,keyframes:a.effect?.getKeyframes?.()||[]});}return out;};
 if(mode==='initial')return {origin,surface,animations:animations()};
 if(mode!=='settle')return null;
 return (async()=>{
  const deadline=performance.now()+input.timeout;
  if(origin.actor!==input.actor)throw Error('J28 metadata actor changed');
  const rect=n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
  const sample=()=>{
   if(performance.timeOrigin!==origin.timeOrigin||location.href!==origin.url||normalize(window.ApiClient?.getCurrentUserId?.())!==origin.actor)throw Error('J28 metadata document or actor changed');
   if(!displayed(root)||!displayed(control)||!root.contains(control))throw Error('J28 metadata surface detached or hidden');
   return {at:performance.now(),root:rect(root),control:rect(control),animations:animations()};
  };
  const first=sample(),history=[first];let previous=null;
  while(performance.now()<deadline){await new Promise(resolve=>requestAnimationFrame(resolve));const current=sample();history.push(current);if(history.length>20)history.splice(1,1);
   // Any active or unresolved animation may change geometry later, including
   // infinite stepped animations with consecutive identical frame samples.
   const active=current.animations.some(a=>a.playState!=='finished'&&a.playState!=='idle');
   const geometry=JSON.stringify([current.root,current.control]);if(!active&&geometry===previous)return {origin,first,after:current,samples:history};previous=active?null:geometry;
  }
  return {origin,first,after:history[history.length-1],samples:history,error:'J28 metadata geometry or animations did not settle'};
 })();
}
async function captureProtected(page,kind){return page.evaluate(protectedSurface,kind);}
async function settleDashboardControls(page){
 return bounded('Dashboard control transitions',()=>page.evaluate(async()=>{
  const root=document.querySelector('#dashboardPage:not(.hide)');if(!root)throw Error('J28 dashboard missing while settling');
  for(const node of root.querySelectorAll('.MuiButton-root'))getComputedStyle(node).color;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const transitions=root.getAnimations({subtree:true}).filter(a=>typeof CSSTransition!=='undefined'&&a instanceof CSSTransition&&a.playState!=='finished'&&a.playState!=='idle');
  await Promise.all(transitions.map(a=>a.finished));await new Promise(resolve=>requestAnimationFrame(resolve));
 }),5000);
}
async function settleSettingsControl(page){
 return bounded('Settings control transitions',()=>page.evaluate(async()=>{
  const root=[...document.querySelectorAll('#myPreferencesMenuPage')].find(n=>n.isConnected&&!n.closest('.hide,[hidden],[aria-hidden="true"]'));
  const control=root?.querySelector('a[href]');if(!control)throw Error('J28 Settings control missing while settling');
  // Force style resolution, then let the browser create transitions on a frame.
  getComputedStyle(control).backgroundColor;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const transitions=control.getAnimations().filter(a=>typeof CSSTransition!=='undefined'&&a instanceof CSSTransition&&a.playState!=='finished'&&a.playState!=='idle');
  await Promise.all(transitions.map(a=>a.finished));
  await new Promise(resolve=>requestAnimationFrame(resolve));
 }),5000);
}
async function settingsFormEvidence(page,surface,focus,enabled,baseline){
 const style=()=>surface.evaluate(node=>{const s=getComputedStyle(node);return {background:s.backgroundColor,border:s.borderRadius,color:s.color};});
 await focus.focus();await page.raw.keyboard.press('Tab');await page.raw.keyboard.press('Shift+Tab');
 const focusEvidence=await focus.evaluate(node=>{const s=getComputedStyle(node);return {active:document.activeElement===node,visible:node.matches(':focus-visible'),outline:s.outlineStyle,width:parseFloat(s.outlineWidth),color:s.outlineColor};});
 const settle=()=>bounded('Settings form transitions',()=>surface.evaluate(async node=>{
  if(!node.isConnected)throw Error('J28 form surface detached while settling');const active=document.activeElement;
  getComputedStyle(node).backgroundColor;if(active&&(active===node||node.contains(active)))getComputedStyle(active).outlineColor;
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const transitions=node.getAnimations({subtree:true}).filter(a=>typeof CSSTransition!=='undefined'&&a instanceof CSSTransition&&a.playState!=='finished'&&a.playState!=='idle');
  const observed=transitions.slice(0,20).map(a=>({property:a.transitionProperty,playState:a.playState,currentTime:a.currentTime,duration:a.effect?.getComputedTiming?.().duration??null}));
  await Promise.all(transitions.map(a=>a.finished));await new Promise(resolve=>requestAnimationFrame(resolve));return observed;
 }),5000);
 await settle();const current=await style();const result={style:current,focus:focusEvidence};
 if(enabled){assert(focusEvidence.active&&focusEvidence.visible&&focusEvidence.outline!=='none'&&focusEvidence.width>=2,'J28 settings form focus not visible');assert(baseline&&!same(current,baseline.style),'J28 settings form style unchanged');
  assert(await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'off'})),'J28 form opt-out save failed');await page.waitFor(()=>document.querySelector('#velvetfin-theme')?.disabled===true,{timeout:30000});const optOutTransitions=await settle();result.optOutStyle=await style();result.optOutRestored=same(result.optOutStyle,baseline.style);assert(result.optOutRestored,'J28 settings form opt-out style differs from native: '+JSON.stringify({expected:baseline.style,actual:result.optOutStyle,focus:focusEvidence,transitions:optOutTransitions}));
  assert(await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'on'})),'J28 form opt-in save failed');await page.waitFor(()=>document.querySelector('#velvetfin-theme')&&!document.querySelector('#velvetfin-theme').disabled,{timeout:30000});const optInTransitions=await settle();result.optInStyle=await style();result.optInRestored=same(result.optInStyle,current);assert(result.optInRestored,'J28 settings form opt-in style differs from themed: '+JSON.stringify({expected:current,actual:result.optInStyle,focus:focusEvidence,transitions:optInTransitions}));
 }
 return result;
}

// Keep the raw evidence separate from the unchanged cross-phase comparison.
async function settleMetadata(page,actor,trace,enabled,timeout=15000){
 const deadline=Date.now()+timeout,remaining=()=>{const ms=deadline-Date.now();assert(ms>0,'J28 metadata settle deadline exceeded');return ms;};
 trace.startedAt=Date.now();
 try{
  trace.initial=await page.evaluate(protectedSurface,{kind:'metadata',mode:'initial'});assert(trace.initial,'J28 metadata not visible before settling');
  trace.before=trace.initial.surface;trace.beforeAnimations=trace.initial.animations;
  assert(trace.initial.origin.actor===norm(actor)&&norm(trace.before.theme.actor)===norm(actor)&&trace.before.theme.active===enabled,'J28 metadata initial theme or actor changed');
  trace.boundary={};await bounded('metadata network settle',()=>settleBoundary(page,actor,trace.boundary),remaining());
  const first=trace.initial.origin,boundary=trace.boundary.origin;
  assert(first.timeOrigin===boundary.timeOrigin&&first.url===boundary.url&&first.actor===boundary.uid,'J28 metadata document changed before network settling');
  const result=await bounded('metadata animation and geometry settle',()=>page.evaluate(protectedSurface,{kind:'metadata',mode:'settle',actor:norm(actor),timeout:Math.max(1,remaining()-250)}),remaining());
  trace.animation=result;assert(result,'J28 metadata surface disappeared');assert(!result.error,result.error);
  assert(result.origin.timeOrigin===first.timeOrigin&&result.origin.url===first.url&&result.origin.actor===first.actor,'J28 metadata document changed after network settling');
  trace.after=await captureProtected(page,'metadata');assert(trace.after,'J28 metadata disappeared after settling');
  assert(same(result.after.root,trace.after.root.rect)&&same(result.after.control,trace.after.control.rect),'J28 metadata geometry changed after settling');
  assert(norm(trace.after.theme.actor)===norm(actor)&&trace.after.theme.active===enabled,'J28 metadata theme or actor changed');trace.completedAt=Date.now();return trace.after;
 }catch(error){trace.failedAt=Date.now();trace.error=String(error.message||error);throw error;}
}
function errors(proof){
 const out=[];if(!proof||!proof.actor||!Array.isArray(proof.phases)||proof.phases.length!==3)return ['off and two on phases required'];
 const [off,a,b]=proof.phases;if(!off||!a||!b)return ['three complete phases required'];
 if(!['desktop','mobile','tv','desktop-legacy','mobile-legacy'].includes(proof.layout))out.push('rig layout missing or unknown');
 const rgb=hex=>/^#[a-f0-9]{6}$/i.test(hex||'')?hex.match(/[a-f0-9]{2}/gi).map(v=>parseInt(v,16)).join(' '):null;
 if(off.mode!=='off'||a.mode!=='on'||b.mode!=='on'||!rgb(a.accent)||!rgb(b.accent)||a.accent===b.accent||a.expectedRgb!==rgb(a.accent)||b.expectedRgb!==rgb(b.accent))out.push('look phase ordering or values invalid');
 for(const p of [off,a,b]){
  if(norm(p.actor)!==norm(proof.actor)||!p.saved||norm(p.theme?.actor)!==norm(p.actor)||typeof p.theme?.layoutTv!=='boolean'||p.theme.layoutTv!==(proof.layout==='tv')||(p.mode==='off'?p.theme?.active!==false:(!p.theme?.active||p.theme.rgb!==p.expectedRgb)))out.push('saved look, actor or Native layout not applied');
  for(const [key,count] of [['dashboard',3],['player',10]]){const x=p[key];if(!x?.root?.visible||x.foreign!==0||!Array.isArray(x.controls)||x.controls.length!==count||x.controls.some(c=>c.missing||!c.rect||!c.style)||x.controls.filter(c=>c.visible).length<(key==='dashboard'?3:4)||(key==='player'&&!x.controls.find(c=>c.selector==='.btnPause')?.visible))out.push(key+' controls missing or contaminated');}
  for(const [key,active] of [['dashboard',p.mode==='on'],['player',p.mode==='on']])if(p[key]?.theme?.active!==active||norm(p[key]?.theme?.actor)!==norm(p.actor))out.push(key+' general theme or actor mismatch');
  if(p.dashboard?.theme?.dashboardActive!==(p.mode==='on')||p.player?.theme?.dashboardActive!==false)out.push('dashboard stylesheet ownership mismatch');
  if(p.mode==='on'&&(!p.dashboard?.focus?.active||!p.dashboard?.focus?.visible||p.dashboard.focus.outline==='none'||!Number.isFinite(p.dashboard.focus.width)||p.dashboard.focus.width<2||!p.dashboard?.optOutRestored||!p.dashboard?.optInRestored))out.push('dashboard focus or user opt-out restoration failed');
  const visibleNode=node=>{const r=node?.rect,t=node?.style,o=Number(t?.opacity);return node?.connected===true&&node?.visible===true&&r&&['x','y','width','height'].every(k=>Number.isFinite(r[k]))&&r.width>0&&r.height>0&&t&&typeof t.display==='string'&&t.display!==''&&t.display!=='none'&&typeof t.visibility==='string'&&t.visibility!==''&&!['hidden','collapse'].includes(t.visibility)&&Number.isFinite(o)&&o>0;};
  {const x=p.general,valid=n=>n?.visible===true&&n.rect&&['x','y','width','height'].every(k=>Number.isFinite(n.rect[k]))&&n.rect.width>0&&n.rect.height>0&&n.style&&['color','background','borderColor','font','fontSize'].every(k=>typeof n.style[k]==='string'&&n.style[k]);if(!valid(x?.root)||x.root.id!=='dashboardGeneralPage'||!String(x.root.classes).split(/\s+/).includes('page')||!String(x.root.classes).split(/\s+/).includes('type-interior')||x.foreign!==0||!Array.isArray(x.controls)||!x.controls.every(valid)||!x.controls.some(c=>c.tag==='INPUT'&&c.name==='ServerName')||!x.controls.some(c=>c.tag==='BUTTON'&&c.type==='submit')||x.theme?.dashboardActive!==(p.mode==='on')||norm(x.theme?.actor)!==norm(p.actor)||!x.inputWorked||!x.save?.nativeSave||!x.save?.readback||!x.save?.reloaded||!x.save?.restored||(p.mode==='on'&&(!x.optOutRestored||!x.optInRestored)))out.push('General native surface or behavior missing');}
  {const x=p.metadata;if(x?.active!==true||x?.containsControl!==true||!visibleNode(x.root)||!visibleNode(x.control)||x.theme?.active!==(p.mode==='on')||x.theme?.dashboardActive!==false||norm(x.theme?.actor)!==norm(p.actor))out.push('metadata surface missing, hidden or wrong theme');}
  {const x=p.search;if(x?.active!==true||x?.containsControl!==true||!visibleNode(x.root)||!visibleNode(x.control)||x.theme?.active!==(p.mode==='on')||norm(x.theme?.actor)!==norm(p.actor)||!p.searchNavigationWorked||!p.searchInputWorked)out.push('search theme, native navigation or input failed');}
  const settings=p.settings;if(settings?.active!==true||settings?.containsControl!==true||!visibleNode(settings.root)||!visibleNode(settings.control)||settings.theme?.active!==(p.mode==='on')||norm(settings.theme?.actor)!==norm(p.actor)||!p.settingsNavigationWorked||!p.settingsInputWorked)out.push('settings theme, native navigation or input failed');
  if(p.mode==='on'&&(!p.settingsOptOutRestored||!p.settingsOptInRestored))out.push('settings user opt-out or opt-in failed');
  for(const key of ['searchForm','playbackForm','displayForm']){const f=p[key],focus=f?.focus;if(!f?.style||!focus||typeof focus.active!=='boolean'||typeof focus.visible!=='boolean'||typeof focus.outline!=='string'||!Number.isFinite(focus.width))out.push(key+' evidence missing');if(p.mode==='on'&&(!focus?.active||!focus?.visible||focus.outline==='none'||focus.width<2||!f?.optOutRestored||!f?.optInRestored||!same(f.optOutStyle,off[key]?.style)||!same(f.optInStyle,f.style)||same(f.style,off[key]?.style)))out.push(key+' style, focus or opt-out failed');}
  if(!p.dashboard?.navigationWorked||!p.player?.hit||!p.player?.pauseWorked||!p.player?.resumeWorked||!p.player?.progressed||!p.player?.sessionOwned)out.push('native handler or session failed');
  const paused=p.pausedPlayer,enabled=p.mode==='on';
  if(paused?.paused!==true||p.player?.paused!==false||paused.document!==p.player.document||
   paused.root?.id!=='videoOsdPage'||paused.root?.visible!==true||paused.foreign!==0||
   String(paused.root?.classes).split(/\s+/).includes('mqh-library-page')||
   !Array.isArray(paused.controls)||!paused.controls.find(c=>c.selector==='.btnPause')?.visible||paused.theme?.active!==enabled||
   paused.theme?.dashboardActive!==false||norm(paused.theme?.actor)!==norm(p.actor))out.push('paused native player scope mismatch');
  const returned=p.returnedHome;
  if(!Number.isFinite(p.player?.document)||returned?.document!==p.player.document||returned.visible!==true||
   returned.playing!==false||returned.playerVisible!==false||returned.dashboardActive!==false||
   returned.active!==enabled||norm(returned.actor)!==norm(p.actor)||(enabled&&returned.rgb!==p.expectedRgb))out.push('return to Home lost current look or retained playback');
 }
 // The look brings its own font, which changes text widths, so the structure is compared and not the pixels.
 const generalStructure=x=>({root:{id:x.root.id,tag:x.root.tag,classes:x.root.classes,visible:x.root.visible,fontSize:x.root.style.fontSize},controls:x.controls.map(c=>({tag:c.tag,classes:c.classes,type:c.type,name:c.name,disabled:c.disabled,visible:c.visible,fontSize:c.style.fontSize}))});
 for(const p of [a,b])if(off.general?.root&&p.general?.root&&Array.isArray(off.general.controls)&&Array.isArray(p.general.controls)){if(!same(generalStructure(off.general),generalStructure(p.general)))out.push('General native structure changed');const colors=x=>[x.root,...x.controls].map(n=>({color:n.style?.color,background:n.style?.background,borderColor:n.style?.borderColor}));if(same(colors(off.general),colors(p.general)))out.push('General appearance did not change');}
 for(const p of [a,b])if(!off.general?.save?.originalHash||!off.general?.save?.normalizedHash||!off.general?.save?.cacheHash||p.general?.save?.originalHash!==off.general.save.originalHash||p.general?.save?.normalizedHash!==off.general.save.normalizedHash||p.general?.save?.cacheHash!==off.general.save.cacheHash)out.push('General native normalization differs from off baseline');
 // Every Native player phase must remain marker-free. Compare raw evidence.
 for(const p of [off,a,b])if(String(p.player?.root?.classes||'').split(/\s+/).includes('mqh-library-page'))out.push('Native player has Velvetfin library marker');
 // Phase D changes the font. Native inline whitespace then shifts the left
 // button row by up to 1.19px in Jellyfin 12.2 (the hit boxes do not resize).
 // Allow at most 2px horizontally only when the font differs. Keep exact
 // dimensions, vertical position, labels, classes and native visibility.
 const comparable=(x,baseline)=>({root:x.root,controls:(x.controls||[]).map(({style={},...c},i)=>{
  const prior=baseline?.controls?.[i];
  if(prior&&style.font!==prior.style?.font&&Math.abs(c.rect?.x-prior.rect?.x)<=2)c.rect={...c.rect,x:prior.rect.x};
  return {...c,style:{fontSize:style.fontSize,display:style.display,opacity:style.opacity}};
 })});
 for(const p of [a,b])if(off.player&&p.player){if(!same(comparable(off.player),comparable(p.player,off.player)))out.push('player native controls or geometry changed');if(same(off.player.controls.map(c=>c.style),p.player.controls.map(c=>c.style)))out.push('player appearance did not change');}
 // Dashboard is intentionally themed: colours, font and the text widths the font brings may differ.
 const dashboardStructure=x=>({root:x.root,controls:(x.controls||[]).map(({style={},rect,...c})=>({...c,style:{fontSize:style.fontSize,display:style.display,opacity:style.opacity}}))});
 for(const p of [a,b])if(off.dashboard&&p.dashboard){if(!same(dashboardStructure(off.dashboard),dashboardStructure(p.dashboard)))out.push('dashboard DOM changed');if(same((off.dashboard.controls||[]).map(c=>c.style?.color),(p.dashboard.controls||[]).map(c=>c.style?.color)))out.push('dashboard appearance did not change');}
 for(const p of [a,b])if(off.settings?.control?.style&&p.settings?.control?.style&&same(off.settings.control.style,p.settings.control.style))out.push('settings menu style did not change when enabled');
 // Metadata now uses the look: palette, font and corners may change, while native controls and non-palette styles stay.
 const metadataStructure=x=>Object.fromEntries(['root','control'].map(key=>{const {style={},rect,...node}=x[key];return [key,{...node,style:{fontSize:style.fontSize,display:style.display,visibility:style.visibility,opacity:style.opacity}}];}));
 for(const p of [a,b])if(off.metadata?.root&&off.metadata?.control&&p.metadata?.root&&p.metadata?.control){if(!same(metadataStructure(off.metadata),metadataStructure(p.metadata)))out.push('metadata native structure changed');if(same(off.metadata.control.style,p.metadata.control.style))out.push('metadata appearance did not change');}
 return out;
}

async function run(page,base,e){
 const extra=require('./journeys-extra'),people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users,initial=await auth(page);
 assert(norm(initial.userId)===norm(people.admin.Id),'J28 initial actor differs from owned admin');
 const proof={actor:initial.userId,layout:page.rigEnvironment?.layout,phases:[],preferenceLedger:[]};e.server.nativeLookScope=proof;
 const initialPrefs=await request(initial,'GET',prefRoute(initial.userId),undefined,proof.preferenceLedger);proof.originalPrefs=initialPrefs;
 const admin=initial,originalPrefs=initialPrefs;let originalConfig,playing=false,primary;
 try{
  originalConfig=await request(admin,'GET',CONFIG);
  assert(originalPrefs?.CustomPrefs&&typeof originalPrefs.CustomPrefs==='object'&&!Array.isArray(originalPrefs.CustomPrefs),'J28 original CustomPrefs missing');
  const reset={...originalPrefs,CustomPrefs:{...originalPrefs.CustomPrefs,look:'',theme:'on'}};
  await request(admin,'POST',prefRoute(admin.userId),reset,proof.preferenceLedger);const resetReadback=await request(admin,'GET',prefRoute(admin.userId),undefined,proof.preferenceLedger);proof.resetPrefs=resetReadback;const resetIssues=preferenceResetErrors(originalPrefs,resetReadback);assert(!resetIssues.length,'J28 preference reset: '+JSON.stringify(resetIssues));
  const list=await request(admin,'GET',`Items?userId=${encodeURIComponent(admin.userId)}&IncludeItemTypes=Episode&Recursive=true&Fields=MediaSources,MediaStreams&Limit=200`);
  const item=(list.Items||[]).find(x=>x.RunTimeTicks>=250000000&&x.ParentIndexNumber===1&&x.IndexNumber===1);assert(item,'J28 playable owned episode missing');item.userId=admin.userId;
  for(const choice of [{mode:'off',accent:null},{mode:'on',accent:'#123456'},{mode:'on',accent:'#ab34cd'}]){
   const {mode,accent}=choice,enabled=mode==='on';
   await request(admin,'POST',CONFIG,{...originalConfig,HomeEnabled:true,ThemeEnabled:enabled,AllowUserLook:true,...(accent?{AccentColor:accent}:{})});const saved=await request(admin,'GET',CONFIG);assert(saved.HomeEnabled===true&&saved.ThemeEnabled===enabled&&(!enabled||String(saved.AccentColor).toLowerCase()===accent),'J28 saved look readback mismatch');
   const boundary={};(proof.phaseBoundaries||=[]).push(boundary);await freshPhaseHome(page,base,admin.userId,boundary);const expectedRgb=accent?accent.match(/[a-f\d]{2}/gi).map(v=>parseInt(v,16)).join(' '):null;
   await page.waitFor(({expectedRgb,id,enabled})=>{const l=document.querySelector('#velvetfin-theme');return (enabled?l&&!l.disabled&&getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb').trim()===expectedRgb:!l||l.disabled)&&String(window.ApiClient?.getCurrentUserId?.()).replace(/-/g,'').toLowerCase()===id;},{timeout:30000},{expectedRgb,id:norm(admin.userId),enabled});
   const theme=await page.evaluate(()=>({active:!!document.querySelector('#velvetfin-theme')&&!document.querySelector('#velvetfin-theme').disabled,present:!!document.querySelector('#velvetfin-theme'),disabled:document.querySelector('#velvetfin-theme')?.disabled??null,layoutTv:document.documentElement.classList.contains('layout-tv'),rgb:getComputedStyle(document.documentElement).getPropertyValue('--mq-accent-rgb').trim(),actor:window.ApiClient?.getCurrentUserId?.()}));
   const phase={actor:admin.userId,mode,accent,expectedRgb,saved:true,theme,nativeHomeReady:{}};proof.phases.push(phase);
   await nativeHomeReady(page,admin.userId,phase.nativeHomeReady);
   await page.navigate(new URL('web/#/dashboard',base).toString());await page.waitFor(()=>{const r=document.querySelector('#dashboardPage');return r&&r.getBoundingClientRect().width>0&&r.querySelector('a[href*="/dashboard/activity"]');},{timeout:30000});
   await page.waitFor(enabled=>{const l=document.querySelector('#velvetfin-dashboard');return enabled?!!l&&!l.disabled:!l||l.disabled;},{timeout:30000},enabled);
   await settleDashboardControls(page);phase.dashboard=await capture(page,'dashboard');const link=page.raw.locator('#dashboardPage a[href*="/dashboard/settings"]').first();assert(await link.isVisible(),'J28 settings link unavailable');
   if(enabled){
    await link.focus();await page.raw.keyboard.press('Tab');await page.raw.keyboard.press('Shift+Tab');
    phase.dashboard.focus=await link.evaluate(node=>{const s=getComputedStyle(node);return {active:document.activeElement===node,visible:node.matches(':focus-visible'),outline:s.outlineStyle,width:parseFloat(s.outlineWidth),color:s.outlineColor};});
    assert(await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'off'})),'J28 dashboard opt-out save failed');await page.waitFor(()=>document.querySelector('#velvetfin-dashboard')?.disabled===true,{timeout:30000});
    await settleDashboardControls(page);const optedOut=await capture(page,'dashboard');phase.dashboard.optOutRestored=!!optedOut&&!optedOut.theme.dashboardActive&&same(optedOut.controls.map(c=>c.style),proof.phases[0].dashboard.controls.map(c=>c.style));
    assert(phase.dashboard.optOutRestored,'J28 dashboard opt-out did not restore native styles');
    assert(await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'on'})),'J28 dashboard opt-in save failed');await page.waitFor(()=>document.querySelector('#velvetfin-dashboard')&&!document.querySelector('#velvetfin-dashboard').disabled,{timeout:30000});
    await settleDashboardControls(page);const optedIn=await capture(page,'dashboard');phase.dashboard.optInRestored=!!optedIn&&optedIn.theme.dashboardActive&&same(optedIn.controls.map(c=>c.style),phase.dashboard.controls.map(c=>c.style));
    assert(phase.dashboard.optInRestored,'J28 dashboard opt-in did not restore themed styles');
   }
   const beforeUrl=page.url;await link.click({timeout:10000});await page.waitFor(before=>location.href!==before&&location.href.includes('/dashboard/settings'),{timeout:15000},beforeUrl);phase.dashboard.navigationWorked=true;
   await page.waitFor(()=>{const r=document.querySelector('#dashboardGeneralPage.page.type-interior:not(.hide)');return r&&r.getBoundingClientRect().width>0&&r.querySelector('input[name="ServerName"]');},{timeout:30000});
   const serverName=page.raw.locator('#dashboardGeneralPage:not(.hide) input[name="ServerName"]').first();await serverName.waitFor({state:'visible',timeout:15000});
   const originalName=await serverName.inputValue();try{await serverName.fill(originalName+' J28');assert(await serverName.inputValue()===originalName+' J28','J28 General ServerName did not change');}finally{await serverName.fill(originalName);}assert(await serverName.inputValue()===originalName,'J28 General ServerName did not restore');
   await serverName.blur();await settleGeneral(page);phase.general=await captureGeneral(page);phase.general.inputWorked=true;
   assert(phase.general.controls.some(c=>c.tag==='INPUT'&&c.name==='ServerName')&&phase.general.controls.some(c=>c.tag==='BUTTON'&&c.type==='submit'),'J28 General native form controls missing');
   if(enabled){
    assert(await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'off'})),'J28 General opt-out save failed');await page.waitFor(()=>document.querySelector('#velvetfin-dashboard')?.disabled===true,{timeout:30000});await settleGeneral(page);
    const off=await captureGeneral(page);phase.general.optOutRestored=!!off&&!off.theme.dashboardActive&&same(off.root.style,proof.phases[0].general.root.style)&&same(off.controls.map(c=>c.style),proof.phases[0].general.controls.map(c=>c.style));assert(phase.general.optOutRestored,'J28 General opt-out did not restore native styles');
    assert(await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'on'})),'J28 General opt-in save failed');await page.waitFor(()=>document.querySelector('#velvetfin-dashboard')&&!document.querySelector('#velvetfin-dashboard').disabled,{timeout:30000});await settleGeneral(page);
    const on=await captureGeneral(page);phase.general.optInRestored=!!on&&on.theme.dashboardActive&&same(on.root.style,phase.general.root.style)&&same(on.controls.map(c=>c.style),phase.general.controls.map(c=>c.style));assert(phase.general.optInRestored,'J28 General opt-in did not restore themed styles');
   }
   phase.general.save=await verifyGeneralSave(page,admin);
   await page.navigate(new URL('web/#/search',base).toString());await page.waitFor(protectedSurface,{timeout:30000},'search');phase.search=await captureProtected(page,'search');phase.searchNavigationWorked=await page.evaluate(()=>location.hash.split('?')[0]==='#/search');
   const searchInput=page.raw.locator('#searchPage:not(.hide) #searchTextInput').first();await searchInput.waitFor({state:'visible',timeout:15000});const searchValue=await searchInput.inputValue();await searchInput.fill('Velvetfin');assert(await searchInput.inputValue()==='Velvetfin','J28 native search input did not change');await searchInput.fill(searchValue);assert(await searchInput.inputValue()===searchValue,'J28 native search input did not restore');phase.searchInputWorked=true;phase.searchForm=await settingsFormEvidence(page,searchInput,searchInput,enabled,proof.phases[0].searchForm);
   await page.navigate(new URL('web/#/mypreferencesmenu',base).toString());await page.waitFor(protectedSurface,{timeout:30000},'settings');phase.settings=await captureProtected(page,'settings');
   if(enabled){const savedOff=await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'off'}));assert(savedOff,'J28 settings user opt-out save failed');await page.waitFor(()=>document.querySelector('#velvetfin-theme')?.disabled===true,{timeout:30000});await settleSettingsControl(page);const optedOut=await captureProtected(page,'settings');phase.settingsOptOutRestored=!!optedOut&&!optedOut.theme.active&&same(optedOut.control.style,proof.phases[0].settings.control.style);if(!phase.settingsOptOutRestored){
    let interaction;try{interaction=await bounded('Settings opt-out diagnostics',()=>page.evaluate(()=>{const root=[...document.querySelectorAll('#myPreferencesMenuPage')].find(n=>n.isConnected&&!n.closest('.hide,[hidden],[aria-hidden="true"]'));const control=root?.querySelector('a[href]'),active=document.activeElement;const identify=n=>n?{tag:n.tagName,id:n.id,classes:String(n.className||''),hovered:n.matches(':hover'),focus:n===active,focusVisible:n.matches(':focus-visible')}:null;const animations=(root?root.getAnimations({subtree:true}):[]).filter(a=>a.playState!=='finished'&&a.playState!=='idle').slice(0,20).map(a=>({name:a.animationName||a.transitionProperty||null,playState:a.playState,currentTime:a.currentTime,duration:a.effect?.getComputedTiming?.().duration??null}));return {active:identify(active),root:identify(root),control:identify(control),animations};}),3000);}catch(error){interaction={error:String(error.message||error)};}
    phase.settingsOptOutFailure={baseline:{style:proof.phases[0].settings.control.style,theme:proof.phases[0].settings.theme},observed:{style:optedOut?.control?.style??null,theme:optedOut?.theme??null},interaction};
   }assert(phase.settingsOptOutRestored,'J28 settings user opt-out did not restore native styles: '+JSON.stringify(phase.settingsOptOutFailure||null));const savedOn=await page.evaluate(()=>window.Velvetfin.prefs.save({theme:'on'}));assert(savedOn,'J28 settings user opt-in save failed');await page.waitFor(()=>document.querySelector('#velvetfin-theme')&&!document.querySelector('#velvetfin-theme').disabled,{timeout:30000});await settleSettingsControl(page);const optedIn=await captureProtected(page,'settings');phase.settingsOptInRestored=!!optedIn&&optedIn.theme.active&&same(optedIn.control.style,phase.settings.control.style);assert(phase.settingsOptInRestored,'J28 settings user opt-in did not restore theme styles');}
   const settingsLink=page.raw.locator('#myPreferencesMenuPage:not(.hide) .lnkPlaybackPreferences').first();await settingsLink.waitFor({state:'visible',timeout:15000});await settingsLink.click();await page.waitFor(()=>location.hash.startsWith('#/mypreferencesplayback')&&!!document.querySelector('#languagePreferencesPage:not(.hide)'),{timeout:30000});phase.settingsNavigationWorked=true;
   const select=page.raw.locator('#languagePreferencesPage:not(.hide) select:not([disabled])').first();await select.waitFor({state:'visible',timeout:30000});const value=await select.inputValue();const options=await select.locator('option:not([disabled])').evaluateAll(nodes=>nodes.map(n=>n.value));const alternate=options.find(v=>v!==value);assert(alternate!==undefined,'J28 playback select needs an alternate option');await select.selectOption(alternate);assert(await select.inputValue()===alternate,'J28 native playback select did not change');await select.selectOption(value);assert(await select.inputValue()===value,'J28 native playback select did not restore');phase.settingsInputWorked=true;
   phase.playbackForm=await settingsFormEvidence(page,select,select,enabled,proof.phases[0].playbackForm);
   await page.navigate(new URL('web/#/mypreferencesmenu',base).toString());await page.waitFor(protectedSurface,{timeout:30000},'settings');
   const displayLink=page.raw.locator('#myPreferencesMenuPage:not(.hide) .lnkDisplayPreferences').first();await displayLink.waitFor({state:'visible',timeout:15000});const displayHref=await displayLink.getAttribute('href');assert(displayHref,'J28 native Display link lacks destination');const displayDestination=new URL(displayHref,new URL('web/',base));assert(displayDestination.hash.split('?')[0]==='#/mypreferencesdisplay','J28 native Display destination differs');const displayActor=new URLSearchParams(displayDestination.hash.split('?')[1]||'').get('userId');if(displayActor)assert(norm(displayActor)===norm(admin.userId),'J28 native Display link actor differs');await displayLink.click();
   try{await page.waitFor(()=>location.hash.startsWith('#/mypreferencesdisplay')&&!!document.querySelector('#displayPreferencesPage:not(.hide)'),{timeout:30000});}
   catch(error){
    const expected="location.hash.startsWith('#/mypreferencesdisplay') && #displayPreferencesPage:not(.hide) exists";
    let context;try{context=await bounded('Display wait diagnostics',()=>page.evaluate(()=>({path:location.pathname,hash:location.hash,actor:window.ApiClient?.getCurrentUserId?.()||null,theme:{present:!!document.querySelector('#velvetfin-theme'),disabled:document.querySelector('#velvetfin-theme')?.disabled??null},pages:[...document.querySelectorAll('#displayPreferencesPage, #languagePreferencesPage, #myPreferencesMenuPage')].slice(0,12).map(n=>{const s=getComputedStyle(n),r=n.getBoundingClientRect();return {id:n.id,classes:String(n.className),connected:n.isConnected,hidden:n.hidden,ariaHidden:n.getAttribute('aria-hidden'),display:s.display,visibility:s.visibility,rect:{width:r.width,height:r.height}};})})),3000);}catch(diagnosticError){context={error:String(diagnosticError.message||diagnosticError)};}
    phase.displayWaitFailure={expected,context};throw new Error('J28 Display route wait failed: '+JSON.stringify(phase.displayWaitFailure),{cause:error});
   }
   const displayField=page.raw.locator('#displayPreferencesPage:not(.hide) .MuiFilledInput-root:visible').first();await displayField.waitFor({state:'visible',timeout:30000});const displayFocus=displayField.locator('input:not([disabled]), button:not([disabled]), [role="combobox"]:not([aria-disabled="true"])').first();await displayFocus.waitFor({state:'visible',timeout:15000});phase.displayForm=await settingsFormEvidence(page,displayField,displayFocus,enabled,proof.phases[0].displayForm);
   await page.navigate(new URL('web/#/details?id='+item.Id,base).toString());await page.waitFor(()=>document.querySelector('#itemDetailPage:not(.hide) .btnPlay'),{timeout:30000});
   const more=page.raw.locator('#itemDetailPage:not(.hide) .btnMoreCommands').first();await more.waitFor({state:'visible',timeout:15000});await more.click();await page.raw.getByText('Edit metadata',{exact:true}).first().click({timeout:15000});await page.waitFor(protectedSurface,{timeout:30000},'metadata');phase.metadataSettle={};phase.metadata=await settleMetadata(page,admin.userId,phase.metadataSettle,enabled);
   const cancel=page.raw.locator('.dialog:has(.editItemMetadataForm) .btnCancel:visible').first();await cancel.click({timeout:10000});await page.waitFor(()=>!document.querySelector('.editItemMetadataForm'),{timeout:15000});
   playing=true;await playback.start(page,{observeHls:false});
   const start=await session(admin,item);await page.raw.mouse.move(700,500);await page.waitFor(()=>{const b=document.querySelector('#videoOsdPage .btnPause');return b&&b.getBoundingClientRect().width>0;},{timeout:15000});
   const pause=page.raw.locator('#videoOsdPage .btnPause');await pause.focus();phase.player=await capture(page,'player');assert(phase.player?.hit,'J28 native pause control is obscured');const videoTime=await page.evaluate(()=>document.querySelector('video').currentTime);
   await pause.click({timeout:10000});await page.waitFor(()=>document.querySelector('video')?.paused,{timeout:10000});phase.player.pauseWorked=true;
   phase.pausedPlayer=await capture(page,'player');
   await pause.click({timeout:10000});await page.waitFor(()=>{const v=document.querySelector('video');return v&&!v.paused;},{timeout:10000});phase.player.resumeWorked=true;
   await page.waitFor(t=>document.querySelector('video')?.currentTime>t+1,{timeout:15000},videoTime);phase.player.progressed=true;
   const end=await session(admin,item);phase.player.sessionOwned=start.Id===end.Id&&norm(start.UserId)===norm(admin.userId)&&norm(end.UserId)===norm(admin.userId)&&start.NowPlayingItem?.Id===item.Id&&end.NowPlayingItem?.Id===item.Id;
   await playback.stop(page);playing=false;
   phase.returnedHome=await returnFromPlayer(page,proof.layout);
   await settleBoundary(page,admin.userId,phase.returnedHomeBoundary={},phaseQuietMs);
  }
  const issues=errors(proof);assert(!issues.length,'J28 native look scope failed: '+JSON.stringify(issues));
 }catch(error){primary=error;}
 finally{
  const failures=[];if(playing)try{await bounded('player cleanup',()=>playback.stop(page),45000);}catch(error){failures.push(error);}
  if(admin&&originalPrefs)try{await request(admin,'POST',prefRoute(admin.userId),originalPrefs,proof.preferenceLedger);const restoredPrefs=await request(admin,'GET',prefRoute(admin.userId),undefined,proof.preferenceLedger);proof.restoredPrefs=restoredPrefs;assert(same(restoredPrefs,originalPrefs),'J28 admin preference restore mismatch');}catch(error){failures.push(error);}
  if(admin&&originalConfig)try{await request(admin,'POST',CONFIG,originalConfig);assert(same(await request(admin,'GET',CONFIG),originalConfig),'J28 full config restore mismatch');}catch(error){failures.push(error);}
  try{const restored=await auth(page);assert(norm(restored.userId)===norm(initial.userId),'J28 initial Native admin actor changed');assert(same(await request(restored,'GET',prefRoute(restored.userId),undefined,proof.preferenceLedger),initialPrefs),'J28 initial admin preferences changed');}catch(error){failures.push(error);}
  try{await bounded('home restore',async()=>{
   await page.raw.mouse.move(1,1);
   await extra.home(page,base);
   await page.waitFor(()=>!document.querySelector('.mqh-pop'),{timeout:10000});
  },60000);}catch(error){failures.push(error);}
  if(primary||failures.length){const causes=[...(primary?[primary]:[]),...failures];throw new AggregateError(causes,'J28 scope or independent restoration failed: '+causes.map(error=>String(error.message||error)).join(' | '));}
 }
 e.behaviorIds.push('VF-0484');
}
module.exports={verifyGeneralSave,reloadNameShape,cachePathShape,generalSaveErrors,generalConfigChangedFields,finishGeneralSave,run,errors,preferenceResetErrors,beforeRoutes,phaseDocument,settleBoundary,navigateBlank,settleMetadata};
