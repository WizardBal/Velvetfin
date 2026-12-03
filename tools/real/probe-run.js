'use strict';
// Scratch: sign in to a real rig server, seed resume data, then run the probe module named by VF_PROBE.
// The probe exports async ({page, raw, base, api, sleep, out, ids, log, signIn, account}) => any JSON-able result.
const fs = require('fs'), path = require('path');
const { launch, sleep, playwright } = require(path.join(process.env.VF_E2E, 'playwright.js'));
function arg(n, f) { const i = process.argv.indexOf('--' + n); return i < 0 ? f : process.argv[i + 1]; }
const base = arg('base'), user = arg('user'), password = arg('password'), OUT = process.env.VF_PROBE_OUT || arg('output');
fs.mkdirSync(OUT, { recursive: true });
const report = { label: process.env.VF_LABEL, errors: [], logs: [] };

async function signIn(page, name = user, secret = password) {
    await page.navigate(new URL('web/', base).toString());
    const end = Date.now() + 60000;
    let typed = false;
    while (Date.now() < end) {
        const s = await page.raw.evaluate(() => ({
            form: [...document.querySelectorAll('#txtManualName')].some(n => n.getBoundingClientRect().width > 0),
            manual: [...document.querySelectorAll('.btnManual')].some(x => x.getBoundingClientRect().width > 0),
            // TV deliberately keeps native Home. Other plugin layouts must
            // still finish mounting Velvetfin before measurement begins.
            home: !!document.querySelector('.mqh-root') ||
                (!document.getElementById('velvetfin-config') || document.documentElement.classList.contains('layout-tv')) && !!document.querySelector('#indexPage:not(.hide)')
        }));
        if (s.home) return;
        if (s.form && !typed) {
            typed = true;
            const field = page.raw.locator('#txtManualName:visible').last(), form = field.locator('xpath=ancestor::form');
            await field.fill(name);
            await form.locator('#txtManualPassword:visible').fill(secret);
            await form.locator('button[type=submit]:visible,.button-submit:visible').first().click();
        } else if (s.manual && !typed) {
            await page.raw.locator('.btnManual:visible').first().click({ timeout: 1000 }).catch(() => {});
        }
        await sleep(200);
    }
    throw Error('sign in timed out');
}

