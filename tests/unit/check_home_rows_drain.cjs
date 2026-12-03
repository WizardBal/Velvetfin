'use strict';
// Home fills itself after the first paint, so a fast scroll never reaches an empty row.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {within}=require('../../tools/test_support.cjs');
const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};};
const ROWS=['continue','recent','latestMovies','latestShows','gems','mylist','rewatch'];

/** Every row loader waits on a gate, so a test can see exactly which rows have started. */
async function home(t,{phone=false,rows=ROWS,beforeRun}={}){
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows},beforeRun}),started=[],gates=new Map();
 if(phone)f.w.matchMedia('(max-width: 699px)').matches=true;
 const hold=key=>{started.push(key);const held=gate();gates.set(key,held);return held.promise;};
 f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));
 f.Data.recent=()=>hold('recent');
 f.Data.latest=kind=>hold(kind==='Movie'?'latestMovies':'latestShows');
 f.Data.gems=()=>hold('gems');f.Data.myList=()=>hold('mylist');f.Data.rewatch=()=>hold('rewatch');
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 const heroLoaded=async()=>{f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();};
 const settle=async key=>{gates.get(key).resolve(f.movies.slice(0,8));await f.flush();await f.advance(32);await f.flush();};
 return {...f,started,heroLoaded,settle,skeletons:()=>f.Home.root.querySelectorAll('.mqh-row.mqh-skel').length};
}

test('F-16 every row fills with no scrolling, top to bottom, three at a time',async t=>{
 const f=await home(t);assert.deepEqual(f.started,[],'nothing starts ahead of the first row and the hero');
 await f.heroLoaded();assert.deepEqual(f.started,['recent','latestMovies','latestShows'],'rows start in page order and the number is bounded');
 await f.settle('recent');assert.equal(f.started[3],'gems','a finished row frees a place for the next');
 for(const key of ['latestMovies','latestShows','gems','mylist','rewatch'])await f.settle(key);
 assert.equal(f.skeletons(),0,'no skeleton is left, and nothing was scrolled');
});

test('T-PERF-4 a full or empty Home queue does not read page layout', async t => {
 const f = await home(t), root = f.Home.root, page = root.closest('#indexPage');
 let layoutReads = 0;
 Object.defineProperty(page, 'offsetParent', { get() { layoutReads++; return page.parentElement; } });
 await f.heroLoaded();
 assert.deepEqual(f.started, ['recent', 'latestMovies', 'latestShows']);
 const drain = root._mqHome.drainRows;
 layoutReads = 0;
 drain();
 const full = layoutReads;
 for (const key of ['recent', 'latestMovies', 'latestShows', 'gems', 'mylist', 'rewatch']) await f.settle(key);
 assert.equal(f.skeletons(), 0, 'available load slots still fill the existing rows');
 layoutReads = 0;
 drain();
 assert.deepEqual({ full, empty: layoutReads }, { full: 0, empty: 0 });
});

test('F-16 the drain follows reordered DOM rows and leaves another Home alone',async t=>{
 const f=await home(t),rows=f.Home.root.querySelector('.mqh-rows'),later=rows.querySelector('[data-row="gems"]');
 const other=f.el('div',{class:'mqh-root'}),foreign=f.el('section',{});
 f.document.body.append(other);other.append(foreign);foreign._load=()=>{f.started.push('foreign');};
 f.Lazy.observe(foreign);rows.prepend(later);
 await f.heroLoaded();assert.deepEqual(f.started,['gems','recent','latestMovies']);
 await f.settle('recent');assert.deepEqual(f.started,['gems','recent','latestMovies','latestShows']);
 for(const key of ['gems','latestMovies','latestShows','mylist','rewatch'])await f.settle(key);
 assert.equal(f.skeletons(),0);assert(f.Lazy.pending.has(foreign));
 f.Lazy.release(other);other.remove();
});

test('F-16 a phone loads two rows at a time',async t=>{
 const f=await home(t,{phone:true});await f.heroLoaded();
 assert.deepEqual(f.started,['recent','latestMovies']);
});

