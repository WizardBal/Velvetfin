/* Fresh browser counterexamples for the document-start observer. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {playwright}=require('./playwright');
const {injectRuntimeExports}=require('../../../../tools/source-fixture.cjs');
const probe=require('./j01-observer');
const look={'--mq-bg-rgb':'11 12 15','--mq-accent-rgb':'229 9 20','--mq-play-bg-rgb':'245 245 247','--mq-radius':'14px','--mq-blur':'24px'};
const actor='0123456789abcdef0123456789abcdef';
async function run(){
 const source=fs.readFileSync(path.join(require('./playwright').ROOT,process.env.VELVETFIN_MUTATION_BUNDLE_DIR?'.test-results/playwright-browsers/mutation-pristine/velvetfin.js':'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js'));
 const browser=await playwright.chromium.launch({headless:true});
 // Expose the existing loader only inside this test. Its query construction,
 // request path and observer are production code; visibility is an unfiltered
 // Jellyfin fixture so unrelated preference loading cannot mask the queries.
 async function productionQueries(bundle){
  const context=await browser.newContext();try{
   const page=await context.newPage(),requests=[];
   await page.route('**/*',route=>route.fulfill({status:200,contentType:route.request().resourceType()==='document'?'text/html':'application/json',body:route.request().resourceType()==='document'?'<html><body></body></html>':'{"Items":[]}'}));
   page.on('request',r=>requests.push({method:r.method(),url:r.url()}));
   await page.goto('http://j01.invalid/');
   await page.evaluate(uid=>{window.ApiClient={getCurrentUserId:()=>uid,serverId:()=> 'server-1',getUrl:(path,params)=>{const url=new URL('/'+path,location.origin);for(const [key,value] of Object.entries(params||{}))url.searchParams.set(key,String(value));return url.href;},getJSON:url=>fetch(url).then(r=>r.json())};},actor);
   await page.addScriptTag({content:injectRuntimeExports(bundle,'    window.__j01Loader = { Data, Visibility };\n')});
   await page.evaluate(async()=>{const {Data,Visibility}=window.__j01Loader;Visibility.ready=async()=>{};Visibility.settingsKnown=()=>true;Visibility.hidden=()=>[];await Data.hero('auto');});
   return requests;
  }finally{await context.close();}
 }
 async function sample({wrongLook=false,duplicates=false,wrongActor=false,late=false}={}){
  const context=await browser.newContext();try{
   await context.addInitScript(probe.install);const page=await context.newPage();
   const css=Object.entries(look).map(([k,v])=>`${k}:${wrongLook&&k==='--mq-accent-rgb'?'1 2 3':v}`).join(';');
   const pixel='data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
   const html=`<style>:root{${css}}img{width:50px;height:50px}</style><script>window.ApiClient={getCurrentUserId:()=>${JSON.stringify(wrongActor?'ffffffffffffffffffffffffffffffff':actor)}};addEventListener('DOMContentLoaded',()=>{const root=document.createElement('div');root.className='mqh-root';root.innerHTML='<div class="mqh-hero"><div class="mqh-slide is-active"><div class="mqh-slide-art"><img src="${pixel}"></div></div></div><div class="mqh-row"><div class="mqh-card" data-id="x"><img src="${pixel}"></div></div>';document.body.append(root);${duplicates?"const duplicate=document.createElement('div');duplicate.className='mqh-hero';root.append(duplicate);duplicate.remove();":''}${late?"setTimeout(()=>document.documentElement.style.setProperty('--mq-accent-rgb','1 2 3'),500);":''}${wrongLook?"setTimeout(()=>document.documentElement.style.setProperty('--mq-accent-rgb','229 9 20'),500);":''}});</script>`;
   await page.goto('data:text/html,'+encodeURIComponent(html));await page.waitForFunction(()=>window.__vfJ01?.firstHero&&window.__vfJ01?.firstRow);if(late||wrongLook)await page.waitForTimeout(700);
   return await page.evaluate(()=>window.__vfJ01);
  }finally{await context.close();}
 }
 try{
  const actual=source.toString('utf8'),production=await productionQueries(actual);
  assert.deepEqual(probe.heroRequests(production,'auto',actor).errors,[]);
  const rated=actual.includes('MinCommunityRating:7.2')?'MinCommunityRating:7.2':'MinCommunityRating: 7.2';assert.equal(actual.split(rated).length,2,'negative control target changed');
  const wrong=await productionQueries(actual.replace(rated,'MinCommunityRating:6'));
  assert(wrong.some(request=>new URL(request.url).searchParams.get('MinCommunityRating')==='6'),'altered bundle must emit the wrong rating');
  assert(probe.heroRequests(wrong,'auto',actor).errors.some(x=>x.includes('applicable rated')),'wrong production query must be rejected');
  assert.deepEqual(probe.verify(await sample(),{expectedUserId:actor,look}),[]);
  assert(probe.verify(await sample({wrongLook:true}),{expectedUserId:actor,look}).some(x=>x.includes('--mq-accent-rgb')));
  assert(probe.verify(await sample({duplicates:true}),{expectedUserId:actor,look}).some(x=>x.includes('hero insertion count')));
  assert(probe.verify(await sample({wrongActor:true}),{expectedUserId:actor,look}).some(x=>x.includes('actor')));
  assert.deepEqual(probe.verify(await sample({late:true}),{expectedUserId:actor,look}),[]);
  const context=await browser.newContext();try{const page=await context.newPage(),requests=[];await page.route('**/*',route=>route.fulfill({status:200,contentType:'application/json',body:'{}'}));page.on('request',r=>requests.push({method:r.method(),url:r.url()}));await page.goto('http://j01.invalid/');await page.evaluate(async uid=>{const url='/Items?userId='+uid+'&Fields=ProviderIds&ImageTypes=Backdrop&SortBy=DateCreated&IsPlayed=false';await fetch(url);await fetch(url);},actor);assert(probe.heroRequests(requests,'latest',actor).errors.some(x=>x.includes('duplicate hero source query')));}finally{await context.close();}
  const autoContext=await browser.newContext();try{const page=await autoContext.newPage(),requests=[];await page.route('**/*',route=>route.fulfill({status:200,contentType:'application/json',body:'{}'}));page.on('request',r=>requests.push({method:r.method(),url:r.url()}));await page.goto('http://j01.invalid/');await page.evaluate(async uid=>{const base='/Items?userId='+uid+'&Fields=ProviderIds&ImageTypes=Backdrop&';for(const query of ['SortBy=DateCreated%2CSortName&IncludeItemTypes=Movie&IsPlayed=false','SortBy=DateLastContentAdded%2CSortName&IncludeItemTypes=Series','SortBy=Random&IncludeItemTypes=Movie%2CSeries&IsPlayed=false&MinCommunityRating=7.2'])await fetch(base+query);},actor);assert.deepEqual(probe.heroRequests(requests,'auto',actor).errors,[]);assert(probe.heroRequests(requests.slice(0,-1),'auto',actor).errors.some(x=>x.includes('applicable rated')));const plan=probe.autoPoolApplicability([{id:'movies',collectionType:'movies'}],['hidden']);assert.deepEqual(plan.required,['movie','rated']);assert.deepEqual(plan.notApplicable,['series']);const withoutSeries=requests.filter(request=>!request.url.includes('DateLastContentAdded'));assert.deepEqual(probe.heroRequests(withoutSeries,'auto',actor,plan).errors,[]);assert(probe.heroRequests(withoutSeries.filter(request=>!request.url.includes('DateCreated')),'auto',actor,plan).errors.some(x=>x.includes('applicable movie')));assert(probe.heroRequests(withoutSeries.filter(request=>!request.url.includes('MinCommunityRating')),'auto',actor,plan).errors.some(x=>x.includes('applicable rated')));const unfiltered=probe.autoPoolApplicability([{id:'movies',collectionType:'movies'}],[]);assert.deepEqual(unfiltered.required,['movie','series','rated']);}finally{await autoContext.close();}
  const pendingContext=await browser.newContext();try{const raw=await pendingContext.newPage(),page=new (require('./playwright').Page)(raw,pendingContext,[]);await raw.route('**/*',async route=>{if(route.request().url().endsWith('/hold')){await new Promise(resolve=>setTimeout(resolve,700));await route.fulfill({status:200,body:'ok'});}else await route.fulfill({status:200,contentType:'text/html',body:'<div class="mqh-root"><div class="mqh-hero"></div></div>'});});await raw.goto('http://j01.invalid/');await raw.evaluate(uid=>{window.ApiClient={getCurrentUserId:()=>uid,serverId:()=>'server-1'};fetch('/hold');},actor);const settled=await require('./j01-settled').wait(page,{userId:actor,serverId:'server-1',empty:true});assert(settled.finished-settled.started>=1100);assert(settled.initial.length||settled.events.some(x=>x.kind==='start'));assert(settled.events.some(x=>x.kind==='finished'));}finally{await pendingContext.close();}
  assert(probe.verifyEmpty({visibleMedia:1,visibleLibraryIds:['a']},{root:true,media:[],hero:0,errors:0}).length);
  assert.deepEqual(probe.verifyEmpty({visibleMedia:0,visibleLibraryIds:[]},{root:true,media:[],hero:0,errors:0}),[]);
  console.log('J01 document observer browser counterexamples passed');
 }finally{await browser.close();}
}
run().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
