'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { within } = require('../../tools/test_support.cjs');
const { card: libraryCard } = require('../../tools/fixtures/jellyfin/library-card.cjs');
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('M-5 card user state takes one snapshot and preserves native metadata', async t => {
    const f = await runtime(t);
    const marker = Symbol('native metadata');
    let reads = 0;
    const source = { Played: false, IsFavorite: 'unconfirmed', [marker]: 'preserve' };
    Object.defineProperty(source, 'Key', { enumerable: true, get() { return 'native-' + (++reads); } });
    const state = f.UserState.read({ Id: 'movie0', UserData: source });
    assert.equal(reads, 1, 'native metadata is read once per card snapshot');
    assert.equal(state.Key, 'native-1');
    assert.equal(state[marker], 'preserve');
    assert.equal(state.Played, false);
    assert(!Object.hasOwn(state, 'IsFavorite'));
    assert(state.__mqUnknown.includes('IsFavorite'));
    assert(!Object.keys(state).includes('__mqUnknown'));
    assert.equal(source.IsFavorite, 'unconfirmed');
});

test('M-5 native user metadata stays an own property and cannot provide inherited watched state', async t => {
    const f = await runtime(t);
    const source = JSON.parse('{"__proto__":{"Played":true}}');
    const state = f.UserState.read({ Id: 'movie0', UserData: source });
    assert(Object.hasOwn(state, '__proto__'), 'native metadata must be copied as data');
    assert.equal(state.Played, undefined);
    assert(state.__mqUnknown.includes('Played'));
});

test('native list observation rejects a replaced wrapper response and follows the replacement API', async t => {
    const f=await runtime(t), held=gate();
    f.client.getItems=()=>held.promise;f.UserState.watchLists(f.client);
    const pending=f.client.getItems('viewer',{});
    const replacement=async()=>({Items:[{Id:'replacement',UserData:{IsFavorite:false}}]});
    f.client.getItems=replacement;f.UserState.watchLists(f.client);
    held.resolve({Items:[{Id:'retired',UserData:{IsFavorite:true}}]});
    const retired=(await pending).Items[0];
    assert(f.UserState.read(retired).__mqUnknown.includes('IsFavorite'),'a retired observer cannot authorize its pending response');
    const current=(await f.client.getItems('viewer',{})).Items[0];
    assert.equal(f.UserState.read(current).IsFavorite,false);
    f.UserState.watchLists(null);
    assert.equal(f.client.getItems,replacement,'detach restores only the method currently owned by the observer');
});

test('a copied native list observer uses the replacement client without retaining the previous client closure', async t => {
    const f=await runtime(t), calls=[],held=gate();
    const query={Limit:7},option={native:true},envelope={Items:[{Id:'copy',UserData:{Played:true}}]};
    const original=f.client.getItems=function(...args){calls.push({receiver:this,args});return held.promise;};
    f.UserState.watchLists(f.client);
    const observed=f.client.getItems;f.UserState.watchLists(f.client);
    assert.equal(f.client.getItems,observed,'repeated observation does not layer wrappers');
    assert.equal(observed._mqUserLists.original,original);
    const replacement={...f.client};f.w.ApiClient=replacement;
    f.UserState.watchLists(replacement);
    const pending=replacement.getItems('viewer',query,option);
    assert.equal(replacement.getItems._mqUserLists.original,original);
    assert.equal(replacement.getItems._mqUserLists.client,replacement);
    assert.equal(observed._mqUserLists.active,false);
    assert.notEqual(pending,held.promise,'the live response is stamped before native callers receive it');
    assert.equal(calls.length,1);
    assert.equal(calls[0].receiver,replacement);
    assert.deepEqual(calls[0].args,['viewer',query,option]);
    assert.equal(calls[0].args[1],query);
    assert.equal(calls[0].args[2],option);
    const receiver={};
    assert.equal(replacement.getItems.call(receiver,'viewer',query,option),held.promise,'a detached receiver gets the exact native promise');
    assert.equal(calls[1].receiver,receiver);
    held.resolve(envelope);
    assert.equal(await pending,envelope);
    assert.equal(f.UserState.read(envelope.Items[0]).Played,true);
});

