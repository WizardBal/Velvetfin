/* Three-engine viewport overflow policy and independent owned bounds. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(path.resolve(__dirname,'../..'),'.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const engines=require('../../tools/test-deps/node_modules/playwright'),{geometry}=require('../../plugin/tools/rig/e2e/audit');
for(const engine of ['chromium','firefox','webkit'])test('viewport overflow policy and independent owned bounds '+engine,{timeout:30000},async()=>{
 const browser=await engines[engine].launch({headless:true});
 const pages=[];
 try{
  for(const spec of [
   {name:'clipped-native-ltr',html:'overflow:visible',body:'overflow:hidden',dir:'ltr',expected:true},
   {name:'clipped-native-rtl',html:'overflow:visible',body:'overflow:hidden',dir:'rtl',expected:true},
   {name:'scrollable-root',html:'overflow:auto',body:'overflow:visible',dir:'ltr',expected:false},
   {name:'contained-root-ambiguous',html:'overflow:visible;contain:layout;min-width:900px',body:'overflow:hidden',dir:'ltr',expected:false},
   {name:'contained-body-ambiguous',html:'overflow:visible;min-width:900px',body:'overflow:hidden;contain:layout',dir:'ltr',expected:false},
   {name:'owned-outside-clipped',html:'overflow:visible',body:'overflow:hidden',dir:'ltr',owned:true,expected:false}
  ]){
   const context=await browser.newContext({viewport:{width:320,height:300}}),raw=await context.newPage();
   pages.push(raw);
   const anchor=spec.dir==='rtl'?'right:0':'left:0';
   await raw.setContent('<!doctype html><html dir="'+spec.dir+'"><head><style>html{'+spec.html+'}body{margin:0;height:300px;'+spec.body+'}.wide{position:absolute;'+anchor+';top:50px;width:900px;height:100px}.mqh-root{position:absolute;left:700px;top:200px;width:100px;height:50px}</style></head><body><div class="wide"></div>'+(spec.owned?'<div class="mqh-root"></div>':'')+'</body></html>');
   const width=await raw.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth}));assert(width.width>width.viewport+2,spec.name+' fixture lacks excess root width');
   const result=await geometry({raw});assert.equal(result.passed,spec.expected,spec.name+' '+JSON.stringify(result.faults));
   if(spec.owned)assert(result.faults.some(f=>f.kind==='owned-outside-viewport'),spec.name+' requires an independent owned bounds fault');
   if(spec.name==='clipped-native-ltr'){await raw.evaluate(()=>scrollTo(32,0));assert(await raw.evaluate(()=>Math.abs(scrollX)>2),'fixture programmatic root pan did not occur');const panned=await geometry({raw});assert(panned.faults.some(f=>f.kind==='page-horizontal-overflow'),'nonzero root pan must remain a fault');}
  }
 }finally{await browser.close();assert(pages.every(page=>page.isClosed()),'owned pages must close');assert.equal(browser.isConnected(),false,'owned browser must disconnect');}
});
