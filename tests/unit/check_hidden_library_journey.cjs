'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {membership,validateObservations,validatePersonal,currentHomeState,observeBrowseContinuation,validateF01Snapshot,f01RowRequest,verifySettingsPolicy}=require('../../plugin/tools/rig/e2e/hidden-library-journey');
const {Page,playwright:{chromium}}=require('../../plugin/tools/rig/e2e/playwright');
const libs=[{id:'aa',items:[{id:'hidden'},{id:'shared'}]},{id:'bb',items:[{id:'visible'},{id:'shared'}]}];

function settingsScopeFixture({staleUser=false,affectedAdmin=false,unstableWarmUser=false}={}){
 const original={EnableAllFolders:true,EnabledFolders:[],EnableContentDeletion:false};
 let policy=original,restrictedReads=0;
 const writes=[];
 return {original,writes,operations:{
  defaultId:'aa',remainingId:'bb',
  readPolicy:async()=>structuredClone(policy),
  writePolicy:async value=>{writes.push(value);policy=value;},
  readUserSettings:async()=>({defaultHidden:policy.EnableAllFolders||staleUser?['aa']:[],
   heroTag:!policy.EnableAllFolders&&unstableWarmUser?String(++restrictedReads):'same'}),
  readAdminSettings:async()=>({defaultHidden:policy.EnableAllFolders||!affectedAdmin?['aa']:[]}),
  readViews:async()=>policy.EnableAllFolders?['aa','bb']:['bb']
 }};
}

test('J11 settings proof requires exact scoped values as a warm user loses and regains access',async()=>{
 const {original,writes,operations}=settingsScopeFixture();
 const proof=await verifySettingsPolicy(operations);
 assert.deepEqual(writes,[{...original,EnableAllFolders:false,EnabledFolders:['bb']},original]);
 assert.deepEqual([proof.before,proof.restricted,proof.restored],[['aa'],[],['aa']]);
 assert.deepEqual(proof.restrictedViews,['bb']);
 assert.equal(proof.adminUnchanged,true);
 assert.deepEqual(proof.warmRestricted.first,{defaultHidden:[],heroTag:'same'});
 assert.deepEqual(proof.warmRestricted.repeat,proof.warmRestricted.first);
 assert(proof.elapsedMs>=0&&proof.elapsedMs<300000);
});

