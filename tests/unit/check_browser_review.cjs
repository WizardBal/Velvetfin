const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {card:libraryCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject};};
const event=(f,node,type,options={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,options);node.dispatchEvent(e);return e;};

function successfulStateServer(f, item) {
 const uid=f.client.getCurrentUserId(),writes=[];
 const native=f.items.find(row=>row.Id===item.Id);
 assert(native,'the successful write fixture has a native item');
 const state={...native.UserData,...item.UserData};
 const view=(row,user)=>row.Id===item.Id&&user===uid?{...row,UserData:{...state}}:row;
 const getItem=f.client.getItem.bind(f.client),getJSON=f.client.getJSON.bind(f.client),ajax=f.client.ajax.bind(f.client);
 f.client.getItem=async(user,id)=>view(await getItem(user,id),user);
 f.client.getJSON=async url=>{
  const u=new URL(url),query=u.searchParams,user=query.get('userId'),result=await getJSON(url);
  if(!Array.isArray(result?.Items))return result;
  if(u.pathname==='/Items'&&query.has('IsFavorite')){
   let rows=f.items.map(row=>view(row,user)).filter(row=>row.UserData?.IsFavorite===(query.get('IsFavorite')==='true'));
   if(query.has('Ids'))rows=rows.filter(row=>query.get('Ids').split(',').includes(row.Id));
   if(query.has('IncludeItemTypes'))rows=rows.filter(row=>query.get('IncludeItemTypes').split(',').includes(row.Type));
   if(query.has('ParentId'))rows=rows.filter(row=>query.get('ParentId')==='shows'?row.Type==='Series':row.Type==='Movie');
   const start=Number(query.get('StartIndex')||0),limit=Number(query.get('Limit')||24);
   return {...result,Items:rows.slice(start,start+limit),TotalRecordCount:rows.length};
  }
  return {...result,Items:result.Items.map(row=>view(row,user))};
 };
 f.client.ajax=async options=>{
  const u=new URL(options.url);
  if(!u.pathname.startsWith('/UserFavoriteItems/'))return ajax(options);
  assert.equal(u.pathname,'/UserFavoriteItems/'+item.Id,'Favorite writes target the displayed native item');
  assert.equal(u.searchParams.get('userId'),uid,'Favorite writes target the current native actor');
  assert(['POST','DELETE'].includes(options.type),'Favorite writes use the native method');
  state.IsFavorite=options.type==='POST';
  writes.push({action:'favorite',method:options.type,user:uid,id:item.Id});
  return {};
 };
 for(const [method,played]of [['markPlayed',true],['markUnplayed',false]])f.client[method]=async(user,id,at)=>{
  assert.equal(user,uid,'Watched writes target the current native actor');
  assert.equal(id,item.Id,'Watched writes target the displayed native item');
  assert(Number.isFinite(at.getTime()),'Watched writes include the native action time');
  state.Played=played;
  if(played)state.UnplayedItemCount=0;
  writes.push({action:'played',method:played?'POST':'DELETE',user,id});
  return played?{UnplayedItemCount:0}:{};
 };
 return {writes};
}

for(const failAt of ['tracks','synopsis'])test('details rollback retains native DOM and getItem response after '+failAt+' enhancement failure',async t=>{
 const f=await runtime(t),page=f.document.getElementById('itemDetailPage');f.Details.prepare(page,{id:'movie0'});const original=page.innerHTML;
 if(failAt==='tracks')f.TrackSelects.mount=()=>{throw Error('forced tracks')};else f.Details.synopsisText=()=>{throw Error('forced synopsis')};
 const item=await f.client.getItem('viewer','movie0');assert.equal(item.Id,'movie0');assert.equal(page.innerHTML,original);assert(!page.classList.contains('mq-detail-layout'));assert(!page.classList.contains('mq-detail-hero'));assert.equal(page._mqDetailLayout,null);
 f.remember(item);assert.doesNotThrow(()=>f.Details.prepare(page,{id:'movie0'}));
});