test('F-16 a hero image that never finishes holds rows back for 1.5 s at most',async t=>{
 const f=await home(t);await f.advance(1499);await f.flush();assert.deepEqual(f.started,[]);
 await f.advance(33);await f.flush();assert.equal(f.started.length,3);
});

for(const reason of ['load','error','deadline','retirement'])test('R-7 the Home artwork handoff removes both listeners after '+reason,async t=>{
 const registrations=new WeakMap(),releases=new WeakMap();
 const f=await home(t,{beforeRun(window){
  const proto=window.EventTarget.prototype;
  for(const [method,records] of [['addEventListener',registrations],['removeEventListener',releases]]){
   const native=proto[method];
   proto[method]=function(type,callback,...options){
    if((type==='load'||type==='error')&&this.matches?.('.mqh-slide-art img')){
     if(!records.has(this))records.set(this,[]);
     records.get(this).push([type,callback]);
    }
    return native.call(this,type,callback,...options);
   };
  }
 }});
 const art=f.Home.root.querySelector('.mqh-slide.is-active .mqh-slide-art img');
 const registered=registrations.get(art);
 assert.deepEqual(registered?.map(([type])=>type).sort(),['error','load'],'the pending artwork owns both listeners');
 if(reason==='deadline')await f.advance(1500);
 else if(reason==='retirement')f.Home.unmount(f.document.querySelector('#homeTab'));
 else art.dispatchEvent(new f.w.Event(reason));
 await f.flush();
 assert.deepEqual(releases.get(art),registered,'the handoff releases the original pair');
 assert.equal(f.started.length,reason==='retirement'?0:3,'only a current render may start remaining rows');
});

test('T-RACE-9 deferred Home reads cannot use credentials during native logout',async t=>{
 const prepare=async()=>{
  let token='outgoing-token';const reads=[],calls=[],reply=gate();
  const result=reply.promise.then(value=>{f.setUser(null);token=null;return value;});
  const f=await runtime(t,{home:true,initialUser:'outgoing',autoIntersect:false,config:{rows:['continue','latestMovies','genres']},beforeRun:(_w,client)=>{
   client.accessToken=()=>token;
   client.logout=function(...args){calls.push({receiver:this,args});return result;};
   const read=client.getJSON;
   client.getJSON=function(url){
    const request=new URL(url),route=request.pathname.slice(1);
    if(route==='Items'||route==='Genres')reads.push({route,user:request.searchParams.get('userId'),token:this.accessToken()});
    return read.call(this,url);
   };
  }});
  const art=f.Home.root.querySelector('.mqh-slide.is-active img');
  assert(art&&f.Home.root.querySelector('[data-row="latestMovies"].mqh-skel')&&f.Home.root.querySelector('[data-row="genres"].mqh-skel'),
   'the mounted Home must have Featured artwork and two deferred rows');
  return{f,art,reads,calls,reply,result,signIn(user){token=user+'-token';f.setUser(user);}};
 };
 const release=async(f,art)=>{art.dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();};
 const checkReads=(reads,user)=>{
  assert.deepEqual([...new Set(reads.map(read=>read.route))].sort(),['Genres','Items']);
  assert(reads.every(read=>read.user===user&&read.token===user+'-token'),'the observed transport must use the active identity');
 };
 const control=await prepare(),controlStart=control.reads.length;
 await release(control.f,control.art);checkReads(control.reads.slice(controlStart),'outgoing');

 const {f,art,reads,calls,reply,result,signIn}=await prepare();
 const start=reads.length,actor=f.Data.scope(),marker={reason:'native menu'},replyValue={status:204};
 try{
  const pending=f.client.logout(marker);
  assert.equal(pending,result,'the native promise must be returned immediately');
  assert.equal(calls.length,1);assert.equal(calls[0].receiver,f.client);assert.deepEqual(calls[0].args,[marker]);
  await release(f,art);
  assert.equal(f.w.ApiClient,actor.client);assert.equal(f.client.serverId(),actor.server);
  assert.equal(f.client.getCurrentUserId(),actor.uid);assert.equal(f.client.accessToken(),'outgoing-token');
  assert.deepEqual(reads.slice(start),[],'no outgoing Items or Genres requests while the old credentials remain in the native client');
 }finally{reply.resolve(replyValue);assert.equal(await result,replyValue);}

 signIn('next');
 f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
 const replacement=f.Home.root.querySelector('.mqh-slide.is-active img'),nextStart=reads.length;
 assert(replacement&&replacement!==art,'the next actor has its own deferred Home');
 await release(f,replacement);checkReads(reads.slice(nextStart),'next');
});

