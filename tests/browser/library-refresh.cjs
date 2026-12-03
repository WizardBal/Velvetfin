'use strict';
// Real layout, focus and navigation checks for notification-driven refresh.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright=require('../../tools/test-deps/node_modules/playwright');
const assets=path.join(root,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const {assetPath}=require('../../tools/test_assets.cjs');
const source=require('../../tools/source-fixture.cjs').injectRuntimeExports(fs.readFileSync(assetPath('velvetfin.js',__filename),'utf8'), 'window.refreshTest={Home,Browse,Visibility,CardImages};\n');
const css=fs.readFileSync(assetPath('home.css',__filename),'utf8');
const {paginateBrowse}=require('../../plugin/tools/rig/e2e/journeys-extra');
const html=`<!doctype html><html class="layout-desktop" style="--mq-bg-rgb:11 12 15;--mq-raised-rgb:27 28 34;--mq-text-rgb:255 255 255;--mq-dim-rgb:190 190 190"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><link id="velvetfin-theme" rel="stylesheet">
<script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["latestMovies"],"heroSource":"latest"}</script>
<style>body{margin:0;background:#111;color:white}.hide,[hidden]{display:none!important}.page{padding-top:64px;min-height:100vh}.skinHeader{height:64px;position:fixed;top:0;left:0;right:0;z-index:100;background:#333}${css} .mqh-hero{height:160px!important}</style></head>
<body><header class="skinHeader"><button class="headerUserButton">User</button></header><div id="indexPage" class="page"><div id="homeTab"></div></div>
<script>
const movies=Array.from({length:240},(_,i)=>({Id:'movie'+i,Name:'Movie '+i,Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'p'},BackdropImageTags:['b'],UserData:{}}));
let heldViews;
window.armRefreshViews=()=>{
 if(heldViews)throw Error('The previous fixture library response is still held');
 const client=window.ApiClient,uid=client.getCurrentUserId(),server=client.serverId();
 let release;
 const response=new Promise(resolve=>{release=resolve;});
 const hold={client,uid,server,response,entered:false};
 heldViews=window.refreshViews=hold;
 window.releaseRefreshViews=()=>{heldViews=null;release();};
};
window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getUrl:(p,params)=>{const u=new URL('/'+p,location.origin);for(const [k,v] of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},
 subscribe:(types,cb)=>{if(!types.includes('LibraryChanged'))return()=>{};window.notifyLibrary=cb;return()=>{if(window.notifyLibrary===cb)delete window.notifyLibrary;};},ajax:async()=>({}),getItem:async()=>movies[0],
 getJSON:async raw=>{const u=new URL(raw,location.origin),p=u.pathname;if(p.includes('DisplayPreferences'))return {CustomPrefs:{home:'on',hero:'latest',libsCustom:'1',libsHidden:'secret'}};
 if(p.includes('Velvetfin/Settings'))return {defaultHidden:[]};if(p.includes('UserViews')){
  const hold=heldViews;
  if(hold&&u.searchParams.get('userId')===hold.uid&&window.ApiClient===hold.client&&hold.client.serverId()===hold.server){hold.entered=true;await hold.response;}
  return {Items:[{Id:'secret',Name:'Hidden',CollectionType:'movies'},{Id:'movies',Name:'Movies',CollectionType:'movies'}]};
 }
 if(p.endsWith('/Items')){const items=u.searchParams.get('ParentId')==='secret'?[]:movies,start=Number(u.searchParams.get('StartIndex')||0),limit=Number(u.searchParams.get('Limit')||100);return {Items:items.slice(start,start+limit),TotalRecordCount:items.length};}
 return {Items:[],TotalRecordCount:0};}};</script></body></html>`;

async function exercise(engine,mobile){
 const browser=await playwright[engine].launch({headless:true});
 const context=await browser.newContext(mobile?{viewport:{width:412,height:915},deviceScaleFactor:2.625,isMobile:true,hasTouch:true}:{viewport:{width:1280,height:720}});
 try{
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(!route.request().url().startsWith('https://fixture.invalid/web/'))return route.abort();const chunk=/^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(url.pathname);if(chunk)return route.fulfill({status:200,contentType:'application/javascript; charset=utf-8',body:fs.readFileSync(assetPath(chunk[1]+'.js',__filename),'utf8')});return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});});
  await page.goto('https://fixture.invalid/web/index.html#/home');await page.addScriptTag({content:source});
  await page.waitForSelector('.mqh-rows .mqh-card .mqh-hit',{state:'attached',timeout:12000});
  await page.locator('.mqh-rows .mqh-card .mqh-hit').first().focus();
  await page.evaluate(()=>window.notifyLibrary());
  assert(await page.locator('.mqh-rows .mqh-card .mqh-hit').count()>0,'a library change leaves Home on screen');
  assert.equal(await page.locator('.mqh-refresh').count(),0,'Home never shows the blocking status for a plain library change');
  // The blocking status now appears on Home only while the settings themselves are unknown.
  await page.evaluate(()=>{const v=window.refreshTest.Visibility,known=v.settingsKnown;window.settingsReturn=()=>{v.settingsKnown=known;};v.settingsKnown=()=>false;window.notifyLibrary();});
  const status=page.locator('.mqh-refresh [role="status"]');await status.waitFor({state:'visible'});
  assert.equal(await status.evaluate(node=>document.activeElement===node),true,'focus follows removed Home content');
  const statusHit=await status.evaluate(node=>{const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+3,r.top+r.height/2);return{top:r.top,bottom:r.bottom,visible:!!hit&&(hit===node||node.contains(hit))};});
  assert(statusHit.top>=64&&statusHit.visible,'refresh status must not be obscured by the fixed app header: '+JSON.stringify(statusHit));
  const statusLayout=await status.evaluate(message=>{
   const root=message.closest('.mqh-root'), box=message.closest('.mqh-refresh'), content=message.parentElement;
   const read=(start,end,inline,block)=>{
    const value=(node,property)=>parseFloat(getComputedStyle(node)[property]);
    return [value(root,'margin'+start),value(root,'min'+block),value(root,'padding'+end),
     value(box,'padding'+start),value(box,'padding'+end),value(box,'padding'+inline),
     value(content,start.toLowerCase()),value(message,'margin'+end)];
   };
   const horizontal=read('Top','Bottom','Left','Height');
   root.style.writingMode='vertical-rl';
   const vertical=read('Right','Left','Top','Width');
   root.style.removeProperty('writing-mode');
   const style=getComputedStyle(root);
   return {horizontal,vertical,overflow:[style.overflowX,style.overflowY]};
  });
  for(const [index,expected] of statusLayout.horizontal.entries()){
   assert(Math.abs(statusLayout.vertical[index]-expected)<=1/64,`Home refresh layout ${index} follows the writing mode`);
  }
  assert.deepEqual(statusLayout.overflow,['clip','visible'],'Home clips sideways overflow without shortening vertical scrolling');
  assert.equal(await page.locator('.mqh-root .mqh-card').count(),0,'stale titles are removed');
  await page.evaluate(()=>window.settingsReturn());
  await page.getByRole('button',{name:'Retry now'}).focus();await page.keyboard.press('Enter');await page.waitForSelector('.mqh-rows .mqh-card .mqh-hit',{state:'attached'});
  assert.equal(await page.locator('.mqh-root').evaluate(node=>document.activeElement===node),true,'Home regains keyboard focus after retry');
  await page.evaluate(()=>window.refreshTest.Browse.open('latestMovies'));await page.waitForSelector('.mqh-browse .mqh-hit',{state:'attached'});
  for(let i=0;i<3;i++){
   const count=await page.locator('.mqh-browse .mqh-card').count();
   await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));
   await page.waitForFunction(previous=>document.querySelectorAll('.mqh-browse .mqh-card').length>previous,count);
  }
  const loaded=await page.locator('.mqh-browse .mqh-card').count();assert(loaded>96,'feed must have multiple pages loaded');
  await page.locator('.mqh-browse .mqh-hit').first().focus();await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight/2));
  const homeRoot=page.locator('#indexPage:not(.hide) .mqh-root');
  await homeRoot.evaluate(node=>node.style.setProperty('min-height','1px','important'));
  const inlineMinHeight=()=>homeRoot.evaluate(node=>[node.style.getPropertyValue('min-height'),node.style.getPropertyPriority('min-height')]);
  const previousScroll=await page.evaluate(()=>window.scrollY);assert(previousScroll>0,'feed fixture must scroll');
  await page.evaluate(()=>{window.armRefreshViews();window.notifyLibrary();});
  try{
   await page.waitForFunction(()=>window.refreshViews.entered,null,{timeout:12000});
   assert.equal(await status.evaluate(node=>document.activeElement===node),true,'focus follows removed See all content');
   const refreshingScroll=await page.evaluate(()=>window.scrollY);
   assert(Math.abs(refreshingScroll-previousScroll)<=2,`status preserves scroll while refreshing: ${previousScroll} -> ${refreshingScroll}`);
   const scrolledStatus=await status.evaluate(node=>{const r=node.getBoundingClientRect(),hit=document.elementFromPoint(r.left+3,r.top+r.height/2);return{top:r.top,visible:!!hit&&(hit===node||node.contains(hit))};});
   assert(scrolledStatus.top>=64&&scrolledStatus.visible,'refresh status remains visible while scrolled: '+JSON.stringify(scrolledStatus));
   assert(await page.getByRole('button',{name:'Back to Home'}).isVisible());
   assert.equal(await page.locator('.mqh-root .mqh-card').count(),0,'the held refresh cannot republish stale cards');
   assert.deepEqual(await inlineMinHeight(),['1px','important'],'status replacement restores the original inline height');
  }finally{await page.evaluate(()=>window.releaseRefreshViews());}
  await page.waitForSelector('.mqh-browse .mqh-hit',{state:'attached'});
  await page.waitForFunction(previous=>document.querySelectorAll('.mqh-browse .mqh-card').length>=previous,loaded);
  await page.waitForTimeout(850);
  assert(Math.abs((await page.evaluate(()=>window.scrollY))-previousScroll)<=2,'fresh pages restore the deep scroll position');
  assert.match(await page.evaluate(()=>location.hash),/mq=latestMovies/);
  assert.equal(await page.locator('.mqh-browse-title').evaluate(node=>document.activeElement===node),true,'refreshed feed title regains focus');
  assert.deepEqual(await inlineMinHeight(),['1px','important'],'feed replacement restores the original inline height');
  await homeRoot.evaluate(node=>node.style.removeProperty('min-height'));
  await page.evaluate(()=>{const original=window.scrollTo;window.refreshScrollCalls=[];window.scrollTo=function(){window.refreshScrollCalls.push([...arguments]);return original.apply(window,arguments);};window.notifyLibrary();window.dispatchEvent(new WheelEvent('wheel'));window.refreshTest.Home.refreshAll();});
  await page.waitForSelector('.mqh-browse .mqh-hit',{state:'attached'});await page.waitForTimeout(850);
  assert.deepEqual(await page.evaluate(()=>window.refreshScrollCalls),[],'user input cancels all later restoration scrolls');
  await page.locator('.headerUserButton').focus();await page.evaluate(()=>window.notifyLibrary());
  assert.equal(await page.locator('.headerUserButton').evaluate(node=>document.activeElement===node),true,'notification keeps external focus');
  await page.evaluate(()=>window.refreshTest.Home.refreshAll());await page.waitForSelector('.mqh-browse .mqh-hit',{state:'attached'});
  assert.equal(await page.locator('.headerUserButton').evaluate(node=>document.activeElement===node),true,'feed reload does not steal external focus');
  await page.evaluate(()=>{window.armRefreshViews();window.notifyLibrary();});
  try{
   await page.getByRole('button',{name:'Back to Home'}).focus();
   await page.evaluate(()=>{
    const back=history.back;
    const held={calls:0,release(){history.back=back;if(held.calls)back.call(history);}};
    history.back=()=>{held.calls++;};
    window.heldRefreshBack=held;
   });
   await page.keyboard.press('Enter');
   await page.keyboard.press('Enter');
   assert.equal(await page.evaluate(()=>window.heldRefreshBack.calls),1,'rapid Enter presses request one native history entry');
  }finally{
   await page.evaluate(()=>{window.heldRefreshBack?.release();window.releaseRefreshViews();});
  }
  await page.waitForFunction(()=>!new URLSearchParams(location.hash.split('?')[1]||'').has('mq'));
  await page.waitForSelector('.mqh-rows .mqh-card .mqh-hit',{state:'attached'});
  assert.deepEqual(await inlineMinHeight(),['',''],'subsequent refreshes leave no temporary height behind');
  assert.deepEqual(errors,[]);console.log(`PASS ${engine} ${mobile?'mobile':'desktop'}: refresh status, focus, retry and feed Back`);
  await page.close();
  await exerciseDeep(context,engine,mobile,false);
  await exerciseDeep(context,engine,mobile,true);
 }finally{await context.close();await browser.close();}
}

