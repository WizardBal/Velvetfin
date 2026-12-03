'use strict';
// Featured keeps moving after a mouse click on its dots or arrows. Only real keyboard focus holds it still.
// Runs in a real browser with a real mouse: jsdom treats any focus as keyboard focus, so it cannot see this.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const assets=require('../../tools/test_assets.cjs');
const js=fs.readFileSync(assets.assetPath('velvetfin.js',__filename),'utf8'),css=fs.readFileSync(assets.assetPath('home.css',__filename),'utf8');
const source=require('../../tools/source-fixture.cjs').injectRuntimeExports(js,'window.t={Home,CFG};\n');
const SECONDS=1;
const page=`<!doctype html><html class="layout-desktop"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<link id="velvetfin-theme" rel="stylesheet"><script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["latestMovies"],"heroSource":"latest","heroSeconds":${SECONDS}}</script>
<style>body{margin:0;background:#111;color:white}.hide,[hidden]{display:none!important}.page{min-height:100vh}.skinHeader{height:48px}${css} .mqh-hero{height:300px!important}</style></head>
<body><header class="skinHeader"><button class="headerUserButton">User</button></header><div id="indexPage" class="page"><div id="homeTab"></div></div>
<script>const movies=['Aurora','Borealis','Desert','Evergreen','Fjord','Galaxy'].map((name,i)=>({Id:'movie'+i,Name:name,Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'test'},BackdropImageTags:['test'],UserData:{}}));
window.ApiClient={getCurrentUserId:()=>'viewer',serverId:()=>'server',getUrl:p=>'/fixture/'+p,
 getJSON:async u=>u.includes('DisplayPreferences')?{CustomPrefs:{home:'on',hero:'latest'}}:u.includes('Velvetfin/Settings')?{defaultHidden:[]}:u.includes('UserViews')?{Items:[{Id:'movies',Name:'Movies',CollectionType:'movies',Type:'CollectionFolder'}]}:{Items:movies,TotalRecordCount:movies.length},
 ajax:async()=>({}),getItem:async()=>movies[0]};</script></body></html>`;

async function open(t){
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage({viewport:{width:1280,height:720}});
 await tab.route('**/*',route=>route.request().url().startsWith('https://fixture.invalid/web/')?route.fulfill({status:200,contentType:'text/html',body:page}):route.abort());
 await tab.goto('https://fixture.invalid/web/index.html#/home');
 await tab.addScriptTag({content:source});
 await tab.waitForSelector('.mqh-dot',{state:'attached',timeout:12000});
 await tab.waitForFunction(()=>window.t.Home.hero&&window.t.Home.hero.items.length>1);
 return tab;
}
const index=tab=>tab.evaluate(()=>window.t.Home.hero.index);
const away=tab=>tab.mouse.move(1270,710);
const moved=async(tab,from,ms)=>{try{await tab.waitForFunction(v=>window.t.Home.hero.index!==v,from,{timeout:ms});return true;}catch{return false;}};

test('F-12 a mouse click on a dot picks that title, and rotation carries on once the mouse leaves',async t=>{
 const tab=await open(t);
 await tab.locator('.mqh-dot').nth(3).click();
 assert.equal(await index(tab),3,'the dot chose its title');
 assert.equal(await tab.evaluate(()=>document.activeElement.className.includes('mqh-dot')),true,'the click left focus on the dot, which is what used to stop the timer');
 await away(tab);
 assert(await moved(tab,3,SECONDS*1000+1000),'Featured must not stay stuck on the chosen title');
});

test('F-12 a mouse click on an arrow leaves rotation running too',async t=>{
 const tab=await open(t);
 await tab.hover('.mqh-hero');await tab.locator('.mqh-hero-arrow').last().click();
 const after=await index(tab);await away(tab);
 assert(await moved(tab,after,SECONDS*1000+1000));
});

test('F-12 Featured stays still while the mouse rests on it, even after a click',async t=>{
 const tab=await open(t);
 await tab.locator('.mqh-dot').nth(2).click();
 assert.equal(await moved(tab,2,SECONDS*1000+600),false,'the mouse is still over it');
});

test('F-12 real keyboard focus on a dot still holds Featured still after the mouse leaves',async t=>{
 const tab=await open(t);
 await tab.locator('.mqh-dot').nth(1).click();await away(tab);
 await tab.focus('.headerUserButton');await tab.keyboard.press('Tab');
 for(let n=0;n<12&&!await tab.evaluate(()=>!!document.activeElement.closest('.mqh-dots'));n++)await tab.keyboard.press('Tab');
 assert(await tab.evaluate(()=>document.activeElement.matches('.mqh-dot:focus-visible')),'the Tab key reached a dot');
 const held=await index(tab);
 assert.equal(await moved(tab,held,SECONDS*1000+600),false,'a keyboard user keeps the title they are reading');
});

