/* Passive lifecycle observations of real DOM and current-account API state. */
'use strict';
const {sleep}=require('./playwright');
function instrument(){
 const log={documentStartedAt:performance.timeOrigin,events:[],snapshots:[]};window.__vfLifecycle=log;
 const knownRoots=new WeakSet();let nextRoot=0;const ids=new WeakMap();
 const homeIds=new WeakMap();let nextHome=0;
 function homeId(value){if(!homeIds.has(value))homeIds.set(value,++nextHome);return homeIds.get(value);}
 function mylistWriter(root){
  const state=root._mqHome,cache=state?.cache;if(!cache)return {};
  const client=window.ApiClient,actor=cache.actor,pending=cache.pending?.mylist||cache.livePending?.mylist;
  const waiting=!!pending&&typeof pending.then==='function';
  return {mylistWriter:{stateId:homeId(state),cacheId:homeId(cache),pendingId:waiting?homeId(pending):null,pending:waiting,
   dirty:state.dirty?.has('mylist')===true,queued:cache.liveQueued?.mylist===true,
   owned:!!actor&&!cache.disposed&&cache.root===root&&actor.uid===root._mqUser&&actor.client===client&&
    actor.uid===client?.getCurrentUserId?.()&&actor.server===(client?.serverId?.()??null)}};
 }
 function user(){try{return JSON.parse(localStorage.getItem('jellyfin_credentials')||'{}').Servers?.find(server=>server.AccessToken)?.UserId||null;}catch{return null;}}
 function snapshot(){const roots=Array.from(document.querySelectorAll('.mqh-root'));return{at:Date.now(),url:location.href,userId:user(),roots:roots.map(root=>({id:ids.get(root),owner:root._mqUser||null,visible:!!root.closest('#indexPage:not(.hide)'),rows:Object.fromEntries(Array.from(root.querySelectorAll('.mqh-row[data-row]')).map(row=>[row.dataset.row,Array.from(row.querySelectorAll('.mqh-card[data-id]')).map(card=>card.dataset.id)])),pendingRows:Array.from(root.querySelectorAll('.mqh-skel[data-row]'),row=>row.dataset.row),...(root._mqHome?{renderPending:!!root._mqHome.pending||!root._mqHome.cache}:{}),...mylistWriter(root),hero:root.querySelectorAll('.mqh-hero').length,errorRows:root.querySelectorAll('.mqh-load-error,.mqh-row-error,.mqh-error,.mqh-retry').length}))};}
 function record(records){let changed=false;for(const record of records){for(const node of record.addedNodes){if(node.nodeType!==1)continue;const roots=[...(node.matches('.mqh-root')?[node]:[]),...node.querySelectorAll('.mqh-root')];for(const root of roots)if(root.isConnected&&!knownRoots.has(root)){knownRoots.add(root);ids.set(root,++nextRoot);log.events.push({kind:'root-connected',rootId:nextRoot,at:Date.now(),url:location.href,userId:user()});changed=true;}}
  if(record.target.nodeType===1&&(record.target.closest('.mqh-root')||Array.from(record.removedNodes).some(node=>node.nodeType===1&&(node.matches('.mqh-root')||node.querySelector('.mqh-root')))))changed=true;
 }if(changed){const state=snapshot(),last=log.snapshots.at(-1);if(!last||JSON.stringify({...last,at:0})!==JSON.stringify({...state,at:0}))log.snapshots.push(state);}}
 const observer=new MutationObserver(record);observer.observe(document,{childList:true,subtree:true});
 window.__vfLifecycleSnapshot=snapshot;
}
const finiteTime=value=>typeof value==='number'&&Number.isFinite(value);
const legacyDocumentSchema='native-document-observation/v1',sharedWallSchema='native-document-observation/v2',documentSchema='native-document-observation/v3';
function clockFailure(proof,at){
 const {dom,before,after}=proof;
 if(!['startedAt','finishedAt','timeOrigin','performanceStartedAt','performanceFinishedAt'].every(key=>finiteTime(dom[key]))||!finiteTime(at))return 'missing-clock';
 if(dom.timeOrigin<0||dom.performanceStartedAt<0||dom.performanceStartedAt>dom.performanceFinishedAt)return 'performance-order';
 if(before.finishedAt>dom.startedAt)return 'evaluation-before-frame';
 if(dom.startedAt>dom.finishedAt)return 'evaluation-order';
 if(proof.schema!==documentSchema){
  if(dom.startedAt>at)return 'snapshot-before-evaluation';
  if(at>dom.finishedAt)return 'snapshot-after-evaluation';
 }
 if(dom.finishedAt>after.startedAt)return 'frame-before-evaluation-finished';
 if(proof.schema===legacyDocumentSchema){
  if(Math.floor(dom.timeOrigin+dom.performanceStartedAt)>at)return 'snapshot-before-performance';
  if(Math.ceil(dom.timeOrigin+dom.performanceFinishedAt)<at)return 'snapshot-after-performance';
 }else{
  if(!finiteTime(dom.browserStartedAt)||!finiteTime(dom.browserFinishedAt))return 'missing-browser-clock';
  if(proof.schema===sharedWallSchema&&dom.browserStartedAt<dom.startedAt)return 'browser-start-before-evaluation';
  if(at<dom.browserStartedAt)return 'snapshot-before-browser-start';
  if(dom.browserFinishedAt<at)return 'snapshot-after-browser-finish';
  if(proof.schema===sharedWallSchema&&dom.finishedAt<dom.browserFinishedAt)return 'browser-finish-after-evaluation';
 }
 return null;
}
function clockOffsets({dom,before,after},at){
 const offset=(time,reference)=>finiteTime(time)&&finiteTime(reference)&&finiteTime(time-reference)?time-reference:null;
 return {beforeFinished:offset(before.finishedAt,at),evaluationStarted:offset(dom.startedAt,at),
  browserStarted:offset(dom.browserStartedAt,at),browserFinished:offset(dom.browserFinishedAt,at),
  evaluationFinished:offset(dom.finishedAt,at),afterStarted:offset(after.startedAt,at),
  performanceSpan:offset(dom.performanceFinishedAt,dom.performanceStartedAt)};
}
function frameIdentity(command){
 const frame=command?.response?.frameTree?.frame,fragment=frame?.urlFragment||'';
 if(command?.method!=='Page.getFrameTree'||JSON.stringify(command.params)!=='{}'||command.error||
  !finiteTime(command.startedAt)||!finiteTime(command.finishedAt)||command.startedAt>command.finishedAt||
  !frame?.id||!frame.loaderId||frame.parentId||typeof frame.url!=='string'||frame.url.includes('#')||
  typeof fragment!=='string'||fragment&&!fragment.startsWith('#'))return null;
 return [frame.id,frame.loaderId,frame.url+fragment];
}
// A successful result is the original tuple. Capture diagnostics only on the original read.
function checkDocument(log,retainClockFailure){
 const proof=log?.nativeDocument,dom=proof?.dom,first=proof?.before,last=proof?.after;
 if(![legacyDocumentSchema,sharedWallSchema,documentSchema].includes(proof?.schema)||proof.supported!==true||!Array.isArray(proof.errors)||!dom||!log.current)return 'missing-proof';
 if(first?.error)return 'before-command';
 if(last?.error)return 'after-command';
 if(proof.errors.length)return 'capture-error';
 const before=frameIdentity(first),after=frameIdentity(last);
 if(!before||!after)return 'frame-shape';
 if(JSON.stringify(before)!==JSON.stringify(after))return 'frame-bracket-mismatch';
 if(dom.topLevel!==true||dom.documentStartedAt!==dom.timeOrigin||log.documentStartedAt!==dom.timeOrigin||
  dom.url!==before[2]||log.current.url!==dom.url||JSON.stringify(dom.snapshot)!==JSON.stringify(log.current))return 'dom-alias';
 const at=log.current.at,failedClock=clockFailure(proof,at);
 if(failedClock){
  if(retainClockFailure)proof.clockFailure={check:failedClock,offsetsMs:clockOffsets(proof,at)};
  return 'clock-bracket';
 }
 return [...before,dom.timeOrigin];
}
function documentIdentity(log){
 const result=checkDocument(log);
 return Array.isArray(result)?result:null;
}
async function read(page){
 const scope=await require('./metrics').nativeSession(page),proof={schema:documentSchema,supported:scope.supported===true,errors:[...(scope.unavailable||[])]};
 async function frame(){const row={method:'Page.getFrameTree',params:{},startedAt:Date.now()};try{row.response=await scope.session.send(row.method,row.params);}catch(error){row.error=String(error.message||error);proof.errors.push(row.error);}finally{row.finishedAt=Date.now();}return row;}
 if(proof.supported)proof.before=await frame();
 const startedAt=Date.now(),log=await page.evaluate(()=>{
  const performanceStartedAt=performance.now(),timeOrigin=performance.timeOrigin,documentStartedAt=window.__vfLifecycle?.documentStartedAt;
  // Bound the snapshot in its own wall clock. The browser's monotonic epoch can differ.
  const browserStartedAt=Date.now(),current=window.__vfLifecycleSnapshot?.(),browserFinishedAt=Date.now();
  return{documentStartedAt,events:window.__vfLifecycle?.events||[],snapshots:window.__vfLifecycle?.snapshots||[],current,
   documentSample:{timeOrigin,documentStartedAt,browserStartedAt,browserFinishedAt,performanceStartedAt,performanceFinishedAt:performance.now(),url:location.href,topLevel:window===window.top}};
 });
 proof.dom={startedAt,finishedAt:Date.now(),...log.documentSample,snapshot:log.current};delete log.documentSample;
 if(proof.supported)proof.after=await frame();log.nativeDocument=proof;
 if(proof.supported){
  const result=checkDocument(log,true);
  if(typeof result==='string'){
   proof.failureReason=result;
   if(!proof.errors.length)proof.errors.push('Native frame replies and DOM document observation are missing, changed or torn');
  }
 }
 return log;
}
function switchPreferenceReorder(page,userId,since,{base,faults}){
 const endpoint=new URL('DisplayPreferences/velvetfin',base.replace(/\/$/,'')+'/');
 const matches=faults.events.filter(event=>{
  if(event.kind!=='reorder'||event.method!=='GET'||event.at<since||event.error||event.completedAt!==undefined||
     event.requestedUserId?.toLowerCase()!==userId||event.responseStatus!==200||
     !Number.isFinite(event.responseReceivedAt)||event.responseReceivedAt<event.at||
     !Number.isInteger(event.plannedDelayMs)||event.plannedDelayMs<100||event.plannedDelayMs>30000||
     !event.requestGuid||!event.nativeRequestId)return false;
  const url=new URL(event.url);
  return url.origin===endpoint.origin&&url.pathname===endpoint.pathname&&url.searchParams.size===2&&
    url.searchParams.get('userId')?.toLowerCase()===userId&&url.searchParams.get('client')==='velvetfin';
 });
 if(matches.length!==1)return null;
 const event=matches[0];
 const reads=page.requests.filter(row=>row.method==='GET'&&row.url===event.url&&row.at>=since);
 if(reads.length!==1)return null;
 const request=reads[0],read=request.preferenceRead;
 return request.requestGuid===event.requestGuid&&request.nativeRequestId===event.nativeRequestId&&read?.pending
  ?{event,request,read}:null;
}
function switchPreferenceDelay(page,userId,since,document,{base,faults,nativeRequest,currentMainFrame}){
 const frame=currentMainFrame?.();
 if(!nativeRequest||frame?.id!==document[0]||frame.loaderId!==document[1])return null;
 const endpoint=new URL('DisplayPreferences/velvetfin',base.replace(/\/$/,'')+'/');
 const matches=faults.events.filter(event=>{
  const url=URL.parse(event.url);
  return event.kind==='delay'&&event.method==='GET'&&!event.error&&event.completedAt===undefined&&
   Number.isFinite(event.at)&&event.at>=since&&event.at<=Date.now()&&Number.isInteger(event.plannedDelayMs)&&
   event.plannedDelayMs>=100&&event.plannedDelayMs<=30000&&event.requestGuid&&event.nativeRequestId&&
   url?.origin===endpoint.origin&&url.pathname===endpoint.pathname&&!url.hash&&url.searchParams.size===2&&
   url.searchParams.get('userId')?.toLowerCase()===userId&&url.searchParams.get('client')==='velvetfin';
 });
 if(matches.length!==1)return null;
 const [event]=matches,protocol=nativeRequest(event.nativeRequestId);
 if(protocol?.requestId!==event.nativeRequestId||protocol.url!==event.url||protocol.method!=='GET'||
  protocol.frameId!==document[0]||protocol.loaderId!==document[1])return null;
 const reads=page.requests.filter(row=>row.at>=since&&row.url===event.url);
 const identities=page.requests.filter(row=>row.requestGuid===event.requestGuid||row.nativeRequestId===event.nativeRequestId);
 if(reads.length!==1||identities.length!==1||reads[0]!==identities[0])return null;
 const [request]=reads,response=request.preferenceRead;
 const pending=[...(page.pendingByRequest?.keys()||[])].filter(raw=>page.requestRecords?.get(raw)===request);
 return pending.length===1&&request.requestGuid===event.requestGuid&&request.nativeRequestId===event.nativeRequestId&&
  request.method==='GET'&&Number.isFinite(request.at)&&since<=request.at&&request.at<=event.at&&
  response?.url===event.url&&response.requestedAt===request.at&&response.pending===true&&request.status===undefined
  ?{event,request,response}:null;
}
class Observation {
 constructor(){this.checks=[];this.documents=[];this.expectedRows=[];this.expectedUserId=null;this.checkedSnapshots=new Set();this.recoveries=[];this.recoveryCursor=0;}
 add(id,passed,actual,expected){const check={id,passed:!!passed,at:new Date().toISOString(),actual,expected};this.checks.push(check);return check;}
 retain(log){const key=sample=>{const value=documentIdentity(sample);return value?[value[0],value[1],value[3]]:null;},identity=key(log),index=identity?this.documents.findIndex(previous=>JSON.stringify(key(previous))===JSON.stringify(identity)):-1;if(index<0)this.documents.push(log);else this.documents[index]=log;}
 async initial(page,userId,since=0,phase='fresh-context',planned){
  const actor=userId.toLowerCase();
  const mounts=log=>log.events.filter(event=>event.kind==='root-connected'&&event.at>=since&&event.userId?.toLowerCase()===actor);
  await sleep(1400);
  let log=await read(page),heldRead=null;
  const document=documentIdentity(log);
  if(phase==='account-switch'&&planned&&document&&log.current?.userId?.toLowerCase()===actor&&!mounts(log).length){
   heldRead=switchPreferenceReorder(page,actor,since,planned);
  }
  let released=true,preferenceReorder,preferenceDelay;
  if(heldRead){
   const {event,request,read:response}=heldRead;
   const due=event.responseReceivedAt+event.plannedDelayMs,deadline=due+1400;
   while(response.pending&&!event.error&&Date.now()<deadline)await sleep(Math.min(100,deadline-Date.now()));
   released=!event.error&&event.deliveredAt>=due&&request.status===200&&response.status===200&&
    response.readable===true&&response.pending===false&&response.completedAt>=due;
   if(released){await sleep(1400);log=await read(page);}
   preferenceReorder={nativeRequestId:event.nativeRequestId,requestGuid:event.requestGuid,due,deliveredAt:event.deliveredAt,
    completedAt:response.completedAt,released};
   released=released&&JSON.stringify(documentIdentity(log))===JSON.stringify(document)&&
    log.current?.userId?.toLowerCase()===actor&&mounts(log).every(root=>root.at>=due);
  }
  const delayedRead=!heldRead&&phase==='account-switch'&&planned&&document&&
   log.current?.userId?.toLowerCase()===actor&&!mounts(log).length&&switchPreferenceDelay(page,actor,since,document,planned);
  if(delayedRead){
   const {event,request,response}=delayedRead,due=event.at+event.plannedDelayMs,deadline=due+1400;
   let sameDocument=true,responseObservedAt;
   released=false;
   while(Date.now()<=deadline){
    const frame=planned.currentMainFrame();
    sameDocument=JSON.stringify(documentIdentity(log))===JSON.stringify(document)&&
     log.current?.userId?.toLowerCase()===actor&&frame?.id===document[0]&&frame.loaderId===document[1];
    if(!sameDocument||event.error||response.error)break;
    if(response.pending===false){
     responseObservedAt??=Date.now();
     const completed=request.status===200&&response.status===200&&response.readable===true&&
      Number.isFinite(event.completedAt)&&due<=event.completedAt&&event.completedAt<=responseObservedAt&&
      Number.isFinite(event.delayElapsedMs)&&event.delayElapsedMs>=event.plannedDelayMs&&
      Number.isFinite(response.completedAt)&&response.completedAt>=due;
     if(!completed)break;
     const roots=mounts(log);
     if(roots.length){released=roots.length===1&&roots[0].at>=due;break;}
    }
    if(Date.now()>=deadline)break;
    await sleep(Math.min(100,deadline-Date.now()));
    log=await read(page);
   }
   released=released&&sameDocument&&Date.now()<=deadline;
   preferenceDelay={nativeRequestId:event.nativeRequestId,requestGuid:event.requestGuid,frameId:document[0],loaderId:document[1],
    due,deadline,delayCompletedAt:event.completedAt,completedAt:response.completedAt,responseObservedAt,observedAt:Date.now(),released};
  }
  this.retain(log);
  const roots=mounts(log);
  this.add('initial-home-mount',released&&roots.length===1,{userId,roots,phase,documentStartedAt:log.documentStartedAt,preferenceReorder,preferenceDelay},
   'exactly one newly connected home root before any generated UI action');
  this.remember(log.current);
  return log;
 }
 remember(snapshot){
  if(!snapshot)return;
  const userId=snapshot.userId?.toLowerCase();
  if(userId&&userId!==this.expectedUserId){this.expectedRows=[];this.expectedUserId=userId;}
  if(!userId&&this.expectedUserId)return;
  const roots=(snapshot.roots||[]).filter(root=>root.visible);
  if(roots.length!==1)return;
  const [home]=roots;
  if(home.owner&&home.owner.toLowerCase()!==userId||home.hero!==undefined&&home.hero!==1||
   home.errorRows!==undefined&&home.errorRows!==0||!home.rows||Array.isArray(home.rows))return;
  const entries=Object.entries(home.rows);
  if(entries.some(([,items])=>!Array.isArray(items)))return;
  const pendingRows=home.pendingRows;
  if(pendingRows!==undefined&&(!Array.isArray(pendingRows)||pendingRows.some(key=>typeof key!=='string'||!key)))return;
  if(home.renderPending!==undefined&&typeof home.renderPending!=='boolean')return;
  const populated=entries.filter(([key,items])=>items.length&&!pendingRows?.includes(key)).map(([key])=>key);
  if(!this.expectedRows.length&&populated.length){this.expectedRows=populated;return;}
  if(home.renderPending===false&&pendingRows?.length===0){
   this.expectedRows=populated;
   return;
  }
  if(home.renderPending===true||pendingRows?.length)return;
  // Older snapshots lack the Home controller's render readiness.
  if(populated.length&&this.expectedRows.every(key=>populated.includes(key)))this.expectedRows=populated;
 }
 async rows(page,creds,apiGet,allowed,{skipMembership=false,pendingMyList}={}){
  const [favorites,played,resume,next]=await Promise.all([apiGet(`/Items?userId=${creds.UserId}&Recursive=true&IncludeItemTypes=Movie,Series&IsFavorite=true&Limit=150000`),apiGet(`/Items?userId=${creds.UserId}&Recursive=true&IncludeItemTypes=Movie,Series&IsPlayed=true&Limit=150000`),apiGet(`/UserItems/Resume?userId=${creds.UserId}&MediaTypes=Video&Limit=150000`),apiGet(`/Shows/NextUp?userId=${creds.UserId}&Limit=150000`)]);
  const truth={mylist:new Set(favorites.Items.map(item=>item.Id.toLowerCase())),rewatch:new Set(played.Items.map(item=>item.Id.toLowerCase())),continue:new Set(resume.Items.concat(next.Items).map(item=>item.Id.toLowerCase()))};
  const log=await read(page),snapshots=log.snapshots.filter(snapshot=>snapshot.userId?.toLowerCase()===creds.UserId.toLowerCase());this.retain(log);snapshots.push(log.current);
  for(const snapshot of snapshots){if(!snapshot)continue;const key=log.documentStartedAt+':'+snapshot.at+':'+snapshot.userId;if(this.checkedSnapshots.has(key))continue;this.checkedSnapshots.add(key);const wrong=[];
   const pending=skipMembership?undefined:pendingMyList?.(log,snapshot,truth.mylist),deferred=new Set(pending?.items.map(item=>item.id.toLowerCase())||[]);
   for(const root of snapshot.roots.filter(root=>root.visible)){if(root.owner&&root.owner.toLowerCase()!==creds.UserId.toLowerCase())wrong.push({root:root.id,owner:root.owner});for(const [row,ids]of Object.entries(root.rows)){for(const id of ids){if(!allowed.has(id.toLowerCase()))wrong.push({row,id,reason:'not visible to current account'});else if(!skipMembership&&truth[row]&&!truth[row].has(id.toLowerCase())&&!(row==='mylist'&&deferred.has(id.toLowerCase())))wrong.push({row,id,reason:'not in current-account row data'});}}}
   this.add('current-account-home',wrong.length===0,{userId:creds.UserId,snapshot,wrong,truth:Object.fromEntries(Object.entries(truth).map(([key,ids])=>[key,[...ids]])),membershipChecked:!skipMembership&&!pending,...(pending?{pendingMembership:pending}:{})},'every visible home root/row belongs to the currently authenticated account');
   const roots=snapshot.roots.filter(root=>root.visible),home=roots[0],writer=home?.mylistWriter;
   // A public Unfavorite can legitimately empty MyList between fault observations.
   // Native truth must agree with a completed owned render; no other row loses its baseline.
   const completedEmptyMyList=snapshot===log.current&&!skipMembership&&!pending&&wrong.length===0&&
    truth.mylist.size===0&&this.expectedRows.includes('mylist')&&this.expectedUserId===creds.UserId.toLowerCase()&&
    snapshot.userId?.toLowerCase()===this.expectedUserId&&documentIdentity(log)&&roots.length===1&&
    home.owner?.toLowerCase()===this.expectedUserId&&Number.isSafeInteger(home.id)&&home.id>0&&
    home.hero===1&&home.errorRows===0&&home.renderPending===false&&
    Array.isArray(home.pendingRows)&&home.pendingRows.length===0&&Array.isArray(home.rows.mylist)&&home.rows.mylist.length===0&&
    writer?.owned===true&&writer.pending===false&&writer.pendingId===null&&writer.dirty===false&&writer.queued===false&&
    Number.isSafeInteger(writer.stateId)&&writer.stateId>0&&Number.isSafeInteger(writer.cacheId)&&writer.cacheId>0&&
    this.expectedRows.every(key=>key==='mylist'||Array.isArray(home.rows[key])&&home.rows[key].length>0);
   if(completedEmptyMyList)this.expectedRows=this.expectedRows.filter(key=>key!=='mylist');
  }return log;
 }
 async recover(page,faults,userId){const all=faults.events.slice(this.recoveryCursor);this.recoveryCursor=faults.events.length;const consumed=all.filter(event=>/\/Velvetfin\/Settings(?:\?|$)/i.test(event.url)&&['status','network','malformed','empty'].includes(event.kind));if(!consumed.length)return null;const before=await read(page);this.retain(before);if(!before.current?.roots.some(root=>root.visible))return null;const clearAt=Date.now(),deadline=Math.max(clearAt+10000,Math.max(...consumed.map(event=>event.at))+35000),expected=this.expectedRows.slice(),identity=documentIdentity(before),actor=userId.toLowerCase();let after,passed=false,documentChanged=!identity,firstCompletion;
  const visible=snapshot=>(snapshot?.roots||[]).filter(root=>root.visible);
  const initial=visible(before.current),owner=initial.length===1&&before.current.userId?.toLowerCase()===actor&&
   initial[0].owner?.toLowerCase()===actor&&Number.isSafeInteger(initial[0].id)&&initial[0].id>0?initial[0]:null;
  let rootChanged=!owner;
  const observe=async()=>{
   after=await read(page);this.retain(after);
   if(!identity||JSON.stringify(documentIdentity(after))!==JSON.stringify(identity))documentChanged=true;
   const roots=visible(after.current),root=roots[0];
   if(expected.length){passed=!!root&&after.current.userId?.toLowerCase()===actor&&root.hero===1&&root.errorRows===0&&expected.every(key=>root.rows[key]?.length);return;}
   if(roots.length!==1||!owner||root.id!==owner.id||root.owner?.toLowerCase()!==actor||after.current.userId?.toLowerCase()!==actor)rootChanged=true;
   const complete=!documentChanged&&!rootChanged&&root.hero===1&&root.errorRows===0&&root.renderPending===false&&
    Array.isArray(root.pendingRows)&&root.pendingRows.length===0&&root.rows&&typeof root.rows==='object'&&!Array.isArray(root.rows)&&
    Object.entries(root.rows).every(([key,items])=>key&&Array.isArray(items));
   if(!complete||Date.now()>deadline)return;
   if(!firstCompletion){
    this.remember(after.current);
    firstCompletion={snapshot:after.current,nativeDocument:after.nativeDocument,acquiredAt:Date.now(),expectedRows:this.expectedRows.slice()};
    return;
   }
   passed=after.current.at>firstCompletion.snapshot.at&&after.nativeDocument.before.startedAt>firstCompletion.acquiredAt&&
    firstCompletion.expectedRows.every(key=>root.rows[key]?.length);
  };
  do{await observe();if(passed)break;await sleep(100);}while(Date.now()<deadline);
  if(!passed)await observe();
  const result={baselineKnown:expected.length>0,clearedAt:clearAt,observedAt:Date.now(),deadline,consumed,expectedRows:expected,...(firstCompletion?{firstCompletion}:{}),before:before.current,after:after?.current,beforeNativeDocument:before.nativeDocument,afterNativeDocument:after?.nativeDocument,navigationDuringWindow:documentChanged||before.current?.url!==after?.current?.url};this.recoveries.push(result);this.add('home-recovers-after-clear',passed&&!result.navigationDuringWindow&&(result.baselineKnown||!!firstCompletion&&result.observedAt<=deadline),result,result.baselineKnown?'healthy known rows/hero return without navigation within10s or first real30s backoff window':'a first complete current-account Home has a later independent same-root confirmation within the original recovery window');return result;
 }
 failures(){return this.checks.filter(check=>!check.passed);}
}
module.exports={instrument,read,documentIdentity,Observation};
