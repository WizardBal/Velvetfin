const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
const bootPath=require('../../tools/test_assets.cjs').assetPath('boot.js',__filename);
const {instrument,collect}=require('../../tools/instrument.cjs');
const {bootBindings}=require('../../tools/source-fixture.cjs');
const bootSource=fs.readFileSync(bootPath,'utf8');
const boot=instrument(bootSource,bootPath);
const css=fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('home.css',__filename),'utf8');
const key='velvetfin:prefs:server:server:user';
const record=JSON.stringify({version:1,serverId:'server',userId:'user',values:{home:'on',libsHidden:null}});
const credential={Id:'server',UserId:'user',AccessToken:'token',ManualAddress:'https://example.test/base'};
function fixture(t,{url='https://example.test/base/web/index.html#/home',config={home:true,userHomeOptOut:true},servers=[credential],cache=record,layout='layout-desktop',credentialsRaw,storageBlocked=false,failPollSetup=false,themeLink=true,viewport,setup}={}) {
 const d=new JSDOM('<!doctype html><html><head>'+(themeLink?'<link id="velvetfin-theme">':'')+'<script id="velvetfin-config"></script></head><body><div id="homeTab"><div class="sections"></div><div class="homeSectionsContainer"></div><div class="mqh-root"></div></div></body></html>',{url,runScripts:'outside-only'});
 const w=d.window,timers=[],observers=[];t.after(()=>w.close());
 if(viewport!==undefined){const meta=w.document.createElement('meta');meta.name='viewport';meta.content=viewport;w.document.head.prepend(meta);}
 w.MutationObserver=class { constructor(fn){this.fn=fn;this.disconnected=false;observers.push(this)} observe(target,options){this.target=target;this.options=options} disconnect(){this.disconnected=true} };
 w.document.getElementById('velvetfin-config').textContent=JSON.stringify(config);
 w.localStorage.setItem('jellyfin_credentials',credentialsRaw===undefined?JSON.stringify({Servers:servers}):credentialsRaw);if(cache!==null)w.localStorage.setItem(key,cache);
 if(storageBlocked)Object.defineProperty(w.Storage.prototype,'getItem',{value:()=>{throw Error('blocked')}});
 if(layout)w.document.documentElement.classList.add(layout);
 w.setTimeout=(fn,ms)=>{if(failPollSetup&&ms===250)throw Error('timer setup failed');const timer={ms,cleared:false,fired:false,fn(){timer.fired=true;fn();}};timers.push(timer);return timers.length};w.clearTimeout=id=>{if(timers[id-1])timers[id-1].cleared=true};
 setup?.(w);
 vm.runInContext(boot,d.getInternalVMContext(),{filename:bootPath});collect(w);
 return {w,timers,observers,root:w.document.documentElement,get earlyHomeObserver(){return observers.find(observer=>observer.target===w.document.documentElement&&observer.options?.attributes===true);},masked:()=>w.document.documentElement.classList.contains('mqh-early-home')};
}
test('F-14 boot permits native page zoom without changing layout viewport settings',async t=>{
 for(const [content,expected] of [
  ['width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no','width=device-width, initial-scale=1, minimum-scale=1'],
  ['width=device-width;maximum-scale=1.5; USER-SCALABLE = 0;viewport-fit=cover','width=device-width,viewport-fit=cover'],
   ['width=device-width; maximum-scale=2, MAXIMUM-SCALE = 1 ; user-scalable=YES; USER-SCALABLE = NO ; interactive-widget=resizes-content','width=device-width, maximum-scale=2, user-scalable=YES, interactive-widget=resizes-content'],
   ['maximum-scale=1=2; user-scalable=no=extra; maximum-scale; x-maximum-scale=1; width = device-width','maximum-scale=1=2; user-scalable=no=extra; maximum-scale; x-maximum-scale=1; width = device-width'],
   ['width=device-width,maximum-scale=\n, user-scalable=\n0, initial-scale=1','width=device-width, initial-scale=1'],
   ['width=device-width,maximum-scale=1\n2, user-scalable=n\no, initial-scale=1','width=device-width,maximum-scale=1\n2, user-scalable=n\no, initial-scale=1'],
  ['width=device-width,maximum-scale=5,user-scalable=yes','width=device-width,maximum-scale=5,user-scalable=yes'],
  ['width=device-width,maximum-scale=invalid','width=device-width,maximum-scale=invalid'],
  ['','']
 ]) {
  const f=fixture(t,{config:{home:false,theme:false},themeLink:false,viewport:content});
  assert.equal(f.w.document.querySelector('meta[name="viewport"]').content,expected);
  assert.equal(f.observers.length,0,'head observation waits for DOMContentLoaded');assert.equal(f.timers.length,0,'zoom needs no poller');
  await new Promise(resolve=>setImmediate(resolve));assert.equal(f.observers.length,1);assert.equal(f.observers[0].target,f.w.document.head);
 }
 const absent=fixture(t,{config:{home:false,theme:false},themeLink:false});
 assert.equal(absent.w.document.querySelector('meta[name="viewport"]'),null,'do not invent a viewport where native has none');
});
test('VF-0467 confirmed matching cached Home arms a bounded mask and cleans up',t=>{const f=fixture(t);assert(f.masked());const timer=f.timers.find(x=>x.ms===5000);assert(timer);timer.fn();assert(!f.masked());assert(f.earlyHomeObserver.disconnected);assert(f.timers.every(x=>x.cleared||x.fired));});
test('R-7 boot reads the injected configuration once when both look and Home start',t=>{
 const config={home:true,theme:true};
 const defaults={accent:'#e50914',background:'graphite',play:'white',radius:14,blur:24};
 const cache=JSON.stringify({version:1,serverId:'server',userId:'user',
  values:{home:'on',theme:'on',libsHidden:null,look:null},
  appearance:{version:1,config:JSON.stringify([true,true,true,defaults,null])}});
 let configReads=0;
 const f=fixture(t,{config,cache,setup(w){
  const lookup=w.document.getElementById.bind(w.document);
  w.document.getElementById=id=>{
   if(id==='velvetfin-config') configReads++;
   return lookup(id);
  };
 }});
 assert(f.masked(),'the confirmed owner still gets the early Home mask');
 assert.equal(f.w.document.getElementById('velvetfin-theme').disabled,false,'the same owner still gets the look');
 assert.equal(configReads,1,'both startup surfaces share the injected settings parse');
});
test('R-7 unreadable injected settings release early Home and leave head observation running',async t=>{
 for(const [text,themeLink] of [['{',true],['null',true],['{',false]]){
  const f=fixture(t,{themeLink,setup(w){
   w.document.getElementById('velvetfin-config').textContent=text;
   w.document.documentElement.classList.add('mqh-early-home');
  }});
  assert(!f.masked(),'native Home is visible');
  if(themeLink) assert.equal(f.w.document.getElementById('velvetfin-theme').disabled,true);
  else assert.equal(f.w.__velvetfinThemeGate,undefined);
  assert.equal(f.timers.length,0);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(f.observers.filter(observer=>observer.target===f.w.document.head).length,1);
 }
});
test('L-26 Home suppression works without a look link and respects Home opt-out and TV',t=>{
 const f=fixture(t,{themeLink:false});assert(f.masked());assert.equal(f.w.__velvetfinThemeGate,undefined);
 f.timers.find(x=>x.ms===5000).fn();assert(!f.masked());
 const off=JSON.stringify({version:1,serverId:'server',userId:'user',values:{home:'off',libsHidden:null}});
 assert(!fixture(t,{themeLink:false,cache:off}).masked());
 assert(!fixture(t,{themeLink:false,config:{home:false}}).masked());
 assert(!fixture(t,{themeLink:false,layout:'layout-tv'}).masked());
});
test('ambiguous, wrong-path, invalid credentials or cache fail closed',t=>{
 for(const opts of [
  {servers:[credential,credential]}, {servers:[{...credential,ManualAddress:'https://example.test/other'}]}, {servers:[{...credential,Id:null}]}, {servers:[{...credential,AccessToken:null}]},
  {credentialsRaw:'{'},{credentialsRaw:''},{storageBlocked:true},{cache:null},{cache:'{'},{cache:JSON.stringify({version:1,serverId:'other',userId:'user',values:{home:'on',libsHidden:null}})},
  {cache:JSON.stringify({version:1,serverId:'server',userId:'user',values:{home:'on'}})},
  {cache:JSON.stringify({version:1,serverId:'server',userId:'user',values:{home:'off',libsHidden:null}})},
  {config:{home:false}},{url:'https://example.test/base/web/index.html#/login'}
 ])assert(!fixture(t,opts).masked(),JSON.stringify(opts));
});
test('native sections alone are masked by the complete nested selector list, only for early desktop/mobile Home',t=>{
 const f=fixture(t),rule=css.replace(/\/\*[\s\S]*?\*\//g,'').match(/([^{}]*\.mqh-early-home[^{}]*)\{\s*display:\s*none\s*!important\s*;?\s*\}/);assert(rule);
 // Element.matches parses the full selector list, including commas nested in
 // :is(). Splitting on commas would turn its mobile branch into invalid CSS.
 const selector=rule[1].trim(),native=[...f.w.document.querySelectorAll('.sections,.homeSectionsContainer')],home=f.w.document.querySelector('.mqh-root');
 // This oracle checks the early mask before attachment. A connected Home root
 // independently activates the confirmed-Home selector in the same CSS rule.
 home.remove();assert.equal(native.length,2);
 for(const layout of ['layout-desktop','layout-mobile']){
  f.root.className='mqh-early-home '+layout;
  assert.deepEqual(native.map(node=>node.matches(selector)),[true,true],layout);
  assert(!home.matches(selector),'the Home root is never a masking target');
 }
 for(const classes of ['mqh-early-home','mqh-early-home layout-tv','mqh-early-home layout-tv layout-desktop','mqh-early-home layout-tv layout-mobile','layout-desktop','layout-mobile']){
  f.root.className=classes;
  assert.deepEqual(native.map(node=>node.matches(selector)),[false,false],classes);
 }
});
test('navigation and storage changes retire the mask',t=>{
 const a=fixture(t);a.w.location.hash='/login';a.w.dispatchEvent(new a.w.HashChangeEvent('hashchange'));assert(!a.masked());
 const b=fixture(t);b.w.localStorage.setItem(key,'{}');b.w.dispatchEvent(new b.w.StorageEvent('storage',{key}));assert(!b.masked());
});

test('native credential metadata updates retain the mask only for the same unique owner and address',t=>{
 const f=fixture(t),poll=()=>f.timers.filter(x=>x.ms===250).at(-1).fn();
 f.w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{...credential,DateLastAccessed:123,Name:'Updated'}]}));poll();assert(f.masked());
 f.w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{...credential,DateLastAccessed:456,Name:'Renamed'}]}));f.w.dispatchEvent(new f.w.StorageEvent('storage',{key:'jellyfin_credentials'}));assert(f.masked());
 for(const servers of [[{...credential,AccessToken:'new'}],[{...credential,UserId:'other'}],[{...credential,Id:'other'}],[{...credential,ManualAddress:'https://example.test/base/'}],[credential,credential],[credential,null]]){
  const x=fixture(t);x.w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:servers}));x.timers.find(y=>y.ms===250).fn();assert(!x.masked(),JSON.stringify(servers));
 }
});

