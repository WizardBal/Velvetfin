'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

function landscapeItem(overrides={}){
 return Object.assign({Id:'card-image',Name:'Card Image',Type:'Movie',ServerId:'server',ImageTags:{Primary:'primary-tag',Logo:'logo-tag'},BackdropImageTags:['backdrop-tag']},overrides);
}
function imageSources(root){return Array.from(root.querySelectorAll('img'));}
function intersect(f,node,isIntersecting=true,io=f.CardImages.io){io.fn([{target:node,isIntersecting}],io);}
function cardImages(f,card){return imageSources(card).map(node=>({node,url:node.getAttribute('data-mqh-src')}));}

test('T-PERF-4 window resize updates artwork width before cards render without further viewport reads',async t=>{
 const f=await runtime(t,{autoIntersect:false});
 const items=['first','second','third'].map(Id=>landscapeItem({Id}));
 const urls=cards=>cards.map(card=>cardImages(f,card).map(({url})=>url));
 let viewport=412,reads=0;
 Object.defineProperty(f.w,'innerWidth',{configurable:true,get(){reads++;return viewport;}});
 const resize=width=>{
  viewport=width;
  f.w.dispatchEvent(new f.w.Event('resize'));
 };

 for(const [kind,poster] of [['landscape',false],['landscape',true],['library',false]]){
  resize(412);
  const single=item=>kind==='library'?f.buildLibraryCard(item):f.buildCard(item,kind,{poster});
  reads=0;
  const before=urls(items.map(single));
  assert.deepEqual(urls(f.cardsFor(items,kind,{poster})),before);
  assert.equal(reads,0,`${kind} rendering must reuse the viewport measured at resize`);

  resize(1280);
  reads=0;
  const after=urls(items.map(single));
  assert.notDeepEqual(after,before,'the resize changes the image URLs');
  assert.deepEqual(urls(f.cardsFor(items,kind,{poster})),after);
  assert.equal(reads,0);
 }
 reads=0;
 assert.equal(f.cardsFor([],'landscape').length,0);
 assert.equal(reads,0);
});

// proves: VF-0460
test('landscape and library card art keeps URLs deferred until the shared viewport observer intersects',async t=>{
 const f=await runtime(t,{autoIntersect:false});
 const handlers=new WeakMap(),prototype=f.w.HTMLImageElement.prototype;
 const add=prototype.addEventListener;
 prototype.addEventListener=function(type,...args){
  if(type==='load'||type==='error')handlers.set(this,[...(handlers.get(this)||[]),type]);
  return add.call(this,type,...args);
 };
 const landscape=f.buildCard(landscapeItem(),'landscape');f.document.body.append(landscape);
 const landscapeImages=cardImages(f,landscape);
 assert.equal(landscapeImages.length,2);
 for(const {node,url}of landscapeImages){
  assert.equal(node.getAttribute('src'),null,'card artwork must not request an image before it intersects');
  assert(url,'deferred card artwork keeps its exact request URL in data-mqh-src');
 }
 const ci=f.CardImages;
 assert(ci,'the runtime test access exports CardImages');
 const library=f.buildLibraryCard({Id:'library-image',Name:'Library Image',ImageTags:{Primary:'library-tag'}});f.document.body.append(library);
 const images=[...landscapeImages,...cardImages(f,library)];
 assert.equal(images.length,3);
 assert.equal(ci.pending.size,3);
 const io=ci.io;
 assert(io,'card images share a viewport IntersectionObserver');
 assert.equal(io.nodes.size,3);
 assert.equal(ci.io,io,'all cards use the same observer');
 const srcWrites=new Map();
 for(const {node}of images){
  assert.equal(handlers.has(node),false,'unrequested artwork owns no completion listeners');
  srcWrites.set(node,0);
  const setAttribute=node.setAttribute.bind(node);
  node.setAttribute=function(name,value){
   if(String(name).toLowerCase()==='src'){
    assert.deepEqual(handlers.get(node),['load','error'],'completion handlers precede the actual image request');
    srcWrites.set(node,srcWrites.get(node)+1);
   }
   return setAttribute(name,value);
  };
 }
 for(const {node,url}of images){
  intersect(f,node,true,io);
  assert.equal(node.getAttribute('src'),url,'intersection assigns the exact deferred URL');
 }
 assert.equal(ci.pending.size,0);
 assert.equal(io.nodes.size,0,'the observer stops watching after all cards load');
 for(const {node,url}of images){
  assert.equal(srcWrites.get(node),1,'each image source is assigned exactly once');
  intersect(f,node,true,io);
  assert.equal(node.getAttribute('src'),url,'late repeat intersections do not change or duplicate the request');
  assert.equal(srcWrites.get(node),1);
 }
 });

