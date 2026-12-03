const { within } = require('../../tools/test_support.cjs');
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));
const genre=(ChildCount,Id='drama',Name='Drama')=>({Id,Name,ChildCount});
const complete=Items=>({Items,StartIndex:0,TotalRecordCount:Items.length});
const gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};};
async function setup(t,responses,views){
 const parents=views||Object.keys(responses).map(Id=>({Id,Name:Id,CollectionType:'mixed'}));
 const f=await runtime(t,{response:(route,q)=>route==='UserViews'?{Items:parents}:route==='Genres'?responses[q.get('ParentId')]:undefined});
 await f.PrivateSettings.load();f.Data.items=async()=>[];
 await f.Data.genreList();return f;
}

test('VF-0333 genre counts request a complete bounded scoped list without changing names or same-day ranking',async t=>{
 const items=[genre(7),genre(20,'horror','Horror'),genre(1,'format','TV Movie'),genre(0,'empty','Empty')];
 const f=await setup(t,{one:complete(items),two:complete([genre(0),genre(2,'horror','Horror')])});
 const first=plain(await f.Data.genreList()),second=plain(await f.Data.genreList());
 assert.deepEqual(first,second);assert.equal(first[0],'Horror');assert.deepEqual([...first].sort(),['Drama','Empty','Horror']);
 assert.deepEqual(plain([...f.Data.genreIds]),[['Drama','drama'],['Horror','horror'],['TV Movie','format'],['Empty','empty']]);
 for(const r of f.requests.filter(r=>r.route==='Genres'))assert.deepEqual(r.query,{userId:'viewer',ParentId:r.query.ParentId,IncludeItemTypes:'Movie,Series',Recursive:'true',SortBy:'SortName',Fields:'ItemCounts',StartIndex:'0',Limit:'100000',EnableImages:'false',EnableTotalRecordCount:'true'});
 assert.equal(f.Data.genreTooSmall('Drama'),true);assert.equal(await f.Data.genreId('Drama'),'drama');
});

for(const [counts,expected]of [[[7],true],[[8],false],[[2,6],false],[[3,3],true],[[0,0],true],[[Number.MAX_SAFE_INTEGER,1],false]])test('VF-0333 scoped parent counts '+counts.join('+')+' preserve the eight-title threshold',async t=>{
 const responses=Object.fromEntries(counts.map((count,i)=>['parent'+i,complete([genre(count)])]));
 const f=await setup(t,responses);assert.equal(f.Data.genreTooSmall('Drama'),expected);
 if(counts.length>1)assert.equal(f.requests.filter(r=>r.route==='Genres').length,counts.length);
});

test('VF-0333 a genre absent from a complete parent contributes zero without dropping its browse entry',async t=>{
 const f=await setup(t,{one:complete([genre(7)]),two:complete([])});
 assert.equal(f.Data.genreTooSmall('Drama'),true);assert.equal(f.Data.genreTooSmall('unknown'),false);
 assert.equal(await f.Data.genreId('Drama'),'drama');
});

const invalid=[
 ['null genre',()=>complete([null])],
 ['missing total',()=>({Items:[genre(7)]})],
 ['partial page',()=>({Items:[genre(7)],TotalRecordCount:2})],['nonzero start',()=>({Items:[genre(7)],TotalRecordCount:1,StartIndex:1})],
 ['missing count',()=>complete([{Id:'drama',Name:'Drama'}])],['null count',()=>complete([genre(null)])],
 ['negative count',()=>complete([genre(-1)])],
 ['duplicate ID',()=>complete([genre(3),genre(3)])],
 ['empty ID',()=>complete([genre(7,'')])],['numeric ID',()=>complete([genre(7,23)])],
 ['empty name',()=>complete([genre(7,'drama','')])],['numeric name',()=>complete([genre(7,'drama',23)])],
 ['conflicting names',()=>complete([genre(2),genre(3,'drama','Comedy')])],
 ['conflicting name IDs',()=>complete([genre(2),genre(3,'other','Drama')])]
];
for(const [label,build]of invalid)test('VF-0333 '+label+' keeps the ordinary item query available',async t=>{
 const f=await setup(t,{one:build(),two:complete([genre(0)])});
 assert.equal(f.Data.genreTooSmall('Drama'),false);
});