test('VF-0467 pending native identity retains the validated mask until matching adoption or deadline',t=>{
 for(const pending of [null,undefined,'']){
  const f=fixture(t);let user=pending,server=pending;
  f.w.ApiClient={getCurrentUserId:()=>user,serverId:()=>server};
  const poll=()=>f.timers.filter(x=>x.ms===250).at(-1).fn();
  poll();assert(f.masked(),'both pending');server='server';poll();assert(f.masked(),'user pending');
  user='user';server=pending;poll();assert(f.masked(),'server pending');server='server';poll();assert(f.masked(),'matching identity');
  f.root.classList.add('mqh-home');poll();assert(!f.masked(),'attached Home takes over');
  const timed=fixture(t);timed.w.ApiClient={getCurrentUserId:()=>pending,serverId:()=>pending};timed.timers.find(x=>x.ms===250).fn();assert(timed.masked());timed.timers.find(x=>x.ms===5000).fn();assert(!timed.masked(),'pending identity remains bounded');
 }
});
test('VF-0467 invalid or throwing native identity retires the validated mask',t=>{
 for(const client of [
  {getCurrentUserId:()=> 'other',serverId:()=> 'server'}, {getCurrentUserId:()=> 'user',serverId:()=> 'other'},
  {getCurrentUserId:()=> 0,serverId:()=> 'server'}, {getCurrentUserId:()=> 'user',serverId:()=> false},
  {getCurrentUserId:()=>{throw Error('user unavailable')}}, {serverId:()=>{throw Error('server unavailable')}}
 ]){const f=fixture(t);f.w.ApiClient=client;f.timers.find(x=>x.ms===250).fn();assert(!f.masked());}
});
for(const mode of ['off','stale'])test('VF-0467 preference decision releases early mask for '+mode+' Home without waiting for settings',async t=>{
 const {runtime}=require('../../tools/dom_runtime.cjs');const f=await runtime(t,{home:true});const tab=f.document.querySelector('#homeTab');f.Home.unmount(tab);f.Home.cache=null;
 let resolve;f.Prefs.load=()=>new Promise(done=>{resolve=done});f.PrivateSettings.load=()=>new Promise(()=>{});
 f.CFG.userHomeOptOut=true;f.Prefs.values.home='off';const root=f.document.documentElement;root.classList.add('mqh-early-home');
 const shown=f.Home.show(f.document.getElementById('indexPage'));assert(root.classList.contains('mqh-early-home'));if(mode==='stale')f.setUser('another');resolve();await shown;assert(!root.classList.contains('mqh-early-home'));assert(!tab.querySelector(':scope > .mqh-root'));
});

