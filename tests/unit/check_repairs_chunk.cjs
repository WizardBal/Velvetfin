'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {assetPath,structureSource}=require('../../tools/test_assets.cjs');
const {instrument}=require('../../tools/instrument.cjs');

function instrumentedChunk(){
 const file=assetPath('repairs.js',__filename);
 return instrument(fs.readFileSync(file,'utf8'),file);
}

function captureRepairScripts(f){
 const addedScripts=[];
 const appendHead=f.document.head.appendChild.bind(f.document.head);
 f.document.head.appendChild=node=>{
  if(node?.tagName==='SCRIPT'&&String(node.getAttribute('src')||'').includes('repairs.js'))addedScripts.push(node);
  return appendHead(node);
 };
 const append=f.document.head.append.bind(f.document.head);
 f.document.head.append=(...nodes)=>{
  for(const node of nodes){
   if(node?.tagName==='SCRIPT'&&String(node.getAttribute('src')||'').includes('repairs.js'))addedScripts.push(node);
  }
  return append(...nodes);
 };
 return addedScripts;
}

test('T-PERF-1 velvetfin.js excludes native accessibility repair implementations',()=>{
 const mainSource=structureSource('velvetfin.js');
 for(const symbol of [
  'createNativeAdminControls','createNativePlaybackControls','createNativeEditorControls',
  'createNativeCardLabels','createNativeLibraryControls','createMetadataTree'
 ]){
  assert(!mainSource.includes(symbol),`main bundle must not embed ${symbol}`);
 }
 const chunkSource=structureSource('repairs.js');
 assert(chunkSource.includes('createRepairsChunk'),'repairs.js must own createRepairsChunk');
 assert(chunkSource.includes('createNativeAdminControls'),'repairs.js must own createNativeAdminControls');
});

