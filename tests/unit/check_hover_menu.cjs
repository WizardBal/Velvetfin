// Full production runtime preview lifecycle with native DOM and deterministic clock.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const nativeUserData={IsFavorite:true,Played:true,UnplayedItemCount:24,PlaybackPositionTicks:0,PlayedPercentage:0,PlayCount:1,LastPlayedDate:'2026-10-24T00:00:00Z'};
let fixtureDocument;
// Only dimensions and hit testing are supplied: jsdom does not perform layout.
function Surface(classes = []) {
 const node=fixtureDocument.createElement('div');node.className=classes.join(' ');node.tabIndex=-1;
 for(const [name,value] of Object.entries({clientLeft:0,clientTop:0,scrollLeft:0,scrollTop:0,clientWidth:200,clientHeight:300,offsetHeight:300}))Object.defineProperty(node,name,{configurable:true,writable:true,value});
 node.getBoundingClientRect=()=>node.rect||({left:100,top:150,width:200,height:300,right:300,bottom:450});
 fixtureDocument.body.append(node);return node;
}
async function setup(t, options = {}) {
 let hit=null,request=async(_,id)=>({Id:id,Type:'Movie',UserData:{...nativeUserData}}),calls=0,server='server';
 const f=await runtime(t,{home:false,config:{rows:[]},autoIntersect:false,beforeRun(w,client){
  fixtureDocument=w.document;w.history.replaceState({},'', '#/fixture');
  w.innerWidth=1440;w.innerHeight=900;
  w.document.elementFromPoint=()=>hit;
  Object.defineProperty(w.document,'hidden',{configurable:true,writable:true,value:false});
  const add=w.EventTarget.prototype.addEventListener,remove=w.EventTarget.prototype.removeEventListener;
  w.EventTarget.prototype.addEventListener=function(type,fn,opts){this.listeners??=new Map();if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn);return add.call(this,type,fn,opts);};
  w.EventTarget.prototype.removeEventListener=function(type,fn,opts){this.listeners?.get(type)?.delete(fn);return remove.call(this,type,fn,opts);};
  w.EventTarget.prototype.emit=function(type,props={}){
   const event=new w.Event(type,{bubbles:true,cancelable:true});for(const [key,value]of Object.entries(props))if(key!=='target')Object.defineProperty(event,key,{value});
   let failure;const onError=e=>{failure=e.error||new Error(e.message);e.preventDefault();};
   w.addEventListener('error',onError);try{const result=(props.target||this).dispatchEvent(event);if(failure)throw failure;return result;}finally{w.removeEventListener('error',onError);}
  };
  const matches=w.Element.prototype.matches;
  w.Element.prototype.matches=function(selector){return selector===':hover'?!!this.hovered:matches.call(this,selector);};
  client.serverId=()=>server;client.getItem=(...args)=>{calls++;return request(...args);};
  w.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};

 }});
 fixtureDocument=f.document;f.document.body.replaceChildren();f.REDUCED_MOTION.matches=true;calls=0;f.w.history.replaceState({},'', '#/home');
 f.Pop.close(true);const root=new Surface(['mqh-root']);f.Pop.attach(root);
 const node=new Surface(['mqh-pop']),card=new Surface(['mqh-card']);root.append(card,node);f.Pop.node=node;f.Pop.card=card;
 return {...f,advance:async ms=>{await f.advance(ms);await f.flush();},pop:f.Pop,browse:f.Browse,node,card,window:f.w,location:{get hash(){return f.w.location.hash;},set hash(value){f.w.history.replaceState({},'',value);}},history:f.w.history,finePointer:f.FINE_POINTER,library:f.LibraryHover,prefs:f.Prefs,
  setRequest(fn){request=fn;},calls:()=>calls,switchUser(){f.setUser('other');},switchServer(){server='other-server';},switchClient(){f.w.ApiClient={...f.client,getItem:(...args)=>request(...args)};},setHit(target){hit=target;},
  newCard(library=false){const card=new Surface(library?['mqh-card','mqh-card--library']:['mqh-card']);card.setAttribute('data-id','movie');f.Pop.root.append(card);const image=new Surface();card.append(image);return {card,image};},
  enterFeed(){f.Home.root=f.Pop.root;const actor=f.Data.scope();f.Home.root._mqActor=actor;f.Home.root._mqUser=actor.uid;f.Browse.node=new Surface();f.Pop.root.append(f.Browse.node);f.Browse.key='genre:Drama';f.Browse.path='#/home';f.Browse.state={items:[{Id:'loaded-card'}],next:48,sort:'name'};f.Browse.last={key:f.Browse.key,ctx:actor.uid+'|',actor,state:f.Browse.state,scrollY:0,at:f.w.Date.now()};f.Browse.inUrl=true;f.w.history.replaceState({},'', '#/home?mq=genre%3ADrama');},
  openMenu(){const wrapper=new Surface(['dialogContainer']),dialog=new Surface(['dialog','actionSheet']);wrapper.append(dialog);dialog.emit('open');return dialog;}
 };
}

// proves: VF-0298
test('pointer exit and an already scheduled close cannot shrink a pending/open menu preview', async t => {
    const f = await setup(t);
    f.pop.scheduleClose();
    f.pop.holdForMenu();
    f.pop.scheduleClose();
    await f.advance(500);
    assert.equal(f.node.isConnected, true);
    f.openMenu();
    f.pop.close();
    await f.advance(20000);
    assert.equal(f.pop.node, f.node);
});

test('scrolling the native menu does not close its preview', async t => {
    const f = await setup(t);
    f.pop.holdForMenu();
    const menu = f.openMenu();
    f.window.emit('scroll', { target: menu });
    assert.equal(f.pop.node, f.node);
});

test('another card cannot replace the preview behind the menu', async t => {
    const f = await setup(t);
    f.pop.holdForMenu();
    f.openMenu();
    const {card,image}=f.newCard(),shown=[];
    f.remember({Id:'movie',Type:'Movie',Name:'Another movie'});
    f.pop.show=(owner,item)=>{shown.push([owner,item]);};
    f.setHit(image);
    f.pop.root.emit('pointerover',{pointerType:'mouse',clientX:150,clientY:180,target:image});
    assert.equal(card.classList.contains('mq-mouse-hover'),false,'an open menu blocks the new card hover state');
    assert.equal(f.pop.pendingCard,null);
    f.pop.open(card);
    await f.advance(480);
    assert.deepEqual(shown,[],'neither direct opening nor pointer dwell can replace the preview');
    assert.equal(f.pop.node,f.node);
});

test('dismissal closes the preview when the pointer and focus have left it', async t => {
    const f = await setup(t);
    f.pop.holdForMenu();
    const menu = f.openMenu();
    menu.remove(); // Jellyfin removes the dialog before dispatching close.
    menu.emit('close');
    await f.advance(120);
    assert.equal(f.pop.menu, null);
    assert.equal(f.node.isConnected, false);
    assert.equal(menu.listeners.get('close').size, 0);
});

test('dismissal over the card restores normal hover, followed by normal pointer exit', async t => {
    const f = await setup(t);
    f.pop.holdForMenu();
    const menu = f.openMenu();
    f.node.hovered = true;
    menu.emit('close');
    await f.advance(500);
    assert.equal(f.pop.node, f.node);
    f.node.hovered = false;
    f.pop.scheduleClose();
    await f.advance(120);
    assert.equal(f.node.isConnected, false);
});

test('dismissal preserves a preview that regains keyboard focus', async t => {
    const f = await setup(t);
    f.pop.holdForMenu();
    const menu = f.openMenu();
    f.node.focus();
    menu.emit('close');
    await f.advance(500);
    assert.equal(f.pop.node, f.node);
    assert.equal(f.pop.menu, null);
});

