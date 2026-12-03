const { within } = require('../../tools/test_support.cjs');
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('a dismissed slow successful save applies the look and refreshes Home for the same account', async t => {
    const f = await runtime(t, { home: true }), held = gate(), posted = gate();
    let payload, refreshes = 0;
    f.Home.refreshAll = () => { refreshes++; };
    f.client.ajax = options => { payload = JSON.parse(options.data); posted.resolve(); return held.promise; };
    await f.Customize.show();
    const color = f.document.querySelector('.mqx-panel input[type=color]');
    color.value = '#123456'; color.dispatchEvent(new f.w.Event('input', { bubbles: true }));
    f.document.querySelector('[aria-label="Motion"]').click();
    f.document.querySelector('.mqx-done').click(); await within(posted.promise, 10000, 'Waiting for posted.promise in check_slow_save.cjs');
    await f.advance(15000); f.document.querySelector('.mqx-service-pending-close').click();
    assert(!f.Customize.open); assert.equal(f.Prefs.values.motion, 'on');
    held.resolve({}); await f.flush();
    assert.equal(f.Prefs.values.motion, 'off');
    assert.equal(f.Prefs.values.look.accent, '#123456');
    assert.equal(f.Prefs.unconfirmed, false);
    assert.equal(f.Prefs.loadedFor, 'viewer');
    assert.equal(f.Prefs.loadedScope.uid, 'viewer');
    const local = JSON.parse(f.w.localStorage.getItem(f.Prefs.localKey()));
    assert.equal(local.values.look.accent, '#123456');
    assert.equal(local.serverId, f.Prefs.scope().server);
    assert.equal(local.userId, 'viewer');
    assert.equal(local.appearance.version, 1);
    assert.equal(f.w.localStorage.getItem('velvetfin:look:viewer'), null, 'no unowned cosmetic cache is written');
    assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'), '18 52 86');
    assert.equal(JSON.parse(payload.CustomPrefs.look).accent, '#123456');
    assert.equal(refreshes, 1);
});

test('a successful POST still updates the same actor after its initiating panel closes', async t => {
    const f = await runtime(t), held = gate(), posted = gate(); let open = true;
    f.client.ajax = () => { posted.resolve(); return held.promise; };
    const saving = f.Prefs.save({ motion: 'off' }, () => open);
    await within(posted.promise, 10000, 'Waiting for posted.promise in check_slow_save.cjs'); open = false; held.resolve({});
    assert.equal(await saving, true); assert.equal(f.Prefs.values.motion, 'off');
    assert.equal(JSON.parse(f.w.localStorage.getItem(f.Prefs.localKey())).values.motion, 'off');
});

test('reopening Customize during a dismissed save still refreshes the same account when it succeeds', async t => {
    const f = await runtime(t, { home: true }), held = gate(), posted = gate(); let refreshes = 0;
    f.Home.refreshAll = () => { refreshes++; };
    f.client.ajax = () => { posted.resolve(); return held.promise; };
    await f.Customize.show(); f.document.querySelector('[aria-label="Motion"]').click();
    f.document.querySelector('.mqx-done').click(); await within(posted.promise, 10000, 'Waiting for posted.promise in check_slow_save.cjs');
    await f.advance(15000); f.document.querySelector('.mqx-service-pending-close').click();
    await f.advance(700); await f.flush(); await f.Customize.show();
    assert.match(f.document.querySelector('[role="status"]').textContent, /still pending/i);
    held.resolve({}); await f.flush();
    assert.equal(f.Prefs.values.motion, 'off'); assert.equal(refreshes, 1);
});

for (const change of ['user']) test('a dismissed slow save never applies to the replacement ' + change, async t => {
    const f = await runtime(t, { home: true }), held = gate(), posted = gate(); let refreshes = 0;
    f.Home.refreshAll = () => { refreshes++; };
    f.client.ajax = () => { posted.resolve(); return held.promise; };
    await f.Customize.show(); f.document.querySelector('[aria-label="Motion"]').click();
    f.document.querySelector('.mqx-done').click(); await within(posted.promise, 10000, 'Waiting for posted.promise in check_slow_save.cjs');
    await f.advance(15000); f.document.querySelector('.mqx-service-pending-close').click();
    f.setUser('other');
    f.Prefs.values = f.Prefs.blank(); f.Prefs.loadedFor = f.client.getCurrentUserId();
    f.Prefs.loadedScope = f.Prefs.scope(); f.Prefs.unconfirmed = false;
    held.resolve({}); await f.flush();
    assert.equal(f.Prefs.values.motion, 'on'); assert.equal(refreshes, 0);
});
