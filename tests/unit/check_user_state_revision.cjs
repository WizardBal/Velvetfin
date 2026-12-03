const { within } = require('../../tools/test_support.cjs');
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('F-13 another cached copy retains the confirmed favorite and watched state after 40 seconds', async t => {
    const f = await runtime(t);
    const source = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const oldCopy = { ...source, UserData: { ...source.UserData } };
    f.UserState.set(source, { IsFavorite: true, Played: true });
    await f.advance(40000);
    const favorite = f.favButton(oldCopy, 'test');
    const watched = f.watchedButton(oldCopy);
    assert.equal(favorite.getAttribute('aria-pressed'), 'true');
    assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);
});

test('F-13 a fresh server confirmation does not make an old cached copy stale again', async t => {
    const f = await runtime(t);
    const source = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const oldCopy = { ...source, UserData: { ...source.UserData } };
    f.UserState.set(source, { IsFavorite: true, Played: true });
    f.client.getJSON = async () => ({ Items: [{ ...source, UserData: { IsFavorite: true, Played: true } }] });
    await f.Data.query({});
    const favorite = f.favButton(oldCopy, 'test');
    const watched = f.watchedButton(oldCopy);
    assert.equal(favorite.getAttribute('aria-pressed'), 'true');
    assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);
});

test('F-13 a Jellyfin UserDataChanged event repaints visible copies and survives an older response', async t => {
    const subscriptions = [];
    const entered = gate(), held = gate();
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    }, response: (route, params) => {
        if (route === 'Items' && params.get('SearchTerm') === 'pending-user-data') { entered.resolve(); return held.promise; }
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const copy = { ...item, UserData: { ...item.UserData } };
    const favorite = f.favButton(item, 'test'), watched = f.watchedButton(copy);
    f.document.body.append(favorite, watched);
    const request = f.Data.query({ SearchTerm: 'pending-user-data' });
    await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    const subscription = subscriptions.find(entry => entry.types.includes('UserDataChanged'));
    assert(subscription, 'the current actor subscribes to Jellyfin user-data notifications');
    subscription.handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: true, Played: true }] } });
    assert.equal(favorite.getAttribute('aria-pressed'), 'true');
    assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);
    held.resolve({ Items: [{ ...item, UserData: { IsFavorite: false, Played: false } }] });
    await request;
    assert.equal(favorite.getAttribute('aria-pressed'), 'true');
    assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);
});

test('F-13 a notification from a previous account cannot repaint the current account', async t => {
    const subscriptions = [];
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const subscription = subscriptions.find(entry => entry.types.includes('UserDataChanged'));
    assert(subscription, 'the original account receives an owned notification subscription');
    f.setUser('other');
    const current = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const favorite = f.favButton(current, 'test'); f.document.body.append(favorite);
    subscription.handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: current.Id, IsFavorite: true }] } });
    assert.notEqual(favorite.getAttribute('aria-pressed'), 'true');
    assert.notEqual(f.UserState.read(current).IsFavorite, true);
});

test('F-13 an older delayed query cannot override the newest per-item server response', async t => {
    const entered = gate(), held = gate();
    const f = await runtime(t, { response: (route, params) => {
        if (route === 'Items' && params.get('SearchTerm') === 'older') { entered.resolve(); return held.promise; }
        if (route === 'Items' && params.get('SearchTerm') === 'newer') return { Items: [{ Id: 'movie0', UserData: { IsFavorite: true, Played: true } }] };
    } });
    const copy = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const old = f.Data.query({ SearchTerm: 'older' }); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    await f.Data.query({ SearchTerm: 'newer' });
    held.resolve({ Items: [{ ...copy, UserData: { IsFavorite: false, Played: false } }] }); await old;
    assert.equal(f.UserState.read(copy).IsFavorite, true);
    assert.equal(f.UserState.read(copy).Played, true);
});

test('F-13 bounded eviction shows unknown until the same actor receives fresh item data', async t => {
    const f = await runtime(t), fresh = gate(), entered = gate();
    const source = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const copy = { ...source, UserData: { ...source.UserData } };
    f.UserState.set(source, { IsFavorite: true });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'other-' + i, UserData: {} }, { Played: true });
    assert.equal(f.UserState.values.size, 5000);
    f.client.getItem = async () => { entered.resolve(); return fresh.promise; };
    const button = f.favButton(copy, 'test'); f.document.body.append(button);
    assert.equal(button.getAttribute('aria-pressed'), null, 'an evicted stale copy is not presented as false or partially pressed');
    await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    fresh.resolve({ Id: copy.Id, UserData: { IsFavorite: true, Played: false } }); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert(f.UserState.values.size <= 5000);
});

test('F-13 a newer websocket update is not overwritten by an earlier favorite request', async t => {
    const subscriptions = [], held = gate(), entered = gate();
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    f.client.ajax = async () => { entered.resolve(); return held.promise; };
    const button = f.favButton(item, 'test'); f.document.body.append(button); button.click();
    await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    const subscription = subscriptions.find(entry => entry.types.includes('UserDataChanged')); assert(subscription);
    subscription.handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: false }] } });
    held.resolve({}); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

