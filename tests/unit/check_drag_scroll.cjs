'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

function stubOverflow(node, clientWidth, scrollWidth, scrollLeft = 0) {
    let pos = scrollLeft;
    Object.defineProperty(node, 'clientWidth', { configurable: true, get: () => clientWidth });
    Object.defineProperty(node, 'scrollWidth', { configurable: true, get: () => scrollWidth });
    Object.defineProperty(node, 'scrollLeft', {
        configurable: true,
        get: () => pos,
        set: next => { pos = Number(next) || 0; }
    });
    return {
        get scrollLeft() { return pos; }
    };
}

test('U-32 Home row tracks drag-scroll cleanly, keep arrows & previews working, and release listeners on teardown', async t => {
    const f = await runtime(t, { home: true, clock: true });
    const host = f.document.createElement('div');
    host.className = 'mqh-root';
    const slot = f.document.createElement('div');
    host.append(slot);
    f.document.body.append(host);

    const row = f.fillRow(slot, 'latestMovies', 'poster', 'Latest Movies', f.movies.slice(0, 6), { browse: 'latestMovies' });
    assert(row, 'Home row mounts');
    const track = row.querySelector('.mqh-track');
    const prev = row.querySelector('.mqh-arrow--prev');
    const next = row.querySelector('.mqh-arrow--next');
    assert(prev && next, 'Home row retains arrow controls for TV/keyboard navigation');

    stubOverflow(track, 400, 1200, 0);
    row._queueSync();
    await f.flush();

    assert.equal(track.classList.contains('mq-rail-scrollable'), true, 'overflowing Home track is marked scrollable');
    assert.equal(prev.hidden, true);
    assert.equal(next.hidden, false);

    // Arrow navigation continues to work alongside drag scrolling.
    next.click();
    assert(track.scrollLeft > 0, 'clicking next arrow still scrolls track');
    track.scrollLeft = 0;

    let rowClicks = 0;
    const bubbleEvents = [];
    const onRowClick = () => { rowClicks += 1; };
    const onBubble = e => bubbleEvents.push(e.type);
    row.addEventListener('click', onRowClick);
    host.addEventListener('pointerdown', onBubble);
    host.addEventListener('touchstart', onBubble);
    t.after(() => {
        row.removeEventListener('click', onRowClick);
        host.removeEventListener('pointerdown', onBubble);
        host.removeEventListener('touchstart', onBubble);
    });

    const hit = track.querySelector('.mqh-card .mqh-hit');
    assert(hit, 'card hit link exists');

    // 1. Sub-threshold movement (< 6px) preserves normal single-click navigation.
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 196 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 196 }));
    const singleClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    hit.dispatchEvent(singleClick);
    assert.equal(track.classList.contains('is-dragging'), false);
    assert.equal(track.scrollLeft, 0);
    assert.equal(singleClick.defaultPrevented, false);
    assert.equal(rowClicks, 1);

    // 2. Primary drag (>= 6px) scrolls horizontally, cancels trailing click, and allows subsequent clicks.
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 295 }));
    assert.equal(track.classList.contains('is-dragging'), false);
    const dragMove = new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 210 });
    f.w.dispatchEvent(dragMove);
    assert.equal(dragMove.defaultPrevented, true);
    assert.equal(track.classList.contains('is-dragging'), true);
    assert.equal(track.scrollLeft, 90);
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 210 }));
    assert.equal(track.classList.contains('is-dragging'), false);

    const suppressedClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    hit.dispatchEvent(suppressedClick);
    assert.equal(suppressedClick.defaultPrevented, true, 'post-drag synthetic click is suppressed');
    assert.equal(rowClicks, 1);

    const followUpClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    hit.dispatchEvent(followUpClick);
    assert.equal(followUpClick.defaultPrevented, false);
    assert.equal(rowClicks, 2);

    // 3. Releasing outside container clears suppression on next macrotask turn.
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 260 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 200 }));
    assert.equal(track.scrollLeft, 150);
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 200 }));
    await f.advance(1);
    const afterOutside = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    hit.dispatchEvent(afterOutside);
    assert.equal(afterOutside.defaultPrevented, false);
    assert.equal(rowClicks, 3);

    // 4. pointerdown & touchstart still bubble to Home root so preview hover/touch handlers work.
    track.dispatchEvent(new f.w.Event('pointerdown', { bubbles: true }));
    track.dispatchEvent(new f.w.Event('touchstart', { bubbles: true }));
    assert.deepEqual(bubbleEvents, ['pointerdown', 'touchstart']);
    await f.advance(700); // expire touch-compatibility window before mouse tests

    // 5. Right-click, dragstart, blur, and teardown behave safely.
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 2, clientX: 200 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 100 }));
    assert.equal(track.scrollLeft, 150);
    assert.equal(track.classList.contains('is-dragging'), false);

    const ghostDrag = new f.w.Event('dragstart', { bubbles: true, cancelable: true });
    hit.dispatchEvent(ghostDrag);
    assert.equal(ghostDrag.defaultPrevented, true);

    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 220 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 180 }));
    assert.equal(track.classList.contains('is-dragging'), true);
    assert.equal(track.scrollLeft, 190);
    f.w.dispatchEvent(new f.w.Event('blur'));
    assert.equal(track.classList.contains('is-dragging'), false);

    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 220 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 170 }));
    assert.equal(track.classList.contains('is-dragging'), true);
    assert.equal(track.scrollLeft, 240);
    f.fillRow(row, 'latestMovies', 'poster', 'Latest Movies', []);
    assert.equal(track.classList.contains('is-dragging'), false);
    assert.equal(track.classList.contains('mq-rail-scrollable'), false);
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 40 }));
    assert.equal(track.scrollLeft, 240);
});

