'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const uhdMedia = () => ([{
    MediaStreams: [
        { Type: 'Video', Width: 3840, Height: 2160, VideoRangeType: 'DOVI' },
        { Type: 'Audio', Profile: 'Dolby TrueHD + Dolby Atmos', Channels: 8, IsDefault: true }
    ]
}]);

const makeSampleCastCard = (doc, id, name) => {
    const card = doc.createElement('div');
    card.className = 'card';
    card.setAttribute('data-id', id);
    const content = doc.createElement('div');
    content.className = 'cardText';
    content.textContent = name;
    card.append(content);
    return card;
};

test('U-07 Details layout renders .mq-detail-specs strip, hides when absent, and removes on restore', async t => {
    const f = await runtime(t);
    const page = f.document.querySelector('#itemDetailPage');
    const uhdMovie = { ...f.movies[0], MediaSources: uhdMedia() };
    const plainMovie = { ...f.movies[1], MediaSources: [] };

    f.Details.prepare(page, { id: uhdMovie.Id });
    f.Details.apply(uhdMovie);

    const specs = page.querySelector('.mq-detail-intro .mq-detail-specs');
    assert(specs, '.mq-detail-specs is mounted inside .mq-detail-intro');
    assert.equal(specs.hidden, false);
    const badgeText = node => [
        node.querySelector('.mq-spec-main')?.textContent || '',
        node.querySelector('.mq-spec-sub')?.textContent || ''
    ].filter(Boolean).join(' ');
    assert.deepEqual(
        Array.from(specs.children).map(node => ({
            cls: node.className,
            text: badgeText(node),
            tier: node.getAttribute('data-spec-tier'),
            hasSpeaker: Boolean(node.querySelector('.mq-spec-ico'))
        })),
        [
            { cls: 'mq-detail-spec', text: '4K UHD', tier: 'premium', hasSpeaker: false },
            { cls: 'mq-detail-spec', text: 'DV HDR', tier: 'premium', hasSpeaker: false },
            { cls: 'mq-detail-spec', text: 'ATMOS 7.1', tier: 'premium', hasSpeaker: true }
        ]
    );

    f.Details.prepare(page, { id: plainMovie.Id });
    f.Details.apply(plainMovie);
    const specsPlain = page.querySelector('.mq-detail-intro .mq-detail-specs');
    assert(specsPlain, '.mq-detail-specs remains present when layout stays active');
    assert.equal(specsPlain.hidden, true, '.mq-detail-specs is hidden when item has no specs');
    assert.equal(specsPlain.children.length, 0);

    f.Details.prepare(page, { id: 'artist0' });
    f.Details.apply({ Id: 'artist0', Type: 'MusicArtist', Name: 'Artist' });
    assert.equal(page.querySelector('.mq-detail-specs'), null, 'restore removes .mq-detail-specs');
});