const featuredDeadline=f=>{
 const deadline=f.w.Date.now()+1500;
 const jobs=[...f.timers].filter(([,task])=>task.at===deadline);
 assert.equal(jobs.length,1,'the current Home owns one Featured deadline');
 return jobs[0];
};

test('M-4 completed Featured artwork retires its pending 1.5 second fallback',async t=>{
 const f=await home(t,{rows:['continue','recent']}),[id]=featuredDeadline(f);
 await f.heroLoaded();
 assert.deepEqual(f.started,['recent']);
 assert(!f.timers.has(id),'settled artwork must cancel its pending fallback');
});

test('M-4 a repeated Featured completion never restarts the settled row drain',async t=>{
 const f=await home(t,{rows:['continue','recent']}),[,deadline]=featuredDeadline(f);
 const art=f.Home.root.querySelector('.mqh-slide.is-active img');
 await f.heroLoaded();await f.settle('recent');
 const next=f.Lazy.next;let drains=0;
 f.Lazy.next=function(root){drains++;return next.call(this,root);};
 art.dispatchEvent(new f.w.Event('error'));
 assert.equal(drains,0,'the paired artwork error must not reopen a settled render');
 deadline.fn();
 assert.equal(drains,0,'a queued copy of the retired deadline must not reopen a settled render');
 assert.deepEqual(f.started,['recent']);
});

test('M-4 Home teardown retires the pending Featured fallback and queued completions',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','recent']}}),[id,deadline]=featuredDeadline(f);
 const root=f.Home.root,art=root.querySelector('.mqh-slide.is-active img');
 f.Home.unmount(root.parentElement);
 assert(!root.isConnected);
 assert(!f.timers.has(id),'unmount must cancel the pending Featured fallback');
 await f.flush();
 let frames=0;const frame=f.w.requestAnimationFrame;
 f.w.requestAnimationFrame=function(callback){frames++;return frame.call(this,callback);};
 art.dispatchEvent(new f.w.Event('load'));deadline.fn();
 assert.equal(frames,0,'retired artwork cannot queue another render frame');
});

test('M-4 the Featured fallback opens rows once even if its artwork later loads',async t=>{
 const f=await home(t,{rows:['continue','recent']}),[id]=featuredDeadline(f);
 await f.advance(1500);await f.flush();assert.deepEqual(f.started,['recent']);
 assert(!f.timers.has(id));
 await f.settle('recent');
 const next=f.Lazy.next;let drains=0;
 f.Lazy.next=function(root){drains++;return next.call(this,root);};
 await f.heroLoaded();
 assert.equal(drains,0,'artwork that arrives after the fallback must not reopen the drain');
});

test('F-16 leaving Home stops loading more rows and coming back carries on',async t=>{
 const f=await home(t);await f.heroLoaded();const page=f.document.querySelector('#indexPage');
 page.classList.add('hide');await f.settle('recent');assert.equal(f.started.length,3,'nothing new starts for a Home nobody can see');
 page.classList.remove('hide');f.Services.resumeRows(f.Home.root);await f.flush();assert.equal(f.started.length,4);
});

test('F-16 a superseded render starts no more rows',async t=>{
 const f=await home(t);await f.heroLoaded();f.setUser('other');await f.settle('recent');assert.equal(f.started.length,3);
});

test('F-16 a row near the screen goes ahead of the queue',async t=>{
 const f=await home(t);await f.heroLoaded();
 const far=f.Home.root.querySelector('[data-row="rewatch"]');f.Lazy.io.fn([{target:far,isIntersecting:true}],f.Lazy.io);await f.flush();
 assert.deepEqual(f.started,['recent','latestMovies','latestShows','rewatch']);
});

