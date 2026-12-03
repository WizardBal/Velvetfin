'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const cardIds = f => Array.from(f.Browse.node.querySelectorAll('.mqh-grid > .mqh-card[data-id]'), c => c.dataset.id);
const pager = f => f.Browse.node.querySelector('.mqh-browse-pager');
const prevButton = f => Array.from(pager(f).querySelectorAll('button')).find(b => b.textContent.trim() === 'Previous');
const nextButton = f => Array.from(pager(f).querySelectorAll('button')).find(b => b.textContent.trim() === 'Next');
const statusText = f => pager(f).querySelector('.mqh-pager-status').textContent.trim();

async function openPagedBrowse(t, key, extra = {}) {
    const f = await runtime(t, {
        home: true,
        autoIntersect: true,
        beforeRun: extra.beforeRun || ((w) => {
            w.localStorage.setItem('velvetfin:prefs:server:server:viewer', JSON.stringify({
                version: 1, serverId: 'server', userId: 'viewer',
                values: { home: 'on', motion: 'on', infiniteScroll: 'off', libraryBrowse: 'on', rowsOff: [], libsHidden: null }
            }));
        }),
        response: extra.response || (route => {
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { infiniteScroll: 'off' } };
        })
    });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);
    f.Browse.open(key);
    await f.flush();
    return f;
}

test('F-16 paged mode skips IntersectionObserver, renders 48-item pages, and navigates Next/Previous cleanly', async t => {
    const f = await openPagedBrowse(t, 'latestMovies');
    assert.equal(f.Prefs.infiniteScrollOn(), false);
    assert.equal(f.Browse.io?.nodes?.size || 0, 0, 'paged mode must not observe the sentinel');

    const nav = pager(f);
    assert(nav, 'pager container must exist');
    assert.equal(nav.hidden, false);
    assert.equal(statusText(f), 'Page 1 of 2');
    assert.equal(prevButton(f).disabled, true);
    assert.equal(nextButton(f).disabled, false);
    assert.equal(cardIds(f).length, 48);
    assert.equal(f.Browse.node._ui.end.hidden, true);

    nextButton(f).click();
    await f.flush();
    assert.equal(statusText(f), 'Page 2 of 2');
    assert.equal(prevButton(f).disabled, false);
    assert.equal(nextButton(f).disabled, true);
    assert.equal(cardIds(f).length, 12, 'page 2 replaces grid with remaining 12 movies of 60');

    prevButton(f).click();
    await f.flush();
    assert.equal(statusText(f), 'Page 1 of 2');
    assert.equal(cardIds(f).length, 48);
    assert.equal(prevButton(f).disabled, true);
    assert.equal(nextButton(f).disabled, false);

    // Changing sort resets back to page 1
    nextButton(f).click();
    await f.flush();
    assert.equal(f.Browse.state.page, 2);
    f.Browse.change({ sort: 'name' });
    await f.flush();
    assert.equal(f.Browse.state.page, 1);
    assert.equal(statusText(f), 'Page 1 of 2');
});

test('F-16 paged mode slices local window feeds and handles Back-from-Details restoration', async t => {
    const f = await openPagedBrowse(t, 'latestMovies');
    const items = Array.from({ length: 55 }, (_, i) => ({
        Id: 'rec' + i, Type: 'Movie', Name: 'Recent ' + i, SortName: 'Recent ' + String(i).padStart(2, '0'),
        PremiereDate: '2026-01-01', CommunityRating: 8.0, UserData: {}
    }));
    f.Data.recent = async () => items;
    f.Browse.open('recent');
    await f.flush();
    assert.equal(cardIds(f).length, 48);
    assert.equal(statusText(f), 'Page 1 of 2');

    nextButton(f).click();
    await f.flush();
    assert.equal(f.Browse.state.page, 2);
    assert.equal(cardIds(f).length, 7);
    assert.equal(statusText(f), 'Page 2 of 2');

    // Simulate returning from Details via hashchange pop/restore
    f.Browse.detach();
    f.Browse.open('recent', { fromUrl: true });
    await f.flush();
    assert.equal(f.Browse.state.page, 2);
    assert.equal(cardIds(f).length, 7);
    assert.equal(statusText(f), 'Page 2 of 2');
});

