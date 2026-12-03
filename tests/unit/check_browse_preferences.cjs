'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');

const panel = f => f.document.querySelector('.mqx-scrim .mqx-panel');
const switchByName = (root, name) => root.querySelector(`[role="switch"][aria-label="${name}"]`);

test('F-16 infiniteScroll and libraryBrowse default to on, validate stored records, and round-trip via Prefs', async t => {
    const f = await runtime(t, { home: true });
    const blank = f.Prefs.blank();
    assert.equal(blank.infiniteScroll, 'on');
    assert.equal(blank.libraryBrowse, 'on');
    assert.equal(f.Prefs.infiniteScrollOn(), true);
    assert.equal(f.Prefs.libraryBrowseOn(), true);

    assert.equal(f.Prefs.sanitize({ infiniteScroll: 'off', libraryBrowse: 'off' }).infiniteScroll, 'off');
    assert.equal(f.Prefs.sanitize({ infiniteScroll: 'off', libraryBrowse: 'off' }).libraryBrowse, 'off');
    assert.equal(f.Prefs.sanitize({ infiniteScroll: 'invalid', libraryBrowse: 123 }).infiniteScroll, 'on');
    assert.equal(f.Prefs.sanitize({ infiniteScroll: 'invalid', libraryBrowse: 123 }).libraryBrowse, 'on');

    const decoded = f.Prefs.decode({ CustomPrefs: { infiniteScroll: 'off', libraryBrowse: 'off', home: 'on' } });
    assert.equal(decoded.infiniteScroll, 'off');
    assert.equal(decoded.libraryBrowse, 'off');

    assert.equal(await f.Prefs.save({ infiniteScroll: 'off', libraryBrowse: 'off' }), true);
    const saved = JSON.parse(f.requests.filter(r => r.route === 'save').at(-1).options.data).CustomPrefs;
    assert.equal(saved.infiniteScroll, 'off');
    assert.equal(saved.libraryBrowse, 'off');
    assert.equal(f.Prefs.infiniteScrollOn(), false);
    assert.equal(f.Prefs.libraryBrowseOn(), false);

    assert.equal(await f.Prefs.save({ infiniteScroll: 'on' }), true);
    assert.equal(f.Prefs.infiniteScrollOn(), true);
    assert.equal(f.Prefs.libraryBrowseOn(), false);
});

test('F-16 Customize Libraries section exposes Velvetfin libraries and Infinite scroll switches and saves them', async t => {
    const f = await runtime(t, { home: true, clock: false });
    await f.Customize.show();
    const root = panel(f);
    const libSwitch = switchByName(root, 'Velvetfin libraries');
    const scrollSwitch = switchByName(root, 'Infinite scroll');
    assert(libSwitch, 'Velvetfin libraries switch must exist');
    assert(scrollSwitch, 'Infinite scroll switch must exist');
    assert.equal(libSwitch.getAttribute('aria-checked'), 'true');
    assert.equal(scrollSwitch.getAttribute('aria-checked'), 'true');

    libSwitch.click();
    scrollSwitch.click();
    assert.equal(libSwitch.getAttribute('aria-checked'), 'false');
    assert.equal(scrollSwitch.getAttribute('aria-checked'), 'false');
    libSwitch.click();
    libSwitch.click();
    scrollSwitch.click();
    scrollSwitch.click();

    root.querySelector('.mqx-done').click();
    await f.flush();
    assert.equal(f.Prefs.libraryBrowseOn(), false);
    assert.equal(f.Prefs.infiniteScrollOn(), false);
});

