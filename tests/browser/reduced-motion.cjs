/* C-05: exercise Velvetfin motion and native controls under both motion profiles. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const { card } = require('../../tools/fixtures/jellyfin/library-card.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');
const { browserBundle } = require('../../tools/native_dispatch.cjs');
const { reducedMotionNativeStyles } = require('../../tools/browser/preview-inventory.cjs');
const engine = process.argv[2] || 'chromium';
if (!['chromium', 'firefox', 'webkit'].includes(engine)) throw new Error(`Unsupported browser: ${engine}`);
const assets = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');

async function main() {
    const browser = await playwright[engine].launch({headless: true});
    try {
        const page = await browser.newPage({reducedMotion: 'no-preference'});
        await page.setContent(`<html class="layout-desktop"><body>
          <div class="mqh-root"><div class="mqh-hero is-loading" id="hero" style="--mqh-dur:13s;--mqh-drift:19s"><button class="mqh-dot is-active" id="active-dot">Current title</button>
            <div class="mqh-slide is-active"><div class="mqh-slide-art"><picture><img id="slide-image" alt=""></picture></div>
              <div class="mqh-slide-body">${Array.from({length:6},(_,i)=>`<p class="mqh-meta" id="stagger-${i}">Title ${i}</p>`).join('')}</div></div></div>
            <div class="mqh-skel"><div class="mqh-art" id="skeleton"></div></div>
            <button class="mqh-btn" id="button">Play</button>
            <button class="mqh-arrow" id="arrow"><svg><path d="M0 0 L5 5"/></svg></button>
            <div class="mqh-row"><button class="mqh-row-link" id="row">Row<svg><path d="M0 0 L5 5"/></svg></button></div>
          </div>
          <div class="mqh-pop mqh-pop--library" id="preview"><button class="mqh-icon">Play</button></div>
          <button class="mqx-hbtn" id="customize-hover">Customize</button>
          <div class="mqx-panel" id="customize"><button class="mqx-sec-head" aria-expanded="false"><span class="mqx-sec-caret"><svg id="customize-caret"><path d="M0 0 L5 5"/></svg></span></button><button class="mqx-switch" id="customize-switch" aria-checked="false">Motion</button></div>
          <div class="sectionTitleTextButton" id="title"><i class="material-icons" id="chevron">x</i></div>
          <div id="native-card">${card('motion', 'Movie')}</div>
          <div id="native" class="native-control"></div>
          <div class="mqh-library-page"><div id="native-library" class="native-control"></div></div>
          <style>@keyframes control { from { opacity: .2 } to { opacity: 1 } }
            .native-control { animation: control 10s linear infinite; width:20px; height:20px }
            .mqh-arrow { position:static; opacity:1; width:44px; height:44px }
          </style>
        </body></html>`);
        await page.addStyleTag({path: path.join(root, 'tools/fixtures/jellyfin/card.css')});
        const theme = await page.addStyleTag({content: fs.readFileSync(path.join(assets, 'theme-core.css'), 'utf8')});
        const home = await page.addStyleTag({content: fs.readFileSync(path.join(assets, 'home.css'), 'utf8') + '\n' + fs.readFileSync(path.join(assets, 'customize.css'), 'utf8')});
        // Keep controls outside the artwork and preview layers so real pointer hit testing applies.
        await page.addStyleTag({content: `
            #button { position: fixed; top: 100px; left: 500px; z-index: 10000 }
            #title { position: fixed; top: 180px; left: 500px; z-index: 10000 }
            #native-card { position: fixed; top: 260px; left: 500px; width: 160px; z-index: 10000 }
            #native-card .card { width: 100% }
            #customize-hover { position: fixed; top: 200px; left: 50px; z-index: 10000 }
            #customize { position: fixed; top: 400px; left: 20px; width: 300px; max-height: 200px }
        `});
        const motionValues = () => page.evaluate(() => {
            const readStyle = (id, pseudo) => getComputedStyle(document.getElementById(id), pseudo);
            return {
                drift: Number.parseFloat(readStyle('slide-image').animationDuration),
                dot: Number.parseFloat(readStyle('active-dot', '::after').animationDuration),
                staggerDuration: Number.parseFloat(readStyle('stagger-5').animationDuration),
                staggerDelay: Number.parseFloat(readStyle('stagger-5').animationDelay),
                caret: Number.parseFloat(readStyle('customize-caret').transitionDuration),
                switch: Number.parseFloat(readStyle('customize-switch', '::after').transitionDuration)
            };
        });
        // Both engines return seconds; Firefox writes decimal values where Chromium uses exponents.
        const normalValues = {
            drift: 19, dot: 13, staggerDuration: 0.8, staggerDelay: 0.3, caret: 0.25, switch: 0.2
        };
        assert.deepEqual(await motionValues(), normalValues,
            'normal motion retains the inline carousel timing, stagger and Customize transitions');
        const running = () => page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').map(a => {
            const target = a.effect.target;
            const el = target instanceof Element ? target : target && target.element;
            return { id: el && el.id, name: a.animationName || a.transitionProperty || '',
                owned: !!(el && el.closest('.mqh-root, .mqh-pop, .mqx-panel, .mqx-scrim')) };
        }));
        const normal = await running();
        assert(normal.some(a => a.id === 'native') && normal.some(a => a.id === 'native-library'), 'WAAPI must detect native control animations');
        assert(normal.some(a => a.id === 'hero') && normal.some(a => a.id === 'skeleton') && normal.some(a => a.id === 'preview') && normal.some(a => a.id === 'slide-image'), 'normal profile must expose real Velvetfin animations');
        const skeletonMotion = await page.locator('#skeleton').evaluate(art => {
            const strip = getComputedStyle(art, '::before');
            const animation = document.getAnimations().find(item => item.animationName === strip.animationName);
            return { cardMotion: getComputedStyle(art).animationName, stripMotion: strip.animationName,
                transformOnly: animation?.effect.getKeyframes().every(frame => frame.transform && !frame.backgroundPosition) ?? false };
        });
        assert.deepEqual(skeletonMotion, { cardMotion: 'none', stripMotion: 'mqh-skeleton-slide', transformOnly: true },
            'the loading gradient moves on its own layer without animating the card background');
        const slideDrift = await page.locator('#slide-image').evaluate(image => {
            const slide = image.closest('.mqh-slide'), root = document.documentElement;
            const animation = () => getComputedStyle(image).animationName;
            const active = animation();
            slide.classList.remove('is-active');
            const pending = animation();
            slide.classList.add('is-active');
            root.classList.add('mqh-still');
            const still = animation();
            root.classList.remove('mqh-still');
            return { active, pending, still, restored: animation() };
        });
        assert.deepEqual(slideDrift, { active: 'mqh-drift', pending: 'none', still: 'none', restored: 'mqh-drift' },
            'only active slides drift, and the per-user motion opt-out removes the animation');
        const dotProgress = await page.locator('#active-dot').evaluate(dot => {
            const hero = dot.closest('.mqh-hero');
            const results = [[], ['is-paused'], ['is-static'], ['is-paused', 'is-static']].map(states => {
                hero.classList.remove('is-paused', 'is-static');
                hero.classList.add(...states);
                const style = getComputedStyle(dot, '::after');
                return {name: style.animationName, play: style.animationPlayState, transform: style.transform};
            });
            hero.classList.remove('is-paused', 'is-static');
            return results;
        });
        assert.deepEqual([dotProgress[0].name, dotProgress[0].play], ['mqh-fill', 'running'], 'the active dot fills while Featured rotates');
        assert.deepEqual([dotProgress[1].name, dotProgress[1].play], ['mqh-fill', 'paused'], 'pausing Featured holds the active dot fill');
        for (const state of dotProgress.slice(2)) {
            assert.deepEqual([state.name, state.transform], ['none', 'none'], 'static Featured shows a full dot without an animation');
        }
        const initialReduced = await browser.newPage({reducedMotion: 'reduce'});
        await initialReduced.setContent('<div class="mqh-root"><div class="mqh-slide is-active"><div class="mqh-slide-art"><picture><img id="initial-slide-image" alt=""></picture></div></div></div>');
        await initialReduced.addStyleTag({content: fs.readFileSync(assetPath('home.css', __filename), 'utf8')});
        await initialReduced.waitForTimeout(100);
        assert.equal(await initialReduced.locator('#initial-slide-image').evaluate(el => el.getAnimations().filter(a => a.playState === 'running').length), 0, 'initial reduced preference suppresses slide drift');
        await initialReduced.close();
        const nativeCss = reducedMotionNativeStyles
            .map(file => fs.readFileSync(path.join(root, file), 'utf8'))
            .join('\n');
        for (const order of ['native first', 'native last']) {
            const nativePage = await browser.newPage({ reducedMotion: 'no-preference', viewport: { width: 1280, height: 800 } });
            try {
                await nativePage.setContent('<!doctype html><html class="layout-desktop"><body>' +
                    '<div id="native-motion-card">' + card('native-motion', 'Movie', { title: 'Motion fixture' }) + '</div>' +
                    '<div class="mainDetailButtons"><button id="native-motion-detail" class="detailButton btnPlay">Play</button>' +
                    '<button id="native-motion-secondary" class="detailButton">Mark watched</button></div>' +
                    '<label class="radio-label-block mdl-radio show-focus"><input class="mdl-radio__button" type="radio" name="sort" checked>' +
                    '<div class="mdl-radio__circles"><div class="mdl-radio__focus-circle"></div></div><span>Title</span></label>' +
                    '</body></html>');
                const coreCss = fs.readFileSync(path.join(assets, 'theme-core.css'), 'utf8');
                const sheets = order === 'native first' ? [nativeCss, coreCss] : [coreCss, nativeCss];
                for (const content of sheets) {
                    const sheet = await nativePage.addStyleTag({ content });
                    if (content === coreCss) await sheet.evaluate(node => { node.id = 'native-motion-theme'; });
                }
                await nativePage.addStyleTag({ content: ':root{--mq-hover-scale:1.08;--mq-card-titles-idle:0;--mq-focus-rgb:100 180 255;--mq-accent-text-rgb:235 92 145}' +
                    '#native-motion-card{position:fixed;left:100px;top:100px;width:180px}' +
                    '#native-motion-card .card{width:100%}#native-motion-detail{position:fixed;left:500px;top:100px;width:180px;height:50px}' +
                    '#native-motion-secondary{position:fixed;left:740px;top:100px}' });
                const tile = nativePage.locator('#native-motion-card .card');
                const cardPaint = () => tile.evaluate(async node => {
                    const art = node.querySelector('.cardScalable'), title = node.querySelector('.cardText');
                    await Promise.all([art, title].flatMap(target => target.getAnimations()).map(animation => animation.finished));
                    const style = getComputedStyle(node);
                    return { scale: new DOMMatrixReadOnly(getComputedStyle(art).transform).m11,
                        title: getComputedStyle(title).opacity, keyboard: node.matches(':focus-visible'),
                        contain: style.contain, layer: style.zIndex };
                });
                const idle = await cardPaint();
                assert.equal(idle.scale, 1, 'the native card rests at its original size, ' + order);
                assert.equal(idle.title, '0', 'the ordinary native idle label stays faded, ' + order);
                await tile.hover();
                const hovered = await cardPaint();
                assert(hovered.scale > 1 && hovered.title === '1' && hovered.layer === '3', 'hover lifts the artwork and reveals the label, ' + order);
                await nativePage.mouse.move(0, 0);
                await tile.evaluate(node => { node.tabIndex = 0; });
                await nativePage.keyboard.press('Tab');
                const focused = await cardPaint();
                // Jellyfin gives its directly focused card z-index: 10 !important.
                assert(focused.keyboard && focused.scale > 1 && focused.title === '1' && focused.layer === '10',
                    'the native keyboard target lifts, reveals its label and keeps its stacking order, ' + order + ': ' + JSON.stringify(focused));
                await tile.evaluate(node => node.querySelector('.cardBox').classList.add('visualCardBox'));
                assert.equal((await cardPaint()).scale, 1, 'visual cards stay at their native size, ' + order);
                await tile.evaluate(node => {
                    node.querySelector('.cardBox').classList.remove('visualCardBox');
                    document.documentElement.classList.replace('layout-desktop', 'layout-tv');
                });
                const tv = await cardPaint();
                assert(tv.keyboard && tv.layer === '10' && tv.contain === 'layout style', 'TV keyboard focus can paint outside its card slot, ' + order);
                await nativePage.keyboard.press('Tab');
                const tvChild = await cardPaint();
                assert(!tvChild.keyboard && tvChild.layer === '3' && tvChild.contain === 'layout style',
                    'TV child focus keeps the themed card stacking and containment, ' + order);
                await tile.evaluate(node => {
                    document.documentElement.classList.replace('layout-tv', 'layout-desktop');
                    if (node.contains(document.activeElement)) document.activeElement.blur();
                    node.removeAttribute('tabindex');
                });
                const radioProof = await nativePage.locator('.mdl-radio__button').evaluate(node => {
                    const label = node.parentElement, circle = label.querySelector('.mdl-radio__focus-circle');
                    const color = () => getComputedStyle(circle).backgroundColor;
                    const resting = color();
                    node.focus();
                    try {
                        const rule = [...document.getElementById('native-motion-theme').sheet.cssRules].find(rule =>
                            rule.selectorText?.endsWith('.mdl-radio__focus-circle') && circle.matches(rule.selectorText));
                        if (!rule) throw Error('The native radio focus selector did not reach the circle');
                        const focused = color(), value = rule.style.getPropertyValue('background');
                        const priority = rule.style.getPropertyPriority('background');
                        rule.style.removeProperty('background');
                        let omitted;
                        try { omitted = color(); } finally { rule.style.setProperty('background', value, priority); }
                        label.classList.remove('show-focus');
                        const unmarked = color();
                        label.classList.add('show-focus');
                        return { resting, focused, omitted, unmarked, restored: color(), checked: node.checked, priority };
                    } finally { node.blur(); }
                });
                assert.deepEqual(radioProof, { resting: 'rgb(0, 164, 220)', focused: 'rgb(235, 92, 145)', omitted: 'rgb(0, 164, 220)',
                    unmarked: 'rgb(0, 164, 220)', restored: 'rgb(235, 92, 145)', checked: true, priority: '' }, 'native radio focus and selection, ' + order);
                for (const selector of ['#native-motion-card .cardScalable', '#native-motion-card .cardOverlayFab-primary',
                    '#native-motion-detail', '#native-motion-secondary']) {
                    const control = nativePage.locator(selector);
                    await nativePage.emulateMedia({ reducedMotion: 'no-preference' });
                    await control.hover();
                    await control.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
                    const normal = await control.evaluate(node => {
                        const style = getComputedStyle(node), rect = node.getBoundingClientRect();
                        return { hovered: node.matches(':hover'), hit: node.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
                            transform: style.transform, duration: style.transitionDuration };
                    });
                    assert(normal.hovered && normal.hit, selector + ' receives the real pointer, ' + order);
                    assert(Number(normal.transform.match(/^matrix\(([^,]+)/)?.[1]) > 1, selector + ' scales with normal motion, ' + order);
                    assert(normal.duration.split(',').some(value => Number.parseFloat(value) > 0), selector + ' has a normal transition, ' + order);
                    await nativePage.emulateMedia({ reducedMotion: 'reduce' });
                    if (selector.endsWith('.cardScalable')) {
                        const caption = nativePage.locator('#native-motion-card .cardText');
                        assert.equal(await caption.evaluate(node => getComputedStyle(node).transitionDuration), '0s',
                            'the native desktop card label also stops transitioning, ' + order);
                    }
                    const proof = await control.evaluate(node => {
                        const rules = [...document.getElementById('native-motion-theme').sheet.cssRules]
                            .filter(rule => rule.conditionText === '(prefers-reduced-motion: reduce)')
                            .flatMap(rule => [...rule.cssRules]);
                        const results = {};
                        for (const property of ['transition', 'transform']) {
                            const rule = rules.find(rule => rule.selectorText && node.matches(rule.selectorText) && rule.style.getPropertyValue(property));
                            if (!rule) throw Error('Native reduced-motion declaration is missing: ' + property);
                            const style = rule.style, value = style.getPropertyValue(property), priority = style.getPropertyPriority(property);
                            const read = () => ({ transform: getComputedStyle(node).transform,
                                duration: getComputedStyle(node).transitionDuration, running: node.getAnimations().filter(animation => animation.playState === 'running').length });
                            const active = read();
                            style.removeProperty(property);
                            let omitted;
                            try { omitted = read(); } finally { style.setProperty(property, value, priority); }
                            results[property] = { priority, active, omitted, restored: read() };
                        }
                        return results;
                    });
                    for (const [property, result] of Object.entries(proof)) {
                        assert.equal(result.priority, '', property + ' uses normal priority, ' + selector + ', ' + order);
                        assert.deepEqual(result.active, { transform: 'none', duration: '0s', running: 0 }, selector + ' stops native hover motion, ' + order);
                        assert.deepEqual(result.restored, result.active, property + ' restoration repairs reduced motion, ' + selector + ', ' + order);
                    }
                    assert(proof.transition.omitted.duration.split(',').some(value => Number.parseFloat(value) > 0),
                        'omitting the actual transition declaration restores native timing, ' + selector + ', ' + order);
                    assert.notEqual(proof.transform.omitted.transform, 'none',
                        'omitting the actual transform declaration restores native scale, ' + selector + ', ' + order);
                    await nativePage.emulateMedia({ reducedMotion: 'no-preference' });
                    await control.evaluate(async node => { await Promise.all(node.getAnimations().map(animation => animation.finished)); });
                    assert.deepEqual(await control.evaluate(node => ({ transform: getComputedStyle(node).transform,
                        duration: getComputedStyle(node).transitionDuration })),
                    { transform: normal.transform, duration: normal.duration }, selector + ' restores the original normal profile, ' + order);
                }
            } finally { await nativePage.close(); }
        }
        const playSelector = '#native-card .cardOverlayFab-primary';
        const play = page.locator(playSelector);
        const playState = () => play.evaluate(node => ({
            hovered: node.closest('.card').querySelector('.cardOverlayFab-primary:hover') === node,
            transform: getComputedStyle(node).transform,
            running: node.getAnimations().filter(animation => animation.playState === 'running').length
        }));
        const assertReducedPlay = state => {
            assert(state.hovered, 'the pointer reaches the native Play button');
            assert.equal(state.transform, 'none', 'reduced motion must suppress the native Play hover scale');
            assert.equal(state.running, 0, 'the native Play button has no running reduced-motion animation');
        };
        assert.equal((await playState()).transform, 'none', 'the native Play button has no resting transform');
        await page.locator('#native-card .card').hover();
        await play.hover();
        await page.waitForFunction(selector => {
            const node = document.querySelector(selector + ':hover');
            return node && new DOMMatrixReadOnly(getComputedStyle(node).transform).a > 1;
        }, playSelector, {timeout: 2000});
        await page.emulateMedia({reducedMotion: 'reduce'});
        await page.locator('#button').hover();
        await page.evaluate(() => {
            const dynamic = document.createElement('div');
            dynamic.className = 'mqh-hero is-loading';
            dynamic.id = 'dynamic';
            document.querySelector('.mqh-root').append(dynamic);
        });
        await page.waitForTimeout(100);
        const reduced = await running();
        assert(reduced.some(a => a.id === 'native') && reduced.some(a => a.id === 'native-library'), 'native control animations remain running');
        assert(!reduced.some(a => a.owned), `Velvetfin motion still running: ${JSON.stringify(reduced)}`);
        assert.deepEqual(await motionValues(), {
            drift: 0.00001, dot: 0.00001, staggerDuration: 0.00001, staggerDelay: 0, caret: 0, switch: 0
        }, 'normal specificity and inline carousel variables cannot bypass reduced motion');
        await page.bringToFront();
        await page.mouse.move(0, 0);
        await page.locator('#customize-hover').hover();
        await page.waitForFunction(() => document.getElementById('customize-hover').matches('.mqx-hbtn:hover'), null, { timeout: 2000 });
        const hover = await page.locator('#customize-hover').evaluate(node => ({
            hovered: node.matches('.mqx-hbtn:hover'),
            duration: getComputedStyle(node).transitionDuration,
            running: node.getAnimations().filter(animation => animation.playState === 'running').length
        }));
        assert.deepEqual(hover, { hovered: true, duration: '0s', running: 0 }, 'the visible Customize hover remains immediate');
        const motionControls = await home.evaluate(style => {
            const rules = [...style.sheet.cssRules];
            const reducedRules = rules.filter(rule => rule.conditionText === '(prefers-reduced-motion: reduce)')
                .flatMap(rule => [...rule.cssRules]);
            const override = reducedRules.find(rule => rule.style?.getPropertyValue('animation-iteration-count')).style;
            const properties = ['animation-delay', 'animation-duration', 'scroll-behavior', 'transition'];
            const priorities = Object.fromEntries(properties.map(name => [name, override.getPropertyPriority(name)]));
            const tokens = reducedRules.find(rule => rule.style?.getPropertyValue('--mq-motion-duration'))?.style;
            if (!tokens) return { priorities };
            const cases = [
                ['--mq-motion-duration', 'slide-image', 'animationDuration'],
                ['--mq-motion-delay', 'stagger-5', 'animationDelay'],
                ['--mq-motion-transition', 'customize-caret', 'transitionDuration']
            ];
            const controls = cases.map(([name, id, property]) => {
                const node = document.getElementById(id);
                const readValue = () => Number.parseFloat(getComputedStyle(node)[property]);
                const active = readValue();
                const value = tokens.removeProperty(name);
                let omitted, running;
                try {
                    omitted = readValue();
                    if (name === '--mq-motion-transition') {
                        node.closest('.mqx-sec-head').setAttribute('aria-expanded', 'true');
                        getComputedStyle(node).transform;
                        running = node.getAnimations().filter(animation => animation.playState === 'running').length;
                    }
                } finally {
                    tokens.setProperty(name, value);
                    if (name === '--mq-motion-transition') {
                        node.closest('.mqx-sec-head').setAttribute('aria-expanded', 'false');
                    }
                }
                return { name, active, omitted, restored: readValue(), ...(running === undefined ? {} : { running }) };
            });
            return { priorities, controls };
        });
        assert.deepEqual(motionControls.priorities, {
            'animation-delay': '', 'animation-duration': '', 'scroll-behavior': '', transition: ''
        }, 'all owned motion overrides use normal priority');
        assert.deepEqual(motionControls.controls, [
            { name: '--mq-motion-duration', active: 0.00001, omitted: 19, restored: 0.00001 },
            { name: '--mq-motion-delay', active: 0, omitted: 0.3, restored: 0 },
            { name: '--mq-motion-transition', active: 0, omitted: 0.25, restored: 0, running: 1 }
        ], 'omitting each token reproduces its real motion, and restoration recovers the reduced cascade');
        const entered = await page.evaluate(() => new Promise((resolve, reject) => {
            const node = document.createElement('div');
            node.className = 'mqh-pop';
            const timer = setTimeout(() => {
                node.remove();
                reject(Error('reduced preview did not finish entering'));
            }, 1000);
            node.addEventListener('animationend', event => {
                clearTimeout(timer);
                node.remove();
                resolve(event.animationName);
            }, { once: true });
            document.body.append(node);
        }));
        assert.equal(entered, 'mqh-pop-in', 'reduced entry still delivers the animation event used by preview lifecycle');
        const shimmer = await home.evaluate(style => {
            const property = 'animation-iteration-count';
            const rule = [...style.sheet.cssRules].filter(rule => rule.conditionText === '(prefers-reduced-motion: reduce)')
                .flatMap(rule => [...rule.cssRules]).find(rule => rule.style?.getPropertyValue(property))?.style;
            if (!rule?.getPropertyValue(property)) throw new Error('reduced-motion iteration rule is missing');
            const read = () => ['hero', 'skeleton', 'native', 'native-library'].map(id => {
                const style = getComputedStyle(document.getElementById(id), id === 'skeleton' ? '::before' : null);
                return [style.animationName, style.animationIterationCount];
            });
            const priority = rule.getPropertyPriority(property), active = read(), value = rule.removeProperty(property);
            let omitted;
            try { omitted = read(); } finally { rule.setProperty(property, value, priority); }
            return { priority, active, omitted, restored: read() };
        });
        assert.equal(shimmer.priority, '', 'the Home reduced-motion shimmer count uses normal priority');
        const native = [['control', 'infinite'], ['control', 'infinite']];
        assert.deepEqual(shimmer.active, [['mqh-shimmer', '1'], ['mqh-skeleton-slide', '1'], ...native]);
        assert.deepEqual(shimmer.omitted, [['mqh-shimmer', 'infinite'], ['mqh-skeleton-slide', 'infinite'], ...native]);
        assert.deepEqual(shimmer.restored, shimmer.active);
        assert.equal(await page.locator('#button').evaluate(el => getComputedStyle(el).transform), 'none');
        await page.locator('#title').hover();
        assert.equal(await page.locator('#chevron').evaluate(el => getComputedStyle(el).transform), 'none');
        for (const selector of ['#arrow svg', '#row svg']) {
            assert.equal(await page.locator(selector).evaluate(el => getComputedStyle(el).transitionProperty), 'none');
        }
        assert.equal(await page.locator('#preview').evaluate(el => getComputedStyle(el).scrollBehavior), 'auto');
        await play.hover();
        assertReducedPlay(await playState());
        // Keep every other rule in place and remove only the Play override.
        const removed = await theme.evaluate(style => {
            const selector = '.layout-desktop .cardOverlayFab-primary:hover';
            const rule = [...style.sheet.cssRules].filter(rule => rule.conditionText === '(prefers-reduced-motion: reduce)')
                .flatMap(rule => [...rule.cssRules]).find(rule => rule.style?.getPropertyValue('transform') &&
                    rule.selectorText?.endsWith(', ' + selector + ')'));
            if (!rule) return false;
            rule.selectorText = rule.selectorText.replace(', ' + selector + ')', ')');
            return true;
        });
        assert(removed, 'the native Play reduced-motion override exists');
        const broken = await playState();
        assert.throws(() => assertReducedPlay(broken), /reduced motion must suppress the native Play hover scale/);
        await page.emulateMedia({reducedMotion: 'no-preference'});
        await page.waitForTimeout(50);
        assert.deepEqual(await motionValues(), normalValues, 'switching back restores every original motion value');
        assert((await running()).some(a => a.id === 'dynamic'), 'restoring normal motion starts the dynamically inserted shimmer');
        const imageFixture = new Map([
            ['/image.html', { contentType: 'text/html', body: '<!doctype html><html><head>' +
                '<link rel="stylesheet" href="image-loader.css"><link rel="stylesheet" href="home.css">' +
                '<link rel="stylesheet" href="theme-core.css"><link rel="stylesheet" href="details.css">' +
                '</head><body><p id="testResult">Running</p></body></html>' }],
            ['/image-loader.css', { contentType: 'text/css', body: fs.readFileSync(path.join(root, 'tools/fixtures/jellyfin/image-loader.css')) }],
            ['/home.css', { contentType: 'text/css', body: fs.readFileSync(path.join(assets, 'home.css')) }],
            ['/theme-core.css', { contentType: 'text/css', body: fs.readFileSync(path.join(assets, 'theme-core.css')) }],
            ['/details.css', { contentType: 'text/css', body: fs.readFileSync(path.join(assets, 'details.css')) }],
            ['/backdrop.svg', { contentType: 'image/svg+xml', body: fs.readFileSync(path.join(root, 'tools/browser/backdrop.svg')) }]
        ]);
        for (const reducedMotion of ['no-preference', 'reduce']) {
            const imagePage = await browser.newPage({ reducedMotion });
            const lateTheme = reducedMotion === 'no-preference';
            const artwork = Promise.withResolvers();
            if (!lateTheme) artwork.resolve();
            try {
                await imagePage.route('**/*', async route => {
                    const url = new URL(route.request().url());
                    const fixture = url.origin === 'http://127.0.0.1' && imageFixture.get(url.pathname);
                    if (!fixture) return route.abort();
                    if (url.pathname === '/backdrop.svg') await artwork.promise;
                    if (lateTheme && url.pathname === '/image.html') {
                        return route.fulfill({ ...fixture, body: fixture.body.replace('href="theme-core.css"', 'href="theme-core.css" disabled') });
                    }
                    return route.fulfill(fixture);
                });
                await imagePage.goto('http://127.0.0.1/image.html');
                await imagePage.addScriptTag({ content: browserBundle() });
                const themeLink = 'link[href="theme-core.css"]';
                if (lateTheme) {
                    assert.equal(await imagePage.locator(themeLink).evaluate(link => link.sheet === null), true,
                        'the disabled theme is unavailable when the image fixture starts');
                }
                await imagePage.addScriptTag({ path: path.join(root, 'tools/browser/image-setup.js') });
                if (lateTheme) {
                    await imagePage.locator(themeLink).evaluate(link => { link.disabled = false; });
                    await imagePage.waitForFunction(selector => !!document.querySelector(selector)?.sheet, themeLink);
                    artwork.resolve();
                }
                await imagePage.waitForFunction(() => /^(PASS|FAIL):/.test(document.getElementById('testResult').textContent));
                const status = await imagePage.locator('#testResult').textContent();
                assert(status.startsWith('PASS:'), engine + ' ' + reducedMotion + ': ' + status);
                console.log(engine + ' ' + reducedMotion + ': ' + status);
            } finally {
                artwork.resolve();
                await imagePage.close();
            }
        }
        console.log(`C-05 reduced-motion browser fixture passed (${engine}); removing the native Play override reproduces hover scale`);
    } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
