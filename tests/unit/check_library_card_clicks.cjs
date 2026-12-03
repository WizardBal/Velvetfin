'use strict';
// A click on a library card always opens that title. Uses the card Jellyfin 12.4 really renders, where the
// picture and the link share a class name, the link sits inside the hover overlay, and that overlay's buttons
// stay clickable even while it is hidden. Runs in a real browser, since jsdom has no hit testing, and checks the
// page really opened, not that a click was seen.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const asset=name=>fs.readFileSync(require('../../tools/test_assets.cjs').assetPath(name,__filename),'utf8');
const fixture=require('../../tools/source-fixture.cjs');
const {card,legacyCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');

async function setup(t,type='Movie'){
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:1200,height:900}});
 await page.route('**/*',route=>{
  const url=new URL(route.request().url());
  if(url.origin!=='https://preview.test')return route.abort();
  if(url.pathname==='/web/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body></body></html>'});
  return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>'});
 });
 await page.goto('https://preview.test/web/#/movies');
 for(const css of [fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/card.css'),'utf8'),asset('theme-core.css'),asset('home.css')])await page.addStyleTag({content:css});
 await page.addStyleTag({content:'body{margin:0}#surface{position:relative;height:800px}.itemsContainer{position:relative;height:800px}.fixture{position:absolute;top:120px;left:300px;width:200px}.card{width:200px}'});
 await page.evaluate(()=>{window.ApiClient={serverId:()=>'server',getCurrentUserId:()=>'viewer',getUrl:p=>'https://preview.test/'+p,getItem:async()=>null};});
 await page.addScriptTag({content:asset('preview.js')});
 await page.addScriptTag({content:fixture.injectRuntimeExports(asset('velvetfin.js'),'window.t={Pop,LibraryHover,Prefs,Data,remember};',{truncate:true})});
 await page.evaluate(({html,type})=>{
  const item={Id:'movie',Type:type,Name:'Example',ServerId:'server',Overview:'Description',ImageTags:{Primary:'p'},BackdropImageTags:['b'],UserData:{},RunTimeTicks:100};
  document.body.innerHTML='<main id="surface" class="libraryPage mqh-library-page"><div class="itemsContainer"><div class="fixture">'+html+'</div></div></main>';
  const f=window.t;f.Prefs.values=f.Prefs.blank();f.Prefs.unconfirmed=false;f.Prefs.loadedScope=f.Prefs.themeScope=f.Data.scope();f.Prefs.loadedFor='viewer';
  f.remember(item);f.LibraryHover.capture([item]);f.Pop.attach(document.querySelector('#surface'));
  window.pressed=[];document.addEventListener('click',e=>{const b=e.target.closest('button');if(b)window.pressed.push(b.title);e.target.closest('button')&&e.preventDefault();},true);
 },{html:card('movie',type),type});
 const box=await page.locator('.cardContent .cardImageContainer').boundingBox();
 assert(box&&box.width>100&&box.height>100,'the fixture card has a real size');
 return {page,box,centre:{x:box.x+box.width/2,y:box.y+box.height/2},bottom:{x:box.x+box.width/2,y:box.y+box.height*0.92}};
}
// A real link click navigates just after the release, so give it a moment before reading the address.
const opened=async page=>{await page.waitForFunction(()=>location.hash!=='#/movies',null,{timeout:1000}).catch(()=>{});return page.evaluate(()=>location.hash);};
const under=(page,{x,y})=>page.evaluate(([x,y])=>{const n=document.elementFromPoint(x,y),hit=n&&n.closest('a,button');return hit?(hit.title||hit.tagName):n&&n.tagName;},[x,y]);
const finishOverlayTransition=page=>page.locator('.cardOverlayContainer').evaluate(overlay=>
 Promise.all(overlay.getAnimations().map(animation=>animation.finished.catch(()=>{}))));

test('F-16 library timing counts native nested artwork and waits for each visible card',async t=>{
 const {page}=await setup(t);
 const html=card('ready','Movie',{image:true})+card('pending','Movie',{image:true})+
    legacyCard('legacy','Movie','/artwork.jpg')+card('missing','Movie');
 await page.evaluate(html=>{
  document.querySelector('.itemsContainer').innerHTML=html;
  document.querySelector('[data-id="pending"] img').removeAttribute('src');
  document.querySelector('[data-id="legacy"] .cardContent').style.backgroundImage='url("/artwork.jpg")';
  document.querySelector('[data-id="missing"] .cardContent').remove();
 },html);
 await page.locator('[data-id="ready"] img').evaluate(image=>image.decode());
 const {libraryState}=require('../../tools/real/probe-library.js');
 const incomplete={cards:4,done:2,pending:2,total:4};
 assert.deepEqual(await page.evaluate(libraryState),incomplete,'the decoded art and legacy background are ready');
 await page.locator('[data-id="missing"] .cardOverlayContainer .cardImageContainer').evaluate(link=>{
  link.style.backgroundImage='url("/artwork.jpg")';
 });
 assert.deepEqual(await page.evaluate(libraryState),incomplete,'a painted overlay link cannot fulfill missing card artwork');
 await page.locator('[data-id="pending"] img').evaluate(async image=>{image.src='/artwork.jpg';await image.decode();});
 assert.deepEqual(await page.evaluate(libraryState),{...incomplete,done:3,pending:1});
});

test('F-16 library timing records the route and matching Items on the browser clock',async t=>{
 const {page}=await setup(t);
 const {markLibraryNavigation,libraryTiming,libraryState}=require('../../tools/real/probe-library.js');
 const hash='#/movies?topParentId=current&collectionType=movies';
 const homeObserved=await page.evaluate(()=>{
  window.__lib={lcp:[],navigation:null};
  return performance.now();
 });
 await page.evaluate(markLibraryNavigation,{hash,homeObserved});
 await page.waitForFunction(()=>window.__lib.navigation.routeChanged!==null);
 const sample=await page.evaluate(libraryState,true);
 await page.evaluate(()=>{
  const {dispatched}=window.__lib.navigation;
  const resource=(name,startTime)=>({name,startTime,responseEnd:startTime+5});
  Object.defineProperty(performance,'getEntriesByType',{value:()=>[
   resource('https://preview.test/Items?ParentId=current',dispatched-1),
   resource('https://preview.test/Items?ParentId=other',dispatched+1),
   resource('https://preview.test/Items?ParentId=current&Limit=48',dispatched+2),
   resource('https://external.test/Items?ParentId=current',dispatched+3)
  ]});
 });
 const timing=await page.evaluate(libraryTiming,'current');
 assert.equal(timing.homeObserved,homeObserved);
 assert(timing.dispatched>=homeObserved&&timing.routeChanged>=timing.dispatched);
 assert(sample.observedAt>=timing.routeChanged&&sample.cards===1);
 assert.deepEqual(timing.items.map(({library,limit})=>({library,limit})),[
  {library:false,limit:null},{library:true,limit:'48'}
 ]);
 assert(timing.items.every(entry=>entry.end>entry.start&&entry.start>=timing.dispatched));
});

test('F-16 library timing observes the first native card frame before a delayed driver sample',async t=>{
 const {page}=await setup(t);
 const {markLibraryNavigation,libraryTiming,libraryState}=require('../../tools/real/probe-library.js');
 const hash='#/movies?topParentId=current&collectionType=movies';
 const settled=await page.evaluate(()=>{
  document.querySelector('#surface').id='moviesPage';
  const boundingRect=Element.prototype.getBoundingClientRect;
  window.__cardBoundsReads=0;
  Element.prototype.getBoundingClientRect=function(){
   if(this.matches('#moviesPage .itemsContainer .card'))window.__cardBoundsReads++;
   return boundingRect.call(this);
  };
  window.__lib={lcp:[],navigation:null};
  return performance.now();
 });
 await page.evaluate(markLibraryNavigation,{hash,homeObserved:settled,observeCardForMs:4000});
 await page.waitForFunction(()=>window.__lib.navigation.routeChanged!==null);
 const noise=['hidden','offscreen','transparent','home','other','target'].map(id=>card(id,'Movie'));
 await page.evaluate(([hidden,offscreen,transparent,home,other,target])=>{
  const grid=document.querySelector('#moviesPage .itemsContainer');
  grid.insertAdjacentHTML('beforeend',`<div hidden>${hidden}</div><div style="position:fixed;top:-4000px">${offscreen}</div><div style="position:fixed;top:0;opacity:0">${transparent}</div><div hidden id="target-view">${target}</div>`);
  document.body.insertAdjacentHTML('beforeend',`<div class="mqh-root">${home}</div><main class="libraryPage" id="other-library"><div class="itemsContainer">${other}</div></main>`);
 },noise);
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const empty=await page.evaluate(libraryTiming,'current');
 assert.equal(empty.firstCardDom,null,'old, hidden, offscreen, Home and different library cards cannot mark the target');
 assert.equal(empty.firstCardFrame,null);
 await page.locator('#target-view').evaluate(node=>{node.hidden=false;});
 await page.waitForFunction(()=>window.__lib.navigation.firstCardFrame?.itemId==='target');
 assert.equal(await page.evaluate(()=>window.__cardBoundsReads),0,'the browser frame witness must not force a card geometry read');
 await page.waitForTimeout(60);
 const sample=await page.evaluate(libraryState,true),timing=await page.evaluate(libraryTiming,'current');
 const {firstCardDom:dom,firstCardFrame:frame}=timing;
 assert.equal(dom.itemId,'target');assert.equal(dom.hash,hash);assert.equal(frame.hash,hash);
 assert(timing.dispatched<=timing.routeChanged&&timing.routeChanged<=dom.at&&dom.at<=frame.at);
 assert(frame.box.width>0&&frame.box.height>0);
 assert(sample.cards>0&&sample.observedAt-frame.at>=40,'the browser mark survives an intentionally delayed driver sample');
 assert.equal(await page.evaluate(()=>typeof window.__lib.stopCardObservation),'undefined','the one-shot observer disconnects on the first card');
 await page.locator('#moviesPage .itemsContainer').evaluate((grid,html)=>grid.insertAdjacentHTML('beforeend',html),card('later','Movie'));
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const later=await page.evaluate(libraryTiming,'current');
 assert.deepEqual([later.firstCardDom,later.firstCardFrame],[dom,frame],'additional cards cannot replace the first observation');
 await page.evaluate(markLibraryNavigation,{hash:hash.replace('current','next'),homeObserved:settled,observeCardForMs:4000});
 await page.evaluate(html=>{
  history.replaceState(null,'',location.pathname+'#/movies?topParentId=other');
  document.querySelector('#moviesPage .itemsContainer').insertAdjacentHTML('beforeend',html);
 },card('wrong-hash','Movie'));
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal((await page.evaluate(libraryTiming,'next')).firstCardFrame,null,'the same Movies DOM on a different hash cannot settle navigation');

 const fadeHash=hash.replace('current','fade');
 await page.evaluate(markLibraryNavigation,{hash:fadeHash,homeObserved:settled,observeCardForMs:4000});
 await page.waitForFunction(()=>window.__lib.navigation.routeChanged!==null);
 await page.locator('#moviesPage .itemsContainer').evaluate((grid,html)=>{
  grid.insertAdjacentHTML('beforeend',`<div id="fade-card" style="position:fixed;top:0;opacity:0">${html}</div>`);
 },card('fade','Movie'));
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 assert.equal((await page.evaluate(libraryTiming,'fade')).firstCardFrame,null);
 const revealedAt=await page.locator('#fade-card').evaluate(node=>{
  node.animate([{opacity:0},{opacity:1}],{duration:100,fill:'forwards'});
  return performance.now();
 });
 await page.waitForFunction(()=>window.__lib.navigation.firstCardFrame?.itemId==='fade',{},{timeout:3000});
 const faded=await page.evaluate(libraryTiming,'fade');
 assert(faded.firstCardDom.at<revealedAt&&faded.firstCardFrame.at>=revealedAt,'an opacity-only transition must wake the frame witness');
});

test('F-04 a click while the preview enlarges opens the title, on the card Jellyfin 12.4 really renders',async t=>{
 const {page,centre}=await setup(t);await page.mouse.move(centre.x,centre.y);
 await page.evaluate(()=>{const f=window.t;f.Pop.open(document.querySelector('.card'));if(!f.Pop.node.classList.contains('is-entering'))throw Error('the preview must still be enlarging');});
 await page.mouse.click(centre.x,centre.y);
 assert.equal(await opened(page),'#/details?id=movie&serverId=server','the title opens');
 assert.equal(await page.evaluate(()=>window.t.Pop.node),null,'and the preview has gone');
 assert.deepEqual(await page.evaluate(()=>window.pressed),[],'no hidden button took the click');
});

test('F-04 a click that lands mid-enlarge on a preview button still opens the title',async t=>{
 const {page,centre}=await setup(t);await page.mouse.move(centre.x,centre.y);
 const spot=await page.evaluate(()=>{const f=window.t;f.Pop.open(document.querySelector('.card'));const b=f.Pop.node.querySelector('.mqh-icon--play').getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2};});
 await page.mouse.click(spot.x,spot.y);
 assert.equal(await opened(page),'#/details?id=movie&serverId=server');
});

