/* Real browser assertions for review fixes; all resources are served from an in-process offline route. */
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium,firefox,webkit}=require('../../tools/test-deps/node_modules/playwright');
const {card:libraryCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
const {assetPath}=require('../../tools/test_assets.cjs');
const {injectRuntimeExports}=require('../../tools/source-fixture.cjs');
const engine=process.argv[2]||'chromium';
const root=path.resolve(__dirname,'../..'),assets=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
async function main(){
 const browser=await ({chromium,firefox,webkit}[engine]).launch({headless:true});
 try{
 const context=await browser.newContext({viewport:{width:1440,height:1000},hasTouch:false}),page=await context.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));let blocked=0;
 const native=fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/details.html'),'utf8').replace(/\$\{(.*?)\}/g,'$1');
 const runtime=fs.readFileSync(process.env.VELVETFIN_TEST_JS||assetPath('velvetfin.js',__filename),'utf8');
 const detailsSource=fs.readFileSync(process.env.VELVETFIN_TEST_DETAILS||assetPath('details.js',__filename),'utf8');
 const repairsSource=fs.readFileSync(process.env.VELVETFIN_TEST_REPAIRS||assetPath('repairs.js',__filename),'utf8');
 const browseSource=fs.readFileSync(process.env.VELVETFIN_TEST_BROWSE||assetPath('browse.js',__filename),'utf8');
 const servicesSource=fs.readFileSync(process.env.VELVETFIN_TEST_SERVICES||assetPath('services.js',__filename),'utf8');
 const previewSource=fs.readFileSync(process.env.VELVETFIN_TEST_PREVIEW||assetPath('preview.js',__filename),'utf8');
 const source=injectRuntimeExports(runtime, 'window.review={Details,LogoTone,Prefs,Pop,LibraryHover,Home,Hero,Items,CFG,el};', {truncate:true});
 const html='<!doctype html><html class="layout-desktop"><head><link rel="stylesheet" href="/home.css"><link rel="stylesheet" href="/theme-core.css"><script id="velvetfin-config" type="application/json">{"home":false,"theme":true}</script></head><body>'+native+'<script>window.ApiClient={serverId:()=>"server",getCurrentUserId:()=>"viewer",getUrl:p=>"https://review.test/"+p,getItem:async()=>null};</script><script src="/details.js"></script><script src="/repairs.js"></script><script src="/browse.js"></script><script src="/services.js"></script><script src="/preview.js"></script><script src="/velvetfin.js"></script></body></html>';
 await context.route('**/*',async route=>{const u=new URL(route.request().url());if(u.origin!=='https://review.test'){blocked++;return route.abort()};const name=u.pathname.slice(1);if(!name)return route.fulfill({contentType:'text/html',body:html});if(name==='velvetfin.js')return route.fulfill({contentType:'text/javascript',body:source});if(name==='details.js')return route.fulfill({contentType:'text/javascript',body:detailsSource});if(name==='repairs.js')return route.fulfill({contentType:'text/javascript',body:repairsSource});if(name==='browse.js')return route.fulfill({contentType:'text/javascript',body:browseSource});if(name==='services.js')return route.fulfill({contentType:'text/javascript',body:servicesSource});if(name==='preview.js')return route.fulfill({contentType:'text/javascript',body:previewSource});if(['home.css','theme-core.css'].includes(name))return route.fulfill({contentType:'text/css',body:fs.readFileSync(path.join(assets,name),'utf8')});if(['black.svg','white.svg'].includes(name))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="'+(name==='black.svg'?'#050505':'white')+'"/></svg>'});return route.fulfill({status:404,body:''});});
 await page.goto('https://review.test/');
 const cdp=engine==='chromium'?await context.newCDPSession(page):null;
 assert(await page.evaluate(()=>matchMedia('(pointer: fine) and (hover: hover)').matches));
 await page.evaluate(()=>{const r=window.review;r.Prefs.values=r.Prefs.blank();r.Prefs.unconfirmed=false;r.Prefs.loadedScope=r.Prefs.themeScope=r.Prefs.scope();r.Prefs.loadedFor='viewer';const p=document.getElementById('itemDetailPage');r.Details.prepare(p,{id:'movie'});r.Details.apply({Id:'movie',Name:'Late logo',Type:'Movie',BackdropImageTags:['art']});});
 const logo=page.locator('.detailLogo');assert(!(await logo.getAttribute('class')).includes('mq-logo-dark'));
 await logo.evaluate(n=>n.style.backgroundImage='url(/black.svg)');await page.waitForFunction(()=>document.querySelector('.detailLogo').classList.contains('mq-logo-dark'));
 const darkFilter=await logo.evaluate(n=>getComputedStyle(n).filter);assert(darkFilter.includes('brightness(0)')&&darkFilter.includes('invert(1)'));
 await logo.evaluate(n=>n.style.backgroundImage='url(/white.svg)');await page.waitForFunction(()=>!document.querySelector('.detailLogo').classList.contains('mq-logo-dark'));
 const lightFilter=await logo.evaluate(n=>getComputedStyle(n).filter);assert(!lightFilter.includes('invert(1)'));
 await page.addStyleTag({path:path.join(root,'tools/fixtures/jellyfin/card.css')});
 await page.evaluate(html=>{const r=window.review;r.Details.restore(document.getElementById('itemDetailPage'));location.hash='#/movies?topParentId=movies';const p=r.el('div',{class:'libraryPage mqh-library-page',id:'moviesPage'},r.el('div',{class:'itemsContainer'}));p.firstChild.innerHTML=html;p.querySelector('.card').style.width='200px';document.body.append(p);r.LibraryHover.capture([{Id:'movie',Name:'Movie',Type:'Movie',ImageTags:{Primary:'art'},UserData:{}}]);r.Pop.attach(p);document.addEventListener('click',e=>{r.Pop.touchActivate(e);},true);},libraryCard('movie','Movie'));
 // Exercise actual layout for every supported video type, before and after mouse hover.
 await page.evaluate(()=>{const page=document.getElementById('moviesPage');for(const type of ['Movie','Series','Season','Episode','Video','Trailer','MusicVideo']){const card=document.createElement('div');card.className='card';card.dataset.id='geometry-'+type;card.dataset.type=type;card.style.width='320px';card.innerHTML='<div class="cardPadder"></div>';page.append(card);}});
 for(const type of ['Movie','Series','Season','Episode','Video','Trailer','MusicVideo']){const video=page.locator(`#moviesPage .card[data-type="${type}"]`).last(),padder=video.locator('.cardPadder');const before=await padder.boundingBox();await video.dispatchEvent('pointerover',{pointerType:'mouse',clientX:20,clientY:20,bubbles:true});assert(await video.evaluate(n=>n.classList.contains('mq-mouse-hover')));const after=await padder.boundingBox();assert.equal(before.width,320,`${type} padder width`);assert.equal(before.height,480,`${type} padder must be 2:3 before hover`);assert.equal(after.height,before.height,`${type} padder height must not change on hover`);}
 await page.evaluate(()=>document.querySelectorAll('#moviesPage .card[data-id^="geometry-"]').forEach(card=>card.remove()));
 const card=page.locator('#moviesPage .card[data-id="movie"]'),options=page.locator('#moviesPage [data-action="menu"]');
 await card.dispatchEvent('pointerover',{pointerType:'mouse',clientX:20,clientY:20,bubbles:true});assert(await card.evaluate(n=>n.classList.contains('mq-mouse-hover')));
 await card.scrollIntoViewIfNeeded();
 // VF-0052: a real tap leaves :hover on the card, so the native overlay stays hidden as for a mouse. The touch preview carries Play and More.
 if(cdp){const art=await card.locator('a.cardImageContainer').boundingBox(),x=art.x+art.width/2,y=art.y+art.height*.2;await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});assert(!(await card.evaluate(n=>n.classList.contains('mq-mouse-hover'))));await page.locator('.mqh-pop--touch .mqh-icon--play').waitFor();await page.locator('.mqh-pop--touch [data-action="menu"]').waitFor();await page.evaluate(()=>window.review.Pop.close(true));}
 else{await card.dispatchEvent('pointerdown',{pointerType:'touch',bubbles:true});assert(!(await card.evaluate(n=>n.classList.contains('mq-mouse-hover'))));assert.equal(await options.evaluate(n=>getComputedStyle(n).pointerEvents),'auto');}
 await card.dispatchEvent('pointerover',{pointerType:'mouse',clientX:20,clientY:20,bubbles:true});await card.dispatchEvent('pointerdown',{pointerType:'pen',bubbles:true});assert(!(await card.evaluate(n=>n.classList.contains('mq-mouse-hover'))));
 await page.evaluate(()=>{const r=window.review,root=r.el('main',{class:'mqh-root review-hero'});document.body.append(root);r.CFG.heroSeconds=.1;const h=new r.Hero(root);root.append(h.node);h.render([{Id:'one',Name:'One',Type:'Movie',BackdropImageTags:['a']},{Id:'two',Name:'Two',Type:'Movie',BackdropImageTags:['a']}]);window.reviewHero=h;});
 const pause=page.getByRole('button',{name:'Pause Featured',exact:true});await pause.focus();await pause.press('Space');await page.waitForFunction(()=>window.reviewHero.manualPaused);const paused=await page.evaluate(()=>window.reviewHero.index);await options.focus();await page.waitForTimeout(250);assert.equal(await page.evaluate(()=>window.reviewHero.index),paused);await page.getByRole('button',{name:'Resume Featured',exact:true}).focus();await page.keyboard.press('Enter');await options.focus();await page.waitForFunction(n=>window.reviewHero.index!==n,paused);
 await page.evaluate(()=>{const r=window.review;r.CFG.heroSeconds=0;window.reviewHero.render(Array.from({length:12},(_,i)=>({Id:'geometry'+i,Name:'Geometry '+i,Type:'Movie',BackdropImageTags:['a']})));window.reviewHero.root.append(r.el('div',{class:'mqh-rows',style:{height:'100px'}},r.el('div',{class:'mqh-row',text:'First row'})));});
 // The dots scroll inside their strip, so a dot past its edge is out of view. Any dot a person can see is inside the strip.
 for(const width of [320,375,768,1440])for(const dir of ['ltr','rtl']){await page.setViewportSize({width,height:1000});await page.evaluate(dir=>document.documentElement.dir=dir,dir);await page.waitForTimeout(100);const result=await page.evaluate(()=>{const root=document.querySelector('.review-hero'),rect=n=>{const r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},overlap=(a,b)=>a.left<b.right-.01&&b.left<a.right-.01&&a.top<b.bottom-.01&&b.top<a.bottom-.01;const pause=rect(root.querySelector('.mqh-hero-pause')),strip=rect(root.querySelector('.mqh-dots')),dots=[...root.querySelectorAll('.mqh-dot')].map(rect),rows=rect(root.querySelector('.mqh-rows')),actions=[...root.querySelectorAll('.mqh-slide.is-active .mqh-actions button,.mqh-slide.is-active .mqh-actions a')].map(rect).filter(r=>r.width&&r.height);return {pause,rows,dots: dots.length,valid:actions.every(a=>!overlap(a,pause)&&dots.every(d=>!overlap(a,d)))&&!overlap(strip,pause)&&dots.every(d=>d.width>=43.99&&d.height>=43.99&&d.bottom<=rows.top)&&dots.every((d,i)=>dots.slice(i+1).every(other=>!overlap(d,other)))&&pause.height>=43.99&&pause.bottom<=rows.top&&pause.left>=0&&pause.right<=innerWidth};});assert(result.valid,JSON.stringify({width,dir,...result}));}
 const accessibilityViewport=page.viewportSize();
 for (const width of [1440, 375]) {
  await page.setViewportSize({width, height:1000});
  const axes=await page.locator('.review-hero .mqh-hero-controls').evaluate(controls=>{
   const dots=controls.querySelector('.mqh-dots'), pause=controls.querySelector('.mqh-hero-pause');
   const read=vertical=>{
    const strip=getComputedStyle(controls);
    return {
     cap:strip[vertical?'maxHeight':'maxWidth'], end:strip[vertical?'left':'bottom'],
     dotMinimum:getComputedStyle(dots)[vertical?'minHeight':'minWidth'],
     pauseMinimum:getComputedStyle(pause)[vertical?'minWidth':'minHeight']
    };
   };
   const horizontal=read(false);
   controls.style.writingMode='vertical-rl';
   const vertical=read(true);
   controls.style.removeProperty('writing-mode');
   return {horizontal,vertical};
  });
  assert.equal(axes.horizontal.dotMinimum,'0px');
  assert.equal(axes.horizontal.pauseMinimum,'44px');
  assert.deepEqual(axes.vertical,axes.horizontal,`Featured navigation sizing and block offset at ${width}px`);
 }
 await page.setViewportSize(accessibilityViewport);
 await page.addScriptTag({path:path.join(root,'tools/test-deps/node_modules/axe-core/axe.min.js')});const accessibility=await page.evaluate(async()=>{const result=await axe.run({include:[['.review-hero']]},{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}});return {violations:result.violations.map(v=>({id:v.id,description:v.description,nodes:v.nodes.map(n=>n.target)})),passes:result.passes.length};});assert.deepEqual(accessibility.violations,[]);
 assert.equal(errors.length,0,errors.join('\n'));assert.equal(blocked,0);
 console.log('PASS review20 '+engine+': logo tone, library cards, touch preview, Featured controls, twelve dots and axe');
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
