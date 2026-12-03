function withF13Socket(f) { f.client._webSocket={addEventListener(){},removeEventListener(){}};f.client.isWebSocketOpen=()=>true;f.client.subscribe=()=>()=>{};f.Visibility.watchClient();return f; }
// Node behavior tests; real browser layout checks live in tools/browser/.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {setup,Element,descendants}=require('../../tools/test_support.cjs');

test('R-7 compile the shared Details fixture once and keep each execution isolated', () => {
    const fixture = require('../../tools/source-fixture.cjs');
    const original = fixture.injectRuntimeExports;
    let compilations = 0;
    fixture.injectRuntimeExports = (...args) => {
        compilations++;
        return original(...args);
    };
    try {
        const first = setup();
        const second = setup();
        assert.notEqual(first.context, second.context);
        first.Items.set('first-fixture-only', { Id: 'first-fixture-only' });
        assert.equal(second.Items.get('first-fixture-only'), undefined);
        assert.equal(compilations, 1, 'unchanged fixture code is prepared only once');
    } finally {
        fixture.injectRuntimeExports = original;
    }
});

test('hover artwork opens details for the original movie/episode/show, independently of Play and menu', async () => {
    const f = setup();
    for (const type of ['Movie', 'Episode', 'Series']) {
        const preview = f.Pop.build({ Id: type, Type: type, Name: 'Example', ServerId: 'server' });
        const artLink = descendants(preview).find(n => n.classList.contains('mqh-pop-art'));
        const art = descendants(artLink).find(n => n.classList.contains('mqh-art'));
        assert.equal(art.closest('.itemAction'), artLink);
        assert.equal(artLink.tagName, 'a');
        assert.equal(artLink.getAttribute('href'), '#/details?id=' + type + '&serverId=server');
        assert.equal(artLink.getAttribute('data-action'), 'link');
        assert.equal(artLink.getAttribute('aria-label'), 'Open details for Example');
        await Promise.resolve();
        assert.equal(preview.getAttribute('data-id'), type);
        const actions = descendants(preview).filter(n => n.getAttribute('data-action') === 'menu' || n.classList.contains('mqh-icon--play'));
        assert.equal(actions.length, 2);
        assert(actions.every(n => !descendants(artLink).includes(n)));
    }
});

test('library preview uses the item poster, falling back safely while Home keeps its backdrop', () => {
    const f=withF13Socket(setup()), item={Id:'movie',Type:'Movie',Name:'Movie',ImageTags:{Primary:'poster',Thumb:'thumb'},BackdropImageTags:['backdrop']};
    const native=new Element('div');
    const artwork=node=>descendants(node).find(child=>child.tagName==='img'&&child.classList.contains('mqh-img')).getAttribute('src');
    assert.equal(artwork(f.Pop.build(item,native)),'Items/movie/Images/Primary');
    assert.equal(artwork(f.Pop.build(item)),'Items/movie/Images/Backdrop');
    assert.equal(artwork(f.Pop.build(item,null,true)),'Items/movie/Images/Primary');
    const noPoster={Id:'fallback',Type:'Movie',Name:'Fallback',BackdropImageTags:['backdrop']};
    assert.equal(artwork(f.Pop.build(noPoster,native)),'Items/fallback/Images/Backdrop');
    assert.equal(artwork(f.Pop.build(noPoster,null,true)),'Items/fallback/Images/Backdrop');
    const episode={Id:'episode',Type:'Episode',Name:'Episode',SeriesId:'series',SeriesPrimaryImageTag:'series-poster',ImageTags:{Primary:'episode-image'},UserData:{PlaybackPositionTicks:50},RunTimeTicks:100};
    assert.equal(artwork(f.Pop.build(episode,null,true)),'Items/series/Images/Primary');
    assert.equal(artwork(f.Pop.build({...episode,ImageTags:{}},null,true)),'Items/series/Images/Primary');
    assert.equal(artwork(f.Pop.build(episode,native)),'Items/episode/Images/Primary','native preview keeps its own poster selection');
    const resume=f.Pop.build(episode,null,true);
    const play=descendants(resume).find(node=>node.classList.contains('mqh-icon--play'));
    assert.equal(play.getAttribute('data-action'),'resume');
    assert.equal(play.getAttribute('aria-label'),'Resume Episode');
    const bar=resume.querySelector('.mqh-bar');
    assert(bar,'progress bar remains present');
    assert.equal(bar.children[0].style.width,'50.0%');
});

test('known video cards select their hero layout before a details request or image load', () => {
    const f = setup();
    f.Items.set('movie', { Id: 'movie', Type: 'Movie', BackdropImageTags: ['art'] });
    f.Details.prepare(f.page, { id: 'movie' });
    assert(f.page.classList.contains('mq-detail-hero'));
    assert(f.page.classList.contains('mq-detail-known'));
    assert.equal(f.calls(), 0);
});

test('direct/native details requests select layout before Jellyfin renders, without extra requests', async () => {
    const f = setup();
    const item = { Id: 'show', Type: 'Series', BackdropImageTags: ['art'] };
    f.setRequest(async (user, id) => { assert.equal(user, 'user'); assert.equal(id, 'show'); return item; });
    f.Details.prepare(f.page, { id: 'show' });
    const response = await f.client.getItem('user', 'show').then(value => {
        assert(f.page.classList.contains('mq-detail-hero'));
        return value;
    });
    assert.equal(response, item);
    assert.equal(f.calls(), 1);
});

test('episodes can use inherited backdrops, while music and titles without artwork retain their layouts', () => {
    const f = setup();
    for (const item of [
        { Id: 'episode', Type: 'Episode', ParentBackdropImageTags: ['parent'] },
        { Id: 'album', Type: 'MusicAlbum', BackdropImageTags: ['album-art'] },
        { Id: 'person', Type: 'Person', BackdropImageTags: ['person-art'] },
        { Id: 'noart', Type: 'Movie' }
    ]) {
        f.Details.prepare(f.page, { id: item.Id });
        f.Details.apply(item);
        assert.equal(f.page.classList.contains('mq-detail-hero'), item.Id === 'episode');
        assert(f.page.classList.contains('mq-detail-known'));
    }
});

test('a late response for the previous title cannot restyle the new details page', async () => {
    const f = setup();
    let finish;
    f.setRequest(() => new Promise(resolve => { finish = resolve; }));
    f.Details.prepare(f.page, { id: 'old' });
    const response = f.client.getItem('user', 'old');
    f.Details.prepare(f.page, { id: 'new' });
    finish({ Id: 'old', Type: 'Movie', BackdropImageTags: ['art'] });
    await response;
    assert.equal(f.page.classList.contains('mq-detail-known'), false);
});

test('an old account response cannot restyle the current account page', async () => {
    const f = setup();
    let finish;
    f.setRequest(() => new Promise(resolve => { finish = resolve; }));
    f.Details.prepare(f.page, { id: 'same-title' });
    const response = f.client.getItem('user', 'same-title');
    f.switchUser();
    f.Details.prepare(f.page, { id: 'same-title' });
    finish({ Id: 'same-title', Type: 'Movie', BackdropImageTags: ['art'] });
    await response;
    assert.equal(f.page.classList.contains('mq-detail-known'), false);
});

