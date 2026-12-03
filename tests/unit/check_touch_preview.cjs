'use strict';
// Touch behavior executes through the instrumented production runtime used by check_all.cjs.
const {test}=require('node:test'),assert=require('node:assert/strict'),{runtime}=require('../../tools/dom_runtime.cjs');
const {card:libraryCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');
function pointer(f, target, type, { timeStamp = f.w.performance.now(), ...props } = {}) {
 const e = new f.w.Event(type, { bubbles: true, cancelable: true });
 Object.defineProperty(e, 'timeStamp', { value: timeStamp });
 Object.assign(e, { pointerType: 'touch', pointerId: 7, isPrimary: true, clientX: 30, clientY: 30 }, props);
 target.dispatchEvent(e);
 return e;
}
function click(f,target,detail=1){const e=new f.w.MouseEvent('click',{bubbles:true,cancelable:true,detail});target.dispatchEvent(e);return e;}
function touch(f,target){pointer(f,target,'pointerdown');pointer(f,target,'pointerup');return click(f,target);}

function nativeCard(f){
 f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'});host.innerHTML=libraryCard('missing','Movie');const card=host.firstElementChild,link=card.querySelector('.cardOverlayContainer > a.cardImageContainer'),image=card.querySelector('.cardContent > .cardImageContainer');
 page.append(host);f.document.body.append(page);f.Pop.attach(page);return {page,host,card,link,image};
}

for(const failure of ['404','deleted','network'])test('missing native snapshot preserves one original tap after '+failure+' metadata failure',async t=>{
 let finish,started=0;
 const f=await runtime(t,{beforeRun(_w,client){client.getItem=()=>{started++;return new Promise((resolve,reject)=>{finish=()=>failure==='deleted'?resolve(null):reject(Object.assign(new Error(failure),{status:failure==='404'?404:0}));});};}});
 const {card,link}=nativeCard(f);let clicks=0;link.addEventListener('click',()=>clicks++);
 // A real hover may already be loading metadata when touch changes the input.
 f.Pop.open(card);await f.flush();assert.equal(started,1);assert.equal(f.Pop.node,null);
 const event=touch(f,link);assert.equal(event.defaultPrevented,false,'native default must survive');assert.equal(clicks,1);assert.equal(f.Pop.touchPending,false);
 finish();await f.flush();assert.equal(clicks,1,'failure cannot synthesize another click');assert.equal(f.Pop.node,null,'late response cannot create a touch preview');
 const escape=new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});let nativeEscape=0;f.document.body.addEventListener('keydown',()=>nativeEscape++);f.document.body.dispatchEvent(escape);assert.equal(escape.defaultPrevented,false);assert.equal(nativeEscape,1,'Escape reaches native UI');
});

test('missing Home item preserves its native card action without requesting metadata',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),art=card.querySelector('.mqh-art'),hit=card.querySelector('.mqh-hit');
 f.Items.delete(card.dataset.id);let loads=0,clicks=0;f.UserState.load=async()=>{loads++;return null;};hit.addEventListener('click',()=>clicks++);
 assert.equal(touch(f,art).defaultPrevented,false);await f.flush();assert.equal(clicks,1);assert.equal(loads,0);assert.equal(f.Pop.node,null);assert.equal(f.Pop.touchPending,false);
});

test('unrenderable synchronous snapshots preserve native action and clear pending on every early return',async t=>{
 const f=await runtime(t),{page,host,card,link,image}=nativeCard(f);f.LibraryHover.capture([{...f.movies[0],Id:'missing'}]);let clicks=0;link.addEventListener('click',()=>clicks++);
 const rect=card.getBoundingClientRect,originalHost=f.LibraryHover.host,originalBounds=f.Pop.previewHorizontalBounds;
 for(const failure of ['host','offscreen','bounds','menu','actor']){
  f.Pop.touchPending=true;
  if(failure==='host')f.LibraryHover.host=()=>null;
  if(failure==='offscreen')image.getBoundingClientRect=()=>({left:-300,right:-200,width:100,top:20,height:100});
  if(failure==='bounds')f.Pop.previewHorizontalBounds=()=>({left:0,right:0});
  if(failure==='menu')f.Pop.menu={cleanup(){}};
  if(failure==='actor')f.setUser('other');
  const node=f.Pop.open(card,'touch');assert.equal(node==null,true,failure);assert.equal(f.Pop.touchPending,false,failure);assert.equal(f.Pop.node,null,failure);
  f.Pop.menu=null;f.LibraryHover.host=originalHost;image.getBoundingClientRect=rect;f.Pop.previewHorizontalBounds=originalBounds;
  if(failure==='actor'){f.setUser('viewer');f.LibraryHover.capture([{...f.movies[0],Id:'missing'}]);}
 }
 assert.equal(clicks,0,'open never replays card actions');assert(page.contains(host));
});

