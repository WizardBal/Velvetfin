'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { JSDOM } = require('../../tools/test-deps/node_modules/jsdom');
const admin = require('../../tools/admin_source.cjs');
const { runtime } = require('../../tools/dom_runtime.cjs');

test('U-19 out-of-the-box defaults select Streaming Services tiles under Continue Watching with vertical posters', async t => {
    const f = await runtime(t, { home: true });
    assert.equal(f.CFG.serviceStyle, 'tiles');
    assert.equal(f.Prefs.serviceStyle(), 'tiles');
    assert.equal(f.Prefs.values.homeOrientation, 'vertical');
    assert.deepEqual([...f.Prefs.rowsOn().slice(0, 2)], ['continue', 'services']);

    f.series[0].Tags = ['Netflix'];
    f.Services.invalidate();
    f.Home.unmount(f.document.querySelector('#homeTab'));
    f.Home.cache = null;
    await f.Home.show(f.document.querySelector('#indexPage'));
    await f.flush();

    const rows = [...f.Home.root.querySelectorAll('.mqh-rows > [data-row]')].filter(n => !n.hidden).map(n => n.dataset.row);
    assert.deepEqual(rows.slice(0, 2), ['continue', 'services']);
    const servicesRow = f.Home.root.querySelector('.mqh-row[data-row="services"]');
    assert(servicesRow && servicesRow.classList.contains('mqh-services--tiles'),
        'Home renders Streaming Services as tiles by default');
    assert(f.Home.root.querySelector('.mqh-row[data-row="latestMovies"].mqh-row--poster'),
        'Movie/Show feed rows stay vertical posters by default');
});

test('U-19 admin config overrides and per-user Customize overrides still customize Service layout, card orientation, and row order', async t => {
    const adminBar = await runtime(t, { home: true, config: { serviceStyle: 'bar' } });
    assert.equal(adminBar.Prefs.serviceStyle(), 'bar');
    await adminBar.Customize.show();
    await adminBar.flush();
    assert.equal(adminBar.document.querySelector('#mqx-sec-feeds [data-style="bar"]').getAttribute('aria-checked'), 'true');
    adminBar.document.querySelector('.mqx-done').click();
    await adminBar.flush();

    const adminRows = await runtime(t, { home: true, config: { serviceStyle: 'rows' } });
    assert.equal(adminRows.Prefs.serviceStyle(), 'rows');

    const userOverride = await runtime(t, { home: true });
    assert(await userOverride.Prefs.save({
        services: 'bar',
        homeOrientation: 'horizontal',
        rowsOrder: ['latestMovies', 'continue', 'services']
    }));
    assert.equal(userOverride.Prefs.serviceStyle(), 'bar');
    assert.equal(userOverride.Prefs.values.homeOrientation, 'horizontal');
    assert.deepEqual([...userOverride.Prefs.rowsOn().slice(0, 3)], ['latestMovies', 'continue', 'services']);

    await userOverride.Customize.show();
    await userOverride.flush();
    assert.equal(userOverride.document.querySelector('#mqx-sec-feeds [data-style="bar"]').getAttribute('aria-checked'), 'true');
    userOverride.document.querySelector('[aria-label="Reset feeds to defaults"]').click();
    userOverride.document.querySelector('.mqx-done').click();
    await userOverride.flush();
    assert.equal(userOverride.Prefs.serviceStyle(), 'tiles');
    assert.deepEqual([...userOverride.Prefs.rowsOn().slice(0, 2)], ['continue', 'services']);
});

