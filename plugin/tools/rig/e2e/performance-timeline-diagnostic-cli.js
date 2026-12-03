/* Native timeline and CPU evidence only. Tracing changes timing and cannot qualify budgets. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const {launch,sleep,ROOT}=require('./playwright'),native=require('./native-session'),{snapshot,nativeSession}=require('./metrics');
const {beginCapture}=require('./performance-capture'),{waitForWarmup}=require('./performance-warmup');
const {createTrace}=require('./performance-timeline-trace');
// expectedNative loads these on its first warning. Bind that complete known
// decision path before recording either the initial inputs or profile seal.
function prepareNativeWarningDependencies(){require('./native-warning-allowlist.json');require('./availability-faults');require('./availability-websocket');}
prepareNativeWarningDependencies();
// Diagnostic only: mutation records report delivery time, not mutation time.
// Observe only the document's root insertion and then the HTML class attribute.
function observeHomeClasses(expected){
 const limit=256,origin=performance.timeOrigin,started=performance.now();
 const data={schema:'diagnostic-html-class-observer/v1',timeOrigin:origin,startedAt:started,limit,records:[],dropped:0,stopReason:null,limitations:['MutationObserver callback times are delivery times; microtask coalescing can hide intermediate classes. Getter comparisons use the authenticated fixture identity. Raw storage comparisons do not establish semantic identity. No geometry is read.']};
 window.__vfClassDiagnostic=data;
 let initialCredentials,initialCache,storageAvailable=true,rootObserver,documentObserver,deadline;
 try{initialCredentials=localStorage.getItem('jellyfin_credentials');initialCache=localStorage.getItem('velvetfin:prefs:server:'+encodeURIComponent(expected.serverId)+':'+encodeURIComponent(expected.userId));}catch{storageAvailable=false;}
 function getter(name,value){try{const client=window.ApiClient;if(!client||typeof client[name]!=='function')return 'missing';const actual=client[name]();return actual==null?'null':actual===value?'matching':'mismatch';}catch{return 'throws';}}
 function state(){let credentialsRawChanged=null,cacheRawChanged=null;if(storageAvailable)try{credentialsRawChanged=localStorage.getItem('jellyfin_credentials')!==initialCredentials;cacheRawChanged=localStorage.getItem('velvetfin:prefs:server:'+encodeURIComponent(expected.serverId)+':'+encodeURIComponent(expected.userId))!==initialCache;}catch{}return{userGetter:getter('getCurrentUserId',expected.userId),serverGetter:getter('serverId',expected.serverId),credentialsRawChanged,cacheRawChanged,homeRoute:/^#\/home(?:[/?]|$)/i.test(location.hash),homeRootAttached:!!document.querySelector('.mqh-root')};}
 function deliver(records){const now=performance.now(),current=document.documentElement?.getAttribute('class');for(const record of records){if(data.records.length>=limit){data.dropped++;continue;}data.records.push({deliveryTime:now,oldValue:record.oldValue,currentClass:current,...state()});}}
 function attach(){const root=document.documentElement;if(!root)return;documentObserver?.disconnect();rootObserver=new MutationObserver(deliver);rootObserver.observe(root,{attributes:true,attributeFilter:['class'],attributeOldValue:true});data.attachedAt=performance.now();data.initialClass=root.getAttribute('class');}
 function stop(reason){if(data.stopReason)return;if(rootObserver)deliver(rootObserver.takeRecords());rootObserver?.disconnect();documentObserver?.disconnect();clearTimeout(deadline);data.stopReason=reason;data.stoppedAt=performance.now();}
 data.stop=()=>stop('collected');
 if(document.documentElement)attach();else{documentObserver=new MutationObserver(attach);documentObserver.observe(document,{childList:true});}
 deadline=setTimeout(()=>stop('navigation-deadline-5s'),Math.max(0,5000-performance.now()));
}
const classObserverSource=String(observeHomeClasses);
const classObserverSha256=crypto.createHash('sha256').update(classObserverSource).digest('hex');
const bundle=path.resolve(__dirname,'../../../..'),hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const arg=name=>{const i=process.argv.indexOf('--'+name);assert(i>=0&&process.argv[i+1]&&!process.argv[i+1].startsWith('--'),'Missing --'+name);return process.argv[i+1];};
const inside=(root,file)=>{const rel=path.relative(root,file);return rel===''||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));};
const inputs=Object.keys(require.cache).concat(__filename).filter((file,i,all)=>all.indexOf(file)===i).map(file=>({path:file,sha256:hash(file)}));
function pythonSources(directory){return fs.readdirSync(directory,{withFileTypes:true}).flatMap(entry=>{const file=path.join(directory,entry.name);return entry.isDirectory()?pythonSources(file):entry.isFile()&&entry.name.endsWith('.py')?[{path:file,sha256:hash(file)}]:[];});}
const pyInputs=[...fs.readdirSync(path.join(bundle,'tools'),{withFileTypes:true}).filter(entry=>entry.isFile()&&entry.name.endsWith('.py')).map(entry=>{const file=path.join(bundle,'tools',entry.name);return{path:file,sha256:hash(file)};}),...pythonSources(path.join(bundle,'tools/rig')),...pythonSources(path.join(bundle,'tools/perf'))];
function rate(value){const cpu=value===undefined?6:Number(value);assert((value===undefined||value==='4'||value==='6')&&[4,6].includes(cpu),'VELVETFIN_CPU_DIAGNOSTIC_RATE must be 4 or 6');return cpu;}
function outputDirectory(parent,run,cpu){parent=path.resolve(parent);run=path.resolve(run);assert.equal(parent,path.join(run,'journeys'),'Output must be the owned run journeys directory');assert(fs.statSync(parent).isDirectory());const output=path.join(parent,'timeline-'+cpu);fs.mkdirSync(output,{recursive:false});return output;}
function sealLoaded(){return Object.keys(require.cache).map(file=>({path:file,sha256:hash(file)}));}
function verifyLoaded(entries){for(const entry of entries)assert.equal(hash(entry.path),entry.sha256,'Loaded dependency changed during profile: '+entry.path);for(const file of Object.keys(require.cache))assert(entries.some(entry=>entry.path===file),'Dependency loaded after profile source seal: '+file);}
function unchanged(){for(const entry of inputs.concat(pyInputs))assert.equal(hash(entry.path),entry.sha256,'Loaded source changed: '+entry.path);}
async function bounded(label,work,ms){let timer;try{return await Promise.race([Promise.resolve().then(work),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' exceeded '+ms+'ms')),ms);})]);}finally{clearTimeout(timer);}}
function identity(archive,output,label){
 unchanged();const imports=path.join(output,label+'-imports.json');
 const command=['-B',path.join(bundle,'tools/rig/frozen_python.py'),'--bundle',bundle,'--script',path.join(bundle,'tools/perf/instrumentation_ownership.py'),'--imports-output',imports,'--','--identity','--archive',archive];
 const result=cp.spawnSync('python',command,{cwd:ROOT,env:{...process.env,VELVETFIN_WORKSPACE_ROOT:ROOT,PYTHONDONTWRITEBYTECODE:'1'},encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:32*1024*1024});
 assert.equal(result.status,0,'Frozen identity failed: '+result.stderr);const manifest=JSON.parse(fs.readFileSync(imports,'utf8'));
 assert.equal(manifest.schema,'frozen-python-imports/v1');assert.equal(path.resolve(manifest.workspaceRoot),path.resolve(ROOT));assert.equal(path.resolve(manifest.bundle),bundle);assert.deepEqual(manifest.liveWorkspaceImports,[]);
 const executed=Object.entries(manifest.executedScripts||{});assert.equal(executed.length,1);assert.equal(path.resolve(ROOT,executed[0][0]),path.join(bundle,'tools/perf/instrumentation_ownership.py'));
 for(const [relative,digest] of [...Object.entries(manifest.imports||{}),...executed]){const file=path.resolve(ROOT,relative),entry=pyInputs.find(value=>value.path===file);assert(entry&&inside(path.join(bundle,'tools'),file),'Unbound frozen import '+relative);assert.equal(digest,entry.sha256);assert.equal(hash(file),digest);}
 const proof=JSON.parse(result.stdout);assert.equal(path.resolve(proof.dataRoot),path.resolve(ROOT));assert.equal(path.resolve(proof.codeBundle),bundle);unchanged();return proof.identity;
}
async function main(){
 assert.equal(path.resolve(path.dirname(bundle)),path.resolve(ROOT,'.test-results/rig-inputs'),'Run only from a frozen source capsule');
 const cpu=rate(process.env.VELVETFIN_CPU_DIAGNOSTIC_RATE);
 const summaryFile=path.resolve(arg('identity-file')),peopleFile=path.resolve(arg('people')),summary=JSON.parse(fs.readFileSync(summaryFile,'utf8')),expected=summary.identity,archive=path.resolve(summary.pluginSource),run=path.resolve(summary.runDirectory);
 assert.equal(path.dirname(summaryFile),run);assert.equal(path.dirname(peopleFile),run);const output=outputDirectory(arg('output'),run,cpu);assert(!inside(bundle,output));
 fs.writeFileSync(path.join(output,'launch-manifest.json'),JSON.stringify({schema:'native-timeline-diagnostic-launch/v1',diagnosticOnly:true,cpuThrottle:cpu,runDirectory:run,outputDirectory:output,receipt:path.join(output,'timeline-diagnostic-receipt.json')},null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({diagnosticOnly:true,outputDirectory:output,receipt:path.join(output,'timeline-diagnostic-receipt.json')}));
 assert.equal(summary.releaseEligible,true);assert.equal(summary.listenerOwnership?.passed,true);assert.equal(summary.runtimeVersion,'12.2');assert.equal(summary.tier?.tier,'small');
 const base=arg('base');assert.equal(base,`http://127.0.0.1:${summary.port}${summary.baseUrl}/`);
 const installed=path.join(run,'plugins','Velvetfin_'+expected.version,'Jellyfin.Plugin.Velvetfin.dll'),production=path.join(ROOT,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js');
 const boot=path.join(ROOT,'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/boot.js');
 const sealed={summary:hash(summaryFile),people:hash(peopleFile),archive:hash(archive),dll:hash(installed),production:hash(production),boot:hash(boot)};
 assert.equal(sealed.archive,expected.zipSha256);assert.equal(sealed.dll,expected.dllSha256);
 for(const key of ['version','sourceSha256','dllSha256','zipSha256']){assert.equal(summary.sealedCandidateIdentity?.[key],expected[key]);assert.equal(summary.workspaceIdentityAtLaunch?.[key],expected[key]);}
 const first=identity(archive,output,'before');for(const key of ['version','sourceSha256','dllSha256','zipSha256'])assert.equal(first[key],expected[key]);
 const people=JSON.parse(fs.readFileSync(peopleFile,'utf8')).users,person=Object.values(people).find(value=>value.Name===arg('user'));assert(person?.Id);
 const receipt={schema:'native-timeline-diagnostic/v1',diagnosticOnly:true,budgetQualification:false,passed:false,cpuThrottle:cpu,identity:expected,sealed,inputs,pyInputs,limitations:['Tracing, class observation and profiler overhead are included; no budget qualification or guessed native-task attribution. Raw trace, sampled stacks and absolute native long tasks are retained.'],errors:[]};
 let browser,page,capture,session,trace,started=false,timer,afterChecked=false,loadedBeforeProfile=[];
 const write=(name,value)=>fs.writeFileSync(path.join(output,name),JSON.stringify(value,null,2)+'\n');
 try{
  browser=await launch({base,engine:'chromium',layout:'desktop',pidFile:arg('pid-file')});
  receipt.browserPid=browser.proc.pid;assert(Number.isInteger(receipt.browserPid)&&receipt.browserPid>0);
  page=await native.createPage({browser,base,user:arg('user'),password:arg('password'),expectedUserId:person.Id,options:{captureJsInitiatorStacks:false}});
  capture=await beginCapture(page,{completeStacks:true});await page.navigate(new URL('web/#/home',base).href);await native.verify(page);await page.captureInitiators();
  unchanged();loadedBeforeProfile=sealLoaded();receipt.loadedBeforeProfile=loadedBeforeProfile;
  const scope=await nativeSession(page);assert(scope.supported);session=scope.session;await session.send('Emulation.setCPUThrottlingRate',{rate:cpu});
  await session.send('Profiler.enable');await session.send('Profiler.setSamplingInterval',{interval:1000});await session.send('Profiler.start');started=true;
  // Bounded profiling includes warmup and navigation; timeout closes only this owned browser.
  const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{browser.close().catch(()=>{});reject(Error('60-second profiling limit exceeded'));},60000);});
  await Promise.race([(async()=>{
  receipt.classObserverSource={sha256:classObserverSha256,source:classObserverSource,role:'diagnostic-only HTML class observer; included in sealed loaded driver'};
  await page.context.addInitScript(observeHomeClasses,{userId:person.Id,serverId:page.nativeExpectedSession.serverId});
  trace=createTrace(session);await trace.start();
  receipt.warmup=await waitForWarmup(page,capture);receipt.setup=native.setupRecord(page);assert.deepEqual(native.setupUnexpected(page,receipt.setup),[]);
  await capture.armReload(receipt.warmup);await page.raw.reload({waitUntil:'domcontentloaded',timeout:45000});
  await page.waitFor(()=>typeof window.__vfMetrics?.heroVisibleMs==='number'&&typeof window.__vfMetrics?.rowVisibleMs==='number',{timeout:30000});await sleep(500);
  receipt.raw=await snapshot(page);receipt.network=capture.snapshotAt(receipt.raw);receipt.trace=await trace.finish(path.join(output,'native.timeline.json'));receipt.trace.file=path.basename(receipt.trace.file);await session.send('Emulation.setCPUThrottlingRate',{rate:1});
  const profile=await session.send('Profiler.stop');started=false;clearTimeout(timer);timer=null;write('native.cpuprofile',profile.profile);receipt.profileFile='native.cpuprofile';
  await page.waitFor(()=>window.__vfClassDiagnostic?.stopReason,{timeout:7000});
  receipt.classObserver=await page.evaluate(()=>{const data=window.__vfClassDiagnostic;if(!data||data.timeOrigin!==performance.timeOrigin)throw Error('Class observer document identity mismatch');data.stop();const {stop,...plain}=data;return plain;});
  assert.equal(receipt.classObserver.timeOrigin,receipt.raw.timeOrigin,'Class observer and snapshot belong to different documents');
  })(),deadline]);
  Object.assign(receipt.network,await bounded('Capture async stacks',()=>capture.asyncStackTracesAfterSample(receipt.network),10000));receipt.network.scriptHashes=await bounded('Capture script hashes',()=>capture.scriptHashesAfterSample(),10000);
  const parsed=receipt.network.scriptHashes.filter(row=>new URL(row.url||base,base).pathname.endsWith('/velvetfin/velvetfin.js'));assert(parsed.length&&parsed.every(row=>row.sha256===sealed.production),'Actual parsed production source mismatch');
  const parsedBoot=receipt.network.scriptHashes.filter(row=>new URL(row.url||base,base).pathname.endsWith('/velvetfin/boot.js'));assert(parsedBoot.length&&parsedBoot.every(row=>row.sha256===sealed.boot),'Actual parsed boot source mismatch');
  receipt.passed=true;
 }catch(error){receipt.errors.push(String(error.stack||error));}
 finally{
  if(timer)clearTimeout(timer);if(trace)try{await bounded('Trace cleanup',()=>trace.cleanup(),20000);}catch(error){receipt.errors.push('Trace cleanup: '+String(error));}if(session){try{await bounded('CPU reset',()=>session.send('Emulation.setCPUThrottlingRate',{rate:1}),5000);}catch(error){receipt.errors.push('CPU reset: '+String(error));}if(started)try{const result=await bounded('Profiler stop',()=>session.send('Profiler.stop'),5000);write('native-partial.cpuprofile',result.profile);}catch(error){receipt.errors.push('Profiler stop: '+String(error));}try{await bounded('Profiler disable',()=>session.send('Profiler.disable'),5000);}catch(error){receipt.errors.push('Profiler disable: '+String(error));}}
  if(capture)try{await bounded('Capture cleanup',()=>capture.close(),5000);}catch(error){receipt.errors.push('Capture cleanup: '+String(error));}if(page){try{await bounded('Native detach',()=>native.detach(page),5000);}catch(error){receipt.errors.push('Native detach: '+String(error));}try{await bounded('Context close',()=>page.context.close(),5000);}catch(error){receipt.errors.push('Context cleanup: '+String(error));}}if(browser)try{await bounded('Browser close',()=>browser.close(),5000);}catch(error){receipt.errors.push('Browser cleanup: '+String(error));}
  if(browser){const proc=browser.proc;try{if(proc.exitCode===null&&proc.signalCode===null)await bounded('Browser process exit',()=>new Promise(resolve=>proc.once('exit',resolve)),5000);}catch(error){receipt.errors.push(String(error));if(proc.exitCode===null&&proc.signalCode===null){const killed=process.platform==='win32'?cp.spawnSync('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,encoding:'utf8',timeout:10000}):(proc.kill('SIGKILL'),{status:0});receipt.browserFallback={pid:proc.pid,status:killed.status};}}receipt.browserClosed=proc.exitCode!==null||proc.signalCode!==null;if(!receipt.browserClosed){try{await bounded('Browser process exit after fallback',()=>new Promise(resolve=>proc.once('exit',resolve)),5000);}catch(error){receipt.errors.push(String(error));}receipt.browserClosed=proc.exitCode!==null||proc.signalCode!==null;}if(!receipt.browserClosed)receipt.errors.push('Owned browser process exit not proven');}
  try{const last=identity(archive,output,'after');for(const key of ['version','sourceSha256','dllSha256','zipSha256'])assert.equal(last[key],expected[key]);for(const [file,digest] of [[summaryFile,sealed.summary],[peopleFile,sealed.people],[archive,sealed.archive],[installed,sealed.dll],[production,sealed.production],[boot,sealed.boot]])assert.equal(hash(file),digest,'Input changed during profile: '+file);verifyLoaded(loadedBeforeProfile);afterChecked=true;}catch(error){receipt.errors.push('Final identity: '+String(error));}
  receipt.finalIdentityVerified=afterChecked;
  if(receipt.errors.length)receipt.passed=false;write('timeline-diagnostic-receipt.json',receipt);
 }
 if(!receipt.passed)process.exitCode=1;
}
if(require.main===module)main().catch(error=>{console.error(error.stack||error);process.exitCode=1;});
module.exports={main,rate,outputDirectory,sealLoaded,verifyLoaded,prepareNativeWarningDependencies};
