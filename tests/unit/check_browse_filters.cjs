'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

async function openBrowse(t, key, extra = {}) {
    const f = await runtime(t, { home: true, autoIntersect: false, ...extra });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);
    f.Browse.open(key);
    await f.flush();
    return f;
}

const sortButtons = f => Array.from(f.Browse.node.querySelectorAll('.mqh-seg[aria-label="Sort"] button'));
const cardIds = f => Array.from(f.Browse.node.querySelectorAll('.mqh-grid > .mqh-card[data-id]'), c => c.dataset.id);
const filterButton = (f, label) => Array.from(f.Browse.node.querySelectorAll('.mqh-browse-filters button'))
    .find(btn => btn.textContent.trim().startsWith(label));

test('F-16 clicking an active sort pill toggles asc and desc order cleanly', async t => {
    const f = await openBrowse(t, 'latestMovies');
    const itemsRequests = () => f.requests.filter(r => r.route === 'Items' && r.query.SortBy);

    // latestMovies defaults to added -> Descending,Ascending
    const initial = itemsRequests().at(-1);
    assert.equal(initial.query.SortBy, 'DateCreated,SortName');
    assert.equal(initial.query.SortOrder, 'Descending,Ascending');

    const [newestBtn, topRatedBtn, , azBtn] = sortButtons(f);
    assert.equal(newestBtn.getAttribute('aria-checked'), 'true');
    assert.equal(newestBtn.dataset.order, 'desc');

    // Clicking active Newest flips to Ascending (oldest first)
    newestBtn.click();
    await f.flush();
    assert.equal(newestBtn.getAttribute('aria-checked'), 'true');
    assert.equal(newestBtn.dataset.order, 'asc');
    assert.equal(itemsRequests().at(-1).query.SortBy, 'DateCreated,SortName');
    assert.equal(itemsRequests().at(-1).query.SortOrder, 'Ascending,Ascending');

    // Clicking Top rated resets to its natural descending order
    topRatedBtn.click();
    await f.flush();
    assert.equal(topRatedBtn.getAttribute('aria-checked'), 'true');
    assert.equal(topRatedBtn.dataset.order, 'desc');
    assert.equal(itemsRequests().at(-1).query.SortBy, 'CommunityRating,SortName');
    assert.equal(itemsRequests().at(-1).query.SortOrder, 'Descending,Ascending');

    // Clicking A-Z starts ascending, clicking again flips to Z-A (Descending)
    azBtn.click();
    await f.flush();
    assert.equal(azBtn.dataset.order, 'asc');
    assert(azBtn.textContent.includes('A–Z'));
    assert.equal(itemsRequests().at(-1).query.SortBy, 'SortName');
    assert.equal(itemsRequests().at(-1).query.SortOrder, 'Ascending');

    azBtn.click();
    await f.flush();
    assert.equal(azBtn.dataset.order, 'desc');
    assert(azBtn.textContent.includes('Z–A'));
    assert.equal(itemsRequests().at(-1).query.SortOrder, 'Descending');
});

test('F-16 local window sorting honors asc/desc flip and does not flip relevance', async t => {
    const f = await runtime(t, { home: true, autoIntersect: false });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);
    f.Data.because = async () => [
        { Id: 'm1', Type: 'Movie', Name: 'Alpha', SortName: 'Alpha', CommunityRating: 7.0, PremiereDate: '2020-01-01', DateCreated: '2024-01-01', UserData: { Played: false, IsFavorite: true } },
        { Id: 'm2', Type: 'Movie', Name: 'Zeta', SortName: 'Zeta', CommunityRating: 9.0, PremiereDate: '2024-01-01', DateCreated: '2025-01-01', UserData: { Played: true, IsFavorite: false } }
    ];
    f.Browse.open('because');
    await f.flush();

    const [forYouBtn, ratingBtn, azBtn] = sortButtons(f);
    assert.equal(forYouBtn.getAttribute('aria-checked'), 'true');
    assert.deepEqual(cardIds(f), ['m1', 'm2']);
    forYouBtn.click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['m1', 'm2'], 'relevance order does not flip');

    ratingBtn.click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['m2', 'm1']);
    ratingBtn.click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['m1', 'm2']);

    azBtn.click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['m1', 'm2']);
    azBtn.click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['m2', 'm1']);
});

