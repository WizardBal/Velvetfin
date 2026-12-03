'use strict';
// proves: VF-0024
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

function ownerName(f){
 const api=f.w.ApiClient,client=api===f.client?'original-client':'replacement-client';
 return [api.getCurrentUserId(),api.serverId(),client].join('|');
}
function itemFor(f){
 const owner=ownerName(f);
 return Object.assign({},f.movies[0],{Id:'browse-owner-'+owner,Name:'Browse owner '+owner,ImageTags:{Primary:'primary-'+owner,Logo:'logo-'+owner},BackdropImageTags:['backdrop-'+owner]});
}
async function openFeed(t){
 const f=await runtime(t,{home:true,config:{rows:[]}}),calls=[];
 f.Data.page=async()=>{const item=itemFor(f);calls.push({owner:ownerName(f),item});return{items:[item],next:1,done:true,total:1};};
 f.w.history.replaceState({},'','#/home?mq=latestMovies');
 f.Browse.sync();await f.flush();
 assert.equal(calls.length,1,'opening the feed URL loads its page once');
 assert(f.Browse.node?.isConnected);
 assert.equal(f.Browse.node.querySelector('.mqh-grid .mqh-card[data-id]')?.dataset.id,calls[0].item.Id);
 return{f,calls};
}

for(const change of ['user','client'])test('detached Browse restore after '+change+' change fetches current-owner metadata',async t=>{
 const {f,calls}=await openFeed(t),oldItem=calls[0].item;
 f.Browse.detach();
 assert.equal(f.Browse.node,null);
 if(change==='user')f.setUser('other');
 else f.w.ApiClient={...f.client};
 for(const tick of f.intervals)tick();
 await f.flush();

 const restored=f.Browse.node;
 assert(restored?.isConnected,'the URL feed is restored after Home rebuilds');
 const cards=Array.from(restored.querySelectorAll('.mqh-grid .mqh-card[data-id]'));
 assert.equal(cards.length,1);
 assert(!cards.some(card=>card.dataset.id===oldItem.Id),'the restored feed does not show the previous actor card');
 assert.equal(calls.length,2,'the restored feed requests data for the current actor');
 assert.notEqual(calls[1].owner,calls[0].owner);
 assert.equal(cards[0].dataset.id,calls[1].item.Id);
 assert.notEqual(cards[0].dataset.id,oldItem.Id,'the old actor card is not restored');
 assert.equal(cards[0].querySelector('.mqh-hit').getAttribute('aria-label'),calls[1].item.Name);
 assert.equal(calls[1].owner,ownerName(f));
});

test('same-actor Details/back restores the cached feed without another page request',async t=>{
 const {f,calls}=await openFeed(t),cachedItem=calls[0].item;
 const cachedState=f.Browse.state;
 f.w.history.replaceState({},'','#/details?id='+encodeURIComponent(cachedItem.Id));
 f.Browse.sync();
 assert(f.Browse.node?.isConnected,'the feed remains available behind the details route');
 f.Browse.detach();
 f.w.history.replaceState({},'','#/home?mq=latestMovies');
 f.Browse.sync();await f.flush();

 assert.equal(calls.length,1,'returning as the same actor reuses the cached page');
 assert(f.Browse.node?.isConnected);
 const cards=Array.from(f.Browse.node.querySelectorAll('.mqh-grid .mqh-card[data-id]'));
 assert.equal(cards.length,1);
 assert.equal(cards[0].dataset.id,cachedItem.Id);
 assert.equal(f.Browse.state.items[0].Name,cachedItem.Name);
 assert(f.Browse.state.items.length===cachedState.items.length);
});

test('same-actor back after sorting restores the changed feed and its scroll without another page request',async t=>{
 const {f,calls}=await openFeed(t);
 f.Browse.change({sort:'name'});await f.flush();assert.equal(calls.length,2);
 f.w.scrollY=420;f.Browse.onScroll();
 f.Browse.detach();f.Browse.sync();await f.flush();
 assert.equal(calls.length,2,'sorting keeps an owned cache for the return trip');
 assert.equal(f.Browse.state.sort,'name');assert.equal(f.Browse.last.scrollY,420);
 assert.equal(f.Browse.node.querySelector('.mqh-grid .mqh-card[data-id]')?.dataset.id,calls[1].item.Id);
});

for(const actor of [undefined])test('a remembered feed with absent actor '+actor+' reloads instead of throwing',async t=>{
 const {f,calls}=await openFeed(t);f.Browse.last.actor=actor;
 f.Browse.detach();f.Browse.sync();await f.flush();
 assert.equal(calls.length,2,'an unowned cache requires a fresh page');
 assert(f.Browse.node?.isConnected);
 assert.equal(f.Browse.node.querySelector('.mqh-grid .mqh-card[data-id]')?.dataset.id,calls[1].item.Id);
});

for(const change of ['user'])test('sorting a fetched-once feed before the '+change+' monitor tick cannot relabel old cached titles',async t=>{
 const f=await runtime(t,{home:true,config:{rows:[]}}),calls=[];
 f.Data.recent=async()=>{const item=itemFor(f);calls.push(item);return[item];};
 f.w.history.replaceState({},'','#/home?mq=recent');f.Browse.sync();await f.flush();
 assert.equal(calls.length,1);const old=calls[0],page=f.document.querySelector('#indexPage');
 f.setUser('other');
 f.Browse.change({sort:'name'});await f.flush();
 f.Browse.detach();await f.Home.show(page);await f.flush();
 assert(f.Browse.node?.isConnected);
 const cards=Array.from(f.Browse.node.querySelectorAll('.mqh-grid .mqh-card[data-id]'));
 assert(!cards.some(card=>card.dataset.id===old.Id),'No previous actor metadata survives the sort and restore');
 assert(calls.length>=2,'The current actor receives a fresh fetched-once result');
 assert.equal(cards[0]?.dataset.id,itemFor(f).Id);
});

test('sorting after sign-out clears the old private feed without another metadata request',async t=>{
 const {f,calls}=await openFeed(t);f.setUser(null);f.Browse.change({sort:'name'});
 await f.flush();assert.equal(f.Browse.node,null);assert.equal(f.Home.root,null);assert.equal(calls.length,1);
});

test('sorting an unowned remembered feed rebuilds its page instead of retaining fetched data',async t=>{
 const {f,calls}=await openFeed(t),old=f.Browse.state;f.Browse.last=null;
 f.Browse.change({sort:'name'});await f.flush();
 assert(f.Browse.node?.isConnected);assert.notEqual(f.Browse.state,old);assert.equal(calls.length,2);
 assert(f.Data.sessionLifetime.isActive(f.Browse.last.actor));
});

test('a queued sort after native Home removal and sign-out cannot revive detached private content',async t=>{
 const {f,calls}=await openFeed(t),oldRoot=f.Home.root;oldRoot.remove();f.Home.root=null;f.setUser(null);
 f.Browse.change({sort:'name'});await f.flush();
 assert.equal(f.Browse.node,null);assert.equal(f.Browse.last,null);assert.equal(f.Home.root,null);
 assert.equal(calls.length,1);assert.equal(oldRoot.querySelector('.mqh-browse'),null);
});
