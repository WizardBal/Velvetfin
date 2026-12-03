'use strict';
// One scale: the same size name gives the same card on Home, See all, library and season pages,
// so nobody has to set each one differently to make them match. Compare the shared sizing rules
// in a browser, isolated from the rest of the look's page layout.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const {assetPath}=require('../../tools/test_assets.cjs');
const details=fs.readFileSync(assetPath('details.css',__filename),'utf8');
const home=fs.readFileSync(assetPath('home.css',__filename),'utf8')+fs.readFileSync(assetPath('browse.css',__filename),'utf8');
const native=fs.readFileSync(path.join(root,'tools/fixtures/jellyfin/card.css'),'utf8');

const cards=(n,attrs='')=>`<div class="card" ${attrs}><div class="cardBox"></div></div>`.repeat(n);
const homeCards='<div class="mqh-card"></div>'.repeat(30);
const page=`<!doctype html><html class="mq-look-on layout-desktop"><head><style>${native}</style><style>${details}</style><style>${home}</style><style>body{margin:0}</style></head><body>
<div class="mqh-root"><div class="mqh-rows">
 <section class="mqh-row mqh-row--poster" id="home"><div class="mqh-viewport"><div class="mqh-track">${homeCards}</div></div></section>
 <section class="mqh-row mqh-row--landscape" id="wide"><div class="mqh-viewport"><div class="mqh-track">${homeCards}</div></div></section>
 <div class="mqh-grid mqh-grid--poster" id="browse">${homeCards}</div>
 <div class="mqh-grid" id="wideBrowse">${homeCards}</div>
</div></div>
<div class="page libraryPage mqh-library-page"><div class="itemsContainer vertical-wrap" id="library" style="display:flex;flex-wrap:wrap">${cards(30,'data-type="Movie"')}</div></div>
<div id="itemDetailPage" class="page mq-detail-layout mq-detail-known"><div class="mq-detail-episodes" style="display:block"><div class="itemsContainer" id="seasons">${cards(30,'data-type="Season"')}</div><div class="itemsContainer" id="episodes">${cards(30,'data-type="Episode"')}</div></div></div>
</body></html>`;

const KEYS=['home','browse','library','seasons','episodes'];
const FACTORS={small:0.8,medium:1,large:1.25,'x-large':1.55};

async function measure(tab,size){
 return tab.evaluate(([size,keys,factors])=>{
  const el=document.documentElement;
  for(const key of keys){
   // The same two values applyCardSizes sets, which check_card_sizes pins.
   if(size==='medium')el.removeAttribute('data-mq-size-'+key);else el.setAttribute('data-mq-size-'+key,size);
   el.style.setProperty('--mq-size-'+key,String(factors[size]));
   el.style.setProperty('--mq-cols-'+key,'var(--mq-cols-'+size+')');
  }
  const width=selector=>document.querySelector(selector).getBoundingClientRect().width;
  return {home:width('#home .mqh-card'),browse:width('#browse .mqh-card'),library:width('#library .cardBox'),seasons:width('#seasons .cardBox'),wide:width('#wide .mqh-card'),episodes:width('#episodes .card'),wideBrowse:width('#wideBrowse .mqh-card')};
 },[size,KEYS,FACTORS]);
}

for(const viewport of [1280,1920,2560,3840])test('F-16 every size name means one poster width at '+viewport+' px',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage({viewport:{width:viewport,height:1000}});await tab.setContent(page);
 const seen={};
 for(const size of ['small','medium','large','x-large']){
  const w=seen[size]=await measure(tab,size);
  const posters=size==='medium'?[w.home,w.browse,w.seasons]:[w.home,w.browse,w.library,w.seasons];
  const low=Math.min(...posters),high=Math.max(...posters);
  assert(high/low<=1.15,size+' cards must match: '+JSON.stringify(w));
  assert(w.wide/w.home>1.15&&w.wide/w.home<1.55,size+' landscape cards keep their shape beside posters: '+JSON.stringify(w));
 }
 assert(seen.small.home<seen.medium.home&&seen.medium.home<seen.large.home&&seen.large.home<seen['x-large'].home,'each step is a real step: '+JSON.stringify(seen));
});

