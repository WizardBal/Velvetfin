'use strict';
// Exercise the actual selected runtime and boot entrypoints through public
// lifecycle/transport fixtures, without assigning actor/private preference state.
const {test}=require('node:test'), assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {within}=require('../../tools/test_support.cjs');
const fs=require('node:fs'),vm=require('node:vm');
const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
const selected=require('../../tools/test_assets.cjs'),coverage=require('../../tools/instrument.cjs');
const sourceFor=name=>fs.readFileSync(selected.assetPath(name,__filename),'utf8');
const bootScript=()=>{const file=selected.assetPath('boot.js',__filename);return coverage.instrument(fs.readFileSync(file,'utf8'),file);};
const later=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
const key=(server='server',uid='viewer')=>'velvetfin:prefs:server:'+encodeURIComponent(server)+':'+encodeURIComponent(uid);
const record=(theme='on',extra={})=>JSON.stringify({version:1,serverId:'server',userId:'viewer',values:{theme,libsHidden:null,...extra}});
const link=f=>f.document.getElementById('velvetfin-theme');
const look=f=>f.document.documentElement.style.getPropertyValue('--mq-accent-rgb');
const transition=f=>f.w.dispatchEvent(new f.w.Event('popstate'));
const accent={accent:'#0a84ff',background:'midnight',play:'white',radius:14,blur:24};

for(const failure of ['malformed'])test('no current cache or confirmed preferences keeps theme off: '+failure,async t=>{
 const read=later();
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?read.promise:undefined});
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');
 read.resolve({CustomPrefs:[]});
 await f.flush();assert.equal(link(f).disabled,true);assert.equal(look(f),'');
});

test('successful empty current server record explicitly authorizes dashboard defaults',async t=>{
 const read=later();const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?read.promise:undefined});
 assert.equal(link(f).disabled,true);read.resolve({CustomPrefs:{}});await f.flush();assert.equal(link(f).disabled,false);
});

for(const theme of ['on','off'])test('validated scoped cache applies synchronously before pending read, then survives failure: '+theme,async t=>{
 const read=later();const f=await runtime(t,{beforeRun:w=>w.localStorage.setItem(key(),record(theme,{look:accent})),response:route=>route==='DisplayPreferences/velvetfin'?read.promise:undefined});
 assert.equal(link(f).disabled,theme==='off');assert.equal(!!look(f),theme==='on');read.reject(Error('offline'));await f.flush();assert.equal(link(f).disabled,theme==='off');
});

for(const change of ['actor','client','signout'])test('observed '+change+' retires theme and Look synchronously, before next owner read',async t=>{
 const pending=later();let initial=true;
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?(initial?{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}:pending.promise):undefined});
 assert.equal(link(f).disabled,false);assert(look(f));initial=false;
 if(change==='actor')f.setUser('other');if(change==='signout')f.setUser(null);
 if(change==='client')f.w.ApiClient={...f.client};
 // Signed out, the page keeps the dashboard defaults and loses the person's colours at once.
 transition(f);assert.equal(link(f).disabled,change!=='signout');assert.equal(look(f),'');
 // A route callback cannot reauthorize the retired actor while no read has run.
 f.w.location.hash='#/search';transition(f);assert.equal(link(f).disabled,change!=='signout');assert.equal(look(f),'');
 if(change!=='signout'){const loading=f.Prefs.load();if(change!=='client'){await f.flush();assert.equal(link(f).disabled,true);}pending.resolve({CustomPrefs:{theme:'off'}});await loading;assert.equal(link(f).disabled,true);}
});

test('retired actor read cannot restore theme or populate a new owner cache',async t=>{
 const oldRead=later(),currentRead=later();let pending=false;
 const f=await runtime(t,{response:(route,query)=>route==='DisplayPreferences/velvetfin'?(query.get('userId')==='other'?currentRead.promise:pending?oldRead.promise:{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}):undefined});
 pending=true;const reading=f.Prefs.load(true);await f.flush();
 f.setUser('other');transition(f);assert.equal(link(f).disabled,true);assert.equal(look(f),'');
 oldRead.resolve({CustomPrefs:{theme:'on',look:JSON.stringify(accent)}});await reading;await f.flush();
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');assert.equal(f.w.localStorage.getItem(key('server','other')),null);
 currentRead.resolve({CustomPrefs:{theme:'off'}});await f.flush();assert.equal(link(f).disabled,true);
 assert.equal(JSON.parse(f.w.localStorage.getItem(key('server','other'))).values.theme,'off');
});

