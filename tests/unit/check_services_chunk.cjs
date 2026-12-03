'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { runtime } = require('../../tools/dom_runtime.cjs');
const { assetPath, structureSource } = require('../../tools/test_assets.cjs');
const { collect, instrument } = require('../../tools/instrument.cjs');

function instrumentedChunk() {
    const file = assetPath('services.js', __filename);
    return instrument(fs.readFileSync(file, 'utf8'), file);
}

function captureServiceScripts(f) {
    const addedScripts = [];
    const appendHead = f.document.head.appendChild.bind(f.document.head);
    f.document.head.appendChild = node => {
        if (node?.tagName === 'SCRIPT' && String(node.getAttribute('src') || '').includes('services.js')) addedScripts.push(node);
        return appendHead(node);
    };
    const append = f.document.head.append.bind(f.document.head);
    f.document.head.append = (...nodes) => {
        for (const node of nodes) {
            if (node?.tagName === 'SCRIPT' && String(node.getAttribute('src') || '').includes('services.js')) addedScripts.push(node);
        }
        return append(...nodes);
    };
    return addedScripts;
}

test('T-PERF-1 velvetfin.js excludes Streaming Services implementation modules', () => {
    const mainSource = structureSource('velvetfin.js');
    for (const symbol of [
        'function createServiceInventory', 'function createServiceRows', 'function createServicePanels',
        'function createServiceCatalogLoaders', 'function createServicesChunk',
        'function unscopedServiceCatalogPage', 'function releaseGroupReferences'
    ]) {
        assert(!mainSource.includes(symbol), `main bundle must not embed ${symbol}`);
    }
    const chunkSource = structureSource('services.js');
    assert(chunkSource.includes('createServicesChunk'), 'services.js must own createServicesChunk');
    assert(chunkSource.includes('createServiceInventory'), 'services.js must own createServiceInventory');
    assert(chunkSource.includes('createServiceCatalogLoaders'), 'services.js must own createServiceCatalogLoaders');
});

test('T-PERF-1 Services stays lazy on cold Home, keeps settings/route helpers synchronous, preserves generation and clock on load, and retries errors', async t => {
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
    const addedScripts = captureServiceScripts(f);
    const rejections = [];
    const onUnhandled = reason => { rejections.push(reason); };
    process.on('unhandledRejection', onUnhandled);
    t.after(() => process.removeListener('unhandledRejection', onUnhandled));

    assert.equal(addedScripts.length, 0, 'cold Home startup with autoIntersect=false must not request services.js');

    // Synchronous shell helpers run pre-mount without loading services.js.
    assert.equal(f.Services.normalizeName('  Netflix  '), 'netflix');
    assert.equal(f.Services.normalizeName(null), '');
    assert.equal(f.Services.countLabel(1), '1 title');
    assert.equal(f.Services.countLabel(3), '3 titles');
    assert.equal(f.Services.title({ key: 'networks', name: 'Other' }), 'Other');
    assert.equal(f.Services.title({ key: 'netflix', name: 'Netflix' }), 'On Netflix');
    assert.equal(f.Services.homeRoute(), 'https://jellyfin.test/web/index.html#/home?');
    f.w.history.replaceState({}, '', '#/home?tab=1');
    assert.equal(f.Services.homeRoute(), null);
    f.w.history.replaceState({}, '', '#/home');
    assert(Array.isArray(f.Services.definitions()));
    assert(f.Services.fingerprint().includes('"hidden"'));
    const rawItem = { Id: 'probe' };
    assert.equal(f.Services.titleRecord(rawItem), rawItem);

    f.Services.invalidate();
    assert.equal(f.Services.generation, 1);
    f.Services.invalidateGroups();
    f.Services.clearCatalogExpiry();
    f.Services.expireCatalog(null);
    f.Services.scheduleCatalogExpiry(null);
    f.Services.resumeRows(null);

    const disconnected = f.el('div');
    f.Services.render(disconnected, [{ key: 'netflix', name: 'Netflix', shows: [f.series[0]] }], 'bar');
    const offSlot = f.el('div');
    f.document.body.append(offSlot);
    f.Services.render(offSlot, [{ key: 'netflix', name: 'Netflix', shows: [f.series[0]] }], 'off');
    assert.equal(offSlot.isConnected, false, 'empty or off render cleans up without requesting services.js');
    assert.equal(addedScripts.length, 0);

    // Concurrent Services requests trigger one services.js script tag and recover cleanly on error.
    const failedGroups = f.Services.groups();
    const failedCatalog = f.Services.catalog();
    await Promise.resolve();
    assert.equal(addedScripts.length, 1);
    assert.equal(addedScripts[0].defer, true);
    assert.equal(addedScripts[0].getAttribute('src'), 'https://jellyfin.test/web/velvetfin/services.js?v=test123');
    addedScripts[0].dispatchEvent(new f.w.Event('error'));
    await assert.rejects(failedGroups, /Failed to load Velvetfin chunk/);
    await assert.rejects(failedCatalog, /Failed to load Velvetfin chunk/);
    assert.equal(f.document.querySelectorAll('script[src*="services.js"]').length, 0);
    assert.equal(rejections.length, 0);

    // Retry mounts Services in place, preserves pre-mount generation, replays catalog clock, and mounts Data catalog loaders.
    const catalogPromise = f.Services.catalog();
    const groupsPromise = f.Services.groups();
    const discoverPromise = f.Services.discover();
    const refreshPromise = f.Services.refreshRows(f.Home.root);
    await Promise.resolve();
    assert.equal(addedScripts.length, 2);
    vm.runInContext(chunkCode, f.context);
    addedScripts[1].dispatchEvent(new f.w.Event('load'));
    await f.flush();

    assert((await catalogPromise).titles.length > 0, 'lazy catalog resolves once services.js loads');
    const groups = await groupsPromise;
    assert(groups.some(g => g.key === 'netflix'), 'loaded chunk classifies streaming services');
    assert.equal(f.Services.generation, 1, 'mounting preserves prior invalidation generation');
    assert(f.Services.catalogExpiry, 'mounting replays startup bindCatalogClock deadline');
    assert((await discoverPromise).studios.includes('Netflix'));
    assert((await refreshPromise).groups.length > 0);
    assert.equal(addedScripts.length, 2, 'subsequent Services & Data catalog calls reuse loaded chunk');
});

