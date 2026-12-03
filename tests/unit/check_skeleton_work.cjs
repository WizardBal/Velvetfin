// Loading placeholders avoid track controls while loaded rows retain them.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setup } = require('../../tools/test_support.cjs');
const { runtime } = require('../../tools/dom_runtime.cjs');

function fixture() {
    const f = setup();
    const observers = [];
    f.context.ResizeObserver = class {
        constructor(callback) { this.callback = callback; this.disconnected = false; observers.push(this); }
        observe(node) { this.node = node; }
        disconnect() { this.disconnected = true; }
    };
    return { ...f, resizeObservers: observers };
}

// proves: VF-0478
test('VF-0478 skeletons preserve the row and card structure without interactive track work', () => {
    const f = fixture();
    for (const kind of ['landscape', 'poster', 'library', 'continue']) {
        const row = f.skeletonRow('example:' + kind, kind);
        assert.equal(row.getAttribute('data-row'), 'example:' + kind);
        assert.equal(row.getAttribute('aria-label'), '\u00a0');
        assert(row.classList.contains('mqh-row'));
        assert(row.classList.contains('mqh-row--' + kind));
        assert(row.classList.contains('mqh-skel'));
        // Continue Watching stays landscape even in the default vertical orientation.
        assert.equal(row.classList.contains('mqh-row--landscape'), kind === 'landscape' || kind === 'continue');
        assert.equal(row.classList.contains('mqh-row--poster'), kind !== 'library' && kind !== 'continue');
        assert.equal(row.querySelector('.mqh-row-title').textContent, '\u00a0');
        assert.equal(row.querySelector('.mqh-row-title').style.opacity, '0');
        assert.equal(row.querySelector('.mqh-viewport').children.includes(row._track), true);
        assert.equal(row._track.getAttribute('role'), 'list');
        assert.equal(row._track.children.length, 8);
        for (const card of row._track.children) {
            assert(card.classList.contains('mqh-card'));
            assert(card.classList.contains('mqh-card--' + kind));
            assert(card.querySelector('.mqh-art'));
        }
        assert.equal(row.querySelectorAll('.mqh-arrow').length, 0, 'placeholder must not allocate arrow controls');
        assert.equal(row._track.listeners.get('scroll')?.size || 0, 0);
        assert.equal(row._track._mqResizeObserver, undefined);
        f.releaseTracks(row);
    }
    assert.equal(f.resizeObservers.length, 0, 'placeholder must not allocate resize observers');
});

test('VF-0478 loaded rows retain arrow paging, scroll and resize sync, and observer cleanup', () => {
    const f = fixture();
    const row = f.buildRow('loaded', 'landscape', 'Loaded');
    f.document.body.append(row);
    const track = row._track;
    const prev = row.querySelector('.mqh-arrow--prev');
    const next = row.querySelector('.mqh-arrow--next');
    assert(prev && next);
    assert.equal(f.resizeObservers.length, 1);
    const observer = f.resizeObservers[0];
    assert.equal(observer.node, track);
    track.clientWidth = 400;
    track.scrollWidth = 1200;
    track.scrollLeft = 0;
    let scroll;
    track.scrollBy = value => { scroll = value; };
    next.emit('click');
    assert.equal(scroll.left, 340);
    track.scrollLeft = 300;
    track.emit('scroll');
    assert.equal(prev.hidden, false);
    assert.equal(next.hidden, false);
    track.scrollLeft = 800;
    observer.callback([{ target: track, contentRect: { width: 400 } }]);
    assert.equal(next.hidden, true);
    f.releaseTracks(row);
    assert.equal(observer.disconnected, true);
    assert.equal(track._mqResizeObserver, null);
    row.remove();
    scroll = undefined;
    prev.emit('click');
    next.emit('click');
    assert.equal(scroll, undefined, 'released arrow callbacks do not page a detached row');
    track.scrollLeft = 0;
    track.emit('scroll');
    assert.equal(next.hidden, true, 'released scroll callback leaves the detached row alone');
});

test('row arrow sync reads geometry before writing and leaves settled attributes alone', () => {
    const f = fixture();
    const row = f.buildRow('loaded', 'landscape', 'Loaded');
    f.document.body.append(row);
    const track = row._track;
    const events = [];
    let position = 0;
    Object.defineProperties(track, {
        scrollLeft: { get() { return position; } },
        clientWidth: { get() { events.push('read width'); return 400; } },
        scrollWidth: { get() { events.push('read range'); return 1200; } },
    });
    const prev = row.querySelector('.mqh-arrow--prev');
    const next = row.querySelector('.mqh-arrow--next');
    for (const [name, arrow] of [['previous', prev], ['next', next]]) {
        // The fixture does not reflect the hidden attribute onto the property.
        let hidden = arrow.getAttribute('hidden') !== null;
        Object.defineProperty(arrow, 'hidden', {
            get() { return hidden; },
            set(value) {
                hidden = value;
                events.push(`${name} hidden = ${value}`);
            },
        });
    }
    const observer = f.resizeObservers[0];
    const resize = () => observer.callback([{ target: track, contentRect: { width: 400 } }]);
    resize();
    assert.deepEqual(events.splice(0), ['read width', 'read range']);
    track.emit('scroll');
    assert.deepEqual(events.splice(0), ['read width', 'read range']);
    position = -800;
    track.emit('scroll');
    assert.deepEqual(events.splice(0), ['read width', 'read range', 'previous hidden = false', 'next hidden = true']);
    assert.equal(prev.hidden, false);
    assert.equal(next.hidden, true);
});

for (const withObserver of [true, false]) {
    test(`new rows initialize arrows with ${withObserver ? 'the resize observer' : 'the animation frame fallback'}`, async t => {
        const resized = new Map();
        const f = await runtime(t, { beforeRun(w) {
            if (!withObserver) return;
            w.ResizeObserver = class {
                constructor(callback) { this.callback = callback; }
                observe(node) { resized.set(node, this.callback); }
                disconnect() {}
            };
        } });
        const frames = [];
        f.w.requestAnimationFrame = callback => frames.push(callback);
        const placeholder = f.skeletonRow('latest', 'landscape');
        f.document.body.append(placeholder);

        const row = f.fillRow(placeholder, 'latest', 'landscape', 'Latest', f.movies.slice(0, 1));
        const track = row._track;
        const next = row.querySelector('.mqh-arrow--next');
        let width = 0, measurements = 0;
        Object.defineProperties(track, {
            clientWidth: { get() { measurements++; return width; } },
            scrollWidth: { get() { return width ? 200 : 0; } }
        });
        assert.equal(frames.length, withObserver ? 0 : 1);
        assert.equal(resized.has(track), withObserver);

        if (withObserver) {
            const onResize = resized.get(track);
            onResize([{ target: track, contentRect: { width } }]);
            assert.equal(measurements, 0, 'a collapsed track needs no measurements or arrow updates');
            assert.equal(next.hidden, false);
            width = 400;
            onResize([{ target: track, contentRect: { width } }]);
        } else {
            width = 400;
            frames[0]();
        }
        assert.equal(next.hidden, true, 'an initially short row has no next page');
        assert.equal(row.querySelector('.mqh-arrow--prev').hidden, true);
    });
}
