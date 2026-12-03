'use strict';

// Production preview in real browser engines with a simulated Jellyfin action
// delegate and API. This is a fixture, not evidence of native Jellyfin playback.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const source = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('velvetfin.js',__filename), 'utf8');
const marker = require('../../tools/source-fixture.cjs').wiringBoundary(source).at;
assert(marker > 0, 'production wiring boundary must exist');

for (const engine of ['chromium', 'firefox', 'webkit']) {
    // proves: VF-0297, VF-0472
    test(`${engine}: settled hover preview actions reach their owners`, { timeout: 30000 }, async () => {
        const browser = await playwright[engine].launch({ headless: true });
        try {
            const page = await browser.newPage({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
            await page.route('**/*', route => {
                const url = new URL(route.request().url());
                if (url.origin !== 'https://preview.test') return route.abort();
                return route.fulfill({ contentType: url.pathname === '/web/' ? 'text/html' : 'image/svg+xml', body: url.pathname === '/web/'
                    ? '<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body></body></html>'
                    : '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"></svg>' });
            });
            await page.goto('https://preview.test/web/#/home');
            for (const file of ['theme-core.css', 'home.css']) await page.addStyleTag({ content: fs.readFileSync(require('../../tools/test_assets.cjs').assetPath(file,__filename), 'utf8') });
            await page.addStyleTag({ content: 'body{margin:0}#surface{position:relative;width:100%;height:800px;--mqh-side:0px}.fixture{position:absolute;top:120px;left:300px;width:200px}.mqh-card,.mqh-hit,.mqh-art{display:block;width:200px;height:112px}' });
            await page.evaluate(() => {
                window.requests = [];
                const userData = { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 };
                window.ApiClient = { serverId: () => 'server', getCurrentUserId: () => 'viewer',
                    getUrl: (p, query) => 'https://preview.test/' + p + '?' + new URLSearchParams(query || {}),
                    getItem: async (userId, id) => {
                        if (userId !== 'viewer' || id !== '00112233445566778899aabbccddeeff') throw new Error('Unexpected item request');
                        return { Id: id, UserData: { ...userData } };
                    },
                    markPlayed: async (userId, id) => {
                        if (userId !== 'viewer' || id !== '00112233445566778899aabbccddeeff') throw new Error('Unexpected watched request');
                        userData.Played = true;
                        return { ...userData };
                    },
                    ajax: async options => {
                        window.requests.push({ type: options.type, url: options.url });
                        userData.IsFavorite = options.type === 'POST';
                    } };
            });
            await page.addScriptTag({ content: fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('preview.js', __filename), 'utf8') });
            await page.addScriptTag({ content: require('../../tools/source-fixture.cjs').injectRuntimeExports(source, 'window.previewActions={Pop,Prefs,Data,remember};', {truncate:true}) });
            await page.evaluate(() => {
                document.body.innerHTML = '<main id="surface" class="mqh-root"><div class="fixture"><div class="mqh-card" data-id="00112233445566778899aabbccddeeff" data-type="Movie"><a class="mqh-hit itemAction" href="#card" data-action="link"><div class="mqh-art"></div></a></div></div></main>';
                const { Pop, Prefs, Data, remember } = window.previewActions;
                Prefs.values = Prefs.blank(); Prefs.loadedScope = Data.scope(); Prefs.loadedFor = 'viewer'; Prefs.unconfirmed = false;
                remember({ Id: '00112233445566778899aabbccddeeff', Type: 'Movie', Name: 'Example', ServerId: 'server', UserData: {}, RunTimeTicks: 100 });
                Pop.attach(document.querySelector('#surface'));
                window.nativeActions = [];
                document.addEventListener('click', event => {
                    const target = event.target.closest('.itemAction');
                    if (!target || !target.closest('.mqh-pop')) return;
                    event.preventDefault();
                    window.nativeActions.push({ action: target.dataset.action, id: target.dataset.id, href: target.getAttribute('href') });
                    if (target.dataset.action === 'menu') {
                        const dialog = document.createElement('div'); dialog.className = 'actionSheet';
                        document.body.append(dialog); dialog.dispatchEvent(new Event('open'));
                    }
                });
            });
            const card = page.locator('.mqh-card > .mqh-hit');
            await card.hover();
            const popup = page.locator('.mqh-pop:visible');
            await popup.waitFor({ timeout: 5000 });
            assert.equal(await page.locator('.mqh-pop').count(), 1, 'one hover preview opens');
            const sizes = await popup.evaluate(pop => {
                const rules = Array.from(document.styleSheets, sheet => Array.from(sheet.cssRules)).flat();
                const action = pop.querySelector('.mqh-pop-actions .mqh-icon');
                return [[pop, '.mqh-pop', 'inline-size', 'width', 180],
                    [action, '.mqh-pop-actions .mqh-icon', 'inline-size', 'width', 18],
                    [action, '.mqh-pop-actions .mqh-icon', 'block-size', 'height', 18]].map(([node, selector, property, axis, size]) => {
                    const style = rules.find(rule => rule.selectorText === selector).style;
                    const length = () => node.getBoundingClientRect()[axis];
                    const value = style.getPropertyValue(property), initial = length();
                    style.setProperty(property, `${size}px`);
                    let changed;
                    try { changed = length(); } finally {
                        if (value) style.setProperty(property, value); else style.removeProperty(property);
                    }
                    return { value, initial, changed, restored: length() };
                });
            });
            assert.deepEqual(sizes.map(size => size.value), ['var(--pop-w, 360px)', '2.55em', '2.55em']);
            assert.deepEqual(sizes.map(size => size.changed), [180, 18, 18]);
            for (const size of sizes) {
                assert(size.initial > size.changed, 'the authored dimensions give the rendered preview its normal size');
                assert.equal(size.restored, size.initial);
            }
            const play = page.locator('.mqh-pop [data-action="play"]');
            await play.click();
            const favorite = page.locator('.mqh-pop [aria-label="Favorites"]');
            assert.equal(await favorite.getAttribute('aria-pressed'), 'false');
            await favorite.click();
            await page.waitForFunction(() => window.requests.length === 1 && document.querySelector('.mqh-pop [aria-label="Favorites"]')?.getAttribute('aria-pressed') === 'true');
            await favorite.click();
            await page.waitForFunction(() => window.requests.length === 2 && document.querySelector('.mqh-pop [aria-label="Favorites"]')?.getAttribute('aria-pressed') === 'false');
            assert.equal(await page.locator('.mqh-pop-actions [data-action="link"]').count(), 0);
            assert.equal(await popup.evaluate(pop => getComputedStyle(pop.querySelector('.mqh-pop-actions')).justifyContent), 'center');
            await page.locator('.mqh-pop .mqh-pop-art[data-action="link"]').click();
            await page.locator('.mqh-pop [data-action="menu"]').click();
            assert.equal(await page.locator('.actionSheet').count(), 1);
            const result = await page.evaluate(() => ({ actions: window.nativeActions, requests: window.requests,
                held: !!window.previewActions.Pop.menu && !!window.previewActions.Pop.node }));
            assert.deepEqual(result.actions.map(action => action.action), ['play', 'link', 'menu']);
            assert(result.actions.every(action => action.id === '00112233445566778899aabbccddeeff'));
            assert.match(result.actions[1].href, /details\?/);
            assert.deepEqual(result.requests.map(request => request.type), ['POST', 'DELETE']);
            for (const request of result.requests) {
                const url = new URL(request.url);
                assert.equal(url.pathname, '/UserFavoriteItems/00112233445566778899aabbccddeeff');
                assert.equal(url.searchParams.get('userId'), 'viewer');
            }
            assert(result.held, 'preview stays held while simulated native menu is open');
            await page.evaluate(() => document.querySelector('.actionSheet').remove());
            await page.waitForFunction(() => !window.previewActions.Pop.menu);

            await card.hover();
            await popup.waitFor({ timeout: 5000 });
            const watched = popup.locator('.mqh-watched');
            await favorite.click();
            await watched.click();
            await page.waitForFunction(() => {
                const button = document.querySelector('.mqh-pop .mqh-watched');
                return button && !button.disabled && button.getAttribute('aria-label') === 'Mark as unwatched';
            });
            assert.equal(await favorite.getAttribute('aria-pressed'), 'true');
            const id = await popup.getAttribute('data-id');
            await page.evaluate(async itemId => {
                window.previewReads = [];
                window.ApiClient.getJSON = async raw => {
                    const url = new URL(raw);
                    if (url.pathname !== '/Items' || url.searchParams.get('Ids') !== itemId || url.searchParams.get('userId') !== 'viewer')
                        throw new Error('Unexpected preview metadata request');
                    const metadataOnly = url.searchParams.get('EnableUserData') === 'false';
                    window.previewReads.push(metadataOnly);
                    const item = { Id: itemId, Name: 'Metadata only' };
                    if (!metadataOnly) item.UserData = { IsFavorite: false, Played: false };
                    return { Items: [item] };
                };
                await window.previewActions.Data.query({ Ids: itemId, EnableUserData: false });
            }, id);
            assert.equal(await favorite.getAttribute('aria-pressed'), 'true', 'Metadata alone preserves the Favorite control');
            assert.equal(await watched.getAttribute('aria-label'), 'Mark as unwatched', 'Metadata alone preserves the Watched control');
            await page.evaluate(async itemId => {
                await window.previewActions.Data.query({ Ids: itemId, EnableUserData: true });
            }, id);
            assert.equal(await favorite.getAttribute('aria-pressed'), 'false', 'Authoritative user data updates the Favorite control');
            assert.equal(await watched.getAttribute('aria-label'), 'Mark as watched', 'Authoritative user data updates the Watched control');
            assert.deepEqual(await page.evaluate(() => window.previewReads), [true, false]);
        } finally { await browser.close(); }
    });
}
