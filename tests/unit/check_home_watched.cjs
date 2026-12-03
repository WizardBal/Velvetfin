'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const makeMovie = (id, extra = {}) => ({
    Id: id,
    Name: 'Movie ' + id,
    SortName: 'Movie ' + id,
    Type: 'Movie',
    MediaType: 'Video',
    ServerId: 'server',
    ProductionYear: 1995,
    CommunityRating: 8.5,
    PremiereDate: '2026-02-01T00:00:00Z',
    DateCreated: '2026-02-01T00:00:00Z',
    RunTimeTicks: 60000000000,
    Genres: ['Drama'],
    ImageTags: { Primary: 'poster', Thumb: 'thumb', Logo: 'logo' },
    BackdropImageTags: ['backdrop'],
    UserData: { Played: false, IsFavorite: false },
    ...extra
});

const makeShow = (id, service, played = false, extra = {}) => ({
    ...makeMovie(id, extra),
    Type: 'Series',
    Name: 'Show ' + id,
    SortName: 'Show ' + id,
    Studios: service ? [{ Name: service }] : [],
    ChildCount: 3,
    Status: 'Continuing',
    UserData: { Played: played, IsFavorite: false, UnplayedItemCount: played ? 0 : 3 },
    ...extra
});

function catalogFixture() {
    const recentMovies = [
        makeMovie('rec-mov-unwatched-1'),
        makeMovie('rec-mov-unwatched-2'),
        makeMovie('rec-mov-unwatched-3'),
        makeMovie('rec-mov-played-1', { UserData: { Played: true } })
    ];
    const recentEpisodes = [
        { Id: 'ep-unwatched-1', Type: 'Episode', SeriesId: 'rec-show-unwatched', PremiereDate: '2026-03-01T00:00:00Z', UserData: { Played: false } },
        { Id: 'ep-played-1', Type: 'Episode', SeriesId: 'rec-show-played', PremiereDate: '2026-03-02T00:00:00Z', UserData: { Played: true } }
    ];
    const recentShows = [
        makeShow('rec-show-unwatched', 'Netflix', false),
        makeShow('rec-show-played', 'Netflix', true)
    ];
    const gems = Array.from({ length: 6 }, (_, i) => makeMovie('gem-' + i, { CommunityRating: 8.8 }));
    const eightiesWatched = Array.from({ length: 8 }, (_, i) =>
        makeMovie('1980-played-' + i, { ProductionYear: 1984, PremiereDate: '1984-06-01T00:00:00Z', UserData: { Played: true } }));
    const ninetiesMixed = [
        ...Array.from({ length: 8 }, (_, i) => makeMovie('1990-unwatched-' + i, { ProductionYear: 1994, PremiereDate: '1994-06-01T00:00:00Z' })),
        ...Array.from({ length: 4 }, (_, i) => makeMovie('1990-played-' + i, { ProductionYear: 1994, PremiereDate: '1994-06-01T00:00:00Z', UserData: { Played: true } }))
    ];
    const serviceShows = [
        makeShow('nf-unwatched-1', 'Netflix', false),
        makeShow('nf-played-1', 'Netflix', true),
        makeShow('nf-played-2', 'Netflix', true),
        makeShow('hulu-played-1', 'Hulu', true),
        makeShow('hulu-played-2', 'Hulu', true),
        makeShow('hulu-played-3', 'Hulu', true)
    ];
    const dramaShows = Array.from({ length: 10 }, (_, i) =>
        makeMovie('drama-' + i, { UserData: { Played: i >= 8 } }));
    const playedLast = makeMovie('last-watched-seed', { UserData: { Played: true } });
    const similar = [
        makeMovie('sim-played-1', { UserData: { Played: true } }),
        makeMovie('sim-unwatched-1', { UserData: { Played: false } }),
        makeMovie('sim-unwatched-2', { UserData: { Played: false } }),
        makeMovie('sim-unwatched-3', { UserData: { Played: false } }),
        makeMovie('sim-unwatched-4', { UserData: { Played: false } })
    ];
    const favPlayed = makeMovie('fav-played', { UserData: { Played: true, IsFavorite: true } });
    const all = [
        ...recentMovies, ...recentShows, ...gems, ...eightiesWatched, ...ninetiesMixed,
        ...serviceShows, ...dramaShows, playedLast, ...similar, favPlayed
    ];
    return {
        all, recentMovies, recentEpisodes, recentShows, gems, eightiesWatched, ninetiesMixed,
        serviceShows, dramaShows, playedLast, similar, favPlayed
    };
}

