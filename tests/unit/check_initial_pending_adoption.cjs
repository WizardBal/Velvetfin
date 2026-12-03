'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};};
const prefsGets=f=>f.requests.filter(request=>request.route==='DisplayPreferences/velvetfin');
const currentPrefs=()=>({CustomPrefs:{home:'on',libsCustom:'1',libsHidden:''}});
const oldPrefs=()=>({CustomPrefs:{home:'off',libsCustom:'1',libsHidden:'old-private-library'}});
const monitor=f=>{for(const tick of f.intervals)tick();};

// proves: VF-0463
test('the first account monitor adopts an in-flight first preference read before Home mounts',async t=>{
 const pending=gate(),f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},response:route=>route==='DisplayPreferences/velvetfin'?pending.promise:undefined});
 assert.equal(f.Home.root,null,'the initially signed-out document has no Home root');
 f.setUser('viewer');
 const loading=f.Prefs.load();await f.flush();
 assert.equal(prefsGets(f).length,1,'the first preferences request is now pending');
 assert.equal(f.Prefs.loading.promise,loading);
 assert.equal(f.Home.root,null,'the 250 ms ready poll has not mounted Home yet');

 monitor(f);await f.flush();
 const observedLoad=f.Prefs.loading.promise,observedGets=prefsGets(f).length;
 assert.equal(observedLoad,loading,'the account monitor preserves the existing actor-owned pending load');
 assert.equal(observedGets,1,'the account monitor does not issue a second preferences GET');
 assert.equal(f.Home.root,null,'Home remains unmounted while the server preference read is pending');

 pending.resolve(currentPrefs());
 await f.advance(250);await f.flush();
 assert.equal(prefsGets(f).length,1);
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1,'the ready poll and account monitor leave one Home root');
 assert(f.Home.root?.isConnected);
 assert.equal(f.Home.root._mqUser,'viewer');
 assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor),'the mounted Home belongs to the newly signed-in actor');
 assert.equal(f.Prefs.loadedFor,'viewer');
 assert.equal(f.Prefs.values.home,'on');
});

for(const change of ['user','client','server','signout'])test('a stale pending initial preference read cannot be adopted after '+change+' change',async t=>{
 const reads=[gate(),gate()];let readIndex=0;
 const f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},response:route=>route==='DisplayPreferences/velvetfin'?reads[readIndex++].promise:undefined});
 f.setUser('viewer');
 const oldLoad=f.Prefs.load();await f.flush();
 assert.equal(prefsGets(f).length,1);
 if(change==='user')f.setUser('other');
 else if(change==='client')f.w.ApiClient={...f.client};
 else if(change==='server')f.client.serverId=()=> 'server-B';
 else f.setUser(null);
 monitor(f);await f.flush();
 const observedGets=prefsGets(f).length,observedLoad=f.Prefs.loading&&f.Prefs.loading.promise;

 if(change==='signout'){
  reads[0].resolve(oldPrefs());await oldLoad;await f.flush();
  assert.equal(observedGets,1,'sign-out does not start a replacement preference read');
  assert.equal(f.Home.root,null);
  assert.notEqual(f.Prefs.values?.home,'off','the stale response cannot publish the old account choice');
  assert.equal(f.Prefs.loadedFor,null);
  return;
 }

 reads[0].resolve(oldPrefs());reads[1].resolve(currentPrefs());
 await Promise.allSettled([oldLoad,observedLoad].filter(Boolean));await f.advance(250);await f.flush();
 assert.equal(observedGets,2,'a changed actor starts its own preference read');
 assert.notEqual(observedLoad,oldLoad,'the old actor request is no longer the current load');
 const expectedUser=change==='user'?'other':'viewer';
 assert.equal(f.Prefs.loadedFor,expectedUser);
 assert(f.Prefs.sessionLifetime.isActive(f.Prefs.loadedScope));
 assert.notEqual(f.Prefs.values.home,'off');
 assert.equal(prefsGets(f).length,2);
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
 assert(f.Home.root?.isConnected);
 assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
});

