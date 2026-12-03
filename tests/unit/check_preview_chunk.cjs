'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const v8 = require('node:v8');
const fs = require('node:fs');
const { implForWrapper } = require('../../tools/test-deps/node_modules/jsdom/lib/jsdom/living/generated/utils.js');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath, structureSource } = require('../../tools/test_assets.cjs');
const { collect, instrument } = require('../../tools/instrument.cjs');

function instrumentedChunk() {
    const file = assetPath('preview.js', __filename);
    return instrument(fs.readFileSync(file, 'utf8'), file);
}

function capturePreviewScripts(f) {
    const addedScripts = [];
    const appendHead = f.document.head.appendChild.bind(f.document.head);
    f.document.head.appendChild = node => {
        if (node?.tagName === 'SCRIPT' && String(node.getAttribute('src') || '').includes('preview.js')) addedScripts.push(node);
        return appendHead(node);
    };
    const append = f.document.head.append.bind(f.document.head);
    f.document.head.append = (...nodes) => {
        for (const node of nodes) {
            if (node?.tagName === 'SCRIPT' && String(node.getAttribute('src') || '').includes('preview.js')) addedScripts.push(node);
        }
        return append(...nodes);
    };
    return addedScripts;
}

function pointerEvent(w, type, init = {}) {
    const event = new w.Event(type, { bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries(init)) {
        Object.defineProperty(event, key, { value, configurable: true, enumerable: true, writable: true });
    }
    return event;
}

test('T-PERF-1 velvetfin.js excludes Preview controller and Cast modules', () => {
    const mainSource = structureSource('velvetfin.js');
    for (const symbol of [
        'function createPreviewController', 'function createPreviewCast', 'function createPreviewContent',
        'function createPreviewOpening', 'function createPreviewLifecycle', 'function createPreviewSurfaceBindings',
        'function createPreviewHolds', 'function positionPreview', 'function createPreviewChunk'
    ]) {
        assert(!mainSource.includes(symbol), `main bundle must not embed ${symbol}`);
    }
    const chunkSource = structureSource('preview.js');
    assert(chunkSource.includes('createPreviewChunk'), 'preview.js must own createPreviewChunk');
    assert(chunkSource.includes('createPreviewController'), 'preview.js must own createPreviewController');
    assert(chunkSource.includes('createPreviewCast'), 'preview.js must own createPreviewCast');
});

test('T-PERF-1 Pop stays lazy on cold Home, tracks input/hover cleanup, retries errors, and replays hover', async t => {
    const chunkCode = instrumentedChunk();
    const f = await runtime(t, {
        home: true,
        autoIntersect: false,
        preloadChunks: false,
        beforeRun(w) {
            const mainTag = w.document.createElement('script');
            mainTag.setAttribute('src', 'https://jellyfin.test/web/velvetfin/velvetfin.js?v=test123');
            w.document.head.append(mainTag);
        }
    });
    const addedScripts = capturePreviewScripts(f);
    const rejections = [];
    const onUnhandled = reason => { rejections.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.removeListener('unhandledRejection', onUnhandled));

    assert.equal(addedScripts.length, 0, 'cold Home startup must not request preview.js');
    assert.equal(f.Pop.card, null);
    assert.equal(f.Pop.menu, null);
    assert.equal(f.Pop.node, null);
    assert.equal(f.Pop.pointer, null);
    assert.equal(f.Pop.touchActivate(new f.w.MouseEvent('click')), false);
    f.Pop.close(true);
    f.Pop.cancel();
    f.Pop.detach(null);

    const card = f.el('div', { class: 'mqh-card', 'data-id': 'movie0', 'data-type': 'Movie' });
    const art = f.el('a', { class: 'mqh-hit itemAction', href: '#/details?id=movie0' },
        f.el('div', { class: 'mqh-art' }));
    const label = f.el('div', { class: 'mqh-meta-line' }, f.el('span', { text: 'Movie 0' }));
    const libCard = f.el('div', { class: 'mqh-card mqh-card--library', 'data-id': 'lib1' });
    card.append(art, label);
    f.Home.root.append(card, libCard);
    f.remember(f.movies[0]);
    f.Pop.attach(f.Home.root);
    assert.equal(addedScripts.length, 0, 'Pop.attach must not eagerly fetch preview.js');

    // Input detection works pre-mount without loading preview.js.
    art.dispatchEvent(pointerEvent(f.w, 'pointermove', { pointerType: 'unknown', clientX: 4, clientY: 4 }));
    art.dispatchEvent(pointerEvent(f.w, 'pointermove', { pointerType: 'pen', clientX: 5, clientY: 5 }));
    assert.equal(f.Home.root.dataset.input, 'pen');
    assert.equal(f.Home.root.classList.contains('mqh-mouse-input'), false);
    art.dispatchEvent(pointerEvent(f.w, 'pointermove', { pointerType: 'mouse', clientX: 10, clientY: 12 }));
    art.dispatchEvent(pointerEvent(f.w, 'pointerdown', { pointerType: 'mouse', clientX: 10, clientY: 12 }));
    assert.equal(f.Home.root.dataset.input, 'mouse');
    assert.equal(f.Home.root.classList.contains('mqh-mouse-input'), true);
    assert.equal(addedScripts.length, 0);

    // Non-card, non-Element text nodes, and library-card mouse hover do not trigger preview.js.
    const textNode = f.document.createTextNode('label');
    art.append(textNode);
    textNode.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 2, clientY: 2 }));
    f.Home.root.dispatchEvent(pointerEvent(f.w, 'pointerout', { pointerType: 'mouse', relatedTarget: f.document.body }));
    libCard.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 2, clientY: 2 }));
    label.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 2, clientY: 2 }));
    assert.equal(addedScripts.length, 0);

    // Assigning same truthy Pop.root is a no-op; switching root then setting root = null cleans up.
    f.Pop.root = f.Home.root;
    assert.equal(f.Pop.root, f.Home.root);

    // Card hover requests preview.js once and recovers cleanly on error, allowing detach cleanup.
    art.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 20, clientY: 22 }));
    assert.equal(card.classList.contains('mq-mouse-hover'), true);
    await Promise.resolve();
    assert.equal(addedScripts.length, 1);
    assert.equal(addedScripts[0].getAttribute('src'), 'https://jellyfin.test/web/velvetfin/preview.js?v=test123');
    art.dispatchEvent(pointerEvent(f.w, 'pointerout', { pointerType: 'mouse', relatedTarget: f.Home.root }));
    assert.equal(card.classList.contains('mq-mouse-hover'), false);
    addedScripts[0].dispatchEvent(new f.w.Event('error'));
    await f.flush();
    assert.equal(rejections.length, 0);
    assert.equal(f.document.querySelectorAll('script[src*="preview.js"]').length, 0);

    // Switch root then set root = null cleans up prior shell listeners cleanly.
    const otherRoot = f.el('div', { class: 'mqh-root' });
    f.document.body.append(otherRoot);
    f.Pop.attach(otherRoot);
    assert.equal(f.Home.root.dataset.input, undefined);
    f.Pop.root = null;
    assert.equal(f.Pop.root, null);

    // Hover on re-attached root triggers preview.js retry and replays queueHover onto realPop.
    f.Pop.attach(f.Home.root);
    const box = { left: 0, right: 120, top: 0, bottom: 120, width: 120, height: 120, x: 0, y: 0 };
    art.getBoundingClientRect = () => box;
    card.getBoundingClientRect = () => box;
    f.document.elementFromPoint = () => art;
    art.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 24, clientY: 28 }));
    art.dispatchEvent(pointerEvent(f.w, 'pointermove', { pointerType: 'mouse', clientX: 26, clientY: 30 }));
    await Promise.resolve();
    assert.equal(addedScripts.length, 2);
    vm.runInContext(chunkCode, f.context);
    addedScripts[1].dispatchEvent(new f.w.Event('load'));
    await f.flush();
    await f.advance(500);
    await f.flush();
    assert(f.Pop.node, 'replayed hover dwell opens preview once preview.js loads');
    assert.equal(f.Pop.card, card);
    assert.equal(f.Pop.menu, null);
    assert.equal(f.Pop.pointer.x, 26);
    assert.equal(f.Pop.pointer.y, 30);

    // Mounted delegation routes root, attach, detach, cancel, close, and root reset cleanly.
    f.Pop.cancel();
    f.Pop.close(true);
    assert.equal(f.Pop.node, null);
    f.Pop.attach(f.Home.root);
    f.Pop.root = null;
    f.Pop.detach(f.Home.root);
    assert.equal(f.Pop.root, null);
});