test('F-13 malformed or other-user websocket data cannot change this user’s controls', async t => {
    const subscriptions = [];
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const button = f.favButton(item, 'test'); f.document.body.append(button);
    const subscription = subscriptions.find(entry => entry.types.includes('UserDataChanged')); assert(subscription);
    for (const event of [{ Data: { UserId: 'other', UserDataList: [{ ItemId: item.Id, IsFavorite: true }] } },
        { Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: 'true' }] } },
        { Data: { UserId: 'viewer', UserDataList: 'invalid' } }, null]) subscription.handler(event);
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

for (const field of ['IsFavorite', 'Played']) test('L-19 visible copies share one pending ' + field + ' write', async t => {
    const held = gate(), entered = gate(), f = await runtime(t);
    t.after(() => held.resolve());
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const copy = { ...item, UserData: { ...item.UserData } };
    f.UserState.set(item, { [field]: false });
    let requests = 0;
    const write = async () => {
        requests++;
        entered.resolve();
        await held.promise;
        return { [field]: true };
    };
    const favorite = field === 'IsFavorite';
    if (favorite) f.client.ajax = write;
    else f.client.markPlayed = write;
    const control = model => favorite ? f.favButton(model, 'test') : f.watchedButton(model);
    const first = control(item), second = control(copy);
    f.document.body.append(first, second);
    first.click();
    await within(entered.promise, 10000, 'Waiting for the first native write');
    assert.equal(second.disabled, false, 'the duplicate is a distinct visible control');
    assert.equal(f.UserState.read(copy)[field], false, 'the duplicate can still read its confirmed field');
    second.click();
    const pendingCount = requests, duplicateValue = copy.UserData[field];
    held.resolve(); await f.flush();
    assert.equal(pendingCount, 1, 'one title field has one active native write');
    assert.equal(duplicateValue, false, 'the duplicate cannot start another optimistic change');
    const label = favorite ? 'aria-pressed' : 'aria-label';
    for (const button of [first, second]) assert.equal(button.getAttribute(label), favorite ? 'true' : 'Mark as unwatched');
    assert.equal(f.UserState.writes.size, 0);
});

for (const field of ['IsFavorite', 'Played']) test('M-5 a rejected ' + field + ' write keeps newer native state in the source item', async t => {
    const subscriptions = [], held = gate(), entered = gate();
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const notification = subscriptions.find(entry => entry.types.includes('UserDataChanged'));
    assert(notification);
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0, NativeMarker: 'preserve' } };
    const fail = async function (...args) {
        assert.equal(this, f.client);
        entered.resolve(args);
        await held.promise;
        throw Error('write unavailable');
    };
    t.after(() => held.resolve());
    if (field === 'IsFavorite') f.client.ajax = fail;
    else f.client.markPlayed = fail;
    const button = field === 'IsFavorite' ? f.favButton(item, 'test') : f.watchedButton(item);
    f.document.body.append(button);
    const paint = () => field === 'IsFavorite' ? button.getAttribute('aria-pressed') : button.getAttribute('aria-label');
    const selected = field === 'IsFavorite' ? 'true' : 'Mark as unwatched';
    button.click();
    const request = await within(entered.promise, 10000, 'Waiting for the native user-state write');
    if (field === 'IsFavorite') assert.equal(request[0].type, 'POST');
    else assert.deepEqual(request.slice(0, 2), ['viewer', item.Id]);
    assert.equal(item.UserData[field], true, 'the initiating item retains its optimistic field');
    assert.equal(paint(), selected, 'the initiating control paints the pending value');
    assert.equal(button.disabled, true);

    notification.handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, [field]: true }] } });
    held.resolve(); await f.flush();
    assert.equal(f.UserState.read(item)[field], true, 'the accepted native event is authoritative');
    assert.equal(item.UserData[field], true, 'a rejected earlier write cannot restore stale source data');
    assert.equal(item.UserData[field === 'IsFavorite' ? 'Played' : 'IsFavorite'], false, 'the other field is untouched');
    assert.equal(item.UserData.NativeMarker, 'preserve', 'the item keeps unrelated native data');
    assert.equal(paint(), selected);
    assert.equal(button.disabled, false);
    assert.equal(f.UserState.writes.size, 0);
});

