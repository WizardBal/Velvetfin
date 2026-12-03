const {test}=require('node:test'),assert=require('node:assert/strict');
const {runtime}=require('../../tools/dom_runtime.cjs');

async function favoriteHome(t, { favorite = false, observe = false, initialUser = 'viewer' } = {}) {
 const favorites = new Set(), writes = [], reads = [], pending = [];
 let items, hold = false, fail = false;
 const f = await runtime(t, {
  home: true, clock: true, initialUser,
  config: { rows: ['mylist', 'recent', 'latestMovies', 'latestShows'], heroSource: 'latest', heroCount: 1 },
  beforeRun(_window, client, source) {
   if (observe) {
    _window.localStorage.setItem('jellyfin_credentials', JSON.stringify({ Servers: [{ UserId: initialUser, AccessToken: 'fixture' }] }));
    _window.eval('(' + require('../../plugin/tools/rig/e2e/lifecycle').instrument.toString() + ')()');
   }
   items = source;
   for (const item of items) {
    item.UserData.IsFavorite = favorite;
    if (favorite) favorites.add(item.Id);
   }
   const ajax = client.ajax;
   client.ajax = async options => {
    const url = new URL(options.url);
    if (url.pathname.startsWith('/UserFavoriteItems/')) {
     const id = url.pathname.split('/').at(-1);
     assert.equal(url.searchParams.get('userId'), client.getCurrentUserId());
     assert(['POST', 'DELETE'].includes(options.type));
     if (options.type === 'POST') favorites.add(id);
     else favorites.delete(id);
     writes.push({ id, method: options.type });
    }
    return ajax(options);
   };
  },
  response(route, query) {
   if (route !== 'Items' || query.get('IsFavorite') !== 'true' || query.get('SortBy') !== 'DateCreated') return;
   const selected = items.filter(item => ['Movie', 'Series'].includes(item.Type) && favorites.has(item.Id))
    .map(item => ({ ...item, UserData: { ...item.UserData, IsFavorite: true } }));
   const start = Number(query.get('StartIndex') || 0), limit = Number(query.get('Limit') || 30);
   const result = { Items: selected.slice(start, start + limit), TotalRecordCount: selected.length };
   reads.push(query.get('userId'));
   if (fail) throw Error('MyList native read is offline');
   if (hold) return new Promise(resolve => pending.push(() => resolve(result)));
   return result;
  }
 });
 const root = f.Home.root;
 const control = root.querySelector('.mqh-slide.is-active :is(.mqh-hero-fav, .mqh-mobile-list)');
 assert(control && !control.disabled, 'the real active Featured Favorite control is ready');
 const id = control.getAttribute('data-mq-userstate-id');
 assert(id && items.some(item => item.Id === id), 'the rendered Favorite belongs to a native fixture title');
 const row = () => root.querySelector('.mqh-row[data-row="mylist"]');
 const ids = () => Array.from(row().querySelectorAll('.mqh-card[data-id]'), card => card.dataset.id);
 assert(row() && !row().classList.contains('mqh-skel'), 'MyList has settled before the idle-path test');
 assert(!f.Home.cache.pending?.mylist && !f.Home.cache.livePending?.mylist, 'no earlier MyList writer can hide the idle-path bug');
 const toggle = async () => {
  control.click();
  await f.flush();
  assert(!control.disabled, 'the native Favorite write has completed');
 };
 return { ...f, root, control, id, row, ids, toggle, favorites, writes, reads, pending,
  holdReads(value) { hold = value; }, failReads(value) { fail = value; } };
}

function lifecyclePage(f) {
 const vm = require('node:vm'), frame = new URL(f.w.location.href), fragment = frame.hash;
 frame.hash = '';
 return {
  rigEnvironment: { engine: 'chromium' },
  context: { newCDPSession: async () => ({ send: async () => ({ frameTree: { frame: {
   id: 'owned-frame', loaderId: 'owned-loader', url: frame.href, urlFragment: fragment
  } } }) }) },
  raw: { once() {}, locator(selector) {
   const nodes = () => Array.from(f.document.querySelectorAll(selector));
   return { count: async () => nodes().length, isVisible: async () => !nodes()[0]?.closest('.hide,[hidden]'),
    click: async () => { assert.equal(nodes().length, 1); nodes()[0].click(); } };
  } },
  evaluate: async (fn, arg) => JSON.parse(JSON.stringify(vm.runInContext('(' + fn.toString() + ')(argument)',
   vm.createContext({ argument: arg, window: f.w, performance: f.w.performance, location: f.w.location, Date: f.w.Date })))),
  async setViewport(width, height) { f.w.innerWidth = width; f.w.innerHeight = height; f.w.dispatchEvent(new f.w.Event('resize')); }
 };
}

