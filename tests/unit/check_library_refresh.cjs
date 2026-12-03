const { within } = require('../../tools/test_support.cjs');
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

async function fixture(t) {
 let notify;
 const f=await runtime(t,{home:true,beforeRun:(_w,client)=>{
  client.subscribe=(_types,handler)=>{notify=handler;return()=>{};};
 }});
 f.Prefs.values.libsHidden=['private'];
 f.Visibility.reset();f.Visibility.watchClient();
 return {...f,notify:()=>notify()};
}

// The blocking status now appears only while the settings themselves are unknown (F-16).
const conceal=f=>{const known=f.Visibility.settingsKnown;f.Visibility.settingsKnown=()=>false;return()=>{f.Visibility.settingsKnown=known;};};

test('a focused Home card becomes an announced, keyboard-reachable refresh status',async t=>{
 const f=await fixture(t),card=f.Home.root.querySelector('.mqh-hit');assert(card);card.focus();conceal(f);
 f.notify();const status=f.Home.root.querySelector('[role="status"]');
 assert(status);assert.equal(status.textContent,'Refreshing library…');assert.equal(f.document.activeElement,status);
 assert(!f.Home.root.querySelector('.mqh-card'),'stale cards are removed');
 assert(f.Home.root.querySelector('button').textContent.includes('Retry'));
 const node=status.parentElement.parentElement;f.notify();assert.equal(f.Home.root.querySelector('.mqh-refresh'),node,'repeated notifications keep focus on the same status');
 assert.equal(f.document.activeElement,status);
});

test('a notification does not steal focus from the native header',async t=>{
 const f=await fixture(t),header=f.document.querySelector('.headerUserButton');header.focus();
 f.notify();assert.equal(f.document.activeElement,header);
});

test('refresh placeholder preserves the previously measured Home height',async t=>{
 const f=await fixture(t);f.Home.root.getBoundingClientRect=()=>({height:385.4,top:0,bottom:385.4,left:0,right:100,width:100});conceal(f);
 f.notify();assert.equal(f.Home.root.querySelector('.mqh-refresh').style.minHeight,'386px');
});

test('F-16 however often the library changes, a Home in use is never rebuilt',async t=>{
 const f=await fixture(t),hero=f.Home.hero,row=f.Home.root.querySelector('.mqh-row[data-row]'),card=f.Home.root.querySelector('.mqh-card[data-id]');
 assert(hero&&row&&card,'Home has a banner and titles on screen');
 let refreshes=0;const refreshAll=f.Home.refreshAll;f.Home.refreshAll=function(){refreshes++;return refreshAll.call(this);};
 for(let i=0;i<8;i++){f.notify();await f.advance(4000);}
 await f.advance(60000);await f.flush();
 assert.equal(refreshes,0,'a scan must never cost someone their place');
 assert.equal(f.Home.hero,hero,'Featured keeps running');assert.equal(row.isConnected,true);assert.equal(card.isConnected,true);
});

test('the See all refresh offers Back to Home without restoring stale cards',async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();assert(f.Browse.isOpen());
 f.w.history.replaceState({},'',f.w.location.href);f.notify();
 const back=Array.from(f.Home.root.querySelectorAll('button')).find(button=>button.textContent==='Back to Home');assert(back);
 let refreshes=0;f.Home.refreshAll=()=>refreshes++;back.click();
 assert.equal(f.Browse.urlKey(),null);assert.equal(refreshes,1);assert(!f.Home.root.querySelector('.mqh-card'));
});

test('Retry now starts a refresh immediately and cancels the pending coalesced one',async t=>{
 const f=await fixture(t);let refreshes=0;f.Home.refreshAll=()=>refreshes++;conceal(f);f.notify();
 const retry=Array.from(f.Home.root.querySelectorAll('button')).find(button=>button.textContent==='Retry now');assert(retry);retry.click();
 assert.equal(refreshes,1);await f.advance(5000);assert.equal(refreshes,1);
});

test('M-4 a replaced refresh banner cannot restart the current Home',async t=>{
 const f=await fixture(t),root=f.Home.root,known=conceal(f);
 f.notify();
 const retired=root.querySelector('.mqh-refresh-action');
 assert.equal(retired.textContent,'Retry now');
 known();await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();
 assert.equal(f.Home.root,root);assert(root.isConnected);assert(!retired.isConnected);
 conceal(f);f.notify();
 const current=root.querySelector('.mqh-refresh-action');
 assert.notEqual(current,retired);assert.equal(current.textContent,'Retry now');
 let refreshes=0;f.Home.refreshAll=()=>refreshes++;
 retired.click();
 assert.equal(refreshes,0,'the retired Retry must not cancel or start the replacement refresh');
 current.click();
 assert.equal(refreshes,1,'the connected Retry still starts its refresh');
});

test('M-4 a replaced refresh banner cannot finish an outstanding Back',async t=>{
 const f=await fixture(t),root=f.Home.root;
 f.Browse.open('latestMovies');await f.flush();assert(f.w.history.state.mqBrowse);
 f.notify();
 const back=Array.from(root.querySelectorAll('button')).find(button=>button.textContent==='Back to Home');
 f.w.history.back=()=>{};
 back.click();
 const pending=[...f.timers].find(([,timer])=>timer.at===f.w.Date.now()+700);
 assert(pending,'Back must be waiting for native history');
 const [handle,wake]=pending;
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();
 assert.equal(f.Home.root,root);assert(root.isConnected);assert(!back.isConnected);
 const route=f.w.location.href;
 let refreshes=0;f.Home.refreshAll=()=>refreshes++;
 wake.fn();
 assert.equal(f.w.location.href,route,'the old fallback must not rewrite the replacement address');
 assert.equal(refreshes,0,'the old fallback must not refresh its replacement');
 assert.equal(f.timers.has(handle),false,'replacing the banner clears the timeout');
});