test('F-16 a person saving data still loads rows as they scroll',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:ROWS},beforeRun:w=>{Object.defineProperty(w.navigator,'connection',{configurable:true,value:{saveData:true}});}});
 let later=0;f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));f.Data.recent=()=>{later++;return Promise.resolve(f.movies.slice(0,3));};
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();
 assert.equal(later,0);
});

test('F-16 the service scan never holds a place in the queue',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','services','recent','latestMovies','latestShows','gems']}}),started=[];
 f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));
 f.Services.groups=()=>{started.push('services');return new Promise(()=>{});};
 f.Data.recent=()=>{started.push('recent');return new Promise(()=>{});};f.Data.latest=kind=>{started.push(kind);return new Promise(()=>{});};f.Data.gems=()=>{started.push('gems');return new Promise(()=>{});};
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();
 assert.deepEqual(started,['services','recent','Movie','Series'],'three other rows still load beside it');
});

test('L-19 Home yields between service card batches and stops them after navigation',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','services'],serviceStyle:'rows'}});
 const groups=Array.from({length:7},(_,index)=>({key:'group'+index,name:'Group '+index,shows:f.movies.slice(index*5,index*5+5)}));
 f.Data.continueWatching=async()=>f.movies.slice(0,3);f.Services.groups=async()=>groups;
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();

 const frames=[];f.w.requestAnimationFrame=callback=>frames.push(callback);
 const nextFrame=async()=>{
  assert(frames.length,'Home requested another animation frame');
  frames.splice(0).forEach(callback=>callback(f.w.Date.now()));
  await new Promise(resolve=>setImmediate(resolve));
 };
 const filled=()=>Array.from(f.Home.root.querySelectorAll('.mqh-service-row'))
  .filter(row=>row.querySelector('.mqh-card[data-id]')).map(row=>row.dataset.row);
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));
 for(let frame=0;frame<8&&!filled().length;frame++)await nextFrame();
 assert.deepEqual(filled(),['svc-group0','svc-group1','svc-group2']);
 await nextFrame();
 assert.deepEqual(filled(),Array.from({length:6},(_,index)=>'svc-group'+index));

 f.w.history.replaceState({},'','#/details?id=movie0');await nextFrame();
 assert.equal(filled().length,6,'the old Home cannot consume another paint budget');
 f.w.history.replaceState({},'','#/home');f.Services.resumeRows(f.Home.root);await f.flush();
 assert.deepEqual(filled(),groups.map(group=>'svc-'+group.key));
});

test('F-16 a library change during the genre read retries, so the genres stay',async t=>{
 let notify,holding=true;const held=gate(),entered=gate();
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','genres']},
  beforeRun:(_w,client)=>{const subscribe=client.subscribe;client.subscribe=(types,fn)=>{if(types.includes('LibraryChanged'))notify=fn;return subscribe?subscribe(types,fn):()=>{};};},
  response:async route=>{
   if(route!=='Genres')return;
   if(holding){holding=false;entered.resolve();await held.promise;}
   return {Items:[{Id:'drama',Name:'Drama',ChildCount:9}],TotalRecordCount:1};
  }});
 f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));f.Data.genre=()=>Promise.resolve(f.movies.slice(0,8));
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();
 await within(entered.promise,10000,'Waiting for the genre read');notify();held.resolve();await f.flush();await f.advance(32);await f.flush();
 assert(f.Home.root.querySelector('.mqh-row[data-row="genre:Drama"]'),'the band survives a change that lands while it reads');
 assert.equal(f.Home.root.querySelector('.mqh-load-error'),null);
});

test('F-16 the services skeleton holds the height of its bar and heading until the scan arrives',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','services'],serviceStyle:'bar'}}),groups=gate();
 f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));f.Services.groups=()=>groups.promise;
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 const skeleton=f.Home.root.querySelector('[data-row="services"].mqh-skel');assert(skeleton);
 const held=skeleton.querySelector('.mqh-services--bar');
 assert(held&&held.querySelector('.mqh-svc-bar')&&held.querySelector('.mqh-svc-panel-head'),'the real row has these above its cards, so the skeleton must too');
 assert.equal(held.style.visibility,'hidden');assert.equal(held.getAttribute('aria-hidden'),'true');
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();
 groups.resolve([]);await f.flush();
 assert.equal(f.Home.root.querySelector('[data-row="services"].mqh-skel .mqh-services--bar'),null,'it goes with the skeleton');
});