test('F-16 small on a 4K window is a small card, not a fixed pixel size or a quarter of the screen',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage({viewport:{width:3840,height:2160}});await tab.setContent(page);
 const w=await measure(tab,'small');
 for(const name of ['home','browse','library','seasons'])assert(w[name]>170&&w[name]<270,name+' small at 3840 px: '+w[name]);
});

test('M-7 wide Continue Watching Browse uses the width of its section',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage({viewport:{width:2560,height:1000}});await tab.setContent(page);
 await tab.evaluate(()=>{
  const grid=document.getElementById('wideBrowse'),section=document.createElement('section');
  section.id='continueBrowse';section.className='mqh-browse';section.dataset.browse='continue';
  const skeleton=grid.cloneNode(true);skeleton.id='wideBrowseSkeleton';skeleton.classList.add('mqh-skel');
  const footer=document.createElement('div');footer.className='mqh-browse-foot';footer.append(skeleton);
  const poster=document.getElementById('browse').cloneNode(true);poster.id='containedPoster';
  grid.replaceWith(section);section.append(grid,footer,poster);
 });
 const measureBrowse=()=>tab.evaluate(()=>{
  const grid=id=>{
   const node=document.getElementById(id),style=getComputedStyle(node);
   return {cell:style.getPropertyValue('--mqh-cell').trim(),columns:style.gridTemplateColumns.split(' ').length,
    cardWidth:node.firstElementChild.getBoundingClientRect().width};
  };
  return {cards:grid('wideBrowse'),skeleton:grid('wideBrowseSkeleton'),poster:grid('browse'),containedPoster:grid('containedPoster'),
   home:document.querySelector('#home .mqh-card').getBoundingClientRect().width,
   width:document.getElementById('continueBrowse').getBoundingClientRect().width,scrollWidth:document.documentElement.scrollWidth};
 });
 const full=await measureBrowse();
 assert.equal(full.cards.cell,'300px');assert.equal(full.cards.columns,7);
 await tab.locator('#continueBrowse').evaluate(node=>node.style.inlineSize='1000px');
 const narrow=await measureBrowse();
 assert.equal(narrow.width,1000);
 assert.equal(narrow.cards.cell,'250px','a narrow section keeps the ordinary landscape minimum even on a wide screen');
 assert.equal(narrow.cards.columns,3);
 assert(Math.abs(narrow.cards.cardWidth-266.8)<0.2,'landscape tiles share the actual content width');
 assert.deepEqual(narrow.skeleton,narrow.cards,'the placeholder uses the same contained geometry');
 assert.equal(narrow.containedPoster.cell,'180px','the landscape query preserves the poster minimum');
 assert.deepEqual(narrow.poster,full.poster);assert.equal(narrow.home,full.home);
 assert.equal(narrow.scrollWidth,full.scrollWidth);
 await tab.locator('#continueBrowse').evaluate(node=>node.style.containerType='normal');
 const unsupported=await measureBrowse();
 assert.equal(unsupported.cards.cell,'300px');assert.equal(unsupported.cards.columns,2,'without a size query the viewport fallback still applies');
 await tab.locator('#continueBrowse').evaluate(node=>node.style.removeProperty('container-type'));
 await tab.evaluate(()=>document.documentElement.classList.add('layout-tv'));
 const tv=await measureBrowse();
 assert.equal(tv.cards.cell,'300px');assert.equal(tv.cards.columns,2,'TV still uses viewport sizing');
 await tab.evaluate(()=>document.documentElement.classList.remove('layout-tv'));
 await tab.locator('#continueBrowse').evaluate(node=>node.style.removeProperty('inline-size'));
 assert.deepEqual(await measureBrowse(),full,'restoring section width restores its original layout');
});

for(const [size,least] of [['small',220],['medium',270],['large',340]])test('F-16 a phone keeps wide tiles wide at '+size,async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const tab=await browser.newPage({viewport:{width:375,height:812}});await tab.setContent(page);
 const w=await measure(tab,size);
 assert(w.episodes>=Math.min(least,343),'an episode is a wide 16:9 tile, never a vertical slice: '+JSON.stringify(w));
 assert(w.wideBrowse>=Math.min(least,343)-40,'landscape See all cards stay wide too: '+JSON.stringify(w));
});