test('F-16 separated filter buttons build server queries, support mutual exclusion, facets, A-Z, and Clear', async t => {
    let filterCalls = 0;
    const f = await openBrowse(t, 'latestMovies', {
        response: route => {
            if (route === 'Items/Filters') {
                filterCalls++;
                return { Genres: [{ Name: 'Sci-Fi', Id: 'g-scifi' }, 'Comedy'], OfficialRatings: ['PG-13', 'R'], Years: [2024, 1995] };
            }
        }
    });
    assert(filterCalls >= 1, 'reads Items/Filters for available facets');

    const unplayedBtn = filterButton(f, 'Unplayed');
    const playedBtn = filterButton(f, 'Played');
    const favBtn = filterButton(f, 'Favorites');
    const genreBtn = filterButton(f, 'Genre');
    const yearBtn = filterButton(f, 'Year');
    const ratingBtn = filterButton(f, 'Rating');
    const letterBtn = filterButton(f, 'A–Z');
    const clearBtn = filterButton(f, 'Clear');
    assert(unplayedBtn && playedBtn && favBtn && genreBtn && yearBtn && ratingBtn && letterBtn && clearBtn);
    assert.equal(clearBtn.hidden, true);

    const lastQuery = () => f.requests.filter(r => r.route === 'Items' && r.query.SortBy).at(-1).query;

    // 1. Toggle Unplayed, then switch to Played (mutually exclusive)
    unplayedBtn.click();
    await f.flush();
    assert.equal(unplayedBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(playedBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(lastQuery().Filters, 'IsUnplayed');
    assert.equal(clearBtn.hidden, false);

    playedBtn.click();
    await f.flush();
    assert.equal(unplayedBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(playedBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(lastQuery().Filters, 'IsPlayed');

    // 2. Toggle Favorites alongside Played
    favBtn.click();
    await f.flush();
    assert.equal(lastQuery().Filters, 'IsPlayed,IsFavorite');

    // 3. Genre popover & Escape close
    genreBtn.click();
    const genrePop = f.Browse.node.querySelector('.mqh-filter-popover:not([hidden])');
    assert(genrePop, 'Genre popover opens');
    f.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(genrePop.hidden, true, 'Escape closes popover');

    genreBtn.click();
    const sciFi = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'Sci-Fi');
    assert(sciFi);
    sciFi.click();
    await f.flush();
    assert.equal(lastQuery().Genres, 'Sci-Fi');
    assert(genreBtn.textContent.includes('Sci-Fi'));

    // 4. Year decade + classic
    yearBtn.click();
    const decadeBtn = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === '1990s');
    assert(decadeBtn);
    decadeBtn.click();
    await f.flush();
    assert.equal(lastQuery().Years, '1990,1991,1992,1993,1994,1995,1996,1997,1998,1999');

    yearBtn.click();
    const classicBtn = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'Before 1980');
    assert(classicBtn);
    classicBtn.click();
    await f.flush();
    assert.equal(lastQuery().MaxPremiereDate, '1979-12-31');

    // 5. Rating
    ratingBtn.click();
    const pg13 = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'PG-13');
    assert(pg13);
    pg13.click();
    await f.flush();
    assert.equal(lastQuery().OfficialRatings, 'PG-13');

    // 6. Letter A-Z and '#'
    letterBtn.click();
    const hashBtn = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === '#');
    assert(hashBtn);
    hashBtn.click();
    await f.flush();
    assert.equal(lastQuery().NameLessThan, 'A');

    letterBtn.click();
    const sBtn = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'S');
    sBtn.click();
    await f.flush();
    assert.equal(lastQuery().NameStartsWith, 'S');
    assert.equal(lastQuery().NameLessThan, undefined);

    // 7. Clear resets all filters
    clearBtn.click();
    await f.flush();
    assert.equal(clearBtn.hidden, true);
    assert.equal(lastQuery().Filters, undefined);
    assert.equal(lastQuery().Genres, undefined);
    assert.equal(lastQuery().OfficialRatings, undefined);
    assert.equal(lastQuery().NameStartsWith, undefined);
});

