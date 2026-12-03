const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {card}=require('../../tools/fixtures/jellyfin/library-card.cjs');
async function confirmActor(f){await f.Prefs.load();assert(f.Prefs.hasCurrentValues());assert(f.Prefs.sessionLifetime.isActive(f.Prefs.loadedScope));assert(f.Prefs.sessionLifetime.isActive(f.Prefs.themeScope));assert(f.Prefs.themeOn());}

test('artwork uses the current native URL receiver and keeps incomplete images local',async t=>{
 const f=await runtime(t),calls=[],plainQuery=value=>JSON.parse(JSON.stringify(value));
 const nativeUrl=function(...args){calls.push({client:this,args});return this.artworkPath;};
 const first={...f.client,getUrl:nativeUrl,artworkPath:'/first-image'},next={...first,artworkPath:'/next-image'};
 f.w.ApiClient=first;
 assert.equal(f.imageUrl('title','Backdrop','art-tag',120.6,2),'/first-image');
 assert.equal(calls[0].client,first);
 assert.equal(calls[0].args[0],'Items/title/Images/Backdrop/2');
 assert.deepEqual(plainQuery(calls[0].args[1]),{tag:'art-tag',quality:90,maxWidth:121});
 assert.equal(calls[0].args.length,2);
 f.w.ApiClient=next;
 assert.equal(f.imageUrl('next','Primary','poster',0,0),'/next-image');
 assert.equal(calls[1].client,next);
 assert.equal(calls[1].args[0],'Items/next/Images/Primary');
 assert.deepEqual(plainQuery(calls[1].args[1]),{tag:'poster',quality:90});
 assert.equal(calls[1].args.length,2);
 f.w.ApiClient={...next,getUrl:undefined};
 assert.equal(f.imageUrl(undefined,'Primary','poster'),null);
 assert.equal(f.imageUrl('next','Primary',undefined),null);
 assert.throws(()=>f.imageUrl('next','Primary','poster'),{name:'TypeError'});
 f.w.ApiClient=null;
 assert.equal(f.imageUrl('next','Primary',''),null);
 assert.throws(()=>f.imageUrl('next','Primary','poster'),{name:'TypeError'});
 assert.equal(calls.length,2);
});

test('uncropped image URLs preserve server base, tag, auth and ordinary query bytes',async t=>{
 const f=await runtime(t),url=f.uncroppedCardUrl;
 assert.equal(url('/Items/a/Images/Primary?fillWidth=600&fillHeight=300&tag=x&api_key=a%2Bb#part'),'/Items/a/Images/Primary?tag=x&api_key=a%2Bb&maxWidth=600#part');
 assert.equal(url('/Items/a/Images/Primary/0?FillWidth=30&fillHeight=50&maxWidth=17'),'/Items/a/Images/Primary/0?maxWidth=17');
 assert.equal(url('/Items/a/Images/Thumb?fillWidth=9999'),'/Items/a/Images/Thumb?maxWidth=4096');
 assert.equal(url('/Items/a/Images/Thumb?fillWidth=-1&fillHeight=NaN'),'/Items/a/Images/Thumb?maxWidth=900');
 for(const value of [null,42,'/Items/a/Images/Primary','/Items/a/Images/Primary?tag=x','https://outside.test/Items/a/Images/Primary?fillWidth=10','/Wrong/a/Images/Primary?fillWidth=10','/Items/a/Bad/Primary?fillWidth=10','/Items/a/Images/Primary?%ZZ=bad'])assert.equal(url(value),null,String(value));
 const getUrl=f.client.getUrl;f.client.getUrl=()=> 'https://other.test/Items/';assert.equal(url('/Items/a/Images/Primary?fillWidth=10'),null);
 f.client.getUrl=null;assert.equal(url('/Items/a/Images/Primary?fillWidth=10'),null);f.w.ApiClient=null;assert.equal(url('/Items/a/Images/Primary?fillWidth=10'),null);
 f.w.ApiClient=f.client;f.client.getUrl=getUrl;
 const base=f.document.createElement('base');base.href='ftp://media.test/';f.document.head.append(base);f.client.getUrl=p=>'ftp://media.test/'+p;
 assert.equal(url('ftp://media.test/Items/a/Images/Primary?fillWidth=10'),null);
 base.href='https://jellyfin.test/mount/web/';f.client.getUrl=p=>'/mount/'+p;
 assert.equal(url('../iTeMs/a/iMaGeS/Primary/part?fIlLwIdTh=20&MAXWIDTH=5&tag=a%2Bb#art',40),'../iTeMs/a/iMaGeS/Primary/part?MAXWIDTH=40&tag=a%2Bb#art');
 assert.equal(url('../iTeMs/a/iMaGeS/Primary/part/extra?fillWidth=20'),null,'one optional image path segment is allowed');
 assert.equal(url('../iTeMs/a/iMaGeS/Primary/?fillWidth=20'),null,'an empty image path segment is invalid');
 assert.equal(url('/Items/a/Images/Primary?fillWidth=20'),null,'the live Jellyfin mount prefix is required');
});