test('U-07 Details moves Cast & Crew and More Like This inline after episodes, keeping only Details modal', async t => {
    const f = await runtime(t);
    const page = f.document.querySelector('#itemDetailPage');
    const castSection = page.querySelector('#castCollapsible');
    const guestCastSection = page.querySelector('#guestCastCollapsible');
    const similarSection = page.querySelector('#similarCollapsible');
    const castContainer = page.querySelector('#castContent');
    const similarContainer = page.querySelector('#similarCollapsible [is="emby-itemscontainer"]');
    const secondary = page.querySelector('.detailPageSecondaryContainer');

    f.Details.prepare(page, { id: f.movies[0].Id });
    f.Details.apply(f.movies[0]);

    const episodes = page.querySelector('.mq-detail-episodes');
    const inline = page.querySelector('.mq-detail-inline');
    assert(inline, '.mq-detail-inline is mounted on enhanced Details page');
    assert.equal(episodes.nextElementSibling, inline, '.mq-detail-inline sits immediately after .mq-detail-episodes');
    assert.equal(inline.nextElementSibling, secondary, '.mq-detail-inline sits immediately before .detailPageSecondaryContainer');

    const inlineCast = inline.querySelector('.mq-detail-inline-cast');
    const inlineSimilar = inline.querySelector('.mq-detail-inline-similar');
    assert(inlineCast, '.mq-detail-inline-cast exists inside .mq-detail-inline');
    assert(inlineSimilar, '.mq-detail-inline-similar exists inside .mq-detail-inline');
    assert.equal(castSection.parentNode, inlineCast, '#castCollapsible moved directly into .mq-detail-inline-cast');
    assert.equal(guestCastSection.parentNode, inlineCast, '#guestCastCollapsible moved directly into .mq-detail-inline-cast');
    assert.equal(similarSection.parentNode, inlineSimilar, '#similarCollapsible moved directly into .mq-detail-inline-similar');

    // Live [is="emby-itemscontainer"] containers accept late native cards in place.
    const liveCastCard = makeSampleCastCard(f.document, 'person-live', 'Live Actor');
    const liveSimilarCard = makeSampleCastCard(f.document, 'similar-live', 'Live Similar');
    castSection.classList.remove('hide');
    castContainer.append(liveCastCard);
    similarSection.classList.remove('hide');
    similarContainer.append(liveSimilarCard);
    assert.equal(inlineCast.querySelector('.card'), liveCastCard);
    assert.equal(inlineSimilar.querySelector('.card'), liveSimilarCard);

    // Only the Details metadata drawer remains in .mq-detail-collections / .mq-detail-storage.
    const buttons = Array.from(page.querySelectorAll('.mq-detail-collection-button'));
    assert.deepEqual(buttons.map(btn => btn.textContent.trim()), ['Details']);
    assert.equal(page.querySelectorAll('.mq-detail-storage .mq-detail-modal').length, 1);

    buttons[0].click();
    await f.flush();
    assert(f.Details.modal, 'clicking Details opens its modal dialog');
    assert(f.Details.modal.panel.id.endsWith('-details'));
    assert.equal(f.Details.modal.panel.querySelector('#castCollapsible'), null);
    assert.equal(f.Details.modal.panel.querySelector('#similarCollapsible'), null);
    assert(f.Details.modal.panel.querySelector('.itemDetailsGroup'));
    assert(f.Details.modal.panel.querySelector('.itemGenres'));
});

test('U-07 Details restores native secondary sections in exact original order on Music opt-out and Look off', async t => {
    const f = await runtime(t);
    const page = f.document.querySelector('#itemDetailPage');
    const secondary = page.querySelector('.detailPageSecondaryContainer');
    const originalChildren = Array.from(secondary.children);

    f.Details.prepare(page, { id: f.movies[0].Id });
    f.Details.apply(f.movies[0]);
    assert(page.querySelector('.mq-detail-inline'));

    // 1. Music opt-out restores inline sections back to secondary container in exact original order.
    f.Details.prepare(page, { id: 'album0' });
    f.Details.apply({ Id: 'album0', Type: 'MusicAlbum', Name: 'Album' });
    assert.equal(page.classList.contains('mq-detail-layout'), false);
    assert.equal(page.querySelector('.mq-detail-inline'), null);
    assert.equal(page.querySelector('.mq-detail-specs'), null);
    assert.deepEqual(Array.from(secondary.children), originalChildren);

    // 2. Sign-out / Look invalidation also restores exact secondary container order.
    f.Details.prepare(page, { id: f.movies[0].Id });
    f.Details.apply(f.movies[0]);
    assert(page.querySelector('.mq-detail-inline'));
    f.setUser(null);
    f.Details.syncLayout(page);
    assert.equal(page.querySelector('.mq-detail-inline'), null);
    assert.deepEqual(Array.from(secondary.children), originalChildren);
});

