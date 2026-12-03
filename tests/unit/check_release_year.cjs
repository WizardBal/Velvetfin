const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
test('Released This Year bounds movie/episode requests and excludes stale, future, invalid or undated metadata',async t=>{
 const f=await runtime(t),calls=[],now=new f.w.Date(),year=now.getFullYear(),start=Date.UTC(year,0,1),iso=t=>new Date(t).toISOString();
 const valid={Id:'current',Type:'Movie',PremiereDate:iso(start)},last={Id:'last',Type:'Movie',PremiereDate:iso(start-1)},future={Id:'future',Type:'Movie',PremiereDate:iso(now.getTime()+86400000)},unknown={Id:'unknown',Type:'Movie'},invalid={Id:'invalid',Type:'Movie',PremiereDate:'bad'};
 f.Data.items=async params=>{calls.push(params);return params.IncludeItemTypes==='Movie'?[last,valid,future,unknown,invalid]:[{SeriesId:'classic',PremiereDate:iso(now.getTime()-1000)},{SeriesId:'old',PremiereDate:iso(start-1)},{SeriesId:'not-aired',PremiereDate:iso(Date.UTC(year,now.getMonth(),now.getDate()+1))},{SeriesId:'missing'},{PremiereDate:iso(start)},{SeriesId:'classic',PremiereDate:iso(start)}];};
 const ids=[];f.Data.query=async params=>{ids.push(params.Ids);return [{Id:'classic',Type:'Series',PremiereDate:'1990-01-01T00:00:00Z'},{Id:'unrequested-old-show',Type:'Series',PremiereDate:'1990-01-01T00:00:00Z'}];};
 const result=await f.Data.recent();assert.deepEqual(Array.from(result,i=>i.Id),['classic','current']);assert.equal(result[0]._tag,'New episode');assert.deepEqual(ids,['classic']);assert.equal(result[0]._released,iso(now.getTime()-1000));
 assert.equal(calls.length,2);for(const params of calls){assert.equal(params.MinPremiereDate,iso(start));assert.equal(params.MaxPremiereDate,iso(Date.UTC(year,now.getMonth(),now.getDate(),23,59,59)));assert.equal(params.SortBy,'PremiereDate');assert.equal(params.SortOrder,'Descending');}
 assert.equal(f.BROWSE.resolve('recent').title,'Released This Year');
});
test('an empty current year stays empty without falling back to previous-year titles',async t=>{
 const f=await runtime(t);f.Data.items=async()=>[{Id:'old',PremiereDate:'2001-03-01T00:00:00Z'}];f.Data.query=async()=>{throw Error('No series lookup should run');};assert.equal((await f.Data.recent()).length,0);
});
test('year bounds advance at the local calendar rollover and accept leap-day releases',async t=>{
 const f=await runtime(t),calls=[];f.Data.items=async params=>{calls.push(params);return [];};
 const before=new f.w.Date(2026,11,31,23,59,59,500);await f.advance(before.getTime()-f.w.Date.now());await f.Data.recent();assert(calls[0].MinPremiereDate.startsWith('2026-01-01'));
 calls.length=0;await f.advance(1000);await f.Data.recent();assert(calls[0].MinPremiereDate.startsWith('2027-01-01'));
 const leap=new f.w.Date(2028,2,1,12);await f.advance(leap.getTime()-f.w.Date.now());f.Data.items=async params=>params.IncludeItemTypes==='Movie'?[{Id:'leap',PremiereDate:'2028-02-29T00:00:00.000Z'}]:[];assert.equal((await f.Data.recent())[0].Id,'leap');
});
test('the See all release feed uses the same bounds while newly added feeds keep older media',async t=>{
 const f=await runtime(t),requests=[];f.Data.items=async params=>{requests.push(params);return params.IncludeItemTypes==='Movie'?[{Id:'added-old-film',PremiereDate:'1990-01-01T00:00:00Z'}]:[];};
 assert.equal((await f.BROWSE.resolve('recent').source.window()).length,0);assert(requests.every(p=>p.MinPremiereDate));requests.length=0;
 assert.equal((await f.Data.latest('Movie',24))[0].Id,'added-old-film');await f.Data.latest('Series',24);assert(requests.every(p=>!p.MinPremiereDate&&!p.MaxPremiereDate));
});

test('M-4 closing the release feed cancels both native scans before they return',async t=>{
 let release;const held=new Promise(resolve=>{release=resolve;});
 const scans=[],accepted=[];
 const f=await runtime(t,{home:true,config:{rows:[]},response:async(route,q)=>{
  if(route!=='Items'||!q.has('MinPremiereDate'))return;
  const type=q.get('IncludeItemTypes');scans.push(type);
  await held;
  return {Items:[{Id:'retired-'+type,Type:type,Name:type,PremiereDate:new f.w.Date().toISOString()}]};
 }});
 const accept=f.UserState.accept;
 f.UserState.accept=function(item){if(item.Id.startsWith('retired-'))accepted.push(item.Id);return accept.call(this,item);};
 const view=new f.w.AbortController();
 let settled=false;
 const result=f.BROWSE.resolve('recent').source.window(view.signal).then(()=>{settled=true;return 'fulfilled';},error=>{settled=true;return error.name;});
 try{
  await f.flush();assert.deepEqual(scans.sort(),['Episode','Movie']);
  view.abort();await f.flush();
  const cancelledBeforeDelivery=settled;
  release();
  assert.equal(await result,'StaleSessionError');
  await f.flush();
  assert.deepEqual(accepted,[],'neither cancelled scan publishes its late titles');
  assert.equal(cancelledBeforeDelivery,true,'the scans stop waiting before Jellyfin replies');
 }finally{release();}
});

