'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const qs = f => s => f.document.querySelector(`.mqx-scrim:not(.is-leaving) ${s}`);
const qsa = f => s => [...f.document.querySelectorAll(`.mqx-scrim:not(.is-leaving) ${s}`)];
const done = f => qs(f)('.mqx-done').click();
const reset = f => qs(f)('[aria-label="Reset feeds to defaults"]').click();

test('U-15 pinnedRows preference sanitization validates kinds, limits, and IDs and round-trips through DisplayPreferences', async t => {
    const f = await runtime(t, { home: true, config: { rows: ['continue', 'services'] } });
    const raw = [
        { id: 'c-box1', kind: 'collection', value: 'box1', name: '4K Showcase' },
        { id: 'p-play1', kind: 'playlist', value: 'play1', name: 'Friday Night' },
        { id: 't-anime', kind: 'tag', value: 'Anime', name: 'A'.repeat(80) },
        { id: 'bad id!', kind: 'collection', value: 'x', name: 'Bad ID' },
        { id: 'c-box1', kind: 'collection', value: 'box2', name: 'Duplicate ID' },
        { id: 'x-badkind', kind: 'genre', value: 'Action', name: 'Bad kind' },
        { id: 't-empty', kind: 'tag', value: '   ', name: 'Empty value' },
        ...Array.from({ length: 15 }, (_, i) => ({ id: 't-extra' + i, kind: 'tag', value: 'tag' + i, name: 'Tag ' + i }))
    ];
    const clean = f.Prefs.sanitize({ pinnedRows: raw }).pinnedRows;
    assert.equal(clean.length, 12);
    assert.equal(clean[0].id, 'c-box1');
    assert.equal(clean[2].name.length, 60);
    assert(!clean.some(r => r.id === 'bad id!' || r.id === 'x-badkind' || r.id === 't-empty'));

    f.Prefs.values = f.Prefs.decode({
        CustomPrefs: {
            pinnedRows: JSON.stringify(clean.slice(0, 2)),
            rowsOrder: 'pin:p-play1,continue',
            rowsOff: 'services'
        }
    });
    assert.deepEqual([...f.Prefs.rowsOn()], ['pin:p-play1', 'continue', 'pin:c-box1']);
});

