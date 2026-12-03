'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sourcePath = require('../../tools/test_assets.cjs').assetPath('preview.js', __filename);
const source = fs.readFileSync(sourcePath, 'utf8');
const { previewComposition, runtimeFunctionBody, runtimeOwnershipExpression, visit } = require('../../tools/source-fixture.cjs');
const { ast, call, outer, guard, binding, methods, functionNode } = previewComposition(source);
const pointer = methods('previewPointer');
binding('createPreviewSurfaceBindings');
const surface = runtimeFunctionBody(functionNode('createPreviewSurfaceBindings')).body.at(-1);
const surfaceOwner = runtimeOwnershipExpression(surface?.argument);
assert.equal(surface?.type, 'ReturnStatement', 'The surface factory must return its owner');
assert.equal(surfaceOwner?.type, 'ObjectExpression', 'The surface factory must return its owner');
const attaches = surfaceOwner.properties.filter(property => property.type === 'ObjectMethod' && property.key.name === 'attach');
assert.equal(attaches.length, 1, 'Exactly one production preview attach method');
const windowCalls = [];
visit(attaches[0], node => {
    if (node.type === 'CallExpression' && node.callee.name === 'bindWindow') windowCalls.push(node);
});
assert.equal(windowCalls.length, 1, 'The bound attach method must install the window listeners');
const binders = (guard?.alternate ?? outer).body.flatMap(node => node.declarations ?? []).filter(node => node.id.name === 'bindWindow');
assert.equal(binders.length, 1, 'Exactly one production window listener binder');
const [binder] = binders;
const traverse = require('../../tools/test-deps/node_modules/@babel/traverse').default;
let bound;
traverse(ast, { CallExpression(path) {
    if (path.node !== windowCalls[0]) return;
    bound = path.scope.getBinding('bindWindow');
    path.stop();
} });
assert(bound?.path.node === binder && bound.constant, 'The attach method must call its bundled window listener binder');
const bindFunction = runtimeOwnershipExpression(binder.init);
assert.equal(bindFunction?.type, 'FunctionExpression', 'The window listener binder must be callable');
const globals = (guard?.alternate ?? outer).body.flatMap(node => node.declarations ?? []).filter(node => node.id.name === 'bindGlobal');
assert.equal(globals.length, 1, 'Exactly one production global listener registrar');
const [globalBinder] = globals;
const runtime = new vm.Script(source.slice(0, call.start) + source.slice(pointer.start, pointer.end) +
    '\n[previewPointer({ frame, cancelFrame }), (' + source.slice(binder.init.start, binder.init.end) +
    '), (' + source.slice(globalBinder.init.start, globalBinder.init.end) + ')];', { filename: sourcePath });

function fixture() {
    let next = 0, reads = 0, cancels = 0, closes = 0, hovers = 0;
    const frames = new Map(), callbacks = [];
    const raf = fn => { const id = ++next; frames.set(id, fn); callbacks.push(fn); return id; };
    const caf = id => frames.delete(id);
    const getStyle = () => { reads++; return { visibility: 'visible' }; };
    const listeners = new Map();
    const windowTarget = { addEventListener(name, handler) {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push(handler);
    } };
    const documentTarget = { addEventListener() {} };
    const context = vm.createContext({
        frame: raf, cancelFrame: caf, getComputedStyle: getStyle,
        window: windowTarget, document: documentTarget,
        __stryker__: { activeMutant: process.env.__STRYKER_ACTIVE_MUTANT__ ?? null }
    });
    const [Pop, bindWindow, bindGlobal] = runtime.runInContext(context);
    for (const name of ['cancelPointerFrame','refreshLabelRects','labelAtPoint','queuePointerFrame']) assert.equal(typeof Pop[name], 'function');
    Object.assign(Pop, {
        pointer: null, pointerFrame: null, pointerFrameGeneration: 0,
        node: null, root: { isConnected: true }, card: null,
        cancel() { cancels++; }, close() { closes++; this.cancelPointerFrame(); this.node = null; },
        queueHover() { hovers++; }
    });
    const releases = [];
    bindWindow(() => Pop, bindGlobal(windowTarget, releases), bindGlobal(documentTarget, releases));
    const moves = listeners.get('pointermove') || [];
    assert.equal(moves.length, 1, 'Exactly one production pointermove handler');
    const [move] = moves;
    assert.equal(typeof move, 'function', 'The production binder must register the pointermove handler');
    let bounds = { left: 0, right: 10, top: 0, bottom: 10, width: 10, height: 10 };
    const label = { getBoundingClientRect() { reads++; return bounds; } };
    function open() { Pop.node = { isConnected: true, getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0 }) }; Pop.card = { isConnected: true, querySelectorAll: () => [label] }; Pop.refreshLabelRects(); reads = 0; }
    function send(x, y, pointerType = 'mouse') { move({ clientX: x, clientY: y, pointerType, target: {} }); }
    function flush() { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn()); }
    return { Pop, frames, callbacks, open, send, flush, setBounds(value) { bounds = value; }, stats: () => ({ reads, cancels, closes, hovers }) };
}