test('repeated preparation does not stack request wrappers and request failures still reject', async () => {
    const f = setup();
    f.Details.prepare(f.page, { id: 'movie' });
    const wrapped = f.client.getItem;
    f.Details.prepare(f.page, { id: 'movie' });
    assert.equal(f.client.getItem, wrapped);
    const error = new Error('network failure');
    f.setRequest(async () => { throw error; });
    await assert.rejects(f.client.getItem('user', 'movie'), value => value === error);
    assert.equal(f.calls(), 1);
});

function nativePage(page) {
    const add = (parent, tag, cls, id) => {
        const node = new Element(tag);
        if (cls) node.className = cls;
        if (id) node.setAttribute('id', id);
        parent.append(node);
        return node;
    };
    const logo = add(page, 'div', 'detailLogo');
    const wrapper = add(page, 'div', 'detailPageWrapperContainer');
    const primary = add(wrapper, 'div', 'detailPagePrimaryContainer');
    add(primary, 'div', 'detailImageContainer');
    const ribbon = add(primary, 'div', 'detailRibbon');
    add(ribbon, 'div', 'infoWrapper');
    const controls = add(ribbon, 'div', 'mainDetailButtons');
    const play = add(controls, 'button', 'btnPlay');
    play.nativeListener = () => 'playing';
    const primaryContent = add(primary, 'div', 'detailPagePrimaryContent');
    const section = add(primaryContent, 'div', 'detailSection');
    const tracks = add(section, 'form', 'trackSelections');
    const content = add(section, 'div', 'detailSectionContent');
    const overview = add(content, 'p', 'overview');
    const genres = add(content, 'p', 'itemGenres');
    const airTime = add(content, 'p', '', 'seriesAirTime');
    const tags = add(content, 'div', 'itemTags');
    const links = add(content, 'div', 'itemExternalLinks');
    const metadata = add(section, 'div', 'itemDetailsGroup');
    const next = add(section, 'div', 'nextUpSection');
    const nextItems = add(next, 'div', 'nextUpItems');
    const list = add(section, 'div', 'verticalSection hide', 'listChildrenCollapsible');
    const secondary = add(wrapper, 'div', 'detailPageSecondaryContainer');
    const seasons = add(secondary, 'div', 'verticalSection', 'childrenCollapsible');
    const cast = add(secondary, 'div', 'verticalSection', 'castCollapsible');
    const castItems = add(cast, 'div', 'itemsContainer', 'castContent');
    const person = add(castItems, 'div', 'card');
    const image = add(person, 'div', 'cardImageContainer');
    image.setAttribute('data-src', '/images/person');
    const similar = add(secondary, 'div', 'verticalSection', 'similarCollapsible');
    const similarItems = add(similar, 'div', 'itemsContainer similarContent');
    add(similarItems, 'div', 'card');
    return { logo, wrapper, primary, ribbon, play, content, overview, genres, airTime, tags, links, metadata, next, nextItems, list, secondary, seasons, cast, castItems, person, image, similar, tracks };
}

const shape = node => [node.tagName, node.attrs, node.children.map(child => child instanceof Element ? shape(child) : child.text)];
const tree = node => JSON.stringify(node.children.map(child => child instanceof Element ? shape(child) : child.text));

test('Details enhancement requires a confirmed theme scope for the current actor', () => {
    const f = setup();
    nativePage(f.page);
    f.Prefs.themeScope = null;
    f.Details.prepare(f.page, {id:'series'});
    const item = {Id:'series',Type:'Series',BackdropImageTags:['art']};
    f.Details.apply(item);
    assert.equal(f.Prefs.displayThemeOn(), false);
    assert(!f.page._mqDetailLayout);
    assert.equal(f.page.querySelector('.mq-detail-collections'), null);
    f.Prefs.themeScope = f.Prefs.loadedScope;
    f.Details.refreshTheme();
    assert(f.page._mqDetailLayout);
    f.switchUser();
    f.Details.syncLayout(f.page);
    assert.equal(f.Prefs.displayThemeOn(), false);
    assert(!f.page._mqDetailLayout);
    assert.equal(f.page.querySelector('.mq-detail-collections'), null);
});

test('video layout preserves native nodes/actions, promotes Next Up and seasons, and collapses secondary metadata', () => {
    const f = setup();
    const original = nativePage(f.page);
    f.Details.prepare(f.page, {id:'series'});
    f.Details.apply({Id:'series',Type:'Series',BackdropImageTags:['art']});
    assert.equal(original.next.parentNode.className, 'mq-detail-next');
    assert.equal(original.seasons.parentNode.className, 'mq-detail-episodes');
    const inline = original.seasons.parentNode.nextSibling;
    assert.equal(inline.className, 'mq-detail-inline');
    assert.equal(inline.nextSibling, original.secondary);
    assert.equal(original.cast.parentNode.className, 'mq-detail-inline-cast');
    assert.equal(original.similar.parentNode.className, 'mq-detail-inline-similar');
    assert.equal(original.overview.parentNode, original.content);
    assert.equal(original.metadata.parentNode.className, 'mq-detail-extra-body');
    assert.equal(original.tags.parentNode, original.metadata.parentNode);
    assert.equal(original.links.parentNode, original.metadata.parentNode);
    assert.equal(original.metadata.parentNode.parentNode.className, 'mq-detail-modal-body');
    const row = f.page.querySelector('.mq-detail-collections');
    assert.equal(row.parentNode, original.ribbon.parentNode);
    assert.equal(original.ribbon.nextSibling.className, 'mq-detail-specs');
    assert.equal(original.ribbon.nextSibling.hidden, true);
    assert.equal(original.ribbon.nextSibling.nextSibling, row);
    assert.deepEqual(row.children.map(n => n.textContent.replace(/\d/g, '')), ['Details']);
    assert.equal(f.page.querySelector('.btnPlay'), original.play);
    assert.equal(original.play.nativeListener(), 'playing');
    assert.equal(f.page.querySelector('.nextUpItems'), original.nextItems);
});

test('repeated render and theme opt-out restore the exact native DOM and preserve actions', () => {
    const f = setup();
    const original = nativePage(f.page);
    const before = tree(f.page);
    f.Details.prepare(f.page, {id:'series'});
    const item = {Id:'series',Type:'Series',BackdropImageTags:['art']};
    f.Details.apply(item);
    const arranged = tree(f.page);
    f.Details.apply(item);
    assert.equal(tree(f.page), arranged);
    f.Prefs.values = Object.assign(f.Prefs.blank(), {theme:'off'});
    f.Details.refreshTheme();
    assert.equal(tree(f.page), before);
    assert.equal(original.play.nativeListener(), 'playing');
    f.Prefs.values.theme = 'on';
    f.Details.refreshTheme();
    assert.equal(tree(f.page), arranged);
});

test('changing to music or TV mode leaves native sections in their original positions', () => {
    for (const mode of ['music', 'tv']) {
        const f = setup();
        const original = nativePage(f.page);
        f.Details.prepare(f.page, {id:'series'});
        f.Details.apply({Id:'series',Type:'Series',BackdropImageTags:['art']});
        if (mode === 'music') {
            f.Details.prepare(f.page, {id:'album'});
            f.Details.apply({Id:'album',Type:'MusicAlbum'});
        } else {
            f.document.documentElement.classList.add('layout-tv');
            f.Details.refreshTheme();
        }
        assert.equal(f.page.querySelector('.mq-detail-intro'), null);
        assert.equal(original.logo.parentNode, f.page);
        assert.equal(original.seasons.parentNode, original.secondary);
        assert.equal(original.next.parentNode.className, 'detailSection');
    }
});