const retainedStateCases=[
 {name:'Home.cache',seed:(f,owner)=>{f.Home.cache={key:'old-home',uid:owner.uid,actor:owner,at:Date.now(),hero:null,rows:{},reused:false};},clean:f=>f.Home.cache===null},
 {name:'detached real Home.hero',seed:(f,owner)=>{const hero=new f.Hero(f.document.createElement('div'));f.Home.hero=hero;return()=>hero.destroy();},clean:f=>f.Home.hero===null},
 {name:'PrivateSettings cached payload',seed:(f,owner)=>{f.PrivateSettings.loadedFor=owner.uid;f.PrivateSettings.loadedScope=owner;f.PrivateSettings.defaultHidden=['old-private'];f.PrivateSettings.textTitles=new Set(['old-title']);},clean:f=>f.PrivateSettings.loadedFor===null&&f.PrivateSettings.defaultHidden===null},
 {name:'Visibility.views',seed:(f,owner)=>{f.Visibility.views=[{Id:'old-view',Name:'Old view'}];f.Visibility.viewsFor=owner.uid;f.Visibility.viewsOwner=owner.client;f.Visibility.viewsServer=owner.server;},clean:f=>f.Visibility.views===null},
 {name:'Visibility.viewsLoading',seed:(f,owner,aux)=>{const held=gate();aux.push(held);f.Visibility.viewsLoading={uid:owner.uid,client:owner.client,server:owner.server,promise:held.promise,lifetime:new f.w.AbortController()};},clean:f=>f.Visibility.viewsLoading===null},
 {name:'Visibility.index',seed:(f,owner)=>{f.Visibility.index=new Set(['old-private']);f.Visibility.indexScope=owner;f.Visibility.indexKey='old-index';},clean:f=>f.Visibility.index===null},
 {name:'Visibility.building',seed:(f,owner,aux)=>{const held=gate();aux.push(held);f.readinessLifetime=new f.w.AbortController();f.Visibility.building={key:'old-index',scope:owner,promise:held.promise,lifetime:f.readinessLifetime};},clean:f=>f.Visibility.building===null&&f.readinessLifetime.signal.aborted},
 {name:'Visibility.subscription',seed:(f,owner)=>{f.Visibility.subscription=()=>{f.subscriptionStopped=true;};f.Visibility.subscriptionScope=owner;f.Visibility.subscribedClient=owner.client;},clean:f=>f.Visibility.subscription===null&&f.subscriptionStopped===true},
 {name:'Items actor and entry',seed:(f,owner)=>{f.Items.actor=owner;Map.prototype.set.call(f.Items,'old-item',{Id:'old-item',Name:'Old item'});},clean:f=>f.Items.size===0},
 {name:'UserState values with identity and client',seed:(f,owner)=>{f.UserState.client=owner.client;f.UserState.identity=owner.server+'|'+owner.uid;f.UserState.values.set('old-item',{patch:{IsFavorite:true},at:Date.now()});},clean:f=>f.UserState.values.size===0},
 {name:'Services cache key and client',seed:(f,owner)=>{f.Services.cache={client:owner.client,key:owner.uid+'|'+owner.server+'|',at:Date.now(),groups:[]};},clean:f=>!f.Services.cache||f.Services.cache.client!==f.w.ApiClient||f.Services.cache.key!=='viewer|'+f.w.ApiClient.serverId()+'|'},
 {name:'LibraryHover maps with owner and identity',seed:(f,owner)=>{f.LibraryHover.owner=owner.client;f.LibraryHover.identity=owner.server+':'+owner.uid;f.LibraryHover.cache.set('old-item',{Id:'old-item'});f.LibraryHover.requests.set('old-item',Promise.resolve(null));f.LibraryHover.lists.set('old-library',[]);},clean:f=>!f.LibraryHover.cache.size&&!f.LibraryHover.requests.size&&!f.LibraryHover.lists.size},
 {name:'Browse.last actor',seed:(f,owner)=>{f.Browse.last={key:'latestMovies',ctx:'viewer|',actor:owner,state:{items:[{Id:'old-feed-item'}],error:false},scrollY:0,at:Date.now()};},clean:f=>f.Browse.last===null},
 {name:'Data.emptyParents cached entry scope',seed:(f,owner,aux)=>{const held=gate();aux.push(held);f.Data.emptyParents.set('old-library',{scope:owner,parent:'old-library',views:[],viewsAt:Date.now(),hidden:'',at:Date.now(),promise:held.promise});},clean:f=>f.Data.emptyParents.size===0},
 {name:'CardImages pending actor and hidden libraries',seed:(f,owner)=>{const card=f.buildCard({Id:'old-image-card',Name:'Old image card',Type:'Movie',ImageTags:{Primary:'old-primary',Logo:'old-logo'},BackdropImageTags:['old-backdrop']},'landscape');f.document.body.append(card);f.Items.clear();f.Items.actor=null;return()=>f.CardImages.release(card);},clean:f=>Array.from(f.CardImages.pending.values()).some(entry=>!f.Data.sessionLifetime.isActive(entry.actor))===false}
];

