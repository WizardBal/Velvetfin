'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {prepare,recover,selectFault,retryProof,selectViewsFault,hasCompletedViewsFault,viewsRetry,serviceErrors,viewportErrors,track}=require('./endpoint-auto-recovery');
const {observer,readRecoveryBaseline,quiesce,resumeOwnedViews}=require('./endpoint-corpus');

function directViewsRecoveryFixture(snapshots){
 const {runInNewContext}=require('node:vm');
 const home='http://fixture/web/#/home?mq=',calls=[],checks=[];
 const steps=[...snapshots];
 const page={raw:{locator:()=>({count:async()=>0})},
  waitFor:async (probe,_options,homeHash)=>{
   while(steps.length){
    const {hash,customize,login}=steps.shift();
    checks.push(hash);
    const loginControl={getBoundingClientRect:()=>({width:80})};
    const document={querySelector:()=>customize,querySelectorAll:()=>login?[loginControl]:[]};
    const value=runInNewContext(`(${probe})(homeHash)`,{homeHash,location:{hash},document});
    if(value)return value;
   }
   throw Error('fixture exceeded the recovery wait');
  },
  navigate:async url=>calls.push(url),reload:async()=>calls.push('reload')
 };
 return {home,page,calls,checks,login:async()=>calls.push('sign-in')};
}

test('direct Views recovery waits for Customize without replacing the pending Home route',async()=>{
 const {page,home,calls,checks,login}=directViewsRecoveryFixture([
  {hash:'#/home?mq='},{hash:'#/home',customize:true},{hash:'#/home?mq=',customize:true}
 ]);
 await resumeOwnedViews(page,login,home);
 assert.deepEqual(calls,[]);
 assert.deepEqual(checks,['#/home?mq=','#/home','#/home?mq=']);
});

test('direct Views recovery uses native sign-in when needed and reopens the direct Home route',async()=>{
 const {page,home,calls,login}=directViewsRecoveryFixture([
  {hash:'#/login',login:true},{hash:'#/home?mq=',customize:true}
 ]);
 await resumeOwnedViews(page,login,home);
 assert.deepEqual(calls,['sign-in',home,'reload']);
});

function quiescenceFixture({settles=false,headers=false}={}){
 const current={requestGuid:'current',method:'GET',url:'http://fixture/QuickConnect/Enabled'};
 const history={...current,requestGuid:'retired'};
 const request={},key=current.method+' '+current.url;
 let elapsed=0;
 const page={requests:[history],pending:new Map(),pendingByRequest:new Map(),requestRecords:new Map(),raw:{
  waitForLoadState:async state=>assert.equal(state,'networkidle'),
  evaluate:async()=>{
   page.requests.push(current);
   page.pending.set(key,1);
   page.pendingByRequest.set(request,key);
   page.requestRecords.set(request,current);
   if(headers)current.status=200;
   return [{itemId:'image'}];
  }
 }};
 const clock=()=>elapsed;
 const wait=async ms=>{
  elapsed+=ms;
  if(settles){
   current.status=200;
   page.pending.delete(key);
   page.pendingByRequest.delete(request);
  }
 };
 return {page,current,clock,wait};
}

test('endpoint setup settles requests observed during the decoded-image read before arming',async()=>{
 const {page,clock,wait}=quiescenceFixture({settles:true});
 const snapshot=await quiesce(page,{clock,wait});
 assert(clock()>0);
 assert.deepEqual(snapshot.pending,[]);
 assert.deepEqual(snapshot.unanswered,[]);
 assert.deepEqual(snapshot.decodedImages,[{itemId:'image'}]);
});

test('endpoint setup distinguishes the active request from a retired request with the same URL',async()=>{
 const {page,clock,wait}=quiescenceFixture({headers:true});
 const snapshot=await quiesce(page,{clock,wait});
 assert.equal(clock(),0);
 assert.equal(snapshot.pending.length,1);
 assert.deepEqual(snapshot.unanswered,[]);
});

