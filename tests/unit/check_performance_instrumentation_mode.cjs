'use strict';
// Instrumentation contracts using explicit native-API doubles, never browser fidelity/performance proof.
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),{EventEmitter}=require('node:events');
const metrics=require('../../plugin/tools/rig/e2e/metrics');
const plain=value=>JSON.parse(JSON.stringify(value)),lean={captureJsTraffic:false,captureJsLifecycle:false};
function fixture(){
 const observers=[],frames=[],timeouts=new Map(),intervals=new Map(),events=new Map(),storage=new Map();let serial=0,hero=null,failFetch=false;
 class NativeObserver{constructor(callback){this.callback=callback;this.nodes=new Set();observers.push(this);}observe(node,options){this.nodes.add(node);this.options=options||node;}disconnect(){this.nodes.clear();}takeRecords(){const entries=this.pending||[];this.pending=[];return entries;}}
 class Mutation extends NativeObserver{}
 class Intersection extends NativeObserver{unobserve(node){this.nodes.delete(node);}}
 class Resize extends NativeObserver{unobserve(node){this.nodes.delete(node);}}
 class PerformanceObserver extends NativeObserver{static supportedEntryTypes=['longtask','layout-shift','element','resource'];}
 class Xhr{constructor(){this.events=new Map();this.status=207;}open(){}send(){}addEventListener(name,callback){this.events.set(name,callback);}finish(){this.events.get('loadend')?.();}}
 const rect={top:10,bottom:110,left:0,right:180,width:180,height:100,toJSON(){return{top:10,bottom:110,left:0,right:180,width:180,height:100};}},image={complete:true,naturalWidth:180,naturalHeight:100,getBoundingClientRect:()=>rect,setAttribute(name,value){this[name]=value;}};
 const response={status:204},fetchError=Error('native fetch failure'),nativePromise=Promise.resolve(response);
 const scope={URL,WeakRef,WeakSet,Set,Map,console,innerWidth:1200,innerHeight:800,location:{href:'http://127.0.0.1:8197/web/',origin:'http://127.0.0.1:8197'},localStorage:{setItem:(key,value)=>storage.set(key,value)},addEventListener:(name,callback)=>events.set(name,callback),PerformanceObserver,MutationObserver:Mutation,IntersectionObserver:Intersection,ResizeObserver:Resize,XMLHttpRequest:Xhr,
  fetch:function(){return failFetch?Promise.reject(fetchError):nativePromise;},setTimeout:function(callback,_delay,...args){const id=++serial;timeouts.set(id,{callback,args});return id;},clearTimeout:function(id){timeouts.delete(id);intervals.delete(id);},setInterval:function(callback,_delay,...args){const id=++serial;intervals.set(id,{callback,args});return id;},clearInterval:function(id){intervals.delete(id);timeouts.delete(id);},requestAnimationFrame:callback=>frames.push(callback),getComputedStyle:()=>({opacity:'1',visibility:'visible'}),performance:{timeOrigin:1000,now:()=>200,getEntriesByType:()=>[]},document:{querySelector:selector=>selector.includes('.mqh-slide')?hero:image,getElementsByTagName:()=>Array(13)}};scope.window=scope;
 const originals={fetch:scope.fetch,MutationObserver:scope.MutationObserver,PerformanceObserver:scope.PerformanceObserver},context=vm.createContext(scope);
 const run=code=>vm.runInContext(code,context);
 return{scope,originals,events,fetchError,image,run,install(options={}){run('('+metrics.instrument.toString()+')('+JSON.stringify(options)+')');return this;},show(){hero=image;observers.find(value=>value.options?.subtree)?.callback();},paint(){frames.shift()();},runTimeout(id){const entry=timeouts.get(id);timeouts.delete(id);entry.callback.apply(scope,entry.args);},failFetch(){failFetch=true;}};
}

