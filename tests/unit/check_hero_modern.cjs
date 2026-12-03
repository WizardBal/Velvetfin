'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath } = require('../../tools/test_assets.cjs');

test('U-05 Hero pause button uses an SVG icon toggle without aria-pressed', async t => {
    const f = await runtime(t, { home: true });
    const hero = f.Home.hero;
    const pause = hero.pauseButton;
    assert.equal(pause.type, 'button');
    assert.equal(pause.tabIndex, 0);
    assert.equal(pause.textContent.trim(), '', 'pause button renders an icon instead of text');
    assert.equal(pause.getAttribute('aria-label'), 'Pause Featured');
    assert.equal(pause.getAttribute('aria-pressed'), null);
    const pauseSvg = pause.querySelector('svg');
    assert(pauseSvg, 'pause button renders an SVG icon');
    assert.equal(pauseSvg.querySelectorAll('rect').length, 2, 'pause icon uses twin bars');

    pause.click();
    assert.equal(hero.manualPaused, true);
    assert.equal(pause.getAttribute('aria-label'), 'Resume Featured');
    assert.equal(pause.getAttribute('aria-pressed'), null);
    assert.equal(pause.textContent.trim(), '');
    const playSvg = pause.querySelector('svg');
    assert(playSvg);
    assert.equal(playSvg.querySelectorAll('path').length, 1, 'resumed icon switches to play triangle');

    pause.click();
    assert.equal(hero.manualPaused, false);
    assert.equal(pause.getAttribute('aria-label'), 'Pause Featured');
    assert.equal(pause.querySelector('svg').querySelectorAll('rect').length, 2);
});

test('U-05 Hero extracts 4K/HDR/Audio spec badges in sibling .mqh-specs while keeping .mqh-meta Genres intact', async t => {
    const f = await runtime(t, { config: { heroSeconds: 0 } });
    const root = f.el('div');
    f.document.body.append(root);
    const hero = new f.Hero(root);
    root.append(hero.node);
    t.after(() => hero.destroy());

    const uhdItem = {
        ...f.movies[0],
        Id: 'uhd-item',
        CommunityRating: undefined,
        Genres: ['Sci-Fi', 'Thriller'],
        MediaSources: [{
            MediaStreams: [
                { Type: 'Video', Width: 3840, Height: 2160, VideoRangeType: 'DOVI' },
                { Type: 'Audio', Profile: 'Dolby TrueHD + Dolby Atmos', Channels: 8, IsDefault: true }
            ]
        }]
    };
    const hdItem = {
        ...f.movies[1],
        Id: 'hd-item',
        MediaSources: [{
            MediaStreams: [
                { Type: 'Video', Width: 1920, Height: 1080, VideoRangeType: 'HDR10Plus' },
                { Type: 'Audio', DisplayTitle: 'DTS-HD MA 7.1', Channels: 8 }
            ]
        }]
    };
    const subHdItem = {
        ...f.movies[2],
        Id: 'subhd-item',
        MediaSources: [{
            MediaStreams: [
                { Type: 'Video', Width: 1280, Height: 720, VideoRangeType: 'HLG' },
                { Type: 'Audio', DisplayTitle: 'DTS:X 5.1', Channels: 6 }
            ]
        }]
    };
    const hdrGenericItem = {
        ...f.movies[3],
        Id: 'hdr-generic',
        MediaSources: [{
            MediaStreams: [
                { Type: 'Video', Width: 1920, Height: 1080, VideoRange: 'HDR' },
                { Type: 'Audio', Channels: 6 }
            ]
        }]
    };
    const plainItem = { ...f.movies[4], Id: 'plain-item', MediaSources: undefined };

    hero.render([uhdItem, hdItem, subHdItem, hdrGenericItem, plainItem]);
    await f.flush();

    const slides = Array.from(hero.stage.children);
    const badgeLabel = el => [
        el.querySelector('.mq-spec-main')?.textContent || '',
        el.querySelector('.mq-spec-sub')?.textContent || ''
    ].filter(Boolean).join(' ');
    const badgesOf = slide => Array.from(slide.querySelectorAll('.mqh-specs .mqh-spec'), badgeLabel);
    assert.deepEqual(badgesOf(slides[0]), ['4K UHD', 'DV HDR', 'ATMOS 7.1']);
    assert.deepEqual(badgesOf(slides[1]), ['1080p FULL HD', 'HDR 10+', 'DTS-HD 7.1']);
    assert.deepEqual(badgesOf(slides[2]), ['720p HD', 'HDR HLG', 'DTS:X 5.1']);
    assert.deepEqual(badgesOf(slides[3]), ['1080p FULL HD', 'HDR', '5.1']);
    assert.equal(slides[0].querySelector('.mqh-spec[data-spec-kind="res"]')?.getAttribute('data-spec-tier'), 'premium');
    assert.equal(slides[1].querySelector('.mqh-spec[data-spec-kind="res"]')?.getAttribute('data-spec-tier'), 'std');
    assert(slides[0].querySelector('.mqh-spec[data-spec-kind="audio"] .mq-spec-ico'), 'audio Hero badge mounts speaker SVG');
    assert.equal(slides[4].querySelector('.mqh-specs'), null, 'item without MediaSources omits .mqh-specs');

    const meta = slides[0].querySelector('.mqh-meta');
    assert.equal(meta.querySelector('.mqh-specs'), null, 'spec badges must live outside .mqh-meta');
    assert.equal(meta.querySelector('span:nth-last-child(1)')?.textContent, 'Sci-Fi · Thriller', 'hero-text-geometry Genres selector target stays intact');
});