// proves: VF-0462
test('library shortcuts with artwork show only the image and keep their accessible name',async t=>{
 const f=await runtime(t,{autoIntersect:false});
 for(const [type,tags] of [['Thumb',{Thumb:'thumb',Primary:'primary'}],['Primary',{Primary:'primary'}]]){
  const name='Library with '+type,card=f.buildLibraryCard({Id:'library-'+type,Name:name,ImageTags:tags});
  const art=card.querySelector('.mqh-art'),image=art.querySelector('img');
  assert.equal(card.querySelector('button').getAttribute('aria-label'),name);
  assert.equal(art.textContent,'','artwork shortcuts must not contain stray text');
  assert(image.getAttribute('data-mqh-src').includes('/Images/'+type));
 }
 const noImage=f.buildLibraryCard({Id:'library-no-art',Name:'Library without artwork'});
 assert.equal(noImage.querySelector('.mqh-art.has-text .mqh-art-text').textContent,'Library without artwork');
 assert.equal(noImage.querySelector('button').getAttribute('aria-label'),'Library without artwork');
});

test('nonintersections remain pending and release removes pending observations and ignores late callbacks',async t=>{
 const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem(),'landscape');
 f.document.body.append(card);
 const imgs=cardImages(f,card),ci=f.CardImages;
 assert.equal(imgs.length,2);
 for(const {node}of imgs)intersect(f,node,false);
 assert.equal(ci.pending.size,2);
 assert(imgs.every(({node})=>node.getAttribute('src')===null));
 const io=ci.io,callback=io.fn;let disconnects=0;const disconnect=io.disconnect.bind(io);io.disconnect=()=>{disconnects++;disconnect();};
 ci.release(card);
 assert.equal(ci.pending.size,0);
 assert.equal(io.nodes.size,0);
 assert(disconnects>0,'the shared observer disconnects when no images remain');
 callback(imgs.map(({node})=>({target:node,isIntersecting:true})),io);
 assert(imgs.every(({node})=>node.getAttribute('src')===null),'late observer callbacks cannot revive released images');
});

// proves: VF-0461
test('a changed user, signed-out, client, or server actor cannot start a queued image request',async t=>{
 for(const change of ['user','signout','client','server']){
  const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem({Id:'actor-'+change}),'landscape');
  f.document.body.append(card);
  const imgs=cardImages(f,card),oldUrls=imgs.map(({url})=>url);
  assert(imgs.every(({node})=>node.getAttribute('src')===null),'source attributes are deferred before checking actor ownership');
  if(change==='user')f.setUser('different-viewer');
  else if(change==='signout')f.setUser(null);
  else if(change==='client')f.w.ApiClient={serverId:()=> 'server',getCurrentUserId:()=> 'viewer',getUrl:(p,params)=>new URL(p,'https://replacement.test/').href};
  else f.client.serverId=()=> 'different-server';
  imgs.forEach(({node})=>intersect(f,node));
  assert(imgs.every(({node})=>node.getAttribute('src')===null),'stale actor work must not start the original image URL');
  assert.deepEqual(imgs.map(({node})=>node.getAttribute('src')),oldUrls.map(()=>null));
  assert.equal(f.CardImages.pending.size,0);
  }
});

// proves: VF-0460
test('without IntersectionObserver, card images load immediately while ordinary image helpers stay native lazy',async t=>{
 const f=await runtime(t);delete f.w.IntersectionObserver;
 const item=landscapeItem({Id:'immediate-card'}),card=f.buildCard(item,'landscape');f.document.body.append(card);
 const imgs=imageSources(card),expected=[f.imageUrl(item.Id,'Backdrop','backdrop-tag',f.cardWidth('landscape')),f.imageUrl(item.Id,'Logo','logo-tag',f.cardWidth('landscape')*0.6)];
 assert.deepEqual(imgs.map(node=>node.getAttribute('src')),expected,'without IntersectionObserver each card image request starts immediately');
 assert.equal(f.CardImages.pending.size,0);
 assert.equal(f.CardImages.io,null);
 const preview=f.img('/hover-preview.jpg','mqh-img','Preview');
 assert.equal(preview.getAttribute('src'),'/hover-preview.jpg');
 assert.equal(preview.getAttribute('loading'),'lazy');
});

