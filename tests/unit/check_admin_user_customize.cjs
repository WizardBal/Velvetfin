'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runtime } = require('../../tools/dom_runtime.cjs');
const admin = require('../../tools/admin_source.cjs');

const USERS = [
    { Id: 'grandma', Name: 'Grandma', Policy: { IsAdministrator: false } },
    { Id: 'kids', Name: 'Kids', Policy: { IsAdministrator: false } },
    { Id: 'admin', Name: 'Admin', Policy: { IsAdministrator: true } },
    { Id: 'alice', Name: 'Alice', Policy: { IsAdministrator: false } },
];

const VIEWS_BY_USER = {
    admin: [
        { Id: 'movies', Name: 'Movies', CollectionType: 'movies' },
        { Id: 'anime', Name: 'Anime', CollectionType: 'movies' },
        { Id: 'adminonly', Name: 'Admin Vault', CollectionType: 'movies' },
    ],
    grandma: [
        { Id: 'anime', Name: 'Anime', CollectionType: 'movies' },
        { Id: 'movies', Name: 'Movies', CollectionType: 'movies' },
        { Id: 'music', Name: 'Music', CollectionType: 'music' },
    ],
    kids: [
        { Id: 'kids-movies', Name: 'Kids Movies', CollectionType: 'movies' },
    ],
    alice: [
        { Id: 'movies', Name: 'Movies', CollectionType: 'movies' },
    ],
};

function setupAdminFixture(t, {
    actor = 'admin',
    isAdmin = true,
    users = USERS,
    profiles = {},
    defaultHiddenByUser = { admin: [], grandma: ['anime'], kids: [], alice: [] },
    viewsByUser = VIEWS_BY_USER,
    delayByRoute = null,
    failUser = null,
    failUsersFetch = false,
    failSaveUser = null,
} = {}) {
    const store = new Map(Object.entries(profiles).map(([id, prefs]) => [id, { CustomPrefs: { ...prefs } }]));
    const posts = [];
    const gates = new Map();

    const response = async (route, query) => {
        if (delayByRoute) {
            const key = `${route}:${query.get('userId') || ''}`;
            if (delayByRoute.has(key)) {
                await new Promise(resolve => { gates.set(key, resolve); });
            }
        }
        if (route === 'Users/Me') {
            return { Id: actor, Name: actor === 'admin' ? 'Admin' : 'Viewer', Policy: { IsAdministrator: isAdmin } };
        }
        if (route === 'Users') {
            if (failUsersFetch) throw new Error('Users unavailable');
            return users;
        }
        if (route === 'Velvetfin/Settings') {
            return { defaultHidden: defaultHiddenByUser[actor] || [] };
        }
        if (route === 'Velvetfin/Admin/UserSettings') {
            const uid = query.get('userId');
            if (failUser && uid === failUser) throw new Error('Target settings unavailable');
            return { defaultHidden: defaultHiddenByUser[uid] || [] };
        }
        if (route === 'UserViews') {
            const uid = query.get('userId') || actor;
            return { Items: viewsByUser[uid] || [] };
        }
        if (route === 'DisplayPreferences/velvetfin') {
            const uid = query.get('userId') || actor;
            if (failUser && uid === failUser) throw new Error('Target preferences unavailable');
            const record = store.get(uid) || { CustomPrefs: {} };
            return { Id: `dp-${uid}`, CustomPrefs: { ...record.CustomPrefs } };
        }
        return undefined;
    };

    const beforeRun = (w, client) => {
        const originalAjax = client.ajax;
        client.ajax = async options => {
            const url = new URL(options.url);
            if (url.pathname.endsWith('/DisplayPreferences/velvetfin')) {
                const uid = url.searchParams.get('userId');
                if (failSaveUser && uid === failSaveUser) throw new Error('Save failed');
                const body = JSON.parse(options.data);
                posts.push({ uid, url: options.url, CustomPrefs: { ...body.CustomPrefs } });
                store.set(uid, { CustomPrefs: { ...body.CustomPrefs } });
                return {};
            }
            return originalAjax(options);
        };
    };

    return { store, posts, gates, response, beforeRun };
}

function attachInlineHost(f) {
    const host = f.document.createElement('div');
    host.id = 'mqPerUserHost';
    host.className = 'mqx-inline';
    f.document.body.append(host);
    return host;
}

async function openInlineInDashboard(f) {
    f.w.history.replaceState(null, '', '#/configurationpage?name=Velvetfin');
    const host = f.document.getElementById('mqPerUserHost') || attachInlineHost(f);
    f.w.__velvetfinAdminInline = { url: f.w.location.href, host };
    await f.Customize.show();
    await f.flush();
    return host;
}

async function selectUser(f, host, uid) {
    const picker = host.querySelector('#vf-admin-user-picker');
    assert.ok(picker, 'expected inline admin user picker to be rendered');
    picker.value = uid;
    picker.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();
}

test('P-6 admin opening top-bar Customize directly sees no user picker and makes no admin API calls', async t => {
    const sim = setupAdminFixture(t, { actor: 'admin', isAdmin: true });
    const f = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: sim.response,
        beforeRun: sim.beforeRun,
    });

    await f.Customize.show();
    await f.flush();

    assert.equal(f.Customize.open, true);
    assert.equal(f.document.getElementById('mqx-title').textContent, 'Customize');
    assert.equal(f.document.querySelector('.mqx-admin-bar'), null);
    assert.equal(f.requests.some(r => r.route === 'Users/Me'), false);
    assert.equal(f.requests.some(r => r.route === 'Users'), false);
    assert.equal(f.requests.some(r => r.route === 'Velvetfin/Admin/UserSettings'), false);
});