for(const scenario of retainedStateCases)test('a pending initial preference read cannot adopt stale '+scenario.name,async t=>{
 const reads=[gate(),gate()],aux=[];let readIndex=0;
 const f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},autoIntersect:false,response:route=>route==='DisplayPreferences/velvetfin'?reads[Math.min(readIndex++,1)].promise:undefined});
 f.setUser('previous-user');
 const oldOwner=f.Data.scope(),release=scenario.seed(f,oldOwner,aux)||(()=>{});
 f.setUser('viewer');
 const original=f.Prefs.load();await f.flush();
 assert.equal(prefsGets(f).length,1);
 monitor(f);await f.flush();
 const observed={gets:prefsGets(f).length,load:f.Prefs.loading&&f.Prefs.loading.promise};

 aux.forEach(held=>held.resolve(null));
 release();
 observed.clean= scenario.clean(f);
 reads[0].resolve(currentPrefs());reads[1].resolve(currentPrefs());
 await Promise.allSettled([original,observed.load].filter(Boolean));
 await f.advance(250);await f.flush();

 assert.equal(observed.gets,2,'stale retained '+scenario.name+' forces normal actor cleanup and a new preference read');
 assert.notEqual(observed.load,original,'the stale retained state does not adopt the pending read');
 assert(observed.clean,'the monitor clears '+scenario.name+' before rebuilding Home');
 assert.equal(f.Prefs.loadedFor,'viewer');
 assert(f.Home.root?.isConnected);
 assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
});

test('a current-owned Home cache is retained beside a pending first preference read',async t=>{
 const pending=gate(),f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},response:route=>route==='DisplayPreferences/velvetfin'?pending.promise:undefined});
 f.setUser('viewer');const owner=f.Data.scope(),cache={key:'current-home',uid:'viewer',actor:owner,at:Date.now(),hero:null,rows:{},reused:false};f.Home.cache=cache;
 const emptyParent={scope:owner,parent:'current-library',views:[],viewsAt:Date.now(),hidden:'',at:Date.now(),promise:Promise.resolve(true)};f.Data.emptyParents.set('current-library',emptyParent);
 const loading=f.Prefs.load();await f.flush();monitor(f);await f.flush();
 const observedGets=prefsGets(f).length,observedLoad=f.Prefs.loading&&f.Prefs.loading.promise,cacheRetained=f.Home.cache===cache,emptyParentRetained=f.Data.emptyParents.get('current-library')===emptyParent;
 pending.resolve(currentPrefs());await loading;await f.advance(250);await f.flush();
 assert.equal(observedGets,1);
 assert.equal(observedLoad,loading);
 assert(cacheRetained,'the monitor preserves a current-owned cache');
 assert(emptyParentRetained,'the monitor preserves a current-owned empty-parent entry');
 assert(f.Home.root?.isConnected);
});

test('empty maps and stale tombstone owners do not force cleanup of a pending first preference read',async t=>{
 const pending=gate(),f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},response:route=>route==='DisplayPreferences/velvetfin'?pending.promise:undefined});
 f.setUser('previous-user');const tombstone=f.Data.scope();
 f.Visibility.actorScope=tombstone;
 f.Items.actor=tombstone;
 f.UserState.client=tombstone.client;f.UserState.identity=tombstone.server+'|'+tombstone.uid;
 f.LibraryHover.owner=tombstone.client;f.LibraryHover.identity=tombstone.server+':'+tombstone.uid;
 f.setUser('viewer');
 const loading=f.Prefs.load();await f.flush();monitor(f);await f.flush();
 const observedGets=prefsGets(f).length,observedLoad=f.Prefs.loading&&f.Prefs.loading.promise;
 const emptyBeforeLoad=f.Items.size===0&&f.UserState.values.size===0&&f.LibraryHover.cache.size+f.LibraryHover.requests.size+f.LibraryHover.lists.size===0;
 pending.resolve(currentPrefs());await loading;await f.advance(250);await f.flush();
 assert.equal(observedGets,1);
 assert.equal(observedLoad,loading);
 assert(emptyBeforeLoad,'empty owner pointers are harmless before Home creates current-user entries');
});