test('F-16 fixedFilters hides redundant pills and local window feeds filter cleanly', async t => {
    const f = await openBrowse(t, 'mylist');
    assert.equal(filterButton(f, 'Favorites'), undefined, 'mylist omits redundant Favorites filter');
    assert(filterButton(f, 'Unplayed'));

    f.Data.recent = async () => [
        { Id: 'r1', Type: 'Movie', Name: 'Alpha', SortName: 'Alpha', ProductionYear: 1995, Genres: ['Drama'], OfficialRating: 'PG', UserData: { Played: false, IsFavorite: true } },
        { Id: 'r2', Type: 'Movie', Name: 'Beta', SortName: 'Beta', ProductionYear: 2024, Genres: ['Comedy'], OfficialRating: 'R', UserData: { Played: true, IsFavorite: false } }
    ];
    f.Browse.open('recent', { fresh: true });
    await f.flush();
    assert.deepEqual(cardIds(f).sort(), ['r1', 'r2']);
    filterButton(f, 'Unplayed').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['r1']);
    filterButton(f, 'Genre').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'Comedy')?.click();
    await f.flush();
    assert.deepEqual(cardIds(f), []);
    filterButton(f, 'Clear').click();
    await f.flush();
    assert.deepEqual(cardIds(f).sort(), ['r1', 'r2']);
});

test('F-16 Items/Filters errors degrade gracefully without breaking Browse', async t => {
    const f = await openBrowse(t, 'latestMovies', {
        response: route => {
            if (route === 'Items/Filters') throw new Error('offline');
        }
    });
    assert(f.Browse.isOpen());
    assert(cardIds(f).length > 0);
    assert.equal(filterButton(f, 'Rating').hidden, true);
});

