'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

function dto(f, extra = {}) {
    return { ...f.movies[0], SortName: 'A sort name', IsFolder: false, ChannelId: 'channel', CollectionType: 'movies',
        DateLastMediaAdded: '2026-10-30', OfficialRating: 'PG', Overview: 'A useful overview',
        ParentBackdropItemId: 'parent', ParentBackdropImageTags: ['parent-backdrop', 'unused-parent'],
        ParentLogoItemId: 'parent-logo', ParentLogoImageTag: 'parent-tag',
        Studios: [{ Id: 'unneeded-studio-id', Name: 'Netflix', Other: { payload: 'unused' } }], Tags: ['Netflix', 'Personal'],
        ImageTags: { Primary: 'poster', Thumb: 'thumb', Logo: 'logo', Disc: 'unused-disc' },
        BackdropImageTags: ['backdrop', 'unused-backdrop'], Genres: ['Drama', 'Horror', 'Mystery', 'unused-genre'],
        UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 10000000, PlayedPercentage: 10,
            UnplayedItemCount: 2, PlayCount: 3, LastPlayedDate: '2026-10-30T12:00:00Z', ItemId: 'unused', Key: 'unused-key', Rating: 99 },
        People: [{ Name: 'unused-person' }], MediaSources: [{ MediaStreams: [{ Codec: 'unused' }] }],
        ProviderIds: { Imdb: 'unused-id' }, Path: '/unused/server/path', Extra: { payload: 'unused' }, ...extra };
}
function scan(f, items) {
    f.Data.allServiceTitles = async capture => { f.Visibility.captureRevision(capture, f.Data.scope()); return items; };
}

test('L-21 catalog keeps an explicit presentation field set without nested DTO payloads or aliases', async t => {
    const f = await runtime(t), source = dto(f); scan(f, [source]);
    const project = f.UserState.copyCatalogUserData;
    let projected;
    f.UserState.copyCatalogUserData = function (item) {
        assert.equal(this, f.UserState, 'the live UserState owns the field projection');
        assert.equal(item, source);
        projected = project.call(this, item);
        return projected;
    };
    const record = (await f.Services.catalog()).titles[0];
    assert(projected, 'the live UserState projected the incoming catalog fields');
    assert.equal(record.UserData, projected);
    const expected = ['Id', 'Name', 'SortName', 'Type', 'ServerId', 'MediaType', 'IsFolder', 'ChannelId', 'CollectionType',
        'DateCreated', 'DateLastMediaAdded', 'PremiereDate', 'CommunityRating', 'ProductionYear', 'OfficialRating', 'RunTimeTicks',
        'Overview', 'ParentBackdropItemId', 'ParentLogoItemId', 'ParentLogoImageTag', 'ImageTags', 'BackdropImageTags',
        'ParentBackdropImageTags', 'Genres', 'Tags', 'Studios', 'UserData'];
    assert.deepEqual(Object.keys(record).sort(), expected.sort());
    assert.notEqual(record, source);
    for (const key of ['ImageTags', 'BackdropImageTags', 'ParentBackdropImageTags', 'Genres', 'Tags', 'Studios', 'UserData']) assert.notEqual(record[key], source[key], key);
    assert.deepEqual(JSON.parse(JSON.stringify(record.Studios)), [{ Name: 'Netflix' }]);
    assert.deepEqual(Object.keys(record.ImageTags).sort(), ['Logo', 'Primary', 'Thumb']);
    assert.deepEqual(Array.from(record.BackdropImageTags), ['backdrop']);
    assert.deepEqual(Array.from(record.ParentBackdropImageTags), ['parent-backdrop']);
    assert.deepEqual(Array.from(record.Genres), ['Drama', 'Horror', 'Mystery']);
    assert.deepEqual(Object.keys(record.UserData).sort(), Array.from(f.UserState.fields).sort());
    assert.equal(f.Services.titleRecord(record), record, 'already projected pages are reused');
    source.Studios[0].Name = 'changed'; source.UserData.Played = true; source.ImageTags.Primary = 'changed';
    assert.equal(record.Studios[0].Name, 'Netflix'); assert.equal(record.UserData.Played, false); assert.equal(record.ImageTags.Primary, 'poster');
});

test('L-21 compacts each scan page before returning it and excludes malformed retained values', async t => {
    const f = await runtime(t), source = dto(f, { Overview: { nested: 'unused' }, ProductionYear: Infinity,
        UserData: { IsFavorite: 'false', Played: true, PlaybackPositionTicks: -1 },
        Studios: [null, { Name: 3 }, { Name: 'Netflix', Id: 'unused' }], Tags: [null, 5, 'Netflix'] });
    f.Data.items = async () => [source];
    const records = await f.Data.allServiceTitles();
    assert.notEqual(records[0], source); assert.equal(records[0].MediaSources, undefined);
    assert.equal(records[0].Overview, undefined); assert.equal(records[0].ProductionYear, undefined);
    assert.deepEqual(Object.keys(records[0].UserData), ['Played']);
    assert.deepEqual(Array.from(records[0].Tags), ['Netflix']);
    assert.equal(records[0].Studios.length, 1);
});

