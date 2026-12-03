'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');
const { collect, instrument } = require('../../tools/instrument.cjs');

function mountMoviePage(f, id = 'movies', name = 'Movies', collectionType = 'movies') {
    const page = f.el('div', { id: collectionType === 'tvshows' ? 'tvRecommendedPage' : 'moviesPage', class: 'page libraryPage' },
        f.el('div', { class: 'pageTabContent is-active', 'data-index': '0' }, f.el('div', { class: 'itemsContainer' })));
    f.document.body.append(page);
    f.w.history.replaceState({}, '', `/web/index.html#/${collectionType === 'tvshows' ? 'tv' : 'movies'}?topParentId=${id}&collectionType=${collectionType}`);
    return page;
}

test('F-16 built-in video library mounts Velvetfin Browse, fetches real parent items even if hidden from Home feeds, and Classic view falls back cleanly', async t => {
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        response: (route, query) => {
            if (route === 'UserViews') {
                return {
                    Items: [
                        { Id: 'movies', Name: 'Main Movies', CollectionType: 'movies' },
                        { Id: 'shows', Name: 'Anime Archive', CollectionType: 'tvshows' }
                    ]
                };
            }
            if (route === 'DisplayPreferences/velvetfin') {
                return { CustomPrefs: { libsCustom: '1', libsHidden: 'shows' } };
            }
            if (route === 'Items/Filters') {
                return { Genres: ['Action', 'Sci-Fi'], OfficialRatings: ['PG-13'], Years: [2024] };
            }
        }
    });

    // 1. Open native Movies library page
    const page = mountMoviePage(f, 'movies', 'Main Movies', 'movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();

    assert.equal(page.classList.contains('mqh-library-mounted'), true, 'libraryPage gets mqh-library-mounted');
    assert.equal(f.document.documentElement.classList.contains('mqh-library-active'), true, 'documentElement gets mqh-library-active to suppress native toolbar controls');
    const libRoot = page.querySelector('.mqh-library-root');
    assert(libRoot && libRoot.classList.contains('mqh-root'), 'libraryRoot mounts inside libraryPage');
    assert.equal(libRoot.getAttribute('is'), 'emby-itemscontainer', 'libraryRoot upgrades as emby-itemscontainer for itemShortcuts card clicks');
    assert.equal(libRoot.classList.contains('itemsContainer'), true, 'libraryRoot has itemsContainer class');
    assert.equal(libRoot.getAttribute('data-multiselect'), 'false', 'libraryRoot disables multiselect');
    assert.equal(f.Browse.isOpenIn(f.Home.root), false, 'Library Browse must not hijack Home.root');
    assert.equal(f.Browse.isOpen(), false, 'Home-only isOpen must remain false while built-in Library Browse is mounted');
    assert.equal(libRoot.querySelector('.mqh-browse-title').textContent, 'Main Movies', 'title resolves from UserViews');
    assert.equal(libRoot.querySelector('.mqh-browse-back'), null, 'Home back button is omitted on built-in library');
    const classicBtn = libRoot.querySelector('.mqh-browse-classic');
    assert(classicBtn && classicBtn.textContent.includes('Classic view'), 'Classic view switch renders');
    const initialCount = libRoot.querySelectorAll('.mqh-grid > .mqh-card[data-id]').length;
    assert(initialCount > 0, 'cards render inside library grid');
    assert.equal(f.Pop.root, libRoot, 'Pop preview attaches to libraryRoot');

    // Home visibility invalidation while Home is hidden must NOT detach Library Browse or break Clear
    f.Home.invalidateVisibility();
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), true, 'Home.invalidateVisibility must not unmount Library Browse');
    assert(page.querySelector('.mqh-library-root'), 'libraryRoot stays mounted after Home.invalidateVisibility');
    assert.notEqual(f.Browse.last, null, 'Browse.last survives Home.invalidateVisibility while Library Browse is open');
    const unplayedBtn = libRoot.querySelector('.mqh-filter-pill');
    assert(unplayedBtn && unplayedBtn.textContent === 'Unplayed');
    unplayedBtn.click();
    await f.flush();
    const clearBtn = libRoot.querySelector('.mqh-filter-clear');
    assert(clearBtn && clearBtn.hidden === false);
    clearBtn.click();
    await f.flush();
    assert.equal(libRoot.querySelectorAll('.mqh-grid > .mqh-card[data-id]').length, initialCount, 'Clear reloads full library grid after Home.invalidateVisibility');

    // Verify default sort is A-Z (name ascending)
    const lastItems = f.requests.filter(r => r.route === 'Items' && r.query.ParentId === 'movies').at(-1);
    assert.equal(lastItems.query.SortBy, 'SortName');
    assert.equal(lastItems.query.SortOrder, 'Ascending');

    // 2. Switching to Classic view sets mqClassic=1 and restores native library
    classicBtn.click();
    await f.flush();
    assert(f.w.location.hash.includes('mqClassic=1'));
    assert.equal(page.classList.contains('mqh-library-mounted'), false);
    assert.equal(f.document.documentElement.classList.contains('mqh-library-active'), false, 'Classic view restores native toolbar controls');
    assert.equal(page.querySelector('.mqh-library-root'), null);
    assert.equal(f.Pop.root, page, 'Pop restores onto native library page');

    // 3. Even if library 'shows' is hidden from Home feeds, opening it directly works!
    page.remove();
    const tvPage = mountMoviePage(f, 'shows', 'Anime Archive', 'tvshows');
    tvPage.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(tvPage.classList.contains('mqh-library-mounted'), true);
    assert.equal(tvPage.querySelector('.mqh-browse-title').textContent, 'Anime Archive');
    assert(tvPage.querySelectorAll('.mqh-grid > .mqh-card[data-id]').length > 0, 'hidden-from-feeds library still loads on direct library route');

    // 4. Native secondary tab (tab=1 Suggestions / tab=4 Genres) detaches Velvetfin Browse
    f.w.history.replaceState({}, '', '/web/index.html#/tv?topParentId=shows&collectionType=tvshows&tab=1');
    f.w.dispatchEvent(new f.w.Event('hashchange'));
    await f.flush();
    assert.equal(tvPage.classList.contains('mqh-library-mounted'), false, 'tab=1 shows native Jellyfin tab');
});

