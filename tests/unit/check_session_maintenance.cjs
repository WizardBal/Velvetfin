'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime:baseRuntime}=require('../../tools/dom_runtime.cjs');
// Exercise the production interval's actual requested cadence in this suite;
// other ownership fixtures retain their independently controlled monitor.
const runtime=(t,options={})=>baseRuntime(t,{...options,intervalClock:true});
const gate=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};};
function dispatch(f,target,type){target.dispatchEvent(new f.w.Event(type,{bubbles:true}));}
function showDetails(f,id){
 const page=f.document.querySelector('#itemDetailPage');
 f.w.history.replaceState(null,'','#/details?id='+encodeURIComponent(id));
 page.dispatchEvent(new f.w.CustomEvent('viewbeforeshow',{bubbles:true,detail:{params:{id}}}));
}
function hidden(f,value){Object.defineProperty(f.document,'hidden',{configurable:true,value});dispatch(f,f.document,'visibilitychange');}
function emitter(){
 const owners=new Map();
 function list(owner,name){if(!owners.has(owner))owners.set(owner,new Map());const types=owners.get(owner);if(!types.has(name))types.set(name,new Set());return types.get(name);}
 return {on(owner,name,fn){list(owner,name).add(fn);},off(owner,name,fn){list(owner,name).delete(fn);},emit(owner,name,...args){for(const fn of [...list(owner,name)])fn({type:name},...args);},count(owner,name){return list(owner,name).size;}};
}
function nativeEvents(w){const events=emitter();w.Events=events;w.connectionManager={currentApiClient:()=>w.ApiClient};return events;}

test('M-2 runtime scope reads the live native client with its original receiver and user value',async t=>{
 const f=await runtime(t),nativeUser={Id:'replacement-user'},receivers=[];
 const replacement={getCurrentUserId(){receivers.push(this);return nativeUser;},serverId(){return 'replacement-server';}};
 assert.equal(f.Data.scope().client,f.client);
 f.w.ApiClient=replacement;
 const live=f.Data.scope();
 assert.equal(live.client,replacement);assert.equal(live.uid,nativeUser);
 assert.equal(live.server,'replacement-server');assert.deepEqual(receivers,[replacement]);
 for(const nativeValue of [undefined,null,'',0]){
  replacement.getCurrentUserId=()=>nativeValue;
  assert.equal(f.Data.scope().uid,nativeValue,'the native result is preserved when the method exists');
 }
 delete replacement.getCurrentUserId;
 assert.equal(f.Data.scope().uid,null,'an exposed client without a user reader has no current user');
 f.w.ApiClient=null;
 const empty=f.Data.scope();
 assert.equal(empty.uid,null);assert.equal(empty.client,null);assert.equal(empty.server,null);
 delete f.w.ApiClient;
 const absent=f.Data.scope();
 assert.equal(absent.uid,null);assert.equal(absent.client,undefined);assert.equal(absent.server,null);
});

test('M-2 the public runtime uses the live owners and forwards Browse keys unchanged',async t=>{
 const f=await runtime(t),surface=f.w.Velvetfin,calls=[];
 assert.equal(surface.config,f.CFG);assert.equal(surface.prefs,f.Prefs);
 f.Customize.show=function(...args){calls.push(['customize',this,args]);return Promise.resolve();};
 f.Home.refreshAll=function(...args){calls.push(['refresh',this,args]);};
 f.Browse.open=function(...args){calls.push(['browse',this,args]);};
 const {customize,refresh,browse}=surface;
 const key=' Service:Example+Name / q?= ';
 assert.equal(customize(),undefined);assert.equal(refresh(),undefined);assert.equal(browse(key),undefined);
 assert.deepEqual(calls,[['customize',f.Customize,[]],['refresh',f.Home,[]],['browse',f.Browse,[key]]]);
});

test('L-28 fallback runs twelve times per minute, a fivefold reduction from the one-second monitor',async t=>{
 const f=await runtime(t),records=[...f.intervalSchedules.values()];assert.equal(records.length,1);const timer=records[0];
 assert.equal(timer.delay,5000);await f.advance(4999);assert.equal(timer.ticks,0);
 await f.advance(1);assert.equal(timer.ticks,1);await f.advance(55000);assert.equal(timer.ticks,12);
 assert.equal(60/timer.ticks,5);assert.equal(f.intervalSchedules.size,1);
});