test('M-5 a rejected favorite write cannot restore a source value invalidated by the native socket', async t => {
    const held = gate(), entered = gate();
    const f = await runtime(t, { beforeRun: (w, client) => {
        client._webSocket = new w.EventTarget();
        client.isWebSocketOpen = () => true;
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, NativeMarker: 'preserve' } };
    f.client.getItem = async () => null;
    f.client.ajax = async () => {
        entered.resolve();
        await held.promise;
        throw Error('write unavailable');
    };
    t.after(() => held.resolve());
    const button = f.favButton(item, 'test'); f.document.body.append(button);
    button.click();
    await within(entered.promise, 10000, 'Waiting for the native favorite write');
    assert.equal(item.UserData.IsFavorite, true);
    f.client.isWebSocketOpen = () => false;
    f.client._webSocket.dispatchEvent(new f.w.Event('close'));
    held.resolve(); await f.flush();
    assert(f.UserState.read(item).__mqUnknown.includes('IsFavorite'));
    assert(!Object.hasOwn(item.UserData, 'IsFavorite'), 'a retired field cannot remain in the source item');
    assert.equal(item.UserData.NativeMarker, 'preserve');
    assert.equal(button.getAttribute('aria-pressed'), null);
    assert.equal(button.getAttribute('aria-label'), 'Refresh My List status');
    assert.equal(f.UserState.writes.size, 0);
});

test('F-13 a failed unknown-state refresh does not toggle and can be retried', async t => {
    const f = await runtime(t), original = { ...f.movies[0], UserData: { IsFavorite: true } };
    f.UserState.set(original, { IsFavorite: true });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'filler-' + i }, { Played: true });
    let reads = 0, writes = 0;
    f.client.getItem = async () => { if (++reads === 1) throw Error('offline'); return { Id: original.Id, UserData: { IsFavorite: true, Played: false } }; };
    f.client.ajax = async () => { writes++; return {}; };
    const old = { ...original, UserData: { IsFavorite: false } };
    const button = f.favButton(old, 'test'); f.document.body.append(button); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), null);
    button.click(); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(writes, 0, 'retry only refreshes state; it cannot change a guessed value');
});

test('F-13 notification subscriptions move with the account and reject old callbacks', async t => {
    const subscriptions = [];
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { const entry = { types, handler, stopped: false }; subscriptions.push(entry); return () => { entry.stopped = true; }; };
    } });
    const old = subscriptions.find(entry => entry.types.includes('UserDataChanged')); assert(old);
    f.setUser('other'); f.Visibility.watchClient();
    const next = subscriptions.filter(entry => entry.types.includes('UserDataChanged')).at(-1);
    assert.notEqual(next, old); assert(old.stopped);
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    const button = f.favButton(item, 'test'); f.document.body.append(button);
    old.handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: true }] } });
    next.handler({ Data: { UserId: 'other', UserDataList: [{ ItemId: item.Id, IsFavorite: false }] } });
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

test('F-13 returning to the same account does not accept an earlier session’s response', async t => {
    const held = gate(), entered = gate();
    const f = await runtime(t, { response: (route, params) => {
        if (route === 'Items' && params.get('SearchTerm') === 'first-session') { entered.resolve(); return held.promise; }
    } });
    const request = f.Data.query({ SearchTerm: 'first-session' }); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    f.setUser('other'); f.UserState.read({ Id: 'other-item', UserData: {} });
    f.setUser('viewer'); f.UserState.read({ Id: 'new-item', UserData: {} });
    const current = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    f.UserState.set(current, { IsFavorite: false });
    held.resolve({ Items: [{ ...current, UserData: { IsFavorite: true, Played: true } }] });
    const [old] = await request; f.remember(old);
    assert.equal(f.UserState.read(current).IsFavorite, false);
    assert.notEqual(f.UserState.read(old).IsFavorite, true);
});

test('F-13 newer watched notification also wins on the mutated source item', async t => {
    const subscriptions = [], held = gate(), entered = gate();
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    f.client.markPlayed = async () => { entered.resolve(); return held.promise; };
    const button = f.watchedButton(item); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    subscriptions.find(entry => entry.types.includes('UserDataChanged')).handler({
        Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, Played: false }] }
    });
    held.resolve({ UnplayedItemCount: 1 }); await f.flush();
    assert.equal(button.getAttribute('aria-label'), 'Mark as watched'); assert.equal(button.getAttribute('aria-pressed'), null);
    assert.equal(item.UserData.Played, false, 'an older partial response cannot mutate the source back to the old value');
});

test('F-13 progress and playback shortcuts read the current per-item state', async t => {
    const f = await runtime(t);
    const minute = 600000000;
    const source = { ...f.movies[0], RunTimeTicks: 100 * minute, UserData: { PlaybackPositionTicks: 10 * minute, PlayedPercentage: 10 } };
    const old = { ...source, UserData: { ...source.UserData } };
    f.UserState.set(source, { PlaybackPositionTicks: 60 * minute, PlayedPercentage: 60 });
    await f.advance(40000);
    assert.equal(f.remaining(old), '40m left');
    assert.equal(f.progress(old), 60);
    assert.equal(f.shortcutAttrs(old)['data-positionticks'], String(60 * minute));
    const card = f.buildCard(old, 'continue');
    f.document.body.append(card);
    assert.equal(card.querySelector('.mqh-meta-line > span').textContent, '40m left');
    assert.equal(parseFloat(card.querySelector('.mqh-bar > i').style.width), 60);
});

