'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');
const { instrument } = require('../../tools/instrument.cjs');

test('U-21 pausing native video never mounts #mq-pause-overlay while preserving playback accessibility repairs', async t => {
    const f = await runtime(t, { home: false, preloadChunks: true });

    const page = f.el('div', { id: 'videoOsdPage', class: 'page' },
        f.el('div', { class: 'osdHeader' }, f.el('div', { class: 'osdTitle', text: 'Anime Episode 01' })),
        f.el('div', { class: 'videoOsdBottom' }, f.el('button', { type: 'button', class: 'btnPause' })),
        f.el('input', { type: 'range', class: 'osdPositionSlider' })
    );
    const holder = f.el('div', { class: 'videoPlayerContainer' });
    const video = f.document.createElement('video');
    Object.defineProperties(video, {
        paused: { configurable: true, get: () => true },
        ended: { configurable: true, get: () => false },
        duration: { configurable: true, get: () => 1400 },
        currentTime: { configurable: true, get: () => 300 }
    });
    holder.append(video);
    f.document.body.append(holder, page);

    f.NativePlaybackControls.shown(page);
    f.NativePlaybackControls.name([page]);
    video.dispatchEvent(new f.w.Event('pause', { bubbles: true }));
    await f.advance(2500);
    await f.flush();

    assert.equal(f.document.getElementById('mq-pause-overlay'), null, 'pausing video must never cover subtitles with #mq-pause-overlay');
    assert.equal(f.document.getElementById('velvetfin-player'), null, 'video OSD must not mount #velvetfin-player stylesheet');
    assert.equal(page.querySelector('.btnPause')?.getAttribute('aria-label'), 'Play or pause');
    assert.equal(page.querySelector('.osdPositionSlider')?.getAttribute('aria-label'), 'Playback position');

    let clearedMode = null;
    f.document.documentElement.classList.add('transparentDocument');
    f.w.Dashboard = { setBackdropTransparency(mode) { clearedMode = mode; } };
    holder.remove();
    page.remove();
    f.NativePlaybackControls.restoreBackground(page);
    assert.equal(clearedMode, 'none');
});

test('U-21 unpreloaded #videoOsdPage never requests player.js or player.css chunks', async t => {
    const addedAssets = [];
    const f = await runtime(t, {
        home: false,
        preloadChunks: false,
        beforeRun(w) {
            const mainTag = w.document.createElement('script');
            mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=test');
            w.document.head.append(mainTag);
        }
    });

    const record = node => {
        if (!node?.tagName) return;
        const src = String(node.getAttribute?.('src') || '');
        const href = String(node.getAttribute?.('href') || '');
        const target = src || href;
        if (target.includes('player.js') || target.includes('player.css')) addedAssets.push(target);
    };
    const origAppend = f.document.head.append.bind(f.document.head);
    const origAppendChild = f.document.head.appendChild.bind(f.document.head);
    f.document.head.append = (...nodes) => {
        nodes.forEach(record);
        return origAppend(...nodes);
    };
    f.document.head.appendChild = node => {
        record(node);
        return origAppendChild(node);
    };

    const repairsFile = assetPath('repairs.js', __filename);
    vm.runInContext(instrument(fs.readFileSync(repairsFile, 'utf8'), repairsFile), f.context);

    const page = f.el('div', { id: 'videoOsdPage', class: 'page' },
        f.el('div', { class: 'videoOsdBottom' }, f.el('button', { type: 'button', class: 'btnPause' }))
    );
    f.document.body.append(page);
    f.NativePlaybackControls.shown(page);
    await f.flush();

    assert.deepEqual(addedAssets, [], 'showing #videoOsdPage must never request removed player.js or player.css');
});
