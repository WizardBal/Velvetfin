'use strict';
const assert = require('node:assert/strict');

async function continueBrowseLayout(raw, base, mode) {
    assert(['viewport', 'container'].includes(mode), 'VF_CONTINUE_CONTAINER must be viewport (approved) or container (current)');
    const selector = '#indexPage:not(.hide) .mqh-root.is-browsing .mqh-browse[data-browse="continue"]';
    await raw.setViewportSize({ width: 2560, height: 900 });
    await raw.goto('about:blank');
    await raw.goto(new URL('web/#/home?mq=continue', base).toString());
    await raw.waitForFunction(selector => {
        const section = document.querySelector(selector);
        return section?.querySelector(':scope > .mqh-grid > .mqh-card[data-id]') &&
            section.querySelector('.mqh-browse-end:not([hidden])') &&
            !section.querySelector('.mqh-skel:not([hidden]), .mqh-browse-end button');
    }, selector, { timeout: 30000 });

    const state = await raw.locator(selector).evaluateHandle(section => {
        const grid = section.querySelector(':scope > .mqh-grid:not(.mqh-grid--poster)');
        return { section, grid, cards: [...grid.querySelectorAll(':scope > .mqh-card[data-id]')],
            sentinel: section.querySelector('.mqh-browse-sentinel'), scroller: document.scrollingElement,
            route: location.hash, actor: window.ApiClient.getCurrentUserId(), originalY: scrollY,
            inlineSize: section.style.getPropertyValue('inline-size'), priority: section.style.getPropertyPriority('inline-size') };
    });
    const sample = () => state.evaluate(async (state, selector) => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const { section, grid, cards, sentinel, scroller, route, actor } = state;
        const currentCards = [...grid.querySelectorAll(':scope > .mqh-card[data-id]')];
        const style = getComputedStyle(grid), gridWidth = grid.getBoundingClientRect().width;
        return {
            viewportWidth: innerWidth, sectionWidth: section.getBoundingClientRect().width, gridWidth,
            contentWidth: gridWidth - parseFloat(style.paddingInlineStart) - parseFloat(style.paddingInlineEnd),
            gap: parseFloat(style.columnGap), cell: parseFloat(style.getPropertyValue('--mqh-cell')),
            columns: style.gridTemplateColumns.split(' ').length, cardWidth: currentCards[0]?.getBoundingClientRect().width,
            scrollX, scrollY, scrollWidth: scroller.scrollWidth, scrollHeight: scroller.scrollHeight,
            route: location.hash, actor: window.ApiClient.getCurrentUserId(), ids: currentCards.map(card => card.dataset.id),
            sameSection: document.querySelector(selector) === section,
            sameGrid: section.querySelector(':scope > .mqh-grid') === grid,
            sameCards: cards.length === currentCards.length && cards.every((card, i) => card === currentCards[i]),
            sameSentinel: !!sentinel && section.querySelector('.mqh-browse-sentinel') === sentinel,
            sameScroller: document.scrollingElement === scroller,
            sameRoute: location.hash === route, sameActor: window.ApiClient.getCurrentUserId() === actor
        };
    }, selector);
    const restoreWidth = () => state.evaluate(({ section, inlineSize, priority }) => section.style.setProperty('inline-size', inlineSize, priority));

    try {
        await state.evaluate(({ scroller }) => scrollTo({ top: Math.min(80, scroller.scrollHeight - innerHeight), behavior: 'instant' }));
        const full = await sample();
        await state.evaluate(({ section }) => section.style.setProperty('inline-size', '1000px'));
        const narrow = await sample();
        await restoreWidth();
        const restored = await sample();
        const proof = { mode, full, narrow, restored };
        const describe = JSON.stringify(proof);
        assert.equal(full.route, '#/home?mq=continue');
        assert(full.actor && full.ids.length >= 3 && new Set(full.ids).size === full.ids.length && full.scrollY > 0, `Expected an owned, populated and scrolled real Browse grid: ${describe}`);
        for (const layout of [full, narrow, restored]) {
            assert(layout.sameSection && layout.sameGrid && layout.sameCards && layout.sameSentinel && layout.sameScroller && layout.sameRoute && layout.sameActor,
                `Browse participant identity changed at width ${layout.sectionWidth}: ${describe}`);
            assert.deepEqual(layout.ids, full.ids);
            assert(layout.scrollX === 0 && layout.scrollY === full.scrollY && layout.scrollWidth <= layout.viewportWidth,
                `Browse reflow changed scroll position or overflowed horizontally: ${describe}`);
            assert(Math.abs(layout.cardWidth - (layout.contentWidth - (layout.columns - 1) * layout.gap) / layout.columns) < 0.2,
                `A real card does not fill its computed grid column: ${describe}`);
        }
        assert(full.viewportWidth === 2560 && full.sectionWidth >= 2200 && full.cell === 300 &&
            full.columns === Math.floor((full.contentWidth + full.gap) / (300 + full.gap)), `Expected wide viewport sizing: ${describe}`);
        assert(narrow.sectionWidth === 1000 && narrow.gridWidth < full.gridWidth, `Expected a 1000px Browse section inside the same window: ${describe}`);
        assert.equal(narrow.cell, mode === 'container' ? 250 : 300, `Wrong narrow landscape minimum: ${describe}`);
        assert.equal(narrow.columns, mode === 'container' ? 3 : 2, `Wrong narrow landscape column count: ${describe}`);
        assert.deepEqual(restored, full);
        return proof;
    } finally {
        await restoreWidth();
        await state.evaluate(({ originalY }) => scrollTo({ top: originalY, behavior: 'instant' }));
        await state.dispose();
    }
}

