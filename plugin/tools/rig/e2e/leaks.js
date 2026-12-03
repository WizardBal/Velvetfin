'use strict';
const fs=require('node:fs'),path=require('node:path');const {sleep,ROOT}=require('./playwright');const {signIn,credentials,apiGet,checkConsole,logout}=require('./run');const {snapshot,createTelemetryDrain}=require('./metrics');
const assert=(v,m)=>{if(!v)throw new Error(m);};
const diagnostics=page=>({nativeAuthentication:page.nativeAuthenticationActions,requests:page.requests,console:page.console,exceptions:page.exceptions,badResponses:page.badResponses,failedRequests:page.failedRequests,sockets:page.sockets});

const callbackKey = row => JSON.stringify(row.slice(0, -1));
const mixedRoutes = ['details','home','see-all','search','home'];

function listenerCensus(sample, driver) {
 const counts = new Map();
 const observed = new Set();
 let total = 0;
 if (!Number.isSafeInteger(sample.listeners) || !Array.isArray(sample.listenerCensus)) return null;
 for (const row of sample.listenerCensus) {
  if (!Array.isArray(row) || row.length !== 7) return null;
  const [scope, type, line, column, source, hash, count] = row;
  if (!['document', 'window', 'detached'].includes(scope) || typeof type !== 'string' || !type ||
      ![line, column].every(n => Number.isSafeInteger(n) && n >= 0) ||
      typeof source !== 'string' || typeof hash !== 'string' || !Number.isSafeInteger(count) || count <= 0) return null;
  const identity = callbackKey(row);
  if (observed.has(identity)) return null;
  observed.add(identity);
  // Playwright's injected source differs only by frameSeq between these two checkpoints.
  const driverCallback = driver?.hashes.includes(hash) && scope==='window' && source==='' &&
   (line===7894 && column===21 && driver.pointerEvents.includes(type) ||
    line===7878 && column===30 && type==='__playwright_global_listeners_check__');
  const key = driverCallback ? callbackKey([scope,type,line,column,source,driver.hashes[0],count]) : identity;
  counts.set(key, (counts.get(key) || 0) + count);
  total += count;
 }
 return total <= sample.listeners ? {counts, uninspected: sample.listeners - total} : null;
}

function listenerGrowth(phase, before, after, limits) {
 const driver = phase==='account-switch' ? limits.accountSwitchDriver : null;
 const first = listenerCensus(before,driver), last = listenerCensus(after,driver);
 if (!first || !last) return {passed:false, error:'Listener census missing or inconsistent with renderer count'};
 const allowed = new Map((limits.nativeListeners?.[phase] || []).map(row => [callbackKey(row), row.at(-1)]));
 let native = 0;
 const unexpected = [];
 for (const [key, count] of last.counts) {
  const growth = count - (first.counts.get(key) || 0);
  if (growth <= 0) continue;
  if (growth <= (allowed.get(key) || 0)) native += growth;
  else unexpected.push({callback:JSON.parse(key), growth});
 }
 const uninspected = last.uninspected - first.uninspected;
 const remaining = after.listeners - before.listeners - native;
 return {passed:unexpected.length === 0 && uninspected <= 0 && remaining <= limits.listenerGrowth,
  native, uninspected, remaining, unexpected};
}

const rootOwners = {jQuerySupport: 'window.jQuery?.support?.reliableTrDimensions', jQuery: 'window.jQuery'};

async function nativeFunction(read, scripts, origin, fn) {
 if (fn?.type!=='function' || !fn.objectId) return null;
 const {internalProperties=[]} = await read(fn.objectId);
 const location = internalProperties.find(p => p.name==='[[FunctionLocation]]')?.value.value;
 const scopesId = internalProperties.find(p => p.name==='[[Scopes]]')?.value.objectId;
 const script = scripts.get(location?.scriptId);
 if (!scopesId || !script?.url.startsWith(origin+'/')) return null;
 return {scopesId, position:[location.lineNumber, location.columnNumber, new URL(script.url).pathname, script.hash]};
}

