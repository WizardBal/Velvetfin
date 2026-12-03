/* Real local browser geometry control; this does not qualify a native server or a performance budget. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const mutationFixture=require('../../tools/browser/mutation-fixture.cjs');
const sourceFixture=require('../../tools/source-fixture.cjs');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const testAssets=require('../../tools/test_assets.cjs'),root=path.resolve(__dirname,'../..'),production=testAssets.assetPath('velvetfin.js',__filename);
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const playwright=require('../../tools/test-deps/node_modules/playwright');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function one(nodes,message){assert.equal(nodes.length,1,message);return nodes[0];}
function extractedRuntime(source){
 const info=mutationFixture.inspect(source),outer=info.guard?.alternate||info.call.expression.callee.body;
 const named=(node,name)=>node.type==='FunctionDeclaration'&&node.id.name===name;
 const runtime=one(outer.body.filter(node=>named(node,'startRuntime')),'Extract one production runtime');
 const factory=one(outer.body.filter(node=>named(node,'createLazy')),'Extract one bundled Lazy factory');
 const runtimeGuard=info.guard?one(runtime.body.body,'Expect one instrumented runtime guard'):null;
 const guarded=node=>info.guard&&node?.type==='IfStatement'&&node.test?.callee?.name===info.guard.test.callee.name&&
  node.alternate?.type==='BlockStatement'&&/^stryCov_/.test(node.alternate.body[0]?.expression?.callee?.name||'');
 if(runtimeGuard)assert(guarded(runtimeGuard),'Unexpected instrumented runtime guard');
 const block=runtimeGuard?.alternate||runtime.body;
 const runtimeInfo={...info,initializer:runtime,outer,block};
 const presentation=sourceFixture.runtimePresentationBody(runtimeInfo);
 const initializer=name=>one(presentation.body.flatMap(node=>node.declarations||[]).filter(node=>node.id.name===name),'Extract production '+name).init;

 const lazy=initializer('Lazy');
 const inlineData=block.body.flatMap(node=>node.declarations||[]).filter(node=>node.id.name==='Data');
 const slice=node=>source.slice(node.start,node.end);
 let actorMethods,actorSource,dataSource,actorFactory='',actorBindings='';
 if(inlineData.length){
  const data=one(inlineData,'Extract production Data').init;
  mutationFixture.objectInitializer(data);
  const dataObject=data.type==='ObjectExpression'?data:data.alternate.expressions[1];
  actorMethods=['scope'].map(name=>one(dataObject.properties.filter(property=>property.key?.name===name),'Extract production Data.'+name));
  actorSource=actorMethods.map(slice).join(',');
  dataSource=source.slice(data.start,dataObject.start)+'{'+actorSource+'}'+source.slice(dataObject.end,data.end);
 }else{
  const {initializer:original,data,ownership,ownershipNames,ownerFactory,ownerReturn}=sourceFixture.dataComposition(source,runtimeInfo);
  mutationFixture.objectInitializer(original);
  actorMethods=['scope'].map(name=>one(ownerReturn.properties.filter(property=>property.key?.name===name),'Extract production Data.'+name));
  actorSource=actorMethods.map(slice).join(',');
  actorFactory=slice(ownerFactory);
  const [clientReader,userReader]=ownershipNames;
  actorBindings=`const ${clientReader}=()=>window.fixtureClient,${userReader}=()=>window.fixtureUser;`;
  dataSource=source.slice(original.start,data.start)+'{'+slice(ownership)+'}'+source.slice(data.end,original.end);
 }
 assert(lazy.type==='CallExpression'&&lazy.callee.name===factory.id.name&&lazy.arguments.length===1&&lazy.arguments[0].name==='Data','Use the production Lazy factory with Data');
 assert(!presentation.body.some(node=>named(node,'createLazy')||node.declarations?.some(declaration=>declaration.id.name==='createLazy')),'Lazy factory must resolve to the bundled module');
 const invoked=node=>node?.type==='ExpressionStatement'&&node.expression?.type==='CallExpression'&&node.expression.callee.name===runtime.id.name&&node.expression.arguments.length===0;
 const invocation=one(outer.body.filter(node=>info.guard?guarded(node)&&node.alternate.body.length===2&&invoked(node.alternate.body[1]):invoked(node)),'Extract one production runtime invocation');
 const lazySource=slice(lazy),factorySource=slice(factory);
 const runtimeHead=source.slice(runtime.start,runtimeGuard?block.body[0].end:block.start+1);
 const runtimeTail=source.slice(block.end-1,runtime.end);
 const fragment=mutationFixture.fragment(source,info);
 return {before:`${fragment.before}\n${factorySource}\n${actorFactory}\n${runtimeHead}\n${actorBindings}\nconst Data=${dataSource};\nData.sessionLifetime={isActive(actor){if(!actor||actor.signal?.aborted)return false;const live=Data.scope();return !actor.signal?.aborted&&actor.uid===live.uid&&actor.client===live.client&&actor.server===live.server;}};\nconst Lazy=${lazySource};`,
  after:`${runtimeTail}\n${slice(invocation)}\n${fragment.after}`,lazy,factory,lazySource,factorySource,actorMethods,actorSource};
}
function browserFixture(extracted){return `'use strict';
window.fixtureClient={serverId:()=> 'fixture-server'};window.fixtureUser='fixture-user';
const api=()=>window.fixtureClient,userId=()=>window.fixtureUser;
${extracted.before}
if(typeof Lazy?.observe==='function'&&typeof Data.scope==='function')window.lazyFixtureReady=true;
window.calls={near120:0,below600:0,far:0};window.starts=[];window.completions=[];window.pending=[];
const height=innerHeight;document.body.style.height=(height*3+3600)+'px';
for(const [id,below] of [['near120',120],['below600',600],['far',2600]]){
 const node=document.createElement('section');node.id=id;node.className='placeholder';node.style.top=(height+below)+'px';
 node._load=()=>{window.calls[id]++;window.starts.push({id,at:performance.now(),scrollY,rectTop:node.getBoundingClientRect().top});
  window.pending.push(fetch('/metadata?row='+id).then(response=>{if(!response.ok)throw Error('metadata '+response.status);return response.json();}).then(body=>{if(body.row!==id)throw Error('wrong metadata');window.completions.push(id);}));};
 document.body.append(node);Lazy.observe(node);
}
window.geometry=()=>({viewport:{width:innerWidth,height:innerHeight},scrollY,calls:{...window.calls},starts:[...window.starts],completions:[...window.completions],rects:Object.fromEntries(['near120','below600','far'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return[id,{top:r.top,bottom:r.bottom,height:r.height}];}))});
window.settle=async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await new Promise(resolve=>setTimeout(resolve,180));await Promise.all(window.pending);return window.geometry();};
window.staleOwnership=()=>{const node=document.createElement('section');node.className='placeholder';node.style.top=(innerHeight*3+3000)+'px';let starts=0;node._load=()=>{starts++;};document.body.append(node);Lazy.observe(node);const actor=Data.scope();window.fixtureUser='replacement-user';Lazy.load(node);window.fixtureUser=actor.uid;node.remove();return {starts,pending:Lazy.pending.has(node),actorRestored:Data.scope().uid===actor.uid&&actor.signal?.aborted===true&&!Data.sessionLifetime.isActive(actor)};};
${extracted.after}`;}
const fixtureHtml='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><style>html{scroll-behavior:auto}body{margin:0;position:relative}.placeholder{position:absolute;left:20px;width:280px;height:40px;background:#777}</style></head><body><script src="/lazy-fixture.js"></script></body></html>';
const input=file=>({path:path.relative(root,file).replaceAll('\\','/'),sha256:hash(fs.readFileSync(file))});

test('Lazy geometry uses the bundled factory and preserves active Stryker guards',()=>{
 assert.match(extractedRuntime(fs.readFileSync(production,'utf8')).factorySource,/^function createLazy\(/);
 const vm=require('node:vm'),old=process.env.__STRYKER_ACTIVE_MUTANT__;
 const guarded=`function stryNS_test(){return globalThis.__stryker__;}
function stryMutAct_test(id){return stryNS_test().activeMutant===id;}
function stryCov_test(id){(stryNS_test().hits??=[]).push(id);}
(function(){if(stryMutAct_test('1')){{}}else{stryCov_test('1');
function createLazy(Data){if(stryMutAct_test('2')){{}}else{stryCov_test('2');return {owner:Data.scope?.()};}}
function startRuntime(){if(stryMutAct_test('3')){{}}else{stryCov_test('3');
 const Data=stryMutAct_test('4')?{}:(stryCov_test('4'),{scope:function(){return 7;}});
 const Lazy=createLazy(Data);
}}
if(stryMutAct_test('5')){;}else{stryCov_test('5');startRuntime();}
}})();`;
 try{
  for(const [id,owner] of [['',7],['1',undefined],['2',null],['3',undefined],['4',null],['5',undefined]]){
   process.env.__STRYKER_ACTIVE_MUTANT__=id;
   const {before,after}=extractedRuntime(guarded),context={window:{}};
   vm.runInNewContext(before+'\nwindow.owner=Lazy?.owner??null;\n'+after,context);
   assert.equal(context.window.owner,owner,'active mutation '+id);
   if(!id)assert.equal(Array.from(context.__stryker__.hits).sort().join(','),'1,2,3,4,5');
  }
 }finally{if(old===undefined)delete process.env.__STRYKER_ACTIVE_MUTANT__;else process.env.__STRYKER_ACTIVE_MUTANT__=old;}
});

test('production Lazy loads one upcoming row, defers distant metadata and starts each row only once',async t=>{
 const extracted=extractedRuntime(fs.readFileSync(production,'utf8')),fixtureScript=browserFixture(extracted);
 const span=(node,text)=>({start:node.start,end:node.end,sha256:hash(text)});
 const report={schema:'lazy-geometry-control/v1',scope:'Local geometry control only; no native Jellyfin or cold-home budget qualification',startedAt:new Date().toISOString(),production:input(production),extractedLazy:span(extracted.lazy,extracted.lazySource),extractedFactory:span(extracted.factory,extracted.factorySource),extractedActor:{methods:extracted.actorMethods.map(method=>({name:method.key.name,start:method.start,end:method.end})),sha256:hash(extracted.actorSource)},parser:{name:'@babel/parser',version:require('../../tools/test-deps/node_modules/@babel/parser/package.json').version},node:{version:process.version},fixture:{htmlSha256:hash(fixtureHtml),scriptSha256:hash(fixtureScript)},cells:[],passed:false};
 const hits=[],server=http.createServer((request,response)=>{
  const url=new URL(request.url,'http://fixture');
  if(url.pathname==='/metadata'){const row=url.searchParams.get('row');hits.push({row,at:new Date().toISOString()});response.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});response.end(JSON.stringify({row}));}
  else if(url.pathname==='/lazy-fixture.js'){response.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});response.end(fixtureScript);}
  else if(url.pathname==='/'){response.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});response.end(fixtureHtml);}
  else{response.writeHead(404);response.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{
  for(const engine of ['chromium','firefox','webkit']){
   try{
    const options={headless:true,proxy:{server:'http://127.0.0.1:9',bypass:'127.0.0.1,localhost,::1'},env:{...process.env,NO_PROXY:'127.0.0.1,localhost,::1',no_proxy:'127.0.0.1,localhost,::1'}};
    if(engine==='firefox'){
     const policyFile=path.join(root,'plugin/tools/rig/e2e/firefox-offline-policies.json');
     options.firefoxUserPrefs={...require('../../plugin/tools/rig/e2e/firefox-offline-prefs.json').preferences,'browser.policies.alternatePath':policyFile};
     options.env.PLAYWRIGHT_FIREFOX_POLICIES_JSON=policyFile;
    }
    for(const [layout,viewport] of [['desktop',{width:1366,height:768}],['mobile',{width:375,height:812}]]){
     await t.test(engine+' '+layout,async()=>{
      // Give each layout a browser lifetime. Firefox can fail when a context
      // is removed while its browser is still running.
      const browser=await playwright[engine].launch(options);
      const cell={engine,layout,requestedViewport:viewport,browserVersion:browser.version(),passed:false},offset=hits.length;
      report.cells.push(cell);
      const external=[],exceptions=[];
      try{
       const context=await browser.newContext({viewport,hasTouch:layout==='mobile',serviceWorkers:'block'});
       await context.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin===base)await route.continue();else{external.push(url.href);await route.abort('blockedbyclient');}});
       const page=await context.newPage();page.on('pageerror',error=>exceptions.push(String(error)));
       await page.goto(base+'/',{waitUntil:'load'});
       assert.equal(await page.evaluate(()=>window.lazyFixtureReady===true),true,'The bundled runtime and factory must initialize the geometry fixture');
       await page.waitForFunction(()=>window.calls?.near120===1,{},{timeout:3000});
       cell.initial=await page.evaluate(()=>window.settle());
       await page.evaluate(()=>{const node=document.getElementById('below600');scrollTo(0,node.offsetTop-innerHeight-120);});
       await page.waitForFunction(()=>window.calls.below600===1,{},{timeout:3000});
       cell.middleNear=await page.evaluate(()=>window.settle());
       await page.evaluate(()=>{const node=document.getElementById('far');scrollTo(0,node.offsetTop-innerHeight-120);});
       await page.waitForFunction(()=>window.calls.far===1,{},{timeout:3000});
       cell.scrolledNear=await page.evaluate(()=>window.settle());
       await page.evaluate(()=>scrollTo(0,0));await page.evaluate(()=>window.settle());
       await page.evaluate(()=>{const node=document.getElementById('far');scrollTo(0,node.offsetTop-innerHeight-120);});
       cell.revisited=await page.evaluate(()=>window.settle());
       cell.staleActor=await page.evaluate(()=>window.staleOwnership());
       cell.serverMetadataHits=hits.slice(offset);cell.externalRequests=external;cell.exceptions=exceptions;
       assert.deepEqual(cell.initial.viewport,viewport,'Use actual browser viewport geometry');
       assert.equal(cell.initial.rects.near120.top,viewport.height+120);
       assert.equal(cell.initial.rects.below600.top,viewport.height+600);
       assert.equal(cell.initial.calls.near120,1,'The row 120px below the viewport starts its metadata');
       assert.equal(cell.initial.calls.far,0,'The far row is initially deferred');
       assert.equal(cell.scrolledNear.calls.far,1,'Scrolling within 120px starts the far row');
       assert.equal(cell.scrolledNear.rects.far.top,viewport.height+120);
       for(const id of ['near120','below600','far']){
        assert.equal(cell.revisited.calls[id],1,'Repeated scrolling must not repeat '+id+' metadata');
        assert.equal(cell.serverMetadataHits.filter(hit=>hit.row===id).length,1,'Exactly one actual metadata HTTP request for '+id);
       }
       assert.deepEqual(external,[]);assert.deepEqual(exceptions,[]);
       assert.deepEqual(cell.staleActor,{starts:0,pending:false,actorRestored:true},'A queued row cannot load after its captured actor changes');
       assert.equal(cell.initial.calls.below600,0,'The placeholder 600px below the viewport must not start metadata');
       await mutationFixture.collect(context);
       cell.passed=true;
      }catch(error){cell.error=String(error.stack||error);throw error;}
      finally{await browser.close();}
     });
    }
   }catch(error){report.cells.push({engine,passed:false,launchError:String(error.stack||error)});throw error;}
  }
  assert.equal(hash(fs.readFileSync(production)),report.production.sha256,'The raw production source must remain unchanged throughout the control');
  report.passed=report.cells.length===6&&report.cells.every(cell=>cell.passed);
 }finally{
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  report.finishedAt=new Date().toISOString();
  report.consumedInputs=[__filename,production,path.join(__dirname,'../../tools/test-deps/package.json'),path.join(__dirname,'../../tools/test-deps/package-lock.json'),path.join(root,'plugin/tools/rig/e2e/firefox-offline-policies.json'),...Object.keys(require.cache).filter(file=>file.startsWith(path.join(__dirname,'../../tools/test-deps/node_modules')+path.sep)||file===path.join(root,'plugin/tools/rig/e2e/firefox-offline-prefs.json'))].filter((file,index,all)=>all.indexOf(file)===index).sort().map(input);
  const reportPath=testAssets.resultPath('lazy-geometry-control.json');fs.mkdirSync(path.dirname(reportPath),{recursive:true});
  fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
 }
});

test('a bundled Data ownership mutation remains active inside the isolated Lazy fixture',()=>{
 const vm=require('node:vm'),old=process.env.__STRYKER_ACTIVE_MUTANT__;
 const guarded= [
 'function stryNS_test(){return globalThis.__stryker__;}',
 'function stryMutAct_test(id){return stryNS_test().activeMutant===id;}',
 'function stryCov_test(id){(stryNS_test().hits??=[]).push(id);}',
 '(function(){if(stryMutAct_test("1")){{}}else{stryCov_test("1");',
 'function createLazy(Data){if(stryMutAct_test("2")){{}}else{stryCov_test("2");return {owner:Data.scope?.()};}}',
 'function createDataOwnership(api,userId){if(stryMutAct_test("6")){{}}else{stryCov_test("6");',
 'return {scope:function(){return stryMutAct_test("7")?null:(stryCov_test("7"),api()+userId());}};}}',
 'function buildData(deps){const {api:api2,userId:userId2}=deps;const data=stryMutAct_test("4")?{}:(stryCov_test("4"),{...createDataOwnership(api2,userId2)});return data;}',
 'function createDataController(deps){const data=buildData(deps);return {data,retryVisibility(){}};}',
 'function startRuntime(){if(stryMutAct_test("3")){{}}else{stryCov_test("3");',
 'const {data:Data,retryVisibility}=createDataController({api,userId});',
 'const Lazy=createLazy(Data);',
 '}}',
 'if(stryMutAct_test("5")){;}else{stryCov_test("5");startRuntime();}',
 '}})();'
 ].join('\n');
 try{
  for(const [id,owner] of [['',7],['1',undefined],['2',null],['3',undefined],['4',null],['5',undefined],['6',null],['7',null]]){
   process.env.__STRYKER_ACTIVE_MUTANT__=id;
   const {before,after}=extractedRuntime(guarded),context={window:{fixtureClient:3,fixtureUser:4}};
   vm.runInNewContext(before+'\nwindow.owner=Lazy?.owner??null;\n'+after,context);
   assert.equal(context.window.owner,owner,'active mutation '+id);
   if(!id)assert.equal(Array.from(context.__stryker__.hits).sort().join(','),'1,2,3,4,5,6,7');
  }
 }finally{if(old===undefined)delete process.env.__STRYKER_ACTIVE_MUTANT__;else process.env.__STRYKER_ACTIVE_MUTANT__=old;}
});
