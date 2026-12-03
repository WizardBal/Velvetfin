'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const feedRow = (f, key) => f.document.querySelector(`.mqx-scrim:not(.is-leaving) [data-feed="${key}"]`);
const moveBtn = (f, key, delta) => feedRow(f, key).querySelector(`button[data-move="${delta}"]`);
const done = f => f.document.querySelector('.mqx-scrim:not(.is-leaving) .mqx-done').click();
const reset = f => f.document.querySelector('.mqx-scrim:not(.is-leaving) [aria-label="Reset feeds to defaults"]').click();

test('U-14 Prefs.rowsOn respects user rowsOrder, ignores unknown/duplicate keys, appends new server rows, and filters rowsOff', async t => {
    const f = await runtime(t, {
        home: true,
        config: { rows: ['continue', 'services', 'latestMovies', 'latestShows', 'recent'] }
    });
    f.Prefs.values = f.Prefs.decode({
        CustomPrefs: {
            rowsOrder: 'recent,unknown,services,recent,bad',
            rowsOff: 'latestMovies'
        }
    });
    assert.deepEqual([...f.Prefs.values.rowsOrder], ['recent', 'unknown', 'services', 'recent', 'bad']);
    assert.deepEqual([...f.Prefs.rowsOn()], ['recent', 'services', 'continue', 'latestShows']);
});

test('U-14 Customize Feeds Move Up/Down reorders rows, keeps Service layout attached, enforces boundaries, and preserves focus', async t => {
    const f = await runtime(t, {
        home: true,
        config: { rows: ['continue', 'services', 'latestMovies'] }
    });
    await f.Customize.show();
    await f.flush();

    const feedOrder = () => [...f.document.querySelectorAll('.mqx-scrim:not(.is-leaving) [data-feed]')].map(n => n.dataset.feed);
    assert.deepEqual(feedOrder(), ['continue', 'services', 'latestMovies']);
    assert.equal(moveBtn(f, 'continue', -1).disabled, true);
    assert.equal(moveBtn(f, 'continue', 1).disabled, false);
    assert.equal(moveBtn(f, 'latestMovies', 1).disabled, true);
    assert.equal(moveBtn(f, 'latestMovies', -1).disabled, false);

    // Move Streaming Services up to the top (#1): focus shifts to Move Down at top boundary.
    const svcUp = moveBtn(f, 'services', -1);
    svcUp.focus();
    svcUp.click();
    assert.deepEqual(feedOrder(), ['services', 'continue', 'latestMovies']);
    assert.equal(moveBtn(f, 'services', -1).disabled, true);
    assert.equal(f.document.activeElement, moveBtn(f, 'services', 1));

    // Service layout stays directly beneath Streaming Services wherever it moves.
    assert.equal(feedRow(f, 'services').nextElementSibling?.classList.contains('mqx-feed-layout'), true);

    // Move latestMovies up above continue (non-boundary move keeps focus on matching move button).
    const moviesUp = moveBtn(f, 'latestMovies', -1);
    moviesUp.focus();
    moviesUp.click();
    assert.deepEqual(feedOrder(), ['services', 'latestMovies', 'continue']);
    assert.equal(f.document.activeElement, moveBtn(f, 'latestMovies', -1));
    assert.equal(moveBtn(f, 'continue', 1).disabled, true);

    done(f);
    await f.flush();

    assert.deepEqual([...f.Prefs.values.rowsOrder], ['services', 'latestMovies', 'continue']);
    assert.deepEqual([...f.Prefs.rowsOn()], ['services', 'latestMovies', 'continue']);
    const domOrder = [...f.Home.root.querySelectorAll('.mqh-rows > [data-row]')].filter(n => !n.hidden).map(n => n.dataset.row);
    assert.deepEqual(domOrder, ['services', 'latestMovies', 'continue']);
});

