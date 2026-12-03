const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const gate=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};

// proves: VF-0472
test('VF-0472 metadata-only Data.query preserves recent favorite and watched overlays',async t=>{
 const f=await runtime(t,{response:(route,p)=>route==='Items'&&p.get('EnableUserData')==='false'?{Items:[{Id:'movie0',Name:'Metadata only'}]}:undefined});
 const item={...f.movies[0],UserData:{IsFavorite:false,Played:false}},fav=f.favButton(item,'test'),watched=f.watchedButton(item);f.document.body.append(fav,watched);
 f.UserState.set(item,{IsFavorite:true,Played:true});assert.equal(fav.getAttribute('aria-pressed'),'true');
 await f.Data.query({IncludeItemTypes:'Episode',EnableUserData:false});assert.equal(fav.getAttribute('aria-pressed'),'true');assert.equal(f.UserState.read(item).Played,true);
 for(const data of [null,12,[],{}, {PlaybackPositionTicks:1}]){f.UserState.accept({Id:item.Id,UserData:data});assert.equal(fav.getAttribute('aria-pressed'),'true');assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);}
 f.client.getJSON=async()=>({Items:[{Id:item.Id,UserData:{IsFavorite:false}}]});await f.Data.query({});assert.equal(fav.getAttribute('aria-pressed'),'false');assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);
 f.client.getJSON=async()=>({Items:[{...item,UserData:{IsFavorite:false,Played:false}}]});await f.Data.query({});assert.equal(fav.getAttribute('aria-pressed'),'false');assert.equal(f.UserState.read(item).Played,false);
});
test('responses started before a local change cannot clear it, even when cloned and remembered',async t=>{
 const held=gate(),entered=gate(),f=await runtime(t,{response:(route,p)=>{if(route==='Items'&&p.get('SearchTerm')==='held'){entered.resolve();return held.promise;}}});
 const item={...f.movies[0],UserData:{IsFavorite:false}},button=f.favButton(item,'test');f.document.body.append(button);const request=f.Data.query({SearchTerm:'held'});await within(entered.promise, 10000, 'Waiting for entered.promise in check_review_followups.cjs');
 f.UserState.set(item,{IsFavorite:true});held.resolve({Items:[{...item,UserData:{IsFavorite:false}}]});const old=(await request)[0];f.remember({...old});assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(f.UserState.read(item).IsFavorite,true);
});
test('a direct scanned query filters hidden user state before acceptance',async t=>{
 const f=await runtime(t);await f.PrivateSettings.load();f.Prefs.values.libsHidden=['secret'];f.Visibility.index=new Set(['hidden']);
 f.client.getJSON=async url=>{const q=new URL(url).searchParams;if(new URL(url).pathname==='/UserViews')return{Items:[{Id:'secret',CollectionType:'movies'},{Id:'movies',CollectionType:'movies'}]};const found=(q.has('ParentId')?['visible']:['hidden','visible']).map(Id=>({Id,UserData:{IsFavorite:true}}));return{Items:found,TotalRecordCount:found.length};};
 await f.Visibility.getViews();const seen=[],accept=f.UserState.accept;f.UserState.accept=function(item){seen.push(item.Id);return accept.call(this,item);};const scan={};f.Visibility.captureRevision(scan,f.Data.scope());await f.Data.query({},scan);assert.deepEqual(seen,['visible']);
});
test('the native item observer preserves a null response',async t=>{const f=await runtime(t,{beforeRun:(w,client)=>{client.getItem=async()=>null;}});assert.equal(await f.client.getItem('viewer','missing'),null)});

// proves: VF-0473
test('VF-0473 Customize uses the published Balanced mix and Newly added wording',async t=>{
 const schema=require('../../tools/settings_fixture.cjs'),f=await runtime(t,{home:true,config:{heroChoices:schema.heroChoices}});await f.Customize.show();
 assert.equal(schema.heroChoices.find(choice=>choice.key==='random').unwatchedOnly,true,'Surprise me publishes its unwatched-only policy');
 const fallback=await runtime(t,{home:true});await fallback.Customize.show();assert([...fallback.document.querySelectorAll('[aria-label="Featured titles"] option')].some(option=>option.value==='random'&&option.textContent.includes('unwatched only')),'fallback wording matches the published policy');
 const select=f.document.querySelector('[aria-label="Featured titles"]');assert.equal(select.querySelector('[value="auto"]').textContent,'Balanced mix');assert.equal(select.querySelector('[value="latest"]').textContent,'Newly added (unwatched only)');
});