test('F-16 Customize keeps Velvetfin libraries and Infinite scroll available even when Home is disabled or no feed views exist', async t => {
    const f = await runtime(t, {
        home: false,
        config: { theme: true },
        clock: false,
        response: route => route === 'UserViews' ? { Items: [] } : undefined
    });
    await f.Customize.show();
    const root = panel(f);
    const libSwitch = switchByName(root, 'Velvetfin libraries');
    const scrollSwitch = switchByName(root, 'Infinite scroll');
    assert(libSwitch && scrollSwitch);
    const summary = () => root.querySelector('button[aria-controls="mqx-sec-libraries"]')?.textContent || '';
    assert(summary().includes('Velvetfin libraries · Infinite scroll'));
    libSwitch.click();
    scrollSwitch.click();
    assert(summary().includes('Classic libraries · Pages'));
    root.querySelector('.mqx-done').click();
    await f.flush();
    assert.equal(f.Prefs.libraryBrowseOn(), false);
    assert.equal(f.Prefs.infiniteScrollOn(), false);
});

test('F-16 cached preference records without a values map fall back cleanly to defaults', async t => {
    const f = await runtime(t, {
        home: false,
        beforeRun: w => {
            w.localStorage.setItem('velvetfin:prefs:server:server:viewer', JSON.stringify({
                version: 1, serverId: 'server', userId: 'viewer'
            }));
        },
        response: route => {
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: {} };
        }
    });
    await f.flush();
    assert.equal(f.Prefs.infiniteScrollOn(), true);
    assert.equal(f.Prefs.libraryBrowseOn(), true);
    assert.equal(f.Prefs.values.cardTitles, 'browse');
});

test('F-16 cardTitles defaults to browse, validates off/browse/all, and round-trips via Prefs and localStorage', async t => {
    const f = await runtime(t, {
        home: true,
        response: route => {
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { home: 'on', cardTitles: 'bogus' } };
        }
    });
    assert.equal(f.Prefs.blank().cardTitles, 'browse');
    assert.equal(f.Prefs.sanitize({ cardTitles: 'off' }).cardTitles, 'off');
    assert.equal(f.Prefs.sanitize({ cardTitles: 'browse' }).cardTitles, 'browse');
    assert.equal(f.Prefs.sanitize({ cardTitles: 'all' }).cardTitles, 'all');
    assert.equal(f.Prefs.sanitize({ cardTitles: 'nope' }).cardTitles, 'browse');
    assert.equal(f.Prefs.decode({ CustomPrefs: { cardTitles: 'all' } }).cardTitles, 'all');
    assert.equal(f.Prefs.decode({ CustomPrefs: { cardTitles: 'invalid' } }).cardTitles, 'browse');

    await f.flush();
    assert.equal(f.Prefs.values.cardTitles, 'browse', 'invalid server cardTitles falls back to browse');
    assert.equal(await f.Prefs.save({ cardTitles: 'all' }), true);
    const saved = JSON.parse(f.requests.filter(r => r.route === 'save').at(-1).options.data).CustomPrefs;
    assert.equal(saved.cardTitles, 'all');
    const cached = JSON.parse(f.w.localStorage.getItem('velvetfin:prefs:server:server:viewer'));
    assert.equal(cached.values.cardTitles, 'all');
});

