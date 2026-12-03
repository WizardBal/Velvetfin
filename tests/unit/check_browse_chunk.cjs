'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath, structureSource } = require('../../tools/test_assets.cjs');
const { collect, instrument } = require('../../tools/instrument.cjs');

function instrumentedChunk() {
    const file = assetPath('browse.js', __filename);
    return instrument(fs.readFileSync(file, 'utf8'), file);
}

function captureBrowseScripts(f) {
    const addedScripts = [];
    const appendHead = f.document.head.appendChild.bind(f.document.head);
    f.document.head.appendChild = node => {
        if (node?.tagName === 'SCRIPT' && String(node.getAttribute('src') || '').includes('browse.js')) addedScripts.push(node);
        return appendHead(node);
    };
    const append = f.document.head.append.bind(f.document.head);
    f.document.head.append = (...nodes) => {
        for (const node of nodes) {
            if (node?.tagName === 'SCRIPT' && String(node.getAttribute('src') || '').includes('browse.js')) addedScripts.push(node);
        }
        return append(...nodes);
    };
    return addedScripts;
}

test('T-PERF-1 velvetfin.js excludes Browse implementation modules', () => {
    const mainSource = structureSource('velvetfin.js');
    for (const symbol of [
        'function createBrowseDefinitions', 'function createBrowseNavigation', 'function createBrowsePaging',
        'function createBrowsePresentation', 'function createBrowseRefresh', 'function createBrowseChunk',
        'function createGenreLoaders', 'function loadGenres', 'function parentCounts',
        'function rankGenres', 'function genreTooSmall', 'function createItemMergePage', 'function consumeWindow',
        'function createItemPageQueries', 'function readItemPage', 'function scopedItems',
        'function explicitParents', 'function filteredItems'
    ]) {
        assert(!mainSource.includes(symbol), `main bundle must not embed ${symbol}`);
    }
    const chunkSource = structureSource('browse.js');
    assert(chunkSource.includes('createBrowseChunk'), 'browse.js must own createBrowseChunk');
    assert(chunkSource.includes('createBrowseDefinitions'), 'browse.js must own createBrowseDefinitions');
    assert(chunkSource.includes('function createGenreLoaders'), 'browse.js must own createGenreLoaders');
    assert(chunkSource.includes('function createItemMergePage'), 'browse.js must own createItemMergePage');
    assert(chunkSource.includes('function createItemPageQueries'), 'browse.js must own createItemPageQueries');
    assert(chunkSource.includes('function scopedItems'), 'browse.js must own scopedItems');
});