for (const [caseName, total, offsets] of [
    ['reported total', 2000, [0, 1000]],
    ['missing total', undefined, [0, 1000, 2000]],
    ['inconsistent total', 1999, [0, 1000, 2000]]
]) test('T-PERF-3 Services finishes the exact page boundary with ' + caseName, async t => {
    const calls = [];
    const f = await runtime(t, { response: (route, q) => {
        if (route !== 'Items' || !q.get('Fields')?.includes('Studios,Tags')) return;
        const start = Number(q.get('StartIndex'));
        const count = q.get('EnableTotalRecordCount') === 'true';
        calls.push({ start, count });
        const pageSize = Math.min(Number(q.get('Limit')), 2000 - start);
        const Items = Array.from({ length: pageSize }, (_, offset) => ({ Id: 'catalog-' + (start + offset), Type: 'Series' }));
        return { Items, ...(count ? { TotalRecordCount: total } : {}) };
    } });
    const titles = await f.Data.allServiceTitles();
    assert.equal(titles.length, 2000);
    assert.equal(titles[0].Id, 'catalog-0');
    assert.equal(titles.at(-1).Id, 'catalog-1999');
    assert.deepEqual(calls, offsets.map(start => ({ start, count: start === 0 })));
});

test('T-PERF-3 a late first Services page cannot populate a retired account scan', { timeout: 5000 }, async t => {
    const entered = Promise.withResolvers();
    const response = Promise.withResolvers();
    const f = await runtime(t, { response: (route, q) => {
        if (route !== 'Items' || !q.get('Fields')?.includes('Studios,Tags')) return;
        entered.resolve(q);
        return response.promise;
    } });
    const scan = { serviceCatalog: true, strictLibraryFailures: true };
    const pending = f.Data.items({ Recursive: true, IncludeItemTypes: 'Movie,Series', Fields: 'Studios,Tags,DateCreated',
        SortBy: 'DateCreated,SortName', SortOrder: 'Descending,Ascending', Limit: 1000 }, scan);
    const q = await entered.promise;
    f.setUser('replacement');
    response.resolve({ Items: [{ Id: 'retired-title', Type: 'Series' }], TotalRecordCount: 1 });
    assert.deepEqual(Array.from(await pending), []);
    assert.equal(scan.directTotal, undefined);
    assert.equal(scan.done, undefined);
    assert.equal(q.has('StartIndex'), false);
    assert.equal(q.get('EnableTotalRecordCount'), 'true');
});

test('M-5 catalog reuse and service Browse retain native media-added dates', async t => {
    const f = await runtime(t), now = f.w.Date.now(), day = 86400000;
    await f.Visibility.ready();
    const fresh = new f.w.Date(now - day).toISOString(), old = new f.w.Date(now - 20 * day).toISOString();
    const sources = [
        dto(f, { Id: 'old-media', Type: 'Series', DateCreated: fresh, DateLastMediaAdded: old }),
        dto(f, { Id: 'new-media', Type: 'Series', DateCreated: old, DateLastMediaAdded: fresh })
    ];
    let scans = 0;
    f.Data.allServiceTitles = async capture => {
        scans++;
        f.Visibility.captureRevision(capture, f.Data.scope());
        return sources;
    };
    const catalog = await f.Services.catalog();
    assert.equal(await f.Services.catalog(), catalog, 'a second same-owner read reuses the existing catalog');
    assert.deepEqual(Array.from(catalog.titles, item => item.DateLastMediaAdded), [old, fresh]);
    const groups = await f.Services.groups();
    const netflix = groups.find(group => group.key === 'netflix');
    assert(netflix, 'the real service classifier retains the matching group');
    const window = await f.BROWSE.resolve('service:netflix').source.window();
    assert.equal(scans, 1, 'grouping and Browse reuse the same current catalog');
    assert.deepEqual(Array.from(f.sortItems(window, 'added'), item => item.Id), ['new-media', 'old-media'],
        'newest uses the native media-added date even when creation dates have the opposite order');
    assert.equal(f.newEpisodesTag(window.find(item => item.Id === 'new-media')), 'New episodes');
    assert.equal(f.newEpisodesTag(window.find(item => item.Id === 'old-media')), null);
});

