'use strict';
// Scratch: identical user-visible measurements against whichever plugin build the rig installed.
const fs = require('fs'), path = require('path');
const E = process.env.VF_E2E;
const { launch, sleep } = require(path.join(E, 'playwright.js'));
function arg(n, f) { const i = process.argv.indexOf('--' + n); return i < 0 ? f : process.argv[i + 1]; }
const base = arg('base'), user = arg('user'), password = arg('password'), OUT = process.env.VF_COMPARE_OUT;
fs.mkdirSync(OUT, { recursive: true });
const result = { label: process.env.VF_LABEL, steps: {}, errors: [] };
const shot = async (page, name) => {
    try { await page.raw.screenshot({ path: path.join(OUT, name + '.png') }); }
    catch (e) { result.errors.push('shot ' + name + ': ' + e.message); }
};

async function signIn(page) {
    await page.navigate(new URL('web/', base).toString());
    const end = Date.now() + 60000;
    let typed = false;
    while (Date.now() < end) {
        const s = await page.raw.evaluate(() => ({
            form: [...document.querySelectorAll('#txtManualName')].some(n => n.getBoundingClientRect().width > 0),
            manual: [...document.querySelectorAll('.btnManual')].some(x => x.getBoundingClientRect().width > 0),
            home: !!document.querySelector('.mqh-root')
        }));
        if (s.home) return;
        if (s.form && !typed) {
            typed = true;
            const name = page.raw.locator('#txtManualName:visible').last(), form = name.locator('xpath=ancestor::form');
            await name.fill(user);
            await form.locator('#txtManualPassword:visible').fill(password);
            await form.locator('button[type=submit]:visible,.button-submit:visible').first().click();
        } else if (s.manual && !typed) {
            await page.raw.locator('.btnManual:visible').first().click({ timeout: 1000 }).catch(() => {});
        }
        await sleep(200);
    }
    throw Error('sign in timed out');
}

function watch(page) {
    const log = [], open = new Map();
    const root = base.replace(/\/$/, '');
    const onReq = r => { if (r.url().startsWith(root)) open.set(r, Date.now()); };
    const onDone = async r => {
        const t = open.get(r);
        open.delete(r);
        if (t === undefined) return;
        const u = new URL(r.url());
        const entry = { path: u.pathname, limit: u.searchParams.get('Limit') || u.searchParams.get('limit'), start: u.searchParams.get('StartIndex'), ms: Date.now() - t, bytes: 0 };
        log.push(entry);
        try { const s = await r.sizes(); entry.bytes = s.responseBodySize || 0; } catch {}
    };
    page.raw.on('request', onReq); page.raw.on('requestfinished', onDone); page.raw.on('requestfailed', onDone);
    return { log, stop() { page.raw.off('request', onReq); page.raw.off('requestfinished', onDone); page.raw.off('requestfailed', onDone); } };
}

