'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {card:libraryCard}=require('../../tools/fixtures/jellyfin/library-card.cjs');

function pointer(f,target,type,props={}){
 const event=new f.w.MouseEvent(type,{bubbles:true,cancelable:true,button:0,clientX:50,clientY:50});
 for(const [name,value] of Object.entries({pointerType:'mouse',pointerId:9,...props}))Object.defineProperty(event,name,{value});
 target.dispatchEvent(event);return event;
}
function click(f,target,props={}){
 const event=new f.w.MouseEvent('click',{bubbles:true,cancelable:true,button:0,detail:1,...props});target.dispatchEvent(event);return event;
}
async function home(t){
 const f=await runtime(t,{home:true}),card=f.document.querySelector('.mqh-row .mqh-card[data-id]:not(.mqh-card--library)');
 assert(card);const hit=card.querySelector('.mqh-hit'),art=card.querySelector('.mqh-art');f.document.elementFromPoint=()=>art;
 return {...f,card,hit,art};
}

test('F-04 pressing across the hover deadline preserves the source click and rearms hover',async t=>{
 const f=await home(t);let clicks=0;f.hit.addEventListener('click',event=>{event.preventDefault();clicks++;});
 pointer(f,f.art,'pointerover');await f.advance(460);pointer(f,f.art,'pointerdown');await f.advance(100);
 assert.equal(f.Pop.node,null,'a press suppresses the pending preview');
 pointer(f,f.art,'pointerup');assert.equal(f.Pop.pendingCard,null,'release lets the source click happen before starting a dwell');
 click(f,f.hit);assert.equal(clicks,1);await f.advance(0);assert.equal(f.Pop.pendingCard,f.card);
 await f.advance(480);await f.flush();
 assert(f.Pop.node,'hover resumes after the source click');
});

test('F-04 cancelling a press rearms hover, while another pointer cannot cancel it',async t=>{
 const f=await home(t);pointer(f,f.art,'pointerover');pointer(f,f.art,'pointerdown');
 pointer(f,f.art,'pointercancel',{pointerId:10});assert(f.Pop.pressing,'another pointer cannot end this press');
 pointer(f,f.art,'pointercancel');assert.equal(f.Pop.pressing,null);await f.advance(0);await f.advance(480);await f.flush();assert(f.Pop.node);
 f.w.document.dispatchEvent(new f.w.Event('dragend',{bubbles:true}));assert.equal(f.Pop.pressing,null);
 f.w.dispatchEvent(new f.w.Event('blur'));assert.equal(f.Pop.node,null);
});

test('M-4 a second press retires the queued resume from the first release',async t=>{
 const f=await home(t);pointer(f,f.art,'pointerover');pointer(f,f.art,'pointerdown');
 const before=new Set(f.timers.keys());pointer(f,f.art,'pointerup');
 const queued=[...f.timers].filter(([id,task])=>!before.has(id)&&task.at===f.w.Date.now());
 assert.equal(queued.length,1);
 const [[id,first]]=queued;f.timers.delete(id);
 pointer(f,f.art,'pointerdown');pointer(f,f.art,'pointerup');
 first.fn();
 assert.equal(f.Pop.pendingCard,null,'the dequeued first release must not start the second dwell');
 await f.advance(0);assert.equal(f.Pop.pendingCard,f.card);
 await f.advance(480);await f.flush();assert.equal(f.Pop.card,f.card);
});