test('F-13 Data sorts by live playback history and ignores malformed replacement dates', async t => {
    const f = await runtime(t);
    const first = { ...f.movies[0], UserData: { LastPlayedDate: '2025-01-01T00:00:00Z' } };
    const second = { ...f.movies[1], UserData: { LastPlayedDate: '2025-02-01T00:00:00Z' } };
    const earlierCopy = { ...first, UserData: { ...first.UserData } };
    const latest = '2025-03-01T00:00:00Z';
    f.UserState.set(first, { LastPlayedDate: latest });
    f.UserState.set(first, { LastPlayedDate: 8 });

    assert.equal(f.UserState.read(earlierCopy).LastPlayedDate, latest);
    assert.equal(f.Data.sortMerged([second, earlierCopy], 'DatePlayed')[0], earlierCopy);
    f.UserState.set(first, { LastPlayedDate: null });
    assert.equal(f.UserState.read(earlierCopy).LastPlayedDate, null);
    assert.equal(f.Data.sortMerged([earlierCopy, second], 'DatePlayed')[0], second);
});

test('F-13 unknown controls coalesce a fresh item read for the same actor and title', async t => {
    const f = await runtime(t), held = gate(), entered = gate();
    const source = { ...f.movies[0], UserData: { IsFavorite: true, Played: true } };
    const old = { ...source, UserData: { IsFavorite: false, Played: false } };
    f.UserState.set(source, { IsFavorite: true, Played: true });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'coalesce-' + i }, { Played: true });
    let reads = 0;
    f.client.getItem = async () => { reads++; entered.resolve(); return held.promise; };
    const favorite = f.favButton(old, 'test'), watched = f.watchedButton(old);
    f.document.body.append(favorite, watched); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    assert.equal(reads, 1);
    held.resolve({ Id: source.Id, UserData: { IsFavorite: true, Played: true } }); await f.flush();
    assert.equal(favorite.getAttribute('aria-pressed'), 'true');
    assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);
});

test('F-13 a query that completes during a pending favorite write cannot undo the successful write', async t => {
    const f = await runtime(t), held = gate(), entered = gate();
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    f.client.ajax = async () => { entered.resolve(); return held.promise; };
    f.client.getJSON = async () => ({ Items: [{ ...item, UserData: { IsFavorite: false, Played: false } }] });
    const button = f.favButton(item, 'test'); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    await f.Data.query({});
    held.resolve({}); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(f.UserState.read(item).IsFavorite, true);
});

test('F-13 a native item request for another user cannot authorize that user’s data', async t => {
    const foreign = { Id: 'movie0', UserData: { IsFavorite: true, Played: true } };
    const f = await runtime(t, { beforeRun: (_w, client) => { client.getItem = async () => foreign; } });
    const item = await f.client.getItem('other', foreign.Id); f.remember(item);
    const data = f.UserState.read(item);
    assert.notEqual(data.IsFavorite, true);
    assert(data.__mqUnknown.includes('IsFavorite'));
});

test('F-13 a query explicitly scoped to another user cannot authorize that user’s data', async t => {
    const f = await runtime(t);
    f.client.getJSON = async () => ({ Items: [{ Id: 'movie0', UserData: { IsFavorite: true, Played: true } }] });
    const [foreign] = await f.Data.query({ userId: 'other' });
    const data = f.UserState.read(foreign);
    assert.notEqual(data.IsFavorite, true);
    assert(data.__mqUnknown.includes('IsFavorite'));
});

test('F-13 a notification during a write is reconciled with the later server state', async t => {
    const subscriptions = [], held = gate(), entered = gate();
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    f.client.ajax = async () => { entered.resolve(); return held.promise; };
    f.client.getItem = async () => ({ Id: item.Id, UserData: { IsFavorite: true, Played: false } });
    const button = f.favButton(item, 'test'); f.document.body.append(button); button.click(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    const callback = subscriptions.find(entry => entry.types.includes('UserDataChanged')).handler;
    callback({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: false }] } });
    held.resolve({}); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'true', 'the fresh post-write server read decides the final state');
});

test('F-13 a notification newer than post-write reconciliation wins over its delayed response', async t => {
    const subscriptions = [], save = gate(), saveEntered = gate(), read = gate(), readEntered = gate();
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    f.client.ajax = async () => { saveEntered.resolve(); return save.promise; };
    f.client.getItem = async () => { readEntered.resolve(); return read.promise; };
    const button = f.favButton(item, 'test'); f.document.body.append(button); button.click(); await within(saveEntered.promise, 10000, 'Waiting for saveEntered.promise in check_user_state_revision.cjs');
    const callback = subscriptions.find(entry => entry.types.includes('UserDataChanged')).handler;
    callback({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: true }] } });
    save.resolve({}); await within(readEntered.promise, 10000, 'Waiting for readEntered.promise in check_user_state_revision.cjs');
    callback({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: false }] } });
    read.resolve({ Id: item.Id, UserData: { IsFavorite: true, Played: false } }); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

