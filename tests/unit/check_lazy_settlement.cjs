'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {settle}=require('../../plugin/tools/rig/e2e/lazy-settlement');
const {handlers,runJ09Browse}=require('../../plugin/tools/rig/e2e/journeys-extra');
const {Page}=require('../../plugin/tools/rig/e2e/playwright');
process.env.PLAYWRIGHT_BROWSERS_PATH=path.resolve(__dirname,'../../.test-results/playwright-browsers');
const {chromium}=require('../../tools/test-deps/node_modules/playwright');
async function fixture(t,script=''){
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());const raw=await browser.newPage({viewport:{width:800,height:600}});
 await raw.setContent(`<style>body{margin:0}.mqh-root{width:100%;min-height:100px}.spacer{height:1800px}.mqh-skel{height:120px}</style><div id="indexPage"><div class="mqh-root"><div class="mqh-rows"><div class="spacer"></div><section class="mqh-row mqh-skel" data-row="recent"></section></div></div></div><script>window.actor='actor';window.ApiClient={getCurrentUserId:()=>window.actor};${script}</script>`);
 return {raw};
}
const prefs={CustomPrefs:{rowsOff:''}};
const options=(trace,extra={})=>({userId:'actor',readPrefs:async()=>prefs,expectedPrefs:prefs,trace,timeout:1500,...extra});
test('native viewport entry survives a real IntersectionObserver replacing the exact placeholder',async t=>{
 const page=await fixture(t,`new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){const row=document.createElement('section');row.className='mqh-row';row.dataset.row='recent';entry.target.replaceWith(row);}}).observe(document.querySelector('.mqh-skel'));`),trace=[];
 await settle(page,options(trace));assert(trace.some(x=>x.action==='native-scroll'&&x.entered&&x.key==='recent'));assert(trace.some(x=>x.action==='placeholder-resolved'&&x.key==='recent'));assert.equal(await page.raw.locator('.mqh-row:not(.mqh-skel)').count(),1);
});
test('a stuck skeleton cannot pass the bounded settlement',async t=>{const page=await fixture(t),trace=[];await assert.rejects(settle(page,options(trace,{timeout:450})),/deadline exceeded/);assert(trace.some(x=>x.action==='native-scroll'));});

test('T-PERF-3 revisiting a populated Home row catches a second network read',async t=>{
 const {verifyRowRevisit}=require('../../tools/real/probe-rows');
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const base='http://127.0.0.1:1/jellyfin/';
 for(const mode of ['only native session traffic','row metadata is fetched again','library changes during return'])await t.test(mode,async()=>{
  const page=await browser.newPage({viewport:{width:800,height:600}}),received=[],events=[];
  const refetch=mode==='row metadata is fetched again';
  try{
   await page.route(base+'**/*',async route=>{
    const name=new URL(route.request().url()).pathname;
    if(!name.endsWith('/web/')){
     received.push(name);
     if(mode==='library changes during return')events.push({at:performance.now()});
     await route.fulfill({status:204});return;
    }
    await route.fulfill({contentType:'text/html',body:`<!doctype html><style>section{height:150px}.spacer{height:1500px}</style>
    <div id="indexPage"><div id="homeTab"><main class="mqh-root">
    <section class="mqh-row" data-row="recent"><article class="mqh-card" data-id="a"></article></section>
    <div class="spacer"></div><section class="mqh-row" data-row="latestMovies"><article class="mqh-card" data-id="b"></article></section></main></div></div>
    <script>
    window.ApiClient={getCurrentUserId:()=> 'actor'};window.__rows={entered:{}};
    const observer=new IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries){
        if(!isIntersecting)continue;
        const key=target.dataset.row;
        if(!window.__rows.entered[key]){window.__rows.entered[key]=1;continue;}
        if(key!=='recent')continue;
        fetch('../Sessions/Capabilities',{method:'POST'});
        if(${refetch})fetch('../Velvetfin/HomeReads',{method:'POST'});
      }
    });
    document.querySelectorAll('[data-row]').forEach(row=>observer.observe(row));
    </script>`});
   });
   await page.goto(base+'web/');
   await page.waitForFunction(()=>window.__rows.entered.recent===1);
   await page.locator('[data-row=latestMovies]').scrollIntoViewIfNeeded();
   await page.waitForFunction(()=>window.__rows.entered.latestMovies===1);
   if(refetch)await assert.rejects(verifyRowRevisit(page,base,{events}),/Revisiting Home issued row data requests:.*HomeReads/);
   else if(mode==='library changes during return')await assert.rejects(verifyRowRevisit(page,base,{events}),/Native library changed during the return walk/);
   else {
    const result=await verifyRowRevisit(page,base,{events});
    assert.deepEqual(result.rows,[{row:'latestMovies',cards:1},{row:'recent',cards:1}]);
    assert.equal(result.requests,0);
    assert.equal(result.libraryRefresh.notices,0);
   }
   assert.deepEqual(received.sort(),['/jellyfin/Sessions/Capabilities',...(refetch?['/jellyfin/Velvetfin/HomeReads']:[])]);
  }finally{await page.close();}
 });
});