async function* closureMembers(read, scopesId, slots) {
 const {result:scopes} = await read(scopesId);
 for (const scope of scopes) {
  if (!/^\d+$/.test(scope.name) || !scope.value?.description?.startsWith('Closure') || !scope.value.objectId) continue;
  const {result:members} = await read(scope.value.objectId);
  for (const member of members) {
   if (slots.has(member.name)) yield member;
  }
 }
}

async function dashboardAnchor(read, evaluate, scripts, origin, pin) {
 // Follow the Dashboard's lazy module exports through debugger descriptors.
 const properties = [['showLoadingMsg','value'], ['xy','get'], ['A','get']];
 const links = [...pin[7], [pin[1], ...pin.slice(3,7)]];
 const observed = [];
 let object = await evaluate('window.Dashboard');
 for (const [index, [property, descriptor]] of properties.entries()) {
  if (!object?.objectId) return null;
  const owner = (await read(object.objectId)).result.find(row => row.name===property)?.[descriptor];
  const fn = await nativeFunction(read, scripts, origin, owner);
  const [slot, ...expected] = links[index];
  if (!fn || !expected.every((value,i) => fn.position[i]===value)) return null;
  const matches = [];
  for await (const member of closureMembers(read, fn.scopesId, new Set([slot]))) matches.push(member);
  if (matches.length!==1) return null;
  object = matches[0].value;
  observed.push([slot, ...fn.position]);
 }
 return {object, observed};
}

async function nativeRootWitnesses(cdp, scripts, origin, objectGroup, roots, pins, searchPin) {
 const read = objectId => cdp.send('Runtime.getProperties', {objectId, ownProperties:true});
 const evaluate = async expression => (await cdp.send('Runtime.evaluate', {expression, objectGroup, silent:true})).result;
 const witnesses = [];
 const record = async (object, identity) => {
  if (object?.subtype!=='node') return;
  const {node} = await cdp.send('DOM.describeNode', {objectId:object.objectId});
  if (node.nodeName===identity[2] && roots.get(node.backendNodeId)===node.nodeName)
   witnesses.push([node.backendNodeId, ...identity]);
 };
 for (const [owner, expression] of Object.entries(rootOwners)) {
  const fn = await nativeFunction(read, scripts, origin, await evaluate(expression));
  if (!fn) continue;
  const slots = new Map(pins.filter(pin => pin[0]===owner &&
   fn.position.every((value,i) => value===pin[i+3])).map(pin => [pin[1], pin[2]]));
  if (!slots.size) continue;
  for await (const member of closureMembers(read, fn.scopesId, slots)) {
   await record(member.value, [owner, member.name, slots.get(member.name), ...fn.position]);
  }
 }
 for (const pin of pins.filter(row => row[0]==='DashboardAnchor' && row[7]?.length===2)) {
  const anchor = await dashboardAnchor(read, evaluate, scripts, origin, pin);
  if (!anchor) continue;
  const [slot, ...position] = anchor.observed[2];
  await record(anchor.object, [pin[0], slot, pin[2], ...position, anchor.observed.slice(0,2)]);
 }
 const nativeSearchRoot = searchPin && await searchSelectionRoot(cdp, read, evaluate, scripts, origin, objectGroup, roots, searchPin);
 return {detachedRootWitnesses:witnesses, ...(nativeSearchRoot && {nativeSearchRoot})};
}