test('real load and error events retain loaded styling and the title fallback for failed logos',async t=>{
 const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem(),'landscape');f.document.body.append(card);
 const imgs=cardImages(f,card);imgs.forEach(({node})=>intersect(f,node));
 const art=card.querySelector('.mqh-art'),primary=card.querySelector('img:not(.mqh-art-logo)'),logo=card.querySelector('.mqh-art-logo');
 primary.dispatchEvent(new f.w.Event('load'));
 assert(primary.classList.contains('is-loaded'));
 f.LogoTone.cache.set(logo.src,true);
 logo.dispatchEvent(new f.w.Event('load'));
 assert(logo.classList.contains('is-loaded'));
 assert(f.LogoTone.cache.has(logo.src),'loaded logos continue through LogoTone');

 const failed=f.buildCard(landscapeItem({Id:'failed-logo',Name:'Fallback title'}),'landscape');f.document.body.append(failed);
 cardImages(f,failed).forEach(({node})=>intersect(f,node));
 failed.querySelector('.mqh-art-logo').dispatchEvent(new f.w.Event('error'));
 const failedArt=failed.querySelector('.mqh-art');
 assert(failedArt.classList.contains('has-text'));
 assert.equal(failedArt.querySelector('.mqh-art-text').textContent,'Fallback title');
 assert.equal(failedArt.querySelector('.mqh-art-logo'),null);
 assert(art.contains(primary));
});

test('M-4 artwork already loaded before intersection needs no pending callbacks', async t => {
 const f = await runtime(t, {autoIntersect: false});
 const card = f.buildCard(landscapeItem(), 'landscape');
 f.document.body.append(card);
 const [{node: image, url}] = cardImages(f, card);
 assert(url, 'the card has a queued artwork URL');
 image.setAttribute('src', url);
 Object.defineProperties(image, {complete: {value: true}, naturalWidth: {value: 640}});
 const added = [], nativeAdd = image.addEventListener;
 image.addEventListener = function(type, ...args) {
  added.push(type);
  return nativeAdd.call(this, type, ...args);
 };

 intersect(f, image);
 assert(image.classList.contains('is-loaded'), 'already available artwork paints immediately');
 assert.deepEqual(added, [], 'a completed image must not wait for a second load event');
 f.CardImages.release(card);
 image.dispatchEvent(new f.w.Event('error'));
 assert(card.contains(image), 'completed artwork stays present through teardown');
 assert.equal(image.getAttribute('src'), url);
});

test('M-4 loaded card images retire the failure handler',async t=>{
 const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem(),'landscape');
 f.document.body.append(card);
 const art=card.querySelector('.mqh-art');
 for(const {node,url}of cardImages(f,card)){
  intersect(f,node);
  f.LogoTone.cache.set(node.src,true);
  node.dispatchEvent(new f.w.Event('load'));
  assert(node.classList.contains('is-loaded'));
  node.dispatchEvent(new f.w.Event('error'));
  assert(art.contains(node),'loaded artwork no longer has a pending failure handler');
  assert.equal(node.getAttribute('src'),url);
 }
 assert(art.classList.contains('has-logo'));
 assert.equal(art.querySelector('.mqh-art-text'),null);
});

test('M-4 failed card images retire the load handler',async t=>{
 const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem(),'landscape');
 f.document.body.append(card);
 for(const {node}of cardImages(f,card)){
  intersect(f,node);
  node.dispatchEvent(new f.w.Event('error'));
  assert(!node.isConnected,'a failed image leaves the live card');
  node.dispatchEvent(new f.w.Event('load'));
  assert(!node.classList.contains('is-loaded'),'the replaced image no longer has a pending load handler');
 }
 assert.equal(card.querySelector('.mqh-art-text').textContent,'Card Image');
});

for (const mode of ['intersection', 'immediate']) {
 test('M-4 retiring a card releases artwork already requested by '+mode, async t => {
  const f = await runtime(t, {autoIntersect: false});
  if (mode === 'immediate') delete f.w.IntersectionObserver;
  const retired = f.buildCard(landscapeItem({Id: 'retiring-art'}), 'landscape');
  const current = f.buildCard(landscapeItem({Id: 'current-art'}), 'landscape');
  f.document.body.append(retired, current);
  if (mode === 'intersection') {
   for (const image of [...imageSources(retired), ...imageSources(current)]) intersect(f, image);
  }
  const [backdrop, logo] = imageSources(retired), [currentBackdrop, currentLogo] = imageSources(current);
  assert([backdrop, logo, currentBackdrop, currentLogo].every(image => image.getAttribute('src')));
  const urls = imageSources(retired).map(image => image.getAttribute('src'));

  f.CardImages.release(retired);
  retired.remove();
  backdrop.dispatchEvent(new f.w.Event('load'));
  logo.dispatchEvent(new f.w.Event('error'));
  assert(!backdrop.classList.contains('is-loaded'), 'a late load cannot paint the retired card');
  assert.equal(retired.querySelector('.mqh-art-logo'), logo, 'a late error cannot replace the retired artwork');
  assert.deepEqual(imageSources(retired).map(image => image.getAttribute('src')), urls);

  const removed = [], remove = currentBackdrop.removeEventListener;
  currentBackdrop.removeEventListener = function(type, ...args) {
   removed.push(type);
   return remove.call(this, type, ...args);
  };
  currentBackdrop.dispatchEvent(new f.w.Event('load'));
  currentLogo.dispatchEvent(new f.w.Event('error'));
  assert(currentBackdrop.classList.contains('is-loaded'), 'the other card still shows its loaded artwork');
  assert.equal(current.querySelector('.mqh-art-text').textContent, 'Card Image');
  f.CardImages.release(current);
  assert.deepEqual(removed, ['load', 'error'], 'a settled image no longer needs teardown');
 });
}