test('VF-0333 a numeric string child count keeps the genre available without suppressing its row',async t=>{
 const f=await setup(t,{one:complete([genre('7')])}),requests=[];
 assert.equal(f.Data.genreTooSmall('Drama'),false);
 assert.equal(await f.Data.genreId('Drama'),'drama');
 f.Data.items=async query=>{requests.push(query);return [f.movies[0]];};
 assert.equal((await f.Data.genre('Drama'))[0],f.movies[0]);
 assert.deepEqual(requests.map(query=>query.GenreIds),['drama']);
});

for(const envelope of [null])test('VF-0333 malformed genre envelopes fail closed before any count proof is accepted '+JSON.stringify(envelope),async t=>{
 const f=await setup(t,{one:complete([genre(7)])});f.client.getJSON=async()=>envelope;
 await assert.rejects(f.Data.genreList(),/Invalid JSON response for Genres/);assert.equal(f.Data.genreTooSmall('Drama'),false);
});

test('VF-0333 one incomplete absent parent cannot prove a genre too small',async t=>{
 const f=await setup(t,{one:complete([genre(7)]),two:{Items:[]}});assert.equal(f.Data.genreTooSmall('Drama'),false);
});

test('VF-0333 a cross-parent ID/name conflict cannot suppress a qualifying genre',async t=>{
 const f=await setup(t,{one:complete([genre(2)]),two:complete([genre(6,'other','Drama')])});
 assert.equal(f.Data.genreTooSmall('Drama'),false);
});

test('VF-0333 counts preserve mixed, home-video and untyped visible libraries and exclude hidden-only genres',async t=>{
 const views=[{Id:'movie',CollectionType:'movies'},{Id:'mixed',CollectionType:'mixed'},{Id:'home',CollectionType:'homevideos'},{Id:'unknown'},{Id:'hidden',CollectionType:'movies'}];
 const responses={movie:complete([genre(2)]),mixed:complete([genre(2)]),home:complete([genre(2)]),unknown:complete([genre(2)]),hidden:complete([genre(1,'secret','Secret')])};
 const f=await setup(t,responses,views);f.Prefs.values.libsHidden=['hidden'];f.Visibility.ready=async()=>{};
 const names=plain(await f.Data.genreList());assert(!names.includes('Secret'));assert.equal(f.Data.genreTooSmall('Drama'),false);
 const parents=f.requests.filter(r=>r.route==='Genres').slice(-4).map(r=>r.query.ParentId);assert.deepEqual(parents,['movie','mixed','home','unknown']);
});

for(const change of ['user','hidden','viewsAt','viewId','expired','settings','unknown'])test('VF-0333 '+change+' invalidates a previously small scoped count',async t=>{
 const f=await setup(t,{one:complete([genre(7)])});assert.equal(f.Data.genreTooSmall('Drama'),true);
 if(change==='user')f.setUser('other');
 else if(change==='hidden')f.Prefs.values.libsHidden=['one'];
 else if(change==='viewsAt')f.Visibility.viewsAt--;
 else if(change==='viewId')f.Visibility.views[0].Id='replacement';
 else if(change==='expired')await f.advance(300000);
 else if(change==='settings')f.Prefs.values.libsHidden=null,f.PrivateSettings.defaultHidden=null;
 else f.Visibility.unknown.add('*');
 assert.equal(f.Data.genreTooSmall('Drama'),false);
});

test('VF-0333 an ID map changed independently cannot inherit another genre count',async t=>{
 const f=await setup(t,{one:complete([genre(7)])});f.Data.genreIds.set('Drama','replacement');assert.equal(f.Data.genreTooSmall('Drama'),false);
});

for(const change of ['hidden','viewsAt','user','client'])test('VF-0333 '+change+' during metadata reads cannot replace a newer genre map',async t=>{
 const f=await setup(t,{one:complete([genre(7)])}),held=gate(),entered=gate();
 const prior=f.Data.genreIds;f.client.getJSON=async()=>{entered.resolve();return held.promise;};
 const pending=f.Data.genreList();await within(entered.promise, 10000, 'Waiting for entered.promise in check_genre_budget.cjs');
 if(change==='hidden')f.Prefs.values.libsHidden=['one'];
 else if(change==='viewsAt')f.Visibility.viewsAt--;
 else if(change==='user')f.setUser('other');
 else if(change==='client')f.w.ApiClient={...f.client};
 held.resolve(complete([genre(0,'stale','Stale')]));if(['user','client'].includes(change))assert.deepEqual(plain(await pending),[]);else await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.equal(f.Data.genreIds,prior);
 assert.equal(f.Data.genreTooSmall('Drama'),false);
});

