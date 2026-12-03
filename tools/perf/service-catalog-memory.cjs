'use strict';
// Synthetic local V8/jsdom diagnostic using the actual production catalog,
// UserState, grouping and expiry paths. No device/NAS/browser budget is implied.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const count = Number(process.env.VF_SERVICE_CATALOG_COUNT || 20000);
const digest = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const turn = () => new Promise(resolve => setImmediate(resolve));
async function collect() { for (let i = 0; i < 4; i++) { global.gc(); await turn(); } return process.memoryUsage().heapUsed; }
function title(index) {
    const id = index.toString(16).padStart(32, '0');
    return { Id: id, Name: 'Title ' + index, SortName: 'Title ' + index, Type: index % 2 ? 'Series' : 'Movie',
        ServerId: 'server', MediaType: 'Video', IsFolder: !!(index % 2), ProductionYear: 2026,
        DateCreated: '2026-10-30', PremiereDate: '2026-10-01', CommunityRating: 8,
        Studios: [{ Name: 'Netflix', Id: id + '-studio' }], Tags: ['Netflix'],
        ImageTags: { Primary: id + '-poster', Thumb: id + '-thumb', Logo: id + '-logo' }, BackdropImageTags: [id + '-backdrop'],
        UserData: { IsFavorite: false, Played: false, PlaybackPositionTicks: 0, PlayCount: 0, Key: 'unused-' + id },
        // Representative full DTO structure; the report records this artificial
        // payload so its reduction cannot be mistaken for live-library savings.
        People: Array.from({ length: 8 }, (_, person) => ({ Id: id + '-' + person, Name: 'Person ' + index + ' ' + person, Type: 'Actor' })),
        MediaSources: [{ Path: '/synthetic/library/' + id, MediaStreams: Array.from({ length: 6 }, (_, stream) =>
            ({ Index: stream, Codec: 'codec-' + index + '-' + stream, Language: 'eng', DisplayTitle: 'Synthetic stream ' + stream })) }],
        ProviderIds: { Imdb: 'imdb-' + id, Tmdb: 'tmdb-' + id }, Path: '/synthetic/library/' + id };
}
async function worker() {
    if (typeof global.gc !== 'function') throw Error('Use --expose-gc');
    if (!Number.isSafeInteger(count) || count < 1000 || count > 100000) throw Error('Count must be 1000..100000');
    const cleanup = [], { runtime } = require('../dom_runtime.cjs');
    const f = await runtime({ after: fn => cleanup.push(fn) }, { intervalClock: true }); await f.Visibility.ready();
    const original = f.client.getJSON; let requests = 0;
    f.client.getJSON = async url => {
        const u = new URL(url); if (u.pathname !== '/Items') return original(url);
        const start = Number(u.searchParams.get('StartIndex') || 0), limit = Number(u.searchParams.get('Limit') || 1000);
        requests++;
        return { Items: Array.from({ length: Math.max(0, Math.min(limit, count - start)) }, (_, i) => title(start + i)) };
    };
    // Warm shared bounded UserState entries first. Those are legitimate shared
    // state, not expired catalog retention, and must exist on both sides.
    await f.Services.groups(); await f.advance(300000); await f.flush();
    f.Visibility.viewsAt = f.w.Date.now();
    const baselineHeapBytes = await collect(), requestStart = requests;
    let groups = await f.Services.groups();
    const compact = !Object.hasOwn(groups[0].shows[0], 'MediaSources');
    f.Home.cache = { actor: f.Data.scope(), serviceFingerprint: f.Services.fingerprint(), rows: { services: groups } };
    f.Browse.last = { key: 'service:netflix', actor: f.Data.scope(), state: { all: groups[0].shows, view: groups[0].shows.slice(), items: groups[0].shows.slice(0, 48) } };
    const activeHeapBytes = await collect(), titles = groups[0].shows.length;
    groups = null;
    await f.advance(300000); await f.flush();
    const released = !f.Services.catalogCache && !f.Services.cache && !f.Home.cache.rows.services && !f.Browse.last;
    const expiredHeapBytes = await collect();
    console.log(JSON.stringify({ compact, titles, requests: requests - requestStart, baselineHeapBytes, activeHeapBytes,
        expiredHeapBytes, retainedCatalogHeapDeltaBytes: activeHeapBytes - baselineHeapBytes,
        afterExpiryDeltaBytes: expiredHeapBytes - baselineHeapBytes, catalogReferencesReleased: released,
        remainingUserStateEntries: f.UserState.values.size }));
    for (const close of cleanup) await close();
}
function main() {
    const baseline = process.argv[2];
    if (!baseline || !fs.existsSync(baseline)) throw Error('Supply a captured pre-change velvetfin.js asset as the baseline argument');
    const current = path.join(root, 'plugin/src/Jellyfin.Plugin.Velvetfin/Assets/velvetfin.js');
    const results = [];
    for (const [scenario, file] of [['before', path.resolve(baseline)], ['compact', current]]) {
        const run = spawnSync(process.execPath, ['--expose-gc', __filename, '--worker'], { cwd: root, encoding: 'utf8', timeout: 180000,
            env: { ...process.env, VELVETFIN_TEST_JS: file } });
        if (run.status !== 0 || run.error) throw run.error || Error(run.stderr || 'Memory worker failed');
        const result = { scenario, assetSha256: digest(file), ...JSON.parse(run.stdout) }; results.push(result); console.log(JSON.stringify(result));
    }
    if (results[0].compact || !results[1].compact || results.some(result => !result.catalogReferencesReleased || result.titles !== count)) {
        throw Error('Baseline/current subject or expiry precondition failed');
    }
    console.log(JSON.stringify({ node: process.version, count,
        retainedHeapReductionBytes: results[0].retainedCatalogHeapDeltaBytes - results[1].retainedCatalogHeapDeltaBytes,
        limitations: 'Synthetic full DTOs (8 people, 6 streams) in isolated local V8/jsdom processes; warmed bounded UserState cache; actual timer-driven catalog/Home/closed Browse expiry. Heap values include GC/runtime noise. Excludes mounted cards, active Browse, physical Android, browser engines, Jellyfin, NAS, and network; no live-client baseline claim.' }));
}
if (process.argv[2] === '--worker') worker().catch(error => { console.error(error); process.exitCode = 1; });
else if (require.main === module) main();
