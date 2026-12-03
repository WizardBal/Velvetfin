/* Real browser contracts using production callbacks; transport and library index are fixture boundaries. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {file:adminConfigPage}=require('../admin_source.cjs');
const settingsSchema=require('../settings_fixture.cjs');

async function configurePagedItems(page,parents,rawItems=[],collectionType='movies'){
 await page.evaluate(async({parents,rawItems,collectionType})=>{
  const {Prefs}=window.boundary,client=window.ApiClient;
  window.catalogRequests=[];
  client.getUrl=(route,params)=>{const url=new URL(route,location.origin);url.search=new URLSearchParams(params);return url.href;};
  client.getJSON=async raw=>{
   const {pathname,searchParams:query}=new URL(raw);
   if(pathname==='/DisplayPreferences/velvetfin')return {CustomPrefs:{libsCustom:'1',libsHidden:'secret'}};
   if(pathname==='/Velvetfin/Settings')return {defaultHidden:[]};
   if(pathname==='/UserViews')return {Items:Object.keys(parents).map(Id=>({Id,Name:Id,CollectionType:collectionType}))};
   if(pathname!=='/Items')throw Error('unexpected catalog fixture route '+pathname);
   const parent=query.get('ParentId'),start=Number(query.get('StartIndex')||0),limit=Number(query.get('Limit'));
   window.catalogRequests.push({parent,start,limit,user:query.get('userId')});
   const rows=parent?parents[parent]:rawItems;
   return {Items:rows.slice(start,start+limit),TotalRecordCount:rows.length};
  };
  await Prefs.load(true);
 },{parents,rawItems,collectionType});
}

const cases=[
 // proves: VF-0054
 {id:'VF-0054',name:'VF-0054 a failed admin load blocks writes until Retry recovers the saved settings',async run(page){
  const saved={HomeEnabled:true,ThemeEnabled:true,Rows:'continue,mylist',HeroCount:7,HeroSeconds:9,
   HeroSource:'tag',HeroTag:'Retain this tag',AccentColor:'#123456',DefaultHiddenLibraries:'library'};
  await page.evaluate(({saved,schema})=>{
   const expected=new Error('Fixture settings temporarily unavailable');
   const report=console.error.bind(console);
   const state=window.adminFixture={reads:0,writes:[],diagnostics:[],record:saved};
   window.ApiClient={
    getPluginConfiguration:async()=>{
     if(++state.reads===1)throw expected;
     return structuredClone(state.record);
    },
    updatePluginConfiguration:async(_plugin,value)=>{state.writes.push(value);state.record=value;return {};},
    getUrl:route=>route,
    getJSON:async route=>{
     if(route==='Velvetfin/Schema')return schema;
     if(route==='Library/VirtualFolders')return [{ItemId:'library',Name:'Fixture Movies',CollectionType:'movies'}];
     throw Error('unexpected admin fixture route '+route);
    }
   };
   window.Dashboard={showLoadingMsg(){},hideLoadingMsg(){},processPluginConfigurationUpdateResult(){},
    alert(message){throw Error(message);}};
   console.error=(...messages)=>{
    if(messages[0]==='[Velvetfin] could not load settings'&&messages[1]===expected)state.diagnostics.push(expected.message);
    else report(...messages);
   };
  },{saved,schema:settingsSchema});
  await page.setContent(fs.readFileSync(process.env.VELVETFIN_TEST_ADMIN||adminConfigPage,'utf8'));
  await page.locator('#velvetfinConfigPage').dispatchEvent('pageshow');
  const save=page.locator('#velvetfinConfigPage button[type="submit"]');
  const retry=page.getByRole('button',{name:'Retry',exact:true});
  await retry.waitFor({state:'visible'});
  assert(await save.isDisabled());
  assert.match(await page.getByRole('alert').textContent(),/Fixture settings temporarily unavailable/);
  await page.locator('.velvetfinForm').dispatchEvent('submit',{bubbles:true,cancelable:true});
  const blocked=await page.evaluate(()=>({reads:adminFixture.reads,writes:adminFixture.writes.length,record:adminFixture.record}));
  assert.deepEqual(blocked,{reads:1,writes:0,record:saved},'VF-0054 A forced submit during a failed load cannot read or write configuration');
  await retry.click();
  await page.waitForFunction(()=>!document.querySelector('#velvetfinConfigPage button[type="submit"]').disabled);
  assert.equal(await retry.count(),0,'successful Retry hides its recovery control');
  assert.equal(await page.locator('#mqHeroTag').inputValue(),saved.HeroTag);
  assert.equal(await page.locator('#mqAccentColor').inputValue(),saved.AccentColor);
  assert(await page.locator('[data-lib="library"]').isChecked());
  await page.locator('#mqCardHome > summary').click();
  await page.locator('#mqHeroTag').fill('Updated tag after recovery');
  await save.click();
  await page.waitForFunction(()=>adminFixture.writes.length===1&&!document.querySelector('#velvetfinConfigPage button[type="submit"]').disabled);
  const recovered=await page.evaluate(keys=>({reads:adminFixture.reads,writes:adminFixture.writes.length,
   record:Object.fromEntries(keys.map(key=>[key,adminFixture.record[key]])),diagnostics:adminFixture.diagnostics}),Object.keys(saved));
  assert.deepEqual(recovered,{reads:3,writes:1,record:{...saved,HeroTag:'Updated tag after recovery'},
   diagnostics:['Fixture settings temporarily unavailable']});
  return {blocked,recovered};
 }},
 // proves: VF-0034
 {id:'VF-0034',name:'VF-0034 Featured distinguishes deliberate franchise picks from automatic sources',async run(page){
  const result=await page.evaluate(async()=>{
   const {CFG,Data,Hero,Prefs}=window.boundary,client=window.ApiClient;
   const titles=[['sibling-1','A New Hope'],['sibling-2','The Empire Strikes Back'],['mill','The Mill'],
    ['mix','The Mix'],['malcolm-x','Malcolm X'],['malcolm-middle','Malcolm in the Middle']].map(([Id,Name],index)=>({
     Id,Name,Type:'Movie',BackdropImageTags:['art'],...(index<2?{ProviderIds:{TmdbCollection:'franchise'}}:{})}));
   const requests=[];
   client.getUrl=(route,params)=>{const url=new URL(route,location.origin);url.search=new URLSearchParams(params);return url.href;};
   client.getJSON=async raw=>{
    const {pathname,searchParams:query}=new URL(raw);
    if(pathname==='/DisplayPreferences/velvetfin')return {CustomPrefs:{}};
    if(pathname==='/Velvetfin/Settings')return {heroCollection:'Deliberate picks',defaultHidden:[]};
    if(pathname!=='/Items')throw Error('unexpected Featured fixture route '+pathname);
    requests.push({kind:query.get('IncludeItemTypes'),search:query.get('SearchTerm'),parent:query.get('ParentId'),
     sort:query.get('SortBy'),user:query.get('userId')});
    return {Items:query.get('IncludeItemTypes')==='BoxSet'?[{Id:'collection',Name:'Deliberate picks',Type:'BoxSet'}]:titles};
   };
   await Prefs.load(true);
   CFG.heroCount=6;
   const root=document.createElement('main');document.body.append(root);
   async function read(source){
    const hero=new Hero(root);root.append(hero.node);
    try{
     hero.render(await Data.hero(source));
     return [...hero.node.querySelectorAll('.mqh-slide[data-id]')].map(slide=>slide.dataset.id);
    }finally{hero.destroy();hero.node.remove();}
   }
   return {automatic:await read('latest'),deliberate:await read('collection'),requests};
  });
  const distinct=['mill','mix','malcolm-x','malcolm-middle'];
  assert.deepEqual(result.automatic,['sibling-1',...distinct],'automatic Featured retains one franchise sibling and each separate title');
  assert.deepEqual(result.deliberate.slice().sort(),['sibling-1','sibling-2',...distinct].sort(),
   'VF-0034 Deliberate Featured retains both siblings and every other deliberate pick');
  assert.deepEqual(result.requests,[
   {kind:'Movie,Series',search:null,parent:null,sort:'DateCreated',user:'viewer'},
   {kind:'BoxSet',search:'Deliberate picks',parent:null,sort:null,user:'viewer'},
   {kind:null,search:null,parent:'collection',sort:'Random',user:'viewer'}
  ]);
  return result;
 }},
 // proves: VF-0038
 {id:'VF-0038',name:'VF-0038 merging differently ranked libraries retains the complete next window',async run(page){
  const movie=(Id,CommunityRating)=>({Id,Name:Id,Type:'Movie',CommunityRating});
  const shared=movie('shared',9);
  await configurePagedItems(page,{
   a:[movie('a1',10),shared,movie('a2',7),movie('a3',5),movie('a4',3)],
   b:[movie('b1',9.5),shared,movie('b2',6),movie('b3',4),movie('b4',2)],
   secret:[movie('hidden',10)]
  });
  const result=await page.evaluate(async()=>{
   const {Data}=window.boundary,windows=[];
   for(const StartIndex of [0,3,6]){
    const items=await Data.items({IncludeItemTypes:'Movie',Recursive:true,SortBy:'CommunityRating',SortOrder:'Descending',StartIndex,Limit:3});
    windows.push(items.map(item=>item.Id));
   }
   return {windows,requests:window.catalogRequests};
  });
  assert.deepEqual(result.windows,[['a1','b1','shared'],['a2','b2','a3'],['b3','a4','b4']],
   'VF-0038 Every merged window contains the next titles once in rank order');
  assert.deepEqual(result.requests.map(read=>read.limit),[3,3,6,6,9,9]);
  assert(result.requests.every(read=>['a','b'].includes(read.parent)&&read.start===0&&read.user==='viewer'),
   'both visible parents build the merged prefix under the current actor');
  return result;
 }},
 // proves: VF-0470
 {id:'VF-0470',name:'VF-0470 visible pages and service scans retain server order past hidden titles',async run(page){
  const title=(Id,index)=>({Id,Name:Id,Type:'Series',DateCreated:new Date(Date.UTC(2026,0,10)-index*60000).toISOString()});
  const hidden=Array.from({length:250},(_,i)=>title('secret_'+i,i));
  const visible=Array.from({length:2250},(_,i)=>title('visible_'+i,i+hidden.length));
  const [a,b,c]=[0,1,2].map(remainder=>visible.filter((_,i)=>i%3===remainder));
  await configurePagedItems(page,{a,b,c,secret:hidden},hidden.concat(visible),'tvshows');
  const result=await page.evaluate(async()=>{
   const {Data}=window.boundary,windows=[];
   for(const StartIndex of [0,500,1000,1500,2000]){
    const items=await Data.items({IncludeItemTypes:'Series',Recursive:true,SortBy:'DateCreated',SortOrder:'Descending',StartIndex,Limit:500});
    windows.push(items.map(item=>item.Id));
   }
   const beforeService=window.catalogRequests.length,service=await Data.allServiceTitles();
   return {windows,service:service.map(item=>item.Id),requests:window.catalogRequests,beforeService};
  });
  const expected=visible.map(item=>item.Id);
  const ordered=ids=>ids.length===expected.length&&ids.every((id,i)=>id===expected[i]);
  assert(ordered(result.windows.flat()),'VF-0470 Every successive visible window retains server order without repeats or omissions');
  assert.deepEqual(result.windows.map(ids=>ids.length),[500,500,500,500,250]);
  assert(ordered(result.service),'the service scan preserves the complete ordered catalog');
  const membership=result.requests.filter(read=>read.parent);
  assert.deepEqual(membership.map(read=>read.parent).sort(),['a','b','c'],'only confirmed visible parents supply membership');
  assert(result.requests.every(read=>read.user==='viewer'));
  const serviceOffsets=result.requests.slice(result.beforeService).map(read=>read.start);
  assert(serviceOffsets.length>1&&serviceOffsets[0]===0&&serviceOffsets.every((start,i)=>i===0||start>serviceOffsets[i-1]),
   'the service scan advances its native cursor across raw windows');
  return {windowLengths:result.windows.map(ids=>ids.length),services:result.service.length,serviceOffsets,membership};
 }},
 // proves: VF-0331
 {id:'VF-0331',name:'VF-0331 filtered rows stop when full, exhausted or capped',async run(page){
  const movie=Id=>({Id,Name:Id,Type:'Movie'});
  const visible=Array.from({length:72},(_,i)=>movie('row_'+i));
  const hidden=Array.from({length:600},(_,i)=>movie('secret_'+i));
  const [a,b,c]=[0,1,2].map(remainder=>visible.filter((_,i)=>i%3===remainder));
  const diagnostics=[];
  const capture=message=>{
   if(message.type()==='debug'&&message.text()==='[Velvetfin] visible item scan reached ten pages')diagnostics.push(message.text());
  };
  async function load(raw){
   await configurePagedItems(page,{a,b,c,secret:hidden},raw);
   return page.evaluate(async()=>{
    const items=await window.boundary.Data.items({IncludeItemTypes:'Movie',Recursive:true,SortBy:'DateCreated',SortOrder:'Descending',Limit:24});
    return {items:items.map(item=>item.Id),starts:window.catalogRequests.filter(read=>!read.parent).map(read=>read.start)};
   });
  }
  page.on('console',capture);
  try{
   const full=await load(hidden.slice(0,125).concat(visible));
   assert.deepEqual(full,{items:visible.slice(0,24).map(item=>item.Id),starts:[0,60,120]},'the row fills after two fully hidden windows');
   const exhausted=await load(hidden.slice(0,68).concat(visible.slice(0,2)));
   assert.deepEqual(exhausted,{items:visible.slice(0,2).map(item=>item.Id),starts:[0,60]},'a short server window ends the scan with both visible titles');
   assert.equal(diagnostics.length,0,'successful scans never report the cap');
   const capped=await load(hidden.concat(visible));
   assert.equal(capped.starts.length,10,'VF-0331 The scan must stop at exactly ten raw windows');
   assert.deepEqual(capped.starts,Array.from({length:10},(_,i)=>i*60));
   assert.deepEqual(capped.items,[],'the scan returns no hidden or unread titles');
   assert.equal(diagnostics.length,1,'the cap produces a single diagnostic');
   return {full,exhausted,capped,diagnostics};
  }finally{page.off('console',capture);}
 }},
 // proves: VF-0026
 {id:'VF-0026',name:'VF-0026 preference reloads wait for serialized saves to reach the native record',async run(page,origin){
  const route=url=>url.origin===origin&&url.pathname==='/DisplayPreferences/velvetfin';
  const initial={CustomPrefs:{theme:'on',motion:'on',nativeChoice:'retain'},ScrollDirection:'Horizontal'};
  let record=initial,release;
  const held=new Promise(resolve=>release=resolve),operations=[];
  const writes=[];
  async function preferences(requestRoute){
   const request=requestRoute.request(),url=new URL(request.url()),method=request.method();
   operations.push({method,viewer:url.searchParams.get('userId'),client:url.searchParams.get('client')});
   if(method==='POST'){
    const body=request.postDataJSON();
    writes.push(body);
    if(writes.length===1)await held;
    record=body;
   }
   await requestRoute.fulfill({json:method==='POST'?{}:record});
  }
  await page.route(route,preferences);
  try{
   await page.evaluate(async()=>{
    const {Prefs}=window.boundary,client=window.ApiClient;
    client.getUrl=(route,params)=>{const url=new URL(route,location.origin);url.search=new URLSearchParams(params);return url.href;};
    client.getJSON=async url=>(await fetch(url)).json();
    client.ajax=async options=>(await fetch(options.url,{method:options.type,headers:{'Content-Type':options.contentType},body:options.data})).json();
    await Prefs.load(true);
   });
   const firstPost=page.waitForRequest(request=>route(new URL(request.url()))&&request.method()==='POST',{timeout:5000});
   await page.evaluate(()=>{
    const {Prefs}=window.boundary;
    window.preferenceWrites=Promise.all([Prefs.save({motion:'off'}),Prefs.save({theme:'off'})]);
   });
   await firstPost;
   const pending=await page.evaluate(async()=>{
    const {Prefs}=window.boundary,loads=[];
    const ordinary=Prefs.load().then(values=>{loads.push('ordinary');return values;});
    const forced=Prefs.load(true).then(values=>{loads.push('fresh');return values;});
    window.preferenceLoads=Promise.all([ordinary,forced]);
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return loads;
   });
   assert.deepEqual(pending,[],'VF-0026 Cached and fresh preference loads wait for queued writes');
   assert.deepEqual(operations.map(row=>row.method),['GET','GET','POST'],'the held save blocks a competing read or write');
   release();
   const published=await page.evaluate(async()=>{
    const writes=await window.preferenceWrites,loads=await window.preferenceLoads;
    const choices=values=>[values.motion,values.theme];
    return {writes,loads:loads.map(choices),active:choices(window.boundary.Prefs.values)};
   });
   assert.deepEqual(published,{writes:[true,true],loads:[['off','off'],['off','off']],active:['off','off']});
   const first={...initial,CustomPrefs:{...initial.CustomPrefs,motion:'off'}};
   const second={...first,CustomPrefs:{...first.CustomPrefs,theme:'off'}};
   assert.deepEqual(writes,[first,second],'both writes preserve the other saved keys and the native record fields');
   assert(operations.every(row=>row.viewer==='viewer'&&row.client==='velvetfin'),'all requests belong to the current actor and record');
   return {published,operations};
  }finally{
   release();
   await page.evaluate(()=>Promise.allSettled([window.preferenceWrites,window.preferenceLoads]));
   await page.unroute(route,preferences);
  }
 }},
 // proves: VF-0027
 {id:'VF-0027',name:'VF-0027 changing Motion preserves explicit library choices when admin defaults later change',async run(page,origin){
  async function openPanel(record,defaultHidden){
   await page.goto(origin);
   await page.evaluate(async({record,defaultHidden})=>{
    const {CFG,Prefs,Customize}=window.boundary,client=window.ApiClient;
    const fixture=window.libraryPreferenceFixture={record,writes:[]};
    CFG.home=true;
    client.getUrl=(route,params)=>{const url=new URL(route,location.origin);url.search=new URLSearchParams(params);return url.href;};
    client.getJSON=async raw=>{
     const path=new URL(raw).pathname;
     if(path==='/DisplayPreferences/velvetfin')return structuredClone(fixture.record);
     if(path==='/Velvetfin/Settings')return {defaultHidden};
     return {Items:[{Id:'movies',Name:'Test Movies',CollectionType:'movies'},{Id:'shows',Name:'Test Shows',CollectionType:'tvshows'}]};
    };
    client.ajax=async options=>{
     fixture.record=JSON.parse(options.data);
     fixture.writes.push(fixture.record);
     return {};
    };
    await Prefs.load(true);
    await Customize.show();
   },{record,defaultHidden});
  }
  const results=[];
  for(const hidden of [[],['movies']]){
   const initial={CustomPrefs:{libsCustom:'1',libsHidden:hidden.join(','),motion:'on',theme:'on'}};
   await openPanel(initial,hidden);
   const panel=page.locator('.mqx-panel');
   const home=panel.locator('[aria-controls="mqx-sec-home"]');
   if(await home.getAttribute('aria-expanded')==='false')await home.click();
   const motion=panel.getByRole('switch',{name:'Motion',exact:true});
   assert.equal(await motion.getAttribute('aria-checked'),'true');
   await motion.click();
   await panel.locator('.mqx-done').click();
   await panel.waitFor({state:'detached',timeout:7000});
   const writes=await page.evaluate(()=>window.libraryPreferenceFixture.writes);
   assert.deepEqual(writes,[{CustomPrefs:{...initial.CustomPrefs,motion:'off'}}],
    'VF-0027 An unrelated Customize save leaves an explicit library choice intact');
   await openPanel(writes[0],['shows']);
   const libraries=panel.locator('[aria-controls="mqx-sec-libraries"]');
   if(await libraries.getAttribute('aria-expanded')==='false')await libraries.click();
   const movies=panel.getByRole('button',{name:'Test Movies',exact:true});
   const shows=panel.getByRole('button',{name:'Test Shows',exact:true});
   assert.equal(await movies.getAttribute('aria-pressed'),String(!hidden.includes('movies')));
   assert.equal(await shows.getAttribute('aria-pressed'),'true','the later admin default does not overwrite the explicit choice');
   results.push({saved:writes[0].CustomPrefs,movies:await movies.getAttribute('aria-pressed'),shows:await shows.getAttribute('aria-pressed')});
  }
  return {results};
 }},
 // proves: VF-0024
 {id:'VF-0024',name:'VF-0024 delivered previous-account live refreshes cannot write into the current Home cache',async run(page){
  const result=await page.evaluate(async()=>{
   const {Home,Data,Prefs}=window.boundary;
   const loaders={continue:'continueWatching',mylist:'myList',rewatch:'rewatch'};
   const calls=[],release={};
   let actor='first-viewer';
   ApiClient.getCurrentUserId=()=>actor;
   Prefs.rowsOn=()=>Object.keys(loaders);
   const openHome=()=>{
    const root=document.body.appendChild(document.createElement('div'));
    root.className='mqh-root';Home.root=root;
    Home.cache={actor:Data.scope(),rows:{}};
    return{root,cache:Home.cache};
   };
   for(const [key,method] of Object.entries(loaders)){
    Data[method]=()=>{
     calls.push([actor,key]);
     return actor==='first-viewer'?new Promise(resolve=>{release[key]=()=>resolve([{Id:'old-'+key}]);}):Promise.resolve([{Id:'current-'+key}]);
    };
   }
   const retired=openHome();Home.refreshLive();
   const oldReads=Object.values(retired.cache.livePending);
   actor='second-viewer';
   const current=openHome();Home.refreshLive();
   await Promise.all(Object.values(current.cache.livePending));
   const ids=cache=>Object.fromEntries(Object.entries(cache.rows).map(([key,items])=>[key,items.map(item=>item.Id)]));
   const before=ids(current.cache);
   for(const key of Object.keys(loaders).reverse())release[key]();
   await Promise.all(oldReads);
   return{calls,held:oldReads.length,before,after:ids(current.cache),retired:ids(retired.cache),oldRootConnected:retired.root.isConnected};
  });
  const keys=['continue','mylist','rewatch'];
  assert.equal(result.held,3);
  assert.deepEqual(result.calls,['first-viewer','second-viewer'].flatMap(actor=>keys.map(key=>[actor,key])));
  assert.equal(result.oldRootConnected,true,'the old native surface remains mounted during delivery');
  assert.deepEqual(result.before,Object.fromEntries(keys.map(key=>[key,['current-'+key]])));
  assert.deepEqual(result.after,result.before,'old account requests wrote into the current Home cache');
  assert.deepEqual(result.retired,{},'old account requests wrote after retirement');
  return result;
 }},
 // proves: VF-0474
 {id:'VF-0474',name:'VF-0474 paged feed verifies current visible membership and rejects obsolete reads',async run(page){
  const result=await page.evaluate(async()=>{
   const r=window.boundary,client=ApiClient,requests=[],gate=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return{promise,resolve}};
   const views=['secret','a','b'].map(Id=>({Id,Name:Id,CollectionType:'movies'}));
   const hiddenPrefix=Array.from({length:99},(_,index)=>'private'+index);
   const inventory=Array.from({length:4999},(_,index)=>'other'+index);
   const titles=[...hiddenPrefix,'shared','public','hidden'].map(Id=>({Id,Name:Id,Type:'Movie',DateCreated:'2020-01-01T00:00:00Z',UserData:{}}));
   let uid='viewer',server='server',membership,notify,held=null,failParent=null;
   client.getCurrentUserId=()=>uid;
   client.serverId=()=>server;
   client.getUrl=(p,params)=>{const u=new URL(p,location.origin);Object.entries(params||{}).forEach(([k,v])=>u.searchParams.set(k,v));return u.href};
   client.subscribe=(events,callback)=>{if(events.includes('LibraryChanged'))notify=callback;return()=>{}};
   client.getJSON=async function(value){
    const url=new URL(value),q=url.searchParams,path=url.pathname;
    requests.push({path,query:Object.fromEntries(q),actor:this.getCurrentUserId(),server:this.serverId(),client:this===client?'original':'replacement'});
    if(path==='/UserViews')return{Items:views};
    if(path==='/Velvetfin/Settings')return{defaultHidden:[]};
    if(path==='/DisplayPreferences/velvetfin')return{CustomPrefs:{libsCustom:'1',libsHidden:'secret'}};
    if(path!=='/Items')throw Error('unexpected membership fixture route: '+path);
    const parent=q.get('ParentId');
    if(q.has('Ids'))throw Error('fixture rejects combined Ids and ParentId membership inference');
    const rows=parent?membership[parent].map(Id=>({Id})):titles;
    const start=Number(q.get('StartIndex')||0),limit=Number(q.get('Limit')||rows.length);
    const response={Items:rows.slice(start,start+limit).map(item=>({...item})),TotalRecordCount:rows.length};
    if(parent&&parent===failParent)throw Error('visible membership unavailable');
    if(!parent&&start===100&&held){const active=held;held=null;active.entered.resolve();await active.release.promise;active.returned=true}
    return response;
   };
   const setup=async()=>{
    window.ApiClient=client;uid='viewer';server='server';failParent=null;
    r.Visibility.reset();membership={secret:['hidden','shared',...hiddenPrefix],a:['shared',...inventory,'public'],b:[]};
    r.Prefs.values=r.Prefs.blank();r.Prefs.values.libsHidden=['secret'];r.Prefs.unconfirmed=false;r.Prefs.loadedFor=uid;r.Prefs.loadedScope=r.Prefs.scope();
    r.PrivateSettings.loadedFor=uid;r.PrivateSettings.loadedScope=r.Prefs.scope();r.PrivateSettings.defaultHidden=[];
    r.Visibility.watchClient();await r.Visibility.ready();
   };
   const summary=result=>({ids:result.items.map(item=>item.Id),next:result.next,done:result.done});
   const params={IncludeItemTypes:'Movie',SortBy:'SortName'};
   const browse=(start,signal)=>r.Data.page(params,start,1,undefined,undefined,signal);
   const inventoryReads=()=>requests.filter(row=>row.query.ParentId&&row.query.Limit==='5000'&&row.query.EnableTotalRecordCount==='true');
   const inventoryPages=rows=>rows.map(row=>row.query.ParentId+':'+row.query.StartIndex).sort();
   const movePublicToHidden=()=>{membership.a[5000]='newentry';membership.secret.push('public')};
   try{
    await setup();
    const first=summary(await browse(0)),terminal=summary(await browse(first.next));
    const initialReads=inventoryPages(inventoryReads()),cache=r.Visibility.membershipCache;
    const cacheLifetime=cache.expires-cache.startedAt;
    movePublicToHidden();
    const cached=summary(await browse(first.next)),cachedReads=inventoryReads().length;
    notify();const notified=summary(await browse(first.next)),notifiedReads=inventoryPages(inventoryReads().slice(cachedReads));
    // A failed positive membership read must reject instead of publishing a partial page.
    notify();failParent='a';let unavailable;
    try{await browse(first.next);unavailable='published'}catch(error){unavailable=error.message}
    await setup();await browse(0);
    movePublicToHidden();
    const expiryReadsBefore=inventoryReads().length,nativeNow=Date.now;let expired;
    // Advance only the clock boundary; the production inventory/cache remains in use.
    try{Date.now=()=>nativeNow()+300001;expired=summary(await browse(first.next))}finally{Date.now=nativeNow}
    const expiryReads=inventoryPages(inventoryReads().slice(expiryReadsBefore));
    const obsolete={},successors={};
    for(const change of ['actor','client','server','hidden','notification','unknown','view']){
     await setup();await browse(0);
     const lifetime=new AbortController(),active={entered:gate(),release:gate(),returned:false};held=active;
     const pending=browse(first.next,lifetime.signal).then(summary,error=>({error:error.name}));
     await Promise.race([active.entered.promise,pending.then(result=>{
      throw Error(change+' terminal response settled before reaching the fixture: '+JSON.stringify(result));
     })]);
     if(change==='actor')uid='other';
     else if(change==='client')window.ApiClient={...client};
     else if(change==='server')server='other-server';
     else if(change==='hidden')r.Prefs.values.libsHidden=['a'];
     else if(change==='notification')notify();
     else if(change==='unknown')r.Visibility.unknown.add('*');
     else lifetime.abort();
     try{
      if(change==='view'){
       const page=summary(await browse(first.next,new AbortController().signal));
       successors.view={page,oldResponseReturned:active.returned};
      }
     }finally{active.release.resolve()}
     obsolete[change]=await pending;
     if(['actor','client','server','hidden'].includes(change)){
      if(change!=='hidden')movePublicToHidden();
      const start=inventoryReads().length,page=summary(await browse(first.next));
      const reads=inventoryReads().slice(start);
      successors[change]={page,inventory:inventoryPages(reads),owners:reads.map(row=>[row.actor,row.client,row.server])};
     }
    }
    return{first,terminal,cached,notified,initialReads,cachedReads,notifiedReads,cacheLifetime,unavailable,expired,expiryReads,obsolete,successors,requests};
   }finally{window.ApiClient=client;uid='viewer';server='server';r.Visibility.reset()}
  });
  const inventory=['a:0','a:5000','b:0'];
  const terminal={ids:['public'],next:102,done:true};
  const filteredTerminal={ids:[],next:102,done:true};
  assert.deepEqual(result.first,{ids:['shared'],next:100,done:false},'first window keeps the shared title and excludes hidden-only titles');
  assert.deepEqual(result.terminal,terminal,'terminal window keeps the title found on the visible parent’s second inventory page');
  assert.deepEqual(result.initialReads,inventory,'both visible parents are enumerated completely');
  assert.deepEqual(result.cached,terminal);assert.equal(result.cachedReads,inventory.length,'unchanged generation reuses membership until expiry');
  assert.equal(result.cacheLifetime,300000);assert.deepEqual(result.notified,filteredTerminal);assert.deepEqual(result.notifiedReads,inventory,'notification invalidates both visible inventories');
  assert.equal(result.unavailable,'visible membership unavailable');
  assert.deepEqual(result.expired,filteredTerminal);assert.deepEqual(result.expiryReads,inventory,'expiry refreshes membership after a missed notification');
  for(const [change,owner] of Object.entries({actor:['other','original','server'],client:['viewer','replacement','server'],server:['viewer','original','other-server']})){
   assert.deepEqual(result.obsolete[change],{ids:[],next:100,done:true},change+' discards its old terminal page');
   assert.deepEqual(result.successors[change],{page:filteredTerminal,inventory,owners:[owner,owner,owner]},change+' refreshes visible membership under the new owner');
  }
  for(const change of ['hidden','notification','unknown'])assert.deepEqual(result.obsolete[change],{error:'VisibilityChangedError'},change+' rejects an obsolete scan');
  assert.deepEqual(result.successors.hidden.page,{ids:['hidden'],next:102,done:true},'changed hidden libraries swap terminal visibility');
  assert.deepEqual(result.successors.hidden.inventory,['b:0','secret:0']);
  assert.deepEqual(result.obsolete.view,{error:'StaleSessionError'},'retired view cannot publish the held terminal page');
  assert.deepEqual(result.successors.view,{page:terminal,oldResponseReturned:false},'current view completes while retired transport is still pending');
  assert(result.requests.every(row=>!Object.hasOwn(row.query,'Ids')),'membership uses parent-only enumeration');
  return result;
 }},
 // proves: VF-0475
 {id:'VF-0475',name:'VF-0475 real pointer cancellation rejects delayed home hover',async run(page){
  await page.evaluate(()=>{
   const {Items,Pop,buildCard}=window.boundary;
   history.replaceState(null,'','#/home');
   document.body.innerHTML='<main class="mqh-root" style="position:relative;width:350px;height:750px"></main>'+
    '<div id="outside" style="position:fixed;right:0;top:0;width:24px;height:24px;z-index:2147483647"></div>'+
    '<a id="details-route" href="#/details?id=route-target" style="position:fixed;right:0;bottom:0">Details</a>';
   const root=document.querySelector('main');
   const items=new Map(),pending=new Map(),opened=[],moves=[],reads=[];
   for(const [index,id] of ['left','hopfrom','hopto','routehover','actorhover'].entries()){
    const item={Id:id,Name:id,Type:'Movie',Overview:'Loaded '+id,ImageTags:{},UserData:{IsFavorite:false,Played:false,PlaybackPositionTicks:0}};
    items.set(id,item);
    const card=buildCard(item,'landscape');
    card.style.cssText=`position:absolute;left:20px;top:${20+index*145}px;width:220px;height:140px`;
    root.append(card);
    Items.delete(id);
   }
   ApiClient.getItem=(actor,id)=>new Promise(resolve=>{
    reads.push({actor,id});
    pending.set(id,resolve);
   });
   const cardId=node=>node?.closest?.('.mqh-card')?.dataset.id??null;
   root.addEventListener('pointerout',event=>{
    const from=cardId(event.target),to=cardId(event.relatedTarget);
    if(from&&from!==to)moves.push({from,to,trusted:event.isTrusted});
   });
   new MutationObserver(records=>{
    for(const record of records)for(const node of record.addedNodes){
     if(node.matches?.('.mqh-pop'))opened.push(node.getAttribute('aria-label'));
    }
   }).observe(root,{childList:true});
   Pop.attach(root);
   window.hoverFixture={pending,moves,reads,
    snapshot(id){
     const pointer=Pop.pointer;
     const hit=pointer?cardId(document.elementFromPoint(pointer.x,pointer.y)):null;
     return{route:location.hash,pendingLookup:Pop.pendingLookup!==null,hit,connected:root.isConnected&&Pop.root===root,cached:Items.has(id),
      open:Pop.node?.getAttribute('aria-label')??null,opened:[...opened],pending:[...pending.keys()]};
    },
    async release(id){
     const resolve=pending.get(id);
     if(!resolve)throw Error('No pending metadata for '+id);
     pending.delete(id);
     resolve({...items.get(id)});
     await new Promise(done=>requestAnimationFrame(done));
     return this.snapshot(id);
    }
   };
  });
  const card=id=>page.locator(`.mqh-card[data-id="${id}"] .mqh-hit`);
  const preview=id=>page.locator(`.mqh-pop[aria-label="${id}"]`);
  const snapshot=id=>page.evaluate(id=>window.hoverFixture.snapshot(id),id);
  const release=id=>page.evaluate(id=>window.hoverFixture.release(id),id);
  const start=async id=>{
   await card(id).hover();
   await page.waitForFunction(id=>window.hoverFixture.pending.has(id),id,{timeout:5000});
   const state=await snapshot(id);
   assert.equal(state.hit,id);
   assert.equal(state.cached,false,id+' starts as a cache miss');
   assert.equal(state.open,null,id+' has no preview before the response');
   return state;
  };
  const leave=async()=>{
   await page.locator('#outside').hover();
   await page.locator('.mqh-pop').waitFor({state:'detached',timeout:5000});
  };

  await start('left');
  await leave();
  const left=await release('left');
  assert.equal(left.open,null);
  assert.equal(left.cached,false,'cancelled hover lookup aborts before caching');
  assert.deepEqual(left.opened,[]);
  await start('left');
  await release('left');
  await preview('left').waitFor({state:'visible',timeout:5000});
  await leave();

  await start('hopfrom');
  const hopped=await start('hopto');
  assert.deepEqual(hopped.pending,['hopfrom','hopto'],'both metadata responses remain pending through the card hop');
  const current=await release('hopto');
  assert.equal(current.open,'hopto','the current card opens from a real cache-miss request');
  const superseded=await release('hopfrom');
  assert.equal(superseded.open,'hopto','the obsolete response cannot replace the current card');
  assert.deepEqual(superseded.opened,['left','hopto']);
  await leave();

  const beforeRoute=await start('routehover');
  await page.locator('#details-route').focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(url=>url.hash==='#/details?id=route-target');
  const afterRoute=await snapshot('routehover');
  assert.equal(beforeRoute.route,'#/home');
  assert.equal(afterRoute.route,'#/details?id=route-target');
  assert.equal(afterRoute.pendingLookup,true,'route exit preserves the in-flight lookup handle until settlement');
  assert.equal(afterRoute.hit,'routehover','the pointer stays over the old card');
  assert.equal(afterRoute.connected,true,'the old surface remains mounted while the route changes');
  assert.deepEqual(afterRoute.pending,['routehover']);
  const route=await release('routehover');
  assert.equal(route.open,null,'the obsolete route cannot reopen its preview');
  assert.equal(route.cached,false,'the obsolete route aborts before caching');
  assert.deepEqual(route.opened,['left','hopto'],'the obsolete route never inserts even a transient preview');
  await page.goBack();
  await page.waitForURL(url=>url.hash==='#/home');

  await start('actorhover');
  await page.evaluate(()=>{ApiClient.getCurrentUserId=()=> 'other'});
  const actor=await release('actorhover');
  assert.equal(actor.open,null,'the previous actor cannot reopen its preview');
  assert.equal(actor.cached,false);
  assert.deepEqual(actor.opened,['left','hopto']);
  const input=await page.evaluate(()=>({moves:window.hoverFixture.moves,reads:window.hoverFixture.reads}));
  assert(input.moves.some(move=>move.from==='hopfrom'&&move.to==='hopto'&&move.trusted),'a trusted pointer event directly moved between the two cards');
  assert.deepEqual(input.reads,['left','left','hopfrom','hopto','routehover','actorhover'].map(id=>({actor:'viewer',id})));
  return{left,hopped,current,superseded,beforeRoute,afterRoute,route,actor,input};
 }},
 // proves: VF-0022, VF-0483
 {id:'VF-0022',behaviours:['VF-0022','VF-0483'],name:'VF-0022 new device keeps hidden-only titles out of Home, Browse and hover during preference recovery',async run(page,origin){
  await page.setViewportSize({width:1280,height:800});
  await page.goto(origin+'/startup/?visibilityRecovery=1#/home');
  await page.waitForFunction(()=>preferenceFixture.firstFailed&&preferenceFixture.retryPending&&preferenceFixture.settingsRead&&document.querySelector('.mqh-root'));
  const initial=await page.evaluate(()=>({origin:performance.timeOrigin,actor:ApiClient.getCurrentUserId(),
   views:startup.requests.filter(row=>row.path.endsWith('/UserViews'))}));
  assert.deepEqual(initial.views,[],'VF-0483 Home defers library views while preferences are pending');
  await page.evaluate(()=>{location.hash='/home?mq=latestMovies';});
  const browse=page.locator('.mqh-browse[data-browse="latestMovies"]');
  await browse.waitFor({state:'visible'});
  await page.mouse.move(620,340);
  const blocked=await page.evaluate(async()=>{
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   captureMedia(startupObserver.takeRecords());
   return{requestHeld:preferenceFixture.retryPending,reads:preferenceFixture.catalogReads,insertions:startup.insertions.slice()};
  });
  assert(blocked.requestHeld,'the recovery request is still held');
  const privateTitle='Featured test movie 3',privateId='first-viewer-movie-3';
  const hidden=entry=>entry.id===privateId||entry.preview===privateTitle;
  assert(!blocked.insertions.some(hidden),'no hidden-only title is inserted while saved preferences are unavailable');
  assert(!blocked.reads.some(row=>row.beforePreferences&&row.parent===null),'no media catalogue is read without the saved library policy');
  assert.equal(await page.locator('.mqh-pop:not(.is-leaving)').count(),0);
  await page.evaluate(()=>preferenceFixture.release());
  const publicCard='[data-id="first-viewer-movie"]';
  for(const surface of [browse,page.locator('.mqh-row[data-row="latestMovies"]')]){
   if(surface!==browse){
    await page.evaluate(()=>{location.hash='/home';});
    await browse.waitFor({state:'detached'});
   }
   const card=surface.locator(publicCard);
   await card.waitFor({state:'visible'});
   assert.equal(await surface.locator('[data-id="'+privateId+'"]').count(),0);
   await card.locator('.mqh-art').hover();
   const preview=page.locator('.mqh-pop:not(.is-leaving)[aria-label="Featured test movie 0"]');
   await preview.waitFor({state:'visible'});
   await page.mouse.move(5,5);
   await preview.waitFor({state:'hidden'});
  }
  const recovered=await page.evaluate(()=>{
   captureMedia(startupObserver.takeRecords());
   return{origin:performance.timeOrigin,actor:ApiClient.getCurrentUserId(),insertions:startup.insertions,requests:preferenceFixture.requests,
    views:startup.requests.filter(row=>row.path.endsWith('/UserViews'))};
  });
  assert(recovered.requests>=2);
  assert.equal(recovered.origin,initial.origin);
  assert.equal(recovered.actor,initial.actor);
  assert.deepEqual(recovered.views,[{viewer:initial.actor,requested:initial.actor,path:'/UserViews'}],
   'VF-0483 Home and Browse share one library views response scoped to the signed-in viewer');
  assert.equal(recovered.insertions.filter(entry=>entry.preview==='Featured test movie 0').length,2,'the permitted title opens a preview in both surfaces');
  assert(!recovered.insertions.some(hidden),'no transient hidden-only title or preview is published during recovery');
  return{initial,blocked,recovered};
 }},
 // proves: VF-0377
 {id:'VF-0377',name:'VF-0377 Featured and every enabled row recover automatically after two failed settings reads',async run(page,origin){
  await page.setViewportSize({width:1280,height:800});
  await page.evaluate(()=>localStorage.removeItem('velvetfin:prefs:server:server:first-viewer'));
  await page.goto(origin+'/startup/?settingsRecovery=1#/home');
  await page.waitForFunction(()=>settingsFixture.pending,null,{timeout:9000});
  const before=await page.evaluate(()=>{
   settingsFixture.root=document.querySelector('#indexPage .mqh-root');
   captureMedia(startupObserver.takeRecords());
   return {reads:settingsFixture.reads,failures:settingsFixture.failures,root:!!settingsFixture.root,
    origin:performance.timeOrigin,url:location.href,actor:ApiClient.getCurrentUserId(),insertions:startup.insertions.slice()};
  });
  assert.deepEqual({reads:before.reads,failures:before.failures,root:before.root,insertions:before.insertions},
   {reads:3,failures:2,root:true,insertions:[]});
  await page.evaluate(()=>settingsFixture.release());
  await page.waitForFunction(()=>{
   const root=settingsFixture.root;
   return settingsFixture.recovered&&root.isConnected&&root.querySelector('.mqh-slide[data-id]')&&
    ['continue','latestMovies'].every(key=>root.querySelector(`[data-row="${key}"] .mqh-card[data-id]`));
  },null,{timeout:6000}).catch(error=>{
   throw Error('VF-0377 Featured and all enabled rows must refill the original Home automatically',{cause:error});
  });
  const after=await page.evaluate(()=>{
   const root=document.querySelector('#indexPage .mqh-root');
   return {origin:performance.timeOrigin,url:location.href,actor:ApiClient.getCurrentUserId(),
    sameRoot:root===settingsFixture.root,reads:settingsFixture.reads,
    hero:[...root.querySelectorAll('.mqh-slide[data-id]')].map(slide=>slide.dataset.id).sort(),
    rows:Object.fromEntries([...root.querySelectorAll('section.mqh-row[data-row]')].map(row=>[row.dataset.row,
     [...row.querySelectorAll('.mqh-card[data-id]')].map(card=>card.dataset.id)])),
    failures:root.querySelectorAll('.mqh-load-error').length};
  });
  assert.deepEqual(after,{origin:before.origin,url:before.url,actor:before.actor,sameRoot:true,reads:3,
   hero:['first-viewer-movie','first-viewer-movie-1','first-viewer-movie-2'],rows:{continue:['first-viewer-movie-resume'],
    latestMovies:['first-viewer-movie','first-viewer-movie-1','first-viewer-movie-2']},failures:0});
  return {before,after};
 }},
 // proves: VF-0476
 {id:'VF-0476',name:'VF-0476 Home waits for a complete visible-library check before publishing catalog results',async run(page,origin){
  await page.setViewportSize({width:1280,height:800});
  await page.evaluate(()=>localStorage.removeItem('velvetfin:prefs:server:server:first-viewer'));
  await page.goto(origin+'/startup/?visibilityRecovery=1&holdVisibility=1#/home');
  await page.waitForFunction(()=>preferenceFixture.retryPending&&preferenceFixture.settingsRead,null,{timeout:7000});
  await page.evaluate(()=>preferenceFixture.release());
  await page.waitForFunction(()=>preferenceFixture.viewsStarted,null,{timeout:5000});
  const observe=()=>page.evaluate(async()=>{
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   captureMedia(startupObserver.takeRecords());
   return {reads:preferenceFixture.catalogReads.slice(),insertions:startup.insertions.slice()};
  });
  const viewsPending=await observe();
  assert.deepEqual(viewsPending.reads,[],'VF-0476 Home waits for the current library list before reading media');
  assert.deepEqual(viewsPending.insertions,[]);
  await page.evaluate(()=>preferenceFixture.releaseViews());
  await page.waitForFunction(()=>preferenceFixture.catalogReads.some(read=>read.membership&&read.parent==='visible-other')||
   startup.insertions.length>0,null,{timeout:5000});
  const membershipPending=await observe();
  assert.deepEqual(membershipPending.insertions,[],'VF-0476 Home keeps unverified catalog results out of the rendered page');
  assert(membershipPending.reads.some(read=>!read.membership)&&membershipPending.reads.some(read=>read.membership&&read.parent==='visible-other'));
  await page.evaluate(()=>preferenceFixture.releaseMembership());
  await page.waitForFunction(()=>preferenceFixture.incompleteMembership,null,{timeout:5000});
  const incomplete=await observe();
  assert.deepEqual(incomplete.insertions,[],'an incomplete membership response cannot authorize a title');
  await page.evaluate(()=>{preferenceFixture.allowMembership=true;window.Velvetfin.refresh();});
  const row=page.locator('.mqh-row[data-row="latestMovies"]');
  const ids=['visibility_movie_0','visibility_movie_1','visibility_movie_2'];
  for(const id of ids)await row.locator('[data-id="'+id+'"]').waitFor({state:'visible',timeout:7000});
  assert.deepEqual((await row.locator('.mqh-card[data-id]').evaluateAll(cards=>cards.map(card=>card.dataset.id))).sort(),ids);
  const completed=await observe();
  assert.deepEqual([...new Set(completed.reads.filter(read=>read.membership).map(read=>read.parent))].sort(),
   ['visible-alternate','visible-movies','visible-other'],'membership checks only confirmed visible libraries');
  assert(completed.insertions.every(entry=>ids.includes(entry.id)),'only visible titles reach Home');
  return {viewsPending,membershipPending,incomplete,completed};
 }},
 // proves: VF-0464
 {id:'VF-0464',name:'VF-0464 Home shares a known empty mixed library across feeds and rechecks it after Refresh',async run(page,origin){
  await page.setViewportSize({width:1280,height:800});
  await page.evaluate(()=>localStorage.removeItem('velvetfin:prefs:server:server:first-viewer'));
  await page.goto(origin+'/startup/?visibilityRecovery=1&emptyMixedLibrary=1#/home');
  await page.waitForFunction(()=>preferenceFixture.retryPending&&preferenceFixture.settingsRead,null,{timeout:7000});
  await page.evaluate(()=>preferenceFixture.release());
  const firstRow=page.locator('.mqh-row[data-row="latestMovies"]');
  const firstMovie=firstRow.locator('[data-id="first-viewer-movie"]');
  const addedMovie=firstRow.locator('[data-id="first-viewer-movie-4"]');
  const library=page.locator('.mqh-row[data-row="libraries"]').getByRole('button',{name:'Mixed Library',exact:true});
  await firstMovie.waitFor({state:'visible',timeout:7000});
  await page.locator('.mqh-slide.is-active').waitFor({state:'visible',timeout:7000});
  await library.waitFor({state:'visible',timeout:7000});
  const reads=()=>page.evaluate(()=>preferenceFixture.catalogReads.filter(read=>read.parent==='mixed-library'));
  const initial=await reads();
  assert.deepEqual(initial.map(read=>read.emptyProbe),[true],
   'VF-0464 Featured and Home rows share one exact empty count without extra mixed-library queries');
  assert.equal(initial[0].count,0);
  await page.evaluate(()=>{preferenceFixture.mixedHasTitle=true;window.Velvetfin.refresh();});
  await page.waitForFunction(()=>preferenceFixture.catalogReads.filter(read=>read.parent==='mixed-library').length>=2,null,{timeout:5000});
  await addedMovie.waitFor({state:'visible',timeout:7000});
  const refreshed=(await reads()).slice(initial.length);
  assert.equal(refreshed.filter(read=>read.emptyProbe).length,1,'Refresh invalidates the old empty count and coalesces the new probe');
  assert(refreshed.some(read=>!read.emptyProbe&&read.count===1),'an incomplete count leaves the ordinary typed query enabled');
  await library.waitFor({state:'visible',timeout:7000});
  assert.equal(await library.getAttribute('data-action'),'link','the mixed library retains its native link action');
  return {initial,refreshed};
 }}
];
module.exports={cases};
