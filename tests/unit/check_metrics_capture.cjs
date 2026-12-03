'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{EventEmitter}=require('node:events');
const {beginCapture,duplicates,bytesAt}=require('../../plugin/tools/rig/e2e/performance-capture');
const {measurement,budgets}=require('../../plugin/tools/rig/e2e/metrics');
test('passing numbers without current ownership evidence cannot qualify the scoped performance budget',()=>{
 const actual={profile:'small-lan',cpuThrottle:1,maxLongTaskMs:0,...require('../../tools/perf/budgets.json')['small-lan']};
 assert.equal(budgets(actual).passed,false,'An old whole-page measurement must not be retagged as Velvetfin-only work');
 assert.equal(budgets({...actual,networkBudgetScope:'velvetfin-plus-unproven',networkOwnershipComplete:false}).passed,false);
});
test('B7 doubles every listed slow-CPU budget while retaining zero duplicates and the strict 200ms task ceiling',()=>{
 const limits=require('../../tools/perf/budgets.json');
 for(const profile of ['small-lan','large-lan','large-slow-nas'])for(const cpuThrottle of [1,4,6]){
  const factor=cpuThrottle===1?1:2,actual={profile,cpuThrottle,maxLongTaskMs:199,networkBudgetScope:'velvetfin-plus-unproven',networkOwnershipComplete:true,...Object.fromEntries(Object.entries(limits[profile]).map(([key,value])=>[key,value*factor]))};
  assert.equal(budgets(actual).passed,true,profile+' '+cpuThrottle+'x');
  for(const [metric,value] of Object.entries(limits[profile])){const result=budgets({...actual,[metric]:value*factor+0.0001});assert.equal(result.passed,false,metric+' must retain its exact finite ceiling');}
  assert.equal(budgets({...actual,duplicateRequests:1}).passed,false);
  if(cpuThrottle!==1)assert.equal(budgets({...actual,maxLongTaskMs:200}).passed,false);
 }
});
test('beta reports slow-CPU overruns while normal-speed and incomplete evidence still block',()=>{
 const base={profile:'small-lan',cpuThrottle:4,maxLongTaskMs:250,networkBudgetScope:'velvetfin-plus-unproven',networkOwnershipComplete:true,...require('../../tools/perf/budgets.json')['small-lan'],firstHeroMs:9000};
 for(const cpuThrottle of [4,6]){const result=budgets({...base,cpuThrottle},{reportOnlyThrottled:true});assert.equal(result.passed,true);assert.equal(result.reportOnly,true);assert(result.failures.some(value=>value.includes('firstHeroMs')));assert(result.failures.some(value=>value.includes('200ms')));}
 assert.equal(budgets({...base,cpuThrottle:1},{reportOnlyThrottled:true}).passed,false);
 assert.equal(budgets(base).passed,false,'Strict validation remains available for public release');
 for(const invalid of [{firstHeroMs:null},{maxLongTaskMs:NaN},{networkOwnershipComplete:false},{cpuThrottle:2}])assert.equal(budgets({...base,...invalid},{reportOnlyThrottled:true}).passed,false);
});
class Cdp extends EventEmitter{
 async send(name){if(name==='Target.getTargetInfo')return{targetInfo:{targetId:'actual-unit-target',type:'page'}};if(name==='Page.getFrameTree')return{frameTree:{frame:{id:'main'}}};if(name==='Debugger.enable')this.emit('Debugger.scriptParsed',{scriptId:'script',url:'http://local/web/main.js',hash:'a'.repeat(64),executionContextId:1});return{};}
}
function page(){const session=new Cdp();const raw=new EventEmitter();return{session,raw,rigEnvironment:{engine:'chromium'},context:{async newCDPSession(){return session;}}};}
function request(session,{id,loader='new',type='Fetch',time=10,url='http://local/api',frame='main'}){session.emit('Network.requestWillBeSent',{requestId:id,loaderId:loader,frameId:frame,type,timestamp:time,wallTime:990+time,documentURL:'http://local/web/',request:{method:'GET',url},initiator:{type:'script',stack:{callFrames:[{functionName:'caller',url:'http://local/web/main.js',lineNumber:4,columnNumber:5}]}}});}