function collectionPage() {
    const f = setup();
    // setup() omits application startup. Install the real shared observer that
    // startup creates; F-14 deliberately removed the old theme-gate observer.
    f.Customize.watch();
    const singletonObservers = f.observers.map(observer => ({observer, active: !!observer.active}));
    assert(singletonObservers.some(item => item.active), 'expected a live document-scoped observer before Details setup');
    const native = nativePage(f.page);
    f.Details.prepare(f.page, {id:'series'});
    f.Details.apply({Id:'series',Type:'Series',BackdropImageTags:['art']});
    const opener = f.page.querySelectorAll('.mq-detail-collection-button').find(n => n.getAttribute('aria-controls').endsWith('-details'));
    const entry = f.page._mqDetailLayout.collections[0];
    return { ...f, native, opener, detailsSection: entry.section, singletonObservers, open() { f.Details.openCollection(f.page, entry.section, opener); } };
}

test('Details opens as the same native section in a viewport overlay, keeping inline cast live and inert background', () => {
    const f = collectionPage();
    const parent = f.detailsSection.parentNode;
    assert.equal(f.native.cast.parentNode.className, 'mq-detail-inline-cast');
    assert.equal(f.native.image.getAttribute('data-src'), '/images/person');
    f.open();
    assert.equal(f.detailsSection.parentNode.className, 'mq-detail-modal-body');
    assert.equal(f.Details.modal.overlay.querySelector('#castContent'), null);
    // Native renderer queries stay page-local; real viewport bounds are browser proof.
    assert.equal(f.page.querySelector('#castContent'), f.native.castItems);
    assert.equal(f.Details.modal.overlay.inert, false);
    assert.equal(f.native.castItems.querySelector('.card'), f.native.person);
    assert.equal(f.native.wrapper.inert, true);
    assert.equal(f.document.documentElement.classList.contains('mq-detail-modal-open'), true);
    assert.equal(f.document.activeElement.getAttribute('aria-label'), 'Close Details');
    f.Details.modal.panel.querySelector('.mq-detail-modal-close').emit('click');
    assert.equal(f.Details.modal, null);
    assert.equal(f.detailsSection.parentNode, parent);
    assert.equal(f.page._mqDetailLayout.collections.find(e => e.section === f.detailsSection).panel.hidden, true);
    assert.equal(f.native.wrapper.inert, false);
    assert.equal(f.document.activeElement, f.opener);
});

test('outside clicks dismiss a modal, while dragging from its contents to the backdrop does not', () => {
    const f = collectionPage();
    f.open();
    const modal = f.Details.modal;
    const panel = modal.overlay.children[0];
    modal.overlay.emit('pointerdown', {target:panel});
    modal.overlay.emit('click');
    assert.equal(f.Details.modal, modal);
    modal.overlay.emit('pointerdown');
    modal.overlay.emit('click');
    assert.equal(f.Details.modal, null);
    assert.equal(f.document.documentElement.classList.contains('mq-detail-modal-open'), false);
});

test('T-PERF-4 losing the native Details layout releases the modal lock at the next mutation delivery', () => {
    for (const retire of [
        page => { page.remove(); page.isConnected = false; },
        page => page.classList.remove('mq-detail-layout')
    ]) {
        const f = collectionPage();
        const activeObservers = f.observers.filter(observer => observer.active);
        f.open();
        f.flushMutations();
        assert(f.Details.modal, 'mutations in a mounted Details layout keep its modal open');
        retire(f.page);
        f.flushMutations();
        assert(!f.Details.modal, 'a modal whose native layout retired must close');
        assert(!f.document.documentElement.classList.contains('mq-detail-modal-open'));
        assert.equal(f.native.wrapper.inert, false);
        const remaining = f.observers.filter(observer => observer.active);
        assert.equal(remaining.length, activeObservers.length);
        assert(remaining.every((observer, index) => observer === activeObservers[index]));
        assert.equal(f.document.listeners.get('keydown').size, 0);
        assert.equal(f.document.listeners.get('focusin').size, 0);
    }
});

for (const part of ['overlay', 'panel', 'section']) {
    test('M-6 a removed collection ' + part + ' releases a retained Details page', () => {
        const f = collectionPage();
        f.open();
        const modal = f.Details.modal, removed = modal[part], parent = removed.parentNode;
        assert.equal(f.native.wrapper.inert, true);
        removed.remove();
        assert(f.page.isConnected && f.page.classList.contains('mq-detail-layout'));
        f.flushMutations();
        assert(!f.Details.modal, 'the retained page cannot keep an invisible modal');
        assert.equal(f.native.wrapper.inert, false, 'the native Details controls become usable again');
        assert.equal(f.opener.getAttribute('aria-expanded'), 'false');
        assert.equal(f.document.listeners.get('keydown').size, 0);
        assert.equal(f.document.listeners.get('focusin').size, 0);

        f.open();
        assert(!f.Details.modal, 'a stale collection button cannot reopen the invisible modal');
        parent.append(removed);
        f.open();
        assert(f.Details.modal, 'the restored native collection can still open');
        f.Details.closeModal();
    });
}

test('M-6 an old collection observer cannot dismiss a replacement on the same Details page', () => {
    const f = collectionPage();
    f.open();
    const retired = f.observers.at(-1);
    const overlay = f.Details.modal.overlay;
    f.Details.prepare(f.page, {id: 'replacement'});
    f.Details.apply({Id: 'replacement', Type: 'Series', BackdropImageTags: ['art']});
    const opener = f.page.querySelectorAll('.mq-detail-collection-button').find(node => node.getAttribute('aria-controls').endsWith('-details'));
    assert(opener);
    const detailsSection = f.page.querySelector('.mq-detail-extra-body');
    f.Details.openCollection(f.page, detailsSection, opener);
    const current = f.Details.modal;
    assert(current && current.overlay !== overlay);
    assert(!retired.active);
    retired.fn([]);
    assert(f.Details.modal === current, 'the old observer cannot dismiss the current collection');
    f.Details.closeModal();
});

test('Escape yields to a native Jellyfin item menu, then dismisses our grid and restores focus', () => {
    const f = collectionPage();
    f.open();
    f.showNativeDialog(true);
    f.document.emit('keydown', {key:'Escape'});
    assert(f.Details.modal);
    f.showNativeDialog(false);
    f.document.emit('keydown', {key:'Escape'});
    assert.equal(f.Details.modal, null);
    assert.equal(f.document.activeElement, f.opener);
    assert.equal(f.document.listeners.get('keydown').size, 0);
    assert.equal(f.document.listeners.get('focusin').size, 0);
});

function activeDetailsObservers(f) {
    const initial = new Set(f.singletonObservers.map(item => item.observer));
    const component = f.observers.filter(observer => !initial.has(observer));
    assert(component.some(observer => observer.active), 'expected an active Details observer before cleanup');
    return component;
}
function assertDetailsObserversDisposed(f, beforeCleanup) {
    const initial = new Set(f.singletonObservers.map(item => item.observer));
    assert.deepEqual(f.observers.slice(0, f.singletonObservers.length), f.singletonObservers.map(item => item.observer));
    for (const {observer, active} of f.singletonObservers) assert.equal(!!observer.active, active, 'document singleton observer state changed');
    const component = f.observers.filter(observer => !initial.has(observer));
    assert(beforeCleanup.every(observer => component.includes(observer)), 'a Details observer disappeared from the registry');
    assert(component.every(observer => !observer.active), 'a Details observer remained active after cleanup');
}