test('F-16 local window ascending sorts, persisted filters, exact year, and popover dismissal work cleanly', async t => {
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        response: route => {
            if (route === 'Items/Filters') return { Genres: ['Drama'], OfficialRatings: ['PG'], Years: [2024] };
        }
    });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);

    // 1. Pre-existing query.Filters and exact 4-digit year merge cleanly; persisted filter outside facets is preserved
    f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:latestMovies', JSON.stringify({
        sort: 'premiere', order: 'asc',
        filters: { played: 'unplayed', favorite: false, genre: 'Cult', year: '2024', rating: 'NR', letter: 'A' }
    }));
    f.Browse.open('latestMovies');
    await f.flush();
    const firstQuery = f.requests.filter(r => r.route === 'Items' && r.query.SortBy).at(-1).query;
    assert.equal(firstQuery.Filters, 'IsUnplayed');
    assert.equal(firstQuery.Years, '2024');
    assert.equal(firstQuery.Genres, 'Cult');
    assert.equal(firstQuery.OfficialRatings, 'NR');
    assert.equal(firstQuery.NameStartsWith, 'A');
    f.Browse.def.source.query.Filters = 'IsFolder, IsUnplayed';
    assert.equal(f.Browse.params().Filters, 'IsFolder,IsUnplayed');
    // Calling Genre & Rating popovers keeps pre-selected missing facets unshifted
    filterButton(f, 'Genre: Cult').click();
    assert(Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).some(b => b.textContent.trim() === 'Cult'));
    filterButton(f, 'Genre: Cult').click(); // clicking active menu trigger toggles closed
    assert.equal(f.Browse.node.querySelector('.mqh-filter-popover').hidden, true);
    filterButton(f, 'Rating: NR').click();
    assert(Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).some(b => b.textContent.trim() === 'NR'));
    // Pointerdown inside popover keeps it open; outside closes it
    f.Browse.node.querySelector('.mqh-filter-popover').dispatchEvent(new f.w.Event('pointerdown', { bubbles: true }));
    assert.equal(f.Browse.node.querySelector('.mqh-filter-popover').hidden, false);
    f.document.body.dispatchEvent(new f.w.Event('pointerdown', { bubbles: true }));
    assert.equal(f.Browse.node.querySelector('.mqh-filter-popover').hidden, true);

    // 2. Malformed persisted filters fall back safely
    f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:recent', JSON.stringify({ filters: ['bad'] }));
    f.Data.recent = async () => [
        { Id: 'old', Type: 'Movie', Name: '1970 Classic', SortName: '1970 Classic', PremiereDate: '1970-01-01', DateCreated: '2020-01-01', DatePlayed: '2022-01-01', ProductionYear: 1970, Genres: ['Classic'], OfficialRating: 'PG', CommunityRating: 6, UserData: { Played: true, IsFavorite: true, LastPlayedDate: '2022-01-01' } },
        { Id: 'mid', Type: 'Movie', Name: 'Beta 1995', SortName: 'Beta 1995', PremiereDate: '1995-05-01', DateCreated: '2023-01-01', DatePlayed: '2024-01-01', Genres: ['Drama'], OfficialRating: 'R', CommunityRating: 8, UserData: { Played: true, IsFavorite: false, LastPlayedDate: '2024-01-01' } },
        { Id: 'new', Type: 'Movie', Name: 'Alpha 2024', SortName: 'Alpha 2024', PremiereDate: '2024-06-01', DateCreated: '2025-01-01', ProductionYear: 2024, Genres: ['Drama'], OfficialRating: 'PG-13', CommunityRating: 9, UserData: { Played: false, IsFavorite: true } },
        { Id: 'noyear', Type: 'Movie', Name: '', SortName: '', UserData: { Played: true, IsFavorite: false } }
    ];
    f.Browse.open('recent', { fresh: true });
    await f.flush();
    assert.equal(cardIds(f).length, 4);

    // Ascending sorts on premiere, added, played (last watched) in window feeds
    const buttons = sortButtons(f);
    const premiereBtn = buttons.find(b => b.dataset.sort === 'premiere');
    premiereBtn.click(); // recent starts in premiere desc, first click toggles asc
    await f.flush();
    assert.equal(cardIds(f)[0], 'old');

    f.Browse.change({ sort: 'added', order: 'asc' });
    await f.flush();
    assert.equal(cardIds(f)[0], 'old');
    assert.equal(cardIds(f).at(-1), 'noyear');

    f.Browse.change({ sort: 'played', order: 'asc' });
    await f.flush();
    assert.equal(cardIds(f).length, 4);

    // Local filters: Played, Favorites, Year (1990s, Before 1980, 2024), Rating, Letter (#, All letters)
    filterButton(f, 'Played').click();
    await f.flush();
    assert(!cardIds(f).includes('new'));

    filterButton(f, 'Favorites').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['old']);

    filterButton(f, 'Year').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'Before 1980').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['old']);

    filterButton(f, 'Year: Before 1980').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === '1990s').click();
    await f.flush();
    assert.deepEqual(cardIds(f), []);

    filterButton(f, 'Clear').click();
    await f.flush();
    filterButton(f, 'Year').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === '2024').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['new']);

    filterButton(f, 'Rating').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'PG-13').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['new']);

    filterButton(f, 'Clear').click();
    await f.flush();
    filterButton(f, 'A–Z').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === '#').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['old']);

    filterButton(f, 'Letter: #').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'All letters').click();
    await f.flush();
    assert.equal(cardIds(f).length, 4);
});