// proves: VF-0462
test('home teardown releases its queued images without affecting another mounted component',async t=>{
 const f=await runtime(t,{autoIntersect:false}),tab=f.document.createElement('div'),home=f.document.createElement('div'),other=f.buildCard(landscapeItem({Id:'other-component'}),'landscape');
 home.className='mqh-root';home.append(f.buildCard(landscapeItem({Id:'home-component'}),'landscape'));tab.append(home);f.document.body.append(tab,other);f.Home.root=home;
 const otherImgs=cardImages(f,other).map(({node})=>node);
 assert.equal(f.CardImages.pending.size,4);
 f.Home.unmount(tab);
 assert.equal(f.CardImages.pending.size,2);
 assert(otherImgs.every(node=>f.CardImages.pending.has(node)),'another live component keeps its observations');
});

// proves: VF-0462
test('Browse.detach releases its queued page images without affecting home images',async t=>{
 const f=await runtime(t,{autoIntersect:false}),home=f.buildCard(landscapeItem({Id:'home-live'}),'landscape'),page=f.document.createElement('div'),pageCard=f.buildCard(landscapeItem({Id:'browse-page'}),'landscape');
 page.append(pageCard);f.document.body.append(home,page);
 const homeImgs=cardImages(f,home).map(({node})=>node);
 f.Browse.node=page;f.Browse.state={};
 f.Browse.detach();
 assert.equal(f.CardImages.pending.size,2);
 assert(homeImgs.every(node=>f.CardImages.pending.has(node)),'detaching Browse preserves the other component observations');
});

// proves: VF-0462
test('Browse sort changes release old grid images but keep unrelated queued images',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]},autoIntersect:false}),other=f.buildCard(landscapeItem({Id:'sort-other'}),'landscape');
 f.document.body.append(other);let release,reads=0;const sorted=new Promise(resolve=>{release=resolve;});
 f.Data.page=async()=>++reads===1?{items:[landscapeItem({Id:'sort-old'})],next:1,done:true,total:1}:sorted;
 f.Browse.open('latestMovies');await f.flush();
 const grid=f.Browse.node._ui.grid,oldImages=cardImages(f,grid),oldObserver=f.CardImages.io;
 const otherImgs=cardImages(f,other).map(({node})=>node);
 assert.equal(oldImages.length,1);assert.equal(f.CardImages.pending.size,3);assert(oldImages.every(({node})=>f.CardImages.pending.has(node)));
 const name=Array.from(f.Browse.node.querySelectorAll('[aria-label="Sort"] button')).find(button=>button.textContent==='A–Z');assert(name);name.click();
 assert.equal(f.Browse.state.sort,'name');assert.equal(f.Browse.state.loading,true);assert.equal(reads,2);
 assert.equal(f.CardImages.pending.size,2);
 assert(otherImgs.every(node=>f.CardImages.pending.has(node)),'sort cleanup is scoped to the replaced grid');
 assert(oldImages.every(({node})=>!node.isConnected&&!f.CardImages.pending.has(node)));
 oldObserver.fn(oldImages.map(({node})=>({target:node,isIntersecting:true})),oldObserver);
 assert(oldImages.every(({node})=>!node.getAttribute('src')),'a queued old-grid intersection cannot revive artwork after sorting');
 release({items:[landscapeItem({Id:'sort-current'})],next:1,done:true,total:1});await f.flush();
 assert.equal(f.Browse.state.loading,false);assert.equal(grid.querySelector('[data-id]').dataset.id,'sort-current');assert.equal(f.CardImages.pending.size,3);
 assert(otherImgs.every(node=>f.CardImages.pending.has(node)),'the completed replacement also retains unrelated live images');
});