test('T-PERF-1 Pop shell covers library card filtering, detach/disconnect guards, and non-artwork touch handoff', async t => {
    const chunkCode = instrumentedChunk();
    {
        const f = await runtime(t, { home: false, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        f.w.location.hash = '#/movies?topParentId=movies';

        const library = f.el('main', { id: 'moviesPage', class: 'libraryPage mqh-library-page' });
        const plain = f.el('div', { class: 'plain' });
        const card = f.el('div', { class: 'card', 'data-id': 'movie0', 'data-type': 'Movie' });
        const img = f.el('a', { class: 'cardImageContainer', href: '#/details?id=movie0' });
        const footer = f.el('div', { class: 'cardText' }, f.el('span', { text: 'Movie 0' }));
        card.append(img, footer);
        const untyped = f.el('div', { class: 'card', 'data-id': 'other' });
        const multi = f.el('div', { class: 'withMultiSelect' },
            f.el('div', { class: 'card', 'data-id': 'movie1', 'data-type': 'Movie' }));
        library.append(plain, card, untyped, multi);
        f.document.body.append(library);

        f.Pop.root = null;
        f.Pop.attach(library);
        f.Pop.attach(library);
        library.dispatchEvent(pointerEvent(f.w, 'pointermove', { pointerType: 'unknown' }));
        // Detaching a disconnected sibling root leaves the attached root intact.
        const sibling = f.el('div', { class: 'libraryPage' });
        f.Pop.detach(sibling);
        assert.equal(f.Pop.root, library);

        // Library card filters and pre-mount mouse/touch guards.
        plain.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse' }));
        untyped.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse' }));
        multi.firstChild.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse' }));
        plain.dispatchEvent(pointerEvent(f.w, 'contextmenu', {}));
        assert.equal(addedScripts.length, 0);

        // Ineligible library route ignores .card hover before preview.js loads.
        f.w.location.hash = '#/home';
        img.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse' }));
        assert.equal(addedScripts.length, 0);
        f.w.location.hash = '#/movies?topParentId=movies';

        // Non-mouse pointerover and same-card pointerout do not mutate hover.
        img.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'touch' }));
        img.dispatchEvent(pointerEvent(f.w, 'pointerout', { pointerType: 'touch' }));
        img.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 12, clientY: 14 }));
        assert.equal(card.classList.contains('mq-mouse-hover'), true);
        img.dispatchEvent(pointerEvent(f.w, 'pointerout', { pointerType: 'mouse', relatedTarget: footer }));
        assert.equal(card.classList.contains('mq-mouse-hover'), true);

        // Detaching while hovered clears mq-mouse-hover before mount.
        f.Pop.detach(library);
        assert.equal(card.classList.contains('mq-mouse-hover'), false);
        assert.equal(f.Pop.root, null);

        // Primary touch down then pointerup cancels pending touch; touch on label wakes chunk without artwork target.
        f.Pop.attach(library);
        plain.dispatchEvent(pointerEvent(f.w, 'pointerdown', { pointerType: 'touch', isPrimary: false, pointerId: 1 }));
        plain.dispatchEvent(pointerEvent(f.w, 'pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 2 }));
        img.dispatchEvent(pointerEvent(f.w, 'pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 3, clientX: 5, clientY: 5, timeStamp: 10 }));
        img.dispatchEvent(pointerEvent(f.w, 'pointerup', { pointerType: 'touch', pointerId: 3 }));
        img.dispatchEvent(pointerEvent(f.w, 'pointercancel', { pointerType: 'touch', pointerId: 4 }));
        footer.dispatchEvent(pointerEvent(f.w, 'pointerdown', { pointerType: 'touch', isPrimary: true, pointerId: 5, clientX: 8, clientY: 9, timeStamp: 20 }));
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(f.Pop.touchGesture, undefined);
    }
    {
        // Root removal while preview.js is in flight skips attaching disconnected surface.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        const card = f.el('div', { class: 'mqh-card', 'data-id': 'movie0', 'data-type': 'Movie' });
        const art = f.el('a', { class: 'mqh-hit' }, f.el('div', { class: 'mqh-art' }));
        card.append(art);
        f.Home.root.append(card);
        f.Pop.attach(f.Home.root);
        art.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 1, clientY: 1 }));
        await Promise.resolve();
        f.Home.root.remove();
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(f.Pop.node, null);
    }
    {
        // Cancelling hover before preview.js finishes loading mounts cleanly without scheduling dwell.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        const card = f.el('div', { class: 'mqh-card', 'data-id': 'movie0', 'data-type': 'Movie' });
        const art = f.el('a', { class: 'mqh-hit' }, f.el('div', { class: 'mqh-art' }));
        card.append(art);
        f.Home.root.append(card);
        f.Pop.attach(f.Home.root);
        art.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 1, clientY: 1 }));
        await Promise.resolve();
        f.Pop.cancel();
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        await f.advance(500);
        await f.flush();
        assert.equal(f.Pop.node, null);
    }
});

