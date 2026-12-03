'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const makeCard = (doc, id, label) => {
    const card = doc.createElement('div');
    card.className = 'card';
    card.setAttribute('data-id', id);
    const text = doc.createElement('div');
    text.className = 'cardText';
    text.textContent = label;
    card.append(text);
    return card;
};

const setupScrollableRail = (section, container, clientWidth, scrollWidth) => {
    const calls = [];
    Object.defineProperty(container, 'clientWidth', { configurable: true, get: () => clientWidth });
    Object.defineProperty(container, 'scrollWidth', { configurable: true, get: () => scrollWidth });
    let pos = 0;
    Object.defineProperty(container, 'scrollLeft', {
        configurable: true,
        get: () => pos,
        set: next => { pos = Number(next) || 0; }
    });
    container.scrollBy = opts => {
        calls.push({ left: opts?.left, behavior: opts?.behavior });
        pos = Math.max(0, pos + (Number(opts?.left) || 0));
    };
    const scroller = section.querySelector('[is="emby-scroller"]');
    let destroyed = 0;
    scroller.scroller = {
        destroy() { destroyed += 1; }
    };
    container.style.transform = 'translate3d(-320px, 0px, 0px)';
    container.style.transition = 'transform 240ms ease';
    return {
        calls,
        get destroyed() { return destroyed; },
        setScrollLeft(value) { pos = value; }
    };
};

test('U-23 destroys moved emby-scroller drag transforms and provides native rail arrows on Cast & Similar', async t => {
    const f = await runtime(t);
    const page = f.document.querySelector('#itemDetailPage');
    const castSection = page.querySelector('#castCollapsible');
    const guestSection = page.querySelector('#guestCastCollapsible');
    const similarSection = page.querySelector('#similarCollapsible');
    const castContainer = page.querySelector('#castContent');
    const similarContainer = similarSection.querySelector('.similarContent');

    castSection.classList.remove('hide');
    similarSection.classList.remove('hide');
    castContainer.append(makeCard(f.document, 'p1', 'Jason Statham'), makeCard(f.document, 'p2', 'Director'));
    similarContainer.append(makeCard(f.document, 's1', 'Plane'), makeCard(f.document, 's2', 'Wrath of Man'));

    const castSpy = setupScrollableRail(castSection, castContainer, 400, 1200);
    const similarSpy = setupScrollableRail(similarSection, similarContainer, 400, 1200);
    const guestContainer = guestSection.querySelector('.itemsContainer');
    setupScrollableRail(guestSection, guestContainer, 400, 400);
    // Empty guest scroller without a destroy() method exercises safe cleanup guard.
    guestSection.querySelector('[is="emby-scroller"]').scroller = {};

    let roObserved = 0;
    let roDisconnected = 0;
    const origRo = f.w.ResizeObserver;
    f.w.ResizeObserver = class {
        observe() { roObserved += 1; }
        disconnect() { roDisconnected += 1; }
    };
    t.after(() => { f.w.ResizeObserver = origRo; });

    const movie = {
        ...f.movies[0],
        Genres: ['Action', 'Thriller', 'Crime', 'Mystery']
    };
    f.Details.prepare(page, { id: movie.Id });
    f.Details.apply(movie);
    assert.equal(roObserved, 3, 'ResizeObserver observes mounted inline rails when available');

    // 1. Native emby-scroller remains intact for restoration, inline transforms are cleared,
    //    and pointer/touch drag events are isolated from the parent [is="emby-scroller"] while active.
    assert.equal(castSpy.destroyed, 0, 'native cast emby-scroller stays alive for restore');
    assert.equal(similarSpy.destroyed, 0, 'native similar emby-scroller stays alive for restore');
    assert(castSection.querySelector('[is="emby-scroller"]').scroller, 'cast scroller instance remains attached');
    assert.equal(castContainer.style.transform, '', 'cast transform is cleared');
    assert.equal(castContainer.style.transition, '', 'cast transition is cleared');
    assert.equal(similarContainer.style.transform, '', 'similar transform is cleared');

    const castScroller = castSection.querySelector('[is="emby-scroller"]');
    const parentDragEvents = [];
    const clickEvents = [];
    const onDrag = e => parentDragEvents.push(e.type);
    const onClick = e => clickEvents.push(e.type);
    castScroller.addEventListener('mousedown', onDrag);
    castScroller.addEventListener('pointerdown', onDrag);
    castScroller.addEventListener('touchstart', onDrag);
    page.addEventListener('click', onClick);
    castContainer.dispatchEvent(new f.w.Event('mousedown', { bubbles: true }));
    castContainer.dispatchEvent(new f.w.Event('pointerdown', { bubbles: true }));
    castContainer.dispatchEvent(new f.w.Event('touchstart', { bubbles: true }));
    castContainer.dispatchEvent(new f.w.Event('click', { bubbles: true }));
    assert.deepEqual(parentDragEvents, [], 'parent emby-scroller receives no drag events while Details owns the rail');
    assert.deepEqual(clickEvents, ['click'], 'card clicks still bubble cleanly to the Details page');

    // 2. Native rail arrows mount inside visible inline rails and update visibility across scroll bounds.
    const prev = castSection.querySelector('.mq-detail-rail-btn--prev');
    const next = castSection.querySelector('.mq-detail-rail-btn--next');
    assert(prev && next, 'cast rail mounts prev and next arrows');
    assert.equal(prev.hidden, true, 'prev starts hidden at scroll start');
    assert.equal(next.hidden, false, 'next starts visible when rail overflows');

    const guestPrev = guestSection.querySelector('.mq-detail-rail-btn--prev');
    const guestNext = guestSection.querySelector('.mq-detail-rail-btn--next');
    assert(guestPrev && guestNext);
    assert.equal(guestPrev.hidden, true);
    assert.equal(guestNext.hidden, true, 'empty/non-overflowing rail hides next arrow');

    next.click();
    assert.deepEqual(castSpy.calls, [{ left: 340, behavior: 'smooth' }]);
    castContainer.dispatchEvent(new f.w.Event('scroll'));
    assert.equal(prev.hidden, false, 'prev reveals after scrolling forward');
    assert.equal(next.hidden, false, 'next stays visible before end of rail');

    // Reduced-motion via mqh-still switches scrollBy behavior to auto.
    castSpy.calls.length = 0;
    f.document.documentElement.classList.add('mqh-still');
    prev.click();
    assert.deepEqual(castSpy.calls, [{ left: -340, behavior: 'auto' }]);
    f.document.documentElement.classList.remove('mqh-still');

    // OS prefers-reduced-motion also uses auto behavior.
    castSpy.calls.length = 0;
    f.media.get('(prefers-reduced-motion: reduce)').set(true);
    next.click();
    assert.deepEqual(castSpy.calls, [{ left: 340, behavior: 'auto' }]);
    f.media.get('(prefers-reduced-motion: reduce)').set(false);

    // At the far edge of the rail, next hides automatically.
    castSpy.setScrollLeft(800);
    castContainer.dispatchEvent(new f.w.Event('scroll'));
    assert.equal(prev.hidden, false);
    assert.equal(next.hidden, true, 'next hides at scroll end');

    // RTL flips horizontal step direction on click.
    const origComputed = f.w.getComputedStyle;
    f.w.getComputedStyle = node => {
        const base = origComputed.call(f.w, node);
        if (node === similarContainer) return { ...base, direction: 'rtl' };
        return base;
    };
    const simNext = similarSection.querySelector('.mq-detail-rail-btn--next');
    const simPrev = similarSection.querySelector('.mq-detail-rail-btn--prev');
    simNext.click();
    simPrev.click();
    assert.deepEqual(similarSpy.calls, [
        { left: -340, behavior: 'smooth' },
        { left: 340, behavior: 'smooth' }
    ]);
    f.w.getComputedStyle = origComputed;

    // 3. Restoring Details removes all Velvetfin rail buttons cleanly, disconnects ResizeObservers,
    //    and restores normal mouse event bubbling to native emby-scroller.
    f.Details.prepare(page, { id: 'artist0' });
    f.Details.apply({ Id: 'artist0', Type: 'MusicArtist', Name: 'Artist' });
    assert.equal(page.querySelectorAll('.mq-detail-rail-btn').length, 0);
    assert.equal(roDisconnected, 3, 'ResizeObserver disconnects cleanly on Details restore');
    castContainer.dispatchEvent(new f.w.Event('mousedown', { bubbles: true }));
    assert.deepEqual(parentDragEvents, ['mousedown'], 'mousedown bubbles to emby-scroller again after restore');
    castScroller.removeEventListener('mousedown', onDrag);
    castScroller.removeEventListener('pointerdown', onDrag);
    castScroller.removeEventListener('touchstart', onDrag);
    page.removeEventListener('click', onClick);
});

