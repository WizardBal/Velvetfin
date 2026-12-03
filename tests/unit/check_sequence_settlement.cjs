'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const helper=require('../../plugin/tools/rig/e2e/sequence-settlement');
const {restore}=require('../../plugin/tools/rig/e2e/fuzz-state');
const {createTrace,scrollFrameCounts}=require('../../plugin/tools/rig/e2e/performance-timeline-trace');

test('resource preparation includes the real Playwright selector listeners before the first native baseline',async t=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
 const {Page,playwright}=require('../../plugin/tools/rig/e2e/playwright');
 const metrics=require('../../plugin/tools/rig/e2e/metrics'),lifecycle=require('../../plugin/tools/rig/e2e/lifecycle');
 const parser=require('../../tools/test-deps/node_modules/@babel/parser'),{visit}=require('../../tools/source-fixture.cjs');
 const folder=fs.mkdtempSync(path.join(__dirname,'../../.test-results/selector-resource-'));
 const previous={TMP:process.env.TMP,TEMP:process.env.TEMP};
 let browser,session;
 try{
  process.env.TMP=folder;process.env.TEMP=folder;
  browser=await playwright.chromium.launch({headless:true,args:['--disable-background-networking','--disable-component-update','--no-pings']});
  for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  const context=await browser.newContext();
  await context.addInitScript(metrics.instrument);await context.addInitScript(lifecycle.instrument);
  const raw=await context.newPage();
  const page=new Page(raw,context,[]);page.rigEnvironment={engine:'chromium'};
  await raw.route('**/*',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body></body></html>'}));
  await raw.goto('http://127.0.0.1:8197/web/#/login');
  await raw.evaluate(()=>{
   localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{UserId:'actor',AccessToken:'fixture'}]}));
   window.ApiClient={getCurrentUserId:()=> 'actor'};
  });
  session=await context.newCDPSession(raw);
  const contexts=new Map();
  session.on('Runtime.executionContextCreated',event=>contexts.set(event.context.id,event.context));
  session.on('Runtime.executionContextDestroyed',event=>contexts.delete(event.executionContextId));
  session.on('Runtime.executionContextsCleared',()=>contexts.clear());
  await session.send('Runtime.enable');await session.send('Debugger.enable');
  const program=fs.readFileSync(path.join(__dirname,'../../plugin/tools/rig/e2e/program.js'),'utf8'),preparations=[];
  visit(parser.parse(program),node=>{
   if(node.type==='ObjectProperty'&&node.key.name==='prepareCheckpoint')preparations.push(node.value);
  });
  assert.equal(preparations.length,1);
  const prepareCheckpoint=vm.runInNewContext('('+program.slice(preparations[0].start,preparations[0].end)+')',{
   page,bodyObserver:{readRetiredDocumentTerminals:async()=>{}}
  });
  const resources=helper.observeResources(undefined,{prepareCheckpoint});
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const selectorOwners=async()=>{
   const {frameTree:{frame}}=await session.send('Page.getFrameTree');
   const world=[...contexts.values()].filter(row=>row.auxData?.frameId===frame.id&&
    row.auxData.isDefault===false&&row.name.startsWith('__playwright_utility_world_'));
   assert.equal(world.length,1,'the actual current utility world is unambiguous');
   const group='selector-listener-proof';
   try{
    const {result}=await session.send('Runtime.evaluate',{expression:'window',contextId:world[0].id,objectGroup:group});
    const {listeners}=await session.send('DOMDebugger.getEventListeners',{objectId:result.objectId});
    const sources=new Map(),owned=[];
    for(const listener of listeners){
     if(!sources.has(listener.scriptId))sources.set(listener.scriptId,(await session.send('Debugger.getScriptSource',{scriptId:listener.scriptId})).scriptSource);
     const source=sources.get(listener.scriptId);
     if(source.includes('this._setupGlobalListenersRemovalDetection();')&&source.includes('this._setupHitTargetInterceptors();'))
      owned.push({type:listener.type,capture:listener.useCapture,passive:listener.passive,
       scriptId:listener.scriptId,line:listener.lineNumber,column:listener.columnNumber,
       sha256:crypto.createHash('sha256').update(source).digest('hex')});
    }
    return {frame:frame.id,loader:frame.loaderId,context:world[0].id,owned};
   }finally{await session.send('Runtime.releaseObjectGroup',{objectGroup:group});}
  };
  const initial=await resources.checkpoint(page,state,'initial');
  assert.equal(initial.status,'sampled',initial.reason);
  const before=await selectorOwners();
  assert.equal(await raw.locator('.mqx-panel').count(),0);
  const after=await selectorOwners();
  const second=await resources.checkpoint(page,state,0);
  assert.equal(second.status,'sampled',second.reason);
  const names=['mousemove','pointerdown','pointerup','touchstart','touchend','touchcancel','mousedown','mouseup','click','auxclick','dblclick','contextmenu'];
  assert.deepEqual(after.owned.map(row=>row.type).sort(),[...names,'__playwright_global_listeners_check__'].sort());
  assert.equal(new Set(after.owned.map(row=>row.scriptId)).size,1,'the handlers belong to one actual injected script');
  assert.equal(new Set(after.owned.map(row=>row.line+':'+row.column)).size,2,'one global-check handler and one shared hit-target handler');
  assert(after.owned.every(row=>row.capture===(row.type!=='__playwright_global_listeners_check__')&&row.passive===false));
  assert.deepEqual([before.frame,before.loader,before.context],[after.frame,after.loader,after.context]);
  t.diagnostic(JSON.stringify({ownedBefore:before.owned.length,ownedAfter:after.owned.length,
   rawListenerDelta:second.delta.listeners,scriptSha256:after.owned[0].sha256,events:after.owned.map(row=>row.type)}));
  assert.equal(before.owned.length,13,'sampler preparation initializes its required selector helper before the first baseline');
  assert.equal(second.baseline,0);assert.equal(second.delta.listeners,0);
  await raw.evaluate(()=>addEventListener('retained-application-listener',()=>{}));
  const drift=await resources.checkpoint(page,state,1);
  assert.equal(drift.baseline,0);assert.equal(drift.delta.listeners,1,'later application listener growth remains counted');
  await raw.reload();
  const reloaded=await resources.checkpoint(page,state,2);
  assert.equal(reloaded.status,'sampled',reloaded.reason);
  const replacement=await selectorOwners();
  assert.notEqual(replacement.loader,before.loader,'Reload creates a genuinely different native document');
  assert.notEqual(replacement.context,before.context);
  assert.equal(replacement.owned.length,13,'the replacement utility context is prepared independently');
  assert.equal(reloaded.baseline,null);
  assert.equal(reloaded.counts.listeners,initial.counts.listeners,'the old document and its added application listener retire');
  await raw.locator('.mqx-panel').count();
  const final=await resources.checkpoint(page,state,'final');
  assert.equal(final.baseline,3);assert.equal(final.delta.listeners,0);
 }finally{
  for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;
  await session?.detach();await browser?.close();
  const check=current=>{
   for(const entry of fs.readdirSync(current,{withFileTypes:true})){
    const child=path.join(current,entry.name);assert(!fs.lstatSync(child).isSymbolicLink(),'temporary profile must not contain a junction or symlink');
    if(entry.isDirectory())check(child);
   }
  };
  assert.equal(fs.realpathSync(folder),folder);check(folder);fs.rmSync(folder,{recursive:true,force:true});
 }
});

test('native Login resource views distinguish real public-user rendering and input upgrades without resetting a ready baseline',async t=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
 const web=path.join(__dirname,'../../.test-results/rig-runtime-12.2/jellyfin-web');
 for(const publicUsers of [[],[{Id:'a'.repeat(32),Name:'Fixture A',HasPassword:true},{Id:'b'.repeat(32),Name:'Fixture B',HasPassword:false}]]){
  await t.test(publicUsers.length?'visual users':'manual fallback',async subtest=>{
   const dom=new JSDOM('<!doctype html><html><body><header class="skinHeader"><div class="headerTop"></div></header><aside class="mainDrawer hide"><div class="scrollContainer"></div></aside></body></html>',{
    url:'http://127.0.0.1:8197/web/#/login',runScripts:'outside-only',pretendToBeVisual:true});
   subtest.after(()=>dom.window.close());
   const w=dom.window,context=dom.getInternalVMContext(),modules={},prototypes={};
   w.HTMLElement.prototype.getClientRects=function(){return this.isConnected&&!this.closest('.hide,[hidden]')?[{}]:[];};
   w.self.webpackChunk={push:entry=>Object.assign(modules,entry[1])};
   for(const file of ['session-login-index-html.748f2ea433c30fd200a8.chunk.js','session-login.6addd55f3321bb7b4f28.chunk.js'])
    vm.runInContext(fs.readFileSync(path.join(web,file),'utf8'),context);
   const markup={};modules[39742]({},markup,Object.assign(()=>({}),{r(){}}));
   w.document.body.insertAdjacentHTML('beforeend',markup.default);
   const root=w.document.getElementById('loginPage');
   let release;
   const users=new Promise(resolve=>release=resolve);
   w.ApiClient={getQuickConnect:async()=>false,getPublicUsers:()=>users,getUrl:route=>route,getJSON:async()=>({LoginDisclaimer:''})};
   const dependencies={31234:()=>({setConfig(){},sanitize:value=>value}),47593:{A:()=>({render:value=>value})},34789:{A:{}},46782:{A:{tv:false}},
    22622:{g:{supports:()=>false}},97339:{Y:{}},8566:{Ay:{show(){},hide(){}}},
    73233:{default:{setTransparentMenu:value=>w.document.querySelector('.skinHeader').classList.toggle('semiTransparent',value)}},
    5898:{Ay:{translate:key=>key}},84069:{default:{autoFocus(){}}},44642:{Qp:()=>''},
    36300:{Ay:{addEventListener:(node,type,listener,options)=>node.addEventListener(type,listener,options)}},90381:{A:{enableAutoLogin:()=>true}}};
   const requireNative=id=>dependencies[id]||{};
   Object.assign(requireNative,{r(){},dn(){},n:module=>()=>module,d:(target,values)=>{
    for(const [key,get] of Object.entries(values))Object.defineProperty(target,key,{get});
   }});
   const controller={};modules[78856]({},controller,requireNative);
   new controller.default(root,{});root.initComplete=true;root.dispatchEvent(new w.Event('viewshow'));
   let count=8;
   const document=['main','loader',w.location.href,w.performance.timeOrigin];
   const page={pending:new Map(),pendingByRequest:new Map(),requestRecords:new WeakMap(),requests:[],failedRequests:[],
    evaluate:async(fn,arg)=>{context.__argument=arg;return vm.runInContext('('+fn.toString()+')(__argument)',context);}};
   const resources=helper.observeResources({read:async()=>({document,current:{userId:'actor'}}),documentIdentity:log=>log.document,
    nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),pause:async()=>{},
    snapshot:async()=>({timeOrigin:w.performance.timeOrigin,counts:{jsEventListeners:count,observers:3,timeouts:2,intervals:1}})});
   const state={creds:{UserId:'actor'},faults:{events:[]}};
   const empty=await resources.checkpoint(page,state,0);
   release(publicUsers);await new Promise(setImmediate);
   const rendered=await resources.checkpoint(page,state,1);
   assert.equal(rendered.baseline,null,'native public-user rendering changes the actual measured view');
   assert.notDeepEqual(rendered.view,empty.view);
   w.document.registerElement=(name,options)=>prototypes[name]=options.prototype;
   const main=fs.readFileSync(path.join(web,'main.jellyfin.bundle.js'),'utf8');
   for(const [id,next] of [[10353,15453],[77157,98959],[98959,21856]]){
    const start=main.indexOf(id+':function'),end=main.indexOf(','+next+':function',start);
    assert(start>=0&&end>start,'actual native control module boundary');
    vm.runInContext('('+main.slice(start+String(id).length+1,end)+')',context)({}, {},requireNative);
   }
   for(const node of root.querySelectorAll('[is]')){
    const prototype=prototypes[node.getAttribute('is')];
    prototype?.createdCallback?.call(node);prototype?.attachedCallback?.call(node);
   }
   const upgraded=await resources.checkpoint(page,state,2);
   assert.equal(upgraded.baseline,null,'real native input callbacks create a distinct completed UI stage');
   const menu=w.document.querySelector('.mainDrawer .scrollContainer');
   menu.insertAdjacentHTML('beforeend','<a is="emby-linkbutton" class="navMenuOption" data-itemid="settings" href="#"></a>');
   prototypes['emby-linkbutton'].createdCallback.call(menu.firstElementChild);
   const drawer=await resources.checkpoint(page,state,3);
   assert.equal(drawer.baseline,null,'native drawer contents remain part of the measured Login UI');
   for(const file of ['4113.d72f956477d42e4f9e3f.chunk.js','47472.73de9f0f9c4dd7c901a4.chunk.js'])
    vm.runInContext(fs.readFileSync(path.join(web,file),'utf8'),context);
   dependencies[90883]={A:class{observe(){}disconnect(){}}};
   const engine={};modules[4113]({},engine,requireNative);dependencies[4113]=engine;
   modules[79845]({}, {},requireNative);
   w.document.querySelector('.skinHeader').insertAdjacentHTML('beforeend',
    '<div class="headerTabs"><div is="emby-tabs"><div class="emby-tabs-slider"><button class="emby-tab-button"></button></div></div></div>');
   const tab=w.document.querySelector('[is="emby-tabs"]');
   prototypes['emby-tabs'].createdCallback.call(tab);
   const mounting=await resources.checkpoint(page,state,4);
   assert.equal(mounting.baseline,null);
   prototypes['emby-tabs'].attachedCallback.call(tab);
   const complete=await resources.checkpoint(page,state,5);
   assert.equal(complete.baseline,null,'actual native tabs/scroller attachment is a separate UI stage');
   assert.deepEqual(Array.from(complete.view.nativeLogin[0].tabs[0]),[true,true,true]);
   const repeated=await resources.checkpoint(page,state,6);
   assert.equal(repeated.baseline,5);
   count+=16;
   const drift=await resources.checkpoint(page,state,'final');
   assert.equal(drift.baseline,5,'the earliest identical completed Login remains authoritative');
   assert.equal(drift.delta.listeners,16,'same-view resource growth remains visible');
   assert(!JSON.stringify(drift.view).includes('Fixture A'));
  });
 }
});

test('terminal Home completion creates one owned independent resource checkpoint and preserves the earliest baseline', async t => {
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom'),vm=require('node:vm');
 const lifecycle=require('../../plugin/tools/rig/e2e/lifecycle');
 for(const mode of ['complete','pending cache birth','controlled UserViews error','controlled UserViews error 2','controlled UserViews error 3','persistent controlled UserViews error','same millisecond confirmation','overlapping browser confirmation','earlier node confirmation','earlier baseline','positive drift','never ready','wrong actor','wrong document','new root','new state','new cache','hidden','failed','not pending','legacy readiness','native failure']){
  await t.test(mode,async subtest=>{
   let time=1000,held=0,ready=false,changed=false,loader='current',count=8,lastRead,confirmationBoundary,completing=false;
   const dom=new JSDOM('<!doctype html><html><body><div id="indexPage"></div></body></html>',{
    url:'http://127.0.0.1:8197/web/#/home',runScripts:'outside-only',pretendToBeVisual:true});
   const w=dom.window,context=dom.getInternalVMContext();
   const observers=[],NativeObserver=w.MutationObserver;
   w.MutationObserver=class extends NativeObserver{constructor(callback){super(callback);observers.push(this);}};
   subtest.after(()=>{observers.forEach(observer=>observer.disconnect());dom.window.close();});
   w.Date.now=()=>time;
   w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{UserId:'actor',AccessToken:'fixture'}]}));
   w.HTMLElement.prototype.getClientRects=function(){return this.isConnected&&!this.closest('.hide,[hidden]')?[{}]:[];};
   vm.runInContext('('+lifecycle.instrument.toString()+')()',context);
   const root=w.document.createElement('section');root.className='mqh-root';root._mqUser='actor';
   root._mqHome={pending:{},cache:{}};
   const pendingMarkup='<div class="mqh-hero"></div><div class="mqh-rows"><section class="mqh-row mqh-skel" data-row="mylist"></section></div>';
   root.innerHTML=mode==='same millisecond confirmation'?'':pendingMarkup;
   if(mode==='same millisecond confirmation'||mode==='pending cache birth')root._mqHome.cache=null;
   w.document.getElementById('indexPage').append(root);await new Promise(setImmediate);
   const evaluate=async(fn,value,arg)=>{
    time+=2;context.__value=value;context.__argument=arg;
    try{return vm.runInContext('('+fn.toString()+')(__value,__argument)',context);}finally{time+=2;}
   };
   const handle=value=>{
    held++;let disposed=false;
    return{evaluate:(fn,arg)=>evaluate(fn,value,arg),evaluateHandle:async(fn,arg)=>handle(await evaluate(fn,value,arg)),
     dispose:async()=>{assert(!disposed);disposed=true;held--;}};
   };
   const raw=new EventEmitter();raw.locator=()=>({elementHandles:async()=>[handle(root)]});
   const session={send:async method=>{
    time++;
    if(method==='Page.getFrameTree')return{frameTree:{frame:{id:'main',loaderId:loader,url:'http://127.0.0.1:8197/web/',urlFragment:'#/home'}}};
    if(method==='HeapProfiler.collectGarbage')assert.equal(held,0,'completion handles release before actual resource GC');
    return{};
   }};
   const page={raw,rigEnvironment:{engine:'chromium'},context:{newCDPSession:async()=>session},pending:new Map(),
    pendingByRequest:new Map(),requestRecords:new WeakMap(),requests:[],failedRequests:[],evaluate:fn=>evaluate(fn,undefined,undefined)};
   const read=async()=>{
    const before=time++,performanceStartedAt=w.performance.now();const log=await page.evaluate(()=>{
     const current=window.__vfLifecycleSnapshot();
     return{documentStartedAt:performance.timeOrigin,current,events:[],snapshots:[]};
    });
    const frame={id:'main',loaderId:loader,url:'http://127.0.0.1:8197/web/',urlFragment:'#/home'};
    const command=at=>({method:'Page.getFrameTree',params:{},startedAt:at,finishedAt:at,response:{frameTree:{frame}}});
    log.nativeDocument={schema:'native-document-observation/v3',supported:true,errors:[],before:command(before),after:command(time++),
     dom:{startedAt:before+1,finishedAt:time-2,timeOrigin:log.documentStartedAt,documentStartedAt:log.documentStartedAt,
      browserStartedAt:log.current.at,browserFinishedAt:log.current.at,performanceStartedAt,performanceFinishedAt:w.performance.now(),
      url:log.current.url,topLevel:true,snapshot:log.current}};
    if(confirmationBoundary){
     if(mode==='same millisecond confirmation')log.nativeDocument.before.startedAt=confirmationBoundary.at;
     if(mode==='earlier node confirmation')log.nativeDocument.before.startedAt=confirmationBoundary.at-1;
     if(mode==='overlapping browser confirmation')log.nativeDocument.dom.performanceStartedAt=confirmationBoundary.performanceFinishedAt;
    }
    lastRead=log;
    return log;
   };
   const complete=()=>{ready=true;root._mqHome.pending=null;
    if(!root.firstElementChild)root.innerHTML=pendingMarkup;
    root._mqHome.cache??={};const row=root.querySelector('[data-row="mylist"]');
    row.classList.remove('mqh-skel','mqh-load-error');row.innerHTML='<button class="mqh-card" data-id="current"></button>';};
   const deps={read,documentIdentity:lifecycle.documentIdentity,nativeSession:async()=>({supported:true,session}),epochNow:()=>time,now:()=>time,
    pause:async ms=>{
     time+=ms;
     if(mode.includes('controlled UserViews error')&&!completing)return;
     if(mode==='never ready'||mode==='persistent controlled UserViews error'||changed)return;
     changed=true;
     if(mode==='wrong actor')root._mqUser='another';
     else if(mode==='wrong document')loader='replaced';
     else if(mode==='new root')root.replaceWith(root.cloneNode(true));
     else if(mode==='new state')root._mqHome={...root._mqHome};
     else if(mode==='hidden')root.closest('#indexPage').classList.add('hide');
     else{if(mode==='pending cache birth')root._mqHome.cache={};complete();}
    },snapshot:async()=>({timeOrigin:w.performance.timeOrigin,counts:{jsEventListeners:count,observers:3,timeouts:2,intervals:1}})};
   const resources=helper.observeResources(deps),state={creds:{UserId:'actor'},faults:{events:[]},lifecycle:{recoveries:[]}};
   const burstCount=Number(mode.match(/error ([23])$/)?.[1]||1),viewsFailure={faultIndex:burstCount-1,warningIndex:burstCount*2-1};
   if(mode==='earlier baseline'||mode==='positive drift'){
    complete();await resources.checkpoint(page,state,'initial');
    ready=false;changed=false;root._mqHome.pending={};root.querySelector('[data-row="mylist"]').classList.add('mqh-skel');
   }
   if(mode.includes('controlled UserViews error'))root.querySelector('[data-row="mylist"]').classList.add('mqh-load-error');
   const pending=await read();
   const lastObservation={at:time,snapshot:pending.current,userId:'actor',nativeCurrentUser:{status:200,returnedUserId:'actor'}};
   if(mode==='not pending'){lastObservation.snapshot.roots[0].renderPending=false;lastObservation.snapshot.roots[0].pendingRows=[];}
   await resources.checkpoint(page,state,0);time++;
   completing=true;
   const settled={startedAt:time,finishedAt:++time,deadline:time+200,complete:true,pendingRequests:[],faultEvents:[]};
   if(mode==='failed')root.insertAdjacentHTML('beforeend','<div class="mqh-error"></div>');
   if(mode==='legacy readiness')delete root._mqHome;
   await resources.completeHome(page,state,{settled,lastObservation,
    ownedViewsFailure:mode.includes('controlled UserViews error')?()=>viewsFailure:undefined,settleNative:async({deadline})=>{
    confirmationBoundary={at:time,performanceFinishedAt:lastRead.nativeDocument.dom.performanceFinishedAt};
    if(mode==='new cache')root._mqHome.cache={};
    return{startedAt:time++,finishedAt:time++,deadline,complete:mode!=='native failure',pendingRequests:[],faultEvents:[]};
   }});
   const sample=resources.samples.find(sample=>sample.phase==='home-complete');
   if(['complete','pending cache birth','same millisecond confirmation','earlier baseline','positive drift'].includes(mode)||mode.startsWith('controlled UserViews error')){
    assert(sample,'a completed real owner receives its own ordinary checkpoint');
    assert.equal(sample.status,'sampled');assert.equal(sample.homeCompletion.sourcePhase,0);
    assert.equal(sample.homeCompletion.firstCompletion.snapshot.roots[0].pendingRows.length,0);
    assert.equal(sample.homeCompletion.confirmation.snapshot.roots[0].errorRows,0);
    if(mode.startsWith('controlled UserViews error')){
     assert.equal(sample.homeCompletion.before.snapshot.roots[0].errorRows,1);
     assert.deepEqual(sample.homeCompletion.viewsFailure,viewsFailure);
    }
    if(mode==='same millisecond confirmation'){
     assert.equal(lastObservation.snapshot.roots[0].hero,0);
     assert.equal(lastObservation.snapshot.roots[0].renderPending,true);
     assert.equal(sample.homeCompletion.confirmation.nativeDocument.before.startedAt,sample.homeCompletion.firstCompletion.acquiredAt);
     assert(sample.homeCompletion.confirmation.nativeDocument.dom.performanceStartedAt>sample.homeCompletion.firstCompletion.nativeDocument.dom.performanceFinishedAt);
    }
    if(mode==='positive drift')count++;
    const final=await resources.checkpoint(page,state,'final');
    assert.equal(final.baseline,mode==='earlier baseline'||mode==='positive drift'?0:1);
    assert.equal(final.delta.listeners,mode==='positive drift'?1:0);
   }else assert.equal(sample,undefined,'unready or retired ownership cannot invent a baseline');
   assert.equal(held,0);
  });
 }
});