async function searchSelectionRoot(cdp, read, evaluate, scripts, origin, objectGroup, roots, pin) {
 // React's single native select-event slot holds the most recently focused input.
 const root = await evaluate('document.getElementById("reactRoot")');
 if (!root?.objectId) return null;
 const containers = (await read(root.objectId)).result.filter(row => row.name.startsWith('__reactContainer$') && row.value?.objectId);
 if (containers.length!==1) return null;
 const container = await read(containers[0].value.objectId);
 const prototypeId = container.internalProperties?.find(row => row.name==='[[Prototype]]')?.value.objectId;
 if (!prototypeId) return null;
 const constructor = (await read(prototypeId)).result.find(row => row.name==='constructor')?.value;
 const fn = await nativeFunction(read, scripts, origin, constructor);
 const [slot,...position] = pin.source;
 if (!fn || !position.every((value,i) => value===fn.position[i])) return null;
 const members = [];
 for await (const member of closureMembers(read, fn.scopesId, new Set([slot]))) members.push(member);
 const input = members[0]?.value;
 if (members.length!==1 || input?.subtype!=='node') return null;
 const call = (objectId, fn, options={}) => cdp.send('Runtime.callFunctionOn', {
  objectId,functionDeclaration:fn.toString(),objectGroup,...options
 });
 const page = await call(input.objectId, function() {
  const root = this.getRootNode();
  return this.nodeName==='INPUT' && this.id==='searchTextInput' && !this.isConnected &&
   root.nodeName==='DIV' && root.id==='searchPage' ? root : null;
 });
 if (page.exceptionDetails || !page.result.objectId) return null;
 const describe = async objectId => (await cdp.send('DOM.describeNode',{objectId})).node.backendNodeId;
 const pageId = await describe(page.result.objectId), inputId = await describe(input.objectId);
 if (roots.get(pageId)!=='DIV') return null;
 const attributes = [];
 for (const [id,name] of roots) {
  if (!pin.attributes.includes(name)) continue;
  const {object} = await cdp.send('DOM.resolveNode',{backendNodeId:id,objectGroup});
  const {result} = await call(object.objectId,function(owner) {
   return this.nodeType===Node.ATTRIBUTE_NODE && this.ownerElement===owner;
  },{arguments:[{objectId:input.objectId}],returnByValue:true});
  if (result.value===true) attributes.push([id,name]);
 }
 return {source:[slot,...fn.position],page:pageId,input:inputId,attributes};
}

function detachedRootsPass(before, after, limits) {
 if (![before.detachedRoots, after.detachedRoots].every(n => Number.isSafeInteger(n) && n>=0)) return false;
 if (after.detachedRoots===0) return true;
 const pins = new Set((limits.nativeDetachedRoots || []).map(row => JSON.stringify(row)));
 const verified = sample => {
  const {detachedRootIds, detachedRootWitnesses} = sample;
  if (!Array.isArray(detachedRootIds) || !Array.isArray(detachedRootWitnesses) ||
      detachedRootIds.some(id => !Number.isSafeInteger(id) || id<=0)) return null;
  const ids = new Set(detachedRootIds), found = new Map(), slots = new Set();
  if (ids.size!==sample.detachedRoots || ids.size!==detachedRootIds.length) return null;
  for (const row of detachedRootWitnesses) {
   if (!Array.isArray(row)) return null;
   const [id, ...identity] = row, pin = JSON.stringify(identity);
   if (!ids.has(id) || !pins.has(pin) || slots.has(pin) || found.has(id)) return null;
   slots.add(pin);
   found.set(id,pin);
  }
  const search = new Set();
  if (sample.nativeSearchRoot!==undefined) {
   const pin = limits.nativeSearchSelection;
   const {source,page,input,attributes} = sample.nativeSearchRoot || {};
   if (!pin || JSON.stringify(source)!==JSON.stringify(pin.source) || !ids.has(page) || found.has(page) ||
       !Number.isSafeInteger(input) || input<=0 || ids.has(input) || !Array.isArray(attributes)) return null;
   search.add(page);
   const names = new Set();
   for (const row of attributes) {
    if (!Array.isArray(row) || row.length!==2) return null;
    const [id,name] = row;
    if (!ids.has(id) || found.has(id) || search.has(id) || names.has(name) || !pin.attributes.includes(name)) return null;
    search.add(id);
    names.add(name);
   }
  }
  return {found,search};
 };
 const first = verified(before), last = verified(after);
 return !!(first && last && last.found.size+last.search.size===after.detachedRoots &&
  (!last.search.size || first.search.size) && [...last.found].every(([id,pin]) => first.found.get(id)===pin));
}

