'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),{runtime}=require('../../tools/dom_runtime.cjs');
const {card:libraryCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');

function pointer(f,target,type,options={}) {
 const event=new f.w.Event(type,{bubbles:true,cancelable:true});
 Object.defineProperty(event,'timeStamp',{value:f.w.performance.now()});
 Object.assign(event,{pointerType:'touch',pointerId:1,isPrimary:true,clientX:20,clientY:20},options);
 target.dispatchEvent(event);
}
function click(f,target) {
 const event=new f.w.MouseEvent('click',{bubbles:true,cancelable:true,detail:1});
 target.dispatchEvent(event);return event;
}

test('touch preview respects movement, duration, and click timing boundaries',async t=>{
 const f=await runtime(t,{home:true}),art=f.document.querySelector('.mqh-card[data-id] .mqh-art');
 pointer(f,art,'pointerdown');pointer(f,art,'pointermove',{clientX:30});await f.advance(499);pointer(f,art,'pointerup');
 assert(click(f,art).defaultPrevented);assert(f.Pop.node);
 f.Pop.dismissTouch();
 pointer(f,art,'pointerdown');pointer(f,art,'pointermove',{clientX:31});pointer(f,art,'pointerup');
 assert(!click(f,art).defaultPrevented);assert.equal(f.Pop.node,null);
 pointer(f,art,'pointerdown');await f.advance(500);pointer(f,art,'pointerup');
 assert(!click(f,art).defaultPrevented);assert.equal(f.Pop.node,null);
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');await f.advance(901);
 assert(!click(f,art).defaultPrevented);assert.equal(f.Pop.node,null);
});

test('unrelated pointer moves and cancels are ignored, but unrelated pointerup discards the gesture',async t=>{
 const f=await runtime(t,{home:true}),cards=f.document.querySelectorAll('.mqh-card[data-id]'),art=cards[0].querySelector('.mqh-art'),other=cards[1].querySelector('.mqh-art');
 pointer(f,art,'pointerdown',{isPrimary:false});pointer(f,art,'pointerup');assert(!click(f,art).defaultPrevented);
 pointer(f,art,'pointerdown');pointer(f,art,'pointermove',{pointerId:2,clientX:80});pointer(f,art,'pointercancel',{pointerId:2});pointer(f,art,'pointerup');
 assert(click(f,art).defaultPrevented);assert(f.Pop.node);f.Pop.dismissTouch();
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup',{pointerId:2});assert(!click(f,art).defaultPrevented);assert.equal(f.Pop.node,null);
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');assert(!click(f,other).defaultPrevented);assert.equal(f.Pop.node,null);
});

test('preview scrolling and an open menu preserve the preview until an outside gesture',async t=>{
 const f=await runtime(t,{home:true}),art=f.document.querySelector('.mqh-card[data-id] .mqh-art');
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');click(f,art);assert(f.Pop.node);
 f.Pop.node.dispatchEvent(new f.w.Event('scroll',{bubbles:true}));assert(f.Pop.node);
 f.Pop.menu={};f.w.dispatchEvent(new f.w.Event('scroll'));assert(f.Pop.node);
 const escape=new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});f.document.dispatchEvent(escape);
 assert(!escape.defaultPrevented);assert(f.Pop.node);
 f.Pop.menu=null;pointer(f,f.document.body,'pointerdown');pointer(f,f.document.body,'pointerup');click(f,f.document.body);assert.equal(f.Pop.node,null);
});

test('native touch snapshot opens synchronously and cancellation rejects delayed enrichment',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'});host.innerHTML=libraryCard('movie0','Movie');const card=host.firstElementChild;
 page.append(host);f.document.body.append(page);f.Pop.attach(page);await f.flush();
 f.LibraryHover.capture([{...f.movies[0],UserData:{}}]);
 let resolve;f.LibraryHover.load=()=>new Promise(r=>{resolve=r;});const art=card.querySelector('a');
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');assert(click(f,art).defaultPrevented);assert(f.Pop.node);const shown=f.Pop.node;
 resolve({...f.movies[0],Overview:'Enriched native snapshot'});await f.flush();assert.equal(f.Pop.node,shown);assert(f.Pop.touchMode);assert.equal(f.Pop.card,card);
 f.Pop.dismissTouch();
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');click(f,art);assert(f.Pop.node);assert.equal(f.Pop.touchPending,false,'touch never waits asynchronously to take ownership of the native action');
 f.document.dispatchEvent(new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));resolve(f.movies[0]);await f.flush();assert.equal(f.Pop.node,null);
});

test('native touch without a list snapshot preserves the original click and rejects late hover metadata',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'});host.innerHTML=libraryCard('movie0','Movie');const card=host.firstElementChild,link=card.querySelector('.cardOverlayContainer > a.cardImageContainer');
 page.append(host);f.document.body.append(page);f.Pop.attach(page);await f.flush();
 let resolve,clicks=0;f.LibraryHover.peek=()=>null;f.LibraryHover.load=()=>new Promise(done=>{resolve=done;});link.addEventListener('click',()=>{clicks++;});
 f.Pop.open(card);assert.equal(typeof resolve,'function','a hover request is already pending');
 pointer(f,link,'pointerdown');pointer(f,link,'pointerup');assert.equal(click(f,link).defaultPrevented,false);assert.equal(clicks,1);assert.equal(f.Pop.touchPending,false);
 resolve(f.movies[0]);await f.flush();assert.equal(f.Pop.node,null);assert.equal(clicks,1,'late metadata cannot replay native navigation');
});

test('delayed native hover opens only while the pointer still hits the source card',async t=>{
 const f=await runtime(t);f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
 const page=f.el('div',{id:'moviesPage',class:'libraryPage page'}),host=f.el('div',{class:'itemsContainer'});host.innerHTML=libraryCard('movie0','Movie');const card=host.firstElementChild;
 page.append(host);f.document.body.append(page);f.Pop.attach(page);f.LibraryHover.peek=()=>null;
 let resolve;f.LibraryHover.load=()=>new Promise(r=>{resolve=r;});f.document.elementFromPoint=()=>card.querySelector('a');
 f.Pop.pointer={x:20,y:20};f.Pop.open(card);resolve(f.movies[0]);await f.flush();assert(f.Pop.node);assert.equal(f.Pop.card,card);
 f.Pop.cancel();f.Pop.close(true);f.Pop.pointer={x:20,y:20};f.document.elementFromPoint=()=>f.document.body;
 f.Pop.open(card);resolve(f.movies[0]);await f.flush();assert.equal(f.Pop.node,null);
 f.Pop.pointer={x:20,y:20};f.Pop.open(card);f.Pop.pointer=null;resolve(f.movies[0]);await f.flush();assert.equal(f.Pop.node,null);
});

test('a missing details link and a detached return target do not break touch dismissal',async t=>{
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-card[data-id]'),art=card.querySelector('.mqh-art');
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');click(f,art);assert(f.Pop.node);
 f.Pop.node.querySelector('.mqh-pop-art').remove();
 pointer(f,art,'pointerdown');pointer(f,art,'pointerup');assert(click(f,art).defaultPrevented);assert(f.Pop.node);
 const source=f.Pop.touchReturnFocus;assert(source);source.remove();
 const escape=new f.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true});f.document.dispatchEvent(escape);
 assert(escape.defaultPrevented);assert.equal(f.Pop.node,null);assert.notEqual(f.document.activeElement,source);
});
