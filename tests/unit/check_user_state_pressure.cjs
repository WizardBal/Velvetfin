const { within } = require('../../tools/test_support.cjs');
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const rows = () => Array.from({ length: 5001 }, (_, n) => ({ Id: 'pressure' + n, UserData: { IsFavorite: true } }));

for (const source of ['query', 'notification']) test('F-13 ' + source + ' pressure crosses the real paint limit and repaints retained controls once', async t => {
    let notify;
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, fn) => { if (types.includes('UserDataChanged')) notify = fn; return () => {}; };
    } });
    f.UserState.invalidate();
    const controls = [{ Id: 'pressure4999', UserData: { IsFavorite: false, Played: false } },
        { Id: 'pressure5000', UserData: { IsFavorite: false, Played: false } }];
    f.client.getJSON = async () => ({ Items: controls }); await f.Data.query({});
    const buttons = controls.map(item => f.favButton(item, 'pressure'));
    f.document.body.append(...buttons);
    let paints = 0, scans = 0;
    for (const button of buttons) {
        const paint = button._mqPaint;
        button._mqPaint = function () { paints++; return paint.apply(this, arguments); };
    }
    const select = f.document.querySelectorAll.bind(f.document);
    f.document.querySelectorAll = selector => { if (selector === '[data-mq-userstate-id]') scans++; return select(selector); };
    const flush = f.UserState.flushPaint; let overflow = false;
    f.UserState.flushPaint = function () {
        overflow ||= this.paintAll && this.paintIds.size === 0;
        return flush.apply(this, arguments);
    };
    if (source === 'query') { f.client.getJSON = async () => ({ Items: rows() }); await f.Data.query({}); }
    else notify({ Data: { UserId: 'viewer', UserDataList: rows().map(item => ({ ItemId: item.Id, ...item.UserData })) } });
    assert(overflow, '5001 distinct IDs replace the pending ID set with one full repaint');
    assert.equal(scans, 1); assert.equal(paints, 2);
    assert.equal(f.UserState.values.size, 5000); assert.equal(f.UserState.values.has('pressure0'), false);
    assert.equal(f.UserState.paintIds.size, 0); assert.equal(f.UserState.paintTimer, null); assert.equal(f.UserState.paintAll, false);
    for (const button of buttons) assert.equal(button.getAttribute('aria-pressed'), 'true');
    await f.flush();
    assert.equal(scans, 1, 'the canceled zero-delay paint cannot scan the DOM again');
});

test('F-13 eviction prevents a delayed read from restoring evicted state or adding an older missing field', async t => {
    const held = gate(), entered = gate();
    const f = await runtime(t, { response: (route, params) => {
        if (route === 'Items' && params.get('SearchTerm') === 'before-pressure') { entered.resolve(); return held.promise; }
        if (route === 'Items' && params.get('SearchTerm') === 'pressure') return { Items: rows() };
    } });
    f.UserState.invalidate();
    const delayed = f.Data.query({ SearchTerm: 'before-pressure' }); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_pressure.cjs');
    await f.Data.query({ SearchTerm: 'pressure' });
    assert.equal(f.UserState.values.size, 5000);
    held.resolve({ Items: [{ Id: 'pressure0', UserData: { IsFavorite: false, Played: true } },
        { Id: 'pressure5000', UserData: { IsFavorite: false, Played: true } }] });
    const [evicted, retained] = await delayed;
    assert.equal(f.UserState.values.has('pressure0'), false, 'the old response cannot recreate an evicted entry');
    assert(evicted.UserData.__mqUnknown.includes('IsFavorite'));
    assert.equal(f.UserState.read(retained).IsFavorite, true);
    assert(f.UserState.read(retained).__mqUnknown.includes('Played'), 'an old read cannot add a field absent from the newer entry');
    f.client.getJSON = async () => ({ Items: [{ Id: 'pressure0', UserData: { IsFavorite: false, Played: true } }] });
    const [fresh] = await f.Data.query({});
    assert.equal(f.UserState.read(fresh).IsFavorite, false); assert.equal(f.UserState.read(fresh).Played, true);
    assert.equal(f.UserState.values.size, 5000);
});

test('F-13 a physical hydration crossing A to B to A cannot publish into the returned session', async t => {
    const f = await runtime(t), held = gate(), entered = gate();
    const calls = [];
    f.client.getItem = async (uid, id) => {
        calls.push([uid, id]);
        if (calls.length === 1) { entered.resolve(); return held.promise; }
        return { Id: id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    };
    const old = f.UserState.resolve({ Id: 'returnedsession' }); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_pressure.cjs');
    f.setUser('other'); f.UserState.watchClient();
    f.setUser('viewer'); f.UserState.watchClient();
    const current = { Id: 'returnedsession' }; assert.equal(await f.UserState.resolve(current), true);
    held.resolve({ Id: current.Id, UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 42 } });
    assert.equal(await old, false); await f.flush();
    assert.equal(f.UserState.read(current).IsFavorite, false); assert.equal(f.UserState.read(current).Played, false);
    assert.equal(f.UserState.activeRequests, 0); assert.equal(f.UserState.activeKeys.size, 0);
    assert.equal(f.UserState.pending.size, 0); assert.equal(f.UserState.failures.size, 0); assert.equal(calls.length, 2);
});