// Preserve the singleton gate's exact listeners while measuring menu ownership.
function dialogListeners(document) {
    return Object.fromEntries(['open', 'closing', 'close'].map(type => [type, new Set(document.listeners.get(type) || [])]));
}
function assertDialogListeners(document, expected) {
    for (const type of ['open', 'closing', 'close']) assert.deepEqual(new Set(document.listeners.get(type) || []), expected[type], type + ' listeners');
}
function pendingMenuListener(document, baseline) {
    const now = dialogListeners(document), added = [...now.open].filter(listener => !baseline.open.has(listener));
    assert.equal(added.length, 1, 'pending menu installs exactly one open listener');
    for (const listener of baseline.open) assert(now.open.has(listener), 'shared listener remains installed');
    for (const type of ['closing', 'close']) assert.deepEqual(now[type], baseline[type], type + ' listeners remain unchanged');
    return added[0];
}

test('failed menu loading times out and removes its event listener', async t => {
    const f = await setup(t), baseline = dialogListeners(f.document);
    f.pop.holdForMenu();
    const pending = pendingMenuListener(f.document, baseline);
    // An unrelated dialog must not be mistaken for the requested item menu.
    f.document.emit('open', { target: new Surface(['dialog']) });
    assert.equal(pendingMenuListener(f.document, baseline), pending);
    await f.advance(15120);
    assert.equal(f.pop.menu, null);
    assert.equal(f.node.isConnected, false);
    assertDialogListeners(f.document, baseline);
});

test('a queued menu loading timeout cannot release an opened native menu', async t => {
    const f = await setup(t), baseline = dialogListeners(f.document);
    f.pop.holdForMenu();
    const loading = [...f.timers].filter(([, task]) => task.at === f.w.Date.now() + 15000);
    assert.equal(loading.length, 1);
    const [[timer, task]] = loading, hold = f.pop.menu;
    await f.advance(14999);
    const dialog = f.openMenu();
    assert(!f.timers.has(timer), 'opening the menu replaces its loading timeout');
    assert.equal(dialog.listeners.get('close').size, 1);
    task.fn();
    await f.advance(120);
    assert(f.pop.menu === hold, 'the loading callback cannot release an open native menu');
    assert(f.pop.node === f.node);
    assert.equal(dialog.listeners.get('close').size, 1);
    dialog.parentElement.remove();
    dialog.emit('close');
    await f.advance(120);
    assert.equal(f.pop.menu, null);
    assert.equal(f.pop.node, null);
    assertDialogListeners(f.document, baseline);
});

test('a repeated request while the native menu is loading keeps one deadline and listener', async t => {
    const f = await setup(t), baseline = dialogListeners(f.document);
    f.pop.holdForMenu();
    const hold = f.pop.menu, pending = pendingMenuListener(f.document, baseline);
    await f.advance(10000);
    f.pop.holdForMenu();
    assert(f.pop.menu === hold, 'a repeated request cannot replace the pending menu');
    assert.equal(pendingMenuListener(f.document, baseline), pending);
    await f.advance(5120);
    assert.equal(f.pop.menu, null, 'the original loading deadline still releases the preview');
    assert.equal(f.pop.node, null);
    assertDialogListeners(f.document, baseline);
});

test('navigation force-closes the preview and cleans up pending/open menu listeners', async t => {
    for (const opened of [false, true]) {
        const f = await setup(t), baseline = dialogListeners(f.document);
        f.pop.holdForMenu();
        const pending = pendingMenuListener(f.document, baseline);
        const menu = opened ? f.openMenu() : null;
        if (menu) {
            assertDialogListeners(f.document, baseline);
            assert.equal(menu.listeners.get('close').size, 1);
        } else assert.equal(pendingMenuListener(f.document, baseline), pending);
        f.pop.close(true);
        assert.equal(f.pop.menu, null);
        assertDialogListeners(f.document, baseline);
        if (menu) assert.equal(menu.listeners.get('close').size, 0);
        await f.advance(20000);
        assert.equal(f.pop.node, null);
        assertDialogListeners(f.document, baseline);
    }
});

// Dismissal reopens Browse under its restored URL. Run that integration with
// all real production dependencies; the small Surface extractor above is for
// isolated preview lifecycle cases and cannot model full card-grid rebuilding.
async function fullFeedMenuFixture(t) {
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false });
    f.Browse.open('latestMovies'); await f.flush(); f.Browse.change({ sort: 'name' }); await f.flush(); await f.Browse.load();
    const feed = f.Browse.node, state = f.Browse.state, ids = Array.from(state.items, item => item.Id);
    const openMenu = () => {
        const container = f.el('div', { class: 'dialogContainer' }), dialog = f.el('div', { class: 'dialog actionSheet' });
        container.append(dialog); f.document.body.append(container); dialog.dispatchEvent(new f.w.Event('open', { bubbles: true }));
        return { close() { container.remove(); dialog.dispatchEvent(new f.w.Event('close')); } };
    };
    return Object.assign(f, { feed, state, ids, openMenu });
}

test('right click on a feed card without a hover preview preserves its grid, sort and loaded items', async t => {
    const f = await fullFeedMenuFixture(t), card = f.feed._ui.grid.firstChild;
    assert.equal(f.Pop.node, null); assert(f.ids.length > 48);
    card.dispatchEvent(new f.w.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); assert(f.Pop.menu);
    // Native history temporarily omits mq; the original card remains the menu
    // anchor until its actual action sheet is removed and emits close.
    f.w.history.replaceState({}, '', '#/home'); f.Browse.sync(); const menu = f.openMenu(); f.Browse.sync();
    assert.equal(f.Browse.node, f.feed); assert.equal(f.Browse.state, f.state); assert(card.isConnected);
    assert.equal(f.Browse.state.sort, 'name'); assert.deepEqual(Array.from(f.Browse.state.items, item => item.Id), f.ids);
    menu.close(); await f.flush();
    assert.equal(f.Browse.urlKey(), 'latestMovies'); assert.equal(f.Browse.routeUrl, f.w.location.href);
    assert.notEqual(f.Browse.state, f.state, 'dismissal gives the restored URL a new writer identity');
    assert.equal(f.Browse.state.sort, 'name'); assert.deepEqual(Array.from(f.Browse.state.items, item => item.Id), f.ids);
    assert.equal(f.Pop.menu, null); assert(f.Browse.node.isConnected); assert(f.Home.root.classList.contains('is-browsing'));
});

test('three-dot menu preserves the feed while the native dialog adds and removes history', async t => {
    const f = await fullFeedMenuFixture(t), card = f.feed._ui.grid.firstChild;
    const preview = f.Pop.show(card, f.Items.get(card.dataset.id), false); assert(preview);
    const more = preview.querySelector('[data-action="menu"]'); assert(more); more.click(); assert(f.Pop.menu);
    f.w.history.replaceState({}, '', '#/home'); f.Browse.sync(); const menu = f.openMenu();
    assert.equal(f.Browse.node, f.feed); assert.equal(f.Browse.state, f.state);
    assert.equal(f.Pop.node, preview); assert(preview.isConnected&&card.isConnected, 'the native action sheet retains its real preview anchor');
    menu.close(); await f.flush(); await f.advance(120);
    assert.equal(f.Browse.urlKey(), 'latestMovies'); assert.equal(f.Browse.routeUrl, f.w.location.href);
    assert.notEqual(f.Browse.state, f.state); assert.equal(f.Browse.state.sort, 'name');
    assert.deepEqual(Array.from(f.Browse.state.items, item => item.Id), f.ids);
    assert.equal(preview.isConnected, false); assert(f.Browse.node.isConnected); assert(f.Home.root.classList.contains('is-browsing'));
});

