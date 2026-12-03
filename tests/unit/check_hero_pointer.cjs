'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

function pointer(f, hero, type, id, x, pointerType = 'touch', isPrimary = true, target = hero.node) {
    const event = new f.w.MouseEvent(type, { bubbles: true, clientX: x, clientY: 100 });
    Object.defineProperties(event, {
        pointerId: { value: id },
        pointerType: { value: pointerType },
        isPrimary: { value: isPrimary }
    });
    target.dispatchEvent(event);
}

function visible(hero) {
    hero.node.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 200, width: 300, height: 200 });
}

test('T-RACE-9 retiring Featured removes its local interaction listeners', async t => {
    const bindings = new Map();
    const f = await runtime(t, { home: true, beforeRun(w) {
        const prototype = w.HTMLElement.prototype;
        const add = prototype.addEventListener, remove = prototype.removeEventListener;
        prototype.addEventListener = function (type, listener, capture) {
            if (this.matches('.mqh-hero, .mqh-hero-pause')) {
                if (!bindings.has(this)) bindings.set(this, []);
                bindings.get(this).push({ type, listener, capture: !!capture });
            }
            return add.call(this, type, listener, capture);
        };
        prototype.removeEventListener = function (type, listener, capture) {
            const list = bindings.get(this);
            const index = list?.findIndex(row => row.type === type && row.listener === listener && row.capture === !!capture);
            if (index >= 0) list.splice(index, 1);
            return remove.call(this, type, listener, capture);
        };
    } });
    const hero = f.Home.hero, node = hero.node, pause = hero.pauseButton;
    assert(bindings.get(node).some(row => row.type === 'pointerdown'));
    assert(bindings.get(pause).some(row => row.type === 'click'));
    pause.click();
    assert.equal(hero.manualPaused, true);
    f.Home.destroy(f.Home.root);
    assert.equal(node.isConnected, false);
    assert.deepEqual(bindings.get(node), []);
    assert.deepEqual(bindings.get(pause), []);
    hero.bind();
    assert.deepEqual(bindings.get(node), [], 'late setup cannot attach listeners to a retired carousel');
    assert.deepEqual(bindings.get(pause), [], 'late setup cannot attach a retired Pause handler');
    pause.click();
    assert.equal(hero.manualPaused, true, 'retained controls cannot change a retired carousel');
});

test('T-RACE-9 Featured retires the navigation buttons from its old lineup', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, originalGo = hero.go.bind(hero), selections = [];
    hero.go = (index, revealDot) => { selections.push(index); originalGo(index, revealDot); };
    const controls = () => [
        hero.dots.children[1],
        hero.node.querySelector('.mqh-hero-arrow.mqh-arrow--next')
    ];
    const old = controls();
    old[0].click();
    assert.deepEqual(selections.splice(0), [1], 'a current dot selects its title');
    hero.render(hero.items.slice(0, 2));
    selections.length = 0;
    old.forEach(button => {
        assert.equal(button.isConnected, false);
        button.click();
    });
    assert.deepEqual(selections, [], 'a replaced lineup releases retained navigation buttons');

    const current = controls();
    current[1].click();
    assert.deepEqual(selections.splice(0), [1], 'the replacement arrow still selects the next title');
    hero.lifetime.abort();
    hero.render(hero.items.slice(0, 1));
    assert.deepEqual(controls(), current, 'an aborted carousel cannot bind a new lineup');
    f.Home.destroy(f.Home.root);
    current.forEach(button => { button.click(); });
    assert.deepEqual(selections, [], 'destroy releases the final lineup');
});

test('T-RACE-9 a retired Featured slide cannot save Favorite from its detached button', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, favorite = hero.stage.querySelector('.mqh-hero-fav');
    const writes = () => f.requests.filter(row => row.options?.url.includes('/UserFavoriteItems/'));
    const initial = writes().length;
    favorite.click();
    await f.flush();
    assert.equal(writes().length, initial + 1, 'an active Featured button still saves');

    hero.render(hero.items.slice(1));
    assert.equal(favorite.isConnected, false);
    favorite.click();
    await f.flush();
    assert.equal(writes().length, initial + 1, 'a detached Favorite cannot save again');
});

test('T-RACE-9 changing Featured layout keeps Favorite owned by its lineup', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const desktop = hero.stage.querySelector('.mqh-hero-fav');
    const writes = () => f.requests.filter(row => row.options?.url.includes('/UserFavoriteItems/')).length;
    const initial = writes();

    desktop.focus();
    f.PHONE.set(true);
    const phone = hero.stage.querySelector('.mqh-mobile-list');
    assert(phone, 'the active slide offers a mobile Favorite control');
    const keptFocus = f.document.activeElement === phone;
    phone.click();
    await f.flush();
    assert.equal(writes(), initial + 1, 'the mobile control can save');

    hero.render(hero.items.slice(1));
    assert.equal(phone.isConnected, false);
    phone.click();
    await f.flush();
    assert.equal(writes(), initial + 1, 'a control that changed layout retires with its lineup');
    assert.equal(phone, desktop, 'changing layout keeps the original control and its click ownership');
    assert(keptFocus, 'changing layout keeps keyboard focus on the Favorite control');
});

