const { within } = require('../../tools/test_support.cjs');
'use strict';
// Behavioral server-boundary fixtures only; no native API or performance qualification.
const {test:nativeTest}=require('node:test'),assert=require('node:assert/strict');
const test=(name,body)=>nativeTest(name,{timeout:15000},body);
const {runtime}=require('../../tools/dom_runtime.cjs');
const MOVIE='11111111111111111111111111111111',EMPTY='22222222222222222222222222222222',HIDDEN='33333333333333333333333333333333';
const plain=value=>JSON.parse(JSON.stringify(value)),gate=()=>{let resolve;const promise=new Promise(done=>resolve=done);return{resolve,promise};};
const probe=query=>query.EnableTotalRecordCount==='true'&&query.Limit==='1'&&query.EnableImages==='false'&&query.EnableUserData==='false';
const calls=f=>f.requests.slice(f.offset).filter(row=>row.route==='Items'),probes=f=>calls(f).filter(row=>probe(row.query)),ordinary=f=>calls(f).filter(row=>!probe(row.query)&&row.query.ParentId===EMPTY&&row.query.Limit!=='100000'&&!(row.query.Limit==='5000'&&row.query.EnableTotalRecordCount==='true'));
const params=extra=>({IncludeItemTypes:'Movie',Recursive:true,SortBy:'DateCreated,SortName',SortOrder:'Descending',Limit:24,...extra});
async function fixture(t,{collectionType='mixed',reply,emptyData=false}={}){
 const state={views:[{Id:MOVIE,Name:'Visible Movies',CollectionType:'movies'},{Id:EMPTY,Name:'Ambiguous Library',...(collectionType===null?{}:{CollectionType:collectionType})},{Id:HIDDEN,Name:'Hidden Library',CollectionType:'movies'}],emptyData,probeReads:0,reply:reply||(()=>({Items:[],TotalRecordCount:0})),libraryChanged:null};
 const item=(parent,type='Movie')=>({Id:(parent===EMPTY?'empty-visible-':'movie-visible-')+type,Name:parent===EMPTY?'Current native item':'Visible movie',SortName:'Visible movie',Type:type,MediaType:'Video',ServerId:'server',ImageTags:{Primary:'tag'}});
 const f=await runtime(t,{beforeRun(_w,client){client.subscribe=(_names,handler)=>{state.libraryChanged=handler;return()=>{};};},response:async(route,q)=>{
  if(route==='DisplayPreferences/velvetfin')return{CustomPrefs:{home:'on',libsCustom:'1',libsHidden:HIDDEN}};
  if(route==='Velvetfin/Settings')return{defaultHidden:[]};
  if(route==='UserViews')return{Items:structuredClone(state.views)};
  if(route!=='Items')return undefined;
  const query=Object.fromEntries(q),parent=q.get('ParentId');
  if(parent===HIDDEN)return{Items:[],TotalRecordCount:0};
  if(probe(query)){state.probeReads++;return state.reply(query,state.probeReads);}
  const types=(q.get('IncludeItemTypes')||'Movie').split(','),type=types[0];
  if(parent===EMPTY&&state.ordinaryReply)return state.ordinaryReply(query);
  let Items=parent===EMPTY?(state.emptyData?[item(EMPTY,type)]:[]):parent===MOVIE&&types.includes('Movie')?[item(MOVIE)]:[];
  if(q.has('Ids'))Items=Items.filter(row=>q.get('Ids').split(',').includes(row.Id));
  return{Items,TotalRecordCount:Items.length};
 }});
 await f.Prefs.load();await f.PrivateSettings.load();await f.Visibility.ready();f.offset=f.requests.length;return Object.assign(f,{state,item});
}