test('T-PERF-1 Browse stays lazy on cold Home, handles no-ops and hash helpers before load, retries errors, and replays open after browse.js loads', async t => {
    const chunkCode = instrumentedChunk();
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        preloadChunks: false,
        beforeRun(w) {
            const mainTag = w.document.createElement('script');
            mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
            w.document.head.append(mainTag);
        }
    });
    const addedScripts = captureBrowseScripts(f);
    const rejections = [];
    const onUnhandled = reason => { rejections.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.removeListener('unhandledRejection', onUnhandled));

    assert.equal(addedScripts.length, 0, 'cold Home startup must not request browse.js');
    assert.equal(f.document.querySelectorAll('#velvetfin-browse').length, 0, 'cold Home startup must not request browse.css');
    assert.equal(f.Browse.node, null);

    // Synchronous hash route helpers and safe pre-mount no-ops run without requesting browse.js.
    f.w.history.replaceState({}, '', '/web/index.html');
    assert.equal(f.Browse.hashParts(), null);
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    assert.equal(f.Browse.hashParts().path, '#/home');
    assert.equal(f.Browse.urlKey(), null);
    assert.equal(f.Browse.setUrl('latestMovies', true), true);
    assert.equal(f.Browse.urlKey(), 'latestMovies');
    assert.equal(f.Browse.setUrl(null, false), true);
    assert.equal(f.Browse.urlKey(), null);

    assert.equal(f.Browse.isOpen(), false);
    assert.equal(f.Browse.isOpenIn(f.Home.root), false);
    assert.equal(f.Browse.hasLibraryUpdate(), false);
    assert.equal(f.Browse.queueLibraryRefresh(), false);
    assert.equal(f.Browse.owner(), null);
    assert.equal(f.Browse.activeDialog(), null);
    assert.equal(f.BROWSE.resolve('mylist'), null);
    const unsorted = [{ Id: 'b', SortName: 'B' }, { Id: 'a', SortName: 'A' }];
    const preSorted = f.sortItems(unsorted, 'name');
    assert.notEqual(preSorted, unsorted);
    assert.deepEqual(preSorted.map(item => item.Id), ['b', 'a']);

    f.Browse.rememberRefresh(200);
    f.Browse.favoriteChanged(f.Data.scope());
    f.Browse.playedChanged(f.Data.scope());
    f.Browse.onScroll();
    f.Browse.freeze();
    f.Browse.onClick({ target: null });
    f.Browse.homeClick({ target: null });
    f.Browse.sync();
    f.Browse.close();
    f.Browse.detach();
    f.Browse.reset();
    await f.flush();
    assert.equal(addedScripts.length, 0, 'pre-mount no-ops and hash checks must not request browse.js');
    assert.equal(f.document.querySelectorAll('#velvetfin-browse').length, 0, 'pre-mount no-ops must not request browse.css');

    // Opening Browse triggers one deferred browse.js request and deduplicates concurrent opens.
    f.Browse.open('mylist');
    f.Browse.open('latestMovies');
    await Promise.resolve();
    assert.equal(addedScripts.length, 1);
    assert.equal(addedScripts[0].defer, true);
    assert.equal(addedScripts[0].getAttribute('src'), 'https://jellyfin.test/web/velvetfin/browse.js?v=test123');

    // Network error removes failed script tag cleanly without unhandled rejections and allows retry.
    addedScripts[0].dispatchEvent(new f.w.Event('error'));
    await f.flush();
    assert.equal(f.document.querySelectorAll('script[src*="browse.js"]').length, 0);
    assert.equal(rejections.length, 0);

    f.Browse.open('latestMovies');
    await Promise.resolve();
    assert.equal(addedScripts.length, 2);

    vm.runInContext(chunkCode, f.context);
    addedScripts[1].dispatchEvent(new f.w.Event('load'));
    await f.flush();
    assert(f.Browse.isOpen(), 'queued Browse open mounts feed once browse.js loads');
    assert.equal(f.Browse.key, 'latestMovies');
    assert.equal(f.Browse.urlKey(), 'latestMovies');
    assert(f.Browse.node.querySelectorAll('.mqh-card[data-id]').length > 0);
    assert(f.BROWSE.resolve('mylist'), 'live BROWSE definitions work after mount');
    assert.deepEqual(f.sortItems(unsorted, 'name').map(item => item.Id), ['a', 'b'], 'live sortItems works after mount');
    const browseLinks = [...f.document.querySelectorAll('#velvetfin-browse')];
    assert.equal(browseLinks.length, 1, 'opening Browse injects browse.css once');
    assert.equal(browseLinks[0].getAttribute('rel'), 'stylesheet');
    assert.equal(browseLinks[0].getAttribute('href'), 'https://jellyfin.test/web/velvetfin/browse.css?v=test123');

    // Subsequent navigation runs synchronously with no extra chunk request or stylesheet duplicate.
    f.Browse.open('mylist');
    await f.flush();
    assert.equal(f.Browse.key, 'mylist');
    assert.equal(addedScripts.length, 2);
    assert.equal(f.document.querySelectorAll('#velvetfin-browse').length, 1, 're-opening Browse reuses browse.css');

    // Failed stylesheet link is removed so subsequent Browse opens retry cleanly.
    browseLinks[0].dispatchEvent(new f.w.Event('error'));
    assert.equal(f.document.querySelectorAll('#velvetfin-browse').length, 0);
    f.Browse.open('latestMovies');
    await f.flush();
    assert.equal(f.document.querySelectorAll('#velvetfin-browse').length, 1);
});