test('T-RACE-9 Favorite setup cannot attach a click handler after its lineup retires', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, oldLineup = hero.lineupLifetime;
    const item = hero.stage.firstElementChild._mqItem;
    const writes = () => f.requests.filter(row => row.options?.url.includes('/UserFavoriteItems/')).length;
    hero.render(hero.items.slice(1));
    assert.equal(oldLineup.signal.aborted, true);

    const initial = writes();
    const retired = f.favButton(item, 'mqh-hero-fav', false, false, true, oldLineup.signal);
    retired.click();
    await f.flush();
    assert.equal(writes(), initial, 'a control created for the retired lineup cannot save');

    const current = f.favButton(item, 'mqh-hero-fav', false, false, true, hero.lineupLifetime.signal);
    current.click();
    await f.flush();
    assert.equal(writes(), initial + 1, 'a control for the current lineup still saves');
});

test('T-RACE-9 a retired Featured Play control cannot refresh playback state', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, slide = hero.stage.firstElementChild, play = slide.querySelector('.mqh-btn--play');
    const item = slide._mqItem;
    const known = { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 };
    f.UserState.set(item, known);
    hero.render(hero.items.slice(1));
    assert.equal(play.isConnected, false);
    for (let index = 0; index < 5000; index++) f.UserState.set({ Id: 'retired-hero-' + index }, known);
    assert(f.UserState.read(item).__mqUnknown.includes('PlaybackPositionTicks'), 'the old control now needs a refresh');
    let reads = 0;
    f.client.getItem = async (_uid, id) => { if (id === item.Id) reads++; return null; };
    const click = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    play.dispatchEvent(click);
    await f.flush();
    assert.equal(reads, 0, 'a detached Play button cannot refresh old playback state');
    assert.equal(click.defaultPrevented, false);
    const action = play.getAttribute('data-action');
    assert(action, 'the old button still shows the action it originally offered');
    play._mqPaint();
    assert.equal(play.getAttribute('data-action'), action, 'a late refresh cannot repaint retired playback');
});

test('Featured Home and End move focus and reveal the selected dot within its own controls', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const dots = Array.from(hero.dots.children);
    assert(dots.length > 2, 'the fixture needs an interior selection');
    hero.dots.getBoundingClientRect = () => ({ left: 50, right: 150, width: 100 });
    dots[0].getBoundingClientRect = () => ({ left: 49.75, right: 65 });
    dots[1].getBoundingClientRect = () => ({ left: 80, right: 100 });
    dots.at(-1).getBoundingClientRect = () => ({ left: 140, right: 150.25 });
    const scrolls = [];
    hero.dots.scrollBy = options => scrolls.push([options.left, options.behavior]);
    hero.go(1);
    dots[1].focus();
    assert.deepEqual(scrolls, [], 'an in-view dot needs no scroll');

    for (const [key, index, distance] of [['End', dots.length - 1, 1], ['Home', 0, -1]]) {
        const event = new f.w.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        f.document.activeElement.dispatchEvent(event);
        assert.equal(hero.index, index, key + ' selects the expected title');
        assert(event.defaultPrevented, key + ' leaves document scrolling alone');
        assert.equal(f.document.activeElement, dots[index], key + ' keeps keyboard focus on the selected dot');
        assert.equal(dots[index].getAttribute('aria-selected'), 'true');
        assert.deepEqual(scrolls.splice(0), [[distance, 'auto']], key + ' reveals the dot even when clipped by a fraction');
    }
});

