const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const film=(n,extra={})=>({Id:'film'+n,Name:'Distinct title '+n+' story',Type:'Movie',ImageTags:{Logo:'logo'},BackdropImageTags:['art'],...extra});
async function fixture(t,options={}){const f=await runtime(t,options);await f.PrivateSettings.load();return f;}

// proves: VF-0284
test('balanced mix limits a TMDb franchise to one title and fills with the next candidates',async t=>{
 const f=await fixture(t);f.CFG.heroCount=4;const calls=[],movies=[film(0,{Name:'Halloween',ProviderIds:{TmdbCollection:'91361'}}),film(1,{Name:'Halloween Kills',ProviderIds:{TmdbCollection:'91361'}}),film(2,{Name:'Halloween Ends',ProviderIds:{TmdbCollection:'91361'}}),film(3),film(4),film(5)];
 f.Data.items=async q=>{calls.push(q);return q.IncludeItemTypes==='Movie'?movies:[]};const result=await f.Data.hero('auto');assert.equal(result.length,4);assert.equal(result.filter(i=>i.ProviderIds?.TmdbCollection==='91361').length,1);assert(result.every(i=>i._kicker==='Newly added'));assert(calls.every(q=>q.Fields.includes('ProviderIds')&&q.Limit===12));
});

test('franchise fallback handles numbered/roman sequels, punctuation, missing titles and malformed collection metadata',async t=>{
 const f=await fixture(t);for(const Name of ['Halloween II','HALLOWEEN 2'])assert.equal(f.heroFranchise({Id:'id',Name}),f.heroFranchise({Id:'other',Name:'Halloween'}));
 assert.notEqual(f.heroFranchise({Name:'Halloween Kills'}),f.heroFranchise({Name:'Halloween'}));assert.equal(f.heroFranchise({ProviderIds:{TmdbCollection:42}}),'collection:42');assert.equal(f.heroFranchise({ProviderIds:{TmdbCollection:' 42 '}}),'collection:42');
 for(const value of [0,-1,NaN,{},[]])assert.equal(f.heroFranchise({Id:'title',Name:'Title',ProviderIds:{TmdbCollection:value}}),'id:title');assert.equal(f.heroFranchise({Id:'AA-BB'}),'id:aabb');
 const selected=f.HeroSeen.select([{...film(1),BackdropImageTags:[]},{...film(2),BackdropImageTags:undefined},film(3),{...film(3),Name:'Duplicate ID'},film(4,{Name:film(3).Name})],7);assert.equal(selected.length,1);
});
test('Rocky collection and short numbered-name fallback each select one title without grouping ordinary prefixes',async t=>{
 const f=await fixture(t),names=['Rocky','Rocky II','Rocky III'];
 const collection=names.map((Name,i)=>film(i,{Name,ProviderIds:{TmdbCollection:'1575'}}));assert.equal(f.HeroSeen.select(collection,7).length,1,'TMDb collection takes precedence');
 const fallback=names.map((Name,i)=>film(i,{Name}));assert.equal(f.HeroSeen.select(fallback,7).length,1,'short bare and Roman numbered titles group');
 assert.equal(f.HeroSeen.select([film(10,{Name:'Rocky'}),film(11,{Name:'Rocky 2'})],7).length,1,'Arabic sequels group');
 assert.equal(f.HeroSeen.select([film(12,{Name:'Rocky'}),film(13,{Name:'Rocky Road'})],7).length,2,'ordinary shared prefixes remain distinct');
});
test('M-3 Featured history groups only canonical Roman suffixes of up to four letters',async t=>{
 const f=await fixture(t);
 for(const suffix of ['i','iv','xix','xlix','xcii','cm','mcm','mmm']){
  assert.equal(f.heroFranchise({Name:'Rocky Film '+suffix}),'name:rocky film',suffix);
  assert.equal(f.HeroSeen.select([film(1,{Name:'Rocky'}),film(2,{Name:'Rocky '+suffix})],7).length,1,suffix);
 }
 for(const suffix of ['iiv','iiii','vx','ic','mmmm','mdclxvi']){
  assert.equal(f.heroFranchise({Name:'Rocky Film '+suffix}),'name:rocky film '+suffix,suffix);
  assert.equal(f.HeroSeen.select([film(1,{Name:'Rocky'}),film(2,{Name:'Rocky '+suffix})],7).length,2,suffix);
 }
});
test('featured selection tolerates an unnamed item with artwork',async t=>{const f=await fixture(t);assert.equal(f.HeroSeen.select([film(0,{Name:null})],1).length,1)});