test('U-19 Dashboard configPage offers Tiles first as recommended and defaults/falls back to tiles', async t => {
    const dom = new JSDOM(fs.readFileSync(admin.file, 'utf8'), {
        runScripts: 'outside-only',
        url: 'https://jellyfin.test/web/#/configurationpage'
    });
    const w = dom.window;
    w.console = { ...console, error() {} };
    w.Dashboard = { showLoadingMsg() {}, hideLoadingMsg() {}, alert() {}, processPluginConfigurationUpdateResult() {} };
    w.ApiClient = {
        getPluginConfiguration: async () => ({
            HomeEnabled: true, AllowUserHomeOptOut: true, ThemeEnabled: true, AllowUserThemeOptOut: true, AllowUserLook: true,
            CardTitlesAlways: true, HeroSource: 'random', HeroCollection: '', HeroTag: '', ServiceStyle: '',
            Background: 'graphite', PlayButton: 'white', Font: 'inter', HeroCount: 7, HeroSeconds: 9,
            CornerRadius: 14, HoverScalePercent: 106, DetailsHeroHeight: 72, BackdropShadePercent: 90,
            GlassBlur: 24, GlassOpacityPercent: 62, AccentColor: '#e50914', Rows: 'continue,services',
            DefaultHiddenLibraries: ''
        }),
        getUrl: s => s,
        getJSON: async url => (url.includes('Velvetfin/Schema') ? require('../../tools/settings_fixture.cjs') : []),
        updatePluginConfiguration: async () => ({ ok: true })
    };
    vm.runInContext(admin.source(), dom.getInternalVMContext(), { filename: admin.file });
    t.after(() => dom.window.close());

    const page = w.document.querySelector('#velvetfinConfigPage');
    page.dispatchEvent(new w.Event('pageshow', { bubbles: true, cancelable: true }));
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));

    const select = page.querySelector('#mqServiceStyle');
    const options = [...select.querySelectorAll('option')].map(o => ({ value: o.value, text: o.textContent.trim() }));
    assert.equal(options[0].value, 'tiles');
    assert.match(options[0].text, /recommended/i);
    assert.equal(options[1].value, 'bar');
    assert.equal(select.value, 'tiles', 'empty/unset ServiceStyle falls back to tiles');
});

test('U-19 shipped Home CSS balances Continue Watching vs Streaming Services tile sizes and poster-fan clearance', () => {
    const path = require('node:path');
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css'), 'utf8');
    const postcss = require('postcss');
    const root = postcss.parse(css);

    const readN = (parent, selector) => {
        for (const node of parent.nodes || []) {
            if (node.type === 'rule' && node.selectors.some(s => s.trim() === selector)) {
                const decl = node.nodes.find(d => d.type === 'decl' && d.prop === '--n');
                if (decl) return Number(decl.value);
            }
        }
        return null;
    };

    const baseRow = readN(root, '.mqh-row');
    const basePoster = readN(root, '.mqh-row--poster');
    const baseServices = readN(root, '.mqh-services');
    const basePanel = readN(root, '.mqh-svc-panel');
    assert.equal(baseRow, 6.5);
    assert.equal(baseServices, 5.6);
    assert.equal(basePanel, 6.5);
    assert(baseServices < baseRow, 'base desktop Streaming Services tiles are wider (--n smaller) than Continue Watching cards');
    assert(basePoster / baseRow > 1.18 && basePoster / baseRow < 1.45, 'poster-to-landscape ratio stays balanced');

    const norm = s => s.replace(/\s+/g, '');
    const checks = [
        ['(min-width:2200px)', 7, 9, 6.2],
        ['(max-width:1599px)', 5.5, 7, 4.8],
        ['(max-width:1199px)', 4.4, 5.5, 3.8],
        ['(max-width:899px)', 3, 4.2, 2.7]
    ];
    for (const [params, expectedRow, expectedPoster, expectedServices] of checks) {
        const media = root.nodes.find(n => n.type === 'atrule' && n.name === 'media' && norm(n.params) === params && readN(n, '.mqh-services') !== null);
        assert(media, 'missing breakpoint ' + params);
        const row = readN(media, '.mqh-row');
        const poster = readN(media, '.mqh-row--poster');
        const services = readN(media, '.mqh-services');
        assert.equal(row, expectedRow, params + ' row --n');
        assert.equal(poster, expectedPoster, params + ' poster --n');
        assert.equal(services, expectedServices, params + ' services --n');
        assert(services < row, params + ' Services tiles stay larger than Continue Watching');
        assert(poster / row > 1.18 && poster / row < 1.45, params + ' poster/wide ratio stays within bounds');
    }

    const phone = root.nodes.find(n => n.type === 'atrule' && n.name === 'media' && norm(n.params) === '(max-width:699px)' && readN(n, '.mqh-services') !== null);
    assert(phone, 'missing phone breakpoint');
    assert.equal(readN(phone, '.mqh-row'), 1.65);
    assert.equal(readN(phone, '.mqh-services'), 1.85);

    const imgRule = root.nodes.find(n => n.type === 'rule' && n.selector === '.mqh-svc-collage .mqh-img');
    const fan3 = root.nodes.find(n => n.type === 'rule' && n.selector === '.mqh-svc-collage .mqh-img:nth-child(3)');
    assert.equal(imgRule.nodes.find(d => d.prop === 'inline-size').value, '27%');
    assert.equal(fan3.nodes.find(d => d.prop === 'inset-inline-end').value, '31%');
    const tileLogo = root.nodes.find(n => n.type === 'rule' && n.selector === '.mqh-svc-tile .mqh-svc-logo');
    assert(tileLogo && tileLogo.nodes.some(d => d.prop === 'max-block-size' && d.value === '2em'));
});

