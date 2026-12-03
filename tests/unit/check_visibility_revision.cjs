const { within } = require('../../tools/test_support.cjs');
'use strict';
// F-01/F-02: real item membership and scan ownership, independent of implementation.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};};
const params={IncludeItemTypes:'Movie',Recursive:true,SortBy:'SortName',Limit:12};
async function fixture(t,options={}){
 const items=['hiddenonly','shared','visiblea','visibleb','visiblec'].map(id=>({Id:id,Name:id,SortName:id,Type:'Movie',MediaType:'Video',DateCreated:'2020-01-01T00:00:00Z',UserData:{}}));
 const byId=new Map(items.map(item=>[item.Id,item]));
 const membership={secret:['hiddenonly','shared'],publica:['shared','visiblea'],publicb:['visibleb'],publicc:['visiblec']};
 const views=Object.keys(membership).map(Id=>({Id,Name:Id,CollectionType:'movies'}));
 let notify=null,holdGlobal=null,holdVerify=null;const parents=[];
 const f=await runtime(t,{...options,beforeRun:(w,client)=>{client.subscribe=(_,callback)=>{notify=callback;return()=>{};};},response:async(route,q)=>{
  if(route==='UserViews')return {Items:views};
  if(route!=='Items')return;
  const parent=q.get('ParentId'),ids=q.get('Ids')?.split(',');parents.push(parent);
  if(!parent&&holdGlobal){const active=holdGlobal;holdGlobal=null;active.entered.resolve();await within(active.release.promise, 10000, 'Waiting for active.release.promise in check_visibility_revision.cjs');}
  if(parent==='publica'&&q.get('EnableTotalRecordCount')==='true'&&holdVerify){const active=holdVerify;holdVerify=null;active.entered.resolve();await within(active.release.promise, 10000, 'Waiting for active.release.promise in check_visibility_revision.cjs');}
  let rows=(parent?membership[parent]||[]:items.map(item=>item.Id)).map(id=>byId.get(id));
  if(ids)rows=rows.filter(item=>ids.includes(item.Id));
  const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit')||rows.length);
  return {Items:rows.slice(start,start+limit),TotalRecordCount:rows.length};
 }});
 await f.PrivateSettings.load();f.Prefs.values.libsHidden=['secret'];f.Visibility.reset();f.Visibility.watchClient();await f.Visibility.ready();
 return {...f,membership,items,byId,parents,notify:()=>notify(),hold:()=>{holdGlobal={entered:gate(),release:gate()};return holdGlobal;},holdVerification:()=>{holdVerify={entered:gate(),release:gate()};return holdVerify;}};
}
const ids=rows=>Array.from(rows,item=>item.Id);

test('VF-0476 Home media waits for current visibility and scopes reads when membership is unknown',async t=>{
 const f=await fixture(t),ready=f.Visibility.ready,release=gate();
 f.Prefs.values.libsHidden=[];
 await ready.call(f.Visibility);
 assert.deepEqual(Array.from(f.Visibility.hidden()),[]);
 f.Visibility.ready=async function(...args){
  await release.promise;
  return ready.apply(this,args);
 };
 const before=f.requests.length,pending=f.Data.items(params);
 try{
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.requests.slice(before).filter(x=>x.route==='Items').length,0,'media cannot start while visibility is unresolved');
  f.Prefs.values.libsHidden=['secret'];
 }finally{release.resolve();}
 assert.deepEqual(ids(await pending).sort(),['shared','visiblea','visibleb','visiblec']);

 f.Visibility.unknown.add('secret');
 const uncertain=f.requests.length,scoped=await f.Data.items(params);
 const queries=f.requests.slice(uncertain).filter(x=>x.route==='Items');
 assert(queries.length>0&&queries.every(x=>['publica','publicb','publicc'].includes(x.query.ParentId)),
  'unknown membership uses only confirmed visible parents');
 assert.deepEqual(ids(scoped).sort(),['shared','visiblea','visibleb','visiblec']);
});

test('F-01 visibility verification rejects an old actor even when the new actor hides no libraries',async t=>{
 const f=await fixture(t),old=f.Data.scope();f.setUser('other');await f.Prefs.load();await f.PrivateSettings.load();
 assert.equal(f.Visibility.hidden().length,0);
 await assert.rejects(f.Visibility.verified([{Id:'previous-private'}],old),error=>error.name==='VisibilityChangedError');
});

test('M-4 a library scan cannot publish after the same account starts a new session', async t => {
 const f = await runtime(t), entered = gate(), release = gate();
 await f.Visibility.ready();
 const scope = f.Data.scope(), scan = {};
 f.Visibility.captureRevision(scan, scope);
 const oldItem = {Id: 'old-library-result', UserData: {IsFavorite: true}};
 const currentItem = {Id: 'current-library-result', UserData: {IsFavorite: false}};
 const native = f.client.getJSON;
 const accepted = [];
 const accept = f.UserState.accept;
 f.UserState.accept = function (item) { accepted.push(item.Id); return accept.call(this, item); };
 let reads = 0;
 f.client.getJSON = async function (url) {
  if (new URL(url).searchParams.get('SearchTerm') !== 'held-library-scan') return native.call(this, url);
  if (++reads === 1) {
   entered.resolve();
   await release.promise;
   return {Items: [oldItem]};
  }
  return {Items: [currentItem]};
 };
 const query = {SearchTerm: 'held-library-scan'};
 const retired = f.Data.query(query, scan);
 try {
  await within(entered.promise, 10000, 'Waiting for the original library scan');
  f.setUser('other');
  const switched = f.Prefs.readRecord('other');
  const intervening = {}, staleCapture = {};
  f.Visibility.captureRevision(intervening, f.Data.scope());
  f.Visibility.captureRevision(staleCapture, scope);
  assert(f.Visibility.isCurrentRevision(intervening), 'an obsolete capture cannot retire the current session');
  f.setUser('viewer');
  const returned = f.Prefs.readRecord('viewer');
  await Promise.all([switched, returned]);
  assert(!f.Data.sessionLifetime.isActive(scope), 'an earlier session scope stays retired even when the actor tuple returns');
  const current = {};
  f.Visibility.captureRevision(current, f.Data.scope());

  release.resolve();
  assert.deepEqual(ids(await retired), [], 'the retired scan cannot publish the first session’s titles');
  assert(!f.Visibility.isCurrentRevision(scan));
  f.Visibility.captureRevision(scan, f.Data.scope());
  assert(!f.Visibility.isCurrentRevision(scan), 'recapturing visibility must not revive a retired scan');
  assert(!f.Visibility.isCurrentRevision(staleCapture), 'a request captured by an obsolete actor cannot become valid on return');
  assert.deepEqual(ids(await f.Data.query(query, current)), [currentItem.Id]);
  assert.deepEqual(accepted, [currentItem.Id], 'only current-session results enter user state');
 } finally {
  release.resolve();
  await retired;
 }
});

test('M-4 a filtered title scan cannot publish when its view retires during verification',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified,accepted=[],accept=f.UserState.accept;
 f.Visibility.verified=async function(items,scope){
  const safe=await verified.call(this,items,scope);entered.resolve();await release.promise;return safe;
 };
 f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 const view=new f.w.AbortController();
 let settled=false;
 const outcome=f.Data.items(params,undefined,view.signal).then(()=>{settled=true;return 'fulfilled';},error=>{settled=true;return error.name;});
 try{
  await within(entered.promise,10000,'Waiting for filtered titles to reach verification');
  view.abort();await f.flush();
  const cancelledBeforeVerification=settled;
  release.resolve();
  const result=await outcome;
  await f.flush();
  assert.deepEqual(accepted,[],'retired titles never enter user state');
  assert.equal(result,'StaleSessionError');
  assert.equal(cancelledBeforeVerification,true,'retirement does not wait for shared verification');
 }finally{release.resolve();}
});

test('M-4 a retired parent scan does not query titles after its library probe',async t=>{
 const f=await fixture(t),entered=gate(),release=gate();
 f.Visibility.unknown.add('secret');
 f.Data.emptyParent=async()=>{entered.resolve();await release.promise;return false;};
 const view=new f.w.AbortController();
 const before=f.requests.length;
 let settled=false;
 const outcome=f.Data.items(params,undefined,view.signal).then(()=>{settled=true;return 'fulfilled';},error=>{settled=true;return error.name;});
 try{
  await within(entered.promise,10000,'Waiting for the scoped library probe');
  view.abort();await f.flush();
  const cancelledBeforeProbe=settled;
  release.resolve();
  const result=await outcome;
  const requests=f.requests.slice(before).filter(request=>request.route==='Items'&&request.query.SortBy==='SortName');
  assert.equal(requests.length,0,'retired probes cannot issue a follow-up title query');
  assert.equal(result,'StaleSessionError');
  assert.equal(cancelledBeforeProbe,true,'retirement does not wait for the shared probe');
 }finally{release.resolve();}
});

test('F-01 an episode follows its series: hidden-only stays out, shared stays in',async t=>{
 const f=await fixture(t),episode={Id:'episodehidden',SeriesId:'hiddenonly',Type:'Episode'};
 f.byId.set(episode.Id,episode);f.membership.secret.push(episode.Id);
 const rows=await f.Visibility.verified([episode],f.Data.scope());
 assert.deepEqual(ids(rows),[],'an episode of a hidden-only series stays out');
 f.membership.publica.push('hiddenonly');f.notify();
 const shared=await f.Visibility.verified([episode],f.Data.scope());
 assert.deepEqual(ids(shared),[episode.Id],'the episode appears once its series is in a visible library');
});

test('F-01 next-up play target follows its series',async t=>{
 const f=await fixture(t),episode={Id:'episodehidden',SeriesId:'hiddenonly',Type:'Episode'};
 f.byId.set(episode.Id,episode);f.membership.secret.push(episode.Id);
 const getJSON=f.client.getJSON;f.client.getJSON=async url=>url.includes('Shows/NextUp')?{Items:[episode]}:getJSON(url);
 assert.equal(await f.Data.nextUpFor('hiddenonly'),null,'a hidden-only series gives no play target');
 f.membership.publica.push('hiddenonly');f.notify();
 assert.equal((await f.Data.nextUpFor('hiddenonly')).Id,episode.Id,'a series in a visible library gives a play target');
});

for(const operation of ['next-up','recent','recommendations'])test('F-01 '+operation+' does not start an old account request after a pending readiness check',async t=>{
 const f=await fixture(t),entered=gate(),release=gate();
 f.Visibility.ready=async()=>{entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');};
 const before=f.requests.length;
 const pending=operation==='next-up'?f.Data.nextUpFor('shared'):operation==='recent'?f.Data.recent():f.Data.because();
 await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.setUser('other');release.resolve();
 const result=await pending;
 assert.equal(operation==='recent'?result.length:result,operation==='recent'?0:null);
 assert.equal(f.requests.length,before,'an obsolete account cannot start a subsequent media query');
});

test('F-01 next-up play target is discarded when visibility changes after verification',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified,getJSON=f.client.getJSON;
 f.client.getJSON=async url=>url.includes('Shows/NextUp')?{Items:[f.items[2]]}:getJSON(url);
 f.Visibility.verified=async function(items,scope){const safe=await verified.call(this,items,scope);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return safe;};
 const pending=f.Data.nextUpFor('shared');await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();assert.equal(await pending,null);
});

test('F-01 Continue Watching does not combine batches from different visibility generations',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified;let checks=0;
 f.Visibility.verified=async function(items,scope){if(++checks===2){entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');}return verified.call(this,items,scope);};
 const pending=f.Data.continueWatching();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
});

for(const [stage,source] of [['first load','resume'],['partial retry','resume'],['first load','next-up']])test('M-4 retired Browse Continue Watching stops '+stage+' '+source+' before starting membership',async t=>{
 const f=await fixture(t),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;f.Prefs.rowsOn=()=>[];f.Data.hero=async()=>[];
 await f.Home.show(page);await f.flush();
 const actor=f.Data.scope(),getJSON=f.client.getJSON,requests=[];
 const visible={...f.byId.get('shared')},hidden={...f.byId.get('hiddenonly')};
 const envelope={Items:[visible,hidden],TotalRecordCount:2};
 const entered=gate(),released=gate();
 let initialPartial=stage==='partial retry',hold=true;
 f.client.getJSON=function(url){
  assert.equal(this,f.client);assert.equal(arguments.length,1);
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/Items'&&searchParams.get('Limit')==='5000')requests.push('inventory:'+searchParams.get('ParentId'));
  if(pathname==='/UserItems/Resume'){
   requests.push('resume');
   if(initialPartial||source!=='resume')return {Items:[]};
   if(hold){hold=false;entered.resolve();return released.promise.then(()=>envelope);}
   return envelope;
  }
  if(pathname==='/Shows/NextUp'){
   requests.push('next-up');
   if(initialPartial)return Promise.reject(new Error('Next Up unavailable'));
   if(source!=='next-up')return {Items:[]};
   if(hold){hold=false;entered.resolve();return released.promise.then(()=>envelope);}
   return envelope;
  }
  return getJSON.call(this,url);
 };
 t.after(released.resolve);
 f.Browse.open('continue');
 if(initialPartial){
  await f.flush();
  assert(f.Browse.state.all?._mqPartial);
  initialPartial=false;await f.advance(30000);
 }
 await within(entered.promise,10000,'Waiting for native '+source);
 const state=f.Browse.state,before=requests.slice();
 assert.deepEqual(before,stage==='first load'?['resume','next-up']:['resume','next-up','resume','next-up']);
 assert.equal(f.Visibility.membershipCache,null);
 f.Browse.detach();released.resolve();await f.flush();
 assert(f.Data.sessionLifetime.isActive(actor));
 assert.deepEqual(requests,before,'retirement prevents a new membership inventory');
 assert.equal(f.stateRequest(visible),undefined);
 assert.equal(f.stateRequest(hidden),undefined);
 assert(!state._mqPartialJob?.pending);
 assert.deepEqual(ids(await f.Data.continueWatching()),['shared'],'current Home data still verifies its own playback batch');
 assert.deepEqual(requests.slice(before.length),['resume','next-up','inventory:publica','inventory:publicb','inventory:publicc']);
 assert(f.UserState.isCurrentRevision(f.stateRequest(visible)));
});

for(const stage of ['settings readiness','membership verification'])test('M-4 Continue Watching releases a retired Browse view during '+stage,async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),ready=f.Visibility.ready,verify=f.Visibility.verified;
 const getJSON=f.client.getJSON,nativeReads=[];
 f.client.getJSON=function(url){
  const path=new URL(url).pathname;
  if(path==='/UserItems/Resume'||path==='/Shows/NextUp'){
   nativeReads.push(path);
   return Promise.resolve({Items:[f.byId.get(path==='/UserItems/Resume'?'shared':'visiblea')]});
  }
  return getJSON.call(this,url);
 };
 if(stage==='settings readiness')f.Visibility.ready=async function(){await ready.call(this);entered.resolve();await release.promise;};
 else f.Visibility.verified=async function(items,scope){
  const visible=await verify.call(this,items,scope);entered.resolve();await release.promise;return visible;
 };
 const view=new f.w.AbortController();let settled=false;
 const feed=f.BROWSE.resolve('continue').source;
 const outcome=feed.window(view.signal).then(()=>{settled=true;return 'fulfilled';},error=>{settled=true;return error.name;});
 try{
  await within(entered.promise,10000,'Waiting for Continue Watching '+stage);
  view.abort();await f.flush();
  const beforeRelease=settled;
  release.resolve();
  assert.equal(await outcome,'StaleSessionError');
  const expected=['/UserItems/Resume','/Shows/NextUp'];
  assert.deepEqual(nativeReads,stage==='settings readiness'?[]:expected);
  assert.equal(beforeRelease,true,'the retired feed settles before '+stage+' completes');
  assert.deepEqual(ids(await feed.window(new f.w.AbortController().signal)),['shared','visiblea']);
 }finally{release.resolve();}
});

for(const [key,method,live] of [['continue','continueWatching',false],['continue','continueWatching',true],
 ['recent','recent',false],['latestMovies','latest',false]])
test('M-4 Home teardown cancels a '+(live?'live ':'cold ')+key+' read',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),held=gate(),native=f.client.getJSON,load=f.Data[method];
 f.Home.unmount(tab);f.Prefs.rowsOn=()=>[key];f.Data.hero=async()=>[];
 const stale={Id:'retired-home-row',Name:'Retired Home row title',Type:'Movie',PremiereDate:new f.w.Date().toISOString()};
 let hold=!live,settled=false,errorName;
 f.Data[method]=function(...args){
  const pending=load.apply(this,args);
  if(hold)void pending.then(()=>{settled=true;},error=>{settled=true;errorName=error.name;});
  return pending;
 };
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  const selected=key==='continue'?pathname==='/UserItems/Resume':pathname==='/Items'&&searchParams.get('IncludeItemTypes')==='Movie'&&
   (key==='recent'?searchParams.has('MinPremiereDate'):searchParams.get('SortBy')==='DateCreated,SortName');
  if(selected){
   if(hold){entered.resolve();return held.promise.then(()=>({Items:[stale]}));}
   return Promise.resolve({Items:[f.movies[0]]});
  }
  if(pathname==='/Shows/NextUp'||key==='recent'&&pathname==='/Items'&&searchParams.has('MinPremiereDate'))return Promise.resolve({Items:[]});
  return native.call(this,url);
 };
 try{
  await f.Home.show(page);
  if(live){await f.flush();assert(f.Home.root.querySelector('.mqh-row[data-row="continue"] .mqh-card'));hold=true;f.Home.refreshLive('continue');}
  await within(entered.promise,10000,'Waiting for the actual '+key+' request');
  f.Home.unmount(tab);await f.flush();
  const cancelledBeforeDelivery=settled;
  held.resolve();await f.flush();
  assert.equal(typeof f.stateRequest(stale),'undefined','a retired Home row cannot stamp the late response');
  assert.equal(cancelledBeforeDelivery,true,'the retired row settles before Jellyfin replies');
  assert.equal(errorName,'StaleSessionError');
 }finally{held.resolve();}
});

