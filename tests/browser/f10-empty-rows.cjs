'use strict';
// Browser-level F-10: real CSS/layout with an in-memory Jellyfin-style API.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright=require('../../tools/test-deps/node_modules/playwright');
const files=[path.relative(root,require('../../tools/test_assets.cjs').assetPath('velvetfin.js',__filename)).replaceAll('\\','/'),path.relative(root,require('../../tools/test_assets.cjs').assetPath('home.css',__filename)).replaceAll('\\','/'),'tests/browser/f10-empty-rows.cjs','tools/browser/offline_launch.cjs'];
const capture=()=>Object.fromEntries(files.map(file=>[file,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')]));
const source=require('../../tools/source-fixture.cjs').injectRuntimeExports(fs.readFileSync(path.join(root,files[0]),'utf8'), 'window.emptyRowsTest={Home};\n');
const css=fs.readFileSync(path.join(root,files[1]),'utf8');
const html=`<!doctype html><html class="layout-desktop" style="--mq-bg-rgb:11 12 15;--mq-raised-rgb:27 28 34;--mq-text-rgb:255 255 255;--mq-dim-rgb:190 190 190"><head>
<meta name="viewport" content="width=device-width, initial-scale=1"><link id="velvetfin-theme" rel="stylesheet">
<script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["continue","mylist","rewatch","latestMovies"],"heroSource":"latest"}</script>
<style>body{margin:0;background:#111;color:white}.hide,[hidden]{display:none!important}.page{min-height:100vh}.skinHeader{height:48px}${css} .mqh-hero{height:160px!important}</style></head>
<body><header class="skinHeader"><button class="headerUserButton">User</button></header><div id="indexPage" class="page"><div id="homeTab"></div></div>
<script>
window.live={continue:[],mylist:[],rewatch:[]};
window.movies=Array.from({length:6},(_,i)=>({Id:'movie'+i,Name:'Movie '+i,Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'p'},BackdropImageTags:['b'],UserData:{}}));
window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getUrl:(p,params)=>{const u=new URL('/'+p,location.origin);for(const [k,v] of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},
 subscribe:()=>()=>{},ajax:async()=>({}),getItem:async()=>movies[0],getJSON:async raw=>{const u=new URL(raw,location.origin),p=u.pathname;
 if(p.includes('DisplayPreferences'))return {CustomPrefs:{home:'on',hero:'latest'}};
 if(p.includes('Velvetfin/Settings'))return {defaultHidden:[]};
 if(p.includes('UserViews'))return {Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]};
 if(p.endsWith('UserItems/Resume'))return {Items:window.live.continue};
 if(p.endsWith('Shows/NextUp'))return {Items:[]};
 if(p.endsWith('/Items')){const rows=u.searchParams.get('IsFavorite')==='true'?window.live.mylist:u.searchParams.get('Filters')==='IsPlayed'?window.live.rewatch:movies;
  return {Items:rows,TotalRecordCount:rows.length};}
 return {Items:[],TotalRecordCount:0};}};</script></body></html>`;

for(const [engine,mobile] of [['chromium',false],['firefox',false],['webkit',false],['chromium',true]])test(`${engine} ${mobile?'mobile':'desktop'}: empty live rows retain position without layout space`,async()=>{
 const before=capture(),browser=await playwright[engine].launch({headless:true});
 const context=await browser.newContext(mobile?{viewport:{width:412,height:915},deviceScaleFactor:2.625,isMobile:true,hasTouch:true}:{viewport:{width:1280,height:720}});
 try{
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>route.request().url().startsWith('https://fixture.invalid/web/')?route.fulfill({status:200,contentType:'text/html',body:html}):route.abort());
  await page.goto('https://fixture.invalid/web/index.html#/home');await page.addScriptTag({content:source});
  await page.waitForSelector('.mqh-row[data-row="latestMovies"] .mqh-card[data-id]',{state:'attached',timeout:12000});
  const state=()=>page.evaluate(()=>{
   const root=document.querySelector('.mqh-rows'),rows=Array.from(root.children).filter(node=>node.classList.contains('mqh-row'));
   return rows.map(node=>({key:node.dataset.row,hidden:node.hidden,height:node.getBoundingClientRect().height,margin:getComputedStyle(node).marginTop,cards:node.querySelectorAll('.mqh-card[data-id]').length}));
  });
  let rows=await state();assert.deepEqual(rows.map(row=>row.key),['continue','mylist','rewatch','latestMovies']);
  for(const row of rows.slice(0,3)){assert(row.hidden);assert.equal(row.height,0);assert.equal(row.cards,0);}
  assert.equal(rows[3].margin,'0px','the first visible row retains its original top spacing');
  await page.evaluate(async()=>{window.live.continue=[window.movies[0]];window.live.mylist=[window.movies[1]];window.live.rewatch=window.movies.slice(2,5);await window.emptyRowsTest.Home.show(document.getElementById('indexPage'));});
  await page.waitForFunction(()=>['continue','mylist','rewatch'].every(key=>document.querySelector(`.mqh-row[data-row="${key}"]:not([hidden]) .mqh-card[data-id]`)));
  rows=await state();assert.deepEqual(rows.map(row=>row.key),['continue','mylist','rewatch','latestMovies']);
  assert(rows.every(row=>!row.hidden));assert.equal(rows[0].margin,'0px');assert(parseFloat(rows[1].margin)>0);assert(parseFloat(rows[3].margin)>0);
  const rotated=await page.locator('.mqh-rows').evaluate(feed=>{
   const sectionList=[feed,...feed.querySelectorAll(':scope > .mqh-row')];
   const horizontal=sectionList.map(node=>getComputedStyle(node).marginTop);
   feed.style.writingMode='vertical-rl';
   const blockStart=sectionList.map(node=>getComputedStyle(node).marginRight);
   const top=sectionList.map(node=>getComputedStyle(node).marginTop);
   feed.style.removeProperty('writing-mode');
   return {horizontal,blockStart,top};
  });
  for (const [index,margin] of rotated.horizontal.entries()) {
   const expected=parseFloat(margin),actual=parseFloat(rotated.blockStart[index]);
   assert(Math.abs(expected-actual)<=1/64,`feed block margin ${index}: ${actual}px instead of ${expected}px`);
  }
  assert(rotated.top.every(margin=>margin==='0px'),'original top margins do not remain on the inline axis');
  await page.evaluate(async()=>{window.live.continue=[];window.live.mylist=[];window.live.rewatch=[];await window.emptyRowsTest.Home.show(document.getElementById('indexPage'));});
  await page.waitForFunction(()=>['continue','mylist','rewatch'].every(key=>document.querySelector(`.mqh-row[data-row="${key}"][hidden]`)));
  rows=await state();assert.equal(rows[3].margin,'0px','first visible spacing is restored after rows become empty');
  assert.deepEqual(errors,[]);assert.deepEqual(capture(),before,'source inputs changed during browser test');
 }finally{await context.close();await browser.close();}
});
