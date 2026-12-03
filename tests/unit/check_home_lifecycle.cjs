const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');
const {within}=require('../../tools/test_support.cjs');
const gate=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
async function fixture(t){return runtime(t,{home:true,autoIntersect:false,config:{rows:['continue','latestMovies']}});}
async function secondHome(f){
 const first=f.document.getElementById('indexPage');first.classList.add('hide');
 const page=f.el('div',{id:'indexPage',class:'page'}),tab=f.el('div',{id:'homeTab'});page.append(tab);f.document.body.append(page);
 await f.Home.show(page);await f.flush();return {page,tab,root:tab.querySelector(':scope > .mqh-root')};
}
function intersect(f,node){const io=f.Lazy.io;assert(io);io.fn([{target:node,isIntersecting:true}],io);}

test('T-PERF-4 Home marks only its mounted native tabs and releases a root removed by Jellyfin',async t=>{
 const f=await fixture(t),first=f.Home.root,firstTab=first.parentElement;
 const second=await secondHome(f);
 assert(firstTab.classList.contains('mqh-mounted'),'the saved tab still owns its mounted root');
 assert(second.tab.classList.contains('mqh-mounted'),'the new tab owns a separate root');
 first.remove();
 await f.flush();
 assert(!firstTab.classList.contains('mqh-mounted'),'the native tab is released even if Jellyfin removes the root first');
 assert(!first._mqhTab,'retiring the root releases its native tab reference');
 assert(second.tab.classList.contains('mqh-mounted'),'retiring either tab cannot release the other');
 f.document.body.append(second.root);
 await f.flush();
 assert(!second.root.isConnected,'a root moved out of its native tab is retired');
 assert(!second.tab.classList.contains('mqh-mounted'),'the former owner returns to native Home');
 await f.Home.show(second.page);
 await f.flush();
 assert(second.tab.classList.contains('mqh-mounted'),'the replacement root reacquires the tab');
 f.Home.unmount(second.tab);
 assert(!second.tab.classList.contains('mqh-mounted'),'explicit unmount restores native Home synchronously');
});

test('M-2 Home mounts the native items container with its original customized-element lifecycle',async t=>{
 const lifecycle=[];let control;
 const attributes=node=>Array.from(node.attributes,attribute=>[attribute.name,attribute.value]);
 const f=await runtime(t,{home:true,config:{rows:[]},beforeRun(w){
  class NativeItemsContainer extends w.HTMLDivElement{
   constructor(){
    super();lifecycle.push({event:'construct',node:this,connected:this.isConnected,
     parent:this.parentElement?.tagName,attributes:attributes(this)});
   }
   connectedCallback(){
    lifecycle.push({event:'connect',node:this,connected:this.isConnected,parent:this.parentElement?.id,attributes:attributes(this)});
   }
   disconnectedCallback(){lifecycle.push({event:'disconnect',node:this,connected:this.isConnected});}
  }
  w.customElements.define('emby-itemscontainer',NativeItemsContainer,{extends:'div'});
  const holder=w.document.createElement('div');
  holder.innerHTML='<div is="emby-itemscontainer" class="mqh-root itemsContainer" data-multiselect="false"></div>';
  control=holder.firstChild;
 }});
 const root=f.Home.root,attrs=[['is','emby-itemscontainer'],['class','mqh-root itemsContainer'],['data-multiselect','false']];
 assert(root instanceof f.w.customElements.get('emby-itemscontainer'));
 const controlConstruct=lifecycle.find(entry=>entry.node===control);
 assert(controlConstruct,'the detached parser establishes the native construction reference');
 assert.deepEqual(lifecycle.filter(entry=>entry.node===root),[{...controlConstruct,node:root},
  {event:'connect',node:root,connected:true,parent:'homeTab',attributes:attrs}]);
 assert.equal(root.tagName,'DIV');
 f.Home.unmount(f.document.getElementById('homeTab'));
 assert.deepEqual(lifecycle.at(-1),{event:'disconnect',node:root,connected:false});
 assert.equal(lifecycle.filter(entry=>entry.node===root).length,3);
});

test('T-PERF-6 retiring Home cancels its pending native refresh without affecting other timers', async t => {
 const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
 const f = await fixture(t), root = f.Home.root;
 const source = fs.readFileSync(path.join(__dirname, '../../tools/fixtures/jellyfin/items-container.js'), 'utf8');
 const start = source.indexOf('ItemsContainerPrototype.notifyRefreshNeeded = function');
 const end = source.indexOf('function clearRefreshInterval', start);
 assert(start >= 0 && end > start, 'the native fixture contains the refresh scheduler');
 const notify = vm.compileFunction('const ItemsContainerPrototype = {};\n' + source.slice(start, end) +
  '\nreturn ItemsContainerPrototype.notifyRefreshNeeded;', [], { parsingContext: f.context })();
 let refreshes = 0, unrelated = 0;
 root.refreshItems = () => { refreshes++; };
 notify.call(root);
 await f.advance(10000);
 assert.equal(refreshes, 1, 'the mounted Home still receives native refreshes');
 notify.call(root);
 const pending = root.refreshTimeout;
 assert(f.timers.has(pending), 'the next native refresh is scheduled');
 f.w.setTimeout(() => { unrelated++; }, 10000);
 f.Home.unmount(root.parentElement);
 assert.equal(root.isConnected, false);
 await f.advance(10000);
 assert.equal(refreshes, 1, 'the native refresh must not keep running on retired Home');
 assert.equal(root.refreshTimeout, null);
 assert.equal(unrelated, 1);
});