test('M-4 retiring Home releases the Libraries row without cancelling shared views',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]}}),page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),release=gate(),native=f.client.getJSON,libraries=f.Data.libraries;
 f.Home.unmount(tab);f.Data.hero=async()=>[];f.Prefs.rowsOn=()=>['libraries'];
 const expected={Id:'fresh-libraries-view',Name:'Current library',CollectionType:'movies'};
 let waiting=false,reads=0,settled=false,result;
 f.Data.libraries=function(...args){
  waiting=true;f.Visibility.viewsAt=0;
  const pending=libraries.apply(this,args);
  void pending.then(()=>{settled=true;},error=>{settled=true;result=error.name;});
  return pending;
 };
 f.client.getJSON=function(url){
  if(!waiting||new URL(url).pathname!=='/UserViews')return native.call(this,url);
  reads++;entered.resolve();return release.promise.then(()=>({Items:[expected]}));
 };
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for the Libraries row views request');
  const active=f.Visibility.getViews();
  f.Home.unmount(tab);await f.flush();
  const settledBeforeDelivery=settled;
  release.resolve();assert.deepEqual(ids(await active),[expected.Id]);await f.flush();
  assert.equal(reads,1,'the active consumer shares the pending library list');
  assert.equal(settledBeforeDelivery,true,'the retired Libraries row settles while the shared request is still pending');
  assert.equal(result,'StaleSessionError');
 }finally{release.resolve();}
});

test('M-4 retiring Home does not stamp a late decade row',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]}}),page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),release=gate(),native=f.client.getJSON;
 f.Home.unmount(tab);f.Data.hero=async()=>[];f.Prefs.rowsOn=()=>['decades'];
 const stale={Id:'retired-decade-title',Name:'Retired decade title',Type:'Movie'};
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/Items'&&searchParams.get('Years')?.startsWith('1980,')){
   entered.resolve();return release.promise.then(()=>({Items:[stale]}));
  }
  return native.call(this,url);
 };
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for the first decade row');
  f.Home.unmount(tab);release.resolve();await f.flush();
  assert.equal(typeof f.stateRequest(stale),'undefined','a retired decade cannot stamp the late result');
 }finally{release.resolve();}
});

test('F-01 recommendation cannot retain a now-hidden source title after library change',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),getJSON=f.client.getJSON;
 f.Data.items=async()=>[{Id:'visiblea',Name:'Previously visible',Type:'Movie'}];
 f.client.getJSON=async url=>{if(url.includes('/Similar')){entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return {Items:[f.items[2]]};}return getJSON(url);};
 const pending=f.Data.because();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
});

test('F-01 recommendation rejects a source invalidated before its title is captured',async t=>{
 const f=await fixture(t);f.Data.items=async()=>{f.notify();return[{Id:'visiblea',Name:'Now hidden',Type:'Movie'}];};
 const before=f.requests.length;await assert.rejects(f.Data.because(),error=>error.name==='VisibilityChangedError');
 assert(!f.requests.slice(before).some(request=>request.route.includes('/Similar')),'a stale source cannot start recommendations');
});

for(const change of ['library','actor'])test('F-01 service metadata scan discards old results when '+change+' changes',async t=>{
 const f=await fixture(t),entered=gate(),release=gate();
 f.Data.items=async(_params,scan)=>{f.Visibility.captureRevision(scan,f.Data.scope());entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return[{Id:'previous',Tags:['Private']}];};
 const pending=f.Data.allServiceTitles();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');if(change==='library')f.notify();else f.setUser('other');release.resolve();
 if(change==='library')await assert.rejects(pending,error=>error.name==='VisibilityChangedError');else assert.deepEqual(ids(await pending),[]);
});

test('F-01 service discovery retries if its catalog becomes stale before publication',async t=>{
 const f=await fixture(t),scope=f.Data.scope();let calls=0;
 f.Services.catalog=async()=>{const scan={};f.Visibility.captureRevision(scan,scope);if(++calls===1){f.notify();return{scope,scan,titles:[{Tags:['Private']}]};}return{scope,scan,titles:[{Tags:['Current']}]};};
 const found=await f.Services.discover();assert.equal(calls,2);assert.deepEqual(Array.from(found.tags),['Current']);
});

for(const change of ['library','actor'])test('F-01 service browse cannot return a group after a '+change+' change',async t=>{
 const f=await fixture(t),entered=gate(),release=gate();f.Home.cache=null;
 f.Services.groups=()=>{entered.resolve();return release.promise;};
 const definition=f.BROWSE.resolve('service:netflix'),pending=definition.source.window();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');
 if(change==='library')f.notify();else f.setUser('other');release.resolve([{key:'netflix',shows:[{Id:'old-private'}]}]);
 if(change==='library')await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
 else assert.deepEqual(ids(await pending),[],'a previous account’s service group cannot reach the new account');
});

for(const change of ['notification','hidden','settings','actor'])test('F-01 service browse discards cold readiness after '+change+' changes',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),definition=f.BROWSE.resolve('service:netflix');let calls=0;
 f.Visibility.ready=async()=>{entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');};f.Services.groups=async()=>{calls++;return[];};
 const pending=definition.source.window();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');
 if(change==='notification')f.notify();else if(change==='hidden')f.Prefs.values.libsHidden=['secret','publica'];
 else if(change==='settings')f.Prefs.values.serviceGroups={hidden:['netflix'],custom:{}};else f.setUser('other');
 release.resolve();
 if(change==='actor')assert.deepEqual(ids(await pending),[]);else await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
 assert.equal(calls,0,'an obsolete readiness request never starts a service scan');
});

test('F-01 recommendations discard verified suggestions if visibility changes before returning',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified,getJSON=f.client.getJSON;
 f.Data.items=async()=>[{Id:'visiblea',Name:'Previously visible',Type:'Movie'}];
 f.client.getJSON=async url=>url.includes('/Similar')?{Items:[f.items[3]]}:getJSON(url);
 f.Visibility.verified=async function(items,scope){const safe=await verified.call(this,items,scope);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return safe;};
 const pending=f.Data.because();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
});

test('M-4 closing Home before watch history arrives prevents a late recommendations request',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),release=gate(),native=f.client.getJSON;
 f.Home.unmount(tab);f.Prefs.rowsOn=()=>['because'];f.Data.hero=async()=>[];
 const watched={Id:'recommendation-history',Name:'Watched title',Type:'Movie'};
 let similarReads=0;
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/Items'&&searchParams.get('SortBy')==='DatePlayed'){
   entered.resolve();return release.promise.then(()=>({Items:[watched]}));
  }
  if(pathname.endsWith('/Similar')){similarReads++;return Promise.resolve({Items:[f.movies[0]]});}
  return native.call(this,url);
 };
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for Home watch history');
  f.Home.unmount(tab);release.resolve();await f.flush();
  assert.equal(similarReads,0,'retired Home cannot start the recommendations query');
  assert.equal(typeof f.stateRequest(watched),'undefined','retired watch history is not stamped');
 }finally{release.resolve();}
});

for(const stage of ['Similar response','membership verification'])test('M-4 closing recommendation Browse releases its '+stage,async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),native=f.client.getJSON,verify=f.Visibility.verified;
 const item={...f.byId.get('visiblea')};
 f.Data.items=async()=>[{Id:'recommendation-history',Name:'Watched title',Type:'Movie'}];
 f.client.getJSON=function(url){
  if(!new URL(url).pathname.endsWith('/Similar'))return native.call(this,url);
  if(stage==='Similar response'){entered.resolve();return release.promise.then(()=>({Items:[item]}));}
  return Promise.resolve({Items:[item]});
 };
 if(stage==='membership verification')f.Visibility.verified=async function(items,scope){
  const safe=await verify.call(this,items,scope);entered.resolve();await release.promise;return safe;
 };
 const view=new f.w.AbortController();let settled=false;
 const feed=f.BROWSE.resolve('because').source;
 const outcome=feed.window(view.signal).then(()=>{settled=true;return 'fulfilled';},error=>{settled=true;return error.name;});
 try{
  await within(entered.promise,10000,'Waiting for '+stage);
  view.abort();await f.flush();const beforeRelease=settled;
  release.resolve();
  assert.equal(await outcome,'StaleSessionError');
  assert.equal(beforeRelease,true,'a retired recommendations view stops waiting immediately');
  assert.deepEqual(ids((await feed.window(new f.w.AbortController().signal)).items),['visiblea']);
 }finally{release.resolve();}
});

for(const stage of ['series lookup','series verification'])test('F-01 Released This Year discards results if visibility changes during '+stage,async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified,episode={Id:'recent-episode',Type:'Episode',SeriesId:'shared',PremiereDate:new f.w.Date().toISOString()};
 f.Data.items=async(query,scan)=>{if(scan)f.Visibility.captureRevision(scan,f.Data.scope());return query.IncludeItemTypes==='Episode'?[episode]:[];};
 f.Data.query=async()=>{if(stage==='series lookup'){entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');}return[{Id:'shared',Name:'Previously visible'}];};
 if(stage==='series verification')f.Visibility.verified=async function(items,scope){const safe=await verified.call(this,items,scope);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return safe;};
 const pending=f.Data.recent({movies:1,episodes:1,series:1,out:1});await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
});

test('F-01 Released This Year does not publish verified shows after an account switch',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified,accepted=[],accept=f.UserState.accept;
 const episode={Id:'recent-episode',Type:'Episode',SeriesId:'shared',PremiereDate:new f.w.Date().toISOString()};
 f.Data.items=async(query,scan)=>{if(scan)f.Visibility.captureRevision(scan,f.Data.scope());return query.IncludeItemTypes==='Episode'?[episode]:[];};
 f.Data.query=async()=>[{Id:'shared',Name:'Previous account show'}];
 f.Visibility.verified=async function(items,scope){const safe=await verified.call(this,items,scope);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return safe;};
 f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 const pending=f.Data.recent({movies:1,episodes:1,series:1,out:1});await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');
 f.setUser('other');release.resolve();assert.deepEqual(ids(await pending),[]);assert.deepEqual(accepted,[]);
});

for(const change of ['library','actor'])test('F-01 Released This Year discards completed episodes when '+change+' changes while movies are pending',async t=>{
 const f=await fixture(t),episodeReturned=gate(),movieEntered=gate(),movieRelease=gate(),accepted=[],accept=f.UserState.accept;
 const episode={Id:'recent-episode',Type:'Episode',SeriesId:'shared',PremiereDate:new f.w.Date().toISOString()};let seriesReads=0;
 f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 f.Data.items=async(query,scan)=>{
  if(query.IncludeItemTypes==='Episode'){f.Visibility.captureRevision(scan,f.Data.scope());episodeReturned.resolve();return [episode];}
  movieEntered.resolve();await within(movieRelease.promise, 10000, 'Waiting for movieRelease.promise in check_visibility_revision.cjs');return [{...f.items[2],PremiereDate:new f.w.Date().toISOString()}];
 };
 f.Data.query=async()=>{seriesReads++;return [{Id:'shared',Name:'Previous show'}];};
 const pending=f.Data.recent({movies:1,episodes:1,series:1,out:2});
 const result=change==='library'?assert.rejects(pending,error=>error.name==='VisibilityChangedError'):pending;
 await within(episodeReturned.promise, 10000, 'Waiting for episodeReturned.promise in check_visibility_revision.cjs');await within(movieEntered.promise, 10000, 'Waiting for movieEntered.promise in check_visibility_revision.cjs');await f.flush();
 if(change==='library')f.notify();else f.setUser('other');movieRelease.resolve();
 if(change==='library')await result;else assert.deepEqual(ids(await result),[]);
 assert.equal(seriesReads,0,'an obsolete episode selection cannot start a series lookup');
 assert.deepEqual(accepted,[],'neither old episode nor movie may update the current user state');
});

for(const stage of ['parallel movies','series lookup'])test('M-4 retired Browse Released This Year drops '+stage+' before publishing',async t=>{
 const f=await fixture(t),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;f.Prefs.rowsOn=()=>[];f.Data.hero=async()=>[];
 await f.Home.show(page);await f.flush();
 // The already-issued movie/episode scans may complete. Series hydration is a separate read.
 f.Prefs.values.libsHidden=[];
 await f.Visibility.ready();
 const date='2026-09-15T00:00:00.000Z';
 const movie={...f.byId.get('visiblea'),PremiereDate:date};
 const episode={...f.episode,Id:'recent-episode',SeriesId:'recent-series',PremiereDate:date};
 const series={...f.series[0],Id:'recent-series',Name:'Visible new series'};
 const entered=gate(),released=gate(),episodeReturned=gate(),native=f.client.getJSON,requests=[],accepted=[];
 const accept=f.UserState.accept;
 f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 let hold=true;
 f.client.getJSON=function(url){
  assert.equal(this,f.client);assert.equal(arguments.length,1);
  const {pathname,searchParams}=new URL(url);
  if(pathname!=='/Items')return native.call(this,url);
  let kind,item;
  if(searchParams.get('Ids')===series.Id){kind='series lookup';item=series;}
  else if(searchParams.has('MinPremiereDate')){
   if(searchParams.get('IncludeItemTypes')==='Movie'){kind='parallel movies';item=movie;}
   else if(searchParams.get('IncludeItemTypes')==='Episode'){kind='episode';item=episode;episodeReturned.resolve();}
  }
  if(!kind)return native.call(this,url);
  requests.push(kind);
  const envelope={Items:[item],TotalRecordCount:1};
  if(kind===stage&&hold){hold=false;entered.resolve();return released.promise.then(()=>envelope);}
  return envelope;
 };
 t.after(released.resolve);
 const actor=f.Data.scope();
 f.Browse.open('recent');
 await within(entered.promise,10000,'Waiting for Released This Year '+stage);
 await within(episodeReturned.promise,10000,'Waiting for the parallel episode response');await f.flush();
 const before=requests.slice(),state=f.Browse.state;
 assert.deepEqual(before,stage==='parallel movies'?['parallel movies','episode']:['parallel movies','episode','series lookup']);
 assert.equal(f.stateRequest(series),undefined);
 f.Browse.detach();released.resolve();await f.flush();
 assert(f.Data.sessionLifetime.isActive(actor));
 assert.deepEqual(requests,before,'retirement prevents a new series lookup after the parallel scans');
 assert.equal(f.stateRequest(series),undefined,'a late series response is not stamped');
 assert.equal(series._tag,undefined);assert.equal(movie._released,undefined);
 assert(!accepted.includes(series.Id));assert.equal(state.items.length,0);
 f.Browse.sync();await f.flush();
 assert.deepEqual(requests.slice(before.length),['parallel movies','episode','series lookup']);
 assert.deepEqual(new Set(ids(f.Browse.state.items)),new Set([movie.Id,series.Id]));
 assert.equal(series._tag,'New episode');
 assert(f.UserState.isCurrentRevision(f.stateRequest(series)));
});

test('T-RACE-2 equivalent index rebuild does not invalidate an in-flight first page',async t=>{
 const f=await fixture(t),generation=f.Visibility.viewsGeneration,before=f.requests.length;
 const getJSON=f.client.getJSON;
 f.client.getJSON=async function(url){
  const result=await getJSON.call(this,url);
  return new URL(url).pathname==='/UserViews'?{Items:result.Items.map(view=>({...view}))}:result;
 };
 const held=f.hold(),cache={actor:f.Data.scope(),rows:{}};
 const pending=f.Home.cached(cache,'test',()=>f.Data.items(params));
 try{
  await within(held.entered.promise,10000,'Waiting for the first unscoped native page');
  await f.advance(300000);await f.Visibility.ready();
 }finally{held.release.resolve();}
 const rows=await pending;
 assert.equal(f.Visibility.viewsGeneration,generation,'an equivalent rebuild keeps the visibility revision');
 assert.deepEqual(f.requests.slice(before).filter(({route})=>route==='Items'||route==='UserViews')
  .map(({route,query})=>[route,query.ParentId??null,query.StartIndex??null,query.Limit??null]),[
   ['Items',null,'0','36'],['UserViews',null,null,null],
   ...['publica','publicb','publicc'].map(parent=>['Items',parent,'0','5000'])
  ],'one native page, one refreshed view list and one inventory page per visible parent, without a retry');
 assert.deepEqual(ids(rows).sort(),['shared','visiblea','visibleb','visiblec']);
});

test('F-01 LibraryChanged invalidates an in-flight scan before a replacement index completes',async t=>{
 const f=await fixture(t),held=f.hold(),pending=f.Data.items(params);await within(held.entered.promise, 10000, 'Waiting for held.entered.promise in check_visibility_revision.cjs');
 try{f.membership.publica=f.membership.publica.filter(id=>id!=='visiblea');f.membership.secret.push('visiblea');f.notify();}
 finally{held.release.resolve();}
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError','the stale page cannot publish a newly hidden item');
});

test('F-01 an in-flight visible-parent row retries after a library notification',async t=>{
 const f=await fixture(t),entered=gate(),release=gate();f.Prefs.values.libsHidden=['secret','publicc'];await f.Visibility.ready();
 f.Data.emptyParent=async()=>false;let calls=0;
 f.Data.query=async()=>{if(++calls<=2){entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');}return [f.items[2]];};
 const cache={actor:f.Data.scope(),rows:{}},pending=f.Home.cached(cache,'test',()=>f.Data.items(params));
 await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();const result=await pending;
 assert(calls>=4,'the invalidated parent queries were retried');assert(ids(result).includes('visiblea'));
});

test('F-01 a notification before parent dispatch raises a retryable error',async t=>{
 const f=await fixture(t);f.Prefs.values.libsHidden=['secret','publicc'];await f.Visibility.ready();
 const visible=f.Visibility.visibleLibsFor;f.Visibility.visibleLibsFor=async function(types){const result=await visible.call(this,types);f.notify();return result;};
 const before=f.requests.length;await assert.rejects(f.Data.items(params),error=>error.name==='VisibilityChangedError');
 assert(!f.requests.slice(before).some(request=>request.route==='Items'&&/^public/.test(request.query.ParentId||'')));
});

for(const stage of ['native views read','visible-library selection'])test('F-01 hiding a parent during '+stage+' prevents its Items query',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),native=f.client.getJSON;
 f.Visibility.viewsAt=0;
 f.Visibility.unknown.add('secret');
 const hold=async()=>{entered.resolve();await within(release.promise,10000,'Waiting to release the library selection');};
 if(stage==='native views read') f.client.getJSON=async url=>{
  if(new URL(url).pathname==='/UserViews')await hold();
  return native(url);
 };
 else{
  const select=f.Visibility.visibleLibsFor;
  f.Visibility.visibleLibsFor=async function(types){const views=await select.call(this,types);await hold();return views;};
 }
 const start=f.parents.length;
 const pending=f.Data.items({ParentId:'publica',IncludeItemTypes:'Movie',Limit:2});
 try{
  await within(entered.promise,10000,'Waiting for the pending library selection');
  assert(await f.Prefs.save({libsHidden:['secret','publica']}));
 }finally{release.resolve();}
 assert.deepEqual(ids(await pending),[],'the outstanding row cannot publish newly hidden items');
 assert(!f.parents.slice(start).includes('publica'),'the newly hidden parent must not be queried');
 await f.Visibility.ready();
 f.Visibility.unknown.add('secret');
 assert.deepEqual(ids(await f.Data.items({ParentId:'publicb',IncludeItemTypes:'Movie',Limit:2})),['visibleb']);
});