test('T-PERF-3 the return walk waits out each native refresh within one deadline',async()=>{
 const {waitForLibraryRefresh}=require('../../tools/real/probe-rows');
 let now=5000;
 const events=[{at:0}],waits=[];
 const sleep=async ms=>{
  waits.push(ms);
  if(waits.length===1)events.push({at:now+3000});
  now+=ms;
 };
 assert.deepEqual(await waitForLibraryRefresh(events,sleep,()=>now),{notices:2,waitedMs:15000});
 assert.deepEqual(waits,[7000,8000]);
 assert.deepEqual(await waitForLibraryRefresh([],()=>assert.fail('no library change to wait for'),()=>now),{notices:0,waitedMs:0});
 const burst=[{at:now}];
 await assert.rejects(waitForLibraryRefresh(burst,async ms=>{
  now+=ms;burst.push({at:now});
 },()=>now),/Native library changes did not settle/);
});

test('T-PERF-3 initial row budgets count native HTTP transports and require each source',()=>{
 const {initialRowSources,verifyInitialRowReads}=require('../../tools/real/probe-rows');
 const base=new URL('http://127.0.0.1:1/jellyfin/');
 const source=(route,method,body)=>initialRowSources({url:()=>new URL(route,base).href,method:()=>method,postData:()=>body},base);
 const resume={operation:'UserItems/Resume',parameters:{Limit:'40',MediaTypes:'Video'}};
 const next={operation:'Shows/NextUp',parameters:{Limit:'40',EnableResumable:'false',EnableRewatching:'false',NextUpDateCutoff:'2026-01-01T00:00:00.000Z'}};
 const latest={operation:'Items',parameters:{IncludeItemTypes:'Movie',Recursive:'true',SortBy:'DateCreated,SortName',SortOrder:'Descending'}};
 const shows={operation:'Items',parameters:{...latest.parameters,IncludeItemTypes:'Series',SortBy:'DateLastContentAdded,SortName'}};
 const post=(...queries)=>source('Velvetfin/HomeReads','POST',JSON.stringify(queries));
 const get=({operation,parameters})=>source(operation+'?'+new URLSearchParams(parameters),'GET');
 const rows=['continue','latestMovies','latestShows'].map(row=>({row,cards:1}));
 const expected=[{row:'continue',requests:1,sources:['resume','next-up']},
  {row:'latestMovies',requests:1,sources:['latest-movies']},{row:'latestShows',requests:1,sources:['latest-shows']}];
 const batch=post(resume,next,latest,shows);
 assert.deepEqual(verifyInitialRowReads([batch],rows),expected,'one batch may serve several rows and both playback sources');
 assert.deepEqual(verifyInitialRowReads([get(resume),get(next),get(latest),get(shows)],rows),
  [{...expected[0],requests:2},...expected.slice(1)],'separate native reads each count as one transport');
 assert.throws(()=>verifyInitialRowReads([batch,get(resume),get(next)],rows),/continue used 3 initial data requests/);
 assert.throws(()=>verifyInitialRowReads([post(resume,latest,shows)],rows),/continue missed its next-up data request/);
 assert.throws(()=>verifyInitialRowReads([batch,source('Velvetfin/HomeReads','POST','{}')],rows),/malformed HomeReads batch/);
 assert.deepEqual(source('/Velvetfin/HomeReads','POST',JSON.stringify([resume])),[],'the same API path at a different web base is foreign');
 assert.deepEqual(source('http://127.0.0.1:2/jellyfin/Velvetfin/HomeReads','POST',JSON.stringify([resume])),[],'a different origin is foreign');
 assert.deepEqual(get({...next,parameters:{...next.parameters,SeriesId:'preview'}}),[],'a series preview is not Continue Watching');
});

test('T-PERF-3 a rendered row requires a request budget even when the other rows pass', () => {
 const {verifyInitialRowReads}=require('../../tools/real/probe-rows');
 assert.throws(() => verifyInitialRowReads([['latest-movies']], [{row:'latestMovies'}, {row:'spotlight'}]),
  /spotlight has no initial request mapping/);
});