test('a different document started after navigation cannot silently escape the cold scope',async()=>{
 const p=page(),c=await beginCapture(p);request(p.session,{id:'carry-in',loader:'old',time:9});await c.armReload();request(p.session,{id:'doc',type:'Document',time:10});
 assert.equal(c.snapshotAt({timeOrigin:1000000,sampleTime:1000}).scopeComplete,true,'An actual older request remains retained outside the cold denominator');
 request(p.session,{id:'unproven-child-document',loader:'child-loader',frame:'child-frame',time:10.2});const data=c.snapshotAt({timeOrigin:1000000,sampleTime:1000});assert.equal(data.scopeComplete,false);assert(data.scopeGaps.some(value=>value.includes('Other-document request began after navigation')));assert.equal(data.otherDocuments.requests.length,2);await c.close();
});
test('native performance capture binds the new loader and retains carry-in, duplicates and partial transfers',async()=>{
 const p=page(),c=await beginCapture(p);request(p.session,{id:'before',loader:'old',time:9});await c.armReload();
 request(p.session,{id:'doc',type:'Document',time:10,url:'http://local/web/'});p.session.emit('Network.loadingFinished',{requestId:'doc',timestamp:10.1,encodedDataLength:1000});
 request(p.session,{id:'old',loader:'old',time:10.2});request(p.session,{id:'one',time:10.3});request(p.session,{id:'two',time:10.4});p.session.emit('Network.loadingFinished',{requestId:'one',timestamp:10.5,encodedDataLength:50});
 p.session.emit('Network.responseReceived',{requestId:'two',timestamp:10.45,response:{status:200,mimeType:'application/json',encodedDataLength:20}});p.session.emit('Network.dataReceived',{requestId:'two',timestamp:10.8,encodedDataLength:15,dataLength:30});p.session.emit('Network.loadingFinished',{requestId:'two',timestamp:11.2,encodedDataLength:200});
 request(p.session,{id:'image',type:'Image',time:10.6,url:'http://local/art'});p.session.emit('Network.loadingFinished',{requestId:'image',timestamp:10.9,encodedDataLength:100});
 request(p.session,{id:'worker',loader:'',time:10.7});request(p.session,{id:'after',time:11.5});
 const data=c.snapshotAt({timeOrigin:1000000,sampleTime:1000});assert.equal(data.primary.loaderId,'new');assert.deepEqual(data.mainDocument.requests.map(x=>x.requestId),['doc','one','two','image']);assert.equal(data.mainDocument.nonImageBytes,1085);assert.equal(data.mainDocument.duplicates.length,1);assert.equal(data.mainDocument.duplicates[0].requestId,'two');assert.equal(data.otherDocuments.requests.length,2);assert.equal(data.unknownLoader.requests.length,1);assert.equal(data.scopeComplete,false);assert.equal(data.afterSnapshotRequests.length,1);assert(data.crossDocumentDuplicatePairs.length>0);assert.equal(data.mainDocument.pendingRequests,1);assert.match(data.mainDocument.requests[1].initiatorStack,/caller.*main.js:5:6/);
 await c.scriptHashesAfterSample();assert.equal(data.scriptHashes[0].sha256,'a'.repeat(64));await c.close();assert.equal(p.session.listenerCount('Network.requestWillBeSent'),0);
});
test('performance capture rejects missing main-loader identity instead of reporting an empty pass',async()=>{
 const p=page(),c=await beginCapture(p);await c.armReload();request(p.session,{id:'worker',loader:'',type:'Document'});assert.throws(()=>c.snapshotAt({timeOrigin:1000000,sampleTime:1000}),/no loaderId/);await c.close();
});
test('scoped performance totals keep the exact new-loader byte and duplicate denominator',()=>{
 const raw={metrics:{heroVisibleMs:4,rowVisibleMs:5,longTasks:[],shifts:[]},resources:[]},network={mainDocument:{requests:[{},{}],duplicates:[{}],nonImageBytes:1234}};const actual=measurement(raw,{network,requests:Array.from({length:99},(_,i)=>({url:'legacy'+i,type:'fetch'})),duplicates:Array(8)});assert.equal(actual.requests,2);assert.equal(actual.duplicateRequests,1);assert.equal(actual.nonImageBytes,1234);
});

