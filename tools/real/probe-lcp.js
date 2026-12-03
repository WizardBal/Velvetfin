'use strict';
// The owner's metric: Largest Contentful Paint on a Home reload, plus every API call made before it.
module.exports = async context => {
    if (['1', 'items'].includes(process.env.VF_VIEWS_RECOVERY)) return browseViewsRecovery(context);
    if (process.env.VF_MEMBERSHIP === '1') return membership(context);
    if (process.env.VF_HOME_SHIMMER === '1') return homeShimmer(context);
    const { raw, base, sleep } = context;
    const cdp = await raw.context().newCDPSession(raw);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await raw.addInitScript(() => { window.__lcp = []; new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp.push({ t: Math.round(e.startTime), el: e.element ? e.element.tagName + '.' + String(e.element.className).slice(0, 30) : null, url: (e.url || '').slice(-60) }); }).observe({ type: 'largest-contentful-paint', buffered: true }); });
    const runs = [];
    for (let i = 0; i < 3; i++) {
        const calls = [], t0 = Date.now();
        const on = r => { const u = new URL(r.url()); if (/\/(Items|UserViews|UserItems|Shows|Users)/.test(u.pathname) && !/Images/.test(u.pathname)) calls.push({ t: Date.now() - t0, limit: u.searchParams.get('Limit') || u.searchParams.get('limit'), types: u.searchParams.get('IncludeItemTypes') }); };
        raw.on('request', on);
        await raw.goto('about:blank');
        await raw.goto(new URL('web/#/home', base).toString());
        await sleep(9000);
        raw.off('request', on);
        const lcp = await raw.evaluate(() => window.__lcp);
        const last = lcp[lcp.length - 1] || {};
        runs.push({ lcp: last.t, el: last.el, calls: calls.length, limit500: calls.filter(c => c.limit === '500').length, big: calls.filter(c => Number(c.limit) >= 500).length, lastCallAt: Math.max(0, ...calls.map(c => c.t)) });
    }
    return runs;
};

