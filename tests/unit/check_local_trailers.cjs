'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { DEFAULT_TRAILER, withLocalTrailer, localTrailerResponse } = require('../helpers/local-trailer-fixture.cjs');

test('U-06 Hero reveals local Trailer button for warmed slides, defers cold slides 2+, and reuses cache', async t => {
    const trailerRsp = localTrailerResponse({
        show0: [DEFAULT_TRAILER],
        show4: [{ ...DEFAULT_TRAILER, Id: 'trailer-show4', Name: 'Show 4 Trailer' }]
    });
    const f = await runtime(t, { config: { heroSeconds: 0 }, response: trailerRsp });
    const root = f.el('div');
    f.document.body.append(root);
    const hero = new f.Hero(root);
    root.append(hero.node);
    t.after(() => hero.destroy());

    const lineup = f.series.slice(0, 6).map((item, idx) =>
        idx === 0 || idx === 4 ? withLocalTrailer(item) : item
    );
    hero.render(lineup);
    await f.flush();

    // Only warmed slide show0 (not cold show4) requested /LocalTrailers on startup.
    assert.deepEqual(trailerRsp.calls.map(c => c.itemId), ['show0']);
    const slides = Array.from(hero.stage.children);
    const trailer0 = slides[0].querySelector('.mqh-btn--trailer');
    assert(trailer0, 'warmed slide mounts Trailer button');
    assert.equal(trailer0.hidden, false);
    assert(trailer0.classList.contains('itemAction'));
    assert.equal(trailer0.getAttribute('data-action'), 'play');
    assert.equal(trailer0.getAttribute('data-id'), 'trailer-1');
    assert.equal(trailer0.getAttribute('data-type'), 'Trailer');
    assert.equal(trailer0.getAttribute('data-mediatype'), 'Video');
    assert.equal(trailer0.getAttribute('data-serverid'), 'server');
    assert.equal(slides[1].querySelector('.mqh-btn--trailer'), null, 'item without LocalTrailerCount omits button');

    const trailer4Before = slides[4].querySelector('.mqh-btn--trailer');
    assert(trailer4Before && trailer4Before.hidden, 'cold slide 4 keeps Trailer hidden before warm');

    hero.go(4);
    await f.flush();
    assert.deepEqual(trailerRsp.calls.map(c => c.itemId), ['show0', 'show4']);
    assert.equal(trailer4Before.hidden, false);
    assert.equal(trailer4Before.getAttribute('data-id'), 'trailer-show4');

    // Revisiting show0 uses cached result with no duplicate HTTP call.
    hero.go(0);
    await f.flush();
    assert.equal(trailerRsp.calls.length, 2);
});

test('U-06 Preview reveals local Trailer icon for initial and hydrated items, keeping 5-button layout when absent', async t => {
    const trailerRsp = localTrailerResponse({
        movie0: [DEFAULT_TRAILER],
        movie2: [{ ...DEFAULT_TRAILER, Id: 'trailer-2' }]
    });
    const f = await runtime(t, { home: true, response: trailerRsp });

    // 1. Item without LocalTrailerCount keeps exact 5 buttons and zero trailer requests.
    const plainCard = f.document.querySelector('.mqh-row .mqh-card[data-id="movie1"]:not(.mqh-card--library)');
    assert(plainCard);
    f.Pop.open(plainCard);
    await f.flush();
    assert.equal(f.Pop.node.querySelectorAll('.mqh-pop-actions .mqh-icon').length, 5);
    assert.equal(f.Pop.node.querySelector('.mqh-icon--trailer'), null);
    assert.equal(trailerRsp.calls.length, 0);
    f.Pop.close(true);

    // 2. Item with LocalTrailerCount > 0 initially adds .mqh-icon--trailer right after .mqh-icon--play.
    const movie0 = withLocalTrailer(f.movies[0]);
    f.remember(movie0);
    const card0 = f.document.querySelector('.mqh-row .mqh-card[data-id="movie0"]:not(.mqh-card--library)');
    assert(card0);
    f.Pop.open(card0);
    await f.flush();
    const pop0 = f.Pop.node;
    const play0 = pop0.querySelector('.mqh-icon--play');
    const trailerBtn0 = pop0.querySelector('.mqh-icon--trailer');
    assert(trailerBtn0, 'Preview mounts local trailer button');
    assert.equal(play0.nextElementSibling, trailerBtn0, 'Trailer sits immediately after Play');
    assert(trailerBtn0.classList.contains('itemAction'));
    assert.equal(trailerBtn0.getAttribute('data-action'), 'play');
    assert.equal(trailerBtn0.getAttribute('data-id'), 'trailer-1');
    assert.deepEqual(trailerRsp.calls.map(c => c.itemId), ['movie0']);
    f.Pop.close(true);
    assert(!trailerBtn0.classList.contains('itemAction'), 'closing Preview retires itemAction');

    // 3. Item hydrated later via getItem (no LocalTrailerCount initially) gains trailer button via updateInfo.
    const card2 = f.buildCard({ ...f.movies[2], Id: 'movie2', LocalTrailerCount: 0, Overview: '' }, 'landscape');
    f.Home.root.append(card2);
    f.Pop.root = f.Home.root;
    f.client.getItem = async () => withLocalTrailer(f.movies[2], [{ ...DEFAULT_TRAILER, Id: 'trailer-2' }]);
    f.Pop.open(card2);
    await f.flush();
    const pop2 = f.Pop.node;
    const trailerBtn2 = pop2.querySelector('.mqh-icon--trailer');
    assert(trailerBtn2, 'Hydrated LocalTrailerCount reveals Trailer in open Preview');
    assert.equal(trailerBtn2.getAttribute('data-id'), 'trailer-2');
});

