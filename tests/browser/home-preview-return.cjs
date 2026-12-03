'use strict';
// Browser-level F-03 regression: a Jellyfin-style viewshow sequence with real input.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright=require('../../tools/test-deps/node_modules/playwright');
const assets=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const {assetPath}=require('../../tools/test_assets.cjs');
const {injectRuntimeExports}=require('../../tools/source-fixture.cjs');
const source=injectRuntimeExports(fs.readFileSync(assetPath('velvetfin.js',__filename),'utf8'), 'window.testVelvetfin={Home,Pop,Browse};\n');
const css=fs.readFileSync(assetPath('home.css',__filename),'utf8');
const html=`<!doctype html><html class="layout-desktop"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<link id="velvetfin-theme" rel="stylesheet"><script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["latestMovies"],"heroSource":"latest"}</script>
<style>body{margin:0;background:#111;color:white}.hide,[hidden]{display:none!important}.page{min-height:100vh}.skinHeader{height:48px} ${css} .mqh-hero{height:160px!important}</style></head>
<body><header class="skinHeader"><button class="headerUserButton">User</button></header><div id="indexPage" class="page"><div id="homeTab"></div></div>
<script>const movie={Id:'movie1',Name:'Test movie',Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'test'},BackdropImageTags:['test'],UserData:{}};
const movies=Array.from({length:6},(_,i)=>({...movie,Id:'movie'+i,Name:'Test movie '+i}));
window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getUrl:(p)=>'/fixture/'+p,
 getJSON:async u=>u.includes('DisplayPreferences')?{CustomPrefs:{home:'on',hero:'latest'}}:u.includes('Velvetfin/Settings')?{defaultHidden:[]}:u.includes('UserViews')?{Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]}:{Items:movies,TotalRecordCount:movies.length},
 ajax:async()=>({}),getItem:async()=>movie};</script></body></html>`;

async function exercise(browserName,mobile,engines=playwright){
 const browser=await engines[browserName].launch({headless:true});
 try{
  const context=await browser.newContext(mobile?{viewport:{width:412,height:915},deviceScaleFactor:2.625,isMobile:true,hasTouch:true}:{viewport:{width:1280,height:720}});
  const page=await context.newPage();
  page.on('pageerror',error=>console.error('Fixture page error:',error.message));
  await page.route('**/*',route=>route.request().url().startsWith('https://fixture.invalid/web/')?route.fulfill({status:200,contentType:'text/html',body:html}):route.abort());
  await page.goto('https://fixture.invalid/web/index.html#/home');await page.addScriptTag({content:fs.readFileSync(assetPath('preview.js',__filename),'utf8')});await page.addScriptTag({content:fs.readFileSync(assetPath('browse.js',__filename),'utf8')});await page.addScriptTag({content:source});
  try{await page.waitForSelector('.mqh-root .mqh-card[data-id]',{state:'attached',timeout:10000});}
  catch(error){console.error('Fixture status:',await page.evaluate(()=>({html:document.querySelector('#homeTab').innerHTML.slice(0,2000),home:document.documentElement.className,client:!!window.ApiClient,testing:!!window.testVelvetfin})));throw error;}
  for(const surface of ['home','feed']){
   if(surface==='feed'){
    await page.evaluate(()=>{window.testVelvetfin.Pop.cancel();window.testVelvetfin.Pop.close(true);window.testVelvetfin.Browse.open('latestMovies');});
    await page.waitForSelector('.mqh-browse .mqh-card[data-id]',{state:'attached'});
   }
   await page.evaluate(()=>{
    const home=document.querySelector('#indexPage'),detail=document.createElement('section'),returnHash=location.hash;
    detail.id='itemDetailPage';detail.className='page';document.body.append(detail);
    home.classList.add('hide');location.hash='#/details?id=movie1';detail.dispatchEvent(new Event('viewshow',{bubbles:true}));
    if(window.testVelvetfin.Pop.root!==null)throw Error('Details did not detach preview');
    detail.classList.add('hide');home.classList.remove('hide');location.hash=returnHash;home.dispatchEvent(new Event('viewshow',{bubbles:true}));
   });
   await page.waitForFunction(()=>window.testVelvetfin.Pop.root===document.querySelector('.mqh-root'));
   // Slow native Details work can finish after Back has already shown Home.
   // Its still-connected page has not received hide yet, so route ownership matters.
   await page.evaluate(()=>{
    const detail=[...document.querySelectorAll('#itemDetailPage')].at(-1);
    detail.classList.remove('hide');detail.dispatchEvent(new Event('viewshow',{bubbles:true}));detail.classList.add('hide');
   });
   const selector=surface==='home'?'.mqh-rows .mqh-card[data-id]:not(.mqh-card--library)':'.mqh-browse .mqh-card[data-id]';
   const art=page.locator(selector).first().locator('.mqh-art');await art.scrollIntoViewIfNeeded();await page.waitForTimeout(200);
   if(mobile)await art.tap();else {await page.mouse.move(0,0);await art.hover();}
   await page.waitForSelector('.mqh-pop:not(.is-leaving)',{state:'visible',timeout:5000});
   assert.equal(await page.evaluate(()=>!!window.testVelvetfin.Pop.node),true);
   console.log(`PASS ${browserName} ${mobile?'touch':'mouse'}: returned ${surface} preview opens`);
  }
 }finally{await browser.close();}
}
if(require.main===module)(async()=>{
 let failed=false;
 for(const [name,mobile] of [['chromium',false],['firefox',false],['webkit',false],['chromium',true]]){
  try{await exercise(name,mobile);}catch(error){failed=true;console.error(`FAIL ${name} ${mobile?'touch':'mouse'}: ${error.message}`);}
 }
 if(failed)process.exitCode=1;
})().catch(error=>{console.error(error);process.exitCode=1;});
module.exports={exercise};