// Observe pre-ready Home styles outside the timed LCP measurement.
async function homeShimmer({ raw, base }) {
    const media = '(prefers-reduced-motion: reduce)';
    const original = await raw.evaluate(media => matchMedia(media).matches ? 'reduce' : 'no-preference', media);
    await raw.addInitScript(media => {
        if (!location.hash.startsWith('#/home')) return;
        const rows = {}, targets = { hero: '.mqh-hero.is-loading', row: '.mqh-skel .mqh-art' };
        const observer = new MutationObserver(() => {
            for (const [name, selector] of Object.entries(targets)) {
                if (rows[name]) continue;
                const node = document.querySelector(selector);
                if (!node) continue;
                const { animationName, animationIterationCount, animationDuration, animationDelay, transitionProperty } = getComputedStyle(node);
                if (animationName === 'mqh-shimmer') rows[name] = { animationName, animationIterationCount, animationDuration, animationDelay, transitionProperty };
            }
            if (rows.hero && rows.row) observer.disconnect();
        });
        window.__vfHomeShimmer = { reduced: matchMedia(media).matches, rows };
        observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    }, media);
    const results = {};
    try {
        for (const preference of ['reduce', 'no-preference']) {
            await raw.emulateMedia({ reducedMotion: preference });
            await raw.goto('about:blank');
            await raw.goto(new URL('web/#/home', base).href);
            await raw.locator('.mqh-root .mqh-card[data-id]').first().waitFor({ state: 'visible', timeout: 30000 });
            const sample = await raw.evaluate(() => window.__vfHomeShimmer);
            const expected = preference === 'reduce' ? '1' : 'infinite';
            if (sample?.reduced !== (preference === 'reduce') || !sample.rows.hero || !sample.rows.row ||
                Object.values(sample.rows).some(row => row.animationIterationCount !== expected ||
                    preference === 'reduce' && (parseFloat(row.animationDuration) > 0.00001 || parseFloat(row.animationDelay) !== 0 || row.transitionProperty !== 'none'))) {
                throw Error('Unexpected native Home shimmer state: ' + JSON.stringify({ preference, sample }));
            }
            sample.featured = await raw.locator('.mqh-slide.is-active .mqh-slide-body > *, .mqh-slide.is-active .mqh-slide-art img').evaluateAll(nodes => nodes.map(node => {
                const { animationName, animationDuration, animationDelay } = getComputedStyle(node);
                return { animationName, animationDuration, animationDelay };
            }));
            if (sample.featured.length < 3 || preference === 'reduce' && sample.featured.some(node =>
                parseFloat(node.animationDuration) > 0.00001 || parseFloat(node.animationDelay) !== 0)) {
                throw Error('Unexpected native Featured motion: ' + JSON.stringify({ preference, featured: sample.featured }));
            }
            sample.featuredDrift = await raw.locator('.mqh-slide.is-active .mqh-slide-art img').evaluate(image => {
                const { animationName, animationDuration } = getComputedStyle(image);
                return { name: animationName, seconds: Number.parseFloat(animationDuration),
                    motionOff: document.documentElement.classList.contains('mqh-still') };
            });
            const drift = sample.featuredDrift;
            const expectedDrift = preference === 'reduce' ? drift.motionOff && drift.name === 'none' :
                !drift.motionOff && drift.name === 'mqh-drift' && drift.seconds > 0.00001;
            if (!expectedDrift) throw Error('Unexpected native Featured image drift: ' + JSON.stringify({ preference, drift }));
            sample.visibility = await raw.evaluate(() => {
                const home = document.querySelector('#homeTab > .mqh-root');
                const read = nodes => [...nodes].map(node => ({ className: node.className, display: getComputedStyle(node).display }));
                return { attached: !!home,
                    native: read(document.querySelectorAll('#homeTab > .sections, #homeTab > .homeSectionsContainer')),
                    ownedHidden: home ? read(home.querySelectorAll('[hidden]')) : [] };
            });
            if (!sample.visibility.attached || !sample.visibility.native.length || !sample.visibility.ownedHidden.length ||
                [...sample.visibility.native, ...sample.visibility.ownedHidden].some(node => node.display !== 'none')) {
                throw Error('Native Home suppression or owned hidden controls changed: ' + JSON.stringify(sample.visibility));
            }
            results[preference] = sample;
        }
    } finally { await raw.emulateMedia({ reducedMotion: original }); }
    return results;
}

