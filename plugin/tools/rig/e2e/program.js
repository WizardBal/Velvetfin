/* Real-server extended verification; every assertion produces concrete observations. */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {launch,sleep,ROOT}=require('./playwright');
const {signIn,credentials,domSummary,apiGet,checkConsole,expectedNative,runOne,logout}=require('./run');
const {Faults,sequence,shortestSubsequence,random}=require('./faults');
const sequenceFailures=require('./sequence-failures');
const {retainFailureScreenshot}=require('./failure-screenshot');
const {clickDetails}=require('./details-action');
const argv=process.argv;
const arg=(name,fallback)=>{const i=argv.indexOf('--'+name);return i<0?fallback:argv[i+1];};
const assert=(condition,message)=>{if(!condition)throw new Error(message);};
const base=arg('base');
const output=path.resolve(arg('output','.test-results/rig-program'));
const people=JSON.parse(fs.readFileSync(arg('people'),'utf8')).users;
const engine=arg('engine','chromium'),layout=arg('layout','desktop');
const records=[];
fs.mkdirSync(output,{recursive:true});
function write(name,value){fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2)+'\n');}
async function api(user,method,route,payload){
 const headers={'Content-Type':'application/json',Authorization:`MediaBrowser Client="VelvetfinRig", Device="rig", DeviceId="${user?.DeviceId||'rig-program'}", Version="1.0"${user?.AccessToken?`, Token="${user.AccessToken}"`:''}`};
 const response=await fetch(new URL(route.replace(/^\/+/,'') ,base.endsWith('/')?base:base+'/'),{method,headers,body:payload===undefined?undefined:JSON.stringify(payload)});
 const text=await response.text();let body;try{body=JSON.parse(text);}catch{body=text;}
 return {status:response.status,body,headers:Object.fromEntries(response.headers)};
}
async function auth(key){const p=people[key],DeviceId='rig-security-'+key;assert(p,'missing seeded person '+key);const r=await api({DeviceId},'POST','/Users/AuthenticateByName',{Username:p.Name,Pw:p.Password});assert(r.status===200&&r.body?.User?.Id===p.Id,`auth ${key}: ${r.status}`);return {...r.body,DeviceId};}
async function authFixture(key){
 const endpoint=new URL(base);assert(['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)&&['http:','https:'].includes(endpoint.protocol),'fixture session renewal is confined to the owned loopback rig');
 const catalog=JSON.parse(fs.readFileSync(path.resolve(__dirname,'../../../tests/rig/seeded-people.json'),'utf8')),fixture=catalog[key],person=people[key];
 assert(['adult-new','adult-history','shared-device-a','shared-device-b','one-library','child-pg'].includes(key)&&fixture&&person&&person.Name===fixture.name&&person.Password===fixture.password,'session renewal requires the exact disposable seeded fixture credentials');
 const response=await api({DeviceId:'rig-fixture-'+key},'POST','/Users/AuthenticateByName',{Username:person.Name,Pw:person.Password});
 assert(response.status===200&&response.body?.User?.Id?.toLowerCase()===person.Id.toLowerCase(),'fixture authentication did not return its exact seeded identity: '+key+' HTTP '+response.status);return response.body;
}
async function check(name,fn){const started=Date.now();const record={name,startedAt:new Date().toISOString(),status:'running'};records.push(record);try{record.observations=await fn(record);record.status='pass';}catch(error){record.status='fail';record.error=String(error.stack||error);if(error.rigPhase){record.classification='setup-failure';record.phase=error.rigPhase;record.productSensitivity=false;}}record.durationMs=Date.now()-started;write('program-progress.json',records);console.log(JSON.stringify({name,status:record.status,error:record.error?.split('\n')[0],durationMs:record.durationMs}));return record;}
async function home(page){await page.navigate(new URL('web/#/home',base).toString());await page.waitFor(tv=>tv?document.querySelector('#indexPage:not(.hide) .card[data-id]'):document.querySelector('.mqh-root'),{timeout:45000},page.rigEnvironment?.layout==='tv');await page.raw.evaluate(()=>scrollTo(0,0));}
function pendingOwnedDelay(page,events,nativeRequest,frame,url,now,acquiring=false){
 if(!nativeRequest||!frame?.id||!frame.loaderId)return;
 const pending=[...page.pendingByRequest.keys()].map(request=>page.requestRecords.get(request));
 const delayed=events.filter(event=>{
  if(event.url!==url||!['delay','reorder'].includes(event.kind)||event.method!=='GET'||event.completedAt!==undefined||
     !Number.isFinite(event.at)||event.at>now||!Number.isSafeInteger(event.plannedDelayMs)||event.plannedDelayMs<100||event.plannedDelayMs>30000)return false;
  if(event.kind==='reorder'&&(typeof event.nativeRequestId!=='string'||!event.nativeRequestId||
     event.deliveredAt!==undefined||event.error!==undefined||!acquiring&&(event.responseStatus!==200||
     !Number.isFinite(event.responseReceivedAt)||event.responseReceivedAt<event.at||event.responseReceivedAt>now)))return false;
  const actual=pending.filter(row=>row?.requestGuid===event.requestGuid&&row.nativeRequestId===event.nativeRequestId&&row.url===url&&row.method==='GET');
  const recorded=nativeRequest(event.nativeRequestId);
  return actual.length===1&&recorded?.requestId===event.nativeRequestId&&recorded?.url===url&&recorded.method==='GET'&&
   recorded.frameId===frame.id&&recorded.loaderId===frame.loaderId;
 });
 if(delayed.length===1)return delayed[0];
}
function pendingSettingsDelay(page,events,nativeRequest,frame,base,now){
 return pendingOwnedDelay(page,events,nativeRequest,frame,new URL('Velvetfin/Settings',base.endsWith('/')?base:base+'/').href,now);
}
function pendingMyListMembership(page,state,nativeRequest,currentMainFrame,base,sourcePhase,log,snapshot,truth,results=[]){
 const {documentIdentity}=require('./lifecycle'),document=documentIdentity(log),frame=currentMainFrame?.();
 const actor=String(state.creds.UserId).replace(/-/g,'').toLowerCase(),norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
 if(!Number.isInteger(sourcePhase)||sourcePhase!==results.length||!document||frame?.id!==document[0]||frame.loaderId!==document[1]||
  snapshot.url!==document[2]||norm(snapshot.userId)!==actor||norm(log.current.userId)!==actor||snapshot.at>log.current.at)return;
 const roots=snapshot.roots.filter(root=>root.visible),current=log.current.roots.filter(root=>root.visible);
 if(roots.length!==1||current.length!==1)return;
 const root=roots[0],live=current[0],writer=root.mylistWriter,now=log.current.at;
 const owned=home=>norm(home.owner)===actor&&home.mylistWriter?.owned===true;
 const sameWriter=home=>owned(home)&&home.id===root.id&&home.mylistWriter.stateId===writer?.stateId&&home.mylistWriter.cacheId===writer?.cacheId&&home.mylistWriter.pendingId===writer?.pendingId;
 if(!Number.isSafeInteger(root.id)||root.id<1||!owned(root)||!sameWriter(live)||
  ![writer.stateId,writer.cacheId,writer.pendingId].every(id=>Number.isSafeInteger(id)&&id>0)||
  ![writer,live.mylistWriter].every(row=>row.pending===true&&row.dirty===true&&row.queued===true))return;
 const ids=(root.rows.mylist||[]).filter(id=>!truth.has(id.toLowerCase()));if(!ids.length)return;
 const endpoint=new URL('Items',base.replace(/\/$/,'')+'/'),asset=new URL('web/velvetfin/velvetfin.js',base.replace(/\/$/,'')+'/').href;
 const candidates=[];
 for(const [faultIndex,event] of state.faults.events.entries()){
  const url=URL.parse(event.url);if(!url||url.origin!==endpoint.origin||url.pathname!==endpoint.pathname||url.hash||url.username||url.password||
   url.searchParams.getAll('userId').length!==1||norm(url.searchParams.get('userId'))!==actor||
   url.searchParams.getAll('IsFavorite').length!==1||url.searchParams.get('IsFavorite')!=='true'||event.error||event.deliveredAt!==undefined||
   !pendingOwnedDelay(page,[event],nativeRequest,frame,event.url,now))continue;
  const due=(event.kind==='reorder'?event.responseReceivedAt:event.at)+event.plannedDelayMs;
  const protocol=nativeRequest(event.nativeRequestId),frames=ownedCallerFrames(protocol,asset,true);
  if(now>=due||snapshot.at<event.at||!['getJSON','myList','refreshHomeFeed'].every(name=>frames.some(row=>row.functionName===name))||
   page.requests.filter(row=>row.requestGuid===event.requestGuid||row.nativeRequestId===event.nativeRequestId).length!==1)continue;
  candidates.push({faultIndex,event});
 }
 const held=candidates.at(-1);if(!held)return;
 const items=[];
 for(const id of ids){
  const writes=page.requests.map((row,writeIndex)=>({row,writeIndex})).filter(({row})=>{
   const url=URL.parse(row.url);
   return url?.origin===endpoint.origin&&url.pathname===endpoint.pathname.replace(/Items$/,'UserFavoriteItems/')+encodeURIComponent(id)&&
    url.searchParams.getAll('userId').length===1&&norm(url.searchParams.get('userId'))===actor&&row.method==='DELETE'&&row.status===200&&
    typeof row.requestGuid==='string'&&!!row.requestGuid&&typeof row.nativeRequestId==='string'&&!!row.nativeRequestId&&
    page.requests.filter(item=>item.requestGuid===row.requestGuid||item.nativeRequestId===row.nativeRequestId).length===1&&
    row.at>=(held.event.kind==='reorder'?held.event.responseReceivedAt:held.event.at)&&row.at<snapshot.at&&
    results.some((result,index)=>result.step.action==='favorite'&&norm(result.observation.userId)===actor&&
     result.observation.nativeCurrentUser?.status===200&&norm(result.observation.nativeCurrentUser.returnedUserId)===actor&&
     result.observation.snapshot.url===document[2]&&row.at>=(index?results[index-1].observation.at:document[3])&&row.at<=result.observation.at);
  });
  const write=writes.at(-1);if(!write)return;
  const baselineIndex=state.lifecycle.checks.findLastIndex(check=>{
   const actual=check.actual,old=actual?.snapshot,homes=old?.roots?.filter(home=>home.visible);
   return check.id==='current-account-home'&&check.passed===true&&actual.membershipChecked===true&&norm(actual.userId)===actor&&
    old.url===snapshot.url&&old.at>=Math.max(document[3],held.event.at)&&old.at<write.row.at&&homes?.length===1&&sameWriter(homes[0])&&homes[0].mylistWriter.pending===true&&
    homes[0].rows.mylist?.some(item=>norm(item)===norm(id))&&actual.truth.mylist.some(item=>norm(item)===norm(id));
  });
  if(baselineIndex<0)return;items.push({id,writeIndex:write.writeIndex,baselineIndex});
 }
 return{row:'mylist',sourcePhase,faultIndex:held.faultIndex,observedAt:now,nativeDocument:log.nativeDocument,items};
}
function pendingCustomizePrerequisite(page,events,nativeRequest,frame,base,now,userId,acquiring=false){
 const actor=userId?.toLowerCase();
 if(!actor||!nativeRequest||!frame?.id||!frame.loaderId)return;
 const server=base.replace(/\/$/,'')+'/',views=new URL('UserViews',server),prefs=new URL('DisplayPreferences/velvetfin',server),
  asset=new URL('web/velvetfin/velvetfin.js',server).href;
 const pending=[...page.pendingByRequest.keys()].map(request=>page.requestRecords.get(request));
 const held=events.filter(event=>{
  if(event.kind!=='reorder'||(!acquiring||event.requestedUserId!==undefined)&&event.requestedUserId?.toLowerCase()!==actor||typeof event.requestGuid!=='string'||!event.requestGuid)return false;
  const url=URL.parse(event.url),preference=url?.pathname===prefs.pathname;
  if(!url||url.origin!==views.origin||url.hash||url.username||url.password||url.searchParams.get('userId')?.toLowerCase()!==actor||
   !(preference?url.searchParams.size===2&&url.searchParams.get('client')==='velvetfin':url.pathname===views.pathname&&url.searchParams.size===1))return false;
  if(!pendingOwnedDelay(page,[event],nativeRequest,frame,event.url,now,acquiring))return false;
  const actual=pending.find(row=>row?.requestGuid===event.requestGuid&&row.nativeRequestId===event.nativeRequestId),
   identities=(page.requests||pending).filter(row=>row?.requestGuid===event.requestGuid||row?.nativeRequestId===event.nativeRequestId);
  if(identities.length!==1||actual.status!==undefined||!Number.isFinite(actual.at)||actual.at>event.at)return false;
  const frames=ownedCallerFrames(nativeRequest(event.nativeRequestId),asset,preference),has=name=>frames.some(frame=>frame.functionName===name);
  if(!preference)return has('getJSON')&&has('');
  const read=actual.preferenceRead;
  return has('readRecord')&&has('fetchPreferences')&&has('loadPreferences')&&read?.url===event.url&&read.requestedAt===actual.at&&
   read.pending===true&&read.readable===false&&read.status===undefined&&read.completedAt===undefined&&read.error===undefined;
 });
 if(held.length===1)return held[0];
}
function seededCustomizeTimeout(page,events,nativeRequest,frame,base,now=Date.now(),userId,startedAt=now){
 const ordinary=Math.max(1,startedAt+20000-now),delay=pendingSettingsDelay(page,events,nativeRequest,frame,base,now)||
  pendingCustomizePrerequisite(page,events,nativeRequest,frame,base,now,userId);
 if(!delay)return ordinary;
 // The seeded rig owns this delay. Require the real panel to open no later
 // than three seconds after the scheduled release, or the ordinary deadline.
 const heldAt=delay.kind==='reorder'?delay.responseReceivedAt:delay.at;
 return Math.max(ordinary,heldAt+delay.plannedDelayMs-now+3000);
}
function pendingRetiredViews(page,state,displaced,nativeRequest,frame,base,observation,pendingAt){
 if(!displaced?.size||!nativeRequest||!frame?.id||!frame.loaderId||!Number.isFinite(observation?.at)||observation.at>pendingAt)return;
 const pending=state.faults.events.filter(event=>event.completedAt===undefined);
 if(pending.length!==1)return;
 const [event]=pending,{nativeRequestId:id,requestGuid:guid,requestedUserId}=event;
 const actor=state.creds?.UserId?.toLowerCase(),owner=requestedUserId?.toLowerCase();
 const server=base.replace(/\/$/,'')+'/',endpoint=new URL('UserViews',server);
 if(event.kind!=='reorder'||event.method!=='GET'||event.error||event.deliveredAt!==undefined||event.responseStatus!==200||
  !id||!guid||!owner||!actor||owner===actor||!event.url?.startsWith(endpoint.href+'?')||!Number.isSafeInteger(event.plannedDelayMs)||
  event.plannedDelayMs<100||event.plannedDelayMs>30000||![event.at,event.responseReceivedAt].every(Number.isFinite)||
  event.at>event.responseReceivedAt||event.responseReceivedAt>observation.at)return;
 const url=new URL(event.url);
 if(url.hash||url.searchParams.size!==1||url.searchParams.get('userId')?.toLowerCase()!==owner)return;
 const requests=[...page.pendingByRequest.keys()];
 if(requests.some(request=>!displaced.get(request)?.terminal))return;
 const sameRequest=requests.filter(request=>{
  const row=page.requestRecords.get(request);
  return row?.nativeRequestId===id||row?.requestGuid===guid;
 });
 if(sameRequest.length!==1)return;
 const [request]=sameRequest,actual=page.requestRecords.get(request),retirement=displaced.get(request),recorded=nativeRequest(id);
 if(actual.requestGuid!==guid||actual.nativeRequestId!==id||actual.url!==event.url||actual.method!=='GET'||actual.type!=='fetch'||
  actual.status!==undefined||retirement.requestGuid!==guid||retirement.nativeRequestId!==id||retirement.type!=='Fetch'||
  retirement.frameId!==frame.id||retirement.replacementLoaderId!==frame.loaderId||retirement.loaderId===frame.loaderId||
  recorded?.requestId!==id||recorded.url!==event.url||recorded.method!=='GET'||recorded.frameId!==frame.id||
  recorded.loaderId!==retirement.loaderId)return;
 const callers=ownedCallerFrames(recorded,new URL('web/velvetfin/velvetfin.js',server).href);
 if(!['getJSON',''].every(name=>callers.some(call=>call.functionName===name)))return;
 const terminal=retirement.terminal;
 if(terminal.method!=='Tracing.ResourceFinish'||terminal.didFail!==true||terminal.nativeRequestId!==id||
  ![terminal.timestamp,recorded.requestTimestamp,recorded.requestWallTime].every(Number.isFinite)||
  terminal.requestTimestamp!==recorded.requestTimestamp||terminal.timestamp<recorded.requestTimestamp)return;
 const terminalAt=(recorded.requestWallTime+terminal.timestamp-recorded.requestTimestamp)*1000;
 if(terminalAt<event.responseReceivedAt||terminalAt>observation.at)return;
 if(observation.userId?.toLowerCase()!==actor||observation.nativeCurrentUser?.status!==200||
  observation.nativeCurrentUser.returnedUserId?.toLowerCase()!==actor||observation.snapshot?.userId?.toLowerCase()!==actor)return;
 const {documentIdentity}=require('./lifecycle');
 const documents=(state.lifecycle?.documents||[]).map(log=>({identity:documentIdentity(log),current:log.current}));
 const old=documents.find(row=>row.identity?.[0]===frame.id&&row.identity[1]===retirement.loaderId);
 const current=documents.find(row=>row.identity?.[0]===frame.id&&row.identity[1]===frame.loaderId);
 if(old?.current?.userId?.toLowerCase()!==owner||!(old.identity[3]<=event.at&&event.at<=old.current.at&&old.current.at<terminalAt)||
  current?.current?.userId?.toLowerCase()!==actor||current.identity[2]!==observation.snapshot.url||
  !(old.identity[3]<current.identity[3]&&current.identity[3]<=terminalAt&&current.current.at<=observation.at))return;
 return {event,retirement,document:current.identity,actor};
}
async function settleGeneratedSequence(page,state,resources,settleNative,{
 nativeRequest,currentMainFrame,displacedDocumentRequests,lastObservation,base,now=Date.now
}){
 const last=resources?.samples.at(-1),pendingAt=now();
 const blocked=last?.status==='unmatched'&&last.reason==='native work pending';
 const delay=blocked&&pendingSettingsDelay(page,state.faults.events,nativeRequest,currentMainFrame?.(),base,pendingAt);
 const retired=blocked&&!delay&&pendingRetiredViews(page,state,displacedDocumentRequests?.(),nativeRequest,currentMainFrame?.(),base,lastObservation,pendingAt);
 // Clear and settle at the original boundary, before observing the new Home.
 const settled=await settleNative();
 if(!delay&&!retired)return settled;
 if(retired){
  const {event,actor,document,retirement}=retired,frame=currentMainFrame();
  const completions=settled.faultEvents?.filter(row=>row.id===event.id);
  if(!settled.complete||settled.pendingRequests?.length!==0||completions?.length!==1||event.error||
    completions[0].kind!==event.kind||completions[0].at!==event.at||completions[0].deliveredAt!==event.deliveredAt||
    completions[0].completedAt!==event.completedAt||!(pendingAt<=settled.startedAt&&settled.startedAt<=event.deliveredAt&&
     event.responseReceivedAt+event.plannedDelayMs<=event.deliveredAt&&event.deliveredAt<=event.completedAt&&event.completedAt<=settled.finishedAt)||
    !settled.retiredDocumentRequests?.some(row=>JSON.stringify(row)===JSON.stringify(retirement))||
    frame?.id!==document[0]||frame.loaderId!==document[1]||state.creds.UserId.toLowerCase()!==actor)return;
 }
 const sampleStartedAt=now(),sample=await resources.checkpoint(page,state,delay?'settings-settled':'retired-views-settled');
 const evidence={requestId:(delay||retired.event).nativeRequestId,pendingAt,settleStartedAt:settled.startedAt,
  settleFinishedAt:settled.finishedAt,sampleStartedAt,sampleFinishedAt:now()};
 if(delay)sample.settingsSettlement=evidence;
 else sample.retiredViewsSettlement={...evidence,retirement:retired.retirement};
 return settled;
}
async function openCustomize(page,faults,nativeRequest,currentMainFrame,userId){
 await page.click('.mqx-hbtn');
 const startedAt=Date.now(),frame=currentMainFrame?.(),acquiring=pendingCustomizePrerequisite(page,faults.events,nativeRequest,frame,base,startedAt,userId,true);
 let same=true;
 while(acquiring&&acquiring.responseReceivedAt===undefined&&acquiring.responseStatus===undefined&&Date.now()<startedAt+20000){
  const active=currentMainFrame?.();
  if(active?.id!==frame.id||active.loaderId!==frame.loaderId||pendingCustomizePrerequisite(page,faults.events,nativeRequest,active,base,Date.now(),userId,true)!==acquiring){same=false;break;}
  await sleep(Math.min(25,startedAt+20000-Date.now()));
 }
 const active=currentMainFrame?.();
 if(acquiring&&(active?.id!==frame.id||active.loaderId!==frame.loaderId))same=false;
 const timeout=seededCustomizeTimeout(page,same?faults.events:[],nativeRequest,active,base,Date.now(),userId,startedAt);
 await page.waitFor(()=>{const p=document.querySelector('.mqx-panel');return p&&p.getBoundingClientRect().width>0;},{timeout});
}
async function settle(page){await sleep(100);await page.waitFor(()=>document.readyState==='complete',{timeout:15000});}
async function authorized(creds){return require('./allowed-items').get({creds,fetch:route=>apiGet(base,creds,route)});}
async function sharedBrowseWitness(page,state,fixture,{base,apiGet,home,paginateBrowse,now=Date.now}){
 const norm=value=>String(value||'').replace(/-/g,'').toLowerCase();
 const userId=state.creds.UserId,actor=norm(userId),startedAt=now();
 const visibleParent=norm(fixture.parents?.Movies),hiddenParent=norm(fixture.parents?.['Hidden Movies']);
 const shared=norm(fixture.sharedId),visibleOnly=norm(fixture.visibleOnlyId),hiddenOnly=norm(fixture.hiddenOnlyId);
 assert(actor&&visibleParent&&hiddenParent&&visibleParent!==hiddenParent&&norm(fixture.hiddenLibrary)===hiddenParent&&
  shared&&visibleOnly&&hiddenOnly&&new Set([shared,visibleOnly,hiddenOnly]).size===3,'invalid native shared movie fixture');
 const evidence={userId,startedAt,parents:{visible:visibleParent,hidden:hiddenParent},shared,visibleOnly,hiddenOnly,reads:[]};
 const check=(condition,message)=>{if(!condition){const error=Error(message);error.sharedBrowseWitness=evidence;throw error;}};
 const get=async route=>{
  const body=await apiGet(base,state.creds,route);
  const endpoint=new URL(route,'http://fixture');
  if(endpoint.pathname.endsWith('/Views')){
   evidence.reads.push({route,parents:body.Items.map(({Id,Name,CollectionType})=>({id:norm(Id),name:Name,type:CollectionType}))});
  }else if(endpoint.pathname==='/Items'){
   evidence.reads.push({route,parent:norm(endpoint.searchParams.get('ParentId')),total:body.TotalRecordCount,
    controls:body.Items.map(item=>norm(item.Id)).filter(id=>[shared,visibleOnly,hiddenOnly].includes(id))});
  }
  return body;
 };
 const currentRoute='/Users/'+userId,current=await get(currentRoute);
 evidence.nativeCurrentUser={route:currentRoute,id:current.Id};
 check(norm(current.Id)===actor,'shared Browse witness native actor changed');
 const allowed=await require('./allowed-items').get({creds:state.creds,fetch:get});
 const parents=new Set(allowed.oracle.nativeViews.map(norm));
 const hidden=new Set(allowed.oracle.hiddenLibraries.map(norm));
 evidence.hiddenLibraries=[...hidden];
 const views=evidence.reads.find(read=>read.parents)?.parents||[];
 if(!parents.has(visibleParent)||!parents.has(hiddenParent)||hidden.has(visibleParent)||!hidden.has(hiddenParent)||
    [shared,visibleOnly,hiddenOnly].some(id=>!allowed.server.has(id))){
  check(actor!==norm(fixture.actor),'shared Browse witness fixture actor lost its native access or hidden preference');
  return {...evidence,status:'inapplicable',reason:'current actor lacks both native parents, the expected hidden policy or all three controls'};
 }
 check(views.filter(view=>view.id===visibleParent).length===1&&views.some(view=>view.id===visibleParent&&view.name==='Movies'&&view.type==='movies')&&
  views.filter(view=>view.id===hiddenParent).length===1&&views.some(view=>view.id===hiddenParent&&view.name==='Hidden Movies'&&view.type==='movies'),
 'shared Browse witness native parent identities disagree');
 const parentRow=parent=>{
  const matches=evidence.reads.filter(read=>read.parent===parent);
  check(matches.length===1,'shared Browse witness lacks one complete current-actor inventory for a parent');
  return new Set(matches[0].controls);
 };
 const visible=parentRow(visibleParent),privateIds=parentRow(hiddenParent);
 check(visible.has(shared)&&privateIds.has(shared)&&visible.has(visibleOnly)&&!privateIds.has(visibleOnly)&&
  privateIds.has(hiddenOnly)&&!visible.has(hiddenOnly),'shared Browse witness current actor parent controls disagree');
 check(allowed.has(shared)&&allowed.has(visibleOnly)&&allowed.excluded.has(hiddenOnly),'shared Browse witness authorization disagrees with native parent controls');
 await home(page);
 const more=page.raw.locator('#indexPage:not(.hide) .mqh-root .mqh-row[data-row="latestMovies"] .mqh-more:visible');
 await more.click({timeout:30000});
 const feed=await paginateBrowse(page.raw,{});
 const rendered=await page.evaluate(()=>{
  const element=document.querySelector('#indexPage:not(.hide) .mqh-browse[data-browse="latestMovies"]');
  return {userId:window.ApiClient?.getCurrentUserId?.(),url:location.href,visible:!!element?.getClientRects().length&&!element.closest('.hide,[hidden]'),
   ids:element?[...element.querySelectorAll('.mqh-card[data-id]')].map(card=>card.dataset.id):null};
 });
 evidence.feed={...feed,...rendered};
 check(norm(rendered.userId)===actor,'shared Browse witness renderer actor changed');
 check(feed.done&&feed.key==='latestMovies'&&rendered.visible&&Array.isArray(rendered.ids)&&rendered.ids.length===feed.cards,
  'shared Browse witness did not read the complete Latest Movies feed');
 const ids=rendered.ids.map(norm),unique=new Set(ids);
 check(unique.has(shared),'Latest Movies Browse omitted the shared native movie');
 check(unique.has(visibleOnly),'Latest Movies Browse omitted the visible-only native control');
 check(!unique.has(hiddenOnly),'Latest Movies Browse exposed the hidden-only native control');
 check(ids.length===unique.size&&ids.every(id=>allowed.has(id)),'Latest Movies Browse contains duplicate or unauthorized native IDs');
 return {...evidence,status:'passed',finishedAt:now()};
}
function ownedCallerFrames(recorded,asset,parents=false){
 if(recorded?.initiator?.type!=='script')return [];
 const frames=[];
 for(let stack=recorded.initiator.stack,depth=0;stack&&depth<64;stack=parents?stack.parent:null,depth++)
  frames.push(...(stack.callFrames||[]).filter(frame=>frame.url.split('?')[0]===asset&&!frame.url.includes('#')));
 return frames;
}
function emptyLibraryParse(row,prefix,syntax,expanded,apiUrls){
 const detail=row.arguments?.[1];
 if(detail?.message!==expanded||typeof detail.stack!=='string'||Object.keys(detail).length!==2)return false;
 const [head,native,views,readiness,...rest]=detail.stack.split('\n');
 if(head!==syntax||!readiness||rest.length)return false;
 const location=(line,start,end='')=>{
  if(!line.startsWith(start)||(end&&!line.endsWith(end)))return false;
  return /^[1-9]\d*:[1-9]\d*$/.test(line.slice(start.length,line.length-end.length));
 };
 return apiUrls.some(url=>location(native,'    at '+url+':'))&&
  location(views,'    at async Object.feedViews ('+row.url+':',')')&&
  location(readiness,'    at async readLibraryReadiness ('+row.url+':',')')&&
  row.text===[prefix+' SyntaxError: '+expanded,native,views,readiness].join('\n');
}
function forcedConsolePairs(candidates){
 const pairs=new Map();
 while(candidates.size){
  const forced=[...candidates]
   .filter(([,indices])=>indices.size===1)
   .map(([id,indices])=>[id,[...indices][0]]);
  const claimed=new Set(forced.map(([,index])=>index));
  if(!forced.length||claimed.size!==forced.length)break;
  for(const [id,index] of forced){
   pairs.set(id,index);
   candidates.delete(id);
  }
  for(const indices of candidates.values()){
   for(const index of claimed)indices.delete(index);
  }
 }
 return pairs;
}
function networkLibraryWarning(row,recorded,asset,apiAsset,message){
 const args=row.arguments;
 const detail=args?.[1];
 const frames=recorded.initiator?.stack?.callFrames;
 const names=['window.fetch','k','value','value','getJSON',''];
 if(row.type!=='warning'||row.url?.split('?')[0]!==asset||row.url.includes('#')||
  args?.length!==2||args[0]!==message||detail?.message!=='Failed to fetch'||Object.keys(detail).length!==2||
  typeof detail.stack!=='string'||row.text!==message+' '+detail.stack||!Array.isArray(frames)||frames.length!==6)return false;
 if(frames.some((frame,index)=>frame.functionName!==names[index]||
  !Number.isInteger(frame.lineNumber)||frame.lineNumber<0||!Number.isInteger(frame.columnNumber)||frame.columnNumber<0))return false;
 if(frames[0].url!=='velvetfin-test-instrumentation://metrics/init.js'||
  frames.slice(1,4).some(frame=>frame.url!==frames[1].url||frame.url.split('?')[0]!==apiAsset||frame.url.includes('#'))||
  frames.slice(4).some(frame=>frame.url!==row.url))return false;
 const lines=detail.stack.split('\n');
 const labels=['window.fetch','k','e.value','e.value','Object.getJSON'];
 if(lines.length!==9||lines[0]!=='TypeError: Failed to fetch')return false;
 for(const [index,frame] of frames.entries()){
  const caller=index===5?'':labels[index]+' (';
  const line='    at '+caller+frame.url+':'+(frame.lineNumber+1)+':'+(frame.columnNumber+1)+(index===5?'':')');
  if(lines[index+1]!==line)return false;
 }
 const tail=(line,name)=>{
  const prefix='    at async '+name+' ('+row.url+':';
  return line.startsWith(prefix)&&line.endsWith(')')&&/^[1-9]\d*:[1-9]\d*$/.test(line.slice(prefix.length,-1));
 };
 return tail(lines[7],'Object.feedViews')&&tail(lines[8],'readLibraryReadiness');
}
function expectedNetworkLibraryWarnings(page,state,nativeRequest,message,pairs){
 const result=new Set();
 if(!state.lifecycle||!nativeRequest)return result;
 const server=base.replace(/\/$/,'')+'/';
 const endpoint=new URL('UserViews',server).href;
 const asset=new URL('web/velvetfin/velvetfin.js',server).href;
 const apiAsset=new URL('web/node_modules.jellyfin-apiclient.bundle.js',server).href;
 const candidates=new Map();
 const owned=new Map();
 for(const event of state.faults.events){
  if(event.kind!=='network'||event.method!=='GET'||event.url?.split('?')[0]!==endpoint||event.url.includes('#')||event.injected!==true||
   event.abortCode!=='failed'||event.status!==0||event.error||!event.nativeRequestId||!event.requestGuid||
   state.faults.events.filter(row=>row.nativeRequestId===event.nativeRequestId||row.requestGuid===event.requestGuid).length!==1)continue;
  const url=new URL(event.url);
  const actor=url.searchParams.get('userId')?.toLowerCase();
  if(url.searchParams.size!==1||!actor)continue;
  const actorUrl=new URL('Users/'+encodeURIComponent(actor),server).href;
  const capturedActor=page.requests.some(row=>row.method==='GET'&&row.status===200&&row.url===actorUrl&&
   Number.isFinite(row.at)&&row.at<=event.at);
  if(actor!==state.creds?.UserId?.toLowerCase()&&!capturedActor)continue;
  const native=nativeRequest(event.nativeRequestId);
  const terminal=native?.loadingFailure;
  const frames=ownedCallerFrames(native,asset);
  const requests=page.requests.filter(row=>row.nativeRequestId===event.nativeRequestId||row.requestGuid===event.requestGuid);
  const failures=(page.failedRequests||[]).filter(row=>row.nativeRequestId===event.nativeRequestId||row.requestGuid===event.requestGuid);
  if(requests.length!==1||failures.length!==1)continue;
  const [request]=requests;
  const [failure]=failures;
  if(native?.requestId!==event.nativeRequestId||native.url!==event.url||native.method!=='GET'||!native.frameId||!native.loaderId||
   !frames.some(f=>f.functionName==='getJSON')||!frames.some(f=>f.functionName==='')||request.requestGuid!==event.requestGuid||request.nativeRequestId!==event.nativeRequestId||
   request.url!==event.url||request.method!=='GET'||Object.hasOwn(request,'status')||request.type!=='fetch'||
   failure.requestGuid!==event.requestGuid||failure.nativeRequestId!==event.nativeRequestId||failure.url!==event.url||failure.method!=='GET'||failure.error!=='net::ERR_FAILED'||
   terminal?.event!=='Network.loadingFailed'||terminal.requestId!==event.nativeRequestId||terminal.type!=='Fetch'||terminal.errorText!=='net::ERR_FAILED'||terminal.canceled!==false||terminal.blockedReason)continue;
  const times=[request.at,event.at,event.completedAt,native.requestTimestamp,native.requestWallTime,terminal.timestamp,terminal.at,failure.at];
  if(!times.every(Number.isFinite)||request.at>event.at||event.at>Math.min(event.completedAt,terminal.at,failure.at)||
   Math.max(terminal.at,failure.at)>event.completedAt+200||terminal.timestamp<native.requestTimestamp||
   Math.abs((native.requestWallTime+terminal.timestamp-native.requestTimestamp)*1000-terminal.at)>200||Math.abs(terminal.at-failure.at)>200)continue;
  const indices=new Set();
  for(const [index,row] of page.console.entries()){
   if(row.type==='error'&&row.url===event.url&&row.text==='Failed to load resource: net::ERR_FAILED'&&
    Number.isFinite(row.at)&&event.at<=row.at&&Math.abs(row.at-terminal.at)<=200&&Math.abs(row.at-failure.at)<=200)indices.add(index);
  }
  if(indices.size){
   candidates.set(event.nativeRequestId,indices);
   owned.set(event.nativeRequestId,{event,native,terminal,failure});
  }
 }
 const warnings=new Map();
 for(const id of forcedConsolePairs(candidates).keys()){
  const {event,native,terminal,failure}=owned.get(id);
  const indices=new Set();
  for(const [index,row] of page.console.entries()){
   if(Number.isFinite(row.at)&&event.at<=row.at&&Math.abs(row.at-terminal.at)<=200&&Math.abs(row.at-failure.at)<=200&&
    networkLibraryWarning(row,native,asset,apiAsset,message))indices.add(index);
  }
  if(indices.size)warnings.set(id,indices);
 }
 for(const [id,index] of forcedConsolePairs(warnings)){result.add(index);pairs?.set(id,index);}
 return result;
}
function terminalUserViewsFailure(page,state,nativeRequest,document,observedAt,beforeAt){
 if(!nativeRequest||!Array.isArray(document)||document.length!==4||!Number.isFinite(document[3])||
  !Number.isFinite(observedAt)||!Number.isFinite(beforeAt)||observedAt>beforeAt)return;
 const pairs=new Map(),actor=state.creds.UserId.replace(/-/g,'').toLowerCase();
 expectedNetworkLibraryWarnings(page,state,nativeRequest,'[Velvetfin] library list unavailable; feeds wait until retry',pairs);
 const matches=[];
 for(const [id,warningIndex] of pairs){
  const native=nativeRequest(id),event=state.faults.events.find(row=>row.nativeRequestId===id),warning=page.console[warningIndex];
  if(native.frameId!==document[0]||native.loaderId!==document[1]||
   new URL(event.url).searchParams.get('userId')?.replace(/-/g,'').toLowerCase()!==actor||
   !Number.isFinite(event.completedAt)||document[3]>event.at||event.at>observedAt||event.completedAt>observedAt||
   native.loadingFailure.at>observedAt||warning.at>observedAt)continue;
  matches.push({faultIndex:state.faults.events.indexOf(event),warningIndex});
 }
 return matches.sort((a,b)=>a.warningIndex-b.warningIndex).at(-1);
}
function expectedLibraryWarning(warning,page,state,nativeRequest){
 const message='[Velvetfin] library list unavailable; feeds wait until retry';
 if(warning.text?.startsWith(message+' TypeError: Failed to fetch'))return expectedNetworkLibraryWarnings(page,state,nativeRequest,message).has(page.console.indexOf(warning));
 const errorMessage='Unexpected end of JSON input',syntax='SyntaxError: '+errorMessage;
 const emptyMessage="Failed to execute 'json' on 'Response': "+errorMessage;
 const empty=warning.text?.startsWith(message+' SyntaxError: '+emptyMessage+'\n');
 const parse=empty||warning.text===message+' '+syntax;
 if(!state.lifecycle||warning.type!=='warning'||(!parse&&warning.text!==message+' Response'))return false;
 const server=base.replace(/\/$/,'')+'/',asset=new URL('web/velvetfin/velvetfin.js',server).href;
 const endpoint=new URL('UserViews',server).href;
 const apiAsset=new URL('web/node_modules.jellyfin-apiclient.bundle.js',server).href;
 const apiUrls=recorded=>ownedCallerFrames(recorded,apiAsset).map(frame=>frame.url);
 const matches=(row,fault,recorded)=>{
  const args=row.arguments;
  if(row.type!=='warning'||row.text!==warning.text||row.url?.split('?')[0]!==asset||row.url.includes('#')||
     args?.length!==2||args[0]!==message||!(fault.respondedAt<=row.at&&row.at<=fault.completedAt+1000))return false;
  if(empty)return emptyLibraryParse(row,message,syntax,emptyMessage,apiUrls(recorded));
  if(parse)return args[1]?.message===errorMessage&&args[1].stack===syntax&&Object.keys(args[1]).length===2;
  return args[1]?.type==='basic'&&Object.entries(args[1]).every(([key,value])=>key==='type'||value===undefined);
 };
 const faults=state.faults.events.filter(fault=>{
  if(fault.method!=='GET'||fault.injected!==true||fault.error||fault.url.split('?')[0]!==endpoint)return false;
  if(!parse)return fault.kind==='status'&&fault.status===503&&matches(warning,fault);
  if(fault.status!==200||fault.kind!==(empty?'empty':'malformed')||
     ![fault.at,fault.respondedAt,fault.completedAt].every(Number.isFinite)||
     fault.at>fault.respondedAt||fault.respondedAt>fault.completedAt)return false;
  const expectedBody=crypto.createHash('sha256').update(fault.kind==='empty'?'':'{"truncated":').digest('hex');
  const recorded=nativeRequest?.(fault.nativeRequestId),frames=ownedCallerFrames(recorded,asset);
  return fault.bodySha256===expectedBody&&recorded&&recorded.requestId===fault.nativeRequestId&&recorded.url===fault.url&&
   recorded.method==='GET'&&frames.some(frame=>frame.functionName==='getJSON')&&
   frames.some(frame=>frame.functionName==='')&&frames.some(frame=>frame.url===warning.url)&&matches(warning,fault,recorded);
 });
 if(faults.length!==1)return false;
 const fault=faults[0];
 const recorded=parse?nativeRequest?.(fault.nativeRequestId):undefined;
 return page.console.filter(row=>matches(row,fault,recorded)).length===1&&
  page.requests.filter(row=>row.method==='GET'&&row.status===fault.status&&row.url===fault.url&&
   row.requestGuid&&row.requestGuid===fault.requestGuid&&row.nativeRequestId&&row.nativeRequestId===fault.nativeRequestId).length===1;
}
async function invariants(page,state,nativeRequest){
 await page.captureInitiators();
 const snap=await page.evaluate(()=>{const rowKeys=Array.from(document.querySelectorAll('.mqh-root .mqh-row')).map(x=>x.dataset.row);return{roots:document.querySelectorAll('.mqh-root').length,heroes:document.querySelectorAll('.mqh-hero').length,panels:document.querySelectorAll('.mqx-panel').length,rowKeys,ids:Array.from(document.querySelectorAll('.mqh-root [data-id],.mqh-pop [data-id],.mqh-browse [data-id]')).map(x=>x.dataset.id).filter(Boolean),becauseCards:document.querySelectorAll('.mqh-row[data-row=because] .mqh-card[data-id]').length,xss:!!window.__velvetfinXss||!!window.__vfXss,unhandled:window.__vfUnhandled||[],width:innerWidth,scrollWidth:document.documentElement.scrollWidth};});
 assert(snap.roots<=1&&snap.heroes<=1&&snap.panels<=1,'duplicate Velvetfin roots/hero/panel '+JSON.stringify(snap));
 assert(new Set(snap.rowKeys).size===snap.rowKeys.length,'duplicate home rows');
 assert(!snap.xss,'XSS sentinel executed');assert(!snap.unhandled.length,'unhandled promise rejection '+JSON.stringify(snap.unhandled));
 assert(snap.ids.every(id=>state.allowed.has(id.toLowerCase())),'DOM contains a hidden or server-inaccessible item '+snap.ids.filter(id=>!state.allowed.has(id.toLowerCase())).join(','));
 if(state.historyOracle&&snap.becauseCards){const history=await apiGet(base,state.creds,`/Items?userId=${state.creds.UserId}&IncludeItemTypes=Movie,Series&IsPlayed=true&Recursive=true&Limit=1`);assert(history.Items.length>0,'current account has no history but rendered another account\'s Because you watched feed');}
 for(const req of page.requests.slice(state.requestStart)){
  const url=new URL(req.url);const uid=url.searchParams.get('userId')||url.searchParams.get('UserId')||url.pathname.match(/\/Users\/([a-f0-9]{32})(?:\/|$)/i)?.[1];
  assert(!uid||uid.toLowerCase()===state.creds.UserId.toLowerCase(),'request carries another account ID '+req.url);
  const target=url.pathname.match(/\/Items\/([a-f0-9]{32})(?:\/|$)/i)?.[1];
  if(target&&/\/velvetfin\/velvetfin\.js/.test(req.initiatorStack||''))assert(state.allowed.server.has(target.toLowerCase()),'Velvetfin requested an item inaccessible to the current account '+target);
  if(req.method==='POST'&&/DisplayPreferences\/velvetfin/i.test(url.pathname)){
   const reads=page.preferenceReads.filter(read=>{const url=new URL(read.url),uid=url.searchParams.get('userId')||url.searchParams.get('UserId');return uid?.toLowerCase()===state.creds.UserId.toLowerCase()&&read.requestedAt<=req.at;}).sort((a,b)=>a.requestedAt-b.requestedAt),last=reads.at(-1);
   assert(last?.readable&&!last.pending&&last.completedAt<=req.at+2,'preference write followed a failed or unconfirmed current/legacy read');
   const next=JSON.parse(req.body).CustomPrefs||{};
   const changed=Object.keys(next).filter(k=>next[k]!==state.beforePrefs[k]);
   assert(changed.every(k=>state.changed.has(k)),'preference write changes unedited keys '+changed.join(','));
  }
 }
 assert(snap.scrollWidth<=snap.width+2,'horizontal page overflow '+snap.scrollWidth+' > '+snap.width);
 await page.captureInitiators();
 await page.flushConsoleArguments?.();
 const errors=page.console.slice(state.consoleStart).filter(x=>['error','warning'].includes(x.type)&&!expectedNative(page,x));
 const unexpected=errors.filter(x=>!expectedLibraryWarning(x,page,state,nativeRequest)&&!state.faults.events.some(f=>x.at>=f.at&&x.at<=(f.completedAt||f.at)+1000&&x.url===f.url&&((f.kind==='status'&&new RegExp('^Failed to load resource:.*(?:status of|response code:) '+f.status+'(?: |$)').test(x.text))||(f.kind==='network'&&/^Failed to load resource: net::ERR_FAILED$/.test(x.text)))));
 const unexpectedResponses=page.badResponses.slice(state.responseStart).filter(response=>!state.faults.events.some(f=>f.kind==='status'&&response.url===f.url&&response.status===f.status&&response.at>=f.at&&response.at<=(f.completedAt||f.at)+1000));
 assert(!unexpectedResponses.length,'unexpected HTTP response '+JSON.stringify(unexpectedResponses.slice(0,3)));
 assert(!unexpected.length,'unexpected console warning/error '+JSON.stringify(unexpected.slice(0,3)));
 return snap;
}
async function newSession(browser,key='adult-new',overrides={},lifecycle=null,sessionKind='authenticated-native-resume',captureNativeAuth=false,captureNativeHls=false){
 const native=require('./native-session'),diagnostics=require('./session-diagnostics'),language=people[key].UiLanguage||'en',startedAt=Date.now(),prefix='session-'+crypto.randomUUID();let page,observer;
 try{
  const {nativeCloseObservation,popupObservation,...browserOverrides}=overrides;const options={locale:language,uiLanguage:language,...browserOverrides};
  page=sessionKind==='interactive-login'?await browser.newPage(options):await native.createPage({browser,base,user:people[key].Name,password:people[key].Password,expectedUserId:people[key].Id,options});
  if(captureNativeHls)page.nativeHlsSidecar=browser.server;
  observer=await diagnostics.install(page,{kind:sessionKind,output,prefix,startedAt,captureNativeAuth,captureNativeHls,captureNativeClose:overrides.nativeCloseObservation===true});if(lifecycle)await page.context.addInitScript(require('./lifecycle').instrument);
  if(overrides.j01Observation)await page.context.addInitScript(require('./j01-observer').install);
  if(popupObservation)await page.context.addInitScript(require('./j03-popup-diagnostic').install);
  const signedInAt=Date.now();if(sessionKind==='interactive-login')await signIn(page,base,people[key].Name,people[key].Password,people[key].Id);else await page.navigate(new URL('web/#/home',base).toString(),{replaceInitial:!!lifecycle});await observer.verify(people[key].Id);
  if(language==='ar'){const localized=await page.evaluate(()=>({dir:document.documentElement.dir,text:document.body.innerText,labels:Array.from(document.querySelectorAll('[aria-label]')).map(x=>x.getAttribute('aria-label')).join(' ')}));assert(localized.dir==='rtl'&&/المفضلة|قائمة المستخدم/.test(localized.text+' '+localized.labels),'Arabic fixture did not produce actual RTL and translated native Jellyfin controls');}
  await require('./playwright').observeLayout(page);const creds=await credentials(page);assert(creds?.UserId?.toLowerCase()===people[key].Id.toLowerCase(),'native fixture login returned another account: '+key);const current=await apiGet(base,creds,`/Users/${creds.UserId}`);assert(current.Id.toLowerCase()===people[key].Id.toLowerCase(),'native fixture session is not valid for the requested account: '+key);const allowed=await authorized(creds);const pref=await apiGet(base,creds,`/DisplayPreferences/velvetfin?userId=${creds.UserId}&client=velvetfin`);const faults=new Faults(page.context);await faults.install();if(lifecycle)await lifecycle.initial(page,creds.UserId,signedInAt);
  const setup=await observer.complete();assert(setup.passed,'Unwaived initial session diagnostics: '+JSON.stringify(setup.unexpected));
  return{page,state:{creds,allowed,faults,lifecycle,historyOracle:true,responseStart:page.badResponses.length,requestStart:page.requests.length,consoleStart:page.console.length,beforePrefs:pref.CustomPrefs||{},changed:new Set(),failedRead:false}};
 }catch(error){
  if(observer)await observer.complete(error);const failed=observer?await observer.finish():{setup:{kind:sessionKind,startedAt,completedAt:Date.now(),passed:false,unexpected:[{kind:'setup-failure',message:String(error.stack||error)}],identity:{},bootstrap:{},requests:page?.requests||[],console:page?.console||[],exceptions:page?.exceptions||[],badResponses:page?.badResponses||[],sockets:page?.sockets||[],unhandledRejections:[]},rawDiagnostics:{console:page?.console||[],exceptions:page?.exceptions||[],badResponses:page?.badResponses||[],unhandledRejections:[],availabilityFaults:page?.availabilityFaults||[]}};
  error.sessionEvidence=failed;error.rigPhase='initial-native-session-setup';write(prefix+'-setup-failure.json',{...failed,error:String(error.stack||error)});if(observer)await observer.close().catch(()=>{});if(page)await page.context.close().catch(()=>{});throw error;
 }
}
function lifecycleFaultRule(value){
 if(!Number.isInteger(value)||value<0||value>=100000)throw Error('Normal generated fault value must be an integer0..99999');
 const patterns=['/Velvetfin/Settings','/DisplayPreferences/velvetfin','/(?:UserViews|Users/[^/]+/Views)','/Items\\?','/UserItems/Resume','/Shows/NextUp'];
 return{pattern:patterns[Math.floor(value/7)%patterns.length],kind:['status','network','malformed','empty','delay','reorder','reorder'][value%7],ms:100+(value%29901),status:503,startAt:1+Math.floor(value/42)%3,times:1+Math.floor(value/126)%3};
}
function armLifecycleFault(faults,value,nativeRequest,base){
 const rule=lifecycleFaultRule(value);
 const libraryViews=rule.pattern==='/(?:UserViews|Users/[^/]+/Views)';
 let callsites;
 if(['/Shows/NextUp','/UserItems/Resume'].includes(rule.pattern)&&['status','malformed','empty','delay','reorder'].includes(rule.kind))callsites=['getJSON','readContinueSources'];
 else if(rule.pattern==='/Shows/NextUp'&&rule.kind==='network')callsites=['getJSON','continueWatching'];
 else if(libraryViews)callsites=['getJSON',''];
 if(callsites){
  const server=base.replace(/\/$/,'')+'/';
  const endpoint=new URL(libraryViews?'UserViews':rule.pattern.slice(1),server).href;
  const asset=new URL('web/velvetfin/velvetfin.js',server).href;
  const {requestIdOfRequest}=require('./native-body');
  rule.matchesRequest=request=>{
   if(request.method()!=='GET'||request.url().split('?')[0]!==endpoint)return false;
   let id;
   try{id=requestIdOfRequest(request);}catch{return false;}
   const observed=nativeRequest(id);
   if(observed?.requestId!==id||observed.url!==request.url()||observed.method!=='GET')return false;
   // Jellyfin also reads these endpoints for its own pages. Count burst slots
   // for the Velvetfin consumer whose continuation or library read is under test.
   const frames=ownedCallerFrames(observed,asset);
   return callsites.every(name=>frames.some(frame=>frame.functionName===name));
  };
 }
 return faults.set(rule);
}
async function perform(page,state,step,nativeRequest,currentMainFrame){
 let actionEvidence;
 if(['details','hover','favorite','watched','switch'].includes(step.action)&&await page.raw.locator('.mqx-panel').count()) { await page.press('Escape'); await page.waitFor(()=>!document.querySelector('.mqx-panel')); }
 if(step.action==='home')await home(page);
 else if(step.action==='details')await clickDetails(page,{required:false});
 else if(step.action==='back')await page.raw.goBack({waitUntil:'domcontentloaded'});
 else if(step.action==='forward')await page.raw.goForward({waitUntil:'domcontentloaded'});
 else if(step.action==='reload')await page.reload();
 else if(step.action==='customize'){if(await page.raw.locator('.mqx-hbtn').count()){if(!await page.raw.locator('.mqx-panel').count())await openCustomize(page,state.faults,nativeRequest,currentMainFrame,state.creds?.UserId);const select=page.raw.locator('.mqx-select');if(await select.count()){await select.selectOption(['auto','latest','favorites','random'][step.value%4]).catch(()=>{});state.changed.add('hero');}if(step.value%2===0&&await page.raw.locator('.mqx-done').count())await page.click('.mqx-done');}}
 else if(step.action==='dismiss')await page.press('Escape');
 else if(step.action==='save'){if(await page.raw.locator('.mqx-panel').count()&&await page.raw.locator('.mqx-done').count())await page.click('.mqx-done');}
 else if(step.action==='hide'){const cover=await page.context.newPage();try{await cover.goto('about:blank');await cover.bringToFront();await page.waitFor(()=>document.hidden,{timeout:5000});await sleep(50+(step.value%150));await page.raw.bringToFront();await page.waitFor(()=>!document.hidden,{timeout:5000});actionEvidence={nativeDocumentHidden:true,nativeDocumentVisibleAfter:true};}finally{await cover.close();}}
 else if(step.action==='hover'){
  const card=page.raw.locator('.mqh-card[data-id]').first(),targetCount=await card.count();
  if(targetCount)await card.hover();
  actionEvidence={targetCount,hovered:targetCount>0};
 }
 else if(step.action==='resize')await page.setViewport([360,768,1366,1920,3840][step.value%5],[740,1024,768,1080,2160][step.value%5]);
 else if(step.action==='fault'){if(state.lifecycle){state.lifecycle.remember((await require('./lifecycle').read(page)).current);armLifecycleFault(state.faults,step.value,nativeRequest,base);}else state.faults.set({pattern:'/Velvetfin/Settings|/DisplayPreferences/velvetfin|/Items\\?',kind:['delay','status','malformed','network'][step.value%4],ms:100+(step.value%29901),status:[401,403,404,500,503][step.value%5],nth:1});}
 else if(step.action==='clear'){await state.faults.clear();if(state.lifecycle)actionEvidence=await state.lifecycle.recover(page,state.faults,state.creds.UserId);}
 else if(step.action==='wait')await sleep(50+(step.value%150));
 else if(step.action==='favorite'){
  const button=page.raw.locator('#indexPage:not(.hide) .mqh-hero .mqh-slide.is-active .mqh-hero-fav');
  if(await button.count()&&await button.isVisible())await button.click();
 }
 else if(step.action==='watched'){
  actionEvidence=await clickWatchedPreview(page);
  if(actionEvidence?.status==='activated')state.historyOracle=false;
 }
 else if(step.action==='switch'){
  if(!state.lifecycle)await state.faults.clear();
  await logout(page,state.lifecycle?{nativeOnly:true,base,expectedUserId:state.creds.UserId}:undefined);
  const signedInAt=Date.now(),key=state.creds.UserId===people['adult-new'].Id?'shared-device-b':'adult-new';await signIn(page,base,people[key].Name,people[key].Password,people[key].Id);state.creds=await credentials(page);assert(state.creds?.UserId?.toLowerCase()===people[key].Id.toLowerCase(),'native switch returned another fixture account: '+key);const current=await apiGet(base,state.creds,`/Users/${state.creds.UserId}`);assert(current.Id.toLowerCase()===people[key].Id.toLowerCase(),'native switched session does not belong to its requested account: '+key);state.allowed=await authorized(state.creds);state.requestStart=page.requests.length;state.consoleStart=page.console.length;state.responseStart=page.badResponses.length;state.historyOracle=true;const pref=await apiGet(base,state.creds,`/DisplayPreferences/velvetfin?userId=${state.creds.UserId}&client=velvetfin`);state.beforePrefs=pref.CustomPrefs||{};state.changed.clear();
  if(state.lifecycle)await state.lifecycle.initial(page,state.creds.UserId,signedInAt,'account-switch',
   {base,faults:state.faults,nativeRequest,currentMainFrame});
 }
 await settle(page);
 return actionEvidence;
}
async function clickWatchedPreview(page){
 const buttons=await page.raw.locator('.mqh-pop:not(.is-leaving):visible .mqh-watched:visible').elementHandles();
 if(!buttons.length)return;
 try{
  assert(buttons.length===1,'Watched action found multiple active preview buttons');
  const [button]=buttons;
  const ready=await page.raw.waitForFunction(node=>{
   if(!node.isConnected||node.closest('.is-leaving'))return 'retired';
   return node.closest('.is-entering')?'':'entered';
  },button,{timeout:2000});
  const status=await ready.jsonValue();
  await ready.dispose();
  if(status==='retired')return{status};
  const target=await button.evaluate(node=>{
   if(!node.isConnected||node.disabled||node.closest('.is-entering,.is-leaving'))return null;
   const rect=node.getBoundingClientRect(),x=rect.left+rect.width/2,y=rect.top+rect.height/2;
   if(x<0||y<0||x>=innerWidth||y>=innerHeight||!node.contains(document.elementFromPoint(x,y)))return null;
   return{x,y,itemId:node.dataset.mqUserstateId};
  });
  assert(target?.itemId,'Settled preview Watched button is not a pointer target');
  await page.raw.mouse.click(target.x,target.y);
  return{status:'activated',...target};
 }finally{await Promise.all(buttons.map(button=>button.dispose()));}
}
async function runSequence(browser,seed,steps,save=true,options={}){
 const profileKeys=['adult-new','adult-history','shared-device-a','shared-device-b','one-library','child-pg'],key=profileKeys[Math.floor(random(seed)()*profileKeys.length)],lifecycle=options.lifecycle?new(require('./lifecycle').Observation)():null;const results=[],otherFailures=[],startedAt=new Date().toISOString();let page,state,failure,setupFailure,setupFailureEvidence,bodyObserver,settlement,finalObservation,bodyCaptureError;
 const displacedDocumentRequests=()=>bodyObserver?.displacedDocumentRequests();
 const resources=options.observeResources?require('./sequence-settlement').observeResources(undefined,{
  detailsHistory:steps.at(-2)?.action==='back'&&steps.at(-1)?.action==='forward'&&steps.some(step=>step.action==='reload'),
  detailsImageObservers:seed===187,
  displacedDocumentRequests,prepareCheckpoint:async()=>{
   // Include the required selector helper's lazy listeners in each document's original counts.
   await page.raw.locator(':root').count();
   return bodyObserver?.readRetiredDocumentTerminals();
  },
  nativeTimerScriptHash:(document,url)=>bodyObserver?.nativeTimerScriptHash?.(document,url),
  nativeListenerEvidence:(document,artwork,notifications,historySources)=>bodyObserver?.nativeListenerEvidence?.(document,artwork,notifications,historySources)
 }):null;
 const settleNative=(options={})=>require('./sequence-settlement').settle(page,state.faults,{...options,displacedDocumentRequests});
 const captureNativeAuth=!!lifecycle&&steps.some(step=>step.action==='switch');
 try{({page,state}=await newSession(browser,key,{captureSeededTimeouts:!!resources,nativeCloseObservation:captureNativeAuth},lifecycle,'authenticated-native-resume',captureNativeAuth));}catch(error){setupFailure={phase:'fixture-login-and-oracle-setup',message:String(error.stack||error)};setupFailureEvidence=error.sessionEvidence;}
 if(page)try{
  if(lifecycle)bodyObserver=await require('./native-body').observe(page,{origin:base,pattern:'/Velvetfin/Settings|/DisplayPreferences/velvetfin|/(?:UserViews|Users/[^/]+/Views)|/Items\\?|/UserItems/Resume|/Shows/NextUp',method:'GET',asyncStackDepth:32,trackRetiredDocuments:true,trackSeededTimers:!!resources});
  if(resources)await resources.checkpoint(page,state,'initial');
  for(let i=0;i<steps.length;i++){const actionEvidence=await perform(page,state,steps[i],bodyObserver?.requestRecord,bodyObserver?.currentMainFrame);if(options.diagnosticAfterStep)await options.diagnosticAfterStep({page,state,index:i,step:steps[i],bodyObserver});if(lifecycle)await lifecycle.rows(page,state.creds,route=>apiGet(base,state.creds,route),state.allowed,{skipMembership:steps[i].action==='watched'||steps[i].action==='favorite',
   pendingMyList:(log,snapshot,truth)=>pendingMyListMembership(page,state,bodyObserver?.requestRecord,bodyObserver?.currentMainFrame,base,i,log,snapshot,truth,results)});let snap;try{snap=await invariants(page,state,bodyObserver?.requestRecord);}catch(error){if(!lifecycle)throw error;otherFailures.push({index:i,at:new Date().toISOString(),message:String(error.stack||error)});}const observation=lifecycle?await require('./sequence-settlement').step(page,state,{api,read:require('./lifecycle').read}):undefined;results.push({index:i,at:new Date().toISOString(),step:steps[i],dom:snap,actionEvidence,observation});
   if(resources){
    const lastGenerated=i===steps.length-1,hover=steps[i].action==='hover';
    await resources.checkpoint(page,state,i,{lastGenerated,lastReload:lastGenerated&&steps[i].action==='reload',
     lastHover:lastGenerated&&hover,lastHoverTargeted:lastGenerated&&hover?actionEvidence?.hovered:undefined,
     intermediateHover:!lastGenerated&&hover,lastObservation:observation,
     currentMainFrame:bodyObserver?.currentMainFrame,settleNative});
   }
  }
  if(lifecycle){
   const settled=await settleGeneratedSequence(page,state,resources,settleNative,{nativeRequest:bodyObserver?.requestRecord,
    currentMainFrame:bodyObserver?.currentMainFrame,displacedDocumentRequests,lastObservation:results.at(-1)?.observation,base});
   const recovery=await lifecycle.recover(page,state.faults,state.creds.UserId);
   if(resources)await resources.completeHome(page,state,{settled,recovery,lastObservation:results.at(-1)?.observation,settleNative,
    ownedViewsFailure:(document,observedAt,beforeAt)=>terminalUserViewsFailure(page,state,bodyObserver?.requestRecord,document,observedAt,beforeAt)});
  }else{await state.faults.clear();await home(page);}
  if(!lifecycle)await page.waitFor(()=>document.querySelector('.mqh-card[data-id]'),{timeout:40000});try{await invariants(page,state,bodyObserver?.requestRecord);}catch(error){if(!lifecycle)throw error;otherFailures.push({index:results.length,at:new Date().toISOString(),message:String(error.stack||error)});}if(lifecycle){await lifecycle.rows(page,state.creds,route=>apiGet(base,state.creds,route),state.allowed);const failures=lifecycle.failures();if(failures.length)failure={kind:'lifecycle-assertion',message:'lifecycle observations failed',assertionIds:[...new Set(failures.map(check=>check.id))],checks:failures,index:results.length};if(!failure&&otherFailures.length)failure={kind:'other-invariant',message:'strict generic invariants failed',checks:otherFailures,index:results.length};}
 }catch(error){failure={kind:'action-or-invariant',message:String(error.stack||error),index:results.length};if(lifecycle?.failures().length)failure.assertionIds=[...new Set(lifecycle.failures().map(check=>check.id))];}
 if(page&&state)try{
  settlement=await settleNative();
  if(resources){
   const favoriteRefresh=results.length===steps.length&&results.at(-1)?.step.action==='favorite'&&bodyObserver?.requestRecord;
   await resources.checkpoint(page,state,'pre-final',favoriteRefresh?{favoriteRefresh:{nativeRequest:favoriteRefresh}}:undefined);
  }
  if(lifecycle)finalObservation=await require('./sequence-settlement').step(page,state,{api,read:require('./lifecycle').read});
 }catch(error){settlement=error.settlement||settlement;otherFailures.push({phase:'native-sequence-settlement',index:results.length,at:new Date().toISOString(),message:String(error.stack||error),observation:error.stepObservation});if(!failure)failure={kind:'native-sequence-settlement',message:String(error.stack||error),index:results.length};}
 if(resources&&settlement?.complete)await resources.checkpoint(page,state,'final');
 if(bodyObserver)try{await bodyObserver.collect();}catch(error){bodyCaptureError=String(error.stack||error);}finally{await bodyObserver.close().catch(error=>bodyCaptureError=String(error.stack||error));}
 const record={seed,profile:key,startedAt,finishedAt:new Date().toISOString(),steps,results,failure,otherFailures,setupFailure,passed:!failure&&!setupFailure,faults:state?.faults.events||[],requests:page?.requests||[],preferenceReads:page?.preferenceReads||[],console:page?.console||[],exceptions:page?.exceptions||[],nativeLogoutEvidence:page?.nativeLogoutEvidence||[],lifecycle:lifecycle?{checks:lifecycle.checks,documents:lifecycle.documents,recoveries:lifecycle.recoveries}:undefined};
 record.settlement=settlement;record.finalObservation=finalObservation;if(options.diagnosticAfterStep)record.diagnosticContract='mechanical-after-step-contract';if(bodyObserver){record.nativeFaultRequests=bodyObserver.requestRecords;record.requestIdentityErrors=require('./native-body').attributeFaults(record.faults,record.requests,record.nativeFaultRequests);record.faultResponses=bodyObserver.records;record.bodyCaptureErrors=[...(bodyObserver.captureErrors||[]),...(bodyCaptureError?[bodyCaptureError]:[])];}
 record.oracle=state?.allowed?.oracle||null;
 if(resources)record.resourceObservations=resources.samples;
 if(setupFailureEvidence)record.setupFailureEvidence=setupFailureEvidence;
 if(failure||setupFailure)record.screenshot=await retainFailureScreenshot(page,failure||setupFailure,options.screenshotPath||path.join(output,`seed-${seed}-failure.png`));
 if(page?.sessionDiagnostics){
  const diagnostics=await page.sessionDiagnostics.finish();
  const {requests,console,exceptions}=diagnostics.rawDiagnostics;
  Object.assign(record,diagnostics,{requests,console,exceptions});
 }
 if(record.passed&&options.sharedFixture){
  for(const key of ['requests','preferenceReads','console','exceptions','nativeLogoutEvidence'])record[key]=record[key].slice();
  try{
   record.sharedBrowseWitness=await sharedBrowseWitness(page,state,options.sharedFixture,{base,apiGet,home,paginateBrowse:require('./journeys-extra').paginateBrowse});
  }catch(error){
   record.passed=false;
   record.sharedBrowseWitness={...error.sharedBrowseWitness,status:'failed',error:String(error.message||error)};
   record.screenshot=await retainFailureScreenshot(page,record.sharedBrowseWitness,options.screenshotPath||path.join(output,`seed-${seed}-failure.png`));
  }
 }
 if(save)write(`seed-${seed}.json`,record);if(page?.sessionDiagnostics)await page.sessionDiagnostics.close();if(page)await page.context.close();return record;
}
async function security(){
 const endpoint=new URL(base);assert(['127.0.0.1','localhost','[::1]'].includes(endpoint.hostname)&&['http:','https:'].includes(endpoint.protocol),'security setup requires the owned loopback rig');
 const admin=await auth('admin'),restricted=await auth('one-library');const observations=[];
 // proves: VF-0310 -- actual unauthenticated settings HTTP response.
 const anon=await api(null,'GET','/Velvetfin/Settings');assert(anon.status===401,'settings without token: '+anon.status);observations.push({name:'unauthenticated-settings',status:anon.status,behaviours:['VF-0310']});
 const fresh=await auth('japanese');const freshPrefs=await api(fresh,'GET',`/DisplayPreferences/velvetfin?userId=${fresh.User.Id}&client=velvetfin`);write('fresh-display-preferences.json',freshPrefs);assert(freshPrefs.status===200&&freshPrefs.body&&typeof freshPrefs.body.CustomPrefs==='object'&&!Array.isArray(freshPrefs.body.CustomPrefs),'fresh real Jellyfin preferences schema differs');observations.push({name:'fresh-display-preferences',...freshPrefs});
 // proves: VF-0311
 observations.push({name:'restricted-settings',behaviours:['VF-0311'],proof:await restrictedSettings(admin,restricted)});
 // proves: VF-0368 -- untrusted query value leaves actual asset bytes unchanged.
 const names=['home.css','boot.js','velvetfin.js','theme.css'];for(const name of names){const url=new URL('web/velvetfin/'+name,base);const response=await fetch(url);const body=Buffer.from(await response.arrayBuffer());assert(response.status===200,'asset '+name+': '+response.status);assert(response.headers.get('x-content-type-options')==='nosniff','asset lacks nosniff '+name);assert(/Accept-Encoding/i.test(response.headers.get('vary')||''),'asset lacks encoding Vary '+name);assert(name.endsWith('.css')?/^text\/css/.test(response.headers.get('content-type')||''):/javascript/.test(response.headers.get('content-type')||''),'asset content type mismatch '+name);const poison=await fetch(new URL(url+'?v=untrusted'));assert(Buffer.from(await poison.arrayBuffer()).equals(body),'cache poisoning changed '+name);const etag=response.headers.get('etag');assert(etag,'missing ETag '+name);const cached=await fetch(url,{headers:{'If-None-Match':etag}});assert(cached.status===304,'304 mismatch '+name);const encodings=[];for(const encoding of ['identity','gzip','br','gzip;q=0','deflate','invalid']){const encoded=await fetch(url,{headers:{'Accept-Encoding':encoding}});const encodedBody=Buffer.from(await encoded.arrayBuffer());assert(encodedBody.equals(body),'encoding altered payload '+encoding+' '+name);const encodedEtag=encoded.headers.get('etag');const conditional=await fetch(url,{headers:{'Accept-Encoding':encoding,'If-None-Match':encodedEtag}});assert(conditional.status===304,'encoding 304 mismatch '+encoding);encodings.push({requested:encoding,actual:encoded.headers.get('content-encoding'),etag:encodedEtag,status:conditional.status});}const parallelAssets=await Promise.all(Array.from({length:50},async()=>{const r=await fetch(url);return{status:r.status,hash:crypto.createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex')};}));const hash=crypto.createHash('sha256').update(body).digest('hex');assert(parallelAssets.every(x=>x.status===200&&x.hash===hash),'50-client asset mismatch '+name);observations.push({name,bytes:body.length,status:response.status,headers:Object.fromEntries(response.headers),etagStatus:cached.status,sha256:hash,encodings,concurrentClients:parallelAssets.length,behaviours:['VF-0368']});}
 // proves: VF-0313 -- actual encoded traversal requests never return success.
 for(const attack of ['..%2fconfig.xml','%252e%252e%252fconfig.xml','..%5cconfig.xml','x'.repeat(5000)]){const r=await fetch(base+'/web/velvetfin/'+attack);assert(!r.ok,'path traversal unexpectedly served '+attack.slice(0,60));observations.push({attack:attack.slice(0,100),status:r.status,behaviours:['VF-0313']});}
 const loadUsers=[];for(let i=0;i<50;i++){const created=await api({AccessToken:admin.AccessToken},'POST','/Users/New',{Name:'Rig Load '+i,Password:'rig-load-local-'+i});assert([200,201].includes(created.status),'load-user setup '+i);const signed=await api(null,'POST','/Users/AuthenticateByName',{Username:'Rig Load '+i,Pw:'rig-load-local-'+i});assert(signed.status===200,'load-user auth '+i);loadUsers.push({id:signed.body.User.Id,AccessToken:signed.body.AccessToken});}assert(new Set(loadUsers.map(x=>x.id)).size===50,'load identities are not distinct');const parallel=await Promise.all(loadUsers.map(user=>api(user,'GET','/Velvetfin/Settings')));assert(parallel.every(r=>r.status===200),'50-distinct-user settings concurrency failed');observations.push({name:'50-distinct-users-concurrent-settings',userIds:loadUsers.map(x=>x.id),statuses:parallel.map(r=>r.status)});return{observations,behaviorIds:[...new Set(observations.flatMap(row=>row.behaviours||[]))]};
}
async function restrictedSettings(admin,restricted){
 const norm=value=>String(value??'').replaceAll('-','').toLowerCase();
 const config='/Plugins/7ec9b8b8-51c5-4462-bad0-63ba142c905e/Configuration';
 const proof={actors:{admin:norm(admin.User.Id),restricted:norm(restricted.User.Id)},requests:[]};
 const read=async(user,method,route,body)=>{
  const result=await api(user,method,route,body);
  proof.requests.push({actor:norm(user.User.Id),method,route,status:result.status});
  assert(method==='GET'?result.status===200:[200,204].includes(result.status),`restricted settings ${method} ${route}: ${result.status}`);
  return result.body;
 };
 proof.original=await read(admin,'GET',config);
 assert(typeof proof.original?.DefaultHiddenLibraries==='string','native plugin configuration is incomplete');
 const folders=await read(admin,'GET','/Library/VirtualFolders');
 proof.folders=folders.filter(row=>row.Name==='Movies'||row.Name==='TV Shows').map(({Name,ItemId})=>({Name,ItemId:norm(ItemId)}));
 const visible=proof.folders.find(row=>row.Name==='Movies')?.ItemId,hidden=proof.folders.find(row=>row.Name==='TV Shows')?.ItemId;
 assert(proof.folders.length===2&&[visible,hidden].every(id=>/^[a-f0-9]{32}$/.test(id))&&visible!==hidden,'two distinct native control folders are required');
 const views=await read(restricted,'GET',`/Users/${proof.actors.restricted}/Views`);
 proof.views=views.Items.map(row=>norm(row.Id));
 assert(proof.views.includes(visible)&&!proof.views.includes(hidden),'the restricted actor must see Movies and have no access to TV Shows');
 const expected={...proof.original,DefaultHiddenLibraries:[visible,hidden].join(',')};
 try{
  await read(admin,'POST',config,expected);
  proof.configured=await read(admin,'GET',config);
  assert(isDeepStrictEqual(proof.configured,expected),'native configured defaults did not read back exactly');
  const settings=await read(restricted,'GET','/Velvetfin/Settings');
  assert(Array.isArray(settings.defaultHidden)&&settings.defaultHidden.length===1&&norm(settings.defaultHidden[0])===visible,
   'restricted Settings did not return exactly the accessible configured default');
  proof.defaultHidden=settings.defaultHidden.map(norm);
 }finally{
  await read(admin,'POST',config,proof.original);
  proof.restored=await read(admin,'GET',config);
  assert(isDeepStrictEqual(proof.restored,proof.original),'native restricted-settings fixture failed to restore the complete original configuration');
 }
 return proof;
}
async function main(){
 assert(base,'--base is required');
 if(Number(arg('soak-hours','0'))>0){const result=await require('./soak').runSoak({base,user:arg('user'),password:arg('password'),hours:Number(arg('soak-hours')),output,pidFile:arg('pid-file'),identityFile:arg('identity-file')});process.exitCode=result.passed?0:1;return;}
 const lane=arg('lane','all');
 if(['all','security'].includes(lane))await check('security',security);
 if(lane==='endpoint-faults')await check('endpoint-faults',async record=>{const result=await require('./endpoint-corpus').run({base,user:arg('user'),password:arg('password'),output,pidFile:arg('pid-file')});record.observations=result;assert(result.passed,'real endpoint fault corpus failed');return result;});
 const browser=await launch({engine,layout,base,pidFile:arg('pid-file')});
 try{
  if(lane==='performance')await check('performance',async record=>{const identity=JSON.parse(fs.readFileSync(arg('identity-file'),'utf8'));const result=await require('./performance').run(browser,{base,user:arg('user'),password:arg('password'),output,tier:identity.tier?.tier||'small',nativeWebProfile:identity.nativeWebProfile});record.observations=result;assert(result.passed,'measured performance budgets failed');return result;});
  if(lane==='leaks')await check('leaks',async record=>{const result=await require('./leaks').run(browser,{base,user:arg('user'),password:arg('password'),people,output});record.observations=result;assert(result.passed,'measured retained-resource budgets failed');return result;});
  if(lane==='scripted')await check('scripted-recovery',async record=>{const result=await require('./scripted-recovery').run({browser,base,people,output,api,authFixture});record.observations=result;assert(result.passed,'real scripted recovery scenarios failed');return result;});
  if(['all','corpus'].includes(lane))await check('stored-data',async()=>{const result=await require('./corpus').storedData(browser,{base,user:arg('user'),password:arg('password'),output});assert(result.passed,'stored-data corpus failed: '+result.results.filter(row=>!row.passed).map(row=>'case '+row.index+': '+String(row.error||'unknown failure').split('\n')[0]).join('; '));return result;});
  if(['all','protocol'].includes(lane))await check('protocol-data',async record=>{const result=await require('./protocol-corpus').run(browser,{base,user:arg('user'),password:arg('password'),output});record.observations=result;assert(result.passed,'protocol response corpus failed');return result;});
  if(['all','fidelity'].includes(lane))await check('fidelity',async record=>{const {page}=await newSession(browser);try{const module=require('./fidelity'),result=await module.capture(page,base,output),fixture=JSON.parse(fs.readFileSync(process.env.VELVETFIN_RIG_FIXTURE_ASSUMPTIONS||path.join(ROOT,'plugin/tests/rig/fixture-assumptions.json'),'utf8'));result.comparison=module.compare(result,fixture);record.observations=result;assert(result.comparison.passed,'actual native DOM differs from the unit fixture: '+JSON.stringify(result.comparison.differences));return result;}finally{await page.context.close();}});
  if(['all','journeys'].includes(lane)){
   const selected=arg('journeys','J-01,J-02,J-10,J-11,J-13')==='all'?Array.from({length:28},(_,i)=>'J-'+String(i+1).padStart(2,'0')):arg('journeys').split(',').filter(Boolean);
   const layoutRegistry=JSON.parse(fs.readFileSync(process.env.VELVETFIN_RIG_RUNTIME_REGISTRY||path.join(ROOT,'tools/rig/runtime-registry.json'),'utf8'));const offeredLayouts=(layoutRegistry.layouts||['desktop','mobile','tv','desktop-legacy','mobile-legacy']).map(row=>typeof row==='string'?row:row.id);const profiles=argv.includes('--matrix')?['chromium','firefox','webkit'].flatMap(engine=>offeredLayouts.map(layout=>({engine,layout}))):[{engine,layout}];
   for(const profile of profiles){const runner=await launch({...profile,base,pidFile:arg('pid-file')});try{for(let repetition=1;repetition<=Number(arg('repetitions','1'));repetition++){
    const directory=path.join(output,`${profile.engine}-${profile.layout}-${repetition}`);fs.mkdirSync(directory,{recursive:true});
    // Every journey owns its initial document and complete diagnostic history.
    // J01 alone types real credentials; other cases resume a real native session.
    for(const id of selected)await check(`${profile.engine}/${profile.layout}/${repetition}/${id}`,async record=>{
     let current,scopedRunner,result={journey:id,status:'fail',assertions:[],environment:{...profile,repetition}};
     try{
      let publicRouteEvidence;
      if(id==='J-28'){
       const publicPage=(await newSession(runner,'adult-new',{},null,'authenticated-native-resume',true)).page,routes=[];
       try{
        for(const route of ['#/search','#/mypreferencesmenu']){await publicPage.navigate(new URL('web/'+route,base).href);await sleep(500);const state=await publicPage.evaluate(()=>({url:location.href,roots:document.querySelectorAll('.mqh-root').length,detail:document.querySelectorAll('.mq-detail-layout').length}));assert(!state.roots&&!state.detail,'Velvetfin scope leaked into normal-user '+route);routes.push({route,...state});}
       }finally{const diagnostics=await publicPage.sessionDiagnostics.finish(),unexpected=require('./session-diagnostics').unexpected(diagnostics.rawDiagnostics);publicRouteEvidence={routes,...diagnostics,unexpected};result.publicRouteEvidence=publicRouteEvidence;await publicPage.sessionDiagnostics.close().catch(()=>{});await publicPage.context.close();}
       assert(publicRouteEvidence.setup?.passed&&!publicRouteEvidence.unexpected.length,'J-28 normal-user route diagnostics were not clean');
      }
      const captureHls=['J-18','J-23','J-27'].includes(id);if(captureHls&&profile.engine==='chromium')scopedRunner=await launch({...profile,base,pidFile:arg('pid-file'),realVisibility:true});
      current=(await newSession(scopedRunner||runner,id==='J-28'?'admin':id==='J-08'?'adult-history':'adult-new',id==='J-06'?{hasTouch:true,reducedMotion:'no-preference'}:id==='J-01'?{j01Observation:true}:id==='J-03'?{popupObservation:true}:id==='J-23'?{nativeCloseObservation:true}:{},null,id==='J-01'?'interactive-login':'authenticated-native-resume',true,captureHls)).page;
      if(captureHls)try{const identityPath=arg('identity-file'),bytes=fs.readFileSync(identityPath),identity=JSON.parse(bytes.toString('utf8'));current.nativeHlsProductionIdentity={sourceSha256:identity.workspaceIdentityAtLaunch?.sourceSha256||identity.identity?.sourceSha256,dllSha256:identity.pluginDllSha256,zipSha256:identity.pluginZipSha256,releaseEligible:identity.releaseEligible,runtimeVersion:identity.runtimeVersion,identityFile:path.resolve(identityPath),identityFileSha256:crypto.createHash('sha256').update(bytes).digest('hex'),identityFileBase64:bytes.toString('base64')};}catch(error){current.nativeHlsProductionIdentityError=String(error.stack||error);}
      // J01 must retain its actual first sign-in mount, not navigate Home again.
      if(id!=='J-01'){await current.waitFor((tv,emptySafe)=>tv?document.querySelector(emptySafe?'#indexPage:not(.hide)':'#indexPage:not(.hide) .card[data-id]'):document.querySelector('.mqh-root'),{timeout:45000},current.rigEnvironment?.layout==='tv',id==='J-11');await current.raw.evaluate(()=>scrollTo(0,0));}result=await runOne(id,current,base,await credentials(current),directory);if(publicRouteEvidence)result.publicRouteEvidence=publicRouteEvidence;result.environment={...current.rigEnvironment,...profile,repetition};
      if(id==='J-11'&&result.status==='pass'){
       const restrictedPage=(await newSession(runner,'one-library',{},null,'authenticated-native-resume',true)).page;let restrictedProof;
       result.restrictedProgress={trace:[]};try{restrictedProof=await require('./hidden-library-journey').restricted({page:restrictedPage,base,expectedId:people['one-library'].Id,progress:result.restrictedProgress});}
       finally{const diagnostics=await restrictedPage.sessionDiagnostics.finish(),authQualification=restrictedPage.sessionDiagnostics.qualifyRaw(diagnostics.rawDiagnostics,diagnostics.setup?.bootstrap),unexpected=require('./session-diagnostics').unexpected(diagnostics.rawDiagnostics,{authQualification});result.restrictedEvidence={proof:restrictedProof,...diagnostics,authQualification,unexpected};await restrictedPage.sessionDiagnostics.close().catch(()=>{});await restrictedPage.context.close();}
       assert(result.restrictedEvidence.setup?.passed&&!result.restrictedEvidence.unexpected.length&&restrictedProof,'J11 restricted native actor or diagnostics failed');
      }
     }catch(error){Object.assign(result,error.sessionEvidence||{});result.error=String(error.stack||error);record.observations=result;throw error;}
     finally{
      if(current){Object.assign(result,await current.sessionDiagnostics.finish());if(['J-18','J-23','J-27'].includes(id)){result.nativeHlsEvidence.productionIdentity=current.nativeHlsProductionIdentity;if(current.nativeHlsProductionIdentityError)result.nativeHlsEvidence.productionIdentityError=current.nativeHlsProductionIdentityError;result.nativeHlsQualificationDiagnostic=require('./native-hls-assemble').assemble(result,process.env.VELVETFIN_RUNTIME_VERSION);}record.observations=result;await current.sessionDiagnostics.close().catch(()=>{});await current.context.close();}
      if(scopedRunner)await scopedRunner.close();
     }
     if(id==='J-12'&&result.status==='pass'){const proof=result.accountPhaseProof;assert(proof&&Number.isInteger(proof.requestStartIndex),'J12 phase proof missing');proof.requests=result.rawDiagnostics.requests.slice(proof.requestStartIndex);proof.requestEndIndex=result.rawDiagnostics.requests.length;proof.actions=result.rawDiagnostics.authenticationActions;proof.endAt=Date.now();const issues=require('./j12-account-phases').errors(proof);assert(!issues.length,'J12 final account phases invalid: '+JSON.stringify(issues));}
     if(id==='J-19'&&result.status==='pass'){const proof=result.accountPhaseProof;assert(proof&&Number.isInteger(proof.requestStartIndex),'J19 phase proof missing');proof.requests=result.rawDiagnostics.requests.slice(proof.requestStartIndex);proof.requestEndIndex=result.rawDiagnostics.requests.length;proof.actions=result.rawDiagnostics.authenticationActions;proof.endAt=Date.now();const issues=require('./j19-account-phases').errors(proof);assert(!issues.length,'J19 final account phases invalid: '+JSON.stringify(issues));}
     const authQualification=current.sessionDiagnostics.qualifyRaw(result.rawDiagnostics,result.setup?.bootstrap);result.authQualification=authQualification;const failures=require('./session-diagnostics').unexpected(result.rawDiagnostics,{nativeHlsObservation:result,runtimeVersion:process.env.VELVETFIN_RUNTIME_VERSION,authQualification});result.rawDiagnosticsUnexpected=failures;record.observations=result;if(result.status!=='pass')record.primaryJourneyError=result.error||'Journey did not pass';if(!result.setup?.passed||failures.length){record.diagnosticError='Unwaived full initial/journey diagnostics: '+JSON.stringify(failures);throw Error((record.primaryJourneyError?'Journey failure: '+record.primaryJourneyError+'; ':'')+record.diagnosticError);}assert(result.status==='pass',result.error);return result;
    });
   }}finally{await runner.close();}}
  }
  if(['all','faults'].includes(lane)){
   const identityFile=arg('identity-file'),sharedFixture=identityFile?JSON.parse(fs.readFileSync(identityFile,'utf8')).faultSharedMembership:null;
   let witnessedSharedMovie=false;
   const baseline=await require('./fuzz-state').capture(['adult-new','adult-history','shared-device-a','shared-device-b','one-library','child-pg'],{auth:authFixture,api});write('fault-baseline.json',baseline);
   async function isolated(seed,steps,save=true,screenshotPath){
    const restored=await require('./fuzz-state').restore(baseline,{api,auth:authFixture});
    const runner=await launch({engine:'chromium',layout,base,pidFile:arg('pid-file'),realVisibility:true});
    try{
     const fixture=save?sharedFixture:null;
     const result=await runSequence(runner,seed,steps,save,{lifecycle:true,
      observeResources:!!fixture||process.env.VELVETFIN_OBSERVE_FAULT_RESOURCES==='1',sharedFixture:fixture,screenshotPath});
     result.serverBaseline=restored;
     if(save)write(`seed-${seed}.json`,result);
     return result;
    }finally{await runner.close();}
   }
   const count=Number(arg('seeds','200')),first=Number(arg('seed-start','1'));for(let seed=first;seed<first+count;seed++)await check('fault-seed-'+seed,async()=>{
    const steps=sequence(seed),result=await isolated(seed,steps);
    if(result.setupFailure){const error=Error('fixture setup failed: '+result.setupFailure.message);error.rigPhase=result.setupFailure.phase;throw error;}
    if(result.sharedBrowseWitness?.status==='failed')throw Error(`seed ${seed} shared Browse witness: ${result.sharedBrowseWitness.error}`);
    if(result.failure){
     if(sharedFixture)assert(false,`seed ${seed}: ${result.failure.message}`);
     const minimized=[],targets=sequenceFailures.targets(result);let replayNumber=0;
     for(const target of targets){
      const traces=[];
      async function replay(candidate,label){
       const serial=++replayNumber,name='seed-'+seed+'-shrink-'+serial+'.json',observed=await isolated(seed,candidate,false,path.join(output,'seed-'+seed+'-'+label+'-'+serial+'.png'));
       write(name,observed);const reference={label,path:name,sha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(output,name))).digest('hex'),steps:candidate.length,setupFailure:observed.setupFailure||null};traces.push(reference);return {observed,reference};
      }
      const proof=await shortestSubsequence(steps,async candidate=>{const {observed,reference}=await replay(candidate,'shrink');const uncertain=observed.setupFailure||['native-sequence-settlement'].includes(observed.failure?.kind)||observed.bodyCaptureErrors?.length||observed.requestIdentityErrors?.length||!observed.settlement?.complete;return{outcome:uncertain?'uncertain':sequenceFailures.matches(observed,target)?'reproduced':'not-reproduced',reference};});
      const shrunk=proof.steps||[],confirmed=proof.complete&&sequenceFailures.matches((await replay(shrunk,'confirm')).observed,target);
      minimized.push({target,shrunk,confirmed,traces,shortestProof:proof});
     }
     write('seed-'+seed+'-shrunk.json',{seed,originalSteps:steps,failure:result.failure,minimized});
     assert(false,`seed ${seed}: ${result.failure.message}`);
    }
    const observations={seed,steps:steps.length,faults:result.faults.length};
    if(sharedFixture){
     observations.sharedBrowseWitness=result.sharedBrowseWitness.status;
     witnessedSharedMovie ||= observations.sharedBrowseWitness==='passed';
    }
    return observations;
   });
   if(sharedFixture&&!witnessedSharedMovie)await check('fault-shared-browse',()=>{throw Error('No generated seed reached an applicable shared movie Browse witness');});
  }
 }finally{await browser.close();}
 const passed=records.length>0&&records.every(r=>r.status==='pass');write('program-receipt.json',{schema_version:2,createdAt:new Date().toISOString(),engine,layout,passed,records,failures:records.filter(r=>r.status==='fail'),faultSeeds:records.filter(r=>r.name.startsWith('fault-seed-')).length});process.exitCode=passed?0:1;
}
if(require.main===module)main().catch(error=>{write('program-fatal.json',{passed:false,error:String(error.stack||error),records});console.error(error);process.exitCode=1;});
module.exports={invariants,runSequence,security,authFixture,api,lifecycleFaultRule,armLifecycleFault,sharedBrowseWitness,seededCustomizeTimeout,settleGeneratedSequence,terminalUserViewsFailure,pendingMyListMembership};
