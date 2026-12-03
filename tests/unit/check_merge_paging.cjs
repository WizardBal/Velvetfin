const { within } = require('../../tools/test_support.cjs');
'use strict';
// L-23: bounded healthy-library cursors. Native ordering contracts are probed
// separately; this fixture deliberately treats ranking DTOs as untrusted.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const gate = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };
const id = number => number.toString(16).padStart(32, '0');
const normalize = value => String(value).replace(/-/g, '').toLowerCase();
const ids = rows => Array.from(rows, row => normalize(row.Id));
const PARENTS = [id(900001), id(900002)], HIDDEN = id(900003), SECRET = id(900004);

function ordered(rows, query) {
    const keys = String(query.SortBy || 'SortName').split(','), orders = String(query.SortOrder || 'Ascending').split(',');
    const value = (row, key) => key === 'DatePlayed' ? row.UserData.LastPlayedDate || '' :
        key === 'DateLastContentAdded' ? row.DateLastMediaAdded || '' : row[key] ?? '';
    return rows.slice().sort((a, b) => {
        for (let i = 0; i < keys.length; i++) {
            const x = value(a, keys[i]), y = value(b, keys[i]);
            const difference = x < y ? -1 : x > y ? 1 : 0;
            if (difference) return (orders[i] || orders[0]) === 'Descending' ? -difference : difference;
        }
        // Pinned Jellyfin appends Name after SortName with that direction.
        // Exact tuple ties have no ID ordering contract.
        const nameIndex = keys.indexOf('SortName');
        if (nameIndex !== -1 && a.Name !== b.Name) return (a.Name < b.Name ? -1 : 1) * ((orders[nameIndex] || orders[0]) === 'Descending' ? -1 : 1);
        return 0;
    });
}

async function fixture(t, count = 1000, { realVisible = false } = {}) {
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false });
    const rows = Array.from({ length: count }, (_, n) => ({ ...f.movies[n % f.movies.length], Id: id(n + 1), Name: 'Original ' + n,
        SortName: 'Tie ' + String(n % 13).padStart(2, '0'), DateCreated: '2026-01-' + String(1 + n % 9).padStart(2, '0') + 'T00:00:00.1234567Z',
        DateLastMediaAdded: n % 7 ? '2026-02-' + String(1 + n % 5).padStart(2, '0') + 'T00:00:00Z' : null,
        PremiereDate: n % 3 ? '2026-03-' + String(1 + n % 6).padStart(2, '0') + 'T00:00:00Z' : null,
        CommunityRating: n % 5 ? n % 10 : null,
        UserData: { IsFavorite: true, Played: true, LastPlayedDate: n % 4 ? '2026-04-01T00:00:00Z' : null } }));
    const membership = new Map([[PARENTS[0], rows.filter((_, n) => n % 2 === 0 || n % 11 === 0)],
        [PARENTS[1], rows.filter((_, n) => n % 2 !== 0 || n % 11 === 0)]]);
    const views = [...PARENTS, HIDDEN].map(Id => ({ Id, CollectionType: 'movies' }));
    const calls = [], accepted = [], imageRequests = [], state = { hook: null, rank: null, source: null, inventory: null, response: null, unknown: false };
    f.Visibility.ready = async () => {};
    f.Visibility.settingsKnown = () => true;
    f.Visibility.hidden = () => [HIDDEN];
    f.Visibility.views = views; f.Visibility.viewsAt = f.w.Date.now(); f.Visibility.viewsGeneration = 1;
    f.Visibility.viewsFor = 'viewer'; f.Visibility.viewsOwner = f.client; f.Visibility.viewsServer = 'server';
    f.Visibility.index = new f.w.Set([SECRET]); f.Visibility.builtAt = f.w.Date.now(); f.Visibility.unknown.clear();
    if (!realVisible) f.Visibility.visibleLibsFor = async () => views.slice(0, 2);
    const accept = f.UserState.accept;
    f.UserState.accept = function (row) { accepted.push(row.Id); return accept.call(this, row); };
    const original = f.client.getJSON;
    f.client.getJSON = async url => {
        const parsed = new URL(url), q = Object.fromEntries(parsed.searchParams);
        if (parsed.pathname !== '/Items') return original(url);
        const parent = q.ParentId, candidates = q.Ids && q.Ids.split(','), limit = Number(q.Limit), start = Number(q.StartIndex || 0);
        const kind = candidates ? 'rank' : q.EnableImages === 'false' && limit === 5000 && q.IncludeItemTypes === 'Movie,Series,Video,MusicVideo' ? 'inventory' : 'source';
        const call = { kind, query: q, returned: 0 }; calls.push(call);
        if (state.hook) await state.hook(call);
        if (candidates) {
            assert(!parent, 'ranking never combines ParentId and Ids');
            assert.equal(q.Fields, ''); assert.equal(q.EnableImages, 'false'); assert.equal(q.EnableUserData, 'false');
            assert(candidates.length <= 64, 'the ranking URL has a bounded candidate set');
            const allowed = new Map(rows.map(row => [normalize(row.Id), row]));
            let ranked = ordered(candidates.map(candidate => allowed.get(normalize(candidate))).filter(Boolean), q)
                .map(row => ({ Id: row.Id, Name: 'UNTRUSTED rank metadata', UserData: { IsFavorite: false } }));
            if (state.rank) ranked = state.rank(ranked, call);
            call.returned = ranked.length;
            const result = { Items: ranked, TotalRecordCount: ranked.length };
            return state.response ? state.response(result, call) : result;
        }
        assert(PARENTS.includes(parent) || (!parent && state.allowGlobal), 'media uses a visible parent or an explicitly enabled global fallback');
        let source = ordered(parent ? membership.get(parent) : rows, q);
        if (kind === 'source' && state.source) source = state.source(source, call);
        if (kind === 'inventory' && state.inventory) source = state.inventory(source, call);
        const selected = source.slice(start, start + limit); call.returned = selected.length;
        const result = { Items: selected, TotalRecordCount: source.length };
        return state.response ? state.response(result, call) : result;
    };
    const protocolPage = (query, start, limit, cursor, current) => f.Data.mergePage(query, start, limit, views.slice(0, 2), cursor, current);
    return { ...f, rows, membership, views, calls, accepted, imageRequests, state, protocolPage };
}

const params = (sortBy = 'SortName', sortOrder = 'Ascending') => ({ Recursive: true, IncludeItemTypes: 'Movie,Series', SortBy: sortBy, SortOrder: sortOrder });
async function collect(f, query, limit = 48) {
    let cursor = null, start = 0; const out = [];
    for (let pages = 0; pages < 1000; pages++) {
        const result = await f.protocolPage(query, start, limit, cursor);
        assert(result.items.length <= limit, 'excess buffered items remain for the following page');
        assert(result.cursor, 'a healthy supported scan returns its owned continuation');
        out.push(...result.items); start = result.next; cursor = result.cursor;
        if (result.done) { assert.equal(result.total, out.length); return { rows: out, cursor }; }
    }
    assert.fail('bounded fixture scan did not complete');
}

for (const [sort, order] of [['SortName', 'Ascending'], ['DateCreated,SortName', 'Descending,Ascending'], ['PremiereDate,SortName', 'Ascending,Ascending'], ['DatePlayed,SortName', 'Descending,Ascending']]) {
    test('L-23 native-ranked two-parent cursors retain all 1000 titles, ties and shared IDs: ' + sort + '/' + order, async t => {
        const f = await fixture(t), query = params(sort, order), result = await collect(f, query);
        assert.deepEqual(ids(result.rows), ids(ordered(f.rows, query)));
        assert.equal(new Set(ids(result.rows)).size, 1000);
        assert(result.rows.every(row => row.Name.startsWith('Original ')), 'rank DTO metadata is discarded');
        const original = new Set(f.rows);
        assert(result.rows.every(row => original.has(row)), 'rank order publishes the exact source objects');
        assert(f.calls.filter(call => call.kind === 'source').every(call => Number(call.query.Limit) <= 32));
        const sourceRows = f.calls.filter(call => call.kind === 'source').reduce((sum, call) => sum + call.returned, 0);
        const rankedRows = f.calls.filter(call => call.kind === 'rank').reduce((sum, call) => sum + call.returned, 0);
        assert(sourceRows < 1200); assert(rankedRows <= sourceRows * 2 + 64);
    });
}

test('L-23 protocol can collect a metadata inventory without growing source prefixes', async t => {
    const f = await fixture(t, 1250), result = (await collect(f, params('DateCreated,SortName', 'Descending,Ascending'), 1000)).rows;
    assert.deepEqual(new Set(ids(result)), new Set(ids(f.rows)));
    assert.equal(result.length, 1250);
    assert(f.calls.some(call => call.kind === 'rank'));
    assert(f.calls.filter(call => call.kind === 'source').every(call => Number(call.query.Limit) <= 32));
});

for (const mutation of ['missing']) test('L-23 untrusted ranking ' + mutation + ' IDs fail closed without accepting DTOs', async t => {
    const f = await fixture(t, 120);
    f.state.rank = ranked => ranked.slice(1);
    await assert.rejects(f.protocolPage(params(), 0, 48, null));
    assert.deepEqual(f.accepted, []); assert(!f.Items.has(SECRET));
    assert(!f.document.body.textContent.includes('UNTRUSTED rank metadata'));
});

test('L-23 hidden-only source candidates are rejected before a global ranking request', async t => {
    const f = await fixture(t, 120);
    f.state.source = source => [{ ...f.rows[0], Id: SECRET, Name: 'Hidden-only' }, ...source];
    await assert.rejects(f.protocolPage(params(), 0, 48, null));
    assert(!f.calls.some(call => call.kind === 'rank'));
    assert.deepEqual(f.accepted, []);
});

