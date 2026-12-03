/* Exercise the production Look tokens and rendered switch in a browser. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(root, '.test-results/playwright-browsers');
require('../../tools/browser/offline_launch.cjs');
const playwright = require('../../tools/test-deps/node_modules/playwright');
const { assetPath } = require('../../tools/test_assets.cjs');
const { wiringBoundary, injectRuntimeExports, assetScope } = require('../../tools/source-fixture.cjs');
const source = fs.readFileSync(assetPath('velvetfin.js', __filename), 'utf8');
const end = wiringBoundary(source).at;
assert(end > 0, 'production wiring boundary must exist');
const script = injectRuntimeExports(source, 'window.switchContrastLook = Look;', {truncate:true});
const customizeSource = fs.readFileSync(assetPath('customize.js', __filename), 'utf8');
const customizeInfo = assetScope(customizeSource);
const customizeScript = customizeSource.slice(0, customizeInfo.block.end - 1) +
    'window.switchContrastPresets = { ACCENTS, BACKGROUNDS: CUSTOMIZE_BACKGROUNDS };' +
    customizeSource.slice(customizeInfo.block.end - 1);

(async () => {
    const browser = await playwright[process.argv[2] || 'chromium'].launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.setContent('<!doctype html><div class="mqx-panel"><button class="mqx-switch" aria-checked="true"></button></div>');
        await page.addStyleTag({ content: fs.readFileSync(assetPath('home.css', __filename), 'utf8') + '\n' + fs.readFileSync(assetPath('customize.css', __filename), 'utf8') + '\n*, *::before, *::after { transition: none !important; }' });
        await page.addScriptTag({ content: script });
        await page.addScriptTag({ content: customizeScript });
        for (const width of [1280, 400]) {
        await page.setViewportSize({ width, height: 800 });
        const results = await page.evaluate(() => {
            const Look = window.switchContrastLook;
            const { ACCENTS, BACKGROUNDS } = window.switchContrastPresets;
            const button = document.querySelector('.mqx-switch');
            const rgb = value => value.match(/\d+(?:\.\d+)?/g).slice(0, 3).map(Number);
            const luminance = color => color.map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
            const results = [];
            for (const [name, accent] of ACCENTS) for (const background of Object.keys(BACKGROUNDS)) {
                const tokens = Look.tokens({ accent, background });
                for (const [key, value] of Object.entries(tokens)) button.style.setProperty(key, value);
                // On narrow screens the track moves to ::before to enlarge the hit target.
                const track = getComputedStyle(button).backgroundColor === 'rgba(0, 0, 0, 0)'
                    ? getComputedStyle(button, '::before').backgroundColor : getComputedStyle(button).backgroundColor;
                const knob = getComputedStyle(button, '::after').backgroundColor;
                const a = luminance(rgb(track)), b = luminance(rgb(knob));
                results.push({ name, background, track, knob, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) });
            }
            button.setAttribute('aria-checked', 'false');
            return { results, offKnob: getComputedStyle(button, '::after').backgroundColor };
        });
        assert.equal(results.results.length, 18);
        for (const result of results.results) assert(result.ratio >= 3, JSON.stringify({ width, ...result }));
        assert.equal(results.offKnob, 'rgb(255, 255, 255)', 'off-state knob remains white');
        await page.locator('.mqx-switch').evaluate(button => button.setAttribute('aria-checked', 'true'));
        }
        console.log('Switch contrast: 18 accent/background combinations passed at desktop and narrow widths');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
