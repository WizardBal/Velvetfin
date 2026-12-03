const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};
const event=(f,n,type,p={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,p);n.dispatchEvent(e);return e};
function visibleInventory(f,items){
 const views=['a','b','c'].map(Id=>({Id,CollectionType:'movies'})),original=f.client.getJSON;
 Object.assign(f.Visibility,{views,viewsAt:f.w.Date.now(),viewsFor:'viewer',viewsOwner:f.client,viewsServer:'server'});f.Visibility.visibleLibsFor=async()=>views;
 f.client.getJSON=async url=>{const q=new URL(url).searchParams,parent=q.get('ParentId');if(views.some(v=>v.Id===parent)&&q.get('EnableTotalRecordCount')==='true'){
  const all=parent==='a'?items:[],start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit')||500);return{Items:all.slice(start,start+limit),TotalRecordCount:all.length};
 }return original(url);};
}
// proves: VF-0377
test('VF-0021 visibility unknown rejects without poisoning row cache and retries autonomously',async t=>{
 let calls=0;const f=await runtime(t,{home:true,response:r=>{if(r==='Velvetfin/Settings'&&++calls<=2)throw Error('temporary');}});assert(f.document.querySelector('.mqh-load-error'));assert(!Object.values(f.Home.cache.rows).some(r=>Array.isArray(r)&&!r.length));await f.advance(30000);await f.flush();await f.advance(120000);await f.flush();assert(f.Home.hero.items.length);assert(!f.document.querySelector('.mqh-load-error'));
});
test('VF-0022 new-device failed preferences keep visibility unknown',async t=>{const f=await runtime(t,{response:r=>{if(r==='DisplayPreferences/velvetfin')throw Error('offline')}});await f.PrivateSettings.load();assert.equal(f.Visibility.settingsKnown(),false);await assert.rejects(f.Data.latest('Movie',24),e=>e.name==='VisibilityUnknownError');});
test('VF-0023 first account monitor preserves the root already mounted for that user',async t=>{const f=await runtime(t,{home:true,initialUser:null});f.setUser('viewer');await f.advance(250);await f.flush();const root=f.Home.root,seq=f.Home.renderSeq;f.intervals[0]();await f.flush();assert(f.Home.root===root,'The first monitor must preserve the already mounted root');assert.equal(f.Home.renderSeq,seq)});
test('VF-0024 refreshLive discards a previous account response',async t=>{const f=await runtime(t,{home:true}),p=gate();f.Data.myList=()=>p.promise;f.Home.refreshLive();f.setUser('other');const cache=f.Home.cache={uid:'other',rows:{}};p.resolve([{Id:'private'}]);await f.flush();assert(!cache.rows.mylist)});
test('VF-0025 preference effects cannot invalidate a successful read or save',async t=>{const f=await runtime(t);f.Details.refreshTheme=()=>{throw Error('layout')};await assert.doesNotReject(f.Prefs.load(true));assert.equal(await f.Prefs.save({motion:'off'}),true)});
test('VF-0026 serialized saves preserve separate keys and load waits for queued writes',async t=>{const f=await runtime(t),p=gate();let reads=0;const read=f.Prefs.readRecord.bind(f.Prefs);f.Prefs.readRecord=async uid=>{if(++reads===1)await within(p.promise, 10000, 'Waiting for p.promise in check_release_review_browser.cjs');return read(uid)};const a=f.Prefs.save({motion:'off'}),b=f.Prefs.save({theme:'off'}),loading=f.Prefs.load(true);p.resolve();assert(await a);assert(await b);await loading;const saved=JSON.parse(f.requests.filter(r=>r.route==='save').at(-1).options.data).CustomPrefs;assert.equal(saved.motion,'off');assert.equal(saved.theme,'off');assert.equal(f.Prefs.values.theme,'off')});
test('VF-0027 untouched explicit library choices remain explicit on unrelated save',async t=>{const f=await runtime(t,{home:true});f.Prefs.readRecord=async()=>({CustomPrefs:{libsCustom:'1',libsHidden:''}});await f.Customize.show();f.document.querySelector('[aria-label="Motion"]').click();f.document.querySelector('.mqx-done').click();await f.flush();assert(Array.isArray(f.Prefs.values.libsHidden),'Untouched explicit library choices must remain an explicit array');assert.deepEqual(Array.from(f.Prefs.values.libsHidden),[])});
// proves: VF-0342
test('VF-0029 clearing one person\'s look preserves another person\'s Velvetfin look data',async t=>{const f=await runtime(t,{beforeRun:w=>{w.localStorage.setItem('velvetfin:look:other','personal')}});f.storageSet('velvetfin:look:viewer',null);assert.equal(f.w.localStorage.getItem('velvetfin:look:other'),'personal')});
// proves: VF-0305
test('VF-0030 unsaved Customize preview leaves boot cache unchanged and dismiss restores look',async t=>{
 const f=await runtime(t,{home:true});
 await f.Customize.show();
 const key=f.Prefs.localKey(f.Prefs.scope()),old=f.w.localStorage.getItem(key);
 assert(old,'The confirmed scoped boot record must exist before editing');
 const accent=()=>f.document.documentElement.style.getPropertyValue('--mq-accent-rgb');
 const before=accent(),custom=f.document.querySelector('.mqx-color');
 custom.value='#123456';event(f,custom,'input');
 assert.equal(accent(),'18 52 86');
 assert.equal(f.w.localStorage.getItem(key),old);
 f.Customize.dismiss();
 assert.equal(accent(),before);
 assert.equal(f.w.localStorage.getItem(key),old);
});
test('VF-0031 library list refreshes after five minutes',async t=>{let added=false;const f=await runtime(t,{response:r=>r==='UserViews'?{Items:[{Id:'a',Name:'A'},...(added?[{Id:'b',Name:'B'}]:[])]}:undefined});assert.equal((await f.Visibility.getViews()).length,1);added=true;await f.advance(300001);assert.equal((await f.Visibility.getViews()).length,2)});
test('VF-0032 hidden additions stay excluded and visible membership expires or invalidates',async t=>{
 let notify,added=false;
 const items=['visible','moved','shared','newsecret'].map(Id=>({Id,Name:Id,SortName:Id,Type:'Movie',MediaType:'Video'}));
 const membership={secret:['shared'],public:['visible','moved','shared'],public2:[],public3:[]};
 const f=await runtime(t,{beforeRun:(_w,client)=>{client.subscribe=(types,callback)=>{if(types.includes('LibraryChanged'))notify=callback;return()=>{};};},response:(route,q)=>{
  if(route==='UserViews')return{Items:Object.keys(membership).map(Id=>({Id,CollectionType:'movies'}))};
  if(route!=='Items')return;
  // Parent-scoped responses are the native membership oracle, including an
  // explicit total. A global Data.query stub would bypass those boundaries.
  const parent=q.get('ParentId'),all=items.filter(item=>(added||item.Id!=='newsecret')&&(!parent||membership[parent]?.includes(item.Id)));
  const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit')||all.length);
  return{Items:all.slice(start,start+limit),TotalRecordCount:all.length};
 }});
 await f.PrivateSettings.load();f.Prefs.values.libsHidden=['secret'];f.Visibility.reset();f.Visibility.watchClient();await f.Visibility.ready();
 const query={IncludeItemTypes:'Movie',Recursive:true,SortBy:'SortName',Limit:8},ids=rows=>Array.from(rows,item=>item.Id);
 assert.deepEqual(ids(await f.Data.items(query)),['visible','moved','shared']);
 const hiddenReads=()=>f.requests.filter(r=>r.route==='Items'&&r.query.ParentId==='secret').length;
 const visibleReads=()=>f.requests.filter(r=>r.route==='Items'&&r.query.ParentId?.startsWith('public')&&r.query.EnableTotalRecordCount==='true').length;
 const initialHidden=hiddenReads(),initialVisible=visibleReads();
 added=true;membership.secret.push('moved','newsecret');membership.public=membership.public.filter(id=>id!=='moved');
 await f.advance(30001);
 const cached=ids(await f.Data.items(query));assert(!cached.includes('newsecret'),'a newly added hidden-only title has no visible membership');
 assert(cached.includes('moved'),'without a notification, previously visible membership may remain cached until five minutes');
 assert.equal(hiddenReads(),initialHidden,'ordinary scrolling does not refresh hidden libraries after thirty seconds');
 assert.equal(visibleReads(),initialVisible,'the complete visible inventory remains reusable before expiry');
 await f.advance(269999);
 assert.deepEqual(ids(await f.Data.items(query)),['visible','shared'],'expiry removes moved titles while retaining shared titles');
 assert.equal(hiddenReads(),initialHidden,'the hidden library is never read');assert(visibleReads()>initialVisible);
 membership.public=membership.public.filter(id=>id!=='visible');membership.secret.push('visible');
 notify();assert.equal(f.Visibility.membershipCache,null,'a received library event invalidates membership immediately');
 assert.deepEqual(ids(await f.Data.items(query)),['shared'],'notification refreshes before the five-second Home repaint timer');
});
test('VF-0033 genre metadata is queried only from visible libraries',async t=>{const f=await runtime(t,{response:(r,p)=>r==='UserViews'?{Items:[{Id:'secret'},{Id:'public'}]}:r==='Genres'?{Items:p.get('ParentId')==='public'?[{Id:'safe',Name:'Safe'}]:[{Id:'secretgenre',Name:'Secret'}]}:undefined});f.Prefs.values.libsHidden=['secret'];const names=await f.Data.genreList();assert(!names.includes('Secret'));assert(names.includes('Safe'))});
// proves: VF-0034, VF-0288, VF-0329
test('VF-0034 deliberate hero picks retain franchises and automatic stems do not overstrip',async t=>{const f=await runtime(t);await f.PrivateSettings.load();f.CFG.heroCollection='Star Wars';f.Data.query=async q=>q.IncludeItemTypes==='BoxSet'?[{Id:'box',Name:'Star Wars'}]:Array.from({length:7},(_,i)=>({...f.movies[i],ProviderIds:{TmdbCollection:'1'}}));assert.equal((await f.Data.hero('collection')).length,7);const names=['The Mill','The Mix','Malcolm X','Malcolm in the Middle'];assert.equal(f.HeroSeen.select(names.map((Name,i)=>({...f.movies[i],Name})),7,true).length,4)});
for(const [retired,expected] of [
 ['search',['search']],['members',['search','members']],
 ['verification',['search','members','verification']],['candidates',['candidates']]
])test('M-4 retired Featured view stops after '+retired,async t=>{
 const f=await runtime(t),entered=gate(),release=gate(),calls=[],accepted=[],recorded=[];
 await f.PrivateSettings.load();
 f.CFG.heroCollection='Owned featured collection';
 const item=f.movies[0];
 let active=true;
 async function respond(step,value){
  calls.push(step);
  if(step===retired){entered.resolve();await release.promise;}
  return value;
 }
 f.Data.query=params=>params.IncludeItemTypes==='BoxSet'
  ?respond('search',[{Id:'collection',Name:f.CFG.heroCollection}])
  :respond('members',[item]);
 f.Data.items=params=>respond(params.SortBy==='Random'?'fallback':'candidates',[]);
 f.Visibility.verified=items=>respond('verification',items);
 f.UserState.accept=value=>accepted.push(value.Id);
 f.HeroSeen.record=(_user,items)=>recorded.push(items);
 const result=f.Data.hero(retired==='candidates'?'latest':'collection',()=>active);
 try{
  await within(entered.promise,10000,'Waiting for the active Featured read');
  active=false;
 }finally{release.resolve();}
 assert.equal((await result).length,0);
 assert.deepEqual(calls,expected);
 assert.deepEqual(accepted,[]);
 assert.deepEqual(recorded,[]);
});
// proves: VF-0300
test('VF-0035 fresh server item replaces favorite overlay in all existing controls',async t=>{const f=await runtime(t),item={...f.movies[0],UserData:{IsFavorite:false}};const b=f.favButton(item,'test');f.document.body.append(b);b.click();await f.flush();assert.equal(b.getAttribute('aria-pressed'),'true');f.client.getJSON=async()=>({Items:[{...item,UserData:{IsFavorite:false}}]});const fresh=(await f.Data.query({}))[0];f.remember({...fresh});assert.equal(b.getAttribute('aria-pressed'),'false');f.remember({...item,UserData:{IsFavorite:true}});const preview=f.Pop.build({...item,UserData:{IsFavorite:true}});assert.equal(preview.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'),'false')});
test('VF-0036 service indexing cannot evict visible-card metadata and missing cache hover recovers',async t=>{const f=await runtime(t,{home:true});f.Services.invalidate();f.Data.allServiceTitles=async()=>Array.from({length:3000},(_,i)=>({...f.series[0],Id:'large'+i}));await f.Services.groups();assert(f.Items.has('movie0'));const card=f.buildCard({...f.movies[0],Id:'evicted'},'landscape');f.Home.root.append(card);f.Items.delete('evicted');let requests=0;f.client.getItem=async()=>{requests++;return {...f.movies[0],Id:'evicted'}};f.Pop.root=f.Home.root;f.Pop.open(card);await f.flush();assert.equal(requests,1);assert(f.Pop.node)});
test('VF-0037 services use paged light requests and five-minute per-user grouped cache',async t=>{const f=await runtime(t);const q=[];f.Data.items=async p=>{q.push(p);return Array.from({length:p.StartIndex?1:1000},(_,i)=>({...f.series[0],Id:String((p.StartIndex||0)+i)}))};await f.Services.groups();await f.Services.groups();assert.equal(q.length,2);assert(q.every(p=>p.Limit===1000&&!p.Fields.includes('Overview')))});
test('VF-0038 per-library second page starts each library at zero before merge',async t=>{const f=await runtime(t);f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'}];const calls=[];f.Data.query=async q=>{calls.push(q);return Array.from({length:q.Limit},(_,i)=>({Id:q.ParentId+i,CommunityRating:1000-i-(q.ParentId==='b'?250:0)}))};const result=await f.Data.items({StartIndex:200,Limit:50,SortBy:'CommunityRating'});assert(calls.every(q=>q.StartIndex===0&&q.Limit===250));assert.equal(result[0].Id,'a200')});
// proves: VF-0331
test('VF-0039 multiple visible libraries scan past hidden recent pages',async t=>{const f=await runtime(t);f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};visibleInventory(f,Array.from({length:1000},(_,i)=>({Id:'visible'+i})));f.Visibility.index=new Set(['hidden']);f.Data.query=async q=>Array.from({length:q.Limit},(_,i)=>({Id:(q.StartIndex||0)+i<500?'hidden':'visible'+((q.StartIndex||0)+i)}));assert.equal((await f.Data.items({Limit:24})).length,24);let calls=0,diagnostics=[];f.w.console.debug=(...args)=>diagnostics.push(args.join(' '));f.Data.query=async q=>{calls++;return Array.from({length:q.Limit},()=>({Id:'hidden'}))};assert.equal((await f.Data.items({Limit:24})).length,0);assert.equal(calls,10);assert(diagnostics.some(message=>message.includes('ten pages')))});
// proves: VF-0470
test('VF-0470 filtered item pages retain their visible offset across three visible libraries',async t=>{
 const f=await runtime(t);f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];
 const hidden=Array.from({length:250},(_,i)=>({Id:'hidden'+i})),visible=Array.from({length:450},(_,i)=>({Id:'visible'+i})),raw=hidden.concat(visible);f.Visibility.index=new Set(hidden.map(x=>x.Id));f.Data.query=async q=>raw.slice(q.StartIndex||0,(q.StartIndex||0)+q.Limit);
 visibleInventory(f,visible);
 const pages=[];for(let start=0;start<450;start+=200)pages.push(...await f.Data.items({StartIndex:start,Limit:200,SortBy:'PremiereDate'}));
 assert.deepEqual(Array.from(pages,x=>x.Id),visible.map(x=>x.Id),'Visible pages must contain every expected title once in server order');
});
// proves: VF-0470
test('VF-0470 service titles page through filtered results without duplicates or omissions',async t=>{
 const f=await runtime(t);f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];
 const hidden=Array.from({length:250},(_,i)=>({Id:'hidden'+i})),visible=Array.from({length:2200},(_,i)=>({Id:'series'+i})),raw=hidden.concat(visible);f.Visibility.index=new Set(hidden.map(x=>x.Id));f.Data.query=async q=>raw.slice(q.StartIndex||0,(q.StartIndex||0)+q.Limit);
 visibleInventory(f,visible);
 assert.deepEqual(Array.from(await f.Data.allServiceTitles(),x=>x.Id),visible.map(x=>x.Id),'Services must receive the complete ordered visible titles once');
});
// proves: VF-0470
test('VF-0470 recent releases reach later series after hidden episodes',async t=>{
 const f=await runtime(t);f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];
 const date=new f.w.Date(f.w.Date.now());date.setMonth(0,1);const premiere=date.toISOString(),hidden=Array.from({length:850},(_,i)=>({Id:'hidden'+i,SeriesId:'hidden-show',PremiereDate:premiere})),visible=Array.from({length:400},(_,i)=>({Id:'episode'+i,SeriesId:i<200?'first':'show'+i,PremiereDate:premiere})),raw=hidden.concat(visible);f.Visibility.index=new Set(hidden.map(x=>x.Id));
 visibleInventory(f,visible.concat([{Id:'first'},...Array.from({length:200},(_,i)=>({Id:'show'+(i+200)}))]));
 f.Data.query=async q=>q.Ids?q.Ids.split(',').map(Id=>({Id,Name:Id})):q.IncludeItemTypes==='Episode'?raw.slice(q.StartIndex||0,(q.StartIndex||0)+q.Limit):[];
 const result=await f.Data.recent({series:3,out:3});assert.deepEqual(Array.from(result,x=>x.Id),['first','show200','show201']);
});
// proves: VF-0470
test('VF-0470 sequential scans reuse their raw cursor and reject changed query, offset or visibility',async t=>{
 for(const change of ['query','offset','hidden','index','views']){
  const f=await runtime(t);f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];
  const hidden=Array.from({length:250},(_,i)=>({Id:'hidden'+i})),visible=Array.from({length:500},(_,i)=>({Id:'visible'+i})),raw=hidden.concat(visible),calls=[];f.Visibility.index=new Set(hidden.map(x=>x.Id));f.Data.query=async q=>{calls.push(q.StartIndex);return raw.slice(q.StartIndex,q.StartIndex+q.Limit)};
  visibleInventory(f,visible);
  const state={},query={StartIndex:0,Limit:200,SortBy:'PremiereDate'};assert.equal((await f.Data.items(query,state)).length,200);const firstCalls=calls.length;
  assert.deepEqual(Array.from(await f.Data.items({...query,StartIndex:200},state),x=>x.Id),visible.slice(200,400).map(x=>x.Id));assert(calls.slice(firstCalls).every(start=>start>0),'The sequential scan must not reread the raw prefix');
  if(change==='hidden')f.Prefs.values.libsHidden=['other'];if(change==='index')f.Visibility.index=new Set();if(change==='views')f.Visibility.views=f.Visibility.views.concat({Id:'added',CollectionType:'movies'});
  const changed={...query,StartIndex:change==='offset'?0:400,SortBy:change==='query'?'DateCreated':query.SortBy};await assert.rejects(f.Data.items(changed,state),error=>error.name==='VisibilityChangedError');assert(state.invalid,change+' must invalidate the scan');
 }
});
// proves: VF-0470
test('VF-0470 held scans discard stale actor and visibility results',async t=>{
 for(const change of ['actor','hidden','index']){
  const f=await runtime(t),entered=gate(),pending=gate();f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];f.Visibility.index=new Set(['hidden']);f.Data.query=async()=>{entered.resolve();return pending.promise};
  const scan={},result=f.Data.items({Limit:2},scan);await within(entered.promise, 10000, 'Waiting for entered.promise in check_release_review_browser.cjs');if(change==='actor')f.setUser('other');if(change==='hidden')f.Prefs.values.libsHidden=['other'];if(change==='index')f.Visibility.index=new Set();pending.resolve([{Id:'visible'}]);if(change==='actor')assert.equal((await result).length,0);else await assert.rejects(result,error=>error.name==='VisibilityChangedError');assert(scan.invalid);
 }
});
// proves: VF-0470
test('VF-0470 services discard accumulated pages if visibility changes during a later read',async t=>{
 const f=await runtime(t),entered=gate(),pending=gate();f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];f.Visibility.index=new Set(['hidden']);let calls=0;
 visibleInventory(f,Array.from({length:2012},(_,i)=>({Id:'series'+i})));
 f.Data.query=async q=>{if(++calls===1)return Array.from({length:q.Limit},(_,i)=>({Id:'series'+i}));entered.resolve();return pending.promise};const result=f.Data.allServiceTitles();await within(entered.promise, 10000, 'Waiting for entered.promise in check_release_review_browser.cjs');f.Prefs.values.libsHidden=['other'];pending.resolve([{Id:'late'}]);await assert.rejects(result,error=>error.name==='VisibilityChangedError');
});
test('home does not cache an empty result from a visibility-invalidated scan',async t=>{
 const f=await runtime(t,{home:true}),entered=gate(),pending=gate();f.Prefs.values.libsHidden=['secret'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];f.Visibility.index=new Set(['hidden']);f.Visibility.builtAt=f.w.Date.now();
 f.Data.query=async()=>{entered.resolve();return pending.promise};const cache={actor:f.Data.scope(),rows:{},pending:{}};const load=f.Home.cached(cache,'services',()=>f.Services.groups());await within(entered.promise, 10000, 'Waiting for entered.promise in check_release_review_browser.cjs');f.Visibility.index=new Set(['hidden','new']);f.Visibility.builtAt++;pending.resolve([{Id:'obsolete',Studios:[]}]);assert.deepEqual(Array.from(await load),[]);assert.equal(cache.rows.services,undefined,'invalidated empty result must not survive in the five-minute home cache');
});
test('a healthy expired hidden index refresh does not make the feed load fail',async t=>{
 const f=await runtime(t,{home:true});f.Prefs.values.libsHidden=['secret'];f.Visibility.index=new Set();f.Visibility.builtAt=f.w.Date.now()-31000;
 f.Visibility.ready=async()=>{if(!f.Visibility.builtAt){f.Visibility.index=new Set(['hidden']);f.Visibility.builtAt=f.w.Date.now();}};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'},{Id:'c'}];f.Data.query=async q=>q.StartIndex?[]:[f.movies[0]];
 f.Browse.open('latestMovies');await f.flush();assert(!f.Browse.state.error,'a valid refreshed index must not be treated as an invalid scan');assert(f.Browse.state.items.some(item=>item.Id===f.movies[0].Id));
});
test('a window feed retries an invalidated scan instead of caching an empty list',async t=>{
 const f=await runtime(t,{home:true});let calls=0;
 f.Data.because=async()=>{if(++calls===1)throw new f.VisibilityChangedError();return{title:'Fresh result',items:[f.movies[0]]};};
 f.Browse.open('because');await f.flush();assert.equal(calls,2);assert(!f.Browse.state.error);assert.equal(f.Browse.state.items[0].Id,f.movies[0].Id);
});
test('recent releases reject an invalidated movie scan even when the episode scan succeeds',async t=>{
 const f=await runtime(t);f.Visibility.ready=async()=>{};f.Data.items=async params=>{if(params.IncludeItemTypes==='Movie')throw new f.VisibilityChangedError();return[];};await assert.rejects(f.Data.recent(),error=>error.name==='VisibilityChangedError');
});
test('a page with already collected items is discarded if membership changes before a later page',async t=>{
 const f=await runtime(t);f.Prefs.values.libsHidden=['secret'];f.Visibility.index=new Set(['hidden']);f.Visibility.builtAt=f.w.Date.now();let calls=0;
 const visible=Array.from({length:100},(_,i)=>({Id:'visible'+i}));visibleInventory(f,visible);
 f.Data.query=async()=>{if(++calls===1)return visible;f.Visibility.index=new Set(['hidden','newsecret']);f.Visibility.viewsGeneration++;return [{Id:'newsecret'}];};
 const scan={};f.Visibility.captureRevision(scan,f.Data.scope());await assert.rejects(f.Data.pageFiltered({},0,101,scan),error=>error.name==='VisibilityChangedError');assert.equal(calls,2);
});
test('feed page reports invalidated results instead of caching them',async t=>{const f=await runtime(t,{home:true});f.w.console.warn=()=>{};f.Data.page=async()=>{throw new f.VisibilityChangedError();};f.Browse.open('latestMovies');await f.flush();assert(f.Browse.state.error);assert.equal(f.Browse.state.items.length,0)});
test('unrelated fresh user data cannot clear a local favorite patch',async t=>{const f=await runtime(t),item={...f.movies[0],UserData:{IsFavorite:false}};f.UserState.set(item,{IsFavorite:true});f.client.getJSON=async()=>({Items:[{Id:item.Id,UserData:{PlaybackPositionTicks:1}}]});await f.Data.query({});assert(f.UserState.read(item).IsFavorite)});
test('service feed preserves a scan invalidation signal',async t=>{const f=await runtime(t);f.Home.cache=null;f.Services.groups=async()=>{throw new f.VisibilityChangedError();};await assert.rejects(f.BROWSE.resolve('service:netflix').source.window(),error=>error.name==='VisibilityChangedError');});
test('an old library-change timer cannot refresh a new actor',async t=>{let callback;const f=await runtime(t,{beforeRun:(w,client)=>{client.subscribe=(types,fn)=>{callback=fn;return()=>{}}}});let refreshes=0;f.Home.refreshAll=()=>refreshes++;callback();f.setUser('other');await f.advance(5000);assert.equal(refreshes,0)});
// proves: VF-0346
test('VF-0040 details observes late background and clears reused dark logo',async t=>{const f=await runtime(t);const page=f.document.getElementById('itemDetailPage'),logo=page.querySelector('.detailLogo');f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);f.LogoTone.cache.set('https://jellyfin.test/dark',true);logo.style.backgroundImage='url(/dark)';await f.flush();assert(logo.classList.contains('mq-logo-dark'));f.LogoTone.cache.set('https://jellyfin.test/light',false);logo.style.backgroundImage='url(/light)';await f.flush();assert(!logo.classList.contains('mq-logo-dark'))});
// proves: VF-0347
test('VF-0041 empty full overview only fetched once across hovers',async t=>{const f=await runtime(t,{home:true}),item={...f.movies[0],Overview:''},card=f.buildCard(item,'landscape');f.Home.root.append(card);f.Pop.root=f.Home.root;let calls=0;f.client.getItem=async()=>{calls++;return {...item,Overview:''}};for(let i=0;i<3;i++){f.Pop.open(card);await f.flush();f.Pop.close(true)}assert.equal(calls,1)});
// proves: VF-0348
test('VF-0042 hero intersection restores timer after home tab returns',async t=>{const observers=[];const f=await runtime(t,{home:true,beforeRun:w=>{const Original=w.IntersectionObserver;w.IntersectionObserver=class extends Original{constructor(fn){super(fn);observers.push(this)}}}});const h=f.Home.hero,o=observers.find(o=>o.nodes.has(h.node));assert(o);o.fn([{target:h.node,isIntersecting:false}]);h.pause(false);assert.equal(h.rotation,null);await f.advance(20000);o.fn([{target:h.node,isIntersecting:true}]);const index=h.index;await f.advance(9000);assert.notEqual(h.index,index)});
test('VF-0043 touch-generated mouseenter does not freeze carousel',async t=>{const f=await runtime(t,{home:true});event(f,f.Home.hero.node,'mouseenter');assert.equal(f.Home.hero.paused,false)});
test('VF-0044 returning home respects persistent mouse hover',async t=>{const f=await runtime(t,{home:true}),h=f.Home.hero;event(f,h.node,'pointerenter',{pointerType:'mouse'});f.Home.hide();await f.Home.show(f.document.getElementById('indexPage'));assert(h.paused)});
test('VF-0045 visible retained home mounts when older duplicate ID is hidden',async t=>{const f=await runtime(t,{home:true}),page=f.document.getElementById('indexPage');f.Home.unmount(page.querySelector('#homeTab'));const old=page.cloneNode(true);old.classList.add('hide');page.before(old);const lookup=f.document.getElementById.bind(f.document);f.document.getElementById=id=>id==='indexPage'?old:lookup(id);await f.Home.show(page);await f.flush();assert(page.querySelector('.mqh-root'))});
test('startup and refresh choose the visible index page when a hidden duplicate comes first',async t=>{
 const f=await runtime(t,{home:true,beforeRun(w){const page=w.document.querySelector('#indexPage'),old=page.cloneNode(true);old.classList.add('hide');page.before(old);}}),pages=f.document.querySelectorAll('#indexPage'),old=pages[0],visible=pages[1];assert(visible.querySelector('.mqh-root'),'startup mounts the visible page');assert(!old.querySelector('.mqh-root'));
 const stale=f.el('div',{class:'mqh-root'});old.querySelector('#homeTab').append(stale);f.Home.root=stale;let selected;f.Home.show=page=>{selected=page;};f.Home.refreshAll();assert.equal(selected,visible,'refresh ignores the hidden previously mounted root');
});
test('VF-0046 RTL keyboard and swipe go in visual direction',async t=>{const f=await runtime(t,{home:true}),h=f.Home.hero;h.render(f.movies.slice(0,4));h.node.getBoundingClientRect=()=>({left:0,right:300,top:0,bottom:200,width:300,height:200});f.document.documentElement.dir='rtl';f.document.documentElement.style.direction='rtl';h.node.style.direction='rtl';/* jsdom does not inherit computed direction */h.go(1);event(f,h.dots.firstChild,'keydown',{key:'ArrowRight'});assert.equal(h.index,0);h.go(1);event(f,h.node,'pointerdown',{pointerType:'touch',clientX:200,clientY:1});event(f,h.node,'pointerup',{clientX:50,clientY:1});assert.equal(h.index,0)});
test('VF-0047 removed native action dialog releases preview hold',async t=>{const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();f.Pop.holdForMenu();const dialog=f.el('div',{class:'actionSheet'});f.document.body.append(dialog);event(f,dialog,'open');dialog.remove();await f.flush();assert(f.Pop.menu===null,'Removing the native dialog must release the preview hold')});
// proves: VF-0372
test('VF-0048 header Favorites is native, actual root Home consumes feed entry',async t=>{const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();const a=f.el('a',{href:'#/home?tab=1'});f.document.querySelector('.skinHeader').append(a);assert(!event(f,a,'click',{button:0}).defaultPrevented);f.Browse.open('latestMovies');await f.flush();a.href='#/';assert(event(f,a,'click',{button:0}).defaultPrevented);assert.equal(f.Browse.node,null)});
test('VF-0049 stale dialog hold cannot trap real feed Back',async t=>{const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();const dialog=f.el('div',{class:'dialogContainer'},f.el('div',{class:'dialog'}));f.document.body.append(dialog);f.w.history.replaceState({},'','#/home');f.Browse.sync();dialog.remove();f.Browse.sync();assert.equal(f.Browse.node,null)});
test('VF-0050 Space opens track dropdown and Escape stays on page',async t=>{const f=await runtime(t),tracks=f.document.querySelector('.trackSelections'),s=tracks.querySelector('select');tracks.classList.remove('hide');s.parentElement.classList.remove('hide');s.innerHTML='<option>A</option><option>B</option>';f.TrackSelects.mount(tracks);const b=tracks.querySelector('.mq-track-control');event(f,b,'keydown',{key:' '});assert(f.TrackSelects.active);let escapes=0;f.document.addEventListener('keydown',()=>escapes++);event(f,b,'keydown',{key:'Escape'});assert(!f.TrackSelects.active);assert.equal(escapes,0)});
test('VF-0051 retained header removes Customize when signed out',async t=>{const f=await runtime(t);assert(f.document.querySelector('.mqx-hbtn'));f.setUser(null);f.Customize.ensureButton();assert(!f.document.querySelector('.mqx-hbtn'))});
test('VF-0052 native overlays hide only while real mouse pointer hovers card',async t=>{const f=await runtime(t,{home:true});f.w.location.hash='#/movies?topParentId=movies';const page=f.el('div',{class:'libraryPage'}),card=f.el('div',{class:'card','data-id':'movie0','data-type':'Movie'});page.append(card);f.document.body.append(page);f.Pop.attach(page);event(f,card,'pointerover',{pointerType:'mouse',clientX:1,clientY:1});assert(card.classList.contains('mq-mouse-hover'));event(f,card,'pointerdown',{pointerType:'touch'});assert(!card.classList.contains('mq-mouse-hover'))});
test('VF-0053 playback route skips all header layout reads',async t=>{const f=await runtime(t);f.w.history.replaceState({},'','#/video');f.document.querySelector('.headerUserButton').getClientRects=()=>{throw Error('forced layout')};assert.doesNotThrow(()=>f.Customize.ensureButton());f.document.querySelector('.mqx-hbtn')?.remove();assert.doesNotThrow(()=>f.Customize.ensureButton());assert(!f.document.querySelector('.mqx-hbtn'))});
test('hidden headers skip child mutation checks; visible header shape changes schedule one check',async t=>{
 const f=await runtime(t),header=f.document.querySelector('.skinHeader');await f.flush();let checks=0;f.Customize.ensureButton=()=>checks++;
 header.classList.add('hide');await f.flush();checks=0;header.append(f.el('div'));await f.flush();assert.equal(checks,0,'hidden header mutations must not schedule a placement check');
 header.classList.remove('hide');await f.flush();checks=0;const outside=f.el('div');f.document.body.append(outside);await f.flush();checks=0;outside.append(f.el('span'));await f.flush();assert.equal(checks,0,'unchanged header shape must not schedule a check');
 header.append(f.el('div'));await f.flush();assert.equal(checks,1,'changed visible header shape schedules one check');
});
test('VF-0056 Customize slider ranges equal shared server limits',async t=>{const f=await runtime(t,{home:true,config:{ranges:{cornerRadius:{min:0,max:32},glassBlur:{min:0,max:48}}}});await f.Customize.show();const inputs=[...f.document.querySelectorAll('input[type=range]')];assert.equal(inputs[0].max,'32');assert.equal(inputs[1].max,'48')});
// proves: VF-0344
test('VF-0058 Look section disappears when admin disallows both look controls',async t=>{const f=await runtime(t,{home:true,config:{userLook:false,userThemeOptOut:false}});await f.Customize.show();assert(!f.document.getElementById('mqx-sec-look'))});
test('VF-0059 Featured labels share public schema and configured choices only',async t=>{const f=await runtime(t,{home:true,config:{heroSource:'collection',heroChoices:[{key:'auto',label:'Balanced mix',unwatchedOnly:false},{key:'latest',label:'Newly added',unwatchedOnly:true},{key:'collection',label:'Featured collection',unwatchedOnly:false},{key:'tag',label:'Featured tag',unwatchedOnly:false}]}});await f.Customize.show();const options=[...f.document.querySelectorAll('[aria-label="Featured titles"] option')];assert(options.some(o=>o.textContent==='Newly added (unwatched only)'));assert(!options.some(o=>o.value==='collection'||o.value==='tag'))});