test('an unanswered endpoint setup request stays in the bounded snapshot after late headers',async()=>{
 const {page,current,clock,wait}=quiescenceFixture();
 const snapshot=await quiesce(page,{clock,wait});
 assert.equal(clock(),20000);
 assert.equal(snapshot.pending.length,1);
 assert.deepEqual(snapshot.unanswered.map(row=>row.requestGuid),['current']);
 current.status=200;
 assert.equal(snapshot.unanswered[0].status,undefined);
});

function observerFixture(t,{badOther=false}={}){
 const people={admin:{Id:'admin',Name:'admin',Password:'fixture'},'adult-history':{Id:'history',Name:'history',Password:'fixture'},
  'adult-new':{Id:'current',Name:'current',Password:'fixture'},'shared-device-b':{Id:'other',Name:'other',Password:'fixture'}};
 const sessions=new Map(),signIns=[],reads=[];let issued=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const authorization=options.headers.Authorization,device=/DeviceId="([^"]+)"/.exec(authorization)?.[1],token=/Token="([^"]+)"/.exec(authorization)?.[1];
  if(url.pathname.endsWith('/Users/AuthenticateByName')){
   const {Username}=JSON.parse(options.body),person=Object.values(people).find(value=>value.Name===Username);
   const access='fake-'+(++issued);sessions.set(person.Id+'|'+device,access);signIns.push({id:person.Id,device});
   return Response.json({User:{Id:person.Id},AccessToken:access});
  }
  const id=url.searchParams.get('userId')||'admin';reads.push({id,device});
  if(sessions.get(id+'|'+device)!==token)return new Response('challenge',{status:401});
  if(id==='other'&&badOther)return new Response('private response text',{status:503});
  return Response.json(url.pathname.endsWith('/Configuration')?{configuration:'fixture'}:{CustomPrefs:{id}});
 });
 return {people,signIns,reads,base:'http://fixture/jellyfin/'};
}

test('recovery baseline keeps three separately authenticated observer sessions',async t=>{
 const {people,signIns,reads,base}=observerFixture(t),record={};
 const current=await observer(base,people['adult-new'].Name,people['adult-new'].Password);
 const baseline=await readRecoveryBaseline(base,current,people,record);
 assert.deepEqual(signIns.map(({id})=>id),['current','other','admin']);
 assert.equal(new Set(signIns.map(({device})=>device)).size,3);
 assert.deepEqual(reads,signIns);
 assert.equal(record.autoRecovery.secondActor,'other');
 assert.deepEqual(record.autoRecovery.reads.map(({phase,status,body})=>({phase,status,body})),[
  {phase:'baseline-current',status:200,body:{CustomPrefs:{id:'current'}}},
  {phase:'baseline-other',status:200,body:{CustomPrefs:{id:'other'}}},
  {phase:'baseline-config',status:200,body:{configuration:'fixture'}}
 ]);
 assert.deepEqual(await baseline.retain(baseline.other,'/DisplayPreferences/velvetfin?userId=other','after-other'),baseline.otherPrefs);
 assert.deepEqual(reads.at(-1),signIns[1]);
});

test('non-JSON observer failure reports phase, status and bytes without retaining its body',async t=>{
 const {people,base}=observerFixture(t,{badOther:true}),record={};
 const current=await observer(base,people['adult-new'].Name,people['adult-new'].Password);
 await assert.rejects(readRecoveryBaseline(base,current,people,record),error=>{
  assert.match(error.message,/baseline-other.*HTTP 503.*21 bytes/);
  assert.doesNotMatch(error.message,/private response text|fake-|userId=/);
  return true;
 });
 assert.deepEqual(record.autoRecovery.reads.map(({phase})=>phase),['baseline-current']);
});

