'use strict';

// L-26 source-bound rendering probe. This loads the shipping boot asset as a
// parser-blocking script after the shipping Home stylesheet, like BuildTags.
// It measures computed visibility on animation frames, including the first
// frame with native sections. The eventual attached Home root is a fixture;
// this does not claim to exercise Jellyfin startup or Home's data/render path.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const boot = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('boot.js',__filename), 'utf8');
const css = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('home.css',__filename), 'utf8');
const theme = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('theme-core.css',__filename), 'utf8');
const origin = 'https://boot.fixture.invalid';
const key = 'velvetfin:prefs:server:server:user';
const credential = { Id: 'server', UserId: 'user', AccessToken: 'fixture', ManualAddress: origin + '/base' };
const preference = home => JSON.stringify({ version: 1, serverId: 'server', userId: 'user', values: { home, libsHidden: null } });
// The Jellyfin 12.2 shared wrapper geometry and the relevant Purple Haze declarations, loaded late.
const nativeBackdropCss = `.backdropContainer{contain:layout style size;height:100vh;left:0;position:fixed;top:0;width:100vw;z-index:-1}
.backgroundContainer{bottom:0;contain:strict;left:0;position:fixed;top:0;width:100vw}
.backgroundContainer,.nowPlayingPlaylist,html{background-color:#230c33;background-color:var(--jf-palette-background-default,#230c33)}
.backgroundContainer.withBackdrop{opacity:.86}`;

async function fixture(browser, options = {}) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(({ credentials, cache, key }) => {
        localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: credentials }));
        localStorage.setItem(key, cache);
        localStorage.setItem('velvetfin:theme:user', 'off');
        window.__paintFrames = [];
        window.__phase = 'initial';
        function sample(at) {
            const nodes = Array.from(document.querySelectorAll('#homeTab > .sections, #homeTab > .homeSectionsContainer'));
            if (nodes.length) window.__paintFrames.push({ at, phase: window.__phase,
                display: nodes.map(node => getComputedStyle(node).display),
                mask: document.documentElement.classList.contains('mqh-early-home'),
                attached: !!document.querySelector('#homeTab > .mqh-root') });
            requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
    }, { key, credentials: [credential], cache: options.cache || preference('on') });
    const html = '<!doctype html><html class="' + (options.layout === undefined ? 'layout-desktop' : options.layout) + '"><head>' +
        (options.themeLink ? '<link id="velvetfin-theme" rel="stylesheet" href="velvetfin/theme.css">' : '') +
        '<link id="velvetfin-home" rel="stylesheet" href="velvetfin/home.css">' +
        '<script type="application/json" id="velvetfin-config">' + JSON.stringify({ home: true, userHomeOptOut: true, userThemeOptOut: true }) + '</script>' +
        '<script src="velvetfin/boot.js"></script>' +
        (options.backdrop ? '<style>:root{--mq-bg-rgb:11 12 15}' + nativeBackdropCss + '</style>' : '') + '</head><body>' +
        (options.backdrop ? '<div class="backdropContainer"></div><div class="backgroundContainer withBackdrop"></div>' : '') +
        '<main id="indexPage"><div id="homeTab">' +
        '<div class="sections">Native sections</div><div class="homeSectionsContainer">Native sections container</div>' +
        '</div></main></body></html>';
    await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname.endsWith('/boot.js')) return route.fulfill({ contentType: 'text/javascript', body: boot });
        if (url.pathname.endsWith('/home.css')) return route.fulfill({ contentType: 'text/css', body: options.css ?? css });
        if (url.pathname.endsWith('/theme.css')) return route.fulfill({ contentType: 'text/css', body: 'body { color: black; }' });
        if (url.pathname === (options.pathname || '/base/web/index.html')) return route.fulfill({ contentType: 'text/html', body: html });
        return route.abort();
    });
    await page.goto(origin + (options.pathname || '/base/web/index.html') + '#/home');
    await page.waitForFunction(() => window.__paintFrames.length >= 4);
    return { page, errors, context };
}