test('F-16 covers unknown feeds, filter toggle-offs, missing item fields, mixed /Items/Filters facets, and detached click guards', async t => {
    let returnMixedFacets = true;
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        response: route => {
            if (route === 'Items/Filters' && returnMixedFacets) {
                return { Genres: ['Drama', { Name: 'Sci-Fi' }, '', null], OfficialRatings: ['PG-13', 'R'], Years: [2024, 'bad'] };
            }
        }
    });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);

    // 1. Unknown feed resolution returns null cleanly
    assert.equal(f.BROWSE.resolve('unknown:none'), null);

    // 2. Server /Items/Filters accepts { Name } + strings; Escape vs Enter & pointerdown while closed
    f.Browse.open('latestMovies');
    await f.flush();
    filterButton(f, 'Genre').click();
    const genreOpts = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).map(b => b.textContent.trim());
    assert(genreOpts.includes('Sci-Fi') && genreOpts.includes('Drama'));
    // Keydown non-Escape keeps menu open; Escape closes it
    f.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.equal(f.Browse.node.querySelector('.mqh-filter-popover').hidden, false);
    f.document.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(f.Browse.node.querySelector('.mqh-filter-popover').hidden, true);
    // Pointerdown while closed is a safe no-op
    f.document.body.dispatchEvent(new f.w.Event('pointerdown', { bubbles: true }));
    assert.equal(f.Browse.node.querySelector('.mqh-filter-popover').hidden, true);

    // 3. Mixed feed: clicking already-checked Type radio does nothing
    f.Browse.open('genre:Drama');
    await f.flush();
    const mixedTypeBtn = f.Browse.node.querySelector('.mqh-seg[aria-label="Show"] button[aria-checked="true"]');
    assert(mixedTypeBtn);
    mixedTypeBtn.click();
    await f.flush();

    // Toggle-offs: Unplayed -> Unplayed (off), Played -> Played (off), Favorites -> Favorites (off)
    filterButton(f, 'Unplayed').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.played, 'unplayed');
    filterButton(f, 'Unplayed').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.played, '');

    filterButton(f, 'Played').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.played, 'played');
    filterButton(f, 'Played').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.played, '');

    filterButton(f, 'Favorites').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.favorite, true);
    filterButton(f, 'Favorites').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.favorite, false);

    // Letter A: pick A, reopen A–Z (highlighted selected option), click A again to clear
    filterButton(f, 'A–Z').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'A').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.letter, 'A');
    filterButton(f, 'Letter: A').click();
    const letterA = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'A');
    assert.equal(letterA.getAttribute('aria-selected'), 'true');
    letterA.click();
    await f.flush();
    assert.equal(f.Browse.state.filters.letter, '');

    // sanitizeFilters handles boolean favorite, bogus played, non-strings, invalid letters, and valid '#'
    f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:latestShows', JSON.stringify({
        filters: { played: 'bogus', favorite: true, genre: 12, year: null, rating: null, letter: '1' }
    }));
    f.Browse.open('latestShows');
    await f.flush();
    assert.deepEqual({ ...f.Browse.state.filters }, { played: '', favorite: true, genre: '', year: '', rating: '', letter: '', query: '' });
    f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:mylist', JSON.stringify({
        filters: { played: '', favorite: false, genre: '', year: '', rating: '', letter: '#' }
    }));
    f.Browse.open('mylist');
    await f.flush();
    assert.equal(f.Browse.state.filters.letter, '#');

    // Window feed edge cases: two untitled/unrated/undated items, zero year, decade upper/lower bounds, '#' vs letters
    f.Data.recent = async () => [
        { Id: 'blank', Type: '', PremiereDate: '0000', ProductionYear: 0, Genres: ['Action', '', 42], OfficialRating: 'PG', UserData: { Played: false } },
        { Id: 'blank2', Type: '', PremiereDate: 'bad', UserData: { Played: false } },
        { Id: 'num', Type: 'Movie', Name: '300', SortName: '300', PremiereDate: '2024-03-01', ProductionYear: 2024, CommunityRating: 8, UserData: { Played: false } },
        { Id: 'later', Type: 'Movie', Name: 'Zeta', SortName: 'Zeta', PremiereDate: '2031-01-01', ProductionYear: 2031, OfficialRating: 'R', CommunityRating: 7, UserData: { Played: false } }
    ];
    f.Browse.open('recent', { fresh: true });
    await f.flush();
    f.Browse.change({ sort: 'added', order: 'asc' });
    await f.flush();
    f.Browse.change({ sort: 'rating', order: 'asc' });
    await f.flush();
    assert.equal(cardIds(f)[0], 'blank');
    f.Browse.change({ sort: 'rating', order: 'desc' });
    await f.flush();
    assert.equal(cardIds(f)[0], 'num');

    f.Browse.change({ filters: { played: '', favorite: false, genre: '', year: '2020s', rating: 'R', letter: '' } });
    await f.flush();
    assert.deepEqual(cardIds(f), []);
    // Count label with done empty-Type pool ('blank', 'blank2')
    f.Browse.change({ filters: { played: '', favorite: false, genre: 'Action', year: '', rating: '', letter: '' } });
    await f.flush();
    assert.deepEqual(cardIds(f), ['blank']);
    f.Browse.change({ filters: { played: '', favorite: false, genre: '', year: '', rating: '', letter: '#' } });
    await f.flush();
    assert.deepEqual(cardIds(f), ['num']);
    f.Browse.change({ filters: { played: '', favorite: false, genre: '', year: '', rating: '', letter: 'Z' } });
    await f.flush();
    assert.deepEqual(cardIds(f), ['later']);

    // Captured sort and refresh buttons safely no-op after detach/signed-out, and favoriteChanged/playedChanged guard signed-out actor
    const capturedSortBtn = sortButtons(f)[0];
    const capturedRefreshBtn = f.Browse.node.querySelector('.mqh-refresh-action');
    f.Browse.detach();
    capturedSortBtn.click();
    capturedRefreshBtn.click();

    // Opening via URL with sort='played' matches inUrl && urlKey() === key in playedChanged
    f.w.history.replaceState({}, '', '/web/index.html#/home?mq=latestMovies');
    f.Browse.open('latestMovies', { fromUrl: true });
    await f.flush();
    f.Browse.change({ sort: 'played' });
    await f.flush();
    f.Browse.playedChanged(f.Data.scope());
    await f.flush();

    returnMixedFacets = false;
    const inactiveActor = f.Data.scope();
    f.setUser(null);
    f.Browse.favoriteChanged(inactiveActor, 'num', true);
    f.Browse.playedChanged(inactiveActor, 'num', true);
});