test('T-PERF-1 Services render and Data catalog loaders queue cleanly, guard ownership/abort, and mount when preloaded', async t => {
    const chunkCode = instrumentedChunk();
    {
        // Deferred render + chunk load failure leaves slot quiet without unhandled rejections.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureServiceScripts(f);
        const rejections = [];
        const onUnhandled = reason => { rejections.push(reason); };
        process.on('unhandledRejection', onUnhandled);
        t.after(() => process.removeListener('unhandledRejection', onUnhandled));

        const slot = f.el('div', { class: 'mqh-row' });
        f.Home.root.append(slot);
        f.Services.render(slot, [{ key: 'netflix', name: 'Netflix', shows: [f.series[0]] }], 'bar');
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        addedScripts[0].dispatchEvent(new f.w.Event('error'));
        await f.flush();
        assert.equal(rejections.length, 0);

        // Connected + owned slot renders once loaded; account switch skips stale replay.
        const liveSlot = f.el('div', { class: 'mqh-row' });
        const staleSlot = f.el('div', { class: 'mqh-row' });
        f.Home.root.append(liveSlot, staleSlot);
        f.Services.render(staleSlot, [{ key: 'netflix', name: 'Netflix', shows: [f.series[0]] }], 'bar');
        f.setUser('other-viewer');
        f.Services.render(liveSlot, [{ key: 'netflix', name: 'Netflix', shows: [f.series[0]] }], 'bar');
        await Promise.resolve();
        assert.equal(addedScripts.length, 2);
        vm.runInContext(chunkCode, f.context);
        addedScripts[1].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        assert.equal(staleSlot.isConnected, true, 'account switch prevents replaying stale Services.render onto old root');
        assert.equal(liveSlot.isConnected, false, 'active actor queued Services.render mounts once services.js loads');
    }
    {
        // Direct Data.serviceCatalogPage + Data.allServiceTitles load services.js lazily and mount Data loaders.
        const f = await runtime(t, { home: true, autoIntersect: false, preloadChunks: false });
        const addedScripts = captureServiceScripts(f);
        const scan = {};
        const actor = f.Data.scope();
        f.Visibility.captureRevision(scan, actor);
        await f.Visibility.ready();
        const pagePromise = f.Data.serviceCatalogPage({ IncludeItemTypes: 'Series', Recursive: true, Limit: 24, StartIndex: 0 }, scan, null, actor);
        const allPromise = f.Data.allServiceTitles(scan);
        await Promise.resolve();
        assert.equal(addedScripts.length, 1);
        vm.runInContext(chunkCode, f.context);
        addedScripts[0].dispatchEvent(new f.w.Event('load'));
        await f.flush();
        const page = await pagePromise;
        const all = await allPromise;
        assert(Array.isArray(page) && page.length > 0 && all.length > 0);
        // Second Services call after Data already loaded services.js hits !state.mounted and mounts without another network tag.
        const activeSlot = f.el('div', { class: 'mqh-row' });
        f.Home.root.append(activeSlot);
        const groups = await f.Services.groups();
        f.Services.render(activeSlot, groups, 'bar');
        await f.flush();
        assert.equal(addedScripts.length, 1);
        assert(!activeSlot.isConnected, 'Services.render replaces slot once mounted');
    }
    {
        // Standalone execution covers window.__velvetfinChunks initialization branch.
        const standalone = { window: {} };
        vm.runInNewContext(chunkCode, standalone);
        collect(standalone);
        assert.equal(typeof standalone.window.__velvetfinChunks.services.createServicesChunk, 'function');
    }
});
