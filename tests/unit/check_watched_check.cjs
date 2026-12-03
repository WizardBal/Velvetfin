'use strict';
// The watched check must read on any artwork and be the same mark on a card and on its preview.
// Runs the shipped stylesheets in a real browser, since unit runtimes load no CSS.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const read=name=>fs.readFileSync(require('../../tools/test_assets.cjs').assetPath(name,__filename),'utf8');
const check='<svg viewBox="0 0 24 24" width="24" height="24"><path d="M5 12l5 5L20 7"/></svg>';
const page=accent=>`<!doctype html><html class="mq-look-on layout-desktop" style="--mq-accent-rgb:${accent};--mq-on-accent-rgb:255 255 255;--mq-bg-rgb:11 12 15;--mq-text-rgb:245 245 247"><head><style id="theme-core">${read('theme-core.css')}</style><style>${read('home.css')}</style></head><body>
<div class="libraryPage mqh-library-page"><div class="card" data-type="Series"><div class="cardIndicators"><div class="playedIndicator indicator" id="card"><span class="material-icons indicatorIcon check"></span><span class="countIndicator" id="nested-count">2</span></div><div class="countIndicator indicator" id="count">12</div><div class="fullSyncIndicator" id="sync">Sync</div><div class="mediaSourceIndicator" id="sources">2</div></div></div></div>
<div class="mqh-pop"><div class="mqh-native-indicators"><span class="mqh-native-indicator mqh-native-watched" id="preview">${check}</span><span class="mqh-native-indicator mqh-native-count" id="previewCount">240</span></div></div>
</body></html>`;
const look=(tab,id)=>tab.evaluate(id=>{const n=document.getElementById(id),s=getComputedStyle(n),r=n.getBoundingClientRect();return{background:s.backgroundColor,color:s.color,width:r.width,height:r.height,radius:s.borderRadius};},id);
const luminance=value=>{const c=value.match(/[\d.]+/g).slice(0,3).map(n=>{n/=255;return n<=0.03928?n/12.92:((n+0.055)/1.055)**2.4;});return 0.2126*c[0]+0.7152*c[1]+0.0722*c[2];};

test('F-16 the watched check on a preview is a circle, and a long count may still be a pill',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage({reducedMotion:'reduce'});await tab.setContent(page('191 90 242'));
 // Even reduced motion can expose the first scaled frame before the animation settles.
 await tab.locator('.mqh-pop').evaluate(popup=>Promise.all(popup.getAnimations().map(animation=>animation.finished)));
 const mark=await look(tab,'preview');assert(Math.abs(mark.width-mark.height)<=0.5,'width '+mark.width+' height '+mark.height);
 assert((await look(tab,'previewCount')).width>=mark.width,'a three-digit count needs its width');
 const measurements=await tab.locator('#preview').evaluate(node=>{
  const group=node.parentElement,popup=group.parentElement;
  popup.classList.add('mqh-pop--library');popup.style.setProperty('--pop-w','300px');
  const rules=Array.from(document.styleSheets,sheet=>Array.from(sheet.cssRules)).flat();
  const dimensions=[
   [popup,'.mqh-pop.mqh-pop--library','inline-size','width','240px'],
   [group,'.mqh-native-indicators','inset-block-start','top','20px'],
   [node,'.mqh-native-indicator','block-size','height','40px'],
   [node,'.mqh-native-indicator','min-inline-size','width','44px'],
   [node.querySelector('svg'),'.mqh-native-indicator svg','block-size','height','22px'],
   [node.querySelector('svg'),'.mqh-native-indicator svg','inline-size','width','22px'],
  ].map(([element,selector,property,axis,changedValue])=>{
   const style=rules.find(rule=>rule.selectorText===selector).style;
   const value=style.getPropertyValue(property),before=element.getBoundingClientRect()[axis];
   style.setProperty(property,changedValue);
   let changed;
   try{changed=element.getBoundingClientRect()[axis];}finally{
    if(value)style.setProperty(property,value);else style.removeProperty(property);
   }
   return {value,before,changed,restored:element.getBoundingClientRect()[axis]};
  });
  const gaps=['ltr','rtl'].map(dir=>{
   popup.dir=dir;
   const a=popup.getBoundingClientRect(),b=group.getBoundingClientRect();
   return [b.top-a.top,dir==='rtl'?b.left-a.left:a.right-b.right];
  });
  return {dimensions,gaps,expectedGap:parseFloat(getComputedStyle(document.documentElement).fontSize)*.65};
 });
 assert.deepEqual(measurements.dimensions.map(value=>value.value),['var(--pop-w, 360px)','0.65rem','1.8rem','1.8rem','1.1rem','1.1rem']);
 assert.equal(measurements.dimensions[0].before,300);
 for(const value of measurements.dimensions){
  assert(Math.abs(value.before-value.changed)>1,'each authored dimension affects the preview or badge');
  assert.equal(value.restored,value.before);
 }
 assert(measurements.gaps.flat().every(gap=>Math.abs(gap-measurements.expectedGap)<.05),'badges stay by the same logical edges in LTR and RTL');
});

