'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

test('F-13 invalid metadata requests never call Jellyfin for a missing actor, item, or client method', async t => {
    const f = await runtime(t); let calls = 0;
    f.client.getItem = async () => { calls++; return null; };
    for (const item of [null, {}, { Id: '' }, { Id: 'x'.repeat(129) }]) {
        assert.equal(await f.UserState.load(item), null);
        assert.equal(await f.UserState.resolve(item), false);
    }
    f.setUser(null);
    assert.equal(await f.UserState.load({ Id: 'movie' }), null);
    assert.equal(await f.UserState.resolve({ Id: 'movie' }), false);
    f.setUser('viewer'); f.client.getItem = undefined;
    assert.equal(await f.UserState.load({ Id: 'movie' }), null);
    assert.equal(await f.UserState.resolve({ Id: 'movie' }), false);
    assert.equal(calls, 0);
});

test('F-13 malformed notification entries cannot pollute state but valid same-user entries still apply', async t => {
    const listeners = [];
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, fn) => { listeners.push({ types, fn }); return () => {}; };
    } });
    const listener = listeners.find(entry => entry.types.includes('UserDataChanged')); assert(listener);
    const item = { Id: 'safe', UserData: { IsFavorite: false, Played: false } };
    f.UserState.set(item, item.UserData);
    const button = f.favButton(item, 'safe'); f.document.body.append(button);
    listener.fn({ Data: { UserId: 'viewer', UserDataList: [null, {}, { ItemId: '' },
        { ItemId: 'z'.repeat(129), IsFavorite: true }, { ItemId: 'safe', IsFavorite: true }] } });
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(f.UserState.values.has('z'.repeat(129)), false);
    assert.equal(f.UserState.values.has(''), false);
});

test('F-13 a throwing unsubscribe does not carry old notifications into a replacement account', async t => {
    const listeners = [];
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, fn) => { listeners.push({ types, fn }); return () => { throw Error('socket already closed'); }; };
    } });
    const old = listeners.find(entry => entry.types.includes('UserDataChanged')); assert(old);
    f.setUser('another'); assert.doesNotThrow(() => f.UserState.watchClient());
    const current = listeners.filter(entry => entry.types.includes('UserDataChanged')).at(-1); assert.notEqual(current, old);
    const item = { Id: 'movie', UserData: { IsFavorite: false } };
    f.UserState.set(item, { IsFavorite: false });
    const button = f.favButton(item, 'fav'); f.document.body.append(button);
    old.fn({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: 'movie', IsFavorite: true }] } });
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    current.fn({ Data: { UserId: 'another', UserDataList: [{ ItemId: 'movie', IsFavorite: true }] } });
    assert.equal(button.getAttribute('aria-pressed'), 'true');
});