// L-23: exercise the Browse entry point against a failed native library list.
async function browseViewsRecovery({ raw, base, api }) {
    const verifyItemFailure = process.env.VF_VIEWS_RECOVERY === 'items';
    const hiddenNames = String(process.env.VF_HIDDEN || '').split(',').filter(Boolean);
    const views = (await api('/UserViews?userId={uid}')).Items;
    const hidden = views.filter(view => hiddenNames.includes(view.Name));
    if (!hidden.length) throw Error('Browse views recovery requires hidden libraries');
    const visibleParents = views.filter(view => !hiddenNames.includes(view.Name) &&
        (!view.CollectionType || ['movies', 'tvshows', 'mixed', 'homevideos', 'musicvideos'].includes(view.CollectionType)));
    if (verifyItemFailure && visibleParents.length !== 2) throw Error('Item failure recovery requires two visible native parents');
    const visible = new Set(), visibleItems = [], hiddenItems = [];
    for (const view of [...visibleParents, ...(verifyItemFailure ? hidden : [])]) {
        const result = await api('/Items?userId={uid}&ParentId=' + view.Id + '&Recursive=true&IncludeItemTypes=Movie,Series&Limit=5000&EnableImages=false&EnableTotalRecordCount=true');
        if (result.Items.length !== result.TotalRecordCount) throw Error('Browse recovery needs a complete native title set');
        if (hidden.includes(view)) hiddenItems.push(...result.Items);
        else for (const item of result.Items) { visible.add(item.Id); visibleItems.push(item); }
    }
    const visibleItem = visibleItems[0], hiddenItem = hiddenItems.find(item => !visible.has(item.Id));
    let assetMatches, expose;
    if (verifyItemFailure) {
        if (!visibleItem || !hiddenItem) throw Error('Item failure recovery requires native visible and hidden-only titles');
        const assetUrl = await raw.evaluate(() => {
            const urls = [...document.scripts].map(node => node.src).filter(url => url && /\/velvetfin\.js$/i.test(new URL(url).pathname));
            if (urls.length !== 1) throw Error('Expected one actual Velvetfin runtime asset');
            return urls[0];
        });
        if (new URL(assetUrl).origin !== new URL(base).origin) throw Error('Runtime asset belongs to another server');
        const asset = await raw.request.get(assetUrl);
        if (asset.status() !== 200) throw Error('Native runtime asset could not be read');
        const { injectRuntimeExports } = require('../source-fixture.cjs');
        const exposedSource = injectRuntimeExports(await asset.text(), 'window.__vfItemRead = { Data, Visibility, Items };');
        assetMatches = url => url.href === assetUrl;
        expose = route => route.fulfill({ response: asset, body: exposedSource });
        await raw.route(assetMatches, expose);
    }
    let failedViews = 0;
    const routes = /\/(?:UserViews|Users\/[^/]+\/Views)(?:\?|$)/i;
    const fail = route => {
        if (new URL(route.request().url()).origin !== new URL(base).origin) return route.fallback();
        failedViews++;
        return route.fulfill({ status: 503, contentType: 'application/json', body: '{}' });
    };
    const cards = '.mqh-browse .mqh-grid .mqh-card[data-id]';
    const retry = raw.locator('.mqh-browse').getByRole('button', { name: 'Retry', exact: true });
    try {
        await raw.route(routes, fail);
        try {
            await raw.goto('about:blank');
            await raw.goto(new URL('web/#/home?mq=latestShows', base).toString());
            await retry.waitFor({ state: 'visible', timeout: 30000 });
            if (!failedViews || await raw.locator(cards).count()) throw Error('Unavailable library list published Browse items');
        } finally {
            await raw.unroute(routes, fail);
        }
        // A fresh Browse navigation reloads the library list after service recovers.
        await raw.reload();
        await raw.locator(cards).first().waitFor({ state: 'visible', timeout: 20000 });
        const ids = await raw.locator(cards).evaluateAll(nodes => nodes.map(node => node.dataset.id));
        if (!ids.length || ids.some(id => !visible.has(id)) || new Set(ids).size !== ids.length) {
            throw Error('Recovered Browse page contains unauthorized or duplicate titles');
        }
        const recovered = { passed: true, failedViews, recoveredCards: ids.length, visibleTitles: visible.size };
        if (!verifyItemFailure) return recovered;
        const actor = await raw.evaluate(() => window.__vfItemRead.Data.scope().uid);
        const requestedIds = visibleItem.Id + ',' + hiddenItem.Id, failedParent = visibleParents[1].Id;
        const reads = [], itemsPath = new URL('Items', base).pathname;
        const itemMatches = url => url.origin === new URL(base).origin && url.pathname === itemsPath &&
            url.searchParams.get('userId') === actor && url.searchParams.get('Ids') === requestedIds &&
            visibleParents.some(view => view.Id === url.searchParams.get('ParentId'));
        const respond = route => {
            if (route.request().method() !== 'GET') return route.fallback();
            const parent = new URL(route.request().url()).searchParams.get('ParentId');
            const status = parent === failedParent ? 503 : 200;
            reads.push({ parent, status });
            return route.fulfill({ status, contentType: 'application/json',
                body: JSON.stringify(status === 503 ? {} : { Items: [hiddenItem], TotalRecordCount: 1 }) });
        };
        await raw.route(itemMatches, respond);
        let itemFailure;
        try {
            itemFailure = await raw.evaluate(async ({ actor, requestedIds, failedParent, hiddenId }) => {
                const { Data, Items } = window.__vfItemRead, query = Data.query;
                let originalFailure, thrown, rejected = false, returned;
                if (Items.has(hiddenId)) throw Error('Hidden-only title was already published');
                Data.query = async function (params, ...args) {
                    try { return await query.call(this, params, ...args); }
                    catch (error) {
                        if (params.Ids === requestedIds && params.ParentId === failedParent) originalFailure = { error };
                        throw error;
                    }
                };
                try {
                    try {
                        returned = await Data.items({ Ids: requestedIds, IncludeItemTypes: 'Movie,Series', Recursive: true, Limit: 17 });
                    } catch (error) { rejected = true; thrown = error; }
                    return { rejected, originalReason: !!originalFailure && thrown === originalFailure.error,
                        hiddenPublished: Items.has(hiddenId), sameActor: Data.scope().uid === actor,
                        returnedCount: Array.isArray(returned) ? returned.length : null };
                } finally { Data.query = query; }
            }, { actor, requestedIds, failedParent, hiddenId: hiddenItem.Id });
        } finally { await raw.unroute(itemMatches, respond); }
        if (reads.length !== 2 || new Set(reads.map(read => read.parent)).size !== 2 ||
            !itemFailure.rejected || !itemFailure.originalReason || itemFailure.hiddenPublished || !itemFailure.sameActor) {
            throw Error('Hidden-only response concealed a failed native sibling: ' + JSON.stringify({ reads, itemFailure }));
        }
        return { ...recovered, itemFailure };
    } finally {
        if (assetMatches) {
            await raw.unroute(assetMatches, expose);
            await raw.evaluate(() => { delete window.__vfItemRead; });
        }
    }
}

