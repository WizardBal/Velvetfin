const { within } = require('../../tools/test_support.cjs');
'use strict';
// Production entrypoint contracts. Geometry and trusted input belong to the
// browser companion; this retained DOM does not execute Jellyfin's React router.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {runtime}=require('../../tools/dom_runtime.cjs'),assets=require('../../tools/test_assets.cjs');
const bootPath=assets.assetPath('boot.js',__filename),boot=fs.readFileSync(bootPath,'utf8');
function runBoot(w){w.eval(require('../../tools/instrument.cjs').instrument(boot,bootPath));require('../../tools/instrument.cjs').collect(w);}
assert.notEqual(assets.subject().kind,'legacy-test-override','F14 requires canonical Assets');
// Every address has the look, the addresses stock answers with its dead-link page included.
const allowed=['#/search','#/search?query=Star%20Wars','#/SEARCH?query=a%26b','#/search?','#/searching','#/search/','#/search/results','#/search.extra','#/search;details','#/search#details'];
allowed.push('#/metadata?id=fixture','#/METADATAEDITOR?id=fixture','#/video');
function signal(f,node,name){node.dispatchEvent(new f.w.Event(name,{bubbles:true}));}
function route(f,hash){f.w.location.hash=hash;f.w.dispatchEvent(new f.w.Event('hashchange'));}
async function search(t,entry,{response}={}){
 let first;
 const f=await runtime(t,{home:false,response,beforeRun(w){
  w.location.hash='#/search?query=fixture';
  w.document.body.innerHTML='<header class="skinHeader"><button class="headerUserButton">User</button></header><main id="searchPage" class="page libraryPage mainAnimatedPage"><input id="searchTextInput"><div class="searchSuggestionsList"><a href="#/details?id=movie0">Movie</a></div><div class="searchResults itemsContainer"></div></main>';
  if(entry==='boot-first'){runBoot(w);first=w.__velvetfinThemeGate;}
 }});
 const page=f.document.getElementById('searchPage'),link=f.document.getElementById('velvetfin-theme');
 signal(f,page,'viewbeforeshow');signal(f,page,'viewshow');await f.flush();
 assert.equal(link.disabled,false,'Search route and both lifecycle signals allow the selected theme');
 const gate=f.w.__velvetfinThemeGate;
 if(first)assert.equal(gate,first,'runtime adopts the boot singleton');
 runBoot(f.w);assert.equal(f.w.__velvetfinThemeGate,gate,'late/repeated boot adopts runtime singleton');
 return {...f,page,link,gate};
}
for(const entry of ['runtime-only','boot-first']){
 test('F14 '+entry+' exact Search route, lifecycle and native ownership',async t=>{
  const f=await search(t,entry),input=f.page.querySelector('input'),link=f.page.querySelector('a');
  for(const hash of allowed){route(f,hash);for(const name of ['viewbeforeshow','viewshow']){signal(f,f.page,name);assert.equal(f.link.disabled,false,hash+' '+name);}}
  route(f,'#/search?query=return');signal(f,f.page,'viewshow');assert.equal(f.link.disabled,false);
  assert.equal(f.LibraryHover.eligible(f.page,true),false,'Search never owns LibraryHover');
  f.LibraryHover.prepare(f.page);assert(!f.page.classList.contains('mqh-library-page'));assert(!f.page._mqCardArtwork);
  assert.equal(f.page.querySelector('input'),input);assert.equal(f.page.querySelector('a'),link);assert.equal(link.getAttribute('tabindex'),null,'production does not install pilot link tabindex observer');
  const other=f.document.createElement('main');other.id='videoOsdPage';other.className='page mainAnimatedPage libraryPage';f.document.body.append(other);
  for(const name of ['viewbeforeshow','viewshow']){signal(f,other,name);f.Prefs.apply();assert.equal(f.link.disabled,false,'the native player follows the enabled look');signal(f,f.page,name);assert.equal(f.link.disabled,false);}
 });
}
for(const entry of ['boot-first']){
 test('F14 '+entry+' opt-out survives lifecycle and native metadata/player ownership',async t=>{
  const f=await search(t,entry);assert.equal(await f.Prefs.save({theme:'off'}),true);await f.flush();
  for(const name of ['viewbeforeshow','viewshow']){signal(f,f.page,name);f.gate.sync();assert.equal(f.link.disabled,true);}
  assert.equal(await f.Prefs.save({theme:'on'}),true);await f.flush();assert.equal(f.link.disabled,false);
  const wrapper=f.document.createElement('div');wrapper.className='dialogContainer';wrapper.innerHTML='<div class="dialog"><form class="editItemMetadataForm editMetadataForm"><input></form></div>';f.document.body.append(wrapper);await f.flush();assert.equal(f.link.disabled,false);
  signal(f,f.page,'viewshow');f.Prefs.apply();assert.equal(f.link.disabled,false,'Search and metadata retain the look');wrapper.remove();await f.flush();assert.equal(f.link.disabled,false);
  const holder=f.document.createElement('section'),video=f.document.createElement('video');holder.className='videoPlayerContainer';holder.append(video);f.document.body.append(holder);video.dispatchEvent(new f.w.Event('loadstart'));assert.equal(f.link.disabled,false);
  video.dispatchEvent(new f.w.Event('pause'));signal(f,f.page,'viewshow');f.Prefs.apply();assert.equal(f.link.disabled,false,'paused native player keeps the look');holder.remove();await f.flush();assert.equal(f.link.disabled,false);
 });
 for(const change of ['user','client','server'])test('F14 '+entry+' retired '+change+' preference cannot own Search',async t=>{
  let releaseA,releaseB,enterA,enterB,holdA=false,replaced=false;
  const pendingA=new Promise(resolve=>releaseA=resolve),pendingB=new Promise(resolve=>releaseB=resolve),readingA=new Promise(resolve=>enterA=resolve),readingB=new Promise(resolve=>enterB=resolve);
  const f=await search(t,entry,{response:route=>{
   if(route!=='DisplayPreferences/velvetfin')return undefined;
   if(replaced){enterB();return pendingB;}
   if(holdA){enterA();return pendingA;}
   return {CustomPrefs:{theme:'on'}};
  }});
  const prefs=f.w.Velvetfin.prefs;holdA=true;const old=prefs.load(true);await within(readingA, 10000, 'Waiting for readingA in check_f14_search_gate.cjs');
  replaced=true;
  if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'replacement-server';
  const client=f.w.ApiClient,nextKey='velvetfin:prefs:server:'+encodeURIComponent(client.serverId())+':'+encodeURIComponent(client.getCurrentUserId());
  // A replacement client can legitimately reuse this durable server/person
  // cache. Remove that real storage entry so this scenario requires B's own
  // authenticated transport read, rather than manufacturing preference state.
  f.w.localStorage.removeItem(nextKey);
  f.w.dispatchEvent(new f.w.Event('popstate'));assert.equal(f.link.disabled,true,'observed replacement retires A before B is confirmed');
  const current=prefs.load(true);await within(readingB, 10000, 'Waiting for readingB in check_f14_search_gate.cjs');assert.equal(f.link.disabled,true,'replacement without a cache remains unauthorized while its real read is pending');
  releaseB({CustomPrefs:{theme:'on',motion:'off'}});await current;await f.flush();
  assert.equal(prefs.values.theme,'on');assert.equal(prefs.values.motion,'off');assert.equal(f.link.disabled,false,'B is authorized only after its own current preference read');
  const confirmedB=prefs.values,cachedB=f.w.localStorage.getItem(nextKey);assert(cachedB,'confirmed B preference is cached through the production writer');
  releaseA({CustomPrefs:{theme:'off',motion:'on'}});await old;await f.flush();
  for(const name of ['viewbeforeshow','viewshow'])signal(f,f.page,name);
  assert.equal(prefs.values,confirmedB,'late A response cannot replace the confirmed B record');assert.equal(prefs.values.theme,'on');assert.equal(prefs.values.motion,'off');
  assert.equal(f.w.localStorage.getItem(nextKey),cachedB,'late A response cannot overwrite B cache');assert.equal(f.link.disabled,false,'retired actor opt-out cannot suppress the confirmed new actor');
 });
}
// The admin pages have the whole sheet, and html.mq-admin and dashboard.css come from the route alone.
const dashboardSurfaces=[{hash:'#/dashboard',id:'dashboardPage'},{hash:'#/dashboard/settings',id:'dashboardGeneralPage'}];
for (const [surface,entry] of [[dashboardSurfaces[0],'runtime-only'],[dashboardSurfaces[0],'boot-first'],[dashboardSurfaces[1],'boot-first']]) test('F14 '+surface.id+' '+entry+' shares actor ownership and follows the route', async t => {
 let bootGate;
 const f=await runtime(t,{home:false,beforeRun(w){
  w.location.hash=surface.hash;
  w.document.body.innerHTML='<main id="'+surface.id+'" class="page type-interior"><button id="native-action">Refresh</button></main>';
  const link=w.document.createElement('link');link.id='velvetfin-dashboard';link.rel='stylesheet';link.href='dashboard.css';link.disabled=true;w.document.head.append(link);
  if(entry==='boot-first'){runBoot(w);bootGate=w.__velvetfinThemeGate;}
 }});
 const page=f.document.getElementById(surface.id),link=f.document.getElementById('velvetfin-dashboard'),theme=f.document.getElementById('velvetfin-theme'),gate=f.w.__velvetfinThemeGate;
 if(bootGate)assert.equal(gate,bootGate,'runtime adopts the instrumented boot gate');
 const nativeAction=page.firstElementChild;
 function check(on,message){assert.equal(link.disabled,!on,message);assert.equal(f.document.documentElement.classList.contains('mq-admin'),on,message);}
 function sheets(on,message){check(on,message);assert.equal(theme.disabled,!on,message);}
 sheets(true,'current actor read authorizes the admin route before lifecycle');
 signal(f,page,'viewshow');sheets(true,'authorized current actor has the sheet and the restrained rules');
 for(const hash of [surface.hash+'?tab=activity',surface.hash.toUpperCase()+'?','#/dashboard/','#/dashboard/users','#/dashboard/settings/','#/dashboard/settingsExtra']){route(f,hash);signal(f,page,'viewshow');sheets(true,hash);}
 for(const hash of ['#/dashboarding','#/dashboard#other']){route(f,hash);signal(f,page,'viewshow');check(false,hash);assert.equal(theme.disabled,false,'a dead link keeps the look');}
 for(const hash of ['#/metadataeditor','#/video']){route(f,hash);signal(f,page,'viewshow');check(hash!=='#/video',hash);assert.equal(theme.disabled,false,hash);}
 route(f,surface.hash);signal(f,page,'viewshow');sheets(true,'dashboard return');
 assert.equal(await f.Prefs.save({theme:'off'}),true);await f.flush();signal(f,page,'viewshow');sheets(false,'opt-out persists across dashboard lifecycle');
 assert.equal(await f.Prefs.save({theme:'on'}),true);await f.flush();sheets(true,'opt-in reconciles on same native dashboard');
 const wrapper=f.document.createElement('div');wrapper.className='dialogContainer';wrapper.innerHTML='<div class="dialog"><form class="editItemMetadataForm editMetadataForm"></form></div>';f.document.body.append(wrapper);await f.flush();sheets(true,'metadata retains the admin look');wrapper.remove();await f.flush();sheets(true,'metadata exit');
 const player=f.document.createElement('div');player.className='videoPlayerContainer';const video=f.document.createElement('video');player.append(video);f.document.body.append(player);signal(f,video,'loadstart');sheets(true,'media retains the admin appearance');signal(f,video,'pause');signal(f,page,'viewshow');sheets(true,'paused media retains the admin appearance');player.remove();await f.flush();sheets(true,'removed player releases appearance');
 gate.retire();sheets(false,'retirement disables both stylesheets and the marker');
 assert.equal(page.firstElementChild,nativeAction,'native control identity preserved');
});