function favoriteProgram(f) {
 const fs = require('node:fs'), vm = require('node:vm');
 const parser = require('../../tools/test-deps/node_modules/@babel/parser'), { visit } = require('../../tools/source-fixture.cjs');
 const source = fs.readFileSync(require.resolve('../../plugin/tools/rig/e2e/program'), 'utf8'), functions = [];
 visit(parser.parse(source), node => { if (node.type === 'FunctionDeclaration' && node.id.name === 'perform') functions.push(node); });
 assert.equal(functions.length, 1);
 return vm.runInNewContext('(' + source.slice(functions[0].start, functions[0].end) + ')', { settle: () => f.flush(), assert });
}

function nativeRowTruth(f) {
 return async route => {
  const query = new URL(route, f.w.location.href).searchParams;
  if (query.has('IsFavorite')) return { Items: f.items.filter(item => f.favorites.has(item.Id)) };
  if (query.has('IsPlayed')) return { Items: f.items.filter(item => item.UserData.Played) };
  return { Items: [f.episode] };
 };
}

test('F-13 an idle Home updates MyList after public Featured Favorite and Unfavorite without navigation', async t => {
 const f = await favoriteHome(t);
 const page = f.root.closest('#indexPage'), address = f.w.location.href;
 assert(!f.ids().includes(f.id));
 const initial = f.reads.length;
 await f.toggle();
 assert.equal(f.writes.at(-1).method, 'POST');
 assert(f.favorites.has(f.id), 'the native Favorite POST succeeded');
 assert(f.ids().includes(f.id), 'the idle MyList must show the successfully favorited title');
 await f.toggle();
 assert.equal(f.writes.at(-1).method, 'DELETE');
 assert(!f.favorites.has(f.id), 'the native Favorite DELETE succeeded');
 assert(!f.ids().includes(f.id), 'the idle MyList must remove the successfully unfavorited title');
 assert(f.row().hidden, 'an empty MyList retains its hidden live-row placeholder');
 assert.equal(f.reads.length, initial + 2, 'each completed idle mutation performs one current membership read');
 assert.equal(f.Home.root, f.root);
 assert.equal(f.root.closest('#indexPage'), page);
 assert.equal(f.w.location.href, address);
});

for (const interaction of ['focus', 'preview']) test('F-13 MyList defers a public Unfavorite while its row has ' + interaction, async t => {
 const f = await favoriteHome(t, { favorite: true });
 const row = f.row(), initial = f.reads.length;
 const card = row.querySelector('.mqh-card[data-id="' + f.id + '"]');
 assert(card, 'the active Featured title is in the current native MyList window');
 if (interaction === 'focus') card.querySelector('button').focus();
 else { f.Pop.open(card); assert.equal(f.Pop.card, card); assert(f.Pop.node); }
 const unrelated = f.requests.filter(request => request.route === 'Items' && request.query.IsFavorite !== 'true').length;
 await f.toggle();
 assert(!f.favorites.has(f.id), 'the native Unfavorite completed');
 assert.equal(f.reads.length, initial, 'a busy row is checked before any membership GET');
 assert.equal(f.row(), row);
 assert(f.ids().includes(f.id), 'the row under the current interaction stays intact');
 assert(f.root._mqHome.dirty.has('mylist'));
 await f.advance(10000); await f.flush();
 assert.equal(f.reads.length, initial, 'the existing deferred job does not poll the backend while the row stays busy');
 if (interaction === 'focus') f.document.activeElement.blur();
 else f.Pop.close(true);
 await f.advance(10000); await f.flush();
 assert(!f.ids().includes(f.id), 'the same Home catches up after the interaction ends');
 assert.equal(f.reads.length, initial + 1);
 assert(!f.root._mqHome.dirty.has('mylist'));
 assert.equal(f.requests.filter(request => request.route === 'Items' && request.query.IsFavorite !== 'true').length, unrelated,
  'the exact MyList job does not read Recent, Latest Movies or Latest Shows');
 assert.equal(f.Home.root, f.root);
});

