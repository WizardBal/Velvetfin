const { within } = require('../../tools/test_support.cjs');
'use strict';
// Candidate-only regressions. They intentionally fail until the F-13
// eviction and subscription lifecycle gaps have been addressed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('M-5 time-left and progress read only the current playback fields', async t => {
    const f = await runtime(t);
    const minute = 600000000;
    let favoriteReads = 0;
    const item = { ...f.movies[0], RunTimeTicks: 100 * minute, UserData: {
        PlaybackPositionTicks: 30 * minute,
        PlayedPercentage: 45,
        get IsFavorite() { favoriteReads++; return true; }
    } };
    assert.equal(f.remaining(item), '1h 10m left');
    assert.equal(f.progress(item), 45);
    assert.equal(favoriteReads, 0, 'playback formatting does not project the favorite');

    f.UserState.set({ Id: item.Id }, { PlaybackPositionTicks: 60 * minute, PlayedPercentage: 0 });
    assert.equal(f.remaining(item), '40m left');
    assert.equal(f.progress(item), 60);
    f.setUser('other');
    assert.equal(f.remaining(item), '');
    assert.equal(f.progress(item), 0);
    assert.equal(favoriteReads, 0);
});

test('M-5 native resume attributes read only the current playback position', async t => {
    const f = await runtime(t);
    let unrelatedReads = 0;
    const item = { ...f.movies[0], UserData: { PlaybackPositionTicks: 600000000 } };
    Object.defineProperty(item.UserData, 'IsFavorite', {
        enumerable: true,
        get() { unrelatedReads++; return true; }
    });
    assert.equal(f.shortcutAttrs(item)['data-positionticks'], '600000000');
    assert.equal(unrelatedReads, 0, 'resume attributes do not project unrelated card state');

    f.UserState.set({ Id: item.Id }, { PlaybackPositionTicks: 0 });
    assert.equal(f.shortcutAttrs(item)['data-positionticks'], undefined, 'the newer zero clears an older resume position');
    f.setUser('other');
    assert.equal(f.shortcutAttrs(item)['data-positionticks'], undefined, 'a retired account cannot supply a resume position');
    assert.equal(unrelatedReads, 0);
});

test('F-13 an evicted resume position cannot turn the preview action into Play while refresh is pending', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null));
    const current = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 } };
    const staleCopy = { ...current, UserData: { ...current.UserData } };
    f.UserState.set(current, { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'resume-filler-' + i }, { Played: true });
    f.client.getItem = async () => held.promise;
    const preview = f.Pop.build(staleCopy); f.document.body.append(preview);
    const play = preview.querySelector('.mqh-pop-actions .mqh-icon--play'); assert(play);
    assert(play.disabled || play.getAttribute('data-action') !== 'play', 'unknown resume data must not activate Play from the beginning');
});

test('F-13 a known unwatched value cannot expose an unknown stale episode count', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null));
    const item = { ...f.series[0], UserData: { Played: false, UnplayedItemCount: 4 } };
    f.UserState.set(item, { Played: false, UnplayedItemCount: 4 });
    f.client.getItem = async () => held.promise;
    const count = f.el('span', { class: 'mqh-native-count', text: '4' });
    const watched = f.watchedButton(item), preview = f.el('div', { class: 'mqh-pop' }, count, watched);
    f.document.body.append(preview);
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'count-filler-' + i }, { Played: true });
    f.UserState.set(item, { Played: false });
    assert.equal(watched.getAttribute('aria-label'), 'Mark as watched'); assert.equal(watched.getAttribute('aria-pressed'), null);
    assert(count.hidden, 'an unknown count must not retain a stale visible badge');
});

test('F-13 a late-available websocket API is subscribed without requiring navigation', async t => {
    const subscriptions = [];
    const f = await runtime(t, { beforeRun: (_w, client) => { delete client.subscribe; } });
    f.client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    // The runtime fixture records each existing monitor interval. No navigation
    // or explicit watchClient call occurs after the SDK gains subscribe().
    for (const tick of f.intervals) tick();
    assert(subscriptions.some(entry => entry.types.includes('UserDataChanged')), 'the stable signed-in session eventually subscribes');
});

test('F-13 a null playback position is not treated as confirmed zero', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null));
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: null, PlayedPercentage: null } };
    f.UserState.set(item, { IsFavorite: false, Played: false, PlaybackPositionTicks: null, PlayedPercentage: null });
    f.client.getItem = async () => held.promise;
    const preview = f.Pop.build(item); f.document.body.append(preview);
    const play = preview.querySelector('.mqh-pop-actions .mqh-icon--play'); assert(play);
    assert(play.disabled || !['play', 'resume'].includes(play.getAttribute('data-action')), 'null playback position must not default to zero');
});

test('F-13 an evicted Continue card defers native resume until its position is refreshed', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null));
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 } };
    const old = { ...item, UserData: { ...item.UserData } };
    f.UserState.set(item, { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'continue-filler-' + i }, { Played: true });
    f.client.getItem = async () => held.promise;
    const card = f.cardsFor([old], 'continue')[0]; f.document.body.append(card);
    const hit = card.querySelector('.mqh-hit'); assert(hit);
    assert(hit.disabled || !hit.classList.contains('itemAction') || !['resume', 'play'].includes(hit.getAttribute('data-action')),
        'native dispatch must not default an unknown resume position to zero');
    held.resolve({ ...item, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 } }); await f.flush();
    assert.equal(hit.getAttribute('data-action'), 'resume');
    assert.equal(hit.getAttribute('data-positionticks') || card.getAttribute('data-positionticks'), '600000000');
});