test('T-PERF-3 initial request budgets keep all four title-query signatures distinct',()=>{
 const {initialRowSources,verifyInitialRowReads}=require('../../tools/real/probe-rows');
 const base=new URL('http://127.0.0.1:1/jellyfin/');
 const items={Recursive:'true',IncludeItemTypes:'Movie,Series'};
 const mylist={...items,SortBy:'DateCreated',SortOrder:'Descending',IsFavorite:'true'};
 const rewatch={...items,SortBy:'DatePlayed',SortOrder:'Descending',Filters:'IsPlayed'};
 const gems={...items,SortBy:'Random',IsPlayed:'false',MinCommunityRating:'7.5'};
 const decade={...items,SortBy:'Random',MinCommunityRating:'6',Years:'2010,2011,2012,2013,2014,2015,2016,2017,2018,2019'};
 const batch=(...queries)=>initialRowSources({url:()=>new URL('Velvetfin/HomeReads',base).href,method:()=> 'POST',
  postData:()=>JSON.stringify(queries.map(parameters=>({operation:'Items',parameters})))},base);
 const rows=['mylist','rewatch','gems','decade:2010'].map(row=>({row,cards:3}));
 const expected=rows.map(({row})=>({row,requests:1,sources:[row]}));
 const charged=batch(mylist,rewatch,gems,decade);
 assert.deepEqual(verifyInitialRowReads([charged],rows),expected,'a single transport serves one load per rendered row');
 const similar=batch({...mylist,SortBy:'Random'},{...rewatch,EnableImages:'false',Fields:'Genres'},
  {...gems,MinCommunityRating:'6'},{...decade,Years:decade.Years.replace('2017','2027')});
 assert.deepEqual(similar,['genre-history'],'genre ranking is shared discovery and neither other query belongs to a measured row');
 assert.throws(()=>verifyInitialRowReads([charged,batch(decade),batch(decade)],rows),/decade:2010 used 3 initial data requests/);
 assert.throws(()=>verifyInitialRowReads([batch(mylist,gems,decade),similar],rows),/rewatch missed its rewatch data request/);
});

test('T-PERF-3 the Services layouts count the shared catalog once per native window',()=>{
 const {initialRowSources,verifyInitialRowReads}=require('../../tools/real/probe-rows');
 const base=new URL('http://127.0.0.1:1/jellyfin/');
 const page=(offset,fields='Studios,Tags,DateCreated')=>initialRowSources({method:()=> 'GET',url:()=>
  new URL('Items?'+new URLSearchParams({Recursive:'true',IncludeItemTypes:'Movie,Series',Fields:fields,
   SortBy:'DateCreated,SortName',SortOrder:'Descending,Ascending',StartIndex:offset,Limit:1000}),base).href},base);
 const transports=[page(0),page(1000),page(0,'DateCreated')];
 for(const row of ['services','svc-netflix']){
  assert.deepEqual(verifyInitialRowReads(transports,[{row}]),[{row,requests:2,sources:['services-catalog']}]);
  assert.throws(()=>verifyInitialRowReads([...transports,page(2000)],[{row}]),/used 3 initial data requests/);
 }
});

test('T-PERF-3 measures Libraries and Because you watched using the signed-in account',()=>{
 const {initialRowSources,verifyInitialRowReads}=require('../../tools/real/probe-rows');
 const base=new URL('http://127.0.0.1:1/jellyfin/');
 const actor='11aa11aa-22bb-33cc-44dd-55ee55ee55ee';
 const item='22bb22bb33cc44dd55ee66ff66ff66ff';
 const history={operation:'Items',parameters:{Recursive:'true',IncludeItemTypes:'Movie,Episode',SortBy:'DatePlayed',
  SortOrder:'Descending',Filters:'IsPlayed',Fields:'SeriesName'}};
 const source=(route,method='GET',body)=>initialRowSources({method:()=>method,url:()=>new URL(route,base).href,postData:()=>body},base,actor);
 const viewBatch=source('Velvetfin/HomeReads','POST',JSON.stringify([{operation:'UserViews',parameters:{}},history]));
 const nativeViews=source('UserViews?userId='+actor);
 const similar=source('Items/'+item+'/Similar?Limit=36&userId='+actor.replaceAll('-',''));
 const rows=[{row:'libraries'},{row:'because'}];
 assert.deepEqual(verifyInitialRowReads([viewBatch,nativeViews,similar],rows),[
  {row:'libraries',requests:2,sources:['library-views']},
  {row:'because',requests:2,sources:['because-history','because-similar']}
 ]);
 const foreign=source('Items/'+item+'/Similar?Limit=36&userId=another-viewer');
 const preview=source('Items/'+item+'/Similar?Limit=16&userId='+actor);
 assert.throws(()=>verifyInitialRowReads([viewBatch,foreign,preview],rows),/because missed its because-similar data request/);
 const wrongView=source('Velvetfin/HomeReads','POST',JSON.stringify([{operation:'UserViews',parameters:{userId:actor}}]));
 assert.deepEqual(wrongView,[],'the batch must use its authenticated context');
 assert.throws(()=>verifyInitialRowReads([viewBatch,nativeViews,nativeViews,similar],rows),/libraries used 3 initial data requests/);
});