test('F-13 a MyList row becoming busy during its native refresh preserves the dirty key until release', async t => {
 const f = await favoriteHome(t, { favorite: true });
 const row = f.row();
 f.holdReads(true);
 await f.toggle();
 assert.equal(f.pending.length, 1);
 row.querySelector('button').focus();
 f.pending.shift()(); await f.flush();
 assert.equal(f.row(), row);
 assert(f.ids().includes(f.id));
 assert(f.root._mqHome.dirty.has('mylist'), 'a busy publication cannot consume the changed membership');
 f.document.activeElement.blur(); f.holdReads(false);
 await f.advance(10000); await f.flush();
 assert(!f.ids().includes(f.id));
});

test('F-13 public Favorite writes during a native MyList read coalesce one fresh follow-up without overlap', async t => {
 const f = await favoriteHome(t);
 const initial = f.reads.length;
 f.holdReads(true);
 f.Home.refreshLive('mylist'); await f.flush();
 assert.equal(f.pending.length, 1);
 await f.toggle();
 assert(f.favorites.has(f.id));
 assert.equal(f.pending.length, 1, 'the completed write shares the already-issued native read');
 f.pending.shift()(); await f.flush();
 assert.equal(f.pending.length, 1, 'exactly one current membership read follows the older response');
 assert.equal(f.reads.length, initial + 2);
 f.pending.shift()(); await f.flush();
 assert(f.ids().includes(f.id));
 assert.equal(f.pending.length, 0);
});

