'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { observeLibraryChanges } = require('./probe-lcp');
const { traceTouchScroll } = require('../../plugin/tools/rig/e2e/performance-timeline-trace');
// What the owner sees on a Home reload: when each row gets its cards, what is still a
// skeleton, how long a row stays empty once it is on screen, and the order of requests.
// Modes: still (no scrolling), fling (jump to the bottom at first paint), walk (one screen every 300 ms
// until the page stops growing), event (Jellyfin's LibraryChanged arrives on the page's own socket
// during start-up, as it does while a server is scanning or updating items).
// Env: VF_MODES=still,walk  VF_LATENCY=<ms> extra round trip.
// VF_HOME_OFF_HEAP=1 checks detached rows after a real Customize save instead.
module.exports = async ({ raw, base, sleep, api, log, out }) => {
    if (process.env.VF_MODES === 'touch-scroll') {
        await raw.goto(new URL('web/#/home', base).href);
        await raw.waitForSelector('#indexPage:not(.hide) .mqh-root .mqh-row .mqh-card[data-id]');
        const cpu = Number(process.env.VF_SCROLL_CPU || 1);
        return traceTouchScroll(raw, sleep, cpu, 5000, path.join(out, `mobile-scroll-${cpu}x.json`));
    }
    if (process.env.VF_HOME_OFF_HEAP === '1') return homeOffHeap({ raw, base, api });
    const cdp = await raw.context().newCDPSession(raw);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const latency = Number(process.env.VF_LATENCY || 0);
    if (latency) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
    await raw.addInitScript(() => {
        const Native = window.WebSocket;
        window.WebSocket = class extends Native {
            constructor(...args) {
                super(...args);
                let inject = false;
                try { inject = localStorage.getItem('vfProbeEvent') === '1'; } catch (_) {}
                if (inject) this.addEventListener('open', () => setTimeout(() => (window.__injected = (window.__injected || 0) + 1) && this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ MessageType: 'LibraryChanged', MessageId: 'probe', Data: { CollectionFolders: [], FoldersAddedTo: [], FoldersRemovedFrom: [], ItemsAdded: [], ItemsRemoved: [], ItemsUpdated: [] } }) })), 30));
            }
        };
        const seen = {}, steps = [], entered = {}, shown = {}, lcp = [], pushed = [];
        let last = '', last_end = null;
        window.__rows = { seen, steps, entered, shown, lcp, pushed };
        new PerformanceObserver(l => { for (const e of l.getEntries()) lcp.push(Math.round(e.startTime)); }).observe({ type: 'largest-contentful-paint', buffered: true });
        const sample = () => {
            const now = Math.round(performance.now());
            const all = [...document.querySelectorAll('.mqh-row')].filter(n => !n.hidden);
            const skel = all.filter(n => n.classList.contains('mqh-skel'));
            const filled = all.filter(n => !n.classList.contains('mqh-skel') && n.querySelector('.mqh-card'));
            for (const n of all) {
                const k = n.getAttribute('data-row') || '?', r = n.getBoundingClientRect();
                const inView = r.top < innerHeight && r.bottom > 0;
                if (inView && !entered[k]) entered[k] = now;
                if (filled.includes(n) && !seen[k]) seen[k] = { t: now, cards: n.querySelectorAll('.mqh-card').length, top: Math.round(r.top + scrollY) };
                if (inView && filled.includes(n) && !shown[k]) {
                    const imgs = [...n.querySelectorAll('.mqh-card img')].filter(i => { const b = i.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight && b.right > 0 && b.left < innerWidth; });
                    if (imgs.length && imgs.every(i => i.complete && i.naturalWidth > 0)) shown[k] = now;
                }
            }
            const end = document.querySelector('.mqh-row[data-row="libraries"]');
            if (end && end.getClientRects().length) { const top = Math.round(end.getBoundingClientRect().top + scrollY); if (last_end !== null && top > last_end) pushed.push({ t: now, by: top - last_end }); last_end = top; }
            const hero = !!document.querySelector('.mqh-slide.is-active');
            const imgs = [...document.querySelectorAll('.mqh-card img')];
            const state = [all.length, skel.length, filled.length, hero ? 1 : 0, imgs.filter(i => i.getAttribute('src')).length].join('/');
            if (state !== last) { last = state; steps.push({ t: now, rows: all.length, skeleton: skel.length, filled: filled.length, hero, imgSrc: imgs.filter(i => i.getAttribute('src')).length }); }
            requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
    });
    const runs = [];
    const server = new URL(base.endsWith('/') ? base : base + '/');
    for (const mode of String(process.env.VF_MODES || 'still,still,event,fling,walk').split(',')) {
        const calls = [], t0 = performance.now();
        const responses = observeInitialRowResponses();
        const actor = mode === 'walk' ? await raw.evaluate(() => window.ApiClient?.getCurrentUserId?.()) : undefined;
        if (mode === 'walk') assert(actor, 'The initial Home walk needs a signed-in Jellyfin account');
        const on = r => {
            const u = new URL(r.url());
            if (/\/web\//.test(u.pathname) || /\/Images\//.test(u.pathname)) return;
            const rowReads = mode === 'walk' ? initialRowSources(r, server, actor, responses.request) : undefined;
            calls.push({ t: Math.round(performance.now() - t0), path: u.pathname.replace(/[0-9a-f]{32}/g, ':id'), limit: u.searchParams.get('Limit') || u.searchParams.get('limit'), start: u.searchParams.get('StartIndex'), types: u.searchParams.get('IncludeItemTypes') || u.searchParams.get('includeItemTypes'), parent: !!(u.searchParams.get('ParentId') || u.searchParams.get('parentId')), ids: (u.searchParams.get('Ids') || u.searchParams.get('ids') || '').split(',').filter(Boolean).length, rowReads });
        };
        await raw.evaluate(on => { try { localStorage.setItem('vfProbeEvent', on ? '1' : '0'); } catch (_) {} }, mode === 'event');
        await raw.goto('about:blank');
        const changes = mode === 'walk' ? observeLibraryChanges(raw, base, () => ({ at: performance.now() })) : null;
        try {
            raw.on('request', on);
            if (changes) raw.on('response', responses.response);
            await raw.goto(new URL('web/#/home', base).toString());
            await raw.waitForSelector('.mqh-row', { timeout: 20000 }).catch(() => {});
            if (mode === 'fling') await raw.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
            if (mode === 'walk') for (let i = 0, still = 0; i < 80 && still < 4; i++) {
                const bottom = await raw.evaluate(() => { window.scrollBy(0, innerHeight); return scrollY + innerHeight >= document.documentElement.scrollHeight - 2; });
                still = bottom ? still + 1 : 0;
                await sleep(300);
            }
            await sleep(mode === 'still' ? 7000 : 5000);
            raw.off('request', on);
            const r = await raw.evaluate(expectedActor => {
                const all = [...document.querySelectorAll('.mqh-row')].filter(n => !n.hidden);
                return Object.assign({}, window.__rows, {
                    sampledAt: performance.now(),
                    injected: window.__injected || 0,
                    matchedActor: expectedActor === window.ApiClient?.getCurrentUserId?.(),
                    final: {
                        rows: all.length, skeleton: all.filter(n => n.classList.contains('mqh-skel')).length,
                        order: all.map(n => (n.getAttribute('data-row') || '?') + (n.classList.contains('mqh-skel') ? '*' : '')),
                        populated: all.filter(n => !n.classList.contains('mqh-skel') && n.querySelector('.mqh-card[data-id]')).map(n => ({ row: n.dataset.row })),
                        inner: innerHeight, height: document.documentElement.scrollHeight
                    }
                });
            }, actor);
            const sampledBy = performance.now() - t0;
            if (changes) assert(r.matchedActor, 'The Home walk changed its signed-in account');
            // The sample ran before the browser returned it. Allow for the rounded row timestamp.
            const librariesRenderedBy = Math.ceil(sampledBy - r.sampledAt + r.seen.libraries?.t + 1);
            const libraryNotices = changes?.events.map(event => Math.ceil(event.at - t0)) ?? [];
            const viewRefreshes = libraryRefreshReads(calls, libraryNotices, librariesRenderedBy);
            const initialTransports = calls.map(call => viewRefreshes.has(call) ? call.rowReads.filter(source => source !== 'library-views') : call.rowReads);
            const initialRowReads = changes ? verifyInitialRowReads(initialTransports, r.final.populated, {
                ...await responses.completed(), report(evidence, failed) {
                    const catalogOffsets = calls.filter(call => call.rowReads?.includes('services-catalog')).map(call => call.start);
                    const genreDiscovery = calls.filter(call => call.rowReads?.some(source => source === 'genre-list' || source === 'genre-history')).length;
                    log?.(JSON.stringify({ initialRowReads: evidence, catalogOffsets, genreDiscovery, libraryRefreshReads: viewRefreshes.size }));
                    if (failed || viewRefreshes.size) {
                        const viewReads = calls.filter(call => call.rowReads?.includes('library-views')).map(({ t, path }) => ({ t, path }));
                        log?.(JSON.stringify({ viewReads, libraryChanges: libraryNotices, librariesRenderedBy }));
                    }
                }
            }) : undefined;
            for (const call of calls) call.rowReads = call.rowReads?.filter(source => !/^(item-ids|genre-id):/.test(source));
            const revisit = changes ? await verifyRowRevisit(raw, base, { events: changes.events, sleep }) : undefined;
            runs.push(Object.assign(r, { mode, calls, revisit, initialRowReads }));
        } finally {
            raw.off('request', on);
            raw.off('response', responses.response);
            changes?.stop();
        }
    }
    return runs;
};

