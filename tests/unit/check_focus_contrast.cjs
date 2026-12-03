const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('../../tools/test_support.cjs');
const { cases, verify, liftOn } = require('../../tools/focus_contrast_cases.cjs');
const golden = require('../../plugin/harness/focus-contrast-golden.json');

test('C-02 focus colours meet 3:1 for seeded random, dark, preset and boundary accents against page, raised and glass surfaces', () => {
    const { Look } = setup();
    for (const look of cases()) verify(look, Look.tokens(look));
});

for (const file of ['boot.js', 'velvetfin.js']) test('C-02 focus fallback remains white when no lightened accent can reach the requested background contrast: ' + file, () => {
    const lift = liftOn(file);
    for (const sample of [
        [[255, 255, 255], [255, 255, 255], [255, 255, 255]],
        [[254, 253, 252], [255, 255, 255], [255, 255, 255]],
        [[250, 245, 240], [250, 250, 250], [245, 245, 245]]
    ]) {
        const before = JSON.stringify(sample);
        for (const ratio of [3, 4.5]) assert.equal(lift(...sample, ratio), '255 255 255');
        assert.equal(JSON.stringify(sample), before, 'unsupported inputs remain unchanged');
    }
});

test('C-02 preview, saved look and reset update or remove the focus token together with the accent', () => {
    const f = setup(), look = { accent: '#010203', background: 'midnight' };
    f.Look.apply(look, true);
    assert.equal(f.document.documentElement.style['--mq-focus-rgb'], f.Look.tokens(look)['--mq-focus-rgb']);
    f.Look.apply({ accent: '#ffffff', background: 'oled' }, false);
    assert.equal(f.document.documentElement.style['--mq-focus-rgb'], '255 255 255');
    f.Look.clear();
    assert.equal(f.document.documentElement.style['--mq-focus-rgb'], undefined);
});

test('F-14 preview, saved look and reset update or remove the accent text token together with the accent', () => {
    const f = setup(), look = { accent: '#010203', background: 'midnight' };
    f.Look.apply(look, true);
    assert.equal(f.document.documentElement.style['--mq-accent-text-rgb'], f.Look.tokens(look)['--mq-accent-text-rgb']);
    f.Look.clear();
    assert.equal(f.document.documentElement.style['--mq-accent-text-rgb'], undefined);
});

test('F-14 accent text reaches 4.5:1 on page, raised and glass for the six presets on every background', () => {
    const { Look } = setup();
    for (const accent of ['#e50914', '#d6d8de', '#0a84ff', '#2ec4b6', '#bf5af2', '#ff8a00']) for (const background of ['graphite', 'oled', 'midnight']) {
        const tokens = Look.tokens({ accent, background });
        verify({ accent, background }, tokens);
    }
});

test('M-5 the shipped Look matches the shared contrast vectors', () => {
    const { Look } = setup();
    assert(golden.length > 0, 'expected shared contrast vectors');
    // First 1/255 step toward white meeting WCAG contrast on the page, raised surface and glass.
    for (const { accent, background, focusRgb, accentTextRgb } of golden) {
        const tokens = Look.tokens({ accent, background });
        const label = accent + ' on ' + background;
        assert.equal(tokens['--mq-focus-rgb'], focusRgb, 'focus colour ' + label);
        assert.equal(tokens['--mq-accent-text-rgb'], accentTextRgb, 'accent text ' + label);
    }
});
