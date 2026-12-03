/* Actual cold-home UI interval for matching native server CPU/memory samples. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch,sleep}=require('./playwright'),{signIn,credentials,apiGet,checkConsole}=require('./run'),{snapshot}=require('./metrics');
const arg=name=>process.argv[process.argv.indexOf('--'+name)+1];
const assert=(condition,message)=>{if(!condition)throw Error(message);};
(async()=>{
 const output=arg('output'),base=arg('base'),identity=JSON.parse(fs.readFileSync(arg('identity-file'),'utf8')),tier=identity.tier.tier;
 const browser=await launch({engine:'chromium',layout:'desktop',base,pidFile:arg('pid-file')});
 const receipt={passed:false,tier,assertions:['visible','requests','state','console']};let page;
 try{
  page=await browser.newPage();await signIn(page,base,arg('user'),arg('password'));const signed=await credentials(page);
  const firstRequest=page.requests.length,firstConsole=page.console.length,firstResponse=page.badResponses.length,firstException=page.exceptions.length;
  receipt.startEpochMs=Date.now();await page.reload();
  await page.waitFor(()=>{const root=document.querySelector('.mqh-root');return root&&root.getBoundingClientRect().width>0;});
  if(tier!=='empty')await page.waitFor(()=>[document.querySelector('.mqh-slide.is-active img'),document.querySelector('.mqh-row .mqh-card[data-id] img')].every(image=>image&&image.complete&&image.naturalWidth>0&&getComputedStyle(image).opacity==='1'&&image.getBoundingClientRect().width>0),{timeout:60000});
  await sleep(500);receipt.endEpochMs=Date.now();receipt.dom=await page.evaluate(()=>({roots:document.querySelectorAll('.mqh-root').length,heroes:document.querySelectorAll('.mqh-hero').length,cards:document.querySelectorAll('.mqh-card[data-id]').length,xss:!!window.__velvetfinXss||!!window.__vfXss,unhandled:window.__vfUnhandled,width:innerWidth,scrollWidth:document.documentElement.scrollWidth}));
  assert(receipt.dom.roots===1&&receipt.dom.heroes<=1&&!receipt.dom.xss&&!receipt.dom.unhandled.length,'cold home visible state failed');
  assert(receipt.dom.scrollWidth<=receipt.dom.width+2,'cold home overflows the viewport');
  const current=await credentials(page);assert(current.UserId===signed.UserId,'cold home changed native account');
  const preferences=await apiGet(base,current,`/DisplayPreferences/velvetfin?userId=${current.UserId}&client=velvetfin`),settings=await apiGet(base,current,'/Velvetfin/Settings');
  assert(preferences&&preferences.CustomPrefs&&Array.isArray(settings.defaultHidden||settings.DefaultHidden),'actual persisted/private settings are unavailable');
  receipt.state={userId:current.UserId,preferences,settings};receipt.resources=await snapshot(page);receipt.requests=page.requests.slice(firstRequest);assert(receipt.requests.length>0,'no actual cold-home requests were observed');
  await page.captureInitiators();checkConsole(page,{console:firstConsole,responses:firstResponse,exceptions:firstException});receipt.console=page.console.slice(firstConsole);receipt.exceptions=page.exceptions.slice(firstException);
  await page.screenshot(path.join(output,'server-home-cold.png'));receipt.passed=true;
 }catch(error){receipt.error=String(error.stack||error);if(page)await page.screenshot(path.join(output,'server-home-failure.png')).catch(()=>{});}
 finally{fs.writeFileSync(path.join(output,'server-home-receipt.json'),JSON.stringify(receipt,null,2)+'\n');await browser.close();}
 if(!receipt.passed)throw Error(receipt.error);
})().catch(error=>{console.error(error);process.exitCode=1;});