test('T-RACE-9 public Unfavorite during a held MyList read keeps Resize partial and the final membership strict', async t => {
 const lifecycle = require('../../plugin/tools/rig/e2e/lifecycle'), actor = 'a'.repeat(32);
 const f = await favoriteHome(t, { favorite: true, observe: true, initialUser: actor });
 const perform = favoriteProgram(f), observation = new lifecycle.Observation(), page = lifecyclePage(f);
 const state = { creds: { UserId: actor }, lifecycle: observation }, allowed = new Set(f.items.map(item => item.Id.toLowerCase()));
 const apiGet = nativeRowTruth(f);
 await f.advance(1);
 await observation.rows(page, state.creds, apiGet, allowed);
 const initialBaselineIndex = observation.checks.findLastIndex(check => check.passed && check.actual.membershipChecked &&
  check.actual.snapshot.roots.some(root => root.rows.mylist?.includes(f.id)));
 assert(initialBaselineIndex >= 0, 'the current actor has a strict, real rendered MyList baseline before the held read');
 const initialWriter = observation.checks[initialBaselineIndex].actual.snapshot.roots.find(root => root.visible).mylistWriter;
 assert.equal(initialWriter.owned, true, 'passive instrumentation sees the real current Home/cache owner');
 assert([initialWriter.stateId, initialWriter.cacheId].every(value => Number.isSafeInteger(value) && value > 0));
 const initial = f.reads.length;
 f.holdReads(true);
 f.Home.refreshLive('mylist'); await f.flush();
 assert.equal(f.pending.length, 1);
 await f.advance(1);
 await observation.rows(page, state.creds, apiGet, allowed);
 const baselineIndex = observation.checks.findLastIndex(check => check.passed && check.actual.membershipChecked &&
  check.actual.snapshot.roots.some(root => root.rows.mylist?.includes(f.id) && root.mylistWriter?.pending));
 assert(baselineIndex >= 0, 'the held native read has a strict pre-DELETE membership baseline');
 const baselineWriter = observation.checks[baselineIndex].actual.snapshot.roots.find(root => root.visible).mylistWriter;
 assert.equal(baselineWriter.stateId, initialWriter.stateId);
 assert.equal(baselineWriter.cacheId, initialWriter.cacheId);
 assert(Number.isSafeInteger(baselineWriter.pendingId) && baselineWriter.pendingId > 0);
 await f.advance(1);
 await perform(page, state, { action: 'favorite', value: 5 });
 assert.equal(f.writes.at(-1).method, 'DELETE');
 assert(!f.favorites.has(f.id));
 assert(f.ids().includes(f.id), 'the visible row still owns the pre-write native response');
 assert.equal(f.pending.length, 1, 'the public Favorite action does not await or duplicate its already-held read');
 await observation.rows(page, state.creds, apiGet, allowed, { skipMembership: true });
 await f.advance(1);
 await perform(page, state, { action: 'resize', value: 2 });
 let callbacks = 0;
 const pendingMyList = (log, snapshot, truth) => {
  callbacks++;
  const root = snapshot.roots.find(root => root.visible);
  const current = f.root._mqHome;
  const writers = [root?.mylistWriter, log.current.roots.find(root => root.visible)?.mylistWriter];
  if (!root || root.owner !== actor || snapshot.userId !== actor || truth.has(f.id) ||
   !current?.cache?.livePending?.mylist || !current.cache.liveQueued?.mylist || !current.dirty.has('mylist') ||
   !writers.every(writer => writer?.owned && writer.pending && writer.dirty && writer.queued &&
    writer.stateId === baselineWriter.stateId && writer.cacheId === baselineWriter.cacheId &&
    writer.pendingId === baselineWriter.pendingId)) return null;
  return { row: 'mylist', sourcePhase: 2, faultIndex: 0, observedAt: log.current.at, nativeDocument: log.nativeDocument,
   items: [{ id: f.id, writeIndex: 0, baselineIndex }] };
 };
 await observation.rows(page, state.creds, apiGet, allowed, { pendingMyList });
 const partial = observation.checks.at(-1);
 assert.equal(partial.passed, true, 'the held pre-write MyList response is not a completed membership failure');
 assert(callbacks > 0, 'Resize asks for the exact outstanding MyList membership proof');
 assert.equal(partial.actual.membershipChecked, false);
 assert.equal(partial.actual.pendingMembership.row, 'mylist');
 for (const kind of ['allowed', 'owner', 'other row', 'pending promise']) {
  await f.advance(1);
  const row = f.root.querySelector('.mqh-row[data-row="recent"]');
  const control = new lifecycle.Observation();
  control.checkedSnapshots = new Set(observation.checkedSnapshots);
  const held = f.Home.cache.livePending.mylist;
  if (kind === 'allowed') allowed.delete(f.id);
  else if (kind === 'owner') f.root._mqUser = 'another-actor';
  else if (kind === 'other row') row.dataset.row = 'rewatch';
  else f.Home.cache.livePending.mylist = Promise.resolve([]);
  try {
   await control.rows(page, state.creds, apiGet, allowed, { pendingMyList });
   const check = control.checks.at(-1);
   assert.equal(check.passed, false, kind + ' remains strict while MyList is pending');
   assert(check.actual.wrong.some(wrong => kind === 'owner' ? wrong.owner === 'another-actor' :
    kind === 'allowed' ? wrong.id === f.id && wrong.reason === 'not visible to current account' :
     wrong.row === (kind === 'other row' ? 'rewatch' : 'mylist')));
  } finally {
   allowed.add(f.id); f.root._mqUser = actor;
   if (row) row.dataset.row = 'recent';
   f.Home.cache.livePending.mylist = held;
  }
 }
 f.pending.shift()(); await f.flush();
 assert.equal(f.pending.length, 1, 'only one fresh membership read follows the old response');
 assert.equal(f.reads.length, initial + 2);
 f.pending.shift()(); await f.flush();
 assert.equal(f.pending.length, 0);
 assert(!f.ids().includes(f.id), 'the fresh native response removes the unfavorited title');
 await f.advance(1);
 const final = new lifecycle.Observation();
 final.checkedSnapshots = new Set(observation.checkedSnapshots);
 await final.rows(page, state.creds, apiGet, allowed);
 assert.equal(final.checks.at(-1).passed, true);
 assert.equal(final.checks.at(-1).actual.membershipChecked, true);
 assert.equal(final.checks.at(-1).actual.pendingMembership, undefined, 'final verification receives no partial-membership option');
});

