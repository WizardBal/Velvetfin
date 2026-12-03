const { within } = require('../../tools/test_support.cjs');
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

function retryAt(f, delay) {
 const timers=[...f.timers].filter(([,timer])=>timer.at===f.w.Date.now()+delay);
 assert.equal(timers.length,1,'one readiness retry at '+delay+' ms');
 return timers[0];
}

// proves: VF-0021, VF-0377
test('a short settings outage cannot leave the authenticated home empty after the server recovers',async t=>{
 let offline=true;
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']},response:route=>{if(route==='Velvetfin/Settings'&&offline)throw Error('short outage');}});
 const root=f.Home.root,href=f.w.location.href;
 await f.advance(500);offline=false;await f.advance(9500);await f.flush();
 assert.equal(f.w.location.href,href);assert.equal(f.Home.root,root);assert(root.isConnected);
 assert(f.Home.hero.items.length,'Hero must recover automatically in the same document');
 assert(root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'),'A successful settings read must refill the home rather than reuse an empty cache');
});

// proves: VF-0021, VF-0377
test('two brief startup settings failures recover the same home within ten seconds without a navigation',async t=>{
 let calls=0;
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']},response:route=>{if(route==='Velvetfin/Settings'&&++calls<=2)throw Error('brief startup outage');}});
 const root=f.Home.root,href=f.w.location.href;
 assert.equal(calls,1);assert.equal(f.PrivateSettings.defaultHidden,null);assert(!f.requests.some(row=>row.route==='Items'));
 await f.advance(999);await f.flush();assert.equal(calls,1,'Concurrent row loaders must share the failed read throttle');
 await f.advance(1);await f.flush();assert.equal(calls,2);assert.equal(f.PrivateSettings.defaultHidden,null);
 await f.advance(2000);await f.flush();
 assert.equal(calls,3);assert.equal(f.w.location.href,href);assert.equal(f.Home.root,root);assert(root.isConnected);
 assert(f.Home.hero.items.length);assert(root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
 assert(!root.querySelector('.mqh-load-error'));assert(!Object.values(f.Home.cache.rows).some(value=>Array.isArray(value)&&!value.length));
});

// proves: VF-0021, VF-0032
test('startup settings retry stays bounded while hidden-library recovery retains its slower backoff',async t=>{
 let offline=true,calls=0;
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']},response:route=>{if(route==='Velvetfin/Settings'){calls++;if(offline)throw Error('still offline');}}});
 for(const gap of [1000,2000,4000]){const previous=calls;await f.advance(gap);await f.flush();assert.equal(calls,previous+1);assert(!f.requests.some(row=>row.route==='Items'));}
 const previous=calls;await f.advance(29999);await f.flush();assert.equal(calls,previous);offline=false;await f.advance(1);await f.flush();assert.equal(calls,previous+1);assert(f.Home.hero.items.length);
 f.Visibility.unknown.add('hidden-library');f.Visibility.retry();retryAt(f,30000);
});

// proves: VF-0021, VF-0024
test('confirming personal visibility replaces a pending startup retry with the library backoff',async t=>{
 const f=await runtime(t,{home:true,response:route=>{if(route==='Velvetfin/Settings')throw Error('offline');}});
 const [previous]=retryAt(f,1000);
 f.Prefs.values.libsHidden=[];f.Visibility.unknown.add('unavailable-index');f.Visibility.retry();
 assert(!f.timers.has(previous));const [replacement]=retryAt(f,30000);
 f.Visibility.reset();assert.equal(f.Visibility.retryStartup,null);assert.equal(f.Visibility.retryJob,null);
 assert(!f.timers.has(replacement));
});

test('M-4 a queued startup retry cannot run after the library backoff takes ownership',async t=>{
 let offline=true;
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']},response:route=>{
  if(route==='Velvetfin/Settings'&&offline)throw Error('startup settings unavailable');
 }});
 const settingsReads=()=>f.requests.filter(request=>request.route==='Velvetfin/Settings').length;
 assert.equal(settingsReads(),1);
 const [retired,wake]=retryAt(f,1000);
 await f.advance(500);
 f.Prefs.values.libsHidden=[];
 f.Visibility.retry();
 assert.equal(f.timers.has(retired),false);
 retryAt(f,30000);
 offline=false;
 const before=settingsReads();
 await f.advance(500);
 wake.fn();await f.flush();
 assert.equal(settingsReads(),before,'an already queued startup callback cannot start a Settings read');
 await f.advance(29499);await f.flush();
 assert.equal(settingsReads(),before);
 await f.advance(1);await f.flush();
 assert.equal(settingsReads(),before+1,'the active library backoff still starts once at its own deadline');
 assert(f.Home.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});