test('VF-0333 hidden-library changes during visible-parent selection stop old metadata dispatch',async t=>{
 const f=await setup(t,{one:complete([genre(7)])}),held=gate();let enter;
 const entered=new Promise(done=>enter=done);f.Visibility.visibleLibsFor=()=>{enter();return held.promise;};
 const before=f.requests.filter(r=>r.route==='Genres').length,pending=f.Data.genreList();await within(entered, 10000, 'Waiting for entered in check_genre_budget.cjs');
 f.Prefs.values.libsHidden=['one'];held.resolve([{Id:'one'}]);assert.deepEqual(plain(await pending),[]);
 assert.equal(f.requests.filter(r=>r.route==='Genres').length,before);
});

test('VF-0333 concurrent same-actor metadata shares one complete request',async t=>{
 const f=await setup(t,{one:complete([genre(7)])}),held=gate(),entered=gate();let reads=0;
 const original=f.client.getJSON;f.client.getJSON=async url=>{if(new URL(url).pathname!=='/Genres')return original(url);if(++reads===1){entered.resolve();return held.promise;}return complete([genre(8,'new','New')]);};
 const first=f.Data.genreList();await within(entered.promise, 10000, 'Waiting for entered.promise in check_genre_budget.cjs');const second=f.Data.genreList();await f.flush();assert.equal(reads,1,'concurrent calls share the same provider read');
 held.resolve(complete([genre(8,'new','New')]));assert.deepEqual(plain(await first),['New']);assert.deepEqual(plain(await second),['New']);assert.equal(await f.Data.genreId('New'),'new');
});
test('a pending old-actor genre request cannot replace or clear its successor',async t=>{
 const f=await setup(t,{one:complete([genre(7)])}),held=gate(),entered=gate();let reads=0;
 const original=f.client.getJSON;f.client.getJSON=async url=>{if(new URL(url).pathname!=='/Genres')return original(url);if(++reads===1){entered.resolve();return held.promise;}return complete([genre(8,'new','New')]);};
 const old=f.Data.genreList();await within(entered.promise, 10000, 'Waiting for entered.promise in check_genre_budget.cjs');f.setUser('other');f.Prefs.values=f.Prefs.blank();f.Prefs.values.libsHidden=[];f.Prefs.loadedFor='other';f.Prefs.loadedScope=f.Prefs.scope();f.Prefs.unconfirmed=false;const current=f.Data.genreList();assert.deepEqual(plain(await current),['New']);held.resolve(complete([genre(1,'old','Old')]));assert.deepEqual(plain(await old),[]);assert.equal(await f.Data.genreId('New'),'new');assert.equal(reads,2);
});
for(const hold of ['visibility readiness','native metadata'])test('M-4 retiring a genre session releases '+hold,async t=>{
 const f=await setup(t,{one:complete([genre(7)])}),held=gate(),entered=gate();
 const stale=genre(0,'old','Old'),fresh=genre(8,'new','New');
 const ready=f.Visibility.ready,native=f.client.getJSON;
 let readiness=0,reads=0,result;
 if(hold==='visibility readiness')f.Visibility.ready=function(...args){
  if(++readiness===1){entered.resolve();return held.promise;}
  return ready.apply(this,args);
 };
 f.client.getJSON=function(url){
  if(new URL(url).pathname!=='/Genres')return native.call(this,url);
  if(++reads===1&&hold==='native metadata'){entered.resolve();return held.promise;}
  return Promise.resolve(complete([fresh]));
 };
 const retired=f.Data.genreList().then(names=>{result=plain(names);});
 try{
  await within(entered.promise,10000,'Waiting for the old genre discovery');
  f.setUser('next');
  f.w.dispatchEvent(new f.w.Event('popstate'));
  await f.flush();
  assert.deepEqual(result,[],'the retired caller settles before the old read returns');
  assert.deepEqual(plain(await f.Data.genreList()),['New']);
 }finally{
  held.resolve(complete([stale]));await retired;
 }
 await f.flush();
 assert.equal(reads,hold==='native metadata'?2:1);
 assert.deepEqual(Object.getOwnPropertySymbols(stale),[]);
 assert(!f.Data.genreIds.has('Old'));
 assert.equal(f.Data.genreIds.get('New'),'new');
});

