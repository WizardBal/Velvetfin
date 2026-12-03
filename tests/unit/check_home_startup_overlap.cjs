const { within } = require('../../tools/test_support.cjs');
'use strict';
// The existing adapter loads and instruments the unmodified VELVETFIN_TEST_JS (or current source).
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {runtime} = require('../../tools/dom_runtime.cjs');

function gate() { let resolve; const promise = new Promise(done => { resolve = done; }); return {promise, resolve}; }

test('R-7 signed-in Home starts settings before Jellyfin inserts its Home tab', async t => {
 const settings=gate();
 let nativePage,reads=0;
 const f=await runtime(t,{home:true,autoIntersect:false,beforeRun(w){
  nativePage=w.document.querySelector('#indexPage');
  nativePage.remove();
 },response(route){
  if(route==='Velvetfin/Settings'){reads++;return settings.promise;}
 }});
 try {
  assert.equal(reads,1,'the current account starts its settings read before the native tab exists');
  assert.equal(f.Home.root,null);
  assert(f.requests.some(row=>row.route==='DisplayPreferences/velvetfin'),'preferences start independently');
  f.document.body.append(nativePage);
  await f.Home.show(nativePage);
  await f.flush();
  assert.equal(reads,1,'the visible Home shares the same pending settings read');
  assert(f.Home.root?.isConnected,'waiting on settings still permits the confirmed Home shell');
 } finally {settings.resolve({defaultHidden:[]});await f.flush();}
 assert.equal(f.PrivateSettings.loadedFor,'viewer');
 assert.equal(reads,1);
});

for(const [label,hash,config] of [
 ['the library tab','#/home?tab=1',{}],
 ['Details','#/details?id=fixture',{}],
 ['Login','#/login',{}],
 ['disabled Home','#/home',{home:false}],
 ['TV layout','#/home',{}]
])test('R-7 early Home settings stay off for '+label,async t=>{
 const f=await runtime(t,{home:true,config,beforeRun(w){
  w.document.querySelector('#indexPage').remove();
  w.history.replaceState({},'',hash);
  if(label==='TV layout')w.document.documentElement.classList.add('layout-tv');
 }});
 assert(!f.requests.some(row=>row.route==='Velvetfin/Settings'));
});

async function fixture(t) {
 const f = await runtime(t, {home:true, autoIntersect:false});
 const page = f.document.querySelector('#indexPage');
 f.Home.unmount(page.querySelector('#homeTab'));
 f.Home.cache = null; f.Home.hero = null;
 // Stub only independent services/async boundaries; Home.show/render/mount remain production functions.
 f.Prefs.load = async () => {};
 f.PrivateSettings.load = async () => {};
 f.Visibility.settingsKnown = () => true;
 const ready = gate(), firstHero = gate(), heroResult = gate(), calls = [];
 f.Visibility.ready = () => ready.promise;
 f.Data.hero = function(_override, current) {
  calls.push({actor:f.Data.scope(), current});
  firstHero.resolve();
  return heroResult.promise;
 };
 async function start() {
  await f.Home.show(page);
  await within(firstHero.promise, 10000, 'Waiting for firstHero.promise in check_home_startup_overlap.cjs'); // The first real render has entered the hero-loader boundary.
  assert.equal(f.Home.cache, null, 'first render must still be before cache creation');
 }
 async function secondShow() {
  await f.Home.show(page);
  // Drain actual microtasks and jsdom observer delivery, while Visibility.ready is still held.
  await f.flush();
  assert.equal(f.Home.cache, null, 'the controlled visibility barrier must remain pending');
 }
 async function release(items = [f.movies[0]]) { ready.resolve(); heroResult.resolve(items); await f.flush(); }
 return {f, page, ready, calls, start, secondShow, release};
}

// proves: VF-0479
test('overlapping same-scope Home.show shares initial hero work', async t => {
 const x = await fixture(t);
 try {
  await x.start();
  await x.secondShow();
  assert.equal(x.calls.length, 1, 'same actor, page, tab and configuration must start hero loading once');
 } finally { await x.release(); }
});

for (const change of ['actor', 'tab']) {
 // proves: VF-0479
 test('pending initial work is not adopted after '+change+' changes', async t => {
  const x = await fixture(t);
  try {
   await x.start();
   const old = x.calls[0];
   if (change === 'actor') x.f.setUser('other-viewer');
   if (change === 'tab') {
    const oldTab = x.page.querySelector('#homeTab');
    const next = x.f.document.createElement('div'); next.id = 'homeTab';
    oldTab.replaceWith(next);
   }
   await x.secondShow();
   assert.equal(x.calls.length, 2, change+' requires fresh owned hero work');
   if (change === 'actor') assert.notEqual(x.calls[1].actor.uid, old.actor.uid);
  } finally { await x.release(); }
 });
}