test('U-14 rowsOrder saves per account, survives reloads, normalizes server-default matches, and resets cleanly', async t => {
    const profiles = new Map();
    const persistAjax = (_w, client) => {
        client.ajax = async options => {
            const uid = new URL(options.url).searchParams.get('userId');
            profiles.set(uid, JSON.parse(options.data).CustomPrefs);
            return {};
        };
    };
    const f = await runtime(t, {
        home: true,
        config: { rows: ['continue', 'services', 'latestMovies'] },
        response: (route, p) => route === 'DisplayPreferences/velvetfin' ? { CustomPrefs: profiles.get(p.get('userId')) || {} } : undefined,
        beforeRun: persistAjax
    });

    // Viewer moves latestMovies up twice -> ['latestMovies', 'continue', 'services'].
    await f.Customize.show();
    moveBtn(f, 'latestMovies', -1).click();
    moveBtn(f, 'latestMovies', -1).click();
    done(f);
    await f.flush();

    assert.equal(profiles.get('viewer').rowsOrder, 'latestMovies,continue,services');

    // Different account stays on server default order.
    f.setUser('other');
    for (const tick of f.intervals) tick();
    await f.flush();
    assert.deepEqual([...f.Prefs.rowsOn()], ['continue', 'services', 'latestMovies']);

    // Reload for viewer keeps custom order.
    const reloaded = await runtime(t, {
        home: true,
        config: { rows: ['continue', 'services', 'latestMovies'] },
        response: (route, p) => route === 'DisplayPreferences/velvetfin' ? { CustomPrefs: profiles.get(p.get('userId')) || {} } : undefined,
        beforeRun: persistAjax
    });
    assert.deepEqual([...reloaded.Prefs.rowsOn()], ['latestMovies', 'continue', 'services']);

    // Moving back to default order in UI clears rowsOrder cleanly via Reset.
    await reloaded.Customize.show();
    reset(reloaded);
    assert.deepEqual(
        [...reloaded.document.querySelectorAll('.mqx-scrim:not(.is-leaving) [data-feed]')].map(n => n.dataset.feed),
        ['continue', 'services', 'latestMovies']
    );
    done(reloaded);
    await reloaded.flush();
    assert.deepEqual([...reloaded.Prefs.values.rowsOrder], []);
    assert.equal(profiles.get('viewer').rowsOrder, '');
    assert.deepEqual([...reloaded.Prefs.rowsOn()], ['continue', 'services', 'latestMovies']);

    // Moving a row down then back up when starting at default emits no save request.
    profiles.set('viewer', { ...profiles.get('viewer') });
    let saves = 0;
    const origAjax = reloaded.client.ajax;
    reloaded.client.ajax = async options => { saves++; return origAjax(options); };
    await reloaded.Customize.show();
    moveBtn(reloaded, 'continue', 1).click();
    moveBtn(reloaded, 'continue', -1).click();
    done(reloaded);
    await reloaded.flush();
    assert.equal(saves, 0);
});

test('U-14 Dashboard Per-user settings supports reordering and saving rowsOrder for another user', async t => {
    const store = new Map([['grandma', { CustomPrefs: { rowsOrder: 'latestShows,continue' } }]]);
    const posts = [];
    const f = await runtime(t, {
        home: true,
        initialUser: 'admin',
        config: { rows: ['continue', 'services', 'latestMovies', 'latestShows'] },
        response: route => {
            if (route === 'Users/Me') return { Id: 'admin', Name: 'Admin', Policy: { IsAdministrator: true } };
            if (route === 'Users') return [{ Id: 'admin', Name: 'Admin' }, { Id: 'grandma', Name: 'Grandma' }];
            if (route === 'Velvetfin/Admin/UserSettings') return { defaultHidden: [] };
            if (route === 'DisplayPreferences/velvetfin') return { Id: 'dp-grandma', CustomPrefs: { ...(store.get('grandma')?.CustomPrefs || {}) } };
            return undefined;
        },
        beforeRun(_w, client) {
            client.ajax = async options => {
                const uid = new URL(options.url).searchParams.get('userId');
                const CustomPrefs = { ...JSON.parse(options.data).CustomPrefs };
                posts.push({ uid, CustomPrefs });
                store.set(uid, { CustomPrefs });
                return {};
            };
        }
    });

    f.w.history.replaceState(null, '', '#/configurationpage?name=Velvetfin');
    const host = f.document.createElement('div');
    host.className = 'mqx-inline';
    f.document.body.append(host);
    f.w.__velvetfinAdminInline = { url: f.w.location.href, host };
    await f.Customize.show();
    await f.flush();

    const picker = host.querySelector('#vf-admin-user-picker');
    picker.value = 'grandma';
    picker.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();

    assert.deepEqual([...host.querySelectorAll('[data-feed]')].map(n => n.dataset.feed), ['latestShows', 'continue', 'services', 'latestMovies']);
    host.querySelector('[data-feed="services"] button[data-move="-1"]').click();
    assert.deepEqual([...host.querySelectorAll('[data-feed]')].map(n => n.dataset.feed), ['latestShows', 'services', 'continue', 'latestMovies']);

    host.querySelector('.mqx-inline-foot .mqx-done').click();
    await f.flush();

    assert.equal(posts.length, 1);
    assert.equal(posts[0].uid, 'grandma');
    assert.equal(posts[0].CustomPrefs.rowsOrder, 'latestShows,services,continue,latestMovies');
});