test('accepted retired POST cannot restore theme or populate a new owner cache',async t=>{
 const oldPost=later(),currentRead=later();
 const f=await runtime(t,{response:(route,query)=>route==='DisplayPreferences/velvetfin'?(query.get('userId')==='other'?currentRead.promise:{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}):undefined});
 f.client.ajax=()=>oldPost.promise;const saving=f.Prefs.save({theme:'on'});await f.flush();
 f.setUser('other');transition(f);assert.equal(link(f).disabled,true);assert.equal(look(f),'');
 oldPost.resolve({});await saving;await f.flush();
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');assert.equal(f.w.localStorage.getItem(key('server','other')),null);
 currentRead.resolve({CustomPrefs:{theme:'off'}});await f.flush();assert.equal(link(f).disabled,true);
 assert.equal(JSON.parse(f.w.localStorage.getItem(key('server','other'))).values.theme,'off');
});

test('current actor route, metadata and playback gates cannot defeat saved opt-out',async t=>{
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{theme:'off',look:JSON.stringify(accent)}}:undefined});
 for(const route of ['#/home','#/search','#/movies','#/dashboard','#/details?id=movie0']){f.w.location.hash=route;transition(f);assert.equal(link(f).disabled,true);assert.equal(look(f),'');}
 const wrapper=f.document.createElement('div');wrapper.className='dialogContainer';wrapper.innerHTML='<form class="editItemMetadataForm editMetadataForm"></form>';f.document.body.append(wrapper);await f.flush();wrapper.remove();await f.flush();assert.equal(link(f).disabled,true);
 const player=f.document.createElement('div');player.className='videoPlayerContainer';player.innerHTML='<video src="movie.mp4"></video>';f.document.body.append(player);const video=player.firstChild;video.dispatchEvent(new f.w.Event('play',{bubbles:true}));video.dispatchEvent(new f.w.Event('ended',{bubbles:true}));assert.equal(link(f).disabled,true);
});

test('UID-only historical theme and Look caches remain unchanged and cannot authorize runtime',async t=>{
 const old={'velvetfin:theme:viewer':'on','velvetfin:look:viewer':JSON.stringify({'--mq-accent-rgb':'255 0 0'})};
 const f=await runtime(t,{beforeRun:w=>Object.entries(old).forEach(([k,v])=>w.localStorage.setItem(k,v)),response:route=>route==='DisplayPreferences/velvetfin'?Promise.reject(Error('offline')):undefined});
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');for(const [k,v]of Object.entries(old))assert.equal(f.w.localStorage.getItem(k),v);
});

function boot(t,{server='server',uid='viewer',cache,legacy={},route='#/home',blocked=false}={}){
 const dom=new JSDOM('<!doctype html><html><head><link id="velvetfin-theme"><script id="velvetfin-config" type="application/json">{"theme":true,"home":false,"userThemeOptOut":true,"userLook":true}</script></head><body></body></html>',{url:'https://jellyfin.test/web/index.html'+route,runScripts:'outside-only'});const w=dom.window;t.after(()=>{coverage.collect(w);w.close();});
 w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{Id:server,UserId:uid,AccessToken:'token',ManualAddress:'https://jellyfin.test'}]}));
 if(cache)w.localStorage.setItem(key(),cache);Object.entries(legacy).forEach(([k,v])=>w.localStorage.setItem(k,v));if(blocked)Object.defineProperty(w,'localStorage',{configurable:true,get(){throw Error('blocked storage')}});
 vm.runInContext(bootScript(),dom.getInternalVMContext());return {w,document:w.document};
}

