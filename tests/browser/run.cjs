/* Execute the native browser matrix in each pinned engine. This is browser
   evidence, separate from the real-server journeys and screenshot approval. */
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'../..'),fixtureAt=process.argv.indexOf('--fixtures');
for(const key of ['VELVETFIN_TEST_JS','VELVETFIN_TEST_BOOT','VELVETFIN_TEST_CUSTOMIZE','VELVETFIN_TEST_DETAILS','VELVETFIN_TEST_REPAIRS','VELVETFIN_TEST_BROWSE','VELVETFIN_TEST_SERVICES','VELVETFIN_TEST_PREVIEW','VELVETFIN_TEST_CSS','VELVETFIN_GEOMETRY_CSS'])delete process.env[key];
const directory=fixtureAt<0?path.join(root,'.test-results/browser'):path.resolve(process.argv[fixtureAt+1]);
if(!directory.startsWith(path.join(root,'.test-results')+path.sep))throw Error('Browser fixtures must stay inside repository .test-results');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
let offlineLaunch,playwright;
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const runId='browser-run-'+crypto.randomUUID();
let partial={passed:false,run:runId,engines:[],errors:['Browser verification in progress']};
let gateOwner=null;
const gateProtocol=require('../../tools/browser_gate_lock.cjs');
const lockPath=path.join(root,'.test-results/browser-gate.lock');
const receiptPath=path.join(root,'.test-results/browser-verification.json');
const runReceiptPath=path.join(root,'.test-results/browser-runs',runId,'final-receipt.json');
const gateInputs=['tests/browser/run.cjs','tools/run_browser_matrix.cjs','tools/test_preflight.cjs',
 'tools/browser_gate_lock.cjs','tools/test-deps/package.json','tools/test-deps/package-lock.json'];
