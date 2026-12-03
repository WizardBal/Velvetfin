const { within } = require('../../tools/test_support.cjs');
'use strict';
// L-08: raw offsets, unique cards and known My List membership changes.
// This does not promise a snapshot across undetected server-side mutations.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const gate = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
const normalize = id => String(id).replace(/-/g, '').toLowerCase();
const ids = rows => Array.from(rows, item => item.Id);
const cardIds = f => Array.from(f.Browse.node.querySelectorAll('.mqh-grid > .mqh-card[data-id]'), card => card.dataset.id);
const titles = (f, count, prefix = 'title') => Array.from({ length: count }, (_, index) => ({ ...f.movies[index % f.movies.length],
    Id: prefix + index, Name: prefix + index, SortName: prefix + String(index).padStart(3, '0'),
    UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } }));

async function earlyFixture(t) {
    const f = await runtime(t, { autoIntersect: false });
    f.w.history.replaceState({}, '', '/');
    f.Home.root = f.el('div', { class: 'mqh-root' }); f.document.body.append(f.Home.root);
    return f;
}

test('Browse newest uses the item creation date when the content date is null', async t => {
    const f = await earlyFixture(t);
    const fallback = { ...f.movies[0], DateLastMediaAdded: null, DateCreated: '2025-02-01' };
    const older = { ...f.movies[1], DateLastMediaAdded: '2025-01-01', DateCreated: '2025-03-01' };
    f.Data.recent = async () => [older, fallback];
    f.Browse.open('recent');
    await f.flush();
    f.Browse.change({ sort: 'added' });
    await f.flush();
    assert.deepEqual(cardIds(f), [fallback.Id, older.Id]);
});

for (const key of ['continue', 'recent']) test('M-4 a retired ' + key + ' first Browse window stops waiting on its native response', async t => {
    const entered = gate(), release = gate();
    let requests = 0, completed = 0;
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false, response: async (route, query) => {
        const playback = key === 'continue' && route === 'UserItems/Resume';
        const releaseYear = key === 'recent' && route === 'Items' && query.has('MinPremiereDate') && query.get('IncludeItemTypes') === 'Movie';
        if (!playback && !releaseYear) return;
        requests++;
        if (requests === 1) {
            entered.resolve();
            await release.promise;
            completed++;
        }
    } });
    const original = f.Browse.load;
    let first, settled = false;
    f.Browse.load = function () {
        const load = original.apply(this, arguments);
        first ??= load.then(() => { settled = true; });
        return load;
    };
    t.after(release.resolve);
    f.Browse.open(key);
    await within(entered.promise, 10000, 'Waiting for the native ' + key + ' first request');
    const retired = f.Browse.state;
    assert(first); assert(retired.loading);
    assert.equal(requests, 1); assert.equal(settled, false);
    f.Browse.detach(); await f.flush();
    assert.equal(completed, 0, 'the native response is still held');
    assert.equal(settled, true, 'the retired Browse wait settles before the native response');
    assert.equal(retired.items.length, 0); assert.equal(retired.all, null); assert.equal(retired.error, false);
    release.resolve(); await first; await f.flush();
    assert.equal(completed, 1); assert.equal(requests, 1);
    assert.equal(retired.items.length, 0); assert.equal(retired.all, null); assert.equal(retired.error, false);
    f.Browse.sync(); await f.flush();
    assert.equal(requests, 2);
    assert(cardIds(f).length, 'the reopened Browse loads and renders a current window');
});

test('M-4 Browse recommendations still wait for their original provider settlement', async t => {
    const f = await earlyFixture(t), entered = gate(), release = gate();
    f.Data.because = () => { entered.resolve(); return release.promise; };
    t.after(() => release.resolve(null));
    const original = f.Browse.load;
    let pending, settled = false;
    f.Browse.load = function () {
        pending = original.apply(this, arguments).then(() => { settled = true; });
        return pending;
    };
    f.Browse.open('because');
    await within(entered.promise, 10000, 'Waiting for the recommendations provider');
    f.Browse.detach(); await f.flush();
    assert.equal(settled, false);
    release.resolve({ items: [f.movies[0]] }); await pending;
    assert.equal(settled, true);
});

test('a retired recommendation visibility failure cannot start another provider read', async t => {
    const f = await earlyFixture(t), entered = gate(), release = gate();
    let requests = 0;
    f.Data.because = async () => {
        if (++requests !== 1) return { items: [f.movies[0]] };
        entered.resolve();
        await release.promise;
        throw new f.VisibilityChangedError();
    };
    t.after(release.resolve);
    const original = f.Browse.load;
    let pending;
    f.Browse.load = function () { return pending = original.call(this); };
    f.Browse.open('because');
    await within(entered.promise, 10000, 'Waiting for the recommendations provider');
    const retired = f.Browse.state;
    f.Browse.detach();
    release.resolve();
    await pending; await f.flush();
    assert.equal(requests, 1);
    assert.equal(retired.items.length, 0);
    assert.equal(retired.error, false);
});

for (const result of [null, { items: [] }]) test('an early-mounted provider completes an empty result at a non-hash URL: ' + JSON.stringify(result), async t => {
    const f = await earlyFixture(t); let reads = 0;
    f.Data.because = async () => { reads++; return result; };
    f.Browse.open('because'); await f.flush();
    assert.equal(reads, 1); assert.equal(f.Browse.path, null); assert.equal(f.Browse.inUrl, false);
    assert.equal(f.Browse.state.done, true); assert.equal(f.Browse.state.loading, false); assert.equal(f.Browse.state.error, false);
    assert.deepEqual(cardIds(f), []); assert.equal(f.Browse.node._ui.end.textContent, 'Nothing here yet.');
});

test('an early-mounted failed provider can Retry to a completed empty feed on its owning URL', async t => {
    const f = await earlyFixture(t); let reads = 0;
    f.Data.because = async () => { if (++reads === 1) throw Error('offline'); return null; };
    f.Browse.open('because'); await f.flush(); assert.equal(f.Browse.state.error, true);
    f.Browse.node._ui.end.querySelector('button').click(); await f.flush();
    assert.equal(reads, 2); assert.equal(f.Browse.state.done, true); assert.equal(f.Browse.state.error, false);
    assert.equal(f.Browse.node._ui.end.textContent, 'Nothing here yet.');
});

test('an early-mounted feed cannot commit or dispatch another request after its non-hash route changes', async t => {
    const f = await earlyFixture(t), entered = gate(), release = gate(); let reads = 0;
    f.Data.because = async () => { reads++; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs'); return { items: [f.movies[0]] }; };
    f.Browse.open('because'); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    f.w.history.replaceState({}, '', '/other'); release.resolve(); await f.flush();
    assert.deepEqual(cardIds(f), []); assert.equal(f.Browse.state.items.length, 0);
    // A late callback must not assign the new URL to the old feed, even if
    // loading has otherwise settled and a caller asks for another page.
    f.Browse.state.loading = false; await f.Browse.load(); f.Browse.change({ sort: 'name' }); await f.flush();
    assert.equal(reads, 1); assert.deepEqual(cardIds(f), []);
});

test('an early-mounted Retry cannot dispatch on a different non-hash route', async t => {
    const f = await earlyFixture(t); let reads = 0;
    f.Data.because = async () => { reads++; throw Error('offline'); };
    f.Browse.open('because'); await f.flush(); const retry = f.Browse.node._ui.end.querySelector('button');
    f.w.history.replaceState({}, '', '/other'); retry.click(); await f.flush();
    assert.equal(reads, 1); assert.equal(f.Browse.state.error, true);
});

test('an early-mounted Retry keeps the error when the server changes at the same URL', async t => {
    const f = await earlyFixture(t);
    let reads = 0;
    f.Data.because = async () => { reads++; throw Error('offline'); };
    f.Browse.open('because'); await f.flush();
    const node = f.Browse.node, retry = node._ui.end.querySelector('button'), url = f.w.location.href;
    assert(retry);
    f.client.serverId = () => 'another-server';
    retry.click();
    assert.equal(f.Browse.node, node);
    assert.equal(f.w.location.href, url);
    assert.equal(f.Browse.state.error, true);
    assert.equal(reads, 1);
});

async function fixture(t, key = 'latestMovies', install) {
    const listeners = [];
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false, beforeRun: (_window, client) => {
        install?.(_window);
        client.subscribe = (types, handler) => { listeners.push({ types, handler }); return () => {}; };
    } });
    const reads = [];
    let rows = titles(f, 103), responder;
    f.Data.page = async (params, start, limit) => {
        const read = { params: { ...params }, start, limit }; reads.push(read);
        if (responder) return responder(read);
        const selected = params.IncludeItemTypes === 'Movie' || params.IncludeItemTypes === 'Series' ? rows.filter(item => item.Type === params.IncludeItemTypes) : rows;
        const items = selected.slice(start, start + limit);
        return { items, next: start + items.length, done: start + items.length >= selected.length, total: selected.length };
    };
    const open = async () => { f.w.history.replaceState({}, '', '#/home?mq=' + key); f.Browse.sync(); await f.flush(); };
    const emit = (list, uid = 'viewer') => {
        f.UserState.watchClient();
        const listener = listeners.find(entry => entry.types.includes('UserDataChanged'));
        assert(listener, 'the user-data subscription is installed');
        listener.handler({ Data: { UserId: uid, UserDataList: list } });
    };
    return Object.assign(f, { reads, open, emit, rows: () => rows, setRows: value => { rows = value; }, respond: value => { responder = value; } });
}