test('a superseded same-actor genre read cannot replace newer metadata',async t=>{
 const f=await setup(t,{one:complete([genre(7)])}),held=gate(),entered=gate(),at=f.Visibility.viewsAt;let reads=0;const original=f.client.getJSON;
 f.client.getJSON=async url=>{if(new URL(url).pathname!=='/Genres')return original(url);if(++reads===1){entered.resolve();return held.promise;}return complete([genre(8,'new','New')]);};
 const old=f.Data.genreList();await within(entered.promise, 10000, 'Waiting for entered.promise in check_genre_budget.cjs');f.Visibility.viewsAt=at+1;const newer=f.Data.genreList();assert.deepEqual(plain(await newer),['New']);f.Visibility.viewsAt=at;held.resolve(complete([genre(0,'old','Old')]));assert.deepEqual(plain(await old),['Old']);assert.equal(f.Data.genreIds.get('New'),'new');assert(!f.Data.genreIds.has('Old'));
});
test('an older genre load finishing readiness cannot take ownership from its replacement',async t=>{
 const f=await setup(t,{one:complete([genre(7)])}),held=gate(),entered=gate(),at=f.Visibility.viewsAt;const ready=f.Visibility.ready;let calls=0;f.Visibility.ready=()=>++calls===1?(entered.resolve(),held.promise):ready.call(f.Visibility);
 const old=f.Data.genreList();await within(entered.promise, 10000, 'Waiting for entered.promise in check_genre_budget.cjs');f.Visibility.viewsAt=at+1;const newer=f.Data.genreList();await newer;f.Visibility.viewsAt=at;held.resolve();assert(Array.isArray(await old));assert.equal(f.Data.genresPending,null);
});

test('VF-0333 a direct Browse metadata lookup cannot empty a concurrent qualifying Home genre band',async t=>{
 const f=await setup(t,{one:complete([genre(8)])}),held=gate(),entered=gate();let reads=0;
 f.Data.genreIds.clear();f.Data.genresFor=null;f.Data.genreEvidence=null;f.Home.cache=null;
 f.Data.hero=async()=>[];f.Data.items=async params=>params.GenreIds==='drama'?f.movies.slice(0,8):[];
 f.Prefs.rowsOn=()=>['genres'];
 const original=f.client.getJSON;f.client.getJSON=url=>{
  if(new URL(url).pathname!=='/Genres')return original(url);
  if(++reads===1){entered.resolve();return held.promise;}return Promise.resolve(complete([genre(8)]));
 };
 const tab=f.document.createElement('div');f.document.body.append(tab);f.Home.mount(tab);await within(entered.promise, 10000, 'Waiting for entered.promise in check_genre_budget.cjs');
 const lookup=f.Data.genreId('Drama');await f.flush();assert.equal(reads,1);held.resolve(complete([genre(8)]));assert.equal(await lookup,'drama');await f.flush();
 assert.equal(f.Home.root.querySelectorAll('[data-row="genre:Drama"] .mqh-card[data-id]').length,8);
 assert.deepEqual(plain(f.Home.cache.rows.genreList),['Drama']);assert.equal(reads,1);
});

test('VF-0333 stale visibility refreshes genre IDs without treating absent counts as zero',async t=>{
 const f=await setup(t,{one:complete([genre(7)])});f.Visibility.views=[...f.Visibility.views];
 f.client.getJSON=async()=>complete([genre(7,'updated','Drama')]);assert.equal(await f.Data.genreId('Drama'),'updated');
 assert.equal(f.Data.genreTooSmall('Drama'),true);
});

