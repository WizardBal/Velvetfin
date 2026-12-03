'use strict';
// How long a library page takes, three ways: a reload of its URL, opening it from a settled Home,
// and opening it a moment after Home first appears, while Home's own work may still be running.
// Reports when cards appear, when the on-screen artwork is done, and the requests made.
function libraryState(measureTime = false) {
    // jellyfin-web 12 draws library cards with data-id; Home's own cards live inside .mqh-root.
    const inView = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    const cards = [...document.querySelectorAll('.card[data-id], .card[data-type]')].filter(n => !n.closest('.mqh-root') && inView(n));
    const done = cards.filter(card => {
        const content = card.querySelector('.cardContent');
        if (!content) return false;
        const image = content.querySelector('img');
        if (image) return image.complete && image.naturalWidth > 0;
        // The older card writes its loaded image onto the artwork node as a background.
        return [content, content.querySelector('.cardImageContainer'), content.querySelector('.cardImage')]
            .some(node => node?.style.backgroundImage && node.style.backgroundImage !== 'none');
    }).length;
    const state = { cards: cards.length, done, pending: cards.length - done, total: document.querySelectorAll('.card').length };
    if (measureTime) state.observedAt = performance.now();
    return state;
}

function markLibraryNavigation({ hash, homeObserved, observeCardForMs = 0 }) {
    window.__lib.stopCardObservation?.();
    const navigation = { homeObserved, dispatched: performance.now(), routeChanged: null };
    window.__lib.navigation = navigation;
    window.addEventListener('hashchange', event => {
        if (new URL(event.newURL).hash === hash) navigation.routeChanged = performance.now();
    }, { once: true });
    if (observeCardForMs > 0) {
        navigation.firstCardDom = null;
        navigation.firstCardFrame = null;
        const cardSelector = '.itemsContainer .card[data-id][data-type="Movie"]';
        const selector = '#moviesPage ' + cardSelector;
        const existing = new WeakSet(document.querySelectorAll(selector));
        const candidates = new Map();
        const waitingForVisibility = new Set();
        const eligible = card => card.isConnected && card.dataset.id && !existing.has(card) && card.matches(selector) &&
            !card.closest('.mqh-root, .hide, [hidden], [aria-hidden="true"]');
        const visible = card => card.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        let requestedFrame = null;
        const intersections = new IntersectionObserver(recordFrame, { threshold: [0, Number.EPSILON] });
        const observer = new MutationObserver(records => {
            const page = document.getElementById('moviesPage');
            if (page && records.some(({ target }) => page.contains(target) || target.contains(page))) observe();
        });
        const deadline = setTimeout(stop, observeCardForMs);
        function stop() {
            observer.disconnect();
            intersections.disconnect();
            intersections.takeRecords();
            window.removeEventListener('hashchange', observe);
            clearTimeout(deadline);
            if (requestedFrame !== null) cancelAnimationFrame(requestedFrame);
            delete window.__lib.stopCardObservation;
        }
        function observe() {
            if (location.hash !== hash) { stop(); return; }
            const at = performance.now();
            for (const card of candidates.keys()) {
                if (eligible(card)) continue;
                candidates.delete(card);
                waitingForVisibility.delete(card);
                intersections.unobserve(card);
            }
            for (const card of document.getElementById('moviesPage')?.querySelectorAll(cardSelector) || []) {
                if (!eligible(card) || candidates.has(card)) continue;
                candidates.set(card, at);
                intersections.observe(card);
            }
        }
        function recordFrame(entries) {
            if (location.hash !== hash) { stop(); return; }
            for (const entry of entries) {
                const card = entry.target;
                if (!candidates.has(card) || !eligible(card)) continue;
                if (!entry.isIntersecting || entry.intersectionRect.width <= 0 || entry.intersectionRect.height <= 0) {
                    waitingForVisibility.delete(card);
                    continue;
                }
                if (!visible(card)) {
                    waitingForVisibility.add(card);
                    continue;
                }
                const { x, y, width, height } = entry.boundingClientRect;
                const itemId = card.dataset.id;
                navigation.firstCardDom = { at: candidates.get(card), itemId, hash };
                // The rendering cycle supplies the intersection time and geometry after layout.
                navigation.firstCardFrame = { at: entry.time, itemId, hash, box: { x, y, width, height } };
                stop();
                return;
            }
            if (waitingForVisibility.size && requestedFrame === null) requestedFrame = requestAnimationFrame(recheckVisibility);
        }
        function recheckVisibility() {
            requestedFrame = null;
            if (location.hash !== hash) { stop(); return; }
            for (const card of waitingForVisibility) {
                if (!eligible(card)) {
                    waitingForVisibility.delete(card);
                    continue;
                }
                if (!visible(card)) continue;
                waitingForVisibility.delete(card);
                // A CSS fade can finish without changing the intersection or mutating the DOM.
                intersections.unobserve(card);
                intersections.observe(card);
            }
            if (waitingForVisibility.size) requestedFrame = requestAnimationFrame(recheckVisibility);
        }
        window.__lib.stopCardObservation = stop;
        window.addEventListener('hashchange', observe);
        observer.observe(document.body, { childList: true, subtree: true, attributes: true,
            attributeFilter: ['class', 'hidden', 'aria-hidden', 'style', 'data-id', 'data-type'] });
    }
    location.hash = hash;
}