test('F-16 default browse cardTitles renders clickable Title and Year captions on Browse and Library cards, keeps preview hover artwork-only, and freezes Browse on click', async t => {
    const sampleItems = [
        { Id: 'mov-year', Name: 'Solaris', Type: 'Movie', MediaType: 'Video', ProductionYear: 1972, ImageTags: { Primary: 'p1' }, UserData: {} },
        { Id: 'mov-prem', Name: 'Aftersun', Type: 'Movie', MediaType: 'Video', PremiereDate: '2022-10-21T00:00:00.000Z', ImageTags: { Primary: 'p2' }, UserData: {} },
        { Id: 'mov-none', Name: 'Untitled Short', Type: 'Movie', MediaType: 'Video', ImageTags: { Primary: 'p3' }, UserData: {} },
        { Id: 'ser-ended', Name: 'Dark', Type: 'Series', MediaType: 'Video', ProductionYear: 2017, EndDate: '2020-06-27T00:00:00.000Z', ImageTags: { Primary: 'p4' }, UserData: {} },
        { Id: 'ser-same', Name: 'Shogun', Type: 'Series', MediaType: 'Video', ProductionYear: 2024, EndDate: '2024-04-23T00:00:00.000Z', ImageTags: { Primary: 'p5' }, UserData: {} },
        { Id: 'ep-one', Name: 'The Beginning', SeriesName: 'Dark', Type: 'Episode', MediaType: 'Video', ParentIndexNumber: 1, IndexNumber: 2, ImageTags: { Primary: 'p6' }, UserData: {} }
    ];
    const f = await runtime(t, {
        home: true,
        autoIntersect: true,
        response: (route, query) => {
            if (route === 'UserViews') return { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] };
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { home: 'on' } };
            if (route === 'Items') {
                const start = Number(query.get('StartIndex') || 0);
                return { Items: start === 0 ? sampleItems : [], TotalRecordCount: sampleItems.length };
            }
        }
    });
    await f.flush();

    // Home rows keep poster/landscape artwork-only under default 'browse' mode (except Continue Watching).
    const homeCards = f.cardsFor(sampleItems.slice(0, 2), 'poster');
    for (const card of homeCards) assert.equal(card.querySelector('.mqh-meta-line'), null, 'Home poster cards omit captions in browse mode');
    const continueCard = f.cardsFor([{ ...sampleItems[0], RunTimeTicks: 36000000000, UserData: { PlaybackPositionTicks: 9000000000, PlayedPercentage: 25 } }], 'continue')[0];
    const continueMeta = continueCard.querySelector('.mqh-meta-line');
    assert(continueMeta && continueMeta.tagName === 'BUTTON' && continueMeta.classList.contains('itemAction'));
    assert.equal(continueMeta.getAttribute('data-action'), 'link');

    // Open Browse See all grid.
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);
    f.Pop.attach(f.Home.root);
    f.Browse.open('latestMovies');
    await f.flush();

    const cards = Array.from(f.Browse.node.querySelectorAll('.mqh-grid > .mqh-card[data-id]'));
    assert.equal(cards.length, sampleItems.length);
    const captionFor = id => {
        const card = cards.find(c => c.getAttribute('data-id') === id);
        assert(card, `Missing card ${id}`);
        assert(card.querySelector('button').classList.contains('mqh-hit'), 'artwork hit button stays first');
        const meta = card.querySelector('.mqh-meta-line');
        assert(meta, `Expected caption on ${id}`);
        assert.equal(meta.tagName, 'BUTTON');
        assert.equal(meta.getAttribute('type'), 'button');
        assert.equal(meta.classList.contains('itemAction'), true);
        assert.equal(meta.getAttribute('data-action'), 'link');
        assert.equal(meta.getAttribute('tabindex'), '-1');
        return {
            title: meta.querySelector('strong')?.textContent ?? null,
            sub: meta.querySelector('span')?.textContent ?? null,
            meta,
            card
        };
    };

    assert.deepEqual(['Solaris', '1972'], [captionFor('mov-year').title, captionFor('mov-year').sub]);
    assert.deepEqual(['Aftersun', '2022'], [captionFor('mov-prem').title, captionFor('mov-prem').sub]);
    assert.deepEqual(['Untitled Short', null], [captionFor('mov-none').title, captionFor('mov-none').sub]);
    assert.deepEqual(['Dark', '2017–2020'], [captionFor('ser-ended').title, captionFor('ser-ended').sub]);
    assert.deepEqual(['Shogun', '2024'], [captionFor('ser-same').title, captionFor('ser-same').sub]);
    assert.deepEqual(['Dark', 'S1 · E2 · The Beginning'], [captionFor('ep-one').title, captionFor('ep-one').sub]);

    // Hover/touch on caption does not trigger preview; click freezes Browse for navigation.
    const { meta } = captionFor('mov-year');
    assert.equal(f.Pop.hoverCardFor(meta), null);
    assert.equal(f.Pop.touchArtworkFor(meta), null);
    assert.equal(f.Browse.frozen, false);
    meta.click();
    assert.equal(f.Browse.frozen, true);

    // Built-in #/movies Library Browse also renders clickable captions.
    f.Browse.close({ fromUrl: true });
    f.document.querySelector('#indexPage')?.classList.add('hide');
    const page = f.el('div', { id: 'moviesPage', class: 'page libraryPage' },
        f.el('div', { class: 'pageTabContent is-active', 'data-index': '0' }, f.el('div', { class: 'itemsContainer' })));
    f.document.body.append(page);
    f.w.history.replaceState({}, '', '/web/index.html#/movies?topParentId=movies&collectionType=movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();
    const libCards = page.querySelectorAll('.mqh-library-root .mqh-grid > .mqh-card[data-id]');
    assert.equal(libCards.length, sampleItems.length);
    assert.equal(libCards[0].querySelector('.mqh-meta-line strong')?.textContent, 'Solaris');
    assert.equal(libCards[0].querySelector('.mqh-meta-line span')?.textContent, '1972');
});

