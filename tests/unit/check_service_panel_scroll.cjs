'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

function makeGroups(f) {
    return [
        { key: 'netflix', name: 'Netflix', shows: [f.movies[0], f.series[0]], count: 2 },
        { key: 'hulu', name: 'Hulu', shows: [f.movies[1], f.series[1]], count: 2 },
    ];
}

function mountServices(f, style) {
    const groups = makeGroups(f);
    const placeholder = f.document.createElement('div');
    const host = f.document.createElement('div');
    host.className = 'mqh-root';
    host.append(placeholder);
    f.document.body.append(host);
    f.Services.render(placeholder, groups, style);
    const section = host.querySelector('.mqh-services--' + style);
    const panel = section.querySelector('.mqh-svc-panel');
    const controls = [...section.querySelectorAll(style === 'tiles' ? '.mqh-svc-tile' : '.mqh-chip')];
    return { host, section, panel, controls };
}

function spyScrollIntoView(panel) {
    const calls = [];
    panel.scrollIntoView = options => {
        calls.push({ behavior: options?.behavior, block: options?.block, inline: options?.inline });
    };
    return calls;
}

test('VF-U22 tile expansion schedules rAF scrollIntoView, skips on collapse or disconnect, and respects reduced motion', async t => {
    const f = await runtime(t, { home: false });
    const { panel, controls } = mountServices(f, 'tiles');
    const calls = spyScrollIntoView(panel);

    // 1. Tile click defers scrollIntoView to next animation frame with nearest alignment.
    controls[0].click();
    assert.equal(panel.hidden, false);
    assert.deepEqual(calls, [], 'must not call scrollIntoView synchronously before layout settles');
    await f.flush();
    assert.deepEqual(calls, [{ behavior: 'smooth', block: 'nearest', inline: 'nearest' }]);

    // 2. Immediate collapse before rAF fires cancels pending reveal.
    calls.length = 0;
    await f.advance(700);
    await f.flush();
    controls[0].click();
    await f.flush();
    assert.equal(panel.hidden, true);
    assert.deepEqual(calls, [], 'collapsing open tile must never scroll');

    await f.advance(700);
    await f.flush();
    controls[0].click();
    controls[0].click();
    await f.flush();
    assert.equal(panel.hidden, true);
    assert.deepEqual(calls, [], 'cancelling before rAF prevents late scroll');

    // 3. Close button never scrolls.
    await f.advance(700);
    await f.flush();
    controls[1].click();
    await f.flush();
    assert.equal(calls.length, 1);
    calls.length = 0;
    panel.querySelector('.mqh-svc-close').click();
    await f.flush();
    assert.equal(panel.hidden, true);
    assert.deepEqual(calls, []);

    // 4. Prefs.values.motion === 'off' uses behavior: 'auto'.
    await f.advance(700);
    await f.flush();
    f.Prefs.values.motion = 'off';
    controls[0].click();
    await f.flush();
    assert.deepEqual(calls, [{ behavior: 'auto', block: 'nearest', inline: 'nearest' }]);

    // 5. OS prefers-reduced-motion: reduce uses behavior: 'auto'.
    calls.length = 0;
    f.Prefs.values.motion = 'on';
    f.media.get('(prefers-reduced-motion: reduce)').set(true);
    controls[1].click();
    await f.flush();
    assert.deepEqual(calls, [{ behavior: 'auto', block: 'nearest', inline: 'nearest' }]);

    // 6. Switching tiles before rAF cancels the previous frame and scrolls once; disconnecting cancels scroll.
    calls.length = 0;
    controls[0].click();
    controls[1].click();
    await f.flush();
    assert.equal(calls.length, 1);

    calls.length = 0;
    controls[0].click();
    panel.remove();
    await f.flush();
    assert.deepEqual(calls, []);
});

test('VF-U22 bar mode skips auto-scroll on initial mount and scrolls interactive chip clicks on next frame', async t => {
    const f = await runtime(t, { home: false });
    const origScrollIntoView = f.w.HTMLElement.prototype.scrollIntoView;
    const protoCalls = [];
    f.w.HTMLElement.prototype.scrollIntoView = function (options) {
        if (this.classList?.contains('mqh-svc-panel')) {
            protoCalls.push({ behavior: options?.behavior, block: options?.block, inline: options?.inline });
        }
    };
    t.after(() => { f.w.HTMLElement.prototype.scrollIntoView = origScrollIntoView; });

    const { panel, controls } = mountServices(f, 'bar');
    await f.flush();
    assert.equal(panel.hidden, false);
    assert.deepEqual(protoCalls, [], 'initial bar tab must not jump scroll position on load');

    controls[1].click();
    assert.deepEqual(protoCalls, []);
    await f.flush();
    assert.deepEqual(protoCalls, [{ behavior: 'smooth', block: 'nearest', inline: 'nearest' }]);
});