test('touch preserves modified clicks and link download or new-context semantics',async t=>{
 const f=await runtime(t),{link}=nativeCard(f);f.LibraryHover.capture([{...f.movies[0],Id:'missing'}]);
 for(const props of [{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},{button:1}]){pointer(f,link,'pointerdown');pointer(f,link,'pointerup');const event=new f.w.MouseEvent('click',{bubbles:true,cancelable:true,detail:1,...props});link.dispatchEvent(event);assert.equal(event.defaultPrevented,false);assert.equal(f.Pop.node,null);}
 for(const [name,value]of [['target','_blank'],['download','movie']]){link.setAttribute(name,value);assert.equal(touch(f,link).defaultPrevented,false);assert.equal(f.Pop.node,null);link.removeAttribute(name);}
});

test('a loaded native touch snapshot survives enrichment rejection and Escape dismisses exactly once',async t=>{
 const f=await runtime(t),{link}=nativeCard(f);f.LibraryHover.capture([{...f.movies[0],Id:'missing'}]);f.LibraryHover.load=()=>Promise.reject(new Error('network unavailable'));
 assert.equal(touch(f,link).defaultPrevented,true);assert(f.Pop.node&&f.Pop.touchMode);assert.equal(f.Pop.touchPending,false);await f.flush();assert(f.Pop.node,'the synchronous preview remains usable');
 const escape=()=>{const e=new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});f.document.dispatchEvent(e);return e;};assert.equal(escape().defaultPrevented,true);assert.equal(f.Pop.node,null);assert.equal(f.document.activeElement,link);assert.equal(escape().defaultPrevented,false);
});

for (const phase of ['press', 'click']) {
 test('L-14 a wall-clock correction during the '+phase+' keeps a short tap usable', async t => {
  const f = await runtime(t, {clock: true}), {link} = nativeCard(f);
  f.LibraryHover.capture([{...f.movies[0], Id: 'missing'}]);
  const initialNow = f.w.Date.now;
  t.after(() => { f.w.Date.now = initialNow; });
  pointer(f, link, 'pointerdown');
  await f.advance(40);
  if (phase === 'click') pointer(f, link, 'pointerup');
  f.w.Date.now = () => initialNow() + 60_000;
  if (phase === 'press') pointer(f, link, 'pointerup');
  assert(click(f, link).defaultPrevented, 'the elapsed-time tap still opens its preview');
  assert(f.Pop.node?.classList.contains('mqh-pop--touch'));
 });
}

test('L-14 a backwards wall-clock correction cannot make a long press short', async t => {
 const f = await runtime(t, {clock: true}), {link} = nativeCard(f);
 f.LibraryHover.capture([{...f.movies[0], Id: 'missing'}]);
 const initialNow = f.w.Date.now;
 t.after(() => { f.w.Date.now = initialNow; });
 pointer(f, link, 'pointerdown');
 await f.advance(600);
 f.w.Date.now = () => initialNow() - 60_000;
 pointer(f, link, 'pointerup');
 assert(!click(f, link).defaultPrevented, 'the long press keeps the native action');
 assert.equal(f.Pop.node, null);
});