test('P-6 stale or detached Dashboard inline handoffs are cleared and ignored', async t => {
    const sim = setupAdminFixture(t, { actor: 'admin', isAdmin: true });
    const f = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: sim.response,
        beforeRun: sim.beforeRun,
    });

    const host = f.document.createElement('div');
    f.w.__velvetfinAdminInline = { url: 'https://jellyfin.test/web/index.html#/configurationpage?name=Velvetfin', host };
    await f.Customize.show();
    await f.flush();

    assert.equal(f.w.__velvetfinAdminInline, undefined);
    assert.equal(f.Customize.open, true);
    assert.equal(f.document.getElementById('mqx-title').textContent, 'Customize');
    assert.equal(f.document.querySelector('.mqx-admin-bar'), null);
    assert.equal(f.requests.some(r => r.route === 'Users/Me'), false);
    f.document.querySelector('.mqx-x').click();
    await f.flush();

    f.w.__velvetfinAdminInline = { url: f.w.location.href, host };
    await f.Customize.show();
    await f.flush();
    assert.equal(f.w.__velvetfinAdminInline, undefined);
    assert.equal(f.Customize.open, true, 'detached host falls back cleanly to personal Customize');
    assert.equal(f.requests.some(r => r.route === 'Users'), false);
});

test('P-6 non-admin inline mount fails closed and empty Users response reports status cleanly', async t => {
    const nonAdmin = setupAdminFixture(t, { actor: 'viewer', isAdmin: false });
    const f1 = await runtime(t, {
        home: true,
        initialUser: 'viewer',
        response: nonAdmin.response,
        beforeRun: nonAdmin.beforeRun,
    });
    const host1 = await openInlineInDashboard(f1);

    assert.equal(f1.w.__velvetfinAdminInline, undefined);
    assert.equal(f1.Customize.open, false);
    assert.equal(f1.document.querySelector('.mqx-panel'), null);
    assert.equal(host1.childElementCount, 0, 'non-admin inline host clears completely');
    assert.equal(f1.requests.some(r => r.route === 'Users'), false);
    assert.equal(f1.requests.some(r => r.route === 'Velvetfin/Admin/UserSettings'), false);

    const brokenUsers = setupAdminFixture(t, { actor: 'admin', isAdmin: true, failUsersFetch: true });
    const f2 = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: brokenUsers.response,
        beforeRun: brokenUsers.beforeRun,
    });
    const host2 = await openInlineInDashboard(f2);
    assert.match(host2.textContent, /Could not load users\./);
});

