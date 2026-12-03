'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {settle}=require('../../plugin/tools/rig/e2e/lazy-settlement');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const prefs={CustomPrefs:{rowsOff:''}};
async function fixture(t,mode){
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const raw=await browser.newPage({viewport:{width:800,height:600}});
 await raw.setContent(`<style>body{margin:0;overflow-anchor:none}.spacer{height:1800px}.mqh-skel{height:120px}</style><div id="indexPage"><div class="mqh-root"><div class="mqh-rows"><div class="spacer"></div><section class="mqh-row mqh-skel" data-row="recent"></section></div></div></div><script>
 window.actor='actor';window.ApiClient={getCurrentUserId:()=>window.actor};window.generation=0;window.freshResolved=0;
 const mode=${JSON.stringify(mode)},scroll=Element.prototype.scrollIntoView;
 Element.prototype.scrollIntoView=function(...args){scroll.apply(this,args);if(!this.matches('.mqh-skel'))return;
  if(window.generation===0||mode==='endless'){const replace=()=>{
   const old=document.querySelector('.mqh-rows');if(!old)return;const rows=old.cloneNode(true);rows.querySelector('.spacer').style.height=(1800*(window.generation+2))+'px';old.replaceWith(rows);window.generation++;
   if(mode==='actor')window.actor='other';if(mode==='url')location.hash='#changed';if(mode==='document')location.reload();
   if(mode==='error')rows.insertAdjacentHTML('beforeend','<div class="mqh-load-error"></div>');
   if(mode!=='endless')new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting)setTimeout(()=>{if(!entry.target.isConnected)return;const ready=document.createElement('section');ready.className='mqh-row';ready.dataset.row='recent';entry.target.replaceWith(ready);window.freshResolved++;},80);}).observe(rows.querySelector('.mqh-skel'));
  };if(mode==='atomic')replace();else setTimeout(replace,30);}
 };
 </script>`);return{raw};
}
const options=(trace,extra={})=>({userId:'actor',readPrefs:async()=>prefs,expectedPrefs:prefs,trace,timeout:1600,...extra});
test('same-root replacement during active placeholder waits for new generation to settle',async t=>{
 const page=await fixture(t,'recover'),trace=[];await settle(page,options(trace));
 assert.equal(await page.raw.evaluate(()=>window.freshResolved),1,'new skeleton was actually resolved');
 assert.equal(await page.raw.locator('.mqh-skel').count(),0);
 assert(trace.some(x=>x.action==='native-scroll'&&x.key==='recent'));
 assert(trace.some(x=>x.action==='rows-replaced'),'replacement is recorded');
 assert(trace.some(x=>x.action==='native-scroll'&&x.generation===1&&x.key==='recent'&&x.before.top>=x.viewport.height&&x.entered),'new generation starts offscreen and receives its own scroll');
});
test('replacement during atomic selection discards the stale target and scrolls the new generation',async t=>{
 const page=await fixture(t,'atomic'),trace=[];await settle(page,options(trace));
 assert.equal(await page.raw.evaluate(()=>window.freshResolved),1);
 assert(trace.some(x=>x.action==='rows-replaced'));
 assert(trace.some(x=>x.action==='native-scroll'&&x.generation===1&&x.key==='recent'&&x.before.top>=x.viewport.height&&x.entered));
 assert.equal(await page.raw.locator('.mqh-skel').count(),0);
});
test('repeated same-root generations cannot renew the original deadline',async t=>{
 const page=await fixture(t,'endless'),trace=[];await assert.rejects(settle(page,options(trace,{timeout:650})),/deadline exceeded/);
 assert(trace.filter(x=>x.action==='rows-replaced').length>=2);
});
for(const mode of ['actor','url','document','error'])test('replacement still fails on '+mode,async t=>{
 const page=await fixture(t,mode),trace=[];await assert.rejects(settle(page,options(trace)),mode==='error'?/row load error/:mode==='document'?/context|destroyed|changed|closed/i:/document\/root\/rows\/actor changed/);assert(trace.some(x=>x.action==='failure'));
});
test('replacement cannot hide a changed preference',async t=>{
 const page=await fixture(t,'recover'),trace=[];
 await assert.rejects(settle(page,options(trace,{readPrefs:async()=>({CustomPrefs:{rowsOff:await page.raw.evaluate(()=>window.generation?'gems':'')}})})),/saved preferences changed/);
 assert(trace.some(x=>x.action==='preference-mismatch'));
});

