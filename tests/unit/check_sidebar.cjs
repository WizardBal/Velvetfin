'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');
const { collect, instrument } = require('../../tools/instrument.cjs');

const sidebarResponse = (prefs = { sidebar: 'on' }, views = [
    { Id: 'movies', Name: 'Movies', CollectionType: 'movies' },
    { Id: 'shows', Name: 'Shows', CollectionType: 'tvshows' },
    { Id: 'music', Name: 'Music', CollectionType: 'music' },
    { Id: 'books', Name: 'Books', CollectionType: 'books' },
    { Id: 'photos', Name: 'Photos', CollectionType: 'homevideos' }
]) => async (route, params) => {
    if (route === 'DisplayPreferences/velvetfin') {
        const uid = params.get('userId');
        return { CustomPrefs: typeof prefs === 'function' ? prefs(uid) : { ...prefs } };
    }
    if (route === 'UserViews') return { Items: views };
    return undefined;
};

test('U-08 Sidebar stays off by default and only requests sidebar assets when enabled', async t => {
    const f = await runtime(t, { home: true, preloadChunks: false });
    assert.equal(f.Prefs.values.sidebar, 'off', 'sidebar preference defaults to off');
    assert.equal(f.document.getElementById('mq-sidebar'), null);
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-on'), false);
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-collapsed'), false);
    assert.equal(f.document.querySelectorAll('script[src*="sidebar.js"]').length, 0);
    assert.equal(f.document.querySelectorAll('link[href*="sidebar.css"]').length, 0);

    const g = await runtime(t, { home: true, preloadChunks: false, response: sidebarResponse({ sidebar: 'on' }) });
    const script = g.document.querySelector('script[src*="sidebar.js"]');
    const style = g.document.querySelector('link[href*="sidebar.css"]');
    assert(script, 'enabling sidebar requests lazy sidebar.js script');
    assert(style, 'enabling sidebar requests lazy sidebar.css stylesheet');
});

test('U-08 Customize > Home switch toggles and persists Desktop sidebar preference', async t => {
    const saved = [];
    const f = await runtime(t, {
        home: true,
        beforeRun(_w, client) {
            const origAjax = client.ajax;
            client.ajax = async opts => {
                if (opts.url.includes('DisplayPreferences/velvetfin')) {
                    saved.push(JSON.parse(opts.data).CustomPrefs);
                }
                return origAjax.call(client, opts);
            };
        }
    });

    assert.equal(f.document.getElementById('mq-sidebar'), null);
    await f.Customize.show();
    await f.flush();

    const toggle = f.document.querySelector('[aria-label="Desktop sidebar"]');
    assert(toggle, 'Customize > Home renders Desktop sidebar switch');
    assert.equal(toggle.getAttribute('aria-checked'), 'false');

    toggle.click();
    assert.equal(toggle.getAttribute('aria-checked'), 'true');
    f.document.querySelector('.mqx-done').click();
    await f.flush();

    assert.equal(saved.at(-1)?.sidebar, 'on');
    assert.equal(f.Prefs.values.sidebar, 'on');
    assert(f.document.getElementById('mq-sidebar'), 'saving sidebar=on mounts #mq-sidebar');
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-on'), true);

    await f.Customize.show();
    await f.flush();
    const toggleOff = f.document.querySelector('[aria-label="Desktop sidebar"]');
    assert.equal(toggleOff.getAttribute('aria-checked'), 'true');
    toggleOff.click();
    f.document.querySelector('.mqx-done').click();
    await f.flush();

    assert.equal(saved.at(-1)?.sidebar, 'off');
    assert.equal(f.document.getElementById('mq-sidebar'), null);
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-on'), false);
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-collapsed'), false);
});

