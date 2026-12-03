'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runtime } = require('../../tools/dom_runtime.cjs');

const ALL_BUILTIN_KEYS = [
    ['netflix', 'Netflix', '229 9 20'],
    ['hbo', 'HBO Max', '147 83 255'],
    ['prime', 'Prime Video', '0 168 225'],
    ['apple', 'Apple TV', '176 184 200'],
    ['hulu', 'Hulu', '28 231 131'],
    ['paramount', 'Paramount+', '20 120 255'],
    ['disney', 'Disney+', '36 146 255'],
    ['showtime', 'Showtime', '224 28 48'],
    ['peacock', 'Peacock', '250 185 10'],
];

function sampleGroups(f) {
    return [
        ...ALL_BUILTIN_KEYS.map(([key, name], index) => ({
            key,
            name,
            shows: [f.series[index % f.series.length]],
            count: index + 1,
        })),
        { key: 'custom-indie', name: 'Indie', shows: [f.series[0]], count: 2 },
        { key: 'networks', name: 'Other', shows: [f.series[1]], count: 3 },
    ];
}

test('P-7 Streaming Services Tiles and Bar apply signature brand colors and offline geometric marks', async t => {
    const f = await runtime(t);
    const groups = sampleGroups(f);

    const tileHost = f.el('div');
    f.document.body.append(tileHost);
    f.Services.render(tileHost, groups, 'tiles');
    await f.flush();

    const tiles = [...f.document.querySelectorAll('.mqh-services--tiles .mqh-svc-tile')];
    assert.equal(tiles.length, groups.length);
    for (const [index, [key, name, rgb]] of ALL_BUILTIN_KEYS.entries()) {
        const tile = tiles[index];
        assert.equal(tile.querySelector('.mqh-svc-name').textContent, name);
        assert.equal(tile.style.getPropertyValue('--svc-rgb'), rgb, key + ' tile sets signature RGB');
        const brand = tile.querySelector('.mqh-svc-mark');
        assert(brand && !brand.classList.contains('is-logo'), key + ' tile renders built-in emblem');
        const svg = brand.querySelector('svg');
        assert(svg && svg.getAttribute('aria-hidden') === 'true' && svg.children.length > 0);
        for (const child of svg.children) {
            const fill = child.getAttribute('fill') || '';
            assert(!fill.startsWith('#'), key + ' geometric emblem uses currentColor/none, not hardcoded brand hex colors');
        }
    }
    assert.equal(tiles[ALL_BUILTIN_KEYS.length].style.getPropertyValue('--svc-rgb'), '', 'custom service omits built-in override RGB');
    assert.equal(tiles[ALL_BUILTIN_KEYS.length + 1].style.getPropertyValue('--svc-rgb'), '', 'Other omits built-in override RGB');

    const barHost = f.el('div');
    f.document.body.append(barHost);
    f.Services.render(barHost, groups, 'bar');
    await f.flush();

    const chips = [...f.document.querySelectorAll('.mqh-services--bar .mqh-chip')];
    assert.equal(chips.length, groups.length);
    for (const [index, [key, name, rgb]] of ALL_BUILTIN_KEYS.entries()) {
        const chip = chips[index];
        assert.equal(chip.firstChild.textContent, name, key + ' keeps service name as firstChild for callers');
        assert(chip.textContent.startsWith(name), key + ' chip textContent starts with service name');
        assert.equal(chip.style.getPropertyValue('--svc-rgb'), rgb, key + ' chip sets signature RGB');
        const mark = chip.querySelector('.mqh-svc-mark');
        assert(mark && mark.getAttribute('aria-hidden') === 'true');
        assert.equal(mark.textContent, '', 'mark contains zero text nodes');
        assert(mark.querySelector('svg'), key + ' chip renders built-in geometric SVG mark');
    }
});