test('enlarged library URL requests remove fixed dimensions and retain bounded source width',async t=>{
 const f=await runtime(t),url=f.uncroppedCardUrl;
 assert.equal(url('/Items/a/Images/Primary?height=100&tag=x',700),'/Items/a/Images/Primary?tag=x&maxWidth=700');
 assert.equal(url('/Items/a/Images/Primary?width=1200&height=100&tag=x',700),'/Items/a/Images/Primary?tag=x&maxWidth=1200');
 assert.equal(url('/Items/a/Images/Primary?width=0&tag=x',700),'/Items/a/Images/Primary?tag=x&maxWidth=700');
 assert.equal(url('/Items/a/Images/Primary?width=invalid&tag=x',700),'/Items/a/Images/Primary?tag=x&maxWidth=700');
 assert.equal(url('/Items/a/Images/Primary?tag=x',700),'/Items/a/Images/Primary?tag=x&maxWidth=700');
});

test('library image budget reads the active CSS columns and preserves DPR',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';Object.defineProperty(f.w,'devicePixelRatio',{value:2,configurable:true});
 const nativeStyle=f.w.getComputedStyle.bind(f.w);let columns=5;
 f.w.getComputedStyle=node=>node===f.document.documentElement?{getPropertyValue:name=>name==='--mq-library-columns'?String(columns):''}:nativeStyle(node);
 Object.defineProperty(f.w,'innerWidth',{value:1400,configurable:true});f.Prefs.values.cardSizes.library='x-large';f.LibraryHover.prepare(page);assert.equal(page._mqCardArtwork.libraryWidth,560);
 const old=page._mqCardArtwork;columns=6;f.LibraryHover.prepare(page);assert.equal(page._mqCardArtwork.libraryWidth,467);assert.notEqual(page._mqCardArtwork,old);
 f.Prefs.values.cardSizes.library='medium';f.LibraryHover.prepare(page);assert.equal(page._mqCardArtwork.libraryWidth,0);
 f.LibraryHover.stopArtwork(page);
});

test('missing or invalid CSS columns use a capped conservative artwork budget without API requests',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 Object.defineProperty(f.w,'innerWidth',{value:1400,configurable:true});Object.defineProperty(f.w,'devicePixelRatio',{value:2,configurable:true});f.Prefs.values.cardSizes.library='x-large';
 page.innerHTML='<div class="itemsContainer vertical-wrap"><div class="card" data-type="Movie"><div class="cardContent"><div class="cardImageContainer"><img src="/Items/a/Images/Primary?width=342&tag=x"></div></div></div></div>';
 const nativeStyle=f.w.getComputedStyle.bind(f.w);let columnValue='';f.w.getComputedStyle=node=>node===f.document.documentElement?{getPropertyValue:()=>columnValue}:nativeStyle(node);
 const requestsBefore=f.requests.length;f.LibraryHover.prepare(page);assert.equal(page._mqCardArtwork.libraryWidth,1600);assert(page.querySelector('img').getAttribute('src').includes('maxWidth=1600'));
 const record=page._mqCardArtwork;columnValue='invalid';f.LibraryHover.prepare(page);assert.equal(page._mqCardArtwork,record);assert.equal(page._mqCardArtwork.libraryWidth,1600);assert.equal(f.requests.length,requestsBefore);
 f.LibraryHover.stopArtwork(page);
});