test('U-32 Streaming Services tiles, expanded panel track, and bar chips support click-and-drag scrolling', async t => {
    const f = await runtime(t, { home: false, clock: true });
    const groups = [
        { key: 'netflix', name: 'Netflix', shows: [f.movies[0], f.series[0]], count: 2 },
        { key: 'hulu', name: 'Hulu', shows: [f.movies[1], f.series[1]], count: 2 },
    ];

    // 1. Tiles + expanded panel tracks.
    const tilesHost = f.document.createElement('div');
    tilesHost.className = 'mqh-root';
    const tilesSlot = f.document.createElement('div');
    tilesHost.append(tilesSlot);
    f.document.body.append(tilesHost);
    f.Services.render(tilesSlot, groups, 'tiles');

    const tilesSection = tilesHost.querySelector('.mqh-services--tiles');
    const tilesTrack = tilesSection.querySelector('.mqh-track.mqh-svc-tiles');
    const firstTile = tilesTrack.querySelector('.mqh-svc-tile');
    const panel = tilesSection.querySelector('.mqh-svc-panel');
    stubOverflow(tilesTrack, 400, 1000, 0);
    f.w.dispatchEvent(new f.w.Event('resize'));
    tilesTrack.dispatchEvent(new f.w.Event('scroll'));

    firstTile.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 220 }));
    assert.equal(tilesTrack.scrollLeft, 80);
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 220 }));
    const draggedTileClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    firstTile.dispatchEvent(draggedTileClick);
    assert.equal(draggedTileClick.defaultPrevented, true, 'dragging tile strip must not toggle service panel');
    assert.equal(panel.hidden, true);

    firstTile.click();
    assert.equal(panel.hidden, false, 'single click on tile still expands service panel');
    const panelTrack = panel.querySelector('.mqh-track');
    assert(panelTrack);
    stubOverflow(panelTrack, 400, 1200, 0);
    const panelCard = panelTrack.querySelector('.mqh-card .mqh-hit');
    panelCard.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 240 }));
    assert.equal(panelTrack.scrollLeft, 60);
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 240 }));
    const draggedPanelClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    panelCard.dispatchEvent(draggedPanelClick);
    assert.equal(draggedPanelClick.defaultPrevented, true);

    f.Services.render(tilesSection, [], 'off');
    assert.equal(tilesTrack.classList.contains('mq-rail-scrollable'), false);

    // 2. Bar chips strip with ResizeObserver sync & dismiss cleanup.
    let barObserved = 0;
    let barDisconnected = 0;
    const roCallbacks = [];
    const origRo = f.w.ResizeObserver;
    f.w.ResizeObserver = class {
        constructor(cb) { roCallbacks.push(cb); }
        observe() { barObserved += 1; }
        disconnect() { barDisconnected += 1; }
    };
    const triggerRo = () => roCallbacks.forEach(cb => cb([{ contentRect: { width: 300 } }]));
    t.after(() => { f.w.ResizeObserver = origRo; });

    const barHost = f.document.createElement('div');
    barHost.className = 'mqh-root';
    const barSlot = f.document.createElement('div');
    barHost.append(barSlot);
    f.document.body.append(barHost);
    f.Services.render(barSlot, groups, 'bar');

    const barSection = barHost.querySelector('.mqh-services--bar');
    const bar = barSection.querySelector('.mqh-svc-bar');
    const chips = bar.querySelectorAll('.mqh-chip');
    assert(chips.length === 2);
    assert(barObserved >= 1, 'service bar observes resize when ResizeObserver exists');

    stubOverflow(bar, 300, 900, 0);
    triggerRo();
    assert.equal(bar.classList.contains('mq-rail-scrollable'), true, 'overflowing service bar is marked scrollable');

    chips[1].dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 260 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 190 }));
    assert.equal(bar.scrollLeft, 70);
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 190 }));
    const draggedChipClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    chips[1].dispatchEvent(draggedChipClick);
    assert.equal(draggedChipClick.defaultPrevented, true, 'dragging bar must suppress trailing chip switch');
    assert.equal(chips[0].getAttribute('aria-selected'), 'true');
    assert.equal(chips[1].getAttribute('aria-selected'), 'false');

    await f.advance(1);
    chips[1].click();
    assert.equal(chips[1].getAttribute('aria-selected'), 'true', 'single chip click switches active service');

    // Logo <img> load/error events inside the service bar re-sync scrollable state.
    const img = f.document.createElement('img');
    chips[0].append(img);
    stubOverflow(bar, 300, 280, 70);
    img.dispatchEvent(new f.w.Event('load'));
    assert.equal(bar.classList.contains('mq-rail-scrollable'), false, 'img load re-syncs bar overflow');
    stubOverflow(bar, 300, 900, 70);
    img.dispatchEvent(new f.w.Event('error'));
    assert.equal(bar.classList.contains('mq-rail-scrollable'), true, 'img error re-syncs bar overflow');

    barSection._mqServiceDismiss();
    assert.equal(barDisconnected >= 1, true, 'service bar ResizeObserver disconnects on dismiss');
    assert.equal(bar.classList.contains('mq-rail-scrollable'), false);
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 20 }));
    assert.equal(bar.scrollLeft, 70);
});