for(const [kind,type] of [['user','viewbeforeshow'],['user','viewbeforehide'],['user','viewshow'],['user','hashchange'],['user','popstate'],['signout','viewbeforeshow'],['client','viewbeforeshow'],['server','viewbeforeshow']])test('L-28 '+type+' immediately reconciles '+kind+' before fallback',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false}),root=f.Home.root,hero=f.Home.hero;
 if(kind==='signout')f.setUser(null);else if(kind==='user')f.setUser('other');else if(kind==='client')f.w.ApiClient={...f.client};else f.client.serverId=()=> 'other-server';
 dispatch(f,type.startsWith('view')?root.closest('#indexPage'):f.w,type);
 assert(!root.isConnected);assert(hero.destroyed);assert.equal(root._mqHome,undefined);
 assert.equal([...f.intervalSchedules.values()][0].ticks,0,'lifecycle handling cannot wait for a timer');await f.flush();
 if(kind==='signout')assert.equal(f.Home.root,null);else {assert(f.Home.root?.isConnected);assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));}
});

test('L-28 silent router-only URL replacement closes See all on the five-second fallback',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();assert(f.Browse.isOpen());
 f.w.history.replaceState({},'','#/home');await f.advance(4999);assert(f.Browse.isOpen());
 await f.advance(1);await f.flush();assert.equal(f.Browse.node,null);assert(!f.Home.root.classList.contains('is-browsing'));
});

test('L-28 hidden pages stop fallback ticks and resume reconciles identity and URL synchronously',async t=>{
 const f=await runtime(t,{home:true}),root=f.Home.root,oldTimer=[...f.intervalSchedules.values()][0];
 f.Browse.open('latestMovies');await f.flush();hidden(f,true);assert.equal(f.intervalSchedules.size,0);
 f.setUser('other');f.w.history.replaceState({},'','#/home');await f.advance(60000);
 assert.equal(oldTimer.ticks,0);hidden(f,false);assert(!root.isConnected);assert.equal(f.Browse.node,null);
 assert.equal(f.intervalSchedules.size,1);const timer=[...f.intervalSchedules.values()][0];assert.equal(timer.ticks,0);
 await f.flush();assert(f.Home.root?.isConnected);assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
 await f.advance(5000);assert.equal(timer.ticks,1);hidden(f,false);assert.equal(f.intervalSchedules.size,1,'duplicate visible events cannot add timers');
});

test('M-4 a hidden document cannot start fallback work or run a pending callback',async t=>{
 const f=await runtime(t,{home:true,beforeRun:w=>{Object.defineProperty(w.document,'hidden',{configurable:true,value:true});}});
 assert.equal(f.intervalSchedules.size,0,'a document loaded in the background has no interval');
 hidden(f,false);await f.flush();f.Browse.open('latestMovies');await f.flush();assert(f.Browse.isOpen());
 const timer=[...f.intervalSchedules.values()][0];
 Object.defineProperty(f.document,'hidden',{configurable:true,value:true});
 f.w.history.replaceState({},'','#/home');await f.advance(5000);await f.flush();
 assert.equal(timer.ticks,1,'the pending interval actually fired');
 assert(f.Browse.isOpen(),'a pending callback must check visibility even before the event arrives');
 hidden(f,true);assert.equal(f.intervalSchedules.size,0);
 hidden(f,false);assert(!f.Browse.isOpen(),'returning reconciles synchronously');
});

test('M-4 a tick from before hiding cannot reconcile a resumed page early',async t=>{
 const f=await runtime(t,{home:true}),retired=[...f.intervalSchedules.values()][0];
 hidden(f,true);hidden(f,false);await f.flush();
 f.Browse.open('latestMovies');await f.flush();assert(f.Browse.isOpen());
 f.w.history.replaceState({},'','#/home');
 retired.fn();await f.flush();
 assert(f.Browse.isOpen(),'a dequeued tick from the retired interval must not close the current feed');
 await f.advance(4999);assert(f.Browse.isOpen());
 await f.advance(1);await f.flush();assert(!f.Browse.isOpen(),'the current interval still reconciles at five seconds');
});