test('stale resize and retired observer cleanup cannot affect another actor record',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 f.LibraryHover.prepare(page);const old=page._mqCardArtwork;f.w.dispatchEvent(new f.w.Event('resize'));f.setUser('next');await f.advance(150);assert.equal(page._mqCardArtwork,null,'the old actor artwork is retired before replacement preferences are confirmed');
 await confirmActor(f);f.LibraryHover.prepare(page);const current=page._mqCardArtwork;assert.notEqual(current,old);old.cleanup=null;old.onStop();assert.equal(page._mqCardArtwork,current);
 const cleanup=current.cleanup;current.cleanup=null;f.LibraryHover.stopArtwork(page);cleanup();assert.equal(page._mqCardArtwork,null);
 // The queued native hash event can also start the new account's independent
 // preferences reload. Settle it before jsdom closes, and verify any artwork
 // it legitimately recreates is owned by the new actor rather than a retiree.
 await f.flush();assert.equal(f.Prefs.loadedFor,'next');assert(f.Data.sessionLifetime.isActive(f.Prefs.loadedScope));
 const settled=page._mqCardArtwork;if(settled){assert.notEqual(settled,old);assert.notEqual(settled,current);assert(f.Data.sessionLifetime.isActive(settled.actor));}
 old.onStop();current.onStop();assert.equal(page._mqCardArtwork,settled,'retired callbacks cannot remove the current account record');
 f.LibraryHover.stopArtwork(page);await f.flush();assert.equal(page._mqCardArtwork,null);
});

test('resize cleanup tolerates an unavailable removeEventListener in the host',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 f.LibraryHover.prepare(page);const remove=f.w.removeEventListener;f.w.removeEventListener=undefined;f.LibraryHover.stopArtwork(page);f.w.removeEventListener=remove;
});

test('detail image observer handles lazy and loaded images, updates, restore and account changes',async t=>{
 const f=await runtime(t),root=f.document.createElement('section');f.document.body.append(root);
 const raw='/Items/a/Images/Primary?fillWidth=600&fillHeight=300&tag=x';
 root.innerHTML='<div class="card" data-type="Season"><div class="cardImageContainer" id="lazy"></div><div class="cardImageContainer" id="loaded"></div><div class="cardImageContainer" id="none"></div></div><div class="card" data-type="Person"><div class="cardImageContainer" id="person"></div></div>';
 const lazy=root.querySelector('#lazy'),loaded=root.querySelector('#loaded'),person=root.querySelector('#person');lazy.setAttribute('data-src',raw);loaded.style.backgroundImage='url("'+raw+'")';person.setAttribute('data-src',raw);
 const record={actor:f.Data.scope(),observers:[]};f.CardArtwork.start(record,[root]);
 assert.equal(lazy.getAttribute('data-src'),'/Items/a/Images/Primary?tag=x&maxWidth=600');assert(loaded.style.backgroundImage.includes('maxWidth=600'));assert.equal(person.getAttribute('data-src'),raw);
 const changed='/Items/b/Images/Primary?fillWidth=30&tag=y';lazy.setAttribute('data-src',changed);await f.flush();assert(lazy.getAttribute('data-src').includes('maxWidth=30'));
 const later=f.document.createElement('div');later.className='cardImageContainer';later.setAttribute('data-src',raw);root.querySelector('.card').append(later);await f.flush();assert(later.getAttribute('data-src').includes('maxWidth=600'));
 const stale=f.document.createElement('div');stale.className='cardImageContainer';stale.setAttribute('data-src',raw);f.setUser('new-user');root.querySelector('.card').append(stale);await f.flush();assert.equal(stale.getAttribute('data-src'),raw);
 // A later native change must not be overwritten during theme restoration.
 loaded.style.backgroundImage='url("/Items/other/Images/Primary?tag=new")';record.observers.forEach(o=>o.disconnect());record.restoreArtwork();
 assert.equal(lazy.getAttribute('data-src'),changed);assert.equal(later.getAttribute('data-src'),raw);assert(loaded.style.backgroundImage.includes('tag=new'));
});

test('loaded artwork restores the original crop request only while still owned',async t=>{
 const f=await runtime(t),root=f.document.createElement('section');f.document.body.append(root);root.innerHTML='<div class="card" data-type="Movie"><div class="cardImageContainer"></div></div>';
 const node=root.querySelector('.cardImageContainer'),raw='/Items/a/Images/Primary?fillWidth=600';node.style.backgroundImage='url("'+raw+'")';
 const record={actor:f.Data.scope(),observers:[]};f.CardArtwork.start(record,[root]);assert(node.style.backgroundImage.includes('maxWidth=600'));
 record.observers.forEach(o=>o.disconnect());record.restoreArtwork();assert(node.style.backgroundImage.includes('fillWidth=600'));
});