test('VF-0467 missing Home tab retires the mask immediately',async t=>{
 const {runtime}=require('../../tools/dom_runtime.cjs');const f=await runtime(t,{home:true});const root=f.document.documentElement;root.classList.add('mqh-early-home');
 await f.Home.show(f.document.createElement('div'));assert(!root.classList.contains('mqh-early-home'));
});

for(const existing of [false,true])test('VF-0467 cached boot mask hands native Home to an attached root at every layout read (existing='+existing+')',async t=>{
 const {runtime}=require('../../tools/dom_runtime.cjs');const f=await runtime(t,{home:true,config:{userHomeOptOut:true}});
 const page=f.document.getElementById('indexPage'),tab=f.document.getElementById('homeTab'),root=f.document.documentElement;
 if(!existing){f.Home.unmount(tab);f.Home.cache=null;}root.classList.remove('mqh-home');
 for(const name of ['sections','homeSectionsContainer']){const native=f.document.createElement('div');native.className=name;tab.appendChild(native);}
 f.w.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{...credential,UserId:'viewer',ManualAddress:'https://jellyfin.test'}]}));
 f.w.localStorage.setItem('velvetfin:prefs:server:server:viewer',JSON.stringify({version:1,serverId:'server',userId:'viewer',values:{home:'on',libsHidden:null}}));
 vm.runInContext(boot,f.context,{filename:bootPath});collect(f.w);assert(root.classList.contains('mqh-early-home'));
 let resolve;f.Prefs.load=()=>new Promise(done=>{resolve=done});f.Prefs.values.home='on';f.PrivateSettings.load=()=>new Promise(()=>{});
 let reads=0,geometryReads=0;const protectedRead=()=>assert(root.classList.contains('mqh-early-home')||tab.querySelector(':scope > .mqh-root'),'native Home exposed during a layout read');
 Object.defineProperty(page,'offsetParent',{configurable:true,get(){reads++;protectedRead();return page.parentElement;}});
 for(const node of [page,tab]){const original=node.getBoundingClientRect;node.getBoundingClientRect=function(){geometryReads++;protectedRead();return original.call(this);};}
 const shown=f.Home.show(page);assert(root.classList.contains('mqh-early-home'));resolve();await shown;
 assert(reads>0);assert(geometryReads>0);assert(tab.querySelector(':scope > .mqh-root'));assert(!root.classList.contains('mqh-early-home'));
});

