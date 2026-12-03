const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

test('VF-0295 administrator service Off neither fetches the service index nor mounts service rows',async t=>{
 const f=await runtime(t,{home:true,config:{serviceStyle:'off'}});
 assert(!f.Home.root.querySelector('[data-row="services"]'));
 assert(!f.requests.some(request=>request.route==='Items'&&String(request.query.Fields).includes('Studios')));
 await f.Customize.show();assert.equal(f.document.querySelector('[data-feed="services"] [role="switch"]').getAttribute('aria-checked'),'false');
});

test('VF-0296 explicit Velvetfin Tiles survives when the dashboard default is Bar',async t=>{
 const original={CustomPrefs:{services:'tiles',native:'preserve'}};
 const f=await runtime(t,{home:true,config:{serviceStyle:'bar'},response:route=>route==='DisplayPreferences/velvetfin'?original:undefined});
 assert.equal(f.Prefs.serviceStyle(),'tiles');assert(f.Home.root.querySelector('.mqh-services--tiles'));
 await f.Customize.show();assert.equal(f.document.querySelector('[aria-label="Service layout"] [data-style="tiles"]').getAttribute('aria-checked'),'true');
 assert.equal(await f.Prefs.save({motion:'off'}),true);
 const saved=JSON.parse(f.requests.find(request=>request.route==='save').options.data);
 assert.equal(saved.CustomPrefs.services,'tiles');assert.equal(saved.CustomPrefs.native,'preserve');assert.equal(saved.CustomPrefs.motion,'off');
});

test('VF-0330 successive 100-item server pages have no duplicate boundary or skipped next title',async t=>{
 const all=Array.from({length:201},(_,index)=>({Id:'ordered'+index,Type:'Movie'})),calls=[];
 const f=await runtime(t,{response:(route,query)=>{if(route!=='Items')return;const start=Number(query.get('StartIndex')||0),limit=Number(query.get('Limit'));calls.push({StartIndex:start});return {Items:all.slice(start,start+limit),TotalRecordCount:all.length}}});await f.PrivateSettings.load();
 const first=await f.Data.page({IncludeItemTypes:'Movie'},0,100),second=await f.Data.page({IncludeItemTypes:'Movie'},first.next,100);
 const ids=Array.from(first.items.concat(second.items),item=>item.Id);
 assert.equal(ids.length,200);assert.equal(new Set(ids).size,200);assert.equal(ids[99],'ordered99');assert.equal(ids[100],'ordered100');assert.equal(ids[199],'ordered199');
 assert.equal(second.next,200);assert.deepEqual(calls.map(query=>query.StartIndex),[0,100]);
});

test('VF-0333 empty viewing history retains every eligible genre in a stable same-day fallback order',async t=>{
 const genres=[{Id:'drama',Name:'Drama'},{Id:'comedy',Name:'Comedy'},{Id:'adventure',Name:'Adventure'},{Id:'format',Name:'TV Movie'}];
 const f=await runtime(t,{response:route=>route==='Genres'?{Items:genres}:undefined});await f.PrivateSettings.load();f.Data.items=async()=>[];
 const first=Array.from(await f.Data.genreList()),second=Array.from(await f.Data.genreList());
 assert.deepEqual(first,second);assert.deepEqual([...first].sort(),['Adventure','Comedy','Drama']);assert.equal(new Set(first).size,3);
});

test('VF-0339 preference response completed after native sign-out cannot apply private values',async t=>{
 const f=await runtime(t);let release;const owner=f.Prefs.scope(),key=f.Prefs.localKey(owner);assert(key);const cached=f.Prefs.readLocalRecord(f.w.localStorage.getItem(key),owner);assert(cached,'startup cache must be valid for this server and user');assert.equal(cached.serverId,owner.server);assert.equal(cached.userId,owner.uid);f.w.localStorage.removeItem(key);assert.equal(f.w.localStorage.getItem(key),null,'exercise a fresh read without an owned durable fallback');f.Prefs.invalidateOwner();
 f.client.getJSON=()=>new Promise(resolve=>release=resolve);const applications=[];f.Prefs.apply=()=>applications.push({theme:f.Prefs.values.theme,home:f.Prefs.values.home,look:f.Prefs.values.look,themeOn:f.Prefs.themeOn(),current:f.Prefs.hasCurrentValues()});
 const pending=f.Prefs.load(true);await Promise.resolve();f.setUser(null);release({CustomPrefs:{theme:'off',home:'off',look:'{"accent":"#123456"}'}});await pending;
 assert.deepEqual(applications,[{theme:'on',home:'on',look:null,themeOn:false,current:false}],'only initial fail-closed defaults may apply');assert.equal(f.Prefs.themeOn(),false);assert.equal(f.Prefs.hasCurrentValues(),false);assert.equal(f.Prefs.loadedFor,null);assert.notEqual(f.Prefs.values.home,'off');assert.notEqual(f.Prefs.values.theme,'off');assert.equal(f.Prefs.values.look,null);
});

test('VF-0378 fresh home renders saved admin row order with personal disabled rows absent',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['gems','latestMovies','mylist']},response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:{rowsOff:'latestMovies'}}:undefined});
 assert.deepEqual(Array.from(f.Home.root.querySelectorAll('[data-row]'),node=>node.dataset.row),['gems','mylist']);
 assert(!f.Home.root.querySelector('[data-row="latestMovies"]'));
});

test('VF-0379 a cached empty enabled feed remains stable through repeated home renders',async t=>{
 let reads=0;const f=await runtime(t,{home:true,config:{rows:['mylist']},response:(route,query)=>{if(route==='Items'&&query.get('IsFavorite')==='true'){reads++;return {Items:[],TotalRecordCount:0}}}});
 assert.equal(reads,1);assert(f.Home.root.querySelector('[data-row="mylist"].mqh-row--empty[hidden]'));
 for(let iteration=0;iteration<3;iteration++){await f.Home.render(f.Home.root);await f.flush();assert(f.Home.root.querySelector('[data-row="mylist"].mqh-row--empty[hidden]'));assert(!f.Home.root.querySelector('.mqh-load-error'))}
 assert.equal(reads,1);
});