function instrumentation(supported,options={},timerPlatform={}){
 const vm=require('node:vm'),observers=[],frames=[],marks=[];let hero=null;
 class Observer{constructor(fn){this.fn=fn;observers.push(this);}observe(...args){this.options=args.length>1?args[1]:args[0];}disconnect(){this.disconnected=true;}takeRecords(){const values=this.pending||[];this.pending=[];return values;}}
 class PerformanceObserver extends Observer{static supportedEntryTypes=supported;}
 class Xhr{open(){}send(){}}
 const box={x:0,y:10,left:0,right:100,top:10,bottom:60,width:100,height:50,toJSON(){return{x:0,y:10,width:100,height:50};}},image={complete:true,naturalWidth:100,getBoundingClientRect:()=>box,setAttribute(name,value){this[name]=value;}};
 const scope={performance:{now:()=>123,mark:(name,options)=>marks.push({name,options})},PerformanceObserver,MutationObserver:Observer,XMLHttpRequest:Xhr,fetch:async()=>({}),setTimeout:()=>1,clearTimeout(){},setInterval:()=>2,clearInterval(){},requestAnimationFrame:fn=>frames.push(fn),getComputedStyle:()=>({opacity:'1',visibility:'visible'}),document:{querySelector:selector=>selector.includes('mqh-slide')?hero:image},innerHeight:800,innerWidth:1200,WeakRef,WeakSet,Set,URL,location:{href:'http://local/web/'},...timerPlatform};scope.window=scope;
 vm.runInNewContext('('+require('../../plugin/tools/rig/e2e/metrics').instrument.toString()+')('+JSON.stringify(options)+')',scope);
 return{scope,vm,image,box,observers,marks,show(){hero=image;const marker=observers.find(value=>value.options?.subtree);marker.fn();},paint(){frames.shift()();}};
}

test('seeded timeout capture retains active callsites and forgets fired or cancelled registrations',()=>{
 const pending=new Map();let next=0;
 const timers={setTimeout(callback){const id=++next;pending.set(id,callback);return id;},
  clearTimeout(id){pending.delete(id);},clearInterval(id){pending.delete(id);}};
 const f=instrumentation([],{captureSeededTimeouts:true},timers);
 // The native script runs without the mutation bridge's injected preamble.
 const ids=new f.vm.Script([
  'function initialize(delay) { return setTimeout(() => {}, delay); }',
  '[initialize(6000), initialize(10000), initialize(5000), initialize("10000")]',
  '//# sourceURL=http://local/web/main.jellyfin.bundle.js?native-cache-key'
 ].join('\n')).runInNewContext(f.scope);
 const active=()=>JSON.parse(JSON.stringify([...f.scope.__vfSeededTimeouts.values()]));
 assert.equal(f.scope.__vfCounts.timeouts.size,4);
 assert.deepEqual(active().map(row=>[row.id,row.delayMs,row.scriptUrl,row.line]),[
  [ids[0],6000,'http://local/web/main.jellyfin.bundle.js?native-cache-key',0],
  [ids[1],10000,'http://local/web/main.jellyfin.bundle.js?native-cache-key',0]
 ]);
 assert(active().every(row=>row.column>0));
 pending.get(ids[0])();
 f.scope.clearInterval(ids[1]);
 assert.deepEqual(active(),[]);
 assert.equal(f.scope.__vfCounts.timeouts.size,2);
 assert.equal(instrumentation([]).scope.__vfSeededTimeouts,undefined);
});

test('leak checkpoints can wait for the native one-minute cache timers to expire',()=>{
 const pending=new Map();
 let next=0;
 const timers={setTimeout(callback){const id=++next;pending.set(id,callback);return id;}};
 const script=[
  'function collect(delay) { return setTimeout(() => {}, delay); }',
  '[collect(60000), collect(60001), collect(61000)]',
  '//# sourceURL=http://local/web/node_modules.%40tanstack.query-core.bundle.js'
 ].join('\n');
 const leak=instrumentation([],{longRunTelemetry:true,captureSeededTimeouts:true},timers);
 const [first,second]=new leak.vm.Script(script).runInNewContext(leak.scope);
 assert.equal(leak.scope.__vfCounts.timeouts.size,3);
 assert.deepEqual([...leak.scope.__vfSeededTimeouts.keys()],[first,second]);
 pending.get(first)();
 pending.get(second)();
 assert.equal(leak.scope.__vfCounts.timeouts.size,1);
 assert.equal(leak.scope.__vfSeededTimeouts.size,0);
 const seed=instrumentation([],{captureSeededTimeouts:true},timers);
 new seed.vm.Script(script).runInNewContext(seed.scope);
 assert.equal(seed.scope.__vfSeededTimeouts.size,0,'seeded capture keeps its existing timer scope');
});