test('F-13 socket listeners and notification subscriptions are removed on replacement and signout', async t => {
    const subscriptions = [], sockets = [];
    function socket(w) {
        const target = new w.EventTarget(), listeners = new Map(), original = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
        target.addEventListener = (type, fn) => { listeners.set(type, fn); original(type, fn); };
        target.removeEventListener = (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); remove(type, fn); };
        sockets.push({ target, listeners }); return target;
    }
    const f = await runtime(t, { beforeRun: (w, client) => {
        client._webSocket = socket(w); client.isWebSocketOpen = () => true;
        client.subscribe = (types, fn) => {
            if (!types.includes('UserDataChanged')) return () => {};
            const record = { fn, stopped: 0 }; subscriptions.push(record); return () => { record.stopped++; };
        };
    } });
    assert.deepEqual([...sockets[0].listeners.keys()], ['open', 'close']);
    f.client._webSocket = socket(f.w); f.UserState.watchClient();
    assert.equal(sockets[0].listeners.size, 0); assert.equal(sockets[1].listeners.size, 2);
    const item = { Id: 'socketstate', UserData: { IsFavorite: false, Played: false } };
    f.UserState.set(item, item.UserData);
    const favorite = f.favButton(item, 'socket'), watched = f.watchedButton(item); f.document.body.append(favorite, watched);
    subscriptions[0].fn({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: true, Played: true }] } });
    assert.equal(favorite.getAttribute('aria-pressed'), 'true'); assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched');
    const generation = f.UserState.generation;
    sockets[0].target.dispatchEvent(new f.w.Event('close'));
    assert.equal(f.UserState.generation, generation, 'the removed socket cannot invalidate live controls');
    f.setUser(null); f.UserState.watchClient();
    assert.equal(sockets[1].listeners.size, 0); assert.equal(subscriptions[0].stopped, 1);
    assert.equal(f.UserState.subscriptionScope, null); assert.equal(f.UserState.socketHandlers, null);
    assert.equal(f.UserState.values.size, 0); assert.equal(f.UserState.paintTimer, null);
    subscriptions[0].fn({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: true, Played: true }] } });
    assert.equal(f.UserState.values.size, 0);
});

for (const retire of ['manual flush', 'actor replacement']) test('M-4 a retired UserState repaint from ' + retire + ' cannot consume the next batch', async t => {
    const f = await runtime(t), state = f.UserState;
    const first = { Id: 'firstpaint' }, second = { Id: 'secondpaint' };
    const seed = item => state.set(item, { IsFavorite: false });
    seed(first); seed(second);
    const before = f.favButton(first, 'paint'), later = f.favButton(second, 'paint');
    f.document.body.append(before, later);
    const paints = [];
    for (const [item, button] of [[first, before], [second, later]]) {
        const paint = button._mqPaint;
        button._mqPaint = function () { paints.push(item.Id); return paint.call(this); };
    }
    const publish = item => {
        const timers = new Set(f.timers.keys());
        state.publish(item.Id, { IsFavorite: true }, state.begin(f.Data.scope(), 'event'));
        const pending = [...f.timers].filter(([id, task]) => !timers.has(id) && task.at === f.w.Date.now());
        assert.equal(pending.length, 1, 'a new batch owns one zero-delay repaint');
        return pending[0];
    };
    assert.equal(before.getAttribute('aria-pressed'), 'false');
    assert.equal(later.getAttribute('aria-pressed'), 'false');
    const [oldId, old] = publish(first);
    if (retire === 'manual flush') {
        state.flushPaint();
        assert.equal(before.getAttribute('aria-pressed'), 'true');
    } else {
        f.setUser('different-viewer');
        state.ensure(f.Data.scope());
        assert.equal(state.values.has(first.Id), false, 'actor retirement clears the previous fields');
        seed(second);
    }
    assert(!f.timers.has(oldId), 'retirement removes its native timer');
    paints.length = 0;
    const [newId] = publish(second);
    old.fn();
    assert.deepEqual(paints, [], 'a dequeued stale callback cannot repaint another batch');
    assert(f.timers.has(newId), 'the current batch retains its native timeout');
    assert.equal(later.getAttribute('aria-pressed'), 'false');
    await f.advance(0);
    assert.deepEqual(paints, [second.Id]);
    assert.equal(later.getAttribute('aria-pressed'), 'true');
});