function observeLibraryChanges(raw, base, mark) {
    const expected = new URL('socket', base.endsWith('/') ? base : base + '/');
    expected.protocol = expected.protocol === 'https:' ? 'wss:' : 'ws:';
    const listeners = new Map(), events = [];
    const onSocket = socket => {
        const url = new URL(socket.url());
        if (url.origin !== expected.origin || url.pathname !== expected.pathname) return;
        const onFrame = frame => {
            let message;
            try { message = JSON.parse(String(frame.payload)); } catch { return; }
            if (message?.MessageType !== 'LibraryChanged') return;
            const count = name => Array.isArray(message.Data?.[name]) ? message.Data[name].length : 0;
            events.push({ ...mark(), added: count('ItemsAdded'), removed: count('ItemsRemoved'), updated: count('ItemsUpdated') });
        };
        listeners.set(socket, onFrame);
        socket.on('framereceived', onFrame);
    };
    raw.on('websocket', onSocket);
    return {
        events,
        stop() {
            raw.off('websocket', onSocket);
            for (const [socket, onFrame] of listeners) socket.off('framereceived', onFrame);
        }
    };
}

module.exports.observeLibraryChanges = observeLibraryChanges;

function completeInventory(counts, batch, inventoryIds) {
    return counts.every(parent => {
        const windows = batch.filter(page => page.parent === parent.id), seen = new Set();
        return windows.length === parent.pages && windows.every((page, index) => {
            const ids = inventoryIds.get(page);
            if (page.method !== 'GET' || page.hasIdsFilter || page.limit !== 5000 || page.start !== index * 5000 ||
                page.status !== 200 || page.error || !page.jsonBytes || !page.wireBodyBytes || page.total !== parent.titles ||
                ids?.length !== Math.min(5000, parent.titles - page.start)) return false;
            for (const id of ids) {
                if (typeof id !== 'string' || !id.trim() || seen.has(id)) return false;
                seen.add(id);
            }
            return true;
        });
    });
}

const membershipRowVisits = [31000, 53250, 75500, 97750, 120000];

function batchedViewOperation(request) {
    let queries;
    try { queries = JSON.parse(request.postData()); } catch { return null; }
    if (!Array.isArray(queries) || queries.length < 1 || queries.length > 8) return null;
    const index = queries.findIndex(query => query?.operation === 'UserViews');
    if (index < 0 || queries.findLastIndex(query => query?.operation === 'UserViews') !== index) return null;
    const parameters = queries[index].parameters;
    if (!parameters || Array.isArray(parameters) || typeof parameters !== 'object' || Object.keys(parameters).length) return null;
    return { index, length: queries.length };
}

function readViewItems(body, operation) {
    const response = JSON.parse(body.toString('utf8'));
    if (!operation) return response.Items;
    if (Array.isArray(response) && response.length === operation.length && response[operation.index]?.status === 200) {
        return response[operation.index].body?.Items;
    }
    return undefined;
}