for (const [stage, change] of [['source', 'user'], ['source', 'hidden'], ['source', 'descriptor'], ['inventory', 'user'], ['inventory', 'hidden'], ['inventory', 'unknown'], ['rank', 'user'], ['rank', 'hidden'], ['rank', 'descriptor']]) {
    test('L-23 ' + change + ' during ' + stage + ' prevents cursor publication and further dispatch', async t => {
        const f = await fixture(t, 120), entered = gate(), release = gate(); let held = false;
        f.state.hook = async call => { if (!held && call.kind === stage) { held = true; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_merge_paging.cjs'); } };
        const pending = f.protocolPage(params(), 0, 48, null); await within(entered.promise, 10000, 'Waiting for entered.promise in check_merge_paging.cjs');
        if (change === 'user') f.setUser('other');
        else if (change === 'hidden') f.Visibility.hidden = () => [HIDDEN, PARENTS[0]];
        else if (change === 'descriptor') f.views[0].Id = HIDDEN;
        else f.Visibility.unknown.add(HIDDEN);
        const before = f.calls.length; release.resolve();
        await pending.catch(() => null);
        assert.deepEqual(f.accepted, []); assert.equal(f.calls.length, before);
    });
}

test('L-23 failed continuation preserves its original buffer, raw offsets and seen IDs for retry', async t => {
    const f = await fixture(t, 150), first = await f.protocolPage(params(), 0, 17, null);
    const before = ids(first.cursor.parents.flatMap(parent => parent.buffer));
    let fail = true;
    f.state.hook = call => { if (call.kind === 'rank' && fail) { fail = false; throw Error('temporary ranking failure'); } };
    await assert.rejects(f.protocolPage(params(), first.next, 48, first.cursor), /temporary/);
    assert.deepEqual(ids(first.cursor.parents.flatMap(parent => parent.buffer)), before);
    const retried = await f.protocolPage(params(), first.next, 48, first.cursor);
    assert.deepEqual(ids(first.items.concat(retried.items)), ids(ordered(f.rows, params()).slice(0, 65)));
});

test('L-23 unscoped paging waits for readiness when library visibility is incomplete', async t => {
    const f = await fixture(t, 60);
    f.Visibility.unknown.add(HIDDEN);
    await assert.rejects(f.Data.page(params(), 0, 48, null), { name: 'VisibilityUnknownError' });
    assert.deepEqual(f.calls, [], 'incomplete visibility must not start any media page');
    assert.deepEqual(f.accepted, []);
    f.Visibility.unknown.clear();
    const recovered = await f.Data.page(params(), 0, 48, null);
    assert.deepEqual(ids(recovered.items), ids(ordered(f.rows, params()).slice(0, 48)));
    assert(!ids(recovered.items).includes(SECRET));
});

test('L-23 exact ties spanning both 32-item buffers promise coverage, not invented ID order', async t => {
    const f = await fixture(t, 180);
    for (const row of f.rows) Object.assign(row, { Name: 'Same title', SortName: 'same title', DateCreated: '2026-01-01T00:00:00Z' });
    // Exact-tie rank permutations remain legal. The source streams retain
    // their own stable order, which differs deliberately between parents.
    f.membership.set(PARENTS[1], f.membership.get(PARENTS[1]).slice().reverse());
    let ranks = 0; f.state.rank = rows => ++ranks % 2 ? rows.slice().reverse() : rows;
    const result = await collect(f, params());
    assert.equal(result.rows.length, 180);
    assert.deepEqual(new Set(ids(result.rows)), new Set(ids(f.rows)));
    assert(f.calls.filter(call => call.kind === 'rank').length > 2);
});

for (const filter of [{ GenreIds: id(1234) }, { Genres: 'Drama' }, { IsFavorite: true }]) {
    test('L-23 unproven filter uses fallback eligibility: ' + JSON.stringify(filter), async t => {
        const f = await fixture(t, 120), query = { ...params(), ...filter };
        assert.equal(f.Data.mergeSupported(query, f.views.slice(0, 2)), false);
        const first = await f.protocolPage(params(), 0, 17, null), before = f.calls.length;
        await assert.rejects(f.protocolPage(query, first.next, 48, first.cursor), error => error.restartPaging === true);
        assert.equal(f.calls.length, before, 'a changed filter cannot reuse an old continuation');
    });
}

for (const invalid of [null, {}, { Id: null }, { Id: '' }, { Id: '--' }, { Id: 'x y' }, { Id: 'bad/id' }, { Id: 'x'.repeat(129) }]) {
    test('membership inventory rejects malformed ID ' + JSON.stringify(invalid), async t => {
        const f = await fixture(t, 120);
        f.state.inventory = source => [invalid, ...source.slice(1)];
        await assert.rejects(f.Visibility.verified([f.rows[0]], f.Data.scope()));
        assert.equal(f.Visibility.membershipCache, null);
        assert(!f.calls.some(call => call.kind === 'rank'));
    });
}

for (const later of [false, true]) test('membership inventory rejects normalized duplicate IDs ' + (later ? 'across pages' : 'within a page'), async t => {
    const f = await fixture(t, later ? 12000 : 120);
    f.state.inventory = (source, call) => {
        if (later && Number(call.query.StartIndex) === 0) return source;
        const out = source.slice(), at = later ? Number(call.query.StartIndex) : 1;
        out[at] = { ...out[0], Id: out[0].Id.toUpperCase().replace(/(.{8})(.{4})(.{4})(.{4})(.*)/, '$1-$2-$3-$4-$5') };
        return out;
    };
    await assert.rejects(f.Visibility.verified([f.rows[0]], f.Data.scope()));
    assert.equal(f.Visibility.membershipCache, null);
});

test('membership inventories allow the same title in distinct complete libraries', async t => {
    const f = await fixture(t, 120), shared = f.rows[0];
    assert(f.membership.get(PARENTS[0]).includes(shared) && f.membership.get(PARENTS[1]).includes(shared));
    assert.deepEqual(ids(await f.Visibility.verified([shared], f.Data.scope())), [shared.Id]);
    assert.equal(f.Visibility.membershipCache.allowed.size, 120);
});

for (const change of ['actor', 'hidden']) test('later membership page after ' + change + ' change cannot publish partial IDs', async t => {
    const f = await fixture(t, 12000), entered = gate(), release = gate(); let held = false;
    f.state.hook = async call => { if (!held && call.kind === 'inventory' && Number(call.query.StartIndex) > 0) { held = true; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_merge_paging.cjs'); } };
    const pending = f.Visibility.verified([f.rows[0]], f.Data.scope()); await within(entered.promise, 10000, 'Waiting for entered.promise in check_merge_paging.cjs');
    if (change === 'actor') f.setUser('other'); else f.Visibility.hidden = () => [HIDDEN, PARENTS[0]];
    const before = f.calls.length; release.resolve(); await assert.rejects(pending);
    assert.equal(f.Visibility.membershipCache, null); assert.equal(f.calls.length, before);
});

for (const stage of ['source', 'inventory', 'rank']) test('known history change during DatePlayed ' + stage + ' rejects the pending cursor', async t => {
    const f = await fixture(t, 120), entered = gate(), release = gate(); let held = false;
    f.state.hook = async call => { if (!held && call.kind === stage) { held = true; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_merge_paging.cjs'); } };
    const pending = f.protocolPage(params('DatePlayed,SortName', 'Descending,Ascending'), 0, 48, null); await within(entered.promise, 10000, 'Waiting for entered.promise in check_merge_paging.cjs');
    f.UserState.playedChanged(f.Data.scope()); const before = f.calls.length; release.resolve();
    await assert.rejects(pending, error => error.restartPaging === true);
    assert.equal(f.calls.length, before); assert.deepEqual(f.accepted, []);
});

test('history changes reject DatePlayed continuation while leaving unrelated ordering owned', async t => {
    const f = await fixture(t, 120), query = params('DatePlayed,SortName', 'Descending,Ascending');
    const first = await f.protocolPage(query, 0, 17, null);
    f.UserState.playedChanged(f.Data.scope()); const before = f.calls.length;
    await assert.rejects(f.protocolPage(query, first.next, 48, first.cursor), error => error.restartPaging === true);
    assert.equal(f.calls.length, before);
    assert((await f.protocolPage(params(), 0, 17, null)).items.length > 0);
});

test('Browse restores a committed native cursor and cancels an abandoned continuation without consuming it', async t => {
    const f = await fixture(t, 180);
    f.Browse.open('latestMovies'); await f.flush();
    const remembered = f.Browse.state, cursor = remembered.cursor;
    assert(cursor, 'the unfiltered supported Browse query uses its native continuation');
    const snapshot = cursor.parents.map(parent => ({ offset: parent.offset, ids: ids(parent.buffer) }));
    const entered = gate(), release = gate(); let held = false;
    f.state.hook = async call => { if (!held && call.kind === 'source') { held = true; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_merge_paging.cjs'); } };
    const abandoned = f.Browse.load(); await within(entered.promise, 10000, 'Waiting for entered.promise in check_merge_paging.cjs');
    f.Browse.detach(); const before = f.calls.length; release.resolve(); await abandoned;
    assert.equal(f.calls.length, before);
    assert.deepEqual(cursor.parents.map(parent => ({ offset: parent.offset, ids: ids(parent.buffer) })), snapshot);
    f.Browse.open('latestMovies', { fromUrl: true }); await f.flush();
    assert.equal(f.Browse.state.cursor, cursor, 'restoration reuses only the committed immutable cursor');
    assert.equal(f.Browse.state.next, remembered.next);
    f.state.hook = null; await f.Browse.load();
    assert.equal(new Set(ids(f.Browse.state.items)).size, f.Browse.state.items.length);
    assert(f.Browse.state.next > remembered.next);
});

for (const kind of ['source', 'rank']) test('M-4 retired merged Browse ' + kind + ' response never stamps titles', async t => {
    const f = await fixture(t, 180);
    f.Browse.open('latestMovies'); await f.flush();
    const remembered = f.Browse.state, cursor = remembered.cursor;
    assert(cursor);
    const snapshot = cursorSnapshot(cursor), committed = ids(remembered.items), actor = f.Data.scope();
    const entered = gate(), release = gate();
    const native = f.client.getJSON;
    let held;
    f.client.getJSON = function (url) {
        assert.equal(this, f.client);
        assert.equal(arguments.length, 1);
        const { pathname, searchParams } = new URL(url);
        const source = searchParams.has('ParentId') && searchParams.get('Limit') === '32';
        const rank = searchParams.has('Ids');
        const result = native.call(this, url);
        if (held || pathname !== '/Items' || !(kind === 'source' ? source : rank)) return result;
        held = result.then(envelope => ({
            ...envelope,
            Items: envelope.Items.map(item => Object.fromEntries(Object.entries(item)))
        }));
        entered.resolve();
        return release.promise.then(() => held);
    };
    t.after(release.resolve);
    const abandoned = f.Browse.load();
    await within(entered.promise, 10000, 'Waiting for a merged Browse ' + kind + ' response');
    const envelope = await held;
    assert(envelope.Items.length);
    assert(envelope.Items.every(item => f.stateRequest(item) === undefined));
    f.Browse.detach();
    const before = f.calls.length, accepted = f.accepted.length;
    release.resolve();
    await abandoned; await f.flush();
    assert(f.Data.sessionLifetime.isActive(actor));
    assert(envelope.Items.every(item => f.stateRequest(item) === undefined), 'the retired ' + kind + ' envelope is untouched');
    assert.equal(f.calls.length, before, 'the old continuation starts no follow-up request');
    assert.equal(f.accepted.length, accepted);
    assert.deepEqual(cursorSnapshot(cursor), snapshot);
    assert.deepEqual(ids(remembered.items), committed);
    f.Browse.sync(); await f.flush();
    assert.equal(f.Browse.state.cursor, cursor);
    await f.Browse.load(); await f.flush();
    const result = f.Browse.state;
    assert(result.next > remembered.next);
    assert.deepEqual(ids(result.items), ids(ordered(f.rows, f.Browse.params()).slice(0, result.items.length)));
    assert(result.items.every(item => item.Name.startsWith('Original ') && f.UserState.isCurrentRevision(f.stateRequest(item))));
});

for (const heldProof of [1, 2]) test('M-4 merged Browse releases a retired membership proof ' + heldProof, async t => {
    const f = await fixture(t, 130), entered = gate(), release = gate();
    const verify = f.Visibility.verified;
    let proofs = 0, settled = false;
    f.Visibility.verified = async function (...args) {
        const safe = await verify.apply(this, args);
        if (++proofs === heldProof) { entered.resolve(); await release.promise; }
        return safe;
    };
    const view = new f.w.AbortController();
    const outcome = f.Data.page(params(), 0, 48, null, undefined, view.signal)
        .then(() => { settled = true; return 'fulfilled'; }, error => { settled = true; return error.name; });
    try {
        await within(entered.promise, 10000, 'Waiting for the merged membership proof');
        view.abort(); await f.flush();
        const beforeRelease = settled, requests = f.calls.length;
        release.resolve();
        assert.equal(await outcome, 'StaleSessionError');
        await f.flush();
        assert.equal(f.calls.length, requests);
        assert.deepEqual(f.accepted, []);
        assert.equal(beforeRelease, true, 'the retired page stops waiting before its proof completes');
        const inventory = f.calls.filter(call => call.kind === 'inventory').length;
        const current = await f.Data.page(params(), 0, 48, null, undefined, new f.w.AbortController().signal);
        assert.deepEqual(ids(current.items), ids(ordered(f.rows, params()).slice(0, 48)));
        assert.equal(f.calls.filter(call => call.kind === 'inventory').length, inventory, 'the next page may reuse the shared proof');
    } finally { release.resolve(); }
});

test('M-4 merged Browse checks ownership again before accepting a finished page', async t => {
    const f = await fixture(t, 180);
    f.Browse.open('latestMovies'); await f.flush();
    const remembered = f.Browse.state, cursor = remembered.cursor;
    assert(cursor);
    const committed = ids(remembered.items), accepted = f.accepted.length;
    const finished = gate(), release = gate(), mergePage = f.Data.mergePage;
    f.Data.mergePage = async function (...args) {
        const result = await mergePage.apply(this, args);
        finished.resolve(result);
        await release.promise;
        return result;
    };
    t.after(release.resolve);
    const abandoned = f.Browse.load();
    const result = await within(finished.promise, 10000, 'Waiting for a completed native continuation');
    assert(result.items.length);
    assert.equal(f.accepted.length, accepted, 'nothing is accepted before the page is delivered');
    f.Browse.detach(); release.resolve();
    await abandoned; await f.flush();
    assert.equal(f.accepted.length, accepted, 'the finished page loses its right to accept titles on detach');
    assert.deepEqual(ids(remembered.items), committed);
    assert.equal(remembered.cursor, cursor);
});

test('Browse sort changes discard the previous native cursor', async t => {
    const f = await fixture(t, 180); f.Browse.open('latestMovies'); await f.flush();
    const previous = f.Browse.state.cursor; assert(previous);
    f.Browse.change({ sort: 'name' }); await f.flush();
    assert(f.Browse.state.cursor); assert.notEqual(f.Browse.state.cursor, previous);
    assert.equal(f.Browse.state.cursor.position, f.Browse.state.items.length);
    assert.equal(f.Browse.state.cursor.signature, f.Data.mergeSignature(f.Browse.params()));
});

for (const cause of ['an unsupported sort change', 'its lifetime boundary']) {
    test('L-19 merged paging rejects its previous cursor after ' + cause, async t => {
        const f = await fixture(t, 180);
        const query = params();
        const first = await f.Data.page(query, 0, 17, null);
        assert(first.cursor, 'two visible parents create a merged continuation');
        assert.equal(first.items.length, 17);
        const transfers = f.calls.length, publications = f.accepted.slice();

        if (cause === 'its lifetime boundary') f.w.Date.now = () => first.cursor.startedAt + 300000;
        f.state.allowGlobal = true;
        const continuation = cause === 'an unsupported sort change' ? params('Random') : query;

        const reason = cause === 'an unsupported sort change' ? 'Item paging visibility changed' : 'Item paging expired';
        await assert.rejects(f.Data.page(continuation, first.next, 17, first.cursor),
            error => error.restartPaging === true && error.message === reason);
        assert.equal(f.calls.length, transfers, 'an invalid continuation cannot request another native page');
        assert.deepEqual(f.accepted, publications, 'a retired cursor cannot publish any more titles');
    });
}

test('L-19 Browse Retry rebuilds a retired library cursor and an old Retry cannot restart the replacement feed', async t => {
    const f = await fixture(t, 180, { realVisible: true });
    f.Browse.open('latestMovies'); await f.flush();
    const previous = f.Browse.state, cursor = previous.cursor;
    assert(cursor);
    const before = f.calls.length, committed = ids(previous.items), snapshot = cursorSnapshot(cursor);
    // Model the library revision at the query boundary before any proactive
    // view refresh. The libraries, user, and URL still match.
    f.Visibility.viewsGeneration++;
    await f.Browse.load();
    assert.equal(f.calls.length, before, 'an obsolete cursor cannot dispatch a media read');
    assert.equal(previous.error, true);
    assert.equal(previous.cursor, cursor);
    assert.deepEqual(cursorSnapshot(cursor), snapshot);
    assert.deepEqual(ids(previous.items), committed);

    const retry = f.Browse.node._ui.end.querySelector('button');
    assert.equal(retry.textContent, 'Retry');
    retry.click(); await f.flush();
    const recovered = f.Browse.state;
    assert.ok(recovered !== previous, 'Retry must replace the retired feed state');
    assert.equal(recovered.error, false);
    assert.ok(recovered.cursor && recovered.cursor !== cursor, 'Retry must start a new owned cursor');
    assert.deepEqual(ids(recovered.items), committed);
    assert(f.calls.slice(before).some(call => call.kind === 'source' && call.query.StartIndex === '0'));
    const recoveredReads = f.calls.length;
    retry.click(); await f.flush();
    assert.equal(f.Browse.state, recovered);
    assert.equal(f.calls.length, recoveredReads);
});

// Exercise the public scan adapter as well as the merge protocol. These calls
// run Data.items from the asset chosen by dom_runtime/test_assets; no copied
// adapter or authoritative-asset fallback can hide candidate wiring changes.
const cursorSnapshot = cursor => ({
    position: cursor.position, rawStart: cursor.rawStart, seen: Array.from(cursor.seen), ranked: Array.from(cursor.ranked),
    parents: Array.from(cursor.parents, parent => ({ id: parent.id, offset: parent.offset, total: parent.total,
        done: parent.done, buffer: ids(parent.buffer), ids: Array.from(parent.ids) }))
});
const adapterParams = (query, scan, limit = 17) => ({ ...query, StartIndex: scan.consumed || 0, Limit: limit });
function assertPrivateRequests(f) {
    for (const call of f.calls) {
        assert.equal(call.query.userId, 'viewer');
        if (call.kind === 'rank') {
            assert(!call.query.Ids.split(',').includes(SECRET), 'hidden-only IDs never reach the permission-bypassing rank route');
        } else assert(PARENTS.includes(call.query.ParentId), 'media and membership reads stay within visible parents');
    }
    assert(!f.accepted.includes(SECRET)); assert(!f.Items.has(SECRET));
}

test('items scan adapter commits first and resumed native pages with shared hidden-library titles authorized by visible membership', async t => {
    const f = await fixture(t, 140, { realVisible: true }), query = params(), scan = {};
    const shared = f.rows[0];
    // A hidden-library index is not grounds to drop a title that still belongs
    // to a visible library. SECRET is hidden-only; shared belongs to both.
    f.Visibility.index = new f.w.Set([SECRET, shared.Id]);
    assert.deepEqual(ids(await f.Visibility.visibleLibsFor(query.IncludeItemTypes)), PARENTS);
    let out = [], previous = null, previousSnapshot = null;
    for (let pages = 0; pages < 20; pages++) {
        const page = await f.Data.items(adapterParams(query, scan), scan);
        if (previous) assert.deepEqual(cursorSnapshot(previous), previousSnapshot, 'resumption leaves its committed input cursor immutable');
        out.push(...page);
        assert.deepEqual(ids(page), ids(ordered(f.rows, query).slice(out.length - page.length, out.length)));
        assert.equal(scan.consumed, out.length); assert.equal(scan.merge.position, out.length);
        assert.equal(scan.rawStart, scan.merge.parents.reduce((sum, parent) => sum + parent.offset, 0));
        assert.equal(scan.done, scan.merge.parents.every(parent => parent.done && !parent.buffer.length));
        assert.deepEqual(f.accepted, ids(out), 'only committed original DTOs are accepted once');
        previous = scan.merge; previousSnapshot = cursorSnapshot(previous);
        if (scan.done) break;
    }
    assert.equal(scan.done, true); assert.deepEqual(ids(out), ids(ordered(f.rows, query)));
    assert.equal(out.filter(row => row.Id === shared.Id).length, 1);
    assert(out.every(row => row.Name.startsWith('Original ')), 'untrusted rank DTOs are not published');
    assert.equal(f.Visibility.membershipCache.allowed.size, 140);
    assert(!f.Visibility.membershipCache.allowed.has(SECRET));
    assert(f.calls.some(call => call.kind === 'source' && Number(call.query.StartIndex) > 0));
    assert(f.calls.filter(call => call.kind === 'source').every(call => call.query.Limit === '32'));
    assert(f.calls.some(call => call.kind === 'inventory')); assert(f.calls.some(call => call.kind === 'rank'));
    assertPrivateRequests(f);
});

for (const change of [{ SortOrder: 'Descending' }, { Fields: 'Genres' }, { IncludeItemTypes: 'Movie' }, { Genres: 'Drama' }]) {
    test('items scan adapter rejects changed continuation signature before dispatch: ' + JSON.stringify(change), async t => {
        const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params();
        await f.Data.items(adapterParams(query, scan), scan);
        const cursor = scan.merge, snapshot = cursorSnapshot(cursor), accepted = f.accepted.slice(), before = f.calls.length;
        await assert.rejects(f.Data.items(adapterParams({ ...query, ...change }, scan), scan), error => error.restartPaging === true);
        assert.equal(f.calls.length, before); assert.equal(scan.merge, cursor);
        assert.deepEqual(cursorSnapshot(cursor), snapshot); assert.deepEqual(f.accepted, accepted);
        const next = await f.Data.items(adapterParams(query, scan), scan);
        assert.deepEqual(ids(next), ids(ordered(f.rows, query).slice(17, 34)), 'the unchanged signature can still resume');
    });
}

test('items scan adapter marks oversized native inventories unsupported and uses filtered native ordering on subsequent pages', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params();
    // A real API count above the merge cap selects fallback; no manufactured
    // cursor fields or mergeSupported override is needed to reach this path.
    f.state.allowGlobal = true;
    f.state.response = (result, call) => call.kind === 'source' && call.query.ParentId && call.query.Limit === '32' ? { ...result, TotalRecordCount: 100001 } : result;
    const first = await f.Data.items({ ...query, Limit: 17, StartIndex: 0 }, scan);
    assert.equal(scan.mergeUnsupported, true); assert.equal(scan.merge, undefined);
    assert.deepEqual(ids(first), ids(ordered(f.rows, query).slice(0, 17)));
    assert(!f.calls.some(call => call.kind === 'rank')); assert(f.calls.some(call => call.kind === 'inventory'));
    const before = f.calls.length;
    const second = await f.Data.items({ ...query, Limit: 17, StartIndex: 17 }, scan);
    assert.deepEqual(ids(second), ids(ordered(f.rows, query).slice(17, 34)));
    assert(f.calls.slice(before).every(call => !call.query.ParentId && Number(call.query.StartIndex) > 0));
    assert.equal(new Set(ids(first.concat(second))).size, 34);
    assert(!f.accepted.includes(SECRET)); assert(!f.Items.has(SECRET));
});

test('L-19 an exact but unretained first-page membership proof falls back before ranking', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params();
    const expected = ordered(f.rows, query), hidden = { ...expected[0], Id: SECRET, Name: 'Hidden only' };
    f.rows.push(hidden);
    f.state.allowGlobal = true;
    const parent = PARENTS[0], source = f.membership.get(parent), total = 100001;
    f.state.response = (result, call) => {
        if (call.kind !== 'inventory' || call.query.ParentId !== parent) return result;
        const start = Number(call.query.StartIndex), limit = Number(call.query.Limit);
        // This broader membership read also sees videos outside the movie/series query.
        const Items = Array.from({ length: Math.min(limit, total - start) }, (_, offset) => {
            const index = start + offset;
            return source[index] || { Id: id(1000000 + index), Type: 'Video' };
        });
        return { Items, TotalRecordCount: total };
    };
    const NativeArray = f.w.Uint8Array;
    let packAttempts = 0;
    f.w.Uint8Array = function () { packAttempts++; throw new f.w.RangeError('simulated allocation failure'); };
    try {
        const first = await f.Data.items(adapterParams(query, scan), scan);
        const second = await f.Data.items(adapterParams(query, scan), scan);
        assert.deepEqual(ids(first.concat(second)), ids(expected.slice(0, 34)));
        assert.equal(scan.consumed, 34);
        assert.equal(scan.merge, undefined);
        assert.equal(f.Visibility.membershipCache, null);
        assert(packAttempts >= 2, 'the real packed path failed and verified without retaining its result');
        assert(f.calls.some(call => call.kind === 'source' && !call.query.ParentId));
        assert(!f.calls.some(call => call.kind === 'rank'), 'unretained proof never authorizes a global Ids ranking request');
        assert(!f.accepted.includes(SECRET));
    } finally { f.w.Uint8Array = NativeArray; }
});

for (const [sort, order] of [['SortName', 'Descending'], ['DateCreated', 'Ascending']]) {
    test('F-01 oversized real inventory retains filtered native ordering across pages: ' + sort + '/' + order, async t => {
        const f = await fixture(t, 0, { realVisible: true }), query = params(sort, order), scan = {};
        // The first parent alone crosses the real merge cap. The second has
        // overlapping and distinct titles; hidden-only rows interleave at both
        // ends of native ordering, making filtering and raw offsets observable.
        const make = (n, prefix = 'Visible') => ({ Id: id(n + 1), Name: prefix + n,
            SortName: String(n).padStart(8, '0'), DateCreated: new Date(1577836800000 + n * 1000).toISOString(),
            Type: 'Movie', MediaType: 'Video', UserData: {} });
        const large = Array.from({ length: 100001 }, (_, n) => make(n * 2 + 2));
        const extra = Array.from({ length: 20 }, (_, n) => make(100001 + n * 2));
        const shared = [large[0], large[large.length - 1]], secondParent = shared.concat(extra);
        const hidden = [make(0, 'Hidden'), make(200005, 'Hidden')];
        const visible = large.concat(extra), all = visible.concat(hidden);
        f.Visibility.index = new f.w.Set(hidden.concat(shared).map(row => row.Id));
        const sourceByParent = new Map([[PARENTS[0], ordered(large, query)], [PARENTS[1], ordered(secondParent, query)]]);
        const native = ordered(all, query), oracle = ordered(visible, query), calls = [], original = f.client.getJSON;
        f.client.getJSON = async url => {
            const parsed = new URL(url), q = Object.fromEntries(parsed.searchParams);
            if (parsed.pathname !== '/Items') return original(url);
            const parent = q.ParentId, start = Number(q.StartIndex || 0), limit = Number(q.Limit);
            assert(!q.Ids, 'the unsupported path cannot rank through an Ids query');
            assert(!parent || PARENTS.includes(parent));
            const inventory = !!parent && limit === 5000 && q.EnableTotalRecordCount === 'true';
            const source = parent ? sourceByParent.get(parent) : native;
            calls.push({ parent, start, limit, inventory, sort: q.SortBy, order: q.SortOrder });
            return { Items: source.slice(start, start + limit), TotalRecordCount: source.length };
        };
        let output = [], inventoryReads = null;
        for (let page = 0; page < 3; page++) {
            const rows = await f.Data.items({ ...query, Limit: 17, StartIndex: page * 17 }, scan);
            output.push(...rows);
            assert.deepEqual(ids(rows), ids(oracle.slice(page * 17, (page + 1) * 17)));
            const currentReads = calls.filter(call => call.inventory).length;
            assert(currentReads > 20, 'the real large inventory is enumerated in bounded pages');
            if (inventoryReads === null) inventoryReads = currentReads;
            else assert.equal(currentReads, inventoryReads, 'later rows reuse the complete visible inventory');
        }
        if (sort === 'SortName') assert.equal(scan.mergeUnsupported, true);
        else {
            assert.equal(f.Data.mergeSupported(query, f.views.slice(0, 2)), false);
            assert.equal(f.Data.nativeScanSupported(query, f.views.slice(0, 2)), true);
            assert.equal(scan.mergeUnsupported, undefined);
        }
        assert.equal(scan.merge, undefined);
        assert.equal(new Set(ids(output)).size, output.length);
        assert(output.some(row => shared.some(item => item.Id === row.Id)), 'a title shared with the hidden library remains visible');
        assert(hidden.every(row => !ids(output).includes(row.Id)), 'hidden-only titles never appear');
        const global = calls.filter(call => !call.parent);
        assert(global.length > 0);
        assert(global.every(call => call.limit <= 46 && call.sort === sort && call.order === order));
        assert.equal(global[0].start, 0);
        for (let i = 1; i < global.length; i++) assert.equal(global[i].start, global[i - 1].start + global[i - 1].limit);
        assert(global.every(call => call.start < 200), 'raw offsets grow by bounded windows');
        assert(hidden.every(row => !f.accepted.includes(row.Id) && !f.Items.has(row.Id)));
    });
}

test('items scan adapter keeps unproven filters on explicit-parent fallback', async t => {
    const f = await fixture(t, 90, { realVisible: true }), scan = {}, query = { ...params(), Genres: 'Drama' };
    const rows = await f.Data.items({ ...query, Limit: 19, StartIndex: 0 }, scan);
    assert.equal(rows.length, 19); assert.equal(scan.merge, undefined);
    assert(f.calls.length === 2 && f.calls.every(call => call.kind === 'source' && call.query.Genres === 'Drama' && call.query.Limit === '19'));
    assertPrivateRequests(f);
});

for (const [sort, orders] of [['DateCreated', ['Ascending', 'Descending']], ['DateLastContentAdded', ['Ascending']], ['PremiereDate', ['Ascending']], ['CommunityRating', ['Ascending']], ['DatePlayed', ['Ascending']]]) {
    for (const order of orders) {
        test('F-01 deterministic scalar ' + sort + '/' + order + ' uses filtered native scan order', async t => {
            const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params(sort, order);
            // Unique keys avoid asserting an invented native tie order.
            for (let n = 0; n < f.rows.length; n++) {
                const timestamp = new Date(1577836800000 + n * 1000).toISOString();
                Object.assign(f.rows[n], { DateCreated: timestamp, DateLastMediaAdded: timestamp,
                    PremiereDate: timestamp, CommunityRating: n });
                f.rows[n].UserData.LastPlayedDate = timestamp;
            }
            const visible = f.rows.slice(), shared = f.rows[0], secret = { ...f.rows[1], Id: SECRET, Name: 'Hidden only' };
            f.Visibility.index = new f.w.Set([shared.Id, SECRET]); f.rows.push(secret); f.state.allowGlobal = true;
            const expected = ordered(visible, query), result = [];
            for (let page = 0; page < 2; page++) {
                const rows = await f.Data.items({ ...query, Limit: 17, StartIndex: 17 * page }, scan);
                result.push(...rows); assert.deepEqual(ids(rows), ids(expected.slice(17 * page, 17 * (page + 1))));
            }
            const global = f.calls.filter(call => call.kind === 'source' && !call.query.ParentId);
            assert(global.length > 0, 'eligible scan uses native ordered windows');
            assert(global.every(call => call.query.SortBy === sort && call.query.SortOrder === order && Number(call.query.Limit) <= 46));
            assert(!ids(result).includes(SECRET)); assert(!f.accepted.includes(SECRET));
            if (order === 'Ascending') assert(ids(result).includes(shared.Id), 'visible membership preserves shared hidden-library titles');
            assert(f.calls.some(call => call.kind === 'inventory'));
        });
    }
}

for (const change of [{ SortBy: 'Random' }, { SortBy: 'SearchScore' }, { SortOrder: 'Sideways' }, { Genres: 'Drama' }]) {
    test('F-01 unproven native scan input keeps explicit parents: ' + JSON.stringify(change), async t => {
        const f = await fixture(t, 90, { realVisible: true }), scan = {}, query = { ...params('DateCreated', 'Ascending'), ...change };
        const rows = await f.Data.items({ ...query, Limit: 17, StartIndex: 0 }, scan);
        assert.equal(rows.length, 17); assert(f.calls.length > 0);
        assert(f.calls.every(call => PARENTS.includes(call.query.ParentId)), 'unproven query never uses the global scan');
    });
}

test('F-01 compound descending native scan uses the second key to order date ties across pages', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params('DateCreated,SortName', 'Descending,Descending');
    for (let n = 0; n < f.rows.length; n++) {
        f.rows[n].DateCreated = new Date(1577836800000 + Math.floor(n / 20) * 1000).toISOString();
        f.rows[n].SortName = 'Name ' + String(n).padStart(4, '0');
        f.rows[n].Name = f.rows[n].SortName;
    }
    const visible = f.rows.slice(), shared = f.rows[139], hidden = { ...f.rows[138], Id: SECRET, Name: 'Hidden only' };
    f.Visibility.index = new f.w.Set([shared.Id, SECRET]); f.rows.push(hidden); f.state.allowGlobal = true;
    const expected = ordered(visible, query), result = [];
    for (let page = 0; page < 3; page++) {
        const rows = await f.Data.items({ ...query, Limit: 17, StartIndex: page * 17 }, scan);
        result.push(...rows); assert.deepEqual(ids(rows), ids(expected.slice(page * 17, (page + 1) * 17)));
    }
    assert.equal(f.Data.mergeSupported(query, f.views.slice(0, 2)), false);
    assert(f.calls.some(call => call.kind === 'source' && !call.query.ParentId && call.query.SortOrder === 'Descending,Descending'));
    assert(ids(result).includes(shared.Id)); assert(!ids(result).includes(SECRET)); assert(!f.accepted.includes(SECRET));
    assert.equal(new Set(ids(result)).size, result.length);
});

for (const query of [
    params('DateCreated,SortName', 'Descending'),
    params('DateCreated', 'Descending,Ascending'),
    { ...params('DateCreated', 'Ascending'), SortOrder: undefined },
    { ...params('DateCreated', 'Ascending'), SortBy: undefined }
]) {
    test('F-01 incomplete sort vector stays on explicit-parent fallback: ' + JSON.stringify(query), async t => {
        const f = await fixture(t, 90, { realVisible: true }), scan = {};
        // Omitted keys must actually be absent from the request contract.
        const request = Object.fromEntries(Object.entries(query).filter(([, value]) => value !== undefined));
        const rows = await f.Data.items({ ...request, Limit: 17, StartIndex: 0 }, scan);
        assert.equal(rows.length, 17); assert(f.calls.length > 0);
        assert(f.calls.every(call => PARENTS.includes(call.query.ParentId)), 'an incomplete sort vector never issues a global scan');
        assert(!ids(rows).includes(SECRET)); assert(!f.accepted.includes(SECRET));
    });
}

test('F-01 deterministic scalar scan with unknown hidden membership keeps explicit parents', async t => {
    const f = await fixture(t, 90, { realVisible: true }), scan = {}, query = params('DateCreated', 'Ascending');
    f.Visibility.unknown.add(HIDDEN);
    const rows = await f.Data.items({ ...query, Limit: 17, StartIndex: 0 }, scan);
    assert.equal(rows.length, 17); assert(f.calls.length > 0);
    assert(f.calls.every(call => PARENTS.includes(call.query.ParentId)), 'unknown hidden membership never uses the global scan');
    assert(!f.accepted.includes(SECRET));
});

test('L-19 unknown hidden membership permits a confirmed parent but still checks combined Ids', async t => {
    const f = await fixture(t, 90, { realVisible: true }), query = params();
    f.Visibility.unknown.add(HIDDEN);
    const parent = PARENTS[0], before = f.calls.length;
    assert.deepEqual(ids(await f.Data.items({ ...query, ParentId: HIDDEN, Limit: 17 })), []);
    assert.deepEqual(ids(await f.Data.items({ ...query, ParentId: id(999999), Limit: 17 })), []);
    assert.equal(f.calls.length, before, 'hidden and unconfirmed parents start no native item read');

    const expected = ordered(f.membership.get(parent), query).slice(0, 17);
    assert.deepEqual(ids(await f.Data.items({ ...query, ParentId: parent, Limit: 17 })), ids(expected));
    assert.deepEqual(f.calls.map(call => [call.kind, call.query.ParentId]), [['source', parent]],
        'confirmed parent rows do not wait for unrelated membership inventory');

    // Jellyfin may ignore ParentId when Ids is present. Simulate its response
    // containing a hidden-only title despite the confirmed parent.
    const visible = expected[0], getJSON = f.client.getJSON;
    let combinedRead = 0;
    f.client.getJSON = async url => {
        const { pathname, searchParams } = new URL(url);
        if (pathname !== '/Items' || !searchParams.has('Ids')) return getJSON(url);
        assert.equal(searchParams.get('ParentId'), parent);
        combinedRead++;
        return { Items: [visible, { ...visible, Id: SECRET }], TotalRecordCount: 2 };
    };
    const filtered = await f.Data.items({ ...query, ParentId: parent, Ids: `${visible.Id},${SECRET}`, Limit: 17 });
    assert.deepEqual(ids(filtered), [visible.Id]);
    assert.equal(combinedRead, 1);
    assert(f.calls.some(call => call.kind === 'inventory'));
    assert(!f.accepted.includes(SECRET));
});

for (const recursive of [false, 'false']) test('F-01 non-recursive scan stays within visible parents: ' + String(recursive), async t => {
    const f = await fixture(t, 90, { realVisible: true }), scan = {}, query = { ...params('DateCreated', 'Ascending'), Recursive: recursive };
    f.state.allowGlobal = true;
    assert.equal(f.Data.nativeScanSupported(query), false);
    const rows = await f.Data.items({ ...query, Limit: 17, StartIndex: 0 }, scan);
    assert.equal(rows.length, 17); assert(f.calls.length > 0);
    assert(f.calls.every(call => PARENTS.includes(call.query.ParentId)), 'non-recursive reads remain scoped to visible parents');
    assert(f.calls.every(call => call.query.Recursive === 'false'));
    assert(!ids(rows).includes(SECRET)); assert(!f.accepted.includes(SECRET)); assert(!f.Items.has(SECRET));
});

test('L-23 one visible parent pages once in native order',async t=>{
    const f=await fixture(t,1000),query=params('DateCreated,SortName','Ascending,Ascending');
    f.membership.set(PARENTS[0],f.rows);
    f.Visibility.visibleLibsFor=async()=>[f.views[0]];
    const scan={strictLibraryFailures:true},out=[];let start=0;
    while(start<1000) {
        const rows=await f.Data.items({...query,StartIndex:start,Limit:80},scan);
        assert(rows.length,'page advances');out.push(...rows);start+=rows.length;
    }
    assert.deepEqual(ids(out),ids(ordered(f.rows,query)),'server order and exact title set survive every boundary');
    const reads=f.calls.filter(c=>c.kind==='source');
    assert.equal(reads.length,13);
    assert.deepEqual(reads.map(c=>Number(c.query.StartIndex)),Array.from({length:13},(_,i)=>i*80));
    assert(reads.every(c=>Number(c.query.Limit)===80),'source windows do not grow');
    assert.equal(reads.reduce((n,c)=>n+c.returned,0),1000,'source titles are read once');
    assert(f.calls.every(c=>c.query.ParentId===PARENTS[0]),'no hidden or global reads');
});

test('L-23 strict service catalog reads each visible parent once in bounded windows', async t => {
    const f = await fixture(t, 2300, { realVisible: true });
    const query = params('DateCreated,SortName', 'Descending,Ascending');
    const nativeSources = PARENTS.map(parent => ordered(f.membership.get(parent), query));
    for (const source of nativeSources) {
        assert(source.length > 1000 && source.length < 2000, 'each parent spans two windows');
        assert.equal(source[999].DateCreated, source[1000].DateCreated, 'a date tie crosses the native window');
    }
    assert(nativeSources[0].length + nativeSources[1].length > f.rows.length, 'parents share some titles');

    const output = ids(await f.Data.allServiceTitles());
    assert(f.calls.every(call => call.kind === 'source' && PARENTS.includes(call.query.ParentId) && !call.query.Ids),
        'strict discovery uses only the two explicit parent sources');
    for (const [index, parent] of PARENTS.entries()) {
        const windows = f.calls.filter(call => call.query.ParentId === parent);
        assert(windows.every(call => call.query.SortBy === query.SortBy && call.query.SortOrder === query.SortOrder),
            'the native parent order stays the same');
        assert.deepEqual(windows.map(call => [Number(call.query.StartIndex), Number(call.query.Limit), call.returned]),
            [[0, 1000, 1000], [1000, 1000, nativeSources[index].length - 1000]], 'each source window advances once');
    }

    const dates = [...new Set(f.rows.map(row => row.DateCreated))].sort().reverse();
    const expected = new Set();
    for (const date of dates) {
        for (const source of nativeSources) {
            for (const row of source) {
                if (row.DateCreated === date) expected.add(normalize(row.Id));
            }
        }
    }
    assert.equal(output.length, f.rows.length, 'every visible title appears exactly once');
    assert.deepEqual(output, [...expected], 'equal dates keep parent order and each native source order');
});

for (const loader of ['items', 'latest']) for (const failure of [new Error('visible parent unavailable'), undefined, null, false]) {
    test('T-RACE-9 ' + loader + ' propagates an all-parent failure: ' + String(failure), async t => {
        const f = await fixture(t, 60);
        f.state.hook = call => { if (call.kind === 'source') throw failure; };
        const pending = loader === 'latest' ? f.Data.latest('Movie', 17) : f.Data.items({ ...params(), Limit: 17 });
        await assert.rejects(pending, error => error === failure);
        assert.equal(f.calls.filter(call => call.kind === 'source').length, 2, 'both visible libraries were read');
        assert.deepEqual(f.accepted, [], 'a failed empty read cannot publish titles');
    });
}

for (const failure of [new Error('visible sibling unavailable'), undefined, null, false]) {
    test('T-RACE-9 items preserves a sibling failure after filtering hidden-only candidates: ' + String(failure), async t => {
        const f = await fixture(t, 60, { realVisible: true });
        const visible = f.rows[0], secret = { ...visible, Id: SECRET, Name: 'Hidden only' };
        const query = { ...params(), Ids: `${visible.Id},${SECRET}`, Limit: 17 };
        const getJSON = f.client.getJSON, combined = [];
        f.client.getJSON = async url => {
            const { pathname, searchParams } = new URL(url);
            if (pathname !== '/Items' || !searchParams.has('Ids')) return getJSON(url);
            const parent = searchParams.get('ParentId');
            assert(PARENTS.includes(parent));
            assert.equal(searchParams.get('Ids'), query.Ids);
            combined.push(parent);
            if (parent === PARENTS[1]) throw failure;
            return { Items: [secret], TotalRecordCount: 1 };
        };

        await assert.rejects(f.Data.items(query), error => error === failure);
        assert.deepEqual(combined.sort(), PARENTS);
        assert.deepEqual(f.calls.filter(call => call.kind === 'inventory').map(call => call.query.ParentId).sort(), PARENTS,
            'real parent-only membership reads reject the hidden-only response');
        assert.deepEqual(f.accepted, []);
        assert(!f.Items.has(SECRET));
    });
}

test('T-RACE-9 verified partial titles, filtered empty success and empty pagination remain usable', async t => {
    const f = await fixture(t, 60, { realVisible: true });
    const visible = f.rows[0], secret = { ...visible, Id: SECRET, Name: 'Hidden only' };
    const failure = new Error('visible sibling unavailable');
    const query = { ...params(), Ids: `${visible.Id},${SECRET}`, Limit: 17 };
    const getJSON = f.client.getJSON;
    let failSibling = true, candidates = [visible, secret];
    f.client.getJSON = async url => {
        const { pathname, searchParams } = new URL(url);
        if (pathname !== '/Items' || !searchParams.has('Ids')) return getJSON(url);
        const parent = searchParams.get('ParentId');
        assert(PARENTS.includes(parent));
        assert.equal(searchParams.get('Ids'), query.Ids);
        if (parent === PARENTS[1]) {
            if (failSibling) throw failure;
            return { Items: [], TotalRecordCount: 0 };
        }
        return { Items: candidates, TotalRecordCount: candidates.length };
    };

    assert.deepEqual(ids(await f.Data.items(query)), [visible.Id], 'verified titles survive a failed non-strict sibling');
    assert.deepEqual(f.accepted, [visible.Id]);
    assert.deepEqual(ids(await f.Data.items({ ...query, StartIndex: 17 })), [],
        'a healthy verified list may have an empty later page despite a sibling failure');
    failSibling = false;
    candidates = [secret];
    assert.deepEqual(ids(await f.Data.items(query)), [], 'healthy responses may legitimately filter to no visible titles');
    assert(f.accepted.every(itemId => itemId === visible.Id));
    assert(!f.Items.has(SECRET));
});

test('T-RACE-9 retired items parent reads cannot surface an old sibling failure', async t => {
    const f = await fixture(t, 60, { realVisible: true }), entered = gate(), release = gate();
    const visible = f.rows[0], secret = { ...visible, Id: SECRET, Name: 'Hidden only' };
    const query = { ...params(), Ids: `${visible.Id},${SECRET}`, Limit: 17 };
    const getJSON = f.client.getJSON;
    f.client.getJSON = async url => {
        const { pathname, searchParams } = new URL(url);
        if (pathname !== '/Items' || !searchParams.has('Ids')) return getJSON(url);
        const parent = searchParams.get('ParentId');
        assert(PARENTS.includes(parent));
        if (parent === PARENTS[1]) throw Error('retired sibling unavailable');
        entered.resolve();
        await within(release.promise, 10000, 'Waiting for retired items parent read');
        return { Items: [secret], TotalRecordCount: 1 };
    };

    const pending = f.Data.items(query);
    await within(entered.promise, 10000, 'Waiting for initial items parent read');
    f.setUser('other');
    release.resolve();
    assert.deepEqual(ids(await pending), []);
    assert(!f.calls.some(call => call.kind === 'inventory'), 'retired candidates cannot start a membership read');
    assert.deepEqual(f.accepted, []);
});

test('T-RACE-9 items ownership change during verification takes precedence over a sibling failure', async t => {
    const f = await fixture(t, 60, { realVisible: true }), entered = gate(), release = gate();
    const visible = f.rows[0], secret = { ...visible, Id: SECRET, Name: 'Hidden only' };
    const failure = new Error('visible sibling unavailable');
    const query = { ...params(), Ids: `${visible.Id},${SECRET}`, Limit: 17 };
    const getJSON = f.client.getJSON;
    f.client.getJSON = async url => {
        const { pathname, searchParams } = new URL(url);
        if (pathname !== '/Items' || !searchParams.has('Ids')) return getJSON(url);
        const parent = searchParams.get('ParentId');
        assert(PARENTS.includes(parent));
        if (parent === PARENTS[1]) throw failure;
        return { Items: [secret], TotalRecordCount: 1 };
    };
    f.state.hook = async call => {
        if (call.kind !== 'inventory' || call.query.ParentId !== PARENTS[0]) return;
        entered.resolve();
        await within(release.promise, 10000, 'Waiting for retired membership read');
    };

    const pending = f.Data.items(query);
    const rejected = assert.rejects(pending, error => error instanceof f.VisibilityChangedError);
    await within(entered.promise, 10000, 'Waiting for actual membership read');
    f.setUser('other');
    release.resolve();
    await rejected;
    assert.deepEqual(f.accepted, []);
    assert(!f.Items.has(SECRET));
});

test('L-19 a verified title cannot publish after its account retires', async t => {
    const f = await fixture(t, 60, { realVisible: true });
    const visible = f.rows[0];
    const query = { ...params(), Ids: visible.Id, Limit: 17 };
    const getJSON = f.client.getJSON;
    f.client.getJSON = async url => {
        const { pathname, searchParams } = new URL(url);
        if (pathname !== '/Items' || !searchParams.has('Ids')) return getJSON(url);
        assert.equal(searchParams.get('Ids'), visible.Id);
        const items = searchParams.get('ParentId') === PARENTS[0] ? [visible] : [];
        return { Items: items, TotalRecordCount: items.length };
    };

    const verify = f.Visibility.verified;
    f.Visibility.verified = async function (items, scope) {
        const safe = await verify.call(this, items, scope);
        assert.deepEqual(ids(safe), [visible.Id], 'the old account completed real membership verification');
        f.setUser('other');
        return safe;
    };
    await assert.rejects(f.Data.items(query), error => error instanceof f.VisibilityChangedError);
    assert(f.calls.some(call => call.kind === 'inventory'), 'the test reached the native membership read');
    assert.deepEqual(f.accepted, [], 'the verified result cannot enter the shared item cache after retirement');
    assert(!f.Items.has(visible.Id));
});

test('T-RACE-9 a successful empty parent cannot hide a failed sibling', async t => {
    const f = await fixture(t, 60), failure = new Error('second parent unavailable');
    f.state.source = () => [];
    f.state.hook = call => { if (call.query.ParentId === PARENTS[1]) throw failure; };
    await assert.rejects(f.Data.latest('Movie', 17), error => error === failure);
    assert(f.calls.some(call => call.query.ParentId === PARENTS[0] && call.returned === 0));
});

test('T-RACE-9 non-strict parent failures preserve usable partial titles and genuinely empty success', async t => {
    const f = await fixture(t, 60), failure = new Error('second parent unavailable');
    f.state.hook = call => { if (call.query.ParentId === PARENTS[1]) throw failure; };
    const query = params('DateCreated,SortName', 'Descending');
    assert.deepEqual(ids(await f.Data.latest('Movie', 17)), ids(ordered(f.membership.get(PARENTS[0]), query).slice(0, 17)));
    f.state.hook = null;
    f.state.source = () => [];
    assert.deepEqual(ids(await f.Data.latest('Movie', 17)), [], 'successful empty libraries remain a valid empty result');
});

test('T-RACE-9 a failed retired parent read cannot surface an old actor error', async t => {
    const f = await fixture(t, 60), entered = gate(), release = gate();
    f.state.hook = async call => {
        if (call.kind !== 'source') return;
        entered.resolve();
        await within(release.promise, 10000, 'Waiting for retired parent read');
        throw Error('retired parent unavailable');
    };
    const pending = f.Data.latest('Movie', 17);
    await within(entered.promise, 10000, 'Waiting for initial parent read');
    f.setUser('other');
    release.resolve();
    assert.deepEqual(ids(await pending), []);
    assert.deepEqual(f.accepted, []);
});

test('L-23 strict service catalog rejects a later parent read failure', async t => {
    const f = await fixture(t, 2300, { realVisible: true });
    const scan = {}, failure = new Error('later visible parent read failed');
    let failedAfterFirst = false;
    f.state.hook = call => {
        if (call.kind !== 'source' || call.query.ParentId !== PARENTS[0]) return;
        if (f.calls.some(previous => previous !== call && previous.query.ParentId === PARENTS[0] && previous.returned === 1000)) {
            failedAfterFirst = true;
            throw failure;
        }
    };

    await assert.rejects(f.Data.allServiceTitles(scan), error => error === failure);
    assert(failedAfterFirst, 'the failure followed a completed source window');
    assert.equal(scan.invalid, true);
    assert(f.calls.every(call => call.kind === 'source' && PARENTS.includes(call.query.ParentId) && !call.query.Ids),
        'a late failure never falls back to global or ranking reads');
});

test('F-01 strict service scan keeps valid visible parents and propagates a failed library after merge overflow', async t => {
    const f = await fixture(t, 90, { realVisible: true }), query = params('DateCreated', 'Ascending');
    const scan = { strictLibraryFailures: true, mergeUnsupported: true }, failure = new Error('visible library unavailable');
    f.state.allowGlobal = true;
    f.state.hook = call => {
        if (call.kind === 'source' && call.query.ParentId === PARENTS[1]) throw failure;
    };
    await assert.rejects(f.Data.items({ ...query, Limit: 17, StartIndex: 0 }, scan), error => error === failure);
    assert.equal(scan.invalid, true);
    assert(f.calls.some(call => call.query.ParentId === PARENTS[1]), 'the failing visible library was queried');
    assert(f.calls.every(call => PARENTS.includes(call.query.ParentId)), 'strict discovery never replaces parent reads with a global scan');
    assert.deepEqual(f.accepted, [], 'partial results are not accepted after a library failure');
});

test('F-01 initial strict service scan queries GUID parents directly and propagates a failed library', async t => {
    const f = await fixture(t, 90, { realVisible: true }), query = params('DateCreated,SortName', 'Descending,Ascending');
    const scan = { strictLibraryFailures: true }, failure = new Error('initial visible library unavailable');
    f.state.allowGlobal = true;
    f.state.hook = call => {
        if (call.kind === 'source' && call.query.ParentId === PARENTS[1]) throw failure;
    };
    await assert.rejects(f.Data.items({ ...query, Limit: 17, StartIndex: 0 }, scan), error => error === failure);
    assert.equal(scan.invalid, true); assert.equal(scan.merge, undefined);
    assert(f.calls.some(call => call.query.ParentId === PARENTS[1]), 'the failed parent was actually queried');
    assert(f.calls.every(call => PARENTS.includes(call.query.ParentId) && !call.query.Ids),
        'initial strict discovery uses explicit parents without global source or ranking requests');
    assert.deepEqual(f.accepted, [], 'a successful sibling cannot publish partial discovery');
});

test('F-01 non-strict scan after merge overflow uses globally ordered verified windows', async t => {
    const f = await fixture(t, 90, { realVisible: true }), query = params('DateCreated', 'Ascending');
    const scan = { mergeUnsupported: true }; f.state.allowGlobal = true;
    for (let n = 0; n < f.rows.length; n++) f.rows[n].DateCreated = new Date(1577836800000 + n * 1000).toISOString();
    const expected = ordered(f.rows, query), first = await f.Data.items({ ...query, Limit: 17, StartIndex: 0 }, scan);
    assert.deepEqual(ids(first), ids(expected.slice(0, 17)));
    assert(f.calls.some(call => call.kind === 'source' && !call.query.ParentId), 'non-strict scans use native global ordering');
    assert(f.calls.some(call => call.kind === 'inventory'), 'global results require visible membership verification');
    assert(!f.accepted.includes(SECRET));
});

for (const stage of ['source', 'inventory', 'rank']) test('items scan adapter account change during pending ' + stage + ' cannot commit or dispatch a later stage', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, entered = gate(), release = gate(); let held = false;
    f.state.hook = async call => { if (!held && call.kind === stage) { held = true; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_merge_paging.cjs'); } };
    const pending = f.Data.items({ ...params(), Limit: 17, StartIndex: 0 }, scan);
    await within(entered.promise, 10000, 'Waiting for entered.promise in check_merge_paging.cjs'); f.setUser('other'); const before = f.calls.length; release.resolve();
    await assert.rejects(pending, error => error instanceof f.VisibilityChangedError);
    assert.equal(scan.merge, undefined); assert.equal(scan.consumed, undefined);
    assert.deepEqual(f.accepted, []); assert.equal(f.calls.length, before); assert(!f.Items.has(SECRET));
});

test('items scan adapter invalidated while rank is pending preserves its previous committed continuation', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params();
    await f.Data.items(adapterParams(query, scan), scan);
    const cursor = scan.merge, snapshot = cursorSnapshot(cursor), accepted = f.accepted.slice(), entered = gate(), release = gate(); let held = false;
    f.state.hook = async call => { if (!held && call.kind === 'rank') { held = true; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_merge_paging.cjs'); } };
    const pending = f.Data.items(adapterParams(query, scan, 48), scan); await within(entered.promise, 10000, 'Waiting for entered.promise in check_merge_paging.cjs');
    scan.invalid = true; release.resolve();
    await assert.rejects(pending, error => error instanceof f.VisibilityChangedError);
    assert.equal(scan.merge, cursor); assert.equal(scan.consumed, 17);
    assert.deepEqual(cursorSnapshot(cursor), snapshot); assert.deepEqual(f.accepted, accepted);
});

test('items scan adapter rejects an overlapping continuation after another request commits that scan', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params();
    const first = await f.Data.items(adapterParams(query, scan), scan);
    const cursor = scan.merge, snapshot = cursorSnapshot(cursor), entered = gate(), release = gate(); let held = false;
    f.state.hook = async call => { if (!held && call.kind === 'rank') { held = true; entered.resolve(); await within(release.promise, 10000, 'Waiting for release.promise in check_merge_paging.cjs'); } };
    const request = adapterParams(query, scan, 48), pending = f.Data.items(request, scan);
    await within(entered.promise, 10000, 'Waiting for entered.promise in check_merge_paging.cjs');
    // Two callers can start from the same committed scan. Only the first
    // completion owns publication; the later completion must not overwrite it.
    const next = await f.Data.items(request, scan), committed = scan.merge, committedSnapshot = cursorSnapshot(committed);
    assert.notEqual(committed, cursor); release.resolve();
    await assert.rejects(pending, error => error instanceof f.VisibilityChangedError);
    assert.equal(scan.merge, committed); assert.equal(scan.consumed, 65);
    assert.deepEqual(cursorSnapshot(cursor), snapshot); assert.deepEqual(cursorSnapshot(committed), committedSnapshot);
    assert.deepEqual(ids(first.concat(next)), ids(ordered(f.rows, query).slice(0, 65)));
    assert.deepEqual(f.accepted, ids(first.concat(next)), 'a late duplicate completion accepts no DTOs');
    assertPrivateRequests(f);
});

for (const malformed of [null, -1, Number.MAX_SAFE_INTEGER + 1]) {
    test('items scan adapter rejects malformed native total ' + JSON.stringify(malformed) + ' before membership and ranking', async t => {
        const f = await fixture(t, 140, { realVisible: true }), scan = {};
        f.state.response = (result, call) => call.kind === 'source' ? { ...result, TotalRecordCount: malformed } : result;
        await assert.rejects(f.Data.items({ ...params(), Limit: 17, StartIndex: 0 }, scan), error => error.restartPaging === true);
        assert.equal(scan.merge, undefined); assert.deepEqual(f.accepted, []);
        assert(f.calls.every(call => call.kind === 'source')); assertPrivateRequests(f);
    });
}

test('items scan adapter rejects a changing source total on resume without consuming its retryable cursor', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params();
    await f.Data.items(adapterParams(query, scan), scan);
    const cursor = scan.merge, snapshot = cursorSnapshot(cursor), accepted = f.accepted.slice();
    f.state.response = (result, call) => call.kind === 'source' && Number(call.query.StartIndex) > 0 ? { ...result, TotalRecordCount: result.TotalRecordCount + 1 } : result;
    await assert.rejects(f.Data.items(adapterParams(query, scan, 48), scan), error => error.restartPaging === true);
    assert.equal(scan.merge, cursor); assert.equal(scan.consumed, 17);
    assert.deepEqual(cursorSnapshot(cursor), snapshot); assert.deepEqual(f.accepted, accepted);
    f.state.response = null;
    const next = await f.Data.items(adapterParams(query, scan, 48), scan);
    assert.deepEqual(ids(next), ids(ordered(f.rows, query).slice(17, 65))); assertPrivateRequests(f);
});

test('items scan adapter rejects a numeric string source total and keeps original DTOs on retry', async t => {
    const f = await fixture(t, 140, { realVisible: true }), scan = {}, query = params();
    f.state.response = (result, call) => call.kind === 'source'
        ? { ...result, TotalRecordCount: String(result.TotalRecordCount) }
        : result;

    await assert.rejects(f.Data.items(adapterParams(query, scan), scan),
        error => error.restartPaging === true && error.message === 'Item inventory changed or was incomplete');
    assert(f.calls.length && f.calls.every(call => call.kind === 'source'));
    assert.equal(scan.merge, undefined);
    assert.deepEqual(f.accepted, []);

    f.state.response = null;
    const page = await f.Data.items(adapterParams(query, scan), scan);
    const expected = ordered(f.rows, query).slice(0, 17);
    assert.deepEqual(ids(page), ids(expected));
    assert(page.every((row, index) => row === expected.at(index)), 'retry retains original objects instead of rank metadata');
    assert.deepEqual(f.accepted, ids(expected));
    assertPrivateRequests(f);
});

for (const kind of ['source', 'rank']) {
    test('L-19 same-length ' + kind + ' window with repeated IDs cannot publish a partial page', async t => {
        const f = await fixture(t, 140, { realVisible: true }), query = params(), scan = {};
        f.state.response = (result, call) => call.kind === kind
            ? { ...result, Items: [result.Items[0], ...result.Items.slice(0, -1)] }
            : result;

        await assert.rejects(f.Data.items(adapterParams(query, scan), scan), error => error.restartPaging === true &&
            error.message === (kind === 'source' ? 'Item inventory repeated or omitted identifiers' : 'Item ranking returned a different identifier set'));
        assert(f.calls.some(call => call.kind === kind));
        if (kind === 'source') assert(f.calls.every(call => call.kind === 'source'));
        assert.equal(scan.merge, undefined);
        assert.equal(scan.consumed, undefined);
        assert.deepEqual(f.accepted, []);

        f.state.response = null;
        const recovered = await f.Data.items(adapterParams(query, scan), scan);
        assert.deepEqual(ids(recovered), ids(ordered(f.rows, query).slice(0, 17)));
        assert.equal(scan.consumed, recovered.length);
        assert.deepEqual(f.accepted, ids(recovered));
        assertPrivateRequests(f);
    });
}

for (const corruption of ['rank-count', 'rank-extra', 'membership-missing', 'source-secret']) {
    test('items scan adapter fails closed on ' + corruption + ' without publishing media or continuation', async t => {
        const f = await fixture(t, 140, { realVisible: true }), scan = {};
        if (corruption === 'rank-count') f.state.response = (result, call) => call.kind === 'rank' ? { ...result, TotalRecordCount: result.TotalRecordCount + 1 } : result;
        if (corruption === 'rank-extra') f.state.rank = ranked => ranked.concat({ Id: SECRET, Name: 'Private rank metadata' });
        if (corruption === 'membership-missing') f.state.inventory = source => source.filter(row => row.Id !== f.rows[0].Id);
        if (corruption === 'source-secret') f.state.source = source => [{ ...f.rows[0], Id: SECRET, Name: 'Private source metadata' }, ...source];
        await assert.rejects(f.Data.items({ ...params(), Limit: 17, StartIndex: 0 }, scan), error => error.restartPaging === true);
        assert.equal(scan.merge, undefined); assert.equal(scan.consumed, undefined); assert.deepEqual(f.accepted, []);
        if (corruption === 'membership-missing' || corruption === 'source-secret') assert(!f.calls.some(call => call.kind === 'rank'));
        assert(!f.document.body.textContent.includes('Private')); assertPrivateRequests(f);
    });
}

test('F-16 strict service catalog merges 3+ visible libraries via serviceCatalogPage without global or StartIndex:0 scans', async t => {
    const P3 = [id(910001), id(910002), id(910003)], HID3 = id(910004);
    const f = await runtime(t, { home: true, config: { rows: [] }, autoIntersect: false });
    const rows = Array.from({ length: 120 }, (_, n) => ({
        ...f.movies[n % f.movies.length],
        Id: id(10000 + n), Name: 'Title ' + n, SortName: 'Title ' + String(n).padStart(4, '0'),
        DateCreated: '2026-01-' + String(1 + (n % 20)).padStart(2, '0') + 'T00:00:00.0000000Z',
        UserData: { IsFavorite: false, Played: false }
    }));
    const groups = new Map(P3.map((pid, idx) => [pid, rows.filter((_, n) => n % 3 === idx)]));
    const views = [...P3, HID3].map(Id => ({ Id, CollectionType: 'movies' }));
    f.Visibility.ready = async () => {};
    f.Visibility.settingsKnown = () => true;
    f.Visibility.hidden = () => [HID3];
    f.Visibility.views = views;
    f.Visibility.viewsAt = f.w.Date.now();
    f.Visibility.viewsGeneration = 1;
    f.Visibility.viewsFor = 'viewer'; f.Visibility.viewsOwner = f.client; f.Visibility.viewsServer = 'server';
    f.Visibility.index = new f.w.Set([id(999999)]);
    f.Visibility.builtAt = f.w.Date.now();
    f.Visibility.unknown.clear();
    f.Visibility.visibleLibsFor = async () => views.slice(0, 3);

    const calls = [];
    const original = f.client.getJSON;
    f.client.getJSON = async url => {
        const parsed = new URL(url);
        if (parsed.pathname !== '/Items') return original(url);
        const q = Object.fromEntries(parsed.searchParams);
        calls.push(q);
        const parent = q.ParentId;
        assert(P3.includes(parent), '3+ visible library catalog must only query explicit visible parents, got ParentId=' + parent);
        const source = ordered(groups.get(parent) || [], q);
        const start = Number(q.StartIndex || 0), limit = Number(q.Limit || 1000);
        return { Items: source.slice(start, start + limit), TotalRecordCount: source.length };
    };

    const titles = await f.Data.allServiceTitles();
    assert.equal(titles.length, 120, 'all 120 titles across 3 visible libraries returned');
    assert.equal(new Set(ids(titles)).size, 120);
    assert(calls.every(c => Number(c.Limit) === 1000 && Number(c.StartIndex) === 0),
        'serviceCatalogPage reads bounded 1000-item windows per parent without filteredItems/Ids fallback');
});