// proves: VF-0462
test('an initial nonintersection drops a card that was discarded before attachment',async t=>{
 const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem(),'landscape'),images=cardImages(f,card),io=f.CardImages.io;
 assert.equal(f.CardImages.pending.size,2);
 io.fn(images.map(({node})=>({target:node,isIntersecting:false})),io);
 assert.equal(f.CardImages.pending.size,0,'A failed or abandoned render must not retain images that never entered the document');
 assert.equal(io.nodes.size,0);assert.equal(f.CardImages.io,null);
 assert(images.every(({node})=>!node.getAttribute('src')));
});

// proves: VF-0461
test('changing hidden-library choices retires queued sources from the previous visibility scope',async t=>{
 const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem(),'landscape');f.document.body.append(card);
 const images=cardImages(f,card),io=f.CardImages.io;f.Prefs.values.libsHidden=['newly-hidden-library'];
 io.fn(images.map(({node})=>({target:node,isIntersecting:true})),io);
 assert.equal(f.CardImages.pending.size,0);assert(images.every(({node})=>!node.getAttribute('src')));
});

// proves: VF-0462
test('an already queued intersection cannot start artwork after the card was detached',async t=>{
 const f=await runtime(t,{autoIntersect:false}),card=f.buildCard(landscapeItem(),'landscape');f.document.body.append(card);
 const images=cardImages(f,card),io=f.CardImages.io;card.remove();
 io.fn(images.map(({node})=>({target:node,isIntersecting:true})),io);
 assert(images.every(({node})=>!node.getAttribute('src')),'A queued visible entry is stale once its target leaves the document');
 assert.equal(f.CardImages.pending.size,0);assert.equal(f.CardImages.io,null);
});

// proves: VF-0462
test('the account monitor releases every old home image observation',async t=>{
 const f=await runtime(t,{autoIntersect:false}),root=f.document.createElement('div'),card=f.buildCard(landscapeItem(),'landscape');
 root.className='mqh-root';root._mqUser='viewer';root._mqActor=f.Data.scope();root.append(card);f.document.body.append(root);f.Home.root=root;
 const old=cardImages(f,card).map(({node})=>node);assert.equal(f.CardImages.pending.size,2);
 f.setUser('other');for(const tick of f.intervals)tick();await f.flush();
 assert(!root.isConnected);assert(old.every(node=>!f.CardImages.pending.has(node)),'Removed account roots must not remain retained by the image observer');
});

// proves: VF-0462
test('switching and closing service panels releases each replaced track and its queued images',async t=>{
 const f=await runtime(t,{autoIntersect:false}),groups=await f.Services.groups(),placeholder=f.document.createElement('div');f.document.body.append(placeholder);
 f.Services.render(placeholder,groups,'tiles');const section=f.document.querySelector('.mqh-services'),buttons=section.querySelectorAll('.mqh-svc-tile'),panel=section.querySelector('.mqh-svc-panel');
 assert(buttons.length>=2);buttons[0].click();const first=Array.from(panel.querySelectorAll('img[data-mqh-src]'));assert(first.length);
 buttons[1].click();assert(first.every(node=>!f.CardImages.pending.has(node)),'Switching groups must release the previous panel');
 const second=Array.from(panel.querySelectorAll('img[data-mqh-src]'));assert(second.length);panel.querySelector('.mqh-svc-close').click();
 assert(second.every(node=>!f.CardImages.pending.has(node)),'Closing the panel must release the selected group');
});

test('M-4 switching service panels cancels the replaced track geometry update', async t => {
 const f=await runtime(t,{autoIntersect:false}),groups=await f.Services.groups(),placeholder=f.document.createElement('div');
 f.document.body.append(placeholder);
 f.Services.render(placeholder,groups,'tiles');
 const section=f.document.querySelector('.mqh-services'),buttons=section.querySelectorAll('.mqh-svc-tile'),panel=section.querySelector('.mqh-svc-panel');
 assert(buttons.length>=2);
 const frames=new Map();
 let nextFrame=0,oldReads=0;
 const layouts=[],showsTrack=f.Services.showsTrack;
 f.Services.showsTrack=function(group){const layout=showsTrack.call(this,group);layouts.push(layout);return layout;};
 f.w.requestAnimationFrame=callback=>{const handle=nextFrame++;frames.set(handle,callback);return handle;};
 f.w.cancelAnimationFrame=handle=>{frames.delete(handle);};

 buttons[0].click();
 const oldTrack=panel.querySelector('.mqh-track');
 Object.defineProperty(oldTrack,'scrollWidth',{get(){oldReads++;return 1000;}});
 assert.equal(frames.size,1);
 const previousFrame=frames.get(0);
 buttons[1].click();
 assert(!oldTrack.isConnected);
 assert(!frames.has(0),'replacing the panel cancels the old track frame even when its handle is zero');
 previousFrame(0);
 assert.equal(oldReads,0,'a dequeued callback cannot measure an already retired track');
 layouts[0].queueSync();

 const current=panel.querySelector('.mqh-track');
 Object.defineProperty(current,'scrollWidth',{value:300});
 Object.defineProperty(current,'clientWidth',{value:300});
 assert.equal(frames.size,1);
 const update=frames.get(1);
 frames.delete(1);
 update(0);
 assert(panel.querySelector('.mqh-arrow--next').hidden,'the current track still initializes its overflow arrows');
});