test('T-PERF-1 Browse chunk supports deep-link sync, preserves same-route pending open, cancels stale pending opens, and mounts when preloaded', async t => {
    const chunkCode = instrumentedChunk();
    {
        // Cold deep-link URL sync opens Browse after load.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        f.w.history.replaceState({}, '', '#/home?mq=mylist');
        f.Browse.sync();
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert(f.Browse.isOpen());
        assert.equal(f.Browse.key, 'mylist');
    }
    {
        // Same-route Home sync preserves pending open.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        f.Browse.open('latestMovies');
        f.Browse.sync();
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert(f.Browse.isOpen(), 'same-route sync keeps queued open active');
        assert.equal(f.Browse.key, 'latestMovies');
    }
    {
        // Cross-route sync cancels pending open.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        f.Browse.open('latestMovies');
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        f.w.history.replaceState({}, '', '#/details?id=movie0');
        f.Browse.sync();
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(f.Browse.node, null, 'cross-route sync before load cancels queued open');
    }
    {
        // Location drift without sync cancels stale replay after load.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        f.Browse.open('latestMovies');
        f.w.history.replaceState({}, '', '#/other');
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(f.Browse.node, null, 'location drift before load prevents stale Browse open');
    }
    {
        // Reset before load cancels pending open.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        f.Browse.open('latestMovies');
        f.Browse.reset();
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(f.Browse.node, null, 'reset before load cancels queued open');
    }
    {
        // Account switch or location change before load cancels stale replay.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        f.Browse.open('latestMovies');
        f.setUser('other-viewer');
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(f.Browse.node, null, 'account switch before load prevents stale Browse open');
    }
    {
        // Pre-executing browse.js before Velvetfin initializes window.__velvetfinChunks still registers cleanly.
        const standalone = { window: {} };
        vm.runInNewContext(chunkCode, standalone);
        collect(standalone);
        assert.equal(typeof standalone.window.__velvetfinChunks.browse.createBrowseChunk, 'function');
        assert.equal(typeof standalone.window.__velvetfinChunks.browse.createGenreLoaders, 'function');
        assert.equal(typeof standalone.window.__velvetfinChunks.browse.createItemMergePage, 'function');
        assert.equal(typeof standalone.window.__velvetfinChunks.browse.createItemPageQueries, 'function');

        // Preloaded chunk mounts synchronously without network tags.
        const f = await runtime(t, { home: true, preloadChunks: true });
        const addedScripts = captureBrowseScripts(f);
        f.Browse.open('latestMovies');
        await f.flush();
        assert.equal(addedScripts.length, 0);
        assert(f.Browse.isOpen());
    }
});