test('F-16 libraryBrowse preference off disables Library Browse live and Back from Details restores state', async t => {
    const f = await runtime(t, { home: false, autoIntersect: false });
    const page = mountMoviePage(f, 'movies', 'Movies', 'movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), true);

    // Toggle libraryBrowse off -> unmounts live
    assert.equal(await f.Prefs.save({ libraryBrowse: 'off' }), true);
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), false);
    assert.equal(f.document.documentElement.classList.contains('mqh-library-active'), false, 'Classic view restores native toolbar controls');

    // Toggle back on -> remounts live
    assert.equal(await f.Prefs.save({ libraryBrowse: 'on' }), true);
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), true);

    // Simulate leaving to Details and coming Back -> cards and sort restore
    f.Browse.change({ sort: 'rating' });
    await f.flush();
    page.dispatchEvent(new f.w.CustomEvent('viewbeforehide', { bubbles: true }));
    page.classList.add('hide');
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), false);
    assert.equal(f.document.documentElement.classList.contains('mqh-library-active'), false, 'Classic view restores native toolbar controls');

    page.classList.remove('hide');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), true);
    assert.equal(f.Browse.state.sort, 'rating', 'restored sort survives navigation to Details and back');
    assert(page.querySelectorAll('.mqh-grid > .mqh-card[data-id]').length > 0);
});