for(const parent of [null,'publica'])test('F-01 hidden-filter changes during '+(parent?'parent':'unfiltered')+' reads cannot publish or accept old data',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),accepted=[],original=f.UserState.accept;
 f.Prefs.values.libsHidden=[];await f.Visibility.ready();f.UserState.accept=function(item){accepted.push(item.Id);return original.call(this,item);};
 f.Data.query=async()=>{entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return [f.items[0]];};
 const pending=f.Data.items(parent?{ParentId:parent,Limit:1}:{Limit:1});await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.Prefs.values.libsHidden=['secret'];release.resolve();
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.deepEqual(accepted,[]);
});

for(const mode of ['page'])test('F-01 '+mode+' verifies Ids even when Jellyfin ignores ParentId',async t=>{
 const f=await fixture(t);f.Prefs.values.libsHidden=['secret','publicb','publicc'];await f.Visibility.ready();
 const getJSON=f.client.getJSON;f.Data.emptyParent=async()=>false;
 f.client.getJSON=async url=>{const query=new URL(url).searchParams;if(query.has('ParentId')&&query.has('Ids'))return{Items:[f.items[0],f.items[2]],TotalRecordCount:2};return getJSON(url);};
 const query={Ids:'hiddenonly,visiblea',IncludeItemTypes:'Movie',Limit:2};
 const result=(await f.Data.page(query,0,2)).items;
 assert.deepEqual(ids(result),['visiblea']);
});

for(const mode of ['items','explicit-page-unknown'])test('F-01 '+mode+' scans past hidden IDs when Jellyfin ignores ParentId',async t=>{
 const f=await fixture(t),hidden=Array.from({length:10},(_,index)=>({Id:'extra'+index,Type:'Movie'}));
 hidden.forEach(item=>{f.byId.set(item.Id,item);f.membership.secret.push(item.Id);});
 f.Prefs.values.libsHidden=mode==='items'?['secret','publicc']:['secret'];await f.Visibility.ready();
 if(mode==='explicit-page-unknown'){f.Visibility.unknown.add('secret');f.Visibility.ready=async()=>{};}
 const getJSON=f.client.getJSON;f.Data.emptyParent=async()=>false;
 f.client.getJSON=async url=>{const q=new URL(url).searchParams;if(q.has('ParentId')&&q.has('Ids')){
  const all=q.get('Ids').split(',').map(id=>f.byId.get(id)).filter(Boolean);return{Items:all.slice(0,Number(q.get('Limit'))),TotalRecordCount:all.length};
 }return getJSON(url);};
 const query={Ids:hidden.map(item=>item.Id).concat('visiblea').join(','),IncludeItemTypes:'Movie',Limit:1};
 const result=mode==='items'?await f.Data.items(query):(await f.Data.page({...query,ParentId:'publica'},0,hidden.length+1)).items;
 assert.deepEqual(ids(result),['visiblea']);
});

test('F-01 a merged ID query cannot publish after a library notification during verification',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified;
 f.Prefs.values.libsHidden=['secret','publicc'];await f.Visibility.ready();f.Data.emptyParent=async()=>false;
 f.Data.query=async()=>[f.items[0],f.items[2]];
 f.Visibility.verified=async function(items,scope){const safe=await verified.call(this,items,scope);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return safe;};
 const accepted=[],accept=f.UserState.accept;f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 const pending=f.Data.items({Ids:'hiddenonly,visiblea',IncludeItemTypes:'Movie',Limit:2});await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.deepEqual(accepted,[]);
});

test('F-16 Home reads no library that is off in feeds, and its titles still never show',async t=>{
 const f=await fixture(t),secret=()=>f.parents.filter(id=>id==='secret').length;
 assert.equal(secret(),0,'getting ready reads nothing from that library');
 const late={...f.items[0],Id:'latesecret',Name:'latesecret'};f.items.push(late);f.byId.set(late.Id,late);f.membership.secret.push(late.Id);
 const rows=await f.Data.items({IncludeItemTypes:'Movie',Recursive:true,Limit:10});
 assert.equal(secret(),0,'nor does reading a row');
 assert(!ids(rows).includes('hiddenonly'),'a title only in that library never shows');
 assert(!ids(rows).includes('latesecret'),'nor does one added to it after the page opened');
 assert(ids(rows).includes('shared'),'a title shared with a visible library stays');
});

test('F-01 a library notification during start-up discards staged rows and starts over at once',async t=>{
 let notify;const f=await runtime(t,{home:true,beforeRun:(_w,client)=>{client.subscribe=(_types,handler)=>{notify=handler;return()=>{};};}});
 const page=f.document.querySelector('#indexPage'),first=gate();f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Visibility.reset();f.Visibility.watchClient();
 f.Prefs.values.libsHidden=['secret'];f.Prefs.rowsOn=()=>['continue','latestMovies'];f.Data.hero=async()=>[];let starts=0,latest=0;
 f.Data.continueWatching=()=>++starts===1?first.promise:Promise.resolve([]);
 f.Data.latest=async()=>{latest++;return f.movies.slice(0,3).map(item=>({...item,Name:latest===1?'Staged private':'Current visible'}));};
 await f.Home.show(page);await f.flush();assert(latest>0,'the later row completed while the first was held');
 notify();first.resolve([f.episode]);await f.flush();
 assert(f.Home.root.querySelector('.mqh-card[data-id] [aria-label="Current visible"]'),'the new render shows current rows with no five second wait');
 assert.equal(f.Home.root.querySelector('[aria-label="Staged private"]'),null,'the row read before the change never commits');
});

test('T-RACE-1 and T-RACE-3 Home rows retry a rebuild with a newly hidden library',async t=>{
 const f=await fixture(t),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;
 const rows=[['DateCreated,SortName','latestMovies'],['DateCreated','mylist']];
 f.Prefs.rowsOn=()=>rows.map(([,key])=>key);f.Data.hero=async()=>[];
 f.membership.publicb.push('shared');
 for(const item of f.items)item.UserData.IsFavorite=true;
 const nativeRows=new Map(rows.map(([sort,key])=>[sort,{key,entered:gate(),release:gate(),parents:[]}]));
 const held=[...nativeRows.values()],before=f.requests.length;
 const getJSON=f.client.getJSON;
 f.client.getJSON=async function(url){
  const {pathname,searchParams}=new URL(url),read=nativeRows.get(searchParams.get('SortBy'));
  const result=await getJSON.call(this,url);
  if(pathname==='/Items'&&read){
   const parent=searchParams.get('ParentId');
   read.parents.push(parent);
   if(!parent&&read.parents.length===1){
    read.entered.resolve();
    await within(read.release.promise,10000,'Waiting to release the held Home row');
   }
  }
  return result;
 };
 const expected=['shared','visibleb','visiblec'],painted=[];
 try{
  await f.Home.show(page);
  await within(Promise.all(held.map(read=>read.entered.promise)),10000,'Waiting for both native Home rows');
  const root=f.Home.root,observer=new f.w.MutationObserver(records=>{
   for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1){
    if(node.matches('.mqh-card[data-id]'))painted.push(node.dataset.id);
    for(const card of node.querySelectorAll('.mqh-card[data-id]'))painted.push(card.dataset.id);
   }
  });
  observer.observe(root,{childList:true,subtree:true});
  assert.equal(root.querySelectorAll('.mqh-card[data-id]').length,0);
  assert.deepEqual(held.map(read=>read.parents),[[null],[null]]);
  f.Prefs.values.libsHidden=['secret','publica'];
  await f.advance(300000);await f.Visibility.ready();
  assert.equal(f.requests.slice(before).filter(request=>request.route==='UserViews').length,1,'the native rebuild completed before either response');
  assert.deepEqual(Array.from(await f.Visibility.visibleLibsFor('Movie'),view=>view.Id),['publicb','publicc']);
  nativeRows.get('DateCreated').release.resolve();await f.flush();
  nativeRows.get('DateCreated,SortName').release.resolve();await f.flush();
  for(const {key,parents} of held){
   assert.deepEqual(parents,[null,'publicb','publicc'],'the row retries only the visible native parents');
   const row=root.querySelector('.mqh-row[data-row="'+key+'"]:not([hidden])');
   assert(row&&!row.classList.contains('mqh-load-error'));
   assert.deepEqual(Array.from(row.querySelectorAll('.mqh-card[data-id]'),card=>card.dataset.id).sort(),expected);
  }
  assert.deepEqual([...new Set(painted)].sort(),expected,'no held result paints a hidden-only title');
 }finally{for(const read of held)read.release.resolve();}
});

test('T-RACE-7 an account switch retires both held native Home rows',async t=>{
 const f=await fixture(t),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;f.CFG.rows=['latestMovies','mylist'];f.Data.hero=async()=>[];
 for(const item of f.items)item.UserData.IsFavorite=true;
 const retired=f.Data.scope().uid,held=new Map(['DateCreated,SortName','DateCreated'].map(sort=>[sort,{entered:gate(),release:gate()}]));
 const reads=[],logs=[],painted=[],getJSON=f.client.getJSON;
 f.w.console.warn=(...args)=>logs.push(args);f.w.console.error=(...args)=>logs.push(args);
 f.client.getJSON=async function(url){
  const {pathname,searchParams:q}=new URL(url),user=q.get('userId'),sort=q.get('SortBy');
  if(pathname==='/DisplayPreferences/velvetfin'&&user==='replacement')return {CustomPrefs:{libsCustom:'1',libsHidden:'secret'}};
  const result=await getJSON.call(this,url),read=held.get(sort);
  if(pathname==='/Items'&&read&&!q.has('ParentId')){
   reads.push([user,sort]);
   if(user===retired){
    read.entered.resolve();await within(read.release.promise,10000,'Waiting to release the former account’s Home row');
    if(sort==='DateCreated')throw new f.VisibilityChangedError();
   }
  }
  return result;
 };
 try{
  await f.Home.show(page);
  await within(Promise.all([...held.values()].map(read=>read.entered.promise)),10000,'Waiting for the former account’s native rows');
  const oldRoot=f.Home.root,observe=new f.w.MutationObserver(records=>{
   for(const record of records)for(const node of record.addedNodes)if(node.nodeType===1){
    if(node.matches('.mqh-card[data-id]'))painted.push(node.dataset.id);
    for(const card of node.querySelectorAll('.mqh-card[data-id]'))painted.push(card.dataset.id);
   }
  });
  observe.observe(oldRoot,{childList:true,subtree:true});
  observe.observe(page,{childList:true,subtree:true});
  for(const [index,item] of f.items.entries()){
   if(item.Id==='hiddenonly')continue;
   const current={...item,Id:'current-'+item.Id,Name:'Current '+item.Id};
   f.byId.set(current.Id,current);f.items[index]=current;
   for(const parent of Object.keys(f.membership))f.membership[parent]=f.membership[parent].map(id=>id===item.Id?current.Id:id);
  }
  f.setUser('replacement');f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
  const currentRoot=f.Home.root,expected=['current-shared','current-visiblea','current-visibleb','current-visiblec'];
  assert(!oldRoot.isConnected);assert.equal(page.querySelectorAll('.mqh-root').length,1);
  assert(currentRoot.isConnected&&currentRoot!==oldRoot);
  held.get('DateCreated').release.resolve();held.get('DateCreated,SortName').release.resolve();await f.flush();
  assert.equal(f.Home.root,currentRoot);
  assert.deepEqual(reads.sort(),[...held.keys()].flatMap(sort=>[[retired,sort],['replacement',sort]]).sort());
  for(const key of ['latestMovies','mylist']){
   const row=currentRoot.querySelector('[data-row="'+key+'"]:not([hidden])');
   assert(row&&!row.classList.contains('mqh-load-error'));
   assert.deepEqual(Array.from(row.querySelectorAll('.mqh-card[data-id]'),card=>card.dataset.id).sort(),expected);
  }
  assert.deepEqual([...new Set(painted)].sort(),expected,'only replacement cards may paint during the handoff');
  assert.deepEqual(logs,[],'the retired visibility abort must not become a warning or error');
 }finally{for(const read of held.values())read.release.resolve();}
});

test('F-01 a visibility change during live refresh keeps the last safe row and schedules a later read',async t=>{
 const f=await runtime(t,{home:true}),pending=gate(),entered=gate(),root=f.Home.root,cache=f.Home.cache;
 const previous=root.querySelector('.mqh-row[data-row="continue"]');assert(previous);
 f.Data.continueWatching=()=>{entered.resolve();return pending.promise;};f.Home.refreshLive('continue');await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');
 f.Visibility.index=new Set(['new-hidden-item']);pending.resolve([{...f.episode,Id:'stale-episode'}]);await f.flush();
 assert.equal(root.querySelector('.mqh-row[data-row="continue"]'),previous);assert(f.Home.dirty.has('continue'));
 assert(!JSON.stringify(cache.rows.continue||[]).includes('stale-episode'));
});

for(const change of ['library','actor'])test('F-01 '+change+' change during membership verification prevents publication',async t=>{
 const f=await fixture(t),held=f.holdVerification(),accepted=[],original=f.UserState.accept;
 f.UserState.accept=function(item){accepted.push(item.Id);return original.call(this,item);};
 const pending=f.Data.items(params);await within(held.entered.promise, 10000, 'Waiting for held.entered.promise in check_visibility_revision.cjs');
 if(change==='library')f.notify();else f.setUser('other');held.release.resolve();
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.deepEqual(accepted,[]);
});

function holdNativePage(t,f){
 const held=gate(),entered=gate(),getJSON=f.client.getJSON,requests=[];
 const item={Id:'shared',Name:'shared',Type:'Movie',UserData:{}};
 const envelope={Items:[item],TotalRecordCount:19};
 let hold=true;
 f.client.getJSON=function(url){
  assert.equal(this,f.client);
  assert.equal(arguments.length,1,'Velvetfin keeps the native getJSON signature');
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/Items'&&searchParams.get('EnableTotalRecordCount')==='true'){
   const parent=searchParams.get('ParentId');
   if(searchParams.get('Limit')==='5000')requests.push('inventory:'+parent);
   else if(parent==='publica'){
    requests.push('page');
    if(hold){hold=false;entered.resolve();return held.promise;}
   }
  }
  return getJSON.call(this,url);
 };
 const release=()=>held.resolve(envelope);
 t.after(release);
 return {item,requests,release,entered:entered.promise};
}

test('M-4 a retired native Items page cannot start fresh membership inventory',async t=>{
 const f=await fixture(t),held=holdNativePage(t,f),actor=f.Data.scope(),lifetime=new AbortController();
 const query={ParentId:'publica',IncludeItemTypes:'Movie'};
 const read=signal=>f.Data.page(query,0,2,undefined,undefined,signal);
 assert.equal(f.Visibility.membershipCache,null);
 const outcome=read(lifetime.signal).then(()=>null,error=>error);
 await within(held.entered,10000,'Waiting for the native Items response');
 assert.deepEqual(held.requests,['page'],'inventory has not started while the native response is pending');
 lifetime.abort();held.release();
 const retired=await outcome;
 assert(f.Data.sessionLifetime.isActive(actor),'the view retires under the same account');
 assert.deepEqual(held.requests,['page'],'retirement prevents a new membership inventory request');
 assert.equal(f.stateRequest(held.item),undefined,'retired native metadata is not stamped');
 assert.equal(retired?.name,'StaleSessionError');
 assert.equal(f.Visibility.membershipCache,null);
 await assert.rejects(read(lifetime.signal),{name:'StaleSessionError'});
 assert.deepEqual(held.requests,['page'],'an already retired page starts no native request');
 const fresh=await read(new AbortController().signal);
 assert.deepEqual(held.requests,['page','page','inventory:publica','inventory:publicb','inventory:publicc']);
 assert.deepEqual(ids(fresh.items),['shared','visiblea']);
 assert.equal(fresh.total,2);assert.equal(fresh.next,2);assert(fresh.done);
 assert(f.UserState.isCurrentRevision(f.stateRequest(fresh.items[0])));
});

test('M-4 Browse retires native page ownership when its view detaches',async t=>{
 const f=await fixture(t),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;f.Prefs.rowsOn=()=>[];f.Data.hero=async()=>[];
 await f.Home.show(page);await f.flush();
 const views=f.Visibility.views;assert(views);
 for(const view of views)if(view.Id!=='secret'&&view.Id!=='publica')view.CollectionType='music';
 const held=holdNativePage(t,f);
 f.Browse.open('latestMovies');await within(held.entered,10000,'Waiting for the native Browse Items response');
 f.Browse.detach();held.release();await f.flush();
 assert.equal(f.stateRequest(held.item),undefined,'retired native metadata is not stamped');
 assert.equal(f.Browse.node,null);
 f.Browse.sync();await f.flush();
 assert.deepEqual(held.requests,['page','page']);
 assert.deepEqual(ids(f.Browse.state.items),['shared','visiblea']);
});

test('M-4 a native page failure retains its identity only while the view is active',async t=>{
 const f=await fixture(t),query={ParentId:'publica',IncludeItemTypes:'Movie'};
 const failure=new Error('Native Items failure');
 const getJSON=f.client.getJSON;
 const entered=gate(),release=gate();
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  if(pathname!=='/Items'||searchParams.get('ParentId')!=='publica')return getJSON.call(this,url);
  entered.resolve();
  return release.promise.then(()=>{throw failure;});
 };
 const read=signal=>f.Data.page(query,0,2,undefined,undefined,signal);
 const lifetime=new AbortController();
 const stale=assert.rejects(read(lifetime.signal),{name:'StaleSessionError'});
 await within(entered.promise,10000,'Waiting for the failing native Items response');
 lifetime.abort();release.resolve();await stale;
 await assert.rejects(read(new AbortController().signal),error=>error===failure);
});