test('L-14 delayed dispatch still opens a preview for a short tap', async t => {
 const f = await runtime(t, { clock: true }), { link } = nativeCard(f);
 f.LibraryHover.capture([{ ...f.movies[0], Id: 'missing' }]);
 pointer(f, link, 'pointerdown');
 await f.advance(40);
 const timeStamp = f.w.performance.now();
 await f.advance(550);
 pointer(f, link, 'pointerup', { timeStamp });
 assert(click(f, link).defaultPrevented, 'the recorded short tap should open its preview');
 assert(f.Pop.node?.classList.contains('mqh-pop--touch'));
});

test('L-14 queued input preserves a long press when both handlers run together', async t => {
 const f = await runtime(t, { clock: true }), { link } = nativeCard(f);
 f.LibraryHover.capture([{ ...f.movies[0], Id: 'missing' }]);
 const timeStamp = f.w.performance.now();
 await f.advance(600);
 pointer(f, link, 'pointerdown', { timeStamp });
 pointer(f, link, 'pointerup');
 assert(!click(f, link).defaultPrevented, 'the original long press keeps its native action');
 assert.equal(f.Pop.node, null);
});

test('a synchronous touch rendering exception preserves native action and removes partial preview',async t=>{
 const f=await runtime(t),{card,link}=nativeCard(f);f.LibraryHover.capture([{...f.movies[0],Id:'missing'}]);let clicks=0;link.addEventListener('click',()=>clicks++);
 for(const method of ['build','positionPreview']){
  const original=f.Pop[method];
  let failedContent;
  f.Pop[method]=(...args)=>{if(method==='build')failedContent=args[3];throw new Error('render failure');};
  assert.equal(touch(f,link).defaultPrevented,false,method);assert.equal(f.Pop.node,null,method);assert.equal(f.document.querySelector('.mqh-pop'),null,method);assert.equal(f.Pop.touchPending,false,method);assert.equal(f.Pop.touchReturnFocus,null,method);f.Pop[method]=original;
  if(method==='build')assert(failedContent?.aborted,'a failed build must retire its content lifetime');
 }
 assert.equal(clicks,2,'one original native activation per failed rendering attempt');assert(card.contains(link));
});

