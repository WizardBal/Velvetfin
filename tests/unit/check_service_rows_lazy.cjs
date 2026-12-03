const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

function titles(f,n,tag='Netflix'){
 return Array.from({length:n},(_,i)=>({...f.movies[0],Id:tag+'-'+i,Name:tag+' '+i,Tags:[tag],Studios:[],UserData:{IsFavorite:false,Played:false}}));
}
function mount(f,groups){
 const host=f.el('div',{class:'mqh-root'}),slot=f.el('div');host.append(slot);f.document.body.append(host);
 f.Services.render(slot,groups,'rows');return host;
}
function intersect(f,row){const io=f.Lazy.io;io.fn([{target:row,isIntersecting:true}],io);}

test('L-22 service groups build no title cards until observed, then at most 24 and a full-count See all',async t=>{
 const f=await runtime(t,{autoIntersect:false}),a=titles(f,311),b=titles(f,287,'Hulu');
 const host=mount(f,[{key:'netflix',name:'Netflix',shows:a},{key:'hulu',name:'Hulu',shows:b}]);
 const rows=host.querySelectorAll('.mqh-service-row');assert.equal(rows.length,2);
 assert.equal(host.querySelectorAll('.mqh-card[data-id]').length,0);
 for(const [i,n] of [311,287].entries()){
  assert.equal(rows[i].querySelector('.mqh-row-sub').textContent,n+' titles');
  assert.equal(rows[i].querySelector('.mqh-more-count').textContent,n+' titles');
 }
 intersect(f,rows[0]);assert.equal(rows[0].querySelectorAll('.mqh-card[data-id]').length,24);assert.equal(rows[1].querySelectorAll('.mqh-card[data-id]').length,0);
 // Repeated queued deliveries must neither duplicate cards nor lose See all.
 intersect(f,rows[0]);intersect(f,rows[1]);
 for(const row of rows){assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);assert.equal(row.querySelectorAll('.mqh-more').length,1);assert.equal(row._load,null);}
 assert.equal(a.length,311);assert.equal(b.length,287);
});

test('L-22 keyboard focus loads a pending row without replacing the focused header or See all',async t=>{
 const f=await runtime(t,{autoIntersect:false}),host=mount(f,[{key:'netflix',name:'Netflix',shows:titles(f,312)}]);
 const row=host.querySelector('.mqh-service-row'),header=row.querySelector('.mqh-row-link'),more=row.querySelector('.mqh-more');
 header.focus();assert.equal(f.document.activeElement,header);assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);
 more.focus();assert.equal(f.document.activeElement,more);let opened;f.Browse.open=key=>{opened=key;};more.click();assert.equal(opened,'service:netflix');
});

for(const deepLink of [false,true])test('L-22 '+(deepLink?'deep-linked':'queued')+' Browse leaves pending service rows ready on return Home',async t=>{
 const f=await runtime(t,{autoIntersect:false});await f.Visibility.ready();
 if(deepLink)f.w.history.replaceState(null,'','#/home?tab=0&mq=service%3Anetflix');
 else f.w.history.replaceState(null,'','#/home?tab=0');
 const groups=[{key:'netflix',name:'Netflix',shows:titles(f,301)}],host=mount(f,groups),row=host.querySelector('.mqh-service-row');
 f.Home.root=host;f.Home.cache={actor:f.Data.scope(),serviceFingerprint:f.Services.fingerprint(),rows:{services:groups}};
 f.Browse.open('service:netflix',{fromUrl:deepLink});await f.flush();
 intersect(f,row);assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);assert.equal(typeof row._load,'function');
 assert(!f.Lazy.io.nodes.has(row),'Browse consumes the queued intersection but retains the bounded preview');
 f.Browse.close({fromUrl:true});assert.equal(f.w.location.hash,'#/home?tab=0');assert(f.Lazy.io.nodes.has(row),'return Home re-arms the pending row');
 const more=row.querySelector('.mqh-more');more.focus();assert.equal(f.document.activeElement,more);
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);assert.equal(row.querySelector('.mqh-more-count').textContent,'301 titles');
 more.click();await f.flush();assert.equal(f.Browse.state.total,301);assert.equal(f.Browse.state.all.length,301);
});

