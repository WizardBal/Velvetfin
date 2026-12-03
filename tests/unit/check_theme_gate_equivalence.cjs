'use strict';

// Verify the shared gate in both shipped entrypoints, including singleton
// adoption and native route transitions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('../../tools/browser/offline_launch.cjs');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(__dirname, '../../.test-results/playwright-browsers');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const mutation = require('../../tools/browser/mutation-fixture.cjs');

const assets = require('../../tools/test_assets.cjs');
const sourceFor = file => fs.readFileSync(assets.assetPath(file), 'utf8');
const sourceFixture = require('../../tools/source-fixture.cjs');
const fullRuntime = require('../../tools/dom_runtime.cjs').buildFullRuntime;
const executableFor = file => file === 'velvetfin.js' ? fullRuntime(sourceFor(file), 'gateEquivalence', 'themeGate') : sourceFor(file);
const settingsPages = [['menu','myPreferencesMenuPage'],['display','displayPreferencesPage'],['home','homeScreenPreferencesPage'],['playback','languagePreferencesPage'],['subtitles','homeScreenPreferencesPage'],['controls','controlsPreferencesPage']];
function prepareFullScriptWindow(w) {
    // A stable native actor lets full startup and navigation run normally.
    // There is no Home tab to mount; async preference reads use local data.
    w.ApiClient = {serverId:()=> 'server', getCurrentUserId:()=> 'viewer',
        getUrl:route=>'https://theme.test/'+route,
        getJSON:async route=>route.includes('DisplayPreferences/')?{CustomPrefs:{theme:'on'}}:
            route.includes('Velvetfin/Settings')?{defaultHidden:[],textTitles:[]}: {Items:[]},
        ajax:async()=>({})};
    w.matchMedia ||= query => ({matches:false,media:query,addEventListener(){},removeEventListener(){}});
    w.requestAnimationFrame ||= callback => w.setTimeout(callback,0);
    w.cancelAnimationFrame ||= id => w.clearTimeout(id);
}
const searchRoutes = ['#/search', '#/search?query=Star%20Wars'];
const playerRoutes = ['#/video'];
const adminRoutes = ['#/metadataeditor?id=fixture', '#/metadata?id=fixture', '#/dashboard', '#/dashboard/users/fixture/profile', '#/configurationpage?name=fixture', '#/wizard/start'];
// Stock answers these with the dead-link page, which has the look like every other page.
const deadRoutes = ['#/mypreferencesunknown', '#/mypreferencesmenu/child', '#/unknown', '#/searching', '#/search/details'];

function gateStructure(file) {
    return sourceFixture.executableShape(sourceFixture.outerThemeGate(assets.structureSource(file)).node);
}

test('boot and runtime gates have the same executable structure', () => {
    assert.deepEqual(gateStructure('boot.js'), gateStructure('velvetfin.js'), 'theme-gate implementations have drifted');
});