// The owner's complaint, measured on real pages: with all sizes on Small, how wide is a card on
// Home, See all, a library and a season page, and is its artwork sharp enough for that size?
module.exports = async ({ raw, base, api, sleep, ids }) => {
    if (process.env.VF_CONTINUE_CONTAINER) return { continueBrowse: await continueBrowseLayout(raw, base, process.env.VF_CONTINUE_CONTAINER) };
    await raw.setViewportSize({ width: Number(process.env.VF_W || 3840), height: Number(process.env.VF_H || 2160) });
    const width = (selector, skip) => raw.evaluate(([selector, skip]) => {
        const seen = [...document.querySelectorAll(selector)].filter(n => (!skip || !n.closest(skip)) && n.getBoundingClientRect().width > 0);
        const n = seen[0]; if (!n) return null;
        const img = n.querySelector('img'), art = n.querySelector('.cardImageContainer, .cardImage');
        return { count: seen.length, width: Math.round(n.getBoundingClientRect().width), imageWidth: img ? img.naturalWidth : null, background: art ? (art.style.backgroundImage || '').slice(0, 120) : null };
    }, [selector, skip]);
    const results = {};
    // Sign-in already left the page on Home: a real reload picks up the saved sizes.
    await raw.goto('about:blank');
    await raw.goto(new URL('web/#/home', base).toString());
    await raw.waitForSelector('.mqh-row--poster .mqh-card[data-id] img', { timeout: 20000 }).catch(() => {});
    await sleep(2500);
    results.applied = await raw.evaluate(() => { const el = document.documentElement, style = getComputedStyle(el), track = document.querySelector('.mqh-row--poster .mqh-track'); return { attr: el.getAttribute('data-mq-size-home'), inline: el.style.getPropertyValue('--mq-cols-home'), computed: style.getPropertyValue('--mq-cols-home'), small: style.getPropertyValue('--mq-cols-small'), medium: style.getPropertyValue('--mq-cols-medium'), columns: track ? getComputedStyle(track).gridAutoColumns : null, classes: el.className.slice(0, 120), n: track ? getComputedStyle(track).getPropertyValue('--n') : null }; });
    results.homePoster = await width('.mqh-row--poster .mqh-card[data-id]');
    results.homeLandscape = await width('.mqh-row--continue .mqh-card[data-id], .mqh-row--landscape .mqh-card[data-id]');
    await raw.evaluate(() => { location.hash = '#/home?mq=latestMovies'; });
    await sleep(2500);
    results.browse = await width('.mqh-grid .mqh-card[data-id]');
    await raw.goto(new URL('web/#/movies?topParentId=' + ids.movies + '&collectionType=movies', base).toString());
    await raw.waitForSelector('.card[data-id]', { timeout: 20000 }).catch(() => {});
    await sleep(2000);
    results.library = await width('.card[data-id] .cardBox', '.mqh-root');
    await raw.goto(new URL('web/#/details?id=' + ids.series + '&serverId=' + (await raw.evaluate(() => window.ApiClient.serverId())), base).toString());
    await raw.waitForSelector('.card[data-type="Season"]', { timeout: 20000 }).catch(() => {});
    await sleep(2000);
    results.season = await width('.card[data-type="Season"] .cardBox');
    const list = ['homePoster', 'browse', 'library', 'season'].map(k => results[k] && results[k].width).filter(Boolean);
    results.spread = list.length ? +(Math.max(...list) / Math.min(...list)).toFixed(2) : null;
    return results;
};