for(const spot of ['centre','bottom'])test(`F-04 before the preview appears, a click at the ${spot} of a card opens it and presses no hidden button`,async t=>{
 const f=await setup(t);await f.page.mouse.move(f[spot].x,f[spot].y);await f.page.waitForTimeout(80);
 assert.equal(await f.page.evaluate(()=>getComputedStyle(document.querySelector('.cardOverlayContainer')).opacity),'0','the overlay is invisible on a library card');
 assert.equal(await under(f.page,f[spot]),'A','only the link can take the click');
 await f.page.mouse.click(f[spot].x,f[spot].y);
 assert.deepEqual(await f.page.evaluate(()=>window.pressed),[],'an invisible Play or watched button must never fire');
 assert.equal(await opened(f.page),'#/details?id=movie&serverId=server');
});

test('F-04 a press stays on the link, so the overlay does not appear under the mouse',async t=>{
 const {page,centre}=await setup(t);await page.mouse.move(centre.x,centre.y);await page.waitForTimeout(80);
 await page.mouse.down();await page.waitForTimeout(260);
 assert.equal(await under(page,centre),'A','a mouse press focuses the link, which must not wake the buttons');
 assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.cardOverlayContainer')).opacity),'0');
 await page.mouse.up();
 assert.equal(await opened(page),'#/details?id=movie&serverId=server');
});