test('U-08 Sidebar renders primary links, Customize trigger, visible library routes, and active aria-current state', async t => {
    const f = await runtime(t, {
        home: true,
        response: sidebarResponse({ sidebar: 'on', libsCustom: '1', libsHidden: 'books' })
    });

    const nav = f.document.getElementById('mq-sidebar');
    assert(nav, '#mq-sidebar is mounted');
    assert.equal(nav.getAttribute('aria-label'), 'Velvetfin navigation');

    const links = Array.from(nav.querySelectorAll('a'));
    const byHref = href => links.find(a => a.getAttribute('href') === href);
    const home = byHref('#/home');
    const fav = byHref('#/home?tab=1');
    const search = byHref('#/search');
    const movies = byHref('#/movies?topParentId=movies');
    const shows = byHref('#/tv?topParentId=shows');
    const music = byHref('#/music?topParentId=music');
    const photos = byHref('#/list?parentId=photos');

    assert(home && fav && search, 'primary links are mounted');
    assert(movies && shows && music && photos, 'visible library routes map by CollectionType');
    assert.equal(links.some(a => (a.getAttribute('href') || '').includes('books')), false, 'hidden libraries are omitted');

    // Customize button opens Customize panel.
    const customizeBtn = Array.from(nav.querySelectorAll('button')).find(btn => btn.textContent.includes('Customize'));
    assert(customizeBtn, 'Customize trigger button exists in sidebar');
    customizeBtn.click();
    await f.flush();
    assert(f.document.querySelector('.mqx-panel'), 'sidebar Customize button opens Customize panel');
    f.document.querySelector('.mqx-done').click();
    await f.flush();

    // Active route updates aria-current="page" on hashchange / viewshow.
    const go = hash => {
        f.w.history.replaceState(null, '', hash);
        f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
    };
    const currentHrefs = () => links.filter(a => a.getAttribute('aria-current') === 'page').map(a => a.getAttribute('href'));

    go('#/home');
    assert.deepEqual(currentHrefs(), ['#/home']);
    go('#/home?tab=1');
    assert.deepEqual(currentHrefs(), ['#/home?tab=1']);
    go('#/search?query=abc');
    assert.deepEqual(currentHrefs(), ['#/search']);
    go('#/movies?topParentId=movies');
    assert.deepEqual(currentHrefs(), ['#/movies?topParentId=movies']);
});