async function phase(page, name, action) {
    await page.evaluate(({ name, action, key }) => {
        window.__phase = name;
        if (action === 'attach') {
            const home = document.createElement('div', { is: 'emby-itemscontainer' });
            home.className = 'mqh-root itemsContainer';
            const tab = document.querySelector('#homeTab');
            tab.appendChild(home);
            tab.classList.add('mqh-mounted');
            document.documentElement.classList.add('mqh-home');
            document.documentElement.classList.remove('mqh-early-home');
        } else if (action === 'cache-off') localStorage.setItem(key, JSON.stringify({ version: 1, serverId: 'server', userId: 'user', values: { home: 'off', libsHidden: null } }));
        else if (action === 'desktop') document.documentElement.classList.add('layout-desktop');
    }, { name, action, key });
    await page.waitForFunction(name => window.__paintFrames.filter(frame => frame.phase === name).length >= 4, name);
}

function hidden(frames, label) {
    assert(frames.length >= 4, label + ': sampled real frames');
    assert(frames.every(frame => frame.display.length === 2 && frame.display.every(value => value === 'none')), label + ': native Home must be hidden at every sampled frame');
}
function visible(frames, label) {
    assert(frames.length >= 4, label + ': sampled real frames');
    assert(frames.every(frame => frame.display.length === 2 && frame.display.every(value => value !== 'none')), label + ': native Home must be visible at every sampled frame');
}
async function frames(page, name) { return page.evaluate(name => window.__paintFrames.filter(frame => frame.phase === name), name); }

