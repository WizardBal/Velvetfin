const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});return {promise,resolve,reject};};
function change(f,kind){if(kind==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'replacement-server';}
for(const kind of ['client','server']){
 test('VF-0024 home monitor replaces same-UID content after '+kind+' changes',async t=>{
  const f=await runtime(t,{home:true}),oldRoot=f.Home.root,oldCache=f.Home.cache;
  change(f,kind);for(const tick of f.intervals)tick();
  assert(!oldRoot.isConnected,'Previous actor home must be removed on the account-monitor tick');await f.flush();
  assert(f.Home.root?.isConnected);assert.notEqual(f.Home.cache,oldCache);assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
 });
}
for(const kind of ['client']){
 test('VF-0024 home cache does not reuse same-UID data after '+kind+' changes before monitor tick',async t=>{
  const f=await runtime(t,{home:true}),oldCache=f.Home.cache;
  change(f,kind);await f.Home.show(f.document.getElementById('indexPage'));await f.flush();
  assert.notEqual(f.Home.cache,oldCache,'A new actor must refetch rather than reuse old cached hero or rows');
 });
 test('VF-0024 pending cached row cannot publish after '+kind+' changes',async t=>{
  const f=await runtime(t,{home:true}),pending=gate(),cache=f.Home.cache;
  const promise=f.Home.cached(cache,'new-private-row',()=>pending.promise);
  change(f,kind);pending.resolve([{Id:'old-private-title'}]);await promise;
  assert.equal(cache.rows['new-private-row'],undefined);
 });
 test('VF-0024 delayed favorite and watched saves cannot create new actor overlays after '+kind+' changes',async t=>{
  const f=await runtime(t),fav=gate(),watched=gate(),favorite={...f.movies[0],UserData:{IsFavorite:false}},played={...f.movies[1],UserData:{Played:false}};
  f.client.ajax=()=>fav.promise;f.client.markPlayed=()=>watched.promise;
  const a=f.favButton(favorite,'test-fav'),b=f.watchedButton(played);f.document.body.append(a,b);a.click();b.click();
  change(f,kind);fav.resolve();watched.resolve({UnplayedItemCount:3});await f.flush();
  assert.equal(f.UserState.values.size,0,'The old actor response must not enter the new actor overlay');assert.equal(f.Home.dirty.size,0);
 });
 test('VF-0024 stale actor buttons cannot dispatch writes after '+kind+' changes',async t=>{
  const f=await runtime(t);let writes=0;f.client.ajax=async()=>{writes++;};f.client.markPlayed=async()=>{writes++;};
  const favorite={...f.movies[0],UserData:{IsFavorite:false}},played={...f.movies[1],UserData:{Played:false}};
  const a=f.favButton(favorite,'test-fav'),b=f.watchedButton(played);f.document.body.append(a,b);
  change(f,kind);
  f.UserState.set(favorite,{IsFavorite:false});f.UserState.set(played,{Played:false});
  a.click();b.click();await f.flush();assert.equal(writes,0);
  const currentFavorite=f.favButton(favorite,'test-fav'),currentWatched=f.watchedButton(played);
  f.document.body.append(currentFavorite,currentWatched);
  currentFavorite.click();currentWatched.click();await f.flush();assert.equal(writes,2);
 });
 test('VF-0024 service feed cannot reuse an old home cache after '+kind+' changes',async t=>{
  const f=await runtime(t,{home:true});f.Home.cache.rows.services=[{key:'netflix',shows:[{Id:'old-private-show'}]}];
  f.Services.groups=async()=>[{key:'netflix',shows:[{Id:'new-current-show'}]}];change(f,kind);
  const items=await f.BROWSE.resolve('service:netflix').source.window();assert.deepEqual(Array.from(items,item=>item.Id),['new-current-show']);
 });
 test('VF-0024 service feed initializes replacement '+kind+' hidden-library preferences before loading',async t=>{
  const f=await runtime(t,{home:true});f.Home.cache.rows.services=[{key:'netflix',shows:[{Id:'old-private-show'}]}];change(f,kind);
  const client=f.w.ApiClient,original=client.getJSON;client.getJSON=async url=>new URL(url).pathname==='/DisplayPreferences/velvetfin'?{CustomPrefs:{libsCustom:'1',libsHidden:'movies'}}:original(url);
  f.Services.groups=async()=>[{key:'netflix',shows:[{Id:'new-current-show'}]}];
  const items=await f.BROWSE.resolve('service:netflix').source.window();assert.deepEqual(Array.from(items,item=>item.Id),['new-current-show']);
  assert.deepEqual(Array.from(f.Visibility.hidden()),['movies']);assert(f.Prefs.hasCurrentValues());
 });
}
test('VF-0024 service feed cannot reuse an old home cache after the user changes',async t=>{
 const f=await runtime(t,{home:true});f.Home.cache.rows.services=[{key:'netflix',shows:[{Id:'old-private-show'}]}];f.Services.groups=async()=>[{key:'netflix',shows:[{Id:'new-current-show'}]}];
 const source=()=>f.BROWSE.resolve('service:netflix').source.window(),ids=items=>Array.from(items,item=>item.Id);assert.deepEqual(ids(await source()),['old-private-show'],'the same user reuses the cached row');
 f.setUser('other');assert.deepEqual(ids(await source()),['new-current-show'],'a new user gets its own titles');
});
test('VF-0024 UserState overlay belongs to the concrete API client as well as user/server IDs',async t=>{
 const f=await runtime(t),item={...f.movies[0],UserData:{IsFavorite:false}};f.UserState.set(item,{IsFavorite:true});
 f.w.ApiClient={...f.client};assert(f.UserState.read({...item,UserData:{IsFavorite:false}}).__mqUnknown.includes('IsFavorite')); 
});
test('VF-0024 already-stale or unowned row cache never dispatches a loader',async t=>{
 const f=await runtime(t,{home:true}),cache=f.Home.cache;change(f,'client');let calls=0;
 for(const candidate of [cache,{rows:{}}])assert.equal((await f.Home.cached(candidate,'private',async()=>{calls++;return f.movies;})).length,0);
 assert.equal(calls,0);
});
test('VF-0024 an obsolete home render stops after its pending preferences complete',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();let visibilityCalls=0;f.Prefs.load=()=>pending.promise;f.Visibility.ready=async()=>{visibilityCalls++;};
 const old=f.Home.render(f.Home.root);change(f,'client');pending.resolve();await old;
 assert.equal(visibilityCalls,0,'The old render must not begin a new actor library query');
});
test('VF-0024 supported actor cache can resolve an absent service without substituting another group',async t=>{
 const f=await runtime(t);f.Home.cache={actor:f.Data.scope(),serviceFingerprint:f.Services.fingerprint(),rows:{}};f.Services.groups=async()=>[{key:'other',shows:f.series}];
 assert.equal((await f.BROWSE.resolve('service:netflix').source.window()).length,0);assert.equal(f.Home.cache.rows.services.length,1);
});
for(const kind of ['client'])test('VF-0024 rejected old favorite/watched requests do not repaint a replacement '+kind,async t=>{
 const f=await runtime(t),fav=gate(),played=gate(),a={...f.movies[0],UserData:{IsFavorite:false}},b={...f.movies[1],UserData:{Played:false}};let warnings=0;f.w.console.warn=()=>{warnings++;};
 f.client.ajax=()=>fav.promise;f.client.markPlayed=()=>played.promise;
 const favorite=f.favButton(a,'test-favorite'),watched=f.watchedButton(b);f.document.body.append(favorite,watched);favorite.click();watched.click();
 const favoriteMarkup=favorite.outerHTML,watchedMarkup=watched.outerHTML;change(f,kind);fav.reject(Error('obsolete request failed'));played.reject(Error('obsolete request failed'));await f.flush();
 assert.equal(a.UserData.IsFavorite,true);assert.equal(b.UserData.Played,true);assert.equal(f.UserState.values.size,0);assert.equal(warnings,0);
 assert.equal(favorite.outerHTML.replace(' disabled=""',''),favoriteMarkup.replace(' disabled=""',''));assert.equal(watched.outerHTML.replace(' disabled=""',''),watchedMarkup.replace(' disabled=""',''));
});
for(const [kind,success] of [['hero',false],['genre-list',false],['genre',true],['genre',false],['decade',false],['services',true],['services',false],['mylist',false]])test('VF-0024 late '+kind+' '+(success?'success':'failure')+' cannot alter a replacement actor home',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();f.Home.cache=null;f.Data.hero=async()=>[];
 f.Prefs.rowsOn=()=>[kind.startsWith('genre')?'genres':kind==='decade'?'decades':kind==='hero'?'mylist':kind];
 if(kind==='hero')f.Data.hero=()=>pending.promise;
 else if(kind==='genre-list')f.Data.genreList=()=>pending.promise;
 else if(kind==='genre'){f.Data.genreList=async()=>['Private Genre'];f.Data.genre=()=>pending.promise;}
 else if(kind==='decade')f.Data.decade=()=>pending.promise;
 else if(kind==='services')f.Services.groups=()=>pending.promise;
 else f.Data.myList=()=>pending.promise;
 await f.Home.render(f.Home.root);await f.flush();const root=f.Home.root,cache=f.Home.cache,markup=root.innerHTML;
 change(f,'client');if(success)pending.resolve(kind==='services'?[{key:'netflix',name:'Private service',shows:f.series}]:f.movies);else pending.reject(Error('old actor request failed'));
 await f.flush();assert.equal(root.innerHTML,markup);assert(!root.querySelector('.mqh-load-error'));assert(!cache.rows[kind]);
});
test('VF-0024 a removed hero is not rendered by an otherwise current late response',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();f.Home.cache=null;f.Data.hero=()=>pending.promise;f.Prefs.rowsOn=()=>[];
 await f.Home.render(f.Home.root);const hero=f.Home.hero;hero.node.remove();pending.resolve(f.movies);await f.flush();assert.equal(hero.items.length,0);
});
test('home live refresh tolerates a restored row without track metadata and hides an empty result',async t=>{
 const f=await runtime(t,{home:true}),row=f.Home.root.querySelector('[data-row="mylist"]'),restored=row.cloneNode(true);
 row.replaceWith(restored);f.Prefs.rowsOn=()=>['mylist'];f.Data.myList=async()=>[];f.Home.refreshLive();await f.flush();
 assert(f.Home.root.querySelector('[data-row="mylist"].mqh-row--empty[hidden]'));assert.equal(f.Home.cache.rows.mylist.length,0);
});
test('a current cached home remains usable when optional hero metadata was cleared',async t=>{
 const f=await runtime(t,{home:true}),root=f.Home.root;delete root._mqhHero;
 await f.Home.show(f.document.getElementById('indexPage'));await f.flush();
 assert.equal(f.Home.root,root);assert.equal(root.querySelectorAll('.mqh-hero').length,1);assert(f.Home.hero);
});