test('L-28 account change discards all saved Home owners and their lazy work on an event',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false}),a=f.Home.root,heroA=f.Home.hero;
 a.closest('#indexPage').classList.add('hide');const page=f.el('div',{id:'indexPage',class:'page'}),tab=f.el('div',{id:'homeTab'});page.append(tab);f.document.body.append(page);
 await f.Home.show(page);await f.flush();const b=f.Home.root,heroB=f.Home.hero,io=f.Lazy.io,rows=[...f.Lazy.pending.keys()];
 f.setUser(null);dispatch(f,f.w,'hashchange');assert(!a.isConnected&&!b.isConnected);assert(heroA.destroyed&&heroB.destroyed);
 assert.equal(f.Home.roots.size,0);assert.equal(f.Lazy.pending.size,0);assert.equal(f.CardImages.pending.size,0);
 for(const row of rows)io.fn([{target:row,isIntersecting:true}],io);await f.flush();assert.equal(f.Home.root,null);
});

test('L-28 late preferences cannot remount after event-driven signout',async t=>{
 const f=await runtime(t,{home:true}),pending=gate();f.Prefs.load=()=>pending.promise;
 f.setUser('other');dispatch(f,f.w,'popstate');f.setUser(null);dispatch(f,f.w,'hashchange');
 pending.resolve();await f.flush();assert.equal(f.Home.root,null);assert.equal(f.document.querySelectorAll('.mqh-root').length,0);
});

test('M-4 native account events retire an old Home remount even when the same account returns',async t=>{
 let events;const f=await runtime(t,{home:true,beforeRun:w=>{events=nativeEvents(w);}});
 const manager=f.w.connectionManager,reads=[],remounts=[];
 const load=f.Prefs.load;
 f.Prefs.load=()=>{const pending=gate();reads.push(pending);return pending.promise;};
 const show=f.Home.show;
 f.Home.show=function(page){remounts.push(f.Data.scope().uid);return show.call(this,page);};
 const signIn=user=>{f.setUser(user);events.emit(manager,'localusersignedin');};
 signIn('account-a');signIn('account-b');signIn('account-a');signIn('account-a');
 assert.equal(reads.length,3,'duplicate native sign-in keeps the current preference read');
 reads[0].resolve();reads[1].resolve();await f.flush();
 assert.deepEqual(remounts,[],'prior sessions cannot restore Home even after the actor tuple returns');
 assert.equal(f.Home.root,null);
 f.Prefs.load=load;
 reads[2].resolve();await f.flush();
 assert.deepEqual(remounts,['account-a'],'the current read can restore Home after a duplicate event');
 assert(f.Home.root?.isConnected);
});

test('L-28 duplicate events retain the current Home hero and do not restart preferences',async t=>{
 const f=await runtime(t,{home:true}),root=f.Home.root,hero=f.Home.hero;let reads=0;f.Prefs.load=async()=>{reads++;};
 for(let i=0;i<5;i++){dispatch(f,f.w,'hashchange');dispatch(f,f.w,'popstate');dispatch(f,root.closest('#indexPage'),'viewbeforeshow');}
 await f.flush();assert.equal(f.Home.root,root);assert.equal(f.Home.hero,hero);assert(!hero.destroyed);assert.equal(reads,0);
});

test('L-28 optional exposed authentication emitter handles signout and rebinds client listeners',async t=>{
 let events;const f=await runtime(t,{home:true,beforeRun:w=>{events=nativeEvents(w);}}),manager=f.w.connectionManager,old=f.Home.root;
 assert.equal(events.count(manager,'localusersignedout'),1);assert.equal(events.count(f.client,'serveraddresschanged'),1);
 f.setUser(null);events.emit(manager,'localusersignedout');assert(!old.isConnected);assert.equal(f.Home.root,null);
 f.setUser('other');const replacement={...f.client};f.w.ApiClient=replacement;events.emit(manager,'localusersignedin');await f.flush();
 assert(f.Home.root?.isConnected);assert.equal(events.count(f.client,'serveraddresschanged'),0);assert.equal(events.count(replacement,'serveraddresschanged'),1);
 const root=f.Home.root;events.emit(f.client,'serveraddresschanged');events.emit(manager,'localusersignedout',{serverId:'retired'});await f.flush();
 assert.equal(f.Home.root,root,'a delayed notification must use live identity');assert(f.Data.sessionLifetime.isActive(root._mqActor));
});

