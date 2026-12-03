'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const lifecycle=require('../../plugin/tools/rig/e2e/lifecycle');
const BASE='http://127.0.0.1:8197/web/',UID='a'.repeat(32);
function lifecycleWithClock(clock,sleep){
 const module={exports:{}},source=fs.readFileSync(require.resolve('../../plugin/tools/rig/e2e/lifecycle'),'utf8');
 const load=name=>name==='./playwright'&&sleep?{sleep}:require(require.resolve('../../plugin/tools/rig/e2e/'+name.slice(2)));
 vm.runInNewContext('(function(require,module,exports){'+source+'\n})',{Date:clock,URL,console})(load,module,module.exports);
 return module.exports;
}
function fixture({changed=false,engine='chromium',clock=Date,performanceOffset=0,rootEvents=[]}={}){
 let origin=clock.now()-100,loader='owned-loader',fragment='#/home',calls=0,evaluations=0;
 const commands=[],session={async send(method,params){commands.push({method,params});calls++;return{frameTree:{frame:{id:'owned-frame',loaderId:changed&&calls%2===0?'different-loader':loader,url:BASE,urlFragment:fragment}}};}};
 const page={rigEnvironment:{engine},raw:{once(){}},context:{async newCDPSession(){return session;}},async evaluate(fn){evaluations++;const window={};window.top=window;window.__vfLifecycle={documentStartedAt:origin,events:rootEvents,snapshots:[]};window.__vfLifecycleSnapshot=()=>({at:clock.now(),url:BASE+fragment,userId:UID,roots:[{id:1,visible:true,hero:1,errorRows:0,rows:{recent:[]}}]});return vm.runInNewContext('('+fn.toString()+')()',{window,performance:{timeOrigin:origin,now:()=>clock.now()-origin+performanceOffset},location:{href:BASE+fragment},Date:clock});}};
 return{page,commands,session,get evaluations(){return evaluations;},navigate(value){fragment=value;},reload(){origin++;loader='new-loader';},get origin(){return origin;}};
}
test('an account switch waits for its exact planned preference reorder before asserting the first Home root',async()=>{
 const since=1000,upstream=1030,planned=23470,delivery=upstream+planned;
 const base=new URL('../',BASE).href;
 const url=base+'DisplayPreferences/velvetfin?userId='+UID+'&client=velvetfin';
 for(const {name,edit=()=>{},terminal=true,mounts=1,pass=true,waits=true} of [
  {name:'owned response'},{name:'wrong actor',edit:e=>{e.requestedUserId='b'.repeat(32);},pass:false,waits:false},
  {name:'wrong browser request',edit:e=>{e.nativeRequestId='different';},pass:false,waits:false},
  {name:'stale response',edit:e=>{e.at=since-1;},pass:false,waits:false},
  {name:'no terminal',terminal:false,pass:false},{name:'duplicate roots',mounts:2,pass:false},
 ]){
  let now=since;
  class Clock extends Date{static now(){return now;}}
  const rootEvents=[],f=fixture({clock:Clock,rootEvents});
  const read={url,requestedAt:1020,pending:true,readable:false};
  const request={url,method:'GET',at:1020,requestGuid:'browser',nativeRequestId:'native',preferenceRead:read};
  f.page.requests=[request];
  const event={url,method:'GET',kind:'reorder',at:1020,requestGuid:'browser',nativeRequestId:'native',
   requestedUserId:UID,responseReceivedAt:upstream,responseStatus:200,plannedDelayMs:planned};
  edit(event);
  const observer=lifecycleWithClock(Clock,async ms=>{
   now+=ms;
   if(terminal&&now>=delivery&&read.pending){
    event.deliveredAt=delivery;
    request.status=200;
    Object.assign(read,{pending:false,readable:true,status:200,completedAt:delivery+1});
    for(let index=0;index<mounts;index++)rootEvents.push({kind:'root-connected',at:delivery+2+index,userId:UID});
   }
  });
  const observation=new observer.Observation();
  await observation.initial(f.page,UID,since,'account-switch',{base,faults:{events:[event]}});
  assert.equal(observation.checks[0].passed,pass,name);
  assert.equal(now>=delivery,waits,name);
  if(pass)assert.equal(observation.checks[0].actual.roots[0].at,delivery+2);
 }
});
test('Seed67 account switch waits for its exact native preference delay and same-document Home mount',async()=>{
 const since=1000,start=1200,due=start+1875,base=new URL('../',BASE).href;
 const url=base+'DisplayPreferences/velvetfin?userId='+UID+'&client=velvetfin';
 for(const mode of ['owned delay','other actor','other client','other browser ID','other frame','other loader','stale request','ambiguous','old duplicate GUID','old duplicate native ID',
  'not pending','HTTP error','unreadable','response error','native error','no completion','no delay receipt','bad response clock',
  'early completion','late mount','duplicate roots','changed actor','changed loader','changed route']){
  let now=since,mounted=false;
  class Clock extends Date{static now(){return now;}}
  const events=[],f=fixture({clock:Clock,rootEvents:events}),raw={};
  const response={url,requestedAt:start,pending:true,readable:false};
  const request={url,method:'GET',at:start,requestGuid:'browser',nativeRequestId:'native',preferenceRead:response};
  const fault={url,method:'GET',kind:'delay',at:start,requestGuid:'browser',nativeRequestId:'native',plannedDelayMs:1875};
  const protocol={url,method:'GET',requestId:'native',frameId:'owned-frame',loaderId:'owned-loader'};
  const previous={...request,at:since-100,requestGuid:'previous-browser',nativeRequestId:'previous-native',status:200,
   preferenceRead:{...response,requestedAt:since-100,pending:false,readable:true,status:200,completedAt:since-90}};
  f.page.requests=[previous,request];f.page.pendingByRequest=new Map([[raw,'GET '+url]]);f.page.requestRecords=new WeakMap([[raw,request]]);
  const evaluate=f.page.evaluate;
  f.page.evaluate=async fn=>{const log=await evaluate(fn);if(mode==='changed actor'&&now>2400)log.current.userId='b'.repeat(32);return log;};
  if(mode==='other actor')fault.url=url.replace(UID,'b'.repeat(32));
  if(mode==='other client')fault.url=url.replace('client=velvetfin','client=other');
  if(mode==='other browser ID')fault.requestGuid='unrelated';
  if(mode==='other frame')protocol.frameId='foreign';
  if(mode==='other loader')protocol.loaderId='foreign';
  if(mode==='stale request')fault.at=since-1;
  if(mode==='ambiguous')f.page.requests.push({...request});
  if(mode==='old duplicate GUID')previous.requestGuid=request.requestGuid;
  if(mode==='old duplicate native ID')previous.nativeRequestId=request.nativeRequestId;
  if(mode==='not pending')f.page.pendingByRequest.clear();
  const observer=lifecycleWithClock(Clock,async ms=>{
   now+=ms;
   if(mode==='changed loader'&&now>2400)f.reload();
   if(mode==='changed route'&&now>2400)f.navigate('#/details');
   const releaseAt=mode==='early completion'?due-100:due;
   if(mode!=='no completion'&&now>=releaseAt&&response.pending){
    Object.assign(fault,{completedAt:releaseAt,delayElapsedMs:releaseAt-start});
    if(mode==='no delay receipt')delete fault.delayElapsedMs;
    if(mode==='native error')fault.error='native delay failed';
    request.status=mode==='HTTP error'?503:200;
    Object.assign(response,{pending:false,readable:mode!=='unreadable',status:request.status,completedAt:releaseAt+1});
    if(mode==='response error')response.error='invalid response';
    if(mode==='bad response clock')response.completedAt=due-1;
    f.page.pendingByRequest.clear();
   }
   const mountAt=mode==='late mount'?due+1401:due+25;
   if(!mounted&&now>=mountAt){
    mounted=true;
    events.push({kind:'root-connected',at:mountAt,userId:UID});
    if(mode==='duplicate roots')events.push({kind:'root-connected',at:mountAt+1,userId:UID});
   }
  });
  const observation=new observer.Observation();
  await observation.initial(f.page,UID,since,'account-switch',{base,faults:{events:[fault]},
   nativeRequest:id=>id==='native'?protocol:undefined,currentMainFrame:()=>({id:'owned-frame',loaderId:'owned-loader'})});
  const check=observation.checks[0];
  assert.equal(check.passed,mode==='owned delay',mode);
  if(mode==='owned delay'){
   assert.equal(check.actual.roots[0].at,due+25);
   assert.equal(check.actual.preferenceDelay.due,due);
   assert.equal(check.actual.preferenceDelay.deadline,due+1400);
   assert(now>=due+25&&now<=due+1400);
  }
  if(['other actor','other client','other browser ID','other frame','other loader','stale request','ambiguous','old duplicate GUID','old duplicate native ID','not pending'].includes(mode))
   assert.equal(now,since+1400,mode+' retains the ordinary initial observation');
  else assert(now<=due+1400,mode+' obeys the original finite render deadline');
 }
});
test('one DOM evaluation is bracketed by exact raw native frame replies and preserves the fragment',async()=>{
 const f=fixture(),log=await lifecycle.read(f.page);assert.equal(f.evaluations,1);assert.equal(f.commands.length,2);assert(f.commands.every(row=>row.method==='Page.getFrameTree'&&Object.keys(row.params||{}).length===0));
 const proof=log.nativeDocument;assert.equal(proof.schema,'native-document-observation/v3');assert.equal(proof.supported,true);assert.deepEqual(proof.errors,[]);assert.equal(proof.before.response.frameTree.frame.loaderId,'owned-loader');assert.equal(proof.after.response.frameTree.frame.loaderId,'owned-loader');assert.equal(proof.dom.timeOrigin,f.origin);assert.deepEqual(proof.dom.snapshot,log.current);assert.equal(proof.dom.url,BASE+'#/home');assert.equal(proof.dom.topLevel,true);
 assert(proof.before.finishedAt<=proof.dom.startedAt&&proof.dom.finishedAt<=proof.after.startedAt);
});
test('native document identity survives a 3 ms renderer wall-clock lead with both observations intact',async()=>{
 let nodeNow=1000;
 class NodeClock extends Date{static now(){return nodeNow;}}
 class RendererClock extends Date{static now(){return 1005;}}
 const f=fixture({clock:RendererClock}),evaluate=f.page.evaluate,observer=lifecycleWithClock(NodeClock);
 f.page.evaluate=async fn=>{const sample=await evaluate(fn);nodeNow+=2;return sample;};
 const log=await observer.read(f.page),proof=log.nativeDocument,dom=proof.dom;
 assert.equal(log.current.at-dom.finishedAt,3);
 assert.equal(proof.before.finishedAt,dom.startedAt);
 assert.equal(proof.after.startedAt,dom.finishedAt);
 assert.equal(dom.browserStartedAt,log.current.at);
 assert.equal(dom.browserFinishedAt,log.current.at);
 assert.deepEqual(Array.from(observer.documentIdentity(log)||[]),['owned-frame','owned-loader',BASE+'#/home',f.origin]);
 const old=structuredClone(log);old.nativeDocument.schema='native-document-observation/v2';
 assert.equal(observer.documentIdentity(old),null,'historical v2 still requires its original cross-clock predicate');
 old.nativeDocument.dom.finishedAt+=3;old.nativeDocument.after.startedAt+=3;old.nativeDocument.after.finishedAt+=3;
 assert.deepEqual(Array.from(observer.documentIdentity(old)||[]),['owned-frame','owned-loader',BASE+'#/home',f.origin]);
});
test('a genuine browser wall-clock bracket survives a different monotonic clock epoch',async()=>{
 const f=fixture({performanceOffset:1000}),log=await lifecycle.read(f.page),proof=log.nativeDocument,dom=proof.dom;
 assert(Math.floor(dom.timeOrigin+dom.performanceStartedAt)>log.current.at);
 assert.deepEqual(lifecycle.documentIdentity(log),['owned-frame','owned-loader',BASE+'#/home',f.origin]);
 assert(dom.startedAt<=dom.browserStartedAt&&dom.browserStartedAt<=log.current.at&&
  log.current.at<=dom.browserFinishedAt&&dom.browserFinishedAt<=dom.finishedAt);
 const old=structuredClone(log);old.nativeDocument.schema='native-document-observation/v1';
 assert.equal(lifecycle.documentIdentity(old),null,'the historical proof still requires its original clock predicate');
 old.nativeDocument.dom.performanceStartedAt-=1000;old.nativeDocument.dom.performanceFinishedAt-=1000;
 delete old.nativeDocument.dom.browserStartedAt;delete old.nativeDocument.dom.browserFinishedAt;
 assert.deepEqual(lifecycle.documentIdentity(old),['owned-frame','owned-loader',BASE+'#/home',f.origin]);
});
test('same-URL loader change inside a native DOM read is explicitly unproven',async()=>{
 const f=fixture({changed:true}),log=await lifecycle.read(f.page);assert(log.nativeDocument.errors.length);assert.equal(log.nativeDocument.before.response.frameTree.frame.url,log.nativeDocument.after.response.frameTree.frame.url);assert.notEqual(log.nativeDocument.before.response.frameTree.frame.loaderId,log.nativeDocument.after.response.frameTree.frame.loaderId);
 assert.equal(log.nativeDocument.failureReason,'frame-bracket-mismatch');assert.equal(lifecycle.documentIdentity(log),null);
});
test('native document failures classify the existing command, frame, alias and clock checks',async()=>{
 const cases=[
  ['before-command',f=>{const send=f.session.send;let calls=0;f.session.send=(...args)=>{if(++calls===1)throw Error('private protocol detail');return send(...args);};}],
  ['after-command',f=>{const send=f.session.send;let calls=0;f.session.send=(...args)=>{if(++calls===2)throw Error('private protocol detail');return send(...args);};}],
  ['frame-shape',f=>{const send=f.session.send;f.session.send=async(...args)=>{const reply=await send(...args);delete reply.frameTree.frame.loaderId;return reply;};}],
  ['dom-alias',f=>{const evaluate=f.page.evaluate;f.page.evaluate=async fn=>{const sample=await evaluate(fn);sample.documentSample.topLevel=false;return sample;};}],
  ['clock-bracket',f=>{const evaluate=f.page.evaluate;f.page.evaluate=async fn=>{const sample=await evaluate(fn);sample.documentSample.performanceStartedAt=sample.documentSample.performanceFinishedAt+1;return sample;};}]
 ];
 for(const [reason,mutate] of cases){
  const f=fixture();mutate(f);const log=await lifecycle.read(f.page);
  assert.equal(f.evaluations,1,reason);
  assert.equal(lifecycle.documentIdentity(log),null,reason);
  assert.equal(log.nativeDocument.failureReason,reason);
  assert.doesNotMatch(log.nativeDocument.failureReason,/private/);
 }
});
test('native document identity rejects missing or torn browser wall-clock brackets',async()=>{
 const log=await lifecycle.read(fixture().page);
 for(const mutate of [
  ({dom})=>{delete dom.browserStartedAt;},
  ({dom})=>{dom.browserStartedAt=dom.snapshot.at+1;},
  ({dom})=>{dom.browserFinishedAt=dom.snapshot.at-1;},
  ({dom})=>{dom.startedAt=dom.finishedAt+1;},
  ({before,dom})=>{before.finishedAt=dom.startedAt+1;},
  ({after,dom})=>{after.startedAt=dom.finishedAt-1;}
 ]){
  const torn=structuredClone(log);mutate(torn.nativeDocument);assert.equal(lifecycle.documentIdentity(torn),null);
 }
});
test('a rejected clock proof retains only the failing subcheck and signed clock offsets',async()=>{
 class Clock extends Date{static now(){return 1000;}}
 const f=fixture({clock:Clock}),evaluate=f.page.evaluate,observer=lifecycleWithClock(Clock);
 f.page.evaluate=async fn=>{
  const sample=await evaluate(fn);
  sample.documentSample.browserStartedAt=sample.current.at+1;
  return sample;
 };
 const log=await observer.read(f.page),proof=log.nativeDocument;
 assert.equal(observer.documentIdentity(log),null);
 assert.equal(proof.failureReason,'clock-bracket');
 assert.deepEqual(JSON.parse(JSON.stringify(proof.clockFailure)),{
  check:'snapshot-before-browser-start',offsetsMs:{
   beforeFinished:0,evaluationStarted:0,browserStarted:1,browserFinished:0,evaluationFinished:0,afterStarted:0,performanceSpan:0
  }
 });
});
test('row checks update one retained document log and preserve a distinct same-URL reload',async()=>{
 const f=fixture(),observer=new lifecycle.Observation(),api=async()=>({Items:[]}),creds={UserId:UID};
 await observer.rows(f.page,creds,api,new Set());await observer.rows(f.page,creds,api,new Set());assert.equal(observer.documents.length,1);assert.equal(observer.documents[0].nativeDocument.before.response.frameTree.frame.loaderId,'owned-loader');
 f.navigate('#/details?id=owned');await observer.rows(f.page,creds,api,new Set());assert.equal(observer.documents.length,1,'a same-document SPA route updates its existing log');assert.equal(observer.documents[0].current.url,BASE+'#/details?id=owned');
 f.reload();await observer.rows(f.page,creds,api,new Set());assert.equal(observer.documents.length,2);assert.equal(observer.documents[0].nativeDocument.dom.timeOrigin+1,observer.documents[1].nativeDocument.dom.timeOrigin);assert.equal(observer.documents[1].nativeDocument.before.response.frameTree.frame.loaderId,'new-loader');
});
test('Seed173 only a strict completed current Home with native-empty Favorites may retire its MyList expectation',async()=>{
 for(const mode of ['completed empty','native favorite','missing other row','missing MyList','duplicate roots','wrong owner','wrong actor',
  'wrong baseline actor','pending render','legacy readiness','pending row','error row','missing hero','unowned writer','pending writer',
  'dirty writer','queued writer','missing writer','skip membership','partial membership','historical only','unbound document']){
  let now=1000;class Clock extends Date{static now(){return now;}}
  const f=fixture({clock:Clock}),subject=lifecycleWithClock(Clock),observer=new subject.Observation(),evaluate=f.page.evaluate;
  const healthy={recent:['movie'],mylist:['favorite'],libraries:['library']};
  observer.remember({userId:mode==='wrong baseline actor'?'b'.repeat(32):UID,roots:[{owner:mode==='wrong baseline actor'?'b'.repeat(32):UID,
   visible:true,hero:1,errorRows:0,rows:healthy,pendingRows:[],renderPending:false}]});
  f.page.evaluate=async fn=>{
   const log=await evaluate(fn),root=log.current.roots[0];
   Object.assign(root,{owner:UID,rows:{...healthy,mylist:[]},renderPending:false,pendingRows:[],
    mylistWriter:{stateId:1,cacheId:2,pendingId:null,owned:true,pending:false,dirty:false,queued:false}});
   if(mode==='missing other row')root.rows.recent=[];
   if(mode==='missing MyList')delete root.rows.mylist;
   if(mode==='duplicate roots')log.current.roots.push(structuredClone(root));
   if(mode==='wrong owner')root.owner='b'.repeat(32);
   if(mode==='wrong actor')log.current.userId='b'.repeat(32);
   if(mode==='pending render')root.renderPending=true;
   if(mode==='legacy readiness')delete root.renderPending;
   if(mode==='pending row')root.pendingRows=['recent'];
   if(mode==='error row')root.errorRows=1;
   if(mode==='missing hero')root.hero=0;
   if(mode==='unowned writer')root.mylistWriter.owned=false;
   if(mode==='pending writer'){root.mylistWriter.pending=true;root.mylistWriter.pendingId=3;}
   if(mode==='dirty writer')root.mylistWriter.dirty=true;
   if(mode==='queued writer')root.mylistWriter.queued=true;
   if(mode==='missing writer')delete root.mylistWriter;
   if(mode==='historical only'){
    log.snapshots=[structuredClone(log.current)];
    log.snapshots[0].at--;
    root.renderPending=true;
   }
   if(mode==='unbound document')log.documentSample.topLevel=false;
   return log;
  };
  const api=async url=>({Items:mode==='native favorite'&&url.includes('IsFavorite=true')?[{Id:'favorite'}]:[]});
  await observer.rows(f.page,{UserId:UID},api,new Set(['movie','favorite','library']),{
   skipMembership:mode==='skip membership',pendingMyList:mode==='partial membership'?()=>({items:[]}):undefined});
  assert.deepEqual(Array.from(observer.expectedRows),mode==='completed empty'?['recent','libraries']:['recent','mylist','libraries'],mode);
 }
});
test('failed recovery records a real final DOM read at or after its chosen deadline',async()=>{
 let now=1000,sleeps=0;class Clock extends Date{static now(){return now;}}
 const f=fixture({clock:Clock}),subject=lifecycleWithClock(Clock,async()=>{sleeps++;now+=20000;});
 const observer=new subject.Observation();observer.expectedRows=['recent'];const actual=await observer.recover(f.page,{events:[{kind:'status',status:503,url:'http://127.0.0.1:8197/Velvetfin/Settings',at:950,completedAt:951}]},UID);
 assert(sleeps>0);assert(actual.after.at>=actual.deadline,'a later observedAt cannot substitute for the last actual DOM sample');assert(actual.beforeNativeDocument);assert(actual.afterNativeDocument);assert.equal(actual.navigationDuringWindow,false);assert.equal(observer.checks.at(-1).passed,false);
});
test('Seed71 preserves the same actor healthy rows across a transient empty or partial Home before recovery',async()=>{
 let now=1000;class Clock extends Date{static now(){return now;}}
 const f=fixture({clock:Clock}),evaluate=f.page.evaluate;
 const healthy={latestMovies:['movie'],services:['service'],gems:['gem'],libraries:['library']};
 const subject=lifecycleWithClock(Clock,async ms=>{now+=ms;});
 const observer=new subject.Observation();
 const snapshot=rows=>({userId:UID,roots:[{visible:true,owner:UID,hero:1,errorRows:0,rows}]});
 observer.remember(snapshot(healthy));
 observer.remember(snapshot({latestMovies:[],services:[],gems:[],libraries:[]}));
 observer.remember(snapshot({latestMovies:['movie']}));
 f.page.evaluate=async fn=>{
  const log=await evaluate(fn),root=log.current.roots[0];
  root.rows=now>=1200?healthy:{latestMovies:['movie'],services:[],gems:[],libraries:[]};
  return log;
 };
 const result=await observer.recover(f.page,{events:[{kind:'malformed',url:'http://127.0.0.1:8197/Velvetfin/Settings',at:950,completedAt:951}]},UID);
 assert.equal(result.baselineKnown,true);
 assert.deepEqual(Array.from(result.expectedRows),Object.keys(healthy));
 assert.equal(result.observedAt,1200,'Movies alone cannot end recovery before all originally known rows return');
 assert.equal(observer.checks[0].passed,true);
});
test('unknown recovery waits for one fully complete Home and a later independent confirmation',async()=>{
 for(const empty of [false,true]){
  let now=1000;class Clock extends Date{static now(){return now;}}
  const f=fixture({clock:Clock}),evaluate=f.page.evaluate,keys=Array.from({length:15},(_,index)=>'row'+index);
  const subject=lifecycleWithClock(Clock,async ms=>{now+=ms;}),observer=new subject.Observation();
  f.page.evaluate=async fn=>{
   const log=await evaluate(fn),root=log.current.roots[0],ready=now>=1200;
   Object.assign(root,{owner:UID,renderPending:!ready,pendingRows:ready?[]:keys,
    rows:ready?(empty?{}:{recent:['movie'],libraries:['library']}):Object.fromEntries(keys.map(key=>[key,[]]))});
   return log;
  };
  const result=await observer.recover(f.page,{events:[{kind:'malformed',url:'http://127.0.0.1:8197/Velvetfin/Settings',at:950,completedAt:951}]},UID);
  assert.equal(result.baselineKnown,false);
  assert.deepEqual(Array.from(result.expectedRows),[]);
  assert.equal(result.firstCompletion?.snapshot.at,1200,'all fifteen pending rows must finish before baseline acquisition');
  assert.deepEqual(Array.from(result.firstCompletion.expectedRows),empty?[]:['recent','libraries']);
  assert.equal(result.firstCompletion.nativeDocument.dom.snapshot,result.firstCompletion.snapshot);
  assert.equal(result.firstCompletion.acquiredAt,1200);
  assert.equal(result.after.at,1300,'the acquired view needs a later independent native read');
  assert.equal(result.observedAt,1300);
  assert.equal(result.deadline,35950,'baseline acquisition does not restart the recovery deadline');
  assert.equal(observer.checks.at(-1).passed,true);
 }
});