test('F-16 Music, Books, BoxSets, LiveTV stay native and cold Home never eagerly loads browse.js on Library Browse shell', async t => {
    const file = assetPath('browse.js', __filename);
    const chunkCode = instrument(fs.readFileSync(file, 'utf8'), file);
    const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
    const addedScripts = [];
    const origAppend = f.document.head.append.bind(f.document.head);
    f.document.head.append = (...nodes) => {
        for (const n of nodes) if (n?.tagName === 'SCRIPT' && String(n.getAttribute('src') || '').includes('browse.js')) addedScripts.push(n);
        return origAppend(...nodes);
    };
    const origAppendChild = f.document.head.appendChild.bind(f.document.head);
    f.document.head.appendChild = n => {
        if (n?.tagName === 'SCRIPT' && String(n.getAttribute('src') || '').includes('browse.js')) addedScripts.push(n);
        return origAppendChild(n);
    };

    const musicPage = f.el('div', { id: 'musicRecommendedPage', class: 'page libraryPage' });
    f.document.body.append(musicPage);
    f.w.history.replaceState({}, '', '/web/index.html#/music?topParentId=music1&collectionType=music');
    musicPage.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(musicPage.classList.contains('mqh-library-mounted'), false);
    assert.equal(addedScripts.length, 0, 'non-video library must not load browse.js');

    // Navigating to #/movies triggers deferred load of browse.js and mounts Library Browse
    const moviesPage = mountMoviePage(f, 'movies', 'Movies', 'movies');
    moviesPage.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await Promise.resolve();
    assert.equal(addedScripts.length, 1, 'video library loads browse.js on demand');
    vm.runInContext(chunkCode, f.context);
    addedScripts[0].dispatchEvent(new f.w.Event('load'));
    await f.flush();
    assert.equal(moviesPage.classList.contains('mqh-library-mounted'), true);
});

test('F-16 library host handles invalid keys, page switching, invalid Items responses, and getViews errors cleanly', async t => {
    let failItems = false, failViews = false;
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        response: (route, query) => {
            if (route === 'UserViews' && failViews) return Promise.reject(new Error('views offline'));
            if (route === 'Items' && failItems && query.get('ParentId') === 'movies') return { Items: null };
        }
    });

    assert.equal(f.BROWSE.resolve('library:bad'), null);
    assert.equal(f.BROWSE.resolve('library:music:m1'), null);
    assert.equal(f.BROWSE.resolve('library:movies:'), null);

    // Switching directly between two connected library pages unmounts the first
    const p1 = mountMoviePage(f, 'movies', 'Movies', 'movies');
    p1.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(p1.classList.contains('mqh-library-mounted'), true);

    failViews = true;
    f.Visibility.views = null;
    const p2 = mountMoviePage(f, 'shows', 'Shows', 'tvshows');
    p2.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(p1.classList.contains('mqh-library-mounted'), false);
    assert.equal(p2.classList.contains('mqh-library-mounted'), true);
    p2.remove();
    failViews = false;

    // Invalid direct library Items payload triggers error state instead of silent empty, and Retry recovers
    failItems = true;
    f.w.history.replaceState({}, '', '/web/index.html#/movies?topParentId=movies&collectionType=movies');
    p1.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(f.Browse.state.error, true);
    failItems = false;
    p1.querySelector('.mqh-browse-end button').click();
    await f.flush();
    assert.equal(f.Browse.state.error, false);
    assert(p1.querySelectorAll('.mqh-grid > .mqh-card[data-id]').length > 0);

    // Detach during signed-out state via maintenance tick
    f.setUser(null);
    for (const tick of f.intervals) tick();
    await f.flush();
    assert.equal(p1.classList.contains('mqh-library-mounted'), false);
});