test('U-15 Home renders pinned Collection, Playlist, and Tag rows in order, respects hidden libraries, and resolves Browse See all', async t => {
    const visibleCol = { Id: 'm-vis', Name: 'Visible Col Movie', Type: 'Movie', ImageTags: { Primary: 'p' } };
    const hiddenCol = { Id: 'm-hid', Name: 'Hidden Col Movie', Type: 'Movie', ImageTags: { Primary: 'p' } };
    const visiblePlay = { Id: 'm-play', Name: 'Visible Play Movie', Type: 'Movie', ImageTags: { Primary: 'p' } };
    const pinned = [
        { id: 'c-4k', kind: 'collection', value: 'box-4k', name: '4K Showcase' },
        { id: 'p-queue', kind: 'playlist', value: 'pl-1', name: 'Watch Party' },
        { id: 't-cult', kind: 'tag', value: 'cult', name: 'Cult Classics' }
    ];
    const queries = [];
    const f = await runtime(t, {
        home: true,
        config: { rows: ['continue', 'latestMovies'] },
        beforeRun() {},
        response(route, p) {
            if (route === 'DisplayPreferences/velvetfin') {
                return {
                    CustomPrefs: {
                        pinnedRows: JSON.stringify(pinned),
                        rowsOrder: 'pin:c-4k,continue,pin:p-queue,pin:t-cult,latestMovies'
                    }
                };
            }
            if (route === 'UserViews') {
                return {
                    Items: [
                        { Id: 'movies', Name: 'Movies', CollectionType: 'movies' },
                        { Id: 'secret', Name: 'Secret', CollectionType: 'movies' }
                    ]
                };
            }
            if (route === 'Items') {
                queries.push(Object.fromEntries(p));
                if (p.get('ParentId') === 'box-4k') return { Items: [visibleCol, hiddenCol], TotalRecordCount: 2 };
                if (p.get('ParentId') === 'pl-1') return { Items: [visiblePlay], TotalRecordCount: 1 };
                if (p.get('ParentId') === 'secret') return { Items: [hiddenCol], TotalRecordCount: 1 };
                if (p.get('ParentId') === 'movies' && !p.get('Tags')) {
                    return { Items: [visibleCol, visiblePlay, { Id: 'm-cult', Name: 'Cult Hit', Type: 'Movie', ImageTags: { Primary: 'p' } }], TotalRecordCount: 3 };
                }
                if (p.get('Tags') === 'cult') return { Items: [{ Id: 'm-cult', Name: 'Cult Hit', Type: 'Movie', ImageTags: { Primary: 'p' } }], TotalRecordCount: 1 };
            }
            return undefined;
        }
    });
    f.Visibility.ready = async () => {};
    f.Visibility.settingsKnown = () => true;
    f.Visibility.hidden = () => ['secret'];
    f.Visibility.viewsGeneration++;
    f.Visibility.membershipCache = null;
    f.Home.cache = null;
    queries.length = 0;
    await f.Home.render(f.Home.root);
    await f.flush();

    const rows = [...f.Home.root.querySelectorAll('.mqh-rows > .mqh-row')].filter(n => !n.hidden).map(n => n.dataset.row);
    assert(rows.includes('pin:c-4k') && rows.includes('pin:p-queue') && rows.includes('pin:t-cult'));
    assert(rows.indexOf('pin:c-4k') < rows.indexOf('latestMovies'));

    assert(f.Home.root.querySelector('[data-row="pin:c-4k"] .mqh-row-title').textContent.includes('4K Showcase'));
    const colCards = [...f.Home.root.querySelectorAll('[data-row="pin:c-4k"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert.deepEqual(colCards, ['m-vis']);

    const playCards = [...f.Home.root.querySelectorAll('[data-row="pin:p-queue"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert.deepEqual(playCards, ['m-play']);

    const tagQuery = queries.find(q => q.Tags === 'cult');
    assert(tagQuery && tagQuery.IsPlayed === 'false', 'pinned Tag row hides watched titles by default');

    assert.equal(f.BROWSE.resolve('pin:missing'), null);
    const colDef = f.BROWSE.resolve('pin:c-4k');
    assert.equal(colDef.title, '4K Showcase');
    const tagDef = f.BROWSE.resolve('pin:t-cult');
    assert.equal(tagDef.title, 'Cult Classics');
    assert.equal(tagDef.source.query.Tags, 'cult');

    await f.Browse.open('pin:c-4k');
    await f.flush();
    assert.equal(f.Browse.isOpen(), true);
    assert.equal(f.Browse.key, 'pin:c-4k');
    const browseColIds = [...f.Browse.node.querySelectorAll('.mqh-card[data-id]')].map(n => n.dataset.id);
    assert.deepEqual(browseColIds, ['m-vis']);

    await f.Browse.open('pin:t-cult');
    await f.flush();
    assert.equal(f.Browse.key, 'pin:t-cult');
});

test('U-15 Customize Feeds pins Collection, Playlist, and Tag rows, validates duplicates/limit, reorders, removes, and resets', async t => {
    const profiles = new Map();
    let failPlaylists = true;
    const f = await runtime(t, {
        home: true,
        config: { rows: ['continue', 'services'] },
        response(route, p) {
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: profiles.get(p.get('userId')) || {} };
            if (route === 'Items' && p.get('IncludeItemTypes') === 'BoxSet') {
                return { Items: [{ Id: 'box-1', Name: 'Alien Saga', Type: 'BoxSet' }] };
            }
            if (route === 'Items' && p.get('IncludeItemTypes') === 'Playlist') {
                if (failPlaylists) return Promise.reject(new Error('offline'));
                return { Items: [{ Id: 'pl-9', Name: 'Rainy Day', Type: 'Playlist' }] };
            }
            if (route === 'Items/Filters') {
                return { Tags: ['Anime', 'Cozy'] };
            }
            return undefined;
        },
        beforeRun(_w, client) {
            client.ajax = async options => {
                const uid = new URL(options.url).searchParams.get('userId');
                profiles.set(uid, JSON.parse(options.data).CustomPrefs);
                return {};
            };
        }
    });

    await f.Customize.show();
    await f.flush();
    const openBtn = qs(f)('.mqx-pin-open');
    assert(openBtn, 'Pin a row button must exist in Feeds');
    const feedsSec = qs(f)('#mqx-sec-feeds');
    assert.equal(feedsSec.querySelector('[role="status"]'), null, 'closed pin editor must not expose status element');
    assert.equal(feedsSec.querySelector('[role="alert"]'), null, 'closed pin editor must not expose alert element');
    assert.equal(feedsSec.querySelector('.mqx-service-error'), null, 'closed pin editor must not carry service error class');
    assert(!qsa(f)('#mqx-sec-feeds button').some(b => b.textContent.trim() === 'Cancel'), 'closed pin editor must not expose Cancel button');
    openBtn.click();
    await f.flush();
    assert.equal(qs(f)('.mqx-pin-error').classList.contains('mqx-service-error'), false, 'pin error must not carry service error class');

    // Collection discovery populates options; selecting one prefills title and pins it.
    const kindSelect = qs(f)('[aria-label="Row source type"]');
    const pickSelect = qs(f)('[aria-label="Choose source"]');
    const titleInput = qs(f)('[aria-label="Row title"]');
    const addBtn = qs(f)('.mqx-pin-save');
    assert.equal(kindSelect.value, 'collection');
    assert([...pickSelect.options].some(o => o.value === 'box-1' && o.textContent === 'Alien Saga'));

    // Empty source validation shows alert.
    addBtn.click();
    assert.equal(qs(f)('.mqx-pin-error').hidden, false);

    // Discovery failure status in Playlist mode, then recovery on reload.
    kindSelect.value = 'playlist';
    kindSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();
    assert.match(qs(f)('.mqx-pin-status').textContent, /Could not load/i);

    failPlaylists = false;
    kindSelect.value = 'collection';
    kindSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();
    kindSelect.value = 'playlist';
    kindSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();
    assert([...pickSelect.options].some(o => o.value === 'pl-9' && o.textContent === 'Rainy Day'));
    pickSelect.value = 'pl-9';
    pickSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.equal(titleInput.value, 'Rainy Day');
    addBtn.click();
    await f.flush();

    openBtn.click();
    await f.flush();
    pickSelect.value = 'box-1';
    pickSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    assert.equal(titleInput.value, 'Alien Saga');
    titleInput.value = 'Sci-Fi Classics';
    addBtn.click();
    await f.flush();

    const pinnedFeedKey = qsa(f)('[data-feed^="pin:"]').find(row => row.textContent.includes('Sci-Fi Classics')).dataset.feed;
    assert(pinnedFeedKey, 'Pinned collection row appears in Feeds');

    // Duplicate collection shows alert error without adding another row.
    openBtn.click();
    await f.flush();
    qs(f)('[aria-label="Choose source"]').value = 'box-1';
    qs(f)('[aria-label="Choose source"]').dispatchEvent(new f.w.Event('change', { bubbles: true }));
    qs(f)('.mqx-pin-save').click();
    await f.flush();
    assert.equal(qs(f)('.mqx-pin-error').hidden, false);
    qs(f)('.mqx-pin-cancel').click();

    // Pin Tags up to the 12-row limit and verify the limit error.
    for (let i = 0; i < 10; i++) {
        openBtn.click();
        kindSelect.value = 'tag';
        kindSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
        await f.flush();
        if (i === 0) {
            pickSelect.value = 'Anime';
            pickSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
            assert.equal(qs(f)('[aria-label="Tag name"]').value, 'Anime');
        }
        qs(f)('[aria-label="Tag name"]').value = i === 0 ? 'Top 250' : 'Extra Tag ' + i;
        titleInput.value = i === 0 ? 'Top 250 Picks' : 'Extra ' + i;
        qs(f)('.mqx-pin-save').click();
        await f.flush();
    }
    assert.equal(qsa(f)('[data-feed^="pin:"]').length, 12);

    // 13th pin shows max-12 validation error.
    openBtn.click();
    kindSelect.value = 'tag';
    kindSelect.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();
    qs(f)('[aria-label="Tag name"]').value = 'Thirteenth';
    titleInput.value = 'Thirteenth';
    qs(f)('.mqx-pin-save').click();
    assert.match(qs(f)('.mqx-pin-error').textContent, /at most 12/i);
    qs(f)('.mqx-pin-cancel').click();

    // Move pinned collection row up twice (above Playlist and Streaming Services) and save.
    qs(f)(`[data-feed="${pinnedFeedKey}"] button[data-move="-1"]`).click();
    qs(f)(`[data-feed="${pinnedFeedKey}"] button[data-move="-1"]`).click();
    done(f);
    await f.flush();

    const savedPins = JSON.parse(profiles.get('viewer').pinnedRows);
    assert.equal(savedPins.length, 12);
    assert(savedPins.some(p => p.name === 'Sci-Fi Classics'));
    assert(savedPins.some(p => p.kind === 'playlist' && p.value === 'pl-9'));
    assert(f.Prefs.rowsOn().indexOf(pinnedFeedKey) < f.Prefs.rowsOn().indexOf('services'));

    // Reopen, remove one pinned row, then Reset clears all pinned rows.
    await f.Customize.show();
    await f.flush();
    qs(f)(`[data-feed="${pinnedFeedKey}"] .mqx-feed-remove`).click();
    assert.equal(qsa(f)('[data-feed^="pin:"]').length, 11);
    reset(f);
    assert.equal(qsa(f)('[data-feed^="pin:"]').length, 0);
    done(f);
    await f.flush();
    assert.equal(profiles.get('viewer').pinnedRows, '');
});