// proves: VF-0464
test('six filtered typed feeds replace six empty-parent queries with one exact native count probe',async t=>{
 const f=await fixture(t),feeds=[params({SortBy:'DateCreated',IsPlayed:false}),params({IncludeItemTypes:'Series',SortBy:'DateLastContentAdded'}),params(),params({SortBy:'PremiereDate',MinPremiereDate:'2026-01-01'}),params({IncludeItemTypes:'Episode',SortBy:'PremiereDate',Fields:'SeriesId,PremiereDate'}),params({IncludeItemTypes:'Series',SortBy:'DateLastContentAdded,SortName'})];
 const results=[];for(const query of feeds)results.push(plain(await f.Data.items(query)));
 assert.deepEqual(results.map(rows=>rows.map(row=>row.Id)),[['movie-visible-Movie'],[],['movie-visible-Movie'],['movie-visible-Movie'],[],[]]);
 assert.equal(probes(f).length,1);assert.equal(ordinary(f).length,0);assert.equal(calls(f).length,4,'Three ordinary Movie queries plus one probe save five requests against the six-query empty-parent fanout');
 assert.deepEqual(probes(f)[0].query,{userId:'viewer',ParentId:EMPTY,Recursive:'true',IncludeItemTypes:'Movie,Series,Episode,Video,MusicVideo',StartIndex:'0',Limit:'1',Fields:'',EnableImages:'false',EnableUserData:'false',EnableTotalRecordCount:'true'});
 const movieQueries=calls(f).filter(row=>row.query.ParentId===MOVIE);for(const [index,query]of feeds.filter(query=>query.IncludeItemTypes==='Movie').entries())for(const [key,value]of Object.entries(query))assert.equal(movieQueries[index].query[key],String(value),'Ordinary typed query keeps '+key);
 assert.equal(calls(f).some(row=>row.query.ParentId===HIDDEN),false,'The parent probe never asks for a hidden library');
});

const unknowns=[['nonempty',()=>({Items:[{Id:'present',Name:'Present',Type:'Movie'}],TotalRecordCount:1})],['missing total',()=>({Items:[]})],['negative total',()=>({Items:[],TotalRecordCount:-1})],['contradictory zero',()=>({Items:[{Id:'present',Name:'Present',Type:'Movie'}],TotalRecordCount:0})],['malformed envelope',()=>({Items:null,TotalRecordCount:0})],['failed native read',()=>{throw Error('unit-only metadata failure');}]];
for(const [name,reply] of unknowns)test(name+' never suppresses normal typed results or repeatedly probes the same stable parent',async t=>{
 const f=await fixture(t,{reply,emptyData:true});for(let attempt=0;attempt<2;attempt++){const result=plain(await f.Data.items(params()));assert(result.some(row=>row.Id==='empty-visible-Movie'));}
 assert.equal(probes(f).length,1);assert.equal(ordinary(f).length,2);
});

for(const collectionType of [null,'homevideos'])test('ambiguous '+collectionType+' is only a probe candidate, never an emptiness assumption',async t=>{
 const f=await fixture(t,{collectionType,reply:()=>({Items:[{Id:'native',Type:'Movie'}],TotalRecordCount:1}),emptyData:true});assert(plain(await f.Data.items(params())).some(row=>row.Id==='empty-visible-Movie'));assert.equal(probes(f).length,1);
});

for(const query of [params({Ids:'empty-visible-Movie'}),params({IncludeItemTypes:'Season'}),params({IncludeItemTypes:undefined})])test('explicit IDs or unsupported/absent item types bypass the parent probe '+JSON.stringify(query),async t=>{
 const f=await fixture(t,{emptyData:true});const result=plain(await f.Data.items(query));assert(result.some(row=>row.Id.startsWith('empty-visible-')));assert.equal(probes(f).length,0);assert.equal(ordinary(f).length,1);
});

for(const collectionType of ['movies','tvshows'])test('known '+collectionType+' libraries add no speculative metadata request',async t=>{
 const f=await fixture(t,{collectionType,emptyData:true}),type=collectionType==='movies'?'Movie':'Series';assert(plain(await f.Data.items(params({IncludeItemTypes:type}))).some(row=>row.Id==='empty-visible-'+type));assert.equal(probes(f).length,0);
});

