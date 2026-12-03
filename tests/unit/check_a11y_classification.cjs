/* Real axe output and hostile target controls for the release accessibility classifier. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const {audit}=require('../../plugin/tools/rig/e2e/audit');

test('axe owned, native and shadow targets are classified without guessing',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<main><div class="mqh-root"><button id="owned"></button><div id="host"></div></div><button id="native"></button></main>');
  await page.evaluate(()=>{document.querySelector('#host').attachShadow({mode:'open'}).innerHTML='<button id="shadow"></button>';});
  const result=await audit({raw:page});
  assert.equal(result.passed,false);
  assert.deepEqual(result.classificationErrors,[]);
  assert(result.ownedViolations.some(x=>x.id==='button-name'&&JSON.stringify(x.target).includes('owned')));
  assert(result.nativeViolations.some(x=>x.id==='button-name'&&JSON.stringify(x.target).includes('native')));
  assert(result.ownedViolations.some(x=>x.id==='button-name'&&JSON.stringify(x.target).includes('shadow')));
  assert(result.ownedViolations.some(x=>x.id==='button-name'&&Array.isArray(x.target[0])),'axe supplied the native shadow selector path');
 }finally{await browser.close();}
});

test('unresolved, ambiguous, malformed, collision and unsupported axe targets block',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();
  await page.setContent('<div class="mqh-root"><button class="collision"></button><div id="host"></div></div><button class="collision"></button>');
  await page.evaluate(()=>{document.querySelector('#host').attachShadow({mode:'open'}).innerHTML='<button id="inside"></button>';});
  const targets=[['#missing'],['.collision'],['['],[],['iframe','#inside'],[['#host','#missing']],[["#host","#inside"]]];
  await page.evaluate(targets=>{window.axe={run:async()=>({violations:[{id:'control',nodes:targets.map(target=>({target}))}]})};},targets);
  const result=await audit({raw:page});
  assert.equal(result.passed,false);
  assert.equal(result.classificationErrors.length,6);
  assert.deepEqual(result.classificationErrors.map(x=>x.target),targets.slice(0,6));
  assert.deepEqual(result.ownedViolations.map(x=>x.target),[targets[6]]);
  assert.deepEqual(result.nativeViolations,[]);
 }finally{await browser.close();}
});