test('Featured history keeps the original native items through ordering and selection', async t => {
    const f = await fixture(t);
    const seen = film(1, { Overview: 'Previously featured', UserData: { IsFavorite: true } });
    const unseen = film(2, { Overview: 'Fresh feature', UserData: { IsFavorite: false } });
    const ordered = f.HeroSeen.prioritize([seen, unseen], [{ id: seen.Id, at: f.w.Date.now() }]);
    const selected = f.HeroSeen.select(ordered, 2);
    assert.equal(ordered[0], unseen);
    assert.equal(ordered[1], seen);
    assert.equal(selected[0], unseen);
    assert.equal(selected[1], seen);
});

test('consecutive fresh carousel renders prefer different titles from the same pools',async t=>{
 const f=await fixture(t);f.CFG.heroCount=3;const movies=Array.from({length:12},(_,i)=>film(i));f.Data.items=async q=>q.IncludeItemTypes==='Movie'?movies:[];
 const first=await f.Data.hero('auto'),second=await f.Data.hero('auto');assert.notEqual(first[0].Id,second[0].Id);assert(second.every(item=>!first.some(old=>old.Id===item.Id)));
 const saved=f.HeroSeen.read('viewer');assert.equal(saved.length,6);assert(saved.every(entry=>Number.isFinite(entry.at)));
 const root=f.el('div');f.document.body.append(root);const hero=new f.Hero(root);root.append(hero.node);hero.render(first);hero.render(second);assert.equal(hero.items[0].Id,second[0].Id);hero.destroy();
});

// proves: VF-0291
test('seen history expires after three days, ignores future timestamps and keeps at most 30 ids per user',async t=>{
 const f=await fixture(t),now=f.w.Date.now(),items=[film(1),film(2),film(3)];const ordered=f.HeroSeen.prioritize(items,[{id:'film1',at:now},{id:'film2',at:now-4*86400000},{id:'film3',at:now+1}]);assert.deepEqual(ordered.map(i=>i.Id),['film2','film3','film1']);
 f.HeroSeen.record('viewer',Array.from({length:40},(_,i)=>film(i)));assert.equal(f.HeroSeen.read('viewer').length,30);f.HeroSeen.record('viewer',[film(10)]);assert.equal(f.HeroSeen.read('viewer').at(-1).id,'film10');assert.equal(f.HeroSeen.read('viewer').length,30);
 f.HeroSeen.record('viewer',[film(1)]);f.Data.items=async()=>items;const beforeRequests=f.requests.length;const chosen=await f.Data.hero('latest');assert.notEqual(chosen[0].Id,'film1');assert.equal(f.requests.length,beforeRequests,'recent history never causes a server request');
 const before=f.w.localStorage.getItem('velvetfin:hero-seen:viewer');f.setUser('other');f.HeroSeen.record('viewer',[film(99)]);assert.equal(f.w.localStorage.getItem('velvetfin:hero-seen:viewer'),before);assert.equal(f.HeroSeen.read('other').length,0);
 let coercions=0;
 f.setUser({toString(){coercions++;return 'viewer';}});
 f.HeroSeen.record('viewer',[film(99)]);
 assert.equal(coercions,0,'native user identity is compared without coercion');
 assert.equal(f.w.localStorage.getItem('velvetfin:hero-seen:viewer'),before,'an object matching the storage key cannot overwrite history');
});