test('M-4 a service row that fills before its first frame reuses its queued arrow update', async t => {
 const f=await runtime(t,{autoIntersect:false}),groups=await f.Services.groups(),placeholder=f.document.createElement('div');
 f.w.history.replaceState(null,'','#/home');
 f.document.body.append(placeholder);
 const queued=[];
 f.w.requestAnimationFrame=callback=>queued.push(callback);
 f.Services.render(placeholder,groups,'rows');
 const rows=f.document.querySelectorAll('.mqh-service-row'),first=rows[0];
 assert(rows.length>=2);
 assert.equal(queued.length,rows.length,'each new track has one initial update');
 assert.equal(first.querySelectorAll('.mqh-card[data-id]').length,0);

 const observer=f.Lazy.io;
 observer.fn([{target:first,isIntersecting:true}],observer);
 assert(first.querySelector('.mqh-card[data-id]'),'intersection fills the first track before its frame');
 assert.equal(queued.length,rows.length,'filling the first track reuses its pending frame');
 const track=first.querySelector('.mqh-track'),next=first.querySelector('.mqh-arrow--next');
 Object.defineProperty(track,'clientWidth',{value:200});
 Object.defineProperty(track,'scrollWidth',{value:300});
 next.hidden=true;
 queued[0](0);
 assert.equal(next.hidden,false,'the reused frame measures the expanded track');
});

// proves: VF-0462
test('a live row refresh releases pending images before replacing its previous track',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:['mylist']}}),row=f.Home.root.querySelector('[data-row="mylist"]');assert(row);
 const old=Array.from(row.querySelectorAll('img[data-mqh-src]'));assert(old.length);
 f.Data.myList=async()=>[];f.Home.refreshLive();await f.flush();
 assert(!row.isConnected);assert(old.every(node=>!f.CardImages.pending.has(node)));
});

test('F-16 Data Saver keeps artwork to what is on screen',async t=>{
 for(const [saveData,margin] of [[false,'128px 0px'],[true,'0px']]){
  const seen=[];let reads=0;
  const f=await runtime(t,{beforeRun:w=>{
   Object.defineProperty(w.navigator,'connection',{configurable:true,get(){
    reads++;
    return {saveData:reads===1?!saveData:saveData};
   }});
   const Native=w.IntersectionObserver;w.IntersectionObserver=class extends Native{constructor(fn,options){super(fn,options);seen.push(options&&options.rootMargin);}};
  },autoIntersect:false});
  assert.equal(reads,0,'startup does not read the artwork preference before it starts observing');
  const before=seen.length,image=f.document.createElement('img');f.document.body.append(image);f.CardImages.observe(image,'https://jellyfin.test/art.jpg',()=>{});
  assert.equal(seen[before],margin);
  assert.equal(reads,2,'new artwork observers use the second live connection read');
  const second=f.document.createElement('img');f.document.body.append(second);f.CardImages.observe(second,'https://jellyfin.test/second-art.jpg',()=>{});
  assert.equal(reads,2,'reusing the observer does not read the preference again');
 }
});