function assessMembership(counts, expectedPages, pages, inventoryIds, stages, viewReads, libraryChanges) {
    const errors = [], generations = [];
    const [cold, firstRow] = stages;
    if (stages.length !== 6) errors.push('fewer than five rendered row visits');
    if (stages.at(-1)?.at - cold?.at < membershipRowVisits.at(-1)) errors.push('membership scroll observation ended before two minutes');
    if (!expectedPages || (cold?.inventoryPages ?? 0) < expectedPages) {
        errors.push('cold Home missed its complete library budget');
        return { errors, generations };
    }
    for (let offset = 0; offset < pages.length; offset += expectedPages) {
        const batch = pages.slice(offset, offset + expectedPages), first = batch[0].seq;
        const end = Math.max(...batch.map(page => page.finishedSeq ?? Infinity));
        const previous = generations.at(-1);
        if (batch.length !== expectedPages || end >= (offset === 0 ? cold.seq : firstRow?.seq ?? 0) ||
            !completeInventory(counts, batch, inventoryIds)) {
            errors.push('membership generation missed or exceeded its complete parent windows');
            break;
        }
        // A real change can invalidate an in-flight inventory before Home settles.
        // Its replacement still needs fresh views and must start after that inventory ends.
        const change = previous && libraryChanges.findLast(event => event.seq > previous.firstSeq && event.seq < first);
        const views = viewReads.findLast(row => row.seq > (change?.seq ?? 0) && row.finishedSeq < first &&
            row.status === 200 && !row.error && row.libraryViewsMatch);
        if (!previous && !views) {
            errors.push('cold Home membership needs a complete matching library view read');
            break;
        }
        if (previous && (!change || !views || first <= previous.finishedSeq ||
            libraryChanges.some(event => event.seq > views.seq && event.seq < end))) {
            errors.push('membership repeated without a proven native LibraryChanged refresh');
            break;
        }
        generations.push({ firstSeq: first, finishedSeq: end, pages: batch.length,
            notificationSeq: change?.seq ?? null, viewsSeq: views?.seq ?? null });
    }
    return { errors, generations };
}