async function censusListeners(cdp, scripts, origin, nativeRoots = [], searchPin) {
 const objectGroup = 'leak-listener-census';
 const counts = new Map();
 async function inspect(scope, objectId, depth) {
  const {listeners} = await cdp.send('DOMDebugger.getEventListeners', {objectId, depth, pierce:false});
  for (const entry of listeners) {
   const script = scripts.get(entry.scriptId);
   let source = script?.url || '';
   if (source.startsWith(origin+'/')) source = source.slice(origin.length);
   else if (source.startsWith('/')) source = '';
   const callback = [scope, entry.type, entry.lineNumber, entry.columnNumber, source, script?.hash || ''];
   const key = JSON.stringify(callback);
   const count = counts.get(key);
   if (count) count[6]++;
   else counts.set(key, [...callback, 1]);
  }
 }
 await cdp.send('DOM.enable');
 try {
  for (const [scope, depth] of [['document', -1], ['window', 1]]) {
   const {result} = await cdp.send('Runtime.evaluate', {expression:scope, objectGroup, silent:true});
   await inspect(scope, result.objectId, depth);
  }
  const {detachedNodes} = await cdp.send('DOM.getDetachedDomNodes');
  const roots = new Map(detachedNodes.map(row => [row.treeNode.backendNodeId, row.treeNode.nodeName]));
  const detachedRootIds = [...roots.keys()];
  assert(detachedRootIds.every(id => Number.isSafeInteger(id) && id > 0), 'Detached DOM census has an invalid root identity');
  const witnesses = nativeRoots.length || searchPin ?
   await nativeRootWitnesses(cdp, scripts, origin, objectGroup, roots, nativeRoots, searchPin) : {detachedRootWitnesses:[]};
  for (const backendNodeId of detachedRootIds) {
   const {object} = await cdp.send('DOM.resolveNode', {backendNodeId, objectGroup});
   await inspect('detached', object.objectId, -1);
  }
  return {listenerCensus:[...counts.values()],detachedRoots:roots.size,detachedRootIds,...witnesses};
 } finally {
  try { await cdp.send('Runtime.releaseObjectGroup', {objectGroup}); }
  finally { await cdp.send('DOM.disable'); }
 }
}

async function measurePhases(actions, {measure, drain, limits, phases}) {
 for (const [name, total, action] of actions) {
  const mixed = name==='mixed-navigation', baseline = mixed ? 5 : 10;
  const visits = [];
  let before, after;
  for (let iteration=1; iteration<=total; iteration++) {
   const route = await action(iteration);
   if (mixed) visits.push(route);
   if (iteration===baseline) before = await measure(name,iteration);
   else if (iteration===total) after = await measure(name,iteration);
   else await drain(name+':'+iteration);
  }
  const growth = {heapBytes:after.heapBytes-before.heapBytes,domNodes:after.domNodes-before.domNodes,
   listeners:after.listeners-before.listeners,timers:after.timers-before.timers,observers:after.observers-before.observers};
  const listenerProof = listenerGrowth(name,before,after,limits);
  const heapPassed = mixed ? before.heapBytes>0 && Math.abs(growth.heapBytes)<=before.heapBytes/10 : growth.heapBytes<=limits.heapGrowthBytes;
  const mixedPassed = !mixed || total===50 && visits.every((route,index)=>route===mixedRoutes[index%mixedRoutes.length]) &&
   detachedRootsPass(before,after,limits);
  const passed = listenerProof.passed&&heapPassed&&mixedPassed&&growth.domNodes===limits.domGrowth&&
   growth.timers===limits.timerGrowth&&growth.observers===limits.observerGrowth;
  phases.push({name,total,forcedGC:true,before,after,growth,listenerProof,passed,...(mixed&&{visits})});
 }
 return phases.every(phase => phase.passed);
}

function detailControlsReady() {
 const detail = document.querySelector('#itemDetailPage:not(.hide).mq-detail-layout');
 const tracks = detail?.querySelector('.trackSelections');
 const count = tracks?.querySelectorAll('.trackSelectionFieldContainer select').length || 0;
 return count>0 && !!detail.querySelector('.mq-detail-collections .mq-detail-collection-button') &&
  tracks.querySelectorAll('.mq-track-control').length===count;
}

