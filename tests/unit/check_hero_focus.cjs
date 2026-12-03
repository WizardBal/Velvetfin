'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

function pointer(f, node, type) {
    const event = new f.w.MouseEvent(type, { bubbles: true });
    Object.defineProperty(event, 'pointerType', { value: 'mouse' });
    node.dispatchEvent(event);
}

test('Featured does not rotate when the mouse leaves a focused slide', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const slide = hero.stage.children[hero.index];
    const play = slide.querySelector('.mqh-btn--play');
    play.focus();
    assert.equal(f.document.activeElement, play);
    pointer(f, hero.node, 'pointerenter');
    pointer(f, hero.node, 'pointerleave');
    const original = hero.index;
    await f.advance(f.CFG.heroSeconds * 2000);
    assert.equal(hero.index, original, 'mouse exit must not restart rotation while Play is focused');
    assert.equal(slide.getAttribute('aria-hidden'), 'false');
    assert.equal(f.document.activeElement, play);
});

test('Featured stays paused while the mouse remains over it after keyboard focus leaves', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const play = hero.stage.children[hero.index].querySelector('.mqh-btn--play');
    const outside = f.document.createElement('button');
    f.document.body.append(outside);
    pointer(f, hero.node, 'pointerenter');
    play.focus();
    outside.focus();
    assert.equal(f.document.activeElement, outside);
    const original = hero.index;
    await f.advance(f.CFG.heroSeconds * 2000);
    assert.equal(hero.index, original, 'focus exit must not restart rotation under the mouse');
});

test('an explicit slide change never leaves keyboard focus inside an aria-hidden slide', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const oldSlide = hero.stage.children[hero.index];
    const oldPlay = oldSlide.querySelector('.mqh-btn--play');
    const setAttribute = oldSlide.setAttribute;
    oldSlide.setAttribute = function (name, value) {
        if (name === 'aria-hidden' && value === 'true') assert(!oldSlide.contains(f.document.activeElement), 'move focus before hiding the old slide');
        return setAttribute.call(this, name, value);
    };
    oldPlay.focus();
    hero.go(hero.index + 1);
    assert.equal(oldSlide.getAttribute('aria-hidden'), 'true');
    assert(!oldSlide.contains(f.document.activeElement), 'focus must move before the old slide is hidden');
    const newSlide = hero.stage.children[hero.index];
    assert.equal(newSlide.getAttribute('aria-hidden'), 'false');
    assert(newSlide.contains(f.document.activeElement), 'focus is retained on the newly visible slide');
});

test('focus moving between hero controls keeps rotation paused, and leaving resumes it', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const [play, info] = hero.stage.children[hero.index].querySelectorAll('.mqh-btn--play, .mqh-btn--info');
    const outside = f.document.createElement('button');
    f.document.body.append(outside);
    play.focus(); info.focus();
    const original = hero.index;
    await f.advance(f.CFG.heroSeconds * 2000);
    assert.equal(hero.index, original);
    outside.focus();
    await f.advance(f.CFG.heroSeconds * 1000);
    assert.notEqual(hero.index, original, 'rotation resumes after all pause reasons have ended');
});

test('keyboard navigation on the dot controls preserves focus on the controls', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, dot = hero.dots.querySelector('button');
    dot.focus();
    const original = hero.index;
    dot.dispatchEvent(new f.w.KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    assert.notEqual(hero.index, original);
    assert.equal(f.document.activeElement, hero.dots.querySelectorAll('button')[hero.index]);
    assert.equal(f.document.activeElement.tabIndex, 0, 'the selected dot owns the keyboard tab stop');
    await f.advance(f.CFG.heroSeconds * 2000);
    assert.notEqual(hero.index, original, 'focused dot prevents further automatic rotation');
});

for (const [pageDirection, heroDirection] of [['ltr', 'rtl'], ['rtl', 'ltr']]) {
    test(`Featured keyboard and swipe navigation follow nested ${heroDirection} direction inside ${pageDirection}`, async t => {
        const f = await runtime(t, { home: true });
        f.document.documentElement.setAttribute('dir', pageDirection);
        const hero = f.Home.hero;
        hero.node.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 200, width: 300, height: 200 });
        hero.node.setAttribute('dir', heroDirection);
        // jsdom does not derive computed direction from dir, unlike a browser.
        hero.node.style.direction = heroDirection;
        const dot = hero.dots.querySelector('button');
        dot.focus();
        const initial = hero.index;
        dot.dispatchEvent(new f.w.KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
        const step = heroDirection === 'rtl' ? 1 : -1;
        assert.equal(hero.index, (initial + step + hero.items.length) % hero.items.length);
        dot.dispatchEvent(new f.w.KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
        assert.equal(hero.index, initial, 'opposite key returns to the starting slide');
        const swipe = (type, x) => {
            const event = new f.w.MouseEvent(type, { bubbles: true, clientX: x, clientY: 100 });
            Object.defineProperty(event, 'pointerType', { value: 'touch' });
            hero.node.dispatchEvent(event);
        };
        swipe('pointerdown', 200);
        swipe('pointerup', 100);
        const swipeStep = heroDirection === 'rtl' ? -1 : 1;
        assert.equal(hero.index, (initial + swipeStep + hero.items.length) % hero.items.length);
    });
}