test('T-PERF-1 repairs stay lazy on cold Home, handle synchronous video backdrop reset, retry errors, and replay queued DOM repairs',async t=>{
 const chunkCode=instrumentedChunk();
 let backdropMode=null;
 const f=await runtime(t,{home:true,preloadChunks:false,beforeRun(w){
  const mainTag=w.document.createElement('script');
  mainTag.setAttribute('src','https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
  w.document.head.append(mainTag);
  w.Dashboard={setBackdropTransparency(mode){backdropMode=mode;}};
 }});
 const addedScripts=captureRepairScripts(f);
 const rejections=[];
 const onUnhandled=reason=>{rejections.push(reason);};
 process.on('unhandledRejection',onUnhandled);
 t.after(()=>process.removeListener('unhandledRejection',onUnhandled));

 assert.equal(addedScripts.length,0,'cold Home startup must not request repairs.js');
 assert.equal(f.MetadataTree.active,null);

 // Non-matching Home mutations, non-editor pages, and non-video shown calls never trigger repairs.js.
 const header=f.document.querySelector('.skinHeader');
 header.classList.add('hide');
 const genericPage=f.el('div',{class:'page libraryPage'},f.el('span',{text:'plain'}));
 f.document.body.append(genericPage);
 f.MetadataTree.mount(genericPage);
 f.MetadataTree.stop(genericPage);
 f.NativePlaybackControls.shown(null);
 f.NativePlaybackControls.shown(genericPage);
 // Synchronous restoreBackground still runs before repairs.js loads (on a departing videoOsdPage node).
 const videoPage=f.el('div',{id:'videoOsdPage',class:'page hide'},f.el('button',{class:'btnPause'}));
 f.NativePlaybackControls.restoreBackground(genericPage);
 f.NativePlaybackControls.restoreBackground(videoPage);
 assert.equal(backdropMode,null,'restoreBackground stays idle without transparentDocument');
 f.document.documentElement.classList.add('transparentDocument');
 const savedDashboard=f.w.Dashboard;
 f.w.Dashboard=null;
 f.NativePlaybackControls.restoreBackground(videoPage);
 f.w.Dashboard=savedDashboard;
 f.NativePlaybackControls.restoreBackground(videoPage);
 assert.equal(backdropMode,'none','restoreBackground runs synchronously without loading repairs.js');
 backdropMode=null;
 f.document.documentElement.classList.remove('transparentDocument');
 f.MetadataTree.stop();
 await f.flush();
 assert.equal(addedScripts.length,0);

 // Opening a metadata editor page or active video OSD page triggers one deferred repairs.js request.
 f.document.body.append(videoPage);
 const editorPage=f.el('div',{class:'page metadataEditorPage'},
  f.el('div',{class:'libraryTree'},
   f.el('li',{class:'jstree-node jstree-open'},
    f.el('i',{class:'jstree-ocl','aria-expanded':'true'}),
    f.el('a',{class:'jstree-anchor',role:'treeitem',text:'Movie'}))),
  f.el('form',{class:'editItemMetadataForm'},f.el('button',{type:'button',class:'btnRemoveFromEditorList',text:''}))
 );
 f.document.body.append(editorPage);
 f.MetadataTree.mount(editorPage);
 videoPage.classList.remove('hide');
 f.NativePlaybackControls.shown(videoPage);
 await f.flush();
 assert.equal(addedScripts.length,1);
 assert.equal(addedScripts[0].defer,true);
 assert.equal(addedScripts[0].getAttribute('src'),'https://jellyfin.test/web/velvetfin/repairs.js?v=test123');

 // Network error removes the failed script tag cleanly without unhandled rejections and permits retry.
 addedScripts[0].dispatchEvent(new f.w.Event('error'));
 await f.flush();
 assert.equal(f.document.querySelectorAll('script[src*="repairs.js"]').length,0);
 assert.equal(rejections.length,0);

 f.MetadataTree.mount(editorPage);
 await Promise.resolve();
 assert.equal(addedScripts.length,2);

 vm.runInContext(chunkCode,f.context);
 addedScripts[1].dispatchEvent(new f.w.Event('load'));
 await f.flush();
 assert(f.MetadataTree.active,'loaded chunk mounts MetadataTree');
 assert.equal(editorPage.querySelector('.jstree-anchor').getAttribute('aria-expanded'),'true');
 assert(!editorPage.querySelector('.jstree-ocl').hasAttribute('aria-expanded'));
 assert.equal(editorPage.querySelector('button.btnRemoveFromEditorList').getAttribute('aria-label'),'Remove entry');
 assert.equal(videoPage.querySelector('.btnPause').getAttribute('aria-label'),'Play or pause');

 // Subsequent calls run synchronously without additional network requests.
 f.MetadataTree.stop(editorPage);
 assert.equal(f.MetadataTree.active,null);
 assert.equal(addedScripts.length,2);
});

test('T-PERF-1 repairs chunk cancels stopped queued targets, covers native routes, and mounts pre-registered chunk directly',async t=>{
 const chunkCode=instrumentedChunk();
 {
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureRepairScripts(f);
  const editorPage=f.el('div',{class:'page metadataEditorPage'},
   f.el('div',{class:'libraryTree'},f.el('li',{class:'jstree-node'},f.el('a',{class:'jstree-anchor',role:'treeitem'})))
  );
  f.document.body.append(editorPage);
  f.MetadataTree.mount(editorPage);
  f.MetadataTree.stop(editorPage);
  await Promise.resolve();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(f.MetadataTree.active,null,'stop before load cancels mounting pending metadata tree');
 }
 {
  // Library header on movie route + admin log route + live mutations on playback/cards/guide/admin.
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureRepairScripts(f);
  f.w.location.hash='#/movies?topParentId=movies';
  const appBar=f.el('div',{class:'MuiAppBar-root'},
   f.el('div',{class:'MuiToolbar-root padded-left padded-right'},
    f.el('button',{type:'button',class:'MuiButton-contained'},
     f.el('svg',{class:'MuiSvgIcon-root'},f.el('path',{d:'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z'}))))
  );
  const libPage=f.el('div',{class:'page libraryPage'},
   f.el('div',{class:'listPaging'},f.el('button',{type:'button',class:'btnNextPage'})),
   f.el('div',{class:'card','data-id':'c1'},
    f.el('div',{class:'cardContent'},f.el('div',{class:'itemLinearProgress',role:'progressbar'})))
  );
  f.document.body.append(appBar,libPage);
  await f.flush();
  assert.equal(addedScripts.length,1,'library MuiAppBar triggers repairs.js load');
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(appBar.querySelector('button').getAttribute('aria-label'),'New collection');
  assert.equal(libPage.querySelector('.btnNextPage').getAttribute('aria-label'),'Next page');
  assert.equal(libPage.querySelector('.itemLinearProgress').getAttribute('aria-label'),'Playback progress');
 }
 {
  // Dashboard log route + Live TV guide route + pre-load video shown cleared by non-video shown.
  let backdropReset=null;
  const f=await runtime(t,{home:false,preloadChunks:false,beforeRun(w){
   w.Dashboard={setBackdropTransparency(mode){backdropReset=mode;}};
  }});
  const addedScripts=captureRepairScripts(f);
  f.document.documentElement.classList.add('transparentDocument');
  const transientVideo=f.el('div',{id:'videoOsdPage',class:'page'});
  const nextPage=f.el('div',{id:'homePage',class:'page'});
  f.document.body.append(transientVideo,nextPage);
  f.NativePlaybackControls.shown(transientVideo);
  f.NativePlaybackControls.shown(nextPage);
  assert.equal(backdropReset,'none');
  f.document.documentElement.classList.remove('transparentDocument');
  f.w.location.hash='#/dashboard/logs/file?name=log.txt';
  const drawer=f.el('div',{class:'MuiDrawer-root'});
  const logNode=f.el('pre');
  const logPage=f.el('div',{id:'logPage',class:'page'},f.el('code',null,logNode));
  f.document.body.append(drawer,logPage);
  f.Customize.watch();
  await f.flush();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(logNode.getAttribute('tabindex'),'0');
 }
 {
  // Startup repair on #/livetv focuses guide headers via onNodes and requests repairs.js once.
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureRepairScripts(f);
  f.w.location.hash='#/livetv';
  const guide=f.el('div',{class:'timeslotHeaders scrollX guideScroller'});
  f.document.body.append(guide);
  f.Customize.watch();
  await f.flush();
  assert.equal(addedScripts.length,1);
  vm.runInContext(chunkCode,f.context);
  addedScripts[0].dispatchEvent(new f.w.Event('load'));
  await f.flush();
  assert.equal(guide.getAttribute('tabindex'),'0');
 }
 {
  const f=await runtime(t,{home:false,preloadChunks:false});
  const addedScripts=captureRepairScripts(f);
  vm.runInContext(chunkCode,f.context);
  const videoPage=f.el('div',{id:'videoOsdPage',class:'page'},f.el('button',{class:'btnPause'}));
  f.document.body.append(videoPage);
  f.NativePlaybackControls.shown(videoPage);
  await f.flush();
  assert.equal(addedScripts.length,0,'pre-registered chunk mounts synchronously without script tag');
  assert.equal(videoPage.querySelector('.btnPause').getAttribute('aria-label'),'Play or pause');
 }
});