test('a queued collection observer from a previous user restores the native page', () => {
    const f = collectionPage();
    const observers = activeDetailsObservers(f);
    const collectionObserver = observers.at(-1);
    f.switchUser();
    collectionObserver.fn([]);
    assert.equal(f.page._mqDetailActor, null);
    assert.equal(f.page.querySelector('.mq-detail-overlay'), null);
    assert.equal(f.native.cast.parentNode, f.native.secondary);
    assertDetailsObserversDisposed(f, observers);
});

test('theme opt-out during a modal restores sections, disconnects observers and unlocks the page', () => {
    const f = collectionPage();
    f.open();
    const componentObservers = activeDetailsObservers(f);
    f.Prefs.values = Object.assign(f.Prefs.blank(), {theme:'off'});
    f.Details.refreshTheme();
    assert.equal(f.Details.modal, null);
    assert.equal(f.native.cast.parentNode, f.native.secondary);
    assert.equal(f.native.similar.parentNode, f.native.secondary);
    assert.equal(f.native.wrapper.inert, false);
    assertDetailsObserversDisposed(f, componentObservers);
    assert.equal(f.document.documentElement.classList.contains('mq-detail-modal-open'), false);
    assert.equal(f.page.querySelector('.mq-detail-overlay'), null);
});

// proves: VF-0384
test('navigation closes an open collection and restores inline sections cleanly', () => {
    const f = collectionPage();
    f.open();
    assert(f.Details.modal);
    assert.equal(f.native.cast.parentNode.className, 'mq-detail-inline-cast');
    f.Details.prepare(f.page, {id:'new-title'});
    assert.equal(f.Details.modal, null);
    assert.equal(f.native.cast.parentNode, f.native.secondary);
    assert.equal(f.native.similar.parentNode, f.native.secondary);
    assert.equal(f.document.documentElement.classList.contains('mq-detail-modal-open'), false);
});

test('Details uses the same dismissible modal as card collections and restores focus', () => {
    const f = collectionPage();
    const button = f.page.querySelector('.mq-detail-collections').children[0];
    button.emit('click');
    assert(f.Details.modal.panel.classList.contains('mq-detail-modal--details'));
    assert.equal(f.native.metadata.parentNode.parentNode, f.Details.modal.panel.querySelector('.mq-detail-modal-body'));
    assert.equal(f.native.wrapper.inert, true);
    f.document.emit('keydown', {key:'Escape'});
    assert.equal(f.Details.modal, null);
    assert.equal(f.document.activeElement, button);
});

// proves: VF-0301
test('empty, whitespace, short, long and Unicode synopses display only complete text', () => {
    for (const text of ['', ' \n\t ', '短い物語 — café 🚀', Array(50).fill('word').join('\n\t ')]) {
        const f = collectionPage();
        f.native.overview.textContent = text;
        f.flushMutations();
        const box = f.page.querySelector('.mq-detail-synopsis');
        assert.equal(box.hidden, !text.trim());
        assert.equal(box.querySelector('button'), null);
        assert.equal(box.children[0].textContent, text.trim());
    }
});

test('a late or replaced native overview updates the complete inline synopsis', () => {
    const f = collectionPage();
    f.native.overview.remove();
    f.flushMutations();
    const box = f.page.querySelector('.mq-detail-synopsis');
    assert.equal(box.hidden, true);
    const replacement = f.document.createElement('div');
    replacement.className = 'overview';
    f.native.content.append(replacement);
    replacement.textContent = 'A replacement overview with complete details.';
    f.flushMutations();
    assert.equal(box.hidden, false);
    assert.equal(box.children[0].textContent, replacement.textContent);
    replacement.textContent = 'Updated replacement';
    f.flushMutations();
    assert.equal(box.children[0].textContent, 'Updated replacement');
});

// proves: VF-0302
test('synopsis content remains plain text and disabling the theme retains the original full overview', () => {
    const f = collectionPage();
    f.native.overview.textContent = '<img src=x onerror=alert(1)> ' + Array(80).fill('plot').join(' ');
    f.flushMutations();
    const full = f.page.querySelector('.mq-detail-synopsis-preview');
    assert.equal(full.children.length, 0);
    assert.equal(full.textContent, f.native.overview.textContent);
    const componentObservers = activeDetailsObservers(f);
    f.Prefs.values = Object.assign(f.Prefs.blank(), {theme:'off'});
    f.Details.refreshTheme();
    assert.equal(f.Details.modal, null);
    assert.equal(f.page.querySelector('.mq-detail-synopsis'), null);
    assert(f.native.overview.textContent.endsWith(Array(80).fill('plot').join(' ')));
    assertDetailsObserversDisposed(f, componentObservers);
});

test('formatted native descriptions keep paragraph and line-break boundaries in the full synopsis', () => {
    const f = setup();
    const text = value => ({nodeType:3,textContent:value});
    const node = {tagName:'DIV', childNodes:[
        {tagName:'P',childNodes:[text('First paragraph.')]},
        {tagName:'P',childNodes:[text('Second'),{tagName:'BR'},text('line.')]}
    ]};
    assert.equal(f.Details.synopsisText(node).trim(),'First paragraph.\nSecond\nline.');
});

async function settleActions() { for(let i=0;i<12;i++) await Promise.resolve(); }

test('hover Favorites and watched controls have independent icons, state and API actions', async () => {
    const f=withF13Socket(setup());
    const item={Id:'movie',Type:'Movie',Name:'Example',UserData:{IsFavorite:false,Played:false}};
    const pop=f.Pop.build(item);
    const favorite=descendants(pop).find(n=>n.getAttribute('aria-label')==='Favorites');
    const watched=descendants(pop).find(n=>n.classList.contains('mqh-watched'));
    assert.equal(favorite.getAttribute('title'),'Add to Favorites');
    assert.equal(watched.getAttribute('aria-label'),'Mark as watched');
    assert.equal(descendants(pop).filter(n=>n.getAttribute('data-action')==='menu').length,1);
    favorite.emit('click'); await settleActions();
    assert.equal(item.UserData.IsFavorite,true);
    assert.equal(item.UserData.Played,false);
    assert.equal(f.updates[0].method,'ajax');
    watched.emit('click'); await settleActions();
    assert.equal(item.UserData.Played,true);
    assert.equal(item.UserData.IsFavorite,true);
    assert.equal(watched.getAttribute('aria-label'),'Mark as unwatched');
    assert.equal(f.updates[1].method,'markPlayed');
    assert.deepEqual(f.updates[1].args.slice(0,2),['user','movie']);
    watched.emit('click'); await settleActions();
    assert.equal(item.UserData.Played,false);
    assert.equal(f.updates[2].method,'markUnplayed');
});

test('watched changes ignore repeated clicks while saving and roll back after a failed request', async () => {
    const f=withF13Socket(setup());
    let reject;
    f.setUpdateRequest(()=>new Promise((_,fail)=>{reject=fail;}));
    const item={Id:'movie',Type:'Movie',UserData:{Played:false,IsFavorite:true}};
    const watched=f.Pop.build(item).querySelector('.mqh-watched');
    watched.emit('click'); watched.emit('click');
    assert.equal(f.updates.length,1);
    assert.equal(watched.disabled,true);
    assert.equal(watched.getAttribute('aria-label'), 'Mark as unwatched'); assert.equal(watched.getAttribute('aria-pressed'), null);
    reject(new Error('offline')); await settleActions();
    assert.equal(watched.disabled,false);
    assert.equal(watched.getAttribute('aria-label'), 'Mark as watched'); assert.equal(watched.getAttribute('aria-pressed'), null);
    assert.equal(item.UserData.IsFavorite,true);
});