test('the first monitor adopts concurrently pending preference and private-settings reads',async t=>{
 const preferences=gate(),settings=gate();
 const f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},response:route=>route==='DisplayPreferences/velvetfin'?preferences.promise:route==='Velvetfin/Settings'?settings.promise:undefined});
 f.setUser('viewer');
 const preferenceLoad=f.Prefs.load(),settingsLoad=f.PrivateSettings.load();await f.flush();
 assert.equal(prefsGets(f).length,1);
 assert.equal(f.requests.filter(request=>request.route==='Velvetfin/Settings').length,1);
 const preferencePending=f.Prefs.loading.promise,settingsPending=f.PrivateSettings.loading.promise;
 monitor(f);await f.flush();
 const observed={preferenceGets:prefsGets(f).length,settingsGets:f.requests.filter(request=>request.route==='Velvetfin/Settings').length,
  preference:f.Prefs.loading&&f.Prefs.loading.promise,settings:f.PrivateSettings.loading&&f.PrivateSettings.loading.promise};
 preferences.resolve(currentPrefs());settings.resolve({defaultHidden:[]});
 await Promise.all([preferenceLoad,settingsLoad]);await f.advance(250);await f.flush();
 assert.equal(observed.preferenceGets,1,'the monitor keeps the existing preference request');
 assert.equal(observed.settingsGets,1,'the monitor keeps the existing private-settings request');
 assert.equal(observed.preference,preferencePending);
 assert.equal(observed.settings,settingsPending);
 assert.equal(f.requests.filter(request=>request.route==='Velvetfin/Settings').length,1);
 assert.equal(prefsGets(f).length,1);
 assert(f.Home.root?.isConnected);
 assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
});

function currentPendingCard(f){
 const card=f.buildCard({Id:'current-pending-card',Name:'Current pending card',Type:'Movie',ImageTags:{Primary:'pending-primary',Logo:'pending-logo'},BackdropImageTags:['pending-backdrop']},'landscape');
 f.document.body.append(card);
 return card;
}
function setCurrentHiddenChoice(f,kind){
 const owner=f.Data.scope();
 f.Prefs.values=Object.assign(f.Prefs.blank(),{libsHidden:['hidden-library']});
 if(kind==='confirmed'){
  f.Prefs.loadedFor=owner.uid;f.Prefs.loadedScope=owner;f.Prefs.unconfirmed=false;
  f.Prefs.cachedFor=null;f.Prefs.cachedScope=null;
 }else{
  f.Prefs.loadedFor=null;f.Prefs.loadedScope=null;f.Prefs.unconfirmed=true;
  f.Prefs.cachedFor=owner.uid;f.Prefs.cachedScope=owner;
 }
}

test('a current-owned pending card image with the current hidden fingerprint is adoptable',async t=>{
 const pending=gate(),f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},autoIntersect:false,response:route=>route==='DisplayPreferences/velvetfin'?pending.promise:undefined});
 f.setUser('viewer');const card=currentPendingCard(f),imageCount=f.CardImages.pending.size;
 const loading=f.Prefs.load();await f.flush();monitor(f);await f.flush();
 const observedGets=prefsGets(f).length,observedLoad=f.Prefs.loading&&f.Prefs.loading.promise,preservedImages=f.CardImages.pending.size===imageCount&&imageCount>0;
 f.CardImages.release(card);
 pending.resolve(currentPrefs());await loading;await f.advance(250);await f.flush();
 assert.equal(observedGets,1);
 assert.equal(observedLoad,loading);
 assert(preservedImages,'the owned pending card artwork remains queued across first-user adoption');
 assert(f.Home.root?.isConnected);
});