for(const stage of ['settings readiness','library selection','parent selection','direct membership','filtered membership'])
test('M-4 Browse releases a retired page during '+stage,async t=>{
 const f=await fixture(t),entered=gate(),release=gate();
 const hold=method=>async function(...args){const value=await method.apply(this,args);entered.resolve();await release.promise;return value;};
 if(stage==='settings readiness')f.Visibility.ready=hold(f.Visibility.ready);
 else if(stage.endsWith('selection'))f.Visibility.visibleLibsFor=hold(f.Visibility.visibleLibsFor);
 else f.Visibility.verified=hold(f.Visibility.verified);
 if(stage==='parent selection')f.Visibility.unknown.add('secret');
 const query=stage==='parent selection'||stage==='direct membership'?{...params,ParentId:'publica'}:params;
 const view=new f.w.AbortController();let settled=false;
 const outcome=f.Data.page(query,0,2,undefined,undefined,view.signal).then(()=>{settled=true;return 'fulfilled';},error=>{settled=true;return error.name;});
 try{
  await within(entered.promise,10000,'Waiting for '+stage);
  view.abort();await f.flush();
  const beforeRelease=settled;
  release.resolve();
  assert.equal(await outcome,'StaleSessionError');
  assert.equal(beforeRelease,true,'the retired page stops waiting before '+stage+' completes');
 }finally{release.resolve();}
});

async function openFilteredBrowse(t){
 const f=await fixture(t),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;f.Prefs.rowsOn=()=>[];f.Data.hero=async()=>[];
 await f.Home.show(page);await f.flush();
 assert.equal((await f.Visibility.visibleLibsFor('Movie')).length,3);
 assert.equal(f.Visibility.membershipCache,null);
 const accepted=[],accept=f.UserState.accept;
 f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 const global=[],inventory=[],getJSON=f.client.getJSON;
 const hidden=Array.from({length:99},(_,n)=>({Id:'private'+n,Name:'Hidden title '+n,Type:'Movie',UserData:{IsFavorite:true}}));
 for(const item of hidden){f.byId.set(item.Id,item);f.membership.secret.push(item.Id);}
 const rows=[...hidden,f.byId.get('shared'),...f.items.filter(item=>item.Id!=='shared')];
 const entered=gate(),release=gate();let hold=true;
 f.client.getJSON=function(url){
  assert.equal(this,f.client);assert.equal(arguments.length,1);
  const {pathname,searchParams}=new URL(url),parent=searchParams.get('ParentId'),limit=searchParams.get('Limit');
  if(pathname==='/Items'&&limit==='5000')inventory.push(parent);
  if(pathname==='/Items'&&!parent&&limit==='100'){
   const start=Number(searchParams.get('StartIndex'));
   global.push(start);
   const envelope={Items:rows.slice(start,start+100),TotalRecordCount:rows.length};
   if(hold){hold=false;entered.resolve();return release.promise.then(()=>envelope);}
   return envelope;
  }
  return getJSON.call(this,url);
 };
 t.after(release.resolve);
 f.Browse.open('latestMovies');
 await within(entered.promise,10000,'Waiting for the unscoped native Browse response');
 assert.deepEqual(global,[0]);assert.deepEqual(inventory,[]);
 return {f,global,inventory,accepted,release:release.resolve,first:hidden[0]};
}

test('M-4 retired filtered Browse drops a native window before requesting membership',async t=>{
 const {f,global,inventory,accepted,release,first}=await openFilteredBrowse(t);
 const actor=f.Data.scope();
 f.Browse.detach();release();await f.flush();
 assert(f.Data.sessionLifetime.isActive(actor));
 assert.deepEqual(inventory,[],'a retired filtered view must not start visible membership');
 assert.deepEqual(global,[0],'it must not dispatch another native window');
 assert.deepEqual(accepted,[]);assert.equal(f.stateRequest(first),undefined);
 f.Browse.sync();await f.flush();
 assert.deepEqual(global,[0,0,100]);
 assert.deepEqual(inventory,['publica','publicb','publicc']);
 assert.deepEqual(ids(f.Browse.state.items),['shared','visiblea','visibleb','visiblec']);
 assert.deepEqual([...new Set(accepted)],['shared','visiblea','visibleb','visiblec']);
});

test('M-4 filtered Browse retirement leaves shared membership reusable',async t=>{
 const {f,global,inventory,accepted,release}=await openFilteredBrowse(t);
 const held=f.holdVerification();
 t.after(held.release.resolve);
 release();await within(held.entered.promise,10000,'Waiting for shared visible membership');
 assert.deepEqual(inventory,['publica','publicb','publicc']);
 const shared=f.Visibility.verified([f.byId.get('shared')],f.Data.scope());
 f.Browse.detach();held.release.resolve();
 assert.deepEqual(ids(await shared),['shared']);
 await f.flush();
 assert.deepEqual(global,[0],'late membership must not start another window for the retired view');
 assert.deepEqual(accepted,[]);
 assert.deepEqual(inventory,['publica','publicb','publicc'],'the second consumer shares the same requests');
 assert(f.Visibility.membershipCache);
});

for(const surface of ['direct-row','direct-page','browse-ids-page','filtered-page'])for(const change of ['library','actor'])test('F-01 '+surface+' discards verified data when '+change+' changes before publication',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),verify=f.Visibility.verified,scope=f.Data.scope(),scan={};
 const accepted=[],accept=f.UserState.accept;f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 f.Visibility.captureRevision(scan,scope);f.Visibility.verified=async function(items,owner){const safe=await verify.call(this,items,owner);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return safe;};
 let pending;
 if(surface==='direct-row')pending=f.Data.items({ParentId:'publica',IncludeItemTypes:'Movie',Limit:2});
 else if(surface==='direct-page')pending=f.Data.page({ParentId:'publica',IncludeItemTypes:'Movie'},0,2);
 else if(surface==='browse-ids-page')pending=f.Data.page({Ids:'shared,visiblea',IncludeItemTypes:'Movie'},0,2,null);
 else pending=f.Data.pageFiltered(params,0,2,scan);
 await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');if(change==='library')f.notify();else f.setUser('other');release.resolve();
 if(change==='library')await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
 else {const result=await pending;assert.equal(Array.isArray(result)?result.length:result.items.length,0);}
 assert.deepEqual(accepted,[],'stale items never update the current user state');
});

for(const change of ['library','actor'])test('F-01 Browse discards the page response when '+change+' changes during a read',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),accepted=[],accept=f.UserState.accept;
 f.UserState.accept=function(item){accepted.push(item.Id);return accept.call(this,item);};
 f.Data.query=async()=>{entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return [f.items[2]];};
 const pending=f.Data.page(params,0,2,null);
 const result=change==='library'?assert.rejects(pending,error=>error.name==='VisibilityChangedError'):pending;
 await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');if(change==='library')f.notify();else f.setUser('other');release.resolve();
 if(change==='library')await result;else assert.deepEqual(ids((await result).items),[]);
 assert.deepEqual(accepted,[],'responses from the old visibility scope cannot update user state');
});

for(const stage of ['readiness','library-selection','unknown-parent-selection'])test('F-01 See all retries when library visibility changes during '+stage,async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),ready=f.Visibility.ready,visible=f.Visibility.visibleLibsFor;let calls=0;
 if(stage==='readiness')f.Visibility.ready=function(){if(++calls===2){entered.resolve();return release.promise;}return ready.call(this);};
 else f.Visibility.visibleLibsFor=async function(types){const views=await visible.call(this,types);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');return views;};
 if(stage==='unknown-parent-selection')f.Visibility.unknown.add('secret');
 const before=f.requests.length,pending=f.Data.page(stage==='unknown-parent-selection'?{ParentId:'publica',IncludeItemTypes:'Movie'}:params,0,2);
 await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
 assert(!f.requests.slice(before).some(request=>request.route==='Items'&&request.query.EnableTotalRecordCount==='true'),'no stale page query may start');
});

test('F-01 in-place library metadata changes invalidate an in-flight inventory',async t=>{
 const f=await fixture(t),held=f.holdVerification(),pending=f.Visibility.verified([f.items[2]],f.Data.scope());
 await within(held.entered.promise, 10000, 'Waiting for held.entered.promise in check_visibility_revision.cjs');f.Visibility.views.find(view=>view.Id==='publicc').CollectionType='tvshows';held.release.resolve();
 await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
});

for(const change of ['library','actor'])test('F-01 '+change+' change during library-list retrieval prevents a stale membership scan',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),getJSON=f.client.getJSON,scope=f.Data.scope();
 f.Visibility.viewsAt=0;let held=false;
 f.client.getJSON=async url=>{
  if(new URL(url).pathname==='/UserViews'&&!held){held=true;entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');}
  return getJSON(url);
 };
 const before=f.requests.length,pending=f.Visibility.verified([f.items[2]],scope);
 const rejected=assert.rejects(pending,error=>error.name==='VisibilityChangedError');
 await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');if(change==='library')f.notify();else f.setUser('other');release.resolve();await rejected;
 assert(!f.requests.slice(before).some(request=>request.route==='Items'&&request.query.EnableTotalRecordCount==='true'),
  'a stale library-list read cannot start membership enumeration');
 assert.equal(f.Visibility.membershipCache,null,'no prior-account membership snapshot can be published');
});

for(const change of ['a library notification','an account change'])test('M-4 '+change+' releases the shared membership scan',async t=>{
 const f=await fixture(t),scope=f.Data.scope(),entered=gate(),held=gate();
 const stale={Id:'retired-membership-page'},getJSON=f.client.getJSON;
 let heldParent=false,result;
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  if(!heldParent&&pathname==='/Items'&&searchParams.get('ParentId')==='publica'&&searchParams.get('Limit')==='5000'){
   heldParent=true;entered.resolve();return held.promise;
  }
  return getJSON.call(this,url);
 };
 const retired=f.Visibility.verified([f.items[2]],scope).catch(error=>{result=error.name;});
 try{
  await within(entered.promise,10000,'Waiting for the old membership page');
  if(change==='a library notification')f.notify();
  else{f.setUser('next');f.w.dispatchEvent(new f.w.Event('popstate'));}
  await f.flush();
  assert.equal(result,'VisibilityChangedError','membership wait ends before the old Jellyfin page arrives');
  const current=f.Data.scope();
  await f.Visibility.ready();
  f.Prefs.values.libsHidden=['secret'];
  await f.Visibility.ready();
  assert.deepEqual(ids(await f.Visibility.verified([f.items[2]],current)),['visiblea']);
  assert.equal(f.Visibility.membershipCache.scope.uid,current.uid);
 }finally{
  held.resolve({Items:[stale],TotalRecordCount:1});await retired;
 }
 await f.flush();
 assert.deepEqual(Object.getOwnPropertySymbols(stale),[],'the old parent response is never stamped');
 assert(!f.Visibility.membershipCache.allowed.has(stale.Id));
});

test('F-01 completion of an old inventory cannot replace or duplicate a newer in-flight inventory',async t=>{
 const f=await fixture(t),old=f.holdVerification(),scope=f.Data.scope(),first=f.Visibility.verified([f.items[2]],scope);
 const rejected=assert.rejects(first,error=>error.name==='VisibilityChangedError');await within(old.entered.promise, 10000, 'Waiting for old.entered.promise in check_visibility_revision.cjs');f.notify();
 const fresh=f.holdVerification(),second=f.Visibility.verified([f.items[2]],scope);await within(fresh.entered.promise, 10000, 'Waiting for fresh.entered.promise in check_visibility_revision.cjs');
 old.release.resolve();await rejected;
 const before=f.requests.length,third=f.Visibility.verified([f.items[2]],scope);await f.flush();
 assert.equal(f.requests.length,before,'a later caller shares the replacement inventory');
 fresh.release.resolve();assert.deepEqual(ids(await second),['visiblea']);assert.deepEqual(ids(await third),['visiblea']);
});

test('F-01 visible-parent membership failures fail closed',async t=>{
 const f=await fixture(t),getJSON=f.client.getJSON,accepted=[],original=f.UserState.accept;
 f.UserState.accept=function(item){accepted.push(item.Id);return original.call(this,item);};
 f.client.getJSON=async url=>{const query=new URL(url).searchParams;if(query.get('ParentId')==='publica'&&query.get('EnableTotalRecordCount')==='true')throw Error('library unavailable');return getJSON(url);};
 await assert.rejects(f.Data.items(params),/library unavailable/);assert.deepEqual(accepted,[]);assert.equal(f.Visibility.membershipCache,null);
 f.client.getJSON=getJSON;assert(ids(await f.Data.items(params)).includes('visiblea'),'a later successful inventory may recover');
});

test('F-01 membership enumeration reads past the first 5000 entries',async t=>{
 const f=await fixture(t);
 for(let index=0;index<5001;index++){const item={Id:'paged'+index,Type:'Movie'};f.byId.set(item.Id,item);f.membership.publica.push(item.Id);}
 const target=f.byId.get('paged5000'),offset=f.requests.length;
 assert.deepEqual(ids(await f.Visibility.verified([target],f.Data.scope())),[target.Id]);
 const pages=f.requests.slice(offset).filter(x=>x.route==='Items'&&x.query.ParentId==='publica'&&x.query.EnableTotalRecordCount==='true');
 assert(pages.some(x=>Number(x.query.StartIndex)===5000));assert(pages.every(x=>!('Ids' in x.query)),'Ids must not bypass Jellyfin ParentId');
});

for(const change of ['library','actor'])test('F-01 '+change+' change during a later membership page discards the entire inventory',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),getJSON=f.client.getJSON;
 for(let index=0;index<5001;index++){const item={Id:'latepage'+index,Type:'Movie'};f.byId.set(item.Id,item);f.membership.publica.push(item.Id);}
 f.client.getJSON=async url=>{
  const query=new URL(url).searchParams;
  if(query.get('ParentId')==='publica'&&query.get('EnableTotalRecordCount')==='true'&&Number(query.get('StartIndex'))===5000){entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');}
  return getJSON(url);
 };
 const pending=f.Visibility.verified([f.byId.get('latepage5000')],f.Data.scope());
 const rejected=assert.rejects(pending,error=>error.name==='VisibilityChangedError');await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');
 if(change==='library')f.notify();else f.setUser('other');release.resolve();await rejected;
 assert.equal(f.Visibility.membershipCache,null,'earlier pages cannot be cached after an invalidated later page');
});

test('F-01 incomplete visible-library enumeration fails closed',async t=>{
 const f=await fixture(t),getJSON=f.client.getJSON;
 f.client.getJSON=async url=>{const query=new URL(url).searchParams;if(query.get('ParentId')==='publica'&&query.get('EnableTotalRecordCount')==='true')return{Items:[],TotalRecordCount:10};return getJSON(url);};
 await assert.rejects(f.Visibility.verified([f.items[2]],f.Data.scope()),error=>error.name==='VisibilityUnknownError');
});

test('F-01 an oversized parent page cannot authorize or cache visible titles',async t=>{
 const f=await fixture(t),getJSON=f.client.getJSON,scope=f.Data.scope();
 const claimed={Id:'oversizedonly',Type:'Movie'},known=f.byId.get('visiblea');
 const rows=Array.from({length:5000},(_,index)=>({Id:'entry'+index})).concat(claimed);
 f.client.getJSON=async url=>{
  const query=new URL(url).searchParams;
  if(query.get('ParentId')!=='publica'||query.get('EnableTotalRecordCount')!=='true')return getJSON(url);
  assert.equal(query.get('Limit'),'5000');
  return {Items:rows,TotalRecordCount:rows.length};
 };

 await assert.rejects(f.Visibility.verified([claimed,known],scope),{name:'VisibilityUnknownError'});
 assert.equal(f.Visibility.membershipCache,null);

 f.client.getJSON=getJSON;
 assert.deepEqual(ids(await f.Visibility.verified([claimed,known],scope)),['visiblea']);
});

for(const [label,response] of [
 ['missing items',()=>({TotalRecordCount:1})],
 ['missing total',()=>({Items:[{Id:'visiblea'}]})],
 ['numeric string total',()=>({Items:[{Id:'visiblea'}],TotalRecordCount:'1'})],
 ['more items than total',()=>({Items:[{Id:'visiblea'}],TotalRecordCount:0})],
 ['changing total',q=>{const start=Number(q.get('StartIndex'));return start===0
  ?{Items:Array.from({length:5000},(_,index)=>({Id:'entry'+index})),TotalRecordCount:5100}
  :{Items:[{Id:'entry5000'}],TotalRecordCount:5099};}]
])test('F-01 malformed inventory fails closed: '+label,async t=>{
 const f=await fixture(t),getJSON=f.client.getJSON;f.client.getJSON=async url=>{
  const q=new URL(url).searchParams;if(q.get('ParentId')==='publica'&&q.get('EnableTotalRecordCount')==='true')return response(q);
  return getJSON(url);
 };
 await assert.rejects(f.Visibility.verified([f.items[2]],f.Data.scope()),error=>['VisibilityUnknownError','VisibilityChangedError'].includes(error.name)||/Invalid JSON response/.test(error.message));
 assert.equal(f.Visibility.membershipCache,null,'a malformed inventory must not become a trusted cache');
});

test('F-01 a library event during start-up reads the library list again before publishing',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),getJSON=f.client.getJSON;let reads=0;
 f.Visibility.builtAt=0;f.Visibility.viewsAt=0;f.client.getJSON=async url=>{
  if(new URL(url).pathname.endsWith('/UserViews')&&++reads===1){entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');}
  return getJSON(url);
 };
 const pending=f.Visibility.ready();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');f.notify();release.resolve();await pending;
 assert(reads>=2,'the interrupted list is read again');assert(f.Visibility.builtAt>0,'then Home may go ahead');assert.equal(f.Visibility.building,null);
});

for (const hidden of [[], ['publicb']]) test('M-4 changing the hidden libraries to ' + (hidden[0] || 'none') + ' releases a superseded readiness build', async t => {
 const f = await fixture(t), entered = gate(), held = gate();
 const native = f.client.getJSON;
 let viewReads = 0;
 f.Visibility.releaseInventory();
 f.client.getJSON = async function (url) {
  if (new URL(url).pathname.endsWith('/UserViews') && ++viewReads === 1) {
   entered.resolve();
   await held.promise;
  }
  return native.call(this, url);
 };
 let settled = false;
 const retired = f.Visibility.ready().then(() => { settled = true; });
 try {
  await within(entered.promise, 10000, 'Waiting for the original library list');
  assert(await f.Prefs.save({ libsHidden: hidden }));
  assert.deepEqual(Array.from(f.Visibility.hidden()), hidden);
  let currentReady = false;
  const current = f.Visibility.ready().then(() => { currentReady = true; });
  const views = f.Visibility.feedViews();
  await f.flush();
  assert(settled, 'the retired readiness waiter must finish while the shared native list is held');
  assert.equal(currentReady, !hidden.length, 'only a selection with hidden libraries still needs the native list');
  assert.equal(viewReads, 1, 'the live caller can share the already dispatched library list');
  held.resolve();
  assert.deepEqual(ids(await views).sort(), Object.keys(f.membership).sort());
  await current;
  assert(f.Visibility.builtAt > 0);
  assert.equal(f.Visibility.unknown.size, 0);
  const visible = await f.Data.items(params);
  assert(visible.some(item => item.Id === 'hiddenonly'), 'the previous hidden library is no longer excluded');
  assert.equal(visible.some(item => item.Id === 'visibleb'), !hidden.length, 'current visibility controls the replacement library');
 } finally {
  held.resolve();
  await retired;
  await f.flush();
 }
});

