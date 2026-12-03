'use strict';

// Real-browser F-12 focus, pointer and visibility regression on embedded assets.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const { assetPath } = require('../../tools/test_assets.cjs');
const files = [
    'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js',
    'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css',
    'tests/browser/hero-focus.cjs', 'tools/browser/offline_launch.cjs',
    'plugin/tools/rig/e2e/firefox-offline-policies.json',
    'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/preview.js'
];
const hashes = () => Object.fromEntries(files.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
const before = hashes();
const source = require('../../tools/source-fixture.cjs').injectRuntimeExports(fs.readFileSync(path.join(root, files[0]), 'utf8'), 'window.heroTest={Home,CFG,Data};\n');
const css = fs.readFileSync(path.join(root, files[1]), 'utf8');
const html = `<!doctype html><html class="layout-desktop"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link id="velvetfin-theme" rel="stylesheet"><script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["latestMovies"],"heroSource":"latest"}</script>
<style>body{margin:0;background:#111;color:white}.hide,[hidden]{display:none!important}.page{min-height:100vh}.skinHeader{height:48px}${css} .mqh-hero{height:300px!important}</style></head>
<body><header class="skinHeader"><button class="headerUserButton">User</button></header><div id="indexPage" class="page"><div id="homeTab"></div></div>
<script>const withResume=new URLSearchParams(location.search).has('featured-resume');const titles=['Aurora','Borealis','Desert','Evergreen','Fjord','Galaxy'];const movies=titles.map((name,i)=>({Id:'movie'+i,Name:name,Type:'Movie',MediaType:'Video',ServerId:'server',ImageTags:{Primary:'test'},BackdropImageTags:['test'],...(withResume?{RunTimeTicks:600000000}:{}),UserData:withResume&&i===0?{PlaybackPositionTicks:240000000}:{}}));
window.ApiClient={getCurrentUserId:()=> 'viewer',serverId:()=> 'server',getUrl:(p)=>'/fixture/'+p,
 getJSON:async u=>u.includes('DisplayPreferences')?{CustomPrefs:{home:'on',hero:'latest'}}:u.includes('Velvetfin/Settings')?{defaultHidden:[]}:u.includes('UserViews')?{Items:[{Id:'movies',Name:'Movies',CollectionType:'movies'}]}:{Items:movies,TotalRecordCount:movies.length},
 ajax:async()=>({}),getItem:async(_user,id)=>withResume?movies.find(movie=>movie.Id===id):movies[0]};</script></body></html>`;

async function exercise(engine, mobile) {
    const browser = await playwright[engine].launch({ headless: true });
    const context = await browser.newContext(mobile ? { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 720 } });
    try {
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', route => {
            const url = new URL(route.request().url());
            if (!route.request().url().startsWith('https://fixture.invalid/web/')) return route.abort();
            const chunk = /^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(url.pathname);
            if (chunk) return route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: fs.readFileSync(assetPath(chunk[1] + '.js', __filename), 'utf8') });
            return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
        });
        await page.goto('https://fixture.invalid/web/index.html#/home');
        await page.addScriptTag({ content: source });
        await page.waitForSelector('.mqh-slide.is-active .mqh-btn--play', { state: 'visible', timeout: 12000 });
        assert((await page.evaluate(() => window.heroTest.Home.hero.items.length)) > 1, 'fixture requires multiple distinct featured titles');
        const artwork = await page.locator('.mqh-slide.is-active > .mqh-hit').evaluate(hit => {
            const art = hit.parentElement.querySelector('.mqh-slide-art');
            const rule = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules])
                .find(rule => rule.selectorText === '.mqh-slide > .mqh-hit' && rule.style.getPropertyValue('inset'));
            const rectangle = node => {
                const bounds = node.getBoundingClientRect();
                return [bounds.x, bounds.y, bounds.width, bounds.height].map(Math.round);
            };
            const destination = rectangle(hit), artwork = rectangle(art);
            const inline = hit.style.inset, priority = rule.style.getPropertyPriority('inset');
            const inset = rule.style.removeProperty('inset');
            try { return { destination, artwork, inline, priority, withoutInset: rectangle(hit) }; }
            finally { rule.style.setProperty('inset', inset, priority); }
        });
        assert.equal(artwork.inline, '', 'the Featured artwork inset belongs to the stylesheet');
        assert.equal(artwork.priority, '', 'the owned artwork rule needs no override priority');
        assert.deepEqual(artwork.destination, artwork.artwork, 'the Details hit area matches the visible Featured artwork');
        assert.notDeepEqual(artwork.withoutInset, artwork.artwork, 'the geometry check detects a missing stylesheet inset');
        if (!mobile) {
            const actions = await page.locator('.mqh-slide.is-active .mqh-actions').evaluate(row => {
                const play = row.querySelector('.mqh-btn--play'), list = row.querySelector('.mqh-hero-fav');
                const rules = Array.from(document.styleSheets, sheet => Array.from(sheet.cssRules)).flat();
                const physical = (node, axis) => axis === 'marginTop' ? parseFloat(getComputedStyle(node).marginTop) : node.getBoundingClientRect()[axis];
                const probes = [
                    [row, '.mqh-actions', 'margin-block-start', 'marginTop', '12px'],
                    [play, '.mqh-hero .mqh-actions .mqh-btn', 'block-size', 'height', '64px'],
                    [play.querySelector('svg'), '.mqh-btn svg', 'inline-size', 'width', '28px'],
                    [play.querySelector('svg'), '.mqh-btn svg', 'block-size', 'height', '28px'],
                    [list, '.mqh-icon', 'inline-size', 'width', '64px'],
                    [list, '.mqh-icon', 'block-size', 'height', '64px'],
                    [list.querySelector('svg'), '.mqh-icon svg', 'inline-size', 'width', '28px'],
                    [list.querySelector('svg'), '.mqh-icon svg', 'block-size', 'height', '28px'],
                ];
                const measurements = probes.map(([node, selector, property, axis, replacement]) => {
                    const style = rules.find(rule => rule.selectorText === selector).style;
                    const value = style.getPropertyValue(property), before = physical(node, axis);
                    style.setProperty(property, replacement);
                    let changed;
                    try { changed = physical(node, axis); } finally {
                        if (value) style.setProperty(property, value); else style.removeProperty(property);
                    }
                    return { selector, property, value, before, changed, restored: physical(node, axis) };
                });
                const genericButtons = rules.flatMap(rule => rule instanceof CSSMediaRule ? Array.from(rule.cssRules) : [rule])
                    .filter(rule => ['.mqh-btn', '.mqh-actions .mqh-btn'].includes(rule.selectorText));
                return { measurements, fixedHeights: genericButtons.map(rule => [rule.style.height, rule.style.blockSize]) };
            });
            assert.deepEqual(actions.fixedHeights, [['', ''], ['', '']], 'Featured owns button height through its wrapping rule');
            assert.deepEqual(actions.measurements.map(action => action.value), ['0.35rem', 'auto', '1.25em', '1.25em', '3em', '3em', '1.3em', '1.3em']);
            for (const action of actions.measurements) {
                assert(action.changed > action.before + 1, 'the authored size affects the actual control ' + JSON.stringify(action));
                assert.equal(action.restored, action.before);
            }
        } else {
            const icons = await page.locator('.mqh-slide.is-active :is(.mqh-btn--play, .mqh-mobile-list)').evaluateAll(buttons => buttons.map(button => {
                const icon = button.querySelector('svg'), style = getComputedStyle(icon);
                const { width, height } = icon.getBoundingClientRect();
                return { width, height, em: parseFloat(getComputedStyle(button).fontSize), shrink: style.flexShrink };
            }));
            assert.equal(icons.length, 2);
            for (const icon of icons) {
                assert(Math.abs(icon.width - icon.em) < 0.05 && Math.abs(icon.height - icon.em) < 0.05,
                    'mobile Featured glyph follows the button font size: ' + JSON.stringify(icon));
                assert.equal(icon.shrink, '0', 'Featured actions retain the common no-shrink icon rule');
            }
        }
        await page.evaluate(() => { const hero = window.heroTest.Home.hero, go = hero.go; window.calls = []; hero.go = function (index) { window.calls.push(index); return go.call(this, index); }; window.heroTest.CFG.heroSeconds = 0.15; hero.schedule(); });
        const hero = page.locator('.mqh-hero');
        const play = page.locator('.mqh-slide.is-active .mqh-btn--play');
        await play.focus();
        assert(await play.evaluate(node => document.activeElement === node), 'Play receives focus');
        await hero.hover({ position: { x: 5, y: 5 } });
        const viewport = page.viewportSize();
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
        const original = await page.evaluate(() => window.heroTest.Home.hero.index);
        await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => window.heroTest.Home.hero.index), original, 'pointer exit must not rotate focused content');
        await page.evaluate(() => { const hero = window.heroTest.Home.hero; hero.go(hero.index + 1); });
        assert.notEqual(await page.evaluate(() => window.heroTest.Home.hero.index), original, 'explicit navigation moves to the next featured title');
        assert(await page.evaluate(() => {
            const hero = window.heroTest.Home.hero, active = document.activeElement;
            return hero.stage.children[hero.index].contains(active) && !active.closest('[aria-hidden="true"]');
        }), 'explicit movement keeps focus in the newly visible slide');
        for (let n = 0; n < 5; n++) {
            await page.keyboard.press('Tab');
            assert(await page.evaluate(() => !document.activeElement.closest('[aria-hidden="true"]')), 'Tab never leaves focus in a hidden slide');
        }
        await page.locator('.headerUserButton').focus();
        await page.mouse.move(viewport.width - 1, viewport.height - 1);
        const after = await page.evaluate(() => window.heroTest.Home.hero.index);
        try { await page.waitForFunction(value => window.heroTest.Home.hero.index !== value, after, { timeout: 4000 }); }
        catch (error) {
            const detail = await page.evaluate(() => { const hero = window.heroTest.Home.hero; return { index: hero.index, items: hero.items.length, paused: hero.paused, manual: hero.manualPaused, mouseOver: hero.mouseOver, seconds: hero.seconds(), inView: hero.inView, shown: !!hero.node.offsetParent, hidden: document.hidden, rotationPending: !!hero.rotation?.pending, isCurrent: window.heroTest.Data.sessionLifetime.isActive(hero.actor), calls: window.calls, focus: document.activeElement.outerHTML }; });
            throw new Error('Featured did not resume: ' + JSON.stringify(detail), { cause: error });
        }
        // The resume assertion is complete. Hold auto-rotation while testing keyboard direction.
        await hero.getByRole('button', { name: 'Pause Featured' }).click();
        await hero.getByRole('button', { name: 'Resume Featured' }).waitFor({ state: 'visible' });
        for (const [pageDirection, heroDirection, forwardKey] of [['ltr', 'rtl', 'ArrowLeft'], ['rtl', 'ltr', 'ArrowRight']]) {
            await page.locator('.mqh-dot').first().focus();
            const before = await page.evaluate(([pageDir, heroDir]) => {
                document.documentElement.dir = pageDir;
                const current = window.heroTest.Home.hero;
                current.node.dir = heroDir;
                return { index: current.index, count: current.items.length, direction: getComputedStyle(current.node).direction };
            }, [pageDirection, heroDirection]);
            assert.equal(before.direction, heroDirection);
            await page.keyboard.press(forwardKey);
            assert.equal(await page.evaluate(() => window.heroTest.Home.hero.index), (before.index + 1) % before.count,
                `keyboard must follow the nested ${heroDirection} carousel direction`);
        }
        if (!mobile) await verifyResumeGeometry(page);
        assert.deepEqual(errors, []);
        console.log(`PASS ${engine} ${mobile ? 'mobile' : 'desktop'}: focus, mouse exit, explicit navigation and resume`);
    } finally {
        await browser.close();
    }
}