test('Back to Home accepts one activation while browser history is pending',async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();assert(f.w.history.state.mqBrowse);f.notify();
 let backs=0,refreshes=0;f.w.history.back=()=>{backs++;};f.Home.refreshAll=()=>refreshes++;
 let queuedHistory;
 const add=f.w.addEventListener.bind(f.w);
 f.w.addEventListener=(type,listener,options)=>{if(type==='popstate')queuedHistory=listener;add(type,listener,options);};
 const back=Array.from(f.Home.root.querySelectorAll('button')).find(button=>button.textContent==='Back to Home');
 back.click();
 back.click();
 assert.equal(backs,1,'rapid activation cannot go back past Home');
 assert.equal([...f.timers.values()].filter(timer=>timer.at===f.w.Date.now()+700).length,1,'one history fallback is retained');
 assert.equal(refreshes,0);await f.advance(699);assert.equal(refreshes,0);
 await f.advance(1);assert.equal(refreshes,1);assert.equal(f.Browse.urlKey(),null);
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 assert.equal(refreshes,1,'late native history cannot refresh Home a second time');
 queuedHistory();assert.equal(refreshes,1,'a previously queued history callback cannot refresh a second time');
 assert.equal(f.Browse.urlKey(),null);
});

test('Back to Home completes once when browser history responds before its fallback',async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();assert(f.w.history.state.mqBrowse);f.notify();
 let refreshes=0;f.w.history.back=()=>{};f.Home.refreshAll=()=>refreshes++;
 const back=Array.from(f.Home.root.querySelectorAll('button')).find(button=>button.textContent==='Back to Home');back.click();
 const queued=[...f.timers.values()].find(timer=>timer.at===f.w.Date.now()+700);assert(queued);
 f.w.history.replaceState({},'','#/home');f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));assert.equal(refreshes,1);
 queued.fn();assert.equal(refreshes,1,'a fallback already queued by the browser cannot refresh Home again');
 await f.advance(700);assert.equal(refreshes,1);assert.equal(f.Browse.urlKey(),null);
});

test('M-4 retiring a Home releases its pending refresh Back listener and timeout',async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();assert(f.w.history.state.mqBrowse);f.notify();
 const root=f.Home.root,signal=root._mqHome.lifetime.signal;
 let queuedBack,removedBack,refreshes=0;
 const add=f.w.addEventListener.bind(f.w),remove=f.w.removeEventListener.bind(f.w);
 f.w.addEventListener=(type,listener,options)=>{if(type==='popstate')queuedBack=listener;add(type,listener,options);};
 f.w.removeEventListener=(type,listener,options)=>{if(type==='popstate'&&listener===queuedBack)removedBack=listener;remove(type,listener,options);};
 f.w.history.back=()=>{};f.Home.refreshAll=()=>refreshes++;
 const back=Array.from(root.querySelectorAll('button')).find(button=>button.textContent==='Back to Home');back.click();
 const [handle,wake]=[...f.timers].find(([,timer])=>timer.at===f.w.Date.now()+700);
 assert(queuedBack,'Back is waiting for native history');
 f.Home.destroy(root);
 assert.equal(signal.aborted,true);
 assert.equal(f.timers.has(handle),false,'retiring the Home clears the history fallback immediately');
 assert.equal(removedBack,queuedBack,'retiring the Home removes its native history listener immediately');
 queuedBack();wake.fn();await f.advance(700);
 assert.equal(refreshes,0,'already delivered callbacks cannot refresh a retired Home');
});

for(const change of ['account','detached'])test('stale refresh controls cannot navigate or retry after '+change,async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();f.notify();
 let backs=0,refreshes=0;f.w.history.back=()=>{backs++;};f.Home.refreshAll=()=>refreshes++;
 const back=Array.from(f.Home.root.querySelectorAll('button')).find(button=>button.textContent==='Back to Home');
 if(change==='account')f.setUser('other');else f.Home.root.remove();back.click();await f.advance(700);
 assert.equal(backs,0);assert.equal(refreshes,0);
});

for(const change of ['account','detached'])test('pending Back fallback cannot refresh after '+change,async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();f.notify();let refreshes=0;
 f.w.history.back=()=>{};f.Home.refreshAll=()=>refreshes++;
 const back=Array.from(f.Home.root.querySelectorAll('button')).find(button=>button.textContent==='Back to Home');back.click();
 if(change==='account')f.setUser('other');else f.Home.root.remove();await f.advance(700);assert.equal(refreshes,0);
});

test('focus returns to the refreshed Home when its refresh status had focus',async t=>{
 const f=await fixture(t),root=f.Home.root;root.querySelector('.mqh-hit').focus();const known=conceal(f);f.notify();
 assert.equal(f.document.activeElement.getAttribute('role'),'status');known();await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();
 assert.equal(f.document.activeElement,root);assert.equal(root.getAttribute('tabindex'),'-1');
});

test('a second notification during replay restarts from verified content and keeps the original position',async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();
 Object.defineProperty(f.w,'scrollY',{configurable:true,writable:true,value:600});
 const scrolls=[];f.w.scrollTo=(_x,y)=>{scrolls.push(y);f.w.scrollY=y;};
 f.Home.root.getBoundingClientRect=()=>({height:1200,top:0,bottom:1200,left:0,right:100,width:100});
 const oldCard=f.Home.root.querySelector('.mqh-card');f.notify();
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();
 const firstCard=f.Home.root.querySelector('.mqh-card');assert(firstCard);assert(!oldCard.isConnected);
 f.notify();assert(!firstCard.isConnected,'the second notification removes previously verified cards');
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();await f.advance(1000);
 assert(scrolls.includes(600),'the original position survives the second refresh');
 assert(!f.Home.root.contains(oldCard));assert(!f.Home.root.contains(firstCard));
});

for(const change of ['account','route','hidden'])test('refresh does not restore scroll after '+change,async t=>{
 const f=await fixture(t);f.Browse.open('latestMovies');await f.flush();
 Object.defineProperty(f.w,'scrollY',{configurable:true,writable:true,value:600});
 let scrolls=[];f.w.scrollTo=(_x,y)=>{scrolls.push(y);f.w.scrollY=y;};f.notify();
 if(change==='account')f.setUser('other');
 if(change==='route')f.w.history.replaceState({},'','#/home?mq=latestMovies&other=1');
 if(change==='hidden')f.Prefs.values.libsHidden=['different'];
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();await f.advance(1000);
 if(change==='account')assert(!scrolls.includes(600),'new account never inherits the previous account’s position');
 else assert.deepEqual(scrolls,[]);
});