test('F-04 keyboard focus still shows the overlay with working buttons',async t=>{
 const {page,centre}=await setup(t);
 await page.keyboard.press('Tab');await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement.title),'Play','the real Tab key reaches Play');
 await finishOverlayTransition(page);
 assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.cardOverlayContainer')).opacity),'1');
 assert.equal(await under(page,centre),'Play','a visible button keeps working');
});

test('F-04 a mouse press on a button the keyboard revealed presses that button',async t=>{
 const {page}=await setup(t);await page.keyboard.press('Tab');await page.keyboard.press('Tab');
 assert.equal(await page.evaluate(()=>document.activeElement.title),'Play');await finishOverlayTransition(page);
 const box=await page.locator('button[title="Mark played"]').boundingBox();
 await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
 await page.mouse.down();await page.waitForTimeout(120);await page.mouse.up();
 assert.deepEqual(await page.evaluate(()=>window.pressed),['Mark played'],'the press took focus off the keyboard, but the button stays under the mouse');
 assert.equal(await page.evaluate(()=>location.hash),'#/movies');
});

test('F-04 a card type with a visible overlay keeps its buttons',async t=>{
 const {page,centre}=await setup(t,'BoxSet');await page.mouse.move(centre.x,centre.y);await page.waitForTimeout(80);
 assert.equal(await under(page,centre),'Play');
});