test('L-19 resizing Featured reveals its active dot and ignores queued work for retired strips', async t => {
    const observers = new Map();
    const f = await runtime(t, { home: true, beforeRun(w) {
        w.ResizeObserver = class {
            constructor(callback) { this.callback = callback; }
            observe(target) { this.target = target; observers.set(target, this); }
            disconnect() { observers.delete(this.target); }
        };
    } });
    const hero = f.Home.hero, strip = hero.dots, parent = hero.node.parentNode;
    let width = 100;
    strip.getBoundingClientRect = () => ({ left: 50, right: 50 + width, width });
    hero.go(1);
    const active = strip.children[hero.index];
    active.getBoundingClientRect = () => ({ left: 110 - strip.scrollLeft, right: 130 - strip.scrollLeft });
    assert.equal(active.getAttribute('aria-selected'), 'true');
    assert.equal(strip.scrollLeft, 0);
    assert(active.getBoundingClientRect().right <= strip.getBoundingClientRect().right, 'the selected dot starts inside the strip');
    const resize = nextWidth => {
        width = nextWidth;
        const observer = observers.get(strip);
        assert(observer, 'observe the actual Featured dot strip');
        f.w.setTimeout(() => observer.callback([{ target: strip }]), 16);
    };

    resize(60);
    assert(active.getBoundingClientRect().right > strip.getBoundingClientRect().right, 'narrower strip clips the active dot');
    await f.advance(16);
    assert.equal(strip.scrollLeft, 20);
    assert(active.getBoundingClientRect().right <= strip.getBoundingClientRect().right, 'resize scrolls just enough to reveal it');
    assert.equal(active.getAttribute('aria-selected'), 'true');

    resize(50);
    hero.node.remove();
    await f.advance(16);
    assert.equal(strip.scrollLeft, 20, 'queued resize cannot scroll a detached strip');

    parent.append(hero.node);
    resize(45);
    hero.destroy();
    assert.equal(observers.has(strip), false, 'destroy disconnects its strip observer');
    assert(hero.node.isConnected, 'queued callback must ignore even an attached retired strip');
    assert(active.getBoundingClientRect().right > strip.getBoundingClientRect().right);
    await f.advance(16);
    assert.equal(strip.scrollLeft, 20, 'queued resize cannot scroll a destroyed strip');
});

for (const cancellation of ['pointercancel', 'lostpointercapture']) {
    test(`Featured clears a ${cancellation} gesture before the next touch`, async t => {
        const f = await runtime(t, { home: true });
        const hero = f.Home.hero, initial = hero.index;
        pointer(f, hero, 'pointerdown', 1, 200);
        pointer(f, hero, cancellation, 1, 200);
        pointer(f, hero, 'pointerup', 1, 100);
        assert.equal(hero.index, initial, 'cancelled gesture cannot swipe');
        pointer(f, hero, 'pointerdown', 2, 100);
        pointer(f, hero, 'pointerup', 2, 100);
        assert.equal(hero.index, initial, 'new tap cannot use cancelled coordinates');
        assert.ok(!hero.suppressClick);
    });
}

test('Featured ignores competing pointers and completes the original swipe', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, initial = hero.index;
    visible(hero);
    pointer(f, hero, 'pointerdown', 1, 200);
    pointer(f, hero, 'pointerdown', 2, 80, 'pen');
    pointer(f, hero, 'pointercancel', 2, 80, 'pen');
    pointer(f, hero, 'lostpointercapture', 2, 80, 'pen');
    pointer(f, hero, 'pointerup', 2, 10, 'pen');
    pointer(f, hero, 'pointerup', 3, 10, 'mouse');
    assert.equal(hero.index, initial, 'other pointers cannot complete the gesture');
    pointer(f, hero, 'pointerup', 1, 100);
    assert.equal(hero.index, (initial + 1) % hero.items.length);
    assert.equal(hero.suppressClick, true);
});

test('M-4 Featured keeps click suppression through the most recent swipe deadline', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, initial = hero.index;
    visible(hero);
    const swipe = id => {
        pointer(f, hero, 'pointerdown', id, 200);
        pointer(f, hero, 'pointerup', id, 100);
    };
    const click = () => {
        const event = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
        hero.node.dispatchEvent(event);
        return event.defaultPrevented;
    };
    swipe(1);
    const retired = [...f.timers.values()].find(timer => timer.at === f.w.Date.now() + 350);
    assert(retired);
    await f.advance(200);
    swipe(2);
    assert.equal(hero.index, (initial + 2) % hero.items.length);
    retired.fn();
    assert.equal(hero.suppressClick, true, 'the first swipe callback cannot clear the second swipe protection');
    await f.advance(349);
    assert.equal(hero.suppressClick, true, 'the most recent swipe retains the original 350 ms protection');
    await f.advance(1);
    assert.equal(click(), false, 'normal clicks resume at the current swipe deadline');

    swipe(3);
    assert(click());
    swipe(4);
    assert(hero.suppressClick);
    hero.destroy();
    assert.equal(click(), false, 'retiring Featured releases its click protection');
});

test('Featured ignores a secondary pointer even when it arrives first', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, initial = hero.index;
    visible(hero);
    for (const kind of ['touch', 'pen']) {
        pointer(f, hero, 'pointerdown', 2, 200, kind, false);
        pointer(f, hero, 'pointerup', 2, 100, kind, false);
    }
    assert.equal(hero.index, initial);
    pointer(f, hero, 'pointerdown', 1, 200);
    pointer(f, hero, 'pointerup', 1, 100);
    assert.equal(hero.index, (initial + 1) % hero.items.length);
});