test('confirmed preference effects and queued reads survive layout failures and in-flight saves',async t=>{
 const f=await runtime(t);f.LibraryHover.refresh=()=>{throw Error('native layout')};assert(await f.Prefs.save({motion:'off'}));
 const p=gate(),original=f.Prefs.readRecord.bind(f.Prefs);f.Prefs.readRecord=async uid=>{await within(p.promise, 10000, 'Waiting for p.promise in check_release_review_browser.cjs');return original(uid)};const loading=f.Prefs.load(true);await Promise.resolve();const save=f.Prefs.save({theme:'off'});p.resolve();await loading;assert(await save);assert.equal(f.Prefs.values.theme,'off');
});
test('visibility retry drops stale ownership and confirms new-device preferences after network recovery',async t=>{
 const f=await runtime(t);f.Visibility.retry();f.setUser('other');await f.advance(30000);await f.flush();assert.equal(f.Prefs.loadedFor,'viewer');
 let offline=true;const g=await runtime(t,{home:true,response:r=>{if(r==='DisplayPreferences/velvetfin'&&offline)throw Error('offline')}});assert(g.Prefs.unconfirmed);offline=false;await g.advance(30000);await g.flush();assert(!g.Prefs.unconfirmed);assert(g.Home.hero.items.length);
});
test('server genre envelopes and stale service group requests never leak across accounts',async t=>{
 let broken=true;const f=await runtime(t,{response:r=>r==='Genres'?(broken?{}:{Items:[]}):undefined});await assert.rejects(f.Data.genreList(),/response/i);broken=false;assert.equal((await f.Data.genreList()).length,0);
 const p=gate();f.Data.allServiceTitles=()=>p.promise;const groups=f.Services.groups();f.setUser('other');p.resolve(f.series);await assert.rejects(groups,error=>error.name==='VisibilityChangedError');assert.equal(f.Services.cache,undefined);
});
test('hero touch pointer entry leaves motion active, RTL left key reverses, and observer-free destruction works',async t=>{
 const f=await runtime(t,{home:true}),h=f.Home.hero;event(f,h.node,'pointerenter',{pointerType:'touch'});event(f,h.node,'pointerleave',{pointerType:'touch'});assert(!h.paused);f.document.documentElement.dir='rtl';h.node.style.direction='rtl';/* jsdom does not inherit computed direction */h.go(0);event(f,h.dots.firstChild,'keydown',{key:'ArrowLeft'});assert.equal(h.index,1);
 delete f.w.IntersectionObserver;const fresh=new f.Hero(f.Home.root);assert.doesNotThrow(()=>fresh.destroy());
});
test('fresh state repaints only matching controls and local updates remain available after 30 seconds',async t=>{
 const f=await runtime(t),item={...f.movies[0],UserData:{IsFavorite:false}};const a=f.favButton(item,'a'),b=f.favButton(f.movies[1],'b');f.document.body.append(a,b);f.UserState.set(item,{IsFavorite:true});f.client.getJSON=async()=>({Items:[{...item,UserData:{IsFavorite:false}}]});await f.Data.query({});assert.equal(a.getAttribute('aria-pressed'),'false');const before=b.getAttribute('aria-pressed');f.UserState.set(item,{IsFavorite:true});await f.advance(30001);f.UserState.read(item);assert(f.UserState.values.has(item.Id));assert.equal(f.UserState.read(item).IsFavorite,true);assert.equal(b.getAttribute('aria-pressed'),before);
});
test('preview metadata failure retries safely and evicted-card reads discard removed or stale cards',async t=>{
 const f=await runtime(t,{home:true}),item={...f.movies[0],Id:'empty-overview',Overview:''},card=f.buildCard(item,'landscape');f.Home.root.append(card);f.Pop.root=f.Home.root;f.client.getItem=async()=>{throw Error('offline')};f.Pop.open(card);await f.flush();assert(f.Pop.node);assert(!item._mqFull);f.Pop.close(true);f.Items.delete(item.Id.replace(/-/g,''));f.Pop.open(card);await f.flush();assert.equal(f.Pop.node,null);
 const p=gate();f.client.getItem=()=>p.promise;f.Pop.open(card);card.remove();p.resolve(item);await f.flush();assert.equal(f.Pop.node,null);
 const staleItem={...item,Id:'stale-metadata'},next=f.buildCard(staleItem,'landscape');f.Home.root.append(next);const q=gate();f.client.getItem=()=>q.promise;f.Pop.open(next);f.setUser('other');q.resolve(item);await f.flush();assert(!staleItem._mqFull);assert.equal(f.Items.get('stalemetadata'),undefined);
});
test('dialog hold observes wrapper removal, ignores unrelated changes and cannot outlive owner',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();let dialog=f.el('div',{class:'dialogContainer'},f.el('div',{class:'dialog'}));f.document.body.append(dialog);f.w.history.replaceState({},'','#/home');f.Browse.sync();const held=f.Browse.dialogHold;f.Browse.sync();assert.equal(f.Browse.dialogHold,held);f.document.body.append(f.el('aside'));await f.flush();assert.equal(f.Browse.dialogHold,held);f.w.history.replaceState({},'','#/details?id=other');dialog.remove();await f.flush();assert.equal(f.Browse.dialogHold,null);assert.equal(f.w.location.hash,'#/details?id=other');
 f.w.history.replaceState({},'','#/home?mq=latestMovies');f.Browse.sync();dialog=f.el('div',{class:'dialogContainer'},f.el('div',{class:'dialog'}));f.document.body.append(dialog);f.w.history.replaceState({},'','#/home');f.Browse.sync();f.w.history.replaceState({},'','#/home?mq=latestMovies');f.Browse.sync();dialog.remove();await f.flush();assert.equal(f.Browse.dialogHold,null);
});
test('native menu hold handles mutations while open and suppresses resume hover until released',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();f.Pop.holdForMenu();const d=f.el('div',{class:'actionSheet'});f.document.body.append(d);event(f,d,'open');f.document.body.append(f.el('aside'));await f.flush();assert(f.Pop.menu);f.Pop.pointer={x:0,y:0};f.Pop.resumeHover();assert.equal(f.Pop.pendingCard,null);await f.advance(60000);assert.equal(f.Pop.menu,null);
});
for(const flags of [{userLook:false,userThemeOptOut:true},{userLook:true,userThemeOptOut:false}])test('Customize retains supported look control with partial admin permissions '+JSON.stringify(flags),async t=>{const f=await runtime(t,{home:true,config:flags});await f.Customize.show();assert(f.document.getElementById('mqx-sec-look'));assert.equal(!!f.document.querySelector('.mqx-color'),flags.userLook)});
test('details without a logo still arranges and restores native sections',async t=>{const f=await runtime(t),page=f.document.getElementById('itemDetailPage');page.querySelector('.detailLogo').remove();f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);assert(page._mqDetailLayout);f.Details.restore(page);assert(!page._mqDetailLayout)});