test('T-RACE-9 a completed public empty MyList retires only its own recovery expectation', async t => {
 for (const mode of ['empty MyList', 'native Favorites nonempty', 'other expected family empty', 'render pending', 'wrong owner']) {
  await t.test(mode, async t => {
   const fs = require('node:fs'), vm = require('node:vm'), { createRequire } = require('node:module');
   const actor = 'a'.repeat(32), f = await favoriteHome(t, { favorite: true, observe: true, initialUser: actor });
   f.favorites.clear(); f.favorites.add(f.id);
   f.Home.refreshLive('mylist'); await f.flush();
   assert.deepEqual(f.ids(), [f.id], 'the native fixture and real rendered MyList begin with one Favorite');
   const file = require.resolve('../../plugin/tools/rig/e2e/lifecycle'), loaded = { exports: {} }, nativeRequire = createRequire(file);
   const load = name => name === './playwright' ? { sleep: async ms => { await f.advance(ms); await f.flush(); } } : nativeRequire(name);
   vm.runInNewContext('(function(require,module,exports){' + fs.readFileSync(file, 'utf8') + '\n})',
    { Date: f.w.Date, URL, console })(load, loaded, loaded.exports);
   const lifecycle = loaded.exports, observation = new lifecycle.Observation(), page = lifecyclePage(f), perform = favoriteProgram(f);
   const creds = { UserId: actor }, allowed = new Set(f.items.map(item => item.Id.toLowerCase())), truth = nativeRowTruth(f);
   await f.advance(1);
   observation.remember((await lifecycle.read(page)).current);
   await observation.rows(page, creds, truth, allowed);
   const expected = observation.expectedRows.slice();
   assert(expected.includes('mylist') && expected.length > 1, 'the known healthy Home includes MyList and other populated families');
   await f.advance(1);
   await perform(page, { creds, lifecycle: observation }, { action: 'favorite', value: 4 });
   assert.equal(f.writes.at(-1).method, 'DELETE');
   assert.equal(f.favorites.size, 0);
   assert.deepEqual(f.ids(), [], 'the completed native response publishes a genuinely empty MyList');
   if (mode === 'native Favorites nonempty') f.favorites.add(f.id);
   else if (mode === 'other expected family empty') {
    const key = expected.find(key => key !== 'mylist');
    const row = Array.from(f.root.querySelectorAll('.mqh-row[data-row]')).find(row => row.dataset.row === key);
    assert(row);
    for (const card of row.querySelectorAll('.mqh-card[data-id]')) card.remove();
   } else if (mode === 'render pending') f.root._mqHome.pending = Promise.resolve();
   else if (mode === 'wrong owner') f.root._mqUser = 'another-actor';
   await f.advance(1);
   await observation.rows(page, creds, truth, allowed);
   if (mode !== 'empty MyList') {
    assert.deepEqual(observation.expectedRows, expected, mode + ' cannot retire a known row');
    return;
   }
   assert.deepEqual(observation.expectedRows, expected.filter(key => key !== 'mylist'),
    'a successful completed Unfavorite retires only MyList while every other expected family stays required');
   const at = f.w.Date.now(), fault = { kind: 'status', status: 503, url: new URL('/Velvetfin/Settings', f.w.location.href).href,
    at, completedAt: at };
   await observation.recover(page, { events: [fault] }, actor);
   const recovered = observation.checks.at(-1);
   assert.equal(recovered.id, 'home-recovers-after-clear');
   assert.equal(recovered.passed, true, 'real recovery accepts the currently healthy Home with its intentionally empty MyList');
   assert.deepEqual(recovered.actual.expectedRows, expected.filter(key => key !== 'mylist'));
  });
 }
});

test('F-13 a failed idle MyList read stays dirty for the next real cached render', async t => {
 const f = await favoriteHome(t);
 const initial = f.reads.length;
 f.failReads(true);
 await f.toggle();
 assert(f.favorites.has(f.id), 'the native Favorite write itself succeeded');
 assert(!f.ids().includes(f.id), 'a failed membership read keeps the previous row');
 assert(f.root._mqHome.dirty.has('mylist'), 'failed publication retains the changed feed');
 assert.equal(f.reads.length, initial + 1, 'the failure does not start a background retry loop');
 f.failReads(false);
 await f.Home.render(f.root); await f.flush();
 assert(f.ids().includes(f.id), 'the next actual render refreshes the dirty cached row');
 assert.equal(f.reads.length, initial + 2);
});

for (const change of ['hidden', 'Browse', 'actor', 'client', 'cache', 'root', 'disposed']) {
 test('F-13 an idle MyList response cannot publish after ' + change, async t => {
  const f = await favoriteHome(t);
  const page = f.root.closest('#indexPage'), row = f.row(), cache = f.Home.cache;
  f.holdReads(true); await f.toggle();
  assert.equal(f.pending.length, 1);
  if (change === 'hidden') page.classList.add('hide');
  else if (change === 'Browse') { await f.Browse.open('recent'); await f.flush(); }
  else if (change === 'actor') f.setUser('replacement');
  else if (change === 'client') f.w.ApiClient = { ...f.client };
  else if (change === 'cache') f.Home.cache = { ...cache, rows: { ...cache.rows } };
  else if (change === 'root') f.root.remove();
  else cache.disposed = true;
  const reads = f.reads.length;
  f.pending.shift()(); await f.flush();
  if (change === 'root') {
   assert(!f.root.isConnected && !row.isConnected, 'native root retirement destroys the old row');
   assert(!f.root.querySelector('.mqh-card[data-id="' + f.id + '"]'));
  } else {
   assert.equal(f.row(), row);
   assert(!f.ids().includes(f.id), 'an obsolete or hidden writer cannot change the displayed row');
  }
  assert.equal(f.reads.length, reads, 'there is no unowned follow-on request');
  if (change === 'hidden' || change === 'Browse') assert(f.root._mqHome.dirty.has('mylist'));
 });
}