test('L-22 service previews keep full See all sources and release full catalogs on L-21 expiry',async t=>{
 const f=await runtime(t,{autoIntersect:false,intervalClock:true}),all=titles(f,337);let reads=0;
 await f.Visibility.ready();
 f.Data.allServiceTitles=async scan=>{reads++;f.Visibility.captureRevision(scan,f.Data.scope());return reads===1?all:all.map(item=>({...item,Id:'fresh-'+item.Id}));};
 const groups=await f.Services.groups();f.Home.cache={actor:f.Data.scope(),serviceFingerprint:f.Services.fingerprint(),rows:{services:groups}};
 const host=mount(f,groups),row=host.querySelector('.mqh-service-row');
 const source=f.BROWSE.resolve('service:netflix').source;
 assert.deepEqual(Array.from(await source.window(),item=>item.Id),all.map(item=>item.Id));
 await f.advance(300000);assert.equal(f.Services.catalogCache,null);assert.equal(f.Services.cache,null);assert.equal(f.Home.cache.rows.services,undefined);
 // An unrendered snapshot expires with its catalog and obtains fresh titles in place.
 intersect(f,row);await f.flush();assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);assert.equal(row._load,null);
 assert(row.querySelector('[data-id="fresh-Netflix-0"]'));assert(!row.querySelector('[data-id="Netflix-0"]'));
 assert.equal((await source.window()).length,337);assert.equal(reads,2);
});

test('L-22 mounting near catalog expiry does not extend the pending snapshot lifetime',async t=>{
 const f=await runtime(t,{autoIntersect:false,intervalClock:true});await f.Visibility.ready();
 let scans=0;f.Data.allServiceTitles=async scan=>{scans++;f.Visibility.captureRevision(scan,f.Data.scope());return titles(f,scans===1?301:319).map(item=>({...item,Id:(scans===1?'old-':'fresh-')+item.Id}));};
 const groups=await f.Services.groups();await f.advance(299999);
 const row=mount(f,groups).querySelector('.mqh-service-row');await f.advance(1);intersect(f,row);
 await f.flush();assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);assert.equal(row._load,null);assert.equal(scans,2);
 assert.equal(row.querySelector('.mqh-more-count').textContent,'319 titles');assert(row.querySelector('[data-id="fresh-Netflix-0"]'));assert(!row.querySelector('[data-id="old-Netflix-0"]'));
});

test('L-22 first scroll after five minutes shares a fresh scan across groups and preserves focused See all',async t=>{
 const f=await runtime(t,{autoIntersect:false,intervalClock:true});await f.Visibility.ready();let scans=0;
 f.Data.allServiceTitles=async scan=>{scans++;f.Visibility.captureRevision(scan,f.Data.scope());return titles(f,scans===1?301:329).concat(titles(f,scans===1?287:273,'Hulu')).map(item=>({...item,Id:(scans===1?'old-':'fresh-')+item.Id}));};
 const host=mount(f,await f.Services.groups()),rows=host.querySelectorAll('.mqh-service-row'),more=rows[0].querySelector('.mqh-more');
 await f.advance(300001);more.focus();intersect(f,rows[1]);await f.flush();
 assert.equal(scans,2,'expired groups share one new catalog scan');assert.equal(f.document.activeElement,more);
 for(const row of rows){assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);assert(!row.querySelector('[data-id^="old-"]'));assert(row.querySelector('[data-id^="fresh-"]'));}
 assert.equal(rows[0].querySelector('.mqh-more-count').textContent,'329 titles');assert.equal(rows[1].querySelector('.mqh-more-count').textContent,'273 titles');
 f.Home.root=host;more.click();await f.flush();assert.equal(f.Browse.state.total,329);assert(f.Browse.state.all.every(item=>item.Id.startsWith('fresh-')));
});

