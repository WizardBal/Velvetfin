'use strict';
// Source-driven draft. Set VELVETFIN_TEST_JS and VELVETFIN_TEST_BOOT to the
// selected source files; real-browser OFF/ON computed-style checks remain required.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../..'),{runtime}=require(path.join(root,'tools/dom_runtime.cjs')),{JSDOM}=require(path.join(root,'tools/test-deps/node_modules/jsdom'));
const coverage=require(path.join(root,'tools/instrument.cjs'));
const boot=()=>{const file=require(path.join(root,'tools/test_assets.cjs')).assetPath('boot.js',__filename);return coverage.instrument(fs.readFileSync(file,'utf8'),file);};
function bootAt(hash){const dom=new JSDOM('<!doctype html><html><head><link id="velvetfin-theme" rel="stylesheet" href="theme.css"><script id="velvetfin-config" type="application/json">{"theme":true}</script></head><body></body></html>',{url:'https://jellyfin.test/web/'+hash,runScripts:'outside-only'});const w=dom.window;w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:'server',UserId:'viewer',AccessToken:'token',ManualAddress:'https://jellyfin.test'}]}));w.localStorage.setItem('velvetfin:prefs:server:server:viewer',JSON.stringify({version:1,serverId:'server',userId:'viewer',values:{theme:'on',libsHidden:null,look:null},appearance:{version:1,config:JSON.stringify([true,true,true,{accent:'#e50914',background:'graphite',play:'white',radius:14,blur:24},null])}}));vm.runInContext(boot(),dom.getInternalVMContext());return dom;}
// proves: VF-0484
for(const route of ['#/video'])test('direct boot permits the player look on '+route,()=>{const d=bootAt(route);try{assert.equal(d.window.document.getElementById('velvetfin-theme').disabled,false);}finally{coverage.collect(d.window);d.window.close();}});
for(const route of ['#/metadata?id=1','#/metadataeditor?id=1','#/','#/home','#/home?tab=1','#/details?id=1','#/movies?topParentId=movies','#/quickconnect','#/search','#/search/settings','#/searching','#/dashboard','#/dashboard/users','#/configurationpage?name=fixture','#/wizard/start'])test('direct boot permits supported theme on '+route,()=>{const d=bootAt(route);try{assert.notEqual(d.window.document.getElementById('velvetfin-theme').disabled,true);}finally{coverage.collect(d.window);d.window.close();}});
test('metadata navigation and preference apply keep the look through Back',async t=>{const f=await runtime(t,{home:true,beforeRun(w){w.eval(boot());}});const link=f.document.getElementById('velvetfin-theme');f.w.location.hash='#/metadata?id=1';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));await f.flush();assert.equal(link.disabled,false);f.Prefs.apply();assert.equal(link.disabled,false);f.w.location.hash='#/home';f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));await f.flush();assert.equal(link.disabled,false);});
test('runtime retires personal theme tokens when native identity throws during a storage event',async t=>{
 const f=await runtime(t,{home:true}),root=f.document.documentElement,link=f.document.getElementById('velvetfin-theme');
 assert(await f.Prefs.save({look:{radius:18},theme:'on'}));
 assert.equal(link.disabled,false);
 assert.equal(root.style.getPropertyValue('--mq-radius'),'18px');
 assert(root.classList.contains('mq-look-on'));

 const serverId=f.client.serverId,errors=[];
 f.w.addEventListener('error',event=>{errors.push(event.error);event.preventDefault();});
 f.client.serverId=()=>{throw Error('Jellyfin identity unavailable during handoff');};
 const storageChange=()=>f.w.dispatchEvent(new f.w.StorageEvent('storage',{key:'layout',storageArea:f.w.sessionStorage}));
 storageChange();
 assert.deepEqual(errors,[]);
 assert.equal(link.disabled,true);
 assert.equal(root.style.getPropertyValue('--mq-radius'),'');
 assert(!root.classList.contains('mq-look-on'));

 f.client.serverId=serverId;
 storageChange();
 assert.equal(link.disabled,true,'an unrelated storage event cannot reauthorize a retired theme');
 assert.equal(root.style.getPropertyValue('--mq-radius'),'');
});
test('native player page cannot gain library hover and player lifecycle keeps the look on Home',async t=>{const f=await runtime(t,{home:true,beforeRun(w){w.eval(boot());}}),link=f.document.getElementById('velvetfin-theme');const player=f.document.createElement('div');player.id='videoOsdPage';player.className='page libraryPage mainAnimatedPage';f.document.body.append(player);assert.equal(f.LibraryHover.eligible(player,true),false);player.dispatchEvent(new f.w.CustomEvent('viewbeforeshow',{bubbles:true}));await f.flush();assert.equal(link.disabled,false);assert(!player.classList.contains('mqh-library-page'));player.dispatchEvent(new f.w.CustomEvent('viewbeforehide',{bubbles:true}));player.remove();f.document.getElementById('indexPage').dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));await f.flush();assert.equal(link.disabled,false);});
const signal=(f,node,name)=>node.dispatchEvent(new f.w.CustomEvent(name,{bubbles:true}));
for(const route of ['#/metadata?id=1','#/metadataeditor?id=1'])test('metadata view honours personal theme changes on '+route,async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){w.eval(boot());}}),link=f.document.getElementById('velvetfin-theme');f.w.location.hash=route;f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(link.disabled,false);
 f.w.location.hash='#/home';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));await f.flush();assert.equal(link.disabled,false);f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(link.disabled,true);f.w.location.hash='#/search';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));f.w.location.hash='#/home';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));assert.equal(link.disabled,true,'personal opt-out survives navigation');
});
test('TV native routes remain scoped while supported Home can honor enabled look',async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){w.eval(boot());}}),link=f.document.getElementById('velvetfin-theme');f.document.documentElement.classList.add('layout-tv');f.w.location.hash='#/search';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));assert.equal(link.disabled,false);assert.equal(f.w.__velvetfinThemeGate.libraryRoute(),false);f.w.location.hash='#/home';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));assert.equal(link.disabled,false);
});
test('non-native boot path cannot authorize personal effects without a current owner',()=>{const d=new JSDOM('<!doctype html><html><head><link id="velvetfin-theme" rel="stylesheet" href="theme.css"></head><body></body></html>',{url:'https://jellyfin.test/custom/#/search',runScripts:'outside-only'});try{vm.runInContext(boot(),d.getInternalVMContext());assert.equal(d.window.document.getElementById('velvetfin-theme').disabled,true);}finally{coverage.collect(d.window);d.window.close();}});
test('native player page never becomes a library hover host on a supported library route',async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){w.eval(boot());}});f.w.location.hash='#/movies?topParentId=movies';const page=f.document.createElement('div');page.id='videoOsdPage';page.className='page libraryPage';f.document.body.append(page);assert.equal(f.LibraryHover.eligible(page,true),false);f.LibraryHover.prepare(page);assert(!page.classList.contains('mqh-library-page'));
});

