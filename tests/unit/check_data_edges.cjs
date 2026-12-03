const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const plain=x=>JSON.parse(JSON.stringify(x));
const gate=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};

test('runtime config keeps server row order and duplicates, partial look values and unknown fields',async t=>{
 const f=await runtime(t,{config:{rows:['latestMovies','unknown',7,'continue','latestMovies'],look:{accent:'#123456',radius:0,extra:'keep'},serviceStyle:'tiles',custom:{keep:true}}});
 assert.deepEqual(plain(f.CFG.rows),['latestMovies','continue','latestMovies']);
 assert.deepEqual(plain(f.CFG.look),{accent:'#123456',background:'graphite',play:'white',radius:0,blur:24,extra:'keep'});
 assert.equal(f.CFG.home,false);assert.equal(f.CFG.serviceStyle,'tiles');assert.deepEqual(plain(f.CFG.custom),{keep:true});
 const incompatible=await runtime(t,{config:{look:['wrong'],rows:false}});
 assert.deepEqual(plain(incompatible.CFG.look),{accent:'#e50914',background:'graphite',play:'white',radius:14,blur:24});
 assert.deepEqual(plain(incompatible.CFG.rows),['continue','services','latestMovies','latestShows','recent','because','mylist','rewatch','gems','decades','genres','libraries']);
});

test('server Featured choices control preference normalization and retain empty and absent values',async t=>{
 const heroChoices=[{key:'server-choice',label:'Server choice'}];
 const configured=await runtime(t,{config:{heroChoices}});
 assert.deepEqual(plain(configured.CFG.heroChoices),heroChoices);
 assert.equal(configured.Prefs.sanitize({hero:'server-choice'}).hero,'server-choice');
 assert.equal(configured.Prefs.sanitize({hero:'random'}).hero,null);
 const empty=await runtime(t,{config:{heroChoices:[]}});
 assert.deepEqual(plain(empty.CFG.heroChoices),[]);
 assert.equal(empty.Prefs.sanitize({hero:'random'}).hero,null);
 const legacy=await runtime(t);
 assert.equal(Object.hasOwn(legacy.CFG,'heroChoices'),false);
 assert.equal(legacy.Prefs.sanitize({hero:'random'}).hero,'random');
});

test('missing, empty, malformed and null runtime config fall back to fresh writable defaults',async t=>{
 const defaults={theme:true,home:true,homeReads:false,userThemeOptOut:true,userHomeOptOut:true,userLook:true,heroSource:'random',heroCollection:'',heroTag:'',heroCount:7,heroSeconds:9,rows:['continue','services','latestMovies','latestShows','recent','because','mylist','rewatch','gems','decades','genres','libraries'],serviceStyle:'tiles',defaultHidden:[],look:{accent:'#e50914',background:'graphite',play:'white',radius:14,blur:24}};
 for(const text of [undefined,'','{','null']){
  const warnings=[];
  const f=await runtime(t,{beforeRun(w){
   const node=w.document.getElementById('velvetfin-config');
   if(text===undefined)node.remove();else node.textContent=text;
   w.console.warn=message=>warnings.push(message);
  }});
  assert.deepEqual(plain(f.CFG),defaults);
  assert.deepEqual(warnings,text===undefined?[]:['[Velvetfin] bad config, using defaults']);
  f.CFG.heroTag='Live private value';f.CFG.rows.pop();f.CFG.defaultHidden.push('hidden');f.CFG.look.radius=0;
 }
});