test('menu dismissal does not rewrite a details page or a different feed', async t => {
    for (const nextHash of ['#/details?id=movie', '#/home?mq=latestMovies']) {
        const f = await setup(t);
        f.enterFeed();
        f.pop.holdForMenu();
        const menu = f.openMenu();
        f.location.hash = nextHash;
        menu.emit('close');
        assert.equal(f.location.hash, nextHash);
    }
});

for (const change of ['switchUser', 'switchClient']) {
    test('a stale feed cannot acquire a native menu hold after ' + change, async t => {
        const f = await setup(t);
        f.enterFeed();
        const state = f.browse.state;
        f[change]();
        f.pop.holdForMenu();
        assert.equal(f.pop.menu, null);
        f.location.hash = '#/home';
        f.openMenu().emit('close');
        assert.equal(f.location.hash, '#/home');
        assert.equal(f.browse.state, state);
    });
    test('an acquired feed menu cannot restore its URL after ' + change, async t => {
        const f = await setup(t);
        f.enterFeed();
        f.pop.holdForMenu();
        assert(f.pop.menu);
        const menu = f.openMenu();
        f.location.hash = '#/home';
        f[change]();
        menu.remove();
        menu.emit('close');
        assert.equal(f.pop.menu, null);
        assert.equal(f.location.hash, '#/home');
    });
}

test('ordinary Home navigation still closes the feed when there is no menu', async t => {
    const f = await setup(t);
    f.enterFeed();
    f.location.hash = '#/home';
    let closed = false;
    f.browse.close = () => { closed = true; };
    f.browse.sync();
    assert.equal(closed, true);
});

test('scrolling a new card under a stationary mouse opens it after settling and the normal dwell', async t => {
    const f = await setup(t);
    const old = f.newCard(), next = f.newCard();
    const opened = [];
    f.pop.open = card => opened.push(card);
    f.setHit(old.image);
    f.pop.root.emit('pointerover', { pointerType: 'mouse', clientX: 200, clientY: 300, target: old.image });
    f.window.emit('scroll');
    f.setHit(next.image); // No pointerover or pointermove occurs after scrolling.
    await f.advance(639);
    assert.equal(opened.length, 0);
    await f.advance(1);
    assert.deepEqual(opened, [next.card]);
});

test('hovering a title or footer cancels preview dwell without blocking its click target', async t => {
    for (const labelClass of ['cardText', 'cardFooter', 'mqh-meta-line']) {
        const f = await setup(t), { card, image } = f.newCard(), label = new Surface([labelClass]), nested = new Surface();
        card.append(label); label.append(nested); f.pop.node = null; f.pop.card = null;
        const opened = []; f.pop.open = value => opened.push(value);
        f.setHit(image); f.pop.root.emit('pointerover', {pointerType:'mouse', clientX:120, clientY:180, target:image});
        await f.advance(300); f.setHit(nested); f.pop.root.emit('pointerover', {pointerType:'mouse', clientX:120, clientY:180, target:nested});
        await f.advance(500); assert.deepEqual(opened, [], labelClass);
        assert.equal(f.pop.hoverCardFor(nested), null); assert.equal(f.pop.cardFor(nested), card);
        f.setHit(image); f.pop.root.emit('pointerover', {pointerType:'mouse', clientX:120, clientY:180, target:image});
        await f.advance(480); assert.deepEqual(opened, [card], 'art still opens a preview');
    }
});

test('a title under the preview keeps it open, a title beside it closes it', async t => {
    const f = await setup(t), {card} = f.newCard(), title = new Surface(['cardText']);
    card.append(title); title.getBoundingClientRect = () => ({left:100,right:300,top:310,bottom:340,width:200,height:30});
    f.pop.card = card; f.pop.refreshLabelRects();
    f.window.emit('pointermove', {pointerType:'mouse',clientX:150,clientY:320,target:f.node});
    assert.equal(f.pop.node, f.node);
    f.node.rect = {left:100,top:150,width:200,height:150,right:300,bottom:300};
    f.pop.refreshLabelRects();
    f.window.emit('pointermove', {pointerType:'mouse',clientX:150,clientY:320,target:f.node});
    assert.equal(f.pop.node, null);
});

test('L-19 a label revealed by layout closes the preview and cancels another card’s queued hover', async t => {
    const f = await setup(t), next = f.newCard(), title = new Surface(['cardText']);
    f.card.append(title);
    title.rect = {left:100,right:300,top:460,bottom:490,width:200,height:30};
    f.pop.refreshLabelRects();
    f.setHit(next.image);
    f.window.emit('pointermove', {pointerType:'mouse',clientX:150,clientY:420,target:next.image});
    assert.equal(f.pop.node, f.node);
    assert.equal(f.pop.pendingCard, next.card);

    f.node.rect = {left:100,right:300,top:150,bottom:400,width:200,height:250};
    title.rect = {left:100,right:300,top:410,bottom:440,width:200,height:30};
    await f.flush();
    assert.equal(f.pop.node, null, 'the refreshed label is outside the preview and under the stationary pointer');
    assert.equal(f.node.isConnected, false);
    assert.equal(f.pop.pendingCard, null);
    await f.advance(480);
    assert.equal(f.calls(), 0, 'the retired dwell cannot start a Jellyfin item read');
});

// proves: VF-0475
test('VF-0475 canceled retained Home lookup cannot publish through its old hover', async t => {
    const f=await setup(t),{card,image}=f.newCard(),item={...f.movies[0],Id:'retainedhover'};
    card.dataset.id=item.Id;
    f.pop.close(true);f.Items.delete(item.Id);f.setHit(image);
    let finish;
    f.setRequest(()=>new Promise(resolve=>{finish=resolve;}));
    const current=f.UserState.load({Id:item.Id});
    f.pop.pointer={x:150,y:200};
    f.pop.open(card);await f.flush();
    assert.equal(f.calls(),1,'the preview joins a read another owner is using');
    f.pop.cancel();
    assert(card.isConnected&&f.pop.root.contains(card),'cancellation leaves the original card mounted');
    finish(item);
    assert.equal(await current,item,'the earlier native read still serves its other owner');
    await f.flush();
    assert(!f.Items.has(item.Id),'the canceled hover cannot republish an evicted title');
    assert(!f.pop.node,'the canceled hover must stay closed');
});

test('M-4 a superseded Home cache lookup cannot release the next lookup', async t => {
    const f=await setup(t),first=f.newCard().card,second=f.newCard().card;
    first.dataset.id='firstlookup';second.dataset.id='secondlookup';
    f.pop.close(true);
    const replies=new Map();
    f.setRequest((_user,id)=>new Promise(resolve=>{replies.set(id,resolve);}));
    f.pop.open(first);await f.flush();
    f.pop.open(second);await f.flush();
    replies.get(first.dataset.id)({...f.movies[0],Id:first.dataset.id});
    await f.flush();
    assert(!f.Items.has(first.dataset.id),'the replacement already owns the opening');
    f.pop.cancel();
    replies.get(second.dataset.id)({...f.movies[0],Id:second.dataset.id});
    await f.flush();
    assert(!f.Items.has(second.dataset.id),'the second opening is still independently cancellable');
    assert(!f.pop.node);
});

