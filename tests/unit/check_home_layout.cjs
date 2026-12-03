'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
async function setup(t){const f=await runtime(t,{home:true,config:{rows:['continue','recent','latestMovies']}});f.Home.cache=null;return f;}
test('a persistently failing row retries on its own backoff without rebuilding home',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['continue']}});f.Home.cache=null;let calls=0,refreshes=0;f.Data.continueWatching=async()=>{calls++;throw Error('offline');};f.Home.refreshAll=()=>{refreshes++;};
 await f.Home.render(f.Home.root);await f.flush();assert.equal(calls,1);assert(f.Home.root.querySelector('[data-row="continue"].mqh-load-error'));
 for(const delay of [30000,120000,600000,150000]){await f.advance(delay);await f.flush();}
 assert.equal(calls,4,'initial request plus three row retries over 15 minutes');assert.equal(refreshes,0,'a row error must not rebuild home');
});
test('a failed row can recover in place and stale retries do not load after account change',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['continue']}});f.Home.cache=null;let calls=0;f.Data.continueWatching=async()=>{if(++calls===1)throw Error('offline');return f.movies.slice(0,3);};
 await f.Home.render(f.Home.root);await f.flush();const hero=f.Home.hero.node;await f.advance(30000);await f.flush();assert.equal(calls,2);assert.equal(f.Home.hero.node,hero);assert(f.Home.root.querySelector('[data-row="continue"] .mqh-card[data-id]'));
 f.Home.cache=null;f.Data.continueWatching=async()=>{calls++;throw Error('offline');};await f.Home.render(f.Home.root);await f.flush();const before=calls;f.setUser('other');await f.advance(30000);await f.flush();assert.equal(calls,before);
});
for(const surface of ['page','tab'])test('M-4 failed Home rows defer their read until the retained native '+surface+' returns',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']}});
 const page=f.document.querySelector('#indexPage'),root=f.Home.root;
 const hidden=surface==='page'?page:root.parentElement;
 let reads=0;
 f.Data.latest=async()=>{if(++reads===1)throw Error('offline');return f.movies.slice(0,4);};
 f.Home.cache=null;
 await f.Home.render(root);await f.flush();
 const hero=f.Home.hero.node;
 assert.equal(reads,1);assert(root.querySelector('[data-row="latestMovies"].mqh-load-error'));
 const tabHeader=f.el('div',{class:'headerTabs'},f.el('div',{is:'emby-tabs'}));
 f.document.body.append(tabHeader);
 const returnToHome=async()=>{
  hidden.hidden=false;
  if(surface==='tab')tabHeader.firstElementChild.dispatchEvent(new f.w.CustomEvent('tabchange',{detail:{selectedTabIndex:0}}));
  else await f.Home.show(page);
  await f.flush();
 };
 hidden.hidden=true;
 if(surface==='page')f.Home.hide();
 await f.advance(29999);
 if(surface==='tab'){
  await returnToHome();
  assert.equal(reads,1,'returning before the deadline cannot shorten the row backoff');
  hidden.hidden=true;
 }
 await f.advance(1);await f.flush();
 assert(root.isConnected,'native navigation retains the old Home in the document');
 assert.equal(reads,1,'a row timeout cannot send a request from hidden Home');
 await f.advance(1000);await f.flush();
 await returnToHome();
 assert.equal(reads,2,'returning Home resumes the due row only once');
 assert.equal(f.Home.root,root);assert.equal(f.Home.hero.node,hero);
 assert.equal(root.querySelectorAll('[data-row="latestMovies"] .mqh-card[data-id]').length,4);
 await returnToHome();assert.equal(reads,2);
});
test('T-RACE-9 failed Latest Movies parent reads recover cards and See all without caching an empty feed',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']}});
 const parent='11111111111111111111111111111111',hidden='22222222222222222222222222222222';
 const views=[{Id:parent,CollectionType:'movies'},{Id:hidden,CollectionType:'movies'}];
 f.Visibility.ready=async()=>{};f.Visibility.settingsKnown=()=>true;f.Visibility.hidden=()=>[hidden];
 Object.assign(f.Visibility,{views,viewsAt:f.w.Date.now(),viewsGeneration:1,viewsFor:'viewer',viewsOwner:f.client,viewsServer:'server',index:new f.w.Set(),builtAt:f.w.Date.now()});
 f.Visibility.unknown.clear();f.Visibility.visibleLibsFor=async()=>[views[0]];
 const original=f.client.getJSON;let failed=true,reads=0,refreshes=0;
 f.client.getJSON=async url=>{
  const q=new URL(url).searchParams;
  if(q.get('ParentId')===parent&&q.get('IncludeItemTypes')==='Movie'&&q.get('SortBy')==='DateCreated,SortName'&&q.get('Limit')==='24'){
   reads++;if(failed)throw Error('visible movie library unavailable');return{Items:f.movies.slice(0,4),TotalRecordCount:4};
  }
  return original(url);
 };
 f.Home.cache=null;f.Home.refreshAll=()=>{refreshes++;};
 await f.Home.render(f.Home.root);await f.flush();
 const root=f.Home.root,hero=f.Home.hero.node,cache=f.Home.cache;
 assert.equal(reads,1,'the real latest loader reached the failing visible parent');
 assert(root.querySelector('[data-row="latestMovies"].mqh-load-error'),'failed reads remain retryable in the mounted row');
 assert.equal(Object.hasOwn(cache.rows,'latestMovies'),false,'a failed read cannot cache an empty success');
 assert.equal(Object.hasOwn(cache.pending,'latestMovies'),false,'the failed writer is cleared');
 failed=false;await f.advance(29999);await f.flush();assert.equal(reads,1,'the existing backoff is retained');
 await f.advance(1);await f.flush();
 assert.equal(reads,2);assert.equal(f.Home.root,root);assert.equal(f.Home.hero.node,hero);assert.equal(f.Home.cache,cache);
 assert.equal(root.querySelectorAll('[data-row="latestMovies"] .mqh-card[data-id]').length,4);
 assert(root.querySelector('[data-row="latestMovies"] .mqh-more'),'See all returns with the recovered row');
 assert(!root.querySelector('[data-row="latestMovies"].mqh-load-error'));assert.equal(cache.rows.latestMovies.length,4);
 assert.equal(f.w.Date.now()-cache.at,30000,'recovery happens before the five-minute cache lifetime');assert.equal(refreshes,0);
});

