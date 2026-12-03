'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {Faults}=require('../../plugin/tools/rig/e2e/faults');
const {requestIdOfRequest}=require('../../plugin/tools/rig/e2e/native-body');
let next=0;
function route(endpoint='/Arbitrary',method='GET'){
 const index=++next,impl={[Symbol('InterceptableRequest')]:{_requestId:'native.'+index}},request={_guid:'request@'+index,url:()=> 'http://127.0.0.1:8197'+endpoint,method:()=>method,postData:()=>null,headers:()=>({})},outcomes=[];request._connection={toImpl:()=>impl};
 const fulfilled=[];
 return{outcomes,fulfilled,request:()=>request,fallback:async()=>outcomes.push('native'),fulfill:async value=>{fulfilled.push(value);outcomes.push(value.status??value.response?.status());},abort:async reason=>outcomes.push(reason),fetch:async()=>{throw Error('burst must not create a duplicate or refetch');}};
}
test('generic two/three-hit bursts count only matching methods/paths and restore native delivery',async()=>{
 for(const times of [3]){
  const faults=new Faults({request:{fetch(){throw Error('unexpected extra HTTP');}}}),rule=faults.set({pattern:'/Arbitrary$',method:'GET',kind:'status',status:503,startAt:2,times});
  for(const r of [route('/Elsewhere'),route('/Arbitrary','POST')]){await faults.dispatch(r);assert.deepEqual(r.outcomes,['native']);}assert.equal(rule.calls,0);
  const outcomes=[];for(let i=0;i<times+2;i++){const r=route();await faults.dispatch(r);outcomes.push(...r.outcomes);}
  assert.deepEqual(outcomes,['native',...Array(times).fill(503),'native']);assert.equal(rule.calls,times+1);assert.equal(rule.hits,times);assert.deepEqual(faults.events.map(event=>event.matchingCall),Array.from({length:times},(_,i)=>i+2));assert.deepEqual(faults.events.map(event=>event.burstIndex),Array.from({length:times},(_,i)=>i+1));assert(faults.events.every(event=>event.plannedStartAt===2&&event.plannedTimes===times));assert.equal(new Set(faults.events.map(event=>event.requestGuid)).size,times);assert.equal(new Set(faults.events.map(event=>event.nativeRequestId)).size,times);assert.equal(new Set(faults.events.map(event=>event.ruleId)).size,1);
 }
});
test('every generated fault kind uses the same burst scheduling without extra downstream fetches',async()=>{
 for(const kind of ['status','network','malformed','empty','delay','reorder']){
  const faults=new Faults({request:{fetch(){throw Error('unexpected duplicate HTTP');}}});faults.set({pattern:'/OpaqueRoute$',method:'POST',kind,status:503,ms:1,startAt:2,times:2});let upstream=0;
  for(let i=0;i<4;i++){const r=route('/OpaqueRoute','POST');if(kind==='reorder')r.fetch=async()=>{upstream++;return{status:()=>200,json:async()=>({Items:[{Id:'actual'}]})};};await faults.dispatch(r);}
  assert.deepEqual(faults.events.map(row=>row.matchingCall),[2,3],kind);assert.equal(upstream,kind==='reorder'?2:0,kind);assert(faults.events.every(row=>row.completedAt>=row.at&&!row.error),kind);
 }
});
test('legacy nth remains exactly one eligible call even when times exceeds one',async()=>{
 const faults=new Faults({}),ordinal=faults.set({pattern:'/Arbitrary$',kind:'status',nth:2,times:3});const outcomes=[];for(let i=0;i<5;i++){const r=route();await faults.dispatch(r);outcomes.push(...r.outcomes);}assert.deepEqual(outcomes,['native',503,'native','native','native']);assert.equal(ordinal.hits,1);assert.equal(ordinal.calls,2);
});
test('an early native timer cannot forward an owned request before the requested delay',async()=>{
 const file=require.resolve('../../plugin/tools/rig/e2e/faults'),module={exports:{}},sleeps=[];
 let elapsed=0;
 vm.runInNewContext(fs.readFileSync(file,'utf8'),{
  module,URL,require:require('node:module').createRequire(file),performance:{now:()=>elapsed},
  setTimeout(callback,ms){sleeps.push(ms);elapsed+=sleeps.length===1?ms-1:ms;callback();}
 },{filename:file});
 const faults=new module.exports.Faults({}),request=route();
 faults.set({pattern:'/Arbitrary$',kind:'delay',ms:3000});
 request.fallback=async()=>{assert.equal(elapsed,3000,'native handoff occurred before the delay');request.outcomes.push('native');};
 await faults.dispatch(request);
 assert.deepEqual(request.outcomes,['native']);
 assert.deepEqual(sleeps,[3000,1]);
 assert.equal(faults.events[0].delayElapsedMs,3000);
 assert.equal(faults.events[0].error,undefined);
});
function loadProgram(base,{sleep=async()=>{}}={}){
 const module={exports:{}},file=path.resolve(__dirname,'../../plugin/tools/rig/e2e/program.js'),source=fs.readFileSync(file,'utf8');
 const requireLocal=name=>name==='node:fs'?{readFileSync:()=>'{"users":{}}',mkdirSync(){}}:
  name==='./playwright'?{ROOT:path.resolve(__dirname,'../..'),sleep}:name==='./run'?{expectedNative:()=>false}:
  name==='./sequence-failures'?{}:name==='./faults'?require('../../plugin/tools/rig/e2e/faults'):require('node:module').createRequire(file)(name);
 vm.runInThisContext('(function(require,module,exports,process){'+source+'\nmodule.exports.perform=perform;\n})',{filename:file})(
  requireLocal,module,module.exports,base?{...process,argv:[...process.argv,'--base',base]}:process);
 return{api:module.exports,source};
}
test('held MyList membership requires its exact live writer, native fault and earlier public Unfavorite',async()=>{
 const lifecycle=require('../../plugin/tools/rig/e2e/lifecycle'),base='http://127.0.0.1:8197/',{api}=loadProgram(base);
 const actor='a'.repeat(32),id='b'.repeat(32),url=base+'Items?userId='+actor+'&IsFavorite=true',address=base+'web/#/home';
 async function fixture(){
  const now=Date.now(),origin=now-1000,frame={id:'frame',loaderId:'loader',url:base+'web/',urlFragment:'#/home'};
  const writer={stateId:1,cacheId:2,pendingId:3,pending:true,dirty:true,queued:true,owned:true};
  const snapshot={at:now,userId:actor,url:address,roots:[{id:1,visible:true,owner:actor,rows:{mylist:[id]},mylistWriter:writer}]};
  const read={url,method:'GET',at:now-500,requestGuid:'read-browser',nativeRequestId:'read-native',type:'fetch'},request={};
  const write={url:base+'UserFavoriteItems/'+id+'?userId='+actor,method:'DELETE',at:now-300,status:200,requestGuid:'write-browser',nativeRequestId:'write-native'};
  const event={url,method:'GET',kind:'reorder',at:read.at,responseReceivedAt:now-480,responseStatus:200,plannedDelayMs:20000,
   requestGuid:read.requestGuid,nativeRequestId:read.nativeRequestId};
  const native={requestId:read.nativeRequestId,url,method:'GET',frameId:frame.id,loaderId:frame.loaderId,
   initiator:{type:'script',stack:{callFrames:['getJSON','myList','refreshHomeFeed'].map(functionName=>({functionName,url:base+'web/velvetfin/velvetfin.js',lineNumber:1,columnNumber:1}))}}};
  const page={rigEnvironment:{engine:'chromium'},raw:{once(){}},requests:[read,write],pendingByRequest:new Map([[request,'GET '+url]]),requestRecords:new WeakMap([[request,read]]),
   context:{newCDPSession:async()=>({send:async()=>({frameTree:{frame}})})},evaluate:async fn=>{
    const window={__vfLifecycle:{documentStartedAt:origin,snapshots:[],events:[]},__vfLifecycleSnapshot:()=>({...snapshot,at:Date.now()})};window.top=window;
    return vm.runInNewContext('('+fn.toString()+')()',{window,Date,performance:{timeOrigin:origin,now:()=>Date.now()-origin},location:{href:address}});
   }};
  const log=await lifecycle.read(page);
  const before={...snapshot,at:now-400,roots:[{...snapshot.roots[0],mylistWriter:{...writer,dirty:false,queued:false}}]};
  const state={creds:{UserId:actor},faults:{events:[event]},lifecycle:{checks:[{id:'current-account-home',passed:true,
   actual:{userId:actor,membershipChecked:true,snapshot:before,truth:{mylist:[id]},wrong:[]}}]}};
  const observation=at=>({at,userId:actor,nativeCurrentUser:{status:200,returnedUserId:actor},snapshot:{url:address}});
  const results=[{step:{action:'home'},observation:observation(now-350)},{step:{action:'favorite'},observation:observation(now-250)}];
  const natives=new Map([[native.requestId,native]]);
  return{page,state,event,native,natives,frame,log,snapshot,writer,write,before,results,
   proof:()=>api.pendingMyListMembership(page,state,key=>natives.get(key),()=>frame,base,2,log,snapshot,new Set(),results)};
 }
 const good=await fixture();
 assert.deepEqual(good.proof().items,[{id,writeIndex:1,baselineIndex:0}]);
 const delayed=await fixture();delayed.event.kind='delay';delete delayed.event.responseReceivedAt;delete delayed.event.responseStatus;
 assert(delayed.proof(),'an exact held request need not have reached its native response yet');
 for(const count of [2,3]){
  const burst=await fixture();
  for(let index=1;index<count;index++){
   const row={...burst.page.requests[0],nativeRequestId:'read-'+index,requestGuid:'browser-'+index},request={};
   burst.page.requests.push(row);burst.page.pendingByRequest.set(request,'GET '+url);burst.page.requestRecords.set(request,row);
   burst.state.faults.events.push({...burst.event,nativeRequestId:row.nativeRequestId,requestGuid:row.requestGuid});
   burst.natives.set(row.nativeRequestId,{...burst.native,requestId:row.nativeRequestId});
  }
  assert.equal(burst.proof().faultIndex,count-1,'valid independently owned burst hits use the latest exact held request');
 }
 for(const mutate of [
  f=>f.page.pendingByRequest.clear(),f=>f.event.completedAt=Date.now(),f=>f.event.deliveredAt=Date.now(),
  f=>f.event.plannedDelayMs=100,f=>f.native.frameId='other',f=>f.native.loaderId='other',
  f=>f.event.requestGuid='wrong',f=>f.page.requests.push({...f.page.requests[0]}),
  f=>f.native.initiator.stack.callFrames[1].functionName='nativePage',
  f=>f.writer.pending=false,f=>f.writer.dirty=false,f=>f.writer.queued=false,f=>f.writer.owned=false,
  f=>f.writer.cacheId=3,f=>f.writer.stateId=3,f=>f.writer.pendingId=4,f=>f.snapshot.roots[0].owner='other',
  f=>f.write.status=503,f=>f.write.url=f.write.url.replace(id,'c'.repeat(32)),
  f=>f.results[1].step.action='wait',f=>f.state.lifecycle.checks[0].actual.membershipChecked=false,
  f=>f.before.at=f.event.at-1,f=>f.before.roots[0].mylistWriter.pending=false,
  f=>f.before.roots[0].rows={mylist:[]},f=>f.state.lifecycle.checks[0].actual.truth.mylist=[],
 ]){const candidate=await fixture();mutate(candidate);assert.equal(candidate.proof(),undefined);}
 const final=await fixture();
 assert.equal(api.pendingMyListMembership(final.page,final.state,()=>final.native,()=>final.frame,base,'final',final.log,final.snapshot,new Set(),final.results),undefined);
});