test('F-16 Customize Card titles setting updates open Library grids in place without refetching Items and toggles Home captions on Everywhere', async t => {
    const sampleItems = [
        { Id: 'mov-1', Name: 'Arrival', Type: 'Movie', MediaType: 'Video', ProductionYear: 2016, ImageTags: { Primary: 'p1' }, UserData: {} }
    ];
    let itemReads = 0;
    const f = await runtime(t, {
        home: true,
        autoIntersect: true,
        clock: false,
        response: route => {
            if (route === 'UserViews') return { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] };
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { home: 'on' } };
            if (route === 'Items') {
                itemReads++;
                return { Items: sampleItems, TotalRecordCount: 1 };
            }
        }
    });
    f.document.querySelector('#indexPage')?.classList.add('hide');
    const page = f.el('div', { id: 'moviesPage', class: 'page libraryPage' },
        f.el('div', { class: 'pageTabContent is-active', 'data-index': '0' }, f.el('div', { class: 'itemsContainer' })));
    f.document.body.append(page);
    f.w.history.replaceState({}, '', '/web/index.html#/movies?topParentId=movies&collectionType=movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();

    assert.equal(page.querySelector('.mqh-library-root .mqh-meta-line strong')?.textContent, 'Arrival');
    const readsBeforeCustomize = itemReads;

    await f.Customize.show();
    const segButtons = () => Array.from(panel(f).querySelectorAll('[role="radiogroup"][aria-label="Card titles"] button'));
    const findOption = label => segButtons().find(btn => btn.textContent.trim() === label);
    assert.equal(findOption('Libraries & Browse')?.getAttribute('aria-checked'), 'true');

    findOption('Off').click();
    panel(f).querySelector('.mqx-done').click();
    await f.flush();

    assert.equal(f.Prefs.values.cardTitles, 'off');
    assert.equal(itemReads, readsBeforeCustomize, 'toggling cardTitles rebuilds open library grid without refetching Items');
    assert.equal(page.querySelector('.mqh-library-root .mqh-grid .mqh-meta-line'), null, 'Off removes captions from Library cards');
    assert(f.cardsFor(sampleItems, 'continue')[0].querySelector('.mqh-meta-line'), 'Continue Watching keeps its caption even when Off');

    await f.Customize.show();
    findOption('Everywhere').click();
    panel(f).querySelector('.mqx-done').click();
    await f.flush();

    assert.equal(f.Prefs.values.cardTitles, 'all');
    assert.equal(itemReads, readsBeforeCustomize, 'switching to Everywhere rebuilds open library grid without refetching Items');
    assert.equal(page.querySelector('.mqh-library-root .mqh-meta-line strong')?.textContent, 'Arrival');
    assert.equal(f.cardsFor(sampleItems, 'poster')[0].querySelector('.mqh-meta-line span')?.textContent, '2016', 'Everywhere adds captions to Home cards');
    assert.equal(f.buildLibraryCard({ Id: 'lib-1', Name: 'Movies', Type: 'CollectionFolder', ImageTags: { Primary: 't1' } }).querySelector('.mqh-meta-line'), null, 'Your Libraries cards remain image-only');
});