for(const choice of ['confirmed','cached'])test('pending card images are rejected when '+choice+' hidden-library choices change their fingerprint',async t=>{
 const reads=[gate(),gate()];let readIndex=0;
 const f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},autoIntersect:false,response:route=>route==='DisplayPreferences/velvetfin'?reads[Math.min(readIndex++,1)].promise:undefined});
 f.setUser('viewer');const card=currentPendingCard(f),imageCount=f.CardImages.pending.size;
 const original=f.Prefs.load();await f.flush();setCurrentHiddenChoice(f,choice);monitor(f);await f.flush();
 const observed={gets:prefsGets(f).length,load:f.Prefs.loading&&f.Prefs.loading.promise,images:imageCount};
 f.CardImages.release(card);
 reads[0].resolve(currentPrefs());reads[1].resolve(currentPrefs());
 await Promise.allSettled([original,observed.load].filter(Boolean));await f.advance(250);await f.flush();
 assert(observed.images>0);
 assert.equal(observed.gets,2,'the changed hidden-library fingerprint forces a fresh preference load');
 assert.notEqual(observed.load,original);
 assert.equal(f.Prefs.loadedFor,'viewer');
 assert(f.Home.root?.isConnected);
});

test('unowned malformed confirmed preferences cannot accompany adoption of a pending first read',async t=>{
 const reads=[gate(),gate()];let readIndex=0;
 const f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},response:route=>route==='DisplayPreferences/velvetfin'?reads[Math.min(readIndex++,1)].promise:undefined});
 f.setUser('viewer');
 const original=f.Prefs.load();await f.flush();
 f.Prefs.values={home:'off'};f.Prefs.unconfirmed=false;f.Prefs.loadedFor=null;f.Prefs.loadedScope=null;f.Prefs.cachedFor=null;f.Prefs.cachedScope=null;
 monitor(f);await f.flush();
 const observed={gets:prefsGets(f).length,load:f.Prefs.loading&&f.Prefs.loading.promise};
 reads[0].resolve(currentPrefs());reads[1].resolve(currentPrefs());
 await Promise.allSettled([original,observed.load].filter(Boolean));await f.advance(250);await f.flush();
 assert.equal(observed.gets,2,'malformed confirmed values without an owner force ordinary cleanup and reload');
 assert.notEqual(observed.load,original);
 assert.equal(f.Prefs.loadedFor,'viewer');
 assert(f.Home.root?.isConnected);
});

test('F-15 sign-out clears heroCollection/heroTag and non-Home boot does not spuriously reset at maintenance tick',async t=>{
 {
  const f=await runtime(t,{home:false,config:{rows:[]}});
  f.CFG.heroCollection='col-1';
  f.CFG.heroTag='tag-1';
  f.setUser(null);
  monitor(f);await f.flush();
  assert.equal(f.CFG.heroCollection,'');
  assert.equal(f.CFG.heroTag,'');
 }
 {
  const f=await runtime(t,{home:false,initialUser:null,config:{rows:[]},response:route=>{
   if(route==='DisplayPreferences/velvetfin')return currentPrefs();
   if(route==='UserViews')return {Items:[{Id:'m1',Name:'Movies',CollectionType:'movies'}]};
  }});
  f.w.history.replaceState(null,'','#/movies?topParentId=m1');
  f.setUser('viewer');
  await f.Prefs.load();
  const getsBefore=prefsGets(f).length;
  const host=f.el('div',{class:'mqh-library-root'});
  f.document.body.append(host);
  f.Browse.open('library:movies:m1',{fromUrl:true,targetRoot:host});
  await f.flush();
  const browseNode=f.Browse.node;
  assert(browseNode?.isConnected);
  monitor(f);await f.flush();
  assert.equal(f.Browse.node,browseNode,'completed prefs.load and mounted library Browse survive first monitor tick');
  assert.equal(prefsGets(f).length,getsBefore,'non-Home adoption does not trigger spurious retireAccount reload');
 }
 {
  const f=await runtime(t,{home:false,initialUser:null,config:{rows:[]}});
  f.setUser('old-viewer');
  const host=f.el('div',{class:'mqh-library-root'});
  f.document.body.append(host);
  f.Browse.open('latestMovies',{fromUrl:true,targetRoot:host});
  await f.flush();
  assert(f.Browse.node);
  f.setUser('new-viewer');
  monitor(f);await f.flush();
  assert.equal(f.Browse.node,null,'stale mounted Browse forces cleanup on actor change');
 }
});