test('T-PERF-4 scrolling ahead prefetches upcoming visible row cards in one batch when Data Saver is off',async t=>{
 function buildFeed(f){
  const rowsWrap=f.document.createElement('div');
  rowsWrap.className='mqh-rows';
  const makeRow=(prefix,extraClass='')=>{
   const section=f.document.createElement('section');
   section.className='mqh-row'+(extraClass?' '+extraClass:'');
   const track=f.document.createElement('div');
   track.className='mqh-track';
   const cards=[];
   for(let i=0;i<6;i++){
    const card=f.buildCard(landscapeItem({Id:`${prefix}-${i}`}),'landscape');
    track.append(card);
    cards.push(card);
   }
   section.append(track);
   return {section,cards};
  };
  const visible=Array.from({length:7},(_,r)=>makeRow(`row-${r}`));
  const nonCard=f.document.createElement('a');nonCard.className='mqh-more';
  visible[2].section.querySelector('.mqh-track').prepend(nonCard);
  const emptyRow=f.document.createElement('section');emptyRow.className='mqh-row';
  const hiddenRow=makeRow('hidden');hiddenRow.section.hidden=true;
  const skelRow=makeRow('skel','mqh-skel');
  const slot=f.document.createElement('div');slot.className='mqh-slot';
  slot.append(f.buildCard(landscapeItem({Id:'slot-0'}),'landscape'));
  rowsWrap.append(visible[0].section,visible[1].section,visible[2].section,hiddenRow.section,skelRow.section,slot,visible[3].section,visible[4].section,visible[5].section,emptyRow,visible[6].section);
  f.document.body.append(rowsWrap);
  return {visible,hiddenRow,skelRow,slot};
 }
 const started=card=>imageSources(card).every(node=>node.getAttribute('src')!==null);
 const deferred=card=>imageSources(card).every(node=>node.getAttribute('src')===null);

 {
  let y=0;
  const f=await runtime(t,{autoIntersect:false,beforeRun:w=>{
   Object.defineProperty(w,'scrollY',{configurable:true,get:()=>y});
  }});
  const {visible,hiddenRow,skelRow,slot}=buildFeed(f);
  intersect(f,imageSources(visible[0].cards[0])[0]);
  assert.equal(imageSources(visible[0].cards[0])[0].getAttribute('src')!==null,true);
  for(const row of visible.slice(1))assert(row.cards.every(deferred),'at scrollY=0, upcoming rows stay deferred');

  y=300;
  for(const img of imageSources(visible[1].cards[0]))intersect(f,img);
  assert(started(visible[1].cards[0]),'intersected row 1 card 0 starts');
  for(const row of visible.slice(2,6)){
   assert(row.cards.slice(0,4).every(started),'first 4 cards of the next 4 visible rows prefetch ahead');
   assert(row.cards.slice(4).every(deferred),'cards past the 4th position stay deferred');
  }
  assert(visible[6].cards.every(deferred),'rows beyond 4 ahead stay deferred');
  assert(hiddenRow.cards.every(deferred),'hidden rows are skipped');
  assert(skelRow.cards.every(deferred),'skeleton rows are skipped');
  assert(slot.querySelectorAll('.mqh-card').length===1&&deferred(slot.querySelector('.mqh-card')),'non-row slots are skipped');
  for(const img of imageSources(visible[5].cards[4]))intersect(f,img);
  assert(visible[6].cards.slice(0,4).every(started),'trackless upcoming row does not block following rows');
 }

 {
  const f=await runtime(t,{autoIntersect:false,beforeRun:w=>{
   Object.defineProperty(w,'scrollY',{configurable:true,get:()=>300});
   Object.defineProperty(w.navigator,'connection',{configurable:true,get:()=>({saveData:true})});
  }});
  const {visible}=buildFeed(f);
  for(const img of imageSources(visible[0].cards[0]))intersect(f,img);
  assert(started(visible[0].cards[0]));
  for(const row of visible.slice(1))assert(row.cards.every(deferred),'Data Saver skips scroll-ahead prefetch');
 }

 for(const change of ['user','hidden']){
  const f=await runtime(t,{autoIntersect:false,beforeRun:w=>{
   Object.defineProperty(w,'scrollY',{configurable:true,get:()=>300});
  }});
  const {visible}=buildFeed(f);
  if(change==='user')f.setUser('other-viewer');
  else f.Prefs.values.libsHidden=['newly-hidden'];
  for(const img of imageSources(visible[0].cards[0]))intersect(f,img);
  for(const row of visible)assert(row.cards.every(deferred),`stale ${change} scope blocks both card and sibling prefetch`);
 }
});

test('F-16 library browse deferred artwork loads inside .mqh-library-root after hidden-library changes', async t => {
 const f = await runtime(t, { autoIntersect: false });
 const libRoot = f.el('div', { class: 'mqh-library-root' });
 const libCard = f.buildCard(landscapeItem({ Id: 'library-card' }), 'landscape');
 const homeCard = f.buildCard(landscapeItem({ Id: 'home-card' }), 'landscape');
 libRoot.append(libCard);
 f.document.body.append(libRoot, homeCard);
 const libImgs = cardImages(f, libCard);
 const homeImgs = cardImages(f, homeCard);
 const io = f.CardImages.io;
 f.Prefs.values.libsHidden = ['newly-hidden'];
 for (const { node } of [...libImgs, ...homeImgs]) intersect(f, node, true, io);
 assert(libImgs.every(({ node, url }) => node.getAttribute('src') === url), 'library cards keep loading deferred artwork after hidden-library updates');
 assert(homeImgs.every(({ node }) => node.getAttribute('src') === null), 'home cards still retire on stale hidden-library scope');
});