test('T-PERF-3 Libraries can read its next generation once after a native notice and a rendered first row',()=>{
 const {libraryRefreshReads,verifyInitialRowReads}=require('../../tools/real/probe-rows');
 const native=t=>({t,path:'/jellyfin/UserViews',rowReads:['library-views']});
 const batch=t=>({t,path:'/jellyfin/Velvetfin/HomeReads',rowReads:['library-views']});
 const initial=[native(412),batch(934)], refresh=batch(1347), firstRendered=1080, notice=1335;
 const verify=(calls,notices,rendered)=>{
  const refreshes=libraryRefreshReads(calls,notices,rendered);
  const sources=calls.map(call=>refreshes.has(call)?[]:call.rowReads);
  return verifyInitialRowReads(sources,[{row:'libraries'}]);
 };
 assert.deepEqual(verify([...initial,refresh],[notice],firstRendered),[
  {row:'libraries',requests:2,sources:['library-views']}
 ]);
 assert.throws(()=>verify([...initial,refresh],[],firstRendered),/libraries used 3 initial data requests/);
 assert.throws(()=>verify([...initial,refresh],[notice],notice),/libraries used 3 initial data requests/);
 assert.throws(()=>verify([...initial,refresh],[notice],NaN),/libraries used 3 initial data requests/);
 assert.throws(()=>verify([...initial,native(1347)],[notice],firstRendered),/libraries used 3 initial data requests/);
 assert.throws(()=>verify([...initial,refresh,batch(1500)],[notice],firstRendered),/libraries used 4 initial data requests/);
 assert.throws(()=>verify([...initial,batch(1250),refresh],[notice],firstRendered),/libraries used 3 initial data requests/);
});

test('T-PERF-3 Released This Year binds its series lookup to the native episode response',async()=>{
 const {initialRowSources,observeInitialRowResponses,verifyInitialRowReads}=require('../../tools/real/probe-rows');
 const base=new URL('http://127.0.0.1:1/jellyfin/'), actor='11111111222233334444555555555555';
 const first='22222222333344445555666666666666', second='33333333444455556666777777777777';
 const range={Recursive:'true',SortBy:'PremiereDate',SortOrder:'Descending',
  MinPremiereDate:'2026-01-01T00:00:00Z',MaxPremiereDate:'2026-11-21T23:59:59Z'};
 const movie={operation:'Items',parameters:{...range,IncludeItemTypes:'Movie',Limit:24}};
 const episode={operation:'Items',parameters:{...range,IncludeItemTypes:'Episode',Limit:200,
  Fields:'SeriesId,PremiereDate',EnableImages:false,EnableUserData:false}};
 const follow=(ids,userId=actor)=>({method:()=> 'GET',url:()=> new URL('Items?'+new URLSearchParams({Ids:ids,userId}),base).href});
 const scan=(queries)=>({method:()=> 'POST',url:()=>new URL('Velvetfin/HomeReads',base).href,postData:()=>JSON.stringify(queries)});
 const row=[{row:'recent'}];
 const episodeItem=(SeriesId,PremiereDate='2026-11-19T00:00:00Z')=>({SeriesId,PremiereDate});
 const slot=(Items,status=200)=>({status,body:{Items}});
 const reads=observeInitialRowResponses();
 const classify=request=>initialRowSources(request,base,actor,reads.request);
 const request=scan([movie,episode]);
 const firstRead=classify(request);
 reads.response({status:()=>200,request:()=>request,json:async()=>[
  slot([episodeItem('wrong-slot')]),slot([episodeItem(first),episodeItem(first),episodeItem('old','2025-01-01T00:00:00Z'),episodeItem(second)])
 ]});
 const pages=await reads.completed(), hydration=classify(follow(first+','+second));
 assert.deepEqual(verifyInitialRowReads([firstRead,hydration],row,pages),[
  {row:'recent',requests:2,sources:['release-movies','release-episodes','release-series']}
 ]);
 assert.throws(()=>verifyInitialRowReads([firstRead,classify(follow(second+','+first)),classify(follow(first+','+second,'other'))],row,pages),
  /recent missed its release-series data request/);
 assert.throws(()=>verifyInitialRowReads([hydration,firstRead],row,pages),/recent missed its release-series data request/);
 assert.throws(()=>verifyInitialRowReads([firstRead,hydration,hydration],row,pages),/recent used 3 initial data requests/);
 const views=['library-views'];
 let failedReport;
 assert.throws(()=>verifyInitialRowReads([views,views,views,firstRead,hydration],[{row:'libraries'},...row],{
  ...pages,report(evidence,failed){failedReport={evidence,failed};}
 }),/libraries used 3 initial data requests/);
 assert.equal(failedReport.failed,true);
 assert.deepEqual(failedReport.evidence.map(({row,requests})=>({row,requests})),[
  {row:'libraries',requests:3},{row:'recent',requests:2}
 ]);
 const secondRequest=scan([episode]);
 const episodeOnly=classify(secondRequest);
 reads.response({status:()=>200,request:()=>secondRequest,json:async()=>[slot([],403)]});
 const failedPages=await reads.completed();
 assert.throws(()=>verifyInitialRowReads([firstRead,episodeOnly,hydration],row,failedPages),/lacks a successful native episode response/);
});