const selected={operation:'/Items?userId=a',requestGuid:'failed'};
const good=()=>({key:'GET http://fixture/Items?userId=a',operation:selected.operation,guid:'request-1',responseGuid:'response-1',startedAt:1000,status:200,terminal:'finished',bodyValid:true,bodyBytes:2,bodySha256:'digest',bodyCompletedAt:1001});
test('retry joins selected faulted operation uniquely despite other healthy Items queries',()=>{const unrelated={...good(),operation:'/Items?userId=a&foo=other',guid:'other'};assert(retryProof([unrelated,good()],selected,1000));for(const change of [x=>x.startedAt=999,x=>delete x.guid,x=>delete x.responseGuid,x=>x.guid='failed',x=>delete x.terminal,x=>x.terminal='failed',x=>x.status=503,x=>x.bodyValid=false,x=>x.bodyBytes=0,x=>delete x.bodyCompletedAt,x=>delete x.bodySha256]){const x=good();change(x);assert.equal(retryProof([x],selected,1000),null);}assert.equal(retryProof([good(),good()],selected,1000),null);});
test('fault selector joins terminal request, response, exact URL and proxy digest',()=>{const faults=[{ruleId:7,injected:true,status:503,path:'/Items?userId=a',responseSha256:'digest',at:1000}],entries=[{operation:'/Items?userId=a',guid:'failed',responseGuid:'failed-response',status:503,terminal:'finished',bodyValid:true,bodySha256:'digest',bodyCompletedAt:1001,startedAt:999,finishedAt:1001}];assert.deepEqual(selectFault(faults,entries,7),{operation:'/Items?userId=a',requestGuid:'failed',responseGuid:'failed-response',bodySha256:'digest',ruleId:7});assert.throws(()=>selectFault(faults,[{...entries[0],bodySha256:'other'}],7));assert.throws(()=>selectFault(faults,[{...entries[0],terminal:'failed'}],7));});
test('service container validates groups, styling and linked panel with zero card IDs in container',()=>{const oracle={order:['services'],services:{style:'bar',groups:[{name:'Netflix',items:['item']}]}},row={key:'services',ids:[],service:{style:'bar',controls:[{name:'Netflix',expanded:'true',controls:'panel'}],panel:{id:'panel',hidden:false,name:'Netflix',ids:['item']}}},snapshot={rows:[row]};assert.deepEqual(serviceErrors(snapshot,oracle,[]),[]);for(const mutate of [x=>x.service.style='tiles',x=>x.service.controls.push({...x.service.controls[0]}),x=>x.service.controls[0].controls='wrong',x=>x.service.panel.ids=['foreign']]){const copy=structuredClone(snapshot);mutate(copy.rows[0]);assert(serviceErrors(copy,oracle,[]).length);}});
function harness({retry=good(),lazyDelay=200,late=false,identityChange=false,partial=false,heroMissing=false}={}){let now=0,reads=0,cleared=false;const calls=[],prefs={CustomPrefs:{rowsOff:''}},otherPrefs={CustomPrefs:{other:'yes'}},oracle={unresolved:[],order:['recent'],rows:{recent:{pool:['item','item2'],count:2}},services:{style:'off',groups:[]}},root={id:2,owner:'a',visible:true,hero:1,errorRows:0,rows:{recent:['item','item2']}},snap={rootCount:1,activeRootCount:1,rows:[{key:'recent',ids:['item','item2']}]};const watcher={entries:retry?[{...good(),operation:'/Items?userId=a&foo=other',guid:'other'},retry]:[],duplicates:[],navigations:[],stop:()=>calls.push('stop')};const deps={resetViewport:async()=>{},wall:()=>1000+now,clock:()=>now,wait:async ms=>{now+=ms;},track:()=>watcher,browserState:async()=>({uid:'a',timeOrigin:100,now,at:1000+now,rejections:[],viewport:{width:1000,height:800},hero:cleared&&heroMissing?null:{id:'item',title:'Title',bounds:{left:0,right:500,top:0,bottom:300,width:500,height:300},style:{display:'block',visibility:'visible',opacity:1,hidden:false,ancestors:[]}},visible:[{key:'recent',ids:cleared&&partial?['item']:['item','item2']}]}),lifecycle:{documentIdentity:log=>log.identity,read:async()=>({identity:identityChange&&cleared?['new']:['same'],current:{at:1000+now,userId:'a',roots:cleared?[root]:[]},snapshots:[]})},lazy:{settle:async()=>{calls.push(cleared?'post-lazy':'baseline-lazy');if(cleared)now+=lazyDelay;}},rows:{readOracle:async()=>oracle,snapshot:async()=>snap,validateRows:()=>[],verify:async(_page,_oracle,_off,opts)=>{calls.push('verify');opts.onSnapshot({actual:snap});}}};const page={};const apiGet=async(_base,actor,route)=>route==='/Velvetfin/Settings'?{}:actor.UserId==='a'?prefs:otherPrefs;const args={page,base:'http://fixture',auth:{UserId:'a'},other:{UserId:'b'},apiGet,prefs,otherPrefs,config:{},authorizedIds:['item','item2']};return{args,deps,calls,clear:()=>{calls.push('clear');cleared=true;if(late)now=10001;},getNow:()=>now};}
test('prepare and recover allow zero fault roots and time automatic recovery before lazy work',async()=>{const h=harness(),prepared=await prepare(h.args,h.deps),record={};await recover({...h.args,prepared,clear:h.clear,selected,record},h.deps);assert.equal(record.before.current.roots.length,0);assert.equal(record.after.current.roots.length,1);assert.equal(record.automatic.nodeElapsedMs,0);assert(record.lazyValidation.completedAtElapsedMs>=200);assert.deepEqual(h.calls,['baseline-lazy','clear','post-lazy','verify','stop']);});
test('recovery retains the Node await bounds of its existing pre-clear and timed viewport calls',async()=>{
 const h=harness({retry:{...good(),startedAt:1002}}),prepared=await prepare(h.args,h.deps),record={},calls=[];
 let wall=1000;
 const browserState=h.deps.browserState;
 h.deps.wall=()=>wall;
 h.deps.browserState=async()=>{
  calls.push('sample');
  await Promise.resolve();
  wall+=2;
  const state=await browserState();
  return {...state,at:wall+3};
 };
 await recover({...h.args,prepared,selected,record,clear(){calls.push('clear');h.clear();}},h.deps);
 assert.deepEqual(calls,['sample','clear','sample','sample']);
 assert.equal(record.browserStartCaptureStartedAt,1000);
 assert.equal(record.browserStartCaptureFinishedAt,1002);
 assert.equal(record.faultClearedAt,1002);
 assert.equal(record.browserStart.at,1005);
 assert.equal(record.automatic.captureStartedAt,1002);
 assert.equal(record.automatic.captureFinishedAt,1004);
 assert.equal(record.automatic.browser.at,1007);
});
test('post-recovery viewport cannot belong to a different document',async()=>{
 const h=harness(),prepared=await prepare(h.args,h.deps),record={},browserState=h.deps.browserState;
 let samples=0;
 h.deps.browserState=async()=>{
  const state=await browserState();
  if(++samples===3)state.timeOrigin++;
  return state;
 };
 await assert.rejects(recover({...h.args,prepared,selected,record,clear:h.clear},h.deps),/post-recovery document, actor or root differs/);
 assert.equal(samples,3);
});
test('recover fails closed on deadline, missing terminal retry, and changed document',async()=>{for(const opts of [{late:true},{retry:{...good(),terminal:'failed'}},{identityChange:true},{partial:true},{heroMissing:true}]){const h=harness(opts),prepared=await prepare(h.args,h.deps);await assert.rejects(recover({...h.args,prepared,clear:h.clear,selected,record:{}},h.deps));assert(h.calls.includes('stop'));assert(!h.calls.includes('post-lazy'));}});
test('failed recovery records each invariant without retaining actor or document values',async()=>{
 const clockFailure={check:'browser-finish-after-evaluation',offsetsMs:{browserFinished:3,evaluationFinished:2}};
 const cases=[
  {document:'unavailable',rootCount:1},
  {document:'changed',rootCount:1},
  {document:'same',lifecycleActorMatches:false,rootCount:1},
  {document:'same',browserActorMatches:false,rootCount:1},
  {document:'same',rootCount:2}
 ];
 for(const expected of cases){
  const h=harness(),record={},read=h.deps.lifecycle.read,browserState=h.deps.browserState;let cleared=false,afterReads=0,waits=0;
  h.deps.lifecycle.read=async()=>{
   const sample=await read();
   if(!cleared)return sample;
   afterReads++;
   if(expected.document==='unavailable'){sample.identity=null;sample.nativeDocument={supported:true,errors:['fixture private path'],failureReason:'clock-bracket',clockFailure};}
   if(expected.document==='changed')sample.identity=['private document value'];
   if(expected.lifecycleActorMatches===false)sample.current.userId='private lifecycle actor';
   if(expected.rootCount===2)sample.current.roots.push({...sample.current.roots[0]});
   return sample;
  };
  h.deps.browserState=async()=>({...await browserState(),...(cleared&&expected.browserActorMatches===false?{uid:'private browser actor'}:{})});
  h.deps.wait=async()=>{waits++;};
  const prepared=await prepare(h.args,h.deps);
  await assert.rejects(recover({...h.args,prepared,selected,record,clear(){h.clear();cleared=true;}},h.deps),error=>{
   assert.match(error.message,/document, actor or roots changed/);
   assert.doesNotMatch(error.message,/private/);
   return true;
  });
  assert.deepEqual(record.failedInvariant,{lifecycleActorMatches:true,browserActorMatches:true,
   nativeDocumentSupported:expected.document==='unavailable'?true:null,
   nativeDocumentErrorCount:expected.document==='unavailable'?1:0,
   nativeDocumentFailureReason:expected.document==='unavailable'?'clock-bracket':null,
   ...(expected.document==='unavailable'?{nativeDocumentClockFailure:clockFailure}:{}),...expected});
  assert.doesNotMatch(JSON.stringify(record.failedInvariant),/private/);
  assert.equal(afterReads,1);assert.equal(waits,0);assert(h.calls.includes('stop'));assert(!h.calls.includes('post-lazy'));
 }
});
test('request observer detects overlaps and records actual terminal events',()=>{const {EventEmitter}=require('node:events'),raw=new EventEmitter(),page={raw,requestRecords:new Map()},watch=track(page),req=guid=>({_guid:guid,method:()=> 'GET',url:()=> 'http://fixture/Items?userId=a'}),a=req('a'),b=req('b');raw.emit('request',a);raw.emit('request',b);assert.equal(watch.duplicates.length,1);raw.emit('requestfinished',a);raw.emit('requestfailed',b);assert.deepEqual(watch.entries.map(x=>x.terminal),['finished','failed']);watch.stop();});