test('confirmed current scoped record produces safe first paint; same UID other server never adopts it',async t=>{
 const f=await runtime(t,{config:{home:false},response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}:undefined});
 const cache=f.w.localStorage.getItem(key());assert(cache);const current=boot(t,{cache});assert.equal(link(current).disabled,false);assert(look(current));
 const other=boot(t,{server:'server-two',cache});assert.equal(link(other).disabled,true);assert.equal(look(other),'');
 const replacement={serverId:()=> 'server',getCurrentUserId:()=> 'viewer'};current.w.ApiClient=replacement;transition(current);assert.equal(link(current).disabled,false,'first matching live client may adopt boot cache');current.w.ApiClient={...replacement};transition(current);assert.equal(link(current).disabled,true);assert.equal(look(current),'');
});

for(const cache of [undefined,record('on'),'{broken'])test('boot cache uncertainty never consults UID-only slots: '+String(cache),t=>{
 const legacy={'velvetfin:theme:viewer':'on','velvetfin:look:viewer':JSON.stringify({'--mq-accent-rgb':'255 0 0'})};const f=boot(t,{cache,legacy});assert.equal(link(f).disabled,true);assert.equal(look(f),'');for(const [k,v]of Object.entries(legacy))assert.equal(f.w.localStorage.getItem(k),v);
});

test('signed-out boot has no owner authority even with old null-person slots',t=>{
 const f=boot(t,{uid:null,legacy:{'velvetfin:theme:null':'on','velvetfin:look:null':'{"--mq-radius":"28px"}'}});
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');
});

// Review regressions: these execute the actual draft runtime and boot paths.
for(const cacheFailure of ['malformed','blocked'])test('confirmed in-memory appearance survives fresh pending/failed read with '+cacheFailure+' storage',async t=>{
 let fresh=false;const read=later();const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?(fresh?read.promise:{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}):undefined});
 const before=f.Prefs.values,paint=look(f);fresh=true;
 if(cacheFailure==='malformed')f.w.localStorage.setItem(key(),'{broken');
 if(cacheFailure==='blocked')Object.defineProperty(f.w,'localStorage',{configurable:true,get(){throw Error('blocked storage')}});
 const loading=f.Prefs.load(true);await f.flush();assert.equal(f.Prefs.values,before);assert.equal(link(f).disabled,false);assert.equal(look(f),paint);
 read.reject(Error('offline'));await loading;assert.equal(f.Prefs.values,before);assert.equal(link(f).disabled,false);assert.equal(look(f),paint);
});

for(const kind of ['read'])test('observed A to B to A cannot revive a retired '+kind+' or overwrite current cache',async t=>{
 let current=false;const old=later();
 const f=await runtime(t,{response:(route,query)=>route==='DisplayPreferences/velvetfin'?(current?{CustomPrefs:{theme:'off'}}:{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}):undefined});
 const original=f.client.getJSON;let first=true;f.client.getJSON=url=>url.includes('DisplayPreferences/velvetfin')&&first?(first=false,old.promise):original(url);
 const pending=f.Prefs.load(true);
 await f.flush();current=true;f.setUser('other');transition(f);await f.flush();f.setUser('viewer');transition(f);await f.flush();
 assert.equal(link(f).disabled,true);const saved=f.w.localStorage.getItem(key()),values=JSON.stringify(f.Prefs.values);
 old.resolve({CustomPrefs:{theme:'on',look:JSON.stringify(accent)}});await pending;await f.flush();
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');assert.equal(JSON.stringify(f.Prefs.values),values);assert.equal(f.w.localStorage.getItem(key()),saved);
});