test('F-13 hydration remains globally bounded across repeated account switches', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null));
    let reads = 0; f.client.getItem = async () => { reads++; return held.promise; };
    const requests = [];
    for (let i = 0; i < 64; i++) {
        f.setUser('account-' + i); f.UserState.ensure(f.Data.scope());
        requests.push(f.UserState.resolve({ Id: 'item-' + i }));
        await Promise.resolve();
    }
    f.setUser('overflow'); f.UserState.ensure(f.Data.scope());
    await Promise.resolve();
    const overflow = f.UserState.resolve({ Id: 'overflow-item' });
    assert.equal(reads, 64); assert.equal(f.UserState.activeRequests, 64);
    assert.equal(f.UserState.queued.size, 1);
    held.resolve(null); await Promise.all(requests);
    assert.equal(await overflow, false);
    assert.equal(reads, 65, 'the current actor automatically retries after capacity becomes available');
    assert.equal(f.UserState.activeRequests, 0);
});

test('F-13 a recent local change remains immediate when an unmonitored preview reopens', async t => {
    const f = await runtime(t), item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const old = { ...item, UserData: { ...item.UserData } }; let reads = 0;
    f.client.getItem = async () => { reads++; return { ...item, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } }; };
    f.UserState.set(item, { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 }); await f.advance(5000);
    const preview = f.Pop.build(old); f.document.body.append(preview); await f.flush();
    assert.equal(preview.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'), 'true');
    assert.equal(reads, 0, 'a recent confirmed local action does not cause a redundant state fetch');
});

