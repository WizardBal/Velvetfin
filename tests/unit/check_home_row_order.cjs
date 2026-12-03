'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const gate = () => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    return { promise, resolve };
};

const EXPECTED_DEFAULT_ORDER = [
    'continue', 'services', 'latestMovies', 'latestShows', 'recent',
    'because', 'mylist', 'rewatch', 'gems', 'decades', 'genres', 'libraries'
];

test('U-13 default Home row order promotes Streaming Services right below Continue Watching and places Released This Year after Newly Added feeds', async t => {
    const f = await runtime(t, { home: true });
    assert.deepEqual([...f.CFG.rows], EXPECTED_DEFAULT_ORDER);
    assert.deepEqual([...f.Prefs.rowsOn().slice(0, 5)], ['continue', 'services', 'latestMovies', 'latestShows', 'recent']);
});

test('U-13 a slow Streaming Services scan ahead of Newly Added Movies does not block initial Home paint and still renders in slot order', async t => {
    const servicesGate = gate();
    const f = await runtime(t, {
        home: true,
        config: { rows: ['continue', 'services', 'latestMovies'], serviceStyle: 'bar' },
        beforeRun() {},
        response(route) {
            if (route === 'UserItems/Resume' || route === 'Shows/NextUp') return { Items: [] };
            return undefined;
        }
    });
    f.Home.unmount(f.document.querySelector('#homeTab'));
    f.Home.cache = null;
    f.Services.groups = () => servicesGate.promise;

    await f.Home.show(f.document.querySelector('#indexPage'));
    await f.flush();

    // Even with Continue Watching empty and Services pending, Newly Added Movies paints immediately.
    const moviesRow = f.Home.root.querySelector('.mqh-row[data-row="latestMovies"]');
    assert(moviesRow && moviesRow.querySelectorAll('.mqh-card[data-id]').length > 0,
        'Newly Added Movies must render without waiting for a pending Streaming Services scan');

    servicesGate.resolve([{ key: 'netflix', name: 'Netflix', description: 'Netflix originals', shows: f.series.slice(0, 4) }]);
    await f.flush();

    const rows = [...f.Home.root.querySelectorAll('.mqh-rows > [data-row]')].filter(n => !n.hidden).map(n => n.dataset.row);
    assert.deepEqual(rows, ['services', 'latestMovies']);
    assert(f.Home.root.querySelector('.mqh-row[data-row="services"].mqh-services--bar'));
});

test('U-13 when Streaming Services is the only configured row, it still starts and renders with fallback staging', async t => {
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        config: { rows: ['services'], serviceStyle: 'rows' }
    });
    f.Home.unmount(f.document.querySelector('#homeTab'));
    f.Home.cache = null;
    f.Services.groups = async () => [{ key: 'netflix', name: 'Netflix', shows: f.series.slice(0, 4) }];

    await f.Home.show(f.document.querySelector('#indexPage'));
    await f.flush();

    assert(f.Home.root.querySelector('[data-row="svc-netflix"]'), 'services group row mounts without deadlock');
    f.Home.root.querySelector('.mqh-slide.is-active img')?.dispatchEvent(new f.w.Event('load'));
    await f.advance(32);
    await f.flush();
    assert(f.Home.root.querySelector('[data-row="svc-netflix"] .mqh-card[data-id]'),
        'sole Streaming Services row must still start and render');
});

test('U-13 when Continue Watching is empty and only Streaming Services follows, services still starts without deadlock', async t => {
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        config: { rows: ['continue', 'services'], serviceStyle: 'bar' },
        response(route) {
            if (route === 'UserItems/Resume' || route === 'Shows/NextUp') return { Items: [] };
            return undefined;
        }
    });
    f.Home.unmount(f.document.querySelector('#homeTab'));
    f.Home.cache = null;
    f.Services.groups = async () => [{ key: 'netflix', name: 'Netflix', description: 'Netflix', shows: f.series.slice(0, 4) }];

    await f.Home.show(f.document.querySelector('#indexPage'));
    await f.flush();

    assert(f.Home.root.querySelector('[data-row="continue"].mqh-row--empty[hidden]'));
    assert(f.Home.root.querySelector('[data-row="services"].mqh-services--bar'),
        'Streaming Services must render after leading empty row via fallbackWaiting');
});