test('unknown recovery cannot acquire partial or unbound views or confirm a changed completed Home',async()=>{
 for(const mode of ['pending','legacy readiness','actor','owner','document','root','capture','late','lost row']){
  let now=1000;class Clock extends Date{static now(){return now;}}
  const f=fixture({clock:Clock}),evaluate=f.page.evaluate;
  const subject=lifecycleWithClock(Clock,async ms=>{now+=ms;if(mode==='document'&&now===1300)f.reload();});
  const observer=new subject.Observation();
  f.page.evaluate=async fn=>{
   const log=await evaluate(fn),root=log.current.roots[0],ready=now>=(mode==='late'?36000:1200);
   Object.assign(root,{owner:UID,renderPending:!ready,pendingRows:ready?[]:['recent'],rows:{recent:ready?['movie']:[]}});
   if(mode==='pending'&&ready)root.pendingRows=['other'];
   if(mode==='legacy readiness')delete root.renderPending;
   if(now>=1300){
    if(mode==='actor')log.current.userId='b'.repeat(32);
    if(mode==='owner')root.owner='b'.repeat(32);
    if(mode==='root')root.id=2;
    if(mode==='lost row')root.rows.recent=[];
   }
   if(mode==='capture')log.documentSample.topLevel=false;
   return log;
  };
  const result=await observer.recover(f.page,{events:[{kind:'network',url:'http://127.0.0.1:8197/Velvetfin/Settings',at:950,completedAt:951}]},UID);
  assert.equal(observer.checks.at(-1).passed,false,mode);
  assert.equal(result.baselineKnown,false,mode);
  assert.deepEqual(Array.from(result.expectedRows),[],mode);
  assert(result.after.at>=result.deadline,mode+' retains the final observed failure');
  if(['pending','legacy readiness','capture','late'].includes(mode))assert.equal(result.firstCompletion,undefined,mode);
 }
});