for(const release of ['pointerup','pointercancel'])test('M-4 '+release+' from a retired view cannot start the replacement hover',async t=>{
 const f=await home(t),page=f.document.querySelector('#indexPage');
 pointer(f,f.art,'pointerover');pointer(f,f.art,'pointerdown');
 assert.equal(f.Pop.pressing?.card,f.card);
 const before=new Set(f.timers.keys());
 pointer(f,f.art,release);
 const queued=[...f.timers].filter(([id,task])=>!before.has(id)&&task.at===f.w.Date.now());
 assert.equal(queued.length,1,'the completed press leaves one deferred hover resume');
 const [[id,task]]=queued;
 if(release==='pointercancel')f.timers.delete(id); // Model a callback already dequeued.
 page.dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));
 assert.equal(f.Pop.root,null);
 const root=f.el('div',{class:'mqh-root'}),card=f.card.cloneNode(true),art=card.querySelector('.mqh-art');
 root.append(card);f.document.body.append(root);f.Pop.attach(root);
 pointer(f,root,'pointermove');
 assert.equal(f.Pop.pendingCard,null,'the pointer has only moved over the replacement surface background');
 // Layout can move artwork under the already recorded position before the browser sends another pointer event.
 f.document.elementFromPoint=()=>art;
 if(release==='pointercancel')task.fn();
 await f.advance(480);await f.flush();
 assert.equal(f.Pop.node,null,'an old press must not open a preview in the replacement view');
 assert(!f.timers.has(id));
 pointer(f,art,'pointerover');await f.advance(479);
 assert.equal(f.Pop.node,null,'the replacement starts its own full dwell');
 await f.advance(1);await f.flush();
 assert(f.Pop.node?.isConnected);assert.equal(f.Pop.card,card);
});

test('F-04 window blur clears a mouse press so returning to the window does not disable hover',async t=>{
 const f=await home(t);pointer(f,f.art,'pointerover');pointer(f,f.art,'pointerdown');assert(f.Pop.pressing);
 f.w.dispatchEvent(new f.w.Event('blur'));assert.equal(f.Pop.pressing,null,'lost mouse release cannot leave a permanent pressed state');
 pointer(f,f.art,'pointerover');await f.advance(480);await f.flush();assert(f.Pop.node,'hover still works after focus returns');
});

test('F-04 a press begun during animation routes its completed click to the underlying card',async t=>{
 const f=await home(t);let clicks=0;f.hit.addEventListener('click',event=>{event.preventDefault();clicks++;});
 f.Pop.open(f.card);const popup=f.Pop.node;assert(popup.classList.contains('is-entering'));
 pointer(f,popup,'pointerdown');popup.dispatchEvent(new f.w.Event('animationend',{bubbles:true}));
 assert(!popup.classList.contains('is-entering'));
 const pending=new Set(f.timers.keys());pointer(f,popup,'pointerup');
 const release=[...f.timers].filter(([id,task])=>!pending.has(id)&&task.at===f.w.Date.now());
 assert.equal(release.length,1,'pointer release keeps one fallback until the browser delivers click');
 const [[id,callback]]=release;
 pointer(f,popup,'pointerup');
 const event=click(f,popup,{ctrlKey:true});
 assert(event.defaultPrevented);assert.equal(clicks,1);assert.equal(f.Pop.node,null);
 assert(!f.timers.has(id),'the delegated source click retires its release fallback immediately');
 assert.equal([...f.timers].filter(([key,task])=>!pending.has(key)&&task.at===f.w.Date.now()).length,0,'a duplicate release leaves no extra fallback');
 callback.fn();assert.equal(clicks,1);assert.equal(f.Pop.node,null);
});


test('M-4 a click from an outgoing preview entry cannot activate its source or close the replacement',async t=>{
 const f=await home(t),root=f.Pop.root;
 const next=[...root.querySelectorAll('.mqh-row .mqh-card[data-id]:not(.mqh-card--library)')]
  .find(card=>card.getAttribute('data-id')!==f.card.getAttribute('data-id'));
 assert(next,'another title is available for the replacement preview');
 let oldClicks=0;
 f.hit.addEventListener('click',event=>{event.preventDefault();oldClicks++;});
 f.Pop.open(f.card);
 const leaving=f.Pop.node;
 assert(leaving?.classList.contains('is-entering'));
 pointer(f,leaving,'pointerdown');
 leaving.dispatchEvent(new f.w.Event('animationend',{bubbles:true}));
 assert(!leaving.classList.contains('is-entering'),'the press outlives its entry animation');
 f.Pop.close();
 assert(leaving.classList.contains('is-leaving')&&leaving.isConnected);
 f.Pop.open(next);
 const replacement=f.Pop.node;
 assert(replacement&&replacement!==leaving&&replacement.isConnected);
 const action=leaving.querySelector('.mqh-pop-art');
 assert(action,'the outgoing preview still has its native Details action');
 let actionClicks=0;
 action.addEventListener('click',()=>{actionClicks++;});
 pointer(f,action,'pointerup');
 const event=click(f,action);
 assert.equal(oldClicks,0,'the old entry must not reroute the click to its source card');
 assert.equal(actionClicks,0,'the obsolete preview action must not receive the old entry click');
 assert(event.defaultPrevented,'the obsolete entry cannot navigate via its native link');
 assert(f.Pop.node===replacement&&replacement.isConnected,'the current preview survives the old click');
});