test('F-12 service tiles collage artwork uses deferred loading until intersection and releases on panel close', async t => {
 const f = await runtime(t, { autoIntersect: false });
 const groups = await f.Services.groups();
 const placeholder = f.el('div');
 f.document.body.append(placeholder);
 f.Services.render(placeholder, groups, 'tiles');
 const section = f.document.querySelector('.mqh-services');
 const imgs = Array.from(section.querySelectorAll('.mqh-svc-collage img'));
 assert(imgs.length > 0);
 assert(imgs.every(img => img.getAttribute('src') === null && img.getAttribute('data-mqh-src') && f.CardImages.pending.has(img)),
  'service tile collages defer loading until intersection');
 const firstUrl = imgs[0].getAttribute('data-mqh-src');
 intersect(f, imgs[0]);
 assert.equal(imgs[0].getAttribute('src'), firstUrl);
 assert.equal(f.CardImages.pending.has(imgs[0]), false);
 f.CardImages.release(section);
 assert(imgs.every(img => !f.CardImages.pending.has(img)));
});

test('T-PERF-4 scrolling before or inside a .mqh-slot genre band prefetches visible genre and trailing rows', async t => {
 const buildGenreFeed = f => {
  const rowsWrap = f.document.createElement('div');
  rowsWrap.className = 'mqh-rows';
  const makeRow = (prefix, extraClass = '') => {
   const section = f.document.createElement('section');
   section.className = 'mqh-row' + (extraClass ? ' ' + extraClass : '');
   const track = f.document.createElement('div');
   track.className = 'mqh-track';
   const cards = Array.from({ length: 6 }, (_, i) => {
    const card = f.buildCard(landscapeItem({ Id: `${prefix}-${i}` }), 'landscape');
    track.append(card);
    return card;
   });
   section.append(track);
   return { section, cards };
  };
  const lead = makeRow('lead');
  const genres = Array.from({ length: 5 }, (_, i) => makeRow(`genre-${i}`));
  const hiddenGenre = makeRow('hidden-genre');
  hiddenGenre.section.hidden = true;
  const skelGenre = makeRow('skel-genre', 'mqh-skel');
  const slot = f.document.createElement('div');
  slot.className = 'mqh-slot';
  slot.append(hiddenGenre.section, skelGenre.section, ...genres.map(g => g.section));
  const tail = makeRow('tail');
  rowsWrap.append(lead.section, slot, tail.section);
  f.document.body.append(rowsWrap);
  return { lead, genres, hiddenGenre, skelGenre, tail };
 };
 const started = card => imageSources(card).every(node => node.getAttribute('src') !== null);
 const deferred = card => imageSources(card).every(node => node.getAttribute('src') === null);

 {
  const f = await runtime(t, { autoIntersect: false, beforeRun: w => {
   Object.defineProperty(w, 'scrollY', { configurable: true, get: () => 300 });
  } });
  const { lead, genres, hiddenGenre, skelGenre, tail } = buildGenreFeed(f);
  for (const img of imageSources(lead.cards[0])) intersect(f, img);
  assert(started(lead.cards[0]));
  for (const row of genres.slice(0, 4)) {
   assert(row.cards.slice(0, 4).every(started), 'rows inside .mqh-slot prefetch from an earlier row');
   assert(row.cards.slice(4).every(deferred));
  }
  assert(genres[4].cards.every(deferred));
  assert(hiddenGenre.cards.every(deferred));
  assert(skelGenre.cards.every(deferred));
  assert(tail.cards.every(deferred));
 }

 {
  const f = await runtime(t, { autoIntersect: false, beforeRun: w => {
   Object.defineProperty(w, 'scrollY', { configurable: true, get: () => 300 });
  } });
  const { genres, tail } = buildGenreFeed(f);
  for (const img of imageSources(genres[2].cards[0])) intersect(f, img);
  assert(started(genres[2].cards[0]));
  for (const row of [genres[3], genres[4], tail]) {
   assert(row.cards.slice(0, 4).every(started), 'scrolling inside .mqh-slot prefetches remaining genre rows and the row after .mqh-slot');
   assert(row.cards.slice(4).every(deferred));
  }
 }
});