test('library fallback removes native cropping when metadata provides no alternative artwork',async t=>{
 const f=await runtime(t),item={Id:'a',Name:'A',Type:'Movie',UserData:{}};
 const html='<div class="cardImageContainer lazy" data-src="/Items/a/Images/Primary?fillWidth=600&amp;fillHeight=300&amp;tag=x"></div>';
 const output=f.LibraryHover.cardsHtml(html,[item]);assert(output.includes('data-mqh-native-src="/Items/a/Images/Primary?fillWidth=600&amp;fillHeight=300&amp;tag=x"'));assert(output.includes('data-src="/Items/a/Images/Primary?tag=x&amp;maxWidth=600"'));
 const external='<div class="cardImageContainer" data-src="https://outside.test/Items/a/Images/Primary?fillWidth=300"></div>';assert.equal(f.LibraryHover.cardsHtml(external,[item]),external);
});

test('preview title hit-testing ignores detached cards and non-visible or out-of-bounds labels',async t=>{
 const f=await runtime(t),pop=f.Pop;pop.card=null;assert.equal(pop.labelAtPoint(10,10),false);
 const root=f.document.createElement('section'),node=f.document.createElement('div'),card=f.document.createElement('div');
 f.document.body.append(root);root.append(node);pop.root=root;pop.node=node;pop.card=card;pop.refreshLabelRects();assert.equal(pop.labelAtPoint(10,10),false);root.append(card);
 const label=f.document.createElement('div');label.className='cardText';card.append(label);label.getBoundingClientRect=()=>({left:10,right:30,top:10,bottom:30,width:20,height:20});pop.refreshLabelRects();
 assert.equal(pop.labelAtPoint(20,20),true);assert.equal(pop.labelAtPoint(30,20),false);assert.equal(pop.labelAtPoint(20,30),false);
 label.style.visibility='hidden';pop.refreshLabelRects();assert.equal(pop.labelAtPoint(20,20),false);label.style.visibility='visible';label.getBoundingClientRect=()=>({left:10,right:10,top:10,bottom:30,width:0,height:20});pop.refreshLabelRects();assert.equal(pop.labelAtPoint(10,20),false);
 card.remove();pop.refreshLabelRects();assert.equal(pop.labelAtPoint(20,20),false);
});

test('observer tolerates text and unexpected non-element records while guarding ownership',async t=>{
 const f=await runtime(t),root=f.document.createElement('div');f.document.body.append(root);let callback;
 f.w.MutationObserver=class{constructor(fn){callback=fn;}observe(){}disconnect(){}};
 const record={actor:f.Data.scope(),observers:[]};f.CardArtwork.start(record,[root]);
 assert.doesNotThrow(()=>callback([{type:'childList',removedNodes:[],addedNodes:[null,f.document.createTextNode('text'),{nodeType:1,querySelectorAll(){return []}}]}]));
 f.setUser('another');assert.doesNotThrow(()=>callback([{type:'attributes',target:root}]));record.restoreArtwork();
});

test('srcset conversion preserves valid candidates, descriptors and external images without guessing ambiguous data',async t=>{
 const f=await runtime(t),convert=f.uncroppedCardSrcset;
 assert.equal(convert('/Items/a/Images/Primary?fillWidth=100 1x, /Items/a/Images/Primary?fillWidth=200 2x'),'/Items/a/Images/Primary?maxWidth=100 1x, /Items/a/Images/Primary?maxWidth=200 2x');
 assert.equal(convert('/Items/a/Images/Primary?fillWidth=100 100w, https://outside.test/a.png 200w'),'/Items/a/Images/Primary?maxWidth=100 100w, https://outside.test/a.png 200w');
 assert.equal(convert('/Items/a/Images/Primary?fillWidth=100'),'/Items/a/Images/Primary?maxWidth=100');
 assert.equal(convert(' \t/Items/a/Images/Primary?fillWidth=100\t00.5x  ,\n /Items/a/Images/Primary?fillWidth=200 0w '),' \t/Items/a/Images/Primary?maxWidth=100\t00.5x  ,\n /Items/a/Images/Primary?maxWidth=200 0w ');
 for(const value of [null,'','data:image/png;base64,abc 1x, /Items/a/Images/Primary?fillWidth=10 2x','/Items/a/Images/Primary?fillWidth=10,tag=x','/Items/a/Images/Primary?fillWidth=10 garbage','/Items/a/Images/Primary?fillWidth=10 .5x','/Items/a/Images/Primary?fillWidth=10 1.5w','https://outside.test/a.png 1x'])assert.equal(convert(value),null,String(value));
});