test('re-rendered carousels retain one PHONE listener; mobile My List state and hidden-slide focus stay current',async t=>{
 const f=await runtime(t,{home:true});const phone=f.PHONE;
 for(let i=0;i<3;i++){await f.Home.render(f.Home.root);await f.flush();assert.equal(phone.listeners.size,1);}
 const hero=f.Home.hero,item=hero.items[0];item.UserData={IsFavorite:false};const server=successfulStateServer(f,item);f.UserState.set(item,{IsFavorite:false});const button=hero.stage.children[0].querySelector('.mqh-hero-fav');button.click();await f.flush();phone.set(true);
 assert.equal(hero.stage.children[0].querySelector('.mqh-mobile-list').getAttribute('aria-pressed'),'true');
 assert.deepEqual(server.writes,[{action:'favorite',method:'POST',user:'viewer',id:item.Id}]);
 assert.equal((await f.client.getItem('viewer',item.Id)).UserData.IsFavorite,true,'a fresh native read retains the successful Favorite write');
 const favorites=await f.client.getJSON(f.client.getUrl('Items',{userId:'viewer',Ids:item.Id,IsFavorite:true}));
 assert.deepEqual(favorites.Items.map(row=>row.Id),[item.Id],'fresh Favorite membership includes the committed item');
 const others=await f.client.getJSON(f.client.getUrl('Items',{userId:'viewer',Ids:item.Id,IsFavorite:false}));
 assert.deepEqual(others.Items,[],'the same item cannot also appear in the native non-favorites result');
 for(const [i,slide]of [...hero.stage.children].entries())for(const b of slide.querySelectorAll('button'))assert.equal(b.tabIndex,i===hero.index&&!b.classList.contains('mqh-hit')?0:-1);
 phone.set(false);assert(hero.stage.children[0].querySelector('.mqh-hero-fav'));hero.destroy();assert.equal(phone.listeners.size,0);
});

test('hidden home cancels hero timers, resumes on show and destroys visibility waits',async t=>{
 const f=await runtime(t,{home:true}),hero=f.Home.hero;
 assert(hero.rotation?.pending);f.Home.hide();assert.equal(hero.rotation,null);const index=hero.index;await f.advance(30000);assert.equal(hero.index,index);
 await f.Home.show(f.document.getElementById('indexPage'));assert(hero.rotation?.pending);
 hero.node.hidden=true;await f.advance(10000);assert.equal(hero.rotation,null);hero.node.hidden=false;
 Object.defineProperty(f.document,'hidden',{configurable:true,value:true});hero.schedule();await f.advance(10000);assert(hero.waiting);
 hero.destroy();Object.defineProperty(f.document,'hidden',{value:false});event(f,f.document,'visibilitychange');assert.equal(hero.rotation,null);
});

// proves: VF-0363
test('item cache normalizes IDs, keeps newest 2000 and details preparation uses a direct lookup',async t=>{
 const f=await runtime(t);f.Items.clear();for(let i=0;i<2100;i++)f.remember({Id:'entry-'+i});assert.equal(f.Items.size,2000);for(let i=0;i<100;i++)assert(!f.Items.has('entry'+i));assert(f.Items.has('entry2099'));
 const item={...f.movies[0],Id:'AA-BB'};f.remember(item);assert.equal(f.Items.get('aabb'),item);f.Items.values=()=>{throw Error('cache scan')};assert.doesNotThrow(()=>f.Details.prepare(f.document.getElementById('itemDetailPage'),{id:'aa-bb'}));assert.equal(f.Details.page._mqDetailItem,item);
});

test('service index omits bulky fields and a light hover fills text after showing immediately',async t=>{
 const f=await runtime(t,{home:true});await f.Data.allServiceTitles();const request=f.requests.filter(r=>r.route==='Items'&&r.query.IncludeItemTypes==='Movie,Series').at(-1);assert.equal(request.query.Fields,'Studios,Tags,Genres,OfficialRating,SortName,DateCreated,DateLastMediaAdded,PremiereDate,ProductionYear,CommunityRating');assert(!request.query.Fields.includes('Overview'));
 await f.Data.latest('Series',6);
 const series=f.requests.filter(r=>r.route==='Items'&&r.query.IncludeItemTypes==='Series'&&r.query.SortBy==='DateLastContentAdded,SortName').at(-1);
 assert(series,'the native server sort token stays DateLastContentAdded');
 assert(series.query.Fields.split(',').includes('DateLastMediaAdded'));
 assert(!series.query.Fields.split(',').includes('DateLastContentAdded'));
 const light={...f.series[0],Id:'light',Overview:undefined,Genres:undefined},pending=gate();f.client.getItem=()=>pending.promise;const card=f.buildCard(light,'landscape');f.Home.root.append(card);f.Pop.root=f.Home.root;f.Pop.open(card);const shown=f.Pop.node;assert(shown);assert(shown.querySelector('.mqh-pop-overview').hidden);
 pending.resolve({...light,Overview:'Loaded after display',Genres:['Drama']});await f.flush();assert.equal(f.Pop.node,shown);assert.equal(shown.querySelector('.mqh-pop-overview').textContent,'Loaded after display');assert.equal(shown.querySelector('.mqh-pop-genres').textContent,'Drama');
 const gone=gate();delete light.Overview;delete light._mqFull;f.client.getItem=()=>gone.promise;f.Pop.close(true);f.Pop.open(card);f.Pop.close(true);gone.resolve({...light,Overview:'stale'});await f.flush();assert.equal(f.Pop.node,null);
 delete light._mqFull;delete light.Overview;await f.flush();const bad=gate();f.client.getItem=()=>bad.promise;f.Pop.open(card);bad.reject(Error('offline'));await f.flush();assert(f.Pop.node);
});