test('T-PERF-4 Chromium scroll tracing counts each expected frame once across forked presentations',()=>{
 const frame=(frame_sequence,state,affects_smoothness=false,overrides={})=>({
  name:'PipelineReporter',ph:'b',pid:21,
  args:{frame_reporter:{frame_source:4294967296,frame_sequence,layer_tree_host_id:1,
   scroll_state:'SCROLL_COMPOSITOR_THREAD',state,affects_smoothness,...overrides}}
 });
 const trace=(...traceEvents)=>Buffer.from(JSON.stringify({traceEvents}));
 const presented=frame(19,'STATE_PRESENTED_ALL');
 const partial=frame(20,'STATE_PRESENTED_PARTIAL',true);
 const dropped=frame(21,'STATE_DROPPED',true);
 assert.deepEqual(scrollFrameCounts(trace(
  frame(19,'STATE_NO_UPDATE_DESIRED'),presented,frame(19,'STATE_DROPPED'),presented,
  partial,frame(20,'STATE_PRESENTED_ALL'),dropped,dropped,frame(23,'STATE_DROPPED'),
  frame(24,'STATE_PRESENTED_PARTIAL'),frame(25,'STATE_PRESENTED_ALL',false,{scroll_state:'SCROLL_NONE'}),
  {name:'FramePresented',ph:'R'},
  frame(19,'STATE_PRESENTED_ALL',false,{frame_source:4294967297})
 )),{expected:5,presented:3,dropped:2});
 assert.throws(()=>scrollFrameCounts(trace(frame(19,'STATE_NO_UPDATE_DESIRED'))),/no Chromium scroll frames/);
 assert.throws(()=>scrollFrameCounts(trace(presented,frame(19,'STATE_PRESENTED_ALL',false,{layer_tree_host_id:2}))),/more than one scrolling/);
 assert.throws(()=>scrollFrameCounts(trace(frame(19,'STATE_UNKNOWN'))),/unrecognized Chromium presentation state/);
 assert.throws(()=>scrollFrameCounts(trace(frame(undefined,'STATE_PRESENTED_ALL'))),/incomplete Chromium identity/);
});

test('T-PERF-4 Chromium supplies native presentation outcomes for a trusted touch scroll',async()=>{
 const fs=require('node:fs'),path=require('node:path');
 const {playwright,sleep}=require('../../plugin/tools/rig/e2e/playwright');
 const {traceTouchScroll}=require('../../tools/real/probe-rows');
 const folder=fs.mkdtempSync(path.join(__dirname,'../../.test-results/touch-scroll-'));
 const traceFile=path.join(folder,'trace.json');
 const browser=await playwright.chromium.launch({headless:true,channel:'chromium',
  args:['--disable-background-networking','--disable-component-update','--no-pings']});
 try{
  const page=await browser.newPage({viewport:{width:412,height:915},deviceScaleFactor:2.625,isMobile:true,hasTouch:true});
  await page.route('**/*',route=>route.abort());
  await page.setContent('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'+
   '<main style="height:4000px;background:repeating-linear-gradient(blue 0 60px, white 60px 120px)"></main>');
  const report=await traceTouchScroll(page,sleep,1,2500,traceFile);
  assert(report.durationMs>=2500);
  assert(report.distance>=915);
  assert(report.frames.presented>0);
  assert(report.frames.expected>=100,`expected 60Hz touch pacing to produce >=100 scroll frames, got ${report.frames.expected}`);
  assert.equal(report.frames.presented+report.frames.dropped,report.frames.expected);
  assert.equal(report.passed,report.droppedPercent<=5);
  const trace=JSON.parse(fs.readFileSync(traceFile,'utf8'));
  const moveTimes=trace.traceEvents.filter(e=>e.ph==='b'&&e.name==='InputLatency::TouchMove').map(e=>e.ts).sort((a,b)=>a-b);
  assert(moveTimes.length>=90,'expected steady 60Hz touchMove events');
  const intervals=moveTimes.slice(1).map((t,i)=>(t-moveTimes[i])/1000).sort((a,b)=>a-b);
  const medianMs=intervals[Math.floor(intervals.length/2)];
  assert(medianMs<=22,`expected median TouchMove interval <= 22 ms at 60Hz, got ${medianMs.toFixed(2)} ms`);
  await page.evaluate(()=>window.scrollTo(0,240));
  assert(await page.evaluate(()=>scrollY>0),'the second sample starts partway down the same document');
  await assert.rejects(traceTouchScroll(page,sleep,1,2500),/Touch scroll must start at the top/);
 }finally{
  await browser.close();
  fs.rmSync(folder,{recursive:true,force:true});
 }
});

test('T-RACE-9 reads a narrow Chromium trace in memory and releases its stream on loss',async()=>{
 const expected=Buffer.from(JSON.stringify({traceEvents:[{cat:'devtools.timeline',name:'ResourceFinish'}]}));
 for(const dataLossOccurred of [false,true]){
  const session=new EventEmitter(),commands=[];
  let offset=0;
  session.send=async(method,args)=>{
   commands.push([method,args]);
   if(method==='Tracing.end')session.emit('Tracing.tracingComplete',{stream:'trace',dataLossOccurred});
   if(method==='IO.read'){
    const end=offset===0?10:expected.length,part=expected.subarray(offset,end);
    offset=end;
    return {data:part.toString('base64'),base64Encoded:true,eof:offset===expected.length};
   }
   return {};
  };
  const trace=createTrace(session,{categories:['devtools.timeline']});
  await trace.start();
  assert.equal(commands[0][1].categories,'devtools.timeline');
  if(dataLossOccurred)await assert.rejects(trace.finish(),/reported data loss/);
  else{
   const result=await trace.finish();
   assert.deepEqual(result.data,expected);
   assert.equal(result.bytes,expected.length);
   assert.equal(result.sha256,require('node:crypto').createHash('sha256').update(expected).digest('hex'));
  }
  await trace.cleanup();
  assert.deepEqual(commands.map(([method])=>method),['Tracing.start','Tracing.end',...(dataLossOccurred?[]:['IO.read','IO.read']),'IO.close']);
  assert.equal(session.listenerCount('Tracing.tracingComplete'),0);
 }
});

test('fault cleanup waits for actual delayed completion and native pending request before diagnostic finish',async()=>{
 let time=100,cleared=false;const page={pending:new Map([['GET owned',1]])},faults={events:[{id:1,kind:'reorder',at:50}],async clear(){cleared=true;}};
 const proof=await helper.settle(page,faults,{timeoutMs:1000,now:()=>time,pause:async()=>{assert(cleared);time+=10;if(time===120)faults.events[0].completedAt=time;if(time===140)page.pending.clear();}});
 assert(proof.complete);assert.equal(proof.finishedAt,140);assert.equal(proof.pendingRequests.length,0);assert.equal(proof.faultEvents[0].completedAt,120);
});
test('cleanup timeout retains both unfinished fault and actual pending request',async()=>{
 let time=100;const page={pending:new Map([['GET owned',2]])},faults={events:[{id:7,kind:'delay',at:50}],async clear(){}};
 await assert.rejects(helper.settle(page,faults,{timeoutMs:30,now:()=>time,pause:async()=>{time+=10;}}),error=>{assert.equal(error.settlement.complete,false);assert.equal(error.settlement.pendingRequests[0].count,2);assert.equal(error.settlement.faultEvents[0].id,7);return true;});
});
test('a native completion error remains a failure rather than a clean settlement',async()=>{
 const page={pending:new Map()},faults={events:[{id:1,kind:'reorder',at:1,completedAt:2,error:'original route delivery failed'}],async clear(){}};
 await assert.rejects(helper.settle(page,faults),error=>{assert.match(error.message,/fault completion failed/);assert.equal(error.settlement.faultEvents[0].error,'original route delivery failed');return true;});
});

async function pendingNativeRequests(t,traceEvents,{trackSeededTimers=false,asyncStackDepth=trackSeededTimers?32:0,basePath='',sendNative,traceWindows=[],primarySession,secondaryRequests=true}={}){
 const {Page}=require('../../plugin/tools/rig/e2e/playwright'),{observe}=require('../../plugin/tools/rig/e2e/native-body');
 const origin='http://127.0.0.1:8197',route=origin+basePath+'/web/',raw=new EventEmitter(),session=new EventEmitter(),commands=[];
 const frame=(loaderId,id='main',parentId)=>({id,loaderId,parentId,url:route});
 let traceIndex=0,traceWindow;
 session.send=async (method,params)=>{
  commands.push(method);
  if(method==='Page.getFrameTree')return {frameTree:{frame:frame('old')}};
  if(method==='Tracing.end'){
   traceWindow=traceWindows[traceIndex++];
   session.emit('Tracing.tracingComplete',{stream:'trace',dataLossOccurred:traceWindow?.dataLossOccurred??false});
  }
  if(method==='IO.read')return {data:JSON.stringify({traceEvents:traceWindow?.events??traceEvents}),eof:true};
  return await sendNative?.(method,params)??{};
 };
 session.detach=async()=>{};
 const primary=primarySession||session;
 raw._connection={toImpl:target=>{assert.equal(target,raw);return{delegate:{_mainFrameSession:{_client:primary}}};}};
 const page=new Page(raw,{newCDPSession:async()=>session},[]);page.rigEnvironment={engine:'chromium'};
 const observer=await observe(page,{origin,pattern:'/Items',method:'GET',trackRetiredDocuments:true,trackSeededTimers,asyncStackDepth});
 let closed=false;
 const close=async()=>{if(!closed){closed=true;await observer.close();}};
 t.after(close);
 const emitRequest=(requestId,url,loaderId='old',frameId='main',method='GET',redirectResponse,type='Fetch',timestamp=10,initiator={type:'other'})=>{
  const event={requestId,loaderId,frameId,request:{url:origin+url,method},redirectResponse,timestamp,type,initiator};
  primary.emit('Network.requestWillBeSent',event);
  if(primary!==session&&secondaryRequests)session.emit('Network.requestWillBeSent',event);
 };
 const add=(id,url,{loader='old',frameId='main',nativeUrl=url,method='GET',nativeMethod=method,type='Fetch',timestamp=10}={})=>{
  const native={[Symbol('InterceptableRequest')]:{_requestId:id}};
  const request={_guid:'pw-'+id,_connection:{toImpl:()=>native},url:()=>origin+url,method:()=>method,postData:()=>null,resourceType:()=>type.toLowerCase()};
  raw.emit('request',request);emitRequest(id,nativeUrl,loader,frameId,nativeMethod,undefined,type,timestamp);return request;
 };
 const navigate=(loaderId,{id='main',parentId,type='Navigation'}={})=>primary.emit('Page.frameNavigated',{frame:frame(loaderId,id,parentId),type});
 return{page,raw,session,observer,add,navigate,emitRequest,commands,origin,route,close};
}

test('T-RACE-9 retirement uses the actual primary driver native packets when the body observer misses a send',async t=>{
 const origin='http://127.0.0.1:8197',url=origin+'/web/#/home',primary=new EventEmitter(),primaryCommands=[];
 const methods=['Network.requestWillBeSent','Network.loadingFinished','Network.loadingFailed','Page.frameNavigated'];
 let driverEvents=0;
 const driverListener=()=>{driverEvents++;};
 for(const method of methods)primary.on(method,driverListener);
 primary.send=async method=>{
  primaryCommands.push(method);assert.equal(method,'Page.getFrameTree','retirement must leave driver domains and tracing alone');
  return{frameTree:{frame:{id:'main',loaderId:'old',url:origin+'/web/'}}};
 };
 primary.detach=async()=>assert.fail('the primary driver transport must remain attached');
 const {page,raw,session,observer,add,navigate,commands,close}=await pendingNativeRequests(t,[],{
  primarySession:primary,secondaryRequests:false
 });
 const old=add('missing-secondary','/Items?userId=owned');
 navigate('new');
 const current=add('current','/Items?userId=owned',{loader:'new'});
 assert.equal(observer.requestRecord('missing-secondary'),undefined,'the response body collector still uses only its dedicated session');
 const proof=observer.displacedDocumentRequests().get(old);
 assert.ok(proof,'the original driver send and navigation must establish exact old-document ownership');
 assert.deepEqual([proof.nativeRequestId,proof.requestGuid,proof.frameId,proof.loaderId,proof.replacementLoaderId],
  ['missing-secondary','pw-missing-secondary','main','old','new']);
 const foreign=add('foreign-frame','/Items?userId=foreign',{frameId:'other'});
 session.emit('Network.requestWillBeSent',{requestId:'foreign-frame',loaderId:'old',frameId:'main',
  request:{url:foreign.url(),method:'GET'},timestamp:10,type:'Fetch'});
 assert.equal(observer.displacedDocumentRequests().has(foreign),false,'the secondary observer cannot replace an unknown primary frame');
 raw.emit('requestfinished',foreign);
 const view={url,timeOrigin:21,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 let loader='new';
 page.evaluate=async()=>structuredClone(view);
 const resources=helper.observeResources({read:async()=>({current:{userId:'actor'},document:['main',loader,url,21]}),
  documentIdentity:log=>log.document,nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),pause:async()=>{},
  snapshot:async()=>({timeOrigin:21,counts:{jsEventListeners:8,observers:3,timeouts:2,intervals:1}})
 },{displacedDocumentRequests:observer.displacedDocumentRequests});
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 assert.equal((await resources.checkpoint(page,state,0)).status,'unmatched','the same-URL current request still blocks');
 raw.emit('response',{request:()=>current,status:()=>200,headers:()=>({})});raw.emit('requestfinished',current);
 assert.equal((await resources.checkpoint(page,state,1)).status,'sampled');
 primary.emit('Network.loadingFailed',{requestId:'missing-secondary',timestamp:11,canceled:true});
 assert.equal(observer.displacedDocumentRequests().get(old).terminal?.method,'Network.loadingFailed');
 loader='old';navigate(loader,{type:'BackForwardCacheRestore'});
 assert.equal((await resources.checkpoint(page,state,2)).status,'unmatched','restoring the original loader restores its pending work');
 await observer.readRetiredDocumentTerminals();
 assert.ok(commands.includes('Tracing.start'),'supplementary tracing remains on the dedicated session');
 for(const method of methods)assert.equal(primary.listenerCount(method),2);
 await close();
 for(const method of methods)assert.deepEqual(primary.listeners(method),[driverListener]);
 assert.deepEqual(primaryCommands,['Page.getFrameTree']);
 const previous=driverEvents;
 primary.emit('Network.loadingFinished',{requestId:'driver-owned',timestamp:12});
 assert.equal(driverEvents,previous+1,'existing driver listeners survive collector cleanup');
 assert.equal(session.listenerCount('Page.frameNavigated'),0,'secondary Page events cannot own document retirement');
});

test('T-RACE-9 document ownership rejects an unavailable actual primary transport before opening an observer',async()=>{
 const {observe}=require('../../plugin/tools/rig/e2e/native-body');
 let sessions=0;
 for(const implementation of [undefined,{}, {delegate:{}},{delegate:{_mainFrameSession:{_client:{on(){},send(){}}}}}]){
  const raw={_connection:{toImpl:()=>implementation}};
  const page={raw,rigEnvironment:{engine:'chromium'},context:{newCDPSession(){sessions++;throw Error('must not create observer');}}};
  await assert.rejects(observe(page,{origin:'http://127.0.0.1:8197',pattern:'/Items',trackRetiredDocuments:true}),
   /primary driver transport is unavailable/);
 }
 assert.equal(sessions,0);
});

test('T-RACE-9 failed observer setup removes only its primary driver listeners',async()=>{
 const {observe}=require('../../plugin/tools/rig/e2e/native-body'),origin='http://127.0.0.1:8197';
 for(const failure of ['Page.getFrameTree','Network.enable']){
  const primary=new EventEmitter(),session=new EventEmitter(),methods=['Network.requestWillBeSent','Network.loadingFinished','Network.loadingFailed','Page.frameNavigated'];
  const driver=()=>{},original=Error('native observer setup failed: '+failure);
  for(const method of methods)primary.on(method,driver);
  primary.send=async method=>{
   assert.equal(method,'Page.getFrameTree');if(method===failure)throw original;
   return{frameTree:{frame:{id:'main',loaderId:'old',url:origin+'/web/'}}};
  };
  let detached=0;
  session.send=async method=>{if(method===failure)throw original;return{};};
  session.detach=async()=>{detached++;if(failure==='Network.enable')throw Error('secondary session already gone');};
  const raw={_connection:{toImpl:()=>({delegate:{_mainFrameSession:{_client:primary}}})}};
  const page={raw,rigEnvironment:{engine:'chromium'},context:{newCDPSession:async()=>session}};
  await assert.rejects(observe(page,{origin,pattern:'/Items',trackRetiredDocuments:true}),error=>error===original);
  for(const method of methods)assert.deepEqual(primary.listeners(method),[driver]);
  assert.equal(detached,1);
 }
});

test('T-RACE-9 reuses only an actual async parent reply from the same debugger, frame and loader',async t=>{
 const reads=[];
 const id=(value,debuggerId='debugger')=>({id:value,...(debuggerId?{debuggerId}:{})});
 const frame={functionName:'nativeParent',scriptId:'1',url:'http://127.0.0.1:8197/web/client.js',lineNumber:1,columnNumber:5};
 const {observer,emitRequest}=await pendingNativeRequests(t,[],{asyncStackDepth:32,sendNative(method,params){
  if(method!=='Debugger.getStackTrace')return;
  const identity=params.stackTraceId;
  reads.push(identity);
  if(['first-outer','second-outer'].includes(identity.id))return{stackTrace:{callFrames:[frame],parentId:id('shared')}};
  if(identity.id==='shared'&&reads.filter(row=>row.id==='shared').length===1)return{stackTrace:{callFrames:[frame]}};
  if(identity.id==='malformed')return{stackTrace:{callFrames:reads.filter(row=>row.id==='malformed').length===1?'not native frames':[frame]}};
  throw Error('Stack trace with given id is not found');
 }});
 const request=(requestId,identity,loader='old',frameId='main')=>emitRequest(requestId,'/Items',loader,frameId,'GET',undefined,
  'Fetch',10,{type:'script',stack:{callFrames:[frame],parentId:identity}});
 request('first',id('first-outer'));
 request('parallel',id('first-outer'));
 await observer.collect();
 request('second',id('second-outer'));
 await observer.collect();
 assert.deepEqual(reads,[id('first-outer'),id('shared'),id('second-outer')]);
 assert.deepEqual(observer.captureErrors,[]);
 const first=observer.requestRecord('first').asyncStack.parentReads[1],second=observer.requestRecord('second').asyncStack.parentReads[1];
 assert.deepEqual(second,first,'reused raw reply retains the exact original capture time and stack');
 assert.notEqual(second.response,first.response,'each request retains its own snapshot of the native reply');
 assert.deepEqual(observer.requestRecord('parallel').asyncStack.parentReads,observer.requestRecord('first').asyncStack.parentReads);
 assert.deepEqual(observer.requestRecord('second').resolvedInitiator.stack.parent.parent,first.response.stackTrace);

 request('other-loader',id('shared'),'new');
 request('other-frame',id('shared'),'old','subframe');
 request('other-debugger',id('shared','foreign-debugger'));
 request('missing-debugger',id('shared',''));
 request('unknown',id('unseen'));
 request('malformed',id('malformed'));
 await observer.collect();
 assert.deepEqual(reads.slice(3),[id('shared'),id('shared'),id('shared','foreign-debugger'),id('shared',''),id('unseen'),id('malformed')]);
 assert.deepEqual(observer.captureErrors.map(row=>[row.requestId,row.phase]),
  ['other-loader','other-frame','other-debugger','missing-debugger','unknown','malformed'].map(requestId=>[requestId,'native-async-parent']));
 for(const {requestId} of observer.captureErrors)assert.deepEqual(observer.requestRecord(requestId).asyncStack.parentReads,[]);
 request('later-valid',id('malformed'));
 await observer.collect();
 assert.deepEqual(reads.at(-1),id('malformed'));
 assert.deepEqual(observer.requestRecord('later-valid').asyncStack.parentReads[0].stackTrace.callFrames,[frame]);
});