test('F-04 no shipped rule puts a press, hover or focus state inside :has()',()=>{
 // One such rule made the browser recheck the page on every press: 220 ms on every click, on every page.
 for(const name of ['home.css','theme-core.css']){
  const css=asset(name),found=[];
  for(let at=css.indexOf(':has(');at!==-1;at=css.indexOf(':has(',at+1)){
   let depth=0,end=at+4;
   do{if(css[end]==='(')depth++;else if(css[end]===')')depth--;end++;}while(depth);
   const inside=css.slice(at,end);
   if(/:(?:active|hover|focus(?:-visible|-within)?)\b/.test(inside))found.push(inside);
  }
  assert.deepEqual(found,[],name);
 }
});

test('T-PERF-5 selects titles from the visible native Library surface', async t => {
 const {selector} = require('../../tools/real/probe-press.js');
 const browser = await chromium.launch({headless:true});
 t.after(() => browser.close());
 const page = await browser.newPage();
 await page.setContent(`<main class="page libraryPage" id="moviesPage">${card('collection','BoxSet')}${card('current-movie','Movie')}</main>
 <main class="page libraryPage hide" id="cachedMovies">${card('retained-movie','Movie')}</main>
 <main class="page libraryPage" id="showsPage">${card('current-series','Series')}</main>
 <main class="page libraryPage" id="itemDetailPage">${card('related-movie','Movie')}${card('related-show','Series')}</main>
 <main class="page libraryPage" id="videoOsdPage">${card('player-movie','Movie')}</main>
 <main class="page libraryPage" id="indexPage">${card('outside-library','Movie')}</main>`);
 const ids = surface => page.locator(selector(surface)).evaluateAll(cards => cards.map(card => card.dataset.id));
 assert.deepEqual(await ids('library'), ['current-movie']);
 assert.deepEqual(await ids('shows'), ['current-series']);
});