test('P-1 cardBadges defaults to on, validates on/off, toggles html.mqh-badges-off, and clears on sign-out', async t => {
    const f = await runtime(t, {
        home: true,
        response: route => route === 'DisplayPreferences/velvetfin' ? { CustomPrefs: { home: 'on', cardBadges: 'invalid' } } : undefined
    });
    assert.equal(f.Prefs.blank().cardBadges, 'on');
    assert.equal(f.Prefs.sanitize({ cardBadges: 'off' }).cardBadges, 'off');
    assert.equal(f.Prefs.sanitize({ cardBadges: 'on' }).cardBadges, 'on');
    assert.equal(f.Prefs.sanitize({ cardBadges: 'bogus' }).cardBadges, 'on');
    assert.equal(f.Prefs.decode({ CustomPrefs: { cardBadges: 'off' } }).cardBadges, 'off');
    assert.equal(f.Prefs.values.cardBadges, 'on', 'invalid server cardBadges falls back to on');
    assert.equal(f.document.documentElement.classList.contains('mqh-badges-off'), false);

    assert.equal(await f.Prefs.save({ cardBadges: 'off' }), true);
    const saved = JSON.parse(f.requests.filter(r => r.route === 'save').at(-1).options.data).CustomPrefs;
    assert.equal(saved.cardBadges, 'off');
    assert.equal(f.Prefs.values.cardBadges, 'off');
    assert.equal(f.document.documentElement.classList.contains('mqh-badges-off'), true);

    const localRaw = f.w.localStorage.getItem(f.Prefs.localKey());
    assert.equal(JSON.parse(localRaw).values.cardBadges, 'off');

    f.setUser(null);
    await f.Prefs.load();
    assert.equal(f.document.documentElement.classList.contains('mqh-badges-off'), false);
});