test('T-RACE-9 bounds saved async parent replies',async t=>{
 const reads=new Map();
 const frame={functionName:'nativeParent',scriptId:'1',url:'http://127.0.0.1:8197/web/client.js',lineNumber:1,columnNumber:5};
 const {observer,emitRequest}=await pendingNativeRequests(t,[],{asyncStackDepth:32,sendNative(method,params){
  if(method!=='Debugger.getStackTrace')return;
  const {id}=params.stackTraceId;
  reads.set(id,(reads.get(id)||0)+1);
  return{stackTrace:{callFrames:[frame]}};
 }});
 const request=(requestId,id)=>emitRequest(requestId,'/Items','old','main','GET',undefined,'Fetch',10,
  {type:'script',stack:{callFrames:[frame],parentId:{debuggerId:'debugger',id}}});
 for(let index=0;index<=256;index++)request('request-'+index,String(index));
 await observer.collect();
 request('recent','256');
 request('evicted','0');
 await observer.collect();
 assert.equal(reads.get('256'),1);
 assert.equal(reads.get('0'),2);
 assert.deepEqual(observer.captureErrors,[]);
});

test('T-RACE-9 proven document replacement retires exact old fetch and font while the same-URL current request settles normally',async t=>{
 const {page,raw,observer,add,navigate}=await pendingNativeRequests(t);
 const old=add('old-fetch','/Items'),font=add('old-font','/web/icons.woff2',{type:'Font'});
 const current=add('current-fetch','/Items',{loader:'new'});
 navigate('new');
 let time=100,waits=0;
 const proof=await helper.settle(page,{events:[],async clear(){}},{timeoutMs:100,now:()=>time,displacedDocumentRequests:observer.displacedDocumentRequests,pause:async()=>{
  assert.deepEqual([...page.pendingByRequest.keys()], [old,font,current]);
  assert.equal([...page.pending.values()][0],2,'settlement leaves the original request ledger intact');
  waits++;time+=10;raw.emit('requestfinished',current);
 }});
 assert.equal(waits,1);
 assert(proof.complete);
 assert.deepEqual(proof.observations[0].pendingRequests,[{key:'GET '+current.url(),count:1}]);
 assert.deepEqual(proof.retiredDocumentRequests.map(row=>[row.nativeRequestId,row.loaderId,row.replacementLoaderId]),[['old-fetch','old','new'],['old-font','old','new']]);
 assert.deepEqual(observer.requestRecords.map(row=>row.requestId),['old-fetch','current-fetch'],'font ownership did not widen native body evidence');
 assert.equal(observer.records.length,0,'retirement must not manufacture a native response');
});

test('T-RACE-9 retires a terminal HomeReads POST without dropping a current or unproven POST',async t=>{
 const {observer,session,add,navigate}=await pendingNativeRequests(t,[],{basePath:'/jellyfin'});
 const route='/jellyfin/Velvetfin/HomeReads';
 const completed=add('completed',route,{method:'POST'});
 const pending=add('pending',route,{method:'POST'});
 const current=add('current',route,{method:'POST',loader:'new'});
 const settings=add('settings','/jellyfin/DisplayPreferences/velvetfin',{method:'POST'});
 const spoof=add('different-path',route+'/extra',{method:'POST'});
 navigate('new');
 assert.equal(observer.displacedDocumentRequests().size,0,'retirement alone does not prove a POST finished');
 for(const requestId of ['completed','current','settings','different-path']){
  session.emit('Network.loadingFailed',{requestId,timestamp:11,canceled:true});
 }
 const displaced=observer.displacedDocumentRequests();
 assert.deepEqual([...displaced.keys()],[completed]);
 assert.deepEqual(displaced.get(completed).terminal,{method:'Network.loadingFailed',timestamp:11,canceled:true});
 for(const request of [pending,current,settings,spoof])assert.equal(displaced.has(request),false);
 assert.equal(observer.requestRecords.length,0,'retirement leaves the response-body observer GET-only');
});

test('T-RACE-9 accepts only the exact native timer script in the current default document context',async t=>{
 const {session,observer,commands,origin,route}=await pendingNativeRequests(t,[],{trackSeededTimers:true,basePath:'/jellyfin'});
 const document=['main','old',route+'#/home',100],url=route+'main.jellyfin.bundle.js',sha256='a'.repeat(64);
 const context=(id,uniqueId,auxData,contextOrigin=origin)=>session.emit('Runtime.executionContextCreated',{
  context:{id,uniqueId,origin:contextOrigin,auxData}});
 const parsed=(executionContextId,scriptId,extra={})=>session.emit('Debugger.scriptParsed',{
  executionContextId,scriptId,url,hash:sha256,startLine:0,startColumn:0,...extra});
 assert.equal(commands.filter(name=>name==='Debugger.enable').length,1);
 assert.ok(commands.includes('Runtime.enable')&&commands.indexOf('Runtime.enable')<commands.indexOf('Debugger.enable'));
 const initial=commands.slice();
 const exact={frameId:'main',isDefault:true,type:'default'};
 context(1,'iframe-world',{...exact,frameId:'iframe'});parsed(1,'iframe');
 context(2,'isolated-world',{...exact,isDefault:false,type:'isolated'});parsed(2,'isolated');
 context(3,'foreign-world',exact,'https://unowned.invalid');parsed(3,'foreign-frame');
 assert.equal(observer.nativeTimerScriptHash(document,url),undefined);
 context(4,'main-world',exact);
 parsed(4,'spoof',{hasSourceURL:true});parsed(4,'edit',{isLiveEdit:true});
 parsed(4,'inline',{startColumn:9});parsed(4,'bad-hash',{hash:'not-sha256'});
 parsed(4,'wrong-world',{executionContextAuxData:{...exact,frameId:'iframe'}});
 parsed(4,'different-url',{url:url+'?cache=old'});
 const wrongRoot=origin+'/web/main.jellyfin.bundle.js';
 parsed(4,'wrong-web-root',{url:wrongRoot});
 assert.equal(observer.nativeTimerScriptHash(document,url),undefined);
 assert.equal(observer.nativeTimerScriptHash(document,wrongRoot),undefined);
 parsed(4,'actual',{executionContextAuxData:exact});
 assert.equal(observer.nativeTimerScriptHash(document,url),sha256);
 const sdk=route+'node_modules.%40jellyfin.sdk.bundle.js?v=native',reconnect=require('../../tools/rig/runtime-registry.json').seededReconnectSource;
 parsed(4,'actual-sdk',{url:sdk,hash:reconnect.sha256,executionContextAuxData:exact});
 assert.equal(observer.nativeTimerScriptHash(document,sdk),reconnect.sha256,'the original native provider captures SDK without a timer registry allowlist');
 assert.equal(observer.nativeTimerScriptHash(document,url+'?cache=new'),undefined);
 assert.equal(observer.nativeTimerScriptHash(['iframe','old',document[2],100],url),undefined);
 assert.equal(observer.nativeTimerScriptHash(['main','foreign-loader',document[2],100],url),undefined);
 assert.equal(observer.nativeTimerScriptHash(['main','old','https://unowned.invalid',100],url),undefined);
 assert.deepEqual(commands,initial,'provenance lookup adds no renderer queries');
 parsed(4,'second-actual');
 assert.equal(observer.nativeTimerScriptHash(document,url),undefined,'ambiguous script IDs cannot establish ownership');
});

test('T-RACE-9 retires timer source identity on loader replacement and context teardown',async t=>{
 const {session,observer,navigate,origin,route}=await pendingNativeRequests(t,[],{trackSeededTimers:true});
 const url=route+'main.jellyfin.bundle.js',first=['main','old',route,100],second=['main','new',route,200];
 const context=(id,uniqueId)=>session.emit('Runtime.executionContextCreated',{
  context:{id,uniqueId,origin,auxData:{frameId:'main',isDefault:true,type:'default'}}});
 const parsed=(executionContextId,scriptId,hash)=>session.emit('Debugger.scriptParsed',{
  executionContextId,scriptId,url,hash,startLine:0,startColumn:0});
 context(10,'old-world');parsed(10,'old-script','a'.repeat(64));
 assert.equal(observer.nativeTimerScriptHash(first,url),'a'.repeat(64));
 navigate('new');
 assert.equal(observer.nativeTimerScriptHash(first,url),undefined);
 assert.equal(observer.nativeTimerScriptHash(second,url),undefined);
 context(10,'new-world');parsed(10,'new-script','b'.repeat(64));
 assert.equal(observer.nativeTimerScriptHash(second,url),'b'.repeat(64));
 session.emit('Runtime.executionContextDestroyed',{executionContextId:10,executionContextUniqueId:'old-world'});
 assert.equal(observer.nativeTimerScriptHash(second,url),'b'.repeat(64),'stale destruction cannot remove the new unique context');
 context(11,'ambiguous-world');parsed(11,'ambiguous-script','c'.repeat(64));
 assert.equal(observer.nativeTimerScriptHash(second,url),undefined,'two live default contexts are unproven');
 session.emit('Runtime.executionContextDestroyed',{executionContextId:11,executionContextUniqueId:'ambiguous-world'});
 assert.equal(observer.nativeTimerScriptHash(second,url),'b'.repeat(64));
 session.emit('Runtime.executionContextDestroyed',{executionContextId:10,executionContextUniqueId:'new-world'});
 assert.equal(observer.nativeTimerScriptHash(second,url),undefined);
 context(12,'after-destroy');parsed(12,'after-destroy-script','d'.repeat(64));
 assert.equal(observer.nativeTimerScriptHash(second,url),'d'.repeat(64));
 session.emit('Runtime.executionContextsCleared');
 assert.equal(observer.nativeTimerScriptHash(second,url),undefined);
});

test('T-RACE-9 reads and releases only source-bound native artwork callbacks in the current renderer',async t=>{
 const pin=require('../../tools/rig/runtime-registry.json').seededArtworkSource,inspections=[];
 const exact={type:pin.type,lineNumber:pin.line,columnNumber:pin.column,scriptId:'owned-artwork',backendNodeId:74,
  useCapture:false,passive:false,once:false};
 let inspectHome=false,display='none',activeAnimations=[];
 let rows=[exact,{...exact,backendNodeId:72},{...exact,scriptId:'impostor'},{...exact,type:'load'},
  {...exact,columnNumber:pin.column+1}],duringInspection;
 const {session,observer,navigate,origin,route}=await pendingNativeRequests(t,[],{trackSeededTimers:true,basePath:'/jellyfin',
  sendNative(method,params){
   if(method==='Runtime.evaluate'){
    inspections.push(params);
    return {result:{objectId:'live-document',subtype:'node'}};
   }
   if(method==='DOMDebugger.getEventListeners'){
    inspections.push(params);duringInspection?.();return {listeners:rows};
   }
   if(method==='DOM.resolveNode'&&inspectHome&&params.backendNodeId===74)return{object:{objectId:'stock-image'}};
   if(method==='Runtime.callFunctionOn'&&params.objectId==='stock-image'){
    const root={closest:()=>null,getClientRects:()=>[{}]};
    const section={className:'sections homeSectionsContainer',parentElement:{querySelector:()=>root}};
    const classes=['cardImageContainer','lazy','lazy-image-fadein-fast'];
    const element={tagName:'A',isConnected:true,classList:{contains:name=>classes.includes(name)},
     closest:()=>section,getAnimations:()=>activeAnimations,hasAttribute:()=>false,style:{backgroundImage:'url("poster.png")'}};
    const value=require('node:vm').runInNewContext(`(${params.functionDeclaration}).call(element)`,{element,
     getComputedStyle:node=>node===section?{display}:{animationName:'fadein'}});
    return{result:{value:JSON.parse(JSON.stringify(value))}};
   }
   if(method==='Runtime.releaseObjectGroup')inspections.push(params);
  }});
 const document=['main','old',route+'#/home',21];
 const world={frameId:'main',isDefault:true,type:'default'};
 session.emit('Runtime.executionContextCreated',{context:{id:4,uniqueId:'main-world',origin,auxData:world}});
 const parsed={executionContextId:4,scriptId:'owned-artwork',url:route+pin.file+'?version=native',
  hash:pin.sha256,startLine:0,startColumn:0,executionContextAuxData:world};
 const read=async()=> (await observer.nativeListenerEvidence(document,pin))?.nativeArtwork;
 assert.equal(await read(),undefined);
 session.emit('Debugger.scriptParsed',{...parsed,url:route+'other/'+pin.file});
 assert.equal(await read(),undefined);
 session.emit('Debugger.scriptParsed',parsed);
 assert.deepEqual(await read(),{file:pin.file,sourceSha256:pin.sha256,line:pin.line,column:pin.column,type:pin.type,pending:[72,74]});
 const [evaluate,debuggerRead,release]=inspections;
 assert.equal(evaluate.uniqueContextId,'main-world');
 assert.ok(evaluate.expression.includes(JSON.stringify(document[2]))&&evaluate.expression.includes('performance.timeOrigin===21'));
 assert.deepEqual(debuggerRead,{objectId:'live-document',depth:-1,pierce:false});
 assert.deepEqual(release,{objectGroup:evaluate.objectGroup});
 inspectHome=true;
 assert.deepEqual((await read()).hiddenHome,[{backendNodeId:74,tag:'A',sectionClass:'sections homeSectionsContainer',
  sectionDisplay:'none',fadeClass:'lazy-image-fadein-fast',animations:0,painted:true}]);
 display='block';assert.equal((await read()).hiddenHome,undefined);
 display='none';activeAnimations=[{}];assert.equal((await read()).hiddenHome,undefined);
 activeAnimations=[];inspectHome=false;
 const length=inspections.length;
 assert.equal(await observer.nativeListenerEvidence(document,{...pin,sha256:'0'.repeat(64)}),undefined);
 assert.equal(await observer.nativeListenerEvidence(['main','other',document[2],21],pin),undefined);
 assert.equal(inspections.length,length);
 for(const ambiguous of [[{...exact,once:true}],[exact,exact],[{...exact,backendNodeId:undefined}]]){
  rows=ambiguous;assert.equal(await read(),undefined);
  assert.deepEqual(inspections.at(-1),release);
 }
 rows=[];assert.deepEqual((await read()).pending,[]);
 duringInspection=()=>navigate('new');
 assert.equal(await read(),undefined,'retirement during inspection invalidates an otherwise empty read');
 assert.deepEqual(inspections.at(-1),release);
});

test('T-RACE-9 proves the native notification pair on the same inspected Document without another census',async t=>{
 const {seededArtworkSource:artwork,seededNotificationSource:pin}=require('../../tools/rig/runtime-registry.json');
 const listener=type=>({type,lineNumber:pin.line,columnNumber:pin.column,scriptId:'native-notification',backendNodeId:5,
  useCapture:false,passive:false,once:false});
 const [click,keydown]=pin.types.map(listener),nativeCalls=[];
 let rows=[keydown,click],docNode={nodeType:9,backendNodeId:5},describeError=false;
 const {session,observer,origin,route}=await pendingNativeRequests(t,[],{trackSeededTimers:true,basePath:'/jellyfin',
  sendNative(method,params){
   const name=method.split('.')[1];
   if(name==='evaluate'){nativeCalls.push(name);return {result:{objectId:'live-document',subtype:'node'}};}
   if(name==='getEventListeners'){nativeCalls.push(name);return {listeners:rows};}
   if(name==='describeNode'){
    assert.deepEqual(params,{objectId:'live-document',depth:0});nativeCalls.push(name);
    if(describeError)throw Error('no owned Document');
    return {node:docNode};
   }
   if(name==='releaseObjectGroup')nativeCalls.push(name);
  }});
 const document=['main','old',route+'#/home',21],world={frameId:'main',isDefault:true,type:'default'};
 session.emit('Runtime.executionContextCreated',{context:{id:4,uniqueId:'main-world',origin,auxData:world}});
 const parsed=(source,scriptId)=>session.emit('Debugger.scriptParsed',{executionContextId:4,scriptId,url:route+source.file,
  hash:source.sha256,startLine:0,startColumn:0,executionContextAuxData:world});
 parsed(artwork,'native-artwork');
 const read=(source=pin)=>observer.nativeListenerEvidence(document,artwork,source);
 assert.deepEqual((await read()).nativeArtwork.pending,[],'unknown notification provenance leaves artwork observation intact');
 assert.equal((await read()).nativeNotifications,undefined);
 parsed(pin,'native-notification');nativeCalls.length=0;
 const proof={file:pin.file,sourceSha256:pin.sha256,line:pin.line,column:pin.column,types:pin.types};
 assert.deepEqual((await read()).nativeNotifications,{...proof,documentBackendNodeId:5,
  pending:[{type:'click',backendNodeId:5},{type:'keydown',backendNodeId:5}]});
 assert.deepEqual(nativeCalls,['evaluate','getEventListeners','describeNode','releaseObjectGroup']);
 rows=[{...click, scriptId:'foreign'}, {...keydown,scriptId:'foreign'}];nativeCalls.length=0;
 assert.deepEqual((await read()).nativeNotifications,{...proof,pending:[]},'a different function cannot become an owned registration');
 assert.deepEqual(nativeCalls,['evaluate','getEventListeners','releaseObjectGroup']);
 for(const malformed of [[click],[click,click],[click,{...keydown,backendNodeId:6}],[click,{...keydown,once:true}],
  [click,{...keydown,scriptId:'foreign'}],[click,keydown,{...click,type:'pointerdown'}]]){
  rows=malformed;
  const readback=await read();
  assert.deepEqual(readback.nativeArtwork.pending,[]);
  assert.equal(readback.nativeNotifications,undefined);
 }
 rows=[click,keydown];docNode={nodeType:1,backendNodeId:5};
 assert.equal((await read()).nativeNotifications,undefined,'a native element is not the inspected Document');
 docNode={nodeType:9,backendNodeId:6};
 assert.equal((await read()).nativeNotifications,undefined,'pair must belong to this exact Document');
 docNode={nodeType:9,backendNodeId:5};describeError=true;
 assert.equal((await read()).nativeNotifications,undefined);
 assert.equal(nativeCalls.at(-1),'releaseObjectGroup');
 assert.equal((await read({...pin,sha256:'0'.repeat(64)})).nativeNotifications,undefined);
});

for(const [type,url] of [
 ['Script','/web/38965.8c6294200e324c6bd2bf.chunk.js'],
 ['Stylesheet','/web/66884.1cd569ac04ac2a6cd721.css']
])test('T-RACE-9 keeps a current Jellyfin '+type+' pending when the same asset was retired by reload',async t=>{
 const {page,raw,session,observer,add,navigate}=await pendingNativeRequests(t);
 const old=add('old-chunk',url,{type});
 const current=add('new-chunk',url,{type,loader:'new'});
 navigate('new');
 assert.ok(observer.displacedDocumentRequests().has(old),'the exact old native frame and replaced loader must own the pending asset');
 session.emit('Network.loadingFailed',{requestId:'old-chunk',timestamp:11,canceled:true});
 let now=100,waits=0;
 const proof=await helper.settle(page,{events:[],async clear(){}},{timeoutMs:100,now:()=>now,
  displacedDocumentRequests:observer.displacedDocumentRequests,pause:async()=>{
   waits++;now+=10;
   assert.deepEqual([...page.pendingByRequest.keys()],[old,current]);
   assert.equal(observer.displacedDocumentRequests().has(current),false,'the current same-URL native loader remains active');
   raw.emit('requestfinished',current);
  }});
 assert.equal(waits,1);
 assert.equal(proof.complete,true);
 assert.equal(proof.observations[0].pendingRequests[0].count,1);
 assert.deepEqual(proof.retiredDocumentRequests.map(row=>[row.nativeRequestId,row.requestGuid,row.frameId,row.loaderId,row.replacementLoaderId,row.type,row.terminal?.canceled]),
  [['old-chunk','pw-old-chunk','main','old','new',type,true]]);
 assert(page.pendingByRequest.has(old),'the old raw request remains available for inspection');
 assert.deepEqual(observer.requestRecords,[],'asset retirement must not capture endpoint response bodies');
 const hung=add('hung-current',url,{type,loader:'new'});
 await assert.rejects(helper.settle(page,{events:[],async clear(){}},{timeoutMs:20,now:()=>now,
  displacedDocumentRequests:observer.displacedDocumentRequests,pause:async ms=>{now+=ms;}}),error=>{
   assert.equal(error.settlement.complete,false);
   assert.deepEqual(error.settlement.pendingRequests,[{key:'GET '+hung.url(),count:1}]);
   return /finite deadline/.test(error.message);
  });
 assert(page.pendingByRequest.has(hung),'an actually hung current request cannot be retired by its URL');
});