async function verifyResumeGeometry(page) {
    await page.goto('https://fixture.invalid/web/index.html?featured-resume=1#/home');
    await page.addScriptTag({ content: source });
    await page.locator('.mqh-slide[data-id="movie0"]').waitFor({ state: 'attached' });
    const slideIndex = await page.locator('.mqh-slide').evaluateAll(slides => slides.findIndex(slide => slide.dataset.id === 'movie0'));
    await page.locator('.mqh-dot').nth(slideIndex).click();
    const track = page.locator('.mqh-slide.is-active[data-id="movie0"] .mqh-resume .mqh-bar');
    await track.waitFor({ state: 'visible' });
    const resume = await track.evaluate(bar => {
        const rule = Array.from(document.styleSheets, sheet => Array.from(sheet.cssRules)).flat()
            .find(rule => rule.selectorText === '.mqh-resume .mqh-bar');
        const dimensions = () => { const rect = bar.getBoundingClientRect(); return [rect.width, rect.height]; };
        const properties = ['inline-size', 'block-size'];
        const values = properties.map(property => rule.style.getPropertyValue(property));
        const before = dimensions();
        rule.style.setProperty('inline-size', '100px');
        rule.style.setProperty('block-size', '8px');
        let changed;
        try { changed = dimensions(); } finally {
            properties.forEach((property, index) => {
                if (values[index]) rule.style.setProperty(property, values[index]);
                else rule.style.removeProperty(property);
            });
        }
        const ltr = bar.firstElementChild.getBoundingClientRect().left - bar.getBoundingClientRect().left;
        bar.dir = 'rtl';
        const rtl = bar.getBoundingClientRect().right - bar.firstElementChild.getBoundingClientRect().right;
        const fraction = bar.firstElementChild.getBoundingClientRect().width / before[0];
        bar.removeAttribute('dir');
        return { values, before, changed, restored: dimensions(), ltr, rtl, fraction };
    });
    assert.deepEqual(resume.values, ['9rem', '4px']);
    assert.equal(resume.before[1], 4);
    assert.deepEqual(resume.changed, [100, 8]);
    assert.deepEqual(resume.restored, resume.before);
    assert(Math.abs(resume.ltr) < 0.05 && Math.abs(resume.rtl) < 0.05 && Math.abs(resume.fraction - .4) < .01,
        'the actual resume fill follows the inline start and keeps the saved fraction');
}

