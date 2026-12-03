const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {runtime}=require('../../tools/dom_runtime.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));
const event=(f,node,type,props={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});Object.assign(e,props);node.dispatchEvent(e);return e;};
test('duplicate startup and malformed configuration remain safe without duplicate UI',async t=>{
 const f=await runtime(t,{beforeRun:w=>{w.document.getElementById('velvetfin-config').textContent='{bad';}});
 const sourcePath=require('../../tools/test_assets.cjs').assetPath('velvetfin.js',__filename),source=require('../../tools/instrument.cjs').instrument(fs.readFileSync(sourcePath,'utf8'),sourcePath);
 vm.runInContext(source,f.context);assert.equal(f.document.querySelectorAll('.mqx-hbtn').length,1);assert(f.Prefs.themeOn());
});
test('early authentication polls stop, then ready callbacks execute once a user signs in',async t=>{
 const f=await runtime(t,{initialUser:null});assert.equal(f.Prefs.loadedFor,null);await f.advance(250);assert.equal(f.requests.length,0);
 f.setUser('signed-in');await f.advance(250);await f.flush();assert.equal(f.Prefs.loadedFor,'signed-in');
 const g=await runtime(t,{initialUser:null});await g.advance(300000);assert.equal(g.timers.size,0);assert.equal(g.requests.length,0);
});
test('blocked device storage does not prevent rendering, saving preferences or feed navigation',async t=>{
 const f=await runtime(t,{home:true,beforeRun:w=>{for(const key of ['localStorage','sessionStorage'])Object.defineProperty(w,key,{get(){throw Error('denied');}});}});
 assert(f.Home.root.isConnected);await f.Prefs.save();f.Browse.open('latestMovies');await f.flush();assert(f.Browse.state.items.length);assert(!f.Browse.state.error);
});
test('element helper keeps text safe, respects boolean attributes and does not lose zero values',async t=>{
 const f=await runtime(t),literal='<em>safe</em>',svg=f.icon('play');let clicks=0;
 const node=f.el('button',{title:true,'data-skip':false,'data-missing':undefined,'data-zero':0,onclick:()=>clicks++,style:{color:'red'}},[[null,undefined,false,0,'<script>']],f.el('span',{text:literal}),svg);
 node.click();assert.equal(clicks,1);assert.equal(node.textContent,'0<script>'+literal);assert.equal(node.querySelector('script, em'),null);
 assert.equal(node.lastChild,svg);assert.equal(node.style.color,'red');assert(!node.hasAttribute('data-skip'));assert(!node.hasAttribute('data-missing'));
 assert.equal(node.getAttribute('title'),'');assert.equal(node.getAttribute('data-zero'),'0');
 assert(f.el('div').tagName==='DIV');
});
test('an unknown icon returns an empty SVG shape without interpreting its name as markup',async t=>{
 const f=await runtime(t);
 for(const name of ['unknown','<path d="M0 0h24"/>']){
  const svg=f.icon(name);
  assert.equal(svg.tagName,'svg');assert.equal(svg.namespaceURI,'http://www.w3.org/2000/svg');
  assert.equal(svg.childElementCount,0);assert.equal(svg.textContent,'undefined');
 }
});
test('image load/error events immediately reveal art and replace unavailable logos with readable text',async t=>{
 const f=await runtime(t);assert.equal(f.img(null),null);
 const image=f.img('/image','mqh-img','');f.document.body.append(image);event(f,image,'load');assert(image.classList.contains('is-loaded'));
 const parent=f.el('div',{class:'has-logo'});const logo=f.img('/missing','mqh-art-logo','Readable name');parent.append(logo);f.document.body.append(parent);event(f,logo,'error');assert(parent.classList.contains('has-text'));assert(!parent.classList.contains('has-logo'));assert.equal(parent.textContent,'Readable name');
 const art=f.img('/missing-art','mqh-img','Art');parent.append(art);event(f,art,'error');assert(!art.isConnected);
});
test('logo tone handles transparent, dark, bright, cached and unreadable canvases',async t=>{
 const f=await runtime(t);let draws=0;
 for(const [name,pixels,expected]of [['black',[0,0,0,255],true],['white',[255,255,255,255],false],['clear',[0,0,0,0],false],['blocked',null,false]]){
  f.w.HTMLCanvasElement.prototype.getContext=()=>({drawImage(){draws++;if(!pixels)throw Error('tainted');},getImageData:()=>({data:Uint8ClampedArray.from(pixels)})});
  const image=f.document.createElement('img');image.src='/'+name;f.LogoTone.check(image);assert.equal(image.classList.contains('is-dark'),expected);const before=draws;f.LogoTone.check(image);assert.equal(draws,before);
 }
 const logo=f.img('/loaded-logo','mqh-art-logo','Logo');event(f,logo,'load');assert(f.LogoTone.cache.has(logo.src));
});
test('R-7 logo tone bounds both sample dimensions and preserves artwork proportions', async t => {
 const f = await runtime(t);
 const samples = [];
 f.w.HTMLCanvasElement.prototype.getContext = function () {
  return {
   drawImage(_image, x, y, width, height) {
    samples.push([x, y, width, height]);
    assert.equal(this.canvas.width, width);
    assert.equal(this.canvas.height, height);
   },
   canvas: this,
   getImageData(x, y, width, height) {
    assert.deepEqual([x, y, width, height], samples.at(-1));
    return {data:Uint8ClampedArray.of(0, 0, 0, 255)};
   }
  };
 };
 for (const [width, height] of [[2400, 80], [80, 2400], [200, 200]]) {
  const image = f.document.createElement('img');
  image.src = '/logo-' + width + '-' + height;
  Object.defineProperties(image, {naturalWidth:{value:width}, naturalHeight:{value:height}});
  assert.equal(f.LogoTone.check(image), true);
  assert(image.classList.contains('is-dark'));
 }
 assert.deepEqual(samples, [[0, 0, 48, 2], [0, 0, 2, 48], [0, 0, 48, 48]]);
});
test('all artwork fallbacks retain the correct item and respect text-only logo decisions',async t=>{
 const f=await runtime(t);const variants=[
  {Type:'Season',ParentThumbItemId:'parent',ParentThumbImageTag:'thumb'},
  {Type:'Season',ParentBackdropItemId:'parent',ParentBackdropImageTags:['backdrop']},
  {Type:'Season',ImageTags:{Primary:'poster'}},
  {Type:'Movie',ParentBackdropItemId:'parent',ParentBackdropImageTags:['backdrop']},
  {Type:'Movie',ImageTags:{Primary:'poster'}},{Type:'Episode',SeriesId:'series',SeriesPrimaryImageTag:'poster'},{}
 ];
 for(const details of variants){const item={Id:'id',...details};for(const fn of [f.landscapeArt,f.posterUrl,f.backdropUrl])assert.doesNotThrow(()=>fn(item,400));}
 const item={Id:'title',ImageTags:{Logo:'logo'},ParentLogoItemId:'parent',ParentLogoImageTag:'parentLogo'};assert(f.logoUrl(item,200).includes('/Items/title/Images/Logo'));
 f.PrivateSettings.textTitles.add('title');assert(f.logoUrl(item,200).includes('/Items/parent/Images/Logo'));f.PrivateSettings.textTitles.add('parent');assert.equal(f.logoUrl(item,200),null);
 f.PrivateSettings.textTitles=new f.w.Set(['parent']);assert.match(f.logoUrl(item,200)||'',/\/Items\/title\/Images\/Logo/,'use the replacement text-title settings');
 f.w.innerWidth=375;f.w.dispatchEvent(new f.w.Event('resize'));assert(f.cardWidth('poster')>100);assert(f.cardWidth('landscape')>200);
});
test('poster/continue/library cards and absent metadata preserve identity and readable names',async t=>{
 const f=await runtime(t);for(const kind of ['poster','continue','landscape'])for(const item of [f.movies[0],f.episode,{Id:'empty',Name:'Title',Type:'Movie',ProductionYear:2020},{Id:'episode-no-number',Type:'Episode',Name:'Only a name'}]){
  const card=f.buildCard({...item},kind,{tag:'Test tag'});f.document.body.append(card);assert.equal(card.dataset.id,item.Id);assert(card.querySelector('.itemAction'));
 }
 const views=[{Id:'thumb',Name:'Library',ImageTags:{Thumb:'t'}},{Id:'primary',Name:'Library',ImageTags:{Primary:'p'}}];for(const card of f.cardsFor(views,'library')){f.document.body.append(card);assert(card.querySelector('img'));}
 assert.equal(f.remember(null),null);assert.equal(f.progress({UserData:{PlayedPercentage:100}}),0);assert(f.remaining({RunTimeTicks:1200000000,UserData:{PlaybackPositionTicks:600000000}}).includes('left'));
 assert.equal(f.episodeLabel({Type:'Episode',ParentIndexNumber:1,IndexNumber:null,Name:'Name'}),'Name');
});

