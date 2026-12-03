/* Pinned Playwright transport. Network routes fail closed outside the rig origin. */
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const ROOT=process.env.VELVETFIN_WORKSPACE_ROOT||path.resolve(__dirname,'../../../..');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(ROOT,'.test-results/playwright-browsers');
const playwright=require(path.join(ROOT,'tools/test-deps/node_modules/playwright'));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function installUiFixture({layout,uiLanguage}){if(location.protocol==='http:'||location.protocol==='https:'){localStorage.setItem('layout',layout);localStorage.setItem('language',uiLanguage);}window.__vfUiLanguage=uiLanguage;window.__vfXss=false;window.__vfUnhandled=[];addEventListener('unhandledrejection',e=>window.__vfUnhandled.push(String(e.reason)));}
async function observeLayout(page){const requested=page.rigEnvironment.layout;await page.raw.evaluate(()=>scrollTo(0,0));const observed=await page.evaluate(()=>{const visible=node=>{const box=node.getBoundingClientRect(),style=getComputedStyle(node);return box.width>0&&box.height>0&&box.bottom>0&&style.display!=='none'&&style.visibility!=='hidden';};const modern=Array.from(document.querySelectorAll('.MuiToolbar-root')).filter(visible),legacy=Array.from(document.querySelectorAll('.headerTop,.headerUserButton')).filter(visible);return{rootClasses:document.documentElement.className,bodyClasses:document.body.className,headerKind:modern.length?'modern':legacy.length?'legacy':'unknown',modernHeaderCount:modern.length,legacyHeaderCount:legacy.length,storedLayout:localStorage.getItem('layout'),viewport:{width:innerWidth,height:innerHeight},maxTouchPoints:navigator.maxTouchPoints};});const family=requested.split('-')[0],classes=observed.rootClasses+' '+observed.bodyClasses;if(!classes.includes('layout-'+family))throw new Error('Native layout did not apply requested '+requested+': '+JSON.stringify(observed));if(requested.endsWith('-legacy')&&observed.headerKind!=='legacy')throw new Error('Native legacy header was not actually offered/applied: '+JSON.stringify(observed));page.rigEnvironment.observedLayout=observed;return observed;}
class Page {
 constructor(raw,context,blocked){
  this.raw=raw;this.context=context;this.blocked=blocked;this.console=[];this.consoleArgumentReads=new Set();this.exceptions=[];this.requests=[];this.requestRecords=new WeakMap();this.preferenceReads=[];this.badResponses=[];this.failedRequests=[];this.pending=new Map();this.pendingByRequest=new Map();this.duplicates=[];this.sockets=[];
  raw.on('websocket',socket=>{const url=new URL(socket.url());for(const key of [...url.searchParams.keys()])if(/^(api_?key|token|access_token)$/i.test(key))url.searchParams.set(key,'REDACTED');const entry={url:url.href,playwrightGuid:socket._guid,createdAt:Date.now(),sentFrames:0,receivedFrames:0,messageTypes:[],closedAt:null,errors:[]};this.sockets.push(entry);socket.on('framesent',()=>entry.sentFrames++);socket.on('framereceived',frame=>{entry.receivedFrames++;try{const body=JSON.parse(String(frame.payload));if(body.MessageType)entry.messageTypes.push(body.MessageType);}catch{}});socket.on('close',()=>entry.closedAt=Date.now());socket.on('socketerror',error=>entry.errors.push(String(error)));});
  raw.on('console',m=>{
   const entry={type:m.type(),text:m.text(),url:m.location().url,at:Date.now()};
   this.console.push(entry);
   if(!['error','warning'].includes(entry.type))return;
   const read=Promise.all(m.args().slice(0,5).map(argument=>argument.evaluate(value=>{
    if(value instanceof Error)return{message:value.message,stack:value.stack};
    if(value&&typeof value==='object')return{type:value.type,details:value.details,fatal:value.fatal,reason:value.reason,error:value.error?{message:value.error.message,stack:value.error.stack}:undefined};
    return typeof value==='string'?value:typeof value;
   }))).then(args=>entry.arguments=args).catch(()=>{});
   this.consoleArgumentReads.add(read);
   void read.then(()=>this.consoleArgumentReads.delete(read));
  });
  raw.on('pageerror',e=>this.exceptions.push({text:e.stack||e.message,at:Date.now()}));
  raw.on('request',r=>{const key=r.method()+' '+r.url();if(this.pending.has(key))this.duplicates.push({key,at:Date.now()});this.pending.set(key,(this.pending.get(key)||0)+1);this.pendingByRequest.set(r,key);const record={requestGuid:r._guid,method:r.method(),url:r.url(),body:r.postData(),type:r.resourceType(),at:Date.now()};if(this.rigEnvironment?.engine==='chromium')try{record.nativeRequestId=require('./native-body').requestIdOfRequest(r);}catch(error){record.requestIdentityError=String(error.message);}if(r.method()==='GET'&&/\/DisplayPreferences\/(velvetfin|marquee)(?:[/?]|$)/i.test(new URL(r.url()).pathname)){record.preferenceRead={url:r.url(),requestedAt:record.at,readable:false,pending:true};this.preferenceReads.push(record.preferenceRead);}this.requests.push(record);this.requestRecords.set(r,record);});
  const finish=r=>this.finishPending(r);
  raw.on('requestfinished',r=>{
   finish(r);
   const record=this.requestRecords.get(r);
   if(record?.method!=='GET'||record.type!=='stylesheet'||record.status!==200||!record.nativeRequestId||!record.requestGuid||
     !/\/\d+\.[a-f0-9]{20}\.css$/.test(new URL(record.url).pathname))return;
   const timing=r.timing();
   if(![timing.startTime,timing.responseEnd].every(Number.isFinite)||timing.responseEnd<0)return;
   record.stylesheetCompletion=Object.hasOwn(record,'stylesheetCompletion')?null:
    {finishedAt:Date.now(),timing:{startTime:timing.startTime,responseEnd:timing.responseEnd}};
  });raw.on('requestfailed',r=>{
   finish(r);const record=this.requestRecords.get(r),error=r.failure()?.errorText,at=Date.now();
   if(record&&Object.hasOwn(record,'stylesheetCompletion'))record.stylesheetCompletion=null;
   if(record?.preferenceRead)Object.assign(record.preferenceRead,{pending:false,completedAt:at,error});
   this.failedRequests.push({url:r.url(),method:r.method(),requestGuid:record?.requestGuid,nativeRequestId:record?.nativeRequestId,error,at});
  });
  raw.on('response',r=>{const record=this.requestRecords.get(r.request());if(record){record.status=r.status();record.contentType=r.headers()['content-type']||'';}if(r.status()>=400)this.badResponses.push({url:r.url(),status:r.status(),at:Date.now()});if(record?.preferenceRead){const read=record.preferenceRead;read.status=r.status();r.json().then(value=>{const prefs=value?.CustomPrefs,keys=['home','theme','motion','rowsOff','libsCustom','libsHidden','services','look','hero'];read.readable=r.ok()&&!!value&&typeof value==='object'&&!Array.isArray(value)&&!!prefs&&typeof prefs==='object'&&!Array.isArray(prefs)&&keys.every(key=>prefs[key]===undefined||typeof prefs[key]==='string');},error=>{read.error=String(error.message);}).finally(()=>{const timing=r.request().timing();read.completedAt=timing.responseEnd>=0?timing.startTime+timing.responseEnd:Date.now();read.pending=false;}).catch(()=>{});}});
  raw.on('dialog',d=>d.dismiss());
 }
 get url(){return this.raw.url();}
 async flushConsoleArguments(){await Promise.all(this.consoleArgumentReads);}
 async captureInitiators(){try{const items=await this.raw.evaluate(()=>window.__vfTraffic||[]);const entries=new Map((this.nativeTraffic||[]).concat(items).map(item=>[item.at+' '+item.url+' '+(item.method||'GET'),item]));this.nativeTraffic=[...entries.values()];for(const request of this.requests){if(request.initiatorStack)continue;const candidate=items.filter(item=>item.url===request.url&&Math.abs(item.at-request.at)<100).at(-1);if(candidate)request.initiatorStack=candidate.stack;}}catch{}}
 finishPending(request){const key=this.pendingByRequest.get(request);if(key===undefined)return;this.pendingByRequest.delete(request);const count=this.pending.get(key)||0;if(count<=1)this.pending.delete(key);else this.pending.set(key,count-1);}
 async navigate(url,{replaceInitial=false}={}){
  await this.captureInitiators();
  if(this.beforeTelemetryNavigation)await this.beforeTelemetryNavigation('before-navigate');
  const options={waitUntil:'domcontentloaded',timeout:45000};
  if(replaceInitial){
   if(this.url!=='about:blank')throw Error('Only the initial blank document can be replaced');
   await Promise.all([
    this.raw.waitForURL(url,options),
    this.raw.evaluate(target=>location.replace(target),url),
   ]);
  }else await this.raw.goto(url,options);
  if(url==='about:blank')for(const request of [...this.pendingByRequest.keys()])this.finishPending(request);
 }
 async reload(){await this.captureInitiators();if(this.beforeTelemetryNavigation)await this.beforeTelemetryNavigation('before-reload');await this.raw.reload({waitUntil:'domcontentloaded',timeout:45000});}
 async evaluate(fn,...args){if(typeof fn==='string')return this.raw.evaluate(fn);return this.raw.evaluate(({source,args})=>(0,eval)('('+source+')')(...args),{source:String(fn),args});}
 async waitFor(fn,opts={},...args){const h=await this.raw.waitForFunction(({source,args})=>(0,eval)('('+source+')')(...args),{source:String(fn),args},{timeout:opts.timeout||20000,polling:100});try{return await h.jsonValue();}finally{await h.dispose();}}
 async click(selector,opts={}){if(typeof selector==='string')await this.raw.locator(selector).first().click({timeout:15000});else{const h=await this.raw.evaluateHandle(({source,args})=>(0,eval)('('+source+')')(...args),{source:String(selector),args:opts.args||[]});try{if(!h.asElement())throw new Error('click target not found');await h.asElement().click({timeout:15000});}finally{await h.dispose();}}}
 async type(value){await this.raw.keyboard.type(value);}
 async press(key){await this.raw.keyboard.press(key==='Space'?' ':key);}
 async screenshot(file){await this.raw.screenshot({path:file,fullPage:false,animations:'disabled'});}
 async setViewport(width,height){await this.raw.setViewportSize({width,height});}
 async touch(type,points){const engine=this.rigEnvironment.engine,delegate=this.raw._connection.toImpl(this.raw).delegate;const transport=engine==='chromium'?delegate.rawTouchscreen._client:engine==='firefox'?delegate.rawTouchscreen._client:delegate.rawTouchscreen._pageProxySession;const method=engine==='firefox'?'Page.dispatchTouchEvent':'Input.dispatchTouchEvent';const touchPoints=engine==='chromium'&&(type==='touchEnd'||type==='touchCancel')?[]:points.map((p,i)=>engine==='webkit'?{x:Math.round(p.x),y:Math.round(p.y),id:i+1}:{x:p.x,y:p.y});await transport.send(method,{type,touchPoints,modifiers:0});}
}
async function launch({engine='chromium',base,layout='desktop',pidFile,headless=true,realVisibility=false}){
 const options={headless,env:{...process.env,NO_PROXY:'127.0.0.1,localhost,::1',no_proxy:'127.0.0.1,localhost,::1'}};
 options.proxy={server:'http://127.0.0.1:9',bypass:'127.0.0.1,localhost,::1'};
 if(engine==='firefox')options.firefoxUserPrefs={...require('./firefox-offline-prefs.json').preferences,'browser.policies.alternatePath':path.join(__dirname,'firefox-offline-policies.json')};
 if(engine==='firefox')options.env.PLAYWRIGHT_FIREFOX_POLICIES_JSON=path.join(__dirname,'firefox-offline-policies.json');
 if(engine==='firefox'&&process.env.VELVETFIN_RIG_FIREFOX_NETLOG==='1'){options.env.MOZ_LOG='timestamp,nsHttp:5,nsHostResolver:3,proxy:5';options.env.MOZ_LOG_FILE=path.join(process.env.VELVETFIN_RIG_RUN||ROOT,'journeys','firefox-network-'+Date.now()+'.log');}
 if(engine==='chromium')options.args=['--disable-background-networking','--disable-component-update','--disable-client-side-phishing-detection','--no-pings','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost, EXCLUDE ::1'];
 if(!headless&&engine==='chromium')options.args.push('--window-position=-32000,-32000');
 const viewport=layout.startsWith('mobile')?{width:375,height:812}:layout==='tv'?{width:1920,height:1080}:{width:1366,height:768};
 let server,browser,ownedProcess;
 if(realVisibility){
  if(engine!=='chromium')throw new Error('Native tab-visibility lane requires Chromium CDP');
  server=await require('./cdp').Chrome.launch({chromePath:playwright.chromium.executablePath(),headless,width:viewport.width,height:viewport.height,args:[...options.args,'--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1;localhost;[::1]']});
  browser=await playwright.chromium.connectOverCDP(server.ws.url,{noDefaults:true});ownedProcess=server.proc;
 }else{browser=await playwright[engine].launch(options);ownedProcess=browser._connection.toImpl(browser).options.browserProcess.process;server={async close(){}};}
 if(pidFile)fs.writeFileSync(pidFile,String(ownedProcess.pid),'ascii');
 let offlinePolicyProof;
 if(engine==='firefox'){const logs=browser._connection.toImpl(browser).options.browserLogsCollector.recentLogs();const expected='Playwright: loading enterprise policies from '+options.env.PLAYWRIGHT_FIREFOX_POLICIES_JSON;const loaded=logs.filter(line=>line.includes(expected));if(!loaded.length){await browser.close();throw new Error('Native Firefox did not confirm loading the required offline policy at startup');}offlinePolicyProof={verifiedBy:'native Firefox startup policy-loader log',policyFile:options.env.PLAYWRIGHT_FIREFOX_POLICIES_JSON,policies:require('./firefox-offline-policies.json').policies,startupLogs:loaded,configuredAtProcessStartup:true};}
 const origin=new URL(base).origin,blocked=[];
 const instrumentationSources=new WeakMap();
 async function createContext(overrides={}){
  const {uiLanguage='en',uiLayout=layout,captureJsInitiatorStacks=true,captureJsTraffic=true,captureJsLifecycle=true,longRunTelemetry=false,captureSeededTimeouts=false,captureWorkerStarts=false,j01Observation=false,...contextOptions}=overrides;
  const metricsSource=require('./metrics').instrumentationSource({captureJsStacks:captureJsInitiatorStacks,captureJsTraffic,captureJsLifecycle,longRunTelemetry,captureSeededTimeouts,captureWorkerStarts});
  const context=realVisibility?browser.contexts()[0]:await browser.newContext({viewport,hasTouch:layout.startsWith('mobile'),reducedMotion:'reduce',ignoreHTTPSErrors:true,serviceWorkers:'block',...contextOptions});
  const prior=instrumentationSources.get(context)?.[0];
  // Earlier init scripts rerun on each document; a new declaration cannot undo their wrappers.
  if(prior&&['captureJsTraffic','captureJsLifecycle','captureSeededTimeouts','captureWorkerStarts'].some(key=>prior.settings[key]!==metricsSource.settings[key]))throw Error('Instrumentation bookkeeping mode cannot change within a reused native context');
  await context.addInitScript({content:metricsSource.installSource});instrumentationSources.set(context,[metricsSource]);
  await context.route('**/*',async route=>{const url=route.request().url();if(!/^https?:/.test(url)||new URL(url).origin===origin)await route.continue();else{blocked.push({url,at:Date.now(),reason:'External resource blocked before transport; native Jellyfin Cast bridge is optional in offline rig'});await route.abort('blockedbyclient');}});
  await context.addInitScript(installUiFixture,{layout:uiLayout,uiLanguage});
  return context;
 }
 return {server,browser,blocked,proc:ownedProcess,offlinePolicyProof,async newPage(overrides={}){const context=await createContext(overrides);const raw=realVisibility?(context.pages()[0]||await context.newPage()):await context.newPage();const page=new Page(raw,context,blocked);page.trustedInstrumentationSources=instrumentationSources.get(context);const settings=page.trustedInstrumentationSources[0].settings;page.rigEnvironment={engine,layout:overrides.uiLayout??layout,hasTouch:overrides.hasTouch??layout.startsWith('mobile'),jsInitiatorStacks:settings.captureJsStacks,jsTrafficBookkeeping:settings.captureJsTraffic,jsLifecycleCounters:settings.captureJsLifecycle,longRunTelemetry:settings.longRunTelemetry,offlinePolicyProof};return page;},async close(){await browser.close();await server.close();}};
}
module.exports={launch,Page,sleep,ROOT,playwright,observeLayout,installUiFixture};
