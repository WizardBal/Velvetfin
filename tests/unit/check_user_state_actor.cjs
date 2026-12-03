'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

test('a retained favorite button from an earlier session cannot act after A to B to A', async t => {
    const f = await runtime(t);
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    let writes = 0;
    f.client.ajax = async () => { writes++; return {}; };
    const oldButton = f.favButton(item, 'test');
    f.document.body.append(oldButton);
    f.setUser('other'); f.UserState.ensure(f.Data.scope());
    f.setUser('viewer'); f.UserState.ensure(f.Data.scope());
    f.UserState.set({ ...item, UserData: { IsFavorite: false } }, { IsFavorite: false });
    oldButton.click(); await f.flush();
    assert.equal(writes, 0, 'an earlier account session cannot issue a new favorite write');
});

test('a retained watched button from an earlier session cannot act after A to B to A', async t => {
    const f = await runtime(t);
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false } };
    let writes = 0;
    f.client.markPlayed = async () => { writes++; return {}; };
    const oldButton = f.watchedButton(item);
    f.document.body.append(oldButton);
    f.setUser('other'); f.UserState.ensure(f.Data.scope());
    f.setUser('viewer'); f.UserState.ensure(f.Data.scope());
    f.UserState.set({ ...item, UserData: { Played: false } }, { Played: false });
    oldButton.click(); await f.flush();
    assert.equal(writes, 0, 'an earlier account session cannot issue a watched write');
});
