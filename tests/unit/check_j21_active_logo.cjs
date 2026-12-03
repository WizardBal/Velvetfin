/* J-21 browser-harness regression: a retained hidden page cannot satisfy the current item. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(path.resolve(__dirname,'../..'),'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const {installTrace}=require('../../plugin/tools/rig/e2e/logo-diagnostic');
test('J-21 selects only the visible current-item logo, never a retained dark page',{timeout:30000},async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext(),raw=await context.newPage();await context.route('**/*',route=>route.abort());await raw.goto('about:blank');await installTrace({raw});await raw.evaluate(()=>location.hash='/details?id=current');
  await raw.setContent('<!doctype html><style>.hide{display:none}.detailLogo{width:100px;height:50px}</style><div id="itemDetailPage" class="hide"><div class="detailLogo mq-logo-dark" style="background-image:url(https://fixture.test/Items/old/Images/Logo)"></div></div><div id="itemDetailPage"><div class="detailLogo" style="background-image:url(https://fixture.test/Items/current/Images/Logo)"></div></div>');
  const result=await raw.evaluate(()=>({oldFirst:document.querySelector('.detailLogo').classList.contains('mq-logo-dark'),oldMatches:!!window.__rigActiveLogo('old'),current:window.__rigActiveLogo('current')?.className,unknown:!!window.__rigActiveLogo('other')}));
  assert(result.oldFirst);assert.equal(result.oldMatches,false);assert.equal(result.current,'detailLogo');assert.equal(result.unknown,false);
  await installTrace({raw});assert.equal(await raw.evaluate(()=>typeof window.__rigLogoTrace.snapshot),'function');
  await raw.goto('about:blank');assert.equal(await raw.evaluate(()=>typeof window.__rigActiveLogo),'function');await context.close();
 }finally{await browser.close();}
});