// F-02/T-PERF-2: measure cold Home and five row visits over two minutes.
// Counts and wire bytes are separate from the LCP samples.
async function membership({ raw, base, api, sleep, now = () => performance.now() }) {
    const hiddenNames = (process.env.VF_HIDDEN || '').split(',').filter(Boolean);
    if (!hiddenNames.length) throw Error('membership probe needs VF_HIDDEN');
    const views = (await api('/UserViews?userId={uid}')).Items;
    const included = v => !hiddenNames.includes(v.Name) && (!v.CollectionType || ['movies','tvshows','homevideos','musicvideos','mixed'].includes(v.CollectionType));
    const visible = views.filter(included);
    const visibleIds = new Set(visible.map(view => view.Id));
    const catalogMode = process.env.VF_CATALOG_PAGING;
    const counts = [];
    for (const view of visible) {
        const result = await api('/Items?userId={uid}&ParentId=' + view.Id + '&Recursive=true&IncludeItemTypes=Movie,Series,Video,MusicVideo&Limit=1&EnableImages=false&EnableUserData=false&EnableTotalRecordCount=true');
        if (!Number.isSafeInteger(result.TotalRecordCount) || result.TotalRecordCount < 0) throw Error('native library count missing');
        const count = { id: view.Id, titles: result.TotalRecordCount, pages: Math.max(1, Math.ceil(result.TotalRecordCount / 5000)) };
        if (catalogMode === 'two') {
            const catalog = await api('/Items?userId={uid}&ParentId=' + view.Id + '&Recursive=true&IncludeItemTypes=Movie,Series&Limit=1&EnableImages=false&EnableUserData=false&EnableTotalRecordCount=true');
            if (!Number.isSafeInteger(catalog.TotalRecordCount)) throw Error('native catalog count missing');
            count.catalogTitles = catalog.TotalRecordCount;
        }
        counts.push(count);
    }
    const expectedPages = counts.reduce((n, v) => n + v.pages, 0), calls = [], pending = [], stages = [];
    const start = now(), byRequest = new Map(), catalogIds = new Map(), inventoryIds = new Map();
    const homeReads = new URL('Velvetfin/HomeReads', base), operations = new Map();
    let seq = 0;
    const mark = () => ({ at: now() - start, seq: ++seq });
    let catalogDuplicates = 0;
    const onRequest = request => {
        const u = new URL(request.url());
        if (u.origin !== homeReads.origin || /Images/.test(u.pathname)) return;
        const method = request.method(), batched = u.pathname === homeReads.pathname && method === 'POST';
        if (!batched && !/\/(Items|UserViews|UserItems|Shows|Users)(?:\/|$)/.test(u.pathname)) return;
        const q = u.searchParams, operation = batched ? batchedViewOperation(request) : null;
        const row = { ...mark(), path: u.pathname, method, parent: q.get('ParentId'), start: Number(q.get('StartIndex') || 0), limit: Number(q.get('Limit') || 0),
            hasIdsFilter: q.has('Ids'),
            libraryViews: Boolean(operation) || method === 'GET' && /\/(?:UserViews|Users\/[^/]+\/Views)$/i.test(u.pathname),
            inventory: q.get('IncludeItemTypes') === 'Movie,Series,Video,MusicVideo' && q.get('EnableImages') === 'false' && q.get('EnableUserData') === 'false' && q.get('EnableTotalRecordCount') === 'true', catalog: q.get('IncludeItemTypes') === 'Movie,Series' && (q.get('Fields') || '').split(',').includes('Studios') && (q.get('Fields') || '').split(',').includes('Tags'), jsonBytes: 0, wireBodyBytes: 0 };
        if (operation) {
            operations.set(row, operation);
            row.viewOperation = operation.index;
        }
        calls.push(row); byRequest.set(request, row);
    };
    const onResponse = response => {
        const row = byRequest.get(response.request()); if (!row) return;
        pending.push((async () => {
            row.status=response.status(); const body=await response.body(); row.jsonBytes=body.length;
            row.wireBodyBytes=(await response.request().sizes()).responseBodySize;
            if (row.inventory) {
                const inventory = JSON.parse(body.toString('utf8'));
                if (!Array.isArray(inventory.Items)) throw Error('inventory response has no items');
                row.total = inventory.TotalRecordCount;
                row.returned = inventory.Items.length;
                inventoryIds.set(row, inventory.Items.map(item => item?.Id));
            }
            if (row.libraryViews) {
                const views = readViewItems(body, operations.get(row));
                if (!Array.isArray(views)) throw Error('library view response has no items');
                const ids = new Set(views.filter(included).map(view => view.Id));
                row.libraryViewsMatch = ids.size === visibleIds.size && views.length === new Set(views.map(view => view.Id)).size &&
                    [...visibleIds].every(id => ids.has(id));
            }
            if (row.catalog) {
                const items=JSON.parse(body.toString('utf8')).Items;
                if (!Array.isArray(items)) throw Error('catalog response has no items');
                row.returned=items.length;
                const seen=catalogIds.get(row.parent) || new Set();catalogIds.set(row.parent,seen);
                for(const item of items) { if(seen.has(item.Id))catalogDuplicates++;seen.add(item.Id); }
            }
        })().catch(error => { row.error=String(error.message || error); }));
    };
    const onRequestFinished = request => {
        const row = byRequest.get(request);
        if (!row || !(row.inventory || row.libraryViews)) return;
        const finished = mark();
        row.finishedSeq = finished.seq;
        row.finishedAt = finished.at;
    };
    const inventory = () => calls.filter(c => c.inventory);
    const stage = name => stages.push({ name, ...mark(), requests: calls.length, inventoryPages: inventory().length });
    const libraryChanges = observeLibraryChanges(raw, base, mark);
    raw.on('request', onRequest); raw.on('response', onResponse);
    raw.on('requestfinished', onRequestFinished);
    try {
        await raw.goto('about:blank');
        await raw.goto(new URL('web/#/home', base).toString());
        await raw.waitForSelector('.mqh-root .mqh-row .mqh-card[data-id]', { timeout: 30000 });
        await raw.waitForLoadState('networkidle', { timeout: 30000 });
        stage('Home');
        await sleep(membershipRowVisits[0]);
        const keys = await raw.evaluate(() => [...document.querySelectorAll('.mqh-root .mqh-row[data-row]')].filter(n => !n.hidden && !['libraries','services'].includes(n.dataset.row)).map(n => n.dataset.row));
        for (const key of keys) {
            const delay = membershipRowVisits[stages.length - 1];
            if (delay === undefined) break;
            const remaining = Math.ceil(stages[0].at + delay - (now() - start));
            if (remaining > 0) await sleep(remaining);
            const escaped = await raw.evaluate(key => CSS.escape(key), key);
            const row = raw.locator('.mqh-root .mqh-row[data-row="' + escaped + '"]');
            if (!(await row.isVisible())) continue;
            await row.scrollIntoViewIfNeeded({ timeout: 10000 });
            await raw.waitForFunction(key => { const n=document.querySelector('.mqh-root .mqh-row[data-row="'+CSS.escape(key)+'"]');return n && !n.classList.contains('mqh-skel'); }, key, { timeout: 15000 });
            if (!(await row.locator('.mqh-card[data-id]').count())) continue;
            await raw.waitForLoadState('networkidle', { timeout: 20000 }); stage(key);
        }
    } finally {
        raw.off('request', onRequest); raw.off('response', onResponse);
        raw.off('requestfinished', onRequestFinished);
        libraryChanges.stop();
        await Promise.all(pending);
    }
    const pages = inventory(), budget = { titles: counts.reduce((n,v)=>n+v.titles,0), expectedPages, actualPages: pages.length,
        jsonBytes: pages.reduce((n,c)=>n+c.jsonBytes,0), wireBodyBytes: pages.reduce((n,c)=>n+c.wireBodyBytes,0), laterInventoryPages: pages.length-stages[0]?.inventoryPages };
    const { errors, generations } = assessMembership(counts, expectedPages, pages, inventoryIds, stages,
        calls.filter(call => call.libraryViews), libraryChanges.events);
    if (calls.some(c => c.limit >= 100000)) errors.push('unbounded library request');
    if (pages.some(c => c.status !== 200 || !c.jsonBytes || !c.wireBodyBytes)) errors.push('membership response missing or failed');
    const catalogCalls=calls.filter(c=>c.catalog), catalog={ requests:catalogCalls.length, returned:catalogCalls.reduce((n,c)=>n+(c.returned || 0),0), duplicateRows:catalogDuplicates,
        wireBodyBytes:catalogCalls.reduce((n,c)=>n+c.wireBodyBytes,0), windows:catalogCalls.map(c=>({parent:c.parent,start:c.start,limit:c.limit,returned:c.returned})) };
    if(catalogMode==='1') {
        if(counts.length!==1) errors.push('single-parent catalog check needs exactly one visible title library');
        if(catalog.returned!==budget.titles || catalog.duplicateRows || catalogCalls.some(c=>c.limit!==1000 || c.status!==200 || c.error)) errors.push('catalog reread, omitted titles or used a growing source window');
        if(catalogCalls.length!==Math.floor(budget.titles/1000)+1 || catalogCalls.some((c,i)=>c.start!==i*1000)) errors.push('catalog source cursor did not advance linearly');
    }
    if (catalogMode === 'two') {
        const parents = new Set(counts.map(count => count.id));
        if (counts.length !== 2 || counts.some(count => count.catalogTitles <= 0)) errors.push('two-parent catalog check needs exactly two populated visible title libraries');
        if (catalog.duplicateRows || catalogCalls.some(call => !parents.has(call.parent) || call.limit !== 1000 || call.status !== 200 || call.error)) {
            errors.push('catalog reread titles or used a non-parent source');
        }
        for (const count of counts) {
            const windows = catalogCalls.filter(call => call.parent === count.id);
            if (windows.length !== Math.ceil(count.catalogTitles / 1000) || windows.some((call, i) =>
                call.start !== i * 1000 || call.returned !== Math.min(1000, count.catalogTitles - call.start))) {
                errors.push('catalog source cursor omitted titles or did not advance linearly');
            }
        }
    }
    return { passed: !errors.length, errors, budget, catalog, stages, calls, libraryChanges: libraryChanges.events,
        membershipGenerations: generations, seconds: (now() - start) / 1000 };
}