test('U-06 Details reveals local Trailer button in slot without altering collection buttons and restores cleanly', async t => {
    const trailerRsp = localTrailerResponse({ movie0: [DEFAULT_TRAILER] });
    const f = await runtime(t, { response: trailerRsp });
    const page = f.document.getElementById('itemDetailPage');

    f.Details.prepare(page, { id: 'movie0' });
    f.Details.apply(withLocalTrailer(f.movies[0]));
    await f.flush();

    const collections = Array.from(page.querySelectorAll('.mq-detail-collections .mq-detail-collection-button'));
    assert(!collections.some(btn => btn.classList.contains('mq-detail-trailer-button')), 'Details collections list remains unchanged');

    const slot = page.querySelector('.mq-detail-trailer-slot');
    const trailer = page.querySelector('.mq-detail-trailer-button');
    assert(slot && slot.hidden === false, 'trailer slot becomes visible when resolved');
    assert(trailer, 'Details trailer button mounts inside slot');
    assert(trailer.classList.contains('itemAction'));
    assert.equal(trailer.getAttribute('data-action'), 'play');
    assert.equal(trailer.getAttribute('data-id'), 'trailer-1');
    assert.equal(trailer.getAttribute('data-type'), 'Trailer');
    assert.equal(trailer.getAttribute('data-mediatype'), 'Video');
    assert.equal(trailer.getAttribute('data-serverid'), 'server');

    f.Details.restore(page);
    assert.equal(page.querySelector('.mq-detail-trailer-slot'), null, 'restoreDetailsLayout removes trailer slot');
});

test('U-06 RemoteTrailers-only, empty results, errors, and stale actor switches never expose or fetch local trailers', async t => {
    let shouldFail = false;
    let holdResolve;
    const rsp = localTrailerResponse({
        emptyItem: [],
        errorItem: () => {
            if (shouldFail) throw new Error('local trailer endpoint error');
            return [DEFAULT_TRAILER];
        },
        slowItem: () => new Promise(resolve => { holdResolve = resolve; })
    });
    const f = await runtime(t, { config: { heroSeconds: 0 }, response: rsp });

    // RemoteTrailers with LocalTrailerCount = 0 makes zero requests across Hero, Preview, Details.
    const remoteOnly = {
        ...f.movies[0],
        Id: 'remote-only',
        LocalTrailerCount: 0,
        RemoteTrailers: [{ Url: 'https://example.invalid/watch?v=1' }]
    };
    f.remember(remoteOnly);

    const root = f.el('div');
    f.document.body.append(root);
    const hero = new f.Hero(root);
    root.append(hero.node);
    t.after(() => hero.destroy());
    hero.render([remoteOnly]);
    await f.flush();
    assert.equal(hero.stage.querySelector('.mqh-btn--trailer'), null);
    assert.equal(rsp.calls.length, 0);

    const page = f.document.getElementById('itemDetailPage');
    f.Details.prepare(page, { id: 'remote-only' });
    f.Details.apply(remoteOnly);
    await f.flush();
    assert.equal(page.querySelector('.mq-detail-trailer-button'), null);
    assert.equal(rsp.calls.length, 0);

    // Empty response keeps slot hidden.
    f.Details.prepare(page, { id: 'emptyItem' });
    f.Details.apply(withLocalTrailer({ ...f.movies[1], Id: 'emptyItem' }, [DEFAULT_TRAILER]));
    await f.flush();
    assert.equal(page.querySelector('.mq-detail-trailer-slot').hidden, true);
    assert.equal(page.querySelector('.mq-detail-trailer-button'), null);

    // Failed read keeps slot hidden without unhandled rejection, and retries cleanly on next open.
    shouldFail = true;
    f.Details.prepare(page, { id: 'errorItem' });
    f.Details.apply(withLocalTrailer({ ...f.movies[2], Id: 'errorItem' }, [DEFAULT_TRAILER]));
    await f.flush();
    assert.equal(page.querySelector('.mq-detail-trailer-slot').hidden, true);
    assert.equal(page.querySelector('.mq-detail-trailer-button'), null);

    shouldFail = false;
    f.Details.syncLayout(page);
    await f.flush();
    assert.equal(page.querySelector('.mq-detail-trailer-slot').hidden, false);
    assert.equal(page.querySelector('.mq-detail-trailer-button')?.getAttribute('data-id'), 'trailer-1');

    // Actor switch while in-flight discards stale trailer resolution.
    f.Details.prepare(page, { id: 'slowItem' });
    f.Details.apply(withLocalTrailer({ ...f.movies[3], Id: 'slowItem' }, [DEFAULT_TRAILER]));
    f.setUser('other-viewer');
    holdResolve([DEFAULT_TRAILER]);
    await f.flush();
    assert.equal(page.querySelector('.mq-detail-trailer-button'), null, 'stale actor response cannot mount trailer button');
    assert.equal(page.querySelector('.mq-detail-trailer-slot')?.hidden, true, 'trailer slot remains hidden after stale response');
    for (const tick of f.intervals) tick();
    await f.flush();
    f.Details.syncLayout(page);
    assert.equal(page.querySelector('.mq-detail-trailer-slot'), null, 'stale actor cleanup restores page cleanly');
});