test('M-4 an observed replacement client fences its reads until the same account has fresh credentials',async t=>{
 const f=await runtime(t),reply=gate(),calls=[];
 let token='outgoing-token';
 const original=function(...args){calls.push([this,args]);return reply.promise;};
 const first={...f.client,logout:original,accessToken:()=>token};
 f.w.ApiClient=first;
 await f.Data.query({Limit:1});
 const firstWrapper=first.logout;
 assert.notEqual(firstWrapper,original,'the first Velvetfin request observes a late client without polling');
 const override=()=>Promise.resolve();
 first.logout=override;
 const client={...first,logout:firstWrapper};
 f.w.ApiClient=client;
 await f.Data.query({Limit:1});
 assert.equal(first.logout,override,'replacing the client must preserve a later override');
 assert.equal(firstWrapper.call(first,'obsolete'),reply.promise);
 assert.equal(f.Data.scope().uid,'viewer','a retained wrapper cannot retire the replacement client');

 const before=f.requests.filter(request=>request.route==='Items').length;
 const marker={intent:'native logout'};
 assert.equal(client.logout(marker),reply.promise);
 assert.deepEqual(calls,[[first,['obsolete']],[client,[marker]]]);
 assert.equal(client.getCurrentUserId(),'viewer','native identity stays visible while its request is pending');
 assert.equal(f.Data.scope().uid,null);
 await assert.rejects(f.Data.query({Limit:1}),{name:'StaleSessionError'});
 assert.equal(f.requests.filter(request=>request.route==='Items').length,before,'an unfenced caller cannot dispatch on the retiring client');

 token='reauthenticated-token';
 assert.equal(f.Data.scope().uid,'viewer','fresh credentials supersede the fence even without observing a null native user');
 assert((await f.Data.query({Limit:1})).length>0);
 assert.equal(f.requests.filter(request=>request.route==='Items').length,before+1);
 reply.resolve();

 const inherited=Object.assign(Object.create({logout:original}),f.client);
 f.w.ApiClient=inherited;
 f.Data.scope();
 assert.equal(client.logout,firstWrapper,'the replaced client gets its exact original property back');
 assert(Object.hasOwn(inherited,'logout'),'the native prototype is not modified');
 f.w.ApiClient=f.client;
 f.Data.scope();
 assert.equal(inherited.logout,original);
 assert(!Object.hasOwn(inherited,'logout'),'unbinding restores inherited method lookup');
});

test('M-4 a synchronous native logout error restores the current session immediately',async t=>{
 const failure=new Error('native logout did not start');
 let calls=0;
 const f=await runtime(t,{home:true,beforeRun(_w,client){client.logout=()=>{calls++;throw failure;};}});
 const first=f.Home.root;
 assert.throws(()=>f.client.logout(),error=>error===failure);
 assert.equal(calls,1);
 assert.equal(f.Data.scope().uid,'viewer');
 assert.equal(first.isConnected,false);
 await f.flush();
 assert(f.Home.root?.isConnected,'the active session can restore its Home after the native failure');
 assert.equal([...f.intervalSchedules.values()][0].ticks,0,'recovery does not wait for the fallback poll');
});