test('L-19 malformed Home metadata does not break an open preview or its controls', async t => {
    const f = await setup(t), {card,image} = f.newCard();
    const item = {...f.movies[0],Overview:'Recovered synopsis'};
    card.dataset.id=item.Id;
    f.pop.close(true);f.Items.delete(item.Id);f.setHit(image);
    const enter = async () => {
        f.pop.root.emit('pointerover',{pointerType:'mouse',clientX:150,clientY:200,target:image});
        await f.advance(480);
    };
    f.setRequest(async()=>({...item,Genres:{}}));
    await enter();
    assert.equal(f.pop.node,null,'an unusable cache-miss response cannot mount a preview');

    const cached = {...item,Overview:''};
    f.Items.set(item.Id,cached);
    let finish;
    f.setRequest(()=>new Promise(resolve=>{finish=resolve;}));
    await enter();
    const preview=f.pop.node;
    assert(preview,'the mounted title still has its original preview');
    const details=preview.querySelector('.mqh-pop-art');details.focus();
    finish({...item,Genres:{}});await f.flush();
    assert.equal(f.pop.node,preview);
    assert.equal(f.document.activeElement,details);
    f.pop.close(true);
    const priorReads = f.calls();
    f.setRequest(async () => item);
    await f.pop.loadPreviewMetadata(cached, f.Data.scope());
    await f.flush();
    assert.equal(f.calls(), priorReads + 1, 'the failed paint does not leave the old read pending');
    await enter();
    assert.equal(f.pop.node.querySelector('.mqh-pop-overview').textContent,item.Overview);
    assert.equal(f.pop.card,card);
});

test('Home preview passes a cached numeric item ID unchanged to the native item reader', async t => {
    const f = await setup(t), {card} = f.newCard();
    const item = {...f.movies[0],Id:417,Overview:''};
    const native = {...item,Id:'417',Overview:'Hydrated synopsis'};
    card.dataset.id='417';
    f.pop.close(true);
    assert.equal(f.remember(item),item);
    const calls=[];
    f.client.getItem=function(...args){calls.push({receiver:this,args});return Promise.resolve(native);};
    const preview=f.pop.open(card);
    assert(preview,'the cache supplies the initial preview');
    await f.flush();
    assert.equal(calls.length,1);
    assert.equal(calls[0].receiver,f.client);
    assert.deepEqual(calls[0].args,['viewer',417]);
    assert.equal(f.Items.get('417'),item);
    assert.equal(f.pop.node,preview);
    assert.equal(preview.querySelector('.mqh-pop-overview').textContent,native.Overview);
});

test('M-4 closing a Home preview ends its wait but keeps the shared synopsis available', async t => {
    const f = await setup(t), {card} = f.newCard();
    const item = {...f.movies[0], Overview: ''};
    card.dataset.id = item.Id;
    f.remember(item);
    let finish;
    f.setRequest(() => new Promise(resolve => { finish = resolve; }));
    const retired = f.pop.open(card);
    await f.flush();
    assert(retired && f.calls() === 1);
    f.REDUCED_MOTION.matches = false;
    f.pop.close();
    assert(retired.isConnected && retired.classList.contains('is-leaving'), 'the retired popup can still be fading');

    let node = f.pop.node, reads = 0;
    Object.defineProperty(f.pop, 'node', {
        get() { reads++; return node; },
        set(value) { node = value; },
    });
    const full = {...item, Overview: 'Ready to show on reopening'};
    finish(full);
    await f.flush();
    assert.equal(reads, 0, 'the retired consumer must release its preview access before the response');
    assert.equal(item.Overview, full.Overview, 'the actor-owned metadata survives a dismissed popup');

    const current = f.pop.open(card);
    assert.notEqual(current, retired);
    assert.equal(current.querySelector('.mqh-pop-overview').textContent, full.Overview);
    await f.flush();
    assert.equal(f.calls(), 1, 'reopening an enriched title makes no new item read');
});

test('M-4 reopening a Home preview during enrichment updates only the new popup', async t => {
    const f = await setup(t), {card} = f.newCard();
    const item = {...f.movies[0], Overview: ''};
    card.dataset.id = item.Id;
    f.remember(item);
    let finish;
    f.setRequest(() => new Promise(resolve => { finish = resolve; }));
    const retired = f.pop.open(card);
    await f.flush();
    f.pop.close(true);
    f.history.replaceState({}, '', '#/home?tab=0');
    const current = f.pop.open(card);
    const focused = current.querySelector('.mqh-pop-art');
    focused.focus();
    const painted = [], update = f.pop.updateInfo;
    f.pop.updateInfo = function (node, metadata) { painted.push(node); update.call(this, node, metadata); };

    const full = {...item, Overview: 'A synopsis from the shared read'};
    finish(full);
    await f.flush();
    assert.equal(f.calls(), 1);
    assert.deepEqual(painted, [current]);
    assert.equal(retired.querySelector('.mqh-pop-overview').textContent, '');
    assert.equal(current.querySelector('.mqh-pop-overview').textContent, full.Overview);
    assert.equal(f.document.activeElement, focused);
});

test('continuous horizontal row scrolling keeps postponing the hover until it settles', async t => {
    const f = await setup(t);
    const next = f.newCard();
    const opened = [];
    f.pop.open = card => opened.push(card);
    f.setHit(next.image);
    f.window.emit('pointermove', { pointerType: 'mouse', clientX: 100, clientY: 200, target: next.image });
    for (let i = 0; i < 8; i++) {
        f.window.emit('scroll', { target: f.pop.root });
        await f.advance(100);
    }
    assert.equal(opened.length, 0);
    await f.advance(540);
    assert.deepEqual(opened, [next.card]);
});

test('T-PERF-4 a scroll burst keeps the first hover wakeup until it checks the quiet period', async t => {
    const f = await setup(t);
    const start = f.w.Date.now();
    f.window.emit('scroll', { target: f.pop.root });
    const [handle] = [...f.timers].find(([, timer]) => timer.at === start + 160);
    for (let event = 0; event < 9; event++) {
        await f.advance(10);
        f.window.emit('scroll', { target: f.pop.root });
        assert(f.timers.has(handle), 'more scroll events must not rearm the pending wakeup');
    }
    await f.advance(70);
    assert(f.pop.scrolling, 'the original wakeup must respect the last scroll');
    const wallClock = f.w.Date.now;
    f.w.Date.now = () => wallClock() - 1000;
    await f.advance(89);
    assert(f.pop.scrolling);
    await f.advance(1);
    assert.equal(f.pop.scrolling, false);
    assert.equal(f.pop.scrollTimer, null);
});

test('T-PERF-4 scroll closes only a live preview or a pending close job', async t => {
    const f = await setup(t);
    const scroll = () => f.window.emit('scroll', { target: f.pop.root });
    const generation = f.pop.pointerFrameGeneration;
    scroll();
    assert.equal(f.node.isConnected, false, 'the first external scroll closes the live preview');
    assert.equal(f.pop.pointerFrameGeneration, generation + 1);
    for (let i = 0; i < 10; i++) {
        await f.advance(10);
        scroll();
    }
    assert.equal(f.pop.pointerFrameGeneration, generation + 1, 'scrolling with an idle preview skips teardown');

    // A preview opened by a tap during momentum still closes on the next movement.
    const replacement = new Surface(['mqh-pop']);
    f.pop.root.append(replacement);
    f.pop.node = replacement;
    scroll();
    assert.equal(replacement.isConnected, false);

    // A scheduled close or navigation job must retire even if no popup is mounted.
    f.pop.scheduleClose();
    scroll();
    assert.equal(f.pop.closeJob, null);
    let navigationStopped = false;
    f.pop.navigationTimer = { finish() { navigationStopped = true; } };
    scroll();
    assert.equal(f.pop.navigationTimer, null);
    assert.equal(navigationStopped, true);
});

