const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return{promise,resolve,reject}};
function replace(f,change){if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'other-server'}
for(const change of ['user','client','server'])test('VF-0024 visibility cannot trust prior actor preference/default readiness after '+change,async t=>{const f=await runtime(t);await f.PrivateSettings.load();assert(f.Visibility.settingsKnown());replace(f,change);assert.equal(f.Visibility.settingsKnown(),false)});
for(const method of ['feedViews','visibleLibsFor'])for(const change of ['user','client','server'])test('VF-0024 '+method+' cannot return old library metadata after '+change,async t=>{
 const f=await runtime(t),held=gate();if(method==='feedViews')f.Visibility.getViews=()=>held.promise;else{f.Prefs.values.libsHidden=['hidden'];f.Visibility.feedViews=()=>held.promise}const pending=f.Visibility[method]('Movie');replace(f,change);held.resolve([{Id:'old-visible',CollectionType:'movies'}]);assert.equal((await pending).length,0);
});
test('F-01 visible feed parents reflect the latest saved choice when the list arrives',async t=>{
 const f=await runtime(t),held=gate();
 f.Prefs.values.libsHidden=['previously-hidden'];
 f.Visibility.feedViews=()=>held.promise;
 const pending=f.Visibility.visibleLibsFor('Movie');
 try{assert(await f.Prefs.save({libsHidden:['newly-hidden']}));}
 finally{held.resolve(['previously-hidden','newly-hidden'].map(Id=>({Id,CollectionType:'movies'})));}
 assert.deepEqual(Array.from(await pending,view=>view.Id),['previously-hidden']);
});
for(const change of ['user','client','server'])test('VF-0024 queued library-list read cannot dispatch after '+change,async t=>{const f=await runtime(t);f.Visibility.reset();const before=f.requests.length,pending=f.Visibility.getViews();replace(f,change);await pending;assert.equal(f.requests.length,before)});
for(const change of ['user','client','server'])test('VF-0024 cached library list cannot answer for a replacement actor after '+change,async t=>{
 const f=await runtime(t),ids=async()=>Array.from(await f.Visibility.getViews(),view=>view.Id);await f.Visibility.getViews();f.Visibility.views=[{Id:'old-private-library'}];assert.deepEqual(await ids(),['old-private-library'],'the same actor reuses the cached list');
 replace(f,change);assert.deepEqual(await ids(),['movies','shows'],'a new owner gets its own library list');
});
for(const change of ['user','client','server'])test('VF-0024 old native LibraryChanged callback is inert after '+change,async t=>{
 let callback;const f=await runtime(t,{beforeRun:(w,client)=>{client.subscribe=(types,fn)=>{callback=fn;return()=>{}}}});assert(callback);let refreshed=0;f.Home.refreshAll=()=>refreshed++;f.Visibility.viewsAt=123;replace(f,change);callback();assert.equal(refreshed,0);assert.equal(f.Visibility.viewsAt,123);
});
test('VF-0024 same API object with a new server replaces its native subscription',async t=>{let subscriptions=0,unsubscribed=0;const f=await runtime(t,{beforeRun:(w,client)=>{client.subscribe=(types)=>{if(types.includes('UserDataChanged'))return()=>{};subscriptions++;return()=>unsubscribed++}}});replace(f,'server');f.Visibility.watchClient();assert.equal(subscriptions,2);assert.equal(unsubscribed,1)});
for(const [stage,changes] of [['before-timer',['server']],['preferences',['user','client','server']],['private-settings',['user','client','server']],['index',['user','client','server']]])for(const change of changes)test('VF-0024 old visibility retry stops at '+stage+' after '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();let preferences=0,settings=0,indexes=0,refresh=0;f.Prefs.unconfirmed=stage==='preferences';f.Prefs.load=async()=>{preferences++;if(stage==='preferences'){entered.resolve();return held.promise}};f.PrivateSettings.load=async()=>{settings++;if(stage==='private-settings'){entered.resolve();return held.promise}};f.Visibility.ready=async()=>{indexes++;if(stage==='index'){entered.resolve();return held.promise}};f.Home.refreshAll=()=>refresh++;
 f.Visibility.retry();if(stage==='before-timer'){replace(f,change);await f.advance(30000)}else{await f.advance(30000);await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_ownership.cjs');replace(f,change);held.resolve();await f.flush()}
 if(stage==='before-timer')assert.equal(preferences+settings+indexes,0);if(stage==='preferences')assert.equal(settings+indexes,0);if(stage==='private-settings')assert.equal(indexes,0);assert.equal(refresh,0);if(stage==='index')assert.equal(f.Visibility.retryJob,null);
});
test('VF-0024 signed-out visibility never schedules a private retry',async t=>{const f=await runtime(t,{initialUser:null}),before=f.timers.size;f.Visibility.retry();assert.equal(f.timers.size,before);assert.equal(f.Visibility.retryJob,null);assert.equal(f.requests.length,0)});
for(const change of ['user','client','server'])test('VF-0024 replacement actor cancels the old retry and starts its own first backoff '+change,async t=>{
 const f=await runtime(t),before=new Set(f.timers.keys());
 f.Visibility.retry();
 const first=[...f.timers.keys()].filter(id=>!before.has(id));
 assert.equal(first.length,1);
 replace(f,change);f.Visibility.retry();
 const current=[...f.timers].filter(([id])=>!before.has(id));
 assert.equal(current.length,1);assert.notEqual(current[0][0],first[0]);assert(!f.timers.has(first[0]));
 assert.equal(f.Visibility.settingsKnown(),false);
 assert.equal(current[0][1].at-f.w.Date.now(),1000,'A replacement actor starts its own cheap settings recovery before any library index is trusted');
});
for(const change of ['user','client','server'])test('VF-0024 unknown-readiness preparation cannot recursively load a replacement actor '+change,async t=>{
 const f=await runtime(t),held=gate(),entered=gate();f.Prefs.unconfirmed=true;f.Prefs.cachedFor=null;f.Prefs.load=()=>{entered.resolve();return held.promise};f.PrivateSettings.load=async()=>{};const before=f.requests.length,pending=f.Visibility.ready();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_ownership.cjs');replace(f,change);held.resolve();await pending;assert.equal(f.requests.length,before);assert.equal(f.Visibility.building,null);assert.equal(f.Visibility.retryJob,null);
});
for(const change of ['user','client','server'])test('VF-0024 a stale library-list failure cannot publish hidden-index backoff '+change,async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.Prefs.values.libsHidden=['secret'];const held=gate(),entered=gate(),warnings=[];f.Visibility.feedViews=()=>{entered.resolve();return held.promise};f.w.console.warn=(...args)=>warnings.push(args);const pending=f.Visibility.ready();await within(entered.promise, 10000, 'Waiting for entered.promise in check_visibility_ownership.cjs');replace(f,change);held.reject(Error('old library list unavailable'));await pending;assert.equal(f.Visibility.failures.size,0);assert.equal(warnings.length,0);assert.equal(f.Visibility.index,null);
});
for(const change of ['client','server'])test('VF-0024 even refreshed settings cannot authorize use of a previous actor index '+change,async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.Visibility.index=new f.w.Set(['hidden']);const old=f.Prefs.scope();f.Visibility.indexScope=old;replace(f,change);await Promise.all([f.Prefs.load(),f.PrivateSettings.load()]);assert(f.Visibility.settingsKnown());await assert.rejects(f.Visibility.verified([{Id:'unverified-item'}],old),error=>error.name==='VisibilityChangedError');
});
test('VF-0024 unknown preferences reject direct item visibility before any index exists',async t=>{const f=await runtime(t);f.Prefs.unconfirmed=true;f.Prefs.cachedFor=null;await assert.rejects(f.Visibility.verified([{Id:'unverified'}],f.Data.scope()),error=>error.name==='VisibilityUnknownError')});

test('F-15 signed-out visibility never subscribes LibraryChanged and non-Home sign-in attaches visibility',async t=>{
 let libSubs=0,unsubs=0;
 const f=await runtime(t,{initialUser:null,home:false,beforeRun:(w,client)=>{
  w.history.replaceState(null,'','#/movies');
  client.subscribe=(types)=>{if(types.includes('LibraryChanged')){libSubs++;return()=>{unsubs++;};}return()=>{};};
 }});
 f.Visibility.watchClient();
 assert.equal(libSubs,0,'signed-out client must not subscribe to LibraryChanged');
 f.setUser('viewer');
 f.w.dispatchEvent(new f.w.Event('hashchange'));
 await f.flush();
 assert.equal(libSubs,1,'signed-in non-Home reconciliation attaches LibraryChanged subscription');
});