function summarize(log) {
    const api = log.filter(x => !/\/Images\/|\.(js|css|woff2?|png|svg|json|html|ico)$/.test(x.path) && !/^\/web\//.test(x.path));
    const img = log.filter(x => /\/Images\//.test(x.path));
    const by = {};
    for (const a of api) {
        const k = a.path.replace(/[0-9a-f]{32}/g, ':id');
        by[k] = by[k] || { n: 0, ms: 0, bytes: 0 };
        by[k].n++; by[k].ms += a.ms; by[k].bytes += a.bytes;
    }
    return {
        api: api.length, apiKB: Math.round(api.reduce((s, x) => s + x.bytes, 0) / 1024),
        images: img.length, imageKB: Math.round(img.reduce((s, x) => s + x.bytes, 0) / 1024),
        slowestApiMs: Math.max(0, ...api.map(x => x.ms)), limit500: api.filter(x => x.limit === '500').length,
        top: Object.entries(by).sort((a, b) => b[1].n - a[1].n).slice(0, 6)
    };
}

const homeState = () => {
    const vis = n => { const r = n.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
    const imgs = [...document.querySelectorAll('.mqh-card img, .mqh-row img')].filter(vis);
    return {
        root: !!document.querySelector('.mqh-root'), slide: !!document.querySelector('.mqh-slide.is-active'),
        slideImg: [...document.querySelectorAll('.mqh-slide.is-active img')].some(i => i.complete && i.naturalWidth > 0),
        rows: document.querySelectorAll('.mqh-row:not(.mqh-row--empty):not([hidden])').length,
        cards: document.querySelectorAll('.mqh-card').length,
        skeleton: document.querySelectorAll('.mqh-skel,.mqh-card--skel,[class*="skeleton"]').length,
        visibleImgs: imgs.length, visibleLoaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length
    };
};

async function timeHome(page, label, cacheOff) {
    const cdp = await page.raw.context().newCDPSession(page.raw);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: !!cacheOff });
    const w = watch(page);
    await page.raw.goto('about:blank');
    const t0 = Date.now();
    await page.raw.goto(new URL('web/#/home', base).toString());
    const marks = {};
    let last = '', lastChange = Date.now(), prev = null;
    const end = t0 + 120000;
    while (Date.now() < end) {
        let s;
        try { s = await page.raw.evaluate(homeState); } catch { await sleep(50); continue; }
        const now = Date.now() - t0;
        if (s.root && marks.root === undefined) marks.root = now;
        if (s.slide && marks.slide === undefined) marks.slide = now;
        if (s.cards > 0 && marks.firstCard === undefined) marks.firstCard = now;
        if (s.visibleLoaded > 0 && marks.firstImage === undefined) marks.firstImage = now;
        if (s.rows >= 3 && marks.rows3 === undefined) marks.rows3 = now;
        const k = JSON.stringify(s);
        if (k !== last) { last = k; lastChange = Date.now(); marks.lastChange = now; }
        prev = s;
        if (s.cards > 0 && Date.now() - lastChange > 3000) break;
        await sleep(60);
    }
    await page.raw.waitForTimeout(200);
    w.stop();
    await sleep(300);
    result.steps[label] = { marks, final: prev, net: summarize(w.log) };
    await shot(page, label);
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: false }).catch(() => {});
    await cdp.detach().catch(() => {});
}

async function hoverProbe(page, label, cardSel) {
    try {
        const card = page.raw.locator(cardSel).first();
        await card.scrollIntoViewIfNeeded({ timeout: 5000 });
        await page.raw.mouse.move(5, 5);
        await sleep(300);
        const box = await card.boundingBox();
        if (!box) throw Error('no card');
        await page.raw.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
        await sleep(1100);
        const pop = await page.raw.evaluate(() => {
            const p = document.querySelector('.mqh-pop');
            if (!p) return null;
            const r = p.getBoundingClientRect(), s = getComputedStyle(p), btn = p.querySelector('.mqh-pop-actions button,.mqh-pop-actions a');
            const b = btn && btn.getBoundingClientRect();
            return { rect: [r.left, r.top, r.right, r.bottom].map(Math.round), pe: s.pointerEvents, inRail: p.classList.contains('vf-preview-in-rail'), btn: b ? [b.left + b.width / 2, b.top + b.height / 2].map(Math.round) : null };
        });
        const o = { card: box, pop };
        await shot(page, label + '-open');
        if (pop && pop.btn) {
            await page.raw.mouse.move(pop.btn[0], pop.btn[1], { steps: 18 });
            await sleep(350);
            o.afterMove = await page.raw.evaluate(([x, y]) => {
                const p = document.querySelector('.mqh-pop'), h = document.elementFromPoint(x, y);
                return { popOpen: !!p, hitInPop: !!(p && h && p.contains(h)), hit: h ? h.tagName + '.' + String(h.className).slice(0, 50) : null };
            }, pop.btn);
            await shot(page, label + '-moved');
        }
        result.steps[label] = o;
        await page.raw.mouse.move(5, 5);
        await sleep(500);
    } catch (e) { result.steps[label] = { error: e.message }; }
}