test('T-RACE-6 Released This Year See all renders both concurrent native scans',async t=>{
 const held=Object.fromEntries(['Movie','Episode'].map(type=>{
  let release;const promise=new Promise(resolve=>{release=resolve;});
  return [type,{promise,release}];
 }));
 const scans=[],lookups=[];
 const f=await runtime(t,{home:true,config:{rows:[]},response:async(route,q)=>{
  if(route!=='Items')return;
  if(q.get('Ids')==='classic'){
   lookups.push(q.get('Ids'));
   return {Items:[{Id:'classic',Name:'Classic series',Type:'Series',PremiereDate:'1990-01-01T00:00:00Z'}],TotalRecordCount:1};
  }
  const type=q.get('IncludeItemTypes');
  if(!q.has('MinPremiereDate')||!held[type])return;
  scans.push([type,q.get('StartIndex'),q.get('Limit')]);
  return {Items:await held[type].promise,TotalRecordCount:1};
 }});
 const now=new f.w.Date(),date=offset=>new Date(now.getTime()-offset).toISOString();
 const movie={Id:'film',Name:'New film',Type:'Movie',PremiereDate:date(2000)};
 const episode={Id:'episode',Name:'New episode',Type:'Episode',SeriesId:'classic',PremiereDate:date(1000)};
 const cards=()=>Array.from(f.Browse.node.querySelectorAll('.mqh-grid .mqh-card[data-id]'),card=>card.dataset.id);
 try{
  f.Browse.open('recent');await f.flush();
  assert.deepEqual(scans.slice().sort(),[['Episode','0','900'],['Movie',null,'240']],'both native requests start before either response');
  assert.equal(f.Browse.state.loading,true);assert.deepEqual(cards(),[]);
  held.Episode.release([episode]);await f.flush();
  assert.deepEqual(cards(),[]);
  held.Movie.release([movie]);await f.flush();
  assert.equal(scans.length,2);assert.deepEqual(lookups,['classic']);
  assert.deepEqual(cards(),['classic','film']);
  assert.equal(f.Browse.state.loading,false);assert.equal(f.Browse.state.error,false);assert.equal(f.Browse.state.done,true);
 }finally{held.Episode.release([]);held.Movie.release([]);}
});

test('T-RACE-7 switching accounts retires both held Released This Year scans',async t=>{
 const retired='viewer',replacement='replacement',types=['Movie','Episode'];
 let release;const held=new Promise(resolve=>{release=resolve;});
 const scans=[],lookups=[],logs=[];
 const date=offset=>new Date(f.w.Date.now()-offset).toISOString();
 const f=await runtime(t,{home:true,config:{rows:[]},response:async(route,q)=>{
  if(route!=='Items')return;
  const user=q.get('userId'),id=q.get('Ids'),type=q.get('IncludeItemTypes');
  if(id&&id.endsWith('-series')){
   lookups.push([user,id]);
   return {Items:[{Id:id,Name:id,Type:'Series',PremiereDate:'1990-01-01T00:00:00Z'}]};
  }
  if(!q.has('MinPremiereDate')||!types.includes(type))return;
  scans.push([user,type]);
  const item={Id:user+'-'+type.toLowerCase(),Name:user+' '+type,Type:type,PremiereDate:date(type==='Movie'?2000:1000)};
  if(type==='Episode')item.SeriesId=user+'-series';
  if(user===retired)await held;
  return {Items:[item],TotalRecordCount:1};
 }});
 f.w.console.warn=(...args)=>logs.push(args);f.w.console.error=(...args)=>logs.push(args);
 const cards=node=>Array.from(node.querySelectorAll('.mqh-grid .mqh-card[data-id]'),card=>card.dataset.id);
 try{
  f.Browse.open('recent');await f.flush();
  const previous=f.Browse.node,oldState=f.Browse.state;
  assert.deepEqual(scans.slice().sort(),types.map(type=>[retired,type]).sort());
  assert.equal(oldState.loading,true);assert.deepEqual(cards(previous),[]);
  f.setUser(replacement);f.w.dispatchEvent(new f.w.Event('popstate'));await f.flush();
  const current=f.Browse.node,expected=[replacement+'-series',replacement+'-movie'];
  assert(!previous.isConnected);assert(current?.isConnected,'the native account event reopens the current See all route');
  assert.deepEqual(cards(current),expected);
  release();await f.flush();
  assert.deepEqual(scans.sort(),[retired,replacement].flatMap(user=>types.map(type=>[user,type])).sort());
  assert.deepEqual(lookups,[[replacement,replacement+'-series']]);
  assert.equal(f.Browse.node,current);assert.deepEqual(cards(current),expected);assert.deepEqual(cards(previous),[]);
  assert.equal(f.Browse.state.error,false);assert.equal(f.Browse.state.done,true);assert.deepEqual(logs,[]);
 }finally{release();}
});