module.exports.traceTouchScroll = traceTouchScroll;

function libraryRefreshReads(calls, notices, renderedBy) {
    const byNotice = new Map();
    for (const call of calls) {
        if (!call.rowReads?.includes('library-views') || !call.path.endsWith('/Velvetfin/HomeReads')) continue;
        // A real library change invalidates Velvetfin's view generation. Only one new
        // read per notice can belong to that refresh, after a completed initial row.
        const notice = notices.findLast(at => at > renderedBy && at < call.t);
        if (notice === undefined) continue;
        const reads = byNotice.get(notice) ?? [];
        reads.push(call);
        byNotice.set(notice, reads);
    }
    return new Set([...byNotice.values()].filter(reads => reads.length === 1).flat());
}

const initialSources = {
    continue: ['resume', 'next-up'], latestMovies: ['latest-movies'], latestShows: ['latest-shows'],
    mylist: ['mylist'], rewatch: ['rewatch'], gems: ['gems'], services: ['services-catalog'],
    because: ['because-history', 'because-similar'], libraries: ['library-views']
};

function initialTitleSource(params) {
    if (params.get('recursive') !== 'true') return null;
    const types = params.get('includeitemtypes'), sort = params.get('sortby'), order = params.get('sortorder');
    if (order === 'Descending') {
        if (types === 'Movie' && sort === 'DateCreated,SortName') return 'latest-movies';
        if (types === 'Series' && sort === 'DateLastContentAdded,SortName') return 'latest-shows';
        if (types === 'Movie,Series' && sort === 'DateCreated' && params.get('isfavorite') === 'true') return 'mylist';
        if (types === 'Movie,Episode' && sort === 'DatePlayed' && params.get('filters') === 'IsPlayed' &&
            params.get('fields') === 'SeriesName') return 'because-history';
        if (types === 'Movie,Series' && sort === 'DatePlayed' && params.get('filters') === 'IsPlayed') {
            if (params.get('enableimages') !== 'false') return 'rewatch';
            if (params.get('fields') === 'Genres') return 'genre-history';
        }
    }
    if (types === 'Movie,Series' && sort === 'DateCreated,SortName' && order === 'Descending,Ascending') {
        const fields = (params.get('fields') || '').split(',');
        if (fields.includes('Studios') && fields.includes('Tags')) return 'services-catalog';
    }
    if (types !== 'Movie,Series' || sort !== 'Random') return null;
    const rating = params.get('mincommunityrating');
    if (rating === '7.5' && params.get('isplayed') === 'false' && !params.has('years')) return 'gems';
    if (rating !== '6' || !params.has('years')) return null;
    const years = params.get('years').split(','), first = years[0];
    if (years.length === 10 && /^\d{3}0$/.test(first) && years.every((year, i) => year === String(Number(first) + i))) {
        return 'decade:' + first;
    }
    return null;
}