for(const [scenario,label] of [
 ['first-read','keeps Home absent while the first native preference read is pending'],
 ['on','late native Home mounts a private shell during the first preference retry'],
 ['off','an authoritative Home opt-out removes the provisional shell'],
 ['cached-on','does not use cached Home preference to read media through provisional Browse'],
 ['replaced-tab','does not mount into the replaced native tab when the retry settles']
])test('VF-0428 '+label,async t=>{
 const held=gate();let attempts=0;
 const retry=scenario!=='first-read',pendingAttempt=retry?2:1,cachedOn=scenario==='cached-on';
 const f=await runtime(t,{home:true,config:{rows:['continue','latestMovies']},beforeRun:w=>{
  w.document.getElementById('indexPage').classList.add('hide');
  if(cachedOn)w.localStorage.setItem('velvetfin:prefs:server:server:viewer',JSON.stringify({version:1,serverId:'server',userId:'viewer',values:{home:'on',libsHidden:[]}}));
 },
  response:route=>{
   if(route==='Velvetfin/Settings'&&scenario==='off')return {defaultHidden:['shows']};
   if(route!=='DisplayPreferences/velvetfin')return;
   attempts++;
   if(retry&&attempts===1)throw Error('HTTP 503');
   if(attempts===pendingAttempt)return held.promise;
   throw Error('unexpected duplicate preference read');
  }});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 const itemReads=()=>f.requests.filter(({route})=>['Items','Genres','UserItems/Resume','Shows/NextUp'].includes(route));
 const viewReads=()=>f.requests.filter(({route})=>route==='UserViews');
 assert.equal(attempts,1);
 assert.equal(f.Prefs.unconfirmed,true);assert.equal(f.Visibility.settingsKnown(),cachedOn);assert.equal(f.Home.root,null);
 if(cachedOn){assert.equal(f.Prefs.cachedFor,'viewer');assert.deepEqual(Array.from(f.Prefs.values.libsHidden),[]);}
 if(retry)assert.equal(f.Prefs.loading,null,'the 503 has already settled');
 const pending=retry?f.Prefs.load(true):f.Prefs.loading?.promise;
 assert(pending,'the fixture must hold a real preference request');
 const browseSelector='.mqh-browse[data-browse="latestMovies"]';
 let shell,heldViews,replacement,retiredMounts=0,retryButton;
 let refreshes=0;
 try{
  await f.flush();
  assert.equal(attempts,pendingAttempt);assert.equal(f.Prefs.loading?.promise,pending,'the actual request is in flight before native viewshow');
  page.classList.remove('hide');
  page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
  await f.flush();
  shell=tab.querySelector(':scope > .mqh-root');
  if(retry&&!cachedOn){
   assert(shell?.isConnected,'native Home must mount its fail-closed shell while preference retry is held');
   assert.equal(shell.querySelectorAll('[data-id]').length,0);
  }else if(!retry)assert.equal(shell,null,'an unresolved first read does not authorize a provisional shell');
  if(scenario==='on'||scenario==='off'||cachedOn){
   f.w.location.hash='#/home?mq=latestMovies';await f.flush();
   const browse=shell?.querySelector(browseSelector);
   if(!cachedOn)assert(browse?.isConnected,'the public Browse hash opens the empty feed during the retry');
   assert(!browse?.querySelector('[data-id]'),'a provisional feed does not publish any media');
  }
  if(scenario==='replaced-tab'){
   const retired=shell;replacement=tab.cloneNode(false);tab.replaceWith(replacement);
   page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));await f.flush();
   assert.equal(tab.querySelector('.mqh-root'),null,'the replacement viewshow retires the old shell');
   const prepend=tab.prepend;
   tab.prepend=function(...nodes){retiredMounts+=nodes.filter(node=>node.matches?.('.mqh-root')).length;return prepend.apply(this,nodes);};
   shell=replacement.querySelector(':scope > .mqh-root');
   assert(shell?.isConnected&&shell!==retired,'the current native tab gets its own provisional shell');
  }
  assert.equal(attempts,pendingAttempt);assert.equal(f.Prefs.loading?.promise,pending);assert.equal(f.Visibility.settingsKnown(),cachedOn);
  if(scenario==='on'){
   assert.equal(shell._mqHome.lifetime,undefined,'the provisional shell has no rendered Home lifetime');
   const refreshAll=f.Home.refreshAll;
   f.Home.refreshAll=function(){refreshes++;return refreshAll.call(this);};
   f.Home.invalidateVisibility();
   retryButton=Array.from(shell.querySelectorAll('.mqh-refresh-action')).find(button=>button.textContent==='Retry now');
   assert(retryButton,'the waiting Home offers an immediate retry');
   retryButton.click();
   await f.flush();
   assert.equal(refreshes,1);assert.equal(attempts,pendingAttempt,'Retry shares the preferences already in flight');
  }
  assert.deepEqual(itemReads(),[],'unconfirmed visibility cannot dispatch media or genre reads');
  assert(!f.requests.some(request=>request.route==='save'),'unconfirmed preferences cannot be written');
  heldViews=viewReads();
 }finally{
  held.resolve({CustomPrefs:scenario==='off'?{home:'off',libsCustom:'0'}:{home:'on',libsCustom:'1',libsHidden:'shows'}});
  await pending;await f.flush();
 }
 assert.equal(f.Prefs.unconfirmed,false);assert.equal(f.Visibility.settingsKnown(),true);
 if(retryButton){
  assert.equal(retryButton.isConnected,false,'the confirmed Home replaces the refresh banner');
  retryButton.click();
  assert.equal(refreshes,1,'the retired provisional Retry cannot refresh the confirmed Home');
 }
 if(scenario==='off'){
  assert(!shell.isConnected&&f.Home.root===null,'the saved Home opt-out removes the provisional shell');
  assert(!f.document.documentElement.classList.contains('mqh-home'));
  assert.deepEqual(viewReads(),heldViews,'closing the provisional Browse on opt-out must not start a native UserViews read');
  assert.deepEqual(itemReads(),[],'Home opt-out does not dispatch media or genre reads');
 }else{
  if(scenario==='replaced-tab'){
   assert.equal(retiredMounts,0,'the original continuation cannot attach even a temporary shell to the replaced tab');
   assert.equal(tab.querySelector('.mqh-root'),null,'the retired preference continuation cannot remount into a replaced native tab');
   assert.equal(f.Home.root,shell);assert.equal(shell.parentElement,replacement);
  }
  if(scenario==='on'||cachedOn){
   if(scenario==='on')assert.equal(f.Home.root,shell,'the recovered Home retains its original shell');
   assert(f.Home.root.querySelector(browseSelector+' .mqh-card[data-id]'),'recovery populates real Browse cards');
   f.w.location.hash='#/home';await f.flush();
  }
  assert(f.Home.root?.querySelector('.mqh-card[data-id]'),'confirmed Home populates real media cards');
  assert(itemReads().some(request=>request.route==='Items'&&request.query.userId==='viewer'),'confirmed Home reads media for its current actor');
 }
 assert(!f.requests.some(request=>request.route==='save'),'preference recovery must not modify saved choices');
});