for(const route of ['movies','tv','music','books','homevideos','musicvideos','boxsets','playlists','mixed','list','livetv'])test('pinned Native media route retains theme and library eligibility: '+route,async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){w.eval(boot());}}),link=f.document.getElementById('velvetfin-theme');f.w.location.hash='#/'+route+'?topParentId=library';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));const page=f.document.createElement('div');page.id='nativeLibrary';page.className='page libraryPage';f.document.body.append(page);assert.equal(link.disabled,false);assert.equal(f.LibraryHover.eligible(page,true),true);page.id='videoOsdPage';assert.equal(f.LibraryHover.eligible(page,true),false);
});
for(const route of ['search','dashboard','metadataeditor','mypreferencesmenu','video'])test('non-library route cannot acquire library enhancements: '+route,async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){w.eval(boot());}}),link=f.document.getElementById('velvetfin-theme');f.w.location.hash='#/'+route;f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));const page=f.document.createElement('div');page.className='page libraryPage';if(route==='search')page.id='searchPage';f.document.body.append(page);assert.equal(link.disabled,false,'allowed route can retain the prior eligible view until native lifecycle evaluates the incoming page');assert.equal(f.w.__velvetfinThemeGate.libraryRoute(),false);assert.equal(f.LibraryHover.eligible(page,true),false);page.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));assert.equal(link.disabled,false);
});