function respondCatalog(cat, log, opts = {}) {
    return (route, params) => {
        if (route === 'Genres') return { Items: [{ Id: 'genre-drama', Name: 'Drama', MovieCount: 8, SeriesCount: 0 }] };
        if (route === 'UserItems/Resume') return { Items: [{ Id: 'res-ep', Name: 'Resume', Type: 'Episode', SeriesId: 'rec-show-played', ParentIndexNumber: 1, IndexNumber: 1, UserData: { Played: true, PlaybackPositionTicks: 600000000 } }] };
        if (route === 'Shows/NextUp') return { Items: [] };
        if (route.endsWith('/Similar')) {
            return { Items: opts.similar || cat.similar, TotalRecordCount: (opts.similar || cat.similar).length };
        }
        if (route !== 'Items') return undefined;
        const query = Object.fromEntries(params);
        log.push(query);
        const unwatchedOnly = query.IsPlayed === 'false';
        const playedOnly = query.Filters === 'IsPlayed';
        const ids = query.Ids ? query.Ids.split(',') : null;
        if (ids) {
            const matched = cat.all.filter(item => ids.includes(item.Id));
            return { Items: matched, TotalRecordCount: matched.length };
        }
        let list;
        if (query.IncludeItemTypes === 'Episode' && query.Fields === 'SeriesId,PremiereDate') {
            list = cat.recentEpisodes;
        } else if (query.IncludeItemTypes === 'Movie,Episode' && playedOnly) {
            list = [cat.playedLast];
        } else if (query.IsFavorite === 'true') {
            list = [cat.favPlayed];
        } else if (playedOnly) {
            list = cat.all.filter(item => item.UserData?.Played);
        } else if (query.Years && query.Years.startsWith('1980')) {
            list = cat.eightiesWatched;
        } else if (query.Years && query.Years.startsWith('1990')) {
            list = cat.ninetiesMixed;
        } else if (query.Years) {
            list = [];
        } else if (query.GenreIds === 'genre-drama') {
            list = cat.dramaShows;
        } else if (query.MinCommunityRating === '7.5') {
            list = cat.gems;
        } else if (query.Fields && query.Fields.includes('Studios')) {
            list = opts.allServicesPlayed ? cat.serviceShows.map(s => ({ ...s, UserData: { ...s.UserData, Played: true } })) : cat.serviceShows;
        } else if (query.IncludeItemTypes === 'Movie') {
            list = cat.recentMovies;
        } else if (query.IncludeItemTypes === 'Series') {
            list = cat.recentShows;
        } else {
            list = cat.all;
        }
        if (unwatchedOnly) list = list.filter(item => !item.UserData?.Played);
        if (playedOnly) list = list.filter(item => item.UserData?.Played);
        const start = Number(query.StartIndex || 0), limit = Number(query.Limit || 24);
        return { Items: list.slice(start, start + limit), TotalRecordCount: list.length };
    };
}