test('U-17 Series Hero requests MediaSources on Shows/NextUp and inserts .mqh-specs after .mqh-meta once', async t => {
    const nextUpQueries = [];
    let resolveNextUp = null;
    const f = await runtime(t, {
        config: { heroSeconds: 0 },
        response(route, params) {
            if (route === 'Shows/NextUp') {
                nextUpQueries.push(Object.fromEntries(params));
                return new Promise(resolve => { resolveNextUp = resolve; });
            }
            return undefined;
        }
    });
    const root = f.el('div');
    f.document.body.append(root);
    const hero = new f.Hero(root);
    root.append(hero.node);
    t.after(() => hero.destroy());

    const seriesItem = { ...f.series[0], Id: 'series-uhd', Genres: ['Drama', 'Crime'], MediaSources: undefined };
    const episodeWithSpecs = {
        ...f.episode,
        Id: 'ep-uhd',
        SeriesId: 'series-uhd',
        MediaSources: [{
            MediaStreams: [
                { Type: 'Video', Width: 3840, Height: 2160, VideoRangeType: 'DOVI' },
                { Type: 'Audio', Profile: 'Dolby TrueHD + Dolby Atmos', Channels: 8 }
            ]
        }]
    };

    hero.render([seriesItem]);
    await f.flush();

    assert.equal(nextUpQueries.length, 1);
    assert(String(nextUpQueries[0].Fields || '').includes('MediaSources'), 'Shows/NextUp requests MediaSources');
    const slide = hero.stage.children[0];
    assert.equal(slide.querySelector('.mqh-specs'), null, 'Series starts without .mqh-specs before NextUp resolves');

    resolveNextUp({ Items: [episodeWithSpecs] });
    await f.flush();

    const specNodes = slide.querySelectorAll('.mqh-specs');
    assert.equal(specNodes.length, 1, 'inserts exactly one .mqh-specs strip');
    const meta = slide.querySelector('.mqh-meta');
    assert.equal(meta.nextElementSibling, specNodes[0], '.mqh-specs inserts right after .mqh-meta');
    assert.deepEqual(Array.from(specNodes[0].querySelectorAll('.mqh-spec'), n => [
        n.querySelector('.mq-spec-main')?.textContent || '',
        n.querySelector('.mq-spec-sub')?.textContent || ''
    ].filter(Boolean).join(' ')), ['4K UHD', 'DV HDR', 'ATMOS 7.1']);

    // Stale/destroyed slide before NextUp resolves must not mutate detached slide.
    let resolveStale = null;
    const staleHero = new f.Hero(root);
    root.append(staleHero.node);
    staleHero.render([{ ...seriesItem, Id: 'series-stale' }]);
    await f.flush();
    staleHero.destroy();
    resolveStale = resolveNextUp;
    if (resolveStale) resolveStale({ Items: [episodeWithSpecs] });
    await f.flush();
});

test('U-05 Featured loader requests MediaSources without bloating global item FIELDS', async t => {
    const f = await runtime(t);
    await f.PrivateSettings.load();
    const queries = [];
    f.Data.items = async query => { queries.push(query); return [f.movies[0]]; };
    await f.Data.hero('latest');
    assert(queries.length >= 1);
    assert(queries[0].Fields.includes('MediaSources'), 'Featured query includes MediaSources');
    assert(queries[0].Fields.includes('ProviderIds'), 'Featured query retains ProviderIds');
    const base = f.Data.base({});
    assert(!base.Fields.includes('MediaSources'), 'global Data.base FIELDS must remain lean without MediaSources');
});

