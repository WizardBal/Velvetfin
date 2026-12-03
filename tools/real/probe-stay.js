'use strict';
// Real library changes while someone is partway down Home: does it keep their place and the banner?
const fs = require('fs'), path = require('path');
const assert = require('node:assert/strict');
module.exports = async ({ raw, base, sleep, ids, out, api }) => {
    await raw.addInitScript(() => {
        const log = window.__ws = [];
        const Real = window.WebSocket;
        window.WebSocket = class extends Real {
            constructor(...args) {
                super(...args);
                this.addEventListener('message', e => {
                    try { const m = JSON.parse(e.data); if (m.MessageType === 'LibraryChanged') log.push({ at: Math.round(performance.now()), added: (m.Data.ItemsAdded || []).length, updated: (m.Data.ItemsUpdated || []).length, removed: (m.Data.ItemsRemoved || []).length, ...(e.isTrusted ? { native: true } : {}) }); } catch (_) {}
                });
            }
        };
    });
    await raw.goto('about:blank');
    await raw.goto(new URL('web/#/home', base).toString());
    await raw.waitForSelector('.mqh-row:not(.mqh-skel) .mqh-card[data-id]', { timeout: 30000 });
    await sleep(5000);
    await raw.evaluate(() => {
        window.scrollTo(0, 900);
        const hero = document.querySelector('.mqh-hero'), row = document.querySelector('.mqh-row[data-row]:not(.mqh-skel)');
        hero.__mark = row.__mark = true;
    });
    await sleep(800);
    const look = () => raw.evaluate(() => {
        const hero = document.querySelector('.mqh-hero'), row = [...document.querySelectorAll('.mqh-row[data-row]')].find(r => r.__mark);
        return { heroKept: !!(hero && hero.__mark), rowKept: !!row, scrollY: Math.round(scrollY), rows: document.querySelectorAll('.mqh-row[data-row]').length, refreshing: !!document.querySelector('.mqh-refresh'), messages: window.__ws.length };
    });
    const start = await look();
    const films = await raw.evaluate(async id => {
        const c = JSON.parse(localStorage.getItem('jellyfin_credentials')).Servers[0];
        const h = { Authorization: 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1", Token="' + c.AccessToken + '"' };
        return (await (await fetch('/Items?userId=' + c.UserId + '&ParentId=' + id + '&Recursive=true&IncludeItemTypes=Movie&Limit=6', { headers: h })).json()).Items.map(i => i.Id);
    }, ids.movies);
    // Change a title's description as the admin, the same event a metadata refresh or a scan sends.
    const touch = (id, n) => raw.evaluate(async ([id, n]) => {
        const who = 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1"';
        const login = await (await fetch('/Users/AuthenticateByName', { method: 'POST', headers: { Authorization: who, 'Content-Type': 'application/json' }, body: JSON.stringify({ Username: 'rigadmin', Pw: 'rig-pass-1' }) })).json();
        const h = { Authorization: who + ', Token="' + login.AccessToken + '"', 'Content-Type': 'application/json' };
        const item = await (await fetch('/Users/' + login.User.Id + '/Items/' + id, { headers: h })).json();
        item.Overview = 'Changed by the test, pass ' + n;
        return (await fetch('/Items/' + id, { method: 'POST', headers: h, body: JSON.stringify(item) })).status;
    }, [id, n]);
    if (process.env.VF_HIDDEN_BROWSE_REFRESH === '1') {
        return hiddenBrowseRefresh({ raw, api, ids, out, film: films[0], touch });
    }
    const samples = [];
    const t0 = Date.now();
    let brokeAt = null, status = [];
    for (let i = 0; Date.now() - t0 < Number(process.env.VF_STAY_MS || 75000); i++) {
        if (i % 10 === 0 && status.length < 6) status.push(await touch(films[status.length % films.length], i));
        const now = await look();
        if (brokeAt === null && (!now.heroKept || !now.rowKept || Math.abs(now.scrollY - start.scrollY) > 4)) brokeAt = { ms: Date.now() - t0, ...now };
        if (i % 15 === 0) samples.push({ ms: Date.now() - t0, ...now });
        await sleep(1000);
    }
    const end = await look();
    const result = { start, status, brokeAt, end, messages: await raw.evaluate(() => window.__ws), samples };
    await raw.evaluate(() => { window.scrollTo(0, 0); const more = document.querySelector('.mqh-row--poster .mqh-more'); more.scrollIntoView({ block: 'center' }); more.click(); });
    await raw.waitForSelector('.mqh-grid .mqh-card[data-id]', { timeout: 20000 });
    await sleep(1500);
    await raw.evaluate(() => { window.scrollTo(0, 600); document.querySelector('.mqh-browse').__mark = true; });
    await sleep(500);
    const see = { start: await raw.evaluate(() => ({ scrollY: Math.round(scrollY), cards: document.querySelectorAll('.mqh-grid .mqh-card').length })), flashes: 0, lowestCards: 1e9, scrolls: [] };
    const t1 = Date.now();
    for (let i = 0; Date.now() - t1 < 70000; i++) {
        if (i % 12 === 0) await touch(films[(i / 12) % films.length], 'see' + i);
        const now = await raw.evaluate(() => ({ refreshing: !!document.querySelector('.mqh-refresh'), cards: document.querySelectorAll('.mqh-grid .mqh-card').length, scrollY: Math.round(scrollY), pill: !!document.querySelector('.mqh-browse-update:not([hidden])') }));
        if (now.refreshing) see.flashes++;
        see.lowestCards = Math.min(see.lowestCards, now.cards);
        see.scrolls.push(now.scrollY);
        see.pill = now.pill;
        await sleep(250);
    }
    see.scrolls = [...new Set(see.scrolls)].slice(0, 12);
    result.seeAll = see;
    fs.writeFileSync(path.join(out, 'stay.json'), JSON.stringify(result, null, 1));
    return result;
};

async function hiddenBrowseRefresh({ raw, api, ids, out, film, touch }) {
    const proof = { passed: false };
    const feed = '#indexPage:not(.hide) .mqh-root .mqh-browse[data-browse="latestMovies"]';
    const cards = `${feed} .mqh-grid .mqh-card[data-id]`;
    try {
        const normalize = id => String(id || '').replaceAll('-', '').toLowerCase();
        const views = (await api('/UserViews?userId={uid}')).Items;
        const prefs = await api('/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin');
        const hidden = (prefs.CustomPrefs?.libsHidden || '').split(',').filter(Boolean).map(normalize);
        assert(prefs.CustomPrefs?.libsCustom === '1' && hidden.length, 'Hidden Browse refresh needs a persisted VF_HIDDEN choice');
        assert(views.some(view => hidden.includes(normalize(view.Id))) && !hidden.includes(normalize(ids.movies)),
            'Hidden Browse refresh needs an owned hidden library and the Movies library visible');
        assert(film, 'Hidden Browse refresh needs a disposable movie to update');
        const visible = new Set();
        for (const view of views.filter(view => !hidden.includes(normalize(view.Id)) &&
            (!view.CollectionType || ['movies', 'tvshows', 'mixed', 'homevideos'].includes(view.CollectionType)))) {
            const inventory = await api('/Items?userId={uid}&ParentId=' + view.Id + '&Recursive=true&IncludeItemTypes=Movie&Limit=5000&EnableImages=false&EnableTotalRecordCount=true');
            assert(Array.isArray(inventory.Items) && inventory.Items.length === inventory.TotalRecordCount, 'Incomplete visible movie inventory');
            for (const item of inventory.Items) visible.add(normalize(item.Id));
        }

        await raw.locator('#indexPage:not(.hide) .mqh-root [data-row="latestMovies"] .mqh-row-link').click({ timeout: 30000 });
        await raw.locator(cards).first().waitFor({ state: 'visible', timeout: 30000 });
        await raw.waitForFunction(selector => {
            const node = document.querySelector(selector);
            return node && !node.querySelector('.mqh-browse-foot .mqh-skel:not([hidden]), .mqh-browse-update:not([hidden])');
        }, feed, { timeout: 30000 });
        await raw.evaluate(() => scrollTo(0, 600));
        await raw.waitForFunction(async ({ feed, cards }) => {
            const ready = () => {
                const node = document.querySelector(feed), sentinel = node?.querySelector('.mqh-browse-sentinel');
                const end = node?.querySelector('.mqh-browse-end:not([hidden])');
                // Browse prefetches within 1,200 px. A snapshot inside that range can miss a page already in flight.
                return sentinel && !node.querySelector('.mqh-browse-foot .mqh-skel:not([hidden]), .mqh-browse-update:not([hidden])') &&
                    (end || sentinel.getBoundingClientRect().top > innerHeight + 1200);
            };
            if (!ready()) return false;
            const signature = () => [...document.querySelectorAll(cards)].map(card => card.dataset.id).join(',');
            const y = scrollY, ids = signature();
            await new Promise(resolve => setTimeout(resolve, 200));
            return !!ids && ready() && Math.abs(scrollY - y) <= 1 && signature() === ids;
        }, { feed, cards }, { timeout: 30000 });

        proof.before = await raw.evaluate(({ feed, cards }) => {
            const previous = document.querySelector(feed), root = previous.closest('.mqh-root');
            const watch = { previous, concealed: false, detached: false, scrolls: [] };
            const nativeScrollTo = window.scrollTo;
            const record = (type, target) => {
                if (watch.scrolls.length >= 24) return;
                watch.scrolls.push({ type, target, y: scrollY, at: Math.round(performance.now()),
                    feedHeight: document.querySelector(feed)?.style.minHeight, focus: document.activeElement?.className });
            };
            const onScroll = () => record('event');
            window.scrollTo = function (...args) {
                record('call', typeof args[0] === 'object' ? args[0]?.top : args[1]);
                return nativeScrollTo.apply(this, args);
            };
            window.addEventListener('scroll', onScroll, { passive: true });
            watch.stop = () => {
                watch.observer.disconnect();
                window.removeEventListener('scroll', onScroll);
                window.scrollTo = nativeScrollTo;
            };
            watch.observer = new MutationObserver(records => {
                watch.detached ||= !previous.isConnected;
                watch.concealed ||= records.some(record => [...record.addedNodes].some(node =>
                    node.nodeType === 1 && (node.matches('.mqh-refresh') || node.querySelector('.mqh-refresh'))));
            });
            watch.observer.observe(root.parentElement, { childList: true, subtree: true });
            window.__hiddenBrowseRefresh = watch;
            return {
                actor: window.ApiClient?.getCurrentUserId(), server: window.ApiClient?.serverId(), url: location.href,
                timeOrigin: performance.timeOrigin, key: previous.dataset.browse, scrollY, eventCount: window.__ws.length,
                ids: [...document.querySelectorAll(cards)].map(card => card.dataset.id)
            };
        }, { feed, cards });
        const before = proof.before;
        assert(before.actor && before.server && before.scrollY > 100 && before.ids.length, 'Expected an owned, populated feed scrolled away from the top');
        assert.equal(new Set(before.ids).size, before.ids.length, 'Initial feed contains duplicate IDs');
        assert(before.ids.every(id => visible.has(normalize(id))), 'Initial feed contains a movie outside the visible inventory');

        proof.status = await touch(film, 'hidden Browse refresh');
        assert(proof.status >= 200 && proof.status < 300, 'Native movie update failed');
        await raw.waitForFunction(({ feed, cards, eventCount }) => {
            const watch = window.__hiddenBrowseRefresh, current = document.querySelector(feed);
            return watch?.concealed && watch.detached && current && current !== watch.previous &&
                !current.closest('.mqh-root').querySelector('.mqh-refresh') && document.querySelector(cards) &&
                current.querySelector('.mqh-browse-update:not([hidden])') && window.__ws.slice(eventCount).some(event => event.native);
        }, { feed, cards, eventCount: before.eventCount }, { timeout: 30000 });
        proof.after = await raw.evaluate(({ feed, cards, eventCount }) => {
            const watch = window.__hiddenBrowseRefresh, current = document.querySelector(feed);
            return {
                actor: window.ApiClient?.getCurrentUserId(), server: window.ApiClient?.serverId(), url: location.href,
                timeOrigin: performance.timeOrigin, key: current.dataset.browse, scrollY,
                concealed: watch.concealed, oldDetached: !watch.previous.isConnected,
                messages: window.__ws.slice(eventCount), ids: [...document.querySelectorAll(cards)].map(card => card.dataset.id),
                scrolls: watch.scrolls
            };
        }, { feed, cards, eventCount: before.eventCount });
        for (const key of ['actor', 'server', 'url', 'timeOrigin', 'key']) assert.equal(proof.after[key], before[key], `Refresh changed ${key}`);
        assert(proof.after.concealed && proof.after.oldDetached && proof.after.messages.some(event => event.native), 'Native refresh evidence is missing');
        // The old feed can finish a page while the metadata update travels to the server.
        assert.deepEqual(proof.after.ids.slice(0, before.ids.length), before.ids, 'Refresh changed the ordered visible movie IDs');
        assert.equal(new Set(proof.after.ids).size, proof.after.ids.length, 'Refreshed feed contains duplicate IDs');
        assert(proof.after.ids.every(id => visible.has(normalize(id))), 'Refreshed feed contains a movie outside the visible inventory');
        assert(Math.abs(proof.after.scrollY - before.scrollY) <= 4, 'Refresh did not restore the original feed position');
        proof.passed = true;
        return proof;
    } catch (error) {
        proof.error = String(error.stack || error);
        if (error.name === 'TimeoutError' && proof.before && !proof.after) {
            const before = proof.before;
            proof.timeout = await raw.evaluate(({ feed, cards, before }) => {
                const watch = window.__hiddenBrowseRefresh, current = document.querySelector(feed);
                const messages = window.__ws || [], later = messages.slice(before.eventCount);
                const native = later.filter(event => event.native);
                const status = document.querySelector('#indexPage:not(.hide) .mqh-root .mqh-refresh');
                return {
                    watchInstalled: !!watch, concealed: !!watch?.concealed, detached: !!watch?.detached,
                    oldConnected: watch?.previous.isConnected ?? null, replacement: !!current && current !== watch?.previous,
                    messageCount: messages.length, newMessages: later.length, nativeMessages: native.length,
                    nativeUpdated: native.reduce((count, event) => count + event.updated, 0),
                    cardCount: document.querySelectorAll(cards).length, pill: !!current?.querySelector('.mqh-browse-update:not([hidden])'),
                    scrollY, statusVisible: !!status?.getClientRects().length,
                    sameActor: window.ApiClient?.getCurrentUserId() === before.actor,
                    sameServer: window.ApiClient?.serverId() === before.server,
                    sameUrl: location.href === before.url, sameDocument: performance.timeOrigin === before.timeOrigin
                };
            }, { feed, cards, before }).catch(() => ({ unavailable: true }));
        }
        throw error;
    } finally {
        await raw.evaluate(() => {
            window.__hiddenBrowseRefresh?.stop();
            delete window.__hiddenBrowseRefresh;
        }).catch(() => {});
        fs.writeFileSync(path.join(out, 'stay.json'), JSON.stringify(proof, null, 1));
    }
}