// F-07 uses a separate full-production-runtime fixture. Native Jellyfin's
// retained main/card styles own layout; only server responses and theme token
// values are supplied here. No geometry, visibility or input CSS is replaced.
async function arrowFixture(browser, width) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: true, reducedMotion: 'reduce' });
    const page = await context.newPage(), errors = [], messages = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { messages.push({ type: message.type(), text: message.text().slice(0, 1000) }); if (messages.length > 30) messages.shift(); });
    const native = require('../../tools/browser/f14-search-inputs.cjs').nativeFiles(root);
    const nativeCss = fs.readFileSync(path.join(root, native.main), 'utf8');
    const cardCss = fs.readFileSync(path.join(root, native.card), 'utf8');
    const themeCss = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('theme-core.css', __filename), 'utf8');
    const runtime = require('../../tools/dom_runtime.cjs').buildFullRuntime(
        fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('velvetfin.js', __filename), 'utf8'), 'arrowTest', 'Home,Prefs,Data,Pop,CFG,Services');
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'https://arrows.fixture.invalid') return route.abort();
        const chunk = /^\/web\/velvetfin\/(browse|customize|details|preview|repairs|services)\.js$/.exec(url.pathname);
        if (chunk) return route.fulfill({ status: 200, contentType: 'application/javascript; charset=utf-8', body: fs.readFileSync(assetPath(chunk[1] + '.js', __filename), 'utf8') });
        if (url.pathname !== '/web/index.html') return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900"><rect width="600" height="900" fill="#283448"/></svg>' });
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><html class="layout-desktop" dir="ltr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<script id="velvetfin-config" type="application/json">{"home":true,"theme":true,"rows":["latestMovies"],"heroSource":"latest","heroSeconds":0}</script>
<style>:root{--mq-bg-rgb:11 12 15;--mq-raised-rgb:27 28 34;--mq-text-rgb:245 245 247;--mq-dim-rgb:152 153 162;--mq-accent-rgb:229 9 20;--mq-focus-rgb:245 245 247;--mq-play-bg-rgb:245 245 247;--mq-play-fg-rgb:11 12 15;--mq-radius:14px;--mq-font:system-ui}</style>
</head><body><header class="skinHeader"><div class="headerTop flex align-items-center"><div class="headerLeft"></div><div class="headerRight"><button class="headerUserButton" aria-label="User">User</button></div></div></header>
<div id="indexPage" style="outline:0" data-role="page" data-dom-cache="true" class="page homePage libraryPage allLibraryPage backdropPage pageWithAbsoluteTabs withTabs" data-backdroptype="movie,series,book"><div class="tabContent pageTabContent is-active" id="homeTab" data-index="0"><div class="sections"></div></div><div class="tabContent pageTabContent" id="favoritesTab" data-index="1"><div class="sections"></div></div></div></body></html>` });
    });
    await page.goto('https://arrows.fixture.invalid/web/index.html#/home');
    for (const content of [nativeCss, cardCss, themeCss, css]) await page.addStyleTag({ content });
    await page.evaluate(() => {
        // Distinct names must also be distinct franchises: production intentionally
        // treats a common title stem with numeric suffixes as one franchise.
        const movies = Array.from({ length: 32 }, (_, i) => ({ Id: i.toString(16).padStart(32, '0'), Name: 'Movie ' + String.fromCharCode(65 + Math.floor(i / 26)) + String.fromCharCode(65 + i % 26) + ' Landscape',
            Type: 'Movie', MediaType: 'Video', ServerId: 'server', ImageTags: { Primary: 'p' }, BackdropImageTags: ['b'], UserData: {}, Genres: ['Drama'] }));
        window.ApiClient = { serverId: () => 'server', getCurrentUserId: () => 'viewer',
            getUrl: (p, params) => { const u = new URL(p, 'https://arrows.fixture.invalid/'); for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v); return u.href; },
            getJSON: async value => value.includes('DisplayPreferences') ? { CustomPrefs: { home: 'on', hero: 'latest' } }
                : value.includes('Velvetfin/Settings') ? { defaultHidden: [] }
                : value.includes('UserViews') ? { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] }
                : { Items: movies, TotalRecordCount: movies.length },
            getItem: async (_, id) => movies.find(item => item.Id === id), ajax: async () => ({}) };
        window.arrowEvents = [];
        const popState = () => {
            const p = window.arrowTest?.Pop;
            return p ? { gesture: !!p.touchGesture, click: !!p.touchClick, pending: !!p.touchPending, mode: p.touchMode,
                scrolling: p.scrolling, menu: !!p.menu, card: p.card?.dataset.id, node: !!p.node,
                input: p.root?.dataset.input, rootConnected: p.root?.isConnected, hash: location.hash, scrollY } : null;
        };
        for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click', 'scroll']) window.addEventListener(type, e => {
            const target = e.target instanceof Element ? e.target : null;
            const record = { type, at: performance.now(), trusted: e.isTrusted, pointer: e.pointerType, primary: e.isPrimary,
                detail: e.detail, x: e.clientX, y: e.clientY, target: target?.outerHTML.slice(0, 250),
                shift: !!e.shiftKey, modified: !!(e.ctrlKey || e.altKey || e.shiftKey || e.metaKey),
                arrow: !!target?.closest('.mqh-arrow'), card: target?.closest('.mqh-card')?.dataset.id,
                action: target?.closest('.itemAction')?.dataset.action, before: popState() };
            window.arrowEvents.push(record); if (window.arrowEvents.length > 300) window.arrowEvents.shift();
            setTimeout(() => { record.after = popState(); record.prevented = e.defaultPrevented; }, 0);
        }, true);
    });
    await page.addScriptTag({ content: fs.readFileSync(assetPath('preview.js', __filename), 'utf8') });
    await page.addScriptTag({ content: runtime });
    await page.waitForSelector('.mqh-row[data-row="latestMovies"] .mqh-card', { state: 'visible' });
    await page.waitForSelector('.mqh-slide.is-active', { state: 'visible' });
    await page.evaluate(async () => {
        const h = window.arrowTest.Home, state = h.state(h.root);
        if (state.pending) await state.pending.promise;
        window.arrowTest.CFG.heroSeconds = 0;
        h.hero.schedule();
    });
    await settledArrowHero(page);
    return { context, page, errors, messages, row: page.locator('.mqh-row[data-row="latestMovies"]') };
}

async function settledArrowHero(page) {
    await page.waitForFunction(() => {
        const h = window.arrowTest.Home, hero = h.hero;
        return h.root?.isConnected && !h.state(h.root).pending && hero?.node.isConnected && hero.items.length >= 2 &&
            new Set(hero.items.map(item => item.Id)).size === hero.items.length &&
            hero.node.querySelector('.mqh-hero-arrow.mqh-arrow--next');
    }, null, { timeout: 10000 });
    const items = await page.evaluate(() => window.arrowTest.Home.hero.items.map(item => ({ id: item.Id, name: item.Name, backdrop: !!item.BackdropImageTags?.length })));
    assert(items.length >= 2 && items.every(item => item.backdrop), 'Production hero has at least two usable distinct featured items: ' + JSON.stringify(items));
}

async function arrowState(locator) {
    return locator.evaluate(node => { const s = getComputedStyle(node), r = node.getBoundingClientRect(); return {
        hidden: node.hidden, opacity: Number(s.opacity), pointer: s.pointerEvents, focusVisible: node.matches(':focus-visible'),
        active: document.activeElement === node, outline: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor,
        hit: node.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    }; });
}

async function arrowRingContrast(page, locator) {
    const ring = await locator.evaluate(node => {
        const s = getComputedStyle(node), r = node.getBoundingClientRect();
        const distance = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth) + 1;
        return { color: s.outlineColor, points: [
            [r.left + r.width / 2, r.top - distance], [r.left + r.width / 2, r.bottom + distance],
            [r.left - distance, r.top + r.height / 2], [r.right + distance, r.top + r.height / 2]
        ].map(([x, y]) => ({ x: Math.floor(x), y: Math.floor(y) })).filter(p => p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight) };
    });
    const rgb = ring.color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
    assert(rgb?.length === 3, 'Focus outline resolves to a real RGB color');
    const luminance = channels => channels.map(c => { c /= 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; })
        .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
    const samples = [];
    // Sample the rendered adjacent surface, including the hero artwork and its
    // shade siblings. Ancestor background-color alone misses that real surface.
    for (const point of ring.points) {
        const png = await page.screenshot({ clip: { ...point, width: 1, height: 1 }, scale: 'css' });
        const chunks = []; let colorType;
        for (let at = 8; at < png.length;) {
            const length = png.readUInt32BE(at), type = png.toString('ascii', at + 4, at + 8), data = png.subarray(at + 8, at + 8 + length);
            if (type === 'IHDR') { assert.equal(data[8], 8, 'Screenshot uses 8-bit samples'); colorType = data[9]; }
            if (type === 'IDAT') chunks.push(data);
            at += length + 12;
        }
        assert([2, 6].includes(colorType), 'Screenshot is RGB or RGBA');
        // A one-pixel image has no left/up neighbors: all PNG filter predictors
        // are zero, so its first RGB triplet is the rendered pixel directly.
        const pixel = [...require('node:zlib').inflateSync(Buffer.concat(chunks)).subarray(1, 4)];
        const a = luminance(rgb), b = luminance(pixel), contrast = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
        samples.push({ ...point, pixel, contrast });
    }
    assert(samples.length >= 3, 'Focus indicator has adjacent samples inside the viewport');
    assert(samples.every(sample => sample.contrast >= 3), 'Focus outline has at least 3:1 contrast against actual adjacent rendered surfaces: ' + JSON.stringify({ color: ring.color, samples }));
}

async function tabToArrow(page, locator) {
    // Use actual Tab traversal, never programmatic focus on the subject arrow.
    await page.locator('.headerUserButton').focus();
    for (let i = 0; i < 150; i++) {
        await page.keyboard.press('Tab');
        if (await locator.evaluate(n => document.activeElement === n)) {
            const state = await arrowState(locator);
            assert(state.focusVisible && state.opacity > .9 && state.pointer === 'auto' && state.hit,
                'Keyboard arrow is visible and receives input: ' + JSON.stringify(state));
            assert(state.outline !== 'none' && state.width >= 2 && !['transparent', 'rgba(0, 0, 0, 0)'].includes(state.color),
                'Keyboard arrow has a visible focus ring: ' + JSON.stringify(state));
            await arrowRingContrast(page, locator);
            return;
        }
    }
    assert.fail('Real Tab traversal never reached ' + await locator.getAttribute('aria-label'));
}

async function edgePoint(row) {
    return row.locator('.mqh-viewport').evaluate(view => {
        const bounds = view.getBoundingClientRect(), x = bounds.right - 20;
        for (const art of view.querySelectorAll('.mqh-card .mqh-art')) {
            const r = art.getBoundingClientRect(), y = r.top + r.height / 2;
            if (x <= r.left || x >= r.right || y <= 0 || y >= innerHeight) continue;
            const card = document.elementFromPoint(x, y)?.closest('.mqh-card');
            if (card && card.contains(art)) return { x, y, id: card.dataset.id, edge: bounds.right };
        }
        return null;
    });
}

async function exerciseArrows(engine, width) {
    const browser = await playwright[engine].launch({ headless: true });
    let f;
    try {
        f = await arrowFixture(browser, width);
        const { page, row } = f, next = row.locator('.mqh-arrow--next'), prev = row.locator('.mqh-arrow--prev'), track = row.locator('.mqh-track');
        // WebKit on Windows can carry Shift into a new test browser after the preceding profile.
        await page.keyboard.up('Shift');
        await page.mouse.move(1, 1);
        assert.equal((await arrowState(next)).opacity, 0, 'Row arrows start hidden');
        assert.equal((await arrowState(next)).pointer, 'none', 'Invisible row arrows cannot intercept');
        assert.equal(await prev.evaluate(n => n.hidden), true, 'Previous is unavailable at start');
        await row.locator('.mqh-viewport').hover({ position: { x: 2, y: 2 } });
        assert((await arrowState(next)).opacity > .9, 'Trusted mouse hover reveals row arrow');
        const mouseStyling = await next.evaluate(arrow => {
            const root = arrow.closest('.mqh-root'), input = root.getAttribute('data-input');
            const rule = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).find(candidate =>
                candidate.selectorText?.includes('.mqh-viewport:hover') && candidate.selectorText.includes('.mqh-hero:hover'));
            const selector = rule.selectorText;
            root.removeAttribute('data-input');
            try {
                const marker = getComputedStyle(arrow).pointerEvents;
                rule.selectorText = selector.replaceAll('.mqh-mouse-input', '[data-input="mouse"]');
                return { marker, reusedInput: getComputedStyle(arrow).pointerEvents };
            } finally {
                rule.selectorText = selector;
                root.setAttribute('data-input', input);
            }
        });
        assert.deepEqual(mouseStyling, { marker: 'auto', reusedInput: 'none' }, 'Arrow styles depend only on the mouse marker');
        await page.mouse.move(1, 1);
        await row.locator('.mqh-viewport').scrollIntoViewIfNeeded();
        // Native viewport positioning dispatches asynchronous scroll events.
        // Wait for genuine scroll idle, including Pop's intentional 160ms
        // post-scroll gesture suppression, before delivering the first tap.
        await page.evaluate(() => { window.arrowPositionSample = null; });
        await page.waitForFunction(() => {
            const track = document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-track');
            if (!track) return false;
            const offsets = [scrollX, scrollY, track.scrollLeft, track.scrollTop];
            const previous = window.arrowPositionSample;
            const stable = previous && offsets.every((v, i) => v === previous.offsets[i]) ? previous.stable + 1 : 0;
            window.arrowPositionSample = { offsets, stable };
            return stable >= 4 && !window.arrowTest.Pop.scrolling;
        }, null, { polling: 'raf', timeout: 5000 });
        const point = await edgePoint(row);
        assert(point, width + ': actual production card must be under the point 20px from row edge');
        assert.equal(point.edge - point.x, 20);
        const scrollBefore = await track.evaluate(n => n.scrollLeft), routeBefore = page.url();
        await page.touchscreen.tap(point.x, point.y);
        const popup = page.locator('.mqh-pop--touch:visible');
        try { await popup.waitFor({ timeout: 5000 }); }
        catch (error) {
            const diagnostic = await page.evaluate(point => {
                const p = window.arrowTest.Pop, h = window.arrowTest.Home, target = document.elementFromPoint(point.x, point.y);
                return { point, route: location.href, target: target?.outerHTML.slice(0, 500),
                    media: { fine: matchMedia('(pointer:fine)').matches, hover: matchMedia('(hover:hover)').matches,
                        coarse: matchMedia('(pointer:coarse)').matches, maxTouchPoints: navigator.maxTouchPoints },
                    pop: { rootConnected: p.root?.isConnected, ownsHome: p.root === h.root, gesture: !!p.touchGesture,
                        click: !!p.touchClick, mode: p.touchMode, pending: p.touchPending, scrolling: p.scrolling,
                        card: p.card?.dataset.id, node: p.node?.outerHTML.slice(0, 700), menu: !!p.menu },
                    scroll: { x: scrollX, y: scrollY, row: document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-track')?.scrollLeft },
                    previews: [...document.querySelectorAll('.mqh-pop')].map(n => ({ id: n.dataset.id, classes: n.className,
                        display: getComputedStyle(n).display, rect: n.getBoundingClientRect().toJSON() })), events: window.arrowEvents.slice(-60) };
            }, point);
            throw new Error('Trusted first edge touch failed to show required preview: ' + JSON.stringify({ engine, width, errors: f.errors, console: f.messages, ...diagnostic }), { cause: error });
        }
        assert.equal(await popup.getAttribute('data-id'), point.id, 'First edge tap previews the actual underlying card');
        assert.equal(await track.evaluate(n => n.scrollLeft), scrollBefore, 'First tap does not scroll the row');
        assert.equal(page.url(), routeBefore, 'First tap does not navigate');
        assert.equal((await arrowState(next)).pointer, 'none', 'Touch after mouse disables arrow hit interception');
        assert.equal((await arrowState(next)).opacity, 0, 'Touch hides mouse controls');
        assert(await page.evaluate(id => window.arrowEvents.some(e => e.type === 'pointerdown' && e.trusted && e.pointer === 'touch' && e.card === id && !e.arrow), point.id), 'Browser delivered trusted touch to underlying card');
        assert(await page.evaluate(id => window.arrowEvents.some(e => e.type === 'click' && e.trusted && !e.modified && e.card === id && !e.arrow), point.id),
            'Browser delivered the unmodified native click from the first touch');
        await popup.locator('.mqh-pop-art').tap();
        await page.waitForFunction(id => new URLSearchParams(location.hash.split('?')[1]).get('id') === id, point.id);
        assert.equal(await track.evaluate(n => n.scrollLeft), scrollBefore, 'Second tap navigates without row scroll');

        // Return through the real route before exercising the same native controls.
        await page.goBack();
        await page.waitForSelector('.mqh-row[data-row="latestMovies"] .mqh-card', { state: 'visible' });
        await settledArrowHero(page);
        await row.locator('.mqh-viewport').hover({ position: { x: 2, y: 2 } });
        assert((await arrowState(next)).opacity > .9, 'Mouse after touch restores arrow visibility');
        const beforeMouse = await track.evaluate(n => n.scrollLeft);
        await next.click();
        await page.waitForFunction(before => document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-track').scrollLeft > before, beforeMouse);
        assert(await page.evaluate(() => window.arrowEvents.some(e => e.type === 'click' && e.trusted && e.pointer === 'mouse' && e.arrow)), 'Native arrow receives trusted mouse click');
        await prev.click();
        await page.waitForFunction(() => document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-arrow--prev').hidden);
        await page.mouse.move(1, 1);
        await tabToArrow(page, next);
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-track').scrollLeft > 0);
        // scrollLeft changes before the asynchronously delivered native scroll
        // event runs buildTrack.sync(), which owns the boundary hidden flags.
        await page.waitForFunction(() => !document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-arrow--prev').hidden, null, { timeout: 3000 });
        assert.equal(await prev.evaluate(n => n.hidden), false, 'Previous becomes available after keyboard movement');
        // Reach the boundary with native button actions, retaining production snap.
        for (let i = 0; i < 40 && !await next.evaluate(n => n.hidden); i++) {
            await row.locator('.mqh-viewport').hover({ position: { x: 2, y: 2 } });
            await next.click();
            await page.waitForTimeout(80);
        }
        assert.equal(await next.evaluate(n => n.hidden), true, 'Next is unavailable at the actual end boundary');
        await tabToArrow(page, prev);
        const end = await track.evaluate(n => n.scrollLeft);
        await page.keyboard.press('Space');
        await page.waitForFunction(end => document.querySelector('.mqh-row[data-row="latestMovies"] .mqh-track').scrollLeft < end, end);

        const heroNext = page.locator('.mqh-hero-arrow.mqh-arrow--next');
        await page.locator('.mqh-hero').scrollIntoViewIfNeeded();
        await page.locator('.headerUserButton').focus();
        await page.mouse.move(1, 1);
        assert.equal((await arrowState(heroNext)).pointer, 'none', 'Unfocused hero arrow cannot intercept');
        await tabToArrow(page, heroNext);
        const featured = await page.evaluate(() => window.arrowTest.Home.hero.index);
        await page.keyboard.press('Enter');
        assert.notEqual(await page.evaluate(() => window.arrowTest.Home.hero.index), featured, 'Keyboard hero arrow changes featured title');
        await page.locator('.headerUserButton').focus();
        // Hover exposed hero artwork so a real pointer enters the owning hero, then
        // interact with the native arrow revealed by that production gesture.
        const heroPoint = await page.locator('.mqh-hero').evaluate(node => {
            const r = node.getBoundingClientRect();
            for (const [fx, fy] of [[.75, .25], [.5, .25], [.25, .25], [.75, .5]]) {
                const x = r.left + r.width * fx, y = r.top + r.height * fy;
                if (y > 0 && y < innerHeight && node.contains(document.elementFromPoint(x, y))) return { x, y };
            }
            return null;
        });
        assert(heroPoint, 'Real hero has an exposed pointer hit target');
        await page.mouse.move(heroPoint.x, heroPoint.y);
        assert.equal(await page.locator('.mqh-root').getAttribute('data-input'), 'mouse', 'Trusted hero hover selects mouse input mode');
        assert((await arrowState(heroNext)).opacity > .9, 'Mouse reveals hero arrows');
        const featuredMouse = await page.evaluate(() => window.arrowTest.Home.hero.index);
        await heroNext.click();
        assert.notEqual(await page.evaluate(() => window.arrowTest.Home.hero.index), featuredMouse, 'Trusted mouse hero arrow changes featured title');
        if (engine === 'chromium' && width === 1024) await exerciseServiceArrows(f);
        assert.deepEqual(f.errors, [], 'Full runtime emits no browser errors');
        console.log(`PASS F-07 ${engine} ${width}: edge touch preview/navigation, mouse, keyboard, transitions and boundaries`);
    } finally { await browser.close(); }
}

async function exerciseServiceArrows({ page }) {
    // Supply only a deterministic service data group. The production renderer
    // builds and opens the genuine bar panel, track, cards and native buttons.
    await page.evaluate(async () => {
        const { Home, Services } = window.arrowTest, placeholder = document.createElement('div');
        Home.root.querySelector('.mqh-rows').append(placeholder);
        const response = await window.ApiClient.getJSON('https://arrows.fixture.invalid/Items');
        Services.render(placeholder, [{ key: 'netflix', name: 'Netflix', shows: response.Items }], 'bar');
    });
    const panel = page.locator('.mqh-services--bar .mqh-svc-panel'), track = panel.locator('.mqh-track');
    const next = panel.locator('.mqh-arrow--next'), prev = panel.locator('.mqh-arrow--prev');
    await panel.waitFor({ state: 'visible' });
    await panel.scrollIntoViewIfNeeded();
    await panel.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
    await page.mouse.move(1, 1);
    assert.equal((await arrowState(next)).opacity, 0, 'Unhovered service panel arrow is hidden');
    assert.equal((await arrowState(next)).pointer, 'none', 'Hidden service panel arrow cannot intercept');
    assert.equal(await prev.evaluate(n => n.hidden), true, 'Service Previous starts unavailable');
    await panel.locator('.mqh-viewport').hover({ position: { x: 2, y: 2 } });
    assert.equal(await page.locator('.mqh-root').getAttribute('data-input'), 'mouse');
    assert((await arrowState(next)).opacity > .9, 'Real service panel mouse hover reveals native arrow');
    await page.evaluate(() => { window.serviceArrowTraceStart = window.arrowEvents.length; });
    await next.click();
    await page.waitForFunction(() => document.querySelector('.mqh-services--bar .mqh-svc-panel .mqh-track').scrollLeft > 0);
    assert(await page.evaluate(() => window.arrowEvents.slice(window.serviceArrowTraceStart).some(e => e.type === 'click' && e.trusted && e.pointer === 'mouse' && e.arrow)), 'Service arrow receives trusted native mouse action');
    await page.waitForFunction(() => !document.querySelector('.mqh-services--bar .mqh-svc-panel .mqh-arrow--prev').hidden);

    // The supplied See all is a real preceding production control; Tab reaches
    // the native Previous arrow without programmatic focus on the subject.
    await panel.locator('.mqh-svc-all').focus();
    await page.keyboard.press('Tab');
    const focused = await arrowState(prev);
    assert(focused.active && focused.focusVisible && focused.opacity > .9 && focused.pointer === 'auto' && focused.hit,
        'Tab exposes the service Previous arrow: ' + JSON.stringify(focused));
    assert(focused.outline !== 'none' && focused.width >= 2, 'Service arrow has a visible keyboard focus ring');
    await arrowRingContrast(page, prev);
    const beforeKeyboard = await track.evaluate(n => n.scrollLeft);
    await page.keyboard.press('Enter');
    await page.waitForFunction(before => document.querySelector('.mqh-services--bar .mqh-svc-panel .mqh-track').scrollLeft < before, beforeKeyboard);
    await page.waitForFunction(() => document.querySelector('.mqh-services--bar .mqh-svc-panel .mqh-arrow--prev').hidden);

    await page.locator('.headerUserButton').focus();
    await page.mouse.move(1, 1);
    await panel.locator('.mqh-viewport').scrollIntoViewIfNeeded();
    await page.evaluate(() => { window.servicePositionSample = null; });
    await page.waitForFunction(() => {
        const track = document.querySelector('.mqh-services--bar .mqh-svc-panel .mqh-track');
        const offsets = [scrollX, scrollY, track.scrollLeft, track.scrollTop], previous = window.servicePositionSample;
        const stable = previous && offsets.every((v, i) => v === previous.offsets[i]) ? previous.stable + 1 : 0;
        window.servicePositionSample = { offsets, stable };
        return stable >= 4 && !window.arrowTest.Pop.scrolling;
    }, null, { polling: 'raf', timeout: 5000 });
    const point = await edgePoint(panel);
    assert(point, 'Service panel has a real artwork hit target exactly 20px from the edge');
    const beforeTouch = await track.evaluate(n => n.scrollLeft), route = page.url();
    await page.touchscreen.tap(point.x, point.y);
    const popup = page.locator('.mqh-pop--touch:visible');
    await popup.waitFor({ timeout: 5000 });
    assert.equal(await popup.getAttribute('data-id'), point.id, 'Service edge touch previews the actual card');
    assert.equal(await track.evaluate(n => n.scrollLeft), beforeTouch, 'Service first touch does not scroll');
    assert.equal(page.url(), route, 'Service first touch does not navigate');
    assert.equal((await arrowState(next)).opacity, 0, 'Service touch hides mouse arrow');
    assert.equal((await arrowState(next)).pointer, 'none', 'Service touch arrow cannot intercept');
    assert(await page.evaluate(id => window.arrowEvents.some(e => e.type === 'pointerdown' && e.trusted && e.pointer === 'touch' && e.card === id && !e.arrow), point.id), 'Service card receives trusted original touch');
    await popup.locator('.mqh-pop-art').tap();
    await page.waitForFunction(id => new URLSearchParams(location.hash.split('?')[1]).get('id') === id, point.id);
    assert.equal(await track.evaluate(n => n.scrollLeft), beforeTouch, 'Service second touch navigates without scrolling');
    console.log('PASS F-07 chromium 1024: real service panel mouse, keyboard focus/contrast/action and edge-touch preview/navigation');
}

(async () => {
    for (const [engine, mobile] of [['chromium', false], ['firefox', false], ['webkit', false], ['chromium', true]]) await exercise(engine, mobile);
    for (const engine of ['chromium', 'firefox', 'webkit']) for (const width of [768, 1024, 1280]) await exerciseArrows(engine, width);
    assert.deepEqual(hashes(), before, 'browser inputs changed during verification');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