test('M-4 preview retirement cancels entry jobs while the exit animation completes', async t => {
 const f = await home(t);
 const before = new Set(f.timers.keys());
 const popup = f.Pop.open(f.card);
 assert(popup?.classList.contains('is-entering'));
 const entry = [...f.timers].find(([id, task]) => !before.has(id) && task.at === f.w.Date.now() + 260);
 assert(entry, 'the entering popup owns a fallback');

 pointer(f, popup, 'pointerdown');
 pointer(f, popup, 'pointerup');
 const press = popup._mqEntryPress;
 assert(press?.release.pending);

 f.Pop.close();
 assert(popup.isConnected && popup.classList.contains('is-leaving'));
 assert.deepEqual({ entry: f.timers.has(entry[0]), release: press.release.pending },
  { entry: false, release: false }, 'close retires both jobs before removing the DOM');
 pointer(f, popup, 'pointerdown', { pointerId: 10 });
 assert.equal(popup._mqEntryPress, press, 'the outgoing popup cannot start a new entry press');
 assert(click(f, popup).defaultPrevented, 'a queued old activation is consumed while the preview fades');
});

test('F-04 a cancelled transition press cannot turn a later preview click into a card click',async t=>{
 const f=await home(t);let clicks=0;f.hit.addEventListener('click',event=>{event.preventDefault();clicks++;});
 f.Pop.open(f.card);const popup=f.Pop.node;pointer(f,popup,'pointerdown');pointer(f,popup,'pointercancel');
 popup.dispatchEvent(new f.w.Event('animationend',{bubbles:true}));click(f,popup);
 assert.equal(clicks,0,'a cancelled press never activates the underlying card');assert.equal(f.Pop.node,popup);
});

test('F-04 a completed press without a click cannot hijack a later preview interaction',async t=>{
 const f=await home(t);let clicks=0;f.hit.addEventListener('click',event=>{event.preventDefault();clicks++;});
 f.Pop.open(f.card);const popup=f.Pop.node;pointer(f,popup,'pointerdown');pointer(f,popup,'pointerup');
 popup.dispatchEvent(new f.w.Event('animationend',{bubbles:true}));await f.advance(0);click(f,popup);
 assert.equal(clicks,0);assert.equal(f.Pop.node,popup);
});

test('F-04 clicking the source card while its preview is open preserves the original click',async t=>{
 const f=await home(t);let clicks=0;f.hit.addEventListener('click',event=>{event.preventDefault();clicks++;});
 f.Pop.open(f.card);assert(f.Pop.node);click(f,f.hit);assert.equal(clicks,1);assert.equal(f.Pop.node,null);
});

test('F-04 removing the source artwork during entry does not swallow the preview click',async t=>{
 const f=await home(t);f.Pop.open(f.card);const popup=f.Pop.node;f.hit.remove();
 const event=click(f,popup);assert(!event.defaultPrevented);assert.equal(f.Pop.node,popup);
});

test('F-04 descendant animations do not end the preview transition and reduced motion skips it',async t=>{
 const f=await home(t);f.Pop.open(f.card);const popup=f.Pop.node,child=popup.querySelector('.mqh-pop-art');
 child.dispatchEvent(new f.w.Event('animationend',{bubbles:true}));assert(popup.classList.contains('is-entering'));
 await f.advance(260);assert(!popup.classList.contains('is-entering'),'the fallback ends the transition');
 f.Pop.close(true);f.REDUCED_MOTION.set(true);f.Pop.open(f.card);assert(!f.Pop.node.classList.contains('is-entering'));
});