test('T-PERF-3 genre rows count physical item requests after shared native discovery',async()=>{
 const {initialRowSources,observeInitialRowResponses,verifyInitialRowReads}=require('../../tools/real/probe-rows');
 const base=new URL('http://127.0.0.1:1/jellyfin/'), actor='11111111222233334444555555555555';
 const drama='22222222333344445555666666666666', comedy='33333333444455556666777777777777';
 const reads=observeInitialRowResponses(), classify=request=>initialRowSources(request,base,actor,reads.request);
 const items={IncludeItemTypes:'Movie,Series',Recursive:true};
 const discovery=(ParentId,userId=actor)=>({method:()=> 'GET',url:()=>new URL('Genres?'+new URLSearchParams({
  ...items,ParentId,userId,Fields:'ItemCounts',SortBy:'SortName'
 }),base).href});
 const respond=(request,Items,TotalRecordCount=Items.length)=>reads.response({request:()=>request,status:()=>200,
  json:async()=>({TotalRecordCount,Items})});
 const batch=(...queries)=>classify({method:()=> 'POST',url:()=>new URL('Velvetfin/HomeReads',base).href,
  postData:()=> JSON.stringify(queries.map(parameters=>({operation:'Items',parameters})))});
 const history={...items,SortBy:'DatePlayed',SortOrder:'Descending',Filters:'IsPlayed',EnableImages:false,Fields:'Genres'};
 const genre=GenreIds=>({...items,GenreIds,SortBy:'Random'});
 const row=[{row:'genre:Drama'},{row:'genre:Comedy'}];
 const movies=discovery('movies'), shows=discovery('shows'), foreign=discovery('movies','another-viewer');
 const discover=[classify(movies),classify(shows),classify(foreign),batch(history)];
 respond(movies,[{Name:'Drama',Id:drama}]);
 respond(shows,[{Name:'Drama',Id:drama},{Name:'Comedy',Id:comedy}]);
 respond(foreign,[{Name:'Drama',Id:comedy}]);
 const pages=await reads.completed(), cards=batch(genre(drama),genre(comedy),genre(drama));
 assert.deepEqual(discover,[['genre-list'],['genre-list'],[],['genre-history']]);
 assert.deepEqual(verifyInitialRowReads([...discover,cards],row,pages),row.map(({row})=>({row,requests:1,sources:['genre-items']})));
 assert.throws(()=>verifyInitialRowReads([...discover,batch(genre(drama))],row,pages),/genre:Comedy missed its genre-items/);
 assert.throws(()=>verifyInitialRowReads([...discover,cards,batch(genre(drama)),batch(genre(drama))],row,pages),/genre:Drama used 3 initial data requests/);
 respond(shows,[{Name:'Drama',Id:comedy},{Name:'Comedy',Id:comedy}]);
 const ambiguous=await reads.completed();
 assert.throws(()=>verifyInitialRowReads([...discover,cards],row,ambiguous),/genre:Drama lacks an unambiguous native genre ID/);
 respond(shows,[{Name:'Comedy',Id:comedy}],3);
 const incomplete=await reads.completed();
 assert.throws(()=>verifyInitialRowReads([...discover,cards],row,incomplete),/genre:Drama lacks an unambiguous native genre ID/);
});

test('replacement home, stale root and actor change remain failures',async t=>{
 for(const mode of ['root','stale','actor'])await t.test(mode,async st=>{
  const setup={root:`const scroll=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(...args){scroll.apply(this,args);setInterval(()=>{const old=document.querySelector('.mqh-root');old.replaceWith(old.cloneNode(true));},30);};`,stale:`document.body.insertAdjacentHTML('beforeend','<div class="mqh-root"></div>');`,actor:`const scroll=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(...args){scroll.apply(this,args);setTimeout(()=>window.actor='other',30);};`}[mode];
  const page=await fixture(st,setup),trace=[];await assert.rejects(settle(page,options(trace,{timeout:800})),mode==='stale'?/stale or duplicate/:/document\/root\/rows\/actor changed/);assert(trace.some(x=>x.action==='failure'));
 });
});
test('J08 post-scroll preference mismatch records both server snapshots and fails',async t=>{
 const page=await fixture(t),trace=[],expectedPrefs={CustomPrefs:{services:'bar',rowsOff:'continue'}};let reads=0;
 const actualPrefs={services:'bar',rowsOff:'continue',unexpected:'changed'};
 await assert.rejects(settle(page,options(trace,{phase:'J08 continue off',expectedPrefs,readPrefs:async()=>({CustomPrefs:++reads===1?expectedPrefs.CustomPrefs:actualPrefs})})),/J08 continue off: saved preferences changed/);
 const mismatch=trace.find(x=>x.action==='preference-mismatch');assert(trace.some(x=>x.action==='native-scroll'));assert.deepEqual(mismatch.expectedPrefs,expectedPrefs.CustomPrefs);assert.deepEqual(mismatch.actualPrefs,actualPrefs);assert(trace.some(x=>x.action==='failure'));
});
test('preference key order is immaterial but additions, removals and value changes fail at the initial check',async t=>{
 const expectedPrefs={CustomPrefs:{services:'bar',rowsOff:'continue'}};
 await t.test('reordered keys settle',async st=>{const page=await fixture(st,`new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting)entry.target.remove();}).observe(document.querySelector('.mqh-skel'));`);await settle(page,options([],{expectedPrefs,readPrefs:async()=>({CustomPrefs:{rowsOff:'continue',services:'bar'}})}));});
 for(const [name,actualPrefs] of Object.entries({added:{services:'bar',rowsOff:'continue',extra:'x'},removed:{services:'bar'},changed:{services:'rows',rowsOff:'continue'}}))for(const when of ['initial'])await t.test(name+' '+when,async st=>{
  const page=await fixture(st),trace=[];
  await assert.rejects(settle(page,options(trace,{expectedPrefs,readPrefs:async()=>({CustomPrefs:actualPrefs})})),/saved preferences changed/);
  const mismatch=trace.find(x=>x.action==='preference-mismatch');assert.deepEqual(mismatch.expectedPrefs,expectedPrefs.CustomPrefs);assert.deepEqual(mismatch.actualPrefs,actualPrefs);assert.equal(trace.some(x=>x.action==='native-scroll'),false);
 });
});