for(const [name,accent] of [['Orchid','191 90 242']])test('F-16 the watched check reads clearly in '+name+' and matches its preview',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage();await tab.setContent(page(accent));
 const stock=path.join(root,'.test-results/rig-runtime-12.2/jellyfin-web/themes/purplehaze/theme.css');
 await tab.addStyleTag({content:fs.readFileSync(stock,'utf8')});
 const card=await look(tab,'card'),preview=await look(tab,'preview');
 assert.equal(card.background,preview.background,'one watched mark on cards and previews');
 assert.equal(card.background,'rgb('+accent.split(' ').join(', ')+')','the accent, not dark glass that vanishes on dark artwork');
 const a=luminance(card.background),b=luminance(card.color);
 assert((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)>=3,'the tick stands out from its circle');
 assert.equal(card.color,'rgb(255, 255, 255)','watched indicator retains its own on-accent ink');
 const glassIds=['count','sync','sources','nested-count'];
 for(const id of glassIds){
  const badge=await look(tab,id);
  assert.equal(badge.background,'rgba(11, 12, 15, 0.72)',id+' keeps its own glass fill');
  assert.equal(badge.color,'rgb(245, 245, 247)',id+' keeps its own glass ink');
 }
 // Use the token the no-filter branch supplies even on this filter-capable browser.
 await tab.evaluate(()=>document.documentElement.style.setProperty('--mq-unfiltered-surface','rgba(27, 28, 34, 0.85)'));
 for(const id of glassIds)assert.equal((await look(tab,id)).background,'rgba(27, 28, 34, 0.85)',id+' uses the unfiltered fallback fill');
 assert.equal((await look(tab,'card')).background,card.background,'watched accent survives the unfiltered fallback');
 assert.equal((await look(tab,'card')).color,card.color,'watched ink survives the unfiltered fallback');
 const priorities=await tab.locator('#count').evaluate(node=>[...document.getElementById('theme-core').sheet.cssRules]
  .filter(rule=>rule.selectorText&&node.matches(rule.selectorText)&&(rule.style.getPropertyValue('background')||rule.style.getPropertyValue('color')))
  .map(rule=>['background','color'].map(property=>rule.style.getPropertyValue(property)?rule.style.getPropertyPriority(property):null)));
 assert.deepEqual(priorities,[['','']],'one normal rule owns both native badge colors');
 await tab.evaluate(()=>{
  document.getElementById('theme-core').sheet.disabled=true;
  document.documentElement.classList.remove('mq-look-on');
 });
 for(const id of ['card',...glassIds]){
  const badge=await look(tab,id);
  assert.equal(badge.background,'rgb(12, 232, 214)',id+' regains the native Purple Haze fill');
  assert.equal(badge.color,'rgba(0, 0, 0, 0.87)',id+' regains the native Purple Haze ink');
 }
});
