const { within } = require('../../tools/test_support.cjs');
'use strict';
const { test } = require('node:test'), assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const group = name => ({ name, aliases: [name] });
const buttons = f => Array.from(f.document.querySelectorAll('.mqx-scrim:not(.is-leaving) button'));
const button = (f, text) => { const node = buttons(f).find(item => item.textContent.trim() === text); assert(node, `missing ${text}`); return node; };
const field = (f, label) => { const node = f.document.querySelector(`.mqx-scrim:not(.is-leaving) [aria-label="${label}"]`); assert(node, `missing ${label}`); return node; };
async function panel(f) {
 await f.Customize.show();
 const section = f.document.querySelector('[aria-controls="mqx-sec-service-groups"]');
 if (section.getAttribute('aria-expanded') === 'false') section.click();
}
function edit(f, original, next) {
 field(f, `Edit service ${original}`).click(); field(f, 'Service name').value = next;
 button(f, 'Save service').click();
}
async function base(t) {
 const f = await runtime(t, { home: true });
 assert(await f.Prefs.save({ serviceGroups: { custom: { 'custom-a': group('Anime'), 'custom-b': group('Crunchyroll') }, hidden: {} } }));
 return f;
}

test('swapping two custom names in one save preserves both service identities and confirmation', async t => {
 const f = await base(t);
 assert(await f.Prefs.save({ serviceGroups: { custom: { 'custom-a': group('Crunchyroll'), 'custom-b': group('Anime') }, hidden: {} } }));
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-a'].name, 'Crunchyroll');
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-b'].name, 'Anime');
 assert.equal(f.Prefs.unconfirmed, false); assert.equal(f.Prefs.loadedFor, 'viewer');
});

test('a chained rename and deletion is validated against the final server state', async t => {
 const f = await base(t);
 assert(await f.Prefs.save({ serviceGroups: { custom: { 'custom-a': group('Crunchyroll'), 'custom-b': group('Anime all') }, hidden: {} } }));
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-a'].name, 'Crunchyroll');
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-b'].name, 'Anime all');
 assert(await f.Prefs.save({ serviceGroups: { custom: { 'custom-a': null, 'custom-b': group('Crunchyroll') }, hidden: {} } }));
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-b'].name, 'Crunchyroll');
});

for (const value of ['  AnImE  ']) test(`real duplicate ${JSON.stringify(value)} does not post or clear confirmation`, async t => {
 const f = await base(t), before = f.requests.filter(request => request.route === 'save').length;
 assert.equal(await f.Prefs.save({ serviceGroups: { custom: { 'custom-b': group(value) }, hidden: {} } }), false);
 assert.equal(f.requests.filter(request => request.route === 'save').length, before);
 assert.equal(f.Prefs.unconfirmed, false); assert.equal(f.Prefs.loadedFor, 'viewer');
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-b'].name, 'Crunchyroll');
});

test('Customize allows a temporary duplicate while swapping, then saves the unique final draft', async t => {
 const f = await base(t); await panel(f);
 edit(f, 'Anime', 'Crunchyroll');
 assert(field(f, 'Edit service Crunchyroll'));
 const editButtons = buttons(f).filter(node => node.getAttribute('aria-label') === 'Edit service Crunchyroll');
 assert.equal(editButtons.length, 2, 'both draft groups can temporarily share a name');
 editButtons[1].click(); field(f, 'Service name').value = 'Anime'; button(f, 'Save service').click();
 button(f, 'Done').click(); await f.flush();
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-a'].name, 'Crunchyroll');
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-b'].name, 'Anime');
 assert.equal(f.Prefs.unconfirmed, false);
});