(async () => {
    const touchTrace = process.env.VF_MODES === 'touch-scroll';
    const browser = await launch({ engine: arg('engine', 'chromium'), layout: touchTrace ? 'mobile' : process.env.VF_LAYOUT || 'desktop', base, pidFile: arg('pid-file') });
    try {
        const phone = touchTrace ? playwright.devices['Pixel 7'] : null;
        const page = await browser.newPage(touchTrace ? {
            userAgent: phone.userAgent, viewport: { width: 412, height: 915 }, deviceScaleFactor: phone.deviceScaleFactor,
            isMobile: phone.isMobile, hasTouch: phone.hasTouch, reducedMotion: 'no-preference',
            captureJsInitiatorStacks: false, captureJsTraffic: false, captureJsLifecycle: false
        } : undefined);
        if (!touchTrace) await page.raw.setViewportSize({ width: Number(process.env.VF_W || 2560), height: Number(process.env.VF_H || 1300) });
        // VF_ACCOUNT names a person in the rig's people.json; the default is the rig's ordinary user.
        const account = process.env.VF_ACCOUNT ? JSON.parse(fs.readFileSync(arg('people'), 'utf8')).users[process.env.VF_ACCOUNT] : { Name: user, Password: password };
        await signIn(page, account.Name, account.Password);
        await sleep(1500);
        const api = async (p, opts) => page.raw.evaluate(async ([p, opts]) => {
            const c = JSON.parse(localStorage.getItem('jellyfin_credentials')).Servers[0];
            const h = { Authorization: 'MediaBrowser Client="c", Device="d", DeviceId="d", Version="1", Token="' + c.AccessToken + '"', 'Content-Type': 'application/json' };
            const r = await fetch(p.replace(/\{uid\}/g, c.UserId), { ...(opts || {}), headers: h });
            const t = await r.text();
            try { return t ? JSON.parse(t) : null; } catch { return { status: r.status, text: t.slice(0, 200) }; }
        }, [p, opts]);
        const views = await api('/UserViews?userId={uid}');
        const movies = views.Items.find(v => v.Name === 'Movies') || views.Items.find(v => v.CollectionType === 'movies');
        const shows = views.Items.find(v => v.CollectionType === 'tvshows');
        const ids = { movies: movies && movies.Id, shows: shows && shows.Id };
        const movieList = (await api('/Items?userId={uid}&ParentId=' + movies.Id + '&Recursive=true&IncludeItemTypes=Movie&Limit=4&Fields=RunTimeTicks')).Items;
        const episodes = (await api('/Items?userId={uid}&Recursive=true&IncludeItemTypes=Episode&Limit=4&Fields=RunTimeTicks,SeriesId')).Items;
        ids.movie = movieList[0] && movieList[0].Id; ids.episode = episodes[0] && episodes[0].Id; ids.series = episodes[0] && episodes[0].SeriesId;
        // Seed Continue Watching so the landscape row exists on Home.
        for (const it of [...movieList.slice(0, 3), ...episodes.slice(0, 3)]) {
            const ticks = Math.max(1, Math.floor((it.RunTimeTicks || 600000000) * 0.4));
            await api('/UserItems/' + it.Id + '/UserData?userId={uid}', { method: 'POST', body: JSON.stringify({ PlaybackPositionTicks: ticks, Played: false, LastPlayedDate: new Date().toISOString() }) });
        }
        if (process.env.VF_FEATURED_RESUME === '1') {
            const userData = await api('/Users/{uid}/Items/' + ids.movie);
            if (!userData?.UserData?.PlaybackPositionTicks) throw Error('The Featured fixture movie has no saved position');
            await api('/Users/{uid}/FavoriteItems/' + ids.movie, { method: 'POST' });
            const prefs = '/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin';
            const display = await api(prefs);
            display.CustomPrefs = Object.assign({}, display.CustomPrefs, { hero: 'favorites' });
            await api(prefs, { method: 'POST', body: JSON.stringify(display) });
            if ((await api(prefs))?.CustomPrefs?.hero !== 'favorites') throw Error('The native Featured fixture preference did not save');
            await page.raw.reload();
        }
        const hide = String(process.env.VF_HIDDEN || '').split(',').filter(Boolean);
        if (hide.length || process.env.VF_SMALL === '1') {
            // The same stored form Customize writes: libsHidden is a comma-separated id list.
            const dp = await api('/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin');
            if (hide.length) Object.assign(dp.CustomPrefs, { libsCustom: '1', libsHidden: views.Items.filter(v => hide.includes(v.Name)).map(v => v.Id).join(',') });
            if (process.env.VF_SMALL === '1') dp.CustomPrefs.cardSizes = JSON.stringify({ home: 'small', browse: 'small', library: 'small', seasons: 'small', episodes: 'small' });
            await api('/DisplayPreferences/velvetfin?userId={uid}&client=velvetfin', { method: 'POST', body: JSON.stringify(dp) });
            report.hidden = views.Items.filter(v => hide.includes(v.Name)).map(v => v.Name);
        }
        report.resume = (await api('/UserItems/Resume?userId={uid}&Limit=6')).Items?.map(i => i.Name);
        const probe = require(path.resolve(process.env.VF_PROBE));
        report.result = await probe({ page, raw: page.raw, base, api, sleep, out: OUT, ids, log: m => report.logs.push(m), signIn, account });
    } catch (e) { report.errors.push(e.stack || String(e)); }
    finally {
        await browser.close();
        fs.writeFileSync(path.join(OUT, 'probe.json'), JSON.stringify(report, null, 1));
        const passed = report.errors.length === 0 && report.result?.passed !== false;
        console.log(JSON.stringify({ done: true, passed, errors: report.errors.length }));
        if (!passed) process.exitCode = 1;
    }
})();