test('F-02 membership cache reuses results, expires after five minutes, and invalidates on notification',async t=>{
 const f=await fixture(t),scope=f.Data.scope(),item=f.items.find(item=>item.Id==='visiblea');
 const membershipReads=()=>f.requests.filter(x=>x.route==='Items'&&/^public/.test(x.query.ParentId||'')&&x.query.EnableTotalRecordCount==='true').length;
 assert.equal((await f.Visibility.verified([item],scope)).length,1);const first=membershipReads();assert(first>0);
 assert.equal((await f.Visibility.verified([item],scope)).length,1);assert.equal(membershipReads(),first,'same generation reuses its snapshot');
 f.membership.publica=f.membership.publica.filter(id=>id!==item.Id);f.membership.secret.push(item.Id);
 assert.equal((await f.Visibility.verified([item],scope)).length,1,'a missed notification can leave a stale snapshot');
 await f.advance(300000);assert.equal((await f.Visibility.verified([item],scope)).length,0,'expiry refreshes membership');assert(membershipReads()>first);
 f.membership.publicb.push(item.Id);f.notify();assert.equal((await f.Visibility.verified([item],scope)).length,1,'notification immediately invalidates the snapshot');
});

test('F-02 Home and five later row batches reuse one complete inventory beyond thirty seconds',async t=>{
 const f=await fixture(t);
 const reads=()=>f.requests.filter(x=>x.route==='Items'&&x.query.EnableImages==='false'&&x.query.EnableUserData==='false'&&x.query.EnableTotalRecordCount==='true');
 const first=await f.Data.items(params),inventory=reads().length,generation=f.Visibility.viewsGeneration;
 assert.deepEqual(ids(first).sort(),['shared','visiblea','visibleb','visiblec']);
 assert.equal(inventory,3,'one complete page for each of the three visible libraries');
 for(const sort of ['DateCreated','PremiereDate','CommunityRating','Random','DatePlayed']) {
  await f.advance(31000);
  const rows=await f.Data.items({...params,SortBy:sort});
  assert.deepEqual(ids(rows).sort(),['shared','visiblea','visibleb','visiblec']);
  assert.equal(reads().length,inventory,'scrolling reuses membership for '+sort);
  assert.equal(f.Visibility.viewsGeneration,generation,'ordinary row loads do not revise membership');
 }
 assert(reads().every(r=>Number(r.query.Limit)===5000&&!r.query.Ids&&r.query.ParentId!=='secret'));
 assert(!f.requests.some(r=>Number(r.query.Limit)>=100000),'no unbounded hidden-library rebuild');
});

async function membershipProbe(refresh,{withMultipleWindows=false,afterFirstRow=false,coldStatus=200,stopClock=false,coldRefresh}={}){
 const {EventEmitter}=require('node:events'),probe=require('../../tools/real/probe-lcp.js');
 const saved={VF_MEMBERSHIP:process.env.VF_MEMBERSHIP,VF_HIDDEN:process.env.VF_HIDDEN,VF_CATALOG_PAGING:process.env.VF_CATALOG_PAGING};
 const raw=new EventEmitter(),base='http://127.0.0.1:8197/jellyfin/';
 const socket=url=>Object.assign(new EventEmitter(),{url:()=>url});
 const owned=socket('ws://127.0.0.1:8197/jellyfin/socket?ApiKey=fixture-token');
 const other=socket('ws://127.0.0.1:8197/socket?ApiKey=fixture-token');
 const payload=JSON.stringify({MessageType:'LibraryChanged',Data:{ItemsUpdated:['fixture-title']}});
 const request=(path,body,status=200,{method='GET',data=null,beforeFinish}={})=>{
  const req={url:()=>new URL(path,base).href,method:()=>method,postData:()=>data,sizes:async()=>({responseBodySize:7})};
  raw.emit('request',req);
  raw.emit('response',{request:()=>req,status:()=>status,body:async()=>Buffer.from(JSON.stringify(body))});
  beforeFinish?.();
  raw.emit('requestfinished',req);
 };
 const views={Items:[{Id:'visible',Name:'Visible',CollectionType:'movies'},{Id:'hidden',Name:'Hidden',CollectionType:'movies'}]};
 if(withMultipleWindows)views.Items.push({Id:'empty',Name:'Empty',CollectionType:'movies'});
 const readViews=(status=200,body=views)=>request('UserViews',body,status);
 const readBatchedViews=(edit=()=>{})=>{
  const params={path:'Velvetfin/HomeReads',method:'POST',status:200,
   queries:[{operation:'Items',parameters:{Limit:'1'}},{operation:'UserViews',parameters:{}}],
   results:[{status:200,body:{Items:[]}},{status:200,body:views}]};
  edit(params);
  request(params.path,params.results,params.status,{method:params.method,data:JSON.stringify(params.queries)});
 };
 const titles={Items:Array.from({length:withMultipleWindows?5000:2},(_,index)=>({Id:'title-'+index})),TotalRecordCount:withMultipleWindows?5001:2};
 const inventory=({parent='visible',start=0,body=titles,beforeFinish}={})=>request('Items?ParentId='+parent+'&StartIndex='+start+'&Limit=5000&IncludeItemTypes=Movie,Series,Video,MusicVideo&EnableImages=false&EnableUserData=false&EnableTotalRecordCount=true',body,200,{beforeFinish});
 const completeInventory=({lastId='title-5000',includeLast=true,beforeFinish}={})=>{
  inventory({beforeFinish});
  if(!withMultipleWindows)return;
  inventory({parent:'empty',body:{Items:[],TotalRecordCount:0}});
  if(includeLast)inventory({start:5000,body:{Items:[{Id:lastId}],TotalRecordCount:5001}});
 };
 const notify=()=>owned.emit('framereceived',{payload:Buffer.from(payload)});
 raw.goto=async url=>{
  if(url==='about:blank')return;
  for(const ws of [owned,other])raw.emit('websocket',ws);
  readViews(coldStatus);
  if(coldRefresh) coldRefresh({notify,readViews,readBatchedViews,inventory,completeInventory});
  else completeInventory();
 };
 raw.waitForSelector=raw.waitForLoadState=raw.waitForFunction=async()=>{};
 const runRefresh=()=>refresh?.({notify,readViews,readBatchedViews,inventory,completeInventory,titles});
 raw.evaluate=async (_callback,key)=>{
  if(afterFirstRow&&key==='recent')runRefresh();
  return key??['continue','recent','latestMovies','latestShows','gems'];
 };
 raw.locator=()=>({isVisible:async()=>true,scrollIntoViewIfNeeded:async()=>{},locator:()=>({count:async()=>1})});
 try {
  process.env.VF_MEMBERSHIP='1';process.env.VF_HIDDEN='Hidden';delete process.env.VF_CATALOG_PAGING;
  let clock=0, waits=0;
  const result=await probe({raw,base,now:()=>clock,api:async route=>route.startsWith('/UserViews')?views:
   {TotalRecordCount:new URL(route,base).searchParams.get('ParentId')==='empty'?0:titles.TotalRecordCount},
   sleep:async ms=>{
    if(!stopClock||!waits)clock+=ms;
    if(waits++)return;
    other.emit('framereceived',{payload});
    owned.emit('framereceived',{payload:'{"MessageType":"KeepAlive"}'});
    if(!afterFirstRow)runRefresh();
   }});
  assert.equal(raw.listenerCount('websocket'),0);assert.equal(raw.listenerCount('requestfinished'),0);
  assert.equal(owned.listenerCount('framereceived'),0);
  return result;
 } finally {
  for(const [name,value] of Object.entries(saved))if(value===undefined)delete process.env[name];else process.env[name]=value;
 }
}

test('T-PERF-2 membership probe requires two minutes after cold Home',async()=>{
 const result=await membershipProbe();
 assert.equal(result.passed,true,result.errors.join(', '));
 assert.equal(result.stages.length,6);
 assert(result.stages[1].at-result.stages[0].at>=31000,'scrolling crosses the former rebuild deadline');
 assert(result.stages.at(-1).at-result.stages[0].at>=120000,'the last row is visited at or after two minutes');
 assert.equal(result.budget.laterInventoryPages,0);
 const short=await membershipProbe(null,{stopClock:true});
 assert.equal(short.passed,false,'five visits in a truncated observation do not qualify');
 assert(short.errors.includes('membership scroll observation ended before two minutes'));
});

test('F-02 membership probe proves a complete native notification refresh and preserves the cold budget',async()=>{
 const quiet=await membershipProbe();
 const result=await membershipProbe(({notify,readViews,inventory})=>{notify();readViews();inventory();});
 assert.equal(quiet.passed,true,quiet.errors.join(', '));
 assert.equal(result.passed,true,result.errors.join(', '));
 assert.equal(result.budget.expectedPages,1);assert.equal(result.budget.actualPages,2);
 assert.equal(result.stages[0].requests,quiet.stages[0].requests);assert.equal(result.stages[0].inventoryPages,1);
 assert.equal(result.libraryChanges.length,1,'only the measured server socket can report a change');
 const [change]=result.libraryChanges;
 assert.deepEqual(change,{seq:change.seq,at:change.at,added:0,removed:0,updated:1});
 const reads=result.calls.filter(call=>call.libraryViews),pages=result.calls.filter(call=>call.inventory);
 assert.equal(reads.length,2);
 const sequence=[reads[0].seq,reads[0].finishedSeq,pages[0].seq,pages[0].finishedSeq,result.stages[0].seq,
  change.seq,reads[1].seq,reads[1].finishedSeq,pages[1].seq,pages[1].finishedSeq,result.stages[1].seq];
 assert(sequence.every((seq,i)=>Number.isInteger(seq)&&(!i||seq>sequence[i-1])),'observed order distinguishes a later view refresh from cold Home');
 assert.deepEqual(result.membershipGenerations.map(generation=>[generation.pages,generation.notificationSeq,generation.viewsSeq]),
  [[1,null,reads[0].seq],[1,change.seq,reads[1].seq]]);
});

test('T-PERF-2 membership binds a HomeReads view response to its exact operation slot',async()=>{
 const run=edit=>membershipProbe(({notify,readBatchedViews,inventory})=>{notify();readBatchedViews(edit);inventory();});
 const result=await run();
 assert.equal(result.passed,true,result.errors.join(', '));
 const batch=result.calls.find(call=>call.path.endsWith('/Velvetfin/HomeReads'));
 assert.equal(batch.viewOperation,1);
 assert.equal(result.membershipGenerations[1].viewsSeq,batch.seq);
 for(const [name,edit] of [
  ['HTTP failure',b=>{b.status=503;}],
  ['wrong method',b=>{b.method='GET';}],
  ['other base path',b=>{b.path='/Velvetfin/HomeReads';}],
  ['duplicate view operations',b=>{b.queries.push(b.queries[1]);b.results.push(b.results[1]);}],
  ['missing result slot',b=>{b.results.shift();}],
  ['wrong result slot',b=>{b.results.reverse();}],
  ['failed view operation',b=>{b.results[1].status=503;}],
  ['foreign scope parameter',b=>{b.queries[1].parameters.UserId='other';}]
 ])assert.equal((await run(edit)).passed,false,name);
});

test('T-PERF-2 cold Home counts a proven refresh as a separate membership generation',async()=>{
 const result=await membershipProbe(null,{coldRefresh({notify,readBatchedViews,inventory}){
  inventory({beforeFinish:notify});readBatchedViews();inventory();
 }});
 assert.equal(result.passed,true,result.errors.join(', '));
 const [initial,replacement]=result.membershipGenerations,[change]=result.libraryChanges;
 assert.equal(result.stages[0].inventoryPages,2,'the raw cold tally retains both requests');
 assert.equal(result.budget.expectedPages,1,'each generation still has the original budget');
 assert.equal(result.budget.laterInventoryPages,0);
 assert.equal(initial.pages,1);assert.equal(replacement.pages,1);
 assert.equal(initial.notificationSeq,null);assert.equal(replacement.notificationSeq,change.seq);
 assert(initial.firstSeq<change.seq && change.seq<initial.finishedSeq);
 assert(initial.finishedSeq<replacement.viewsSeq && replacement.viewsSeq<replacement.firstSeq);

 for(const coldRefresh of [
  ({readBatchedViews,inventory})=>{inventory();readBatchedViews();inventory();},
  ({notify,inventory})=>{inventory({beforeFinish:notify});inventory();},
  ({notify,readBatchedViews,inventory})=>{inventory({beforeFinish:()=>{notify();readBatchedViews();inventory();}});},
  ({notify,readBatchedViews,inventory})=>{inventory({beforeFinish:notify});readBatchedViews();inventory();readBatchedViews();inventory();}
 ])assert.equal((await membershipProbe(null,{coldRefresh})).passed,false,'unproven or overlapping cold requests cannot qualify');
});

test('F-02 membership probe rejects uncaused, incomplete or mismatched inventories',async()=>{
 const unattributed='membership repeated without a proven native LibraryChanged refresh';
 const badInventory='membership generation missed or exceeded its complete parent windows';
 const cases=[
  ['unrelated socket',({readViews,inventory})=>{readViews();inventory();},unattributed],
  ['old view read',({notify,readViews,inventory})=>{readViews();notify();inventory();},unattributed],
  ['failed view read',({notify,readViews,inventory})=>{notify();readViews(503);inventory();},unattributed],
  ['unreadable views',({notify,readViews,inventory})=>{notify();readViews(200,{});inventory();},unattributed],
  ['second rebuild for one notification',({notify,readViews,inventory})=>{notify();readViews();inventory();inventory();},unattributed],
  ['incomplete inventory',({notify,readViews,inventory,titles})=>{notify();readViews();inventory({body:{...titles,Items:titles.Items.slice(0,1)}});},badInventory],
  ['duplicate title',({notify,readViews,inventory,titles})=>{notify();readViews();inventory({body:{...titles,Items:[titles.Items[0],titles.Items[0]]}});},badInventory],
  ['wrong parent',({notify,readViews,inventory})=>{notify();readViews();inventory({parent:'hidden'});},badInventory],
  ['wrong offset',({notify,readViews,inventory})=>{notify();readViews();inventory({start:5000});},badInventory],
  ['mismatched total',({notify,readViews,inventory,titles})=>{notify();readViews();inventory({body:{...titles,TotalRecordCount:3}});},badInventory]
 ];
 for(const [name,refresh,error] of cases){
  const result=await membershipProbe(refresh);
  assert.equal(result.passed,false,name);
  assert(result.errors.includes(error),name+': '+result.errors.join(', '));
 }
 const late=await membershipProbe(({notify,readViews,inventory})=>{notify();readViews();inventory();},{afterFirstRow:true});
 assert.equal(late.passed,false,'an inventory during row visits cannot prove reuse across all five visits');
 assert(late.errors.includes(badInventory));
 const cold=await membershipProbe(null,{coldStatus:503});
 assert.equal(cold.passed,false,'cold Home needs a successful view list before membership');
 assert(cold.errors.includes('cold Home membership needs a complete matching library view read'));
});

test('F-02 membership probe requires every parent window once in each generation',async()=>{
 const refresh=(options)=>({notify,readViews,completeInventory})=>{notify();readViews();completeInventory(options);};
 const complete=await membershipProbe(refresh(),{withMultipleWindows:true});
 assert.equal(complete.passed,true,complete.errors.join(', '));
 assert.equal(complete.budget.expectedPages,3);
 assert.deepEqual(complete.membershipGenerations.map(generation=>generation.pages),[3,3]);
 assert.deepEqual(complete.calls.filter(call=>call.inventory).map(call=>[call.parent,call.start,call.returned]),
  [['visible',0,5000],['empty',0,0],['visible',5000,1],['visible',0,5000],['empty',0,0],['visible',5000,1]]);
 for(const options of [{lastId:'title-0'},{includeLast:false}]){
  const incomplete=await membershipProbe(refresh(options),{withMultipleWindows:true});
  assert.equal(incomplete.passed,false);
  assert(incomplete.errors.includes('membership generation missed or exceeded its complete parent windows'));
 }
});

test('F-02 new titles with old dates wait for verified membership and notifications refresh it',async t=>{
 const f=await fixture(t),scope=f.Data.scope();
 await f.Visibility.verified([f.byId.get('visiblea')],scope);
 for(const [Id,parent] of [['newvisible','publica'],['newhidden','secret']]) {
  const item={...f.byId.get('visiblea'),Id,Name:Id,DateCreated:'1980-01-01T00:00:00Z'};
  f.items.push(item);f.byId.set(Id,item);f.membership[parent].push(Id);
 }
 const candidates=['newvisible','newhidden'].map(id=>f.byId.get(id));
 const before=f.requests.length,generation=f.Visibility.viewsGeneration;
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[],'unknown new titles cannot use an older snapshot as proof');
 assert.equal(f.requests.length,before,'a missed notification follows the accepted five-minute cache policy');
 assert.equal(f.Visibility.viewsGeneration,generation);
 f.notify();
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),['newvisible'],'the fresh inventory admits only the new visible title');
 const after=f.requests.length;
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),['newvisible']);
 assert.equal(f.requests.length,after,'subsequent batches reuse the refreshed inventory');
});