test('cached offline preferences survive startup and pending private reads share one request',async t=>{
 const pending=gate();const f=await runtime(t,{beforeRun:w=>w.localStorage.setItem('velvetfin:prefs:server:server:viewer',JSON.stringify({version:1,serverId:'server',userId:'viewer',values:{theme:'off',libsHidden:null}})),response:route=>{if(route==='DisplayPreferences/velvetfin')throw Error('offline');if(route==='Velvetfin/Settings')return pending.promise;}});
 assert.equal(f.Prefs.values.theme,'off');assert.equal(f.PrivateSettings.load(),f.PrivateSettings.load());pending.resolve({HeroCollection:'Featured',HeroTag:'Tag',DefaultHidden:['HIDDEN'],TextTitles:['A-B']});await f.PrivateSettings.load();assert.equal(f.CFG.heroCollection,'Featured');assert(f.PrivateSettings.textTitles.has('ab'));
});
test('library list requests queued immediately before sign-out do not read private data',async t=>{
 const f=await runtime(t);f.Visibility.reset();const pending=f.Visibility.getViews();f.setUser(null);assert.deepEqual(plain(await pending),[]);assert(!f.requests.some(r=>r.route==='UserViews'));
});
test('a failed library list leaves feeds waiting instead of guessing',async t=>{
 const f=await runtime(t,{response:route=>{if(route==='UserViews')throw Error('offline');}});
 f.Prefs.values.libsHidden=['a','b'];f.Visibility.reset();await f.Visibility.ready();assert(f.Visibility.unknown.has('*'));
 await assert.rejects(f.Data.items({IncludeItemTypes:'Movie',Limit:4}),error=>error.name==='VisibilityUnknownError');
});
test('visible-library selection respects every supported collection type and empty type filters',async t=>{
 const f=await runtime(t,{response:route=>route==='UserViews'?{Items:['movies','tvshows','musicvideos','mixed','homevideos','unknown'].map((CollectionType,i)=>({Id:String(i),CollectionType}))}:undefined});
 for(const [types,ids]of [['Movie',['0','3','4']],['Series',['1','3','4']],['Video,MusicVideo',['2','3','4']],['',['0','1','2','3','4']]])assert.deepEqual(plain((await f.Visibility.visibleLibsFor(types)).map(v=>v.Id)),ids);
 const list=[{Id:'b'},{Id:'a'}];assert.equal(f.Data.sortMerged(list,'SortName'),list);
});
test('filtered page caps six server scans and continues at the first unconsumed position',async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.Prefs.values.libsHidden=['secret'];f.Visibility.index=new f.w.Set(['hidden']);let reads=0;f.Data.query=async q=>{reads++;assert.equal(q.StartIndex,(reads-1)*100);return Array.from({length:100},()=>({Id:'hidden'}));};
 const page=await f.Data.pageFiltered({},0,48);assert.equal(reads,6);assert.equal(page.next,600);assert.equal(page.done,false);assert.equal(page.items.length,0);
});
test('overfetch retries a hidden-only first page and respects the maximum request size',async t=>{
 const f=await runtime(t);f.Prefs.values.libsHidden=['hidden'];f.Visibility.ready=async()=>{};const views=['one','two','three'].map(Id=>({Id,CollectionType:'movies'}));f.Visibility.views=views;f.Visibility.viewsAt=f.w.Date.now();f.Visibility.viewsFor='viewer';f.Visibility.viewsOwner=f.client;f.Visibility.viewsServer='server';f.Visibility.visibleLibsFor=async()=>views;f.Visibility.index=new f.w.Set(['hidden']);let reads=0;
 const original=f.client.getJSON;f.client.getJSON=async url=>{const q=new URL(url).searchParams;if(q.has('ParentId')&&q.get('EnableTotalRecordCount')==='true')return{Items:[{Id:'visible'}],TotalRecordCount:1};return original(url);};
 f.Data.query=async q=>{reads++;return reads===1?Array.from({length:q.Limit},()=>({Id:'hidden'})):[{Id:'visible'}];};assert.equal((await f.Data.items({Limit:2}))[0].Id,'visible');assert.equal(reads,2);
 f.Data.query=async q=>{assert.equal(q.Limit,100000);return Array.from({length:q.Limit},()=>({Id:'hidden'}));};assert.equal((await f.Data.items({Limit:100000})).length,0);
});
for(const match of ['exact','none'])test('collection hero '+match+' handles configured names and absent collections',async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.CFG.heroSource='collection';f.CFG.heroCollection=' Featured ';let parent;
 f.Data.query=async q=>{if(q.IncludeItemTypes==='BoxSet')return match==='none'?[]:[{Id:'collection',Name:'FEATURED'}];parent=q.ParentId;return f.movies.slice(0,3);};
 const hero=await f.Data.hero();assert(hero.length);assert.equal(parent,match==='none'?undefined:'collection');if(match!=='none')assert.equal(hero[0]._kicker,'FEATURED');
 f.CFG.heroSource='tag';f.CFG.heroTag='Selected';const tagged=await f.Data.hero();assert(tagged.every(i=>i._kicker==='Featured'));
});
test('recommendations tolerate failing history providers',async t=>{
 const f=await runtime(t);
 f.Data.items=async()=>[{Type:'Episode',Id:'missing-series'}];assert.equal(await f.Data.because(),null);
 f.Data.items=async()=>{throw Error('history offline');};assert.deepEqual(plain(await f.Data.genreList()),['Horror','Drama']);
});