test('VF-0467 live actor, layout, storage and route changes retire the mask and cancel monitoring',t=>{
 for(const change of ['user','server','tv','mounted','credentials','cache','route','removed','blocked']){
  const f=fixture(t);assert(f.masked());
  if(change==='user')f.w.ApiClient={getCurrentUserId:()=> 'other'};
  else if(change==='server')f.w.ApiClient={serverId:()=> 'other'};
  else if(change==='tv')f.root.classList.add('layout-tv');
  else if(change==='mounted')f.root.classList.add('mqh-home');
  else if(change==='credentials')f.w.localStorage.setItem('jellyfin_credentials','{}');
  else if(change==='cache')f.w.localStorage.setItem(key,'{}');
  else if(change==='route')f.w.history.pushState({},'', '#/other');
  else if(change==='removed')f.root.classList.remove('mqh-early-home');
  else Object.defineProperty(f.w.Storage.prototype,'getItem',{value:()=>{throw Error('blocked')}});
  f.timers.find(x=>x.ms===250).fn();assert(!f.masked(),change);assert(f.earlyHomeObserver.disconnected,change);assert(f.timers.every(x=>x.cleared||x.fired),change);
 }
});
test('VF-0467 matching tab and hidden-library cache validation fails open for uncertain inputs',t=>{
 for(const opts of [
  {url:'https://example.test/base/web/index.html#/home?tab=1'},
  {servers:[null,credential]},
  {servers:[{...credential,ManualAddress:'https://example.test/base?x=1'}]},
  {servers:[{...credential,ManualAddress:'http://['}]},
  {cache:JSON.stringify({version:1,serverId:'server',userId:'user',values:{home:'on',libsHidden:[3]}})},
  {cache:JSON.stringify({version:1,serverId:'server',userId:'user',values:[]})}
 ])assert(!fixture(t,opts).masked(),JSON.stringify(opts));
 assert(fixture(t,{url:'https://example.test/base/web/#/home?tab=0',cache:JSON.stringify({version:1,serverId:'server',userId:'user',values:{home:'on',libsHidden:['library']}})}).masked());
});