test('corrupt history and unavailable storage never prevent a featured lineup',async t=>{
 const f=await fixture(t);for(const value of ['{bad','null','{}','[null,{}, {"id":4,"at":1},{"id":"x","at":"bad"}]']){f.w.localStorage.setItem('velvetfin:hero-seen:viewer',value);assert.equal(f.HeroSeen.read('viewer').length,0);}
 f.Data.items=async()=>[film(1)];f.w.Storage.prototype.setItem=()=>{throw Error('blocked')};assert.equal((await f.Data.hero())[0].Id,'film1');
});

for(const choice of ['auto','latest','favorites','random'])test('per-user featured source overrides dashboard defaults: '+choice,async t=>{
 const f=await fixture(t);f.CFG.heroSource='tag';f.CFG.heroTag='Admin';f.Prefs.values={...f.Prefs.blank(),hero:choice};const queries=[];f.Data.items=async q=>{queries.push(q);return [film(queries.length)]};await f.Data.hero();assert(queries.every(q=>!q.Tags));
 if(choice==='auto')assert.equal(queries.length,3);else if(choice==='latest')assert.equal(queries[0].SortBy,'DateCreated');else if(choice==='favorites')assert(queries[0].IsFavorite);else assert.equal(queries[0].MinCommunityRating,6);
});

test('a saved personal Balanced mix continues overriding the new Surprise me default',async t=>{
 const f=await fixture(t,{home:true,config:{heroSource:'random'}});await f.Prefs.save({hero:'auto'});
 const queries=[];f.Data.items=async q=>{queries.push(q);return [film(queries.length)]};
 await f.Data.hero();assert.equal(queries.length,3,'personal Balanced mix keeps its three source pools');
 await f.Customize.show();assert.equal(f.document.querySelector('[aria-label="Featured titles"]').value,'auto');
});

// proves: VF-0290
test('empty My List falls back to the balanced pools with their accurate labels',async t=>{
 const f=await fixture(t);f.Prefs.values={...f.Prefs.blank(),hero:'favorites'};const queries=[];f.Data.items=async q=>{queries.push(q);if(q.IsFavorite)return [];return [film(queries.length)]};const titles=await f.Data.hero();assert.equal(queries.length,4);assert(titles.some(i=>i._kicker==='Newly added'));assert(titles.some(i=>i._kicker==='New episodes'));assert(titles.some(i=>i._kicker==='Highly rated'));assert(!titles.some(i=>i._kicker==='From My List'));
});

// proves: VF-0285, VF-0286, VF-0287, VF-0289
for(const [id,source,automatic]of [['VF-0285','latest',true],['VF-0286','random',true],['VF-0287','favorites',false],['VF-0289','tag',false]])test(id+' '+source+' applies the franchise rule only to automatic choices',async t=>{
 const f=await fixture(t);f.CFG.heroCount=7;f.CFG.heroTag='Deliberate tag';
 const siblings=Array.from({length:4},(_,i)=>film(i,{Name:'Family film '+i,ProviderIds:{TmdbCollection:'100'}}));
 const others=Array.from({length:3},(_,i)=>film(i+10,{Name:'Distinct film '+i,ProviderIds:{TmdbCollection:String(200+i)}}));
 f.Data.items=async()=>siblings.concat(others);
 const chosen=await f.Data.hero(source),family=chosen.filter(item=>item.ProviderIds.TmdbCollection==='100');
 assert.equal(family.length,automatic?1:4);assert.equal(chosen.length,automatic?4:7);
});