for (const change of ['default hidden libraries', 'personal hidden libraries', 'service style', 'administrator hero tag']) {
 // proves: VF-0479
 test('pending initial work is invalidated by '+change, async t => {
  const x = await fixture(t);
  try {
   await x.start();
   if (change === 'default hidden libraries') x.f.PrivateSettings.defaultHidden = ['new-hidden'];
   if (change === 'personal hidden libraries') x.f.Prefs.values.libsHidden = ['new-hidden'];
   if (change === 'service style') x.f.Prefs.values.services = 'tiles';
   if (change === 'administrator hero tag') x.f.CFG.heroTag = 'changed';
   await x.secondShow();
   assert.equal(x.calls.length, 2, change+' must not adopt earlier work');
   assert.equal(x.calls[0].current(), false, 'superseded render may no longer commit');
  } finally { await x.release(); }
 });
}

// proves: VF-0479
test('explicit refresh supersedes pending work and starts a new render', async t => {
 const x = await fixture(t);
 try {
  await x.start();
  x.f.Home.refreshAll();
  await x.f.flush();
  assert.equal(x.calls.length, 2, 'refresh must start new hero work');
  assert.equal(x.calls[0].current(), false, 'refresh must invalidate old hero work');
  assert.equal(x.calls[1].current(), true, 'new work must own the active render');
 } finally { await x.release(); }
});

test('R-7 explicit refresh supersedes an automatic Featured refresh that is waiting', async t => {
 const x = await fixture(t);
 try {
  await x.start();
  x.f.Home.refreshAll('library-change');
  await x.f.flush();
  assert.equal(x.calls.length, 1, 'a library notification must wait for the outgoing read');
  x.f.Home.refreshAll();
  await x.f.flush();
  assert.equal(x.calls.length, 2, 'the manual refresh starts immediately');
  assert.equal(x.calls[0].current(), false, 'the outgoing read must remain retired');
  assert.equal(x.calls[1].current(), true, 'the manual refresh owns the current render');
  await x.release();
  assert.equal(x.calls.length, 2, 'the retired automatic refresh never starts a third read');
 } finally { await x.release(); }
});

for (const change of ['disabled home', 'TV layout']) {
 // proves: VF-0479
 test(change+' cancels pending home ownership', async t => {
  const x = await fixture(t);
  try {
   await x.start();
   if (change === 'disabled home') { x.f.CFG.userHomeOptOut = true; x.f.Prefs.values.home = 'off'; }
   else x.f.document.documentElement.classList.add('layout-tv');
   await x.f.Home.show(x.page);
   assert.equal(x.page.querySelector('.mqh-root'), null);
   assert.equal(x.calls[0].current(), false, 'discarded home cannot commit');
  } finally { await x.release(); }
 });
}

// proves: VF-0479
test('coalesced work completes and subsequent show keeps the loaded hero', async t => {
 const x = await fixture(t);
 try {
  await x.start(); await x.secondShow();
  assert.equal(x.calls.length, 1);
  await x.release();
  const root = x.page.querySelector('.mqh-root'), hero = root && root.querySelector('.mqh-hero');
  assert(hero, 'initial render must finish after visibility is released');
  assert(x.f.Home.cache, 'completed render must initialize the home cache');
  assert.equal(root.querySelector('.mqh-slide.is-active')?.dataset.id, x.f.movies[0].Id, 'the completed hero must display the returned item');
  assert.equal(hero.classList.contains('is-loading'), false, 'the completed hero must leave loading state');
  assert.equal(x.f.Home.cache.hero?.[0]?.Id, x.f.movies[0].Id, 'the completed cache must retain the returned item');
  await x.f.Home.show(x.page); await x.f.flush();
  assert.equal(x.calls.length, 1, 'ordinary loaded show must reuse the current hero');
  assert.equal(root.querySelector('.mqh-hero'), hero, 'ordinary loaded show must preserve the hero node');
 } finally { await x.release(); }
});

// Empty media is a separate legitimate case: Hero.render deliberately removes its node.
// proves: VF-0479
test('empty completed hero is removed while the home cache finishes', async t => {
 const x = await fixture(t);
 try {
  await x.start(); await x.secondShow();
  assert.equal(x.calls.length, 1);
  await x.release([]);
  assert(x.f.Home.cache, 'empty results still complete the cache');
  assert.equal(x.f.Home.cache.hero.length, 0);
  assert.equal(x.page.querySelector('.mqh-hero'), null, 'an empty hero has no visible node');
 } finally { await x.release(); }
});

