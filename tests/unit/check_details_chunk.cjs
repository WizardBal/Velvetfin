'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {assetPath,structureSource}=require('../../tools/test_assets.cjs');
const {instrument}=require('../../tools/instrument.cjs');

function instrumentedChunk(){
 const file=assetPath('details.js',__filename);
 return instrument(fs.readFileSync(file,'utf8'),file);
}

function captureDetailsScripts(f){
 const addedScripts=[];
 const appendHead=f.document.head.appendChild.bind(f.document.head);
 f.document.head.appendChild=node=>{
  if(node?.tagName==='SCRIPT'&&String(node.getAttribute('src')||'').includes('details.js'))addedScripts.push(node);
  return appendHead(node);
 };
 const append=f.document.head.append.bind(f.document.head);
 f.document.head.append=(...nodes)=>{
  for(const node of nodes){
   if(node?.tagName==='SCRIPT'&&String(node.getAttribute('src')||'').includes('details.js'))addedScripts.push(node);
  }
  return append(...nodes);
 };
 return addedScripts;
}

test('T-PERF-1 velvetfin.js excludes Details surface implementation modules',()=>{
 const mainSource=structureSource('velvetfin.js');
 for(const symbol of ['createDetailsController','createTrackSelects','createCollectionModal','arrangeDetailsLayout']){
  assert(!mainSource.includes(symbol),`main bundle must not embed ${symbol}`);
 }
 const chunkSource=structureSource('details.js');
 assert(chunkSource.includes('createDetailsController'),'details.js must own createDetailsController');
});

test('T-PERF-1 Details surface stays lazy at startup, handles no-ops before load, retries after error, and replays queued calls once details.js loads',async t=>{
 const chunkCode=instrumentedChunk();
 const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(w){
  const mainTag=w.document.createElement('script');
  mainTag.setAttribute('src','https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
  w.document.head.append(mainTag);
 }});
 const addedScripts=captureDetailsScripts(f);
 const rejections=[];
 const onUnhandled=reason=>{rejections.push(reason);};
 process.on('unhandledRejection',onUnhandled);
 t.after(()=>process.removeListener('unhandledRejection',onUnhandled));

 const page=f.document.getElementById('itemDetailPage');
 assert.equal(addedScripts.length,0,'cold startup must not request details.js');
 assert.equal(f.Details.page,null);
 assert.equal(f.Details.id,null);
 assert.equal(f.Details.modal,null);

 // Safe pre-load no-op methods must not load details.js, while refreshTheme forwards to LibraryHover.
 let hoverRefreshes=0;
 const origHoverRefresh=f.LibraryHover.refresh;
 f.LibraryHover.refresh=()=>{hoverRefreshes++;return origHoverRefresh.call(f.LibraryHover);};
 f.Details.hide(page);
 f.Details.invalidate(page);
 f.Details.restore(page);
 f.Details.refreshTheme();
 assert.equal(hoverRefreshes,1,'pre-mount refreshTheme still refreshes LibraryHover');
 f.Details.closeModal();
 f.Details.openCollection();
 f.Details.sweep();
 f.Details.watchClient();
 f.Details.prepareMovedScrollers(page);
 assert.equal(f.Details.synopsisText(page),'');
 f.TrackSelects.close();
 const disposePreloadTracks=f.TrackSelects.mount(page);
 disposePreloadTracks();
 f.TrackSelects.open({select:null});
 assert.equal(addedScripts.length,0);

 // Opening Details triggers one deferred details.js request and deduplicates concurrent apply/syncLayout/arrange calls.
 f.Details.prepare(page,{id:'movie0'});
 f.Details.apply(f.movies[0]);
 f.Details.syncLayout(page);
 f.Details.arrange(page);
 await Promise.resolve();
 assert.equal(addedScripts.length,1);
 assert.equal(addedScripts[0].defer,true);
 assert.equal(addedScripts[0].getAttribute('src'),'https://jellyfin.test/web/velvetfin/details.js?v=test123');

 // Network error removes failed script tag cleanly without unhandled rejections and permits retry.
 addedScripts[0].dispatchEvent(new f.w.Event('error'));
 await f.flush();
 assert.equal(f.document.querySelectorAll('script[src*="details.js"]').length,0);
 assert.equal(rejections.length,0);

 f.Details.prepare(page,{id:'movie0'});
 f.Details.apply(f.movies[0]);
 await Promise.resolve();
 assert.equal(addedScripts.length,2);

 vm.runInContext(chunkCode,f.context);
 addedScripts[1].dispatchEvent(new f.w.Event('load'));
 await f.flush();
 assert.equal(f.Details.page,page);
 assert.equal(f.Details.id,'movie0');
 assert(page.classList.contains('mq-detail-layout'),'queued Details calls enhance page once details.js loads');

 // Subsequent calls run synchronously without additional requests.
 f.Details.refreshTheme();
 f.Details.restore(page);
 assert.equal(addedScripts.length,2);
});