// VF-0474's former full-index-refresh assertions are superseded by the
// current-membership, notification, actor, and request tests in
// check_visibility_revision.cjs. Refreshing an old index on each result can
// neither prove visible membership nor satisfy the F-02 request budget.
// proves: VF-0474
test('VF-0474 paged results discard actor and visibility changes during a native read',async t=>{
 for(const change of ['actor','hidden','index']){
  const f=await runtime(t),entered=gate(),pending=gate();f.Prefs.values.libsHidden=['secret'];f.Visibility.index=new Set(['hidden']);f.Visibility.builtAt=f.w.Date.now();f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'}];f.Data.query=async()=>{entered.resolve();return pending.promise};
  const page=f.Data.page({IncludeItemTypes:'Movie'},0,24);await within(entered.promise, 10000, 'Waiting for entered.promise in check_review_followups.cjs');if(change==='actor')f.setUser('other');if(change==='hidden')f.Prefs.values.libsHidden=['other'];if(change==='index')f.Visibility.index=new Set();pending.resolve([{Id:'newsecret'}]);if(change==='actor')assert.equal((await page).items.length,0,change);else await assert.rejects(page,error=>error.name==='VisibilityChangedError');
 }
});
// proves: VF-0474
test('VF-0474 See all accepts its own expired library-list refresh',async t=>{
 const views=[{Id:'a',CollectionType:'movies'},{Id:'b',CollectionType:'movies'},{Id:'secret',CollectionType:'movies'}];
 const f=await runtime(t,{response:(route,q)=>route==='UserViews'?{Items:views}:route==='Items'&&['a','b'].includes(q.get('ParentId'))?{Items:[{Id:'public'}],TotalRecordCount:1}:undefined});f.Prefs.values.libsHidden=['secret'];f.Visibility.index=new Set(['hidden']);f.Visibility.builtAt=f.w.Date.now()-11000;f.Visibility.ready=async()=>{};
 f.Visibility.views=views.slice();f.Visibility.viewsAt=f.w.Date.now()-301000;f.Visibility.viewsFor='viewer';f.Visibility.viewsOwner=f.client;f.Visibility.viewsServer='server';let calls=0;f.Data.query=async()=>{calls++;return [{Id:'public'}]};
 const page=await f.Data.page({IncludeItemTypes:'Movie'},0,24);assert.equal(calls,1);assert.deepEqual(Array.from(page.items,x=>x.Id),['public']);
});
// proves: VF-0474
test('VF-0474 an initial library-list read does not discard a no-hidden paged response',async t=>{
 const entered=gate(),pending=gate();const f=await runtime(t,{response:(route,p)=>{if(route==='Items'&&p.get('EnableTotalRecordCount')==='true'){entered.resolve();return pending.promise;}}});
 f.Visibility.ready=async()=>{};f.Prefs.values.libsHidden=[];f.Visibility.views=null;f.Visibility.viewsAt=0;
 const result=f.Data.page({IncludeItemTypes:'Movie'},0,24);await within(entered.promise, 10000, 'Waiting for entered.promise in check_review_followups.cjs');await f.Visibility.getViews();pending.resolve({Items:[{Id:'public'}],TotalRecordCount:1});
 assert.deepEqual(Array.from((await result).items,x=>x.Id),['public']);
});
// proves: VF-0474

// proves: VF-0475
test('VF-0475 canceled home cache-miss hover never reopens its late result',async t=>{
 const f=await runtime(t,{home:true}),pending=gate(),item={...f.movies[0],Id:'latehover'},card=f.buildCard(item,'landscape');f.Home.root.append(card);f.Pop.root=f.Home.root;f.Items.delete('latehover');f.client.getItem=()=>pending.promise;
 f.Pop.pointer={x:1,y:1};f.document.elementFromPoint=()=>card;f.Pop.open(card);f.Pop.cancel();f.Pop.pointer=null;pending.resolve(item);await f.flush();
 assert(f.Pop.node===null,'a canceled Home hover must stay closed');
});
// proves: VF-0475
test('VF-0475 home fallback opens only for the current pointer or an explicit open',async t=>{
 for(const mode of ['current','moved','cleared','route','actor','explicit']){
  const f=await runtime(t,{home:true}),pending=gate(),item={...f.movies[0],Id:'latehover'},card=f.buildCard(item,'landscape'),other=f.buildCard({...f.movies[1],Id:'othercard'},'landscape');f.Home.root.append(card,other);f.Pop.root=f.Home.root;f.Items.delete('latehover');f.client.getItem=()=>pending.promise;
  f.Pop.pointer=mode==='explicit'?null:{x:1,y:1};f.document.elementFromPoint=()=>mode==='moved'?other:card;f.Pop.open(card);if(mode==='cleared')f.Pop.pointer=null;if(mode==='route')f.w.history.replaceState({},'','#/details?id=other');if(mode==='actor')f.setUser('other');pending.resolve(item);await f.flush();assert.equal(!!f.Pop.node,mode==='current'||mode==='explicit',mode);
 }
});
