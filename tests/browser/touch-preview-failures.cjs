'use strict';

// L-14: browser defaults and trusted input against the authoritative Pop code.
// This focused fixture does not qualify F07 native-control hit testing or hardware.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright=require('../../tools/test-deps/node_modules/playwright');
const source=fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('velvetfin.js',__filename),'utf8');
const previewScript=fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('preview.js',__filename),'utf8');
const marker=require('../../tools/source-fixture.cjs').wiringBoundary(source).at;
assert(marker>0,'production wiring boundary exists');
const script=require('../../tools/source-fixture.cjs').injectRuntimeExports(source, `window.previewTest={Pop,Prefs,LibraryHover,Data};
document.addEventListener('click',e=>Pop.touchActivate(e),true);`, {truncate:true});
const {card}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const stylesheets=[fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/card.css'),'utf8'),...['theme-core.css','home.css'].map(name=>fs.readFileSync(require('../../tools/test_assets.cjs').assetPath(name,__filename),'utf8'))];
const link='.cardOverlayContainer > a.cardImageContainer';
// A tap on the link, above the overlay's Play button. That button fills the centre of the card and stays live on touch.
const spot={x:90,y:54};

async function setup(browser,profile,failure,{snapshot=false,hold=false}={}){
 const context=await browser.newContext({viewport:profile.mobile?{width:393,height:852}:{width:1024,height:768},hasTouch:true,isMobile:profile.mobile,reducedMotion:'reduce'});
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 let requests=0,pending,markRequest;
 const arrived=new Promise(resolve=>{markRequest=resolve;});
 const complete=async route=>failure==='network'?route.abort('failed'):route.fulfill({status:failure==='404'?404:200,contentType:'application/json',body:JSON.stringify(failure==='deleted'?null:{Id:'movie',Type:'Movie',Name:'Fresh metadata',Overview:'Fresh overview',UserData:{Played:false,IsFavorite:false,PlaybackPositionTicks:0}})});
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname==='/metadata/movie'){requests++;if(hold){pending=route;markRequest();return;}markRequest();return complete(route);}
  if(url.pathname==='/web/')return route.fulfill({contentType:'text/html',body:'<!doctype html><html class="layout-desktop"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link id="velvetfin-theme" rel="stylesheet"><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body></body></html>'});
  return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="180"/>'});
 });
 await page.goto('https://preview-failure.test/web/#/movies?topParentId=movies');
 for(const content of stylesheets)await page.addStyleTag({content});
 await page.addStyleTag({content:'body{margin:0;min-height:1800px}.libraryPage{position:relative;min-height:1800px;--mqh-side:8px}.itemsContainer{position:relative;min-height:1600px}.card{position:absolute;left:32px;top:120px;width:200px}.mqh-pop{z-index:200}'});
 await page.evaluate(()=>{
  window.actor='viewer';
  window.ApiClient={serverId:()=> 'server',getCurrentUserId:()=>window.actor,getUrl:p=>new URL('/'+p,location.origin).href,getItem:async(_uid,id)=>{const response=await fetch('/metadata/'+id);if(!response.ok)throw Object.assign(new Error('Metadata unavailable'),{status:response.status});return response.json();}};
 });
 await page.addScriptTag({content:previewScript});
 await page.addScriptTag({content:script});
 await page.evaluate(({snapshot,html})=>{
  const f=window.previewTest;f.Prefs.values=f.Prefs.blank();f.Prefs.unconfirmed=false;f.Prefs.loadedScope=f.Prefs.themeScope=f.Data.scope();f.Prefs.loadedFor=window.actor;
  document.body.innerHTML='<main id="moviesPage" class="libraryPage page mqh-library-page"><div class="itemsContainer">'+html+'</div></main>';
  if(snapshot)f.LibraryHover.capture([{Id:'movie',Type:'Movie',Name:'List snapshot',ServerId:'server',UserData:{Played:false,IsFavorite:false,PlaybackPositionTicks:0}}]);
  f.Pop.attach(document.querySelector('main'));
  window.clicks=[];window.escapes=[];
  document.addEventListener('click',event=>{if(event.target.closest('.cardImageContainer'))window.clicks.push({trusted:event.isTrusted,prevented:event.defaultPrevented});});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')window.escapes.push({trusted:event.isTrusted,prevented:event.defaultPrevented});});
 },{snapshot,html:card('movie','Movie')});
 return {page,context,errors,arrived,requests:()=>requests,release:async()=>{assert(pending,'held metadata request exists');await complete(pending);},tap:()=>page.locator(link).tap({position:spot})};
}

