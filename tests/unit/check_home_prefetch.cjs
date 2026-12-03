'use strict';
// Run from repository root with VELVETFIN_TEST_JS pointing at original or proposed
// source. dom_runtime instruments that actual source; no copied implementation.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const views=ids=>({Items:ids.map(Id=>({Id,CollectionType:'movies'}))});
async function setup(t,reply){
 let armed=false,events;const f=await runtime(t,{home:true,autoIntersect:false,response:(route,q)=>armed?reply(route,q):undefined});
 const page=f.document.querySelector('#indexPage');f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Home.hero=null;
 f.Visibility.reset();f.PrivateSettings.loadedFor=null;f.PrivateSettings.loadedScope=null;f.PrivateSettings.activeScope=null;f.PrivateSettings.loading=null;f.PrivateSettings.failedAt=0;
 f.client.subscribe=(_names,callback)=>{events=callback;return ()=>{};};armed=true;f.requests.length=0;
 const prefs=gate();f.Prefs.load=()=>prefs.promise;
 return {f,page,prefs,changed:()=>events?.(),subscribed:()=>typeof events==='function'};
}

// proves: VF-0483
test('pending preferences avoid speculative views during native Home requests and defer geometry',async t=>{
 const held=gate(),x=await setup(t,(route)=>route==='UserViews'?held.promise:undefined),{f,page,prefs}=x;let reads=0;
 Object.defineProperty(page,'offsetParent',{configurable:true,get(){reads++;return this.classList.contains('hide')?null:this.parentElement;}});
 const native=f.client.getJSON(f.client.getUrl('UserViews',{userId:'viewer'}));
 const pending=f.Home.show(page);await f.flush();
 assert.equal(reads,0,'settings warmup must not force layout while preferences are pending');
 assert(x.subscribed(),'library subscription must precede visibility reads');
 assert.equal(f.requests.filter(r=>r.route==='UserViews').length,1,'only the already-pending Native-equivalent request may exist while preferences are pending');
 assert.equal(f.requests.filter(r=>r.route==='Velvetfin/Settings').length,1);
 assert.equal(page.querySelector('.mqh-root'),null,'no content before preferences');
 held.resolve(views(['public']));await native;page.classList.add('hide');prefs.resolve();await pending;await f.flush();
 assert(reads>0,'the post-preference visibility gate must still read actual geometry');
 assert.equal(page.querySelector('.mqh-root'),null,'a hidden page cannot mount or paint');
});

test('overlapping shows share scoped views and never read a hidden library',async t=>{
 const view=gate();
 const x=await setup(t,route=>{if(route==='UserViews')return view.promise;});
 const {f,page,prefs}=x;f.Prefs.values.libsHidden=['secreta','secretb'];
 const a=f.Home.show(page),b=f.Home.show(page);await f.flush();assert.equal(f.requests.filter(r=>r.route==='UserViews').length,0);
 prefs.resolve();await Promise.all([a,b]);await f.flush();assert.equal(f.requests.filter(r=>r.route==='UserViews').length,1);
 assert(f.Visibility.building,'the library list is pending');assert.equal(f.Home.cache,null,'render waits for the library list');
 view.resolve(views(['secreta','secretb','public']));await f.flush();
 assert.equal(f.requests.filter(r=>r.route==='UserViews').length,1,'overlapping visibility work shares the scoped result');
 assert.equal(f.requests.filter(r=>r.route==='Items'&&/^secret/.test(r.query.ParentId||'')).length,0,'a hidden library is never read');
 assert(f.Prefs.sessionLifetime.isActive(f.Visibility.indexScope),'the completed result belongs to the active actor');
});

test('LibraryChanged during a scoped views request discards stale views and retries for each invalidation',async t=>{
 const first=gate(),second=gate(),third=gate();let n=0;
 const x=await setup(t,route=>route==='UserViews'?[first,second,third][n++].promise:undefined);const {f,page,prefs}=x;
 const showing=f.Home.show(page);await f.flush();assert.equal(n,0);assert(x.subscribed());
 const consumer=f.Visibility.getViews();await f.flush();assert.equal(n,1);x.changed();first.resolve(views(['old']));await f.flush();assert.equal(n,2);
 x.changed();second.resolve(views(['also-old']));await f.flush();assert.equal(n,3);
 third.resolve(views(['current']));const result=await consumer;await f.flush();
 assert.deepEqual(Array.from(result,v=>v.Id),['current']);assert.deepEqual(Array.from(f.Visibility.views,v=>v.Id),['current']);
 page.classList.add('hide');prefs.resolve();await showing;
});