test('VF-0028 deleted session browse entry stays deleted',async t=>{const f=await runtime(t);const key='velvetfin:browse:latestMovies';f.w.sessionStorage.setItem('marquee:browse:latestMovies','old');f.sessionSet(key,'current');assert.equal(f.sessionGet(key),'current');f.sessionSet(key,null);assert.equal(f.sessionGet(key),null);assert.equal(f.w.sessionStorage.getItem('marquee:browse:latestMovies'),'old')});
test('preview hold suppresses direct hover queue requests until the menu releases',async t=>{const f=await runtime(t,{home:true});f.Pop.menu={cleanup(){}};f.Pop.queueHover(f.Home.root.querySelector('.mqh-card'));assert.equal(f.Pop.pendingCard,null);f.Pop.menu=null});
test('VF-0037 service grouping cache follows personal visibility edits',async t=>{const f=await runtime(t);let calls=0;f.Data.allServiceTitles=async()=>{calls++;return f.series};await f.Services.groups();f.Prefs.values.libsHidden=['movies'];await f.Services.groups();assert.equal(calls,2)});

test('VF-0026 ordinary cached load waits for the queued save result',async t=>{const f=await runtime(t),p=gate();const post=f.client.ajax;f.client.ajax=async opts=>{await within(p.promise, 10000, 'Waiting for p.promise in check_release_review_browser.cjs');return post(opts)};const saved=f.Prefs.save({motion:'off'});let loaded=false;const load=f.Prefs.load().then(v=>{loaded=true;return v});await f.flush();assert.equal(loaded,false);p.resolve();assert(await saved);assert.equal((await load).motion,'off')});