for(const surface of dashboardSurfaces.slice(0,1)) for(const entry of ['boot-first']) for(const change of ['user','client','server','signout']) test('F14 '+surface.id+' '+entry+' retires mismatched '+change+' before any replacement read',async t=>{
 let initial=true;
 const pending=new Promise(()=>{});
 const f=await runtime(t,{home:false,response:route=>route==='DisplayPreferences/velvetfin'?(initial?{CustomPrefs:{theme:'on'}}:pending):undefined,beforeRun(w){
  w.location.hash=surface.hash;w.document.body.innerHTML='<main id="'+surface.id+'" class="page type-interior"><button>Native</button></main>';
  const link=w.document.createElement('link');link.id='velvetfin-dashboard';link.disabled=true;w.document.head.append(link);
  runBoot(w);
 }});
 const page=f.document.getElementById(surface.id),link=f.document.getElementById('velvetfin-dashboard'),root=f.document.documentElement;
 signal(f,page,'viewshow');assert.equal(link.disabled,false,'confirmed original actor owns dashboard paint');assert(root.classList.contains('mq-admin'));
 initial=false;
 if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else if(change==='server')f.client.serverId=()=> 'replacement-server';else f.setUser('');
 // A replacement client may legitimately share the durable preference key.
 // Remove it so this scenario requires its own still-pending real read.
 const current=f.w.ApiClient;
 f.w.localStorage.removeItem('velvetfin:prefs:server:'+encodeURIComponent(current.serverId())+':'+encodeURIComponent(current.getCurrentUserId()));
 f.w.dispatchEvent(new f.w.Event('popstate'));
 // A person who signs out gets the signed-out defaults at once, so only the personal look has to go. Jellyfin moves them to the login page next.
 const off=change!=='signout';
 assert.equal(root.style.getPropertyValue('--mq-accent-rgb'),'','identity observation drops the colours of the previous owner');
 assert.equal(link.disabled,off,'identity observation synchronously retires previous dashboard owner');assert.equal(root.classList.contains('mq-admin'),!off,'identity observation removes dashboard marker');
 for(const name of ['viewbeforeshow','viewshow']){signal(f,page,name);f.w.__velvetfinThemeGate.sync();assert.equal(link.disabled,off,'dashboard lifecycle cannot revive retired '+change);assert.equal(root.classList.contains('mq-admin'),!off);}
});

