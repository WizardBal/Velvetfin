'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {assetPath,structureSource}=require('../../tools/test_assets.cjs');
const {instrument}=require('../../tools/instrument.cjs');

function instrumentedChunk(){
 const file=assetPath('customize.js',__filename);
 return instrument(fs.readFileSync(file,'utf8'),file);
}

function captureInjectedScripts(f){
 const addedScripts=[];
 const appendHead=f.document.head.appendChild.bind(f.document.head);
 f.document.head.appendChild=node=>{
  if(node?.tagName==='SCRIPT'&&String(node.getAttribute('src')||'').includes('customize.js'))addedScripts.push(node);
  return appendHead(node);
 };
 const append=f.document.head.append.bind(f.document.head);
 f.document.head.append=(...nodes)=>{
  for(const node of nodes){
   if(node?.tagName==='SCRIPT'&&String(node.getAttribute('src')||'').includes('customize.js'))addedScripts.push(node);
  }
  return append(...nodes);
 };
 return addedScripts;
}

test('T-PERF-1 velvetfin.js excludes Customize panel implementation modules',()=>{
 const mainSource=structureSource('velvetfin.js');
 for(const symbol of ['createCustomizeController','createCustomizeSections','createServiceEditor']){
  assert(!mainSource.includes(symbol),`main bundle must not embed ${symbol}`);
 }
 const chunkSource=structureSource('customize.js');
 assert(chunkSource.includes('createCustomizeController'),'customize.js must own createCustomizeController');
});