test('pointer movements avoid layout without a preview and coalesce measurements using the latest position', () => {
    const f = fixture();
    for (let i = 0; i < 50; i++) f.send(i, i);
    assert.equal(f.stats().reads, 0); assert.equal(f.frames.size, 0); assert.equal(f.stats().hovers, 50);
    f.open();
    for (let i = 0; i < 50; i++) f.send(20 + i, 20 + i);
    f.setBounds({ left: 68, right: 71, top: 68, bottom: 71, width: 3, height: 3 });
    assert.equal(f.frames.size, 1); assert.equal(f.stats().reads, 0);
    f.flush();
    assert.equal(f.stats().reads, 2); assert.equal(f.stats().closes, 1); assert.equal(f.stats().hovers, 100);
});

test('cached title bounds close the preview synchronously without a layout read', () => {
    const f = fixture(); f.open(); f.send(5, 5);
    assert.equal(f.stats().reads, 0); assert.equal(f.stats().closes, 1); assert.equal(f.frames.size, 0);
});

test('cancelled, replaced, and detached previews cannot run stale measurements', () => {
    for (const teardown of [f => f.Pop.cancelPointerFrame(), f => { f.Pop.node = { isConnected: true }; },
        f => { f.Pop.root = { isConnected: true }; }, f => { f.Pop.root.isConnected = false; },
        f => f.send(0, 0, 'touch')]) {
        const f = fixture(); f.open(); f.send(20, 20); const stale = f.callbacks[0];
        teardown(f); stale();
        assert.equal(f.stats().reads, 0); assert.equal(f.stats().closes, 0);
    }
});

test('T-PERF-7 Chromium records no synchronous layout under pointermove while the preview is closed', async () => {
    const { playwright } = require('../../plugin/tools/rig/e2e/playwright');
    const { createTrace, pointerMoveLayouts } = require('../../plugin/tools/rig/e2e/performance-timeline-trace');
    const browser = await playwright.chromium.launch({ headless: true });
    try {
        const page = await browser.newPage();
        await page.route('**/*', route => route.request().url() === 'https://pointer.test/web/'
            ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><main class="mqh-root" style="width:300px;height:100px"></main>' })
            : route.abort());
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('https://pointer.test/web/#/home');
        await page.evaluate(activeMutant => {
            window.__stryker__ = { activeMutant };
            window.__velvetfinChunks = { host: {
                el: tag => document.createElement(tag), bindClick: () => {}, icon: () => document.createElement('span'),
                duration: () => '', episodeLabel: () => '', norm: s => String(s || '').toLowerCase(),
                createDeferredJob: () => ({ finish() {}, schedule() {} }), monotonicNow: () => performance.now(),
                scheduleFrame: requestAnimationFrame, createViewLifetime: () => new AbortController(), waitForView: promise => promise
            } };
        }, process.env.__STRYKER_ACTIVE_MUTANT__ ?? null);
        await page.addScriptTag({ content: source });
        await page.evaluate(() => {
            window.fixturePreview = window.__velvetfinChunks.preview.createPreviewChunk({
                libraryHover: { eligible: () => false }, panelHistory: { enter: () => () => {} },
                api: () => null, userId: () => null, data: { scope: () => ({}), sessionLifetime: { isActive: () => true } },
                userState: {}, items: new Map(), remember: () => {}, browse: () => ({}),
                finePointer: matchMedia('(pointer: fine)'), reducedMotion: matchMedia('(prefers-reduced-motion: reduce)'),
                playback: {}, shortcutAttrs: () => ({}), setShortcutAttrs: () => {}, posterUrl: () => '',
                landscapeArt: () => ({}), backdropUrl: () => '', logoUrl: () => '', imageUrl: () => '',
                dpr: () => 1, img: () => document.createElement('img'), progress: () => 0, remaining: () => '',
                favButton: () => document.createElement('button'), watchedButton: () => document.createElement('button'),
                sessionLifetime: { adopt: () => new AbortController() }
            }).Pop;
            window.fixturePreview.attach(document.querySelector('main'));
        });
        const session = await page.context().newCDPSession(page);

        async function capture(startX) {
            const started = createTrace(session, { categories: ['devtools.timeline'] });
            try {
                await started.start();
                for (let i = 0; i < 6; i++) await page.mouse.move(startX + 6 * i, 40);
                const { data } = await started.finish();
                const counts = pointerMoveLayouts(data);
                assert.equal(counts.moves, 6, 'Chromium must record every trusted mouse movement');
                return counts.movesWithLayout;
            } finally {
                await started.cleanup();
            }
        }

        assert.equal(await capture(30), 0, 'Closed-preview pointermove must not force layout');
        assert.deepEqual(await page.evaluate(() => ({
            pointer: window.fixturePreview.pointer,
            input: document.querySelector('main').dataset.input,
            previewOpen: !!window.fixturePreview.node || !!document.querySelector('.mqh-pop')
        })), { pointer: { x: 60, y: 40 }, input: 'mouse', previewOpen: false });
        await page.evaluate(() => {
            const root = document.querySelector('main');
            window.addEventListener('pointermove', event => {
                root.style.width = `${300 + event.clientX}px`;
                root.getBoundingClientRect();
            }, { passive: true });
        });
        assert.equal(await capture(80), 6, 'A layout read after a width change must be attributed to its dispatch');
        assert.deepEqual(errors, []);
        await session.detach();
    } finally {
        await browser.close();
    }
});