test('F-13 socket observation exceptions fall back to fresh actor-owned reads', async t => {
    const f = await runtime(t);
    Object.defineProperty(f.client, '_webSocket', { configurable: true, get() { throw Error('socket unavailable'); } });
    f.client.isWebSocketOpen = () => { throw Error('no socket status'); };
    assert.doesNotThrow(() => f.UserState.watchClient());
    Object.defineProperty(f.client, '_webSocket', { configurable: true, value: {
        addEventListener() { throw Error('cannot attach'); }, removeEventListener() { throw Error('cannot detach'); }
    } });
    assert.doesNotThrow(() => f.UserState.watchClient());
    assert.equal(f.UserState.socketHandlers, null);
    const item = { Id: 'stale', UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } };
    f.UserState.set(item, item.UserData); await f.advance(31000);
    let reads = 0;
    f.client.getItem = async (_uid, id) => { reads++; return { Id: id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }; };
    f.UserState.refreshOnOpen(item);
    const button = f.favButton(item, 'fav'); f.document.body.append(button);
    assert.equal(button.getAttribute('aria-pressed'), null);
    await f.flush();
    assert.equal(reads, 1);
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

test('F-13 refreshing an opened title does not retry an unrelated queued favorite', async t => {
    const f = await runtime(t);
    const opened = { Id: 'opened', UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const other = { Id: 'other' };
    const reads = [];
    f.client.getItem = async (_uid, id) => {
        reads.push(id);
        if (id === other.Id) return null;
        return { Id: id, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } };
    };
    f.UserState.set(opened, opened.UserData);
    const openedButton = f.favButton(opened, 'opened'), otherButton = f.favButton(other, 'other');
    f.document.body.append(openedButton, otherButton);
    await f.flush();
    assert.deepEqual(reads, ['other']);
    await f.advance(31000);

    const event = f.UserState.begin(f.Data.scope(), 'event');
    f.UserState.publish(other.Id, { Played: true }, event);
    f.UserState.refreshOnOpen(opened);
    assert.equal(openedButton.getAttribute('aria-pressed'), null, 'the opened title requests fresh state');
    await f.flush();
    assert.deepEqual(reads, ['other', 'opened'], 'an unrelated repaint must not reset the previous favorite attempt');
    assert.equal(openedButton.getAttribute('aria-pressed'), 'true');
    assert.equal(otherButton.getAttribute('aria-label'), 'Refresh My List status');

    otherButton.click();
    await f.flush();
    assert.deepEqual(reads, ['other', 'opened', 'other'], 'an explicit retry still reaches Jellyfin');
});

test('F-13 a full write budget and duplicate field writes fail closed', async t => {
    const f = await runtime(t), scope = f.Data.scope();
    const first = f.UserState.startWrite(scope, 'item0', 'Played'); assert(first);
    assert.equal(f.UserState.startWrite(scope, 'item0', 'Played'), null);
    for (let n = 1; n < 64; n++) assert(f.UserState.startWrite(scope, 'item' + n, 'Played'));
    assert.equal(f.UserState.startWrite(scope, 'overflow', 'Played'), null);
    f.UserState.cancelWrite(first);
    assert(f.UserState.startWrite(scope, 'overflow', 'Played'));
    f.setUser('replacement'); f.UserState.ensure(f.Data.scope());
    const item = { Id: 'item0', UserData: { Played: false } };
    f.UserState.set(item, { Played: false });
    f.UserState.finishWrite(item, { Played: true }, first);
    assert.equal(f.UserState.read(item).Played, false, 'the prior actor cannot publish its completed write');
});

test('F-13 failed-refresh bookkeeping stays bounded and evicts the oldest failure', async t => {
    const f = await runtime(t);
    for (let i = 0; i < 5001; i++) f.UserState.recordFailure('id' + i);
    assert.equal(f.UserState.failures.size, 5000);
    assert.equal(f.UserState.failures.has('id0'), false);
    assert.equal(f.UserState.failures.has('id5000'), true);
    f.UserState.recordFailure('id1');
    f.UserState.recordFailure('id5001');
    assert.equal(f.UserState.failures.has('id1'), true, 'a retried failure becomes the newest entry');
    assert.equal(f.UserState.failures.has('id2'), false);
});

test('F-13 malformed item responses leave controls retryable without trusting their values', async t => {
    const f = await runtime(t); let reads = 0;
    const item = { Id: 'wanted', UserData: { IsFavorite: false } };
    f.UserState.invalidate();
    f.client.getItem = async () => { reads++; return { Id: 'other', UserData: { IsFavorite: true } }; };
    const button = f.favButton(item, 'fav'); f.document.body.append(button); await f.flush();
    assert.equal(reads, 1);
    assert.equal(button.getAttribute('aria-pressed'), null);
    assert.equal(button.getAttribute('aria-label'), 'Refresh My List status');
    f.client.getItem = async (_uid, id) => { reads++; return { Id: id, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } }; };
    button.click(); await f.flush();
    assert.equal(reads, 2);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
});