test('U-23 renders genre eyebrow, Studio Dossier credits/streams, Details icon, and fallback branches', async t => {
    const f = await runtime(t);
    const page = f.document.querySelector('#itemDetailPage');

    const richMovie = {
        ...f.movies[0],
        ServerId: 'srv-1',
        Genres: ['Action', 'Thriller', 'Crime', 'Comedy'],
        People: [
            { Id: 'dir-1', Name: 'Jean-Francois Richet', Type: 'Director' },
            { Name: 'Unlinked Co-Director', Type: 'Director' },
            { Id: 'wri-1', Name: 'J.P. Davis', Type: 'Writer' },
            { Id: 'act-1', Name: 'Jason Statham', Type: 'Actor', Role: 'Cole Reed' }
        ],
        Studios: [
            { Name: 'MadRiver Pictures' },
            {},
            { Name: 'Punch Palace' },
            { Name: 'Ignored Third Studio' }
        ],
        MediaSources: [{
            MediaStreams: [
                { Type: 'Video', DisplayTitle: '1080p H264 SDR - Default', IsDefault: true },
                { Type: 'Audio', DisplayTitle: 'English AAC 5.1 - Default', IsDefault: true },
                { Type: 'Subtitle', Language: 'eng', DisplayTitle: 'English SDH' },
                { Type: 'Subtitle', Language: 'ENG', DisplayTitle: 'English Forced' },
                { Type: 'Subtitle', DisplayTitle: 'Japanese' },
                { Type: 'Subtitle', Language: 'spa', DisplayTitle: 'Spanish' },
                { Type: 'Subtitle', Language: 'fre', DisplayTitle: 'French' }
            ]
        }]
    };

    f.Details.prepare(page, { id: richMovie.Id });
    f.Details.apply(richMovie);

    // 1. Genre eyebrow caps at 3 genres and sits before details line-break inside intro.
    const eyebrow = page.querySelector('.mq-detail-intro .mq-detail-eyebrow');
    const lineBreak = page.querySelector('.mq-detail-intro .mq-detail-break');
    assert(eyebrow && lineBreak, '.mq-detail-eyebrow and .mq-detail-break exist in .mq-detail-intro');
    assert.equal(eyebrow.hidden, false);
    assert.equal(eyebrow.textContent, 'Action \u00B7 Thriller \u00B7 Crime');

    // 2. Action Dock Details button renders icon while keeping exact Details textContent.
    const detailsBtn = page.querySelector('.mq-detail-collections .mq-detail-collection-button');
    assert(detailsBtn);
    assert.equal(detailsBtn.textContent.trim(), 'Details');
    assert(detailsBtn.querySelector('svg'), 'Details button includes info icon SVG');

    // 3. Studio Dossier shows Director links, Writer link, Studios (capped at 2), cleaned Stream, and 3 Subtitles +1.
    const dossier = page.querySelector('.mq-detail-dossier');
    assert(dossier, '.mq-detail-dossier renders inside .detailPagePrimaryContainer');
    assert.equal(dossier.hidden, false);
    const rows = Array.from(dossier.querySelectorAll('.mq-detail-dossier-row')).map(row => ({
        label: row.querySelector('.mq-detail-dossier-label')?.textContent,
        value: row.querySelector('.mq-detail-dossier-value')?.textContent
    }));
    assert.deepEqual(rows, [
        { label: 'Directed by', value: 'Jean-Francois Richet, Unlinked Co-Director' },
        { label: 'Written by', value: 'J.P. Davis' },
        { label: 'Studio', value: 'MadRiver Pictures \u00B7 Punch Palace' },
        { label: 'Stream', value: '1080p H264 SDR \u00B7 English AAC 5.1' },
        { label: 'Subtitles', value: 'eng \u00B7 Japanese \u00B7 spa +1' }
    ]);

    const personLinks = Array.from(dossier.querySelectorAll('.mq-detail-person'));
    assert.equal(personLinks.length, 2, 'only persons with IDs become clickable links');
    assert.equal(personLinks[0].tagName, 'A');
    assert(personLinks[0].classList.contains('itemAction'));
    assert.equal(personLinks[0].getAttribute('data-action'), 'link');
    assert.equal(personLinks[0].getAttribute('data-type'), 'Person');
    assert.equal(personLinks[0].getAttribute('data-id'), 'dir-1');
    assert.equal(personLinks[0].getAttribute('data-serverid'), 'srv-1');
    assert.equal(personLinks[0].getAttribute('data-isfolder'), 'false');

    // 4. Episode hides genre eyebrow, and non-string ServerId omits data-serverid cleanly.
    const episodeItem = {
        ...f.episode,
        ServerId: 42,
        Genres: ['Action'],
        People: [{ Id: 'wri-ep', Name: 'Writer Name', Type: 'Writer' }],
        Studios: [],
        MediaSources: [{ MediaStreams: [{ Type: 'Audio', DisplayTitle: 'Stereo' }] }]
    };
    f.Details.prepare(page, { id: episodeItem.Id });
    f.Details.apply(episodeItem);
    assert.equal(page.querySelector('.mq-detail-eyebrow').hidden, true, 'Episode hides genre eyebrow');
    const epLink = page.querySelector('.mq-detail-dossier .mq-detail-person');
    assert(epLink);
    assert.equal(epLink.getAttribute('data-serverid'), null, 'non-string ServerId omits data-serverid');

    // 5. Movie with omitted Genres and empty metadata hides both eyebrow and dossier.
    const emptyMovie = { ...f.movies[1], Genres: undefined, People: [], Studios: [], MediaSources: [] };
    f.Details.prepare(page, { id: emptyMovie.Id });
    f.Details.apply(emptyMovie);
    assert.equal(page.querySelector('.mq-detail-eyebrow').hidden, true);
    assert.equal(page.querySelector('.mq-detail-dossier').hidden, true);
    assert.equal(page.querySelector('.mq-detail-dossier').children.length, 0);

    // 6. Full restore followed by fresh arrange without ResizeObserver, missing rail container, or absent similar section.
    f.Details.prepare(page, { id: 'artist1' });
    f.Details.apply({ Id: 'artist1', Type: 'MusicArtist', Name: 'Artist' });
    assert.equal(page.querySelector('.mq-detail-eyebrow'), null);
    assert.equal(page.querySelector('.mq-detail-break'), null);
    assert.equal(page.querySelector('.mq-detail-dossier'), null);

    const origRo = f.w.ResizeObserver;
    delete f.w.ResizeObserver;
    page.querySelector('#guestCastCollapsible .itemsContainer')?.remove();
    page.querySelector('#similarCollapsible')?.remove();
    f.Details.prepare(page, { id: richMovie.Id });
    f.Details.apply(richMovie);
    assert.equal(page.querySelector('.mq-detail-dossier').hidden, false);
    assert.equal(page.querySelectorAll('#guestCastCollapsible .mq-detail-rail-btn').length, 0);
    f.Details.prepare(page, { id: 'artist2' });
    f.Details.apply({ Id: 'artist2', Type: 'MusicArtist', Name: 'Artist 2' });
    f.w.ResizeObserver = origRo;
    assert.equal(page.querySelector('.mq-detail-dossier'), null);
});

