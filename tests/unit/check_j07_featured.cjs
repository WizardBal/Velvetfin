'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { params, isHero, choose, slides, featuredWindow, boundRecord } = require('../../plugin/tools/rig/e2e/j07-featured');

const url = 'http://localhost/Items?userId=actor&Recursive=true&Fields=Name%2CProviderIds&Limit=21&SortBy=Random';

test('J-07 selects successful bound requests for the expected Featured window size', () => {
    assert.equal(params(url).sortby, 'Random');
    assert.equal(isHero(params(url), 7), true);
    assert.equal(isHero(params(url), 8), false);
    const record = { bound: true, method: 'GET', status: 200, url, body: { Items: [] } };
    const featured = records => choose(records, query => isHero(query, 7));
    assert.deepEqual(featured([record]), [record]);
    assert.deepEqual(featured([{ ...record, status: 500 }, { ...record, bound: false }]), []);
});

test('J-07 limits the Featured window to distinct visible titles in native page order', () => {
    const record = (start, ids) => ({ url: url + '&StartIndex=' + start, body: { Items: ids.map(Id => ({ Id })) } });
    const items = featuredWindow([record(4, ['a', 'c', 'd']), record(0, ['hidden', 'a', 'b'])], new Set(['a', 'b', 'c', 'd']), 3);
    assert.deepEqual(items.map(item => item.Id), ['a', 'b', 'c']);
});

test('J-07 requires one active Featured root with distinct authorized slides', () => {
    const allowed = new Set(['a', 'b']);
    slides({ roots: 1, activeRoots: 1, ids: ['a', 'b'] }, allowed);
    assert.throws(() => slides({ roots: 2, activeRoots: 1, ids: ['a'] }, allowed), /exactly one populated active root/);
    assert.throws(() => slides({ roots: 1, activeRoots: 1, ids: ['a', 'stale'] }, allowed), /not authorized and visible/);
    assert.throws(() => slides({ roots: 1, activeRoots: 1, ids: ['a', 'a'] }, allowed), /duplicate slides/);
});

test('J-07 binds each captured response to the current actor, navigation, loader and frame', () => {
    const context = { expectedOrigin: 'http://localhost', userId: 'actor', navigation: { at: 10 }, chromium: true };
    const native = { loaderId: 'l', frameId: 'f', nativeBody: { requestLoaderId: 'l', responseFrameId: 'f' } };
    const row = { url, mainFrame: true, documentEpoch: 1, requestAt: 11, responseAt: 12, actorTokenMatched: true, native };
    assert.equal(boundRecord(row, context), true);
    for (const patch of [
        { mainFrame: false }, { documentEpoch: 0 }, { requestAt: 9 }, { responseAt: 10 }, { actorTokenMatched: false },
        { url: url.replace('localhost', 'other') }, { url: url.replace('actor', 'other') },
        { native: { ...native, nativeBody: { ...native.nativeBody, requestLoaderId: 'old' } } },
        { native: { ...native, nativeBody: { ...native.nativeBody, responseFrameId: 'other' } } }
    ]) assert.equal(boundRecord({ ...row, ...patch }, context), false, JSON.stringify(patch));
    assert.equal(boundRecord({ ...row, native: null }, { ...context, chromium: false }), true);
});