test('P-7 uploaded local logos upgrade Tiles and Bar, cache per revision, and fall back on error', async t => {
    let logoPayload = {
        netflix: { tag: 'a1b2c3d4e5f6' },
        'custom-indie': { tag: '0123456789ab' },
        'bad..key': { tag: 'a1b2c3d4e5f6' },
        hulu: { tag: 'INVALID!' },
        prime: null,
        Items: [],
    };
    const f = await runtime(t, {
        response(route) {
            if (route === 'Velvetfin/ServiceLogos') return logoPayload;
        },
    });
    const groups = sampleGroups(f);
    const tileSlot = f.el('div');
    const barSlot = f.el('div');
    f.document.body.append(tileSlot, barSlot);

    // Uncached concurrent renders coalesce into one GET Velvetfin/ServiceLogos call.
    f.Services.render(tileSlot, groups, 'tiles');
    f.Services.render(barSlot, groups, 'bar');
    await f.flush();

    const logoRequests = () => f.requests.filter(r => r.route === 'Velvetfin/ServiceLogos').length;
    assert.equal(logoRequests(), 1, 'concurrent uncached renders share one fetch');

    const netflixTileImg = f.document.querySelector('.mqh-services--tiles .mqh-svc-tile .mqh-svc-mark.is-logo img.mqh-svc-logo');
    assert(netflixTileImg, 'Netflix tile upgrades to uploaded logo image');
    assert.equal(netflixTileImg.getAttribute('src'), 'https://jellyfin.test/Velvetfin/ServiceLogos/netflix?tag=a1b2c3d4e5f6');
    assert.equal(netflixTileImg.getAttribute('alt'), '');
    const primeTileBrand = f.document.querySelectorAll('.mqh-services--tiles .mqh-svc-mark')[2];
    assert(!primeTileBrand.classList.contains('is-logo') && primeTileBrand.querySelector('svg'), 'invalid/absent entries keep built-in marks');

    // Repeat render with the same generation renders uploaded logos synchronously without refetching.
    const syncBar = f.el('div');
    f.document.body.append(syncBar);
    f.Services.render(syncBar, groups, 'bar');
    const syncChipImg = syncBar.nextElementSibling?.querySelector('.mqh-svc-mark.is-logo img') || f.document.querySelectorAll('.mqh-services--bar')[1].querySelector('.mqh-svc-mark.is-logo img');
    assert(syncChipImg && syncChipImg.getAttribute('src').includes('netflix?tag=a1b2c3d4e5f6'), 'cached logos apply synchronously');
    await f.flush();
    assert.equal(logoRequests(), 1, 'cached render makes zero extra requests');

    // Broken image falls back immediately to the built-in geometric SVG emblem.
    netflixTileImg.dispatchEvent(new f.w.Event('error'));
    const restoredBrand = f.document.querySelector('.mqh-services--tiles .mqh-svc-mark');
    assert(!restoredBrand.classList.contains('is-logo'));
    assert(restoredBrand.querySelector('svg'), 'img error restores built-in emblem');

    // Bumping Services generation refetches updated logo tags.
    logoPayload = { netflix: { tag: 'fedcba987654' } };
    f.Services.invalidate();
    const updatedTileSlot = f.el('div');
    f.document.body.append(updatedTileSlot);
    f.Services.render(updatedTileSlot, groups, 'tiles');
    await f.flush();
    assert.equal(logoRequests(), 2);
    const refreshedImg = [...f.document.querySelectorAll('.mqh-services--tiles')].at(-1).querySelector('.mqh-svc-mark.is-logo img');
    assert(refreshedImg && refreshedImg.getAttribute('src').includes('tag=fedcba987654'));
});