test('T-PERF-1 Pop shell replays touch/contextmenu intent, detaches stale surfaces, and initializes standalone chunk', async t => {
    const chunkCode = instrumentedChunk();
    {
        // Touch intent before load hands off touchGesture to mounted Pop and activates on click.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        const card = f.el('div', { class: 'mqh-card', 'data-id': 'movie0', 'data-type': 'Movie' });
        const art = f.el('a', { class: 'mqh-hit itemAction', href: '#/details?id=movie0' },
            f.el('div', { class: 'mqh-art' }));
        card.append(art);
        f.Home.root.append(card);
        f.remember(f.movies[0]);
        f.Pop.attach(f.Home.root);

        art.dispatchEvent(pointerEvent(f.w, 'pointerdown', {
            pointerType: 'touch', isPrimary: true, pointerId: 7, clientX: 15, clientY: 18, timeStamp: 100
        }));
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();

        f.document.dispatchEvent(pointerEvent(f.w, 'pointerup', {
            pointerType: 'touch', isPrimary: true, pointerId: 7, clientX: 15, clientY: 18, timeStamp: 120
        }));
        const click = new f.w.MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
        let prevented = false;
        click.preventDefault = () => { prevented = true; };
        Object.defineProperty(click, 'target', { value: art });
        assert.equal(f.Pop.touchActivate(click), true);
        assert.equal(prevented, true);
        assert(f.Pop.node, 'mounted touch preview opens from pre-load pointerdown');
        f.Pop.close(true);
    }
    {
        // Touch drag cancels pending touch before chunk loads; contextmenu replays holdForMenu after load.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        const card = f.el('div', { class: 'mqh-card', 'data-id': 'movie0', 'data-type': 'Movie' });
        const art = f.el('a', { class: 'mqh-hit itemAction', href: '#/details?id=movie0' },
            f.el('div', { class: 'mqh-art' }));
        card.append(art);
        f.Home.root.append(card);
        f.Pop.attach(f.Home.root);
        f.Browse.isOpen = () => true;
        f.Browse.owner = () => f.Data.scope();
        f.Browse.state = {};

        art.dispatchEvent(pointerEvent(f.w, 'pointerdown', {
            pointerType: 'touch', isPrimary: true, pointerId: 9, clientX: 10, clientY: 10, timeStamp: 10
        }));
        art.dispatchEvent(pointerEvent(f.w, 'pointermove', {
            pointerType: 'touch', isPrimary: true, pointerId: 9, clientX: 40, clientY: 40
        }));
        art.dispatchEvent(pointerEvent(f.w, 'contextmenu', {}));
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert(f.Pop.menu, 'contextmenu intent before load establishes preview hold once mounted');
        await f.advance(15000);
        await f.flush();
        assert.equal(f.Pop.menu, null);
    }
    {
        // Standalone execution covers window.__velvetfinChunks initialization branch.
        const standalone = { window: {} };
        vm.runInNewContext(chunkCode, standalone);
        collect(standalone);
        assert.equal(typeof standalone.window.__velvetfinChunks.preview.createPreviewChunk, 'function');
    }
});