test('T-PERF-1 Data genre loaders stay lazy on cold Home, deduplicate with Browse, handle errors/aborts, and cover all lazy entry points', async t => {
    const chunkCode = instrumentedChunk();
    {
        const f = await runtime(t, {
            home: true,
            autoIntersect: false,
            preloadChunks: false,
            beforeRun(w) {
                const mainTag = w.document.createElement('script');
                mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
                w.document.head.append(mainTag);
            }
        });
        const addedScripts = captureBrowseScripts(f);
        const rejections = [];
        const onUnhandled = reason => { rejections.push(reason); };
        process.on('unhandledRejection', onUnhandled);
        t.after(() => process.removeListener('unhandledRejection', onUnhandled));

        assert.equal(addedScripts.length, 0, 'cold Home startup with autoIntersect=false must not request browse.js');
        assert.equal(f.Data.genreTooSmall('Drama'), false);
        assert.equal(f.Data.hiddenGenreKey(), '[]');
        assert.equal(addedScripts.length, 0, 'pre-mount genre helpers run without requesting browse.js');

        const aborted = new f.w.AbortController();
        aborted.abort();
        assert.throws(() => f.Data.genreList(aborted.signal));
        assert.equal(addedScripts.length, 0, 'aborted genreList fails synchronously before requesting browse.js');

        const failedList = f.Data.genreList();
        f.Browse.open('latestMovies');
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        assert.equal(addedScripts[0].defer, true);
        assert.equal(addedScripts[0].getAttribute('src'), 'https://jellyfin.test/web/velvetfin/browse.js?v=test123');

        addedScripts[0].dispatchEvent(new f.w.Event('error'));
        await assert.rejects(failedList, /Failed to load Velvetfin chunk/);
        assert.equal(f.document.querySelectorAll('script[src*="browse.js"]').length, 0);
        assert.equal(rejections.length, 0);

        const listPromise = f.Data.genreList();
        const idPromise = f.Data.genreId('Drama');
        f.Browse.open('latestMovies');
        await Promise.resolve();
        assert.equal(addedScripts.length, 2);

        vm.runInContext(chunkCode, f.context);
        addedScripts[1].dispatchEvent(new f.w.Event('load'));
        await f.flush();

        const genres = await listPromise;
        assert(Array.isArray(genres) && genres.includes('Drama') && genres.includes('Horror'));
        assert.equal(await idPromise, 'genre-drama');
        assert(f.Data.genreIds.get('Drama') === 'genre-drama');
        assert(f.Browse.isOpen());
        assert.equal(f.Browse.key, 'latestMovies');

        assert.deepEqual(Array.from(await f.Data.genreList()), Array.from(genres));
        assert.equal(await f.Data.genreId('Drama'), 'genre-drama');
        assert((await f.Data.genre('Drama')).length > 0);
        assert.equal(addedScripts.length, 2, 'subsequent genre calls reuse the loaded chunk');
    }
    {
        const f = await runtime(t, { home: false, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        const idPromise = f.Data.genreId('Drama');
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(await idPromise, 'genre-drama');
        assert.equal(f.document.querySelectorAll('#velvetfin-browse').length, 0, 'genre-only chunk load does not inject browse.css');
    }
    {
        const f = await runtime(t, { home: false, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        const itemsPromise = f.Data.genre('Drama');
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert((await itemsPromise).length > 0);
    }
    {
        const f = await runtime(t, { home: false, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureBrowseScripts(f);
        const pending = {
            scope: f.Data.scope(),
            signal: new f.w.AbortController().signal,
            hidden: f.Data.hiddenGenreKey(),
            views: null,
            viewsAt: 0,
            viewKey: 'null',
            generation: 0,
            promise: null
        };
        const loadPromise = f.Data.loadGenres(pending);
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        const loaded = await loadPromise;
        assert(Array.isArray(loaded) && loaded.includes('Drama'));
    }
});

test('U-10 multi-library mergePage stays lazy on cold Home, handles chunk failures, and resolves via browse.js', async t => {
    const chunkCode = instrumentedChunk();
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        preloadChunks: false,
        beforeRun(w) {
            const mainTag = w.document.createElement('script');
            mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
            w.document.head.append(mainTag);
        }
    });
    const addedScripts = captureBrowseScripts(f);
    const rejections = [];
    const onUnhandled = reason => { rejections.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.removeListener('unhandledRejection', onUnhandled));

    assert.equal(addedScripts.length, 0, 'cold Home must not request browse.js');

    const libA = '000000000000000000000000000000a1';
    const libB = '000000000000000000000000000000b2';
    const libs = [{ Id: libA, CollectionType: 'movies' }, { Id: libB, CollectionType: 'movies' }];
    const query = { Recursive: true, IncludeItemTypes: 'Movie,Series', SortBy: 'SortName', SortOrder: 'Ascending' };

    const failedMerge = f.Data.mergePage(query, 0, 10, libs);
    await Promise.resolve();
    assert.equal(addedScripts.length, 1, 'mergePage triggers lazy browse.js load once');
    addedScripts[0].dispatchEvent(new f.w.Event('error'));
    await assert.rejects(failedMerge, /Failed to load Velvetfin chunk/);
    assert.equal(rejections.length, 0);

    const mergePromise = f.Data.mergePage(query, 1, 10, libs);
    await Promise.resolve();
    assert.equal(addedScripts.length, 2, 'retry after error requests browse.js again');

    vm.runInContext(chunkCode, f.context);
    addedScripts[1].dispatchEvent(new f.w.Event('load'));
    await f.flush();

    const fallback = await mergePromise;
    assert.equal(fallback, null);
    assert.equal(addedScripts.length, 2, 'subsequent mergePage calls reuse mounted browse chunk');
});

test('U-10 Data.page and Data.pageFiltered stay lazy on cold Home, respect aborted signals, retry errors, and resolve via browse.js', async t => {
    const chunkCode = instrumentedChunk();
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        preloadChunks: false,
        beforeRun(w) {
            const mainTag = w.document.createElement('script');
            mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
            w.document.head.append(mainTag);
        }
    });
    const addedScripts = captureBrowseScripts(f);
    const rejections = [];
    const onUnhandled = reason => { rejections.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.removeListener('unhandledRejection', onUnhandled));

    assert.equal(addedScripts.length, 0, 'cold Home must not request browse.js');

    const aborted = new f.w.AbortController();
    aborted.abort();
    await assert.rejects(f.Data.page({ IncludeItemTypes: 'Movie' }, 0, 5, undefined, undefined, aborted.signal), { name: 'StaleSessionError' });
    await assert.rejects(f.Data.pageFiltered({ IncludeItemTypes: 'Movie' }, 0, 5, undefined, aborted.signal), { name: 'StaleSessionError' });
    assert.equal(addedScripts.length, 0, 'aborted page queries reject before requesting browse.js');

    const failedPage = f.Data.page({ IncludeItemTypes: 'Movie' }, 0, 5);
    await Promise.resolve();
    assert.equal(addedScripts.length, 1, 'Data.page triggers lazy browse.js load once');
    assert.equal(addedScripts[0].getAttribute('src'), 'https://jellyfin.test/web/velvetfin/browse.js?v=test123');

    addedScripts[0].dispatchEvent(new f.w.Event('error'));
    await assert.rejects(failedPage, /Failed to load Velvetfin chunk/);
    assert.equal(f.document.querySelectorAll('script[src*="browse.js"]').length, 0);
    assert.equal(rejections.length, 0);

    const pagePromise = f.Data.page({ IncludeItemTypes: 'Movie' }, 0, 5);
    const filteredPromise = f.Data.pageFiltered({ IncludeItemTypes: 'Movie' }, 0, 5);
    await Promise.resolve();
    assert.equal(addedScripts.length, 2, 'concurrent page and pageFiltered retry deduplicate browse.js load');

    vm.runInContext(chunkCode, f.context);
    addedScripts[1].dispatchEvent(new f.w.Event('load'));
    await f.flush();

    const [pageResult, filteredResult] = await Promise.all([pagePromise, filteredPromise]);
    assert(Array.isArray(pageResult.items) && pageResult.items.length === 5, 'Data.page returns requested slice via browse.js');
    assert.equal(pageResult.next, 5);
    assert(Array.isArray(filteredResult.items) && filteredResult.items.length === 5, 'Data.pageFiltered returns requested slice via browse.js');

    const secondPage = await f.Data.page({ IncludeItemTypes: 'Movie' }, 5, 5);
    assert.equal(secondPage.items.length, 5);
    assert.equal(addedScripts.length, 2, 'subsequent Data.page calls reuse mounted browse chunk');
});

test('U-15 hidden-library Data.items defers scopedItems to browse.js, handles errors/account switches, and resolves once loaded', async t => {
    const chunkCode = instrumentedChunk();
    const f = await runtime(t, {
        home: false,
        autoIntersect: false,
        preloadChunks: false,
        response(route, params) {
            if (route === 'DisplayPreferences/velvetfin') {
                return { CustomPrefs: { libsCustom: '1', libsHidden: 'shows' } };
            }
            if (route === 'UserViews') {
                return {
                    Items: [
                        { Id: 'movies', Name: 'Movies', CollectionType: 'movies' },
                        { Id: 'shows', Name: 'Shows', CollectionType: 'tvshows' }
                    ]
                };
            }
            if (route === 'Items' && params.get('ParentId') === 'movies') {
                const limit = Number(params.get('Limit') || 6);
                return { Items: f.movies.slice(0, limit), TotalRecordCount: 6 };
            }
            return undefined;
        },
        beforeRun(w) {
            const mainTag = w.document.createElement('script');
            mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
            w.document.head.append(mainTag);
        }
    });
    const addedScripts = captureBrowseScripts(f);
    await f.Prefs.load(true);
    await f.Visibility.ready();
    assert.equal(addedScripts.length, 0, 'unqueried session does not load browse.js');

    const aborted = new f.w.AbortController();
    aborted.abort();
    await assert.rejects(f.Data.items({ IncludeItemTypes: 'Movie', Recursive: true }, undefined, aborted.signal), { name: 'StaleSessionError' });
    assert.equal(addedScripts.length, 0, 'aborted query rejects before loading browse.js');

    const failedScoped = f.Data.items({ IncludeItemTypes: 'Movie', Recursive: true, Limit: 4 });
    await f.flush();
    assert.equal(addedScripts.length, 1, 'hidden-library query requests browse.js once');
    addedScripts[0].dispatchEvent(new f.w.Event('error'));
    await assert.rejects(failedScoped, /Failed to load Velvetfin chunk/);
    assert.equal(f.document.querySelectorAll('script[src*="browse.js"]').length, 0);

    const switchedPromise = f.Data.items({ IncludeItemTypes: 'Movie', Recursive: true, Limit: 4 });
    await f.flush();
    assert.equal(addedScripts.length, 2, 'retry requests browse.js after error');
    f.setUser('other-viewer');
    vm.runInContext(chunkCode, f.context);
    addedScripts[1].dispatchEvent(new f.w.Event('load'));
    await f.flush();
    assert.deepEqual([...await switchedPromise], [], 'account switch during chunk load returns empty list without publishing');

    const visibleItems = await f.Data.items({ IncludeItemTypes: 'Movie', Recursive: true, Limit: 4 });
    assert.equal(visibleItems.length, 4, 'mounted browse chunk executes scopedItems cleanly');
    assert.equal(addedScripts.length, 2, 'subsequent scoped Data.items reuses mounted browse chunk');
});