function libraryTiming(libraryId) {
    const navigation = window.__lib.navigation;
    if (!navigation) return null;
    const items = [];
    for (const resource of performance.getEntriesByType('resource')) {
        if (resource.startTime < navigation.dispatched) continue;
        const url = new URL(resource.name);
        if (url.origin !== location.origin || !/\/Items$/i.test(url.pathname)) continue;
        const parentId = url.searchParams.get('ParentId') || url.searchParams.get('parentId');
        const limit = url.searchParams.get('Limit') || url.searchParams.get('limit');
        items.push({ library: parentId === libraryId, limit, start: resource.startTime, end: resource.responseEnd });
    }
    return { ...navigation, items };
}

module.exports = async ({ raw, base, api, sleep, ids }) => {
    const cdp = await raw.context().newCDPSession(raw);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    const latency = Number(process.env.VF_LATENCY || 0);
    if (latency) await cdp.send('Network.emulateNetworkConditions', { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
    await raw.addInitScript(() => {
        window.__lib = { lcp: [], navigation: null };
        performance.setResourceTimingBufferSize(2000);
        new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lib.lcp.push({ t: Math.round(e.startTime), el: e.element ? e.element.tagName + '.' + String(e.element.className).slice(0, 24) : null }); }).observe({ type: 'largest-contentful-paint', buffered: true });
    });
    const route = 'web/#/movies?topParentId=' + ids.movies + '&collectionType=movies';
    const hash = route.replace('web/', '');
    async function watch(start, limit = 12000) {
        const t0 = Date.now();
        let firstCards = null, allArt = null, last = null;
        let cardsObserved = null, artworkObserved = null;
        await start(limit);
        while (Date.now() - t0 < limit) {
            const s = await raw.evaluate(libraryState, true).catch(() => null);
            if (s) {
                const { observedAt, ...state } = s;
                last = state;
                if (firstCards === null && s.cards) {
                    firstCards = Date.now() - t0;
                    cardsObserved = observedAt;
                }
                if (s.cards && !s.pending) {
                    allArt = Date.now() - t0;
                    artworkObserved = observedAt;
                }
                if (allArt !== null) break;
            }
            await sleep(15);
        }
        const timing = await raw.evaluate(libraryTiming, ids.movies);
        const browserClock = { ...timing, cardsObserved, artworkObserved };
        if (timing?.firstCardFrame && cardsObserved !== null) browserClock.frameToPoll = cardsObserved - timing.firstCardFrame.at;
        return { firstCards, allArt, last, browserClock };
    }
    const runs = [];
    const record = async (mode, go) => {
        const calls = [], images = [];
        const on = r => {
            const u = new URL(r.url());
            if (/\/web\//.test(u.pathname)) return;
            if (/\/Images\//.test(u.pathname)) { images.push(Date.now()); return; }
            calls.push(u.pathname.replace(/[0-9a-f]{32}/g, ':id') + '|' + (u.searchParams.get('Limit') || u.searchParams.get('limit') || ''));
        };
        raw.on('request', on);
        const t = await go();
        const lcp = await raw.evaluate(() => window.__lib.lcp.slice(-1)[0] || null).catch(() => null);
        await sleep(800);
        raw.off('request', on);
        runs.push(Object.assign({ mode, lcp, api: calls.length, images: images.length, top: calls.slice(0, 40) }, t));
    };
    for (let i = 0; i < 3; i++) {
        await record('reload', async () => { await raw.goto('about:blank'); return watch(() => raw.goto(new URL(route, base).toString())); });
        for (const mode of ['settled', 'hurried']) await record(mode, async () => {
            await raw.goto('about:blank'); await raw.goto(new URL('web/#/home', base).toString());
            await raw.waitForSelector('.mqh-row:not(.mqh-skel) .mqh-card[data-id]', { timeout: 20000 });
            const homeObserved = await raw.evaluate(() => performance.now());
            if (mode === 'settled') await sleep(6000);
            return watch(limit => raw.evaluate(markLibraryNavigation, { hash, homeObserved, observeCardForMs: mode === 'settled' ? limit : 0 }));
        });
    }
    return runs;
};
module.exports.libraryState = libraryState;
module.exports.markLibraryNavigation = markLibraryNavigation;
module.exports.libraryTiming = libraryTiming;