for(const type of ['Fetch','Stylesheet'])test('T-RACE-9 unchanged, child, ambiguous and mismatched native evidence cannot release a pending '+type,async t=>{
 const {page,observer,add,navigate,emitRequest}=await pendingNativeRequests(t);
 const path=type==='Stylesheet'?'/web/66884.1cd569ac04ac2a6cd721.css':'/Items';
 const current=add('current',path,{type});
 const displaced=()=>[...observer.displacedDocumentRequests().values()].map(row=>row.nativeRequestId);
 navigate('old');navigate('child-new',{id:'child',parentId:'main'});
 assert.deepEqual(displaced(),[]);
 assert(page.pendingByRequest.has(current));
 const child=add('child',path,{type,frameId:'child'});
 const redirect=add('redirect',path,{type});emitRequest('redirect',path,'old','main','GET',{},type);
 const wrongUrl=add('wrong-url',path,{type,nativeUrl:path+'/other'});
 const wrongMethod=add('wrong-method',path,{type,method:'POST',nativeMethod:'GET'});
 const oldSave=add('old-save','/DisplayPreferences/velvetfin',{method:'POST'});
 const wrongOwner=add('wrong-owner',path,{type,loader:'some-other-document'});
 const document=add('document','/web/',{type:'Document'});
 navigate('restored',{type:'BackForwardCacheRestore'});
 assert.deepEqual(displaced(),[]);
 navigate('old',{type:'BackForwardCacheRestore'});
 navigate('new');
 assert.deepEqual(displaced(),['current']);
 navigate('old',{type:'BackForwardCacheRestore'});
 assert.deepEqual(displaced(),[],'a previously displaced request blocks settlement when its loader is restored');
 navigate('new');
 assert.deepEqual(displaced(),['current']);
 assert.deepEqual([...page.pendingByRequest.keys()],[current,child,redirect,wrongUrl,wrongMethod,oldSave,wrongOwner,document]);
});

for(const fault of [null,'different renderer','duplicate send','unowned request','changed native request ID','trace loss']){
 test('T-RACE-9 retains a pending native send across trace windows'+(fault?' and rejects '+fault:''),async t=>{
  const path='/Items?userId=owned',url='http://127.0.0.1:8197'+path;
  const event=(name,ts,data)=>({cat:'devtools.timeline',ph:'I',name,ts,pid:5,tid:6,args:{data}});
  const send=(requestId,ts)=>event('ResourceSendRequest',ts,{requestId,url,frame:'main',requestMethod:'GET'});
  const finish=(requestId,ts)=>event('ResourceFinish',ts,{requestId,didFail:true});
  const nextSend=send('later',10_010_000),nextFinish=finish(fault==='changed native request ID'?'other':'later',10_040_000);
  if(fault==='different renderer')nextFinish.tid=11;
  const first={events:[send('earlier',10_000_000),finish('earlier',10_020_000),nextSend]};
  const second={events:fault==='duplicate send'?[nextSend,nextFinish]:[nextFinish]};
  const traceWindows=fault==='trace loss'?[first,{events:[],dataLossOccurred:true},second]:[first,second];
  const {page,raw,observer,add,navigate,commands,emitRequest}=await pendingNativeRequests(t,[],{traceWindows});
  const read=()=>observer.readRetiredDocumentTerminals();
  await read();
  const earlier=add('earlier',path);
  await read();
  assert.equal(commands.filter(command=>command==='Tracing.end').length,0,'a current request alone never flushes the trace');
  navigate('middle');
  const later=add('later',path,{loader:'middle',timestamp:10.01});
  if(fault==='unowned request')raw.emit('requestfinished',later);
  await read();
  assert.equal(observer.displacedDocumentRequests().get(earlier).terminal?.method,'Tracing.ResourceFinish');
  assert.equal(observer.displacedDocumentRequests().has(later),false,'the later request has its original loader');
  if(fault==='unowned request')raw.emit('request',later);
  if(fault==='changed native request ID'){
   emitRequest('other',path,'middle','main','GET',undefined,'Fetch',10.01);
   page.requestRecords.get(later).nativeRequestId='other';
  }
  navigate('new');
  if(fault==='trace loss'){
   await assert.rejects(read(),/reported data loss/);
   assert.equal(observer.displacedDocumentRequests().get(later).terminal,undefined);
   await read(); // A new capture starts after the failed stream is closed.
  }
  await read();
  const terminal=observer.displacedDocumentRequests().get(later).terminal;
  assert.deepEqual(terminal,fault?undefined:{method:'Tracing.ResourceFinish',timestamp:10.04,didFail:true,
   requestTimestamp:10.01,rendererPid:5,rendererTid:6,nativeRequestId:'later'});
  assert.deepEqual([...page.pendingByRequest.keys()],[earlier,later],'the trace leaves the raw pending ledger intact');
 });
}

test('T-RACE-9 preserves a retired request send when its first trace cut precedes the native terminal',async t=>{
 const url='http://127.0.0.1:8197/Items?userId=owned';
 const event=(name,ts,data,pid=5,tid=6)=>({cat:'devtools.timeline',ph:'I',name,ts,pid,tid,args:{data}});
 const send=event('ResourceSendRequest',10_000_000,{requestId:'deferred',url,frame:'main',requestMethod:'GET'});
 const finish=event('ResourceFinish',10_040_000,{requestId:'deferred',didFail:true});
 for(const fault of [null,'different renderer','different request','duplicate send','duplicate finish']){
  const terminal=structuredClone(finish);
  if(fault==='different renderer')terminal.tid=11;
  if(fault==='different request')terminal.args.data.requestId='foreign';
  const second=fault==='duplicate send'?[send,terminal]:fault==='duplicate finish'?[terminal,terminal]:[terminal];
  const {page,observer,add,navigate}=await pendingNativeRequests(t,[],{traceWindows:[{events:[send]},{events:second}]});
  const read=()=>observer.readRetiredDocumentTerminals();
  await read();
  const old=add('deferred','/Items?userId=owned');
  navigate('middle');
  await read();
  assert.equal(observer.displacedDocumentRequests().get(old).terminal,undefined,'an early trace cut cannot invent a terminal');
  const current=add('current','/Items?userId=owned',{loader:'middle',timestamp:10.01});
  await read();
  assert.deepEqual(observer.displacedDocumentRequests().get(old).terminal,fault?undefined:{
   method:'Tracing.ResourceFinish',timestamp:10.04,didFail:true,requestTimestamp:10,
   rendererPid:5,rendererTid:6,nativeRequestId:'deferred'
  },fault||'the later real terminal must join the retained original send');
  assert.equal(observer.displacedDocumentRequests().has(current),false,'the same-URL current request remains independently pending');
  assert.deepEqual([...page.pendingByRequest.keys()],[old,current],'both actual requests remain in the raw Page ledger');
 }
});

for(const name of ['Fetch','Image','Stylesheet','HomeReads POST'])test('T-RACE-9 resource checkpoint binds timeline completion to the exact retired '+name,async t=>{
 const traceEvents=[];
 const {page,raw,observer,add,navigate}=await pendingNativeRequests(t,traceEvents);
 const homeReads=name==='HomeReads POST', type=homeReads?'Fetch':name, method=homeReads?'POST':'GET';
 const asset=homeReads?'/Velvetfin/HomeReads':type==='Image'?'/Items/movie/Images/Primary?tag=owned':type==='Stylesheet'?'/web/66884.1cd569ac04ac2a6cd721.css':'/Items';
 const current=add('current',asset,{loader:'new',type,method});
 let loader='old';
 const view={url:'http://127.0.0.1:8197/web/#/home',timeOrigin:21,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 page.evaluate=async()=>structuredClone(view);
 const resources=helper.observeResources({
  read:async()=>({current:{userId:'actor'},document:['main',loader,view.url,view.timeOrigin]}),
  documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
  snapshot:async()=>({timeOrigin:view.timeOrigin,counts:{jsEventListeners:8,observers:3,timeouts:2,intervals:1}}),
  pause:async()=>{}
 },{displacedDocumentRequests:observer.displacedDocumentRequests,prepareCheckpoint:()=>observer.readRetiredDocumentTerminals()});
 const sample=phase=>resources.checkpoint(page,state,phase);
 await sample('before actions');
 const requests=[];
 const event=(name,ts,data,pid=5,tid=6)=>({cat:'devtools.timeline',ph:'I',name,ts,pid,tid,args:{data}});
 function request(requestId,{send={},finish={},pid=5,finishAt=10_020_000,duplicate=false}={}){
  const rawRequest=add(requestId,asset,{type,method});
  const start=event('ResourceSendRequest',10_000_000,{requestId,url:rawRequest.url(),frame:'main',requestMethod:method,...send});
  const end=event('ResourceFinish',finishAt,{requestId,didFail:true,...finish},pid);
  traceEvents.push(start,end);
  if(duplicate)traceEvents.push(end);
  requests.push(rawRequest);
  return rawRequest;
 }
 const failed=request('old-failed'),finished=request('old-finished',{finish:{didFail:false}});
 const decoys=[
  request('wrong-frame',{send:{frame:'other'}}),
  request('wrong-url',{send:{url:'http://127.0.0.1:8197/Items/else'}}),
  request('wrong-method',{send:{requestMethod:homeReads?'GET':'POST'}}),
  request('wrong-renderer',{pid:9}),
  request('wrong-order',{finishAt:9_999_999}),
  request('duplicate-terminal',{duplicate:true})
 ];
 loader='new';navigate(loader);
 assert.equal((await sample('decoys plus active request')).status,'unmatched');
 for(const request of decoys)raw.emit('requestfinished',request);
 assert.equal((await sample('active request')).status,'unmatched');
 raw.emit('requestfinished',current);
 const baseline=await sample('baseline');
 assert.equal(baseline.status,'sampled');
 assert.deepEqual(baseline.retiredDocumentRequests.map(row=>[row.nativeRequestId,row.terminal?.method,row.terminal?.didFail]),[
  ['old-failed','Tracing.ResourceFinish',true],['old-finished','Tracing.ResourceFinish',false]
 ]);
 assert.deepEqual([...page.pendingByRequest.keys()],[failed,finished]);
 assert.equal(page.requestRecords.get(failed).type,type.toLowerCase());
 assert.deepEqual((await sample('final')).delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 loader='old';navigate(loader,{type:'BackForwardCacheRestore'});
 assert.equal((await sample('restored document')).status,'unmatched');
});

for(const type of ['Fetch','Stylesheet'])test('T-RACE-9 scopes raw resources to the native current document while retaining old '+type+' without terminals',async t=>{
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const path=type==='Stylesheet'?'/web/66884.1cd569ac04ac2a6cd721.css':'/Items';
 for(const fault of [null,'no native map','wrong frame','wrong URL','wrong method','no replacement']){
  const {page,raw,observer,add,navigate}=await pendingNativeRequests(t);
  const old=add('old',path,{type,
   frameId:fault==='wrong frame'?'foreign':'main',nativeUrl:fault==='wrong URL'?path+'/foreign':path,
   nativeMethod:fault==='wrong method'?'POST':'GET'
  });
  navigate('new',{type:fault==='no replacement'?'BackForwardCacheRestore':'Navigation'});
  const current=add('current',path,{type,loader:'new'});
  let loader='new',listeners=8,countReads=0;
  const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
  page.evaluate=async()=>structuredClone(view);
  const resources=helper.observeResources({
   read:async()=>({current:{userId:'actor'},document:['main',loader,url,timeOrigin]}),documentIdentity:log=>log.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),pause:async()=>{},
   snapshot:async()=>{countReads++;return{timeOrigin,counts:{jsEventListeners:listeners,observers:3,timeouts:2,intervals:1}};}
  },fault==='no native map'?{}:{displacedDocumentRequests:observer.displacedDocumentRequests});
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  assert.equal((await resources.checkpoint(page,state,0)).status,'unmatched','the same-URL current request must finish first');
  assert.equal(countReads,0);
  raw.emit('requestfinished',current);
  const baseline=await resources.checkpoint(page,state,1);
  if(fault){
   assert.equal(baseline.status,'unmatched',fault);
   assert.equal(countReads,0,fault);
   continue;
  }
  assert.equal(baseline.status,'sampled','native document replacement is sufficient to scope an old request');
  assert.equal(baseline.baseline,null);
  assert.equal(baseline.retiredDocumentRequests[0].terminal,undefined);
  assert.equal(observer.displacedDocumentRequests().get(old).terminal,undefined);
  listeners=9;
  const final=await resources.checkpoint(page,state,'final');
  assert.equal(final.baseline,1,'comparison keeps the first matching independent raw sample');
  assert.deepEqual(final.delta,{listeners:1,observers:0,timeouts:0,intervals:0},'unexplained listener growth remains in the raw comparison');
  assert.deepEqual([...page.pendingByRequest.keys()],[old],'current-document sampling leaves the raw old request ledger intact');
  loader='old';navigate(loader,{type:'BackForwardCacheRestore'});
  assert.equal((await resources.checkpoint(page,state,'restored')).status,'unmatched');
 }
});

for(const type of ['Fetch','Stylesheet'])for(const [method,terminal] of [
 ['Network.loadingFailed',{method:'Network.loadingFailed',timestamp:12,canceled:true}],
 ['Network.loadingFinished',{method:'Network.loadingFinished',timestamp:12}]
])test('T-RACE-9 retains exact displaced '+type+' terminal diagnostics via '+method,async t=>{
 const {page,raw,session,observer,add,navigate}=await pendingNativeRequests(t);
 const path=type==='Stylesheet'?'/web/66884.1cd569ac04ac2a6cd721.css':'/Items';
 const old=add('old-fetch',path,{type}),current=add('current-fetch',path,{type,loader:'new'});
 navigate('new');
 let loader='new',gcCalls=0;
 const view={url:'http://127.0.0.1:8197/web/#/home',timeOrigin:21,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 page.evaluate=async()=>structuredClone(view);
 const resources=helper.observeResources({
  read:async()=>({current:{userId:'actor'},document:['main',loader,view.url,view.timeOrigin]}),
  documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>{gcCalls++;}}}),
  snapshot:async()=>({timeOrigin:view.timeOrigin,counts:{jsEventListeners:8,observers:3,timeouts:2,intervals:1}}),
  pause:async()=>{}
 },{displacedDocumentRequests:observer.displacedDocumentRequests});
 const sample=phase=>resources.checkpoint(page,state,phase);
 raw.emit('requestfinished',current);
 session.emit(method,{requestId:'old-fetch',timestamp:9,canceled:true});
 assert.equal(observer.displacedDocumentRequests().get(old).terminal,undefined,'a timestamp before the native send cannot prove termination');
 assert.equal((await sample('native ownership proven')).status,'sampled','T-RACE-9 compares the current document using native ownership');
 assert.equal(gcCalls,1);
 session.emit(method,{requestId:'old-fetch',timestamp:12,...(terminal.canceled?{canceled:true}:{})});
 const newer=add('newer-fetch',path,{type,loader:'new'});
 assert.equal((await sample('current pending')).status,'unmatched','exact old evidence does not release the current same-URL fetch');
 raw.emit('requestfinished',newer);
 const baseline=await sample('baseline');
 assert.equal(baseline.status,'sampled');
 assert.deepEqual(baseline.retiredDocumentRequests.map(row=>[row.nativeRequestId,row.terminal]),[['old-fetch',terminal]]);
 const final=await sample('final');
 assert.equal(final.baseline,0);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 assert.deepEqual([...page.pendingByRequest.keys()],[old],'sampling preserves the original request ledger');
 assert.equal(observer.records.length,0,'a native terminal event does not invent response headers or body');
 loader='old';navigate('old',{type:'BackForwardCacheRestore'});
 assert.equal((await sample('restored pending')).status,'unmatched','a restored loader blocks despite previous retirement');
 assert.equal(gcCalls,3);
});