test('VF-U22 queued tile selection during pending history Back schedules scrollIntoView once resumed', async t => {
    const f = await runtime(t, { home: true, config: { rows: [] } });
    const groups = makeGroups(f);
    const placeholder = f.document.createElement('div');
    f.Home.root.append(placeholder);
    f.Services.render(placeholder, groups, 'tiles');

    const section = f.Home.root.querySelector('.mqh-services--tiles:last-child');
    const panel = section.querySelector('.mqh-svc-panel');
    const tiles = [...section.querySelectorAll('.mqh-svc-tile')];
    const calls = spyScrollIntoView(panel);

    tiles[0].click();
    await f.flush();
    assert.deepEqual(calls, [{ behavior: 'smooth', block: 'nearest', inline: 'nearest' }]);

    calls.length = 0;
    f.w.history.back = () => {};
    tiles[0].click();
    assert.equal(panel.hidden, true);
    tiles[1].click();
    await f.flush();
    assert.equal(panel.hidden, true);
    assert.deepEqual(calls, []);

    f.w.history.replaceState({ external: 'home' }, '', '#/home');
    f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
    await f.flush();
    assert.equal(panel.hidden, false);
    assert.deepEqual(calls, [{ behavior: 'smooth', block: 'nearest', inline: 'nearest' }]);
});

test('VF-U22 home.css declares scroll-margin-block on .mqh-svc-panel so scrollIntoView stays below header', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css'), 'utf8');
    const normalized = css.replace(/\s+/g, '');
    assert(normalized.includes('.mqh-svc-panel{--n:6.5;margin-block-start:.4rem;scroll-margin-block:calc(var(--mqh-top,56px)+12px)24px}') ||
        normalized.includes('.mqh-svc-panel{--n:6.5;margin-block-start:0.4rem;scroll-margin-block:calc(var(--mqh-top,56px)+12px)24px}'),
    'Assets/home.css must set scroll-margin-block on .mqh-svc-panel');
});