test('F-13 reopening stale state on a client without socket status revalidates instead of presenting old data', async t => {
    const f = await runtime(t), held = gate(), entered = gate();
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const old = { ...item, UserData: { ...item.UserData } };
    f.UserState.set(item, { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 }); await f.advance(40000);
    f.client.getItem = async () => { entered.resolve(); return held.promise; };
    const preview = f.Pop.build(old); f.document.body.append(preview); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    const favorite = preview.querySelector('[aria-label="Refresh My List status"]'); assert(favorite);
    assert.equal(favorite.getAttribute('aria-pressed'), null);
    held.resolve({ Id: item.Id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(preview.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'), 'false');
});

test('F-13 foregrounding revalidates visible controls without guessing stale state', async t => {
    const f = await runtime(t), held = gate(), entered = gate();
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const button = f.favButton(item, 'test'); f.document.body.append(button); f.UserState.set(item, { IsFavorite: true });
    f.client.getItem = async () => { entered.resolve(); return held.promise; };
    Object.defineProperty(f.document, 'hidden', { configurable: true, value: true });
    f.document.dispatchEvent(new f.w.Event('visibilitychange'));
    Object.defineProperty(f.document, 'hidden', { configurable: true, value: false });
    f.document.dispatchEvent(new f.w.Event('visibilitychange')); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    assert.equal(button.getAttribute('aria-pressed'), null);
    held.resolve({ Id: item.Id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

test('F-13 repeated stale preview openings share one state refresh', async t => {
    const f = await runtime(t), held = gate(), entered = gate();
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const old = { ...item, UserData: { ...item.UserData } };
    f.UserState.set(item, { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 }); await f.advance(40000);
    let reads = 0; f.client.getItem = async () => { reads++; entered.resolve(); return held.promise; };
    const first = f.Pop.build({ ...old }), second = f.Pop.build({ ...old });
    f.document.body.append(first, second); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    assert.equal(reads, 1, 'simultaneous stale opens coalesce the actor-owned item request');
    held.resolve({ Id: item.Id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    for (const preview of [first, second]) assert.equal(preview.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'), 'false');
});

test('F-13 socket close and reopen between monitor ticks invalidates stale controls', async t => {
    const f = await runtime(t, { beforeRun: (w, client) => {
        client._webSocket = new w.EventTarget(); client.isWebSocketOpen = () => true;
        client.subscribe = () => () => {};
    } });
    const held = gate(), item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const button = f.favButton(item, 'test'); f.document.body.append(button); f.UserState.set(item, { IsFavorite: true });
    f.client.getItem = async () => held.promise;
    f.client._webSocket.dispatchEvent(new f.w.Event('close'));
    assert.equal(button.getAttribute('aria-pressed'), null, 'the disconnect immediately invalidates confirmed state');
    f.client._webSocket.dispatchEvent(new f.w.Event('open'));
    held.resolve({ Id: item.Id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

test('F-13 replacing an open native socket without a close event invalidates stale controls', async t => {
    const f = await runtime(t, { beforeRun: (w, client) => {
        client._webSocket = new w.EventTarget(); client.isWebSocketOpen = () => true;
        client.subscribe = () => () => {};
    } });
    const held = gate(), item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const button = f.favButton(item, 'test'); f.document.body.append(button); f.UserState.set(item, { IsFavorite: true });
    f.client.getItem = async () => held.promise;
    f.client._webSocket = new f.w.EventTarget();
    for (const tick of f.intervals) tick();
    assert.equal(button.getAttribute('aria-pressed'), null);
    held.resolve({ Id: item.Id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});

test('F-13 returning to stale Featured state without socket status refreshes only the current title', async t => {
    const f = await runtime(t, { home: true }), held = gate(), entered = gate();
    const hero = f.Home.hero, item = hero.items[hero.index]; assert(item); hero.pause(true);
    f.UserState.set(item, { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 });
    await f.advance(40000); let reads = 0;
    const serverItem = f.movies.find(candidate => candidate.Id === item.Id);
    serverItem.UserData = { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 };
    f.client.getItem = async (_uid, id) => { reads++; assert.equal(id, item.Id); entered.resolve(); return held.promise; };
    f.Home.hide(); await f.Home.show(f.document.getElementById('indexPage'));
    assert.equal(reads, 1, 'returning Home starts the active title refresh'); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_revision.cjs');
    const active = hero.stage.children[hero.index], favorite = active.querySelector('[aria-label="Refresh My List status"]');
    const state = f.UserState.values.get(item.Id);
    assert(favorite, 'active hero controls: ' + [...active.querySelectorAll('button')].map(button => button.outerHTML.slice(0, 240)).join(' | ') + '; time=' + f.w.Date.now() + '; fields=' + JSON.stringify(state && [...state.times])); assert.equal(favorite.getAttribute('aria-pressed'), null); assert.equal(reads, 1);
    held.resolve({ Id: item.Id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(active.querySelector('.mqh-hero-fav').getAttribute('aria-pressed'), 'false');
});

test('F-13 missing playback data is not refetched repeatedly but a person can retry', async t => {
    const f = await runtime(t), source = { ...f.movies[0], UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 100 } };
    const old = { ...source, UserData: { ...source.UserData } };
    f.UserState.set(source, { IsFavorite: true, Played: false, PlaybackPositionTicks: 100 });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'failure-cap-' + i }, { Played: true });
    let reads = 0; f.client.getItem = async () => { reads++; return { Id: source.Id, UserData: { IsFavorite: true, Played: false } }; };
    const first = f.Pop.build({ ...old }); f.document.body.append(first); await f.flush();
    assert.equal(reads, 1); assert.equal(first.querySelector('.mqh-icon--play').getAttribute('data-action'), null);
    first.remove();
    const second = f.Pop.build({ ...old }); f.document.body.append(second); await f.flush();
    const play = second.querySelector('.mqh-icon--play'); assert.equal(reads, 1, 'reopening does not repeatedly refetch missing data');
    play.click(); await f.flush();
    assert.equal(reads, 2, 'a user-initiated retry may recheck the server');
    assert.equal(play.getAttribute('data-action'), null, 'missing ticks never become a Play action');
});


test('F-13 queued burst coalesces and automatically drains without exceeding its concurrency bound', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve());
    let active = 0, peak = 0, reads = 0;
    f.client.getItem = async (_uid, id) => {
        reads++; active++; peak = Math.max(peak, active); await within(held.promise, 10000, 'Waiting for held.promise in check_user_state_revision.cjs'); active--;
        return { Id: id, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } };
    };
    const items = Array.from({ length: 100 }, (_, n) => ({ Id: 'burst-' + n }));
    const results = items.map(item => f.UserState.resolve(item));
    const duplicate = f.UserState.resolve(items[99]);
    await Promise.resolve(); await Promise.resolve();
    assert.equal(reads, 64); assert.equal(f.UserState.queued.size, 36);
    held.resolve(); assert((await Promise.all(results)).every(Boolean)); assert.equal(await duplicate, true);
    assert.equal(reads, 100); assert.equal(peak, 64); assert.equal(f.UserState.queued.size, 0);
});

test('F-13 queued reads never replay after an account switch', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve());
    const ids = [];
    f.client.getItem = async (uid, id) => { ids.push([uid, id]); await within(held.promise, 10000, 'Waiting for held.promise in check_user_state_revision.cjs'); return { Id: id, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } }; };
    const running = Array.from({ length: 64 }, (_, n) => f.UserState.resolve({ Id: 'running-' + n }));
    await Promise.resolve(); await Promise.resolve();
    const queued = f.UserState.resolve({ Id: 'queued-old-actor' });
    assert.equal(f.UserState.queued.size, 1);
    f.setUser('another-account'); f.UserState.ensure(f.Data.scope());
    assert.equal(await queued, false); assert.equal(f.UserState.queued.size, 0);
    held.resolve(); await Promise.all(running);
    assert.equal(ids.some(([, id]) => id === 'queued-old-actor'), false);
});

test('L-19 a native completion cannot drain old hydration into a new user before session observation', async t => {
    const f = await runtime(t), held = gate(), reads = [];
    t.after(() => held.resolve());
    f.client.getItem = async (uid, id) => {
        reads.push([uid, id]);
        if (uid === 'viewer') await held.promise;
        return { Id: id, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } };
    };
    const active = Array.from({ length: 64 }, (_, n) => f.UserState.resolve({ Id: 'active-' + n }));
    await Promise.resolve();
    assert.equal(reads.length, 64);
    const queued = f.UserState.resolve({ Id: 'retired-item' });
    const epoch = f.UserState.epoch;
    f.setUser('another-account');
    held.resolve();
    assert((await Promise.all(active)).every(result => result === false));
    assert.equal(await queued, false);
    assert.equal(f.UserState.epoch, epoch, 'queue drain does not initiate adoption of the replacement user');
    assert.equal(reads.length, 64, 'no native read is made for the former user’s queued item');

    const current = { Id: 'retired-item' };
    assert.equal(await f.UserState.resolve(current), true);
    assert.deepEqual(reads.at(-1), ['another-account', current.Id]);
    assert.equal(current.UserData.IsFavorite, true);
});

test('F-13 invalidation cancels queued reads without putting the new generation on cooldown', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve());
    f.client.getItem = async (_uid, id) => { await within(held.promise, 10000, 'Waiting for held.promise in check_user_state_revision.cjs'); return { Id: id, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } }; };
    const running = Array.from({ length: 64 }, (_, n) => f.UserState.resolve({ Id: 'pending-' + n }));
    await Promise.resolve(); await Promise.resolve();
    const queued = f.UserState.resolve({ Id: 'retry-after-invalidation' });
    f.UserState.invalidate(); assert.equal(await queued, false);
    assert.equal(f.UserState.failures.has('retry-after-invalidation'), false);
    const retry = f.UserState.resolve({ Id: 'retry-after-invalidation' });
    held.resolve(); await Promise.all(running); assert.equal(await retry, true);
});


test('F-13 waiting hydration is capped and excess requests fail closed', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve());
    f.client.getItem = async () => { await within(held.promise, 10000, 'Waiting for held.promise in check_user_state_revision.cjs'); return null; };
    const running = Array.from({ length: 64 }, (_, n) => f.UserState.resolve({ Id: 'busy-' + n }));
    await Promise.resolve(); await Promise.resolve();
    const waiting = Array.from({ length: 5000 }, (_, n) => f.UserState.resolve({ Id: 'waiting-' + n }));
    assert.equal(f.UserState.queued.size, 5000);
    assert.equal(await f.UserState.resolve({ Id: 'over-waiting-limit' }), false);
    f.UserState.invalidate(); await Promise.all(waiting);
    assert.equal(f.UserState.queued.size, 0);
    held.resolve(); await Promise.all(running);
});


test('F-13 a queued control becomes retryable after the waiting deadline without exceeding live requests', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve());
    let reads = 0;
    f.client.getItem = async () => { reads++; await within(held.promise, 10000, 'Waiting for held.promise in check_user_state_revision.cjs'); return null; };
    const running = Array.from({ length: 64 }, (_, n) => f.UserState.resolve({ Id: 'hung-' + n }));
    await Promise.resolve(); await Promise.resolve();
    const item = { Id: 'waiting-visible', UserData: { IsFavorite: true } };
    f.UserState.invalidate();
    const button = f.favButton(item, 'test'); f.document.body.append(button);
    await f.flush(); assert.equal(f.UserState.queued.size, 1); assert.equal(reads, 64);
    await f.advance(29999); assert.equal(f.UserState.queued.size, 1, 'the queued read has its full wait');
    await f.advance(1); await f.flush();
    assert.equal(f.UserState.queued.size, 0); assert.equal(f.UserState.activeRequests, 64);
    assert.equal(button.getAttribute('aria-pressed'), null);
    assert.equal(button.getAttribute('aria-label'), 'Refresh My List status');
    button.click(); await f.flush();
    assert.equal(f.UserState.queued.size, 1); assert.equal(reads, 64, 'manual retry never starts an additional physical request');
    f.UserState.invalidate(); held.resolve(); await Promise.all(running);
});

test('F-13 clearing or draining queued reads cancels their waiting timers', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve());
    f.client.getItem = async (_uid, id) => { await within(held.promise, 10000, 'Waiting for held.promise in check_user_state_revision.cjs'); return { Id: id, UserData: { IsFavorite: true, Played: false, PlaybackPositionTicks: 0 } }; };
    const running = Array.from({ length: 64 }, (_, n) => f.UserState.resolve({ Id: 'live-' + n }));
    await Promise.resolve(); await Promise.resolve();
    const state = f.UserState, item = { Id: 'queued-item' };
    const enqueue = () => {
        const before = new Set(f.timers.keys());
        const result = state.resolve({ ...item });
        const timers = [...f.timers].filter(([id, timer]) => !before.has(id) && timer.at === f.w.Date.now() + 30000);
        assert.equal(timers.length, 1, 'the queued read arms one 30-second native deadline');
        const [[id, timer]] = timers;
        return { result, id, timer };
    };
    const replay = ({ id, timer }) => {
        assert(!f.timers.has(id), 'the native waiting timer is cleared');
        let lookups = 0;
        const get = state.queued.get;
        state.queued.get = function (key) { lookups++; return get.call(this, key); };
        try { timer.fn(); } finally { delete state.queued.get; }
        return lookups;
    };
    const old = enqueue();
    f.setUser('new-actor'); f.UserState.ensure(f.Data.scope());
    assert.equal(await old.result, false);
    const next = enqueue();
    const retiredLookups = replay(old);
    held.resolve(); await Promise.all(running); assert.equal(await next.result, true);
    const promotedLookups = replay(next);
    await f.advance(31000);
    assert(!state.failures.has('queueditem'));
    assert.deepEqual({ retiredLookups, promotedLookups }, { retiredLookups: 0, promotedLookups: 0 },
        'dequeued waiting callbacks cannot reenter the live queue after retirement or promotion');
});


