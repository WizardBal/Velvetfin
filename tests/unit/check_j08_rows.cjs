'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {readOracle,seedHistory,seededDocument,snapshot,validateRows,verify}=require('../../plugin/tools/rig/e2e/j08-rows');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
const {Page}=require('../../plugin/tools/rig/e2e/playwright');
const oracle={order:['latestMovies','genres'],rows:{latestMovies:{pool:['a','b','c'],ids:['a','b','c'],count:3},'genre:Drama':{pool:['d','e'],count:2}}};
const row=(key,ids)=>`<section class="mqh-row" data-row="${key}">${ids.map(id=>`<div class="mqh-card" data-id="${id}"></div>`).join('')}</section>`;
test('J08 validates actual browser row content, order, grouped off state and stale roots',async()=>{
 process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');
 const browser=await chromium.launch({headless:true});try{
  const raw=await browser.newPage(),page={evaluate:fn=>raw.evaluate(fn)};
  const set=html=>raw.setContent(`<div id="indexPage"><div class="mqh-root">${html}</div></div>`);
  await set(row('latestMovies',['a','b','c'])+row('genre:Drama',['d','e']));
  assert.deepEqual(validateRows(await snapshot(page),oracle),[]);
  await set(row('latestMovies',['b','a','c'])+row('genre:Drama',['d','e']));
  assert.match(validateRows(await snapshot(page),oracle).join(' '),/order\/content/);
  await set(row('latestMovies',['a','b','wrong'])+row('genre:Drama',['d','e']));
  assert.match(validateRows(await snapshot(page),oracle).join(' '),/outside server pool/);
  await set(row('genre:Drama',['d','e'])+row('latestMovies',['a','b','c']));
  assert.match(validateRows(await snapshot(page),oracle).join(' '),/row order/);
  assert.match(validateRows(await snapshot(page),oracle,['genres']).join(' '),/disabled row present/);
  await raw.evaluate(()=>{const old=document.createElement('div');old.className='mqh-root';document.body.append(old);});
  assert.match(validateRows(await snapshot(page),oracle).join(' '),/stale root/);
 }finally{await browser.close();}
});

test('J08 ignores only the exact unpopulated native live-row anchors',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const raw=await browser.newPage(),page={evaluate:fn=>raw.evaluate(fn)};
  const order=['continue','mylist','rewatch','gems'],rows=Object.fromEntries(order.map(key=>[key,{pool:[],count:0}])),oracle={order,rows};
  const anchor=(key,{hidden='hidden',child='',extra=''}={})=>`<section class="mqh-row mqh-row--empty ${extra}" data-row="${key}" ${hidden}>${child}</section>`;
  const set=html=>raw.setContent(`<div id="indexPage"><div class="mqh-root"><div class="mqh-rows">${html}</div></div></div>`);
  await set(order.slice(0,3).map(key=>anchor(key)).join(''));
  const empty=await snapshot(page);
  assert.deepEqual(empty.rows,[]);
  assert.deepEqual(validateRows(empty,oracle),[]);
  const expected={order,rows:{...rows,continue:{pool:['expected'],count:1}}};
  assert.match(validateRows(empty,expected).join(' '),/expected row absent: continue/);
  for(const [markup,error] of [
   [anchor('continue',{hidden:''}),/below-minimum/],
   [anchor('continue',{child:'<i data-id="foreign" class="mqh-card"></i>'}),/outside server pool/],
   [anchor('continue',{extra:'mqh-load-error'}),/row failed to load/],
   [anchor('gems'),/below-minimum/],
   [anchor('mylist')+anchor('mylist'),/duplicate row/],
   ['<div>'+anchor('rewatch')+'</div>',/below-minimum/]
  ]){
   await set(markup);
   assert.match(validateRows(await snapshot(page),oracle).join(' '),error);
  }
 }finally{await browser.close();}
});