async function arrowProbe(page) {
    try {
        const row = page.raw.locator('.mqh-row').nth(1);
        await row.scrollIntoViewIfNeeded({ timeout: 5000 });
        const box = await row.boundingBox();
        await page.raw.mouse.move(box.x + box.width - 120, box.y + box.height - 60, { steps: 3 });
        await sleep(700);
        result.steps.arrows = await row.evaluate(r => [...r.querySelectorAll('.mqh-arrow')].map(a => {
            const b = a.getBoundingClientRect(), s = getComputedStyle(a);
            return { cls: a.className, hidden: a.hidden, w: Math.round(b.width), h: Math.round(b.height), left: Math.round(b.left), top: Math.round(b.top), op: s.opacity, bg: s.backgroundColor, back: s.backdropFilter, parent: a.parentElement.className };
        }));
        await shot(page, 'arrows');
        await page.raw.mouse.move(5, 5);
    } catch (e) { result.steps.arrows = { error: e.message }; }
}

async function library(page, label, id, type) {
    const w = watch(page);
    const t0 = Date.now();
    await page.navigate(new URL('web/#/' + type + '?topParentId=' + id, base).toString());
    const marks = {};
    const end = t0 + 60000;
    let s = null, last = '', change = Date.now();
    while (Date.now() < end) {
        s = await page.raw.evaluate(() => {
            const pg = [...document.querySelectorAll('.libraryPage:not(.hide)')].find(p => p.id !== 'indexPage');
            if (!pg) return { cards: 0 };
            const cards = [...pg.querySelectorAll('.card[data-id]')];
            const vis = cards.filter(c => { const r = c.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; });
            const art = c => {
                const e = c.querySelector('.cardImageContainer'), i = c.querySelector('.cardImageContainer img,img.cardImage');
                return !!((e && getComputedStyle(e).backgroundImage !== 'none') || (i && i.complete && i.naturalWidth));
            };
            const first = cards[0], ov = first && first.querySelector('.cardOverlayContainer'), rail = pg.querySelector('.vf-preview-rail-panel');
            return {
                cards: cards.length, visible: vis.length, visibleArt: vis.filter(art).length,
                overlayOpacity: ov ? getComputedStyle(ov).opacity : null, overlayBg: ov ? getComputedStyle(ov).backgroundColor : null,
                railVisible: !!(rail && !rail.hidden && rail.getBoundingClientRect().width > 0),
                railWidth: rail && !rail.hidden ? Math.round(rail.getBoundingClientRect().width) : 0,
                firstCardW: first ? Math.round(first.getBoundingClientRect().width) : 0, attr: pg.getAttribute('data-vf-preview-rail')
            };
        });
        const now = Date.now() - t0;
        if (s.cards && marks.firstCard === undefined) marks.firstCard = now;
        if (s.visibleArt && marks.firstArt === undefined) marks.firstArt = now;
        if (s.visible && s.visibleArt === s.visible && marks.allArt === undefined) marks.allArt = now;
        const k = JSON.stringify(s);
        if (k !== last) { last = k; change = Date.now(); }
        if (s.cards && Date.now() - change > 2500) break;
        await sleep(80);
    }
    w.stop();
    await sleep(200);
    result.steps[label] = { marks, final: s, net: summarize(w.log) };
    await shot(page, label);
    await hoverProbe(page, label + '-hover', '.libraryPage:not(.hide):not(#indexPage) .card[data-id]');
}