test('simultaneous same-actor feeds coalesce only their metadata read and preserve independent filtered results',async t=>{
 const entered=gate(),held=gate(),f=await fixture(t,{reply:()=>{entered.resolve();return held.promise;}}),a=f.Data.items(params()),b=f.Data.items(params({IsPlayed:false}));await within(entered.promise, 10000, 'Waiting for entered.promise in check_empty_parent_budget.cjs');held.resolve({Items:[],TotalRecordCount:0});const results=await Promise.all([a,b]);assert(results.every(rows=>rows.some(row=>row.Id==='movie-visible-Movie')));assert.equal(probes(f).length,1);assert.equal(ordinary(f).length,0);
});

test('M-4 retiring a session releases every waiter of a shared empty-library probe',async t=>{
 const entered=gate(),held=gate();
 const f=await fixture(t,{reply:(_query,read)=>{
  if(read!==1)return {Items:[{Id:'replacement-title'}],TotalRecordCount:1};
  entered.resolve();
  return held.promise;
 }});
 const released=[];
 const watch=(query,index)=>f.Data.items(query).then(rows=>{released.push(index);return plain(rows);});
 const first=watch(params(),1),second=watch(params({IsPlayed:false}),2);
 await within(entered.promise,10000,'Waiting for the shared native count probe');
 await f.flush();
 assert.equal(probes(f).length,1);
 f.setUser(null);
 f.w.history.replaceState({},'','#/login');
 f.w.dispatchEvent(new f.w.Event('hashchange'));
 await f.flush();
 const releasedBeforeResponse=[...released].sort();
 const requestsBeforeResponse=f.requests.length;
 held.resolve({Items:[],TotalRecordCount:0});
 assert.deepEqual(await Promise.all([first,second]),[[],[]]);
 assert.deepEqual(releasedBeforeResponse,[1,2],'both feeds release while the retired native GET is pending');
 assert.equal(f.requests.slice(requestsBeforeResponse).some(({route,query})=>route==='Items'&&query.ParentId===EMPTY),false);
 f.state.emptyData=true;
 f.setUser('other-user');
 f.w.history.replaceState({},'','#/home');
 f.w.dispatchEvent(new f.w.Event('hashchange'));
 assert(plain(await f.Data.items(params())).some(row=>row.Id==='empty-visible-Movie'));
 assert.deepEqual(probes(f).map(row=>row.query.userId),['viewer','other-user']);
});

for(const change of ['user','client','hidden','views'])test(change+' during a held native probe prevents dispatch of the stale parent plan',async t=>{
 const entered=gate(),held=gate(),f=await fixture(t,{reply:()=>{entered.resolve();return held.promise;}}),pending=f.Data.items(params());await within(entered.promise, 10000, 'Waiting for entered.promise in check_empty_parent_budget.cjs');
 if(change==='user')f.setUser('other-user');else if(change==='client')f.w.ApiClient={...f.client};else if(change==='hidden')f.Prefs.values.libsHidden=[HIDDEN,EMPTY];else{f.Visibility.viewsAt=0;await f.Visibility.getViews();}
 const offset=f.requests.length;held.resolve({Items:[],TotalRecordCount:0});
 if(change==='hidden')await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
 else if(change==='views'){assert(plain(await pending).some(row=>row.Id==='movie-visible-Movie'));assert(f.requests.slice(offset).some(row=>row.route==='Items'&&row.query.ParentId===EMPTY&&!probe(row.query)),'An unchanged refreshed view must recheck the parent rather than reuse an old empty proof');return;}
 else assert.deepEqual(plain(await pending),[]);
 assert.equal(f.requests.slice(offset).filter(row=>row.route==='Items'&&row.query.ParentId===EMPTY&&!probe(row.query)).length,0,'No old typed query starts after its owner/visibility changed');
});