test('J08 rejects incorrect randomized members, thresholds, group order and ranked boundaries',()=>{
 const grouped={order:['decades','services'],rows:{'decade:1980':{pool:['a','b'],count:2},'decade:1990':{pool:['c','d'],count:2},'svc-netflix':{pool:['n1','n2','n3'],count:3,ranks:{n1:0,n2:1,n3:1}},'svc-hulu':{pool:[],count:0}},services:{style:'rows',groups:[{key:'netflix',items:['n1','n2','n3']}]}};
 const snap=rows=>({rootCount:1,activeRootCount:1,rows:rows.map(([key,ids])=>({key,ids}))});
 assert.deepEqual(validateRows(snap([['decade:1980',['a','b']],['decade:1990',['c','d']],['svc-netflix',['n1','n2','n3']]]),grouped),[]);
 assert.match(validateRows(snap([['decade:1990',['c','d']],['decade:1980',['a','x']],['svc-netflix',['n2','n1','n3']]]),grouped).join(' '),/chronological|outside server pool|ranked order/);
 assert.match(validateRows(snap([['decade:1980',['a']],['decade:1990',['c','d']],['svc-netflix',['n1','n2','n3']],['svc-hulu',[]]]),grouped).join(' '),/cardinality|below-minimum/);
});

test('J08 switch probe uses browser actions and rejects a switch that fails to persist',async()=>{
 const {toggle}=require('../../plugin/tools/rig/e2e/j08-rows');process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');const browser=await chromium.launch({headless:true});
 try{const raw=await browser.newPage();await raw.setContent('<button aria-controls="mqx-sec-feeds" aria-expanded="true">Feeds</button><div data-feed="gems"><button role="switch" aria-checked="true">Gems</button></div>');
  await raw.evaluate(()=>{window.saved='';document.querySelector('[role=switch]').addEventListener('click',event=>{const on=event.currentTarget.getAttribute('aria-checked')!=='true';event.currentTarget.setAttribute('aria-checked',String(on));window.saved=on?'':'gems';});});
  const page={raw},prefs=async()=>({CustomPrefs:{rowsOff:await raw.evaluate(()=>window.saved)}}),noop=async()=>{};
  assert.deepEqual(await toggle(page,{key:'gems',enabled:false,open:noop,close:noop,prefs}),['gems']);
  await raw.evaluate(()=>{document.querySelector('[role=switch]').replaceWith(document.querySelector('[role=switch]').cloneNode(true));});
  await assert.rejects(toggle(page,{key:'gems',enabled:true,open:noop,close:noop,prefs}),/switch did not reflect/);
 }finally{await browser.close();}
});

test('J08 oracle obtains hidden overlap and content pools from authenticated API inventories',async()=>{
 const calls=[];
 const shared={Id:'shared',Type:'Movie'},privateItem={Id:'private',Type:'Movie'},allowed={Id:'allowed',Type:'Movie'};
 const get=async route=>{const url=new URL(route,'http://fixture'),p=url.searchParams;calls.push(url.pathname);if(url.pathname==='/UserViews')return{Items:[{Id:'hidden',CollectionType:'movies'},{Id:'visible',CollectionType:'movies'}]};
  if(url.pathname==='/Genres'||url.pathname==='/UserItems/Resume'||url.pathname==='/Shows/NextUp'||url.pathname.includes('/Similar'))return{Items:[]};
  if(url.pathname==='/Items'){if(p.get('ParentId')==='hidden')return{Items:[privateItem,shared]};if(p.get('ParentId')==='visible')return{Items:[allowed,shared]};if(p.get('IncludeItemTypes')==='Series'||p.get('IncludeItemTypes')==='Episode'||p.get('Filters')==='IsPlayed')return{Items:[]};return{Items:[privateItem,shared,allowed]};}
  throw Error('unexpected independent API request '+route);
 };
 const completeGet=async route=>{const value=await get(route);return {...value,TotalRecordCount:value.Items.length};};
 const result=await readOracle({get:completeGet,userId:'actor',config:{Rows:'gems,libraries',ServiceStyle:'bar'},settings:{defaultHidden:['hidden']},prefs:{CustomPrefs:{}}});
 assert.deepEqual(result.hiddenIds,['private']);assert.deepEqual(result.rows.gems.pool,['shared','allowed']);assert(calls.includes('/UserViews')&&calls.filter(x=>x==='/Items').length>2);
});