test('T-PERF-5 rejects mismatched title evidence even when every sample claims it opened', () => {
 const {assessLatency}=require('../../tools/real/probe-press.js');
 const cases=Array.from({length:20},(_,sample)=>({surface:'library',cpuThrottle:1,sample,offset:120}));
 const measurement={outcome:'opened',selectedId:'movie',detailsId:'movie',previewMs:80,clickMs:90};
 const rows=override=>cases.map((press,index)=>index===0?{...press,...measurement,...override}:{...press,...measurement});
 assert.equal(assessLatency(rows({}),cases).passed,true);
 assert.equal(assessLatency(rows({detailsId:'other-title'}),cases).passed,false);
 assert.equal(assessLatency(rows({selectedId:null,detailsId:null}),cases).passed,false);
});

test('F-04 latency budget rejects slow, missing and incomplete measurements',()=>{
 const {assessLatency}=require('../../tools/real/probe-press.js');
 const cases=Array.from({length:20},(_,sample)=>({surface:'library',cpuThrottle:1,sample,offset:120}));
 const measurement={outcome:'opened',selectedId:'movie',detailsId:'movie',previewMs:120,clickMs:150};
 const rows=(plan=cases)=>plan.map(press=>({...press,...measurement}));
 assert.equal(assessLatency(rows(),cases).passed,true,'the specified limits pass');
 for(const change of [{previewMs:121},{clickMs:151},{clickMs:null},{outcome:'LOST'},{outcome:'STARTED PLAYING'},{outcome:'opened another title'}]) {
  const bad=rows().map(row=>({...row,...change}));
  assert.equal(assessLatency(bad,cases).passed,false,JSON.stringify(change));
 }
 const wideCases=cases.map(press=>({...press,surface:'wide'}));
 assert.equal(assessLatency(rows(wideCases).map(row=>({...row,outcome:'STARTED PLAYING'})),wideCases).passed,true,'an exploratory wide-card press can play the title');
 const shortCases=cases.slice(1);
 assert.equal(assessLatency(rows(shortCases),shortCases).passed,false,'p95 needs twenty samples');
 const splitCases=cases.map((press,i)=>({...press,cpuThrottle:i<10?1:4}));
 assert.equal(assessLatency(rows(splitCases),splitCases).passed,false,'CPU rates need separate sample sets');
 const throttledCases=cases.map(press=>({...press,cpuThrottle:4}));
 const throttled=rows(throttledCases).map(row=>({...row,previewMs:240,clickMs:300}));
 const report=assessLatency(throttled,throttledCases);
 assert.equal(report.passed,true,'the plan reports throttled timings until device budgets exist');
 assert.equal(report.warnings.length,2,'both over-budget measurements remain visible');
 assert.equal(assessLatency(throttled.map(row=>({...row,clickMs:null})),throttledCases).passed,false,'throttled missing measurements still fail');
});