test('a duplicate introduced by a concurrent server edit reports its name without clearing confirmed settings', async t => {
 const f = await base(t); await panel(f); edit(f, 'Anime', 'New Service');
 const read = f.client.getJSON;
 f.client.getJSON = async url => url.includes('DisplayPreferences/velvetfin') ? { CustomPrefs: {
  serviceGroups: JSON.stringify({ hidden: [], custom: { 'custom-a': group('Anime'), 'custom-b': group(' new   service ') } })
 } } : read(url);
 const before = f.requests.filter(request => request.route === 'save').length;
 button(f, 'Done').click(); await f.flush();
 const alert = f.document.querySelector('.mqx-service-save-error');
 assert(alert && !alert.hidden); assert.match(alert.textContent, /Two services can't have the same name:.*new service/i);
 assert.equal(f.requests.filter(request => request.route === 'save').length, before);
 assert.equal(f.Prefs.unconfirmed, false); assert.equal(f.Prefs.loadedFor, 'viewer');
 assert.equal(f.Prefs.values.serviceGroups.custom['custom-a'].name, 'Anime');
});

test('an unrelated settings change remains possible when legacy server groups already duplicate a name', async t => {
 const f = await base(t);
 f.Prefs.values.serviceGroups.custom['custom-b'] = group('Anime');
 await panel(f);
 const motion = field(f, 'Motion');
 motion.click(); button(f, 'Done').click(); await f.flush();
 assert(!f.document.querySelector('.mqx-scrim:not(.is-leaving)'));
});

test('duplicate service validation scrolls and focuses the error without saving', async t => {
 const f = await base(t); await panel(f); edit(f, 'Anime', 'Crunchyroll');
 const alert = f.document.querySelector('.mqx-service-save-error'), calls = [];
 alert.scrollIntoView = options => calls.push(options.block);
 const before = f.requests.filter(request => request.route === 'save').length;
 button(f, 'Done').focus(); button(f, 'Done').click(); await f.flush();
 assert(!alert.hidden); assert.match(alert.textContent, /Two services can't have the same name:.*Crunchyroll/i);
 assert.deepEqual(calls, ['nearest']); assert.equal(f.document.activeElement, alert);
 assert.equal(f.requests.filter(request => request.route === 'save').length, before);
 assert.equal(f.Prefs.unconfirmed, false); assert.equal(f.Prefs.loadedFor, 'viewer'); assert.equal(f.Prefs.values.serviceGroups.custom['custom-a'].name, 'Anime');
});

test('a queued Customize service save preserves a concurrent preference save for the same actor', async t => {
 const f = await base(t); await panel(f); edit(f, 'Anime', 'New Service');
 const ajax = f.client.ajax; let release, entered;
 const started = new Promise(resolve => { entered = resolve; });
 const held = new Promise(resolve => { release = resolve; }); let count = 0;
 f.client.ajax = async options => { if (++count === 1) { entered(); await within(held, 10000, 'Waiting for held in check_service_rename.cjs'); } return ajax(options); };
 const other = f.Prefs.save({ motion: 'off' }); await within(started, 10000, 'Waiting for started in check_service_rename.cjs');
 button(f, 'Done').click(); await f.flush();
 assert.equal(count, 1, 'the service save waits for the earlier write');
 assert(f.Customize.open); assert(buttons(f).some(node => node.textContent.trim() === 'Saving…'));
 release(); assert.equal(await other, true); await f.flush();
 assert.equal(count, 2); assert(!f.Customize.open); assert.equal(f.Prefs.loadedFor, 'viewer');
 assert.equal(f.Prefs.values.motion, 'off'); assert.equal(f.Prefs.values.serviceGroups.custom['custom-a'].name, 'New Service');
 const posts = f.requests.filter(request => request.route === 'save').slice(-2);
 assert(posts.every(request => new URL(request.options.url).searchParams.get('userId') === 'viewer'));
 const saved = JSON.parse(posts[1].options.data).CustomPrefs;
 assert.equal(saved.motion, 'off'); assert.equal(JSON.parse(saved.serviceGroups).custom['custom-a'].name, 'New Service');
});