test('F-16 a background tab waits, and carries on when it is shown again',async t=>{
 const f=await home(t);Object.defineProperty(f.document,'hidden',{configurable:true,get:()=>hidden});let hidden=true;
 await f.heroLoaded();assert.deepEqual(f.started,[],'nobody is watching this tab, so the server is left alone');
 hidden=false;f.document.dispatchEvent(new f.w.Event('visibilitychange'));await f.flush();
 assert.equal(f.started.length,3,'rows start once someone can see them');
});

test('F-16 only the first draw of a Home holds rows back for the genres',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','genres']}}),page=f.document.querySelector('#indexPage');
 f.Home.unmount(page.querySelector('#homeTab'));f.Home.cache=null;await f.Home.show(page);await f.flush();
 assert(f.Home.root.querySelector('.mqh-rows').classList.contains('mqh-genre-hold'),'nothing was on screen, so nothing can be pushed');
 await f.Home.render(f.Home.root);await f.flush();
 assert(!f.Home.root.querySelector('.mqh-rows').classList.contains('mqh-genre-hold'),'a rebuild replaces titles someone may be scrolled past');
});

for (const outcome of ['populated', 'empty', 'failed']) {
 test('T-PERF-4 the first Home render releases the genre hold when discovery is ' + outcome, async t => {
  const f = await runtime(t, { home: true, autoIntersect: false, config: { rows: ['genres', 'continue'] } });
  const page = f.document.querySelector('#indexPage');
  const result = gate();
  f.Data.genreList = async () => {
   await result.promise;
   if (outcome === 'failed') throw Error('offline');
   return outcome === 'populated' ? ['Drama'] : [];
  };
  f.Data.continueWatching = () => Promise.resolve(f.movies.slice(0, 3));
  f.Home.unmount(page.querySelector('#homeTab'));
  f.Home.cache = null;
  await f.Home.show(page);
  await f.flush();
  const rows = f.Home.root.querySelector('.mqh-rows');
  const slot = rows.querySelector('.mqh-slot');
  assert(slot.querySelector('[data-row="genres"].mqh-skel'), 'the original discovery skeleton is present');
  assert(slot.classList.contains('mqh-genre-pending'), 'only the pending genre band holds its following rows');

  result.resolve();
  await f.flush();
  await f.advance(32);
  await f.flush();
  assert(!rows.querySelector('.mqh-genre-pending'), 'the committed result releases its following rows');
  assert.equal(Boolean(rows.querySelector('[data-row="genre:Drama"]')), outcome === 'populated');
  assert.equal(slot.classList.contains('mqh-load-error'), outcome === 'failed');
  assert.equal(slot.isConnected, outcome !== 'empty');
 });
}

test('F-16 a row that arrives after clicking away waits for Home instead of building cards',async t=>{
 const f=await home(t);await f.heroLoaded();assert.equal(f.started.length,3);
 const skeleton=f.Home.root.querySelector('[data-row="recent"].mqh-skel');assert(skeleton);
 f.w.history.replaceState({},'','#/movies?topParentId=library');await f.settle('recent');
 assert.equal(f.started.length,3,'the next page gets the connections, even while Home is still on screen');
 assert.equal(skeleton.isConnected,true,'no cards are built for a page someone has left');
 assert.equal(f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]'),null);
 f.w.history.replaceState({},'','#/home');f.Services.resumeRows(f.Home.root);await f.flush();
 assert(f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]'),'the row appears on the way back');
 assert.equal(f.started.length,4,'and the queue carries on');
});

test('F-16 a row that retries while Home is left also waits for the way back',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','recent']}});
 let calls=0;f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));
 f.Data.recent=()=>++calls===1?Promise.reject(Error('offline')):Promise.resolve(f.movies.slice(0,8));
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();
 assert(f.Home.root.querySelector('.mqh-load-error'),'the first read failed');
 f.w.history.replaceState({},'','#/movies?topParentId=library');await f.advance(30000);await f.flush();
 assert.equal(calls,2,'the row retried on its own timer');
 assert.equal(f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]'),null,'no cards are built for a page someone has left');
 f.Services.resumeRows(f.Home.root);await f.flush();
 assert.equal(f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]'),null,'asking while still away changes nothing');
 f.w.history.replaceState({},'','#/home');f.Services.resumeRows(f.Home.root);await f.flush();
 assert(f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]'),'the row appears on the way back');
});