test('a retired scroll callback cannot end the replacement hover settle early', async t => {
    const f = await setup(t);
    const next = f.newCard();
    const opened = [];
    f.pop.open = card => { opened.push(card); };
    f.setHit(next.image);
    f.window.emit('pointermove', { pointerType: 'mouse', clientX: 100, clientY: 200, target: next.image });
    const settle = () => [...f.timers.values()].find(timer => timer.at === f.w.Date.now() + 160);
    f.window.emit('scroll', { target: f.pop.root });
    const retired = settle();
    assert(retired);
    await f.advance(100);
    const root = f.pop.root;
    f.pop.root = null;
    f.pop.attach(root);
    f.window.emit('pointermove', { pointerType: 'mouse', clientX: 100, clientY: 200, target: next.image });
    f.window.emit('scroll', { target: f.pop.root });
    const replacement = settle();
    assert(replacement && replacement !== retired);
    assert(![...f.timers.values()].includes(retired), 'retiring the preview root clears its timer immediately');

    retired.fn();
    assert.equal(f.pop.scrolling, true);
    assert.equal(f.pop.pendingCard, null);
    assert.equal(settle(), replacement);
    await f.advance(159);
    assert.equal(f.pop.scrolling, true);
    assert.equal(f.pop.pendingCard, null);
    await f.advance(1);
    assert.equal(f.pop.scrolling, false);
    assert.equal(f.pop.pendingCard, next.card);
    await f.advance(479);
    assert.deepEqual(opened, []);
    await f.advance(1);
    assert.deepEqual(opened, [next.card]);
});

test('movement inside the same card recovers hover without continually resetting its dwell', async t => {
    const f = await setup(t);
    const next = f.newCard();
    const opened = [];
    f.pop.open = card => opened.push(card);
    f.setHit(next.image);
    for (let i = 0; i < 4; i++) {
        f.window.emit('pointermove', { pointerType: 'mouse', clientX: 100 + i, clientY: 200, target: next.image });
        await f.advance(100);
    }
    assert.equal(opened.length, 0);
    await f.advance(80);
    assert.deepEqual(opened, [next.card]);
});

test('M-4 ongoing pointer movement outside the preview preserves its close deadline', async t => {
    const f = await setup(t);
    const blank = f.document.createElement('div');
    f.pop.root.append(blank);

    for (let elapsed = 0; elapsed < 120; elapsed += 20) {
        assert.equal(f.pop.node, f.node, 'the pointer can still return during the close delay');
        f.window.emit('pointermove', {
            pointerType: 'mouse', clientX: 100 + elapsed, clientY: 200, target: blank
        });
        await f.advance(20);
    }
    assert.equal(f.pop.node, null, 'movement over blank space cannot extend the close delay');
    assert.equal(f.node.isConnected, false);
});

test('hover does not reopen over a dialog, a library card, a hidden document or a detached home', async t => {
    for (const mode of ['dialog', 'library', 'hidden', 'detached', 'touch-device']) {
        const f = await setup(t);
        const next = f.newCard(mode === 'library');
        f.pop.open = () => { throw new Error('Should not reopen in ' + mode); };
        f.pop.pointer = { x: 100, y: 200 };
        f.setHit(mode === 'dialog' ? new Surface() : next.image);
        if (mode === 'hidden') f.document.hidden = true;
        if (mode === 'detached') f.pop.root.remove();
        if (mode === 'touch-device') f.finePointer.matches = false;
        f.window.emit('scroll');
        await f.advance(1000);
    }
});

test('the card is hit-tested again before opening if a dialog covers it during the dwell', async t => {
    const f = await setup(t);
    const next = f.newCard();
    f.pop.open = () => { throw new Error('The card is now covered'); };
    f.pop.pointer = { x: 100, y: 200 };
    f.setHit(next.image);
    f.window.emit('scroll');
    await f.advance(160);
    f.setHit(new Surface());
    await f.advance(480);
});

test('leaving the viewport or window prevents a delayed scroll hover from reopening', async t => {
    for (const type of ['pointerout', 'blur']) {
        const f = await setup(t);
        const next = f.newCard();
        f.pop.open = () => { throw new Error('Mouse has left the window'); };
        f.pop.pointer = { x: 100, y: 200 };
        f.setHit(next.image);
        f.window.emit('scroll');
        f.window.emit(type, { relatedTarget: null });
        await f.advance(1000);
        assert.equal(f.pop.pointer, null);
    }
});

// proves: VF-0299
test('touch movement clears a stale mouse location instead of opening a hover after touch scrolling', async t => {
    const f = await setup(t);
    const next = f.newCard();
    f.pop.open = () => { throw new Error('Touch should not open a mouse preview'); };
    f.pop.pointer = { x: 100, y: 200 };
    f.setHit(next.image);
    f.window.emit('pointermove', { pointerType: 'touch', target: next.image });
    f.window.emit('scroll');
    await f.advance(1000);
    assert.equal(f.pop.pointer, null);
});

test('a menu opened during scroll settling prevents a preview appearing behind it', async t => {
    const f = await setup(t);
    const next = f.newCard();
    f.enterFeed();
    f.pop.open = () => { throw new Error('Menu is active'); };
    f.pop.pointer = { x: 100, y: 200 };
    f.setHit(next.image);
    f.window.emit('scroll');
    f.pop.holdForMenu();
    f.openMenu();
    await f.advance(1000);
    assert(f.pop.menu);
});

async function nativeLibrary(t, options = {}) {
    const f = await setup(t,options);
    f.location.hash = '#/movies?topParentId=library';
    f.pop.close(true);
    const root = new Surface(['libraryPage']);
    root.id = 'moviesPage';root.classList.add('page');
    // A library viewport, rather than the default card-sized Surface rectangle.
    root.getBoundingClientRect = () => ({left:0,top:0,right:f.window.innerWidth,bottom:f.window.innerHeight,width:f.window.innerWidth,height:f.window.innerHeight});
    root.clientWidth = f.window.innerWidth; root.clientHeight = f.window.innerHeight;
    f.pop.attach(root);
    const card = new Surface(['card']);
    card.setAttribute('data-id', 'movie');
    card.setAttribute('data-type', 'Movie');
    card.setAttribute('data-serverid', 'server');
    const image = new Surface(['cardImageContainer']);
    const played = new Surface(['playedIndicator']);
    const count = new Surface(['countIndicator']);
    count.textContent = '24';
    const container = new Surface(['itemsContainer']);
    root.append(container);
    container.append(card);
    card.append(image, played, count);
    const host = container;
    const build=f.pop.build;
    f.pop.build = function(item, ...args) {
        const node=build.call(this,item,...args);
        Object.defineProperty(node,'offsetHeight',{configurable:true,value:400});
        node.item=item;
        return node;
    };
    f.setHit(image);
    const enter = () => root.emit('pointerover', {target:image,pointerType:'mouse',clientX:150,clientY:200});
    return {...f, root, nativeCard:card, image, played, count, host, enter};
}
async function flushRequests() { for (let i=0;i<12;i++) await Promise.resolve(); }

test('card and preview actions preserve native server IDs through attribute and URL conversion', async t => {
    const f = await setup(t);
    for (const [server, attribute] of [[417, '417'], [true, '']]) {
        f.client.serverId = function () { assert.equal(this, f.client); return server; };
        const item = { Id: 'movie', Type: 'Movie', Name: 'Movie' };
        const card = f.buildCard(item, 'landscape');
        assert.equal(card.getAttribute('data-serverid'), attribute);
        const details = f.pop.build(item).querySelector('a[data-action="link"]');
        assert.equal(details.getAttribute('data-serverid'), attribute);
        assert.equal(new URL(details.href).hash, '#/details?id=movie&serverId=' + String(server));
    }
});

