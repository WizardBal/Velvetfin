/* Real native IO/image/HTTP control using extracted production code. No Jellyfin or budget qualification. */
'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const mutationFixture=require('../../tools/browser/mutation-fixture.cjs');
const sourceFixture=require('../../tools/source-fixture.cjs');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const testAssets=require('../../tools/test_assets.cjs'),root=path.resolve(__dirname,'../..'),production=testAssets.assetPath('velvetfin.js',__filename);
process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
const playwright=require('../../tools/test-deps/node_modules/playwright'),parser=require('../../tools/test-deps/node_modules/@babel/parser');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),bytes=fs.readFileSync(production),source=bytes.toString('utf8'),ast=parser.parse(source),found={CardImages:[],img:[],el:[],setDomAttribute:[]};
function visit(node){if(!node||typeof node!=='object')return;if(node.type==='VariableDeclarator'&&['CardImages','img'].includes(node.id?.name))found[node.id.name].push(node.init);if(node.type==='FunctionDeclaration'&&['el','setDomAttribute'].includes(node.id?.name))found[node.id.name].push(node);for(const value of Object.values(node))if(Array.isArray(value))value.forEach(visit);else if(value&&typeof value==='object')visit(value);}
visit(ast);for(const [name,nodes] of Object.entries(found))assert.equal(nodes.length,1,'Exactly one actual production '+name);
const extracted=Object.fromEntries(Object.entries(found).map(([name,[node]])=>[name,{start:node.start,end:node.end,source:source.slice(node.start,node.end),sha256:hash(source.slice(node.start,node.end))}]));
const mutationInfo=mutationFixture.inspect(source),mutationFragment=mutationFixture.fragment(source,mutationInfo);
function bundledFactory(name){
 const outer=mutationInfo.guard?.alternate||mutationInfo.call.expression.callee.body;
 const factories=outer.body.filter(node=>node.type==='FunctionDeclaration'&&node.id.name===name);
 assert.equal(factories.length,1,'Extract one bundled '+name+' factory');
 return factories[0];
}
function cardImagesFactory(){
 const initializer=found.CardImages[0];
 assert.equal(initializer.type,'CallExpression');assert.equal(initializer.callee.name,'createCardImages');
 assert.equal(initializer.arguments.length,3);
 assert.deepEqual(initializer.arguments.slice(0,2).map(node=>node.name),['Data','Visibility']);
 assert.equal(initializer.arguments[2].type,'Identifier');
 assert.equal(initializer.arguments[2].name,'cardDataSaverEnabled');
 return sourceFragment(bundledFactory('createCardImages'));
}
function dataSaverReader(){return sourceFragment(bundledFactory('cardDataSaverEnabled'));}
function imageFactory(){
 const initializer=found.img[0];
 assert.equal(initializer.type,'CallExpression');assert.equal(initializer.callee.name,'createImageElement');
 assert.equal(initializer.arguments.length,2);assert.equal(initializer.arguments[0].name,'LogoTone');
 const observe=initializer.arguments[1];
 const core=sourceFixture.installedRuntimeCore(sourceFixture.assetScope(source));
 if(!core){
  assert.equal(observe.type,'FunctionExpression');
  return {factory:sourceFragment(bundledFactory('createImageElement')),observer:null};
 }
 const input=core.inputs.get('observeImage');
 assert.equal(observe.type,'Identifier');assert.equal(observe.name,input.local);
 return {factory:sourceFragment(bundledFactory('createImageElement')),observer:sourceFragment(input.value),binding:observe.name};
}
function sourceFragment(factory){
 const text=source.slice(factory.start,factory.end);
 return {start:factory.start,end:factory.end,source:text,sha256:hash(text)};
}
// Explicit fixture geometry, not a substitute stylesheet or claimed production layout measurement.
const css='html{scroll-behavior:auto}body{margin:0;position:relative;min-height:5000px}.row{position:absolute;left:20px;top:20px;width:calc(100% - 40px);max-width:650px;height:120px;overflow:auto}.track{display:flex;gap:20px;width:max-content;height:120px}.card{position:relative;flex:none;width:180px;height:110px}.art{display:block;width:180px;height:100px}.logo{position:absolute;left:10px;top:10px;width:60px;height:24px}.spacer{width:1200px;flex:none}.single{position:absolute;left:20px;width:180px;height:110px}';
function browserScript(factory,image,savesData){return `'use strict';
${mutationFragment.before}
// Service boundaries only: actor identity, hidden-library state and logo pixel analysis.
window.model={uid:'first',client:{},server:'owned',hidden:[]};
const Data={scope:()=>({uid:model.uid,client:model.client,server:model.server}),sessionLifetime:{isActive:actor=>actor.uid===model.uid&&actor.client===model.client&&actor.server===model.server}};
const Visibility={hidden:()=>model.hidden.slice()},LogoTone={check:()=>false};
${extracted.setDomAttribute.source}
${extracted.el.source}
${image.factory.source}
${factory.source}
${savesData.source}
const CardImages=${extracted.CardImages.source};window.CardImages=CardImages;
${image.observer ? `const ${image.binding}=${image.observer.source};` : ''}
const img=${extracted.img.source};
function card(id,logo=false){const node=el('div',{class:'card',id}),art=img('/image/'+id+'-art.svg','art','Artwork',true);node.append(art);if(logo)node.append(img('/image/'+id+'-logo.svg','logo mqh-art-logo','Title',true));return node;}
window.card=card;
const row=el('div',{class:'row',id:'row'}),track=el('div',{class:'track',id:'track'});track.append(card('visible',true),el('div',{class:'spacer'}),card('far'));row.append(track);document.body.append(row);
for(const [id,top] of [['near',innerHeight+120],['ahead',innerHeight+150],['below',innerHeight+300],['edge',innerHeight*2-120],['released',innerHeight*2+400],['actor',innerHeight*3+600]]){const node=card(id);node.classList.add('single');node.style.top=top+'px';document.body.append(node);}
const detached=img('/image/detached-art.svg','art','Detached',true);window.detached=detached;
window.geometry=()=>({viewport:{width:innerWidth,height:innerHeight},scrollY,rowScroll:row.scrollLeft,rowClip:{left:row.getBoundingClientRect().left,right:row.getBoundingClientRect().right},pending:CardImages.pending.size,images:Object.fromEntries([...document.images].map(node=>{const r=node.getBoundingClientRect();return[node.closest('[id]')?.id+'-'+(node.classList.contains('logo')?'logo':'art'),{src:node.getAttribute('src'),deferred:node.getAttribute('data-mqh-src'),complete:node.complete,naturalWidth:node.naturalWidth,rect:{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height}}];}))});
window.settle=async()=>{await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));await new Promise(resolve=>setTimeout(resolve,150));return geometry();};
window.moveVisible=id=>{scrollTo(0,0);document.getElementById(id).style.top='160px';};
${mutationFragment.after}`;}
const html='<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><style>'+css+'</style></head><body><script src="/fixture.js"></script></body></html>';
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="180" height="100"><rect width="180" height="100" fill="#628da8"/></svg>';
const input=file=>({path:path.relative(root,file).replaceAll('\\','/'),sha256:hash(fs.readFileSync(file))});

