/* Matched native stock control uses the same loader-bound capture as the candidate. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {launch,sleep}=require('./playwright');
const {snapshot,measurement,nativeSession}=require('./metrics');
const {beginCapture}=require('./performance-capture');
const bootstrapSession=require('./native-session');
const arg=name=>process.argv[process.argv.indexOf('--'+name)+1];
async function main(){
 const base=arg('base'),output=arg('output'),browser=await launch({base,engine:'chromium',layout:'desktop',pidFile:arg('pid-file')}),results=[];
 try{for(const cpuThrottle of [1,4,6]){
  const page=await bootstrapSession.createPage({browser,base,user:arg('user'),password:arg('password')});let capture;
  try{
   capture=await beginCapture(page);
   await page.navigate(new URL('web/#/home',base).href);await bootstrapSession.verify(page);
   const setup=bootstrapSession.setupRecord(page);setup.unexpected=bootstrapSession.setupUnexpected(page,setup);if(setup.unexpected.length)throw Error('Native stock setup has an unwaived diagnostic: '+JSON.stringify(setup.unexpected));
   if(await page.evaluate(()=>!!document.querySelector('.mqh-root,.mqx-hbtn,script[src*="velvetfin/boot.js"]')))throw Error('stock performance control contains Velvetfin');
   await page.context.addInitScript(()=>{window.__vfNativeRowPaint=null;function paint(){const cards=Array.from(document.querySelectorAll('#indexPage:not(.hide) .cardImageContainer'));for(const card of cards){const box=card.getBoundingClientRect(),background=getComputedStyle(card).backgroundImage;const match=background.match(/url\(["']?([^"')]+)["']?\)/);if(box.width&&box.height&&box.top<innerHeight&&box.bottom>0&&match&&performance.getEntriesByName(match[1]).some(resource=>resource.responseEnd>0)){window.__vfNativeRowPaint=performance.now();return;}}requestAnimationFrame(paint);}requestAnimationFrame(paint);});
   const scope=await nativeSession(page);if(!scope.supported)throw Error(scope.unavailable.join('; '));await scope.session.send('Emulation.setCPUThrottlingRate',{rate:cpuThrottle});
   const start={requests:page.requests.length,duplicates:page.duplicates.length};await capture.armReload();await page.reload();
   await page.waitFor(()=>typeof window.__vfNativeRowPaint==='number',{timeout:30000});await sleep(500);
   const raw=await snapshot(page),legacyRequests=page.requests.slice(start.requests),legacyDuplicates=page.duplicates.slice(start.duplicates),network=capture.snapshotAt(raw);network.scriptHashes=await capture.scriptHashesAfterSample();
   const actual=measurement(raw,{profile:'stock-small-lan',cpuThrottle,network});actual.firstRowMs=await page.evaluate(()=>window.__vfNativeRowPaint);
   const legacyWindow={method:'Historical request-index window retained including carry-in',requests:legacyRequests,duplicates:legacyDuplicates};legacyWindow.measurement=measurement(raw,{profile:'stock-small-lan',cpuThrottle,requests:legacyWindow.requests,duplicates:legacyWindow.duplicates});legacyWindow.measurement.firstRowMs=actual.firstRowMs;
   results.push({name:'stock-small-lan-'+cpuThrottle+'x',stock:true,setup,measurement:actual,measurementMethods:{scope:'new main-document loaderId plus explicitly proven current-document worker ResourceTiming',firstRow:'RAF native CSS background image loaded with visible geometry',nonImageBytes:network.byteMethod},raw,network,requests:network.coldDocument.requests,duplicates:network.coldDocument.duplicates,legacyWindow,console:page.console,exceptions:page.exceptions});
   fs.writeFileSync(path.join(output,'stock-performance-receipt.json'),JSON.stringify({stock:true,results,matchedMethod:'Native UI sign-in, isolated context, cold reload bound to main-document loader, same500ms after actual visible artwork and same CPU rates; all carry-in/unknown loader traffic retained separately.'},null,2)+'\n');console.log(JSON.stringify(actual));
  }finally{if(capture)await capture.close();await bootstrapSession.detach(page);await page.context.close();}
 }}finally{await browser.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