test('F-13 a failed notification subscription retries after backoff and accepts current updates', async t => {
    let attempts = 0, listener;
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, fn) => {
            if (!types.includes('UserDataChanged')) return () => {};
            attempts++;
            if (attempts === 1) throw Error('temporarily unavailable');
            listener = fn; return () => {};
        };
    } });
    assert.equal(attempts, 1);
    f.UserState.watchClient(); assert.equal(attempts, 1);
    await f.advance(5001); f.UserState.watchClient();
    assert.equal(attempts, 2); assert(listener);
    const item = { Id: 'subscription-retry', UserData: { IsFavorite: false } };
    f.UserState.set(item, { IsFavorite: false });
    const button = f.favButton(item, 'fav'); f.document.body.append(button);
    listener({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: true }] } });
    assert.equal(button.getAttribute('aria-pressed'), 'true');
});

test('F-13 an old socket callback retained after failed cleanup cannot invalidate the replacement actor', async t => {
    const handlers = {};
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client._webSocket = {
            addEventListener(type, fn) { handlers[type] = fn; },
            removeEventListener() { throw Error('socket already disposed'); }
        };
        client.isWebSocketOpen = () => true;
        client.subscribe = () => () => {};
    } });
    const oldClose = handlers.close; assert(oldClose);
    f.w.ApiClient = { ...f.client, _webSocket: new f.w.EventTarget() };
    f.UserState.watchClient();
    const item = { Id: 'replacement-socket', UserData: { IsFavorite: false } };
    f.UserState.set(item, { IsFavorite: true });
    const button = f.favButton(item, 'fav'); f.document.body.append(button);
    oldClose();
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(f.UserState.read(item).IsFavorite, true);
});

test('F-13 a socket close after client replacement but before the monitor tick is ignored', async t => {
    const f = await runtime(t, { beforeRun: (w, client) => {
        client._webSocket = new w.EventTarget(); client.isWebSocketOpen = () => true;
        client.subscribe = () => () => {};
    } });
    const oldSocket = f.client._webSocket;
    f.w.ApiClient = { ...f.client, _webSocket: new f.w.EventTarget() };
    const generation = f.UserState.generation;
    oldSocket.dispatchEvent(new f.w.Event('close'));
    assert.equal(f.UserState.generation, generation, 'the old client cannot invalidate before ownership is refreshed');
    f.UserState.watchClient();
    const item = { Id: 'new-client', UserData: { IsFavorite: false } };
    f.UserState.set(item, { IsFavorite: true });
    assert.equal(f.UserState.read(item).IsFavorite, true);
});

test('F-13 an account switch before a scheduled metadata read prevents dispatch', async t => {
    const f = await runtime(t); let calls = 0;
    f.client.getItem = async () => { calls++; return { Id: 'private', UserData: { IsFavorite: true } }; };
    const pending = f.UserState.resolve({ Id: 'private' });
    f.setUser('replacement');
    assert.equal(await pending, false);
    assert.equal(calls, 0);
    assert.equal(f.UserState.failures.has('private'), false);
});

test('F-13 draining other reads does not duplicate a timed-out request still in flight', async t => {
    const f = await runtime(t);
    let finishOld, finishOther;
    const old = new Promise(resolve => { finishOld = resolve; });
    const other = new Promise(resolve => { finishOther = resolve; });
    t.after(() => { finishOld(null); finishOther(null); });
    const calls = [];
    f.client.getItem = async (_uid, id) => {
        calls.push(id);
        if (id === 'hung' && calls.filter(value => value === 'hung').length === 1) return old;
        if (id === 'other') return other;
        return { Id: id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    };
    const first = f.UserState.resolve({ Id: 'hung' });
    await Promise.resolve(); await Promise.resolve();
    await f.advance(30001); assert.equal(await first, false);
    const retry = f.UserState.resolve({ Id: 'hung' }, true);
    const unrelated = f.UserState.resolve({ Id: 'other' });
    await Promise.resolve(); await Promise.resolve();
    finishOther({ Id: 'other', UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } });
    assert.equal(await unrelated, true);
    assert.equal(calls.filter(id => id === 'hung').length, 1);
    assert.equal(f.UserState.queued.size, 1);
    finishOld({ Id: 'hung', UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 1 } });
    assert.equal(await retry, true);
    assert.equal(calls.filter(id => id === 'hung').length, 2);
    assert.equal(f.UserState.values.get('hung').patch.IsFavorite, false);
});