test('seeded Favorite presses the active Featured slide and leaves a hidden Home alone',async t=>{
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom'),{api}=loadProgram();
 const dom=new JSDOM(`<div id="indexPage"><div class="mqh-hero">
  <article class="mqh-slide" aria-hidden="true"><button class="mqh-hero-fav" tabindex="-1" aria-pressed="true"></button></article>
  <article class="mqh-slide is-active" aria-hidden="false"><button class="mqh-hero-fav" aria-pressed="false"></button></article>
 </div></div>`);
 t.after(()=>dom.window.close());
 const {document}=dom.window,[inactive,active]=document.querySelectorAll('button');
 let clicks=0;
 for(const button of [inactive,active])button.addEventListener('click',()=>{
  clicks++;
  button.setAttribute('aria-pressed',String(button.getAttribute('aria-pressed')==='false'));
 });
 const page={raw:{locator(selector){
  const matches=[...document.querySelectorAll(selector)];
  const locator=nodes=>({count:async()=>nodes.length,first:()=>locator(nodes.slice(0,1)),isVisible:async()=>true,
   click:async()=>{
    assert.equal(nodes.length,1);
    assert.equal(nodes[0].closest('.mqh-slide').getAttribute('aria-hidden'),'false','the inactive slide cannot receive the visible click');
    nodes[0].click();
   }});
  return locator(matches);
 }},waitFor:async()=>{}};
 const step={action:'favorite',value:10153};
 await api.perform(page,{},step);
 assert.equal(clicks,1);
 assert.equal(active.getAttribute('aria-pressed'),'true');
 assert.equal(inactive.getAttribute('aria-pressed'),'true');
 document.querySelector('#indexPage').classList.add('hide');
 await api.perform(page,{},step);
 assert.equal(clicks,1);
});
test('seeded Hover records its actual target count and only reports a completed pointer action',async()=>{
 const {api}=loadProgram();
 for(const targetCount of [0,1]){
  let hovers=0,countReads=0;
  const card={first(){return this;},async count(){countReads++;return targetCount;},async hover(){hovers++;}};
  const page={waitFor:async()=>{},raw:{locator(selector){
   if(selector==='.mqx-panel')return{count:async()=>0};
   assert.equal(selector,'.mqh-card[data-id]');return card;
  }}};
  assert.deepEqual(await api.perform(page,{}, {action:'hover',value:36929}),{targetCount,hovered:targetCount>0});
  assert.equal(countReads,1);
  assert.equal(hovers,targetCount);
 }
 const card={first(){return this;},count:async()=>1,async hover(){throw Error('actual pointer action failed');}};
 const page={waitFor:async()=>{},raw:{locator:selector=>selector==='.mqx-panel'?{count:async()=>0}:card}};
 await assert.rejects(api.perform(page,{}, {action:'hover',value:36929}),/actual pointer action failed/);
});