test('T-PERF-6 preview shell releases pre-mount root after preview.js mounts', async t => {
    v8.setFlagsFromString('--expose_gc');
    const gc = vm.runInNewContext('gc');
    const chunkCode = instrumentedChunk();
    const f = await runtime(t, { home: false, autoIntersect: false, preloadChunks: false });
    const docImpl = implForWrapper(f.document);

    async function attachHoverAndMount() {
        const addedScripts = capturePreviewScripts(f);
        const oldRoot = f.el('div', { class: 'mqh-root' });
        const card = f.el('div', { class: 'mqh-card', 'data-id': 'movie0', 'data-type': 'Movie' });
        const art = f.el('a', { class: 'mqh-hit' }, f.el('div', { class: 'mqh-art' }));
        card.append(art);
        oldRoot.append(card);
        f.document.body.append(oldRoot);

        f.Pop.attach(oldRoot);
        art.dispatchEvent(pointerEvent(f.w, 'pointerover', { pointerType: 'mouse', clientX: 1, clientY: 1 }));
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);

        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();

        f.Pop.close(true);
        f.Pop.cancel();
        f.Pop.detach(oldRoot);
        oldRoot.remove();
        addedScripts.length = 0;

        return new WeakRef(oldRoot);
    }

    const ref = await attachHoverAndMount();
    // Flush jsdom's nwsapi selector caches and document listeners that retain the last queried element.
    for (const key of ['_nwsapi', '_nwsapiDontThrow']) {
        if (docImpl[key]?.uninstall) docImpl[key].uninstall();
        delete docImpl[key];
    }
    for (const type of ['mouseover', 'mouseout', 'focus', 'blur', 'mousedown', 'mouseup']) {
        if (docImpl._eventListeners?.[type]) docImpl._eventListeners[type] = [];
    }
    for (let i = 0; i < 6; i++) {
        await new Promise(resolve => setTimeout(resolve, 10));
        gc();
    }
    assert.equal(ref.deref(), undefined, 'preview shell must release its pre-mount root once preview.js mounts');
});

