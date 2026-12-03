/* Actual computed focus indicators, including visualCardBox and Customize controls. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const { contrast } = require('../../tools/focus_contrast_cases.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');
const { wiringBoundary, injectRuntimeExports } = require('../../tools/source-fixture.cjs');
const assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
const source = fs.readFileSync(assetPath('velvetfin.js', __filename), 'utf8');
const end = wiringBoundary(source).at;
assert(end > 0, 'production wiring boundary must exist');
const script = injectRuntimeExports(source, 'window.focusContrastLook = Look;window.focusContrastBuildCard = buildCard;', {truncate:true});
const engine = process.argv[2] || 'chromium';

(async () => {
    const browser = await playwright[engine].launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent('<!doctype html><html class="layout-desktop"><body></body></html>');
        await page.addStyleTag({ content: fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/card.css'), 'utf8') + '\n' + ['home.css', 'browse.css', 'customize.css', 'theme-core.css', 'details.css'].map(file => fs.readFileSync(path.join(assets, file), 'utf8')).join('\n') });
        await page.addScriptTag({ content: script });
        // Loading clears this class until an owner is confirmed, so turn it on as a signed-in page does.
        await page.evaluate(() => document.documentElement.classList.add('mq-look-on'));
        const nativeCard = fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/episode-card.html'), 'utf8').replaceAll('__ID__', 'episode').replaceAll('__NAME__', 'Retained episode');
        const results = await page.evaluate(({ nativeCard }) => {
            const Look = window.focusContrastLook;
            const home = ['mqh-refresh-action', 'mqh-btn', 'mqh-icon', 'mqh-dot', 'mqh-chip', 'mqh-svc-close', 'mqh-svc-all', 'mqh-row-link', 'mqh-browse-back', 'mqh-arrow', 'mqh-pop-close', 'mqh-svc-tile', 'mqh-hero-pause'];
            const fixtures = home.map(name => ({ name, html: '<div class="mqh-root"><button class="' + name + '">Focus</button></div>' }));
            fixtures.push(
                { name: 'segmented button', html: '<div class="mqh-root"><div class="mqh-seg"><button>Focus</button></div></div>' },
                { name: 'Home card artwork', html: '<div class="mqh-root">' + window.focusContrastBuildCard({Id:'focus-card',Name:'Focus title',Type:'Movie'}, 'latestMovies').outerHTML + '</div>', ring: '.mqh-art', immediateShadow: true },
                { name: 'See all card', html: '<div class="mqh-root"><div class="mqh-card--more"><button class="mqh-hit mqh-more">Focus</button></div></div>', immediateShadow: true },
                { name: 'header Customize', html: '<button class="mqx-hbtn">Focus</button>' },
                { name: 'Customize button', html: '<div class="mqx-scrim"><div class="mqx-panel"><button>Focus</button></div></div>' },
                { name: 'Customize glass over white artwork', html: '<div class="mqx-scrim"><div class="mqx-panel"><button>Focus</button></div></div>', backing: 'white' },
                { name: 'Customize select', html: '<div class="mqx-panel"><select class="mqx-select"><option>Focus</option></select></div>' },
                { name: 'service input', html: '<div class="mqx-panel"><input class="mqx-service-input"></div>' },
                { name: 'raised popup icon', html: '<div class="mqh-root"><div class="mqh-pop"><button class="mqh-icon">Focus</button></div></div>' },
                { name: 'track control on raised surface', details: true, html: '<div style="background:rgb(var(--mq-raised-rgb))"><button class="mq-track-control">Focus</button></div>' },
                { name: 'collection button', details: true, html: '<button class="mq-detail-collection-button">Focus</button>' },
                { name: 'modal close on raised header', details: true, html: '<div class="mq-detail-modal"><div class="mq-detail-modal-head"><button class="mq-detail-modal-close">Focus</button></div></div>' },
                { name: 'modal body control', details: true, html: '<div class="mq-detail-modal"><div class="mq-detail-modal-body"><button>Focus</button></div></div>' },
                { name: 'retained native artwork anchor', html: nativeCard, control: '.cardImageContainer' },
                { name: 'retained native visual card anchor', html: nativeCard.replace('cardBox cardBox-bottompadded', 'cardBox visualCardBox cardBox-bottompadded'), control: '.cardImageContainer' },
                { name: 'retained native title anchor', html: nativeCard, control: '.textActionButton' },
                { name: 'retained native menu button', html: nativeCard, control: '[data-action="menu"]' }
            );
            // Composite actual ancestor backgrounds rather than assuming page bg.
            // The fixtures have solid backing; transparent layers (glass/scrim)
            // are combined in browser paint order with their computed alpha.
            function adjacentBackground(node) {
                const ancestors = [];
                for (let parent = node.parentElement; parent; parent = parent.parentElement) ancestors.push(parent);
                return ancestors.reverse().reduce((backing, parent) => {
                    const channels = getComputedStyle(parent).backgroundColor.match(/[\d.]+/g).map(Number);
                    const alpha = channels.length === 4 ? channels[3] : 1;
                    return backing.map((channel, i) => channels[i] * alpha + channel * (1 - alpha));
                }, [255, 255, 255]);
            }
            const results = [];
            for (const background of ['graphite', 'oled', 'midnight']) for (const accent of ['#000000', '#d6d8de']) {
                const tokens = Look.tokens({ accent, background });
                for (const [key, value] of Object.entries(tokens)) document.documentElement.style.setProperty(key, value);
                document.documentElement.style.setProperty('--mq-text-rgb', '245 245 247');
                for (const fixture of fixtures) {
                    // F-05 styles belong to the opted-in enhanced Details page;
                    // standalone class samples must retain that real owner.
                    document.body.innerHTML = fixture.details
                        ? '<div id="itemDetailPage" class="mq-detail-layout">' + fixture.html + '</div>'
                        : fixture.html;
                    document.body.style.backgroundColor = fixture.backing || 'rgb(' + tokens['--mq-bg-rgb'] + ')';
                    const control = document.querySelector(fixture.control || 'button, input, select, [tabindex]');
                    // Establish the resting production style before focusing, so
                    // engines must exercise (rather than skip) focus transitions.
                    const ring = fixture.ring ? document.querySelector(fixture.ring) : control;
                    const beforeFocus = getComputedStyle(ring).boxShadow;
                    control.focus();
                    const style = getComputedStyle(ring);
                    const expected = 'rgb(' + tokens['--mq-focus-rgb'].split(' ').join(', ') + ')';
                    const visibleOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2 && style.outlineColor === expected;
                    results.push({ name: fixture.name, accent, background, adjacent: adjacentBackground(ring), focus: tokens['--mq-focus-rgb'], focused: control.matches(':focus-visible'), outline: style.outline, shadow: style.boxShadow, beforeFocus, immediateShadow: fixture.immediateShadow, visible: visibleOutline || style.boxShadow.includes(expected) });
                }
            }
            return results;
        }, { nativeCard });
        for (const result of results) {
            assert(result.focused && result.visible, JSON.stringify(result));
            if (result.immediateShadow) assert(result.shadow.includes('rgb(' + result.focus.split(' ').join(', ') + ')'), 'focus shadow must appear immediately: ' + JSON.stringify(result));
            assert(contrast(result.focus.split(' ').map(Number), result.adjacent) >= 3, JSON.stringify(result));
        }
        const pending = await page.evaluate(() => {
            document.body.innerHTML = '<div class="mqh-root"><div class="mqh-pop"><button class="mqh-icon" disabled>Wait</button></div></div>';
            const button = document.querySelector('button'), style = getComputedStyle(button);
            button.focus();
            return { opacity: style.opacity, cursor: style.cursor, focused: document.activeElement === button };
        });
        assert.deepEqual(pending, { opacity: '0.6', cursor: 'wait', focused: false }, 'the pending preview action stays dimmed and outside keyboard focus');
        console.log('C-02: ' + results.length + ' computed focus indicators passed on ' + engine + ' (programmatic focus styling; keyboard traversal checked separately)');
        // No tabindex is added to the retained card. Record actual keyboard
        // events and use a reference link to distinguish an engine/input limit
        // from a failure specific to the native card fixture.
        async function keyboardAttempt(markup, selector, key) {
            await page.locator('body').evaluate((body, html) => {
                body.innerHTML = '<button id="native-tab-start">Start</button>' + html;
                window.focusKeyTrace = [];
                if (!window.focusKeyTraceInstalled) {
                    window.addEventListener('keydown', event => window.focusKeyTrace.push({ key: event.key, alt: event.altKey, trusted: event.isTrusted, prevented: event.defaultPrevented, target: event.target.outerHTML?.slice(0, 500) }));
                    window.focusKeyTraceInstalled = true;
                }
            }, markup);
            await page.bringToFront();
            await page.locator('#native-tab-start').focus();
            await page.keyboard.press(key);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            return page.locator(selector).evaluate((anchor, key) => ({
                key, active: document.activeElement === anchor,
                activeElement: document.activeElement?.outerHTML.slice(0, 600),
                documentFocused: document.hasFocus(),
                focusVisible: anchor.matches(':focus-visible'),
                outline: getComputedStyle(anchor).outlineColor,
                expected: 'rgb(' + getComputedStyle(anchor).getPropertyValue('--mq-focus-rgb').trim().split(' ').join(', ') + ')',
                wrapperFocusable: anchor.closest('.card')?.hasAttribute('tabindex') || false,
                rectangle: anchor.getBoundingClientRect().toJSON(),
                trace: window.focusKeyTrace
            }), key);
        }
        const nativeAttempts = [await keyboardAttempt(nativeCard, '.cardImageContainer', 'Tab')];
        // Option temporarily reverses WebKit's links-in-tab-navigation setting.
        // Both modes are observed, never assumed: https://developer.apple.com/documentation/webkit/wkpreferences/tabfocuseslinks
        if (engine === 'webkit' && !nativeAttempts[0].active) nativeAttempts.push(await keyboardAttempt(nativeCard, '.cardImageContainer', 'Alt+Tab'));
        const nativeFocus = nativeAttempts.find(attempt => attempt.active);
        if (nativeFocus) {
            assert(nativeFocus.focusVisible && !nativeFocus.wrapperFocusable, JSON.stringify(nativeFocus));
            assert(nativeFocus.trace.some(event => event.key === 'Tab' && event.trusted && !event.prevented), 'native traversal must come from an uncancelled trusted key');
            assert.equal(nativeFocus.outline, nativeFocus.expected, 'the real keyboard target receives the token ring');
            console.log('C-02: native keyboard focus VERIFIED on ' + engine + ': ' + JSON.stringify(nativeFocus));
        } else {
            const references = [];
            for (const key of engine === 'webkit' ? ['Tab', 'Alt+Tab'] : ['Tab']) references.push(await keyboardAttempt('<a id="reference-link" href="#reference">Reference link</a>', '#reference-link', key));
            console.error('C-02: native keyboard diagnostics: ' + JSON.stringify({ engine, nativeAttempts, references }));
            // The style cases above already cover native anchors. Check direct
            // focus explicitly again without calling it keyboard evidence.
            await page.locator('body').evaluate((body, markup) => { body.innerHTML = markup; }, nativeCard);
            await page.locator('.cardImageContainer').focus();
            const directFocus = await page.locator('.cardImageContainer').evaluate(anchor => ({ active: document.activeElement === anchor, focusVisible: anchor.matches(':focus-visible'), color: getComputedStyle(anchor).outlineColor, expected: 'rgb(' + getComputedStyle(anchor).getPropertyValue('--mq-focus-rgb').trim().split(' ').join(', ') + ')' }));
            assert(directFocus.active && directFocus.focusVisible && directFocus.color === directFocus.expected, 'native direct-focus styling failed: ' + JSON.stringify(directFocus));
            console.log('C-02: native direct-focus styling VERIFIED on ' + engine + ' (does not verify keyboard reachability)');
            assert(!references.some(attempt => attempt.active), 'ordinary links accept keyboard input but retained native artwork does not; investigate the card fixture/production behavior');
            assert.equal(engine, 'webkit', 'native keyboard traversal must pass on this engine');
            console.error('C-02: WebKit native keyboard reachability UNVERIFIED: neither Tab mode reached the retained anchor or the ordinary reference link; browser input/preference requires further verification. Computed focus styling passed separately.');
            process.exitCode = 2;
        }
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