test('VF-0333 a home count hint never suppresses an explicit genre browse query',async t=>{
 const f=await setup(t,{one:complete([genre(7)])});assert.equal(f.Data.genreTooSmall('Drama'),true);
 const calls=[];f.Data.items=async params=>{calls.push(params);return f.movies.slice(0,8);};
 assert.equal((await f.Data.genre('Drama')).length,8);assert.equal(calls.length,1);assert.equal(calls[0].GenreIds,'drama');
});

test('VF-0333 an uninitialized count hint stays unknown without starting a request',async t=>{
 const f=await runtime(t),before=f.requests.length;assert.equal(f.Data.genreTooSmall('Drama'),false);assert.equal(f.requests.length,before);
});

for(const ids of [[23],[''],['one','one']])test('VF-0333 invalid or repeated visible parent IDs '+JSON.stringify(ids)+' cannot prove a small row',async t=>{
 const f=await setup(t,{one:complete([genre(7)])});
 f.Visibility.visibleLibsFor=async()=>ids.map(Id=>({Id}));f.client.getJSON=async()=>complete([genre(1)]);
 await f.Data.genreList();assert.equal(f.Data.genreTooSmall('Drama'),false);
});

test('VF-0333 count metadata keeps the existing watched-genre ranking and missing-history fallback',async t=>{
 const f=await setup(t,{one:complete([genre(7),genre(8,'comedy','Comedy')])});
 f.Data.items=async()=>[{Genres:['Comedy']},{},{Genres:['Comedy','Drama']}];
 assert.equal((await f.Data.genreList())[0],'Comedy');assert.equal(f.Data.genreTooSmall('Drama'),true);
});

for(const mode of ['populated','empty'])test('VF-0333 '+mode+' metadata commit cleans up the genre band before detaching its track',async t=>{
 const observers=[],held=gate();
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['genres','latestMovies']},beforeRun(w){
  w.ResizeObserver=class{constructor(){observers.push(this);}observe(node){this.node=node;}disconnect(){this.disconnected=true;this.connectedAtDisconnect=this.node.isConnected;}};
 }});
 f.Home.cache=null;f.Data.genreList=()=>held.promise;f.Data.genreTooSmall=()=>false;
 f.Data.genre=async()=>f.movies.slice(0,8);f.Data.latest=async()=>f.movies.slice(0,3);
 await f.Home.render(f.Home.root);await f.flush();
 const band=f.Home.root.querySelector('[data-row="genres"].mqh-skel'),track=band._track;
 assert.equal(observers.filter(value=>value.node===track).length,0,'loading band must not allocate a ResizeObserver');
 // A deliberately attached observer still exercises releaseTracks before removal.
 const observer=new f.w.ResizeObserver();observer.observe(track);track._mqResizeObserver=observer;
 held.resolve(mode==='empty'?[]:['Drama']);await f.flush();
 assert(!band.isConnected);assert.equal(observer.disconnected,true,'a detached metadata skeleton must not retain its native observer');
 assert.equal(observer.connectedAtDisconnect,true,'cleanup must happen before removing the band, without waiting for a ResizeObserver callback');
 if(mode==='populated')assert(f.Home.root.querySelector('[data-row="genre:Drama"]'));
 else assert(f.Home.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});

test('VF-0333 a malformed native genre envelope shows the failure row without allocating a band observer',async t=>{
 const observers=[];const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['genres']},beforeRun(w){
  w.ResizeObserver=class{constructor(){observers.push(this);}observe(node){this.node=node;}disconnect(){this.disconnected=true;}};
 }});
 const original=f.client.getJSON;f.client.getJSON=url=>new URL(url).pathname==='/Genres'?Promise.resolve({Items:null}):original(url);
 f.Home.cache=null;await f.Home.render(f.Home.root);await f.flush();
 const slot=f.Home.root.querySelector('.mqh-slot');assert(slot.classList.contains('mqh-load-error'));
 assert.equal(slot.textContent,"Couldn't load this row");
 const bandObservers=observers.filter(value=>value.node.closest('[data-row="genres"]'));
 assert.equal(bandObservers.length,0,'the loading band must not allocate a ResizeObserver');
 assert.equal(slot.querySelector('.mqh-skel'),null,'error replacement removes the loading band');
 assert.equal(f.Home.cache.rows.genreList,undefined,'a malformed response must not cache an empty genre list');
});