// Cases with one fixture let the disposable browser close its context.
for (const engine of ['chromium', 'firefox', 'webkit']) {
    const launch = { headless: true, proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost,::1' } };
    if (engine === 'chromium') launch.args = ['--disable-background-networking', '--disable-component-update'];
    test(engine + ': early Home and owned hidden elements share one scoped native-display override', { timeout: 30000 }, async () => {
        const browser = await playwright[engine].launch(launch);
        try {
            const f = await fixture(browser, { themeLink: true });
            const proof = await f.page.evaluate(() => {
                const root = document.documentElement;
                const classes = root.className;
                root.classList.add('mq-look-on');
                const stage = document.createElement('div');
                stage.innerHTML = '<section class="mqh-root"><div hidden style="display:block"></div></section>' +
                    '<section class="mqx-panel"><div hidden style="display:flex"></div></section>' +
                    '<section class="mqh-pop"><button hidden style="display:block">Hidden action</button></section>' +
                    '<section id="itemDetailPage" class="mq-detail-layout"><div class="mq-detail-storage" hidden style="display:flex"></div></section>' +
                    '<div id="outside-hidden" hidden style="display:block"></div>';
                document.body.append(stage);
                const native = [...document.querySelectorAll('#homeTab > .sections, #homeTab > .homeSectionsContainer')];
                native[0].style.display = 'block';
                native[1].style.display = 'flex';
                const owned = [...stage.querySelectorAll('[hidden]:not(#outside-hidden)')];
                const nodes = [...native, ...owned];
                const read = () => nodes.map(node => getComputedStyle(node).display);
                const rules = [...document.getElementById('velvetfin-home').sheet.cssRules];
                const matches = nodes.map(node => rules.find(rule => rule.selectorText && node.matches(rule.selectorText) &&
                    rule.style.getPropertyPriority('display') === 'important'));
                if (matches.some(rule => !rule || rule !== matches[0])) {
                    throw Error('Early Home and every owned hidden element must share one display declaration');
                }
                const style = matches[0].style;
                const value = style.getPropertyValue('display');
                const priority = style.getPropertyPriority('display');
                const hidden = read();
                let late;
                try {
                    style.removeProperty('display');
                    const omitted = read();
                    style.setProperty('display', value);
                    const normal = read();
                    style.setProperty('display', value, priority);
                    root.classList.add('layout-tv');
                    const tv = read();
                    root.classList.remove('layout-tv', 'mq-look-on');
                    const lookOff = read();
                    root.classList.add('mq-look-on');
                    root.classList.remove('mqh-early-home');
                    const homeOff = read();
                    const home = document.createElement('section');
                    home.className = 'mqh-root';
                    const tab = document.getElementById('homeTab');
                    tab.append(home);
                    tab.classList.add('mqh-mounted');
                    const attached = read();
                    home.remove();
                    tab.classList.remove('mqh-mounted');
                    root.className = classes + ' mq-look-on';
                    late = document.createElement('style');
                    late.textContent = '.mqh-root [hidden][data-priority-control]{display:flex!important}';
                    document.head.append(late);
                    owned[0].setAttribute('data-priority-control', '');
                    const localPriority = read();
                    owned[0].removeAttribute('data-priority-control');
                    late.remove();
                    return { priority, hidden, omitted, normal, tv, lookOff, homeOff, attached, localPriority,
                        outside: getComputedStyle(document.getElementById('outside-hidden')).display, restored: read() };
                } finally {
                    style.setProperty('display', value, priority);
                    root.className = classes;
                    stage.remove();
                    late?.remove();
                    native.forEach(node => node.style.removeProperty('display'));
                }
            });
            const hidden = Array(6).fill('none');
            const nativeDisplay = ['block', 'flex', 'block', 'flex', 'block', 'flex'];
            assert.equal(proof.priority, 'important', 'inline native and owned display values require priority');
            assert.deepEqual(proof.hidden, hidden);
            assert.deepEqual(proof.omitted, nativeDisplay, 'removing the actual shared property exposes inline block and flex');
            assert.deepEqual(proof.normal, nativeDisplay, 'normal priority cannot suppress inline display');
            assert.deepEqual(proof.tv, ['block', 'flex', 'none', 'none', 'none', 'none'], 'TV keeps native Home while owned hidden elements stay hidden');
            assert.deepEqual(proof.lookOff, ['none', 'none', 'none', 'none', 'none', 'flex'], 'appearance opt-out releases only gated Details storage');
            assert.deepEqual(proof.homeOff, proof.tv, 'releasing the early Home preference leaves owned hiding intact');
            assert.deepEqual(proof.attached, hidden, 'an attached Home root takes over native suppression');
            assert.deepEqual(proof.localPriority, ['none', 'none', 'flex', 'none', 'none', 'none'], 'native Home ID specificity never spreads to owned hidden elements');
            assert.equal(proof.outside, 'block', 'unowned hidden elements retain their inline display');
            assert.deepEqual(proof.restored, hidden);
            assert.deepEqual(f.errors, [], 'no uncaught page errors');
        } finally { await browser.close(); }
    });

    // proves: VF-0467
    test(engine + ': Home boot visibility at first frame, handoff and recovery', { timeout: 60000 }, async () => {
        const browser = await playwright[engine].launch(launch);
        async function check(options, body) {
            const f = await fixture(browser, options);
            await body(f.page);
            assert.deepEqual(f.errors, [], 'no uncaught page errors');
            // This browser is reused for the next fixture.
            await f.page.close();
            await f.context.close();
        }
        try {
            for (const [themeLink, layout] of [[false, 'layout-desktop'], [true, 'layout-desktop'], [false, 'layout-mobile']]) await check({ themeLink, layout }, async page => {
                hidden(await frames(page, 'initial'), 'confirmed cached on, theme link=' + themeLink);
                assert.equal(await page.evaluate(() => document.getElementById('velvetfin-theme')?.disabled ?? null), themeLink ? true : null, 'look opt-out remains independent');
                await phase(page, 'attached', 'attach');
                const attached = await frames(page, 'attached'); hidden(attached, 'attached root handoff');
                assert(attached.every(frame => frame.attached && !frame.mask), 'attached root owns suppression after mask release');
            });
            // Modern engines can reproduce old WebView selector parsing by
            // making :has() an unknown pseudo-class in the stylesheet response.
            // The production boot script and first-paint oracle stay unchanged.
            const unsupportedHasCss = css.replaceAll(':has(', ':velvetfin-unsupported-has(');
            assert.notEqual(unsupportedHasCss, css, 'unsupported-selector fixture changes :has()');
            for (const layout of ['layout-desktop', 'layout-mobile']) {
                await check({ layout, css: unsupportedHasCss }, async page => {
                    assert.equal(await page.evaluate(() => CSS.supports('selector(:velvetfin-unsupported-has(*))')), false, 'simulated pseudo-class must be unsupported');
                    hidden(await frames(page, 'initial'), layout + ': early Home works without :has()');
                    await phase(page, 'changing', 'cache-off');
                    await page.waitForFunction(() => !document.documentElement.classList.contains('mqh-early-home'));
                    await phase(page, 'released');
                    visible(await frames(page, 'released'), layout + ': unsupported :has() does not prevent recovery');
                });
            }
            for (const [name, options] of [
                ['cached off', { cache: preference('off') }],
                ['TV plus desktop', { layout: 'layout-tv layout-desktop' }],
                ['non-native client path', { pathname: '/base/custom/index.html' }]
            ]) await check(options, async page => visible(await frames(page, 'initial'), name));
            await check({ layout: '' }, async page => {
                visible(await frames(page, 'initial'), 'layout pending');
                await phase(page, 'desktop-known', 'desktop');
                hidden(await frames(page, 'desktop-known'), 'layout becomes known before Home renders');
            });
            await check({}, async page => {
                async function reportIdentity(user, server) {
                    const before = await page.evaluate(({ user, server }) => {
                        if (!window.__nativeHomeIdentity) {
                            const identity = window.__nativeHomeIdentity = { user: null, server: null, reads: 0 };
                            window.ApiClient = {
                                getCurrentUserId() { ++identity.reads; return identity.user; },
                                serverId() { return identity.server; }
                            };
                        }
                        const identity = window.__nativeHomeIdentity;
                        Object.assign(identity, { user, server });
                        return identity.reads;
                    }, { user, server });
                    await page.waitForFunction(before => window.__nativeHomeIdentity.reads > before, before, { timeout: 2000 });
                }
                await reportIdentity(null, null);
                await phase(page, 'identity-pending');
                const pending = await frames(page, 'identity-pending');
                hidden(pending, 'VF-0467 pending native identity keeps native Home hidden');
                assert(pending.every(frame => frame.mask && !frame.attached), 'the early mask still owns suppression');
                await reportIdentity('user', 'server');
                await phase(page, 'identity-confirmed');
                hidden(await frames(page, 'identity-confirmed'), 'matching identity preserves the mask until Home is ready');
                await reportIdentity('other-user', 'server');
                await phase(page, 'identity-changed');
                const restored = await frames(page, 'identity-changed');
                visible(restored, 'a different native account restores native Home');
                assert(restored.every(frame => !frame.mask && !frame.attached), 'the mismatched account retires the mask');
            });
            await check({}, async page => {
                hidden(await frames(page, 'initial'), 'cache-off: before change');
                await phase(page, 'changing', 'cache-off');
                await page.waitForFunction(() => !document.documentElement.classList.contains('mqh-early-home'));
                await phase(page, 'released');
                visible(await frames(page, 'released'), 'cache-off: after retirement');
            });
            await check({}, async page => {
                hidden(await frames(page, 'initial'), 'runtime unavailable: initial');
                await page.waitForFunction(() => !document.documentElement.classList.contains('mqh-early-home'), null, { timeout: 7000 });
                await phase(page, 'deadline'); visible(await frames(page, 'deadline'), 'runtime unavailable: bounded fallback');
            });
        } finally { await browser.close(); }
    });

    test(engine + ': mounted Home backdrop uses the normal cascade over late Jellyfin paint', { timeout: 30000 }, async () => {
        const browser = await playwright[engine].launch(launch);
        try {
            const f = await fixture(browser, { backdrop: true, themeLink: true });
            await phase(f.page, 'attached', 'attach');
            const proof = await f.page.evaluate(() => {
                const properties = [['backdropContainer', 'display'], ['backgroundContainer', 'background-color'], ['backgroundContainer', 'opacity']];
                const rules = [...document.getElementById('velvetfin-home').sheet.cssRules];
                const sample = () => properties.map(([name, property]) =>
                    getComputedStyle(document.querySelector('.' + name)).getPropertyValue(property));
                const mounted = sample();
                const priorities = [], omitted = [];
                for (const [name, property] of properties) {
                    const matches = rules.filter(rule => rule.selectorText === 'html.mqh-home .' + name);
                    if (matches.length !== 1) throw Error('Expected one mounted Home rule for ' + name);
                    const style = matches[0].style;
                    const value = style.getPropertyValue(property), priority = style.getPropertyPriority(property);
                    priorities.push(priority);
                    style.removeProperty(property);
                    try { omitted.push(sample()); }
                    finally { style.setProperty(property, value, priority); }
                }
                const restored = sample();
                document.documentElement.classList.remove('mqh-home');
                return { mounted, priorities, omitted, restored, native: sample(), lookOff: document.getElementById('velvetfin-theme').disabled };
            });
            assert(proof.lookOff, 'Home backdrop still applies when the appearance look is disabled');
            assert.deepEqual(proof.mounted, ['none', 'rgb(11, 12, 15)', '1']);
            assert.deepEqual(proof.priorities, ['', '', ''], 'mounted Home does not need priority to beat native paint');
            assert.deepEqual(proof.omitted, [
                ['block', 'rgb(11, 12, 15)', '1'],
                ['none', 'rgb(35, 12, 51)', '1'],
                ['none', 'rgb(11, 12, 15)', '0.86']
            ], 'omitting an individual declaration restores its own stock appearance');
            assert.deepEqual(proof.restored, proof.mounted);
            assert.deepEqual(proof.native, ['block', 'rgb(35, 12, 51)', '0.86'], 'leaving mounted Home restores native paint');
            assert.deepEqual(f.errors, [], 'no uncaught page errors');
        } finally { await browser.close(); }
    });

    test(engine + ': Home contains its negative inset and beats the late native item margin', { timeout: 30000 }, async () => {
        const browser = await playwright[engine].launch(launch);
        try {
            const f = await fixture(browser);
            // Jellyfin 12.2 main stylesheet loads this generic items-container rule after the plugin link.
            await f.page.addStyleTag({ content: '.itemsContainer{margin:0 auto}' });
            const proof = await f.page.evaluate(() => {
                const tab = document.getElementById('homeTab');
                const native = [...tab.children];
                const root = document.createElement('div', { is: 'emby-itemscontainer' });
                root.className = 'mqh-root itemsContainer';
                root.style.setProperty('--mqh-top', '48px');
                const originalTop = tab.getBoundingClientRect().top;
                tab.append(root);
                tab.classList.add('mqh-mounted');
                document.documentElement.classList.remove('mqh-early-home');
                const read = () => ({ tab: getComputedStyle(tab).display,
                    inset: getComputedStyle(root).marginBlockStart,
                    tabShift: tab.getBoundingClientRect().top - originalTop,
                    rootOffset: root.getBoundingClientRect().top - tab.getBoundingClientRect().top,
                    sections: native.map(section => getComputedStyle(section).display) });
                const rules = [...document.getElementById('velvetfin-home').sheet.cssRules];
                const rule = rules.find(rule => rule.selectorText && tab.matches(rule.selectorText) &&
                    rule.style.getPropertyValue('display') === 'flow-root');
                const margin = rules.find(rule => rule.selectorText && root.matches(rule.selectorText) &&
                    rule.style.getPropertyValue('margin-block-start').includes('--mqh-top'));
                const mounted = read();
                rule.style.removeProperty('display');
                const withoutContainment = read();
                rule.style.setProperty('display', 'flow-root');
                const originalSelector = margin.selectorText;
                margin.selectorText = '.mqh-root';
                const withoutTabScope = read();
                margin.selectorText = originalSelector;
                return { mounted, withoutContainment, withoutTabScope, restored: read() };
            });
            assert.deepEqual(proof.mounted, { tab: 'flow-root', inset: '-48px', tabShift: 0, rootOffset: -48, sections: ['none', 'none'] });
            assert.equal(proof.withoutContainment.tabShift, -48, 'omitting flow-root lets the inset move the native tab');
            assert.equal(proof.withoutTabScope.inset, '0px', 'the late native margin wins without the scoped root selector');
            assert.deepEqual(proof.restored, proof.mounted);
            assert.deepEqual(f.errors, []);
        } finally { await browser.close(); }
    });

    test(engine + ': empty Home stays out of paint while the native inset settles', { timeout: 30000 }, async () => {
        const browser = await playwright[engine].launch(launch);
        try {
            const f = await fixture(browser, { backdrop: true });
            const proof = await f.page.evaluate(() => {
                const tab = document.getElementById('homeTab');
                const root = document.createElement('div');
                root.className = 'mqh-root itemsContainer';
                root.style.setProperty('--mqh-top', '48px');
                tab.style.paddingBlockStart = '48px';
                document.documentElement.classList.add('mqh-home');
                tab.prepend(root);
                tab.classList.add('mqh-mounted');
                const sample = () => ({
                    top: root.getBoundingClientRect().top,
                    visibility: getComputedStyle(root).visibility,
                    background: getComputedStyle(root).backgroundColor
                });
                const initial = sample();
                tab.style.paddingBlockStart = '69px';
                const moved = sample();
                root.append(document.createElement('section'));
                return { initial, moved, populated: sample(),
                    backdrop: getComputedStyle(document.querySelector('.backgroundContainer')).backgroundColor };
            });
            assert.equal(proof.moved.top - proof.initial.top, 21);
            assert.equal(proof.initial.visibility, 'hidden');
            assert.equal(proof.moved.visibility, 'hidden');
            assert.deepEqual(proof.populated, { top: proof.moved.top, visibility: 'visible', background: proof.backdrop });
            assert.deepEqual(f.errors, []);
        } finally { await browser.close(); }
    });

    test(engine + ': late library links keep the desktop Home toolbar at its first-paint height', { timeout: 30000 }, async () => {
        const browser = await playwright[engine].launch(launch);
        try {
            const f = await fixture(browser);
            await f.page.addStyleTag({ content: `
                body { margin: 0 }
                .MuiToolbar-root { display: flex; align-items: center; min-height: 48px; width: 1500px }
                .MuiStack-root { display: flex; gap: 4px }
                .MuiButton-text { display: inline-flex; align-items: center; font: 13px/1.75 Arial; min-width: 64px; box-sizing: border-box; padding: 6px 8px }
                .MuiButton-sizeLarge { font-size: 15px; padding-block: 8px }
                .MuiButton-startIcon { flex: none; width: 22px; height: 22px }
                .MuiBox-root { flex: 0 0 245px }
            ` });
            await f.page.addStyleTag({ content: theme });
            const geometry = await f.page.evaluate(() => {
                document.documentElement.classList.add('mq-look-on');
                const header = document.createElement('header');
                header.className = 'MuiAppBar-root';
                header.innerHTML = '<div class="MuiToolbar-root MuiToolbar-dense"><div class="MuiStack-root"></div><div class="MuiBox-root"></div></div>';
                document.body.prepend(header);
                const stack = header.querySelector('.MuiStack-root');
                const button = (label, size = 'Medium') => {
                    const link = document.createElement('a');
                    link.className = `MuiButton-root MuiButton-text MuiButton-size${size}`;
                    link.href = '#/home';
                    const icon = document.createElement('span');
                    icon.className = 'MuiButton-startIcon';
                    link.append(icon, label);
                    return link;
                };
                stack.append(button('Personal Media Archive', 'Large'));
                const height = () => header.getBoundingClientRect().height;
                const first = height();
                stack.append(...['Latest Movies', 'Documentary Series', 'Music Videos', 'Other Libraries'].map(label => button(label)));
                // Fit the unwrapped labels with stock spacing and the native action group.
                for (const link of stack.children) link.style.paddingInline = '8px';
                const stockWidth = stack.getBoundingClientRect().width + header.querySelector('.MuiBox-root').getBoundingClientRect().width;
                header.firstElementChild.style.width = `${Math.ceil(stockWidth) + 2}px`;
                for (const link of stack.children) link.style.removeProperty('padding-inline');
                const early = height();
                document.documentElement.classList.replace('mqh-early-home', 'mqh-home');
                const mounted = height();
                const padding = () => getComputedStyle(stack.lastElementChild).paddingInlineStart;
                const homePadding = padding();
                document.documentElement.classList.replace('layout-desktop', 'layout-mobile');
                const mobilePadding = padding();
                document.documentElement.classList.replace('layout-mobile', 'layout-desktop');
                document.documentElement.classList.remove('mqh-home');
                const otherPadding = padding();
                return { first, early, mounted, homePadding, mobilePadding, otherPadding };
            });
            assert.equal(geometry.first, 48);
            assert.equal(geometry.early, 48, 'late desktop Home library links must not push the page down');
            assert.equal(geometry.mounted, 48, 'the mounted Home must keep the reserved toolbar height');
            assert.equal(geometry.homePadding, '8px');
            assert(geometry.mobilePadding === geometry.otherPadding && geometry.otherPadding !== '8px',
                'mobile and other routes retain the existing themed spacing');
            assert.deepEqual(f.errors, []);
        } finally { await browser.close(); }
    });
}