test('P-5 default Home discovery feeds hide watched titles, drop Not watched yet subtitle, and keep Continue/My List/Watch It Again intact', async t => {
    const cat = catalogFixture(), log = [];
    const f = await runtime(t, {
        home: true,
        config: {
            rows: ['continue', 'recent', 'latestMovies', 'latestShows', 'services', 'because', 'mylist', 'rewatch', 'gems', 'decades', 'genres', 'libraries'],
            serviceStyle: 'bar'
        },
        response: respondCatalog(cat, log)
    });
    const root = f.Home.root;

    // Highly Rated omits "Not watched yet" subtitle on Home and Browse.
    const gemsRow = root.querySelector('[data-row="gems"]');
    assert(gemsRow, 'Highly Rated renders when unwatched gems exist');
    assert.equal(gemsRow.querySelector('.mqh-row-sub'), null, 'Highly Rated no longer prints an orphan "Not watched yet" subtitle');
    assert.equal(f.BROWSE.resolve('gems').sub, undefined, 'Browse Highly Rated also omits "Not watched yet" subtitle');

    // Released This Year filters out played movies and played series.
    const recentIds = [...root.querySelectorAll('[data-row="recent"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert(recentIds.includes('rec-mov-unwatched-1') && recentIds.includes('rec-show-unwatched'));
    assert(!recentIds.includes('rec-mov-played-1') && !recentIds.includes('rec-show-played'), 'Released This Year must hide already-watched titles');

    // Newly Added Movies & Episodes send IsPlayed=false on Home.
    const latestMovieIds = [...root.querySelectorAll('[data-row="latestMovies"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert(!latestMovieIds.includes('rec-mov-played-1'), 'Newly Added Movies hides watched titles by default');
    const latestShowIds = [...root.querySelectorAll('[data-row="latestShows"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert(!latestShowIds.includes('rec-show-played'), 'Newly Added Episodes hides watched shows by default');
    assert(log.some(q => q.IncludeItemTypes === 'Movie' && q.SortBy === 'DateCreated,SortName' && q.IsPlayed === 'false'), 'Newly Added Movies queries IsPlayed=false');
    assert(log.some(q => q.IncludeItemTypes === 'Series' && q.SortBy === 'DateLastContentAdded,SortName' && q.IsPlayed === 'false'), 'Newly Added Episodes queries IsPlayed=false');

    // Because You Watched strips watched Similar results.
    const becauseIds = [...root.querySelectorAll('[data-row="because"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert.deepEqual(becauseIds, ['sim-unwatched-1', 'sim-unwatched-2', 'sim-unwatched-3', 'sim-unwatched-4'], 'Because You Watched excludes watched similar items');

    // Empty decade (1980s all watched) is omitted automatically; 1990s excludes played items.
    assert.equal(root.querySelector('[data-row="decade:1980"]'), null, 'a decade whose titles are all watched hides automatically on Home');
    const ninetiesIds = [...root.querySelectorAll('[data-row="decade:1990"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert(!ninetiesIds.some(id => id.includes('-played-')), '1990s row hides watched titles by default');
    assert.equal(ninetiesIds.length, 8);

    // Genre row excludes played titles.
    const dramaIds = [...root.querySelectorAll('[data-row="genre:Drama"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert.deepEqual(dramaIds, Array.from({ length: 8 }, (_, i) => 'drama-' + i));

    // Continue Watching, My List, and Watch It Again keep their intended items.
    assert(root.querySelector('[data-row="continue"] .mqh-card[data-id="res-ep"]'), 'Continue Watching keeps active playback');
    assert(root.querySelector('[data-row="mylist"] .mqh-card[data-id="fav-played"]'), 'My List keeps favorited items even if watched');
    assert(root.querySelector('[data-row="rewatch"] .mqh-card[data-id]'), 'Watch It Again keeps watched items');

    // Streaming Services bar hides Hulu (all watched) and shows only unwatched count on Netflix, while Browse retains all items.
    const svcChips = [...root.querySelectorAll('.mqh-services--bar .mqh-chip')].map(n => n.firstChild.textContent);
    assert.deepEqual(svcChips, ['Netflix'], 'Hulu is hidden from Home services when all Hulu titles are watched');
    assert.equal(root.querySelector('.mqh-services--bar .mqh-chip-count').textContent, '1');
    assert.equal(root.querySelector('.mqh-services--bar .mqh-svc-panel-head > span').textContent, '1 title');
    const nfCards = [...root.querySelectorAll('.mqh-services--bar .mqh-card[data-id]')].map(n => n.dataset.id);
    assert.deepEqual(nfCards, ['nf-unwatched-1']);

    const browseNf = await f.BROWSE.resolve('service:netflix').source.window();
    const browseHulu = await f.BROWSE.resolve('service:hulu').source.window();
    assert.equal(browseNf.length, 3, 'Browse service:netflix keeps played titles for Browse Played/Unplayed filters');
    assert.equal(browseHulu.length, 3, 'Browse service:hulu keeps played titles even when hidden on Home');

    // Browse See all feeds and direct Data methods remain unplayed-agnostic.
    log.length = 0;
    await f.Data.latest('Movie', 24);
    await f.Data.decade(1990);
    await f.Data.genre('Drama');
    assert(log.every(q => q.IsPlayed === undefined), 'direct Data loaders retain unfiltered semantics for Browse');
    assert.equal(f.BROWSE.resolve('latestMovies').source.query.IsPlayed, undefined);
    assert.equal(f.BROWSE.resolve('latestShows').source.query.IsPlayed, undefined);
    assert.equal(f.BROWSE.resolve('decade:1990').source.query.IsPlayed, undefined);
    assert.equal(f.BROWSE.resolve('genre:Drama').source.query.IsPlayed, undefined);
});

test('P-5 hides Streaming Services on Home across bar/tiles/rows when all service titles are watched and hides Because You Watched when unwatched candidates fall below minimum', async t => {
    const cat = catalogFixture(), log = [];
    for (const style of ['bar', 'tiles', 'rows']) {
        const onlyPlayedSimilar = [
            makeMovie('sim-p1', { UserData: { Played: true } }),
            makeMovie('sim-p2', { UserData: { Played: true } }),
            makeMovie('sim-p3', { UserData: { Played: true } }),
            makeMovie('sim-u1', { UserData: { Played: false } })
        ];
        const f = await runtime(t, {
            home: true,
            config: { rows: ['services', 'because'], serviceStyle: style },
            response: respondCatalog(cat, log, { allServicesPlayed: true, similar: onlyPlayedSimilar })
        });
        assert.equal(f.Home.root.querySelector('.mqh-services, .mqh-service-row, [data-row="services"]'), null,
            `all-watched services hide completely in ${style} layout`);
        assert.equal(f.Home.root.querySelector('[data-row="because"] .mqh-card'), null,
            'Because You Watched hides when filtering watched leaves fewer than 4 candidates');
    }
});

test('P-5 lazy service rows remove themselves on refresh when their remaining titles become watched', async t => {
    const cat = catalogFixture(), log = [];
    let played = false;
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        config: { rows: ['services'], serviceStyle: 'rows' },
        response: (route, params) => respondCatalog(cat, log, { allServicesPlayed: played })(route, params)
    });
    const row = f.Home.root.querySelector('[data-row="svc-netflix"]');
    assert(row, 'unwatched service row mounts initially');
    assert.equal(f.Home.root.querySelector('[data-row="svc-hulu"]'), null, 'all-watched service does not mount');
    played = true;
    f.Services.invalidate();
    row.focus();
    row.dispatchEvent(new f.w.FocusEvent('focusin', { bubbles: true }));
    await f.flush();
    assert.equal(f.Home.root.querySelector('[data-row="svc-netflix"]'), null, 'service row removes itself when all titles are watched');
});

test('P-5 Customize "Show watched titles" toggle lives in Home section, defaults off, and toggles Home feeds while keeping Gems and Because unwatched', async t => {
    const cat = catalogFixture(), log = [];
    const f = await runtime(t, {
        home: true,
        config: {
            heroSource: 'auto',
            rows: ['recent', 'latestMovies', 'latestShows', 'services', 'because', 'gems', 'decades', 'genres'],
            serviceStyle: 'tiles'
        },
        response: respondCatalog(cat, log)
    });

    // Featured hero Balanced mix defaults Series lane to unwatched-only.
    log.length = 0;
    await f.Data.hero('auto');
    const seriesHeroQuery = log.find(q => q.IncludeItemTypes === 'Series' && q.SortBy === 'DateLastContentAdded');
    assert(seriesHeroQuery && seriesHeroQuery.IsPlayed === 'false', 'Featured Balanced mix Series lane defaults to unwatched-only');

    await f.Customize.show();
    await f.flush();
    const toggle = f.document.querySelector('#mqx-sec-home [aria-label="Show watched titles"]');
    assert(toggle, 'Show watched titles toggle renders in Home section');
    assert.equal(toggle.getAttribute('aria-checked'), 'false', 'Show watched titles defaults to off');
    assert.equal(f.document.querySelector('#mqx-sec-feeds [aria-label="Show watched titles"]'), null, 'Show watched titles must not alter Feeds switch count');

    const cacheBefore = f.Home.cache;
    assert.equal(cacheBefore.key.split('|')[3], 'auto');
    toggle.click();
    assert.equal(toggle.getAttribute('aria-checked'), 'true');
    f.document.querySelector('.mqx-done').click();
    await f.flush();

    const savedPost = JSON.parse(f.requests.filter(r => r.route === 'save').at(-1).options.data).CustomPrefs;
    assert.equal(savedPost.homeWatched, 'on');
    assert.equal(f.Prefs.values.homeWatched, 'on');
    assert.notEqual(f.Home.cache, cacheBefore, 'saving Show watched titles rebuilds Home cache');
    assert.equal(f.Home.cache.key.split('|')[3], 'auto', 'cache.key keeps hero source at index 3');

    const root = f.Home.root;
    // Empty decade with only watched titles now renders, and watched movies/shows appear.
    assert(root.querySelector('[data-row="decade:1980"] .mqh-card[data-id]'), '1980s watched titles now show when toggle is on');
    const recentIds = [...root.querySelectorAll('[data-row="recent"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert(recentIds.includes('rec-mov-played-1') && recentIds.includes('rec-show-played'), 'Released This Year includes watched titles when toggle is on');
    const svcTiles = [...root.querySelectorAll('.mqh-services--tiles .mqh-svc-tile .mqh-svc-name')].map(n => n.textContent);
    assert.deepEqual(svcTiles, ['Netflix', 'Hulu'], 'Streaming Services tiles include Hulu when toggle is on');

    // Gems and Because remain strictly unwatched even when Show watched titles is on.
    const gemsQuery = log.filter(q => q.MinCommunityRating === '7.5').at(-1);
    assert.equal(gemsQuery.IsPlayed, 'false', 'Highly Rated stays unwatched-only');
    const becauseIds = [...root.querySelectorAll('[data-row="because"] .mqh-card[data-id]')].map(n => n.dataset.id);
    assert(!becauseIds.includes('sim-played-1'), 'Because You Watched stays unwatched-only');

    // Featured Balanced mix Series lane omits IsPlayed when toggle is on.
    log.length = 0;
    await f.Data.hero('auto');
    const heroSeriesOn = log.find(q => q.IncludeItemTypes === 'Series' && q.SortBy === 'DateLastContentAdded');
    assert.equal(heroSeriesOn.IsPlayed, undefined);
});