test('collection hero chooses a later case-insensitive exact match and otherwise the first Native result',async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.CFG.heroSource='collection';f.CFG.heroCollection='Featured';
 for(const [sets,expected] of [
  [[{Id:'other',Name:'Featured Extra'},{Id:'exact',Name:'FEATURED'}],'exact'],
  [[{Id:'first',Name:'Featured Extra'},{Id:'second',Name:'Featured Plus'}],'first']
 ]){
  const parents=[];f.Data.query=async q=>{if(q.IncludeItemTypes==='BoxSet')return sets;parents.push(q.ParentId);return f.movies.slice(0,3);};
  const hero=await f.Data.hero();assert.deepEqual(parents,[expected]);assert(hero.length>0);assert(hero.every(item=>item._kicker===sets.find(set=>set.Id===expected).Name));
 }
});

for(const failed of ['UserItems/Resume','Shows/NextUp'])test('Continue Watching retries and does not cache a partial '+failed+' failure',async t=>{
 let offline=true;const f=await runtime(t,{home:true,response:route=>{if(offline&&route===failed)throw Error('offline');}});
 f.Home.unmount(f.document.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();
 assert.equal(f.Home.cache.rows.continue,undefined);assert(f.Home.root.querySelector('.mqh-row[data-row="continue"]'));
 const count=()=>f.requests.filter(r=>r.route===failed).length;const before=count();offline=false;
 await f.advance(29999);await f.flush();assert.equal(count(),before);
 await f.advance(1);await f.flush();assert.equal(count(),before+1);assert(f.Home.cache.rows.continue);
});
test('Continue Watching throws when both sources fail and retries the row',async t=>{
 let offline=true;const f=await runtime(t,{home:true,response:route=>{if(offline&&['UserItems/Resume','Shows/NextUp'].includes(route))throw Error('offline');}});
 await assert.rejects(f.Data.continueWatching(),/offline/);
 f.Home.unmount(f.document.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();assert.equal(f.Home.cache.rows.continue,undefined);
 assert(f.Home.root.querySelector('.mqh-load-error'));offline=false;await f.advance(30000);await f.flush();assert(f.Home.cache.rows.continue);
});
test('Continue Watching partial retry does not cross accounts',async t=>{
 const f=await runtime(t,{home:true,response:route=>{if(route==='Shows/NextUp')throw Error('offline');}});
 f.Home.unmount(f.document.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();const before=f.requests.length;f.setUser('other');await f.advance(30000);await f.flush();
 assert.equal(f.requests.slice(before).filter(r=>['UserItems/Resume','Shows/NextUp'].includes(r.route)).length,0);
});

test('Continue Watching See all refreshes a partial list and keeps its selected filter',async t=>{
 let offline=true;const f=await runtime(t,{home:true,response:(route)=>{if(route==='Shows/NextUp'){if(offline)throw Error('offline');return {Items:[{Id:'second',Name:'Second episode',Type:'Episode',SeriesId:'second-show'}]};}}});
 f.Browse.open('continue');await f.flush();assert(f.Browse.state.all._mqPartial);
 f.Browse.change({type:'Episode'});await f.flush();offline=false;await f.advance(30000);await f.flush();
 assert.equal(f.Browse.state.type,'Episode');assert(!f.Browse.state.all._mqPartial);assert(f.Browse.state.items.some(x=>x.Id==='second'));
});
test('Continue Watching See all partial retry respects account ownership',async t=>{
 const f=await runtime(t,{home:true,response:route=>{if(route==='Shows/NextUp')throw Error('offline');}});
 f.Browse.open('continue');await f.flush();assert(f.Browse.state.all._mqPartial);const before=f.requests.length;
 f.setUser('other');await f.advance(30000);await f.flush();assert.equal(f.requests.slice(before).filter(r=>['UserItems/Resume','Shows/NextUp'].includes(r.route)).length,0);
});

async function partialContinueHome(t, offline=()=>true){
 const f=await runtime(t,{home:true,response:route=>{if(route==='Shows/NextUp' && offline())throw Error('offline');}});
 f.Home.unmount(f.document.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();return f;
}
test('repeated partial Home results keep one Continue Watching retry at its original deadline',async t=>{
 const f=await partialContinueHome(t),cache=f.Home.cache;
 const count=()=>f.requests.filter(request=>request.route==='Shows/NextUp').length;
 const timer=cache.continueRetry;assert(timer);
 await f.advance(1000);
 await f.Home.cached(cache,'continue',()=>f.Data.continueWatching());
 assert.equal(cache.continueRetry,timer);
 const before=count();
 await f.advance(29000);await f.flush();
 assert.equal(count(),before+1,'only the original timer rereads the row');
 await f.advance(1000);await f.flush();
 assert.equal(count(),before+1,'a second partial response did not schedule its own timer');
});
for (const hidden of [false, true]) test('M-4 a queued Continue retry cannot advance the replacement render on ' + (hidden ? 'hidden' : 'visible') + ' Home', async t => {
    let offline = true;
    const f = await partialContinueHome(t, () => offline);
    const root = f.Home.root, cache = f.Home.cache, page = root.closest('#indexPage');
    const requests = () => f.requests.filter(request => request.route === 'Shows/NextUp').length;
    const retryTimer = () => {
        const timers = [...f.timers].filter(([, task]) => task.at === f.w.Date.now() + 30000);
        assert.equal(timers.length, 1, 'the partial response has one thirty-second wake');
        return timers[0];
    };
    const [retiredId, retired] = retryTimer();
    await f.advance(1000);
    await f.Home.startRender(root);
    await f.flush();
    assert.equal(f.Home.cache, cache, 'the rerender reuses the same cache');
    assert(!f.timers.has(retiredId), 'the previous timer is removed during the render handoff');
    const [replacementId] = retryTimer();
    const replacement = cache.continueRetry, before = requests();
    if (hidden) page.classList.add('hide');
    offline = false;

    await f.advance(29000);
    retired.fn();
    await f.flush();
    assert.equal(requests(), before, 'a queued wake cannot start a native read before the replacement deadline');
    assert(!root._mqHome.dirty.has('continue'), 'a queued wake cannot mark the replacement row dirty');
    assert.equal(cache.continueRetry, replacement, 'a queued wake cannot clear the replacement retry');
    assert(f.timers.has(replacementId));

    await f.advance(1000);
    await f.flush();
    assert.equal(cache.continueRetry, null);
    assert.equal(requests(), before + (hidden ? 0 : 1));
    if (hidden) {
        assert(root._mqHome.dirty.has('continue'), 'the owned hidden wake marks the row for Home return');
        page.classList.remove('hide');
        await f.Home.show(page);
        await f.flush();
        assert.equal(requests(), before + 1);
    }
    assert(cache.rows.continue?.length && !cache.rows.continue._mqPartial);
});

for(const surface of ['Home','See all'])test('Continue Watching '+surface+' retry preserves focus on a surviving card',async t=>{
 const f=await partialContinueHome(t);if(surface==='See all'){f.Browse.open('continue');await f.flush();}
 const root=surface==='Home'?f.Home.root:f.Browse.node._ui.grid,button=root.querySelector('.mqh-hit');
 assert(button);const id=button.closest('[data-id]').getAttribute('data-id');button.focus();assert.equal(f.document.activeElement,button);
 await f.advance(30000);await f.flush();assert.equal(f.document.activeElement.closest('[data-id]')?.getAttribute('data-id'),id);
});
test('Continue Watching retry waits while Home is hidden and resumes on return',async t=>{
 const f=await partialContinueHome(t),page=f.document.querySelector('#indexPage');page.classList.add('hide');
 const count=()=>f.requests.filter(r=>['UserItems/Resume','Shows/NextUp'].includes(r.route)).length,before=count();
 await f.advance(60000);await f.flush();assert.equal(count(),before);
 page.classList.remove('hide');await f.Home.show(page);await f.flush();assert.equal(count(),before+2);
});
test('Continue Watching See all retry waits while Home is hidden and resumes on return',async t=>{
 const f=await partialContinueHome(t);f.Browse.open('continue');await f.flush();const page=f.document.querySelector('#indexPage');page.classList.add('hide');
 const count=()=>f.requests.filter(r=>['UserItems/Resume','Shows/NextUp'].includes(r.route)).length,before=count();
 await f.advance(60000);await f.flush();assert.equal(count(),before);
 page.classList.remove('hide');await f.Home.show(page);await f.flush();const onReturn=count();await f.advance(30000);await f.flush();assert(count()>=onReturn+2);
});

for(const selector of ['.mqh-row-link','.mqh-more','.mqh-arrow--next'])test('Continue Watching retry preserves focused row control '+selector,async t=>{
 const f=await partialContinueHome(t),row=f.Home.root.querySelector('.mqh-row[data-row="continue"]'),control=row.querySelector(selector);
 assert(control);if(selector.includes('arrow'))control.hidden=false;control.focus();assert.equal(f.document.activeElement,control);
 await f.advance(30000);await f.flush();assert.equal(f.document.activeElement,f.Home.root.querySelector('.mqh-row[data-row="continue"] '+selector));
});
test('Continue Watching See all has one retry in flight across Home return and later recovers',async t=>{
 const held=gate();let retrying=false,reads=0;const recovered={Id:'recovered-episode',Name:'Recovered',Type:'Episode',SeriesId:'recovered-show'};
 const f=await runtime(t,{home:true,response:route=>{if(route!=='Shows/NextUp')return;if(!retrying)throw Error('offline');return ++reads===1?held.promise:{Items:[recovered]};}});
 f.Home.unmount(f.document.querySelector('#homeTab'));f.Home.cache=null;f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 const page=f.document.querySelector('#indexPage');await f.Home.show(page);await f.flush();f.Browse.open('continue');await f.flush();
 f.Home.clearRowRetries();f.Prefs.rowsOn=()=>[];retrying=true;const state=f.Browse.state;
 await f.advance(30000);await f.flush();assert.equal(reads,1);page.classList.add('hide');page.classList.remove('hide');await f.Home.show(page);await f.flush();
 await f.advance(30000);await f.flush();assert.equal(reads,1,'a pending retry must not overlap');
 held.reject(Error('offline'));await f.flush();assert(state.all._mqPartial);await f.advance(30000);await f.flush();
 assert.equal(reads,2);assert(!state.all._mqPartial);assert(state.items.some(item=>item.Id===recovered.Id));
});

test('native Items reader preserves its envelope, actor stamp and synchronous failures',async t=>{
 const f=await runtime(t);
 const {getJSON,stateRequest}=f;
 const path='Items',params={userId:'viewer',Limit:3},item={Id:'owned'},rows=[item,null,12];
 const envelope={Items:rows,TotalRecordCount:3,StartIndex:8};
 let request;
 const url='native-item-url';
 f.client.getUrl=function(name,query){assert.equal(this,f.client);assert.equal(arguments.length,2);assert.equal(name,path);request=query;return url;};
 f.client.getJSON=function(value){assert.equal(this,f.client);assert.equal(arguments.length,1);assert.equal(value,url);return envelope;};
 const result=await getJSON(path,params,new f.w.AbortController().signal);
 assert.equal(result,envelope);
 assert.equal(request,params);
 assert.equal(result.Items,rows);
 assert.deepEqual(result.Items.slice(1),[null,12]);
 assert.equal(result.TotalRecordCount,3);
 assert.equal(result.StartIndex,8);
 const token=stateRequest(item);
 assert(f.UserState.isCurrentRevision(token));
 assert.equal(stateRequest({...item}),token,'the same token survives shallow item copies');
 const [key]=Object.getOwnPropertySymbols(item),descriptor=Object.getOwnPropertyDescriptor(item,key);
 assert.equal(descriptor.enumerable,true);
 assert.equal(descriptor.writable,true);
 assert.equal(descriptor.configurable,true);

 const other={Id:'other'},explicit={Items:[other]};
 f.client.getJSON=()=>explicit;
 assert.equal(await getJSON(path,{userId:'another-user'}),explicit);
 assert.deepEqual(Object.keys(stateRequest(other)),[]);
 assert.equal(f.UserState.isCurrentRevision(stateRequest(other)),false);

 const delayed=gate(),prior={Id:'prior'},old={Items:[prior]};
 f.client.getJSON=()=>delayed.promise;
 const pending=getJSON(path,params);
 f.setUser('new-viewer');delayed.resolve(old);
 assert.equal(await pending,old,'retiring the actor changes the stamp and preserves the native response');
 assert.deepEqual(Object.keys(stateRequest(prior)),[]);
 assert.equal(f.UserState.isCurrentRevision(stateRequest(prior)),false);

 const nativeError=Error('native synchronous failure');
 f.client.getJSON=()=>{throw nativeError;};
 assert.throws(()=>{
  const deferred=getJSON(path,params);
  // Drain a mutant that incorrectly defers a synchronous native failure.
  deferred.catch(()=>{});
 },error=>error===nativeError);
 for(const malformed of [undefined,{Items:null}]){
  f.client.getJSON=()=>malformed;
  await assert.rejects(getJSON(path,params),/Invalid JSON response for Items/);
 }
 f.client.getJSON=()=>Promise.reject(nativeError);
 await assert.rejects(getJSON(path,params),error=>error===nativeError);
});

test('ordinary Items queries and direct paging publish the original native rows',async t=>{
 const f=await runtime(t),original=f.client.getJSON,requests=[];
 const item={Id:'native-record',UserData:{IsFavorite:true}},rows=[item];
 f.client.getJSON=function(url){
  const query=new URL(url).searchParams;
  if(query.get('SearchTerm')!=='native-row-identity')return original.call(this,url);
  requests.push([query.get('StartIndex'),query.get('Limit')]);
  return {Items:rows,TotalRecordCount:1};
 };
 const query={SearchTerm:'native-row-identity'};
 assert.equal(await f.Data.query(query),rows);
 const page=await f.Data.page(query,0,1);
 assert.equal(page.items,rows);
 assert.equal(page.items[0],item);
 assert.equal(page.total,1);
 assert.equal(page.done,true);
 assert.deepEqual(requests,[[null,null],['0','1']]);
});