test('timed viewport uses family switches and authorizes every service card',()=>{
 const hero={id:'item',title:'Title',bounds:{left:0,right:500,top:0,bottom:300,width:500,height:300},style:{display:'block',visibility:'visible',opacity:1,hidden:false,ancestors:[]}},viewport={width:1000,height:800},row=key=>({key,ids:['item']}),service={key:'services',ids:[],service:{style:'bar',controls:[{name:'Netflix',expanded:'false',controls:'panel'}],panel:{id:'panel',hidden:true,name:'',ids:[]}}},spec={pool:['item'],count:1},oracle={order:['genres','decades','services'],rows:{'genre:Drama':spec,'decade:1990':spec,'svc-netflix':spec,services:{pool:['item'],count:1,serviceContainer:true}},services:{style:'bar',groups:[{name:'Netflix',items:['item']}]}},state={hero,viewport,visible:[row('genre:Drama'),row('decade:1990'),row('svc-netflix'),service]},keys=state.visible.map(x=>x.key);
 assert.deepEqual(viewportErrors(state,keys,oracle,['item'],[]),[]);
 for(const off of ['genres','decades','services'])assert(viewportErrors(state,keys,oracle,['item'],[off]).length);
 const foreign=structuredClone(state);foreign.visible[3].ids=['foreign'];assert(viewportErrors(foreign,keys,oracle,['item'],[]).length);
 const open=structuredClone(state);open.visible[3].service.controls[0].expanded='true';open.visible[3].service.panel={id:'panel',hidden:false,name:'Netflix',ids:['item']};open.visible[3].ids=['item'];assert.deepEqual(viewportErrors(open,keys,oracle,['item'],[]),[]);
 open.visible[3].service.panel.name='other';assert(viewportErrors(open,keys,oracle,['item'],[]).length);
});