test('U-23 Assets/details.css ships reworked cinema stage, switchable tracks, frameless rails, and <= 6 !important', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'), 'utf8');
    const importantCount = (css.match(/!important/g) || []).length;
    assert(importantCount <= 6, `Assets/details.css must keep <= 6 !important (found ${importantCount})`);

    const normalized = css.replace(/\s+/g, '');
    assert(
        normalized.includes('.mq-detail-inline .itemsContainer'.replace(/\s+/g, '')) &&
        normalized.includes('transform:none!important'),
        'details.css must neutralize inline transform:none!important on .mq-detail-inline .itemsContainer'
    );
    assert(
        normalized.includes('.mq-track-enhanced:has(.mq-track-control:disabled)'),
        'details.css must hide disabled track rows via :has()'
    );
    assert(
        normalized.includes('.trackSelections:not(:has(.mq-track-control:not(:disabled)))'),
        'details.css must hide empty/non-switchable .trackSelections container'
    );
    assert(
        normalized.includes('--mq-detail-cols:var(--mq-cols-details,var(--mq-cols-medium))'),
        'details.css defaults More Like This columns to shared --mq-cols-details / --mq-cols-medium'
    );
    assert(
        !normalized.includes('--mq-detail-cols:7') &&
        !normalized.includes('--mq-detail-cols:6') &&
        !normalized.includes('--mq-detail-cols:5') &&
        !normalized.includes('--mq-detail-cols:3'),
        'details.css must not hardcode static --mq-detail-cols column counts across breakpoints'
    );
    assert(
        normalized.includes('*var(--mq-size-details,1)'),
        'details.css scales Cast & Crew portraits with --mq-size-details'
    );
    assert(normalized.includes('.mq-detail-dossier'), 'details.css styles .mq-detail-dossier frosted card');
    assert(normalized.includes('.nextUpSection:not(.hide)'), 'details.css yields .mq-detail-dossier when Next Up is visible');
});