test('P-1 cards show watched checkmarks, unwatched Series/Season counts, live preview sync, and Customize Watched badges switch', async t => {
    let itemReads = 0;
    const movie = { Id: 'mov-badge', Name: 'Matrix', Type: 'Movie', MediaType: 'Video', ImageTags: { Primary: 'p1' }, UserData: { Played: false } };
    const watchedMovie = { Id: 'mov-done', Name: 'Alien', Type: 'Movie', MediaType: 'Video', ImageTags: { Primary: 'p2' }, UserData: { Played: true } };
    const unwatchedSeries = { Id: 'ser-count', Name: 'Andor', Type: 'Series', MediaType: 'Video', ImageTags: { Primary: 'p3' }, UserData: { Played: false, UnplayedItemCount: 7 } };
    const unwatchedSeason = { Id: 'sea-count', Name: 'Season 1', Type: 'Season', MediaType: 'Video', ImageTags: { Primary: 'p4' }, UserData: { Played: false, UnplayedItemCount: 3 } };
    const watchedSeries = { Id: 'ser-done', Name: 'Chernobyl', Type: 'Series', MediaType: 'Video', ImageTags: { Primary: 'p5' }, UserData: { Played: true, UnplayedItemCount: 0 } };
    const bareUnknown = { Id: 'unk-1', Name: 'Unknown State', Type: 'Movie', MediaType: 'Video', ImageTags: { Primary: 'p6' } };

    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        clock: false,
        response: route => {
            if (route === 'UserViews') return { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] };
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { home: 'on' } };
            if (route === 'Items') {
                itemReads++;
                return { Items: [movie, watchedMovie], TotalRecordCount: 2 };
            }
        }
    });

    const watchedCard = f.cardsFor([watchedMovie], 'poster', { caption: true })[0];
    assert(watchedCard.querySelector('.mqh-card-badge.mqh-card-watched svg'), 'watched card renders checkmark badge');
    assert.equal(watchedCard.querySelector('.mqh-card-badge')?.getAttribute('aria-hidden'), 'true');
    assert.equal(watchedCard.querySelector('.mqh-card-count'), null);

    assert.equal(f.cardsFor([movie], 'poster')[0].querySelector('.mqh-card-badge'), null, 'unwatched movie renders no badge');
    const seriesCard = f.cardsFor([unwatchedSeries], 'poster')[0];
    assert.equal(seriesCard.querySelector('.mqh-card-badge.mqh-card-count')?.textContent, '7');
    assert.equal(seriesCard.querySelector('.mqh-card-badge.mqh-card-count')?.getAttribute('aria-hidden'), 'true');
    assert.equal(f.cardsFor([unwatchedSeason], 'poster')[0].querySelector('.mqh-card-count')?.textContent, '3');
    assert(f.cardsFor([watchedSeries], 'poster')[0].querySelector('.mqh-card-watched'), 'watched series shows checkmark instead of count');
    assert.equal(f.cardsFor([watchedSeries], 'poster')[0].querySelector('.mqh-card-count'), null);
    assert.equal(f.cardsFor([watchedMovie], 'continue')[0].querySelector('.mqh-card-badge'), null, 'continue card omits badge');
    assert.equal(f.buildCard(bareUnknown, 'poster').querySelector('.mqh-card-badge'), null, 'uncertain state omits badge');

    // Preview Watched toggle syncs connected cards live on Home/Browse
    const liveCard = f.cardsFor([movie], 'poster')[0];
    f.Home.root.append(liveCard);
    f.Pop.attach(f.Home.root);
    f.client.markPlayed = async () => ({ Played: true });
    f.client.markUnplayed = async () => ({ Played: false });
    const preview = f.Pop.show(liveCard, movie, false);
    assert(preview);
    preview.querySelector('.mqh-watched').click();
    await f.flush();
    assert(liveCard.querySelector('.mqh-card-badge.mqh-card-watched'), 'marking watched in preview adds checkmark badge to card');
    preview.querySelector('.mqh-watched').click();
    await f.flush();
    assert.equal(liveCard.querySelector('.mqh-card-badge'), null, 'marking unwatched in preview clears checkmark badge from card');
    f.Pop.close(true);

    // Customize > Libraries Watched badges toggle updates root class without refetching Items
    f.document.querySelector('#indexPage')?.classList.add('hide');
    const page = f.el('div', { id: 'moviesPage', class: 'page libraryPage' },
        f.el('div', { class: 'pageTabContent is-active', 'data-index': '0' }, f.el('div', { class: 'itemsContainer' })));
    f.document.body.append(page);
    f.w.history.replaceState({}, '', '/web/index.html#/movies?topParentId=movies&collectionType=movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();

    const readsBefore = itemReads;
    await f.Customize.show();
    const badgesSwitch = switchByName(panel(f), 'Watched badges');
    assert(badgesSwitch, 'Watched badges switch exists in Customize > Libraries');
    assert.equal(badgesSwitch.getAttribute('aria-checked'), 'true');
    badgesSwitch.click();
    assert.equal(badgesSwitch.getAttribute('aria-checked'), 'false');
    panel(f).querySelector('.mqx-done').click();
    await f.flush();

    assert.equal(f.Prefs.values.cardBadges, 'off');
    assert.equal(f.document.documentElement.classList.contains('mqh-badges-off'), true);
    assert.equal(itemReads, readsBefore, 'toggling Watched badges refetches zero Items');
});