// proves: VF-0021, VF-0032
test('successful in-flight startup recovery retires a replacement library timer exactly once',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']},response:route=>{if(route==='Velvetfin/Settings')throw Error('initial outage');}});
 let resolveSettings,entered;const pending=new Promise(resolve=>resolveSettings=resolve),started=new Promise(resolve=>entered=resolve),get=f.client.getJSON;
 f.client.getJSON=url=>{if(new URL(url).pathname.endsWith('/Velvetfin/Settings')){entered();return pending;}return get(url);};
 let refreshes=0;const refresh=f.Home.refreshAll.bind(f.Home);f.Home.refreshAll=()=>{refreshes++;return refresh();};
 const advancing=f.advance(1000);await within(started, 10000, 'Waiting for started in check_startup_retry_window.cjs');
 f.Prefs.values.libsHidden=[];f.Visibility.retry();const [replacement]=retryAt(f,30000);
 resolveSettings({defaultHidden:[]});await advancing;await f.flush();
 assert.equal(f.Visibility.retryJob===null,true,'successful recovery clears the replacement retry owner');
 assert(!f.timers.has(replacement));assert.equal(refreshes,1);
 await f.advance(30000);await f.flush();assert.equal(refreshes,1,'Recovery must not leave a second delayed rebuild');
});

// proves: VF-0021, VF-0032
test('overlapping phase callbacks sharing a slow settings read complete one recovery',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']},response:route=>{if(route==='Velvetfin/Settings')throw Error('initial outage');}});
 let resolveSettings,entered;const pending=new Promise(resolve=>resolveSettings=resolve),started=new Promise(resolve=>entered=resolve),get=f.client.getJSON;
 f.client.getJSON=url=>{if(new URL(url).pathname.endsWith('/Velvetfin/Settings')){entered();return pending;}return get(url);};
 let refreshes=0;const refresh=f.Home.refreshAll.bind(f.Home);f.Home.refreshAll=()=>{refreshes++;return refresh();};
 const startup=f.advance(1000);await within(started, 10000, 'Waiting for started in check_startup_retry_window.cjs');f.Prefs.values.libsHidden=[];f.Visibility.retry();
 const library=f.advance(30000);await Promise.resolve();resolveSettings({defaultHidden:[]});
 await Promise.all([startup,library]);await f.flush();assert.equal(refreshes,1);assert.equal(f.Visibility.retryJob,null);
});

async function coldViews(t) {
 let reads=0, complete;
 const held=new Promise(resolve=>{complete=resolve;});
 const views={Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'},{Id:'shows',Name:'Shows',CollectionType:'tvshows'}]};
 const f=await runtime(t,{home:true,config:{rows:['latestMovies','libraries']},response:route=>{
  if(route==='Velvetfin/Settings')return {defaultHidden:['shows']};
  if(route==='UserViews'){
   reads++;
   if(reads===1)throw Error('brief Views outage');
   if(reads===2)return held;
   return views;
  }
 }});
 let refreshes=0;const refresh=f.Home.refreshAll.bind(f.Home);f.Home.refreshAll=()=>{refreshes++;return refresh();};
 assert.equal(reads,2);assert(f.Visibility.unknown.has('*'));
 const [retry]=retryAt(f,30000),job=f.Visibility.retryJob;
 assert(job.pending);
 return {f,views,retry,job,complete,refreshes:()=>refreshes,reads:()=>reads};
}

test('a completed independent Views read resumes cold Home before its scheduled fallback',async t=>{
 const {f,views,retry,complete,refreshes,reads}=await coldViews(t);
 const root=f.Home.root,href=f.w.location.href;
 const visibleMedia=()=>root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]');
 assert(!visibleMedia());assert.equal(f.timers.get(retry).at-f.w.Date.now(),30000);
 assert(!f.requests.some(row=>row.route==='Items'));
 await f.advance(750);complete(views);await f.flush();
 assert.equal(reads(),2);
 assert.equal(f.w.location.href,href);assert.equal(f.Home.root,root);assert(root.isConnected);
 assert(root.querySelector('[data-row="libraries"] .mqh-card--library'));
 assert(visibleMedia(),'completed Views read must resume Home within the same document');
 assert(root.querySelector('.mqh-slide[data-id]'));assert.equal(f.Visibility.retryJob,null);assert(!f.timers.has(retry));
 assert(f.requests.filter(row=>row.route==='Items').every(row=>row.query.ParentId!=='shows'));
 await f.advance(29250);await f.flush();assert.equal(refreshes(),1);assert.equal(reads(),2);
});