test('native React artwork is normalized for current, inserted, replaced and recycled nodes, then restored',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const raw='/Items/a/Images/Primary?fillWidth=300&fillHeight=150&tag=first',replacement='/Items/b/Images/Thumb?fillWidth=500&tag=second',set='/Items/a/Images/Primary?fillWidth=300 1x, /Items/a/Images/Primary?fillWidth=600 2x';
 page.innerHTML='<div class="card" data-type="Movie"><div class="cardContent"><div class="cardImageContainer"><img></div></div></div><div class="card" data-type="Person"><div class="cardContent"><div class="cardImageContainer"><img></div></div></div>';
 const img=page.querySelector('.card[data-type="Movie"] img'),person=page.querySelector('.card[data-type="Person"] img');img.setAttribute('src',raw);img.setAttribute('srcset',set);person.setAttribute('src',raw);
 const observed=[];const observe=f.w.MutationObserver.prototype.observe;f.w.MutationObserver.prototype.observe=function(node,options){observed.push(options);return observe.call(this,node,options)};
 f.LibraryHover.prepare(page);assert(img.getAttribute('src').includes('maxWidth=300'));assert(img.getAttribute('srcset').includes('maxWidth=600'));assert.equal(person.getAttribute('src'),raw);
 assert.deepEqual(Array.from(observed.at(-1).attributeFilter),['data-src','src','srcset']);const record=page._mqCardArtwork;f.LibraryHover.prepare(page);assert.equal(page._mqCardArtwork,record);
 img.setAttribute('src',replacement);await f.flush();assert(img.getAttribute('src').includes('maxWidth=500'));
 for(let i=0;i<30;i++){img.setAttribute('src','/Items/a/Images/Primary?fillWidth='+(400+i));await f.flush();}
 const last='/Items/a/Images/Primary?fillWidth=429';assert(img.getAttribute('src').includes('maxWidth=429'));
 // L-10: a detached image keeps its source, because restoring it would start a request nobody sees.
 const container=img.closest('.cardImageContainer'),parent=container.parentElement;container.remove();await f.flush();assert(img.getAttribute('src').includes('maxWidth=429'));assert(img.getAttribute('srcset').includes('maxWidth=600'));
 parent.append(container);await f.flush();assert(img.getAttribute('src').includes('maxWidth=429'));assert(img.getAttribute('srcset').includes('maxWidth=600'));
 // Moving an image within the same observed page must retain active enhancement.
 const holder=f.document.createElement('div');holder.className='cardContent';img.closest('.card').append(holder);holder.append(container);await f.flush();assert(img.getAttribute('src').includes('maxWidth=429'));
 f.LibraryHover.stopArtwork(page);assert.equal(img.getAttribute('src'),last);assert.equal(img.getAttribute('srcset'),set);assert.equal(page._mqCardArtwork,null);
 img.setAttribute('src',replacement);await f.flush();assert.equal(img.getAttribute('src'),replacement);
 f.LibraryHover.prepare(page);assert(img.getAttribute('src').includes('maxWidth=500'));f.setUser('other');img.setAttribute('src',raw);await f.flush();assert.equal(img.getAttribute('src'),raw);assert.equal(page._mqCardArtwork,null);
 await confirmActor(f);f.LibraryHover.prepare(page);assert(img.getAttribute('src').includes('maxWidth=300'));f.Prefs.values.theme='off';f.LibraryHover.refresh();assert.equal(img.getAttribute('src'),raw);assert.equal(page._mqCardArtwork,null);
});

