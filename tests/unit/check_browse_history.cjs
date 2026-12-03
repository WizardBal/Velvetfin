'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { within } = require('../../tools/test_support.cjs');
const { runtime } = require('../../tools/dom_runtime.cjs');
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const ids = rows => Array.from(rows, row => row.Id);

async function fixture(t) {
    const listeners = [];
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false, beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => { listeners.push({ types, handler }); return () => {}; };
    } });
    let source = f.movies.map(row => ({ ...row, UserData: { Played: true, IsFavorite: false, LastPlayedDate: '2026-01-01T00:00:00Z' } }));
    source.forEach(row => f.UserState.set(row, row.UserData));
    const reads = []; let hold = null;
    f.Data.page = async (params, start, limit) => {
        reads.push({ params, start });
        if (hold && start > 0) { const current = hold; hold = null; current.entered.resolve(); await within(current.release.promise, 10000, 'Waiting for current.release.promise in check_browse_history.cjs'); return { items: source.slice(start, start + limit), next: source.length, total: source.length, done: true }; }
        return { items: source.slice(start, start + limit), next: Math.min(start + limit, source.length), total: source.length, done: start + limit >= source.length };
    };
    f.Browse.open('rewatch'); await f.flush();
    const listener = listeners.find(row => row.types.includes('UserDataChanged')); assert(listener);
    return { ...f, reads, first: source[0], reverse: () => { source = source.slice().reverse(); },
        pause: () => { hold = { entered: gate(), release: gate() }; return hold; },
        emit: (data, user = 'viewer') => listener.handler({ Data: { UserId: user, UserDataList: data } }) };
}

for (const patch of [{ Played: false }, { LastPlayedDate: '2026-10-01T00:00:00Z' }, { LastPlayedDate: null }]) {
    test('confirmed history event restarts DatePlayed while an old page is pending: ' + JSON.stringify(patch), async t => {
        const f = await fixture(t), previous = f.Browse.state, hold = f.pause();
        const old = f.Browse.load(); await within(hold.entered.promise, 10000, 'Waiting for hold.entered.promise in check_browse_history.cjs');
        f.reverse(); f.emit([{ ItemId: f.first.Id, ...patch }]); await f.flush();
        assert.notEqual(f.Browse.state, previous); assert.equal(previous._playedInvalid, true);
        assert.equal(f.Browse.state.sort, 'played'); assert.equal(f.reads.at(-1).start, 0);
        const state = f.Browse.state, before = ids(state.items), next = state.next;
        hold.release.resolve(); await old; await f.flush();
        assert.equal(f.Browse.state, state); assert.deepEqual(ids(state.items), before); assert.equal(state.next, next);
    });
}

test('duplicate history notifications and ordinary reads do not continually restart DatePlayed', async t => {
    const f = await fixture(t), state = f.Browse.state, count = f.reads.length, revision = f.UserState.playedGeneration;
    f.emit([{ ItemId: f.first.Id, Played: true, LastPlayedDate: '2026-01-01T00:00:00Z' }]);
    f.UserState.set(f.first, { Played: false, LastPlayedDate: '2026-03-01T00:00:00Z' });
    await f.flush(); assert.equal(f.Browse.state, state); assert.equal(f.reads.length, count); assert.equal(f.UserState.playedGeneration, revision);
});

test('wrong-user history notification cannot invalidate the current view', async t => {
    const f = await fixture(t), state = f.Browse.state;
    f.emit([{ ItemId: f.first.Id, Played: false }], 'another'); await f.flush();
    assert.equal(f.Browse.state, state);
});

test('history updates invalidate remembered DatePlayed pages before details/back restoration', async t => {
    const f = await fixture(t), previous = f.Browse.state;
    f.Browse.detach(); f.emit([{ ItemId: f.first.Id, LastPlayedDate: '2026-10-01T00:00:00Z' }]);
    assert.equal(previous._playedInvalid, true);
    f.Browse.open('rewatch', { fromUrl: true }); await f.flush();
    assert.notEqual(f.Browse.state, previous); assert.equal(f.reads.at(-1).start, 0);
});

test('successful played writes restart DatePlayed; cancelled and stale writes do not', async t => {
    const f = await fixture(t), state = f.Browse.state;
    const cancelled = f.UserState.startWrite(f.Data.scope(), f.first.Id, 'Played'); f.UserState.cancelWrite(cancelled);
    f.UserState.finishWrite(f.first, { Played: false }, cancelled); assert.equal(f.Browse.state, state);
    const successful = f.UserState.startWrite(f.Data.scope(), f.first.Id, 'Played');
    f.UserState.finishWrite(f.first, { Played: false }, successful); await f.flush(); assert.notEqual(f.Browse.state, state);
    const latest = f.Browse.state, stale = f.UserState.startWrite(f.Data.scope(), f.first.Id, 'Played');
    f.setUser('other'); f.UserState.finishWrite(f.first, { Played: true }, stale);
    assert.equal(f.Browse.state, latest);
});