test('R-7 retired Recent rows cannot retry after the replacement Home loads', async t => {
 const f = await runtime(t, {home:true, autoIntersect:false, config:{rows:['recent']}});
 let failOld, reads = 0;
 const oldRead = new Promise((_, reject) => { failOld = reject; });
 f.Data.recent = () => ++reads === 1 ? oldRead : Promise.resolve(f.movies.slice(1,4));
 f.Home.cache = null;
 await f.Home.render(f.Home.root);
 await f.flush();
 const oldCache = f.Home.cache;
 assert.equal(reads, 1);

 f.Visibility.viewsGeneration++;
 f.Home.refreshAll('library-change');
 await f.flush();
 assert(oldCache.disposed);
 assert.equal(reads, 2, 'the replacement Home reads the new generation once');
 const current = f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]');
 assert(current, 'the replacement Home displays its Recent row');

 failOld(new f.VisibilityChangedError());
 await f.flush();
 assert.equal(reads, 2, 'a retired cache cannot dispatch a retry');
 assert.equal(f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]'), current);
});

test('R-7 a live Home staging record drops the replaced placeholder loader', async t=>{
 const f=await runtime(t,{home:true}),root=f.Home.root;
 const staging=f.createHomeRowStaging({root,lazy:f.Lazy,
  current:()=>true,homeRoute:()=>'/home',visible:()=>true,browsing:()=>false,phone:()=>false,
  frame:f.w.requestAnimationFrame,
  rowError:error=>assert.fail(error)});
 try {
  const placeholder=f.skeletonRow('recent','landscape');
  root.append(placeholder);
  let started=0;
  const load=()=>{ assert(placeholder.isConnected); started++; };
  placeholder._load=load;
  const stage=staging.stageRow();
  staging.watchRow(placeholder,stage);
  staging.commitRows();
  assert.equal(started,1);
  const replacement=f.el('section',{});
  staging.readyRow(stage,()=>placeholder.replaceWith(replacement),true);
  assert(replacement.isConnected&&!placeholder.isConnected);
  assert.equal(Object.values(stage).includes(load),false,
   'retaining the loader here also retains the detached placeholder');
 } finally {
  staging.releaseRender();
 }
});

test('M-4 retiring staged Home drops its queued first-paint frame',async t=>{
 const f=await runtime(t,{home:true}),frames=new Map(),cancelled=[];
 f.w.cancelAnimationFrame=id=>{cancelled.push(id);frames.delete(id);};
 const staging=f.createHomeRowStaging({root:f.Home.root,lazy:f.Lazy,
  current:()=>true,homeRoute:()=>'/home',visible:()=>true,browsing:()=>false,phone:()=>false,
  frame:callback=>{frames.set(0,callback);return 0;},
  rowError:error=>assert.fail(error)});
 staging.heroReady(null);
 const stage=staging.stageRow();
 staging.readyRow(stage,()=>{},true);
 assert.equal(frames.size,1,'the first populated batch schedules a browser frame');
 staging.releaseRender();
 assert.deepEqual(cancelled,[0],'even a zero-valued native handle belongs to the retired Home');
 assert.equal(frames.size,0);
 staging.releaseRender();
 assert.deepEqual(cancelled,[0],'releasing an already retired render is a no-op for its frame');
});