test('native library preparation adds one scoped artwork observer without API calls, layout reads or scheduled delay', () => {
    const f=setup(), page=new Element(); page.id='moviesPage'; page.className='libraryPage';
    const observerBaseline=f.observers.length;
    const container=new Element();container.className='itemsContainer';page.append(container);
    page.getBoundingClientRect=()=>{throw new Error('Library loading must not force layout');};
    let nativeCalls=0;
    f.LibraryHover.prepare(page);
    f.LibraryHover.prepare(page);
    container.getItemsHtml=function(items,extra){assert.equal(this,container);assert.equal(extra,'native');nativeCalls++;return '<p>list mode</p>';};
    const wrapped=container.getItemsHtml;
    assert.equal(wrapped.call(container,[], 'native'),'<p>list mode</p>');
    f.LibraryHover.prepare(page);
    assert.equal(container.getItemsHtml,wrapped);
    assert.equal(nativeCalls,1);
    assert.equal(f.calls(),0);
    assert.equal(f.observers.length,observerBaseline+1);
    container.getItemsHtml=null;
    assert.equal(container.getItemsHtml,null);
});

function libraryHtml(id='movie') {
    return '<div class="card portraitCard" data-id="'+id+'" data-type="Movie"><div class="cardBox"><div class="cardScalable"><div class="cardPadder cardPadder-portrait"></div><a class="cardImageContainer itemAction lazy" data-src="/Items/'+id+'/Images/Primary?tag=poster" data-blurhash="old-hash" href="#/details?id='+id+'" data-action="link"></a><div class="cardOverlayContainer"><button class="cardOverlayButton itemAction" data-action="menu">...</button></div></div><div class="cardText">Title</div></div></div>';
}

test('native movie library artwork uses posters before insertion without changing actions, IDs or list modes', () => {
    const f=setup();
    const item={Id:'movie',Type:'Movie',Name:'Movie',ImageTags:{Primary:'poster',Thumb:'thumb'}};
    const source=libraryHtml();
    const before=JSON.stringify(item);
    const result=f.LibraryHover.cardsHtml(source,[item]);
    assert(result.includes('data-src="Items/movie/Images/Primary"'));
    assert(result.includes('class="card portraitCard"'));
    assert(result.includes('cardPadder-portrait'));
    assert(!result.includes('data-blurhash'));
    assert(result.includes('data-action="menu"'));
    assert(result.includes('href="#/details?id=movie"'));
    assert.equal(JSON.stringify(item),before);
    assert.equal(f.calls(),0);
    assert.equal(f.LibraryHover.cardsHtml('<div>list</div>',[item]),'<div>list</div>');
    assert.equal(f.LibraryHover.cardsHtml(source,[{Id:'music',Type:'MusicAlbum'}]),source);
    assert.equal(f.LibraryHover.cardsHtml(source,[item,{Id:'person',Type:'Person'}]),source);
    const fallback=f.LibraryHover.cardsHtml(source,[{Id:'movie',Type:'Movie',ImageTags:{Primary:'poster'}}]);
    assert(fallback.includes('mqh-library-poster-fallback'));
});

test('mixed native video grids use portrait classes and each item’s primary image', () => {
    const f=setup(), types=['Movie','Series','Season','Episode','Video','Trailer','MusicVideo'];
    const items=types.map((Type,i)=>({Id:'mixed'+i,Type,ImageTags:{Primary:'poster',Thumb:'thumb'}}));
    const source=items.map(item=>libraryHtml(item.Id).replace('data-type="Movie"','data-type="'+item.Type+'"').replace('portraitCard','backdropCard').replace('cardPadder-portrait','cardPadder-backdrop')).join('');
    const result=f.LibraryHover.cardsHtml(source,items);
    assert.equal((result.match(/class="card portraitCard"/g)||[]).length,items.length);
    assert.equal((result.match(/cardPadder-portrait/g)||[]).length,items.length);
    for(const item of items) assert(result.includes('data-src="Items/'+item.Id+'/Images/Primary"'));
    assert(!result.includes('backdropCard'));
    const list='<div class="listItem" data-id="mixed0">List row</div>';
    assert.equal(f.LibraryHover.cardsHtml(list,items),list);
});

test('larger native library cards request larger poster artwork', () => {
    const f=setup(), widths=[];
    f.client.getUrl=(path,params)=>{widths.push(params.maxWidth);return path;};
    const item={Id:'movie',Type:'Movie',ImageTags:{Primary:'poster'}};
    for(const size of ['small','medium','large','x-large']) {
        f.Prefs.values.cardSizes={library:size};f.LibraryHover.cardsHtml(libraryHtml(),[item]);
    }
    assert.deepEqual(widths,[400,400,500,620]);
});

test('card-render mutation batches do not rescan the header or schedule extra animation frames', () => {
    const f=setup(), header=new Element();
    f.context.Element=Element;
    header.className='MuiAppBar-root';
    header.closest=selector=>selector.includes('.MuiAppBar-root')?header:null;
    f.document.querySelectorAll=selector=>selector.split(',').some(part=>part.trim()==='.MuiAppBar-root')?[header]:[];
    let ensures=0;
    f.Customize.ensureButton=()=>ensures++;
    f.Customize.watch();
    const observer=f.observers.at(-1);
    for(let i=0;i<100;i++) observer.fn([{target:{closest:()=>true},addedNodes:[],removedNodes:[]}]);
    assert.equal(ensures,1);
    assert.equal(f.frames.length,0);
    observer.fn([{target:f.page,addedNodes:[],removedNodes:[]}]);
    assert.equal(f.frames.length,0,'unrelated child changes do not schedule a header scan');
    observer.fn([{target:header,addedNodes:[],removedNodes:[]}]);
    observer.fn([{target:header,addedNodes:[],removedNodes:[]}]);
    assert.equal(f.frames.length,1);
    f.frames[0]();assert.equal(ensures,2);
});

test('library rendering hooks can be installed before a hidden page is shown and keep native failures intact', () => {
    const f=setup(), page=new Element();page.id='moviesPage';page.className='libraryPage hide';
    const container=new Element();container.className='itemsContainer';page.append(container);
    f.LibraryHover.prepare(page);
    container.getItemsHtml=()=>libraryHtml();
    assert(container.getItemsHtml([{Id:'movie',Type:'Movie',BackdropImageTags:['art']}]).includes('/Images/Backdrop'));
    const error=new Error('native renderer');container.getItemsHtml=()=>{throw error;};
    assert.throws(()=>container.getItemsHtml([]),value=>value===error);
    f.Prefs.values=Object.assign(f.Prefs.blank(),{theme:'off'});
    container.getItemsHtml=()=>libraryHtml();
    assert.equal(container.getItemsHtml([{Id:'movie',Type:'Movie',BackdropImageTags:['art']}]),libraryHtml());
});

