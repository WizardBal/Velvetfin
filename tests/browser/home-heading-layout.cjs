'use strict';
// Run with node --test tests/browser/home-heading-layout.cjs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
const { chromium } = require('../../tools/test-deps/node_modules/playwright');
const css = fs.readFileSync(process.env.VELVETFIN_TEST_CSS || require('../../tools/test_assets.cjs').assetPath('home.css',__filename), 'utf8');

test('home heading keeps title and chevron together at mobile and desktop sizes', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        for (const config of [
            { width: 320, touch: true, scale: 1, font: 'Arial' },
            { width: 375, touch: true, scale: 3, font: 'Georgia' },
            { width: 768, touch: true, scale: 2, font: 'Arial' },
            { width: 1440, touch: false, scale: 1, font: 'Arial' }
        ]) for (const dir of ['ltr', 'rtl']) {
            const context = await browser.newContext({ viewport: { width: config.width, height: 800 }, hasTouch: config.touch, deviceScaleFactor: config.scale });
            try {
                const page = await context.newPage();
                await page.setContent(`<html dir="${dir}"><body><div class="mqh-root"><section class="mqh-row"><header class="mqh-row-head"><h2 class="mqh-row-title"><button type="button" class="mqh-row-link"><span class="mqh-row-title-text"></span><span class="mqh-row-more">See all</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4l8 8-8 8"/></svg></button></h2></header></section></div></body></html>`);
                await page.addStyleTag({ content: `:root { --mq-text-rgb: 255 255 255; --mqh-side: 16px; } * { box-sizing: border-box; } body { margin: 0; font-family: ${config.font}; }` });
                await page.addStyleTag({ content: css });
                const button = page.locator('.mqh-row-link');
                for (const title of ['Newly Added Movies', 'A very long section title that wraps across several lines on a narrow screen', 'LongUnbrokenSectionTitleWithNoNaturalBreaksWhatsoever']) {
                    await page.locator('.mqh-row-title-text').evaluate((node, text) => { node.textContent = text; }, title);
                    const geometry = await button.evaluate(node => {
                        const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
                        return { button: rect(node), text: rect(node.querySelector('.mqh-row-title-text')), icon: rect(node.querySelector('svg')), scroll: document.documentElement.scrollWidth, width: innerWidth };
                    });
                    const message = `${config.width}px ${config.font} ${dir}: ${title}`;
                    assert(geometry.button.left >= -1 && geometry.button.right <= config.width + 1, `button overflow: ${message}`);
                    assert(geometry.scroll <= geometry.width + 1, `document overflow: ${message}`);
                    assert(Math.abs((geometry.text.top + geometry.text.bottom) / 2 - (geometry.icon.top + geometry.icon.bottom) / 2) < 1, `icon not centered on title: ${message}`);
                    assert(dir === 'ltr' ? geometry.icon.left >= geometry.text.right : geometry.icon.right <= geometry.text.left, `icon not beside title: ${message}`);
                    assert(await button.isEnabled(), `heading must remain a button: ${message}`);
                }
                const vertical = await button.evaluate(node => {
                    const header = node.closest('.mqh-row-head');
                    const horizontalPadding = getComputedStyle(header).paddingLeft;
                    header.style.writingMode = 'vertical-rl';
                    const head = getComputedStyle(header);
                    const link = getComputedStyle(node);
                    const label = getComputedStyle(node.querySelector('.mqh-row-title-text'));
                    const geometry = {
                        marginEnd: parseFloat(head.marginLeft), bottomMargin: head.marginBottom,
                        horizontalPadding, paddingStart: head.paddingTop, paddingEnd: head.paddingBottom, paddingRight: head.paddingRight,
                        maximumInlineSize: link.maxHeight, minimumInlineSize: label.minHeight
                    };
                    header.style.removeProperty('writing-mode');
                    return geometry;
                });
                const { horizontalPadding, ...rotated } = vertical;
                assert(parseFloat(horizontalPadding) > 0, 'Home row starts after a visible gutter');
                assert.deepEqual(rotated, {
                    marginEnd: 1.6, bottomMargin: '0px', paddingStart: horizontalPadding, paddingEnd: horizontalPadding, paddingRight: '0px',
                    maximumInlineSize: '100%', minimumInlineSize: '0px'
                }, `heading spacing must follow its writing mode: ${config.width}px ${dir}`);
                if (!config.touch) {
                    await page.emulateMedia({ reducedMotion: 'reduce' });
                    await page.locator('.mqh-row-title-text').evaluate(node => { node.textContent = 'Newly Added Movies'; });
                    const indicators = () => button.locator('.mqh-row-more, svg').evaluateAll(nodes => nodes.map(node => {
                        const { opacity, color } = getComputedStyle(node);
                        return { opacity, color };
                    }));
                    await page.mouse.move(2, 700);
                    const idle = await indicators();
                    assert.deepEqual(idle.map(node => node.opacity), ['0', '0']);
                    await page.locator('.mqh-row').hover({ position: { x: dir === 'rtl' ? 2 : config.width - 2, y: 2 } });
                    const rowHover = await indicators();
                    assert.deepEqual(rowHover, idle.map(node => ({ ...node, opacity: '1' })));
                    await button.hover();
                    const linkHover = await indicators();
                    assert.deepEqual(linkHover.map(node => node.opacity), ['1', '1']);
                    assert(linkHover.every((node, index) => node.color !== rowHover[index].color));
                    await page.mouse.move(2, 700);
                    await page.keyboard.press('Tab');
                    assert(await button.evaluate(node => node.matches(':focus-visible')));
                    assert.deepEqual(await indicators(), rowHover);
                }
            } finally { await context.close(); }
        }
    } finally { await browser.close(); }
});