// Real Visibility.ready and actual hero loader; only the hidden-index HTTP response is gated.
// proves: VF-0479
test('cold hidden-library visibility build coalesces an unchanged show', {timeout:10000}, async t => {
 const held = gate(), entered = gate(), views = {Items:[{Id:'secret',CollectionType:'movies'},{Id:'public',CollectionType:'movies'}]};let armed = false;
 const f = await runtime(t, {home:true, autoIntersect:false, response:(route) => {
  if (route === 'UserViews') { if (!armed) return views; entered.resolve(); return held.promise; }
 }});
 const page = f.document.querySelector('#indexPage');
 f.Home.unmount(page.querySelector('#homeTab')); f.Home.cache = null; f.Home.hero = null;
 f.Prefs.values.libsHidden = ['secret']; f.Visibility.reset(); armed = true;
 const originalHero = f.Data.hero, calls = [], firstHero = gate();
 f.Data.hero = function (override, current) {
  calls.push({actor:f.Data.scope(), current}); firstHero.resolve();
  return originalHero.call(this, override, current);
 };
 try {
  await f.Home.show(page);
  await Promise.all([firstHero.promise, entered.promise]);
  assert(f.Visibility.building, 'actual visibility build must be pending');
  assert(f.Visibility.unknown.has('secret'), 'hidden library must remain fail-closed');
  assert.equal(f.Home.cache, null, 'home must still await visibility');
  await f.Home.show(page); await f.flush();
  assert.equal(calls.length, 1, 'internal visibility-build progress must not start another hero load');
  assert.equal(calls[0].current(), true, 'original owned render must stay current');
 } finally { held.resolve(views); await f.flush(); }
 assert(f.Home.cache, 'home render must complete after the library list resolves');
 assert.equal(f.Visibility.unknown.size, 0, 'visibility must finish without unknown libraries');
 const root=page.querySelector('.mqh-root');
 assert(root && root.querySelector('.mqh-slide.is-active'), 'visible hero must complete');
 assert.notEqual(root.querySelector('.mqh-slide.is-active').dataset.id, 'hidden-item');
});

// This exercises the real render's async settings boundary and the public promise
// returned by the new owner; the rejection is observed before it is delivered.
// proves: VF-0479
test('unexpected render rejection remains observable and cannot clear a replacement', async t => {
 const x = await fixture(t);
 try {
  await x.start();
  const root = x.page.querySelector('.mqh-root');
  let rejectSettings;
  const settingsFailure = new Promise((resolve, reject) => { rejectSettings = reject; });
  x.f.Prefs.values.hero = 'latest';
  x.f.PrivateSettings.load = () => settingsFailure;
  const failed = x.f.Home.startRender(root);
  const failureObserved = assert.rejects(failed, /controlled settings failure/);
  const rejectedOwner = x.f.Home.pendingRender;
  assert.equal(rejectedOwner.promise, failed);

  x.f.Prefs.values.hero = 'random';
  x.f.PrivateSettings.load = async () => {};
  const replacement = x.f.Home.startRender(root);
  const replacementOwner = x.f.Home.pendingRender;
  assert.notEqual(replacementOwner, rejectedOwner, 'changed settings require a replacement owner');
  assert.equal(replacementOwner.promise, replacement);
  rejectSettings(new Error('controlled settings failure'));
  await failureObserved;
  assert.equal(x.f.Home.pendingRender, replacementOwner, 'older cleanup cannot clear the current owner');
  await x.release();
  await replacement;
  assert.equal(x.f.Home.pendingRender, null, 'current owner clears after completion');
  assert(root.querySelector('.mqh-slide.is-active'), 'subsequent render recovers normally');
 } finally { await x.release(); }
});