test('large native React library posters request enough pixels and restore across preferences and accounts',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 Object.defineProperty(f.w,'innerWidth',{value:1366,configurable:true});Object.defineProperty(f.w,'devicePixelRatio',{value:2,configurable:true});
 // This DOM fixture does not load CSS; provide the active desktop CSS column count.
 const nativeStyle=f.w.getComputedStyle.bind(f.w);f.w.getComputedStyle=node=>node===f.document.documentElement?{getPropertyValue:name=>name==='--mq-library-columns'?(f.Prefs.values.cardSizes.library==='large'?'6':'5'):''}:nativeStyle(node);
 page.innerHTML='<div class="itemsContainer vertical-wrap"><div class="card" data-type="Movie"><div class="cardContent"><div class="cardImageContainer"><img></div></div></div></div>';
 const img=page.querySelector('img'),raw='/Items/a/Images/Primary?quality=96&tag=x&api_key=a%2Bb&width=342&maxWidth=342&height=180&maxHeight=270',set='/Items/a/Images/Primary?maxWidth=342&maxHeight=270 1x, /Items/a/Images/Primary?maxWidth=2000&height=270 2x';img.setAttribute('src',raw);img.setAttribute('srcset',set);
 f.LibraryHover.prepare(page);assert.equal(img.getAttribute('src'),raw);assert.equal(img.getAttribute('srcset'),set);
 f.Prefs.values.cardSizes.library='x-large';f.LibraryHover.prepare(page);
 assert.equal(img.getAttribute('src'),'/Items/a/Images/Primary?quality=96&tag=x&api_key=a%2Bb&maxWidth=547');assert.equal(img.getAttribute('srcset'),'/Items/a/Images/Primary?maxWidth=547 1x, /Items/a/Images/Primary?maxWidth=2000 2x');
 const resize=width=>{Object.defineProperty(f.w,'innerWidth',{value:width,configurable:true});f.w.dispatchEvent(new f.w.Event('resize'));};
 resize(1600);
 const queued=[...f.timers].filter(([,task])=>task.at===f.w.Date.now()+150);
 assert.equal(queued.length,1,'one resize debounce is scheduled');
 const [[timer,task]]=queued;
 await f.advance(100);resize(1800);
 assert(!f.timers.has(timer),'a later resize cancels the old deadline');
 await f.advance(50);task.fn();await f.flush();
 assert(img.getAttribute('src').includes('maxWidth=547'),'a queued earlier resize cannot rewrite artwork before the latest deadline');
 await f.advance(99);assert(img.getAttribute('src').includes('maxWidth=547'));await f.advance(1);await f.flush();
 assert.equal(img.getAttribute('src'),'/Items/a/Images/Primary?quality=96&tag=x&api_key=a%2Bb&maxWidth=720');assert.equal(img.getAttribute('srcset'),'/Items/a/Images/Primary?maxWidth=720 1x, /Items/a/Images/Primary?maxWidth=2000 2x');
 Object.defineProperty(f.w,'innerWidth',{value:1366,configurable:true});
 f.Prefs.values.cardSizes.library='large';f.LibraryHover.prepare(page);assert.equal(img.getAttribute('src'),'/Items/a/Images/Primary?quality=96&tag=x&api_key=a%2Bb&maxWidth=456');
 f.setUser('next');await f.flush();img.setAttribute('src','/Items/b/Images/Primary?maxWidth=250');await f.flush();assert.equal(img.getAttribute('src'),'/Items/b/Images/Primary?maxWidth=250');
 await confirmActor(f);f.Prefs.values.cardSizes.library='large';f.LibraryHover.prepare(page);assert(img.getAttribute('src').includes('maxWidth=456'));f.LibraryHover.stopArtwork(page);assert.equal(img.getAttribute('src'),'/Items/b/Images/Primary?maxWidth=250');assert.equal(img.getAttribute('srcset'),set);
});

test('React episode list artwork is normalized without touching unrelated nested images',async t=>{
 const f=await runtime(t),root=f.document.createElement('section');f.document.body.append(root);const raw='/Items/a/Images/Primary?fillWidth=100&fillHeight=200';
 root.innerHTML='<div class="listItem" data-type="Episode"><div class="listItemImage"><img id="episode"></div></div><div class="card" data-type="Movie"><div class="unrelated"><img id="other"></div></div>';
 const episode=root.querySelector('#episode'),other=root.querySelector('#other');episode.setAttribute('src',raw);other.setAttribute('src',raw);
 const record={actor:f.Data.scope(),observers:[]};f.CardArtwork.start(record,[root]);assert(episode.getAttribute('src').includes('maxWidth=200'));assert.equal(other.getAttribute('src'),raw);record.observers.forEach(o=>o.disconnect());record.restoreArtwork();assert.equal(episode.getAttribute('src'),raw);
});

test('library observer ignores large unrelated batches of style changes',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 for(let i=0;i<500;i++){const item=f.document.createElement('div');item.className='unrelated';page.append(item);}
 let observed=0;const Native=f.w.MutationObserver;f.w.MutationObserver=class extends Native{constructor(fn){super(records=>{observed+=records.length;fn(records);});}};
 f.LibraryHover.prepare(page);for(const item of page.children)item.style.opacity='0.5';await f.flush();assert.equal(observed,0);f.LibraryHover.stopArtwork(page);
});

test('hiding or detaching a native page releases its artwork observer and restores owned sources',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 page.innerHTML='<div class="card" data-type="Movie"><div class="cardContent"><div class="cardImageContainer"><img></div></div></div>';const img=page.querySelector('img'),raw='/Items/a/Images/Primary?fillWidth=300';img.setAttribute('src',raw);
 f.LibraryHover.prepare(page);assert(img.getAttribute('src').includes('maxWidth=300'));page.dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));assert.equal(page._mqCardArtwork,null);assert.equal(img.getAttribute('src'),raw);
 f.LibraryHover.prepare(page);assert(img.getAttribute('src').includes('maxWidth=300'));page.remove();img.setAttribute('src',raw);await f.flush();assert.equal(page._mqCardArtwork,null);assert.equal(img.getAttribute('src'),raw);
});