test('a completed Views read cannot consume a failure from an older visibility revision',async t=>{
 const {f,views,retry,job,complete,refreshes,reads}=await coldViews(t);
 f.Visibility.viewsGeneration++;
 complete(views);await f.flush();
 assert.equal(reads(),3,'a response from the older generation requires a new Views read');
 assert.equal(f.Visibility.retryJob,job);assert(f.timers.has(retry));
 assert.equal(refreshes(),0);
 assert(f.Visibility.unknown.has('*'));
 assert(!f.Home.root.querySelector('.mqh-slide[data-id]'));
});

test('a completed Views read does not resume a retained Home hidden by native navigation',async t=>{
 const {f,views,retry,job,complete,refreshes,reads}=await coldViews(t);
 const root=f.Home.root;
 root.closest('#indexPage').classList.add('hide');
 f.w.history.replaceState(null,'','#/details?id=movie0');
 complete(views);
 await f.flush();

 assert.equal(reads(),2);
 assert.deepEqual(Array.from(f.Visibility.views,view=>view.Id),['movies','shows']);
 assert.equal(refreshes(),0);
 assert.equal(f.Visibility.retryJob,job);assert(f.timers.has(retry));
 assert(f.Visibility.unknown.has('*'),'the hidden Home still awaits normal readiness recovery');
 assert(!root.querySelector('.mqh-slide[data-id]'));
});

test('a completed Views read cannot resume Home using its previous hidden-library settings',async t=>{
 const {f,views,retry,job,complete,refreshes,reads}=await coldViews(t);
 const root=f.Home.root;
 f.Prefs.values.libsHidden=['movies','shows'];
 complete(views);
 await f.flush();

 assert.equal(reads(),2);
 assert.equal(refreshes(),0);
 assert.equal(f.Visibility.retryJob,job);assert(f.timers.has(retry));
 assert(f.Visibility.unknown.has('*'),'a successful list does not confirm the new hidden-library choices');
 assert(!root.querySelector('.mqh-slide[data-id]'));
});

test('an obsolete Views result cannot recover a new actor or publish its cache',async t=>{
 const {f,views,retry,job,complete,refreshes,reads}=await coldViews(t);
 f.setUser('other');
 complete(views);await f.flush();
 assert.equal(reads(),2);
 assert.equal(refreshes(),0);
 assert.equal(f.Visibility.retryJob,job);assert(f.timers.has(retry));
 assert.equal(f.Visibility.views,null);
 assert(!f.Home.root.querySelector('.mqh-slide[data-id]'));
});

test('a malformed Views response preserves the scheduled 30-second fallback',async t=>{
 const {f,retry,job,complete,refreshes,reads}=await coldViews(t);
 complete({Items:null});await f.flush();
 assert.equal(f.Visibility.views,null);assert.equal(f.Visibility.retryJob,job);assert(f.timers.has(retry));assert(f.Visibility.unknown.has('*'));
 await f.advance(29999);await f.flush();assert.equal(reads(),2);assert.equal(refreshes(),0);
 await f.advance(1);await f.flush();assert.equal(reads(),3);assert.equal(refreshes(),1);
 assert(f.Home.root.querySelector('.mqh-slide[data-id]'));
});