test('F-07 input follows real pointer transitions and is released with its surface',async t=>{
 const f=await fixture(t),root=f.Home.root;
 const target=root.querySelector('.mqh-slide.is-active .mqh-btn--play');assert(target);
 const pointer=(node,type,pointerType)=>{
  const event=new f.w.Event(type,{bubbles:true,cancelable:true});
  Object.assign(event,{pointerType,pointerId:7,isPrimary:true,clientX:30,clientY:30});
  node.dispatchEvent(event);return event;
 };
 const mouseInput=()=>root.classList.contains('mqh-mouse-input');
 const styling=new f.w.MutationObserver(()=>{});
 styling.observe(root,{attributes:true,attributeFilter:['class']});
 t.after(()=>styling.disconnect());
 assert.equal(root.dataset.input,undefined);
 pointer(target,'pointerdown','touch');assert.equal(root.dataset.input,'touch');
 pointer(target,'pointermove','pen');assert.equal(root.dataset.input,'pen');
 assert(!mouseInput(),'touch and pen do not enable mouse styling');
 assert.equal(styling.takeRecords().length,0,'initial touch and pen leave the Home styling class alone');
 pointer(target,'pointermove','mouse');assert.equal(root.dataset.input,'mouse');assert(mouseInput());
 pointer(target,'pointerdown','touch');assert.equal(root.dataset.input,'touch');assert(!mouseInput());
 pointer(target,'pointermove','pen');assert.equal(root.dataset.input,'pen');
 assert.equal(styling.takeRecords().length,2,'only entering and leaving mouse input updates the styling class');
 pointer(target,'pointermove','');assert.equal(root.dataset.input,'pen','events without a pointer type preserve the last input');
 pointer(target,'pointerdown','unknown');assert.equal(root.dataset.input,'pen','unknown pointer types preserve the last recognized input');
 target.addEventListener('pointerdown',event=>event.stopPropagation(),{once:true});
 pointer(target,'pointerdown','mouse');assert.equal(root.dataset.input,'mouse','capture observes input before descendant handlers');
 const bindings=root._mqPopBindings;f.Pop.attach(root);assert.equal(root._mqPopBindings,bindings,'repeated attach retains one owner');
 target.focus();assert.equal(root.dataset.input,'mouse','keyboard focus does not invent pointer input');
 const native=f.el('section',{class:'libraryPage page'}),action=f.el('button',{text:'Native action'});native.append(action);f.document.body.append(native);
 native.dataset.input='jellyfin-owned';
 f.Pop.attach(native);assert.equal(root.dataset.input,undefined,'replacing Home clears its last input');
 assert(!mouseInput(),'replacing Home clears the mouse styling marker');
 pointer(target,'pointermove','mouse');assert.equal(root.dataset.input,undefined,'retired root no longer tracks input');
 const down=pointer(action,'pointerdown','touch');assert(!down.defaultPrevented);assert.equal(native.dataset.input,'jellyfin-owned');
 pointer(action,'pointermove','mouse');assert.equal(native.dataset.input,'jellyfin-owned','native library input state is not owned by Home');
 let clicks=0;action.addEventListener('click',()=>clicks++);action.click();assert.equal(clicks,1,'native actions retain their original activation');
 f.Pop.detach(root);assert.equal(native.dataset.input,'jellyfin-owned','stale detach leaves the current surface input intact');
 f.Pop.root=null;assert.equal(native.dataset.input,'jellyfin-owned','native teardown preserves client-owned input state');
 f.Pop.attach(root);assert.equal(root.dataset.input,undefined,'reattaching starts hidden until a fresh pointer event');
 pointer(target,'pointerdown','pen');assert.equal(root.dataset.input,'pen');
});

test('T-PERF-7 steady pointer movement writes the Home input attribute only when the device changes', async t => {
 const f = await fixture(t), root = f.Home.root;
 const target = root.querySelector('.mqh-slide.is-active .mqh-btn--play');
 assert(target);
 const observer = new f.w.MutationObserver(() => {});
 observer.observe(root, {attributes:true, attributeFilter:['data-input'], attributeOldValue:true});
 t.after(() => observer.disconnect());
 const send = (type, pointerType) => {
  const event = new f.w.Event(type, {bubbles:true});
  Object.assign(event, {pointerType, pointerId:7, isPrimary:true, clientX:30, clientY:30});
  target.dispatchEvent(event);
 };

 for (let i = 0; i < 50; i++) send('pointermove', 'mouse');
 assert.equal(root.dataset.input, 'mouse');
 const mouseChanges = observer.takeRecords();
 send('pointerdown', 'touch');
 send('pointermove', 'touch');
 assert.equal(root.dataset.input, 'touch');
 const touchChanges = observer.takeRecords();
 send('pointermove', 'pen');
 send('pointermove', '');
 assert.equal(root.dataset.input, 'pen');
 const penChanges = observer.takeRecords();
 assert.deepEqual([mouseChanges, touchChanges, penChanges].map(changes =>
  Array.from(changes, change => change.oldValue)), [[null], ['mouse'], ['touch']]);
});