test('replacing or unmounting home cancels pending row retry timers',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['continue']}});f.Home.cache=null;f.Data.continueWatching=async()=>{throw Error('offline');};
 const retryTimer=()=>{const pending=[...f.timers].filter(([,task])=>task.at===f.w.Date.now()+30000);assert.equal(pending.length,1);return pending[0][0];};
 await f.Home.render(f.Home.root);await f.flush();assert.equal(f.Home.retryTimers.size,1);const old=retryTimer();
 await f.Home.render(f.Home.root);await f.flush();assert(!f.timers.has(old),'render replacement must cancel the retired timer');assert.equal(f.Home.retryTimers.size,1);const current=retryTimer();
 f.Home.unmount(f.Home.root.parentElement);assert.equal(f.Home.retryTimers.size,0);assert(!f.timers.has(current),'unmount must cancel the pending timer');
});
test('clearing Home retries also retires a dequeued retry on a retained row',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['continue']}});
 const row=f.Home.root.querySelector('[data-row="continue"]');
 assert(row?.isConnected);
 let reads=0;
 const existing=new Set(f.timers.keys());
 f.Home.rowError(row,Error('offline'),()=>{reads++;},()=>true);
 const pending=[...f.timers].filter(([id,task])=>!existing.has(id)&&task.at===f.w.Date.now()+30000);
 assert.equal(pending.length,1);
 const [[timer,task]]=pending;
 f.Home.clearRowRetries();
 assert(!f.timers.has(timer));
 assert(row.isConnected,'the page can retain the old placeholder during refresh');
 task.fn();
 assert.equal(reads,0,'the retired retry cannot start a read');
});
test('Featured and genre-list failures recover in place after their retry',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['genres']}});f.Home.cache=null;let heroes=0,genres=0;f.Data.hero=async()=>{if(++heroes===1)throw Error('offline');return f.movies.slice(0,2);};f.Data.genreList=async()=>{if(++genres===1)throw Error('offline');return ['Drama'];};f.Data.genre=async()=>f.movies.slice(0,8);
 await f.Home.render(f.Home.root);await f.flush();assert(f.Home.hero.node.classList.contains('mqh-load-error'));assert(f.Home.root.querySelector('.mqh-slot.mqh-load-error'));
 await f.advance(30000);await f.flush();assert.equal(heroes,2);assert.equal(genres,2);assert(f.Home.hero.node.querySelector('.mqh-slide'));assert(!f.Home.root.querySelector('.mqh-slot.mqh-load-error'));
});
test('live refresh does not retain a row returned by an invalidated scan',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['continue']}}),previous=f.Home.cache.rows.continue;f.Data.continueWatching=async()=>{throw new f.VisibilityChangedError();};f.Home.refreshLive('continue');await f.flush();assert.equal(f.Home.cache.rows.continue,previous);
});
test('cold-home commits leading empty rows with the first completed nonempty row, preserving order',async t=>{
 const f=await setup(t),first=gate(),last=gate();f.Data.continueWatching=()=>first.promise;f.Data.recent=async()=>[];f.Data.latest=()=>last.promise;
 await f.Home.render(f.Home.root);await f.flush();
 assert(f.Home.root.querySelector('[data-row="recent"].mqh-skel'),'resolved empty row remains until a real replacement is ready');
 last.resolve(f.movies.slice(0,4));await f.flush();
 assert(!f.Home.root.querySelector('[data-row="latestMovies"] [data-id]'),'later result waits for the preceding row');
 first.resolve([]);await f.flush();
 assert.deepEqual(Array.from(f.Home.root.querySelectorAll('.mqh-row:not([hidden])'),n=>n.dataset.row),['latestMovies']);
 assert(f.Home.root.querySelector('[data-row="continue"].mqh-row--empty[hidden]'));
 assert.equal(f.Home.root.querySelectorAll('[data-row="latestMovies"] .mqh-card[data-id]').length,4);
});
test('cold-home shows an ordered first-row failure immediately and still fills later rows',async t=>{
 const f=await setup(t),pending=gate();f.Data.continueWatching=async()=>{throw Error('offline');};f.Data.recent=()=>pending.promise;f.Data.latest=async()=>f.movies.slice(0,3);
 await f.Home.render(f.Home.root);await f.flush();assert(f.Home.root.querySelector('[data-row="continue"].mqh-load-error'));
 assert(f.Home.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'),'first visible error must not block later feeds');
 pending.resolve([]);await f.flush();f.Data.continueWatching=async()=>[];f.Data.recent=async()=>[];f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();assert(!f.Home.root.querySelector('.mqh-load-error'));assert(f.Home.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});
for(const stop of ['actor','render'])test('cold-home queued commits reject obsolete '+stop+' continuations',async t=>{
 const f=await setup(t),pending=gate();f.Data.continueWatching=()=>pending.promise;f.Data.recent=async()=>[];f.Data.latest=async()=>f.movies.slice(0,3);
 await f.Home.render(f.Home.root);await f.flush();const root=f.Home.root;
 assert(!root.querySelector('[data-row="latestMovies"] [data-id]'));
 if(stop==='actor')f.setUser('other');else if(stop==='render')f.Home.renderSeq++;
 const before=root.innerHTML;pending.resolve([]);await f.flush();assert.equal(root.innerHTML,before);
});
// A custom first feed can expand into several independently loaded rows.
test('cold-home preserves concurrent IO-driven genre requests and their configured order',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['genres','latestMovies']}}),first=gate(),second=gate(),lower=gate(),calls=[];
 f.Home.cache=null;f.Data.genreList=async()=>['Empty','Populated'];f.Data.genre=name=>{calls.push(name);return name==='Empty'?first.promise:second.promise;};f.Data.latest=()=>lower.promise;
 await f.Home.render(f.Home.root);await f.flush();
 assert.deepEqual(calls,['Empty','Populated'],'a pending first genre must not serialize later visible genre requests');
 assert.deepEqual(Array.from(f.Home.root.querySelectorAll('.mqh-slot .mqh-row'),n=>n.dataset.row),['genre:Empty','genre:Populated']);
 second.resolve(f.movies.slice(0,8));await f.flush();assert.equal(f.Home.root.querySelectorAll('[data-row="genre:Populated"] .mqh-card[data-id]').length,8);
 assert(f.Home.root.querySelector('[data-row="genre:Empty"].mqh-skel'),'a later genre may paint while the first one is still pending');
 first.resolve([]);await f.flush();assert.equal(f.Home.root.querySelector('.mqh-row').dataset.row,'genre:Populated');
 lower.resolve(f.movies.slice(0,3));await f.flush();assert(f.Home.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});