test('mobile Home confines painting to the clipped tracks without changing scroll geometry', async () => {
    const browser = await chromium.launch({ headless: true });
    try {
        for (const dir of ['ltr', 'rtl']) {
            const page = await browser.newPage({ viewport: { width: 412, height: 915 }, hasTouch: true });
            try {
                const cards = Array.from({ length: 8 }, (_, i) => `<div class="mqh-card"><button class="mqh-hit"><div class="mqh-art"></div>Title ${i + 1}</button></div>`).join('');
                await page.setContent(`<html dir="${dir}"><div class="mqh-root"><div class="mqh-rows"><section class="mqh-row"><div class="mqh-viewport"><div class="mqh-track">${cards}</div></div></section></div></div></html>`);
                await page.addStyleTag({ content: css });
                const track = page.locator('.mqh-track');
                const result = await track.evaluate(el => {
                    const measure = () => [el.clientWidth, el.clientHeight, el.scrollWidth, el.firstElementChild.offsetWidth];
                    const containment = getComputedStyle(el).contain;
                    const contained = measure();
                    el.style.contain = 'none';
                    try { return { containment, contained, unchanged: measure() }; }
                    finally { el.style.removeProperty('contain'); }
                });
                assert.equal(result.containment, 'paint', `mobile ${dir} row must paint within its existing scrollport`);
                assert.deepEqual(result.contained, result.unchanged, `mobile ${dir} track and card dimensions stay the same`);
                assert(result.contained[2] > result.contained[0], `mobile ${dir} track must still have horizontal overflow`);
                const last = track.getByRole('button', { name: 'Title 8' });
                await last.focus();
                assert(await last.evaluate(button => document.activeElement === button));
                assert(await track.evaluate(el => Math.abs(el.scrollLeft) > 0), `focus must still bring the last ${dir} card into view`);
                await last.evaluate(button => button.addEventListener('click', event => {
                    if (event.isTrusted) button.dataset.tapped = 'yes';
                }, { once: true }));
                await last.tap();
                assert.equal(await last.getAttribute('data-tapped'), 'yes', `the scrolled ${dir} card still receives a trusted tap`);
            } finally { await page.close(); }
        }
    } finally { await browser.close(); }
});