test('U-07 Preview Cast renders clickable Person links, preserves idless fallback, cycles Tab, and closes Cast + Preview without cancelling navigation', async t => {
    const people = [
        { Id: 'person-1', Name: 'Ada Lovelace', Role: 'Architect', PrimaryImageTag: 'p1', Type: 'Actor' },
        { Id: 'person-2', Name: 'Grace Hopper', Role: 'Admiral', Type: 'Actor' },
        { Name: 'Uncredited Extra', Role: 'Guest', Type: 'Actor' }
    ];
    const f = await runtime(t, {
        home: true,
        beforeRun(_window, _client, items) {
            items[0].People = people;
        }
    });

    const card = f.document.querySelector('.mqh-row .mqh-card[data-id="movie0"]:not(.mqh-card--library)');
    assert(card);
    f.Pop.open(card);
    await f.flush();

    const opener = f.Pop.node.querySelector('[title="Cast"]');
    assert(opener);
    opener.focus();
    opener.click();
    await f.flush();

    const dialog = f.document.querySelector('.mqh-cast');
    assert(dialog, 'Cast modal is open');
    const closeBtn = dialog.querySelector('button');
    assert(closeBtn);
    assert.equal(f.document.activeElement, closeBtn);

    const rows = Array.from(dialog.querySelectorAll('.mqh-cast-person'));
    assert.equal(rows.length, 3);
    const links = Array.from(dialog.querySelectorAll('.mqh-cast-link'));
    assert.equal(links.length, 2, 'only id-bearing actors render clickable .mqh-cast-link anchors');
    assert.equal(rows[2].querySelector('.mqh-cast-link'), null, 'idless actor falls back to non-link row');
    assert(rows[2].textContent.includes('Uncredited Extra'));

    assert.equal(links[0].tagName, 'A');
    assert(links[0].classList.contains('itemAction'));
    assert.equal(links[0].getAttribute('data-action'), 'link');
    assert.equal(links[0].getAttribute('data-type'), 'Person');
    assert.equal(links[0].getAttribute('data-id'), 'person-1');
    assert.equal(links[0].getAttribute('data-serverid'), 'server');
    assert.equal(links[0].getAttribute('data-isfolder'), 'false');
    assert.equal(links[0].getAttribute('href'), '#/details?id=person-1&serverId=server');

    // Tab cycles: closeBtn -> links[0] -> links[1] -> closeBtn, Shift+Tab reverses.
    const sendTab = shiftKey => dialog.dispatchEvent(new f.w.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
    sendTab(false);
    assert.equal(f.document.activeElement, links[0]);
    sendTab(false);
    assert.equal(f.document.activeElement, links[1]);
    sendTab(false);
    assert.equal(f.document.activeElement, closeBtn);
    sendTab(true);
    assert.equal(f.document.activeElement, links[1]);

    // Clicking a cast link keeps default navigation intact while closing Cast + Preview without refocusing opener.
    let sawClick = false;
    let defaultPrevented = null;
    f.document.addEventListener('click', event => {
        if (event.target === links[0] || links[0].contains(event.target)) {
            sawClick = true;
            defaultPrevented = event.defaultPrevented;
        }
    });
    links[0].dispatchEvent(new f.w.MouseEvent('click', { bubbles: true, cancelable: true }));
    await f.flush();

    assert.equal(sawClick, true);
    assert.equal(defaultPrevented, false, 'clicking cast link must not call preventDefault');
    assert.equal(f.document.querySelector('.mqh-cast'), null, 'Cast modal closes on link click');
    assert.equal(f.Pop.node, null, 'Preview closes on link click');
    assert.notEqual(f.document.activeElement, opener, 'Cast close after link click does not restore focus to closed Preview opener');
});

test('U-07 Preview Cast does not coerce non-string server or uid into link URLs or item reads', async t => {
    const uidObj = { bad: 'uid-object' };
    const serverObj = { bad: 'server-object' };
    let seenUid = null;
    const f = await runtime(t, {
        initialUser: uidObj,
        beforeRun(_window, client, items) {
            client.serverId = () => serverObj;
            items[0].People = [{ Id: 'person-1', Name: 'Ada Lovelace', Role: 'Architect', Type: 'Actor', ServerId: { bad: 'person-server' } }];
            const origGetItem = client.getItem;
            client.getItem = async (uid, id) => {
                seenUid = uid;
                return origGetItem.call(client, uid, id);
            };
        }
    });

    const host = f.el('div');
    f.document.body.append(host);
    f.Pop.root = host;
    const card = f.buildCard(f.movies[0], 'landscape');
    f.remember(f.movies[0]);
    host.append(card);
    f.Pop.open(card);
    await f.flush();
    assert(f.Pop.node, 'Preview opens with object uid/server scope');
    f.Pop.node.querySelector('[title="Cast"]').click();
    await f.flush();

    assert.equal(seenUid, uidObj, 'uid is passed through uncoerced');
    const link = f.document.querySelector('.mqh-cast-link');
    assert(link);
    assert.equal(link.getAttribute('href'), '#/details?id=person-1');
    assert.equal(link.getAttribute('data-serverid'), null);
    assert(!link.outerHTML.includes('[object Object]'));
});