test('M-5 J08 rejects reversed native media-added ranks while preserving the server sort token',async()=>{
 const shows=[
  {Id:'new-a',Type:'Series',DateLastMediaAdded:'2026-11-18T00:00:00Z'},
  {Id:'new-b',Type:'Series',DateLastMediaAdded:'2026-11-18T00:00:00Z'},
  {Id:'older',Type:'Series',DateLastMediaAdded:'2026-11-01T00:00:00Z'}
 ];
 const queries=[];
 const get=async route=>{
  const url=new URL(route,'http://fixture'),query=Object.fromEntries(url.searchParams);
  assert.equal(query.userId,'actor','the oracle keeps every request bound to the selected account');
  queries.push({route:url.pathname,query});
  let items=[];
  if(url.pathname==='/UserViews')items=[{Id:'visible',CollectionType:'tvshows'}];
  else if(url.pathname==='/Items'&&(query.ParentId==='visible'||
   query.IncludeItemTypes==='Series'&&query.SortBy==='DateLastContentAdded,SortName'))items=shows;
  return {Items:items,TotalRecordCount:items.length};
 };
 const expected=await readOracle({get,userId:'actor',config:{Rows:'latestShows',ServiceStyle:'off'},
  settings:{defaultHidden:[]},prefs:{CustomPrefs:{services:'off'}}});
 const state=ids=>({rootCount:1,activeRootCount:1,rows:[{key:'latestShows',ids}]});
 assert.match(validateRows(state(['older','new-a','new-b']),expected).join(' '),/incorrect ranked order/,
  'different native dates cannot collapse into one tie that admits an older-first row');
 assert.deepEqual(validateRows(state(['new-b','new-a','older']),expected),[],'true native date ties remain interchangeable');
 assert.deepEqual(expected.rows.latestShows.ranks,{newa:0,newb:0,older:1});
 const query=queries.find(entry=>entry.query.SortBy==='DateLastContentAdded,SortName').query;
 assert(query.Fields.split(',').includes('DateLastMediaAdded'));
 assert(!query.Fields.split(',').includes('DateLastContentAdded'));
});

test('J08 reload waits for the complete same-actor seeded genre index',async()=>{
 const envelope=Items=>({Items,TotalRecordCount:Items.length,StartIndex:0});
 const seed={genre:'Seeded genre',ids:Array.from({length:12},(_,i)=>'title'+i)};
 for(const mode of ['unmaterialized','delayed','absent','incomplete','wrong-count','uncovered','partial-then-incomplete','wrong-name','missing-id']){
  const progress={phases:[],metadata:seed},events=[];
  let reads=0,origin=1,materialized=false;
  const browser={evaluate:async fn=>String(fn).includes('timeOrigin:')?{timeOrigin:origin,userId:'actor'}:origin,
   raw:{reload:async()=>{events.push('reload');origin++;return {ok:()=>true};}},waitFor:async()=>{}};
  const get=async(route,signal)=>{
   const {pathname,searchParams:params}=new URL(route,'http://fixture');
   assert.equal(params.get('userId'),'actor');assert(signal instanceof AbortSignal);
   if(pathname==='/Genres/'+encodeURIComponent(seed.genre)){
    assert(!materialized,'the named genre is materialized once, outside the readiness polling loop');
    materialized=true;events.push('materialize');
    return {Name:mode==='wrong-name'?'Other genre':seed.genre,Id:mode==='missing-id'?'':'genre'};
   }
   if(pathname==='/UserViews')return envelope([{Id:'movies',CollectionType:'movies'},{Id:'hidden',CollectionType:'movies'},{Id:'music',CollectionType:'music'}]);
   assert.equal(params.get('ParentId'),'movies');
   assert.equal(params.get('IncludeItemTypes'),'Movie,Series');
   assert.equal(params.get('EnableTotalRecordCount'),'true');
   if(pathname==='/Genres'){
    reads++;events.push('genres');
    assert.equal(params.get('Fields'),'ItemCounts');assert.equal(params.get('Recursive'),'true');
    if(mode==='incomplete'||mode==='partial-then-incomplete'&&reads>1)return {...envelope([]),TotalRecordCount:1};
    if(mode==='absent'||mode==='unmaterialized'&&!materialized||mode==='delayed'&&reads===1)return envelope([]);
    return envelope([{Name:seed.genre,Id:'genre',ChildCount:mode==='wrong-count'?11:12}]);
   }
   assert.equal(pathname,'/Items');assert.equal(params.get('GenreIds'),'genre');
   events.push('items');
   return envelope((mode==='uncovered'||mode==='partial-then-incomplete'?seed.ids.slice(1):seed.ids).map(Id=>({Id})));
  };
  const run=seededDocument({page:browser,userId:'actor',credentials:async()=>({UserId:'actor'}),home:async()=>{},progress,
   genreIndex:{get,settings:{defaultHidden:['hidden']},prefs:{CustomPrefs:{}},timeout:100,interval:5}});
  if(mode==='delayed'||mode==='unmaterialized'){
   await run;
   assert.deepEqual(events,mode==='delayed'?['materialize','genres','genres','items','reload']:['materialize','genres','items','reload']);
   assert.equal(progress.phases.find(x=>x.phase==='seeded-genre-index-ready')?.seeded,12);
  }else{
   const errors={absent:/genre index.*timed out/,incomplete:/incomplete Genres/, 'wrong-count':/genre count/,uncovered:/genre index.*timed out/,'partial-then-incomplete':/incomplete Genres/,'wrong-name':/materialization.*name or identity/,'missing-id':/materialization.*name or identity/};
   await assert.rejects(run,errors[mode]);
   assert(!events.includes('reload'),mode);
  }
 }
});