test('Customize waits for exactly its pending same-document Settings delay',()=>{
 const base='http://127.0.0.1:8197/', {api}=loadProgram(base);
 const at=1794893803823, now=at+1239, frame={id:'main',loaderId:'loaded'},
  url=base+'Velvetfin/Settings', request={},
  event={kind:'delay',method:'GET',url,at,plannedDelayMs:22913,requestGuid:'request@settings',nativeRequestId:'49744.6604'},
  protocol={requestId:event.nativeRequestId,url,method:'GET',frameId:frame.id,loaderId:frame.loaderId},
  actual={requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId,url,method:'GET'},
  page={pendingByRequest:new Map([[request,'GET '+url]]),requestRecords:new Map([[request,actual]])};
 const timeout=(events=[event],native=protocol,active=frame,clock=now)=>
  api.seededCustomizeTimeout(page,events,id=>id===event.nativeRequestId?native:undefined,active,base,clock);
 assert.equal(timeout(),24674,'the original 20-second cap expires before native Settings can be delivered');
 assert.equal(timeout([],protocol),20000);
 for(const change of [{url:base+'UserViews'},{kind:'reorder'},{method:'POST'},{requestGuid:'request@another'},
  {completedAt:now},{at:now+1},{plannedDelayMs:30001},{plannedDelayMs:1000}]){
  assert.equal(timeout([{...event,...change}]),20000,JSON.stringify(change));
 }
 assert.equal(timeout([event],{...protocol,loaderId:'retired'}),20000);
 assert.equal(timeout([event],{...protocol,frameId:'subframe'}),20000);
 assert.equal(timeout([event,event]),20000);
 page.pendingByRequest.clear();
 assert.equal(timeout(),20000);
});
test('Customize waits for one native Settings reorder response until its scheduled release',()=>{
 const base='http://127.0.0.1:8197/',{api}=loadProgram(base),url=base+'Velvetfin/Settings';
 const at=1794938385002,now=1794938386771,frame={id:'main',loaderId:'current'},request={};
 const event={kind:'reorder',method:'GET',url,at,plannedDelayMs:29427,requestGuid:'request@settings',
  nativeRequestId:'24396.7955',responseStatus:200,responseReceivedAt:at+25};
 const protocol={requestId:event.nativeRequestId,url,method:'GET',frameId:frame.id,loaderId:frame.loaderId};
 const actual={requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId,url,method:'GET'};
 const page={pendingByRequest:new Map([[request,'GET '+url]]),requestRecords:new Map([[request,actual]])};
 const timeout=(events=[event],native=protocol,active=frame,clock=now)=>
  api.seededCustomizeTimeout(page,events,id=>id===event.nativeRequestId?native:undefined,active,base,clock);
 assert.equal(timeout(),30683,'native response acquisition precedes the actual reorder hold');
 for(const change of [{responseStatus:503},{responseStatus:undefined},{responseReceivedAt:undefined},
  {responseReceivedAt:at-1},{responseReceivedAt:now+1},{responseReceivedAt:Infinity},
  {deliveredAt:now},{completedAt:now},{error:'native response failed'},{kind:'hold'},
  {nativeRequestId:''},{requestGuid:'other'},{url:base+'UserViews'},{method:'POST'},
  {plannedDelayMs:30001},{plannedDelayMs:1000}]){
  assert.equal(timeout([{...event,...change}]),20000,JSON.stringify(change));
 }
 assert.equal(timeout([event],{...protocol,loaderId:'other'}),20000);
 assert.equal(timeout([event],{...protocol,frameId:'other'}),20000);
 assert.equal(timeout([event],{...protocol,requestId:'other'}),20000);
 assert.equal(timeout([event,event]),20000);
 page.pendingByRequest.clear();
 assert.equal(timeout(),20000);
});
function customizePrerequisite(kind,mount='',deferRequest=false){
 const {EventEmitter}=require('node:events'),{Page}=require('../../plugin/tools/rig/e2e/playwright');
 const base='http://127.0.0.1:8197'+mount+'/',actor='a'.repeat(32),frame={id:'main',loaderId:'current'};
 const url=base+(kind==='views'?'UserViews?userId='+actor:'DisplayPreferences/velvetfin?userId='+actor+'&client=velvetfin');
 const raw=new EventEmitter(),page=new Page(raw,{},[]);page.rigEnvironment={engine:'chromium'};
 const request=id=>({_guid:'request@'+id,_connection:{toImpl:()=>({[Symbol('InterceptableRequest')]:{_requestId:id}})},
  url:()=>url,method:()=> 'GET',postData:()=>null,resourceType:()=> 'fetch'});
 const old=request('completed');raw.emit('request',old);raw.emit('requestfinished',old);
 const previous=page.requestRecords.get(old);previous.status=200;
 if(previous.preferenceRead)Object.assign(previous.preferenceRead,{pending:false,readable:true,status:200,completedAt:previous.at});
 const current=request('pending'),event={};let actual;
 const begin=()=>{
  raw.emit('request',current);actual=page.requestRecords.get(current);
  Object.assign(event,{kind:'reorder',method:'GET',url,at:actual.at,requestedUserId:actor,plannedDelayMs:27551,
   responseReceivedAt:actual.at+25,responseStatus:200,requestGuid:actual.requestGuid,nativeRequestId:actual.nativeRequestId});
 };
 if(!deferRequest)begin();
 const now=(deferRequest?Date.now():actual.at)+1000;
 const protocol={requestId:'pending',url,method:'GET',frameId:frame.id,loaderId:frame.loaderId,
  initiator:{type:'script',stack:{callFrames:(kind==='views'?['getJSON','']:['readRecord','fetchPreferences','loadPreferences','loadAndMount']).map(functionName=>
   ({functionName,url:base+'web/velvetfin/velvetfin.js?v=fixture'}))}}};
 if(kind==='preferences')protocol.initiator.stack.parent={description:'Promise.then',callFrames:protocol.initiator.stack.callFrames.splice(-2)};
 const {api}=loadProgram(base,deferRequest?{sleep:ms=>new Promise(resolve=>setTimeout(resolve,ms))}:{});
 const timeout=(events=[event],native=protocol,active=frame,clock=now,userId=actor)=>
  api.seededCustomizeTimeout(page,events,id=>id===event.nativeRequestId?native:undefined,active,base,clock,userId);
 return{api,page,raw,current,get actual(){return actual;},previous,event,protocol,frame,now,actor,base,timeout,begin};
}

test('Customize waits only for its exact current-actor UserViews or forced preference reorder prerequisite',t=>{
 let now=1794938385002;
 t.mock.method(Date,'now',()=>now++);
 for(const kind of ['views','preferences'])for(const mount of ['', '/jellyfin']){
  const f=customizePrerequisite(kind,mount);
  assert.equal(f.timeout(),29576,kind+' uses the actual response-received release time');
  const older={...f.event,requestGuid:f.previous.requestGuid,nativeRequestId:f.previous.nativeRequestId,completedAt:f.now-1};
  assert.equal(f.timeout([older,f.event]),29576,'a completed same-URL read cannot replace the pending prerequisite');
  assert.equal(f.timeout([older]),20000,'completed same-URL evidence cannot extend the wait');
 }
});

test('Customize joins its current-owner preference read started by Reload maintenance',()=>{
 const f=customizePrerequisite('preferences');
 f.protocol.initiator.stack.parent.callFrames[1].functionName='reconcileSession';
 assert.equal(f.timeout(),29576,'prefs.load(true) shares the current owner loading promise rather than issuing a new Customize read');
});

test('Customize prerequisite waits reject wrong ownership, source, timing and completed response claims',()=>{
 for(const kind of ['views','preferences']){
  for(const change of [
   {requestedUserId:'b'.repeat(32)},{requestGuid:'wrong'},{nativeRequestId:'wrong'},
   {responseStatus:503},{responseReceivedAt:undefined},{responseReceivedAt:Infinity},{plannedDelayMs:30001},
   {deliveredAt:1},{completedAt:1},{error:'native failed'},{kind:'delay'},{method:'POST'},
  ]){
   const f=customizePrerequisite(kind);
   assert.equal(f.timeout([{...f.event,...change}]),20000,kind+' '+JSON.stringify(change));
  }
  const f=customizePrerequisite(kind);
  assert.equal(f.timeout([f.event],f.protocol,f.frame,f.event.at-1),20000,'a future request is not already pending');
  assert.equal(f.timeout([f.event],{...f.protocol,loaderId:'retired'}),20000);
  assert.equal(f.timeout([f.event],{...f.protocol,frameId:'other'}),20000);
  assert.equal(f.timeout([f.event],f.protocol,f.frame,f.now,'b'.repeat(32)),20000);
  assert.equal(f.timeout([f.event,f.event]),20000,'ambiguous fault identity cannot extend the wait');
  for(const stock of [false,true]){
   const native=structuredClone(f.protocol),frames=native.initiator.stack.callFrames;
   if(stock)for(const frame of frames)frame.url=f.base+'web/main.jellyfin.bundle.js';else frames.pop();
   assert.equal(f.timeout([f.event],native),20000,'the exact Velvetfin prerequisite caller is required');
  }
  if(kind==='preferences'){
   const native=structuredClone(f.protocol);native.initiator.stack.parent.callFrames[0].url=f.base+'web/main.jellyfin.bundle.js';
   assert.equal(f.timeout([f.event],native),20000,'the async Customize parent must belong to the exact Velvetfin asset');
  }
  for(const suffix of ['&userId='+f.actor,'&UserId='+f.actor,'&client=other','&extra=true']){
   const q=customizePrerequisite(kind),url=q.event.url+suffix;
   q.event.url=url;q.actual.url=url;q.protocol.url=url;if(q.actual.preferenceRead)q.actual.preferenceRead.url=url;
   assert.equal(q.timeout(),20000,'duplicate or unrelated query parameters cannot identify a prerequisite');
  }
  for(const key of ['requestGuid','nativeRequestId']){
   const duplicate=customizePrerequisite(kind);duplicate.previous[key]=duplicate.actual[key];
   assert.equal(duplicate.timeout(),20000,'a prior colliding '+key+' invalidates exact identity');
  }
  f.actual.status=200;assert.equal(f.timeout(),20000,'an already-delivered Page response is not held');delete f.actual.status;
  f.raw.emit('requestfinished',f.current);assert.equal(f.timeout(),20000,'the actual original request must remain pending');
  if(kind==='preferences')for(const change of [{pending:false},{readable:true},{status:200},{completedAt:1},{error:'read failed'}]){
   const p=customizePrerequisite(kind);Object.assign(p.actual.preferenceRead,change);
   assert.equal(p.timeout(),20000,'preference '+JSON.stringify(change));
  }
 }
});