for (const change of ['hidden', 'Browse', 'disabled']) test('F-13 a quiet MyList refresh issues no read for ' + change, async t => {
 const f = await favoriteHome(t);
 const page = f.root.closest('#indexPage');
 if (change === 'hidden') page.classList.add('hide');
 else if (change === 'Browse') { await f.Browse.open('recent'); await f.flush(); }
 else f.Prefs.values.rowsOff = ['mylist'];
 const reads = f.reads.length;
 f.Home.markDirty('mylist'); await f.flush();
 assert.equal(f.reads.length, reads);
 assert(f.root._mqHome.dirty.has('mylist'));
});

for (const change of ['cache', 'state', 'root', 'actor']) test('F-13 an exact queued MyList key cannot outlive its ' + change, async t => {
 const f = await favoriteHome(t, { favorite: true });
 const added = new Map();
 if (change === 'root') {
  const prototype = f.w.AbortSignal.prototype;
  const add = prototype.addEventListener, remove = prototype.removeEventListener;
  prototype.addEventListener = function (type, listener, options) {
   if (type === 'abort') added.set(listener, this);
   return add.call(this, type, listener, options);
  };
  prototype.removeEventListener = function (type, listener, options) {
   if (type === 'abort' && added.get(listener) === this) added.delete(listener);
   return remove.call(this, type, listener, options);
  };
  t.after(() => { prototype.addEventListener = add; prototype.removeEventListener = remove; });
 }
 f.row().querySelector('button').focus();
 await f.toggle();
 const timer = [...f.timers].find(([, task]) => task.at === f.w.Date.now() + 10000);
 assert(timer, 'the existing deferred job owns the single delayed refresh');
 if (change === 'root') assert.equal(added.size, 1, 'the existing deferred job owns one abort listener');
 const reads = f.reads.length;
 if (change === 'cache') f.Home.cache = { ...f.Home.cache, rows: { ...f.Home.cache.rows } };
 else if (change === 'state') f.root._mqHome = { ...f.root._mqHome };
 else if (change === 'root') f.Home.destroy(f.root);
 else { f.setUser('replacement'); f.w.dispatchEvent(new f.w.Event('popstate')); await f.flush(); }
 const currentReads = f.reads.length;
 if (change === 'actor') assert(!f.timers.has(timer[0]), 'retiring the account releases its existing job immediately');
 f.document.activeElement?.blur();
 await f.advance(10000); await f.flush();
 assert.equal(f.reads.length, currentReads, 'a retired exact-key owner cannot refresh a replacement render');
 assert(!f.timers.has(timer[0]), 'the obsolete job leaves no timeout behind');
 if (change === 'root') assert.equal(added.size, 0, 'an expired retired-root job releases its abort listener');
 if (change !== 'actor') assert.equal(f.reads.length, reads);
});

test('F-13 aborted deferred MyList ownership cannot retain a replaced render on a live root', async t => {
 const f = await favoriteHome(t, { favorite: true });
 const state = f.root._mqHome, cache = f.Home.cache, writes = [];
 const prototype = f.w.WeakMap.prototype, set = prototype.set;
 prototype.set = function (key, value) {
  if (key === f.root || key === state || key === cache) writes.push(value);
  return set.call(this, key, value);
 };
 t.after(() => { prototype.set = set; });
 f.row().querySelector('button').focus(); await f.toggle();
 const timer = [...f.timers].find(([, task]) => task.at === f.w.Date.now() + 10000);
 assert(timer);
 f.setUser('replacement');
 f.Home.queueFeeds();
 assert(!f.timers.has(timer[0]), 'session adoption aborts the old existing deferred job');
 assert(f.root.isConnected && f.Home.root === f.root, 'the native root has not yet been retired');
 f.root._mqHome = { ...state, cache: { ...cache } };
 assert(writes.length > 0, 'the actual deferred owner recorded weak identities');
 assert(writes.every(value => typeof value === 'number'), 'weak identity values must never retain a retired render or cache');
});