const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
const ids=rows=>Array.from(rows,item=>item.Id);
const cards=f=>Array.from(f.Browse.node._ui.grid.querySelectorAll('.mqh-card'),card=>card.dataset.id);

async function loadedFeed(t) {
 const handlers=new Map();
 const f=await runtime(t,{home:true,config:{rows:['latestMovies']},beforeRun:(_w,client)=>{
  client.subscribe=(types,handler)=>{
   for(const type of types)handlers.set(type,handler);
   return()=>{for(const type of types)if(handlers.get(type)===handler)handlers.delete(type);};
  };
 }});
 const row=()=>f.Home.root?.querySelector('[data-row="latestMovies"].mqh-row');
 assert(row()?.querySelector('.mqh-card[data-id]'),'the real latest Movies row has loaded');
 const notify=()=>handlers.get('LibraryChanged')({Data:{ItemsAdded:['fixture-title']}});
 const reads=actor=>f.requests.filter(({route,query})=>route==='Items'&&query.userId===actor&&
  query.IncludeItemTypes==='Movie'&&query.SortBy==='DateCreated,SortName'&&query.Limit==='24').length;
 return {...f,row,notify,reads};
}

test('M-4 retiring an account discards its queued refresh for a loaded Home row',async t=>{
 const f=await loadedFeed(t);
 f.notify();
 const retiredTimers=[...f.timers].filter(([,timer])=>timer.at===f.w.Date.now()+10000);
 assert.equal(retiredTimers.length,1);
 const [[retiredTimer,retiredWake]]=retiredTimers;
 const oldRoot=f.Home.root;
 f.setUser('other');f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
 assert(!oldRoot.isConnected);
 assert(f.row()?.querySelector('.mqh-card[data-id]'));
 const reads=f.reads('other');assert(reads>0,'the new account loaded its own row');
 const timerRetired=!f.timers.has(retiredTimer);
 retiredWake.fn();await f.flush();
 await f.advance(10000);await f.flush();
 assert.equal(f.reads('other'),reads,'the old notification cannot re-read the replacement account’s row');
 assert(timerRetired,'the old timer is released immediately on account change');
 f.notify();
 const currentTimers=()=>[...f.timers].filter(([,timer])=>timer.at===f.w.Date.now()+10000).map(([id])=>id);
 const current=currentTimers();assert.equal(current.length,1);
 f.notify();assert.deepEqual(currentTimers(),current,'current notifications still coalesce');
 retiredWake.fn();await f.flush();
 assert.equal(f.reads('other'),reads,'a queued stale callback cannot consume the replacement job early');
 await f.advance(10000);await f.flush();
 assert.equal(f.reads('other'),reads+1,'the replacement account can refresh its own row once');
 assert(f.row()?.querySelector('.mqh-card[data-id]'));
});

test('M-4 a delayed Home refresh waits for its own mounted account',async t=>{
 const f=await loadedFeed(t),root=f.Home.root,owner=root._mqActor;
 f.setUser('replacement');
 f.Home.queueFeeds();
 const before=f.reads('replacement');
 await f.advance(10000);await f.flush();
 assert.equal(f.Home.root,root,'the maintenance event has not retired the old root yet');
 assert.equal(root._mqActor,owner);
 assert.equal(f.reads('replacement'),before,'the replacement refresh cannot be consumed by the outgoing root');
 f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
 const current=f.Home.root;
 assert(current?.isConnected&&current!==root);
 const initial=f.reads('replacement');assert(initial>before);
 f.Home.updateFeeds();await f.flush();
 assert.equal(f.reads('replacement'),initial+1,'the replacement can consume its own pending refresh');
});

for(const advance of [0,10000])test('M-4 a retained Home consumes its same-account refresh on return after '+advance+' ms',async t=>{
 const f=await loadedFeed(t),root=f.Home.root,page=root.closest('#indexPage'),reads=f.reads('viewer');
 page.classList.add('hide');f.Home.hide();
 const timers=new Set(f.timers.keys());
 f.notify();
 const queuedTimers=[...f.timers].filter(([id,timer])=>!timers.has(id)&&timer.at===f.w.Date.now()+10000);
 assert.equal(queuedTimers.length,0,'a library notification during Details cannot arm a Home timer');
 await f.advance(advance);await f.flush();
 assert.equal(f.reads('viewer'),reads,'a hidden retained Home cannot refresh in the background');
 page.classList.remove('hide');await f.Home.show(page);await f.flush();
 assert.equal(f.Home.root,root);
 assert.equal(f.reads('viewer'),reads+1,'the retained row refreshes once it is shown');
 await f.Home.show(page);await f.flush();
 assert.equal(f.reads('viewer'),reads+1,'the queued refresh was consumed');
 await f.advance(10000);await f.flush();
 assert.equal(f.reads('viewer'),reads+1,'consuming the job leaves no later refresh');
});

test('M-4 a library notification waits while Favorites hides the retained Home tab',async t=>{
 const f=await loadedFeed(t),root=f.Home.root,tab=root.parentElement;
 const reads=f.reads('viewer'),timers=new Set(f.timers.keys());
 tab.hidden=true;
 f.notify();
 const created=[...f.timers].filter(([id,timer])=>!timers.has(id)&&timer.at===f.w.Date.now()+10000);
 assert.equal(created.length,0,'a hidden Home tab cannot arm a notification wakeup');
 await f.advance(15000);await f.flush();
 assert.equal(f.reads('viewer'),reads);
 const picker=f.document.createElement('div');picker.className='headerTabs';
 const nativeTabs=f.document.createElement('div');nativeTabs.setAttribute('is','emby-tabs');
 picker.append(nativeTabs);f.document.body.append(picker);
 tab.hidden=false;
 const select=(target,selectedTabIndex)=>target.dispatchEvent(new f.w.CustomEvent('tabchange',{detail:{selectedTabIndex}}));
 select(picker,0);select(nativeTabs,1);
 const home=f.w.location.href;
 f.w.history.replaceState({},'','#/home?tab=1');select(nativeTabs,0);
 f.w.history.replaceState({},'',home);
 await f.flush();
 assert.equal(f.reads('viewer'),reads,'unrelated tabs, targets and routes cannot consume the queued work');
 select(nativeTabs,0);
 await f.flush();
 assert.equal(f.Home.root,root);
 assert.equal(f.reads('viewer'),reads+1,'the shown tab processes its queued notification exactly once');
});