test('F-16 scopes /Items/Filters facets to visible libraries and scopes browse sessionStorage per actor', async t => {
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        response: (route, query) => {
            if (route === 'UserViews') {
                return {
                    Items: [
                        { Id: 'vis-1', Name: 'Main Movies', CollectionType: 'movies' },
                        { Id: 'vis-2', Name: 'Indie Movies', CollectionType: 'movies' },
                        { Id: 'hid-1', Name: 'Hidden Movies', CollectionType: 'movies' },
                        { Id: 'tv-1', Name: 'TV Shows', CollectionType: 'tvshows' }
                    ]
                };
            }
            if (route === 'DisplayPreferences/velvetfin') {
                return { CustomPrefs: { libsCustom: '1', libsHidden: 'hid-1' } };
            }
            if (route === 'Items/Filters') {
                const pid = query.get('parentId');
                if (!pid) return { Genres: ['LeakedSecret'], OfficialRatings: ['NC-17'], Years: [1969] };
                if (pid === 'vis-1') return { Genres: ['Action'], OfficialRatings: ['PG-13'], Years: [2024] };
                if (pid === 'vis-2') return { Genres: ['Indie', 'Action'], OfficialRatings: ['R'], Years: [2020] };
                if (pid === 'hid-1') return { Genres: ['AdultSecret'], OfficialRatings: ['X'], Years: [1971] };
            }
        }
    });
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);

    // 1. Opening Home See all with a hidden library must query Items/Filters only per visible parent library
    f.Browse.open('latestMovies');
    await f.flush();
    const facetCalls = f.requests.filter(r => r.route === 'Items/Filters');
    assert.deepEqual(facetCalls.map(r => r.query.parentId).sort(), ['vis-1', 'vis-2'],
        'Items/Filters must be queried strictly per visible movie library when a library is hidden');

    filterButton(f, 'Genre').click();
    const genreTexts = Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button'), b => b.textContent.trim());
    assert.deepEqual(genreTexts, ['All genres', 'Action', 'Indie'], 'hidden/unscoped genres must not leak into Genre menu');
    assert(!genreTexts.includes('LeakedSecret') && !genreTexts.includes('AdultSecret'));

    // User A filters by Indie + R
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'Indie').click();
    await f.flush();
    filterButton(f, 'Rating').click();
    Array.from(f.Browse.node.querySelectorAll('.mqh-filter-popover button')).find(b => b.textContent.trim() === 'R').click();
    await f.flush();
    assert.equal(f.Browse.state.filters.genre, 'Indie');
    assert.equal(f.Browse.state.filters.rating, 'R');
    assert.equal(f.w.sessionStorage.getItem('velvetfin:browse:latestMovies'), null,
        'unscoped sessionStorage key must not be written');
    assert.notEqual(f.w.sessionStorage.getItem('velvetfin:browse:server:viewer:latestMovies'), null,
        'actor-scoped browse sessionStorage key stores User A choices');

    // 2. User A signs out and User B signs in: User B must not inherit User A filters or facetCache
    f.Browse.close({ fromUrl: true });
    f.setUser(null);
    f.w.dispatchEvent(new f.w.Event('popstate'));
    await f.flush();
    f.setUser('user-b');
    f.w.dispatchEvent(new f.w.Event('popstate'));
    await f.flush();
    // Pre-seed User A's key directly as well to ensure even an uncleared User A entry is isolated by scope
    f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:latestMovies', JSON.stringify({
        filters: { played: '', favorite: false, genre: 'SecretA', year: '', rating: 'NC-17', letter: '' }
    }));
    f.Browse.open('latestMovies');
    await f.flush();
    assert.deepEqual({ ...f.Browse.state.filters }, { played: '', favorite: false, genre: '', year: '', rating: '', letter: '', query: '' },
        'User B must never inherit User A saved browse filters');
});