test('VF-0466 live refresh coalesces repeated shows and queues a dirty write',async t=>{
 let defer=false,active=0,maxActive=0;
 const pending=[];
 const f=await runtime(t,{home:true,response:(route,query)=>{
  if(route==='Shows/NextUp')return {Items:[]};
  if(route==='UserItems/Resume'&&defer){
   active++;maxActive=Math.max(maxActive,active);
   return new Promise(resolve=>pending.push({userId:query.get('userId'),finish:items=>{active--;resolve({Items:items});}}));
  }
 }});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();
 f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 await f.Home.show(page);await f.flush();
 const row=()=>f.Home.root.querySelector('.mqh-row[data-row="continue"]');
 const ids=()=>Array.from(row().querySelectorAll('.mqh-card[data-id]'),card=>card.getAttribute('data-id'));
 assert(row()&&!row().classList.contains('mqh-skel'),'initial row has rendered');
 assert.deepEqual(ids(),['episode']);
 const initialRow=row(),initialRequests=f.requests.filter(r=>r.route==='UserItems/Resume').length;
 defer=true;
 await f.Home.show(page);await f.flush();
 assert.equal(pending.length,1,'one live request begins');
 await f.Home.show(page);await f.Home.show(page);await f.flush();
 assert.equal(pending.length,1,'reentry does not start another live request');
 assert.equal(f.requests.filter(r=>r.route==='UserItems/Resume').length,initialRequests+1);
 assert.strictEqual(row(),initialRow);assert.deepEqual(ids(),['episode']);
 f.Home.markDirty('continue');await f.Home.show(page);await f.flush();
 assert.equal(pending.length,1,'dirty write waits for the pending live request');
 assert.strictEqual(row(),initialRow);assert.deepEqual(ids(),['episode']);
 pending[0].finish([{...f.episode,Id:'live-episode',SeriesId:'live-series'}]);await f.flush();
 assert.equal(pending.length,2,'exactly one fresh request follows');
 assert.deepEqual(ids(),['live-episode'],'completed live response remains published while the fresh request waits');
 await f.Home.show(page);await f.flush();
 assert.equal(pending.length,2);assert.deepEqual(ids(),['live-episode']);
 pending[1].finish([{...f.episode,Id:'fresh-episode',SeriesId:'fresh-series'}]);await f.flush();
 assert.deepEqual(ids(),['fresh-episode']);
 assert.deepEqual(pending.map(p=>p.userId),['viewer','viewer']);
 assert.equal(f.requests.filter(r=>r.route==='UserItems/Resume').length,initialRequests+2);
 assert.equal(maxActive,1,'live requests never overlap');assert.equal(active,0);
});

test('VF-0466 a repeated home show does not refresh a row still loading on first render',async t=>{
 const f=await runtime(t,{home:true});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;
 f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 let finish,calls=0;
 f.Data.continueWatching=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
 await f.Home.show(page);await f.flush();
 assert.equal(calls,1,'first visible row starts once');
 assert(f.Home.root.querySelector('.mqh-skel[data-row="continue"]'));
 await f.Home.show(page);await f.flush();
 assert.equal(calls,1,'a repeated show must not start a parallel refresh');
 finish([f.episode]);await f.flush();
 assert(f.Home.root.querySelector('.mqh-row[data-row="continue"]:not(.mqh-skel)'));
});

test('VF-0466 a dirty row is refreshed after its pending initial load without overlap',async t=>{
 const f=await runtime(t,{home:true});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();
 f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 const pending=[];
 f.Data.continueWatching=()=>new Promise(resolve=>pending.push(resolve));
 await f.Home.show(page);await f.flush();assert.equal(pending.length,1);
 f.Home.markDirty('continue');
 await f.Home.show(page);await f.Home.show(page);await f.flush();
 assert.equal(pending.length,1,'a dirty refresh waits for the older response');
 pending[0]([f.episode]);await f.flush();
 assert.equal(pending.length,2,'one fresh request follows the older response');
 pending[1]([{...f.episode,SeriesName:'Updated series'}]);await f.flush();
 assert.match(f.Home.root.querySelector('[data-row="continue"]').textContent,/Updated series/);
});