test('native library cards use the normal dwell, build the shared preview and preserve watched/count badges', async t => {
    const f = await nativeLibrary(t);
    const before = Array.from(f.nativeCard.children);
    f.enter();
    assert.equal(f.calls(), 0);
    await f.advance(479);
    assert.equal(f.calls(), 0);
    await f.advance(1);
    await flushRequests();
    assert.equal(f.calls(), 1);
    assert.equal(f.pop.card, f.nativeCard);
    assert.equal(f.pop.node.item.Id, 'movie');
    assert.equal(f.pop.node.parentElement, f.host);
    assert.deepEqual(Array.from(f.nativeCard.children), before);
    const badges = f.pop.node.querySelector('.mqh-art').querySelector('.mqh-native-indicators');
    assert.equal(badges.children.length, 2);
    assert.equal(badges.children[0].getAttribute('aria-label'), 'Watched');
    assert.equal(badges.children[1].textContent, '24');
});

test('T-PERF-4 touch clears mouse hover once and retired surfaces release their marker', async t => {
    const f = await nativeLibrary(t);
    const query = f.root.querySelectorAll.bind(f.root);
    let scans = 0;
    f.root.querySelectorAll = selector => {
        if (selector === '.mq-mouse-hover') scans++;
        return query(selector);
    };
    const press = pointerType => f.root.emit('pointerdown', { target: f.image, pointerType });
    press('touch');
    press('touch');
    assert.equal(scans, 0, 'a touch-only surface has no mouse markers to find');

    f.enter();
    assert(f.nativeCard.classList.contains('mq-mouse-hover'));
    press('pen');
    assert(!f.nativeCard.classList.contains('mq-mouse-hover'));
    press('touch');
    assert.equal(scans, 1, 'only the first non-mouse press clears the hover');

    f.enter();
    f.pop.detach(f.root);
    assert(!f.nativeCard.classList.contains('mq-mouse-hover'), 'retirement clears the native card overlay gate');
    f.pop.attach(f.root);
    press('touch');
    assert.equal(scans, 2, 'reattaching a clean surface does not need a scan');
});

test('a retired dwell cannot cancel the next native card or start its request early', async t => {
    const f = await nativeLibrary(t);
    const card = f.nativeCard.cloneNode(true);
    card.dataset.id = 'replacement';
    const image = card.querySelector('.cardImageContainer');
    f.host.append(card);
    const dwell = () => [...f.timers.values()].find(timer => timer.at === f.w.Date.now() + 480);
    f.enter();
    const retired = dwell();
    assert(retired);
    assert(f.nativeCard.classList.contains('mq-mouse-hover'));
    await f.advance(100);
    f.root.emit('pointerout', { target: f.image, relatedTarget: image, pointerType: 'mouse' });
    f.setHit(image);
    f.root.emit('pointerover', { target: image, pointerType: 'mouse', clientX: 155, clientY: 205 });
    const replacement = dwell();
    assert(replacement && replacement !== retired);
    assert(![...f.timers.values()].includes(retired));
    assert(!f.nativeCard.classList.contains('mq-mouse-hover'));
    assert(card.classList.contains('mq-mouse-hover'));
    retired.fn();
    assert.equal(f.pop.pendingCard, card);
    assert.equal(dwell(), replacement);
    assert.equal(f.calls(), 0);
    await f.advance(479);
    assert.equal(f.calls(), 0);
    assert.equal(f.pop.node, null);
    await f.advance(1);
    await flushRequests();
    assert.equal(f.calls(), 1);
    assert.equal(f.pop.card, card);
    assert.equal(f.pop.node.item.Id, 'replacement');
});

test('library metadata requests deduplicate, cache per account, and retry after failure', async t => {
    const f = await nativeLibrary(t);
    let finish;
    f.setRequest(() => new Promise(resolve=>{finish=resolve;}));
    const first = f.library.load(f.nativeCard), duplicate = f.library.load(f.nativeCard);
    assert.equal(first, duplicate);
    await flushRequests();
    assert.equal(f.calls(), 1);
    finish({Id:'movie',Type:'Movie'});
    await first;
    await f.library.load(f.nativeCard);
    assert.equal(f.calls(), 1);
    f.switchUser();
    f.setRequest(async()=>{throw new Error('offline');});
    assert.equal(await f.library.load(f.nativeCard), null);
    assert.equal(f.library.requests.size, 0);
    f.setRequest(async()=>({Id:'movie',Type:'Movie'}));
    assert.equal((await f.library.load(f.nativeCard)).Id, 'movie');
    assert.equal(f.calls(), 3);
});

test('late library responses cannot open over another page, account, card, server or pointer location', async t => {
    for (const change of ['page','account','server','client','removed','recycled','left','cancel','theme','hidden','detached','reparented']) {
        const f = await nativeLibrary(t);
        let finish;
        f.setRequest(()=>new Promise(resolve=>{finish=resolve;}));
        f.enter(); await f.advance(480); await flushRequests();
        if (change === 'page') f.pop.root = new Surface();
        if (change === 'account') f.switchUser();
        if (change === 'server') f.switchServer();
        if (change === 'client') f.switchClient();
        if (change === 'removed') f.nativeCard.remove();
        if (change === 'recycled') f.nativeCard.setAttribute('data-id','different');
        if (change === 'left') f.setHit(new Surface());
        if (change === 'cancel') f.pop.cancel();
        if (change === 'theme') f.prefs.themeOn = () => false;
        if (change === 'hidden') f.root.classList.add('hide');
        if (change === 'detached') f.root.remove();
        if (change === 'reparented') new Surface().append(f.nativeCard);
        finish({Id:'movie',Type:'Movie'});
        await flushRequests();
        assert.equal(f.pop.node, null, change);
    }
});

test('native preview enrichment compares raw user identities even when their string values match', async t => {
    const f = await nativeLibrary(t);
    const first = { toString: () => 'viewer' }, second = { toString: () => 'viewer' };
    const item = { Id: 'movie', Type: 'Movie' };
    // Keep the native surface eligible while isolating the raw enrichment owner.
    f.prefs.themeOn = () => true;
    f.library.peek = () => item;
    let finish;
    f.library.load = () => new Promise(resolve => { finish = resolve; });
    f.setUser(first);
    const shown = f.pop.open(f.nativeCard);
    assert(shown);
    const updates = [];
    f.pop.updateInfo = (node, fresh) => { updates.push({ node, fresh }); };
    f.setUser(second);
    finish({ ...item, Overview: 'Previous viewer details' });
    await flushRequests();
    assert.deepEqual(updates, []);
    assert.equal(f.pop.node, shown);
});

test('native preview enrichment compares raw server IDs even when their string values match', async t => {
    const f = await nativeLibrary(t);
    const item = { Id: 'movie', Type: 'Movie' };
    const fresh = { ...item, Overview: 'Current server details' };
    const updates = [];
    let server = 417, finish;
    f.client.serverId = function () { assert.equal(this, f.client); return server; };
    f.prefs.themeOn = () => true;
    f.library.peek = () => item;
    f.library.load = () => new Promise(resolve => { finish = resolve; });
    f.pop.updateInfo = (node, value) => { updates.push({ node, value }); };

    const previous = f.pop.open(f.nativeCard);
    assert(previous);
    server = '417';
    finish({ ...item, Overview: 'Previous server details' });
    await flushRequests();
    assert.deepEqual(updates, []);
    assert.equal(f.pop.node, previous);

    f.pop.close(true);
    const current = f.pop.open(f.nativeCard);
    assert(current);
    finish(fresh);
    await flushRequests();
    assert.deepEqual(updates, [{ node: current, value: fresh }]);
});