test('M-4 a queued Browse intersection cannot load another feed generation', async t => {
    const reads = [];
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false, response: (route, query) => {
        if (route === 'Items' && query.get('IncludeItemTypes') === 'Movie' && query.get('Limit') === '48') {
            reads.push(Number(query.get('StartIndex') || 0));
        }
    } });
    f.Browse.open('latestMovies');
    await f.flush();
    const oldObserver = f.Browse.io, oldSentinel = f.Browse.node._ui.sentinel;
    assert(oldObserver.nodes.has(oldSentinel));
    assert.deepEqual(reads, [0]);
    assert.equal(cardIds(f).length, 48);

    f.Browse.detach();
    f.Browse.open('latestMovies', { fresh: true });
    await f.flush();
    const activeObserver = f.Browse.io, activeSentinel = f.Browse.node._ui.sentinel;
    assert.notEqual(activeObserver, oldObserver);
    assert.notEqual(activeSentinel, oldSentinel);
    assert(!oldSentinel.isConnected);
    assert(activeObserver.nodes.has(activeSentinel));
    assert.deepEqual(reads, [0, 0]);
    const firstPage = cardIds(f);
    assert.equal(firstPage.length, 48);

    oldObserver.fn([{ target: oldSentinel, isIntersecting: true }], oldObserver);
    await f.flush();
    assert.deepEqual(reads, [0, 0], 'the disconnected observer cannot page the replacement feed');
    assert.deepEqual(cardIds(f), firstPage);

    activeObserver.fn([{ target: activeSentinel, isIntersecting: false }], activeObserver);
    await f.flush();
    assert.deepEqual(reads, [0, 0], 'the current sentinel is still outside the prefetch window');

    activeObserver.fn([{ target: activeSentinel, isIntersecting: true }], activeObserver);
    await f.flush();
    assert.deepEqual(reads, [0, 0, 48]);
    assert.deepEqual(cardIds(f), ids(f.movies));
});

test('M-4 a queued Browse fallback cannot page a replacement feed', async t => {
    const f = await fixture(t);
    await f.open();
    const Observer = f.w.IntersectionObserver, before = new Set(f.timers.keys());
    delete f.w.IntersectionObserver;
    f.Browse.watch();
    const queued = [...f.timers].filter(([id]) => !before.has(id));
    assert.equal(queued.length, 1, 'missing IntersectionObserver schedules one fallback');
    const [[timer, task]] = queued;
    f.w.IntersectionObserver = Observer;
    f.Browse.detach();
    const cancelled = !f.timers.has(timer);
    // Hold a callback already dequeued by the browser until the replacement is ready.
    f.timers.delete(timer);
    f.Browse.open('latestMovies', { fresh: true });
    await f.flush();
    task.fn();
    await f.flush();
    assert.deepEqual(f.reads.map(read => read.start), [0, 0], 'the retired fallback cannot page the replacement');
    assert(cancelled, 'detaching removes the scheduled timeout');

    delete f.w.IntersectionObserver;
    f.Browse.watch();
    await f.advance(0);
    await f.flush();
    assert.deepEqual(f.reads.map(read => read.start), [0, 0, 48, 96]);
    assert.deepEqual(cardIds(f), ids(f.rows()), 'an active fallback can still load every remaining page');
});

test('M-4 a retained Browse with a retired paging lifetime schedules no fallback', async t => {
    const f = await fixture(t);
    await f.open();
    delete f.w.IntersectionObserver;
    const node = f.Browse.node, timers = [...f.timers.keys()];
    f.Browse.lifetime.abort();
    assert(node.isConnected, 'the view can remain mounted during retirement');
    f.Browse.watch();
    assert.deepEqual([...f.timers.keys()], timers, 'an already-retired feed does not allocate a paging timeout');
    await f.flush();
    assert.deepEqual(f.reads.map(read => read.start), [0]);
});

test('L-08 an unchanged generation pages every title once with raw server offsets', async t => {
    const f = await fixture(t); await f.open();
    await f.Browse.load(); await f.Browse.load(); await f.Browse.load();
    assert.deepEqual(f.reads.map(read => read.start), [0, 48, 96]);
    assert.deepEqual(cardIds(f), ids(f.rows())); assert.deepEqual(ids(f.Browse.state.items), ids(f.rows()));
    assert.equal(f.Browse.state.next, 103); assert.equal(f.Browse.state.done, true); assert.equal(f.Browse.state.seen.size, 103);
});

test('L-08 normalized duplicates within and across pages do not alter the raw cursor', async t => {
    const f = await fixture(t), rows = f.rows();
    f.setRows([rows[0], { ...rows[0], Id: 'TITLE-0' }, ...rows.slice(1, 47), { ...rows[0], Id: 'Title0' }, ...rows.slice(47)]);
    await f.open(); await f.Browse.load(); await f.Browse.load();
    const rendered = cardIds(f);
    assert.deepEqual(f.reads.map(read => read.start), [0, 48, 96]);
    assert.equal(f.Browse.state.next, 105); assert.equal(rendered.length, 103);
    assert.equal(new Set(rendered.map(normalize)).size, rendered.length);
    assert.deepEqual(rendered, ids(rows));
});

test('L-08 concurrent loads dispatch one physical page and append it once', async t => {
    const f = await fixture(t); await f.open();
    const entered = gate(), release = gate();
    f.respond(async read => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs'); return { items: f.rows().slice(read.start, read.start + 48), next: read.start + 48, done: false, total: 103 }; });
    const first = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    await Promise.all([f.Browse.load(), f.Browse.load()]); assert.equal(f.reads.length, 2);
    release.resolve(); await first;
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 96))); assert.equal(f.Browse.state.next, 96);
});

test('leaving a genre feed during its native lookup prevents an Items request', async t => {
    const f = await fixture(t, 'genre:Drama'), entered = gate(), release = gate();
    const native = f.client.getJSON;
    f.client.getJSON = function (url) {
        if (new URL(url).pathname !== '/Genres') return native.call(this, url);
        entered.resolve();
        return release.promise;
    };
    t.after(() => release.resolve({ Items: [] }));
    const original = f.Browse.load;
    let pending;
    f.Browse.load = function () { return pending = original.call(this); };
    f.Browse.open('genre:Drama');
    await within(entered.promise, 10000, 'Waiting for the native genre lookup');
    const retired = f.Browse.state, route = f.w.location.href;
    f.w.history.replaceState({}, '', '#/details?id=movie0');
    release.resolve({ Items: [{ Id: 'genre-drama', Name: 'Drama' }] });
    await pending; await f.flush();
    assert.equal(f.reads.length, 0, 'the outgoing genre lookup cannot dispatch Items');
    assert.equal(retired.items.length, 0);
    assert.equal(retired.error, false);
    f.Browse.detach();
    f.w.history.replaceState({}, '', route);
    f.Browse.sync(); await f.flush();
    assert.equal(f.reads.length, 1);
    assert.equal(f.reads[0].params.GenreIds, 'genre-drama');
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
});

test('L-08 a failed later request preserves cursor and dedupe state for Retry', async t => {
    const f = await fixture(t); await f.open(); const state = f.Browse.state, seen = state.seen;
    f.respond(() => { throw Error('offline'); }); await f.Browse.load();
    assert.equal(state.error, true); assert.equal(state.loading, false); assert.equal(state.next, 48);
    assert.equal(state.seen, seen); assert.equal(state.seen.size, 48); assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
    f.respond(null); f.Browse.node._ui.end.querySelector('button').click(); await f.flush();
    assert.deepEqual(f.reads.map(read => read.start), [0, 48, 48]); assert.equal(state.error, false);
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 96)));
});

test('L-08 card construction failure cannot consume cursor or seen IDs', async t => {
    const f = await fixture(t); await f.open();
    const bad = { ...f.rows()[48], Id: 'broken-card' }; Object.defineProperty(bad, 'Name', { get() { throw Error('bad title'); } });
    f.respond(read => ({ items: [f.rows()[48], bad], next: read.start + 2, done: false, total: 103 }));
    await f.Browse.load();
    assert.equal(f.Browse.state.error, true); assert.equal(f.Browse.state.next, 48); assert.equal(f.Browse.state.seen.size, 48);
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
    f.respond(null); f.Browse.node._ui.end.querySelector('button').click(); await f.flush();
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 96)), 'the valid title staged before the failure remains eligible on retry');
});