for(const profile of [{engine:'chromium',mobile:true},{engine:'chromium',mobile:false},{engine:'webkit',mobile:true}]){
 test(`${profile.engine} ${profile.mobile?'phone':'hybrid'}: missing touch preview retains native navigation and Escape`,async()=>{
  const browser=await playwright[profile.engine].launch({headless:true});
  try{
   for(const failure of ['404']){
    const f=await setup(browser,profile,failure);
    try{
     // A native mouse hover may have tried to load the now-deleted item first.
     await f.page.evaluate(()=>window.previewTest.Pop.open(document.querySelector('.card')));
     await f.page.waitForFunction(()=>window.previewTest.LibraryHover.requests.size===0);
     assert.equal(f.requests(),1,'actual failing metadata request ran');
     await f.tap();await f.page.waitForURL('**/#/details?id=movie&serverId=server');
     assert.deepEqual(await f.page.evaluate(()=>window.clicks),[{trusted:true,prevented:false}],failure+' keeps the original click');
     assert.deepEqual(await f.page.evaluate(()=>({node:!!window.previewTest.Pop.node,pending:window.previewTest.Pop.touchPending})),{node:false,pending:false});
     await f.page.keyboard.press('Escape');
     assert.deepEqual(await f.page.evaluate(()=>window.escapes),[{trusted:true,prevented:false}],'Escape remains available to native UI');
     assert.equal(f.requests(),1,'touch never starts a metadata request behind navigation');assert.deepEqual(f.errors,[]);
    }finally{await f.context.close();}
   }
   const delayed=await setup(browser,profile,'success',{hold:true});
   try{
    await delayed.page.evaluate(()=>window.previewTest.Pop.open(document.querySelector('.card')));
    await delayed.page.waitForFunction(()=>window.previewTest.LibraryHover.requests.size===1);
    await delayed.arrived;
    await delayed.tap();await delayed.page.waitForURL('**/#/details?id=movie&serverId=server');await delayed.release();
    await delayed.page.waitForFunction(()=>window.previewTest.LibraryHover.requests.size===0);
    assert.equal(await delayed.page.locator('.mqh-pop').count(),0,'late successful metadata cannot resurrect after navigation');
    assert.deepEqual(await delayed.page.evaluate(()=>window.clicks),[{trusted:true,prevented:false}],'no synthetic fallback click');assert.deepEqual(delayed.errors,[]);
   }finally{await delayed.context.close();}
  }finally{await browser.close();}
 });

 test(`${profile.engine} ${profile.mobile?'phone':'hybrid'}: synchronous snapshot stays usable after metadata rejection`,async()=>{
  const browser=await playwright[profile.engine].launch({headless:true});
  try{
   const f=await setup(browser,profile,'network',{snapshot:true});
   try{
    await f.tap();await f.page.locator('.mqh-pop--touch').waitFor({state:'visible'});
    await f.page.waitForFunction(()=>window.previewTest.LibraryHover.requests.size===0);
    assert.equal(f.requests(),1);assert.deepEqual(await f.page.evaluate(()=>window.clicks),[]);assert.match(f.page.url(),/#\/movies/);
    const targets=await f.page.locator('.mqh-pop--touch').evaluate(pop=>{
     const close=pop.querySelector('.mqh-pop-close'),action=pop.querySelector('.mqh-pop-actions .mqh-icon');
     const rules=Array.from(document.styleSheets,sheet=>Array.from(sheet.cssRules)).flat();
     return [[close,'.mqh-pop-close'],[action,'.mqh-pop--touch .mqh-pop-actions .mqh-icon']].map(([node,selector])=>{
      const style=rules.find(rule=>rule.selectorText===selector).style;
      const read=()=>{
       const box=node.getBoundingClientRect(),bounds=pop.getBoundingClientRect();
       return {width:box.width,height:box.height,top:box.top-bounds.top,
        hit:node.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2))};
      };
      const original=read();
      const changes=(node===close?[['inset-block-start','12px'],['inline-size','32px'],['block-size','32px']]:[['block-size','32px']]).map(([property,value])=>{
       const prior=style.getPropertyValue(property);
       style.setProperty(property,value);
       try{return read();}finally{prior?style.setProperty(property,prior):style.removeProperty(property);}
      });
      return {sizes:[style.inlineSize,style.blockSize],original,changes,restored:read()};
     });
    });
    for(const target of targets){
     assert.deepEqual(target.sizes,['44px','44px'],'touch hit areas use logical sizes');
     assert.deepEqual([target.original.width,target.original.height,target.original.hit],[44,44,true],'each action is a real 44px hit target');
     assert.deepEqual(target.restored,target.original);
    }
    assert.equal(targets[0].original.top,4,'the close control stays against the preview block start');
    assert.deepEqual(targets[0].changes.map(({top,width,height})=>[top,width,height]),[[12,44,44],[4,32,44],[4,44,32]]);
    assert.equal(targets[1].changes[0].height,32,'the action uses the authored block size');
    const actionLayout=await f.page.locator('.mqh-pop--touch .mqh-pop-actions').evaluate(node=>({
     spacers:node.querySelectorAll('.mqh-spacer').length,
     justify:getComputedStyle(node).justifyContent
    }));
    assert.equal(actionLayout.spacers,0,'removed spacer no longer splits touch actions');
    assert.equal(actionLayout.justify,'center','touch action icons center cleanly');
    await f.page.keyboard.press('Escape');assert.equal(await f.page.locator('.mqh-pop').count(),0);
    assert.equal(await f.page.locator(link).evaluate(node=>document.activeElement===node),true);
    await f.page.keyboard.press('Escape');assert.deepEqual(await f.page.evaluate(()=>window.escapes),[{trusted:true,prevented:false}],'only the dismissal Escape is consumed');
    await f.tap();await f.page.locator('.mqh-pop--touch').waitFor({state:'visible'});
    const scrollTransport=profile.engine==='webkit'?'programmatic viewport scroll':'trusted mouse wheel';
    await f.page.evaluate(()=>{
     window.scrollProof={before:window.scrollY,owner:document.scrollingElement.tagName,event:null};
     const observe=event=>{
      if(event.target!==document&&event.target!==document.scrollingElement&&event.target!==window)return;
      window.scrollProof.event={top:window.scrollY,target:event.target===document?'document':event.target===window?'window':event.target.tagName,preview:!!window.previewTest.Pop.node};
      window.removeEventListener('scroll',observe,true);
     };
     window.addEventListener('scroll',observe,true);
    });
    if(profile.engine==='webkit'){
     // Playwright WebKit has no mouse-wheel transport and this fixture has no
     // verified native swipe protocol. Exercise a real viewport scroll event
     // without claiming trusted mobile-gesture coverage.
     await f.page.evaluate(()=>window.scrollBy(0,250));
     console.log('NOT VERIFIED: WebKit trusted touch scrolling; programmatic viewport scroll verifies preview dismissal only');
    }else await f.page.mouse.wheel(0,250);
    // Scroll offsets can update before WebKit delivers its asynchronous scroll
    // event. Wait for that real event to reach the same owner Pop listens on.
    await f.page.waitForFunction(()=>window.scrollProof.event&&window.scrollProof.event.top>window.scrollProof.before);
    const scrollProof=await f.page.evaluate(()=>window.scrollProof);
    // Pop closes from its own scroll handling, after this capture listener has run.
    await f.page.waitForFunction(()=>!window.previewTest.Pop.node,null,{timeout:2000}).catch(()=>{throw Error(scrollTransport+' left the snapshot preview open: '+JSON.stringify(scrollProof));});
    assert.equal(await f.page.locator('.mqh-pop').count(),0,scrollTransport+' dismisses snapshot preview');assert.equal(await f.page.evaluate(()=>window.previewTest.Pop.touchPending),false);assert.deepEqual(f.errors,[]);
   }finally{await f.context.close();}
  }finally{await browser.close();}
 });

 test(`${profile.engine} ${profile.mobile?'phone':'hybrid'}: sibling artwork preserves full native route and rendering failure retains original click`,async()=>{
  const browser=await playwright[profile.engine].launch({headless:true});
  try{
   const f=await setup(browser,profile,'network',{snapshot:true});
   try{
    const href='/web/#/details?parentId=movies%2Fcurated&id=movie&serverId=server&context=collection&playlistItemId=entry%2B1';
    await f.page.evaluate(href=>{
     const card=document.querySelector('.card');card.dataset.context='collection';card.dataset.parentid='movies/curated';
     card.innerHTML='<div class="cardScalable" style="position:relative;height:300px"><div class="cardContent"><div class="cardImageContainer"></div></div><a data-action="link" class="native-artwork-link itemAction" style="position:absolute;inset:0;display:block">Native sibling artwork</a></div>';
     card.querySelector('.native-artwork-link').setAttribute('href',href);
     window.siblingClicks=[];document.addEventListener('click',event=>{if(event.target.closest('.native-artwork-link'))window.siblingClicks.push({trusted:event.isTrusted,prevented:event.defaultPrevented});});
    },href);
    await f.page.locator('.native-artwork-link').tap();const details=f.page.locator('.mqh-pop-art');await details.waitFor({state:'visible'});
    assert.equal(await details.getAttribute('href'),href);assert.equal(await details.getAttribute('data-context'),'collection');assert.equal(await details.getAttribute('data-parentid'),'movies/curated');
    assert.deepEqual(await f.page.evaluate(()=>window.siblingClicks),[],'snapshot intercepts original artwork activation');
    await details.tap();await f.page.waitForURL('**/#/details?parentId=movies%2Fcurated&id=movie&serverId=server&context=collection&playlistItemId=entry%2B1');
    assert.equal(new URL(f.page.url()).hash,new URL(href,'https://preview-failure.test').hash,'native details route and query context survive');
    await f.page.evaluate(()=>{window.previewTest.Pop.cancel();window.previewTest.Pop.close(true);location.hash='#/movies?topParentId=movies';window.previewTest.Pop.positionPreview=()=>{throw new Error('Fixture render positioning failure');};});
    await f.page.locator('.native-artwork-link').tap();await f.page.waitForURL('**/#/details?parentId=movies%2Fcurated&id=movie&serverId=server&context=collection&playlistItemId=entry%2B1');
    assert.deepEqual(await f.page.evaluate(()=>window.siblingClicks),[{trusted:true,prevented:false}],'render exception keeps exactly one original trusted click');
    assert.equal(await f.page.locator('.mqh-pop').count(),0,'partial synchronous preview is removed');assert.equal(await f.page.evaluate(()=>window.previewTest.Pop.touchPending),false);
    await f.page.keyboard.press('Escape');assert.deepEqual(await f.page.evaluate(()=>window.escapes),[{trusted:true,prevented:false}]);assert.deepEqual(f.errors,[]);
   }finally{await f.context.close();}
  }finally{await browser.close();}
 });
}