test('initial rows readiness waits within the original deadline and retains ownership',async t=>{
 for(const mode of ['ready','missing','duplicate','actor','preferences'])await t.test(mode,async st=>{
  const page=await fixture(st),trace=[];
  await page.raw.evaluate(()=>document.querySelector('.mqh-rows').remove());
  let armed=false;
  const opts=options(trace,{timeout:1200,readPrefs:async()=>{
   if(!armed){armed=true;assert(trace.some(x=>x.action==='capture'));await page.raw.evaluate(mode=>{
    const root=document.querySelector('.mqh-root');
    setTimeout(()=>{
     if(mode==='actor')window.actor='other';
     if(mode==='preferences')window.changedPrefs=true;
     if(mode==='ready'){
      root.insertAdjacentHTML('beforeend','<div class="mqh-rows"><div class="spacer"></div><section class="mqh-row mqh-skel" data-row="recent"></section></div>');
      new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting)entry.target.remove();}).observe(root.querySelector('.mqh-skel'));
     }
     if(mode==='duplicate')root.insertAdjacentHTML('beforeend','<div class="mqh-rows"></div><div class="mqh-rows"></div>');
    },120);
   },mode);}
   return {CustomPrefs:{rowsOff:await page.raw.evaluate(()=>window.changedPrefs?'gems':'')}};
  }});
  if(mode==='ready'){await settle(page,opts);assert(trace.some(x=>x.action==='native-scroll'&&x.key==='recent'));assert(trace.some(x=>x.action==='settled'));}
  else {const pattern=mode==='missing'?/deadline exceeded/:mode==='duplicate'?/missing or ambiguous/:mode==='preferences'?/saved preferences changed/:/document\/root\/rows\/actor changed/;await assert.rejects(settle(page,opts),pattern);assert(trace.some(x=>x.action==='failure'));}
 });
});

async function seedBrowseHome(raw,wrongRoute){
 await raw.evaluate(wrongRoute=>{
  if(window.fixtureHome)return;
  const root=document.querySelector('.mqh-root'),rows=root.querySelector('.mqh-rows');
  window.ApiClient={getCurrentUserId:()=> 'actor'};
  window.fixtureHome={clicks:[],reads:[]};
  localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{UserId:'actor',AccessToken:'fixture-token'}]}));
  function mountRow(placeholder,key,id,title){
   const row=document.createElement('section');row.className='mqh-row';row.dataset.row=key;
   row.innerHTML=`<article class="mqh-card" data-id="${id}"></article><button class="mqh-more" aria-label="See all: ${title}">See all</button>`;
   row.querySelector('button').addEventListener('click',event=>{
    window.fixtureHome.clicks.push([key,event.isTrusted]);
    const route=wrongRoute&&key==='latestMovies'?'latestShows':key;
    history.pushState({},'','#/home?mq='+route);
    const feed=document.createElement('section');feed.className='mqh-browse';feed.dataset.browse=route;
    feed.innerHTML=`<article class="mqh-card" data-id="${id}"></article><div class="mqh-browse-sentinel"></div><p class="mqh-browse-end">That’s everything.</p>`;
    root.append(feed);
   });
   placeholder.replaceWith(row);
  }
  mountRow(rows.querySelector('[data-row=recent]'),'recent','recent1','Recent');
  const observer=new IntersectionObserver(entries=>{
   for(const {target,isIntersecting} of entries){
    if(!isIntersecting)continue;
    observer.unobserve(target);const key=target.dataset.row;window.fixtureHome.reads.push(key);
    if(key==='latestMovies')mountRow(target,key,'movie1','Newly Added Movies');else target.remove();
   }
  });
  for(const node of rows.querySelectorAll('.mqh-skel'))observer.observe(node);
  addEventListener('popstate',()=>{if(!location.hash.includes('mq='))root.querySelector('.mqh-browse')?.remove();});
 },wrongRoute);
}