for(const outcome of ['success','reject'])test('observed A to B to A retires POST effects while serializing the current read: '+outcome,async t=>{
 let phase='initial',returningReads=0,bReads=0,posts=0;
 const old=later(),posted=later(),returning=later(),returningStarted=later();
 const f=await runtime(t,{response:(route,query)=>{
  if(route!=='DisplayPreferences/velvetfin')return undefined;
  if(phase==='initial')return {CustomPrefs:{theme:'on',look:JSON.stringify(accent)}};
  if(query.get('userId')==='other'){++bReads;return {CustomPrefs:{theme:'off'}};}
  ++returningReads;returningStarted.resolve();return returning.promise;
 }});
 const originalOwner=f.Prefs.scope(),confirmedCache=f.w.localStorage.getItem(key());
 const confirmed=JSON.parse(confirmedCache);
 assert.equal(confirmed.version,1);assert.equal(confirmed.serverId,'server');assert.equal(confirmed.userId,'viewer');
 assert.equal(confirmed.values.theme,'on');assert.deepEqual(confirmed.values.look,accent);
 assert.equal(link(f).disabled,false);assert.equal(look(f),'10 132 255');
 const draftAccent={...accent,accent:'#e03060'};
 f.client.ajax=options=>{++posts;assert.equal(JSON.parse(options.data).CustomPrefs.look,JSON.stringify(draftAccent));posted.resolve();return old.promise;};
 const pending=f.Prefs.save({theme:'on',look:draftAccent});
 await within(posted.promise,2000,'old A POST starts');
 phase='transition';f.setUser('other');transition(f);await f.flush();
 assert.equal(bReads,1,'a distinct record reads independently of the old POST');
 assert.equal(f.Prefs.values.theme,'off');assert.equal(link(f).disabled,true);assert.equal(look(f),'');
 f.setUser('viewer');transition(f);await f.flush();
 assert.equal(returningReads,0,'returning A cannot read its record before the accepted POST settles');
 assert.equal(posts,1);assert.equal(f.Prefs.values,null);assert.equal(link(f).disabled,true);assert.equal(look(f),'');
 const saved=f.w.localStorage.getItem(key());assert.equal(saved,confirmedCache);
 // Starting the authorized replacement fetch installs its validated scoped
 // cache. Neither that initialization nor its response is the old POST draft.
 const expected=confirmed.values;
 old.resolve({});assert.equal(await within(pending,2000,'retired A POST settles'),false);
 await within(returningStarted.promise,2000,'current A GET starts after POST settlement');await f.flush();
 assert.equal(returningReads,1);assert.equal(posts,1);
 assert.equal(JSON.stringify(f.Prefs.values),JSON.stringify(expected));
 const assertCurrentCacheAppearance=()=>{
  assert.equal(f.w.localStorage.getItem(key()),saved);assert.equal(link(f).disabled,false);assert.equal(look(f),'10 132 255');
  assert.notEqual(look(f),'224 48 96','the retired POST draft never paints');
  assert.equal(f.Prefs.sessionLifetime.isActive(originalOwner),false);assert.equal(f.Prefs.sessionLifetime.isActive(f.Prefs.themeScope),true);
  assert.equal(f.Prefs.themeScope.uid,'viewer');assert.equal(f.Prefs.themeScope.server,'server');assert.equal(f.Prefs.themeScope.client,f.client);
  assert.notEqual(f.Prefs.themeScope.ownerGeneration,originalOwner.ownerGeneration);
 };
 assertCurrentCacheAppearance();
 const waiting=JSON.stringify(f.Prefs.values);
 if(outcome==='reject')returning.reject(Error('current A offline'));
 else returning.resolve({CustomPrefs:{theme:'off',motion:'off'}});
 await f.flush();assert.equal(posts,1);
 if(outcome==='reject'){
  assert.equal(JSON.stringify(f.Prefs.values),waiting);assertCurrentCacheAppearance();
 }else{
  assert.equal(link(f).disabled,true);assert.equal(look(f),'');
  const authorized={...expected,theme:'off',motion:'off',look:null};
  assert.equal(JSON.stringify(f.Prefs.values),JSON.stringify(authorized));
  const cached=JSON.parse(f.w.localStorage.getItem(key()));
  assert.equal(cached.serverId,'server');assert.equal(cached.userId,'viewer');
  assert.equal(JSON.stringify(cached.values),JSON.stringify(authorized));
 }
});