test('WebKit trusted short tap opens the preview after delayed release dispatch', async () => {
 const browser = await playwright.webkit.launch({ headless: true });
 try {
  const f = await setup(browser, { mobile: true }, 'network', { snapshot: true });
  try {
   await f.page.evaluate(() => {
    const timing = window.tapTiming = {};
    window.addEventListener('pointerdown', event => {
     timing.down = { stamp: event.timeStamp, at: performance.now(), trusted: event.isTrusted };
    }, { capture: true, once: true });
    window.addEventListener('pointerup', event => {
     timing.up = { stamp: event.timeStamp, trusted: event.isTrusted };
     // Stall dispatch before the production document handler, after the browser created the event.
     while (performance.now() - timing.down.at < 550) {}
     timing.dispatchedAt = performance.now();
    }, { capture: true, once: true });
   });
   await f.tap();
   const timing = await f.page.evaluate(() => window.tapTiming);
   assert(timing.down.trusted && timing.up.trusted);
   assert(timing.up.stamp >= timing.down.stamp && timing.up.stamp - timing.down.stamp < 500);
   assert(timing.dispatchedAt - timing.down.at >= 550);
   assert.equal(await f.page.locator('.mqh-pop--touch:visible').count(), 1);
   assert.match(f.page.url(), /#\/movies/);
   assert.deepEqual(await f.page.evaluate(() => window.clicks), []);
   assert.deepEqual(f.errors, []);
  } finally {
   await f.context.close();
  }
 } finally {
  await browser.close();
 }
});

test('Chromium trusted long press on loaded artwork retains its native gesture',async()=>{
 const browser=await playwright.chromium.launch({headless:true});
 try{
  const f=await setup(browser,{mobile:true},'deleted',{snapshot:true});
  try{
   const box=await f.page.locator(link).boundingBox(),client=await f.context.newCDPSession(f.page),x=box.x+spot.x,y=box.y+spot.y;
   await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await f.page.waitForTimeout(650);await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   assert.equal(await f.page.locator('.mqh-pop').count(),0,'long press never becomes a short-tap preview');
   const clicks=await f.page.evaluate(()=>window.clicks);assert(clicks.length<=1);assert(clicks.every(click=>click.trusted&&!click.prevented),'any native compatibility click stays original');assert.equal(await f.page.evaluate(()=>window.previewTest.Pop.touchPending),false);assert.deepEqual(f.errors,[]);
  }finally{await f.context.close();}
 }finally{await browser.close();}
});