test('favorite and watched toggles repaint copies of a title and new previews read shared successful state',async t=>{
 const f=await runtime(t,{home:true}),item={...f.movies[0],UserData:{IsFavorite:false,Played:false}},copy={...item,UserData:{...item.UserData}};
 const server=successfulStateServer(f,item);
 const one=f.favButton(item,'favorite'),two=f.favButton(copy,'favorite'),watched=f.watchedButton(copy);f.document.body.append(one,two,watched);one.click();await f.flush();assert.equal(two.getAttribute('aria-pressed'),'true');
 const pop=f.Pop.build({...copy,UserData:{IsFavorite:false,Played:false,PlaybackPositionTicks:0}});f.document.body.append(pop);assert.equal(pop.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'),'true');
 assert.equal((await f.client.getItem('viewer',item.Id)).UserData.IsFavorite,true,'a fresh native read retains the successful Favorite write');
 watched.click();await f.flush();assert.equal(pop.querySelector('.mqh-watched').getAttribute('aria-label'),'Mark as unwatched');assert.equal(pop.querySelector('.mqh-watched').getAttribute('aria-pressed'),null);assert.equal(one.getAttribute('aria-pressed'),'true');
 assert.equal((await f.client.getItem('viewer',item.Id)).UserData.Played,true,'a fresh native read retains the successful Watched write');
 let unplayed=0;const markUnplayed=f.client.markUnplayed;f.client.markUnplayed=async(...args)=>{unplayed++;return markUnplayed(...args)};pop.querySelector('.mqh-watched').click();await f.flush();assert.equal(unplayed,1);assert.equal(watched.getAttribute('aria-label'),'Mark as watched');assert.equal(watched.getAttribute('aria-pressed'),null);
 assert.equal((await f.client.getItem('viewer',item.Id)).UserData.Played,false,'a fresh native read retains the successful Unwatched write');
 assert.deepEqual(server.writes,[{action:'favorite',method:'POST',user:'viewer',id:item.Id},
  {action:'played',method:'POST',user:'viewer',id:item.Id},{action:'played',method:'DELETE',user:'viewer',id:item.Id}]);
 const state=f.UserState.read(item);assert(state.IsFavorite);assert.equal(state.Played,false);f.setUser('other');assert(!f.UserState.read({...item,UserData:{IsFavorite:false}}).IsFavorite);
 assert.equal((await f.client.getItem('other',item.Id)).UserData.IsFavorite,false,'successful writes remain scoped to their native actor');
});

for(const local of [{year:2026,month:11,day:31,utc:'2027-01-01T01:00:00Z'}])test('release bounds follow local calendar at '+local.utc,async t=>{
 const f=await runtime(t),Base=f.w.Date;f.w.Date=class extends Base{constructor(...args){super(...(args.length?args:[local.utc]));}getFullYear(){return local.year}getMonth(){return local.month}getDate(){return local.day}};
 const requests=[];f.Data.items=async p=>{requests.push(p);return []};await f.Data.recent();for(const q of requests){assert.equal(q.MinPremiereDate,new Date(Date.UTC(local.year,0,1)).toISOString());assert.equal(q.MaxPremiereDate,new Date(Date.UTC(local.year,local.month,local.day,23,59,59)).toISOString());}
 assert.equal(f.parseDate('2026-03-14T00:00:00.0000000Z'),Date.parse('2026-03-14T00:00:00.000Z'));assert(Number.isNaN(f.parseDate(undefined)));
});

test('release row pages past 300 episodes of one show and caps low-variety scans at five pages',async t=>{
 const f=await runtime(t),episodes=[...Array.from({length:300},(_,i)=>({Id:'e'+i,SeriesId:'long',PremiereDate:'2026-03-14T00:00:00.0000000Z'})),...Array.from({length:10},(_,i)=>({SeriesId:'s'+i,PremiereDate:'2026-01-01'}))],calls=[];
 f.Data.items=async p=>{if(p.IncludeItemTypes!=='Episode')return [];calls.push(p);return episodes.slice(p.StartIndex,p.StartIndex+p.Limit)};f.Data.query=async p=>p.Ids.split(',').map(Id=>({Id,Type:'Series'}));
 const result=await f.Data.recent();assert.equal(result.length,11);assert.equal(calls.length,2);assert.equal(calls[1].StartIndex,200);assert(calls.every(p=>p.Fields==='SeriesId,PremiereDate'&&!p.EnableImages&&!p.EnableUserData));
 calls.length=0;f.Data.items=async p=>{if(p.IncludeItemTypes!=='Episode')return [];calls.push(p);return Array.from({length:200},()=>episodes[0])};await f.Data.recent();assert.equal(calls.length,5);
});

test('R-7 Recent waits for retired series metadata before fetching the new library generation', async t => {
 const f = await runtime(t), firstResponse = gate(), native = f.client.getJSON.bind(f.client);
 const episode = {Id:'episode', SeriesId:'show0', PremiereDate:'2026-02-01'};
 f.Data.items = async query => query.IncludeItemTypes === 'Episode' ? [episode] : [];
 const requests = [];
 f.client.getJSON = async url => {
  const query = new URL(url).searchParams;
  if (query.get('Ids') !== 'show0') return native(url);
  requests.push(query.get('userId'));
  return requests.length === 1 ? firstResponse.promise : firstResponse.promise.then(() => ({Items:[{Id:'show0', Name:'Fresh series'}]}));
 };

 const previous = new f.w.AbortController();
 const old = assert.rejects(f.Data.recent(undefined, previous.signal), {name:'StaleSessionError'});
 await f.flush();
 assert.deepEqual(requests, ['viewer']);
 f.Visibility.viewsGeneration++;
 previous.abort();
 await old;
 const skipped = assert.rejects(f.Data.recent(), f.VisibilityChangedError);
 await f.flush();
 f.Visibility.viewsGeneration++;
 const current = f.Data.recent();
 await f.flush();
 const readsBeforeRelease = [...requests];
 firstResponse.resolve({Items:[{Id:'show0', Name:'Retired series'}]});
 await f.flush();

 assert.deepEqual(readsBeforeRelease, ['viewer'], 'neither replacement may overlap the original native request');
 assert.deepEqual(requests, ['viewer', 'viewer'], 'only the current replacement starts a fresh request');
 await skipped;
 assert.deepEqual(Array.from(await current, item => [item.Name, item._released]), [['Fresh series','2026-02-01']]);
});

for (const change of ['account', 'credentials']) test('R-7 pending Recent series metadata retires on a change of '+change, async t => {
 const f = await runtime(t), firstResponse = gate(), native = f.client.getJSON.bind(f.client);
 const episode = {Id:'episode', SeriesId:'show0', PremiereDate:'2026-02-01'};
 f.Data.items = async query => query.IncludeItemTypes === 'Episode' ? [episode] : [];
 const requests = [];
 let token = 'old-token';
 f.client.accessToken = () => token;
 const oldIdentity = change === 'account' ? 'viewer' : 'old-token';
 const newIdentity = change === 'account' ? 'other' : 'new-token';
 f.client.getJSON = async url => {
  const query = new URL(url).searchParams;
  if (query.get('Ids') !== 'show0') return native(url);
  const identity = change === 'account' ? query.get('userId') : token;
  requests.push(identity);
  return identity === oldIdentity ? firstResponse.promise : {Items:[{Id:'show0', Name:'Current series'}]};
 };

 const retired = promise => change === 'account' ? promise.then(items => assert.equal(items.length, 0)) :
  assert.rejects(promise, {name:'StaleSessionError'});
 const former = retired(f.Data.recent());
 await f.flush();
 const queued = retired(f.Data.recent());
 await f.flush();
 if (change === 'account') f.setUser(newIdentity);
 else token = newIdentity;
 const current = f.Data.recent();
 await f.flush();
 const requestsBeforeRelease = [...requests];
 firstResponse.resolve({Items:[{Id:'show0', Name:'Old account series'}]});
 await f.flush();

 assert.deepEqual(requestsBeforeRelease, [oldIdentity, newIdentity]);
 assert.deepEqual(requests, requestsBeforeRelease, 'the retired owner cannot dispatch its queued read');
 await Promise.all([former, queued]);
 assert.equal((await current)[0].Name, 'Current series');
});

// proves: VF-0332
test('genre names containing a pipe use GenreIds in both home and paged feeds',async t=>{
 const f=await runtime(t,{home:true,response:route=>route==='Genres'?{Items:[{Id:'genre|pipe',Name:'A|B'}]}:undefined});await f.Data.genre('A|B');const query=f.requests.filter(r=>r.route==='Items').at(-1).query;assert.equal(query.GenreIds,'genre|pipe');assert(!query.Genres);
 f.Browse.open('genre:A|B');await f.flush();assert.equal(f.Browse.def.title,'A|B');assert(f.requests.some(r=>r.route==='Items'&&r.query.GenreIds==='genre|pipe'&&r.query.EnableTotalRecordCount==='true'));
 f.Browse.close({fromUrl:true});f.Browse.open('genre:missing');await f.flush();assert(f.Browse.state.done);assert.equal(f.Browse.state.items.length,0);
 const pending=gate();f.Data.genresFor=null;f.Data.genreList=()=>pending.promise;const id=f.Data.genreId('A|B');f.setUser('other');pending.resolve([]);assert.equal(await id,null);
});

test('row arrows handle negative RTL scroll positions and ResizeObserver reveals hidden rows',async t=>{
 const observers=[];
 const f=await runtime(t,{beforeRun(w){w.ResizeObserver=class{
  constructor(fn){this.fn=fn;observers.push(this);}
  observe(node){this.node=node;}
  disconnect(){this.disconnected=true;}
 };}});
 const row=f.buildTrack('RTL'),track=row.track;
 f.document.body.append(row.viewport);
 let width=0,total=0,widthReads=0;
 Object.defineProperty(track,'clientWidth',{get:()=>{widthReads++;return width;}});
 Object.defineProperty(track,'scrollWidth',{get:()=>total});
 track.style.direction='rtl';
 const observer=observers.find(o=>o.node===track),buttons=row.viewport.querySelectorAll('button');
 const notify=()=>observer.fn([{target:track,contentRect:{width}}]);
 const initial=Array.from(buttons,button=>button.hidden);
 notify();
 assert.equal(widthReads,0,'a collapsed track notification does not force a geometry read');
 assert.deepEqual(Array.from(buttons,button=>button.hidden),initial);
 width=1000;total=1000;notify();assert(buttons[0].hidden&&buttons[1].hidden);
 total=3000;notify();assert(!buttons[1].hidden);
 track.scrollLeft=-2000;row.sync();assert(!buttons[0].hidden&&buttons[1].hidden);
 let delta;track.scrollBy=p=>{delta=p.left;};
 buttons[0].click();assert(delta>0);buttons[1].click();assert(delta<0);
 track.remove();notify();assert(observer.disconnected);
});

test('native playlist and collection editors preserve the live anchor then restore feed contents and scroll on dismissal',async t=>{
 for(const command of ['addtoplaylist','addtocollection']){
  const f=await runtime(t,{home:true,autoIntersect:false});f.Browse.open('latestMovies');await f.flush();f.Browse.change({sort:'name'});await f.flush();await f.Browse.load();
  const node=f.Browse.node,state=f.Browse.state,ids=Array.from(state.items,item=>item.Id),anchor=node._ui.grid.firstChild;
  const scrolls=[];assert(ids.length>48);f.w.scrollY=720;f.w.scrollTo=(_x,y)=>{scrolls.push(y);f.w.scrollY=y;};f.Browse.last.scrollY=720;const historyLength=f.w.history.length;
  vm.runInContext(require('../../tools/native_dispatch.cjs').browserBundle(),f.context);const api=f.w.VelvetfinNativeTest,finished=gate();let dialog;
  const services={BaseItemKind:new Proxy({},{get:(_,name)=>name}),CollectionType:{},LocationType:{},RecordingStatus:{},MediaType:{},AppFeature:{},ServerConnections:{getApi:()=>({}),getApiClient:()=>f.client},globalize:{translate:x=>x},browser:{tv:false},appHost:{supports:()=>false},playbackManager:{canPlay:()=>true,canQueue:()=>false,getCurrentPlayer:()=>null},userSettings:{},actionsheet:{show:async()=>command},loadNativeModule:async()=>({default:class{show(){dialog=f.el('div',{class:'dialogContainer'},f.el('div',{class:'dialog'}));f.document.body.append(dialog);f.w.history.replaceState({},'','#/home');return finished.promise;}}})};
  services.itemHelper=api.createItemHelper(services);const menu=api.createMenu(services);const opening=menu.show({item:f.movies[0],user:{Policy:{EnableCollectionManagement:true}},addToPlaylist:true,addToCollection:true});await f.flush();assert(dialog);f.Browse.sync();
  assert.equal(f.Browse.node,node);assert.equal(f.Browse.state,state);assert(anchor.isConnected,'the native editor keeps its live feed anchor');
  assert.equal(f.Browse.state.sort,'name');assert.deepEqual(Array.from(f.Browse.state.items,item=>item.Id),ids);assert.equal(f.w.scrollY,720);
  dialog.remove();f.w.scrollY=0;finished.resolve();await opening;await f.flush();f.Browse.sync();await f.flush();
  assert.notEqual(f.Browse.state,state,'dismissal establishes a fresh writer identity under the restored route');
  assert.equal(f.Browse.urlKey(),'latestMovies');assert.equal(f.Browse.routeUrl,f.w.location.href);assert.equal(f.Browse.state.sort,'name');
  assert.deepEqual(Array.from(f.Browse.state.items,item=>item.Id),ids);assert.deepEqual(Array.from(f.Browse.node._ui.grid.children,card=>card.dataset.id),ids);
  assert.equal(f.w.scrollY,720);assert(scrolls.includes(720),'dismissal actively restores the saved position after the native editor resets scroll');assert.equal(f.w.history.length,historyLength);
  assert(f.Browse.node.isConnected&&f.Home.root.classList.contains('is-browsing'));assert.equal(f.Browse.dialogHold,null);
 }
});

test('native Home click closes feed in the same tick and consumes its extra history entry',async t=>{
 const f=await runtime(t,{home:true});f.w.history.replaceState({},'','#/movies');f.w.history.pushState({},'','#/home');f.Browse.open('latestMovies');await f.flush();const link=f.el('a',{href:'#/home',text:'Home'});f.document.querySelector('.skinHeader').append(link);link.click();assert.equal(f.Browse.node,null);assert.equal(f.Browse.urlKey(),null);await f.flush();f.w.history.back();await f.flush();assert.equal(f.w.location.hash,'#/movies');
 f.Browse.open('latestMovies');await f.flush();f.w.history.replaceState({},'','#/home');event(f,f.document.getElementById('indexPage'),'viewshow');assert.equal(f.Browse.node,null);
});

test('M-4 the native Home link shares the feed’s pending Back traversal', async t => {
 const f = await runtime(t, { home: true });
 const { history } = f.w;
 history.replaceState({}, '', '#/movies');
 history.pushState({}, '', '#/home');
 f.Browse.open('latestMovies');
 await f.flush();
 const home = f.el('a', { href: '#/home', text: 'Home' });
 f.document.querySelector('.skinHeader').append(home);
 let backs = 0;
 history.back = () => { backs++; };
 f.Browse.node.querySelector('.mqh-browse-back').click();
 const fallback = [...f.timers].find(([, timer]) => timer.at === f.w.Date.now() + 700);
 assert(fallback);
 const click = event(f, home, 'click', { button: 0 });
 assert(click.defaultPrevented);
 assert.equal(f.Browse.node, null);
 assert.equal(f.w.location.hash, '#/home');
 assert.equal(backs, 1, 'the native Home link must not queue a second Back');
 assert.equal(f.timers.has(fallback[0]), false, 'returning Home releases the pending fallback');
});

test('header navigation from feed details stays native and tab zero consumes feed history',async t=>{
 const f=await runtime(t,{home:true});const header=f.document.querySelector('.skinHeader');const link=f.el('a',{href:'#/home?tab=0',text:'Home'});header.append(link);
 f.w.history.replaceState({},'','#/movies');f.w.history.pushState({},'','#/home');f.Browse.open('latestMovies');await f.flush();f.w.history.pushState({},'','#/details?id=film');f.document.getElementById('indexPage').classList.add('hide');let clicks=0;link.addEventListener('click',e=>{clicks++;e.preventDefault();});
 const fromDetails=event(f,link,'click',{button:0});assert.equal(clicks,1,'native handler receives one header click from details');assert(fromDetails.defaultPrevented);assert.equal(f.Browse.node,null);
 f.document.getElementById('indexPage').classList.remove('hide');f.w.history.replaceState({},'','#/movies');f.w.history.pushState({},'','#/home');f.Browse.open('latestMovies');await f.flush();const fromFeed=event(f,link,'click',{button:0});assert(fromFeed.defaultPrevented);assert.equal(clicks,1,'feed Home is handled once by Velvetfin');assert.equal(f.Browse.node,null);await f.flush();f.w.history.back();await f.flush();assert.equal(f.w.location.hash,'#/movies','one Back leaves home');
});

test('Customize selection drags do not dismiss, title slots stay intact and resize work is throttled',async t=>{
 const f=await runtime(t,{home:true});await f.Customize.show();const scrim=f.document.querySelector('.mqx-scrim'),panel=scrim.querySelector('.mqx-panel');event(f,panel,'pointerdown');event(f,scrim,'click');assert(f.Customize.open);event(f,scrim,'pointerdown');event(f,scrim,'click');assert(!f.Customize.open);
 f.document.querySelector('.skinHeader').remove();const title=f.el('div',{text:'Library title'}),userBox=f.el('div',{},f.el('button',{'aria-controls':'app-user-menu'})),header=f.el('header',{class:'MuiAppBar-root'},title,userBox);f.document.body.append(header);await f.flush();assert(!title.querySelector('.mqx-hbtn'));assert.equal(userBox.previousElementSibling.className,'mqx-hbtn');
 const frames=[],nativeFrame=f.w.requestAnimationFrame;let calls=0;
 f.w.requestAnimationFrame=callback=>{frames.push(callback);return 19;};f.Customize.ensureButton=()=>calls++;
 for(let i=0;i<25;i++)event(f,f.w,'resize');
 assert.equal(calls,0);assert.equal(frames.length,1,'use the live browser frame queue once');
 f.w.requestAnimationFrame=nativeFrame;frames[0](73);
 await f.flush();assert.equal(calls,1);
});

// proves: VF-0304
test('track option text-node mutations update inline values and Space keyup cannot reopen the list',async t=>{
 const f=await runtime(t),tracks=f.document.querySelector('.trackSelections'),select=tracks.querySelector('.selectAudio');tracks.classList.remove('hide');select.parentElement.classList.remove('hide');select.innerHTML='<option value="a">First</option><option value="b">Second</option>';f.TrackSelects.mount(tracks);const button=select.parentElement.querySelector('.mq-track-control');select.options[0].firstChild.data='Updated';await f.flush();assert(button.textContent.includes('Updated'));
 button.click();event(f,button,'keydown',{key:' '});assert(!f.TrackSelects.active);assert(event(f,button,'keyup',{key:' '}).defaultPrevented);assert(!f.TrackSelects.active);assert(!event(f,button,'keyup',{key:'x'}).defaultPrevented);
});

test('a visible parent reads directly, is proved against the library list, and empty filtering stays safe',async t=>{
 const f=await runtime(t,{response:(route,p)=>{if(route==='UserViews')return {Items:[{Id:'secret'},{Id:'visible'}]};if(route==='Items'){if(p.get('ParentId')==='secret')throw Error('offline');return {Items:[{Id:'allowed'}],TotalRecordCount:1};}}});
 await f.PrivateSettings.load();assert.equal((await f.Visibility.verified(null,f.Data.scope())).length,0);f.Prefs.values={...f.Prefs.blank(),libsHidden:['secret']};assert.equal((await f.Data.items({ParentId:'visible',IncludeItemTypes:'Movie'}))[0].Id,'allowed');
});

test('genre reads discard old account metadata and missing names never become global queries',async t=>{
 const f=await runtime(t),pending=gate();const original=f.client.getJSON;f.client.getJSON=url=>new URL(url).pathname==='/Genres'?pending.promise:original(url);await f.PrivateSettings.load();const loading=f.Data.genreList();await f.flush();f.setUser('other');pending.resolve({Items:[{Id:'private',Name:'Private'}]});assert.equal((await loading).length,0);
 f.Data.genreId=async()=>null;assert.equal((await f.Data.genre('missing')).length,0);
 const g=await runtime(t,{home:true}),id=gate();g.Data.genreId=()=>id.promise;g.Browse.open('genre:pending');await Promise.resolve();g.Browse.close({fromUrl:true});id.resolve('late');await g.flush();assert.equal(g.Browse.node,null);
});

test('partially removed hero controls and already complete or outside-root previews remain safe',async t=>{
 const f=await runtime(t,{home:true}),hero=f.Home.hero;hero.stage.children[0].querySelector('.mqh-hero-fav').remove();f.PHONE.set(true);assert.equal(hero.stage.children[0].querySelector('.mqh-mobile-list'),null);
 const card=f.buildCard(f.movies[0],'landscape');f.Home.root.append(card);f.Pop.root=f.Home.root;f.Pop.open(card);assert(f.Pop.node);f.Pop.close(true);f.document.body.append(card);f.Pop.open(card);assert.equal(f.Pop.node,null);
});

test('bookmarked feed Home navigation clears mq without going back to a different page',async t=>{
 const f=await runtime(t,{home:true});f.w.history.replaceState({},'','#/home?mq=latestMovies');f.Browse.sync();await f.flush();const length=f.w.history.length,link=f.el('a',{href:'#/home.html'});f.document.querySelector('.skinHeader').append(link);link.click();assert.equal(f.Browse.node,null);assert.equal(f.Browse.urlKey(),null);assert.equal(f.w.history.length,length);
});

for(const retain of [true,false])test('collection modal retains its exact page-local sibling anchor; sibling retained='+retain,async t=>{
 const f=await runtime(t),page=f.document.getElementById('itemDetailPage');f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);const entry=page._mqDetailLayout.collections[0],anchor=f.el('aside');page.append(anchor);const opener=page.querySelector('[aria-controls="'+entry.panel.id+'"]');f.Details.openCollection(page,entry.section,opener);assert.equal(entry.overlay.parentElement,page);assert.equal(entry.overlay.nextSibling,anchor);if(!retain)anchor.remove();f.Details.closeModal();assert.equal(entry.overlay.parentElement,page);assert.equal(entry.overlay.nextSibling,retain?anchor:null);
});

