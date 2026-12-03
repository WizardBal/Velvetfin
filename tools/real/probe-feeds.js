'use strict';
// A real new film arrives in a real library while someone is partway down Home. It goes into the
// folder the server really scans, which the rig clones for each run, and is removed afterwards.
const fs = require('fs'), path = require('path');
const assert = require('node:assert/strict');

async function verifyBrowseBack(raw, base, useHeader) {
    await raw.goto(new URL('web/#/home', base).href);
    const row = raw.locator('#indexPage:not(.hide) .mqh-row[data-row="latestMovies"]');
    const card = row.locator('.mqh-card[data-id]').first();
    await card.waitFor({ state: 'visible' });
    const homeHash = await raw.evaluate(() => location.hash);
    await row.locator('.mqh-more').click();
    const backRequests = await raw.locator('.mqh-browse-back:visible').evaluate((button, useHeader) => {
        if (history.state?.mqBrowse !== 'latestMovies') throw Error('See all did not own its native history entry');
        const second = useHeader ? [...document.querySelectorAll('.skinHeader a[href], .MuiAppBar-root a[href]')].find(link => {
            const url = new URL(link.href);
            return link.getClientRects().length && url.origin === location.origin &&
                /^#\/(?:home(?:\.html)?\/?(?:\?tab=0)?)?$/.test(url.hash);
        }) : button;
        if (!second) throw Error('The visible native Home link is missing');
        const back = history.back;
        let requests = 0;
        // Deliver both activations before the browser can settle the first traversal.
        history.back = () => { requests++; };
        try {
            button.click();
            second.click();
            if (useHeader && document.querySelector('.mqh-browse')) throw Error('Native Home did not close the feed immediately');
        } finally { history.back = back; }
        if (requests) history.back();
        return requests;
    }, useHeader);
    await raw.waitForFunction(hash => location.hash === hash && !document.querySelector('.mqh-browse'), homeHash);
    await card.waitFor({ state: 'visible' });
    assert.equal(backRequests, 1, useHeader ? 'feed Back and native Home must share one traversal' :
        'two See all Back activations must request one native traversal');
    return { backRequests, homeRestored: true };
}

module.exports = async ({ raw, base, sleep, out }) => {
    const backMode = process.env.VF_BROWSE_BACK;
    if (backMode === '1' || backMode === 'header') return verifyBrowseBack(raw, base, backMode === 'header');
    const report = {};
    let added = null;
    try {
        await raw.addInitScript(() => {
            const log = window.__ws = [], Real = window.WebSocket;
            window.WebSocket = class extends Real {
                constructor(...args) {
                    super(...args);
                    this.addEventListener('message', e => {
                        try { const m = JSON.parse(e.data); if (m.MessageType === 'LibraryChanged') log.push({ at: Math.round(performance.now()), added: (m.Data.ItemsAdded || []).length, updated: (m.Data.ItemsUpdated || []).length, removed: (m.Data.ItemsRemoved || []).length }); } catch (_) {}
                    });
                }
            };
        });
        await raw.goto('about:blank');
        await raw.goto(new URL('web/#/home', base).toString());
        await raw.waitForSelector('.mqh-row[data-row="latestMovies"] .mqh-card[data-id]', { timeout: 30000 });
        await sleep(45000); // Let the server's own start-up changes pass.
        await raw.evaluate(() => {
            const feed = document.querySelector('.mqh-row[data-row="latestMovies"]');
            feed.scrollIntoView({ block: 'center' });
            document.querySelector('.mqh-hero').__mark = true;
            document.querySelectorAll('.mqh-row[data-row]').forEach(r => { r.__mark = true; });
        });
        await raw.mouse.move(4, 4);
        await sleep(1000);
        const look = () => raw.evaluate(() => {
            const feed = document.querySelector('.mqh-row[data-row="latestMovies"]');
            const rows = [...document.querySelectorAll('.mqh-row[data-row]')];
            return { scrollY: Math.round(scrollY), heroKept: !!document.querySelector('.mqh-hero').__mark, first: (feed.querySelector('.mqh-card[data-id] [aria-label]') || {}).ariaLabel || feed.querySelector('.mqh-card[data-id]').textContent.trim().slice(0, 40),
                feedKept: !!feed.__mark, rowsTotal: rows.length, rowsReplaced: rows.filter(r => !r.__mark).map(r => r.getAttribute('data-row')), blank: !!document.querySelector('.mqh-refresh') };
        });
        report.before = await look();
        const library = await raw.evaluate(async () => {
            const who = 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1"';
            const login = await (await fetch('/Users/AuthenticateByName', { method: 'POST', headers: { Authorization: who, 'Content-Type': 'application/json' }, body: JSON.stringify({ Username: 'rigadmin', Pw: 'rig-pass-1' }) })).json();
            const folders = await (await fetch('/Library/VirtualFolders', { headers: { Authorization: who + ', Token="' + login.AccessToken + '"' } })).json();
            return folders.find(f => f.Name === 'Movies').Locations[0];
        });
        report.library = library;
        const source = fs.readdirSync(library).map(n => path.join(library, n)).find(p => fs.statSync(p).isDirectory());
        added = path.join(library, 'A Brand New Arrival (2027)');
        fs.mkdirSync(added);
        const file = fs.readdirSync(source).find(n => /\.(mp4|mkv|avi|m4v)$/i.test(n));
        fs.copyFileSync(path.join(source, file), path.join(added, 'A Brand New Arrival (2027)' + path.extname(file)));
        report.status = await raw.evaluate(async () => {
            const who = 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1"';
            const login = await (await fetch('/Users/AuthenticateByName', { method: 'POST', headers: { Authorization: who, 'Content-Type': 'application/json' }, body: JSON.stringify({ Username: 'rigadmin', Pw: 'rig-pass-1' }) })).json();
            return (await fetch('/Library/Refresh', { method: 'POST', headers: { Authorization: who + ', Token="' + login.AccessToken + '"' } })).status;
        });
        const t0 = Date.now();
        report.samples = [];
        while (Date.now() - t0 < 120000) {
            const now = await look();
            if (/Brand New Arrival/i.test(now.first || '')) { report.arrivedAfterMs = Date.now() - t0; report.after = now; break; }
            if (report.samples.length < 30) report.samples.push({ ms: Date.now() - t0, ...now });
            await sleep(2000);
        }
        report.end = await look();
        report.messages = await raw.evaluate(() => window.__ws);
        report.server = await raw.evaluate(async () => {
            const c = JSON.parse(localStorage.getItem('jellyfin_credentials')).Servers[0];
            const h = { Authorization: 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1", Token="' + c.AccessToken + '"' };
            const found = await (await fetch('/Items?userId=' + c.UserId + '&Recursive=true&IncludeItemTypes=Movie&SearchTerm=Arrival&Fields=DateCreated,Path', { headers: h })).json();
            const latest = await (await fetch('/Items/Latest?userId=' + c.UserId + '&IncludeItemTypes=Movie&Limit=3&Fields=DateCreated', { headers: h })).json();
            return { found: found.Items.map(i => [i.Name, i.DateCreated]), latest: latest.map(i => [i.Name, i.DateCreated]) };
        });
        await raw.screenshot({ path: path.join(out, 'feeds.png') });
    } finally {
        fs.writeFileSync(path.join(out, 'feeds.json'), JSON.stringify(report, null, 1));
        if (added) fs.rmSync(added, { recursive: true, force: true });
    }
    return report;
};