test('Home baseline authority clears with the actor and accepts only coherent healthy snapshots',()=>{
 const observer=new lifecycle.Observation(),known={userId:UID,roots:[{visible:true,owner:UID,hero:1,errorRows:0,rows:{recent:['item'],libraries:['library']}}]};
 observer.remember(known);
 for(const root of [
  {...known.roots[0],errorRows:1,rows:{different:['bad']}},
  {...known.roots[0],hero:0,rows:{different:['bad']}},
  {...known.roots[0],owner:'b'.repeat(32),rows:{different:['bad']}},
  {...known.roots[0],rows:{different:null}},
 ]){
  observer.remember({userId:UID,roots:[root]});
  assert.deepEqual(observer.expectedRows,['recent','libraries']);
 }
 observer.remember({userId:UID,roots:[known.roots[0],known.roots[0]]});
 assert.deepEqual(observer.expectedRows,['recent','libraries']);
 observer.remember({userId:'b'.repeat(32),roots:[]});
 assert.deepEqual(observer.expectedRows,[],'an empty new actor cannot inherit the previous actor’s recovery expectation');
 observer.remember({userId:'b'.repeat(32),roots:[{visible:true,rows:{recent:[]}}]});
 assert.deepEqual(observer.expectedRows,[],'valid empty legacy snapshots establish no populated recovery expectation');
 observer.remember({userId:'b'.repeat(32),roots:[{visible:true,rows:{recent:['new']}}]});
 assert.deepEqual(observer.expectedRows,['recent'],'legacy snapshots retain their original populated-row behavior');
});
test('a completed same-actor Home may remove an empty My List while pending row skeletons preserve its previous baseline',()=>{
 const observer=new lifecycle.Observation();
 const remember=(rows,pendingRows)=>observer.remember({userId:UID,roots:[{owner:UID,visible:true,hero:1,errorRows:0,rows,pendingRows,renderPending:false}]});
 const full={recent:['movie'],mylist:['favorite'],libraries:['library']};
 remember(full,[]);
 remember({recent:['movie'],mylist:[],libraries:['library']},['mylist']);
 assert.deepEqual(observer.expectedRows,['recent','mylist','libraries'],'pending native-owned row keys retain their healthy baseline');
 remember({recent:['movie'],mylist:[],libraries:['library']},[]);
 assert.deepEqual(observer.expectedRows,['recent','libraries'],'a completed favorite removal must update the recovery expectation');
 remember({recent:[],mylist:[],libraries:[]},[]);
 assert.deepEqual(observer.expectedRows,[],'a completed empty Home cannot claim a populated recovery baseline');
});
test('the passive lifecycle snapshot reads pending row skeleton keys only from their owning Home root',()=>{
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
 const dom=new JSDOM('<div id="indexPage"><div class="mqh-root"><section class="mqh-row" data-row="recent"></section>'+
  '<section class="mqh-row mqh-skel" data-row="mylist"></section><div class="mqh-skel"></div></div></div>'+
  '<section class="mqh-skel" data-row="outside"></section>',{url:BASE,runScripts:'outside-only'});
 const observers=[],NativeObserver=dom.window.MutationObserver;
 dom.window.MutationObserver=class extends NativeObserver{constructor(callback){super(callback);observers.push(this);}};
 try{
  dom.window.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{AccessToken:'fixture',UserId:UID}]}));
  dom.window.eval('('+lifecycle.instrument.toString()+')()');
  const root=dom.window.document.querySelector('.mqh-root');
  assert.deepEqual(Array.from(dom.window.__vfLifecycleSnapshot().roots[0].pendingRows||[]),['mylist']);
  root.querySelector('.mqh-skel[data-row]').remove();
  assert.deepEqual(Array.from(dom.window.__vfLifecycleSnapshot().roots[0].pendingRows),[]);
  const observer=new lifecycle.Observation();
  observer.remember({userId:UID,roots:[{visible:true,rows:{recent:['movie'],mylist:['favorite']}}]});
  root.innerHTML='<div class="mqh-hero"></div>';
  root._mqHome={pending:{promise:Promise.resolve()},cache:null};
  const initial=dom.window.__vfLifecycleSnapshot();
  observer.remember(initial);
  assert.deepEqual(observer.expectedRows,['recent','mylist'],'an actual pending Home before row descriptors cannot clear the previous healthy baseline');
  assert.equal(initial.roots[0].renderPending,true);
  root.insertAdjacentHTML('beforeend','<section class="mqh-row" data-row="recent"><div class="mqh-card" data-id="movie"></div></section>'+
   '<section class="mqh-row mqh-skel" data-row="mylist"></section>');
  root._mqHome.cache={rows:{recent:['movie']}};
  const partial=dom.window.__vfLifecycleSnapshot(),first=new lifecycle.Observation();
  first.remember(partial);
  assert.deepEqual(first.expectedRows,['recent'],'the first settled populated row establishes an unknown baseline while another row is pending');
  observer.remember(partial);
  assert.deepEqual(observer.expectedRows,['recent','mylist']);
  root._mqHome.pending=null;
  root.querySelector('.mqh-skel[data-row]').className='mqh-row mqh-row--empty';
  const complete=dom.window.__vfLifecycleSnapshot();
  assert.equal(complete.roots[0].renderPending,false);
  observer.remember(complete);
  assert.deepEqual(observer.expectedRows,['recent'],'completed empty My List can retire its previous expectation');
 }finally{for(const observer of observers)observer.disconnect();dom.window.close();}
});