// Exercise the same production contract through either entrypoint: without boot,
// runtime installs its own actual gate; with boot, runtime adopts boot's singleton.
for(const entry of ['runtime-only','boot-and-runtime']){
 const options=()=>entry==='runtime-only'?{home:true}:{home:true,beforeRun(w){w.eval(boot());}};
 test('scope entrypoint '+entry+' handles page eligibility and missing theme link',async t=>{
  const f=await runtime(t,options()),link=f.document.getElementById('velvetfin-theme'),home=f.document.getElementById('indexPage');
  f.document.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));assert.equal(link.disabled,false);
  home.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));assert.equal(link.disabled,false);
  f.w.location.hash='#/movies?topParentId=movies';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
  const plain=f.document.createElement('div');plain.id='videoOsdPage';plain.className='page';f.document.body.append(plain);plain.dispatchEvent(new f.w.CustomEvent('viewbeforeshow',{bubbles:true}));assert.equal(link.disabled,false);
  plain.id='plainPage';plain.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));assert.equal(link.disabled,false);
  f.w.location.hash='#/search?query=fixture';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));assert.equal(f.w.__velvetfinThemeGate.libraryRoute(),false);
  const search=f.document.createElement('div');search.id='searchPage';search.className='page libraryPage';f.document.body.append(search);for(const name of ['viewbeforeshow','viewshow']){search.dispatchEvent(new f.w.CustomEvent(name,{bubbles:true}));assert.equal(link.disabled,false);assert.equal(f.LibraryHover.eligible(search,true),false);}
  f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(link.disabled,true);f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(link.disabled,false);
  link.remove();assert.doesNotThrow(()=>f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange')));
 });
}

// React can recreate the native theme beneath its body root after the head
// observer has run. Reconcile at the existing view boundary, in either load order.
for(const entry of ['boot-first','runtime-first']) test('F-14 stylesheet order survives React route replacement: '+entry,async t=>{
 const f=await runtime(t,{home:true,...(entry==='boot-first'?{beforeRun(w){w.eval(boot());}}:{})});
 if(entry==='runtime-first')f.w.eval(boot());
 const gate=f.w.__velvetfinThemeGate,link=f.document.getElementById('velvetfin-theme');
 f.Prefs.apply();
 for(const event of ['viewbeforeshow','viewshow','hashchange','popstate']) {
  const root=f.document.createElement('div');
  root.innerHTML='<link rel="stylesheet" href="themes/dark/theme.css"><style>.custom { color: red; }</style>';
  f.document.body.append(root);
  const native=root.firstElementChild,custom=root.lastElementChild;
  (event.startsWith('view')?root:f.w).dispatchEvent(new f.w.Event(event,{bubbles:true}));
  assert.equal(native.nextElementSibling,link,event+' places look after the new native sheet');
  assert.equal(link.nextElementSibling,custom,event+' preserves custom CSS precedence');
  f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(link.disabled,true);
  root.remove();gate.sync();assert.equal(link.isConnected,true,'reconnect after React removes its root');
  assert.equal(link.disabled,true,'placement cannot authorize a look');
  f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(link.disabled,false);
 }
 link.remove();gate.retire();
 assert.equal(link.isConnected,true,'retirement reconnects a detached sheet');
 assert.equal(link.disabled,true,'a detached sheet cannot revive the retired account');
});

// F-14 Settings uses the shipped gate through both startup paths; these pages
// retain native controls and never become library hover hosts.
const settingsPages = [['menu','myPreferencesMenuPage']];
for (const [route] of settingsPages) test('direct boot permits authenticated Settings '+route,()=>{
 const d=bootAt('#/mypreferences'+route+'?userId=viewer');try{assert.equal(d.window.document.getElementById('velvetfin-theme').disabled,false);}finally{coverage.collect(d.window);d.window.close();}
});
for(const entry of ['runtime-only','boot-and-runtime']) for(const [route,id] of settingsPages) test('F-14 '+entry+' Settings '+route+' navigation, opt-out and exclusions',async t=>{
 const f=await runtime(t,entry==='runtime-only'?{home:true}:{home:true,beforeRun(w){w.eval(boot());}}),link=f.document.getElementById('velvetfin-theme');
 const page=f.document.createElement('div');page.id=id;page.className='page libraryPage userPreferencesPage';f.document.body.append(page);
 f.w.location.hash='#/mypreferences'+route+'?userId=viewer';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
 for(const name of ['viewbeforeshow','viewshow']){signal(f,page,name);assert.equal(link.disabled,false);}
 assert.equal(f.w.__velvetfinThemeGate.libraryRoute(),false);assert.equal(f.LibraryHover.eligible(page,true),false);
 f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(link.disabled,true);signal(f,page,'viewshow');assert.equal(link.disabled,true,'personal opt-out survives settings lifecycle');
 f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(link.disabled,false);
 for(const blocked of ['metadata?id=1','metadataeditor?id=1','video']){
  f.w.location.hash='#/'+blocked;f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));signal(f,page,'viewshow');assert.equal(link.disabled,false,blocked+' follows its own theme policy despite a retained settings node');
 }
 f.w.location.hash='#/mypreferences'+route;f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));signal(f,page,'viewshow');assert.equal(link.disabled,false,'Back restores Settings');
 page.id='videoOsdPage';signal(f,page,'viewshow');assert.equal(link.disabled,false,'the player page keeps the enabled look');
 page.id=id;signal(f,page,'viewshow');assert.equal(link.disabled,false);
 const wrapper=f.document.createElement('div'),dialog=f.document.createElement('div'),form=f.document.createElement('form');wrapper.className='dialogContainer';dialog.className='dialog';form.className='editItemMetadataForm editMetadataForm';dialog.append(form);wrapper.append(dialog);f.document.body.append(wrapper);await f.flush();assert.equal(link.disabled,false,'The metadata editor keeps the settings look');wrapper.remove();await f.flush();assert.equal(link.disabled,false);
 const holder=f.document.createElement('div'),video=f.document.createElement('video');holder.className='videoPlayerContainer';video.setAttribute('src','blob:settings-player');holder.append(video);f.document.body.append(holder);video.dispatchEvent(new f.w.Event('play'));assert.equal(link.disabled,false,'playback keeps the settings look');holder.remove();await f.flush();assert.equal(link.disabled,false);
 f.setUser('other');f.w.__velvetfinThemeGate.sync();assert.equal(link.disabled,true,'old actor cannot keep Settings theme active');
});