test('L-08 sort and type changes start a fresh seen set and discard an old in-flight page', async t => {
    const f = await fixture(t, 'mylist');
    f.setRows(f.rows().map((item, index) => ({ ...item, Type: index % 2 ? 'Series' : 'Movie' })));
    await f.open(); const old = f.Browse.state, oldIds = cardIds(f), entered = gate(), release = gate();
    f.respond(async read => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs'); return { items: [{ ...f.rows()[0], Id: 'obsolete' }], next: read.start + 1, done: true, total: 49 }; });
    const pending = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs'); f.respond(null);
    f.Browse.change({ sort: 'name', type: 'Series' }); await f.flush();
    const current = f.Browse.state; assert.notEqual(current, old); assert.notEqual(current.seen, old.seen);
    assert.equal(f.reads.at(-1).start, 0); assert.equal(f.reads.at(-1).params.SortBy, 'SortName');
    assert.equal(f.reads.at(-1).params.IncludeItemTypes, 'Series'); assert.equal(current.items.length, 48);
    release.resolve(); await pending;
    assert.equal(current.next, 48); assert.equal(current.total, 51); assert.equal(cardIds(f).includes('obsolete'), false);
    assert.deepEqual(ids(old.items), oldIds, 'obsolete state is never partially updated');
    await f.Browse.load(); assert.deepEqual(cardIds(f), ids(f.rows().filter(item => item.Type === 'Series')));
});

test('L-08 same-owner restore clones its seen set and continues without refetching earlier pages', async t => {
    const f = await fixture(t); await f.open(); const old = f.Browse.state;
    f.Browse.detach(); f.Browse.sync(); await f.flush();
    assert.equal(f.reads.length, 1); assert.notEqual(f.Browse.state.seen, old.seen);
    await f.Browse.load();
    assert.equal(old.seen.size, 48); assert.equal(f.Browse.state.seen.size, 96);
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 96))); assert.deepEqual(f.reads.map(read => read.start), [0, 48]);
});

for (const action of ['Back', 'sort', 'library update']) test('M-4 ' + action + ' retires the pending Browse page without waiting for its native read', async t => {
    const f = await fixture(t), entered = gate(), held = gate();
    t.after(() => held.resolve());
    await f.open();
    const old = f.Browse.state;
    f.respond(async read => {
        assert.equal(read.start, 48);
        entered.resolve(); await held.promise;
        throw new f.VisibilityChangedError();
    });
    let settled = false;
    const pending = f.Browse.load().then(() => { settled = true; });
    await within(entered.promise, 10000, 'Waiting for the old Browse page');
    f.respond(null);
    if (action === 'Back') { f.Browse.detach(); f.Browse.sync(); }
    else if (action === 'sort') f.Browse.change({ sort: 'name' });
    else assert.equal(f.Browse.queueLibraryRefresh(), true);
    await f.flush();
    if (!settled) {
        held.resolve(); await pending; await f.flush();
        assert.fail('the old view still waits for shared native work');
    }
    assert.equal(f.Browse.state.error, false);
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
    if (action === 'library update') {
        assert.equal(f.Browse.state, old, 'the old cards remain until explicit refresh');
        assert.equal(f.Browse.node._ui.update.hidden, false);
        f.Browse.node._ui.update.querySelector('button').click(); await f.flush();
        assert.equal(f.Browse.node._ui.update.hidden, true);
    }
    assert.deepEqual(f.reads.map(read => read.start), action === 'Back' ? [0, 48] : [0, 48, 0]);
    await f.Browse.load();
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 96)));
    assert.equal(f.reads.at(-1).start, 48);
    const count = f.reads.length;
    held.resolve(); await pending; await f.flush();
    assert.equal(f.reads.length, count, 'retired visibility failure cannot retry the old native page');
    assert.equal(f.Browse.state.error, false);
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 96)));
    assert.equal(old.next, 48);
});

for (const fail of [false, true]) test('L-08 a late detached ' + (fail ? 'failure' : 'page') + ' cannot mutate the restored feed', async t => {
    const f = await fixture(t); await f.open(); const old = f.Browse.state, entered = gate(), release = gate();
    f.respond(async read => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs'); if (fail) throw Error('obsolete failure');
        return { items: [{ ...f.rows()[48], Id: 'obsolete' }], next: read.start + 1, done: true, total: 49 }; });
    const pending = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    f.Browse.reset(); f.Browse.sync(); await f.flush(); const restored = f.Browse.state;
    assert.notEqual(restored, old); assert.equal(restored.loading, false); assert.equal(f.reads.length, 2);
    release.resolve(); await pending;
    assert.equal(restored.error, false); assert.equal(restored.next, 48); assert.equal(restored.seen.size, 48);
    f.respond(null); await f.Browse.load();
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 96))); assert.equal(old.seen.size, 48);
});

test('L-08 fetched-once windows dedupe while revealing raw positions and reset on sort', async t => {
    const f = await fixture(t, 'recent'), rows = f.rows(); let calls = 0;
    const window = [rows[0], ...rows.slice(0, 48), ...rows.slice(48)];
    f.Data.recent = async () => { calls++; return window; };
    await f.open(); await f.Browse.load(); await f.Browse.load();
    assert.deepEqual(cardIds(f), ids(rows)); assert.equal(f.Browse.state.next, 104); assert.equal(calls, 1);
    f.Browse.change({ sort: 'name' }); await f.flush(); await f.Browse.load(); await f.Browse.load();
    assert.deepEqual(cardIds(f), ids(rows)); assert.equal(calls, 1, 'sort reuses the owned window');
    assert.equal(f.Browse.state.seen.size, 103);
});

for (const change of ['user', 'client', 'server', 'hidden']) {
    const mutate = f => { if (change === 'user') f.setUser('other'); else if (change === 'client') f.w.ApiClient = { ...f.client };
        else if (change === 'server') f.client.serverId = () => 'other'; else f.Prefs.values.libsHidden = ['secret']; };
    if (change !== 'server') test('L-08 a ' + change + ' change before the monitor cannot dispatch another old-feed page', async t => {
        const f = await fixture(t); await f.open(); const state = f.Browse.state; mutate(f);
        await f.Browse.load(); assert.equal(f.reads.length, 1); assert.equal(state.next, 48); assert.equal(state.items.length, 48);
    });
    test('L-08 an in-flight page after a ' + change + ' change cannot publish cursor, seen IDs or cards', async t => {
        const f = await fixture(t); await f.open(); const state = f.Browse.state, entered = gate(), release = gate();
        f.respond(async read => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs'); return { items: [{ ...f.rows()[48], Id: 'obsolete' }], next: read.start + 1, done: true, total: 49 }; });
        const pending = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs'); mutate(f); release.resolve(); await pending;
        assert.equal(state.next, 48); assert.equal(state.total, 103); assert.equal(state.seen.size, 48);
        assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
    });
}

for (const action of ['removal', 'insertion']) test('L-08 a known favorite ' + action + ' restarts paging and drops an obsolete in-flight page', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows(), old = f.Browse.state;
    const entered = gate(), release = gate();
    f.respond(async read => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs'); return { items: [{ ...original[48], Id: 'obsolete' }], next: read.start + 1, done: true, total: 49 }; });
    const pending = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    f.respond(null);
    const target = action === 'removal' ? original[0] : { ...original[0], Id: 'inserted' };
    f.setRows(action === 'removal' ? original.slice(1) : [target, ...original]);
    f.emit([{ ItemId: target.Id, IsFavorite: action === 'insertion' }]); await f.flush();
    assert.notEqual(f.Browse.state, old); assert.equal(old._favoriteInvalid, true); assert.equal(f.reads.at(-1).start, 0);
    release.resolve(); await pending; await f.Browse.load(); await f.Browse.load();
    assert.deepEqual(cardIds(f), ids(f.rows())); assert.equal(f.Browse.state.next, f.rows().length);
    assert.equal(f.Browse.state.done, true); assert.equal(cardIds(f).includes('obsolete'), false);
});

test('L-08 committed favorite writes reconcile My List only after success, while failures leave paging intact', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows(), initial = f.Browse.state;
    const entered = gate(), release = gate(); f.client.ajax = async () => { entered.resolve(); return release.promise; };
    const button = f.favButton(original[0]); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    assert.equal(f.Browse.state, initial); assert.equal(f.reads.length, 1, 'optimism cannot reset a server cursor');
    f.setRows(original.slice(1)); release.resolve({}); await f.flush();
    assert.notEqual(f.Browse.state, initial); assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
    const afterSuccess = f.Browse.state, reads = f.reads.length;
    f.client.ajax = async () => { throw Error('write rejected'); };
    const failed = f.favButton(original[1]); f.document.body.append(failed); failed.click(); await f.flush();
    assert.equal(f.Browse.state, afterSuccess); assert.equal(f.reads.length, reads); assert.equal(afterSuccess.next, 48);
    await f.Browse.load(); await f.Browse.load(); assert.deepEqual(cardIds(f), ids(f.rows()));
});

