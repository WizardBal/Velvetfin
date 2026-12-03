'use strict';
const { within } = require('../../tools/test_support.cjs');
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

async function setup(t){
 const f=await runtime(t,{home:true});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();
 f.Prefs.rowsOn=()=>['latestMovies','continue','mylist','rewatch','latestShows'];
 f.Data.hero=async()=>[];f.Data.latest=async()=>f.movies.slice(3,6);
 let values={continue:[],mylist:[],rewatch:[]};
 f.Data.continueWatching=async()=>values.continue;f.Data.myList=async()=>values.mylist;f.Data.rewatch=async()=>values.rewatch;
 await f.Home.show(page);await f.flush();
 return {...f,page,set(key,items){values[key]=items;}};
}
const rendered=(root,key)=>root.querySelector('.mqh-row[data-row="'+key+'"]:not([hidden])');

test('empty live anchors are hidden, contain no titles and are not observed by the lazy loader',async t=>{
 const f=await setup(t);
 for(const key of ['continue','mylist','rewatch']){
  const anchor=f.Home.root.querySelector('.mqh-row--empty[data-row="'+key+'"]');assert(anchor);
  assert(anchor.hidden);assert.equal(anchor.offsetParent,null);assert.equal(anchor.childElementCount,0);
  assert(!f.Lazy.io||!f.Lazy.io.nodes.has(anchor),'empty anchors do not start lazy loads');
 }
});

for(const [key,amount] of [['continue',1],['rewatch',3]])test('an initially empty '+key+' row appears in its configured place on return within five minutes',async t=>{
 const f=await setup(t),root=f.Home.root,originalHero=f.Home.hero.node;
 const anchor=root.querySelector('.mqh-row--empty[data-row="'+key+'"]');
 assert(anchor,'the original row has a mounted anchor');
 assert.equal(rendered(root,key),null,'no empty row is visible initially');
 f.set(key,f.movies.slice(0,amount));
 await f.Home.show(f.page);await f.flush();
 const row=rendered(root,key);assert(row,'the new title has a visible row after Home is shown again');
 assert.strictEqual(row,anchor,'showing the first titles does not replace the row in the Home container');
 assert(!row.classList.contains('mqh-row--empty'),'the populated row drops empty styling');
 assert(row.getAttribute('aria-label'),'the populated row has an accessible name');
 assert.equal(row.querySelectorAll('.mqh-card[data-id]').length,amount);
 assert.strictEqual(f.Home.root,root,'a live update keeps the existing Home');assert.strictEqual(f.Home.hero.node,originalHero);
 const rows=Array.from(root.querySelectorAll('.mqh-rows > .mqh-row:not([hidden])'),item=>item.dataset.row);
 assert(rows.indexOf('latestMovies')<rows.indexOf(key));assert(rows.indexOf(key)<rows.indexOf('latestShows'));
});

test('a live row can become empty and later reappear without changing position',async t=>{
 const f=await setup(t);f.set('mylist',f.movies.slice(0,1));await f.Home.show(f.page);await f.flush();
 assert(rendered(f.Home.root,'mylist'));f.set('mylist',[]);await f.Home.show(f.page);await f.flush();
 assert.equal(rendered(f.Home.root,'mylist'),null);f.set('mylist',f.movies.slice(1,2));await f.Home.show(f.page);await f.flush();
 const row=rendered(f.Home.root,'mylist');assert(row);assert.equal(row.querySelector('.mqh-card[data-id]').getAttribute('data-id'),f.movies[1].Id);
});

test('Watch It Again remains hidden until it reaches its existing minimum',async t=>{
 const f=await setup(t);f.set('rewatch',f.movies.slice(0,2));await f.Home.show(f.page);await f.flush();
 assert.equal(rendered(f.Home.root,'rewatch'),null);
 f.set('rewatch',f.movies.slice(0,3));await f.Home.show(f.page);await f.flush();
 assert.equal(rendered(f.Home.root,'rewatch').querySelectorAll('.mqh-card[data-id]').length,3);
});

test('a favorite added while the initial empty request is pending is loaded once that request settles',async t=>{
 const f=await runtime(t,{home:true}),page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();f.Prefs.rowsOn=()=>['mylist'];f.Data.hero=async()=>[];
 let finish,calls=0;f.Data.myList=()=>{calls++;return calls===1?new Promise(resolve=>{finish=resolve;}):Promise.resolve([f.movies[0]]);};
 await f.Home.show(page);await f.flush();assert.equal(calls,1);f.Home.markDirty('mylist');finish([]);await f.flush();
 assert.equal(calls,2);const row=rendered(f.Home.root,'mylist');assert(row);assert.equal(row.querySelector('.mqh-card[data-id]').getAttribute('data-id'),f.movies[0].Id);
});