test('T-RACE-9 waits for the same post-Settings Home genre rows before counting resources',async()=>{
 const {runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const ownerSelector='#indexPage:not(.hide) .mqh-root';
 const pendingSelector='.mqh-skel[data-row="genres"], .mqh-skel[data-row^="genre:"]';
 const errorSelector='.mqh-load-error[data-row="genres"], .mqh-load-error[data-row^="genre:"]';
 for(const outcome of ['settled','offscreen band','owner replaced','rows replaced','actor changed','loader changed','error','pending','generated']){
  let time=0,rootReads=0,countReads=0,disposed=0,actor='actor',loader='loader',errors=false;
  let pending=outcome==='offscreen band'?['genres']:['genre:Fixture Drama','genre:<'],done=[];
  const root={isConnected:true,closest:()=>null,getClientRects:()=>[{}]},
   rows={isConnected:true,querySelectorAll(selector){
    assert.equal(selector,pendingSelector);return pending.map(row=>({dataset:{row}}));
   },querySelector(selector){assert.equal(selector,errorSelector);return errors?{}:null;}};
  let liveRoot=root,liveRows=rows;
  root.querySelectorAll=selector=>{assert.equal(selector,':scope > .mqh-rows');return[liveRows];};
  const rowsHandle={node:rows,async dispose(){disposed++;}};
  const rootHandle={
   async $(selector){assert.equal(selector,':scope > .mqh-rows');return rowsHandle;},
   async evaluate(fn,{rows,selector}){
    assert.equal(rows,rowsHandle);assert.equal(selector,ownerSelector);
    return runInNewContext(`(${fn})(node,{rows,selector})`,{node:root,rows:rows.node,selector,document:{
     querySelectorAll(selector){assert.equal(selector,ownerSelector);return[liveRoot];}
    }});
   },
   async dispose(){disposed++;}
  };
  const page={pending:new Map(),requests:[],
   raw:{locator(selector){assert.equal(selector,ownerSelector);return{async elementHandles(){rootReads++;return[rootHandle];}};}},
   evaluate:async()=>({url,timeOrigin,viewport:[1920,1080],visibility:'visible',surfaces:[[[true,2]]],
    featuredRotation:[],rows:[['libraries',true,7],...pending.map(key=>[key,true,0]),...done],
    nativeBackdropFades:[]})};
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const resources=helper.observeResources({
   read:async()=>({current:{userId:actor},document:['main',loader,url,timeOrigin]}),documentIdentity:log=>log.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
   snapshot:async()=>{countReads++;return{timeOrigin,counts:{jsEventListeners:818,observers:44,timeouts:33,intervals:6}};},
   now:()=>time,pause:async ms=>{
    time+=ms;
    if(outcome==='offscreen band'&&time<=25){pending=['genre:Fixture Drama','genre:<'];return;}
    if(outcome==='settled'||outcome==='offscreen band'||outcome==='generated'){
     if(time>=50){pending=[];done=[['genre:Fixture Drama',true,9]];}
    }else if(outcome==='owner replaced')liveRoot={};
    else if(outcome==='rows replaced')liveRows={};
    else if(outcome==='actor changed')actor='other';
    else if(outcome==='loader changed')loader='other';
    else if(outcome==='error')errors=true;
   }
  });
  const sampled=await resources.checkpoint(page,state,outcome==='generated'?34:'settings-settled');
  if(outcome==='settled'||outcome==='offscreen band'){
   assert.equal(sampled.status,'sampled',outcome);
   assert.deepEqual(sampled.view.rows,[['libraries',true,7],['genre:Fixture Drama',true,9]]);
   assert.equal(time,100,'only the two required stages: existing genre completion, then raw counter bracket');
   assert.equal(countReads,2);
   const final=await resources.checkpoint(page,state,'final');
   assert.equal(final.baseline,0);
   assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
  }else{
   assert.equal(sampled.status,'unmatched',outcome);
   assert.equal(countReads,outcome==='generated'?2:0,'counts must not start while an owned Settings genre row is pending');
   if(outcome==='generated')assert.equal(sampled.reason,'document, actor, or view changed during sample');
   else if(outcome==='pending')assert.equal(time,1000,'one fixed Node-side deadline');
  }
  assert.equal(rootReads,outcome==='generated'?0:1);
  assert.equal(disposed,outcome==='generated'?0:2);
 }
});

test('T-RACE-9 measures terminal native startup only on the same document and owned Home genres',async()=>{
 const {runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const ownerSelector='#indexPage:not(.hide) .mqh-root';
 async function scenario(change,{action='reload',homeMountAt=0}={}){
  let time=0,loader='new',actor='actor',countReads=0,disposed=0,settles=0;
  let pendingGenres=['genres'],rootLive=true;
  const root={isConnected:true,closest:()=>null,getClientRects:()=>[{}]};
  const rows={isConnected:true,querySelector:()=>null,querySelectorAll:()=>pendingGenres.map(row=>({dataset:{row}}))};
  root.querySelectorAll=()=>[rows];
  const rowsHandle={node:rows,async dispose(){disposed++;}};
  const rootHandle={async $(){return rowsHandle;},async dispose(){disposed++;},
   async evaluate(fn,{rows,selector}){
    return runInNewContext(`(${fn})(root,{rows,selector})`,{root,rows:rows.node,selector,
     document:{querySelectorAll:()=>rootLive?[root]:[]}});
   }};
  const request={nativeRequestId:'native-startup',requestGuid:'guid-startup',method:'GET',url:'http://127.0.0.1:8197/Items'};
  const requestKey='GET '+request.url,rawRequest={};
  const page={pending:new Map([[requestKey,1]]),pendingByRequest:new Map([[rawRequest,requestKey]]),
   requestRecords:new Map([[rawRequest,request]]),requests:[request],failedRequests:[],
   raw:{mouse:{async move(){assert.fail('startup sampling cannot move the pointer');}},locator(selector){
    if(selector==='.mqh-pop:visible')return{elementHandles:async()=>[]};
    assert.equal(selector,ownerSelector);return{elementHandles:async()=>[rootHandle]};
   }},
   evaluate:async()=>({url,timeOrigin,viewport:[1366,768],visibility:'visible',
    surfaces:[time<homeMountAt?[]:[[true,2]],[],[],[],[],[]],featuredRotation:[],
    rows:time<homeMountAt?[]:pendingGenres.length?[['genres',true,0]]:[['genre:Fixture Drama',true,9]],nativeBackdropFades:[]})};
  const state={creds:{UserId:'actor'},faults:{events:[],async clear(){}}};
  if(change==='held reorder')state.faults.events.push({id:1,kind:'reorder',at:0});
  const advance=async ms=>{
   time+=ms;
   if(time>=25){
    if(change==='replacement')loader='foreign';
    if(change==='actor')actor='foreign';
    if(change==='root replacement'){rootLive=false;root.isConnected=false;}
   }
   if(time>=50&&change!=='pending'){
    request.status=change==='request error'?500:200;
    page.pending.clear();page.pendingByRequest.clear();
   }
   if(time>=100&&change!=='genre pending')pendingGenres=[];
   if(time>=75&&change==='held reorder')state.faults.events[0].completedAt=time;
  };
  if(change==='no pending'){
   request.status=200;page.pending.clear();page.pendingByRequest.clear();pendingGenres=[];
  }
  const resources=helper.observeResources({
   read:async()=>({current:{userId:actor},document:['main',loader,url,timeOrigin]}),documentIdentity:log=>log.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
   snapshot:async()=>{countReads++;return {timeOrigin,counts:{jsEventListeners:8,observers:3,timeouts:2,intervals:1}};},
   now:()=>time,pause:advance
  });
  const observation={producer:'explicit-node-native-api-oracle-and-passive-browser-DOM',userId:'actor',
   nativeCurrentUser:{status:200,returnedUserId:'actor'},snapshot:{userId:'actor',url}};
  if(change==='observation')observation.nativeCurrentUser.returnedUserId='foreign';
  let lastHoverTargeted;
  if(action==='hover'&&change!=='unknown Hover')lastHoverTargeted=change==='targeted Hover';
  const flags={lastGenerated:change!=='earlier',lastReload:action==='reload',lastHover:action==='hover'||change==='last Hover',
   lastHoverTargeted,lastObservation:observation,
   currentMainFrame:()=>({id:'main',loaderId:change==='wrong frame'?'foreign':loader}),
   settleNative:()=>{settles++;return helper.settle(page,state.faults,{timeoutMs:1000,now:()=>time,pause:advance});}};
  const baseline=await resources.checkpoint(page,state,21,flags);
  const final=change?null:await resources.checkpoint(page,state,'final');
  return {baseline,final,time,countReads,disposed,settles,request};
 }
 const normal=await scenario();
 assert.equal(normal.baseline.status,'sampled','the terminal Reload needs an independent raw baseline on its new document');
 assert.equal(normal.baseline.baseline,null);
 assert.deepEqual(normal.baseline.view.rows,[['genre:Fixture Drama',true,9]]);
 assert.equal(normal.final.baseline,0);
 assert.deepEqual(normal.final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 assert.equal(normal.settles,1);
 assert.equal(normal.disposed,2);
 assert.equal(normal.countReads,4);
 assert.equal(normal.request.status,200);
 for(const action of ['home','resize']){
  const pending=await scenario(undefined,{action});
  assert.equal(pending.baseline.status,'sampled',action+' owns its actual pending native startup');
  assert.equal(pending.final.baseline,0,action);
  assert.deepEqual(pending.final.delta,normal.final.delta,action);
  assert.equal(pending.settles,1,action);
  assert.equal(pending.disposed,2,action);
 }
 const reordered=await scenario('held reorder',{action:'resize'});
 assert.equal(reordered.baseline.status,'sampled');
 assert.equal(reordered.settles,1);
 assert.equal(reordered.request.status,200);
 const quiet=await scenario('no pending',{action:'home'});
 assert.equal(quiet.baseline.status,'sampled');
 assert.equal(quiet.settles,0,'an already quiet final Home does not enter native settlement');
 assert.equal(quiet.disposed,0);
 const untargeted=await scenario(undefined,{action:'hover',homeMountAt:50});
 assert.equal(untargeted.baseline.status,'sampled','zero-target Hover can settle its delayed native preference startup');
 assert.deepEqual(untargeted.baseline.view.rows,[['genre:Fixture Drama',true,9]]);
 assert.equal(untargeted.settles,1);
 assert.equal(untargeted.disposed,2,'the Home mounted after preference delivery still owns both pinned handles');
 assert.equal(untargeted.final.baseline,0);
 assert.deepEqual(untargeted.final.delta,normal.final.delta);
 for(const change of ['earlier','targeted Hover','unknown Hover','observation','wrong frame','replacement','actor','request error','pending','genre pending']){
  const rejected=await scenario(change,{action:'hover',homeMountAt:50});
  assert.notEqual(rejected.baseline.status,'sampled',change);
  assert.equal(rejected.countReads,0,change);
 }
 for(const action of ['reload','home','resize']){
  for(const change of ['earlier','last Hover','observation','wrong frame','replacement','actor','root replacement','request error','pending','genre pending']){
   const rejected=await scenario(change,{action});
   assert.notEqual(rejected.baseline.status,'sampled',action+' '+change);
   assert.equal(rejected.countReads,0,action+' '+change);
   if(['earlier','last Hover','observation','wrong frame'].includes(change))assert.equal(rejected.settles,0,action+' '+change);
  }
 }
});

test('T-RACE-9 drains actual Page follow-on UserViews and Home reads after preference startup reaches zero',async()=>{
 const {Page}=require('../../plugin/tools/rig/e2e/playwright'),{runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 async function scenario(change){
  let time=0,actor='actor',loader='loader',countReads=0,disposed=0,views,items,genres;
  let pendingGenres=['genres'],rootLive=true;
  const raw=new EventEmitter(),page=new Page(raw,{},[]);page.rigEnvironment={engine:'chromium'};
  const add=(id,route)=>{
   const native={[Symbol('InterceptableRequest')]:{_requestId:id}};
   const request={_guid:'guid-'+id,_connection:{toImpl:()=>native},url:()=>new URL(route,url).href,
    method:()=> 'GET',postData:()=>null,resourceType:()=> 'fetch',timing:()=>({startTime:0,responseEnd:time})};
   raw.emit('request',request);return request;
  };
  const finish=(request,status=200)=>{
   raw.emit('response',{request:()=>request,status:()=>status,headers:()=>({'content-type':'application/json'}),
    ok:()=>status>=200&&status<300,json:async()=>({CustomPrefs:{}})});
   raw.emit('requestfinished',request);
  };
  const initial=add('prefs','/DisplayPreferences/velvetfin?userId=actor&client=velvetfin');
  const root={isConnected:true,closest:()=>null,getClientRects:()=>[{}]},
   rows={isConnected:true,querySelector:()=>null,querySelectorAll:()=>pendingGenres.map(row=>({dataset:{row}}))};
  root.querySelectorAll=()=>[rows];
  const rowsHandle={node:rows,async dispose(){disposed++;}},rootHandle={
   async $(){return rowsHandle;},async dispose(){disposed++;},
   async evaluate(fn,{rows,selector}){return runInNewContext(`(${fn})(root,{rows,selector})`,
    {root,rows:rows.node,selector,document:{querySelectorAll:()=>rootLive?[root]:[]}});}
  };
  raw.locator=selector=>({elementHandles:async()=>selector.includes('.mqh-pop')?[]:[rootHandle]});
  raw.mouse={async move(){assert.fail('native startup cannot reissue a pointer action');}};
  page.evaluate=async()=>({url,timeOrigin,viewport:[1366,768],visibility:'visible',
   surfaces:[time<50?[]:[[true,2]],[],[],[],[],[]],featuredRotation:[],nativeBackdropFades:[],
   rows:time<50?[]:pendingGenres.length?[['genres',true,0]]:[['genre:Fixture Drama',true,9]]});
  const state={creds:{UserId:'actor'},faults:{events:[],async clear(){}}};
  const advance=async ms=>{
   time+=ms;
   if(time===50)finish(initial);
   if(time>=75&&views&&!items&&change!=='pending'){
    finish(views);items=add('items',change==='origin'?'http://127.0.0.1:8200/Items':'/Items?userId=actor');
    if(change==='request identity')page.requestRecords.get(items).nativeRequestId='';
   }
   if(time>=100&&items&&!genres){finish(items);genres=add('genres','/Genres?userId=actor');}
   if(time===125&&genres)finish(genres,change==='HTTP failure'?500:200);
   if(time>=150)pendingGenres=[];
   if(time>=75){
    if(change==='actor')actor='foreign';
    if(change==='document')loader='foreign';
    if(change==='root'){rootLive=false;root.isConnected=false;}
   }
  };
  const resources=helper.observeResources({
   read:async()=>{
    if(time===50&&!views){
     assert.equal(page.pending.size,0,'the original real request genuinely finished before UserViews begins');
     views=add('views','/UserViews?userId=actor');
     assert.equal(page.requestRecords.get(views),page.requests.at(-1),'the real WeakMap receiver supplies the pending record');
     assert.equal(page.requests.at(-1).status,undefined);
    }
    return{current:{userId:actor},document:['main',loader,url,timeOrigin]};
   },documentIdentity:log=>log.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),now:()=>time,pause:advance,
   snapshot:async()=>{countReads++;assert.ok(time>=150);return{timeOrigin,
    counts:{jsEventListeners:8,observers:3,timeouts:2,intervals:1}};}
  });
  const baseline=await resources.checkpoint(page,state,59,{lastGenerated:true,lastHover:true,lastHoverTargeted:false,
   lastObservation:{producer:'explicit-node-native-api-oracle-and-passive-browser-DOM',userId:'actor',
    nativeCurrentUser:{status:200,returnedUserId:'actor'},snapshot:{userId:'actor',url}},
   currentMainFrame:()=>({id:'main',loaderId:loader}),
   settleNative:()=>helper.settle(page,state.faults,{timeoutMs:1000,now:()=>time,pause:advance})});
  const final=change?null:await resources.checkpoint(page,state,'final');
  return {baseline,final,time,countReads,disposed,page};
 }
 const normal=await scenario();
 assert.equal(normal.baseline.status,'sampled','the current-document follow-on chain must finish before the first raw baseline');
 assert.equal(normal.final.baseline,0);
 assert.deepEqual(normal.final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 assert.equal(normal.disposed,2);
 assert.deepEqual(normal.page.requests.map(row=>row.status),[200,200,200,200]);
 for(const change of ['actor','document','root','origin','request identity','HTTP failure','pending']){
  const rejected=await scenario(change);
  assert.notEqual(rejected.baseline.status,'sampled',change);
  assert.equal(rejected.countReads,0,change);
  assert.ok(rejected.time<=1000,change+' keeps the original finite startup deadline');
 }
});

test('T-RACE-9 drains the exact native backdrop fade before choosing a stable Details baseline',async()=>{
 const {runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/details?id=movie',timeOrigin=21;
 let backdrop='backdropImage0',listeners=9,gcCalls=0,fadeDuringSample=false;
 let time=0,drainAt=Infinity,actor='actor',switchAt=Infinity;
 const page={pending:new Map(),requests:[],evaluate:async fn=>runInNewContext(`(${fn})()`,{
  location:{href:url},performance:{timeOrigin},innerWidth:1366,innerHeight:768,
  document:{visibilityState:'visible',querySelectorAll(selector){
   return ['backdropImage0','backdropImage1'].filter(id=>id===backdrop&&selector.includes(`#${id}.backdropImageFadeIn`)).map(id=>({id}));
  }}
 })};
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 const resources=helper.observeResources({
  read:async()=>({current:{userId:actor},document:['main','loader',url,timeOrigin]}),
  documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>gcCalls++}}),
  snapshot:async()=>({timeOrigin,counts:{jsEventListeners:listeners,observers:3,timeouts:2,intervals:1}}),
  now:()=>time,
  pause:async ms=>{
   time+=ms;
   if(fadeDuringSample)backdrop='backdropImage1';
   if(time>=drainAt){backdrop=null;listeners=8;}
   if(time>=switchAt)actor='replacement';
  }
 });
 const checkpoint=phase=>resources.checkpoint(page,state,phase);
 const fading=await checkpoint(30);
 assert.equal(fading.status,'unmatched');
 assert.equal(fading.reason,'native backdrop transition pending');
 assert.equal(gcCalls,0);
 backdrop=null;listeners=8;fadeDuringSample=true;
 assert.equal((await checkpoint(31)).status,'unmatched');
 backdrop='backdropImage1';fadeDuringSample=false;drainAt=time+800;
 const settled=await checkpoint(32);
 assert.equal(settled.status,'sampled');
 assert.equal(settled.baseline,null);
 assert.equal(settled.view.nativeBackdropFades.length,0);
 assert.equal(settled.counts.listeners,8);
 backdrop='unrelated-fade';
 const final=await checkpoint('final');
 assert.equal(final.baseline,2);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 backdrop='backdropImage0';drainAt=time+800;switchAt=time+50;
 assert.equal((await checkpoint(33)).reason,'document, actor, or view changed during native backdrop settlement');
 assert.equal(gcCalls,3);
});

test('T-RACE-9 samples the last generated action after its visible preview finishes entering',async()=>{
 const {runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 async function sample({lastHover=true,lastGenerated=false,change,finishAt=140,animationFinishAt,seedTwo=false}={}){
  let time=0,actor='actor',loader='loader',width=768,gcCalls=0,disposed=0,inspections=0;
  const previewReads=[],countTimes=[];
  const node={isConnected:true,dataset:{id:'owned-item'},children:[{},{}],closest:()=>null,getClientRects:()=>[{}],
   classList:{contains:name=>name==='is-entering'&&time<finishAt},
   get _mqFinishEntry(){return time<finishAt?()=>{}:undefined;},
   getAnimations:()=>animationFinishAt!==undefined?[animation]:time<finishAt?[{animationName:'mqh-pop-in',playState:'running',effect:{target:node}}]:[]};
  let mounted=change==='absent'?null:node;
  const browserDocument={visibilityState:'visible',timeline:{},querySelectorAll:selector=>mounted&&selector.includes('.mqh-pop')?[mounted]:[]};
  class CSSAnimation {
   animationName='mqh-pop-in';timeline=browserDocument.timeline;playbackRate=1;pending=false;
   effect={target:node,getComputedTiming:()=>({duration:240,endTime:240})};
   get startTime(){return change==='long residual'?130:change==='residual restarted'&&time>300?100:72;}
   get currentTime(){return change==='missing timing'?null:Math.min(time>=animationFinishAt?240:239,Math.max(0,time-this.startTime));}
   get playState(){return time>=animationFinishAt?'finished':'running';}
  }
  const animation=new CSSAnimation();
  const evaluate=(fn,arg)=>runInNewContext(`(${fn})(arg)`,{
   arg,location:{href:url},performance:{timeOrigin},innerWidth:width,innerHeight:1024,document:browserDocument,CSSAnimation
  });
  const preview={async evaluate(fn){previewReads.push(time);return evaluate(fn,node);},async dispose(){disposed++;}};
  const page={pending:new Map(),requests:[],async evaluate(fn,arg){
   const reply=evaluate(fn,arg);
   if(change==='slow reply'&&time===275){await Promise.resolve();time=305;}
   return reply;
  },raw:{locator(selector){
   assert.equal(selector,'.mqh-pop:visible');inspections++;
   return{async elementHandles(){return change==='absent'?[]:[preview];}};
  }}};
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const resources=helper.observeResources({
   read:async()=>({current:{userId:actor},document:['main',loader,url,timeOrigin]}),
   documentIdentity:log=>log.document,nativeSession:async()=>({supported:true,session:{async send(method){
    if(method==='HeapProfiler.collectGarbage')gcCalls++;
    return{result:{type:'undefined'}};
   }}}),
   snapshot:async()=>{
    countTimes.push(time);
    const entering=time<finishAt;
    return{timeOrigin,counts:seedTwo?{jsEventListeners:entering?1967:1966,observers:66,timeouts:entering?35:34,intervals:7}:
     {jsEventListeners:entering?(time?865:864):863,observers:45,timeouts:time?32:33,intervals:6}};
   },
   now:()=>time,pause:async ms=>{
    time+=ms;
    if(change==='late wake'&&time===300)time+=5;
    if(time<25)return;
    if(change==='replacement'||change==='count replacement'&&time>=200){node.isConnected=false;mounted={...node,isConnected:true};}
    if(change==='item')node.dataset.id='different-item';
    if(change==='actor')actor='different-actor';
    if(change==='document')loader='different-loader';
    if(change==='view')width=1024;
   }
  });
  const checkpoint=await resources.checkpoint(page,state,seedTwo?49:41,{lastGenerated,lastHover});
  let final;
  if(seedTwo){time=285;final=await resources.checkpoint(page,state,'final');}
  return{checkpoint,final,time,gcCalls,disposed,inspections,previewReads,countTimes};
 }

 const ordinary=await sample({lastHover:false});
 assert.equal(ordinary.checkpoint.status,'unstable');
 assert.equal(ordinary.time,50);
 assert.equal(ordinary.inspections,0);

 const passive=await sample({lastHover:false,lastGenerated:true,seedTwo:true,finishAt:190});
 assert.equal(passive.checkpoint.status,'sampled');
 assert.equal(passive.final.baseline,0);
 assert.deepEqual(passive.final.delta,{listeners:0,observers:0,timeouts:0,intervals:0},
  'the first stable raw checkpoint must exclude the visible preview’s own entry listener and fallback timer');
 assert.deepEqual(passive.checkpoint.firstCounts,{listeners:1966,observers:66,timeouts:34,intervals:7});
 assert.deepEqual(passive.countTimes,[200,250,285,335]);
 assert.equal(passive.inspections,1);
 assert.equal(passive.disposed,1);

 const {checkpoint,time,gcCalls,disposed}=await sample();
 assert.equal(checkpoint.status,'sampled');
 assert.equal(checkpoint.baseline,null);
 assert.deepEqual(checkpoint.counts,{listeners:863,observers:45,timeouts:32,intervals:6});
 assert.deepEqual(checkpoint.firstCounts,checkpoint.counts);
 assert.equal(gcCalls,1);
 assert.equal(disposed,1);
 assert.ok(time>=190&&time<=350);

 const slowReply=await sample({change:'slow reply',finishAt:275});
 assert.equal(slowReply.checkpoint.status,'sampled','a timely same-node observation can finish across the native transport deadline');
 assert.equal(slowReply.gcCalls,1);
 const slowPending=await sample({change:'slow reply',finishAt:Infinity});
 assert.equal(slowPending.checkpoint.status,'unmatched');
 assert.deepEqual(slowPending.checkpoint.previewEntrance.lastPoll,{startedAt:275,finishedAt:305});
 assert.equal(slowPending.checkpoint.previewEntrance.remainingMs,-5);
 assert.equal(slowPending.checkpoint.previewEntrance.state.pending,true);
 assert.equal(slowPending.previewReads.at(-1),275);
 const lateWake=await sample({change:'late wake',finishAt:301});
 assert.equal(lateWake.checkpoint.status,'unmatched');
 assert.equal(lateWake.previewReads.at(-1),275,'a wake beyond the deadline admits no new preview read');
 assert.equal(lateWake.gcCalls,0);

 const residual=await sample({finishAt:260,animationFinishAt:312});
 assert.equal(residual.checkpoint.status,'sampled','the owned 240 ms CSS animation can finish its finite residual after both entry markers clear');
 assert.equal(residual.previewReads.slice(0,-1).filter(at=>at>300).length,1,'the residual admits one recheck');
 assert.equal(residual.gcCalls,1);
 for(const [change,animationFinishAt] of [['residual restarted',312],['missing timing',312],['unended',Infinity],['long residual',370]]){
  const failed=await sample({change,finishAt:260,animationFinishAt});
  assert.equal(failed.checkpoint.status,'unmatched',change);
  assert.equal(failed.gcCalls,0,change);
 }

 const absent=await sample({change:'absent'});
 assert.equal(absent.checkpoint.status,'unstable');
 assert.equal(absent.time,50);
 assert.equal(absent.inspections,1);

 for(const change of ['replacement','item','actor','document','view']){
  const retired=await sample({change});
  assert.equal(retired.checkpoint.status,'unmatched',change);
  assert.equal(retired.gcCalls,0,change);
  assert.equal(retired.disposed,1,change);
 }
 const replacedDuringCounts=await sample({change:'count replacement'});
 assert.equal(replacedDuringCounts.checkpoint.status,'unmatched');
 assert.equal(replacedDuringCounts.gcCalls,1);
 assert.equal(replacedDuringCounts.disposed,1);

 const active=await sample({finishAt:Infinity});
 assert.equal(active.checkpoint.status,'unmatched');
 assert.equal(active.checkpoint.reason,'preview entrance pending');
 assert.equal(active.time,300);
 assert.equal(active.gcCalls,0);
 assert.equal(active.disposed,1);
});

test('T-RACE-9 samples a pending preview only after its own dwell and entrance',async()=>{
 const {runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 async function scenario(change,{intermediate=false,passive=false,laterCard=passive}={}){
  let time=0,loader='loader',width=768,gc=0,released=0,snapshots=0;
  const pending=new Map(),requests=[];
  const visible={isConnected:true,closest:()=>null,getClientRects:()=>[{}]};
  const job={pending:true},card={...visible,dataset:{id:'same-item'},
   matches:()=>change!=='unproven'&&!(change?.includes('popup hit')&&owner.node)};
  const firstCard=laterCard?{...card,dataset:{id:'first-item'}}:card;
  const root={...visible,children:[{},{}],contains:node=>node===card,_mqPopBindings:[['pointerover',()=>{}]]};
  const owner={root,pendingCard:card,timer:job,requestId:8,pointer:{x:10,y:20},node:null};
  const wrongPlacement=['wrong placement','interleaved wrong placement'].includes(change);
  const popupHit={closest:()=>null},outsideHit={closest:()=>null};
  const node={...visible,dataset:card.dataset,children:[{},{}],parentElement:root,contains:hit=>hit===popupHit,
   _mqPlacement:{card:wrongPlacement?{...card}:card},classList:{contains:name=>name==='is-entering'&&time<165},
   get _mqFinishEntry(){return time<165?()=>{}:undefined;},
   getAnimations:()=>time<165?[{animationName:'mqh-pop-in',playState:'running',effect:{target:node}}]:[]};
  function mount(){
   job.pending=false;owner.pendingCard=null;owner.timer=null;owner.requestId=9;owner.card=card;owner.node=node;root.children.push(node);
   if(change==='hover terminal'||change==='unrelated pending'){
    const url=change==='hover terminal'?'/Items/same-item/Images/Primary':'/other';
    requests.push({url});pending.set('GET '+url,1);
   }
  }
  const document={hidden:false,visibilityState:'visible',elementFromPoint:()=>
   change?.includes('popup hit')&&owner.node?(change.endsWith('outside popup')?outsideHit:popupHit):
    {closest:()=>change==='wrong hit'?{...firstCard}:card},
   querySelector:selector=>selector.includes('.mqh-card')?firstCard:root,
   querySelectorAll:selector=>selector.includes('.mqh-pop')?(owner.node?[owner.node]:[]):selector==='.mqh-root'?[root]:[]};
  const context={document,location:{href:url},performance:{timeOrigin},innerHeight:1024,get innerWidth(){return width;}};
  context.window={};context.window.top=context.window;
  const evaluate=(fn,arg)=>JSON.parse(JSON.stringify(runInNewContext(`(${fn})(arg)`,{...context,arg})));
  const page={pending,requests,evaluate,raw:{locator:()=>({elementHandles:async()=>[]})}};
  const objects=new Map();
  const remote=value=>{
   if(value===null)return{type:'object',subtype:'null'};
   if(typeof value!=='object'&&typeof value!=='function')return{type:typeof value,value};
   const objectId=String(objects.size);objects.set(objectId,value);
   return{type:typeof value,objectId,...(value===node?{subtype:'node'}:{})};
  };
  const session={async send(method,args){
   if(method==='Runtime.evaluate')return{result:remote(runInNewContext(args.expression,context))};
   if(method==='Runtime.getProperties'){
    const target=objects.get(args.objectId);
    if(typeof target==='function')return{result:[],internalProperties:[{name:'[[Scopes]]',value:remote([{owner}])}]};
    if(change?.startsWith('setup mounted')&&target.owner===owner&&!owner.node)mount();
    return{result:Object.entries(target).map(([name,value])=>({name,value:remote(value)}))};
   }
   if(method==='Runtime.callFunctionOn'){
    const witness=objects.get(args.objectId);
    if(witness?.owner===owner){
     if(change?.startsWith('first read mounted')&&!owner.node)mount();
     if(change?.endsWith('wrong generation'))owner.requestId++;
     if(change?.endsWith('wrong node'))owner.node={...node};
     if(change?.endsWith('wrong pointer'))owner.pointer={...owner.pointer};
     if(change?.endsWith('wrong card'))owner.card={...card};
     if(change?.endsWith('wrong handler'))root._mqPopBindings=[['pointerover',()=>{}]];
     if(change?.endsWith('wrong view'))width=900;
    }
    const result=runInNewContext(`(${args.functionDeclaration}).apply(target,parameters)`,
     {...context,target:objects.get(args.objectId),parameters:args.arguments?.map(arg=>arg.objectId?objects.get(arg.objectId):arg.value)||[]});
    if(change==='wrong job'&&result?.job===job)owner.timer={...job};
    if(change?.startsWith('interleaved')&&time>=50&&result==='pending')mount();
    return{result:args.returnByValue?{value:result}:remote(result)};
   }
   if(method==='Runtime.releaseObjectGroup'){released++;return{};}
   assert.equal(method,'HeapProfiler.collectGarbage');gc++;
  }};
  const resources=helper.observeResources({read:async()=>({current:{userId:'actor'},document:['main',loader,url,timeOrigin]}),
   documentIdentity:log=>log.document,nativeSession:async()=>({supported:true,session}),
   snapshot:async()=>{
    snapshots++;
    const jsEventListeners=intermediate?811:time>=165?863:owner.node?865:823;
    return {timeOrigin,counts:{jsEventListeners,observers:45,timeouts:intermediate?(job.pending?38:37):32,intervals:6}};
   },
   now:()=>time,pause:async ms=>{
    time+=ms;
    if(time>=25){
     if(change==='card')owner.pendingCard={...card};
     if(change==='document')loader='another-loader';
     if(change==='view')width=900;
     if(change==='canceled'){job.pending=false;owner.pendingCard=null;owner.timer=null;owner.requestId=9;}
    }
    if(!intermediate&&time>=75&&!owner.node&&!['persistent','canceled','unproven'].includes(change))mount();
    if(time>=140&&change==='hover terminal')pending.clear();
   }});
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  if(intermediate){
   const hover=await resources.checkpoint(page,state,42,{intermediateHover:true});
   const inspected={time,gc,snapshots,released};
   // The next generated action clears the transient work without changing the sampled view.
   job.pending=false;owner.pendingCard=null;owner.timer=null;
   const next=await resources.checkpoint(page,state,43);
   const final=await resources.checkpoint(page,state,'final');
   return {hover,inspected,next,final};
  }
  const baseline=await resources.checkpoint(page,state,passive?49:43,{lastGenerated:passive,lastHover:!passive});
  const final=!change||change==='hover terminal'?await resources.checkpoint(page,state,'final'):null;
  return{baseline,final,time,gc,released};
 }
 const {baseline,final,gc,released}=await scenario();
 assert.equal(baseline.status,'sampled');
 assert.deepEqual(baseline.beforePreviewDwell.surfaces[4],[]);
 assert.deepEqual(baseline.view.surfaces[4],[[true,2]]);
 assert.deepEqual(baseline.counts,{listeners:863,observers:45,timeouts:32,intervals:6});
 assert.deepEqual(baseline.firstCounts,baseline.counts);
 assert.equal(final.baseline,0);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 assert.equal(gc,2);
 assert.equal(released,1);
 const interleaved=await scenario('interleaved');
 assert.equal(interleaved.baseline.status,'sampled','the same pinned preview can mount between the two browser reads');
 assert.deepEqual(interleaved.baseline.beforePreviewDwell.surfaces[4],[]);
 for(const boundary of ['first read mounted','setup mounted']){
  const raced=await scenario(boundary);
  assert.equal(raced.baseline.status,'sampled',boundary);
  assert.deepEqual(raced.baseline.beforePreviewDwell.surfaces[4],[],boundary);
  assert.deepEqual(raced.baseline.view.surfaces[4],[[true,2]],boundary);
  assert.deepEqual(raced.baseline.counts,baseline.counts,boundary);
  assert.equal(raced.gc,1,boundary);
  const coveredCard=await scenario(boundary+' popup hit');
  assert.equal(coveredCard.baseline.status,'sampled','the owned popup can cover its original hovered card');
  assert.deepEqual(coveredCard.baseline.view.surfaces[4],[[true,2]]);
  assert.equal(coveredCard.gc,1);
  for(const change of ['outside popup','wrong node']){
   const unrelated=await scenario(boundary+' popup hit '+change);
   assert.equal(unrelated.baseline.status,'unmatched',change);
   assert.equal(unrelated.gc,0,change);
  }
  for(const changed of ['wrong generation','wrong node','wrong pointer','wrong card','wrong handler','wrong view']){
   const rejected=await scenario(boundary+' '+changed);
   assert.equal(rejected.baseline.status,'unmatched',boundary+' '+changed);
   assert.equal(rejected.gc,0,boundary+' '+changed);
  }
 }
 const hoverTerminal=await scenario('hover terminal');
 assert.equal(hoverTerminal.baseline.status,'sampled','the mounted preview may complete its own entrance while artwork is loading');
 assert.equal(hoverTerminal.final.baseline,0);
 assert.deepEqual(hoverTerminal.final.delta,final.delta);
 const stationary=await scenario('hover terminal',{passive:true});
 assert.deepEqual(stationary.baseline.view.surfaces[4],[[true,2]],
  'the stationary pointer’s pending owned preview must mount before the last Wait resource baseline');
 assert.deepEqual(stationary.baseline.beforePreviewDwell.surfaces[4],[]);
 assert.deepEqual(stationary.baseline.firstCounts,baseline.firstCounts);
 assert.equal(stationary.final.baseline,0);
 assert.deepEqual(stationary.final.delta,final.delta);
 assert.equal(stationary.released,1);
 const generatedHover=await scenario(undefined,{laterCard:true});
 assert.deepEqual(generatedHover.baseline.view.surfaces[4],[],'a generated Hover still owns only the explicitly targeted first card');
 assert.equal(generatedHover.time,100);
 for(const change of ['wrong hit','wrong job','unproven']){
  const untouched=await scenario(change,{passive:true});
  assert.deepEqual(untouched.baseline.view.surfaces[4],[],change);
  assert.equal(untouched.time,50,change);
 }
 for(const change of ['card','document','wrong placement','persistent']){
  const retired=await scenario(change,{passive:true});
  assert.equal(retired.baseline.status,'unmatched',change);
  assert.equal(retired.gc,0,change);
  assert.equal(retired.released,1,change);
 }
 const unrelated=await scenario('unrelated pending');
 assert.equal(unrelated.baseline.status,'unmatched');
 assert.equal(unrelated.baseline.reason,'native work pending');
 assert.ok(unrelated.time>=165);
 assert.equal(unrelated.gc,0);
 for(const change of ['card','document','view','canceled','wrong placement','interleaved wrong placement','persistent']){
  const rejected=await scenario(change);
  assert.equal(rejected.baseline.status,'unmatched',change);
  assert.equal(rejected.gc,0,change);
  assert.equal(rejected.released,1,change);
  assert.ok(rejected.time<=480,change);
 }
 const unproven=await scenario('unproven');
 assert.equal(unproven.baseline.status,'sampled');
 assert.deepEqual(unproven.baseline.view.surfaces[4],[]);
 assert.equal(unproven.time,50);
 assert.equal(unproven.released,1);

 const intermediate=await scenario(undefined,{intermediate:true});
 assert.equal(intermediate.hover.status,'unmatched');
 assert.equal(intermediate.hover.reason,'preview dwell pending');
 assert.deepEqual(intermediate.inspected,{time:0,gc:0,snapshots:0,released:1});
 assert.deepEqual(intermediate.next.view,intermediate.hover.view);
 assert.equal(intermediate.next.status,'sampled');
 assert.equal(intermediate.next.baseline,null);
 assert.deepEqual(intermediate.next.firstCounts,intermediate.next.counts);
 assert.equal(intermediate.final.baseline,1);
 assert.deepEqual(intermediate.final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 for(const change of ['wrong hit','wrong job']){
  const different=await scenario(change,{intermediate:true});
  assert.equal(different.hover.status,'sampled',change);
  assert.equal(different.hover.counts.timeouts,38,change);
  assert.equal(different.final.baseline,0,change);
  assert.equal(different.final.delta.timeouts,-1,change);
  assert.deepEqual(different.inspected,{time:50,gc:1,snapshots:2,released:1},change);
 }
});

test('T-RACE-9 Watched uses the fully entered same preview and a real hit point',async()=>{
 const {runInNewContext}=require('node:vm');
 const source=require('node:fs').readFileSync(require('node:path').join(__dirname,'../../plugin/tools/rig/e2e/program.js'),'utf8');
 const action=source.slice(source.indexOf('async function perform('),source.indexOf('\nasync function runSequence('));
 const perform=runInNewContext(action+'\nperform',{assert, settle:async()=>{}});
 for(const outcome of ['entered','retired','covered']){
  const pointer=[],scope=new Set(['is-entering']);
  let disposed=0,ready=false;
  const node={isConnected:true,dataset:{mqUserstateId:'owned-item'},
   closest:selector=>[...scope].some(name=>selector.includes('.'+name)),
   getBoundingClientRect:()=>({left:40,top:80,width:32,height:32}),
   contains:target=>target===node};
  const button={async evaluate(fn){
   assert(ready);
   return runInNewContext(`(${fn})(node)`,{node,innerWidth:360,innerHeight:740,
    document:{elementFromPoint:(x,y)=>x===56&&y===96&&outcome!=='covered'?node:{}}});
  },async dispose(){disposed++;}};
  const page={raw:{locator(selector){
   if(selector==='.mqx-panel')return{async count(){return 0;}};
   if(selector==='.mqh-watched')return{first:()=>({async count(){return 1;},async isVisible(){return true;},
    async click(){throw Error('Preview click used automatic scroll before entrance completed');}})};
   assert(selector.includes('.mqh-pop:not(.is-leaving)'));
   return{async elementHandles(){return[button];}};
  },async waitForFunction(fn,handle){
   assert.equal(handle,button);
   assert(!fn(node),'entry is still active');
   scope.clear();
   if(outcome==='retired')node.isConnected=false;
   ready=true;
   return{async jsonValue(){return fn(node);},async dispose(){}};
  },mouse:{async click(x,y){pointer.push([x,y]);}}}};
  const state={historyOracle:true};
  if(outcome==='covered'){
   await assert.rejects(perform(page,state,{action:'watched'}),/not a pointer target/);
  }else {
   const evidence=await perform(page,state,{action:'watched'});
   assert.equal(evidence.status,outcome==='entered'?'activated':'retired');
   if(outcome==='entered')assert.equal(evidence.itemId,'owned-item');
  }
  assert.deepEqual(pointer,outcome==='entered'?[[56,96]]:[]);
  assert.equal(state.historyOracle,outcome!=='entered');
  assert.equal(disposed,1);
 }
});

test('T-RACE-9 settles exact artwork within the original phase before taking raw baselines',async()=>{
 const pin=require('../../tools/rig/runtime-registry.json').seededArtworkSource;
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 const document=['main','loader',url,timeOrigin],proof={file:pin.file,sourceSha256:pin.sha256,line:pin.line,column:pin.column,type:pin.type};
 const page={pending:new Map(),requests:[],evaluate:async()=>structuredClone(view)};
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 let time=0,finishAt=500,pending=[72,73,74,75],paired=0,reappear=false,requireArtworkGc=true,actor='actor',bound=true;
 const deps={
  read:async()=>({current:{userId:actor},document}),documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>{if(requireArtworkGc)assert.equal(pending.length,0);}}}),
  snapshot:async()=>{
   paired++;const counts={jsEventListeners:833+pending.length,observers:3,timeouts:2,intervals:1};
   if(reappear&&paired%2===0)pending=[81];
   return {timeOrigin,counts};
  },
  now:()=>time,pause:async ms=>{time+=ms;if(time>=finishAt)pending=[];}
 };
 const resources=helper.observeResources(deps,{nativeArtworkPin:pin,nativeListenerEvidence:async(current,source)=>{
  assert.deepEqual(current,document);assert.equal(source,pin);
  return bound?{nativeArtwork:{...proof,pending:pending.slice()}}:undefined;
 }});
 const sample=phase=>resources.checkpoint(page,state,phase);
 const baseline=await sample(32);
 assert.equal(baseline.status,'sampled');assert.equal(baseline.baseline,null);
 assert.equal(time,550,'baseline waits for native cleanup, then performs its ordinary raw count bracket');
 assert.equal(baseline.firstCounts.listeners,833);assert.equal(baseline.counts.listeners,833);
 assert.deepEqual(baseline.firstNativeArtwork,{...proof,pending:[]});
 assert.deepEqual(baseline.nativeArtwork,baseline.firstNativeArtwork);
 assert.equal((await sample(33)).baseline,0);
 const final=await sample('final');
 assert.equal(final.baseline,0);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 reappear=true;
 const late=await sample(34);
 assert.equal(late.reason,'native artwork transition pending');
 assert.deepEqual(late.firstNativeArtwork.pending,[]);
 assert.deepEqual(late.nativeArtwork.pending,[81]);
 assert.equal(late.counts.listeners,833,'the raw pair is not corrected for native callbacks');
 reappear=false;finishAt=Infinity;
 const start=time,observed=paired;
 const unsettled=await sample(35);
 assert.equal(unsettled.reason,'native artwork transition pending');
 assert.deepEqual(unsettled.nativeArtwork.pending,[81]);
 assert.equal(time-start,650);assert.equal(paired,observed);
 bound=false;
 const unbound=await sample(36);
 assert.equal(unbound.status,'unavailable');assert.equal(unbound.reason,'native artwork callback authority unavailable');
 assert.equal(paired,observed);
 bound=true;
 deps.pause=async ms=>{time+=ms;actor='replacement';};
 assert.equal((await sample(37)).reason,'document, actor, or view changed during native artwork settlement');
 assert.equal(paired,observed);
 actor='actor';requireArtworkGc=false;deps.pause=async()=>{};
 const ordinary=await helper.observeResources(deps).checkpoint(page,state,38);
 assert.equal(ordinary.status,'sampled');assert.equal(ordinary.counts.listeners,834);
 assert.ok(!('nativeArtwork'in ordinary));
});

test('T-RACE-9 keeps exact raw baselines and emits only stable notification witnesses',async()=>{
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 const document=['main','loader',url,timeOrigin],state={creds:{UserId:'actor'},faults:{events:[]}};
 const page={pending:new Map(),requests:[],evaluate:async()=>structuredClone(view),
  raw:{mouse:{move(){throw Error('resource sampling must not send input');}}}};
 const {seededArtworkSource:artwork,seededNotificationSource:pin}=require('../../tools/rig/runtime-registry.json');
 const nativeArtwork={file:artwork.file,sourceSha256:artwork.sha256,line:artwork.line,column:artwork.column,type:artwork.type,pending:[]};
 const inactive={file:pin.file,sourceSha256:pin.sha256,line:pin.line,column:pin.column,types:pin.types,pending:[]};
 const active={...inactive,documentBackendNodeId:5,pending:[{type:'click',backendNodeId:5},{type:'keydown',backendNodeId:5}]};
 let listeners=835,endpoints=[undefined,undefined];
 const resources=helper.observeResources({
  read:async()=>({current:{userId:'actor'},document}),documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
  snapshot:async()=>({timeOrigin,counts:{jsEventListeners:listeners,observers:3,timeouts:2,intervals:1}}),pause:async()=>{}
 },{nativeListenerEvidence:async(current,artworkPin,notificationPin)=>{
  assert.deepEqual(current,document);assert.equal(artworkPin,artwork);assert.equal(notificationPin,pin);
  return {nativeArtwork,nativeNotifications:endpoints.shift()};
 }});
 const sample=(phase,first,last)=>{endpoints=[first,last];return resources.checkpoint(page,state,phase);};
 for(const [phase,first,last] of [[25,undefined,undefined],[26,active,inactive],[27,active,undefined]]){
  const sampleWithMissingProof=await sample(phase,first,last);
  assert.equal(sampleWithMissingProof.status,'sampled');
  assert.equal(sampleWithMissingProof.baseline,phase===25?null:0);
  assert.equal(sampleWithMissingProof.counts.listeners,835);
  assert.ok(!('firstNativeNotifications'in sampleWithMissingProof)&&!('nativeNotifications'in sampleWithMissingProof));
 }
 const recognized=await sample(32,active,active);
 assert.equal(recognized.baseline,0);
 assert.deepEqual(recognized.firstNativeNotifications,active);
 assert.deepEqual(recognized.nativeNotifications,active);
 listeners=833;
 const final=await sample('final',inactive,inactive);
 assert.equal(final.baseline,0);
 assert.equal(final.counts.listeners,833);
 assert.equal(final.delta.listeners,-2,'the producer retains the original raw listener delta');
 assert.deepEqual(final.firstNativeNotifications,inactive);
 assert.deepEqual(final.nativeNotifications,inactive);
});

test('T-RACE-9 compares Featured resources only in the same visible rotation state',async()=>{
 const {runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const classes=new Set();
 const hero={closest:()=>null,getClientRects:()=>[{}],children:[{}],classList:{contains:name=>classes.has(name)},querySelectorAll:()=>[]};
 const page={pending:new Map(),requests:[],evaluate:async fn=>runInNewContext(`(${fn})()`,{
  location:{href:url},performance:{timeOrigin},innerWidth:768,innerHeight:1024,
  document:{visibilityState:'visible',querySelectorAll:selector=>selector==='.mqh-hero'?[hero]:[]}
 })};
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 const resources=helper.observeResources({
  read:async()=>({current:{userId:'actor'},document:['main','loader',url,timeOrigin]}),
  documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
  snapshot:async()=>({timeOrigin,counts:{jsEventListeners:8,observers:3,timeouts:classes.size?1:2,intervals:1}}),
  pause:async()=>{}
 });
 const checkpoint=phase=>resources.checkpoint(page,state,phase);
 assert.equal((await checkpoint(37)).baseline,null);
 classes.add('is-paused');
 assert.equal((await checkpoint(38)).baseline,null);
 const paused=await checkpoint(39);
 assert.equal(paused.baseline,1);
 assert.deepEqual(paused.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 classes.delete('is-paused');classes.add('is-static');
 assert.equal((await checkpoint(40)).baseline,null);
 assert.equal((await checkpoint('final')).baseline,3);
});

test('T-RACE-9 settles the existing Featured advance before comparing the last Hover resources',async()=>{
 const {runInNewContext}=require('node:vm');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 async function scenario(change,phase=43){
  let time=0,active=0,gc=0,finalReads=0,actor='actor',loader='loader';
  const pending=new Map(),requests=[],job={pending:true},deferred=[false,false,true,true];
  const visible={isConnected:true,closest:()=>null,getClientRects:()=>[{}]};
  const card={...visible,dataset:{id:'hovered'}};
  const entering=()=>change?.startsWith('during entrance')&&time<225;
  const preview={...visible,dataset:card.dataset,children:[],_mqPlacement:{card},
   classList:{contains:name=>name==='is-entering'&&entering()},
   get _mqFinishEntry(){return entering()?()=>{}:undefined;},
   getAnimations:()=>entering()?[{animationName:'mqh-pop-in',playState:'running',effect:{target:preview}}]:[]};
  const slides=['one','two','three','four'].map((Id,index)=>({_mqItem:{Id},
   classList:{contains:name=>name==='is-active'&&active===index},querySelector:()=>deferred[index]?{}:null}));
  const hero={...visible,children:[],classList:{contains:()=>false},querySelectorAll:()=>slides};
  const root={...visible,children:[hero,preview],contains:node=>[hero,card,preview].includes(node),querySelectorAll:()=>[preview]};
  const owner={root,node:hero,actor:{uid:actor},index:0,stage:{children:slides},rotation:job,endsAt:change==='distant'?5000:130};
  root._mqhHero=owner;preview.parentElement=root;
  function advance(){
   job.pending=false;owner.rotation={pending:true};owner.endsAt=9000;
   active=owner.index=change==='different active'?2:1;
   deferred[change==='different warm'||change==='during entrance wrong warm'?3:2]=false;
  }
  const document={hidden:false,visibilityState:'visible',querySelector:()=>root,querySelectorAll:selector=>
   selector==='.mqh-root'?[root]:selector==='.mqh-hero'?[hero]:selector.includes('.mqh-pop')?[preview]:[]};
  const context={document,location:{href:url},performance:{timeOrigin},Date:{now:()=>time},innerWidth:1350,innerHeight:617};
  context.window={};context.window.top=context.window;
  const evaluate=(fn,arg)=>runInNewContext(`(${fn})(arg)`,{...context,arg});
  const page={pending,requests,evaluate:async(fn,arg)=>JSON.parse(JSON.stringify(evaluate(fn,arg))),
   raw:{locator:()=>({elementHandles:async()=>[{evaluate:async fn=>evaluate(fn,preview),dispose:async()=>{}}]})}};
  let witness;
  const session={async send(method,args){
   if(method==='Runtime.evaluate'){
    witness=runInNewContext(args.expression,context);
    return{result:witness?{objectId:'witness'}:{value:null}};
   }
   if(method==='Runtime.callFunctionOn'){
    const value=runInNewContext(`(${args.functionDeclaration}).call(witness)`,{...context,witness});
    if(change==='interleaved'&&time>=125&&job.pending){time=150;advance();}
    return{result:{value}};
   }
   if(method==='Runtime.releaseObjectGroup')return{};
   assert.equal(method,'HeapProfiler.collectGarbage');gc++;
  }};
  const resources=helper.observeResources({read:async()=>({current:{userId:actor},document:['main',loader,url,timeOrigin]}),
   documentIdentity:log=>log.document,nativeSession:async()=>({supported:true,session}),now:()=>time,
   snapshot:async()=>({timeOrigin,counts:{jsEventListeners:time>=230?8:active?10:8,observers:3,
    timeouts:change==='drift'&&gc===2&&++finalReads===2?3:active&&time<230?3:2,intervals:1}}),
   pause:async ms=>{
    time+=ms;
    if(time>=50){
     if(change==='job')owner.rotation={pending:true};
     if(change==='root')root._mqhHero={...owner};
     if(change==='card'||change==='during entrance wrong card')preview._mqPlacement={card:{...card}};
     if(change==='actor')actor='other-actor';
     if(change==='loader')loader='other-loader';
    }
    if(time>=(change==='during entrance early timer'?75:150)&&job.pending&&change!=='distant')advance();
    if(time>=180&&active&&!requests.length){requests.push({url:'/Items/three'});pending.set('GET artwork',1);}
    if(time>=230&&change!=='pending')pending.clear();
   }});
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const baseline=await resources.checkpoint(page,state,phase,phase===43?{lastHover:true}:undefined);
  const final=!change||change==='drift'||change==='during entrance'?await resources.checkpoint(page,state,'final'):null;
  return{baseline,final,time,gc};
 }
 const {baseline,final,gc}=await scenario();
 assert.equal(baseline.status,'sampled');
 assert.deepEqual(baseline.view.featuredRotation,[[false,false,1,[['one',false],['two',false],['three',false],['four',true]]]]);
 assert.deepEqual(baseline.beforeFeaturedAdvance,[false,false,0,[['one',false],['two',false],['three',true],['four',true]]]);
 assert.deepEqual(baseline.firstCounts,baseline.counts);
 assert.deepEqual(final.firstFeaturedRotation,final.view.featuredRotation);
 assert.equal(final.baseline,0);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 assert.equal(gc,2);
 const overlap=await scenario('during entrance');
 assert.equal(overlap.baseline.status,'sampled','the scheduled advance may finish during the same preview entrance');
 assert.deepEqual(overlap.baseline.beforeFeaturedAdvance,baseline.beforeFeaturedAdvance);
 assert.equal(overlap.final.baseline,0);
 assert.deepEqual(overlap.final.delta,final.delta);
 for(const change of ['job','root','card','actor','loader','different active','different warm','pending',
  'during entrance wrong warm','during entrance wrong card','during entrance early timer']){
  const rejected=await scenario(change);
  assert.equal(rejected.baseline.status,'unmatched',change);
  assert.equal(rejected.gc,0,change);
 }
 const distant=await scenario('distant');
 assert.equal(distant.baseline.status,'sampled');
 assert.equal(distant.time,50,'a distant rotation does not delay the checkpoint');
 const interleaved=await scenario('interleaved');
 assert.equal(interleaved.baseline.status,'sampled','rotation advances between browser commands');
 const drift=await scenario('drift');
 assert.equal(drift.final.status,'unstable');

 const settled=await scenario(undefined,'pre-final');
 assert.deepEqual(settled.baseline.beforeFeaturedAdvance,baseline.beforeFeaturedAdvance);
 assert.deepEqual(settled.baseline.view.featuredRotation,baseline.view.featuredRotation);
 assert.equal(settled.final.baseline,0);
 assert.deepEqual(settled.final.delta,final.delta);
 for(const change of ['card','actor','loader','different active','different warm','pending']){
  const rejected=await scenario(change,'pre-final');
  assert.equal(rejected.baseline.status,'unmatched',change);
  assert.equal(rejected.gc,0,change);
 }
});

test('T-RACE-9 exits one active native tooltip after the actions and keeps the original raw sample',async()=>{
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const baseView={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 let tooltip=false,closeTimer=false;
 const steps=[];
 const page={pending:new Map(),requests:[],evaluate:async()=>({...baseView,...(tooltip?{nativeTooltips:1}:{})}),
  raw:{mouse:{async move(x,y){steps.push([x,y]);tooltip=false;closeTimer=true;}},
   locator(){return{async waitFor(options){assert.equal(options.state,'detached');assert.equal(tooltip,false);steps.push('detached');}}}}};
 const resources=helper.observeResources({
  read:async()=>({current:{userId:'actor'},document:['main','loader',url,timeOrigin]}),
  documentIdentity:evidence=>evidence.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
  snapshot:async()=>({timeOrigin,counts:{jsEventListeners:tooltip?13:8,observers:3,timeouts:closeTimer?3:2,intervals:1}}),
  pause:async ms=>{if(ms>=800){steps.push(ms);closeTimer=false;}}
 });
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 await resources.checkpoint(page,state,'initial');
 tooltip=true;
 await resources.checkpoint(page,state,0);
 assert.deepEqual(steps,[],'generated actions keep their actual pointer and native UI');
 const final=await resources.checkpoint(page,state,'final');
 assert.deepEqual(steps,[[-1,-1],'detached',850]);
 assert.equal(final.nativeTooltipExit.before.view.nativeTooltips,1);
 assert.equal(final.nativeTooltipExit.before.counts.listeners,13);
 assert.equal(final.baseline,0);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
});

test('T-RACE-9 can pair the last generated checkpoint after the same exact native tooltip exit',async()=>{
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const baseView={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[[],[],[],[],[],[]],
  featuredRotation:[],rows:[],nativeBackdropFades:[]};
 async function scenario(mode){
  let tooltip=mode!=='existing baseline',closeTimer=false,viewport=baseView.viewport;
  const steps=[],state={creds:{UserId:'actor'},faults:{events:[]}};
  const page={pending:new Map(),requests:[],evaluate:async()=>({...baseView,viewport,
   ...(mode==='preview'?{surfaces:[[],[],[],[],[[true,2]],[]]}:{}),...(tooltip?{nativeTooltips:1}:{})}),
   raw:{mouse:{async move(x,y){steps.push([x,y]);tooltip=false;closeTimer=true;if(mode==='drift')viewport=[768,1024];}},
    locator(){return {elementHandles:async()=>[],async waitFor(options){assert.equal(options.state,'detached');assert.equal(tooltip,false);steps.push('detached');}};}}};
  const resources=helper.observeResources({
   read:async()=>({current:{userId:'actor'},document:['main','loader',url,timeOrigin]}),
   documentIdentity:evidence=>evidence.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
   snapshot:async()=>({timeOrigin,counts:{jsEventListeners:tooltip?13:8,observers:3,timeouts:closeTimer?3:2,intervals:1}}),
   pause:async ms=>{if(ms>=800){steps.push(ms);closeTimer=false;}}
  });
  const earlier=await resources.checkpoint(page,state,0);
  assert.deepEqual(steps,[],'earlier actions keep the pointer over the native tooltip');
  tooltip=true;
  const baseline=await resources.checkpoint(page,state,1,{lastGenerated:true,lastHover:mode==='hover'});
  if(mode!=='normal')return {baseline,steps};
  const final=await resources.checkpoint(page,state,'final');
  return {earlier,baseline,final,steps};
 }
 const {earlier,baseline,final,steps}=await scenario('normal');
 assert.deepEqual(steps,[[-1,-1],'detached',850]);
 assert.equal(earlier.view.nativeTooltips,1);
 assert.ok(baseline.nativeTooltipExit,'the last generated checkpoint retains the original open reading');
 assert.equal(baseline.nativeTooltipExit.before.counts.listeners,13);
 assert.equal(baseline.counts.listeners,8);
 assert.equal(final.baseline,1);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 for(const mode of ['hover','preview','existing baseline']){
  const preserved=await scenario(mode);
  assert.deepEqual(preserved.steps,[],mode);
  assert.equal(preserved.baseline.nativeTooltipExit,undefined,mode);
 }
 const drift=await scenario('drift');
 assert.equal(drift.baseline.status,'unmatched');
 assert.equal(drift.baseline.reason,'native tooltip exit changed the sampled view');
});

test('T-RACE-9 drains only real late final work before measuring the first stable baseline',async()=>{
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21;
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 async function scenario(mode){
  const page={pending:new Map(),pendingByRequest:new Map(),requestRecords:new Map(),requests:[],failedRequests:[],
   evaluate:async()=>structuredClone(currentView)};
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const origin=new URL(url).origin;
  let time=0,actor='actor',loader='loader',currentView=view,baselineRead=true,firstTerminal=false,followOn,followTerminal=false;
  const retired=new Map(),reads=[],add=path=>{
   const row={nativeRequestId:`native-${page.requests.length}`,requestGuid:`guid-${page.requests.length}`,method:'GET',url:origin+path};
   const request={};const key='GET '+row.url;
   page.requests.push(row);page.requestRecords.set(request,row);page.pendingByRequest.set(request,key);page.pending.set(key,1);
   return request;
  };
  const finish=(request,status)=>{
   const row=page.requestRecords.get(request);row.status=status;
   page.pending.delete(page.pendingByRequest.get(request));page.pendingByRequest.delete(request);
  };
  const resources=helper.observeResources({
   read:async()=>({current:{userId:actor},document:['main',loader,url,timeOrigin]}),
   documentIdentity:log=>log.document,nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
   snapshot:async()=>{
    if(!baselineRead){assert.equal(page.pending.size,retired.size);reads.push(time);}
    return {timeOrigin,counts:{jsEventListeners:mode==='drift'&&reads.length===2?9:8,observers:3,timeouts:2,intervals:1}};
   },now:()=>time,pause:async ms=>{
    time+=ms;
    if(baselineRead||mode==='quiet'||mode==='pending'||mode==='generated')return;
    if(mode==='actor')actor='other';
    if(mode==='document')loader='replacement';
    if(mode==='view')currentView={...view,viewport:[1280,768]};
    if(!firstTerminal&&time>=25){
     firstTerminal=true;
     finish(first,mode==='HTTP error'?503:['transport error','missing terminal'].includes(mode)?undefined:200);
     if(mode==='transport error')page.failedRequests.push({nativeRequestId:page.requestRecords.get(first).nativeRequestId,error:'net::ERR_FAILED'});
    }
    if(!followOn&&time>=50)followOn=add('/Playback/BitrateTest?Size=500000');
    if(followOn&&!followTerminal&&time>=75){followTerminal=true;finish(followOn,200);}
   }
  },{displacedDocumentRequests:()=>retired});
  const baseline=await resources.checkpoint(page,state,0);
  assert.equal(baseline.status,'sampled');
  time=0;baselineRead=false;
  const first=mode==='quiet'?null:add('/System/Endpoint');
  if(mode==='unbound')page.requestRecords.get(first).nativeRequestId=undefined;
  if(mode==='duplicate')page.requestRecords.get(add('/alternate')).nativeRequestId=page.requestRecords.get(first).nativeRequestId;
  if(mode==='retired'){
   const old=add('/old');
   retired.set(old,{nativeRequestId:page.requestRecords.get(old).nativeRequestId,terminal:{method:'Network.loadingFailed',timestamp:1}});
  }
  const final=await resources.checkpoint(page,state,mode==='generated'?1:'final');
  return {final,reads,time,requests:page.requests,pending:page.pending.size};
 }
 const settled=await scenario('settled');
 assert.equal(settled.final.status,'sampled');assert.equal(settled.final.baseline,0);
 assert.deepEqual(settled.final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 assert.deepEqual(settled.reads,[125,175],'the successful follow-on request resets the quiet interval before either count');
 assert.deepEqual(settled.requests.map(row=>row.status),[200,200]);
 const quiet=await scenario('quiet');
 assert.equal(quiet.final.status,'sampled');assert.deepEqual(quiet.reads,[0,50]);
 const retired=await scenario('retired');
 assert.equal(retired.final.status,'sampled');assert.equal(retired.pending,1,'the exact old request remains in the ledger');
 assert.deepEqual(retired.final.retiredDocumentRequests,[{nativeRequestId:'native-1',terminal:{method:'Network.loadingFailed',timestamp:1}}]);
 const generated=await scenario('generated');
 assert.equal(generated.final.status,'unmatched');assert.equal(generated.time,0);assert.deepEqual(generated.reads,[]);
 for(const mode of ['actor','document','view','HTTP error','transport error','missing terminal','unbound','duplicate','pending']){
  const result=await scenario(mode);
  assert.equal(result.final.status,'unmatched',mode);assert.deepEqual(result.reads,[],mode);
  if(mode==='pending')assert.equal(result.time,500);
 }
 const drift=await scenario('drift');
 assert.equal(drift.final.status,'unstable');assert.equal(drift.final.reason,'resource counters or native work changed during sample');
});

test('T-RACE-9 retains a final bracket interrupted by one completed native stylesheet before a separate measurement',async test=>{
 const {Page}=require('../../plugin/tools/rig/e2e/playwright');
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21,epoch=1700000000000;
 let wall=epoch;test.mock.method(Date,'now',()=>wall);
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 async function scenario(change){
  let time=0,baseline=true,loader='loader',actor='actor',scope=view,reads=[],row,request,drained=false;
  const raw=new EventEmitter(),page=new Page(raw,{},[]);
  page.rigEnvironment={engine:'chromium'};page.evaluate=async()=>structuredClone(scope);
  assert(page.requestRecords instanceof WeakMap,'exercise the actual Page collector, including its weak request records');
  const counts={jsEventListeners:846,observers:44,timeouts:30,intervals:6};
  const resources=helper.observeResources({
   read:async()=>({current:{userId:actor},document:['main',loader,url,timeOrigin]}),documentIdentity:log=>log.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
   snapshot:async()=>{
    if(!baseline)reads.push(time);
    return {timeOrigin,counts:{...counts,...(change==='counter drift'&&reads.length===2?{jsEventListeners:847}:{})}};
   },now:()=>time,epochNow:()=>epoch+time,pause:async ms=>{
    time+=ms;wall=epoch+time;
    if(baseline)return;
    if(!row){
     let href='http://127.0.0.1:8197/web/66884.1cd569ac04ac2a6cd721.css';
     if(change==='other origin')href=href.replace('127.0.0.1','invalid.test');
     const timing={startTime:epoch+25,responseEnd:10};
     request={_guid:'request@css',method:()=> 'GET',url:()=>href,resourceType:()=>change==='other type'?'fetch':'stylesheet',
      postData:()=>null,failure:()=>({errorText:'net::ERR_ABORTED'}),timing:()=>change==='missing completion'?{...timing,responseEnd:-1}:timing};
     request._connection={toImpl:()=>({[Symbol('InterceptableRequest')]:{_requestId:'1217.9'}})};
     wall=epoch+25;raw.emit('request',request);row=page.requestRecords.get(request);
     raw.emit('response',{request:()=>request,status:()=>change==='HTTP error'?500:200,headers:()=>({'content-type':'text/css'})});
     wall=epoch+35;
     if(change==='transport failure')raw.emit('requestfailed',request);
     else if(change!=='pending')raw.emit('requestfinished',request);
     if(change==='duplicate finish')raw.emit('requestfinished',request);
     wall=epoch+time;
     if(change==='missing identity')delete row.nativeRequestId;
     if(change==='duplicate request')page.requests.push({...row});
     if(change==='second request')page.requests.push({...row,nativeRequestId:'1217.10',requestGuid:'request@other'});
     return;
    }
    drained=true;
    if(change==='changed actor')actor='other';
    if(change==='changed loader')loader='other';
    if(change==='changed view')scope={...view,viewport:[1280,768]};
    if(change==='during settlement'&&time===75)page.requests.push({...row,at:epoch+75,nativeRequestId:'1217.12',requestGuid:'request@following'});
    if(change==='changed request')row.nativeRequestId='foreign';
    if(change==='later request'&&time===150)page.requests.push({...row,at:epoch+150,nativeRequestId:'1217.11',requestGuid:'request@later'});
   }
  });
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const initial=await resources.checkpoint(page,state,0);assert.equal(initial.status,'sampled');
  time=0;wall=epoch;baseline=false;
  const final=await resources.checkpoint(page,state,change==='generated'?1:'final');
  return {final,reads,drained};
 }
 const normal=await scenario();
 assert.equal(normal.final.status,'sampled');
 assert.equal(normal.final.baseline,0);
 assert.deepEqual(normal.final.delta,{listeners:0,observers:0,timeouts:0,intervals:0});
 assert.deepEqual(normal.reads,[0,50,100,150],'the native completion boundary is followed by one separate raw bracket');
 const proof=normal.final.nativeStylesheetSettlement;
 assert.equal(proof.before.status,'unstable');
 assert.deepEqual(proof.before.firstCounts,proof.before.counts);
 assert.equal(proof.request.requestGuid,'request@css');
 assert.deepEqual(proof.request.stylesheetCompletion,{finishedAt:epoch+35,timing:{startTime:epoch+25,responseEnd:10}});
 assert.deepEqual(proof.timing,{startTime:epoch+25,responseEnd:10});
 assert.equal(proof.bracketStartedAt,epoch);assert.equal(proof.bracketFinishedAt,epoch+50);
 assert.equal(proof.settleStartedAt,epoch+50);assert.equal(proof.settleFinishedAt,epoch+100);
 assert.equal(proof.sampleStartedAt,epoch+100);assert.equal(proof.sampleFinishedAt,epoch+150);
 for(const change of ['counter drift','other origin','other type','HTTP error','transport failure','missing identity','missing completion',
  'duplicate request','duplicate finish','second request','pending','changed actor','changed loader','changed view',
  'during settlement','changed request','later request','generated']){
  const result=await scenario(change);
  assert.notEqual(result.final.status,'sampled',change);
  assert(result.reads.length<=4,change+' cannot trigger another measurement');
 }
});

test('T-RACE-9 the actual SDK reconnect callback completes before its first resource pair',async()=>{
 const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
 const {JSDOM,VirtualConsole}=require('../../tools/test-deps/node_modules/jsdom'),{visit}=require('../../tools/source-fixture.cjs');
 const virtualConsole=new VirtualConsole(),fixtureErrors=[];
 virtualConsole.on('jsdomError',error=>fixtureErrors.push(error));
 const parser=require('../../tools/test-deps/node_modules/@babel/parser');
 const sdk=fs.readFileSync(path.join(__dirname,'../../.test-results/rig-runtime-12.2/jellyfin-web/node_modules.@jellyfin.sdk.bundle.js'),'utf8');
 const sha256=crypto.createHash('sha256').update(sdk).digest('hex');
 assert.equal(sha256,'3099b14b90b3940b4917108b630adbe250fc29b4f2d19d6737f46487aaf941fe');
 const methods=[];
 visit(parser.parse(sdk),node=>{
  if(node.type!=='ObjectExpression'||!node.properties.some(prop=>prop.key?.name==='key'&&prop.value?.value==='initSocket'))return;
  const value=node.properties.find(prop=>prop.key?.name==='value')?.value;
  if(value?.type==='FunctionExpression')methods.push(value);
 });
 assert.equal(methods.length,1);
 const fn=methods[0],source='\n'.repeat(fn.loc.start.line-1)+' '.repeat(fn.loc.start.column-1)+'('+sdk.slice(fn.start,fn.end)+')';
 const url='http://127.0.0.1:8197/web/#/login',scriptUrl='http://127.0.0.1:8197/web/node_modules.%40jellyfin.sdk.bundle.js?v=native';
 const pin={file:'node_modules.@jellyfin.sdk.bundle.js',line:1,column:673507,delayMs:1000,sha256};
 async function scenario(change){
  const currentUrl=change==='backdrop'?url.replace('#/login','#/details?id=fixture'):url;
  const markup=change==='backdrop'?'<div id="backdropImage0" class="backdropImageFadeIn"></div><main id="itemDetailPage"></main>':'';
  const dom=new JSDOM('<!doctype html><html><body>'+markup+'</body></html>',{url:currentUrl,runScripts:'outside-only',virtualConsole}),window=dom.window;
  const observers=[],NativeObserver=window.MutationObserver;
  window.MutationObserver=class extends NativeObserver{
   constructor(callback){super(callback);observers.push(this);}
  };
  if(change==='backdrop')window.document.getElementById('itemDetailPage').getClientRects=()=>[{}];
  let clock=0,next=0,actor='actor',loader='loader',applicationListeners=0,changed=false;
  const timers=new Map(),sockets=[],snapshots=[],waits=[];
  window.requestAnimationFrame=()=>0;
  window.setTimeout=(callback,delay)=>{const id=++next;timers.set(id,{callback,at:clock+delay});return id;};
  window.clearTimeout=id=>timers.delete(id);
  window.clearInterval=id=>timers.delete(id);
  window.eval('('+require('../../plugin/tools/rig/e2e/metrics').instrument.toString()+')({captureJsTraffic:false,captureSeededTimeouts:true})');
  window.WebSocket=class extends window.EventTarget{
   constructor(){super();this.registrations=[];sockets.push(this);}
   addEventListener(type,handler){this.registrations.push(type);super.addEventListener(type,handler);}
  };
  const init=new vm.Script(source,{filename:scriptUrl}).runInContext(dom.getInternalVMContext());
  const owner={initSocket:init,url:new URL('ws://127.0.0.1:8197/socket'),subscriptions:new Map([['fixture',()=>{}]]),
   reconnectionAttempts:0,autoReconnectDisabled:false,setStatus(){},calculateBackoffDelay:()=>1000,clearKeepAlive(){}};
  const arm=()=>{init.call(owner);owner.socket.dispatchEvent(new window.Event('close'));};
  const page={pending:new Map(),requests:[],evaluate:async(fn,arg)=>JSON.parse(JSON.stringify(window.eval('('+fn.toString()+')('+JSON.stringify(arg)+')')))};
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const resources=helper.observeResources({
   read:async()=>({current:{userId:actor},document:['main',loader,currentUrl,window.performance.timeOrigin]}),
   documentIdentity:log=>log.document,now:()=>clock,
   nativeSession:async()=>({supported:true,session:{send:async method=>{
    if(change==='during GC'&&method==='HeapProfiler.collectGarbage'&&!timers.size)
     owner.socket.dispatchEvent(new window.Event('close'));
   }}}),
   snapshot:async()=>{
    snapshots.push(clock);
    return {timeOrigin:window.performance.timeOrigin,nativeTimeoutCandidates:JSON.parse(JSON.stringify([...window.__vfSeededTimeouts.values()])),
     counts:{jsEventListeners:sockets.reduce((total,socket)=>total+socket.registrations.length,0)+applicationListeners,
      observers:window.__vfCounts.observers.size,timeouts:window.__vfCounts.timeouts.size,intervals:0}};
   },
   pause:async ms=>{
    waits.push(ms);clock+=ms;
    const backdrop=window.document.getElementById('backdropImage0');
    if(change==='backdrop'&&clock>=500&&backdrop.classList.contains('backdropImageFadeIn')){
     assert.equal(clock,500);
     assert.equal(timers.size,1,'the actual SDK callback remains pending when the native fade ends');
     assert.equal(sockets.length,1);
     backdrop.classList.remove('backdropImageFadeIn');
    }
    if(!changed&&clock>=25){
     changed=true;
     if(change==='actor')actor='other';
     if(change==='document')loader='replacement';
     if(change==='viewport')window.innerWidth++;
     if(change==='replacement'){
      for(const id of timers.keys())window.clearTimeout(id);
      owner.socket.dispatchEvent(new window.Event('close'));
     }
    }
    if(change!=='deadline')for(const [id,timer] of [...timers])if(timer.at<=clock){timers.delete(id);timer.callback();}
   }
  },{nativeReconnectPin:pin,nativeTimerScriptHash:()=>change==='hash'||change==='lost source'&&clock>=25?'0'.repeat(64):sha256});
  try{
   let before;
   if(change==='prior baseline'){
    init.call(owner);
    before=await resources.checkpoint(page,state,0);
    owner.socket.dispatchEvent(new window.Event('close'));
   }else if(change==='during GC')init.call(owner);
   else if(change!=='no timer')arm();
   const active=[...window.__vfSeededTimeouts.values()];
   if(!['no timer','prior baseline','during GC'].includes(change))assert.equal(timers.size,1);
   if(active.length){
    assert.equal(active[0].line,pin.line);
    assert.equal(active[0].column,pin.column,'the original native callback supplies the exact registration coordinate');
    if(change==='source')active[0].scriptUrl=scriptUrl.replace('/web/','/foreign/web/');
    if(change==='coordinate')active[0].column++;
   }
   const baseline=await resources.checkpoint(page,state,change==='prior baseline'?1:0);
   if(change==='during GC'){
    assert.equal(baseline.counts.timeouts,1,'the real close callback arms its original native reconnect inside the bracket');
    assert.equal(baseline.status,'unstable','a reconnect first seen inside a raw bracket cannot establish a baseline');
    assert.deepEqual(snapshots,[0,50],'the interrupted original pair is retained without another measurement');
    assert.equal(baseline.firstCounts.listeners,3);
    assert.equal(baseline.counts.listeners,3);
    assert.equal(baseline.counts.timeouts,1);
   }else if(['actor','document','viewport','replacement','deadline','lost source'].includes(change)){
    assert.notEqual(baseline.status,'sampled',change);
    assert.equal(snapshots.length,0,change+' must fail before a raw baseline');
    assert(clock<=1000,change+' stays bounded by the original timer');
   }else if(['hash','source','coordinate','no timer'].includes(change)){
    assert.equal(baseline.status,'sampled',change);
    assert.deepEqual(snapshots,[0,50],change+' cannot create an unrelated wait');
   }else{
    assert.equal(baseline.status,'sampled',baseline.reason);
    if(change==='backdrop'){
     assert.deepEqual(baseline.view.nativeBackdropFades,[]);
     assert.deepEqual(baseline.view.surfaces[5],[[true,0]],'the same actual Details root remains visible');
    }
    assert.equal(baseline.counts.listeners,6,'the actual reconnect callback adds three native socket handlers before the original raw pair');
    assert.equal(baseline.counts.timeouts,0);
    assert.equal(baseline.firstCounts.listeners,6);
    assert.deepEqual(sockets.at(-1).registrations,['open','message','close']);
    if(before){assert.equal(baseline.baseline,0);assert.equal(baseline.delta.listeners,3,'an earlier matching baseline is never replaced');}
    else{
     assert.deepEqual(snapshots,[1000,1050]);
     applicationListeners++;
     const final=await resources.checkpoint(page,state,'final');
     assert.equal(final.baseline,0);
     assert.equal(final.delta.listeners,1,'later positive raw drift is retained');
    }
   }
   if(baseline.status==='sampled')assert.deepEqual(baseline.nativeTimeouts,[],'reconnect readiness never authorizes a raw timeout delta');
   return waits;
  }finally{
   for(const observer of observers)observer.disconnect();
   window.close();
  }
 }
 for(const change of [undefined,'backdrop','hash','source','coordinate','no timer','actor','document','viewport','replacement','deadline','lost source','prior baseline','during GC'])await scenario(change);
 await new Promise(setImmediate);
 assert.deepEqual(fixtureErrors.map(error=>error.message),[],'closing a fixture must leave no queued observer errors');
 assert.deepEqual(require('../../tools/rig/runtime-registry.json').seededReconnectSource,pin);
 assert(!require('../../tools/rig/runtime-registry.json').seededTimerSources.some(candidate=>candidate.delayMs===1000));
});

test('T-RACE-9 only reports stable timeout registrations from the byte-pinned current script',async()=>{
 const url='http://127.0.0.1:8197/jellyfin/web/#/home',timeOrigin=21;
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[]};
 const scriptUrl='http://127.0.0.1:8197/jellyfin/web/host.js?v=native-cache';
 const sha256='1'.repeat(64),pins=[{file:'host.js',line:2,column:3,delayMs:10000,sha256}];
 const candidate={id:11,delayMs:10000,scriptUrl,line:2,column:3};
 const cache={id:21,delayMs:86400000,scriptUrl:scriptUrl.replace('host.js?v=native-cache','node_modules.%40tanstack.query-core.bundle.js'),
  line:1,column:98447,callers:[[1,98350],[1,99294],[1,90521]]};
 pins.push({file:'node_modules.@tanstack.query-core.bundle.js',line:cache.line,column:cache.column,
  delayMs:cache.delayMs,callers:cache.callers,sha256});
 let rows=[candidate,{...candidate,id:12,scriptUrl:scriptUrl.replace('host.js','velvetfin.js')},
  {...candidate,id:13,column:4},{...candidate,id:14,scriptUrl:scriptUrl.replace('/jellyfin/web/','/other/web/')},
  cache,{...cache,id:22,callers:[[1,98350],[1,99294],[1,87215]]},{...cache,id:23,callers:undefined}];
 let replaceRegistration=false;
 const page={pending:new Map(),requests:[],evaluate:async fn=>structuredClone(fn.name==='resourceView'?view:rows)};
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 const resources=helper.observeResources({
  read:async()=>({current:{userId:'actor'},document:['main','loader',url,timeOrigin]}),
  documentIdentity:log=>log.document,
  nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
  snapshot:async()=>({timeOrigin,nativeTimeoutCandidates:structuredClone(rows),counts:{jsEventListeners:8,observers:3,timeouts:5,intervals:1}}),
  pause:async()=>{if(replaceRegistration)rows=[{...candidate,id:15}];}
 },{nativeTimerPins:pins,nativeTimerScriptHash(document,script){
  assert.deepEqual(document,['main','loader',url,timeOrigin]);
  return script===scriptUrl||script===cache.scriptUrl?sha256:undefined;
 }});
 const baseline=await resources.checkpoint(page,state,0);
 assert.equal(baseline.status,'sampled');
 assert.deepEqual(baseline.nativeTimeouts,[{...candidate,scriptUrl:scriptUrl.split('?')[0],sourceSha256:sha256},
  {...cache,sourceSha256:sha256}]);
 assert.deepEqual(baseline.firstNativeTimeouts,baseline.nativeTimeouts);
 assert.equal(baseline.counts.timeouts,5,'raw counters stay intact');
 replaceRegistration=true;
 const unstable=await resources.checkpoint(page,state,'final');
 assert.equal(unstable.status,'unstable');
 assert.equal(unstable.reason,'native timeout ownership changed during sample');
});

test('T-RACE-9 binds both Login observer readings to the exact loaded script',async()=>{
 const url='http://127.0.0.1:8197/jellyfin/web/#/login',timeOrigin=21;
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[],featuredRotation:[],rows:[],nativeBackdropFades:[],
  nativeLogin:[{visible:true,initialized:true}]};
 const pin=require('../../tools/rig/runtime-registry.json').seededImageObserverSource;
 const registration={id:7,line:pin.line,column:pin.column,scriptUrl:new URL(pin.file,url).href};
 const page={pending:new Map(),requests:[],evaluate:async fn=>fn.name==='resourceView'?structuredClone(view):[]};
 const state={creds:{UserId:'actor'},faults:{events:[]}};
 let digest=pin.sha256,id=registration.id,drift=false;
 const resources=helper.observeResources({read:async()=>({current:{userId:'actor'},document:['main','loader',url,timeOrigin]}),
  documentIdentity:log=>log.document,nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
  snapshot:async()=>({timeOrigin,counts:{jsEventListeners:8,observers:3,timeouts:2,intervals:1},
   nativeObserverCandidates:[{...registration,id},{...registration,id:9,column:1},{...registration,id:10,scriptUrl:'http://foreign.test/web/'+pin.file}]}),
  pause:async()=>{if(drift)id=8;}
 },{nativeTimerScriptHash:(_document,script)=>script===registration.scriptUrl?digest:undefined});
 const accepted=await resources.checkpoint(page,state,'initial');
 assert.deepEqual(accepted.nativeImageObservers,[{...registration,sourceSha256:pin.sha256}]);
 assert.deepEqual(accepted.firstNativeImageObservers,accepted.nativeImageObservers);
 assert.equal(accepted.counts.observers,3);
 digest='0'.repeat(64);
 assert.deepEqual((await resources.checkpoint(page,state,0)).nativeImageObservers,[]);
 digest=pin.sha256;drift=true;
 const unstable=await resources.checkpoint(page,state,'final');
 assert.equal(unstable.status,'unstable');
 assert.equal(unstable.reason,'native image observer ownership changed during sample');
});

test('T-RACE-9 retains the raw Details bracket while the same pinned native refresh timers finish',async()=>{
 const url='http://127.0.0.1:8197/web/#/details?id=one',timeOrigin=21;
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[[],[],[],[],[],[[true,1]]],
  featuredRotation:[],rows:[],nativeBackdropFades:[]};
 const pin=require('../../tools/rig/runtime-registry.json').seededTimerSources.find(row=>row.delayMs===10000);
 const timers=[11,12,13,14].map(id=>({id,scriptUrl:new URL('/web/'+pin.file,url).href,
  line:pin.line,column:pin.column,delayMs:pin.delayMs}));
 async function scenario(change){
  let time=0,returned=false,loader='loader';
  const active=()=>!returned||change==='never clears'||time<250;
  const candidates=()=>active()?(change==='wrong source'?timers.map(timer=>({...timer,column:0})):timers):[];
  const page={pending:new Map(),requests:[],evaluate:async fn=>structuredClone(fn.name==='resourceView'?view:candidates())};
  const resources=helper.observeResources({
   read:async()=>({current:{userId:'actor'},document:['main',loader,url,timeOrigin]}),documentIdentity:log=>log.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
   snapshot:async()=>({timeOrigin,nativeTimeoutCandidates:candidates(),counts:{
    jsEventListeners:returned&&active()?1670:1631,observers:returned&&active()?39:34,timeouts:active()?35:31,intervals:7}}),
   now:()=>time,epochNow:()=>1000+time,pause:async ms=>{
    time+=ms;
    if(returned&&time>100&&change==='different loader')loader='foreign';
    if(returned&&time>100&&change==='new request')page.requests.push({method:'GET',url});
   }
  },{nativeTimerPins:[pin],nativeTimerScriptHash:(_document,source)=>source===timers[0].scriptUrl?pin.sha256:undefined});
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  await resources.checkpoint(page,state,0);
  returned=true;
  const final=await resources.checkpoint(page,state,'final');
  return {final,time};
 }
 const {final}=await scenario();
 assert.equal(final.nativeFavoriteSettlement.before.counts.listeners,1670);
 assert.equal(final.nativeFavoriteSettlement.before.counts.observers,39);
 assert.deepEqual(final.nativeFavoriteSettlement.before.nativeTimeouts.map(timer=>timer.id),[11,12,13,14]);
 assert.equal(final.baseline,0);
 assert.deepEqual(final.delta,{listeners:0,observers:0,timeouts:-4,intervals:0});
 for(const reason of ['wrong source','different loader','new request','never clears']){
  const {final:unchanged,time}=await scenario(reason);
  assert.equal(unchanged.nativeFavoriteSettlement,undefined,reason);
  assert.equal(unchanged.counts.observers,39,reason);
  assert(time<=10100,reason);
 }
});

test('T-RACE-9 completes the same Favorite row refresh before measuring the pre-final Home',async()=>{
 const url='http://127.0.0.1:8197/web/#/home',timeOrigin=21,document=['main','loader',url,timeOrigin];
 const view={url,timeOrigin,viewport:[1366,768],visibility:'visible',surfaces:[[[true,2]],[],[],[],[],[]],
  featuredRotation:[],rows:[['mylist',true,2]],nativeBackdropFades:[]};
 const asset=new URL('velvetfin/velvetfin.js',url).href;
 async function scenario(change){
  let clock=1000;
  const state={creds:{UserId:'actor'},faults:{events:[]}};
  const requests=[],pending=new Map(),pendingByRequest=new Map(),requestRecords=new WeakMap(),handle={};
  const page={pending,requests,pendingByRequest,requestRecords,evaluate:async()=>structuredClone(view)};
  const row={method:'GET',url:new URL('/Items?userId=actor',url).href,at:1000,
   requestGuid:'browser-1',nativeRequestId:'native-1'};
  const recorded={requestId:row.nativeRequestId,method:row.method,url:row.url,frameId:'main',loaderId:'loader',
   initiator:{type:'script',stack:{callFrames:[{functionName:'getJSON',url:asset}],parent:{callFrames:[
    {functionName:'refreshHomeFeed',url:asset},{functionName:'applyUserStateNotification',url:asset}]}}}};
  function beginRead(){requests.push(row);pending.set('GET '+row.url,1);pendingByRequest.set(handle,row);requestRecords.set(handle,row);}
  if(change==='other loader')recorded.loaderId='foreign';
  if(change==='unrelated owner')recorded.initiator.stack.parent.callFrames.pop();
  const resources=helper.observeResources({
   read:async()=>({document,current:{userId:'actor'}}),documentIdentity:log=>log.document,
   nativeSession:async()=>({supported:true,session:{send:async()=>{}}}),
   snapshot:async()=>({timeOrigin,counts:{jsEventListeners:8,observers:3,timeouts:2,intervals:1}}),
   epochNow:()=>clock,now:()=>clock,pause:async ms=>{
    clock+=ms;
    if(!requests.length&&change==='inside sample')beginRead();
    if(clock>=1050){row.status=change==='failed' ? 500 : 200;pending.clear();pendingByRequest.clear();}
   }
  },{nativeListenerEvidence:async()=>{
   if(!requests.length&&change!=='inside sample')beginRead();
   return {nativeArtwork:{pending:[]}};
  }});
  return resources.checkpoint(page,state,'pre-final',{favoriteRefresh:{nativeRequest:()=>recorded}});
 }
 const settled=await scenario();
 assert.equal(settled.status,'sampled');
 assert.equal(settled.favoriteRowSettlement.before.reason,'native work pending');
 assert.deepEqual(settled.favoriteRowSettlement.requestRange,[0,1]);
 assert.equal(settled.baseline,null);
 const interrupted=await scenario('inside sample');
 assert.equal(interrupted.status,'sampled');
 assert.equal(interrupted.favoriteRowSettlement.before.status,'unstable');
 assert.deepEqual(interrupted.favoriteRowSettlement.before.counts,interrupted.counts);
 for(const change of ['other loader','unrelated owner','failed']){
  const rejected=await scenario(change);
  assert.equal(rejected.status,'unmatched',change);
  assert.equal(rejected.favoriteRowSettlement,undefined,change);
 }
});

test('per-step proof joins the real explicit current-user read to same actor DOM state',async()=>{
 const snapshot={current:{at:20,userId:'actor',roots:[{owner:'actor'}]}};
 const actual=await helper.step({requests:[{}]},{creds:{UserId:'actor',AccessToken:'secret'}},{api:async(creds,method,route)=>{assert.equal(method,'GET');assert.equal(route,'/Users/actor');return{status:200,body:{Id:'actor'}};},read:async()=>snapshot});
 assert.equal(actual.nativeCurrentUser.status,200);assert.equal(actual.nativeCurrentUser.returnedUserId,'actor');assert.equal(actual.snapshot.userId,'actor');assert(!JSON.stringify(actual).includes('secret'));
 for(const [response,userId] of [[{status:401,body:{}},'actor'],[{status:200,body:{Id:'other'}},'actor'],[{status:200,body:{Id:'actor'}},'other']])await assert.rejects(helper.step({requests:[]},{creds:{UserId:'actor'}},{api:async()=>response,read:async()=>({current:{...snapshot.current,userId}})}));
});

test('T-RACE-9 preference restoration compares values independently of Jellyfin key order',async()=>{
 const expected={look:'{"accent":"#26a269"}',rowsOff:'decades',libsCustom:'1',optional:null};
 const reordered={optional:null,libsCustom:'1',rowsOff:'decades',look:expected.look};
 const baseline={sha256:'fixture',users:{viewer:{userId:'actor',prefs:{velvetfin:{CustomPrefs:expected}},items:{}}}};
 const auth=async()=>({User:{Id:'actor'},AccessToken:'fixture-token'});
 for(const incoming of [reordered,{...reordered,rowsOff:'latest'}]){
  let current=incoming,writes=0;
  const api=async(_creds,method,route,body)=>{
   if(route==='/Users/actor')return {status:200,body:{Id:'actor'}};
   if(route.startsWith('/Items?'))return {status:200,body:{Items:[]}};
   assert.match(route,/^\/DisplayPreferences\/velvetfin\?/);
   if(method==='POST') {writes++;assert.deepEqual(body.CustomPrefs,expected); current=reordered;return {status:204};}
   return {status:200,body:{CustomPrefs:current}};
  };
  assert((await restore(baseline,{auth,api})).verified);
  assert.equal(writes,incoming===reordered?0:1);
 }
 for(const wrong of [{...reordered,rowsOff:'latest'},{...reordered,optional:''},Object.fromEntries(Object.entries(reordered).filter(([key])=>key!=='optional'))]){
  const api=async(_creds,method,route)=>route==='/Users/actor'?{status:200,body:{Id:'actor'}}:
   method==='POST'?{status:204}:{status:200,body:{CustomPrefs:wrong}};
  await assert.rejects(restore(baseline,{auth,api}),error=>error.rigPhase==='fixture-restoration'&&/preferences did not return/.test(error.message));
 }
});