for (const focused of ['removed', 'retained']) test('L-08 confirmed removal parks keyboard focus and restores the ' + focused + ' card after refresh', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows();
    const target = original[1], focusedItem = focused === 'removed' ? target : original[2];
    const card = f.Browse.node.querySelector('.mqh-grid > .mqh-card[data-id="' + focusedItem.Id + '"]');
    const hit = card.querySelector('.mqh-hit'); assert(hit); hit.focus(); assert.equal(f.document.activeElement, hit);
    const entered = gate(), release = gate();
    f.respond(async read => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs');
        return { items: f.rows().slice(0, 48), next: 48, done: false, total: f.rows().length }; });
    f.client.ajax = async () => ({}); f.setRows(original.filter(item => item.Id !== target.Id));
    const button = f.favButton(target); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    assert.equal(f.document.activeElement, f.Browse.node._ui.title, 'focus stays on the feed while its replacement is pending');
    release.resolve(); await f.flush();
    const expected = f.Browse.node.querySelector('.mqh-grid > .mqh-card[data-id="' + original[2].Id + '"] .mqh-hit');
    assert(expected); assert.equal(f.document.activeElement, expected, 'focus returns to the retained card or the next card after removal');
});

test('L-08 a user focus move during My List refresh is respected after the response', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows();
    const hit = f.Browse.node.querySelector('.mqh-grid > .mqh-card[data-id="' + original[1].Id + '"] .mqh-hit');
    hit.focus(); assert.equal(f.document.activeElement, hit);
    const entered = gate(), release = gate();
    f.respond(async () => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs');
        return { items: f.rows().slice(0, 48), next: 48, done: false, total: f.rows().length }; });
    f.client.ajax = async () => ({}); f.setRows(original.slice(1));
    const button = f.favButton(original[0]); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    assert.equal(f.document.activeElement, f.Browse.node._ui.title);
    const elsewhere = f.document.createElement('button'); f.document.body.append(elsewhere); elsewhere.focus();
    release.resolve(); await f.flush(); assert.equal(f.document.activeElement, elsewhere);
});

for (const change of ['user', 'route']) test('L-08 a pending My List focus restoration is cancelled after a ' + change + ' change', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows();
    const hit = f.Browse.node.querySelector('.mqh-grid > .mqh-card[data-id="' + original[1].Id + '"] .mqh-hit');
    hit.focus(); assert.equal(f.document.activeElement, hit);
    const entered = gate(), release = gate();
    f.respond(async () => { entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_browse_paging.cjs');
        return { items: f.rows().slice(0, 48), next: 48, done: false, total: f.rows().length }; });
    f.client.ajax = async () => ({}); f.setRows(original.slice(1));
    const button = f.favButton(original[0]); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    assert.equal(f.document.activeElement, f.Browse.node._ui.title);
    if (change === 'user') f.setUser('other'); else f.w.history.replaceState({}, '', '#/other');
    const elsewhere = f.document.createElement('button'); f.document.body.append(elsewhere); elsewhere.focus();
    release.resolve(); await f.flush(); assert.equal(f.document.activeElement, elsewhere);
    assert.deepEqual(cardIds(f), [], 'the obsolete response cannot publish cards');
});

test('L-08 a successful unfavorite after revision invalidation restarts My List before its field reconciliation finishes', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows(), before = f.Browse.state;
    const entered = gate(), release = gate(), getEntered = gate(), getRelease = gate();
    f.client.ajax = async () => { entered.resolve(); return release.promise; };
    f.client.getItem = async () => { getEntered.resolve(); return getRelease.promise; };
    const button = f.favButton(original[0]); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    const write = Array.from(f.UserState.writes.values()).find(value => value.field === 'IsFavorite'); assert(write);
    f.UserState.invalidate(); assert(f.UserState.floor >= write.token.revision, 'foreground/reconnect invalidation advances beyond the pending write');
    f.setRows(original.slice(1)); release.resolve({}); await within(getEntered.promise, 10000, 'Waiting for getEntered.promise in check_browse_paging.cjs'); await f.flush();
    assert.notEqual(f.Browse.state, before, 'confirmed server membership invalidates the offset even when its field cannot be published');
    assert.equal(before._favoriteInvalid, true); assert.equal(f.reads[1].start, 0);
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
    await f.Browse.load(); await f.Browse.load(); assert.deepEqual(cardIds(f), ids(f.rows()), 'the title shifted across the old offset is not skipped');
    getRelease.resolve({ ...original[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(f.UserState.read(original[0]).IsFavorite, false);
});

test('L-08 a failed unfavorite after revision invalidation cannot reset the My List cursor', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const before = f.Browse.state, original = f.rows();
    const entered = gate(), release = gate(); f.client.ajax = async () => { entered.resolve(); return release.promise; };
    f.client.getItem = async () => ({ ...original[0], UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } });
    const button = f.favButton(original[0]); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    f.UserState.invalidate(); release.reject(Error('unfavorite rejected')); await f.flush();
    assert.equal(f.Browse.state, before); assert.equal(f.reads.length, 1); assert.equal(before.next, 48);
    assert.equal(before._favoriteInvalid, undefined);
    await f.Browse.load(); await f.Browse.load(); assert.deepEqual(cardIds(f), ids(original));
});

for (const change of ['user']) test('L-08 a successful unfavorite from a stale ' + change + ' cannot invalidate the current My List', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows();
    const entered = gate(), release = gate(); f.client.ajax = async () => { entered.resolve(); return release.promise; };
    const button = f.favButton(original[0]); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    f.UserState.invalidate();
    f.setUser('other');
    f.UserState.ensure(f.Data.scope()); f.Browse.detach(); f.Browse.last = null;
    f.setRows(titles(f, 103, 'current')); f.Browse.sync(); await f.flush();
    const current = f.Browse.state, count = f.reads.length; assert.notEqual(current, null);
    release.resolve({}); await f.flush();
    assert.equal(f.Browse.state, current); assert.equal(f.reads.length, count); assert.equal(current.next, 48);
    assert.equal(current._favoriteInvalid, undefined); assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
});

for (const cover of ['details', 'dialog', 'detached']) test('L-08 a favorite event while ' + cover + ' defers work and returns to a fresh My List', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows(), old = f.Browse.state; let dialog;
    if (cover === 'details') { f.document.querySelector('#indexPage').classList.add('hide'); f.w.history.replaceState({}, '', '#/details?id=' + original[0].Id); }
    else if (cover === 'dialog') { dialog = f.document.createElement('div'); dialog.className = 'MuiModal-root'; f.document.body.append(dialog); }
    else f.Browse.detach();
    f.setRows(original.slice(1)); f.emit([{ ItemId: original[0].Id, IsFavorite: false }]); await f.flush();
    assert.equal(f.reads.length, 1); assert.equal(old._favoriteInvalid, true);
    if (dialog) dialog.remove();
    f.document.querySelector('#indexPage').classList.remove('hide'); f.w.history.replaceState({}, '', '#/home?mq=mylist');
    f.Browse.sync({ shown: true }); await f.flush(); await f.Browse.load(); await f.Browse.load();
    assert.deepEqual(cardIds(f), ids(f.rows())); assert.equal(f.reads[1].start, 0);
});

for (const menu of [false, true]) test('L-08 dismissing a native ' + (menu ? 'menu' : 'dialog') + ' reconciles invalidated My List after restoring its URL', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const original = f.rows(), old = f.Browse.state;
    if (menu) f.Pop.holdForMenu();
    const container = f.el('div', { class: menu ? 'dialogContainer' : 'MuiModal-root' });
    const dialog = menu ? f.el('div', { class: 'dialog actionSheet' }) : container;
    if (menu) container.append(dialog); f.document.body.append(container);
    if (menu) dialog.dispatchEvent(new f.w.Event('open', { bubbles: true }));
    f.w.history.replaceState({}, '', '#/home'); f.Browse.sync();
    assert(f.Browse.dialogHold, 'the temporary native route keeps the exact feed mounted');
    f.setRows(original.slice(1)); f.emit([{ ItemId: original[0].Id, IsFavorite: false }]); await f.flush();
    assert.equal(f.reads.length, 1); assert.equal(old._favoriteInvalid, true);
    container.remove(); await f.flush();
    assert.equal(f.Browse.urlKey(), 'mylist'); assert.notEqual(f.Browse.state, old);
    assert.deepEqual(cardIds(f), ids(f.rows().slice(0, 48)));
    assert.equal(f.reads[1].start, 0, 'URL restoration also reconciles the invalidated offset scan');
});