test('A-05 drag-scroll guards buttons===0, contextmenu, visibilitychange, selectstart, vertical axis, and touch-compat mousedown', async t => {
    const f = await runtime(t, { home: true, clock: true });
    const host = f.document.createElement('div');
    host.className = 'mqh-root';
    const slot = f.document.createElement('div');
    host.append(slot);
    f.document.body.append(host);
    const row = f.fillRow(slot, 'latestMovies', 'poster', 'Latest Movies', f.movies.slice(0, 6), { browse: 'latestMovies' });
    const track = row.querySelector('.mqh-track');
    const hit = track.querySelector('.mqh-card .mqh-hit');
    stubOverflow(track, 400, 1200, 0);
    row._queueSync();
    await f.flush();

    // 1. buttons === 0 terminates active drag immediately (no stuck .is-dragging).
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 100 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 240, clientY: 100 }));
    assert.equal(track.classList.contains('is-dragging'), true);
    const sel = new f.w.Event('selectstart', { bubbles: true, cancelable: true });
    f.document.dispatchEvent(sel);
    assert.equal(sel.defaultPrevented, true, 'selectstart is prevented during active drag');
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 0, clientX: 180, clientY: 100 }));
    assert.equal(track.classList.contains('is-dragging'), false, 'buttons===0 ends active drag');
    assert.equal(track.scrollLeft, 60);
    await f.advance(1);

    // 2. contextmenu and visibilitychange terminate active drags.
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 100 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 250, clientY: 100 }));
    assert.equal(track.classList.contains('is-dragging'), true);
    f.w.dispatchEvent(new f.w.Event('contextmenu'));
    assert.equal(track.classList.contains('is-dragging'), false, 'contextmenu ends active drag');
    await f.advance(1);

    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 100 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 250, clientY: 100 }));
    Object.defineProperty(f.document, 'hidden', { configurable: true, value: true });
    f.document.dispatchEvent(new f.w.Event('visibilitychange'));
    assert.equal(track.classList.contains('is-dragging'), false, 'visibilitychange (hidden) ends active drag');
    Object.defineProperty(f.document, 'hidden', { configurable: true, value: false });
    await f.advance(1);

    // 3. Vertical-dominant gesture cancels horizontal drag without suppressing click.
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200, clientY: 100 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 204, clientY: 120 }));
    assert.equal(track.classList.contains('is-dragging'), false);
    const clickAfterVert = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    hit.dispatchEvent(clickAfterVert);
    assert.equal(clickAfterVert.defaultPrevented, false);

    // 4. Touch followed by compatibility mousedown is ignored.
    track.dispatchEvent(new f.w.Event('touchstart', { bubbles: true }));
    hit.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300, clientY: 100 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 200, clientY: 100 }));
    assert.equal(track.classList.contains('is-dragging'), false);
});