test('F-16 window feed filters use live UserState mutations rather than stale cached item.UserData', async t => {
    const f = await runtime(t, { home: true, autoIntersect: false });
    await f.Visibility.ready();
    const record = {
        ...f.movies[0],
        Id: 'svc1', Name: 'Netflix Movie', SortName: 'Netflix Movie', Type: 'Movie',
        Studios: [{ Name: 'Netflix' }], Tags: [],
        Genres: ['Drama'], OfficialRating: 'PG-13',
        UserData: { Played: false, IsFavorite: false }
    };
    const otherRecord = {
        ...f.movies[1],
        Id: 'svc2', Name: 'Other Movie', SortName: 'Other Movie', Type: 'Movie',
        Studios: [{ Name: 'Netflix' }], Tags: [],
        Genres: ['Drama'], OfficialRating: 'PG-13',
        UserData: { Played: false, IsFavorite: false }
    };
    f.Data.allServiceTitles = async capture => { f.Visibility.captureRevision(capture, f.Data.scope()); return [record, otherRecord]; };
    f.w.history.replaceState({}, '', '/web/index.html#/home');
    f.Home.root = f.el('div', { class: 'mqh-root' });
    f.document.body.append(f.Home.root);

    // Open service:netflix catalog feed first, then publish live UserState changes (Played=true, IsFavorite=true)
    f.Browse.open('service:netflix');
    await f.flush();
    assert.deepEqual(cardIds(f), ['svc1', 'svc2']);

    const write = f.UserState.begin(f.Data.scope(), 'event');
    f.UserState.publish('svc1', { Played: true, IsFavorite: true }, write);
    assert.equal(f.Browse.state.all[0].UserData.Played, false, 'cached catalog snapshot UserData remains unmutated');

    filterButton(f, 'Played').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['svc1'], 'Played filter on window feed reflects live UserState');

    filterButton(f, 'Clear').click();
    await f.flush();
    filterButton(f, 'Favorites').click();
    await f.flush();
    assert.deepEqual(cardIds(f), ['svc1'], 'Favorites filter on window feed reflects live UserState');
});

test('F-15 filter popover toggles end alignment when overflowing LTR or RTL viewport bounds', async t => {
    const f = await openBrowse(t, 'latestMovies');
    f.w.innerWidth = 390;
    let nextRect = { left: 250, right: 410, width: 160, height: 100 };
    const origRect = f.w.HTMLElement.prototype.getBoundingClientRect;
    f.w.HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.classList.contains('mqh-filter-popover')) return nextRect;
        return origRect.call(this);
    };

    filterButton(f, 'Genre').click();
    const pop = f.Browse.node.querySelector('.mqh-filter-popover');
    assert(pop, 'filter popover element is mounted');
    assert.equal(pop.classList.contains('mqh-filter-popover--end'), true, 'overflowing right in LTR adds --end');

    nextRect = { left: 20, right: 180, width: 160, height: 100 };
    filterButton(f, 'Rating').click();
    assert.equal(pop.classList.contains('mqh-filter-popover--end'), false, 'fitting popover clears --end');

    f.document.documentElement.setAttribute('dir', 'rtl');
    pop.style.direction = 'rtl';
    nextRect = { left: -10, right: 150, width: 160, height: 100 };
    filterButton(f, 'Year').click();
    assert.equal(pop.classList.contains('mqh-filter-popover--end'), true, 'overflowing left in RTL adds --end');

    filterButton(f, 'Year').click();
    assert.equal(pop.hidden, true);
    assert.equal(pop.classList.contains('mqh-filter-popover--end'), false, 'closing clears --end');
});