test('default instrumentation still records requests, native failures and live lifecycle disposal',async()=>{
 const f=fixture().install(),s=f.scope;assert.notEqual(s.fetch,f.originals.fetch);assert.notEqual(s.MutationObserver,f.originals.MutationObserver);assert.equal(s.PerformanceObserver,f.originals.PerformanceObserver);
 await s.fetch('/ok');f.failFetch();await assert.rejects(s.fetch('/fail'),error=>error===f.fetchError);assert.equal(s.__vfTraffic.length,2);assert.equal(s.__vfTraffic[0].status,204);assert.match(s.__vfTraffic[1].error,/native fetch failure/);
 const xhr=new s.XMLHttpRequest();xhr.open('GET','/xhr');xhr.send();xhr.finish();assert.equal(s.__vfTraffic.at(-1).status,207);
 const id=s.setTimeout(()=>{},100);assert(s.__vfCounts.timeouts.has(id));f.runTimeout(id);assert(!s.__vfCounts.timeouts.has(id));const interval=s.setInterval(()=>{},100);assert(s.__vfCounts.intervals.has(interval));s.clearInterval(interval);assert(!s.__vfCounts.intervals.has(interval));
 const baseline=s.__vfCounts.observers.size,node={},observer=new s.IntersectionObserver(()=>{});observer.observe(node);assert.equal(s.__vfCounts.observers.size,baseline+1);observer.unobserve(node);assert.equal(s.__vfCounts.observers.size,baseline);observer.observe(node);observer.disconnect();assert.equal(s.__vfCounts.observers.size,baseline);
});

test('the served metrics wrapper keeps the verified native logout fetch location',()=>{
 const f=fixture();
 f.scope.fetch=()=>{throw new Error('native fetch sentinel');};
 vm.runInNewContext(metrics.instrumentationSource().source,f.scope,{filename:'metrics-init.js'});
 assert.throws(()=>f.scope.fetch('/Sessions/Logout'),error=>{
  assert.match(error.stack,/\bat window\.fetch \(velvetfin-test-instrumentation:\/\/metrics\/init\.js:12:242\)/);
  return true;
 });
});

test('the performance capture reports only BlurHash constructions and preserves the original worker and options',()=>{
 const f=fixture(),reported=[];
 class NativeWorker{constructor(url,options){this.url=url;this.options=options;if(options?.broken)throw new Error('original worker error');}}
 Object.assign(f.scope,{Worker:NativeWorker,console:{debug:(...args)=>reported.push(args)}});
 f.scope.document.baseURI='http://127.0.0.1:8197/web/';
 f.install({captureWorkerStarts:true});
 const options={name:'Jellyfin worker'};
 const worker=new f.scope.Worker('blurhash.worker.bundle.js',options);
 assert(worker instanceof NativeWorker);assert.equal(worker.options,options);
 new f.scope.Worker('/web/another.worker.js');
 assert.throws(()=>new f.scope.Worker('/web/another.worker.js',{broken:true}),/original worker error/);
 assert.deepEqual(reported,[['velvetfin-rig-worker-start','http://127.0.0.1:8197/web/blurhash.worker.bundle.js',1000]]);
 assert.equal(f.scope.__vfMetrics.instrumentation.settings.captureWorkerStarts,true);
});

test('the real short performance entry leaves request and lifecycle bookkeeping to native Chromium',async()=>{
 const {run}=require('../../plugin/tools/rig/e2e/performance');
 const opened=new Error('unit-only context boundary');
 const browser={async newPage(options){
  assert.equal(options.captureJsTraffic,false,'CDP already captures the requests');
  assert.equal(options.captureJsLifecycle,false,'retained resources belong to the separate leak lane');
  assert.equal(options.captureWorkerStarts,true,'retain the one loaderless worker constructor witness');
  throw opened;
 }};
 await assert.rejects(run(browser,{base:'http://127.0.0.1:8197/',user:'fixture',password:'fixture'}),error=>error===opened);
});

test('lean mode never converts unsupported native long-task or layout-shift observation into passing zeros',()=>{
 const f=fixture();f.scope.PerformanceObserver.supportedEntryTypes=[];f.install(lean);f.show();f.paint();const m=f.scope.__vfMetrics,actual=metrics.measurement({metrics:m,resources:[]});assert.equal(m.capabilities.longTasks,false);assert.equal(m.capabilities.layoutShift,false);assert(m.unavailable.includes('longtask'));assert(m.unavailable.includes('layout-shift'));assert.equal(actual.longTasks,null);assert.equal(actual.totalBlockingTimeMs,null);assert.equal(actual.maxLongTaskMs,null);assert.equal(actual.layoutShift,null);assert.equal(m.heroVisibilityMethod,'raf-loaded-image-geometry');assert.equal(m.heroVisibleMs,200);assert.equal(m.rowVisibleMs,200);
});