test('F-02 an expired held membership page cannot publish an earlier visible title',async t=>{
 const f=await fixture(t),entered=gate(),release=gate(),getJSON=f.client.getJSON,item=f.byId.get('visiblea'),scope=f.Data.scope();
 for(let n=0;n<5001;n++){const extra={Id:'deadline'+n,Type:'Movie'};f.byId.set(extra.Id,extra);f.membership.publica.push(extra.Id);}
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,result=await getJSON(url);
  if(q.get('ParentId')==='publica'&&q.get('EnableTotalRecordCount')==='true'&&Number(q.get('StartIndex'))===5000){entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_visibility_revision.cjs');}
  return result;
 };
 const accepted=[],accept=f.UserState.accept;f.UserState.accept=function(value){accepted.push(value.Id);return accept.call(this,value);};
 const first=assert.rejects(f.Data.items(params),error=>error.name==='VisibilityUnknownError');await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');
 const second=assert.rejects(f.Visibility.verified([item],scope),error=>error.name==='VisibilityUnknownError');
 // Keep the old response and its total unchanged, as a server/network buffer can.
 // The item moves without a LibraryChanged notification while that page waits.
 f.membership.publica=f.membership.publica.filter(id=>id!==item.Id);f.membership.secret.push(item.Id);
 await f.advance(300000);const before=f.requests.length;
 await assert.rejects(f.Visibility.verified([item],scope),error=>error.name==='VisibilityUnknownError');
 assert.equal(f.requests.length,before,'an already expired in-flight inventory dispatches no further read');
 release.resolve();await Promise.all([first,second]);
 assert.deepEqual(accepted,[],'expired membership cannot publish or accept an earlier visible title');
 assert.equal(f.Visibility.membershipCache,null);assert.equal(f.Visibility.membershipExpiry,null,'an expired inventory never schedules a fresh-looking expiry');
 assert.equal(f.Visibility.membershipPending,null,'a timed-out shared inventory releases its owner for a retry');
 const retryStart=f.requests.length;
 assert.deepEqual(ids(await f.Visibility.verified([item,f.byId.get('shared')],scope)),['shared'],
  'a fresh retry excludes the moved title and preserves a title shared with the hidden library');
 assert(f.requests.length>retryStart,'retry enumerates current membership instead of reusing buffered pages');
 assert(!f.Visibility.membershipCache.allowed.has(item.Id));assert.equal(f.Visibility.membershipCache.expires-f.w.Date.now(),300000);
});

test('F-02 a hidden-filter change replaces a held later-page inventory without losing the new owner',async t=>{
 const f=await fixture(t),oldEntered=gate(),oldRelease=gate(),freshEntered=gate(),freshRelease=gate(),getJSON=f.client.getJSON,scope=f.Data.scope();
 for(let n=0;n<10001;n++){const extra={Id:'filterpage'+n,Type:'Movie'};f.byId.set(extra.Id,extra);f.membership.publica.push(extra.Id);}
 f.membership.publicb.push('shared');let holdFresh=false;
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,result=await getJSON(url);
  if(q.get('EnableTotalRecordCount')==='true'&&q.get('ParentId')==='publica'&&Number(q.get('StartIndex'))===5000){oldEntered.resolve();await within(oldRelease.promise, 10000, 'Waiting for oldRelease.promise in check_visibility_revision.cjs');}
  if(holdFresh&&q.get('EnableTotalRecordCount')==='true'&&q.get('ParentId')==='publicb'){holdFresh=false;freshEntered.resolve();await within(freshRelease.promise, 10000, 'Waiting for freshRelease.promise in check_visibility_revision.cjs');}
  return result;
 };
 const candidates=[f.byId.get('visiblea'),f.byId.get('shared')],old=f.Visibility.verified(candidates,scope);
 const rejected=assert.rejects(old,error=>error.name==='VisibilityChangedError');await within(oldEntered.promise, 10000, 'Waiting for oldEntered.promise in check_visibility_revision.cjs');
 f.Prefs.values.libsHidden=['secret','publica'];holdFresh=true;
 const fresh=f.Visibility.verified(candidates,scope);await within(freshEntered.promise, 10000, 'Waiting for freshEntered.promise in check_visibility_revision.cjs');const owner=f.Visibility.membershipPending;
 oldRelease.resolve();await rejected;
 assert.equal(f.Visibility.membershipPending,owner,'obsolete completion cannot clear the replacement inventory');
 assert(!f.requests.some(read=>read.route==='Items'&&read.query.ParentId==='publica'&&read.query.StartIndex==='10000'),
  'obsolete enumeration cannot continue to its remaining page');
 const before=f.requests.length,joined=f.Visibility.verified(candidates,scope);await f.flush();assert.equal(f.requests.length,before,'another caller shares the replacement');
 freshRelease.resolve();assert.deepEqual(ids(await fresh),['shared']);assert.deepEqual(ids(await joined),['shared']);
 assert(!f.Visibility.membershipCache.allowed.has('visiblea'));assert(f.Visibility.membershipCache.allowed.has('shared'));
});

test('F-02 current in-flight membership remains shared and cacheable just before its deadline',async t=>{
 const f=await fixture(t),held=f.holdVerification(),scope=f.Data.scope(),item=f.byId.get('visiblea');
 const first=f.Visibility.verified([item],scope);await within(held.entered.promise, 10000, 'Waiting for held.entered.promise in check_visibility_revision.cjs');const before=f.requests.length;
 const second=f.Visibility.verified([item],scope);assert.equal(f.requests.length,before);
 await f.advance(299999);held.release.resolve();assert.deepEqual(ids(await first),[item.Id]);assert.deepEqual(ids(await second),[item.Id]);
 const complete=f.requests.length;assert.deepEqual(ids(await f.Visibility.verified([item],scope)),[item.Id]);
 assert.equal(f.requests.length,complete,'the remaining fresh cache lifetime can still be reused');
 assert.equal(f.Visibility.membershipCache.expires-f.w.Date.now(),1);
});

test('F-02 cached membership cannot cross its deadline while filtering candidates',async t=>{
 const f=await fixture(t),scope=f.Data.scope(),item=f.byId.get('visiblea');await f.Visibility.verified([item],scope);
 const cache=f.Visibility.membershipCache,has=cache.allowed.has;await f.advance(299999);
 cache.allowed.has=function(id){void f.advance(1);return has.call(this,id);};
 await assert.rejects(f.Visibility.verified([item],scope),error=>error.name==='VisibilityUnknownError');
});

test('F-02 a consumer cannot publish membership whose shared promise resumes after its deadline',async t=>{
 const f=await fixture(t),scope=f.Data.scope(),item=f.byId.get('visiblea'),held=f.holdVerification();
 const first=f.Visibility.verified([item],scope);await within(held.entered.promise, 10000, 'Waiting for held.entered.promise in check_visibility_revision.cjs');
 const owner=f.Visibility.membershipPending;
 owner.promise=owner.promise.then(async allowed=>{f.Visibility.clearMembershipExpiry();await f.advance(300000);return allowed;});
 const late=assert.rejects(f.Visibility.verified([item],scope),error=>error.name==='VisibilityUnknownError');
 held.release.resolve();assert.deepEqual(ids(await first),[item.Id]);await late;
});

test('T-RACE-9 the active native Login releases membership and Services inventory for the same actor',async t=>{
 const f=await fixture(t),actor=f.Data.scope(),title=f.byId.get('visiblea');
 Object.defineProperty(f.document,'hidden',{configurable:true,value:true});
 f.document.dispatchEvent(new f.w.Event('visibilitychange'));
 await f.Visibility.verified([title],actor);
 await f.advance(10);
 await f.Services.catalog();
 const membership=f.Visibility.membershipExpiry,catalog=f.Services.catalogExpiry;
 const catalogDeadline=f.Services.catalogCache.at+300000;
 const expiryTimers=()=>[...f.timers.values()].filter(task=>task.at===membership.deadline||task.at===catalogDeadline);
 assert(membership&&catalog,'both real cache owners scheduled expiry');
 assert.deepEqual(expiryTimers().map(task=>task.at),[membership.deadline],'both owners share one scheduled wakeup while hidden');
 const scan={};f.Visibility.captureRevision(scan,actor);
 const login=f.el('div',{id:'loginPage',class:'page'});f.document.body.append(login);
 const show=()=>login.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));
 show();
 assert.equal(f.Visibility.membershipExpiry,membership,'a stale Login event on Home keeps its inventory');
 login.classList.add('hide');f.w.history.replaceState(null,'','#/login');show();
 assert.equal(f.Visibility.membershipExpiry,membership,'a hidden cached Login does not retire active work');
 assert.equal(f.Services.catalogExpiry,catalog);
 login.classList.remove('hide');show();
 assert.deepEqual(expiryTimers(),[],'Login cancels the shared cache wakeup');
 assert.equal(f.Visibility.membershipExpiry,null);
 assert.equal(f.Services.catalogExpiry,null);
 assert.equal(f.Visibility.membershipCache,null);
 assert.equal(f.Services.catalogCache,null);
 assert.equal(f.Visibility.isCurrentRevision(scan),false,'the former inventory cannot publish late');
 assert(f.Data.scope().uid===actor.uid&&f.Data.scope().client===actor.client&&f.Data.scope().server===actor.server,'entering Login does not revoke native credentials');
 f.w.history.replaceState(null,'','#/home');
 assert.deepEqual(ids(await f.Visibility.verified([title],actor)),[title.Id]);
 assert(await f.Services.catalog());
 assert.notEqual(f.Visibility.membershipExpiry,membership);
 assert.notEqual(f.Services.catalogExpiry,catalog);
});

test('T-RACE-9 same-actor Login retires library readiness and its retry',async t=>{
 const f=await fixture(t),actor=f.Data.scope(),entered=gate(),release=gate(),getJSON=f.client.getJSON;
 let reads=0,failing=true;
 f.client.getJSON=async function(url){
  if(new URL(url).pathname==='/UserViews'){
   if(++reads===1){entered.resolve();await within(release.promise,10000,'Waiting to retire the native UserViews read');}
   if(failing)throw new SyntaxError('Unexpected end of JSON input');
  }
  return getJSON.call(this,url);
 };
 t.after(release.resolve);
 const login=f.el('div',{id:'loginPage',class:'page'});f.document.body.append(login);
 const navigate=hash=>f.w.history.replaceState(null,'',hash);
 const showLogin=()=>{
  navigate('#/login');
  login.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));
 };
 f.notify();
 const pending=f.Visibility.ready();
 await within(entered.promise,10000,'Waiting for Home to start its native UserViews read');
 let finished=false;
 void pending.then(()=>{finished=true;});
 try{
  showLogin();await f.flush();
  assert(finished,'Login releases library readiness before the old native list finishes');
 }finally{release.resolve();}
 await pending;
 assert(f.Data.scope().uid===actor.uid&&f.Data.scope().client===actor.client&&f.Data.scope().server===actor.server,'the native Jellyfin actor is still cached');
 assert.equal(f.Visibility.retryJob,null,'a late Home response must not schedule a Login retry');
 await f.Visibility.ready();
 assert.equal(reads,1,'a stale readiness caller on Login must not request another native list');
 const beforeLoginRead=f.requests.length;
 assert.deepEqual(ids(await f.Data.items(params)),[],'Login retires the scoped Home feed');
 assert.deepEqual(f.requests.slice(beforeLoginRead),[],'a retired feed cannot start new native requests');
 assert.throws(()=>f.Visibility.requireKnown(),{name:'VisibilityChangedError'});
 f.Visibility.retry();
 assert.equal(f.Visibility.retryJob,null,'a late recovery caller cannot rearm the timer on Login');

 navigate('#/home');await f.Visibility.ready();
 assert.equal(reads,2,'returning Home starts a fresh read');
 const retry=f.Visibility.retryJob;
 assert(retry?.pending,'a current Home failure still schedules recovery');
 assert.throws(()=>f.Visibility.requireKnown(),{name:'VisibilityUnknownError'});
 showLogin();
 assert.equal(retry.pending,false,'Login retires an already queued retry');
 await f.advance(30000);
 assert.equal(reads,2,'the retired timer cannot start another read on Login');

 failing=false;navigate('#/home');await f.Visibility.ready();
 assert.equal(reads,3);
 assert.doesNotThrow(()=>f.Visibility.requireKnown());
});

test('M-4 returning Home cannot resume a recovery retired by Login',async t=>{
 const f=await fixture(t),entered=gate(),held=gate(),prefsLoad=f.Prefs.load,settingsLoad=f.PrivateSettings.load;
 let oldPreferenceReads=0,settingsReads=0;
 f.Prefs.unconfirmed=true;
 f.Prefs.values.libsHidden=null;f.PrivateSettings.defaultHidden=null;
 f.Prefs.load=function(fresh){
  if(fresh&&++oldPreferenceReads===1){entered.resolve();return held.promise;}
  return prefsLoad.call(this,fresh);
 };
 f.PrivateSettings.load=function(){settingsReads++;return settingsLoad.call(this);};
 f.Visibility.retry();
 assert(f.Visibility.retryJob?.pending);
 try{
  await f.advance(1000);
  await within(entered.promise,10000,'Waiting for visibility recovery to start the preference read');
  const login=f.el('div',{id:'loginPage',class:'page'});f.document.body.append(login);
  f.w.history.replaceState(null,'','#/login');
  login.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));
  const before=settingsReads;
  f.w.history.replaceState(null,'','#/home');
  held.resolve();await f.flush();
  assert.equal(settingsReads,before,'the retired recovery cannot reload Settings after returning Home');
  assert.equal(f.Visibility.retryJob,null,'the retired recovery cannot queue another retry');
 }finally{held.resolve();}
});

for(const retirement of ['Login','an account switch'])test('M-4 '+retirement+' releases the shared settings readiness wait',async t=>{
 const f=await fixture(t),entered=gate(),held=gate(),getJSON=f.client.getJSON;
 f.Prefs.values.libsHidden=null;
 f.PrivateSettings.loadedFor=null;f.PrivateSettings.defaultHidden=null;
 let reads=0,completed=0;
 f.client.getJSON=function(url){
  if(new URL(url).pathname!=='/Velvetfin/Settings')return getJSON.call(this,url);
  if(++reads===1){entered.resolve();return held.promise;}
  return getJSON.call(this,url);
 };
 const waiters=[f.Visibility.ready(),f.Visibility.ready()].map(wait=>wait.then(()=>{completed++;}));
 try{
  await within(entered.promise,10000,'Waiting for signed-in settings');
  assert.equal(reads,1,'two callers share the native settings request');
  if(retirement==='Login'){
   const login=f.el('div',{id:'loginPage',class:'page'});f.document.body.append(login);
   f.w.history.replaceState(null,'','#/login');
   login.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));
  }else{f.setUser('next');f.w.dispatchEvent(new f.w.Event('popstate'));}
  await f.flush();
  assert.equal(completed,2,'both callers are released while the shared settings response is pending');
  assert.equal(f.Visibility.retryJob,null,'retired readiness does not schedule recovery');
 }finally{
  held.resolve({defaultHidden:['secret']});await Promise.all(waiters);
 }
 await f.flush();
 assert.equal(f.Visibility.retryJob,null);
 if(retirement==='Login')f.w.history.replaceState(null,'','#/home');
 await f.Visibility.ready();
 assert(f.Visibility.settingsKnown(),'the active surface can use confirmed settings');
});

test('M-4 an account change releases the shared native library list',async t=>{
 const f=await fixture(t),entered=gate(),held=gate(),getJSON=f.client.getJSON;
 const stale={Id:'retired-library',CollectionType:'movies'},fresh={Id:'current-library',CollectionType:'movies'};
 let reads=0,result;
 f.client.getJSON=function(url){
  if(new URL(url).pathname!=='/UserViews')return getJSON.call(this,url);
  if(++reads===1){entered.resolve();return held.promise;}
  return Promise.resolve({Items:[fresh]});
 };
 f.Visibility.viewsAt=0;
 const previous=f.Visibility.getViews().then(views=>{result=ids(views);});
 try{
  await within(entered.promise,10000,'Waiting for the old native library list');
  f.setUser('next');f.w.dispatchEvent(new f.w.Event('popstate'));
  await f.flush();
  assert.deepEqual(result,[],'the retired list releases the wait before Jellyfin responds');
  assert.deepEqual(ids(await f.Visibility.getViews()),[fresh.Id]);
 }finally{held.resolve({Items:[stale]});await previous;}
 await f.flush();
 assert.equal(reads,2);
 assert.deepEqual(Object.getOwnPropertySymbols(stale),[]);
 assert.deepEqual(ids(f.Visibility.views),[fresh.Id]);
});

for(const [reason, offset] of [['expiry',300000],['clock rollback',-1]]){
 test(`T-PERF-2 refresh the library list for membership after ${reason}`, async t=>{
  const f=await fixture(t), issuedAt=f.Visibility.viewsAt, scope=f.Data.scope();
  const title=f.byId.get('visiblea'), shared=f.byId.get('shared');
  const original=await f.Visibility.getViews();
  f.w.Date.now=()=>issuedAt+299999;
  assert.strictEqual(await f.Visibility.getViews(),original,'the last millisecond still reuses the list');

  const getJSON=f.client.getJSON;
  f.membership.secret.push(title.Id);
  let reads=0;
  const replacement=Array.from(original).filter(view=>view.Id!=='publica');
  replacement.push({Id:'newpublic',Name:'New public library',CollectionType:'movies'});
  f.membership.newpublic=[shared.Id];
  f.client.getJSON=function(url){
   if(new URL(url).pathname==='/UserViews'){reads++;return Promise.resolve({Items:replacement});}
   return getJSON.call(this,url);
  };
  f.w.Date.now=()=>issuedAt+offset;
  const start=f.requests.length;
  const [visible, views]=await Promise.all([f.Visibility.verified([title,shared],scope),f.Visibility.getViews()]);
  assert.equal(reads,1,'membership and direct callers share one current native list');
  assert.deepEqual(ids(views),ids(replacement));
  assert.deepEqual(ids(visible),[shared.Id],'a removed parent cannot authorize its old title');
  const scanned=f.requests.slice(start).filter(row=>row.route==='Items').map(row=>row.query.ParentId);
  assert.deepEqual(scanned.sort(),['newpublic','publicb','publicc']);
 });
}

test('F-16 membership expiry keeps Home on screen and clears later service caches',async t=>{
 const f=await fixture(t,{intervalClock:true}),scope=f.Data.scope();await f.Visibility.verified([f.items[2]],scope);
 const root=f.el('div',{class:'mqh-root'},f.el('button',{class:'mqh-hit',text:'Previously visible'}));
 const page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'},root));f.document.body.append(page);
 root._mqActor=scope;root._mqUser=scope.uid;f.Home.root=root;f.Home.cache={rows:{old:[f.items[2]]}};
 await f.advance(150000);
 const native=f.hold();let catalogError;
 const catalog=f.Services.catalog().catch(error=>{catalogError=error;});
 const scan={};f.Visibility.captureRevision(scan,scope);
 const held=gate();let started=false;f.Prefs.load=()=>{started=true;return held.promise;};
 try{
  await within(native.entered.promise,10000,'Waiting for the native Services catalog');
  f.Services.cache={marker:'later groups'};f.Services.catalogCache={marker:'later catalog'};
  await f.advance(150000);
  await f.flush();
  assert.equal(started,false,'an open Home is not rebuilt by the timer');
  assert(root.querySelector('.mqh-hit'),'the title stays on screen');
  assert.doesNotMatch(root.textContent,/Refreshing library/);assert(f.Home.cache,'Home keeps its rows');
  assert.equal(f.Visibility.membershipCache,null,'the next read lists the libraries again');
  assert.equal(f.Services.cache,null);assert.equal(f.Services.catalogCache,null);
  assert.equal(catalogError?.name,'VisibilityChangedError','expiry releases the caller before Jellyfin replies');
  assert.equal(f.Visibility.isCurrentRevision(scan),false,'in-flight work from the expired generation cannot commit');
 }finally{native.release.resolve();held.resolve();await catalog;await f.flush();}
});