test('legacy lazy background restores its original crop request and a new actor replaces the old observer',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 page.innerHTML='<div class="card" data-type="Movie"><div class="cardImageContainer"></div></div>';const image=page.querySelector('.cardImageContainer'),raw='/Items/a/Images/Primary?fillWidth=100';image.setAttribute('data-src',raw);
 f.LibraryHover.prepare(page);const transformed=image.getAttribute('data-src');image.removeAttribute('data-src');image.style.backgroundImage='url("'+transformed+'")';
 f.setUser('new-user');await confirmActor(f);f.LibraryHover.prepare(page);assert(image.style.backgroundImage.includes('maxWidth=100'));assert.equal(page._mqCardArtwork.actor.uid,'new-user');f.LibraryHover.stopArtwork(page);assert(image.style.backgroundImage.includes('fillWidth=100'));
});

test('a late callback from a retired account observer cannot clear the replacement observer',async t=>{
 const f=await runtime(t),page=f.document.createElement('section');page.id='moviesPage';page.className='libraryPage';f.document.body.append(page);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 f.w.MutationObserver=class{constructor(fn){this.callback=fn;}observe(){}disconnect(){}};
 f.LibraryHover.prepare(page);const old=page._mqCardArtwork;assert(old);
 f.setUser('next-user');await confirmActor(f);f.LibraryHover.prepare(page);const current=page._mqCardArtwork;assert(current&&current!==old);
 old.observers[0].callback([]);assert.equal(page._mqCardArtwork,current);assert.equal(current.actor.uid,'next-user');
 f.LibraryHover.stopArtwork(page);
});


test('F-14 native library resume bars are named at startup with the look off',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.location.hash='#/movies';w.document.body.insertAdjacentHTML('beforeend','<div class="itemsContainer">'+card('resume','Movie',{progress:40})+'</div>');}});
 const bar=f.document.querySelector('.itemLinearProgress');
 assert.equal(bar.getAttribute('aria-label'),'Playback progress');
 assert.deepEqual(['aria-valuenow','aria-valuemin','aria-valuemax'].map(name=>bar.getAttribute(name)),['40','0','100']);
 assert(bar.querySelector('.MuiLinearProgress-bar'));
});

test('F-14 later native resume bars preserve nodes, native alternatives and card actions',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');host.className='itemsContainer';f.document.body.append(host);await f.flush();
 const observerCount=f.observers.length;
 host.innerHTML=card('resume','Movie',{progress:40})+card('named','Movie',{progress:60})+card('labelled','Movie',{progress:20})+card('tooltip','Movie',{progress:10});
 const bars=[...host.querySelectorAll('.itemLinearProgress')];bars[1].setAttribute('aria-label','Native resume');bars[2].setAttribute('aria-labelledby','native-heading');bars[3].title='Native progress';
 const link=host.querySelector('a.cardImageContainer'),href=link.getAttribute('href');let clicks=0;link.addEventListener('click',event=>{event.preventDefault();clicks++;});
 await f.flush();assert.equal(f.observers.length,observerCount,'card repairs must reuse the existing observer');assert.equal(bars[0].getAttribute('aria-label'),'Playback progress');assert.equal(bars[1].getAttribute('aria-label'),'Native resume');assert(!bars[2].hasAttribute('aria-label'));assert(!bars[3].hasAttribute('aria-label'));
 assert.deepEqual([...host.querySelectorAll('.itemLinearProgress')],bars);assert.equal(host.querySelector('a.cardImageContainer'),link);assert.equal(link.getAttribute('href'),href);link.click();assert.equal(clicks,1);
 bars[0].setAttribute('aria-valuenow','75');bars[0].append(f.document.createElement('span'));await f.flush();assert.equal(bars[0].getAttribute('aria-valuenow'),'75');assert.equal(bars[0].getAttribute('aria-label'),'Playback progress');
 bars[0].title='Native replacement';bars[0].append(f.document.createElement('span'));await f.flush();assert(!bars[0].hasAttribute('aria-label'),'owned label concealed a later native alternative');
});

test('F-14 library progress repair excludes other bars and plugin-owned Home cards',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');host.innerHTML='<div class="mqh-root">'+card('home','Movie',{progress:40})+'</div><span class="itemLinearProgress" role="progressbar"></span>'+card('other','Movie',{progress:20}).replace('role="progressbar"','role="meter"');f.document.body.append(host);await f.flush();
 assert([...host.querySelectorAll('.itemLinearProgress')].every(bar=>!bar.hasAttribute('aria-label')));
});