test('F-16 covers mixed library facets/no-total response, unmountLibraryRoot target mismatch, hidden libraryPage, openClassic empty hash, and library refresh title preservation', async t => {
    let returnEmpty = false;
    let notifyLibraryChanged = null;
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        beforeRun: (_w, client) => {
            const origSubscribe = client.subscribe;
            client.subscribe = (types, handler) => {
                if (types.includes('LibraryChanged')) notifyLibraryChanged = handler;
                return origSubscribe ? origSubscribe.call(client, types, handler) : () => {};
            };
        },
        response: (route, query) => {
            if (route === 'UserViews') {
                return {
                    Items: [
                        { Id: 'mix1', Name: 'Mixed Vault', CollectionType: 'mixed' },
                        { Id: 'movies', Name: 'Main Movies', CollectionType: 'movies' }
                    ]
                };
            }
            if (route === 'Items' && returnEmpty) {
                return { Items: [], TotalRecordCount: 0 };
            }
            if (route === 'Items' && query.get('ParentId') === 'mix1') {
                return { Items: [{ Id: 'x1', Name: 'Mixed Item', Type: 'Movie' }] };
            }
            if (route === 'Items/Filters') {
                return { Genres: ['Action'], OfficialRatings: ['PG'], Years: [2020] };
            }
        }
    });

    // Mixed library without IncludeItemTypes and without TotalRecordCount
    const mixPage = f.el('div', { id: 'mixedPage', class: 'page libraryPage' },
        f.el('div', { class: 'pageTabContent is-active', 'data-index': '0' }, f.el('div', { class: 'itemsContainer' })));
    const hiddenPage = f.el('div', { id: 'hiddenLibPage', class: 'page libraryPage hide' });
    f.document.body.append(hiddenPage, mixPage);
    f.w.history.replaceState({}, '', '/web/index.html#/mixed?topParentId=mix1');
    mixPage.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(mixPage.classList.contains('mqh-library-mounted'), true);
    assert.equal(f.Browse.state.title, 'Mixed Vault');
    const facetReq = f.requests.filter(r => r.route === 'Items/Filters').at(-1);
    assert.equal(facetReq.query.parentId, 'mix1');
    assert.equal(facetReq.query.includeItemTypes, 'Movie,Series');

    // Detaching an unrelated target leaves mixPage mounted; synthetic second mounted node without _mqLibraryRoot keeps mqh-library-active
    f.Browse.detachLibrary(hiddenPage);
    assert.equal(mixPage.classList.contains('mqh-library-mounted'), true);
    const strayMounted = f.el('div', { class: 'page libraryPage mqh-library-mounted' });
    f.document.body.append(strayMounted);
    f.Browse.detachLibrary(mixPage);
    assert.equal(f.document.documentElement.classList.contains('mqh-library-active'), true);
    // Non-library route with strayMounted and owner.node === null cleans up via syncLibrary(undefined)
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.LibraryHover.refresh();
    assert.equal(f.document.documentElement.classList.contains('mqh-library-active'), false);
    strayMounted.remove();
    // Empty library browse + queued library invalidation renders subtitle cleanly without count
    returnEmpty = true;
    f.w.history.replaceState({}, '', '/web/index.html#/mixed?topParentId=emptyMix');
    mixPage.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    assert.equal(typeof notifyLibraryChanged, 'function');
    notifyLibraryChanged();
    await f.advance(5000);
    await f.flush();
    assert.equal(mixPage.querySelector('.mqh-browse-sub').textContent, '');
    returnEmpty = false;

    // Remount with items and trigger Home.refreshAll() while library update is queued + frozen -> tests rememberRefresh + restoreSnapshot with state.title
    f.w.history.replaceState({}, '', '/web/index.html#/home?mq=latestMovies');
    mixPage.classList.add('hide');
    const indexPage = f.document.querySelector('#indexPage');
    indexPage.classList.remove('hide');
    await f.Home.show(indexPage);
    await f.flush();
    f.Browse.open('latestMovies', { fromUrl: true });
    await f.flush();
    assert(f.Browse.state && f.Browse.state.items.length > 0);
    f.Browse.state.title = 'Retained Title';
    f.Browse.frozen = true;
    notifyLibraryChanged();
    await f.advance(5000);
    await f.flush();
    assert.equal(f.Browse.hasLibraryUpdate(), true);
    f.Home.refreshAll();
    await f.flush();
    assert.equal(f.Browse.node.querySelector('.mqh-browse-title').textContent, 'Retained Title');

    // openClassic with empty hash is a safe no-op and never throws
    f.w.history.replaceState({}, '', '/web/index.html');
    f.Browse.openClassic();
});

