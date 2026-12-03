const {test}=require('node:test');const assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
test('full production startup builds the home and each configured row through real DOM events',async t=>{
 const f=await runtime(t,{home:true});assert(f.document.querySelector('.mqh-root'));assert(f.document.querySelector('.mqh-hero'));
 assert(f.document.querySelectorAll('.mqh-card').length>30);assert(f.document.querySelector('.mqx-hbtn'));
 assert.equal(f.requests.filter(r=>r.route==='DisplayPreferences/velvetfin').length,1);
 assert.equal(f.requests.filter(r=>r.route==='Velvetfin/Settings').length,1);
});
test('full runtime starts on a native details page without fetching libraries or hover metadata',async t=>{
 const f=await runtime(t);assert(!f.document.querySelector('.mqh-root'));
 assert.equal(f.requests.filter(r=>r.route==='Items'||r.route==='UserViews').length,0);
 const page=f.document.querySelector('#itemDetailPage');page.dispatchEvent(new f.w.CustomEvent('viewbeforeshow',{bubbles:true,detail:{params:{id:'movie0'}}}));
 const item=await f.client.getItem('viewer','movie0');assert.equal(item.Id,'movie0');assert(page.classList.contains('mq-detail-layout'));
 page.dispatchEvent(new f.w.CustomEvent('viewbeforehide',{bubbles:true}));assert.equal(f.Pop.node,null);
});
test('full runtime clears per-account card and page caches when the account changes',async t=>{
 const f=await runtime(t,{home:true});f.LibraryHover.capture(f.movies);assert(f.LibraryHover.lists.size>0);f.setUser(null);
 for(const tick of f.intervals)tick();await f.flush();assert.equal(f.LibraryHover.lists.size,0);assert.equal(f.Home.cache,null);
 f.setUser('other');for(const tick of f.intervals)tick();await f.flush();assert.equal(f.Prefs.loadedFor,'other');
});
for(const key of ['continue','recent','latestMovies','latestShows','because','mylist','decade:1990','genre:Drama','service:networks'])test('full feed '+key+' loads, filters and returns to home with stable native actions',async t=>{
 const f=await runtime(t,{home:true});f.Browse.open(key);await f.flush();
 assert.equal(f.Browse.key,key);assert(f.Browse.node?.isConnected);assert(!f.Browse.state.error);
 assert(f.Browse.state.items.length>0);assert(f.Browse.node.querySelector('.itemAction'));
 for(const group of f.Browse.node.querySelectorAll('[role="radiogroup"]')){
   const buttons=[...group.querySelectorAll('button')];if(buttons.length>1){buttons.at(-1).click();await f.flush();assert.equal(buttons.at(-1).getAttribute('aria-checked'),'true');}
 }
 const state=f.Browse.state;f.Browse.open(key);assert.equal(f.Browse.state,state);
 f.Browse.close({fromUrl:true});assert.equal(f.Browse.node,null);assert(!f.Home.root.classList.contains('is-browsing'));
});
test('feed links use the real document click handler and invalid feeds do not replace the home',async t=>{
 const f=await runtime(t,{home:true});const link=f.document.querySelector('.mqh-row-link');
 assert(link);link.click();await f.flush();
 f.Browse.close({fromUrl:true});f.Browse.open('unknown');assert.equal(f.Browse.node,null);
 f.Browse.open('decade:42');assert.equal(f.Browse.node,null);f.Browse.open('service:unknown');assert.equal(f.Browse.node,null);
});
test('retired Home heading and terminal card cannot open Browse',async t=>{
 const f=await runtime(t,{home:true});
 const row=f.document.querySelector('[data-row="latestMovies"]');
 const heading=row.querySelector('.mqh-row-link'),more=row.querySelector('.mqh-more'),opened=[];
 f.Browse.open=key=>opened.push(key);
 heading.click();more.click();
 assert.deepEqual(opened,['latestMovies','latestMovies']);
 f.Home.destroyAll();
 assert.equal(row.isConnected,false);
 heading.click();more.click();
 assert.deepEqual(opened,['latestMovies','latestMovies'],'retired controls cannot reopen the feed');
});
for(const style of ['bar','tiles'])test('retired Services '+style+' controls cannot reopen their panel',async t=>{
 const f=await runtime(t,{home:true});
 const slot=f.document.createElement('div');
 f.Home.root.append(slot);
 const groups=['First','Second'].map(name=>({key:name.toLowerCase(),name,shows:[f.movies[0]]}));
 f.Services.render(slot,groups,style);
 const section=f.Home.root.querySelector('.mqh-services--'+style+':last-child');
 const [first,second]=section.querySelectorAll('.mqh-chip, .mqh-svc-tile');
 const panel=section.querySelector('.mqh-svc-panel');
 second.click();
 assert.equal(panel.querySelector('strong').textContent,'Second');
 if(style==='bar'){
  const home=new f.w.KeyboardEvent('keydown',{key:'Home',cancelable:true});
  second.dispatchEvent(home);
  assert.equal(home.defaultPrevented,true);
  assert.equal(panel.querySelector('strong').textContent,'First');
 }
 f.Home.destroyAll();
 assert.equal(section.isConnected,false);
 assert.equal(panel.hidden,true);
 first.click();
 assert.equal(panel.hidden,true,'click leaves a retired Services panel closed');
 if(style==='bar'){
  const end=new f.w.KeyboardEvent('keydown',{key:'End',cancelable:true});
  first.dispatchEvent(end);
  assert.equal(end.defaultPrevented,false,'keydown is no longer handled by a retired tab');
  assert.equal(panel.hidden,true);
 }
});
test('failed feed responses show retry state and a retry replaces the failed state',async t=>{
 let fail=false;const f=await runtime(t,{home:true,response:route=>{if(fail&&route==='Items')throw Error('offline');}});
 fail=true;f.Browse.open('latestMovies');await f.flush();assert(f.Browse.state.error);
 fail=false;f.Browse.change({sort:'name'});await f.flush();assert(!f.Browse.state.error);assert(f.Browse.state.items.length);
});
test('Customize saves row, service, library, motion and look choices through actual controls',async t=>{
 const f=await runtime(t,{home:true});f.document.querySelector('.mqx-hbtn').click();await f.flush();
 const panel=f.document.querySelector('.mqx-panel');
 for(const heading of panel.querySelectorAll('.mqx-sec-head'))heading.click();
 for(const label of ['Motion','Velvetfin look']){const button=panel.querySelector('[role="switch"][aria-label="'+label+'"]');assert(button);button.click();button.click();}
 const row=panel.querySelector('[aria-label="Feeds"] [role="switch"]');row.click();
 const library=panel.querySelector('[aria-label="Libraries"] button');library.click();
 const services=panel.querySelector('[aria-label="Service layout"] button');services.click();
 for(const group of panel.querySelectorAll('[role="radiogroup"]')){const buttons=group.querySelectorAll('button');if(buttons.length)buttons[buttons.length-1].click();}
 for(const range of panel.querySelectorAll('input[type="range"]')){range.value=range.max;range.dispatchEvent(new f.w.Event('input',{bubbles:true}));}
 const color=panel.querySelector('input[type="color"]');color.value='#0a84ff';color.dispatchEvent(new f.w.Event('input',{bubbles:true}));
 panel.querySelector('.mqx-done').click();await f.flush();assert(f.requests.some(r=>r.route==='save'));assert.equal(f.Prefs.values.look.accent,'#0a84ff');
});
test('hero cycling, dots, pause and empty metadata keep controls attached to their original titles',async t=>{
 const f=await runtime(t,{home:true});const hero=f.Home.hero;assert(hero.items.length>1);
 hero.go(1);assert.equal(hero.index,1);hero.go(-1);assert(hero.index>=0);hero.pause(true);assert(hero.paused);hero.pause(false);
 for(const button of hero.node.querySelectorAll('.mqh-dot'))button.click();
 hero.render([]);assert(hero.node.classList.contains('is-empty')||hero.items.length===0);
});
test('theme opt-out and TV events preserve the standard home and restore native detail structure',async t=>{
 const f=await runtime(t,{home:true});f.Prefs.values={...f.Prefs.blank(),home:'off',theme:'off'};f.Prefs.apply();await f.Home.show(f.document.getElementById('indexPage'));
 assert.equal(f.document.querySelector('.mqh-root'),null);assert(f.document.getElementById('velvetfin-theme').disabled);
 f.Prefs.values=f.Prefs.blank();f.w.document.documentElement.classList.add('layout-tv');await f.Home.show(f.document.getElementById('indexPage'));assert.equal(f.document.querySelector('.mqh-root'),null);
});
test('broken logo and missing metadata retain readable fallback titles',async t=>{
 const f=await runtime(t,{autoIntersect:false});const item={Id:'bare',Type:'Movie',Name:'Readable name'};
 for(const kind of ['poster','landscape','continue']){const card=f.buildCard(item,kind,{});f.document.body.append(card);assert(card.textContent.includes('Readable name'));}
 const withLogo=f.buildCard({...f.movies[0],ImageTags:{Primary:'poster',Logo:'logo'}},'landscape',{});f.document.body.append(withLogo);
 const art=withLogo.querySelector('.mqh-art'),logo=art.querySelector('.mqh-art-logo');
 assert(logo&&art.classList.contains('has-logo'));
 assert.equal(logo.getAttribute('src'),null);
 const observer=f.CardImages.io;
 observer.fn([{target:logo,isIntersecting:true}],observer);
 assert.equal(logo.getAttribute('src'),f.imageUrl(f.movies[0].Id,'Logo','logo',f.cardWidth('landscape')*0.6));
 logo.dispatchEvent(new f.w.Event('error'));
 assert.equal(art.querySelector('.mqh-art-text')?.textContent,'Movie 0');
 assert.equal(art.querySelector('.mqh-art-logo'),null);
 assert(art.classList.contains('has-text')&&!art.classList.contains('has-logo'));
});
test('home reuse, refresh and view events preserve a complete mounted page',async t=>{
 const f=await runtime(t,{home:true});const page=f.document.getElementById('indexPage');
 const root=f.Home.root;await f.Home.show(page);await f.flush();assert.equal(f.Home.root,root);
 f.Home.refreshLive();await f.flush();f.w.dispatchEvent(new f.w.Event('resize'));
 page.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));await f.flush();assert(f.Home.root.isConnected);
 f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const native=f.document.createElement('div');native.id='moviesPage';native.className='libraryPage';native.innerHTML='<div class="itemsContainer"></div>';f.document.body.append(native);
 native.dispatchEvent(new f.w.CustomEvent('viewbeforeshow',{bubbles:true}));native.dispatchEvent(new f.w.CustomEvent('viewshow',{bubbles:true}));await f.flush();assert.equal(f.Pop.root,native);
 native.dispatchEvent(new f.w.CustomEvent('viewbeforehide',{bubbles:true}));assert.equal(f.Pop.root,null);
 f.w.location.hash='#/home';f.Home.cache=null;await f.Home.show(page);await f.flush();assert(f.Home.root.isConnected);
});