test('loaded touch snapshot metadata cannot resurrect after actor, route, detach, Escape or scroll teardown',async t=>{
 for(const reason of ['actor','route','detach','escape','scroll']){
  // Each teardown begins with independently loaded actor-owned preferences.
  const f=await runtime(t),{page,host,card,link}=nativeCard(f);await f.flush();
  f.LibraryHover.capture([{...f.movies[0],Id:'missing'}]);let resolve;f.LibraryHover.load=()=>new Promise(r=>{resolve=r;});assert(touch(f,link).defaultPrevented);assert(f.Pop.node);
  if(reason==='actor')f.setUser('other');if(reason==='route')f.w.location.hash='#/other';if(reason==='detach')page.remove();if(reason==='escape')f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));if(reason==='scroll')f.w.dispatchEvent(new f.w.Event('scroll'));
  f.Pop.cancel();f.Pop.close(true);resolve({...f.movies[0],Id:'missing',Overview:'Late response'});await f.flush();assert.equal(f.Pop.node,null,reason);assert.equal(f.Pop.touchPending,false,reason);
  assert(host.contains(card));
 }
});
test('touch artwork first activation previews, second source activation opens details, close and Escape restore focus',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),hit=card.querySelector('.mqh-hit'),art=card.querySelector('.mqh-art');assert(hit&&art);let native=0;hit.addEventListener('click',()=>native++);
 const calls=[],homeClick=f.Browse.homeClick,onClick=f.Browse.onClick;
 f.Browse.homeClick=function(event){calls.push(['homeClick',this,event.target]);return homeClick.call(this,event);};
 f.Browse.onClick=function(event){calls.push(['onClick',this,event.target]);return onClick.call(this,event);};
 const accepted=touch(f,art);
 assert.equal(accepted.defaultPrevented,true);
 assert.equal(calls.length,0,'the accepted preview click must not reach Browse');
 f.Pop.dismissTouch();
 const nativeLink=f.el('a',{href:'#native'});
 f.document.body.append(nativeLink);
 click(f,nativeLink);
 assert.deepEqual(calls.map(([method,receiver,target])=>[method,receiver===f.Browse,target===nativeLink]),[['homeClick',true,true],['onClick',true,true]]);

 assert(touch(f,art).defaultPrevented);assert(f.Pop.node&&f.Pop.touchMode);assert.equal(native,0);assert.equal(f.document.activeElement,f.Pop.node.querySelector('.mqh-pop-close'));
 let details=0;f.Pop.node.querySelector('.mqh-pop-art').addEventListener('click',e=>{e.preventDefault();details++;});assert(touch(f,art).defaultPrevented);assert.equal(details,1);assert.equal(native,0);
 f.Pop.dismissTouch();assert.equal(f.Pop.node,null);assert.equal(f.document.activeElement,hit);
 touch(f,art);assert(f.Pop.node);const key=new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});f.document.dispatchEvent(key);assert(key.defaultPrevented);assert.equal(f.Pop.node,null);assert.equal(f.document.activeElement,hit);
 touch(f,art);assert(f.Pop.node);click(f,f.Pop.node.querySelector('.mqh-pop-close'));assert.equal(f.Pop.node,null);
});
test('dismissing a touch preview after its source control is removed does not focus a detached control',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),hit=card.querySelector('.mqh-hit'),art=card.querySelector('.mqh-art');
 assert(touch(f,art).defaultPrevented);const close=f.Pop.node.querySelector('.mqh-pop-close');assert.equal(f.document.activeElement,close);
 let returned=0;hit.focus=()=>{returned++;};hit.remove();close.click();
 assert.equal(f.Pop.node,null);assert.equal(returned,0);assert.notEqual(f.document.activeElement,hit);
});
test('M-4 a retired touch Close button cannot dismiss a replacement preview', async t => {
 const f = await runtime(t, { home: true });
 const [first, second] = f.document.querySelectorAll('.mqh-row[data-row="latestMovies"] .mqh-card');
 assert(first && second);
 assert(touch(f, first.querySelector('.mqh-art')).defaultPrevented);
 const retired = f.Pop.node.querySelector('.mqh-pop-close');
 f.Pop.close(true);
 assert.equal(retired.isConnected, false);

 assert(touch(f, second.querySelector('.mqh-art')).defaultPrevented);
 const current = f.Pop.node;
 const close = current.querySelector('.mqh-pop-close');
 assert.equal(f.document.activeElement, close);
 retired.click();
 assert.equal(f.Pop.node === current, true, 'the old Close button must leave the current popup open');
 assert.equal(f.document.activeElement, close);

 close.click();
 assert.equal(f.Pop.node, null);
 assert.equal(f.document.activeElement, second.querySelector('.mqh-hit'));
});
test('native labels, keyboard and selection remain native; touch movement, cancellation and long press never open',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),art=card.querySelector('.mqh-art'),hit=card.querySelector('.mqh-hit');let activations=0;hit.addEventListener('click',()=>activations++);
 // These synthetic subsequent clicks exercise the native fallback if one is delivered;
 // they do not claim a real canceled gesture emits a compatibility click.
 function nativeClick(label){const before=activations,e=click(f,art);assert.equal(e.defaultPrevented,false,label+' must retain native click');assert.equal(activations,before+1,label+' reaches exactly one native handler');assert.equal(f.Pop.node,null,label+' must not create preview');}
 pointer(f,art,'pointerdown');pointer(f,art,'pointermove',{clientY:80});pointer(f,art,'pointerup');nativeClick('movement');
 pointer(f,art,'pointerdown');pointer(f,art,'pointercancel');pointer(f,art,'pointerup');nativeClick('pointercancel');
 pointer(f,art,'pointerdown');await f.advance(600);pointer(f,art,'pointerup');nativeClick('long press');
 pointer(f,art,'pointerdown');const menu=art.dispatchEvent(new f.w.MouseEvent('contextmenu',{bubbles:true,cancelable:true}));assert.equal(menu,true,'native context menu remains available');pointer(f,art,'pointerup');nativeClick('contextmenu');
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');const keyboard=click(f,art,0);assert.equal(keyboard.defaultPrevented,false);assert.equal(f.Pop.node,null);assert.equal(activations,5);
 const label=f.el('a',{class:'mqh-meta-line',href:'#label'});card.append(label);assert(!touch(f,label).defaultPrevented);assert.equal(f.Pop.node,null);
 const library=f.el('div',{class:'mqh-card mqh-card--library','data-id':'library'},f.el('button',{class:'mqh-hit'},f.el('span',{class:'mqh-art'})));f.Home.root.append(library);assert(!touch(f,library.querySelector('.mqh-art')).defaultPrevented);assert.equal(f.Pop.node,null);
});
test('mouse pointer departure closes hover while touch departure preserves touch preview; scroll and outside mouse dismiss',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),art=card.querySelector('.mqh-art');f.Pop.show(card,f.Items.get(card.dataset.id),false);assert(f.Pop.node);pointer(f,f.Pop.node,'pointerleave',{pointerType:'mouse',relatedTarget:f.Home.root});await f.advance(120);assert.equal(f.Pop.node,null);
 touch(f,art);assert(f.Pop.node);pointer(f,f.Pop.node,'pointerleave',{relatedTarget:f.Home.root});await f.advance(120);assert(f.Pop.node);pointer(f,f.Home.root,'pointerdown',{pointerType:'mouse'});assert.equal(f.Pop.node,null);
 touch(f,art);assert(f.Pop.node);f.w.dispatchEvent(new f.w.Event('scroll'));assert.equal(f.Pop.node,null);await f.advance(160);
});
test('touch without native snapshot queues no metadata across account, route, unmount, Escape and scroll',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'});host.innerHTML=libraryCard('movie0','Movie');const card=host.firstElementChild;page.append(host);f.document.body.append(page);f.Pop.attach(page);f.LibraryHover.peek=()=>null;
 let loads=0;f.LibraryHover.load=async()=>{loads++;return f.movies[0];};
 for(const kind of ['account','route','unmount','escape','scroll']){f.Pop.cancel();f.Pop.touchPending=true;assert.equal(f.Pop.open(card,'touch'),null);assert.equal(f.Pop.touchPending,false);if(kind==='account')f.setUser('other');if(kind==='route')f.w.location.hash='#/other';if(kind==='unmount')card.remove();if(kind==='escape'){const key=new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});f.document.dispatchEvent(key);assert.equal(key.defaultPrevented,false);}if(kind==='scroll')f.w.dispatchEvent(new f.w.Event('scroll'));await f.flush();assert.equal(f.Pop.node,null,kind+' resurrected preview');if(kind==='account')f.setUser('viewer');if(kind==='route')f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';if(kind==='unmount')host.append(card);if(kind==='scroll')await f.advance(160);}
 assert.equal(loads,0,'touch cannot schedule a late preview behind native navigation');
});
test('native artwork honors controls and selection while metadata snapshot opens a touch preview',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'});host.innerHTML=libraryCard('movie0','Movie');const card=host.firstElementChild,link=card.querySelector('.cardOverlayContainer > a.cardImageContainer');card.querySelector('.cardBox').append(f.el('div',{class:'cardText'},f.el('a',{href:'#title',text:'Title'})));page.append(host);f.document.body.append(page);f.Pop.attach(page);f.LibraryHover.capture(f.movies);
 assert.equal(f.Pop.touchArtworkFor(card.querySelector('.cardText a')),null);assert.equal(f.Pop.touchArtworkFor(card.querySelector('button[data-action="menu"]')),null);assert.equal(f.Pop.touchArtworkFor(link),card);
 card.classList.add('multiSelectActive');assert.equal(f.Pop.touchArtworkFor(link),null);card.classList.remove('multiSelectActive');
 assert(touch(f,link).defaultPrevented);assert(f.Pop.node&&f.Pop.touchMode);assert(f.Pop.node.classList.contains('mqh-pop--library'));const shown=f.Pop.node,focused=f.document.activeElement;assert(shown.contains(focused));f.w.dispatchEvent(new f.w.Event('resize'));assert.equal(f.Pop.node,null,'resize closes the preview');
});
test('outside touch cancels a pending request while preview controls do not',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),art=card.querySelector('.mqh-art');touch(f,art);assert(f.Pop.node);const popup=f.Pop.node,control=popup.querySelector('.mqh-pop-art');let delegated=0;popup.addEventListener('click',e=>{if(e.target.closest('.mqh-pop-art'))delegated++;});const event=touch(f,control);assert.equal(event.defaultPrevented,false,'preview details retain native delegated handling');assert.equal(delegated,1,'preview control reaches delegated handler exactly once');assert.equal(f.Pop.node,popup,'preview stays open until native navigation');f.Pop.cancel();f.Pop.close(true);
 f.Pop.touchPending=true;pointer(f,f.document.body,'pointerdown');pointer(f,f.document.body,'pointerup');click(f,f.document.body);assert.equal(f.Pop.touchPending,false);
});