test('M-5 native media-added dates drive new-episode badges',async t=>{
 const f=await runtime(t),now=f.w.Date.now(),day=86400000;
 assert.equal(f.newEpisodesTag({DateLastMediaAdded:new f.w.Date(now-day).toISOString()}),'New episodes');
 for(const value of [undefined,null,'bad',new f.w.Date(now-8*day).toISOString()])
  assert.equal(f.newEpisodesTag({DateLastMediaAdded:value}),null,'missing, invalid and old native dates have no badge');
 assert.equal(f.newEpisodesTag({DateLastContentAdded:new f.w.Date(now).toISOString()}),null,'a server sort token is not a DTO field');
});
test('track arrows use the measured viewport and preserve horizontal scrolling boundaries',async t=>{
 const f=await runtime(t);const track=f.buildTrack('test');f.document.body.append(track.viewport);Object.defineProperty(track.track,'clientWidth',{value:1000});Object.defineProperty(track.track,'scrollWidth',{value:3000});
 const buttons=[...track.viewport.querySelectorAll('button')];assert.equal(buttons.length,2);buttons[1].click();assert(track.track.scrollLeft>0);event(f,track.track,'scroll');buttons[0].click();assert.equal(track.track.scrollLeft,0);
});
test('empty/undersized rows disappear while threshold-size rows have functional See all actions',async t=>{
 const f=await runtime(t,{home:true});for(const items of [[],f.movies.slice(0,2)]){const slot=f.document.createElement('div');f.Home.root.append(slot);f.fillRow(slot,'test','landscape','Test',items,{minimum:8});assert(!slot.isConnected);}
 const slot=f.document.createElement('div');f.Home.root.append(slot);f.fillRow(slot,'test','landscape','Test',f.movies.slice(0,8),{minimum:8,browse:'genre:Drama'});const link=f.Home.root.querySelector('[data-row="test"] .mqh-more');assert(link);link.click();await f.flush();assert.equal(f.Browse.key,'genre:Drama');
});
for(const style of ['tiles','bar'])test('service '+style+' controls open the chosen service and preserve panel state',async t=>{
 const f=await runtime(t,{home:true,config:{serviceStyle:style},beforeRun:(_w,_c,items)=>{for(const item of items)if(item.Type==='Series')item.UserData={...item.UserData,Played:false};}});const section=f.document.querySelector('.mqh-services');assert(section);
 const controls=[...section.querySelectorAll(style==='tiles'?'.mqh-svc-tile':'.mqh-chip')];assert(controls.length>=2);
 controls[1].click();await f.flush();assert.equal(controls[1].getAttribute('aria-expanded'),'true');const panel=section.querySelector('.mqh-svc-panel');assert(!panel.hidden);
 if(style==='tiles'){const close=panel.querySelector('.mqh-svc-close');assert(close);close.click();assert(panel.hidden);await f.advance(700);await f.flush();controls[1].click();}
 else{controls[1].click();assert(!panel.hidden);}
 panel.querySelector('.mqh-svc-all').click();await f.flush();assert.equal(f.Browse.key,'service:networks');
});
test('hero keyboard, swipe, focus, pointer and responsive favorites preserve selected title and playback',async t=>{
 const f=await runtime(t,{home:true});const hero=f.Home.hero,dots=hero.dots.querySelectorAll('button');assert(dots.length>1);
 const nextIndex=(hero.index+1)%hero.items.length;event(f,dots[0],'keydown',{key:'ArrowRight'});assert.equal(hero.index,nextIndex);event(f,dots[0],'keydown',{key:'ArrowLeft'});assert.equal(hero.index,0);
 event(f,hero.node,'pointerenter',{pointerType:'mouse'});assert(hero.paused);event(f,hero.node,'pointerleave',{pointerType:'mouse'});assert(!hero.paused);hero.dots.querySelector('.is-active').focus();assert(hero.paused,'keyboard focus holds Featured still');event(f,hero.node,'focusout',{relatedTarget:f.document.body});assert(!hero.paused);
 hero.node.getBoundingClientRect=()=>({left:0,right:300,top:0,bottom:200,width:300,height:200});event(f,hero.node,'pointerdown',{pointerType:'mouse'});event(f,hero.node,'pointerup',{clientX:0,clientY:0});
 event(f,hero.node,'pointerdown',{pointerType:'touch',clientX:200,clientY:20});event(f,hero.node,'pointerup',{clientX:50,clientY:22});assert.equal(hero.index,1);assert(event(f,hero.node,'click').defaultPrevented);await f.advance(350);assert(!hero.suppressClick);
 f.PHONE.set(true);assert(hero.node.querySelector('.mqh-mobile-list'));f.PHONE.set(false);assert(hero.node.querySelector('.mqh-hero-fav'));
 const episode={...f.episode,Overview:'Description',Genres:[],ImageTags:{},_kicker:'Next up'};const slide=hero.slide(episode,0);f.document.body.append(slide);assert(slide.querySelector('.mqh-resume'));slide.remove();f.PHONE.set(true);
});
test('hero timers suspend in hidden tabs and resume without accumulating callbacks',async t=>{
 const f=await runtime(t,{home:true});const hero=f.Home.hero;let hidden=true;Object.defineProperty(f.document,'hidden',{configurable:true,get:()=>hidden});hero.schedule();await f.advance(9000);assert(hero.waiting);const before=hero.index;
 hidden=false;event(f,f.document,'visibilitychange');await f.advance(9000);assert.notEqual(hero.index,before);
 hero.items=[];hero.go(0);hero.schedule();assert(hero.node.classList.contains('is-static'));
});
test('preferences and private settings recover from offline reads and writes without changing another account',async t=>{
 const f=await runtime(t,{response:route=>{if(route==='DisplayPreferences/velvetfin')throw Error('offline');if(route==='Velvetfin/Settings')throw Error('offline');}});
 f.client.ajax=async()=>{throw Error('offline');};await f.PrivateSettings.load();f.Prefs.values={...f.Prefs.blank(),libsHidden:['lib'],look:{accent:'#000000'}};await f.Prefs.save();assert.equal(f.Prefs.values.libsHidden[0],'lib');
 f.setUser(null);await f.Prefs.load();await f.Prefs.save();f.Look.apply({accent:'#fff'});f.Look.clear();assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'),'');
});
test('library visibility type filters and multi-library merge preserve permissions and ordering',async t=>{
 const f=await runtime(t);f.Visibility.views=[{Id:'m',CollectionType:'movies'},{Id:'s',CollectionType:'tvshows'},{Id:'mix',CollectionType:'mixed'},{Id:'home',CollectionType:'homevideos'},{Id:'music',CollectionType:'music'},{Id:'unknown'}];f.Visibility.viewsFor='viewer';f.Visibility.viewsOwner=f.client;f.Visibility.viewsServer='server';f.Visibility.viewsAt=f.w.Date.now();f.Prefs.values.libsHidden=['m'];
 assert(!(await f.Visibility.visibleLibsFor('Series')).some(v=>v.Id==='m'));assert((await f.Visibility.visibleLibsFor('Episode')).some(v=>v.Id==='s'));assert(!(await f.Visibility.feedViews()).some(v=>v.Id==='music'));
 f.Visibility.ready=async()=>{};f.Visibility.views=[{Id:'a'},{Id:'b'}];f.Visibility.visibleLibsFor=async()=>f.Visibility.views;let count=0;f.Data.query=async q=>{count++;if(q.ParentId==='a')throw Error('one offline library');return [{Id:'kept',CommunityRating:8}];};
 assert.equal((await f.Data.items({Limit:3,SortBy:'CommunityRating'}))[0].Id,'kept');assert.equal(count,2);
 f.Visibility.views=[{Id:'a'},{Id:'b'},{Id:'c'}];f.Visibility.index=new Set(['hide']);f.Data.query=async q=>Array.from({length:q.Limit},(_,i)=>({Id:i===q.Limit-1?'kept':'hide'}));
 const original=f.client.getJSON;f.client.getJSON=async url=>{const q=new URL(url).searchParams;if(q.has('ParentId')&&q.get('EnableTotalRecordCount')==='true')return{Items:q.get('ParentId')==='a'?[{Id:'kept'}]:[],TotalRecordCount:q.get('ParentId')==='a'?1:0};return original(url);};
 assert.equal((await f.Data.items({Limit:2})).length,1);
});
test('filtered paging consumes hidden rows without duplicate or out-of-order visible items',async t=>{
 const f=await runtime(t);f.Prefs.values.libsHidden=['hidden'];f.Visibility.ready=async()=>{};f.Visibility.visibleLibsFor=async()=>[{Id:'a'},{Id:'b'}];f.Visibility.index=new Set(['hide']);let calls=0;
 Object.assign(f.Visibility,{views:[{Id:'a'},{Id:'b'}],viewsAt:f.w.Date.now(),viewsFor:'viewer',viewsOwner:f.client,viewsServer:'server'});
 const original=f.client.getJSON;f.client.getJSON=async url=>{const q=new URL(url).searchParams;if(q.has('ParentId')&&q.get('EnableTotalRecordCount')==='true'){const items=q.get('ParentId')==='a'?[{Id:'visible0'},{Id:'visible1'}]:[];return{Items:items,TotalRecordCount:items.length};}return original(url);};
 f.Data.query=async q=>{calls++;return q.StartIndex===0?Array.from({length:100},(_,i)=>({Id:i<99?'hide':'visible0'})): [{Id:'visible1'}];};
 const page=await f.Data.page({},0,3);assert.equal(page.items.length,2);assert.equal(page.items[0].Id,'visible0');assert(page.done);assert.equal(calls,2);
});
test('merging all supported date/rating sort fields orders newest first and retains missing values',async t=>{
 const f=await runtime(t);for(const [sort,field] of [['DateCreated','DateCreated'],['DateLastContentAdded','DateLastMediaAdded'],['PremiereDate','PremiereDate']]){const out=f.Data.sortMerged([{Id:'old',[field]:'2020'},{Id:'new',[field]:'2025'},{Id:'none'}],sort);assert.deepEqual(Array.from(out,item=>item.Id),['new','old','none']);}
 assert.equal(f.Data.sortMerged([{CommunityRating:1},{CommunityRating:9}],'CommunityRating')[0].CommunityRating,9);assert.equal(f.Data.sortMerged([{Id:1},{Id:2}],'Random').length,2);
});

test('M-3 date parsing preserves milliseconds when accepting extended Jellyfin precision',async t=>{
 const {runtime}=require('../../tools/dom_runtime.cjs');
 const f=await runtime(t);
 assert.equal(f.parseDate('2026-03-14T00:00:00.1234567Z'),Date.parse('2026-03-14T00:00:00.123Z'));
 assert.equal(f.parseDate('2026-03-14T00:00:00.9876543+01:00'),Date.parse('2026-03-14T00:00:00.987+01:00'));
});
