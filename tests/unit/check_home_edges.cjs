const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
const event=(f,node,type,props={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props);node.dispatchEvent(e);return e;};
test('hero previous/next arrows, reduced motion and single-title metadata remain usable',async t=>{
 const f=await runtime(t,{home:true});const hero=f.Home.hero;hero.node.querySelector('.mqh-hero-arrow.mqh-arrow--next').click();assert.equal(hero.index,1);hero.node.querySelector('.mqh-arrow--prev').click();assert.equal(hero.index,0);hero.render([f.movies[0]]);assert(hero.dots.hidden);assert(!hero.node.querySelector('.mqh-hero-arrow'));
 for(const item of [{Id:'empty',Name:'Missing',Type:'Movie'},{...f.series[0],ChildCount:1,OfficialRating:'TV-PG'},{...f.series[0],ChildCount:0},f.episode]){const slide=hero.slide(item,0);assert(slide.textContent.includes(item.Name)||slide.querySelector('img'));}
 f.REDUCED_MOTION.set(true);assert.equal(hero.seconds(),0);hero.schedule();f.REDUCED_MOTION.set(false);f.CFG.heroSeconds=0;assert.equal(hero.seconds(),0);hero.schedule();
 f.PHONE.set(true);hero.render([{Id:'missing1',Name:'Missing 1',Type:'Movie'},{Id:'missing2',Name:'Missing 2',Type:'Movie'}]);hero.go(1);assert.equal(hero.ambient.style.getPropertyValue('--mqh-ambient'),'none');
 hero.node.getBoundingClientRect=()=>({left:0,right:300,top:0,bottom:200,width:300,height:200});event(f,hero.node,'pointerdown',{pointerType:'touch',clientX:0,clientY:0});event(f,hero.node,'pointerup',{clientX:200,clientY:5});assert.equal(hero.index,0);event(f,hero.node,'pointerdown',{pointerType:'touch',clientX:0,clientY:0});event(f,hero.node,'pointerup',{clientX:10,clientY:100});assert.equal(hero.index,0);
});
test('Featured releases both logo handlers after the first successful or failed load',async t=>{
 const f=await runtime(t,{home:true}),hero=f.Home.hero;
 const checked=[];f.LogoTone.check=image=>checked.push(image);
 hero.render([f.movies[0]]);
 const loaded=hero.node.querySelector('.mqh-title-logo');assert(loaded);
 assert.equal(loaded.alt,'','the pending image is decorative');
 assert.equal(loaded.parentElement.getAttribute('aria-label'),f.movies[0].Name,'the heading names the pending title');
 event(f,loaded,'load');
 assert.equal(loaded.alt,f.movies[0].Name,'the loaded image carries its title');
 assert.deepEqual(checked,[loaded],'the first load runs the logo contrast check');
 event(f,loaded,'error');
 event(f,loaded,'load');
 assert.equal(hero.node.querySelector('.mqh-title-logo'),loaded,'a settled logo cannot fall back on a later error');
 assert.deepEqual(checked,[loaded],'the loaded logo is analyzed once');

 hero.render([f.movies[0]]);
 const failed=hero.node.querySelector('.mqh-title-logo');assert(failed);
 event(f,failed,'error');
 assert.equal(hero.node.querySelector('.mqh-title-text').textContent,f.movies[0].Name);
 event(f,failed,'load');
 assert.deepEqual(checked,[loaded],'a failed logo releases its load handler before being detached');

 hero.render([{...f.movies[0],Name:null}]);
 const nameless=hero.node.querySelector('.mqh-title-logo');assert(nameless);
 event(f,nameless,'load');
 assert.equal(nameless.alt,'','a missing title never becomes literal null text');
 assert.deepEqual(checked,[loaded,nameless],'a nameless logo still gets a contrast check');
});
for (const action of ['replace', 'destroy']) {
 test('M-4 Featured releases pending logo listeners when it must '+action+' its lineup', async t => {
  const removed = new WeakMap();
  const f = await runtime(t, {home: true, beforeRun(w) {
   const prototype = w.EventTarget.prototype, nativeRemove = prototype.removeEventListener;
   prototype.removeEventListener = function(type, ...args) {
    if (this.classList?.contains('mqh-title-logo') && (type === 'load' || type === 'error')) {
     removed.set(this, [...(removed.get(this) || []), type]);
    }
    return nativeRemove.call(this, type, ...args);
   };
  }});
  const hero = f.Home.hero, checked = [];
  f.LogoTone.check = image => checked.push(image);
  hero.render(f.movies.slice(0, 2));
  const [settled, pending] = hero.stage.querySelectorAll('.mqh-title-logo');
  assert(settled?.hasAttribute('src') && pending?.hasAttribute('src'), 'both warmed logos have requested artwork');
  const heading = pending.parentElement;
  event(f, settled, 'load');
  assert.deepEqual(removed.get(settled), ['load', 'error']);
  if (action === 'replace') hero.render([f.movies[0]]);
  else hero.destroy();
  assert.deepEqual(removed.get(pending), ['load', 'error'], 'retiring the lineup releases both pending callbacks');
  assert.deepEqual(removed.get(settled), ['load', 'error'], 'settling the logo also releases its retirement callback');
  event(f, pending, 'load');
  event(f, pending, 'error');
  assert.deepEqual(checked, [settled], 'the retired image cannot be analyzed');
  assert.equal(heading.firstElementChild, pending, 'the retired heading cannot be replaced by a late error');
 });
}
test('hero delayed scheduling tolerates removal, waiting tabs and hidden page containers',async t=>{
 const f=await runtime(t,{home:true});const hero=f.Home.hero;hero.render(f.movies.slice(0,2));hero.pause(false);hero.node.remove();await f.advance(f.CFG.heroSeconds*1000);assert.equal(hero.index,0);
 f.Home.root.append(hero.node);hero.paused=true;hero.waiting=true;hero.schedule();await f.advance(20000);assert.equal(hero.index,0);hero.waiting=false;hero.schedule();Object.defineProperty(f.document,'hidden',{configurable:true,value:true});event(f,f.document,'visibilitychange');assert.equal(hero.index,0);Object.defineProperty(f.document,'hidden',{configurable:true,value:false});hero.paused=false;hero.node.hidden=true;hero.schedule();await f.advance(f.CFG.heroSeconds*1000);assert.equal(hero.index,0);hero.node.hidden=false;
});
test('home loaders fail independently, remove pending rows and recover on refresh',async t=>{
 const f=await runtime(t,{home:true});const fail=async()=>{throw Error('offline');};f.Home.cache=null;f.Data.hero=fail;f.Data.genreList=async()=>['Drama'];f.Data.genre=fail;f.Data.decade=fail;f.Services.groups=fail;f.Data.latest=fail;await f.Home.render(f.Home.root);await f.flush();assert(!f.Home.root.querySelector('.mqh-skeleton-row'));assert(f.Home.root.querySelector('[data-row="latestMovies"].mqh-load-error'));assert(f.Home.root.querySelector('[data-row="mylist"]'));
 f.Home.cache=null;f.Data.genreList=fail;await f.Home.render(f.Home.root);await f.flush();assert(f.Home.root.querySelector('.mqh-slot.mqh-load-error'));
 const detached=f.el('div');await f.Home.render(detached);assert.equal(detached.childNodes.length,0);f.Home.fill(detached,'mylist',{},[]);f.Home.refreshLive();f.Home.root=null;f.Home.refreshLive();await f.Home.show(detached);
});
test('T-PERF-4 live row replacement preserves horizontal offsets without writing a fresh zero offset',async t=>{
 const f=await runtime(t,{home:true});
 const row=()=>f.Home.root.querySelector('.mqh-row[data-row="continue"]');
 const descriptor=Object.getOwnPropertyDescriptor(f.w.Element.prototype,'scrollLeft');
 const writes=[];
 Object.defineProperty(f.w.Element.prototype,'scrollLeft',{
  ...descriptor,set(value){
   if(this.classList.contains('mqh-track'))writes.push({track:this,value});
   descriptor.set.call(this,value);
  }
 });
 for(const scroll of [0,72,-48]){
  const previous=row(),track=previous.querySelector('.mqh-track');
  const focused=previous.querySelector('.mqh-card[data-id] .mqh-hit');
  const focusedId=focused.closest('[data-id]').dataset.id;
  descriptor.set.call(track,scroll);
  focused.focus();
  const addedId='another-episode-'+scroll;
  f.Data.continueWatching=async()=>[{...f.episode,Id:focusedId},{...f.episode,Id:addedId}];
  const replacements=[];
  const observe=new f.w.MutationObserver(records=>replacements.push(...records));
  observe.observe(previous.parentElement,{childList:true});
  writes.length=0;
  try{
   f.Home.refreshLive('continue');
   await f.flush();
  }finally{
   replacements.push(...observe.takeRecords());
   observe.disconnect();
  }
  const replacement=row(),newTrack=replacement.querySelector('.mqh-track');
  assert.equal(replacements.length,1,'the complete row replaces its predecessor in one DOM mutation');
  assert.deepEqual(Array.from(replacements[0].removedNodes),[previous]);
  assert.deepEqual(Array.from(replacements[0].addedNodes),[replacement]);
  assert.notEqual(replacement,previous);
  assert(replacement.querySelector('[data-id="'+addedId+'"]'));
  assert.equal(newTrack.scrollLeft,scroll);
  assert.equal(f.document.activeElement,replacement.querySelector('[data-id="'+focusedId+'"] .mqh-hit'));
  assert.deepEqual(writes,scroll===0?[]:[{track:newTrack,value:scroll}]);
 }
});
test('home rebuilds preserve open feed URLs, expire cache and avoid stale work after account changes',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open('latestMovies');await f.flush();await f.Home.render(f.Home.root);await f.flush();assert.equal(f.Browse.key,'latestMovies');assert(f.Browse.node.isConnected);
 f.Home.cache.at=0;await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();assert(f.Home.cache.at>0);f.Home.cache.uid='old-account';await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();assert.equal(f.Home.cache.uid,'viewer');
 f.Prefs.values.rowsOff=['continue','mylist','rewatch'];f.Home.refreshLive();await f.flush();f.Prefs.values.rowsOff=[];f.Home.root.querySelector('[data-row="mylist"]').remove();f.Home.refreshLive();await f.flush();assert(f.Home.cache.rows.mylist);
 assert.equal((await f.Home.cached(null,'key',async()=>['value']))[0],'value');f.w.Velvetfin.browse('genre:Drama');await f.flush();assert.equal(f.Browse.key,'genre:Drama');f.w.Velvetfin.refresh();await f.flush();f.w.Velvetfin.customize();await f.flush();assert(f.Customize.open);
});
// proves: VF-0294
test('service loaders safely ignore detached sections and sparse or missing studio metadata',async t=>{
 const f=await runtime(t);f.Data.allServiceTitles=async()=>[{Id:'no-studio'},{Id:'empty-studio',Studios:[]},{Id:'blank-studio',Studios:[{}]},{Id:'unrecognized-network',Studios:[{Name:'An independent TV network'}]}];const groups=await f.Services.groups();assert.equal(groups.length,1);assert.equal(groups[0].key,'networks');assert.equal(groups[0].name,'Other');assert.deepEqual(Array.from(groups[0].shows,i=>i.Id),['no-studio','empty-studio','blank-studio','unrecognized-network']);const node=f.el('div');f.Services.render(node,groups,'rows');assert(!node.isConnected);f.document.body.append(node);f.Services.render(node,groups,'rows');assert(!node.isConnected);assert(f.document.querySelector('[data-row="svc-networks"]'));
 const p=f.el('div');assert.equal(f.fillRow(p,'missing','landscape','Missing',[]),null);
});
for(const [type,subtitle] of [['Movie','en'],['Episode','unavailable']])test(type+' audio/subtitles stay inline, show selected values and preserve native changes: '+subtitle,async t=>{
 const f=await runtime(t),page=f.document.querySelector('#itemDetailPage'),tracks=page.querySelector('.trackSelections'),parent=tracks.parentNode;
 tracks.classList.remove('hide');const audio=tracks.querySelector('.selectAudio'),subs=tracks.querySelector('.selectSubtitles'),video=tracks.querySelector('.selectVideo');
 audio.closest('.selectContainer').classList.remove('hide');audio.innerHTML='<option value="ja">Japanese — Stereo</option><option value="en">English — 5.1</option>';audio.value='en';
 subs.innerHTML='<option value="off">Off</option><option value="en">English — Full</option>';subs.value=subtitle==='unavailable'?'off':subtitle;if(subtitle!=='unavailable')subs.closest('.selectContainer').classList.remove('hide');
 video.closest('.selectContainer').classList.remove('hide');video.innerHTML='<option>1080p — HEVC</option>';video.disabled=true;let changed=0;audio.addEventListener('change',()=>changed++);
 const item=type==='Episode'?f.episode:f.movies[0];f.Details.prepare(page,{id:item.Id});f.Details.apply(item);await f.flush();
 assert.equal(tracks.parentNode.className,'mq-detail-intro');assert(!tracks.closest('[role="dialog"]'));assert(!tracks.hidden&&!tracks.classList.contains('hide'));assert.equal(audio.selectedOptions[0].textContent,'English — 5.1');assert.equal(subs.value,subtitle==='en'?'en':'off');assert.equal(subs.closest('.selectContainer').classList.contains('hide'),subtitle==='unavailable');assert.equal(video.selectedOptions[0].textContent,'1080p — HEVC');assert(video.disabled);
 assert(![...page.querySelectorAll('.mq-detail-collection-button')].some(n=>n.textContent.includes('Playback options')));assert(!page.querySelector('.mq-detail-modal--playback'));
 audio.value='ja';event(f,audio,'change');assert.equal(changed,1);assert.equal(f.Details.modal,null);
 f.Prefs.values.theme='off';f.Prefs.apply();assert.equal(tracks.parentNode,parent);assert.equal(page.querySelector('.selectAudio'),audio);assert.equal(audio.value,'ja');f.Prefs.values.theme='on';f.Prefs.apply();assert.equal(tracks.parentNode.className,'mq-detail-intro');assert.equal(audio.value,'ja');
});