test('F-13 a hung active control times out for retry without starting a duplicate physical read', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null));
    let reads = 0;
    f.client.getItem = async (_uid, id) => { reads++; if (reads === 1) return held.promise; return { Id: id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }; };
    const item = { Id: 'hung-active', UserData: { IsFavorite: true } };
    f.UserState.invalidate();
    const button = f.favButton(item, 'test'); f.document.body.append(button);
    await f.flush(); assert.equal(reads, 1); assert.equal(f.UserState.activeRequests, 1);
    await f.advance(30001); await f.flush();
    assert.equal(button.getAttribute('aria-label'), 'Refresh My List status');
    assert.equal(button.getAttribute('aria-pressed'), null);
    button.click(); await f.flush();
    assert.equal(reads, 1); assert.equal(f.UserState.activeRequests, 1); assert.equal(f.UserState.queued.size, 1);
    held.resolve({ Id: item.Id, UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 1 } });
    await f.flush();
    assert.equal(reads, 2); assert.equal(button.getAttribute('aria-pressed'), 'false', 'the timed-out response never publishes');
});

test('F-13 a timed-out old-actor request cannot publish or replay after a switch', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null)); const calls = [];
    f.client.getItem = async (uid, id) => { calls.push([uid, id]); if (uid === 'viewer') return held.promise; return { Id: id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }; };
    const old = f.UserState.resolve({ Id: 'same-item' }); await Promise.resolve(); await Promise.resolve();
    await f.advance(30001); assert.equal(await old, false); assert.equal(f.UserState.activeRequests, 1);
    const queued = f.UserState.resolve({ Id: 'same-item' }, true); assert.equal(f.UserState.queued.size, 1);
    f.setUser('new-actor'); f.UserState.ensure(f.Data.scope()); assert.equal(await queued, false);
    const fresh = { Id: 'same-item' }; assert.equal(await f.UserState.resolve(fresh), true);
    assert.equal(f.UserState.read(fresh).IsFavorite, false);
    held.resolve({ Id: 'same-item', UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 1 } });
    await f.flush(); assert.equal(f.UserState.read(fresh).IsFavorite, false);
    assert.equal(calls.length, 2); assert.equal(f.UserState.activeRequests, 0);
});