test('J09 follows settled Home See all controls to their exact terminal feeds',async t=>{
 const browser=await chromium.launch({headless:true});t.after(()=>browser.close());
 const folder=fs.mkdtempSync(path.resolve(__dirname,'../../.test-results/j09-'));
 const identityFile=path.join(folder,'identity.json'),argv=process.argv.slice();
 process.argv.push('--identity-file',identityFile);
 t.after(()=>{process.argv.splice(0,process.argv.length,...argv);fs.unlinkSync(identityFile);fs.rmdirSync(folder);});
 const base='http://127.0.0.1:1/';
 t.mock.method(globalThis,'fetch',async input=>{
  const url=new URL(input);
  assert.equal(url.origin,new URL(base).origin);
  if(url.pathname.includes('/DisplayPreferences/'))return Response.json({CustomPrefs:{rowsOff:''}});
  if(url.pathname.endsWith('/Views'))return Response.json({Items:[]});
  assert.equal(url.pathname,'/Items');
  return Response.json({Items:[{Id:'recent1'},{Id:'movie1'}]});
 });
 for(const [tier,wrongRoute,extraControls,fullJourney] of [['small',false,false],['small',true,false],['medium',false,false],['medium',false,true],['medium',true,false],['small',false,false,true]])
 await t.test(tier+(wrongRoute?' wrong feed':extraControls?' hidden and external controls':fullJourney?' requires native decade setup':' lazy feed'),async()=>{
  fs.writeFileSync(identityFile,JSON.stringify({tier:{tier,itemCount:tier==='small'?60:2910}}));
  const context=await browser.newContext({viewport:{width:800,height:600}}),raw=await context.newPage();
  try{
   await raw.route(base+'**/*',route=>route.fulfill({status:200,contentType:'text/html',body:`<style>.spacer{height:1800px}.mqh-skel{height:120px}.mqh-root{width:100%;min-height:100px}</style>
    ${extraControls?'<aside><button class="mqh-more">Outside Home</button></aside>':''}
    <div id="indexPage"><div class="mqh-root"><div class="mqh-rows">${extraControls?'<button class="mqh-more" hidden>Retired Home control</button>':''}<section data-row="recent"></section><div class="spacer"></div><section class="mqh-skel" data-row="latestMovies"></section><section class="mqh-skel" data-row="latestShows"></section></div></div></div>`}));
   const page=new Page(raw,context,[]),navigate=page.navigate.bind(page),receipt={server:{},dom:[]};
   page.navigate=async url=>{await navigate(url);await seedBrowseHome(raw,wrongRoute);};
   const journey=fullJourney?handlers['J-09'](page,base,receipt):runJ09Browse(page,base,receipt);
   if(wrongRoute)await assert.rejects(journey,/See all opened another feed latestMovies/);
   else if(fullJourney)await assert.rejects(journey,/J09 decade boundaries require the rig people file/);
   else await journey;
   const keys=wrongRoute?['recent']:['recent','latestMovies'];
   assert.deepEqual(receipt.dom.map(feed=>feed.key),keys);
   assert(receipt.dom.every(feed=>feed.cards===1&&feed.done&&feed.end==='That’s everything.'));
   const {clicks,reads}=await raw.evaluate(()=>window.fixtureHome);
   assert.deepEqual(clicks,(wrongRoute?['recent','latestMovies']:keys).map(key=>[key,true]));
   assert.deepEqual(reads,['latestMovies','latestShows']);
  }finally{await context.close();}
 });
});