for(const mode of ['refresh','duplicate'])test('invalid captured rows still reject and record their actual DOM state: '+mode,async t=>{
 const page=await fixture(t,'recover'),trace=[];
 // Avoid triggering the fixture's scroll-driven replacement. Mutate only after
 // the initial readiness read has retained this exact rows handle.
 await page.raw.evaluate(()=>document.querySelector('.mqh-skel').remove());
 let reads=0;
 await assert.rejects(settle(page,options(trace,{readPrefs:async()=>{
  if(++reads===2)await page.raw.evaluate(mode=>{
   const root=document.querySelector('.mqh-root');
   if(mode==='duplicate'){
    root.insertAdjacentHTML('beforeend','<div class="mqh-rows"></div>');root.classList.add('is-browsing');
   }else{
    root.querySelector('.mqh-rows').remove();
    root.insertAdjacentHTML('beforeend','<div class="mqh-refresh" hidden><p role="status">Refreshing library…</p></div>');
   }
  },mode);
  return prefs;
 }})),error=>{
  const marker=': home rows container missing or ambiguous: ';
  assert(error.message.includes(marker));
  const state=JSON.parse(error.message.slice(error.message.indexOf(marker)+marker.length));
  assert.equal(state.rowsCount,mode==='duplicate'?2:0);
  assert.equal(state.retainedRowsConnected,mode==='duplicate');
  assert.equal(state.rows,mode==='duplicate');
  assert.deepEqual(state.childClasses,mode==='duplicate'?['mqh-rows','mqh-rows']:['mqh-refresh']);
  assert.equal(state.refresh,mode==='refresh');assert.equal(state.browsing,mode==='duplicate');
  assert.equal(state.root,true);assert.equal(state.rootCount,1);assert.equal(state.activeCount,1);assert.equal(state.userId,'actor');
  return true;
 });
 assert(trace.some(entry=>entry.action==='capture'));
 assert(trace.some(entry=>entry.action==='failure'&&entry.message.includes('"rowsCount":'+(mode==='duplicate'?2:0))));
 assert(!trace.some(entry=>entry.action==='settled'));
});

for(const mode of ['ready','timeout','missing','actor','preferences','error'])test('visible refresh transition preserves settlement safeguards: '+mode,async t=>{
 const page=await fixture(t,'recover'),trace=[];
 await page.raw.evaluate(()=>document.querySelector('.mqh-skel').remove());
 let reads=0;
 const run=settle(page,options(trace,{timeout:1000,readPrefs:async()=>{
  reads++;
  if(reads===2)await page.raw.evaluate(()=>{
   const root=document.querySelector('.mqh-root');root.querySelector('.mqh-rows').remove();
   root.insertAdjacentHTML('beforeend','<div class="mqh-refresh"><p role="status">Refreshing library…</p></div>');
  });
  // This read is reached only inside the recognized refresh-only wait.
  if(reads===3)await page.raw.evaluate(mode=>{
   const root=document.querySelector('.mqh-root');window.sawRefreshWait=true;
   if(mode==='ready')root.innerHTML='<div class="mqh-rows"><section class="mqh-row" data-row="recent">New generation</section></div>';
   if(mode==='missing')root.textContent='';
   if(mode==='actor')window.actor='other';
   if(mode==='preferences')window.changedPrefs=true;
   if(mode==='error')root.querySelector('.mqh-refresh').insertAdjacentHTML('beforeend','<div class="mqh-load-error">Failed</div>');
  },mode);
  return {CustomPrefs:{rowsOff:await page.raw.evaluate(()=>window.changedPrefs?'gems':'')}};
 }}));
 if(mode==='ready'){
  await run;assert(trace.some(entry=>entry.action==='rows-replaced'));assert(trace.some(entry=>entry.action==='settled'));
  assert.equal(await page.raw.locator('.mqh-row').textContent(),'New generation');
 }else{
  const pattern=mode==='timeout'?/deadline exceeded/:mode==='preferences'?/saved preferences changed/:mode==='error'?/row load error/:mode==='missing'?/rows container missing or ambiguous/:/document\/root\/rows\/actor changed/;
  await assert.rejects(run,pattern);assert(trace.some(entry=>entry.action==='failure'));assert(!trace.some(entry=>entry.action==='settled'));
 }
 assert.equal(await page.raw.evaluate(()=>window.sawRefreshWait),true);
});
