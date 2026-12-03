const { within } = require('../../tools/test_support.cjs');
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('a watched response cannot overwrite a newer partial episode-count event', async t => {
    const listeners = [], entered = gate(), pending = gate();
    const f = await runtime(t, { beforeRun: (_window, client) => {
        client.subscribe = (types, handler) => { listeners.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], Type: 'Series', UserData: { Played: false, IsFavorite: false, UnplayedItemCount: 5 } };
    f.client.markPlayed = async () => { entered.resolve(); return pending.promise; };
    const button = f.watchedButton(item); f.document.body.append(button); button.click();
    await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_fields.cjs');
    const listener = listeners.find(entry => entry.types.includes('UserDataChanged')); assert(listener);
    listener.handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, UnplayedItemCount: 2 }] } });
    pending.resolve({ UnplayedItemCount: 4 }); await f.flush();
    const state = f.UserState.read(item);
    assert.notEqual(state.UnplayedItemCount, 4, 'an older response cannot replace a newer episode-count event');
});

test('reconciliation avoids a read that began before the watched write committed', async t => {
    const listeners = [], oldRead = gate(), oldEntered = gate(), mark = gate(), markEntered = gate(), newRead = gate(), newEntered = gate();
    const f = await runtime(t, { beforeRun: (_window, client) => {
        client.subscribe = (types, handler) => { listeners.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], Type: 'Series', UserData: { Played: false, IsFavorite: false, UnplayedItemCount: 5 } };
    let reads = 0;
    f.client.getItem = async () => { reads++; if (reads === 1) { oldEntered.resolve(); return oldRead.promise; } newEntered.resolve(); return newRead.promise; };
    f.client.markPlayed = async () => { markEntered.resolve(); return mark.promise; };
    const previous = f.UserState.resolve(item, true); await within(oldEntered.promise, 10000, 'Waiting for oldEntered.promise in check_user_state_fields.cjs');
    const button = f.watchedButton(item); f.document.body.append(button); button.click(); await within(markEntered.promise, 10000, 'Waiting for markEntered.promise in check_user_state_fields.cjs');
    listeners.find(entry => entry.types.includes('UserDataChanged')).handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, UnplayedItemCount: 2 }] } });
    mark.resolve({ UnplayedItemCount: 4 }); await f.flush();
    assert.equal(reads, 1, 'the physical request remains single-flight while the first read is in progress');
    oldRead.resolve({ Id: item.Id, UserData: { Played: false, IsFavorite: false, PlaybackPositionTicks: 0, UnplayedItemCount: 4 } });
    await previous; await within(newEntered.promise, 10000, 'Waiting for newEntered.promise in check_user_state_fields.cjs');
    assert.equal(reads, 2, 'a fresh post-write read must follow the stale in-flight read');
    assert.notEqual(f.UserState.read(item).UnplayedItemCount, 4, 'the old read cannot replace an uncertain post-write count');
    newRead.resolve({ Id: item.Id, UserData: { Played: true, IsFavorite: false, PlaybackPositionTicks: 0, UnplayedItemCount: 2 } }); await f.flush();
    assert.equal(f.UserState.read(item).UnplayedItemCount, 2, 'late pre-write data cannot replace the reconciled count');
});