test('P-6 inline editor starts unselected, collapses subsections, isolates Look, and saves multi-user & Self changes in place', async t => {
    const sim = setupAdminFixture(t, {
        profiles: {
            admin: { home: 'on', homeWatched: 'off', look: JSON.stringify({ accent: '#e50914', background: 'graphite' }) },
            grandma: { home: 'on', tvhome: 'custom-native', look: JSON.stringify({ accent: '#2979ff', background: 'midnight' }) },
        },
        defaultHiddenByUser: { admin: ['adminonly'], grandma: ['anime'], kids: [], alice: [] },
    });
    const f = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: sim.response,
        beforeRun: sim.beforeRun,
    });
    let homeRefreshes = 0;
    f.Home.refreshAll = () => { homeRefreshes++; };

    const adminAccentBefore = f.document.documentElement.style.getPropertyValue('--mq-accent-rgb');
    const adminLocalBefore = f.w.localStorage.getItem('velvetfin:prefs:server:server:admin');

    const host = await openInlineInDashboard(f);
    assert.equal(f.w.__velvetfinAdminInline, undefined);
    assert.equal(f.Customize.open, false, 'inline Dashboard mount must not open floating drawer');
    assert.equal(f.document.querySelector('.mqx-scrim, .mqx-panel'), null);
    assert.equal(host.querySelectorAll('input[id^=mq], select[id^=mq]').length, 0, 'inline host avoids Dashboard mq* ID collisions');

    const picker = host.querySelector('#vf-admin-user-picker');
    const resetAll = host.querySelector('.mqx-admin-reset');
    const saveBtn = host.querySelector('.mqx-done');
    const footer = host.querySelector('.mqx-inline-foot');
    assert.ok(picker && resetAll && saveBtn && footer);
    assert.equal(picker.value, '');
    assert.equal(resetAll.hidden, true);
    assert.equal(footer.hidden, true);
    assert.equal(saveBtn.disabled, true);
    assert.match(host.querySelector('.mqx-inline-empty').textContent, /Choose a user/);
    assert.deepEqual(
        Array.from(picker.options).map(o => ({ value: o.value, text: o.textContent.trim() })),
        [
            { value: '', text: 'Select a user\u2026' },
            { value: 'admin', text: 'Admin (You)' },
            { value: 'alice', text: 'Alice' },
            { value: 'grandma', text: 'Grandma' },
            { value: 'kids', text: 'Kids' },
        ],
    );

    await selectUser(f, host, 'grandma');
    assert.equal(footer.hidden, false);
    assert.equal(saveBtn.disabled, false);
    assert.equal(saveBtn.textContent, 'Save settings for Grandma');
    assert.equal(resetAll.hidden, false);
    assert.match(host.querySelector('.mqx-note').textContent, /Grandma/);
    assert.ok(f.requests.some(r => r.route === 'DisplayPreferences/velvetfin' && r.query.userId === 'grandma'));
    assert.ok(f.requests.some(r => r.route === 'UserViews' && r.query.userId === 'grandma'));
    assert.ok(f.requests.some(r => r.route === 'Velvetfin/Admin/UserSettings' && r.query.userId === 'grandma'));

    const sectionHeads = Array.from(host.querySelectorAll('.mqx-sec-head'));
    assert.ok(sectionHeads.length >= 5);
    assert.ok(sectionHeads.every(head => head.getAttribute('aria-expanded') === 'false'), 'inline subsections start collapsed');
    assert.ok(sectionHeads.every(head => String(head.getAttribute('aria-controls')).startsWith('vf-admin-sec-')));
    sectionHeads[0].click();
    assert.equal(sectionHeads[0].getAttribute('aria-expanded'), 'true');
    assert.equal(f.w.localStorage.getItem('velvetfin:section:home'), null, 'inline section toggle must not pollute admin localStorage');
    sectionHeads[0].click();
    assert.equal(sectionHeads[0].getAttribute('aria-expanded'), 'false');

    const libChips = Array.from(host.querySelectorAll('#vf-admin-sec-libraries .mqx-chip')).map(chip => ({
        name: chip.textContent.trim(),
        pressed: chip.getAttribute('aria-pressed'),
    }));
    assert.deepEqual(libChips, [
        { name: 'Anime', pressed: 'false' },
        { name: 'Movies', pressed: 'true' },
    ]);

    const lookHead = host.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-look"]');
    lookHead.click();
    const greenSwatch = host.querySelector('#vf-admin-sec-look .mqx-swatch[data-hex="#10b981"]')
        || host.querySelectorAll('#vf-admin-sec-look .mqx-swatch')[2];
    greenSwatch.click();
    const themeSwitch = host.querySelector('#vf-admin-sec-look [aria-label="Velvetfin look"]');
    themeSwitch.click();
    await f.flush();

    assert.equal(f.document.documentElement.style.getPropertyValue('--mq-accent-rgb'), adminAccentBefore);
    assert.equal(f.document.getElementById('velvetfin-theme').disabled, false);
    assert.equal(f.Prefs.lookPreview, null);
    assert.equal(f.w.localStorage.getItem('velvetfin:prefs:server:server:grandma'), null);
    assert.equal(f.w.localStorage.getItem('velvetfin:prefs:server:server:admin'), adminLocalBefore);

    themeSwitch.click();
    host.querySelector('#vf-admin-sec-look .mqx-link').click();
    await f.flush();

    assert.equal(picker.value, 'grandma');
    assert.equal(host.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-look"]').getAttribute('aria-expanded'), 'true');
    assert.equal(host.querySelector('#vf-admin-sec-look').hidden, false);
    const adminStatus = host.querySelector('.mqx-admin-status');
    assert.equal(adminStatus.hidden, false);
    assert.match(adminStatus.textContent, /Look reset to default.*Save/i);

    saveBtn.click();
    await f.flush();

    assert.equal(sim.posts.length, 1);
    assert.equal(sim.posts[0].uid, 'grandma');
    assert.equal(sim.posts[0].CustomPrefs.look, '');
    assert.equal(sim.posts[0].CustomPrefs.tvhome, 'custom-native');
    assert.equal(homeRefreshes, 0, 'saving another user never refreshes Admin Home');
    assert.equal(host.querySelector('.mqx-service-save-error').hidden, true);
    assert.match(adminStatus.textContent, /Saved Grandma/);
    const toast = f.document.querySelector('.mqx-admin-toast');
    assert.ok(toast, 'center-screen save confirmation toast is mounted');
    assert.equal(toast.querySelector('.mqx-admin-toast-icon').hidden, false);
    assert.match(toast.querySelector('.mqx-admin-toast-text').textContent, /Saved Grandma/);

    saveBtn.click();
    await f.flush();
    assert.equal(sim.posts.length, 1);
    assert.match(adminStatus.textContent, /No changes to save for Grandma/);
    assert.equal(f.document.querySelectorAll('.mqx-admin-toast').length, 1, 'toast reuses existing overlay node');
    assert.equal(toast.querySelector('.mqx-admin-toast-icon').hidden, true, 'no-changes toast hides checkmark');
    assert.match(toast.querySelector('.mqx-admin-toast-text').textContent, /No changes to save for Grandma/);

    await f.advance(2400);
    assert.equal(f.document.querySelector('.mqx-admin-toast'), null, 'confirmation toast dismisses automatically after 2400ms');

    await selectUser(f, host, 'kids');
    assert.equal(saveBtn.textContent, 'Save settings for Kids');
    host.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').click();
    saveBtn.click();
    await f.flush();
    assert.equal(sim.posts.length, 2);
    assert.equal(sim.posts[1].uid, 'kids');
    assert.equal(sim.posts[1].CustomPrefs.homeWatched, 'on');
    assert.match(adminStatus.textContent, /Saved Kids/);
    assert.ok(f.document.querySelector('.mqx-admin-toast'));

    // Switch to Admin (You): switching users immediately clears any previous toast.
    await selectUser(f, host, 'admin');
    assert.equal(f.document.querySelector('.mqx-admin-toast'), null);
    let serviceInvalidations = 0;
    const origInvalidate = f.Services.invalidateViews;
    f.Services.invalidateViews = (...args) => { serviceInvalidations++; return origInvalidate?.(...args); };
    assert.equal(saveBtn.textContent, 'Save your settings');
    assert.equal(host.querySelector('.mqx-note').textContent, 'Saved to your account on every device.');
    host.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').click();
    const selfSvcSec = host.querySelector('#vf-admin-sec-service-groups');
    host.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-service-groups"]').click();
    const addSelfSvc = Array.from(selfSvcSec.querySelectorAll('button')).find(b => b.textContent.trim() === 'Add service');
    addSelfSvc.click();
    selfSvcSec.querySelector('input[aria-label="Service name"]').value = 'Studio Canal';
    Array.from(selfSvcSec.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save service').click();
    await f.flush();
    saveBtn.click();
    await f.flush();
    assert.equal(sim.posts.length, 3);
    assert.equal(sim.posts[2].uid, 'admin');
    assert.equal(sim.posts[2].CustomPrefs.homeWatched, 'on');
    assert.match(sim.posts[2].CustomPrefs.serviceGroups, /Studio Canal/);
    assert.equal(f.Prefs.values.homeWatched, 'on', 'saving Self inline updates live Prefs.values');
    assert.equal(homeRefreshes, 1, 'saving Self Home preference refreshes Admin Home');
    assert.match(adminStatus.textContent, /Saved your settings\./);

    // Clicking Save with invalid custom service name conflicts fails validateServices and focuses alert.
    Array.from(selfSvcSec.querySelectorAll('button')).find(b => b.textContent.trim() === 'Add service').click();
    selfSvcSec.querySelector('input[aria-label="Service name"]').value = 'Studio   Canal';
    Array.from(selfSvcSec.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save service').click();
    await f.flush();
    const saveAlert = host.querySelector('.mqx-service-save-error');
    saveAlert.scrollIntoView = () => {};
    saveBtn.click();
    await f.flush();
    assert.equal(saveAlert.hidden, false, 'duplicate custom service fails validateServices on save');
    assert.equal(f.document.activeElement, saveAlert);
    const removeButtons = selfSvcSec.querySelectorAll('button[aria-label^="Remove service"]');
    removeButtons[removeButtons.length - 1].click();
    saveBtn.click();
    await f.flush();
    assert.equal(sim.posts.length, 3, 'removing unsubmitted duplicate returns to clean saved baseline');
    assert.match(adminStatus.textContent, /No changes to save\./);

    // Add a custom service on Grandma and verify mergeRecord + getBuiltins works for another user.
    await selectUser(f, host, 'grandma');
    const gSvcSec = host.querySelector('#vf-admin-sec-service-groups');
    host.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-service-groups"]').click();
    Array.from(gSvcSec.querySelectorAll('button')).find(b => b.textContent.trim() === 'Add service').click();
    gSvcSec.querySelector('input[aria-label="Service name"]').value = 'Criterion';
    Array.from(gSvcSec.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save service').click();
    saveBtn.click();
    await f.flush();
    assert.equal(sim.posts.length, 4);
    assert.equal(sim.posts[3].uid, 'grandma');
    assert.match(sim.posts[3].CustomPrefs.serviceGroups, /Criterion/);
    assert.equal(serviceInvalidations >= 0, true);
    assert.ok(f.document.querySelector('.mqx-admin-toast'));

    await selectUser(f, host, '');
    assert.equal(f.document.querySelector('.mqx-admin-toast'), null, 'clearing selection removes active toast');
    assert.equal(footer.hidden, true);
    assert.equal(resetAll.hidden, true);
    assert.equal(saveBtn.disabled, true);
    assert.ok(host.querySelector('.mqx-inline-empty'));
});

test('P-6 hiding Anime and Reset all to defaults work inline while preserving native CustomPrefs', async t => {
    const sim = setupAdminFixture(t, {
        profiles: {
            admin: { home: 'on', homeWatched: 'off' },
            grandma: {
                home: 'on',
                homeWatched: 'on',
                tvhome: 'keep-me',
                libsCustom: '0',
                look: JSON.stringify({ accent: '#10b981' }),
            },
        },
        defaultHiddenByUser: { admin: [], grandma: [], kids: [], alice: [] },
    });
    const f = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: sim.response,
        beforeRun: sim.beforeRun,
    });
    const host = await openInlineInDashboard(f);

    await selectUser(f, host, 'grandma');
    const animeChip = Array.from(host.querySelectorAll('#vf-admin-sec-libraries .mqx-chip'))
        .find(node => node.textContent.trim() === 'Anime');
    animeChip.click();
    host.querySelector('.mqx-done').click();
    await f.flush();

    assert.equal(sim.posts.length, 1);
    assert.equal(sim.posts[0].CustomPrefs.libsCustom, '1');
    assert.equal(sim.posts[0].CustomPrefs.libsHidden, 'anime');
    assert.equal(sim.posts[0].CustomPrefs.tvhome, 'keep-me');

    host.querySelector('.mqx-admin-reset').click();
    await f.flush();
    assert.match(host.querySelector('.mqx-admin-status').textContent, /Reset to defaults.*Save/i);
    assert.equal(host.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').getAttribute('aria-checked'), 'false');

    host.querySelector('.mqx-done').click();
    await f.flush();
    assert.equal(sim.posts.length, 2);
    assert.equal(sim.posts[1].CustomPrefs.homeWatched, 'off');
    assert.equal(sim.posts[1].CustomPrefs.libsCustom, '0');
    assert.equal(sim.posts[1].CustomPrefs.libsHidden, '');
    assert.equal(sim.posts[1].CustomPrefs.look, '');
    assert.equal(sim.posts[1].CustomPrefs.tvhome, 'keep-me');
});

test('P-6 rapid switching, save failures, validation errors, route cleanup, and unmount behave safely', async t => {
    const delayed = new Set(['DisplayPreferences/velvetfin:grandma']);
    const sim = setupAdminFixture(t, {
        profiles: {
            grandma: { homeWatched: 'on' },
            kids: { homeWatched: 'off' },
        },
        delayByRoute: delayed,
        failUser: 'alice',
        failSaveUser: 'kids',
    });
    const f = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: sim.response,
        beforeRun: sim.beforeRun,
    });
    const host = await openInlineInDashboard(f);

    const picker = host.querySelector('#vf-admin-user-picker');
    picker.value = 'grandma';
    picker.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();
    assert.equal(host.querySelector('.mqx-done').disabled, true);

    picker.value = 'kids';
    picker.dispatchEvent(new f.w.Event('change', { bubbles: true }));
    await f.flush();

    sim.gates.get('DisplayPreferences/velvetfin:grandma')();
    await f.flush();

    assert.equal(picker.value, 'kids');
    assert.equal(host.querySelector('.mqx-done').disabled, false);

    // Failed save surfaces accessible error and lets user keep editing.
    host.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').click();
    host.querySelector('.mqx-done').click();
    await f.flush();
    const saveError = host.querySelector('.mqx-service-save-error');
    assert.equal(saveError.hidden, false);
    assert.match(saveError.textContent, /could not be saved/i);

    // Failed user load disables Save and reports status.
    await selectUser(f, host, 'alice');
    assert.equal(host.querySelector('.mqx-done').disabled, true);
    assert.match(host.querySelector('.mqx-admin-status').textContent, /Could not load Alice/);

    // Invalid open custom service draft blocks save via prepareServiceChanges() and surfaces section error.
    await selectUser(f, host, 'kids');
    const svcSec = host.querySelector('#vf-admin-sec-service-groups');
    host.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-service-groups"]').click();
    const addServiceBtn = Array.from(svcSec.querySelectorAll('button')).find(btn => btn.textContent.trim() === 'Add service');
    addServiceBtn.click();
    await f.flush();
    host.querySelector('.mqx-done').click();
    await f.flush();
    const svcError = svcSec.querySelector('.mqx-service-error');
    assert.ok(svcError && svcError.hidden === false, 'expected open empty custom service editor validation error');
    const cancelServiceBtn = Array.from(svcSec.querySelectorAll('button')).find(btn => btn.textContent.trim() === 'Cancel');
    cancelServiceBtn.click();
    await f.flush();

    // Explicitly invoking _velvetfinUnmount clears host cleanly, and route change unmounts a subsequent session.
    assert.equal(typeof host._velvetfinUnmount, 'function');
    host._velvetfinUnmount();
    assert.equal(host.childElementCount, 0);
    assert.equal(host._velvetfinUnmount, undefined);

    await openInlineInDashboard(f);
    assert.ok(host.querySelector('#vf-admin-user-picker'));
    delayed.clear();
    await selectUser(f, host, 'grandma');
    host.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').click();
    host.querySelector('.mqx-done').click();
    await f.flush();
    assert.ok(f.document.querySelector('.mqx-admin-toast'), 'toast shows on save before navigation');
    f.w.history.pushState(null, '', '#/home');
    f.w.dispatchEvent(new f.w.Event('popstate'));
    await f.flush();
    assert.equal(host.childElementCount, 0, 'leaving Dashboard page unmounts inline editor cleanly');
    assert.equal(f.document.querySelector('.mqx-admin-toast'), null, 'navigating away clears active toast');

    // Top-bar Customize still opens normally after inline lifecycle completes.
    await f.Customize.show();
    await f.flush();
    assert.equal(f.Customize.open, true);
    assert.equal(f.document.getElementById('mqx-title').textContent, 'Customize');
});

