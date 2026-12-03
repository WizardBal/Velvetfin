/* Keyboard focus under forced colors, including Jellyfin's native outline reset. */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { playwright, ROOT } = require('../../plugin/tools/rig/e2e/playwright');
const { card } = require(path.join(ROOT, 'tools/fixtures/jellyfin/library-card.cjs'));

async function focusedIndicator(page) {
    return page.evaluate(() => {
        const node = document.activeElement, style = getComputedStyle(node), rect = node.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return { id: node.id, focusVisible: node.matches(':focus-visible'), style: style.outlineStyle,
            width: parseFloat(style.outlineWidth), color: style.outlineColor, offset: style.outlineOffset,
            highlight: getComputedStyle(document.querySelector('#highlight')).color,
            canvas: getComputedStyle(document.querySelector('#canvas')).color,
            hit: !!hit && (hit === node || node.contains(hit)) };
    });
}

function assertIndicator(result, id, inset = false) {
    const diagnostic = JSON.stringify(result);
    assert.equal(result.id, id, diagnostic);
    assert(result.focusVisible && result.hit, diagnostic);
    assert(result.style === 'solid' && result.width >= 2, 'Missing outline: ' + diagnostic);
    if (inset) assert.equal(result.offset, '-2px', 'Missing inset outline: ' + diagnostic);
    assert.equal(result.color, result.highlight, diagnostic);
    assert.notEqual(result.color, result.canvas, diagnostic);
}