test('row ResizeObservers are disconnected before home contents are replaced or unmounted',async t=>{
 const observers=[];const f=await runtime(t,{home:true,beforeRun(w){w.ResizeObserver=class{constructor(fn){this.fn=fn;observers.push(this)}observe(node){this.node=node}disconnect(){this.disconnected=true}}}});const old=observers.slice();await f.Home.render(f.Home.root);await f.flush();assert(old.every(observer=>observer.disconnected));const current=observers.filter(observer=>!observer.disconnected);assert(current.length);f.Home.unmount(f.document.getElementById('homeTab'));assert(current.every(observer=>observer.disconnected));
});

test('Home preserves modified clicks, external links, invalid URLs and new-window targets',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();const link=f.el('a',{href:'#/home'});f.document.querySelector('.skinHeader').append(link);const target={target:link,preventDefault(){throw Error('native click intercepted')},stopImmediatePropagation(){throw Error('native click intercepted')}};
 for(const patch of [{defaultPrevented:true},{button:1},{metaKey:true},{ctrlKey:true},{shiftKey:true},{altKey:true}])f.Browse.homeClick({...target,...patch});
 link.target='_blank';f.Browse.homeClick(target);link.target='_self';link.href='https://external.test/#/home';f.Browse.homeClick(target);link.href='http://[';f.Browse.homeClick(target);assert(f.Browse.node);
});

test('native preview badges follow shared watched state rather than stale source-card indicators',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies';const page=f.el('div',{class:'libraryPage',id:'moviesPage'}),container=f.el('div',{class:'itemsContainer'});container.innerHTML=libraryCard('movie0','Movie');const card=container.firstElementChild;card.querySelector('.cardScalable').append(f.el('div',{class:'cardIndicators'},f.el('div',{class:'countIndicator indicator',text:'3'})));page.append(container);f.document.body.append(page);f.UserState.set(f.movies[0],{Played:true});f.Pop.attach(page);const preview=f.Pop.show(card,{...f.movies[0],UserData:{Played:false}},true);assert(!preview.querySelector('.mqh-native-watched').hidden);assert(preview.querySelector('.mqh-native-count').hidden);
});
