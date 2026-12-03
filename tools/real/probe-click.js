'use strict';
// What the owner feels on a library click: a real mouse click on a library link from Home, how long
// the browser takes to respond (INP), the long tasks around it, and which scripts held it up.
// Env: VF_CPU=<rate> throttles the CPU, VF_WAITS=6000,1000 is how long Home settles before the click.
module.exports = async ({ raw, base, sleep }) => {
    const cdp = await raw.context().newCDPSession(raw);
    await cdp.send('Network.enable');
    const rate = Number(process.env.VF_CPU || 4);
    if (rate > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate });
    await raw.addInitScript(() => {
        const log = { events: [], tasks: [], frames: [] };
        window.__click = log;
        const on = (type, options, fn) => { try { new PerformanceObserver(l => l.getEntries().forEach(fn)).observe({ type, buffered: true, ...options }); } catch (_) {} };
        on('event', { durationThreshold: 16 }, e => log.events.push({ name: e.name, start: Math.round(e.startTime), dur: Math.round(e.duration), wait: Math.round(e.processingStart - e.startTime), work: Math.round(e.processingEnd - e.processingStart) }));
        on('longtask', {}, e => log.tasks.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }));
        on('long-animation-frame', {}, e => log.frames.push({ start: Math.round(e.startTime), dur: Math.round(e.duration), blocking: Math.round(e.blockingDuration), style: Math.round(e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0), scripts: e.scripts.slice(0, 5).map(s => ({ dur: Math.round(s.duration), who: String(s.sourceFunctionName || s.invoker || '').slice(0, 50), src: String(s.sourceURL || '').split('/').pop().split('?')[0].slice(0, 40) })) }));
    });
    const runs = [];
    for (const wait of String(process.env.VF_WAITS || '6000,6000,6000,1000,1000').split(',').map(Number)) {
        await raw.goto('about:blank');
        await raw.goto(new URL('web/#/home', base).toString());
        await raw.waitForSelector('.mqh-row:not(.mqh-skel) .mqh-card[data-id]', { timeout: 20000 }).catch(() => {});
        await sleep(wait);
        const spot = await raw.evaluate(() => {
            const inView = n => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top >= 0 && r.top < innerHeight; };
            const link = [...document.querySelectorAll('a[href*="topParentId"], a[href*="parentId"], .emby-tab-button, .headerTabs a')].filter(inView).find(n => /Movies|TV Shows|Anime/.test(n.textContent));
            if (!link) return { none: [...document.querySelectorAll('header a, .MuiAppBar-root a, .MuiAppBar-root button')].slice(0, 12).map(n => (n.textContent || n.getAttribute('aria-label') || n.tagName).trim().slice(0, 24)) };
            const r = link.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2, text: link.textContent.trim().slice(0, 20) };
        });
        if (!spot.x) { runs.push({ wait, spot }); continue; }
        const before = await raw.evaluate(() => { const c = window.__click, t = performance.now(); return { t: Math.round(t), events: c.events.length, tasks: c.tasks.length, frames: c.frames.length, dom: document.getElementsByTagName('*').length }; });
        await raw.mouse.move(spot.x, spot.y);
        await raw.mouse.down();
        await raw.mouse.up();
        const t0 = Date.now();
        await raw.waitForFunction(() => [...document.querySelectorAll('.card[data-id], .card[data-type]')].some(n => !n.closest('.mqh-root') && n.getBoundingClientRect().width > 0), null, { timeout: 15000 }).catch(() => {});
        const cards = Date.now() - t0;
        await sleep(1500);
        const r = await raw.evaluate(b => { const c = window.__click; return { events: c.events.slice(b.events), tasks: c.tasks.slice(b.tasks), frames: c.frames.slice(b.frames) }; }, before);
        const clicks = r.events.filter(e => ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'].includes(e.name));
        runs.push({ wait, link: spot.text, dom: before.dom, inp: Math.max(0, ...clicks.map(e => e.dur)), clicks: clicks.slice(0, 5), cards, longTotal: r.tasks.reduce((s, t) => s + t.dur, 0), longest: Math.max(0, ...r.tasks.map(t => t.dur)), tasks: r.tasks.length, frames: r.frames.sort((a, b) => b.dur - a.dur).slice(0, 4) });
    }
    return runs;
};