test('F-16 toggling infiniteScroll preference refreshes open Browse view between infinite and paged modes', async t => {
    const f = await runtime(t, { home: true, autoIntersect: false });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);
    f.Browse.open('latestMovies');
    await f.flush();
    assert.equal(f.Prefs.infiniteScrollOn(), true);
    assert.equal(pager(f).hidden, true);
    assert.equal(cardIds(f).length, 48);

    // Switch Infinite scroll OFF
    assert.equal(await f.Prefs.save({ infiniteScroll: 'off' }), true);
    await f.flush();
    assert.equal(pager(f).hidden, false);
    assert.equal(statusText(f), 'Page 1 of 2');

    nextButton(f).click();
    await f.flush();
    assert.equal(cardIds(f).length, 12);

    // Switch Infinite scroll back ON
    assert.equal(await f.Prefs.save({ infiniteScroll: 'on' }), true);
    await f.flush();
    assert.equal(pager(f).hidden, true);
    assert.equal(cardIds(f).length, 48);

    // Switch back OFF, test goToPage scroll-to-top and out-of-range guards
    assert.equal(await f.Prefs.save({ infiniteScroll: 'off' }), true);
    await f.flush();
    f.Browse.node._ui.grid.getBoundingClientRect = () => ({ top: -100 });
    f.w.scrollY = 500;
    let scrolledTo = null;
    f.w.scrollTo = (_x, y) => { scrolledTo = y; };
    f.Browse.goToPage(2);
    await f.flush();
    assert.equal(scrolledTo, 376);
    assert.equal(f.Browse.state.page, 2);
    f.Browse.goToPage(0);
    assert.equal(f.Browse.state.page, 2);

    // Captured enabled/disabled pager buttons after Browse.detach() safely no-op when state is null; signed-out goToPage returns safely
    const capturedPrev = prevButton(f);
    f.Browse.detach();
    capturedPrev.click();

    // Open fresh paged view, capture enabled Page-1 Next button, test signed-out goToPage and detached click
    f.Browse.open('latestMovies');
    await f.flush();
    const page1Next = nextButton(f);
    f.setUser(null);
    page1Next.click();
    f.Browse.detach();
    page1Next.click();
});

test('F-16 paged mode omits total page count cleanly when TotalRecordCount is absent', async t => {
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        beforeRun: w => {
            w.localStorage.setItem('velvetfin:prefs:server:server:viewer', JSON.stringify({
                version: 1, serverId: 'server', userId: 'viewer',
                values: { home: 'on', motion: 'on', infiniteScroll: 'off', libraryBrowse: 'on', rowsOff: [], libsHidden: null }
            }));
        },
        response: route => {
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { infiniteScroll: 'off' } };
            if (route === 'Items') {
                return { Items: Array.from({ length: 10 }, (_, i) => ({ Id: 'm' + i, Name: 'Movie ' + i, Type: 'Movie' })) };
            }
        }
    });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);
    f.Browse.open('latestMovies');
    await f.flush();
    assert.equal(pager(f).hidden, false);
    assert.equal(statusText(f), 'Page 1');
});

test('F-16 pageFiltered bounds returned slices to limit without skipping or duplicating items across hidden gaps', async t => {
    const f = await runtime(t, { home: true, autoIntersect: false });
    const visA = '1'.padStart(32, '0'), visB = '2'.padStart(32, '0'), visC = '3'.padStart(32, '0'), hiddenLib = '4'.padStart(32, '0');
    const allItems = Array.from({ length: 120 }, (_, i) => ({
        Id: (1000 + i).toString(16).padStart(32, '0'),
        Name: 'Item ' + i, SortName: 'Item ' + String(i).padStart(3, '0'),
        Type: 'Movie', MediaType: 'Video', ServerId: 'server', UserData: {}
    }));
    const hiddenSet = new Set(allItems.filter((_, i) => i % 5 === 0).map(it => it.Id));
    const expectedVisible = allItems.filter(it => !hiddenSet.has(it.Id));
    f.Visibility.ready = async () => {};
    f.Visibility.settingsKnown = () => true;
    f.Visibility.hidden = () => [hiddenLib];
    f.Visibility.views = [visA, visB, visC, hiddenLib].map(Id => ({ Id, CollectionType: 'movies' }));
    f.Visibility.viewsAt = f.w.Date.now();
    f.Visibility.viewsGeneration = 1;
    f.Visibility.viewsFor = 'viewer'; f.Visibility.viewsOwner = f.client; f.Visibility.viewsServer = 'server';
    f.Visibility.visibleLibsFor = async () => f.Visibility.views.slice(0, 3);
    f.Visibility.verified = async items => items.filter(it => !hiddenSet.has(it.Id));

    const origGetJson = f.client.getJSON;
    f.client.getJSON = async url => {
        const parsed = new URL(url);
        if (parsed.pathname === '/Items') {
            const start = Number(parsed.searchParams.get('StartIndex') || 0);
            const limit = Number(parsed.searchParams.get('Limit') || 48);
            return { Items: allItems.slice(start, start + limit), TotalRecordCount: allItems.length };
        }
        return origGetJson(url);
    };

    const page1 = await f.Data.pageFiltered({ Recursive: true, IncludeItemTypes: 'Movie' }, 0, 48);
    assert.equal(page1.items.length, 48, 'pageFiltered must return at most limit (48) items');
    assert.equal(page1.done, false);
    const page2 = await f.Data.pageFiltered({ Recursive: true, IncludeItemTypes: 'Movie' }, page1.next, 48);
    assert.equal(page2.items.length, 48, 'second page must return next 48 visible items without drops');
    const page3 = await f.Data.pageFiltered({ Recursive: true, IncludeItemTypes: 'Movie' }, page2.next, 48);
    assert.equal(page3.done, true);
    assert.deepEqual([...page1.items, ...page2.items, ...page3.items].map(it => it.Id), expectedVisible.map(it => it.Id),
        'exact visible stream must advance without gaps or duplicates');
});