test('outside release, detached hero and blur clear the gesture without swiping', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, initial = hero.index, parent = hero.node.parentNode;
    visible(hero);
    pointer(f, hero, 'pointerdown', 1, 200);
    pointer(f, hero, 'pointerup', 1, 100, 'touch', true, f.document.body);
    pointer(f, hero, 'pointerdown', 2, 200);
    hero.node.remove();
    pointer(f, hero, 'pointerup', 2, 100);
    parent.append(hero.node);
    pointer(f, hero, 'pointerdown', 3, 200);
    f.w.dispatchEvent(new f.w.Event('blur'));
    pointer(f, hero, 'pointerup', 3, 100);
    assert.equal(hero.index, initial);
    assert.ok(!hero.suppressClick);
    pointer(f, hero, 'pointerdown', 4, 200);
    pointer(f, hero, 'pointerup', 4, 100);
    assert.equal(hero.index, (initial + 1) % hero.items.length);
});

test('Featured ignores an outside release retargeted to a captured child', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, initial = hero.index, child = hero.stage.firstElementChild;
    hero.node.getBoundingClientRect = () => ({ left: 50, right: 250, top: 50, bottom: 150, width: 200, height: 100 });
    pointer(f, hero, 'pointerdown', 1, 200, 'touch', true, child);
    pointer(f, hero, 'pointerup', 1, 20, 'touch', true, child);
    assert.equal(hero.index, initial);
    assert.ok(!hero.suppressClick);
    pointer(f, hero, 'pointerdown', 2, 200, 'touch', true, child);
    pointer(f, hero, 'pointerup', 2, 100, 'touch', true, child);
    assert.equal(hero.index, (initial + 1) % hero.items.length);
});

test('Featured cancels a gesture when its bounds disappear before release', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, initial = hero.index;
    visible(hero);
    pointer(f, hero, 'pointerdown', 1, 200);
    hero.node.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 });
    pointer(f, hero, 'pointerup', 1, 100);
    assert.equal(hero.index, initial);
    assert.ok(!hero.suppressClick);
    visible(hero);
    pointer(f, hero, 'pointerdown', 2, 200);
    pointer(f, hero, 'pointerup', 2, 100);
    assert.equal(hero.index, (initial + 1) % hero.items.length);
});

test('Featured removes document and window gesture listeners on completion and destroy', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero, active = new Map();
    for (const target of [f.document, f.w]) {
        const add = target.addEventListener, remove = target.removeEventListener;
        target.addEventListener = function (type, listener, options) {
            if (['pointerup', 'pointercancel', 'lostpointercapture', 'blur'].includes(type)) active.set(listener, (active.get(listener) || 0) + 1);
            return add.call(this, type, listener, options);
        };
        target.removeEventListener = function (type, listener, options) {
            if (active.has(listener)) active.set(listener, active.get(listener) - 1);
            return remove.call(this, type, listener, options);
        };
    }
    pointer(f, hero, 'pointerdown', 1, 200);
    pointer(f, hero, 'pointercancel', 1, 100);
    assert.deepEqual([...active.values()], [0]);
    pointer(f, hero, 'pointerdown', 2, 200);
    hero.destroy();
    assert.deepEqual([...active.values()], [0]);
    pointer(f, hero, 'pointerdown', 3, 200);
    assert.deepEqual([...active.values()], [0], 'destroyed hero cannot attach listeners again');
});

test('F-12 swipe click consumption and fresh pointerdown clear suppressClick for quick follow-up taps', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    visible(hero);
    const swipe = id => {
        pointer(f, hero, 'pointerdown', id, 200);
        pointer(f, hero, 'pointerup', id, 100);
    };

    swipe(1);
    assert.equal(hero.suppressClick, true);
    const synthetic = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    hero.node.dispatchEvent(synthetic);
    assert.equal(synthetic.defaultPrevented, true, 'the swipe synthetic click itself is suppressed');
    assert.equal(hero.suppressClick, false, 'consuming the synthetic click clears suppressClick');
    const info = hero.stage.children[hero.index].querySelector('.mqh-btn--info');
    let infoClicks = 0;
    info.addEventListener('click', () => { infoClicks++; });
    const followUp = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    info.dispatchEvent(followUp);
    assert.equal(followUp.defaultPrevented, false, 'quick tap after synthetic click is not swallowed');
    assert.equal(infoClicks, 1);

    swipe(2);
    assert.equal(hero.suppressClick, true);
    await f.advance(50);
    const control = hero.controls.querySelector('.mqh-dot') || hero.pauseButton;
    let controlClicks = 0;
    control.addEventListener('click', () => { controlClicks++; });
    pointer(f, hero, 'pointerdown', 3, 20, 'touch', true, control);
    assert.equal(hero.suppressClick, false, 'fresh pointerdown inside controls clears suppressClick immediately');
    const controlClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    control.dispatchEvent(controlClick);
    assert.equal(controlClick.defaultPrevented, false);
    assert.equal(controlClicks, 1);
});