test('P-3 inline quick-filter debounces server SearchTerm queries, filters client window feeds, preserves input focus, and clears on Escape and Clear', async t => {
    const f = await openBrowse(t, 'latestMovies');
    const input = f.Browse.node.querySelector('.mqh-filter-input');
    assert(input, 'inline quick-filter input is mounted');
    assert.equal(input.getAttribute('type'), 'search');

    const countItems = () => f.requests.filter(r => r.route === 'Items' && r.query.SortBy).length;
    const beforeCount = countItems();
    input.focus();
    input.value = '  bat  ';
    input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    await f.advance(100);
    assert.equal(countItems(), beforeCount, 'does not query server before 220ms debounce expires');

    await f.advance(120);
    await f.flush();
    assert.equal(countItems(), beforeCount + 1, 'queries server once after 220ms debounce');
    assert.equal(f.requests.filter(r => r.route === 'Items' && r.query.SortBy).at(-1).query.SearchTerm, 'bat');
    assert.equal(f.document.activeElement, input, 'preserves focus in quick-filter input after painting');
    assert.equal(filterButton(f, 'Clear').hidden, false);

    // Enter flushes immediately without waiting for debounce
    input.value = 'dune';
    input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    input.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await f.flush();
    assert.equal(f.requests.filter(r => r.route === 'Items' && r.query.SortBy).at(-1).query.SearchTerm, 'dune');

    // Escape clears non-empty text immediately
    const esc = new f.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    input.dispatchEvent(esc);
    await f.flush();
    assert.equal(input.value, '');
    assert.equal(f.Browse.state.filters.query, '');
    assert.equal(f.requests.filter(r => r.route === 'Items' && r.query.SortBy).at(-1).query.SearchTerm, undefined);

    // Clear resets active quick-filter text too
    input.value = 'batman';
    input.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    await f.advance(220);
    await f.flush();
    assert.equal(f.Browse.state.filters.query, 'batman');
    filterButton(f, 'Clear').click();
    await f.flush();
    assert.equal(input.value, '');
    assert.equal(f.Browse.state.filters.query, '');

    // sanitizeFilters trims & caps at 120 chars and round-trips through actor-scoped sessionStorage
    f.Browse.close({ fromUrl: true });
    const longQuery = '  ' + 'x'.repeat(140) + '  ';
    f.w.sessionStorage.setItem('velvetfin:browse:server:viewer:latestMovies', JSON.stringify({
        filters: { played: '', favorite: false, genre: '', year: '', rating: '', letter: '', query: longQuery }
    }));
    f.Browse.open('latestMovies', { fresh: true });
    await f.flush();
    assert.equal(f.Browse.state.filters.query, 'x'.repeat(120));

    // Client window feed matches case-insensitively on Name, SeriesName, and SortName
    f.Data.recent = async () => [
        { Id: 'w1', Type: 'Movie', Name: 'The Batman', SortName: 'Batman', UserData: {} },
        { Id: 'w2', Type: 'Episode', Name: 'Pilot', SeriesName: 'Battlestar Galactica', SortName: 'Pilot', UserData: {} },
        { Id: 'w3', Type: 'Movie', Name: 'Matrix', SortName: 'Matrix', UserData: {} }
    ];
    f.Browse.open('recent');
    await f.flush();
    const wInput = f.Browse.node.querySelector('.mqh-filter-input');
    wInput.value = 'BAT';
    wInput.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    await f.advance(220);
    await f.flush();
    assert.deepEqual(cardIds(f), ['w1', 'w2']);
});
