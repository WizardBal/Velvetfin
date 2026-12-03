const { within } = require('../../tools/test_support.cjs');
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const gate = () => {
    let resolve, reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
};

test('F-13 a favorite known from the native card is removed on the first click', async t => {
    const f = await runtime(t), requests = [];
    const item = { ...f.movies[0], Id: 'unhydrated-favorite', UserData: { IsFavorite: true } };
    const button = f.favButton(item, 'mqh-icon');
    f.document.body.append(button);
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert(!f.UserState.values.has(item.Id), 'the native card is the only source of the current value');
    f.client.ajax = async request => { requests.push(request.type); return {}; };
    button.click();
    await f.flush();
    assert.deepEqual(requests, ['DELETE']);
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.equal(item.UserData.IsFavorite, false);
});

test('M-5 repainting Favorites reads its field once without reading playback metadata', async t => {
    const f = await runtime(t);
    let favoriteReads = 0, playbackReads = 0;
    const item = { ...f.movies[0], Id: 'favorite-repaint', UserData: {
        get IsFavorite() { favoriteReads++; return true; },
        get PlaybackPositionTicks() { playbackReads++; return 12345678; }
    } };
    const button = f.favButton(item, 'mqh-icon');
    favoriteReads = playbackReads = 0;
    button._mqPaint();
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(favoriteReads, 1);
    assert.equal(playbackReads, 0);
});

for (const heart of [false, true]) {
    test(`M-5 repainting ${heart ? 'Favorites' : 'My List'} keeps unchanged artwork and label nodes`, async t => {
        const f = await runtime(t);
        const item = { ...f.movies[0], Id: 'favorite-layout', UserData: { IsFavorite: false } };
        const button = f.favButton(item, 'mqh-icon', true, heart);
        f.document.body.append(button);
        const graphic = button.querySelector('svg'), label = button.querySelector('span');
        assert(graphic && label);

        button._mqPaint();
        assert(button.querySelector('svg') === graphic, 'an unchanged repaint keeps the existing icon');
        assert(button.querySelector('span') === label, 'an unchanged repaint keeps the existing label');

        button._mqSetLayout('mqh-icon', false);
        assert(button.querySelector('svg') === graphic);
        assert.equal(button.querySelector('span'), null);
        button._mqSetLayout('mqh-icon', true);
        const restoredLabel = button.querySelector('span');
        assert.equal(restoredLabel.textContent, 'My List');
        assert(button.querySelector('svg') === graphic);

        f.UserState.set(item, { IsFavorite: true });
        button._mqPaint();
        assert.equal(button.getAttribute('aria-pressed'), 'true');
        assert.equal(button.querySelector('svg') === graphic, heart, 'only the plus/check glyph depends on the selection');
        assert(button.querySelector('span') === restoredLabel, 'a selection change leaves the current label intact');
    });
}

for (const field of ['IsFavorite', 'Played']) for (const outcome of ['success', 'failure']) {
    test('F-13 reopening a stale preview preserves a pending ' + field + ' write through refresh and ' + outcome, async t => {
        const f = await runtime(t, { beforeRun: (_w, client) => {
            delete client.subscribe;
            client.isWebSocketOpen = () => false;
        } });
        const save = gate(), saveEntered = gate(), refresh = gate(), refreshEntered = gate();
        try {
            const seed = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
            f.client.getJSON = async () => ({ Items: [seed] });
            const [item] = await f.Data.query({});
            const stale = { ...item, UserData: { ...item.UserData } };
            const first = f.Pop.build(item); f.document.body.append(first);
            const favorite = preview => preview.querySelector('.mqh-pop-actions [aria-label="Favorites"]');
            const watched = preview => preview.querySelector('.mqh-watched');
            const control = field === 'IsFavorite' ? favorite : watched;
            const other = field === 'IsFavorite' ? 'Played' : 'IsFavorite';
            const assertField = (preview, key, value) => {
                if (key === 'IsFavorite') assert.equal(favorite(preview).getAttribute('aria-pressed'), String(value));
                else assert.equal(watched(preview).getAttribute('aria-label'), value ? 'Mark as unwatched' : 'Mark as watched');
            };
            await f.advance(31000);
            let writes = 0, reads = 0;
            const holdSave = async () => { writes++; saveEntered.resolve(); return save.promise; };
            if (field === 'IsFavorite') f.client.ajax = holdSave;
            else f.client.markPlayed = holdSave;
            f.client.getItem = async (uid, id) => {
                reads++; assert.equal(uid, 'viewer'); assert.equal(id, item.Id);
                refreshEntered.resolve(); return refresh.promise;
            };
            const initiating = control(first); initiating.click(); await within(saveEntered.promise, 10000, 'Waiting for saveEntered.promise in check_user_state_ui.cjs');
            assert(initiating.disabled, 'the initiating control stays pending until the server settles');
            assertField(first, field, true);

            const reopened = f.Pop.build(stale); f.document.body.append(reopened);
            await within(refreshEntered.promise, 10000, 'Waiting for refreshEntered.promise in check_user_state_ui.cjs');
            assert.equal(reads, 1, 'the reopened playback and state controls share one item refresh');
            // The read contradicts the retained, confirmed value of the pending
            // field. It may publish the independent field, but cannot confirm this
            // write before its own response arrives.
            refresh.resolve({ ...seed, UserData: { IsFavorite: true, Played: true, PlaybackPositionTicks: 0 } });
            await f.flush();
            assert.equal(writes, 1);
            assert(initiating.disabled);
            assertField(first, field, true);
            assertField(reopened, field, false);
            for (const preview of [first, reopened]) assertField(preview, other, true);

            if (outcome === 'success') save.resolve({});
            else save.reject(Error('write unavailable'));
            await f.flush();
            assert.equal(initiating.disabled, false);
            for (const preview of [first, reopened]) {
                assertField(preview, field, outcome === 'success');
                assertField(preview, other, true);
            }
            assert.equal(reads, 1, 'settling a protected write needs no extra reconciliation read');
        } finally {
            // Settle button callbacks before runtime's teardown closes jsdom,
            // including when an assertion above fails with a save held open.
            save.resolve({}); refresh.resolve(null); await f.flush();
        }
    });
}