// F-14: every route stock registers, read from the route list. All routes follow the personal look.
// A redirect counts as the app it lands in.
const {routes}=require(path.join(root,'tests/browser/fixtures/routes-12.x.json'));
const address=e=>e.route==='#/*'?'#/no-such-page':e.route==='#/!/*'?'#!/home':e.route.replace(/:\w+/g,'fixture');
const restrained=e=>e.group==='admin'||e.group==='wizard'||e.group==='redirect'&&(e.app==='dashboard'||e.app==='wizard');
// The page each app really shows, from the real-server survey of every route.
function stockPageFor(f,e){
 const page=f.document.createElement('div');
 page.className=e.app==='wizard'?'page standalonePage wizardPage mainAnimatedPage':e.group==='player'?'page libraryPage mainAnimatedPage':/^#\/metadata/.test(e.route)?'page libraryPage metadataEditorPage noSecondaryNavPage mainAnimatedPage':e.app==='dashboard'?'page mainAnimatedPage type-interior':e.group==='signed-out'?'page standalonePage mainAnimatedPage':'page mainAnimatedPage libraryPage';
 if(e.group==='player')page.id='videoOsdPage';
 if(/^#\/metadata/.test(e.route))page.id='editItemMetadataPage';
 f.document.body.append(page);return page;
}
function show(f,e,read){f.w.location.hash=address(e);f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));const page=stockPageFor(f,e);for(const name of ['viewbeforeshow','viewshow'])signal(f,page,name);const seen=read();page.remove();return seen;}
const walkTo=(f,e)=>show(f,e,()=>f.document.getElementById('velvetfin-theme').disabled);
const admin=(f,e)=>show(f,e,()=>{const link=f.document.getElementById('velvetfin-dashboard'),on=f.document.documentElement.classList.contains('mq-admin');assert.equal(link.disabled,!on,e.route+': the dashboard sheet follows mq-admin');return on;});
const dashboardLink=w=>{const link=w.document.createElement('link');link.id='velvetfin-dashboard';link.rel='stylesheet';link.disabled=true;w.document.head.append(link);};
for(const entry of ['runtime-only','boot-and-runtime'])test('R-7 Home defers Dashboard CSS until a route actually uses the restrained look: '+entry,async t=>{
 const asset='velvetfin/dashboard.css?v=fixture';
 const f=await runtime(t,{home:true,beforeRun(w){
  dashboardLink(w);
  w.document.getElementById('velvetfin-dashboard').dataset.href=asset;
  if(entry==='boot-and-runtime')w.eval(boot());
 }});
 const link=f.document.getElementById('velvetfin-dashboard');
 const go=route=>{f.w.location.hash=route;f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));};
 assert.equal(link.getAttribute('href'),null,'ordinary Home must have no fetchable dashboard href');
 f.Prefs.values.theme='off';f.Prefs.apply();go('#/dashboard');
 assert.equal(link.getAttribute('href'),null,'opt-out should not load the dashboard rules');
 f.Prefs.values.theme='on';f.Prefs.apply();
 assert.equal(link.getAttribute('href'),asset,'enable the exact versioned sheet on the first eligible route');
 assert.equal(link.disabled,false);
 go('#/home');assert.equal(link.disabled,true);assert.equal(link.getAttribute('href'),asset,'preserve the existing asset after leaving');
 go('#/metadata');assert.equal(link.disabled,false);assert.equal(link.getAttribute('href'),asset);
});
for(const entry of ['runtime-only','boot-and-runtime'])test('F-14 D playback keeps the look through media, navigation and opt-out: '+entry,async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){dashboardLink(w);if(entry==='boot-and-runtime')w.eval(boot());}});
 const sheet=f.document.getElementById('velvetfin-theme'),adminSheet=f.document.getElementById('velvetfin-dashboard');
 const player=f.document.createElement('section');player.id='videoOsdPage';player.className='page videoPlayerContainer';player.innerHTML='<video src="blob:playing"></video>';f.document.body.append(player);
 f.w.location.hash='#/video';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));signal(f,player,'viewshow');
 assert.equal(sheet.disabled,false,'the native player follows the enabled look');assert.equal(adminSheet.disabled,true);
 const video=player.querySelector('video');
 for(const name of ['loadstart','play','pause','ended','emptied']){signal(f,video,name);assert.equal(sheet.disabled,false,name+' cannot disable the look');}
 f.w.location.hash='#/queue';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));signal(f,video,'play');assert.equal(sheet.disabled,false,'playback does not unstyle another page');
 f.Prefs.values.theme='off';f.Prefs.apply();
 for(const name of ['loadstart','play','pause','ended','emptied']){signal(f,video,name);assert.equal(sheet.disabled,true,name+' cannot bypass opt-out');}
 player.remove();await f.flush();assert.equal(sheet.disabled,true,'removal keeps opt-out');
 f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(sheet.disabled,false);
 f.setUser('other');f.w.__velvetfinThemeGate.sync();assert.equal(sheet.disabled,true,'retirement still clears a playing account look');
});
for(const entry of ['runtime-only','boot-and-runtime'])test('F-14 D metadata keeps the look through routes, dialogs, opt-out and actor changes: '+entry,async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){dashboardLink(w);if(entry==='boot-and-runtime')w.eval(boot());}});
 const sheet=f.document.getElementById('velvetfin-theme'),adminSheet=f.document.getElementById('velvetfin-dashboard');
 for(const route of ['#/metadata?id=1','#/metadataeditor?id=1']){
  f.w.location.hash=route;f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
  assert.equal(sheet.disabled,false,'metadata follows the enabled look');
  assert.equal(adminSheet.disabled,false,'metadata uses the restrained admin palette');
 }
 f.w.location.hash='#/details?id=1';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
 const wrapper=f.document.createElement('div');wrapper.className='dialogContainer';f.document.body.append(wrapper);
 wrapper.innerHTML='<div class="dialog"><form class="editItemMetadataForm editMetadataForm"></form></div>';
 await f.flush();assert.equal(sheet.disabled,false,'opening an editor keeps the details page themed');
 assert.equal(adminSheet.disabled,true,'a dialog does not restyle the details page as admin');
 f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(sheet.disabled,true);
 signal(f,wrapper.firstChild,'open');wrapper.remove();await f.flush();assert.equal(sheet.disabled,true,'dialog lifecycle cannot override opt-out');
 f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(sheet.disabled,false);
 f.setUser('other');f.w.__velvetfinThemeGate.sync();assert.equal(sheet.disabled,true,'an old account cannot retain its look');
});
for(const entry of ['runtime-only','boot-and-runtime']){
 const start=extra=>({...extra,beforeRun(w){dashboardLink(w);if(entry!=='runtime-only')w.eval(boot());}});
 test('F-14 '+entry+' every route has the look',async t=>{
  const f=await runtime(t,start({home:true}));
  assert.deepEqual(routes.filter(e=>walkTo(f,e)).map(e=>e.app+' '+e.route),[]);
 });
 // New routes also get the look without a route allowlist.
 test('F-14 '+entry+' new routes and existing routes all keep the look',async t=>{
  const f=await runtime(t,start({home:true})),link=f.document.getElementById('velvetfin-theme');
  const at=route=>{f.w.location.hash=route;f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));return link.disabled;};
  assert.deepEqual(['#/videos','#/video-gallery','#/metadatas','#/metadataeditors'].filter(at),[]);
  assert.deepEqual(['#/video','#/video?id=1'].filter(at),[]);
  assert.deepEqual(['#/metadata','#/metadataeditor?id=1'].filter(at),[]);
 });
 // Metadata joins the restrained admin and wizard routes in phase D.
 test('F-14 '+entry+' html.mq-admin is on every admin and wizard row, and on no other',async t=>{
  const f=await runtime(t,start({home:true}));
  assert.deepEqual(routes.filter(e=>admin(f,e)!==restrained(e)).map(e=>e.app+' '+e.route),[]);
  assert(routes.filter(restrained).length>=38,'the route list still holds the admin and wizard rows');
  for(const e of routes)if(e.group==='admin'||e.group==='wizard')assert.equal(admin(f,e),true,e.route);
  for(const e of routes)if(e.group==='user'||e.group==='signed-out'||e.group==='player')assert.equal(admin(f,e),false,e.route);
 });
 test('F-14 '+entry+' a route that only starts like an admin one is not admin',async t=>{
  const f=await runtime(t,start({home:true})),root=f.document.documentElement;
  const at=route=>{f.w.location.hash=route;f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));return root.classList.contains('mq-admin');};
  assert.deepEqual(['#/dashboards','#/dashboard-old','#/dashboard#other','#/wizardly','#/configurationpages','#/metadatas','#/metadataeditors'].filter(at),[]);
  assert.deepEqual(['#/dashboard','#/DASHBOARD/users','#/dashboard?tab=1','#/wizard/start','#/configurationpage?name=x','#/metadata','#/metadataeditor?id=1'].filter(route=>!at(route)),[]);
 });
 test('F-14 '+entry+' mq-admin goes the moment the person leaves or turns the look off',async t=>{
  const f=await runtime(t,start({home:true})),root=f.document.documentElement,theme=f.document.getElementById('velvetfin-theme'),sheet=f.document.getElementById('velvetfin-dashboard');
  const on=()=>{assert.equal(sheet.disabled,!root.classList.contains('mq-admin'));return root.classList.contains('mq-admin');};
  f.w.location.hash='#/dashboard/users';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));assert.equal(on(),true);assert.equal(theme.disabled,false);
  f.w.history.pushState(null,'','#/home');signal(f,f.document.getElementById('indexPage'),'viewbeforeshow');assert.equal(on(),false,'a router move is seen at the new page, with no hashchange');
  f.w.location.hash='#/wizard/start';f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));assert.equal(on(),true);
  f.w.location.hash='#/metadata';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));assert.equal(on(),true,'metadata has the restrained look');assert.equal(theme.disabled,false);
  f.w.location.hash='#/configurationpage?name=x';f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));assert.equal(on(),true);
  f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(on(),false,'turning the look off takes the class with it');assert.equal(theme.disabled,true);
  f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(on(),true);
  const wrapper=f.document.createElement('div');wrapper.className='dialogContainer';wrapper.innerHTML='<div class="dialog"><form class="editItemMetadataForm editMetadataForm"></form></div>';f.document.body.append(wrapper);await f.flush();assert.equal(on(),true,'the metadata dialog keeps its admin page themed');wrapper.remove();await f.flush();assert.equal(on(),true);
  const holder=f.document.createElement('div'),video=f.document.createElement('video');holder.className='videoPlayerContainer';holder.append(video);f.document.body.append(holder);video.dispatchEvent(new f.w.Event('loadstart'));assert.equal(on(),true,'media does not change the admin route palette');holder.remove();await f.flush();assert.equal(on(),true);
  f.w.__velvetfinThemeGate.retire();assert.equal(on(),false,'a retired owner leaves nothing behind');
 });
 test('F-14 '+entry+' a signed-out visitor has the look on the wizard, with the defaults and no personal colours',async t=>{
  const f=await runtime(t,start({initialUser:null}));await f.Prefs.load();
  assert.deepEqual(routes.filter(e=>e.app==='wizard').filter(e=>!admin(f,e)).map(e=>e.route),[]);
  assert.deepEqual(routes.filter(e=>e.group==='signed-out').filter(e=>admin(f,e)).map(e=>e.route),[],'the signed-out pages keep the full look');
  assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'','no personal colours');
 });
 test('F-14 '+entry+' a signed-out visitor has the dashboard defaults on every signed-out route',async t=>{
  const f=await runtime(t,start({initialUser:null}));await f.Prefs.load();
  assert.deepEqual(routes.filter(e=>e.group==='signed-out').filter(e=>walkTo(f,e)).map(e=>e.app+' '+e.route),[]);
  assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'','no personal colours');
 });
}