function mixedNavigation(page, base, movieId, userId) {
 const home = '#indexPage:not(.hide) #homeTab.is-active .mqh-root .mqh-card[data-id]';
 const routes = {
  details:['#/details','#itemDetailPage:not(.hide)'],
  home:['#/home',home],
  'see-all':['#/home','#indexPage:not(.hide) .mqh-browse[data-browse="latestMovies"] .mqh-grid .mqh-card[data-id]'],
  search:['#/search','#searchPage:not(.hide) #searchTextInput']
 };
 let documentOrigin;
 const navigate = hash => page.navigate(new URL('web/'+hash,base).href);
 return async iteration => {
  if (iteration===1) documentOrigin=await page.evaluate(()=>performance.timeOrigin);
  const route = mixedRoutes[(iteration-1)%mixedRoutes.length];
  if (route==='details') await navigate('#/details?id='+encodeURIComponent(movieId));
  else if (route==='see-all') await page.click('#indexPage:not(.hide) .mqh-root [data-row="latestMovies"] .mqh-more');
  else await navigate(routes[route][0]);
  const [hash,selector] = routes[route];
  await page.raw.locator(selector).first().waitFor({state:'visible',timeout:30000});
  if (route==='details') await page.waitFor(detailControlsReady,{timeout:30000});
  const current = await page.evaluate(()=>({hash:location.hash.split('?')[0],actor:window.ApiClient?.getCurrentUserId?.(),origin:performance.timeOrigin}));
  assert(current.hash===hash && current.actor?.toLowerCase()===userId.toLowerCase() && current.origin===documentOrigin,
   'Mixed leak navigation changed route, actor or document at step '+iteration);
  if (route==='home') await page.evaluate(()=>window.scrollTo(0,0));
  return route;
 };
}

function nativeHomeRefreshSource(scripts, origin) {
 const url = `${origin}/web/65126.1932a6d52e2f813f2205.chunk.js`;
 const matches = [...scripts].filter(script => script.url===url);
 return matches.length===1 && matches[0].hash==='60abc3759584f92b0db16e71a9c6df62ba44a7278d063c75d92896470793d0d2' ? url : null;
}

function nativeCheckpointTimerIds({phase,refreshSource}) {
 const timers = window.__vfSeededTimeouts;
 if (!timers) throw Error('Leak timer census unavailable');
 const main = new URL('main.jellyfin.bundle.js',location.href);
 const query = new URL('node_modules.%40tanstack.query-core.bundle.js',location.href);
 return Array.from(timers.values()).filter(({scriptUrl,delayMs,line,column}) => {
  const source = new URL(scriptUrl);
  if (source.origin !== main.origin) return false;
  if (phase==='mixed-navigation' && scriptUrl===refreshSource && line===0 && column===34206 && delayMs===10000) return true;
  return line===1 && (source.pathname===main.pathname && column===241985 && delayMs===6000 ||
   phase!=='home-details-back' && source.pathname===query.pathname && column===98447 && (delayMs===60000 || delayMs===60001));
 }).map(timer => timer.id);
}

function leakCheckpointReady(timerIds) {
 const root = document.querySelector('#indexPage:not(.hide) #homeTab.is-active > .mqh-root');
 return Boolean(root?.getClientRects().length && root.querySelector('.mqh-card[data-id]') && !root.querySelector('.mqh-skel') &&
  timerIds.every(id => !window.__vfSeededTimeouts.has(id)));
}