test('U-03 artFit defaults to cover, validates cover/contain, toggles html.mqh-art-contain, and clears on sign-out', async t => {
    const f = await runtime(t, {
        home: true,
        response: route => route === 'DisplayPreferences/velvetfin' ? { CustomPrefs: { home: 'on', artFit: 'invalid' } } : undefined
    });
    assert.equal(f.Prefs.blank().artFit, 'cover');
    assert.equal(f.Prefs.sanitize({ artFit: 'contain' }).artFit, 'contain');
    assert.equal(f.Prefs.sanitize({ artFit: 'cover' }).artFit, 'cover');
    assert.equal(f.Prefs.sanitize({ artFit: 'bogus' }).artFit, 'cover');
    assert.equal(f.Prefs.decode({ CustomPrefs: { artFit: 'contain' } }).artFit, 'contain');
    assert.equal(f.Prefs.values.artFit, 'cover', 'invalid server artFit falls back to cover');
    assert.equal(f.document.documentElement.classList.contains('mqh-art-contain'), false);

    assert.equal(await f.Prefs.save({ artFit: 'contain' }), true);
    const saved = JSON.parse(f.requests.filter(r => r.route === 'save').at(-1).options.data).CustomPrefs;
    assert.equal(saved.artFit, 'contain');
    assert.equal(f.Prefs.values.artFit, 'contain');
    assert.equal(f.document.documentElement.classList.contains('mqh-art-contain'), true);

    const localRaw = f.w.localStorage.getItem(f.Prefs.localKey());
    assert.equal(JSON.parse(localRaw).values.artFit, 'contain');

    f.setUser(null);
    await f.Prefs.load();
    assert.equal(f.document.documentElement.classList.contains('mqh-art-contain'), false);
});

test('U-03 Customize Artwork fit toggle switches to Fit full without refetching Items and shipped CSS scopes contain', async t => {
    let itemReads = 0;
    const movie = { Id: 'mov-fit', Name: 'Heat', Type: 'Movie', MediaType: 'Video', ImageTags: { Primary: 'p1' }, UserData: { Played: false } };
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        clock: false,
        response: route => {
            if (route === 'UserViews') return { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] };
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { home: 'on' } };
            if (route === 'Items') {
                itemReads++;
                return { Items: [movie], TotalRecordCount: 1 };
            }
        }
    });
    f.document.querySelector('#indexPage')?.classList.add('hide');
    const page = f.el('div', { id: 'moviesPage', class: 'page libraryPage' },
        f.el('div', { class: 'pageTabContent is-active', 'data-index': '0' }, f.el('div', { class: 'itemsContainer' })));
    f.document.body.append(page);
    f.w.history.replaceState({}, '', '/web/index.html#/movies?topParentId=movies&collectionType=movies');
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();

    const readsBefore = itemReads;
    await f.Customize.show();
    const fitButtons = Array.from(panel(f).querySelectorAll('[role="radiogroup"][aria-label="Artwork fit"] button'));
    const option = label => fitButtons.find(button => button.textContent.trim() === label);
    assert(option('Fill frame') && option('Fit full'), 'Artwork fit segmented control exists in Customize > Libraries');
    assert.equal(option('Fill frame').getAttribute('aria-checked'), 'true');
    assert.equal(option('Fit full').getAttribute('aria-checked'), 'false');

    option('Fit full').click();
    assert.equal(option('Fit full').getAttribute('aria-checked'), 'true');
    panel(f).querySelector('.mqx-done').click();
    await f.flush();

    assert.equal(f.Prefs.values.artFit, 'contain');
    assert.equal(f.document.documentElement.classList.contains('mqh-art-contain'), true);
    assert.equal(itemReads, readsBefore, 'toggling Artwork fit refetches zero Items');

    const homeCss = fs.readFileSync(assetPath('home.css', __filename), 'utf8');
    const detailsCss = fs.readFileSync(assetPath('details.css', __filename), 'utf8');
    assert.doesNotMatch(homeCss, /(?:^|\})\s*\.mqh-art\s*>\s*\.mqh-img:not\(\.mqh-art-logo\)\s*\{[^}]*object-fit:\s*contain/);
    assert.match(homeCss, /html\.mqh-art-contain\)?\s*\.mqh-art\s*>\s*\.mqh-img:not\(\.mqh-art-logo\)\s*\{[^}]*object-fit:\s*contain/);
    assert.match(homeCss, /mqh-art-contain[\s\S]*?object-fit:\s*contain\s*!important/);
    assert.match(homeCss, /mqh-art-contain[\s\S]*?\.mqh-library-page[\s\S]*?background-size:\s*contain/);
    assert.match(detailsCss, /mq-look-on\.mqh-art-contain[\s\S]*?background-size:\s*contain/);
});