test('T-RACE-9 leaving Home retires the refresh wakeup and restores the queued row once',async t=>{
 const f=await loadedFeed(t),root=f.Home.root,page=root.closest('#indexPage'),reads=f.reads('viewer');
 f.notify();
 const [entry]=[...f.timers].filter(([,timer])=>timer.at===f.w.Date.now()+10000);
 assert(entry);
 const [id,wake]=entry;
 page.classList.add('hide');f.Home.hide();
 assert(!f.timers.has(id),'the native Details surface retires the existing Home timer');
 wake.fn();await f.flush();
 assert.equal(f.reads('viewer'),reads,'a dequeued callback cannot consume the parked refresh');
 page.classList.remove('hide');await f.Home.show(page);await f.flush();
 assert.equal(f.Home.root,root);
 assert.equal(f.reads('viewer'),reads+1,'the saved Home consumes the same queued refresh once');
 wake.fn();await f.advance(10000);await f.flush();
 assert.equal(f.reads('viewer'),reads+1,'the retired timer stays inert after Home returns');
});

test('T-RACE-9 a parked refresh cannot run on a replacement account',async t=>{
 const f=await loadedFeed(t),oldRoot=f.Home.root,page=oldRoot.closest('#indexPage');
 page.classList.add('hide');f.Home.hide();f.notify();
 f.setUser('replacement');page.classList.remove('hide');
 f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
 assert(!oldRoot.isConnected);
 assert(f.row()?.querySelector('.mqh-card[data-id]'),'the replacement Home loaded its own row');
 const reads=f.reads('replacement');
 f.Home.updateFeeds();await f.advance(10000);await f.flush();
 assert.equal(f.reads('replacement'),reads,'the parked notification belongs to the former session');
});

test('L-19 a queued Home refresh stays pending behind an open Browse feed',async t=>{
 const f=await loadedFeed(t),root=f.Home.root,page=root.closest('#indexPage'),reads=f.reads('viewer');
 f.notify();
 f.Browse.open('latestMovies');await f.flush();
 assert(f.Browse.isOpen());
 await f.advance(10000);await f.flush();
 assert.equal(f.reads('viewer'),reads,'the wakeup leaves Home alone while browsing');
 f.w.history.replaceState({},'','#/home');
 f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
 assert(!f.Browse.isOpen());
 await f.Home.show(page);await f.flush();
 assert.equal(f.Home.root,root);
 assert.equal(f.reads('viewer'),reads+1,'the retained Home still consumes the queued notification');
});

test('L-19 a wakeup holds its queue when native identity changes before maintenance',async t=>{
 const f=await loadedFeed(t),root=f.Home.root,page=root.closest('#indexPage'),reads=f.reads('viewer');
 f.notify();f.setUser('replacement');
 await f.advance(10000);await f.flush();
 assert.equal(f.Home.root,root,'the account monitor has not retired the root yet');
 assert.equal(f.reads('replacement'),0);
 assert.equal(f.reads('viewer'),reads);
 f.setUser('viewer');await f.Home.show(page);await f.flush();
 assert.equal(f.reads('viewer'),reads+1,'restoring exact native ownership preserves the queued refresh');
});

test('M-4 an account notification before Home mounts is kept for its own loaded row',async t=>{
 const f=await loadedFeed(t),page=f.Home.root.closest('#indexPage');
 f.Home.destroyAll();
 assert.equal(f.Home.root,null);
 f.notify();
 const timers=[...f.timers].filter(([,timer])=>timer.at===f.w.Date.now()+10000);
 assert.equal(timers.length,1,'a session refresh does not require a mounted root');
 await f.Home.show(page);await f.flush();
 assert(f.row()?.querySelector('.mqh-card[data-id]'));
 const reads=f.reads('viewer');
 await f.advance(10000);await f.flush();
 assert.equal(f.reads('viewer'),reads+1,'the initial Home can consume a still-queued session refresh');
});

// Exercise the actual Browse paging and actual visible-parent verifier with
// unique IDs. Only feed page data is controlled so large depths stay cheap.
async function deepFixture(t,{hidden=true,count=1105,native=false}={}){
 const handlers=new Map();let rows,failMembership=false,held=null;const verificationReads=[],reads=[];
 const f=await runtime(t,{home:true,config:{rows:[]},autoIntersect:false,
  beforeRun:(_w,client)=>{client.subscribe=(types,handler)=>{
   for(const type of types)handlers.set(type,handler);
   return()=>{for(const type of types)if(handlers.get(type)===handler)handlers.delete(type);};
  };},response:async(route,q)=>{
   if(native&&route==='UserViews')return {Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]};
   if(native&&route==='DisplayPreferences/velvetfin'&&q.get('userId')==='replacement'){
    return {CustomPrefs:{libsCustom:'1',libsHidden:'private'}};
   }
   if(rows&&route==='Items'&&q.get('ParentId')==='movies'){
    // Membership reads ask for no images. Home's own rows read this library too, and do not count.
    if(q.get('EnableImages')==='false')verificationReads.push({start:Number(q.get('StartIndex')||0),images:q.get('EnableImages'),ids:q.get('Ids')});
    if(failMembership)throw Error('membership unavailable');
    const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit')||500);
    if(native&&limit===48&&q.get('EnableTotalRecordCount')==='true'){
     const result={Items:rows.slice(start,start+limit),TotalRecordCount:rows.length};
     reads.push({start,sort:q.get('SortBy'),user:q.get('userId')});
     if(held){
      const active=held;held=null;
      active.item=result.Items[0];active.entered.resolve();await within(active.release.promise,10000,'Waiting to release the held native Browse page');
     }
     return result;
    }
    return {Items:rows.slice(start,start+limit).map(item=>({Id:item.Id})),TotalRecordCount:rows.length};
   }
  }});
 rows=Array.from({length:count},(_,i)=>({...f.movies[i%f.movies.length],Id:'deep'+i,Name:'Deep '+i,SortName:'Deep '+String(i).padStart(5,'0')}));
 f.Prefs.values.libsHidden=hidden?['private']:[];f.Visibility.reset();f.Visibility.watchClient();
 if(!native)f.Data.page=async(params,start,limit)=>{reads.push({start,sort:params.SortBy});return {items:rows.slice(start,start+limit),next:Math.min(rows.length,start+limit),done:start+limit>=rows.length,total:rows.length};};
 f.Browse.open('latestMovies');await f.flush();
 if(!native)while(!f.Browse.state.done)await f.Browse.load();
 Object.defineProperty(f.w,'scrollY',{configurable:true,writable:true,value:18000});
 const scrolls=[];f.w.scrollTo=(_x,y)=>{scrolls.push(y);f.w.scrollY=y;};
 return {...f,reads,verificationReads,scrolls,rows:()=>rows,setRows:value=>{rows=value;},failMembership:value=>{failMembership=value;},
  holdNativePage:()=>{held={entered:gate(),release:gate()};t.after(held.release.resolve);return held;},
  notify:()=>handlers.get('LibraryChanged')(),restore:async()=>{f.Browse.open('latestMovies',{fromUrl:true});await f.flush();}};
}