test('T-RACE-9 a duplicate native logout failure leaves the first logout fenced',async t=>{
 const reply=gate(),first={intent:'sign out'},duplicate={intent:'duplicate sign out'},calls=[];
 const failure=new Error('native logout is already in progress');
 const original=function(action){
  calls.push([this,action]);
  if(action===duplicate)throw failure;
  return reply.promise;
 };
 const f=await runtime(t,{home:true,beforeRun(_w,client){
  client.logout=original;
  client.accessToken=()=> 'outgoing-token';
 }});
 const root=f.Home.root,items=()=>f.requests.filter(request=>request.route==='Items').length,before=items();
 assert(root?.isConnected);
 assert.notEqual(f.client.logout,original);
 try{
  assert.equal(f.client.logout(first),reply.promise);
  assert.equal(root.isConnected,false);
  assert.equal(f.client.getCurrentUserId(),'viewer');
  assert.equal(f.Data.scope().uid,null);

  assert.throws(()=>f.client.logout(duplicate),error=>error===failure);
  assert.deepEqual(calls,[[f.client,first],[f.client,duplicate]]);
  assert.equal(f.Data.scope().uid,null,'only the first call owns the pending sign-out');
  await assert.rejects(f.Data.query({Limit:1}),{name:'StaleSessionError'});
  await f.flush();
  assert.equal(items(),before,'duplicate logout cannot reopen the outgoing transport');
  assert.equal(f.Home.root,null);
 }finally{
  f.setUser(null);
  reply.resolve();
 }
});

test('T-RACE-9 a failing credential snapshot still delegates native logout',async t=>{
 const reply=gate(),failure=new Error('native credential reader unavailable'),calls=[],diagnostics=[];
 const original=function(...args){calls.push([this,args]);return reply.promise;};
 const f=await runtime(t,{home:true,beforeRun(_w,client){client.logout=original;}});
 const marker={intent:'sign out'},root=f.Home.root;
 assert(root?.isConnected);
 assert.notEqual(f.client.logout,original);
 f.client.accessToken=()=>{throw failure;};
 f.w.console.debug=(...args)=>diagnostics.push(args);
 try{
  assert.equal(f.client.logout(marker),reply.promise);
  assert.deepEqual(calls,[[f.client,[marker]]]);
  assert(diagnostics.some(([message,error])=>message==='[Velvetfin] could not retire the current session before logout'&&error===failure));
  assert.equal(f.Data.scope().uid,'viewer','a failed snapshot leaves no partial retirement');

  f.setUser(null);
  dispatch(f,f.w,'hashchange');
  assert.equal(root.isConnected,false,'the eventual native identity change still retires Home');
  assert.equal(f.Data.scope().uid,null);
 }finally{
  f.setUser(null);
  reply.resolve();
 }
});

test('T-RACE-9 a read-only native logout leaves the replacement client usable',async t=>{
 const reply=gate(),calls=[],diagnostics=[];
 const f=await runtime(t),client={...f.client};
 const original=function(...args){calls.push([this,args]);return reply.promise;};
 Object.defineProperty(client,'logout',{value:original,writable:false});
 f.w.console.debug=(...args)=>diagnostics.push(args);
 f.w.ApiClient=client;
 try{
  const actor=f.Data.scope();
  assert.equal(actor.client,client);
  assert.equal(actor.uid,'viewer');
  assert((await f.Data.query({Limit:1})).length>0);
  assert(diagnostics.some(([message,error])=>message==='[Velvetfin] native logout observation unavailable'&&error?.name==='TypeError'));
  assert.equal(client.logout,original);
  assert.equal(Object.getOwnPropertyDescriptor(client,'logout').writable,false);

  const marker={intent:'sign out'};
  assert.equal(client.logout(marker),reply.promise);
  assert.deepEqual(calls,[[client,[marker]]]);
 }finally{
  reply.resolve();
 }
});

test('M-4 native logout still runs if Velvetfin cannot finish its session cleanup',async t=>{
 const reply=gate();
 const f=await runtime(t,{beforeRun(_w,client){client.logout=()=>reply.promise;}});
 const destroy=f.Home.destroyAll;
 f.Home.destroyAll=()=>{throw new Error('session cleanup failed');};
 try{
  assert.equal(f.client.logout(),reply.promise);
  assert.equal(f.Data.scope().uid,null,'the retiring client remains fenced');
 }finally{
  f.Home.destroyAll=destroy;
  f.setUser(null);
  reply.resolve();
 }
});