test('U-32 Assets/home.css scopes grab cursors and scroll-snap-type: none to fine-pointer desktop without extra WebKit user-select', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css'), 'utf8');
    assert.equal((css.match(/-webkit-user-select/g) || []).length, 1, 'home.css retains only the single .mqh-hero -webkit-user-select declaration');

    const normalized = css.replace(/\s+|["']/g, '');
    const fineIdx = normalized.lastIndexOf('@media(hover:hover)and(pointer:fine){');
    assert(fineIdx !== -1, 'home.css has a trailing fine-pointer drag rule block');
    const fineBlock = normalized.slice(fineIdx);
    assert(fineBlock.includes('.mqh-track{scroll-snap-type:none}'), 'desktop disables scroll-snap-type during pointer drag');
    assert(
        fineBlock.includes('.mqh-track.mq-rail-scrollable,.mqh-svc-bar.mq-rail-scrollable{cursor:grab}'),
        'scrollable Home tracks and service bars show grab cursor'
    );
    assert(
        fineBlock.includes('.mqh-track.is-dragging,.mqh-svc-bar.is-dragging{cursor:grabbing;user-select:none}'),
        'dragging tracks and service bars set grabbing cursor and user-select: none'
    );
    assert(
        fineBlock.includes('.mqh-track.is-dragging*,.mqh-svc-bar.is-dragging*{cursor:grabbing;pointer-events:none}'),
        'dragging disables child pointer events and preserves grabbing cursor'
    );
});

test('A-06 arrow scroll, service panel switch, and live prefers-reduced-motion change honor html.mqh-still', async t => {
    let rmMatches = false;
    const rmListeners = [];
    const f = await runtime(t, {
        home: true,
        clock: true,
        beforeRun(w) {
            const origMM = w.matchMedia;
            w.matchMedia = query => {
                if (query === '(prefers-reduced-motion: reduce)') {
                    return {
                        get matches() { return rmMatches; },
                        media: query,
                        addEventListener(type, fn) { if (type === 'change') rmListeners.push(fn); },
                        removeEventListener() {}
                    };
                }
                return origMM.call(w, query);
            };
        }
    });

    // 1. Arrow scroll honors html.mqh-still even when OS prefers-reduced-motion is false.
    const host = f.document.createElement('div');
    host.className = 'mqh-root';
    const slot = f.document.createElement('div');
    host.append(slot);
    f.document.body.append(host);
    const row = f.fillRow(slot, 'latestMovies', 'poster', 'Latest Movies', f.movies.slice(0, 6), { browse: 'latestMovies' });
    const track = row.querySelector('.mqh-track');
    stubOverflow(track, 400, 1200, 0);
    const scrollCalls = [];
    track.scrollBy = opts => scrollCalls.push(opts);
    row._queueSync();
    await f.flush();

    const nextArrow = row.querySelector('.mqh-arrow--next');
    f.document.documentElement.classList.add('mqh-still');
    nextArrow.click();
    assert.equal(scrollCalls.at(-1)?.behavior, 'auto', 'arrow scroll uses auto behavior when html.mqh-still is active');
    f.document.documentElement.classList.remove('mqh-still');
    nextArrow.click();
    assert.equal(scrollCalls.at(-1)?.behavior, 'smooth', 'arrow scroll uses smooth behavior when motion is enabled');

    // 2. Service panel switch skips .is-entering when motion is reduced.
    f.Prefs.values.reduceMotion = 'on';
    f.Prefs.apply();
    const svcSlot = f.document.createElement('div');
    host.append(svcSlot);
    const groups = [
        { key: 'netflix', name: 'Netflix', shows: f.series.slice(0, 2) },
        { key: 'hbo', name: 'Max', shows: f.series.slice(0, 2) }
    ];
    f.Services.render(svcSlot, groups, 'bar');
    await f.flush();
    const barSection = host.querySelector('.mqh-services--bar');
    const chips = barSection.querySelectorAll('.mqh-chip');
    chips[1].click();
    const panelTrack = barSection.querySelector('.mqh-svc-panel .mqh-track');
    assert.equal(panelTrack.classList.contains('is-entering'), false, 'service panel switch skips .is-entering when motion is off');

    // 3. Live prefers-reduced-motion media query change re-applies html.mqh-still.
    f.Prefs.values.reduceMotion = 'off';
    f.Prefs.apply();
    assert.equal(f.document.documentElement.classList.contains('mqh-still'), false);
    rmMatches = true;
    for (const fn of rmListeners) fn({ matches: true });
    assert.equal(f.document.documentElement.classList.contains('mqh-still'), true, 'live OS reduced-motion toggle sets html.mqh-still');
    rmMatches = false;
    for (const fn of rmListeners) fn({ matches: false });
    assert.equal(f.document.documentElement.classList.contains('mqh-still'), false, 'clearing OS reduced-motion removes html.mqh-still');
});
