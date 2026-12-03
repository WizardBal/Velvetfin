'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { card: libraryCard } = require('../../tools/fixtures/jellyfin/library-card.cjs');

const UHD_SOURCES = [{
    MediaStreams: [
        { Type: 'Video', Width: 3840, Height: 2160, VideoRangeType: 'HDR10' },
        { Type: 'Audio', Profile: 'Dolby TrueHD + Dolby Atmos', Channels: 8 }
    ]
}];

const specLabels = root => [...root.querySelectorAll('.mqh-pop-spec')].map(n => [
    n.querySelector('.mq-spec-main')?.textContent || '',
    n.querySelector('.mq-spec-sub')?.textContent || ''
].filter(Boolean).join(' '));

test('U-17 Card previews render .mqh-pop-specs for Movies, enrich once when MediaSources missing, and hide when empty', async t => {
    const f = await runtime(t, { home: true });
    const card = f.document.querySelector('.mqh-row .mqh-card[data-type="Movie"]:not(.mqh-card--library)');
    assert(card);

    let metadataLoads = 0;
    const origLoadMetadata = f.Pop.loadPreviewMetadata.bind(f.Pop);
    f.Pop.loadPreviewMetadata = (...args) => {
        metadataLoads++;
        return origLoadMetadata(...args);
    };

    // 1. Movie with MediaSources present renders specs immediately without loadPreviewMetadata.
    const existingMovie = f.Items.get(card.dataset.id);
    assert(existingMovie);
    existingMovie.Overview = 'Ready overview';
    existingMovie.MediaSources = UHD_SOURCES;

    const shown = f.Pop.open(card);
    await f.flush();
    assert(shown);
    const specs = shown.querySelector('.mqh-pop-specs');
    assert(specs && specs.hidden === false, 'Movie with MediaSources reveals .mqh-pop-specs immediately');
    assert.deepEqual(specLabels(specs), ['4K UHD', 'HDR 10', 'ATMOS 7.1']);
    assert(specs.querySelector('.mqh-pop-spec[data-spec-kind="audio"] .mq-spec-ico'), 'audio preview badge includes speaker icon');
    assert.equal(metadataLoads, 0, 'does not call loadPreviewMetadata when Overview and MediaSources exist');
    f.Pop.close(true);

    // 2. Movie with Overview present but missing MediaSources enriches once (_mqFull), populates specs, and skips second read.
    const summaryCard = f.document.querySelectorAll('.mqh-row .mqh-card[data-type="Movie"]:not(.mqh-card--library)')[1];
    assert(summaryCard);
    const summaryMovie = f.Items.get(summaryCard.dataset.id);
    summaryMovie.Overview = 'HomeReads overview without streams';
    delete summaryMovie.MediaSources;
    const fullMovie = { ...summaryMovie, MediaSources: UHD_SOURCES };
    let resolveEnrich = null;
    f.client.getItem = () => new Promise(resolve => { resolveEnrich = resolve; });

    const enrichedPreview = f.Pop.open(summaryCard);
    assert.equal(enrichedPreview.querySelector('.mqh-pop-specs').hidden, true, 'starts hidden before enrichment resolves');
    await f.flush();
    assert.equal(metadataLoads, 1, 'enriches Home movie once when MediaSources is absent');
    assert(resolveEnrich);
    resolveEnrich(fullMovie);
    await f.flush();
    assert.equal(enrichedPreview.querySelector('.mqh-pop-specs').hidden, false, 'updateInfo reveals enriched specs');
    assert.deepEqual(specLabels(enrichedPreview), ['4K UHD', 'HDR 10', 'ATMOS 7.1']);
    f.Pop.close(true);

    // Second hover does not refetch now that _mqFull is stamped.
    f.Pop.open(summaryCard);
    await f.flush();
    assert.equal(metadataLoads, 1, 'second open skips repeat enrichment after _mqFull');
    f.Pop.close(true);

    // 3. Movie whose enriched item still lacks MediaSources keeps .mqh-pop-specs hidden.
    const plainCard = f.document.querySelectorAll('.mqh-row .mqh-card[data-type="Movie"]:not(.mqh-card--library)')[2];
    const plainMovie = f.Items.get(plainCard.dataset.id);
    plainMovie.Overview = 'No streams at all';
    delete plainMovie.MediaSources;
    f.client.getItem = async () => ({ ...plainMovie, MediaSources: [] });
    const plainPreview = f.Pop.open(plainCard);
    await f.flush();
    assert.equal(plainPreview.querySelector('.mqh-pop-specs').hidden, true);
    assert.equal(plainPreview.querySelectorAll('.mqh-pop-spec').length, 0);
});