for(const refresh of ['home','views','reset','library event','browse fresh','expiry'])test(refresh+' invalidates an earlier complete empty-parent result through the public lifecycle',async t=>{
 const f=await fixture(t);await f.Data.items(params());assert.equal(probes(f).length,1);f.state.emptyData=true;f.state.reply=()=>({Items:[{Id:'new',Name:'New',Type:'Movie'}],TotalRecordCount:1});
 if(refresh==='home')f.Home.refreshAll();else if(refresh==='views'){f.Visibility.viewsAt=0;await f.Visibility.getViews();}else if(refresh==='reset')f.Visibility.reset();else if(refresh==='library event'){assert.equal(typeof f.state.libraryChanged,'function');f.state.libraryChanged();}else if(refresh==='browse fresh')f.Browse.open('latestMovies',{fresh:true});else await f.advance(300001);
 assert(plain(await f.Data.items(params())).some(row=>row.Id==='empty-visible-Movie'));assert.equal(probes(f).length,2);assert.equal(ordinary(f).length,1);
});

test('an older released probe cannot replace a newer nonempty result or suppress newly returned data',async t=>{
 const entered=gate(),held=gate(),f=await fixture(t,{emptyData:true,reply:(_q,read)=>{if(read===1){entered.resolve();return held.promise;}return{Items:[{Id:'new',Name:'New',Type:'Movie'}],TotalRecordCount:1};}}),old=f.Data.items(params());await within(entered.promise, 10000, 'Waiting for entered.promise in check_empty_parent_budget.cjs');f.Home.refreshAll();assert(plain(await f.Data.items(params())).some(row=>row.Id==='empty-visible-Movie'));held.resolve({Items:[],TotalRecordCount:0});const oldResult=plain(await old);assert(!oldResult.length||oldResult.some(row=>row.Id==='empty-visible-Movie'));assert(plain(await f.Data.items(params())).some(row=>row.Id==='empty-visible-Movie'));assert.equal(probes(f).length,2);
});