test('U-05 Thumbnail switcher strip warms all thumbs immediately on desktop, defers on mobile, and warms on mobile-to-desktop transition for active actor only', async t => {
    const f = await runtime(t, { config: { heroSeconds: 0 } });
    const root = f.el('div');
    f.document.body.append(root);
    const hero = new f.Hero(root);
    root.append(hero.node);
    t.after(() => hero.destroy());

    hero.render(f.series.slice(0, 6));
    await f.flush();

    const thumbs = Array.from(hero.dots.querySelectorAll('.mqh-dot .mqh-dot-thumb'));
    assert.equal(thumbs.length, 6, 'every slide dot includes a thumbnail preview');
    assert(thumbs.every(img => Boolean(img.getAttribute('src')) && !img.getAttribute('data-mqh-thumb')), 'desktop initial render warms every thumbnail without waiting for hover');

    // Mobile stays deferred; transition from mobile to desktop is blocked for retired actors.
    hero.destroy();
    f.PHONE.set(true);
    const staleRoot = f.el('div');
    f.document.body.append(staleRoot);
    const staleHero = new f.Hero(staleRoot);
    staleRoot.append(staleHero.node);
    t.after(() => staleHero.destroy());
    staleHero.render(f.series.slice(0, 6));
    await f.flush();
    const staleThumbs = Array.from(staleHero.dots.querySelectorAll('.mqh-dot .mqh-dot-thumb'));
    assert(staleThumbs.every(img => !img.getAttribute('src') && Boolean(img.getAttribute('data-mqh-thumb'))), 'mobile render keeps switcher thumbnails deferred');

    f.setUser('other');
    f.PHONE.set(false);
    await f.flush();
    assert(staleThumbs.every(img => !img.getAttribute('src')), 'retired actor mobile-to-desktop transition must not warm thumbnails');
    staleHero.destroy();

    // Active actor transitioning from mobile to desktop warms every switcher thumbnail immediately.
    f.PHONE.set(true);
    const freshRoot = f.el('div');
    f.document.body.append(freshRoot);
    const freshHero = new f.Hero(freshRoot);
    freshRoot.append(freshHero.node);
    t.after(() => freshHero.destroy());
    freshHero.render(f.series.slice(0, 6));
    await f.flush();
    const freshThumbs = Array.from(freshHero.dots.querySelectorAll('.mqh-dot .mqh-dot-thumb'));
    assert(freshThumbs.every(img => !img.getAttribute('src') && Boolean(img.getAttribute('data-mqh-thumb'))), 'fresh mobile render keeps all thumbnails deferred');

    f.PHONE.set(false);
    await f.flush();
    assert(freshThumbs.every(img => Boolean(img.getAttribute('src')) && !img.getAttribute('data-mqh-thumb')), 'mobile-to-desktop resize warms all switcher thumbnails');
});

test('U-05 Shipped home.css applies 74vh hero framing, 44px controls, mobile title/meta, and preserves mobile ambient box', () => {
    const css = fs.readFileSync(assetPath('home.css', __filename), 'utf8');
    assert(css.includes('74vh'), 'desktop hero uses 74vh framing');
    assert(css.includes('.mqh-dot-thumb'), 'thumbnail switcher styles are bundled in home.css');
    assert(css.includes('.mqh-specs'), 'spec badge styles are bundled in home.css');
    assert(css.includes('inset-block:0 -20%'), 'mobile ambient glow inset contract remains intact');
    const mobileMatch = /@media\s*\(\s*max-width\s*:\s*699px\s*\)/.exec(css);
    assert(mobileMatch, 'mobile media query exists in home.css');
    const mobileBlock = css.slice(mobileMatch.index);
    assert(!/\.mqh-kicker\s*,\s*\.mqh-title\s*,\s*\.mqh-meta\s*,\s*\.mqh-overview/.test(mobileBlock), 'mobile no longer hides .mqh-title or .mqh-meta');
    assert(mobileBlock.includes('.mqh-meta-genres{display:none}') || mobileBlock.includes('.mqh-meta-genres'), 'mobile hides duplicate inline .mqh-meta-genres');
    assert(mobileBlock.includes('.mqh-dot-thumb{display:none}'), 'mobile hides thumbnail strip inside compact pill dots');
});