test('F-13 an evicted Featured item defers native playback until its position is refreshed', async t => {
    const f = await runtime(t), held = gate(); t.after(() => held.resolve(null));
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 } };
    const old = { ...item, UserData: { ...item.UserData } };
    f.UserState.set(item, { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'hero-filler-' + i }, { Played: true });
    f.client.getItem = async () => held.promise;
    const hero = new f.Hero(f.document.body); t.after(() => hero.destroy());
    f.document.body.append(hero.node); const slide = hero.slide(old, 0); hero.stage.append(slide);
    const play = slide.querySelector('.mqh-btn--play'); assert(play);
    assert(play.disabled || !play.classList.contains('itemAction') || !['resume', 'play'].includes(play.getAttribute('data-action')),
        'Featured cannot offer Play from zero for an unknown position');
    held.resolve({ ...item, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 600000000 } }); await f.flush();
    assert.equal(play.getAttribute('data-action'), 'resume');
    assert.equal(play.getAttribute('data-positionticks'), '600000000');
});

test('F-13 an older Series hydration cannot replace its newer next-up episode target', async t => {
    const f = await runtime(t), seriesRead = gate(), entered = gate(), nextUp = gate();
    t.after(() => { seriesRead.resolve(null); nextUp.resolve(null); });
    const series = { ...f.series[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const old = { ...series, UserData: { ...series.UserData } };
    f.UserState.set(series, { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'series-filler-' + i }, { Played: true });
    f.client.getItem = async (_uid, id) => { if (id === series.Id) { entered.resolve(); return seriesRead.promise; } return null; };
    f.Data.nextUpFor = () => nextUp.promise;
    const popup = f.Pop.build(old); f.document.body.append(popup);
    const play = popup.querySelector('.mqh-pop-actions .mqh-icon--play'); assert(play); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_playback.cjs');
    const episode = { ...f.episode, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 300000000 } };
    f.client.getJSON = async () => ({ Items: [episode] });
    const [freshEpisode] = await f.Data.query({}); nextUp.resolve(freshEpisode); await f.flush();
    assert.equal(play.getAttribute('data-id'), episode.Id);
    assert.equal(play.getAttribute('data-action'), 'resume');
    assert.equal(play.getAttribute('data-positionticks'), '300000000');
    seriesRead.resolve({ ...series, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(play.getAttribute('data-id'), episode.Id, 'late Series status cannot replace the episode target');
    assert.equal(play.getAttribute('data-action'), 'resume');
    assert.equal(play.getAttribute('data-positionticks'), '300000000');
});

test('F-13 Featured retains a newer next-up target when old Series hydration completes', async t => {
    const f = await runtime(t), seriesRead = gate(), entered = gate(), nextUp = gate();
    t.after(() => { seriesRead.resolve(null); nextUp.resolve(null); });
    const series = { ...f.series[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const old = { ...series, UserData: { ...series.UserData } };
    f.UserState.set(series, { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 });
    for (let i = 0; i < 5000; i++) f.UserState.set({ Id: 'hero-series-filler-' + i }, { Played: true });
    f.client.getItem = async (_uid, id) => { if (id === series.Id) { entered.resolve(); return seriesRead.promise; } return null; };
    f.Data.nextUpFor = () => nextUp.promise;
    const hero = new f.Hero(f.document.body); t.after(() => hero.destroy());
    f.document.body.append(hero.node); const slide = hero.slide(old, 0); hero.stage.append(slide);
    const play = slide.querySelector('.mqh-btn--play'); assert(play); await within(entered.promise, 10000, 'Waiting for entered.promise in check_user_state_playback.cjs');
    const episode = { ...f.episode, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 300000000 } };
    f.client.getJSON = async () => ({ Items: [episode] });
    const [freshEpisode] = await f.Data.query({}); nextUp.resolve(freshEpisode); await f.flush();
    assert.equal(play.getAttribute('data-id'), episode.Id);
    assert.equal(play.getAttribute('data-action'), 'resume');
    assert.equal(play.getAttribute('data-positionticks'), '300000000');
    seriesRead.resolve({ ...series, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(play.getAttribute('data-id'), episode.Id, 'late Series status cannot replace Featured next-up');
    assert.equal(play.getAttribute('data-action'), 'resume');
    assert.equal(play.getAttribute('data-positionticks'), '300000000');
});

test('F-13 a websocket disconnect does not leave another device’s change stale after reconnect', async t => {
    const subscriptions = [], held = gate(); let socketOpen = true;
    t.after(() => held.resolve(null));
    const f = await runtime(t, { beforeRun: (_w, client) => {
        client.isWebSocketOpen = () => socketOpen;
        client.subscribe = (types, handler) => { subscriptions.push({ types, handler }); return () => {}; };
    } });
    const item = { ...f.movies[0], UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } };
    const button = f.favButton(item, 'test'); f.document.body.append(button);
    const event = subscriptions.find(entry => entry.types.includes('UserDataChanged')); assert(event);
    event.handler({ Data: { UserId: 'viewer', UserDataList: [{ ItemId: item.Id, IsFavorite: true }] } });
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    for (const tick of f.intervals) tick();
    socketOpen = false; for (const tick of f.intervals) tick();
    // Another device clears the favorite while this client's socket is closed;
    // no UserDataChanged event is delivered to the disconnected client.
    f.client.getItem = async () => held.promise;
    socketOpen = true; for (const tick of f.intervals) tick();
    assert.notEqual(button.getAttribute('aria-pressed'), 'true', 'a missed-event window must not leave stale state confirmed');
    held.resolve({ ...item, UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0 } }); await f.flush();
    assert.equal(button.getAttribute('aria-pressed'), 'false');
});
