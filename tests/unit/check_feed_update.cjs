'use strict';
// When titles arrive, the feeds of the newest titles update on their own and nothing else on Home moves.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

async function home(t,changed=true){
 let notify;
 const f=await runtime(t,{home:true,beforeRun:(_w,client)=>{const subscribe=client.subscribe;client.subscribe=(types,handler)=>{if(types.includes('LibraryChanged')){notify=handler;return()=>{};}return subscribe?subscribe.call(client,types,handler):()=>{};};}});
 await f.flush();
 const row=f.Home.root.querySelector('.mqh-row[data-row="latestMovies"]');assert(row,'Home has a Latest Movies feed');
 const other=f.Home.root.querySelector('.mqh-row[data-row="recent"]');
 let reads=0;const fresh={Id:'brand-new',Name:'Brand New',Type:'Movie',ServerId:'server',ImageTags:{Primary:'p'},BackdropImageTags:['b'],UserData:{}};
 const latest=f.Data.latest;f.remember(fresh);
 f.Data.latest=async(type,limit)=>{reads++;const list=await latest.call(f.Data,type,limit);return type==='Movie'&&changed?[fresh,...list]:list;};
 const hero=f.Home.hero;
 return {...f,row,other,hero,reads:()=>reads,fresh,change:data=>notify({Data:{ItemsAdded:[],ItemsRemoved:[],ItemsUpdated:[],...data}})};
}
const current=f=>f.Home.root.querySelector('.mqh-row[data-row="latestMovies"]');
const titles=row=>Array.from(row.querySelectorAll('.mqh-card[data-id]')).map(card=>card.getAttribute('data-id'));

test('B-04 a new title updates its feed alone, once things settle',async t=>{
 const f=await home(t);f.change({ItemsAdded:['brand-new']});await f.advance(9999);assert.equal(f.reads(),0,'a burst settles first');
 await f.advance(1);await f.flush();
 assert.equal(titles(current(f))[0],'brand-new','the new title is first');
 assert.equal(f.Home.hero,f.hero,'Featured keeps running');assert(!f.other||f.other.isConnected,'the other rows are the same rows');
});

test('B-04 a burst of arrivals reads each feed once',async t=>{
 const f=await home(t);for(let i=0;i<6;i++){f.change({ItemsAdded:['n'+i]});await f.advance(1000);}
 await f.advance(4000);await f.flush();assert.equal(f.reads(),2,'Latest Movies and Latest Shows, one read each');
});

test('B-04 an edited title reads nothing',async t=>{
 const f=await home(t);f.change({ItemsUpdated:['a','b','c']});await f.advance(30000);await f.flush();assert.equal(f.reads(),0);
});

test('B-04 a feed whose titles did not change is left exactly as it is',async t=>{
 const f=await home(t,false);f.change({ItemsAdded:['elsewhere']});await f.advance(10000);await f.flush();assert.equal(current(f),f.row);
});

test('B-04 a row with a preview open waits until the person moves on',async t=>{
 const f=await home(t);f.Pop.open(f.row.querySelector('.mqh-card[data-id]'));assert(f.Pop.node);
 f.change({ItemsAdded:['brand-new']});await f.advance(10000);await f.flush();
 assert.equal(current(f),f.row,'the row under the preview stays');assert(f.Pop.node,'and the preview stays');
 f.Pop.close(true);await f.advance(10000);await f.flush();assert.equal(titles(current(f))[0],'brand-new');
});

test('B-04 a Home that is not showing catches up when it comes back',async t=>{
 const f=await home(t);const page=f.document.querySelector('#indexPage');page.classList.add('hide');
 f.change({ItemsAdded:['brand-new']});await f.advance(10000);await f.flush();assert.equal(f.reads(),0,'nothing is read for a page nobody can see');
 page.classList.remove('hide');await f.Home.show(page);await f.flush();
 assert.equal(titles(current(f))[0],'brand-new');
});

test('B-04 a feed that is not on this Home reads nothing',async t=>{
 const f=await home(t);f.Home.root.querySelector('.mqh-row[data-row="latestShows"]').remove();
 f.change({ItemsAdded:['brand-new']});await f.advance(10000);await f.flush();
 assert.equal(f.reads(),1,'Latest Movies only');assert.equal(titles(current(f))[0],'brand-new');
});

test('B-04 a read overtaken by a library visibility change draws nothing and tries again',async t=>{
 const f=await home(t);const read=f.Data.latest;let overtaken=false;
 f.Data.latest=async(type,limit)=>{const list=await read.call(f.Data,type,limit);if(!overtaken&&type==='Movie'){overtaken=true;f.Visibility.viewsGeneration++;}return list;};
 f.change({ItemsAdded:['brand-new']});await f.advance(10000);await f.flush();
 assert.equal(overtaken,true);assert.equal(current(f),f.row,'nothing is drawn from a stale read');
 await f.advance(10000);await f.flush();assert.equal(titles(current(f))[0],'brand-new','the feed catches up');
});