test('J08 history independently verifies and restores a positive native Resume fixture',async()=>{
 const actor='history',titles=Array.from({length:13},(_,i)=>({Id:'title'+i,Type:'Movie',RunTimeTicks:10000000}));
 const other={Id:'other',Type:'Episode',SeriesId:'visible-series',RunTimeTicks:300000000};
 for(const mode of ['seed','reuse','absent','wrong-position','truncated','malformed']){
  const ready=mode==='reuse',resume=ready?other:titles.at(-1);
  const initial=new Map(titles.concat(other).map(item=>[item.Id,{Played:false,PlayCount:0,IsFavorite:false,PlaybackPositionTicks:item===other&&ready?60000000:0}]));
  const current=new Map(initial),writes=[],progress={phases:[]};
  const result=Items=>({Items});
  const get=async route=>{
   const {pathname,searchParams:p}=new URL(route,'http://fixture');
   if(pathname.startsWith('/Users/')){
    assert(pathname.startsWith('/Users/'+actor+'/Items/'));
    const id=pathname.split('/').at(-1),item=titles.concat(other).find(t=>t.Id===id);
    return {...item,UserData:current.get(id)};
   }
   assert.equal(p.get('userId'),actor);
   if(pathname==='/UserViews')return result([{Id:'movies',CollectionType:'movies'},{Id:'shows',CollectionType:'tvshows'},{Id:'hidden',CollectionType:'movies'}]);
   if(pathname==='/Items'){
    assert.notEqual(p.get('ParentId'),'hidden');
    return result(p.get('ParentId')==='movies'?titles:[{Id:other.SeriesId,Type:'Series'}]);
   }
   if(pathname.endsWith('/Similar'))return result(titles.slice(1,5));
   assert.equal(pathname,'/UserItems/Resume');assert.equal(p.get('MediaTypes'),'Video');assert.equal(p.get('Limit'),'40');
   assert.equal(p.get('ImageTypeLimit'),'1');assert.equal(p.get('EnableTotalRecordCount'),'false');
   if(mode==='malformed')return {Items:null};
   const state=current.get(resume.Id);
   const witness={...resume,UserData:state};
   if(mode==='absent'||!state.PlaybackPositionTicks)return result([{Id:'hidden-resume',Type:'Movie',RunTimeTicks:10000000,UserData:{Played:false,PlaybackPositionTicks:2000000}}]);
   if(mode==='truncated')return result(Array.from({length:24},(_,i)=>({Id:'unrelated'+i})).concat(witness));
   return result([witness]);
  };
  const mutate=async(method,route,body)=>{
   const {pathname,searchParams:p}=new URL(route,'http://fixture');
   assert.equal(p.get('userId'),actor);
   const id=pathname.split('/')[2];
   if(method==='DELETE'){
    assert.equal(pathname,'/UserPlayedItems/'+id);
    const {LastPlayedDate,...original}=current.get(id);
    current.set(id,original);return;
   }
   assert.equal(method,'POST');assert.equal(pathname,'/UserItems/'+id+'/UserData');
   writes.push({id,body});
   const next={...body};
   if(id===resume.Id&&mode==='wrong-position'&&next.PlaybackPositionTicks>0)next.PlaybackPositionTicks--;
   current.set(id,next);
  };
  const seeding=seedHistory({user:{UserId:actor},get,mutate,settings:{defaultHidden:['hidden']},prefs:{CustomPrefs:{}},progress});
  if(mode==='seed'||ready){
   const {evidence,restore}=await seeding;
   assert.equal(evidence.resume?.id,resume.Id);
   assert.equal(evidence.resume.rank,1);
   assert.equal(evidence.resume.positionTicks,ready?60000000:2000000);
   assert.equal(evidence.resume.seeded,!ready);
   assert.deepEqual(evidence.ids,titles.slice(0,6).map(item=>item.Id));
   assert.deepEqual(evidence.unwatched,titles.slice(6,12).map(item=>item.Id));
   assert.equal(writes.length,ready?12:13);
   assert(writes.slice(0,6).every(x=>x.body.Played&&x.body.IsFavorite&&x.body.PlaybackPositionTicks===0));
   assert(writes.slice(6,12).every(x=>x.body.Played===false&&x.body.PlaybackPositionTicks===0));
   await restore();
  }else await assert.rejects(seeding,mode==='malformed'?/invalid UserItems\/Resume/:mode==='wrong-position'?/Resume position did not persist/:/Resume fixture missing from native window/);
  assert.deepEqual(current,initial,mode);
  assert(progress.phases.some(row=>row.phase==='history-restore-complete'),mode);
 }
});

