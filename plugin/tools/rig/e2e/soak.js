'use strict';
const fs=require('node:fs');const path=require('node:path');const {performance}=require('node:perf_hooks');
const {launch,sleep}=require('./playwright');const {signIn,credentials,apiGet,checkConsole,logout}=require('./run');const {snapshot,createTelemetryDrain}=require('./metrics');
const assert=(v,m)=>{if(!v)throw new Error(m);};
const nativeSession=require('./native-session');
const diagnostics=page=>page?({nativeSession:page.nativeSessionBootstrap,requests:page.requests,console:page.console,exceptions:page.exceptions,badResponses:page.badResponses,failedRequests:page.failedRequests,sockets:page.sockets,handshakes:page.bootstrapHandshakes}):null;
async function runSoak({base,user,password,hours=8,output,pidFile,identityFile}){
 assert(hours>=8,'A level-3 soak requires at least eight actual elapsed hours');
 const identity=JSON.parse(fs.readFileSync(identityFile,'utf8')).identity;assert(identity.zipSha256,'Soak must install the exact release ZIP');
 const browser=await launch({engine:'chromium',layout:'desktop',base,pidFile,realVisibility:true});let start=performance.now();const samples=[],failures=[];let page,drain;
 const write=(name,value)=>fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2)+'\n');
 try{
  page=await nativeSession.createPage({browser,base,user,password,options:{longRunTelemetry:true}});drain=createTelemetryDrain(page,{file:path.join(output,'soak-telemetry.jsonl'),identity,sourceFiles:[__filename]});await page.raw.emulateMedia({reducedMotion:'no-preference'});await page.navigate(new URL('web/#/home',base).href);await nativeSession.verify(page);checkConsole(page);
  await page.waitFor(()=>{const hero=document.querySelector('.mqh-slide.is-active img'),card=document.querySelector('.mqh-card[data-id] img');return[hero,card].every(x=>x&&x.complete&&x.naturalWidth>0&&getComputedStyle(x).opacity==='1');},{timeout:20000});
  assert(await page.raw.locator('.mqh-slide').count()>1,'Soak needs multiple Featured slides');
  const socketDeadline=Date.now()+15000;
  while(Date.now()<socketDeadline&&!page.sockets.some(s=>!s.closedAt&&s.receivedFrames>0))await sleep(100);
  assert(page.sockets.some(s=>!s.closedAt&&s.receivedFrames>0),'native authenticated WebSocket has not received a real server frame');
  await page.raw.mouse.move(1,1);
  const cdp=await page.context.newCDPSession(page.raw);await cdp.send('HeapProfiler.enable');
  async function sample(establishBaseline=false){
   const telemetry=await drain('sample-'+samples.length);
   await cdp.send('HeapProfiler.collectGarbage');
   const memory=await cdp.send('Runtime.getHeapUsage'),dom=await cdp.send('Memory.getDOMCounters');
   const metric=await snapshot(page);
   const state=await page.evaluate(()=>({active:document.querySelector('.mqh-slide.is-active')?.dataset.id,roots:document.querySelectorAll('.mqh-root').length,heroes:document.querySelectorAll('.mqh-hero').length,hidden:document.hidden,unhandled:window.__vfUnhandled}));
   assert(state.roots===1&&state.heroes===1,'soak lost/duplicated home');
   assert(!state.unhandled.length,'soak unhandled rejection');
   assert(page.sockets.some(s=>!s.closedAt&&s.receivedFrames>0),'native authenticated socket is disconnected');
   checkConsole(page);
   const sampledAt=performance.now(),at=new Date().toISOString();
   if(establishBaseline) start=sampledAt;
   return {elapsedMs:sampledAt-start,telemetry,memory,dom,metric,state,sockets:JSON.parse(JSON.stringify(page.sockets)),at};
  }
  await sleep(1500);
  const baseline=await sample(true);samples.push(baseline);write('soak-progress.json',{passed:false,status:'running',identity,hours,samples,failures});
  const target=hours*3600000;let nextCycle=600000,lastActive=baseline.state.active,advances=0;
  while(performance.now()-start<target){
   await sleep(Math.min(30000,target-(performance.now()-start)));await drain('interval-'+Math.floor((performance.now()-start)/1000));
   const active=await page.evaluate(()=>document.querySelector('.mqh-slide.is-active')?.dataset.id);if(active!==lastActive){advances++;lastActive=active;}
   if(performance.now()-start>=nextCycle){
    // A second real browser tab is brought forward. Verify the visibility event,
    // rather than writing document.hidden or dispatching a synthetic event.
    const cover=await page.context.newPage();await cover.goto('about:blank');await cover.bringToFront();await sleep(1000);const hidden=await page.raw.evaluate(()=>document.hidden);assert(hidden,'real tab hide did not make the home document hidden');await page.raw.bringToFront();await cover.close();await page.waitFor(()=>!document.hidden,{timeout:5000});
    const row=await sample();row.realTabHideObserved=hidden;row.realTabShowObserved=!row.state.hidden;row.advances=advances;samples.push(row);await page.screenshot(path.join(output,`soak-${samples.length}.png`));
    write('soak-progress.json',{passed:false,status:'running',identity,hours,elapsedMs:performance.now()-start,samples,failures});nextCycle+=600000;
   }
  }
  await page.raw.bringToFront();await page.raw.mouse.move(1,1);
  const finalWindow=await page.evaluate(()=>({active:document.querySelector('.mqh-slide.is-active')?.dataset.id,seconds:parseFloat(getComputedStyle(document.querySelector('.mqh-hero')).getPropertyValue('--mqh-dur'))||9}));
  await page.waitFor(id=>document.querySelector('.mqh-slide.is-active')?.dataset.id!==id,{timeout:Math.ceil(finalWindow.seconds*2000+1500)},finalWindow.active);
  const final=await sample();final.heroAdvancingAtEnd=final.state.active!==finalWindow.active;samples.push(final);assert(advances>0&&final.heroAdvancingAtEnd,'Featured was not advancing in the final visible window');
  assert(final.memory.usedSize-baseline.memory.usedSize<=5000000,'soak JS heap grew more than 5 MB');
  for(const key of ['nodes','jsEventListeners'])assert(final.dom[key]===baseline.dom[key],`soak ${key} changed: ${baseline.dom[key]} to ${final.dom[key]}`);
  for(const key of ['timeouts','intervals','observers'])assert(final.metric.counts[key]===baseline.metric.counts[key],`soak live ${key} changed`);
  const cycles=samples.filter(x=>x.realTabHideObserved&&x.realTabShowObserved).length;assert(cycles>=Math.floor(hours*6)-1,'soak did not complete every scheduled hide/show cycle');
  const counters=row=>({heapBytes:row.memory.usedSize,domNodes:row.dom.nodes,listeners:row.dom.jsEventListeners,timers:row.metric.counts.timeouts+row.metric.counts.intervals,observers:row.metric.counts.observers});
  const finalTelemetry=await drain('final-before-receipt');const receipt={schema_version:2,passed:true,finalTelemetry,identity,telemetryFile:path.join(output,'soak-telemetry.jsonl'),startedAt:baseline.at,finishedAt:new Date().toISOString(),requiredMs:target,elapsedMs:performance.now()-start,durationSeconds:(performance.now()-start)/1000,forcedGC:true,before:counters(baseline),after:counters(final),samples,advances,heroAdvancingAtEnd:final.heroAdvancingAtEnd,tabHidesObserved:cycles,hideShowCycles:cycles,requiredHideShowCycles:Math.floor(hours*6)-1,consoleErrors:[],gaps:[],manualGaps:['Machine sleep/resume requires a physical-session check.']};
  receipt.diagnostics=diagnostics(page);if(receipt.gaps.length)receipt.passed=false;write('soak-receipt.json',receipt);return receipt;
 }catch(error){let failureTelemetry;if(drain){try{failureTelemetry=await drain('failure-before-close');}catch(drainError){failureTelemetry={error:String(drainError)};}}failures.push(String(error.stack||error));const receipt={schema_version:2,passed:false,failureTelemetry,identity,telemetryFile:path.join(output,'soak-telemetry.jsonl'),elapsedMs:performance.now()-start,hours,samples,failures,diagnostics:diagnostics(page)};write('soak-receipt.json',receipt);throw error;}finally{await nativeSession.detach(page);await browser.close();}
}
module.exports={runSoak};