async function seedLeakFeatured(base, extra) {
 const admin = await extra.admin(base);
 const views = await apiGet(base,admin,'/UserViews?userId='+admin.UserId);
 const movies = views.Items.find(view => view.Name === 'Movies' && view.CollectionType === 'movies');
 const shows = views.Items.find(view => view.CollectionType === 'tvshows');
 assert(movies?.Id && shows?.Id,'leak fixture lacks visible movie and series libraries');
 const items = async (view, kind, count) => {
  const query = new URLSearchParams({userId:admin.UserId,ParentId:view.Id,Recursive:'true',
   IncludeItemTypes:kind,ImageTypes:'Backdrop',SortBy:'SortName',Limit:'32'});
  const response = await apiGet(base,admin,'/Items?'+query);
  return response.Items.filter(item=>item.Id&&item.BackdropImageTags?.length).slice(0,count);
 };
 const [films,series] = await Promise.all([items(movies,'Movie',6),items(shows,'Series',1)]);
 assert(films.length===6&&series.length===1,'leak fixture needs a full mixed Featured catalog');
 const ids = [...films,...series].map(item=>item.Id);
 const name = 'Rig Leak Featured';
 const query = new URLSearchParams({name,ids:ids.join(',')});
 const collection = await extra.call(base,admin,'POST','/Collections?'+query);
 assert(collection.Id,'native leak Featured collection was not created');
 await extra.config(base,{HeroSource:'collection',HeroCollection:name,HeroCount:ids.length});
 return ids.sort();
}

async function warmLeakFeatured(page, expectedIds) {
 const hero = page.raw.locator('#indexPage:not(.hide) #homeTab.is-active .mqh-hero');
 const slides = hero.locator('.mqh-slide');
 await slides.nth(expectedIds.length-1).waitFor({state:'attached'});
 const layout = await slides.evaluateAll(nodes => nodes.map(slide=>({
  id:slide.dataset.id, deferred:!!slide.querySelector('[data-mqh-src],[data-mqh-srcset]')
 })));
 assert(JSON.stringify(layout.map(slide=>slide.id).sort())===JSON.stringify(expectedIds),
  'leak checkpoint has a different Featured catalog');
 for (const [index,slide] of layout.entries()) {
  if (slide.deferred) await hero.locator('.mqh-dot').nth(index).click();
 }
 await page.waitFor(()=>{
  const root=document.querySelector('#indexPage:not(.hide) #homeTab.is-active .mqh-hero');
  return root&&!root.querySelector('[data-mqh-src],[data-mqh-srcset]') &&
   [...root.querySelectorAll('.mqh-slide img[src]')].every(image=>image.complete);
 },{timeout:30000});
}