test('cold-home removes wholly empty feeds without waiting forever or dispatching duplicate row loads',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['services','decades','genres']}});f.Home.cache=null;
 f.Services.groups=async()=>[];f.Data.genreList=async()=>[];const calls=[];f.Data.decade=async decade=>{calls.push(decade);return[];};
 await f.Home.render(f.Home.root);await f.flush();assert.equal(f.Home.root.querySelectorAll('.mqh-row').length,0);assert(calls.length>0);assert.equal(new Set(calls).size,calls.length);
});
test('cold-home commits a qualifying first service row and leaves an unresolved later feed independent',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['services','latestMovies'],serviceStyle:'rows'}}),later=gate();f.Home.cache=null;
 f.Services.groups=async()=>[{key:'netflix',name:'Netflix',shows:f.series.slice(0,4)}];f.Data.latest=()=>later.promise;
 await f.Home.render(f.Home.root);await f.flush();assert(f.Home.root.querySelector('[data-row="svc-netflix"] .mqh-card[data-id]'));
 later.resolve([]);await f.flush();assert(!f.Home.root.querySelector('[data-row="latestMovies"]'));
});

test('cold-home rechecks ownership between synchronous ordered DOM commits',async t=>{
 const f=await setup(t),pending=gate();f.Data.continueWatching=()=>pending.promise;f.Data.recent=async()=>f.movies.slice(0,3);f.Data.latest=async()=>f.movies.slice(0,4);
 await f.Home.render(f.Home.root);await f.flush();
 const fill=f.Home.fill;f.Home.fill=function(placeholder,key,def,result){fill.call(this,placeholder,key,def,result);if(key==='continue')f.setUser('other');};
 pending.resolve([]);await f.flush();
 assert(f.Home.root.querySelector('[data-row="continue"].mqh-row--empty[hidden]'));
 assert(f.Home.root.querySelector('[data-row="recent"].mqh-skel'),'native DOM callback account changes cancel the rest of the same commit');
 assert(f.Home.root.querySelector('[data-row="latestMovies"].mqh-skel'),'recursive flushing also stops for the obsolete actor');
 assert.equal(f.Home.root.querySelectorAll('.mqh-row .mqh-card[data-id]').length,0);
});
test('cold-home starts its first row without dispatching unrelated offscreen feeds',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','latestMovies']}}),first=gate();f.Home.cache=null;let firstCalls=0,laterCalls=0;
 f.Data.continueWatching=()=>{firstCalls++;return first.promise;};f.Data.latest=async()=>{laterCalls++;return f.movies.slice(0,3);};
 await f.Home.render(f.Home.root);await f.flush();assert.equal(firstCalls,1);assert.equal(laterCalls,0);
 first.resolve(f.movies.slice(0,3));await f.flush();assert(f.Home.root.querySelector('[data-row="continue"] .mqh-card[data-id]'));assert.equal(laterCalls,0,'first content must not start lower feeds while the hero is still loading');
 const pending=f.Home.root.querySelector('[data-row="latestMovies"]');
 assert(f.Lazy.io.nodes.has(pending));
 assert(Array.from(f.Lazy.io.nodes).every(node=>node.isConnected),'starting a leading row must not leave its replaced skeleton observed');
 f.Lazy.io.fn([{target:pending,isIntersecting:true}],f.Lazy.io);await f.flush();assert.equal(laterCalls,1);assert(f.Home.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});

test('cold-home still renders independent feeds without IntersectionObserver support',async t=>{
 const f=await setup(t);delete f.w.IntersectionObserver;f.Home.cache=null;
 f.Data.continueWatching=async()=>[];f.Data.recent=async()=>[];f.Data.latest=async()=>f.movies.slice(0,3);
 await f.Home.render(f.Home.root);await f.flush();
 assert.equal(f.Lazy.io,null);assert.equal(f.Home.root.querySelectorAll('.mqh-row:not([hidden])').length,1);assert(f.Home.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});
