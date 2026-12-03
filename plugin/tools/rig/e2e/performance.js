/* Exact compiled-candidate cold-home measurements, scoped by the native main-document loader. */
'use strict';
const fs=require('node:fs'),path=require('node:path');
const {signIn,credentials,apiGet,checkConsole}=require('./run');
const {sleep,playwright,observeLayout}=require('./playwright');
const {traceTouchScroll}=require('./performance-timeline-trace');
const {snapshot,measurement,budgets,nativeSession}=require('./metrics');
const {beginCapture}=require('./performance-capture');
const bootstrapSession=require('./native-session');
const {deriveOwnership}=require('./performance-ownership');
const {waitForWarmup}=require('./performance-warmup');
function nativeReferences(profile,output,prefix){
 const crypto=require('node:crypto'),index=profile?.files?.find(file=>file.path==='index.html');
 if(!index||!profile?.configuredWebroot)return[];
 const bytes=fs.readFileSync(path.join(profile.configuredWebroot,'index.html')),sha256=crypto.createHash('sha256').update(bytes).digest('hex');
 if(sha256!==index.configuredSha256)throw Error('Owned original native HTML differs from its actual webroot manifest');
 const bodyFile=prefix+'-native-index.bin';fs.writeFileSync(path.join(output,bodyFile),bytes);
 return[{path:'index.html',sha256,bytes:bytes.length,bodyBase64:bytes.toString('base64'),bodyFile}];
}
async function run(browser,{base,user,password,output,tier='small',nativeWebProfile}){
 const results=[];
 for(const slow of tier==='large'?[false,true]:[false])for(const cpuThrottle of [1,4,6]){
  // Native CDP owns network counters. Timer and observer lifetimes are measured
  // in the separate leak lane, so omit their JS wrappers from this timed page.
  const page=await bootstrapSession.createPage({browser,base,user,password,options:{captureJsTraffic:false,captureJsLifecycle:false,captureWorkerStarts:true}}),profile=tier==='large'?(slow?'large-slow-nas':'large-lan'):'small-lan',record={name:profile+'-'+cpuThrottle+'x',profile,cpuThrottle,passed:false};let capture;
  try{
   capture=await beginCapture(page,{completeStacks:true});
   await page.navigate(new URL('web/#/home',base).href);await bootstrapSession.verify(page);
   await page.captureInitiators();
   const scope=await nativeSession(page);if(!scope.supported)throw Error(scope.unavailable.join('; '));await scope.session.send('Emulation.setCPUThrottlingRate',{rate:cpuThrottle});
   if(slow)await page.context.route('**/*',async route=>{await sleep(3000);await route.fallback();});
   try{record.warmup=await waitForWarmup(page,capture);}catch(error){record.warmup=error.warmupEvidence;throw error;}
   record.setup=bootstrapSession.setupRecord(page);record.setup.unexpected=bootstrapSession.setupUnexpected(page,record.setup);record.setup.passed=!record.setup.unexpected.length;
   if(!record.setup.passed)throw Error('Native performance setup has an unwaived diagnostic');
   
   const start={requests:page.requests.length,duplicates:page.duplicates.length,console:page.console.length,responses:page.badResponses.length,exceptions:page.exceptions.length};
   if(page.rigEnvironment?.longRunTelemetry!==false)throw Error('Short canonical performance requires longRunTelemetry=false');
   await capture.armReload(record.warmup);await page.raw.reload({waitUntil:'domcontentloaded',timeout:45000});
   await page.waitFor(()=>typeof window.__vfMetrics?.heroVisibleMs==='number'&&typeof window.__vfMetrics?.rowVisibleMs==='number',{timeout:30000});await sleep(500);
   const raw=await snapshot(page),legacyRequests=page.requests.slice(start.requests),legacyDuplicates=page.duplicates.slice(start.duplicates),network=capture.snapshotAt(raw);
   record.raw=raw;record.network=network;
   await scope.session.send('Emulation.setCPUThrottlingRate',{rate:1});
   network.preReloadWarmup=record.warmup;Object.assign(network,await capture.asyncStackTracesAfterSample(network));network.scriptHashes=await capture.scriptHashesAfterSample();
   record.wholePageMeasurement=measurement(raw,{profile,cpuThrottle,network});
   const nativeReferenceSources=nativeReferences(nativeWebProfile,output,record.name);
   Object.assign(network,await capture.sourceProofsAfterSample(network,{base,nativeWebProfile,output,prefix:record.name}));
   record.ownershipInputs={base,trustedInstrumentationSources:page.trustedInstrumentationSources||[],nativeReferenceSources};
   record.workBudget=deriveOwnership(network,{base,trustedInstrumentationSources:record.ownershipInputs.trustedInstrumentationSources,nativeWebProfile:{...nativeWebProfile,referenceSources:nativeReferenceSources}});
   record.networkBudgetScope=record.workBudget.policy;record.networkOwnershipComplete=record.workBudget.complete;
   network.budgetOwnership=record.workBudget;
   record.legacyWindow={method:'Historical Playwright request-index window; includes carry-in and is retained without subtraction',requests:legacyRequests,duplicates:legacyDuplicates};
   record.legacyWindow.measurement=measurement(raw,{profile,cpuThrottle,requests:record.legacyWindow.requests,duplicates:record.legacyWindow.duplicates});record.legacyWindow.measurement.firstHeroMs=raw.metrics.heroRafVisibleMs;
   record.measurement=measurement(raw,{profile,cpuThrottle,network});record.requests=network.coldDocument.requests;record.duplicates=network.coldDocument.duplicates;
   record.measurementMethods={scope:'Current loader/worker graph retained; every Velvetfin or unproven network owner is budgeted',hero:raw.metrics.heroVisibilityMethod,nonImageBytes:network.byteMethod,ownershipPolicy:record.workBudget.policy,wholePage:'Absolute hero/row/CLS, all long tasks and strict global task ceiling remain measured',legacyNonImageBytes:'PerformanceResourceTiming.transferSize; navigation excluded as in historical method'};
   // Beta CPU-throttled ceilings are reported. Independent Level 3 validation
   // still enforces these exact measurements for a public release.
   record.budget=budgets(record.measurement,{reportOnlyThrottled:true});record.server=await apiGet(base,await credentials(page),'/Velvetfin/Settings');
   await page.captureInitiators();checkConsole(page,{console:start.console,responses:start.responses,exceptions:start.exceptions});
   record.passed=record.budget.passed&&network.scopeComplete&&record.workBudget.complete;record.error=record.budget.failures.concat(network.scopeGaps,record.workBudget.errors).join('; ');await page.screenshot(path.join(output,'performance-'+record.name+'.png'));
  }catch(error){record.error=String(error.stack||error);}
  finally{if(!record.setup)record.setup=bootstrapSession.setupRecord(page);record.diagnostics={console:page.console,exceptions:page.exceptions,badResponses:page.badResponses,failedRequests:page.failedRequests,sockets:page.sockets,handshakes:page.bootstrapHandshakes};try{record.diagnostics.unhandledRejections=await page.evaluate(()=>window.__vfUnhandled||[]);}catch(error){record.diagnostics.unhandledReadError=String(error);record.passed=false;}if(capture)await capture.close().catch(error=>record.captureCleanupError=String(error));await bootstrapSession.detach(page);results.push(record);fs.writeFileSync(path.join(output,'performance-receipt.json'),JSON.stringify({passed:results.every(value=>value.passed),results},null,2)+'\n');await page.context.close();}
 }
 const mobileScroll=tier==='large'?await runMobileScroll(browser,{base,user,password,output}):[];
 const receipt={passed:results.every(value=>value.passed)&&mobileScroll.every(sample=>sample.passed===true),results,mobileScroll};
 fs.writeFileSync(path.join(output,'performance-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
 return receipt;
}

async function runMobileScroll(browser,{base,user,password,output}){
 const samples=[];
 const {userAgent,deviceScaleFactor,isMobile,hasTouch}=playwright.devices['Pixel 7'];
 for(const cpu of [1,4,6]){
  let page;
  try{
   page=await browser.newPage({
    uiLayout:'mobile',userAgent,viewport:{width:412,height:915},deviceScaleFactor,isMobile,hasTouch,
    reducedMotion:'no-preference',captureJsInitiatorStacks:false,captureJsTraffic:false,captureJsLifecycle:false
   });
   // Sign in through Jellyfin so the mobile user agent owns its native device identity.
   await signIn(page,base,user,password);
   await page.navigate(new URL('web/#/home',base).href);
   await observeLayout(page);
   await page.raw.waitForSelector('#indexPage:not(.hide) .mqh-root .mqh-row .mqh-card[data-id]',{timeout:30000});
   const sample=await traceTouchScroll(page.raw,sleep,cpu,5000,path.join(output,`mobile-scroll-${cpu}x.json`));
   await page.captureInitiators();
   checkConsole(page);
   samples.push(sample);
  }catch(error){samples.push({cpu,passed:false,error:String(error.stack||error)});}
  finally{if(page)await page.context.close();}
 }
 return samples;
}

module.exports={run,runMobileScroll};