const hashGateInput=relative=>crypto.createHash('sha256').update(fs.readFileSync(path.join(root,relative))).digest('hex');
async function main(){
 gateOwner=gateProtocol.begin({lockPath,receiptPath,runReceiptPath,run:runId,partial});
 const browserDeps=['playwright/index.js','playwright-core/index.js','playwright-core/package.json','playwright-core/browsers.json','playwright-core/lib/bootstrap.js','playwright-core/lib/coreBundle.js','playwright-core/lib/utilsBundle.js','webcomponents.js/webcomponents-lite.min.js','webcomponents.js/package.json'];
 require('../../tools/test_preflight.cjs').requireSetup(root,browserDeps.map(file=>path.join(root,'tools/test-deps/node_modules',file)),['chromium','firefox','webkit']);
 const gateHashes=Object.fromEntries(gateInputs.map(file=>[file,hashGateInput(file)]));
 offlineLaunch=require('../../tools/browser/offline_launch.cjs');playwright=require('../../tools/test-deps/node_modules/playwright');
 const traceDirectory=offlineLaunch.failureTraceDirectory(root);
 const builderArgs=[path.join(root,'tools/build_browser_tests.py'),'--output',directory];
 const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3');
 const built=spawnSync(python,builderArgs,{cwd:root,encoding:'utf8'});
 if(built.error||built.status!==0)throw built.error||Error(built.stdout+built.stderr);
 const manifestPath=path.join(directory,'manifest.json');
 const matrixManifest=fs.readFileSync(manifestPath);
 const matrixHashes=JSON.parse(matrixManifest);
 const previewsModule=require('../../tools/browser/preview-regressions.cjs');
 const server=http.createServer((req,res)=>{
  const target=path.resolve(directory,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
  if(!target.startsWith(directory+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(target,(err,data)=>{if(err){res.writeHead(404);res.end();return;}
   res.writeHead(200,{'Content-Type':types[path.extname(target)]||'application/octet-stream','Cache-Control':'no-store'});res.end(data);});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port,engines=[],out=path.join(root,'.test-results/browser-matrix');fs.mkdirSync(out,{recursive:true});
 try{
  for(const name of ['chromium','firefox','webkit']){
   const record={engine:name,passed:false,errors:[],expectedDiagnostics:[],externalRequests:[],results:[],tests:[]};let browser;
   try{
    browser=await playwright[name].launch({headless:true});
    const context=await browser.newContext({viewport:{width:1440,height:1080}});
    const tracePath=traceDirectory&&path.join(traceDirectory,runId,'matrix-'+name+'.zip');
    await offlineLaunch.traceFailures(context,tracePath,async()=>{
     await context.route('**/*',route=>{const url=route.request().url();if(url.startsWith(origin+'/')||/^(data|blob):/.test(url))return route.continue();record.externalRequests.push(url);return route.abort();});
     const page=await context.newPage();page.on('pageerror',error=>record.errors.push({message:error.message,stack:error.stack}));
     await page.exposeBinding('__velvetfinPressCustomize',async({frame})=>{
      if(new URL(frame.url()).origin!==origin)throw Error('keyboard fixture left the offline origin');
      await frame.locator('.mqx-hbtn').press('Enter');
     });
     await page.exposeBinding('__velvetfinKnownControlError',({frame},diagnostic)=>{
      const url=new URL(diagnostic.href),query=url.searchParams;
      if(url.origin===origin&&query.get('scrollerBaseline')==='true'&&query.get('scrollerGuardOff')==='1'&&diagnostic.message.startsWith('scroller.addScrollEventListener is not a function')&&/\/native-dispatch\.js:\d/.test(diagnostic.stack||'')&&/\/webcomponents-lite\.min\.js:\d/.test(diagnostic.stack||'')){
       record.expectedDiagnostics.push({...diagnostic,url:diagnostic.href,reason:'The deliberately broken lifecycle-guard control attaches native scroll buttons to a stale scroller. Its independent duplicate-pair assertion must also detect the control.'});
      }
     });
     await page.addInitScript(()=>window.addEventListener('error',event=>{
      const query=new URLSearchParams(location.search);
      if(query.get('scrollerBaseline')==='true'&&query.get('scrollerGuardOff')==='1')window.__velvetfinKnownControlError({message:event.error?.message||event.message,stack:event.error?.stack,href:location.href});
     }));
     await page.goto(origin+'/matrix.html');await page.locator('#run').click();
     await page.waitForFunction(()=>/^(PASS|FAIL):/.test(document.getElementById('status').textContent),null,{timeout:600000});
     record.status=await page.locator('#status').textContent();record.results=await page.locator('#results li').allTextContents();
     record.outcomes=await page.evaluate(()=>window.velvetfinMatrixOutcomes||[]);
     for(const {scenario,outcome} of record.outcomes){
      const control=!!(scenario.startupBaseline||scenario.baseline||scenario.scrollerBaseline||scenario.modalBaseline||scenario.headerBaseline);
      const scenarioName=JSON.stringify(scenario);
      if(control){
       // proves: VF-0399
       // The matrix recognizes only the expected named historical failure. An
       // unrelated failure or a control that survives is a failing test.
       record.tests.push({name:scenarioName+' :: '+outcome.message,passed:outcome.ok===true,behaviours:['VF-0399'],control:true});
      }else{
       const assertions=outcome.report?.results||outcome.results||[];
       for(const assertion of assertions)record.tests.push({name:scenarioName+' :: '+assertion.message,passed:assertion.ok===true,
        behaviours:[...new Set(String(assertion.message).match(/\bVF-\d{4}\b/g)||[])],control:false});
       if(!assertions.length||outcome.ok!==true)record.tests.push({name:scenarioName+' :: scenario completes with assertions',passed:false,behaviours:[],control:false});
      }
     }
     // Match a concrete error event from the exact broken-control frame once.
     // An identical error from a positive scenario remains an unexpected failure.
     for(const diagnostic of record.expectedDiagnostics){
      const index=record.errors.findIndex(error=>error.message===diagnostic.message&&/\/native-dispatch\.js:\d/.test(error.stack||'')&&/\/webcomponents-lite\.min\.js:\d/.test(error.stack||''));
      if(index!==-1)record.errors.splice(index,1);
     }
     const counts=/^(PASS|FAIL): (\d+) scenarios, (\d+) checks, (\d+) failures$/.exec(record.status);
     record.scenarios=counts?Number(counts[2]):0;record.checks=counts?Number(counts[3]):0;
     record.passed=!!counts&&counts[1]==='PASS'&&record.scenarios===48&&record.checks>0&&record.outcomes.length===record.scenarios&&record.tests.length>0&&record.tests.every(test=>test.passed)&&record.errors.length===0&&record.externalRequests.length===0;
     await page.screenshot({path:path.join(out,name+'-results.png'),fullPage:true});
     return record.passed&&record.errors.length===0&&record.externalRequests.length===0;
    });
   }catch(error){record.passed=false;record.errors.push(error.stack||String(error));}
   finally{if(browser)await browser.close();}
   record.passed=record.passed&&record.errors.length===0&&record.externalRequests.length===0;
   engines.push(record);fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(record,null,2)+'\n');
   console.log(name+': '+(record.status||record.errors.at(-1)));
  }
 }finally{await new Promise(resolve=>server.close(resolve));}
 // The preview regressions exercise real pointer/touch input and browser hit
 // testing, which the matrix's DOM fixtures do not simulate. All profiles
 // and engines are required; an unavailable Firefox remains a failing gate.
 const previews=previewsModule.run();
 const scripts=previewsModule.runScripts(previews.hashes);
 const changed=[...Object.keys(previews.hashes)].filter(name=>matrixHashes[name]&&matrixHashes[name]!==previews.hashes[name]);
 if(changed.length){previews.passed=false;previews.errors.push('Inputs changed between browser matrix and preview regressions: '+changed.join(', '));}
 const changedGateInputs=gateInputs.filter(file=>!fs.existsSync(path.join(root,file))||gateHashes[file]!==hashGateInput(file));
 const gateErrors=changedGateInputs.length?['Inputs changed during browser verification: '+changedGateInputs.join(', ')]:[];
 if(!matrixManifest.equals(fs.readFileSync(manifestPath)))gateErrors.push('Browser matrix fixture manifest changed during verification');
 const passed=engines.length===3&&engines.every(x=>x.passed&&x.errors.length===0&&x.externalRequests.length===0)&&previews.passed&&scripts.passed&&gateErrors.length===0;
 const hashes={...matrixHashes,...offlineLaunch.hashes,...previews.hashes,...gateHashes};
 const tests=[...engines.flatMap(engine=>engine.tests.map(test=>({...test,engine:engine.engine}))),...previews.tests,...scripts.tests];
 const receipt={passed,run:runId,engines,tests,executed_behaviours:[...new Set(tests.filter(test=>test.passed).flatMap(test=>test.behaviours))].sort(),
  results:[...engines.map(x=>(x.passed?'PASS: ':'FAIL: ')+x.engine+' '+x.status),...(previews.passed?['PASS: library refresh and preview regressions']:previews.errors.map(error=>'FAIL: '+error)),...(scripts.passed?['PASS: '+scripts.tests.length+' standalone browser checks']:scripts.errors.map(error=>'FAIL: '+error)),...gateErrors.map(error=>'FAIL: '+error)],hashes,search:previews.search,scope:'Actual named assertion outcomes in native DOM/style fixtures; real Jellyfin journeys and screenshot approval are separate required lanes.'};
 partial=receipt;
 if(!passed)process.exitCode=1;
}
main().catch(error=>{
 if(error.browserGateOwner)gateOwner=error.browserGateOwner;
 partial.passed=false;partial.errors=[String(error.code==='SETUP_INCOMPLETE'?error.message:error.stack||error)];
 console.error(error.code==='SETUP_INCOMPLETE'?error.message:error);process.exitCode=error.code==='SETUP_INCOMPLETE'?2:1;
}).finally(()=>{
 if(gateOwner===null)return;
 try{partial=gateProtocol.finish(gateOwner,partial);}
 catch(error){process.exitCode=1;console.error('Browser gate finalization failed: '+error.message);}
});