async function run() {
    const assets = path.join(ROOT, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets');
    const home = fs.readFileSync(path.join(assets, 'home.css'), 'utf8') + '\n' + fs.readFileSync(path.join(assets, 'customize.css'), 'utf8');
    const theme = fs.readFileSync(path.join(assets, 'theme-core.css'), 'utf8');
    const details = fs.readFileSync(path.join(assets, 'details.css'), 'utf8');
    const browser = await playwright.chromium.launch({ headless: true });
    try {
        const page = await browser.newPage({ forcedColors: 'active', viewport: { width: 1000, height: 800 } });
        await page.setContent(`<!doctype html><html class="mq-look-on"><head><style>
            /* Model the native card control's important outline reset. */
            .native-reset:focus-visible { outline: none !important; }
            body { margin: 30px; } .fixture { display: flex; gap: 20px; flex-wrap: wrap; }
            .fixture button, .fixture a, .fixture .card { width: 120px; height: 70px; position: relative; }
            .fixture-details, .fixture-search { display: flex; gap: 20px; flex-wrap: wrap; }
            ${theme}\n${details}\n${home}
            /* Keep independently rendered surfaces in the same fixture viewport. */
            .fixture .mqx-scrim, .fixture .mq-detail-modal { position: static; inset: auto; width: auto; height: auto; max-height: none; overflow: visible; }
            .fixture .mqx-panel, .fixture .mq-detail-modal-body { width: auto; max-height: none; overflow: visible; }
            .fixture .mqh-pop-art { width: 100%; height: auto; }
        </style></head><body><div class="fixture">
          <div class="mqh-root"><button id="home" class="mqh-hit"><span class="mqh-art">Home card</span></button>
            <button id="more" class="mqh-hit mqh-more">See all</button>
            <button id="hero" class="mqh-btn">Play</button></div>
          <div class="card"><div class="cardBox"><div class="cardScalable"><a class="cardImageContainer native-reset" id="card" href="#card">Card</a></div></div></div>
          <div class="card"><div class="cardBox visualCardBox"><div class="cardScalable"><a class="cardImageContainer native-reset" id="visual" href="#visual">Visual card</a></div></div></div>
          <button id="opener" class="mqx-hbtn">Customize</button>
          <div class="mqx-scrim"><div class="mqx-panel"><button id="customize">Customize</button><input id="input" aria-label="Setting"></div></div>
          <div id="searchPage" class="fixture-search">
            <div class="searchFields"><input id="search" class="searchfields-txtSearch native-reset" aria-label="Search"></div>
            <div class="searchSuggestionsList"><a id="suggestion" class="button-link native-reset" href="#suggestion">Suggestion</a></div>
          </div>
          <!-- F-05 requires both the root opt-in and the enhanced Details owner. -->
          <div id="itemDetailPage" class="mq-detail-layout fixture-details">
            <button id="track" class="mq-track-control">Tracks</button>
            <button id="collection" class="mq-detail-collection-button">Collection</button>
            <div class="mq-detail-modal">
              <div class="mq-detail-modal-head"><button id="modal-close" class="mq-detail-modal-close">Close</button></div>
              <div class="mq-detail-modal-body"><a id="modal" class="native-reset" href="#modal">Modal card</a></div>
            </div>
          </div>
        </div><span id="canvas" style="color:Canvas"></span><span id="highlight" style="color:Highlight"></span></body></html>`);
        assert.equal(await page.evaluate(() => matchMedia('(forced-colors: active)').matches), true);
        const ids = ['home', 'more', 'hero', 'card', 'visual', 'opener', 'customize', 'input',
            'search', 'suggestion', 'track', 'collection', 'modal-close', 'modal'];
        for (const id of ids) {
            await page.keyboard.press('Tab');
            assertIndicator(await focusedIndicator(page), id);
        }
        await page.locator('body').evaluate((body, nativeCard) => {
            body.querySelector('.fixture').innerHTML = `<main class="libraryPage mqh-library-page"><div class="itemsContainer">${nativeCard}
                <div class="mqh-pop mqh-pop--library" role="dialog" style="top:90px;left:320px;--pop-w:160px">
                  <a id="library-preview-art" class="mqh-hit mqh-pop-art itemAction" href="#details"><div class="mqh-art">Artwork</div></a>
                  <div class="mqh-pop-body"><div class="mqh-pop-actions"><button id="library-preview-play" class="mqh-icon">Play</button></div></div>
                </div>
            </div></main>`;
            document.documentElement.style.setProperty('--mq-focus-rgb', '229 9 20');
            document.documentElement.style.setProperty('--mq-radius', '14px');
        }, card('fixture', 'Movie'));
        await page.locator('#library-preview-play').focus();
        await page.keyboard.press('Shift+Tab');
        const art = await focusedIndicator(page);
        const geometry = await page.locator('#library-preview-art').evaluate(node => {
            const preview = node.closest('.mqh-pop--library');
            const box = node.getBoundingClientRect(), clip = preview.getBoundingClientRect();
            return { top: box.top - clip.top, left: box.left - clip.left, right: clip.right - box.right,
                overflow: getComputedStyle(preview).overflow, nativeHost: !!preview.parentElement.closest('.mqh-library-page'),
                insideCard: !!preview.closest('.card'), insideHome: !!preview.closest('.mqh-root') };
        });
        assert.deepEqual(geometry, { top: 0, left: 0, right: 0, overflow: 'hidden', nativeHost: true, insideCard: false, insideHome: false });
        assertIndicator(art, 'library-preview-art', true);
        await page.keyboard.press('Tab');
        assertIndicator(await focusedIndicator(page), 'library-preview-play');

        // Chromium can supply Highlight itself, but the focused artwork has
        // no room to paint an external ring. Remove the production override.
        const removed = await page.evaluate(() => {
            const sheet = document.styleSheets[0];
            const index = [...sheet.cssRules].findIndex(rule => rule.conditionText === '(forced-colors: active)' &&
                [...rule.cssRules].some(child => child.selectorText?.includes('.mqh-pop--library')));
            if (index < 0) return false;
            sheet.deleteRule(index);
            return true;
        });
        assert(removed, 'the library preview forced-colors rule exists');
        await page.keyboard.press('Shift+Tab');
        const broken = await focusedIndicator(page);
        assert.throws(() => assertIndicator(broken, 'library-preview-art', true), /Missing (inset )?outline/);
        console.log(`Forced-colors keyboard focus passed ${ids.length + 2} Tab stops and rejected the missing inset outline control`);
    } finally { await browser.close(); }
}
run().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