test('generated Customize passes its authoritative actor to the existing bounded panel wait',async()=>{
 const f=customizePrerequisite('preferences');let panelTimeout,clicks=0;
 f.event.responseReceivedAt=f.event.at;
 f.raw.locator=selector=>({count:async()=>selector==='.mqx-hbtn'?1:0});
 f.page.click=async selector=>{assert.equal(selector,'.mqx-hbtn');clicks++;};
 f.page.waitFor=async(fn,options)=>{if(fn.toString().includes('.mqx-panel'))panelTimeout=options.timeout;};
 const start=Date.now();
 await f.api.perform(f.page,{creds:{UserId:f.actor},faults:{events:[f.event]},changed:new Set()},
  {action:'customize',value:1},id=>id===f.event.nativeRequestId?f.protocol:undefined,()=>f.frame);
 const end=Date.now(),due=f.event.responseReceivedAt+f.event.plannedDelayMs+3000;
 assert.equal(clicks,1);
 assert(panelTimeout>=due-end&&panelTimeout<=due-start,'the actual actor enables only the original held-request deadline');
});

test('generated Customize acquires its click-created upstream response before choosing a bounded panel deadline',async()=>{
 for(const mode of ['acquired200','HTTP error','retired owner','finished request','wrong caller']){
  const f=customizePrerequisite('preferences','',true);let panelTimeout,active=f.frame;
  f.raw.locator=selector=>({count:async()=>selector==='.mqx-hbtn'?1:0});
  f.page.click=async()=>{f.begin();delete f.event.requestedUserId;delete f.event.responseStatus;delete f.event.responseReceivedAt;};
  f.page.waitFor=async(fn,options)=>{if(fn.toString().includes('.mqx-panel'))panelTimeout=options.timeout;};
  const running=f.api.perform(f.page,{creds:{UserId:f.actor},faults:{events:[f.event]},changed:new Set()},
   {action:'customize',value:1},id=>id===f.event.nativeRequestId?f.protocol:undefined,()=>active);
  await new Promise(setImmediate);
  assert.equal(panelTimeout,undefined,'the actual pending preference read still awaits its upstream response');
  if(mode==='retired owner')active={...f.frame,loaderId:'replacement'};
  if(mode==='finished request')f.raw.emit('requestfinished',f.current);
  if(mode==='wrong caller')f.protocol.initiator.stack.parent.callFrames[0].url=f.base+'web/main.jellyfin.bundle.js';
  Object.assign(f.event,{requestedUserId:f.actor,responseStatus:mode==='HTTP error'?503:200,responseReceivedAt:Date.now()});
  await running;
  if(mode==='acquired200')assert(panelTimeout>20000&&panelTimeout<=f.event.plannedDelayMs+3000,'only the acquired200 response enables the exact held deadline');
  else assert(panelTimeout>0&&panelTimeout<=20000,mode+' cannot extend the ordinary deadline');
 }
 const f=customizePrerequisite('preferences');delete f.event.responseStatus;delete f.event.responseReceivedAt;
 assert.equal(f.api.seededCustomizeTimeout(f.page,[f.event],()=>f.protocol,f.frame,f.base,f.event.at+15000,f.actor,f.event.at),5000,
  'upstream acquisition consumes the original twenty-second budget');
});

test('a terminal Settings delay adds a resource read only after generated work settles',async()=>{
 const base='http://127.0.0.1:8197/',{api}=loadProgram(base),url=base+'Velvetfin/Settings';
 const observedAt=1000,request={},frame={id:'main',loaderId:'current'};
 const event={kind:'delay',method:'GET',url,at:900,plannedDelayMs:22000,
  requestGuid:'request@settings',nativeRequestId:'settings'};
 const actual={requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId,url,method:'GET'};
 const protocol={requestId:event.nativeRequestId,url,method:'GET',frameId:frame.id,loaderId:frame.loaderId};
 const page={pendingByRequest:new Map([[request,'GET '+url]]),requestRecords:new Map([[request,actual]])};
 for(const [status,reason,loader,expected] of [
  ['unmatched','native work pending','current',true],
  ['unmatched','native work pending','retired',false],
  ['unmatched','native artwork transition pending','current',false],
  ['sampled',undefined,'current',false],
 ]){
  const calls=[],state={faults:{events:[{...event}]}},times=[observedAt,23010,23080];
  const resource={samples:[{phase:34,status,reason}],async checkpoint(seenPage,seenState,phase){
   assert.equal(seenPage,page);assert.equal(seenState,state);assert.equal(phase,'settings-settled');
   assert.equal(state.faults.events[0].completedAt,22900);
   calls.push('resource');const sample={phase,status:'sampled'};this.samples.push(sample);return sample;
  }};
  await api.settleGeneratedSequence(page,state,resource,async()=>{
   calls.push('settle');state.faults.events[0].completedAt=22900;
   return {startedAt:1001,finishedAt:23000};
  },{nativeRequest:()=>({...protocol,loaderId:loader}),currentMainFrame:()=>frame,base,now:()=>times.shift()});
  assert.deepEqual(calls,expected?['settle','resource']:['settle']);
  assert.deepEqual(resource.samples[0],{phase:34,status,reason});
  if(expected)assert.deepEqual(resource.samples[1].settingsSettlement,{requestId:'settings',pendingAt:1000,
   settleStartedAt:1001,settleFinishedAt:23000,sampleStartedAt:23010,sampleFinishedAt:23080});
 }
});
test('a retired UserViews reorder adds one resource read on the replacement actor after real delivery',async()=>{
 const base='http://127.0.0.1:8197/',{api}=loadProgram(base),url=base+'UserViews?userId=old-actor';
 const documentUrl=base+'web/#/home',asset=base+'web/velvetfin/velvetfin.js?v=42';
 function document(loaderId,userId,timeOrigin,at){
  const snapshot={userId,url:documentUrl,at},frame={id:'main',loaderId,url:base+'web/',urlFragment:'#/home'};
  const readFrame=time=>({method:'Page.getFrameTree',params:{},startedAt:time,finishedAt:time,response:{frameTree:{frame}}});
  return {documentStartedAt:timeOrigin,current:snapshot,nativeDocument:{schema:'native-document-observation/v3',supported:true,errors:[],
   before:readFrame(at-2),after:readFrame(at+2),dom:{url:documentUrl,topLevel:true,snapshot,timeOrigin,documentStartedAt:timeOrigin,
    startedAt:at-1,finishedAt:at+1,browserStartedAt:at-1,browserFinishedAt:at+1,performanceStartedAt:0,performanceFinishedAt:at-timeOrigin}}};
 }
 for(const outcome of ['settled','other GUID','other frame','wrong replacement','not cancelled','late terminal','other caller',
  'other old actor','other current actor','another pending fault','another pending request','wrong delivery','changed current loader']){
  const request={},frame={id:'main',loaderId:'replacement'},actor='new-actor';
  const event={id:1,kind:'reorder',method:'GET',url,at:1040,responseReceivedAt:1050,responseStatus:200,requestedUserId:'old-actor',
   plannedDelayMs:22000,requestGuid:'request@views',nativeRequestId:'555.7'};
  const actual={requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId,url,method:'GET',type:'fetch'};
  const native={requestId:event.nativeRequestId,url,method:'GET',frameId:frame.id,loaderId:'retired',requestTimestamp:5,requestWallTime:1.039,
   initiator:{type:'script',stack:{callFrames:[{functionName:'getJSON',url:asset},{functionName:'',url:asset}]}}};
  const retirement={requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId,frameId:frame.id,loaderId:'retired',
   replacementLoaderId:frame.loaderId,type:'Fetch',terminal:{method:'Tracing.ResourceFinish',requestTimestamp:5,timestamp:5.032,didFail:true,
    rendererPid:555,rendererTid:12,nativeRequestId:event.nativeRequestId}};
  const page={pendingByRequest:new Map([[request,'GET '+url]]),requestRecords:new Map([[request,actual]])};
  const displaced=new Map([[request,retirement]]);
  const documents=[document('retired',outcome==='other old actor'?'intruder':'old-actor',1000,1060),
   document('replacement',outcome==='other current actor'?'intruder':actor,1070,1115)];
  const state={creds:{UserId:actor},faults:{events:[event]},lifecycle:{documents}};
  const lastObservation={at:1120,userId:actor,nativeCurrentUser:{status:200,returnedUserId:actor},snapshot:{at:1119,userId:actor,url:documentUrl}};
  if(outcome==='other GUID')retirement.requestGuid='request@other';
  if(outcome==='other frame')retirement.frameId='subframe';
  if(outcome==='wrong replacement')retirement.replacementLoaderId='unrelated';
  if(outcome==='not cancelled')retirement.terminal.didFail=false;
  if(outcome==='late terminal')retirement.terminal.timestamp=5.082;
  if(outcome==='other caller')native.initiator.stack.callFrames[0].url=base+'web/stock.js';
  if(outcome==='another pending fault')state.faults.events.push({id:2});
  if(outcome==='another pending request')page.pendingByRequest.set({},'GET fixture');
  const calls=[],times=[1121,23061,23130];
  const resource={samples:[{phase:39,status:'unmatched',reason:'native work pending'}],async checkpoint(seenPage,seenState,phase){
   assert.equal(seenPage,page);assert.equal(seenState,state);assert.equal(phase,'retired-views-settled');assert.equal(event.completedAt,23055);
   calls.push('resource');const sample={phase,status:'sampled',document:['main','replacement',documentUrl,1070],userId:actor};
   this.samples.push(sample);return sample;
  }};
  await api.settleGeneratedSequence(page,state,resource,async()=>{
   calls.push('settle');event.completedAt=23055;event.deliveredAt=outcome==='wrong delivery'?1120:23055;
   const {id,kind,at,completedAt,deliveredAt}=event,faultEvents=[{id,kind,at,completedAt,deliveredAt}];
   if(outcome==='changed current loader')frame.loaderId='unrelated';
   return {startedAt:1122,finishedAt:23060,complete:true,faultEvents,pendingRequests:[],retiredDocumentRequests:[retirement]};
  },{nativeRequest:()=>native,currentMainFrame:()=>frame,displacedDocumentRequests:()=>displaced,lastObservation,base,now:()=>times.shift()});
  assert.deepEqual(calls,outcome==='settled'?['settle','resource']:['settle'],outcome);
  if(outcome==='settled')assert.deepEqual(resource.samples[1].retiredViewsSettlement,{
   requestId:event.nativeRequestId,pendingAt:1121,settleStartedAt:1122,settleFinishedAt:23060,sampleStartedAt:23061,
   sampleFinishedAt:23130,retirement});
 }
});
test('normal generated sequences are bit-exact and generic rule dimensions reconstruct independently for every route/kind',()=>{
 const {api,source}=loadProgram();assert.equal(typeof api.lifecycleFaultRule,'function');assert(source.includes('armLifecycleFault(state.faults,step.value,nativeRequest,base)'));const seen=new Set(),routes=['/Velvetfin/Settings','/DisplayPreferences/velvetfin','/(?:UserViews|Users/[^/]+/Views)','/Items\\?','/UserItems/Resume','/Shows/NextUp'],kinds=['status','network','malformed','empty','delay','reorder','reorder'];
 for(let value=0;value<100000;value++){const kind=value%7,route=Math.trunc(value/7)%6,start=1+Math.trunc(value/42)%3,times=1+Math.trunc(value/126)%3,actual=api.lifecycleFaultRule(value);assert.deepEqual(actual,{pattern:routes[route],kind:kinds[kind],ms:100+value%29901,status:503,startAt:start,times});seen.add([route,kind,start,times].join(':'));}assert.equal(seen.size,6*7*3*3);
 for(const bad of [-1,100000,1.5,true,NaN,Infinity])assert.throws(()=>api.lifecycleFaultRule(bad));
});