const accountKey = value => String(value || '').replace(/-/g, '').toLowerCase();

function initialRowSources(request, server, actor, recordResponse) {
    const url = new URL(request.url());
    if (url.origin !== server.origin || !url.pathname.startsWith(server.pathname)) return [];
    const route = url.pathname.slice(server.pathname.length);
    let queries;
    const direct = request.method() === 'GET';
    if (direct) {
        queries = [{ operation: route, parameters: Object.fromEntries(url.searchParams) }];
    } else if (request.method() === 'POST' && route === 'Velvetfin/HomeReads') {
        try { queries = JSON.parse(request.postData()); } catch { return null; }
        if (!Array.isArray(queries) || queries.length < 1 || queries.length > 8) return null;
    } else return [];
    const sources = [];
    for (const [index, query] of queries.entries()) {
        if (typeof query?.operation !== 'string' || !query.parameters || Array.isArray(query.parameters) || typeof query.parameters !== 'object') return null;
        const params = new URLSearchParams(Object.entries(query.parameters).map(([key, value]) => [key.toLowerCase(), value]));
        const operation = query.operation.toLowerCase();
        if (direct && actor && params.has('userid') && accountKey(params.get('userid')) !== accountKey(actor)) continue;
        const nativeAccount = direct && actor && accountKey(params.get('userid')) === accountKey(actor);
        const authenticated = nativeAccount || !direct && !params.has('userid');
        if (nativeAccount && operation === 'genres' && params.has('parentid') &&
            params.get('includeitemtypes') === 'Movie,Series' && params.get('recursive') === 'true' &&
            params.get('sortby') === 'SortName' && params.get('fields') === 'ItemCounts') {
            sources.push('genre-list');
            recordResponse?.(request, 'genre-list', null, params);
        }
        if (operation === 'userviews' && (nativeAccount || !direct && params.size === 0)) sources.push('library-views');
        if (nativeAccount && /^items\/[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}\/similar$/.test(operation) &&
            params.get('limit') === '36') sources.push('because-similar');
        if (operation === 'useritems/resume' && params.get('limit') === '40' && params.get('mediatypes') === 'Video') sources.push('resume');
        if (operation === 'shows/nextup' && params.get('limit') === '40' && params.get('enableresumable') === 'false' &&
            params.get('enablerewatching') === 'false' && !params.has('seriesid') && params.has('nextupdatecutoff')) sources.push('next-up');
        if (operation === 'items') {
            const source = initialTitleSource(params);
            if (source && (source !== 'because-history' || nativeAccount || !direct)) sources.push(source);
            if (authenticated) {
                const release = releaseOperation(params);
                const genre = accountKey(params.get('genreids'));
                if (release) {
                    sources.push(release);
                    if (release === 'release-episodes') recordResponse?.(request, release, direct ? null : { index, length: queries.length }, params);
                } else if (recordResponse && /^[0-9a-f]{32}$/.test(genre) && params.get('includeitemtypes') === 'Movie,Series' &&
                    params.get('sortby') === 'Random' && params.get('recursive') === 'true') {
                    sources.push('genre-id:' + genre);
                } else if (recordResponse && params.has('ids') && !params.has('includeitemtypes') && !params.has('limit')) {
                    sources.push('item-ids:' + params.get('ids').split(',').map(accountKey).join(','));
                }
            }
        }
    }
    return sources;
}