test('native separate artwork link previews on touch while title, controls and non-touch activation remain native',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'}),card=f.el('div',{class:'card','data-id':'movie0','data-type':'Movie'});
 const scalable=f.el('div',{class:'cardScalable'}),content=f.el('div',{class:'cardContent'}),image=f.el('div',{class:'cardImageContainer coveredImage'}),link=f.el('a',{href:'#/details?id=movie0'}),child=f.el('span'),button=f.el('button',{'data-action':'play'}),title=f.el('a',{href:'#/movies?topParentId=movies'});link.append(child,button);content.append(image);scalable.append(f.el('div',{class:'cardPadder'}),content,link);card.append(f.el('div',{class:'cardBox'},scalable),f.el('div',{class:'cardText'},title));host.append(card);page.append(host);f.document.body.append(page);f.Pop.attach(page);f.LibraryHover.capture(f.movies);
 const detailsHref='/web/index.html#/details?parentId=movies%2Fcurated&id=movie0&serverId=server&context=collection&playlistItemId=entry%2B1';link.setAttribute('href',detailsHref);card.setAttribute('data-context','collection');card.setAttribute('data-parentid','movies/curated');
 let native=0;link.addEventListener('click',()=>native++);assert.equal(f.Pop.touchArtworkFor(child),card);assert(touch(f,child).defaultPrevented);assert(f.Pop.node&&f.Pop.touchMode);assert.equal(native,0);
 const details=f.Pop.node.querySelector('.mqh-pop-art');assert.equal(details.getAttribute('href'),detailsHref,'preview keeps the entire native sibling link');assert.equal(details.getAttribute('data-context'),'collection');assert.equal(details.getAttribute('data-parentid'),'movies/curated');
 f.Pop.dismissTouch();assert(!touch(f,title).defaultPrevented);assert.equal(f.Pop.node,null);
 assert(!touch(f,button).defaultPrevented);assert.equal(f.Pop.node,null);
 assert(!click(f,link,0).defaultPrevented);assert(!click(f,link,1).defaultPrevented);assert.equal(f.Pop.node,null);
 pointer(f,child,'pointerdown');await f.advance(600);pointer(f,child,'pointerup');assert(!click(f,child).defaultPrevented);assert.equal(f.Pop.node,null);
 pointer(f,child,'pointerdown');pointer(f,child,'pointermove',{clientX:80});pointer(f,child,'pointerup');assert(!click(f,child).defaultPrevented);assert.equal(f.Pop.node,null);
 link.href='/web/index.html#/details?parentId=movies&id=movie0&serverId=server';assert.equal(f.Pop.touchArtworkFor(link),card);link.href='#/details?ID=movie0';assert.equal(f.Pop.touchArtworkFor(link),null);link.setAttribute('href','http://[');assert.equal(f.Pop.touchArtworkFor(link),null);link.href='#/details?id=other';assert.equal(f.Pop.touchArtworkFor(link),null);link.href='https://other.test/#/details?id=movie0';assert.equal(f.Pop.touchArtworkFor(link),null);link.href='#/details?id=movie0';link.setAttribute('data-action','play');assert.equal(f.Pop.touchArtworkFor(link),null);link.removeAttribute('data-action');content.append(link);assert.equal(f.Pop.touchArtworkFor(link),null);scalable.append(link);image.remove();assert.equal(f.Pop.touchArtworkFor(link),null);await f.flush();
});