test('malformed Next Up only counts direct Velvetfin consumers and preserves the stock twin',async()=>{
 const {api}=loadProgram(),base='http://127.0.0.1:8197/',faults=new Faults({}),requests=new Map();
 const frame=(functionName,url=base+'web/velvetfin/velvetfin.js?v=42')=>({functionName,url});
 const owned=[frame('getJSON'),frame('readContinueSources')];
 // 541 is Seed 4's actual malformed Next Up fault, and 583 uses ordinal 2.
 const rule=api.armLifecycleFault(faults,583,id=>requests.get(id),base);
 const make=(frames,{method='GET',endpoint='/Shows/NextUp?userId=fixture&Limit=40&Fields=Overview',change}={})=>{
  const intercepted=route(endpoint,method),request=intercepted.request(),id=requestIdOfRequest(request);
  if(frames)requests.set(id,{requestId:id,url:request.url(),method,initiator:{type:'script',stack:{callFrames:frames}},...change});
  return intercepted;
 };
 const stock=()=>make([frame('getNextUp',base+'web/jellyfin.js')],{endpoint:'/Shows/NextUp?userId=fixture&limit=40&fields=Overview'});
 for(const skipped of [
  stock(),make([owned[0]]),make(owned.map(item=>({...item,url:'http://127.0.0.1:8198/web/velvetfin/velvetfin.js'}))),
  make(null),make(owned,{change:{url:base+'Shows/NextUp?userId=other'}}),make(owned,{change:{requestId:'unrelated'}}),
  make(owned,{method:'POST'}),make(owned,{endpoint:'/Other?path=/Shows/NextUp'}),
 ]){await faults.dispatch(skipped);assert.deepEqual(skipped.outcomes,['native']);}
 assert.equal(rule.calls,0);
 const interleaved=[make(owned),stock(),make(owned),stock(),make(owned),make(owned),stock()];
 for(const intercepted of interleaved)await faults.dispatch(intercepted);
 assert.deepEqual(interleaved.map(intercepted=>intercepted.outcomes[0]),['native','native',200,'native',200,'native','native']);
 assert.deepEqual(faults.events.map(event=>[event.matchingCall,event.burstIndex]),[[2,1],[3,2]]);
 assert.deepEqual(interleaved.filter(intercepted=>intercepted.fulfilled.length).map(intercepted=>intercepted.fulfilled[0].body),['{"truncated":','{"truncated":']);
 const status=new Faults({});
 const statusRule=api.armLifecycleFault(status,539,id=>requests.get(id),base);
 const native=stock();await status.dispatch(native);assert.deepEqual(native.outcomes,['native']);
 assert.equal(statusRule.calls,0,'a status fault must preserve the same stock twin as a malformed fault');
 const ownedStatus=make(owned);await status.dispatch(ownedStatus);assert.deepEqual(ownedStatus.outcomes,[503]);
 assert.equal(status.events[0].nativeRequestId,requestIdOfRequest(ownedStatus.request()));
});

test('seeded empty Next Up keeps three zero-body responses on the owned read',async()=>{
 const {api}=loadProgram(),base='http://127.0.0.1:8197/',faults=new Faults({}),requests=new Map();
 const rule=api.armLifecycleFault(faults,33218,id=>requests.get(id),base);
 assert.deepEqual([rule.kind,rule.startAt,rule.times,rule.ms],['empty',2,3,3417]);
 const dispatch=async owns=>{
  const r=route('/Shows/NextUp?userId=viewer'),request=r.request(),id=requestIdOfRequest(request);
  const asset=base+'web/'+(owns?'velvetfin/velvetfin.js':'native-next-up.js');
  const frames=(owns?['getJSON','readContinueSources']:['queryFn']).map(functionName=>({functionName,url:asset}));
  requests.set(id,{requestId:id,url:request.url(),method:'GET',initiator:{type:'script',stack:{callFrames:frames}}});
  await faults.dispatch(r);
  return r;
 };
 for(let index=0;index<2;index++)assert.deepEqual((await dispatch(false)).outcomes,['native']);
 assert.equal(rule.calls,0);
 for(const expected of ['native',200,200,200,'native']){
  assert.deepEqual((await dispatch(false)).outcomes,['native']);
  const owned=await dispatch(true);
  assert.deepEqual(owned.outcomes,[expected]);
  if(expected===200)assert.equal(owned.fulfilled[0].body,'');
 }
 assert.deepEqual(faults.events.map(event=>[event.matchingCall,event.burstIndex,event.plannedDelayMs]),
  [[2,1,3417],[3,2,3417],[4,3,3417]]);
});