for(const change of ['user','signout','server','client'])test('old pending views cannot be adopted after '+change+' change',async t=>{
 const old=gate(),fresh=gate();let n=0;const x=await setup(t,route=>route==='UserViews'?[old,fresh][n++].promise:undefined),{f,page,prefs}=x;
 const showing=f.Home.show(page);await f.flush();assert.equal(n,0);const first=f.Visibility.getViews();await f.flush();assert.equal(n,1);
 if(change==='user')f.setUser('other');if(change==='signout')f.setUser(null);if(change==='server')f.client.serverId=()=> 'other-server';if(change==='client')f.w.ApiClient={...f.client};
 const next=change==='signout'?null:f.Visibility.getViews();await f.flush();if(next)assert.equal(n,2);
 old.resolve(views(['obsolete']));if(next)fresh.resolve(views(['new']));await first;await f.flush();
 if(next){assert.deepEqual(Array.from(await next,v=>v.Id),['new']);assert.deepEqual(Array.from(f.Visibility.views,v=>v.Id),['new']);}else assert(!f.Visibility.views||!f.Visibility.views.some(v=>v.Id==='obsolete'));
 prefs.resolve();await showing;assert.equal(page.querySelector('.mqh-root'),null,'old actor show must not mount');
});

test('rejected scoped views can be retried and a later normal read can recover',async t=>{
 const failed=gate();let n=0;const x=await setup(t,route=>route==='UserViews'?(++n===1?failed.promise:views(['recovered'])):undefined),{f,page,prefs}=x;
 const showing=f.Home.show(page);await f.flush();assert.equal(n,0);const initial=f.Visibility.getViews();const rejection=assert.rejects(initial,/controlled views failure/);await f.flush();assert.equal(n,1);failed.reject(Error('controlled views failure'));await rejection;await f.flush();
 const recovered=await f.Visibility.getViews();assert.deepEqual(Array.from(recovered,v=>v.Id),['recovered']);assert.equal(n,2);
 page.classList.add('hide');prefs.resolve();await showing;await f.flush();
});

// These cases use the real Prefs.load/readRecord and PrivateSettings.load paths.
// Only the HTTP boundary is controlled; no "confirmed" settings are injected.
for(const fault of ['preferences-reject','preferences-malformed','settings-reject','settings-malformed'])test('visibility reads cannot bypass '+fault+' and healthy current actor recovers',async t=>{
 let armed=false,healthy=false,f;
 const response=(route,q)=>{
  if(!armed)return;
  if(route==='DisplayPreferences/velvetfin'){
   if(!healthy&&fault==='preferences-reject')throw Error('controlled preferences failure');
   if(!healthy&&fault==='preferences-malformed')return {CustomPrefs:[]};
   return {CustomPrefs:{home:'on',libsCustom:'0',hero:'latest'}};
  }
  if(route==='Velvetfin/Settings'){
   if(!healthy&&fault==='settings-reject')throw Error('controlled settings failure');
   if(!healthy&&fault==='settings-malformed')return {defaultHidden:'invalid'};
   return {defaultHidden:['secreta','secretb'],textTitles:[],heroCollection:'',heroTag:''};
  }
  if(route==='UserViews')return views(['secreta','secretb','public']);
  if(route==='Items'&&q.get('ParentId')==='secreta')return {Items:[{Id:'privatea'}],TotalRecordCount:1};
  if(route==='Items'&&q.get('ParentId')==='secretb')return {Items:[{Id:'privateb'}],TotalRecordCount:1};
  // Parent-scoped server queries return only members of that library. Unscoped
  // resume/next-up and item queries still include both hidden titles, exercising
  // the real hidden-index filter rather than suppressing them at the fixture.
  const publicItem={...f.movies[2],Id:'publicitem',Name:'PUBLIC ITEM'};
  if(route==='Items'&&q.has('ParentId'))return q.get('ParentId')==='public'?{Items:[publicItem],TotalRecordCount:1}:{Items:[],TotalRecordCount:0};
  if(route==='Items'||route==='UserItems/Resume'||route==='Shows/NextUp')return {Items:[{...f.movies[0],Id:'privatea',Name:'FORBIDDEN PRIVATE A'},{...f.movies[1],Id:'privateb',Name:'FORBIDDEN PRIVATE B'},publicItem],TotalRecordCount:3};
 };
 f=await runtime(t,{home:true,autoIntersect:true,response});const page=f.document.querySelector('#indexPage');
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Home.hero=null;f.Visibility.reset();
 f.w.localStorage.clear();Object.assign(f.Prefs,{values:null,loadedFor:null,loadedScope:null,cachedFor:null,cachedScope:null,unconfirmed:true,loading:null});
 Object.assign(f.PrivateSettings,{loadedFor:null,loadedScope:null,activeScope:null,loading:null,failedAt:0,failedScope:null,defaultHidden:null});
 f.client.subscribe=()=>()=>{};armed=true;f.requests.length=0;
 await f.Home.show(page);await f.flush();
 assert(!f.Home.cache?.hero?.some(item=>item.Id==='privatea'||item.Id==='privateb'),'faulted privacy state must not create a private hero');
 assert(!page.textContent.includes('FORBIDDEN PRIVATE'),'unconfirmed privacy settings cannot paint forbidden titles');
 assert(!page.querySelector('[data-id="privatea"], [data-id="privateb"]'));
 assert(!f.Home.cache?.hero?.some(item=>item.Id==='privatea'||item.Id==='privateb'));
 healthy=true;f.PrivateSettings.failedAt=0;await f.Prefs.load(true);await f.PrivateSettings.load();
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;await f.Home.show(page);await f.flush();
 assert.equal(f.requests.filter(r=>r.route==='Items'&&/^secret/.test(r.query.ParentId||'')).length,0,'healthy settings never read a hidden library');
 assert(f.requests.some(r=>r.route==='Items'&&r.query.ParentId==='public'),'recovery must exercise the visible-library query');
 assert(page.textContent.includes('PUBLIC ITEM'),'healthy recovery must render visible content');
 assert(!page.textContent.includes('FORBIDDEN PRIVATE'));
 assert(f.Prefs.sessionLifetime.isActive(f.Visibility.indexScope),'the recovered result belongs to the active actor');
 const resumed=await f.Data.continueWatching();
 assert.deepEqual(Array.from(resumed,item=>item.Id),['publicitem'],'unscoped resume and next-up responses must filter both hidden titles');
});