test('T-PERF-1 Details chunk load ignores stale replay after hide or account switch and mounts pre-registered chunk directly',async t=>{
 const chunkCode=instrumentedChunk();
 {
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  f.Details.apply(f.movies[0]);
  f.Details.hide(page);
  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert(!page.classList.contains('mq-detail-layout'),'hide before load cancels queued enhancement');
 }
 {
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  f.Details.apply(f.movies[0]);
  f.setUser('other-viewer');
  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert(!page.classList.contains('mq-detail-layout'),'account switch before load cancels queued enhancement');
 }
 {
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  vm.runInContext(chunkCode,f.context);
  f.Details.prepare(page,{id:'movie0'});
  f.Details.apply(f.movies[0]);
  await f.flush();
  assert.equal(addedScripts.length,0,'pre-registered chunk mounts without injecting another script tag');
  assert(page.classList.contains('mq-detail-layout'));
 }
});

test('T-PERF-1 pending getItem wrapper captures pre-load and cross-load responses only for owning actor',async t=>{
 const chunkCode=instrumentedChunk();
 {
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  const item=await f.client.getItem('viewer','movie0');
  assert(Boolean(f.stateRequest(item)),'owning pre-load getItem response receives provenance stamp');
  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert(page.classList.contains('mq-detail-layout'),'item resolved before chunk load replays once mounted');
 }
 {
  let resolveItem;
  const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(_w,client){
   client.getItem=()=>new Promise(resolve=>{resolveItem=resolve;});
  }});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  const pendingRequest=f.client.getItem('viewer','movie0');
  await Promise.resolve();
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert(!page.classList.contains('mq-detail-layout'),'layout waits until in-flight getItem resolves');
  resolveItem({...f.movies[0]});
  await pendingRequest;
  await f.flush();
  assert(page.classList.contains('mq-detail-layout'),'in-flight getItem started before load still enhances after mount');
 }
 {
  let resolveItem;
  const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(_w,client){
   client.getItem=()=>new Promise(resolve=>{resolveItem=resolve;});
  }});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  const pendingAfterReset=f.client.getItem('viewer','movie0');
  await Promise.resolve();
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  page.remove();
  f.Details.sweep();
  resolveItem({...f.movies[0]});
  await pendingAfterReset;
  await f.flush();
  assert(!page.classList.contains('mq-detail-layout'),'in-flight getItem resolving after page invalidation stays ignored');
 }
 {
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  await f.client.getItem('wrong-user','movie0');
  await Promise.resolve();
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert(!page.classList.contains('mq-detail-layout'),'wrong-user getItem response is never applied');
 }
});

