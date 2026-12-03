'use strict';

// F-11 checks the actual Home script and styles in real layout engines.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const postcss = require('postcss');

const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const files = [require('../../tools/test_assets.cjs').assetPath('velvetfin.js',__filename), require('../../tools/test_assets.cjs').assetPath('home.css',__filename), require('../../tools/test_assets.cjs').assetPath('customize.css',__filename), require('../../tools/test_assets.cjs').assetPath('theme-core.css',__filename), __filename,
    path.join(root, 'tools/real/probe-routes.js'),
    ...['tools/browser/offline_launch.cjs', 'plugin/tools/rig/e2e/firefox-offline-policies.json',
        'tools/test-deps/package.json', 'tools/test-deps/package-lock.json',
        'tools/test-deps/node_modules/playwright/index.js', 'tools/test-deps/node_modules/playwright-core/index.js',
        'tools/test-deps/node_modules/playwright-core/package.json', 'tools/test-deps/node_modules/playwright-core/browsers.json',
        'tools/test-deps/node_modules/playwright-core/lib/bootstrap.js', 'tools/test-deps/node_modules/playwright-core/lib/coreBundle.js',
        'tools/test-deps/node_modules/playwright-core/lib/utilsBundle.js'].map(file => path.join(root, file))];
const fingerprint = () => files.map(file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
const initial = fingerprint();
const original = fs.readFileSync(files[0], 'utf8');
const source = require('../../tools/source-fixture.cjs').injectRuntimeExports(original, '    window.__rtlDiagnostic = { buildTrack, buildCard, icon, Pop };\n', {truncate:true});
const css = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('home.css',__filename), 'utf8') + fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('customize.css',__filename), 'utf8');
const authoredCss = postcss.parse(css);
const theme = fs.readFileSync(require('../../tools/test_assets.cjs').assetPath('theme-core.css',__filename), 'utf8');
const probeSource = fs.readFileSync(path.join(root, 'tools/real/probe-routes.js'), 'utf8');
const titleGuard = probeSource.match(/if \(!text\.itemId[\s\S]*?throw Error\('Home fallback title lost its artwork margins'\);/);
assert(titleGuard, 'the actual native Home title geometry guard exists');
const validateTitle = new Function('text', 'direction', titleGuard[0]);
const tagBranch = probeSource.match(/    const (?:shows|badgeRow) = root\.locator\('\.mqh-row\[data-row="[^"]+"\]'\)\.first\(\);[\s\S]*?(?=    if \(device !== 'desktop')/);
assert(tagBranch, 'the actual native Home tag measurement branch exists');
const collectTag = new (Object.getPrototypeOf(async function () {}).constructor)('root', tagBranch[0] + '\nreturn tag;');

async function setup(t, engine, direction = 'rtl', engines = playwright) {
    const browser = await engines[engine].launch({ headless: true });
    t.after(() => browser.close());
    const context = await browser.newContext({ viewport: { width: 1100, height: 750 }, reducedMotion: 'reduce' });
    const page = await context.newPage();
    await page.goto('about:blank');
    await page.setContent(`<!doctype html><html class="layout-desktop"><head><script id="velvetfin-config" type="application/json">{"home":true,"theme":true}</script></head><body><main dir="${direction}" class="mqh-root" style="--mqh-side:20px"><section id="target" class="mqh-row"></section><div class="mqh-resume"><div class="mqh-bar" style="width:200px"><i style="width:30%"></i></div></div><button class="mqx-switch" role="switch" aria-checked="false"></button><button class="mqh-dot is-active"></button><div style="position:relative;height:20px"><div class="mqh-slide-shade"></div></div><div id="itemDetailPage" class="mq-detail-hero"><div class="detailLogo" style="background-image:linear-gradient(red,blue)"></div></div></main></body></html>`);
    await page.addStyleTag({ content: theme + '\n' + css + '\n.mqx-switch::after { transition: none !important; } #target{width:600px} .mqh-track > div { flex: 0 0 140px; height:80px; }' });
    await page.addScriptTag({ content: source });
    await page.evaluate(() => {
        const { buildTrack, icon, Pop } = window.__rtlDiagnostic;
        const built = buildTrack('Examples');
        for (let i = 0; i < 12; i++) { const node = document.createElement('div'); node.textContent = String(i); built.track.append(node); }
        const heading = document.createElement('header'), button = document.createElement('button'), more = document.createElement('span');
        heading.className = 'mqh-row-head'; button.className = 'mqh-row-link'; more.className = 'mqh-row-more'; more.textContent = 'See all';
        button.append(more, icon('right')); heading.append(button);
        document.getElementById('target').append(heading, built.viewport);
        built.sync();
        Pop.attach(document.querySelector('.mqh-root'));
    });
    return page;
}

async function assertArrowShown(arrow) {
    const shown = await arrow.evaluate(node => {
        const { left, top, width, height } = node.getBoundingClientRect();
        const hit = document.elementFromPoint(left + width / 2, top + height / 2);
        return { opacity: getComputedStyle(node).opacity, takesClick: node.contains(hit) };
    });
    assert.deepEqual(shown, { opacity: '1', takesClick: true }, 'the shown arrow can receive an ordinary click');
}

async function revealArrows(page, next) {
    assert.equal(await next.evaluate(node => getComputedStyle(node).opacity), '0', 'the arrow starts transparent before mouse hover');
    await page.locator('.mqh-viewport').hover();
    assert.equal(await page.locator('.mqh-root').getAttribute('data-input'), 'mouse', 'moving the real pointer sets the input mode');
    await assertArrowShown(next);
}

module.exports = { setup };
if (require.main !== module) return;

after(() => assert.deepEqual(fingerprint(), initial, 'RTL source or test inputs changed during the run'));
for (const engine of ['chromium', 'firefox', 'webkit']) {
    test(`${engine}: native card tag probe reads the release row`, async t => {
        const page = await setup(t, engine);
        await page.evaluate(() => {
            const scene = document.createElement('section');
            Object.assign(scene.style, { position: 'fixed', top: '20px', left: '20px', width: '280px' });
            for (const key of ['recent', 'latestShows']) {
                const row = document.createElement('section');
                row.className = 'mqh-row';
                row.dataset.row = key;
                row.append(window.__rtlDiagnostic.buildCard({ Id: key, ServerId: 'fixture-server', Type: 'Series',
                    Name: 'Released series' }, 'landscape', key === 'recent' ? { tag: 'New episode' } : null));
                scene.append(row);
            }
            document.querySelector('.mqh-root').append(scene);
        });
        const tag = await collectTag(page.locator('.mqh-root'));
        assert.equal(tag.itemId, 'recent', 'the actual probe measures the release loader’s tagged card');
        assert(tag.nonempty && tag.width > 0 && tag.height > 0, 'the native tag branch requires a rendered badge');
        assert(Math.abs(tag.top / tag.artHeight - 0.08) <= 0.005, 'the measured real card badge retains its eight-percent placement');
    });

    test(`${engine}: production card block placement uses logical edges`, async t => {
        const page = await setup(t, engine);
        const image = 'data:image/svg+xml,' + encodeURIComponent(fs.readFileSync(path.join(root, 'tools/browser/backdrop.svg'), 'utf8'));
        const loading = await page.evaluate(image => {
            window.ApiClient = { serverId: () => 'fixture-server', getCurrentUserId: () => 'viewer', getUrl: () => image };
            const container = document.createElement('section');
            container.id = 'card-placement-fixture';
            Object.assign(container.style, { position: 'fixed', top: '20px', left: '20px', width: '580px',
                display: 'grid', gridTemplateColumns: '280px 280px', gap: '20px' });
            for (const [logo, progress] of [[true, false], [false, false], [true, true], [false, true]]) {
                container.append(window.__rtlDiagnostic.buildCard({ Id: 'placement-' + logo + '-' + progress,
                    ServerId: 'fixture-server', Type: 'Movie', Name: 'Fallback title', ProductionYear: 2026,
                    ImageTags: logo ? { Logo: 'logo' } : {}, BackdropImageTags: logo ? ['art'] : [],
                    UserData: { PlayedPercentage: progress ? 40 : 0 } }, 'continue', { tag: 'New' }));
            }
            document.querySelector('.mqh-root').append(container);
            const images = [...container.querySelectorAll('img')];
            return { count: images.length, deferred: images.every(node => node.hasAttribute('data-mqh-src') && !node.hasAttribute('src')) };
        }, image);
        assert.deepEqual(loading, { count: 4, deferred: true }, 'real logo and backdrop variants use the production deferred image path');
        await page.waitForFunction(() => [...document.querySelectorAll('#card-placement-fixture img')]
            .every(node => node.complete && node.naturalWidth > 0 && node.classList.contains('is-loaded') && !node.hasAttribute('data-mqh-src')),
        null, { timeout: 2000 });
        const results = await page.evaluate(() => {
            const container = document.getElementById('card-placement-fixture');
            const cards = [...container.children];
            const arts = cards.map(card => card.querySelector('.mqh-art'));
            const bottom = (node, art) => art.getBoundingClientRect().bottom - node.getBoundingClientRect().bottom;
            const title = index => cards[index].querySelector('.mqh-art-text');
            const logo = index => cards[index].querySelector('.mqh-art-logo');
            const subtitle = cards[0].querySelector('.mqh-meta-line span');
            const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]);
            const targets = [
                ['.mqh-art-logo', 'inset-block', 'auto 10%', 'auto 25%', ['logoBottom'], ['top', 'bottom']],
                ['.mqh-art-text', 'inset-block-end', '10%', '25%', ['titleBottom'], ['bottom']],
                ['.mqh-art.has-progress .mqh-art-logo', 'inset-block-end', '13%', '25%', ['progressLogoBottom', 'progressTitleBottom'], ['bottom']],
                ['.mqh-art .mqh-bar', 'inset-block-end', '0px', '10%', ['barBottom'], ['bottom']],
                ['.mqh-tag', 'inset-block-start', '8%', '20%', ['tagTop'], ['top']],
                ['.mqh-meta-line span', 'margin-block-start', '0.15em', '1em', ['subtitleGap'], ['margin-top']]
            ];
            const read = () => ({ height: arts[0].getBoundingClientRect().height,
                direction: getComputedStyle(cards[0]).direction,
                logoBottom: bottom(logo(0), arts[0]), titleBottom: bottom(title(1), arts[1]),
                progressLogoBottom: bottom(logo(2), arts[2]), progressTitleBottom: bottom(title(3), arts[3]),
                barBottom: bottom(cards[2].querySelector('.mqh-bar'), arts[2]),
                tagTop: cards[0].querySelector('.mqh-tag').getBoundingClientRect().top - arts[0].getBoundingClientRect().top,
                subtitleGap: subtitle.getBoundingClientRect().top - subtitle.previousElementSibling.getBoundingClientRect().bottom,
                subtitleFont: parseFloat(getComputedStyle(subtitle).fontSize) });
            try {
                return ['ltr', 'rtl', 'nested-ltr'].map(profile => {
                    container.dir = profile === 'ltr' ? 'ltr' : 'rtl';
                    for (const card of cards) {
                        if (profile === 'nested-ltr') card.dir = 'ltr';
                        else card.removeAttribute('dir');
                    }
                    const active = read();
                    const declarations = targets.map(([selector, property, expected, changed, keys, physical]) => {
                        const rule = rules.find(rule => rule.selectorText === selector) ||
                            rules.find(rule => rule.selectorText?.split(',').map(value => value.trim()).includes(selector));
                        if (!rule) throw Error('The actual card placement rule is missing: ' + selector);
                        const value = rule.style.getPropertyValue(property);
                        const priority = rule.style.getPropertyPriority(property);
                        rule.style.setProperty(property, changed, priority);
                        let mutated;
                        try { mutated = read(); }
                        finally {
                            if (value) rule.style.setProperty(property, value, priority);
                            else rule.style.removeProperty(property);
                        }
                        return { selector, property, expected, value, priority, keys, physical, mutated, restored: read() };
                    });
                    return { profile, active, declarations };
                });
            } finally { container.remove(); }
        });
        const close = (actual, expected, label) => assert(Math.abs(actual - expected) < 0.5, label + ': ' + actual + ' versus ' + expected);
        for (const { profile, active, declarations } of results) {
            for (const declaration of declarations) {
                assert.equal(declaration.value, declaration.expected, profile + ' ' + declaration.selector + ' uses ' + declaration.property);
                assert.equal(declaration.priority, '', 'card block placement uses normal priority');
                const authoredRule = authoredCss.nodes.find(node => node.type === 'rule' && node.selector === declaration.selector) ||
                    authoredCss.nodes.find(node => node.type === 'rule' && node.selectors.includes(declaration.selector));
                assert(authoredRule, 'the actual shipped placement rule exists');
                for (const property of declaration.physical) assert.equal(authoredRule.nodes.some(node => node.type === 'decl' && node.prop === property),
                    false, 'the converted rule has no authored ' + property);
                for (const key of declaration.keys) assert(Math.abs(declaration.mutated[key] - active[key]) > 1,
                    profile + ' changing ' + declaration.property + ' moves the actual ' + key);
                assert.deepEqual(declaration.restored, active, profile + ' restoring ' + declaration.property + ' restores every position');
            }
            for (const key of ['logoBottom', 'titleBottom']) close(active[key], active.height * 0.1, profile + ' ordinary ' + key);
            for (const key of ['progressLogoBottom', 'progressTitleBottom']) close(active[key], active.height * 0.13, profile + ' progressed ' + key);
            close(active.barBottom, 0, profile + ' progress is on the artwork bottom');
            close(active.tagTop, active.height * 0.08, profile + ' tag block-start');
            close(active.subtitleGap, active.subtitleFont * 0.15, profile + ' subtitle margin');
        }
    });

    test(`${engine}: production card dimensions use logical sizes`, async t => {
        const page = await setup(t, engine);
        const image = 'data:image/svg+xml,' + encodeURIComponent(fs.readFileSync(path.join(root, 'tools/browser/backdrop.svg'), 'utf8'));
        const loading = await page.evaluate(image => {
            window.ApiClient = { serverId: () => 'fixture-server', getCurrentUserId: () => 'viewer', getUrl: () => image };
            const card = window.__rtlDiagnostic.buildCard({ Id: 'dimension-card', ServerId: 'fixture-server', Type: 'Movie',
                Name: 'A long card title keeps metadata on its own line', ImageTags: { Logo: 'logo' },
                BackdropImageTags: ['art'], UserData: { PlayedPercentage: 40 } }, 'continue');
            const container = document.createElement('section');
            container.id = 'card-dimensions-fixture';
            Object.assign(container.style, { position: 'fixed', top: '20px', left: '20px', width: '280px' });
            container.append(card);
            document.querySelector('.mqh-root').append(container);
            const images = [...card.querySelectorAll('img')];
            return { count: images.length, deferred: images.every(node => node.hasAttribute('data-mqh-src') && !node.hasAttribute('src')) };
        }, image);
        assert.deepEqual(loading, { count: 2, deferred: true }, 'the actual factory observes deferred artwork and logo');
        await page.waitForFunction(() => [...document.querySelectorAll('#card-dimensions-fixture img')]
            .every(node => node.complete && node.naturalWidth > 0 && node.classList.contains('is-loaded') && !node.hasAttribute('data-mqh-src')),
        null, { timeout: 2000 });
        const results = await page.evaluate(() => {
            const container = document.getElementById('card-dimensions-fixture');
            const card = container.querySelector('.mqh-card');
            const art = card.querySelector('.mqh-art');
            const hit = card.querySelector('.mqh-hit');
            const picture = art.querySelector('.mqh-img:not(.mqh-art-logo)');
            const logo = art.querySelector('.mqh-art-logo');
            const bar = art.querySelector('.mqh-bar');
            const metadata = card.querySelector('.mqh-meta-line');
            const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]);
            const targets = [
                ['.mqh-card', card, 'min-inline-size', '0px', '360px', 'width'],
                ['.mqh-hit', hit, 'inline-size', '100%', '50%', 'width'],
                ['.mqh-img', picture, 'inline-size', '100%', '50%', 'width'],
                ['.mqh-img', picture, 'block-size', '100%', '50%', 'height'],
                ['.mqh-art-logo', logo, 'inline-size', '50%', '25%', 'width'],
                ['.mqh-art-logo', logo, 'block-size', '32%', '16%', 'height'],
                ['.mqh-art .mqh-bar', bar, 'block-size', '5px', '11px', 'height'],
                ['.mqh-meta-line', metadata, 'min-inline-size', '0px', '360px', 'width']
            ];
            const read = () => targets.map(([, node, , , , dimension]) => node.getBoundingClientRect()[dimension]);
            try {
                return ['ltr', 'rtl', 'nested-ltr'].map(profile => {
                    container.dir = profile === 'ltr' ? 'ltr' : 'rtl';
                    if (profile === 'nested-ltr') card.dir = 'ltr';
                    else card.removeAttribute('dir');
                    const active = read();
                    const declarations = targets.map(([selector, , property, expected, changed], index) => {
                        const rule = rules.find(rule => rule.selectorText === selector);
                        if (!rule) throw Error('The actual card dimension rule is missing: ' + selector);
                        const value = rule.style.getPropertyValue(property);
                        const priority = rule.style.getPropertyPriority(property);
                        rule.style.setProperty(property, changed, priority);
                        let mutated;
                        try { mutated = read()[index]; }
                        finally {
                            if (value) rule.style.setProperty(property, value, priority);
                            else rule.style.removeProperty(property);
                        }
                        return { selector, property, expected, value, priority, mutated, restored: read() };
                    });
                    return { profile, active, declarations };
                });
            } finally { container.remove(); }
        });
        const close = (actual, expected, label) => assert(Math.abs(actual - expected) < 0.5, label + ': ' + actual + ' versus ' + expected);
        for (const { profile, active, declarations } of results) {
            for (const [index, declaration] of declarations.entries()) {
                assert.equal(declaration.value, declaration.expected, profile + ' ' + declaration.selector + ' uses ' + declaration.property);
                assert.equal(declaration.priority, '', 'card dimensions use normal priority');
                const physicalProperty = declaration.property.replace('min-inline-size', 'min-width')
                    .replace('inline-size', 'width').replace('block-size', 'height');
                const authoredRule = authoredCss.nodes.find(node => node.type === 'rule' && node.selector === declaration.selector);
                assert(authoredRule, 'the actual shipped card dimension rule exists');
                assert.equal(authoredRule.nodes.some(node => node.type === 'decl' && node.prop === physicalProperty), false,
                    'the converted rule has no authored physical dimension');
                assert(Math.abs(declaration.mutated - active[index]) > 1, profile + ' changing ' + declaration.property + ' changes real geometry');
                assert.deepEqual(declaration.restored, active, profile + ' restoring ' + declaration.property + ' restores every measured dimension');
            }
            close(active[0], 280, profile + ' card width');
            close(active[1], 280, profile + ' full-width hit target');
            close(active[2], 280, profile + ' full-width loaded artwork');
            close(active[3], 280 * 9 / 16, profile + ' full-height loaded artwork');
            close(active[4], 140, profile + ' half-width logo');
            close(active[5], 280 * 9 / 16 * 0.32, profile + ' logo height');
            close(active[6], 5, profile + ' progress height');
            close(active[7], 280, profile + ' metadata width');
        }
    });

    test(`${engine}: production card title and progress use logical inline edges`, async t => {
        const page = await setup(t, engine);
        const results = await page.evaluate(() => {
            const card = window.__rtlDiagnostic.buildCard({ Id: 'logical-card', ServerId: 'fixture-server', Type: 'Movie',
                Name: 'Fallback title', UserData: { PlayedPercentage: 40 } }, 'continue');
            card.style.width = '280px';
            const container = document.createElement('section');
            container.append(card);
            document.querySelector('.mqh-root').append(container);
            const art = card.querySelector('.mqh-art');
            const title = art.querySelector('.mqh-art-text');
            const bar = art.querySelector('.mqh-bar');
            if (!title || !bar) throw Error('The actual card factory must render title fallback and partial progress');
            const rules = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]);
            const targets = [
                { selector: '.mqh-art-text', node: title, value: '7%' },
                { selector: '.mqh-art .mqh-bar', node: bar, value: '0px' }
            ];
            const read = () => {
                const outer = art.getBoundingClientRect();
                const titleBox = title.getBoundingClientRect();
                const barBox = bar.getBoundingClientRect();
                const fill = bar.firstElementChild.getBoundingClientRect();
                return { width: outer.width, height: outer.height, direction: getComputedStyle(card).direction,
                    itemId: card.dataset.id, nonempty: title.textContent.trim().length > 0,
                    title: { width: titleBox.width, height: titleBox.height, bottom: outer.bottom - titleBox.bottom,
                        left: titleBox.left - outer.left, right: outer.right - titleBox.right },
                    bar: { width: barBox.width, height: barBox.height, left: barBox.left - outer.left,
                        right: outer.right - barBox.right, bottom: outer.bottom - barBox.bottom,
                        fill: fill.width, fillLeft: fill.left - barBox.left, fillRight: barBox.right - fill.right } };
            };
            try {
                return ['ltr', 'rtl', 'nested-ltr'].map(profile => {
                    container.dir = profile === 'ltr' ? 'ltr' : 'rtl';
                    if (profile === 'nested-ltr') card.dir = 'ltr';
                    else card.removeAttribute('dir');
                    const active = read();
                    const declarations = targets.map(target => {
                        const rule = rules.find(rule => rule.selectorText === target.selector);
                        if (!rule) throw Error('The actual card edge rule is missing: ' + target.selector);
                        const value = rule.style.getPropertyValue('inset-inline');
                        const priority = rule.style.getPropertyPriority('inset-inline');
                        const physical = [rule.style.getPropertyValue('left'), rule.style.getPropertyValue('right')];
                        rule.style.removeProperty('inset-inline');
                        let omitted;
                        try { omitted = read(); }
                        finally { if (value) rule.style.setProperty('inset-inline', value, priority); }
                        return { selector: target.selector, value, expected: target.value, priority, physical, omitted, restored: read() };
                    });
                    return { profile, active, declarations };
                });
            } finally { container.remove(); }
        });
        const close = (actual, expected, label) => assert(Math.abs(actual - expected) < 0.5, label + ': ' + actual + ' versus ' + expected);
        for (const { profile, active, declarations } of results) {
            for (const declaration of declarations) {
                assert.equal(declaration.value, declaration.expected, profile + ' ' + declaration.selector + ' uses logical inline edges');
                assert.equal(declaration.priority, '', 'card edges use normal priority');
                assert.deepEqual(declaration.physical, ['', ''], 'card edge rules have no physical left/right declarations');
                assert.deepEqual(declaration.restored, active, profile + ' restoring each declaration restores the card geometry');
            }
            close(active.title.left, active.width * 0.07, profile + ' title left gap');
            close(active.title.right, active.width * 0.07, profile + ' title right gap');
            for (const edge of ['left', 'right', 'bottom']) close(active.bar[edge], 0, profile + ' progress ' + edge);
            close(active.bar.height, 5, profile + ' progress height');
            close(active.bar.width, active.width, profile + ' progress spans the artwork');
            close(active.bar.fill, active.bar.width * 0.4, profile + ' real partial progress width');
            close(active.direction === 'rtl' ? active.bar.fillRight : active.bar.fillLeft, 0, profile + ' progress starts on the local inline start');
            const text = { itemId: active.itemId, nonempty: active.nonempty, direction: active.direction,
                width: active.title.width, height: active.title.height, artWidth: active.width, artHeight: active.height,
                bottom: active.title.bottom, left: active.title.left, right: active.title.right, progress: true };
            assert.doesNotThrow(() => validateTitle(text, active.direction), profile + ' actual native guard accepts real card geometry');
            assert.throws(() => validateTitle({ ...text, artHeight: 0, bottom: 0 }, active.direction), /lost its artwork margins/,
                profile + ' actual native guard rejects zero-height artwork instead of accepting a NaN ratio');
            assert(declarations[0].omitted.title.width < active.title.width - 1, profile + ' omitting title edges shrinks the short fallback title');
            assert.deepEqual(declarations[0].omitted.bar, active.bar, profile + ' omitting title edges leaves progress unchanged');
            assert(declarations[1].omitted.bar.width < active.bar.width - 1, profile + ' omitting progress edges collapses its full-width track');
            assert.deepEqual(declarations[1].omitted.title, active.title, profile + ' omitting progress edges leaves the title unchanged');
        }
    });

    test(`${engine}: LTR controls, progress and switch preserve their direction`, async t => {
        const page = await setup(t, engine, 'ltr');
        const next = page.locator('.mqh-arrow--next');
        await revealArrows(page, next);
        const positions = await next.evaluate(node => ({ rect: node.getBoundingClientRect().toJSON(), parent: node.parentElement.getBoundingClientRect().toJSON() }));
        assert(Math.abs(positions.rect.right - positions.parent.right) < 2, 'LTR forward arrow stays at right');
        await next.click({ timeout: 2000 });
        await page.waitForFunction(() => document.querySelector('.mqh-track').scrollLeft > 8, null, { timeout: 2000 });
        const fill = await page.locator('.mqh-bar').evaluate(node => ({ bar: node.getBoundingClientRect().toJSON(), fill: node.firstElementChild.getBoundingClientRect().toJSON() }));
        assert(Math.abs(fill.bar.left - fill.fill.left) < 1, 'LTR progress starts at left');
        const button = page.locator('.mqx-switch');
        const offset = () => button.evaluate(node => { const style = getComputedStyle(node, '::after'), matrix = new DOMMatrixReadOnly(style.transform); return parseFloat(style.left) + matrix.m41; });
        const off = await offset();
        await button.evaluate(node => node.setAttribute('aria-checked', 'true'));
        const on = await offset();
        assert(off < on && Math.abs(off - 3) < 1 && Math.abs(on - 21) < 1, `LTR switch stays left-to-right: ${off} -> ${on}`);
        const vertical = await button.evaluate(node => {
            node.setAttribute('aria-checked', 'false');
            node.style.writingMode = 'vertical-rl';
            const track = node.getBoundingClientRect(), thumb = getComputedStyle(node, '::after');
            return [track.width, track.height, thumb.width, thumb.height, thumb.insetBlockStart];
        });
        assert.deepEqual(vertical, [26, 44, '20px', '20px', '3px'], 'switch track and thumb use the writing mode axes');
    });
    test(`${engine}: RTL forward and previous controls are on the logical ends`, async t => {
        const page = await setup(t, engine);
        const next = page.locator('.mqh-arrow--next');
        await revealArrows(page, next);
        const before = await next.evaluate(node => ({ rect: node.getBoundingClientRect().toJSON(), parent: node.parentElement.getBoundingClientRect().toJSON(), label: node.getAttribute('aria-label'), path: node.querySelector('path')?.getAttribute('d'), scaleX: new DOMMatrixReadOnly(getComputedStyle(node.querySelector('svg')).transform).a }));
        assert(before.rect.left < before.parent.left + 2, 'the forward button belongs at the left inline end');
        const expected = await page.evaluate(() => window.__rtlDiagnostic.icon('left').querySelector('path').getAttribute('d'));
        assert(before.path === expected || before.scaleX < 0, 'the forward icon points left in RTL');
        await next.click({ timeout: 2000 });
        await page.waitForFunction(() => document.querySelector('.mqh-track').scrollLeft < -8, null, { timeout: 2000 });
        const prev = page.locator('.mqh-arrow--prev');
        await prev.waitFor({ state: 'visible', timeout: 2000 });
        await assertArrowShown(prev);
        const after = await prev.evaluate(node => ({ rect: node.getBoundingClientRect().toJSON(), parent: node.parentElement.getBoundingClientRect().toJSON(), label: node.getAttribute('aria-label') }));
        assert(after.rect.right > after.parent.right - 2, 'the previous button belongs at the right inline start');
        assert.equal(before.label, 'Show next titles in Examples');
        assert.equal(after.label, 'Show previous titles in Examples');
        await prev.click({ timeout: 2000 });
        await page.waitForFunction(() => Math.abs(document.querySelector('.mqh-track').scrollLeft) < 8, null, { timeout: 2000 });
        await next.waitFor({ state: 'visible' });
        const offsets = await next.evaluate(node => {
            const viewport = node.parentElement;
            const row = node.closest('.mqh-row');
            const read = vertical => {
                const style = getComputedStyle(node);
                return [style[vertical ? 'right' : 'top'], style[vertical ? 'left' : 'bottom'],
                    style[vertical ? 'height' : 'width'], style[vertical ? 'minHeight' : 'minWidth']].map(parseFloat);
            };
            return [false, true].map(resume => {
                row.classList.toggle('mqh-row--continue', resume);
                const horizontal = read(false);
                viewport.style.writingMode = 'vertical-rl';
                const vertical = read(true);
                viewport.style.removeProperty('writing-mode');
                return { horizontal, vertical };
            });
        });
        assert.equal(offsets[0].horizontal[3], 44, 'arrow has a 44px inline minimum');
        assert(offsets[1].horizontal[1] > offsets[0].horizontal[1], 'resume arrows stay clear of the lower caption');
        for (const { horizontal, vertical } of offsets) {
            for (const [index, expected] of horizontal.entries()) {
                assert(Math.abs(expected - vertical[index]) <= 1 / 64,
                    `arrow layout value ${index}: ${vertical[index]}px instead of ${expected}px`);
            }
        }
    });

    test(`${engine}: RTL progress starts at inline start`, async t => {
        const page = await setup(t, engine);
        const positions = await page.locator('.mqh-bar').evaluate(node => ({ bar: node.getBoundingClientRect().toJSON(), fill: node.firstElementChild.getBoundingClientRect().toJSON() }));
        assert(Math.abs(positions.bar.right - positions.fill.right) < 1, `progress should start at right: ${JSON.stringify(positions)}`);
    });

    test(`${engine}: Home track padding follows the layout and scrolling stays horizontal`, async t => {
        const page = await setup(t, engine);
        const track = page.locator('.mqh-track');
        for (const [width, tiles, top, bottom] of [[1100, false, 11.2, 14.4], [412, false, 8, 6.4], [412, true, 8, 16]]) {
            await page.setViewportSize({ width, height: 750 });
            const facts = await track.evaluate((node, tiles) => {
                node.classList.toggle('mqh-svc-tiles', tiles);
                const read = () => {
                    const style = getComputedStyle(node);
                    return {
                        edges: [style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft].map(parseFloat),
                        scroll: [style.overflowX, style.overflowY, style.getPropertyValue('overscroll-behavior-x'),
                            style.getPropertyValue('overscroll-behavior-y'), style.scrollSnapType]
                    };
                };
                const horizontal = read();
                node.style.writingMode = 'vertical-rl';
                const vertical = read();
                node.style.removeProperty('writing-mode');
                return { horizontal, vertical, supportsOverscroll: CSS.supports('overscroll-behavior-x', 'contain') };
            }, tiles);
            const [start, right, end, left] = facts.horizontal.edges;
            assert(Math.abs(start - top) <= 1 / 64 && Math.abs(end - bottom) <= 1 / 64);
            assert(left > 0 && left === right, 'Home track has inline gutters on both ends');
            for (const [index, expected] of [left, start, right, end].entries()) {
                assert(Math.abs(facts.vertical.edges[index] - expected) <= 1 / 64,
                    `${width}px tiles=${tiles} padding ${index}: ${facts.vertical.edges[index]}px instead of ${expected}px`);
            }
            const scroll = ['auto', 'hidden', ...(facts.supportsOverscroll ? ['contain', 'auto'] : ['', '']), 'x mandatory'];
            assert.deepEqual(facts.horizontal.scroll, scroll);
            assert.deepEqual(facts.vertical.scroll, scroll);
        }
    });

    test(`${engine}: RTL switch travels from right to left when enabled`, async t => {
        const page = await setup(t, engine);
        const button = page.locator('.mqx-switch');
        const offset = () => button.evaluate(node => { const style = getComputedStyle(node, '::after'), matrix = new DOMMatrixReadOnly(style.transform); return parseFloat(style.left) + matrix.m41; });
        const off = await offset();
        await button.evaluate(node => node.setAttribute('aria-checked', 'true'));
        const on = await offset();
        assert(off > on && Math.abs(off - 21) < 1 && Math.abs(on - 3) < 1, `expected right-to-left movement, got ${off} -> ${on}`);
    });

    test(`${engine}: RTL hero fades, progress origin and details logo follow inherited direction`, async t => {
        const page = await setup(t, engine);
        await page.waitForTimeout(100);
        const values = await page.evaluate(() => {
            const logo = document.querySelector('.detailLogo');
            const logoStyle = getComputedStyle(logo);
            const logoRuleMatches = [...document.styleSheets].some(sheet => [...sheet.cssRules].some(rule =>
                rule.selectorText?.endsWith(' .detailLogo') && rule.style.getPropertyValue('block-size') === '19vh' &&
                logo.matches(rule.selectorText)));
            return {
                shade: getComputedStyle(document.querySelector('.mqh-slide-shade')).getPropertyValue('--mqh-shade-direction').trim(),
                origin: getComputedStyle(document.querySelector('.mqh-dot'), '::after').transformOrigin,
                fade: getComputedStyle(document.getElementById('itemDetailPage')).getPropertyValue('--mq-hero-fade-direction').trim(),
                logo: logoStyle.backgroundPosition,
                logoX: logoStyle.backgroundPositionX,
                logoY: logoStyle.backgroundPositionY,
                logoImage: logoStyle.backgroundImage,
                logoPositioned: logoStyle.position,
                logoRuleMatches
            };
        });
        assert.equal(values.shade, '270deg');
        assert.match(values.origin, /^36px /);
        assert.equal(values.fade, '270deg');
        assert.equal(values.logoRuleMatches, true, `details fixture must match production rule: ${JSON.stringify(values)}`);
        assert.match(values.logo, /100% 100%|right bottom/, JSON.stringify(values));
    });

    test(`${engine}: Featured dot artwork uses centered logical inline offsets`, async t => {
        const page = await setup(t, engine);
        const dot = page.locator('.mqh-dot');
        for (const [width, sizes] of [[1100, [8, 36]], [412, [6, 22]]]) {
            await page.setViewportSize({ width, height: 750 });
            for (const direction of ['ltr', 'rtl']) {
                const facts = await dot.evaluate((node, direction) => {
                    node.dir = direction;
                    const applicable = rules => Array.from(rules).flatMap(rule => {
                        if (rule instanceof CSSMediaRule) return matchMedia(rule.conditionText).matches ? applicable(rule.cssRules) : [];
                        return rule instanceof CSSStyleRule ? [rule] : [];
                    });
                    const rules = Array.from(document.styleSheets).flatMap(sheet => applicable(sheet.cssRules));
                    const property = 'inset-inline-start';
                    return [[false, '::before'], [true, '::before'], [true, '::after']].map(([active, pseudo]) => {
                        node.classList.toggle('is-active', active);
                        const selector = '.mqh-dot' + (active ? '.is-active' : '') + pseudo;
                        const rule = rules.filter(entry => entry.selectorText === selector).at(-1);
                        const value = rule.style.getPropertyValue(property);
                        if (!value) return { value, selector };
                        const read = () => {
                            const style = getComputedStyle(node, pseudo);
                            return { size: parseFloat(style.width), start: parseFloat(style[direction === 'rtl' ? 'right' : 'left']) };
                        };
                        const initial = read();
                        rule.style.setProperty(property, '0px');
                        let moved;
                        try { moved = read(); }
                        finally { rule.style.setProperty(property, value); }
                        const restored = read();
                        const hitWidth = node.getBoundingClientRect().width;
                        node.style.writingMode = 'vertical-rl';
                        const style = getComputedStyle(node, pseudo);
                        const vertical = {
                            width: parseFloat(style.width), height: parseFloat(style.height),
                            blockStart: style.right, inlineStart: style[direction === 'rtl' ? 'bottom' : 'top'],
                            hit: node.getBoundingClientRect().height
                        };
                        node.style.removeProperty('writing-mode');
                        return { value, selector, initial, moved, restored, hitWidth, vertical };
                    });
                }, direction);
                for (const [index, fact] of facts.entries()) {
                    const size = sizes[index === 0 ? 0 : 1], start = (44 - size) / 2;
                    assert.equal(fact.value, `${start}px`, `${width}px ${direction} ${fact.selector} uses inline-start`);
                    assert.equal(fact.hitWidth, 44);
                    assert.deepEqual(fact.initial, { size, start });
                    assert.deepEqual(fact.moved, { size, start: 0 });
                    assert.deepEqual(fact.restored, fact.initial);
                    const thickness = width === 1100 ? 8 : 6;
                    assert.deepEqual(fact.vertical, {
                        width: thickness, height: size, blockStart: `${(44 - thickness) / 2}px`,
                        inlineStart: `${start}px`, hit: 44
                    }, `${width}px vertical ${direction} ${fact.selector}`);
                }
            }
        }
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        const properties = await dot.evaluate(node => getComputedStyle(node, '::before').transitionProperty.split(/,\s*/));
        assert.deepEqual(properties, ['inline-size', 'inset-inline-start', 'background-color']);
    });

    test(`${engine}: Hero shade preserves the three gradients in both reading directions`, async t => {
        const page = await setup(t, engine);
        const results = await page.locator('.mqh-slide-shade').evaluate(shade => {
            const parent = shade.parentElement;
            const reference = document.createElement('div');
            parent.append(reference);
            const sample = [];
            for (const [direction, angle] of [['ltr', 90], ['rtl', 270]]) {
                parent.dir = direction;
                shade.style.setProperty('--mq-bg-rgb', '11 12 15');
                reference.style.backgroundImage = [
                    `linear-gradient(${angle}deg, rgba(11, 12, 15, 0.94) 0%, rgba(11, 12, 15, 0.66) 26%, rgba(11, 12, 15, 0.12) 56%, transparent 72%)`,
                    'linear-gradient(0deg, rgb(11, 12, 15) 0%, rgba(11, 12, 15, 0.55) 18%, transparent 44%)',
                    'linear-gradient(180deg, rgba(0, 0, 0, 0.55) 0%, transparent 18%)'
                ].join(', ');
                sample.push({ direction, shade: getComputedStyle(shade).backgroundImage, reference: getComputedStyle(reference).backgroundImage });
            }
            return sample;
        });
        for (const { direction, shade, reference } of results) {
            assert.notEqual(reference, 'none');
            assert.equal(shade, reference, direction + ' Hero shade');
        }
    });

    test(`${engine}: Customize accent wheel keeps all six color stops`, async t => {
        const page = await setup(t, engine);
        const { actual, expected } = await page.evaluate(() => {
            const input = document.createElement('input'), reference = document.createElement('input');
            input.type = reference.type = 'color';
            input.className = 'mqx-color';
            reference.style.backgroundImage = 'conic-gradient(rgb(255, 59, 48), rgb(255, 204, 0), rgb(52, 199, 89), rgb(10, 132, 255), rgb(191, 90, 242), rgb(255, 59, 48))';
            document.body.append(input, reference);
            return { actual: getComputedStyle(input).backgroundImage, expected: getComputedStyle(reference).backgroundImage };
        });
        assert.notEqual(expected, 'none', 'the engine must render the six-stop reference');
        assert.equal(actual, expected, 'the wheel keeps the full gradient in the same order');
    });

    test(`${engine}: an LTR subtree inside RTL keeps its own progress and switch direction`, async t => {
        const page = await setup(t, engine);
        const values = await page.evaluate(() => {
            const bar = document.querySelector('.mqh-bar'), button = document.querySelector('.mqx-switch');
            bar.setAttribute('dir', 'ltr'); button.setAttribute('dir', 'ltr');
            const style = () => { const s = getComputedStyle(button, '::after'); return parseFloat(s.left) + new DOMMatrixReadOnly(s.transform).m41; };
            const off = style(); button.setAttribute('aria-checked', 'true');
            return { bar: bar.getBoundingClientRect().toJSON(), fill: bar.firstElementChild.getBoundingClientRect().toJSON(), off, on: style() };
        });
        assert(Math.abs(values.bar.left - values.fill.left) < 1, 'nested LTR progress starts on its own left');
        assert(values.off < values.on, 'nested LTR switch moves in its own direction');
    });

    for (const direction of ['ltr', 'rtl']) test(`${engine}: ${direction} See all chevron reveals toward the inline end`, async t => {
        const page = await setup(t, engine, direction);
        await page.mouse.move(0, 0); await page.waitForTimeout(300);
        const icon = page.locator('.mqh-row-link svg');
        const transform = () => icon.evaluate(node => { const m = new DOMMatrixReadOnly(getComputedStyle(node).transform); return { scaleX: m.a, offsetX: m.e }; });
        const hidden = await transform();
        assert(direction === 'rtl' ? hidden.scaleX < 0 && hidden.offsetX > 0 : hidden.scaleX > 0 && hidden.offsetX < 0, `incorrect initial chevron: ${JSON.stringify(hidden)}`);
        await page.locator('.mqh-row').hover(); await page.waitForTimeout(300);
        const shown = await transform();
        assert(direction === 'rtl' ? shown.scaleX < 0 : shown.scaleX > 0, `incorrect visible chevron: ${JSON.stringify(shown)}`);
        assert(Math.abs(shown.offsetX) < 1, `chevron should finish at its normal position: ${JSON.stringify(shown)}`);
    });
}