test('F-14 titled native thumbnails are decorative at startup with the look off',async t=>{
 const f=await runtime(t,{config:{theme:false},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',card('art','Movie',{image:true,title:'Example'}));}});
 assert.equal(f.document.querySelector('.cardContent img').getAttribute('alt'),'');
 assert.equal(f.document.querySelector('.cardText').textContent,'Example');
});

test('F-14 later native thumbnails retain identity, sources, handlers and native alternatives',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');host.className='itemsContainer';f.document.body.append(host);await f.flush();
 host.innerHTML=Array.from({length:5},(_,i)=>card('art'+i,'Movie',{image:true,title:'Example'})).join('');
 const images=[...host.querySelectorAll('img')],source=images[0].getAttribute('src');let clicks=0;images[0].addEventListener('click',()=>clicks++);
 images[1].alt='Native poster';images[2].setAttribute('aria-label','Native image');images[3].setAttribute('aria-labelledby','native-caption');images[4].title='Native tooltip';
 await f.flush();assert.equal(images[0].getAttribute('alt'),'');assert.equal(images[1].alt,'Native poster');assert(images.slice(2).every(image=>!image.hasAttribute('alt')));assert.deepEqual([...host.querySelectorAll('img')],images);assert.equal(images[0].getAttribute('src'),source);images[0].click();assert.equal(clicks,1);
 images[0].alt='Native replacement';host.querySelector('.cardText').textContent='Changed title';await f.flush();assert.equal(images[0].alt,'Native replacement');
});

test('F-14 thumbnail repair preserves image-only cards, hidden captions and image controls',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');
 host.innerHTML=card('untitled','Movie',{image:true})+card('hidden','Movie',{image:true,title:'Hidden'})+card('role','Movie',{image:true,title:'Control'})+card('tab','Movie',{image:true,title:'Control'})+card('link','Movie',{image:true,title:'Control'})+'<div class="mqh-root">'+card('home','Movie',{image:true,title:'Home'})+'</div><img id="unrelated" src="unrelated.jpg">';
 const cards=host.querySelectorAll('.card');cards[1].querySelector('.cardText').hidden=true;cards[2].querySelector('img').setAttribute('role','button');cards[3].querySelector('img').tabIndex=0;
 const link=f.document.createElement('a');link.href='#native';const linked=cards[4].querySelector('img');linked.replaceWith(link);link.append(linked);
 f.document.body.append(host);await f.flush();assert([...host.querySelectorAll('img')].every(image=>!image.hasAttribute('alt')));
});


test('F-14 native artwork recognizes a later visible caption after a blank first line with either look',async t=>{
 for(const theme of [true,false]){
  const markup=card('series','Series',{image:true,title:'Example series'}).replace('<div class="cardText">','<div class="cardText">&nbsp;</div><div class="cardText">');
  const f=await runtime(t,{config:{theme},beforeRun(w){w.document.body.insertAdjacentHTML('beforeend',markup);}}),image=f.document.querySelector('.cardContent img');
  assert.equal(image.getAttribute('alt'),'');assert.deepEqual([...f.document.querySelectorAll('.cardText')].map(n=>n.textContent.trim()),['','Example series']);assert.equal(image.getAttribute('src'),'artwork.jpg');
  const link=f.document.querySelector('.cardOverlayContainer a');assert.equal(link.getAttribute('aria-label'),'Example');let clicks=0;link.addEventListener('click',e=>{e.preventDefault();clicks++;});link.click();assert.equal(clicks,1);
 }
});

test('F-14 native artwork uses late visible captions but never blank or hidden later captions',async t=>{
 const f=await runtime(t),host=f.document.createElement('div');host.innerHTML=card('series','Series',{image:true,title:''});f.document.body.append(host);await f.flush();const image=host.querySelector('img'),first=host.querySelector('.cardText'),count=f.observers.length;
 assert(!image.hasAttribute('alt'));const caption=f.document.createElement('div');caption.className='cardText';caption.hidden=true;caption.textContent='Example series';first.after(caption);await f.flush();assert(!image.hasAttribute('alt'));
 caption.hidden=false;caption.append(f.document.createTextNode(' updated'));await f.flush();assert.equal(image.getAttribute('alt'),'');assert.equal(host.querySelector('img'),image);assert.equal(f.observers.length,count);
});