for(const field of ['catalogCache','catalogPending'])for(const ownerKind of ['current','previous'])test('first sign-in '+(ownerKind==='current'?'retains current':'rejects previous')+' actor service '+field,async t=>{
 const reads=[gate(),gate()];let index=0;
 const f=await runtime(t,{home:true,initialUser:null,config:{rows:[]},autoIntersect:false,response:route=>route==='DisplayPreferences/velvetfin'?reads[Math.min(index++,1)].promise:undefined});
 f.setUser('previous');const previous=f.Data.scope();f.setUser('viewer');const current=f.Data.scope();
 const retained={scope:ownerKind==='current'?current:previous,key:'fixture',promise:Promise.resolve([]),titles:[],lifetime:new f.w.AbortController()};f.Services[field]=retained;
 const initial=f.Prefs.load();await f.flush();assert.equal(f.Home.root,null);
 for(const tick of f.intervals)tick();await f.flush();
 const observed=f.Prefs.loading?.promise,gets=f.requests.filter(request=>request.route==='DisplayPreferences/velvetfin').length;
 if(ownerKind==='current'){
  assert.equal(observed,initial,'current catalog ownership keeps the pending preference read');
  assert.equal(gets,1);assert.equal(f.Services[field],retained);
 }else{
  assert.notEqual(observed,initial,'a stale catalog forces a new actor preference read');
  assert.equal(gets,2);assert.equal(f.Services[field],null,'stale catalog state is cleared');
 }
 if(field==='catalogPending')assert.equal(retained.lifetime.signal.aborted,ownerKind==='previous');
 reads[0].resolve({CustomPrefs:{home:'on',libsCustom:'1',libsHidden:''}});reads[1].resolve({CustomPrefs:{home:'on',libsCustom:'1',libsHidden:''}});
 await Promise.allSettled([initial,observed].filter(Boolean));await f.flush();
 assert.equal(f.Prefs.loadedFor,'viewer');assert(f.Prefs.sessionLifetime.isActive(f.Prefs.loadedScope));
});