test('L-08 unrelated user-data notifications and unchanged favorite values do not restart paging', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const state = f.Browse.state;
    f.UserState.set(f.rows()[0], { IsFavorite: true });
    f.emit([{ ItemId: f.rows()[0].Id, IsFavorite: false }], 'someone-else');
    f.emit([{ ItemId: f.rows()[0].Id, Played: true }]);
    f.emit([{ ItemId: f.rows()[0].Id, IsFavorite: true }]); await f.flush();
    assert.equal(f.Browse.state, state); assert.equal(f.reads.length, 1);
});

test('L-08 an old subscription cannot restart a current-owner My List', async t => {
    const f = await fixture(t, 'mylist'); await f.open(); const state = f.Browse.state;
    f.UserState.watchClient(); f.setUser('other'); f.emit([{ ItemId: f.rows()[0].Id, IsFavorite: false }]); await f.flush();
    assert.equal(f.Browse.state, state); assert.equal(f.reads.length, 1); assert.equal(state._favoriteInvalid, undefined);
});

test('L-08 hidden-only titles stay excluded while a shared title pages through a visible library', async t => {
    let inventory, visible;
    const reads = [];
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false, response: (route, q) => {
        if (route === 'UserViews') return { Items: [{ Id: 'secret', CollectionType: 'movies' }, { Id: 'public', CollectionType: 'movies' }] };
        if (route !== 'Items' || !inventory) return;
        const parent = q.get('ParentId'), start = Number(q.get('StartIndex') || 0), limit = Number(q.get('Limit') || 48);
        const rows = parent === 'secret' ? inventory : parent === 'public' ? visible : [...inventory, ...visible];
        reads.push({ parent, start }); return { Items: rows.slice(start, start + limit), TotalRecordCount: rows.length };
    } });
    visible = titles(f, 55); const shared = { ...visible[0], Id: 'shared' }; visible[0] = shared;
    inventory = [{ ...shared, Id: 'hidden-only' }, shared];
    await f.PrivateSettings.load(); f.Prefs.values.libsHidden = ['secret']; f.Visibility.reset(); await f.Visibility.ready();
    reads.length = 0; f.w.history.replaceState({}, '', '#/home?mq=latestMovies'); f.Browse.sync(); await f.flush(); await f.Browse.load();
    assert.deepEqual(cardIds(f), ids(visible)); assert.equal(cardIds(f).includes('hidden-only'), false);
    assert.equal(cardIds(f).filter(id => id === 'shared').length, 1);
    assert.deepEqual(reads, [{ parent: 'public', start: 0 }, { parent: 'public', start: 48 }]);
    assert.equal(f.Browse.state.next, 55); assert.equal(f.Browse.state.done, true);
});

test('sync adopts an early non-hash feed into its home URL without blocking later sort or loading', async t => {
    const f = await earlyFixture(t); f.Prefs.homeOn = () => true; const reads = [];
    f.Data.page = async (_params, start, limit) => { reads.push(start); const rows = f.movies.slice(start, start + limit); return { items: rows, next: start + rows.length, done: start + rows.length >= 60, total: 60 }; };
    f.Browse.open('latestMovies'); await f.flush(); const old = f.Browse.state;
    f.w.history.replaceState({}, '', '#/home?mq=latestMovies'); f.Browse.sync(); await f.flush();
    assert.notEqual(f.Browse.state, old); assert.equal(f.Browse.routeUrl, f.w.location.href); assert.equal(f.Browse.path, '#/home');
    assert.equal(f.Browse.state.items.length, 48); await f.Browse.load(); assert.equal(f.Browse.state.items.length, 60);
    f.Browse.change({ sort: 'name' }); await f.flush(); assert.equal(f.Browse.state.sort, 'name'); assert.equal(f.Browse.state.items.length, 48);
    assert.deepEqual(reads, [0, 48, 0]);
});

test('sync reopens a same-feed changed URL and rejects the old pending page while preserving loaded pages', async t => {
    const f = await fixture(t); await f.open(); const old = f.Browse.state, release = gate(), entered = gate(); let first = true;
    f.respond(read => { if (first) { first = false; entered.resolve(); return release.promise; } const rows = f.rows().slice(read.start, read.start + read.limit); return { items: rows, next: read.start + rows.length, done: read.start + rows.length >= 103, total: 103 }; });
    const pending = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    f.w.history.replaceState({}, '', '#/home?mq=latestMovies&view=changed'); f.Browse.sync(); await f.flush();
    assert.notEqual(f.Browse.state, old); assert.equal(f.Browse.state.items.length, 48); await f.Browse.load();
    const current = f.Browse.state; assert.equal(current.items.length, 96);
    release.resolve({ items: [{ ...f.movies[0], Id: 'stale-route-page' }], next: 49, done: false, total: 103 }); await pending; await f.flush();
    assert.equal(f.Browse.state, current); assert.equal(current.next, 96); assert(!cardIds(f).includes('stale-route-page'));
    assert.deepEqual(f.reads.map(read => read.start), [0, 48, 48]);
});

test('a same-feed URL transition recovers a failed provider with current Retry and sort controls', async t => {
    const f = await earlyFixture(t); f.Prefs.homeOn = () => true; let reads = 0, fail = true;
    f.Data.because = async () => { reads++; if (fail) throw Error('offline'); return { items: [f.movies[0]] }; };
    f.Browse.open('because'); await f.flush(); const staleRetry = f.Browse.node._ui.end.querySelector('button');
    f.w.history.replaceState({}, '', '#/home?mq=because'); f.Browse.sync(); await f.flush();
    assert.equal(reads, 2); assert.equal(f.Browse.state.error, true); staleRetry.click(); await f.flush(); assert.equal(reads, 2);
    fail = false; f.Browse.node._ui.end.querySelector('button').click(); await f.flush();
    assert.equal(reads, 3); assert.equal(f.Browse.state.items.length, 1); f.Browse.change({ sort: 'name' }); await f.flush();
    assert.equal(f.Browse.state.sort, 'name'); assert.equal(f.Browse.state.error, false);
});

async function partialFixture(t) {
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false });
    const partial = [{ ...f.episode, Id: 'partial-current' }]; partial._mqPartial = true;
    let reads = 0, respond = () => partial;
    f.Data.continueWatching = async () => { reads++; return respond(); };
    f.Browse.open('continue'); await f.flush();
    return Object.assign(f, { partial, reads: () => reads, respond: value => { respond = value; } });
}

for (const retirement of ['sort', 'library update']) test('M-4 a ' + retirement + ' retires the delayed Continue Watching read', async t => {
    let partial = true;
    const requests = [];
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false, response: (route, query) => {
        if (route === 'UserItems/Resume' || route === 'Shows/NextUp') {
            requests.push([route, query.get('userId')]);
            if (route === 'Shows/NextUp' && partial) throw Error('Next Up unavailable');
        }
    } });
    const initial = new Set(f.timers.keys());
    f.Browse.open('continue'); await f.flush();
    const old = f.Browse.state;
    const retryAfter = delay => [...f.timers].filter(([id, timer]) => !initial.has(id) && timer.at === f.w.Date.now() + delay);
    const oldRetry = retryAfter(30000);
    assert.equal(oldRetry.length, 1);
    const [[retiredId, retired]] = oldRetry;
    assert(old.all?._mqPartial);
    assert.deepEqual(cardIds(f), ['episode']);
    const sources = ['UserItems/Resume', 'Shows/NextUp'];
    assert.deepEqual(requests.map(([route]) => route), sources);
    await f.advance(1000);
    if (retirement === 'sort') {
        f.Browse.change({ sort: 'name' });
    } else {
        assert.equal(f.Browse.queueLibraryRefresh(), true);
        assert.equal(f.Browse.state, old);
        assert.deepEqual(cardIds(f), ['episode'], 'the native notice retains the existing cards');
        const update = f.Browse.node._ui.update;
        assert.equal(update.hidden, false);
        assert(!f.timers.has(retiredId), 'the notice retires the timer before the user refreshes');
        update.querySelector('button').click();
    }
    assert(!f.timers.has(retiredId), 'the retired feed releases its pending timeout immediately');
    await f.flush();
    const current = f.Browse.state;
    assert.notEqual(current, old);
    assert(current.all?._mqPartial);
    const expected = retirement === 'sort' ? sources : sources.concat(sources);
    assert.deepEqual(requests.map(([route]) => route), expected, 'sort reuses its loaded window and explicit refresh rereads');
    assert.equal(retryAfter(30000).length, 1, 'the current state schedules one retry');
    partial = false;
    await f.advance(29000);
    retired.fn(); await f.flush();
    assert.deepEqual(requests.map(([route]) => route), expected, 'a queued retired callback cannot start either source');
    await f.advance(999); await f.flush();
    assert.deepEqual(requests.map(([route]) => route), expected);
    await f.advance(1); await f.flush();
    assert.deepEqual(requests.map(([route]) => route), expected.concat(sources));
    assert(requests.every(([, uid]) => uid === f.Data.scope().uid));
    assert.equal(f.Browse.state, current);
    assert(!current.all._mqPartial);
    assert.deepEqual(cardIds(f), ['episode']);
});