for(const change of ['actor','hidden','generation','route','teardown','detached'])test('L-22 an expired-row refresh respects '+change+' while metadata is pending',async t=>{
 const f=await runtime(t,{autoIntersect:false,intervalClock:true});await f.Visibility.ready();let release;
 f.Data.allServiceTitles=async scan=>{f.Visibility.captureRevision(scan,f.Data.scope());return titles(f,301);};
 const host=mount(f,await f.Services.groups()),row=host.querySelector('.mqh-service-row');await f.advance(300001);
 f.Data.allServiceTitles=scan=>new Promise(resolve=>{release=()=>{f.Visibility.captureRevision(scan,f.Data.scope());resolve(titles(f,319).map(item=>({...item,Id:'fresh-'+item.Id})));};});
 intersect(f,row);assert.equal(typeof release,'function');
 if(change==='actor')f.setUser('other');
 if(change==='hidden')f.Visibility.hidden=()=>['new-hidden'];
 if(change==='generation')f.Services.invalidate();
 if(change==='route')f.w.history.replaceState(null,'','#/details?id=movie0');
 if(change==='teardown')f.Services.render(host,[],'off');
 if(change==='detached')host.remove();
 release();await f.flush();assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);
 if(change==='detached')assert(!row.textContent.includes('fresh-'),'detached content must not receive fresh titles');
 if(change==='route'){
  f.w.history.replaceState(null,'','#/home');f.Services.resumeRows(host);intersect(f,row);await f.flush();
  assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);assert(row.querySelector('[data-id^="fresh-"]'));
 }
});

test('L-22 failed expiry refresh stays retryable from the mounted keyboard controls',async t=>{
 const f=await runtime(t,{autoIntersect:false,intervalClock:true});await f.Visibility.ready();let scans=0;
 f.Data.allServiceTitles=async scan=>{scans++;if(scans===2)throw Error('offline');f.Visibility.captureRevision(scan,f.Data.scope());return titles(f,301).map(item=>({...item,Id:(scans===1?'old-':'fresh-')+item.Id}));};
 const row=mount(f,await f.Services.groups()).querySelector('.mqh-service-row');await f.advance(300001);
 row.querySelector('.mqh-more').focus();await f.flush();assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);assert.equal(typeof row._load,'function');
 assert.match(row.querySelector('.mqh-row-sub').textContent,/retry/i);
 const header=row.querySelector('.mqh-row-link');header.focus();await f.flush();
 assert.equal(f.document.activeElement,header);assert.equal(row.querySelectorAll('.mqh-card[data-id^="fresh-"]').length,24);assert.equal(scans,3);
});

test('L-19 a valid catalog result cannot update an expired service row after its Home render is retired',async t=>{
 const f=await runtime(t,{autoIntersect:false,intervalClock:true});await f.Visibility.ready();
 let reads=0;
 f.Data.allServiceTitles=async scan=>{
  f.Visibility.captureRevision(scan,f.Data.scope());
  return titles(f,++reads===1?301:319);
 };
 const host=mount(f,await f.Services.groups()),row=host.querySelector('.mqh-service-row');
 await f.advance(300001);
 const refresh=f.Services.refreshRows;
 f.Services.refreshRows=function(root){
  return refresh.call(this,root).then(result=>{
   // The catalog is valid, but a new Home render claims this still-mounted root
   // before the previous row's callback can publish.
   f.Home.state(host).seq++;return result;
  });
 };
 intersect(f,row);await f.flush();
 assert.equal(reads,2);
 assert(row.isConnected);
 assert.equal(row.querySelector('.mqh-row-sub').textContent,'301 titles');
 assert.equal(row.querySelector('.mqh-more-count').textContent,'301 titles');
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);
 assert.equal(row._load,null);
});

for(const change of ['user','client','server','hidden libraries','service definitions','Home render','detached'])test('L-22 delayed service row cannot publish after '+change,async t=>{
 const f=await runtime(t,{autoIntersect:false}),host=mount(f,[{key:'netflix',name:'Netflix',shows:titles(f,301)}]);
 const row=host.querySelector('.mqh-service-row'),queued=row._load;
 if(change==='user')f.setUser('other');
 if(change==='client')f.w.ApiClient={...f.client};
 if(change==='server')f.client.serverId=()=> 'other-server';
 if(change==='hidden libraries')f.Visibility.hidden=()=>['new-hidden'];
 if(change==='service definitions')f.Services.fingerprint=()=> 'changed';
 if(change==='Home render')f.Home.state(host).seq++;
 if(change==='detached')host.remove();
 queued();assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);assert.equal(row._load,null);assert(!f.Lazy.io.nodes.has(row));
});