test('P-7 service logo loader handles network failure, array payload, and detached renders safely', async t => {
    const rejections = [];
    const onRejection = err => rejections.push(err);
    process.on('unhandledRejection', onRejection);
    t.after(() => process.removeListener('unhandledRejection', onRejection));

    let resolveLate;
    let mode = 'reject';
    const f = await runtime(t, {
        response(route) {
            if (route !== 'Velvetfin/ServiceLogos') return;
            if (mode === 'reject') return Promise.reject(new Error('offline'));
            if (mode === 'array') return ['not-a-map'];
            return new Promise(resolve => { resolveLate = resolve; });
        },
    });
    const groups = [{ key: 'netflix', name: 'Netflix', shows: [f.series[0]], count: 1 }];

    const slot1 = f.el('div');
    f.document.body.append(slot1);
    f.Services.render(slot1, groups, 'tiles');
    await f.flush();
    assert(f.document.querySelector('.mqh-svc-mark svg'), 'failed fetch leaves built-in SVG emblem intact');

    mode = 'array';
    f.Services.invalidate();
    const slot2 = f.el('div');
    f.document.body.append(slot2);
    f.Services.render(slot2, groups, 'bar');
    await f.flush();
    assert(f.document.querySelector('.mqh-svc-mark svg'), 'array payload safely leaves built-in SVG mark');

    mode = 'late';
    f.Services.invalidate();
    const slot3 = f.el('div');
    f.document.body.append(slot3);
    f.Services.render(slot3, groups, 'tiles');
    const detachedSection = [...f.document.querySelectorAll('.mqh-services--tiles')].at(-1);
    detachedSection.remove();
    resolveLate({ netflix: { tag: '112233445566' } });
    await f.flush();
    assert.equal(detachedSection.querySelector('.mqh-svc-mark.is-logo'), null, 'detached section ignores late logo upgrade');
    assert.equal(rejections.length, 0);
});

function setInputFiles(input, files) {
    Object.defineProperty(input, 'files', { configurable: true, get: () => files });
}

