'use strict';
// Production bytes, retained native Search DOM/CSS, trusted browser gestures.
// The fixture owns the service/controller boundary; no prototype is executed.
const nodeTest=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..'),inventory=require('./f14-search-inputs.cjs'),fixture=require('./f14-search-fixture.cjs');
const assets=require('../test_assets.cjs'),subject=assets.subject();
assert.notEqual(subject.kind,'legacy-test-override','Search requires canonical Assets');
const selectedAssets=Object.fromEntries(['boot.js','velvetfin.js','theme-core.css'].map(name=>[name,assets.assetPath(name,__filename)]));
const engines=process.env.VF_SEARCH_ENGINE?[process.env.VF_SEARCH_ENGINE]:inventory.engines;
assert(engines.every(engine=>inventory.engines.includes(engine)),'Unknown Search engine');
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),relative=file=>path.relative(root,file).replaceAll('\\','/');
const inputs=[...new Set([...inventory.inputFiles(root),...Object.keys(subject.inputHashes||{}),...Object.values(selectedAssets).map(relative),...(subject.manifestPath?[relative(subject.manifestPath)]:[])])].sort();
const hashes=()=>Object.fromEntries(inputs.map(name=>[name,sha(fs.readFileSync(path.join(root,name)))])),original=hashes();
const read=name=>{const key=path.isAbsolute(name)?relative(name):name,bytes=fs.readFileSync(path.join(root,key));assert.equal(sha(bytes),original[key],'Search input changed: '+key);return bytes.toString('utf8');};
for(const [name,file]of Object.entries(selectedAssets))assert.equal(original[relative(file)],subject.outputHashes[name],'Selected Search asset changed: '+name);
const native=inventory.nativeFiles(root),nativeSource=read(native.searchChunk);
for(const witness of ['searchPage','searchTextInput','searchFieldsInner','searchSuggestionsList','searchResults'])assert(nativeSource.includes(witness),'Retained Search selector witness missing: '+witness);
const files={'/boot.js':read(selectedAssets['boot.js']),'/velvetfin.js':read(selectedAssets['velvetfin.js']),'/theme-core.css':read(selectedAssets['theme-core.css']),'/native-main.css':read(native.main),'/native-search.css':read(native.search),'/native-card.css':read(native.card)};
const run='search-run-'+crypto.randomUUID(),output=assets.resultPath('f14-search-production/'+run);fs.mkdirSync(output,{recursive:true});
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const {failureTraceDirectory,traceFailures}=require('./offline_launch.cjs'),traceDirectory=failureTraceDirectory(root);
const playwright=require('../test-deps/node_modules/playwright'),outcomes=[],registered=[],browsers=new Map();
function test(name,engine,fn,{profile='desktop',dir='ltr',entry='boot-first'}={}){
 registered.push(name);
 const tracePath=traceDirectory&&path.join(traceDirectory,run,name.toLowerCase().replace(/[^a-z0-9-]+/g,'-')+'.zip');
 nodeTest.test(name,{timeout:120000},async t=>{
  const record={name,passed:false,skipped:false,todo:false};
  try{
   const browser=await getBrowser(engine);
   const context=await browser.newContext({viewport:{width:profile==='phone'?360:1280,height:900},hasTouch:profile==='phone',reducedMotion:'reduce'});
   try{
    await traceFailures(context,tracePath,async()=>{
     await fn(await open(context,profile,dir,entry));
     return !t.signal.aborted;
    });
   }finally{await context.close();}
   record.passed=!t.signal.aborted;
  }catch(error){record.error=String(error.stack||error);throw error;}
  finally{outcomes.push(record);}
 });
}
async function getBrowser(engine){
 if(!browsers.has(engine)){const executable=playwright[engine].executablePath(),digest=sha(fs.readFileSync(executable)),browser=await playwright[engine].launch({headless:true});browsers.set(engine,{browser,engine,version:browser.version(),executable:relative(executable),sha256:digest});}
 return browsers.get(engine).browser;
}
async function open(context,profile,dir,entry){
 const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!=='https://search-fixture.invalid')return route.abort();if(url.pathname==='/web/index.html')return route.fulfill({status:200,contentType:'text/html',body:fixture.html({dir,phone:profile==='phone',entry})});if(Object.hasOwn(files,url.pathname))return route.fulfill({status:200,contentType:url.pathname.endsWith('.js')?'text/javascript':'text/css',body:files[url.pathname]});return route.abort();});
 await page.goto('https://search-fixture.invalid/web/index.html#/search?query=retained');
 await page.waitForFunction(()=>window.Velvetfin?.prefs?.loadedFor==='viewer'&&window.Velvetfin.prefs.values?.theme==='off');
 await page.evaluate(()=>{searchView('viewbeforeshow');searchView('viewshow');});
 assert.equal(await gate(page),true,'Initial actor opt-out owns the actual theme link');
 const singleton=await page.evaluate(()=>{window.searchOriginalGate=window.__velvetfinThemeGate;return !window.firstSearchGate||window.firstSearchGate===window.searchOriginalGate;});assert(singleton,'Runtime adopts the boot singleton');
 await page.addScriptTag({url:'https://search-fixture.invalid/boot.js'});assert(await page.evaluate(()=>window.__velvetfinThemeGate===window.searchOriginalGate),'Repeated/late boot adopts runtime singleton');
 await fixtureControlsUsable(page);
 return {page,errors};
}
const gate=page=>page.evaluate(()=>document.getElementById('velvetfin-theme').disabled);
async function fixtureControlsUsable(page){assert(await page.evaluate(()=>{const header=document.getElementById('search-fixture-controls').getBoundingClientRect(),view=document.getElementById('searchPage').getBoundingClientRect();return header.bottom<=view.top+1&&[...document.querySelectorAll('#search-fixture-controls button')].every(button=>{const r=button.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return r.width>0&&r.height>=44&&r.top>=0&&r.bottom<=innerHeight&&(hit===button||button.contains(hit));});}),'Supplied fixture header reserves space and every native test control receives pointer input');}
async function enabledThemeReady(page){
 // Chromium may discard an initially disabled link's sheet, then reload it on
 // enable. A preference update is not its stylesheet load/parse boundary. Wait
 // for the real owned sheet, without polling for the desired appearance or
 // adding replacement CSS that could hide a production focus defect.
 await page.waitForFunction(()=>{const link=document.getElementById('velvetfin-theme');if(!link||link.disabled||!link.sheet)return false;try{return !link.sheet.disabled&&link.sheet.cssRules.length>0;}catch{return false;}});
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
}
async function look(page,on){await fixtureControlsUsable(page);await page.locator(on?'#look-on':'#look-off').click();await page.waitForFunction(on=>window.Velvetfin.prefs.values?.theme===(on?'on':'off')&&document.getElementById('velvetfin-theme').disabled===!on,on);if(on)await enabledThemeReady(page);await fixtureControlsUsable(page);}
async function searchRoute(page){await page.evaluate(()=>{location.hash='#/search?query=return';dispatchEvent(new Event('hashchange'));searchView('viewbeforeshow');searchView('viewshow');});}
async function snapshot(page){await page.evaluate(()=>document.activeElement?.blur());await page.mouse.move(0,0);await page.evaluate(async()=>{await Promise.all(document.getAnimations().filter(animation=>animation.effect.getTiming().iterations!==Infinity).map(animation=>animation.finished.catch(()=>{})));});return page.evaluate(()=>Object.fromEntries(['#searchTextInput','#suggestion','.searchResults .cardScalable','.searchResults .cardOverlayFab-primary'].map(selector=>{const node=document.querySelector(selector),s=getComputedStyle(node),r=node.getBoundingClientRect();return [selector,{color:s.color,background:s.backgroundColor,border:s.borderColor,radius:s.borderRadius,font:s.font,padding:s.padding,width:r.width,height:r.height}];})));}
async function focusProof(locator){return locator.evaluate(node=>{const s=getComputedStyle(node),rgb=v=>v.match(/[\d.]+/g)?.slice(0,3).map(Number),lum=v=>v.map(c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;}).reduce((a,c,i)=>a+c*[.2126,.7152,.0722][i],0);const a=rgb(s.outlineColor),b=rgb(s.backgroundColor),x=a&&lum(a),y=b&&lum(b),link=document.getElementById('velvetfin-theme');let ruleCount=null;try{ruleCount=link?.sheet?.cssRules.length??null;}catch{}return {active:document.activeElement===node,activeElement:document.activeElement?.tagName+'#'+document.activeElement?.id,focusVisible:node.matches(':focus-visible'),documentFocused:document.hasFocus(),style:s.outlineStyle,width:parseFloat(s.outlineWidth),outlineColor:s.outlineColor,background:s.backgroundColor,contrast:a&&b?(Math.max(x,y)+.05)/(Math.min(x,y)+.05):0,themeDisabled:link?.disabled,themeRules:ruleCount};});}
async function noHover(page){assert.deepEqual(await page.evaluate(()=>{const p=document.getElementById('searchPage');return {page:p.classList.contains('mqh-library-page'),artwork:!!p._mqCardArtwork,preview:!!document.querySelector('.mq-pop,.mq-hover-preview'),pilot:typeof window.mountF14SearchPilot};}),{page:false,artwork:false,preview:false,pilot:'undefined'},'Search remains native and never mounts LibraryHover/prototype');}
async function openResult(page){
 const artwork=page.locator('.searchResults .cardImageContainer').first();await artwork.scrollIntoViewIfNeeded();
 // Native Play occupies the artwork center. Select a real exposed artwork
 // pixel, prove its hit target, then deliver an ordinary trusted pointer click.
 const point=await artwork.evaluate(node=>{const r=node.getBoundingClientRect();for(const [x,y]of [[.15,.8],[.85,.8],[.5,.15],[.15,.5],[.85,.5]]){const px=r.left+r.width*x,py=r.top+r.height*y,hit=document.elementFromPoint(px,py);if(hit===node||node.contains(hit))return {x:r.width*x,y:r.height*y};}return null;});
 assert(point,'Native result artwork has an exposed original anchor hit target');await artwork.click({position:point});assert.match(await page.evaluate(()=>location.hash),/^#\/details\?id=result-0$/,'Native result link opens its original exact details route');
}
async function keyboard({page,errors}){
 const input=page.locator('#searchTextInput'),suggestion=page.locator('#suggestion');await look(page,true);
 assert.equal(await suggestion.getAttribute('tabindex'),null,'No pilot tabindex observer is mounted');
 await input.focus();await page.keyboard.press('Tab');let focus=await focusProof(suggestion);assert(focus.active,'Native Tab reaches suggestion; WebKit missing Tab must remain a failure; '+JSON.stringify(focus));
 assert(focus.active&&focus.style!=='none'&&focus.width>=2,'Suggestion has visible native keyboard focus; '+JSON.stringify(focus));
 await page.keyboard.press('Shift+Tab');focus=await focusProof(input);assert(focus.active&&focus.style!=='none'&&focus.width>=2&&focus.contrast>=3,'Input keyboard focus remains visible with 3:1 contrast; '+JSON.stringify(focus));
 await page.keyboard.press('Tab');await page.keyboard.press('Enter');assert.equal(await page.evaluate(()=>location.hash),'#/details?id=suggested','Native suggestion preserves keyboard activation');assert.deepEqual(errors,[]);
}
async function journey({page,errors},engine,profile,dir,entry){
 const input=page.locator('#searchTextInput'),suggestion=page.locator('#suggestion');
 await input.fill('Star');await page.waitForFunction(()=>document.getElementById('search-status').textContent==='2 results for Star');assert.equal(await page.locator('.searchResults .card').count(),2);
 const stock=await snapshot(page);await look(page,true);const themed=await snapshot(page);assert.notEqual(themed['#searchTextInput'].background,stock['#searchTextInput'].background,'Actual production stylesheet changes native Search');
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'Search fits viewport in '+dir+' '+profile);await noHover(page);
 for(const name of ['viewbeforeshow','viewshow']){await page.evaluate(name=>searchView(name),name);assert.equal(await gate(page),false,'Search lifecycle '+name+' remains themed');}
 assert.equal(await suggestion.getAttribute('tabindex'),null,'No pilot tabindex observer is mounted');
 await suggestion.click();assert.equal(await page.evaluate(()=>location.hash),'#/details?id=suggested');assert(await page.evaluate(()=>searchFixture.trusted.some(event=>event.kind==='link'&&event.id==='suggestion'&&event.trusted)),'Suggestion uses trusted native click');await searchRoute(page);
 // Dynamic query results are rendered by the supplied controller boundary. The
 // native anchors/buttons retain their default browser behavior and own handlers.
 await input.fill('Galaxy');await page.waitForFunction(()=>document.getElementById('search-status').textContent==='2 results for Galaxy');assert.equal(await input.inputValue(),'Galaxy');assert((await page.locator('.cardText').first().textContent()).includes('Galaxy'));
 await input.fill('');await page.waitForFunction(()=>document.querySelectorAll('.searchResults .card').length===0);await input.fill('Star');await page.waitForFunction(()=>document.querySelectorAll('.searchResults .card').length===2);
 const play=page.locator('[data-native="play"]').first(),favorite=page.locator('[data-native="favorite"]').first();
 await play.click();assert.equal(await page.evaluate(()=>searchFixture.plays),1);await favorite.click();assert.equal(await favorite.getAttribute('aria-pressed'),'true');await favorite.focus();await page.keyboard.press('Enter');assert.equal(await favorite.getAttribute('aria-pressed'),'false','Native result button keeps keyboard activation');
 assert(await page.evaluate(()=>searchFixture.trusted.filter(event=>['play','favorite'].includes(event.kind)).every(event=>event.trusted)),'Native result controls receive trusted gestures');
 await openResult(page);await searchRoute(page);await noHover(page);
 await page.locator('#edit-metadata').click();assert.equal(await gate(page),false,'Metadata keeps the Search look');await page.evaluate(()=>{searchView('viewbeforeshow');searchView('viewshow');Velvetfin.prefs.apply();});assert.equal(await gate(page),false,'Metadata keeps the look during Search lifecycle/pref repaint');await page.locator('#close-metadata').click();await page.waitForFunction(()=>!document.getElementById('velvetfin-theme').disabled);
 await page.locator('#start-player').click();assert.equal(await gate(page),false);await page.locator('#pause-player').click();await page.evaluate(()=>{searchView('viewshow');Velvetfin.prefs.apply();});assert.equal(await gate(page),false,'Playback keeps the look on');await page.locator('#exit-player').click();await page.waitForFunction(()=>!document.getElementById('velvetfin-theme').disabled);
 await page.screenshot({path:path.join(output,`${engine}-${profile}-${dir}-${entry}-on.png`),animations:'disabled'});
 await look(page,false);await page.mouse.move(0,0);assert.deepEqual(await snapshot(page),stock,'Opt-out restores exact stock input/suggestion/card/action appearance and dimensions');
 assert.equal(await suggestion.getAttribute('tabindex'),null);await page.evaluate(()=>{searchView('viewbeforeshow');searchView('viewshow');});assert.equal(await gate(page),true,'Opt-out survives Search view events');
 await page.locator('#switch-actor').click();await page.waitForFunction(()=>Velvetfin.prefs.loadedFor==='other'&&Velvetfin.prefs.values?.theme==='on');assert.equal(await gate(page),false,'Other actor gets their own enabled choice');await page.locator('#switch-actor').click();await page.waitForFunction(()=>Velvetfin.prefs.loadedFor==='viewer'&&Velvetfin.prefs.values?.theme==='off');assert.equal(await gate(page),true,'Returning actor retains their own opt-out');
 await openResult(page);assert(await page.evaluate(()=>searchFixture.trusted.some(event=>event.kind==='link'&&event.id==='result-0'&&event.trusted)),'Opted-out result link remains trusted and native');await searchRoute(page);
 await page.screenshot({path:path.join(output,`${engine}-${profile}-${dir}-${entry}-off.png`),animations:'disabled'});assert.deepEqual(errors,[],'No browser runtime errors');
}
for(const engine of engines){
 for(const profile of inventory.profiles)for(const dir of inventory.directions)for(const entry of inventory.entries)test(`${engine}: ${profile} ${dir} ${entry} native Search journey`,engine,state=>journey(state,engine,profile,dir,entry),{profile,dir,entry});
 for(const profile of inventory.profiles)for(const dir of inventory.directions)test(`${engine}: ${profile} ${dir} native Search keyboard traversal and focus`,engine,keyboard,{profile,dir});
 test(`${engine}: detects unguarded-opt-out-css`,engine,async ({page})=>{
  await page.locator('#searchTextInput').fill('Star');await page.waitForFunction(()=>document.querySelectorAll('.searchResults .card').length===2);const stock=await snapshot(page);await look(page,true);await look(page,false);assert.deepEqual(await snapshot(page),stock,'Positive opt-out baseline restores stock');
  // Reproduce the reviewed defect: Search styles survive disabling the owned
  // link because an extra, unguarded style element owns them. No pilot CSS.
  await look(page,true);const rules=await page.evaluate(()=>[...document.getElementById('velvetfin-theme').sheet.cssRules].filter(rule=>rule.selectorText?.includes('searchPage')).map(rule=>rule.cssText).join('\n'));await look(page,false);
  assert(rules.includes('searchfields-txtSearch'),'Control extracts actual selected production Search CSS');assert.equal(await gate(page),true,'Owned production stylesheet stays disabled before the leak control');const leaked=await page.addStyleTag({content:rules});assert.equal(await gate(page),true,'Only leaked rules bypass opt-out; the real theme link remains disabled');
  await assert.rejects(async()=>assert.deepEqual(await snapshot(page),stock,'Opt-out must restore stock Search appearance'),error=>error.code==='ERR_ASSERTION'&&error.message.includes('Opt-out must restore stock Search appearance'));
  await leaked.evaluate(node=>node.remove());assert.deepEqual(await snapshot(page),stock,'Removing only leaked CSS repairs the same invariant');
 });
 test(`${engine}: detects broken-result-link`,engine,async ({page})=>{
  await page.locator('#searchTextInput').fill('Star');await page.waitForFunction(()=>document.querySelectorAll('.searchResults .card').length===2);await look(page,true);await openResult(page);await searchRoute(page);
  const link=page.locator('.searchResults .cardImageContainer').first();await link.evaluate(node=>node.href='#/search?broken-result=1');
  await assert.rejects(()=>openResult(page),error=>error.code==='ERR_ASSERTION'&&error.message.includes('Native result link opens its original exact details route'));
  await link.evaluate(node=>node.href='#/details?id=result-0');await openResult(page);
 });
}
nodeTest.after(async()=>{
 const errors=[];try{assert.deepEqual(hashes(),original,'Search inputs changed during execution');assert.deepEqual([...registered].sort(),inventory.expected(engines).sort(),'Search registration inventory');}catch(error){errors.push(error.message);}
 for(const value of browsers.values()){try{assert.equal(sha(fs.readFileSync(path.join(root,value.executable))),value.sha256,'Search browser binary changed');await value.browser.close();}catch(error){errors.push(error.message);}}
 const expected=inventory.expected(engines),complete=outcomes.length===expected.length&&expected.every(name=>outcomes.filter(test=>test.name===name).length===1),passed=complete&&outcomes.every(test=>test.passed)&&!errors.length;
 const receipt={schema:'velvetfin-f14-search-production/v1',run,node:process.version,subject:{id:subject.id,kind:subject.kind,outputHashes:subject.outputHashes},engines,expected,tests:outcomes,passed,complete,qualifying:passed&&JSON.stringify(engines)===JSON.stringify(inventory.engines),errors,inputHashes:original,selectedAssets:Object.fromEntries(Object.entries(selectedAssets).map(([name,file])=>[name,{path:relative(file),sha256:original[relative(file)]}])),transformations:[],browsers:[...browsers.values()].map(({browser,...identity})=>identity),scope:'Retained Jellyfin 12.3 Search selectors and native CSS with actual selected production boot/runtime/theme bytes; supplied query service, controller, dashboard tokens and native action counters.',limitations:['No live Jellyfin React search/query/account controller or installed plugin journey was executed.','Dashboard theme token environment is supplied by the retained fixture; server ThemeCssBuilder output is not executed or qualified here.','Player checks use native-shaped surfaces and lifecycle events, not decoded media playback.','Desktop/phone viewports, RTL and browser input are emulation; physical keyboard, Android/iOS app, touch hardware and device testing remain unverified.','No pilot tabindex observer repairs WebKit Tab behavior; missing native link traversal fails the journey.']};
 fs.writeFileSync(path.join(output,'receipt.json'),JSON.stringify(receipt,null,2)+'\n',{flag:'wx'});console.log('F14 Search production receipt: '+path.join(output,'receipt.json'));assert.deepEqual(errors,[],'Search input/registration integrity');
});