test('paint sampling skips geometry until loaded artwork is opaque and visible', () => {
 const f = fixture().install(lean);
 let style = { opacity: '0.75', visibility: 'visible' }, inViewport = false, reads = 0;
 const rect = f.image.getBoundingClientRect();
 f.scope.getComputedStyle = () => style;
 f.image.getBoundingClientRect = () => {
  reads++;
  return inViewport ? rect : { ...rect, top: f.scope.innerHeight, bottom: f.scope.innerHeight + rect.height };
 };
 f.show();
 const metrics = f.scope.__vfMetrics;

 f.paint();
 assert.equal(reads, 0, 'artwork that is still fading cannot pass the paint check');
 style = { opacity: '1', visibility: 'hidden' };
 f.paint();
 assert.equal(reads, 0, 'hidden artwork cannot pass the paint check');
 style.visibility = 'visible';
 f.paint();
 assert.equal(reads, 2, 'the hero and row must still be checked against the viewport');
 assert.equal(metrics.heroRafVisibleMs, null);
 assert.equal(metrics.rowVisibleMs, null);

 inViewport = true;
 f.paint();
 assert.equal(reads, 4);
 assert.equal(metrics.heroRafVisibleMs, 200);
 assert.equal(metrics.rowVisibleMs, 200);
});

test('mandatory native observer installation failure clears capability instead of advertising a measured zero',()=>{
 for(const type of ['longtask','layout-shift']){const f=fixture(),Native=f.scope.PerformanceObserver;f.scope.PerformanceObserver=class extends Native{observe(options){if(options.type===type)throw Error('unit-only native observe failure');return super.observe(options);}};f.install(lean);const m=f.scope.__vfMetrics;assert.equal(m.capabilities[type==='longtask'?'longTasks':'layoutShift'],false);assert(m.unavailable.some(reason=>reason.startsWith(type+': ')));const measurement=metrics.measurement({metrics:m,resources:[]});assert.equal(measurement[type==='longtask'?'longTasks':'layoutShift'],null);}
});

test('snapshot declares unavailable JS counters while preserving actual native CDP heap/DOM/listener sampling',async()=>{
 const f=fixture().install(lean),commands=[],raw=new EventEmitter(),page={raw,rigEnvironment:{engine:'chromium'},context:{async newCDPSession(){return{send:async method=>{commands.push(method);return method==='Runtime.getHeapUsage'?{usedSize:1234}:method==='Memory.getDOMCounters'?{nodes:45,jsEventListeners:67}:{};},detach:async()=>{}};}},async evaluate(fn){return plain(f.run('('+fn.toString()+')()'));}};
 const result=await metrics.snapshot(page);assert.deepEqual(commands,['Runtime.getHeapUsage','Memory.getDOMCounters']);assert.deepEqual([result.counts.timeouts,result.counts.intervals,result.counts.observers],[null,null,null]);assert.equal(result.counts.heap,1234);assert.equal(result.counts.nativeDomNodes,45);assert.equal(result.counts.jsEventListeners,67);assert.equal(result.native.capabilities.heap,true);assert.equal(result.native.capabilities.dom,true);assert.equal(result.native.capabilities.listeners,true);
});

test('adapter strips explicit mode flags from native context options and preserves unhandled rejection capture',async t=>{
 const adapter=require('../../plugin/tools/rig/e2e/playwright'),original=adapter.playwright.chromium.launch,contexts=[];
 adapter.playwright.chromium.launch=async()=>({_connection:{toImpl:()=>({options:{browserProcess:{process:{pid:123}}}})},async newContext(options){const context={options,scripts:[],async addInitScript(...args){this.scripts.push(args);},async route(){},async newPage(){return new EventEmitter();}};contexts.push(context);return context;},async close(){}});t.after(()=>{adapter.playwright.chromium.launch=original;});
 const browser=await adapter.launch({base:'http://127.0.0.1:8197/'});try{const page=await browser.newPage({...lean,captureJsInitiatorStacks:false}),context=contexts[0],f=fixture();assert.equal('captureJsTraffic' in context.options,false);assert.equal('captureJsLifecycle' in context.options,false);for(const [code,arg]of context.scripts)if(typeof code==='object')f.run(code.content);else{f.scope.__args=arg;f.run('('+code.toString()+')(__args)');}f.events.get('unhandledrejection')({reason:'retained native rejection'});assert.deepEqual(plain(f.scope.__vfUnhandled),['retained native rejection']);assert.equal(page.rigEnvironment.jsTrafficBookkeeping,false);assert.equal(page.rigEnvironment.jsLifecycleCounters,false);assert.equal(page.trustedInstrumentationSources[0].settings.captureJsTraffic,false);await assert.rejects(browser.newPage({longRunTelemetry:true,...lean}),/long.run/i);assert.equal(contexts.length,1,'Incompatible long-run options fail before allocating a native context');}finally{await browser.close();}
});