test('T-PERF-1 Customize panel loads lazily from customize.js preserving version, deduplicating, retrying, and aborting on account switch',async t=>{
 const chunkCode=instrumentedChunk();
 const f=await runtime(t,{home:true,preloadChunks:false,beforeRun(w){
  const mainTag=w.document.createElement('script');
  mainTag.setAttribute('src','https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
  w.document.head.append(mainTag);
 }});
 const addedScripts=captureInjectedScripts(f);
 const scriptTags=()=>[...f.document.querySelectorAll('script[src*="customize.js"]')];

 assert.equal(scriptTags().length,0,'cold Home startup must not request customize.js');
 assert.equal(f.document.querySelectorAll('#velvetfin-customize').length,0,'cold Home startup must not request customize.css');
 assert(f.document.querySelector('.mqx-hbtn'),'Customize header button attaches before customize.js loads');

 const first=f.Customize.show();
 const duplicate=f.Customize.show();
 await Promise.resolve();
 assert.equal(addedScripts.length,1,'concurrent Customize openings inject only one customize.js script');
 assert.equal(addedScripts[0].defer,true);
 assert.equal(addedScripts[0].getAttribute('src'),'https://jellyfin.test/web/velvetfin/customize.js?v=test123');

 addedScripts[0].dispatchEvent(new f.w.Event('error'));
 await assert.rejects(Promise.all([first,duplicate]));
 assert.equal(scriptTags().length,0,'failed customize.js script tag is removed so retry is clean');

 const retry=f.Customize.show();
 await Promise.resolve();
 assert.equal(addedScripts.length,2,'retry injects a fresh customize.js script after error');
 f.setUser('other-viewer');
 vm.runInContext(chunkCode,f.context);
 addedScripts[1].dispatchEvent(new f.w.Event('load'));
 await retry.catch(()=>{});
 await f.flush();
 assert.equal(f.document.querySelector('.mqx-panel'),null,'account switch during chunk load prevents opening Customize for the stale actor');

 await f.Customize.show();
 await f.flush();
 assert.equal(addedScripts.length,2,'subsequent Customize open reuses the loaded chunk without another script request');
 assert(f.document.querySelector('.mqx-panel'),'Customize panel opens after customize.js is loaded');
 const styleLinks=[...f.document.querySelectorAll('#velvetfin-customize')];
 assert.equal(styleLinks.length,1,'opening Customize injects customize.css once');
 assert.equal(styleLinks[0].getAttribute('rel'),'stylesheet');
 assert.equal(styleLinks[0].getAttribute('href'),'https://jellyfin.test/web/velvetfin/customize.css?v=test123');
 f.document.querySelector('.mqx-x').click();
 await f.flush();
 await f.Customize.show();
 await f.flush();
 assert.equal(f.document.querySelectorAll('#velvetfin-customize').length,1,'reopening Customize does not duplicate customize.css');
 f.document.querySelector('.mqx-x').click();
 await f.flush();
 styleLinks[0].dispatchEvent(new f.w.Event('error'));
 assert.equal(f.document.querySelectorAll('#velvetfin-customize').length,0,'failed customize.css tag is removed for retry');
 await f.Customize.show();
 await f.flush();
 assert.equal(f.document.querySelectorAll('#velvetfin-customize').length,1,'reopening Customize after error re-injects customize.css');
});

test('T-PERF-1 chunk loader handles fallback URLs, unregistered chunk scripts, pre-registered chunks, and header click failure recovery',async t=>{
 const chunkCode=instrumentedChunk();
 const f=await runtime(t,{home:true,preloadChunks:false});
 const addedScripts=captureInjectedScripts(f);
 const rejections=[];
 const onUnhandled=reason=>{rejections.push(reason);};
 process.on('unhandledRejection',onUnhandled);
 t.after(()=>process.removeListener('unhandledRejection',onUnhandled));

 f.document.querySelector('.mqx-hbtn').click();
 await Promise.resolve();
 assert.equal(addedScripts.length,1);
 assert.equal(addedScripts[0].getAttribute('src'),'velvetfin/customize.js','fallback URL resolves cleanly without a velvetfin.js tag');

 // Load event without executing customize.js rejects, cleans tag, and causes no unhandled rejection from header click.
 addedScripts[0].dispatchEvent(new f.w.Event('load'));
 await f.flush();
 assert.equal(f.document.querySelectorAll('script[src*="customize.js"]').length,0);
 assert.equal(rejections.length,0,'header click handles failed chunk load without unhandled rejections');

 // Retry via header click after chunk registers.
 f.document.querySelector('.mqx-hbtn').click();
 await Promise.resolve();
 assert.equal(addedScripts.length,2);
 vm.runInContext(chunkCode,f.context);
 addedScripts[1].dispatchEvent(new f.w.Event('load'));
 await f.flush();
 assert(f.document.querySelector('.mqx-panel'),'header click opens Customize once customize.js registers');

 // Executing customize.js independently (e.g. external script tag) before first open skips adding another script tag.
 const pre=await runtime(t,{home:true,preloadChunks:false});
 const preScripts=captureInjectedScripts(pre);
 vm.runInContext(chunkCode,pre.context);
 const existingSheet=pre.document.createElement('link');
 existingSheet.id='velvetfin-customize';
 existingSheet.rel='stylesheet';
 existingSheet.disabled=true;
 existingSheet.dataset.href='velvetfin/customize.css?v=pre';
 pre.document.head.append(existingSheet);
 await pre.Customize.show();
 await pre.flush();
 assert.equal(preScripts.length,0,'already-registered chunk factory opens without injecting another script tag');
 assert(pre.document.querySelector('.mqx-panel'));
 assert.equal(existingSheet.getAttribute('href'),'velvetfin/customize.css?v=pre','disabled data-href link activates on Customize open');
 assert.equal(existingSheet.disabled,false);

 // Two concurrent opens that both resolve after one customize.js load mount once cleanly.
 const dual=await runtime(t,{home:true,preloadChunks:false});
 const dualScripts=captureInjectedScripts(dual);
 const openA=dual.Customize.show();
 const openB=dual.Customize.show();
 await Promise.resolve();
 assert.equal(dualScripts.length,1);
 vm.runInContext(chunkCode,dual.context);
 dualScripts[0].dispatchEvent(new dual.w.Event('load'));
 await Promise.all([openA,openB]);
 await dual.flush();
 assert.equal(dual.document.querySelectorAll('.mqx-panel').length,1,'concurrent chunk openings mount a single panel');
});

test('T-PERF-1 chunk loader handles missing head, partial script src match, cleared registry, disallowed open, viewbeforeshow close, and multi-library sorting',async t=>{
 const chunkCode=instrumentedChunk();
 const f=await runtime(t,{home:true,preloadChunks:false,beforeRun(w){
  const decoy=w.document.createElement('script');
  decoy.setAttribute('src','https://jellyfin.test/velvetfin.js-backup');
  w.document.head.append(decoy);
 }});
 const rootScripts=[];
 const origAppend=f.document.documentElement.append.bind(f.document.documentElement);
 f.document.documentElement.append=(...nodes)=>{
  for(const n of nodes)if(n?.tagName==='SCRIPT'&&String(n.getAttribute('src')||'').includes('customize.js'))rootScripts.push(n);
  return origAppend(...nodes);
 };
 f.document.head.remove();
 const savedHost=f.w.__velvetfinChunks?.host;
 delete f.w.__velvetfinChunks;

 const missingReg=f.Customize.show();
 await Promise.resolve();
 assert.equal(rootScripts.length,1);
 assert.equal(rootScripts[0].getAttribute('src'),'velvetfin/customize.js');
 rootScripts[0].dispatchEvent(new f.w.Event('error'));
 await assert.rejects(missingReg);

 f.w.__velvetfinChunks={host:savedHost};
 const blockedOpen=f.Customize.show(()=>false);
 await Promise.resolve();
 assert.equal(rootScripts.length,2);
 vm.runInContext(chunkCode,f.context);
 rootScripts[1].dispatchEvent(new f.w.Event('load'));
 await blockedOpen;
 await f.flush();
 assert.equal(f.document.querySelector('.mqx-panel'),null,'allowed predicate returning false prevents opening');

 await f.Customize.show();
 await f.flush();
 assert(f.document.querySelector('.mqx-panel'),'panel opens after chunk load');
 f.document.dispatchEvent(new f.w.Event('viewbeforeshow'));
 f.document.querySelector('.mqx-x').click();
 await f.flush();
 assert.equal(f.document.querySelector('.mqx-panel'),null,'panel closes cleanly after viewbeforeshow');

 // Exercise multi-library hidden ID comparison on save inside customize.js.
 const multi=await runtime(t,{home:true,preloadChunks:true,
  response(route){
   if(route==='UserViews')return {Items:[{Id:'Lib-B',Name:'B',CollectionType:'movies'},{Id:'Lib-A',Name:'A',CollectionType:'tvshows'}]};
   if(route==='Velvetfin/Settings')return {defaultHidden:['Lib-A','Lib-B']};
  }
 });
 await multi.Customize.show();
 await multi.flush();
 const libButton=multi.document.querySelector('[aria-controls="mqx-sec-libraries"]');
 if(libButton)libButton.click();
 const libChips=[...multi.document.querySelectorAll('#mqx-sec-libraries .mqx-chip')];
 assert.equal(libChips.length,2);
 libChips[0].click();
 libChips[0].click();
 multi.document.querySelector('.mqx-done').click();
 await multi.flush();
});

test('T-PERF-1 showPending loads customize.js lazily, swallows load failures, drops stale actors, and delegates when mounted',async t=>{
 const chunkCode=instrumentedChunk();
 const f=await runtime(t,{home:true,preloadChunks:false});
 const addedScripts=captureInjectedScripts(f);
 const rejections=[];
 const onUnhandled=reason=>{rejections.push(reason);};
 process.on('unhandledRejection',onUnhandled);
 t.after(()=>process.removeListener('unhandledRejection',onUnhandled));

 const staleActor=f.Data.scope();
 f.Customize.showPending(staleActor);
 await Promise.resolve();
 assert.equal(addedScripts.length,1);
 addedScripts[0].dispatchEvent(new f.w.Event('error'));
 await f.flush();
 assert.equal(rejections.length,0,'showPending swallows failed chunk load');

 f.Customize.showPending(staleActor);
 await Promise.resolve();
 assert.equal(addedScripts.length,2);
 f.setUser('replacement-viewer');
 vm.runInContext(chunkCode,f.context);
 addedScripts[1].dispatchEvent(new f.w.Event('load'));
 await f.flush();
 assert.equal(f.document.querySelector('.mqx-panel'),null,'showPending ignores chunk completion after actor switch');

 const activeActor=f.Data.scope();
 f.Customize.showPending(activeActor);
 await Promise.resolve();
 assert.equal(addedScripts.length,2,'showPending after panel mount reuses mounted panel synchronously');

 // Lazy showPending when actor remains active and reset reopen flag is pending.
 const lazyOk=await runtime(t,{home:true,preloadChunks:false,beforeRun(w){
  w.sessionStorage.setItem('velvetfin:resetReopen:viewer','1');
 }});
 const lazyScripts=captureInjectedScripts(lazyOk);
 const viewer=lazyOk.Data.scope();
 lazyOk.Customize.showPending(viewer);
 await Promise.resolve();
 assert.equal(lazyScripts.length,1);
 vm.runInContext(chunkCode,lazyOk.context);
 lazyScripts[0].dispatchEvent(new lazyOk.w.Event('load'));
 await lazyOk.flush();
 assert(lazyOk.document.querySelector('.mqx-panel'),'showPending opens Customize for active owner after lazy chunk load');
 const pendingSheet=lazyOk.document.querySelector('#velvetfin-customize');
 assert(pendingSheet,'showPending injects customize.css lazily');
 assert.equal(pendingSheet.getAttribute('href'),'velvetfin/customize.css','fallback customize.css URL resolves without velvetfin.js script');
});

test('U-03 chunk-only icons stay out of velvetfin.js until customize.js loads',async t=>{
 const chunkCode=instrumentedChunk();
 const f=await runtime(t,{home:true,preloadChunks:false});
 assert.equal(f.icon('palette').childElementCount,0,'velvetfin.js omits Customize-only palette icon before chunk load');
 vm.runInContext(chunkCode,f.context);
 assert(f.icon('palette').childElementCount>0,'loading customize.js registers the palette icon shapes');
});