function releaseOperation(params) {
    if (params.get('recursive') !== 'true' || params.get('sortby') !== 'PremiereDate' ||
        params.get('sortorder') !== 'Descending' || !params.has('minpremieredate') || !params.has('maxpremieredate')) return null;
    if (params.get('includeitemtypes') === 'Movie') return 'release-movies';
    if (params.get('includeitemtypes') === 'Episode' && params.get('fields') === 'SeriesId,PremiereDate' &&
        params.get('enableimages') === 'false' && params.get('enableuserdata') === 'false') return 'release-episodes';
    return null;
}

function observeInitialRowResponses() {
    const requests = new Map();
    return {
        request(request, source, batch, params) {
            const pages = requests.get(request) || [];
            pages.push({ source, batch, min: Date.parse(params.get('minpremieredate')), max: Date.parse(params.get('maxpremieredate')) });
            requests.set(request, pages);
        },
        response(response) {
            const pages = requests.get(response.request());
            if (!pages || response.status() !== 200) return;
            const json = response.json();
            for (const page of pages) page.items = json.then(body => {
                const slot = page.batch && body?.[page.batch.index];
                const items = page.batch ? (Array.isArray(body) && body.length === page.batch.length && slot?.status === 200 && slot.body?.Items) : body?.Items;
                if (!Array.isArray(items)) return null;
                if (page.source === 'genre-list') {
                    return body.TotalRecordCount === items.length ? items.map(item => ({ name: item?.Name, id: accountKey(item?.Id) })) : null;
                }
                return items.filter(item => {
                    const date = Date.parse(item?.PremiereDate);
                    return date >= page.min && date <= page.max && item?.SeriesId;
                }).map(item => accountKey(item.SeriesId));
            }).catch(() => null);
        },
        async completed() {
            const pages = [...requests.values()].flat();
            const bySource = source => Promise.all(pages.filter(page => page.source === source).map(page => page.items ?? null));
            return { episodePages: await bySource('release-episodes'), genrePages: await bySource('genre-list') };
        }
    };
}