test('a recovered Continue Watching window watches its next page and retains its prefix', async t => {
    const f = await partialFixture(t), state = f.Browse.state;
    const recovered = Array.from({ length: 60 }, (_, index) => ({ ...f.episode, Id: 'recovered-' + index }));
    const watch = f.Browse.watch;
    let watched = 0;
    f.Browse.watch = function () { watched++; return watch.call(this); };
    f.respond(() => recovered);
    await f.advance(30000); await f.flush();
    assert.equal(f.Browse.state, state);
    assert.equal(watched, 1, 'the recovered window observes its next-page sentinel');
    assert.deepEqual(cardIds(f), ids(recovered.slice(0, 48)));
    assert.equal(state.done, false);
    await f.Browse.load(); await f.flush();
    assert.deepEqual(cardIds(f), ids(recovered));
    assert.equal(state.done, true);
    assert.equal(f.reads(), 2, 'the next page is read from the recovered window');
});

for (const change of ['route', 'actor', 'client', 'server', 'hidden', 'hidden-page']) test('a queued partial-feed retry cannot dispatch after ' + change, async t => {
    const f = await partialFixture(t), state = f.Browse.state;
    if (change === 'route') f.w.history.replaceState({}, '', '#/details?id=movie0');
    if (change === 'actor') f.setUser('other');
    if (change === 'client') f.w.ApiClient = { ...f.client };
    if (change === 'server') f.client.serverId = () => 'other';
    if (change === 'hidden') f.Prefs.values.libsHidden = ['private'];
    if (change === 'hidden-page') f.document.querySelector('#indexPage').classList.add('hide');
    await f.advance(30000); await f.flush(); assert.equal(f.reads(), 1); assert.equal(state._mqPartialJob, null);
});

test('a partial-feed retry completing on another route neither changes retained cards nor reschedules itself', async t => {
    const f = await partialFixture(t), state = f.Browse.state, before = cardIds(f), entered = gate(), release = gate();
    f.respond(() => { entered.resolve(); return release.promise; });
    await f.advance(30000); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    f.w.history.replaceState({}, '', '#/details?id=movie0'); f.Browse.sync();
    release.resolve([{ ...f.episode, Id: 'stale-retry-result' }]); await f.flush();
    assert.equal(f.Browse.state, state); assert.deepEqual(cardIds(f), before); assert.equal(state._mqPartialPending, false); assert.equal(state._mqPartialJob, null);
    await f.advance(30000); await f.flush(); assert.equal(f.reads(), 2);
});

test('returning Home reopens a partial feed and an older in-flight retry cannot replace the returned state', async t => {
    const f = await partialFixture(t), old = f.Browse.state, entered = gate(), release = gate(); let pending = true;
    f.respond(() => { if (pending) { pending = false; entered.resolve(); return release.promise; } return [{ ...f.episode, Id: 'returned-current' }]; });
    await f.advance(30000); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs');
    const url = f.w.location.href, page = f.document.querySelector('#indexPage');
    page.classList.add('hide'); f.w.history.replaceState({}, '', '#/details?id=movie0'); f.Browse.sync();
    page.classList.remove('hide'); f.w.history.replaceState({}, '', url); f.Browse.sync({ shown: true }); await f.flush();
    const returned = f.Browse.state; assert.notEqual(returned, old); assert.deepEqual(cardIds(f), ['returned-current']);
    release.resolve([{ ...f.episode, Id: 'stale-retry-result' }]); await f.flush();
    assert.equal(f.Browse.state, returned); assert.deepEqual(cardIds(f), ['returned-current']);
    await f.advance(30000); await f.flush(); assert.equal(f.reads(), 3);
});

test('a hidden partial feed resumes its retry on Home return even when the owning URL stayed unchanged', async t => {
    const f = await partialFixture(t), page = f.document.querySelector('#indexPage'); page.classList.add('hide');
    await f.advance(30000); await f.flush(); assert.equal(f.reads(), 1);
    page.classList.remove('hide'); f.respond(() => [{ ...f.episode, Id: 'resumed-current' }]); f.Browse.sync({ shown: true });
    await f.advance(30000); await f.flush(); assert.equal(f.reads(), 2); assert.deepEqual(cardIds(f), ['resumed-current']);
});

for (const change of ['route', 'actor', 'client', 'server', 'hidden', 'hidden-page']) test('scroll restoration timers cannot scroll after ' + change, async t => {
    const f = await fixture(t); await f.open(); const scrolls = []; f.w.scrollY = 0; f.w.scrollTo = (_x, y) => { scrolls.push(y); f.w.scrollY = y; };
    f.Browse.restoreScroll(600, f.Browse.state); assert.deepEqual(scrolls, [600]); scrolls.length = 0;
    if (change === 'route') f.w.history.replaceState({}, '', '#/details?id=movie0');
    if (change === 'actor') f.setUser('other');
    if (change === 'client') f.w.ApiClient = { ...f.client };
    if (change === 'server') f.client.serverId = () => 'other';
    if (change === 'hidden') f.Prefs.values.libsHidden = ['private'];
    if (change === 'hidden-page') f.document.querySelector('#indexPage').classList.add('hide');
    f.w.scrollY = 0; await f.advance(800); await f.flush(); assert.deepEqual(scrolls, []);
});

test('Home return restores its saved position without reviving scroll attempts from the previous route', async t => {
    const f = await fixture(t); await f.open(); const url = f.w.location.href, old = f.Browse.state, page = f.document.querySelector('#indexPage'), scrolls = [];
    f.w.scrollY = 0; f.w.scrollTo = (_x, y) => { scrolls.push(y); f.w.scrollY = y; };
    f.Browse.last.scrollY = 120; f.Browse.restoreScroll(600, old);
    page.classList.add('hide'); f.w.history.replaceState({}, '', '#/details?id=movie0'); f.Browse.sync(); scrolls.length = 0;
    f.w.scrollY = 0; await f.advance(250); await f.flush(); assert.deepEqual(scrolls, []);
    page.classList.remove('hide'); f.w.history.replaceState({}, '', url); f.Browse.sync({ shown: true }); await f.flush();
    assert.notEqual(f.Browse.state, old); assert(scrolls.includes(120)); assert(!scrolls.includes(600));
    await f.advance(800); await f.flush(); assert(!scrolls.includes(600));
});

test('M-4 a repeated Browse show keeps the newer restoration until its own deadline', async t => {
    const f = await fixture(t); await f.open();
    const state = f.Browse.state, scrolls = [];
    let wheelStop;
    const add = f.w.addEventListener.bind(f.w);
    f.w.addEventListener = (type, callback, options) => {
        if (type === 'wheel') wheelStop = callback;
        add(type, callback, options);
    };
    f.w.scrollTo = (_x, y) => { scrolls.push(y); f.w.scrollY = y; };
    const nativeScroll = y => {
        f.w.scrollY = y;
        f.w.dispatchEvent(new f.w.Event('scroll'));
    };
    nativeScroll(600);
    assert.equal(f.Browse.last.scrollY, 600);
    const timers = new Set(f.timers.keys());
    f.Browse.sync({ shown: true });
    const retiredTimers = [...f.timers].filter(([id]) => !timers.has(id));
    assert.deepEqual(retiredTimers.map(([, timer]) => timer.at - f.w.Date.now()), [80, 250, 600, 800]);
    const retiredStop = retiredTimers.at(-1)[1].fn;
    const retiredWheel = wheelStop;
    await f.advance(150); await f.flush();
    f.Browse.sync({ shown: true });
    assert.equal(f.Browse.state, state, 'native show retains the same Browse feed');
    const oldTimersReleased = retiredTimers.every(([id]) => !f.timers.has(id));
    await f.advance(650); await f.flush();
    retiredStop();
    retiredWheel(new f.w.Event('wheel'));
    nativeScroll(120);
    assert.equal(f.Browse.last.scrollY, 600, 'a passive scroll at the old deadline does not overwrite the saved position');
    await f.advance(150); await f.flush();
    nativeScroll(400);
    assert.equal(f.Browse.last.scrollY, 400, 'the current deadline releases scroll tracking');
    assert.deepEqual(scrolls, [], 'neither restoration moves an already positioned feed');
    assert(oldTimersReleased, 'a newer restoration immediately releases the first timer set');
});