test('T-RACE-4 held Browse pages keep committed cards and scroll across both visibility refreshes',async t=>{
 const f=await deepFixture(t,{native:true,count:151}),node=f.Browse.node,state=f.Browse.state;
 const starts=()=>f.reads.map(read=>read.start),viewReads=()=>f.requests.filter(request=>request.route==='UserViews').length;
 const generation=f.Visibility.viewsGeneration,viewsBefore=viewReads();
 assert.deepEqual(starts(),[0]);assert.deepEqual(cards(f),ids(f.rows().slice(0,48)));
 const equivalent=f.holdNativePage(),second=f.Browse.load();
 await within(equivalent.entered.promise,10000,'Waiting for the second native Browse page');
 await f.advance(300000);await f.Visibility.ready();
 assert.equal(viewReads(),viewsBefore+1);assert.equal(f.Visibility.viewsGeneration,generation);
 equivalent.release.resolve();await second;await f.flush();
 const committed=ids(f.rows().slice(0,96));
 assert.equal(f.Browse.node,node);assert.equal(f.Browse.state,state);assert.equal(state.error,false);
 assert.deepEqual(cards(f),committed);assert.deepEqual(starts(),[0,48]);assert.deepEqual(f.scrolls,[]);

 const changed=f.holdNativePage(),third=f.Browse.load();
 await within(changed.entered.promise,10000,'Waiting for the third native Browse page');
 const removed=committed[12];
 f.setRows(f.rows().filter(item=>item.Id!==removed));
 f.notify();assert.equal(node.isConnected,false);f.w.scrollY=0;
 changed.release.resolve();await third;await f.flush();
 const restored=f.Browse.node;
 assert.notEqual(restored,node);assert.equal(f.Browse.state.error,false);
 assert.deepEqual(cards(f),committed.filter(id=>id!==removed));
 assert.deepEqual(starts(),[0,48,96],'no stale offset is dispatched or replayed');
 assert.deepEqual(f.scrolls,[18000]);assert.equal(f.w.scrollY,18000);

 const refresh=restored._ui.update.querySelector('button');assert.equal(restored._ui.update.hidden,false);
 refresh.click();await f.flush();
 while(!f.Browse.state.done&&!f.Browse.state.error)await f.Browse.load();
 assert.equal(f.Browse.state.error,false);
 assert.deepEqual(starts(),[0,48,96,0,48,96,144]);
 assert.deepEqual(cards(f),ids(f.rows()),'fresh paging has every current ID once and in order');
});

test('T-RACE-7 an account switch retires a native Browse page held across a rebuild',async t=>{
 const f=await deepFixture(t,{native:true,count:101}),previous=f.Browse.node,oldState=f.Browse.state;
 const retired=f.Data.scope().uid,generation=f.Visibility.viewsGeneration,logs=[];
 f.w.console.warn=(...args)=>logs.push(args);f.w.console.error=(...args)=>logs.push(args);
 const requests=()=>f.reads.map(({user,start})=>[user,start]);
 const viewReads=()=>f.requests.filter(request=>request.route==='UserViews').length;
 const original=ids(f.rows().slice(0,48)),before=viewReads();
 assert.deepEqual(cards(f),original);
 f.Browse.onScroll();assert.equal(f.Browse.last.scrollY,18000);
 const held=f.holdNativePage(),pending=f.Browse.load();
 await within(held.entered.promise,10000,'Waiting for the former account’s native Browse page');
 await f.advance(300000);await f.Visibility.ready();
 assert.equal(viewReads(),before+1);assert.equal(f.Visibility.viewsGeneration,generation);
 assert.deepEqual(cards(f),original);assert.equal(oldState.loading,true);
 assert.deepEqual(requests(),[[retired,0],[retired,48]]);
 try{
  f.setRows(f.rows().map(item=>({...item,Id:'current-'+item.Id})));
  f.setUser('replacement');f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
  const current=f.Browse.node,state=f.Browse.state;
  assert(!previous.isConnected);assert(current?.isConnected);
  assert.equal(f.Browse.last.actor.uid,'replacement');
  assert.deepEqual(cards(f),ids(f.rows().slice(0,48)));assert.equal(state.next,48);
  assert.deepEqual(f.scrolls,[0]);assert.equal(f.w.scrollY,0);
  assert.equal(f.Browse.last.scrollY,0);
  held.release.resolve();await pending;await f.flush();
  assert.equal(f.stateRequest(held.item),undefined,'late native data from the former account is not stamped');
  assert.deepEqual(ids(oldState.items),original);assert.equal(f.Browse.node,current);
  assert.deepEqual(requests(),[[retired,0],[retired,48],['replacement',0]]);
  await f.Browse.load();await f.flush();
  assert.deepEqual(requests(),[[retired,0],[retired,48],['replacement',0],['replacement',48]]);
  assert.deepEqual(cards(f),ids(f.rows().slice(0,96)));assert.equal(state.next,96);
  assert.equal(state.error,false);assert.deepEqual(logs,[]);
  assert.deepEqual(f.scrolls,[0]);assert.equal(f.w.scrollY,0);
 }finally{held.release.resolve();}
});