function mediumBrowseFixture(base,items,mode){
 const {JSDOM}=require('../../tools/test-deps/node_modules/jsdom');
 const {window}=new JSDOM('<main id="indexPage"><div class="mqh-root"><div class="mqh-rows"><section class="mqh-row" data-row="latestMovies"><article class="mqh-card" data-id="movie0"></article><button class="mqh-more" aria-label="See all: Latest Movies">See all</button></section></div></div></main>',{url:base,runScripts:'outside-only'});
 const {document,history}=window,root=document.querySelector('.mqh-root');
 const feed=document.createElement('section');
 feed.className='mqh-browse';
 feed.dataset.browse='latestMovies';
 feed.innerHTML='<div class="grid"></div><div class="mqh-browse-sentinel"></div><p class="mqh-browse-end" hidden></p><div class="mqh-browse-update" hidden><button class="mqh-refresh-action">Refresh</button></div>';
 const grid=feed.querySelector('.grid'),end=feed.querySelector('.mqh-browse-end'),update=feed.querySelector('.mqh-browse-update');
 let cursor=0,scrolls=0,refreshes=0,back=0;
 window.ApiClient={getCurrentUserId:()=> 'actor'};
 window.CSS={escape:value=>value.replace(/[^a-zA-Z0-9_-]/g,char=>'\\'+char)};
 window.localStorage.setItem('jellyfin_credentials',JSON.stringify({Servers:[{UserId:'actor',AccessToken:'fixture-token'}]}));
 root.querySelector('.mqh-more').onclick=()=>{
  history.replaceState(null,'','#/home?mq=latestMovies');
  root.append(feed);
 };
 update.querySelector('button').onclick=()=>{
  refreshes++;
  cursor=0;
  grid.replaceChildren();
  update.hidden=true;
 };
 feed.querySelector('.mqh-browse-sentinel').addEventListener('scroll',()=>{
  scrolls++;
  if((mode==='refresh'||mode==='refresh-stall')&&!refreshes&&scrolls===28)update.hidden=false;
  const batch=items.slice(cursor,cursor+48);
  for(const [index,item] of batch.entries()){
   const card=document.createElement('article');
   card.className='mqh-card';
   card.dataset.id=mode==='duplicate'&&cursor+index===items.length-1?items[0].Id:item.Id;
   grid.append(card);
  }
  cursor+=batch.length;
  if(cursor===items.length&&mode!=='refresh-stall'){
   end.textContent='That’s everything.';
   end.hidden=false;
  }
 });
 const evaluate=(fn,...args)=>window.Function('args','return ('+fn+')(...args)')(args);
 function handle(node){
  return {
   evaluate:async(fn,arg)=>evaluate(fn,node,arg?.fixtureNode??arg),
   $:async selector=>{const match=node.querySelector(selector);return match?handle(match):null;},
   dispose:async()=>{},fixtureNode:node
  };
 }
 function locator(selector,scope=()=>document){
  const visible=selector.endsWith(':visible'),css=visible?selector.slice(0,-8):selector;
  const all=()=>Array.from(scope().querySelectorAll(css)).filter(node=>!visible||!node.closest('[hidden]'));
  const first=()=>{const node=all()[0];assert.ok(node,selector);return node;};
  return {
   count:async()=>all().length,elementHandle:async()=>handle(first()),evaluateAll:async fn=>evaluate(fn,all()),
   click:async()=>first().click(),waitFor:async()=>first(),
   locator:child=>locator(child,first),
   scrollIntoViewIfNeeded:async()=>{
    assert(scrolls<100,'fixture sentinel exceeded the journey budget');
    first().dispatchEvent(new window.Event('scroll'));
   }
  };
 }
 const raw={locator,evaluate,waitForTimeout:async()=>{},goBack:async()=>{back++;feed.remove();history.replaceState(null,'','#/home');}};
 return {
  page:{raw,evaluate,navigate:async url=>history.replaceState(null,'',url),waitFor:async(fn,options,arg)=>assert.ok(evaluate(fn,arg))},
  actions:()=>({scrolls,refreshes,back}),close:()=>window.close()
 };
}

test('J09 medium reaches the exact terminal, even after one owned refresh',async t=>{
 const folder=fs.mkdtempSync(path.resolve(__dirname,'../../.test-results/j09-medium-'));
 const identityFile=path.join(folder,'identity.json');
 fs.writeFileSync(identityFile,JSON.stringify({tier:{tier:'medium',itemCount:2900}}));
 process.argv.push('--identity-file',identityFile);
 t.after(()=>{process.argv.splice(-2);fs.unlinkSync(identityFile);fs.rmdirSync(folder);});
 const base='http://127.0.0.1:1/',items=Array.from({length:1700},(_,i)=>({Id:'movie'+i}));
 t.mock.method(globalThis,'fetch',async input=>{
  const url=new URL(input);
  assert.equal(url.origin,new URL(base).origin);
  if(url.pathname.includes('/DisplayPreferences/'))return Response.json({CustomPrefs:{rowsOff:''}});
  if(url.pathname.endsWith('/Views'))return Response.json({Items:[]});
  assert.equal(url.pathname,'/Items');
  assert.equal(url.searchParams.get('userId'),'actor');
  return Response.json({Items:items});
 });
 const realSetTimeout=globalThis.setTimeout;
 t.mock.method(globalThis,'setTimeout',(fn,delay,...args)=>realSetTimeout(fn,delay===300?0:delay,...args));
 for(const mode of ['complete','refresh','refresh-stall','duplicate'])await t.test(mode,async st=>{
  const fixture=mediumBrowseFixture(base,items,mode),receipt={server:{},dom:[]};
  st.after(fixture.close);
  const journey=runJ09Browse(fixture.page,base,receipt);
  if(mode==='refresh-stall'){
   await assert.rejects(journey,/feed did not paginate to end latestMovies \(1700 cards\)/);
   assert.deepEqual(fixture.actions(),{scrolls:90,refreshes:1,back:0});
  }else if(mode==='duplicate'){
   await assert.rejects(journey,/feed rendered duplicate cards latestMovies/);
   assert.deepEqual(fixture.actions(),{scrolls:36,refreshes:0,back:0});
  }else{
   await journey;
   assert.deepEqual(receipt.dom,[{key:'latestMovies',cards:1700,end:'That’s everything.',done:true}]);
   assert.deepEqual(fixture.actions(),{scrolls:mode==='refresh'?64:36,refreshes:mode==='refresh'?1:0,back:1});
   if(mode==='refresh')assert.deepEqual(receipt.server.browseRefresh,{key:'latestMovies',cardsBefore:1344,cardsAfter:1700});
  }
 });
});