for(const trigger of ['visibility generation','services generation'])test('F-12 unscrolled service row refreshes titles on scroll after '+trigger,async t=>{
 const f=await runtime(t,{autoIntersect:false});await f.Visibility.ready();let scans=0;
 f.Data.allServiceTitles=async scan=>{scans++;f.Visibility.captureRevision(scan,f.Data.scope());return titles(f,scans===1?301:315).map(item=>({...item,Id:(scans===1?'old-':'fresh-')+item.Id}));};
 const groups=await f.Services.groups();
 f.Home.cache={actor:f.Data.scope(),serviceFingerprint:f.Services.fingerprint(),rows:{services:groups}};
 const host=mount(f,groups),row=host.querySelector('.mqh-service-row');
 f.Home.root=host;
 if(trigger==='visibility generation')f.Visibility.viewsGeneration++;
 else f.Services.invalidate();
 intersect(f,row);await f.flush();
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);
 assert(row.querySelector('[data-id="fresh-Netflix-0"]'));
 assert(!row.querySelector('[data-id="old-Netflix-0"]'));
 assert.equal(row.querySelector('.mqh-more-count').textContent,'315 titles');
 assert.equal(row._load,null);
 assert.equal(scans,2);
});

for(const route of ['#/details?id=movie0','#/home?tab=1','#/home?different=1'])test('L-22 off-route callbacks defer until the owning Home returns: '+route,async t=>{
 const f=await runtime(t,{autoIntersect:false}),host=mount(f,[{key:'netflix',name:'Netflix',shows:titles(f,301)}]),row=host.querySelector('.mqh-service-row');
 f.w.history.replaceState(null,'',route);intersect(f,row);
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);assert.equal(typeof row._load,'function');assert(!f.Lazy.io.nodes.has(row));
 // Re-arming on another tab/query still cannot publish there.
 f.Services.resumeRows(host);intersect(f,row);assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);
 f.w.history.replaceState(null,'','#/home');f.Services.resumeRows(host);intersect(f,row);
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);
});

for(const observer of [true,false])for(const expired of [false,true])test('L-22 Home.show '+(observer?'re-arms IO':'loads without IO')+' after native details with '+(expired?'expired':'cached')+' root',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,intervalClock:true,config:{rows:['services'],serviceStyle:'rows'},beforeRun:observer?undefined:w=>{delete w.IntersectionObserver;}});
 const home=f.Home.root,page=f.document.getElementById('indexPage');let scans=0;
 f.Services.invalidate();f.Home.cache=null;
 f.Data.allServiceTitles=async scan=>{scans++;f.Visibility.captureRevision(scan,f.Data.scope());return titles(f,301);};
 // A deep link keeps no-IO clients pending too, before native Details is opened.
 f.w.history.replaceState(null,'','#/home?mq=service%3Anetflix');
 await f.Home.startRender(home);await f.flush();
 const oldRow=home.querySelector('.mqh-service-row');assert(oldRow);assert.equal(oldRow.querySelectorAll('.mqh-card[data-id]').length,0);
 f.w.history.replaceState(null,'','#/details?id=movie0');page.classList.add('hide');f.Home.hide();
 if(observer)intersect(f,oldRow);else oldRow._load();
 assert.equal(typeof oldRow._load,'function');assert.equal(oldRow.querySelectorAll('.mqh-card[data-id]').length,0);
 const oldCache=f.Home.cache;
 if(expired){await f.advance(300001);oldRow._load();assert.equal(typeof oldRow._load,'function');assert.equal(f.Services.catalogCache,null);}
 f.w.history.replaceState(null,'','#/home');page.classList.remove('hide');await f.Home.show(page);await f.flush();
 assert.equal(f.Home.root,home,'native return keeps the mounted Home root');
 const current=home.querySelector('.mqh-service-row');assert(current);
 if(expired){assert.notEqual(current,oldRow);assert.notEqual(f.Home.cache,oldCache);assert.equal(scans,2,'expired return rescans service metadata');}
 else {assert.equal(current,oldRow);assert.equal(f.Home.cache,oldCache);assert.equal(scans,1);}
 if(observer){assert(f.Lazy.io.nodes.has(current));intersect(f,current);}
 assert.equal(current.querySelectorAll('.mqh-card[data-id]').length,24);assert.equal(current.querySelector('.mqh-more-count').textContent,'301 titles');
 const more=current.querySelector('.mqh-more');more.focus();assert.equal(f.document.activeElement,more);more.click();await f.flush();assert.equal(f.Browse.state.total,301);
});