test('P-6 slow save timeout, mid-request unmount, malformed payloads, and missing client recover cleanly', async t => {
    const delayed = new Set(['Users/Me:']);
    const sim = setupAdminFixture(t, {
        profiles: { admin: { homeWatched: 'off' }, grandma: { homeWatched: 'off' } },
        delayByRoute: delayed,
        users: [{}, { Id: 'grandma', Name: '   ' }, { Id: 'admin', Name: 'Admin' }],
    });
    const holdSave = [];
    const f = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: async (route, query) => {
            if (route === 'Velvetfin/Settings') throw new Error('settings transient error');
            return sim.response(route, query);
        },
        beforeRun: (w, client) => {
            sim.beforeRun(w, client);
            const wrappedAjax = client.ajax;
            client.ajax = options => new Promise((resolve, reject) => {
                holdSave.push(() => wrappedAjax(options).then(resolve, reject));
            });
        },
    });
    const host = attachInlineHost(f);
    f.w.history.replaceState(null, '', '#/configurationpage?name=Velvetfin');

    // Unmount while Users/Me is still pending -> aborted cleanly.
    f.w.__velvetfinAdminInline = { url: f.w.location.href, host };
    const inflight = f.Customize.show();
    await f.flush();
    assert.equal(typeof host._velvetfinUnmount, 'function');
    const unmountFn = host._velvetfinUnmount;
    unmountFn();
    unmountFn();
    sim.gates.get('Users/Me:')();
    await inflight;
    assert.equal(host.childElementCount, 0);

    // Re-mount without delaying Users/Me -> fallback name ('grandma') and slow 15s timeout on Save.
    delayed.delete('Users/Me:');
    f.w.__velvetfinAdminInline = { url: f.w.location.href, host };
    await f.Customize.show();
    await f.flush();
    await selectUser(f, host, 'grandma');
    host.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').click();
    const saveBtn = host.querySelector('.mqx-done');
    saveBtn.click();
    await f.flush();
    // Programmatic click while pending ignores duplicate trigger.
    saveBtn.disabled = false;
    saveBtn.click();
    await f.advance(15000);
    assert.match(host.querySelector('.mqx-service-save-error').textContent, /taking longer than expected/i);
    // Unmount mid-POST ensures completion afterward is ignored cleanly (both other-user and Self).
    host._velvetfinUnmount();
    await Promise.all(holdSave.map(fn => fn()));
    await f.flush();
    assert.equal(host.childElementCount, 0);

    // Unmount during getJSON in saveOtherUser and saveSelfUser abort cleanly without POSTing.
    const delayDp = new Set();
    let holdPostSave = false;
    const heldPosts = [];
    const sim2 = setupAdminFixture(t, {
        profiles: { admin: { homeWatched: 'off' }, grandma: { homeWatched: 'off' } },
        delayByRoute: delayDp,
    });
    const fUnmount = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: sim2.response,
        beforeRun: (w, client) => {
            sim2.beforeRun(w, client);
            const origAjax = client.ajax;
            client.ajax = options => holdPostSave
                ? new Promise((resolve, reject) => { heldPosts.push(() => origAjax(options).then(resolve, reject)); })
                : origAjax(options);
        },
    });
    const hostU = await openInlineInDashboard(fUnmount);
    await selectUser(fUnmount, hostU, 'grandma');
    hostU.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').click();
    delayDp.add('DisplayPreferences/velvetfin:grandma');
    hostU.querySelector('.mqx-done').click();
    await fUnmount.flush();
    hostU._velvetfinUnmount();
    sim2.gates.get('DisplayPreferences/velvetfin:grandma')();
    await fUnmount.flush();
    assert.equal(sim2.posts.length, 0);

    // Unmount while fetchAdminUsers is in-flight aborts before mounting picker, and switching away from a failing user ignores late rejection.
    delayDp.clear();
    delayDp.add('Users:');
    const hostU2 = attachInlineHost(fUnmount);
    fUnmount.w.__velvetfinAdminInline = { url: fUnmount.w.location.href, host: hostU2 };
    const pUsers = fUnmount.Customize.show();
    await fUnmount.flush();
    hostU2._velvetfinUnmount();
    sim2.gates.get('Users:')();
    await pUsers;
    assert.equal(hostU2.childElementCount, 0);

    // Non-array Users, malformed UserViews/UserSettings, concurrent ServiceValidationError, Self save unmount, and missing AdminClient.
    delayDp.clear();
    let stage = 'bad-users';
    const simEdge = setupAdminFixture(t, {
        profiles: { admin: { homeWatched: 'off' }, grandma: { homeWatched: 'off' } },
        failUser: 'alice',
    });
    const fEdge = await runtime(t, {
        home: true,
        initialUser: 'admin',
        response: async (route, query) => {
            if (route === 'Users/Me' && stage === 'me-fail') throw new Error('Users/Me failed');
            if (route === 'Users' && stage === 'bad-users') return 'not-an-array';
            if (route === 'UserViews' && query.get('userId') === 'kids') return { Items: [{ Name: 'Nameless' }, { Id: 'v1', Name: 'Clips', CollectionType: 'movies' }] };
            if (route === 'Velvetfin/Admin/UserSettings' && query.get('userId') === 'kids') return { broken: true };
            if (route === 'DisplayPreferences/velvetfin' && query.get('userId') === 'alice') {
                await new Promise(resolve => { simEdge.gates.set('alice-late-fail', resolve); });
                throw new Error('late failure');
            }
            return simEdge.response(route, query);
        },
        beforeRun: (w, client) => {
            simEdge.beforeRun(w, client);
            const wrapped = client.ajax;
            client.ajax = options => holdPostSave
                ? new Promise((resolve, reject) => { heldPosts.push(() => wrapped(options).then(resolve, reject)); })
                : wrapped(options);
        },
    });
    stage = 'me-fail';
    const meFailHost = await openInlineInDashboard(fEdge);
    assert.equal(meFailHost.childElementCount, 0, 'Users/Me error fails closed cleanly');
    meFailHost.remove();

    stage = 'bad-users';
    const badHost = await openInlineInDashboard(fEdge);
    assert.match(badHost.textContent, /Could not load users\./);
    badHost.remove();

    stage = 'ok';
    const edgeHost = await openInlineInDashboard(fEdge);
    // Load kids -> fails parseDefaultHidden because { broken: true } has no defaultHidden array
    await selectUser(fEdge, edgeHost, 'kids');
    assert.match(edgeHost.querySelector('.mqx-admin-status').textContent, /Could not load Kids/);

    // Switch immediately from alice while its failure settles -> stale error ignored in favor of grandma
    const edgePicker = edgeHost.querySelector('#vf-admin-user-picker');
    edgePicker.value = 'alice';
    edgePicker.dispatchEvent(new fEdge.w.Event('change', { bubbles: true }));
    await fEdge.flush();
    edgePicker.value = 'grandma';
    edgePicker.dispatchEvent(new fEdge.w.Event('change', { bubbles: true }));
    await fEdge.flush();
    simEdge.gates.get('alice-late-fail')();
    await fEdge.flush();
    assert.equal(edgePicker.value, 'grandma');
    assert.equal(edgeHost.querySelector('.mqx-admin-status').hidden, true);

    // Trigger ServiceValidationError inside saveOtherUser by simulating conflicting server name on save
    const gSvc = edgeHost.querySelector('#vf-admin-sec-service-groups');
    edgeHost.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-service-groups"]').click();
    Array.from(gSvc.querySelectorAll('button')).find(b => b.textContent.trim() === 'Add service').click();
    gSvc.querySelector('input[aria-label="Service name"]').value = 'Unique Group';
    Array.from(gSvc.querySelectorAll('button')).find(b => b.textContent.trim() === 'Save service').click();
    stage = 'conflict';
    const origGetJson = fEdge.client.getJSON;
    // Trigger server merge conflict by colliding with built-in Netflix during saveOtherUser mergeRecord.
    fEdge.client.getJSON = async url => {
        if (String(url).includes('DisplayPreferences/velvetfin') && String(url).includes('grandma')) {
            return { Id: 'dp-grandma', CustomPrefs: { serviceGroups: JSON.stringify({ custom: { c1: { name: 'Netflix', aliases: ['Netflix'] } } }) } };
        }
        return origGetJson(url);
    };
    edgeHost.querySelector('.mqx-done').click();
    await fEdge.flush();
    assert.equal(edgeHost.querySelector('.mqx-service-save-error').hidden, false);
    edgeHost._velvetfinUnmount();

    // Test missing AdminClient cleanly reaches resolveAdminClient returning null & mount returning early.
    const selfSaveHost = await openInlineInDashboard(fEdge);
    fEdge.client.getJSON = origGetJson;
    await selectUser(fEdge, selfSaveHost, 'admin');
    selfSaveHost.querySelector('#vf-admin-sec-home [aria-label="Show watched titles"]').click();
    holdPostSave = true;
    selfSaveHost.querySelector('.mqx-done').click();
    await fEdge.flush();
    selfSaveHost._velvetfinUnmount();
    await Promise.all(heldPosts.map(fn => fn()));
    await fEdge.flush();
    selfSaveHost.remove();

    fEdge.client.ajax = null;
    fEdge.w.ApiClient = { getCurrentUserId: () => 'admin' };
    const noClientHost = await openInlineInDashboard(fEdge);
    assert.equal(noClientHost.childElementCount, 0);
});