const tags={Id:'tag-only',Type:'Movie',Tags:[' NETFLIX  Original ','  Custom \t StUDIo  '],DateCreated:'2026-05-01T00:00:00.1Z',DateLastMediaAdded:'2020-01-01T00:00:00Z'};
const both={Id:'two-labels',Type:'Series',Studios:[{Name:'  Netflix '},{Name:'Invisible Service'}],Tags:['Prime Video'],DateCreated:'2026-05-01T00:00:00.1000000Z',DateLastMediaAdded:'2022-01-01T00:00:00Z'};
const old={Id:'old-netflix',Type:'Series',Studios:[{Name:'Netflix'}],DateCreated:'2025-01-01T00:00:00Z',DateLastMediaAdded:'2029-01-01T00:00:00Z'};
const hidden={Id:'hidden-only',Type:'Movie',Tags:['Netflix'],DateCreated:'2031-01-01T00:00:00Z'};
const hiddenGroup={Id:'hidden-group',Type:'Movie',Studios:[{Name:'HBO'}],Tags:['Invisible Service'],DateCreated:'2026-04-01T00:00:00Z'};
const other={Id:'untagged',Type:'Series',DateCreated:'2024-02-01T00:00:00Z'};
const customLast={Id:'custom-last',Type:'Movie',Tags:['PREFERRED'],DateCreated:'2024-01-01T00:00:00Z'};
const rest=Array.from({length:254},(_,i)=>({Id:'old'+i,Type:i%2?'Series':'Movie',Tags:['Netflix'],DateCreated:new Date(Date.UTC(2023,0,1)-i*86400000).toISOString()}));
const titles=[hidden,tags,both,hiddenGroup,old,other,customLast,...rest];
const serviceGroups=JSON.stringify({hidden:['hbo','custom-hidden'],custom:{'custom-alpha':{name:' A  Custom ',aliases:['custom studio']},'custom-last':{name:'Last',aliases:['preferred']},'custom-hidden':{name:'Hidden',aliases:['Invisible Service']},'invalid':{name:'Ignored',aliases:['Netflix']}},order:['custom-last','custom-last','custom-missing']});
const response=Items=>({Items,TotalRecordCount:Items.length});
async function model(style){
 const get=async route=>{
  const {pathname,searchParams:p}=new URL(route,'http://fixture');
  if(pathname==='/UserViews')return response([{Id:'visible',CollectionType:'mixed'},{Id:'hidden',CollectionType:'movies'}]);
  if(pathname!=='/Items')return response([]);
  if(p.get('ParentId')==='hidden')return response([hidden,tags]);
  if(p.get('ParentId')==='visible')return response(titles.filter(t=>t!==hidden));
  const sort=p.get('SortBy');
  if(sort==='DateCreated,SortName'&&p.get('IncludeItemTypes')==='Movie,Series'){
   assert.equal(p.get('SortOrder'),'Descending,Ascending');
   assert.equal(p.get('Fields'),'Studios,Tags,DateCreated');
   assert.equal(p.get('EnableTotalRecordCount'),'true');
   return response(titles);
  }
  if(sort==='DateLastContentAdded,SortName'&&p.get('IncludeItemTypes')==='Series')return response([old,both,other,...rest.filter(t=>t.Type==='Series')]);
  return response([]);
 };
 return readOracle({get,userId:'actor',settings:{defaultHidden:['hidden']},config:{Rows:'services',ServiceStyle:'bar'},prefs:{CustomPrefs:{services:style,serviceGroups}}});
}
test('J08 service oracle uses native title labels, independent group order and real preview caps',async()=>{
 const bar=await model('bar'),rows=await model('rows'),tiles=await model('tiles');
 assert.deepEqual(bar.services.groups.map(g=>[g.key,g.name]),[['netflix','Netflix'],['prime','Prime Video'],['custom-last','Last'],['custom-alpha','A Custom'],['networks','Other']]);
 assert.deepEqual(tiles.services.groups,bar.services.groups);
 const [netflix,prime,last,alpha,other]=bar.services.groups;
 assert.equal(netflix.items.length,257);
 assert.deepEqual(netflix.items.slice(0,3),['tag-only','two-labels','old-netflix']);
 assert.equal(netflix.ranks.tagonly,netflix.ranks.twolabels);
 assert(netflix.ranks.twolabels<netflix.ranks.oldnetflix);
 assert.deepEqual(prime.items,['two-labels']);assert.deepEqual(last.items,['custom-last']);assert.deepEqual(alpha.items,['tag-only']);assert.deepEqual(other.items,['untagged']);
 assert(!bar.rows.services.pool.includes('hidden-only')&&!bar.rows.services.pool.includes('hidden-group'));
 assert.equal(rows.rows['svc-netflix'].count,24);assert.equal(rows.rows['svc-prime'].count,1);
 assert.deepEqual(rows.services.groups,bar.services.groups);
 const expected=rows.services.groups.map(g=>({key:'svc-'+g.key,ids:g.items.slice(0,24)}));
 const state=rendered=>({rootCount:1,activeRootCount:1,rows:rendered});
 assert.deepEqual(validateRows(state(expected),rows),[]);
 assert.match(validateRows(state([{...expected[0],ids:netflix.items.slice(0,250)},...expected.slice(1)]),rows).join(' '),/incorrect cardinality/);
 assert.match(validateRows(state([{...expected[0],ids:netflix.items.slice(1,25)},...expected.slice(1)]),rows).join(' '),/missing higher ranked item/);
});