test('U-25 / U-30 Assets/details.css and theme-core.css bound rail hover lift, prevent card clipping, and stop heading overlap', () => {
    const detailsCss = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'), 'utf8');
    const coreCss = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/theme-core.css'), 'utf8');
    const importantCount = (detailsCss.match(/!important/g) || []).length;
    assert(importantCount <= 6, `Assets/details.css must keep <= 6 !important (found ${importantCount})`);

    const detailsNorm = detailsCss.replace(/\s+|["']/g, '');
    const coreNorm = coreCss.replace(/\s+|["']/g, '');

    const titleRule = detailsNorm.split('.mq-detail-inline.sectionTitle{')[1]?.split('}')[0] || '';
    assert(
        titleRule.includes('margin-block:0.25rem') || titleRule.includes('margin-block:00.25rem'),
        '.mq-detail-inline .sectionTitle must declare margin-block: 0 0.25rem'
    );

    const inlineItemsRule = detailsNorm.split('.mq-detail-inline.itemsContainer{')[1]?.split('}')[0] || '';
    assert(!inlineItemsRule.includes('margin-block-start:-'), '.mq-detail-inline .itemsContainer must not use negative top margin');
    assert(inlineItemsRule.includes('margin-block:0'), '.mq-detail-inline .itemsContainer must declare margin-block: 0');
    assert(
        inlineItemsRule.includes('margin-inline:-.5rem') || inlineItemsRule.includes('margin-inline:-0.5rem'),
        '.mq-detail-inline .itemsContainer must declare margin-inline: -0.5rem'
    );
    assert(
        inlineItemsRule.includes('padding-block:.75rem1.15rem') || inlineItemsRule.includes('padding-block:0.75rem1.15rem'),
        '.mq-detail-inline .itemsContainer must declare padding-block: 0.75rem 1.15rem'
    );
    assert(
        inlineItemsRule.includes('padding-inline:.5rem') || inlineItemsRule.includes('padding-inline:0.5rem'),
        '.mq-detail-inline .itemsContainer must declare padding-inline: 0.5rem'
    );
    assert(
        inlineItemsRule.includes('scroll-padding-inline:.5rem') || inlineItemsRule.includes('scroll-padding-inline:0.5rem'),
        '.mq-detail-inline .itemsContainer must declare scroll-padding-inline: 0.5rem'
    );

    const inlineHoverSel = ':where(html.mq-look-on.layout-desktop[id=itemDetailPage].mq-detail-layout.mq-detail-inline).card-hoverable:hover.cardBox:where(:not(.visualCardBox))>.cardScalable';
    const inlineFocusSel = ':where(html.mq-look-on[id=itemDetailPage].mq-detail-layout.mq-detail-inline).card:focus-visible.cardBox:where(:not(.visualCardBox))>.cardScalable';
    assert(
        detailsNorm.includes(`${inlineHoverSel},${inlineFocusSel}{transform:translateY(-5px)}`),
        'details.css must bound .mq-detail-inline hover and focus lift to translateY(-5px)'
    );
    const reducedIdx = detailsNorm.indexOf('@media(prefers-reduced-motion:reduce){');
    assert(reducedIdx !== -1, 'details.css must preserve prefers-reduced-motion block');
    const reducedBlock = detailsNorm.slice(reducedIdx);
    assert(
        reducedBlock.includes(inlineHoverSel) &&
        reducedBlock.includes(inlineFocusSel) &&
        reducedBlock.includes('{transform:none}'),
        'details.css reduced-motion block must reset .mq-detail-inline hover and focus transform to none'
    );

    assert(
        !detailsNorm.includes('.mq-detail-inline):is(.sectionTitle,.itemsContainer){padding-inline:0'),
        'desktop rule must not reset padding-inline:0 on .mq-detail-inline .itemsContainer'
    );
    const castArtRule = detailsNorm.split('.mq-detail-inline-cast.cardScalable{')[1]?.split('}')[0] || '';
    assert(!castArtRule.includes('border-radius:50%'), '.mq-detail-inline-cast keeps --mq-radius instead of border-radius:50%');
    assert(
        !detailsNorm.includes('.mq-detail-inline-similar.card:hover.cardImageContainer'),
        'details.css must not duplicate upward hover transform over theme-core .cardScalable'
    );
    const scrollerRule = detailsNorm.split('[is=emby-scroller],')[1]?.split('{')[1]?.split('}')[0] || '';
    assert(scrollerRule.includes('margin:0') && scrollerRule.includes('padding:0'), 'Details [is="emby-scroller"] resets margin and padding');

    assert(
        !coreNorm.includes('margin-block-start:-.9rem') && !coreNorm.includes('margin-block-start:-0.9rem'),
        'theme-core.css must remove negative top margin on native [is="emby-scroller"]'
    );
    assert(
        coreNorm.includes(':where(.layout-desktop)[is=emby-scroller]:has(.card-hoverable){padding-block:.75rem1rem}') ||
        coreNorm.includes(':where(.layout-desktop)[is=emby-scroller]:has(.card-hoverable){padding-block:0.75rem1rem}'),
        'theme-core.css must give desktop native [is="emby-scroller"] hover clearance without negative top margin'
    );
    assert(
        coreNorm.includes(':where(.layout-desktop[is=emby-scroller]).card-hoverable:hover.cardBox:where(:not(.visualCardBox))>.cardScalable,:where([is=emby-scroller]).card:focus-visible.cardBox:where(:not(.visualCardBox))>.cardScalable{transform:translateY(-5px)}'),
        'theme-core.css must bound native [is="emby-scroller"] hover and focus lift to translateY(-5px)'
    );
    assert(
        coreNorm.includes('scale(var(--mq-hover-scale))'),
        'theme-core.css must keep --mq-hover-scale on non-scroller library cards'
    );
});

test('U-26 Assets/details.css overrides native episode/season card width inside CSS grid and fills cardBox height', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'), 'utf8');
    const normalized = css.replace(/\s+/g, '');
    assert(
        normalized.includes(':is(.mq-detail-episodes,.mq-detail-modal-body).card{'),
        'details.css must declare grid card override on :is(.mq-detail-episodes, .mq-detail-modal-body) .card'
    );
    const cardRule = normalized.split(':is(.mq-detail-episodes,.mq-detail-modal-body).card{')[1]?.split('}')[0] || '';
    for (const decl of ['display:block', 'float:none', 'inline-size:100%', 'margin:0', 'max-inline-size:none', 'min-inline-size:0']) {
        assert(cardRule.includes(decl), `.mq-detail-episodes .card rule must declare ${decl}`);
    }
    const cardBoxRule = normalized.split('.mq-detail-episodes.cardBox,')[1]?.split('}')[0] || '';
    assert(cardBoxRule.includes('block-size:100%'), '.mq-detail-episodes .cardBox must set block-size:100%');
});

test('U-28 Assets/details.css scales Episode columns monotonically across Small, Medium, Large, X-Large and desktop breakpoints', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'), 'utf8');
    const normalized = css.replace(/\s+|["']/g, '');

    assert(
        normalized.includes('grid-template-columns:repeat(var(--mq-ep-cols),minmax(0,1fr))'),
        'details.css must size episodes using repeat(var(--mq-ep-cols), minmax(0, 1fr))'
    );
    assert(
        normalized.includes(':where(html.mq-look-on:not(.layout-tv)[id=itemDetailPage]).mq-detail-layout'),
        'details.css must scope --mq-ep-cols ladder away from .layout-tv'
    );
    for (const [size, varName] of [['small', '--mq-ep-cols-small'], ['large', '--mq-ep-cols-large'], ['x-large', '--mq-ep-cols-x-large']]) {
        assert(
            normalized.includes(`[data-mq-size-episodes=${size}]`) && normalized.includes(`--mq-ep-cols:var(${varName})`),
            `details.css must bind [data-mq-size-episodes=${size}] to ${varName}`
        );
    }

    const extractCols = block => {
        const out = {};
        for (const key of ['small', 'medium', 'large', 'x-large']) {
            const match = new RegExp(`--mq-ep-cols-${key}:(\\d+)`).exec(block);
            if (match) out[key] = Number(match[1]);
        }
        return out;
    };

    const baseStart = normalized.indexOf(':where(html.mq-look-on:not(.layout-tv)[id=itemDetailPage]).mq-detail-layout{');
    assert(baseStart !== -1, 'base --mq-ep-cols block missing');
    const baseCols = extractCols(normalized.slice(baseStart, normalized.indexOf('}', baseStart)));
    assert.deepEqual(baseCols, { small: 1, medium: 1, large: 1, 'x-large': 1 }, 'phones keep single-column 16:9 episode tiles');

    for (const minWidth of ['700px', '900px', '1200px', '1600px', '2200px', '3000px']) {
        const marker = `@media(min-width:${minWidth}){`;
        const idx = normalized.indexOf(marker);
        assert(idx !== -1, `missing @media (min-width: ${minWidth}) episode breakpoint`);
        const cols = extractCols(normalized.slice(idx, normalized.indexOf('}}', idx) + 1));
        assert.equal(Object.keys(cols).length, 4, `${minWidth} must define all four episode column counts`);
        if (minWidth === '700px') {
            assert(cols.small > cols.medium && cols.medium >= cols.large && cols.large > cols['x-large'],
                `700px must stay ordered: ${JSON.stringify(cols)}`);
        } else {
            assert(cols.small > cols.medium && cols.medium > cols.large && cols.large > cols['x-large'],
                `${minWidth} must strictly separate Small > Medium > Large > X-Large: ${JSON.stringify(cols)}`);
        }
        if (minWidth === '3000px') {
            assert(cols.small / cols.medium <= 1.35, `3000px+ Small vs Medium ratio must avoid a huge jump: ${JSON.stringify(cols)}`);
        }
    }
});

test('U-29 Assets/details.css isolates backdrop stacking, removes mobile poster-gap offset, and start-aligns mobile Details controls', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'), 'utf8');
    const importantCount = (css.match(/!important/g) || []).length;
    assert(importantCount <= 6, `Assets/details.css must keep <= 6 !important (found ${importantCount})`);

    const normalized = css.replace(/\s+|["']/g, '');
    assert(
        normalized.includes(':where(html).mq-look-on[id=itemDetailPage].mq-detail-layout{--mq-detail-page-ready:1;isolation:isolate'),
        'details.css must isolate #itemDetailPage.mq-detail-layout so fixed -1 backdrop renders above .backgroundContainer on mobile'
    );

    const mobileBackdrop = normalized.split(':where(html.mq-look-on.layout-mobile[id=itemDetailPage].mq-detail-known).mq-detail-layout.mq-detail-backdrop{')[1]?.split('}')[0] || '';
    for (const decl of ['block-size:min(46vh,23rem)', 'inset-block:0auto', 'inset-inline:0']) {
        assert(mobileBackdrop.includes(decl), `mobile .mq-detail-backdrop must declare ${decl}`);
    }
    assert(!mobileBackdrop.includes('position:absolute'), 'mobile .mq-detail-backdrop must preserve position:fixed required by f05-details-gate');

    assert(
        normalized.includes(':where(html.mq-look-on.layout-mobile[id=itemDetailPage]).mq-detail-layout.mq-detail-known.mq-detail-hero.itemBackdrop{block-size:clamp(10.5rem,24vh,15.5rem);margin-block-start:0'),
        'mobile hero .itemBackdrop must remove the 3rem top margin and compact vertical spacer'
    );
    assert(
        normalized.includes(':where(html.mq-look-on.layout-mobile[id=itemDetailPage]).mq-detail-layout.mq-detail-known:not(.mq-detail-hero).itemBackdrop{display:none'),
        'mobile non-hero must hide .itemBackdrop'
    );

    const mobilePrimary = normalized.split(':where(html.mq-look-on.layout-mobile[id=itemDetailPage]).mq-detail-layout.mq-detail-known.detailPagePrimaryContainer{')[1]?.split('}')[0] || '';
    for (const decl of ['display:grid', 'grid-template-columns:minmax(0,1fr)', 'padding-inline:5%']) {
        assert(mobilePrimary.includes(decl), `mobile .detailPagePrimaryContainer must declare ${decl}`);
    }

    const mobileIntro = normalized.split(':where(html.mq-look-on.layout-mobile[id=itemDetailPage]).mq-detail-layout.mq-detail-known.mq-detail-intro{')[1]?.split('}')[0] || '';
    assert(mobileIntro.includes('padding-inline:0') && mobileIntro.includes('text-align:start'), 'mobile .mq-detail-intro must start-align without double horizontal padding');

    assert(
        normalized.includes(':where(html.mq-look-on.layout-mobile[id=itemDetailPage].mq-detail-known).mq-detail-layout:is(.parentName,.itemName,.itemMiscInfo){justify-content:flex-start;text-align:start'),
        'mobile header metadata must start-align beside eyebrow and actions'
    );
    assert(
        normalized.includes(':where(html.mq-look-on.layout-mobile)[id=itemDetailPage].mq-detail-layout.mq-detail-known.itemMiscInfo>*{margin-block-start:0'),
        'mobile .itemMiscInfo children must clear vertical offset'
    );

    const mobileButtons = normalized.split(':where(html.mq-look-on.layout-mobile)[id=itemDetailPage].mq-detail-layout.mq-detail-known.mainDetailButtons{')[1]?.split('}')[0] || '';
    for (const decl of ['justify-content:flex-start', 'padding:0', 'text-align:start']) {
        assert(mobileButtons.includes(decl), `mobile .mainDetailButtons must override native 37.5% header-poster-padding with ${decl}`);
    }

    const mobileSections = normalized.split(':where(html.mq-look-on.layout-mobile[id=itemDetailPage].mq-detail-known).mq-detail-layout:is(.mq-detail-episodes,.mq-detail-inline){')[1]?.split('}')[0] || '';
    assert(
        mobileSections.includes('padding-block-start:1rem') && mobileSections.includes('padding-inline:5%'),
        'mobile sections must keep vertical separation from Next Up / Dossier and 5% side gutters'
    );
    assert(
        normalized.includes('.mq-detail-rail-btn--prev{inset-inline-start:.2rem}') || normalized.includes('.mq-detail-rail-btn--prev{inset-inline-start:0.2rem}'),
        'narrow viewports must inset prev rail button safely inside the rail'
    );
});

test('U-31 inline rails scroll on primary mouse drag, suppress post-drag clicks, preserve single clicks, and clean up cleanly', async t => {
    const f = await runtime(t, { clock: true });
    const page = f.document.querySelector('#itemDetailPage');
    const castSection = page.querySelector('#castCollapsible');
    const guestSection = page.querySelector('#guestCastCollapsible');
    const castContainer = page.querySelector('#castContent');
    const guestContainer = guestSection.querySelector('.itemsContainer');
    const castScroller = castSection.querySelector('[is="emby-scroller"]');

    castSection.classList.remove('hide');
    guestSection.classList.remove('hide');
    const card1 = makeCard(f.document, 'p1', 'Jason Statham');
    const card2 = makeCard(f.document, 'p2', 'Director');
    const guestCard = makeCard(f.document, 'g1', 'Guest');
    castContainer.append(card1, card2);
    guestContainer.append(guestCard);

    setupScrollableRail(castSection, castContainer, 400, 1200);
    setupScrollableRail(guestSection, guestContainer, 400, 400);

    const movie = { ...f.movies[0], Genres: ['Action'] };
    f.Details.prepare(page, { id: movie.Id });
    f.Details.apply(movie);

    assert.equal(castContainer.classList.contains('mq-detail-rail-scrollable'), true, 'overflowing rail is marked draggable');
    assert.equal(guestContainer.classList.contains('mq-detail-rail-scrollable'), false, 'non-overflowing rail omits grab state');

    let clicks = 0;
    const onPageClick = () => { clicks += 1; };
    const parentEvents = [];
    const onParentEvent = e => parentEvents.push(e.type);
    page.addEventListener('click', onPageClick);
    castScroller.addEventListener('mousedown', onParentEvent);
    t.after(() => {
        page.removeEventListener('click', onPageClick);
        castScroller.removeEventListener('mousedown', onParentEvent);
    });

    // 1. Single click (< 6px movement) must not scroll or suppress navigation.
    card1.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 196 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 196 }));
    const singleClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    card1.dispatchEvent(singleClick);
    assert.equal(castContainer.classList.contains('is-dragging'), false);
    assert.equal(castContainer.scrollLeft, 0);
    assert.equal(singleClick.defaultPrevented, false);
    assert.equal(clicks, 1);

    // 2. Primary drag (>= 6px) scrolls container, cancels trailing click, and re-enables the next click.
    card1.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 300 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 295 }));
    assert.equal(castContainer.classList.contains('is-dragging'), false, 'sub-threshold movement stays idle');
    const dragMove = new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 220 });
    f.w.dispatchEvent(dragMove);
    assert.equal(dragMove.defaultPrevented, true, 'dragging cancels browser text selection');
    assert.equal(castContainer.classList.contains('is-dragging'), true);
    assert.equal(castContainer.scrollLeft, 80);
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 220 }));
    assert.equal(castContainer.classList.contains('is-dragging'), false);

    const trailingClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    card1.dispatchEvent(trailingClick);
    assert.equal(trailingClick.defaultPrevented, true, 'trailing click after drag is suppressed');
    assert.equal(clicks, 1);

    const nextClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    card1.dispatchEvent(nextClick);
    assert.equal(nextClick.defaultPrevented, false);
    assert.equal(clicks, 2);

    // 3. Releasing drag outside container (no trailing click) clears suppression on next macrotask turn.
    card2.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 250 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 190 }));
    assert.equal(castContainer.scrollLeft, 140);
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 190 }));
    await f.advance(1);
    const afterOutsideRelease = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    card1.dispatchEvent(afterOutsideRelease);
    assert.equal(afterOutsideRelease.defaultPrevented, false);
    assert.equal(clicks, 3);

    // 4. Non-primary buttons, non-overflowing rails, and dragstart ghost images are handled safely.
    castContainer.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 2, clientX: 200 }));
    castContainer.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 1, clientX: 200 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 100 }));
    assert.equal(castContainer.classList.contains('is-dragging'), false);
    assert.equal(castContainer.scrollLeft, 140);
    assert.deepEqual(parentEvents, [], 'parent emby-scroller never sees non-primary mousedown');

    guestCard.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 100 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mouseup', { clientX: 100 }));
    const guestClick = new f.w.MouseEvent('click', { bubbles: true, cancelable: true });
    guestCard.dispatchEvent(guestClick);
    assert.equal(guestContainer.classList.contains('is-dragging'), false);
    assert.equal(guestContainer.scrollLeft, 0);
    assert.equal(guestClick.defaultPrevented, false);
    assert.equal(clicks, 4);

    const ghostDrag = new f.w.Event('dragstart', { bubbles: true, cancelable: true });
    card1.dispatchEvent(ghostDrag);
    assert.equal(ghostDrag.defaultPrevented, true, 'native image/link dragstart is prevented inside rail');

    // 5. Window blur and mid-drag Details restore both terminate active drags cleanly.
    card1.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 150 }));
    assert.equal(castContainer.classList.contains('is-dragging'), true);
    assert.equal(castContainer.scrollLeft, 190);
    f.w.dispatchEvent(new f.w.Event('blur'));
    assert.equal(castContainer.classList.contains('is-dragging'), false);
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 50 }));
    assert.equal(castContainer.scrollLeft, 190);

    card1.dispatchEvent(new f.w.MouseEvent('mousedown', { bubbles: true, button: 0, clientX: 200 }));
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 160 }));
    assert.equal(castContainer.classList.contains('is-dragging'), true);
    assert.equal(castContainer.scrollLeft, 230);
    f.Details.prepare(page, { id: 'artist3' });
    f.Details.apply({ Id: 'artist3', Type: 'MusicArtist', Name: 'Artist 3' });
    assert.equal(castContainer.classList.contains('is-dragging'), false);
    assert.equal(castContainer.classList.contains('mq-detail-rail-scrollable'), false);
    f.w.dispatchEvent(new f.w.MouseEvent('mousemove', { cancelable: true, buttons: 1, clientX: 20 }));
    assert.equal(castContainer.scrollLeft, 230);
});

