'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const oracle = require('../../plugin/tools/rig/e2e/j07-oracle');

const item = (Id, Name, collection) => ({ Id, Name, BackdropImageTags: ['art'], ProviderIds: collection ? { TmdbCollection: collection } : {} });
const a = item('a', 'Saga 1', 'shared');
const b = item('b', 'Saga 2', 'shared');
const c = item('c', 'Another title');
const visible = new Set(['a', 'b', 'c']);
const sets = [{ Id: 'first', Name: 'Rig Featured Extended' }, { Id: 'exact', Name: 'RIG FEATURED' }];
const siblings = [item('a', 'Fixture Movie 00010'), item('b', 'Fixture Movie 00012')];
const now = 1000000000;

test('J-07 exact collection selection keeps eligible siblings and accounts for viewing history', () => {
    const history = [{ id: 'a', at: now - 1000 }];
    assert.deepEqual(oracle.selectCollection([a, b, c], visible, history, 3, now), ['b', 'c', 'a']);
    assert.equal(oracle.resolveCollection(sets, 'rig featured').Id, 'exact');
    assert.equal(oracle.resolveCollection(sets, 'rig').Id, 'first');
    const selection = { sets, name: 'rig featured', members: [a, b, c], visible, history, count: 3, now, ids: ['b', 'c', 'a'], requestedParent: 'exact' };
    assert.deepEqual(oracle.verifyCollection(selection), selection.ids);
    assert.throws(() => oracle.verifyCollection({ ...selection, requestedParent: 'first' }));
    const collection = { ...selection, members: siblings, history: [], count: 2, ids: ['a', 'b'] };
    assert.deepEqual(oracle.verifyCollection(collection), collection.ids);
    assert.throws(() => oracle.verifyCollection({ ...collection, ids: ['a'] }), /collection slides differ from consumed member response/);
});

test('J-07 automatic sources fill available slots with distinct franchises from the captured response', () => {
    assert.equal(oracle.franchise(siblings[0]), oracle.franchise(siblings[1]));
    const automatic = { items: [...siblings, c], visible, count: 3, ids: ['a', 'c'] };
    assert.deepEqual(oracle.verifyAutomatic(automatic), automatic.ids);
    assert.throws(() => oracle.verifyAutomatic({ ...automatic, ids: ['a', 'b', 'c'] }), /automatic lineup repeated a franchise/);
    assert.throws(() => oracle.verifyAutomatic({ ...automatic, items: [siblings[0], c] }), /no eligible franchise siblings/);
    assert.throws(() => oracle.verifyAutomatic({ ...automatic, ids: ['a', 'c', 'foreign'] }), /outside the consumed native results/);
    assert.throws(() => oracle.verifyAutomatic({ ...automatic, ids: ['a'] }), /did not fill from distinct franchises/);
});

test('J-07 deliberate sources keep all available slots and the selected franchise siblings', () => {
    const deliberate = { items: [...siblings, c], visible, count: 3, ids: ['c', 'a', 'b'], required: ['a', 'b'] };
    assert.deepEqual(oracle.verifyDeliberate(deliberate), deliberate.ids);
    assert.throws(() => oracle.verifyDeliberate({ ...deliberate, ids: ['c', 'a'] }), /did not retain all available slots/);
    assert.throws(() => oracle.verifyDeliberate({ ...deliberate, ids: ['c', 'a', 'foreign'] }), /outside the consumed native results/);
    assert.throws(() => oracle.verifyDeliberate({ ...deliberate, items: [siblings[0], c] }), /must require siblings/);
    assert.throws(() => oracle.verifyDeliberate({ ...deliberate, count: 2, ids: ['c', 'a'] }), /must require siblings/);
});

test('J-07 empty collection or tag uses the actual unfiltered random response', () => {
    const base = { source: 'collection', search: [], randomItems: [a, b, c], visible, count: 3, ids: ['a', 'c'],
        randomRequest: { sortBy: 'Random', includeItemTypes: 'Movie,Series' } };
    assert.deepEqual(oracle.verifyFallback(base), base.ids);
    assert.throws(() => oracle.verifyFallback({ ...base, ids: ['a', 'b'] }));
    assert.throws(() => oracle.verifyFallback({ ...base, ids: ['a', 'c', 'stale'] }));
    assert.throws(() => oracle.verifyFallback({ ...base, randomRequest: { ...base.randomRequest, isPlayed: 'false' } }));
    assert.throws(() => oracle.verifyFallback({ ...base, search: [sets[0]] }));
    assert.deepEqual(oracle.verifyFallback({ ...base, source: 'tag', tag: [] }), base.ids);
    assert.throws(() => oracle.verifyFallback({ ...base, source: 'tag', tag: [a] }));
});