test('L-05 no-hidden notifications retain a deep DOM and scroll until explicit Refresh',async t=>{
 const f=await deepFixture(t,{hidden:false}),node=f.Browse.node,first=node._ui.grid.firstChild,old=ids(f.Browse.state.items),before=f.reads.length;
 f.notify();f.notify();await f.advance(5000);await f.flush();
 assert.equal(f.Browse.node,node);assert.equal(node._ui.grid.firstChild,first);assert.deepEqual(cards(f),old);
 assert.deepEqual(f.scrolls,[]);assert.equal(f.reads.length,before);assert.equal(f.Browse.state.loading,false);
 assert.equal(node._ui.update.hidden,false);assert.match(node._ui.update.textContent,/Library updated · Refresh/);
 await f.Browse.load();assert.equal(f.reads.length,before,'obsolete offsets cannot resume automatically');
 f.setRows([{...f.rows()[0],Id:'inserted'},...f.rows().slice(1)]);
 node._ui.update.querySelector('button').click();await f.flush();
 assert.equal(f.reads[before].start,0);assert.equal(f.Browse.state._libraryInvalid,false);
 assert.equal(cards(f)[0],'inserted');assert(!first.isConnected);
});

test('L-05 a notification suppresses an in-flight old page and its loading skeleton',async t=>{
 const f=await deepFixture(t,{hidden:false,count:100}),pending=gate();
 f.Browse.change({sort:'name'});await f.flush();
 const original=f.Data.page;f.Data.page=async(...args)=>{await within(pending.promise, 10000, 'Waiting for pending.promise in check_library_refresh.cjs');return original(...args);};
 const loading=f.Browse.load(),node=f.Browse.node,before=cards(f);assert.equal(f.Browse.state.loading,true);
 f.notify();assert.equal(f.Browse.state.loading,false);assert.equal(node._ui.skel.hidden,true);
 pending.resolve();await loading;assert.deepEqual(cards(f),before);assert.equal(node._ui.update.hidden,false);
});

test('L-05 hidden refresh detaches all stale cards immediately and restores every verified deep ID without offset replay',async t=>{
 const f=await deepFixture(t),old=f.Browse.node,loaded=ids(f.Browse.state.items),before=f.reads.length;
 assert(loaded.length>960);assert(f.CardImages.pending.size>0);
 f.Home.root.getBoundingClientRect=()=>({height:22000});
 const scrollTo=f.w.scrollTo,restoreHeights=[];
 f.w.scrollTo=(_x,y)=>{restoreHeights.push(f.Browse.node.style.minHeight);scrollTo(_x,y);};
 f.setRows(f.rows().filter(item=>item.Id!=='deep1000'));
 f.notify();assert.equal(old.isConnected,false);assert.equal(f.Home.root.querySelectorAll('.mqh-card').length,0);
 assert.equal(f.CardImages.pending.size,0,'removed cards cannot start deferred image requests');
 await f.flush();
 assert.deepEqual(cards(f),loaded.filter(id=>id!=='deep1000'));assert.equal(f.reads.length,before,'loaded offsets are never replayed');
 assert.equal(f.verificationReads.length,1,'visible membership is enumerated once');
 assert(f.verificationReads.every(read=>read.images==='false'&&read.ids===null));
 assert.equal(f.Browse.state._libraryInvalid,true);assert.equal(f.Browse.node._ui.update.hidden,false);
 assert.deepEqual(restoreHeights,[''],'scroll restoration uses the final feed layout after the temporary height is released');
 assert.deepEqual(f.scrolls,[18000]);await f.Browse.load();assert.equal(f.reads.length,before);
});

async function pendingRefreshAcrossHomes(t) {
    const f = await deepFixture(t, { native: true, count: 55 });
    assert.deepEqual(f.reads.map(read => read.start), [0]);
    assert.deepEqual(cards(f), ids(f.rows().slice(0, 48)));
    const root = f.Home.root, page = root.closest('#indexPage'), url = f.w.location.href;
    const events = ['wheel', 'touchstart', 'keydown', 'pointerdown', 'hashchange', 'popstate'];
    const active = new Map();
    const add = f.w.addEventListener.bind(f.w), remove = f.w.removeEventListener.bind(f.w);
    f.w.addEventListener = (type, handler, options) => {
        if (events.includes(type) && (options === true || options?.capture)) active.set(type, handler);
        add(type, handler, options);
    };
    f.w.removeEventListener = (type, handler, options) => {
        if (active.get(type) === handler && (options === true || options?.capture)) active.delete(type);
        remove(type, handler, options);
    };
    root.getBoundingClientRect = () => ({ height: 18500 });
    // Pause Home before the native notification can rebuild its own view.
    page.classList.add('hide');
    f.notify();
    const snapshot = f.Browse.refreshPosition;
    assert(snapshot, 'visibility concealment retains the verified replay input');
    assert.equal(snapshot.height, 18500);
    assert.equal(f.Browse.node, null);
    assert.deepEqual([...active.keys()], events);
    assert.deepEqual(f.scrolls, []);
    return { ...f, root, snapshot, url, active };
}