test('U-31 Assets/details.css hides inline rail scrollbars and styles fine-pointer grab/dragging cursors without WebKit user-select', () => {
    const css = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'), 'utf8');
    const importantCount = (css.match(/!important/g) || []).length;
    assert(importantCount <= 6, `Assets/details.css must keep <= 6 !important (found ${importantCount})`);
    assert(!css.includes('-webkit-user-select'), 'details.css must not use -webkit-user-select outside home.css');

    const normalized = css.replace(/\s+|["']/g, '');
    const inlineItemsRule = normalized.split('.mq-detail-inline.itemsContainer{')[1]?.split('}')[0] || '';
    assert(inlineItemsRule.includes('scrollbar-width:none'), '.mq-detail-inline .itemsContainer must set scrollbar-width: none');
    assert(!inlineItemsRule.includes('scrollbar-width:thin'), '.mq-detail-inline .itemsContainer must remove visible thin scrollbar');
    assert(
        normalized.includes('.mq-detail-inline.itemsContainer::-webkit-scrollbar{display:none}'),
        'details.css must hide WebKit scrollbar on .mq-detail-inline .itemsContainer'
    );

    const fineIdx = normalized.indexOf('@media(hover:hover)and(pointer:fine){');
    assert(fineIdx !== -1, 'details.css must scope grab/grabbing cursors to fine-pointer desktop devices');
    const fineBlock = normalized.slice(fineIdx, normalized.indexOf('}}', fineIdx) + 2);
    assert(fineBlock.includes('.mq-detail-inline.itemsContainer.mq-detail-rail-scrollable{cursor:grab}'), 'fine pointer sets cursor: grab on scrollable rail');
    assert(fineBlock.includes('.mq-detail-inline.itemsContainer.is-dragging{cursor:grabbing;user-select:none}'), 'dragging sets grabbing cursor and user-select: none');
    assert(fineBlock.includes('.mq-detail-inline.itemsContainer.is-dragging*{cursor:grabbing;pointer-events:none}'), 'dragging disables child pointer events and keeps grabbing cursor');
});

test('U-33 Assets/details.css and Assets/browse.css align Seasons grid, clear native cardBox margins, scale 3000px episodes, and cover mobile library XL', () => {
    const detailsCss = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/details.css'), 'utf8');
    const browseCss = fs.readFileSync(path.join(__dirname, '../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/browse.css'), 'utf8');
    const importantCount = (detailsCss.match(/!important/g) || []).length;
    assert(importantCount <= 6, `Assets/details.css must keep <= 6 !important (found ${importantCount})`);

    const detailsNorm = detailsCss.replace(/\s+|["']/g, '');
    const browseNorm = browseCss.replace(/\s+|["']/g, '');

    const inlineCardBox = detailsNorm.split('.mq-detail-inline.cardBox{')[1]?.split('}')[0] || '';
    assert(inlineCardBox.includes('margin:0'), '.mq-detail-inline .cardBox clears native 0.6em margin');

    const gridRule = detailsNorm.split('.mq-detail-episodes.itemsContainer:where(:has(>.card,>.listItem[data-type=Episode])){')[2]?.split('}')[0] || '';
    assert(gridRule.includes('--mq-grid-gap:1.1rem'), 'desktop episodes/modal grid sets --mq-grid-gap: 1.1rem');
    assert(gridRule.includes('gap:var(--mq-grid-gap)'), 'episodes/modal grid consumes --mq-grid-gap');

    const mobileGridIdx = detailsNorm.indexOf('@media(max-width:699px){:where(html.mq-look-on[id=itemDetailPage].mq-detail-layout).mq-detail-modal-body.itemsContainer:has(>.card),:where(html.mq-look-on[id=itemDetailPage]).mq-detail-layout.mq-detail-episodes.itemsContainer:where(:has(>.card,>.listItem[data-type=Episode])){');
    assert(mobileGridIdx !== -1, 'narrow viewport sets --mq-grid-gap for both card and listItem grids');
    const mobileGridBlock = detailsNorm.slice(mobileGridIdx, detailsNorm.indexOf('}', mobileGridIdx));
    assert(mobileGridBlock.includes('--mq-grid-gap:.75rem') || mobileGridBlock.includes('--mq-grid-gap:0.75rem'));

    const seasonsRule = detailsNorm.split('.mq-detail-episodes.itemsContainer:where(:has(>.card[data-type=Season])){')[1]?.split('}')[0] || '';
    assert(!seasonsRule.includes('100vw'), 'Seasons grid must size relative to container width (100%), not 100vw');
    assert(!seasonsRule.includes('clamp(8px'), 'Seasons grid must use actual var(--mq-grid-gap, 1.1rem)');
    assert(seasonsRule.includes('(100%-(var(--mq-cols-seasons,var(--mq-cols-medium))-1)*var(--mq-grid-gap,1.1rem))/var(--mq-cols-seasons,var(--mq-cols-medium))-.5px') ||
        seasonsRule.includes('(100%-(var(--mq-cols-seasons,var(--mq-cols-medium))-1)*var(--mq-grid-gap,1.1rem))/var(--mq-cols-seasons,var(--mq-cols-medium))-0.5px'),
        'Seasons grid matches shared container-based column formula');

    const modalCardBox = detailsNorm.split('.mq-detail-episodes.cardBox,')[1]?.split('{')[1]?.split('}')[0] || '';
    assert(modalCardBox.includes('margin:0'), '.mq-detail-episodes and modal .cardBox clear native 0.6em margin');

    const ep3000Idx = detailsNorm.indexOf('@media(min-width:3000px){');
    assert(ep3000Idx !== -1);
    const ep3000 = detailsNorm.slice(ep3000Idx, detailsNorm.indexOf('}}', ep3000Idx) + 1);
    for (const [k, v] of [['small', 11], ['medium', 9], ['large', 7], ['x-large', 5]]) {
        assert(ep3000.includes(`--mq-ep-cols-${k}:${v}`), `3000px episodes defines --mq-ep-cols-${k}: ${v}`);
    }

    assert(
        browseNorm.includes('[data-mq-size-library=x-large].mqh-library-root.mqh-grid--poster{grid-template-columns:repeat(1,minmax(0,1fr))}'),
        'mobile Library X-Large matches Browse X-Large single-column poster grid'
    );
});

test('A-06 track-selects placeMenu flips inline-end in LTR and RTL near viewport edges', async t => {
    const f = await runtime(t);
    const page = f.document.querySelector('#itemDetailPage');
    const tracks = page.querySelector('.trackSelections');
    const field = f.document.createElement('div');
    field.className = 'trackSelectionFieldContainer';
    const select = f.document.createElement('select');
    select.innerHTML = '<option value="0" selected>English (DTS-HD)</option><option value="1">Japanese (FLAC)</option>';
    field.append(select);
    tracks.append(field);

    f.Details.prepare(page, { id: f.movies[0].Id });
    f.Details.apply(f.movies[0]);

    const button = field.querySelector('.mq-track-control');
    const menu = field.querySelector('.mq-track-menu');
    assert(button && menu, 'companion track button and menu mount');

    Object.defineProperty(f.w, 'innerWidth', { configurable: true, value: 400 });
    Object.defineProperty(f.w, 'innerHeight', { configurable: true, value: 800 });
    const origGetComputedStyle = f.w.getComputedStyle;
    let dir = 'ltr';
    f.w.getComputedStyle = el => {
        const base = origGetComputedStyle.call(f.w, el);
        return new Proxy(base, {
            get(target, prop) {
                if (prop === 'writingMode') return 'horizontal-tb';
                if (prop === 'direction') return dir;
                const val = target[prop];
                return typeof val === 'function' ? val.bind(target) : val;
            }
        });
    };
    t.after(() => { f.w.getComputedStyle = origGetComputedStyle; });

    // LTR near right edge -> aligns to inline-end.
    button.getBoundingClientRect = () => ({ left: 260, right: 390, top: 100, bottom: 140, width: 130, height: 40 });
    button.click();
    assert.equal(menu.classList.contains('mq-track-menu-end'), true, 'LTR near right edge adds .mq-track-menu-end');
    button.click();

    // LTR near left edge -> stays at inline-start.
    button.getBoundingClientRect = () => ({ left: 16, right: 146, top: 100, bottom: 140, width: 130, height: 40 });
    button.click();
    assert.equal(menu.classList.contains('mq-track-menu-end'), false, 'LTR near left edge clears .mq-track-menu-end');
    button.click();

    // RTL near left edge -> aligns to inline-end.
    dir = 'rtl';
    button.getBoundingClientRect = () => ({ left: 10, right: 140, top: 100, bottom: 140, width: 130, height: 40 });
    button.click();
    assert.equal(menu.classList.contains('mq-track-menu-end'), true, 'RTL near left edge adds .mq-track-menu-end');
    button.click();
});

test('A-06 shipped CSS enforces 1080p services panel, mobile grids, RTL mirroring, Details layout, and reduced-motion rules', () => {
    const readNorm = name => fs.readFileSync(
        path.join(__dirname, `../../plugin/src/Jellyfin.Plugin.Velvetfin/Assets/${name}`),
        'utf8'
    ).replace(/\s+|["']/g, '');
    const home = readNorm('home.css');
    const browse = readNorm('browse.css');
    const details = readNorm('details.css');
    const sidebar = readNorm('sidebar.css');

    assert(home.includes(':where(.mqh-svc-panel).mqh-row--poster{--n:8}'), 'home.css restores 8-column desktop poster services panel without breaking .mqh-svc-panel defaults');
    assert(home.includes('[dir=rtl]') && home.includes('--mqh-art-logo-position:rightbottom'), 'home.css mirrors title logo alignment in RTL');
    assert(home.includes('--mqh-chevron-scale:-1') && home.includes('.mqh-more-icon'), 'home.css mirrors chevron icons in RTL');
    assert(home.includes('.mqh-row-more,.mqh-row-linksvg{transform:scaleX(var(--mqh-element-mirror,1))}'), 'home.css keeps row-more/chevron mirror transform under reduced motion');

    assert(browse.includes(':root:where(:not(.layout-tv)).mqh-grid:not(.mqh-grid--poster){grid-template-columns:repeat(auto-fill,minmax(min(var(--mqh-cell,250px),100%),1fr))}'), 'browse.css keeps mobile wide tiles readable');
    assert(browse.includes(':where(:root:not(.layout-tv))[data-mq-size-browse=x-large].mqh-root:not(.mqh-library-root).mqh-grid--poster'), 'browse.css scopes browse x-large mobile rule away from library');
    assert(browse.includes('.mqh-filter-input') && browse.includes('.mqh-filter-option') && browse.includes('.mqh-filter-letter'), 'browse.css includes coarse-pointer touch targets');

    assert(details.includes('pointer-events:none') && details.includes('.mq-track-menu-end'), 'details.css gates resting rail arrows and supports inline-end track menu flip');
    assert(details.includes('transform:var(--mqh-arrow-transform,none)'), 'details.css mirrors rail arrow icons in RTL via --mqh-arrow-transform');
    assert(details.includes('.mq-detail-rail-btn:hover{transform:translateY(-50%)}'), 'details.css preserves vertical centering on rail arrows under reduced motion');
    assert(sidebar.includes('@media(prefers-reduced-motion:reduce)'), 'sidebar.css respects prefers-reduced-motion');
});