function verifyInitialRowReads(transports, rows, { episodePages = [], genrePages = [], report } = {}) {
    assert(!transports.includes(null), 'Initial Home captured a malformed HomeReads batch');
    const evidence = [], errors = [];
    const genreEntries = genrePages.flat();
    for (const { row } of rows) {
        const family = row.startsWith('svc-') ? 'services' : row;
        let sources = Object.hasOwn(initialSources, family) ? initialSources[family] : /^decade:\d{3}0$/.test(row) ? [row] : null;
        if (row.startsWith('genre:')) {
            const ids = new Set(genreEntries.filter(genre => genre?.name === row.slice(6)).map(genre => genre.id));
            const id = [...ids][0];
            if (!genrePages.every(Array.isArray) || ids.size !== 1 || !/^[0-9a-f]{32}$/.test(id)) {
                errors.push(`${row} lacks an unambiguous native genre ID`);
                continue;
            }
            // The shared band discovers and ranks names before the individual rows exist.
            sources = ['genre-id:' + id];
        }
        if (row === 'recent') {
            if (!episodePages.length || !episodePages.every(Array.isArray)) {
                errors.push('recent lacks a successful native episode response for every window');
                continue;
            }
            const ids = [...new Set(episodePages.flat())].slice(0, 24);
            sources = ['release-movies', 'release-episodes'];
            if (ids.length) {
                const lookup = 'item-ids:' + ids.join(',');
                const lastEpisodeRead = transports.findLastIndex(transport => transport.includes('release-episodes'));
                if (!transports.slice(lastEpisodeRead + 1).some(transport => transport.includes(lookup))) {
                    errors.push('recent missed its release-series data request');
                    continue;
                }
                sources.push(lookup);
            }
        }
        if (!sources) {
            errors.push(`${row} has no initial request mapping`);
            continue;
        }
        const reads = transports.filter(transport => transport.some(source => sources.includes(source)));
        const label = source => source.startsWith('item-ids:') ? 'release-series' : source.startsWith('genre-id:') ? 'genre-items' : source;
        for (const source of sources) {
            if (!reads.some(transport => transport.includes(source))) errors.push(`${row} missed its ${label(source)} data request`);
        }
        if (reads.length > 2) errors.push(`${row} used ${reads.length} initial data requests against a limit of 2`);
        evidence.push({ row, requests: reads.length, sources: sources.map(label) });
    }
    report?.(evidence, errors.length > 0);
    assert(!errors.length, errors.join('\n'));
    assert(evidence.length > 0, 'The walk did not render a row with a measured initial request budget');
    return evidence;
}