// The complete production entrypoints also run in the actual browser
// engines. The document and all resources are fulfilled locally by routing.
for (const engine of ['chromium', 'firefox', 'webkit']) {
    test(`${engine} preserves gate behavior whichever entrypoint runs first`, async () => {
        const options = { headless: true, proxy: { server: 'http://127.0.0.1:9', bypass: '127.0.0.1,localhost,::1' } };
        if (engine === 'chromium') options.args = ['--disable-background-networking', '--disable-component-update'];
        for (const first of ['boot.js', 'velvetfin.js']) {
            const browser = await playwright[engine].launch(options);
            const errors = [];
            try {
                const second = first === 'boot.js' ? 'velvetfin.js' : 'boot.js';
                const page = await browser.newPage();
                page.on('pageerror', error => errors.push(error.message));
                await page.route('**/*', route => {
                    const url = new URL(route.request().url());
                    if (url.origin !== 'https://theme.test' || url.pathname !== '/web/') return route.abort();
                    return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><link id="velvetfin-theme" rel="stylesheet"></head><body><main id="indexPage"></main></body></html>' });
                });
                await page.goto('https://theme.test/web/#/home');
                await page.evaluate('('+prepareFullScriptWindow.toString()+')(window)');
                const result = await page.evaluate(({ a, b, activeMutant, searchRoutes, playerRoutes, adminRoutes, deadRoutes, settingsPages }) => {
                    if (activeMutant !== undefined) window.__stryker__ = { activeMutant };
                    const link = document.getElementById('velvetfin-theme'), states = [];
                    const gateListeners = [], gateCallbacks = new Set();
                    let publishedGate, installing = false;
                    // Publication starts listener setup and the first sync ends it.
                    // This observes the emitted entrypoints independently of local function names.
                    Object.defineProperty(window, '__velvetfinThemeGate', {
                        configurable: true,
                        get: () => publishedGate,
                        set(value) { publishedGate = value; installing = true; }
                    });
                    const disabled = Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype, 'disabled');
                    Object.defineProperty(link, 'disabled', {
                        ...disabled,
                        set(value) { installing = false; disabled.set.call(this, value); }
                    });
                    for (const [name, target] of [['window', window], ['document', document]]) {
                        const add = target.addEventListener.bind(target);
                        target.addEventListener = (type, listener, options) => {
                            if (installing) gateCallbacks.add(listener);
                            if (gateCallbacks.has(listener)) gateListeners.push([name, type, options === true || !!options?.capture]);
                            return add(type, listener, options);
                        };
                    }
                    (0,eval)(a);const gate = publishedGate;
                    if (!gate) throw Error('The first entrypoint did not install the theme gate');
                    const installedListeners = gateListeners.slice();
                    (0,eval)(b);const adopted=publishedGate===gate;
                    const duplicateListeners = gateListeners.length !== installedListeners.length;
                    const unauthorized = link.disabled;
                    gate.set(true); const nakedEnable = link.disabled;
                    gate.set(true, () => true);
                    states.push(link.disabled);
                    gate.set(false, () => true); states.push(link.disabled);
                    gate.set(true, () => true); states.push(link.disabled);
                    location.hash = '#/search'; dispatchEvent(new Event('hashchange')); states.push(link.disabled);
                    const search = document.createElement('main'); search.id = 'searchPage'; search.className = 'libraryPage'; document.body.append(search);
                    const searchStates = searchRoutes.map(route => {
                        location.hash = route; dispatchEvent(new Event('hashchange'));
                        const disabled = [link.disabled];
                        for (const name of ['viewbeforeshow', 'viewshow']) {
                            search.dispatchEvent(new Event(name, { bubbles: true })); disabled.push(link.disabled);
                        }
                        return { route, disabled };
                    });
                    gate.set(false, () => true);
                    const searchOptOut = ['viewbeforeshow', 'viewshow'].map(name => {
                        search.dispatchEvent(new Event(name, { bubbles: true })); return link.disabled;
                    });
                    gate.set(true, () => true); const searchOptIn = link.disabled;
                    const settingsStates=settingsPages.map(([suffix,id])=>{
                        const page=document.createElement('main');page.id=id;page.className='page libraryPage userPreferencesPage';document.body.append(page);
                        location.hash='#/mypreferences'+suffix+'?userId=viewer';dispatchEvent(new Event('hashchange'));
                        const disabled=['viewbeforeshow','viewshow'].map(name=>{page.dispatchEvent(new Event(name,{bubbles:true}));return link.disabled;});
                        gate.set(false,()=>true);page.dispatchEvent(new Event('viewshow',{bubbles:true}));const optOut=link.disabled;
                        gate.set(true,()=>true);const optIn=link.disabled;
                        gate.set(true,()=>false);page.dispatchEvent(new Event('viewshow',{bubbles:true}));const retiredOwner=link.disabled;
                        gate.set(true,()=>true);const currentOwner=link.disabled;
                        page.id='videoOsdPage';page.dispatchEvent(new Event('viewshow',{bubbles:true}));const playerPageDisabled=link.disabled;
                        page.id=id;page.dispatchEvent(new Event('viewshow',{bubbles:true}));const restored=link.disabled;page.remove();
                        return {suffix,disabled,optOut,optIn,retiredOwner,currentOwner,playerPageDisabled,restored};
                    });
                    const playerStates = playerRoutes.map(route => {
                        location.hash = route; dispatchEvent(new Event('hashchange'));
                        const disabled = [link.disabled];
                        search.dispatchEvent(new Event('viewshow', { bubbles: true })); gate.set(true, () => true); disabled.push(link.disabled);
                        return { route, disabled };
                    });
                    const adminStates = adminRoutes.map(route => {
                        location.hash = route; dispatchEvent(new Event('hashchange'));
                        const disabled = [link.disabled], marked = [document.documentElement.classList.contains('mq-admin')];
                        const shown = document.createElement('main'); shown.className = 'page type-interior'; document.body.append(shown);
                        shown.dispatchEvent(new Event('viewshow', { bubbles: true })); gate.set(true, () => true); disabled.push(link.disabled); marked.push(document.documentElement.classList.contains('mq-admin')); shown.remove();
                        location.hash = '#/home'; dispatchEvent(new Event('hashchange')); marked.push(document.documentElement.classList.contains('mq-admin'));
                        return { route, disabled, marked };
                    });
                    const deadStates = deadRoutes.map(route => {
                        location.hash = route; dispatchEvent(new Event('hashchange'));
                        const dead = document.createElement('main'); dead.id = 'fallbackPage'; dead.className = 'page mainAnimatedPage libraryPage'; document.body.append(dead);
                        dead.dispatchEvent(new Event('viewshow', { bubbles: true })); const disabled = link.disabled; dead.remove();
                        return { route, disabled };
                    });
                    location.hash = '#/movies'; dispatchEvent(new Event('hashchange')); states.push(link.disabled);
                    const player = document.createElement('section'); player.id = 'videoOsdPage'; player.className = 'libraryPage';
                    document.body.append(player); player.dispatchEvent(new Event('viewshow', { bubbles: true })); states.push(link.disabled);
                    document.getElementById('indexPage').dispatchEvent(new Event('viewshow', { bubbles: true })); states.push(link.disabled);
                    const wrapper = document.createElement('div'), form = document.createElement('form');
                    wrapper.className = 'dialogContainer'; form.className = 'editItemMetadataForm editMetadataForm';
                    wrapper.append(form); document.body.append(wrapper); gate.sync(); states.push(link.disabled);
                    wrapper.hidden = true; gate.sync(); states.push(link.disabled); wrapper.remove();
                    const video = document.createElement('video');
                    Object.defineProperty(video, 'currentSrc', { configurable: true, value: 'blob:fixture' });
                    player.append(video); video.dispatchEvent(new Event('play')); states.push(link.disabled);
                    video.dispatchEvent(new Event('ended')); states.push(link.disabled);
                    return { installedListeners, settingsStates, unauthorized, nakedEnable, states, searchStates, searchOptOut, searchOptIn, playerStates, adminStates, deadStates, adopted, duplicateListeners };
                }, { a: executableFor(first), b: executableFor(second), activeMutant: process.env.__STRYKER_ACTIVE_MUTANT__,
                    searchRoutes, playerRoutes, adminRoutes, deadRoutes, settingsPages });
                await mutation.collect(page.context());
                assert.deepEqual(result.installedListeners, [
                    ['window', 'hashchange', false], ['window', 'popstate', false], ['window', 'storage', false],
                    ['document', 'viewbeforeshow', true], ['document', 'viewshow', true]
                ], 'full script installs the five gate listeners exactly once');
                assert.deepEqual(result.settingsStates,settingsPages.map(([suffix])=>({suffix,disabled:[false,false],optOut:true,optIn:false,retiredOwner:true,currentOwner:false,playerPageDisabled:false,restored:false})),'Settings keeps its lifecycle opt-out and the player page keeps the look on any address');
                assert.equal(result.unauthorized, true, 'installation starts unauthorized');
                assert.equal(result.nakedEnable, true, 'naked enable remains unauthorized');
                assert.deepEqual(result.states, [false, true, false, false, false, false, false, false, false, false, false], first);
                assert.deepEqual(result.searchStates, searchRoutes.map(route => ({ route, disabled: [false, false, false] })), first + ' permits exact Search/query routes and both lifecycle signals');
                assert.deepEqual(result.searchOptOut, [true, true], first + ' retains personal Search opt-out across both lifecycle signals');
                assert.equal(result.searchOptIn, false, first + ' restores Search after personal opt-in');
                assert.deepEqual(result.playerStates, playerRoutes.map(route => ({ route, disabled: [false, false] })), first + ' themes player routes');
                assert.deepEqual(result.adminStates, adminRoutes.map(route => ({ route, disabled: [false, false], marked: [true, true, false] })), first + ' gives admin routes the sheet and the restrained mark, and takes the mark away on leaving');
                assert.deepEqual(result.deadStates, deadRoutes.map(route => ({ route, disabled: false })), first + ' gives the dead-link page the look');
                assert.equal(result.adopted, true, 'the second entrypoint must reuse the singleton');
                assert.equal(result.duplicateListeners, false, 'the second entrypoint must not bind listeners again');
                // Full startup continues after the synchronous gate assertions.
                // Keep error collection alive through queued observers and close.
                await page.evaluate(async () => {
                    await Promise.resolve();
                    await new Promise(resolve => setTimeout(resolve, 0));
                    await new Promise(resolve => requestAnimationFrame(resolve));
                    await new Promise(resolve => setTimeout(resolve, 0));
                });
            } finally { await browser.close(); }
            assert.deepEqual(errors, [], 'full entrypoints must not emit browser startup or teardown errors');
        }
    });
}
