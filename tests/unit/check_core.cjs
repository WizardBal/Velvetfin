const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setup}=require('../../tools/test_support.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function apiFixture(){
 const f=setup({stubNextUp:false}),requests=[];
 f.client.getUrl=(path,params)=>{requests.push({path,params});return path;};
 f.client.getJSON=async()=>({Items:[]});
 return {...f,requests};
}
test('visibility with no hidden libraries adds no request or latency barrier, even if UserViews never responds',async()=>{
 const f=apiFixture();f.client.getJSON=()=>new Promise(()=>{});
 await f.Visibility.ready();
 assert.equal(f.requests.length,0);assert.equal(f.Visibility.index.size,0);
 assert.deepEqual(plain(await f.Visibility.verified([{Id:'movie'}],f.Data.scope())),[{Id:'movie'}]);
});
// proves: VF-0362
test('concurrent library-list readers share one delayed request and reuse its result',async()=>{
 const f=apiFixture(),gate=deferred();f.client.getJSON=()=>gate.promise;
 const a=f.Visibility.getViews(),b=f.Visibility.getViews();assert.equal(a,b);await Promise.resolve();assert.equal(f.requests.length,1);
 gate.resolve({Items:[{Id:'movies',CollectionType:'movies'}]});await a;await f.Visibility.getViews();assert.equal(f.requests.length,1);
});
test('UserViews retains native descriptors and keeps the same array for an equivalent refresh',async()=>{
 const f=apiFixture(),first=[{Id:23,Name:null,CollectionType:'movies'}];
 f.client.getJSON=async()=>({Items:first,TotalRecordCount:'1'});
 assert.equal(await f.Visibility.getViews(),first);
 assert.equal(f.Visibility.views[0],first[0]);
 assert.equal(await f.Data.libraries(),first,'the Home loader receives the original native descriptors');

 const equivalent=first.map(view=>({...view}));
 f.Visibility.viewsAt=0;
 f.client.getJSON=async()=>({Items:equivalent});
 assert.equal(await f.Visibility.getViews(),first);
 assert.equal(f.Visibility.views[0],first[0]);

 const changed=[{...first[0],Name:'Renamed native descriptor'}];
 f.Visibility.viewsAt=0;
 f.client.getJSON=async()=>({Items:changed});
 assert.equal(await f.Visibility.getViews(),changed);
 assert.equal(f.Visibility.views[0],changed[0]);
 assert.deepEqual(f.requests.map(request=>request.path),['UserViews','UserViews','UserViews']);
});
test('a late library list from the previous account cannot repopulate a reset cache',async()=>{
 const f=apiFixture(),gate=deferred();f.client.getJSON=()=>gate.promise;const request=f.Visibility.getViews();await Promise.resolve();
 f.switchUser();f.Visibility.reset();gate.resolve({Items:[{Id:'old-private-library'}]});assert.deepEqual(plain(await request),[]);assert.equal(f.Visibility.views,null);
});
test('failed library-list requests release the pending slot and retry successfully',async()=>{
 const f=apiFixture();f.client.getJSON=async()=>{throw Error('offline');};await assert.rejects(f.Visibility.getViews(),/offline/);assert.equal(f.Visibility.viewsLoading,null);
 f.client.getJSON=async()=>({Items:[]});await f.Visibility.getViews();assert.equal(f.requests.length,2);
});
test('signed-out library-list readers do no network work and receive no cached private libraries',async()=>{
 const f=apiFixture();f.Visibility.views=[{Id:'private'}];f.client.getCurrentUserId=()=>null;
 assert.deepEqual(plain(await f.Visibility.getViews()),[]);assert.equal(f.requests.length,0);
 f.window.ApiClient=null;assert.deepEqual(plain(await f.Visibility.getViews()),[]);
});
test('clearing hidden libraries cancels ownership of a pending hidden index',async()=>{
 const f=apiFixture(),gate=deferred();f.Prefs.values={libsHidden:['hidden']};
 f.client.getJSON=()=>gate.promise;
 const old=f.Visibility.ready();f.Prefs.values={libsHidden:[]};await f.Visibility.ready();
 gate.resolve({Items:[{Id:'hidden',CollectionType:'movies'}]});await old;
 assert.equal(f.Visibility.index.size,0);assert.equal(f.Visibility.indexKey,'user|');
});
test('hidden libraries share one library list read and are never read themselves',async()=>{
 const f=apiFixture(),gate=deferred();f.Prefs.values={libsHidden:['hidden']};
 f.client.getJSON=async()=>gate.promise;
 const a=f.Visibility.ready(),b=f.Visibility.ready();assert.equal(a,b);
 gate.resolve({Items:[{Id:'hidden',CollectionType:'tvshows'}]});await a;
 assert.deepEqual(f.requests.map(r=>r.path),['UserViews']);await f.Visibility.ready();assert.equal(f.requests.length,1);
});
for(const [name,params] of [
 ['latest movies',{method:'latest',args:['Movie'],expected:{IncludeItemTypes:'Movie',SortBy:'DateCreated,SortName'}}],
 ['latest shows',{method:'latest',args:['Series'],expected:{IncludeItemTypes:'Series',SortBy:'DateLastContentAdded,SortName'}}],
 ['rewatch',{method:'rewatch',args:[],expected:{Filters:'IsPlayed'}}],
 ['favorites',{method:'myList',args:[],expected:{IsFavorite:true}}],
 ['high ratings',{method:'gems',args:[],expected:{MinCommunityRating:7.5,IsPlayed:false}}],
 ['genre',{method:'genre',args:['Science Fiction'],expected:{GenreIds:'genre-scifi'}}],
 ['decade',{method:'decade',args:[1990],expected:{Years:'1990,1991,1992,1993,1994,1995,1996,1997,1998,1999'}}]
])test('feed '+name+' sends account-scoped query parameters',async()=>{
 const f=apiFixture();f.Data.genreIds.set('Science Fiction','genre-scifi');f.Data.genresFor='user';f.Data.genresOwner=f.client;f.Data.genresServer=f.client.serverId();await f.Data[params.method](...params.args);const q=f.requests.at(-1).params;
 assert.equal(q.userId,'user');for(const [key,value]of Object.entries(params.expected))assert.equal(q[key],value);
 assert.equal(f.requests.length,1);
});
test('native metadata preparation and page rendering do not wait for a pending hover metadata request',async()=>{
 const f=apiFixture();f.setRequest(()=>new Promise(()=>{}));
 const card={getAttribute:name=>name==='data-id'?'movie':null};f.LibraryHover.load(card);
 const html='<div class="card portraitCard"><div class="cardPadder cardPadder-portrait"></div><a class="cardImageContainer" data-src="/Items/movie/Images/Primary?tag=poster"></a></div>';
 const transformed=f.LibraryHover.cardsHtml(html,[{Id:'movie',Type:'Movie',ImageTags:{Primary:'poster',Thumb:'thumb'}}]);
 assert.equal(typeof transformed,'string');assert(transformed.includes('portraitCard'));assert.equal(f.calls(),0);
 await Promise.resolve();assert.equal(f.calls(),1);
});
test('paging respects exact, missing, malformed and empty totals without requesting a duplicate page',async()=>{
 for(const [response,start,limit,next,done,total]of [
 [{Items:[{Id:'1'},{Id:'2'}],TotalRecordCount:2},0,2,2,true,2],
 [{Items:[{Id:'3'},{Id:'4'}]},2,2,4,false,null],
 [{Items:[{Id:'5'},{Id:'6'}],TotalRecordCount:'6'},4,2,6,false,null],
 [{Items:[]},4,2,4,true,null],[{Items:[]},0,48,0,true,null]
 ]){const f=apiFixture();f.client.getJSON=async()=>response;const p=await f.Data.page({},start,limit);
 assert.equal(p.next,next);assert.equal(p.done,done);assert.equal(p.total,total);assert.equal(f.requests.length,1);}
});
test('one visible library pages directly on the server and uses its total',async()=>{
 const f=apiFixture();f.Prefs.values={libsHidden:['hidden']};f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'visible'}];
 f.client.getJSON=async()=>({Items:[{Id:'m'}],TotalRecordCount:1});const p=await f.Data.page({IncludeItemTypes:'Movie'},0,48);
 assert.equal(f.requests[0].params.ParentId,'visible');assert.equal(p.total,1);
});
test('all-hidden pages return empty without a global fallback query',async()=>{
 const f=apiFixture();f.Prefs.values={libsHidden:['hidden']};f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[];
 const p=await f.Data.page({},0,48);assert.equal(p.total,0);assert.equal(f.requests.length,0);assert.deepEqual(plain(await f.Data.items({})),[]);
});
test('next-up missing series, failures and empty responses are safe',async()=>{
 const f=apiFixture();assert.equal(await f.Data.nextUpFor(null),null);assert.equal(f.requests.length,0);
 f.client.getJSON=async()=>{throw Error('server unavailable');};assert.equal(await f.Data.nextUpFor('series'),null);
 f.client.getJSON=async()=>({Items:[]});assert.equal(await f.Data.nextUpFor('series'),null);
});
test('next-up resolves one episode through the existing user permission scope',async()=>{
 const f=apiFixture(),episode={Id:'episode',Type:'Episode',SeriesId:'series',Name:'Next episode'};
 f.client.getJSON=async()=>({Items:[episode]});
 assert.equal(await f.Data.nextUpFor('series'),episode);assert.equal(f.requests[0].params.Limit,1);assert.equal(f.requests[0].params.userId,'user');
});
test('recommendations handle no viewing history and select a series for episode history',async()=>{
 const f=apiFixture();assert.equal(await f.Data.because(),null);
 const similar={Id:'similar'};
 f.client.getJSON=async path=>path==='Items'?{Items:[{Id:'ep',Type:'Episode',SeriesId:'show',SeriesName:'A show'}]}:{Items:[{Id:'show'},similar]};
 const result=await f.Data.because();assert.equal(result.title,'Because you watched A show');assert.deepEqual(plain(result.items),[{Id:'similar'}]);
 assert.equal(result.items[0],similar,'a recommended item retains the native record');
 assert.equal(f.requests.at(-1).path,'Items/show/Similar');
});
test('preferences share one delayed server read and a late result cannot replace another account',async()=>{
 const f=apiFixture(),gate=deferred(),applications=[];f.Prefs.invalidateOwner();f.Prefs.apply=()=>applications.push({theme:f.Prefs.values.theme,themeOn:f.Prefs.themeOn(),current:f.Prefs.hasCurrentValues()});f.client.getJSON=()=>gate.promise;
 const a=f.Prefs.load(),b=f.Prefs.load();assert.equal(a,b);await Promise.resolve();assert.equal(f.requests.length,1);
 f.switchUser();gate.resolve({CustomPrefs:{theme:'off'}});await a;assert.deepEqual(applications,[{theme:'on',themeOn:false,current:false}],'only initial fail-closed defaults may apply');assert.notEqual(f.Prefs.values.theme,'off');
});
test('malformed saved look and unsupported preference values fall back safely',async()=>{
 const f=apiFixture();f.Prefs.invalidateOwner();f.Prefs.apply=()=>{};f.client.getJSON=async()=>({CustomPrefs:{theme:'invalid',look:'{bad',services:'invalid',rowsOff:'gems,mylist'}});
 const values=await f.Prefs.load();assert.equal(values.theme,'on');assert.equal(values.look,null);assert.equal(values.services,null);
 assert(!f.Prefs.rowsOn().includes('gems'));await f.Prefs.load();assert.equal(f.requests.length,1);
});
test('offline preferences retain inert defaults without authorizing a private theme',async()=>{
 const f=apiFixture();f.Prefs.invalidateOwner();f.Prefs.apply=()=>{};f.client.getJSON=async()=>{throw Error('offline');};await f.Prefs.load();assert.equal(f.Prefs.loadedFor,null);assert(f.Prefs.unconfirmed);assert.equal(f.Prefs.values.theme,'on');assert.equal(f.Prefs.hasCurrentValues(),false);assert.equal(f.Prefs.themeOn(),false);
});
test('shuffle is deterministic with a seed, preserves membership and leaves its input untouched',()=>{
 const f=setup(),items=[1,2,3,4,5,6],before=items.slice();
 assert.deepEqual(plain(f.shuffle(items,42)),[2,1,5,6,3,4]);
 for(const seed of [0,1,4294967297])assert.deepEqual(plain(f.shuffle(items,seed)),[5,2,6,3,1,4]);
 assert.deepEqual(plain(f.shuffle(items,-1)),[5,2,4,3,1,6]);
 assert.deepEqual([...f.shuffle(items)].sort(),before);assert.deepEqual(items,before);assert.deepEqual(plain(f.shuffle([],0)),[]);
});
test('deduplication ignores missing keys and keeps the first occurrence',()=>{
 const f=setup();assert.deepEqual(plain(f.uniqueBy([{Id:'a',v:1},{Id:''},{Id:'a',v:2},{Id:'b'}],x=>x.Id)),[{Id:'a',v:1},{Id:'b'}]);
 assert.equal(f.norm('AA-BB'),'aabb');assert.equal(f.norm(null),'');
});
test('duration, resume, watched percentage and special-episode labels cover metadata boundaries',()=>{
 const f=setup(),minute=600000000;
 assert.equal(f.duration(0),'1m');assert.equal(f.duration(60*minute),'1h');assert.equal(f.duration(61*minute),'1h 1m');
 assert.equal(f.remaining({}), '');assert.equal(f.remaining({RunTimeTicks:70*minute,UserData:{PlaybackPositionTicks:5*minute}}),'1h 5m left');
 assert.equal(f.progress({RunTimeTicks:minute,UserData:{PlaybackPositionTicks:minute*2}}),99);assert.equal(f.progress({UserData:{PlayedPercentage:25}}),25);assert.equal(f.progress({}),0);
 assert.equal(f.episodeLabel({Type:'Movie'}),'');assert.equal(f.episodeLabel({Type:'Episode',Name:'No number'}),'No number');
 assert.equal(f.episodeLabel({Type:'Episode',ParentIndexNumber:0,IndexNumber:1}),'Special · E1');
});
for(const mode of ['name','rating','premiere','added','played','relevance'])test('feed sort '+mode+' handles missing metadata, ties and immutable input',()=>{
 const f=setup(),items=[{Id:'b',Name:'Beta',CommunityRating:8,PremiereDate:'2025',DateCreated:'2025',UserData:{LastPlayedDate:'2025'}},{Id:'a',Name:'Alpha',CommunityRating:8,PremiereDate:'2025',DateCreated:'2025',UserData:{LastPlayedDate:'2024'}},{Id:'c'}];
 const before=JSON.stringify(items),out=f.sortItems(items,mode);assert.equal(JSON.stringify(items),before);assert.equal(out.length,3);
 if(['rating','premiere','added'].includes(mode))assert.equal(out[0].Id,'a');
 if(mode==='played')assert.equal(out[0].Id,'b');if(mode==='relevance')assert.equal(out[0].Id,'b');
});
test('look tokens validate inputs, clamp shapes and retain readable foregrounds',()=>{
 const f=setup(),bad=f.Look.tokens({accent:'url(javascript:bad)',radius:999,blur:-8});
 assert.equal(bad['--mq-accent-rgb'],'229 9 20');assert.equal(bad['--mq-radius'],'32px');assert.equal(bad['--mq-blur'],'0px');
 assert.equal(f.Look.luminance([0,0,0]),0);assert.equal(f.Look.luminance([255,255,255]),1);
 for(const accent of ['#000000','#ffffff','#ff0000','#00ff00','#0000ff'])for(const background of ['graphite','black','unknown']){
 const tokens=f.Look.tokens({accent,background,play:'accent',radius:14,blur:24});assert.match(tokens['--mq-play-fg-rgb'],/^\d+ \d+ \d+$/);assert.equal(tokens['--mq-radius'],'14px');}
});
test('accent text uses white or the page background, whichever contrasts more (matches the server)',()=>{
 const f=setup();
 // Same cases as the server harness: the six presets, both sides of the crossover and each background.
 for(const [accent,background,expected] of [['#e50914','graphite','255 255 255'],['#d6d8de','graphite','11 12 15'],['#0a84ff','graphite','11 12 15'],
  ['#2ec4b6','graphite','11 12 15'],['#bf5af2','graphite','11 12 15'],['#ff8a00','graphite','11 12 15'],['#767676','graphite','255 255 255'],
  ['#7a7a7a','graphite','11 12 15'],['#767676','oled','0 0 0'],['#767676','midnight','255 255 255'],['#000aff','graphite','255 255 255']]){
  const tokens=f.Look.tokens({accent,background,play:'accent',radius:14,blur:24});
  assert.equal(tokens['--mq-on-accent-rgb'],expected,accent+' on '+background);assert.equal(tokens['--mq-play-fg-rgb'],expected,accent+' play on '+background);
 }
 assert.equal(f.Look.tokens({accent:'#2ec4b6',background:'graphite',play:'white',radius:14,blur:24})['--mq-play-fg-rgb'],'11 12 15');
});
test('accent text is the accent lifted to 4.5:1 (matches the server)',()=>{
 const f=setup();
 // Same cases as the server harness: the six presets and each background, both sides of the boundary.
 for(const [accent,background,expected] of [['#e50914','graphite','238 99 106'],['#e50914','oled','237 85 93'],['#e50914','midnight','239 100 107'],['#d6d8de','graphite','214 216 222'],
  ['#0a84ff','graphite','37 146 255'],['#2ec4b6','graphite','46 196 182'],['#bf5af2','graphite','196 104 243'],['#ff8a00','graphite','255 138 0'],['#000000','graphite','145 145 145']])
  assert.equal(f.Look.tokens({accent,background,play:'white',radius:14,blur:24})['--mq-accent-text-rgb'],expected,accent+' on '+background);
});
test('episode artwork prefers its own still, then parent art; missing images remain valid',()=>{
 const f=apiFixture();const item={Id:'ep',Type:'Episode',ImageTags:{Primary:'still'},ParentThumbItemId:'series',ParentThumbImageTag:'thumb'};
 assert(f.landscapeArt(item,400).url.includes('Items/ep/Images/Primary'));delete item.ImageTags;
 assert(f.landscapeArt(item,400).url.includes('Items/series/Images/Thumb'));assert.equal(f.landscapeArt({Id:'none'},400).url,null);
 f.window.devicePixelRatio=4;f.landscapeArt({...item,ImageTags:{Primary:'still'}},400);assert.equal(f.requests.at(-1).params.maxWidth,800);
});
test('home cache reuses settled rows but refreshes dirty live rows without duplicate requests',async()=>{
 const f=setup(),cache={actor:f.Data.scope(),rows:{mylist:[{Id:'old'}]},reused:true};let calls=0;const loader=async()=>{calls++;return [{Id:'new'}];};
 assert.equal((await f.Home.cached(cache,'mylist',loader,true))[0].Id,'old');assert.equal(calls,0);
 f.Home.dirty.add('mylist');assert.equal((await f.Home.cached(cache,'mylist',loader,true))[0].Id,'new');assert.equal(calls,1);assert(!f.Home.dirty.has('mylist'));
});