test('L-07 two saved Home roots keep independent heroes, caches, pending rows and render generations',async t=>{
 const f=await fixture(t),a=f.Home.root,heroA=f.Home.hero,cacheA=f.Home.cache,stateA=a._mqHome;
 const rowA=a.querySelector('[data-row="latestMovies"]'),io=f.Lazy.io;assert(io.nodes.has(rowA));
 const b=await secondHome(f),heroB=f.Home.hero,cacheB=f.Home.cache;
 assert(a.isConnected&&b.root.isConnected);assert.notEqual(heroB,heroA);assert.notEqual(cacheB,cacheA);
 assert.equal(a._mqhHero,heroA);assert(!heroA.destroyed);assert(heroA.items.length>0);
 assert.equal(f.Lazy.io,io,'rendering B must keep the observer holding A');assert(io.nodes.has(rowA));
 const rowB=b.root.querySelector('[data-row="latestMovies"]');assert(io.nodes.has(rowB));
 intersect(f,rowA);await f.flush();assert(a.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
 assert(b.root.querySelector('[data-row="latestMovies"].mqh-skel'),'A completion cannot replace B skeletons');
 intersect(f,rowB);await f.flush();assert(b.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
 assert.equal(a._mqHome,stateA);assert.equal(a._mqHome.cache,cacheA);assert.equal(a._mqhHero,heroA);
 f.Home.cache=null;await f.Home.startRender(b.root);await f.flush();
 assert(!heroA.destroyed);assert.equal(a._mqhHero,heroA);assert(a.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});

test('M-6 a second native Home cannot restore the first Home’s Browse cards or scroll', async t => {
    const held = gate();
    t.after(() => held.resolve(null));
    let requests = 0;
    const f = await runtime(t, { home: true, config: { rows: [] }, response(route, query) {
        if (route !== 'Items' || query.get('IncludeItemTypes') !== 'Movie' || query.get('Limit') !== '48') return;
        assert.equal(query.get('StartIndex'), '0');
        return ++requests === 1 ? { Items: [f.movies[0]], TotalRecordCount: 1 } : held.promise;
    } });
    const root = f.Home.root, url = '#/home?mq=latestMovies';
    f.w.history.replaceState(null, '', url);
    f.Browse.sync();
    await f.flush();
    assert.equal(requests, 1);
    assert.equal(f.Browse.node.parentElement, root);
    const cards = () => Array.from(f.Browse.node.querySelectorAll('.mqh-grid .mqh-card[data-id]'), card => card.dataset.id);
    assert.deepEqual(cards(), ['movie0']);
    f.w.scrollTo = (_x, y) => { f.w.scrollY = y; };
    f.w.scrollY = 420;
    f.Browse.onScroll();

    f.Browse.detach();
    f.w.scrollY = 0;
    f.Browse.sync();
    await f.flush();
    assert.equal(requests, 1, 'same-root Back reuses the loaded Browse page');
    assert.deepEqual(cards(), ['movie0']);
    assert.equal(f.w.scrollY, 420, 'the same native Home restores its feed offset');

    f.w.scrollY = 0;
    const second = await secondHome(f);
    assert.equal(f.w.location.hash, url);
    assert.equal(f.Browse.node.parentElement, second.root);
    assert.equal(requests, 2, 'the second native Home starts a fresh Browse page read');
    assert.deepEqual(cards(), [], 'the other root’s committed cards never appear while the read is pending');
    assert.equal(f.w.scrollY, 0, 'the other root’s Browse offset is not restored');
    held.resolve({ Items: [f.movies[1]], TotalRecordCount: 1 });
    await f.flush();
    assert.deepEqual(cards(), ['movie1']);
});

test('M-6 destroying one native Home releases only its own detached Browse snapshot', async t => {
    const f = await runtime(t, { home: true, config: { rows: [] } });
    const first = f.Home.root;
    const second = await secondHome(f);
    f.w.history.replaceState(null, '', '#/home?mq=latestMovies');
    f.Browse.sync();
    await f.flush();
    const remembered = f.Browse.last;
    assert(remembered.state.items.length);
    f.Browse.detach();
    f.Home.unmount(first.parentElement);
    assert.equal(f.Browse.last, remembered, 'a sibling’s removal preserves the owned snapshot');
    f.Home.unmount(second.tab);
    assert.equal(f.Browse.last, null, 'removing the owner releases its detached snapshot');
});

for (const transition of ['same root', 'sibling root', 'moved opener']) test('M-6 Browse Back restores only an owned Home target after ' + transition, async t => {
    const changedRoot = transition === 'sibling root';
    const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
    const root = f.Home.root, page = root.closest('#indexPage');
    const opener = root.querySelector('.mqh-row[data-row="latestMovies"] .mqh-more');
    assert(opener);
    const { history } = f.w;
    history.replaceState({ native: 'home' }, '', '#/home');
    const scrolls = [];
    f.w.scrollTo = (_x, y) => { f.w.scrollY = y; scrolls.push(y); };
    f.w.scrollY = 420;
    opener.focus();
    opener.click();
    await f.flush();
    const browseUrl = f.w.location.href, browseHistory = history.state;
    assert.equal(browseHistory.mqBrowse, 'latestMovies');
    assert.equal(browseHistory.native, 'home');
    assert.equal(f.Browse.node.parentElement, root);

    history.replaceState({ native: 'details' }, '', '#/details?id=movie0');
    f.Browse.sync();
    f.Browse.detach();
    history.replaceState(browseHistory, '', browseUrl);
    if (changedRoot) await secondHome(f);
    else await f.Home.show(page);
    await f.flush();
    const current = f.Home.root;
    assert.equal(current === root, !changedRoot);
    assert.equal(f.Browse.node.parentElement, current);
    assert.equal(f.w.location.href, browseUrl);
    if (transition === 'moved opener') f.document.body.append(opener);

    let back = 0;
    history.back = () => {
        back++;
        history.replaceState({ native: 'home' }, '', '#/home');
        f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
    };
    scrolls.length = 0;
    f.Browse.node.querySelector('.mqh-browse-back').click();
    await f.flush();
    assert.equal(back, 1, 'the Browse control still delegates to native Back');
    assert.equal(f.Browse.node, null);
    assert.equal(f.w.location.hash, '#/home');
    assert.equal(history.state.native, 'home');
    assert.equal(f.w.scrollY, changedRoot ? 0 : 420, 'only the owning Home restores its earlier scroll');
    assert.deepEqual(scrolls, [changedRoot ? 0 : 420]);
    if (transition === 'same root') assert.equal(f.document.activeElement, opener);
    else assert.notEqual(f.document.activeElement, opener, 'a control outside the active Home cannot regain focus');
});

test('M-6 a queued wheel callback cannot cancel a later Home Back correction', async t => {
    const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
    const opener = f.Home.root.querySelector('.mqh-row[data-row="latestMovies"] .mqh-more');
    assert(opener);
    const { history } = f.w;
    const add = f.w.addEventListener.bind(f.w), wheel = [];
    f.w.addEventListener = (type, handler, options) => {
        if (type === 'wheel' && options?.capture) wheel.push(handler);
        add(type, handler, options);
    };
    const frames = new Map();
    let next = 0;
    f.w.requestAnimationFrame = callback => { frames.set(++next, callback); return next; };
    f.w.cancelAnimationFrame = id => { frames.delete(id); };
    f.w.scrollTo = (_x, y) => { f.w.scrollY = y; };
    const back = () => {
        history.replaceState({}, '', '#/home');
        f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
        f.w.scrollY = 218;
    };

    f.w.scrollY = 420;
    opener.focus();
    opener.click();
    back();
    assert.equal(wheel.length, 1);
    f.w.dispatchEvent(new f.w.WheelEvent('wheel'));
    assert.equal(frames.size, 0, 'a current wheel event cancels its own correction');

    f.w.scrollY = 625;
    opener.click();
    back();
    const replacement = f.Browse.stopHomeReturn;
    assert(replacement);
    assert.equal(frames.size, 1);
    wheel[0](new f.w.WheelEvent('wheel'));
    assert.equal(f.Browse.stopHomeReturn, replacement, 'the retired callback cannot clear the new correction');
    const [[id, callback]] = frames;
    frames.delete(id);
    callback(f.w.performance.now());
    assert.equal(f.w.scrollY, 625, 'the replacement still corrects the native offset');
    assert.equal(f.document.activeElement, opener);
    assert.equal(f.Browse.stopHomeReturn, null);
});

for (const transition of ['native Back', 'no history entry']) {
    test('M-4 Browse cancels or uses its fallback after ' + transition, async t => {
        const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
        const opener = f.Home.root.querySelector('.mqh-row[data-row="latestMovies"] .mqh-more');
        const { history } = f.w;
        let nativeBacks = 0;
        history.back = () => { nativeBacks++; };
        opener.focus();
        opener.click();
        await f.flush();
        const feed = f.Browse.node;
        assert(feed?.isConnected);
        const before = new Set(f.timers.keys());
        const back = feed.querySelector('.mqh-browse-back');
        back.click();
        back.click();
        assert.equal(nativeBacks, 1, 'multiple activations must only traverse one history entry');
        const pending = [...f.timers].filter(([id, timer]) => !before.has(id) && timer.at === f.w.Date.now() + 700);
        assert.equal(pending.length, 1, 'Browse keeps a single fallback until native Back completes');
        const [[id, timer]] = pending;
        if (transition === 'native Back') {
            history.replaceState({}, '', '#/home');
            f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
            assert.equal(f.Browse.node, null);
            assert.equal(f.timers.has(id), false, 'native Back releases the retired feed timer immediately');
            opener.click();
            await f.flush();
            const replacement = f.Browse.node;
            assert(replacement?.isConnected && replacement !== feed);
            replacement.querySelector('.mqh-browse-back').click();
            assert.equal(nativeBacks, 2, 'the replacement feed owns its own Back request');
            timer.fn();
            assert.equal(f.Browse.node, replacement, 'a queued callback cannot close the replacement feed');
            replacement.querySelector('.mqh-browse-back').click();
            assert.equal(nativeBacks, 2, 'a queued callback cannot clear the replacement Back request');
        } else {
            await f.advance(699);
            assert.equal(f.Browse.node, feed);
            await f.advance(1);
            assert.equal(f.Browse.node, null);
            assert.equal(f.document.activeElement, opener);
            assert.equal(f.timers.has(id), false);
        }
    });
}

test('M-4 a retired Browse view cannot start native Back before it detaches', async t => {
    const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
    f.Home.root.querySelector('.mqh-row[data-row="latestMovies"] .mqh-more').click();
    await f.flush();
    const back = f.Browse.node.querySelector('.mqh-browse-back');
    let nativeBacks = 0;
    f.w.history.back = () => { nativeBacks++; };
    f.Browse.lifetime.abort();
    back.click();
    assert.equal(nativeBacks, 0, 'a retired feed cannot traverse history');
});

test('M-4 Browse releases a timed-out Back when another route took its place', async t => {
    const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
    f.Home.root.querySelector('.mqh-row[data-row="latestMovies"] .mqh-more').click();
    await f.flush();
    const { history, location } = f.w;
    const feed = f.Browse.node, back = feed.querySelector('.mqh-browse-back');
    const feedUrl = location.href, feedState = history.state;
    let nativeBacks = 0;
    history.back = () => { nativeBacks++; };
    back.click();
    history.replaceState({}, '', '#/details?id=movie0');
    await f.advance(700);
    assert.equal(location.hash, '#/details?id=movie0', 'the fallback leaves the new route alone');
    assert.equal(f.Browse.node, feed, 'the fallback does not close the retained feed');
    history.replaceState(feedState, '', feedUrl);
    back.click();
    assert.equal(nativeBacks, 2, 'the timed-out request leaves the retained feed ready for Back');
});

for (const ending of ['frame', 'input', 'destroy', 'new feed', 'different route', 'actor', 'direct', 'hash change',
    'retired Home before Back', 'changed actor during Back focus']) {
    test('M-6 Home Back frame respects ' + ending, async t => {
        const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
        const root = f.Home.root, opener = root.querySelector('.mqh-row[data-row="latestMovies"] .mqh-more');
        assert(opener);
        const { history } = f.w, offsets = [];
        f.w.scrollTo = (_x, y) => { offsets.push(y); f.w.scrollY = y; };
        f.w.scrollY = 420;
        opener.focus();
        opener.click();
        await f.flush();
        assert.equal(history.state.mqBrowse, 'latestMovies');
        assert.equal(f.Browse.node?.parentElement, root);

        const frames = new Map(), cancelled = [];
        let nextFrame = 0;
        f.w.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame; };
        f.w.cancelAnimationFrame = id => { cancelled.push(id); frames.delete(id); };
        if (ending === 'retired Home before Back') root._mqHome.lifetime.abort();
        if (ending === 'changed actor during Back focus') {
            f.Browse.node.querySelector('.mqh-browse-back').focus();
            opener.addEventListener('focus', () => f.setUser('another-viewer'), { once: true });
        }
        offsets.length = 0;
        if (ending === 'direct') f.Browse.close({ fromUrl: true });
        else {
            history.replaceState({}, '', '#/home');
            f.w.dispatchEvent(new f.w.Event(ending === 'hash change' ? 'hashchange' : 'popstate'));
        }
        assert.deepEqual(offsets, [420], 'the route handler restores immediately');
        assert.equal(f.document.activeElement, opener);
        assert.equal(f.Browse.node, null);
        if (ending === 'retired Home before Back' || ending === 'changed actor during Back focus') {
            assert.equal(frames.size, 0, 'Back cannot schedule a correction owned by a retired view or account');
            assert.equal(f.Browse.stopHomeReturn, null);
            await f.flush();
            return;
        }
        if (ending === 'direct' || ending === 'hash change') {
            assert.equal(frames.size, 0, 'non-history closes keep their immediate behavior');
            return;
        }

        // Native history applies the prior document position after the popstate handler returns.
        f.w.scrollY = 218;
        f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
        assert.equal(frames.size, 1, 'the same native traversal hashchange keeps one correction frame');
        const [[id, queued]] = frames;
        if (ending === 'input') f.w.dispatchEvent(new f.w.WheelEvent('wheel'));
        if (ending === 'destroy') f.Home.unmount(root.parentElement);
        if (ending === 'new feed') f.Browse.open('latestMovies');
        if (ending === 'different route') {
            history.replaceState({}, '', '#/details?id=movie0');
            f.w.dispatchEvent(new f.w.Event('hashchange'));
            history.replaceState({}, '', '#/home');
            f.w.dispatchEvent(new f.w.Event('hashchange'));
        }
        if (ending === 'actor') f.setUser('another-viewer');
        if (['input', 'destroy', 'new feed', 'different route'].includes(ending)) assert(cancelled.includes(id));
        const count = offsets.length;
        frames.delete(id);
        queued(f.w.performance.now());
        assert.equal(offsets.length, count + (ending === 'frame' ? 1 : 0), 'a retired or foreign frame cannot move the document');
        if (ending === 'frame') {
            assert.deepEqual(offsets, [420, 420]);
            assert.equal(f.w.scrollY, 420);
            assert.equal(f.document.activeElement, opener);
        }
        assert.equal(f.Browse.stopHomeReturn, null);
    });
}

test('M-6 removing Home releases its detached Browse return target', async t => {
    const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
    const root = f.Home.root, tab = root.parentElement;
    const opener = root.querySelector('.mqh-row[data-row="latestMovies"] .mqh-more');
    assert(opener);
    opener.focus();
    opener.click();
    await f.flush();
    const savedOpener = () => 'homeReturn' in f.Browse ? f.Browse.homeReturn?.opener : f.Browse.opener;
    assert.equal(savedOpener(), opener, 'Browse records the real row control');
    f.Browse.detach();
    f.Home.unmount(tab);
    assert(!savedOpener(), 'no detached row control remains reachable through Browse');
    assert(!root.isConnected && !opener.isConnected);
});

test('L-09 unmount releases only its owner while another Home keeps previews, observer and retry timers',async t=>{
 const f=await fixture(t),a=f.Home.root,stateA=a._mqHome,heroA=f.Home.hero,cacheA=f.Home.cache;
 const rowA=a.querySelector('[data-row="latestMovies"]'),stale=rowA._load;
 const beforeA=new Set(f.timers.keys());
 f.Home.rowError(rowA,Error('offline'),()=>{},()=>true,stateA);
 const aTimers=[...f.timers.keys()].filter(timer=>!beforeA.has(timer));assert(aTimers.length);assert(stateA.timers.size);
 const b=await secondHome(f),stateB=b.root._mqHome,heroB=f.Home.hero;
 const rowB=b.root.querySelector('[data-row="latestMovies"]'),beforeB=new Set(f.timers.keys());f.Home.rowError(rowB,Error('offline'),()=>{},()=>true,stateB);
 const bTimers=[...f.timers.keys()].filter(timer=>!beforeB.has(timer));assert(bTimers.length);assert(stateB.timers.size);
 // Re-arm B because rowError deliberately releases the failed placeholder.
 rowB._load=()=>{};f.Lazy.observe(rowB);const io=f.Lazy.io;
 f.Home.unmount(a.parentElement);
 assert.equal(f.Home.root,b.root);assert.equal(f.Pop.root,b.root);assert.equal(f.Home.hero,heroB);assert(!heroB.destroyed);
 assert.equal(f.Lazy.io,io);assert(io.nodes.has(rowB));assert(!io.nodes.has(rowA));
 assert(aTimers.every(timer=>!f.timers.has(timer)));assert(bTimers.every(timer=>f.timers.has(timer)));
 assert(heroA.destroyed);assert.equal(heroA.root,null);assert.equal(a._mqHome,undefined);assert.equal(a._mqhHero,null);
 assert.equal(a._mqPopBindings,undefined);assert.equal(rowA._load,null);assert(cacheA.disposed);assert.equal(cacheA.root,null);
 assert.equal(stateA.cache,null);assert.equal(stateA.hero,null);assert.equal(stateA.pending,null);assert.equal(stateA.timers.size,0);
 assert.equal(Object.keys(cacheA.rows).length,0);assert(!f.Home.roots.has(a));
 const markup=b.root.innerHTML;stale();io.fn([{target:rowA,isIntersecting:true}],io);await f.flush();assert.equal(b.root.innerHTML,markup);
});

test('T-PERF-4 Home teardown clears row loaders without inspecting each loaded card', async t => {
 const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
 const root = f.Home.root;
 const card = root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]');
 assert(card, 'the populated row supplies a real card');
 let inspected = 0;
 Object.defineProperty(card, '_load', { get() { inspected++; return undefined; } });
 const retained = f.skeletonRow('recent', 'landscape');
 root.append(retained);
 retained._load = () => {};
 f.Lazy.observe(retained);
 await f.Lazy.load(retained);
 assert(!f.Lazy.pending.has(retained), 'the already started row is outside the observer queue');
 assert.equal(typeof retained._load, 'function');

 f.Home.unmount(root.parentElement);
 assert.equal(retained._load, null, 'an already started row still releases its loader');
 assert.equal(inspected, 0, 'teardown does not have to inspect card nodes for loaders');
});

test('T-PERF-4 rebuilding Home releases the old root’s loaders in one pass', async t => {
 const f = await runtime(t, { home: true, config: { rows: ['latestMovies'] } });
 const root = f.Home.root, row = root.querySelector('[data-row="latestMovies"]');
 assert(row?.querySelector('.mqh-card[data-id]'));
 const pending = f.skeletonRow('recent', 'landscape');
 pending._load = () => {};
 root.append(pending);
 const release = f.Lazy.release;
 let releases = 0;
 f.Lazy.release = function (node) {
  if (node === root) releases++;
  return release.call(this, node);
 };

 await f.Home.startRender(root);
 await f.flush();
 assert.equal(releases, 1, 'replacing the contents of Home should retire its loaders once');
 assert.equal(pending._load, null);
 assert.equal(row.isConnected, false);
 assert.equal(f.Home.root, root);
 assert(root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
});

test('M-4 removing Home releases its hidden drain and pending render while a sibling still resumes',async t=>{
 const f=await fixture(t),a=f.Home.root,b=await secondHome(f),parked=new Set();
 const add=f.document.addEventListener.bind(f.document),remove=f.document.removeEventListener.bind(f.document);
 f.document.addEventListener=function(type,listener,options){if(type==='visibilitychange')parked.add(listener);return add(type,listener,options);};
 f.document.removeEventListener=function(type,listener,options){if(type==='visibilitychange')parked.delete(listener);return remove(type,listener,options);};
 Object.defineProperty(f.document,'hidden',{configurable:true,value:true});
 const openRows=async root=>{
  root.querySelector('.mqh-slide.is-active img').dispatchEvent(new f.w.Event('load'));
  await f.advance(1500);await f.flush();
 };
 a.closest('#indexPage').classList.remove('hide');b.page.classList.add('hide');
 await f.Home.show(a.closest('#indexPage'));await openRows(a);
 const oldDrain=[...parked][0];assert(oldDrain,'a hidden Home parked its drain');
 const held=gate(),load=f.Prefs.load;t.after(()=>held.resolve());
 f.Prefs.load=()=>held.promise;
 let settled=false;const pending=f.Home.startRender(a).then(()=>{settled=true;});
 f.Prefs.load=load;
 a.closest('#indexPage').classList.add('hide');b.page.classList.remove('hide');
 await f.Home.show(b.page);await openRows(b.root);
 assert.equal(parked.size,2,'both retained Home views have separate drains');
 a.remove();await f.flush();
 assert.equal(parked.has(oldDrain),false,'removal unregisters the retired Home without a foreground event');
 assert.equal(parked.size,1);
 assert.equal(settled,true,'the removed view no longer waits for a shared native read');
 held.resolve();await pending;
 Object.defineProperty(f.document,'hidden',{configurable:true,value:false});
 f.document.dispatchEvent(new f.w.Event('visibilitychange'));await f.flush();
 assert(b.root.querySelector('[data-row="latestMovies"] .mqh-card[data-id]'));
 assert.equal(f.Home.root,b.root);assert.equal(f.Pop.root,b.root);
});

test('M-4 removing Home releases only its wait on shared library readiness',async t=>{
 const f=await fixture(t),a=f.Home.root,b=await secondHome(f),heroB=b.root._mqhHero;
 assert.notEqual(a,b.root);assert(a.isConnected&&b.root.isConnected);
 const entered=gate(),response=gate(),getJSON=f.client.getJSON;
 const visible={Id:'movies',Name:'Visible movies',CollectionType:'movies'};
 const hidden={Id:'hidden',Name:'Hidden movies',CollectionType:'movies'};
 const envelope={Items:[visible,hidden]};
 t.after(()=>response.resolve(envelope));
 let reads=0;
 f.client.getJSON=function(url){
  if(new URL(url).pathname!=='/UserViews')return getJSON.call(this,url);
  reads++;entered.resolve();return response.promise;
 };
 f.Prefs.values.libsHidden=['hidden'];
 f.Visibility.viewsAt=0;
 let retired=false,sibling=false;
 const renderA=f.Home.startRender(a).then(()=>{retired=true;});
 await within(entered.promise,10000,'Waiting for the native UserViews response');
 const shared=f.Visibility.building;
 assert(shared?.promise);
 const renderB=f.Home.startRender(b.root).then(()=>{sibling=true;});
 await f.flush();
 assert.equal(f.Visibility.building,shared);
 assert.equal(reads,1);assert.equal(retired,false);assert.equal(sibling,false);
 a.remove();await f.flush();
 assert.equal(a._mqHome,undefined);
 assert.equal(retired,true,'the removed Home settles while native visibility is still pending');
 assert.equal(sibling,false,'the connected Home still needs the shared response');
 assert.equal(f.Visibility.building,shared);
 response.resolve(envelope);
 await Promise.all([renderA,renderB]);await f.flush();
 assert.equal(reads,1);
 assert.equal(f.Visibility.views[0],visible);
 assert.deepEqual(Array.from(await f.Visibility.visibleLibsFor('Movie'),library=>library.Id),['movies']);
 assert.equal(f.Visibility.unknown.size,0);
 assert.equal(f.Home.root,b.root);
 assert.notEqual(b.root._mqhHero,heroB,'the sibling finishes its new Home render');
 assert(b.root.querySelector('[data-row="latestMovies"]'));
 assert.equal(a.childNodes.length,0);
});

test('M-4 account changes abort mounted Home views before retiring their roots',async t=>{
 const f=await fixture(t),root=f.Home.root,view=root._mqHome.lifetime;
 assert(view);
 f.w.dispatchEvent(new f.w.Event('popstate'));assert.equal(view.signal.aborted,false);
 let connectedOnAbort=false;
 view.signal.addEventListener('abort',()=>{connectedOnAbort=root.isConnected;},{once:true});
 const sweep=f.Home.sweep;let abortedAtSweep=false;
 f.Home.sweep=function(staleActors){
  if(staleActors)abortedAtSweep=view.signal.aborted;
  return sweep.call(this,staleActors);
 };
 f.setUser('replacement');f.w.dispatchEvent(new f.w.Event('popstate'));
 const removedImmediately=!root.isConnected;
 await f.flush();
 assert.equal(abortedAtSweep,true,'session abort reaches the view before explicit stale-root cleanup');
 assert.equal(connectedOnAbort,true,'the old view aborts before its connected root is destroyed');
 assert.equal(view.signal.aborted,true);assert.equal(removedImmediately,true);
 assert(f.Home.root?.isConnected);
 assert.equal(f.Home.root._mqHome.lifetime.signal.aborted,false);
});

test('M-4 a Home asked to render during its retirement cannot start another settings read',async t=>{
 const f=await fixture(t),root=f.Home.root,signal=root._mqHome.lifetime.signal;
 const load=f.Prefs.load;let inRetirement=false,retiredReads=0,repaint;
 f.Prefs.load=function(){
  if(inRetirement)retiredReads++;
  return load.apply(this,arguments);
 };
 signal.addEventListener('abort',()=>{
  inRetirement=true;
  repaint=f.Home.startRender(root);
  inRetirement=false;
 },{once:true});
 f.setUser('replacement');f.w.dispatchEvent(new f.w.Event('popstate'));
 assert(repaint,'the old view receives the abort before its root is removed');
 await repaint;await f.flush();
 assert.equal(retiredReads,0);
 assert(!root.isConnected);
 assert(f.Home.root?.isConnected);
 assert.equal(f.Home.cache.uid,'replacement');
});

test('L-09 switching Home off removes every saved owner and switching on starts with fresh state',async t=>{
 const f=await fixture(t),a=f.Home.root,heroA=f.Home.hero,cacheA=f.Home.cache,b=await secondHome(f),heroB=f.Home.hero,cacheB=f.Home.cache;
 const row=b.root.querySelector('[data-row="latestMovies"]'),queued=row._load,io=f.Lazy.io;
 f.Prefs.values.home='off';await f.Home.show(b.page);await f.flush();
 assert.equal(f.document.querySelectorAll('.mqh-root').length,0);assert.equal(f.Home.root,null);assert.equal(f.Home.cache,null);assert.equal(f.Home.hero,null);
 assert.equal(f.Home.roots.size,0);assert.equal(f.Home.observer,null);assert.equal(f.Lazy.io,null);assert.equal(f.Lazy.pending.size,0);assert.equal(f.Pop.root,null);
 assert(heroA.destroyed&&heroB.destroyed);assert(cacheA.disposed&&cacheB.disposed);assert.equal(a.childNodes.length,0);assert.equal(b.root.childNodes.length,0);
 queued();io.fn([{target:row,isIntersecting:true}],io);await f.flush();assert.equal(f.document.querySelectorAll('.mqh-root').length,0);
 f.Prefs.values.home='on';await f.Home.show(b.page);await f.flush();
 assert(f.Home.root?.isConnected);assert.notEqual(f.Home.root,b.root);assert.notEqual(f.Home.cache,cacheB);assert.notEqual(f.Home.hero,heroB);
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);assert.equal(f.Pop.root,f.Home.root);
});

for(const result of ['success','failure'])test('L-09 removed Home rejects late row and hero '+result+' and queued observer callbacks',async t=>{
 const f=await fixture(t),rowGate=gate(),heroGate=gate(),root=f.Home.root;f.Home.cache=null;
 f.Data.continueWatching=()=>rowGate.promise;f.Data.hero=()=>heroGate.promise;
 await f.Home.startRender(root);const hero=f.Home.hero,cache=f.Home.cache,state=root._mqHome,row=root.querySelector('[data-row="latestMovies"]'),load=row._load,io=f.Lazy.io;
 const heroIo=hero.intersection;root.remove();await f.flush();
 assert.equal(f.Home.root,null);assert.equal(f.Home.roots.size,0);assert.equal(root._mqHome,undefined);assert.equal(root.childNodes.length,0);assert.equal(f.Lazy.pending.size,0);
 load();io.fn([{target:row,isIntersecting:true}],io);heroIo.fn([{target:hero.node,isIntersecting:true}],heroIo);hero.schedule();
 assert.equal(hero.rotation,null);assert.equal(state.releaseRender,null);assert.equal(state.drainRows,null);
 if(result==='success'){rowGate.resolve(f.movies);heroGate.resolve(f.movies);}else{rowGate.reject(Error('obsolete row'));heroGate.reject(Error('obsolete hero'));}
 await f.flush();assert.equal(root.childNodes.length,0);assert.equal(Object.keys(cache.rows).length,0);assert.equal(hero.items.length,0);assert.equal(f.Home.root,null);
});

for(const change of ['user'])test('L-07 account monitor destroys all saved Home owners after '+change+' switch',async t=>{
 const f=await fixture(t),a=f.Home.root,heroA=f.Home.hero,b=await secondHome(f),heroB=f.Home.hero;
 f.setUser('replacement');
 for(const tick of f.intervals)tick();await f.flush();
 assert(!a.isConnected&&!b.root.isConnected);assert(heroA.destroyed&&heroB.destroyed);assert.equal(a._mqHome,undefined);assert.equal(b.root._mqHome,undefined);
 assert.equal(f.document.querySelectorAll('.mqh-root').length,1);assert(f.Home.root?.isConnected);assert(f.Data.sessionLifetime.isActive(f.Home.root._mqActor));
 assert([...f.Lazy.pending.keys()].every(node=>node.isConnected&&node.closest('.mqh-root')===f.Home.root));
});

test('L-07 native details return reactivates the selected saved root without destroying the other hero',async t=>{
 const f=await fixture(t),a=f.Home.root,heroA=f.Home.hero,b=await secondHome(f),heroB=f.Home.hero;
 f.w.history.replaceState(null,'','#/details?id=movie0');f.Home.hide();f.Pop.root=null;b.page.classList.add('hide');
 f.w.history.replaceState(null,'','#/home');const first=a.closest('#indexPage');first.classList.remove('hide');await f.Home.show(first);await f.flush();
 assert.equal(f.Home.root,a);assert.equal(f.Home.hero,heroA);assert.equal(f.Pop.root,a);assert(!heroA.destroyed&&!heroB.destroyed);assert.equal(b.root._mqhHero,heroB);
 f.Home.unmount(b.tab);assert.equal(f.Pop.root,a);assert.equal(f.Home.hero,heroA);assert(!heroA.destroyed);
});

for(const [action,method] of [['library refresh','refreshAll'],['visibility change','invalidateVisibility']])
test('M-4 a '+action+' releases the retired row drain from a saved Home',async t=>{
 const f=await fixture(t),root=f.Home.root,state=root._mqHome,page=root.closest('#indexPage');
 const oldDrain=state.drainRows;
 assert.equal(typeof oldDrain,'function');
 f.w.history.replaceState(null,'','#/details?id=movie0');
 page.classList.add('hide');f.Home.hide();
 f.Home[method]();
 assert(root.isConnected,'Jellyfin still owns the saved Home page');
 assert.equal(state.releaseRender,null);
 assert.equal(state.drainRows,null,'the saved root must release the retired row publication callback');
 f.w.history.replaceState(null,'','#/home');
 page.classList.remove('hide');
 await f.Home.show(page);await f.flush();
 assert.equal(f.Home.root,root);
 assert.equal(typeof state.drainRows,'function');
 assert.notEqual(state.drainRows,oldDrain,'return installs a drain for the new render');
});


test('L-09 mounted genre retries retain their entry point through every backoff and teardown clears it',async t=>{
 const f=await runtime(t,{home:true,config:{rows:['genres']}});f.Home.cache=null;
 f.Data.genreList=async()=>['Persistent Genre'];let calls=0;f.Data.genre=async()=>{calls++;throw Error('offline');};
 await f.Home.startRender(f.Home.root);await f.flush();
 const root=f.Home.root,row=root.querySelector('[data-row="genre:Persistent Genre"]');assert(row);assert.equal(calls,1);
 for(const delay of [30000,120000,600000]){await f.advance(delay);await f.flush();assert.equal(typeof row._load,'function');}
 assert.equal(calls,4,'initial attempt and all three retries remain available');
 f.Home.unmount(root.parentElement);assert.equal(row._load,null);assert.equal(f.Home.retryTimers.size,0);
});

test('L-09 preview root switches release old gestures and unmounting A preserves active B gestures',async t=>{
 const f=await fixture(t),a=f.Home.root,card=a.querySelector('.mqh-card'),target=card.querySelector('button,a');
 f.Pop.touchGesture={target,card};f.Pop.touchClick={target,card};f.Pop.pressing={card};f.Pop.touchReturnFocus=target;f.Pop.pendingCard=card;
 const b=await secondHome(f);assert.equal(f.Pop.root,b.root);
 for(const key of ['touchGesture','touchClick','pressing','touchReturnFocus','pendingCard'])assert.equal(f.Pop[key],null,key+' must not retain A');
 const cardB=b.root.querySelector('.mqh-card'),targetB=cardB.querySelector('button,a'),gesture={target:targetB,card:cardB};
 f.Pop.touchGesture=gesture;f.Home.unmount(a.parentElement);assert.equal(f.Pop.root,b.root);assert.equal(f.Pop.touchGesture,gesture);
});


function touchPreview(f,root){
 const card=root.querySelector('.mqh-card[data-id]:not(.mqh-card--library)'),art=card.querySelector('.mqh-art');
 for(const type of ['pointerdown','pointerup']){
  const event=new f.w.Event(type,{bubbles:true,cancelable:true});
  Object.assign(event,{pointerType:'touch',pointerId:7,isPrimary:true,clientX:30,clientY:30});art.dispatchEvent(event);
 }
 const click=new f.w.MouseEvent('click',{bubbles:true,cancelable:true,detail:1});art.dispatchEvent(click);
 assert(click.defaultPrevented);assert(f.Pop.node&&f.Pop.touchMode);assert(f.Pop.touchReturnFocus);
 return {card,target:f.Pop.touchReturnFocus,node:f.Pop.node};
}
function assertReleasedPreview(f){
 for(const key of ['root','node','card','pendingCard','labelRects','touchGesture','touchClick','pressing','touchReturnFocus'])assert.equal(f.Pop[key],null,key+' must release its private DOM reference');
}

for(const change of ['signout','user'])test('L-09 touch preview to native Details clears private references before '+change,async t=>{
 const f=await fixture(t),root=f.Home.root,page=root.closest('#indexPage'),preview=touchPreview(f,root);
 f.Pop.touchGesture={target:preview.target,card:preview.card};f.Pop.touchClick={target:preview.target,card:preview.card};f.Pop.pressing={card:preview.card};
 const details=f.el('section',{id:'itemDetailPage',class:'page'});f.document.body.append(details);page.classList.add('hide');
 f.w.history.replaceState(null,'','#/details?id=movie0');details.dispatchEvent(new f.w.Event('viewshow',{bubbles:true}));
 assertReleasedPreview(f);assert.equal(root._mqPopBindings,undefined);assert.equal(root._mqPopBound,undefined);assert(!preview.node.isConnected);
 if(change==='signout')f.setUser(null);else f.setUser('replacement');
 for(const tick of f.intervals)tick();await f.flush();
 assertReleasedPreview(f);assert(!root.isConnected);assert.equal(root._mqHome,undefined);assert.equal(f.Home.roots.size,0);
});

test('L-09 a direct null preview-root transition unbinds private listeners and a cached Home restores touch focus after Back',async t=>{
 const f=await fixture(t),root=f.Home.root,page=root.closest('#indexPage'),first=touchPreview(f,root);
 f.Pop.root=null;assertReleasedPreview(f);assert.equal(root._mqPopBindings,undefined);assert(!first.node.isConnected);
 f.Pop.root=null;assertReleasedPreview(f);
 await f.Home.show(page);await f.flush();assert.equal(f.Pop.root,root);assert(root._mqPopBindings.length>0);
 const returned=touchPreview(f,root);f.Pop.dismissTouch();assert.equal(f.document.activeElement,returned.target);assert.equal(f.Pop.touchReturnFocus,null);
});

test('L-09 stale A native-hide and teardown preserve B touch preview and its live interactions',async t=>{
 const f=await fixture(t),a=f.Home.root,pageA=a.closest('#indexPage'),b=await secondHome(f),preview=touchPreview(f,b.root);
 const gesture={target:preview.target,card:preview.card};f.Pop.touchGesture=gesture;
 pageA.dispatchEvent(new f.w.Event('viewbeforehide',{bubbles:true}));
 assert.equal(f.Pop.root,b.root);assert.equal(f.Pop.node,preview.node);assert.equal(f.Pop.touchGesture,gesture);assert.equal(f.Pop.touchReturnFocus,preview.target);
 f.Home.unmount(a.parentElement);
 assert.equal(f.Pop.root,b.root);assert.equal(f.Pop.node,preview.node);assert.equal(f.Pop.touchGesture,gesture);assert.equal(f.Pop.touchReturnFocus,preview.target);
 assert(preview.node.isConnected);assert(b.root._mqPopBindings.length>0);
});