test('a completed or removed preview releases its entry animation deadline',async t=>{
 const f=await home(t);
 const entryTimer=()=>{
  const pending=[...f.timers].filter(([,task])=>task.at===f.w.Date.now()+260);
  assert.equal(pending.length,1);return pending[0][0];
 };
 f.Pop.open(f.card);const first=f.Pop.node,firstTimer=entryTimer();
 first.dispatchEvent(new f.w.Event('animationend',{bubbles:true}));
 assert(!first.classList.contains('is-entering'));
 assert(!f.timers.has(firstTimer),'the native animation completion ends the deadline');
 f.Pop.close(true);f.Pop.open(f.card);const nextTimer=entryTimer();
 f.Pop.close(true);
 assert(!f.timers.has(nextTimer),'removal ends the deadline for its preview');
});

test('entering the card label closes its hover preview and leaves the label usable',async t=>{
 const f=await home(t),label=f.el('a',{class:'mqh-meta-line',href:'#label',text:'Title'});f.card.append(label);
 f.Pop.open(f.card);assert(f.Pop.node);pointer(f,label,'pointerover');await f.advance(120);
 assert.equal(f.Pop.node,null);assert(!f.card.classList.contains('mq-mouse-hover'));
 let clicks=0;label.addEventListener('click',event=>{event.preventDefault();clicks++;});click(f,label);assert.equal(clicks,1);
});

test('returning to a preview retires an already queued close',async t=>{
 const f=await home(t);
 f.Pop.open(f.card);
 const popup=f.Pop.node;
 assert(popup);
 pointer(f,popup,'pointerleave',{relatedTarget:f.Home.root});
 const queued=[...f.timers.entries()].filter(([,task])=>task.at===f.w.Date.now()+120);
 assert.equal(queued.length,1,'leaving the preview schedules one close');
 const [[timer,task]]=queued;
 await f.advance(60);
 pointer(f,popup,'pointerenter');
 assert(!f.timers.has(timer),'returning to the preview cancels the timer');
 task.fn();
 assert(f.Pop.node===popup,'a queued close cannot dismiss the preview after pointer return');
 assert(!popup.classList.contains('is-leaving'));
 pointer(f,popup,'pointerleave',{relatedTarget:f.Home.root});
 await f.advance(119);
 assert.equal(f.Pop.node,popup);
 await f.advance(1);
 assert.equal(f.Pop.node,null,'a new departure still closes after the full delay');
});

test('a leaving preview cannot start or cancel the next preview close',async t=>{
 const f=await home(t);
 f.Pop.open(f.card);
 const retired=f.Pop.node;
 f.Pop.close();
 assert(retired.isConnected,'the exit animation keeps the old preview mounted');
 f.Pop.open(f.card);
 const current=f.Pop.node;
 assert(current&&current!==retired);
 pointer(f,retired,'pointerleave',{relatedTarget:f.Home.root});
 await f.advance(120);
 assert(f.Pop.node===current,'old pointer leave cannot close the replacement');
 pointer(f,current,'pointerleave',{relatedTarget:f.Home.root});
 pointer(f,retired,'pointerenter');
 await f.advance(49);assert(retired.isConnected,'ordinary exit remains visible through 169 ms');
 await f.advance(1);assert(!retired.isConnected,'ordinary exit removes its popup after 170 ms');
 await f.advance(70);
 assert.equal(f.Pop.node,null,'old pointer entry cannot cancel the replacement close');
});