test('P-7 Dashboard service logo uploader manages upload, validation, errors, removal, and cleanup', async t => {
    const serverLogos = { hbo: { tag: '111111111111' }, 'orphan-svc': { tag: '222222222222' } };
    let isAdmin = true;
    let failInitialList = false;
    let putMode = 'tag';
    let deleteFails = false;
    const ajaxCalls = [];

    const f = await runtime(t, {
        home: true,
        response(route) {
            if (route === 'Users/Me') return { Id: 'viewer', Name: 'Admin', Policy: { IsAdministrator: isAdmin } };
            if (route === 'Velvetfin/ServiceLogos') {
                if (failInitialList) return Promise.reject(new Error('offline'));
                return { ...serverLogos };
            }
        },
        beforeRun(w, client) {
            const origAjax = client.ajax;
            client.ajax = async options => {
                ajaxCalls.push(options);
                const pathname = new URL(options.url).pathname;
                if (pathname.startsWith('/Velvetfin/ServiceLogos/')) {
                    const key = decodeURIComponent(pathname.split('/').pop());
                    if (options.type === 'PUT') {
                        if (putMode === 'jsonError') {
                            return Promise.reject({ async json() { return { error: 'SVG contains external URL.' }; } });
                        }
                        if (putMode === 'plainError') return Promise.reject(new Error('network down'));
                        serverLogos[key] = { tag: 'a1b2c3d4e5f6' };
                        return putMode === 'emptyTag' ? {} : { key, tag: 'a1b2c3d4e5f6' };
                    }
                    if (options.type === 'DELETE') {
                        if (deleteFails) return Promise.reject(new Error('delete failed'));
                        delete serverLogos[key];
                        return { key, removed: true };
                    }
                }
                return origAjax(options);
            };
        },
    });

    // Expose custom service to verify builtins + custom + server orphan merging.
    f.Services.definitions = () => [
        { key: 'netflix', name: 'Netflix' },
        { key: 'custom-indie', name: 'Indie' },
    ];

    const host = f.el('div', { id: 'mqServiceLogosHost', class: 'mqx-inline' });
    f.document.body.append(host);
    const launchInline = () => {
        f.w.__velvetfinAdminInline = { kind: 'serviceLogos', url: f.w.location.href, host };
        return f.w.Velvetfin.customize();
    };

    // Non-admin caller unmounts cleanly without exposing upload controls.
    isAdmin = false;
    await launchInline();
    await f.flush();
    assert.equal(host.childElementCount, 0);
    assert.equal(host._velvetfinUnmount, undefined);

    // Failed logo list fetch displays readable error state.
    isAdmin = true;
    failInitialList = true;
    await launchInline();
    await f.flush();
    assert(host.textContent.includes('Could not load streaming service logos'));

    // Admin sees built-ins, custom services, and orphan server keys with live previews.
    failInitialList = false;
    await launchInline();
    await f.flush();
    const hboRow = host.querySelector('[data-service="hbo"]');
    const netflixRow = host.querySelector('[data-service="netflix"]');
    const customRow = host.querySelector('[data-service="custom-indie"]');
    const orphanRow = host.querySelector('[data-service="orphan-svc"]');
    assert(hboRow && netflixRow && customRow && orphanRow);
    assert.equal(netflixRow.style.getPropertyValue('--svc-rgb') || netflixRow.querySelector('.mqx-logo-preview').style.getPropertyValue('--svc-rgb'), '229 9 20');
    assert(hboRow.querySelector('.mqx-logo-preview img').getAttribute('src').includes('hbo?tag=111111111111'));
    assert.equal(hboRow.querySelector('.mqx-logo-btn').textContent, 'Replace logo');
    assert.equal(hboRow.querySelector('.mqx-logo-remove').hidden, false);
    assert(netflixRow.querySelector('.mqx-logo-preview svg'));
    assert.equal(netflixRow.querySelector('.mqx-logo-btn').textContent, 'Upload logo');
    assert.equal(netflixRow.querySelector('.mqx-logo-remove').hidden, true);

    const alertBox = host.querySelector('[role="alert"]');
    const netflixInput = netflixRow.querySelector('input[type="file"]');
    let inputClicked = 0;
    netflixInput.click = () => { inputClicked++; };
    netflixRow.querySelector('.mqx-logo-btn').click();
    assert.equal(inputClicked, 1);

    // Client-side validation rejects empty and >512KB files before uploading.
    setInputFiles(netflixInput, [new f.w.File([], 'empty.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    assert.equal(alertBox.hidden, false);
    assert(alertBox.textContent.includes('non-empty'));
    assert.equal(ajaxCalls.length, 0);

    setInputFiles(netflixInput, [new f.w.File([new Uint8Array(512 * 1024 + 1)], 'huge.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    assert(alertBox.textContent.includes('512 KB'));
    assert.equal(ajaxCalls.length, 0);

    // Valid PNG upload succeeds, bumps shared logo revision + Services view, updates preview, and shows toast.
    const revSymbol = Symbol.for('velvetfin.serviceLogoRevision');
    const revBefore = Reflect.get(f.client, revSymbol) || 0;
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4]);
    setInputFiles(netflixInput, [new f.w.File([pngBytes], 'netflix.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    await f.flush();
    assert.equal(alertBox.hidden, true);
    assert.equal(ajaxCalls.at(-1).type, 'PUT');
    assert.equal(JSON.parse(ajaxCalls.at(-1).data).data, Buffer.from(pngBytes).toString('base64'));
    assert(Reflect.get(f.client, revSymbol) > revBefore, 'successful upload invalidates cached logo revision');
    const verifyTileSlot = f.el('div');
    f.document.body.append(verifyTileSlot);
    f.Services.render(verifyTileSlot, [{ key: 'netflix', name: 'Netflix', shows: [f.series[0]], count: 1 }], 'tiles');
    await f.flush();
    assert(verifyTileSlot.nextElementSibling?.querySelector('.mqh-svc-mark.is-logo img')?.getAttribute('src').includes('netflix?tag=a1b2c3d4e5f6')
        || [...f.document.querySelectorAll('.mqh-services--tiles')].at(-1).querySelector('.mqh-svc-mark.is-logo img')?.getAttribute('src').includes('netflix?tag=a1b2c3d4e5f6'),
        'subsequent Services render immediately reflects uploaded logo without full reload');
    assert(netflixRow.querySelector('.mqx-logo-preview img').getAttribute('src').includes('netflix?tag=a1b2c3d4e5f6'));
    assert.equal(netflixRow.querySelector('.mqx-logo-remove').hidden, false);
    assert(f.document.querySelector('.mqx-admin-toast')?.textContent.includes('Saved logo for Netflix'));

    // Empty tag response falls back cleanly to GET Velvetfin/ServiceLogos.
    putMode = 'emptyTag';
    setInputFiles(netflixInput, [new f.w.File([pngBytes], 'netflix2.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    await f.flush();
    assert.equal(netflixRow.querySelector('.mqx-logo-btn').textContent, 'Replace logo');

    // JSON and plain error responses show readable alerts.
    putMode = 'jsonError';
    setInputFiles(netflixInput, [new f.w.File([pngBytes], 'bad.svg', { type: 'image/svg+xml' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    await f.flush();
    assert.equal(alertBox.textContent, 'SVG contains external URL.');

    putMode = 'plainError';
    setInputFiles(netflixInput, [new f.w.File([pngBytes], 'err.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    await f.flush();
    assert(alertBox.textContent.includes('Could not upload logo'));

    // FileReader error and missing comma payload are handled without unhandled rejections.
    const OrigFileReader = f.w.FileReader;
    f.w.FileReader = class {
        readAsDataURL() { queueMicrotask(() => { this.result = 'not-a-data-url'; this.onload?.(); }); }
        abort() {}
    };
    setInputFiles(netflixInput, [new f.w.File([pngBytes], 'badurl.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    assert(alertBox.textContent.includes('Could not read the selected image file'));

    f.w.FileReader = class {
        readAsDataURL() { queueMicrotask(() => { this.onerror?.(); }); }
        abort() {}
    };
    setInputFiles(netflixInput, [new f.w.File([pngBytes], 'readerr.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    assert(alertBox.textContent.includes('Could not read the selected image file'));
    f.w.FileReader = OrigFileReader;

    // Delete failure shows alert; successful removal restores SVG badge, hides Remove, and invalidates Services.
    deleteFails = true;
    netflixRow.querySelector('.mqx-logo-remove').click();
    await f.flush();
    assert(alertBox.textContent.includes('Could not remove logo'));

    deleteFails = false;
    const revBeforeDelete = Reflect.get(f.client, revSymbol) || 0;
    netflixRow.querySelector('.mqx-logo-remove').click();
    await f.flush();
    assert.equal(ajaxCalls.at(-1).type, 'DELETE');
    assert(netflixRow.querySelector('.mqx-logo-preview svg'));
    assert.equal(netflixRow.querySelector('.mqx-logo-remove').hidden, true);
    assert(Reflect.get(f.client, revSymbol) > revBeforeDelete);
    assert(f.document.querySelector('.mqx-admin-toast')?.textContent.includes('Removed logo for Netflix'));

    // Unmount aborts in-flight FileReader and cleans host + toast cleanly.
    let readerAborted = false;
    f.w.FileReader = class {
        readAsDataURL() {}
        abort() { readerAborted = true; }
    };
    setInputFiles(netflixInput, [new f.w.File([pngBytes], 'pending.png', { type: 'image/png' })]);
    netflixInput.dispatchEvent(new f.w.Event('change'));
    const unmountFn = host._velvetfinUnmount;
    unmountFn();
    unmountFn();
    await f.flush();
    f.w.FileReader = OrigFileReader;
    assert.equal(readerAborted, true);
    assert.equal(host.childElementCount, 0);
    assert.equal(f.document.querySelector('.mqx-admin-toast'), null);
});

test('P-7 clientless scopes, malformed error bodies, hash navigation, and mid-flight unmounts are clean', async t => {
    const f = await runtime(t, {
        home: true,
        response(route) {
            if (route === 'Users/Me') return { Id: 'viewer', Name: 'Admin', Policy: { IsAdministrator: true } };
            if (route === 'Velvetfin/ServiceLogos') return {};
        },
    });

    // Missing/non-object ApiClient leaves service marks intact without requesting endpoints.
    const savedApi = f.w.ApiClient;
    f.w.ApiClient = { getUrl: null };
    f.Data.scope = () => ({ uid: 'viewer', client: null, server: 'server' });
    const nullSlot = f.el('div');
    f.document.body.append(nullSlot);
    f.Services.render(nullSlot, [{ key: 'netflix', name: 'Netflix', shows: [], count: 1 }], 'tiles');
    await f.flush();
    assert(f.document.querySelector('.mqh-services--tiles .mqh-svc-mark svg'));

    // Non-object client and client lacking getJSON fall back cleanly without errors.
    f.w.ApiClient = null;
    const nullSlot2 = f.el('div');
    f.document.body.append(nullSlot2);
    f.Services.render(nullSlot2, [{ key: 'netflix', name: 'Netflix', shows: [], count: 1 }], 'tiles');
    f.Data.scope = () => ({ uid: 'viewer', client: { getUrl: p => 'https://jellyfin.test/' + p }, server: 'server' });
    const nullSlot3 = f.el('div');
    f.document.body.append(nullSlot3);
    f.Services.render(nullSlot3, [{ key: 'netflix', name: 'Netflix', shows: [], count: 1 }], 'tiles');
    await f.flush();

    // Absent client (missing ajax on active client) returns early when mounting uploader.
    f.w.ApiClient = savedApi;
    const savedAjax = savedApi.ajax;
    const noClientHost = f.el('div', { class: 'mqx-inline' });
    f.document.body.append(noClientHost);
    savedApi.ajax = null;
    f.w.__velvetfinAdminInline = { kind: 'serviceLogos', url: f.w.location.href, host: noClientHost };
    await f.w.Velvetfin.customize();
    assert.equal(noClientHost.childElementCount, 0);
    savedApi.ajax = savedAjax;

    // Restore valid scope and exercise mid-flight unmount during initial load, PUT, fallback GET, DELETE, and route navigation.
    f.Data.scope = () => ({ uid: 'viewer', client: savedApi, server: 'server' });
    const OrigFileReader = f.w.FileReader;
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4]);

    let gate;
    let routeMode = 'resolve';
    savedApi.getJSON = url => {
        const route = new URL(url).pathname.slice(1);
        if (route === 'Users/Me') return Promise.resolve({ Id: 'viewer', Name: 'Admin', Policy: { IsAdministrator: true } });
        if (route === 'Velvetfin/ServiceLogos') {
            if (routeMode === 'delay') return new Promise((resolve, reject) => { gate = { resolve, reject }; });
            if (routeMode === 'fail') return Promise.reject(new Error('offline'));
            return Promise.resolve({ netflix: { tag: 'a1b2c3d4e5f6' } });
        }
        return Promise.resolve({});
    };

    const host = f.el('div', { class: 'mqx-inline' });
    f.document.body.append(host);
    const open = () => {
        f.w.__velvetfinAdminInline = { kind: 'serviceLogos', url: f.w.location.href, host };
        return f.w.Velvetfin.customize();
    };

    // Hashchange unmounts mounted uploader cleanly.
    await open();
    await f.flush();
    f.w.history.pushState({}, '', '#/home?tab=1');
    f.w.dispatchEvent(new f.w.Event('hashchange'));
    assert.equal(host.childElementCount, 0);
    f.w.history.replaceState({}, '', '#/home');

    // Initial GET resolves or rejects after host detaches (!isActive without aborting signal).
    routeMode = 'delay';
    const pendingLoad1 = open();
    await f.flush();
    host.remove();
    gate.resolve({});
    await pendingLoad1;
    f.document.body.append(host);

    const pendingLoad2 = open();
    await f.flush();
    host.remove();
    gate.reject(new Error('offline'));
    await pendingLoad2;
    f.document.body.append(host);

    // Non-string FileReader result & rejected JSON error body fall back cleanly; detach mid-read/PUT/GET/DELETE skips DOM writes.
    routeMode = 'resolve';
    await open();
    await f.flush();
    const row = host.querySelector('[data-service="netflix"]');
    const input = row.querySelector('input[type="file"]');
    const alertBox = host.querySelector('[role="alert"]');

    f.w.FileReader = class {
        readAsDataURL() { queueMicrotask(() => { this.result = null; this.onload?.(); }); }
        abort() {}
    };
    setInputFiles(input, [new f.w.File([pngBytes], 'null.png', { type: 'image/png' })]);
    input.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    assert(alertBox.textContent.includes('Could not read the selected image file'));

    savedApi.ajax = async () => Promise.reject({ async json() { return Promise.reject(new Error('bad json')); } });
    f.w.FileReader = OrigFileReader;
    setInputFiles(input, [new f.w.File([pngBytes], 'emptyerr.png', { type: 'image/png' })]);
    input.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    await f.flush();
    assert(alertBox.textContent.includes('Could not upload logo'));

    // Detach host mid-read and mid-DELETE failure so !isActive() guards reject harmlessly without DOM updates.
    f.w.FileReader = class {
        readAsDataURL() {
            queueMicrotask(() => {
                host.remove();
                this.result = 'data:image/png;base64,AA==';
                this.onload?.();
            });
        }
        abort() {}
    };
    setInputFiles(input, [new f.w.File([pngBytes], 'detach-read.png', { type: 'image/png' })]);
    input.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    f.document.body.append(host);

    f.w.FileReader = OrigFileReader;
    await open();
    await f.flush();
    const row2 = host.querySelector('[data-service="netflix"]');
    const input2 = row2.querySelector('input[type="file"]');
    let finishAjax;
    savedApi.ajax = () => new Promise((resolve, reject) => { finishAjax = { resolve, reject }; });
    setInputFiles(input2, [new f.w.File([pngBytes], 'midput.png', { type: 'image/png' })]);
    input2.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    host._velvetfinUnmount();
    finishAjax.resolve({ tag: '112233445566' });
    await f.flush();

    await open();
    await f.flush();
    const row3 = host.querySelector('[data-service="netflix"]');
    const input3 = row3.querySelector('input[type="file"]');
    routeMode = 'delay';
    savedApi.ajax = () => Promise.resolve({});
    setInputFiles(input3, [new f.w.File([pngBytes], 'midfallback.png', { type: 'image/png' })]);
    input3.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    host._velvetfinUnmount();
    gate.resolve({});
    await f.flush();

    routeMode = 'resolve';
    await open();
    await f.flush();
    savedApi.ajax = () => new Promise((resolve, reject) => { finishAjax = { resolve, reject }; });
    host.querySelector('[data-service="netflix"] .mqx-logo-remove').click();
    host._velvetfinUnmount();
    finishAjax.resolve({});
    await f.flush();

    await open();
    await f.flush();
    savedApi.ajax = () => new Promise((_, reject) => { finishAjax = { reject }; });
    host.querySelector('[data-service="netflix"] .mqx-logo-remove').click();
    host.remove();
    finishAjax.reject(new Error('offline'));
    await f.flush();
    f.document.body.append(host);

    // Fallback empty-tag upload when GET Velvetfin/ServiceLogos no longer contains the key leaves built-in mark.
    await open();
    await f.flush();
    const row4 = host.querySelector('[data-service="netflix"]');
    const input4 = row4.querySelector('input[type="file"]');
    savedApi.ajax = () => Promise.resolve({});
    savedApi.getJSON = url => {
        const route = new URL(url).pathname.slice(1);
        if (route === 'Users/Me') return Promise.resolve({ Id: 'viewer', Name: 'Admin', Policy: { IsAdministrator: true } });
        return Promise.resolve({});
    };
    setInputFiles(input4, [new f.w.File([pngBytes], 'missingafterput.png', { type: 'image/png' })]);
    input4.dispatchEvent(new f.w.Event('change'));
    await f.flush();
    await new Promise(r => setTimeout(r, 40));
    await f.flush();
    assert(row4.querySelector('.mqx-logo-preview svg'));
});