test('non-video, multi-select, touch, TV and theme opt-out retain native library interactions', async t => {
    for (const change of ['Person','BoxSet','selected','touch','tv','off','details']) {
        const f = await nativeLibrary(t);
        if (['Person','BoxSet'].includes(change)) f.nativeCard.setAttribute('data-type',change);
        if (change === 'selected') f.nativeCard.classList.add('withMultiSelect');
        if (change === 'tv') f.document.documentElement.classList.add('layout-tv');
        if (change === 'off') f.prefs.themeOn = () => false;
        if (change === 'details') f.root.id = 'itemDetailPage';
        if (change === 'touch') f.root.emit('pointerover',{target:f.image,pointerType:'touch'});
        else f.enter();
        await f.advance(1000); await flushRequests();
        assert.equal(f.calls(),0,change);
        assert.equal(f.pop.node,null,change);
    }
});

test('library previews rearm after scrolling, keep menu anchors alive and bind each cached page once', async t => {
    const f = await nativeLibrary(t);
    f.pop.attach(f.root); f.pop.attach(f.root);
    assert.equal(f.root.listeners.get('pointerover').size,1);
    f.enter();
    f.window.emit('scroll'); await f.advance(160 + 480); await flushRequests();
    assert(f.pop.node);
    const node = f.pop.node;
    f.root.emit('contextmenu',{target:f.image});
    f.openMenu(); f.pop.scheduleClose(); await f.advance(1000);
    assert.equal(f.pop.node,node);
});

test('missing/wrong-server metadata and request failures leave the original library card usable', async t => {
    for (const response of [null, {Id:'wrong',Type:'Movie'}, {Id:'movie',Type:'MusicAlbum'}, 'failure', 'wrong-server']) {
        const f = await nativeLibrary(t);
        if (response === 'wrong-server') f.nativeCard.setAttribute('data-serverid','remote');
        f.setRequest(async()=>{if(response==='failure') throw new Error('offline'); return response;});
        f.enter(); await f.advance(480); await flushRequests();
        assert.equal(f.pop.node,null);
        assert.equal(f.nativeCard.children.length,3);
        assert.equal(f.nativeCard.getAttribute('data-id'),'movie');
    }
});

test('library metadata cache expires after a minute and stays bounded across large libraries', async t => {
    const f = await nativeLibrary(t);
    await f.library.load(f.nativeCard);
    await f.advance(60000);
    await f.library.load(f.nativeCard);
    assert.equal(f.calls(),2);
    for(let i=0;i<110;i++) {
        f.nativeCard.setAttribute('data-id','title'+i);
        await f.library.load(f.nativeCard);
    }
    assert.equal(f.library.cache.size,100);
    assert.equal(f.library.requests.size,0);
});

test('native list data opens the hover after dwell even while its full metadata request is still pending', async t => {
    const f=await nativeLibrary(t);
    f.library.capture([{Id:'movie',Type:'Movie',Name:'Already loaded'}]);
    let finish;
    f.setRequest(()=>new Promise(resolve=>{finish=resolve;}));
    f.enter();await f.advance(480);await flushRequests();
    assert(f.pop.node);
    const node=f.pop.node;
    assert.equal(node.item.Name,'Already loaded');
    assert.equal(f.calls(),1);
    finish({Id:'movie',Type:'Movie',Overview:'Full synopsis'});await flushRequests();
    assert.equal(f.pop.node,node,'Enrichment must not replace the menu anchor or focused controls');
});

test('M-4 canceled native hover without a snapshot releases its own wait for shared metadata', async t => {
    const f = await nativeLibrary(t);
    let finish;
    f.setRequest(() => new Promise(resolve => { finish = resolve; }));
    f.enter();
    await f.advance(480);
    assert.equal(f.calls(), 1);
    assert.equal(f.pop.node, null);
    f.pop.cancel();

    const pageKey = f.pop.pageKey;
    let routeReads = 0;
    f.pop.pageKey = () => { routeReads++; return pageKey(); };
    finish({ Id: 'movie', Type: 'Movie', Overview: 'The shared Library synopsis' });
    await f.flush();
    assert.equal(routeReads, 0, 'the canceled dwell must release its route before metadata arrives');
    assert.equal(f.pop.node, null);

    f.enter();
    await f.advance(480);
    assert.equal(f.pop.node?.item.Overview, 'The shared Library synopsis');
    assert.equal(f.calls(), 1, 'the current dwell can still use the actor-owned result');
});

test('complete native list metadata requires zero extra item requests and stays isolated by account', async t => {
    const f=await nativeLibrary(t);
    f.switchUser();f.UserState.ensure(f.Data.scope());
    f.setUser('viewer');f.UserState.ensure(f.Data.scope());
    await fetchNativeList(f);
    f.enter();await f.advance(480);await flushRequests();
    assert(f.pop.node);
    assert.equal(f.calls(),0);
    f.switchUser();
    assert.equal(f.library.peek(f.nativeCard),null);
    assert.equal(f.library.lists.size,0);
});

async function fetchNativeList(f, request = async () => ({Items:[{Id:'movie',Type:'Movie',Overview:'Ready',UserData:{...nativeUserData}}]})) {
    f.client.getItems=request;
    f.host.fetchData=()=>f.client.getItems(f.client.getCurrentUserId(),{});
    f.host.getItemsHtml=()=>'<div class="cardImageContainer"></div>';
    f.library.prepare(f.root);
    const result=await f.host.fetchData();
    f.host.getItemsHtml(result.Items);
    return result;
}

test('native list request started before a confirmed write cannot overwrite that write', async t => {
    const f=await nativeLibrary(t);let finish;
    const pending=fetchNativeList(f,()=>new Promise(resolve=>{finish=resolve;}));
    const item={Id:'movie'};
    const write=f.UserState.startWrite(f.Data.scope(),'movie','IsFavorite');
    f.UserState.finishWrite(item,{IsFavorite:false},write);
    finish({Items:[{Id:'movie',Type:'Movie',Overview:'Ready',UserData:{...nativeUserData}}]});
    await pending;
    assert.equal(f.library.lists.get('movie').UserData.IsFavorite,false);
    f.enter();await f.advance(480);await flushRequests();
    assert.equal(f.calls(),0);
    assert.equal(f.pop.node.item.UserData.IsFavorite,false);
});

test('native list response for a departed account is never captured by the current account', async t => {
    const f=await nativeLibrary(t);let finish;
    const pending=fetchNativeList(f,()=>new Promise(resolve=>{finish=resolve;}));
    f.switchUser();f.UserState.ensure(f.Data.scope());
    f.Prefs.values=f.Prefs.blank();f.Prefs.unconfirmed=false;f.Prefs.loadedScope=f.Prefs.themeScope=f.Prefs.scope();
    assert(f.library.eligible(f.root,true),'replacement account can render the library');
    finish({Items:[{Id:'movie',Type:'Movie',Overview:'Old account',UserData:{...nativeUserData}}]});
    await pending;
    assert.equal(f.library.peek(f.nativeCard),null);
    assert.equal(f.library.lists.size,0);
});