test('L-21 records retain artwork, native actions, preview metadata and every service Browse sort', async t => {
    const f = await runtime(t), a = dto(f), b = dto(f, { Id: 'b', Name: 'Bee', SortName: '0 Bee', Type: 'Series', IsFolder: true,
        ChildCount: 3, DateCreated: '2030-01-01', DateLastMediaAdded: '2030-02-01', PremiereDate: '2030-01-01', CommunityRating: 9 });
    const records = [a, b].map(item => f.Services.titleRecord(item));
    for (let i = 0; i < records.length; i++) {
        const source = [a, b][i], record = records[i];
        for (const render of [f.landscapeArt, f.posterUrl, f.logoUrl, f.backdropUrl]) assert.deepEqual(render(record, 300), render(source, 300));
        assert.deepEqual(f.shortcutAttrs(record), f.shortcutAttrs(source));
        const preview = f.Pop.build(record, null, true);
        assert(preview.textContent.includes('PG')); assert(preview.textContent.includes('1995')); assert(preview.textContent.includes('A useful overview'));
        assert(preview.querySelector('.mqh-pop-genres').textContent.includes('Mystery'));
        assert(!preview.querySelector('.mqh-pop-genres').textContent.includes('unused-genre'));
        if (record.Type === 'Series') assert(preview.textContent.includes('3 seasons'));
    }
    for (const sort of ['added', 'rating', 'premiere', 'name']) assert.deepEqual(
        Array.from(f.sortItems(records, sort), item => item.Id), Array.from(f.sortItems([a, b], sort), item => item.Id), sort);
});

test('L-21 retains request revisions for dynamic state and rejects previous-account snapshots', async t => {
    const f = await runtime(t), source = dto(f);
    await f.Visibility.ready();
    const getJSON = f.client.getJSON;
    f.client.getJSON = async url => new URL(url).pathname === '/Items' ? { Items: [source] } : getJSON(url);
    const record = (await f.Services.groups())[0].shows[0];
    assert.equal(f.UserState.read(record).IsFavorite, false);
    assert.equal(f.UserState.read(record).PlaybackPositionTicks, 10000000);
    const event = f.UserState.begin(f.Data.scope(), 'event');
    f.UserState.publish(record.Id, { IsFavorite: true, Played: true, PlaybackPositionTicks: 90000000 }, event);
    const card = f.buildCard(record, 'landscape'); f.document.body.append(card);
    const visible = f.Items.get(record.Id);
    assert.notEqual(visible, record);
    assert.equal(f.UserState.read(visible).IsFavorite, true); assert.equal(f.UserState.read(visible).Played, true);
    assert.equal(card.getAttribute('data-positionticks'), '90000000');
    assert.equal(record.UserData.IsFavorite, false, 'the scan snapshot is not mutated by card acceptance');
    f.setUser('other'); f.UserState.ensure(f.Data.scope());
    assert(f.UserState.read(record).__mqUnknown.includes('IsFavorite'));
    assert(f.UserState.read(record).__mqUnknown.includes('PlaybackPositionTicks'));
});

test('L-21 preview hydration enriches only visible copies while full See all keeps compact sources', async t => {
    const f = await runtime(t), source = dto(f, { Overview: undefined });
    await f.Visibility.ready();
    let scans = 0;
    f.Data.allServiceTitles = async capture => { scans++; f.Visibility.captureRevision(capture, f.Data.scope()); return [source]; };
    const groups = await f.Services.groups(), record = groups[0].shows[0];
    const card = f.buildCard(record, 'landscape'); f.document.body.append(card);
    const visible = f.Items.get(record.Id);
    f.client.getItem = async () => dto(f, { Overview: 'Fresh overview', People: [{ Name: 'Full hydrated person' }] });
    f.Pop.loadPreviewMetadata(visible, f.Data.scope()); await f.flush();
    assert.equal(visible.People[0].Name, 'Full hydrated person'); assert.equal(visible.Overview, 'Fresh overview');
    assert.equal(record.People, undefined); assert.equal(record.Overview, undefined); assert.equal(record._mqFull, undefined);
    const all = await f.BROWSE.resolve('service:netflix').source.window();
    assert.equal(scans, 1, 'preview hydration and See all reuse the current catalog without rescanning');
    assert.equal(all[0], record); assert.equal(all.length, 1);
});

test('F-16 service catalog reads request Genres, OfficialRating, and SortName while omitting Overview', async t => {
    const f = await runtime(t, { home: true });
    await f.Data.allServiceTitles();
    const request = f.requests.filter(r => r.route === 'Items' && r.query.IncludeItemTypes === 'Movie,Series').at(-1);
    const fields = new Set(String(request.query.Fields || '').split(','));
    assert(fields.has('Genres'), 'catalog query includes Genres for Browse genre facets/filters');
    assert(fields.has('OfficialRating'), 'catalog query includes OfficialRating for Browse rating filters');
    assert(fields.has('SortName'), 'catalog query includes SortName for A-Z sorting');
    assert(!fields.has('Overview'), 'catalog query still omits bulky Overview');
});