test('U-17 Series preview populates .mqh-pop-specs on NextUp and native library preview populates via updateInfo', async t => {
    let resolveNextUp = null;
    const hdEpisode = {
        Id: 'ep-specs',
        Type: 'Episode',
        SeriesId: 'show0',
        MediaSources: [{ MediaStreams: [{ Type: 'Video', Width: 1920, Height: 1080 }, { Type: 'Audio', Channels: 6 }] }]
    };
    const f = await runtime(t, {
        home: true,
        response(route, params) {
            if (route === 'Shows/NextUp' && params.get('SeriesId')) {
                return new Promise(resolve => { resolveNextUp = resolve; });
            }
            return undefined;
        }
    });

    const showCard = f.el('div', { class: 'mqh-card', 'data-id': 'show0', 'data-type': 'Series' },
        f.el('a', { class: 'mqh-hit', href: '#/details?id=show0' }, f.el('div', { class: 'mqh-art' })));
    f.Home.root.append(showCard);
    const seriesSnapshot = f.Items.get('show0') || { ...f.series[0], Id: 'show0' };
    seriesSnapshot.Overview = 'Show overview';
    delete seriesSnapshot.MediaSources;
    f.remember(seriesSnapshot);

    const seriesPreview = f.Pop.open(showCard);
    assert(seriesPreview);
    assert.equal(seriesPreview.querySelector('.mqh-pop-specs').hidden, true);
    await f.flush();
    assert(resolveNextUp);
    resolveNextUp({ Items: [hdEpisode] });
    await f.flush();
    assert.equal(seriesPreview.querySelector('.mqh-pop-specs').hidden, false);
    assert.deepEqual(specLabels(seriesPreview), ['1080p FULL HD', '5.1']);
    f.Pop.close(true);

    // Closed/aborted Series preview before NextUp resolves must not update detached DOM.
    resolveNextUp = null;
    const abortedPreview = f.Pop.open(showCard);
    assert(abortedPreview);
    await f.flush();
    f.Pop.close(true);
    if (resolveNextUp) resolveNextUp({ Items: [hdEpisode] });
    await f.flush();
    assert.equal(abortedPreview.querySelector('.mqh-pop-specs').hidden, true);

    // Native library card preview receives initial stamped snapshot without Overview/MediaSources, then updateInfo populates specs.
    const page = f.el('section', { id: 'moviesPage', class: 'page libraryPage' });
    const host = f.el('div', { class: 'itemsContainer' });
    host.innerHTML = libraryCard('movie5', 'Movie');
    const libCard = host.firstElementChild;
    const art = libCard.querySelector('.cardContent > .cardImageContainer');
    for (const node of [page, host]) {
        node.getBoundingClientRect = () => ({ left: 0, top: 80, right: 1024, bottom: 768, width: 1024, height: 688 });
        Object.defineProperty(node, 'clientWidth', { value: 1024 });
    }
    libCard.getBoundingClientRect = art.getBoundingClientRect = () => ({ left: 24, top: 100, right: 200, bottom: 364, width: 176, height: 264 });
    page.append(host);
    f.document.body.append(page);
    f.w.location.hash = '#/movies?topParentId=movies&mqClassic=1';
    page.dispatchEvent(new f.w.CustomEvent('viewshow', { bubbles: true }));
    await f.flush();

    const nativeSnapshot = { ...f.movies[5], UserData: { ...f.movies[5].UserData, PlaybackPositionTicks: 0 } };
    delete nativeSnapshot.Overview;
    delete nativeSnapshot.MediaSources;
    f.client.getItems = async () => ({ Items: [nativeSnapshot] });
    f.UserState.watchLists(f.client);
    const { Items: [stampedNative] } = await f.client.getItems('viewer', {});
    f.LibraryHover.capture([stampedNative]);

    let resolveNative = null;
    f.client.getItem = () => new Promise(resolve => { resolveNative = resolve; });
    const nativePreview = f.Pop.open(libCard);
    assert(nativePreview);
    assert.equal(nativePreview.querySelector('.mqh-pop-specs').hidden, true);
    await f.flush();
    assert(resolveNative, 'LibraryHover.load dispatches getItem');
    resolveNative({ ...f.movies[5], Overview: 'Full native overview', MediaSources: UHD_SOURCES });
    await f.flush();
    assert.equal(nativePreview.querySelector('.mqh-pop-specs').hidden, false);
    assert.deepEqual(specLabels(nativePreview), ['4K UHD', 'HDR 10', 'ATMOS 7.1']);
});