test('Featured explicit Pause stays paused through pointer exit and home return until Resume',async t=>{const f=await runtime(t,{home:true}),h=f.Home.hero,b=h.pauseButton;assert.equal(b.type,'button');assert.equal(b.tabIndex,0);b.click();assert(h.manualPaused);assert(h.paused);assert.equal(b.getAttribute('aria-label'),'Resume Featured');assert.equal(b.getAttribute('aria-pressed'),null);event(f,h.node,'pointerleave',{pointerType:'mouse'});f.Home.hide();await f.Home.show(f.document.getElementById('indexPage'));await f.advance(18000);assert(h.paused);const n=h.index;b.click();assert(!h.manualPaused);assert.equal(b.getAttribute('aria-label'),'Pause Featured');assert.equal(b.getAttribute('aria-pressed'),null);await f.advance(9000);assert.notEqual(h.index,n)});
for(const retirement of ['Pause','manual selection'])test('M-4 a retired Featured wake cannot advance after '+retirement,async t=>{
 const f=await runtime(t,{home:true}),hero=f.Home.hero;
 assert(hero.items.length>2);
 const active=()=>hero.stage.querySelector('.mqh-slide.is-active');
 const original=active(),duration=hero.endsAt-f.w.performance.now(),deadline=f.w.Date.now()+duration;
 const due=[...f.timers].filter(([,timer])=>timer.at===deadline);
 assert.equal(due.length,1);
 const [[retired,wake]]=due;
 await f.advance(1000);
 if(retirement==='Pause')hero.pauseButton.click();
 else hero.dots.children[1].click();
 const selected=active();
 if(retirement==='Pause')assert.equal(selected,original);
 else assert.notEqual(selected,original);
 assert(!f.timers.has(retired),'changing the countdown releases the old timeout');
 await f.advance(duration-1000);
 wake.fn();await f.flush();
 assert.equal(active(),selected,'the queued wake cannot change the selected Featured title');
 if(retirement==='Pause'){
  hero.pauseButton.click();
  assert.equal(hero.endsAt-f.w.performance.now(),duration-1000,'Resume retains the original countdown remainder');
 }
 const remaining=hero.endsAt-f.w.performance.now();
 assert(remaining>0);
 await f.advance(remaining-1);assert.equal(active(),selected);
 await f.advance(1);assert.notEqual(active(),selected,'the current countdown advances exactly at its own deadline');
});
test('VF-0056 personal look clamps follow the shared range table',async t=>{const f=await runtime(t,{config:{ranges:{cornerRadius:{min:2,max:30},glassBlur:{min:3,max:42}}}});const a=f.Look.tokens({radius:-1,blur:99}),b=f.Look.tokens({radius:99,blur:-1});assert.equal(a['--mq-radius'],'2px');assert.equal(a['--mq-blur'],'42px');assert.equal(b['--mq-radius'],'30px');assert.equal(b['--mq-blur'],'3px')});
test('M-5 Customize and appearance retain the complete schema fallback when public limits are absent',async t=>{
 const f=await runtime(t,{home:true,response:route=>route==='Velvetfin/Settings'?
  {defaultHidden:[],heroCollection:'Chosen collection',heroTag:'Chosen tag'}:undefined});
 await f.Customize.show();
 const panel=f.document.querySelector('.mqx-panel');
 assert.deepEqual([...panel.querySelectorAll('input[type=range]')].map(input=>[input.min,input.max]),[['0','32'],['0','48']]);
 assert.deepEqual([...panel.querySelectorAll('[aria-label="Featured titles"] option')].map(option=>[option.value,option.textContent]),[
  ['auto','Balanced mix'],['latest','Newly added (unwatched only)'],['favorites','My List'],
  ['random','Surprise me (unwatched only)'],['collection','Featured collection'],['tag','Featured tag']
 ]);
 const tokens=f.Look.tokens({radius:100,blur:100});
 assert.equal(tokens['--mq-radius'],'32px');assert.equal(tokens['--mq-blur'],'48px');
 const select=panel.querySelector('[aria-label="Featured titles"]');
 select.value='tag';event(f,select,'change');panel.querySelector('.mqx-done').click();await f.flush();await f.Prefs.load(true);
 assert.equal(f.Prefs.values.hero,'tag');
});
test('VF-0059 configured collection remains a personal choice when dashboard uses Balanced mix',async t=>{const f=await runtime(t,{home:true,response:r=>r==='Velvetfin/Settings'?{defaultHidden:[],heroCollection:'Chosen set'}:undefined});await f.Customize.show();const select=f.document.querySelector('[aria-label="Featured titles"]');assert([...select.options].some(o=>o.value==='collection'));select.value='collection';event(f,select,'change');f.document.querySelector('.mqx-done').click();await f.flush();assert.equal(f.Prefs.values.hero,'collection');await f.Prefs.load(true);assert.equal(f.Prefs.values.hero,'collection')});
test('VF-0031 native LibraryChanged coalesces refresh without starvation and releases the previous account subscription',async t=>{let callback,off=0;const f=await runtime(t,{beforeRun:(w,client)=>{client.subscribe=(types,fn)=>{if(types.includes('UserDataChanged'))return()=>{};assert.deepEqual(Array.from(types),['LibraryChanged']);callback=fn;return ()=>off++}}});assert(callback);f.Visibility.viewsAt=f.w.Date.now();let refreshes=0;f.Home.refreshAll=()=>{refreshes++};callback();assert.equal(f.Visibility.viewsAt,0);await f.advance(4000);callback();await f.advance(999);assert.equal(refreshes,0);await f.advance(1);assert.equal(refreshes,1,'one refresh starts five seconds after the first event');callback();f.Visibility.reset();assert.equal(off,1);await f.advance(5000);assert.equal(refreshes,1,'reset cancels the old subscription timer');f.Visibility.viewsAt=123;callback();assert.equal(f.Visibility.viewsAt,123)});
test('VF-0031 unavailable websocket subscription never blocks home rendering',async t=>{const f=await runtime(t,{home:true,beforeRun:(w,client)=>{client.subscribe=()=>{throw Error('unavailable')}}});assert(f.Home.hero.items.length)});
test('M-4 a retired visibility notification cannot consume the replacement actor’s refresh',async t=>{
 const subscriptions=[];
 const f=await runtime(t,{beforeRun(_w,client){
  client.subscribe=(types,callback)=>{if(types.includes('LibraryChanged'))subscriptions.push(callback);return()=>{};};
 }});
 const windows=()=>[...f.timers].filter(([,timer])=>timer.at===f.w.Date.now()+5000);
 const refreshes=[];
 f.Home.refreshAll=()=>refreshes.push(f.w.Date.now());
 assert.equal(subscriptions.length,1);
 subscriptions[0]();
 const retired=windows();
 assert.equal(retired.length,1);
 await f.advance(1000);
 f.setUser('replacement');f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
 f.Visibility.watchClient();
 assert.equal(subscriptions.length,2);
 assert.equal(f.Visibility.settingsKnown(),false,'the replacement is waiting on library settings');
 assert.equal(f.timers.has(retired[0][0]),false,'account retirement cancels its window');
 subscriptions[1]();
 const current=windows();
 assert.equal(current.length,1);
 const deadline=current[0][1].at;
 await f.advance(4000);
 retired[0][1].fn();
 assert.deepEqual(refreshes,[],'the already queued old callback cannot refresh early');
 await f.advance(999);
 assert.deepEqual(refreshes,[]);
 await f.advance(1);
 assert.deepEqual(refreshes,[deadline],'the current actor still refreshes at its own deadline');
});
test('VF-0031 replacement API client releases the old notification listener before subscribing',async t=>{let off=0,subscribed=0;const f=await runtime(t,{beforeRun:(w,client)=>{client.subscribe=(types)=>{if(types.includes('UserDataChanged'))return()=>{};subscribed++;return()=>off++}}});f.w.ApiClient={...f.client};f.Visibility.watchClient();assert.equal(off,1);assert.equal(subscribed,2);f.Visibility.reset();assert.equal(off,2)});
test('browse dialog observers disconnect on URL clear, replacement, and repeated cycles',async t=>{
 const live=new Set();
 const f=await runtime(t,{home:true,beforeRun(w){const Native=w.MutationObserver;w.MutationObserver=class extends Native{observe(...args){live.add(this);return super.observe(...args)}disconnect(){live.delete(this);return super.disconnect()}}}});
 f.Browse.open('latestMovies');await f.flush();
 const add=()=>{const container=f.el('div',{class:'dialogContainer'},f.el('div',{class:'dialog'}));f.document.body.append(container);return container};
 const hold=()=>{f.w.history.replaceState({},'','#/home');f.Browse.sync();assert(f.Browse.dialogHold);return f.Browse.dialogHold};
 const clear=()=>{f.w.history.replaceState({},'','#/home?mq=latestMovies');f.Browse.sync()};
 for(let i=0;i<20;i++){
  const one=add(),first=hold();assert(live.has(first.observer));
  one.classList.add('hide');one.firstElementChild.classList.add('hide');const two=add(),second=hold();assert.notEqual(second,first);assert(!live.has(first.observer),'replacement must disconnect previous observer');
  clear();assert(!live.has(second.observer),'URL clear must disconnect current observer');one.remove();two.remove();await f.flush();
 }
});
test('browse dialog and menu releases respect ownership',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();
 f.Pop.holdForMenu();const menu=f.el('div',{class:'actionSheet'});f.document.body.append(menu);event(f,menu,'open');
 const dialog=f.el('div',{class:'dialogContainer'},f.el('div',{class:'dialog'}));f.document.body.append(dialog);f.w.history.replaceState({},'','#/home');f.Browse.sync();const held=f.Browse.dialogHold;assert(held);
 event(f,menu,'close');assert.equal(f.Browse.dialogHold,held,'an unrelated menu release must not clear the browse hold');
 f.w.history.replaceState({},'','#/home');f.setUser('other');dialog.remove();await f.flush();assert.equal(f.Browse.dialogHold,null);assert.equal(f.w.location.hash,'#/home','old actor must not restore its feed URL');
});
test('a menu from a previous actor cannot restore its browse URL',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();f.Pop.holdForMenu();
 const menu=f.el('div',{class:'actionSheet'});f.document.body.append(menu);event(f,menu,'open');
 f.w.history.replaceState({},'','#/home');f.setUser('other');event(f,menu,'close');assert.equal(f.w.location.hash,'#/home');
});