test('watched API responses cannot overwrite Favorites saved by another control', async () => {
    const f=withF13Socket(setup());f.setUpdateRequest(async()=>({Played:true,IsFavorite:false}));
    const item={Id:'movie',Type:'Movie',UserData:{Played:false,IsFavorite:true}};
    f.Pop.build(item).querySelector('.mqh-watched').emit('click');await settleActions();
    assert.equal(item.UserData.Played,true);
    assert.equal(item.UserData.IsFavorite,true);
});

test('library image URLs are safely quoted without replacement-string interpolation', () => {
    const f=setup();f.client.getUrl=()=>'/images/$&?x="quoted"&y=<tag>';
    const result=f.LibraryHover.cardsHtml(libraryHtml(),[{Id:'movie',Type:'Movie',BackdropImageTags:['art']}]);
    assert(result.includes('data-src="/images/$&amp;?x=&quot;quoted&quot;&amp;y=&lt;tag&gt;"'));
    assert(!result.includes('data-src="/Items/'));
});

test('theme opt-out restores native artwork without refetching lists or eagerly loading deferred images', () => {
    const f=setup();
    const loaded=new Element(), deferred=new Element();
    for(const image of [loaded,deferred]) {
        image.setAttribute('data-mqh-native-src','/poster');image.setAttribute('data-mqh-landscape-src','/thumb');image.setAttribute('data-src','/thumb');
    }
    loaded.style.backgroundImage='url("/thumb")';
    f.LibraryHover.syncArtwork({querySelectorAll:()=>[loaded,deferred]},false);
    assert.equal(loaded.style.backgroundImage,'url("/poster")');
    assert.equal(deferred.style.backgroundImage,undefined);
    assert.equal(deferred.getAttribute('data-src'),'/poster');
    f.LibraryHover.syncArtwork({querySelectorAll:()=>[loaded,deferred]},true);
    assert.equal(loaded.style.backgroundImage,'url("/thumb")');
    assert.equal(f.calls(),0);
});

test('native library rerenders close an obsolete preview without adding another list request', () => {
    const f=setup(), page=new Element();page.id='moviesPage';page.className='libraryPage';
    const container=new Element();container.className='itemsContainer';page.append(container);
    const card=new Element();container.append(card);
    f.LibraryHover.prepare(page);
    container.getItemsHtml=()=>'<div>new page</div>';
    f.Pop.root=page;f.Pop.card=card;f.Pop.node=new Element();
    container.getItemsHtml([]);
    assert.equal(f.Pop.node,null);
    assert.equal(f.calls(),0);
});

async function nativeActionFixture(t,type='Movie',readItem=async item=>item) {
    const f=await require('../../tools/dom_runtime.cjs').runtime(t);
    f.w.location.hash='#/movies?topParentId=movies&mqClassic=1';
    const page=f.document.createElement('div');page.className='page libraryPage';page.id='moviesPage';
    const container=f.document.createElement('div');container.className='itemsContainer';container.setAttribute('is','emby-itemscontainer');page.append(container);
    const card=f.document.createElement('div');card.className='card';card.setAttribute('data-id','title');card.setAttribute('data-serverid','server');container.append(card);
    card.setAttribute('data-playlistid','playlist');card.setAttribute('data-context','movies');
    const image=f.document.createElement('a');image.className='cardImageContainer';image.setAttribute('href','#/details?id=title&serverId=server');card.append(image);
    const item={Id:'title',Type:type,Name:'Title',ServerId:'server',MediaType:'Video',IsFolder:type==='Series'};
    f.client.getItem=()=>readItem(item);
    f.client.getCurrentUser=async()=>({Id:'user',Policy:{IsAdministrator:false,EnableCollectionManagement:true}});
    const routes=[],menus=[],sheets=[],plays=[];
    const services={
        ItemAction:new Proxy({}, {get:(_,name)=>String(name).toLowerCase()}),
        ServerConnections:{getApi:()=>({}),getApiClient:server=>{assert.equal(server,'server');return f.client;}},
        getPlaylistApi:()=>({getPlaylistUser:async()=>({data:{CanEdit:true}})}),
        appRouter:{showItem:(item,options)=>routes.push({item,options})},
        userSettings:{getSortValuesLegacy:()=>({sortBy:'SortName',sortOrder:'Ascending'})},
        playbackManager:{canPlay:()=>true,canQueue:()=>true,getCurrentPlayer:()=>null,play:options=>plays.push(options)},
        globalize:{translate:name=>name},browser:{tv:false},appHost:{supports:()=>false},
        BaseItemKind:new Proxy({}, {get:(_,key)=>key}),CollectionType:{Livetv:'livetv'},
        LocationType:{},RecordingStatus:{},MediaType:{},AppFeature:{},
        actionsheet:{show:options=>{sheets.push(options);return new Promise(()=>{});}},
        loadNativeModule:async name=>{assert.equal(name,'./itemContextMenu');return {show:options=>{menus.push(options);return nativeMenu.show(options);}};}
    };
    f.w.eval(require('../../tools/native_dispatch.cjs').browserBundle());
    const nativeMenu=f.w.VelvetfinNativeTest.createMenu({...services,itemHelper:f.w.VelvetfinNativeTest.createItemHelper(services)}),native=f.w.VelvetfinNativeTest.create(services);
    container.addEventListener('click',native.onClick);
    f.document.body.append(page);f.LibraryHover.prepare(page);f.Pop.attach(page);
    const preview=f.Pop.show(card,item,true);
    t.after(()=>{f.Pop.cancel();f.Pop.close(true);});
    function click(target) {
        const event=new f.w.MouseEvent('click',{bubbles:true,cancelable:true});target.dispatchEvent(event);
        return event;
    }
    return {...f,preview,container,card,item,routes,menus,sheets,plays,click};
}

test('real Jellyfin dispatcher opens movie/show details from hover artwork while the redundant action-bar info icon is absent', async t=>{
    for(const type of ['Movie','Series','Episode']) {
        const f=await nativeActionFixture(t,type);
        assert.equal(f.preview.parentNode===f.container,true,'Preview must bubble to the existing native handler');
        const links=[...f.preview.querySelectorAll('a[data-action=link]')];
        assert.equal(links.length,1);
        assert.equal(f.preview.querySelector('.mqh-pop-actions a[data-action=link]'),null);
        for(const link of links) {
            const event=f.click(link.children[0]);
            assert.equal(event.defaultPrevented,true);
            assert.equal(f.routes.at(-1).item.Id,'title');
            assert.equal(f.routes.at(-1).item.Type,type);
            assert.equal(f.routes.at(-1).item.ServerId,'server');
            assert.equal(f.routes.at(-1).options.context,'movies');
        }
    }
});

test('M-4 the Details links stop navigating when their preview starts closing', async t => {
    const f = await nativeActionFixture(t);
    const links = [...f.preview.querySelectorAll('a[data-action="link"]')];
    assert.equal(links.length, 1);
    assert.equal(f.preview.querySelector('.mqh-pop-actions a[data-action="link"]'), null);
    f.Pop.close();
    assert(f.preview.isConnected && f.preview.classList.contains('is-leaving'));

    for (const link of links) f.click(link.firstElementChild);
    await settleActions();
    assert.equal(f.routes.length, 0, 'retired artwork link cannot delegate navigation');
    for (const link of links) assert.equal(link.getAttribute('href'), null, 'retirement disables default link navigation');

    const current = f.Pop.show(f.card, f.item, true);
    const details = current.querySelector('.mqh-pop-art[data-action="link"]');
    assert(details.getAttribute('href'));
    f.click(details.firstElementChild);
    assert.equal(f.routes.at(-1).item.Id, f.item.Id);
});

