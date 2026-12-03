const {test}=require('node:test'),assert=require('node:assert/strict');const {runtime}=require('../../tools/dom_runtime.cjs');
const event=(f,node,type,props={})=>{const e=new f.w.Event(type,{bubbles:true,cancelable:true});if(type.startsWith('pointer'))e.pointerType='mouse';Object.assign(e,props);node.dispatchEvent(e);return e;};
const gate=()=>{let resolve;const promise=new Promise(a=>resolve=a);return {promise,resolve};};
test('missing component options and absent image labels retain safe defaults',async t=>{
 const f=await runtime(t);const logo=f.img('/missing','mqh-art-logo'),holder=f.el('div',{},logo);f.document.body.append(holder);event(f,logo,'error');assert.equal(holder.textContent,'');assert.equal(f.Look.tokens({})['--mq-accent-rgb'],'229 9 20');assert(f.buildCard(f.movies[0],'landscape').dataset.id);
});
test('native hover context switching, pointer departure and queued stale menu callbacks preserve ownership',async t=>{
 const f=await runtime(t,{home:true});const cards=f.document.querySelectorAll('.mqh-card[data-id]'),card=cards[0];f.Pop.show(card,f.Items.get(card.dataset.id),false);event(f,card,'pointerout',{relatedTarget:card.firstElementChild});assert(f.Pop.node);event(f,f.Pop.node,'pointerleave',{relatedTarget:f.Home.root});await f.advance(120);assert.equal(f.Pop.node,null);
 event(f,card,'pointerout',{relatedTarget:card.firstElementChild});assert.equal(f.Pop.node,null);f.Pop.show(card,f.Items.get(card.dataset.id),false);event(f,cards[1],'contextmenu');assert.equal(f.Pop.node,null);f.Pop.show(card,f.Items.get(card.dataset.id),false);
 const before=new Set(f.timers.keys());f.Pop.holdForMenu();
 const pending=[...f.timers].filter(([id,task])=>!before.has(id)&&task.at===f.w.Date.now()+15000);
 assert.equal(pending.length,1,'the native menu has one loading timeout');
 const stale=pending[0][1].fn;f.Pop.close(true);f.Pop.show(card,f.Items.get(card.dataset.id),false);f.Pop.holdForMenu();const active=f.Pop.menu;stale();assert.equal(f.Pop.menu,active);
});
test('missing hover artwork and native badges without counts keep controls functional',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';const page=f.el('div',{class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'}),card=f.el('div',{class:'card','data-id':'movie0','data-type':'Movie'});host.append(card);page.append(host);f.document.body.append(page);f.Pop.attach(page);const node=f.Pop.show(card,f.movies[0],true);assert(node);node.querySelector('.mqh-native-indicators').append(f.el('span',{class:'mqh-native-count',text:'4'}));node.querySelector('.mqh-watched').click();await f.flush();assert(node.querySelector('.mqh-native-count').hidden);
 const pending=gate();f.client.getItem=()=>pending.promise;f.LibraryHover.capture([{Id:'show0',Type:'Series',Name:'Show'}]);card.dataset.id='show0';card.dataset.type='Series';f.Pop.pointer={x:100,y:100};f.Pop.open(card);f.Pop.close(true);f.LibraryHover.requests.clear();pending.resolve({...f.series[0],ChildCount:1});await f.flush();assert.equal(f.Pop.node,null);const preview=f.Pop.build({...f.series[0],ChildCount:1});assert(preview.textContent.includes('1 season'));
 f.Data.nextUpFor=async()=>({...f.episode,UserData:{PlaybackPositionTicks:1}});const show=f.Pop.build(f.series[0]);await f.flush();assert(show.querySelector('[data-action="resume"]'));
});
test('fixed preview origins account for explicit native transform defaults and empty border/scroll offsets',async t=>{
 const f=await runtime(t);const host=f.el('div');f.document.body.append(host);Object.assign(host.style,{transform:'none',perspective:'none',filter:'none',contain:'layout'});const offset=f.Pop.fixedOrigin(host);assert.equal(offset.left,0);assert.equal(offset.top,0);
 f.w.history.replaceState({},'','/');assert(f.Pop.pageKey().endsWith('?'));assert.equal(f.Browse.hashParts(),null);
});
test('Customize handles missing private defaults, standard look and ordinary middle-tab navigation',async t=>{
 const f=await runtime(t,{home:true,config:{userHomeOptOut:false,rows:['latestMovies']}});f.PrivateSettings.loadedFor='viewer';f.PrivateSettings.defaultHidden=null;await f.Customize.show();await f.flush();const panel=f.document.querySelector('.mqx-panel');assert(!panel.querySelector('[aria-label="Velvetfin home"]'));assert(!panel.querySelector('[aria-label="Streaming services"]'));const lib=panel.querySelector('[aria-label="Libraries"] button');lib.click();panel.querySelector('#mqx-sec-libraries .mqx-link').click();lib.click();const focus=panel.querySelectorAll('button,input');focus[3].focus();const key=event(f,f.document,'keydown',{key:'Tab'});assert(!key.defaultPrevented);panel.querySelector('.mqx-done').click();await f.flush();assert.equal(f.Prefs.values.libsHidden.length,1);
});
test('feed methods are harmless before mounting and accept saved valid sort/filter choices',async t=>{
 const f=await runtime(t);f.Browse.open('latestMovies');f.Browse.close();f.Browse.setTitle('Title');f.Browse.change({sort:'name'});await f.Browse.load();f.Browse.watch();f.Browse.paint();assert.equal(f.Browse.node,null);
 f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:gems',JSON.stringify({sort:'name',type:'Movie'}));const state=f.Browse.fresh('gems',f.BROWSE.resolve('gems'));assert.equal(state.sort,'name');assert.equal(state.type,'Movie');
 const def={...f.BROWSE.resolve('continue'),types:[['','All'],['Movie','Movies']]};const node=f.Browse.build('continue',def,state);assert(!node.querySelector('[aria-label="Sort"]'));assert(node.querySelector('[aria-label="Show"]'));f.Browse.def=def;f.Browse.state={...state,sort:'relevance'};assert(!f.Browse.params().SortBy);
});
test('incomplete feeds show known rows and update counts, filters and scroll without duplicate loads',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false});const response=gate();f.Data.page=()=>response.promise;f.Browse.open('latestMovies');await f.Browse.load();assert(f.Browse.state.loading);response.resolve({items:[f.movies[0]],next:1,done:false,total:null});await f.flush();assert.equal(f.Browse.node._ui.sub.textContent,'Showing 1');assert.equal(f.Browse.countLabel(1),'1 movie');
 f.Browse.state.error=true;f.Browse.paint();assert.equal(f.Browse.node._ui.sub.textContent,'Showing 1');f.Browse.state.error=false;
 const selected=f.Browse.node.querySelector('[aria-checked="true"]');selected.click();await f.flush();assert.equal(f.Browse.state.sort,'added');assert.equal(f.Browse.state.order,'asc');
 f.Browse.onScroll();f.Browse.freeze();f.Browse.onScroll();f.Browse.freeze();f.Browse.node.hidden=true;f.Browse.frozen=false;f.Browse.onScroll();f.Browse.freeze();f.Browse.node.hidden=false;
 f.Browse.restoreScroll(240,f.Browse.state);f.Browse.state={...f.Browse.state};await f.advance(800);assert(f.Browse.frozen);f.Browse.frozen=false;
 f.Browse.node._ui.grid.getBoundingClientRect=()=>({top:-100});f.w.scrollY=300;let scrolled;f.w.scrollTo=(_,y)=>scrolled=y;f.Browse.change({sort:'name'});await f.flush();assert.equal(scrolled,176);
});
test('feed restoration supports untitled pending pages, missing native history and detached hosts',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false});f.Browse.open('latestMovies');await f.flush();const state=f.Browse.state;assert(!state.done);f.Browse.detach();f.Browse.open('latestMovies',{fromUrl:true});await f.flush();assert(!f.Browse.state.done);assert.equal(f.Browse.state.items.length,state.items.length);
 f.Browse.sync();f.Browse.last=null;f.Browse.sync({shown:true});await f.advance(800);const oldBack=f.w.history.back;f.w.history.back=()=>{f.w.history.replaceState({},'','#/other');};f.Browse.close();await f.advance(700);f.w.history.back=oldBack;assert(f.Browse.node);
 f.Browse.node.remove();f.Browse.close({fromUrl:true});assert.equal(f.Browse.node,null);f.Browse.open('continue');await f.flush();assert(f.Browse.state.done);f.Browse.detach();f.Browse.open('continue',{fromUrl:true});await f.flush();assert(f.Browse.state.done);
});
test('feed early mounting without a hero and empty provider results retains sensible page state',async t=>{
 const f=await runtime(t);const root=f.el('div',{class:'mqh-root'});f.document.body.append(root);f.Home.root=root;f.w.history.replaceState({},'','/');f.Data.because=async()=>({});f.Browse.open('because');await f.flush();assert.equal(f.Browse.path,null);assert.equal(f.Browse.state.items.length,0);assert(f.Browse.state.done);f.Browse.close({fromUrl:true});assert.equal(f.Browse.node,null);
 f.Data.because=async()=>null;f.Browse.open('because');await f.flush();assert.equal(f.Browse.state.items.length,0);f.Browse.last={};f.Browse.state.done=true;await f.Browse.load();assert(!f.Browse.state.loading);
});
test('replaced native markup and a cleared home cache tolerate pending live-row updates',async t=>{
 const f=await runtime(t,{home:true});const row=f.Home.root.querySelector('[data-row="mylist"]');row.replaceWith(row.cloneNode(true));const pending=gate();f.Data.myList=()=>pending.promise;f.Home.refreshLive();f.Home.cache=null;pending.resolve([]);await f.flush();assert(f.Home.root.querySelector('[data-row="mylist"]'));
 f.Home.cache={uid:'viewer',at:f.w.Date.now(),rows:{},key:'viewer||bar'};delete f.Home.root._mqhHero;f.Home.hero=null;await f.Home.show(f.document.querySelector('#indexPage'));await f.flush();assert(f.Home.root.isConnected);
 const root=f.Home.root;event(f,root,'pointerout',{relatedTarget:root});assert.equal(f.Pop.node,null);
});
test('late paged responses and nonintersecting sentinels do not alter reset navigation state',async t=>{
 const f=await runtime(t,{home:true,autoIntersect:false});const pending=gate();f.Data.page=()=>pending.promise;f.Browse.open('latestMovies');f.Browse.last=null;pending.resolve({items:[f.movies[0]],next:1,done:false,total:2});await f.flush();assert.equal(f.Browse.last,null);assert.equal(f.Browse.state.items.length,1);const oldRequests=f.requests.length;f.Browse.io.fn([{isIntersecting:false}],f.Browse.io);assert.equal(f.requests.length,oldRequests);
});
test('modal Tab advances inside its controls and foreign-server metadata cannot select a layout',async t=>{
 const f=await runtime(t);const page=f.document.querySelector('#itemDetailPage');f.Details.prepare(page,{id:'movie0'});f.Details.apply(f.movies[0]);const button=[...page.querySelectorAll('.mq-detail-collection-button')].find(n=>n.textContent==='Details');button.click();const panel=f.Details.modal.panel;panel.querySelector('.mq-detail-modal-body').append(f.el('button',{text:'Another action'}));const close=panel.querySelector('.mq-detail-modal-close');close.focus();assert(event(f,f.document,'keydown',{key:'Tab'}).defaultPrevented);assert.notEqual(f.document.activeElement,close);assert(panel.contains(f.document.activeElement));f.Details.closeModal();f.Items.set('foreign',{Id:'foreign',Type:'Movie',ServerId:'other-server'});f.Details.prepare(page,{id:'foreign'});assert(!page.classList.contains('mq-detail-known'));
});
test('preview page identity handles empty relative URL components and ignores feed-only changes',()=>{
 const f=require('../../tools/test_support.cjs').setup();f.location.pathname='';f.location.search='';f.location.hash='';assert.equal(f.Pop.pageKey(),'?');f.location.hash='#/home?mq=latestMovies';assert.equal(f.Pop.pageKey(),'#/home?');
});