function deepHtml(hidden){
 return html.replace(/<script>\s*const movies=[\s\S]*?<\/script>/,`<script>
const movies=Array.from({length:1207},(_,i)=>({Id:'deep'+i,Name:'Deep '+i,SortName:'Deep '+String(i).padStart(5,'0'),Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'p'},BackdropImageTags:['b'],UserData:{}}));
const state=window.deepState={phase:'initial',hiddenOnly:[],shared:null,hold:false,waiting:false,fail:false,reads:[],release:null};
const subscriptions=new Map();
window.notifyLibrary=()=>subscriptions.get('LibraryChanged')();
window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getUrl:(p,params)=>{const u=new URL('/'+p,location.origin);for(const [k,v] of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},
 subscribe:(types,cb)=>{for(const type of types)subscriptions.set(type,cb);return()=>{for(const type of types)if(subscriptions.get(type)===cb)subscriptions.delete(type);};},ajax:async()=>({}),getItem:async(_uid,id)=>movies.find(item=>item.Id===id),
 getJSON:async raw=>{const u=new URL(raw,location.origin),p=u.pathname,q=u.searchParams;
 if(p.includes('DisplayPreferences'))return {CustomPrefs:{home:'on',hero:'latest',libsCustom:'1',libsHidden:${hidden?"'secret'":"''"}}};
 if(p.includes('Velvetfin/Settings'))return {defaultHidden:[]};
 if(p.includes('UserViews'))return {Items:[{Id:'secret',Name:'Hidden',CollectionType:'movies'},{Id:'movies',Name:'Movies',CollectionType:'movies'}]};
 if(p.endsWith('/Items')){
  const parent=q.get('ParentId'),start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit')||100),verify=parent==='movies'&&limit===5000&&q.get('EnableImages')==='false';
  state.reads.push({parent,start,limit,verify,phase:state.phase});
  if(verify&&state.hold){state.waiting=true;await new Promise(resolve=>{state.release=resolve;});state.waiting=false;}
  if(verify&&state.fail)throw Error('visible membership unavailable');
  let items=parent==='secret'?movies.filter(item=>state.phase!=='initial'&&(state.hiddenOnly.includes(item.Id)||state.shared===item.Id)):movies;
  if(parent==='movies'&&state.phase!=='initial')items=items.filter(item=>!state.hiddenOnly.includes(item.Id));
  if(!${hidden}&&state.phase!=='initial')items=[{...movies[0],Id:'inserted',Name:'Inserted'},...movies.slice(1)];
  if(q.has('Ids'))items=items.filter(item=>q.get('Ids').split(',').includes(item.Id));
  return {Items:items.slice(start,start+limit),TotalRecordCount:items.length};
 }
 return {Items:[],TotalRecordCount:0};}};
</script>`);
}