test('F-16 paged mode retains per-page merge cursors across Page 1 -> 2 -> 3 -> Previous (Page 2)', async t => {
    const p0 = 'a'.padStart(32, '0'), p1 = 'b'.padStart(32, '0'), hiddenLib = 'c'.padStart(32, '0');
    const catalog = Array.from({ length: 150 }, (_, i) => ({
        Id: (5000 + i).toString(16).padStart(32, '0'),
        Name: 'Movie ' + String(i).padStart(3, '0'),
        SortName: 'Movie ' + String(i).padStart(3, '0'),
        Type: 'Movie', MediaType: 'Video', ServerId: 'server',
        DateCreated: new Date(Date.parse('2026-01-01T00:00:00Z') + (150 - i) * 60000).toISOString(),
        UserData: { Played: false, IsFavorite: false }
    }));
    const byParent = new Map([[p0, catalog.filter((_, i) => i % 2 === 0)], [p1, catalog.filter((_, i) => i % 2 === 1)]]);
    const globalCalls = [];
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        beforeRun: w => {
            w.localStorage.setItem('velvetfin:prefs:server:server:viewer', JSON.stringify({
                version: 1, serverId: 'server', userId: 'viewer',
                values: { home: 'on', motion: 'on', infiniteScroll: 'off', libraryBrowse: 'on', rowsOff: [], libsHidden: [hiddenLib] }
            }));
        },
        response: (route, query) => {
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { infiniteScroll: 'off', libsCustom: '1', libsHidden: hiddenLib } };
            if (route === 'UserViews') return { Items: [p0, p1, hiddenLib].map(Id => ({ Id, CollectionType: 'movies' })) };
            if (route === 'Items') {
                const parentId = query.get('parentId') || query.get('ParentId');
                const idsParam = query.get('Ids');
                const start = Number(query.get('StartIndex') || 0), limit = Number(query.get('Limit') || 48);
                if (idsParam) {
                    const wanted = new Set(idsParam.split(','));
                    const matched = catalog.filter(it => wanted.has(it.Id));
                    return { Items: matched, TotalRecordCount: matched.length };
                }
                if (!parentId) {
                    globalCalls.push({ start, limit, enableImages: query.get('EnableImages') });
                    const pool = query.get('EnableImages') === 'false' ? catalog : catalog;
                    return { Items: pool.slice(start, start + limit), TotalRecordCount: pool.length };
                }
                const list = byParent.get(parentId) || [];
                return { Items: list.slice(start, start + limit), TotalRecordCount: list.length };
            }
        }
    });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);
    f.Browse.open('latestMovies');
    await f.flush();

    assert.equal(statusText(f), 'Page 1');
    const page1Ids = cardIds(f);
    assert.equal(page1Ids.length, 48);
    assert(f.Browse.state.cursor, 'merged Browse keeps MergeCursor on page 1');

    nextButton(f).click();
    await f.flush();
    assert.equal(statusText(f), 'Page 2');
    const page2Ids = cardIds(f);
    assert.equal(page2Ids.length, 48);

    nextButton(f).click();
    await f.flush();
    assert.equal(statusText(f), 'Page 3');
    assert(cardIds(f).length > 0);
    globalCalls.length = 0;

    prevButton(f).click();
    await f.flush();
    assert.equal(statusText(f), 'Page 2');
    assert.deepEqual(cardIds(f), page2Ids, 'Previous to Page 2 restores exact merged items without cursor loss');
    assert.equal(globalCalls.filter(c => c.limit === 100).length, 0, 'returning to Page 2 uses retained MergeCursor without pageFiltered fallback');
});