test('U-27 tile panel collapses smoothly on close, cleans up on transitionend or 360ms fallback, and cancels on switch or reduced motion', async t => {
    const f = await runtime(t, { home: false, autoIntersect: false });
    const { section, panel, controls } = mountServices(f, 'tiles');
    spyScrollIntoView(panel);
    panel.getBoundingClientRect = () => ({ height: 320 });

    const transitionEvent = (propertyName) => {
        const ev = new f.w.Event('transitionend', { bubbles: true });
        Object.defineProperty(ev, 'propertyName', { value: propertyName });
        return ev;
    };

    // 1. Closing active tile enters collapse transition without immediate display:none jolt,
    //    ignores unrelated child/property transitionend events, and finishes cleanly on block-size.
    controls[0].click();
    await f.flush();
    assert.equal(panel.hidden, false);
    const firstImgs = [...panel.querySelectorAll('img[data-mqh-src]')];
    assert(firstImgs.length > 0);
    await f.advance(700);
    await f.flush();

    controls[0].click();
    assert.equal(controls[0].getAttribute('aria-expanded'), 'false');
    assert.equal(panel.hidden, false, 'collapsing tile keeps panel connected while block-size transitions to 0');
    assert.equal(panel.classList.contains('is-leaving'), true);
    assert.equal(panel.classList.contains('is-entering'), false);
    assert.equal(panel.getAttribute('aria-hidden'), 'true');
    assert.equal(panel.hasAttribute('inert'), true);
    assert.equal(panel.style.blockSize, '0px');
    assert(firstImgs.every(img => !f.CardImages.pending.has(img)), 'queued images release synchronously on dismiss');

    panel.firstElementChild.dispatchEvent(transitionEvent('block-size'));
    assert.equal(panel.hidden, false, 'child transitionend cannot hide panel early');
    panel.dispatchEvent(transitionEvent('opacity'));
    assert.equal(panel.hidden, false, 'opacity transitionend cannot hide panel before block-size finishes');

    panel.dispatchEvent(transitionEvent('block-size'));
    assert.equal(panel.hidden, true);
    assert.equal(panel.textContent, '');
    assert.equal(panel.classList.contains('is-leaving'), false);
    assert.equal(panel.style.blockSize, '');
    assert.equal(panel.getAttribute('aria-hidden'), null);
    assert.equal(panel.hasAttribute('inert'), false);

    // 2. Close button finishes on height transitionend too, and 360ms timer cleans up if transitionend never fires.
    await f.advance(700);
    await f.flush();
    controls[1].click();
    await f.flush();
    await f.advance(700);
    await f.flush();
    panel.querySelector('.mqh-svc-close').click();
    assert.equal(panel.hidden, false);
    assert.equal(panel.classList.contains('is-leaving'), true);
    panel.dispatchEvent(transitionEvent('height'));
    assert.equal(panel.hidden, true);
    assert.equal(panel.textContent, '');

    await f.advance(700);
    await f.flush();
    controls[0].click();
    await f.flush();
    await f.advance(700);
    await f.flush();
    controls[0].click();
    assert.equal(panel.hidden, false);
    assert.equal(panel.classList.contains('is-leaving'), true);
    await f.advance(359);
    assert.equal(panel.hidden, false, 'fallback waits full 360ms');
    await f.advance(2);
    assert.equal(panel.hidden, true, '360ms fallback finishes hiding panel when transitionend is absent');
    assert.equal(panel.classList.contains('is-leaving'), false);
    assert.equal(panel.style.blockSize, '');

    // 3. Clicking another tile mid-collapse (both after popstate settles and while history Back is still settling)
    //    cancels the exit cleanly and renders the new service without waiting for the 360ms collapse timer.
    await f.advance(700);
    await f.flush();
    f.w.history.replaceState({ external: 'home' }, '', '#/home');
    controls[0].click();
    await f.flush();
    await f.advance(700);
    await f.flush();
    controls[0].click();
    f.w.history.replaceState({ external: 'home' }, '', '#/home');
    f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
    await f.advance(50);
    assert.equal(panel.classList.contains('is-leaving'), true, 'still collapsing mid-transition after 50ms');
    controls[1].click();
    assert.equal(panel.hidden, false);
    assert.equal(panel.classList.contains('is-leaving'), false);
    assert.equal(panel.style.blockSize, '');
    assert.equal(panel.getAttribute('aria-hidden'), null);
    assert.equal(panel.hasAttribute('inert'), false);
    assert.equal(controls[1].getAttribute('aria-expanded'), 'true');
    assert.equal(panel.querySelector('.mqh-svc-panel-head strong').textContent, 'Hulu');

    await f.advance(700);
    await f.flush();
    const realBack = f.w.history.back;
    f.w.history.back = () => {};
    controls[1].click();
    assert.equal(panel.classList.contains('is-leaving'), true);
    controls[0].click();
    f.w.history.replaceState({ external: 'home' }, '', '#/home');
    f.w.dispatchEvent(new f.w.PopStateEvent('popstate'));
    await f.flush();
    f.w.history.back = realBack;
    assert.equal(panel.hidden, false);
    assert.equal(panel.classList.contains('is-leaving'), false);
    assert.equal(controls[0].getAttribute('aria-expanded'), 'true');
    assert.equal(panel.querySelector('.mqh-svc-panel-head strong').textContent, 'Netflix');

    // 4. Motion off, OS prefers-reduced-motion, See all, and _mqServiceDismiss collapse synchronously without .is-leaving.
    f.Prefs.values.motion = 'off';
    controls[0].click();
    assert.equal(panel.hidden, true);
    assert.equal(panel.classList.contains('is-leaving'), false);

    await f.advance(700);
    await f.flush();
    f.Prefs.values.motion = 'on';
    f.media.get('(prefers-reduced-motion: reduce)').set(true);
    controls[0].click();
    await f.flush();
    await f.advance(700);
    await f.flush();
    controls[0].click();
    assert.equal(panel.hidden, true);
    assert.equal(panel.classList.contains('is-leaving'), false);
    f.media.get('(prefers-reduced-motion: reduce)').set(false);

    await f.advance(700);
    await f.flush();
    controls[0].click();
    await f.flush();
    await f.advance(700);
    await f.flush();
    panel.querySelector('.mqh-svc-all').click();
    assert.equal(panel.hidden, true, 'See all dismisses panel immediately');
    assert.equal(panel.classList.contains('is-leaving'), false);

    await f.advance(700);
    await f.flush();
    controls[1].click();
    await f.flush();
    await f.advance(700);
    await f.flush();
    section._mqServiceDismiss();
    assert.equal(panel.hidden, true, 'section teardown dismisses panel immediately');
    assert.equal(panel.classList.contains('is-leaving'), false);
});

test('U-27 Assets/home.css declares .mqh-svc-panel.is-leaving collapse styles', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css'), 'utf8');
    const normalized = css.replace(/\s+/g, '');
    const leavingRule = normalized.split('.mqh-svc-panel.is-leaving{')[1]?.split('}')[0] || '';
    for (const decl of [
        'margin-block-start:0',
        'opacity:0',
        'overflow:hidden',
        'pointer-events:none',
        'var(--mq-motion-transition'
    ]) {
        assert(leavingRule.includes(decl), `.mqh-svc-panel.is-leaving must declare ${decl}`);
    }
});