test('cached native API objects retain their original age and stale disconnected controls refresh once', async t => {
    const f=await nativeLibrary(t);
    const result=await fetchNativeList(f);
    await f.advance(31000);
    await fetchNativeList(f,async()=>result);
    f.enter();await f.advance(480);await flushRequests();
    assert(f.pop.node);
    assert.equal(f.calls(),1,'cached list objects cannot renew the state freshness window');
});

test('untrusted complete native snapshots after an account transition require state refresh', async t => {
    const f=await nativeLibrary(t);
    f.switchUser();f.UserState.ensure(f.Data.scope());
    f.setUser('viewer');f.UserState.ensure(f.Data.scope());
    f.library.capture([{Id:'movie',Type:'Movie',Overview:'Untrusted',UserData:{...nativeUserData}}]);
    f.enter();await f.advance(480);await flushRequests();
    assert(f.pop.node);
    assert.equal(f.calls(),1,'metadata completeness cannot authorize unstamped user state');
});

test('a pointer inside the library preview keeps the enlarged card open', async t => {
    const f=await nativeLibrary(t);
    f.enter();await f.advance(480);await flushRequests();
    const node=f.pop.node;
    f.pop.scheduleClose();
    f.window.emit('pointermove',{pointerType:'mouse',target:node,clientX:150,clientY:200});
    await f.advance(500);
    assert.equal(f.pop.node,node);
});

test('the preview reuses the existing native action container and right-click pins its menu anchor', async t => {
    const f=await nativeLibrary(t);
    f.enter();await f.advance(480);await flushRequests();
    const node=f.pop.node;
    assert.equal(f.library.host(f.nativeCard),f.host);
    assert.equal(f.host.contains(node),true);
    f.root.emit('contextmenu',{target:node});
    f.openMenu();f.pop.scheduleClose();await f.advance(1000);
    assert.equal(f.pop.node,node);
    assert(f.pop.menu);
});

test('React route changes without view-hide events clear a pinned library preview and its menu hold', async t => {
    const f=await nativeLibrary(t);f.enter();await f.advance(480);await flushRequests();
    const node=f.pop.node;f.pop.holdForMenu();const menu=f.openMenu();
    f.pop.close(); // A pinned close attempt must keep navigation monitoring alive.
    f.location.hash='#/tvshows?topParentId=different-library';
    await f.advance(100);
    assert.equal(f.pop.node,null);
    assert.equal(f.pop.menu,null);
    assert.equal(node.isConnected,false);
    assert.equal(menu.listeners.get('close').size,0);
    assert.equal(f.pop.navigationTimer,null);
});

test('a retired navigation callback cannot close the replacement preview', async t => {
    const f = await nativeLibrary(t);
    const item = { Id: 'movie', Type: 'Movie' };
    const navigation = () => [...f.timers.values()].filter(timer => timer.at === f.w.Date.now() + 100);
    const first = f.pop.show(f.nativeCard, item, true);
    assert(first);
    const [retired] = navigation();
    assert(retired);

    f.location.hash = '#/movies?topParentId=replacement';
    const replacement = f.pop.show(f.nativeCard, item, true);
    assert(replacement);
    assert.equal(first.isConnected, false);
    const [current] = navigation();
    assert(current && current !== retired);
    assert.equal(navigation().length, 1);
    retired.fn();
    assert.equal(f.pop.node, replacement);
    assert.deepEqual(navigation(), [current]);

    f.location.hash = '#/tvshows?topParentId=different';
    await f.advance(99);
    assert.equal(f.pop.node, replacement);
    await f.advance(1);
    assert.equal(f.pop.node, null);
    assert.equal(replacement.isConnected, false);
});

test('late library metadata cannot open a preview after the URL changes while the same view stays mounted', async t => {
    const f=await nativeLibrary(t);let finish;
    f.setRequest(()=>new Promise(resolve=>{finish=resolve;}));
    f.enter();await f.advance(480);await flushRequests();
    f.location.hash='#/movies?topParentId=another';
    finish({Id:'movie',Type:'Movie'});await flushRequests();
    assert.equal(f.pop.node,null);
});

test('dialog history omitting mq keeps the feed preview pinned on its current page', async t => {
    const f=await setup(t);f.pop.close(true);const root=new Surface(['mqh-root']);f.pop.attach(root);
    const card=new Surface(['mqh-card']);card.setAttribute('data-id','movie');root.append(card);
    f.enterFeed();
    const node=f.pop.show(card,{Id:'movie',Type:'Movie'},false);assert(node);
    f.pop.holdForMenu();f.openMenu();
    f.location.hash='#/home';await f.advance(500);
    assert.equal(f.pop.node,node);
    assert(f.pop.menu);
    f.pop.close(true);
});


test('scroll inside the current preview keeps it open while unrelated scrolling closes it', async t => {
    const f=await setup(t),child=new Surface();f.node.append(child);
    f.window.emit('scroll',{target:child});
    assert.equal(f.pop.node,f.node);assert.equal(f.node.isConnected,true);
    f.window.emit('scroll',{target:f.pop.root});
    assert.equal(f.pop.node,null);assert.equal(f.node.isConnected,false);
});

test('window blur closes the preview and retires its pointer location', async t => {
    const f=await setup(t);f.pop.pointer={x:20,y:30};f.window.emit('blur');
    assert.equal(f.pop.pointer,null);assert.equal(f.pop.node,null);assert.equal(f.node.isConnected,false);
});

test('invalid and legacy library Home targets cannot queue a preview', async t => {
    const f=await setup(t),home=f.newCard(),legacy=f.newCard(true);
    f.pop.queueHover(home.image);assert(f.pop.pendingCard);
    f.pop.queueHover(null);assert.equal(f.pop.pendingCard,null);
    assert.equal(f.pop.cardFor(legacy.card),null);
});

test('a different card under the pointer at dwell completion does not open the old card', async t => {
    const f=await setup(t),first=f.newCard(),second=f.newCard();let opened=0;
    f.pop.node=null;f.pop.card=null;f.pop.pointer={x:100,y:100};f.pop.open=()=>{opened++;};
    f.pop.queueHover(first.image);f.setHit(second.image);await f.advance(480);
    assert.equal(opened,0);assert.equal(f.pop.pendingCard,null);
});

test('home preview bounds respect nested clipping and reject a fully clipped surface', async t => {
    const f=await setup(t),root=f.pop.root,outer=new Surface();
    root.style.overflowX='clip';root.style.setProperty('--mq-radius','24');root.clientLeft=4;root.clientWidth=120;outer.append(root);
    outer.style.overflowX='hidden';outer.style.setProperty('--mq-radius','24');outer.clientLeft=0;outer.clientWidth=50;
    outer.getBoundingClientRect=()=>({left:120,top:0,width:50,height:400,right:170});f.document.body.append(outer);
    const bounds=f.pop.previewHorizontalBounds(root,false);
    assert.equal(bounds.left,120);assert.equal(bounds.right,170);
    root.clientWidth=0;
    const card=f.newCard().card;
    assert.equal(f.pop.show(card,{Id:'movie',Type:'Movie'},false),null);
    assert.equal(f.pop.node,null,'a fully clipped root does not create a preview');
});

test('detached previews and stale metadata cannot reposition a current surface', async t => {
    const f=await setup(t),card=f.newCard().card,detached=new Surface();detached.remove();
    f.pop.positionPreview(detached,card,f.pop.root,false,330);
    assert.equal(detached.style.left,'');
    let positions=0;f.pop.positionPreview=()=>{positions++;};
    f.pop.updateInfo(f.node,{Overview:'Updated',Genres:[]});
    assert.equal(positions,0,'metadata without a current placement is not repositioned');
});