test('T-PERF-1 shell runtime covers client swap, direct syncLayout/arrange replay, and error isolation',async t=>{
 const chunkCode=instrumentedChunk();
 {
  // apply before prepare triggers load safely with no queued page, and arrange-only replays on load.
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.apply(f.movies[0]);
  f.Details.arrange(page);
  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert(page.classList.contains('mq-detail-layout'),'queued arrange replays on active page after chunk loads');
 }
 {
  // syncLayout-only replay with no getItem call exercises sync branch directly;
  // external client.getItem wrapper before hide covers non-matching wrapper restore + null pending page.
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  const shellGetItem=f.client.getItem;
  f.client.getItem=(...args)=>shellGetItem.apply(f.client,args);
  f.Details.hide(page);
  const afterHide=await f.client.getItem('viewer','movie0');
  assert.equal(afterHide.Id,'movie0');

  f.Details.prepare(page,{id:'movie0'});
  f.Details.syncLayout(page);
  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert(page._mqDetailActor,'syncLayout-only replay runs after chunk mounts');
 }
 {
  // syncLayout-only replay, watchClient idempotence + swap + error isolation.
  const warnings=[];
  const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(w){
   w.console={...w.console,warn:(...args)=>warnings.push(args)};
  }});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page);
  f.Details.prepare(page,{id:'movie0'});
  f.Details.syncLayout(page);
  f.Details.watchClient();
  // Calling wrapped getItem with a mismatched receiver or missing item skips stamping without crashing.
  const unbound=f.client.getItem;
  const foreignResult=await unbound.call({},'viewer','movie0');
  assert.equal(foreignResult.Id,'movie0');
  assert.equal(f.stateRequest(foreignResult),undefined);
  const missingResult=await f.client.getItem('viewer','does-not-exist');
  assert.equal(missingResult,null);

  // Swap to a client without getItem, then swap to a working client.
  const origIsCurrent=f.UserState.isCurrentRevision;
  const clientWithoutGet={serverId:()=>'server',getCurrentUserId:()=>'viewer'};
  f.w.ApiClient=clientWithoutGet;
  f.Details.watchClient();
  const secondClient={serverId:()=>'server',getCurrentUserId:()=>'viewer',getItem:async()=>({...f.movies[0]})};
  f.w.ApiClient=secondClient;
  f.Details.watchClient();
  f.UserState.isCurrentRevision=()=>{throw Error('forced pending publish error');};
  const failedPublish=await secondClient.getItem('viewer','movie0');
  assert.equal(failedPublish.Id,'movie0','error in pending detail enhancement retains native item');
  assert(warnings.some(args=>String(args[0]).includes('details enhancement failed')));
  f.UserState.isCurrentRevision=origIsCurrent;
  f.w.ApiClient=f.client;
  f.Details.watchClient();

  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(f.Details.page,null,'a mid-load client swap permanently retires the prior pending replay even after the original client returns');
  assert.equal(page._mqDetailActor,undefined);
  f.Details.prepare(page,{id:'movie0'});
  f.Details.syncLayout(page);
  assert.equal(f.Details.page,page);
  assert(page._mqDetailActor,'mounted Details controller handles a fresh syncLayout after a retired mid-load swap');
 }
});

test('F-15 pre-mount pending getItem for item A cannot overwrite reused page prepared for item B or after relogin',async t=>{
 const chunkCode=instrumentedChunk();
 {
  const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(_w,client){
   client.getItem=(_uid,id)=>Promise.resolve({...f.movies[0],Id:id,Name:'Item '+id,BackdropImageTags:['art-'+id]});
  }});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  await f.client.getItem('viewer','movie0');
  f.Details.prepare(page,{id:'movie1'});
  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(f.Details.id,'movie1');
  assert.equal(page._mqDetailItem ?? null,null,'resolved item A must be cleared when preparing item B before details.js loads');
 }
 {
  let resolveOld;
  const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(_w,client){
   client.getItem=()=>new Promise(r=>{resolveOld=r;});
  }});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  const req=f.client.getItem('viewer','movie0');
  f.Details.hide(page);
  f.Details.prepare(page,{id:'movie0'});
  resolveOld({...f.movies[0],BackdropImageTags:['stale-art']});
  await req;
  await Promise.resolve();
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(page._mqDetailItem ?? null,null,'stale getItem from hidden view cannot apply after reopening the same item');
 }
 {
  let resolveOld;
  const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(_w,client){
   client.getItem=()=>new Promise(r=>{resolveOld=r;});
  }});
  const addedScripts=captureDetailsScripts(f);
  const page=f.document.getElementById('itemDetailPage');
  f.Details.prepare(page,{id:'movie0'});
  const req=f.client.getItem('viewer','movie0');
  f.setUser(null);
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  f.setUser('viewer');
  f.w.dispatchEvent(new f.w.Event('hashchange'));
  f.Details.prepare(page,{id:'movie0'});
  resolveOld({...f.movies[0]});
  await req;
  await Promise.resolve();
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(page._mqDetailItem ?? null,null,'item from signed-out previous session must not populate new same-user session');
 }
});