test('M-6 a retained library refresh cannot replay cards, height or scroll into another native Home', async t => {
    const f = await pendingRefreshAcrossHomes(t);
    const replacement = f.rows().map(item => ({ ...item, Id: 'fresh-' + item.Id }));
    f.setRows(replacement);
    const held = f.holdNativePage();
    const page = f.el('div', { id: 'indexPage', class: 'page' });
    page.append(f.el('div', { id: 'homeTab' }));
    f.document.body.append(page);
    await f.Home.show(page);
    await f.flush();

    assert.equal(f.w.location.href, f.url);
    assert.equal(f.Browse.node?.parentElement, f.Home.root);
    assert.notEqual(f.Home.root, f.root);
    assert.deepEqual(f.reads.map(read => read.start), [0, 0], 'the new Home reads its own Browse page');
    assert.deepEqual(cards(f), [], 'none of the retired cards appear before the new native response');
    assert.equal(f.Browse.node.style.minHeight, '');
    assert.equal(f.w.scrollY, 0, 'the retired refresh scroll is not replayed');
    assert.deepEqual(f.scrolls, [0], 'the new feed scrolls to the top once');
    assert.equal(f.Browse.refreshPosition, null);
    assert.equal(f.active.size, 0, 'the retired refresh releases its input and route listeners');

    held.release.resolve();
    await f.flush();
    assert.deepEqual(cards(f), ids(replacement.slice(0, 48)));
    assert.equal(f.Browse.node._ui.update.hidden, true, 'the fresh feed has no stale library update notice');
});

test('M-6 destroying the Home with a detached refresh snapshot releases its six listeners', async t => {
    const f = await pendingRefreshAcrossHomes(t);
    f.Home.unmount(f.root.parentElement);
    assert.equal(f.Browse.refreshPosition, null, 'the detached snapshot retires with its original Home');
    assert.equal(f.active.size, 0, 'no window listener still closes over the retired snapshot');
    assert.equal(f.Browse.node, null);
    assert.deepEqual(f.scrolls, []);
});

test('L-05 unknown settings conceal loaded cards immediately even when the old hidden list was empty',async t=>{
 const f=await deepFixture(t,{hidden:false,count:55}),old=f.Browse.node;
 f.Visibility.settingsKnown=()=>false;f.notify();
 assert.equal(old.isConnected,false);assert.equal(f.Home.root.querySelectorAll('.mqh-card').length,0);
 assert.equal(f.CardImages.pending.size,0);
});

test('L-05 membership failure leaves no old DOM and Retry restarts current data at offset zero',async t=>{
 const f=await deepFixture(t),before=f.reads.length;f.failMembership(true);f.notify();await f.restore();
 assert.deepEqual(cards(f),[]);assert.equal(f.Browse.state.error,true);assert.equal(f.Browse.state.loading,false);
 assert.equal(f.Browse.refreshPosition,null);assert.equal(f.CardImages.pending.size,0);
 f.failMembership(false);f.setRows(f.rows().slice(1));f.Browse.node._ui.end.querySelector('button').click();await f.flush();
 assert.equal(f.reads[before].start,0);assert.equal(f.Browse.state.error,false);assert.equal(cards(f)[0],'deep1');
});

for(const event of ['wheel','keydown','pointerdown'])test('L-05 '+event+' cancels scroll restoration while keeping verified titles available',async t=>{
 const f=await deepFixture(t,{count:99});f.notify();f.w.dispatchEvent(new f.w.Event(event));await f.restore();
 assert.equal(cards(f).length,99);assert.deepEqual(f.scrolls,[]);assert.equal(f.Browse.state._libraryInvalid,true);
});

for(const stage of ['ready','verified'])test('M-4 Browse retirement releases snapshot restoration awaiting '+stage,async t=>{
 const f=await deepFixture(t,{count:55}),entered=gate(),release=gate();
 const restore=f.Browse.restoreLibrarySnapshot,read=f.Visibility[stage];
 let restoring=false,settled=false,pending;
 f.Browse.restoreLibrarySnapshot=function(...args){
  restoring=true;
  pending=restore.apply(this,args).then(()=>{settled=true;});
  return pending;
 };
 f.Visibility[stage]=async function(...args){
  const result=await read.apply(this,args);
  if(restoring){entered.resolve();await release.promise;}
  return result;
 };
 try{
  f.notify();await within(entered.promise,10000,'Waiting for the retained Browse '+stage+' read');
  const node=f.Browse.node;
  assert(node.isConnected && f.Browse.state.loading);
  f.Home.unmount(f.Home.root.parentElement);
  await f.flush();
  const settledBeforeResult=settled;
  release.resolve();await pending;await f.flush();
  assert.equal(settledBeforeResult,true,'retiring Browse should release the snapshot before '+stage+' resolves');
  assert.equal(node._ui.grid.children.length,0,'the late result cannot add cards to the retired feed');
  assert.equal(f.Browse.refreshPosition,null);
  assert.deepEqual(f.scrolls,[]);
 }finally{release.resolve();}
});