test('library metadata, Customize choices and direct paged Browse remain independent of the optional empty hint',async t=>{
 const f=await fixture(t),before=plain(await f.Visibility.getViews());await f.Data.items(params());assert.deepEqual(plain(await f.Visibility.getViews()),before);assert.deepEqual(plain(await f.Data.libraries()),before);assert.deepEqual(plain(await f.Visibility.feedViews()),before);const prior=probes(f).length;await f.Data.page(params({ParentId:EMPTY}),0,24);assert.equal(probes(f).length,prior);assert.equal(ordinary(f).length,1,'An explicit Browse page still performs its own ordinary native query');
});
// proves: VF-0464
for(const id of [undefined,'   ',23])test('malformed visible parent '+String(id)+' never escapes into a global or undefined-parent Items query',async t=>{
 const f=await fixture(t);f.state.views[1]={Id:id,Name:'Malformed native view',CollectionType:'mixed'};f.Visibility.viewsAt=0;await f.Visibility.getViews();const offset=f.requests.length;await f.Data.items(params());
 for(const request of f.requests.slice(offset).filter(row=>row.route==='Items')){assert.equal(typeof request.query.ParentId,'string');assert(request.query.ParentId.trim());assert([MOVIE,HIDDEN].includes(request.query.ParentId),'Only an actual valid owned parent may be sent, never a coerced malformed descriptor');}
});
// proves: VF-0464
test('a descriptor changed in place to a hidden parent during the probe never dispatches a newly hidden query',async t=>{
 const entered=gate(),held=gate(),f=await fixture(t,{reply:()=>{entered.resolve();return held.promise;}}),pending=f.Data.items(params());await within(entered.promise, 10000, 'Waiting for entered.promise in check_empty_parent_budget.cjs');f.Visibility.views.find(view=>view.Id===EMPTY).Id=HIDDEN;const offset=f.requests.length;held.resolve({Items:[],TotalRecordCount:0});await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.equal(f.requests.slice(offset).filter(row=>row.route==='Items'&&row.query.ParentId===HIDDEN).length,0,'The selected parent ID is immutable across an awaited probe, even when its containing array is reused');
});
// proves: VF-0464
for(const mutation of ['remove'])test('descriptor '+mutation+' during a held nonempty probe cannot dispatch the obsolete parent',async t=>{
 const entered=gate(),held=gate(),f=await fixture(t,{reply:()=>{entered.resolve();return held.promise;}}),pending=f.Data.items(params());await within(entered.promise, 10000, 'Waiting for entered.promise in check_empty_parent_budget.cjs');const index=f.Visibility.views.findIndex(view=>view.Id===EMPTY);f.Visibility.views.splice(index,1);const offset=f.requests.length;held.resolve({Items:[{Id:'present',Name:'Present',Type:'Movie'}],TotalRecordCount:1});await assert.rejects(pending,error=>error.name==='VisibilityChangedError');assert.equal(f.requests.slice(offset).filter(row=>row.route==='Items'&&row.query.ParentId===EMPTY).length,0);
});
// proves: VF-0464
for(const mutation of ['hidden ID'])test('descriptor '+mutation+' while an ordinary typed query is held cannot merge its obsolete DTO',async t=>{
 const f=await fixture(t,{reply:()=>({Items:[{Id:'present',Name:'Present',Type:'Movie'}],TotalRecordCount:1}),emptyData:true}),entered=gate(),held=gate();f.state.ordinaryReply=()=>{entered.resolve();return held.promise;};const pending=f.Data.items(params());await within(entered.promise, 10000, 'Waiting for entered.promise in check_empty_parent_budget.cjs');const index=f.Visibility.views.findIndex(view=>view.Id===EMPTY);f.Visibility.views[index].Id=HIDDEN;held.resolve({Items:[{...f.item(EMPTY),Id:'obsolete-private-dto'}],TotalRecordCount:1});await assert.rejects(pending,error=>error.name==='VisibilityChangedError');
});
// proves: VF-0464
test('cached pending probe consumers cannot reuse a proof after the views generation changes',async t=>{
 const entered=gate(),held=gate(),f=await fixture(t,{reply:(_q,read)=>{if(read===1){entered.resolve();return held.promise;}return{Items:[{Id:'new',Name:'New',Type:'Movie'}],TotalRecordCount:1};}}),first=f.Data.items(params());await within(entered.promise, 10000, 'Waiting for entered.promise in check_empty_parent_budget.cjs');const second=f.Data.items(params({IsPlayed:false}));await f.flush();assert.equal(probes(f).length,1);f.Visibility.viewsAt=0;await f.Visibility.getViews();held.resolve({Items:[],TotalRecordCount:0});for(const result of await Promise.all([first,second]))assert(plain(result).some(row=>row.Id==='movie-visible-Movie'));assert.equal(ordinary(f).length,2,'refreshed views trigger ordinary queries instead of using the stale empty proof');f.state.emptyData=true;assert(plain(await f.Data.items(params())).some(row=>row.Id==='empty-visible-Movie'));assert.equal(probes(f).length,2);
});

// Invalid, hidden and stale parent candidates never authorize a Native query.
// proves: VF-0464
test('empty-parent ownership rejects malformed, hidden and stale view candidates without dispatch',async t=>{
 const f=await fixture(t),scope=f.Data.scope(),visible=f.Visibility.views.find(v=>v.Id===EMPTY),hidden=f.Visibility.views.find(v=>v.Id===HIDDEN),before=f.requests.length;
 for(const view of [null,{}, {Id:''}, {Id:42},hidden])assert.equal(await f.Data.emptyParent(view,params(),scope),false);
 assert.equal(f.requests.length,before,'malformed or hidden candidates must not dispatch');
 f.setUser('other-user');assert.equal(await f.Data.emptyParent(visible,params(),scope),false);assert.equal(f.requests.length,before,'stale actor cannot dispatch an old parent');
});