test('retired preview controls after observed A to B to A cannot repaint or save',async t=>{
 let current=false;const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{theme:current?'off':'on'}}:undefined});
 await f.Customize.show();const panel=f.document.querySelector('.mqx-panel'),color=panel.querySelector('input[type=color]');assert(color);const beforeWrites=f.requests.filter(r=>r.route==='save').length;
 current=true;f.setUser('other');transition(f);await f.flush();f.setUser('viewer');transition(f);await f.flush();color.value='#123456';color.dispatchEvent(new f.w.Event('input',{bubbles:true}));await f.flush();
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');assert.equal(f.requests.filter(r=>r.route==='save').length,beforeWrites);
});

test('missing authenticated server identity cannot authorize even a successful response',async t=>{
 const f=await runtime(t,{beforeRun:(_,client)=>client.serverId=()=>null,response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}:undefined});
 await f.Prefs.load();assert.equal(link(f).disabled,true);assert.equal(look(f),'');assert.equal(await f.Prefs.save({theme:'on'}),false);
});

test('same-owner scoped storage mutation retires pending work before loading the new choice',async t=>{
 const read=later();let pending=false;const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?(pending?read.promise:{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}):undefined});
 pending=true;const stale=f.Prefs.load(true);await f.flush();f.w.localStorage.setItem(key(),record('off'));f.w.dispatchEvent(new f.w.StorageEvent('storage',{key:key(),storageArea:f.w.localStorage,newValue:record('off')}));
 assert.equal(link(f).disabled,true);assert.equal(look(f),'');await f.flush();assert.equal(link(f).disabled,true);
 // Both reads may see the same old transport response; only the new generation
 // is current, so use an explicit failed new read in native acceptance as well.
 read.reject(Error('offline'));await stale;await f.flush();assert.equal(link(f).disabled,true);assert.equal(look(f),'');
});

for(const route of ['#/login','#/selectserver','#/forgotpassword'])test('signed-out '+route+' uses only administrator defaults',async t=>{
 const f=await runtime(t,{initialUser:null,beforeRun:w=>{w.location.hash=route;w.localStorage.setItem('velvetfin:theme:null','off');w.localStorage.setItem('velvetfin:look:null','{"--mq-accent-rgb":"255 0 0"}');}});
 await f.Prefs.load();transition(f);assert.equal(link(f).disabled,false);assert.equal(look(f),'');assert.equal(f.w.localStorage.getItem('velvetfin:theme:null'),'off');
 f.setUser('viewer');transition(f);assert.equal(link(f).disabled,true,'signed-out authority cannot survive sign-in');
 await f.flush();assert.equal(link(f).disabled,false,'once confirmed, the person owns the look on the page they are leaving too');
});

// Jellyfin keeps a server's entry when someone signs out and clears its token, so only a token says a session is waiting.
const stored=(w,...servers)=>w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:servers.map(([Id,AccessToken])=>({Id,UserId:AccessToken&&'viewer',AccessToken,ManualAddress:'https://jellyfin.test'}))}));
const nativePage=(f,className,id='')=>{const node=f.document.createElement('div');node.className=className;node.id=id;f.document.body.append(node);return node;};
const show=(f,node)=>{for(const name of ['viewbeforeshow','viewshow'])node.dispatchEvent(new f.w.Event(name,{bubbles:true}));};
// The real pages, from the survey of every route. Add Server has no ID.
const LOGIN=['page standalonePage mainAnimatedPage','loginPage'];
const lookClass=f=>f.document.documentElement.classList.contains('mq-look-on');

for(const theme of ['on','off'])test('a stored session the client has not restored yet gets no signed-out defaults, then the person\'s own look: '+theme,async t=>{
 const f=await runtime(t,{initialUser:null,beforeRun:w=>{stored(w,['server','token']);w.eval(bootScript());},response:(route,query)=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{theme,look:JSON.stringify(accent)}}:undefined});
 await f.Prefs.load();
 for(let tick=0;tick<3;tick++){transition(f);assert.equal(link(f).disabled,true,'the five-second tick leaves the sheet alone on '+f.w.location.hash);assert.equal(lookClass(f),false);assert.equal(look(f),'');}
 f.setUser('viewer');transition(f);await f.flush();
 assert.equal(link(f).disabled,theme==='off');assert.equal(!!look(f),theme==='on','their colours, not the defaults');
});