test('U-34 Media specs detect 8K/4K/1440p/1080p/720p/576p/480p/SD, HDR tiers, and audio codecs + Stereo/Mono/Surround channels', async t => {
    const f = await runtime(t, { config: { heroSeconds: 0 } });
    const root = f.el('div');
    f.document.body.append(root);
    const hero = new f.Hero(root);
    root.append(hero.node);
    t.after(() => hero.destroy());

    const makeItem = (id, video, audio) => ({
        ...f.movies[0],
        Id: id,
        MediaSources: [{ MediaStreams: [video, audio].filter(Boolean) }]
    });

    const cases = [
        {
            item: makeItem('m8k', { Type: 'Video', Width: 7680, Height: 4320, VideoRangeType: 'HDR10' }, { Type: 'Audio', Codec: 'truehd', Channels: 8 }),
            expected: ['8K UHD', 'HDR 10', 'TRUEHD 7.1'],
            aria: ['8K Ultra HD', 'HDR10', 'TrueHD 7.1 Surround']
        },
        {
            item: makeItem('m2k', { Type: 'Video', Width: 2560, Height: 1440 }, { Type: 'Audio', Codec: 'eac3', Channels: 6 }),
            expected: ['1440p QHD', 'DD+ 5.1'],
            aria: ['1440p Quad HD', 'Dolby Digital Plus 5.1 Surround']
        },
        {
            item: makeItem('m576', { Type: 'Video', Width: 720, Height: 576 }, { Type: 'Audio', Codec: 'ac3', ChannelLayout: '5.1(side)' }),
            expected: ['576p SD', 'DD 5.1'],
            aria: ['576p Standard Definition', 'Dolby Digital 5.1 Surround']
        },
        {
            item: makeItem('m480', { Type: 'Video', Width: 720, Height: 480 }, { Type: 'Audio', Codec: 'aac', ChannelLayout: 'stereo' }),
            expected: ['480p SD', 'AAC STEREO'],
            aria: ['480p Standard Definition', 'AAC 2.0 Stereo']
        },
        {
            item: makeItem('msd', { Type: 'Video', Width: 480, Height: 360 }, { Type: 'Audio', Codec: 'flac', Channels: 2 }),
            expected: ['SD', 'FLAC STEREO'],
            aria: ['Standard Definition', 'FLAC 2.0 Stereo']
        },
        {
            item: makeItem('mmono', { Type: 'Video', Width: 1920, Height: 1080 }, { Type: 'Audio', Codec: 'mp3', Channels: 1 }),
            expected: ['1080p FULL HD', 'MP3 MONO'],
            aria: ['1080p Full HD', 'MP3 1.0 Mono']
        },
        {
            item: makeItem('mstereo-solo', { Type: 'Video', Width: 0, Height: 0 }, { Type: 'Audio', Channels: 2 }),
            expected: ['STEREO 2.0'],
            aria: ['2.0 Stereo']
        },
        {
            item: makeItem('mmono-solo', null, { Type: 'Audio', Channels: 1 }),
            expected: ['MONO 1.0'],
            aria: ['1.0 Mono']
        },
        {
            item: makeItem('mopus', null, { Type: 'Audio', Codec: 'opus', Channels: 4 }),
            expected: ['OPUS 4.0'],
            aria: ['Opus 4.0 Quad']
        },
        {
            item: makeItem('mpcm', null, { Type: 'Audio', Codec: 'pcm_s24le', Channels: 3 }),
            expected: ['PCM 2.1'],
            aria: ['PCM 2.1 Audio']
        },
        {
            item: makeItem('mdts', null, { Type: 'Audio', Codec: 'dts', Channels: 7 }),
            expected: ['DTS 6.1'],
            aria: ['DTS 6.1 Surround']
        },
        {
            item: makeItem('matmos-only', null, { Type: 'Audio', Profile: 'Dolby Atmos' }),
            expected: ['ATMOS'],
            aria: ['Dolby Atmos']
        }
    ];

    hero.render(cases.map(c => c.item));
    await f.flush();

    const slides = Array.from(hero.stage.children);
    cases.forEach((c, idx) => {
        const nodes = Array.from(slides[idx].querySelectorAll('.mqh-specs .mqh-spec'));
        const labels = nodes.map(n => [
            n.querySelector('.mq-spec-main')?.textContent || '',
            n.querySelector('.mq-spec-sub')?.textContent || ''
        ].filter(Boolean).join(' '));
        assert.deepEqual(labels, c.expected, `case ${c.item.Id} labels`);
        assert.deepEqual(nodes.map(n => n.getAttribute('aria-label')), c.aria, `case ${c.item.Id} aria-label`);
    });

    const homeCss = fs.readFileSync(assetPath('home.css', __filename), 'utf8').replace(/\s+|["']/g, '');
    const detailsCss = fs.readFileSync(assetPath('details.css', __filename), 'utf8').replace(/\s+|["']/g, '');
    assert(homeCss.includes('.mq-spec-main') && homeCss.includes('.mq-spec-sub') && homeCss.includes('.mq-spec-ico'), 'home.css ships split hardware badge internals');
    assert(homeCss.includes('min-block-size:clamp(26px,2.2vw,32px)'), 'home.css scales Hero badges to >= 26px tall');
    assert(detailsCss.includes('min-block-size:clamp(27px,2vw,31px)'), 'details.css scales Details badges to >= 27px tall');
});