test('U-08 Sidebar collapse button toggles mq-sidebar-collapsed, aria attributes, and persists state', async t => {
    const f = await runtime(t, { home: true, response: sidebarResponse({ sidebar: 'on' }) });
    const nav = f.document.getElementById('mq-sidebar');
    assert(nav);
    const toggle = nav.querySelector('.mq-sidebar-toggle');
    assert(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'), 'true');
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-collapsed'), false);

    toggle.click();
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-collapsed'), true);
    assert.equal(toggle.getAttribute('aria-expanded'), 'false');
    assert.match(toggle.getAttribute('aria-label') || '', /expand/i);
    assert.equal(f.w.localStorage.getItem('velvetfin:sidebar:collapsed'), '1');

    // Temporarily switching to mobile unmounts cleanly, returning to desktop restores persisted collapsed state.
    f.document.documentElement.classList.add('layout-mobile');
    f.document.documentElement.classList.remove('layout-desktop');
    await f.flush();
    assert.equal(f.document.getElementById('mq-sidebar'), null);

    f.document.documentElement.classList.remove('layout-mobile');
    f.document.documentElement.classList.add('layout-desktop');
    await f.flush();
    const restored = f.document.getElementById('mq-sidebar');
    assert(restored);
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-collapsed'), true);
    assert.equal(restored.querySelector('.mq-sidebar-toggle').getAttribute('aria-expanded'), 'false');

    restored.querySelector('.mq-sidebar-toggle').click();
    assert.equal(f.document.documentElement.classList.contains('mq-sidebar-collapsed'), false);
    assert.equal(f.w.localStorage.getItem('velvetfin:sidebar:collapsed'), '0');
});

test('U-08 Sidebar unmounts on TV, playback, login, Look off, sign-out, discards stale account libraries, and uses logical RTL CSS', async t => {
    let holdViews;
    let calls = 0;
    const f = await runtime(t, {
        home: true,
        response: async route => {
            if (route === 'DisplayPreferences/velvetfin') return { CustomPrefs: { sidebar: 'on' } };
            if (route === 'UserViews') {
                calls++;
                if (calls === 1) return { Items: [{ Id: 'movies', Name: 'Movies', CollectionType: 'movies' }] };
                return new Promise(resolve => { holdViews = resolve; });
            }
            return undefined;
        }
    });

    assert(f.document.getElementById('mq-sidebar'));

    // Switching users aborts any stale in-flight getViews load without leaking old libraries.
    const heldViews = [];
    f.Visibility.getViews = () => {
        if (f.client.getCurrentUserId() === 'user-a') {
            return new Promise(resolve => { heldViews.push(resolve); });
        }
        return Promise.resolve([{ Id: 'shows-new', Name: 'New Shows', CollectionType: 'tvshows' }]);
    };
    f.setUser('user-a');
    for (const tick of f.intervals) tick();
    await f.flush();
    assert(heldViews.length >= 1, 'user-a started in-flight getViews read');

    f.setUser('second-user');
    for (const tick of f.intervals) tick();
    await f.flush();
    for (const resolve of heldViews) resolve([{ Id: 'stale-lib', Name: 'Stale', CollectionType: 'movies' }]);
    await f.flush();
    const afterSwitchLinks = Array.from(f.document.querySelectorAll('#mq-sidebar a')).map(a => a.textContent);
    assert.equal(afterSwitchLinks.includes('Stale'), false, 'stale user views never render into replacement session sidebar');
    assert.equal(afterSwitchLinks.includes('New Shows'), true);

    // Responsive / TV / playback / login / Look off / sign-out eligibility gates.
    const root = f.document.documentElement;
    root.classList.add('layout-tv');
    await f.flush();
    assert.equal(f.document.getElementById('mq-sidebar'), null, 'TV layout unmounts sidebar');
    root.classList.remove('layout-tv');
    await f.flush();
    assert(f.document.getElementById('mq-sidebar'));

    f.w.history.replaceState(null, '', '#/video');
    f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
    assert.equal(f.document.getElementById('mq-sidebar'), null, '#/video route unmounts sidebar');

    f.w.history.replaceState(null, '', '#/home');
    f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
    assert(f.document.getElementById('mq-sidebar'));

    const osd = f.el('div', { id: 'videoOsdPage', class: 'page' });
    f.document.body.append(osd);
    osd.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    assert.equal(f.document.getElementById('mq-sidebar'), null, 'visible #videoOsdPage unmounts sidebar');
    osd.classList.add('hide');
    osd.dispatchEvent(new f.w.CustomEvent('viewbeforehide', { bubbles: true }));
    assert(f.document.getElementById('mq-sidebar'));

    f.w.history.replaceState(null, '', '#/login');
    f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
    assert.equal(f.document.getElementById('mq-sidebar'), null, 'login route unmounts sidebar');

    f.w.history.replaceState(null, '', '#/home');
    f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
    assert(f.document.getElementById('mq-sidebar'));

    f.Prefs.values.theme = 'off';
    f.Prefs.apply();
    assert.equal(f.document.getElementById('mq-sidebar'), null, 'Look opt-out unmounts sidebar');
    f.Prefs.values.theme = 'on';
    f.Prefs.apply();
    assert(f.document.getElementById('mq-sidebar'));

    f.setUser(null);
    for (const tick of f.intervals) tick();
    await f.flush();
    assert.equal(f.document.getElementById('mq-sidebar'), null, 'sign-out unmounts sidebar');
    assert.equal(root.classList.contains('mq-sidebar-on'), false);

    // Stylesheet uses strictly logical properties so dir="rtl" mirrors cleanly.
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Web/src/styles/pages/sidebar.css'), 'utf8');
    assert.match(css, /inset-inline-start/);
    assert.match(css, /border-inline-end/);
    assert.match(css, /padding-inline-start/);
    assert.doesNotMatch(css, /(?:^|[^a-z-])(left|right)\s*:/m);
    assert.doesNotMatch(css, /!important/);
});

test('U-08 Sidebar retries failed chunk or library loads, handles nameless/empty libraries, and clears active state on detail routes', async t => {
    const sidebarFile = assetPath('sidebar.js', __filename);
    const chunkCode = instrument(fs.readFileSync(sidebarFile, 'utf8'), sidebarFile);
    const standalone = { window: {} };
    vm.runInNewContext(chunkCode, standalone);
    collect(standalone);
    assert.equal(typeof standalone.window.__velvetfinChunks.sidebar, 'function', 'pre-executed sidebar.js registers cleanly');

    const rejections = [];
    const onUnhandled = reason => { rejections.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.removeListener('unhandledRejection', onUnhandled));

    const g = await runtime(t, { home: true, preloadChunks: false, response: sidebarResponse({ sidebar: 'on' }) });
    const firstScript = g.document.querySelector('script[src*="sidebar.js"]');
    assert(firstScript);
    firstScript.dispatchEvent(new g.w.Event('error'));
    await g.flush();
    assert.equal(g.document.querySelectorAll('script[src*="sidebar.js"]').length, 0, 'failed chunk script is cleaned up');
    assert.equal(g.document.getElementById('mq-sidebar'), null);
    assert.equal(rejections.length, 0);

    g.Prefs.apply();
    const retryScript = g.document.querySelector('script[src*="sidebar.js"]');
    assert(retryScript, 'sync after failed chunk load retries requesting sidebar.js');
    // Deduplicate concurrent sync calls while script is in flight, then become ineligible before load completes.
    g.Prefs.apply();
    assert.equal(g.document.querySelectorAll('script[src*="sidebar.js"]').length, 1);
    g.document.documentElement.classList.add('layout-tv');
    vm.runInContext(chunkCode, g.context);
    retryScript.dispatchEvent(new g.w.Event('load'));
    await g.flush();
    assert.equal(g.document.getElementById('mq-sidebar'), null, 'ineligible session after chunk load stays unmounted');

    g.document.documentElement.classList.remove('layout-tv');
    await g.flush();
    assert(g.document.getElementById('mq-sidebar'), 'returning to eligible layout mounts cached sidebar controller');
    assert.equal(g.document.querySelectorAll('script[src*="sidebar.js"]').length, 1);

    const f = await runtime(t, {
        home: true,
        response: sidebarResponse({ sidebar: 'on' }, [
            { Id: 'movies', Name: 'Movies', CollectionType: 'movies' },
            { Id: 'books', Name: 'Books', CollectionType: 'books' },
            { Id: 'unnamed', CollectionType: 'mixed' },
            { Id: 'untyped', Name: 'Other' }
        ])
    });
    const nav = f.document.getElementById('mq-sidebar');
    assert(nav);
    const links = Array.from(nav.querySelectorAll('a'));
    assert(links.some(a => a.getAttribute('href') === '#/books?topParentId=books'), 'books library maps to books route');
    const fallback = links.find(a => a.getAttribute('href') === '#/list?parentId=unnamed');
    assert(fallback && fallback.textContent.includes('Library'), 'nameless mixed library falls back cleanly');
    assert(links.some(a => a.getAttribute('href') === '#/list?parentId=untyped'), 'library without CollectionType maps to generic list route');

    const currentHrefs = () => Array.from(nav.querySelectorAll('a'))
        .filter(a => a.getAttribute('aria-current') === 'page')
        .map(a => a.getAttribute('href'));
    const go = hash => {
        f.w.history.replaceState(null, '', hash);
        f.w.dispatchEvent(new f.w.HashChangeEvent('hashchange'));
    };
    go('/web/index.html');
    assert.deepEqual(currentHrefs(), ['#/home']);
    go('#/index.html');
    assert.deepEqual(currentHrefs(), ['#/home']);
    go('#/books?topParentId=books');
    assert.deepEqual(currentHrefs(), ['#/books?topParentId=books']);
    go('#/details?id=movie0');
    assert.deepEqual(currentHrefs(), []);

    f.Visibility.getViews = () => Promise.reject(new Error('views offline'));
    f.setUser('retry-user');
    for (const tick of f.intervals) tick();
    await f.flush();
    assert.equal(rejections.length, 0, 'failed getViews resets key cleanly without unhandled rejection');

    f.Visibility.getViews = () => Promise.resolve([]);
    f.Prefs.apply();
    await f.flush();
    assert.equal(nav.querySelector('.mq-sidebar-heading').hidden, true, 'empty visible library list hides heading');
    assert.equal(nav.querySelectorAll('.mq-sidebar-libraries a').length, 0);
});