test('U-33 shipped Home CSS aligns 2200px+ library density and smooths 3000px+ 4K card scales', () => {
    const path = require('node:path');
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css'), 'utf8');
    const postcss = require('postcss');
    const root = postcss.parse(css);
    const norm = s => s.replace(/\s+/g, '');

    const readDecl = (parent, selector, prop) => {
        for (const node of parent.nodes || []) {
            if (node.type === 'rule' && node.selectors.some(s => s.trim() === selector)) {
                const decl = node.nodes.find(d => d.type === 'decl' && d.prop === prop);
                if (decl) return Number(decl.value);
            }
        }
        return null;
    };

    const m2200 = root.nodes.find(n => n.type === 'atrule' && n.name === 'media' && norm(n.params) === '(min-width:2200px)' && readDecl(n, '.mqh-row', '--n') !== null);
    assert(m2200, 'missing 2200px row breakpoint');
    assert.equal(readDecl(m2200, '.mqh-row--library', '--n'), 7, '2200px Your Libraries scales cleanly to 7');

    const cols3000 = root.nodes.find(n => n.type === 'atrule' && n.name === 'media' && norm(n.params) === '(min-width:3000px)' && readDecl(n, ':root', '--mq-cols-medium') !== null);
    assert(cols3000, 'missing 3000px :root card column scale');
    const cSmall = readDecl(cols3000, ':root', '--mq-cols-small');
    const cMedium = readDecl(cols3000, ':root', '--mq-cols-medium');
    const cLarge = readDecl(cols3000, ':root', '--mq-cols-large');
    const cXLarge = readDecl(cols3000, ':root', '--mq-cols-x-large');
    assert.deepEqual([cSmall, cMedium, cLarge, cXLarge], [16, 13, 10, 8], '3000px+ avoids 16->9 cliff');
    assert(cSmall / cMedium <= 1.35, '3000px+ Small/Medium ratio avoids a large jump');

    const rows3000 = root.nodes.find(n => n.type === 'atrule' && n.name === 'media' && norm(n.params) === '(min-width:3000px)' && readDecl(n, '.mqh-row', '--n') !== null);
    assert(rows3000, 'missing 3000px Home row breakpoint');
    const rWide = readDecl(rows3000, '.mqh-row', '--n');
    const rPanel = readDecl(rows3000, '.mqh-svc-panel', '--n');
    const rPoster = readDecl(rows3000, '.mqh-row--poster', '--n');
    const rServices = readDecl(rows3000, '.mqh-services', '--n');
    const rLibrary = readDecl(rows3000, '.mqh-row--library', '--n');
    assert.equal(rWide, 9.5);
    assert.equal(rPanel, 9.5);
    assert.equal(rPoster, 13);
    assert.equal(rServices, 8.2);
    assert.equal(rLibrary, 9);
    assert(rServices < rWide, '3000px+ Services tiles stay wider than Continue Watching');
    assert(rPoster / rWide > 1.18 && rPoster / rWide < 1.45, '3000px+ poster/wide ratio stays balanced');
});