test('L-28 missing internal connection manager uses fallback and does not invent DOM authentication events',async t=>{
 let events;const f=await runtime(t,{home:true,beforeRun:w=>{events=emitter();w.Events=events;}}),old=f.Home.root;
 assert.equal(events.count(f.client,'localusersignedout'),0);assert.equal(events.count(f.client,'serveraddresschanged'),1);
 f.setUser(null);dispatch(f,f.document,'localusersignedout');assert(old.isConnected);
 await f.advance(5000);assert(!old.isConnected);assert.equal(f.Home.root,null);
});

test('L-28 late-exposed manager is discovered once without accumulating subscriptions',async t=>{
 let events;const f=await runtime(t,{beforeRun:w=>{events=emitter();w.Events=events;}});
 const manager={currentApiClient:()=>f.w.ApiClient};f.w.connectionManager=manager;
 await f.advance(15000);assert.equal(events.count(manager,'localusersignedin'),1);assert.equal(events.count(manager,'connected'),1);
 f.w.connectionManager=null;dispatch(f,f.w,'popstate');assert.equal(events.count(manager,'localusersignedin'),0);
});

test('M-2 native session accessors keep live emitter identity and connection manager fallback',async t=>{
 const lower={currentApiClient(){}},upper={currentApiClient(){}},calls=[];
 const watch=()=>{const events=emitter(),on=events.on,off=events.off;
  events.on=function(...args){calls.push([this,'on',args[0],args[1]]);return on.apply(this,args);};
  events.off=function(...args){calls.push([this,'off',args[0],args[1]]);return off.apply(this,args);};
  return events;
 };
 const first=watch(),next=watch();
 const f=await runtime(t,{beforeRun(w){w.Events=first;w.connectionManager=lower;w.ConnectionManager=upper;}});
 assert.equal(first.count(lower,'localusersignedin'),1);assert.equal(first.count(upper,'localusersignedin'),0);
 calls.length=0;f.w.connectionManager=null;f.w.Events=next;dispatch(f,f.w,'popstate');
 const names=['localusersignedin','localusersignedout','connected','apiclientcreated'];
 assert.deepEqual(calls,[
  [first,'off',f.client,'serveraddresschanged'],...names.map(name=>[first,'off',lower,name]),
  [next,'on',f.client,'serveraddresschanged'],...names.map(name=>[next,'on',upper,name])
 ]);
 assert.equal(first.count(lower,'localusersignedin'),0);assert.equal(next.count(upper,'localusersignedin'),1);
 calls.length=0;dispatch(f,f.w,'popstate');assert.deepEqual(calls,[],'unchanged live globals do not rebind');
 f.w.connectionManager=false;dispatch(f,f.w,'popstate');
 assert.deepEqual(calls,[],'a falsy lowercase property keeps the uppercase manager');
 delete f.w.connectionManager;f.w.ConnectionManager=null;dispatch(f,f.w,'popstate');
 assert.equal(next.count(upper,'localusersignedin'),0);assert.equal(next.count(f.client,'serveraddresschanged'),1);
});

test('L-28 session reconciliation enhances a replacement client before its native item consumer',async t=>{
 const f=await runtime(t),order=[],item={Id:'replacement-item',Type:'Movie',UserData:{IsFavorite:false}};let reads=0,receiver;
 const replacement={...f.client,getItem:function(uid,id){reads++;receiver=this;assert.equal(uid,'viewer');assert.equal(id,item.Id);return Promise.resolve(item);}};
 f.Details.apply=value=>{assert.equal(value,item);order.push('enhancement');};f.w.ApiClient=replacement;
 const original=replacement.getItem;
 dispatch(f,f.w,'popstate');assert.notEqual(replacement.getItem,original,'reconciliation observes the replacement before Details prepares');
 showDetails(f,item.Id);
 const result=await replacement.getItem('viewer',item.Id).then(value=>{order.push('native consumer');return value;});
 await f.flush(); // Settle the independent account preferences reload before closing jsdom.
 assert.equal(result,item);assert.equal(receiver,replacement);assert.equal(reads,1);assert.deepEqual(order,['enhancement','native consumer']);
});

