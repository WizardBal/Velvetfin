const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};

test('M-2 loading the browser runtime twice keeps its existing owner and listeners',async t=>{
 const fs=require('node:fs'),vm=require('node:vm'),assets=require('../../tools/test_assets.cjs');
 const listeners=new Map();
 const f=await runtime(t,{home:true,beforeRun(w){
  for(const target of [w,w.document]){
   const original=target.addEventListener;
   target.addEventListener=function(type,...args){
    if(['resize','popstate','viewshow','visibilitychange'].includes(type))listeners.set(type,(listeners.get(type)||0)+1);
    return original.call(this,type,...args);
   };
  }
 }});
 const surface=f.w.Velvetfin,root=f.Home.root,before=Array.from(listeners),observers=f.observers.length;
 assert(surface&&root?.isConnected);
 for(const type of ['resize','popstate','viewshow','visibilitychange'])assert(listeners.get(type)>0,type);
 const script=new vm.Script(fs.readFileSync(assets.assetPath('velvetfin.js',__filename),'utf8'));
 script.runInContext(f.context);
 await f.flush();
 assert.equal(f.w.Velvetfin,surface);
 assert.deepEqual(Array.from(listeners),before);
 assert.equal(f.observers.length,observers);
 assert.equal(f.document.querySelector('.mqh-root'),root);
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
});

// proves: VF-0388
test('delayed initial sign-in keeps the home mounted after the account monitor observes the user',async t=>{
 const f=await runtime(t,{home:true,initialUser:null});
 assert.equal(f.Home.root,null);
 f.setUser('viewer');
 await f.advance(250);await f.flush();
 assert(f.Home.root?.isConnected,'ready poll mounts the signed-in home');
 for(const tick of f.intervals)tick();await f.flush();
 assert(f.Home.root?.isConnected,'account monitor must retain or remount the current user home');
 assert(f.Home.root.querySelector('.mqh-hero'));
 assert(f.document.documentElement.classList.contains('mqh-home'));
});

test('account monitor can initialize home before the ready poll without duplicating it',async t=>{
 const f=await runtime(t,{home:true,initialUser:null});
 f.setUser('viewer');for(const tick of f.intervals)tick();await f.flush();
 assert(f.Home.root?.isConnected);
 await f.advance(250);await f.flush();
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
 assert.equal(f.PHONE.listeners.size,1);
});

// proves: VF-0340
test('switching accounts rebuilds the current home using only the new account preferences',async t=>{
 const f=await runtime(t,{home:true,response:(route,q)=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{hero:q.get('userId')==='other'?'latest':'auto'}}:undefined});
 const old=f.Home.root;
 f.setUser('other');for(const tick of f.intervals)tick();
 assert(!old.isConnected,'old account is removed immediately');await f.flush();
 assert(f.Home.root?.isConnected);assert.notEqual(f.Home.root,old);
 assert.equal(f.Home.cache.uid,'other');assert.equal(f.Prefs.values.hero,'latest');
 assert.equal(f.PHONE.listeners.size,1);
});

test('a late account refresh cannot remount a signed-out or hidden home',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();
 f.Prefs.load=()=>pending.promise;
 f.setUser('other');for(const tick of f.intervals)tick();
 f.setUser(null);for(const tick of f.intervals)tick();
 pending.resolve();await f.flush();assert.equal(f.Home.root,null);
 const g=await runtime(t,{home:true}),next=gate();g.Prefs.load=()=>next.promise;
 g.setUser('other');for(const tick of g.intervals)tick();
 g.document.getElementById('indexPage').classList.add('hide');
 next.resolve();await g.flush();assert.equal(g.Home.root,null);
});

