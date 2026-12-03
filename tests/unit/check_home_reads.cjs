'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const defer=()=>{let resolve,reject;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});return {promise,resolve,reject};};

async function fixture(t, respond) {
 const batches=[];
 const f=await runtime(t,{config:{home:true,homeReads:true},beforeRun(_window,client){
  client.accessToken=()=>client.getCurrentUserId()+'-token';
  const native=client.ajax;
  client.ajax=request=>{
   if (!request.url.endsWith('/Velvetfin/HomeReads')) return native.call(client,request);
   const batch=JSON.parse(request.data);
   batches.push({batch,actor:client.getCurrentUserId()});
   return respond(batch,client.getCurrentUserId());
  };
 }});
 batches.length=0;
 return {...f,batches,read:(route,query={},signal)=>f.getJSON(route,{...query,userId:f.client.getCurrentUserId()},signal)};
}

test('R-7 the Home item reader sends compatible concurrent reads as one authenticated batch',async t=>{
 const f=await fixture(t,(rows,actor)=>rows.map(({operation})=>({status:200,body:{Items:[{Id:actor+':'+operation}],TotalRecordCount:1}})));
 const first=f.read('Items',{Limit:24,Fields:'Overview'}), second=f.read('UserViews');
 await f.flush();
 assert.equal(f.batches.length,1);
 assert.deepEqual(f.batches[0],{actor:'viewer',batch:[{operation:'Items',parameters:{Limit:'24',Fields:'Overview'}},{operation:'UserViews',parameters:{}}]});
 assert.equal((await first).Items[0].Id,'viewer:Items');
 assert.equal((await second).Items[0].Id,'viewer:UserViews');
 assert.equal((await first).TotalRecordCount,1);
});