test('native list responses requested for another user or a detached receiver cannot authorize user state', async t => {
    const f=await runtime(t), receivers=[];
    // Advance past the initial legacy unstamped-item compatibility epoch.
    f.setUser('other');f.UserState.ensure(f.Data.scope());f.setUser('viewer');f.UserState.ensure(f.Data.scope());
    f.client.getItems=async function(){receivers.push(this);return {Items:[{Id:'foreign',UserData:{Played:true}}]};};
    f.UserState.watchLists(f.client);
    const foreign=(await f.client.getItems('other',{})).Items[0];
    assert(f.UserState.read(foreign).__mqUnknown.includes('Played'));
    const detached=f.client.getItems, receiver={};
    const item=(await detached.call(receiver,'viewer',{})).Items[0];
    assert.equal(receivers[1],receiver,'the observer preserves the original receiver');
    assert(f.UserState.read(item).__mqUnknown.includes('Played'));
});

test('native list observation preserves malformed responses and request failures without publishing state', async t => {
    const f=await runtime(t), malformed={Items:{Id:'bad',UserData:{Played:true}}}, failure=new Error('list offline');
    f.client.getItems=async()=>malformed;f.UserState.watchLists(f.client);
    assert.equal(await f.client.getItems('viewer',{}),malformed);
    assert.equal(f.UserState.values.has('bad'),false);
    f.client.getItems=async()=>{throw failure;};f.UserState.watchLists(f.client);
    await assert.rejects(f.client.getItems('viewer',{}),error=>error===failure);
    assert.equal(f.UserState.values.has('bad'),false);
});

test('retained native list functions preserve native calls without trusting data after detach or client replacement', async t => {
    const f=await runtime(t), results=[];
    f.setUser('other');f.UserState.ensure(f.Data.scope());f.setUser('viewer');f.UserState.ensure(f.Data.scope());
    f.client.getItems=async function(uid,query){assert.equal(uid,'viewer');assert.equal(query.limit,1);const result={Items:[{Id:'retained',UserData:{Played:true}}]};results.push(result);return result;};
    f.UserState.watchLists(f.client);
    const retained=f.client.getItems;
    f.w.ApiClient={...f.client};
    const replaced=await retained.call(f.client,'viewer',{limit:1});
    assert.equal(replaced,results[0]);
    assert(f.UserState.read(replaced.Items[0]).__mqUnknown.includes('Played'));
    f.UserState.watchLists(null);
    const detached=await retained.call(f.client,'viewer',{limit:1});
    assert.equal(detached,results[1]);
    assert(f.UserState.read(detached.Items[0]).__mqUnknown.includes('Played'));
});

test('native list observation tolerates null and mixed responses and preserves an external method carrying unrelated metadata', async t => {
    const f=await runtime(t);let response=null,calls=0;
    const external=async()=>{calls++;return response;};
    // A wrapper replaced by another extension may carry copied metadata; it
    // remains the callable owner when that metadata does not identify it.
    external._mqUserLists={wrapper:()=>{},original:()=>{throw Error('obsolete method');}};
    f.client.getItems=external;f.UserState.watchLists(f.client);
    assert.equal(await f.client.getItems('viewer',{}),null);
    response={Items:[null,3,'invalid',{Id:'mixed',UserData:{Played:false}}]};
    assert.equal(await f.client.getItems('viewer',{}),response);
    assert.equal(calls,2);
    assert.deepEqual(response.Items.slice(0,3),[null,3,'invalid']);
    assert.equal(f.UserState.read(response.Items[3]).Played,false);
    f.UserState.watchLists(null);assert.equal(f.client.getItems,external);
});

test('native library preview and state controls coalesce the same actor-owned item read', async t => {
    const f = await runtime(t), held = gate(), entered = gate();
    let calls = 0;
    f.client.getItem = async (uid, id) => { calls++; assert.equal(uid, 'viewer'); assert.equal(id, 'movie0'); entered.resolve(); return held.promise; };
    const card = f.el('div', { 'data-id': 'movie0', 'data-serverid': 'server' });
    const metadata = f.LibraryHover.load(card);
    const state = f.UserState.resolve({ Id: 'movie0' });
    await within(entered.promise, 2000, 'native item request did not start');
    assert.equal(calls, 1);
    held.resolve({ Id: 'movie0', Name: 'Current', UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } });
    assert.equal((await metadata).Name, 'Current'); assert.equal(await state, true);
    assert.equal(f.UserState.read({ Id: 'movie0' }).IsFavorite, true);
});