test('VF-0467 queued observer and deadline callbacks are inert after retirement',t=>{
 const f=fixture(t),deadline=f.timers.find(x=>x.ms===5000),observer=f.earlyHomeObserver;
 deadline.fn();assert(!f.masked());assert(observer.disconnected);assert(f.timers.every(x=>x.cleared||x.fired));
 const count=f.timers.length;observer.fn([{type:'attributes',target:f.root,attributeName:'class'}]);deadline.fn();
 assert(!f.masked());assert(observer.disconnected);assert.equal(f.timers.length,count);assert(f.timers.every(x=>x.cleared||x.fired));
});
test('M-4 a dequeued startup poll cannot start a second polling chain',t=>{
 const f=fixture(t),first=f.timers.find(x=>x.ms===250);
 first.fn();
 const polls=f.timers.filter(x=>x.ms===250);
 assert.equal(polls.length,2,'the first tick schedules its successor');
 first.fn();
 assert.equal(f.timers.filter(x=>x.ms===250).length,2,'a duplicate callback cannot schedule another poll');
 f.timers.find(x=>x.ms===5000).fn();
 polls[1].fn();
 assert(!f.masked());assert.equal(f.timers.filter(x=>x.ms===250).length,2);
});
test('M-4 boot retirement runs once if a native route callback reenters cleanup',t=>{
 const captured=[];
 const f=fixture(t,{themeLink:false,setup(w){
  const listen=w.addEventListener;
  w.addEventListener=function(type,listener,...rest){
   if(type==='hashchange')captured.push(listener);
   return listen.call(this,type,listener,...rest);
  };
 }});
 assert.equal(captured.length,1);
 const observer=f.earlyHomeObserver,disconnect=observer.disconnect;
 let calls=0;
 observer.disconnect=function(){if(++calls===1)captured[0]();return disconnect.call(this);};
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
 assert(!f.masked());assert.equal(calls,1,'reentrant cleanup must not retire the mask twice');
});
test('M-4 the bundled scheduler coalesces an armed deadline and retires it on abort',t=>{
 const {invocation,declarations:[scheduler]}=bootBindings(bootSource,['createDeferredJob']);
 const script=bootSource.slice(0,invocation.start)+'window.testDeferredJob = '+scheduler.id.name+';'+bootSource.slice(invocation.end);
 const d=new JSDOM('',{runScripts:'outside-only'});t.after(()=>d.window.close());
 const w=d.window, queued=new Map();let next=0, runs=0;
 w.setTimeout=fn=>{queued.set(++next,fn);return next;};w.clearTimeout=id=>queued.delete(id);
 vm.runInContext(instrument(script,bootPath),d.getInternalVMContext(),{filename:bootPath});
 const controller=new w.AbortController(),job=w.testDeferredJob(controller.signal);
 assert(job.pending);
 job.schedule(50,()=>{runs++;});job.schedule(25,()=>{runs+=10;});
 assert.equal(queued.size,1,'one native timeout owns an armed job');
 const callback=queued.values().next().value;
 controller.abort();
 assert(!job.pending);assert.equal(queued.size,0);
 callback();job.schedule(50,()=>{runs++;});
 assert.equal(runs,0);assert.equal(queued.size,0,'a retired job cannot schedule again');
 const retiredJob=w.testDeferredJob(controller.signal);
 assert(!retiredJob.pending,'an already retired owner cannot admit a job');
 retiredJob.schedule(50,()=>{runs++;});
 assert.equal(queued.size,0,'an already retired owner cannot arm a timeout');
 collect(w);
});
test('VF-0467 a timer registration failure retires the partially installed mask',t=>{
 const f=fixture(t,{failPollSetup:true});
 assert(!f.masked());assert(f.earlyHomeObserver.disconnected);
 assert(f.timers.some(x=>x.ms===5000));assert(f.timers.every(x=>x.cleared||x.fired));
 f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
 f.w.dispatchEvent(new f.w.StorageEvent('storage',{key}));
 assert(!f.masked());
});
