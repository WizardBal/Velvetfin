/* L-22: real viewport/keyboard coverage against the authoritative asset. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const engines=require('../../tools/test-deps/node_modules/playwright'),engine=process.argv[2]||'chromium';
const {assetPath}=require('../../tools/test_assets.cjs');
const css=['theme-core.css','home.css','browse.css'].map(name=>fs.readFileSync(path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets',name),'utf8')).join('\n');
const source=require('../../tools/source-fixture.cjs').injectRuntimeExports(fs.readFileSync(assetPath('velvetfin.js',__filename),'utf8'), 'window.serviceRowsTest={Services,Prefs,Visibility,Data,Home,Browse};\n');
const html=`<!doctype html><html class="layout-desktop"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><style>
:root{--mq-bg-rgb:11 12 15;--mq-raised-rgb:27 28 34;--mq-text-rgb:245 245 247;--mq-dim-rgb:152 153 162;--mq-radius:14px}body{margin:0;background:#0b0c0f;color:#eee;font:16px system-ui}.hide,[hidden]{display:none!important}.mqh-service-row{margin-bottom:1800px}
</style><script id="velvetfin-config" type="application/json">{"home":false,"theme":true}</script></head><body><button id="before">Before rows</button><div id="fixture"></div></body></html>`;
async function main(){
 const browser=await engines[engine].launch({headless:true});let checks=0;
 try{for(const [width,height,touch]of [[1440,900,false],[390,844,true]]){
  const page=await browser.newPage({viewport:{width,height},hasTouch:touch,isMobile:touch}),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.origin!=='https://rows.test')return route.abort();const chunk=/^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(u.pathname);if(chunk)return route.fulfill({status:200,contentType:'application/javascript; charset=utf-8',body:fs.readFileSync(assetPath(chunk[1]+'.js',__filename),'utf8')});return route.fulfill({contentType:route.request().isNavigationRequest()?'text/html; charset=utf-8':'image/svg+xml',body:route.request().isNavigationRequest()?html:'<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"></svg>'});});
  await page.addInitScript(()=>{
   window.ApiClient={serverId:()=> 'server',getCurrentUserId:()=>'viewer',getUrl:(p,params)=>{const u=new URL('/'+p.replace(/^\//,''),location.origin);for(const[k,v]of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},getJSON:async url=>{const p=new URL(url).pathname;if(p.includes('DisplayPreferences'))return {CustomPrefs:{}};if(p.includes('Velvetfin/Settings'))return {defaultHidden:[],textTitles:[]};if(p.includes('UserViews'))return {Items:[{Id:'mixed',CollectionType:'mixed'}]};return {Items:[]};}};
  });
  await page.goto('https://rows.test/web/#/home');await page.addScriptTag({content:source});
  await page.evaluate(async()=>{
   const f=window.serviceRowsTest;await f.Prefs.load();await f.Visibility.ready();
   const titles=(n,tag)=>Array.from({length:n},(_,i)=>({Id:tag+'-'+i,Name:tag+' '+String(i).padStart(3,'0'),Type:'Movie',Tags:[tag],Studios:[],ImageTags:{Primary:'poster',Thumb:'thumb'},UserData:{}}));
   const all=titles(337,'Netflix').concat(titles(289,'Hulu'));
   f.Data.allServiceTitles=async scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return all;};
   const groups=await f.Services.groups();
   const host=document.getElementById('fixture');
   const page=document.createElement('div');page.id='indexPage';page.className='page';const tab=document.createElement('div');tab.id='homeTab';page.append(tab);host.append(page);
   const spacer=document.createElement('div');spacer.style.height='1800px';tab.append(spacer);
   const root=document.createElement('div');root.className='mqh-root';const rows=document.createElement('div');rows.className='mqh-rows';const slot=document.createElement('div');rows.append(slot);root.append(rows);f.Home.root=root;
   tab.append(root);root._mqActor=f.Data.scope();
   f.Home.cache={uid:f.Data.scope().uid,at:Date.now(),actor:f.Data.scope(),serviceFingerprint:f.Services.fingerprint(),rows:{services:groups}};
   f.Services.render(slot,groups,'rows');
  });
  const rows=page.locator('.mqh-service-row');assert.equal(await rows.count(),2);await page.waitForTimeout(100);
  assert.equal(await page.locator('.mqh-service-row .mqh-card[data-id]').count(),0,'offscreen groups must stay unbuilt');checks++;
  assert.equal(await rows.nth(0).locator('.mqh-row-sub').textContent(),'337 titles');assert.equal(await rows.nth(1).locator('.mqh-more-count').textContent(),'289 titles');checks+=2;
  // Focusing the existing header triggers population before IO, and keeps focus.
  const header=rows.nth(0).locator('.mqh-row-link');await header.focus();assert(await header.evaluate(node=>node===document.activeElement));
  assert.equal(await rows.nth(0).locator('.mqh-card[data-id]').count(),24);assert.equal(await rows.nth(1).locator('.mqh-card[data-id]').count(),0);checks+=3;
  const more=rows.nth(0).locator('.mqh-more');
  const axes=await more.evaluate(button=>{
   const icon=button.querySelector('.mqh-more-icon'), svg=icon.querySelector('svg'), count=button.querySelector('.mqh-more-count');
   const read=(inline,block,start,other,side)=>{
    const iconStyle=getComputedStyle(icon), svgStyle=getComputedStyle(svg), countStyle=getComputedStyle(count);
    return {
     dimensionsAndGutter:[iconStyle[inline],iconStyle[block],svgStyle[inline],svgStyle[block],getComputedStyle(button)['padding'+side]],
     startMargin:parseFloat(countStyle['margin'+start]),
     otherMargin:parseFloat(countStyle['margin'+other])
    };
   };
   const horizontal=read('width','height','Top','Right','Left');
   button.style.writingMode='vertical-rl';
   const vertical=read('height','width','Right','Top','Top');
   button.style.removeProperty('writing-mode');
   return {horizontal,vertical};
  });
  const {horizontal,vertical}=axes;
  const [iconWidth,iconHeight]=horizontal.dimensionsAndGutter;
  assert(parseFloat(iconWidth)>0&&iconWidth===iconHeight,'See all icon holder is square');
  assert.deepEqual(vertical.dimensionsAndGutter,horizontal.dimensionsAndGutter,'See all icon and gutters follow the writing mode');
  assert(horizontal.startMargin<0&&vertical.startMargin<0,'Count spacing follows the block start edge');
  assert.equal(horizontal.otherMargin,0,'No horizontal offset from the other edge');
  assert.equal(vertical.otherMargin,0,'No vertical offset from the other edge');
  // WebKit reports one edge as a layout-rounded fraction and the other as a computed value.
  assert(Math.abs(vertical.startMargin-horizontal.startMargin)<=1/64,'Count spacing stays within one layout unit');
  checks+=6;
  await more.focus();await page.keyboard.press('Enter');
  await page.waitForFunction(()=>window.serviceRowsTest.Browse.state?.items.length>0);
  await page.evaluate(async()=>{const b=window.serviceRowsTest.Browse;for(let i=0;i<100&&!b.state.done;i++){if(b.state.loading)await new Promise(resolve=>setTimeout(resolve,0));else await b.load();}if(!b.state.done)throw Error('full service browse failed to finish');});
  assert.equal(await page.locator('.mqh-grid .mqh-card[data-id]').count(),337,'See all includes titles beyond the former 250 limit');
  const ids=await page.locator('.mqh-grid .mqh-card[data-id]').evaluateAll(nodes=>nodes.map(node=>node.getAttribute('data-id')));assert(ids.includes('Netflix-336'));checks+=2;
  assert.match(await page.locator('.mqh-browse').textContent(),/337 movies/);checks++;
  await page.evaluate(()=>window.serviceRowsTest.Browse.close({fromUrl:true}));assert(await more.evaluate(node=>node===document.activeElement));checks++;
  await rows.nth(1).scrollIntoViewIfNeeded();await page.waitForFunction(()=>document.querySelectorAll('.mqh-service-row')[1].querySelectorAll('.mqh-card[data-id]').length===24);checks++;
  assert.deepEqual(errors,[],`${engine}/${width} page errors`);checks++;await page.close();
 }}finally{await browser.close();}
 console.log(`${engine}: ${checks} service-row lazy browser checks passed`);
}
main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