async function playbackFixture(t) {
    let notify;
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.subscribe = (types, handler) => {
            if (types.includes('UserDataChanged')) notify = handler;
            return () => {};
        };
    } });
    assert(notify, 'the signed-in actor owns a Jellyfin user-data subscription');
    const item = { ...f.movies[0], ProductionYear: null, RunTimeTicks: 36000000000,
        UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0, PlayedPercentage: 0 } };
    f.client.getJSON = async () => ({ Items: [item] });
    await f.Data.query({});
    const update = async (ticks, percentage) => {
        notify({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id,
            PlaybackPositionTicks: ticks, PlayedPercentage: percentage }] } });
        await f.flush();
    };
    return { ...f, item, update };
}

test('F-13 a visible preview changes Play to Resume and back with its progress and remaining text', async t => {
    const f = await playbackFixture(t);
    const preview = f.Pop.build(f.item); f.document.body.append(preview);
    const play = preview.querySelector('.mqh-icon--play'), art = preview.querySelector('.mqh-art');
    const runtimeText = [...preview.querySelectorAll('.mqh-meta > span')].find(node => node.textContent === '1h');
    assert(runtimeText);
    assert.equal(play.getAttribute('data-action'), 'play');
    assert.equal(play.getAttribute('aria-label'), 'Play Movie 0');
    assert.equal(art.querySelector('.mqh-bar'), null);
    assert.equal(art.classList.contains('has-progress'), false);

    await f.update(9000000000, 25);
    assert.equal(play.getAttribute('data-action'), 'resume');
    assert.equal(play.getAttribute('aria-label'), 'Resume Movie 0');
    assert.equal(play.getAttribute('data-positionticks'), '9000000000');
    assert.equal(parseFloat(art.querySelector('.mqh-bar > i').style.width), 25);
    assert.equal(art.classList.contains('has-progress'), true);
    assert.equal(runtimeText.textContent, '45m left');

    await f.update(0, 0);
    assert.equal(play.getAttribute('data-action'), 'play');
    assert.equal(play.getAttribute('aria-label'), 'Play Movie 0');
    assert.equal(play.getAttribute('data-positionticks'), null, 'resetting progress removes the native resume position');
    assert.equal(art.querySelector('.mqh-bar'), null);
    assert.equal(art.classList.contains('has-progress'), false);
    assert.equal(runtimeText.textContent, '1h');
    assert.equal(preview.textContent.includes('left'), false, 'the previous remaining time is removed');
});

test('F-13 a visible Continue card adds and removes its progress and remaining subtitle', async t => {
    const f = await playbackFixture(t);
    const card = f.cardsFor([f.item], 'continue')[0]; f.document.body.append(card);
    const hit = card.querySelector('.mqh-hit'), art = card.querySelector('.mqh-art');
    const subtitle = () => card.querySelector('.mqh-meta-line > span');
    assert.equal(art.querySelector('.mqh-bar'), null);
    assert.equal(subtitle(), null);

    await f.update(9000000000, 25);
    assert.equal(hit.getAttribute('data-action'), 'resume');
    assert.equal(card.getAttribute('data-positionticks'), '9000000000');
    assert.equal(parseFloat(art.querySelector('.mqh-bar > i').style.width), 25);
    assert.equal(art.classList.contains('has-progress'), true);
    assert.equal(subtitle().textContent, '45m left');

    const bar = art.querySelector('.mqh-bar'), remaining = subtitle();
    const changes = [];
    const observer = new f.w.MutationObserver(records => changes.push(...records));
    observer.observe(card, { attributes: true, childList: true, subtree: true, characterData: true });
    try {
        await f.update(9000000001, 25);
    } finally {
        changes.push(...observer.takeRecords());
        observer.disconnect();
    }
    assert.equal(card.getAttribute('data-positionticks'), '9000000001', 'the native resume target still receives the exact new position');
    assert.equal(art.querySelector('.mqh-bar'), bar, 'the unchanged progress bar keeps its DOM node');
    assert.equal(subtitle(), remaining, 'the unchanged subtitle keeps its DOM node');
    assert.deepEqual(changes.filter(record => record.target !== hit || record.attributeName === 'data-action')
        .map(record => [record.type, record.attributeName]), [['attributes', 'data-positionticks']]);

    await f.update(18000000000, 50);
    assert.equal(art.querySelector('.mqh-bar'), bar, 'changed progress updates the same bar');
    assert.equal(parseFloat(bar.querySelector('i').style.width), 50);
    assert.equal(subtitle(), remaining);
    assert.equal(subtitle().textContent, '30m left');

    await f.update(0, 0);
    assert.equal(card.getAttribute('data-positionticks'), null, 'resetting progress removes the native resume position');
    assert.equal(art.querySelector('.mqh-bar'), null);
    assert.equal(art.classList.contains('has-progress'), false);
    assert.equal(subtitle(), null, 'a movie without a year has no stale remaining subtitle after its progress resets');
});
