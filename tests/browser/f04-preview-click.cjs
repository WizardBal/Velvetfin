'use strict';

// Real hit-testing regression for a press spanning the hover dwell and for
// clicks during the preview's entry animation. Run with node --test.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const { assetPath } = require('../../tools/test_assets.cjs');
const { injectRuntimeExports, wiringBoundary } = require('../../tools/source-fixture.cjs');
const assets = 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets';
const sourceFile = file => fs.readFileSync(file.startsWith(`${assets}/`) ? assetPath(path.basename(file),__filename) : path.join(root, file), 'utf8');
const { card } = require('../../tools/fixtures/jellyfin/library-card.cjs');
// The artwork a person points at. On the real library card the link is a separate node in the hover overlay.
const artwork = kind => kind === 'native' ? '.cardContent .cardImageContainer' : '.mqh-hit';

async function setup(browser, kind) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'https://preview.test') return route.abort();
        if (url.pathname === '/web/') return route.fulfill({ contentType: 'text/html', body:
            '<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body></body></html>' });
        return route.fulfill({ contentType: 'image/svg+xml', body:
            '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="red"/></svg>' });
    });
    await page.goto('https://preview.test/web/#/' + (kind === 'native' ? 'movies' : 'home'));
    for (const file of ['tools/fixtures/jellyfin/card.css', `${assets}/theme-core.css`, `${assets}/home.css`]) {
        await page.addStyleTag({ content: sourceFile(file) });
    }
    await page.addStyleTag({ content: `
        body { margin: 0; }
        #surface { position: relative; width: 100%; height: 800px; --mqh-side: 0px; }
        .fixture { position: absolute; top: 120px; left: 300px; width: 200px; }
        .mqh-card, .card { width: 200px; }
        .mqh-hit { display: block; width: 200px; height: 112px; }
        .mqh-hit .mqh-art { width: 100%; height: 100%; }
        .itemsContainer { position: relative; height: 800px; }
    ` });
    await page.evaluate(() => {
        window.ApiClient = { serverId: () => 'server', getCurrentUserId: () => 'viewer',
            getUrl: p => 'https://preview.test/' + p, getItem: async () => null };
    });
    const source = sourceFile(`${assets}/velvetfin.js`);
    const marker = wiringBoundary(source).at;
    assert(marker > 0, 'production wiring boundary must exist');
    await page.addScriptTag({ content: sourceFile(`${assets}/preview.js`) });
    await page.addScriptTag({ content: injectRuntimeExports(source, 'window.f04={Pop,LibraryHover,Prefs,Data,remember};', {truncate:true}) });
    await page.evaluate(({ kind, libraryCard }) => {
        const native = kind === 'native';
        const action = kind === 'continue' ? 'resume' : 'link';
        const item = { Id: 'movie', Type: kind === 'continue' ? 'Episode' : 'Movie', Name: 'Example',
            SeriesName: 'Series', ServerId: 'server', Overview: 'Description', ImageTags: { Primary: 'p' },
            BackdropImageTags: ['b'], UserData: kind === 'continue' ? { PlaybackPositionTicks: 50 } : {},
            RunTimeTicks: 100 };
        document.body.innerHTML = native
            ? `<main id="surface" class="libraryPage mqh-library-page"><div class="alphaPicker-fixed-right" style="position:fixed;top:96px;bottom:0;right:12px;width:20px"><button>A</button></div><div class="itemsContainer"><div class="fixture">${libraryCard}</div></div></main>`
            : `<main id="surface" class="mqh-root"><div class="fixture"><div class="mqh-card" data-id="movie"><a class="mqh-hit itemAction" href="#card" data-action="${action}"><div class="mqh-art"></div></a></div></div></main>`;
        const f = window.f04;
        f.Prefs.values = f.Prefs.blank();
        f.Prefs.unconfirmed = false;
        f.Prefs.loadedScope = f.Prefs.themeScope = f.Data.scope();
        f.Prefs.loadedFor = 'viewer';
        f.remember(item);
        if (native) f.LibraryHover.capture([item]);
        f.Pop.attach(document.querySelector('#surface'));
        window.clicks = [];
        document.addEventListener('click', e => {
            const link = e.target.closest('a,button');
            if (link) {
                window.clicks.push({ action: link.closest('[data-action]')?.getAttribute('data-action'), preview: !!link.closest('.mqh-pop') });
                e.preventDefault();
            }
        });
    }, { kind, libraryCard: card('movie', 'Movie') });
    const rect = await page.locator(artwork(kind)).boundingBox();
    assert(rect && rect.width && rect.height, 'fixture artwork is visible');
    return { page, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

for (const engine of ['chromium', 'firefox', 'webkit']) {
    // tests/unit/check_library_card_clicks.cjs clicks the real library card in Chromium.
    for (const kind of engine === 'chromium' ? ['home', 'continue'] : ['home', 'continue', 'native']) {
        test(`${engine}: ${kind} click held over the dwell opens the original action`, async () => {
            const browser = await playwright[engine].launch({ headless: true });
            try {
                const { page, x, y } = await setup(browser, kind);
                await page.mouse.move(x, y);
                await page.waitForTimeout(420);
                await page.mouse.down();
                await page.waitForTimeout(220);
                await page.mouse.up();
                const clicks = await page.evaluate(() => window.clicks);
                assert.deepEqual(clicks, [{ action: kind === 'continue' ? 'resume' : 'link', preview: false }]);
            } finally { await browser.close(); }
        });

        test(`${engine}: ${kind} entering preview passes click to its card`, async () => {
            const browser = await playwright[engine].launch({ headless: true });
            try {
                const { page, x, y } = await setup(browser, kind);
                await page.mouse.move(x, y);
                await page.evaluate(kind => {
                    const card = document.querySelector(kind === 'native' ? '.card' : '.mqh-card');
                    window.f04.Pop.open(card);
                    if (!window.f04.Pop.node) throw Error('fixture preview failed to open');
                }, kind);
                await page.mouse.click(x, y);
                const clicks = await page.evaluate(() => window.clicks);
                assert.deepEqual(clicks, [{ action: kind === 'continue' ? 'resume' : 'link', preview: false }]);
            } finally { await browser.close(); }
        });

        test(`${engine}: ${kind} expanded entry area activates its original card`, async () => {
            const browser = await playwright[engine].launch({ headless: true });
            try {
                const { page, x, y } = await setup(browser, kind);
                await page.mouse.move(x, y);
                await page.evaluate(kind => {
                    const card = document.querySelector(kind === 'native' ? '.card' : '.mqh-card');
                    window.f04.Pop.open(card);
                    if (!window.f04.Pop.node) throw Error('fixture preview failed to open');
                }, kind);
                await page.waitForTimeout(110);
                const point = await page.evaluate(selector => {
                    const source = document.querySelector(selector).getBoundingClientRect();
                    const pop = window.f04.Pop.node;
                    const art = pop.querySelector('.mqh-pop-art').getBoundingClientRect();
                    const leftSpace = source.left - art.left;
                    const rightSpace = art.right - source.right;
                    const px = leftSpace > 8 ? (source.left + art.left) / 2 : (source.right + art.right) / 2;
                    const py = (Math.max(source.top, art.top) + Math.min(source.bottom, art.bottom)) / 2;
                    const entering = pop.getAnimations().some(animation =>
                        animation.animationName === 'mqh-pop-in' && animation.playState === 'running');
                    return { x: px, y: py, leftSpace, rightSpace, entering };
                }, artwork(kind));
                assert(point.leftSpace > 8 || point.rightSpace > 8, 'preview extends beyond source artwork');
                assert(point.entering, 'test clicks while the preview is entering');
                await page.mouse.click(point.x, point.y);
                assert.deepEqual(await page.evaluate(() => window.clicks),
                    [{ action: kind === 'continue' ? 'resume' : 'link', preview: false }]);
            } finally { await browser.close(); }
        });
    }

    test(`${engine}: settled preview artwork remains clickable`, async () => {
        const browser = await playwright[engine].launch({ headless: true });
        try {
            const { page, x, y } = await setup(browser, 'home');
            await page.mouse.move(x, y);
            await page.evaluate(() => window.f04.Pop.open(document.querySelector('.mqh-card')));
            await page.waitForTimeout(320);
            const art = page.locator('.mqh-pop-art');
            const box = await art.boundingBox();
            assert(box && box.width && box.height, 'settled preview artwork is visible');
            await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
            const clicks = await page.evaluate(() => window.clicks);
            assert.equal(clicks.length, 1);
            assert.equal(clicks[0].preview, true);
        } finally { await browser.close(); }
    });

    test(`${engine}: pointer over a covered title keeps the preview open`, async () => {
        const browser = await playwright[engine].launch({ headless: true });
        try {
            const { page, x, y } = await setup(browser, 'home');
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.mouse.move(x, y);
            await page.evaluate(() => {
                const card = document.querySelector('.mqh-card');
                const title = document.createElement('a');
                title.className = 'mqh-meta-line'; title.href = '#title'; title.textContent = 'Title';
                Object.assign(title.style, { position: 'absolute', left: '80px', top: '46px', width: '40px', height: '20px', zIndex: '1' });
                card.append(title);
                window.f04.Pop.open(card);
                window.titleEvents = [];
                document.addEventListener('click', e => window.titleEvents.push({ trusted: e.isTrusted, title: e.target === title, preview: !!e.target.closest('.mqh-pop') }), true);
                // Keep the next frame pending until after the trusted mouse sequence.
                window.requestAnimationFrame = () => 99999;
                window.cancelAnimationFrame = () => {};
            });
            assert(await page.evaluate(({x,y}) => !!document.elementFromPoint(x,y)?.closest('.mqh-pop'), {x,y}), 'preview initially covers the title');
            await page.mouse.move(x + 1, y + 1);
            await page.mouse.down(); await page.mouse.up();
            const result = await page.evaluate(() => window.titleEvents);
            assert.equal(result.length, 1);
            assert.equal(result[0].trusted, true);
            assert.equal(result[0].title, false, JSON.stringify(result));
            assert.equal(result[0].preview, true, JSON.stringify(result));
        } finally { await browser.close(); }
    });

    test(`${engine}: reduced motion keeps preview artwork immediately interactive`, async () => {
        const browser = await playwright[engine].launch({ headless: true });
        try {
            const { page, x, y } = await setup(browser, 'home');
            await page.emulateMedia({ reducedMotion: 'reduce' });
            await page.mouse.move(x, y);
            const node = await page.evaluate(() => {
                const pop = window.f04.Pop;
                pop.open(document.querySelector('.mqh-card'));
                return { entering: pop.node.classList.contains('is-entering'),
                    pointerEvents: getComputedStyle(pop.node).pointerEvents };
            });
            assert.equal(node.entering, false);
            assert.notEqual(node.pointerEvents, 'none');
            // Give the browser a paint opportunity for its near-zero-duration
            // reduced-motion animation before hit-testing the actual artwork.
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            const art = await page.locator('.mqh-pop-art').boundingBox();
            assert(art && art.width && art.height, 'preview artwork is visible');
            await page.mouse.click(art.x + art.width / 2, art.y + art.height / 2);
            const clicks = await page.evaluate(() => window.clicks);
            assert.equal(clicks.length, 1);
            assert.equal(clicks[0].preview, true);
        } finally { await browser.close(); }
    });

    test(`${engine}: canceled press clears the block on future hover previews`, async () => {
        const browser = await playwright[engine].launch({ headless: true });
        try {
            const { page, x, y } = await setup(browser, 'home');
            await page.mouse.move(x, y);
            await page.mouse.down();
            assert.equal(await page.evaluate(() => !!window.f04.Pop.pressing), true);
            await page.evaluate(() => {
                const id = window.f04.Pop.pressing.id;
                document.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId: id, pointerType: 'mouse' }));
            });
            assert.equal(await page.evaluate(() => window.f04.Pop.pressing), null);
            await page.mouse.up();
            await page.mouse.move(x + 2, y + 2);
            await page.waitForFunction(() => !!window.f04.Pop.node, { timeout: 2500 });
        } finally { await browser.close(); }
    });

    test(`${engine}: drag from entering preview and release away leaves later preview click intact`, async () => {
        const browser = await playwright[engine].launch({ headless: true });
        try {
            const { page, x, y } = await setup(browser, 'home');
            await page.evaluate(() => {
                window.pointerEvents = [];
                for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'dragstart', 'dragend', 'drop', 'click']) document.addEventListener(type, e => {
                    window.pointerEvents.push({ type, target: e.target.className,
                        inPreview: !!e.target.closest('.mqh-pop'), entryPress: !!window.f04.Pop.node?._mqEntryPress,
                        entering: !!window.f04.Pop.node?.classList.contains('is-entering') });
                }, true);
            });
            await page.mouse.move(x, y);
            await page.evaluate(() => window.f04.Pop.open(document.querySelector('.mqh-card')));
            const overPreview = await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('.mqh-pop'), { x, y });
            assert(overPreview, 'pointer starts over entering preview');
            await page.mouse.down();
            await page.mouse.move(20, 20);
            await page.mouse.up();
            await page.evaluate(() => window.pointerEvents.push({
                phase: 'after-release', target: document.elementFromPoint(20, 20)?.tagName,
                entryPress: !!window.f04.Pop.node?._mqEntryPress, node: !!window.f04.Pop.node
            }));
            await page.mouse.move(x, y);
            await page.waitForTimeout(320);
            assert(await page.evaluate(() => !!window.f04.Pop.node), 'preview remains open after returning promptly');
            await page.evaluate(() => window.pointerEvents.push({
                phase: 'before-settled-click', entryPress: !!window.f04.Pop.node?._mqEntryPress,
                entering: !!window.f04.Pop.node?.classList.contains('is-entering')
            }));
            await page.mouse.click(x, y);
            const observed = await page.evaluate(() => ({ clicks: window.clicks, events: window.pointerEvents }));
            assert.deepEqual(observed.clicks, [{ action: 'link', preview: true }], JSON.stringify(observed.events));
        } finally { await browser.close(); }
    });

    test(`${engine}: entry click forwards Ctrl and Meta modifiers to original action`, async () => {
        const browser = await playwright[engine].launch({ headless: true });
        try {
            const { page, x, y } = await setup(browser, 'home');
            await page.evaluate(() => {
                window.sourceModifiers = [];
                document.querySelector('.mqh-hit').addEventListener('click', e => {
                    window.sourceModifiers.push({ ctrl: e.ctrlKey, meta: e.metaKey });
                });
            });
            await page.mouse.move(x, y);
            await page.evaluate(() => window.f04.Pop.open(document.querySelector('.mqh-card')));
            await page.keyboard.down('Control');
            await page.keyboard.down('Meta');
            await page.mouse.click(x, y);
            await page.keyboard.up('Meta');
            await page.keyboard.up('Control');
            assert.deepEqual(await page.evaluate(() => window.sourceModifiers), [{ ctrl: true, meta: true }]);
            assert.deepEqual(await page.evaluate(() => window.clicks), [{ action: 'link', preview: false }]);
        } finally { await browser.close(); }
    });
}

test('chromium: press spanning dwell still activates the card at 4x CPU throttling', async () => {
    const browser = await playwright.chromium.launch({ headless: true });
    try {
        const { page, x, y } = await setup(browser, 'home');
        const cdp = await page.context().newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
        await page.mouse.move(x, y);
        await page.waitForTimeout(400);
        await page.mouse.down();
        await page.waitForTimeout(250);
        await page.mouse.up();
        assert.deepEqual(await page.evaluate(() => window.clicks), [{ action: 'link', preview: false }]);
    } finally { await browser.close(); }
});
