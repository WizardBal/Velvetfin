'use strict';
// Walk the mouse from a hovered Continue Watching card to the enlarged card's buttons, like a person.
// Env: VF_ORIENT=vertical|horizontal  VF_ROW=continue  VF_PATCH=<module exporting (src)=>src>  VF_SCROLL=center|top
// VF_REOPEN_PREVIEW=1 checks reopening the same card before its synopsis arrives.
// VF_REOPEN_HOME_TAB=1 repeats that check after the Home address makes the first tab explicit.
const path = require('path'), fs = require('fs');
const assert = require('node:assert/strict');
const ROW = process.env.VF_ROW || 'continue';
const ORIENT = process.env.VF_ORIENT || '';
const PATCH = process.env.VF_PATCH || '';
const SCROLL = process.env.VF_SCROLL || 'center';
const rowSel = `.mqh-row[data-row="${ROW}"]`;
const SPEED = { slow: [4, 16], normal: [14, 16], fast: [45, 16], flick: [120, 16] };

const install = () => {
    if (window.__hv) return;
    const hv = window.__hv = { log: [], last: null, pop: null };
    const d = n => !n ? null : (n.tagName || '?') + (typeof n.className === 'string' && n.className ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    window.addEventListener('pointermove', e => { hv.last = { x: Math.round(e.clientX), y: Math.round(e.clientY), t: Math.round(performance.now()), on: d(e.target) }; }, true);
    for (const type of ['pointerover', 'pointerout']) document.addEventListener(type, e => {
        if (hv.pop) hv.log.push({ e: type, t: Math.round(performance.now()), x: Math.round(e.clientX), y: Math.round(e.clientY), target: d(e.target), related: d(e.relatedTarget) });
    }, true);
    new MutationObserver(list => {
        for (const m of list) {
            if (m.type === 'attributes') {
                if (m.target.classList.contains('mqh-pop') && m.target.classList.contains('is-leaving') && !m.target.__left) {
                    m.target.__left = true;
                    hv.log.push({ e: 'leaving', t: Math.round(performance.now()), at: hv.last });
                }
                continue;
            }
            for (const n of m.addedNodes) if (n.classList && n.classList.contains('mqh-pop')) { hv.pop = n; hv.log.push({ e: 'open', t: Math.round(performance.now()), at: hv.last }); }
            for (const n of m.removedNodes) if (n.classList && n.classList.contains('mqh-pop')) { if (hv.pop === n) hv.pop = null; hv.log.push({ e: 'removed', immediate: !n.__left, t: Math.round(performance.now()), at: hv.last }); }
        }
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
};

const geometry = ([sel, idx]) => {
    const r = n => { if (!n) return null; const b = n.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
    const card = document.querySelectorAll(sel + ' .mqh-card[data-id]')[idx];
    const pop = document.querySelector('.mqh-pop:not(.is-leaving)');
    const names = [['play', /^(Resume|Play)/], ['fav', /^Favorites|My List/], ['watched', /watched/i], ['details', /^Open details/], ['more', /^More options/]];
    const buttons = {};
    if (pop) for (const b of pop.querySelectorAll('.mqh-pop-actions .mqh-icon')) {
        const a = b.getAttribute('aria-label') || '';
        const hit = names.find(n => n[1].test(a));
        if (hit && !buttons[hit[0]]) { const x = r(b); buttons[hit[0]] = { x: Math.round((x.l + x.r) / 2), y: Math.round((x.t + x.b) / 2), rect: x, label: a }; }
    }
    return { vw: innerWidth, vh: innerHeight, scrollY: Math.round(scrollY), card: r(card), art: card && r(card.querySelector('.mqh-art')), label: card && r(card.querySelector('.mqh-meta-line')), pop: r(pop), popArt: pop && r(pop.querySelector('.mqh-art')), buttons, popClass: pop && pop.className, popParent: pop && pop.parentElement.className.slice(0, 50) };
};

async function touchGeometry(raw, base) {
    const direction = process.env.VF_DIRECTION || 'ltr';
    await raw.goto(new URL('web/#/home', base).toString());
    const card = raw.locator(rowSel + ' .mqh-card[data-id] .mqh-hit').first();
    await card.waitFor({ state: 'visible', timeout: 40000 });
    await raw.evaluate(dir => { document.documentElement.dir = dir; }, direction);
    await card.tap();
    const preview = raw.locator('.mqh-pop--touch:not(.is-leaving)');
    const close = preview.locator('.mqh-pop-close');
    await close.waitFor({ state: 'visible' });
    const size = await preview.evaluate(pop => {
        const { left, right, width } = pop.getBoundingClientRect();
        return { width, chosenWidth: parseFloat(pop.style.getPropertyValue('--pop-w')),
            viewportFit: left >= -0.1 && right <= innerWidth + 0.1 };
    });
    const targets = await preview.evaluate(pop => {
        const bounds = pop.getBoundingClientRect(), rtl = getComputedStyle(pop).direction === 'rtl';
        return Array.from(pop.querySelectorAll('.mqh-pop-close, .mqh-pop-actions .mqh-icon'), node => {
            const { left, right, top, width, height } = node.getBoundingClientRect();
            const hit = document.elementFromPoint(left + width / 2, top + height / 2);
            return { label: node.getAttribute('aria-label'), width, height, hit: node.contains(hit),
                blockStart: top - bounds.top, inlineEnd: rtl ? left - bounds.left : bounds.right - right };
        });
    });
    const dismiss = targets.find(target => target.label === 'Close preview');
    if (!size.viewportFit || !Number.isFinite(size.chosenWidth) || Math.abs(size.width - size.chosenWidth) > 0.1 || targets.length < 2 ||
        dismiss?.blockStart !== 4 || dismiss.inlineEnd !== 4 ||
        targets.some(target => target.width !== 44 || target.height !== 44 || !target.hit)) {
        throw Error('Touch preview targets are clipped, displaced or no longer 44px: ' + JSON.stringify({ size, targets }));
    }
    await close.tap();
    await preview.waitFor({ state: 'detached' });
    return { direction, size, targets, dismissed: true };
}

async function reopenWithPendingSynopsis(raw, base, api) {
    const resume = await api('/UserItems/Resume?userId={uid}&Limit=6');
    const titles = await Promise.all(resume.Items.map(item => api('/Items/' + item.Id + '?userId={uid}')));
    const title = titles.find(item => item?.Overview?.trim() && !item.Overview.includes('<'));
    assert(title, 'the seeded resume list needs a title with a stored synopsis');
    const id = title.Id;
    const card = raw.locator(`.mqh-row[data-row="continue"] .mqh-card[data-id="${id}"]`).first();
    const preview = raw.locator('.mqh-pop:not(.is-leaving)');
    const origin = new URL(base).origin;
    const isItem = url => url.origin === origin && url.pathname.toLowerCase().endsWith('/items/' + id.toLowerCase());
    const isList = url => url.origin === origin && /\/(?:items|resume|homereads|nextup)$/i.test(url.pathname);
    let release, armed = false, reads = 0, stripped = 0;
    const hold = new Promise(resolve => { release = resolve; });
    const withoutSynopsis = async route => {
        const response = await route.fetch();
        if (!response.ok() || !response.headers()['content-type']?.includes('json')) return route.fulfill({ response });
        const body = await response.json();
        function strip(value) {
            if (!value || typeof value !== 'object') return;
            if (value.Id === id && value.Overview) { delete value.Overview; stripped++; }
            for (const child of Object.values(value)) strip(child);
        }
        strip(body);
        return route.fulfill({ response, json: body });
    };
    const holdSynopsis = async route => {
        if (armed && route.request().method() === 'GET') { reads++; await hold; }
        return route.continue();
    };
    await raw.route(isList, withoutSynopsis);
    await raw.route(isItem, holdSynopsis);
    try {
        await raw.goto(new URL('web/#/home', base).toString());
        await raw.reload();
        await card.waitFor({ state: 'visible', timeout: 40000 });
        assert(stripped > 0, 'a live list supplied the controlled title');
        const art = card.locator('.mqh-art');
        await art.scrollIntoViewIfNeeded();
        armed = true;
        const requested = raw.waitForRequest(request => isItem(new URL(request.url())) && request.method() === 'GET', { timeout: 10000 });
        await art.hover();
        await requested;
        await preview.waitFor({ state: 'visible', timeout: 10000 });
        assert(await preview.locator('.mqh-pop-overview').isHidden(), 'the first preview is waiting for its synopsis');
        await raw.mouse.move(1, 1);
        await preview.waitFor({ state: 'detached', timeout: 5000 });
        if (process.env.VF_REOPEN_HOME_TAB === '1') {
            await raw.evaluate(() => history.replaceState(history.state, '', '#/home?tab=0'));
        }
        await art.hover();
        await preview.waitFor({ state: 'visible', timeout: 10000 });
        const reopened = await preview.elementHandle(), button = preview.locator('.mqh-pop-art');
        await button.focus();
        const arriving = raw.waitForResponse(response => isItem(new URL(response.url())) && response.request().method() === 'GET', { timeout: 10000 });
        release();
        const response = await arriving;
        assert.equal(response.status(), 200);
        assert.equal((await response.json()).Overview, title.Overview);
        const updated = await raw.waitForFunction(({ node, overview }) => {
            const synopsis = node.querySelector('.mqh-pop-overview');
            return node.isConnected && synopsis?.textContent === overview && !synopsis.hidden;
        }, { node: reopened, overview: title.Overview }, { timeout: 3000 }).then(() => true, error => {
            if (error.name !== 'TimeoutError') throw error;
            return false;
        });
        assert.equal(reads, 1, 'one shared metadata request');
        assert(await button.evaluate(node => document.activeElement === node), 'the reopened preview keeps its focus');
        return { passed: updated, reads };
    } finally {
        armed = false;
        release();
        await raw.unroute(isItem, holdSynopsis);
        await raw.unroute(isList, withoutSynopsis);
    }
}

module.exports = async ({ raw, base, api, sleep, out, log }) => {
    if (process.env.VF_TOUCH_PREVIEW === '1') return touchGeometry(raw, base);
    if (process.env.VF_REOPEN_PREVIEW === '1') return reopenWithPendingSynopsis(raw, base, api);
    await raw.emulateMedia({ reducedMotion: 'no-preference' });
    if (ORIENT) {
        const dp = await api('/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin');
        dp.CustomPrefs = Object.assign({}, dp.CustomPrefs, { homeOrientation: ORIENT });
        await api('/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin', { method: 'POST', body: JSON.stringify(dp) });
    }
    if (PATCH) {
        const patch = require(path.resolve(PATCH));
        await raw.route(/velvetfin\/velvetfin\.js/, async route => {
            const resp = await route.fetch();
            await route.fulfill({ response: resp, body: patch(await resp.text()) });
        });
    }
    await raw.goto(new URL('web/#/home', base).toString());
    await raw.reload();
    await raw.waitForSelector(rowSel + ' .mqh-card[data-id]', { timeout: 40000 });
    await sleep(2500);
    await raw.evaluate(install);
    const place = async () => {
        await raw.evaluate(([sel, mode]) => {
            const c = document.querySelectorAll(sel + ' .mqh-card[data-id]')[1];
            if (mode === 'top') scrollTo(0, 0); else c.scrollIntoView({ block: 'center', inline: 'nearest' });
        }, [rowSel, SCROLL]);
        await sleep(900);
    };
    await place(); await place();

    const facts = await raw.evaluate(sel => {
        const row = document.querySelector(sel), chain = [];
        for (let n = row.querySelector('.mqh-card'); n && n !== document.documentElement; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (s.overflowX !== 'visible' || s.overflowY !== 'visible' || s.zIndex !== 'auto' || s.position !== 'static' || s.transform !== 'none' || s.contain !== 'none')
                chain.push({ el: n.tagName + '.' + String(n.className).split(/\s+/).slice(0, 3).join('.'), ox: s.overflowX, oy: s.overflowY, z: s.zIndex, pos: s.position, transform: s.transform === 'none' ? '' : 'yes', contain: s.contain });
        }
        const rows = [...document.querySelectorAll('.mqh-row')].filter(r => !r.hidden).map(r => {
            const c = r.querySelector('.mqh-card[data-id]');
            return { key: r.dataset.row, cls: r.className, w: c && Math.round(c.getBoundingClientRect().width), h: c && Math.round(c.getBoundingClientRect().height), labels: r.querySelectorAll('.mqh-meta-line').length };
        });
        return { chain, rows, cards: row.querySelectorAll('.mqh-card[data-id]').length, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, fine: matchMedia('(hover:hover) and (pointer:fine)').matches };
    }, rowSel);

    const W = await raw.evaluate(() => innerWidth);
    const park = async () => {
        await raw.mouse.move(Math.round(W / 2), 18);
        for (let i = 0; i < 20; i++) { if (await raw.evaluate(() => !document.querySelector('.mqh-pop'))) break; await sleep(60); }
        await sleep(240);
    };
    const line = (a, b, px) => { const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / px)), o = []; for (let i = 1; i <= n; i++) o.push({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }); return o; };
    const hide = async on => raw.evaluate(on => {
        let s = document.getElementById('hv-control');
        if (on && !s) { s = document.createElement('style'); s.id = 'hv-control'; s.textContent = '.mqh-card .mqh-meta-line{visibility:hidden!important}'; document.head.append(s); }
        if (!on && s) s.remove();
    }, on);

    const trials = [];
    async function trial(spec) {
        const { idx = 1, fx = 0.5, fy = 0.5, target = 'play', speed = 'normal', shape = 'straight', settle = 340, tag = '', shot = null } = spec;
        await park();
        const g0 = await raw.evaluate(geometry, [rowSel, idx]);
        if (!g0.art) return trials.push({ ...spec, skipped: 'no card' });
        const start = { x: Math.round(g0.art.l + g0.art.w * fx), y: Math.round(g0.art.t + g0.art.h * fy) };
        await raw.evaluate(() => { window.__hv.log.length = 0; });
        const entry = { x: start.x, y: Math.max(40, g0.art.t - 24) };
        await raw.mouse.move(entry.x, entry.y);
        for (const p of line(entry, start, 16)) { await raw.mouse.move(p.x, p.y); await sleep(12); }
        let opened = false;
        for (let i = 0; i < 90; i++) { if (await raw.evaluate(() => !!document.querySelector('.mqh-pop:not(.is-leaving)'))) { opened = true; break; } await sleep(30); }
        if (!opened) return trials.push({ ...spec, opened: false, start, g0 });
        await sleep(settle);
        await sleep(0);
        const g = await raw.evaluate(geometry, [rowSel, idx]);
        const b = g.buttons[target];
        if (!b) return trials.push({ ...spec, opened: true, noButton: true, g });
        if (shot) await raw.screenshot({ path: path.join(out, shot + '-open.png') });
        const [px, ms] = SPEED[speed];
        const dest = { x: b.x, y: b.y };
        let route;
        if (shape === 'straight') route = line(start, dest, px);
        else if (shape === 'down-then-across') { const m = { x: start.x, y: dest.y }; route = [...line(start, m, px), ...line(m, dest, px)]; }
        else if (shape === 'around') {
            const side = dest.x < start.x ? (g.label || g.art).l - 8 : (g.label || g.art).r + 8;
            const a = { x: side, y: start.y }, m = { x: side, y: dest.y };
            route = [...line(start, a, px), ...line(a, m, px), ...line(m, dest, px)];
        }
        let firstLabelHit = null;
        for (const p of route) {
            await raw.mouse.move(p.x, p.y);
            if (!firstLabelHit && g.label && p.x >= g.label.l && p.x < g.label.r && p.y >= g.label.t && p.y < g.label.b) firstLabelHit = { x: Math.round(p.x), y: Math.round(p.y) };
            await sleep(ms);
        }
        if (shot) await raw.screenshot({ path: path.join(out, shot + '-after.png') });
        await sleep(280);
        const end = await raw.evaluate(([x, y]) => {
            const p = document.querySelector('.mqh-pop:not(.is-leaving)'), h = document.elementFromPoint(x, y), bt = h && h.closest && h.closest('.mqh-pop-actions .mqh-icon');
            return { open: !!p, onButton: bt ? (bt.getAttribute('aria-label') || '').slice(0, 24) : null, hit: h ? h.tagName + '.' + String(h.className.baseVal ?? h.className).slice(0, 40) : null, log: window.__hv.log.slice() };
        }, [dest.x, dest.y]);
        const closeEv = end.log.find(e => e.e === 'leaving' || (e.e === 'removed' && e.immediate));
        const insideLabel = !!(closeEv && closeEv.at && g.label && closeEv.at.x >= g.label.l && closeEv.at.x < g.label.r && closeEv.at.y >= g.label.t && closeEv.at.y < g.label.b);
        const r = { tag, idx, start, target, speed, shape, settle, steps: route.length, dest, belowCard: g.card ? dest.y - g.card.b : null, crossed: firstLabelHit, ok: !!(end.open && end.onButton), open: end.open, onButton: end.onButton, hit: end.hit, closed: closeEv ? { how: closeEv.e === 'removed' ? 'immediate' : 'timed', at: closeEv.at, insideLabel } : null, geo: { card: g.card, art: g.art, label: g.label, pop: g.pop, popArt: g.popArt, popClass: g.popClass, popParent: g.popParent, scrollY: g.scrollY }, log: end.log.slice(-14) };
        trials.push(r);
        try { fs.writeFileSync(path.join(out, 'trials.partial.json'), JSON.stringify(trials)); } catch {}
        return r;
    }

    // First pass: show the geometry and catch one failure on camera.
    const sample = await trial({ tag: 'sample', shot: 'walk-play', target: 'play' });
    await trial({ tag: 'sample', shot: 'walk-more', target: 'more', fx: 0.5 });

    for (const speed of ['slow', 'normal', 'fast'])
        for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.85], [0.2, 0.6], [0.8, 0.6]])
            for (const target of ['play', 'details', 'more']) await trial({ tag: 'matrix', speed, fx, fy, target });
    for (const target of ['play', 'details', 'more']) await trial({ tag: 'flick', speed: 'flick', target });
    for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.85]]) for (const target of ['play', 'details', 'more']) await trial({ tag: 'lshape', shape: 'down-then-across', fx, fy, target });
    for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.7]]) for (const target of ['play', 'more']) await trial({ tag: 'around', shape: 'around', fx, fy, target });
    for (const target of ['play', 'details', 'more']) await trial({ tag: 'during-enlarge', settle: 40, target });
    for (const target of ['play', 'details', 'more']) await trial({ tag: 'first-card', idx: 0, target });

    await hide(true);
    await sleep(100);
    for (const [fx, fy] of [[0.5, 0.5], [0.5, 0.85]]) for (const target of ['play', 'details', 'more']) await trial({ tag: 'control-label-hidden', fx, fy, target });
    await hide(false);

    // Picture of the wall: outline the label rectangle over the open enlarged card.
    await park();
    const g0 = await raw.evaluate(geometry, [rowSel, 1]);
    await raw.mouse.move(g0.art.l + g0.art.w / 2, g0.art.t + g0.art.h / 2, { steps: 4 });
    await sleep(1100);
    const g = await raw.evaluate(geometry, [rowSel, 1]);
    if (g.pop && g.label) {
        await raw.evaluate(l => { const d = document.createElement('div'); d.id = 'hv-outline'; d.style.cssText = `position:fixed;z-index:99999;pointer-events:none;left:${l.l}px;top:${l.t}px;width:${l.w}px;height:${l.h}px;outline:3px solid #ff2d55;background:rgba(255,45,85,.28)`; document.body.append(d); }, g.label);
        await raw.screenshot({ path: path.join(out, 'label-wall.png') });
        await raw.evaluate(() => document.getElementById('hv-outline').remove());
    }

    fs.writeFileSync(path.join(out, 'trials.json'), JSON.stringify(trials, null, 1));
    const groups = {};
    for (const t of trials) {
        if (t.tag === undefined || t.skipped || t.noButton || t.opened === false) continue;
        const k = [t.tag, t.shape, t.speed].join('/');
        const v = groups[k] = groups[k] || { n: 0, ok: 0, closedInLabel: 0, closedElsewhere: 0, crossed: 0 };
        v.n++; if (t.ok) v.ok++; if (t.crossed) v.crossed++;
        if (t.closed) { if (t.closed.insideLabel) v.closedInLabel++; else v.closedElsewhere++; }
    }
    const notOpened = trials.filter(t => t.opened === false || t.skipped || t.noButton).length;
    return { facts, geometry: sample && sample.geo, belowCardPx: sample && sample.belowCard, notOpened, groups, failuresElsewhere: trials.filter(t => !t.ok && t.closed && !t.closed.insideLabel).slice(0, 6).map(t => ({ tag: t.tag, shape: t.shape, speed: t.speed, target: t.target, start: t.start, closed: t.closed, log: t.log })) };
};