test('T-PERF-5 requires every planned press at its own offset and CPU rate', () => {
 const { assessLatency } = require('../../tools/real/probe-press.js');
 const cases = [];
 for (const cpuThrottle of [1, 4]) {
  for (let sample = 0; sample < 10; sample++) {
   for (const offset of [120, 420]) {
    cases.push({ surface: 'poster', where: 'top', spot: 'centre', hold: 90, cpuThrottle, sample, offset });
   }
  }
 }
 const rows = cases.map(press => ({
  ...press, outcome: 'opened', selectedId: 'movie', detailsId: 'movie', previewMs: 80, clickMs: 90,
 }));
 assert.equal(assessLatency(rows, cases).passed, true);
 assert.equal(assessLatency(rows.filter(row => row.cpuThrottle === 1), cases).passed, false,
  'a missing throttled group leaves the comparison incomplete');
 const repeatedOffset = rows.map(row => ({ ...row, offset: 120 }));
 assert.equal(assessLatency(repeatedOffset, cases).passed, false,
  'repeating the shorter offset cannot fill the longer-offset slots');
 const extra = { ...rows[0], offset: 180 };
 assert.ok(assessLatency([...rows, extra], cases).errors.includes('unplanned measured interaction'));
 assert.equal(assessLatency(repeatedOffset, cases.map(press => ({ ...press, offset: 120 }))).passed, false,
  'a sweep configured with a duplicate offset cannot create distinct samples');
});

test('F-04 measures only the selected card and waits for its preview',async t=>{
 const {logger}=require('../../tools/real/probe-press.js');
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();
 const start=new Date('2026-01-01T00:00:00Z');
 await page.clock.install({time:start});
 await page.clock.pauseAt(new Date('2026-01-02T00:00:00Z'));
 const cards=card('neighbor','Movie')+card('selected','Movie',{title:'Selected'});
 await page.route('https://timing.test/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html><main>${cards}</main>`}));
 await page.goto('https://timing.test/web/#/movies');
 await page.addStyleTag({path:path.join(root,'tools/fixtures/jellyfin/card.css')});
 await page.addStyleTag({content:'main{display:flex;gap:24px;margin:48px}main .card{width:180px}'});
 await page.evaluate(logger,true);
 const moveTo=async selector=>{
  const box=await page.locator(selector).boundingBox();
  assert.ok(box,'the fixture target is visible');
  await page.mouse.move(box.x+box.width/4,box.y+box.height/3);
 };
 const selected='.card[data-id="selected"]';
 const art=' .cardContent .cardImageContainer';
 const hoverAt=()=>page.evaluate(()=>window.__pc.hoverAt);
 const offset=60;
 const deadline=2500;
 await page.mouse.move(4,4);
 await page.evaluate(({selector,offset})=>{
  const node=window.selectedCard=document.querySelector(selector);
  window.__pc.mark(node,offset);
 },{selector:selected,offset});

 await moveTo('.card[data-id="neighbor"]'+art);
 assert.equal(await hoverAt(),null,'hovering a neighboring card must not start the measurement');
 await page.evaluate(()=>window.selectedCard.replaceWith(window.selectedCard.cloneNode(true)));
 await moveTo(selected+art);
 assert.equal(await hoverAt(),null,'a replacement with the same item ID is a different card');
 await page.mouse.move(4,4);
 await page.evaluate(selector=>document.querySelector(selector).replaceWith(window.selectedCard),selected);
 await moveTo(selected+' .cardText');
 assert.equal(await hoverAt(),null,'a card label cannot start the artwork dwell');
 await moveTo(selected+art);
 assert.equal(typeof await hoverAt(),'number','a trusted pointer enters the selected card artwork');

 await page.evaluate(()=>{
  window.pressReady=null;
  window.__pc.ready.then(ready=>{window.pressReady=ready;});
 });
 const mountPreview=id=>page.evaluate(id=>{
  const preview=document.createElement('div');
  preview.className='mqh-pop';
  preview.dataset.id=id;
  preview.style='position:fixed;left:900px;top:40px;width:80px;height:80px;pointer-events:none';
  document.body.append(preview);
 },id);
 const pressReady=()=>page.evaluate(()=>window.pressReady);
 await mountPreview('neighbor');
 await page.clock.runFor(deadline-2*offset);
 assert.deepEqual(await page.evaluate(()=>[window.__pc.visibleAt,window.pressReady]),[null,null],'an unrelated popup is ignored');
 await mountPreview('selected');
 await page.clock.runFor(32);
 assert.equal(typeof await page.evaluate(()=>window.__pc.visibleAt),'number');
 assert.equal(await pressReady(),null,'the press waits for the offset after the matching popup becomes visible');
 await page.clock.runFor(offset);
 assert.equal(await pressReady(),true,'the visible matching popup releases the press');
});

test('T-PERF-5 starts the press offset at the first frame with visible artwork',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.clock.install({time:new Date('2026-01-01T00:00:00Z')});
 await page.clock.pauseAt(new Date('2026-01-02T00:00:00Z'));
 await page.setContent(`<main>${card('selected','Movie')}</main>`);
 await page.addStyleTag({path:path.join(root,'tools/fixtures/jellyfin/card.css')});
 await page.addStyleTag({content:'main .card{width:180px}'});
 await page.evaluate(require('../../tools/real/probe-press.js').logger,true);
 const offset=120;
 await page.evaluate(offset=>{
  window.__pc.mark(document.querySelector('.card'),offset);
  window.pressReady=null;
  window.__pc.ready.then(ready=>{window.pressReady={ready,at:performance.now()};});
 },offset);
 const art=await page.locator('.cardContent .cardImageContainer').boundingBox();
 assert(art && art.width>0 && art.height>0);
 await page.mouse.move(art.x+art.width/3,art.y+art.height/3);
 assert.equal(typeof await page.evaluate(()=>window.__pc.hoverAt),'number');
 await page.evaluate(()=>{
  const holder=document.createElement('section');
  holder.id='preview-visibility';
  holder.style.opacity='0';
  document.body.append(holder);
  holder.innerHTML='<div class="mqh-pop" data-id="selected" style="position:fixed;left:calc(100vw + 10px);top:40px;width:80px;height:80px"></div>';
 });
 const measurement=()=>page.evaluate(()=>({visibleAt:window.__pc.visibleAt,press:window.pressReady}));
 await page.clock.runFor(700);
 assert.deepEqual(await measurement(),{visibleAt:null,press:null},'an opacity-zero ancestor keeps the preview invisible');
 await page.evaluate(()=>{document.getElementById('preview-visibility').style.opacity='1';});
 await page.clock.runFor(64);
 assert.deepEqual(await measurement(),{visibleAt:null,press:null},'a drawn preview outside the viewport is invisible');
 await page.evaluate(()=>{document.querySelector('#preview-visibility .mqh-pop').style.left='500px';});
 await page.clock.runFor(32);
 const visible=await measurement();
 assert.equal(typeof visible.visibleAt,'number');
 assert.equal(visible.press,null,'insertion does not start the press offset');
 await page.clock.runFor(offset);
 assert.deepEqual((await measurement()).press,{ready:true,at:visible.visibleAt+offset});
});