test('M-4 native view retirement removes leaving previews and restores portrait artwork immediately',async t=>{
 const f=await home(t),root=f.Pop.root,page=f.document.querySelector('#indexPage');
 assert(page.contains(root));
 const cards=[...root.querySelectorAll('.mqh-row--poster .mqh-card[data-id]:not(.mqh-card--library)')].slice(0,2);
 assert.equal(cards.length,2);
 const exits=cards.map(card=>{
  f.Pop.open(card);
  const popup=f.Pop.node,art=card.querySelector('.mqh-art');
  assert(popup?.classList.contains('mqh-pop--portrait'));assert(art.classList.contains('mqh-preview-source'));
  f.Pop.close();assert(popup.isConnected);
  return {popup,art};
 });
 const queued=[...f.timers].filter(([,task])=>task.at===f.w.Date.now()+170);
 assert.equal(queued.length,2,'both ordinary exits have their own removal deadline');
 page.dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));
 assert.equal(f.Pop.root,null);
 for(const {popup,art} of exits){
  assert(!popup.isConnected,'the outgoing preview cannot remain interactive on a retired view');
  assert(!art.classList.contains('mqh-preview-source'),'the cached view regains its source artwork immediately');
 }
 for(const [timer] of queued)assert(!f.timers.has(timer),'retiring the view cancels its exit timers');
 f.Pop.attach(root);f.Pop.open(cards[1]);const replacement=f.Pop.node;
 assert(replacement&&replacement!==exits[1].popup);
 for(const [,task] of queued)task.fn();
 assert(f.Pop.node===replacement&&replacement.isConnected);
 assert(exits[1].art.classList.contains('mqh-preview-source'),'a stale exit leaves the replacement artwork owned');
});

test('a queued pointer frame from a retired root cannot disturb the replacement root gesture',async t=>{
 const f=await home(t),oldRoot=f.Home.root,queued=[];f.w.requestAnimationFrame=fn=>{queued.push(fn);return queued.length;};
 f.Pop.open(f.card);assert(f.Pop.node);pointer(f,f.art,'pointermove');assert.equal(queued.length,1);
 const root=f.el('div',{class:'mqh-root'}),card=f.card.cloneNode(true);root.append(card);f.document.body.append(root);f.Pop.attach(root);
 const art=card.querySelector('.mqh-art');f.Pop.open(card);const popup=f.Pop.node;assert(popup);
 pointer(f,art,'pointerdown',{pointerType:'touch',pointerId:7,isPrimary:true});const gesture=f.Pop.touchGesture;assert(gesture&&gesture.card===card);
 f.Pop.detach(oldRoot);queued[0]();assert.equal(f.Pop.node,popup);assert.equal(f.Pop.touchGesture,gesture);
 pointer(f,art,'pointerup',{pointerType:'touch',pointerId:7,isPrimary:true});click(f,art);assert.equal(f.Pop.card,card);assert(f.Pop.touchMode);
});

test('F-04 a mouse press on a hidden library link takes no focus, and any other press is left alone',async t=>{
 const f=await home(t),page=f.el('div',{class:'mqh-library-page'});page.innerHTML=libraryCard('movie0','Movie');f.document.body.append(page);
 const link=page.querySelector('.cardOverlayContainer > a.cardImageContainer'),play=page.querySelector('button[title="Play"]');
 const press=target=>{const event=new f.w.MouseEvent('mousedown',{bubbles:true,cancelable:true});target.dispatchEvent(event);return event.defaultPrevented;};
 assert.equal(press(link),true,'the link must not wake the overlay');assert.equal(press(play),false,'a button keeps its own press');assert.equal(press(f.art),false);
});

test('F-12 immediate Pop.close removes any leaving preview and cancels its exit timer', async t => {
 const f = await home(t);
 f.Pop.open(f.card);
 const leaving = f.Pop.node;
 assert(leaving?.isConnected);
 f.Pop.close(false);
 assert.equal(f.Pop.node, null);
 assert(leaving.isConnected && leaving.classList.contains('is-leaving'));
 assert.equal(f.Pop.leavingPreviews.size, 1);
 const queued = [...f.timers.entries()].filter(([, task]) => task.at === f.w.Date.now() + 170);
 assert.equal(queued.length, 1);
 const [[timer]] = queued;
 f.Pop.close(true);
 assert.equal(leaving.isConnected, false, 'immediate close detaches leaving preview');
 assert.equal(f.Pop.leavingPreviews.size, 0);
 assert.equal(f.timers.has(timer), false, 'immediate close cancels the 170 ms timer');
});