function viewsFixture(){
 const base='http://fixture/jellyfin',document=base+'/web/#/home',operation='/jellyfin/UserViews?userId=user';
 const scope={identity:['frame','loader',document],requests:[],native:[],bodies:[]};
 function add(at,kind,status,{origin=base,source=kind}={}){
  const requestId='native-'+at,guid='guid-'+at,responseGuid='response-'+at,url=origin+'/UserViews?userId=user';
  const files=source==='fetch'?[['fetch','node_modules.jellyfin-apiclient.bundle.js'],['getJSON','velvetfin/velvetfin.js']]:
   [['send','node_modules.axios.bundle.js'],['getUserViews','node_modules.%40jellyfin.sdk.bundle.js']];
  const initiator={type:'script',stack:{callFrames:files.map(([functionName,file])=>({functionName,url:base+'/web/'+file}))}};
  const common={requestId,url,method:'GET',frameId:'frame',loaderId:'loader',requestTimestamp:at,initiator};
  const bodySha256='body-'+status;
  scope.requests.push({requestGuid:guid,nativeRequestId:requestId,url,method:'GET',type:kind,status,at});
  scope.native.push(common);
  scope.bodies.push({...common,type:kind==='fetch'?'Fetch':'XHR',status,sha256:bodySha256,
   ...(status===503?{faultId:'7',headers:{'x-velvetfin-test-fault':'7'}}:{}),
   nativeBody:{requestId,loaderId:'loader',requestLoaderId:'loader',requestFrameId:'frame',responseFrameId:'frame',
    complete:true,noRefetch:true,durableMessages:true,playwrightRequestGuid:guid,playwrightResponseGuid:responseGuid}});
  return {operation,guid,responseGuid,nativeRequestId:requestId,startedAt:at,finishedAt:at+1,status,terminal:'finished',
   bodyValid:true,bodyBytes:2,bodySha256,bodyCompletedAt:at+1};
 }
 const faults=[{id:1,at:10},{id:2,at:20}].map(row=>({...row,ruleId:7,method:'GET',status:503,injected:true,path:operation,responseSha256:'body-503'}));
 const original=[add(10,'xhr',503),add(20,'fetch',503)],requests=[add(110,'xhr',200),add(120,'fetch',200)];
 return {add,faults,original,requests,scope};
}
test('selected Views recovery joins the owned Fetch and positively identifies the same-URL native XHR',()=>{
 const {add,faults,original,requests,scope}=viewsFixture();
 const selected=selectViewsFault(faults,original,7,scope,1,100);
 assert.equal(selected.requestGuid,original[1].guid);
 assert.equal(selected.viewsFaultId,2);
 assert.equal(viewsRetry(requests,selected,100,scope),requests[1]);
 for(const change of [
  copy=>copy.requests.pop(),
  copy=>copy.native.push(copy.native[3]),
  copy=>copy.bodies[3].nativeBody.responseFrameId='foreign',
  copy=>copy.requests[2].type='fetch',
  copy=>copy.bodies[2].type='Fetch',
  copy=>copy.native[3].initiator.stack.callFrames[1].url='http://foreign.invalid/jellyfin/web/velvetfin/velvetfin.js',
  copy=>copy.native[2].initiator.stack.callFrames.push(...copy.native[3].initiator.stack.callFrames)
 ]){const copy=structuredClone(scope);change(copy);assert.equal(viewsRetry(requests,selected,100,copy),null);}
 assert.throws(()=>selectViewsFault([...faults,{...faults[0],id:9}],original,7,scope,1,100),/ambiguous/);
 assert.throws(()=>selectViewsFault([...faults,{...faults[0],id:9,at:30}],original,7,scope,1,100),/unbound/);
 assert.equal(viewsRetry([...requests,add(140,'fetch',200)],selected,100,scope),null);
 const second=viewsFixture(),secondSelected=selectViewsFault(second.faults,second.original,7,second.scope,1,100);
 assert.equal(viewsRetry([...second.requests,second.add(140,'xhr',200)],secondSelected,100,second.scope),null);
});