test('VF-0466 a write during the initial request schedules a fresh read even without another show',async t=>{
 const f=await runtime(t,{home:true});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();
 f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 const pending=[];
 f.Data.continueWatching=()=>new Promise(resolve=>pending.push(resolve));
 await f.Home.show(page);await f.flush();assert.equal(pending.length,1);
 f.Home.markDirty('continue');pending[0]([f.episode]);await f.flush();
 assert.equal(pending.length,2);
 pending[1]([{...f.episode,SeriesName:'Updated series'}]);await f.flush();
 assert.match(f.Home.root.querySelector('[data-row="continue"]').textContent,/Updated series/);
});

for(const change of ['user','client','hidden','detached','new-cache'])test('VF-0466 queued refresh does not outlive '+change,async t=>{
 const f=await runtime(t,{home:true});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();
 f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 const pending=[];f.Data.continueWatching=()=>new Promise(resolve=>pending.push(resolve));
 await f.Home.show(page);await f.flush();assert.equal(pending.length,1);
 f.Home.markDirty('continue');
 if(change==='user')f.setUser('other');
 else if(change==='client')f.w.ApiClient={...f.client};
 else if(change==='hidden')page.classList.add('hide');
 else if(change==='detached')page.remove();
 else f.Home.cache=null;
 pending[0]([f.episode]);await f.flush();assert.equal(pending.length,1);
});

test('M-4 a retired Home releases its queued row refresh before the shared read settles',async t=>{
 const f=await runtime(t,{home:true});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();
 f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 const pending=[];f.Data.continueWatching=()=>new Promise(resolve=>pending.push(resolve));
 await f.Home.show(page);await f.flush();assert.equal(pending.length,1);
 const root=f.Home.root,cache=f.Home.cache;
 f.Home.markDirty('continue');
 assert.equal(cache.liveQueued?.continue,true,'the refresh is queued behind the held read');
 f.Home.unmount(tab);await f.flush();
 assert.equal(cache.liveQueued?.continue,undefined,'retiring Home releases the queued refresh immediately');
 let retiredLookups=0;
 const closest=root.closest.bind(root);
 root.closest=(selector)=>{retiredLookups++;return closest(selector);};
 pending[0]([f.episode]);await f.flush();
 assert.equal(retiredLookups,0,'settling the shared read does not inspect the retired Home');
 assert.equal(pending.length,1,'no stale refresh is dispatched');
});

test('M-4 an abort callback cannot start a row refresh while Home is being removed',async t=>{
 const f=await runtime(t,{home:true});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Home.dirty.clear();
 f.Prefs.rowsOn=()=>['continue'];f.Data.hero=async()=>[];
 let reads=0;f.Data.continueWatching=async()=>{reads++;return [f.episode];};
 await f.Home.show(page);await f.flush();assert.equal(reads,1);
 const root=f.Home.root,lifetime=root._mqHome.lifetime;
 let connectedDuringAbort=false;
 lifetime.signal.addEventListener('abort',()=>{
  connectedDuringAbort=root.isConnected;
  f.Home.refreshLive('continue');
 },{once:true});
 f.Home.unmount(tab);await f.flush();
 assert(connectedDuringAbort,'retirement aborts before removing the native DOM');
 assert.equal(reads,1,'the abort callback cannot start another read');
});

 test('VF-0466 two consumers share a pending cached row and its HTTP result',async t=>{
 let finish;
 const f=await runtime(t,{home:true,response:(route)=>{
  if(route==='UserItems/Resume')return new Promise(resolve=>{finish=resolve;});
 }});
 const page=f.document.getElementById('indexPage'),tab=page.querySelector('#homeTab');
 f.Home.unmount(tab);f.Home.cache=null;f.Prefs.rowsOn=()=>[];f.Data.hero=async()=>[];
 await f.Home.show(page);await f.flush();
 const cache=f.Home.cache, before=f.requests.filter(r=>r.route==='UserItems/Resume').length;
 const first=f.Home.cached(cache,'shared-resume',()=>f.Data.continueWatching());
 const second=f.Home.cached(cache,'shared-resume',()=>f.Data.continueWatching());
 assert.strictEqual(first,second,'consumers share the in-flight promise');
 await f.flush();assert.equal(f.requests.filter(r=>r.route==='UserItems/Resume').length,before+1);
 finish({Items:[{...f.episode,Id:'shared-episode'}]});
 const [a,b]=await Promise.all([first,second]);
 assert.strictEqual(a,b);assert.equal(a[0].Id,'shared-episode');
 assert.strictEqual(await f.Home.cached(cache,'shared-resume',()=>{throw Error('unexpected reload')}),a);
 assert.equal(f.requests.filter(r=>r.route==='UserItems/Resume').length,before+1);
});
