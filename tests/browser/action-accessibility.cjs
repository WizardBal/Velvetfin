'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { assetPath } = require('../../tools/test_assets.cjs');
const { injectRuntimeExports } = require('../../tools/source-fixture.cjs');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const engines = require('../../tools/test-deps/node_modules/playwright');
const engine = process.argv[2] || 'chromium';
const origin = 'https://review.test';
const errors = [];
let browser, page, cdp, blocked = 0;

before(async () => {
    browser = await engines[engine].launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, hasTouch: false });
    page = await context.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    const native = fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/details.html'), 'utf8')
        .replace(/\$\{(.*?)\}/g, '$1');
    const script = fs.readFileSync(process.env.VELVETFIN_TEST_JS || assetPath('velvetfin.js', __filename), 'utf8');
    const source = injectRuntimeExports(script, 'window.review={Prefs,Hero,CFG,el,watchedButton,UserState};', { truncate: true });
    const html = `<!doctype html><html class="layout-desktop"><head>
<link rel="stylesheet" href="/home.css"><link rel="stylesheet" href="/theme-core.css">
<script id="velvetfin-config" type="application/json">{"home":false,"theme":true}</script></head>
<body>${native}<script>window.ApiClient={serverId:()=>"server",getCurrentUserId:()=>"viewer",
getUrl:pathname=>"${origin}/"+pathname,getItem:async()=>null};</script><script src="/velvetfin.js"></script></body></html>`;
    await context.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) {
            blocked++;
            return route.abort();
        }
        const name = url.pathname.slice(1);
        if (!name) return route.fulfill({ contentType: 'text/html', body: html });
        if (name === 'velvetfin.js') return route.fulfill({ contentType: 'text/javascript', body: source });
        if (name === 'home.css' || name === 'theme-core.css') {
            return route.fulfill({ contentType: 'text/css', body: fs.readFileSync(assetPath(name), 'utf8') });
        }
        if (name === 'black.svg' || name === 'white.svg') {
            const fill = name === 'black.svg' ? '#050505' : 'white';
            return route.fulfill({ contentType: 'image/svg+xml', body:
                `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="32" height="16" fill="${fill}"/></svg>` });
        }
        return route.fulfill({ status: 404, body: '' });
    });
    await page.goto(origin + '/');
    cdp = await context.newCDPSession(page);
    await page.evaluate(() => {
        const { Prefs, CFG, el, Hero, watchedButton } = window.review;
        Prefs.values = Prefs.blank();
        Prefs.unconfirmed = false;
        const root = el('main', { class: 'mqh-root review-hero' });
        document.body.append(root);
        CFG.heroSeconds = 0;
        const hero = new Hero(root);
        root.append(hero.node);
        hero.render([{ Id: 'one', Name: 'One', Type: 'Movie', BackdropImageTags: ['a'] },
            { Id: 'two', Name: 'Two', Type: 'Movie', BackdropImageTags: ['a'] }]);
        const item = { Id: 'ax-watched', Name: 'Watched test', UserData: { Played: false } };
        const button = watchedButton(item);
        button.id = 'ax-watched';
        document.body.append(button);
        window.axItem = item;
        window.axWatched = button;
    });
});

after(async () => {
    if (browser) await browser.close();
});

async function assertActionButton(name) {
    const tree = await cdp.send('Accessibility.getFullAXTree');
    const node = tree.nodes.find(node => node.role?.value === 'button' && node.name?.value === name);
    assert(node, 'Accessibility tree missing button ' + name);
    assert(!node.properties?.some(property => property.name === 'pressed'), 'Action button must not expose pressed state: ' + name);
}

test('Featured pause and resume have no pressed state', async () => {
    await assertActionButton('Pause Featured');
    await page.getByRole('button', { name: 'Pause Featured', exact: true }).click();
    await assertActionButton('Resume Featured');
});

test('Mark as watched and unwatched have no pressed state', async () => {
    await assertActionButton('Mark as watched');
    await page.evaluate(() => {
        window.review.UserState.set(window.axItem, { Played: true });
        window.axWatched._mqPaint();
    });
    await assertActionButton('Mark as unwatched');
});

test('Featured and watched actions pass the offline axe scan', async () => {
    await page.addScriptTag({ path: path.join(root, 'tools/test-deps/node_modules/axe-core/axe.min.js') });
    const result = await page.evaluate(async () => {
        const { violations, passes } = await axe.run({ include: [['.review-hero'], ['#ax-watched']] },
            { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] } });
        return {
            violations: violations.map(({ id, description, nodes }) => ({ id, description, nodes: nodes.map(node => node.target) })),
            passes: passes.length,
        };
    });
    assert(result.passes > 0, 'axe must evaluate at least one applicable rule');
    assert.deepEqual(result.violations, []);
    assert.deepEqual(errors, []);
    assert.equal(blocked, 0);
});