test('F-16 direct library Items reads are stamped with UserState request ownership so UserData survives login and account switches', async t => {
    const f = await runtime(t, { home: true, initialUser: null, autoIntersect: false });
    // Cold boot on login screen sets UserState.epoch = 1 for signed-out actor
    f.UserState.watchClient();
    // User signs in -> UserState.epoch advances to 2
    f.setUser('viewer');
    f.UserState.watchClient();
    assert(f.UserState.epoch >= 2, 'sign-in after login screen advances UserState.epoch >= 2');

    const page = mountMoviePage(f, 'movies', 'Movies', 'movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();

    assert.equal(page.classList.contains('mqh-library-mounted'), true);
    assert(f.Browse.state.items.length > 0, 'library items loaded');
    const firstMovie = f.Browse.state.items.find(item => item.Id === 'movie0');
    const secondMovie = f.Browse.state.items.find(item => item.Id === 'movie1');
    assert(firstMovie && secondMovie, 'expected movie0 and movie1');
    assert.equal(firstMovie.UserData.Played, false, 'movie0 Played false must not be stripped when UserState.epoch >= 2');
    assert.equal(firstMovie.UserData.IsFavorite, false, 'movie0 IsFavorite false must not be stripped when UserState.epoch >= 2');
    assert.equal(secondMovie.UserData.Played, true, 'Played state must not be stripped when UserState.epoch >= 2');
    assert.equal(secondMovie.UserData.IsFavorite, true, 'Favorite state must not be stripped when UserState.epoch >= 2');
    assert.equal(f.UserState.read({ Id: 'movie1' }).Played, true, 'library Items read must publish UserData into UserState');
    assert.equal(f.UserState.read({ Id: 'movie1' }).IsFavorite, true, 'library Items read must publish Favorite into UserState');
    const card = page.querySelector('.mqh-grid .mqh-card[data-id="movie1"]');
    assert(card, 'expected rendered movie1 card');
    const browseRoot = card.closest('.mqh-root');
    const rect = { left: 24, top: 100, right: 200, bottom: 364, width: 176, height: 264 };
    browseRoot.getBoundingClientRect = () => ({ left: 0, top: 80, right: 1024, bottom: 768, width: 1024, height: 688 });
    Object.defineProperty(browseRoot, 'clientWidth', { configurable: true, value: 1024 });
    card.getBoundingClientRect = card.querySelector('.mqh-art').getBoundingClientRect = () => rect;
    f.Pop.attach(browseRoot);
    assert(f.Pop.open(card), 'preview popup opens for rendered movie1 card');
    await f.flush();
    assert.equal(f.Pop.node.querySelector('[aria-label="Favorites"]').getAttribute('aria-pressed'), 'true', 'rendered preview favorite control reflects server state');
    assert.equal(f.Pop.node.querySelector('.mqh-watched').getAttribute('aria-label'), 'Mark as unwatched', 'rendered preview watched control reflects server state');
    f.Pop.close(true);

    // Account switch while loading library page returns empty without error
    let releaseItems;
    const origGetJson = f.client.getJSON;
    f.client.getJSON = url => {
        if (String(url).includes('/Items') && String(url).includes('ParentId=movies')) {
            return new Promise(resolve => { releaseItems = () => resolve({ Items: [f.movies[0]], TotalRecordCount: 1 }); });
        }
        return origGetJson(url);
    };
    f.Browse.change({ sort: 'rating' });
    await Promise.resolve();
    assert.equal(typeof releaseItems, 'function', 'direct library read is pending');
    f.setUser('other-user');
    releaseItems();
    await f.flush();
    assert.equal(f.UserState.read({ Id: 'movie1' }).IsFavorite, undefined, 'stale user write does not leak to other-user');
});

test('F-16 built-in library tabs, custom landing views, pushState Classic view, header links, and refreshLibrary ordering', async t => {
    const f = await runtime(t, { home: false, autoIntersect: false });

    // 1. Custom landing view (Suggestions active on data-index="1") must not mount Velvetfin Browse on initial viewshow
    const tabsHost = f.el('div', { is: 'emby-tabs' });
    const headerTabs = f.el('div', { class: 'headerTabs' }, tabsHost);
    const appHeader = f.el('div', { class: 'skinHeader' },
        f.el('a', { href: '#/search' }, 'Search'),
        headerTabs);
    const tab0 = f.el('div', { class: 'pageTabContent', 'data-index': '0' }, f.el('div', { class: 'itemsContainer' }));
    const tab1 = f.el('div', { class: 'pageTabContent is-active', 'data-index': '1' }, f.el('div', { class: 'itemsContainer' }));
    const page = f.el('div', { id: 'moviesPage', class: 'page libraryPage' }, tab0, tab1);
    f.document.body.append(appHeader, page);
    f.w.history.replaceState({}, '', '/web/index.html#/movies?topParentId=movies&collectionType=movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();

    assert.equal(page.classList.contains('mqh-library-mounted'), false, 'custom landing tab 1 leaves native tab active');

    // Switching back to tab 0 remounts Velvetfin Browse
    tab1.classList.remove('is-active');
    tab0.classList.add('is-active');
    tabsHost.dispatchEvent(new f.w.CustomEvent('tabchange', { detail: { selectedTabIndex: 0 } }));
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), true, 'switching back to tab 0 mounts Velvetfin Browse');

    // Switching to tab 1 via beforetabchange detaches immediately
    tabsHost.dispatchEvent(new f.w.CustomEvent('beforetabchange', { detail: { selectedTabIndex: 1 } }));
    assert.equal(page.classList.contains('mqh-library-mounted'), false, 'beforetabchange to tab 1 detaches Velvetfin Browse immediately');

    // Return to tab 0, then verify Classic view pushes a history entry so Back returns to Browse
    tabsHost.dispatchEvent(new f.w.CustomEvent('tabchange', { detail: { selectedTabIndex: 0 } }));
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), true);
    const historyBefore = f.w.history.length;
    page.querySelector('.mqh-browse-classic').click();
    await f.flush();
    assert(f.w.location.hash.includes('mqClassic=1'), 'Classic view adds mqClassic=1');
    assert.equal(f.w.history.length, historyBefore + 1, 'Classic view pushes history entry instead of replacing');
    f.w.history.back();
    await new Promise(resolve => setTimeout(resolve, 30));
    await f.flush();
    assert.equal(f.w.location.hash.includes('mqClassic=1'), false, 'browser Back leaves Classic URL');
    assert.equal(page.classList.contains('mqh-library-mounted'), true, 'browser Back remounts Velvetfin Browse');

    // Clicking a header navigation link detaches Library Browse cleanly before hashchange arrives
    appHeader.querySelector('a[href="#/search"]').click();
    assert.equal(page.classList.contains('mqh-library-mounted'), false, 'header link detaches mqh-library-mounted');
    assert.equal(f.document.documentElement.classList.contains('mqh-library-active'), false, 'header link clears mqh-library-active');
    assert.equal(page.querySelector('.mqh-library-root'), null, 'header link removes .mqh-library-root');
    await new Promise(resolve => setTimeout(resolve, 20));
    await f.flush();

    // Refresh ordering: syncLibrary before syncArtwork stops native artwork when mounting Browse, and restores native classes when turning off
    f.w.history.replaceState({}, '', '/web/index.html#/movies?topParentId=movies&collectionType=movies');
    tab0.firstElementChild.innerHTML = '<div class="card"><div class="cardImageContainer" data-src="/Items/m1/Images/Primary?maxWidth=100" data-mqh-native-src="/Items/m1/Images/Primary?maxWidth=100" data-mqh-landscape-src="/Items/m1/Images/Backdrop?maxWidth=200"></div></div>';
    page._mqCardArtwork = { actor: f.Data.scope(), observers: [], cleanup() {}, restoreArtwork() {} };
    f.Browse.syncLibrary(page);
    await f.flush();
    assert.equal(page.classList.contains('mqh-library-mounted'), true);
    assert.equal(page._mqCardArtwork, null, 'mounting Library Browse stops native CardArtwork observer');

    page._mqCardArtwork = { actor: f.Data.scope(), observers: [], cleanup() {}, restoreArtwork() {} };
    assert.equal(await f.Prefs.save({ libraryBrowse: 'off' }), true);
    f.LibraryHover.refresh();
    assert.equal(page.classList.contains('mqh-library-mounted'), false);
    assert.equal(page.classList.contains('mqh-library-page'), true, 'refreshLibrary restores mqh-library-page after detaching Browse');
    assert.equal(tab0.querySelector('.cardImageContainer').getAttribute('data-src'), '/Items/m1/Images/Backdrop?maxWidth=200', 'refreshLibrary updates artwork after unmasking library');
});
