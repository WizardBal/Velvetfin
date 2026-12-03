const {test} = require('node:test'), assert = require('node:assert/strict');
const {runtime} = require('../../tools/dom_runtime.cjs');

const invalid = [
 ['null', () => null],
 ['truncated JSON', () => '{"CustomPrefs":'], ['array record', () => []],
 ['missing dictionary', () => ({})], ['array dictionary', () => ({CustomPrefs: []})],
 ['non-string value', () => ({CustomPrefs: {motion: 42}})],
 ['null value', () => ({CustomPrefs: {home: null}})],
 ['class record', () => new (class FutureRecord {constructor() {this.CustomPrefs = {};}})()],
 ['class dictionary', () => ({CustomPrefs: new (class FutureDictionary {})()})]
];

// Each variant exercises both the load and save code with the same unreadable
// record, then repairs that endpoint and proves a subsequent save can succeed.
// proves: VF-0409
for (const [name, make] of invalid) test(`VF-0409 current ${name} stays unconfirmed and cannot authorize any write`, async t => {
 const bad = make(), before = JSON.stringify(bad); let repaired = false;
 const f = await runtime(t, {
  beforeRun(w) {
   w.localStorage.setItem('velvetfin:prefs:server:server:viewer', JSON.stringify({version:1,serverId:'server',userId:'viewer',values:{home:'off',motion:'off',rowsOff:['gems'],libsHidden:null}}));
  },
  response(route) {
   if (route === 'DisplayPreferences/velvetfin') return !repaired ? bad : {CustomPrefs: {}};
  }
 });
 await f.Prefs.load(true);
 assert.equal(f.Prefs.unconfirmed, true);
 assert.equal(f.Prefs.loadedFor, null);
 assert.equal(f.Prefs.values.home, 'off', 'cached known values survive an unreadable response');
 assert.equal(f.Prefs.values.motion, 'off');
 assert.equal(await f.Prefs.save({motion: 'on'}), false);
 assert.equal(f.requests.filter(request => request.route === 'save').length, 0, 'save does not write after an unreadable read');
 assert.equal(JSON.stringify(bad), before, 'unreadable input object is unchanged');
 repaired = true;
 await f.Prefs.load(true);
 assert.equal(f.Prefs.unconfirmed, false);
 assert.equal(await f.Prefs.save({motion: 'off'}), true);
 assert.equal(f.requests.filter(request => request.route === 'save').length, 1);
});

test('VF-0409 valid empty and null-prototype dictionaries are readable, with unknown and large values preserved', async t => {
 const custom = Object.assign(Object.create(null), {home: 'off', look: '{"accent":"#123456"}', version: '99999', unknownFutureValue: 'X'.repeat(1_000_000)});
 const current = Object.assign(Object.create(null), {CustomPrefs: custom});
 const f = await runtime(t, {response: route => route === 'DisplayPreferences/velvetfin' ? current : undefined});
 await f.Prefs.load(true);
 assert.equal(f.Prefs.unconfirmed, false); assert.equal(f.Prefs.values.home, 'off'); assert.equal(f.Prefs.values.look.accent, '#123456');
 assert.equal(await f.Prefs.save({motion: 'off'}), true);
 const saved = JSON.parse(f.requests.filter(request => request.route === 'save').at(-1).options.data).CustomPrefs;
 assert.equal(saved.home, 'off'); assert.equal(saved.look, custom.look); assert.equal(saved.version, '99999'); assert.equal(saved.unknownFutureValue.length, 1_000_000);
 const empty = await runtime(t); await empty.Prefs.load(true); assert.equal(empty.Prefs.unconfirmed, false);
 assert.equal(await empty.Prefs.save({motion: 'off'}), true);
});

test('VF-0409 real fresh Jellyfin native nullable preferences remain readable and survive a Velvetfin save', async t => {
 const native = {chromecastVersion: 'stable', skipForwardLength: '30000', skipBackLength: '10000', enableNextVideoInfoOverlay: 'False', tvhome: null, dashboardTheme: null};
 const f = await runtime(t, {response: route => route.startsWith('DisplayPreferences/') ? {CustomPrefs: {...native}} : undefined});
 await f.Prefs.load(true); assert.equal(f.Prefs.unconfirmed, false);
 assert.equal(await f.Prefs.save({motion: 'off'}), true);
 const saved = JSON.parse(f.requests.filter(request => request.route === 'save').at(-1).options.data).CustomPrefs;
 assert.deepEqual({...saved, motion: undefined}, {...native, motion: undefined});
 assert.equal(saved.motion, 'off');
});

test('F-15 sanitize validates per-field look values and Customize handles corrupt stored look safely', async t => {
 const f = await runtime(t);
 assert.equal(f.Prefs.sanitize({ look: { accent: null, background: 'neon', play: 123, radius: 99, blur: -1, extra: 'x' } }).look, null);
 assert.deepEqual(JSON.parse(JSON.stringify(f.Prefs.sanitize({
  look: { accent: '#112233', background: 'neon', play: 'accent', radius: 12, blur: 999, unknown: true }
 }).look)), { accent: '#112233', play: 'accent', radius: 12 });
 f.Prefs.values = f.Prefs.sanitize({ look: { accent: null, extra: 'bad' } });
 await f.Customize.show();
 await f.flush();
 assert(f.Customize.open, 'Customize opens cleanly when malformed stored look was sanitized');
});