test('M-4 an item-state update does not repaint the preview that is already closing', async t => {
    const f = await nativeActionFixture(t);
    const readControls = preview => ({
        favorite: preview.querySelector('.mqh-pop-actions [aria-label="Favorites"]').getAttribute('aria-pressed'),
        watched: preview.querySelector('.mqh-watched').getAttribute('aria-label')
    });
    f.UserState.set(f.item, { IsFavorite: false, Played: false });
    f.UserState.flushPaint();
    const before = { favorite: 'false', watched: 'Mark as watched' };
    assert.deepEqual(readControls(f.preview), before);

    f.Pop.close();
    assert(f.preview.isConnected && f.preview.classList.contains('is-leaving'));
    const current = f.Pop.show(f.card, f.item, true);
    assert(current && current !== f.preview && f.preview.isConnected);
    f.UserState.set(f.item, { IsFavorite: true, Played: true });
    f.UserState.flushPaint();

    assert.deepEqual(readControls(current), { favorite: 'true', watched: 'Mark as unwatched' });
    assert.deepEqual(readControls(f.preview), before, 'retired controls should keep their exit state');
});

test('M-4 closing a preview releases its Favorite and Watched waits for a shared read', async t => {
    let finishRead, requests = 0;
    const pending = new Promise(resolve => { finishRead = resolve; });
    const f = await nativeActionFixture(t, 'Movie', item => {
        requests++;
        return pending.then(UserData => ({ ...item, UserData }));
    });
    const controls = preview => ({
        favorite: preview.querySelector('.mqh-pop-actions [aria-label="Refresh My List status"]'),
        watched: preview.querySelector('.mqh-watched')
    });
    const retired = controls(f.preview);
    assert.equal(retired.favorite.getAttribute('aria-pressed'), null);
    assert.equal(retired.watched.getAttribute('aria-label'), 'Refresh watched status');

    f.Pop.close();
    assert(f.preview.isConnected && f.preview.classList.contains('is-leaving'));
    const live = controls(f.Pop.show(f.card, f.item, true));
    let retiredAccesses = 0;
    for (const button of Object.values(retired)) {
        Object.defineProperty(button, 'isConnected', { get() { retiredAccesses++; return true; } });
    }

    finishRead({ IsFavorite: true, Played: true });
    await f.flush();

    assert.equal(requests, 1, 'the live replacement should share the in-flight Jellyfin read');
    assert.equal(live.favorite.getAttribute('aria-pressed'), 'true');
    assert.equal(live.watched.getAttribute('aria-label'), 'Mark as unwatched');
    assert.equal(retiredAccesses, 0, 'the completed read should not visit either retired control');
});

test('real Jellyfin menu pipeline receives the hovered item, playlist context and clicked anchor', async t=>{
    const f=await nativeActionFixture(t);
    const button=f.preview.querySelector('[data-action=menu]');
    f.click(button.children[0]);await settleActions();
    assert.equal(f.menus.length,1);
    assert.equal(f.menus[0].item,f.item);
    assert.equal(f.menus[0].positionTo,button);
    assert.equal(f.menus[0].playlistId,'playlist');
    assert.equal(f.menus[0].canEditPlaylist,true);
    assert.equal(f.menus[0].play,true);
    assert.equal(f.sheets.length,1);
    assert(f.sheets[0].items.some(command=>command.id==='addtoplaylist'));
});

test('M-4 a leaving preview cannot open or hold a native action sheet', async t => {
    const f = await nativeActionFixture(t);
    const retired = f.preview.querySelector('[data-action="menu"]');
    f.Pop.close();
    assert(f.preview.isConnected && f.preview.classList.contains('is-leaving'));

    const current = f.Pop.show(f.card, f.item, true);
    assert(current?.isConnected);
    f.click(retired.firstElementChild);
    await settleActions();
    assert.deepEqual({ menus: f.menus.length, held: !!f.Pop.menu }, { menus: 0, held: false },
        'the old button cannot delegate an action or hold the current preview');

    const obsolete = f.Pop.build(f.item, f.card, false, f.preview._mqContentLifetime.signal);
    f.container.append(obsolete);
    f.click(obsolete.querySelector('[data-action="menu"]').firstElementChild);
    await settleActions();
    assert.equal(f.menus.length, 0, 'a late build cannot register a native action on a retired preview');
    obsolete.remove();

    const active = current.querySelector('[data-action="menu"]');
    f.click(active.firstElementChild);
    await settleActions();
    assert.equal(f.menus.length, 1);
    assert.equal(f.menus[0].positionTo, active);
    assert.equal(f.Pop.menu.node, current);
});

test('M-4 a leaving preview cannot start native playback', async t => {
    const f = await nativeActionFixture(t);
    const position = 300000000;
    f.UserState.set(f.item, { PlaybackPositionTicks: position });
    const retired = f.preview.querySelector('.mqh-icon--play');
    retired._mqPaint();
    assert(retired.classList.contains('itemAction'));

    f.Pop.close();
    assert(f.preview.isConnected && f.preview.classList.contains('is-leaving'));
    retired._mqPaint();
    f.click(retired.firstElementChild);
    await settleActions();
    assert.equal(f.plays.length, 0, 'a retired control cannot start playback during the exit transition');

    const obsolete = f.Pop.build(f.item, f.card, false, f.preview._mqContentLifetime.signal);
    f.container.append(obsolete);
    f.click(obsolete.querySelector('.mqh-icon--play').firstElementChild);
    await settleActions();
    assert.equal(f.plays.length, 0, 'a late build cannot delegate playback for a retired preview');
    obsolete.remove();

    const current = f.Pop.show(f.card, f.item, true);
    f.click(current.querySelector('.mqh-icon--play').firstElementChild);
    await settleActions();
    assert.equal(f.plays.length, 1);
    assert.equal(f.plays[0].ids[0], f.item.Id);
    assert.equal(f.plays[0].startPositionTicks, position);
});

test('a contained library page offsets the fixed preview origin', async t => {
    const f=await nativeActionFixture(t),page=f.preview.closest('.libraryPage');
    page.style.contain='layout style size';page.getBoundingClientRect=()=>({left:10,top:-500,width:1000,height:1400,right:1010,bottom:900});
    Object.defineProperties(page,{clientLeft:{value:2},clientTop:{value:1},scrollTop:{value:100,writable:true}});
    const origin=f.Pop.fixedOrigin(f.container);assert.equal(origin.left,12);assert.equal(origin.top,-599);
});

function portraitPreviewFixture(t, viewportWidth=1200) {
    const f=setup(), root=f.page;
    f.window.innerWidth=viewportWidth;
    root.getBoundingClientRect=()=>({left:0,top:0,width:viewportWidth,height:900,right:viewportWidth,bottom:900});
    f.Pop.root=root;
    const build=f.Pop.build;
    f.Pop.build=function (...args) {
        const node=build.apply(this,args);
        node.style.getPropertyValue=function (name) { return this[name] || ''; };
        return node;
    };
    function cardAt(left) {
        const card=new Element(), art=new Element();
        card.className='mqh-card'; art.className='mqh-art';
        card.closest=selector=>selector==='.mqh-row--poster, .mqh-grid--poster' ? card : null;
        art.getBoundingClientRect=()=>({left,top:160,width:160,height:240,right:left+160,bottom:400});
        root.append(card); card.append(art);
        return {card,art};
    }
    const item={Id:'film',Type:'Movie',Name:'Film',ImageTags:{Primary:'poster'}};
    t.after(()=>{f.Pop.cancel();f.Pop.close(true);});
    return {f,cardAt,item};
}

