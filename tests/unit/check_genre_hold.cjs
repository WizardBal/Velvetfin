'use strict';
// One genre skeleton becomes many rows. Rows after it wait, so they are never pushed down.
// Unit runtimes load no CSS, so this runs the shipped stylesheet in a real browser.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const css=fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('home.css',__filename),'utf8');

const page=`<!doctype html><html class="layout-mobile mq-look-on mqh-home"><head><style>${css}</style></head><body>
<div id="indexPage"><div id="homeTab"><div class="mqh-root"><div class="mqh-rows mqh-genre-hold" id="rows">
 <section class="mqh-row" data-row="gems" id="before">Above</section>
 <div class="mqh-slot mqh-genre-pending" id="slot"><section class="mqh-row mqh-skel" data-row="genres">Skeleton</section></div>
 <section class="mqh-row" data-row="libraries" id="after">Libraries</section>
 <div class="mqh-slot" id="afterSlot">Row group</div>
</div></div></div><div id="favoritesTab"><section>Favorites</section></div></div></body></html>`;

test('F-16 rows after the genres wait for the genre list and appear once it arrives',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage();await tab.setContent(page);
 const display=id=>tab.evaluate(value=>getComputedStyle(document.getElementById(value)).display,id);
 assert.equal(await display('after'),'none','Your Libraries waits while one skeleton stands in for every genre');
 assert.equal(await display('afterSlot'),'none','a later row group also waits');
 assert.notEqual(await display('before'),'none','rows above the genres are not affected');
 await tab.evaluate(()=>{const slot=document.getElementById('slot');slot.classList.remove('mqh-genre-pending');slot.querySelector('[data-row="genres"]').remove();slot.insertAdjacentHTML('beforeend','<section class="mqh-row" data-row="genre:Drama">Drama</section>');});
 assert.notEqual(await display('after'),'none','it appears as soon as the real genre rows are in');
 assert.notEqual(await display('afterSlot'),'none','the later row group is released as well');
});

test('F-16 a genre list that fails or is empty releases the rows after it',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage();await tab.setContent(page);
 await tab.evaluate(()=>{const slot=document.getElementById('slot');slot.classList.remove('mqh-genre-pending');slot.textContent="Couldn't load this row";slot.classList.add('mqh-load-error');});
 assert.notEqual(await tab.evaluate(()=>getComputedStyle(document.getElementById('after')).display),'none','a failed band never hides Your Libraries');
 await tab.evaluate(()=>document.getElementById('slot').remove());
 assert.notEqual(await tab.evaluate(()=>getComputedStyle(document.getElementById('after')).display),'none','nor does an empty one');
});

test('F-16 a rebuild of a Home someone was using keeps its rows, so scroll position survives',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage();await tab.setContent(page);
 await tab.evaluate(()=>document.getElementById('rows').classList.remove('mqh-genre-hold'));
 assert.notEqual(await tab.evaluate(()=>getComputedStyle(document.getElementById('after')).display),'none');
});

test('F-16 genre discovery holds following rows without :has() support', async t => {
 const browser = await chromium.launch({ headless: true });
 t.after(() => browser.close());
 const tab = await browser.newPage();
 const legacyCss = css.replaceAll(':has(', ':velvetfin-unsupported-has(');
 await tab.setContent(page.replace(css, () => legacyCss));
 const visible = () => tab.evaluate(() => getComputedStyle(document.getElementById('after')).display !== 'none');
 assert.equal(await tab.evaluate(() => CSS.supports('selector(:velvetfin-unsupported-has(*))')), false);
 assert.equal(await visible(), false, 'the genre band still holds the following rows during discovery');
 await tab.evaluate(() => {
  const slot = document.getElementById('slot');
  slot.classList.remove('mqh-genre-pending');
  slot.querySelector('.mqh-skel').remove();
 });
 assert.equal(await visible(), true, 'the following rows appear when discovery settles');
});

test('T-PERF-4 settling the genre band invalidates its following rows without marking their full subtrees',{timeout:10000},async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage();await tab.setContent(page);
 const session=await tab.context().newCDPSession(tab),events=[];
 session.on('Tracing.dataCollected',({value})=>events.push(...value));
 const ended=new Promise(resolve=>session.once('Tracing.tracingComplete',resolve));
 await session.send('Tracing.start',{categories:'devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking'});
 assert.equal(await tab.evaluate(()=>{
  const before=document.getElementById('before'),next=before.cloneNode();
  next.innerHTML='<div class="scrollSlider"><div class="mqh-card" data-id="title"><img></div></div>';before.replaceWith(next);
  return getComputedStyle(document.getElementById('after')).display;
 }),'none','the genre band still reserves its space');
 assert.notEqual(await tab.evaluate(()=>{
  document.getElementById('slot').classList.remove('mqh-genre-pending');
  document.querySelector('#slot .mqh-skel').remove();
  return getComputedStyle(document.getElementById('after')).display;
 }),'none','rows resume when discovery finishes');
 await session.send('Tracing.end');
 assert.equal((await ended).dataLossOccurred,false);
 assert(events.some(event=>event.name==='StyleInvalidatorInvalidationTracking'),'the trace includes actual style invalidation');
 const genreInvalidations=events.filter(event=>{
  const data=event.args?.data;
  return event.name==='StyleInvalidatorInvalidationTracking'&&data?.selectors?.some(({selector})=>selector.includes('.mqh-genre-hold'));
 });
 assert(genreInvalidations.some(({args})=>args.data.nodeName.includes("id='after'")),'the following row was invalidated');
 assert.equal(genreInvalidations.filter(({args})=>args.data.reason==='Invalidation set invalidates subtree').length,0,
  'the genre hold only changes the display of owned row containers');
});