for(const change of ['actor','hidden','route','sort','settings','generation','detached'])test('L-05 pending verification cannot commit after '+change,async t=>{
 const f=await deepFixture(t,{count:99}),entered=gate(),release=gate(),verified=f.Visibility.verified;
 f.Visibility.verified=async function(...args){const safe=await verified.apply(this,args);entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_library_refresh.cjs');return safe;};
 f.notify();f.Browse.open('latestMovies',{fromUrl:true});await within(entered.promise, 10000, 'Waiting for entered.promise in check_library_refresh.cjs');
 const old=f.Browse.node;
 if(change==='actor')f.setUser('other');
 if(change==='hidden')f.Prefs.values.libsHidden=['different'];
 if(change==='route')f.w.history.replaceState({},'','#/home?mq=latestMovies&changed=1');
 if(change==='sort')f.Browse.change({sort:'name'});
 if(change==='settings')f.Visibility.settingsKnown=()=>false;
 if(change==='generation')f.Visibility.viewsGeneration++;
 if(change==='detached')f.Browse.detach();
 const actionScrolls=f.scrolls.slice();
 release.resolve();await f.flush();
 assert.equal(old._ui.grid.querySelectorAll('.mqh-card').length,change==='sort'?48:0);
 assert.deepEqual(f.scrolls,change==='sort'?actionScrolls:[],'obsolete verification never scrolls after the intervening action');
 assert(!f.scrolls.includes(18000),'the old snapshot position is never restored');
 assert.equal(f.CardImages.pending.size,change==='sort'?48:0);
 if(change==='settings'||change==='generation'){
  assert.equal(f.Browse.state.loading,false);assert.equal(f.Browse.state.error,true,'uncertain visibility exposes an explicit retry');
 }
});

test('L-05 repeated notifications during verification retain the original depth but discard the obsolete result',async t=>{
 const f=await deepFixture(t),entered=gate(),release=gate(),verified=f.Visibility.verified;let first=true;
 f.Visibility.verified=async function(...args){const safe=await verified.apply(this,args);if(first){first=false;entered.resolve();await within(release.promise, 10000, 'Waiting for release.promise in check_library_refresh.cjs');}return safe;};
 f.notify();await within(entered.promise, 10000, 'Waiting for entered.promise in check_library_refresh.cjs');const obsolete=f.Browse.node;
 f.notify();f.setRows(f.rows().filter(item=>item.Id!=='deep1100'));await f.advance(5000);await f.flush();
 release.resolve();await f.flush();
 assert.equal(obsolete.isConnected,false);assert.equal(obsolete._ui.grid.children.length,0);
 assert.equal(cards(f).length,1104);assert(!cards(f).includes('deep1100'));assert.deepEqual(f.scrolls,[18000]);
});

for(const change of ['actor','route','sort'])test('L-05 a detached Retry control cannot act after '+change,async t=>{
 const f=await deepFixture(t,{count:99});f.failMembership(true);f.notify();await f.restore();
 const retry=f.Browse.node._ui.end.querySelector('button');assert(retry);const before=f.reads.length;
 if(change==='actor')f.setUser('other');
 if(change==='route')f.w.history.replaceState({},'','#/home');
 if(change==='sort'){f.Browse.change({sort:'name'});await f.flush();}
 const after=f.reads.length;retry.click();await f.flush();assert.equal(f.reads.length,after);if(change!=='sort')assert.equal(after,before);
});


test('F-16 a library change leaves Home on screen while a library is off in feeds',async t=>{
 const f=await fixture(t),cache=f.Home.cache,card=f.Home.root.querySelector('.mqh-card[data-id]');assert(card,'Home has titles on screen');
 let refreshes=0;f.Home.refreshAll=()=>refreshes++;
 f.notify();
 assert.equal(card.isConnected,true,'the titles stay until the refresh replaces them');
 assert.equal(f.Home.root.querySelector('.mqh-refresh'),null,'Home never shows the blocking status');
 assert(f.Home.cache,'the running Home keeps its cache');
 await f.advance(60000);assert.equal(refreshes,0,'and it is not rebuilt later either');assert.equal(f.Home.cache,cache,'returning to Home keeps the same place');
});

async function startingHome(t){
 const f=await fixture(t),page=f.document.querySelector('#indexPage'),held=gate();
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;
 f.Prefs.rowsOn=()=>['continue','latestMovies'];f.Data.hero=async()=>[];
 let starts=0;f.Data.continueWatching=()=>++starts===1?held.promise:Promise.resolve([f.episode]);
 f.Data.latest=async()=>f.movies.slice(0,3);
 await f.Home.show(page);await f.flush();
 assert.equal(f.Home.root.querySelector('.mqh-card[data-id]'),null,'nothing is on screen yet');
 return {...f,held,starts:()=>starts};
}

test('F-16 a library change during start-up starts Home over at once instead of waiting',async t=>{
 const f=await startingHome(t);
 f.notify();await f.flush();
 assert(f.Home.root.querySelector('.mqh-card[data-id]'),'rows arrive with no five second wait');
 assert.equal(f.Home.root.querySelector('.mqh-refresh'),null);
 assert.equal(f.starts(),2,'the new render read Continue Watching again');
 await f.advance(5000);await f.flush();
 assert.equal(f.starts(),2,'that start-over was the refresh: Home is not rebuilt again five seconds later');
});

test('F-16 several changes during start-up start Home over once, with no rebuild later',async t=>{
 const f=await startingHome(t);let refreshes=0;const refreshAll=f.Home.refreshAll;f.Home.refreshAll=function(){refreshes++;return refreshAll.call(this);};
 f.notify();f.notify();f.notify();await f.flush();
 assert.equal(refreshes,1,'one immediate start-over');
 await f.advance(5000);await f.flush();
 assert.equal(refreshes,1,'a page that just loaded does not flash back to skeletons');
});

test('F-16 a change after titles appear leaves them alone',async t=>{
 const f=await startingHome(t);f.notify();await f.flush();assert(f.Home.root.querySelector('.mqh-card[data-id]'));
 let refreshes=0;f.Home.refreshAll=()=>refreshes++;f.notify();assert.equal(refreshes,0,'titles on screen are kept');
 await f.advance(60000);assert.equal(refreshes,0,'and stay kept');
});

test('F-16 a change that arrives before Home appears needs no rebuild afterwards',async t=>{
 const f=await fixture(t),page=f.document.querySelector('#indexPage');
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;
 f.notify();await f.Home.show(page);await f.flush();
 assert(f.Home.root.querySelector('.mqh-card[data-id]'),'Home drew after the change, with current data');
 let refreshes=0;f.Home.refreshAll=()=>refreshes++;
 await f.advance(5000);assert.equal(refreshes,0,'a page that just loaded does not flash back to skeletons');
});

test('F-16 a library change forgets a closed See all page while a library is off in feeds',async t=>{
 const f=await fixture(t);f.Browse.last={key:'latestMovies'};
 f.notify();assert.equal(f.Browse.last,null,'going Forward to it must read current data, not redraw old titles');
});

test('F-16 a See all page with a library off in feeds comes back at once, not five seconds later',async t=>{
 const f=await deepFixture(t),node=f.Browse.node;
 let refreshes=0;const refreshAll=f.Home.refreshAll;f.Home.refreshAll=function(){refreshes++;return refreshAll.call(this);};
 f.notify();assert.equal(node.isConnected,false,'its cards are cleared for the re-check');
 assert.equal(refreshes,1,'and the page starts coming back straight away');
 f.notify();assert.equal(refreshes,1,'a burst of changes still refreshes once');
 await f.advance(5000);assert.equal(refreshes,2,'and the last change of the burst is not lost');
});