test('a failed focus transfer does not hide the focused slide', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, old = hero.stage.children[hero.index];
    const play = old.querySelector('.mqh-btn--play');
    const next = hero.stage.children[(hero.index + 1) % hero.items.length];
    next.querySelector('.mqh-btn--play').focus = () => {};
    play.focus();
    const index = hero.index;
    hero.go(index + 1);
    assert.equal(hero.index, index);
    assert.equal(old.getAttribute('aria-hidden'), 'false');
    assert.equal(next.getAttribute('aria-hidden'), 'true');
    assert.equal(f.document.activeElement, play);
});

test('returning to a visible document does not resume rotation with focus inside Featured', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const play = hero.stage.children[hero.index].querySelector('.mqh-btn--play');
    play.focus();
    let hidden = true;
    let hiddenFocusChecks = 0;
    const matches = play.matches;
    play.matches = function (selector) {
        if (hidden && selector === ':focus-visible') hiddenFocusChecks++;
        return matches.call(this, selector);
    };
    Object.defineProperty(f.document, 'hidden', { configurable: true, get: () => hidden });
    f.document.dispatchEvent(new f.w.Event('visibilitychange'));
    assert.equal(hiddenFocusChecks, 0, 'a hidden document already has a reason to hold rotation');
    const original = hero.index;
    await f.advance(f.CFG.heroSeconds * 2000);
    hidden = false;
    f.document.dispatchEvent(new f.w.Event('visibilitychange'));
    await f.advance(f.CFG.heroSeconds * 2000);
    assert.equal(hero.index, original);
    assert.equal(f.document.activeElement, play);
});

for (const adjustment of [600000, -600000]) {
    test(`M-4 Featured preserves its remaining countdown after a clock jump of ${adjustment} ms`, async t => {
        const f = await runtime(t, { home: true });
        const hero = f.Home.hero;
        const original = hero.stage.querySelector('.mqh-slide.is-active');
        const remaining = hero.seconds() * 1000 - 1000;
        const now = f.w.Date.now;
        assert(remaining > 0);
        await f.advance(1000);
        f.w.Date.now = () => now() + adjustment;
        try {
            hero.pauseButton.click();
            await f.advance(250);
            hero.pauseButton.click();
        } finally {
            f.w.Date.now = now;
        }
        await f.advance(remaining - 1);
        assert(hero.stage.querySelector('.mqh-slide.is-active') === original, 'the slide stays active until the remaining duration ends');
        await f.advance(1);
        assert(hero.stage.querySelector('.mqh-slide.is-active') !== original, 'the slide advances when the remaining duration ends');
    });
}

test('hiding the document pauses Featured without querying layout and preserves the countdown', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const original = hero.index;
    await f.advance(1000);
    const remaining = hero.endsAt - f.w.performance.now();
    assert(remaining > 0, 'rotation was armed while visible');

    let hidden = true;
    let hiddenLayoutReads = 0;
    const offsetParent = Object.getOwnPropertyDescriptor(f.w.HTMLElement.prototype, 'offsetParent').get;
    Object.defineProperty(hero.node, 'offsetParent', {
        get() {
            if (hidden) hiddenLayoutReads++;
            return offsetParent.call(this);
        }
    });
    Object.defineProperty(f.document, 'hidden', { configurable: true, get: () => hidden });
    f.document.dispatchEvent(new f.w.Event('visibilitychange'));
    assert.equal(hiddenLayoutReads, 0, 'hiding the document must not force layout');
    await f.advance(f.CFG.heroSeconds * 2000);
    assert.equal(hero.index, original);

    hidden = false;
    f.document.dispatchEvent(new f.w.Event('visibilitychange'));
    await f.advance(remaining - 1);
    assert.equal(hero.index, original);
    await f.advance(1);
    assert.notEqual(hero.index, original, 'rotation resumes with only the remaining time');
});
