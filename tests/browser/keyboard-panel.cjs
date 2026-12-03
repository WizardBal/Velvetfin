'use strict';
// Check keyboard navigation and focus inside Customize in each browser.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');const playwright=require('../../tools/test-deps/node_modules/playwright');
const {assetPath}=require('../../tools/test_assets.cjs');
const files=[path.relative(root,__filename),'tools/browser/offline_launch.cjs','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.js','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/theme-core.css','plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.css'];
const fingerprint=()=>JSON.stringify(files.map(name=>[name,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex')]));
const before=fingerprint(),js=fs.readFileSync(path.join(root,files[2]),'utf8'),customizeJs=fs.readFileSync(path.join(root,files[3]),'utf8'),css=fs.readFileSync(path.join(root,files[5]),'utf8')+fs.readFileSync(path.join(root,files[4]),'utf8')+fs.readFileSync(path.join(root,files[6]),'utf8');
const html=`<!doctype html><html class="layout-desktop"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link id="velvetfin-theme" rel="stylesheet"><script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["latestMovies"],"heroSource":"latest"}</script><style>:root{--mq-accent-rgb: 100 150 255;--mq-focus-rgb: 100 150 255;--mq-raised-rgb: 27 28 34}body{margin:0;background:#111;color:white}.hide,[hidden]{display:none!important}.skinHeader{height:64px;position:fixed;top:0;left:0;right:0;z-index:100;background:#333}.page{padding-top:64px;min-height:100vh}${css}</style></head>
<body><header class="skinHeader"><button class="headerUserButton">User</button></header><div id="indexPage" class="page"><div id="homeTab"></div></div><script>
const movies=Array.from({length:70},(_,i)=>({Id:'movie'+i,Name:'Movie '+i,Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'p'},BackdropImageTags:['b'],UserData:{}}));
window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getUrl:(p,params)=>{const u=new URL('/'+p,location.origin);for(const [k,v] of Object.entries(params||{}))u.searchParams.set(k,v);return u.href;},subscribe:()=>()=>{},ajax:async()=>({}),getItem:async()=>movies[0],
getJSON:async raw=>{const u=new URL(raw,location.origin),p=u.pathname;if(p.includes('DisplayPreferences'))return {CustomPrefs:{home:'on',hero:'latest'}};if(p.includes('Velvetfin/Settings'))return {defaultHidden:[]};if(p.includes('UserViews'))return {Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]};if(p.endsWith('/Items')){const start=Number(u.searchParams.get('StartIndex')||0),limit=Number(u.searchParams.get('Limit')||100);return {Items:movies.slice(start,start+limit),TotalRecordCount:movies.length};}return {Items:[],TotalRecordCount:0};}};</script></body></html>`;

// Source-bound fixture: customize dialog in a simulated Jellyfin shell, not a native client.
async function run(engine) {
 const browser=await playwright[engine].launch({headless:true});
 try {
  const page=await browser.newPage({viewport:{width:1280,height:720}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(!route.request().url().startsWith('https://fixture.invalid/web/'))return route.abort();const chunk=/^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(url.pathname);if(chunk)return route.fulfill({status:200,contentType:'application/javascript; charset=utf-8',body:fs.readFileSync(assetPath(chunk[1]+'.js',__filename),'utf8')});return route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html});});
  await page.goto('https://fixture.invalid/web/index.html#/home');await page.addScriptTag({content:customizeJs});await page.addScriptTag({content:js});
  const opener=page.locator('.mqx-hbtn').first();await opener.waitFor({state:'visible'});
  // Start before the header and navigate to Customize using real Tab presses.
  await page.evaluate(()=>document.activeElement.blur());
  let reached=false;
  for(let i=0;i<40;i++){await page.keyboard.press('Tab');if(await opener.evaluate(e=>e===document.activeElement)){reached=true;break;}}
  assert(reached,'Tab must reach Customize');
  async function focusedVisible(){return page.evaluate(()=>{const e=document.activeElement,s=getComputedStyle(e),r=e.getBoundingClientRect();return {tag:e.tagName,html:e.outerHTML.slice(0,180),visible:r.width>0&&r.height>0&&s.visibility==='visible',focusVisible:e.matches(':focus-visible'),outline:s.outlineStyle,outlineWidth:s.outlineWidth,shadow:s.boxShadow};});}
  let f=await focusedVisible();assert(f.visible&&f.focusVisible&&f.outline!=='none'&&parseFloat(f.outlineWidth)>0,JSON.stringify(f));
  await page.keyboard.press('Enter');const panel=page.locator('.mqx-panel');await panel.waitFor({state:'visible'});
  // Record each currently visible, enabled control and prove sequential keyboard reachability.
  const expected=await panel.evaluate(el=>{const controls=[...el.querySelectorAll('button,input,select,textarea')].filter(n=>n.offsetParent!==null&&!n.disabled);controls.forEach((n,i)=>n.dataset.keyboardFixtureId=String(i));return controls.length;});
  const seen=new Set();
  for(let i=0;i<expected+3;i++){
   const state=await page.evaluate(()=>{const e=document.activeElement,s=getComputedStyle(e),r=e.getBoundingClientRect(),hit=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);return {id:e.dataset.keyboardFixtureId,html:e.outerHTML.slice(0,180),inside:!!e.closest('.mqx-panel'),visible:r.width>0&&r.height>0&&s.visibility==='visible'&&!!hit&&(e.contains(hit)||hit.contains(e)),focusVisible:e.matches(':focus-visible'),outline:s.outlineStyle,width:s.outlineWidth,shadow:s.boxShadow};});
   assert(state.inside&&state.visible&&state.focusVisible,JSON.stringify(state));
   assert((state.outline!=='none'&&parseFloat(state.width)>0)||state.shadow!=='none',`No computed focus indicator: ${JSON.stringify(state)}`);
   assert(state.id!==undefined,`Tab stopped on something that is not a control: ${state.html}`);seen.add(state.id);await page.keyboard.press('Tab');
  }
  assert.equal(seen.size,expected,'Tab reaches all initially visible enabled panel controls');
  const back=new Set();
  for(let i=0;i<expected+3;i++){const id=await page.evaluate(()=>document.activeElement.dataset.keyboardFixtureId);if(id!==undefined)back.add(id);await page.keyboard.press('Shift+Tab');}
  assert.equal(back.size,expected,'Shift+Tab reaches all initially visible enabled panel controls');
  // A control half under the footer comes fully into view on Tab, and stays put for a mouse press. Firefox leaves one it can partly see.
  const halfHidden=()=>page.evaluate(()=>{const body=document.querySelector('.mqx-body'),controls=[...body.querySelectorAll('button,input,select,textarea')].filter(n=>n.offsetParent!==null&&!n.disabled),target=controls.at(-1),r=target.getBoundingClientRect();body.scrollTop+=r.top+r.height/2-body.getBoundingClientRect().bottom;const box=target.getBoundingClientRect(),limit=body.getBoundingClientRect().bottom;controls.at(-2).focus({preventScroll:true});window.__halfTarget=target;return {hidden:box.bottom>limit+1&&box.top<limit-1,x:box.left+box.width/2,y:box.top+4,scrollTop:body.scrollTop};});
  const start=await halfHidden();assert(start.hidden,'the last control starts half under the footer');await page.keyboard.press('Tab');
  assert(await page.evaluate(()=>{const target=window.__halfTarget,box=target.getBoundingClientRect();return document.activeElement===target&&box.bottom<=document.querySelector('.mqx-body').getBoundingClientRect().bottom+.5;}),'Tab brings a half-hidden control fully into view');
  const pressed=await halfHidden();await page.mouse.move(pressed.x,pressed.y);await page.mouse.down();assert.equal(await page.evaluate(()=>document.querySelector('.mqx-body').scrollTop),pressed.scrollTop,'a mouse press leaves the panel where it is');await page.mouse.up();await panel.locator('button').first().focus();
  await page.keyboard.press('Escape');await panel.waitFor({state:'detached'});assert(await opener.evaluate(e=>document.activeElement===e),'Escape restores focus to opener');
  await page.keyboard.press('Space');await panel.waitFor({state:'visible'});await page.keyboard.press('Escape');await panel.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);console.log(`PASS ${engine}: Tab, focus indicators, Enter, Space and Escape on Customize dialog (${expected} initial controls)`);
 }finally{await browser.close();}
}
(async()=>{for(const engine of (process.argv.slice(2).length?process.argv.slice(2):['chromium','firefox','webkit']))await run(engine);if(before!==fingerprint())throw Error('Browser inputs changed during validation');})().catch(error=>{console.error(error.stack||error);process.exitCode=1;});