// Two real service reads settle in sequence, then the real hidden index is held.
// No Prefs.load, PrivateSettings.load, Visibility.ready, Home.render, or Data.hero stub.
// proves: VF-0479
test('real preferences and private settings settle before the cold hidden index without duplicate hero work', {timeout:10000}, async t => {
 const prefsResponse=gate(), prefsEntered=gate(), settingsResponse=gate(), settingsEntered=gate(), indexResponse=gate(), indexEntered=gate();
 let armed=false;
 const prefs={CustomPrefs:{home:'on',libsCustom:'1',libsHidden:'secret',hero:'latest'}};
 const settings={defaultHidden:['secret'],textTitles:[],heroCollection:'',heroTag:''};
 const list={Items:[{Id:'secret',CollectionType:'movies'},{Id:'public',CollectionType:'movies'}]};
 const f=await runtime(t,{home:true,autoIntersect:false,response:(route)=>{
  if(route==='UserViews'){if(!armed)return list;indexEntered.resolve();return indexResponse.promise;}
  if(armed && route==='DisplayPreferences/velvetfin'){prefsEntered.resolve();return prefsResponse.promise;}
  if(armed && route==='Velvetfin/Settings'){settingsEntered.resolve();return settingsResponse.promise;}
 }});
 const page=f.document.querySelector('#indexPage');
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Home.hero=null;
 f.Prefs.loadedFor=null;f.Prefs.loadedScope=null;f.Prefs.loading=null;
 f.PrivateSettings.loadedFor=null;f.PrivateSettings.loadedScope=null;f.PrivateSettings.defaultHidden=null;f.PrivateSettings.loading=null;
 f.Visibility.reset();armed=true;
 const original=f.Data.hero,calls=[],heroEntered=gate();
 f.Data.hero=function(override,current){calls.push({scope:f.Data.scope(),current});heroEntered.resolve();return original.call(this,override,current);};
 try {
  const firstShow=f.Home.show(page);
  await Promise.all([prefsEntered.promise,settingsEntered.promise]);
  assert.equal(page.querySelector('.mqh-root'),null,'show must await real preferences');
  prefsResponse.resolve(prefs);
  await firstShow;
  assert(page.querySelector('.mqh-root'),'preferences permit the real Home mount');
  assert(f.PrivateSettings.loading,'private settings remain pending after mount');
  assert.equal(calls.length,0,'hero cannot start before private settings settle');
  settingsResponse.resolve(settings);
  await Promise.all([heroEntered.promise,indexEntered.promise]);
  assert(f.Visibility.building && f.Visibility.unknown.has('secret'),'the library list is pending and fail-closed');
  assert.equal(f.Home.cache,null,'home cache must await the library list');
  await f.Home.show(page);await f.flush();
  assert.equal(calls.length,1,'settled settings must update the owner without starting another hero load');
  assert.equal(calls[0].current(),true,'the original owned render stays current');
 } finally {
  prefsResponse.resolve(prefs);settingsResponse.resolve(settings);indexResponse.resolve(list);await f.flush();
 }
 assert(f.Home.cache,'current render completes once the library list arrives');
 assert(page.querySelector('.mqh-slide.is-active'),'visible hero completes after the index');
});

// A stale cache still has an on-screen hero while a normal show rebuilds it.
// proves: VF-0479
for (const [name, age, nativeTab] of [
 ['expired-cache ordinary shows share one pending refresh and retain the loaded hero', 5 * 60000 + 1, false],
 ['future-dated cache ordinary shows share one pending refresh and retain the loaded hero', -60000, false],
 ['returning from native Favorites refreshes a future-dated Home cache once', -60000, true],
]) {
 test(name, async t => {
  const x=await fixture(t), nextReady=gate();
  try {
   await x.start(); await x.release();
   const root=x.page.querySelector('.mqh-root'), oldHero=root?.querySelector('.mqh-hero'), oldCache=x.f.Home.cache;
   assert(oldHero && oldCache, 'fixture must begin with a completed loaded home');
   assert.equal(x.calls.length,1);
   oldCache.at=x.f.w.Date.now()-age;
   x.f.Visibility.ready=()=>nextReady.promise;
   const nativeTabs=x.f.el('div',{is:'emby-tabs'});
   x.f.document.body.append(x.f.el('div',{class:'headerTabs'},nativeTabs));
   const show=async()=>{
    if(nativeTab) nativeTabs.dispatchEvent(new x.f.w.CustomEvent('tabchange',{detail:{selectedTabIndex:0}}));
    else await x.f.Home.show(x.page);
    await x.f.flush();
   };
   await show();
   assert.equal(x.calls.length,2,'stale cache starts one fresh hero load');
   assert.equal(root.querySelector('.mqh-hero'),oldHero,'loaded hero remains while refresh is pending');
   await show();
   assert.equal(x.calls.length,2,'overlapping ordinary show must share the stale-cache refresh');
   assert.equal(x.calls[1].current(),true,'the first refresh must retain ownership');
   assert.equal(root.querySelector('.mqh-hero'),oldHero,'refresh must not replace the loaded hero before visibility');
   nextReady.resolve(); await x.f.flush();
   const newHero=root.querySelector('.mqh-hero');
   assert(newHero && newHero!==oldHero,'completed refresh replaces the stale hero');
   assert.equal(newHero.querySelector('.mqh-slide.is-active')?.dataset.id,x.f.movies[0].Id,'refreshed hero displays its item');
   assert.notEqual(x.f.Home.cache,oldCache,'completed refresh replaces the old row and Featured cache');
   assert(x.f.Home.cache.at>x.f.w.Date.now()-5*60000,'completed refresh renews the cache');
   await show();
   assert.equal(x.calls.length,2,'ordinary show reuses the refreshed cache');
   assert.equal(root.querySelector('.mqh-hero'),newHero,'ordinary show preserves the refreshed hero');
  } finally {nextReady.resolve();await x.release();}
 });
}