test('portrait previews use library-sized artwork and clamp at either viewport edge', t=>{
    const {f,cardAt,item}=portraitPreviewFixture(t);
    const first=cardAt(40), last=cardAt(1000);
    const firstNode=f.Pop.show(first.card,item,false);
    assert(firstNode.classList.contains('mqh-pop--portrait'));
    assert.equal(firstNode.style['--pop-w'],'280px');
    assert.equal(firstNode.style.left,'12px');
    assert(first.art.classList.contains('mqh-preview-source'));
    const lastNode=f.Pop.show(last.card,item,false);
    assert(!first.art.classList.contains('mqh-preview-source'));
    assert.equal(lastNode.style.left,'908px');
    assert.equal(lastNode.style['--pop-w'],'280px');
    assert.equal(lastNode.style.top,'70px','portrait artwork uses the same centered 3:2 height as library');
});

test('narrow viewport constrains the portrait preview width', t=>{
    const {f,cardAt,item}=portraitPreviewFixture(t,280);
    const source=cardAt(40), node=f.Pop.show(source.card,item,false);
    assert.equal(node.style['--pop-w'],'264px');
    assert.equal(node.style.left,'8px');
    assert.equal(node.style.maxHeight,'884px');
});

test('a leaving portrait preview restores its own source without revealing a replacement', async t=>{
    const {f,cardAt,item}=portraitPreviewFixture(t);
    const first=cardAt(40), second=cardAt(1000);
    f.Pop.show(first.card,item,false);
    f.Pop.close();
    f.Pop.show(second.card,item,false);
    await new Promise(resolve=>setTimeout(resolve,200));
    assert(!first.art.classList.contains('mqh-preview-source'),'old source is restored even while another preview is open');
    assert(second.art.classList.contains('mqh-preview-source'),'replacement source stays hidden');
    f.Pop.close();
    f.Pop.show(second.card,item,false);
    await new Promise(resolve=>setTimeout(resolve,200));
    assert(second.art.classList.contains('mqh-preview-source'),'old exit cannot reveal the same reopened source');
    f.Pop.close(true);
    assert(!second.art.classList.contains('mqh-preview-source'));
});

function guestCastSection(container, count = 3, before = null) {
    const guest = new Element('div');
    guest.className = 'verticalSection detailVerticalSection';
    guest.setAttribute('id', 'guestCastCollapsible');
    const title = new Element('h2');
    title.className = 'sectionTitle';
    title.setAttribute('id', 'guestCastHeader');
    title.textContent = 'Guest Stars';
    const content = new Element('div');
    content.className = 'itemsContainer';
    content.setAttribute('id', 'guestCastContent');
    const images = [];
    for (let index = 0; index < count; index++) {
        const card = new Element('div');
        card.className = 'card';
        const image = new Element('div');
        image.className = 'cardImageContainer';
        image.setAttribute('data-src', `/images/guest-${index}`);
        card.append(image);
        content.append(card);
        images.push(image);
    }
    guest.append(title, content);
    if (before) container.insertBefore(guest, before);
    else container.append(guest);
    return { guest, title, content, images };
}

test('F-05 Cast & Crew combines #castCollapsible and #guestCastCollapsible inline with native media attrs and exact restore', () => {
    const f = setup();
    const native = nativePage(f.page);
    const secondCast = new Element('div');
    secondCast.className = 'card';
    native.castItems.append(secondCast);
    const guest = guestCastSection(native.secondary, 3, native.similar);
    const before = tree(f.page);

    f.Details.prepare(f.page, { id: 'episode' });
    f.Details.apply({ Id: 'episode', Type: 'Episode', BackdropImageTags: ['art'] });

    const buttons = f.page.querySelectorAll('.mq-detail-collection-button');
    assert.deepEqual(buttons.map(node => node.textContent.replace(/\d/g, '')), ['Details']);
    assert.equal(native.cast.parentNode.className, 'mq-detail-inline-cast');
    assert.equal(guest.guest.parentNode, native.cast.parentNode);
    assert.equal(native.similar.parentNode.className, 'mq-detail-inline-similar');
    assert.equal(f.page.querySelector('.mq-detail-inline').hidden, false);
    assert.equal(native.image.getAttribute('data-src'), '/images/person');
    guest.images.forEach((image, index) => {
        assert.equal(image.getAttribute('data-src'), `/images/guest-${index}`);
    });

    f.Prefs.values = Object.assign(f.Prefs.blank(), { theme: 'off' });
    f.Details.refreshTheme();
    assert.equal(tree(f.page), before, 'restoring native theme puts #castCollapsible and #guestCastCollapsible back in exact order');
});

test('F-05 inline cast keeps guest section visible when #castCollapsible hides and restores cleanly', () => {
    const f = setup();
    const native = nativePage(f.page);
    const guest = guestCastSection(native.secondary, 3, native.similar);
    f.Details.prepare(f.page, { id: 'episode' });
    f.Details.apply({ Id: 'episode', Type: 'Episode', BackdropImageTags: ['art'] });

    assert.equal(native.cast.parentNode.className, 'mq-detail-inline-cast');
    assert.equal(guest.guest.parentNode.className, 'mq-detail-inline-cast');
    native.cast.classList.add('hide');
    f.flushMutations();
    assert.equal(guest.guest.classList.contains('hide'), false);
    assert.equal(guest.images[0].getAttribute('data-src'), '/images/guest-0');

    guest.guest.classList.add('hide');
    f.flushMutations();
    assert.equal(guest.guest.parentNode.className, 'mq-detail-inline-cast');
    assert.equal(native.cast.parentNode.className, 'mq-detail-inline-cast');
});

test('F-05 inline cast mounts #guestCastCollapsible when #castCollapsible is absent from native DOM', () => {
    const f = setup();
    const native = nativePage(f.page);
    native.cast.remove();
    const guest = guestCastSection(native.secondary, 2, native.similar);
    const before = tree(f.page);

    f.Details.prepare(f.page, { id: 'episode' });
    f.Details.apply({ Id: 'episode', Type: 'Episode', BackdropImageTags: ['art'] });

    assert.equal(guest.guest.parentNode.className, 'mq-detail-inline-cast');
    assert.equal(guest.images[1].getAttribute('data-src'), '/images/guest-1');

    f.Prefs.values = Object.assign(f.Prefs.blank(), { theme: 'off' });
    f.Details.refreshTheme();
    assert.equal(tree(f.page), before);
});

test('F-15 Details inline migration removes stale modal count badges while keeping accessible Details control', () => {
    const f = setup();
    const native = nativePage(f.page);
    guestCastSection(native.secondary, 3, native.similar);
    f.Details.prepare(f.page, { id: 'episode' });
    f.Details.apply({ Id: 'episode', Type: 'Episode', BackdropImageTags: ['art'] });

    const buttons = f.page.querySelectorAll('.mq-detail-collection-button');
    assert.equal(buttons.length, 1);
    assert.equal(buttons[0].getAttribute('aria-controls').endsWith('-details'), true);
    assert.equal(buttons[0].querySelector('.mq-detail-collection-count'), null);
});