async function run(browser,{base,user,password,people,output}){
 const samples = [], phases = [];
 const origin = new URL(base).origin;
 const identity = JSON.parse(fs.readFileSync(path.join(process.env.VELVETFIN_RIG_RUN,'run-summary.json'),'utf8')).identity;
 const limits = JSON.parse(fs.readFileSync(process.env.VELVETFIN_RIG_BUDGETS||path.join(ROOT,'tools/perf/budgets.json'),'utf8')).leaks;
 const viewer = Object.values(people).find(person => person.Name === user);
 assert(viewer?.Id,'leak fixture lacks the seeded viewer');
 const page = await browser.newPage({longRunTelemetry:true,captureSeededTimeouts:true});
 const drain = createTelemetryDrain(page,{file:path.join(output,'leak-telemetry.jsonl'),identity,sourceFiles:[__filename]});
 const cdp = await page.context.newCDPSession(page.raw);
 const scripts = new Map();
 cdp.on('Debugger.scriptParsed', row => scripts.set(row.scriptId, {url:row.url, hash:row.hash}));
 const extra = require('./journeys-extra');
 let movieId, featuredIds;

 async function measure(phase, iteration) {
  await sleep(200);
  await warmLeakFeatured(page,featuredIds);
  // Wait for the native jobs present at this checkpoint. New jobs stay in the raw count.
  const mixed = phase==='mixed-navigation';
  const refreshSource = mixed ? nativeHomeRefreshSource(scripts.values(),origin) : null;
  const timerIds = await page.evaluate(nativeCheckpointTimerIds,{phase,refreshSource});
  await page.waitFor(leakCheckpointReady,{timeout:65000},timerIds);
  const telemetry = await drain(phase+':'+iteration);
  await cdp.send('HeapProfiler.collectGarbage');
  const heap = await cdp.send('Runtime.getHeapUsage');
  const dom = await cdp.send('Memory.getDOMCounters');
  const census = await censusListeners(cdp, scripts, origin, mixed ? limits.nativeDetachedRoots : [], mixed ? limits.nativeSearchSelection : undefined);
  const metric = await snapshot(page);
  const own = await page.evaluate(()=>({roots:document.querySelectorAll('.mqh-root').length,heroes:document.querySelectorAll('.mqh-hero').length,panels:document.querySelectorAll('.mqx-panel').length}));
  assert(own.roots===1&&own.heroes===1&&own.panels===0,'leak cycle left duplicate/missing DOM');
  await page.captureInitiators();
  checkConsole(page);
  const record = {phase,iteration,telemetry,forcedGC:true,heapBytes:heap.usedSize,domNodes:dom.nodes,
   listeners:dom.jsEventListeners,...census,timers:metric.counts.intervals+metric.counts.timeouts,
   observers:metric.counts.observers,own,at:new Date().toISOString()};
  samples.push(record);
  fs.writeFileSync(path.join(output,'leak-progress.json'),JSON.stringify({samples,phases},null,2)+'\n');
  return record;
 }
 const actions = [
  ['home-details-back',200,async()=>{
   await extra.home(page,base);
   await page.navigate(new URL('web/#/details?id='+movieId,base).toString());
   await page.waitFor(()=>document.querySelector('#itemDetailPage:not(.hide)'));
   await page.raw.goBack();
   await page.waitFor(()=>document.querySelector('.mqh-root .mqh-card[data-id]'));
  }],
  ['customize-open-close',200,async()=>{
   await extra.panel(page);
   await page.press('Escape');
   await page.waitFor(()=>!document.querySelector('.mqx-panel'));
  }],
  ['account-switch',50,async iteration=>{
   await logout(page);
   const person=iteration%2?people['shared-device-b']:viewer;
   await signIn(page,base,person.Name,person.Password,person.Id);
   await extra.home(page,base);
  }]
 ];
 try {
  await cdp.send('Debugger.enable');
  await cdp.send('HeapProfiler.enable');
  // Match the live Featured content without changing the raw resource limits.
  featuredIds = await seedLeakFeatured(base,extra);
  // Start the browser through the same native login as the account-switch phase.
  await signIn(page,base,user,password,viewer.Id);
  await page.captureInitiators();
  checkConsole(page);
  const account = await credentials(page);
  const items = await apiGet(base,account,`/Items?userId=${account.UserId}&IncludeItemTypes=Movie&Recursive=true&Limit=1`);
  movieId = items.Items[0]?.Id;
  assert(movieId,'leak fixture lacks a movie');
  actions.push(['mixed-navigation',50,mixedNavigation(page,base,movieId,viewer.Id)]);
  const passed = await measurePhases(actions,{measure,drain,limits,phases});
  const finalTelemetry=await drain('final-before-receipt');const receipt={passed,finalTelemetry,identity,telemetryFile:path.join(output,'leak-telemetry.jsonl'),forcedGC:true,samples,phases,consoleErrors:[],diagnostics:diagnostics(page)};fs.writeFileSync(path.join(output,'leak-receipt.json'),JSON.stringify(receipt,null,2)+'\n');return receipt;
 }catch(error){let failureTelemetry;try{failureTelemetry=await drain('failure-before-close');}catch(drainError){failureTelemetry={error:String(drainError)};}const receipt={passed:false,failureTelemetry,identity,telemetryFile:path.join(output,'leak-telemetry.jsonl'),error:String(error.stack||error),samples,phases,diagnostics:diagnostics(page)};fs.writeFileSync(path.join(output,'leak-receipt.json'),JSON.stringify(receipt,null,2)+'\n');throw error;}finally{await page.context.close();}
}
module.exports={run,listenerGrowth,measurePhases,nativeCheckpointTimerIds,nativeHomeRefreshSource,leakCheckpointReady,censusListeners,mixedNavigation};
