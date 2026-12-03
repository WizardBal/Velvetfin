/* Native tab/session/drain mechanics only. This is not an eight-hour soak. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {launch,sleep}=require('./playwright'),nativeSession=require('./native-session');
const {createTelemetryDrain,snapshot}=require('./metrics');
const arg=name=>process.argv[process.argv.indexOf('--'+name)+1];
async function main(){
 const base=arg('base'),output=arg('output'),identity=JSON.parse(fs.readFileSync(arg('identity-file'),'utf8')).identity;
 const record={scope:'Real native returning session, tab visibility and durable telemetry mechanics; no duration, leak or release qualification.',passed:false,identity,cycles:[]};
 let browser,page,drain,cdp,cover;
 try{
  browser=await launch({base,engine:'chromium',layout:'desktop',pidFile:arg('pid-file'),realVisibility:true});
  page=await nativeSession.createPage({browser,base,user:arg('user'),password:arg('password'),options:{longRunTelemetry:true}});
  drain=createTelemetryDrain(page,{file:path.join(output,'visibility-telemetry.jsonl'),identity,sourceFiles:[__filename]});
  await page.raw.emulateMedia({reducedMotion:'no-preference'});
  await page.navigate(new URL('web/#/home',base).href);await nativeSession.verify(page);
  await page.waitFor(()=>document.querySelector('.mqh-slide.is-active')&&document.querySelector('.mqh-card[data-id]'),{timeout:45000});
  await page.raw.bringToFront();await page.raw.mouse.move(1,1);
  await page.waitFor(()=>document.hidden===false,{timeout:5000});
  const until=Date.now()+45000;
  while(!page.sockets.some(socket=>!socket.closedAt&&socket.receivedFrames>0)){assert(Date.now()<until,'actual authenticated native socket has not received a frame');await sleep(100);}
  record.bootstrap=nativeSession.setupRecord(page);record.bootstrap.unexpected=nativeSession.setupUnexpected(page,record.bootstrap);
  assert.equal(record.bootstrap.unexpected.length,0,'unexpected native setup diagnostics');
  for(let index=0;index<2;index++){
   cover=await page.context.newPage();await cover.goto('about:blank');await cover.bringToFront();
   await page.waitFor(()=>document.hidden===true,{timeout:5000});
   const hidden=await page.evaluate(()=>({hidden:document.hidden,visibilityState:document.visibilityState}));
   await page.raw.bringToFront();await cover.close();cover=null;
   await page.waitFor(()=>document.hidden===false,{timeout:5000});
   record.cycles.push({index,hidden,shown:await page.evaluate(()=>({hidden:document.hidden,visibilityState:document.visibilityState})),at:new Date().toISOString()});
  }
  const first=await page.evaluate(()=>document.querySelector('.mqh-slide.is-active')?.dataset.id);
  await page.waitFor(id=>document.querySelector('.mqh-slide.is-active')?.dataset.id!==id,{timeout:30000},first);
  record.hero={from:first,to:await page.evaluate(()=>document.querySelector('.mqh-slide.is-active')?.dataset.id)};
  record.drain=await drain('before-native-GC');
  cdp=await page.context.newCDPSession(page.raw);await cdp.send('HeapProfiler.collectGarbage');
  record.afterGC=await snapshot(page);record.finalTelemetry=await drain('final');
  const final=nativeSession.setupRecord(page);assert.equal(nativeSession.setupUnexpected(page,final).length,0,'unexpected diagnostics during tab/hero/drain mechanics');
  assert.equal(await page.evaluate(()=>window.__vfUnhandled.length),0,'unhandled native rejection');
  record.passed=true;
 }catch(error){record.error=String(error.stack||error);process.exitCode=1;}
 finally{
  if(page){record.raw=nativeSession.setupRecord(page);record.failedRequests=page.failedRequests;record.unhandled=await page.evaluate(()=>window.__vfUnhandled).catch(()=>null);await page.screenshot(path.join(output,'visibility-preflight.png')).catch(()=>{});}
  if(drain&&!record.finalTelemetry)try{record.failureTelemetry=await drain('failure-before-close');}catch(error){record.failureTelemetryError=String(error);}
  fs.writeFileSync(path.join(output,'visibility-preflight.json'),JSON.stringify(record,null,2)+'\n');
  if(cover)await cover.close().catch(()=>{});if(cdp)await cdp.detach().catch(()=>{});await nativeSession.detach(page);if(browser)await browser.close();
 }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
