'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {within}=require('../../tools/test_support.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const intersect=(f,node)=>f.Lazy.io.fn([{target:node,isIntersecting:true}],f.Lazy.io);

for(const surface of ['Home','Browse'])test('M-4 retiring '+surface+' releases its wait on shared genre discovery',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]},response:route=>route==='UserViews'?
  {Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]}:undefined});
 const page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),release=gate(),native=f.client.getJSON;
 f.Home.unmount(tab);f.Data.hero=async()=>[];f.Prefs.rowsOn=()=>surface==='Home'?['genres']:[];
 const method=surface==='Home'?'genreList':'genreId',lookup=f.Data[method];
 let reads=0,settled=false,result;
 f.client.getJSON=function(url){
  if(new URL(url).pathname!=='/Genres')return native.call(this,url);
  reads++;entered.resolve();return release.promise.then(()=>({Items:[{Id:'drama',Name:'Drama',ChildCount:10}],TotalRecordCount:1}));
 };
 f.Data[method]=function(...args){
  const pending=lookup.apply(this,args);
  if(!settled)void pending.then(()=>{settled=true;},error=>{settled=true;result=error.name;});
  return pending;
 };
 try{
  await f.Home.show(page);
  if(surface==='Browse')f.Browse.open('genre:Drama');
  await within(entered.promise,10000,'Waiting for shared native genre discovery');
  const active=surface==='Home'?lookup.call(f.Data):f.Data.genreList();
  if(surface==='Home')f.Home.unmount(tab);else f.Browse.detach();
  await f.flush();const settledBeforeMetadata=settled;
  release.resolve();
  assert.deepEqual(Array.from(await active),['Drama'],'the same in-flight discovery remains usable');
  await f.flush();assert.equal(reads,1,'the active consumer shares the original native request');
  assert.equal(settledBeforeMetadata,true,'the retired view releases its wait before the shared request finishes');
  assert.equal(result,'StaleSessionError');
 }finally{release.resolve();}
});

test('M-4 retiring Home does not stamp a late genre row response',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]},response:route=>route==='UserViews'?
  {Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]}:undefined});
 const page=f.document.querySelector('#indexPage'),tab=page.querySelector('#homeTab');
 const entered=gate(),release=gate(),native=f.client.getJSON;
 const stale={Id:'retired-genre-title',Name:'Retired genre title',Type:'Movie'};
 f.Home.unmount(tab);f.Data.hero=async()=>[];f.Prefs.rowsOn=()=>['genres'];
 f.client.getJSON=function(url){
  const {pathname,searchParams}=new URL(url);
  if(pathname==='/Genres')return Promise.resolve({Items:[{Id:'drama',Name:'Drama',ChildCount:10}],TotalRecordCount:1});
  if(pathname==='/Items'&&searchParams.get('GenreIds')==='drama'){
   entered.resolve();return release.promise.then(()=>({Items:[stale]}));
  }
  return native.call(this,url);
 };
 try{
  await f.Home.show(page);await within(entered.promise,10000,'Waiting for the actual genre row request');
  f.Home.unmount(tab);release.resolve();await f.flush();
  assert.equal(typeof f.stateRequest(stale),'undefined','a retired genre row must not stamp the late result');
 }finally{release.resolve();}
});

test('offscreen genre metadata waits behind the leading row and starts when its placeholder intersects',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','genres','latestMovies']}}),lead=gate(),names=gate();
 f.Home.cache=null;let genreLists=0,latestCalls=0;
 f.Data.continueWatching=()=>lead.promise;
 f.Data.genreList=()=>{genreLists++;return names.promise;};
 f.Data.latest=async()=>{latestCalls++;return f.movies.slice(0,3);};
 await f.Home.render(f.Home.root);await f.flush();
 assert.equal(genreLists,0,'offscreen genre list must not fetch metadata during home construction');
 assert.equal(latestCalls,0);
 const placeholder=f.Home.root.querySelector('.mqh-slot .mqh-skel');
 assert(placeholder,'reserve a normal genre-band skeleton while metadata is deferred');
 assert.equal(placeholder.querySelectorAll('.mqh-card').length,8,'the placeholder should reserve a full genre row height');
 lead.resolve(f.movies.slice(0,3));await f.flush();
 assert.equal(genreLists,0,'settling the first row must not start the offscreen genre band while the hero is still loading');
 intersect(f,placeholder);await f.flush();assert.equal(genreLists,1);
 names.resolve(['Drama','Comedy']);await f.flush();
 const children=Array.from(f.Home.root.querySelectorAll('.mqh-slot .mqh-row.mqh-skel'));
 assert.deepEqual(children.map(node=>node.dataset.row),['genre:Drama','genre:Comedy']);
});

test('genreTooSmall skips only proven-small children and preserves the qualifying name order',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['genres']}}),calls=[];
 const choices=['Drama','Tiny','Mystery','Comedy'];f.Home.cache=null;f.Data.genreList=async()=>choices;
 f.Data.genreTooSmall=name=>{if(name==='Tiny')return true;if(name==='Mystery')throw Error('count unavailable');return false;};
 f.Data.genre=name=>{calls.push(name);return Promise.resolve(f.movies.slice(0,8));};
 await f.Home.render(f.Home.root);await f.flush();
 const children=Array.from(f.Home.root.querySelectorAll('.mqh-slot .mqh-row.mqh-skel'));
 assert.deepEqual(children.map(node=>node.dataset.row),['genre:Drama','genre:Mystery','genre:Comedy']);
 children.forEach(node=>intersect(f,node));await f.flush();
 assert.deepEqual(calls,['Drama','Mystery','Comedy']);
 assert.deepEqual(choices,['Drama','Tiny','Mystery','Comedy'],'home row pruning must preserve the complete genre choices');
});