test('only a token for this server holds signed-out defaults back',async t=>{
 const blank=await runtime(t,{initialUser:null,beforeRun:w=>stored(w,['server',null])});await blank.Prefs.load();
 assert.equal(link(blank).disabled,false,'signing out keeps the entry and clears the token');
 const elsewhere=await runtime(t,{initialUser:null,beforeRun:w=>stored(w,['server-two','token'])});await elsewhere.Prefs.load();
 assert.equal(link(elsewhere).disabled,false,'a session on another server says nothing about this one');
 const unknown=await runtime(t,{initialUser:null,beforeRun:(w,client)=>{client.serverId=()=>undefined;stored(w,['server-two','token']);}});await unknown.Prefs.load();
 assert.equal(link(unknown).disabled,true,'until the client knows its server, any stored session could be this one');
 const broken=await runtime(t,{initialUser:null,beforeRun:w=>w.localStorage.setItem('jellyfin_credentials','{broken')});await broken.Prefs.load();
 assert.equal(link(broken).disabled,false,'an unreadable record holds no session');
 const empty=await runtime(t,{initialUser:null,beforeRun:w=>w.localStorage.setItem('jellyfin_credentials','{"Servers":null}')});await empty.Prefs.load();
 assert.equal(link(empty).disabled,false);
});

for(const [name,className,id] of [['the sign-in page',...LOGIN],['Select Server','page standalonePage mainAnimatedPage','selectServerPage'],['Add Server','page standalonePage mainAnimatedPage'],['Forgot Password','page standalonePage forgotPasswordPage mainAnimatedPage','forgotPasswordPage']])test('a stored session that sent the visitor to '+name+' has the signed-out defaults, and moving on keeps them',async t=>{
 const f=await runtime(t,{initialUser:null,beforeRun:w=>stored(w,['server','stale'])});await f.Prefs.load();
 assert.equal(link(f).disabled,true);
 f.w.location.hash='#/login';show(f,nativePage(f,className,id));
 assert.equal(link(f).disabled,false,'Jellyfin rejected the token or signed the person out, and shows a signed-out page');assert.equal(look(f),'');
 f.w.location.hash='#/no-such-page';transition(f);show(f,nativePage(f,'mainAnimatedPage libraryPage','fallbackPage'));
 assert.equal(link(f).disabled,false,'the dead-link page keeps them');
 f.w.location.hash='#/addserver';transition(f);show(f,nativePage(f,'page standalonePage mainAnimatedPage'));
 assert.equal(link(f).disabled,false,'as does Add Server');
 f.setUser('viewer');transition(f);assert.equal(link(f).disabled,true,'signing in ends them');await f.flush();
});

test('a connection error is not a signed-out page: it says nothing about who is signed in',async t=>{
 const f=await runtime(t,{initialUser:null,beforeRun:w=>stored(w,['server','token'])});await f.Prefs.load();
 show(f,nativePage(f,'mainAnimatedPage standalonePage','connectionErrorPage'));
 assert.equal(link(f).disabled,true);
 f.document.dispatchEvent(new f.w.Event('viewshow'));
 assert.equal(f.w.__velvetfinThemeGate.signedOutPage(),false,'a view event from the document is not a page');
});

test('a dead link reached before any signed-out page is not one: the stored session still decides',async t=>{
 const f=await runtime(t,{initialUser:null,beforeRun:w=>stored(w,['server','token'])});await f.Prefs.load();
 f.w.location.hash='#/no-such-page';transition(f);show(f,nativePage(f,'mainAnimatedPage libraryPage','fallbackPage'));
 assert.equal(link(f).disabled,true);
});