test('leak sampling waits for complete visible Home and the native timers present when the checkpoint began',()=>{
 const {nativeCheckpointTimerIds,leakCheckpointReady}=require('../../plugin/tools/rig/e2e/leaks');
 const f=instrumentation([],{longRunTelemetry:true,captureSeededTimeouts:true});
 let skeleton=true, visible=true;
 const root={getClientRects:()=>visible?[{}]:[],querySelector:selector=>selector==='.mqh-skel'?skeleton:true};
 f.scope.document.querySelector=selector=>{
  assert.equal(selector,'#indexPage:not(.hide) #homeTab.is-active > .mqh-root');
  return root;
 };
 const capture=phase=>f.vm.runInNewContext('('+nativeCheckpointTimerIds.toString()+')('+JSON.stringify({phase})+')',f.scope);
 const ready=ids=>f.vm.runInNewContext('('+leakCheckpointReady.toString()+')('+JSON.stringify(ids)+')',f.scope);
 const timers=f.scope.__vfSeededTimeouts;
 assert.equal(ready([]),false);
 skeleton=false;
 visible=false;
 assert.equal(ready([]),false);
 visible=true;
 const main={scriptUrl:'http://local/web/main.jellyfin.bundle.js',delayMs:6000,line:1,column:241985};
 const cache={scriptUrl:'http://local/web/node_modules.%40tanstack.query-core.bundle.js',delayMs:60001,line:1,column:98447};
 timers.set(1,{...main,id:1});
 timers.set(2,{...cache,id:2});
 timers.set(3,{...cache,id:3,scriptUrl:'http://local/web/velvetfin/velvetfin.js'});
 timers.set(4,{...cache,id:4,delayMs:60000,column:98448});
 timers.set(5,{...main,id:5,scriptUrl:'http://different.test/web/main.jellyfin.bundle.js'});
 assert.deepEqual(Array.from(capture('home-details-back')),[1],'Home does not wait across the later cache retirement');
 const ids=Array.from(capture('customize-open-close'));
 assert.deepEqual(ids,[1,2]);
 assert.equal(ready(ids),false);
 timers.delete(1);
 assert.equal(ready(ids),false);
 timers.delete(2);
 timers.set(6,{...cache,id:6});
 assert.equal(ready(ids),true,'an ensuing cache job remains subject to the exact raw totals');
 assert.equal(timers.size,4,'sampling does not modify the live timers');
});

test('T-PERF-6 waits only for the pending byte-verified native Home refresh',()=>{
 const {nativeCheckpointTimerIds,nativeHomeRefreshSource,leakCheckpointReady}=require('../../plugin/tools/rig/e2e/leaks');
 const f=instrumentation([],{longRunTelemetry:true,captureSeededTimeouts:true});
 f.scope.document.querySelector=()=>({getClientRects:()=>[{}],querySelector:selector=>selector!=='.mqh-skel'});
 const url='http://local/web/65126.1932a6d52e2f813f2205.chunk.js';
 const sameOrigin='http://local';
 const timer={scriptUrl:url,delayMs:10000,line:0,column:34206};
 const timers=f.scope.__vfSeededTimeouts;
 timers.set(1,{...timer,id:1});
 timers.set(2,{...timer,id:2,column:34207});
 timers.set(3,{...timer,id:3,scriptUrl:'http://local/web/velvetfin/velvetfin.js'});
 timers.set(4,{...timer,id:4,delayMs:10001});
 const capture=(phase,refresh)=>Array.from(f.vm.runInNewContext(
  '('+nativeCheckpointTimerIds.toString()+')('+JSON.stringify({phase,refreshSource:refresh})+')',f.scope));
 assert.deepEqual(capture('mixed-navigation',url),[1]);
 assert.deepEqual(capture('home-details-back',url),[]);
 assert.deepEqual(capture('mixed-navigation',null),[]);
 const source={url,hash:'60abc3759584f92b0db16e71a9c6df62ba44a7278d063c75d92896470793d0d2'};
 assert.equal(nativeHomeRefreshSource([source],sameOrigin),url);
 assert.equal(nativeHomeRefreshSource([{...source,hash:'e'.repeat(64)}],sameOrigin),null);
 assert.equal(nativeHomeRefreshSource([source,{...source,hash:'e'.repeat(64)}],sameOrigin),null);
 assert.equal(nativeHomeRefreshSource([source],'http://foreign'),null);
 const ids=capture('mixed-navigation',url);
 const ready=()=>f.vm.runInNewContext('('+leakCheckpointReady.toString()+')('+JSON.stringify(ids)+')',f.scope);
 assert.equal(ready(),false);
 timers.delete(1);
 timers.set(5,{...timer,id:5});
 assert.equal(ready(),true,'jobs scheduled after the checkpoint remain in the raw sample');
});