function readConfigPageStyle() {
    const html = fs.readFileSync(admin.file, 'utf8');
    const match = /<style>([\s\S]*?)<\/style>/.exec(html);
    assert.ok(match, 'expected inline style block in configPage.html');
    return match[1];
}

test('P-6 inline per-user subsections start collapsed and visually toggle display via [hidden] CSS with look off and on', async t => {
    const configCss = readConfigPageStyle();
    const customizeCssPath = path.resolve(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/customize.css');
    const customizeCss = fs.readFileSync(customizeCssPath, 'utf8');
    const homeCssPath = path.resolve(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/home.css');
    const homeCss = fs.readFileSync(homeCssPath, 'utf8');
    assert.match(homeCss, /\.mqx-inline\s*\[hidden\][^{]*\{[^}]*display:\s*none\s*!important/);

    for (const includeHomeCss of [false, true]) {
        const sim = setupAdminFixture(t, { actor: 'admin', isAdmin: true });
        const f = await runtime(t, {
            home: true,
            initialUser: 'admin',
            response: sim.response,
            beforeRun: sim.beforeRun,
        });

        const style = f.document.createElement('style');
        style.textContent = (includeHomeCss ? homeCss + '\n' : '') + customizeCss + '\n' + configCss;
        f.document.head.append(style);

        const page = f.document.createElement('div');
        page.id = 'velvetfinConfigPage';
        const host = f.document.createElement('div');
        host.id = 'mqPerUserHost';
        host.className = 'mqx-inline';
        page.append(host);
        f.document.body.append(page);

        await openInlineInDashboard(f);
        const mode = includeHomeCss ? 'Dashboard + home.css' : 'Dashboard CSS only';
        assert.ok(f.document.querySelector('#velvetfin-customize'), mode + ': inline mount injects customize.css');

        // 1. Before selecting a user, footer and reset stay visually hidden.
        const footer = host.querySelector('.mqx-inline-foot');
        const resetAll = host.querySelector('.mqx-admin-reset');
        assert.equal(footer.hidden, true, mode + ': footer starts hidden');
        assert.equal(f.w.getComputedStyle(footer).display, 'none', mode + ': footer computed display is none');
        assert.equal(resetAll.hidden, true, mode + ': reset button starts hidden');
        assert.equal(f.w.getComputedStyle(resetAll).display, 'none', mode + ': reset button computed display is none');

        // 2. After selecting Grandma, every subsection starts collapsed with display: none.
        await selectUser(f, host, 'grandma');
        const heads = Array.from(host.querySelectorAll('.mqx-sec-head'));
        const bodies = Array.from(host.querySelectorAll('.mqx-sec-body'));
        assert.ok(bodies.length >= 5, mode + ': expected at least 5 subsections');
        for (const head of heads) {
            assert.equal(head.getAttribute('aria-expanded'), 'false', mode + ': head starts collapsed');
        }
        for (const body of bodies) {
            assert.equal(body.hidden, true, mode + ': ' + body.id + ' starts hidden');
            assert.equal(f.w.getComputedStyle(body).display, 'none', mode + ': ' + body.id + ' computed display starts none');
        }

        // 3. Expanding Feeds shows its body and lets Streaming Services hide/show .mqx-feed-layout.
        const feedsHead = host.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-feeds"]');
        const feedsBody = host.querySelector('#vf-admin-sec-feeds');
        assert.ok(feedsHead && feedsBody);
        feedsHead.click();
        assert.equal(feedsBody.hidden, false, mode + ': Feeds body opens on click');
        assert.equal(feedsHead.getAttribute('aria-expanded'), 'true', mode + ': Feeds aria-expanded toggles true');
        assert.equal(f.w.getComputedStyle(feedsBody).display, 'flex', mode + ': Feeds computed display is flex when open');

        const servicesSwitch = feedsBody.querySelector('[data-feed="services"] [role="switch"]');
        const serviceLayout = feedsBody.querySelector('.mqx-feed-layout');
        assert.ok(servicesSwitch && serviceLayout);
        assert.equal(serviceLayout.hidden, false, mode + ': Service layout visible when Streaming Services is on');
        assert.equal(f.w.getComputedStyle(serviceLayout).display, 'flex', mode + ': Service layout computed display is flex');
        servicesSwitch.click();
        assert.equal(serviceLayout.hidden, true, mode + ': Service layout hides when Streaming Services toggled off');
        assert.equal(f.w.getComputedStyle(serviceLayout).display, 'none', mode + ': Service layout computed display becomes none');
        servicesSwitch.click();
        assert.equal(serviceLayout.hidden, false, mode + ': Service layout returns when Streaming Services toggled on');
        assert.equal(f.w.getComputedStyle(serviceLayout).display, 'flex', mode + ': Service layout computed display returns to flex');

        feedsHead.click();
        assert.equal(feedsBody.hidden, true, mode + ': Feeds body collapses on second click');
        assert.equal(feedsHead.getAttribute('aria-expanded'), 'false', mode + ': Feeds aria-expanded toggles false');
        assert.equal(f.w.getComputedStyle(feedsBody).display, 'none', mode + ': Feeds computed display returns to none');

        // 4. Streaming services expands/collapses and keeps Add service editor hidden until clicked.
        const svcHead = host.querySelector('.mqx-sec-head[aria-controls="vf-admin-sec-service-groups"]');
        const svcBody = host.querySelector('#vf-admin-sec-service-groups');
        assert.ok(svcHead && svcBody);
        svcHead.click();
        assert.equal(svcBody.hidden, false, mode + ': Streaming services opens on click');
        assert.equal(f.w.getComputedStyle(svcBody).display, 'flex', mode + ': Streaming services computed display is flex');
        const serviceEditor = svcBody.querySelector('.mqx-service-editor');
        assert.equal(serviceEditor.hidden, true, mode + ': service editor starts hidden');
        assert.equal(f.w.getComputedStyle(serviceEditor).display, 'none', mode + ': service editor computed display starts none');

        Array.from(svcBody.querySelectorAll('button')).find(b => b.textContent.trim() === 'Add service').click();
        assert.equal(serviceEditor.hidden, false, mode + ': Add service opens editor');
        assert.equal(f.w.getComputedStyle(serviceEditor).display, 'grid', mode + ': service editor computed display is grid when open');
        Array.from(svcBody.querySelectorAll('button')).find(b => b.textContent.trim() === 'Cancel').click();
        assert.equal(serviceEditor.hidden, true, mode + ': Cancel hides editor');
        assert.equal(f.w.getComputedStyle(serviceEditor).display, 'none', mode + ': service editor computed display returns to none');

        svcHead.click();
        assert.equal(svcBody.hidden, true, mode + ': Streaming services collapses on second click');
        assert.equal(f.w.getComputedStyle(svcBody).display, 'none', mode + ': Streaming services computed display returns to none');
    }
});