async function exerciseDeep(context,engine,mobile,hidden){
 const page=await context.newPage(),errors=[],imageRequests=[];
 page.on('pageerror',error=>errors.push(error.message));
 // Actual image loads make one card cached/active while distant cards retain
 // deferred sources. Already-started requests are allowed to finish.
 const picture='<svg xmlns="http://www.w3.org/2000/svg" width="80" height="120"><rect width="80" height="120" fill="#546789"/></svg>';
 await page.route('**/*',route=>{
  const request=route.request(),url=new URL(request.url()),image=/^\/Items\/([^/]+)\/Images\//.exec(url.pathname);
  const chunk=/^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(url.pathname);
  if(chunk)return route.fulfill({status:200,contentType:'application/javascript; charset=utf-8',body:fs.readFileSync(assetPath(chunk[1]+'.js',__filename),'utf8')});
  if(image){imageRequests.push(decodeURIComponent(image[1]));return route.fulfill({status:200,contentType:'image/svg+xml',headers:{'Cache-Control':'public, max-age=31536000'},body:picture});}
  if(url.pathname.startsWith('/web/'))return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:deepHtml(hidden)});
  return route.abort();
 });
 try{
  await page.goto('https://deep-refresh.invalid/web/index.html#/home');await page.addScriptTag({content:source});
  await page.waitForSelector('.mqh-rows .mqh-card .mqh-hit',{state:'attached',timeout:12000});
  await page.evaluate(()=>window.refreshTest.Browse.open('latestMovies'));
  await page.waitForSelector('.mqh-browse .mqh-card[data-id]',{state:'attached'});
  await page.evaluate(async()=>{
   const browse=window.refreshTest.Browse;
   for(let pass=0;pass<80&&browse.state.items.length<1104&&!browse.state.done;pass++){
    if(!browse.state.loading)await browse.load();
    else await new Promise(resolve=>setTimeout(resolve,0));
   }
   if(browse.state.items.length<=960)throw Error('deep fixture failed to load more than 960 unique cards');
   const grid=browse.node._ui.grid,r=grid.getBoundingClientRect();window.scrollTo(0,window.scrollY+r.top+r.height*0.8);
  });
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('.mqh-browse .mqh-card')).some(card=>{
   const r=card.getBoundingClientRect(),img=card.querySelector('img[src]');return r.bottom>64&&r.top<innerHeight&&img&&img.complete&&img.naturalWidth>0;
  }));
  const before=await page.evaluate(requested=>{
   const browse=window.refreshTest.Browse,cards=Array.from(browse.node._ui.grid.children),active=cards.find(card=>{
    const r=card.getBoundingClientRect(),img=card.querySelector('img[src]');return r.bottom>64&&r.top<innerHeight&&img&&img.complete&&img.naturalWidth>0;
   }),deferred=cards.find(card=>card.querySelector('img[data-mqh-src]:not([src])')&&!requested.includes(card.dataset.id));
   if(!active||!deferred)throw Error('expected both a loaded active image and a deferred offscreen image');
   const shared=cards.find(card=>card!==active&&card!==deferred);
   window.deepOriginalNode=browse.node;window.deepOriginalCard=cards[0];
   return {ids:cards.map(card=>card.dataset.id),y:scrollY,active:active.dataset.id,deferred:deferred.dataset.id,shared:shared.dataset.id};
  },imageRequests);
  assert(before.ids.length>960);assert(new Set(before.ids).size===before.ids.length);assert(before.y>10000,'fixture must exercise a genuinely deep document scroll');
  assert(imageRequests.includes(before.active),'the active image was actually requested and loaded');
  assert(!imageRequests.includes(before.deferred),'the distant image has not started a request');

  if(!hidden){
   await page.evaluate(()=>{window.deepState.phase='changed';window.notifyLibrary();window.notifyLibrary();});
   await page.waitForTimeout(5200);
   const retained=await page.evaluate(()=>({same:window.refreshTest.Browse.node===window.deepOriginalNode,first:window.refreshTest.Browse.node._ui.grid.firstChild===window.deepOriginalCard,
    ids:window.refreshTest.Browse.state.items.map(item=>item.Id),y:scrollY,invalid:window.refreshTest.Browse.state._libraryInvalid,pill:!window.refreshTest.Browse.node._ui.update.hidden}));
   assert(retained.same&&retained.first,'no-hidden notifications retain the actual loaded DOM beyond the coalescing timer');
   assert.deepEqual(retained.ids,before.ids);assert(retained.invalid&&retained.pill);
   assert(Math.abs(retained.y-before.y)<=2,'the real deep scroll remains unchanged without hidden libraries');
   const server={};
   const feed=await paginateBrowse(page,server);
   assert.deepEqual(feed,{key:'latestMovies',cards:1207,end:'That’s everything.',done:true});
   assert.deepEqual(server.browseRefresh,{key:'latestMovies',cardsBefore:before.ids.length,cardsAfter:1207});
   await page.waitForFunction(()=>window.refreshTest.Browse.state.items[0]?.Id==='inserted'&&!window.refreshTest.Browse.state.loading);
   assert.equal(await page.evaluate(()=>window.deepOriginalNode._ui.grid.contains(window.deepOriginalCard)),false);
  }else{
   const requestBoundary=imageRequests.length;
   const immediate=await page.evaluate(({active,deferred,shared})=>{
    const s=window.deepState;s.phase='changed';s.hiddenOnly=[active,deferred];s.shared=shared;s.hold=true;
    window.deepPrivacyLeaks=[];
    const inspect=()=>{for(const id of s.hiddenOnly)if(document.querySelector('.mqh-root [data-id="'+id+'"]')||Array.from(document.querySelectorAll('.mqh-root img[src]')).some(img=>img.src.includes('/Items/'+id+'/Images/')))window.deepPrivacyLeaks.push(id);};
    window.deepPrivacyObserver=new MutationObserver(inspect);window.deepPrivacyObserver.observe(document.querySelector('.mqh-root'),{subtree:true,childList:true,attributes:true,attributeFilter:['src']});
    window.notifyLibrary();inspect();
    return {connected:window.deepOriginalNode.isConnected,cards:document.querySelectorAll('.mqh-root .mqh-card[data-id]').length,pending:window.refreshTest.CardImages.pending.size,y:scrollY};
   },before);
   assert(!immediate.connected);assert.equal(immediate.cards,0);assert.equal(immediate.pending,0);
   assert(Math.abs(immediate.y-before.y)<=2,'concealing a >960-card list must not clamp deep scroll');
   await page.waitForFunction(()=>window.deepState.waiting&&window.refreshTest.Browse.state?.loading);
   await page.waitForTimeout(200);
   const delayed=await page.evaluate(()=>({ids:Array.from(document.querySelectorAll('.mqh-root [data-id]'),node=>node.dataset.id),leaks:window.deepPrivacyLeaks.slice(),y:scrollY}));
   assert(!delayed.ids.includes(before.active)&&!delayed.ids.includes(before.deferred));assert.deepEqual(delayed.leaks,[]);
   assert(Math.abs(delayed.y-before.y)<=2,`the concealed snapshot retains enough height during delayed verification: ${before.y} -> ${delayed.y}`);
   assert(!imageRequests.slice(requestBoundary).some(id=>id===before.active||id===before.deferred),'concealed cards start no new image requests');
   await page.evaluate(()=>{window.deepState.hold=false;window.deepState.release();});
   const expected=before.ids.filter(id=>id!==before.active&&id!==before.deferred);
   await page.waitForFunction(count=>window.refreshTest.Browse.state?._libraryInvalid&&window.refreshTest.Browse.state.items.length===count,expected.length);
   await page.waitForTimeout(250);
   const restored=await page.evaluate(()=>({ids:Array.from(window.refreshTest.Browse.node._ui.grid.children,node=>node.dataset.id),y:scrollY,leaks:window.deepPrivacyLeaks.slice()}));
   assert.deepEqual(restored.ids,expected);assert(restored.ids.includes(before.shared),'membership in both hidden and visible libraries remains visible');
   assert.deepEqual(restored.leaks,[]);assert(Math.abs(restored.y-before.y)<=2,'verified >960-card content restores the original real scroll');
   assert(!imageRequests.slice(requestBoundary).some(id=>id===before.active||id===before.deferred),'hidden-only IDs never start fresh image requests after verification');

   await page.evaluate(()=>{window.deepState.hold=true;window.deepState.fail=true;window.notifyLibrary();window.refreshTest.Home.refreshAll();});
   await page.waitForFunction(()=>window.deepState.waiting&&window.refreshTest.Browse.state?.loading);
   await page.evaluate(()=>{window.deepState.hold=false;window.deepState.release();});
   await page.waitForFunction(()=>window.refreshTest.Browse.state?.error&&!window.refreshTest.Browse.state.loading);
   const failed=await page.evaluate(()=>{const ui=window.refreshTest.Browse.node._ui;return {
    cards:ui.grid.children.length,items:window.refreshTest.Browse.state.items.length,images:ui.grid.querySelectorAll('img').length,
    skeletonHidden:ui.skel.hidden,retry:!!ui.end.querySelector('button'),leaks:window.deepPrivacyLeaks.slice()
   };});
   assert.equal(failed.cards,0,'failed membership verification leaves the actual title grid empty');
   assert.equal(failed.items,0);assert.equal(failed.images,0);assert(failed.skeletonHidden&&failed.retry);
   assert.deepEqual(failed.leaks,[],'failure never reattaches any hidden-only card or artwork');
   await page.evaluate(()=>{window.deepState.fail=false;window.deepRetryReadIndex=window.deepState.reads.length;window.refreshTest.Browse.node._ui.end.querySelector('button').click();});
   await page.waitForFunction(()=>window.refreshTest.Browse.state?.items.length>=48&&!window.refreshTest.Browse.state.error&&!window.refreshTest.Browse.state.loading);
   assert.equal(await page.evaluate(()=>window.deepState.reads.slice(window.deepRetryReadIndex).find(read=>read.limit===48).start),0,'Retry starts a new current feed page at offset zero');
   assert.deepEqual(await page.evaluate(()=>window.deepPrivacyLeaks),[]);
   assert(!imageRequests.slice(requestBoundary).some(id=>id===before.active||id===before.deferred),'retry does not request artwork for hidden-only IDs');
  }
  assert.deepEqual(errors,[]);console.log(`PASS ${engine} ${mobile?'mobile':'desktop'}: >960-card ${hidden?'hidden conceal/verify/shared/images/retry':'no-hidden DOM/scroll/explicit Refresh'}`);
 }finally{await page.close();}
}
(async()=>{for(const [engine,mobile] of [['chromium',false],['firefox',false],['webkit',false],['chromium',true]])await exercise(engine,mobile);})()
 .catch(error=>{console.error(error.stack||error);process.exitCode=1;});
