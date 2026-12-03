const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
const event=(f,node,type,props={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props);node.dispatchEvent(e);return e;};
const gate=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('cached complete artwork, channel shortcuts, indexed images and empty session state use native attributes',async t=>{
 const f=await runtime(t);Object.defineProperties(f.w.HTMLImageElement.prototype,{complete:{configurable:true,get:()=>true},naturalWidth:{configurable:true,get:()=>48},naturalHeight:{configurable:true,get:()=>24}});f.w.HTMLCanvasElement.prototype.getContext=()=>null;assert(f.img('/cached','mqh-img','').classList.contains('is-loaded'));
 assert(f.imageUrl('id','Backdrop','tag',0,1).includes('/Backdrop/1'));assert.equal(f.shortcutAttrs({Id:'channel',ChannelId:'c'})['data-channelid'],'c');f.w.sessionStorage.setItem('key','value');f.sessionSet('key',null);assert.equal(f.w.sessionStorage.getItem('key'),null);
 const logo=f.img('/bad','mqh-art-logo');const parent=f.el('div');parent.append(logo);event(f,logo,'error');assert.equal(parent.textContent,'');assert.deepEqual([...f.Look.lighten([40,20,0],.1)].map(Math.round),[91,45,0]);
});
test('preference metadata accepts custom hidden libraries, service choices and empty or missing stored values',async t=>{
 const f=await runtime(t);f.client.getJSON=async()=>({CustomPrefs:{libsCustom:'1',libsHidden:'A,B',services:'tiles',look:'{}'}});f.Prefs.loadedFor=null;await f.Prefs.load();assert.deepEqual([...f.Prefs.values.libsHidden],['A','B']);assert.equal(f.Prefs.values.services,'tiles');
 f.client.getJSON=async()=>({CustomPrefs:{libsCustom:'1'}});await f.Prefs.fetch('viewer');assert.equal(f.Prefs.values.libsHidden.length,0);f.client.getJSON=async()=>null;await f.Prefs.fetch('viewer');assert.equal(f.Prefs.values.home,'on');
 f.Prefs.values={};f.PrivateSettings.defaultHidden=null;f.CFG.serviceStyle=null;assert.equal(f.Prefs.rowsOn().length,12);assert.equal(f.Prefs.hiddenLibs().length,0);assert.equal(f.Prefs.serviceStyle(),'tiles');f.Prefs.values=null;f.setUser(null);assert.equal((await f.Prefs.load()).theme,'on');f.Look.apply(null);f.document.querySelector('#velvetfin-theme').remove();f.Prefs.apply();
});
test('late rejected preference reads and replaced private requests cannot own a new account',async t=>{
 const f=await runtime(t);const pending=gate();f.client.getJSON=()=>pending.promise;f.Prefs.loadedFor=null;const read=f.Prefs.load();await Promise.resolve();f.Prefs.loading=null;f.setUser('other');pending.reject(Error('offline'));await read;assert.notEqual(f.Prefs.loadedFor,'other');
 const privateRead=gate();f.client.getJSON=()=>privateRead.promise;f.PrivateSettings.loadedFor=null;const request=f.PrivateSettings.load();f.PrivateSettings.loading=null;f.setUser('third');privateRead.resolve(null);await request;assert.notEqual(f.PrivateSettings.loadedFor,'third');f.client.getJSON=async()=>({defaultHidden:[]});await f.PrivateSettings.load();assert.equal(f.PrivateSettings.defaultHidden.length,0);
});
test('valid empty server envelopes, unsupported collections and absent sort metadata return usable empty/default results',async t=>{
 const f=await runtime(t);f.client.getJSON=async url=>url.includes('Velvetfin/Settings')?{defaultHidden:[]}:url.includes('DisplayPreferences/')?{CustomPrefs:{}}:{Items:[]};f.Visibility.reset();assert.equal((await f.Visibility.getViews()).length,0);assert.equal((await f.Data.query({})).length,0);await f.PrivateSettings.load();assert.equal((await f.Visibility.verified(null,f.Data.scope())).length,0);
 f.Visibility.feedViews=async()=>[{Id:'unsupported',CollectionType:'books'}];assert.equal((await f.Visibility.visibleLibsFor()).length,0);f.Visibility.feedViews=async()=>[{Id:'hidden'}];f.Prefs.values.libsHidden=['hidden'];await f.Visibility.ready();assert.equal(f.Visibility.index.size,0);
 for(const sort of [undefined,'CommunityRating','DatePlayed']){const list=f.Data.sortMerged([{},{}],sort);assert.equal(list.length,2);}f.CFG.heroSource=null;f.CFG.heroCount=0;assert.equal((await f.Data.hero()).length,0);assert.equal(f.BROWSE.resolve(null),null);
});
test('mixed continue/history metadata remains deduplicated and released-title sorting handles absent dates',async t=>{
 const f=await runtime(t);f.client.getJSON=async url=>url.includes('Resume')?{Items:[{Id:'movie',Type:'Movie'}]}:url.includes('NextUp')?{Items:[{Id:'episode',SeriesId:'series'}]}:url.includes('Velvetfin/Settings')?{defaultHidden:[]}:url.includes('DisplayPreferences/')?{CustomPrefs:{}}:{Items:[]};assert.equal((await f.Data.continueWatching()).length,2);
 f.Data.items=async p=>p.IncludeItemTypes==='Movie'?[{Id:'missing-date'},{Id:'dated',PremiereDate:'2025'}]:[{Id:'no-series'},{Id:'ep1',SeriesId:'series',PremiereDate:'2026'},{Id:'ep2',SeriesId:'series'}];f.Data.query=async()=>[{Id:'series'},{Id:'missing-series'}];assert.equal((await f.Data.recent()).length,1);
 f.Data.items=async()=>[{Type:'Movie',Id:'base',Name:'Base'}];assert.equal((await f.Data.because()).items.length,0);f.Data.items=async()=>[{}];assert.equal((await f.Data.genreList()).length,0);
 for(const sort of ['name','rating','premiere','added','played'])assert.equal(f.sortItems([{},{}],sort).length,2);
});
test('lazy row observers ignore offscreen entries and removed loaders without blocking other rows',async t=>{
 const f=await runtime(t,{autoIntersect:false});const node=f.el('div');f.document.body.append(node);let calls=0;node._load=()=>calls++;f.Lazy.observe(node);f.Lazy.io.fn([{target:node,isIntersecting:false}],f.Lazy.io);assert.equal(calls,0);delete node._load;f.Lazy.io.fn([{target:node,isIntersecting:true}],f.Lazy.io);assert.equal(calls,0);
 const track=f.buildTrack('Reduced motion');f.document.body.append(track.viewport);Object.defineProperty(track.track,'clientWidth',{value:1000});f.REDUCED_MOTION.set(true);track.viewport.querySelector('.mqh-arrow--next').click();assert(track.track.scrollLeft>0);
});
test('hero next-up fallbacks, missing pagination dots, mobile controls and hidden tab callbacks remain safe',async t=>{
 const f=await runtime(t,{home:true});const hero=f.Home.hero;f.Data.nextUpFor=async()=>null;hero.slide(f.series[0],0);f.Pop.build(f.series[0]);await f.flush();f.Data.nextUpFor=async()=>({...f.episode,UserData:{PlaybackPositionTicks:0}});const slide=hero.slide(f.series[0],0);f.Pop.build(f.series[0]);await f.flush();assert(slide.querySelector('[data-action="play"]').textContent.includes('Play S1'));
 hero.dots.textContent='';hero.go(1);f.PHONE.set(true);const detached=hero.slide(f.movies[0],0);f.PHONE.set(false);hero.node.append(detached);f.PHONE.set(false);event(f,hero.node,'focusout',{relatedTarget:hero.node});event(f,hero.node,'keydown',{key:'ArrowUp'});
 hero.render([{Id:'empty1',Name:'Empty1',Type:'Movie'},{Id:'empty2',Name:'Empty2',Type:'Movie'}]);hero.paused=false;hero.waiting=true;Object.defineProperty(f.document,'hidden',{configurable:true,value:true});hero.schedule();await f.advance(f.CFG.heroSeconds*1000);assert(hero.waiting);hero.waiting=false;hero.schedule();await f.advance(f.CFG.heroSeconds*1000);event(f,f.document,'visibilitychange');hero.node.remove();Object.defineProperty(f.document,'hidden',{configurable:true,value:false});event(f,f.document,'visibilitychange');assert(!hero.waiting);
});
test('favorite and watched responses after sign-out cannot dirty another account home',async t=>{
 const f=await runtime(t);const fav=gate(),watched=gate();f.client.ajax=()=>fav.promise;f.client.markPlayed=()=>watched.promise;const item={Id:'item',Name:'Title'},like=f.favButton(item,'like'),button=f.watchedButton(item);like.click();button.click();f.Home.dirty.clear();f.setUser(null);fav.resolve({});watched.resolve({});await f.flush();assert.equal(f.Home.dirty.size,0);
});