for (const change of ['navigation away', 'sign-out', 'a newer Home show']) {
 test('M-4 pending Home preferences release their activation on '+change,async t=>{
  const f=await runtime(t,{home:true}),page=f.document.querySelector('#indexPage');
  const preferences=gate();
  f.Prefs.load=()=>preferences.promise;
  let settled=false,replacement;
  const activation=f.Home.show(page).then(()=>{settled=true;});
  try {
   await f.flush();
   assert.equal(settled,false,'the original activation waits for preferences');
   if (change==='navigation away') {
    page.classList.add('hide');
    const nativePage=f.document.createElement('div');
    f.document.body.append(nativePage);
    nativePage.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
   } else if (change==='sign-out') {
    f.setUser(null);
    f.w.history.replaceState({},'','#/login');
    f.w.dispatchEvent(new f.w.Event('hashchange'));
   } else {
    replacement=f.Home.show(page);
   }
   await f.flush();
   assert.equal(settled,true,'the retired activation stops waiting for the shared read');
  } finally {
   preferences.resolve();
   await Promise.all([activation,replacement]);
   await f.flush();
  }
  if (replacement) assert.equal(f.document.querySelectorAll('#homeTab > .mqh-root').length,1);
 });
}

test('pre-login navigation shares one readiness timer and mounts only the visible home',async t=>{
 const f=await runtime(t,{home:true,initialUser:null});
 const page=f.document.getElementById('indexPage'), initialTimers=f.timers.size;
 const other=f.document.createElement('div');other.id='otherPage';f.document.body.append(other);
 for(let i=0;i<10;i++){
  page.classList.remove('hide');page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
  page.classList.add('hide');other.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 }
 assert.equal(f.timers.size,initialTimers,'navigation does not create more readiness timers');
 f.setUser('viewer');await f.advance(250);await f.flush();
 assert.equal(f.Home.root,null,'a hidden Home is not mounted by a queued navigation');
 page.classList.remove('hide');page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));await f.flush();
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
 assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
});

test('an expired readiness cycle stops polling and a later navigation starts a fresh cycle',async t=>{
 const f=await runtime(t,{home:true,initialUser:null}),page=f.document.getElementById('indexPage');
 await f.advance(299750);
 const expiredTimers=f.timers.size;
 await f.advance(1000);assert.equal(f.timers.size,expiredTimers);
 page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 assert.equal(f.timers.size,expiredTimers+1);
 f.setUser('viewer');await f.advance(250);await f.flush();
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
});

test('M-4 a wall clock correction forward does not abandon startup before Jellyfin signs in',async t=>{
 const f=await runtime(t,{home:true,initialUser:null});
 const now=f.w.Date.now;
 f.w.Date.now=()=>now()+600000;
 await f.advance(250);
 f.setUser('viewer');
 await f.advance(250);
 await f.flush();
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1,'the original cycle still mounts Home after sign-in');
});

test('M-4 a wall clock correction backward does not extend the hidden startup deadline',async t=>{
 const f=await runtime(t,{home:true,initialUser:null,beforeRun(w){
  Object.defineProperty(w.document,'hidden',{configurable:true,value:true});
 }});
 const now=f.w.Date.now;
 f.w.Date.now=()=>now()-600000;
 await f.advance(299750);
 assert.equal(f.timers.size,0,'the hidden cycle ends after its original elapsed timeout');
});

test('M-4 readiness started while hidden does not poll and expires at the original deadline',async t=>{
 const f=await runtime(t,{home:true,initialUser:null,beforeRun(w){
  Object.defineProperty(w.document,'hidden',{configurable:true,writable:true,value:true});
 }});
 const now=f.w.Date.now(),deadline=now+299750,page=f.document.getElementById('indexPage');
 assert.deepEqual([...f.timers.values()].map(task=>task.at),[deadline],'a hidden cycle only arms its deadline');
 await f.advance(299749);
 assert.deepEqual([...f.timers.values()].map(task=>task.at),[deadline],'no hidden readiness polling');
 await f.advance(1);
 assert.equal(f.timers.size,0,'the hidden cycle expires at the original deadline');
 f.document.hidden=false;
 f.document.dispatchEvent(new f.w.Event('visibilitychange'));
 assert.equal(f.timers.size,0,'visibility cannot resurrect an expired cycle');
 page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 assert.deepEqual([...f.timers.values()].map(task=>task.at),[deadline+250],'a later view starts a new cycle');
});