test('T-RACE-5 a Services row finishes when its native catalog crosses membership expiry',async t=>{
 const f=await fixture(t,{intervalClock:true}),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;f.CFG.rows=['services'];f.Prefs.values.services='rows';
 f.Data.hero=async()=>[];
 for(const item of f.items)item.Tags=['Netflix'];
 await f.Visibility.verified([f.byId.get('shared')],f.Data.scope());
 const generation=f.Visibility.viewsGeneration,deadline=f.Visibility.membershipCache.expires;
 await f.advance(299999);
 const entered=gate(),release=gate(),windows=[],before=f.requests.length,getJSON=f.client.getJSON;
 f.client.getJSON=async function(url){
  const {pathname,searchParams:q}=new URL(url),result=await getJSON.call(this,url);
  if(pathname==='/Items'&&q.get('Fields')?.startsWith('Studios,Tags,')){
   windows.push([q.get('ParentId'),q.get('StartIndex'),q.get('Limit')]);
   if(windows.length===1){
    entered.resolve();await within(release.promise,10000,'Waiting to release the old Services catalog page');
   }
  }
  return result;
 };
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for the native Services catalog');
  const root=f.Home.root,slot=root.querySelector('[data-row="services"]');
  assert(slot?.isConnected);
  assert.deepEqual(windows,[[null,'0','2012']]);
  assert.equal(f.w.Date.now(),deadline-1);
  const fresh={...f.byId.get('visiblea'),Id:'visiblefresh',Name:'Fresh catalog title'};
  f.items.push(fresh);f.byId.set(fresh.Id,fresh);f.membership.publicc.push(fresh.Id);
  f.membership.publica=f.membership.publica.filter(id=>id!=='visiblea');f.membership.secret.push('visiblea');
  await f.advance(1);await f.Visibility.ready();
  assert.equal(f.Visibility.viewsGeneration,generation+1);
  assert.equal(f.requests.slice(before).filter(request=>request.route==='UserViews').length,1);
  assert.equal(f.Home.root,root);assert.equal(root.querySelector('[data-row="services"]'),slot);
  release.resolve();await f.flush();
  assert.deepEqual(windows,[[null,'0','2012'],[null,'0','2012']],'the native catalog retries once at its original offset');
  assert.equal(f.Home.root,root);
  const row=root.querySelector('.mqh-service-row[data-row="svc-netflix"]');
  assert(row&&!root.querySelector('.mqh-load-error'),'Services renders after the catalog retry');
  assert.deepEqual(Array.from(row.querySelectorAll('.mqh-card[data-id]'),card=>card.dataset.id).sort(),
   ['shared','visibleb','visiblec','visiblefresh']);
 }finally{release.resolve();}
});

test('T-RACE-7 switching accounts retires a held native Services catalog',async t=>{
 const f=await fixture(t),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);f.CFG.home=true;f.CFG.rows=['services'];f.CFG.serviceStyle='rows';f.Data.hero=async()=>[];
 const entered=gate(),release=gate(),reads=[],logs=[],getJSON=f.client.getJSON,retired=f.Data.scope().uid;
 f.w.console.warn=(...args)=>logs.push(args);f.w.console.error=(...args)=>logs.push(args);
 for(const item of f.items)item.Tags=['Netflix'];
 f.client.getJSON=async function(url){
  const {pathname,searchParams:q}=new URL(url),user=q.get('userId');
  if(pathname==='/DisplayPreferences/velvetfin'&&user==='replacement')return {CustomPrefs:{libsCustom:'1',libsHidden:'secret'}};
  const result=await getJSON.call(this,url);
  if(pathname==='/Items'&&q.get('Fields')?.startsWith('Studios,Tags,')){
   reads.push([user,q.get('StartIndex')]);
   if(user===retired){entered.resolve();await within(release.promise,10000,'Waiting to release the former account’s Services catalog');}
  }
  return result;
 };
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for the former account’s Services catalog');
  const previous=f.Home.root;
  for(const [index,item] of f.items.entries()){
   if(item.Id==='hiddenonly')continue;
   const current={...item,Id:'current-'+item.Id};
   f.items[index]=current;f.byId.set(current.Id,current);
   for(const parent of Object.keys(f.membership))f.membership[parent]=f.membership[parent].map(id=>id===item.Id?current.Id:id);
  }
  f.setUser('replacement');f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
  assert(!previous.isConnected);assert.equal(page.querySelectorAll('.mqh-root').length,1);
  const root=f.Home.root,catalog=f.Services.catalogCache;
  assert.equal(catalog.scope.uid,'replacement');
  const cards=()=>Array.from(root.querySelectorAll('.mqh-service-row[data-row="svc-netflix"] .mqh-card[data-id]'),card=>card.dataset.id).sort();
  const expected=['current-shared','current-visiblea','current-visibleb','current-visiblec'];
  assert.deepEqual(cards(),expected);
  release.resolve();await f.flush();
  assert.deepEqual(reads,[[retired,'0'],['replacement','0']]);
  assert.equal(f.Services.catalogCache,catalog,'the retired response cannot replace the new catalog');
  assert.equal(f.Home.root,root);assert.deepEqual(cards(),expected);assert.deepEqual(logs,[]);
  assert.equal(previous.querySelectorAll('.mqh-card[data-id]').length,0);
 }finally{release.resolve();}
});

test('F-02 expiry refreshes service groups built after the membership snapshot',async t=>{
 const f=await fixture(t,{intervalClock:true}),shared=f.byId.get('shared');shared.Studios=[{Name:'Netflix'}];
 await f.Visibility.verified([shared],f.Data.scope());await f.advance(150000);
 const first=await f.Services.groups();assert(first.some(group=>group.shows.some(item=>item.Id==='shared')));
 // It stays in the hidden library but is removed from the visible one, so a
 // same-content hidden-index rebuild alone cannot invalidate this catalog.
 f.membership.publica=f.membership.publica.filter(id=>id!=='shared');
 await f.advance(150000);const refreshed=await f.Services.groups();
 assert(!refreshed.some(group=>group.shows.some(item=>item.Id==='shared')),'expired visible membership cannot survive in later service groups');
});

test('T-RACE-9 membership expiry shares the visible maintenance wakeup through Details',async t=>{
 const f=await fixture(t,{intervalClock:true}),scope=f.Data.scope(),item=f.byId.get('shared');
 await f.advance(1700);
 assert.deepEqual(ids(await f.Visibility.verified([item],scope)),['shared']);
 const cache=f.Visibility.membershipCache,deadline=cache.expires;
 f.w.history.replaceState(null,'','#/details?id=shared');
 f.w.dispatchEvent(new f.w.Event('popstate'));
 assert.equal(f.intervalSchedules.size,1,'the visible maintenance interval is active');
 assert.equal([...f.timers.values()].filter(task=>task.at===deadline).length,0,
  'a five-minute membership proof does not start an independent long timer');
 const reads=f.requests.length;
 assert.deepEqual(ids(await f.Visibility.verified([item],scope)),['shared']);
 assert.equal(f.requests.length,reads,'Details retains the same valid membership cache');
 await f.advance(299999);
 assert.equal(f.Visibility.membershipCache,cache,'a cache remains valid up to its exact deadline');
 assert.equal(f.intervalSchedules.size,0,'the short deadline wakeup takes the existing timer slot');
 assert.equal([...f.timers.values()].filter(task=>task.at===deadline).length,1);
 await f.advance(1);
 assert.equal(f.Visibility.membershipCache,null,'expiry releases the proof at five minutes');
 await f.advance(3299);
 assert.equal(f.intervalSchedules.size,0,'expiry keeps the next poll on its original cadence');
 await f.advance(1);
 assert.equal(f.intervalSchedules.size,1,'the regular maintenance interval resumes on its scheduled tick');
});

test('T-PERF-6 Services and membership keep distinct expiries on the same maintenance timer',async t=>{
 const f=await fixture(t,{intervalClock:true}),item=f.byId.get('shared');
 f.Data.allServiceTitles=async scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return [item];};
 await f.advance(1700);
 const catalog=await f.Services.catalog(),catalogAt=catalog.at+300000;
 await f.advance(1000);
 await f.Visibility.verified([item],f.Data.scope());
 const membership=f.Visibility.membershipCache, membershipAt=membership.expires;
 const deadlines=()=>[...f.timers.values()].filter(task=>task.at===catalogAt||task.at===membershipAt).map(task=>task.at);
 assert.deepEqual(deadlines(),[],'neither cache starts a separate timer while maintenance is active');
 assert.equal(f.intervalSchedules.size,1);

 Object.defineProperty(f.document,'hidden',{configurable:true,value:true});
 f.document.dispatchEvent(new f.w.Event('visibilitychange'));
 assert.equal(f.intervalSchedules.size,0);assert.deepEqual(deadlines(),[catalogAt]);
 await f.advance(catalogAt-f.w.Date.now()-1);
 assert.equal(f.Services.catalogCache,catalog);assert.equal(f.Visibility.membershipCache,membership);
 await f.advance(1);
 assert.equal(f.Services.catalogCache,null);assert.equal(f.Visibility.membershipCache,membership);
 assert.deepEqual(deadlines(),[membershipAt]);
 await f.advance(membershipAt-f.w.Date.now());
 assert(f.Visibility.membershipCache===null,'membership expires at its own deadline');assert.deepEqual(deadlines(),[]);
});

test('T-PERF-6 membership invalidation cancels its coincident Services expiry',async t=>{
 const f=await fixture(t,{intervalClock:true}),item=f.byId.get('shared');
 f.Data.allServiceTitles=async scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return [item];};
 await f.Visibility.verified([item],f.Data.scope());
 const membership=f.Visibility.membershipCache,catalog=await f.Services.catalog();
 assert.equal(catalog.at+300000,membership.expires);
 Object.defineProperty(f.document,'hidden',{configurable:true,value:true});
 f.document.dispatchEvent(new f.w.Event('visibilitychange'));
 const timers=()=>[...f.timers.values()].filter(task=>task.at===membership.expires);
 assert.equal(timers().length,1,'equal deadlines use one browser wakeup');
 let expired=0;
 const expire=f.Services.expireCatalog;
 f.Services.expireCatalog=function(entry){expired++;return expire.call(this,entry);};
 await f.advance(membership.expires-f.w.Date.now());
 assert(f.Visibility.membershipCache===null,'membership releases its coincident snapshot');assert.equal(f.Services.catalogCache,null);
 assert.equal(expired,1,'membership invalidation releases the coincident catalog exactly once');
 assert.equal(timers().length,0);
});

test('T-RACE-9 backgrounding transfers the deadline to one wakeup and returning restores cadence',async t=>{
 const f=await fixture(t,{intervalClock:true}),scope=f.Data.scope(),item=f.byId.get('shared');
 const visibility=hidden=>{
  Object.defineProperty(f.document,'hidden',{configurable:true,value:hidden});
  f.document.dispatchEvent(new f.w.Event('visibilitychange'));
 };
 await f.Visibility.verified([item],scope);
 const cache=f.Visibility.membershipCache;
 const deadlineTimers=()=>[...f.timers.values()].filter(task=>task.at===cache.expires);
 visibility(true);
 assert.equal(f.intervalSchedules.size,0);
 const [retired]=deadlineTimers();
 assert(retired,'the background document owns one exact deadline wakeup');
 await f.advance(123);
 visibility(false);
 assert.equal(f.intervalSchedules.size,1);
 assert.equal(deadlineTimers().length,0);
 retired.fn();
 assert.equal(f.Visibility.membershipCache,cache,'a dequeued background callback cannot expire the inventory');
 visibility(true);
 assert.equal(deadlineTimers().length,1,'the resumed deadline keeps its original time');
 await f.advance(299876);
 assert.equal(f.Visibility.membershipCache,cache);
 await f.advance(1);
 assert.equal(f.Visibility.membershipCache,null);
 assert.equal(f.intervalSchedules.size,0,'expiry cannot start maintenance while hidden');
});

test('T-RACE-9 a coincident maintenance wakeup retires when the page hides again',async t=>{
 const f=await fixture(t,{intervalClock:true}),scope=f.Data.scope();
 const visibility=hidden=>{
  Object.defineProperty(f.document,'hidden',{configurable:true,value:hidden});
  f.document.dispatchEvent(new f.w.Event('visibilitychange'));
 };
 visibility(true);
 const held=f.holdVerification(),proof=f.Visibility.verified([f.byId.get('shared')],scope);
 try {
  await within(held.entered.promise,10000,'Waiting for the delayed native membership page');
  await f.advance(295000);
  visibility(false);
 }finally{held.release.resolve();}
 assert.deepEqual(ids(await proof),['shared']);
 const cache=f.Visibility.membershipCache;
 assert.equal(cache.expires-f.w.Date.now(),5000);
 assert.equal(f.intervalSchedules.size,1);
 visibility(true);
 assert.equal(f.intervalSchedules.size,0,'an equal deadline cannot keep the visible interval alive');
 assert.equal([...f.timers.values()].filter(task=>task.at===cache.expires).length,1);
 await f.advance(5000);
 assert.equal(f.Visibility.membershipCache,null);
});

for(const state of ['visible','hidden'])test('F-16 membership expiry leaves a '+state+' Home alone',async t=>{
 const f=await fixture(t,{intervalClock:true}),page=f.el('div',{id:'indexPage',class:state==='hidden'?'page hide':'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);let shown=null;f.Home.show=next=>{shown=next;};f.Home.cache={marker:'old'};
 await f.Visibility.verified([f.items[2]],f.Data.scope());await f.advance(300000);
 assert(f.Home.cache,'the rows are kept');assert.equal(shown,null,'nothing is rebuilt');assert.equal(f.Visibility.membershipCache,null,'the list itself has expired');
});

test('F-16 membership expiry still rebuilds an open See all page',async t=>{
 const f=await fixture(t,{intervalClock:true}),page=f.el('div',{id:'indexPage',class:'page'},f.el('div',{id:'homeTab'}));
 f.document.body.append(page);let shown=null;f.Home.show=next=>{shown=next;};f.Home.cache={marker:'old'};f.Browse.urlKey=()=>'recent';
 await f.Visibility.verified([f.items[2]],f.Data.scope());await f.advance(299999);assert(f.Home.cache,'cache is retained before the deadline');
 await f.advance(1);assert.equal(f.Home.cache,null);assert.equal(shown,page);
});

for(const change of ['actor'])test('F-02 old membership expiry cannot refresh after '+change+' changes',async t=>{
 const f=await fixture(t,{intervalClock:true});let refreshes=0;f.Home.refreshAll=()=>refreshes++;
 await f.advance(1700);
 await f.Visibility.verified([f.items[2]],f.Data.scope());
 await f.advance(299999);
 const generation=f.Visibility.viewsGeneration;
 assert(f.Visibility.membershipExpiry,'the exact wakeup still owns the last millisecond');
 f.setUser('other');await f.advance(1);
 assert.equal(f.Visibility.viewsGeneration,generation,'the deadline races the native account change before the monitor');
 assert.equal(f.Visibility.membershipExpiry,null);
 assert.equal(refreshes,0);
});

test('F-02 an already queued expiry callback cannot invalidate a replacement membership snapshot',async t=>{
 const f=await fixture(t,{intervalClock:true}),scope=f.Data.scope(),shared=f.byId.get('shared'),moved=f.byId.get('visiblea');
 await f.advance(1700);
 await f.Visibility.verified([shared,moved],scope);
 // Capture the task to model a callback already queued when cancellation occurs.
 const oldExpiry=f.Visibility.membershipExpiry;
 await f.advance(299000);
 const timers=[...f.timers.values()].filter(task=>task.at===oldExpiry.deadline);
 assert.equal(timers.length,1,'one timer owns the membership deadline');
 const queued=timers[0].fn;
 f.membership.publica=f.membership.publica.filter(id=>id!==moved.Id);f.membership.secret.push(moved.Id);f.notify();
 assert.deepEqual(ids(await f.Visibility.verified([shared,moved],scope)),['shared']);
 await f.advance(1000);
 assert.equal(f.w.Date.now(),oldExpiry.deadline,'the queued old task runs at its original deadline while the replacement is still fresh');
 const cache=f.Visibility.membershipCache,expiry=f.Visibility.membershipExpiry,generation=f.Visibility.viewsGeneration,reads=f.requests.length;
 let refreshes=0;f.Home.refreshAll=()=>refreshes++;
 const descriptor=Object.getOwnPropertyDescriptor(f.Visibility,'membershipExpiry');let ownerReads=0,ownerWrites=0;
 Object.defineProperty(f.Visibility,'membershipExpiry',{configurable:true,get(){ownerReads++;return expiry;},set(){ownerWrites++;}});
 try{queued();}finally{Object.defineProperty(f.Visibility,'membershipExpiry',descriptor);}
 assert.deepEqual([ownerReads,ownerWrites],[0,0],'a retired deadline must stop before reentering the membership owner');
 assert.equal(f.Visibility.membershipCache,cache);assert.equal(f.Visibility.membershipExpiry,expiry);
 assert.equal(f.Visibility.viewsGeneration,generation);assert.equal(refreshes,0,'the obsolete callback cannot refresh or clear current rows');
 assert.deepEqual(ids(await f.Visibility.verified([shared,moved],scope)),['shared']);assert.equal(f.requests.length,reads,'replacement membership remains reusable');
 oldExpiry.cancel();
 await f.advance(expiry.deadline-f.w.Date.now());
 assert.equal(f.Visibility.membershipCache,null,'an obsolete cancellation cannot remove the replacement deadline');
});

test('F-02 cache cannot cross hidden-filter, view-list or account changes',async t=>{
 const f=await fixture(t),item=f.items.find(item=>item.Id==='visiblea'),scope=f.Data.scope();
 const reads=()=>f.requests.filter(x=>x.route==='Items'&&/^public/.test(x.query.ParentId||'')&&x.query.EnableTotalRecordCount==='true').length;
 await f.Visibility.verified([item],scope);const first=reads();
 f.Visibility.views=f.Visibility.views.slice();await f.Visibility.verified([item],scope);assert(reads()>first,'a replacement view list cannot reuse the snapshot');
 f.Prefs.values.libsHidden=['secret','publica'];assert.equal((await f.Visibility.verified([item],scope)).length,0,'a newly hidden library loses its cached membership');
 f.setUser('other');await assert.rejects(f.Visibility.verified([item],f.Data.scope()),error=>error.name==='VisibilityUnknownError');
});

test('F-02 large exact membership is reused and refreshed on notification and expiry',async t=>{
 const f=await fixture(t),original=f.client.getJSON,count=100001,guid=n=>'a'+n.toString(16).padStart(31,'0');
 const shared=guid(0),last=guid(count-1),absent='f'+'0'.repeat(31),below='0'.repeat(32),hiddenOnly='hiddenonly';let reads=0,includeLast=true;
 const differentFirstByte='b'+shared.slice(1),differentLastByte=guid(count);
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,parent=q.get('ParentId');
  if(parent&&q.get('EnableTotalRecordCount')==='true'){
   reads++;if(parent!=='publica')return{Items:[],TotalRecordCount:0};
   const total=includeLast?count:count-1,start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit'));
   return{Items:Array.from({length:Math.max(0,Math.min(limit,total-start))},(_,index)=>({Id:guid(total-1-start-index)})),TotalRecordCount:total};
  }
  return original(url);
 };
 // A title present in both a hidden and a visible library remains visible.
 f.membership.secret.push(shared);f.notify();await f.Visibility.ready();
 const formatted=last.toUpperCase().replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');
 const scope=f.Data.scope(),candidates=[shared,formatted,absent,below,hiddenOnly,differentFirstByte,differentLastByte].map(Id=>({Id,Type:'Movie'}));
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[shared,formatted]);
 const retained=f.Visibility.membershipCache.allowed;
 assert.equal(retained.size,count);
 assert.equal(retained.bytes.byteLength,count*16,'each GUID retains its complete 128-bit identity');
 const first=reads;assert(first>1,'the complete inventory requires multiple pages');
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[shared,formatted]);
 assert.equal(reads,first,'subsequent rows reuse the complete large inventory');
 includeLast=false;f.notify();
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[shared]);
 assert(reads>first,'a library notification rebuilds large membership');
 const notified=reads;includeLast=true;await f.advance(300000);
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[shared,formatted]);
 assert(reads>notified,'expiry rebuilds large membership');
 const old=f.Data.scope();f.setUser('other');
 await assert.rejects(f.Visibility.verified(candidates,old),error=>error.name==='VisibilityChangedError');
});