test('native library preview discards a previous actor item response and reloads for the current actor', async t => {
    const f = await runtime(t), held = gate(), entered = gate(), calls = [];
    f.client.getItem = async (uid, id) => { calls.push(uid); if (uid === 'viewer') { entered.resolve(); return held.promise; } return { Id: id, Name: 'Current actor', UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }; };
    const card = f.el('div', { 'data-id': 'movie0', 'data-serverid': 'server' });
    const old = f.LibraryHover.load(card); await within(entered.promise, 2000, 'native item request did not start');
    f.setUser('other'); f.UserState.ensure(f.Data.scope());
    const current = await f.LibraryHover.load(card);
    held.resolve({ Id: 'movie0', Name: 'Previous actor', UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 1 } });
    assert.equal(await old, null); assert.equal(current.Name, 'Current actor');
    assert.equal((await f.LibraryHover.load(card)).Name, 'Current actor');
    assert.deepEqual(calls, ['viewer', 'other']);
});

async function nativeCard(t) {
    const f = await runtime(t, { beforeRun(w) {
        w.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    } });
    f.w.location.hash = '#/movies?topParentId=movies&mqClassic=1';
    const page = f.el('div', { id: 'moviesPage', class: 'libraryPage page' });
    const host = f.el('div', { class: 'itemsContainer' });
    host.innerHTML = libraryCard('movie0', 'Movie');
    const card = host.firstElementChild;
    page.append(host); f.document.body.append(page);
    for (const node of [page, host]) {
        node.getBoundingClientRect = () => ({ left: 0, top: 80, right: 1024, bottom: 768, width: 1024, height: 688 });
        Object.defineProperty(node, 'clientWidth', { configurable: true, value: 1024 });
    }
    card.getBoundingClientRect = card.querySelector('.cardContent > .cardImageContainer').getBoundingClientRect = () =>
        ({ left: 24, top: 100, right: 200, bottom: 364, width: 176, height: 264 });
    f.LibraryHover.prepare(page); f.Pop.attach(page);
    f.document.elementFromPoint = () => card; f.Pop.pointer = { x: 200, y: 200 };
    await f.flush();
    // Native list rendering supplies metadata synchronously. Touch can open
    // that snapshot while the shared full-item/state request remains pending.
    f.LibraryHover.capture([{ ...f.movies[0], UserData: {} }]);
    return { ...f, card };
}

test('native-card touch rail preview hydrates matching user controls with one request', async t => {
    const f = await nativeCard(t), held = gate(), entered = gate(); let calls = 0;
    f.client.getItem = async (uid, id) => {
        calls++; assert.equal(uid, 'viewer'); assert.equal(id, 'movie0'); entered.resolve(); return held.promise;
    };
    assert(f.Pop.open(f.card, 'touch'), 'a usable rail renders the touch snapshot');
    await within(entered.promise, 2000, 'touch rail item request did not start');
    const state = f.UserState.resolve({ Id: 'movie0' }); assert.equal(calls, 1);
    held.resolve({ ...f.movies[0], Overview: 'Current', UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } });
    assert.equal(await state, true); await f.flush();
    assert(f.Pop.node);
    assert.equal(f.Pop.node.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'), 'true');
    assert.equal(calls, 1);
});

test('native account transition removes its snapshot and rejects old enrichment while the current account reloads', async t => {
    const f = await nativeCard(t), held = gate(), entered = gate(), calls = [];
    f.client.getItem = async (uid, id) => {
        calls.push(uid);
        if (uid === 'viewer') { entered.resolve(); return held.promise; }
        return { ...f.movies[0], Id: id, Overview: 'Current user', UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    };
    f.Pop.open(f.card); await within(entered.promise, 2000, 'native item request did not start');
    f.setUser('other'); f.UserState.ensure(f.Data.scope());
    // Real account/router signals reconcile the already displayed snapshot;
    // merely changing a getter is not an observable authentication event.
    f.w.dispatchEvent(new f.w.Event('popstate'));
    assert.equal(f.Pop.node,null,'the native transition synchronously removes the previous account preview');
    held.resolve({ ...f.movies[0], Overview: 'Old user', UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 9 } });
    await f.flush(); assert.equal(f.Pop.node, null);
    assert.equal(f.LibraryHover.peek(f.card),null,'the new actor cannot reuse the previous native list snapshot');
    f.LibraryHover.prepare(f.card.closest('.libraryPage'));f.Pop.attach(f.card.closest('.libraryPage'));
    f.LibraryHover.capture([{ ...f.movies[0], UserData: {} }]);
    f.Pop.open(f.card); await f.flush();
    assert(f.Pop.node);
    assert.equal(f.Pop.node.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'), 'false');
    assert.deepEqual(calls, ['viewer', 'other']);
});