async function details(page, label, id) {
    const cdp = await page.raw.context().newCDPSession(page.raw);
    await page.navigate(new URL('web/#/home', base).toString());
    await sleep(1500);
    const frames = [];
    let n = 0;
    const dir = path.join(OUT, label + '-frames');
    fs.mkdirSync(dir, { recursive: true });
    cdp.on('Page.screencastFrame', async f => {
        cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
        if (n < 40) {
            const file = String(n++).padStart(2, '0') + '.jpg';
            fs.writeFileSync(path.join(dir, file), Buffer.from(f.data, 'base64'));
            frames.push({ file, t: f.metadata.timestamp });
        }
    });
    await page.raw.evaluate(() => {
        window.__vfFrames = [];
        const t0 = performance.now();
        const tick = () => {
            const p = document.querySelector('#itemDetailPage:not(.hide)');
            const q = s => { const node = p && p.querySelector(s); if (!node) return 0; const r = node.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(node).visibility !== 'hidden' ? 1 : 0; };
            window.__vfFrames.push({ t: Math.round(performance.now() - t0), page: p ? 1 : 0, cls: p ? p.className.replace(/\s+/g, ' ').slice(0, 110) : '', title: q('.itemName,h1,h3.itemName'), buttons: q('.mainDetailButtons'), overview: q('.overview'), primary: q('.detailImageContainer,.primaryImageWrapper'), back: q('.itemBackdrop,.backdropContainer') });
            if (window.__vfFrames.length < 420) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 });
    await page.raw.evaluate(i => { location.hash = '#/details?id=' + i; }, id);
    await sleep(3500);
    await cdp.send('Page.stopScreencast').catch(() => {});
    const samples = await page.raw.evaluate(() => window.__vfFrames);
    const changes = [];
    let prev = '';
    for (const f of samples) {
        const k = [f.page, f.title, f.buttons, f.overview, f.primary, f.back, f.cls].join('|');
        if (k !== prev) { changes.push(f); prev = k; }
    }
    result.steps[label] = { changes: changes.slice(0, 30), frames: frames.length };
    await shot(page, label);
    await cdp.detach().catch(() => {});
}

(async () => {
    const browser = await launch({ engine: 'chromium', layout: 'desktop', base, pidFile: arg('pid-file') });
    try {
        const page = await browser.newPage();
        await page.raw.setViewportSize({ width: 2560, height: 1300 });
        await signIn(page);
        await sleep(1500);
        const api = async (p, opts) => page.raw.evaluate(async ([p, opts]) => {
            const c = JSON.parse(localStorage.getItem('jellyfin_credentials')).Servers[0];
            const h = { Authorization: 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1", Token="' + c.AccessToken + '"', 'Content-Type': 'application/json' };
            const r = await fetch(p.replace('{uid}', c.UserId), { ...(opts || {}), headers: h });
            const t = await r.text();
            return t ? JSON.parse(t) : null;
        }, [p, opts]);
        const views = await api('/UserViews?userId={uid}');
        result.views = views.Items.map(v => ({ n: v.Name, t: v.CollectionType }));
        const movies = views.Items.find(v => v.Name === 'Movies') || views.Items.find(v => v.CollectionType === 'movies');
        const shows = views.Items.find(v => v.CollectionType === 'tvshows');
        const hidden = views.Items.find(v => /hidden/i.test(v.Name)) || shows;
        if (hidden && process.env.VF_HIDE === '1') {
            const dp = await api('/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin');
            dp.CustomPrefs = Object.assign({}, dp.CustomPrefs, { libsHidden: String(hidden.Id), libsCustom: '1' });
            await api('/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin', { method: 'POST', body: JSON.stringify(dp) });
            result.hiddenLibrary = hidden.Name;
        }
        const u = (await api('/Items?userId={uid}&Recursive=true&IncludeItemTypes=Episode&Limit=1')).Items[0];
        const m = (await api('/Items?userId={uid}&ParentId=' + movies.Id + '&Recursive=true&IncludeItemTypes=Movie&Limit=1')).Items[0];
        const sr = (await api('/Items?userId={uid}&Recursive=true&IncludeItemTypes=Series&Limit=1')).Items[0];
        for (const it of [m, u].filter(Boolean)) {
            await api('/Sessions/Playing/Stopped', { method: 'POST', body: JSON.stringify({ ItemId: it.Id, PositionTicks: 3000000000 }) }).catch(() => {});
        }
        await timeHome(page, 'home-cold', true);
        await timeHome(page, 'home-warm', false);
        await shot(page, 'home-final');
        await hoverProbe(page, 'hover-row1', '.mqh-row:not(.mqh-row--empty) .mqh-card');
        await hoverProbe(page, 'hover-row2', '.mqh-row:not(.mqh-row--empty):nth-of-type(n+2) .mqh-card');
        await arrowProbe(page);
        await library(page, 'library-movies', movies.Id, 'movies');
        if (shows) await library(page, 'library-shows', shows.Id, 'tv');
        await details(page, 'details-movie', m.Id);
        if (sr) await details(page, 'details-series', sr.Id);
        if (u) await details(page, 'details-episode', u.Id);
    } catch (e) { result.errors.push(e.stack || String(e)); }
    finally {
        await browser.close();
        fs.writeFileSync(path.join(OUT, 'compare.json'), JSON.stringify(result, null, 1));
        console.log(JSON.stringify({ done: true, errors: result.errors.length }));
    }
})();