for(const routeMethod of ['hash','pushState','replaceState']) test('F-04 real mouse timing detects delayed preview and '+routeMethod+' navigation',async t=>{
 // This tests the measurement itself. Product timings come from the real-server probe.
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.route('https://timing.test/**',route=>route.fulfill({contentType:'text/html',body:`<!doctype html>${card('test','Movie')}`}));
 await page.goto('https://timing.test/web/#/movies');
 await page.addStyleTag({path:path.join(root,'tools/fixtures/jellyfin/card.css')});
 await page.addStyleTag({content:'.card{width:200px}'});
 await page.evaluate(require('../../tools/real/probe-press.js').logger,true);
 await page.evaluate(method=>{
  const target=document.querySelector('.card');
  target.addEventListener('click',event=>{event.preventDefault();setTimeout(()=>{if(method==='hash')location.hash='/details?id=test';else history[method](null,'','#/details?id=test');},220);});
  window.__pc.mark(target,-60);
 },routeMethod);
 await page.mouse.move(80,80);
 await page.waitForTimeout(720);
 await page.evaluate(()=>{const node=document.createElement('div');node.className='mqh-pop';node.dataset.id='test';node.style='position:absolute;left:500px;top:0;width:200px;height:100px';document.body.append(node);});
 await page.waitForFunction(()=>window.__pc.visibleAt!==null);
 await page.mouse.click(80,80);
 await page.waitForFunction(()=>window.__pc.navigationAt!==null,null,{timeout:1500});
 const result=await page.evaluate(()=>({preview:window.__pc.visibleAt-window.__pc.hoverAt-480,click:window.__pc.navigationAt-window.__pc.releaseAt}));
 assert(result.preview>=200,'late preview must not report zero');
 assert(result.click>=200,'delayed navigation must not report zero');
});