module.exports.initialRowSources = initialRowSources;
module.exports.observeInitialRowResponses = observeInitialRowResponses;
module.exports.libraryRefreshReads = libraryRefreshReads;
module.exports.verifyInitialRowReads = verifyInitialRowReads;

async function waitForLibraryRefresh(events, sleep, now = () => performance.now()) {
    const started = now();
    // LibraryChanged can schedule a feed refresh 10 seconds later. Give that
    // work time to start and settle before measuring any return scrolling.
    const quietWindow = 12000;
    const deadline = started + 30000;
    while (events.length) {
        const quietAt = events.at(-1).at + quietWindow;
        const remaining = quietAt - now();
        if (remaining <= 0) break;
        assert(quietAt <= deadline, 'Native library changes did not settle before the return walk');
        await sleep(Math.ceil(remaining));
    }
    return { notices: events.length, waitedMs: Math.round(now() - started) };
}

module.exports.waitForLibraryRefresh = waitForLibraryRefresh;

// A completed walk should be able to revisit the same populated Home without
// asking Jellyfin for row data again. Artwork and native session traffic are separate.
async function verifyRowRevisit(raw, base, { events = [], sleep = ms => raw.waitForTimeout(ms) } = {}) {
    const libraryRefresh = await waitForLibraryRefresh(events, sleep);
    const root = '#indexPage:not(.hide) #homeTab:not(.hide) > .mqh-root';
    const populated = raw.locator(`${root} .mqh-row[data-row]:not(.mqh-skel):visible`).filter({ has: raw.locator('.mqh-card[data-id]') });
    const rows = await populated.elementHandles();
    const state = (node, root) => {
        const rect = node.getBoundingClientRect();
        return {
            key: node.dataset.row, active: node.isConnected && !!node.closest(root),
            visible: rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0,
            entered: Object.hasOwn(window.__rows?.entered || {}, node.dataset.row),
            actor: window.ApiClient?.getCurrentUserId?.(), ids: Array.from(node.querySelectorAll('.mqh-card[data-id]'), card => card.dataset.id)
        };
    };
    const server = new URL(base.endsWith('/') ? base : base + '/');
    const calls = [];
    const capture = request => {
        const url = new URL(request.url());
        if (url.origin !== server.origin || !url.pathname.startsWith(server.pathname)) return;
        const route = url.pathname.slice(server.pathname.length);
        if (!/^(?:Items(?:\/|$)|Shows\/NextUp$|UserItems\/Resume$|Genres$|UserViews$|Users\/[^/]+\/(?:Items|Views)(?:\/|$)|Velvetfin\/HomeReads$)/i.test(route) || /\/Images\//i.test(route)) return;
        const path = route.replace(/^(Users\/)[^/]+/i, '$1:id').replace(/[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}(?=\/|$)/gi, ':id');
        calls.push({ at: Date.now(), method: request.method(), path, sources: initialRowSources(request, server),
            sort: url.searchParams.get('SortBy'), limit: url.searchParams.get('Limit'), start: url.searchParams.get('StartIndex') });
    };
    try {
        const walk = [];
        for (const row of rows) {
            const before = await row.evaluate(state, root);
            if (before.entered) walk.push({ row, before });
        }
        assert(walk.length > 1 && walk.every(({ before }) => before.active && before.actor === walk[0].before.actor && before.actor),
            'The walk needs at least two populated rows entered on the same Home and account');
        const first = walk[0].row;
        raw.on('request', capture);
        await walk.at(-1).row.scrollIntoViewIfNeeded({ timeout: 10000 });
        const away = await first.evaluate(state, root);
        assert(away.active && !away.visible, 'The walk did not leave the first populated Home row');
        const revisited = [];
        for (const { row, before } of walk.reverse()) {
            await row.scrollIntoViewIfNeeded({ timeout: 10000 });
            const after = await row.evaluate(state, root);
            assert(after.active && after.visible && after.actor === before.actor, 'The same Home row did not return for the same account');
            assert.deepEqual(after.ids, before.ids, 'The revisited Home row replaced its cards');
            revisited.push({ row: before.key, cards: after.ids.length });
        }
        // Allow an intersection callback and its queued data reads to run.
        await raw.waitForTimeout(500);
        assert.equal(calls.length, 0, 'Revisiting Home issued row data requests: ' + JSON.stringify(calls));
        assert.equal(events.length, libraryRefresh.notices, 'Native library changed during the return walk');
        return { rows: revisited, requests: calls.length, libraryRefresh };
    } finally {
        raw.off('request', capture);
        await Promise.all(rows.map(row => row.dispose()));
    }
}

module.exports.verifyRowRevisit = verifyRowRevisit;

async function homeOffHeap({ raw, base, api }) {
    const marker = 'vfHomeRow_' + require('node:crypto').randomUUID();
    const documentKey = marker + '_document', retainedKey = marker + '_control', loaderKey = marker + '_loaders';
    const rows = '.mqh-root .mqh-row[data-row]';
    const populated = '#indexPage:not(.hide) .mqh-root .mqh-row:not(.mqh-skel) .mqh-card[data-id]';
    const panel = raw.locator('.mqx-panel');
    const homeSwitch = panel.getByRole('switch', { name: 'Velvetfin home', exact: true });
    const preferences = '/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin';
    const endpoint = new URL('DisplayPreferences/velvetfin', base.endsWith('/') ? base : base + '/');
    const timeout = 20000;

    async function changeHome(from) {
        await raw.locator('.mqx-hbtn:visible').click({ timeout });
        await homeSwitch.waitFor({ state: 'visible', timeout });
        assert.equal(await homeSwitch.getAttribute('aria-checked'), from, 'Customize Home switch started in the wrong state');
        await homeSwitch.click({ timeout });
        assert.equal(await homeSwitch.getAttribute('aria-checked'), from === 'true' ? 'false' : 'true');
    }

    async function saveHome(value) {
        const [response] = await Promise.all([
            raw.waitForResponse(response => {
                const url = new URL(response.url());
                return url.origin === endpoint.origin && url.pathname === endpoint.pathname && response.request().method() === 'POST';
            }, { timeout }),
            panel.getByRole('button', { name: 'Done', exact: true }).click({ timeout })
        ]);
        assert(response.ok(), 'Home preference save returned HTTP ' + response.status());
        await panel.waitFor({ state: 'detached', timeout });
        assert.equal((await api(preferences))?.CustomPrefs?.home, value, 'Home preference did not reach Jellyfin');
    }

    await raw.locator(populated).first().waitFor({ state: 'visible', timeout });
    const initialHash = await raw.evaluate(() => location.hash);
    const cdp = await raw.context().newCDPSession(raw);
    try {
        await changeHome('true');
        const markedRows = await raw.evaluate(({ rows, marker, documentKey, retainedKey, loaderKey }) => {
            const original = [...document.querySelectorAll(rows)];
            const control = original.find(row => !row.classList.contains('mqh-skel') && row.querySelector('.mqh-card[data-id]'));
            if (!control) throw Error('Home has no populated row to retain');
            for (const row of original) Object.defineProperty(row, marker, { value: {} });
            const cards = control.closest('.mqh-root').querySelectorAll('.mqh-card[data-id]');
            const loaders = { cards: cards.length, reads: 0 };
            for (const card of cards) {
                if (Object.hasOwn(card, '_load')) throw Error('A loaded card already has a row loader');
                Object.defineProperty(card, '_load', { get() { loaders.reads++; } });
            }
            document[documentKey] = true;
            window[retainedKey] = control;
            window[loaderKey] = loaders;
            return original.length;
        }, { rows, marker, documentKey, retainedKey, loaderKey });
        await saveHome('off');
        await raw.locator('.mqh-root').first().waitFor({ state: 'detached', timeout });
        await raw.locator('#indexPage:not(.hide) #homeTab > .homeSectionsContainer').waitFor({ state: 'visible', timeout });
        const off = await raw.evaluate(({ documentKey, retainedKey, loaderKey }) => ({
            sameDocument: document[documentKey] === true, hash: location.hash,
            velvetfinHome: document.documentElement.classList.contains('mqh-home') || !!document.querySelector('.mqh-root'),
            controlDetached: window[retainedKey]?.isConnected === false, loaders: window[loaderKey]
        }), { documentKey, retainedKey, loaderKey });
        assert(off.sameDocument && off.hash === initialHash && !off.velvetfinHome && off.controlDetached,
            'Home off did not detach the original rows on the same native Home document');

        const verifyReleased = count => assert.equal(count, 0, 'Home off retained ' + count + ' marked row nodes');
        const heldRows = await countMarkedRows(cdp, marker);
        assert.throws(() => verifyReleased(heldRows), { code: 'ERR_ASSERTION', message: /^Home off retained [1-9]\d* marked row nodes/ });
        await raw.evaluate(key => { delete window[key]; }, retainedKey);
        const retainedRows = await countMarkedRows(cdp, marker);
        verifyReleased(retainedRows);

        await changeHome('false');
        await saveHome('on');
        await raw.locator(populated).first().waitFor({ state: 'visible', timeout });
        const freshRows = await raw.evaluate(({ rows, marker, documentKey, initialHash }) => {
            const current = [...document.querySelectorAll(rows)];
            if (document[documentKey] !== true || location.hash !== initialHash || current.some(row => Object.hasOwn(row, marker))) return 0;
            return current.length;
        }, { rows, marker, documentKey, initialHash });
        assert(freshRows > 0, 'Home on did not render fresh rows on the same document');
        assert(off.loaders.cards > 0, 'The retired Home had no loaded cards to monitor');
        assert.equal(off.loaders.reads, 0, 'Home teardown inspected row loaders on ' + off.loaders.cards + ' loaded cards');
        return { passed: true, markedRows, heldRows, retainedRows, freshRows, cardLoaders: off.loaders };
    } finally {
        await raw.evaluate(({ documentKey, retainedKey, loaderKey }) => {
            delete window[retainedKey];
            delete document[documentKey];
            delete window[loaderKey];
        }, { documentKey, retainedKey, loaderKey });
        await cdp.detach();
    }
}

async function countMarkedRows(cdp, marker) {
    await cdp.send('HeapProfiler.collectGarbage');
    const chunks = [];
    const capture = ({ chunk }) => chunks.push(chunk);
    cdp.on('HeapProfiler.addHeapSnapshotChunk', capture);
    try {
        await cdp.send('HeapProfiler.takeHeapSnapshot');
    } finally {
        cdp.off('HeapProfiler.addHeapSnapshotChunk', capture);
    }
    let heap;
    try { heap = JSON.parse(chunks.join('')); }
    catch { throw Error('Chromium returned an invalid heap snapshot'); }
    const { edge_fields: fields, edge_types: types } = heap.snapshot?.meta || {};
    const kind = fields?.indexOf('type'), name = fields?.indexOf('name_or_index');
    const property = types?.[kind]?.indexOf('property');
    if (!(kind >= 0 && name >= 0 && property >= 0 && Array.isArray(heap.strings) &&
        Array.isArray(heap.edges) && heap.edges.length > 0 && heap.edges.length % fields.length === 0 &&
        heap.snapshot.edge_count === heap.edges.length / fields.length)) throw Error('Chromium heap snapshot has no usable property edges');
    let retained = 0;
    for (let edge = 0; edge < heap.edges.length; edge += fields.length) {
        if (heap.edges[edge + kind] === property && heap.strings[heap.edges[edge + name]] === marker) retained++;
    }
    return retained;
}