for(const nonGuidCount of [1000,1001])test('F-02 large membership preserves exact non-GUID IDs at count '+nonGuidCount,async t=>{
 const f=await fixture(t),original=f.client.getJSON,guidCount=100001,total=guidCount+nonGuidCount;
 const guid=n=>n.toString(16).padStart(32,'0'),nonGuid=n=>'odd_'+n;let reads=0;
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,parent=q.get('ParentId');
  if(parent&&q.get('EnableTotalRecordCount')==='true'){
   reads++;if(parent!=='publica')return{Items:[],TotalRecordCount:0};
   const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit'));
   return{Items:Array.from({length:Math.max(0,Math.min(limit,total-start))},(_,i)=>{
    const n=start+i;return{Id:n<guidCount?guid(n):nonGuid(n-guidCount)};
   }),TotalRecordCount:total};
  }
  return original(url);
 };
 const candidates=[guid(guidCount-1),nonGuid(nonGuidCount-1),nonGuid(nonGuidCount),'hiddenonly'].map(Id=>({Id,Type:'Movie'})),scope=f.Data.scope();
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[candidates[0].Id,candidates[1].Id]);
 const first=reads;assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[candidates[0].Id,candidates[1].Id]);
 if(nonGuidCount===1000)assert.equal(reads,first,'bounded non-GUID IDs are retained exactly');
 else assert.equal(reads,2*first,'overflow returns an exact result without retaining the snapshot');
});

test('F-02 large membership allocation failure returns exact results without caching',async t=>{
 const f=await fixture(t),original=f.client.getJSON,count=100001,guid=n=>n.toString(16).padStart(32,'0');let reads=0;
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,parent=q.get('ParentId');
  if(parent&&q.get('EnableTotalRecordCount')==='true'){
   reads++;if(parent!=='publica')return{Items:[],TotalRecordCount:0};
   const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit'));
   return{Items:Array.from({length:Math.max(0,Math.min(limit,count-start))},(_,i)=>({Id:guid(start+i)})),TotalRecordCount:count};
  }
  return original(url);
 };
 const NativeArray=f.w.Uint8Array;f.w.Uint8Array=function(){throw new f.w.RangeError('simulated allocation failure');};
 try{
  const candidates=[guid(count-1),guid(count),'hiddenonly'].map(Id=>({Id,Type:'Movie'})),scope=f.Data.scope();
  assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[guid(count-1)]);const first=reads;
  assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[guid(count-1)]);
  assert.equal(reads,2*first,'allocation failure cannot retain a partial membership snapshot');
 }finally{f.w.Uint8Array=NativeArray;}
});

test('F-01 actor change during large membership packing prevents publication',async t=>{
 const f=await fixture(t),original=f.client.getJSON,count=100001,guid=n=>n.toString(16).padStart(32,'0');
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,parent=q.get('ParentId');
  if(parent&&q.get('EnableTotalRecordCount')==='true'){
   if(parent!=='publica')return{Items:[],TotalRecordCount:0};
   const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit'));
   return{Items:Array.from({length:Math.max(0,Math.min(limit,count-start))},(_,i)=>({Id:guid(start+i)})),TotalRecordCount:count};
  }
  return original(url);
 };
 const NativeArray=f.w.Uint8Array,scope=f.Data.scope();let packed=false;
 f.w.Uint8Array=function(...args){packed=true;f.setUser('other');return new NativeArray(...args);};
 try{
  await assert.rejects(f.Visibility.verified([{Id:guid(0),Type:'Movie'}],scope),error=>error.name==='VisibilityChangedError');
  assert(packed,'the actor changed at the actual allocation boundary');
  assert.equal(f.Visibility.membershipCache,null,'the previous actor cannot publish a packed snapshot');
 }finally{f.w.Uint8Array=NativeArray;}
});

for(const count of [500000,500001])test('F-02 membership retention respects the '+count+' identifier boundary',async t=>{
 const f=await fixture(t),original=f.client.getJSON,guid=n=>n.toString(16).padStart(32,'0');let reads=0;
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,parent=q.get('ParentId');
  if(parent&&q.get('EnableTotalRecordCount')==='true'){
   reads++;if(parent!=='publica')return{Items:[],TotalRecordCount:0};
   const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit'));
   return{Items:Array.from({length:Math.max(0,Math.min(limit,count-start))},(_,i)=>({Id:guid(start+i)})),TotalRecordCount:count};
  }
  return original(url);
 };
 const scope=f.Data.scope(),candidates=[guid(0),guid(count-1),guid(count),'hiddenonly'].map(Id=>({Id,Type:'Movie'}));
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[guid(0),guid(count-1)]);const first=reads;
 assert.deepEqual(ids(await f.Visibility.verified(candidates,scope)),[guid(0),guid(count-1)]);
 if(count===500000)assert.equal(reads,first,'the boundary inventory remains reusable');
 else assert.equal(reads,2*first,'overflow is exact but is not retained');
});

for(const fault of ['unexpected error','expiry'])test('F-02 '+fault+' during large membership packing cannot publish a snapshot',async t=>{
 const f=await fixture(t),original=f.client.getJSON,count=100001,guid=n=>n.toString(16).padStart(32,'0');
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams,parent=q.get('ParentId');
  if(parent&&q.get('EnableTotalRecordCount')==='true'){
   if(parent!=='publica')return{Items:[],TotalRecordCount:0};
   const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit'));
   return{Items:Array.from({length:Math.max(0,Math.min(limit,count-start))},(_,i)=>({Id:guid(start+i)})),TotalRecordCount:count};
  }
  return original(url);
 };
 const NativeArray=f.w.Uint8Array,now=f.w.Date.now,scope=f.Data.scope(),unexpected=new f.w.Error('unexpected packing failure');let packed=false;
 f.w.Uint8Array=function(...args){
  packed=true;if(fault==='unexpected error')throw unexpected;
  f.w.Date.now=()=>now()+300000;return new NativeArray(...args);
 };
 try{
  await assert.rejects(f.Visibility.verified([{Id:guid(0),Type:'Movie'}],scope),error=>fault==='expiry'?error.name==='VisibilityUnknownError':error===unexpected);
  assert(packed,'the fault occurs at the real allocation boundary');assert.equal(f.Visibility.membershipCache,null);
 }finally{f.w.Uint8Array=NativeArray;f.w.Date.now=now;}
});

test('F-01 a transient invalidated Home row is retried rather than rendered empty',async t=>{
 const f=await runtime(t),cache={actor:f.Data.scope(),rows:{}};let calls=0;
 const rows=await f.Home.cached(cache,'test',async()=>{
  if(++calls<=2)throw new f.VisibilityChangedError();
  return [f.movies[0]];
 });
 assert.equal(calls,3);assert.deepEqual(ids(rows),[f.movies[0].Id]);
});

test('F-01 an invalidated Home load never retries under a replacement account',async t=>{
 const f=await runtime(t),cache={actor:f.Data.scope(),rows:{}};let calls=0;
 await assert.rejects(f.Home.cached(cache,'test',async()=>{calls++;f.setUser('other');throw new f.VisibilityChangedError();}),error=>error.name==='VisibilityChangedError');
 assert.equal(calls,1);assert.equal(cache.rows.test,undefined);
});

test('F-01 Featured retries instead of rendering a result from an old visibility generation',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage'),held=gate(),entered=gate();
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>[];let calls=0;
 f.Data.hero=()=>{if(++calls===1){entered.resolve();return held.promise;}return Promise.resolve([{...f.movies[1],Name:'Current featured'}]);};
 await f.Home.show(page);await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');await f.flush();f.Visibility.viewsGeneration++;
 held.resolve([{...f.movies[0],Name:'Stale featured'}]);await f.flush();
 assert(calls>=2,'Featured was retried');assert(!f.Home.root.textContent.includes('Stale featured'));
 assert.deepEqual(Array.from(f.Home.hero.items,item=>item.Name),['Current featured']);
});

test('M-4 retiring Home cancels the underlying Featured candidate read',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),held=gate(),read=f.Data.hero,native=f.client.getJSON;
 f.Home.unmount(tab);f.Prefs.rowsOn=()=>[];f.Prefs.values.hero='latest';
 const stale={...f.movies[0],Id:'retired-featured-candidate'},accepted=[],accept=f.UserState.accept;
 let result,settled=false;
 f.UserState.accept=function(item){if(item.Id===stale.Id)accepted.push(item.Id);return accept.call(this,item);};
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/Items'&&searchParams.get('Fields')?.includes('ProviderIds')){
   entered.resolve();return held.promise.then(()=>({Items:[stale]}));
  }
  return native.call(this,url);
 };
 f.Data.hero=function(...args){const pending=read.apply(this,args);void pending.then(()=>{settled=true;},error=>{settled=true;result=error.name;});return pending;};
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for the live Featured candidate request');
  f.Home.unmount(tab);await f.flush();
  const settledBeforeDelivery=settled;
  held.resolve();await f.flush();
  assert.deepEqual(accepted,[],'a cancelled Featured candidate never updates user state');
  assert.equal(settledBeforeDelivery,true,'retiring Home releases the request before Jellyfin replies');
  assert.equal(result,'StaleSessionError');
 }finally{held.resolve();}
});

test('R-7 a live Featured read remains serialized across a native library refresh',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),held=gate(),native=f.client.getJSON;
 f.Home.unmount(tab);f.Prefs.rowsOn=()=>[];f.Prefs.values.hero='latest';
 const stale={...f.movies[0],Name:'Retired native Featured'},current={...f.movies[1],Name:'Current native Featured'};
 let reads=0;
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/Items'&&searchParams.get('Fields')?.includes('ProviderIds')){
   if(++reads===1){entered.resolve();return held.promise.then(()=>({Items:[stale]}));}
   return Promise.resolve({Items:[current]});
  }
  return native.call(this,url);
 };
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for the original native Featured request');
  f.Home.refreshAll('library-change');await f.flush();
  assert.equal(reads,1,'automatic refresh leaves the outstanding request in flight');
  held.resolve();await f.flush();
  assert.equal(reads,2,'exactly one fresh native request follows settlement');
  assert.deepEqual(Array.from(f.Home.hero.items,item=>item.Name),['Current native Featured']);
 }finally{held.resolve();}
});

for(const failed of [false,true])test(`R-7 a native library refresh waits for the retired Featured read to ${failed?'fail':'finish'}`,async t=>{
 let notify;
 const f=await runtime(t,{home:true,beforeRun:(_w,client)=>{
  const subscribe=client.subscribe;
  client.subscribe=(types,callback)=>{
   if(types.includes('LibraryChanged'))notify=callback;
   return subscribe?.call(client,types,callback)||(()=>{});
  };
 }});
 const page=f.document.querySelector('#indexPage'),held=gate(),entered=gate(),fresh=gate();
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>[];
 let calls=0;
 f.Data.hero=()=>{
  if(++calls===1){entered.resolve();return held.promise;}
  return fresh.promise;
 };
 await f.Home.show(page);await within(entered.promise,10000,'Featured read must be in progress');
 const retired=f.Home.hero;
 assert(notify,'the real native visibility subscription is active');
 notify({Data:{ItemsUpdated:['fixture-title']}});await f.flush();
 assert.notEqual(f.Home.hero,retired,'native refresh replaces the original render');
 assert.equal(calls,1,'a replacement Featured read cannot overlap the retired one');
 held.resolve(failed?Promise.reject(new f.VisibilityChangedError()):[{...f.movies[0],Name:'Retired Featured'}]);await f.flush();
 assert.equal(calls,2,'the current Home starts a fresh read after settlement');
 assert(!f.Home.root.textContent.includes('Retired Featured'));
 fresh.resolve([{...f.movies[1],Name:'Current Featured'}]);await f.flush();
 assert.deepEqual(Array.from(f.Home.hero.items,item=>item.Name),['Current Featured']);
});

test('R-7 a pending Featured read and its queued refresh never block the next account',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage'),held=gate(),entered=gate(),replacement=gate();
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>[];
 const actors=[];
 f.Data.hero=()=>{
  const actor=f.Data.scope().uid;
  actors.push(actor);
  if(actor==='viewer'){entered.resolve();return held.promise;}
  return replacement.promise;
 };
 await f.Home.show(page);await within(entered.promise,10000,'the outgoing Featured read must be in progress');
 f.Home.refreshAll('library-change');await f.flush();
 assert.deepEqual(actors,['viewer'],'the second outgoing render waits for the first read');
 f.setUser('other');f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
 assert.deepEqual(actors,['viewer','other'],'the new account can load without waiting for the old account');
 held.resolve([{...f.movies[0],Name:'Outgoing Featured'}]);await f.flush();
 assert.deepEqual(actors,['viewer','other'],'retired work cannot start another read when it settles');
 assert.equal(f.Home.hero.items.length,0,'the old account cannot publish into the new Home');
 replacement.resolve([{...f.movies[1],Name:'Replacement account Featured'}]);await f.flush();
 assert.deepEqual(Array.from(f.Home.hero.items,item=>item.Name),['Replacement account Featured']);
});

test('R-7 a retiring Home cannot retry a library refresh under the next account',async t=>{
 const f=await runtime(t,{home:true});
 const root=f.Home.root;
 f.Home.invalidateVisibility();
 const retry=[...root.querySelectorAll('.mqh-refresh-action')].find(button=>button.textContent==='Retry now');
 assert(retry?.isConnected,'the retiring Home still has an actionable refresh banner');
 f.setUser('other');
 const before=f.requests.length;
 retry.click();
 await f.flush();
 assert.equal(f.requests.length,before,'a previous account cannot initiate a new account refresh');
 assert(retry.isConnected,'the stale click leaves navigation to the current account');
});

test('F-01 Featured failure from a previous account cannot retry or change its old Home',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage'),held=gate(),entered=gate();
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>[];let calls=0;
 f.Data.hero=()=>{calls++;entered.resolve();return held.promise;};
 await f.Home.show(page);await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_revision.cjs');await f.flush();const hero=f.Home.hero,cache=f.Home.cache;
 f.setUser('other');held.resolve(Promise.reject(new f.VisibilityChangedError()));await f.flush();
 assert.equal(calls,1,'the prior account cannot start a retry after the switch');
 assert(!hero.node.classList.contains('mqh-load-error'),'the stale failure cannot render an error');
 assert(!cache.hero,'the stale failure cannot populate the former Home cache');
});

test('F-01 initial visibility setup does not duplicate a valid Featured request',async t=>{
 const f=await runtime(t,{home:true,initialUser:null}),page=f.document.querySelector('#indexPage');
 f.setUser('viewer');f.Prefs.rowsOn=()=>[];f.Visibility.reset();let calls=0;
 f.Data.hero=async()=>{calls++;await f.Visibility.ready();return [{...f.movies[0],Name:'Initial featured'}];};
 await f.Home.show(page);await f.flush();assert.equal(calls,1,'initial readiness and Featured share the same load');
 assert.deepEqual(Array.from(f.Home.hero.items,item=>item.Name),['Initial featured']);
});

test('F-01 repeated Featured visibility changes show a recoverable error after bounded retries',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage');
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>[];let calls=0;
 f.Data.hero=async()=>{calls++;throw new f.VisibilityChangedError();};
 await f.Home.show(page);await f.flush();assert.equal(calls,3,'two retries follow the first attempt');
 assert(f.Home.hero.node.classList.contains('mqh-load-error'));assert.match(f.Home.hero.node.textContent,/Couldn.t load/);
});

test('F-01 exhausted See all retries leave a retry action and preserve the page position',async t=>{
 const f=await runtime(t,{home:true});let fail=true,calls=0;const offsets=[];
 f.Data.page=async(_,next)=>{calls++;offsets.push(next);if(fail)throw new f.VisibilityChangedError();return{items:[f.movies[0]],next:next+1,done:true,total:1};};
 f.Browse.open('latestMovies');await f.flush();
 assert.equal(calls,3);assert.equal(f.Browse.state.next,0);assert(f.Browse.state.error);assert(!f.Browse.state.done);
 assert.deepEqual(offsets,[0,0,0]);const button=f.Browse.node.querySelector('.mqh-browse-end button');assert(button);assert.equal(button.textContent,'Retry');
 fail=false;button.click();await f.flush();assert.equal(f.Browse.state.next,1);assert(!f.Browse.state.error);assert(f.Browse.node.querySelector('.mqh-grid .mqh-card[data-id]'));
});
