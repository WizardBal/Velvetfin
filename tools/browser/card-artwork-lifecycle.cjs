/* L-10 image requests in real browsers: detached cards make none, and Velvetfin adds at most one per new source. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');require('./offline_launch.cjs');
const playwright=require('../test-deps/node_modules/playwright'),assets=require('../test_assets.cjs');
const previewSource=fs.readFileSync(assets.assetPath('preview.js',__filename),'utf8');
const source=require('../source-fixture.cjs').injectRuntimeExports(fs.readFileSync(assets.assetPath('velvetfin.js',__filename),'utf8'),'window.artworkReview={LibraryHover,Prefs};',{truncate:true});
async function run(engine){
 const cases=[];
 for(const kind of ['native-lazy','native-eager-detached']){
  // Closing the browser avoids removing a live Firefox context during teardown.
  const browser=await playwright[engine].launch({headless:true}),requests=[];let phase='first-display';
  try{
   const page=await browser.newPage();
   await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!=='https://artwork.test')return route.abort();if(u.pathname==='/web/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><script id="velvetfin-config" type="application/json">{"theme":true,"home":false}</script></head><body></body></html>'});requests.push({phase,path:u.pathname+u.search});return route.fulfill({contentType:'image/svg+xml',headers:{'Cache-Control':'no-store'},body:'<svg xmlns="http://www.w3.org/2000/svg" width="150" height="225"><rect width="150" height="225" fill="blue"/></svg>'});});
   await page.goto('https://artwork.test/web/#/movies?topParentId=movies&mqClassic=1');
   await page.evaluate(()=>{window.ApiClient={serverId:()=> 'server',getCurrentUserId:()=> 'viewer',getUrl:p=>'https://artwork.test/'+p,getJSON:async url=>url.includes('DisplayPreferences/')?{CustomPrefs:{theme:'on'}}:{defaultHidden:[]}};});
   await page.addScriptTag({content:previewSource});await page.addScriptTag({content:source});await page.evaluate(()=>window.artworkReview.Prefs.load());
   await page.evaluate(kind=>{const page=document.createElement('section');page.id='moviesPage';page.className='libraryPage';document.body.append(page);const card=document.createElement('div');card.className='card';card.dataset.type='Movie';card.innerHTML='<div class="cardContent"><div class="cardImageContainer"><img width="150" height="225"></div></div>';const image=card.querySelector('img');image.loading=kind==='native-lazy'?'lazy':'eager';image.src='/Items/first/Images/Primary?fillWidth=300';window.lifecycle={page,card,image};},kind);
   if(kind==='native-eager-detached')await page.waitForFunction(()=>window.lifecycle.image.complete&&window.lifecycle.image.naturalWidth>0,null,{timeout:10000});
   await page.evaluate(()=>{const f=window.lifecycle;f.page.append(f.card);window.artworkReview.LibraryHover.prepare(f.page);});
   const loaded=async()=>{await page.waitForFunction(()=>{const image=window.lifecycle.image;return image.complete&&image.naturalWidth>0&&image.currentSrc.includes('maxWidth=');},null,{timeout:10000});await page.waitForLoadState('networkidle');};
   await loaded();const first=requests.length;
   // Native code that assigns an eager source before inserting the card has already
   // started that request before Velvetfin can see the image. Velvetfin adds only its rewrite.
   const origin=row=>/maxWidth=/.test(row.path)?'velvetfin':'native';
   assert.deepEqual(requests.map(origin),kind==='native-eager-detached'?['native','velvetfin']:['velvetfin'],'first display adds exactly one uncropped request');
   phase='detached-rerender';const beforeDetach=requests.length;const retained=await page.evaluate(()=>{const f=window.lifecycle;f.image.loading='eager';const source=f.image.getAttribute('src');f.card.remove();return source;});
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.waitForLoadState('networkidle');assert.equal(requests.length-beforeDetach,0,'detached rerender makes zero image requests');assert.equal(await page.evaluate(()=>window.lifecycle.image.getAttribute('src')),retained);
   phase='different-item-reuse';const beforeReuse=requests.length;
   await page.evaluate(()=>{const f=window.lifecycle;f.image.src='/Items/different/Images/Primary?fillWidth=450';});
   // Native eager ownership is deliberate: count its real detached request too.
   await page.waitForFunction(()=>window.lifecycle.image.complete&&window.lifecycle.image.naturalWidth>0,null,{timeout:10000});await page.waitForLoadState('networkidle');
   await page.evaluate(()=>window.lifecycle.page.append(window.lifecycle.card));await loaded();
   assert.equal(await page.evaluate(()=>window.lifecycle.card.querySelector('img')===window.lifecycle.image),true,'native image object is reused');
   assert((await page.evaluate(()=>window.lifecycle.image.currentSrc)).includes('/Items/different/Images/Primary?maxWidth=450'),'reused image shows intended uncropped NEW item');
   assert.deepEqual(requests.slice(beforeReuse).map(origin),['native','velvetfin'],'different-item reuse: the native request, then exactly one rewrite');
   cases.push({kind,passed:true,firstDisplayRequests:first,detachedRequests:0,reuseRequests:requests.length-beforeReuse,requests});
  }catch(error){cases.push({kind,passed:false,error:String(error.message||error),requests});}
  finally{await browser.close();}
 }
 return {engine,passed:cases.every(row=>row.passed),cases};
}
(async()=>{const report=[];for(const engine of (process.env.VELVETFIN_ARTWORK_ENGINES||'chromium,firefox,webkit').split(',')){assert(['chromium','firefox','webkit'].includes(engine));report.push(await run(engine));}console.log(JSON.stringify(report,null,2));if(!report.every(row=>row.passed))process.exitCode=1;})().catch(error=>{console.error(error);process.exitCode=1;});