test('T-PERF-6 Chromium reports retained detached roots separately from renderer DOM totals',async t=>{
 const {playwright}=require('../../plugin/tools/rig/e2e/playwright');
 const {censusListeners}=require('../../plugin/tools/rig/e2e/leaks');
 const browser=await playwright.chromium.launch({headless:true,args:['--disable-background-networking','--disable-component-update']});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.route('**/*',route=>route.abort());
 await page.setContent('<main><section><span>retained</span></section></main>');
 const session=await page.context().newCDPSession(page);
 const collect=async()=>{
  await session.send('HeapProfiler.collectGarbage');
  return censusListeners(session,new Map(),'null');
 };
 const original=await collect();
 assert.equal(original.detachedRoots,0);
 await page.evaluate(()=>{
  window.retained=document.querySelector('section');
  window.retained.addEventListener('click',()=>{});
  window.retained.remove();
 });
 const detached=await collect();
 assert.equal(detached.detachedRoots,1,'the removed tree stays alive while the page retains it');
 assert(detached.listenerCensus.some(row=>row[0]==='detached'&&row[1]==='click'));
 await page.evaluate(()=>{
  delete window.retained;
  return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 });
 const released=await collect();
 assert.equal(released.detachedRoots,0);
 assert(!released.listenerCensus.some(row=>row[0]==='detached'&&row[1]==='click'));
 await session.detach();
});

test('T-PERF-6 mixed navigation waits for the native Details controls and their Velvetfin companions', async t => {
 const {playwright} = require('../../plugin/tools/rig/e2e/playwright');
 const {mixedNavigation} = require('../../plugin/tools/rig/e2e/leaks');
 const browser = await playwright.chromium.launch({headless:true,args:['--disable-background-networking','--disable-component-update']});
 t.after(() => browser.close());
 const raw = await browser.newPage();
 await raw.route('**/*', route => route.abort());
 await raw.setContent('<main id="itemDetailPage"><h1>Details</h1><div class="trackSelections"><div class="trackSelectionFieldContainer"><select><option>Stereo</option></select></div></div></main>');
 await raw.evaluate(() => { window.ApiClient = { getCurrentUserId: () => 'fixture-viewer' }; });
 const started = Promise.withResolvers();
 const page = { raw, evaluate: fn => raw.evaluate(fn),
  navigate: url => raw.evaluate(hash => { location.hash = hash; }, new URL(url).hash),
  async waitFor(predicate, options) {
   started.resolve(predicate);
   const result = await raw.waitForFunction(predicate, undefined, options);
   await result.dispose();
  }
 };
 const visit = mixedNavigation(page, 'http://fixture.test/', 'fixture-title', 'fixture-viewer')(1);
 const readiness = await Promise.race([started.promise, visit]);
 assert.equal(typeof readiness, 'function', 'visible native Details must wait for the enhanced controls');
 assert.equal(await raw.evaluate(readiness), false);
 await raw.evaluate(() => {
  const page = document.querySelector('#itemDetailPage');
  page.classList.add('mq-detail-layout');
  const collections = document.createElement('div'), button = document.createElement('button');
  collections.className = 'mq-detail-collections';
  button.className = 'mq-detail-collection-button';
  collections.append(button);
  page.append(collections);
 });
 assert.equal(await raw.evaluate(readiness), false, 'the collection row cannot substitute for unmounted track controls');
 await raw.evaluate(() => {
  const button = document.createElement('button');
  button.className = 'mq-track-control';
  document.querySelector('.trackSelections').append(button);
 });
 assert.equal(await visit, 'details');
});