test('M-4 a show event while the retained Browse is hidden allocates no restoration or partial retry', async t => {
    const f = await partialFixture(t), page = f.document.querySelector('#indexPage');
    page.classList.add('hide');
    await f.advance(30000); await f.flush();
    assert.equal(f.reads(), 1);
    const idsBefore = [...f.timers.keys()];
    const frame = f.w.requestAnimationFrame.bind(f.w);
    let frames = 0;
    f.w.requestAnimationFrame = callback => { frames++; return frame(callback); };
    f.Browse.sync({ shown: true });
    assert.equal(frames, 0, 'the unsuccessful immediate restore must not queue an animation frame');
    assert.deepEqual([...f.timers.keys()], idsBefore, 'the hidden feed allocates no new restore or retry timer');
    assert.equal(f.Browse.frozen, false);
    page.classList.remove('hide');
    f.respond(() => [{ ...f.episode, Id: 'visible-again' }]);
    f.Browse.sync({ shown: true });
    await f.advance(30000); await f.flush();
    assert.equal(f.reads(), 2);
    assert.deepEqual(cardIds(f), ['visible-again']);
});

for (const retirement of ['detach', 'sort', 'native route', 'wheel', 'account']) test('M-4 Browse releases restoration waits after ' + retirement, async t => {
    const f = await fixture(t); await f.open();
    const scrolls = [];
    const listeners = new Map();
    const add = f.w.addEventListener.bind(f.w), remove = f.w.removeEventListener.bind(f.w);
    const restorationEvents = ['wheel', 'touchstart', 'keydown', 'pointerdown', 'hashchange', 'popstate'];
    f.w.addEventListener = (type, callback, options) => {
        if (restorationEvents.includes(type)) listeners.set(callback, (listeners.get(callback) || 0) + 1);
        add(type, callback, options);
    };
    f.w.removeEventListener = (type, callback, options) => {
        if (restorationEvents.includes(type) && listeners.has(callback)) listeners.set(callback, listeners.get(callback) - 1);
        remove(type, callback, options);
    };
    f.w.scrollY = 600;
    f.w.dispatchEvent(new f.w.Event('scroll'));
    f.w.scrollTo = (_x, y) => { scrolls.push(y); f.w.scrollY = y; };
    const timers = new Set(f.timers.keys());
    f.Browse.sync({ shown: true });
    const pending = [...f.timers].filter(([id]) => !timers.has(id));
    assert.deepEqual(pending.map(([, timer]) => timer.at - f.w.Date.now()), [80, 250, 600, 800]);
    const stop = [...listeners.entries()].find(([, count]) => count === restorationEvents.length)?.[0];
    assert(stop, 'the restore operation owns the complete listener set');
    if (retirement === 'detach') f.Browse.detach();
    if (retirement === 'sort') f.Browse.change({ sort: 'name' });
    if (retirement === 'native route') { f.w.history.replaceState({}, '', '#/details?id=movie0'); f.Browse.sync(); }
    if (retirement === 'wheel') f.w.dispatchEvent(new f.w.Event('wheel'));
    if (retirement === 'account') { f.setUser('replacement'); f.w.dispatchEvent(new f.w.Event('popstate')); }
    assert(pending.every(([id]) => !f.timers.has(id)), 'retirement clears all pending restoration timers immediately');
    assert.equal(listeners.get(stop), 0, 'retirement removes the restoration listeners');
    await f.flush();
    scrolls.length = 0;
    f.w.scrollY = 0;
    for (const [, timer] of pending) timer.fn();
    await f.flush();
    assert.deepEqual(scrolls, [], 'a queued restoration cannot move the retired feed');
});

function nativeMenu(f) {
    f.Pop.holdForMenu();
    const container = f.el('div', { class: 'dialogContainer' }), dialog = f.el('div', { class: 'dialog actionSheet' });
    container.append(dialog); f.document.body.append(container); dialog.dispatchEvent(new f.w.Event('open', { bubbles: true }));
    return { container, dialog };
}

test('ordinary native menu dismissal restores mq and enables subsequent paging and sort without a favorite event', async t => {
    const f = await fixture(t); await f.open(); const old = f.Browse.state, oldNode = f.Browse.node, card = oldNode._ui.grid.firstChild;
    f.Pop.show(card, f.rows()[0], false); const preview = f.Pop.node; assert(preview);
    const menu = nativeMenu(f), length = f.w.history.length;
    f.w.history.replaceState({}, '', '#/home?dialog=options'); f.Browse.sync();
    assert.equal(f.Browse.routeUrl, null); assert.equal(f.Pop.menu.node, preview); assert(preview.isConnected&&card.isConnected,'native menu keeps its original anchor attached');
    await f.Browse.load(); oldNode.querySelector('[aria-label="Sort"] [role="radio"][aria-checked="false"]').click(); await f.flush();
    assert.equal(f.reads.length, 1,'temporary menu URL cannot dispatch a feed request');
    menu.container.remove(); await f.flush();
    assert.equal(f.Pop.menu, null); assert.equal(f.Browse.urlKey(), 'latestMovies'); assert.equal(f.w.history.length, length);
    assert.equal(new f.w.URLSearchParams(f.w.location.hash.split('?')[1]).get('dialog'), 'options');
    assert.equal(f.Browse.routeUrl, f.w.location.href); assert.notEqual(f.Browse.state, old); assert.equal(f.Browse.state.items.length, 48);
    await f.Browse.load(); assert.equal(f.Browse.state.items.length, 96); assert.equal(f.reads.at(-1).start, 48);
    const name = Array.from(f.Browse.node.querySelectorAll('[aria-label="Sort"] button')).find(button => button.textContent === 'A–Z'); assert(name); name.click(); await f.flush();
    assert.equal(f.Browse.state.sort, 'name'); assert.equal(f.reads.at(-1).start, 0);
});

test('a queued native Browse dialog callback cannot clear the replacement hold', async t => {
    const observers = new Map();
    const f = await fixture(t, 'latestMovies', w => {
        const NativeObserver = w.MutationObserver;
        w.MutationObserver = class extends NativeObserver {
            constructor(callback) {
                super(callback);
                observers.set(this, callback);
            }
        };
    });
    await f.open();
    const { history } = f.w, feed = '#/home?mq=latestMovies';
    const showDialog = label => {
        const dialog = f.el('div', { class: 'MuiModal-root', 'aria-label': label });
        f.document.body.append(dialog);
        history.replaceState({}, '', '#/home?native=dialog');
        f.Browse.sync();
        assert.equal(f.Browse.dialogHold?.dialog, dialog);
        return dialog;
    };
    const first = showDialog('Original dialog');
    const queued = observers.get(f.Browse.dialogHold.observer);
    assert.equal(typeof queued, 'function');
    history.replaceState({}, '', feed);
    f.Browse.sync();
    first.remove();
    const second = showDialog('Replacement dialog');
    const replacement = f.Browse.dialogHold, before = f.reads.length;
    const state = f.Browse.state;

    queued();
    assert.equal(f.Browse.dialogHold, replacement, 'the old callback cannot disconnect the live observer');
    assert.equal(f.Browse.state, state);
    assert.equal(f.Browse.urlKey(), null, 'only the live dialog can return to the feed');
    assert.equal(f.reads.length, before);

    second.remove();
    await f.flush();
    assert.equal(f.Browse.urlKey(), 'latestMovies');
    assert.equal(f.Browse.dialogHold, null);
    assert.equal(f.Browse.state.items.length, 48);
    assert.equal(f.reads.length, before, 'dialog handoff retains the loaded page');
});

test('native menu dismissal restores current Retry ownership while the pre-menu Retry stays stale', async t => {
    const f = await fixture(t); f.respond(() => { throw Error('offline'); }); await f.open();
    const staleRetry = f.Browse.node._ui.end.querySelector('button'); assert(staleRetry); const menu = nativeMenu(f);
    f.w.history.replaceState({}, '', '#/home'); f.Browse.sync(); staleRetry.click(); await f.flush(); assert.equal(f.reads.length, 1);
    menu.container.remove(); await f.flush(); assert.equal(f.Browse.urlKey(), 'latestMovies'); assert.equal(f.Browse.state.error, true); assert.equal(f.reads.length, 2);
    f.respond(null); staleRetry.click(); await f.flush(); assert.equal(f.reads.length, 2);
    f.Browse.node._ui.end.querySelector('button').click(); await f.flush();
    assert.equal(f.reads.length, 3); assert.equal(f.reads.at(-1).start, 0); assert.equal(f.Browse.state.error, false); assert.equal(f.Browse.state.items.length, 48);
});