test('L-22 releasing a pending service row clears observer, callback and preview before queued delivery',async t=>{
 const f=await runtime(t,{autoIntersect:false}),host=mount(f,[{key:'netflix',name:'Netflix',shows:titles(f,301)}]);
 const row=host.querySelector('.mqh-service-row'),queued=row._load,io=f.Lazy.io;
 // Replacing the containing section uses the same releaseTracks path as unmount.
 f.Services.render(host,[],'off');assert.equal(row._load,null);assert(!io.nodes.has(row));
 queued();assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);
});

test('L-22 pending rows render current user data and metadata when keyboard focus loads them',async t=>{
 const f=await runtime(t,{autoIntersect:false}),items=titles(f,299),host=mount(f,[{key:'netflix',name:'Netflix',shows:items}]);
 f.UserState.set(items[0],{IsFavorite:true,PlaybackPositionTicks:123456789});
 items[0].Name='Updated while pending';host.querySelector('.mqh-row-link').focus();
 assert.equal(host.querySelector('[data-id="Netflix-0"] .mqh-hit').getAttribute('aria-label'),'Updated while pending');
 assert.equal(host.querySelector('[data-id="Netflix-0"]').getAttribute('data-positionticks'),'123456789');
 // The preview registry uses the same normalized key as Pop.open.
 assert.equal(f.Items.get('netflix0').UserData.IsFavorite,true);
});

test('L-22 clients without IntersectionObserver render bounded service rows immediately',async t=>{
 const f=await runtime(t,{beforeRun(w){delete w.IntersectionObserver;}});
 const fallback=mount(f,[{key:'hulu',name:'Hulu',shows:titles(f,280,'Hulu')}]);assert.equal(fallback.querySelectorAll('.mqh-card[data-id]').length,24);
 assert.equal(fallback.querySelector('.mqh-more-count').textContent,'280 titles');assert.equal(f.Lazy.io,null);
});

test('L-22 no-observer deep links defer previews until Browse returns Home',async t=>{
 const f=await runtime(t,{beforeRun(w){delete w.IntersectionObserver;}});await f.Visibility.ready();
 f.w.history.replaceState(null,'','#/home?mq=service%3Anetflix');
 const groups=[{key:'netflix',name:'Netflix',shows:titles(f,280)}],host=mount(f,groups),row=host.querySelector('.mqh-service-row');
 f.Home.root=host;f.Home.cache={actor:f.Data.scope(),serviceFingerprint:f.Services.fingerprint(),rows:{services:groups}};
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0);assert.equal(typeof row._load,'function');
 f.Browse.open('service:netflix',{fromUrl:true});await f.flush();f.Browse.close({fromUrl:true});
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,24);assert.equal(row._load,null);assert.equal(f.Lazy.io,null);
});

test('F-16 a service row built away from Home still fills when Home returns',async t=>{
 const f=await runtime(t,{autoIntersect:false}),a=titles(f,30);
 f.w.history.replaceState({},'','#/details?id=x');
 const host=mount(f,[{key:'netflix',name:'Netflix',shows:a}]),row=host.querySelector('.mqh-service-row');
 intersect(f,row);await f.flush();assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,0,'nothing builds on a page that is not Home');
 assert(row._load,'the row stays ready');
 f.w.history.replaceState({},'','#/home');f.Lazy.observe(row);intersect(f,row);await f.flush();
 assert(row.querySelectorAll('.mqh-card[data-id]').length>0,'it fills on the first Home it appears on');
});