test('seeded cache retirement retains the consecutive native registration frames',()=>{
 const f=instrumentation([],{captureSeededTimeouts:true});
 const id=new f.vm.Script([
  'function provider() { return setTimeout(() => {}, 86400000); }',
  'function wrapper() { return provider(); }',
  'const forwarding = { setTimeout: wrapper };',
  'function manager() { return forwarding.setTimeout(); }',
  'function scheduleGc() { return manager(); }',
  'scheduleGc();',
  '//# sourceURL=http://local/web/node_modules.%40tanstack.query-core.bundle.js'
 ].join('\n')).runInNewContext(f.scope);
 const active=()=>JSON.parse(JSON.stringify([...f.scope.__vfSeededTimeouts.values()]));
 assert.deepEqual(active().map(row=>[row.id,row.line,row.callers.map(frame=>frame[0])]),[[id,0,[1,3,4]]]);
 f.scope.clearTimeout(id);
 assert.deepEqual(active(),[]);
});

test('seeded reconnect timeout capture keeps the actual numeric 1000 ms registration only',()=>{
 let next=0;
 const f=instrumentation([],{captureSeededTimeouts:true},{setTimeout:()=>++next});
 new f.vm.Script([
  'function reconnect(delay) { return setTimeout(() => {}, delay); }',
  '[reconnect(1000), reconnect("1000"), reconnect(999)]',
  '//# sourceURL=http://local/web/node_modules.%40jellyfin.sdk.bundle.js'
 ].join('\n')).runInNewContext(f.scope);
 const rows=JSON.parse(JSON.stringify([...f.scope.__vfSeededTimeouts.values()]));
 assert.equal(f.scope.__vfCounts.timeouts.size,3);
 assert.equal(rows.length,1);
 assert.equal(rows[0].delayMs,1000);
 assert.equal(rows[0].line,0);
 assert.equal(rows[0].scriptUrl,'http://local/web/node_modules.%40jellyfin.sdk.bundle.js');
});

test('seeded image observer capture follows active native registrations without holding their targets',()=>{
 class IntersectionObserver {
  observe(){}
  unobserve(){}
  disconnect(){}
 }
 const f=instrumentation([],{captureSeededTimeouts:true},{IntersectionObserver});
 const [first,second,target]=new f.vm.Script([
  'function lazyImageObserver() { return new IntersectionObserver(() => {}); }',
  '[lazyImageObserver(), lazyImageObserver(), {}]',
  '//# sourceURL=http://local/web/12011.59d68def33f006b4d5b5.chunk.js'
 ].join('\n')).runInNewContext(f.scope);
 const active=()=>JSON.parse(JSON.stringify(f.scope.__vfReadSeededObservers()));
 assert.deepEqual(active(),[],'creation alone does not enter the live census');
 first.observe(target);first.observe(target);second.observe(target);
 const pair=active();
 assert.deepEqual(pair.map(({id,line,scriptUrl})=>[id,line,scriptUrl]),[
  [1,0,'http://local/web/12011.59d68def33f006b4d5b5.chunk.js'],
  [2,0,'http://local/web/12011.59d68def33f006b4d5b5.chunk.js']
 ]);
 first.unobserve(target);
 assert.deepEqual(active(),[pair[1]],'unobserve drops the last target and retains the other registration');
 second.disconnect();
 assert.deepEqual(active(),[]);
 assert.equal(instrumentation([]).scope.__vfReadSeededObservers,undefined);
});

test('hero timing bookkeeping does not change application observer counts',()=>{
 const f=instrumentation(['element']),marker=f.observers.find(value=>value.options?.subtree);
 assert(marker&&!marker.disconnected,'hero timing still observes a delayed image');
 const live=new f.scope.MutationObserver(()=>{});
 live.observe(f.scope.document,{subtree:true});
 assert.equal(f.scope.__vfCounts.observers.size,1,'only the application observer is counted');
 f.show();
 assert(marker.disconnected);
 assert.equal(f.scope.__vfCounts.observers.size,1,'hero paint cannot retire an application observer');
 live.disconnect();
 assert.equal(f.scope.__vfCounts.observers.size,0);
});

