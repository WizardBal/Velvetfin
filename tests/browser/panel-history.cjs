'use strict';
// Browser-engine diagnostic for state-only Back and visible panels; not a native-server test.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');const playwright=require('../../tools/test-deps/node_modules/playwright');
const {assetPath}=require('../../tools/test_assets.cjs');
const source=assetPath('velvetfin.js',__filename);
const customizeSource=assetPath('customize.js',__filename);
const browseSource=assetPath('browse.js',__filename);
const legacyHeader='tools/fixtures/jellyfin/header-legacy.html',modernHeader='tools/fixtures/jellyfin/header-modern.html';
const files=[path.relative(root,__filename),'tools/browser/offline_launch.cjs',path.relative(root,source),path.relative(root,customizeSource),'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css','plugin/tools/rig/e2e/playwright.js',legacyHeader,modernHeader,path.relative(root,browseSource),'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.css'];
const fingerprint=()=>JSON.stringify(files.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')]));
const before=fingerprint(),js=fs.readFileSync(path.join(root,files[2]),'utf8'),customizeJs=fs.readFileSync(path.join(root,files[3]),'utf8'),css=fs.readFileSync(path.join(root,files[4]),'utf8')+fs.readFileSync(path.join(root,files[9]),'utf8')+fs.readFileSync(path.join(root,files[10]),'utf8');
const legacy=fs.readFileSync(path.join(root,legacyHeader),'utf8'),modern=fs.readFileSync(path.join(root,modernHeader),'utf8');
const html=`<!doctype html><html class="layout-desktop"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link id="velvetfin-theme" rel="stylesheet"><script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["latestMovies"],"heroSource":"latest"}</script><style>body{margin:0;background:#111;color:white}.hide,[hidden]{display:none!important}.skinHeader{height:64px;position:fixed;top:0;left:0;right:0;z-index:100;background:#333}.page{padding-top:64px;min-height:100vh}${css}</style></head>
<body>${legacy}<div id="indexPage" class="page"><div id="homeTab"></div></div><script>
const movies=Array.from({length:70},(_,i)=>({Id:'movie'+i,Name:'Movie '+i,Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'p'},BackdropImageTags:['b'],UserData:{}}));
window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getUrl:(p,params)=>{const u=new URL('/'+p,location.origin);for(const [k,v] of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},subscribe:()=>()=>{},ajax:async()=>({}),getItem:async()=>movies[0],
getJSON:async raw=>{const u=new URL(raw,location.origin),p=u.pathname;if(p.includes('DisplayPreferences'))return {CustomPrefs:{home:'on',hero:'latest'}};if(p.includes('Velvetfin/Settings'))return {defaultHidden:[]};if(p.includes('UserViews'))return {Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]};if(p.endsWith('/Items')){const start=Number(u.searchParams.get('StartIndex')||0),limit=Number(u.searchParams.get('Limit')||100);return {Items:movies.slice(start,start+limit),TotalRecordCount:movies.length};}return {Items:[],TotalRecordCount:0};}};</script></body></html>`;
async function run(engine,mobile){
 const browser=await playwright[engine].launch({headless:true}),context=await browser.newContext(mobile?{viewport:{width:412,height:915},deviceScaleFactor:2,isMobile:true,hasTouch:true}:{viewport:{width:1280,height:720}});
 try{
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(!route.request().url().startsWith('https://fixture.invalid/web/'))return route.abort();const chunk=/^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(url.pathname);if(chunk)return route.fulfill({status:200,contentType:'application/javascript; charset=utf-8',body:fs.readFileSync(assetPath(chunk[1]+'.js',__filename),'utf8')});return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});});
  await page.goto('https://fixture.invalid/web/index.html#/home');await page.addScriptTag({content:customizeJs});await page.addScriptTag({content:js});
  await page.waitForSelector('.mqh-card .mqh-hit',{state:'attached',timeout:12000});
  await page.evaluate(()=>{
   localStorage.setItem('velvetfin:section:feeds','1');
   localStorage.setItem('marquee:section:feeds','1');
  });
  const mark=await page.evaluate(()=>{window.__vfTestRoot=document.querySelector('#homeTab > .mqh-root');return {url:location.href,accent:document.documentElement.style.getPropertyValue('--mq-accent-rgb')};});
  await page.locator('.mqx-hbtn').first().click();await page.locator('.mqx-panel').waitFor({state:'visible'});
  const feeds=page.locator('.mqx-panel [aria-controls="mqx-sec-feeds"]');
  assert.equal(await feeds.getAttribute('aria-expanded'),'true','the saved Velvetfin section state is read');
  await page.evaluate(()=>{const color=document.querySelector('.mqx-panel input[type=color]');color.value='#123456';color.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.goBack();await page.locator('.mqx-scrim').waitFor({state:'detached'});
  assert(await page.evaluate(old=>location.href===old.url&&document.querySelector('#homeTab > .mqh-root')===window.__vfTestRoot&&document.documentElement.style.getPropertyValue('--mq-accent-rgb')===old.accent,mark));
  await page.evaluate(()=>localStorage.removeItem('velvetfin:section:feeds'));
  await page.locator('.mqx-hbtn').first().click();await page.locator('.mqx-panel').waitFor({state:'visible'});
  // proves: VF-0028, VF-0341
  assert.equal(await feeds.getAttribute('aria-expanded'),'false','the removed section preference stays at its default');
  const sectionKeys=await page.evaluate(()=>[localStorage.getItem('velvetfin:section:feeds'),localStorage.getItem('marquee:section:feeds')]);
  assert.deepEqual(sectionKeys,[null,'1'],'the section preference remains absent and the unrelated old key stays intact');
  await page.locator('.mqx-x').click();await page.waitForFunction(()=>!history.state?.velvetfinPanel);
  await page.locator('.mqx-hbtn').first().click();await page.keyboard.press('Escape');await page.waitForFunction(()=>!history.state?.velvetfinPanel);
  const originalButton=await page.locator('.skinHeader .mqx-hbtn').elementHandle();
  await page.evaluate(()=>{
   sessionStorage.setItem('velvetfin:browse:latestMovies','{"sort":"name"}');
   sessionStorage.setItem('marquee:browse:latestMovies','{"sort":"rating"}');
  });
  await page.locator('.mqh-row-link').first().click();await page.locator('.mqh-browse').waitFor({state:'visible'});
  const sort=page.locator('.mqh-browse [aria-label="Sort"] [aria-checked="true"]');
  assert.equal(await sort.textContent(),'A–Z','the saved Velvetfin Browse preference is read');
  const feed=await page.evaluate(()=>{window.__vfTestFeed=document.querySelector('.mqh-browse');return location.href;});
  // proves: VF-0324
  await page.locator('.skinHeader').evaluate((header,markup)=>{
   header.hidden=true;
   header.insertAdjacentHTML('afterend',markup);
  },modern);
  const visibleButton=page.locator('.MuiAppBar-root .mqx-hbtn');
  await visibleButton.waitFor({state:'visible',timeout:5000});
  assert.equal(await page.locator('.skinHeader[hidden]').count(),1,'the legacy header stays mounted and hidden');
  assert.equal(await page.locator('.mqx-hbtn').count(),1,'the hidden legacy header cannot retain a second button');
  assert(await visibleButton.evaluate((button,original)=>button===original,originalButton),'the visible header keeps the working button');
  // proves: VF-0374
  await visibleButton.scrollIntoViewIfNeeded();
  const box=await visibleButton.boundingBox();
  assert(box,'the first click needs a rendered Customize target');
  const x=box.x+box.width/2,y=box.y+box.height/2;
  if(mobile)await page.touchscreen.tap(x,y);
  else await page.mouse.click(x,y);
  await page.locator('.mqx-panel').waitFor({state:'visible',timeout:5000});
  await page.goBack();await page.locator('.mqx-scrim').waitFor({state:'detached'});
  assert(await page.evaluate(old=>location.href===old&&document.querySelector('.mqh-browse')===window.__vfTestFeed,feed));
  await page.evaluate(()=>sessionStorage.removeItem('velvetfin:browse:latestMovies'));
  await page.reload();await page.addScriptTag({content:js});
  await page.locator('.mqh-browse').waitFor({state:'visible'});
  assert.equal(await sort.textContent(),'Newest','the removed Browse preference stays at its default');
  const browseKeys=await page.evaluate(()=>[sessionStorage.getItem('velvetfin:browse:latestMovies'),sessionStorage.getItem('marquee:browse:latestMovies')]);
  assert.deepEqual(browseKeys,[null,'{"sort":"rating"}'],'the Browse preference remains absent and the unrelated old key stays intact');
  assert.deepEqual(errors,[]);console.log(`PASS ${engine} ${mobile?'mobile':'desktop'}: Back, close, Escape, feed and Customize header handoff`);
 }finally{await context.close();await browser.close();}
}
async function initialAppHistory(){
 const base='http://127.0.0.1:8197', home=base+'/web/#/home', details=base+'/web/#/details';
 const browser=await require('../../plugin/tools/rig/e2e/playwright').launch({base});
 try{
  const page=await browser.newPage();
  await page.raw.route(base+'/web/',route=>route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:'<!doctype html><title>Native history fixture</title>'}));
  assert.equal(page.url,'about:blank');
  await page.navigate(home,{replaceInitial:true});
  await page.raw.goBack();
  assert.equal(page.url,home,'Back from first App entry must not land on the launcher blank page');
  await page.raw.evaluate(()=>{location.hash='/details';});
  await page.raw.waitForURL(details);
  await page.raw.goBack();
  assert.equal(page.url,home,'Back still follows actual app history');
  await page.raw.goForward();
  assert.equal(page.url,details,'Forward still follows actual app history');
  await assert.rejects(page.navigate(home,{replaceInitial:true}),/initial blank document/);
  console.log('PASS chromium initial seeded history and real route Back/Forward');
 }finally{await browser.close();}
}
(async()=>{await initialAppHistory();for(const [engine,mobile] of [['chromium',false],['firefox',false],['webkit',false],['chromium',true]])await run(engine,mobile);if(before!==fingerprint())throw Error('Browser inputs changed during validation');})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
