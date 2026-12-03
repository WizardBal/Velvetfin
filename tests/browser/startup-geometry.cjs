/* Real-browser regression for cold-home margin collapse and late hero artwork. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),assets=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const engine=process.argv[2]||'chromium',engines=require('../../tools/test-deps/node_modules/playwright');
const {assetPath}=require('../../tools/test_assets.cjs');
const {injectRuntimeExports}=require('../../tools/source-fixture.cjs');

async function logoShadowRoots(cdp){
 const {root}=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
 const logos=[];
 function visit(node){
  const attributes=node.attributes||[];
  const index=attributes.indexOf('class');
  if(node.nodeName==='IMG'&&index>=0&&attributes[index+1].split(/\s+/).includes('mqh-title-logo')) logos.push(node);
  for(const child of node.children||[])visit(child);
 }
 visit(root);
 assert.equal(logos.length,1,'fixture measures a single production Featured logo');
 return logos[0].shadowRoots?.length||0;
}

// proves: VF-0458
async function verifyFeaturedStartup(page, episodes, images){
 const sources=()=>page.locator('.mqh-slide').evaluateAll(slides=>slides.map(slide=>({
  art:!!slide.querySelector('.mqh-slide-art img[src]'),
  logo:!!slide.querySelector('.mqh-title-logo[src]'),
  sizes:!!slide.querySelector('source[srcset]')
 })));
 const waitForEpisode=async index=>{
  try{await page.waitForFunction(i=>
   document.querySelector(`.mqh-slide[data-id="cold-${i}"] .mqh-btn--play`)?.getAttribute('data-id')===`episode-cold-${i}`,index,{timeout:5000});}
  catch(error){throw new Error('Featured episode did not reach its play control: '+JSON.stringify({index,episodes,
   controls:await page.locator('.mqh-slide .mqh-btn--play').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('data-id')))}),{cause:error});}
 };
 await page.evaluate(async()=>{
  const client=window.ApiClient;
  client.getUrl=(route,params)=>{const url=new URL(route,location.origin+'/');url.search=new URLSearchParams(params||{});return url.href;};
  client.getJSON=async url=>(await fetch(url)).json();
  await window.review.Prefs.load(true);
  window.testHero.render(Array.from({length:6},(_,i)=>({Id:'cold-'+i,Name:'Fixture series '+i,Type:'Series',
   BackdropImageTags:['backdrop'],ImageTags:{Primary:'poster',Logo:'logo'},UserData:{IsFavorite:false,Played:false,PlaybackPositionTicks:0},ProductionYear:2026})));
 });
 await waitForEpisode(1);
 const active={art:true,logo:true,sizes:true},cold={art:false,logo:false,sizes:false};
 assert.equal(await page.locator('.mqh-dot').count(),6,'every Featured title has a navigation control');
 assert.deepEqual(await sources(),[active,active,cold,cold,cold,cold],'first paint warms only the active and next artwork');
 const expected=indices=>indices.map(i=>({id:'cold-'+i,actor:'viewer'}));
 assert.deepEqual(episodes.slice().sort((a,b)=>a.id.localeCompare(b.id)),expected([0,1]),'first paint requests only the active and next episodes');
 await page.locator('.mqh-dot').nth(2).click();
 await waitForEpisode(3);
 assert.deepEqual(await sources(),[active,active,active,active,cold,cold],'later selections warm the chosen and following artwork');
 assert.deepEqual(episodes.slice().sort((a,b)=>a.id.localeCompare(b.id)),expected([0,1,2,3]));
 await page.evaluate(async()=>{
  window.ApiClient.getCurrentUserId=()=> 'other-viewer';
  const hero=window.testHero;
  hero.go(4);
  hero.stage.children[4]._warm();
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 });
 assert.deepEqual(await sources(),[active,active,active,active,cold,cold],'an obsolete carousel cannot assign deferred artwork sources');
 assert.deepEqual(episodes.slice().sort((a,b)=>a.id.localeCompare(b.id)),expected([0,1,2,3]),'an obsolete carousel cannot start episode requests');
 assert(images.includes('cold-0')&&images.every(id=>/^cold-[0-3]$/.test(id)),'only warmed titles can request image bytes');
}

async function main(){
 const browser=await engines[engine].launch({headless:true});
 const results=[];
 try{for(const width of [1366,768,375]){
  const context=await browser.newContext({viewport:{width,height:768}}),page=await context.newPage();
  let deliverLogo;const logoRequested=new Promise(resolve=>deliverLogo=resolve);let releaseLogo;const logoReady=new Promise(resolve=>releaseLogo=resolve);
  const runtime=fs.readFileSync(assetPath('velvetfin.js',__filename),'utf8');
  const source=injectRuntimeExports(runtime, 'window.review={Hero,Home,Prefs,CFG,el,skeletonRow};', {truncate:true});
  const errors=[],episodes=[],images=[];page.on('pageerror',error=>errors.push(String(error)));
  await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.pathname==='/home.css')return route.fulfill({contentType:'text/css',body:fs.readFileSync(process.env.VELVETFIN_GEOMETRY_CSS||assetPath('home.css',__filename),'utf8')});if(url.pathname==='/velvetfin.js')return route.fulfill({contentType:'text/javascript',body:source});if(url.pathname.includes('/Logo')){deliverLogo();await logoReady;return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="720" height="240"><rect width="720" height="240" fill="white"/></svg>'});}if(url.pathname.includes('/Images/'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="450"><rect width="800" height="450" fill="#263448"/></svg>'});if(url.pathname!=='/')return route.fulfill({status:404,body:''});return route.fulfill({contentType:'text/html',body:'<!doctype html><html class="layout-desktop"><head><style>:root{--mq-bg-rgb:11 12 15;--mq-raised-rgb:30 32 36;--mq-text-rgb:245 245 247;--mq-dim-rgb:180 180 190;--mq-accent-rgb:255 0 100;--mq-font:Arial}body{margin:0}#indexPage{margin-top:48px}.sections{height:350px}*,*::before,*::after{box-sizing:border-box}</style><link rel="stylesheet" href="/home.css"><script id="velvetfin-config" type="application/json">{"home":false,"theme":true,"heroSeconds":0}</script></head><body><main id="indexPage" class="page"><div id="homeTab"><div class="sections">Native home</div></div></main><script>window.ApiClient={serverId:()=>"server",getCurrentUserId:()=>"viewer",getUrl:p=>"https://geometry.test/"+p};</script><script src="/velvetfin.js"></script></body></html>'});});
  await page.goto('https://geometry.test/');
  const nativeTop=await page.locator('#homeTab').evaluate(n=>n.getBoundingClientRect().top);
  await page.evaluate(()=>{
   const {Hero,Home,Prefs,el,skeletonRow}=window.review;
   Prefs.values=Prefs.blank();
   const startRender=Home.startRender;
   Home.startRender=async()=>{};
   let root;
   try { root=Home.mount(document.getElementById('homeTab')); }
   finally { Home.startRender=startRender; }
   const hero=new Hero(root);
   const rows=el('div',{class:'mqh-rows'},skeletonRow('continue','landscape'),el('div',{class:'mqh-slot'}),skeletonRow('latestMovies','landscape'));
   root.append(hero.node,rows);
   window.testHero=hero;
  });
  const mountedTop=await page.locator('#homeTab').evaluate(n=>n.getBoundingClientRect().top);
  const rowBefore=await page.locator('.mqh-rows').evaluate(n=>n.getBoundingClientRect().top);
  await page.evaluate(()=>document.querySelector('.mqh-row').remove());
  const rowAfter=await page.locator('.mqh-rows').evaluate(n=>n.getBoundingClientRect().top);
  await page.evaluate(()=>{
   const title={Type:'Movie',BackdropImageTags:['art'],Overview:'A short overview.',ProductionYear:2026};
   window.testHero.render([{...title,Id:'first',Name:'First title'},{...title,Id:'second',Name:'Second title'},
    {...title,Id:'logo',Name:'Delayed title',ImageTags:{Logo:'logo'}}]);
  });
  const logo=page.locator('.mqh-title-logo');
  assert(await logo.getAttribute('data-mqh-src'),`${width}px the logo for an unselected slide remains deferred`);
  assert.equal(await logo.getAttribute('src'),null,`${width}px the deferred logo has no request yet`);
  await logo.evaluate(node=>node.getBoundingClientRect());
  const cdp=engine==='chromium'?await context.newCDPSession(page):null;
  if(cdp)assert.equal(await logoShadowRoots(cdp),0,`${width}px a deferred logo must not create a broken-image shadow root`);
  assert.equal(await logo.getAttribute('alt'),'',`${width}px the unloaded image is decorative`);
  await page.evaluate(()=>window.testHero.go(2));
  await logoRequested;
  if(width>=700)assert.equal(await page.getByRole('heading',{name:'Delayed title'}).count(),1,`${width}px the pending slide has a named heading`);
  const rect=()=>page.locator('.mqh-slide.is-active .mqh-slide-body').evaluate(n=>({top:n.getBoundingClientRect().top,height:n.getBoundingClientRect().height}));
  const before=await rect();releaseLogo();await page.waitForFunction(()=>{const image=document.querySelector('.mqh-title-logo');return image.complete&&image.naturalWidth>0;});
  assert.equal(await logo.getAttribute('alt'),'Delayed title',`${width}px the decoded logo has its title as alt text`);
  if(cdp){
   assert.equal(await logoShadowRoots(cdp),0,`${width}px the decoded logo has no retained broken-image shadow root`);
   await cdp.detach();
  }
  const loaded=await rect();
  if(width>=700){
   const layout=await page.locator('.mqh-slide.is-active .mqh-slide-body').evaluate(body=>{
    const title=body.querySelector('.mqh-title'),logo=body.querySelector('.mqh-title-logo'),meta=body.querySelector('.mqh-meta');
    const read=(inline,block)=>[getComputedStyle(title)['min'+block],getComputedStyle(logo)['max'+inline],
     getComputedStyle(logo)['max'+block],getComputedStyle(meta)['max'+inline]];
    const horizontal=read('Width','Height');
    body.style.writingMode='vertical-rl';
    const vertical=read('Height','Width');
    body.style.removeProperty('writing-mode');
    return {horizontal,vertical};
   });
   assert(parseFloat(layout.horizontal[0])>0,`${width}px title reserves space before logo load`);
   assert.deepEqual(layout.vertical,layout.horizontal,`${width}px title, logo and metadata limits follow the writing mode`);
  }
  await page.route(url=>url.pathname.endsWith('/broken/Images/Logo'),route=>route.fulfill({status:404,body:''}));
  await page.evaluate(()=>window.testHero.render([{Id:'broken',Name:'Delayed title',Type:'Movie',ImageTags:{Logo:'logo'},BackdropImageTags:['art'],Overview:'A short overview.',ProductionYear:2026}]));
  const fallbackTitle=page.locator('.mqh-title-text');
  await fallbackTitle.waitFor({state:width<=699?'attached':'visible'});
  assert.equal(await fallbackTitle.textContent(),'Delayed title');
  const fallback=await rect();
  if(width===1366){
   await context.route(url=>url.pathname.startsWith('/Items/cold-'),route=>{
    images.push(new URL(route.request().url()).pathname.split('/')[2]);
    return route.fallback();
   });
   await context.route(url=>/^\/(?:Shows\/NextUp|DisplayPreferences\/velvetfin|Velvetfin\/Settings|UserViews)$/.test(url.pathname),route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/DisplayPreferences/velvetfin')return route.fulfill({json:{CustomPrefs:{}}});
    if(url.pathname==='/Velvetfin/Settings')return route.fulfill({json:{defaultHidden:[]}});
    if(url.pathname==='/UserViews')return route.fulfill({json:{Items:[{Id:'visible',CollectionType:'tvshows'}]}});
    const id=url.searchParams.get('SeriesId');
    episodes.push({id,actor:url.searchParams.get('userId')});
    return route.fulfill({json:{Items:[{Id:'episode-'+id,SeriesId:id,Name:'First episode',Type:'Episode',ParentIndexNumber:1,IndexNumber:1,
     UserData:{IsFavorite:false,Played:false,PlaybackPositionTicks:0}}]}});
   });
   await verifyFeaturedStartup(page,episodes,images);
  }
  const result={width,nativeTop,mountedTop,rowBefore,rowAfter,before,loaded,fallback,errors};results.push(result);await context.close();
 }
 const failures=[];for(const r of results){if(Math.abs(r.nativeTop-r.mountedTop)>.01)failures.push(r.width+': homeTab moved during takeover');if(Math.abs(r.rowBefore-r.rowAfter)>.01)failures.push(r.width+': rows moved when an empty first row was removed');for(const state of ['loaded','fallback'])if(Math.abs(r.before.top-r[state].top)>.01||Math.abs(r.before.height-r[state].height)>.01)failures.push(r.width+': hero body moved at '+state);assert.deepEqual(r.errors,[]);}
 assert.deepEqual(failures,[]);console.log('PASS startup geometry '+engine);
 }finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