test('actual instrumentation marks a delayed hero and retains native element timing over its explicit RAF fallback',()=>{
 const f=instrumentation(['longtask','layout-shift','element']);f.show();assert.equal(f.image.elementtiming,'velvetfin-hero');f.paint();assert.equal(f.scope.__vfMetrics.heroVisibilityMethod,'raf-loaded-image-geometry');
 const observer=f.observers.find(value=>value.options?.type==='element');observer.fn({getEntries:()=>[{name:'image-paint',entryType:'element',startTime:120,duration:0,renderTime:120,loadTime:110,identifier:'velvetfin-hero',naturalWidth:100,naturalHeight:50,id:'hero',url:'http://local/art',intersectionRect:f.box}]});
 assert.equal(f.scope.__vfMetrics.heroVisibleMs,120);assert.equal(f.scope.__vfMetrics.heroRafVisibleMs,123);assert.equal(f.scope.__vfMetrics.heroVisibilityMethod,'native-element-timing');assert.equal(f.scope.__vfMetrics.elementTiming.entries.length,1);assert.equal(f.scope.__vfMetrics.elementTiming.status,'native-entry');assert(observer.disconnected);assert.equal(f.scope.__vfCounts.observers.size,0);assert.equal(f.marks[0].options.startTime,120);
});

function telemetryFixture(){const f=instrumentation(['longtask','layout-shift','resource'],{longRunTelemetry:true});f.scope.__vfUnhandled=['retained rejection'];f.scope.performance.timeOrigin=1000;return f;}
function vmPage(f){return{url:'http://local/web/',async evaluate(fn,...args){f.scope.__nodeArgs=args;return JSON.parse(JSON.stringify(f.vm.runInNewContext('('+fn.toString()+')(...__nodeArgs)',f.scope)));}};}
const telemetryIdentity={zipSha256:'a'.repeat(64),dllSha256:'b'.repeat(64),sourceSha256:'c'.repeat(64)};
function telemetryFile(t){const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),folder=fs.mkdtempSync(path.join(os.tmpdir(),'vf-drain-'));t.after(()=>fs.rmSync(folder,{recursive:true,force:true}));return path.join(folder,'raw.jsonl');}
test('long-lane drain flushes native entries, exports durably, preserves live tracking and clears only acknowledged prefixes',async t=>{
 const fs=require('node:fs'),{createTelemetryDrain}=require('../../plugin/tools/rig/e2e/metrics'),f=telemetryFixture(),p=vmPage(f),file=telemetryFile(t);f.scope.setTimeout(()=>{},500);f.scope.setInterval(()=>{},500);const observer=new f.scope.MutationObserver(()=>{});observer.observe({});const live=f.scope.__vfCounts.observers.size;
 f.observers.find(value=>value.options?.type==='longtask').pending=[{startTime:1,duration:80}];f.observers.find(value=>value.options?.type==='resource').pending=[{toJSON:()=>({name:'http://local/resource',startTime:1,responseEnd:3})}];await f.scope.fetch('http://local/complete');let prepared=false;const evaluate=p.evaluate;p.evaluate=async(fn,...args)=>{const value=await evaluate(fn,...args);if(!prepared){prepared=true;f.scope.__vfMetrics.longTasks.push({start:9,duration:99});f.scope.__vfMetrics.resourceEvents.push({name:'http://local/newer'});await f.scope.fetch('http://local/newer');}else if(args.length){assert(fs.readFileSync(file,'utf8').includes('http://local/complete'),'browser cannot acknowledge before durable append');}return value;};
 const drain=createTelemetryDrain(p,{file,identity:telemetryIdentity}),ref=await drain('before-GC'),lines=fs.readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);assert.equal(lines.length,2);assert.equal(lines[0].chunk.longTasks[0].duration,80);assert.equal(lines[0].chunk.resources[0].name,'http://local/resource');assert.equal(lines[0].identity.zipSha256,telemetryIdentity.zipSha256);assert(lines[0].sources.every(source=>source.sha256.length===64));assert.equal(lines[1].acknowledgement.acknowledged,true);assert.equal(ref.counts.longTasks,1);assert.equal(f.scope.__vfMetrics.longTasks[0].duration,99);assert.equal(f.scope.__vfMetrics.resourceEvents[0].name,'http://local/newer');assert.equal(f.scope.__vfTraffic[0].url,'http://local/newer');assert.equal(f.scope.__vfCounts.timeouts.size,1);assert.equal(f.scope.__vfCounts.intervals.size,1);assert.equal(f.scope.__vfCounts.observers.size,live);assert.deepEqual(Array.from(f.scope.__vfUnhandled),['retained rejection']);
});