test('closing See all Browse refreshes deferred Home live rows', async t => {
 const f = await setup(t);
 f.Browse.open('latestMovies');
 await f.flush();
 assert(f.Browse.isOpen());
 f.set('mylist', [f.movies[0]]);
 f.set('continue', [f.movies[1]]);
 f.set('rewatch', f.movies.slice(0, 3));
 f.Home.markDirty('mylist');
 f.Home.markDirty('continue');
 f.Home.markDirty('rewatch');
 await f.flush();
 assert.equal(rendered(f.Home.root, 'mylist'), null, 'dirty live rows stay deferred while Browse is open');
 f.Browse.close();
 await f.flush();
 assert.equal(rendered(f.Home.root, 'mylist').querySelector('.mqh-card[data-id]').dataset.id, f.movies[0].Id);
 assert.equal(rendered(f.Home.root, 'continue').querySelector('.mqh-card[data-id]').dataset.id, f.movies[1].Id);
 assert.equal(rendered(f.Home.root, 'rewatch').querySelectorAll('.mqh-card[data-id]').length, 3);
});

test('returning from native Favorites tab to Home tab 0 refreshes live rows', async t => {
 const f = await setup(t);
 const picker = f.el('div', { class: 'headerTabs' });
 const tabs = f.el('div', { is: 'emby-tabs' });
 picker.append(tabs);
 f.document.body.append(picker);
 const tab = f.Home.root.parentElement;
 tab.hidden = true;
 f.set('mylist', [f.movies[2]]);
 f.set('continue', [f.movies[1]]);
 f.Home.markDirty('mylist');
 f.Home.markDirty('continue');
 await f.flush();
 assert.equal(rendered(f.Home.root, 'mylist'), null);
 tab.hidden = false;
 tabs.dispatchEvent(new f.w.CustomEvent('tabchange', { detail: { selectedTabIndex: 0 } }));
 await f.flush();
 assert.equal(rendered(f.Home.root, 'mylist').querySelector('.mqh-card[data-id]').dataset.id, f.movies[2].Id);
 assert.equal(rendered(f.Home.root, 'continue').querySelector('.mqh-card[data-id]').dataset.id, f.movies[1].Id);
});

test('T-PERF-3 a live refresh leaves an unstarted offscreen row to its lazy loader',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false,config:{rows:[]}});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Prefs.rowsOn=()=>['continue','mylist'];
 let finishHero,reads=0;
 f.Data.hero=()=>new Promise(resolve=>{finishHero=resolve;});
 f.Data.continueWatching=async()=>f.movies.slice(0,1);
 f.Data.myList=async()=>{reads++;return f.movies.slice(1,2);};
 try{
  await f.Home.show(page);await f.flush();
  const root=f.Home.root,placeholder=root.querySelector('.mqh-row.mqh-skel[data-row="mylist"]');
  assert(placeholder&&f.Lazy.pending.has(placeholder),'My List still belongs to the lazy observer');
  assert.equal(reads,0);
  f.Home.refreshLive('mylist');await f.flush();
  assert.equal(reads,0,'a refresh must wait for the first lazy load');
  assert(placeholder.isConnected&&f.Lazy.pending.has(placeholder),'the original lazy slot remains mounted');
  await f.Lazy.load(placeholder);await f.flush();
  assert.equal(reads,1);
  assert.equal(rendered(root,'mylist').querySelector('.mqh-card[data-id]').dataset.id,f.movies[1].Id);
 }finally{finishHero?.();}
});

for(const change of ['account','hidden filter'])test('a hidden row cannot become visible after an in-flight '+change+' change',async t=>{
 const f=await setup(t);let finish,entered;const started=new Promise(resolve=>{entered=resolve;});
 f.Data.myList=()=>new Promise(resolve=>{finish=resolve;entered();});f.Home.refreshLive('mylist');await within(started, 10000, 'Waiting for started in check_empty_live_rows.cjs');
 const root=f.Home.root;if(change==='account')f.setUser('other');else f.Prefs.values.libsHidden=['movies'];
 finish([f.movies[0]]);await f.flush();
 assert.equal(rendered(root,'mylist'),null,'old results must not cross an actor or visibility change');
});