// Reads the bar and the timer at the same instant, so a busy machine cannot fail this.
const gap=tab=>tab.evaluate(()=>{
 const hero=window.t.Home.hero,bar=hero.dots.children[hero.index].getAnimations({subtree:true}).find(a=>a.animationName==='mqh-fill');
 const left=bar.effect.getComputedTiming().endTime-bar.currentTime;
 return {bar:Math.round(left),timer:Math.round(hero.endsAt-performance.now())};
});
const drift=tab=>tab.evaluate(()=>{
 const image=document.querySelector('.mqh-slide.is-active .mqh-slide-art img');
 const animation=image?.getAnimations().find(item=>item.animationName==='mqh-drift');
 return animation&&{state:animation.playState,time:animation.currentTime};
});
const longer=tab=>tab.evaluate(()=>{window.t.CFG.heroSeconds=4;const hero=window.t.Home.hero;hero.go(hero.index+1);});
const together=(left,note)=>assert(Math.abs(left.bar-left.timer)<250,note+': '+JSON.stringify(left));

test('F-12 after a hover the timer finishes with the bar instead of starting over',async t=>{
 const tab=await open(t);await away(tab);await longer(tab);
 await tab.waitForTimeout(1200);await tab.hover('.mqh-hero');await tab.waitForTimeout(600);await away(tab);await tab.waitForTimeout(50);
 const left=await gap(tab);
 assert(left.bar<3300,'the bar kept its place: '+JSON.stringify(left));
 together(left,'a full bar must not sit there waiting for a new countdown');
});

test('F-12 scrolling away and back keeps the bar and the timer together',async t=>{
 const tab=await open(t);await away(tab);await longer(tab);
 await tab.evaluate(()=>{document.body.style.minHeight='4000px';});
 await tab.waitForTimeout(800);
 assert.equal((await drift(tab)).state,'running','visible Featured still animates its backdrop');
 await tab.evaluate(()=>window.scrollTo(0,3000));
 await tab.waitForFunction(()=>!window.t.Home.hero.inView);
 const before=await gap(tab),paused=await drift(tab);
 assert.equal(paused.state,'paused','offscreen Featured releases recurring backdrop animation work');
 await tab.waitForTimeout(900);
 assert(Math.abs(before.bar-(await gap(tab)).bar)<250,'the bar waits while Featured is out of sight');
 assert(Math.abs(paused.time-(await drift(tab)).time)<50,'the backdrop keeps its animation progress while offscreen');
 await tab.evaluate(()=>window.scrollTo(0,0));await tab.waitForFunction(()=>window.t.Home.hero.inView);await tab.waitForTimeout(100);
 const resumed=await drift(tab);
 assert.equal(resumed.state,'running');
 assert(resumed.time>paused.time,'the same backdrop continues on return');
 together(await gap(tab),'time spent scrolled away counts for neither');
});

test('F-12 moving focus does not restart a running timer',async t=>{
 const tab=await open(t);await away(tab);await longer(tab);await tab.waitForTimeout(900);
 await tab.evaluate(()=>{document.querySelector('.headerUserButton').focus();document.querySelector('.headerUserButton').blur();window.t.Home.hero.pause(false);});
 together(await gap(tab),'only a real pause changes the timer');
});

// A banner that stops being drawn loses its bar, which starts from empty when it comes back.
for(const [name,hide,show] of [
 ['See all',()=>{document.querySelector('.mqh-root').classList.add('is-browsing');window.t.Home.hero.pause(true);},()=>{document.querySelector('.mqh-root').classList.remove('is-browsing');window.t.Home.hero.pause(window.t.Home.hero.shouldPause());}],
 ['another page',()=>{window.t.Home.hero.pause(true);document.querySelector('#indexPage').classList.add('hide');},()=>{document.querySelector('#indexPage').classList.remove('hide');window.t.Home.hero.pause(window.t.Home.hero.shouldPause());}]
])test(`F-12 coming back from ${name} starts the timer again with the bar`,async t=>{
 const tab=await open(t);await away(tab);await longer(tab);await tab.waitForTimeout(2600);
 await tab.evaluate(hide);await tab.waitForFunction(()=>!window.t.Home.hero.inView);await tab.waitForTimeout(100);
 await tab.evaluate(show);await tab.waitForFunction(()=>window.t.Home.hero.inView&&window.t.Home.hero.endsAt>0);
 const left=await gap(tab);
 assert(left.bar>3500,'the browser restarted the bar: '+JSON.stringify(left));
 together(left,'the timer must not finish while the bar is still nearly empty');
});