test('Seed 32 malformed Resume counts only direct Velvetfin requests and protects stock Resume',async()=>{
 const {api}=loadProgram(),base='http://127.0.0.1:8197/',faults=new Faults({}),requests=new Map();
 const rule=api.armLifecycleFault(faults,82518,id=>requests.get(id),base);
 assert.deepEqual([rule.kind,rule.startAt,rule.times],['malformed',3,1]);
 const dispatch=async ({stock=false,media='Video',asyncOnly=false}={})=>{
  const intercepted=route('/UserItems/Resume?MediaTypes='+media+'&Limit=40'),request=intercepted.request(),id=requestIdOfRequest(request);
  const direct=['getJSON','readContinueSources','continueWatching'].map(functionName=>({functionName,url:base+'web/velvetfin/velvetfin.js?v=42'}));
  const native=[{functionName:'getResumeItems',url:base+'web/node_modules.axios.bundle.js'}];
  const stack={callFrames:stock||asyncOnly?native:direct,...(asyncOnly?{parent:{callFrames:direct}}:{})};
  requests.set(id,{requestId:id,url:request.url(),method:'GET',initiator:{type:'script',stack}});
  await faults.dispatch(intercepted);
  return intercepted;
 };
 for(const media of ['Video','Audio','Book'])assert.deepEqual((await dispatch({stock:true,media})).outcomes,['native']);
 assert.deepEqual((await dispatch({asyncOnly:true})).outcomes,['native']);
 assert.equal(rule.calls,0);
 for(const expected of ['native','native',200,'native']){
  const intercepted=await dispatch();assert.deepEqual(intercepted.outcomes,[expected]);
  if(expected===200)assert.equal(intercepted.fulfilled[0].body,'{"truncated":');
 }
 assert.deepEqual(faults.events.map(event=>[event.matchingCall,event.burstIndex]),[[3,1]]);
});

for(const mount of ['', 'jellyfin/'])test('seeded continuation and User Views faults leave native twin requests alone at /'+mount,async t=>{
 const base='http://127.0.0.1:8197/'+mount,{api}=loadProgram(base);
 for(const [value,endpoint,kind,names,delay,startAt,times] of [
  [58500,'/Shows/NextUp','network',['getJSON','continueWatching'],28699,1,3],
  [7802,'/UserItems/Resume','delay',['getJSON','readContinueSources'],7902,3,2],
  [9993,'/Shows/NextUp','delay',['getJSON','readContinueSources'],10093,1,2],
  [72142,'/UserItems/Resume','status',['getJSON','readContinueSources'],12440,2,3],
  [35,'/Shows/NextUp','status',['getJSON','readContinueSources'],135,1,1],
  [85672,'/UserItems/Resume','reorder',['getJSON','readContinueSources'],25970,3,2],
  [25870,'/Shows/NextUp','reorder',['getJSON','readContinueSources'],25970,1,2],
  [52057,'/UserViews','reorder',['getJSON',''],22256,1,3],
  [36680,'/UserViews','status',['getJSON',''],6879,1,1],
  [63478,'/UserViews','malformed',['getJSON',''],3776,3,3],
  [71585,'/UserViews','empty',['getJSON',''],11883,1,2],
  [38910,'/UserViews','delay',['getJSON',''],9109,3,3],
  [15,'/UserViews','network',['getJSON',''],115,1,1],
 ]){
  await t.test(`${endpoint} ${kind} ${value}`,async()=>{
  const faults=new Faults({}),requests=new Map(),assetPath=new URL('web/velvetfin/velvetfin.js',base).pathname;
  const rule=api.armLifecycleFault(faults,value,id=>requests.get(id),base);
  assert.deepEqual([rule.kind,rule.startAt,rule.times,rule.ms],[kind,startAt,times,delay]);
  if(['delay','reorder'].includes(kind))rule.ms=1;
  const request=({callers=names,source=new URL('web/velvetfin/velvetfin.js',base).href,method='GET',target=endpoint,asyncOnly=false,nativeEdit}={})=>{
   const targetPath=new URL(target.slice(1),base).pathname;
   const intercepted=route(targetPath+'?userId=viewer',method),original=intercepted.request(),id=requestIdOfRequest(original);
   const frames=callers.map(functionName=>({url:source+'?v=42',functionName}));
   const stack=asyncOnly?{callFrames:[{functionName:'queryFn',url:base+'web/hometab.chunk.js'}],parent:{callFrames:frames}}:{callFrames:frames};
   const native={requestId:id,url:original.url(),method,initiator:{type:'script',stack}};
   nativeEdit?.(native);
   requests.set(id,native);
   return intercepted;
  };
  for(const stock of [
   request({source:base+'web/node_modules.%40jellyfin.sdk.bundle.js'}),
   request({source:base+'web/hometab.chunk.js',callers:['queryFn']}),
   request({asyncOnly:true}),
   request({source:'http://127.0.0.1:8198'+assetPath}),
   request({source:new URL('web/velvetfin/velvetfin.js',base).href+'#foreign'}),
   request({callers:[names[0]]}),
   request({method:'POST'}),
   request({target:'/other/'+endpoint.slice(1)}),
   request({nativeEdit:native=>{native.requestId='another-native-request';}}),
   request({nativeEdit:native=>{native.url=native.url.replace('userId=viewer','userId=another-actor');}}),
   request({nativeEdit:native=>{native.method='POST';}}),
   request({nativeEdit:native=>{native.initiator.type='parser';}}),
  ]){
   await faults.dispatch(stock);
   assert.deepEqual(stock.outcomes,['native'],kind);
   assert.equal(rule.calls,0,'an unrelated native request must not consume a burst ordinal');
  }
  assert.equal(rule.calls,0);
  for(let call=1;call<rule.startAt;call++){
   const beforeBurst=request();await faults.dispatch(beforeBurst);assert.deepEqual(beforeBurst.outcomes,['native']);
  }
  let responseReads=0;
  for(let hit=0;hit<times;hit++){
   const exact=request();
   exact.fetch=async()=>{responseReads++;return{status:()=>200,json:async()=>({Items:[{Id:'actual'}]})};};
   await faults.dispatch(exact);
   assert.deepEqual(exact.outcomes,kind==='network'?['failed']:kind==='delay'?['native']:kind==='status'?[503]:[200]);
   if(kind==='malformed')assert.equal(exact.fulfilled[0].body,'{"truncated":');
   if(kind==='empty')assert.equal(exact.fulfilled[0].body,'');
  }
  assert.equal(responseReads,kind==='reorder'?times:0);
  if(kind==='status'){
   assert.equal(faults.events[0].plannedDelayMs,delay);
   assert.deepEqual(faults.events.map(event=>[event.injected,event.status]),Array.from({length:times},()=>[true,503]));
  }
  assert.deepEqual(faults.events.map(event=>[event.kind,event.matchingCall,event.burstIndex,event.plannedStartAt,event.plannedTimes]),
   Array.from({length:times},(_,i)=>[kind,startAt+i,i+1,startAt,times]));
  const afterBurst=request();await faults.dispatch(afterBurst);assert.deepEqual(afterBurst.outcomes,['native']);
  assert.equal(rule.hits,times);
  });
 }
});

test('only the exact injected library list 503 accounts for the corresponding Velvetfin warning',async()=>{
 const base='http://127.0.0.1:8197/',{api}=loadProgram(base),asset=base+'web/velvetfin/velvetfin.js?v=42';
 const injected=route('/UserViews?userId=viewer'),request=injected.request(),id=requestIdOfRequest(request);
 const faults=new Faults({});
 api.armLifecycleFault(faults,36680,()=>({requestId:id,url:request.url(),method:'GET',
  initiator:{type:'script',stack:{callFrames:[{url:asset,functionName:'getJSON'},{url:asset,functionName:''}]}}}),base);
 await faults.dispatch(injected);
 const f=faults.events[0],message='[Velvetfin] library list unavailable; feeds wait until retry';
 const responseSummary={type:'basic',details:undefined,fatal:undefined,reason:undefined,error:undefined};
 const row={url:asset,at:f.completedAt+5,type:'warning',text:message+' Response',arguments:[message,responseSummary]};
 const actual={method:'GET',status:503,url:f.url,requestGuid:f.requestGuid,nativeRequestId:f.nativeRequestId};
 const state={lifecycle:{},faults,allowed:new Set(),creds:{UserId:'viewer'},requestStart:0,consoleStart:0,responseStart:0};
 const page={requests:[actual],badResponses:[],console:[row],captureInitiators:async()=>{},
  evaluate:async()=>({roots:1,heroes:0,panels:0,rowKeys:[],ids:[],unhandled:[],width:100,scrollWidth:100})};
 await api.invariants(page,state);
 for(const change of [
  p=>p.console[0].url=base+'web/stock.js',
  p=>p.console[0].text+=' unexpectedly',
  p=>p.console[0].arguments[1].type='cors',
  p=>p.console[0].arguments[1].fatal=true,
  p=>p.console[0].at=f.at-1,
  p=>p.console.push({...p.console[0]}),
  p=>p.requests[0].nativeRequestId='unrelated',
 ]){
  const candidate={...page,requests:structuredClone(page.requests),console:structuredClone(page.console)};
  change(candidate);
  await assert.rejects(api.invariants(candidate,state),/unexpected console/);
 }
});