for(const source of ['collection','tag'])test('admin '+source+' remains the default fifth option and personal overrides persist',async t=>{
 const f=await fixture(t,{home:true,config:{heroSource:source},response:r=>r==='Velvetfin/Settings'?{defaultHidden:[],heroCollection:source==='collection'?'Configured':'',heroTag:source==='tag'?'Configured':''}:undefined});await f.Customize.show();const select=f.document.querySelector('[aria-label="Featured titles"]');assert.equal(select.options.length,5);assert.equal(select.value,source);assert.equal(select.options[4].textContent,source==='collection'?'Featured collection':'Featured tag');select.value='auto';select.dispatchEvent(new f.w.Event('change'));f.document.querySelector('.mqx-done').click();await f.flush();assert.equal(f.Prefs.values.hero,'auto');await f.Customize.show();assert.equal(f.document.querySelector('.mqx-scrim:not(.is-leaving) [aria-label="Featured titles"]').value,'auto');
});

test('Featured titles saves per account, changes the home cache and survives another device',async t=>{
 const f=await fixture(t,{home:true}),cache=f.Home.cache;assert.equal(cache.key.split('|')[3],'random');await f.Customize.show();const select=f.document.querySelector('[aria-label="Featured titles"]');assert.equal(select.options.length,4);assert.equal(select.value,'random');select.value='favorites';select.dispatchEvent(new f.w.Event('change'));f.document.querySelector('[aria-label="Reset feeds to defaults"]').click();f.document.querySelector('.mqx-done').click();await f.flush();assert.equal(f.Prefs.values.hero,'favorites');assert.notEqual(f.Home.cache,cache);assert.equal(f.Home.cache.key.split('|')[3],'favorites');
 const saved=JSON.parse(f.requests.filter(r=>r.route==='save').at(-1).options.data).CustomPrefs;assert.equal(saved.hero,'favorites');const device=await fixture(t,{response:route=>route==='DisplayPreferences/velvetfin'?{CustomPrefs:saved}:undefined});await device.Prefs.load();assert.equal(device.Prefs.values.hero,'favorites');
 f.setUser('other');for(const tick of f.intervals)tick();await f.flush();await f.Customize.show();assert.equal(f.document.querySelector('[aria-label="Featured titles"]').value,'random');
});

test('invalid stored sources follow the dashboard and recognized sources survive default changes',async t=>{
 const f=await fixture(t,{config:{heroSource:'collection'}});assert.equal(f.Prefs.sanitize({hero:'tag'}).hero,'tag');assert.equal(f.Prefs.sanitize({hero:'bogus'}).hero,null);assert.equal(f.Prefs.sanitize({hero:'collection'}).hero,'collection');f.CFG.heroSource='tag';assert.equal(f.Prefs.sanitize({hero:'tag'}).hero,'tag');
 const g=await fixture(t,{home:true,config:{heroSource:'unsupported'}});await g.Customize.show();assert.equal(g.document.querySelector('[aria-label="Featured titles"]').value,'auto');
 const h=await fixture(t,{home:true,config:{heroSource:null}});await h.Customize.show();assert.equal(h.document.querySelector('[aria-label="Featured titles"]').value,'random');
});

test('Surprise me is the default and never falls back to watched titles',async t=>{
 const f=await fixture(t,{home:true});const queries=[];
 f.Data.items=async q=>{queries.push(q);return q.MinCommunityRating ? [] : [film(10)]};
 const titles=await f.Data.hero();assert.equal(titles.length,1);assert.equal(queries.length,2);
 assert(queries.every(q=>q.IsPlayed===false),'both the first request and the fallback remain unwatched-only');
 assert.equal(queries[0].MinCommunityRating,6);assert.equal(queries[1].MinCommunityRating,undefined);
 f.Data.items=async q=>{assert.equal(q.IsPlayed,false);return []};assert.equal((await f.Data.hero()).length,0,'no watched fallback when every title is watched');
});

for(const stage of ['ready','items'])test('late carousel '+stage+' response cannot record titles for a different user',async t=>{
 const f=await fixture(t);let release;const pending=new Promise(resolve=>release=resolve);if(stage==='ready')f.Visibility.ready=()=>pending;else f.Data.items=()=>pending;const loading=f.Data.hero('latest');await f.flush();f.setUser('other');release([film(1)]);assert.equal((await loading).length,0);assert.equal(f.HeroSeen.read('other').length,0);
});