// Confirm a replacement actor through its own authenticated read, then settle
// the retired actor's real pending read. Neither lifecycle nor a stale response
// may replace the new owner, cache, or separate General-page stylesheet state.
for(const entry of ['boot-first']) for(const change of ['user','client','server']) test('F14 General '+entry+' confirms replacement '+change+' and ignores late prior actor',async t=>{
 let releaseA,releaseB,enterA,enterB,holdA=false,replaced=false;
 const pendingA=new Promise(resolve=>releaseA=resolve),pendingB=new Promise(resolve=>releaseB=resolve),readingA=new Promise(resolve=>enterA=resolve),readingB=new Promise(resolve=>enterB=resolve);
 const f=await runtime(t,{home:false,response:route=>{
  if(route!=='DisplayPreferences/velvetfin')return undefined;
  if(replaced){enterB();return pendingB;}
  if(holdA){enterA();return pendingA;}
  return {CustomPrefs:{theme:'on'}};
 },beforeRun(w){
  w.location.hash='#/dashboard/settings?tab=general';w.document.body.innerHTML='<main id="dashboardGeneralPage" class="page type-interior"><input id="native-setting"></main>';
  const link=w.document.createElement('link');link.id='velvetfin-dashboard';link.disabled=true;w.document.head.append(link);
  runBoot(w);
 }});
 const page=f.document.getElementById('dashboardGeneralPage'),link=f.document.getElementById('velvetfin-dashboard'),theme=f.document.getElementById('velvetfin-theme'),prefs=f.w.Velvetfin.prefs;
 signal(f,page,'viewshow');assert.equal(link.disabled,false);
 holdA=true;const old=prefs.load(true);await within(readingA,10000,'Waiting for General actor A preference read');
 replaced=true;
 if(change==='user')f.setUser('other');else if(change==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'replacement-server';
 const client=f.w.ApiClient,nextKey='velvetfin:prefs:server:'+encodeURIComponent(client.serverId())+':'+encodeURIComponent(client.getCurrentUserId());
 f.w.localStorage.removeItem(nextKey);f.w.dispatchEvent(new f.w.Event('popstate'));
 assert.equal(link.disabled,true,'replacement observation retires original actor synchronously');
 const current=prefs.load(true);await within(readingB,10000,'Waiting for General actor B preference read');assert.equal(link.disabled,true,'pending B cannot authorize General');
 releaseB({CustomPrefs:{theme:'on',motion:'off'}});await current;await f.flush();
 const confirmedB=prefs.values,cachedB=f.w.localStorage.getItem(nextKey);assert(cachedB,'production writer caches confirmed B');
 assert.equal(link.disabled,false,'B own confirmed read authorizes General');assert.equal(theme.disabled,false);
 releaseA({CustomPrefs:{theme:'off',motion:'on'}});await old;await f.flush();
 for(const name of ['viewbeforeshow','viewshow'])signal(f,page,name);
 assert.equal(prefs.values,confirmedB);assert.equal(prefs.values.theme,'on');assert.equal(prefs.values.motion,'off');assert.equal(f.w.localStorage.getItem(nextKey),cachedB);
 assert.equal(link.disabled,false,'late A opt-out cannot suppress confirmed B');assert.equal(theme.disabled,false);assert(f.document.documentElement.classList.contains('mq-admin'));
});


for(const entry of ['runtime-only','boot-first']) test('F14 '+entry+' never enables dashboard paint on a custom non-native web host',async t=>{
 let first;
 const f=await runtime(t,{beforeRun(w){
  w.history.replaceState(null,'','/custom/index.html#/dashboard/settings');
  w.document.body.innerHTML='<main id="dashboardGeneralPage" class="page type-interior"><input name="ServerName" value="native"></main>';
  const link=w.document.createElement('link');link.id='velvetfin-dashboard';link.disabled=true;w.document.head.append(link);
  if(entry==='boot-first'){runBoot(w);first=w.__velvetfinThemeGate;}
 }});
 const gate=f.w.__velvetfinThemeGate,page=f.document.getElementById('dashboardGeneralPage');
 if(first)assert.equal(gate,first,'runtime adopts boot ownership on custom hosts');
 signal(f,page,'viewshow');
 assert.equal(f.document.getElementById('velvetfin-dashboard').disabled,true,'native-shaped General must not authorize custom-host admin paint');
 assert.equal(f.document.documentElement.classList.contains('mq-admin'),false);
 assert.equal(f.document.getElementById('velvetfin-theme').disabled,false,'existing custom-host generic theme remains supported');
 if(entry==='runtime-only'){
  gate.set(true);
  assert.equal(f.document.getElementById('velvetfin-theme').disabled,true,'ownerless enable retires the previously confirmed owner');
  assert.equal(f.document.getElementById('velvetfin-dashboard').disabled,true);
  assert.equal(f.document.documentElement.classList.contains('mq-admin'),false);
 }
});