test('L-28 copied replacement client receives its own wrapper and restores the retired client method',async t=>{
 let original;const f=await runtime(t,{beforeRun:(_w,client)=>{original=client.getItem;}}),oldWrapper=f.client.getItem;
 const replacement={...f.client};f.w.ApiClient=replacement;dispatch(f,f.w,'hashchange');
 assert.equal(f.client.getItem,original,'restore the exact native method on the retired client');assert.notEqual(replacement.getItem,oldWrapper);
 let paints=0;f.Details.apply=()=>{paints++;};showDetails(f,'movie0');await replacement.getItem('viewer','movie0');
 await f.flush();assert.equal(paints,1);
 f.w.ApiClient=f.client;dispatch(f,f.w,'popstate');assert.equal(replacement.getItem,original);
 showDetails(f,'movie0');await f.client.getItem('viewer','movie0');await f.flush();assert.equal(paints,2,'returning to a previous client installs one live enhancement');
});

test('L-28 repeated reconciliation and prepare hooks do not stack native item wrappers',async t=>{
 const f=await runtime(t),wrapper=f.client.getItem;let paints=0;f.Details.apply=()=>{paints++;};
 for(let i=0;i<5;i++){dispatch(f,f.w,'hashchange');f.Details.watchClient();}
 await f.advance(15000);assert.equal(f.client.getItem,wrapper);showDetails(f,'movie0');assert.equal(f.client.getItem,wrapper);
 await f.client.getItem('viewer','movie0');assert.equal(paints,1);
});

test('L-28 retiring a client preserves a replacement method installed by another extension',async t=>{
 const f=await runtime(t),owned=f.client.getItem;let delegated=0,paints=0;
 const external=function(){delegated++;return owned.apply(this,arguments);};f.client.getItem=external;
 const replacement={...f.client,getItem:async()=>({Id:'new-item',UserData:{}})};f.w.ApiClient=replacement;dispatch(f,f.w,'popstate');
 assert.equal(f.client.getItem,external,'do not overwrite a method no longer owned by Velvetfin');
 f.w.ApiClient=f.client;dispatch(f,f.w,'hashchange');assert.notEqual(f.client.getItem,external);f.Details.apply=()=>{paints++;};
 showDetails(f,'movie0');await f.client.getItem('viewer','movie0');await f.flush();assert.equal(delegated,1);assert.equal(paints,1,'retired inner wrappers cannot also enhance the result');
});

test('L-28 an old pending item response cannot enhance the replacement client details',async t=>{
 const pending=gate();const f=await runtime(t,{beforeRun:(_w,client)=>{client.getItem=()=>pending.promise;}});let paints=0;f.Details.apply=()=>{paints++;};
 showDetails(f,'old-item');const old=f.client.getItem('viewer','old-item');
 const replacement={...f.client,getItem:async()=>({Id:'new-item',UserData:{}})},original=replacement.getItem;
 f.w.ApiClient=replacement;dispatch(f,f.w,'hashchange');assert.notEqual(replacement.getItem,original);showDetails(f,'new-item');
 const oldItem={Id:'old-item',UserData:{}};pending.resolve(oldItem);assert.equal(await old,oldItem);assert.equal(paints,0);
 await replacement.getItem('viewer','new-item');await f.flush();assert.equal(paints,1);
});

test('L-28 temporary absence of an API client restores the owned native method and later reattaches once',async t=>{
 let original;const f=await runtime(t,{beforeRun:(_w,client)=>{original=client.getItem;}});f.w.ApiClient=null;dispatch(f,f.w,'popstate');
 assert.equal(f.client.getItem,original);f.w.ApiClient=f.client;dispatch(f,f.w,'hashchange');
 assert.notEqual(f.client.getItem,original,'reconciliation restores observation before Details prepares');
 let paints=0;f.Details.apply=()=>{paints++;};showDetails(f,'movie0');await f.client.getItem('viewer','movie0');await f.flush();assert.equal(paints,1);
});