test('A-02 LibraryHover lazy shell keeps cold Home chunk-free and upgrades in place when preview.js loads', async t => {
    const chunkCode = instrumentedChunk();
    {
        // Pre-mount shell methods work safely without loading preview.js on non-library pages.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        const indexPage = f.document.getElementById('indexPage');
        assert.equal(f.LibraryHover.eligible(indexPage, true), false);
        f.LibraryHover.prepare(indexPage);
        assert.equal(addedScripts.length, 0, 'ineligible Home page does not load preview.js');

        f.LibraryHover.cache.set('k', { at: 0, item: f.movies[0] });
        f.LibraryHover.requests.set('k', Promise.resolve(null));
        f.LibraryHover.lists.set('k', f.movies[0]);
        assert.equal(f.LibraryHover.scope(), 'server:viewer');
        assert.equal(f.LibraryHover.cache.size, 0, 'scope() clears stale cache on identity change');
        assert.equal(f.LibraryHover.scope(), 'server:viewer');
        f.LibraryHover.capture([f.movies[0]]);
        const container = f.el('div', { class: 'itemsContainer' });
        const card = f.el('div', { class: 'card', 'data-id': 'movie0' });
        container.append(card);
        assert.equal(f.LibraryHover.peek(card), null);
        assert.equal(f.LibraryHover.cardsHtml('<div>x</div>', []), '<div>x</div>');
        assert.equal(f.LibraryHover.host(card), container);
        f.LibraryHover.syncArtwork(indexPage, true);

        let cleaned = false, disconnected = false, restored = false;
        const fakePage = f.el('div', { class: 'libraryPage', id: 'moviesPage' });
        fakePage._mqCardArtwork = {
            cleanup() { cleaned = true; },
            observers: [{ disconnect() { disconnected = true; } }],
            restoreArtwork() { restored = true; }
        };
        f.LibraryHover.stopArtwork(null);
        f.LibraryHover.stopArtwork(fakePage);
        assert.deepEqual({ cleaned, disconnected, restored, cleared: fakePage._mqCardArtwork }, { cleaned: true, disconnected: true, restored: true, cleared: null });

        // Failed chunk load during load() returns null and allows later retry.
        const failedLoad = f.LibraryHover.load(card);
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        addedScripts[0].dispatchEvent(new f.w.Event('error'));
        assert.equal(await failedLoad, null, 'failed preview.js load resolves load() to null');
    }
    {
        // Eligible native library page triggers preview.js on prepare() and upgrades LibraryHover in place.
        const f = await runtime(t, { home: false, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        f.w.location.hash = '#/movies?topParentId=movies&mqClassic=1';
        const page = f.el('div', { class: 'libraryPage', id: 'moviesPage' }, f.el('div', { class: 'itemsContainer' }));
        f.document.body.append(page);
        assert.equal(f.LibraryHover.eligible(page, true), true);
        f.LibraryHover.prepare(page);
        f.LibraryHover.prepare(page); // duplicate call shares in-flight load
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(page.classList.contains('mqh-library-page'), true, 'upgraded LibraryHover replays prepare()');
        assert.equal(await f.LibraryHover.load(f.el('div', { class: 'card' })), null);
    }
    {
        // refresh() syncs Browse and loads preview.js when an eligible native library page is present.
        const f = await runtime(t, { home: false, autoIntersect: false, preloadChunks: false });
        const addedScripts = capturePreviewScripts(f);
        f.w.location.hash = '#/movies?topParentId=movies&mqClassic=1';
        const page = f.el('div', { class: 'libraryPage', id: 'moviesPage' }, f.el('div', { class: 'itemsContainer' }));
        const hiddenPage = f.el('div', { class: 'libraryPage hide', id: 'tvPage' });
        f.document.body.append(page, hiddenPage);
        f.LibraryHover.refresh();
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(page.classList.contains('mqh-library-page'), true);
    }
});