// Exercise the rendered See all control and native router event, including
// the time before the one-second account monitor runs.
async function openDialogReviewFeed(t) {
 const f=await runtime(t,{home:true});
 const seeAll=f.document.querySelector('[data-row="latestMovies"] .mqh-row-link');
 assert(seeAll);seeAll.click();await f.flush();assert.equal(f.Browse.urlKey(),'latestMovies');return f;
}
function nativeDialogHomeRoute(f) {
 f.w.history.replaceState({},'','#/home');f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
}
function addReviewModal(f) {
 const modal=f.el('div',{class:'MuiModal-root',role:'dialog'});f.document.body.append(modal);return modal;
}
test('browse holds the remaining nested native modal until its dismissal',async t=>{
 const f=await openDialogReviewFeed(t),first=addReviewModal(f);nativeDialogHomeRoute(f);
 assert.equal(f.Browse.dialogHold.dialog,first);
 const nested=addReviewModal(f);f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
 first.remove();await f.flush();assert(nested.isConnected);
 assert.equal(f.w.location.hash,'#/home','a surviving native modal retains its temporary history entry');
 assert.equal(f.Browse.dialogHold.dialog,nested);
 nested.remove();await f.flush();assert.equal(f.Browse.dialogHold,null);assert.equal(f.Browse.urlKey(),'latestMovies');
});
test('a dialog opened after an account change cannot adopt the previous browse owner',async t=>{
 const f=await openDialogReviewFeed(t),actor=f.Home.root._mqActor;f.setUser('other');assert(!f.Data.sessionLifetime.isActive(actor));
 const modal=addReviewModal(f);nativeDialogHomeRoute(f);modal.remove();await f.flush();
 assert.equal(f.w.location.hash,'#/home','old feed must not write mq before the account monitor runs');
 assert.equal(f.Browse.dialogHold,null);f.intervals[0]();await f.flush();assert.equal(f.Browse.dialogHold,null);
});
test('account monitor teardown disconnects an existing dialog hold',async t=>{
 const f=await openDialogReviewFeed(t),modal=addReviewModal(f);nativeDialogHomeRoute(f);
 const held=f.Browse.dialogHold;assert(held);let disconnected=false;
 const disconnect=held.observer.disconnect.bind(held.observer);held.observer.disconnect=()=>{disconnected=true;disconnect()};
 f.setUser('other');f.intervals[0]();await f.flush();assert(disconnected);assert.equal(f.Browse.dialogHold,null);
 modal.remove();await f.flush();assert.equal(f.w.location.hash,'#/home');
});
test('Browse sync disconnects a retired actor dialog hold before the account monitor runs',async t=>{
 const f=await openDialogReviewFeed(t),modal=addReviewModal(f);
 nativeDialogHomeRoute(f);
 const held=f.Browse.dialogHold,feed=f.Browse.node;
 assert.equal(held.dialog,modal);
 let disconnects=0;
 const disconnect=held.observer.disconnect.bind(held.observer);
 held.observer.disconnect=()=>{disconnects++;disconnect();};

 f.setUser('other');
 assert.equal(f.Data.sessionLifetime.isActive(held.actor),false);
 // Synchronize the retained feed while the modal stays mounted and before any
 // observer callback or account maintenance can perform the cleanup for it.
 f.Browse.sync();
 assert(f.Browse.node===feed,'the account monitor has not removed the feed');
 assert.equal(disconnects,1,'retired actor observer is disconnected synchronously');
 assert.equal(f.Browse.dialogHold,null);

 modal.remove();
 await f.flush();
 assert.equal(f.w.location.hash,'#/home');
 assert.equal(f.Browse.dialogHold,null);
 assert.equal(disconnects,1);
});
test('a context menu opened after an account change cannot adopt the previous browse owner',async t=>{
 const f=await openDialogReviewFeed(t),card=f.Browse.node.querySelector('.mqh-card');assert(card);f.setUser('other');
 event(f,card,'contextmenu');assert.equal(f.Pop.menu,null);
 const menu=f.el('div',{class:'actionSheet'});f.document.body.append(menu);event(f,menu,'open');nativeDialogHomeRoute(f);
 event(f,menu,'close');await f.flush();assert.equal(f.w.location.hash,'#/home');assert.equal(f.Browse.dialogHold,null);
});
test('native menu dismissal preserves a remaining nested modal history entry',async t=>{
 const f=await openDialogReviewFeed(t),card=f.Browse.node.querySelector('.mqh-card');assert(card);
 event(f,card,'contextmenu');assert(f.Pop.menu);
 const menu=f.el('div',{class:'actionSheet'});f.document.body.append(menu);event(f,menu,'open');nativeDialogHomeRoute(f);
 const nested=addReviewModal(f);event(f,menu,'close');await f.flush();assert.equal(f.Pop.menu,null);
 assert.equal(f.w.location.hash,'#/home');assert.equal(f.Browse.dialogHold.dialog,nested);
 nested.remove();await f.flush();assert.equal(f.Browse.dialogHold,null);assert.equal(f.Browse.urlKey(),'latestMovies');
});