test('T-PERF-1 the Home item reader batches compatible Genres reads alongside Items queries',async t=>{
 const f=await fixture(t,(rows,actor)=>rows.map(({operation,parameters})=>({status:200,body:{Items:[{Id:actor+':'+operation+':'+(parameters.ParentId||parameters.Limit||'')}]}})));
 const g1=f.read('Genres',{ParentId:'movies',IncludeItemTypes:'Movie,Series',Recursive:true,SortBy:'SortName',Fields:'ItemCounts',StartIndex:0,Limit:100000,EnableImages:false,EnableTotalRecordCount:true});
 const g2=f.read('Genres',{ParentId:'shows',IncludeItemTypes:'Movie,Series',Recursive:true,SortBy:'SortName',Fields:'ItemCounts',StartIndex:0,Limit:100000,EnableImages:false,EnableTotalRecordCount:true});
 const items=f.read('Items',{Recursive:true,IncludeItemTypes:'Movie,Series',Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending',Limit:80,Fields:'Genres',EnableImages:false});
 await f.flush();
 assert.equal(f.batches.length,1);
 assert.deepEqual(f.batches[0],{
  actor:'viewer',
  batch:[
   {operation:'Genres',parameters:{ParentId:'movies',IncludeItemTypes:'Movie,Series',Recursive:'true',SortBy:'SortName',Fields:'ItemCounts',StartIndex:'0',Limit:'100000',EnableImages:'false',EnableTotalRecordCount:'true'}},
   {operation:'Genres',parameters:{ParentId:'shows',IncludeItemTypes:'Movie,Series',Recursive:'true',SortBy:'SortName',Fields:'ItemCounts',StartIndex:'0',Limit:'100000',EnableImages:'false',EnableTotalRecordCount:'true'}},
   {operation:'Items',parameters:{Recursive:'true',IncludeItemTypes:'Movie,Series',Filters:'IsPlayed',SortBy:'DatePlayed',SortOrder:'Descending',Limit:'80',Fields:'Genres',EnableImages:'false'}}
  ]
 });
 assert.equal((await g1).Items[0].Id,'viewer:Genres:movies');
 assert.equal((await g2).Items[0].Id,'viewer:Genres:shows');
 assert.equal((await items).Items[0].Id,'viewer:Items:80');
});

test('R-7 an idle Home sends the library list before the next browser task', async t => {
 const pending = defer();
 const result = ({operation}) => ({status:200,body:{Items:[{Id:operation}]}});
 const f = await fixture(t, rows => f.batches.length === 1 ? pending.promise : rows.map(result));
 const views = f.read('UserViews');
 const items = Array.from({length:8}, (_,index) => f.read('Items',{Limit:1,StartIndex:index}));
 assert.equal(f.batches.length, 0, 'requests can still join the same batch within this task');

 await Promise.resolve();
 assert.deepEqual(f.batches.map(row => row.batch.length), [8], 'the library list should not wait for a timer');
 assert.equal(f.batches[0].batch[0].operation, 'UserViews');
 await f.flush();
 assert.equal(f.batches.length, 1, 'the queued tail still waits for the active batch');

 pending.resolve(f.batches[0].batch.map(result));
 await f.flush();
 assert.equal((await views).Items[0].Id, 'UserViews');
 assert.equal((await Promise.all(items)).length, 8);
 assert.deepEqual(f.batches.map(row => row.batch.length), [8,1]);
});

test('R-7 signing out retires the urgent library batch before dispatch', async t => {
 const f = await fixture(t, (rows, actor) => rows.map(() => ({status:200,body:{Items:[{Id:actor}]}})));
 const retired = assert.rejects(f.read('UserViews'), {name:'StaleSessionError'});
 f.setUser(null);
 f.w.history.replaceState({}, '', '#/login');
 f.w.dispatchEvent(new f.w.Event('hashchange'));
 f.setUser('other');
 f.w.history.replaceState({}, '', '#/home');
 const current = f.read('UserViews');
 await f.flush();
 await retired;
 assert.equal((await current).Items[0].Id, 'other');
 assert.deepEqual(f.batches.map(batch => batch.actor), ['other']);
});

test('R-7 a retired account cannot reuse a pending Home response or block the new account',async t=>{
 const pending=defer();
 const f=await fixture(t,(rows,actor)=>actor==='viewer'?pending.promise:rows.map(()=>({status:200,body:{Items:[{Id:'new-actor'}]}})));
 const first=assert.rejects(f.read('UserViews'),{name:'StaleSessionError'});
 await f.flush();
 f.setUser('other');
 const second=f.read('UserViews');
 await f.flush();
 assert.equal((await second).Items[0].Id,'new-actor');
 pending.resolve([{status:200,body:{Items:[{Id:'old-actor'}]}}]);
 await first;
 assert.deepEqual(f.batches.map(row=>row.actor),['viewer','other']);
});

test('M-4 a cancelled Home read stops waiting without interrupting its shared batch',async t=>{
 const pending=defer();
 const f=await fixture(t,()=>pending.promise);
 const active=new f.w.AbortController(), queued=new f.w.AbortController();
 const cancelled=[];
 const observe=(controller,index)=>assert.rejects(f.read('Items',{Limit:1,StartIndex:index},controller.signal),
  {name:'StaleSessionError'}).then(()=>{cancelled.push(index);});
 const retired=observe(active,0), current=f.read('Items',{Limit:1,StartIndex:1});
 await f.flush();
 assert.equal(f.batches[0].batch.length,2);
 const unsent=observe(queued,2);
 active.abort();
 queued.abort();
 await f.flush();
 const beforeResponse=[...cancelled];
 pending.resolve(f.batches[0].batch.map(({parameters})=>({status:200,body:{Items:[{Id:parameters.StartIndex}]}})));
 await f.flush();
 await Promise.all([retired,unsent]);
 assert.equal((await current).Items[0].Id,'1');
 assert.equal(f.batches.length,1,'the cancelled queued read never reaches Jellyfin');
 assert.deepEqual(beforeResponse.sort(),[0,2],'both cancelled callers settle before the shared response');
});

test('M-4 a cancelled direct Home read stops waiting for the native transport',async t=>{
 const pending=defer();
 const f=await fixture(t,()=>{throw new Error('unexpected batch');});
 const controller=new f.w.AbortController();
 const native=f.client.getJSON;
 f.client.getJSON=url=>new URL(url).searchParams.has('Ids')?pending.promise:native.call(f.client,url);
 let cancelled=false;
 const retired=assert.rejects(f.read('Items',{Ids:'movie0'},controller.signal),{name:'StaleSessionError'})
  .then(()=>{cancelled=true;});
 controller.abort();
 await f.flush();
 const beforeResponse=cancelled;
 pending.reject(new Error('native read failed after cancellation'));
 await retired;
 assert.equal(beforeResponse,true,'the cancelled caller settles before the native failure');
});

test('R-7 unavailable Home batching falls back to native GET for the owning account',async t=>{
 const f=await fixture(t,()=>Promise.reject({status:503}));
 const first=f.read('Items',{Limit:1}), second=f.read('UserViews');
 await f.flush();
 assert.equal((await first).Items[0].Id,'movie0');
 assert.equal((await second).Items[0].Id,'movies');
 assert.equal(f.batches.length,1);
 assert.equal((await f.read('Items',{Limit:1})).Items[0].Id,'movie0');
 assert.equal(f.batches.length,1);
});

test('R-7 Featured, larger inventory reads, and Browse wait on the original native routes',async t=>{
 const f=await fixture(t,()=>{throw new Error('unexpected batch');});
 for(const query of [{},{Limit:54,Fields:'Overview,ProviderIds'}, {Limit:50,IncludeItemTypes:'BoxSet'},
  {Limit:5000},{Limit:24,Fields:'Overview,Path'},{Limit:24,Fields:'ItemCounts'},{Ids:'movie0'}]){
  assert(Array.isArray((await f.read('Items',query)).Items));
 }
 for(const query of [{Limit:100001,Fields:'ItemCounts'},{Limit:100,Fields:'Overview'},{Limit:100,IncludeItemTypes:'BoxSet'}]){
  assert(Array.isArray((await f.read('Genres',query)).Items));
 }
 f.w.location.hash='#/home?mq=recent';
 assert.equal((await f.read('Items',{Limit:1})).Items[0].Id,'movie0');
 f.w.location.hash='#/home?tab=1';
 assert.equal((await f.read('Items',{Limit:1})).Items[0].Id,'movie0');
 f.w.location.hash='#/details?id=movie0';
 assert.equal((await f.read('Items',{Limit:1})).Items[0].Id,'movie0');
 assert.equal(f.batches.length,0);
});

for (const destination of ['#/details?id=movie0', '#/home?tab=1']) {
 test('M-4 an unsent Home batch falls back to a native read after navigation to '+destination,async t=>{
  const f=await fixture(t,queries=>queries.map(()=>({status:200,body:{Items:[{Id:'batch-view'}]}})));
  const read=f.read('UserViews');
  assert.equal(f.batches.length,0,'the request is queued before the route changes');
  f.w.history.replaceState({},'',destination);
  await f.flush();
  assert.equal(f.batches.length,0,'a route change prevents sending an already queued Home batch');
  assert.equal((await read).Items[0].Id,'movies','the shared native read still resolves');

  f.w.history.replaceState({},'','#/home');
  const home=f.read('UserViews');
  await f.flush();
  assert.equal(f.batches.length,1,'navigation does not disable batching on the next Home visit');
  assert.equal((await home).Items[0].Id,'batch-view');
 });
}

test('R-7 an unavailable native token keeps Home on the original transport',async t=>{
 const f=await fixture(t,()=>{throw new Error('unexpected batch');});
 f.client.accessToken=()=>null;
 assert.equal((await f.read('UserViews')).Items[0].Id,'movies');
 assert.equal(f.batches.length,0);
});

test('R-7 one native failure stays isolated from the successful reads in its batch',async t=>{
 const f=await fixture(t,queries=>queries.map(query=>query.operation==='UserViews'
  ? {status:200,body:{Items:[{Id:'batch-view'}]}} : {status:404,body:null}));
 const blocked=assert.rejects(f.read('Items',{Limit:1}),{status:404}), views=f.read('UserViews');
 await f.flush();
 await blocked;
 assert.equal((await views).Items[0].Id,'batch-view');
 assert.equal(f.batches.length,1);
});

test('R-7 a failed UserViews operation waits for a fresh authenticated batch',async t=>{
 let failViews=true;
 const f=await fixture(t,(queries,actor)=>queries.map(({operation})=>{
  if(operation==='UserViews'&&failViews)return {status:503,body:null};
  return {status:200,body:{Items:[{Id:actor+':'+operation,CollectionType:'movies'}]}};
 }));
 f.Visibility.viewsAt=0;
 const firstRequest=f.requests.length;
 const libraries=assert.rejects(f.Visibility.getViews(),{status:503});
 await Promise.resolve();
 const items=f.read('Items',{Limit:1});
 await Promise.all([f.flush(),libraries]);
 assert.equal((await items).Items[0].Id,'viewer:Items','the neighboring operation still publishes');
 assert.equal(f.Visibility.viewsAt,0,'a failed UserViews operation does not publish a library list');
 assert.equal(f.batches.length,1);
 assert.deepEqual(f.batches[0].batch.map(query=>query.operation),['UserViews','Items']);
 assert(!f.requests.slice(firstRequest).some(request=>request.route==='UserViews'),'a per-operation 503 does not disable batching');

 failViews=false;
 const retry=f.Visibility.getViews();
 await f.flush();
 assert.deepEqual(Array.from(await retry,view=>view.Id),['viewer:UserViews']);
 assert.deepEqual(f.batches.map(row=>row.actor),['viewer','viewer']);
 assert.deepEqual(f.batches[1].batch.map(query=>query.operation),['UserViews']);
 assert(!f.requests.slice(firstRequest).some(request=>request.route==='UserViews'));
});

test('R-7 a batch authentication denial never replays reads through a second route',async t=>{
 const f=await fixture(t,()=>Promise.reject({status:401}));
 const failure=assert.rejects(f.read('UserViews'),{status:401});
 const start=f.requests.length;
 await f.flush();
 await failure;
 assert.equal(f.batches.length,1);
 assert(!f.requests.slice(start).some(request=>request.route==='UserViews'));
});

test('R-7 malformed batch JSON uses the native item envelope instead of an empty library',async t=>{
 const f=await fixture(t,()=>[{status:200,body:{Items:null}}]);
 const reads=f.read('UserViews');
 await f.flush();
 assert.equal((await reads).Items[0].Id,'movies');
 assert.equal(f.batches.length,1);
});

test('R-7 queued Home reads are bounded and an owner has one active batch',async t=>{
 const pending=defer();
 const f=await fixture(t,(queries)=>f.batches.length===1?pending.promise:
  queries.map(({parameters})=>({status:200,body:{Items:[{Id:parameters.StartIndex}]}})));
 const reads=Array.from({length:10},(_,index)=>f.read('Items',{Limit:1,StartIndex:index}));
 await f.flush();
 assert.deepEqual(f.batches.map(row=>row.batch.length),[8]);
 pending.resolve(f.batches[0].batch.map(({parameters})=>({status:200,body:{Items:[{Id:parameters.StartIndex}]}})));
 await f.flush();
 assert.deepEqual(f.batches.map(row=>row.batch.length),[8,2]);
 assert.deepEqual((await Promise.all(reads)).map(row=>row.Items[0].Id),Array.from({length:10},(_,index)=>String(index)));
});

test('M-4 cancelled Home reads leave room for current reads in the next batch',async t=>{
 const pending=defer();
 const f=await fixture(t,queries=>f.batches.length===1?pending.promise:
  queries.map(({parameters})=>({status:200,body:{Items:[{Id:parameters.StartIndex}]}})));
 const active=f.read('UserViews');
 await f.flush();
 const retired=new f.w.AbortController();
 const cancelled=[];
 const current=[];
 for(let index=0;index<8;index++){
  if(index===0||index===4){
   cancelled.push(assert.rejects(f.read('Items',{Limit:1,StartIndex:index+100},retired.signal),
    {name:'StaleSessionError'}));
  }
  current.push(f.read('Items',{Limit:1,StartIndex:index}));
 }
 retired.abort();
 await Promise.all(cancelled);
 assert.equal(f.batches.length,1,'the first batch still owns the transport');
 pending.resolve([{status:200,body:{Items:[{Id:'views'}]}}]);
 await f.flush();
 assert.equal((await active).Items[0].Id,'views');
 const expected=Array.from({length:8},(_,index)=>String(index));
 assert.deepEqual((await Promise.all(current)).map(row=>row.Items[0].Id),expected);
 assert.deepEqual(f.batches.slice(1).map(({batch})=>batch.map(({parameters})=>parameters.StartIndex)),[expected]);
});

test('M-4 a settled Home batch releases the abort links it needed while running',async t=>{
 const f=await fixture(t,rows=>rows.map(()=>({status:200,body:{Items:[{Id:'views'}]}})));
 const prototype=f.w.AbortSignal.prototype;
 const add=prototype.addEventListener,remove=prototype.removeEventListener,attached=new Map();
 prototype.addEventListener=function(type,listener,options){
  if(type==='abort')attached.set(listener,this);
  return add.call(this,type,listener,options);
 };
 prototype.removeEventListener=function(type,listener,options){
  if(type==='abort')attached.delete(listener);
  return remove.call(this,type,listener,options);
 };
 const current=f.read('UserViews');
 await f.flush();
 assert.equal((await current).Items[0].Id,'views');
 assert.equal(f.batches.length,1);
 assert.equal([...attached.values()].filter(signal=>!signal.aborted).length,0,
  'an idle batching owner retains no abort links');
});

test('R-7 retiring the actor before a batch is sent issues no queued reads',async t=>{
 const f=await fixture(t,()=>{throw new Error('unexpected batch');});
 const outcome=assert.rejects(f.read('UserViews'),{name:'StaleSessionError'});
 f.setUser('other');
 await f.flush();
 await outcome;
 assert.equal(f.batches.length,0);
});

test('M-4 signing out clears the unsent Home batch timer immediately',async t=>{
 const f=await fixture(t,rows=>rows.map(()=>({status:200,body:{Items:[{Id:'new-actor'}]}})));
 const originalTimers=new Set(f.timers.keys());
 const retired=assert.rejects(f.read('Items',{Limit:1}),{name:'StaleSessionError'});
 const queuedTimers=[...f.timers.keys()].filter(id=>!originalTimers.has(id));
 assert.equal(queuedTimers.length,1,'the original account scheduled a batch');
 f.setUser(null);
 f.w.history.replaceState({},'','#/login');
 f.w.dispatchEvent(new f.w.Event('hashchange'));
 const oldTimerStillPending=f.timers.has(queuedTimers[0]);
 f.setUser('other');
 f.w.history.replaceState({},'','#/home');
 const current=f.read('UserViews');
 await f.flush();
 await retired;
 assert.equal((await current).Items[0].Id,'new-actor');
 assert.deepEqual(f.batches.map(batch=>batch.actor),['other']);
 assert.equal(oldTimerStillPending,false,'the retired account releases its timer before the next tick');
});

test('M-4 replacing native credentials discards the old account queue on the same client',async t=>{
 const f=await fixture(t,rows=>rows.map(({parameters})=>({status:200,body:{Items:[{Id:parameters.StartIndex}]}})));
 const originalTimers=new Set(f.timers.keys());
 const retired=assert.rejects(f.read('Items',{Limit:1,StartIndex:1}),{name:'StaleSessionError'});
 const queuedTimers=[...f.timers.keys()].filter(id=>!originalTimers.has(id));
 assert.equal(queuedTimers.length,1,'the old credentials scheduled a batch');
 f.client.accessToken=()=> 'new-native-token';
 const current=f.read('Items',{Limit:1,StartIndex:2});
 const oldTimerStillPending=f.timers.has(queuedTimers[0]);
 await f.flush();
 await retired;
 assert.equal((await current).Items[0].Id,'2');
 assert.deepEqual(f.batches.map(({batch})=>batch.map(({parameters})=>parameters.StartIndex)),[['2']]);
 assert.equal(oldTimerStillPending,false,'the old credentials release their timer before the next tick');
});

test('M-4 retiring Home drains unsent reads behind a dispatched batch',async t=>{
 const pending=defer();
 const f=await fixture(t,(rows,actor)=>actor==='viewer'?pending.promise:
  rows.map(()=>({status:200,body:{Items:[{Id:'new-actor'}]}})));
 const active=assert.rejects(f.read('UserViews'),{name:'StaleSessionError'});
 await f.flush();
 let queuedReleased=false;
 const queued=assert.rejects(f.read('Items',{Limit:1}),{name:'StaleSessionError'}).then(()=>{queuedReleased=true;});
 f.setUser('other');
 const current=f.read('UserViews');
 await f.flush();
 const releasedBeforeResponse=queuedReleased;
 pending.resolve([{status:200,body:{Items:[{Id:'old-actor'}]}}]);
 await f.flush();
 await Promise.all([active,queued]);
 assert.equal((await current).Items[0].Id,'new-actor');
 assert.deepEqual(f.batches.map(batch=>batch.actor),['viewer','other']);
 assert.equal(releasedBeforeResponse,true,'the old request cannot keep an unsent read pending');
});

for (const transport of ['batch','native fallback']) {
 test('M-4 signing out releases a dispatched Home '+transport+' read',async t=>{
  const pending=defer();
  const f=await fixture(t,(rows,actor)=>{
   if(actor!=='viewer')return rows.map(()=>({status:200,body:{Items:[{Id:'new-actor'}]}}));
   return transport==='batch'?pending.promise:Promise.reject({status:503});
  });
  const native=f.client.getJSON;
  let fallbackRequests=0;
  f.client.getJSON=url=>{
   if(transport!=='native fallback'||!new URL(url).searchParams.has('StartIndex'))return native.call(f.client,url);
   fallbackRequests++;
   return pending.promise;
  };
  let released=false;
  const retired=assert.rejects(f.read('Items',{Limit:1,StartIndex:17}),{name:'StaleSessionError'})
   .then(()=>{released=true;});
  await f.flush();
  assert.equal(f.batches.length,1);
  assert.equal(fallbackRequests,transport==='native fallback'?1:0);
  f.setUser(null);
  f.w.history.replaceState({},'','#/login');
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  await f.flush();
  const releasedBeforeResponse=released;
  f.setUser('other');
  f.w.history.replaceState({},'','#/home');
  const current=f.read('UserViews');
  await f.flush();
  assert.equal((await current).Items[0].Id,'new-actor');
  pending.reject({status:503});
  await retired;
  await f.flush();
  assert.deepEqual(f.batches.map(batch=>batch.actor),['viewer','other']);
  assert.equal(fallbackRequests,transport==='native fallback'?1:0);
  assert.equal(releasedBeforeResponse,true,'the old Jellyfin response cannot keep its caller pending');
 });
}

for (const transport of ['batch','native fallback']) {
 test('M-4 replacing native credentials releases a dispatched Home '+transport+' read',async t=>{
  const pending=defer();
  const f=await fixture(t,rows=>{
   if(f.batches.length>1)return rows.map(()=>({status:200,body:{Items:[{Id:'current-token'}]}}));
   return transport==='batch'?pending.promise:Promise.reject({status:503});
  });
  const native=f.client.getJSON;
  let fallbackRequests=0;
  f.client.getJSON=url=>{
   if(transport!=='native fallback'||!new URL(url).searchParams.has('StartIndex'))return native.call(f.client,url);
   fallbackRequests++;
   return pending.promise;
  };
  let released=false;
  const retired=assert.rejects(f.read('Items',{Limit:1,StartIndex:19}),{name:'StaleSessionError'})
   .then(()=>{released=true;});
  await f.flush();
  assert.equal(f.batches.length,1);
  assert.equal(fallbackRequests,transport==='native fallback'?1:0);
  f.client.accessToken=()=> 'replacement-native-token';
  const current=f.read('UserViews');
  await f.flush();
  assert.equal((await current).Items[0].Id,'current-token');
  const releasedBeforeResponse=released;
  pending.reject({status:503});
  await retired;
  await f.flush();
  assert.deepEqual(f.batches.map(batch=>batch.actor),['viewer','viewer']);
  assert.equal(fallbackRequests,transport==='native fallback'?1:0);
  assert.equal(releasedBeforeResponse,true,'a superseded transport cannot keep its caller pending');
 });
}

test('R-7 retiring an actor after an authentication or availability failure cannot replay its reads',async t=>{
 for(const status of [401,503]){
  const denied=defer();
  const f=await fixture(t,()=>denied.promise);
  const outcome=assert.rejects(f.read('UserViews'),{name:'StaleSessionError'});
  await f.flush();
  const start=f.requests.length;
  f.setUser('other');
  denied.reject({status});
  await outcome;
  assert(!f.requests.slice(start).some(request=>request.route==='UserViews'));
 }
});

test('R-7 native fallback surfaces a current failure and discards stale success and failure',async t=>{
 const waits=[defer(),defer(),defer()];
 const f=await fixture(t,()=>Promise.reject({status:503}));
 const native=f.client.getJSON;
 f.client.getJSON=url=>{
  const query=new URL(url).searchParams;
  return query.has('StartIndex')?waits[Number(query.get('StartIndex'))].promise:native.call(f.client,url);
 };
 const active=assert.rejects(f.read('Items',{Limit:1,StartIndex:0}),/native read failed/);
 const stale=waits.slice(1).map((_,i)=>assert.rejects(f.read('Items',{Limit:1,StartIndex:i+1}),{name:'StaleSessionError'}));
 await f.flush();
 waits[0].reject(new Error('native read failed'));
 await active;
 f.setUser('other');
 waits[1].resolve({Items:[{Id:'old response'}]});
 waits[2].reject(new Error('old request failed'));
 await Promise.all(stale);
});

test('R-7 a queued batch takes the native fallback once after the active batch fails',async t=>{
 const denied=defer();
 const f=await fixture(t,()=>denied.promise);
 const first=f.read('UserViews');
 await f.flush();
 const queued=f.read('Items',{Limit:1});
 denied.reject({status:503});
 await f.flush();
 assert.equal((await first).Items[0].Id,'movies');
 assert.equal((await queued).Items[0].Id,'movie0');
 assert.equal(f.batches.length,1);
});