test('J08 requires complete ranked bar and tile previews after the native group action',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext(),raw=await context.newPage(),page=new Page(raw,context,[]);
  for(const [style,invalid] of [['bar',false],['tiles',false],['tiles',true]]){
   const oracle=await model(style);
   await raw.setContent(`<style>.mqh-root{width:600px;min-height:100px}</style><div id="indexPage"><div class="mqh-root"><div class="mqh-rows"><section class="mqh-row mqh-services--${style}" data-row="services"></section></div></div></div>`);
   await raw.evaluate(({style,groups,invalid})=>{
    const root=document.querySelector('.mqh-row'),panel=document.createElement('div');
    panel.className='mqh-svc-panel';panel.hidden=true;panel.id='services-panel';
    window.ApiClient={getCurrentUserId:()=> 'actor'};window.opened=[];
    for(const g of groups){
     const control=document.createElement('button');control.className=style==='bar'?'mqh-chip':'mqh-svc-tile';control.textContent=g.name;
     control.setAttribute('aria-expanded','false');control.setAttribute('aria-controls',panel.id);
     control.addEventListener('click',event=>{
      window.opened.push([g.key,event.isTrusted]);
      for(const button of root.querySelectorAll('button'))button.setAttribute('aria-expanded',String(button===control));
      panel.hidden=false;
      panel.replaceChildren(...g.items.slice(invalid&&g.key==='netflix'?1:0,invalid&&g.key==='netflix'?251:250).map(id=>{
       const card=document.createElement('article');card.className='mqh-card';card.dataset.id=id;return card;
      }));
     });
     root.append(control);
    }
    root.append(panel);
   },{style,groups:oracle.services.groups,invalid});
   const result=verify(page,oracle,[],{userId:'actor'});
   if(invalid)await assert.rejects(result,/service group cardinality\/rank boundary/);
   else {
    await result;
    assert.deepEqual(await raw.evaluate(()=>window.opened),oracle.services.groups.map(g=>[g.key,true]));
   }
  }
 }finally{await browser.close();}
});