test('L-28 a stateful emitter replaying connected during rebinding cannot reenter maintenance',async t=>{
 let oldEvents;const f=await runtime(t,{home:true,beforeRun:w=>{oldEvents=nativeEvents(w);}});
 const manager=f.w.connectionManager,oldRoot=f.Home.root,replacement={...f.client},nextEvents=emitter();
 let replays=0,reconciliations=0;
 const listen=nextEvents.on.bind(nextEvents);
 // An exposed emitter may synchronously deliver its current connection state
 // while its listener is registered. Exercise that public callback boundary.
 nextEvents.on=(owner,name,fn)=>{listen(owner,name,fn);if(owner===manager&&name==='connected'){replays++;fn({type:name});}};
 const watch=f.Details.watchClient;
 f.Details.watchClient=function(){reconciliations++;return watch.apply(this,arguments);};
 f.w.Events=nextEvents;f.w.ApiClient=replacement;f.setUser('other');
 dispatch(f,f.w,'popstate');
 assert.equal(replays,1);assert.equal(reconciliations,1,'nested connection notification cannot start a second reconciliation');
 assert(!oldRoot.isConnected);assert.equal(oldEvents.count(f.client,'serveraddresschanged'),0);
 for(const name of ['localusersignedin','localusersignedout','connected','apiclientcreated']){
  assert.equal(oldEvents.count(manager,name),0);assert.equal(nextEvents.count(manager,name),1);
 }
 assert.equal(nextEvents.count(replacement,'serveraddresschanged'),1);assert.equal(f.intervalSchedules.size,1);
 await f.flush();assert(f.Home.root?.isConnected);assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
 const root=f.Home.root;nextEvents.emit(manager,'connected');await f.flush();
 assert.equal(reconciliations,2,'the reentrancy guard is released after the outer event');assert.equal(f.Home.root,root);
});

test('L-28 removing and restoring the emitter detaches all owned listeners without losing fallback maintenance',async t=>{
 let events;const f=await runtime(t,{home:true,beforeRun:w=>{events=nativeEvents(w);}}),manager=f.w.connectionManager;
 f.w.Events=null;dispatch(f,f.w,'hashchange');
 assert.equal(events.count(f.client,'serveraddresschanged'),0);
 for(const name of ['localusersignedin','localusersignedout','connected','apiclientcreated'])assert.equal(events.count(manager,name),0);
 assert.equal(f.intervalSchedules.size,1);
 f.setUser(null);await f.advance(5000);assert.equal(f.Home.root,null,'fallback still reconciles signout with no emitter');
 f.w.Events=events;f.setUser('other');dispatch(f,f.w,'popstate');await f.flush();
 assert(f.Home.root?.isConnected);assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
 assert.equal(events.count(f.client,'serveraddresschanged'),1);
 for(const name of ['localusersignedin','localusersignedout','connected','apiclientcreated'])assert.equal(events.count(manager,name),1);
 assert.equal(f.intervalSchedules.size,1);
});

test('L-28 emitter failures leave other session notifications and the fallback working',async t=>{
 let oldEvents;
 const f=await runtime(t,{home:true,beforeRun:w=>{oldEvents=nativeEvents(w);}});
 const manager=f.w.connectionManager,nextEvents=emitter(),root=f.Home.root,errors=[];
 const remove=oldEvents.off.bind(oldEvents),add=nextEvents.on.bind(nextEvents);
 oldEvents.off=(owner,name,fn)=>{
  if(name==='serveraddresschanged')throw Error('retired client emitter unavailable');
  remove(owner,name,fn);
 };
 nextEvents.on=(owner,name,fn)=>{
  if(name==='connected')throw Error('connection event unavailable');
  add(owner,name,fn);
 };
 f.w.addEventListener('error',event=>{errors.push(event.error);event.preventDefault();});
 f.w.Events=nextEvents;
 dispatch(f,f.w,'popstate');
 assert.deepEqual(errors,[]);
 assert.equal(oldEvents.count(manager,'localusersignedout'),0);
 assert.equal(nextEvents.count(manager,'connected'),0);
 assert.equal(nextEvents.count(manager,'apiclientcreated'),1);
 assert.equal(nextEvents.count(manager,'localusersignedout'),1);
 assert.equal(f.intervalSchedules.size,1);

 f.setUser(null);
 nextEvents.emit(manager,'localusersignedout');
 assert.equal(f.Home.root,null);
 assert(!root.isConnected);
});