// proves: VF-0465
for(const mode of ['tv','unsupported-home','nonhome','hidden-class','no-actor'])test('speculative reads are suppressed for '+mode,async t=>{
 const x=await setup(t,()=>undefined),{f,page,prefs}=x;let target=page;
 if(mode==='tv')f.document.documentElement.classList.add('layout-tv');
 if(mode==='unsupported-home')f.CFG.home=false;
 if(mode==='nonhome'){target=f.document.createElement('div');target.innerHTML='<div id="homeTab"></div>';f.document.body.append(target);}
 if(mode==='hidden-class')page.classList.add('hide');
 if(mode==='no-actor')f.setUser(null);
 const showing=f.Home.show(target);await f.flush();
 assert.equal(f.requests.filter(r=>r.route==='UserViews'||r.route==='Velvetfin/Settings').length,0);
 if(mode==='no-actor')page.classList.add('hide');
 prefs.resolve();await showing;await f.flush();assert.equal(target.querySelector('.mqh-root'),null);
});

test('confirmed home opt-out cannot read views, mount, or write',async t=>{
 let armed=false;const f=await runtime(t,{home:true,config:{userHomeOptOut:true},response:(route)=>{
  if(!armed)return;if(route==='DisplayPreferences/velvetfin')return {CustomPrefs:{home:'off'}};
  if(route==='Velvetfin/Settings')return {defaultHidden:[],textTitles:[],heroCollection:'',heroTag:''};
  if(route==='UserViews')return views(['public']);
 }});
 const page=f.document.querySelector('#indexPage');f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;f.Visibility.reset();f.w.localStorage.clear();
 Object.assign(f.Prefs,{values:null,loadedFor:null,loadedScope:null,cachedFor:null,cachedScope:null,unconfirmed:true,loading:null});
 Object.assign(f.PrivateSettings,{loadedFor:null,loadedScope:null,activeScope:null,loading:null,failedAt:0,failedScope:null,defaultHidden:null});
 f.client.subscribe=()=>()=>{};armed=true;f.requests.length=0;
 await f.Home.show(page);await f.flush();assert.equal(f.requests.filter(r=>r.route==='UserViews').length,0);
 assert.equal(page.querySelector('.mqh-root'),null);assert.equal(f.requests.filter(r=>r.route==='save').length,0);
});