test('native menu dismissal waits for a remaining dialog before restoring mq and paging', async t => {
    const f = await fixture(t); await f.open(); const old = f.Browse.state, anchor = f.Browse.node._ui.grid.firstChild, menu = nativeMenu(f);
    const remaining = f.el('div', { class: 'MuiModal-root' }); f.document.body.append(remaining);
    f.w.history.replaceState({}, '', '#/home?native=dialog'); f.Browse.sync(); menu.container.remove(); await f.flush();
    assert.equal(f.Pop.menu, null); assert.equal(f.Browse.urlKey(), null); assert.equal(f.Browse.state, old); assert(anchor.isConnected);
    assert(f.Browse.dialogHold); await f.Browse.load(); assert.equal(f.reads.length, 1);
    remaining.remove(); await f.flush();
    assert.equal(f.Browse.urlKey(), 'latestMovies'); assert.equal(f.Browse.routeUrl, f.w.location.href); assert.notEqual(f.Browse.state, old);
    await f.Browse.load(); assert.equal(f.reads.at(-1).start, 48); assert.equal(f.Browse.state.items.length, 96);
});

test('an old pending page cannot commit after a native menu restores the same feed URL', async t => {
    const f = await fixture(t); await f.open(); const old = f.Browse.state, entered = gate(), release = gate(); let held = true;
    f.respond(read => { if (held) { held = false; entered.resolve(); return release.promise; } const rows = f.rows().slice(read.start, read.start + read.limit); return { items: rows, next: read.start + rows.length, done: false, total: 103 }; });
    const pending = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_browse_paging.cjs'); const menu = nativeMenu(f);
    f.w.history.replaceState({}, '', '#/home'); f.Browse.sync(); menu.container.remove(); await f.flush();
    assert.notEqual(f.Browse.state, old); await f.Browse.load(); const current = f.Browse.state; assert.equal(current.items.length, 96);
    release.resolve({ items: [{ ...f.movies[0], Id: 'obsolete-menu-page' }], next: 49, done: false, total: 103 }); await pending; await f.flush();
    assert.equal(f.Browse.state, current); assert.equal(current.next, 96); assert(!cardIds(f).includes('obsolete-menu-page'));
});

test('native menu dismissal after navigation preserves the new route and dispatches no old feed request', async t => {
    const f = await fixture(t); await f.open(); const old = f.Browse.state, menu = nativeMenu(f);
    f.w.history.replaceState({}, '', '#/home'); f.Browse.sync(); f.w.history.replaceState({}, '', '#/details?id=movie0'); f.Browse.sync();
    menu.container.remove(); await f.flush();
    assert.equal(f.w.location.hash, '#/details?id=movie0'); assert.equal(f.Browse.state, old); assert.equal(f.Browse.routeUrl, null);
    await f.Browse.load(); assert.equal(f.reads.length, 1);
});

test('only the current visible native Home admits a queued retry',async t=>{
 const f=await partialFixture(t),state=f.Browse.state;
 const home=f.document.querySelector('#indexPage'),duplicate=home.cloneNode(false);
 f.document.body.prepend(duplicate);
 assert(state._mqPartialJob?.pending,'an owned partial Continue feed has a queued retry');
 await f.advance(30000);await f.flush();
 assert.equal(f.reads(),1,'a retained but non-current native Home cannot retry');
 assert.equal(state._mqPartialJob,null);
});

for (const filterCase of [
 { name: 'favorite', patch: { IsFavorite: false }, filters: { favorite: true }, flag: '_favoriteInvalid' },
 { name: 'played', patch: { Played: true }, filters: { played: 'unplayed' }, flag: '_playedInvalid' }
]) {
 test(`F-16 Home Browse filtered by ${filterCase.name} invalidates snapshots and refreshes when ${filterCase.name} changes`, async t => {
  const reads = [];
  const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false });
  const source = f.movies.slice(0, 4).map(item => ({ ...item, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } }));
  source.forEach(item => f.UserState.set(item, item.UserData));
  f.Data.page = async (params, start) => {
   reads.push({ start, filters: { ...params } });
   const matches = source.filter(item => filterCase.name === 'favorite' ? item.UserData.IsFavorite : !item.UserData.Played);
   return { items: matches, next: matches.length, done: true, total: matches.length };
  };
  f.Browse.open('latestMovies');
  await f.flush();
  f.Browse.change({ filters: filterCase.filters });
  await f.flush();
  const old = f.Browse.state;
  const beforeReads = reads.length;
  const field = filterCase.name === 'favorite' ? 'IsFavorite' : 'Played';
  source[0].UserData[field] = filterCase.patch[field];
  const token = f.UserState.startWrite(f.Data.scope(), source[0].Id, field);
  f.UserState.finishWrite(source[0], filterCase.patch, token);
  await f.flush();
  assert.notEqual(f.Browse.state, old, 'active filtered feed restarts');
  assert.equal(old[filterCase.flag], true, 'previous state is marked invalid');
  assert.equal(reads.length, beforeReads + 1);
  assert.equal(reads.at(-1).start, 0);
  assert(!cardIds(f).includes(source[0].Id));

  const remembered = f.Browse.last;
  const current = f.Browse.state;
  f.Browse.detach();
  source[1].UserData[field] = filterCase.patch[field];
  const token2 = f.UserState.startWrite(f.Data.scope(), source[1].Id, field);
  f.UserState.finishWrite(source[1], filterCase.patch, token2);
  await f.flush();
  assert.equal(current[filterCase.flag], true, 'detached filtered snapshot is marked invalid');
  assert.equal(remembered.at, 0);
 });
}

test('F-16 Library Browse filtered by favorite or played refreshes while #indexPage is hidden', async t => {
 const listeners = [];
 const reads = [];
 const source = Array.from({ length: 3 }, (_, i) => ({
  Id: 'lib' + i, Name: 'Lib ' + i, SortName: 'Lib ' + i, Type: 'Movie', ServerId: 'server',
  ImageTags: { Primary: 'p' }, BackdropImageTags: ['b'],
  UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 }
 }));
 const f = await runtime(t, {
  home: true, config: { rows: [] }, autoIntersect: false,
  beforeRun: (_w, client) => {
   client.subscribe = (types, handler) => { listeners.push({ types, handler }); return () => {}; };
  },
  response(route, query) {
   if (route === 'UserViews') return { Items: [{ Id: 'm1', Name: 'Movies', CollectionType: 'movies' }] };
   if (route === 'Items/Filters') return { Genres: [], OfficialRatings: [], Years: [] };
   if (route !== 'Items' || query.get('ParentId') !== 'm1') return;
   const filters = (query.get('Filters') || '').split(',').filter(Boolean);
   reads.push({ start: Number(query.get('StartIndex') || 0), filters });
   const items = source.filter(item =>
    (!filters.includes('IsFavorite') || item.UserData.IsFavorite) &&
    (!filters.includes('IsUnplayed') || !item.UserData.Played)
   );
   return { Items: items, TotalRecordCount: items.length };
  }
 });
 await f.Visibility.ready();
 source.forEach(item => f.UserState.set(item, item.UserData));
 const moviesPage = f.el('section', { id: 'moviesPage', class: 'page' });
 const libRoot = f.el('div', { class: 'mqh-library-root' });
 moviesPage.append(libRoot);
 f.document.body.append(moviesPage);
 f.document.querySelector('#indexPage').classList.add('hide');
 f.w.history.replaceState({}, '', '#/movies?topParentId=m1');

 f.Browse.open('library:movies:m1', { fromUrl: true, targetRoot: libRoot });
 await f.flush();
 f.Browse.change({ filters: { favorite: true, played: 'unplayed' } });
 await f.flush();
 assert.deepEqual(cardIds(f), ['lib0', 'lib1', 'lib2']);

 const firstState = f.Browse.state;
 const count1 = reads.length;
 source[0].UserData.IsFavorite = false;
 const favToken = f.UserState.startWrite(f.Data.scope(), source[0].Id, 'IsFavorite');
 f.UserState.finishWrite(source[0], { IsFavorite: false }, favToken);
 await f.flush();
 assert.notEqual(f.Browse.state, firstState, 'library browse refreshes on favorite change even when #indexPage is hidden');
 assert.equal(firstState._favoriteInvalid, true);
 assert.equal(reads.length, count1 + 1);
 assert(!cardIds(f).includes(source[0].Id));

 const secondState = f.Browse.state;
 const count2 = reads.length;
 source[1].UserData.Played = true;
 const playedToken = f.UserState.startWrite(f.Data.scope(), source[1].Id, 'Played');
 f.UserState.finishWrite(source[1], { Played: true }, playedToken);
 await f.flush();
 assert.notEqual(f.Browse.state, secondState, 'library browse refreshes on played change even when #indexPage is hidden');
 assert.equal(secondState._playedInvalid, true);
 assert.equal(reads.length, count2 + 1);
 assert(!cardIds(f).includes(source[1].Id));
});