test('Views clear includes the live native fault window and rejects a second owned Fetch',async()=>{
 for(const duplicate of [false,true]){
  const h=harness(),f=viewsFixture(),record={},read=h.deps.lifecycle.read;
  h.deps.wall=()=>100+h.getNow();
  h.deps.lifecycle.read=async()=>({...await read(),identity:f.scope.identity});
  h.deps.track=()=>({entries:f.requests,duplicates:[],navigations:[],stop:()=>h.calls.push('stop')});
  const prepared=await prepare(h.args,h.deps),faultEntries=[f.original[0]];
  const views={faults:f.faults,events:()=>f.faults,faultEntries,ruleId:7,armedAt:1,scope:()=>f.scope,beforeClear:async identity=>{
   assert.deepEqual(identity,f.scope.identity);
   assert.deepEqual(record.duringPreferences,{current:h.args.prefs,other:h.args.otherPrefs});
   assert.equal(record.browserStartCaptureFinishedAt,100);
   assert(!h.calls.includes('clear'));
   await Promise.resolve();
   faultEntries.push(f.original[1]);
   if(duplicate){
    faultEntries.push(f.add(30,'fetch',503));
    f.faults.push({...f.faults[1],id:3,at:30});
   }
  }};
  const result=recover({...h.args,prepared,views,record,clear:h.clear},h.deps);
  if(duplicate){
   await assert.rejects(result,/one uniquely sourced Velvetfin Views fault/);
   assert.equal(record.faultClearedAt,undefined);
   assert.deepEqual(h.calls,['baseline-lazy','stop']);
  }else{
   await result;
   assert.equal(record.faultedOperation.requestGuid,f.original[1].guid);
   assert.equal(record.faultClearedAt,100);
   assert.equal(record.retry.guid,f.requests[1].guid);
   assert.deepEqual(h.calls,['baseline-lazy','clear','post-lazy','verify','stop']);
  }
 }
});

test('Views readiness waits for every admitted response and a proven owned Fetch',()=>{
 const {faults,original,scope}=viewsFixture();
 assert(hasCompletedViewsFault(faults,original,scope,7,1));
 assert(!hasCompletedViewsFault(faults,[original[1]],scope,7,1));
 assert(!hasCompletedViewsFault(faults,[{...original[0],terminal:undefined},original[1]],scope,7,1));
 assert(!hasCompletedViewsFault(faults,original,{...scope,bodies:[scope.bodies[1]]},7,1));
 assert(!hasCompletedViewsFault([faults[0]],[original[0]],scope,7,1));
});