test('M-3 card image geometry uses the bundled controller and native dependency wiring',()=>{
 assert.match(cardImagesFactory().source,/^function createCardImages\(/);
 assert.match(dataSaverReader().source,/^function cardDataSaverEnabled\(/);
 assert.match(imageFactory().factory.source,/^function createImageElement\(/);
});

test('production card image gate follows real clipped geometry and never revives released or stale sources',async t=>{
 const factory=cardImagesFactory(),image=imageFactory(),savesData=dataSaverReader(),script=browserScript(factory,image,savesData);
 const runDirectory=testAssets.resultPath('card-image-geometry-controls/'+new Date().toISOString().replace(/\D/g,'')),output=path.join(runDirectory,'inputs');fs.mkdirSync(output,{recursive:true});
 fs.writeFileSync(path.join(output,'velvetfin.js'),bytes);fs.writeFileSync(path.join(output,'fixture.js'),script);fs.writeFileSync(path.join(output,'fixture.html'),html);fs.writeFileSync(path.join(output,'image.svg'),svg);
 const report={schema:'card-image-geometry-control/v1',scope:'Extracted production image gate with explicit local fixture geometry; no Jellyfin, production-layout or budget qualification',startedAt:new Date().toISOString(),production:input(production),extracted:Object.fromEntries(Object.entries({...extracted,createCardImages:factory,createImageElement:image.factory,cardDataSaverEnabled:savesData,...(image.observer&&{observeImage:image.observer})}).map(([name,value])=>[name,{start:value.start,end:value.end,sha256:value.sha256}])),serviceBoundaries:['Data actor identity','Visibility hidden-library IDs','LogoTone pixel analysis'],cells:[],browserLifetimes:[],passed:false};
 const hits=[],server=http.createServer((request,response)=>{const url=new URL(request.url,'http://fixture');if(url.pathname.startsWith('/image/')){hits.push({path:url.pathname,at:Date.now()});response.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'});response.end(svg);}else if(url.pathname==='/fixture.js'){response.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});response.end(script);}else if(url.pathname==='/'){response.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});response.end(html);}else{response.writeHead(404);response.end();}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});const base='http://127.0.0.1:'+server.address().port;
 try{
  for(const engine of ['chromium','firefox','webkit']){
    const options={headless:true,proxy:{server:'http://127.0.0.1:9',bypass:'127.0.0.1,localhost,::1'},env:{...process.env,NO_PROXY:'127.0.0.1,localhost,::1',no_proxy:'127.0.0.1,localhost,::1'}};
    if(engine==='firefox'){const policy=path.join(root,'plugin/tools/rig/e2e/firefox-offline-policies.json');options.firefoxUserPrefs={...require('../../plugin/tools/rig/e2e/firefox-offline-prefs.json').preferences,'browser.policies.alternatePath':policy};options.env.PLAYWRIGHT_FIREFOX_POLICIES_JSON=policy;}
    for(const [layout,viewport] of [['desktop',{width:1366,height:768}],['mobile',{width:375,height:812}]])await t.test(engine+' '+layout,async()=>{
     const lifetime={engine,layout,launchedAt:null,closed:false};report.browserLifetimes.push(lifetime);
     const cell={engine,layout,viewport,passed:false},offset=hits.length,external=[],errors=[],consoleErrors=[];report.cells.push(cell);
     try{
      const browser=await playwright[engine].launch(options);
      lifetime.launchedAt=new Date().toISOString();
      let context;
      try{
       cell.browserVersion=browser.version();
       context=await browser.newContext({viewport,hasTouch:layout==='mobile',serviceWorkers:'block'});
       await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin===base)return route.continue();external.push(url.href);return route.abort('blockedbyclient');});
       const page=await context.newPage();page.on('pageerror',error=>errors.push(String(error)));page.on('console',message=>{if(['error','warning'].includes(message.type()))consoleErrors.push({type:message.type(),text:message.text()});});
       const loaded=id=>page.waitForFunction(value=>{const node=document.querySelector('#'+value+' img.art');return node?.complete&&node.naturalWidth>0;},id,{timeout:4000});
       const counts=()=>Object.fromEntries(hits.slice(offset).reduce((map,hit)=>map.set(hit.path,(map.get(hit.path)||0)+1),new Map()));
       await page.goto(base+'/',{waitUntil:'load'});
       assert.equal(await page.evaluate(()=>typeof window.CardImages?.observe), 'function','The bundled controller must initialize the geometry fixture');
       await loaded('visible');await page.waitForFunction(()=>document.querySelector('#visible img.logo')?.naturalWidth>0,null,{timeout:4000});cell.initial=await page.evaluate(()=>settle());cell.initialHits=counts();
       assert.deepEqual(cell.initial.viewport,viewport);assert.equal(cell.initialHits['/image/visible-art.svg'],1);assert.equal(cell.initialHits['/image/visible-logo.svg'],1);assert.equal(cell.initial.images['visible-logo'].rect.width,60);assert.equal(cell.initial.images['visible-logo'].rect.height,24);
       assert.equal(cell.initialHits['/image/near-art.svg'],1,'Nearby artwork is requested before it enters the viewport');
       for(const id of ['ahead','below','edge','far','released','actor'])assert.equal(cell.initialHits['/image/'+id+'-art.svg'],undefined,'No eager native request for '+id);
       assert.equal(cell.initial.images['far-art'].rect.left>cell.initial.rowClip.right,true,'The horizontal image is outside its actual clipping ancestor');assert.equal(cell.initial.images['near-art'].rect.top>viewport.height,true);
       await page.evaluate(()=>scrollTo(0,30));await loaded('ahead');
       assert(await page.locator('#ahead img').evaluate(image=>image.getBoundingClientRect().top>innerHeight),'Approaching artwork still preloads before it enters the viewport');
       await page.evaluate(()=>{CardImages.release(document.getElementById('released'));moveVisible('released');});cell.released=await page.evaluate(()=>settle());assert.equal(counts()['/image/released-art.svg'],undefined);
       await page.evaluate(()=>{const row=document.getElementById('row');row.scrollLeft=row.scrollWidth;});await loaded('far');cell.horizontal=await page.evaluate(()=>settle());
       await page.evaluate(()=>scrollTo(0,180));await loaded('below');cell.vertical=await page.evaluate(()=>settle());
       assert.equal(cell.vertical.images['below-art'].rect.top>viewport.height,true,'The next image preloads during the scroll, before it becomes visible');
       await page.evaluate(()=>{scrollTo(0,0);document.getElementById('row').scrollLeft=0;});await page.evaluate(()=>settle());await page.evaluate(()=>{const row=document.getElementById('row');row.scrollLeft=row.scrollWidth;});await page.evaluate(()=>settle());
       await page.evaluate(()=>{model.uid='second';moveVisible('actor');});cell.actorChanged=await page.evaluate(()=>settle());assert.equal(counts()['/image/actor-art.svg'],undefined);assert.equal(cell.actorChanged.images['actor-art'].src,null);
       await page.evaluate(()=>{const node=card('hidden');node.classList.add('single');node.style.top=(innerHeight*4)+'px';document.body.append(node);model.hidden=['changed-library'];moveVisible('hidden');});cell.hiddenChanged=await page.evaluate(()=>settle());assert.equal(counts()['/image/hidden-art.svg'],undefined);assert.equal(cell.hiddenChanged.images['hidden-art'].src,null);
       cell.detached=await page.evaluate(()=>({connected:detached.isConnected,src:detached.getAttribute('src'),pending:CardImages.pending.has(detached)}));assert.deepEqual(cell.detached,{connected:false,src:null,pending:false});assert.equal(counts()['/image/detached-art.svg'],undefined);
       cell.fallbackBeforeAttach=await page.evaluate(()=>{CardImages.release(document.body);delete window.IntersectionObserver;const node=card('fallback');node.classList.add('single');node.style.top='300px';const image=node.querySelector('img'),before={observerAvailable:'IntersectionObserver' in window,src:image.getAttribute('src'),deferred:image.getAttribute('data-mqh-src'),loading:image.getAttribute('loading')};document.body.append(node);return before;});await loaded('fallback');await page.evaluate(()=>settle());assert.deepEqual(cell.fallbackBeforeAttach,{observerAvailable:false,src:'/image/fallback-art.svg',deferred:null,loading:'lazy'});
       cell.hits=hits.slice(offset);cell.counts=counts();cell.external=external;cell.errors=errors;cell.consoleErrors=consoleErrors;
       for(const id of ['visible-art','visible-logo','far-art','near-art','ahead-art','below-art','fallback-art'])assert.equal(cell.counts['/image/'+id+'.svg'],1,'Each image fetched once across repeated scrolling');assert.deepEqual(external,[]);assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);
      }finally{
       // Firefox SessionStore can race explicit context removal. The case owns its browser.
       try{if(context)await mutationFixture.collect(context);}
       finally{
        try{await browser.close();}
        finally{lifetime.closed=!browser.isConnected();lifetime.closedAt=new Date().toISOString();}
       }
      }
      assert.equal(lifetime.closed,true,'The layout browser must shut down before its result passes');
      cell.passed=true;
     }catch(error){cell.error=String(error.stack||error);throw error;}
    });
  }
  assert.equal(hash(fs.readFileSync(production)),report.production.sha256,'Production bytes stay fixed throughout this control');report.passed=report.cells.length===6&&report.cells.every(cell=>cell.passed);assert(report.passed);
 }finally{
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));report.finishedAt=new Date().toISOString();report.productionAtEnd=input(production);
  report.consumedInputs=[__filename,production,path.join(__dirname,'../../tools/test-deps/package.json'),path.join(__dirname,'../../tools/test-deps/package-lock.json'),path.join(root,'plugin/tools/rig/e2e/firefox-offline-policies.json'),...Object.keys(require.cache).filter(file=>file.startsWith(path.join(__dirname,'../../tools/test-deps/node_modules')+path.sep)||file===path.join(root,'plugin/tools/rig/e2e/firefox-offline-prefs.json')),...['velvetfin.js','fixture.js','fixture.html','image.svg'].map(file=>path.join(output,file))].filter((file,index,all)=>all.indexOf(file)===index).sort().map(input);report.retainedControlPath=path.relative(root,path.join(runDirectory,'control.json')).replaceAll('\\','/');fs.writeFileSync(path.join(runDirectory,'control.json'),JSON.stringify(report,null,2)+'\n');fs.writeFileSync(testAssets.resultPath('card-image-geometry-control.json'),JSON.stringify(report,null,2)+'\n');
 }
});