test('boot ignores arbitrary cached token maps and derives known tokens from validated Look',async t=>{
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}:undefined});
 const data=JSON.parse(f.w.localStorage.getItem(key()));data.appearance.tokens={'--mq-accent-rgb':'255 0 0','--mq-blur':'99999px','--mq-arbitrary':'oops'};
 const current=boot(t,{cache:JSON.stringify(data)});assert.equal(look(current),'10 132 255');assert.equal(current.document.documentElement.style.getPropertyValue('--mq-arbitrary'),'');
 data.values.look={accent:'url(evil)'};const invalid=boot(t,{cache:JSON.stringify(data)});assert.equal(link(invalid).disabled,true);assert.equal(look(invalid),'');
});

test('boot same-owner cache replacement retires first-paint authority synchronously',async t=>{
 const f=await runtime(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{theme:'on',look:JSON.stringify(accent)}}:undefined});
 const current=boot(t,{cache:f.w.localStorage.getItem(key())});assert.equal(link(current).disabled,false);current.w.localStorage.setItem(key(),record('off'));current.w.dispatchEvent(new current.w.StorageEvent('storage',{key:key(),storageArea:current.w.localStorage}));assert.equal(link(current).disabled,true);assert.equal(look(current),'');
});

for(const route of ['#/login'])for(const blocked of [false,true])test('boot '+route+' dashboard defaults do not depend on historical caches or usable storage: '+blocked,t=>{
 const f=boot(t,{uid:null,route,blocked,cache:'{broken',legacy:{'velvetfin:theme:null':'off','velvetfin:look:null':'{"--mq-accent-rgb":"255 0 0"}'}});
 assert.equal(link(f).disabled,false);assert.equal(look(f),'');f.w.location.hash='#/home';transition(f);assert.equal(link(f).disabled,true,'dashboard authority is limited to the explicit signed-out routes');
});

test('boot and runtime call the same bundled appearance calculations',()=>{
 const fixture=require('../../tools/source-fixture.cjs');
 const {appearanceBindings}=require('../../tools/focus_contrast_cases.cjs');
 // Stryker assigns different guard IDs to each entrypoint's copy of the shared code.
 const inputs=['boot.js','velvetfin.js'].map(file=>appearanceBindings(selected.structureSource(file)));
 for(const name of ['appearanceStamp','appearanceTokens']){
  const declarations=inputs.map(({bindings,outer,initializer})=>{
   assert(initializer,'expected a bundled entrypoint');
   const matches=outer.body.filter(node=>node.type==='FunctionDeclaration'&&node.id?.name===name);
   assert.equal(matches.length,1,name+' must come from the bundled module');
   assert.equal(bindings.get(name).path.node,matches[0],name+' must be called by the entrypoint');
   return matches[0];
  });
  assert.deepEqual(fixture.executableShape(declarations[0]),fixture.executableShape(declarations[1]),name+' must match in both bundles');
 }
});

test('boot appearance lookup requires the live gate and shared injected settings',()=>{
 const {appearanceBindings}=require('../../tools/focus_contrast_cases.cjs');
 const source=selected.structureSource('boot.js');
 const call='installBootAppearance(themeGate, config);';
 const saved='installSavedAppearance(gate, config);';
 assert.equal(source.split(call).length,2);
 assert.equal(source.split(saved).length,2);
 assert.throws(()=>appearanceBindings(source.replace(call,'installBootAppearance(themeGate, {});')),/shared boot settings/);
 assert.throws(()=>appearanceBindings(source.replace(call,'installBootAppearance(null, config);')),/installed theme gate/);
 assert.throws(()=>appearanceBindings(source.replace(saved,'installSavedAppearance(gate, {});')),/shared boot settings/);
});

test('runtime appearance lookup rejects a shadowed Preferences factory',()=>{
 const source=sourceFor('velvetfin.js');
 const fixture=require('../../tools/source-fixture.cjs');
 const core=fixture.installedRuntimeCore(fixture.assetScope(source));
 assert(core,'expected the installed runtime core');
 const {appearanceBindings}=require('../../tools/focus_contrast_cases.cjs');
 // Keep the validated coverage marker first in a guarded fallback block.
 const offset=core.block.body[core.block===core.definition.body?0:1].start;
 const shadowed=source.slice(0,offset)+'\nfunction createPreferenceRuntime() {}\n'+source.slice(offset);
 assert.throws(()=>appearanceBindings(shadowed),/Missing or mutable preference runtime binding/);
});