async function networkViewsWarningFixture(clock,{count=1,warningCount=count}={}){
 const {EventEmitter}=require('node:events'),{Page}=require('../../plugin/tools/rig/e2e/playwright');
 const base='http://127.0.0.1:8197/',{api}=loadProgram(base),asset=base+'web/velvetfin/velvetfin.js?v=42',
  apiAsset=base+'web/node_modules.jellyfin-apiclient.bundle.js?native',prefix='[Velvetfin] library list unavailable; feeds wait until retry';
 const raw=new EventEmitter(),page=new Page(raw,{},[]);page.rigEnvironment={engine:'chromium'};
 page.evaluate=async()=>({roots:1,heroes:0,panels:0,rowKeys:[],ids:[],unhandled:[],width:100,scrollWidth:100});
 const native=new Map(),faults=new Faults({}),rule=api.armLifecycleFault(faults,15,id=>native.get(id),base);rule.times=count;
 const warnings=[];
 for(let index=0;index<count;index++){
  clock.now=1000+index*160;
  const intercepted=route('/UserViews?userId=viewer'),request=intercepted.request(),id=requestIdOfRequest(request);
  request.resourceType=()=> 'fetch';request.failure=()=>({errorText:'net::ERR_FAILED'});
  const names=['window.fetch','k','value','value','getJSON',''],urls=['velvetfin-test-instrumentation://metrics/init.js',apiAsset,apiAsset,apiAsset,asset,asset];
  const frames=names.map((functionName,i)=>({functionName,url:urls[i],lineNumber:i,columnNumber:10+i}));
  const protocol={requestId:id,url:request.url(),method:'GET',frameId:'main',loaderId:'loaded',requestTimestamp:clock.now/1000,
   requestWallTime:clock.now/1000,initiator:{type:'script',stack:{callFrames:frames}}};
  native.set(id,protocol);raw.emit('request',request);await faults.dispatch(intercepted);
  clock.now+=19;raw.emit('requestfailed',request);
  raw.emit('console',{type:()=> 'error',text:()=> 'Failed to load resource: net::ERR_FAILED',location:()=>({url:request.url()}),args:()=>[]});
  if(index<warningCount){
   const labels=['window.fetch','k','e.value','e.value','Object.getJSON'];
   const lines=frames.map((f,i)=>'    at '+(i===5?'':labels[i]+' (')+f.url+':'+(f.lineNumber+1)+':'+(f.columnNumber+1)+(i===5?'':')'));
   const error=new TypeError('Failed to fetch');error.stack=['TypeError: Failed to fetch',...lines,
    '    at async Object.feedViews ('+asset+':80:2)','    at async readLibraryReadiness ('+asset+':90:3)'].join('\n');
   raw.emit('console',{type:()=> 'warning',text:()=>prefix+' '+error.stack,location:()=>({url:asset}),
    args:()=>[prefix,error].map(value=>({evaluate:async fn=>fn(value)}))});
   warnings.push(page.console.at(-1));
  }
  clock.now++;
  protocol.loadingFailure={event:'Network.loadingFailed',requestId:id,timestamp:clock.now/1000,at:clock.now,type:'Fetch',errorText:'net::ERR_FAILED',canceled:false};
 }
 await page.flushConsoleArguments();
 const state={lifecycle:{},faults,allowed:new Set(),creds:{UserId:'viewer'},requestStart:0,consoleStart:0,responseStart:0};
 return{api,page,state,native,warnings,asset,check:()=>api.invariants(page,state,id=>native.get(id))};
}

test('terminal Home recovery consumes only the exact current-document owned UserViews failure',async t=>{
 const clock={now:1000};t.mock.method(Date,'now',()=>clock.now);
 const document=['main','loaded','http://127.0.0.1:8197/web/#/home',900];
 const proof=f=>f.api.terminalUserViewsFailure(f.page,f.state,id=>f.native.get(id),document,1400,1420);
 const good=await networkViewsWarningFixture(clock);
 assert.deepEqual(proof(good),{faultIndex:0,warningIndex:1});
 const burst=await networkViewsWarningFixture(clock,{count:2});
 [...burst.native.values()][0].loaderId='retired';
 assert.equal(burst.state.faults.events[0].id,burst.state.faults.events[1].id);
 assert.notEqual(burst.state.faults.events[0].requestGuid,burst.state.faults.events[1].requestGuid);
 assert.deepEqual(proof(burst),{faultIndex:1,warningIndex:3});
 for(const count of [2,3]){
  const sameDocument=await networkViewsWarningFixture(clock,{count});
  assert.deepEqual(proof(sameDocument),{faultIndex:count-1,warningIndex:count*2-1},'the latest independently forced burst warning owns the starting error');
 }
 for(const mutate of [
  f=>f.state.creds.UserId='another',
  f=>[...f.native.values()][0].frameId='other',
  f=>[...f.native.values()][0].loaderId='retired',
  f=>f.state.faults.events[0].at=899,
  f=>f.state.faults.events[0].completedAt=1401,
  f=>[...f.native.values()][0].loadingFailure.at=1401,
  f=>f.warnings[0].at=1401,
  f=>f.page.console.push(structuredClone(f.warnings[0])),
  f=>f.page.console.push({...f.page.console.find(row=>row.type==='error')}),
  f=>f.page.requests[0].requestGuid='wrong',
  f=>[...f.native.values()][0].initiator.stack.callFrames[4].functionName='native',
 ]){
  const candidate=await networkViewsWarningFixture(clock);mutate(candidate);
  assert.equal(proof(candidate),undefined,'a foreign, incomplete or ambiguous fault cannot authorize recovery');
 }
});

test('owned UserViews network warnings bind actual Page failures and uniquely resolved native terminals',async t=>{
 const clock={now:1000};t.mock.method(Date,'now',()=>clock.now);
 for(const options of [{count:1},{count:2,warningCount:1},{count:3}]){
  const f=await networkViewsWarningFixture(clock,options);
  await f.check();
 }
});

test('owned UserViews network warnings reject unrelated errors, identities and ambiguous terminal pairs',async t=>{
 const clock={now:1000};t.mock.method(Date,'now',()=>clock.now);
 for(const mutate of [
  f=>f.warnings[0].url=f.asset+'-other',
  f=>{const row=f.warnings[0];row.arguments[1].stack=row.arguments[1].stack.replace('Object.getJSON','nativeViews');row.text=row.text.replace('Object.getJSON','nativeViews');},
  f=>f.warnings[0].arguments[1].message='other error',
  f=>f.warnings[0].at=999,
  f=>f.page.console.push(structuredClone(f.warnings[0])),
  f=>f.page.failedRequests.push({...f.page.failedRequests[0]}),
  f=>f.page.requests[0].requestGuid='other',
  f=>f.page.requests[0].status=200,
  f=>[...f.native.values()][0].loadingFailure.canceled=true,
  f=>[...f.native.values()][0].loadingFailure.requestId='other',
  f=>[...f.native.values()][0].loaderId='',
  f=>[...f.native.values()][0].initiator.stack.callFrames[4].url='http://127.0.0.1:8197/web/stock.js',
  f=>[...f.native.values()][0].initiator.stack.callFrames.push({functionName:'extra',url:f.asset,lineNumber:1,columnNumber:1}),
 ]){
  const f=await networkViewsWarningFixture(clock);mutate(f);
  await assert.rejects(f.check(),/unexpected console/);
 }
 const ambiguous=await networkViewsWarningFixture(clock,{count:2,warningCount:1});
 ambiguous.page.console.push({...ambiguous.page.console.findLast(row=>row.type==='error')});
 await assert.rejects(ambiguous.check(),/unexpected console/);
});