test('M-4 readiness resumes immediately once and ignores callbacks queued before hiding',async t=>{
 const f=await runtime(t,{home:true,initialUser:null,beforeRun(w){
  Object.defineProperty(w.document,'hidden',{configurable:true,writable:true,value:false});
 }});
 const now=f.w.Date.now(),[poll]=f.timers.values();
 const visibility=hidden=>{f.document.hidden=hidden;f.document.dispatchEvent(new f.w.Event('visibilitychange'));};
 assert.equal(poll.at,now+250);
 visibility(true);
 const [deadline]=f.timers.values();
 assert.equal(deadline.at,now+299750);
 visibility(true);
 assert.deepEqual([...f.timers.values()],[deadline],'duplicate hidden events retain the same deadline');
 poll.fn();
 assert.deepEqual([...f.timers.values()],[deadline],'a canceled visible callback cannot replace the hidden deadline');
 await f.advance(1000);
 let shows=0;const show=f.Home.show;
 f.Home.show=function(page){shows++;return show.call(this,page);};
 f.setUser('viewer');
 visibility(false);
 try{assert.equal(shows,1,'foreground probes readiness synchronously');}finally{await f.flush();}
 visibility(false);
 deadline.fn();
 await f.advance(250);await f.flush();
 assert.equal(shows,1,'duplicate visible events and a retired deadline cannot repeat Home');
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
});

test('M-4 an explicit sign-in event drains readiness before an overdue timer can discard it',async t=>{
 const f=await runtime(t,{home:true,initialUser:null}),page=f.document.getElementById('indexPage');
 const [queued]=f.timers.values(),now=f.w.Date.now,overdue=now()+299751;
 let shows=0;const show=f.Home.show;
 f.Home.show=function(target){shows++;return show.call(this,target);};
 f.setUser('viewer');f.w.Date.now=()=>overdue;
 try{page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));}
 finally{f.w.Date.now=now;}
 const synchronousShows=shows;
 queued.fn();await f.flush();
 assert.equal(synchronousShows,1,'the current native view mounts Home before yielding');
 assert.equal(shows,1,'the overdue timer cannot remount Home');
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
});

test('a failing readiness callback does not prevent Home initialization',async t=>{
 const f=await runtime(t,{home:true,initialUser:null});
 f.Details.watchClient=()=>{throw Error('readiness callback failure');};
 f.setUser('viewer');await f.advance(250);await f.flush();
 assert(f.Home.root?.isConnected);
});

test('a readiness callback that changes account prevents later callbacks from mounting the outgoing Home',async t=>{
 const f=await runtime(t,{home:true,initialUser:null}),page=f.document.getElementById('indexPage');
 const watch=f.Details.watchClient,show=f.Home.show,calls=[];
 f.Details.watchClient=function(){
  f.setUser(null);
  f.Details.watchClient=watch;
  return watch.call(this);
 };
 f.Home.show=function(target){calls.push(f.Data.scope().uid);return show.call(this,target);};
 f.setUser('outgoing');await f.advance(250);await f.flush();
 assert.deepEqual(calls,[],'the remaining startup callback has lost its actor');
 assert.equal(f.Home.root,null);
 f.setUser('replacement');page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));await f.flush();
 assert(calls.length>0&&calls.every(user=>user==='replacement'));
 assert.equal(f.Home.cache.uid,'replacement');
});

test('a detached queued Home is ignored and a signed-in viewshow runs immediately',async t=>{
 const f=await runtime(t,{home:true,initialUser:null}),page=f.document.getElementById('indexPage');
 page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));page.remove();
 f.setUser('viewer');await f.advance(250);await f.flush();assert.equal(f.Home.root,null);
 f.document.body.append(page);
 let called=0;const show=f.Home.show;f.Home.show=function(target){called++;return show.call(this,target);};
 page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 assert.equal(called,1,'signed-in navigation invokes Home synchronously');
 await f.flush();assert(f.Home.root?.isConnected);
});

test('viewshow drains pending readiness immediately when sign-in finishes between polls',async t=>{
 const f=await runtime(t,{home:true,initialUser:null}),page=f.document.getElementById('indexPage');
 let calls=0;const show=f.Home.show;f.Home.show=function(target){calls++;return show.call(this,target);};
 f.setUser('viewer');page.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 assert.equal(calls,1,'Home starts synchronously without waiting for the next poll');
 await f.flush();assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
 await f.advance(250);await f.flush();
 assert.equal(calls,1,'the canceled poll does not repeat the callbacks');
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);
});