// V3 native lifecycle regression: run both actual entrypoints. No preference
// method is invoked by this test; native route/view entry owns reconciliation.
for(const entry of ['route','view'])test('actual boot to runtime establishes signed-out login defaults after initial #/ via '+entry,async t=>{
 const read=later();
 const f=await runtime(t,{initialUser:null,beforeRun:w=>{
  w.location.hash='#/';
  w.localStorage.setItem('velvetfin:theme:null','off');
  w.localStorage.setItem('velvetfin:look:null','{"--mq-accent-rgb":"255 0 0"}');
  w.eval(bootScript());
 },response:route=>route==='DisplayPreferences/velvetfin'?read.promise:undefined});
 assert.equal(link(f).disabled,false,'the redirect a signed-out visitor starts on has the dashboard defaults');
 assert.equal(look(f),'');
 f.w.location.hash='#/login';
 if(entry==='route')transition(f);
 else{
  const page=f.document.createElement('main');page.id='loginPage';f.document.body.append(page);
  page.dispatchEvent(new f.w.Event('viewbeforeshow',{bubbles:true}));
  page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 }
 assert.equal(link(f).disabled,false,'normal native entry must establish dashboard defaults synchronously');
 assert.equal(look(f),'');
 assert.equal(f.w.localStorage.getItem('velvetfin:theme:null'),'off');
 assert.equal(f.w.localStorage.getItem('velvetfin:look:null'),'{"--mq-accent-rgb":"255 0 0"}');
 f.setUser('viewer');f.w.location.hash='#/home';transition(f);
 assert.equal(link(f).disabled,true,'sign-in retires dashboard authority before preferences are confirmed');
 assert.equal(look(f),'');await f.flush();assert.equal(link(f).disabled,true);
 read.resolve({CustomPrefs:{theme:'off'}});await f.flush();assert.equal(link(f).disabled,true);assert.equal(look(f),'');
});

for(const blocker of ['metadata','player','administrator'])test('native login entry reconciles promptly with '+blocker,async t=>{
 const f=await runtime(t,{initialUser:null,config:{theme:blocker!=='administrator'},beforeRun:w=>{w.location.hash='#/';w.eval(bootScript());}});
 let blocking;
 if(blocker==='metadata'){blocking=f.document.createElement('div');blocking.className='dialogContainer';blocking.innerHTML='<form class="editItemMetadataForm editMetadataForm"></form>';f.document.body.append(blocking);}
 if(blocker==='player'){blocking=f.document.createElement('div');blocking.className='videoPlayerContainer';blocking.innerHTML='<video src="movie.mp4"></video>';f.document.body.append(blocking);}
 f.w.location.hash='#/login';const page=f.document.createElement('main');page.id='loginPage';f.document.body.append(page);page.dispatchEvent(new f.w.Event('viewbeforeshow',{bubbles:true}));
 assert.equal(link(f).disabled,blocker==='administrator','only administrator opt-out blocks the signed-out defaults');assert.equal(look(f),'');
 if(blocking){blocking.remove();page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));assert.equal(link(f).disabled,false,'removing the blocker allows the already reconciled dashboard authority on the next native event');}
});

test('Prefs storage event retires the same mutable runtime owner',async t=>{
 const f=await runtime(t),owner=f.Prefs,old=owner.scope(),calls=[];
 const invalidate=owner.invalidateOwner;
 owner.invalidateOwner=function(){calls.push(this);return invalidate.call(this);};
 const newRecord={CustomPrefs:{theme:'off'}};
 f.client.getJSON=async()=>newRecord;
 const key=owner.localKey(old);
 f.w.dispatchEvent(new f.w.StorageEvent('storage',{key,storageArea:f.w.localStorage}));
 assert.deepEqual(calls,[owner]);
 assert(!owner.sessionLifetime.isActive(old));
 await f.flush();
 assert.equal(owner.values.theme,'off');
});