test('M-4 replacing the actor settles an issued hydration wait without releasing the native read', async t => {
    const f = await runtime(t), held = gate(), calls = [];
    t.after(() => held.resolve(null));
    const item = { Id: 'retired-active' }, state = f.UserState;
    f.client.getItem = async (uid, id) => {
        calls.push([uid, id]);
        if (uid === 'viewer') return held.promise;
        return { Id: id, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    };
    const existing = new Set(f.timers.keys());
    let resolved;
    const old = state.resolve(item).then(result => { resolved = result; return result; });
    await f.flush();
    assert.deepEqual(calls, [['viewer', item.Id]]);
    assert.equal(state.activeRequests, 1);
    const deadlines = [...f.timers].filter(([id, task]) => !existing.has(id) && task.at === f.w.Date.now() + 30000);
    assert.equal(deadlines.length, 1, 'the old hydration owns one logical deadline');
    const [[id, timeout]] = deadlines;

    f.setUser('next-viewer');
    state.ensure(f.Data.scope());
    await f.flush();
    assert.equal(resolved, false, 'actor retirement settles the old wait without reaching its deadline');
    assert(!f.timers.has(id), 'the old logical timer is retired');
    assert.equal(state.activeRequests, 1, 'the still-issued native read keeps its physical slot');
    assert(!state.pending.has('retiredactive'));
    assert(!state.failures.has('retiredactive'));

    const current = { Id: item.Id };
    assert.equal(await state.resolve(current), true);
    assert.equal(state.read(current).IsFavorite, false);
    timeout.fn();
    held.resolve({ Id: item.Id, UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 10 } });
    await f.flush();
    assert.equal(await old, false);
    assert.equal(state.read(current).IsFavorite, false);
    assert.deepEqual(calls, [['viewer', item.Id], ['next-viewer', item.Id]]);
    assert.equal(state.activeRequests, 0);
    assert.equal(state.activeKeys.size, 0);
});