test('M-4 a retired Home render cannot publish queued retry rows',async t=>{
 const f=await runtime(t,{home:true}),root=f.Home.root;
 let onHome=true;
 const applied=[];
 const staging=f.createHomeRowStaging({
  root,lazy:f.Lazy,current:()=>true,homeRoute:()=>onHome?'/home':null,
  visible:()=>true,browsing:()=>false,phone:()=>false,frame:f.w.requestAnimationFrame,
  rowError:error=>assert.fail(error)
 });
 const first=staging.stageRow(),second=staging.stageRow();
 staging.readyRow(first,()=>{},true);
 staging.readyRow(second,()=>{},true);

 onHome=false;
 staging.readyRow(first,()=>{
  applied.push('first');
  staging.releaseRender();
 },true);
 staging.readyRow(second,()=>applied.push('second'),true);
 assert.deepEqual(applied,[],'retries stay queued away from Home');

 onHome=true;
 staging.drainRows();
 assert.deepEqual(applied,['first'],'retiring during the first commit drops later retry callbacks');
 staging.readyRow(second,()=>applied.push('late'),true);
 staging.drainRows();
 assert.deepEqual(applied,['first'],'retired render ignores new retry completions');
});

for (const retire of [true, false]) test(`M-4 ${retire ? 'retiring' : 'continuing'} Home handles synchronous row slots at the next frame`, async t => {
 const f=await runtime(t,{home:true}),frames=new Map(),started=[];
 const queued=['services','svc-first','svc-second','svc-third','next'].map(key=>f.el('div',{'data-row':key}));
 let handle=0;
 const frame=callback=>{const id=handle++;frames.set(id,callback);return id;};
 const advanceFrame=()=>{const callbacks=[...frames.values()];frames.clear();callbacks.forEach(callback=>callback(0));};
 f.w.cancelAnimationFrame=id=>{frames.delete(id);};
 const staging=f.createHomeRowStaging({root:f.Home.root,
  lazy:{next:()=>queued[0]||null,load:node=>{started.push(queued.shift().dataset.row);assert.equal(node.dataset.row,started.at(-1));}},
  current:()=>true,homeRoute:()=>'/home',visible:()=>true,browsing:()=>false,phone:()=>false,
  frame});
 const first=staging.stageRow();
 staging.readyRow(first,()=>{},true);
 staging.heroReady(null);
 advanceFrame();
 assert.deepEqual(started,['services','svc-first','svc-second','svc-third'],'the catalog consumes no load slot');
 assert(frames.size>0,'synchronous row fills still yield before more rows start');

 if (retire) {
  const dequeued=[...frames.values()];
  staging.releaseRender();
  assert.equal(frames.size,0,'a retired Home must release the queued frame');
  dequeued.forEach(callback=>callback(0));
  await Promise.resolve();
  assert.equal(started.length,4,'a dequeued frame cannot resume a retired Home');
 } else {
  assert.equal(frames.size,1,'the synchronous fills share one frame');
  advanceFrame();
  assert.equal(started.at(-1),'next','the next row can start after a paint');
  staging.releaseRender();
 }
});

test('R-7 a staged Home feed still recovers after a second failed read', async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','recent']}});
 let calls=0;
 f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));
 f.Data.recent=()=>++calls<=2?Promise.reject(Error('offline')):Promise.resolve(f.movies.slice(0,8));
 f.Home.cache=null;
 await f.Home.render(f.Home.root);await f.flush();
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));
 await f.advance(32);await f.flush();
 assert.equal(calls,1);
 await f.advance(30000);await f.flush();
 assert.equal(calls,2);
 assert(f.Home.root.querySelector('[data-row="recent"].mqh-load-error'));
 await f.advance(120000);await f.flush();
 assert.equal(calls,3);
 assert(f.Home.root.querySelector('[data-row="recent"] .mqh-card[data-id]'));
});

test('F-16 a Home on an address Velvetfin does not recognise still fills',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','recent','latestMovies']}});
 f.w.history.replaceState({},'',f.w.location.pathname);
 f.Data.continueWatching=()=>Promise.resolve(f.movies.slice(0,3));f.Data.recent=()=>Promise.resolve(f.movies.slice(0,3));f.Data.latest=()=>Promise.resolve(f.movies.slice(0,3));
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 assert(f.Home.root.querySelector('[data-row="continue"] .mqh-card[data-id]'),'the first row never waits for the address');
 f.Home.root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));await f.advance(32);await f.flush();
 assert.equal(f.Home.root.querySelectorAll('.mqh-row.mqh-skel').length,0,'and the rest fill: only leaving a Home address counts as leaving');
});
