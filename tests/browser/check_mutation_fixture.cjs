'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {inspect,objectInitializer,fragment,hero,collect}=require('../../tools/browser/mutation-fixture.cjs');
const source=`function stryNS_x(){return globalThis.__stryker__;}
function stryCov_x(id){const c=globalThis.__stryker__.mutantCoverage||(globalThis.__stryker__.mutantCoverage={static:{},perTest:{}});c.static[id]=1;}
function stryMutAct_x(id){return globalThis.__stryker__.activeMutant===id;}
(function(){if(stryMutAct_x("1")){{}}else{stryCov_x("1");const Lazy=stryMutAct_x("2")?{}:(stryCov_x("2"),{value:7});window.Lazy=Lazy;const Hero=1,Prefs=2,Customize=3,el=4;
// \u2500\u2500 Wiring
window.unwanted=true;}})();`;
function find(node,name){if(!node||typeof node!=='object')return null;if(node.type==='VariableDeclarator'&&node.id.name===name)return node.init;for(const value of Object.values(node)){if(Array.isArray(value)){for(const child of value){const found=find(child,name);if(found)return found;}}else if(value&&typeof value==='object'){const found=find(value,name);if(found)return found;}}return null;}
test('actual conditional object and outer empty-body mutation remain active',()=>{
 const old=process.env.__STRYKER_ACTIVE_MUTANT__;
 try{
  const info=inspect(source),initializer=find(info.ast,'Lazy');objectInitializer(initializer);
  assert.equal(info.guard.consequent.body.length,1);assert.equal(info.guard.consequent.body[0].type,'BlockStatement');
  assert.throws(()=>inspect(source.replace('if(stryMutAct_x("1")){{}}','if(stryMutAct_x("1")){{window.changed=true;}}')),/Unknown Stryker IIFE wrapper/);
  assert(inspect(source.replace('if(stryMutAct_x("1")){{}}','if(stryMutAct_x("1")){}')).guard);
  for(const [active,expected] of [[undefined,7],['2',undefined],['1',null]]){
   if(active===undefined)delete process.env.__STRYKER_ACTIVE_MUTANT__;else process.env.__STRYKER_ACTIVE_MUTANT__=active;
   const part=fragment(source,info),context={};context.window=context;
   vm.runInNewContext(part.before+'const Lazy='+source.slice(initializer.start,initializer.end)+';window.result=Lazy.value;'+part.after,context);
   assert.equal(context.result,expected===null?undefined:expected);
   if(active===undefined){assert(context.__stryker__.mutantCoverage.static['1']);assert(context.__stryker__.mutantCoverage.static['2']);}
  }
  assert.throws(()=>objectInitializer({type:'ConditionalExpression',test:{type:'Identifier'}}),/Unknown instrumented/);
 }finally{if(old===undefined)delete process.env.__STRYKER_ACTIVE_MUTANT__;else process.env.__STRYKER_ACTIVE_MUTANT__=old;}
});
test('hero boundary closes the actual guarded IIFE and preserves its empty-body mutant',()=>{
 const old=process.env.__STRYKER_ACTIVE_MUTANT__;
 try{
  delete process.env.__STRYKER_ACTIVE_MUTANT__;let c={};c.window=c;vm.runInNewContext(hero(source,source.indexOf('// \u2500\u2500 Wiring')),c);assert.equal(c.geometryReview.Hero,1);assert.equal(c.unwanted,undefined);
  process.env.__STRYKER_ACTIVE_MUTANT__='1';c={};c.window=c;vm.runInNewContext(hero(source,source.indexOf('// \u2500\u2500 Wiring')),c);assert.equal(c.geometryReview,undefined);
  assert.throws(()=>hero(source,source.indexOf('window.Lazy')+3),/boundary/);
 }finally{if(old===undefined)delete process.env.__STRYKER_ACTIVE_MUTANT__;else process.env.__STRYKER_ACTIVE_MUTANT__=old;}
});
test('browser collector forwards executed mutation counters',async()=>{
 const seen=[],old=globalThis.__vfRecordBrowserCoverage;globalThis.__vfRecordBrowserCoverage=value=>seen.push(value);
 try{await collect({pages:()=>[{evaluate:async()=>({static:{'2':1},perTest:{}})}]});assert.equal(seen.length,1);assert.equal(seen[0].static['2'],1);}
 finally{if(old===undefined)delete globalThis.__vfRecordBrowserCoverage;else globalThis.__vfRecordBrowserCoverage=old;}
});

test('real browser executes the selected branch and reports nonempty hits',async()=>{
 const path=require('node:path');
 const root=path.resolve(__dirname,'../..');
 process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
 const browser=await require('../../tools/test-deps/node_modules/playwright').chromium.launch({headless:true});
 const old=process.env.__STRYKER_ACTIVE_MUTANT__,prior=globalThis.__vfRecordBrowserCoverage,seen=[];
 try{
  const info=inspect(source),initializer=find(info.ast,'Lazy');objectInitializer(initializer);
  const context=await browser.newContext();try{
   const page=await context.newPage();globalThis.__vfRecordBrowserCoverage=value=>seen.push(value);
   for(const active of [undefined,'2','1']){
    if(active===undefined)delete process.env.__STRYKER_ACTIVE_MUTANT__;else process.env.__STRYKER_ACTIVE_MUTANT__=active;
    const part=fragment(source,info);
    await page.goto('about:blank');await page.addScriptTag({content:part.before+'const Lazy='+source.slice(initializer.start,initializer.end)+';window.result=Lazy.value;function card(){return \"fixture-card\";}window.card=card;'+part.after});
    assert.equal(await page.evaluate(()=>window.result??null),active===undefined?7:null);
    assert.equal(await page.evaluate(()=>typeof window.card==='function'?window.card():null),active==='1'?null:'fixture-card');
    if(active===undefined){await collect(context);assert(Object.keys(seen[0].static).length>0);assert(seen[0].static['1']);assert(seen[0].static['2']);}
   }
  }finally{await context.close();}
 }finally{if(old===undefined)delete process.env.__STRYKER_ACTIVE_MUTANT__;else process.env.__STRYKER_ACTIVE_MUTANT__=old;if(prior===undefined)delete globalThis.__vfRecordBrowserCoverage;else globalThis.__vfRecordBrowserCoverage=prior;await browser.close();}
});


test('actual production Wiring boundary preserves the complete IIFE guard',()=>{
 const fs=require('node:fs'),path=require('node:path');
 const {wiringBoundary}=require('../../tools/source-fixture.cjs');
 const production=fs.readFileSync(path.resolve(__dirname,'../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js'),'utf8');
 const {at,outer}=wiringBoundary(production);
 const normal=hero(production,at);assert(normal.includes('window.geometryReview={Hero,Prefs,Customize,el}'));
 assert.equal(inspect(normal).guard,null);
 assert.throws(()=>hero(production,at-1),/runtime initializer boundary/);
 // Wrap the complete production IIFE body in Stryker's empty-body guard.
 const header='function stryNS_test(){return globalThis.__stryker__;}\nfunction stryCov_test(){}\nfunction stryMutAct_test(id){return stryNS_test().activeMutant===id;}\n';
 const start=outer.start+1,end=outer.end-1;
 const guarded=header+production.slice(0,start)+'if(stryMutAct_test("1")){}else{stryCov_test("1");'+production.slice(start,end)+'}'+production.slice(end);
 const exported=hero(guarded,wiringBoundary(guarded).at),parsed=inspect(exported);
 assert(parsed.guard,'the instrumented empty-body guard remains around the export');
 assert(exported.includes('window.geometryReview={Hero,Prefs,Customize,el}'));
});