test('only synchronous true prunes a genre; truthy, pending and missing evidence preserve its child',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['genres']}}),pending=gate();
 f.Home.cache=null;f.Data.genreList=async()=>['Tiny','Truthy','Pending','Unknown'];
 f.Data.genreTooSmall=name=>name==='Tiny'?true:name==='Truthy'?1:name==='Pending'?pending.promise:undefined;
 await f.Home.render(f.Home.root);await f.flush();
 assert.deepEqual(Array.from(f.Home.root.querySelectorAll('.mqh-slot .mqh-row'),node=>node.dataset.row),['genre:Truthy','genre:Pending','genre:Unknown']);
 pending.resolve(true);await f.flush();assert.equal(f.Home.root.querySelectorAll('.mqh-slot .mqh-row').length,3,'late non-contract evidence must not mutate the mounted band');
});

test('a wholly proven-small genre band avoids every child request and advances first-content startup',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['genres','latestMovies']}});let genreCalls=0,latestCalls=0;
 f.Home.cache=null;f.Data.genreList=async()=>['Tiny','Smaller'];f.Data.genreTooSmall=()=>true;f.Data.genre=async()=>{genreCalls++;return[];};f.Data.latest=async()=>{latestCalls++;return f.movies.slice(0,3);};
 await f.Home.render(f.Home.root);await f.flush();assert.equal(genreCalls,0);assert.equal(latestCalls,1);assert(!f.Home.root.querySelector('.mqh-slot'));assert.equal(f.Home.root.querySelectorAll('[data-row="latestMovies"] .mqh-card[data-id]').length,3);
});

test('repeated metadata intersections dispatch one request and wait for the preceding stage commit',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','genres']}}),lead=gate(),names=gate();let lists=0;
 f.Home.cache=null;f.Data.continueWatching=()=>lead.promise;f.Data.genreList=()=>{lists++;return names.promise;};
 await f.Home.render(f.Home.root);await f.flush();const band=f.Home.root.querySelector('.mqh-slot .mqh-skel');assert(band);
 intersect(f,band);intersect(f,band);await f.flush();assert.equal(lists,1);names.resolve(['Drama','Comedy']);await f.flush();
 assert(band.isConnected,'metadata must not replace staged skeleton geometry before the leading row settles');assert.equal(f.Home.root.querySelectorAll('.mqh-slot [data-row^="genre:"]').length,0);
 lead.resolve(f.movies.slice(0,3));await f.flush();assert(!band.isConnected);assert.deepEqual(Array.from(f.Home.root.querySelectorAll('.mqh-slot .mqh-row'),node=>node.dataset.row),['genre:Drama','genre:Comedy']);
});

test('empty genre metadata starts the next startup row and removes its band in the ordered content commit',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['genres','latestMovies']}}),latest=gate();
 f.Home.cache=null;let latestCalls=0;f.Data.genreList=async()=>[];f.Data.latest=()=>{latestCalls++;return latest.promise;};
 await f.Home.render(f.Home.root);await f.flush();
 assert.equal(latestCalls,1,'an empty leading band starts the next row without an intersection');
 assert(f.Home.root.querySelector('.mqh-slot .mqh-skel'),'keep reserved geometry until the next content is actually ready');
 latest.resolve(f.movies.slice(0,3));await f.flush();
 assert(!f.Home.root.querySelector('.mqh-slot'),'an empty band must leave the final content commit');
 assert.equal(f.Home.root.querySelectorAll('[data-row="latestMovies"] .mqh-card[data-id]').length,3);
});

test('genre loading falls back without IntersectionObserver and metadata errors can recover on render',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['genres','latestMovies']}});delete f.w.IntersectionObserver;f.Home.cache=null;
 let lists=0;f.Data.genreList=async()=>{if(++lists===1)throw Error('offline');return['Drama'];};
 f.Data.genre=async()=>f.movies.slice(0,8);f.Data.latest=async()=>f.movies.slice(0,3);
 await f.Home.render(f.Home.root);await f.flush();
 assert.equal(f.Lazy.io,null);assert.equal(lists,1);assert(f.Home.root.querySelector('.mqh-slot.mqh-load-error'));
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 assert.equal(lists,2);assert(f.Home.root.querySelector('[data-row="genre:Drama"] .mqh-card[data-id]'));
});

for(const stop of ['actor'])test('late genre metadata cannot mount after obsolete '+stop+' continuation',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','genres']}}),lead=gate(),names=gate();
 f.Home.cache=null;let calls=0;f.Data.continueWatching=()=>lead.promise;f.Data.genreList=()=>{calls++;return names.promise;};
 await f.Home.render(f.Home.root);await f.flush();
 const slot=f.Home.root.querySelector('.mqh-slot');assert(slot);
 lead.resolve(f.movies.slice(0,3));await f.flush();const placeholder=slot.querySelector('.mqh-skel');assert(placeholder);intersect(f,placeholder);await f.flush();assert.equal(calls,1);
 f.setUser('other');
 names.resolve(['Drama']);await f.flush();
 assert.equal(slot.querySelectorAll('.mqh-row[data-row^="genre:"]').length,0);
});