test('J11 settings proof rejects stale hidden IDs or a change to the other actor and restores the policy',async()=>{
 for(const [options,expected] of [[{staleUser:true},/still exposes the revoked default/],[{affectedAdmin:true},/other actor's settings changed/],
  [{unstableWarmUser:true},/repeated settings under the same restricted actor must agree/]]){
  const {original,writes,operations}=settingsScopeFixture(options);
  await assert.rejects(async()=>verifySettingsPolicy(operations),expected);
  assert.deepEqual(writes.at(-1),original);
 }
});
test('J11 membership uses server library inventories and keeps shared visible items',()=>{
 const oracle=membership(libs,['aa']);assert.deepEqual(oracle.forbidden,['hidden']);assert.deepEqual(oracle.allowed,['visible','shared']);
 validateObservations([{id:'visible',surface:'row'},{id:'shared',surface:'hero'}],oracle,'positive');
});
for(const surface of ['feed'])test('J11 rejects hidden media on actual '+surface+' observation',()=>{
 const oracle=membership(libs,['aa']);assert.throws(()=>validateObservations([{id:'hidden',surface}],oracle,'negative'),/hidden or unauthorized/);
});
test('J11 rejects unauthorized media and wrong personal readback',()=>{
 const oracle=membership(libs,['aa']);assert.throws(()=>validateObservations([{id:'not-in-server',surface:'feed'}],oracle,'negative'),/hidden or unauthorized/);
 validatePersonal({CustomPrefs:{libsCustom:'1',libsHidden:'bb'}},['bb']);
 assert.throws(()=>validatePersonal({CustomPrefs:{libsCustom:'1',libsHidden:'aa,bb'}},['bb']),/readback differs/);
 assert.throws(()=>validatePersonal({CustomPrefs:{libsCustom:'0',libsHidden:'bb'}},['bb']),/readback differs/);
});
test('J11 home state excludes a retained hidden home and reports pending skeletons',async()=>{
 const path=require('node:path'),root=path.resolve(__dirname,'../..');process.env.PLAYWRIGHT_BROWSERS_PATH=path.join(root,'.test-results/playwright-browsers');
 const {chromium}=require('../../tools/test-deps/node_modules/playwright');const browser=await chromium.launch({headless:true});
 try{const page=await browser.newPage();await page.setContent('<style>.hide{display:none}.mqh-root{width:100px;height:100px}</style><div id="indexPage" class="hide"><div class="mqh-root"></div></div>');
  let state=await page.evaluate(currentHomeState);assert.equal(state.activeRoots,0);
  await page.evaluate(()=>{const index=document.querySelector('#indexPage');index.classList.remove('hide');index.querySelector('.mqh-root').innerHTML='<div class="mqh-skel"></div>';});
  state=await page.evaluate(currentHomeState);assert.equal(state.activeRoots,1);assert.equal(state.skeletons,1);
  await page.evaluate(()=>document.querySelector('.mqh-skel').remove());state=await page.evaluate(currentHomeState);assert.equal(state.skeletons,0);
 }finally{await browser.close();}
});
async function setupBrowse(raw,mode){
 const key=mode==='refresh'?'genre:Late\nMovies':'recent';
 await raw.goto('about:blank#/home?'+new URLSearchParams({mq:key}));
 await raw.setContent('<style>.mqh-grid{min-height:1400px}.mqh-browse-sentinel{height:1px}</style><div id="indexPage"><div class="mqh-root"></div></div>');
 return raw.evaluate(({mode,key})=>{
  window.ApiClient={getCurrentUserId:()=> 'actor'};
  window.fixtureState={clicks:[],scrolls:[]};
  const root=document.querySelector('.mqh-root');
  function append(feed,id){
   const card=document.createElement('div');card.className='mqh-card';card.dataset.id=id;feed.querySelector('.mqh-grid').append(card);
  }
  function make(ids){
   const feed=document.createElement('section');feed.className='mqh-browse';feed.dataset.browse=key;
   feed.innerHTML='<div class="mqh-grid"></div><div class="mqh-browse-update" hidden><button class="mqh-refresh-action">Refresh</button></div><div class="mqh-browse-sentinel"></div><p class="mqh-browse-end" hidden></p>';
   ids.forEach(id=>append(feed,id));root.replaceChildren(feed);return feed;
  }
  function watch(feed,onScroll){
   const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();onScroll();}});
   observer.observe(feed.querySelector('.mqh-browse-sentinel'));
  }
  const banner=feed=>{feed.querySelector('.mqh-browse-update').hidden=false;};
  const initial=make(['a','b']);
  watch(initial,()=>{
   window.fixtureState.scrolls.push('first');
   if(mode==='ordinary'){append(initial,'c');return;}
   if(mode==='wrong-route'){location.hash='#/home?mq=another';initial.dataset.browse='another';banner(initial);return;}
   if(mode==='retry'){
    const end=initial.querySelector('.mqh-browse-end');end.innerHTML='Couldn’t load this list. <button>Retry</button>';end.hidden=false;return;
   }
   const retained=make(mode==='forbidden-retained'?['a','x']:['a','b']);
   banner(retained);
   retained.querySelector('.mqh-refresh-action').addEventListener('click',event=>{
    window.fixtureState.clicks.push(event.isTrusted);
    retained.querySelector('.mqh-browse-update').hidden=true;
    retained.querySelector('.mqh-grid').replaceChildren();
    window.scrollTo(0,0);
    setTimeout(()=>{
     append(retained,'a');append(retained,'b');
     watch(retained,()=>{
      window.fixtureState.scrolls.push('reloaded');
      if(mode==='refresh')append(retained,'c');
      if(mode==='second-update')banner(retained);
     });
    },40);
   });
  });
  return performance.timeOrigin;
 },{mode,key});
}
test('J11 observes the same feed continuation after a visible trusted Refresh',async()=>{
 const browser=await chromium.launch({headless:true});
 try{
  const context=await browser.newContext(),raw=await context.newPage(),page=new Page(raw,context,[]);
  const oracle={allowed:['a','b','c'],forbidden:['x']};
  const errors={'forbidden-retained':/hidden or unauthorized/,'no-progress':/timed out|Timeout/,'wrong-route':/feed route, document or actor changed/,retry:/feed reported a load error/,'second-update':/second library update/};
  for(const mode of ['refresh','ordinary',...Object.keys(errors)]){
   const trace=[],timeOrigin=await setupBrowse(raw,mode);
   const observation=observeBrowseContinuation(page,oracle,{userId:'actor',timeOrigin,trace,label:mode,index:0},1500);
   if(errors[mode]){
    await assert.rejects(observation,errors[mode]);
    const state=await raw.evaluate(()=>window.fixtureState);
    assert.deepEqual(state.clicks,mode==='no-progress'||mode==='second-update'?[true]:[],mode);
    continue;
   }
   const result=await observation,refreshed=mode==='refresh';
   assert.deepEqual(result.pagesObserved.map(rows=>rows.map(row=>row.id)),[['a','b'],['a','b','c']]);
   assert.equal(result.done,false);
   assert.deepEqual(await raw.evaluate(()=>window.fixtureState),refreshed?{clicks:[true],scrolls:['first','reloaded']}:{clicks:[],scrolls:['first']});
   assert.deepEqual(trace.filter(x=>x.action==='feed-refresh-0').map(x=>[x.key,x.retainedCount,x.reloadedCount]),refreshed?[['genre:Late\nMovies',2,2]]:[]);
  }
 }finally{await browser.close();}
});
test('F01 completed latest-row request cannot be substituted by indexing, old route or wrong actor',()=>{
 const row={method:'GET',status:200,url:'http://localhost/Items?userId=actor&IncludeItemTypes=Movie&SortBy=DateCreated%2CSortName&SortOrder=Descending&Limit=24'};
 assert(f01RowRequest(row,'latestMovies','actor'));
 assert(f01RowRequest({...row,url:row.url.replace('Limit=24','Limit=60')},'latestMovies','actor'));
 for(const mutate of [r=>r.status=500,r=>r.method='POST',r=>r.url=r.url.replace('userId=actor','userId=other'),r=>r.url=r.url.replace('Limit=24','Limit=150000'),r=>r.url+='&EnableImages=false',r=>r.url=r.url.replace('DateCreated','Random'),r=>r.url=r.url.replace('/Items?','/Genres?')]){const changed={...row};mutate(changed);assert.equal(f01RowRequest(changed,'latestMovies','actor'),false);}
});
test('F01 decade direct and bounded hidden-library overfetch match the same row only',()=>{
 const url='http://localhost/Items?userId=actor&IncludeItemTypes=Movie%2CSeries&Years=2020,2021,2022,2023,2024,2025,2026,2027,2028,2029&MinCommunityRating=6&SortBy=Random&Limit=';
 for(const limit of ['24','60'])assert(f01RowRequest({method:'GET',status:200,url:url+limit},'decade:2020','actor'));
 for(const limit of ['','0','23','59','61','150000','60oops','060','60.0'])assert.equal(f01RowRequest({method:'GET',status:200,url:url+limit},'decade:2020','actor'),false);
 for(const [before,after] of [['Years=2020','Years=2010'],['MinCommunityRating=6','MinCommunityRating=5'],['SortBy=Random','SortBy=DateCreated'],['IncludeItemTypes=Movie%2CSeries','IncludeItemTypes=Movie'],['userId=actor','userId=other']])assert.equal(f01RowRequest({method:'GET',status:200,url:(url+'60').replace(before,after)},'decade:2020','actor'),false);
});
test('F01 refuses vanished/empty/duplicate/foreign rows and changed document, root, actor or errors',()=>{
 const rules={actor:'actor',origin:10,expected:{latestMovies:['a','b','c']},baselineKeys:['latestMovies'],oracle:{allowed:['a','b','c'],forbidden:['hidden']}},snapshot=()=>({actor:'actor',timeOrigin:10,sameRoot:true,roots:1,activeRoots:1,url:'http://localhost/web/#/home',errors:0,skeletons:0,unhandled:[],rows:[{key:'latestMovies',ids:['a','b','c']}],ids:['a','b','c']});
 validateF01Snapshot(snapshot(),rules);
 for(const [key,minimum] of [['recent',3],['genre:Drama',8],['decade:2020',8]]){
  const ids=Array.from({length:minimum},(_,i)=>'pool'+i),extra={...rules,expected:{...rules.expected,[key]:ids},oracle:{allowed:[...rules.oracle.allowed,...ids],forbidden:['hidden']}};
  assert.throws(()=>validateF01Snapshot(snapshot(),extra));
  const present=snapshot();present.rows.push({key,ids});present.ids.push(...ids);validateF01Snapshot(present,extra);
  present.rows.at(-1).ids.pop();assert.throws(()=>validateF01Snapshot(present,extra));
 }
 for(const mutate of [s=>s.rows=[],s=>s.rows[0].ids=[],s=>s.rows[0].ids=['a','a','b'],s=>s.rows.push({...s.rows[0]}),s=>s.rows[0].ids=['a','b','hidden'],s=>s.ids.push('hidden'),s=>s.actor='other',s=>s.timeOrigin++,s=>s.sameRoot=false,s=>s.roots++,s=>s.errors++,s=>s.skeletons++,s=>s.unhandled.push('error'),s=>s.url+='?feed']){const changed=snapshot();mutate(changed);assert.throws(()=>validateF01Snapshot(changed,rules));}
});