test('owned UserViews network warnings require the exact current or previously captured actor query',async t=>{
 const clock={now:1000};t.mock.method(Date,'now',()=>clock.now);
 const previous=await networkViewsWarningFixture(clock);
 previous.state.creds.UserId='another-actor';
 previous.page.requests.unshift({method:'GET',url:'http://127.0.0.1:8197/Users/viewer',status:200,at:900});
 previous.state.requestStart=previous.page.requests.length;
 await previous.check();
 for(const query of ['userId=foreign','userId=viewer&userId=viewer','userId=viewer&client=velvetfin','UserId=viewer','userId=']){
  const f=await networkViewsWarningFixture(clock);
  const old=f.state.faults.events[0].url;
  const url=old.split('?')[0]+'?'+query;
  const records=[f.state.faults.events[0],...f.native.values(),...f.page.requests,...f.page.failedRequests,...f.page.console];
  for(const row of records){
   if(row.url===old)row.url=url;
  }
  f.state.requestStart=f.page.requests.length;
  await assert.rejects(f.check(),/unexpected console/);
 }
 for(const mutate of [
  f=>f.page.requests.shift(),
  f=>f.page.requests[0].url='http://foreign.invalid/Users/viewer',
  f=>f.page.requests[0].at=1001,
  f=>f.page.requests[0].status=401,
 ]){
  const f=await networkViewsWarningFixture(clock);
  f.state.creds.UserId='another-actor';
  f.page.requests.unshift({method:'GET',url:'http://127.0.0.1:8197/Users/viewer',status:200,at:900});
  mutate(f);
  f.state.requestStart=f.page.requests.length;
  await assert.rejects(f.check(),/unexpected console/);
 }
});

test('empty User Views replies account only for the exact Velvetfin parse diagnostic',async()=>{
 const base='http://127.0.0.1:8197/',{api}=loadProgram(base),asset=base+'web/velvetfin/velvetfin.js?v=42';
 const apiAsset=base+'web/node_modules.jellyfin-apiclient.bundle.js?native';
 const intercepted=route('/UserViews?userId=viewer'),request=intercepted.request(),id=requestIdOfRequest(request);
 const nativeRequest=()=>({requestId:id,url:request.url(),method:'GET',
  initiator:{type:'script',stack:{callFrames:[{url:apiAsset,functionName:'value'},{url:asset,functionName:'getJSON'},{url:asset,functionName:''}]}}});
 const faults=new Faults({});
 api.armLifecycleFault(faults,71585,nativeRequest,base);
 await faults.dispatch(intercepted);
 const event=faults.events[0],prefix='[Velvetfin] library list unavailable; feeds wait until retry';
 const message="Failed to execute 'json' on 'Response': Unexpected end of JSON input";
 const frames=`\n    at ${apiAsset}:2:14844\n    at async Object.feedViews (${asset}:13489:51)\n    at async readLibraryReadiness (${asset}:13834:7)`;
 const stack='SyntaxError: Unexpected end of JSON input'+frames;
 const warning={url:asset,at:event.completedAt+5,type:'warning',text:prefix+' SyntaxError: '+message+frames};
 const actual={method:'GET',status:200,url:event.url,requestGuid:event.requestGuid,nativeRequestId:event.nativeRequestId};
 const state={lifecycle:{},faults,allowed:new Set(),creds:{UserId:'viewer'},requestStart:0,consoleStart:0,responseStart:0};
 const page={requests:[actual],badResponses:[],console:[warning],captureInitiators:async()=>{},
  async flushConsoleArguments(){warning.arguments=[prefix,{message,stack}];},
  evaluate:async()=>({roots:1,heroes:0,panels:0,rowKeys:[],ids:[],unhandled:[],width:100,scrollWidth:100})};
 await api.invariants(page,state,nativeRequest);
 for(const change of [
  (p,f)=>f.bodySha256='a'.repeat(64),
  (p,f)=>p.console[0].at=f.at-1,
  p=>p.console[0].url=asset+'-different',
  p=>p.console[0].arguments[1].stack+=' extra',
  p=>{p.console[0].text=p.console[0].text.replace(apiAsset,apiAsset+'-wrong');p.console[0].arguments[1].stack=p.console[0].arguments[1].stack.replace(apiAsset,apiAsset+'-wrong');},
  p=>{p.console[0].text=p.console[0].text.replace('Object.feedViews','nativeViews');p.console[0].arguments[1].stack=p.console[0].arguments[1].stack.replace('Object.feedViews','nativeViews');},
  p=>p.console.push({...p.console[0]}),
  p=>p.requests[0].nativeRequestId='unrelated',
 ]){
  const candidate={...page,requests:structuredClone(page.requests),console:structuredClone(page.console)};
  const changed={...event};change(candidate,changed);
  await assert.rejects(api.invariants(candidate,{...state,faults:{events:[changed]}},nativeRequest),/unexpected console/);
 }
 await assert.rejects(api.invariants(page,state,()=>undefined),/unexpected console/);
});

function sharedBrowseFixture(defect){
 const fixture={actor:'actor',parents:{Movies:'visible-parent','Hidden Movies':'hidden-parent'},hiddenLibrary:'hidden-parent',
  sharedId:'shared',visibleOnlyId:'visible',hiddenOnlyId:'private'};
 const current=defect==='restricted'?'restricted':'actor',state={creds:{UserId:current,AccessToken:'fixture-token'}},actions=[];
 const ids=defect==='shared-missing'?['visible']:defect==='visible-missing'?['shared']:defect==='private-exposed'?['visible','shared','private']:['visible','shared'];
 const page={raw:{locator(selector){assert.match(selector,/data-row="latestMovies".*\.mqh-more:visible/);return{async click(){actions.push('click');}};}},
  async evaluate(){actions.push('sample');return{userId:defect==='wrong-renderer'?'foreign':current,url:'http://fixture/web/#/home',visible:defect!=='hidden-feed',ids};}};
 const deps={base:'http://fixture/',now:()=>10,async home(actual){assert.equal(actual,page);actions.push('home');},
  async paginateBrowse(actual){assert.equal(actual,page.raw);actions.push('paginate');return{key:'latestMovies',cards:ids.length,done:defect!=='unfinished'};},
  async apiGet(_base,creds,route){
   assert.equal(creds,state.creds);
   const endpoint=new URL(route,'http://fixture'),parent=endpoint.searchParams.get('ParentId');
   if(endpoint.pathname==='/Users/'+current)return{Id:defect==='wrong-native'?'foreign':current};
   if(endpoint.pathname.endsWith('/Views'))return{Items:[
    {Id:'visible-parent',Name:'Movies',CollectionType:'movies'},
    ...(current==='restricted'?[]:[{Id:'hidden-parent',Name:'Hidden Movies',CollectionType:'movies'}])]};
   if(endpoint.pathname==='/Velvetfin/Settings')return{defaultHidden:['hidden-parent']};
   assert.equal(endpoint.searchParams.get('userId'),current);
   if(endpoint.pathname.startsWith('/DisplayPreferences/'))return{CustomPrefs:{libsCustom:'1',libsHidden:defect==='wrong-policy'?'visible-parent':'hidden-parent'}};
   assert.equal(endpoint.pathname,'/Items');
   const items=parent==='visible-parent'?['visible','shared']:parent==='hidden-parent'?
    ['private',defect==='wrong-parent-id'?'same-name-distinct':'shared']:['visible','private','shared'];
   return {Items:items.map(Id=>({Id,Type:'Movie',Name:'same-name'})),TotalRecordCount:items.length};
  }};
 return {page,state,fixture,deps,actions};
}

test('opt-in shared witness proves current native parents and positive complete Latest Movies Browse membership',async()=>{
 const {api}=loadProgram(),run=({page,state,fixture,deps})=>api.sharedBrowseWitness(page,state,fixture,deps);
 const good=sharedBrowseFixture(),result=await run(good);
 assert.equal(result.status,'passed');
 assert.deepEqual(good.actions,['home','click','paginate','sample']);
 assert.deepEqual(result.feed.ids,['visible','shared']);
 assert.deepEqual(result.reads.filter(read=>read.parent).map(({parent,controls})=>[parent,controls]),[
  ['hiddenparent',['private','shared']],['visibleparent',['visible','shared']]]);
 assert(!JSON.stringify(result).includes('fixture-token'));
 const restricted=sharedBrowseFixture('restricted');
 assert.equal((await run(restricted)).status,'inapplicable');
 assert.deepEqual(restricted.actions,[]);
 for(const [defect,message] of [
  ['shared-missing',/omitted the shared/],['visible-missing',/omitted the visible-only/],['private-exposed',/exposed the hidden-only/],
  ['wrong-renderer',/renderer actor changed/],['wrong-native',/native actor changed/],['wrong-parent-id',/parent controls disagree/],
  ['wrong-policy',/fixture actor lost/],['hidden-feed',/complete Latest Movies/],['unfinished',/complete Latest Movies/],
 ])await assert.rejects(run(sharedBrowseFixture(defect)),message,defect);
});
